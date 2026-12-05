import '@fontsource-variable/figtree/wght.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { Layout } from './components/Layout'
import { RequireUser } from './components/RequireUser'
import { AuthProvider } from './lib/auth'
import { Cart } from './pages/Cart'
import { Checkout } from './pages/Checkout'
import { Home } from './pages/Home'
import { NotFound } from './pages/NotFound'
import { OrderDetail } from './pages/OrderDetail'
import { Orders } from './pages/Orders'
import { Product } from './pages/Product'
import { Saved } from './pages/Saved'
import { SignIn } from './pages/SignIn'
import { SignUp } from './pages/SignUp'
import { Store } from './pages/Store'
import './styles/app.css'

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'store', element: <Store /> },
      { path: 'product/:slug', element: <Product /> },
      { path: 'cart', element: <Cart /> },
      { path: 'saved', element: <Saved /> },
      { path: 'signin', element: <SignIn /> },
      { path: 'signup', element: <SignUp /> },
      { path: 'checkout', element: <RequireUser><Checkout /></RequireUser> },
      { path: 'orders', element: <RequireUser><Orders /></RequireUser> },
      { path: 'orders/:id', element: <RequireUser><OrderDetail /></RequireUser> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </StrictMode>,
)
