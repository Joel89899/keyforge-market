import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ApiError, getJSON, postJSON } from './api'
import { AuthContext, type AuthState, type User } from './useAuth'

// The session is an HttpOnly cookie the page cannot read; who is signed in comes from
// /api/auth/me. The cart is separate (browser storage), so signing in or out never touches it.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })

  useEffect(() => {
    const ctrl = new AbortController()
    getJSON<{ user: User }>('/api/auth/me', ctrl.signal).then(
      (r) => setState({ status: 'user', user: r.user }),
      (err: unknown) => {
        if (ctrl.signal.aborted) return
        // 401 is the API's normal answer for a visitor who is not signed in: an expected state,
        // not a failure, so nothing is reported. (The browser itself still prints the 401 in the
        // console; page code cannot hide that.)
        if (err instanceof ApiError && err.status === 401) return setState({ status: 'guest' })
        // Anything else (offline, 5xx): show the site signed out. The session cookie is untouched,
        // so a reload, or signing in again, restores it.
        setState({ status: 'guest' })
      },
    )
    return () => ctrl.abort()
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await postJSON<{ user: User }>('/api/auth/login', { email, password })
    setState({ status: 'user', user: r.user })
    return r.user
  }, [])

  const signUp = useCallback(async (displayName: string, email: string, password: string) => {
    const r = await postJSON<{ user: User }>('/api/auth/signup', { display_name: displayName, email, password })
    setState({ status: 'user', user: r.user })
    return r.user
  }, [])

  const signOut = useCallback(async () => {
    try {
      await postJSON('/api/auth/logout', {})
    } finally {
      setState({ status: 'guest' })
    }
  }, [])

  const sessionEnded = useCallback(() => setState({ status: 'guest' }), [])

  return <AuthContext value={{ state, signIn, signUp, signOut, sessionEnded }}>{children}</AuthContext>
}
