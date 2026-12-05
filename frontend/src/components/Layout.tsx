import { useState } from 'react'
import { Link, NavLink, Outlet, ScrollRestoration, useNavigate } from 'react-router'
import { useAuth } from '../lib/useAuth'
import { cartCount, useCart } from '../lib/cart'
import { Logo } from './Logo'
import { SearchBox } from './SearchBox'

export function Layout() {
  const count = cartCount(useCart())
  // Count every rise in the cart count (not the first render, not removals). The badge is keyed
  // by it, so each add remounts it and its pop replays; the number shows the new count at once.
  const [shownCount, setShownCount] = useState(count)
  const [rises, setRises] = useState(0)
  if (count !== shownCount) {
    setShownCount(count)
    if (count > shownCount) setRises(rises + 1)
  }
  const { state, signOut } = useAuth()
  const navigate = useNavigate()
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="wrap header-row">
          <Link to="/" className="brand" aria-label="Keyforge Market home">
            <Logo />
          </Link>
          <SearchBox />
          <nav aria-label="Main" className="main-nav">
            <NavLink to="/store">Store</NavLink>
            {/* The accessible name is built from the visible text ("Cart 6 keys"), so voice
                control users can say what they see. */}
            <NavLink to="/cart">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
                <path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <circle cx="9.5" cy="19" r="1.6" fill="currentColor" />
                <circle cx="17" cy="19" r="1.6" fill="currentColor" />
              </svg>
              <span className="nav-label">Cart</span>
              {count > 0 && (
                <span key={rises} className={rises > 0 ? 'cart-badge cart-badge-pop' : 'cart-badge'}>
                  {count}
                  <span className="visually-hidden">{count === 1 ? ' key' : ' keys'}</span>
                </span>
              )}
            </NavLink>
            {state.status === 'user' && <NavLink to="/orders">Orders</NavLink>}
            {state.status === 'user' && (
              <button type="button" className="nav-button" onClick={() => {
                // Leave first: ending the session while still on a signed-in page would make
                // that page send the visitor to sign in again.
                navigate('/')
                void signOut()
              }}>
                Sign out
              </button>
            )}
            {state.status === 'guest' && <NavLink to="/signin">Sign in</NavLink>}
          </nav>
        </div>
      </header>
      <aside className="demo-notice" aria-label="About this store">
        <p className="wrap">
          <strong>Demo store.</strong> Prices, sellers, stock and keys are made up. Checkout uses test cards
          and never takes real money.
        </p>
      </aside>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="wrap">
          <p>
            Keyforge Market is a demo built for a software engineering take-home assignment. It is not
            affiliated with Eneba or any game publisher. Game titles belong to their owners.
          </p>
        </div>
      </footer>
      <ScrollRestoration />
    </>
  )
}
