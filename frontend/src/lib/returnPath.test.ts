import { expect, it } from 'vitest'
import { safeReturnPath } from './returnPath'

it('keeps paths on this site', () => {
  expect(safeReturnPath('/checkout')).toBe('/checkout')
  expect(safeReturnPath('/store?q=elden&platform=steam')).toBe('/store?q=elden&platform=steam')
  expect(safeReturnPath('/orders/0b1c')).toBe('/orders/0b1c')
})

it('refuses anything that could leave the site, and falls back to the homepage', () => {
  for (const bad of [null, '', 'checkout', '//evil.example', '/\\evil.example', 'https://evil.example/', '/%2F%2Fevil.example',
    'javascript:alert(1)', '/signin?next=/checkout', '/signup']) {
    expect(safeReturnPath(bad), String(bad)).toBe('/')
  }
})
