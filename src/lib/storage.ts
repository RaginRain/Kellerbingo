import type { Ticket } from '../types'

const TICKETS_KEY = 'kellerbingo.tickets.v1'
const DRAWN_KEY = 'kellerbingo.drawn.v1'

export function loadTickets(): Ticket[] {
  try {
    const raw = localStorage.getItem(TICKETS_KEY)
    return raw ? (JSON.parse(raw) as Ticket[]) : []
  } catch {
    return []
  }
}

export function saveTickets(tickets: Ticket[]): void {
  try {
    localStorage.setItem(TICKETS_KEY, JSON.stringify(tickets))
  } catch {
    /* storage full / unavailable – ignore */
  }
}

export function loadDrawn(): number[] {
  try {
    const raw = localStorage.getItem(DRAWN_KEY)
    return raw ? (JSON.parse(raw) as number[]) : []
  } catch {
    return []
  }
}

export function saveDrawn(drawn: number[]): void {
  try {
    localStorage.setItem(DRAWN_KEY, JSON.stringify(drawn))
  } catch {
    /* ignore */
  }
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}
