import { drawScaled } from './image'

// A bingo ticket is a row of padded squares: 6 equal number squares followed by
// a double-width reticle cell (ads + "Schein x/y" serial), repeated over 3 rows.
// Column widths are therefore [1,1,1,1,1,1,2] square-units (8 units wide, 3 tall).
export const GRID_COLS = 7
export const NUM_COLS = 6
export const GRID_ROWS = 3
export const COL_UNITS = [1, 1, 1, 1, 1, 1, 2]
export const COL_TOTAL = COL_UNITS.reduce((a, b) => a + b, 0)

/** Cumulative column boundaries as fractions of the total width (length 8). */
export function colFractions(): number[] {
  const fr: number[] = [0]
  let acc = 0
  for (const u of COL_UNITS) {
    acc += u
    fr.push(acc / COL_TOTAL)
  }
  return fr
}

export interface DetectedGrid {
  /** Scaled colour canvas the geometry refers to (used for cropping cells). */
  canvas: HTMLCanvasElement
  /** Column boundaries in canvas px, length GRID_COLS + 1. */
  colX: number[]
  /** Row boundaries in canvas px, length GRID_ROWS + 1. */
  rowY: number[]
}

/** A single isolated digit glyph cropped from a cell, ready for single-char OCR. */
export interface CellGlyph {
  /** Binarised glyph (black digit, centred on white) for PSM 10 recognition. */
  canvas: HTMLCanvasElement
  /** Ink bounding-box aspect (width/height); wide => likely two touching digits. */
  aspect: number
}

export interface CellCrop {
  /** Binarised crop ready for OCR (black digits on white). */
  canvas: HTMLCanvasElement
  /** Fraction of dark (ink) pixels — used to skip empty / logo-heavy cells. */
  ink: number
  /** Individual digit glyphs, left-to-right (1 or 2), for per-digit OCR. */
  glyphs: CellGlyph[]
}

/** Longest contiguous run of indices whose value is >= `thresh`. */
function longestRunAbove(arr: Float32Array, thresh: number): [number, number] {
  let bestStart = 0
  let bestEnd = arr.length - 1
  let bestLen = -1
  let start = -1
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] >= thresh) {
      if (start < 0) start = i
    } else if (start >= 0) {
      if (i - start > bestLen) {
        bestLen = i - start
        bestStart = start
        bestEnd = i - 1
      }
      start = -1
    }
  }
  if (start >= 0 && arr.length - start > bestLen) {
    bestStart = start
    bestEnd = arr.length - 1
  }
  return [bestStart, bestEnd]
}

/**
 * Pick `count + 1` boundaries between `lo` and `hi`. Interior boundaries snap
 * to the nearest strong dark line (grid line) when one is close to the evenly
 * spaced prediction, otherwise the even prediction is kept. This tolerates
 * perspective and missing/weak grid lines.
 */
function boundaries(dark: Float32Array, lo: number, hi: number, count: number): number[] {
  const span = hi - lo
  const step = span / count
  const peakThresh = 0.45 * Math.max(1, maxIn(dark, lo, hi))
  const result: number[] = [lo]
  for (let k = 1; k < count; k++) {
    const predicted = lo + k * step
    const window = Math.round(step * 0.3)
    let best = predicted
    let bestScore = peakThresh
    for (let x = Math.round(predicted - window); x <= predicted + window; x++) {
      if (x <= lo || x >= hi) continue
      if (dark[x] > bestScore) {
        bestScore = dark[x]
        best = x
      }
    }
    result.push(best)
  }
  result.push(hi)
  return result
}

function maxIn(arr: Float32Array, lo: number, hi: number): number {
  let m = 0
  for (let i = Math.max(0, lo); i <= Math.min(arr.length - 1, hi); i++) m = Math.max(m, arr[i])
  return m
}

/**
 * Locate the ticket and its 7x3 grid. Strategy:
 * 1. The ticket is the dominant saturated (coloured) region -> bounding box.
 * 2. Inside it, project dark pixels to find grid lines and split into cells.
 */
export function detectGrid(img: HTMLImageElement, maxSide = 1600): DetectedGrid {
  const canvas = drawScaled(img, maxSide)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const W = canvas.width
  const H = canvas.height
  const data = ctx.getImageData(0, 0, W, H).data

  const lum = new Float32Array(W * H)
  const colSat = new Float32Array(W)
  const rowSat = new Float32Array(H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      const sat = mx === 0 ? 0 : (mx - mn) / mx
      lum[y * W + x] = 0.299 * r + 0.587 * g + 0.114 * b
      // Ticket pixels are colourful AND bright. The brightness gate rejects
      // dark fabric / shadows, whose low value makes saturation noisily high.
      if (sat > 0.2 && mx > 85) {
        colSat[x]++
        rowSat[y]++
      }
    }
  }

  // 1) Ticket bounding box from the dominant saturated region.
  const [x0, x1] = longestRunAbove(colSat, 0.3 * Math.max(...colSat))
  const [y0, y1] = longestRunAbove(rowSat, 0.3 * Math.max(...rowSat))

  // 2) Dark-pixel projections inside the box -> grid lines.
  let sum = 0
  let n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      sum += lum[y * W + x]
      n++
    }
  }
  const mean = n ? sum / n : 128
  const darkThresh = mean * 0.6
  const colDark = new Float32Array(W)
  const rowDark = new Float32Array(H)
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (lum[y * W + x] < darkThresh) {
        colDark[x]++
        rowDark[y]++
      }
    }
  }

  const colX = boundaries(colDark, x0, x1, GRID_COLS)
  const rowY = boundaries(rowDark, y0, y1, GRID_ROWS)
  return { canvas, colX, rowY }
}

/** A point in normalised image coordinates (0..1). */
export interface Point {
  x: number
  y: number
}
/** Four ticket corners, ordered top-left, top-right, bottom-right, bottom-left. */
export type Corners = [Point, Point, Point, Point]

/**
 * Initial guess for the ticket corners (normalised 0..1), derived from the
 * automatic detection. Falls back to a centred rectangle if detection fails.
 */
