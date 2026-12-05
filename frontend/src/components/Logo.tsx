// Original wordmark: a simple key drawn from a ring and a toothed bar. Not derived from any brand.
export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true" focusable="false">
        <circle cx="9" cy="12" r="6.5" fill="none" stroke="currentColor" strokeWidth="3.5" />
        <path d="M15.5 12H37M31 12v6M25.5 12v4" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="square" />
      </svg>
      <span className="logo-text">
        <span className="logo-strong">Keyforge</span> Market
      </span>
    </span>
  )
}
