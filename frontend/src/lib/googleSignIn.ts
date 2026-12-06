import { getJSON } from './api'

/** Public Firebase web configuration, served by the API only when Google sign-in is configured. */
export type FirebaseWebConfig = { apiKey: string; authDomain: string; projectId: string }

let providers: Promise<FirebaseWebConfig | null> | null = null

/**
 * Whether "Continue with Google" is available, asked once per page load. A failed request means
 * no button: the password form always works without it.
 */
export function googleConfig(): Promise<FirebaseWebConfig | null> {
  providers ??= getJSON<{ google: FirebaseWebConfig | null }>('/api/auth/providers').then(
    (r) => r.google,
    () => {
      providers = null
      return null
    },
  )
  return providers
}

/** The visitor closed the Google window: not an error to show. */
export class GoogleCancelled extends Error {}

/**
 * Opens Google's sign-in popup through Firebase and returns a fresh Firebase ID token. Firebase
 * keeps nothing afterwards (in-memory persistence, signed out at once): the app's own session
 * cookie, set by the API after it verifies the token, is the only sign-in that lasts. The Firebase
 * SDK is loaded only when the button is used.
 */
let firebase: Promise<{ fa: typeof import('firebase/auth'); auth: import('firebase/auth').Auth }> | null = null

async function loadFirebase(config: FirebaseWebConfig) {
  const [{ initializeApp }, fa] = await Promise.all([import('firebase/app'), import('firebase/auth')])
  const auth = fa.initializeAuth(initializeApp(config, 'keyforge'), {
    persistence: fa.inMemoryPersistence,
    popupRedirectResolver: fa.browserPopupRedirectResolver,
  })
  return { fa, auth }
}

export async function googleIdToken(config: FirebaseWebConfig): Promise<string> {
  // Development builds only (removed from production bundles): e2e tests stand in for the Google
  // popup, which cannot run without a real Firebase project.
  if (import.meta.env.DEV) {
    const stand = (window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle
    if (stand) return stand()
  }
  firebase ??= loadFirebase(config).catch((err: unknown) => {
    firebase = null
    throw err
  })
  let loaded: Awaited<typeof firebase>
  try {
    loaded = await firebase
  } catch (err) {
    throw toGoogleError(err)
  }
  const { fa, auth } = loaded
  const provider = new fa.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  try {
    const result = await fa.signInWithPopup(auth, provider)
    return await result.user.getIdToken()
  } catch (err) {
    throw toGoogleError(err)
  } finally {
    await fa.signOut(auth).catch(() => undefined)
  }
}

/** Turns a Firebase error into one the page can show, or GoogleCancelled. */
export function toGoogleError(err: unknown): Error {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : ''
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return new GoogleCancelled('cancelled')
    case 'auth/popup-blocked':
      return new Error('Your browser blocked the Google window. Allow pop-ups for this site, then try again.')
    case 'auth/network-request-failed':
      return new Error('Google could not be reached. Check your connection and try again.')
    case 'auth/unauthorized-domain':
    case 'auth/operation-not-allowed':
    case 'auth/invalid-api-key':
      return new Error('Google sign-in is not set up correctly on this site. Use your email and password.')
    default:
      return new Error('Google sign-in did not finish. Try again, or use your email and password.')
  }
}

/** The email inside a Google ID token, for display only (the API verifies the token itself). */
export function emailInToken(token: string): string {
  try {
    const part = token.split('.')[1] ?? ''
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
    const email: unknown = (JSON.parse(json) as { email?: unknown }).email
    return typeof email === 'string' ? email : ''
  } catch {
    return ''
  }
}