export function guessCorners(img: HTMLImageElement): Corners {
  try {
    const grid = detectGrid(img, 1200)
    const w = grid.canvas.width
    const h = grid.canvas.height
    const l = grid.colX[0] / w
    const r = grid.colX[GRID_COLS] / w
    const t = grid.rowY[0] / h
    const b = grid.rowY[GRID_ROWS] / h
    // Sanity check: reject degenerate / full-image boxes.
    if (r - l > 0.25 && b - t > 0.1 && r - l < 0.99 && b - t < 0.99) {
      return [
        { x: l, y: t },
        { x: r, y: t },
        { x: r, y: b },
        { x: l, y: b },
      ]
    }
  } catch {
    // fall through to default
  }
  return [
    { x: 0.08, y: 0.2 },
    { x: 0.92, y: 0.2 },
    { x: 0.92, y: 0.8 },
    { x: 0.08, y: 0.8 },
  ]
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** Build axis-aligned corners from a normalised bbox, inset slightly toward the grid. */
function bboxCorners(l: number, t: number, r: number, b: number, inset = 0.02): Corners {
  const dx = (r - l) * inset
  const dy = (b - t) * inset
  return [
    { x: clamp01(l + dx), y: clamp01(t + dy) },
    { x: clamp01(r - dx), y: clamp01(t + dy) },
    { x: clamp01(r - dx), y: clamp01(b - dy) },
    { x: clamp01(l + dx), y: clamp01(b - dy) },
  ]
}

/**
 * Refine a coarse ticket region down to its actual 7x3 grid, using the same
 * two-stage idea as {@link detectGrid} but constrained to the given pixel box:
 * 1) tighten to the saturated (coloured) sub-band inside the region, then
 * 2) project dark pixels to snap the cell boundaries onto the printed lines.
 * Returns axis-aligned corners (0..1) or null when the result is degenerate.
 */
function refineRegion(
  lum: Float32Array,
  sat: Uint8Array,
  W: number,
  H: number,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number,
): Corners | null {
  // 1) Tighten to the saturated sub-band (drops the white paper margins).
  const colSat = new Float32Array(W)
  const rowSat = new Float32Array(H)
  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      if (sat[y * W + x]) {
        colSat[x]++
        rowSat[y]++
      }
    }
  }
  const cmax = maxIn(colSat, rx0, rx1)
  const rmax = maxIn(rowSat, ry0, ry1)
  if (cmax <= 0 || rmax <= 0) return null
  const [sx0, sx1] = longestRunAbove(colSat, 0.3 * cmax)
  const [sy0, sy1] = longestRunAbove(rowSat, 0.3 * rmax)
  if (sx1 - sx0 < 4 || sy1 - sy0 < 4) return null

  // 2) Dark-pixel projections inside the tightened band -> grid lines.
  let sum = 0
  let n = 0
  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      sum += lum[y * W + x]
      n++
    }
  }
  const mean = n ? sum / n : 128
  const dark = mean * 0.6
  const colDark = new Float32Array(W)
  const rowDark = new Float32Array(H)
  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      if (lum[y * W + x] < dark) {
        colDark[x]++
        rowDark[y]++
      }
    }
  }
  const colX = boundaries(colDark, sx0, sx1, GRID_COLS)
  const rowY = boundaries(rowDark, sy0, sy1, GRID_ROWS)
  const l = colX[0] / W
  const r = colX[GRID_COLS] / W
  const t = rowY[0] / H
  const b = rowY[GRID_ROWS] / H
  if (r - l < 0.08 || b - t < 0.04) return null
  return [
    { x: l, y: t },
    { x: r, y: t },
    { x: r, y: b },
    { x: l, y: b },
  ]
}

/**
 * Colour-independent ticket region detector. Where {@link guessCorners} keys on
 * saturation (and so misses pale / white tickets or fails on a colourful
 * background), this keys on EDGE DENSITY: a printed bingo grid is a dense
 * cluster of edges (grid lines + digits) against a comparatively smooth
 * background. We build a Sobel edge mask, take its dominant band as the ticket
 * region, then reuse {@link refineRegion} to snap onto the actual grid lines.
 * Returns normalised grid corners, or null when no convincing region is found.
 */
function edgeRegion(img: HTMLImageElement): Corners | null {
  const canvas = drawScaled(img, 1000)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const W = canvas.width
  const H = canvas.height
  const N = W * H
  const data = ctx.getImageData(0, 0, W, H).data

  const lum = new Float32Array(N)
  for (let p = 0; p < N; p++) {
    const i = p * 4
    lum[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  }

  // Sobel gradient magnitude -> binary edge mask, plus per-axis edge histograms.
  const edge = new Uint8Array(N)
  const colE = new Float32Array(W)
  const rowE = new Float32Array(H)
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const o = y * W + x
      const a = lum[o - W - 1]
      const b = lum[o - W]
      const c = lum[o - W + 1]
      const d = lum[o - 1]
      const f = lum[o + 1]
      const g = lum[o + W - 1]
      const h = lum[o + W]
      const k = lum[o + W + 1]
      const gx = a + 2 * d + g - c - 2 * f - k
      const gy = a + 2 * b + c - g - 2 * h - k
      if (gx * gx + gy * gy > 60 * 60) {
        edge[o] = 1
        colE[x]++
        rowE[y]++
      }
    }
  }

  const cmax = maxIn(colE, 0, W - 1)
  const rmax = maxIn(rowE, 0, H - 1)
  if (cmax <= 0 || rmax <= 0) return null
  const [x0, x1] = longestRunAbove(colE, 0.25 * cmax)
  const [y0, y1] = longestRunAbove(rowE, 0.25 * rmax)
  if (x1 - x0 < 0.18 * W || y1 - y0 < 0.08 * H) return null

  // Reuse the grid snapper with the edge mask standing in for the colour mask.
  return refineRegion(lum, edge, W, H, x0, y0, x1, y1)
}

/**
 * Cheap quality score for a candidate quad: warp it small and upright, then
 * check that the printed grid lines fall where the 7x3 layout predicts. A
 * correctly aligned ticket shows sharp dark peaks at the interior column and row
 * boundaries; a misaligned guess (wrong rotation, paper margins, background)
 * smears them out. Higher = better. Used to auto-pick between detectors.
 */
function scoreCorners(img: HTMLImageElement, corners: Corners): number {
  const w = 504
  const h = 189
  const warped = warpInto(img, corners, w, h, 760)
  const d = warped.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data

  // Darkness profiles over the central band (ignores top/bottom paper margins).
  const colDark = new Float32Array(w)
  const rowDark = new Float32Array(h)
  const yLo = Math.floor(h * 0.18)
  const yHi = Math.ceil(h * 0.82)
  const xLo = Math.floor(w * 0.04)
  const xHi = Math.ceil(w * 0.96)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const dark = 255 - (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
      if (y >= yLo && y < yHi) colDark[x] += dark
      if (x >= xLo && x < xHi) rowDark[y] += dark
    }
  }
  const colRows = yHi - yLo
  const rowCols = xHi - xLo
  let colMean = 0
  for (let x = 0; x < w; x++) {
    colDark[x] /= colRows
    colMean += colDark[x]
  }
  colMean /= w
  let rowMean = 0
  for (let y = 0; y < h; y++) {
    rowDark[y] /= rowCols
    rowMean += rowDark[y]
  }
  rowMean /= h

  // Peak darkness at each predicted interior boundary, above the profile mean.
  const peakAt = (profile: Float32Array, center: number, mean: number, rad: number): number => {
    let best = 0
    for (let i = center - rad; i <= center + rad; i++) {
      if (i < 0 || i >= profile.length) continue
      if (profile[i] > best) best = profile[i]
    }
    return Math.max(0, best - mean)
  }
  const fr = colFractions()
  let s = 0
  for (let kCol = 1; kCol < fr.length - 1; kCol++) {
    s += peakAt(colDark, Math.round(fr[kCol] * w), colMean, 4)
  }
  for (let rRow = 1; rRow < GRID_ROWS; rRow++) {
    s += peakAt(rowDark, Math.round((rRow / GRID_ROWS) * h), rowMean, 4)
  }
  // Scale-independent: normalise by overall ink level so a generally dark warp
  // (e.g. a dark background mistaken for the ticket) does not win on brightness.
  return s / (colMean + rowMean + 1)
}

