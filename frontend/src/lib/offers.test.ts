import { describe, expect, it } from 'vitest'
import { cheapestAvailable, lowestPriced } from './offers'

const offer = (id: number, price_cents: number, in_stock = true) => ({ id, price_cents, in_stock })

describe('lowestPriced', () => {
  it('marks every in-stock offer tied for the lowest price', () => {
    const ids = lowestPriced([offer(1, 999), offer(2, 899), offer(3, 899), offer(4, 1299)])
    expect([...ids].sort()).toEqual([2, 3])
  })

  it('ignores sold-out offers, even when they are cheaper', () => {
    expect([...lowestPriced([offer(1, 500, false), offer(2, 899), offer(3, 999)])]).toEqual([2])
  })

  it('is empty when nothing is in stock', () => {
    expect(lowestPriced([offer(1, 500, false)]).size).toBe(0)
    expect(lowestPriced([]).size).toBe(0)
  })
})

describe('cheapestAvailable', () => {
  const o = (id: number, price_cents: number, stock: number, rating = 4) => ({ id, price_cents, stock, in_stock: stock > 0, seller: { rating } })

  it('picks the lowest-priced offer that has keys', () => {
    expect(cheapestAvailable([o(1, 999, 3), o(2, 500, 0), o(3, 899, 1)])?.id).toBe(3)
  })

  it('breaks a price tie by the better seller rating, as the product page lists them', () => {
    expect(cheapestAvailable([o(1, 899, 2, 4.1), o(2, 899, 2, 4.8)])?.id).toBe(2)
  })

  it('returns nothing when every seller is sold out', () => {
    expect(cheapestAvailable([o(1, 899, 0), o(2, 999, 0)])).toBeUndefined()
  })
})
