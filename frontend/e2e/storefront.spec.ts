import { expect, type Page } from '@playwright/test'
import { cartButton, closeAddedDialog, test } from './helpers'

const SLUG = 'hollow-knight-steam-global'
const card = (page: Page, title: string) => page.locator('.tile').filter({ has: page.getByRole('link', { name: title, exact: true }) }).first()
const storedOfferIds = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('kf-cart-v1') ?? '[]') as { offerId: number }[]).map((l) => l.offerId))

test('the header has search, saved, account and cart; every category link is a real store filter', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('combobox', { name: /search/i })).toBeVisible()
  const account = page.getByRole('navigation', { name: 'Account' })
  await expect(account.getByRole('link', { name: /^Saved/ })).toHaveAttribute('href', '/saved')
  await expect(account.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(cartButton(page)).toBeVisible()

  const categories = page.getByRole('navigation', { name: 'Categories' })
  for (const link of await categories.getByRole('link').all()) {
    expect(await link.getAttribute('href')).toMatch(/^\/store(\?.+)?$/)
  }
  await categories.getByRole('link', { name: 'Xbox' }).click()
  await expect(page).toHaveURL(/\/store\?.*platform=xbox/)
  await expect(categories.getByRole('link', { name: 'Xbox' })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('main .card-meta').first()).toContainText('Xbox')
})

