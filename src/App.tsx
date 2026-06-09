import { useEffect, useMemo, useRef, useState } from 'react'
import { emptyGrid, type DraftTicket, type Ticket } from './types'
import { isWinner, sortByProgress } from './lib/bingo'
import { loadOrientedImage } from './lib/image'
import { recognizeGrid } from './lib/ocr'
import { guessTemplates, type Corners } from './lib/detect'
import { loadDrawn, loadTickets, newId, saveDrawn, saveTickets } from './lib/storage'
import { TicketCard } from './components/TicketCard'
import { TicketEditor } from './components/TicketEditor'
import { GridAligner } from './components/GridAligner'
import { DrawnNumbersPanel } from './components/DrawnNumbersPanel'
import { ConfirmDialog } from './components/ConfirmDialog'

interface EditorState {
  title: string
  draft: DraftTicket
  id?: string
  seq: number
}

interface AlignState {
  src: string
  img: HTMLImageElement
  templates: Corners[]
}

interface ConfirmState {
  title: string
  message: string
  confirmLabel?: string
  onConfirm: () => void
}

function emptyDraft(color?: string): DraftTicket {
  return { serial: '', note: '', grid: emptyGrid(), thumb: undefined, color }
}

/** Title for the verify dialog, hinting how many more tickets are queued. */
function reviewTitle(remaining: number): string {
  return remaining > 0 ? `Schein prüfen (noch ${remaining})` : 'Schein prüfen'
}

