import { useSyncExternalStore } from 'react'

// The cart lives only in this browser (approved design): offer ids and quantities in
// localStorage. Prices, titles and stock always come from the server (/api/cart/quote), so a
// stored cart can never change what is charged. Limits mirror the checkout API's own checks.

export type CartLine = { offerId: number; quantity: number }
export type AddOutcome = 'added' | 'increased' | 'quantity_limit' | 'stock_limit' | 'line_limit'

export const MAX_LINES = 10
export const MAX_QUANTITY = 5
const STORAGE_KEY = 'kf-cart-v1'

export function addToCart(lines: CartLine[], offerId: number, stock: number): { outcome: AddOutcome; lines: CartLine[] } {
  const current = lines.find((l) => l.offerId === offerId)
  const have = current?.quantity ?? 0
  if (have >= MAX_QUANTITY) return { outcome: 'quantity_limit', lines }
  if (have >= stock) return { outcome: 'stock_limit', lines }
  if (!current) {
    if (lines.length >= MAX_LINES) return { outcome: 'line_limit', lines }
    return { outcome: 'added', lines: [...lines, { offerId, quantity: 1 }] }
  }
  return { outcome: 'increased', lines: lines.map((l) => (l.offerId === offerId ? { ...l, quantity: have + 1 } : l)) }
}

export function setQuantity(lines: CartLine[], offerId: number, quantity: number): CartLine[] {
  const q = Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(quantity) || 1))
  return lines.map((l) => (l.offerId === offerId ? { ...l, quantity: q } : l))
}

export function removeLine(lines: CartLine[], offerId: number): CartLine[] {
  return lines.filter((l) => l.offerId !== offerId)
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((n, l) => n + l.quantity, 0)
}

/** Reads a stored cart, dropping anything malformed. The first entry for an offer wins. */
export function parseCart(raw: string | null): CartLine[] {
  let data: unknown
  try {
    data = JSON.parse(raw ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const out: CartLine[] = []
  for (const item of data) {
    if (out.length >= MAX_LINES) break
    const { offerId, quantity } = (item ?? {}) as Record<string, unknown>
    if (!Number.isSafeInteger(offerId) || (offerId as number) <= 0) continue
    if (!Number.isInteger(quantity) || (quantity as number) < 1) continue
    if (out.some((l) => l.offerId === offerId)) continue
    out.push({ offerId: offerId as number, quantity: Math.min(MAX_QUANTITY, quantity as number) })
  }
  return out
}

// ---------- browser store ----------
// useSyncExternalStore needs a stable snapshot, so the parsed cart is cached by its raw string.

let cachedRaw: string | null | undefined
let cachedLines: CartLine[] = []
const listeners = new Set<() => void>()

function read(): CartLine[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    // storage blocked (private mode settings): behave as an empty cart
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedLines = parseCart(raw)
  }
  return cachedLines
}

export function writeCart(lines: CartLine[]) {
  try {
    if (lines.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(lines))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore: the cart then lasts only for this page view
    cachedRaw = JSON.stringify(lines)
    cachedLines = lines
  }
  listeners.forEach((l) => l())
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) onChange() // another tab changed the cart
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

/** The cart as stored right now, for code that runs after an await (a render's copy may be old). */
export function currentCart(): CartLine[] {
  return read()
}

export function useCart(): CartLine[] {
  return useSyncExternalStore(subscribe, read, () => [])
}
