import type { CSSProperties } from 'react'
import { checkoutSteps, type CheckoutStage, type StepState } from '../lib/checkoutSteps'

const SPOKEN: Record<Exclude<StepState, 'declined'>, string> = {
  complete: 'done',
  current: 'current step',
  upcoming: 'not yet',
}

/** Cart, Payment, Keys delivered. The line fills from the previous step to this one. */
export function CheckoutSteps({ stage, variant = 'page' }: { stage: CheckoutStage; variant?: 'page' | 'header' }) {
  const { steps, fill } = checkoutSteps(stage)
  const style = { '--fill-from': fill.from, '--fill-to': fill.to } as CSSProperties
  return (
    <nav className={`steps steps-${variant}`} aria-label="Checkout progress" style={style}>
      <ol>
        {steps.map((s) => (
          <li key={s.label} className={`step step-${s.state}`} aria-current={s.state === 'current' ? 'step' : undefined}>
            <span className="step-dot" aria-hidden="true">
              {s.state === 'complete' && <svg viewBox="0 0 16 16" width="12" height="12" focusable="false"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              {s.state === 'declined' && <svg viewBox="0 0 16 16" width="12" height="12" focusable="false"><path d="M4.5 4.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>}
            </span>
            <span className="step-label">
              {s.label}
              {s.state === 'declined' ? <span className="step-note"> declined</span> : <span className="visually-hidden">, {SPOKEN[s.state as Exclude<StepState, 'declined'>]}</span>}
            </span>
          </li>
        ))}
      </ol>
    </nav>
  )
}
