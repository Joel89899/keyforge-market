import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigate } from 'react-router'
import { SHORTCUTS } from '../lib/shortcuts'
import { useSaved } from '../lib/saved'
import { useAuth } from '../lib/useAuth'
import { AddFlowProvider } from './AddFlow'
import { CartNav } from './CartNav'
import { CheckoutSteps } from './CheckoutSteps'
import { Logo } from './Logo'
import { HeartIcon } from './ProductCard'
import { SearchBox } from './SearchBox'
import { ShortcutIcon } from './ShortcutIcon'

export function Layout() {
  const { pathname } = useLocation()
  // The cart and payment steps get the compact purchase-flow header instead of the storefront's.
  const flow = pathname === '/cart' ? 'cart' : pathname === '/checkout' ? 'payment' : null
  return (
    <AddFlowProvider>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {flow ? <FlowHeader stage={flow} /> : <StoreHeader />}
      <aside className="demo-notice" aria-label="About this store">
        <p className="wrap">
          <strong>Demo store.</strong> Prices, sellers, stock and keys are made up. Checkout uses test cards
          and never takes real money.
        </p>
      </aside>
      <main id="main" tabIndex={-1} className={flow ? 'main-flow' : undefined}>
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
    </AddFlowProvider>
  )
}

/** Two rows: brand, search and the account, saved and cart controls; then the category links. */
function StoreHeader() {
  const { state, signOut } = useAuth()
  const navigate = useNavigate()
  const saved = useSaved().length
  const { pathname, search } = useLocation()
  const here = pathname + search
  return (
    <header className="site-header">
      <div className="wrap header-row">
        <Link to="/" className="brand" aria-label="Keyforge Market home">
          <Logo />
        </Link>
        <SearchBox />
        <nav aria-label="Account" className="header-controls">
          <NavLink to="/saved" className="header-control">
            <HeartIcon filled={false} />
            <span className="nav-label">Saved</span>
            {saved > 0 && (
              <span className="count-chip">
                {saved}
                <span className="visually-hidden">{saved === 1 ? ' game' : ' games'}</span>
              </span>
            )}
          </NavLink>
          {state.status === 'user' ? (
            <>
              <NavLink to="/orders" className="header-control">
                <UserIcon />
                <span className="nav-label">Orders</span>
              </NavLink>
              <button type="button" className="header-control nav-button" onClick={() => {
                // Leave first: ending the session while still on a signed-in page would make
                // that page send the visitor to sign in again.
                navigate('/')
                void signOut()
              }}>
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
                  <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="nav-label">Sign out</span>
              </button>
            </>
          ) : (
            <NavLink to="/signin" className="header-control">
              <UserIcon />
              <span className="nav-label">Sign in</span>
            </NavLink>
          )}
          <CartNav />
        </nav>
      </div>
      <nav aria-label="Categories" className="category-bar">
        <ul className="wrap category-list">
          {SHORTCUTS.map((s) => (
            <li key={s.label}>
              <Link to={s.to} className="category-link" aria-current={here === s.to ? 'page' : undefined}>
                <ShortcutIcon name={s.icon} size={18} />
                {s.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  )
}

/** Cart and checkout: the logo, the journey's progress, and a way back to the store. */
function FlowHeader({ stage }: { stage: 'cart' | 'payment' }) {
  return (
    <header className="site-header flow-header">
      <div className="wrap flow-row">
        <Link to="/" className="brand" aria-label="Keyforge Market home">
          <Logo />
        </Link>
        <CheckoutSteps stage={stage} variant="header" />
        <Link to="/store" className="flow-back">Continue shopping</Link>
      </div>
    </header>
  )
}

function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <circle cx="12" cy="8.5" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
