import type { Cell, Ticket } from '../types'

/** All bingo numbers present on the ticket (ignores dates/empty fields). */
export function allNumbers(ticket: Ticket): number[] {
  const out: number[] = []
  for (const row of ticket.grid) {
    for (const cell of row) {
      if (cell.value !== null) out.push(cell.value)
    }
  }
  return out
}

export function isCrossed(cell: Cell, drawn: Set<number>): boolean {
  return cell.value !== null && drawn.has(cell.value)
}

/** How many of the ticket's numbers have been drawn. */
export function crossedCount(ticket: Ticket, drawn: Set<number>): number {
  return allNumbers(ticket).filter((n) => drawn.has(n)).length
}

export function numberCount(ticket: Ticket): number {
  return allNumbers(ticket).length
}

/** A row "wins" when it has at least one number and all its numbers are drawn. */
export function rowComplete(row: Cell[], drawn: Set<number>): boolean {
  const numbers = row.filter((c) => c.value !== null)
  return numbers.length > 0 && numbers.every((c) => drawn.has(c.value as number))
}

/** Full ticket win: every row that contains numbers is complete. */
export function isWinner(ticket: Ticket, drawn: Set<number>): boolean {
  const rowsWithNumbers = ticket.grid.filter((row) => row.some((c) => c.value !== null))
  return rowsWithNumbers.length > 0 && rowsWithNumbers.every((row) => rowComplete(row, drawn))
}

/** Numbers still missing for the ticket to be a full winner. */
export function missingNumbers(ticket: Ticket, drawn: Set<number>): number[] {
  return allNumbers(ticket).filter((n) => !drawn.has(n))
}

/**
 * Sort tickets by progress: most crossed numbers first, then fewest remaining,
 * then by serial for a stable order.
 */
export function sortByProgress(tickets: Ticket[], drawn: Set<number>): Ticket[] {
  return [...tickets].sort((a, b) => {
    const ca = crossedCount(a, drawn)
    const cb = crossedCount(b, drawn)
    if (cb !== ca) return cb - ca
    const ma = missingNumbers(a, drawn).length
    const mb = missingNumbers(b, drawn).length
    if (ma !== mb) return ma - mb
    return a.serial.localeCompare(b.serial)
  })
}
