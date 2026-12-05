import { useCallback, useEffect, useState } from 'react'
import { ApiError, postJSON, type Quote } from './api'
import type { CartLine } from './cart'

type QuoteState = { key: string; quote?: Quote; error?: ApiError }

/**
 * Prices the cart with /api/cart/quote whenever it changes. `current` answers the cart as it is
 * now; `quote` may be the previous answer, kept on screen while the new one loads.
 */
export function useQuote(lines: CartLine[]) {
  const key = JSON.stringify(lines)
  const [state, setState] = useState<QuoteState | null>(null)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((a) => a + 1), [])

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
  return { current, quote: current?.quote ?? state?.quote, retry }
}
