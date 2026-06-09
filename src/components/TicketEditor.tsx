import { useState } from 'react'
import { COLS, ROWS, type Cell, type DraftTicket } from '../types'

interface TicketEditorProps {
  title: string
  draft: DraftTicket
  onSave: (draft: DraftTicket) => void
  onCancel: () => void
}

function cellToText(cell: Cell): string {
  if (cell.value !== null) return String(cell.value)
  if (cell.label) return cell.label
  return ''
}

function textToCell(text: string): Cell {
  const t = text.trim()
  if (t === '') return { value: null, label: null }
  if (/^\d{1,2}$/.test(t)) return { value: parseInt(t, 10), label: null }
  return { value: null, label: t }
}

const COLOR_PRESETS = ['#eab308', '#f97316', '#ef4444', '#ec4899', '#7c3aed', '#3b82f6', '#14b8a6', '#22c55e']

export function TicketEditor({ title, draft, onSave, onCancel }: TicketEditorProps) {
  const [serial, setSerial] = useState(draft.serial)
  const [note, setNote] = useState(draft.note ?? '')
  const [color, setColor] = useState(draft.color ?? '')
  const [cells, setCells] = useState<string[][]>(() => draft.grid.map((row) => row.map(cellToText)))
  const [tab, setTab] = useState<'felder' | 'mehr'>('felder')

  function setCell(r: number, c: number, text: string) {
    setCells((prev) => {
      const next = prev.map((row) => [...row])
      next[r][c] = text
      return next
    })
  }

  function save() {
    onSave({
      serial: serial.trim(),
      note: note.trim() || undefined,
      grid: cells.map((row) => row.map(textToCell)),
      thumb: draft.thumb,
      color: color || undefined,
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-lg font-bold text-slate-900">{title}</h3>
          <button onClick={onCancel} className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Schließen">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex gap-1 border-b border-slate-200 px-5">
          <button
            type="button"
            onClick={() => setTab('felder')}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors ${
              tab === 'felder'
                ? 'border-violet-600 text-violet-700'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Felder
          </button>
          <button
            type="button"
            onClick={() => setTab('mehr')}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors ${
              tab === 'mehr'
                ? 'border-violet-600 text-violet-700'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Notiz &amp; Farbe
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {tab === 'felder' && (
            <>
              {draft.overlay ? (
                <div className="space-y-1.5">
                  <img
                    src={draft.overlay}
                    alt="Erkannte Zahlen"
                    className="mx-auto max-h-64 rounded-lg ring-1 ring-slate-200"
                  />
                  <div className="flex items-center justify-center gap-4 text-xs text-slate-500">
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-2.5 rounded-sm bg-green-600" /> erkannte Zahl
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-600" /> ignoriert
                    </span>
                  </div>
                  <p className="text-center text-xs text-slate-400">
                    Bitte unten prüfen und korrigieren.
                  </p>
                </div>
              ) : (
                draft.thumb && (
                  <img src={draft.thumb} alt="Scan-Vorschau" className="mx-auto max-h-40 rounded-lg ring-1 ring-slate-200" />
                )
              )}

              <label className="block">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Schein-Nr.</span>
                <input
                  value={serial}
                  onChange={(e) => setSerial(e.target.value)}
                  placeholder="z. B. 99/400"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-violet-500"
                />
              </label>

              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Felder</span>
                <p className="mb-2 text-xs text-slate-400">Zahl, Datum/Text oder leer lassen.</p>
                <div className="flex flex-col gap-1.5">
                  {Array.from({ length: ROWS }).map((_, r) => (
                    <div key={r} className="flex gap-1.5">
                      {Array.from({ length: COLS }).map((__, c) => (
                        <input
                          key={c}
                          value={cells[r][c]}
                          onChange={(e) => setCell(r, c, e.target.value)}
                          inputMode="numeric"
                          className="aspect-square w-full min-w-0 flex-1 rounded-md border border-slate-300 text-center text-sm font-bold outline-none focus:ring-2 focus:ring-violet-500"
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'mehr' && (
            <>
              <label className="block">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Notiz (optional)</span>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="z. B. Closing Party"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-violet-500"
                />
              </label>

              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Scheinfarbe</span>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  {COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`h-7 w-7 rounded-full ring-offset-1 transition ${
                        color.toLowerCase() === c ? 'ring-2 ring-slate-900' : 'ring-1 ring-slate-200'
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Farbe ${c}`}
                    />
                  ))}
                  <label
                    className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full ring-1 ring-slate-300"
                    title="Eigene Farbe"
                  >
                    <input
                      type="color"
                      value={color || '#7c3aed'}
                      onChange={(e) => setColor(e.target.value)}
                      className="absolute -inset-1 h-9 w-9 cursor-pointer border-0 p-0"
                    />
                  </label>
                  {color && (
                    <button
                      type="button"
                      onClick={() => setColor('')}
                      className="text-xs text-slate-400 underline hover:text-slate-600"
                    >
                      zurücksetzen
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex gap-3 border-t border-slate-200 px-5 py-3">
          <button onClick={onCancel} className="flex-1 rounded-lg border border-slate-300 py-2.5 font-semibold text-slate-600 hover:bg-slate-50">
            Abbrechen
          </button>
          <button onClick={save} className="flex-1 rounded-lg bg-violet-600 py-2.5 font-semibold text-white shadow-sm hover:bg-violet-700">
            Speichern
          </button>
        </div>
      </div>
    </div>
  )
}
