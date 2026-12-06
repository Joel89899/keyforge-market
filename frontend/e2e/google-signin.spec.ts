import { expect } from '@playwright/test'
import { test, uniqueEmail } from './helpers'

// The e2e API runs without Firebase settings: the button must not exist, since it could not work.
test('without Firebase settings there is no Google button', async ({ page }) => {
  await page.goto('/signin')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  const providers = await page.request.get('/api/auth/providers')
  expect(await providers.json()).toEqual({ google: null })
  await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0)
  await page.goto('/signup')
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0)
})

// With Google configured, the API's answers are stood in for here (the Go tests cover the API
// itself with signed tokens) and the Google popup is replaced by a development-only hook.
const config = { google: { apiKey: 'AIzaTestKeyNotSecret_0123456789', authDomain: 'kf-test.firebaseapp.com', projectId: 'kf-test' } }
const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')

test.describe('with Google configured', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/auth/providers', (r) => r.fulfill({ json: config }))
  })

  test('a new Google account is signed in and returns to a safe path', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => 'new-user-token'
    })
    let sent = ''
    await page.route('**/api/auth/google', async (r) => {
      sent = (r.request().postDataJSON() as { id_token: string }).id_token
      await r.fulfill({ status: 201, json: { user: { id: 'u1', email: 'grace@example.com', display_name: 'Grace' } } })
    })
    await page.goto('/signin?next=%2Forders')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await expect(page).toHaveURL(/\/orders$/)
    expect(sent).toBe('new-user-token')

  })

  test('an unsafe return address falls back to the homepage', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => 'tok'
    })
    await page.route('**/api/auth/google', (r) => r.fulfill({ json: { user: { id: 'u1', email: 'g@example.com', display_name: 'G' } } }))
    await page.goto('/signin?next=https%3A%2F%2Fevil.example%2Fsteal')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await expect(page).toHaveURL('http://localhost:5174/')
  })

  test('an email that has a password account asks for the password, then connects Google', async ({ page }) => {
    const email = uniqueEmail('google-link')
    const password = 'a long enough password'
    const signup = await page.request.post('/api/auth/signup', {
      data: { email, password, display_name: 'Linker' },
      headers: { Origin: 'http://localhost:5174' },
    })
    expect(signup.status()).toBe(201)
    await page.context().clearCookies()

    const token = `${part({ alg: 'RS256' })}.${part({ email })}.sig`
    await page.addInitScript((t) => {
      ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => t
    }, token)
    await page.route('**/api/auth/google', (r) => r.fulfill({ status: 409, json: { error: { code: 'link_required', message: 'An account with this email already exists.' } } }))
    let linked = ''
    await page.route('**/api/auth/google/link', async (r) => {
      linked = (r.request().postDataJSON() as { id_token: string }).id_token
      await r.fulfill({ json: { user: { id: 'x', email, display_name: 'Linker' } } })
    })

    await page.goto('/signin?next=%2Forders')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    const notice = page.getByText(`An account with ${email} already exists`)
    await expect(notice).toBeFocused()
    await expect(page.getByLabel('Email')).toHaveValue(email)
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0)

    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in and connect Google' }).click()
    await expect(page).toHaveURL(/\/orders$/)
    expect(linked).toBe(token)
  })

  test('the visitor can decline connecting and keep using the password form', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => 'clash'
    })
    await page.route('**/api/auth/google', (r) => r.fulfill({ status: 409, json: { error: { code: 'link_required', message: 'x' } } }))
    await page.goto('/signin')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await page.getByRole('button', { name: 'Do not connect' }).click()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  })

  test('a refused Google token shows the reason and leaves the visitor signed out', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => 'forged'
    })
    await page.route('**/api/auth/google', (r) => r.fulfill({ status: 401, json: { error: { code: 'google_token_invalid', message: 'Google sign-in could not be verified, try again' } } }))
    await page.goto('/signin')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await expect(page.getByRole('alert')).toHaveText('Google sign-in could not be verified, try again')
    await expect(page).toHaveURL(/\/signin$/)
  })
})

// axe (WCAG 2.2 AA and best practices) on the two new states: the button, and the connect notice.
// SCREENSHOTS=1 also saves them for the docs.
test('the Google button and the connect notice pass axe', async ({ page }, info) => {
  await page.route('**/api/auth/providers', (r) => r.fulfill({ json: config }))
  const token = `${part({ alg: 'RS256' })}.${part({ email: 'hedy@example.com' })}.sig`
  await page.addInitScript((t) => {
    ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => t
  }, token)
  await page.route('**/api/auth/google', (r) => r.fulfill({ status: 409, json: { error: { code: 'link_required', message: 'x' } } }))
  const axe = async () => {
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
    return page.evaluate(async () => {
      const r = await (window as unknown as { axe: { run: (d: Document, o: object) => Promise<{ violations: { id: string }[] }> } }).axe
        .run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } })
      return r.violations.map((v) => v.id)
    })
  }
  const shot = async (name: string) => {
    if (process.env.SCREENSHOTS) await page.screenshot({ path: `../docs/screenshots/google/${name}-${info.project.name}.png`, fullPage: true })
  }
  await page.goto('/signin?next=%2Fcheckout')
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  expect(await axe()).toEqual([])
  await shot('signin-button')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(page.getByText('An account with hedy@example.com already exists')).toBeFocused()
  expect(await axe()).toEqual([])
  await shot('signin-connect')
})
