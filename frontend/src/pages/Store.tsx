import { Link, useNavigate, useSearchParams } from 'react-router'
import { ProductCard, ProductGridSkeleton } from '../components/ProductCard'
import type { FilterOption, Filters, ProductList } from '../lib/api'
import { PAGE_SIZE, productsApiPath, readStoreQuery, storeSearch, type StoreQuery } from '../lib/storeQuery'
import { useApi, useDocumentTitle } from '../lib/useApi'
import { LoadError } from './Home'

const SORT_LABELS: Record<string, string> = {
  relevance: 'Best match',
  popular: 'Most popular',
  price_asc: 'Price, low to high',
  price_desc: 'Price, high to low',
  discount: 'Biggest discount',
  newest: 'Newest release',
}

// Search results and browsing share this page. Stage 6 adds the price and stock filters.
export function Store() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const q = readStoreQuery(params)
  const list = useApi<ProductList>(productsApiPath(q))
  const filters = useApi<Filters>('/api/catalog/filters')
  const heading = q.q ? `Results for “${q.q}”` : 'All games'
  useDocumentTitle(heading)

  const go = (next: Partial<StoreQuery>) => navigate(`/store${storeSearch({ ...q, page: 1, ...next })}`)
  const toggle = (xs: string[], v: string) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v])
  const hasFilters = q.platforms.length + q.regions.length > 0
  const sorts = (filters.data?.sorts ?? Object.keys(SORT_LABELS)).filter((s) => s !== 'relevance' || q.q)
  const sort = q.sort || (q.q ? 'relevance' : 'popular')

  return (
    <div className="wrap store">
      <h1 className="store-title">{heading}</h1>

      {filters.status === 'ok' && (
        <div className="store-filters">
          <FilterGroup label="Platform" options={filters.data.platforms} selected={q.platforms}
            onToggle={(s) => go({ platforms: toggle(q.platforms, s) })} />
          <FilterGroup label="Region" options={filters.data.regions} selected={q.regions}
            onToggle={(s) => go({ regions: toggle(q.regions, s) })} />
          {hasFilters && (
            <button type="button" className="link-button" onClick={() => go({ platforms: [], regions: [] })}>
              Clear filters
            </button>
          )}
        </div>
      )}

      <div className="store-toolbar">
        <p className="store-count" aria-live="polite">
          {list.status === 'ok' ? (list.data.total === 1 ? '1 game' : `${list.data.total} games`) : ' '}
        </p>
        <label className="sort">
          <span>Sort by</span>
          <select value={sort} onChange={(e) => go({ sort: e.target.value })}>
            {sorts.map((s) => <option key={s} value={s}>{SORT_LABELS[s] ?? s}</option>)}
          </select>
        </label>
      </div>

      {list.status === 'loading' && <ProductGridSkeleton count={12} />}
      {list.status === 'error' && (list.error.status === 400
        ? <div className="empty" role="alert"><p>Some search settings are not valid: {Object.values(list.error.fields).join(', ') || list.error.message}.</p><Link to="/store">Start a new search</Link></div>
        : <LoadError message="The results could not load." onRetry={list.retry} />)}
      {list.status === 'ok' && list.data.items.length === 0 && (
        <div className="empty">
          <h2>{q.q ? `No games match “${q.q}”` : 'No games match these filters'}</h2>
          <p>
            {q.q ? 'Check the spelling or try fewer words. Search also finds partial names, like “eldn” for Elden Ring.' : 'Try another platform or region.'}
          </p>
          <p className="empty-actions">
            {hasFilters && <button type="button" className="button button-secondary" onClick={() => go({ platforms: [], regions: [] })}>Remove filters</button>}
            <Link to="/store" className="button button-primary">Browse all games</Link>
          </p>
        </div>
      )}
      {list.status === 'ok' && list.data.items.length > 0 && (
        <>
          <ul className="product-grid">
            {list.data.items.map((p) => <li key={p.slug}><ProductCard product={p} headingLevel={2} /></li>)}
          </ul>
          <Pagination q={q} total={list.data.total} />
        </>
      )}
    </div>
  )
}

function FilterGroup({ label, options, selected, onToggle }: {
  label: string; options: FilterOption[]; selected: string[]; onToggle: (slug: string) => void
}) {
  return (
    <fieldset className="filter-group">
      <legend>{label}</legend>
      {options.map((o) => (
        <button key={o.slug} type="button" className="chip" aria-pressed={selected.includes(o.slug)} onClick={() => onToggle(o.slug)}>
          {o.name} <span className="chip-count">{o.product_count}</span>
        </button>
      ))}
    </fieldset>
  )
}

function Pagination({ q, total }: { q: StoreQuery; total: number }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages === 1) return null
  return (
    <nav className="pagination" aria-label="Pages">
      {q.page > 1 ? <Link to={`/store${storeSearch({ ...q, page: q.page - 1 })}`} rel="prev">Previous page</Link> : <span />}
      <span>Page {q.page} of {pages}</span>
      {q.page < pages ? <Link to={`/store${storeSearch({ ...q, page: q.page + 1 })}`} rel="next">Next page</Link> : <span />}
    </nav>
  )
}
