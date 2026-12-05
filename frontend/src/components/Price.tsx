import type { ProductSummary } from '../lib/api'
import { formatEUR } from '../lib/money'

type Props = { product: Pick<ProductSummary, 'from_price_cents' | 'list_price_cents' | 'discount_percent'>; size?: 'card' | 'large' }

export function Price({ product, size = 'card' }: Props) {
  if (product.from_price_cents === null) {
    return <p className={`price price-${size} price-sold-out`}>Sold out</p>
  }
  const off = product.discount_percent ?? 0
  return (
    <div className={`price price-${size}`}>
      <p className="price-line">
        From
        {off > 0 && (
          <>
            {' '}
            <s className="price-list">
              <span className="visually-hidden">list price </span>
              {formatEUR(product.list_price_cents)}
            </s>{' '}
            <span className="price-off">
              <span className="visually-hidden">save </span>−{off}%
            </span>
          </>
        )}
      </p>
      <p className="price-now">{formatEUR(product.from_price_cents)}</p>
    </div>
  )
}
