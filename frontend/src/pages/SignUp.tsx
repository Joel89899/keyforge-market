import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Field } from '../components/Field'
import { GoogleButton } from '../components/GoogleButton'
import { ApiError } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { safeReturnPath } from '../lib/returnPath'
import { useDocumentTitle } from '../lib/useApi'
import { useFocusFirstError } from '../lib/useFocusFirstError'

type Errors = { name?: string; email?: string; password?: string; form?: string }

export function SignUp() {
  useDocumentTitle('Create an account')
  const [params] = useSearchParams()
  const next = safeReturnPath(params.get('next'))
  const { state, signUp } = useAuth()
  const navigate = useNavigate()
  const form = useRef<HTMLFormElement>(null)
  const focusError = useFocusFirstError(form)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)

  if (state.status === 'user' && !busy) return <Navigate to={next} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Errors = {}
    if (!name.trim()) errs.name = 'Enter a name.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errs.email = 'Enter an email address like name@example.com.'
    if (password.length < 10) errs.password = 'Use at least 10 characters.'
    setErrors(errs)
    if (Object.keys(errs).length) {
      focusError()
      return
    }
    setBusy(true)
    try {
      await signUp(name.trim(), email.trim(), password)
      navigate(next, { replace: true })
    } catch (err) {
      const e2 = err instanceof ApiError ? err : null
      if (e2?.code === 'email_taken') setErrors({ email: 'An account with this email already exists. Sign in instead.' })
      else if (e2?.status === 400) setErrors({ name: e2.fields.display_name && sentence(e2.fields.display_name), email: e2.fields.email && sentence(e2.fields.email), password: e2.fields.password && sentence(e2.fields.password) })
      else if (e2?.status === 429) setErrors({ form: 'Too many new accounts from this connection. Try again in an hour.' })
      else setErrors({ form: e2?.message ?? 'The account could not be created. Try again.' })
      setBusy(false)
      focusError()
    }
  }

  return (
    <div className="wrap auth-page">
      <h1 className="store-title">Create an account</h1>
      {next === '/checkout' && <p className="auth-reason">Create an account to check out. Your cart is kept.</p>}
      <form ref={form} className="auth-form" onSubmit={submit} noValidate>
        {errors.form && <p className="form-error" role="alert" tabIndex={-1}>{errors.form}</p>}
        <Field label="Name" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} maxLength={60} />
        <Field label="Email" type="email" autoComplete="email" inputMode="email" spellCheck={false}
          value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} maxLength={254} />
        <Field label="Password" type="password" autoComplete="new-password" hint="10 to 128 characters."
          value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} maxLength={128} />
        <button type="submit" className="button button-primary button-block" disabled={busy}>
          {busy ? 'Creating your account' : 'Create account'}
        </button>
        <GoogleButton next={next} onLinkRequired={() => navigate(`/signin${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`)} />
      </form>
      <div className="auth-aside">
        <p>Already have an account? <Link to={`/signin${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`}>Sign in</Link></p>
      </div>
    </div>
  )
}

function sentence(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1) + '.'
}
