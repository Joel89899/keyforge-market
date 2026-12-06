import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Link, useLocation } from 'react-router'
import type { QuoteLine } from '../lib/api'
import { MAX_QUANTITY, cartCount, removeLine, setQuantity, useCartState, useUnclaimedCart, writeCart, type CartLine } from '../lib/cart'
import { formatEUR } from '../lib/money'
import { useQuote } from '../lib/useQuote'
import { CoverThumb } from './Cover'

const EXIT_MS = 140 // the preview's exit in app.css, plus a little; shorter than its entrance

/**
 * The header Cart control opens the cart preview: a modal panel anchored under the control over a
 * dimmed page. Escape, the close button or a click on the backdrop closes it, and focus returns to
 * the Cart control. Following any link in it (or anywhere) closes it too.
 */
export function CartNav() {
  const cart = useCartState()
  const count = cartCount(cart.lines)
  // Count every rise in the cart count (not removals, and not a cart appearing: the first one once
  // the session is known, or another owner's after a sign-in or sign-out). The badge is keyed by
  // it, so each add remounts it and its pop replays; the number shows the new count at once.
  const [shown, setShown] = useState<{ owner: string | null; count: number }>({ owner: cart.owner, count })
  const [rises, setRises] = useState(0)
  if (cart.owner !== shown.owner || count !== shown.count) {
    setShown({ owner: cart.owner, count })
    if (cart.owner === shown.owner && count > shown.count) setRises(rises + 1)
  }

  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const location = useLocation()
  const [seenKey, setSeenKey] = useState(location.key)
  if (location.key !== seenKey) {
    setSeenKey(location.key)
    if (open) setOpen(false)
  }

  return (
    <>
      {/* The accessible name is the visible text ("Cart 6 keys"), so voice control users can say
          what they see. */}
      <button ref={button} type="button" className="header-control cart-button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}>
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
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
      </button>
      <CartPreview open={open} anchor={button} onClose={() => setOpen(false)} />
    </>
  )
}

function CartPreview({ open, anchor, onClose }: { open: boolean; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  // Content stays mounted while the panel fades out, then unmounts (so the quote is fetched fresh
  // on every open).
  const [mounted, setMounted] = useState(false)
  const [place, setPlace] = useState<{ top: number; right: number }>({ top: 72, right: 16 })

  if (open && !mounted) setMounted(true)

  useEffect(() => {
    if (open || !mounted) return
    const t = setTimeout(() => setMounted(false), EXIT_MS)
    return () => clearTimeout(t)
  }, [open, mounted])

  // Layout effect: the panel is placed before the first paint, so it never shows in the wrong spot.
  useLayoutEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      // Place the panel from where it actually renders, not from clientWidth: under a modal the
      // fixed-position frame may or may not include the scrollbar gutter, depending on the browser.
      const measure = () => {
        const r = anchor.current?.getBoundingClientRect()
        if (!r || !d.open) return
        const p = d.getBoundingClientRect()
        const cs = getComputedStyle(d)
        const top = parseFloat(cs.top) + (r.bottom + 8 - p.top)
        const right = parseFloat(cs.right) + (p.right - r.right)
        setPlace({ top: Math.round(top), right: Math.max(8, Math.round(right)) })
      }
      d.showModal()
      measure()
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    if (!open && d.open) d.close()
  }, [open, anchor])

  const style = { '--anchor-top': `${place.top}px`, '--anchor-right': `${place.right}px` } as CSSProperties
  return (
    <dialog ref={ref} className="cart-preview" aria-labelledby="cart-preview-title" style={style} onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      {mounted && <PreviewBody onClose={() => ref.current?.close()} />}
    </dialog>
  )
}