/**
 * Perspective / rotation aware detector. The axis-aligned detectors cannot
 * deskew a ticket photographed at an angle, so the warped cells drift off the
 * print. Here we:
 *  1. find the dominant coloured blob and take its ROTATED outer quad via the
 *     extreme hull points (min/max of x±y) — this follows the real tilted edges;
 *  2. warp that quad upright and locate the printed grid rectangle inside it by
 *     projecting dark pixels (the coloured padding around the black grid is not
 *     dark, so it falls outside the run);
 *  3. map those grid bounds back through the quad to get a perspective-correct
 *     grid quad in image space.
 * Returns normalised grid corners, or null when no convincing blob/grid is found.
 */
function rotatedQuad(img: HTMLImageElement): Corners | null {
  // --- 1) Rotated outer quad of the dominant coloured blob. ---
  const lo = drawScaled(img, 480)
  const lctx = lo.getContext('2d', { willReadFrequently: true })!
  const LW = lo.width
  const LH = lo.height
  const LN = LW * LH
  const ld = lctx.getImageData(0, 0, LW, LH).data

  const mask = new Uint8Array(LN)
  for (let p = 0; p < LN; p++) {
    const i = p * 4
    const r = ld[i]
    const g = ld[i + 1]
    const b = ld[i + 2]
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    const s = mx === 0 ? 0 : (mx - mn) / mx
    if (s > 0.22 && mx > 80) mask[p] = 1
  }

  // Dilate so the ticket forms one blob, then label and keep the largest.
  const dil = new Uint8Array(LN)
  const R = 3
  for (let y = 0; y < LH; y++) {
    for (let x = 0; x < LW; x++) {
      if (!mask[y * LW + x]) continue
      const y0 = Math.max(0, y - R)
      const y1 = Math.min(LH - 1, y + R)
      const x0 = Math.max(0, x - R)
      const x1 = Math.min(LW - 1, x + R)
      for (let yy = y0; yy <= y1; yy++) {
        for (let xx = x0; xx <= x1; xx++) dil[yy * LW + xx] = 1
      }
    }
  }
  const labels = new Int32Array(LN).fill(-1)
  const stack: number[] = []
  let bestId = -1
  let bestArea = 0
  let id = 0
  for (let s = 0; s < LN; s++) {
    if (!dil[s] || labels[s] !== -1) continue
    let area = 0
    labels[s] = id
    stack.push(s)
    while (stack.length) {
      const idx = stack.pop()!
      area++
      const x = idx % LW
      const y = (idx / LW) | 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= LH) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= LW) continue
          const ni = yy * LW + xx
          if (dil[ni] && labels[ni] === -1) {
            labels[ni] = id
            stack.push(ni)
          }
        }
      }
    }
    if (area > bestArea) {
      bestArea = area
      bestId = id
    }
    id++
  }
  if (bestId < 0 || bestArea < 0.02 * LN) return null

  // Extreme-hull corners (min/max of x±y) over the undilated mask pixels of the
  // largest blob. Good enough to establish the rough rotated outline; the precise
  // grid is recovered by projection after deskewing (a straight-line edge fit was
  // tried but the ticket's short height makes the left/right edge fits unstable).
  let tlS = Infinity
  let brS = -Infinity
  let trD = -Infinity
  let blD = Infinity
  let tl = 0
  let tr = 0
  let br = 0
  let bl = 0
  let cnt = 0
  for (let y = 0; y < LH; y++) {
    for (let x = 0; x < LW; x++) {
      const o = y * LW + x
      if (!mask[o] || labels[o] !== bestId) continue
      cnt++
      const sm = x + y
      const df = x - y
      if (sm < tlS) {
        tlS = sm
        tl = o
      }
      if (sm > brS) {
        brS = sm
        br = o
      }
      if (df > trD) {
        trD = df
        tr = o
      }
      if (df < blD) {
        blD = df
        bl = o
      }
    }
  }
  if (cnt < 0.02 * LN) return null
  const pt = (o: number): Point => ({ x: (o % LW) / LW, y: ((o / LW) | 0) / LH })
  const outer: Corners = [pt(tl), pt(tr), pt(br), pt(bl)]

  // The extreme-hull corners trace the coloured blob, but tape, glare or an
  // uneven blob edge can clip the real ticket rectangle. Grow the quad outward
  // about its centroid so the FULL coloured ticket (including its wide outer
  // margin) is guaranteed to land inside the upright warp; the precise grid is
  // then located by projection in that clean deskewed space, which decouples
  // accuracy from the rough corner estimate.
  const ctr: Point = {
    x: (outer[0].x + outer[1].x + outer[2].x + outer[3].x) / 4,
    y: (outer[0].y + outer[1].y + outer[2].y + outer[3].y) / 4,
  }
  const grow = 0.12
  const padded = outer.map((p) => ({
    x: clamp01(ctr.x + (p.x - ctr.x) * (1 + grow)),
    y: clamp01(ctr.y + (p.y - ctr.y) * (1 + grow)),
  })) as Corners

  // --- 2) Warp the padded quad upright, then refine to the grid in two stages
  //        exactly like refineRegion but in the deskewed space:
  //        (a) saturation band -> the coloured ticket (drops the background the
  //            growth pulled in), (b) dark projection -> the black grid lines. ---
  const WW = 960
  const HH = 360
  const work = warpInto(img, padded, WW, HH, 1200)
  const wd = work.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, WW, HH).data
  const lum = new Float32Array(WW * HH)
  const colSat = new Float32Array(WW)
  const rowSat = new Float32Array(HH)
  for (let y = 0; y < HH; y++) {
    for (let x = 0; x < WW; x++) {
      const i = (y * WW + x) * 4
      const r = wd[i]
      const g = wd[i + 1]
      const b = wd[i + 2]
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      const s = mx === 0 ? 0 : (mx - mn) / mx
      lum[y * WW + x] = 0.299 * r + 0.587 * g + 0.114 * b
      if (s > 0.2 && mx > 85) {
        colSat[x]++
        rowSat[y]++
      }
    }
  }
  // (a) Tighten to the coloured ticket band (drops the grown-in background).
  const cMax = maxIn(colSat, 0, WW - 1)
  const rMax = maxIn(rowSat, 0, HH - 1)
  if (cMax <= 0 || rMax <= 0) return null
  const [sx0, sx1] = longestRunAbove(colSat, 0.35 * cMax)
  const [sy0, sy1] = longestRunAbove(rowSat, 0.35 * rMax)
  if (sx1 - sx0 < 0.3 * WW || sy1 - sy0 < 0.2 * HH) return null

  // (b) Dark-pixel extent inside the ticket band -> the printed grid rectangle.
  // The outer ticket margin is wider than the inter-cell gaps yet dark-free, so
  // the first/last column & row carrying ink mark the true grid border.
  let bandSum = 0
  let bandN = 0
  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      bandSum += lum[y * WW + x]
      bandN++
    }
  }
  const darkT = (bandN ? bandSum / bandN : 128) * 0.6
  const colDark = new Float32Array(WW)
  const rowDark = new Float32Array(HH)
  const by0 = Math.round(sy0 + (sy1 - sy0) * 0.15)
  const by1 = Math.round(sy1 - (sy1 - sy0) * 0.15)
  const bx0 = Math.round(sx0 + (sx1 - sx0) * 0.02)
  const bx1 = Math.round(sx1 - (sx1 - sx0) * 0.02)
  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      if (lum[y * WW + x] >= darkT) continue
      if (y >= by0 && y <= by1) colDark[x]++
      if (x >= bx0 && x <= bx1) rowDark[y]++
    }
  }
  const cThr = Math.max(3, 0.06 * (by1 - by0))
  const rThr = Math.max(3, 0.06 * (bx1 - bx0))
  let gx0 = -1
  let gx1 = -1
  for (let x = sx0; x <= sx1; x++) {
    if (colDark[x] > cThr) {
      if (gx0 < 0) gx0 = x
      gx1 = x
    }
  }
  let gy0 = -1
  let gy1 = -1
  for (let y = sy0; y <= sy1; y++) {
    if (rowDark[y] > rThr) {
      if (gy0 < 0) gy0 = y
      gy1 = y
    }
  }
  if (gx0 < 0 || gy0 < 0) return null
  if (gx1 - gx0 < 0.4 * WW || gy1 - gy0 < 0.3 * HH) return null

  // --- 3) Map the grid rectangle (fractions of the upright canvas) back. ---
  const map = createPerspectiveMapper(padded)
  const back = (u: number, v: number): Point => {
    const q = map(u, v)
    return { x: clamp01(q.x), y: clamp01(q.y) }
  }
  const l = gx0 / WW
  const r = gx1 / WW
  const t = gy0 / HH
  const b = gy1 / HH
  return [back(l, t), back(r, t), back(r, b), back(l, b)]
}

