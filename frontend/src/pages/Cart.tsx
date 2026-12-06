import { Link } from 'react-router'
import { CoverThumb } from '../components/Cover'
import type { QuoteLine } from '../lib/api'
import { useQuote } from '../lib/useQuote'
import {
  MAX_LINES, MAX_QUANTITY, cartCount, claimUnclaimedCart, discardUnclaimedCart, moveGuestCartIntoAccount, removeLine, setQuantity,
  useCartState, useUnclaimedCart, writeCart, type CartLine,
} from '../lib/cart'
import { formatEUR } from '../lib/money'
import { useDocumentTitle } from '../lib/useApi'


// The cart is stored in this browser; every price, title and stock figure shown here comes from
// the server's quote, so nothing stored in the browser can change what is charged.
export function Cart() {
  useDocumentTitle('Cart')
  const { ready, lines, waitingInGuest } = useCartState()
  const { current, quote, retry } = useQuote(lines)
  const update = (next: CartLine[]) => writeCart(next)

  // Until /api/auth/me answers, nobody's cart is shown (not the guest's, not an account's).
  if (!ready) {
    return (
      <div className="wrap cart">
        <h1 className="store-title">Your cart</h1>
        <p className="filters-loading">Loading your cart</p>
      </div>
    )
  }

  const notices = (
    <>
      <UnclaimedCart cart={lines} />
      {waitingInGuest.length > 0 && (
        <section className="auth-notice cart-notice" aria-labelledby="waiting-title">
          <h2 id="waiting-title" className="cart-notice-title">Items from before you signed in</h2>
          <p>
            {waitingInGuest.length === 1 ? '1 offer' : `${waitingInGuest.length} offers`} from before you signed in did not fit:
            a cart holds at most {MAX_LINES} different offers. {waitingInGuest.length === 1 ? 'It stays' : 'They stay'} in
            the signed-out cart in this browser.
          </p>
          {lines.length < MAX_LINES ? (
            <div className="cart-notice-actions">
              <button type="button" className="button button-secondary" onClick={moveGuestCartIntoAccount}>Add them to this cart</button>
            </div>
          ) : (
            <p>Remove an offer below to make room for {waitingInGuest.length === 1 ? 'it' : 'them'}.</p>
          )}
        </section>
      )}
    </>
  )

  if (lines.length === 0) {
    return (
      <div className="wrap cart">
        <h1 className="store-title">Your cart</h1>
        {notices}
        <div className="empty">
          <h2>Your cart is empty</h2>
          <p>Find a game, compare sellers and add the offer you want.</p>
          <p className="empty-actions"><Link to="/store" className="button button-primary">Browse all games</Link></p>
        </div>
      </div>
    )
  }

  const n = cartCount(lines)
  return (
    <div className="wrap cart">
      <h1 className="store-title">Your cart</h1>
      {notices}
      <p className="cart-count" aria-live="polite">{n === 1 ? '1 key' : `${n} keys`} from {lines.length === 1 ? '1 seller offer' : `${lines.length} seller offers`}</p>

      {current?.error && (
        <div className="load-error" role="alert">
          <p>Prices could not be checked. {current.error.message}</p>
          <button type="button" className="button button-secondary" onClick={retry}>Try again</button>
        </div>
      )}

      {!quote && !current?.error && <p className="filters-loading">Checking prices and stock</p>}

      {quote && (
        <div className={current ? 'cart-layout' : 'cart-layout results-stale'} aria-busy={!current}>
          <ul className="cart-lines">
            {quote.lines.map((l) => (
              <li key={l.offer_id}>
                <CartRow line={l}
                  onQuantity={(q) => update(setQuantity(lines, l.offer_id, q))}
                  onRemove={() => update(removeLine(lines, l.offer_id))} />
              </li>
            ))}
          </ul>
          <aside className="cart-summary" aria-labelledby="summary-title">
            <h2 id="summary-title">Summary</h2>
            <dl>
              <div><dt>Total</dt><dd className="cart-total">{formatEUR(quote.total_cents)}</dd></div>
            </dl>
            {!quote.purchasable && <p className="field-error">Some lines need a change before you can buy them. They are not counted in the total.</p>}
            {quote.purchasable && current ? (
              <Link to="/checkout" className="button button-primary button-block">Check out</Link>
            ) : (
              <p className="cart-note">Fix the lines marked above to check out.</p>
            )}
            <p className="cart-note">Prices and stock are checked again when you pay. Payment is simulated with test cards; no real money is taken.</p>
          </aside>
        </div>
      )}
    </div>
  )
}

