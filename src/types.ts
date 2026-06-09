export const ROWS = 3
export const COLS = 6

/**
 * One field of the ticket grid.
 * - `value` is set for a bingo number cell (the only thing that can be crossed).
 * - `label` is set for a date / text cell (e.g. "31.03." or "Closing Party").
 * - both `null` means the field is empty.
 */
export interface Cell {
  value: number | null
  label: string | null
}

export interface Ticket {
  /** Stable internal id (used as React key and for persistence). */
  id: string
  /** Ticket serial from the reticle, e.g. "99/400" (from "Schein 99/400"). */
  serial: string
  /** 3 rows x 6 columns of number/label/empty fields. */
  grid: Cell[][]
  /** Optional heading text from the 7th column (event / date info). */
  note?: string
  /**
   * Dominant colour of the physical ticket (hex, e.g. "#7c3aed"), sampled from
   * the scan. Drives the digital copy's styling so each card matches its paper.
   */
  color?: string
  createdAt: number
  /** Small data-URL preview of the captured photo, if scanned. */
  thumb?: string
  /**
   * Transient data-URL of the scan annotated with the detected number boxes.
   * Only present right after a scan (shown in the verify dialog); not persisted.
   */
  overlay?: string
}

/** A freshly recognised ticket before it is saved (no id yet). */
export type DraftTicket = Omit<Ticket, 'id' | 'createdAt'>

export function emptyCell(): Cell {
  return { value: null, label: null }
}

export function emptyGrid(): Cell[][] {
  return Array.from({ length: ROWS }, () => Array.from({ length: COLS }, emptyCell))
}