/**
 * Run the available single-ticket detectors and automatically keep the best
 * one. The saturation detector ({@link guessCorners}) and the colour-independent
 * {@link edgeRegion} detector are scored by {@link scoreCorners}; whichever quad
 * lines up best with the printed grid wins. Falls back to the saturation guess
 * if anything degenerates.
 */
function pickBestCorners(img: HTMLImageElement): Corners {
  const sat = guessCorners(img)
  try {
    const candidates: Corners[] = [sat]
    const edge = edgeRegion(img)
    if (edge) candidates.push(edge)
    const rot = rotatedQuad(img)
    if (rot) candidates.push(rot)
    if (candidates.length === 1) return sat
    let best = sat
    let bestScore = -Infinity
    for (const cand of candidates) {
      const sc = scoreCorners(img, cand)
      if (sc > bestScore) {
        bestScore = sc
        best = cand
      }
    }
    return best
  } catch {
    return sat
  }
}

/**
 * Detect one or more ticket quads in the photo so several bingo tickets can be
 * scanned at once. Tickets are coloured (saturated, bright) blobs; we threshold
 * a saturation mask, dilate it to bridge the gaps between printed grid lines,
 * label the connected components, then refine each blob to its actual grid.
 * Falls back to the single-ticket guess when only one (or no) blob is found.
 */
