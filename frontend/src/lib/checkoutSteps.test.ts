import { describe, expect, it } from 'vitest'
import { checkoutSteps } from './checkoutSteps'

const states = (stage: Parameters<typeof checkoutSteps>[0]) => checkoutSteps(stage).steps.map((s) => `${s.label}:${s.state}`)

describe('checkoutSteps', () => {
  it('marks Cart as the current step in the cart', () => {
    expect(states('cart')).toEqual(['Cart:current', 'Payment:upcoming', 'Keys delivered:upcoming'])
  })

  it('marks Payment as current at checkout, with Cart done', () => {
    expect(states('payment')).toEqual(['Cart:complete', 'Payment:current', 'Keys delivered:upcoming'])
  })

  it('completes every step only for a paid order', () => {
    expect(states('paid')).toEqual(['Cart:complete', 'Payment:complete', 'Keys delivered:complete'])
  })

  it('never shows a declined order as delivered or paid', () => {
    expect(states('declined')).toEqual(['Cart:complete', 'Payment:declined', 'Keys delivered:upcoming'])
  })

  it('reports how far the line is filled, from the previous step', () => {
    expect(checkoutSteps('cart').fill).toEqual({ from: 0, to: 0 })
    expect(checkoutSteps('payment').fill).toEqual({ from: 0, to: 0.5 })
    expect(checkoutSteps('paid').fill).toEqual({ from: 0.5, to: 1 })
    expect(checkoutSteps('declined').fill).toEqual({ from: 0.5, to: 0.5 })
  })
})
