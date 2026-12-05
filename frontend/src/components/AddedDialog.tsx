import { useEffect, useRef } from 'react'
import { Link } from 'react-router'

/**
 * Confirms a successful add: a compact native modal. It moves focus to its first button, keeps
 * keyboard and screen reader focus inside, closes with Escape or a click on the dimmed backdrop,
 * and its title plus one line are what a screen reader hears.
 */
export function AddedDialog({ keysInCart, open, onClose }: { keysInCart: number; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={ref} className="added-dialog" aria-labelledby="added-title" aria-describedby="added-desc" onClose={onClose}
      // A click on the dialog element itself is a click on the backdrop around the panel.
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      <div className="added-box">
        <CartAddedIcon />
        <h2 id="added-title" className="added-title">Added to cart</h2>
        <p id="added-desc" className="added-line">
          You have {keysInCart === 1 ? '1 key' : `${keysInCart} keys`} in your cart.
        </p>
        <div className="added-actions">
          <button type="button" className="button button-primary" onClick={() => ref.current?.close()}>Continue shopping</button>
          <Link to="/cart" className="button button-secondary" onClick={() => ref.current?.close()}>View cart</Link>
        </div>
      </div>
    </dialog>
  )
}

/** A large cart outline with a small mint check badge, drawn in SVG. */
function CartAddedIcon() {
  return (
    <svg className="added-icon" viewBox="0 0 96 80" width="96" height="80" aria-hidden="true" focusable="false">
      <path d="M6 10h11l8 40h44l9-28H22" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="31" cy="64" r="6" fill="none" stroke="currentColor" strokeWidth="5" />
      <circle cx="64" cy="64" r="6" fill="none" stroke="currentColor" strokeWidth="5" />
      <g className="added-icon-badge">
        <circle cx="76" cy="20" r="16" fill="var(--mint)" stroke="var(--panel)" strokeWidth="4" />
        <path d="M68.5 20.5l5 5 10-11" fill="none" stroke="var(--on-action)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  )
}