export function guessTemplates(img: HTMLImageElement, max = 8): Corners[] {
  try {
    // --- Pass 1: locate ticket blobs at low resolution (fast). ---
    const canvas = drawScaled(img, 360)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const W = canvas.width
    const H = canvas.height
    const N = W * H
    const data = ctx.getImageData(0, 0, W, H).data

    const mask = new Uint8Array(N)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        const r = data[i]
        const g = data[i + 1]
        const b = data[i + 2]
        const mx = Math.max(r, g, b)
        const mn = Math.min(r, g, b)
        const sat = mx === 0 ? 0 : (mx - mn) / mx
        if (sat > 0.22 && mx > 80) mask[y * W + x] = 1
      }
    }

    // Dilate (radius R) to bridge thin gaps so each ticket forms one blob.
    const dil = new Uint8Array(N)
    const R = 3
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!mask[y * W + x]) continue
        const y0 = Math.max(0, y - R)
        const y1 = Math.min(H - 1, y + R)
        const x0 = Math.max(0, x - R)
        const x1 = Math.min(W - 1, x + R)
        for (let yy = y0; yy <= y1; yy++) {
          for (let xx = x0; xx <= x1; xx++) dil[yy * W + xx] = 1
        }
      }
    }

    // Connected components (8-connectivity) via iterative flood fill.
    const labels = new Int32Array(N).fill(-1)
    const stack: number[] = []
    type Comp = { minx: number; maxx: number; miny: number; maxy: number; area: number }
    const comps: Comp[] = []
    for (let s = 0; s < N; s++) {
      if (!dil[s] || labels[s] !== -1) continue
      const id = comps.length
      let minx = W
      let maxx = 0
      let miny = H
      let maxy = 0
      let area = 0
      labels[s] = id
      stack.push(s)
      while (stack.length) {
        const idx = stack.pop()!
        const x = idx % W
        const y = (idx / W) | 0
        area++
        if (x < minx) minx = x
        if (x > maxx) maxx = x
        if (y < miny) miny = y
        if (y > maxy) maxy = y
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= H) continue
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= W) continue
            const ni = yy * W + xx
            if (dil[ni] && labels[ni] === -1) {
              labels[ni] = id
              stack.push(ni)
            }
          }
        }
      }
      comps.push({ minx, maxx, miny, maxy, area })
    }

    type Region = { l: number; t: number; r: number; b: number; area: number }
    const regions: Region[] = []
    for (const k of comps) {
      const bw = k.maxx - k.minx + 1
      const bh = k.maxy - k.miny + 1
      if (k.area < 0.004 * N) continue
      if (bw < 0.12 * W || bh < 0.05 * H) continue
      const aspect = bw / bh
      if (aspect < 1.0 || aspect > 6.5) continue
      // The blob should fill a fair share of its bbox (rejects scattered noise).
      if (k.area < 0.18 * bw * bh) continue
      regions.push({
        l: k.minx / W,
        t: k.miny / H,
        r: (k.maxx + 1) / W,
        b: (k.maxy + 1) / H,
        area: k.area,
      })
    }

    // Single (or no) ticket: pick the best of the saturation and edge detectors.
    if (regions.length <= 1) return [pickBestCorners(img)]

    regions.sort((a, b) => b.area - a.area)
    const kept = regions.slice(0, max)

    // --- Pass 2: refine each region to its grid at higher resolution. ---
    const hi = drawScaled(img, 1200)
    const hctx = hi.getContext('2d', { willReadFrequently: true })!
    const HW = hi.width
    const HH = hi.height
    const hdata = hctx.getImageData(0, 0, HW, HH).data
    const lum = new Float32Array(HW * HH)
    const satMask = new Uint8Array(HW * HH)
    for (let y = 0; y < HH; y++) {
      for (let x = 0; x < HW; x++) {
        const i = (y * HW + x) * 4
        const r = hdata[i]
        const g = hdata[i + 1]
        const b = hdata[i + 2]
        const mx = Math.max(r, g, b)
        const mn = Math.min(r, g, b)
        const s = mx === 0 ? 0 : (mx - mn) / mx
        lum[y * HW + x] = 0.299 * r + 0.587 * g + 0.114 * b
        if (s > 0.2 && mx > 85) satMask[y * HW + x] = 1
      }
    }

    const out: { c: Corners; top: number; left: number }[] = []
    for (const reg of kept) {
      const rx0 = Math.max(0, Math.floor(reg.l * HW))
      const rx1 = Math.min(HW - 1, Math.ceil(reg.r * HW))
      const ry0 = Math.max(0, Math.floor(reg.t * HH))
      const ry1 = Math.min(HH - 1, Math.ceil(reg.b * HH))
      const refined = refineRegion(lum, satMask, HW, HH, rx0, ry0, rx1, ry1)
      const c = refined ?? bboxCorners(reg.l, reg.t, reg.r, reg.b)
      out.push({ c, top: c[0].y, left: c[0].x })
    }

    // Order top-to-bottom, then left-to-right for a natural review sequence.
    out.sort((a, b) => (Math.abs(a.top - b.top) > 0.08 ? a.top - b.top : a.left - b.left))
    return out.map((o) => o.c)
  } catch {
    return [guessCorners(img)]
  }
}


const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** Midpoints of the four edges (top, right, bottom, left) — used as drag handles. */
export function edgeMidpoints(c: Corners): [Point, Point, Point, Point] {
  const [tl, tr, br, bl] = c
  return [mid(tl, tr), mid(tr, br), mid(br, bl), mid(bl, tl)]
}

/** Solve the 8 homography coefficients mapping the four src points to the four dst points. */
function solvePerspective(src: Point[], dst: Point[]): number[] {
  const A: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x: u, y: v } = src[i]
    const { x, y } = dst[i]
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x])
    b.push(x)
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y])
    b.push(y)
  }
  return gaussSolve(A, b)
}

function gaussSolve(A: number[][], b: number[]): number[] {
  const n = b.length
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r
    ;[A[col], A[piv]] = [A[piv], A[col]]
    ;[b[col], b[piv]] = [b[piv], b[col]]
    const d = A[col][col] || 1e-9
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const f = A[r][col] / d
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c]
      b[r] -= f * b[col]
    }
  }
  return b.map((val, i) => val / (A[i][i] || 1e-9))
}

/**
 * Build a mapper from unit-square parameters (u,v in [0,1]) to normalised source
 * coordinates using a straight-sided perspective (homography) defined by the four
 * corners. Edges stay straight, so dragging an edge squeezes/stretches the whole
 * template rather than bowing it.
 */
export function createPerspectiveMapper(corners: Corners): (u: number, v: number) => Point {
  const [tl, tr, br, bl] = corners
  const H = solvePerspective(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
    [tl, tr, br, bl],
  )
  const [a, b, c, d, e, f, g, h] = H
  return (u, v) => {
    const denom = g * u + h * v + 1
    return { x: (a * u + b * v + c) / denom, y: (d * u + e * v + f) / denom }
  }
}

/**
 * Warp the ticket quad defined by `corners` (normalised) out of the photo into an
 * upright `outW`x`outH` canvas using a perspective homography, straightening the
 * skewed ticket. The result is a deskewed ticket on which the 6-squares + double-
 * reticle grid lines up with the printed cells.
 */
export function warpQuad(
  img: HTMLImageElement,
  corners: Corners,
  outW: number,
  outH: number,
): HTMLCanvasElement {
  return warpInto(img, corners, outW, outH, 2600)
}

/**
 * Core perspective resampler shared by {@link warpQuad} and the cheap geometry
 * scorer. `srcMax` caps the source resolution: the recogniser uses a high cap
 * for crisp digits, the scorer a low one so trying several candidates is fast.
 */
function warpInto(
  img: HTMLImageElement,
  corners: Corners,
  outW: number,
  outH: number,
  srcMax: number,
): HTMLCanvasElement {
  const srcCanvas = drawScaled(img, srcMax)
  const sctx = srcCanvas.getContext('2d', { willReadFrequently: true })!
  const sw = srcCanvas.width
  const sh = srcCanvas.height
  const src = sctx.getImageData(0, 0, sw, sh).data

  const out = document.createElement('canvas')
  out.width = outW
  out.height = outH
  const octx = out.getContext('2d')!
  const outImg = octx.createImageData(outW, outH)
  const od = outImg.data

  const map = createPerspectiveMapper(corners)
  for (let Y = 0; Y < outH; Y++) {
    const v = Y / (outH - 1)
    for (let X = 0; X < outW; X++) {
      const u = X / (outW - 1)
      const p = map(u, v)
      const fx = p.x * sw
      const fy = p.y * sh
      const q = (Y * outW + X) * 4
      if (fx < 0 || fx >= sw - 1 || fy < 0 || fy >= sh - 1) {
        od[q] = od[q + 1] = od[q + 2] = 255
        od[q + 3] = 255
        continue
      }
      // Bilinear sample.
      const x0 = Math.floor(fx)
      const y0 = Math.floor(fy)
      const tx = fx - x0
      const ty = fy - y0
      const i00 = (y0 * sw + x0) * 4
      const i10 = i00 + 4
      const i01 = i00 + sw * 4
      const i11 = i01 + 4
      for (let ch = 0; ch < 3; ch++) {
        const top = src[i00 + ch] * (1 - tx) + src[i10 + ch] * tx
        const bot = src[i01 + ch] * (1 - tx) + src[i11 + ch] * tx
        od[q + ch] = top * (1 - ty) + bot * ty
      }
      od[q + 3] = 255
    }
  }
  octx.putImageData(outImg, 0, 0)
  return out
}

