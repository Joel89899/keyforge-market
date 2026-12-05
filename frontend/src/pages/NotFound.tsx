import { Link } from 'react-router'
import { useDocumentTitle } from '../lib/useApi'

export function NotFound({ what = 'page' }: { what?: 'page' | 'game' | 'order' }) {
  useDocumentTitle('Not found')
  return (
    <div className="wrap empty">
      <h1>{what === 'order' ? 'Order not found' : `This ${what} does not exist`}</h1>
      {what === 'order' ? (
        <>
          <p>There is no order at this link in your account. Check that you are signed in with the account that placed it.</p>
          <p><Link to="/orders" className="button button-primary">See your orders</Link></p>
        </>
      ) : (
        <>
          <p>The link may be old or mistyped. Search above, or browse the store.</p>
          <p><Link to="/store" className="button button-primary">Browse all games</Link></p>
        </>
      )}
    </div>
  )
}
