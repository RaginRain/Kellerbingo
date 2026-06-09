import { useState } from 'react'

interface DrawnNumbersPanelProps {
  drawn: number[]
  onAdd: (n: number) => void
  onRemove: (n: number) => void
  onUndo: () => void
  onReset: () => void
}

export function DrawnNumbersPanel({ drawn, onAdd, onRemove, onUndo, onReset }: DrawnNumbersPanelProps) {
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(false)
  const last = drawn.length > 0 ? drawn[drawn.length - 1] : null

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const n = parseInt(value, 10)
    if (!Number.isNaN(n) && n >= 1 && n <= 90 && !drawn.includes(n)) {
      onAdd(n)
    }
    setValue('')
  }

  return (
    <div className="border-t border-slate-200 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_12px_-6px_rgba(0,0,0,0.2)] backdrop-blur">
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-slate-500">Zuletzt</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-600 text-lg font-bold text-white shadow">
              {last ?? '–'}
            </span>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="ml-1 text-xs font-medium text-violet-700 hover:underline"
            >
              {open ? 'verbergen' : `alle (${drawn.length})`}
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onUndo}
              disabled={drawn.length === 0}
              className="rounded-full border border-slate-300 px-3 py-1 text-sm text-slate-600 disabled:opacity-40"
            >
              Rückgängig
            </button>
            <button
              type="button"
              onClick={onReset}
              disabled={drawn.length === 0}
              className="rounded-full border border-slate-300 px-3 py-1 text-sm text-slate-600 disabled:opacity-40"
            >
              Reset
            </button>
          </div>
        </div>

        {open && drawn.length > 0 && (
          <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
            <div className="flex flex-wrap gap-2">
              {[...drawn].reverse().map((n, i) => (
                <button
                  key={`${n}-${i}`}
                  onClick={() => onRemove(n)}
                  className="group flex items-center gap-1 rounded bg-white px-2 py-1 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-red-50 hover:text-red-600"
                  title="Zahl entfernen"
                >
                  {n}
                  <span className="text-slate-300 group-hover:text-red-400">×</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={submit} className="flex gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={90}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Gezogene Zahl…"
            className="flex-1 rounded-lg border border-slate-300 px-4 py-3 text-lg outline-none focus:ring-2 focus:ring-violet-500"
          />
          <button
            type="submit"
            disabled={!value}
            className="rounded-lg bg-violet-600 px-6 font-semibold text-white shadow-sm transition-colors hover:bg-violet-700 disabled:opacity-50"
          >
            OK
          </button>
        </form>
      </div>
    </div>
  )
}
