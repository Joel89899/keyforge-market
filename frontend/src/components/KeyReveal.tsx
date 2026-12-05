import { useEffect, useRef, useState } from 'react'
import { ApiError, postJSON, type KeyRef } from '../lib/api'
import { useAuth } from '../lib/useAuth'

type State = { status: 'hidden' } | { status: 'loading' } | { status: 'shown'; code: string } | { status: 'error'; text: string }

// A key code is fetched only when its owner asks for it, and kept only in this component's
// memory: leaving the page forgets it. The API records the first reveal.
export function KeyReveal({ orderId, keyRef, label }: { orderId: string; keyRef: KeyRef; label: string }) {
  const [state, setState] = useState<State>({ status: 'hidden' })
  const [copied, setCopied] = useState(false)
  const { sessionEnded } = useAuth()
  // The reveal button is replaced by the code; move focus to the copy button next to it.
  const copyButton = useRef<HTMLButtonElement>(null)
  const shown = state.status === 'shown'
  useEffect(() => {
    if (shown) copyButton.current?.focus()
  }, [shown])

  async function reveal() {
    setState({ status: 'loading' })
    try {
      const r = await postJSON<{ code: string }>(`/api/orders/${orderId}/keys/${keyRef.id}/reveal`, {})
      setState({ status: 'shown', code: r.code })
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      if (status === 401) sessionEnded()
      setState({ status: 'error', text: status === 404 ? 'This key is not available.' : 'The key could not load. Try again.' })
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="key-row">
      <p className="key-label">{label}</p>
      {state.status === 'shown' ? (
        <>
          <code className="key-code" data-testid="key-code">{state.code}</code>
          <button ref={copyButton} type="button" className="button button-secondary button-small" onClick={() => copy(state.code)}>
            Copy<span className="visually-hidden"> {label}</span>
          </button>
          <p className="key-copied" role="status">{copied ? 'Copied' : ''}</p>
        </>
      ) : (
        <>
          <button type="button" className="button button-primary button-small" onClick={reveal} disabled={state.status === 'loading'}>
            {state.status === 'loading' ? 'Revealing' : keyRef.revealed_at ? 'Reveal key again' : 'Reveal key'}
            <span className="visually-hidden"> {label}</span>
          </button>
          {keyRef.revealed_at && <p className="offer-meta">First revealed {new Date(keyRef.revealed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</p>}
          {state.status === 'error' && <p className="field-error" role="alert">{state.text}</p>}
        </>
      )}
    </div>
  )
}
