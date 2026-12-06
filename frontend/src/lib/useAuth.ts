import { createContext, useContext } from 'react'

export type User = { id: string; email: string; display_name: string }
export type AuthState = { status: 'loading' } | { status: 'guest' } | { status: 'user'; user: User }

export type Auth = {
  state: AuthState
  signIn: (email: string, password: string) => Promise<User>
  signUp: (displayName: string, email: string, password: string) => Promise<User>
  /** Exchanges a verified Google (Firebase) ID token for the app's session. */
  signInWithGoogle: (idToken: string) => Promise<User>
  /** Connects Google to the signed-in account (right after a password sign-in). */
  linkGoogle: (idToken: string) => Promise<void>
  /**
   * A Google sign-in whose email already has a password account, waiting for the password. Kept in
   * memory only (never in storage or the URL); a reload drops it.
   */
  pendingGoogle: string | null
  setPendingGoogle: (idToken: string | null) => void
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
