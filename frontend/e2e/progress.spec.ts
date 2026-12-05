import { expect, type Page } from '@playwright/test'
import { CARD_APPROVE, CARD_DECLINE, addLowestToCart, buy, fillCard, signUp, uniqueEmail, test } from './helpers'

/** Each step's accessible text, e.g. "Cart, done". */
async function steps(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Checkout progress' })
  await expect(nav).toBeVisible()
  return (await nav.getByRole('listitem').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim())
}
const current = (page: Page) => page.getByRole('navigation', { name: 'Checkout progress' }).locator('[aria-current="step"]')

test('Cart is current in the cart, Payment at checkout', async ({ page }) => {
  await signUp(page, 'Progress Tester', uniqueEmail('progress'))
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await page.goto('/cart')
  expect(await steps(page)).toEqual(['Cart, current step', 'Payment, not yet', 'Keys delivered, not yet'])
  await expect(current(page)).toHaveText(/^Cart/)

  await page.getByRole('link', { name: 'Check out' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Check out' })).toBeVisible()
  expect(await steps(page)).toEqual(['Cart, done', 'Payment, current step', 'Keys delivered, not yet'])
  await expect(current(page)).toHaveText(/^Payment/)
})

test('only a paid order shows the keys as delivered', async ({ page }) => {
  await signUp(page, 'Paid Progress', uniqueEmail('paidprog'))
  await buy(page, 'hollow-knight-steam-global', CARD_APPROVE)
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)
  expect(await steps(page)).toEqual(['Cart, done', 'Payment, done', 'Keys delivered, done'])
  await expect(current(page)).toHaveCount(0)
})

test('a declined payment never shows as complete', async ({ page }) => {
  await signUp(page, 'Declined Progress', uniqueEmail('declprog'))
  await buy(page, 'hollow-knight-steam-global', CARD_DECLINE)
  // Still at checkout, still on Payment.
  await expect(page.getByRole('alert')).toContainText('declined')
  expect(await steps(page)).toEqual(['Cart, done', 'Payment, current step', 'Keys delivered, not yet'])

  // The declined order's own page stops at Payment, marked declined.
  await page.goto('/orders')
  await page.getByRole('list', { name: 'Orders' }).getByRole('link').first().click()
  await expect(page.getByRole('paragraph').filter({ hasText: /^Payment declined$/ })).toBeVisible()
  expect(await steps(page)).toEqual(['Cart, done', 'Payment declined', 'Keys delivered, not yet'])
  await expect(current(page)).toHaveCount(0)

  // Paying for real afterwards completes the journey on the new order.
  await page.goto('/checkout')
  await fillCard(page, CARD_APPROVE)
  await page.getByRole('button', { name: /^Pay €/ }).click()
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)
  expect(await steps(page)).toEqual(['Cart, done', 'Payment, done', 'Keys delivered, done'])
})
