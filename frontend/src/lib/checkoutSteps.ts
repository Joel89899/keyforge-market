// The buying journey as three steps. Only a paid order completes "Keys delivered"; a declined
// payment is its own state, so a declined order can never look finished.

export type CheckoutStage = 'cart' | 'payment' | 'paid' | 'declined'
export type StepState = 'complete' | 'current' | 'declined' | 'upcoming'
export type Step = { label: string; state: StepState }

const LABELS = ['Cart', 'Payment', 'Keys delivered'] as const

const STATES: Record<CheckoutStage, StepState[]> = {
  cart: ['current', 'upcoming', 'upcoming'],
  payment: ['complete', 'current', 'upcoming'],
  paid: ['complete', 'complete', 'complete'],
  declined: ['complete', 'declined', 'upcoming'],
}

// How much of the line between the first and last step is filled (0 to 1), and how much was
// filled at the step before, so the line grows from where the buyer came from.
const FILL: Record<CheckoutStage, { from: number; to: number }> = {
  cart: { from: 0, to: 0 },
  payment: { from: 0, to: 0.5 },
  paid: { from: 0.5, to: 1 },
  declined: { from: 0.5, to: 0.5 },
}

export function checkoutSteps(stage: CheckoutStage): { steps: Step[]; fill: { from: number; to: number } } {
  return { steps: LABELS.map((label, i) => ({ label, state: STATES[stage][i] })), fill: FILL[stage] }
}
