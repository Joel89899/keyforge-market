import { expect, type Page } from '@playwright/test'
import { addLowestToCart, cartButton, test } from './helpers'

const preview = (page: Page) => page.getByRole('dialog', { name: /^Your cart/ })
const line = (page: Page, name: string) => preview(page).getByRole('listitem').filter({ hasText: name })
const html = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).overflow)

test('the Cart control opens the preview; an empty cart says so; Escape returns focus', async ({ page }) => {
  await page.goto('/')
  await expect(cartButton(page)).toHaveAccessibleName('Cart')
  await expect(cartButton(page)).toHaveAttribute('aria-expanded', 'false')
  await cartButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(cartButton(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(preview(page)).toContainText('Your cart is empty.')
  await expect(preview(page).getByRole('link', { name: 'Browse all games' })).toBeVisible()
  expect(await html(page)).toBe('hidden') // the page behind is locked
  await page.keyboard.press('Escape')
  await expect(preview(page)).toBeHidden()
  await expect(cartButton(page)).toBeFocused()
  await expect(cartButton(page)).toHaveAttribute('aria-expanded', 'false')
  expect(await html(page)).not.toBe('hidden')
})

test('lines show seller, quantity and server prices; quantity and remove work by keyboard', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await addLowestToCart(page, 'stardew-valley-steam-global')
  const quotes: unknown[] = []
  page.on('request', (r) => { if (r.url().endsWith('/api/cart/quote')) quotes.push(r.postDataJSON()) })

  await cartButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(preview(page).getByRole('listitem')).toHaveCount(2)
  const hk = line(page, 'Hollow Knight')
  await expect(hk).toContainText(/Steam key, sold by .+/)
  await expect(hk.getByRole('group', { name: 'Quantity of Hollow Knight' })).toContainText('Quantity 1')
  await expect(preview(page)).toContainText(/Total\s*€\d+\.\d\d/)
  expect(quotes.length).toBeGreaterThan(0) // priced by the server, not from browser storage

  // One more, by keyboard: the server re-prices and the header count follows.
  const more = hk.getByRole('button', { name: 'One more Hollow Knight' })
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(hk.getByRole('group', { name: 'Quantity of Hollow Knight' })).toContainText('Quantity 2')
  await expect(cartButton(page)).toHaveAccessibleName('Cart 3 keys')

  // Remove: the line goes and focus moves to the preview's heading, not lost to the page.
  await line(page, 'Stardew Valley').getByRole('button', { name: 'Remove Stardew Valley from cart' }).click()
  await expect(preview(page).getByRole('listitem')).toHaveCount(1)
  await expect(preview(page).getByRole('heading', { name: /^Your cart/ })).toBeFocused()

  // The close button closes it and returns focus to the Cart control.
  await preview(page).getByRole('button', { name: 'Close cart preview' }).click()
  await expect(preview(page)).toBeHidden()
  await expect(cartButton(page)).toBeFocused()
})

test('the backdrop closes it; View cart and Checkout now lead on', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await cartButton(page).click()
  await expect(line(page, 'Hollow Knight')).toBeVisible()
  // Bottom-left corner: the dimmed page, never the panel (anchored top right, or full width on phones).
  const vp = page.viewportSize()!
  await page.mouse.click(4, vp.height - 4)
  await expect(preview(page)).toBeHidden()

  await cartButton(page).click()
  await preview(page).getByRole('link', { name: 'View cart' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.goto('/')
  await cartButton(page).click()
  await preview(page).getByRole('link', { name: 'Checkout now' }).click()
  // A guest is asked to sign in first, cart kept.
  await expect(page).toHaveURL(/\/signin\?next=%2Fcheckout$/)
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
  await cartButton(page).click()
  await expect(preview(page)).toContainText('€42.42')
  await expect(preview(page)).toContainText(/Total\s*€42\.42/)
  // Browser storage only ever holds offer ids and quantities.
  const stored = await page.evaluate(() => JSON.stringify(localStorage))
  expect(stored).not.toContain('price')
  expect(stored).not.toContain('4242')
})

test('an offer the server reports unavailable is flagged and Checkout now is disabled', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await page.route('**/api/cart/quote', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    body.lines[0].status = 'unavailable'
    body.purchasable = false
    body.total_cents = 0
    await route.fulfill({ response: res, json: body })
  })
  await cartButton(page).click()
  await expect(preview(page)).toContainText('Offer no longer available')
  await expect(preview(page)).toContainText('The seller withdrew this offer.')
  await expect(preview(page).getByRole('link', { name: 'Checkout now' })).toHaveCount(0)
  await expect(preview(page).getByText('Checkout now')).toHaveAttribute('aria-disabled', 'true')
})

