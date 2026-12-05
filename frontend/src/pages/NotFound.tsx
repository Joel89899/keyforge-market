import { Link } from 'react-router'
import { useDocumentTitle } from '../lib/useApi'

export function NotFound({ what = 'page' }: { what?: 'page' | 'game' }) {
  useDocumentTitle('Not found')
  return (
    <div className="wrap empty">
      <h1>This {what} does not exist</h1>
      <p>The link may be old or mistyped. Search above, or browse the store.</p>
      <p><Link to="/store" className="button button-primary">Browse all games</Link></p>
    </div>
  )
}