/** Names, prices and stock come from the server quote; the browser only knows offer ids. */
function PreviewBody({ onClose }: { onClose: () => void }) {
  const { ready, lines } = useCartState()
  const { current, quote, retry } = useQuote(lines)
  const title = useRef<HTMLHeadingElement>(null)
  const n = cartCount(lines)
  const update = (next: CartLine[]) => writeCart(next)

  return (
    <div className="preview-box" aria-busy={lines.length > 0 && !current ? true : undefined}>
      <div className="preview-head">
        <h2 id="cart-preview-title" ref={title} tabIndex={-1}>
          Your cart{n > 0 && <span className="preview-count">{n === 1 ? '1 key' : `${n} keys`}</span>}
        </h2>
        <button type="button" className="icon-button" aria-label="Close cart preview" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {!ready ? (
        <p className="preview-loading">Loading your cart</p>
      ) : lines.length === 0 ? (
        <div className="preview-empty">
          <p>Your cart is empty.</p>
          <UnclaimedHint />
          <Link to="/store" className="button button-primary button-block">Browse all games</Link>
        </div>
      ) : current?.error && !quote ? (
        <div className="preview-empty">
          <p className="preview-error">Your cart could not load. {current.error.message}</p>
          <button type="button" className="button button-secondary button-block" onClick={retry}>Try again</button>
        </div>
      ) : !quote ? (
        <p className="preview-loading">Loading your cart</p>
      ) : (
        <>
          {current?.error && (
            <p className="preview-error">Prices could not be updated. {current.error.message}{' '}
              <button type="button" className="link-button" onClick={retry}>Try again</button></p>
          )}
          <ul className={current ? 'preview-lines' : 'preview-lines results-stale'}>
            {quote.lines.map((l) => (
              <PreviewLine key={l.offer_id} line={l}
                onQuantity={(q) => update(setQuantity(lines, l.offer_id, q))}
                onRemove={() => { update(removeLine(lines, l.offer_id)); title.current?.focus() }} />
            ))}
          </ul>
          {/* The total and actions stay in view; only the list above them scrolls. */}
          <div className="preview-foot">
          <p className="preview-total"><span>Total</span> <span>{formatEUR(quote.total_cents)}</span></p>
          {!quote.purchasable && <p className="preview-note">Some items need a change before you can buy them. They are not counted in the total.</p>}
          <div className="preview-actions">
            <Link to="/cart" className="button button-primary">View cart</Link>
            {quote.purchasable && current ? (
              <Link to="/checkout" className="button button-secondary">Checkout now</Link>
            ) : (
              <span className="button button-secondary button-disabled" aria-disabled="true">Checkout now</span>
            )}
          </div>
          </div>
        </>
      )}
    </div>
  )
}

/** A cart from before carts were kept per account waits on the cart page for the visitor's choice. */
function UnclaimedHint() {
  const n = cartCount(useUnclaimedCart())
  if (n === 0) return null
  return <p>This browser also kept {n === 1 ? '1 key' : `${n} keys`} from an earlier visit. <Link to="/cart">Review them on the cart page</Link>.</p>
}

function PreviewLine({ line, onQuantity, onRemove }: { line: QuoteLine; onQuantity: (q: number) => void; onRemove: () => void }) {
  const unavailable = line.status === 'unavailable'
  const name = unavailable ? 'Offer no longer available' : line.product.title
  const max = Math.min(MAX_QUANTITY, line.available)
  return (
    <li className={line.status === 'ok' ? 'preview-line' : 'preview-line preview-line-problem'}>
      <CoverThumb className="preview-thumb" slug={line.product.slug} hueA={line.product.cover_hue_a} hueB={line.product.cover_hue_b} />
      <div className="preview-info">
        <p className="preview-name">{name}</p>
        {!unavailable && <p className="preview-seller">{line.product.platform} key, sold by {line.seller.name}</p>}
        {line.status === 'insufficient_stock' && (
          <p className="field-error">{line.available === 0 ? 'This seller has sold out.' : `Only ${line.available} left from this seller.`}</p>
        )}
        {unavailable && <p className="field-error">The seller withdrew this offer.</p>}
        <div className="preview-controls">
          {!unavailable && (
            <div className="stepper" role="group" aria-label={`Quantity of ${name}`}>
              <button type="button" aria-label={`One fewer ${name}`} disabled={line.quantity <= 1} onClick={() => onQuantity(line.quantity - 1)}>
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3 8h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
              </button>
              <span className="stepper-value"><span className="visually-hidden">Quantity </span>{line.quantity}</span>
              <button type="button" aria-label={`One more ${name}`} disabled={line.quantity >= max} onClick={() => onQuantity(line.quantity + 1)}>
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3 8h10M8 3v10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
              </button>
            </div>
          )}
          <button type="button" className="link-button" onClick={onRemove} aria-label={`Remove ${name} from cart`}>Remove</button>
        </div>
      </div>
      <p className="preview-price">{line.status === 'ok' ? formatEUR(line.line_total_cents) : <span className="muted">Not counted</span>}</p>
    </li>
  )
}
