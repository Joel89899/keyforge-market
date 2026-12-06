import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addToCart, cartCount, cartKey, cartOwner, cartReady, cartSignedIn, claimUnclaimedCart, currentCart, discardUnclaimedCart,
  mergeCarts, moveGuestCartIntoAccount, parseCart, removeLine, setCartOwner, setQuantity, userOwner, writeCart, writeCartOf,
  LEGACY_KEY, MAX_LINES, MAX_QUANTITY, UNCLAIMED_KEY, type CartLine,
} from './cart'

describe('cart rules (mirror the checkout API limits)', () => {
  it('adds a new offer, then raises its quantity', () => {
    let r = addToCart([], 7, 4)
    expect(r).toEqual({ outcome: 'added', lines: [{ offerId: 7, quantity: 1 }] })
    r = addToCart(r.lines, 7, 4)
    expect(r).toEqual({ outcome: 'increased', lines: [{ offerId: 7, quantity: 2 }] })
  })

  it('never goes above the stock the buyer was shown', () => {
    const r = addToCart([{ offerId: 7, quantity: 2 }], 7, 2)
    expect(r.outcome).toBe('stock_limit')
    expect(r.lines).toEqual([{ offerId: 7, quantity: 2 }])
  })

  it('never goes above five of one offer', () => {
    const r = addToCart([{ offerId: 7, quantity: MAX_QUANTITY }], 7, 50)
    expect(r.outcome).toBe('quantity_limit')
    expect(r.lines[0].quantity).toBe(5)
  })

  it('refuses an eleventh different offer', () => {
    const full = Array.from({ length: MAX_LINES }, (_, i) => ({ offerId: i + 1, quantity: 1 }))
    const r = addToCart(full, 99, 3)
    expect(r.outcome).toBe('line_limit')
    expect(r.lines).toHaveLength(10)
    expect(addToCart(full, 1, 3).outcome).toBe('increased') // existing lines can still grow
  })

  it('refuses an offer with no stock', () => {
    expect(addToCart([], 7, 0).outcome).toBe('stock_limit')
  })

  it('sets quantities within 1 to 5 and removes lines', () => {
    const lines = [{ offerId: 1, quantity: 1 }, { offerId: 2, quantity: 3 }]
    expect(setQuantity(lines, 2, 9)).toEqual([{ offerId: 1, quantity: 1 }, { offerId: 2, quantity: 5 }])
    expect(setQuantity(lines, 2, 0)).toEqual([{ offerId: 1, quantity: 1 }, { offerId: 2, quantity: 1 }])
    expect(removeLine(lines, 1)).toEqual([{ offerId: 2, quantity: 3 }])
    expect(cartCount(lines)).toBe(4)
  })

  it('reads stored carts defensively: bad JSON, bad values, duplicates, too many lines', () => {
    expect(parseCart(null)).toEqual([])
    expect(parseCart('not json')).toEqual([])
    expect(parseCart('{"offerId":1}')).toEqual([])
    expect(parseCart(JSON.stringify([
      { offerId: 1, quantity: 2 }, { offerId: 1, quantity: 9 }, { offerId: -3, quantity: 1 },
      { offerId: 2.5, quantity: 1 }, { offerId: 4, quantity: 0 }, { offerId: 5, quantity: 'x' }, { offerId: 6, quantity: 8 },
    ]))).toEqual([{ offerId: 1, quantity: 2 }, { offerId: 6, quantity: 5 }])
    const many = JSON.stringify(Array.from({ length: 14 }, (_, i) => ({ offerId: i + 1, quantity: 1 })))
    expect(parseCart(many)).toHaveLength(10)
  })
})

const L = (offerId: number, quantity: number): CartLine => ({ offerId, quantity })

describe('merging a cart into another (decision 40)', () => {
  it('keeps the receiving cart and its order, and appends new offers in their order', () => {
    expect(mergeCarts([L(1, 1), L(2, 2)], [L(9, 1), L(3, 4)])).toEqual({ lines: [L(1, 1), L(2, 2), L(9, 1), L(3, 4)], leftover: [] })
  })

  it('takes the larger quantity of an offer in both carts, never the sum', () => {
    expect(mergeCarts([L(1, 2), L(2, 4)], [L(1, 3), L(2, 1)]).lines).toEqual([L(1, 3), L(2, 4)])
    expect(mergeCarts([L(1, 5)], [L(1, 5)]).lines).toEqual([L(1, 5)])
  })

  it('changes nothing when the same carts are merged twice', () => {
    const once = mergeCarts([L(1, 2)], [L(1, 1), L(2, 3)]).lines
    expect(mergeCarts(once, [L(1, 1), L(2, 3)]).lines).toEqual(once)
  })

  it('returns offers that would make an eleventh line as leftover, without dropping them', () => {
    const full = Array.from({ length: MAX_LINES }, (_, i) => L(i + 1, 1))
    const r = mergeCarts(full, [L(3, 4), L(50, 1), L(51, 2)])
    expect(r.lines).toHaveLength(MAX_LINES)
    expect(r.lines[2]).toEqual(L(3, 4)) // an offer already there can still change
    expect(r.leftover).toEqual([L(50, 1), L(51, 2)])
  })
})

/** A small in-memory stand-in for the browser's localStorage. */
class MemoryStorage {
  data = new Map<string, string>()
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) { this.data.set(k, String(v)) }
  removeItem(k: string) { this.data.delete(k) }
}

