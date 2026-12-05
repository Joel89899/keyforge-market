import { useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { ProductCard, ProductGridSkeleton } from '../components/ProductCard'
import type { FilterOption, Filters, ProductList } from '../lib/api'
import { formatEUR } from '../lib/money'
import {
  PAGE_SIZE, activeFilterCount, centsToEuros, eurosToCents, filtersApiPath, productsApiPath, readStoreQuery, storeSearch,
  type StoreQuery,
} from '../lib/storeQuery'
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

const CLEARED: Partial<StoreQuery> = { platforms: [], regions: [], priceFrom: null, priceTo: null, inStock: false }

// Search results and browsing share this page. Every filter combines with the search text and
// the other filters, and all of it lives in the URL. Filter counts come from the API under the
// same search and filters, so a count never promises results the list will not show.
export function Store() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const q = readStoreQuery(params)
  const list = useApi<ProductList>(productsApiPath(q))
  const filters = useApi<Filters>(filtersApiPath(q))
  const heading = q.q ? `Results for “${q.q}”` : 'All games'
  useDocumentTitle(heading)
  const [panelOpen, setPanelOpen] = useState(false)
  const panelId = useId()

  const go = (next: Partial<StoreQuery>) => navigate(`/store${storeSearch({ ...q, page: 1, ...next })}`, { preventScrollReset: true })
  const toggle = (xs: string[], v: string) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v])
  const active = activeFilterCount(q)
  const facets = filters.data ?? filters.previous
  const sorts = (facets?.sorts ?? Object.keys(SORT_LABELS)).filter((s) => s !== 'relevance' || q.q)
  const sort = q.sort || (q.q ? 'relevance' : 'popular')
  // While new results load, keep the old ones on screen (dimmed) so the page does not jump.
  const shown = list.data ?? (list.status === 'loading' ? list.previous : undefined)
  const total = shown?.total

  return (
    <div className="wrap store">
      <h1 className="store-title">{heading}</h1>

      <div className="store-layout">
        <div className="filters-toggle-row">
          <button type="button" className="button button-secondary filters-toggle" aria-expanded={panelOpen} aria-controls={panelId}
            onClick={() => setPanelOpen((o) => !o)}>
            Filters{active > 0 ? ` (${active})` : ''}
          </button>
        </div>

        <aside id={panelId} className={panelOpen ? 'filters filters-open' : 'filters'} aria-label="Filters">
          {facets ? (
            <>
              <CheckGroup legend="Platform" options={facets.platforms} selected={q.platforms}
                onToggle={(s) => go({ platforms: toggle(q.platforms, s) })} />
              <CheckGroup legend="Region" options={facets.regions} selected={q.regions}
                onToggle={(s) => go({ regions: toggle(q.regions, s) })} />
              <PriceFilter q={q} minCents={facets.price_min_cents} maxCents={facets.price_max_cents}
                onApply={(priceFrom, priceTo) => go({ priceFrom, priceTo })} />
              <fieldset className="filter-group">
                <legend>Availability</legend>
                <label className="check">
                  <input type="checkbox" checked={q.inStock} onChange={() => go({ inStock: !q.inStock })} />
                  <span>In stock only</span>
                </label>
              </fieldset>
              <div className="filters-footer">
                <button type="button" className="button button-primary" onClick={() => setPanelOpen(false)}>
                  {total === undefined ? 'Show results' : `Show ${total === 1 ? '1 game' : `${total} games`}`}
                </button>
              </div>
            </>
          ) : filters.status === 'error' ? (
            <p className="filters-error">Filters could not load. <button type="button" className="link-button" onClick={filters.retry}>Try again</button></p>
          ) : (
            <p className="filters-loading">Loading filters</p>
          )}
        </aside>

        <section className="results" aria-labelledby="results-count" aria-busy={list.status === 'loading'}>
          {active > 0 && facets && (
            <ul className="active-filters" aria-label="Active filters">
              {q.platforms.map((s) => (
                <li key={'p' + s}><RemoveChip label={nameOf(facets.platforms, s)} onRemove={() => go({ platforms: toggle(q.platforms, s) })} /></li>
              ))}
              {q.regions.map((s) => (
                <li key={'r' + s}><RemoveChip label={nameOf(facets.regions, s)} onRemove={() => go({ regions: toggle(q.regions, s) })} /></li>
              ))}
              {(q.priceFrom != null || q.priceTo != null) && (
                <li><RemoveChip label={priceLabel(q)} onRemove={() => go({ priceFrom: null, priceTo: null })} /></li>
              )}
              {q.inStock && <li><RemoveChip label="In stock only" onRemove={() => go({ inStock: false })} /></li>}
              <li><button type="button" className="link-button" onClick={() => go(CLEARED)}>Clear all filters</button></li>
            </ul>
          )}

          <div className="store-toolbar">
            <p className="store-count" id="results-count" aria-live="polite">
              {total === undefined ? 'Results' : total === 1 ? '1 game' : `${total} games`}
            </p>
            <label className="sort">
              <span>Sort by</span>
              <select value={sort} onChange={(e) => go({ sort: e.target.value })}>
                {sorts.map((s) => <option key={s} value={s}>{SORT_LABELS[s] ?? s}</option>)}
              </select>
            </label>
          </div>

          {!shown && list.status === 'loading' && <ProductGridSkeleton count={12} />}
          {list.status === 'error' && (list.error.status === 400
            ? <div className="empty" role="alert"><p>Some search settings are not valid: {Object.values(list.error.fields).join(', ') || list.error.message}.</p><Link to="/store">Start a new search</Link></div>
            : <LoadError message="The results could not load." onRetry={list.retry} />)}
          {shown && shown.items.length === 0 && list.status !== 'error' && (
            <div className="empty">
              <h2>{q.q ? `No games match “${q.q}”` : 'No games match these filters'}</h2>
              <p>
                {q.q && active === 0 && 'Check the spelling or try fewer words. Search also finds partial names, like “eldn” for Elden Ring.'}
                {active > 0 && 'Try removing a filter. The numbers next to each filter show how many games it would leave.'}
                {!q.q && active === 0 && 'Try another search.'}
              </p>
              <p className="empty-actions">
                {active > 0 && <button type="button" className="button button-secondary" onClick={() => go(CLEARED)}>Clear all filters</button>}
                <Link to="/store" className="button button-primary">Browse all games</Link>
              </p>
            </div>
          )}
          {shown && shown.items.length > 0 && list.status !== 'error' && (
            <div className={list.status === 'loading' ? 'results-stale' : undefined}>
              <ul className="product-grid">
                {shown.items.map((p) => <li key={p.slug}><ProductCard product={p} headingLevel={2} /></li>)}
              </ul>
              <Pagination q={q} total={shown.total} />
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function nameOf(options: FilterOption[], slug: string) {
  return options.find((o) => o.slug === slug)?.name ?? slug
}

function priceLabel(q: StoreQuery) {
  if (q.priceFrom != null && q.priceTo != null) return `${formatEUR(q.priceFrom)} to ${formatEUR(q.priceTo)}`
  if (q.priceFrom != null) return `From ${formatEUR(q.priceFrom)}`
  return `Up to ${formatEUR(q.priceTo!)}`
}

function RemoveChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button type="button" className="chip chip-remove" onClick={onRemove} aria-label={`Remove filter: ${label}`}>
      {label}
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  )
}

function CheckGroup({ legend, options, selected, onToggle }: {
  legend: string; options: FilterOption[]; selected: string[]; onToggle: (slug: string) => void
}) {
  return (
    <fieldset className="filter-group">
      <legend>{legend}</legend>
      {options.map((o) => {
        const on = selected.includes(o.slug)
        return (
          <label key={o.slug} className={o.product_count === 0 && !on ? 'check check-empty' : 'check'}>
            <input type="checkbox" checked={on} onChange={() => onToggle(o.slug)} />
            <span>{o.name}</span>
            <span className="check-count">{o.product_count}<span className="visually-hidden">{o.product_count === 1 ? ' game' : ' games'}</span></span>
          </label>
        )
      })}
    </fieldset>
  )
}

// Price range in euros. Applied with the button or Enter, not on every keystroke, so typing
// "25" does not first search for 2.
function PriceFilter({ q, minCents, maxCents, onApply }: {
  q: StoreQuery; minCents: number; maxCents: number; onApply: (from: number | null, to: number | null) => void
}) {
  const id = useId()
  const urlFrom = q.priceFrom == null ? '' : centsToEuros(q.priceFrom)
  const urlTo = q.priceTo == null ? '' : centsToEuros(q.priceTo)
  const [from, setFrom] = useState(urlFrom)
  const [to, setTo] = useState(urlTo)
  const [error, setError] = useState('')
  // Follow the URL when it changes from elsewhere (chip removed, back button).
  const [seen, setSeen] = useState(urlFrom + '|' + urlTo)
  if (seen !== urlFrom + '|' + urlTo) {
    setSeen(urlFrom + '|' + urlTo)
    setFrom(urlFrom)
    setTo(urlTo)
    setError('')
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const f = from.trim() === '' ? null : eurosToCents(from.replace(',', '.'))
    const t = to.trim() === '' ? null : eurosToCents(to.replace(',', '.'))
    if ((from.trim() !== '' && f === null) || (to.trim() !== '' && t === null)) {
      setError('Enter prices as euro amounts, for example 25 or 24.99.')
      return
    }
    if (f !== null && t !== null && f > t) {
      setError('The lowest price must not be above the highest price.')
      return
    }
    setError('')
    onApply(f, t)
  }

  const errId = `${id}-err`
  return (
    <form className="filter-group price-filter" onSubmit={submit} noValidate>
      <fieldset>
        <legend>Price in euros</legend>
        <div className="price-inputs">
          <label>
            <span>From</span>
            <input type="text" inputMode="decimal" autoComplete="off" value={from} onChange={(e) => setFrom(e.target.value)}
              placeholder={centsToEuros(Math.floor(minCents / 100) * 100)} aria-invalid={error ? true : undefined} aria-describedby={error ? errId : undefined} />
          </label>
          <label>
            <span>To</span>
            <input type="text" inputMode="decimal" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)}
              placeholder={centsToEuros(Math.ceil(maxCents / 100) * 100)} aria-invalid={error ? true : undefined} aria-describedby={error ? errId : undefined} />
          </label>
        </div>
        {error && <p id={errId} className="field-error" role="alert">{error}</p>}
        <button type="submit" className="button button-secondary button-small">Apply price</button>
      </fieldset>
    </form>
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
