import { createWorker, type Worker } from 'tesseract.js'
import { emptyGrid, type DraftTicket } from '../types'
import { makeThumb } from './image'
import {
  cropCell,
  gridFromCanvas,
  sauvolaMask,
  warpQuad,
  GRID_COLS,
  GRID_ROWS,
  NUM_COLS,
  type CellCrop,
  type Corners,
  type DetectedGrid,
} from './detect'

// Deskewed ticket dimensions: 6 number squares + a double-width reticle = 8
// square-units wide x 3 tall. Higher resolution gives the OCR engine more real
// pixels per digit, which markedly improves single-digit recall.
const WARP_W = 2400
const WARP_H = 900

// Tesseract spins up a blob web-worker, so all asset paths must be fully
// qualified (with origin) — `importScripts`/fetch inside the worker can't
// resolve root-relative URLs.
const ASSET_BASE = new URL(`${import.meta.env.BASE_URL}tess/`, window.location.href).href

// Page-segmentation modes: 13 = raw line, 10 = single char, 8 = single word, 7 = single line.
const PSM_SINGLE_CHAR = '10'
const PSM_SINGLE_WORD = '8'
const PSM_SINGLE_LINE = '7'

// Hard limit so a wedged engine can never spin forever.
const OCR_TIMEOUT_MS = 30_000

type Params = Parameters<Worker['setParameters']>[0]

let workerPromise: Promise<Worker> | null = null

/**
 * Lazily create a single Tesseract worker that loads its engine + language
 * data from the locally-vendored /tess folder (no network access required).
 */
function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    const p = createWorker('eng', 1, {
      workerPath: `${ASSET_BASE}worker.min.js`,
      corePath: ASSET_BASE,
      langPath: ASSET_BASE,
      gzip: true,
      cacheMethod: 'none',
    }).then(async (worker) => {
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: PSM_SINGLE_WORD,
      } as Params)
      return worker
    })
    // If creation fails, drop the cached promise so the next call retries.
    p.catch(() => {
      if (workerPromise === p) workerPromise = null
    })
    workerPromise = p
  }
  return workerPromise
}

/** Reject if `promise` doesn't settle within `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`OCR timed out after ${ms}ms`)), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

/** Free the worker (e.g. on page unload). */
export async function disposeOcr(): Promise<void> {
  if (workerPromise) {
    const worker = await workerPromise
    await worker.terminate()
    workerPromise = null
  }
}

/**
 * Crop the reticle column for one row straight from the deskewed ticket and
 * binarise it (global threshold) WITHOUT the digit-isolation cleanup used for
 * number cells — that cleanup strips the thin "/" of the serial. Upscaled to a
 * fixed height so the engine sees a clean "183/500" line.
 */
function cropSerial(grid: DetectedGrid, row: number): HTMLCanvasElement {
  const x0 = grid.colX[GRID_COLS - 1]
  const x1 = grid.colX[GRID_COLS]
  const y0 = grid.rowY[row]
  const y1 = grid.rowY[row + 1]
  const padX = (x1 - x0) * 0.06
  const padY = (y1 - y0) * 0.14
  const sx = Math.round(x0 + padX)
  const sy = Math.round(y0 + padY)
  const sw = Math.max(1, Math.round(x1 - x0 - 2 * padX))
  const sh = Math.max(1, Math.round(y1 - y0 - 2 * padY))

  const outH = 130
  const scale = outH / sh
  const outW = Math.max(1, Math.round(sw * scale))
  const work = document.createElement('canvas')
  work.width = outW
  work.height = outH
  const wctx = work.getContext('2d', { willReadFrequently: true })!
  wctx.imageSmoothingEnabled = true
  wctx.drawImage(grid.canvas, sx, sy, sw, sh, 0, 0, outW, outH)

  const n = outW * outH
  const d = wctx.getImageData(0, 0, outW, outH).data
  const gray = new Float32Array(n)
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  }
  // Local adaptive threshold so an unevenly lit reticle still yields a clean serial.
  const mask = sauvolaMask(gray, outW, outH)
  const bin = wctx.createImageData(outW, outH)
  const bd = bin.data
  for (let p = 0; p < n; p++) {
    const v = mask[p] ? 0 : 255
    const q = p * 4
    bd[q] = bd[q + 1] = bd[q + 2] = v
    bd[q + 3] = 255
  }
  wctx.putImageData(bin, 0, 0)
  return work
}

