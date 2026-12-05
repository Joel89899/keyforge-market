import { expect } from '@playwright/test'
import { cartButton, closeAddedDialog, test } from './helpers'

const SLUG = 'hollow-knight-steam-global'

test('a successful add opens a confirmation dialog that works by keyboard and returns focus', async ({ page }) => {
  await page.goto(`/product/${SLUG}`)
  const add = page.getByRole('button', { name: 'Add lowest price to cart' })

  await add.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Added to cart' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleDescription('You have 1 key in your cart.')
  // Focus starts inside, on the safe choice; View cart is next.
  await expect(dialog.getByRole('button', { name: 'Continue shopping' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('link', { name: 'View cart' })).toBeFocused()
  // The page behind does not scroll.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden')
  const y = await page.evaluate(() => scrollY)
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(150)
  expect(await page.evaluate(() => scrollY)).toBe(y)
  // The success is announced by the dialog only, not again by the page's live region.
  await expect(page.getByTestId('cart-announcer')).toHaveText('')

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(add).toBeFocused()
  // The dialog was the one confirmation: no second "Added" note under the button.
  await expect(page.locator('.cart-feedback')).toHaveCount(0)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden')

  // A second add counts accurately, in the dialog and the header.
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveAccessibleDescription('You have 2 keys in your cart.')
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
  await expect(cartButton(page)).toHaveAccessibleName('Cart 2 keys')
})

test('limits are refused inline, never with the success dialog', async ({ page }) => {
  await page.goto(`/product/${SLUG}`)
  const add = page.getByRole('button', { name: 'Add lowest price to cart' })
  const dialog = page.getByRole('dialog', { name: 'Added to cart' })
  const refusal = page.locator('.cart-feedback-refused')
  let added = 0
  // Up to 5 keys per seller, fewer if the seller has fewer: keep adding until refused.
  for (let i = 0; i < 6; i++) {
    await add.click()
    await expect(dialog.or(refusal)).toBeVisible()
    if (await refusal.isVisible()) break
    added++
    await closeAddedDialog(page)
  }
  expect(added).toBeGreaterThan(0)
  expect(added).toBeLessThanOrEqual(5)
  await expect(dialog).toBeHidden()
  await expect(refusal).toHaveText(/up to 5 keys from one seller|already in your cart/)
  // The refusal is spoken once, by the live region.
  await expect(page.getByTestId('cart-announcer')).toHaveText(/up to 5 keys from one seller|already in your cart/)
  await expect(cartButton(page)).toHaveAccessibleName(`Cart ${added} ${added === 1 ? 'key' : 'keys'}`)
})

test('when the add fills the offer, focus returns to the note that replaced its button', async ({ page }) => {
  // Give the second offer a single key, so one add fills it and its button disappears.
  await page.route(`**/api/products/${SLUG}`, async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    const inStock = body.offers.filter((o: { in_stock: boolean }) => o.in_stock)
    inStock[1].stock = 1
    await route.fulfill({ response: res, json: body })
  })
  await page.goto(`/product/${SLUG}`)
  const offers = page.getByRole('region', { name: 'Compare sellers' })
  const buttons = offers.getByRole('button', { name: /^Add to cart/ })
  await expect(buttons.nth(1)).toBeVisible()
  const before = await buttons.count()
  await buttons.nth(1).click()
  await expect(page.getByRole('dialog', { name: 'Added to cart' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(buttons).toHaveCount(before - 1)
  await expect(offers.getByText('The last key is in your cart')).toBeFocused()
})

test('a click on the backdrop closes the dialog, and View cart opens the cart', async ({ page }) => {
  await page.goto(`/product/${SLUG}`)
  const dialog = page.getByRole('dialog', { name: 'Added to cart' })
  await page.getByRole('button', { name: 'Add lowest price to cart' }).click()
  await expect(dialog).toBeVisible()
  await page.mouse.click(5, 5)
  await expect(dialog).toBeHidden()

  await page.getByRole('button', { name: 'Add lowest price to cart' }).click()
  await dialog.getByRole('link', { name: 'View cart' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden')
})

test('the two choices sit side by side on wide screens and stack on narrow ones, order kept', async ({ page }) => {
  await page.goto(`/product/${SLUG}`)
  await page.getByRole('button', { name: 'Add lowest price to cart' }).click()
  const dialog = page.getByRole('dialog', { name: 'Added to cart' })
  await expect(dialog).toBeVisible()
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running')) // entrance finished
  const cont = (await dialog.getByRole('button', { name: 'Continue shopping' }).boundingBox())!
  const view = (await dialog.getByRole('link', { name: 'View cart' }).boundingBox())!
  if (page.viewportSize()!.width >= 600) {
    expect(Math.abs(cont.y - view.y)).toBeLessThanOrEqual(1)
    expect(cont.x + cont.width).toBeLessThanOrEqual(view.x)
  } else {
    expect(cont.y + cont.height).toBeLessThanOrEqual(view.y)
    expect(Math.abs(cont.x - view.x)).toBeLessThanOrEqual(1)
  }
})
