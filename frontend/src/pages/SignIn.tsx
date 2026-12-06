import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Field } from '../components/Field'
import { GoogleButton } from '../components/GoogleButton'
import { ApiError } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { safeReturnPath } from '../lib/returnPath'
import { emailInToken } from '../lib/googleSignIn'
import { useDocumentTitle } from '../lib/useApi'
import { useFocusFirstError } from '../lib/useFocusFirstError'

const DEMO_EMAIL = 'demo@example.com'
const DEMO_PASSWORD = 'keyforge-demo-2027'

export function SignIn() {
  useDocumentTitle('Sign in')
  const [params] = useSearchParams()
  const next = safeReturnPath(params.get('next'))
  const { state, signIn, pendingGoogle, setPendingGoogle, linkGoogle } = useAuth()
  const navigate = useNavigate()
  const form = useRef<HTMLFormElement>(null)
  const focusError = useFocusFirstError(form)
  const [email, setEmail] = useState(() => (pendingGoogle ? emailInToken(pendingGoogle) : ''))
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({})
  const [busy, setBusy] = useState(false)
  // Signed in with the password, but Google could not be connected: stay to say so.
  const [linkProblem, setLinkProblem] = useState('')

  if (state.status === 'user' && !busy && !linkProblem) return <Navigate to={next} replace />

  function googleNeedsPassword(idToken: string) {
    setErrors({})
    setEmail(emailInToken(idToken))
    setPassword('')
    // Focus the explanation first (like form errors), so screen readers read why the password is asked.
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('.auth-notice p')?.focus())
  }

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
      if (pendingGoogle) {
        try {
          await linkGoogle(pendingGoogle)
        } catch (err) {
          setLinkProblem(err instanceof ApiError ? err.message : 'Google could not be connected. Try again later.')
          setBusy(false)
          return
        } finally {
          setPendingGoogle(null)
        }
      }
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
      {linkProblem ? (
        <div className="auth-form" role="status">
          <p className="form-error">You are signed in, but Google was not connected: {linkProblem}</p>
          <Link className="button button-primary button-block" to={next} replace>Continue</Link>
        </div>
      ) : (
      <form ref={form} className="auth-form" onSubmit={submit} noValidate>
        {pendingGoogle && (
          <div className="auth-notice">
            <p tabIndex={-1}>
              An account with {emailInToken(pendingGoogle) || 'this email'} already exists. Sign in with its password to
              connect Google to it. From then on, either way of signing in opens the same account.
            </p>
            <button type="button" className="link-button" onClick={() => setPendingGoogle(null)}>Do not connect</button>
          </div>
        )}
        {errors.form && <p className="form-error" role="alert" tabIndex={-1}>{errors.form}</p>}
        <Field label="Email" type="email" autoComplete="email" inputMode="email" spellCheck={false}
          value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} maxLength={254} />
        <Field label="Password" type="password" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} maxLength={128} />
        <button type="submit" className="button button-primary button-block" disabled={busy}>
          {busy ? 'Signing in' : pendingGoogle ? 'Sign in and connect Google' : 'Sign in'}
        </button>
        {!pendingGoogle && <GoogleButton next={next} onLinkRequired={googleNeedsPassword} />}
      </form>
      )}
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
