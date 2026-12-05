import { createContext, useContext } from 'react'

export type User = { id: string; email: string; display_name: string }
export type AuthState = { status: 'loading' } | { status: 'guest' } | { status: 'user'; user: User }

export type Auth = {
  state: AuthState
  signIn: (email: string, password: string) => Promise<User>
  signUp: (displayName: string, email: string, password: string) => Promise<User>
  signOut: () => Promise<void>
  /** Call when the API answers 401: the session ended (expired or signed out elsewhere). */
  sessionEnded: () => void
}

export const AuthContext = createContext<Auth | null>(null)

export function useAuth(): Auth {
  const a = useContext(AuthContext)
  if (!a) throw new Error('useAuth outside AuthProvider')
  return a
}
