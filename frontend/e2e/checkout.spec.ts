import { expect } from '@playwright/test'
import { CARD_APPROVE, CARD_DECLINE, DEMO, addLowestToCart, fillCard, openCart, signIn, uniqueEmail, test } from './helpers'

test('a guest keeps the cart when signing in to check out', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await openCart(page)
  await page.getByRole('link', { name: 'Check out' }).click()

  await expect(page).toHaveURL(/\/signin\?next=%2Fcheckout$/)
  await expect(page.getByText('Sign in to check out. Your cart is kept.')).toBeVisible()
  await signIn(page, DEMO.email, DEMO.password)

  await expect(page).toHaveURL(/\/checkout$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Check out' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Order summary' })).toContainText('Hollow Knight')
  await expect(page.getByRole('link', { name: /^Cart/ })).toHaveAccessibleName('Cart 1 key')
})

test('a declined card keeps the cart, and the retry pays with a fresh idempotency key', async ({ page }) => {
  const email = uniqueEmail('decline')
  await page.goto('/signup')
  await page.getByLabel('Name').fill('Decline Tester')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('a-long-test-password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/$/)

  await addLowestToCart(page, 'hollow-knight-steam-global')
  await openCart(page)
  await page.getByRole('link', { name: 'Check out' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Check out' })).toBeVisible()

  const keys: string[] = []
  const statuses: number[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/orders')) keys.push(r.headers()['idempotency-key'] ?? '') })
  page.on('response', (r) => { if (r.request().method() === 'POST' && r.url().endsWith('/api/orders')) statuses.push(r.status()) })

  await fillCard(page, CARD_DECLINE)
  await page.getByRole('button', { name: /^Pay €/ }).click()
  await expect(page.getByRole('alert')).toContainText('declined')
  await expect(page).toHaveURL(/\/checkout$/)
  await expect(page.getByRole('link', { name: /^Cart/ })).toHaveAccessibleName('Cart 1 key')
  // The card number field is cleared after a decline; nothing about the card is kept.
  await expect(page.getByLabel('Card number')).toHaveValue('')

  await fillCard(page, CARD_APPROVE)
  await page.getByRole('button', { name: /^Pay €/ }).click()
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Order')
  await expect(page.getByText('Paid', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Cart/ })).toHaveAccessibleName('Cart')

  expect(statuses).toEqual([402, 201])
  expect(keys).toHaveLength(2)
  expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
  expect(keys[1]).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
  expect(keys[0]).not.toBe(keys[1])

  // Nothing about the card ends up in browser storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
  expect(stored).not.toContain('4242')
  expect(stored).not.toContain('4000')
})