test('the hero shows the featured game from the API with real figures and a way to its offers', async ({ page }) => {
  const home = page.waitForResponse((r) => /\/api\/home\/sections\/[^/]+$/.test(r.url()) && r.status() === 200)
  await page.goto('/')
  await home
  const hero = page.locator('.hero')
  const title = hero.getByRole('heading', { level: 3 })
  await expect(title).toBeVisible()
  const name = (await title.textContent()) ?? ''
  expect(name).not.toBe('')
  await hero.getByRole('link', { name: /^Compare \d+ offers?$|^View game$/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
})

test('hovering a card lifts it and shows its actions without moving its neighbours', async ({ page, isMobile }) => {
  test.skip(isMobile, 'touch screens show the actions all the time (next test)')
  await page.goto('/')
  const tiles = page.locator('.product-rail').first().locator('.tile')
  await expect(tiles.nth(2)).toBeVisible()
  await tiles.nth(1).scrollIntoViewIfNeeded()
  const actions = tiles.nth(1).locator('.card-actions')
  await expect(actions).toHaveCSS('opacity', '0')
  const neighbours = async () => [await tiles.nth(0).boundingBox(), await tiles.nth(2).boundingBox(), await page.locator('.product-rail').nth(1).boundingBox()]
  const before = await neighbours()

  await tiles.nth(1).hover()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions.getByRole('button', { name: /^Add to cart for / })).toBeVisible()
  await expect(actions.getByRole('link', { name: /^View offers for / })).toBeVisible()
  await expect(tiles.nth(1).getByRole('button', { name: /^Save / })).toHaveCSS('opacity', '1')
  expect(await neighbours()).toEqual(before)

  // Keyboard: the title link, then Save, Add to cart and View offers, all revealed by focus.
  await page.mouse.move(0, 0)
  await tiles.nth(2).getByRole('heading').getByRole('link').focus()
  await expect(tiles.nth(2).locator('.card-actions')).toHaveCSS('opacity', '1')
  await page.keyboard.press('Tab')
  await expect(tiles.nth(2).getByRole('button', { name: /^Save / })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(tiles.nth(2).getByRole('button', { name: /^Add to cart for / })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(tiles.nth(2).getByRole('link', { name: /^View offers for / })).toBeFocused()
})

test('on touch screens the card actions are always shown and the rest of the card still opens the game', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only')
  await page.goto('/')
  // Wait until every section has loaded, so nothing shifts between measuring and tapping.
  await expect(page.locator('[class*="skeleton"]')).toHaveCount(0)
  const tile = page.locator('.product-rail').first().locator('.tile').first()
  await tile.scrollIntoViewIfNeeded()
  await expect(tile.locator('.card-actions')).toHaveCSS('opacity', '1')
  await expect(tile.getByRole('button', { name: /^Add to cart for / })).toBeVisible()
  // The cover is covered by the title link's stretched hit area, so a tap there opens the game.
  const media = (await tile.locator('.card-media').boundingBox())!
  await page.touchscreen.tap(media.x + media.width / 2, media.y + media.height / 2)
  await expect(page).toHaveURL(/\/product\//)
})

test('quick add puts the cheapest offer in stock from the product API in the cart, never the summary', async ({ page }) => {
  // The summary says nothing about which offer is cheapest in stock; the detail decides. Make the
  // cheapest offer sell out in the detail, so the card must pick the next one.
  let soldOut = 0
  let picked = 0
  await page.route(`**/api/products/${SLUG}`, async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    const inStock = body.offers.filter((o: { in_stock: boolean }) => o.in_stock).sort((a: { price_cents: number }, b: { price_cents: number }) => a.price_cents - b.price_cents)
    soldOut = inStock[0].id
    inStock[0].stock = 0
    inStock[0].in_stock = false
    picked = inStock[1].id
    await route.fulfill({ response: res, json: body })
  })
  await page.goto('/store?q=hollow+knight')
  const tile = card(page, 'Hollow Knight')
  await tile.hover()
  await tile.getByRole('button', { name: 'Add to cart for Hollow Knight' }).click()
  await expect(page.getByRole('dialog', { name: 'Added to cart' })).toHaveAccessibleDescription('You have 1 key in your cart.')
  expect(await storedOfferIds(page)).toEqual([picked])
  expect(picked).not.toBe(soldOut)
  await closeAddedDialog(page)
  await expect(cartButton(page)).toHaveAccessibleName('Cart 1 key')
})

test('quick add shows that it is working, and says so plainly when it fails', async ({ page }) => {
  let release: () => void = () => {}
  const held = new Promise<void>((r) => { release = r })
  let fail = true
  await page.route(`**/api/products/${SLUG}`, async (route) => {
    await held
    if (fail) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong on our side.' } } })
    return route.fallback()
  })
  await page.goto('/store?q=hollow+knight')
  const tile = card(page, 'Hollow Knight')
  await tile.hover()
  // Located by its place, not its name: the name changes to "Adding" while it works.
  const add = tile.locator('.card-actions').getByRole('button')
  await expect(add).toHaveAccessibleName('Add to cart for Hollow Knight')
  await add.click()
  await expect(add).toHaveAccessibleName('Adding for Hollow Knight')
  await expect(add).toHaveAttribute('aria-disabled', 'true')
  release()
  await expect(tile.locator('.card-error')).toContainText(/could not|went wrong/i)
  await expect(page.getByTestId('cart-announcer')).toContainText(/could not|went wrong/i)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await storedOfferIds(page)).toEqual([])

  fail = false
  await add.click()
  await expect(page.getByRole('dialog', { name: 'Added to cart' })).toBeVisible()
})

test('saved games are kept in this browser and listed on the Saved page', async ({ page }) => {
  await page.goto('/store?q=hollow+knight')
  const tile = card(page, 'Hollow Knight')
  await tile.hover()
  const save = tile.getByRole('button', { name: 'Save Hollow Knight' })
  await expect(save).toHaveAttribute('aria-pressed', 'false')
  await save.click()
  await expect(save).toHaveAttribute('aria-pressed', 'true')
  const savedLink = page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: /^Saved/ })
  await expect(savedLink).toHaveAccessibleName('Saved 1 game')

  await page.reload()
  await expect(savedLink).toHaveAccessibleName('Saved 1 game')
  await savedLink.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Saved games' })).toBeVisible()
  const savedTile = card(page, 'Hollow Knight')
  await expect(savedTile).toBeVisible()
  // Only the slug is stored; price and stock come fresh from the API.
  expect(await page.evaluate(() => localStorage.getItem('kf-saved-v1'))).toBe(JSON.stringify([SLUG]))

  await savedTile.hover()
  await savedTile.getByRole('button', { name: 'Save Hollow Knight' }).click()
  await expect(page.getByRole('heading', { name: 'Nothing saved yet' })).toBeVisible()
  await expect(savedLink).toHaveAccessibleName('Saved')
})
