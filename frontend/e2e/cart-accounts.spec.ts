import { expect, type Page } from '@playwright/test'
import {
  CARD_APPROVE, CARD_DECLINE, DEMO, activeCartKey, addLowestToCart, cartButton, fillCard, openCart, signIn, signUp,
  storedCart, test, uniqueEmail, type StoredLine,
} from './helpers'

// Decision 40: one browser cart for the signed-out visitor and one per account. These tests drive
// the real API (sessions, sign-in, checkout); only the Google identity is stood in for.

const HOLLOW = 'hollow-knight-steam-global'
const STARDEW = 'stardew-valley-steam-global'
const GUEST = 'kf-cart-v2:guest'

const badge = (page: Page) => cartButton(page)
const signOut = async (page: Page) => {
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible()
}
/** Signs in on /signin and waits until the page is signed in (and has left the form). */
const signInAs = async (page: Page, email: string, password: string) => {
  await page.goto('/signin')
  await signIn(page, email, password)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page).not.toHaveURL(/\/signin/)
}
const offerOf = async (page: Page, slug: string) => {
  const p = await (await page.request.get(`/api/products/${slug}`)).json()
  return (p.offers as { id: number; in_stock: boolean; stock: number }[]).find((o) => o.in_stock)!
}
const put = (page: Page, key: string, lines: StoredLine[]) =>
  page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(lines)] as const)

test('a guest cart merges into the account at sign-in; sign-out shows the guest cart; sign-in restores it', async ({ page }) => {
  await addLowestToCart(page, HOLLOW)
  await expect(badge(page)).toHaveAccessibleName('Cart 1 key')

  await signInAs(page, DEMO.email, DEMO.password)
  await expect(badge(page)).toHaveAccessibleName('Cart 1 key')
  const account = await activeCartKey(page)
  expect(account).toMatch(/^kf-cart-v2:user:[0-9a-f-]+$/)
  expect(await storedCart(page, account)).toHaveLength(1)
  expect(await storedCart(page, GUEST)).toEqual([]) // merged, so not offered again at the next sign-in

  await addLowestToCart(page, STARDEW)
  await expect(badge(page)).toHaveAccessibleName('Cart 2 keys')

  await signOut(page)
  await expect(badge(page)).toHaveAccessibleName('Cart') // the guest cart, empty; nothing deleted
  expect(await storedCart(page, account)).toHaveLength(2)

  await signInAs(page, DEMO.email, DEMO.password)
  await expect(badge(page)).toHaveAccessibleName('Cart 2 keys')
})

test('the merge keeps the larger quantity of a shared offer and appends new ones', async ({ page }) => {
  const email = uniqueEmail('merge')
  await signUp(page, 'Merge Tester', email)
  const account = await activeCartKey(page)
  const hollow = await offerOf(page, HOLLOW)
  const stardew = await offerOf(page, STARDEW)
  await put(page, account, [{ offerId: hollow.id, quantity: 1 }])
  await signOut(page)
  // As a guest: two of the same offer, and one the account does not have.
  await put(page, GUEST, [{ offerId: hollow.id, quantity: 2 }, { offerId: stardew.id, quantity: 1 }])
  await page.reload()
  await expect(badge(page)).toHaveAccessibleName('Cart 3 keys')

  await signInAs(page, email, 'a-long-test-password')
  await expect(badge(page)).toHaveAccessibleName('Cart 3 keys') // 2 (not 1 + 2) and 1
  expect(await storedCart(page, account)).toEqual([{ offerId: hollow.id, quantity: 2 }, { offerId: stardew.id, quantity: 1 }])
})

