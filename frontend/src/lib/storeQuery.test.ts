import { describe, expect, it } from 'vitest'
import { activeFilterCount, filtersApiPath, productsApiPath, readStoreQuery, storeSearch } from './storeQuery'

describe('store query in the URL', () => {
  it('reads search, filters, sort and page', () => {
    const q = readStoreQuery(new URLSearchParams('q=elden%20ring&platform=steam&platform=xbox&region=europe&sort=price_asc&page=3'))
    expect(q).toEqual({ q: 'elden ring', platforms: ['steam', 'xbox'], regions: ['europe'], sort: 'price_asc', page: 3,
      priceFrom: null, priceTo: null, inStock: false })
  })

  it('falls back to defaults for missing or malformed values', () => {
    expect(readStoreQuery(new URLSearchParams('page=0&platform=Steam!&platform=steam&platform=steam'))).toEqual({
      q: '', platforms: ['steam'], regions: [], sort: '', page: 1, priceFrom: null, priceTo: null, inStock: false,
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

  it('keeps prices in euros in the page URL and sends cents to the API', () => {
    const q = readStoreQuery(new URLSearchParams('q=elden&price_from=10&price_to=29.99&in_stock=true'))
    expect([q.priceFrom, q.priceTo, q.inStock]).toEqual([1000, 2999, true])
    expect(storeSearch(q)).toBe('?q=elden&price_from=10&price_to=29.99&in_stock=true')
    expect(productsApiPath(q)).toBe('/api/products?q=elden&price_min=1000&price_max=2999&in_stock=true&page_size=24')
  })

  it('ignores prices that are not plain euro amounts', () => {
    for (const bad of ['-5', 'abc', '10.999', '1e3', '100000']) {
      expect(readStoreQuery(new URLSearchParams('price_from=' + bad)).priceFrom).toBeNull()
    }
    expect(readStoreQuery(new URLSearchParams('in_stock=yes')).inStock).toBe(false)
  })

  it('asks for filter counts under the same search and filters, without sort or page', () => {
    const q = readStoreQuery(new URLSearchParams('q=elden&platform=xbox&price_to=40&in_stock=true&sort=newest&page=2'))
    expect(filtersApiPath(q)).toBe('/api/catalog/filters?q=elden&platform=xbox&price_max=4000&in_stock=true')
    expect(activeFilterCount(q)).toBe(3)
  })
})
