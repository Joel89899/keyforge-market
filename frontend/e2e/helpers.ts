import { test as base, expect, type Browser, type Page } from '@playwright/test'

let visitor = 0
/** A made-up client address, so each browser context counts as its own visitor (start-api.sh). */
function visitorIp() {
  visitor++
  return `10.${(process.pid >> 8) & 255}.${process.pid & 255}.${visitor % 250 + 1}`
}

/** Playwright's test, with each test's browser context sent as a separate visitor. */
export const test = base.extend({
  context: async ({ context }, provide) => {
    await context.setExtraHTTPHeaders({ 'X-Forwarded-For': visitorIp() })
    await provide(context)
  },
})

/** Another visitor in the same test: a separate browser context with its own cookies and address. */
export async function newVisitor(browser: Browser) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': visitorIp() } })
  return { context, page: await context.newPage() }
}

// The seeded ordinary demo account (README).
export const DEMO = { email: 'demo@example.com', password: 'keyforge-demo-2027' }

export const CARD_APPROVE = '4242 4242 4242 4242'
export const CARD_DECLINE = '4000 0000 0000 0002'

/** A fresh address per test, so tests never share an account or its orders. */
export function uniqueEmail(tag: string) {
  return `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`
}

/** Adds the lowest-priced offer of a product to the cart from its product page. */
export async function addLowestToCart(page: Page, slug: string) {
  await page.goto(`/product/${slug}`)
  await page.getByRole('button', { name: 'Add lowest price to cart' }).click()
  await closeAddedDialog(page)
}

/** Waits for the add-to-cart confirmation and closes it with "Continue shopping". */
export async function closeAddedDialog(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Added to cart' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Continue shopping' }).click()
  await expect(dialog).toBeHidden()
}

/** The header Cart control (it opens the cart preview). Its name carries the count: "Cart 2 keys". */
export const cartButton = (page: Page) => page.getByRole('button', { name: /^Cart/ })

export type StoredLine = { offerId: number; quantity: number }

/** The browser-storage key of the cart this browser shows now: the signed-in account's, or the
 *  guest's (decision 40). The page's request context shares its cookies, so /me answers for it. */
export async function activeCartKey(page: Page) {
  const me = await page.request.get('/api/auth/me')
  if (!me.ok()) return 'kf-cart-v2:guest'
  const { user } = (await me.json()) as { user: { id: string } }
  return `kf-cart-v2:user:${encodeURIComponent(user.id)}`
}

/** One stored cart's lines, as the browser keeps them (offer ids and quantities only). */
export async function storedCart(page: Page, key?: string): Promise<StoredLine[]> {
  const k = key ?? (await activeCartKey(page))
  const raw = await page.evaluate((k) => localStorage.getItem(k), k)
  return raw ? (JSON.parse(raw) as StoredLine[]) : []
}

/** Keys in the shown browser cart. Cart and checkout pages use the purchase-flow header, which has
 *  no Cart control, so the count is read from storage there. */
export async function storedKeys(page: Page) {
  return (await storedCart(page)).reduce((n, l) => n + l.quantity, 0)
}

/** Opens the full cart as a user would: the header Cart control, then View cart in the preview. */
export async function openCart(page: Page) {
  await cartButton(page).click()
  await page.getByRole('dialog', { name: /^Your cart/ }).getByRole('link', { name: 'View cart' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible()
}

export async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

export async function fillCard(page: Page, number: string) {
  await page.getByLabel('Card number').fill(number)
  await page.getByLabel('Expiry month').selectOption('12')
  await page.getByLabel('Expiry year').selectOption(String(new Date().getFullYear() + 2))
  await page.getByLabel('Security code').fill('123')
}

export async function signUp(page: Page, name: string, email: string, password = 'a-long-test-password') {
  await page.goto('/signup')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

/** Adds the lowest offer, checks out with this card, and returns the URL the page lands on. */
export async function buy(page: Page, slug: string, card: string) {
  await addLowestToCart(page, slug)
  await openCart(page)
  await page.getByRole('link', { name: 'Check out' }).click()
  await fillCard(page, card)
  await page.getByRole('button', { name: /^Pay €/ }).click()
}

export const APP_ORIGIN = 'http://localhost:5174'
