import { describe, expect, it } from 'vitest'
import { productsApiPath, readStoreQuery, storeSearch } from './storeQuery'

describe('store query in the URL', () => {
  it('reads search, filters, sort and page', () => {
    const q = readStoreQuery(new URLSearchParams('q=elden%20ring&platform=steam&platform=xbox&region=europe&sort=price_asc&page=3'))
    expect(q).toEqual({ q: 'elden ring', platforms: ['steam', 'xbox'], regions: ['europe'], sort: 'price_asc', page: 3 })
  })

  it('falls back to defaults for missing or malformed values', () => {
    expect(readStoreQuery(new URLSearchParams('page=0&platform=Steam!&platform=steam&platform=steam'))).toEqual({
      q: '', platforms: ['steam'], regions: [], sort: '', page: 1,
    })
    expect(readStoreQuery(new URLSearchParams('page=2.5')).page).toBe(1)
  })

  it('writes short links that leave defaults out', () => {
    expect(storeSearch({})).toBe('')
    expect(storeSearch({ q: 'gta', page: 1 })).toBe('?q=gta')
    expect(storeSearch({ platforms: ['playstation'], sort: 'discount', page: 2 })).toBe('?platform=playstation&sort=discount&page=2')
  })

  it('asks the API for a fixed page size', () => {
    expect(productsApiPath(readStoreQuery(new URLSearchParams('q=hades&page=2')))).toBe('/api/products?q=hades&page=2&page_size=24')
  })
})