export default function App() {
  const [tickets, setTickets] = useState<Ticket[]>(() => loadTickets())
  const [drawn, setDrawn] = useState<number[]>(() => loadDrawn())
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [align, setAlign] = useState<AlignState | null>(null)
  // Recognised drafts still waiting to be reviewed (multi-ticket scans).
  const [scanQueue, setScanQueue] = useState<DraftTicket[]>([])
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Monotonic key so each opened draft remounts TicketEditor with fresh state
  // (otherwise reviewing multiple scans keeps the first ticket's numbers).
  const editorSeqRef = useRef(0)

  function openEditor(state: Omit<EditorState, 'seq'>) {
    editorSeqRef.current += 1
    setEditor({ ...state, seq: editorSeqRef.current })
  }

  useEffect(() => saveTickets(tickets), [tickets])
  useEffect(() => saveDrawn(drawn), [drawn])

  const drawnSet = useMemo(() => new Set(drawn), [drawn])
  const sorted = useMemo(() => sortByProgress(tickets, drawnSet), [tickets, drawnSet])

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (!file) return

    setError(null)
    try {
      const { img, src } = await loadOrientedImage(file)
      const templates = guessTemplates(img)
      setAlign({ src, img, templates })
    } catch (err) {
      console.error(err)
      setError('Bild konnte nicht geladen werden. Bitte erneut versuchen.')
    }
  }

  async function runRecognition(templates: Corners[]) {
    const current = align
    if (!current) return
    setAlign(null)
    setBusy(true)
    setError(null)
    try {
      const drafts: DraftTicket[] = []
      for (const corners of templates) {
        try {
          drafts.push(await recognizeGrid(current.img, corners))
        } catch (err) {
          console.error(err)
        }
      }
      if (drafts.length === 0) {
        setError('Scan fehlgeschlagen. Bitte erneut versuchen oder manuell eingeben.')
        return
      }
      const [first, ...rest] = drafts
      setScanQueue(rest)
      openEditor({ title: reviewTitle(rest.length), draft: first })
    } catch (err) {
      console.error(err)
      setError('Scan fehlgeschlagen. Bitte erneut versuchen oder manuell eingeben.')
    } finally {
      setBusy(false)
    }
  }

  // After saving/closing a reviewed draft, open the next one in the queue.
  function advanceQueue() {
    setScanQueue((prev) => {
      if (prev.length === 0) {
        setEditor(null)
        return prev
      }
      const [next, ...rest] = prev
      openEditor({ title: reviewTitle(rest.length), draft: next })
      return rest
    })
  }

  function openManual() {
    // Pre-fill with the most recently used ticket colour (tickets of one event
    // share the same physical colour), so manual entries match the scanned ones.
    const lastColor = [...tickets].reverse().find((t) => t.color)?.color
    openEditor({ title: 'Schein hinzufügen', draft: emptyDraft(lastColor) })
  }

  function openEdit(ticket: Ticket) {
    openEditor({
      title: 'Schein bearbeiten',
      id: ticket.id,
      draft: { serial: ticket.serial, note: ticket.note, grid: ticket.grid, thumb: ticket.thumb, color: ticket.color },
    })
  }

  function saveDraft(draft: DraftTicket) {
    setTickets((prev) => {
      if (editor?.id) {
        return prev.map((t) => (t.id === editor.id ? { ...t, ...draft } : t))
      }
      return [...prev, { ...draft, id: newId(), createdAt: Date.now() }]
    })
    if (scanQueue.length > 0) {
      advanceQueue()
    } else {
      setEditor(null)
    }
  }

  function cancelEditor() {
    if (scanQueue.length > 0) {
      advanceQueue()
    } else {
      setEditor(null)
    }
  }

  function requestDelete(id: string) {
    setConfirm({
      title: 'Schein löschen',
      message: 'Diesen Schein wirklich entfernen?',
      confirmLabel: 'Löschen',
      onConfirm: () => {
        setTickets((prev) => prev.filter((t) => t.id !== id))
        setConfirm(null)
      },
    })
  }

  function deleteAllTickets() {
    setConfirm({
      title: 'Alle Scheine löschen',
      message: `Wirklich alle ${tickets.length} Scheine löschen? Das kann nicht rückgängig gemacht werden.`,
      confirmLabel: 'Alle löschen',
      onConfirm: () => {
        setTickets([])
        setConfirm(null)
      },
    })
  }

  function addNumber(n: number) {
    setDrawn((prev) => (prev.includes(n) ? prev : [...prev, n]))
  }
  function removeNumber(n: number) {
    setDrawn((prev) => prev.filter((x) => x !== n))
  }
  function undo() {
    setDrawn((prev) => prev.slice(0, -1))
  }
  function resetDrawn() {
    setConfirm({
      title: 'Zahlen zurücksetzen',
      message: 'Alle gezogenen Zahlen löschen? Die Scheine bleiben erhalten.',
      confirmLabel: 'Zurücksetzen',
      onConfirm: () => {
        setDrawn([])
        setConfirm(null)
      },
    })
  }

  const hasWinner = useMemo(() => tickets.some((t) => isWinner(t, drawnSet)), [tickets, drawnSet])

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-sm">
        <div className="flex items-center gap-2">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8" />
          <h1 className="text-lg font-bold text-slate-800">Kellerbingo</h1>
        </div>
        <div className="flex items-center gap-2">
          {tickets.length > 0 && (
            <button
              onClick={deleteAllTickets}
              className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-600 transition-colors hover:bg-red-100"
            >
              Alle löschen
            </button>
          )}
          <button
            onClick={openManual}
            className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
          >
            + Manuell
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-4xl space-y-4 pb-6">
          {hasWinner && (
            <div className="flex items-center gap-3 rounded-xl border-l-4 border-amber-500 bg-amber-100 px-4 py-3 text-amber-800 shadow-sm">
              <span className="text-2xl">🎉</span>
              <div>
                <p className="text-lg font-bold">BINGO!</p>
                <p className="text-sm opacity-90">Mindestens ein Schein ist voll.</p>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
          )}

          {busy && (
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600" />
              <p className="font-medium text-slate-600">Schein wird gescannt…</p>
            </div>
          )}

          {tickets.length === 0 && !busy && (
            <div className="px-4 py-16 text-center">
              <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-slate-100">
                <svg className="h-10 w-10 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              <p className="font-medium text-slate-500">Noch keine Scheine.</p>
              <p className="mt-1 text-sm text-slate-400">Scanne einen Schein mit der Kamera oder füge ihn manuell hinzu.</p>
              <button
                onClick={openManual}
                className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
              >
                + Schein manuell hinzufügen
              </button>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {sorted.map((ticket) => (
              <TicketCard key={ticket.id} ticket={ticket} drawn={drawnSet} onEdit={openEdit} onDelete={requestDelete} />
            ))}
          </div>
        </div>
      </main>

      {/* Camera / photo capture */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFile}
      />
      <button
        onClick={() => fileInputRef.current?.click()}
        disabled={busy}
        className="fixed bottom-28 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-violet-600 text-white shadow-lg transition-transform hover:scale-105 active:scale-95 disabled:opacity-50"
        title="Schein scannen"
        aria-label="Schein scannen"
      >
        <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      </button>

      {tickets.length > 0 && (
        <DrawnNumbersPanel drawn={drawn} onAdd={addNumber} onRemove={removeNumber} onUndo={undo} onReset={resetDrawn} />
      )}

      {editor && (
        <TicketEditor key={editor.seq} title={editor.title} draft={editor.draft} onSave={saveDraft} onCancel={cancelEditor} />
      )}

      {align && (
        <GridAligner
          src={align.src}
          initialTemplates={align.templates}
          onConfirm={runRecognition}
          onCancel={() => setAlign(null)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          onConfirm={confirm.onConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  )
}
