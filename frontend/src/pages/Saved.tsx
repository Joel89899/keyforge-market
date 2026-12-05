import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ProductCard, ProductGridSkeleton } from '../components/ProductCard'
import { ApiError, getJSON, type ProductDetail } from '../lib/api'
import { currentSaved, useSaved, writeSaved } from '../lib/saved'
import { useDocumentTitle } from '../lib/useApi'

type Loaded = { key: string; products: ProductDetail[]; missing: string[]; failed: boolean }

// Saved games live only in this browser (slugs). Each is loaded from the product API, so what is
// shown (price, stock) is current; a game that no longer exists is dropped from the list.
export function Saved() {
  useDocumentTitle('Saved games')
  const slugs = useSaved()
  const key = slugs.join(',')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!key) return
    const ctrl = new AbortController()
    Promise.allSettled(key.split(',').map((s) => getJSON<ProductDetail>(`/api/products/${encodeURIComponent(s)}`, ctrl.signal))).then((rs) => {
      if (ctrl.signal.aborted) return
      const products: ProductDetail[] = []
      const missing: string[] = []
      let failed = false
      rs.forEach((r, i) => {
        if (r.status === 'fulfilled') products.push(r.value)
        else if (r.reason instanceof ApiError && r.reason.status === 404) missing.push(key.split(',')[i])
        else failed = true
      })
      setLoaded({ key, products, missing, failed })
    })
    return () => ctrl.abort()
  }, [key, attempt])

  // Forget games the catalog no longer has.
  useEffect(() => {
    if (loaded?.missing.length) writeSaved(currentSaved().filter((s) => !loaded.missing.includes(s)))
  }, [loaded])

  const current = loaded?.key === key ? loaded : null
  return (
    <div className="wrap saved">
      <h1 className="store-title">Saved games</h1>
      {slugs.length === 0 ? (
        <div className="empty">
          <h2>Nothing saved yet</h2>
          <p>Select the heart on any game to keep it here. Saved games stay in this browser.</p>
          <p className="empty-actions"><Link to="/store" className="button button-primary">Browse all games</Link></p>
        </div>
      ) : !current ? (
        <ProductGridSkeleton count={Math.min(slugs.length, 6)} />
      ) : (
        <>
          <p className="cart-count">{slugs.length === 1 ? '1 game' : `${slugs.length} games`}, kept in this browser</p>
          {current.failed && (
            <div className="load-error" role="alert">
              <p>Some saved games could not load.</p>
              <button type="button" className="button button-secondary" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            </div>
          )}
          <ul className="product-grid">
            {current.products.map((p) => <li key={p.slug}><ProductCard product={p} headingLevel={2} /></li>)}
          </ul>
        </>
      )}
    </div>
  )
}
