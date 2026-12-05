type Priced = { id: number; price_cents: number; in_stock: boolean }

/** Ids of every in-stock offer at the lowest price: all of them when several sellers tie. */
export function lowestPriced(offers: Priced[]): Set<number> {
  const inStock = offers.filter((o) => o.in_stock)
  if (inStock.length === 0) return new Set()
  const min = Math.min(...inStock.map((o) => o.price_cents))
  return new Set(inStock.filter((o) => o.price_cents === min).map((o) => o.id))
}

type Choosable = Priced & { stock: number; seller: { rating: number } }

/**
 * The offer a quick add buys: the cheapest one with keys left, ties going to the better-rated
 * seller (the order the product page lists them in). Always run on fresh product-detail data,
 * never on a list summary.
 */
export function cheapestAvailable<T extends Choosable>(offers: T[]): T | undefined {
  return offers
    .filter((o) => o.in_stock && o.stock > 0)
    .sort((a, b) => a.price_cents - b.price_cents || b.seller.rating - a.seller.rating)[0]
}