test('two accounts in one browser keep separate carts, and a removal stays removed', async ({ page }) => {
  const alice = uniqueEmail('alice')
  const bob = uniqueEmail('bob')
  await signUp(page, 'Alice', alice)
  await addLowestToCart(page, HOLLOW)
  await addLowestToCart(page, STARDEW)
  await openCart(page)
  await page.getByRole('button', { name: /^Remove Stardew Valley/ }).click()
  await expect(page.getByText('1 key from 1 seller offer')).toBeVisible()
  await page.goto('/')
  await signOut(page)

  await signUp(page, 'Bob', bob)
  await expect(badge(page)).toHaveAccessibleName('Cart') // nothing of Alice's
  await addLowestToCart(page, STARDEW)
  await signOut(page)

  await signInAs(page, alice, 'a-long-test-password')
  await expect(badge(page)).toHaveAccessibleName('Cart 1 key')
  await openCart(page)
  await expect(page.getByRole('heading', { name: 'Hollow Knight' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Stardew Valley' })).toHaveCount(0) // removed, still removed

  await page.goto('/')
  await signOut(page)
  await signInAs(page, bob, 'a-long-test-password')
  await openCart(page)
  await expect(page.getByRole('heading', { name: 'Stardew Valley' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Hollow Knight' })).toHaveCount(0)
})

test('Google sign-in merges the guest cart into that account', async ({ page }) => {
  const providers = { google: { apiKey: 'AIzaTestKeyNotSecret_0123456789', authDomain: 'kf-test.firebaseapp.com', projectId: 'kf-test' } }
  await page.route('**/api/auth/providers', (r) => r.fulfill({ json: providers }))
  await page.addInitScript(() => {
    ;(window as { __keyforgeTestGoogle?: () => Promise<string> }).__keyforgeTestGoogle = async () => 'google-token'
  })
  // The API's answer is stood in for (the Go tests sign real tokens); the account id is the key.
  await page.route('**/api/auth/google', (r) => r.fulfill({ status: 201, json: { user: { id: 'g-account-1', email: 'g@example.com', display_name: 'G' } } }))
  await addLowestToCart(page, HOLLOW)
  await page.goto('/signin?next=%2F')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(badge(page)).toHaveAccessibleName('Cart 1 key')
  expect(await storedCart(page, 'kf-cart-v2:user:g-account-1')).toHaveLength(1)
  expect(await storedCart(page, GUEST)).toEqual([])
})

test("a decline keeps the buyer's cart; a paid order clears only that cart", async ({ page }) => {
  await signUp(page, 'Buyer', uniqueEmail('clear'))
  const account = await activeCartKey(page)
  const stardew = await offerOf(page, STARDEW)
  // Other carts in the same browser, which checkout must not touch.
  await put(page, GUEST, [{ offerId: stardew.id, quantity: 1 }])
  await put(page, 'kf-cart-v2:user:someone-else', [{ offerId: stardew.id, quantity: 2 }])

  await addLowestToCart(page, HOLLOW)
  await openCart(page)
  await page.getByRole('link', { name: 'Check out' }).click()
  await fillCard(page, CARD_DECLINE)
  await page.getByRole('button', { name: /^Pay €/ }).click()
  await expect(page.getByRole('alert')).toContainText('declined')
  expect(await storedCart(page, account)).toHaveLength(1)

  await fillCard(page, CARD_APPROVE)
  await page.getByRole('button', { name: /^Pay €/ }).click()
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)
  await expect(badge(page)).toHaveAccessibleName('Cart')
  expect(await storedCart(page, account)).toEqual([])
  expect(await storedCart(page, GUEST)).toEqual([{ offerId: stardew.id, quantity: 1 }])
  expect(await storedCart(page, 'kf-cart-v2:user:someone-else')).toEqual([{ offerId: stardew.id, quantity: 2 }])
})

test('while /api/auth/me is loading no cart is shown, so the guest cart never flashes for an account', async ({ page }) => {
  await signUp(page, 'Slow', uniqueEmail('slow'))
  const account = await activeCartKey(page)
  const hollow = await offerOf(page, HOLLOW)
  const stardew = await offerOf(page, STARDEW)
  await put(page, account, [{ offerId: hollow.id, quantity: 1 }])
  await put(page, GUEST, [{ offerId: stardew.id, quantity: 3 }])

  // Record every count the header badge ever shows, from the first paint.
  await page.addInitScript(() => {
    const seen: string[] = ((window as { __badges?: string[] }).__badges = [])
    new MutationObserver(() => {
      for (const b of document.querySelectorAll('.cart-badge')) {
        const t = b.firstChild?.textContent ?? ''
        if (seen[seen.length - 1] !== t) seen.push(t)
      }
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route('**/api/auth/me', async (r) => {
    await held
    await r.continue().catch(() => {}) // a page left meanwhile cancelled its request
  })

  await page.goto('/cart')
  await expect(page.getByText('Loading your cart')).toBeVisible()
  await expect(page.getByText('Your cart is empty')).toHaveCount(0)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(badge(page)).toHaveAccessibleName('Cart')
  release()
  await expect(badge(page)).toHaveAccessibleName('Cart 1 key')
  expect(await page.evaluate(() => (window as { __badges?: string[] }).__badges)).toEqual(['1'])
})

test('a quick add made while the session loads lands in the right cart', async ({ page }) => {
  await signUp(page, 'Quick', uniqueEmail('quick'))
  const account = await activeCartKey(page)
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route('**/api/auth/me', async (r) => {
    await held
    await r.continue().catch(() => {}) // a page left meanwhile cancelled its request
  })
  await page.goto(`/product/${HOLLOW}`)
  const add = page.getByRole('button', { name: 'Add lowest price to cart' })
  await add.click()
  await page.waitForTimeout(300)
  expect(await storedCart(page, GUEST)).toEqual([]) // nothing was written while nobody's cart was known
  release()
  await expect(page.getByRole('dialog', { name: 'Added to cart' })).toBeVisible()
  expect(await storedCart(page, account)).toHaveLength(1)
})

test('other tabs follow cart changes and sign-in or sign-out', async ({ page, context }) => {
  const email = uniqueEmail('tabs')
  await signUp(page, 'Tabs', email)
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('button', { name: 'Sign out' })).toBeVisible()

  await addLowestToCart(page, HOLLOW)
  await expect(badge(other)).toHaveAccessibleName('Cart 1 key') // same account: the change shows

  await signOut(page)
  // The other tab learns of the sign-out and stops showing the account's cart.
  await expect(other.getByRole('link', { name: 'Sign in' }).first()).toBeVisible()
  await expect(badge(other)).toHaveAccessibleName('Cart')

  // A guest add in one tab shows in the other, which is a guest too now.
  await addLowestToCart(page, STARDEW)
  await expect(badge(other)).toHaveAccessibleName('Cart 1 key')

  // Someone else signs in in the first tab: the other tab shows their cart, not the old one.
  await signUp(page, 'Someone Else', uniqueEmail('tabs-b'))
  await expect(other.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(badge(other)).toHaveAccessibleName('Cart 1 key') // the guest's Stardew, merged into the new account
  expect((await storedCart(other)).length).toBe(1)
  await other.close()
})

test('a cart from before per-account carts waits for the visitor to add or remove it', async ({ page }) => {
  await signUp(page, 'Legacy', uniqueEmail('legacy'))
  const hollow = await offerOf(page, HOLLOW)
  await page.evaluate((id) => localStorage.setItem('kf-cart-v1', JSON.stringify([{ offerId: id, quantity: 2 }])), hollow.id)
  await page.reload()
  await expect(badge(page)).toHaveAccessibleName('Cart') // not given to this account
  expect(await page.evaluate(() => localStorage.getItem('kf-cart-v1'))).toBeNull()

  await page.goto('/cart')
  const notice = page.getByRole('region', { name: 'Items from an earlier visit' })
  await expect(notice).toContainText('Hollow Knight')
  await expect(notice).toContainText('2 keys')
  await notice.getByRole('button', { name: 'Add to this cart' }).click()
  await expect(notice).toHaveCount(0)
  await expect(page.getByText('2 keys from 1 seller offer')).toBeVisible()

  // The other choice: removing it leaves the account's cart as it was.
  await page.evaluate((id) => localStorage.setItem('kf-cart-v1', JSON.stringify([{ offerId: id, quantity: 1 }])), hollow.id + 1)
  await page.reload()
  await page.getByRole('region', { name: 'Items from an earlier visit' }).getByRole('button', { name: 'Remove them' }).click()
  await expect(page.getByRole('region', { name: 'Items from an earlier visit' })).toHaveCount(0)
  await expect(page.getByText('2 keys from 1 seller offer')).toBeVisible()
})

test('the earlier-visit notice, the full-cart note and the loading state pass axe', async ({ page }, info) => {
  const axe = async () => {
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
    return page.evaluate(async () => {
      const r = await (window as unknown as { axe: { run: (d: Document, o: object) => Promise<{ violations: { id: string }[] }> } }).axe
        .run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } })
      return r.violations.map((v) => v.id)
    })
  }
  const shot = async (name: string) => {
    if (process.env.SCREENSHOTS) await page.screenshot({ path: `../docs/screenshots/cart-accounts/${name}-${info.project.name}.png`, fullPage: true })
  }
  const email = uniqueEmail('notices')
  await signUp(page, 'Notices', email)
  const account = await activeCartKey(page)
  // A full account cart (ten offers), one guest offer that cannot fit, and a legacy cart.
  const list = await (await page.request.get('/api/products?page_size=12')).json()
  const ids: number[] = []
  for (const item of list.items as { slug: string }[]) {
    const p = await (await page.request.get(`/api/products/${item.slug}`)).json()
    const o = (p.offers as { id: number; in_stock: boolean }[]).find((x) => x.in_stock)
    if (o) ids.push(o.id)
  }
  expect(ids.length).toBeGreaterThanOrEqual(11)
  await put(page, account, ids.slice(0, 10).map((offerId) => ({ offerId, quantity: 1 })))
  await page.goto('/')
  await signOut(page)
  await put(page, GUEST, [{ offerId: ids[10], quantity: 1 }])
  await page.evaluate((id) => localStorage.setItem('kf-cart-v1', JSON.stringify([{ offerId: id, quantity: 1 }])), ids[0])
  await signInAs(page, email, 'a-long-test-password')

  await page.goto('/cart')
  await expect(page.getByRole('region', { name: 'Items from an earlier visit' })).toBeVisible()
  const waiting = page.getByRole('region', { name: 'Items from before you signed in' })
  await expect(waiting).toContainText('1 offer from before you signed in did not fit')
  await expect(waiting).toContainText('Remove an offer below to make room for it.')
  expect(await storedCart(page, GUEST)).toEqual([{ offerId: ids[10], quantity: 1 }])
  await expect(page.getByText('10 keys from 10 seller offers')).toBeVisible()
  expect(await axe()).toEqual([])
  await shot('cart-notices')

  // Making room lets the waiting offer in; the guest cart is then empty.
  await page.getByRole('button', { name: /^Remove .+ from cart$/ }).first().click()
  await waiting.getByRole('button', { name: 'Add them to this cart' }).click()
  await expect(waiting).toHaveCount(0)
  await expect(page.getByText('10 keys from 10 seller offers')).toBeVisible()
  expect(await storedCart(page, GUEST)).toEqual([])

  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route('**/api/auth/me', async (r) => {
    await held
    await r.continue().catch(() => {})
  })
  await page.reload()
  await expect(page.getByText('Loading your cart')).toBeVisible()
  expect(await axe()).toEqual([])
  await shot('cart-loading')
  release()
})