/**
 * A cart saved before carts were kept per account (the old browser-wide `kf-cart-v1`). Nobody can
 * tell which account filled it, so it joins a cart only when the visitor chooses to (decision 40).
 */
function UnclaimedCart({ cart }: { cart: CartLine[] }) {
  const lines = useUnclaimedCart()
  // With a full cart only offers already in it can be added (as a quantity change).
  const fits = cart.length < MAX_LINES || lines.some((l) => cart.some((c) => c.offerId === l.offerId))
  const { quote } = useQuote(lines)
  if (lines.length === 0) return null
  const n = cartCount(lines)
  return (
    <section className="auth-notice cart-notice" aria-labelledby="unclaimed-title">
      <h2 id="unclaimed-title" className="cart-notice-title">Items from an earlier visit</h2>
      <p>
        This browser kept {n === 1 ? '1 key' : `${n} keys`} in a cart from before carts were kept separately for
        each account, so it may have been filled by someone else using this browser.
      </p>
      {quote && (
        <ul className="cart-notice-list">
          {quote.lines.map((l) => (
            <li key={l.offer_id}>{l.status === 'unavailable' ? 'An offer that is no longer sold' : `${l.product.title} from ${l.seller.name}`}, {l.quantity} {l.quantity === 1 ? 'key' : 'keys'}</li>
          ))}
        </ul>
      )}
      <div className="cart-notice-actions">
        {fits
          ? <button type="button" className="button button-secondary" onClick={claimUnclaimedCart}>Add to this cart</button>
          : <p>Your cart is full ({MAX_LINES} different offers). Remove an offer below to make room.</p>}
        <button type="button" className="link-button" onClick={discardUnclaimedCart}>Remove them</button>
      </div>
    </section>
  )
}

function CartRow({ line, onQuantity, onRemove }: { line: QuoteLine; onQuantity: (q: number) => void; onRemove: () => void }) {
  const maxQty = Math.max(line.quantity, Math.min(MAX_QUANTITY, line.available))
  const unavailable = line.status === 'unavailable'
  return (
    <article className={line.status === 'ok' ? 'cart-row' : 'cart-row cart-row-problem'}>
      <CoverThumb className="cart-thumb" slug={line.product.slug} hueA={line.product.cover_hue_a} hueB={line.product.cover_hue_b} />
      <div className="cart-row-main">
        <h2 className="cart-row-title">
          {unavailable ? 'Offer no longer available' : <Link to={`/product/${line.product.slug}`}>{line.product.title}</Link>}
        </h2>
        {!unavailable && (
          <p className="offer-meta">
            {line.product.platform} key, <span className="region">{line.product.region}</span>. Sold by {line.seller.name}
            {line.seller.verified ? ', verified seller' : ''}
          </p>
        )}
        {line.status === 'insufficient_stock' && (
          <p className="field-error">
            {line.available === 0 ? 'This seller has sold out.' : `Only ${line.available} ${line.available === 1 ? 'key is' : 'keys are'} left from this seller.`}{' '}
            {line.available > 0 && <button type="button" className="link-button" onClick={() => onQuantity(line.available)}>Change to {line.available}</button>}
          </p>
        )}
        {unavailable && <p className="field-error">The seller withdrew this offer. Remove it to continue.</p>}
      </div>
      <div className="cart-row-controls">
        {!unavailable && (
          <label className="qty">
            <span>Quantity</span>
            <select value={line.quantity} onChange={(e) => onQuantity(Number(e.target.value))}>
              {Array.from({ length: maxQty }, (_, i) => i + 1).map((q) => <option key={q} value={q}>{q}</option>)}
            </select>
          </label>
        )}
        <p className="cart-row-price">
          {line.status === 'ok' ? formatEUR(line.line_total_cents) : <span className="muted">Not counted</span>}
          {line.status === 'ok' && line.quantity > 1 && <span className="cart-row-unit">{formatEUR(line.unit_price_cents)} each</span>}
        </p>
        <button type="button" className="link-button" onClick={onRemove}
          aria-label={`Remove ${unavailable ? 'unavailable offer' : line.product.title} from cart`}>Remove</button>
      </div>
    </article>
  )
}
