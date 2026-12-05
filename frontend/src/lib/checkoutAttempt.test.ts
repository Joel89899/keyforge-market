import { describe, expect, it } from 'vitest'
import { attemptFor, settle } from './checkoutAttempt'

const lines = [{ offerId: 7, quantity: 1 }, { offerId: 3, quantity: 2 }]
let n = 0
const newKey = () => `key-${++n}`

describe('idempotency keys for checkout attempts', () => {
  it('starts a new attempt with a new key', () => {
    expect(attemptFor(null, lines, () => 'key-a')).toEqual({ key: 'key-a', cart: '3:2;7:1' })
  })

  it('reuses the key when the previous outcome is unknown, so a retry cannot buy twice', () => {
    const first = attemptFor(null, lines, newKey)
    for (const status of [0, 500, 502, 503, 504]) {
      const kept = settle(first, status)
      expect(kept, String(status)).toBe(first)
      expect(attemptFor(kept, lines, newKey).key).toBe(first.key)
    }
  })

  it('uses a fresh key after any definite answer: paid, replayed, declined, out of stock, invalid, signed out', () => {
    const first = attemptFor(null, lines, newKey)
    for (const status of [200, 201, 400, 401, 402, 409, 422, 429]) {
      expect(settle(first, status), String(status)).toBeNull()
    }
    expect(attemptFor(settle(first, 402), lines, newKey).key).not.toBe(first.key)
  })

  it('uses a fresh key when the cart changed, and ignores line order', () => {
    const first = attemptFor(null, lines, newKey)
    expect(attemptFor(first, [...lines].reverse(), newKey).key).toBe(first.key)
    expect(attemptFor(first, [{ offerId: 7, quantity: 2 }, { offerId: 3, quantity: 2 }], newKey).key).not.toBe(first.key)
  })
})