/** Extract the ticket serial (e.g. "99/400") from OCR text. */
function parseSerial(text: string): string {
  const match = text.match(/(\d{1,4})\s*\/\s*(\d{2,4})/)
  return match ? `${match[1]}/${match[2]}` : ''
}

/** True when the cell has a plausible amount of ink for a 1–2 digit number. */
function hasDigitInk(crop: CellCrop): boolean {
  return crop.ink >= 0.012 && crop.ink <= 0.34
}

/**
 * Recognise a cell by reading each segmented digit glyph on its own with
 * single-char mode (PSM 10) — far more reliable for isolated digits than
 * line/word modes. The worker must already be in PSM 10. Returns null (so the
 * caller can fall back to whole-cell OCR) when a glyph is unreadable or the
 * single glyph looks like two touching digits.
 */
async function classifyGlyphs(worker: Worker, crop: CellCrop): Promise<number | null> {
  if (!hasDigitInk(crop) || crop.glyphs.length === 0) return null
  // A lone but wide glyph is probably two digits stuck together -> whole-cell pass.
  if (crop.glyphs.length === 1 && crop.glyphs[0].aspect > 0.82) return null

  let digits = ''
  for (const g of crop.glyphs) {
    const { data } = await withTimeout(worker.recognize(g.canvas), OCR_TIMEOUT_MS)
    const t = (data.text || '').replace(/[^0-9]/g, '')
    const conf = data.confidence ?? 0
    if (!t) return null
    // A lone "1" is a single vertical stroke and the most common false positive
    // from line bleed, so demand high confidence for it. A "1" that is part of a
    // two-digit number (e.g. 71, 51) is far less likely to be noise -> normal bar.
    const loneOne = crop.glyphs.length === 1 && t[0] === '1'
    const floor = loneOne ? 50 : 20
    if (conf < floor) return null
    digits += t[0]
  }
  if (/^\d{1,2}$/.test(digits)) {
    const value = parseInt(digits, 10)
    if (value >= 1 && value <= 90) return value
  }
  return null
}

/**
 * Fallback: OCR the whole binarised cell as a single word (PSM 8). Used for
 * cells the per-digit pass couldn't resolve (e.g. two digits printed touching).
 * The worker must already be in PSM 8.
 */
async function classifyWhole(worker: Worker, crop: CellCrop): Promise<number | null> {
  if (!hasDigitInk(crop)) return null
  const { data } = await withTimeout(worker.recognize(crop.canvas), OCR_TIMEOUT_MS)
  const text = (data.text || '').replace(/[^0-9]/g, '')
  const conf = data.confidence ?? 0
  if (/^\d{1,2}$/.test(text) && conf >= 20) {
    const value = parseInt(text, 10)
    if (value >= 1 && value <= 90) return value
  }
  return null
}

/**
 * Render the detected grid over the photo so the user can see what was read:
 * blue = detected grid lines, green box + label = number placed into a cell.
 */
function buildOverlay(grid: DetectedGrid, values: (number | null)[][]): string {
  const src = grid.canvas
  const canvas = document.createElement('canvas')
  canvas.width = src.width
  canvas.height = src.height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(src, 0, 0)

  const unit = canvas.width / 500
  ctx.font = `bold ${Math.max(13, unit * 13)}px sans-serif`
  ctx.textBaseline = 'bottom'

  // Detected grid lines.
  ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)'
  ctx.lineWidth = Math.max(1, unit)
  for (const x of grid.colX) {
    ctx.beginPath()
    ctx.moveTo(x, grid.rowY[0])
    ctx.lineTo(x, grid.rowY[GRID_ROWS])
    ctx.stroke()
  }
  for (const y of grid.rowY) {
    ctx.beginPath()
    ctx.moveTo(grid.colX[0], y)
    ctx.lineTo(grid.colX[GRID_COLS], y)
    ctx.stroke()
  }

  // Recognised numbers.
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < NUM_COLS; c++) {
      const val = values[r][c]
      if (val == null) continue
      const x0 = grid.colX[c]
      const y0 = grid.rowY[r]
      const w = grid.colX[c + 1] - x0
      const h = grid.rowY[r + 1] - y0
      const bx = x0 + w * 0.08
      const by = y0 + h * 0.08
      ctx.strokeStyle = '#16a34a'
      ctx.lineWidth = Math.max(2.5, unit * 2)
      ctx.strokeRect(bx, by, w * 0.84, h * 0.84)

      const label = String(val)
      const pad = unit * 3
      const chipH = unit * 17
      const tw = ctx.measureText(label).width
      ctx.fillStyle = '#16a34a'
      ctx.fillRect(bx, by, tw + pad * 2, chipH)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(label, bx + pad, by + chipH - unit)
    }
  }
  return canvas.toDataURL('image/jpeg', 0.82)
}

