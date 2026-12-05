import { describe, expect, it } from 'vitest'
import { lowestPriced } from './offers'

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
