import { useEffect, useRef } from 'react'
import { Link } from 'react-router'

export type Added = {
  id: number
  title: string
  platform: string
  region: string
  seller: string
  /** Keys from this offer now in the cart. */
  quantity: number
}

/**
 * Confirms a successful add. A native modal dialog: it moves focus to its first button, keeps
 * keyboard and screen reader focus inside, and closes with Escape. Its title and description are
 * read when it opens, so the page's live region stays quiet for successful adds.
 */
export function AddedDialog({ added, open, onClose }: { added: Added | null; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = added?.id
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open, id])

  return (
    <dialog ref={ref} className="added-dialog" aria-labelledby="added-title" aria-describedby="added-desc" onClose={onClose}
      // A click on the dialog element itself is a click on the dimmed backdrop around the box.
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      {added && (
        <div className="added-box">
          <h2 id="added-title" className="added-title">Added to your cart</h2>
          <p id="added-desc">
            {added.title} ({added.platform} key, {added.region}) from {added.seller}.{' '}
            {added.quantity === 1 ? 'You have 1 key from this seller in your cart.' : `You have ${added.quantity} keys from this seller in your cart.`}
          </p>
          <div className="added-actions">
            <button type="button" className="button button-secondary" onClick={() => ref.current?.close()}>Continue shopping</button>
            <Link to="/cart" className="button button-primary">View cart</Link>
          </div>
        </div>
      )}
    </dialog>
  )
}
