import { useEffect, useRef, useState } from 'react'
import type { Corners, Point } from '../lib/detect'
import { createPerspectiveMapper, edgeMidpoints, colFractions, GRID_COLS, GRID_ROWS } from '../lib/detect'

interface Props {
  src: string
  initialTemplates: Corners[]
  onConfirm: (templates: Corners[]) => void
  onCancel: () => void
}

const CORNER_LABELS = ['Oben links', 'Oben rechts', 'Unten rechts', 'Unten links']
const EDGE_LABELS = ['Kante oben', 'Kante rechts', 'Kante unten', 'Kante links']

// Padding between the printed square and its cell boundary (fraction of cell).
const CELL_PAD = 0.06

// The two corners that make up each edge; dragging an edge translates both of
// them so the whole straight side moves (squeeze / stretch the template).
const EDGE_CORNERS: [number, number][] = [
  [0, 1], // top    -> TL, TR
  [1, 2], // right  -> TR, BR
  [2, 3], // bottom -> BR, BL
  [3, 0], // left   -> BL, TL
]

const DEFAULT_RECT: Corners = [
  { x: 0.12, y: 0.22 },
  { x: 0.88, y: 0.22 },
  { x: 0.88, y: 0.78 },
  { x: 0.12, y: 0.78 },
]

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const cloneCorners = (c: Corners): Corners => c.map((p) => ({ ...p })) as Corners
const centerOf = (c: Corners): Point => ({
  x: (c[0].x + c[1].x + c[2].x + c[3].x) / 4,
  y: (c[0].y + c[1].y + c[2].y + c[3].y) / 4,
})

type Active = { kind: 'corner' | 'edge' | 'move'; idx: number; tIdx: number } | null

/** Padded preview cells (6 squares + double-width reticle) for one template. */
function cellsFor(corners: Corners) {
  const map = createPerspectiveMapper(corners)
  const colF = colFractions()
  const cells: { key: string; pts: Point[]; reticle: boolean }[] = []
  for (let r = 0; r < GRID_ROWS; r++) {
    const v0 = r / GRID_ROWS
    const v1 = (r + 1) / GRID_ROWS
    for (let c = 0; c < GRID_COLS; c++) {
      const u0 = colF[c]
      const u1 = colF[c + 1]
      const iu = (u1 - u0) * CELL_PAD
      const iv = (v1 - v0) * CELL_PAD
      const pts = [
        map(u0 + iu, v0 + iv),
        map(u1 - iu, v0 + iv),
        map(u1 - iu, v1 - iv),
        map(u0 + iu, v1 - iv),
      ]
      cells.push({ key: `${r}-${c}`, pts, reticle: c === GRID_COLS - 1 })
    }
  }
  return cells
}

/**
 * Manual alignment for one *or more* tickets in a single photo. Each ticket has
 * its own straight-sided template (6 squares + double reticle). Drag the corners,
 * push an edge to squeeze/stretch a side, or grab the centre to move the whole
 * template. Add a template per additional ticket. Coordinates are normalised.
 */