/**
 * Sample the ticket's dominant colour from the deskewed warp. The number cells
 * are white (low saturation) and the grid lines / digits black (low brightness),
 * so the saturated, reasonably bright pixels that remain are the coloured ticket
 * frame and reticle background. We average them into a single representative hex
 * colour used to style the digital copy. Returns undefined for a colourless
 * (white / greyscale) ticket so the card keeps its neutral default.
 */
function sampleTicketColor(warped: HTMLCanvasElement): string | undefined {
  const ctx = warped.getContext('2d', { willReadFrequently: true })
  if (!ctx) return undefined
  const W = warped.width
  const H = warped.height
  const data = ctx.getImageData(0, 0, W, H).data
  let rs = 0
  let gs = 0
  let bs = 0
  let n = 0
  const step = 4 // sample every 4th pixel per axis for speed
  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      const sat = mx === 0 ? 0 : (mx - mn) / mx
      if (sat > 0.25 && mx > 70) {
        rs += r
        gs += g
        bs += b
        n++
      }
    }
  }
  if (n < 50) return undefined
  const hex = (v: number): string => Math.round(v / n).toString(16).padStart(2, '0')
  return `#${hex(rs)}${hex(gs)}${hex(bs)}`
}

/**
 * Recognise a ticket from a user-aligned quadrilateral: deskew the ticket into
 * an upright canvas, lay an even 7x3 grid over it, classify each of the 6x3
 * number cells, and read the serial from the reticle column. Returns a draft
 * (grid + serial + thumbnail + detection overlay) for the user to verify.
 */
export async function recognizeGrid(img: HTMLImageElement, corners: Corners): Promise<DraftTicket> {
  try {
    const warped = warpQuad(img, corners, WARP_W, WARP_H)
    const grid = gridFromCanvas(warped)
    const worker = await getWorker()

    const out = emptyGrid()
    const values: (number | null)[][] = Array.from({ length: GRID_ROWS }, () =>
      Array<number | null>(NUM_COLS).fill(null),
    )

    // Crop every number cell once and reuse the crops across both passes.
    const crops: CellCrop[][] = Array.from({ length: GRID_ROWS }, () =>
      Array<CellCrop>(NUM_COLS),
    )
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < NUM_COLS; c++) crops[r][c] = cropCell(grid, c, r)
    }

    // Pass A — per-digit recognition (single-char mode). Best for isolated
    // digits, which line/word modes often miss entirely.
    await worker.setParameters({
      tessedit_pageseg_mode: PSM_SINGLE_CHAR,
      tessedit_char_whitelist: '0123456789',
    } as Params)
    const unresolved: Array<[number, number]> = []
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < NUM_COLS; c++) {
        const crop = crops[r][c]
        const value = await classifyGlyphs(worker, crop)
        if (value != null) {
          out[r][c] = { value, label: null }
          values[r][c] = value
        } else if (hasDigitInk(crop)) {
          unresolved.push([r, c])
        }
      }
    }

    // Pass B — whole-cell fallback (single-word mode) for cells the per-digit
    // pass left undecided, e.g. two digits printed touching.
    if (unresolved.length) {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM_SINGLE_WORD,
        tessedit_char_whitelist: '0123456789',
      } as Params)
      for (const [r, c] of unresolved) {
        const value = await classifyWhole(worker, crops[r][c])
        if (value != null) {
          out[r][c] = { value, label: null }
          values[r][c] = value
        }
      }
    }

    // Phase 2 — serial from the reticle column ("Schein x/y"), allow '/'.
    await worker.setParameters({
      tessedit_pageseg_mode: PSM_SINGLE_LINE,
      tessedit_char_whitelist: '0123456789/',
    } as Params)
    let serial = ''
    for (let r = GRID_ROWS - 1; r >= 0 && !serial; r--) {
      const crop = cropSerial(grid, r)
      const { data } = await withTimeout(worker.recognize(crop), OCR_TIMEOUT_MS)
      serial = parseSerial(data.text || '')
    }

    return {
      serial,
      grid: out,
      note: '',
      color: sampleTicketColor(warped),
      thumb: makeThumb(img),
      overlay: buildOverlay(grid, values),
    }
  } catch (err) {
    // A timeout or engine error can leave the worker wedged — tear it down so
    // the next scan starts from a clean worker instead of hanging again.
    await disposeOcr().catch(() => {})
    throw err
  }
}
