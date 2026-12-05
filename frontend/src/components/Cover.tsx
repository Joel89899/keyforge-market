import type { CSSProperties } from 'react'
import type { ProductSummary } from '../lib/api'

type Props = { product: Pick<ProductSummary, 'title' | 'platform' | 'cover'>; size?: 'card' | 'large' }

// Generated box art: the product's two seeded hues meet on a hard diagonal, with the title set
// in heavy type. No artwork is copied or downloaded. Decorative: the title is always also in text.
export function Cover({ product, size = 'card' }: Props) {
  const style = { '--hue-a': product.cover.hue_a, '--hue-b': product.cover.hue_b } as CSSProperties
  return (
    <div className={`cover cover-${size}`} style={style} aria-hidden="true">
      <span className="cover-platform">{product.platform.name}</span>
      <span className="cover-title">{product.title}</span>
    </div>
  )
}
