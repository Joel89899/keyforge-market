import { expect, type Page } from '@playwright/test'
import { DEMO, addLowestToCart, uniqueEmail, test } from './helpers'

/** Presses Tab until the focused element matches, failing after `max` presses. */
async function tabTo(page: Page, matches: (el: { role: string; name: string }) => boolean, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null
      if (!a) return { role: '', name: '' }
      const label = a.id ? document.querySelector(`label[for="${a.id}"]`)?.textContent : null
      return { role: a.tagName.toLowerCase(), name: (a.getAttribute('aria-label') ?? label ?? a.closest('label')?.textContent ?? a.textContent ?? '').trim() }
    })
    if (matches(el)) return
  }
  throw new Error('focus never reached the target')
}

test('the whole checkout works with the keyboard alone, and focus lands on each message', async ({ page }) => {
  await addLowestToCart(page, 'hollow-knight-steam-global')
  await page.goto('/cart')
  await tabTo(page, (e) => e.role === 'a' && e.name === 'Check out')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/signin\?next=%2Fcheckout$/)

  await tabTo(page, (e) => e.role === 'input' && e.name === 'Email')
  await page.keyboard.type(DEMO.email)
  await page.keyboard.press('Tab')
  await page.keyboard.type(DEMO.password)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Check out' })).toBeVisible()

  await tabTo(page, (e) => e.role === 'input' && e.name === 'Card number')
  await page.keyboard.type('4000 0000 0000 0002')
  await page.keyboard.press('Tab') // expiry month
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab') // expiry year
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await page.keyboard.type('123')
  await page.keyboard.press('Enter')
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('declined')
  await expect(alert).toBeFocused()

  await tabTo(page, (e) => e.role === 'input' && e.name === 'Card number')
  await page.keyboard.type('4242424242424242')
  await tabTo(page, (e) => e.role === 'input' && e.name === 'Security code')
  await page.keyboard.type('123')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  await tabTo(page, (e) => e.role === 'button' && e.name.startsWith('Reveal key'))
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('key-code')).toBeVisible()
  // Focus stays on something useful (the copy button), not the page top.
  await expect(page.getByRole('button', { name: /^Copy/ })).toBeFocused()
})

test('a sign-in with the wrong password says so and keeps the email', async ({ page }) => {
  await page.goto('/signin')
  await page.getByLabel('Email').fill(DEMO.email)
  await page.getByLabel('Password', { exact: true }).fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.')
  await expect(page.getByRole('alert')).toBeFocused()
  await expect(page.getByLabel('Email')).toHaveValue(DEMO.email)
})

test('sign-up explains a taken email and a short password next to the fields', async ({ page }) => {
  await page.goto('/signup')
  await page.getByLabel('Name').fill('Taken Tester')
  await page.getByLabel('Email').fill(DEMO.email)
  await page.getByLabel('Password').fill('short')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByLabel('Password')).toHaveAccessibleDescription(/at least 10 characters/)
  await expect(page.getByLabel('Password')).toBeFocused()

  await page.getByLabel('Password').fill('a-long-test-password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByLabel('Email')).toHaveAccessibleDescription(/already exists/)
  await expect(page.getByLabel('Email')).toBeFocused()
  // A fresh email then works.
  await page.getByLabel('Email').fill(uniqueEmail('fresh'))
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
})
