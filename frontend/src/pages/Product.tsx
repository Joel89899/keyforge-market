import { useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { AddedDialog, type Added } from '../components/AddedDialog'
import { Cover } from '../components/Cover'
import { Price } from '../components/Price'
import type { Offer, ProductDetail } from '../lib/api'
import { MAX_QUANTITY, addToCart, cartCount, useCart, writeCart, type AddOutcome } from '../lib/cart'
import { formatEUR } from '../lib/money'
import { lowestPriced } from '../lib/offers'
import { useApi, useDocumentTitle } from '../lib/useApi'
import { LoadError } from './Home'
import { NotFound } from './NotFound'

type OfferSort = 'price' | 'rating'

export function Product() {
  const { slug = '' } = useParams()
  const res = useApi<ProductDetail>(`/api/products/${encodeURIComponent(slug)}`)
  useDocumentTitle(res.data ? `${res.data.title} (${res.data.platform.name}, ${res.data.region.name})` : '')
  const cart = useCart()
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [offerSort, setOfferSort] = useState<OfferSort>('price')
  // Each message gets a new id so the visible note remounts and its entrance plays on every add.
  const feedbackId = useRef(0)
  // A successful add opens the confirmation dialog; `added` stays set while it closes so its
  // content does not vanish mid-fade.
  const [added, setAdded] = useState<Added | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  // The control that opened the dialog, and its offer, to return focus to on close.
  const returnTo = useRef<{ el: HTMLElement; offerId: number } | null>(null)

  function dialogClosed() {
    setDialogOpen(false)
    const r = returnTo.current
    returnTo.current = null
    if (!r) return
    // When the add filled an offer's limit its button is gone; the note that replaced it takes
    // focus instead, so keyboard users are not dropped at the top of the page.
    const target = r.el.isConnected ? r.el : document.getElementById(`offer-note-${r.offerId}`) ?? document.getElementById('offers-title')
    target?.focus()
  }

  if (res.status === 'loading') return <div className="wrap product"><div className="cover cover-large skeleton" aria-hidden="true" /></div>
  if (res.status === 'error') return res.error.status === 404 ? <NotFound what="game" /> : <LoadError message="This game could not load." onRetry={res.retry} />
  const p = res.data

  const inStock = p.offers.filter((o) => o.in_stock)
  const lowest = inStock.reduce<Offer | undefined>((best, o) => (!best || o.price_cents < best.price_cents ? o : best), undefined)
  const offers = [...p.offers].sort((a, b) => {
    if (a.in_stock !== b.in_stock) return a.in_stock ? -1 : 1 // sold out last, whatever the sort
    if (offerSort === 'rating') return b.seller.rating - a.seller.rating || a.price_cents - b.price_cents
    return a.price_cents - b.price_cents || b.seller.rating - a.seller.rating
  })
  // Every offer tied for the lowest price gets the yellow button, not just the one picked above.
  const lowestIds = lowestPriced(p.offers)
  const inCart = (o: Offer) => cart.find((l) => l.offerId === o.id)?.quantity ?? 0

  function add(o: Offer, at: Feedback['at'], trigger: HTMLElement) {
    const r = addToCart(cart, o.id, o.stock)
    if (r.outcome === 'added' || r.outcome === 'increased') {
      writeCart(r.lines)
      const q = r.lines.find((l) => l.offerId === o.id)?.quantity ?? 0
      const n = cartCount(r.lines)
      const id = ++feedbackId.current
      setFeedback({ id, at, ok: true, text: `Added ${p.title} from ${o.seller.name}. Your cart has ${n === 1 ? '1 key' : `${n} keys`}.` })
      returnTo.current = { el: trigger, offerId: o.id }
      setAdded({ id, title: p.title, platform: p.platform.name, region: p.region.name, seller: o.seller.name, quantity: q })
      setDialogOpen(true)
    } else {
      setFeedback({ id: ++feedbackId.current, at, ok: false, text: refusal(r.outcome, o) })
    }
  }

  return (
    <div className="wrap product">
      {/* One live region, present from the start, for refusals. A successful add is announced
          by the dialog it opens (its title and description), so it is not repeated here. */}
      <p className="visually-hidden" role="status">{feedback && !feedback.ok ? feedback.text : ''}</p>
      <AddedDialog added={added} open={dialogOpen} onClose={dialogClosed} />
      <nav aria-label="Breadcrumb" className="breadcrumb">
        <ol>
          <li><Link to="/store">Store</Link></li>
          <li><Link to={`/store?platform=${p.platform.slug}`}>{p.platform.name}</Link></li>
          <li aria-current="page">{p.title}</li>
        </ol>
      </nav>
      <div className="product-top">
        <Cover product={p} size="large" />
        <div className="product-info">
          <h1 className="product-title">{p.title}</h1>
          <p className="featured-meta">{p.platform.name} key, <span className="region">{p.region.name}</span></p>
          <dl className="facts">
            <div><dt>Developer</dt><dd>{p.developer}</dd></div>
            <div><dt>Released</dt><dd>{new Date(p.release_date + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</dd></div>
            <div><dt>Activates on</dt><dd>{p.platform.name}, {p.region.name === 'Global' ? 'any region' : `${p.region.name} only`}</dd></div>
          </dl>
          <Price product={p} size="large" />
          {lowest ? (
            <div className="buy-box">
              <button type="button" className="button button-primary" onClick={(e) => add(lowest, 'top', e.currentTarget)}>
                Add lowest price to cart
              </button>
              <p className="buy-box-note">
                Sold by {lowest.seller.name}. <a href="#offers-title">Compare {inStock.length === 1 ? 'the offer' : `all ${inStock.length} offers`}</a>
              </p>
            </div>
          ) : (
            <p className="buy-box-note">Every seller is sold out of this edition.{p.editions.length > 0 && ' Other editions are listed below.'}</p>
          )}
          {feedback?.at === 'top' && <CartFeedback key={feedback.id} feedback={feedback} />}
          <p className="product-description">{p.description}</p>
        </div>
      </div>

      <section aria-labelledby="offers-title" className="offers">
        <div className="offers-head">
          <h2 id="offers-title" tabIndex={-1}>Compare sellers</h2>
          {p.offers.length > 1 && (
            <label className="sort">
              <span>Sort offers</span>
              <select value={offerSort} onChange={(e) => setOfferSort(e.target.value as OfferSort)}>
                <option value="price">Lowest price</option>
                <option value="rating">Best seller rating</option>
              </select>
            </label>
          )}
        </div>
        <ol className="offer-list">
          {offers.map((o) => {
            const qty = inCart(o)
            const diff = lowest && o.in_stock ? o.price_cents - lowest.price_cents : 0
            return (
              <li key={o.id} className={o.in_stock ? 'offer' : 'offer offer-sold-out'}>
                <div className="offer-seller">
                  <p className="offer-seller-name">
                    {o.seller.name}
                    {o.seller.verified && <span className="tag-verified">Verified seller</span>}
                  </p>
                  <p className="offer-meta">
                    Rated {o.seller.rating.toFixed(1)} of 5 from {o.seller.sales_count.toLocaleString('en-GB')} sales
                  </p>
                </div>
                <p className="offer-stock">{o.in_stock ? (o.stock === 1 ? 'Last key' : `${o.stock} keys left`) : 'Sold out'}</p>
                <div className="offer-price">
                  <p className="offer-price-now">{formatEUR(o.price_cents)}</p>
                  {o.in_stock && <p className={diff === 0 ? 'offer-diff offer-lowest' : 'offer-diff'}>{diff === 0 ? 'Lowest price' : `${formatEUR(diff)} more`}</p>}
                </div>
                <div className="offer-action">
                  {o.in_stock && qty < Math.min(o.stock, MAX_QUANTITY) && (
                    <button type="button" className={lowestIds.has(o.id) && !qty ? 'button button-primary' : 'button button-secondary'} onClick={(e) => add(o, 'offers', e.currentTarget)}
                      aria-label={`${qty ? 'Add another' : 'Add to cart'}: ${p.title} from ${o.seller.name}, ${formatEUR(o.price_cents)}`}>
                      {qty ? 'Add another' : 'Add to cart'}
                    </button>
                  )}
                  {qty > 0 && (
                    <p className="offer-in-cart" id={`offer-note-${o.id}`} tabIndex={-1}>
                      {qty >= o.stock ? (o.stock === 1 ? 'The last key is in your cart' : `All ${o.stock} keys are in your cart`)
                        : qty >= MAX_QUANTITY ? `${MAX_QUANTITY} in your cart, the most per order` : `${qty} in your cart`}
                    </p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
        {feedback?.at === 'offers' && <CartFeedback key={feedback.id} feedback={feedback} />}
      </section>

      {p.editions.length > 0 && (
        <section aria-labelledby="editions-title" className="editions">
          <h2 id="editions-title">Other editions</h2>
          <ul>
            {p.editions.map((e) => (
              <li key={e.slug}><Link to={`/product/${e.slug}`}>{e.title}, {e.platform.name}, {e.region.name}</Link>{e.from_price_cents !== null ? ` from ${formatEUR(e.from_price_cents)}` : ', sold out'}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function refusal(outcome: AddOutcome, o: Offer): string {
  switch (outcome) {
    case 'stock_limit':
      return o.stock === 1
        ? `${o.seller.name} has one key left, and it is already in your cart.`
        : `All ${o.stock} keys from ${o.seller.name} are already in your cart.`
    case 'quantity_limit':
      return 'You can buy up to 5 keys from one seller in one order.'
    case 'line_limit':
      return 'Your cart holds up to 10 different offers. Remove one to add this.'
    default:
      return ''
  }
}

type Feedback = { id: number; text: string; ok: boolean; at: 'top' | 'offers' }

// The visible message, shown next to the button that was used (the live region above speaks it).
function CartFeedback({ feedback }: { feedback: Feedback }) {
  return (
    <p className={feedback.ok ? 'cart-feedback' : 'cart-feedback cart-feedback-refused'}>
      {feedback.text} {feedback.ok && <Link to="/cart">View cart</Link>}
    </p>
  )
}
