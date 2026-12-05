/**
 * Where to go after signing in, from the `next` query parameter. Only a path on this site is
 * accepted (never another origin, a protocol-relative URL or a scheme), and never the sign-in or
 * sign-up pages themselves; anything else falls back to the homepage.
 */
export function safeReturnPath(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/'
  let decoded: string
  try {
    decoded = decodeURIComponent(next)
  } catch {
    return '/'
  }
  if (decoded.startsWith('//') || decoded.includes('\\')) return '/'
  // Resolve against a dummy origin: a same-site path keeps that origin.
  const url = new URL(next, 'https://keyforge.invalid')
  if (url.origin !== 'https://keyforge.invalid') return '/'
  if (url.pathname === '/signin' || url.pathname === '/signup') return '/'
  return url.pathname + url.search + url.hash
}