/** Build the 7-cell-per-row grid (6 squares + double reticle) over a deskewed ticket. */
export function gridFromCanvas(canvas: HTMLCanvasElement): DetectedGrid {
  const colX = colFractions().map((f) => f * canvas.width)
  const rowY: number[] = []
  for (let r = 0; r <= GRID_ROWS; r++) rowY.push((canvas.height * r) / GRID_ROWS)
  return { canvas, colX, rowY }
}

/**
 * Sauvola local adaptive thresholding. Each pixel is binarised against the mean
 * and standard deviation of its own neighbourhood, so uneven lighting (a ticket
 * that is brighter on one side, or individual washed-out cells) no longer drops
 * faint digit strokes the way a single global threshold does. Returns a mask
 * where 1 = ink (darker than local threshold).
 */
export function sauvolaMask(gray: Float32Array, W: number, H: number): Uint8Array {
  const win = Math.max(15, Math.round(H * 0.3))
  const half = win >> 1
  const k = 0.2
  const R = 128
  const stride = W + 1
  const s1 = new Float64Array(stride * (H + 1))
  const s2 = new Float64Array(stride * (H + 1))
  for (let y = 1; y <= H; y++) {
    for (let x = 1; x <= W; x++) {
      const v = gray[(y - 1) * W + (x - 1)]
      const idx = y * stride + x
      s1[idx] = v + s1[idx - 1] + s1[idx - stride] - s1[idx - stride - 1]
      s2[idx] = v * v + s2[idx - 1] + s2[idx - stride] - s2[idx - stride - 1]
    }
  }
  const mask = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - half)
    const y1 = Math.min(H - 1, y + half)
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - half)
      const x1 = Math.min(W - 1, x + half)
      const area = (x1 - x0 + 1) * (y1 - y0 + 1)
      const A = (y1 + 1) * stride + (x1 + 1)
      const B = (y1 + 1) * stride + x0
      const C = y0 * stride + (x1 + 1)
      const D = y0 * stride + x0
      const sum = s1[A] - s1[B] - s1[C] + s1[D]
      const sq = s2[A] - s2[B] - s2[C] + s2[D]
      const m = sum / area
      const sd = Math.sqrt(Math.max(0, sq / area - m * m))
      const th = m * (1 + k * (sd / R - 1))
      if (gray[y * W + x] < th) mask[y * W + x] = 1
    }
  }
  return mask
}

/**
 * Otsu per-cell threshold: returns the optimal bimodal split point and the mean
 * of each class. The class-mean gap tells empty cells (just background) apart
 * from cells that hold a faint, low-contrast digit in a brightly lit area.
 */
function otsuThreshold(gray: Float32Array, n: number): { t: number; mFg: number; mBg: number } {
  const hist = new Int32Array(256)
  for (let p = 0; p < n; p++) hist[gray[p] | 0]++
  let sumAll = 0
  for (let i = 0; i < 256; i++) sumAll += i * hist[i]
  let wB = 0
  let sumB = 0
  let maxVar = -1
  let t = 128
  for (let i = 0; i < 256; i++) {
    wB += hist[i]
    if (wB === 0) continue
    const wF = n - wB
    if (wF === 0) break
    sumB += i * hist[i]
    const mB = sumB / wB
    const mF = (sumAll - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > maxVar) {
      maxVar = between
      t = i
    }
  }
  let wFg = 0
  let sumFg = 0
  for (let i = 0; i <= t; i++) {
    wFg += hist[i]
    sumFg += i * hist[i]
  }
  const mFg = wFg ? sumFg / wFg : 0
  const wBg = n - wFg
  const mBg = wBg ? (sumAll - sumFg) / wBg : 255
  return { t, mFg, mBg }
}

/**
 * Flatten uneven illumination across a single cell before thresholding. A large
 * box-blur (window much wider than a digit stroke, via an integral image)
 * estimates the local background brightness; subtracting it removes shadows and
 * glare gradients so that a *single* Otsu cutoff can separate ink from paper even
 * when one corner of the cell is much brighter than another. The result is
 * re-centred on a fixed mid grey. Unlike per-pixel Sauvola this keeps the
 * histogram clean, so empty cells stay flat (and get rejected) instead of
 * dissolving into speckle.
 */
function flattenIllumination(gray: Float32Array, w: number, h: number): Float32Array {
  // Integral image for O(1) window means.
  const iw = w + 1
  const integral = new Float64Array(iw * (h + 1))
  for (let y = 0; y < h; y++) {
    let rowSum = 0
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x]
      integral[(y + 1) * iw + (x + 1)] = integral[y * iw + (x + 1)] + rowSum
    }
  }
  // Window radius >> stroke width so the digit itself doesn't bias the background.
  const r = Math.max(8, Math.round(h * 0.45))
  const out = new Float32Array(w * h)
  let mean = 0
  for (let p = 0; p < gray.length; p++) mean += gray[p]
  mean /= gray.length
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r)
    const y1 = Math.min(h, y + r + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(w, x + r + 1)
      const area = (x1 - x0) * (y1 - y0)
      const s =
        integral[y1 * iw + x1] -
        integral[y0 * iw + x1] -
        integral[y1 * iw + x0] +
        integral[y0 * iw + x0]
      const bg = s / area
      // Subtract background, re-bias to the overall mean, clamp to 0..255.
      let v = gray[y * w + x] - bg + mean
      if (v < 0) v = 0
      else if (v > 255) v = 255
      out[y * w + x] = v
    }
  }
  return out
}

function blankCrop(): CellCrop {
  const c = document.createElement('canvas')
  c.width = 8
  c.height = 8
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 8, 8)
  return { canvas: c, ink: 0, glyphs: [] }
}

/**
 * Render one digit cluster (its surviving ink, within `mask`) as a clean glyph:
 * the digit's bounding box is cropped, drawn black-on-white, then re-centred on a
 * square white canvas with a quiet-zone margin so Tesseract's single-char mode
 * (PSM 10) sees an isolated, well-padded digit.
 */
