import { expect, it } from 'vitest'
import { formatEUR } from './money'

it('formats euro cents without rounding errors', () => {
  expect(formatEUR(4379)).toBe('€43.79')
  expect(formatEUR(619)).toBe('€6.19')
  expect(formatEUR(100000)).toBe('€1,000.00')
})
