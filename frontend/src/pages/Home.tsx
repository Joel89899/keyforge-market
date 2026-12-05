import { Link } from 'react-router'
import { Cover } from '../components/Cover'
import { artworkFor } from '../lib/artwork'
import { Price } from '../components/Price'
import { ProductCard, ProductGridSkeleton } from '../components/ProductCard'
import { ShortcutIcon } from '../components/ShortcutIcon'
import type { FeaturedSection, Layout, ProductsSection, Section, SectionRef } from '../lib/api'
import { SHORTCUTS } from '../lib/shortcuts'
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
      {layout.status === 'loading' && <div className="wrap"><div className="hero hero-skeleton" aria-hidden="true" /></div>}
      {layout.status === 'error' && <LoadError message="The homepage could not load." onRetry={layout.retry} />}
      {layout.status === 'ok' &&
        layout.data.sections.map((ref, i) => (
          <div key={ref.id}>
            <HomeSection sectionRef={ref} />
            {i === 0 && <IconRail />}
          </div>
        ))}
      {layout.status === 'ok' && layout.data.sections.length === 0 && <IconRail />}
    </>
  )
}

function HomeSection({ sectionRef }: { sectionRef: SectionRef }) {
  const sec = useApi<Section>(`/api/home/sections/${encodeURIComponent(sectionRef.id)}`)
  if (sec.status === 'loading') {
    return sectionRef.kind === 'featured' ? <div className="wrap"><div className="hero hero-skeleton" aria-hidden="true" /></div> : (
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

// A wide promotional panel built only from the featured product's real data (price, discount,
// offers, stock). The game's key art fills the right and fades into Keyforge's violet on the left,
// where the text sits; a game without art gets drawn light and its generated cover instead.
function FeaturedHero({ section }: { section: FeaturedSection }) {
  const p = section.data.product
  const offers = p.offer_count === 1 ? '1 offer' : `${p.offer_count} offers`
  const art = artworkFor(p.slug)
  return (
    <section className="wrap hero-wrap" aria-labelledby="featured-title">
      <div className={art ? 'hero hero-has-art' : 'hero'}>
        {art ? (
          <img className="hero-image" src={art.wide} alt="" width={1280} height={413} fetchPriority="high" decoding="async"
            style={{ objectPosition: `${art.focus}% 30%` }} />
        ) : (
          <HeroArt />
        )}
        <div className="hero-text">
          <h2 className="hero-kicker">{section.title}</h2>
          <h3 id="featured-title" className="hero-title">{p.title}</h3>
          <p className="hero-meta">
            {p.platform.name} key, <span className="region">{p.region.name}</span>
          </p>
          <p className="hero-blurb">{section.data.blurb}</p>
          <ul className="hero-facts" aria-label="At a glance">
            {(p.discount_percent ?? 0) > 0 && <li className="fact-deal">{p.discount_percent}% below list price</li>}
            {p.in_stock ? <li className="fact-stock">{offers} in stock</li> : <li>Sold out</li>}
          </ul>
          <div className="hero-buy">
            <Price product={p} size="large" />
            <div className="hero-actions">
              <Link to={`/product/${p.slug}`} className="button button-primary">
                {p.in_stock ? `Compare ${offers}` : 'View game'}
              </Link>
              <Link to="/store" className="button button-secondary">Browse all games</Link>
            </div>
          </div>
        </div>
        {!art && (
          <Link to={`/product/${p.slug}`} className="hero-cover" tabIndex={-1} aria-hidden="true">
            <Cover product={p} size="large" />
          </Link>
        )}
      </div>
    </section>
  )
}

/** Decorative: forge-glow light, sparks and a key-shaped line drawing behind the hero text. */
function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="hero-glow-gold" cx="0.72" cy="0.38" r="0.45">
          <stop offset="0" stopColor="#ffd23f" stopOpacity="0.55" />
          <stop offset="0.45" stopColor="#ff8a3d" stopOpacity="0.16" />
          <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="hero-glow-mint" cx="0.9" cy="0.95" r="0.5">
          <stop offset="0" stopColor="#5ff2c8" stopOpacity="0.4" />
          <stop offset="1" stopColor="#5ff2c8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="hero-beam" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.09" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="1200" height="420" fill="url(#hero-glow-gold)" />
      <rect width="1200" height="420" fill="url(#hero-glow-mint)" />
      <path d="M560 -40L760 -40L520 460L320 460Z" fill="url(#hero-beam)" />
      <path d="M820 -40L900 -40L660 460L580 460Z" fill="url(#hero-beam)" />
      <g fill="none" stroke="#b9a8ff" strokeOpacity="0.22" strokeWidth="2">
        <circle cx="1040" cy="96" r="58" />
        <circle cx="1040" cy="96" r="30" />
        <path d="M1040 154V380M1040 250h-46M1040 300h-30M1040 350h-52" strokeLinecap="square" />
      </g>
      <g fill="#ffd23f">
        <circle cx="700" cy="70" r="3" opacity="0.8" />
        <circle cx="742" cy="122" r="2" opacity="0.6" />
        <circle cx="640" cy="150" r="2.5" opacity="0.5" />
        <circle cx="780" cy="44" r="1.8" opacity="0.7" />
        <circle cx="866" cy="300" r="2.2" opacity="0.5" />
      </g>
      <g fill="#5ff2c8">
        <circle cx="930" cy="360" r="2.5" opacity="0.7" />
        <circle cx="980" cy="330" r="1.8" opacity="0.6" />
        <circle cx="610" cy="380" r="2" opacity="0.5" />
      </g>
    </svg>
  )
}

function ProductRail({ section, seeAll }: { section: ProductsSection; seeAll: string }) {
  const headingId = `rail-${section.id}`
  return (
    <section className="wrap rail" aria-labelledby={headingId}>
      <div className="rail-head">
        <h2 id={headingId}>{section.title}</h2>
        <Link to={`/store${seeAll}`} className="rail-more" aria-label={`See all ${section.title.toLowerCase()}`}>See all</Link>
      </div>
      <ul className="product-grid product-rail">
        {section.data.products.map((p) => (
          <li key={p.slug}><ProductCard product={p} /></li>
        ))}
      </ul>
    </section>
  )
}

/** Shop by platform, region, price or list: big icon tiles, each a real store filter. */
function IconRail() {
  return (
    <nav className="wrap icon-rail" aria-labelledby="icon-rail-title">
      <h2 id="icon-rail-title" className="visually-hidden">Shop by category</h2>
      <ul className="icon-rail-list">
        {SHORTCUTS.map((s) => (
          <li key={s.label}>
            <Link to={s.to} className="icon-tile">
              <span className="icon-tile-art"><ShortcutIcon name={s.icon} size={28} /></span>
              <span className="icon-tile-label">{s.label}</span>
            </Link>
          </li>
        ))}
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
