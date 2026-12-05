import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Field } from '../components/Field'
import { ApiError } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { safeReturnPath } from '../lib/returnPath'
import { useDocumentTitle } from '../lib/useApi'
import { useFocusFirstError } from '../lib/useFocusFirstError'

const DEMO_EMAIL = 'demo@example.com'
const DEMO_PASSWORD = 'keyforge-demo-2027'

export function SignIn() {
  useDocumentTitle('Sign in')
  const [params] = useSearchParams()
  const next = safeReturnPath(params.get('next'))
  const { state, signIn } = useAuth()
  const navigate = useNavigate()
  const form = useRef<HTMLFormElement>(null)
  const focusError = useFocusFirstError(form)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({})
  const [busy, setBusy] = useState(false)

  if (state.status === 'user' && !busy) return <Navigate to={next} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!email.trim()) errs.email = 'Enter your email address.'
    if (!password) errs.password = 'Enter your password.'
    setErrors(errs)
    if (errs.email || errs.password) {
      focusError()
      return
    }
    setBusy(true)
    try {
      await signIn(email.trim(), password)
      navigate(next, { replace: true })
    } catch (err) {
      const e2 = err instanceof ApiError ? err : null
      setErrors({
        form: e2?.status === 401 ? 'The email or password is incorrect.'
          : e2?.status === 429 ? 'Too many sign-in attempts. Wait 15 minutes, then try again.'
          : e2?.message ?? 'Sign-in failed. Try again.',
      })
      setBusy(false)
      focusError()
    }
  }

  return (
    <div className="wrap auth-page">
      <h1 className="store-title">Sign in</h1>
      {next === '/checkout' && <p className="auth-reason">Sign in to check out. Your cart is kept.</p>}
      {next.startsWith('/orders') && <p className="auth-reason">Sign in to see your orders and keys.</p>}
      <form ref={form} className="auth-form" onSubmit={submit} noValidate>
        {errors.form && <p className="form-error" role="alert" tabIndex={-1}>{errors.form}</p>}
        <Field label="Email" type="email" autoComplete="email" inputMode="email" spellCheck={false}
          value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} maxLength={254} />
        <Field label="Password" type="password" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} maxLength={128} />
        <button type="submit" className="button button-primary button-block" disabled={busy}>
          {busy ? 'Signing in' : 'Sign in'}
        </button>
      </form>
      <div className="auth-aside">
        <p>New here? <Link to={`/signup${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`}>Create an account</Link></p>
        <div className="demo-account">
          <h2>Demo account for reviewers</h2>
          <p>An ordinary account with no special rights. Email <code>{DEMO_EMAIL}</code>, password <code>{DEMO_PASSWORD}</code>.</p>
          <button type="button" className="button button-secondary button-small" onClick={() => { setEmail(DEMO_EMAIL); setPassword(DEMO_PASSWORD); setErrors({}) }}>
            Fill in the demo account
          </button>
        </div>
      </div>
    </div>
  )
}
