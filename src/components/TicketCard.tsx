import { type ReactNode } from 'react'
import type { Ticket } from '../types'
import { crossedCount, isCrossed, isWinner, missingNumbers, numberCount, rowComplete } from '../lib/bingo'

interface TicketCardProps {
  ticket: Ticket
  drawn: Set<number>
  onEdit: (ticket: Ticket) => void
  onDelete: (id: string) => void
}

const DEFAULT_ACCENT = '#7c3aed'
type RGB = [number, number, number]

function hexToRgb(hex: string | undefined): RGB {
  const m = hex ? /^#?([0-9a-fA-F]{6})$/.exec(hex.trim()) : null
  const n = parseInt(m ? m[1] : DEFAULT_ACCENT.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const rgb = ([r, g, b]: RGB) => `rgb(${r}, ${g}, ${b})`

function mix(a: RGB, b: RGB, k: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ]
}

/** Palette for the ticket card: the panel uses the ticket's own colour. */
function paperTheme(color: string | undefined) {
  const base = hexToRgb(color)
  return {
    panel: rgb(base),
    cell: rgb(mix(base, [255, 255, 255], 0.82)),
    ink: '#1f2937',
    line: 'rgba(0, 0, 0, 0.14)',
    cross: 'rgba(17, 24, 39, 0.85)',
  }
}

export function TicketCard({ ticket, drawn, onEdit, onDelete }: TicketCardProps) {
  const total = numberCount(ticket)
  const crossed = crossedCount(ticket, drawn)
  const missing = missingNumbers(ticket, drawn)
  const winner = isWinner(ticket, drawn)
  const t = paperTheme(ticket.color)

  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      {/* ---- Header: serial + crossed count, outside the coloured area ---- */}
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-800">
            Schein {ticket.serial || '—'}
          </div>
          <div className="text-xs text-slate-500">
            {crossed}/{total} abgekreuzt
            {winner && <span className="ml-2 font-semibold text-amber-600">🎉 Bingo!</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={() => onEdit(ticket)}
            className="rounded-full p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
            title="Bearbeiten"
            aria-label="Bearbeiten"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
            </svg>
          </button>
          <button
            onClick={() => onDelete(ticket.id)}
            className="rounded-full p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-rose-600"
            title="Löschen"
            aria-label="Löschen"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* ---- Coloured panel backing the number squares ---- */}
      <div className="p-3">
        <div className="relative p-2" style={{ backgroundColor: t.panel }}>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}>
            {ticket.grid.map((row, r) => (
              <Row key={r}>
                {row.map((cell, c) => {
                  const marked = isCrossed(cell, drawn)
                  const rowWon = rowComplete(row, drawn)
                  const hasNumber = cell.value !== null
                  return (
                    <div
                      key={c}
                      className="relative flex aspect-square items-center justify-center overflow-hidden border text-center"
                      style={{ borderColor: t.line, backgroundColor: rowWon ? '#fffbeb' : t.cell }}
                    >
                      {hasNumber ? (
                        <span className="text-lg font-bold leading-none sm:text-xl" style={{ color: t.ink }}>
                          {cell.value}
                        </span>
                      ) : cell.label ? (
                        <span className="px-0.5 text-[8px] font-medium leading-tight text-slate-500 sm:text-[10px]">
                          {cell.label}
                        </span>
                      ) : null}

                      {/* Simple cross-out on drawn numbers (no colour change). */}
                      {marked && hasNumber && (
                        <svg
                          className="pointer-events-none absolute inset-0 h-full w-full"
                          viewBox="0 0 100 100"
                          preserveAspectRatio="none"
                        >
                          <path
                            d="M16 16 L84 84 M84 16 L16 84"
                            fill="none"
                            stroke={t.cross}
                            strokeWidth="9"
                            strokeLinecap="round"
                          />
                        </svg>
                      )}
                    </div>
                  )
                })}
              </Row>
            ))}
          </div>

          {winner && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span
                className="-rotate-12 rounded-md border-4 px-4 py-1 text-2xl font-black uppercase tracking-widest sm:text-3xl"
                style={{ color: '#b91c1c', borderColor: '#b91c1c', backgroundColor: 'rgba(255,255,255,0.45)' }}
              >
                Bingo!
              </span>
            </div>
          )}
        </div>

        {!winner && missing.length > 0 && missing.length <= 3 && (
          <p className="mt-2 text-xs text-slate-500">
            fehlt: <span className="font-medium text-slate-700">{missing.join(', ')}</span>
          </p>
        )}
      </div>
    </div>
  )
}

function Row({ children }: { children: ReactNode }) {
  return <div className="contents">{children}</div>
}
