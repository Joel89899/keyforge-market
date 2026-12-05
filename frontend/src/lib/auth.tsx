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
        // 401 means a guest. Anything else: treat as a guest too; protected pages will ask the API again.
        if (err instanceof ApiError || err instanceof Error) setState({ status: 'guest' })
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
