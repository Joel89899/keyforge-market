import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { AddFlowContext } from '../lib/addFlow'
import { AddedDialog } from './AddedDialog'

/**
 * One add-to-cart confirmation for the whole app (product page and every product card), and one
 * polite live region for refusals. A success is announced by the dialog alone (its title and
 * description), so it is never spoken twice.
 */
export function AddFlowProvider({ children }: { children: ReactNode }) {
  const [keys, setKeys] = useState(0)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const returnTo = useRef<{ el: HTMLElement; fallbackId?: string } | null>(null)

  const confirmAdded = useCallback((keysInCart: number, trigger: HTMLElement, fallbackId?: string) => {
    returnTo.current = { el: trigger, fallbackId }
    setMessage('')
    setKeys(keysInCart)
    setOpen(true)
  }, [])

  const announce = useCallback((text: string) => {
    // Clear first so the same refusal twice in a row is still spoken.
    setMessage('')
    requestAnimationFrame(() => setMessage(text))
  }, [])

  function closed() {
    setOpen(false)
    const r = returnTo.current
    returnTo.current = null
    if (!r) return
    const target = r.el.isConnected ? r.el : r.fallbackId ? document.getElementById(r.fallbackId) : null
    target?.focus()
  }

  const value = useMemo(() => ({ confirmAdded, announce }), [confirmAdded, announce])
  return (
    <AddFlowContext.Provider value={value}>
      {children}
      <p className="visually-hidden" role="status" data-testid="cart-announcer">{message}</p>
      <AddedDialog keysInCart={keys} open={open} onClose={closed} />
    </AddFlowContext.Provider>
  )
}

