import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useAuth } from '../lib/useAuth'

/** Shows children to signed-in users; sends guests to sign in and back here afterwards. */
export function RequireUser({ children }: { children: ReactNode }) {
  const { state } = useAuth()
  const location = useLocation()
  if (state.status === 'loading') return <div className="wrap"><p className="filters-loading">Checking your session</p></div>
  if (state.status === 'guest') {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/signin?next=${next}`} replace />
  }
  return children
}
