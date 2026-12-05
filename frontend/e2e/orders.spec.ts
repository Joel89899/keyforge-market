import { expect } from '@playwright/test'
import { APP_ORIGIN, CARD_APPROVE, CARD_DECLINE, buy, signUp, uniqueEmail, newVisitor, test } from './helpers'

test('order history lists paid and declined orders; only the paid one reveals a key', async ({ page }) => {
  await signUp(page, 'History Tester', uniqueEmail('history'))

  await buy(page, 'hollow-knight-steam-global', CARD_DECLINE)
  await expect(page.getByRole('alert')).toContainText('declined')
  // Pay for it now, with the approved card.
  await page.getByLabel('Card number').fill(CARD_APPROVE)
  await page.getByLabel('Security code').fill('123')
  await page.getByRole('button', { name: /^Pay €/ }).click()
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)

  await page.getByRole('link', { name: 'Orders', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your orders' })).toBeVisible()
  const rows = page.getByRole('list', { name: 'Orders' }).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Paid')
  await expect(rows.nth(1)).toContainText('Payment declined')

  // The declined order has no keys and nothing to reveal.
  await rows.nth(1).getByRole('link').click()
  await expect(page.getByRole('paragraph').filter({ hasText: /^Payment declined$/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Reveal key/ })).toHaveCount(0)

  await page.goBack()
  await rows.nth(0).getByRole('link').click()
  await expect(page.getByText('Paid', { exact: true })).toBeVisible()
  const reveal = page.getByRole('button', { name: /^Reveal key/ })
  await expect(reveal).toHaveCount(1)
  await expect(page.getByTestId('key-code')).toHaveCount(0) // no code on the page before asking
  await reveal.click()
  await expect(page.getByTestId('key-code')).toHaveText(/^[A-Z0-9]{5}(-[A-Z0-9]{5}){2,}$/)
  await expect(page.getByRole('button', { name: /^Copy/ })).toBeVisible()

  // Signing out from a signed-in page goes home, not to a sign-in page for that page.
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
})

test('only the owner can see an order or reveal its keys', async ({ page, browser }) => {
  await signUp(page, 'Owner Tester', uniqueEmail('owner'))
  await buy(page, 'hollow-knight-steam-global', CARD_APPROVE)
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)
  const orderPath = new URL(page.url()).pathname
  const orderId = orderPath.split('/').pop()!
  const { order } = await (await page.request.get(`/api/orders/${orderId}`)).json()
  const keyId: string = order.items[0].keys[0].id
  const revealPath = `/api/orders/${orderId}/keys/${keyId}/reveal`
  const unsafe = { headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' }, data: {} }

  // Another signed-in user: the order page says not found, and the API answers 404.
  const { context: other, page: otherPage } = await newVisitor(browser)
  await signUp(otherPage, 'Other Tester', uniqueEmail('other'))
  await otherPage.goto(orderPath)
  await expect(otherPage.getByRole('heading', { level: 1 })).toHaveText('Order not found')
  expect((await otherPage.request.get(`/api/orders/${orderId}`)).status()).toBe(404)
  expect((await otherPage.request.post(revealPath, unsafe)).status()).toBe(404)
  await other.close()

  // Nobody signed in: sent to sign in, and the API answers 401.
  const { context: anon, page: anonPage } = await newVisitor(browser)
  await anonPage.goto(orderPath)
  await expect(anonPage).toHaveURL(new RegExp(`/signin\\?next=${encodeURIComponent(orderPath)}$`))
  expect((await anonPage.request.post(revealPath, unsafe)).status()).toBe(401)
  await anon.close()

  // The owner can.
  expect((await page.request.post(revealPath, unsafe)).status()).toBe(200)
})
