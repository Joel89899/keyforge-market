import { describe, expect, it } from 'vitest'
import { addToCart, cartCount, parseCart, removeLine, setQuantity, MAX_LINES, MAX_QUANTITY } from './cart'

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
