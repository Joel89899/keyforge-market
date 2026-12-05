import { useEffect, useRef } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { CheckoutSteps } from '../components/CheckoutSteps'
import { KeyReveal } from '../components/KeyReveal'
import type { Order } from '../lib/api'
import { formatEUR } from '../lib/money'
import { formatDate, orderNumber } from '../lib/orders'
import { useApi, useDocumentTitle } from '../lib/useApi'
import { LoadError } from './Home'
import { NotFound } from './NotFound'

export function OrderDetail() {
  const { id = '' } = useParams()
  const res = useApi<{ order: Order }>(`/api/orders/${encodeURIComponent(id)}`)
  useDocumentTitle(`Order ${orderNumber(id)}`)
  const justPaid = (useLocation().state as { justPaid?: boolean } | null)?.justPaid === true
  // Arriving from checkout, focus the heading so screen readers start at the confirmation.
  const heading = useRef<HTMLHeadingElement>(null)
  const loaded = res.status === 'ok'
  useEffect(() => {
    if (loaded && justPaid) heading.current?.focus()
  }, [loaded, justPaid])

  if (res.status === 'loading') return <div className="wrap"><p className="filters-loading">Loading your order</p></div>
  if (res.status === 'error') return res.error.status === 404 ? <NotFound what="order" /> : <LoadError message="This order could not load." onRetry={res.retry} />
  const o = res.data.order
  const paid = o.status === 'paid'

  return (
    <div className="wrap order">
      <p className="breadcrumb-back"><Link to="/orders">All orders</Link></p>
      <h1 className="store-title" ref={heading} tabIndex={-1}>Order {orderNumber(o.id)}</h1>
      {/* Delivery shows as done only for a paid order; a declined one stops at Payment. */}
      <CheckoutSteps stage={paid ? 'paid' : 'declined'} />
      {justPaid && paid && <p className="order-confirmed">Payment received. Your keys are ready below.</p>}
      <div className="order-head">
        <p className={paid ? 'order-status order-paid' : 'order-status order-failed'}>{paid ? 'Paid' : 'Payment declined'}</p>
        <p className="offer-meta">Placed {formatDate(o.created_at)}. Total {formatEUR(o.total_cents)}.</p>
      </div>
      {!paid && <p className="order-failed-note">The card was declined, so nothing was charged and no keys were issued. <Link to="/cart">Go to your cart</Link></p>}
      <ul className="order-items">
        {o.items.map((it) => (
          <li key={it.id} className="order-item panel">
            <div>
              <h2 className="order-item-title"><Link to={`/product/${it.product_slug}`}>{it.product_title}</Link></h2>
              <p className="offer-meta">{it.platform_name}, {it.region_name}. {it.quantity === 1 ? '1 key' : `${it.quantity} keys`} from {it.seller_name}, {formatEUR(it.unit_price_cents)} each</p>
            </div>
            {paid && it.keys.length > 0 && (
              <div className="key-list">
                {it.keys.map((k, i) => (
                  <KeyReveal key={k.id} orderId={o.id} keyRef={k}
                    label={it.keys.length === 1 ? `${it.product_title} key` : `${it.product_title} key ${i + 1} of ${it.keys.length}`} />
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
