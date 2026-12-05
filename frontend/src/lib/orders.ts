/** The short order number shown to people: the first 8 characters of the id, upper case. */
export function orderNumber(id: string) {
  return id.slice(0, 8).toUpperCase()
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
