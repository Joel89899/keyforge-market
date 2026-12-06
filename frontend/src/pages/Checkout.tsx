import { useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Field } from '../components/Field'
import { ApiError, postJSON, type Order } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { cartOwner, useCart, writeCartOf } from '../lib/cart'
import { attemptFor, newIdempotencyKey, settle, type Attempt } from '../lib/checkoutAttempt'
import { formatEUR } from '../lib/money'
import { useDocumentTitle } from '../lib/useApi'
import { useFocusFirstError } from '../lib/useFocusFirstError'
import { useQuote } from '../lib/useQuote'

type Errors = { number?: string; expiry?: string; cvc?: string }
type Problem = { text: string; cartLink?: boolean }

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

// Card details live only in this component's state while the page is open. They are sent once
// to the API (which keeps the last four digits) and never written to storage.
export function Checkout() {
  useDocumentTitle('Check out')
  const lines = useCart()
  const { current, quote, retry } = useQuote(lines)
  const { sessionEnded } = useAuth()
  const navigate = useNavigate()
  const form = useRef<HTMLFormElement>(null)
  const focusError = useFocusFirstError(form)
  const attempt = useRef<Attempt | null>(null)
  const [thisYear] = useState(() => new Date().getFullYear())
  const years = Array.from({ length: 12 }, (_, i) => String(thisYear + i))

  const [number, setNumber] = useState('')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState('')
  const [cvc, setCvc] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [problem, setProblem] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)

  const ready = !!quote && !!current && quote.purchasable

  function showProblem(p: Problem, errs: Errors = {}) {
    setProblem(p)
    setErrors(errs)
    focusError()
  }

  async function pay(e: FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    const errs: Errors = {}
    const digits = number.replace(/[\s-]/g, '')
    if (!/^\d{16}$/.test(digits)) errs.number = 'Enter the 16-digit card number.'
    if (!month || !year) errs.expiry = 'Choose the expiry month and year.'
    if (!/^\d{3,4}$/.test(cvc)) errs.cvc = 'Enter the 3 or 4 digit security code.'
    if (Object.keys(errs).length) return showProblem({ text: 'Check the card details marked below.' }, errs)

    // The buyer's cart, fixed now: if another tab switches accounts meanwhile, a paid order still
    // clears only the cart that was bought.
    const buyer = cartOwner()
    const att = attemptFor(attempt.current, lines, newIdempotencyKey)
    attempt.current = att
    setBusy(true)
    setProblem(null)
    try {
      const r = await postJSON<{ order: Order }>('/api/orders', {
        items: lines.map((l) => ({ offer_id: l.offerId, quantity: l.quantity })),
        card: { number: digits, exp_month: Number(month), exp_year: Number(year), cvc },
      }, undefined, { 'Idempotency-Key': att.key })
      attempt.current = null
      navigate(`/orders/${r.order.id}`, { replace: true, state: { justPaid: true } })
      if (buyer) writeCartOf(buyer, [])
    } catch (err) {
      const ae = err instanceof ApiError ? err : new ApiError(0, 'unknown', 'Something went wrong.')
      attempt.current = settle(att, ae.status)
      setBusy(false)
      if (ae.status === 402) {
        setNumber('')
        setCvc('')
        showProblem({ text: 'Your card was declined, so nothing was charged. Check the details or use another card. Your cart is unchanged.' })
      } else if (ae.status === 401) {
        sessionEnded()
        navigate('/signin?next=%2Fcheckout', { replace: true })
      } else if (ae.status === 409) {
        const id = Number(ae.fields.offer_id)
        const line = quote?.lines.find((l) => l.offer_id === id)
        retry()
        showProblem({
          text: ae.code === 'offer_unavailable'
            ? `${line ? line.product.title + ' from ' + line.seller.name : 'One item'} is no longer sold. Nothing was charged.`
            : `There are not enough keys left for ${line ? line.product.title + ' from ' + line.seller.name : 'one item'}. Nothing was charged.`,
          cartLink: true,
        })
      } else if (ae.status === 400) {
        showProblem({ text: 'Check the card details marked below.' }, {
          number: ae.fields['card.number'] && sentence(ae.fields['card.number']),
          expiry: ae.fields['card.expiry'] && sentence(ae.fields['card.expiry']),
          cvc: ae.fields['card.cvc'] && sentence(ae.fields['card.cvc']),
        })
      } else if (ae.status === 0 || ae.status >= 500) {
        showProblem({ text: 'We could not confirm the payment. Try again: if the first try went through, you will see that order, not a second charge.' })
      } else {
        showProblem({ text: `${sentence(ae.message)} Nothing was charged.` })
      }
    }
  }

  if (lines.length === 0) {
    return (
      <div className="wrap checkout">
        <h1 className="store-title">Check out</h1>
        <div className="empty"><h2>Your cart is empty</h2><p className="empty-actions"><Link to="/store" className="button button-primary">Browse all games</Link></p></div>
      </div>
    )
  }

  return (
    <div className="wrap checkout">
      <h1 className="store-title">Check out</h1>
      <div className="checkout-layout">
        <section className="checkout-summary panel" aria-labelledby="summary-title">
          <h2 id="summary-title">Order summary</h2>
          {!quote && <p className="filters-loading">Checking prices and stock</p>}
          {quote && (
            <>
              <ul aria-label="Order summary" className="summary-lines">
                {quote.lines.map((l) => (
                  <li key={l.offer_id}>
                    <span className="summary-title">{l.product.title}</span>
                    <span className="offer-meta">{l.product.platform}, {l.product.region}. {l.quantity === 1 ? '1 key' : `${l.quantity} keys`} from {l.seller.name}</span>
                    <span className="summary-price">{formatEUR(l.line_total_cents)}</span>
                  </li>
                ))}
              </ul>
              <p className="summary-total"><span>Total</span> <span>{formatEUR(quote.total_cents)}</span></p>
              {current && !quote.purchasable && (
                <p className="field-error">Some items changed since you added them. <Link to="/cart">Review your cart</Link></p>
              )}
            </>
          )}
          <p className="summary-edit"><Link to="/cart">Change your cart</Link></p>
        </section>

        <section className="checkout-pay panel" aria-labelledby="pay-title">
          <h2 id="pay-title">Pay by card</h2>
          <p className="test-cards">
            This is a simulated payment. Use <code>4242 4242 4242 4242</code> to pay, or <code>4000 0000 0000 0002</code> to see a declined card.
            Any future expiry date and any 3 digits work.
          </p>
          <form ref={form} onSubmit={pay} noValidate className="pay-form">
            {problem && (
              <p className="form-error" role="alert" tabIndex={-1}>
                {problem.text} {problem.cartLink && <Link to="/cart">Review your cart</Link>}
              </p>
            )}
            <Field label="Card number" autoComplete="cc-number" inputMode="numeric" spellCheck={false} maxLength={23}
              value={number} onChange={(e) => setNumber(e.target.value)} error={errors.number} />
            <fieldset className={errors.expiry ? 'expiry field-invalid' : 'expiry'} aria-describedby={errors.expiry ? 'expiry-err' : undefined}>
              <legend>Expiry date</legend>
              <div className="expiry-row">
                <label>
                  <span>Expiry month</span>
                  <select value={month} onChange={(e) => setMonth(e.target.value)} autoComplete="cc-exp-month" aria-invalid={errors.expiry && !month ? true : undefined}>
                    <option value="">Month</option>
                    {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </label>
                <label>
                  <span>Expiry year</span>
                  <select value={year} onChange={(e) => setYear(e.target.value)} autoComplete="cc-exp-year" aria-invalid={errors.expiry && !year ? true : undefined}>
                    <option value="">Year</option>
                    {years.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </label>
              </div>
              {errors.expiry && <p id="expiry-err" className="field-error">{errors.expiry}</p>}
            </fieldset>
            <Field label="Security code" hint="The 3 digits on the back of the card." autoComplete="cc-csc" inputMode="numeric" maxLength={4}
              value={cvc} onChange={(e) => setCvc(e.target.value)} error={errors.cvc} className="input-short" />
            <button type="submit" className="button button-primary button-block" disabled={!ready || busy}>
              {busy ? 'Paying' : quote ? `Pay ${formatEUR(quote.total_cents)}` : 'Pay'}
            </button>
            <p className="pay-note">Keys appear on your order page as soon as the payment goes through.</p>
          </form>
        </section>
      </div>
    </div>
  )
}

function sentence(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1) + (s.endsWith('.') ? '' : '.')
}