describe('carts per owner in browser storage', () => {
  let store: MemoryStorage
  const stored = (key: string) => parseCart(store.getItem(key))
  const ALICE = '6a1f0c1e-0000-4000-8000-00000000000a'
  const BOB = '6a1f0c1e-0000-4000-8000-00000000000b'

  beforeEach(() => {
    store = new MemoryStorage()
    vi.stubGlobal('localStorage', store)
    setCartOwner(null)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows and writes no cart while the session is unknown', async () => {
    store.setItem(cartKey('guest'), JSON.stringify([L(1, 1)]))
    expect(currentCart()).toEqual([])
    writeCart([L(2, 1)])
    expect(stored(cartKey('guest'))).toEqual([L(1, 1)])
    let ready = false
    const waiting = cartReady().then(() => { ready = true })
    await Promise.resolve()
    expect(ready).toBe(false)
    setCartOwner('guest')
    await waiting
    expect(currentCart()).toEqual([L(1, 1)])
  })

  it('merges the guest cart into the account at sign-in and empties the guest cart', () => {
    store.setItem(cartKey(userOwner(ALICE)), JSON.stringify([L(1, 1)]))
    setCartOwner('guest')
    writeCart([L(1, 3), L(2, 1)])
    cartSignedIn(ALICE)
    expect(cartOwner()).toBe(userOwner(ALICE))
    expect(currentCart()).toEqual([L(1, 3), L(2, 1)])
    expect(store.getItem(cartKey('guest'))).toBeNull()
  })

  it('keeps an account cart through sign-out, and restores it at the next sign-in', () => {
    setCartOwner('guest')
    cartSignedIn(ALICE)
    writeCart([L(4, 2)])
    setCartOwner('guest') // signed out
    expect(currentCart()).toEqual([])
    cartSignedIn(ALICE)
    expect(currentCart()).toEqual([L(4, 2)])
  })

  it('keeps two accounts apart, and a removal stays removed', () => {
    setCartOwner('guest')
    cartSignedIn(ALICE)
    writeCart([L(1, 1), L(2, 1)])
    writeCart(currentCart().filter((l) => l.offerId !== 2)) // Alice removes offer 2
    setCartOwner('guest')
    cartSignedIn(BOB)
    expect(currentCart()).toEqual([])
    writeCart([L(9, 1)])
    setCartOwner('guest')
    cartSignedIn(ALICE)
    expect(currentCart()).toEqual([L(1, 1)])
  })

  it('leaves the guest cart alone when a page load finds an existing session', () => {
    store.setItem(cartKey('guest'), JSON.stringify([L(7, 1)]))
    setCartOwner(userOwner(ALICE))
    expect(currentCart()).toEqual([])
    expect(stored(cartKey('guest'))).toEqual([L(7, 1)])
  })

  it('keeps guest lines that do not fit in the guest cart', () => {
    store.setItem(cartKey(userOwner(ALICE)), JSON.stringify(Array.from({ length: MAX_LINES }, (_, i) => L(i + 1, 1))))
    store.setItem(cartKey('guest'), JSON.stringify([L(1, 2), L(77, 1)]))
    setCartOwner('guest')
    cartSignedIn(ALICE)
    expect(currentCart()[0]).toEqual(L(1, 2))
    expect(stored(cartKey('guest'))).toEqual([L(77, 1)])
  })

  it('adds waiting guest lines once the account cart has room, and never while a guest', () => {
    store.setItem(cartKey('guest'), JSON.stringify([L(77, 1)]))
    setCartOwner('guest')
    moveGuestCartIntoAccount()
    expect(stored(cartKey('guest'))).toEqual([L(77, 1)])
    setCartOwner(userOwner(ALICE))
    writeCart([L(1, 1)])
    moveGuestCartIntoAccount()
    expect(currentCart()).toEqual([L(1, 1), L(77, 1)])
    expect(store.getItem(cartKey('guest'))).toBeNull()
  })

  it("clearing the buyer's cart leaves the guest and other accounts alone", () => {
    store.setItem(cartKey('guest'), JSON.stringify([L(7, 1)]))
    store.setItem(cartKey(userOwner(BOB)), JSON.stringify([L(8, 1)]))
    setCartOwner(userOwner(ALICE))
    writeCart([L(1, 1)])
    writeCartOf(userOwner(ALICE), [])
    expect(store.getItem(cartKey(userOwner(ALICE)))).toBeNull()
    expect(stored(cartKey('guest'))).toEqual([L(7, 1)])
    expect(stored(cartKey(userOwner(BOB)))).toEqual([L(8, 1)])
  })

  it('moves a legacy cart aside: no owner gets it until a visitor adds it', () => {
    store.setItem(LEGACY_KEY, JSON.stringify([L(5, 2), L(6, 1)]))
    setCartOwner(userOwner(ALICE))
    expect(store.getItem(LEGACY_KEY)).toBeNull()
    expect(currentCart()).toEqual([])
    expect(stored(UNCLAIMED_KEY)).toEqual([L(5, 2), L(6, 1)])
    setCartOwner('guest')
    cartSignedIn(BOB) // a sign-in does not merge it either
    expect(currentCart()).toEqual([])
    writeCart([L(5, 1)])
    claimUnclaimedCart()
    expect(currentCart()).toEqual([L(5, 2), L(6, 1)])
    expect(store.getItem(UNCLAIMED_KEY)).toBeNull()
  })

  it('removes a legacy cart for good when the visitor chooses to', () => {
    store.setItem(LEGACY_KEY, JSON.stringify([L(5, 2)]))
    setCartOwner('guest')
    discardUnclaimedCart()
    expect(store.getItem(UNCLAIMED_KEY)).toBeNull()
    expect(store.getItem(LEGACY_KEY)).toBeNull()
    expect(currentCart()).toEqual([])
  })
})
