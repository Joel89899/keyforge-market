// Types mirror the Go API's JSON (backend/internal/catalog and home). Money is integer euro cents.

export type Ref = { slug: string; name: string }

export type ProductSummary = {
  slug: string
  title: string
  platform: Ref
  region: Ref
  cover: { hue_a: number; hue_b: number }
  release_date: string
  list_price_cents: number
  from_price_cents: number | null // cheapest in-stock offer; null when sold out
  discount_percent: number | null
  offer_count: number
  in_stock: boolean
}

export type Seller = { slug: string; name: string; rating: number; sales_count: number; verified: boolean }
export type Offer = { id: number; seller: Seller; price_cents: number; stock: number; in_stock: boolean }

export type ProductDetail = ProductSummary & {
  developer: string
  description: string
  offers: Offer[]
  editions: ProductSummary[]
}

export type ProductList = {
  items: ProductSummary[]
  total: number
  page: number
  page_size: number
  sort: string
  query: string
}

export type FilterOption = Ref & { product_count: number }
export type Filters = {
  platforms: FilterOption[]
  regions: FilterOption[]
  price_min_cents: number
  price_max_cents: number
  sorts: string[]
}

export type Suggestion = Pick<ProductSummary, 'slug' | 'title' | 'platform' | 'region' | 'from_price_cents'>
export type Suggestions = { query: string; items: Suggestion[] }

export type SectionRef = { id: string; kind: string; title: string }
export type Layout = { sections: SectionRef[] }
export type FeaturedSection = SectionRef & { kind: 'featured'; data: { product: ProductSummary; blurb: string } }
export type ProductsSection = SectionRef & { kind: 'best_sellers' | 'deals'; data: { products: ProductSummary[] } }
export type Section = FeaturedSection | ProductsSection

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>
  /** The whole error response, for errors that carry more (a declined checkout returns the order). */
  readonly body: unknown
  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}, body: unknown = null) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
    this.body = body
  }
}

export type QuoteLine = {
  offer_id: number
  quantity: number
  status: 'ok' | 'insufficient_stock' | 'unavailable'
  available: number
  unit_price_cents: number
  line_total_cents: number
  product: { slug: string; title: string; platform: string; region: string; cover_hue_a: number; cover_hue_b: number }
  seller: { name: string; rating: number; verified: boolean }
}
export type Quote = { lines: QuoteLine[]; total_cents: number; purchasable: boolean }

export function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { signal, headers: { Accept: 'application/json' } })
}

/** POSTs JSON. The browser adds the Origin header the API's cross-site check requires. */
export function postJSON<T>(path: string, body: unknown, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

// ---------- orders ----------

export type KeyRef = { id: string; revealed_at: string | null }
export type OrderItem = {
  id: string
  offer_id: number
  product_slug: string
  product_title: string
  platform_name: string
  region_name: string
  seller_name: string
  unit_price_cents: number
  quantity: number
  keys: KeyRef[] // ids only; codes come from the reveal endpoint
}
export type Order = {
  id: string
  status: 'paid' | 'failed'
  total_cents: number
  currency: string
  created_at: string
  paid_at: string | null
  decline_reason?: string
  items: OrderItem[]
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const signal = init.signal
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (err) {
    if (signal?.aborted) throw err
    throw new ApiError(0, 'network', 'The store could not be reached. Check your connection and try again.')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string; fields?: Record<string, string> } } | null
    throw new ApiError(res.status, body?.error?.code ?? 'http_' + res.status, body?.error?.message ?? 'The request failed.', body?.error?.fields, body)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}
