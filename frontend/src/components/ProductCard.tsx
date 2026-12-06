import { useState, type MouseEvent } from 'react'
import { Link } from 'react-router'
import { getJSON, type ProductDetail, type ProductSummary } from '../lib/api'
import { addToCart, cartCount, cartReady, currentCart, writeCart, type AddOutcome } from '../lib/cart'
import { cheapestAvailable } from '../lib/offers'
import { currentSaved, toggleSaved, useSaved, writeSaved } from '../lib/saved'
import { useAddFlow } from '../lib/addFlow'
import { Cover } from './Cover'
import { Price } from './Price'

type QuickState = { status: 'idle' } | { status: 'loading' } | { status: 'error'; text: string }

/**
 * A product tile. With a mouse, hover or keyboard focus makes it the active tile: it lifts, its
 * cover crops in, and its actions rise over the lower part of the cover, inside the tile, so
 * nothing outside it moves or is covered. On touch screens the actions are always shown. The title link's overlay makes the
 * whole tile one link; the save and action buttons sit above that overlay.
 */
export function ProductCard({ product, headingLevel = 3 }: { product: ProductSummary; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3'
  const saved = useSaved().includes(product.slug)
  const { confirmAdded, announce } = useAddFlow()
  const [quick, setQuick] = useState<QuickState>({ status: 'idle' })

  // The summary's price and stock are for display only: a quick add reads the product's offers
  // fresh, takes the cheapest one with keys, and applies the same cart rules as the product page.
  async function quickAdd(e: MouseEvent<HTMLButtonElement>) {
    const trigger = e.currentTarget
    if (quick.status === 'loading') return
    setQuick({ status: 'loading' })
    let text: string
    try {
      const detail = await getJSON<ProductDetail>(`/api/products/${encodeURIComponent(product.slug)}`)
      const offer = cheapestAvailable(detail.offers)
      if (!offer) {
        text = 'Every seller is sold out of this game.'
      } else {
        await cartReady() // never add to a cart before knowing whose it is
        const r = addToCart(currentCart(), offer.id, offer.stock)
        if (r.outcome === 'added' || r.outcome === 'increased') {
          writeCart(r.lines)
          setQuick({ status: 'idle' })
          confirmAdded(cartCount(r.lines), trigger)
          return
        }
        text = refusal(r.outcome, offer.seller.name)
      }
    } catch {
      text = 'This game could not be added. Check your connection and try again.'
    }
    setQuick({ status: 'error', text })
    announce(text)
  }

  return (
    <div className={quick.status === 'error' ? 'tile tile-has-error' : 'tile'}>
      <article className={product.in_stock ? 'card' : 'card card-sold-out'}>
        <div className="card-media">
          <Cover product={product} />
        </div>
        <div className="card-body">
          <H className="card-title">
            {/* The link's ::after covers the whole card, so the card is one click target. */}
            <Link className="card-link" to={`/product/${product.slug}`}>
              {product.title}
            </Link>
          </H>
          <p className="card-meta">
            {product.platform.name} key, <span className="region">{product.region.name}</span>
          </p>
          <Price product={product} />
          {product.in_stock && (
            <p className="card-offers">{product.offer_count === 1 ? '1 offer' : `${product.offer_count} offers`}</p>
          )}
        </div>
        <button type="button" className={saved ? 'card-save card-save-on' : 'card-save'} aria-pressed={saved}
          aria-label={`Save ${product.title}`} onClick={() => writeSaved(toggleSaved(currentSaved(), product.slug))}>
          <HeartIcon filled={saved} />
        </button>
      </article>
      <div className="card-actions">
        {quick.status === 'error' && <p className="card-error">{quick.text}</p>}
        {product.in_stock ? (
          <button type="button" className="button button-primary button-small" onClick={quickAdd}
            aria-disabled={quick.status === 'loading' ? true : undefined}>
            {/* Each name starts with the visible words, so voice control works: "Add to cart for
                Hades", then "Adding Hades to cart" while it works (shown as "Adding…"). */}
            {quick.status === 'loading' ? (
              <>Adding<span className="visually-hidden"> {product.title} to cart</span><span aria-hidden="true">…</span></>
            ) : (
              <>Add to cart<span className="visually-hidden"> for {product.title}</span></>
            )}
          </button>
        ) : (
          <p className="card-sold-note">Sold out</p>
        )}
        <Link to={`/product/${product.slug}#offers`} className="button button-secondary button-small" aria-label={`View offers for ${product.title}`}>
          View offers
        </Link>
      </div>
    </div>
  )
}

function refusal(outcome: AddOutcome, seller: string): string {
  switch (outcome) {
    case 'quantity_limit':
      return 'You can buy up to 5 keys from one seller in one order.'
    case 'stock_limit':
      return `All keys from ${seller} are already in your cart.`
    case 'line_limit':
      return 'Your cart holds up to 10 different offers. Remove one to add this.'
    default:
      return ''
  }
}

export function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M12 20.5s-7.5-4.6-9.2-9.6C1.7 7.5 4 4.5 7.3 4.5c2 0 3.6 1.1 4.7 2.8 1.1-1.7 2.7-2.8 4.7-2.8 3.3 0 5.6 3 4.5 6.4-1.7 5-9.2 9.6-9.2 9.6z"
        fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}

export function ProductGridSkeleton({ count }: { count: number }) {
  return (
    <ul className="product-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <li key={i}>
          <div className="tile">
            <div className="card card-skeleton">
              <div className="card-media"><div className="cover cover-card" /></div>
              <div className="card-body">
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
              </div>
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
