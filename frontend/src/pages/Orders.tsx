import { Link } from 'react-router'
import type { Order } from '../lib/api'
import { formatEUR } from '../lib/money'
import { formatDate, orderNumber } from '../lib/orders'
import { useApi, useDocumentTitle } from '../lib/useApi'
import { LoadError } from './Home'

export function Orders() {
  useDocumentTitle('Your orders')
  const res = useApi<{ orders: Order[] }>('/api/orders')

  return (
    <div className="wrap orders">
      <h1 className="store-title">Your orders</h1>
      {res.status === 'loading' && <p className="filters-loading">Loading your orders</p>}
      {res.status === 'error' && <LoadError message="Your orders could not load." onRetry={res.retry} />}
      {res.status === 'ok' && res.data.orders.length === 0 && (
        <div className="empty">
          <h2>No orders yet</h2>
          <p>Keys you buy appear here, ready to reveal.</p>
          <p className="empty-actions"><Link to="/store" className="button button-primary">Browse all games</Link></p>
        </div>
      )}
      {res.status === 'ok' && res.data.orders.length > 0 && (
        <>
          <ul className="order-list" aria-label="Orders">
            {res.data.orders.map((o) => {
              const keys = o.items.reduce((n, it) => n + it.quantity, 0)
              return (
                <li key={o.id} className="order-row panel">
                  <div className="order-row-main">
                    <h2 className="order-item-title"><Link to={`/orders/${o.id}`}>Order {orderNumber(o.id)}</Link></h2>
                    <p className="offer-meta">{formatDate(o.created_at)}</p>
                    <p className="order-row-items">{o.items.map((it) => it.product_title).join(', ')}</p>
                  </div>
                  <div className="order-row-side">
                    <p className={o.status === 'paid' ? 'order-status order-paid' : 'order-status order-failed'}>
                      {o.status === 'paid' ? 'Paid' : 'Payment declined'}
                    </p>
                    <p className="order-row-total">{formatEUR(o.total_cents)}</p>
                    <p className="offer-meta">{o.status === 'paid' ? (keys === 1 ? '1 key' : `${keys} keys`) : 'No keys issued'}</p>
                  </div>
                </li>
              )
            })}
          </ul>
          {res.data.orders.length >= 50 && <p className="offer-meta">Showing your 50 most recent orders.</p>}
        </>
      )}
    </div>
  )
}
