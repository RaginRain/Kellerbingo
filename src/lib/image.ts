/** Image helpers: load a File, downscale, build an OCR-friendly canvas + thumb. */

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/**
 * Load a captured photo with its EXIF orientation baked into the pixels and the
 * EXIF metadata stripped, returning both an `HTMLImageElement` and a matching
 * data URL drawn from the *same* canvas.
 *
 * Why: an `<img>` applies EXIF orientation when displayed, but a `<canvas>`
 * `drawImage` does not always do so identically across browsers (notably iOS
 * Safari). When the alignment overlay is shown over the oriented `<img>` while
 * the OCR warp samples a differently-oriented canvas, the read region drifts
 * (e.g. "read further up than placed"). By baking orientation once and feeding
 * the identical, metadata-free image to BOTH the aligner and the warp, the two
 * always share one pixel space, so what you align is exactly what gets read.
 */
export async function loadOrientedImage(file: File): Promise<{ img: HTMLImageElement; src: string }> {
  let canvas: HTMLCanvasElement | null = null

  // Preferred path: createImageBitmap can bake EXIF orientation into the bitmap.
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
      canvas = document.createElement('canvas')
      canvas.width = bmp.width
      canvas.height = bmp.height
      canvas.getContext('2d')!.drawImage(bmp, 0, 0)
      bmp.close()
    } catch {
      canvas = null
    }
  }

  // Fallback: draw the decoded <img> onto a canvas.
  if (!canvas) {
    const raw = await fileToDataUrl(file)
    const el = await loadImage(raw)
    canvas = document.createElement('canvas')
    canvas.width = el.naturalWidth || el.width
    canvas.height = el.naturalHeight || el.height
    canvas.getContext('2d')!.drawImage(el, 0, 0)
  }

  // The canvas JPEG carries no EXIF, so display and warp use identical pixels.
  const src = canvas.toDataURL('image/jpeg', 0.92)
  const img = await loadImage(src)
  return { img, src }
}

/** Draw an image onto a canvas, scaled so the longest side is `maxSide`. */
export function drawScaled(img: HTMLImageElement, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
  const w = Math.round(img.width * scale)
  const h = Math.round(img.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, w, h)
  return canvas
}

/** Small preview used in ticket cards. */
export function makeThumb(img: HTMLImageElement, maxSide = 320): string {
  return drawScaled(img, maxSide).toDataURL('image/jpeg', 0.7)
}

/**
 * Produce a high-contrast grayscale canvas that OCR reads more reliably.
 * Uses a simple global threshold around the mean luminance.
 */
export function toOcrCanvas(img: HTMLImageElement, maxSide = 1600): HTMLCanvasElement {
  const canvas = drawScaled(img, maxSide)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const px = data.data

  let sum = 0
  const lum = new Float32Array(px.length / 4)
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]
    lum[j] = l
    sum += l
  }
  const mean = sum / lum.length
  const threshold = mean * 0.92

  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const v = lum[j] < threshold ? 0 : 255
    px[i] = px[i + 1] = px[i + 2] = v
  }
  ctx.putImageData(data, 0, 0)
  return canvas
}
