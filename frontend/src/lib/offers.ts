type Priced = { id: number; price_cents: number; in_stock: boolean }

/** Ids of every in-stock offer at the lowest price: all of them when several sellers tie. */
export function lowestPriced(offers: Priced[]): Set<number> {
  const inStock = offers.filter((o) => o.in_stock)
  if (inStock.length === 0) return new Set()
  const min = Math.min(...inStock.map((o) => o.price_cents))
  return new Set(inStock.filter((o) => o.price_cents === min).map((o) => o.id))
}
