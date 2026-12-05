import { expect, type Page } from '@playwright/test'
import { addLowestToCart, test } from './helpers'

const toggle = (page: Page) => page.getByRole('button', { name: 'Cart preview' })
const preview = (page: Page) => page.getByRole('region', { name: /^Your cart/ })

test('an empty cart says so; Escape closes the preview and keeps focus on its button', async ({ page }) => {
  await page.goto('/')
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await toggle(page).focus()
  await page.keyboard.press('Enter')
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(preview(page)).toContainText('Your cart is empty.')
  await page.keyboard.press('Escape')
  await expect(preview(page)).toBeHidden()
  await expect(toggle(page)).toBeFocused()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  // The header still links straight to the full cart.
  await expect(page.getByRole('link', { name: /^Cart/ })).toHaveAttribute('href', '/cart')
})

test('the preview lists names and quantities with server prices, and works by keyboard', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await addLowestToCart(page, 'stardew-valley-steam-global')
  const quotes: unknown[] = []
  page.on('request', (r) => { if (r.url().endsWith('/api/cart/quote')) quotes.push(r.postDataJSON()) })

  await toggle(page).focus()
  await page.keyboard.press('Enter')
  const p = preview(page)
  await expect(p.getByRole('listitem')).toHaveCount(2)
  await expect(p.getByRole('listitem').filter({ hasText: 'Hollow Knight' })).toContainText('Quantity 2')
  await expect(p.getByRole('listitem').filter({ hasText: 'Stardew Valley' })).toContainText('Quantity 1')
  await expect(p).toContainText(/Total\s*€\d+\.\d\d/)
  expect(quotes.length).toBeGreaterThan(0) // priced by the server, not from browser storage

  // Tab moves into the preview; Escape from inside closes it and returns to the button.
  await page.keyboard.press('Tab')
  await expect(p.getByRole('link', { name: 'View cart' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(p).toBeHidden()
  await expect(toggle(page)).toBeFocused()

  // A click outside closes it; View cart goes to the full cart and closes it.
  await toggle(page).click()
  await expect(p).toBeVisible()
  await page.locator('main h1').click()
  await expect(p).toBeHidden()
  await toggle(page).click()
  await p.getByRole('link', { name: 'View cart' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible()
  await expect(p).toBeHidden()
})

test('prices and the total are what the server quote says, whatever the browser stored', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await page.route('**/api/cart/quote', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    body.lines[0].line_total_cents = 4242
    body.total_cents = 4242
    await route.fulfill({ response: res, json: body })
  })
  await toggle(page).click()
  await expect(preview(page)).toContainText('€42.42')
  await expect(preview(page)).toContainText(/Total\s*€42\.42/)
  // Browser storage only ever holds offer ids and quantities.
  const stored = await page.evaluate(() => JSON.stringify(localStorage))
  expect(stored).not.toContain('price')
  expect(stored).not.toContain('4242')
})

test('loading and error states are shown, and Try again recovers', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  let fail = true
  await page.route('**/api/cart/quote', async (route) => {
    await new Promise((r) => setTimeout(r, 400))
    if (fail) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong on our side.' } } })
    return route.fallback()
  })
  await toggle(page).click()
  await expect(preview(page)).toContainText('Loading your cart')
  await expect(preview(page)).toContainText('Your cart could not load.')
  fail = false
  await preview(page).getByRole('button', { name: 'Try again' }).click()
  await expect(preview(page).getByRole('listitem').filter({ hasText: 'Hollow Knight' })).toContainText('Quantity 1')
})

test('the preview fits the screen', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await toggle(page).click()
  await expect(preview(page).getByRole('listitem')).toHaveCount(1)
  const box = await preview(page).boundingBox()
  const width = page.viewportSize()!.width
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(width)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
})