function renderGlyph(
  mask: Uint8Array,
  workW: number,
  cl: { minX: number; maxX: number; minY: number; maxY: number },
): CellGlyph {
  const bw = cl.maxX - cl.minX + 1
  const bh = cl.maxY - cl.minY + 1
  const tmp = document.createElement('canvas')
  tmp.width = bw
  tmp.height = bh
  const tctx = tmp.getContext('2d')!
  const timg = tctx.createImageData(bw, bh)
  const td = timg.data
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const v = mask[(cl.minY + y) * workW + (cl.minX + x)] ? 0 : 255
      const q = (y * bw + x) * 4
      td[q] = td[q + 1] = td[q + 2] = v
      td[q + 3] = 255
    }
  }
  tctx.putImageData(timg, 0, 0)

  const target = 120
  const margin = 26
  const contentH = target - 2 * margin
  const s = contentH / bh
  const drawW = Math.max(1, Math.round(bw * s))
  const outW = Math.max(target, drawW + 2 * margin)
  const out = document.createElement('canvas')
  out.width = outW
  out.height = target
  const octx = out.getContext('2d')!
  octx.fillStyle = '#fff'
  octx.fillRect(0, 0, outW, target)
  octx.imageSmoothingEnabled = true
  octx.drawImage(tmp, 0, 0, bw, bh, Math.round((outW - drawW) / 2), margin, drawW, contentH)
  return { canvas: out, aspect: bw / bh }
}

/**
 * Crop a single cell and produce a clean, OCR-friendly image: the digit's ink
 * is isolated (own bounding box), re-rendered centred on a white canvas with a
 * generous quiet-zone margin, and scaled up. Returns the ink ratio too so empty
 * / logo-heavy cells can be skipped.
 */
