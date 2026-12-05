import { useEffect, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { ApiError, postJSON, type Quote, type QuoteLine } from '../lib/api'
import { MAX_QUANTITY, cartCount, removeLine, setQuantity, useCart, writeCart, type CartLine } from '../lib/cart'
import { formatEUR } from '../lib/money'
import { useDocumentTitle } from '../lib/useApi'

type QuoteState = { key: string; quote?: Quote; error?: ApiError }

// The cart is stored in this browser; every price, title and stock figure shown here comes from
// the server's quote, so nothing stored in the browser can change what is charged.
export function Cart() {
  useDocumentTitle('Cart')
  const lines = useCart()
  const key = JSON.stringify(lines)
  const [state, setState] = useState<QuoteState | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const items = (JSON.parse(key) as CartLine[]).map((l) => ({ offer_id: l.offerId, quantity: l.quantity }))
    if (items.length === 0) return
    const ctrl = new AbortController()
    postJSON<Quote>('/api/cart/quote', { items }, ctrl.signal).then(
      (quote) => setState({ key, quote }),
      (err: unknown) => {
        if (!ctrl.signal.aborted) setState({ key, error: err instanceof ApiError ? err : new ApiError(0, 'unknown', 'Something went wrong.') })
      },
    )
    return () => ctrl.abort()
  }, [key, attempt])

  const current = state?.key === key ? state : null
  const quote = current?.quote ?? state?.quote // keep the last quote on screen while re-pricing
  const update = (next: CartLine[]) => writeCart(next)

  if (lines.length === 0) {
    return (
      <div className="wrap cart">
        <h1 className="store-title">Your cart</h1>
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
      <p className="cart-count" aria-live="polite">{n === 1 ? '1 key' : `${n} keys`} from {lines.length === 1 ? '1 seller offer' : `${lines.length} seller offers`}</p>

      {current?.error && (
        <div className="load-error" role="alert">
          <p>Prices could not be checked. {current.error.message}</p>
          <button type="button" className="button button-secondary" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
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
            <p className="cart-note">Prices and stock are checked again when you pay. Payment is simulated with test cards.</p>
          </aside>
        </div>
      )}
    </div>
  )
}

function CartRow({ line, onQuantity, onRemove }: { line: QuoteLine; onQuantity: (q: number) => void; onRemove: () => void }) {
  const style = { '--hue-a': line.product.cover_hue_a, '--hue-b': line.product.cover_hue_b } as CSSProperties
  const maxQty = Math.max(line.quantity, Math.min(MAX_QUANTITY, line.available))
  const unavailable = line.status === 'unavailable'
  return (
    <article className={line.status === 'ok' ? 'cart-row' : 'cart-row cart-row-problem'}>
      <div className="cart-thumb cover" style={style} aria-hidden="true" />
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
