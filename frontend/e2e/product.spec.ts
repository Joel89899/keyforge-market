import { expect } from '@playwright/test'
import { closeAddedDialog, test } from './helpers'

test('the lowest offer has the filled button; the others are outlined but work the same', async ({ page }) => {
  await page.goto('/product/hollow-knight-steam-global')
  const offers = page.getByRole('region', { name: 'Compare sellers' })
  const buttons = offers.getByRole('button', { name: /^Add to cart/ })
  await expect(buttons.first()).toBeVisible()
  const n = await buttons.count()
  expect(n).toBeGreaterThan(1)
  const looks = await buttons.evaluateAll((els) => els.map((el) => {
    const s = getComputedStyle(el)
    return { bg: s.backgroundColor, border: s.borderTopWidth, height: el.getBoundingClientRect().height }
  }))
  expect(looks[0].bg).toBe('rgb(255, 210, 63)')
  for (const l of looks.slice(1)) {
    expect(l.bg).not.toBe('rgb(255, 210, 63)')
    expect(parseFloat(l.border)).toBeGreaterThanOrEqual(2)
  }
  for (const l of looks) expect(l.height).toBeGreaterThanOrEqual(44)
  // An outlined button adds to the cart like the filled one.
  await buttons.nth(1).click()
  await closeAddedDialog(page)
  await expect(page.getByRole('link', { name: /^Cart/ })).toHaveAccessibleName('Cart 1 key')
})

test('offers tied for the lowest price all get the filled button', async ({ page }) => {
  // The seed has no tie, so make one: the second-cheapest offer gets the lowest price.
  await page.route('**/api/products/hollow-knight-steam-global', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    const inStock = body.offers.filter((o: { in_stock: boolean }) => o.in_stock)
      .sort((a: { price_cents: number }, b: { price_cents: number }) => a.price_cents - b.price_cents)
    inStock[1].price_cents = inStock[0].price_cents
    await route.fulfill({ response: res, json: body })
  })
  await page.goto('/product/hollow-knight-steam-global')
  const buttons = page.getByRole('region', { name: 'Compare sellers' }).getByRole('button', { name: /^Add to cart/ })
  await expect(buttons.first()).toBeVisible()
  const bgs = await buttons.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor))
  expect(bgs.slice(0, 2)).toEqual(['rgb(255, 210, 63)', 'rgb(255, 210, 63)'])
  expect(bgs.slice(2)).not.toContain('rgb(255, 210, 63)')
  await expect(page.getByRole('region', { name: 'Compare sellers' }).getByRole('listitem').filter({ hasText: 'Lowest price' })).toHaveCount(2)
})
