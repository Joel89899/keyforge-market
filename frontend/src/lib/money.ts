const eur = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })

/** Formats integer euro cents, e.g. 4379 -> "€43.79". */
export function formatEUR(cents: number): string {
  return eur.format(cents / 100)
}
