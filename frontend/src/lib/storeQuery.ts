// The store page keeps its whole state in the URL, so searches and filters can be shared,
// bookmarked and restored with the back button.

export type StoreQuery = {
  q: string
  platforms: string[]
  regions: string[]
  sort: string // '' means the server default: relevance with a query, popular without
  page: number
}

export const PAGE_SIZE = 24

const slug = /^[a-z0-9-]{1,40}$/

export function readStoreQuery(sp: URLSearchParams): StoreQuery {
  const page = Number(sp.get('page'))
  return {
    q: (sp.get('q') ?? '').trim(),
    platforms: unique(sp.getAll('platform').filter((s) => slug.test(s))),
    regions: unique(sp.getAll('region').filter((s) => slug.test(s))),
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
  if (q.sort) sp.set('sort', q.sort)
  if (q.page && q.page > 1) sp.set('page', String(q.page))
  const s = sp.toString()
  return s ? '?' + s : ''
}

/** The /api/products query string for the store state. */
export function productsApiPath(q: StoreQuery): string {
  const sp = new URLSearchParams(storeSearch(q))
  sp.set('page_size', String(PAGE_SIZE))
  return '/api/products?' + sp.toString()
}

function unique(xs: string[]): string[] {
  return [...new Set(xs)]
}