test('loading and error states are shown, and Try again recovers', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  let fail = true
  await page.route('**/api/cart/quote', async (route) => {
    await new Promise((r) => setTimeout(r, 400))
    if (fail) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong on our side.' } } })
    return route.fallback()
  })
  await cartButton(page).click()
  await expect(preview(page)).toContainText('Loading your cart')
  await expect(preview(page)).toContainText('Your cart could not load.')
  fail = false
  await preview(page).getByRole('button', { name: 'Try again' }).click()
  await expect(line(page, 'Hollow Knight').getByRole('group')).toContainText('Quantity 1')
})

test('the preview sits under the Cart control and fits the screen', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  const button = await cartButton(page).boundingBox()
  await cartButton(page).click()
  await expect(preview(page).getByRole('listitem')).toHaveCount(1)
  const box = (await preview(page).boundingBox())!
  const width = page.viewportSize()!.width
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(width)
  expect(box.y).toBeGreaterThanOrEqual(button!.y + button!.height)
  expect(box.x + box.width).toBeGreaterThanOrEqual(button!.x + button!.width - 1)
  // No sideways overflow (negative under the scroll lock, where the scrollbar gutter stays reserved).
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('with many lines only the list scrolls; the heading, total and actions stay in view', async ({ page }) => {
  // Eight lines, straight into browser storage (offer ids and quantities, as the cart keeps them).
  const list = await (await page.request.get('/api/products?page_size=8')).json()
  const lines: { offerId: number; quantity: number }[] = []
  for (const item of list.items as { slug: string }[]) {
    const product = await (await page.request.get(`/api/products/${item.slug}`)).json()
    const offer = (product.offers as { id: number; in_stock: boolean }[]).find((o) => o.in_stock)
    if (offer) lines.push({ offerId: offer.id, quantity: 1 })
  }
  expect(lines.length).toBeGreaterThanOrEqual(6)
  await page.goto('/')
  await page.evaluate((l) => localStorage.setItem('kf-cart-v2:guest', JSON.stringify(l)), lines)
  await page.reload()

  await cartButton(page).click()
  await expect(preview(page).getByRole('listitem')).toHaveCount(lines.length)
  const checkout = preview(page).getByRole('link', { name: 'Checkout now' })
  await expect(checkout).toBeVisible()
  const settled = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
  await settled() // entrance finished

  const measure = () => page.evaluate(() => {
    const panel = document.querySelector('.cart-preview')!
    const list = panel.querySelector('.preview-lines')!
    const r = (sel: string) => panel.querySelector(sel)!.getBoundingClientRect()
    return {
      listScrolls: list.scrollHeight > list.clientHeight + 1,
      panelScrolls: panel.scrollHeight > panel.clientHeight + 1,
      panelTop: panel.getBoundingClientRect().top,
      panelBottom: panel.getBoundingClientRect().bottom,
      headTop: r('.preview-head').top,
      totalTop: r('.preview-total').top,
      actionsBottom: r('.preview-actions').bottom,
      viewport: innerHeight,
    }
  })
  const fits = (m: Awaited<ReturnType<typeof measure>>) => {
    expect(m.listScrolls).toBe(true)
    expect(m.panelScrolls).toBe(false)
    expect(m.headTop).toBeGreaterThanOrEqual(m.panelTop)
    expect(m.actionsBottom).toBeLessThanOrEqual(m.panelBottom)
    expect(m.panelBottom).toBeLessThanOrEqual(m.viewport)
  }
  const before = await measure()
  fits(before)

  // Scroll the list to its end: the heading, total and actions do not move.
  await page.evaluate(() => { const l = document.querySelector('.preview-lines')!; l.scrollTop = l.scrollHeight })
  await expect(preview(page).getByRole('listitem').last()).toBeInViewport()
  await settled()
  const after = await measure()
  fits(after)
  expect(after.headTop).toBeCloseTo(before.headTop, 0)
  expect(after.totalTop).toBeCloseTo(before.totalTop, 0)
  expect(after.actionsBottom).toBeCloseTo(before.actionsBottom, 0)
  await expect(checkout).toBeInViewport()
})
