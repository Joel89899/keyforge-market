import type { CSSProperties } from 'react'
import type { ProductSummary } from '../lib/api'
import { artworkFor } from '../lib/artwork'

type Props = { product: Pick<ProductSummary, 'slug' | 'title' | 'platform' | 'cover'>; size?: 'card' | 'large'; eager?: boolean }

// The game's key art (bundled locally) with the platform label set in HTML. A game without art
// gets the generated cover: its two seeded hues on a diagonal with the title in heavy type.
// Decorative either way: the title is always also in text next to it.
export function Cover({ product, size = 'card', eager = false }: Props) {
  const style = { '--hue-a': product.cover.hue_a, '--hue-b': product.cover.hue_b } as CSSProperties
  const art = artworkFor(product.slug)
  return (
    <div className={`cover cover-${size}${art ? ' cover-art' : ''}`} style={style} aria-hidden="true">
      {art && (
        <img className="cover-image" src={size === 'large' ? art.coverLarge : art.cover} alt="" width={size === 'large' ? 465 : 300}
          height={size === 'large' ? 620 : 400} loading={eager ? 'eager' : 'lazy'} decoding="async" />
      )}
      <span className="cover-platform">{product.platform.name}</span>
      {!art && <span className="cover-title">{product.title}</span>}
    </div>
  )
}

/** A small square of the game's art (or its hues) for cart lines. */
export function CoverThumb({ slug, hueA, hueB, className }: { slug: string; hueA: number; hueB: number; className: string }) {
  const art = artworkFor(slug)
  const style = { '--hue-a': hueA, '--hue-b': hueB } as CSSProperties
  return (
    <div className={`${className} cover${art ? ' cover-art' : ''}`} style={style} aria-hidden="true">
      {art && <img className="cover-image" src={art.cover} alt="" width={300} height={400} loading="lazy" decoding="async" />}
    </div>
  )
}
