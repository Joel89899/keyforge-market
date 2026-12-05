import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { Cover } from '../components/Cover'
import { Price } from '../components/Price'
import { ProductCard, ProductGridSkeleton } from '../components/ProductCard'
import type { FeaturedSection, Filters, Layout, ProductsSection, Section, SectionRef } from '../lib/api'
import { storeSearch } from '../lib/storeQuery'
import { useApi, useDocumentTitle } from '../lib/useApi'

// The homepage is assembled from the backend: /api/home gives the enabled sections in order,
// and each section loads its own content, so a slow or failing section only affects itself.
// Unknown section kinds are skipped, so the backend can add kinds before the frontend knows them.
export function Home() {
  useDocumentTitle('')
  const layout = useApi<Layout>('/api/home')

  return (
    <>
      <h1 className="visually-hidden">Keyforge Market: game keys from independent sellers</h1>
      {layout.status === 'loading' && <div className="wrap"><ProductGridSkeleton count={6} /></div>}
      {layout.status === 'error' && <LoadError message="The homepage could not load." onRetry={layout.retry} />}
      {layout.status === 'ok' &&
        layout.data.sections.map((ref, i) => (
          <div key={ref.id}>
            <HomeSection sectionRef={ref} />
            {i === 0 && <PlatformShortcuts />}
          </div>
        ))}
      {layout.status === 'ok' && layout.data.sections.length === 0 && <PlatformShortcuts />}
    </>
  )
}

function HomeSection({ sectionRef }: { sectionRef: SectionRef }) {
  const sec = useApi<Section>(`/api/home/sections/${encodeURIComponent(sectionRef.id)}`)
  if (sec.status === 'loading') {
    return sectionRef.kind === 'featured' ? <div className="featured featured-skeleton" aria-hidden="true" /> : (
      <section className="wrap rail" aria-busy="true" aria-label={sectionRef.title}>
        <div className="rail-head"><h2>{sectionRef.title}</h2></div>
        <ProductGridSkeleton count={6} />
      </section>
    )
  }
  if (sec.status === 'error') {
    return <LoadError message={`${sectionRef.title} could not load.`} onRetry={sec.retry} />
  }
  switch (sec.data.kind) {
    case 'featured':
      return <FeaturedHero section={sec.data} />
    case 'best_sellers':
      return <ProductRail section={sec.data} seeAll={storeSearch({ sort: 'popular' })} />
    case 'deals':
      return <ProductRail section={sec.data} seeAll={storeSearch({ sort: 'discount' })} />
    default:
      return null
  }
}

function FeaturedHero({ section }: { section: FeaturedSection }) {
  const p = section.data.product
  const style = { '--hue-b': p.cover.hue_b } as CSSProperties
  const sellers = p.offer_count === 1 ? '1 seller' : `${p.offer_count} sellers`
  return (
    <section className="featured" style={style} aria-labelledby="featured-title">
      <div className="wrap featured-inner">
        <Link to={`/product/${p.slug}`} className="featured-cover" tabIndex={-1} aria-hidden="true">
          <Cover product={p} size="large" />
        </Link>
        <div className="featured-text">
          <h2 className="visually-hidden">{section.title}</h2>
          <h3 id="featured-title" className="featured-title">{p.title}</h3>
          <p className="featured-meta">
            {p.platform.name} key, <span className="region">{p.region.name}</span>
          </p>
          <p className="featured-blurb">{section.data.blurb}</p>
          <Price product={p} size="large" />
          <div className="featured-actions">
            <Link to={`/product/${p.slug}`} className="button button-primary">
              {p.in_stock ? `Compare ${sellers}` : 'View game'}
            </Link>
            <Link to="/store" className="button button-secondary">Browse all games</Link>
          </div>
        </div>
      </div>
    </section>
  )
}

function ProductRail({ section, seeAll }: { section: ProductsSection; seeAll: string }) {
  const headingId = `rail-${section.id}`
  return (
    <section className="wrap rail" aria-labelledby={headingId}>
      <div className="rail-head">
        <h2 id={headingId}>{section.title}</h2>
        <Link to={`/store${seeAll}`} className="rail-more">See all {section.title.toLowerCase()}</Link>
      </div>
      <ul className="product-grid product-rail">
        {section.data.products.map((p) => (
          <li key={p.slug}><ProductCard product={p} /></li>
        ))}
      </ul>
    </section>
  )
}

function PlatformShortcuts() {
  const filters = useApi<Filters>('/api/catalog/filters')
  if (filters.status !== 'ok') return null
  return (
    <nav className="wrap shortcuts" aria-labelledby="shortcuts-title">
      <h2 id="shortcuts-title" className="shortcuts-title">Shop by platform</h2>
      <ul className="shortcut-list">
        {filters.data.platforms.map((p) => (
          <li key={p.slug}>
            <Link to={`/store${storeSearch({ platforms: [p.slug] })}`} className="shortcut">
              <span className="shortcut-name">{p.name}</span>
              <span className="shortcut-count">{p.product_count} games</span>
            </Link>
          </li>
        ))}
        <li>
          <Link to="/store" className="shortcut shortcut-all">
            <span className="shortcut-name">All games</span>
          </Link>
        </li>
      </ul>
    </nav>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="wrap load-error" role="alert">
      <p>{message} Check that the API is running, then try again.</p>
      <button type="button" className="button button-secondary" onClick={onRetry}>Try again</button>
    </div>
  )
}
