import type { CartLine } from './cart'

// Idempotency keys for checkout (see docs/decisions.md 8 and 23). One key covers one attempt to
// buy one cart. The key is reused only while the outcome of the last request is unknown (the
// network failed or the server erred), so retrying can never buy twice; the server then replays
// the original order. Any definite answer ends the attempt, and the next one gets a fresh key:
// a declined order stays declined under its key, so retrying with the same key would only replay
// the decline.

export type Attempt = { key: string; cart: string }

/** The cart as the server fingerprints it: offer ids and quantities, order-independent. */
function cartFingerprint(lines: CartLine[]): string {
  return [...lines].sort((a, b) => a.offerId - b.offerId).map((l) => `${l.offerId}:${l.quantity}`).join(';')
}

/** The attempt to use for buying `lines`: the unfinished one for the same cart, or a new one. */
export function attemptFor(previous: Attempt | null, lines: CartLine[], newKey: () => string): Attempt {
  const cart = cartFingerprint(lines)
  if (previous && previous.cart === cart) return previous
  return { key: newKey(), cart }
}

/** What to keep after a response with this HTTP status (0 = no response at all). */
export function settle(attempt: Attempt, status: number): Attempt | null {
  const unknown = status === 0 || status >= 500
  return unknown ? attempt : null
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID()
}
