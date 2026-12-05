import { Link, useParams } from 'react-router'
import { Cover } from '../components/Cover'
import { Price } from '../components/Price'
import type { ProductDetail } from '../lib/api'
import { formatEUR } from '../lib/money'
import { useApi, useDocumentTitle } from '../lib/useApi'
import { LoadError } from './Home'
import { NotFound } from './NotFound'

// Basic product page so homepage and search links lead somewhere real.
// Stage 6 turns the offer list into the full comparison with add to cart.
export function Product() {
  const { slug = '' } = useParams()
  const res = useApi<ProductDetail>(`/api/products/${encodeURIComponent(slug)}`)
  useDocumentTitle(res.data ? `${res.data.title} (${res.data.platform.name}, ${res.data.region.name})` : '')

  if (res.status === 'loading') return <div className="wrap product"><div className="cover cover-large skeleton" aria-hidden="true" /></div>
  if (res.status === 'error') return res.error.status === 404 ? <NotFound what="game" /> : <LoadError message="This game could not load." onRetry={res.retry} />
  const p = res.data
  return (
    <div className="wrap product">
      <nav aria-label="Breadcrumb" className="breadcrumb">
        <ol>
          <li><Link to="/store">Store</Link></li>
          <li><Link to={`/store?platform=${p.platform.slug}`}>{p.platform.name}</Link></li>
          <li aria-current="page">{p.title}</li>
        </ol>
      </nav>
      <div className="product-top">
        <Cover product={p} size="large" />
        <div className="product-info">
          <h1 className="product-title">{p.title}</h1>
          <p className="featured-meta">{p.platform.name} key, <span className="region">{p.region.name}</span></p>
          <dl className="facts">
            <div><dt>Developer</dt><dd>{p.developer}</dd></div>
            <div><dt>Released</dt><dd>{new Date(p.release_date + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</dd></div>
          </dl>
          <Price product={p} size="large" />
          <p className="product-description">{p.description}</p>
        </div>
      </div>
      <section aria-labelledby="offers-title" className="offers">
        <h2 id="offers-title">Offers from sellers</h2>
        <table className="offers-table">
          <thead><tr><th scope="col">Seller</th><th scope="col">Rating</th><th scope="col">Stock</th><th scope="col" className="num">Price</th></tr></thead>
          <tbody>
            {p.offers.map((o) => (
              <tr key={o.id} className={o.in_stock ? '' : 'sold-out'}>
                <th scope="row">{o.seller.name}{o.seller.verified && <span className="verified"> (verified)</span>}</th>
                <td>{o.seller.rating.toFixed(1)} of 5</td>
                <td>{o.in_stock ? `${o.stock} left` : 'Sold out'}</td>
                <td className="num">{formatEUR(o.price_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {p.editions.length > 0 && (
        <section aria-labelledby="editions-title" className="editions">
          <h2 id="editions-title">Other editions</h2>
          <ul>
            {p.editions.map((e) => (
              <li key={e.slug}><Link to={`/product/${e.slug}`}>{e.title}, {e.platform.name}, {e.region.name}</Link>{e.from_price_cents !== null ? ` from ${formatEUR(e.from_price_cents)}` : ', sold out'}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
