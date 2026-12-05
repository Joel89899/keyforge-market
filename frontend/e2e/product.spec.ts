import { expect } from '@playwright/test'
import { test } from './helpers'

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
  await expect(page.getByRole('link', { name: /^Cart/ })).toHaveAccessibleName('Cart 1 key')
})
