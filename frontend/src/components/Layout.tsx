import { Link, NavLink, Outlet, ScrollRestoration, useNavigate } from 'react-router'
import { useAuth } from '../lib/useAuth'
import { CartNav } from './CartNav'
import { Logo } from './Logo'
import { SearchBox } from './SearchBox'

export function Layout() {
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
            <CartNav />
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
