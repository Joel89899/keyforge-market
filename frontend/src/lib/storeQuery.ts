// The store page keeps its whole state in the URL, so searches and filters can be shared,
// bookmarked and restored with the back button. Prices are whole or decimal euros in the page
// URL (price_to=30) and integer cents towards the API (price_max=3000).

export type StoreQuery = {
  q: string
  platforms: string[]
  regions: string[]
  priceFrom: number | null // cents
  priceTo: number | null // cents
  inStock: boolean
  sort: string // '' means the server default: relevance with a query, popular without
  page: number
}

export const PAGE_SIZE = 24

const slug = /^[a-z0-9-]{1,40}$/
const euros = /^\d{1,4}(\.\d{1,2})?$/ // up to 9999.99, below the API's 10,000 euro ceiling

/** Parses a plain euro amount ("29.99") to cents, or null. */
export function eurosToCents(s: string | null): number | null {
  const v = (s ?? '').trim()
  return euros.test(v) ? Math.round(Number(v) * 100) : null
}

export function centsToEuros(c: number): string {
  return c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2)
}

export function readStoreQuery(sp: URLSearchParams): StoreQuery {
  const page = Number(sp.get('page'))
  return {
    q: (sp.get('q') ?? '').trim(),
    platforms: unique(sp.getAll('platform').filter((s) => slug.test(s))),
    regions: unique(sp.getAll('region').filter((s) => slug.test(s))),
    priceFrom: eurosToCents(sp.get('price_from')),
    priceTo: eurosToCents(sp.get('price_to')),
    inStock: sp.get('in_stock') === 'true',
    sort: sp.get('sort') ?? '',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  }
}

/** The store URL's query string for q, leaving out defaults so links stay short. */
export function storeSearch(q: Partial<StoreQuery>): string {
  const sp = new URLSearchParams()
  if (q.q) sp.set('q', q.q)
  for (const p of q.platforms ?? []) sp.append('platform', p)
  for (const r of q.regions ?? []) sp.append('region', r)
  if (q.priceFrom != null) sp.set('price_from', centsToEuros(q.priceFrom))
  if (q.priceTo != null) sp.set('price_to', centsToEuros(q.priceTo))
  if (q.inStock) sp.set('in_stock', 'true')
  if (q.sort) sp.set('sort', q.sort)
  if (q.page && q.page > 1) sp.set('page', String(q.page))
  const s = sp.toString()
  return s ? '?' + s : ''
}

/** Search and filters in the API's terms (cents), shared by the product list and the filter counts. */
function apiFilters(q: StoreQuery): URLSearchParams {
  const sp = new URLSearchParams()
  if (q.q) sp.set('q', q.q)
  for (const p of q.platforms) sp.append('platform', p)
  for (const r of q.regions) sp.append('region', r)
  if (q.priceFrom != null) sp.set('price_min', String(q.priceFrom))
  if (q.priceTo != null) sp.set('price_max', String(q.priceTo))
  if (q.inStock) sp.set('in_stock', 'true')
  return sp
}

/** The /api/products query string for the store state. */
export function productsApiPath(q: StoreQuery): string {
  const sp = apiFilters(q)
  if (q.sort) sp.set('sort', q.sort)
  if (q.page > 1) sp.set('page', String(q.page))
  sp.set('page_size', String(PAGE_SIZE))
  return '/api/products?' + sp.toString()
}

/** The /api/catalog/filters path: counts under the same search and filters (no sort or page). */
export function filtersApiPath(q: StoreQuery): string {
  const s = apiFilters(q).toString()
  return '/api/catalog/filters' + (s ? '?' + s : '')
}

/** How many filters are switched on (the search text is not a filter). */
export function activeFilterCount(q: StoreQuery): number {
  return q.platforms.length + q.regions.length + (q.priceFrom != null || q.priceTo != null ? 1 : 0) + (q.inStock ? 1 : 0)
}

function unique(xs: string[]): string[] {
  return [...new Set(xs)]
}
