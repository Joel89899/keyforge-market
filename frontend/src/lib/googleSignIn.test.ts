import { describe, expect, it } from 'vitest'
import { GoogleCancelled, emailInToken, toGoogleError } from './googleSignIn'

describe('toGoogleError', () => {
  it('treats a closed or replaced popup as a cancel, not an error', () => {
    for (const code of ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']) {
      expect(toGoogleError({ code })).toBeInstanceOf(GoogleCancelled)
    }
  })
  it('tells the visitor what to do when the popup is blocked', () => {
    expect(toGoogleError({ code: 'auth/popup-blocked' }).message).toMatch(/Allow pop-ups/)
  })
  it('points to the password form when the site is misconfigured', () => {
    expect(toGoogleError({ code: 'auth/unauthorized-domain' }).message).toMatch(/email and password/)
  })
  it('never shows raw Firebase text', () => {
    const e = toGoogleError(new Error('Firebase: Error (auth/internal-error).'))
    expect(e).not.toBeInstanceOf(GoogleCancelled)
    expect(e.message).not.toMatch(/Firebase|auth\//)
  })
})

describe('emailInToken', () => {
  const part = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  it('reads the email for display', () => {
    expect(emailInToken(`${part({ alg: 'RS256' })}.${part({ email: 'ada@example.com' })}.sig`)).toBe('ada@example.com')
  })
  it('gives an empty string for anything else', () => {
    expect(emailInToken('garbage')).toBe('')
    expect(emailInToken(`a.${part({ email: 42 })}.c`)).toBe('')
  })
})
