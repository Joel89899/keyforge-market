import { useCallback, useEffect, useRef, useState, type FocusEvent } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { cartCount, useCart } from '../lib/cart'
import { formatEUR } from '../lib/money'
import { useQuote } from '../lib/useQuote'

type Phase = 'closed' | 'open' | 'closing'
const EXIT_MS = 100 // matches the preview's exit in app.css; shorter than its entrance

/**
 * The header cart: a link to /cart (with the count badge) and, next to it, a button that opens a
 * compact preview. The preview is a disclosure, not a modal: Escape, a click outside, moving focus
 * away or navigating closes it.
 */
export function CartNav() {
  const count = cartCount(useCart())
  // Count every rise in the cart count (not the first render, not removals). The badge is keyed
  // by it, so each add remounts it and its pop replays; the number shows the new count at once.
  const [shownCount, setShownCount] = useState(count)
  const [rises, setRises] = useState(0)
  if (count !== shownCount) {
    setShownCount(count)
    if (count > shownCount) setRises(rises + 1)
  }

  const [phase, setPhase] = useState<Phase>('closed')
  const wrap = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  // Following a link (in the preview or anywhere) closes it at once.
  const location = useLocation()
  const [seenKey, setSeenKey] = useState(location.key)
  if (location.key !== seenKey) {
    setSeenKey(location.key)
    if (phase !== 'closed') setPhase('closed')
  }

  const close = useCallback((returnFocus: boolean) => {
    setPhase((p) => (p === 'open' ? 'closing' : p))
    if (returnFocus) toggle.current?.focus()
  }, [])

  useEffect(() => {
    if (phase !== 'closing') return
    const t = setTimeout(() => setPhase('closed'), EXIT_MS)
    return () => clearTimeout(t)
  }, [phase])

  useEffect(() => {
    if (phase !== 'open') return
    const onPointerDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) close(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Focus goes back to the toggle only if it was inside the preview; otherwise leave it be.
      close(!!wrap.current?.contains(document.activeElement))
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [phase, close])

  function onBlur(e: FocusEvent<HTMLDivElement>) {
    // Tabbing past the last link in the preview (or anywhere outside it) closes it.
    if (phase === 'open' && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) close(false)
  }

  const open = phase === 'open'
  return (
    <div className="cart-nav" ref={wrap} onBlur={onBlur}>
      {/* The accessible name is built from the visible text ("Cart 6 keys"), so voice control
          users can say what they see. */}
      <NavLink to="/cart">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <circle cx="9.5" cy="19" r="1.6" fill="currentColor" />
          <circle cx="17" cy="19" r="1.6" fill="currentColor" />
        </svg>
        <span className="nav-label">Cart</span>
        {count > 0 && (
          <span key={rises} className={rises > 0 ? 'cart-badge cart-badge-pop' : 'cart-badge'}>
            {count}
            <span className="visually-hidden">{count === 1 ? ' key' : ' keys'}</span>
          </span>
        )}
      </NavLink>
      <button ref={toggle} type="button" className="cart-toggle" aria-label="Cart preview" aria-expanded={open} aria-controls="cart-preview"
        onClick={() => (open ? close(false) : setPhase('open'))}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {phase !== 'closed' && <CartPreview closing={phase === 'closing'} />}
    </div>
  )
}

/** Names, quantities and prices come from the server quote; the browser only knows offer ids. */
function CartPreview({ closing }: { closing: boolean }) {
  const lines = useCart()
  const { current, retry } = useQuote(lines)
  const quote = current?.quote
  const n = cartCount(lines)

  return (
    <section id="cart-preview" className={closing ? 'cart-preview cart-preview-closing' : 'cart-preview'}
      aria-labelledby="cart-preview-title" aria-busy={lines.length > 0 && !current ? true : undefined}>
      <h2 id="cart-preview-title" className="cart-preview-title">
        Your cart{n > 0 && <span className="cart-preview-count">{n === 1 ? '1 key' : `${n} keys`}</span>}
      </h2>
      {lines.length === 0 ? (
        <>
          <p>Your cart is empty.</p>
          <Link to="/store" className="button button-primary button-block">Browse all games</Link>
        </>
      ) : current?.error ? (
        <>
          <p className="cart-preview-error">Your cart could not load. {current.error.message}</p>
          <button type="button" className="button button-secondary button-block" onClick={retry}>Try again</button>
          <Link to="/cart" className="button button-primary button-block">View cart</Link>
        </>
      ) : !quote ? (
        <>
          <p className="filters-loading">Loading your cart</p>
          <Link to="/cart" className="button button-primary button-block">View cart</Link>
        </>
      ) : (
        <>
          <ul className="cart-preview-lines">
            {quote.lines.map((l) => (
              <li key={l.offer_id}>
                <span className="cart-preview-name">{l.status === 'unavailable' ? 'Offer no longer available' : l.product.title}</span>
                <span className="cart-preview-qty">Quantity {l.quantity}</span>
                <span className="cart-preview-price">{l.status === 'ok' ? formatEUR(l.line_total_cents) : <span className="field-error">Needs a change</span>}</span>
              </li>
            ))}
          </ul>
          <p className="cart-preview-total"><span>Total</span> <span>{formatEUR(quote.total_cents)}</span></p>
          {!quote.purchasable && <p className="cart-preview-note">Some items need a change before you can buy them. They are not counted in the total.</p>}
          <Link to="/cart" className="button button-primary button-block">View cart</Link>
        </>
      )}
    </section>
  )
}