export function cropCell(grid: DetectedGrid, col: number, row: number, inset = 0.13): CellCrop {
  const gx0 = grid.colX[col]
  const gx1 = grid.colX[col + 1]
  const gy0 = grid.rowY[row]
  const gy1 = grid.rowY[row + 1]
  const cw = gx1 - gx0
  const ch = gy1 - gy0
  const sx = Math.round(gx0 + cw * inset)
  const sy = Math.round(gy0 + ch * inset)
  const sw = Math.max(1, Math.round(cw * (1 - 2 * inset)))
  const sh = Math.max(1, Math.round(ch * (1 - 2 * inset)))

  // Work at a fixed cell height for consistent thresholding/resolution.
  const workH = 140
  const scale = workH / sh
  const workW = Math.max(1, Math.round(sw * scale))
  const work = document.createElement('canvas')
  work.width = workW
  work.height = workH
  const wctx = work.getContext('2d', { willReadFrequently: true })!
  wctx.imageSmoothingEnabled = true
  wctx.drawImage(grid.canvas, sx, sy, sw, sh, 0, 0, workW, workH)

  const N = workW * workH
  const d = wctx.getImageData(0, 0, workW, workH).data
  const gray = new Float32Array(N)
  let mn = 255
  let mx = 0
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    gray[p] = v
    if (v < mn) mn = v
    if (v > mx) mx = v
  }
  // Near-uniform cell => empty. Uses global contrast, not a fixed std cutoff, so
  // a faint digit in a bright washed-out cell still gets a chance.
  if (mx - mn < 16) {
    return blankCrop()
  }

  // Flatten uneven lighting (shadow/glare gradient across the cell) so a single
  // Otsu cutoff can still separate ink from paper. Otsu alone is too rigid when
  // one side of the cell is much brighter than the other.
  const flat = flattenIllumination(gray, workW, workH)

  // Per-cell Otsu threshold adapts to each cell's own brightness, so brighter /
  // unevenly lit cells are binarised on their own terms instead of one global
  // cutoff. The class-mean gap rejects cells that are really just background.
  const { t, mFg, mBg } = otsuThreshold(flat, N)
  if (mBg - mFg < 20) {
    return blankCrop()
  }
  const mask = new Uint8Array(N)
  let ink = 0
  for (let p = 0; p < N; p++) {
    if (flat[p] <= t) {
      mask[p] = 1
      ink++
    }
  }
  const inkRatio = ink / N
  if (inkRatio < 0.01) {
    return blankCrop()
  }

  // Connected-component analysis to isolate digit blobs and drop grid-line
  // fragments, border smears and specks that confuse the OCR engine.
  const labels = new Int32Array(N).fill(-1)
  const stack: number[] = []
  type Comp = { minX: number; maxX: number; minY: number; maxY: number; area: number }
  const comps: Comp[] = []
  for (let start = 0; start < N; start++) {
    if (mask[start] === 0 || labels[start] !== -1) continue
    const id = comps.length
    const comp: Comp = { minX: workW, maxX: 0, minY: workH, maxY: 0, area: 0 }
    stack.length = 0
    stack.push(start)
    labels[start] = id
    while (stack.length) {
      const p = stack.pop()!
      const x = p % workW
      const y = (p - x) / workW
      comp.area++
      if (x < comp.minX) comp.minX = x
      if (x > comp.maxX) comp.maxX = x
      if (y < comp.minY) comp.minY = y
      if (y > comp.maxY) comp.maxY = y
      if (x > 0 && mask[p - 1] && labels[p - 1] === -1) { labels[p - 1] = id; stack.push(p - 1) }
      if (x < workW - 1 && mask[p + 1] && labels[p + 1] === -1) { labels[p + 1] = id; stack.push(p + 1) }
      if (y > 0 && mask[p - workW] && labels[p - workW] === -1) { labels[p - workW] = id; stack.push(p - workW) }
      if (y < workH - 1 && mask[p + workW] && labels[p + workW] === -1) { labels[p + workW] = id; stack.push(p + workW) }
    }
    comps.push(comp)
  }

  // Identify grid-line / corner artifacts and erase them from the mask, while
  // keeping all digit strokes (even if thresholding fragmented them). A real
  // grid line spans the whole cropped cell and touches both opposite borders;
  // a printed digit (even a thin "1") sits inset and does not — that distinction
  // keeps "1" digits while still removing line bleed from a slightly-off grid.
  const survivors: Comp[] = []
  for (let id = 0; id < comps.length; id++) {
    const c = comps[id]
    const w = c.maxX - c.minX + 1
    const h = c.maxY - c.minY + 1
    const fill = c.area / (w * h)
    const aspect = w / h
    const touchesTop = c.minY <= 0.1 * workH
    const touchesBottom = c.maxY >= 0.9 * workH
    const touchesLeft = c.minX <= 0.1 * workW
    const touchesRight = c.maxX >= 0.9 * workW
    const isVLine = aspect < 0.22 && h > 0.55 * workH && touchesTop && touchesBottom
    const isHLine = aspect > 5 && w > 0.55 * workW && touchesLeft && touchesRight
    const isCorner = fill < 0.12 && (w > 0.4 * workW || h > 0.4 * workH)
    const isSpeck = c.area < 0.0015 * N
    if (isVLine || isHLine || isCorner || isSpeck) {
      // erase this component's pixels
      for (let y = c.minY; y <= c.maxY; y++) {
        for (let x = c.minX; x <= c.maxX; x++) {
          const p = y * workW + x
          if (labels[p] === id) mask[p] = 0
        }
      }
    } else {
      survivors.push(c)
    }
  }

  // ---- Cluster surviving components into 1–2 digit groups -----------------
  // Components whose x-ranges overlap belong to the same digit (vertical
  // fragments); side-by-side components are separate digits.
  survivors.sort((a, b) => a.minX - b.minX)
  type Cl = { minX: number; maxX: number; minY: number; maxY: number; ink: number }
  const clusters: Cl[] = []
  for (const c of survivors) {
    const last = clusters[clusters.length - 1]
    if (last && c.minX <= last.maxX + 2) {
      last.minX = Math.min(last.minX, c.minX)
      last.maxX = Math.max(last.maxX, c.maxX)
      last.minY = Math.min(last.minY, c.minY)
      last.maxY = Math.max(last.maxY, c.maxY)
      last.ink += c.area
    } else {
      clusters.push({ minX: c.minX, maxX: c.maxX, minY: c.minY, maxY: c.maxY, ink: c.area })
    }
  }
  if (clusters.length === 0) {
    return blankCrop()
  }

  // Remove sparse "line / scratch / fold" clusters that survived component
  // cleanup: a printed digit fills its own bounding box far more densely than a
  // faint diagonal streak or line-bleed. This rescues cells like "66" where a
  // scratch sat beside the digits and otherwise poisoned both per-digit and
  // whole-cell OCR. Only drop when at least one denser (digit) cluster remains.
  const density = (c: Cl) => c.ink / ((c.maxX - c.minX + 1) * (c.maxY - c.minY + 1))
  const dense = clusters.filter((c) => density(c) >= 0.12)
  if (dense.length >= 1 && dense.length < clusters.length) {
    clusters.splice(0, clusters.length, ...dense)
  }

  // Also drop faint thin "line" clusters (e.g. a 1–2px scratch beside the
  // number) that the density test keeps because a solid hairline fills its own
  // narrow bbox densely. Such a streak carries far less ink than a real digit,
  // so removing clusters well below the strongest one strips the noise while
  // keeping a genuine slim "1" (which still holds ~30% of its neighbour's ink).
  if (clusters.length > 1) {
    const maxInk = clusters.reduce((m, c) => Math.max(m, c.ink), 0)
    const strong = clusters.filter((c) => c.ink >= 0.15 * maxInk)
    if (strong.length >= 1 && strong.length < clusters.length) {
      clusters.splice(0, clusters.length, ...strong)
    }
  }

  // Finally drop thin vertical "sliver" clusters: a real second digit (even a
  // slim "1") is at least ~a third as wide as the widest cluster, whereas a
  // leftover vertical scratch is a hairline beside the full number. Without this
  // a tall solid streak (enough ink to pass the test above) would still poison
  // both the per-digit and whole-cell recognisers (e.g. the "|" beside "51").
  if (clusters.length > 1) {
    const maxW = clusters.reduce((m, c) => Math.max(m, c.maxX - c.minX + 1), 0)
    const wide = clusters.filter((c) => c.maxX - c.minX + 1 >= 0.3 * maxW)
    if (wide.length >= 1 && wide.length < clusters.length) {
      clusters.splice(0, clusters.length, ...wide)
    }
  }

  // A bingo number is 1–2 digits. Merge the closest-spaced neighbours until at
  // most two clusters remain, so a digit fragmented into >2 horizontal pieces
  // (e.g. a broken "6" or "8") becomes a single glyph again instead of being
  // dropped for having too many parts.
  while (clusters.length > 2) {
    let mergeAt = 1
    let smallestGap = Infinity
    for (let i = 1; i < clusters.length; i++) {
      const gap = clusters[i].minX - clusters[i - 1].maxX
      if (gap < smallestGap) {
        smallestGap = gap
        mergeAt = i
      }
    }
    const a = clusters[mergeAt - 1]
    const b = clusters[mergeAt]
    a.minX = Math.min(a.minX, b.minX)
    a.maxX = Math.max(a.maxX, b.maxX)
    a.minY = Math.min(a.minY, b.minY)
    a.maxY = Math.max(a.maxY, b.maxY)
    a.ink += b.ink
    clusters.splice(mergeAt, 1)
  }

  // Keep only ink inside the surviving digit clusters; zero everything else so
  // the whole-cell fallback image is clean too (no leftover noise blobs).
  const keep = new Uint8Array(N)
  for (const cl of clusters) {
    for (let y = cl.minY; y <= cl.maxY; y++) {
      const rowBase = y * workW
      for (let x = cl.minX; x <= cl.maxX; x++) {
        if (mask[rowBase + x]) keep[rowBase + x] = 1
      }
    }
  }

  // Bounding box of the cleaned digit ink.
  let minX = workW
  let maxX = 0
  let minY = workH
  let maxY = 0
  let remain = 0
  for (let y = 0; y < workH; y++) {
    const rowBase = y * workW
    for (let x = 0; x < workW; x++) {
      if (keep[rowBase + x]) {
        remain++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (remain < 0.004 * N) {
    return blankCrop()
  }
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  if (bw < 4 || bh < 12) {
    return blankCrop()
  }

  // Whole-cell image: cleaned ink within its bbox.
  const tmp = document.createElement('canvas')
  tmp.width = bw
  tmp.height = bh
  const tctx = tmp.getContext('2d')!
  const timg = tctx.createImageData(bw, bh)
  const td = timg.data
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const src = (minY + y) * workW + (minX + x)
      const v = keep[src] ? 0 : 255
      const q = (y * bw + x) * 4
      td[q] = td[q + 1] = td[q + 2] = v
      td[q + 3] = 255
    }
  }
  tctx.putImageData(timg, 0, 0)

  // Re-render centred on white with a quiet-zone margin.
  const target = 100
  const margin = 22
  const contentH = target - 2 * margin
  const s = contentH / bh
  const drawW = Math.round(bw * s)
  const outW = Math.max(target, drawW + 2 * margin)
  const out = document.createElement('canvas')
  out.width = outW
  out.height = target
  const octx = out.getContext('2d')!
  octx.fillStyle = '#fff'
  octx.fillRect(0, 0, outW, target)
  octx.imageSmoothingEnabled = true
  octx.drawImage(tmp, 0, 0, bw, bh, Math.round((outW - drawW) / 2), margin, drawW, contentH)

  // Render each surviving cluster as an isolated, OCR-ready digit glyph.
  const glyphs: CellGlyph[] = []
  for (const cl of clusters) {
    if (cl.maxX - cl.minX + 1 < 3 || cl.maxY - cl.minY + 1 < 10) continue
    glyphs.push(renderGlyph(keep, workW, cl))
  }
  return { canvas: out, ink: inkRatio, glyphs }
}
