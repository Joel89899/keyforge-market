import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError } from '../lib/api'
import { GoogleCancelled, googleConfig, googleIdToken, type FirebaseWebConfig } from '../lib/googleSignIn'
import { useAuth } from '../lib/useAuth'

/**
 * "Continue with Google". Rendered only when the API says Google sign-in is configured, so a
 * site without Firebase settings shows no button at all. On success the API sets the same session
 * cookie as a password sign-in and the visitor goes on to `next` (already a safe path). If the
 * Google email already has a password account, nothing is linked: the token waits in memory and
 * `onLinkRequired` asks for the password first.
 */
export function GoogleButton({ next, onLinkRequired }: { next: string; onLinkRequired: (idToken: string) => void }) {
  const { signInWithGoogle, setPendingGoogle } = useAuth()
  const navigate = useNavigate()
  const [config, setConfig] = useState<FirebaseWebConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void googleConfig().then((c) => live && setConfig(c))
    return () => {
      live = false
    }
  }, [])

  if (!config) return null

  async function go(cfg: FirebaseWebConfig) {
    setBusy(true)
    setError('')
    try {
      const token = await googleIdToken(cfg)
      try {
        await signInWithGoogle(token)
        navigate(next, { replace: true })
        return
      } catch (err) {
        if (err instanceof ApiError && err.code === 'link_required') {
          setPendingGoogle(token)
          onLinkRequired(token)
        } else if (err instanceof ApiError && err.status === 429) {
          setError('Too many sign-in attempts. Wait 15 minutes, then try again.')
        } else {
          setError(err instanceof ApiError ? err.message : 'Google sign-in did not finish. Try again.')
        }
      }
    } catch (err) {
      if (!(err instanceof GoogleCancelled)) setError((err as Error).message)
    }
    setBusy(false)
  }

  return (
    <div className="auth-alt">
      <p className="auth-or"><span>or</span></p>
      <button type="button" className="button button-google button-block" disabled={busy} onClick={() => void go(config)}>
        <GoogleMark />
        {busy ? 'Waiting for Google' : 'Continue with Google'}
      </button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}

/** Google's "G" mark, as its sign-in branding guidelines ask for on Google sign-in buttons. */
function GoogleMark() {
  return (
    <svg className="google-mark" viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

