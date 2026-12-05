import { Link } from 'react-router'
import type { ProductSummary } from '../lib/api'
import { Cover } from './Cover'
import { Price } from './Price'

export function ProductCard({ product, headingLevel = 3 }: { product: ProductSummary; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3'
  return (
    <article className={product.in_stock ? 'card' : 'card card-sold-out'}>
      <Cover product={product} />
      <div className="card-body">
        <H className="card-title">
          {/* The link's ::after covers the whole card, so the card is one click target and one tab stop. */}
          <Link className="card-link" to={`/product/${product.slug}`}>
            {product.title}
          </Link>
        </H>
        <p className="card-meta">
          {product.platform.name} key, <span className="region">{product.region.name}</span>
        </p>
        <Price product={product} />
      </div>
    </article>
  )
}

export function ProductGridSkeleton({ count }: { count: number }) {
  return (
    <ul className="product-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <li key={i}>
          <div className="card card-skeleton">
            <div className="cover cover-card" />
            <div className="card-body">
              <span className="skeleton-line" />
              <span className="skeleton-line short" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
