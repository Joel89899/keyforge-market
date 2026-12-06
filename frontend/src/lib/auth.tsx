import { startTransition, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, getJSON, postJSON } from './api'
import { cartSignedIn, setCartOwner, userOwner } from './cart'
import { AuthContext, type AuthState, type User } from './useAuth'

/** Written on every sign-in and sign-out so other tabs re-check who is signed in. Holds no data. */
const AUTH_SIGNAL = 'kf-auth-changed'

function signalOtherTabs() {
  try {
    localStorage.setItem(AUTH_SIGNAL, `${Date.now()}-${Math.random()}`)
  } catch {
    // blocked storage: other tabs notice at their next request (401) or reload
  }
}

// The session is an HttpOnly cookie the page cannot read; who is signed in comes from
// /api/auth/me. The cart follows it (decision 40): no cart is shown until /me answers, a sign-in
// merges the guest cart into the account's cart, and signing out shows the guest cart again.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })
  const current = useRef<AuthState>(state)

  /** Shows a known session (from /me, another tab, sign-out). Never merges carts. */
  const show = useCallback((user: User | null) => {
    setCartOwner(user ? userOwner(user.id) : 'guest')
    const next: AuthState = user ? { status: 'user', user } : { status: 'guest' }
    current.current = next
    setState(next)
  }, [])

  /** After this tab signed someone in: the guest cart moves into the account's cart. */
  const signedIn = useCallback((user: User) => {
    cartSignedIn(user.id)
    const next: AuthState = { status: 'user', user }
    current.current = next
    setState(next)
    signalOtherTabs()
    return user
  }, [])

  useEffect(() => {
    let ctrl = new AbortController()
    const check = (initial: boolean) => {
      ctrl.abort()
      ctrl = new AbortController()
      const signal = ctrl.signal
      getJSON<{ user: User }>('/api/auth/me', signal).then(
        (r) => {
          const was = current.current
          if (initial || was.status !== 'user' || was.user.id !== r.user.id) show(r.user)
        },
        (err: unknown) => {
          if (signal.aborted) return
          // 401 is the API's normal answer for a visitor who is not signed in: an expected state,
          // not a failure, so nothing is reported. (The browser itself still prints the 401 in the
          // console; page code cannot hide that.)
          if (err instanceof ApiError && err.status === 401) return show(null)
          // Anything else (offline, 5xx): on load, show the site signed out (the session cookie is
          // untouched, so a reload or signing in again restores it); on a re-check, keep as is.
          if (initial) show(null)
        },
      )
    }
    check(true)
    // Another tab signed in or out: the cookie is shared, so this tab must not keep showing the
    // previous account (or its cart) to whoever is signed in now.
    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_SIGNAL || e.key === null) check(false)
    }
    window.addEventListener('storage', onStorage)
    return () => {
      ctrl.abort()
      window.removeEventListener('storage', onStorage)
    }
  }, [show])

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await postJSON<{ user: User }>('/api/auth/login', { email, password })
    return signedIn(r.user)
  }, [signedIn])

  const signUp = useCallback(async (displayName: string, email: string, password: string) => {
    const r = await postJSON<{ user: User }>('/api/auth/signup', { display_name: displayName, email, password })
    return signedIn(r.user)
  }, [signedIn])

  const signInWithGoogle = useCallback(async (idToken: string) => {
    const r = await postJSON<{ user: User }>('/api/auth/google', { id_token: idToken })
    return signedIn(r.user)
  }, [signedIn])

  const linkGoogle = useCallback(async (idToken: string) => {
    await postJSON('/api/auth/google/link', { id_token: idToken })
  }, [])

  const [pendingGoogle, setPendingGoogle] = useState<string | null>(null)

  const signOut = useCallback(async () => {
    try {
      await postJSON('/api/auth/logout', {})
    } finally {
      setPendingGoogle(null)
      // A transition, like the router's navigation that usually comes just before (the header
      // leaves a signed-in page first): both then commit together, and the page being left never
      // renders signed out (which would send the visitor to sign in again).
      startTransition(() => show(null))
      signalOtherTabs()
    }
  }, [show])

  const sessionEnded = useCallback(() => show(null), [show])

  return <AuthContext value={{ state, signIn, signUp, signInWithGoogle, linkGoogle, pendingGoogle, setPendingGoogle, signOut, sessionEnded }}>{children}</AuthContext>
}