export function GridAligner({ src, initialTemplates, onConfirm, onCancel }: Props) {
  const [templates, setTemplates] = useState<Corners[]>(
    initialTemplates.length ? initialTemplates.map(cloneCorners) : [cloneCorners(DEFAULT_RECT)],
  )
  const [activeIdx, setActiveIdx] = useState(0)
  const [active, setActive] = useState<Active>(null)
  // Snapshot of the dragged template index + corners + pointer position at drag start.
  const dragRef = useRef<{ point: Point; corners: Corners; tIdx: number } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  // Available area for the photo, measured from the layout so the image always
  // fits exactly (no overflow/clamp mismatch that would shift the overlay).
  const [fit, setFit] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  // Natural pixel size of the loaded photo (for exact contain sizing).
  const [nat, setNat] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  // Margin (px) kept clear around the photo so corner/edge/move handles placed
  // at the very edge are never clipped by the container's overflow.
  const HANDLE_PAD = 30

  // The image's displayed size in CSS px: contain-fit inside the padded area.
  // Computing this explicitly (instead of max-width/height) guarantees the
  // wrapper, SVG overlay and pointer mapping all share ONE identical box.
  const disp = (() => {
    const aw = fit.w - 2 * HANDLE_PAD
    const ah = fit.h - 2 * HANDLE_PAD
    if (!nat.w || !nat.h || aw <= 0 || ah <= 0) return { w: 0, h: 0 }
    const s = Math.min(aw / nat.w, ah / nat.h)
    return { w: Math.round(nat.w * s), h: Math.round(nat.h * s) }
  })()

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => setFit({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const activeCorners = templates[activeIdx] ?? templates[0]
  const edges = edgeMidpoints(activeCorners)

  function pointFromEvent(e: React.PointerEvent): Point {
    // Map relative to the displayed IMAGE, not a wrapper that may differ in size.
    const el = imgRef.current ?? boxRef.current!
    const box = el.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width
    const y = (e.clientY - box.top) / box.height
    return { x: clamp01(x), y: clamp01(y) }
  }

  function setCornersAt(tIdx: number, next: Corners) {
    setTemplates((prev) => prev.map((t, i) => (i === tIdx ? next : t)))
  }

  function onPointerDown(
    kind: 'corner' | 'edge' | 'move',
    idx: number,
    e: React.PointerEvent,
    tIdx: number = activeIdx,
  ) {
    e.preventDefault()
    if (tIdx !== activeIdx) setActiveIdx(tIdx)
    ;(e.target as Element).setPointerCapture(e.pointerId)
    dragRef.current = { point: pointFromEvent(e), corners: cloneCorners(templates[tIdx] ?? activeCorners), tIdx }
    setActive({ kind, idx, tIdx })
  }

  function onPointerMove(e: React.PointerEvent) {
    const start = dragRef.current
    if (!active || !start) return
    const p = pointFromEvent(e)
    if (active.kind === 'corner') {
      const next = cloneCorners(start.corners)
      next[active.idx] = p
      setCornersAt(start.tIdx, next)
    } else if (active.kind === 'move') {
      const dx = p.x - start.point.x
      const dy = p.y - start.point.y
      setCornersAt(start.tIdx, start.corners.map((c) => ({ x: clamp01(c.x + dx), y: clamp01(c.y + dy) })) as Corners)
    } else {
      const dx = p.x - start.point.x
      const dy = p.y - start.point.y
      const [a, b] = EDGE_CORNERS[active.idx]
      const next = cloneCorners(start.corners)
      next[a] = { x: clamp01(start.corners[a].x + dx), y: clamp01(start.corners[a].y + dy) }
      next[b] = { x: clamp01(start.corners[b].x + dx), y: clamp01(start.corners[b].y + dy) }
      setCornersAt(start.tIdx, next)
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    if (active) {
      try {
        ;(e.target as Element).releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
    }
    dragRef.current = null
    setActive(null)
  }

  function addTemplate() {
    const base = templates[activeIdx] ?? DEFAULT_RECT
    const off = 0.05
    const nc = base.map((p) => ({ x: clamp01(p.x + off), y: clamp01(p.y + off) })) as Corners
    setActiveIdx(templates.length)
    setTemplates((prev) => [...prev, nc])
  }

  function removeAt(idx: number) {
    if (templates.length <= 1) return
    setTemplates((prev) => prev.filter((_, i) => i !== idx))
    setActiveIdx((cur) => {
      if (idx < cur) return cur - 1
      if (idx === cur) return Math.max(0, Math.min(cur, templates.length - 2))
      return cur
    })
  }

  function removeActive() {
    removeAt(activeIdx)
  }

  const pct = (v: number) => `${v * 100}%`
  const center = centerOf(activeCorners)

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-900/95 pt-[env(safe-area-inset-top)]">
      <div className="flex items-center justify-between px-4 py-3 text-white">
        <h2 className="text-base font-bold">
          Scheine ausrichten{templates.length > 1 ? ` (${templates.length})` : ''}
        </h2>
        <button onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-300 hover:bg-white/10">
          Abbrechen
        </button>
      </div>

      <p className="px-4 pb-2 text-sm text-slate-300">
        Lege pro Bingo-Schein eine Vorlage an. Ziehe einen Schein direkt im Inneren an die richtige Stelle, justiere die{' '}
        <span className="font-semibold text-violet-300">Ecken</span> oder schiebe eine{' '}
        <span className="font-semibold text-sky-300">Kante</span> zum Stauchen/Strecken. Tippe eine graue
        Vorlage an, um sie zu bearbeiten.
      </p>

      <div className="flex items-center gap-2 px-4 pb-2">
        <button
          onClick={addTemplate}
          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white shadow hover:bg-emerald-700"
        >
          + Schein
        </button>
        <button
          onClick={removeActive}
          disabled={templates.length <= 1}
          className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-semibold text-slate-200 hover:bg-white/5 disabled:opacity-40"
        >
          Aktiven entfernen
        </button>
        <span className="ml-auto text-xs text-slate-400">Aktiv: Schein {activeIdx + 1}</span>
      </div>

      <div className="flex-1 overflow-hidden">
        <div ref={containerRef} className="flex h-full w-full items-center justify-center">
          <div
            ref={boxRef}
            className="relative inline-block touch-none select-none"
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <img
              ref={imgRef}
              src={src}
              alt="Schein"
              className="block rounded-lg"
              draggable={false}
              onLoad={(e) =>
                setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              }
              style={{ width: disp.w || undefined, height: disp.h || undefined }}
            />

          <svg className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 1 1">
            {templates.map((tpl, ti) => {
              const isActive = ti === activeIdx
              const boundary = tpl.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z'
              const cells = cellsFor(tpl)
              return (
                <g key={ti} opacity={isActive ? 1 : 0.5}>
                  {/* Transparent drag surface: grab anywhere inside a sheet to move it. */}
                  <polygon
                    points={tpl.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="rgba(0,0,0,0.001)"
                    style={{ pointerEvents: 'all', cursor: 'move', touchAction: 'none' }}
                    onPointerDown={(e) => onPointerDown('move', 0, e, ti)}
                  />
                  <path
                    d={boundary}
                    fill={isActive ? 'none' : 'rgba(148,163,184,0.12)'}
                    stroke={isActive ? 'rgba(167,139,250,0.95)' : 'rgba(148,163,184,0.9)'}
                    strokeWidth={0.004}
                  />
                  {cells.map((cell) => (
                    <polygon
                      key={cell.key}
                      points={cell.pts.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill={
                        isActive
                          ? cell.reticle
                            ? 'rgba(244,114,182,0.12)'
                            : 'rgba(56,189,248,0.14)'
                          : 'rgba(148,163,184,0.08)'
                      }
                      stroke={
                        isActive
                          ? cell.reticle
                            ? 'rgba(244,114,182,0.85)'
                            : 'rgba(56,189,248,0.85)'
                          : 'rgba(148,163,184,0.7)'
                      }
                      strokeWidth={0.0022}
                    />
                  ))}
                </g>
              )
            })}
          </svg>

          {/* Select badges for inactive templates */}
          {templates.map((tpl, ti) => {
            if (ti === activeIdx) return null
            const c = centerOf(tpl)
            return (
              <button
                key={`sel${ti}`}
                type="button"
                aria-label={`Schein ${ti + 1} bearbeiten`}
                onPointerDown={(e) => onPointerDown('move', 0, e, ti)}
                className="absolute flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-2 border-white bg-slate-600/90 text-sm font-bold text-white shadow-lg"
                style={{ left: pct(c.x), top: pct(c.y) }}
              >
                {ti + 1}
              </button>
            )
          })}

          {/* Per-template delete (trash) buttons, above each template's top edge */}
          {templates.length > 1 &&
            templates.map((tpl, ti) => {
              const topMid = { x: (tpl[0].x + tpl[1].x) / 2, y: (tpl[0].y + tpl[1].y) / 2 }
              return (
                <button
                  key={`del${ti}`}
                  type="button"
                  aria-label={`Schein ${ti + 1} löschen`}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    removeAt(ti)
                  }}
                  className="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-[150%] touch-none items-center justify-center rounded-full border-2 border-white bg-rose-600 text-white shadow-lg hover:bg-rose-700"
                  style={{ left: pct(topMid.x), top: pct(topMid.y) }}
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6m3 0V4a1 1 0 011-1h6a1 1 0 011 1v2M10 11v6M14 11v6" />
                  </svg>
                </button>
              )
            })}

          {/* Active template: edge handles */}
          {edges.map((p, i) => (
            <button
              key={`e${i}`}
              type="button"
              aria-label={EDGE_LABELS[i]}
              onPointerDown={(e) => onPointerDown('edge', i, e)}
              className={`absolute h-7 w-7 -translate-x-1/2 -translate-y-1/2 touch-none rounded-md border-2 border-white shadow-lg transition-transform ${
                active?.kind === 'edge' && active.idx === i ? 'scale-125 bg-amber-400' : 'bg-sky-500'
              }`}
              style={{ left: pct(p.x), top: pct(p.y) }}
            />
          ))}

          {/* Active template: move-whole handle (centre, emerald) */}
          <button
            type="button"
            aria-label="Vorlage verschieben"
            onPointerDown={(e) => onPointerDown('move', 0, e)}
            className={`absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-2 border-white text-white shadow-lg transition-transform ${
              active?.kind === 'move' ? 'scale-125 bg-amber-400' : 'bg-emerald-500'
            }`}
            style={{ left: pct(center.x), top: pct(center.y) }}
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" />
            </svg>
          </button>

          {/* Active template: corner handles (violet) */}
          {activeCorners.map((p, i) => (
            <button
              key={`c${i}`}
              type="button"
              aria-label={CORNER_LABELS[i]}
              onPointerDown={(e) => onPointerDown('corner', i, e)}
              className={`absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-white shadow-lg transition-transform ${
                active?.kind === 'corner' && active.idx === i ? 'scale-125 bg-amber-400' : 'bg-violet-500'
              }`}
              style={{ left: pct(p.x), top: pct(p.y) }}
            >
              <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" />
            </button>
          ))}
          </div>
        </div>
      </div>

      <div className="flex gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-1">
        <button
          onClick={onCancel}
          className="flex-1 rounded-xl border border-slate-600 px-4 py-3 font-semibold text-slate-200 hover:bg-white/5"
        >
          Abbrechen
        </button>
        <button
          onClick={() => onConfirm(templates)}
          className="flex-1 rounded-xl bg-violet-600 px-4 py-3 font-bold text-white shadow-lg hover:bg-violet-700"
        >
          {templates.length > 1 ? `${templates.length} Scheine scannen` : 'Weiter'}
        </button>
      </div>
    </div>
  )
}

