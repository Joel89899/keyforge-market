import { useSyncExternalStore } from 'react'

// The cart lives only in this browser (approved design): offer ids and quantities in
// localStorage. Prices, titles and stock always come from the server (/api/cart/quote), so a
// stored cart can never change what is charged. Limits mirror the checkout API's own checks.
//
// Each owner has its own cart (decision 40): one for the signed-out visitor ("guest") and one per
// account ("user:<account id>"). Which cart is shown follows /api/auth/me; until it answers no cart
// is shown or written, so a page never flashes another owner's cart.

export type CartLine = { offerId: number; quantity: number }
export type AddOutcome = 'added' | 'increased' | 'quantity_limit' | 'stock_limit' | 'line_limit'
export type CartOwner = 'guest' | `user:${string}`

export const MAX_LINES = 10
export const MAX_QUANTITY = 5

const KEY_PREFIX = 'kf-cart-v2:'
/** The cart from before carts were kept per account: it belonged to everyone using the browser. */
export const LEGACY_KEY = 'kf-cart-v1'
/** Where a legacy cart waits until a visitor adds it to their cart or removes it. */
export const UNCLAIMED_KEY = 'kf-cart-v2:unclaimed'

export const cartKey = (owner: CartOwner) => KEY_PREFIX + owner
export const userOwner = (accountId: string): CartOwner => `user:${encodeURIComponent(accountId)}`

export function addToCart(lines: CartLine[], offerId: number, stock: number): { outcome: AddOutcome; lines: CartLine[] } {
  const current = lines.find((l) => l.offerId === offerId)
  const have = current?.quantity ?? 0
  if (have >= MAX_QUANTITY) return { outcome: 'quantity_limit', lines }
  if (have >= stock) return { outcome: 'stock_limit', lines }
  if (!current) {
    if (lines.length >= MAX_LINES) return { outcome: 'line_limit', lines }
    return { outcome: 'added', lines: [...lines, { offerId, quantity: 1 }] }
  }
  return { outcome: 'increased', lines: lines.map((l) => (l.offerId === offerId ? { ...l, quantity: have + 1 } : l)) }
}

export function setQuantity(lines: CartLine[], offerId: number, quantity: number): CartLine[] {
  const q = Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(quantity) || 1))
  return lines.map((l) => (l.offerId === offerId ? { ...l, quantity: q } : l))
}

export function removeLine(lines: CartLine[], offerId: number): CartLine[] {
  return lines.filter((l) => l.offerId !== offerId)
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((n, l) => n + l.quantity, 0)
}

/**
 * Moves `from` into `into` (the merge policy, decision 40). The receiving cart keeps its lines and
 * their order; incoming offers it lacks are appended in their own order. An offer in both keeps the
 * larger quantity, never the sum, capped at MAX_QUANTITY: a merge never makes anyone buy more of an
 * offer than they chose in one of the carts, and merging the same carts twice changes nothing.
 * Incoming offers that would make an eleventh line are returned as `leftover`, not dropped. Stock is
 * not known here: the quote flags any line above the stock left, as it does for every cart.
 */
export function mergeCarts(into: CartLine[], from: CartLine[]): { lines: CartLine[]; leftover: CartLine[] } {
  const lines = into.map((l) => ({ ...l }))
  const leftover: CartLine[] = []
  for (const g of from) {
    const i = lines.findIndex((l) => l.offerId === g.offerId)
    if (i >= 0) lines[i] = { offerId: g.offerId, quantity: Math.min(MAX_QUANTITY, Math.max(lines[i].quantity, g.quantity)) }
    else if (lines.length < MAX_LINES) lines.push({ offerId: g.offerId, quantity: Math.min(MAX_QUANTITY, g.quantity) })
    else leftover.push({ ...g })
  }
  return { lines, leftover }
}

/** Reads a stored cart, dropping anything malformed. The first entry for an offer wins. */
export function parseCart(raw: string | null): CartLine[] {
  let data: unknown
  try {
    data = JSON.parse(raw ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const out: CartLine[] = []
  for (const item of data) {
    if (out.length >= MAX_LINES) break
    const { offerId, quantity } = (item ?? {}) as Record<string, unknown>
    if (!Number.isSafeInteger(offerId) || (offerId as number) <= 0) continue
    if (!Number.isInteger(quantity) || (quantity as number) < 1) continue
    if (out.some((l) => l.offerId === offerId)) continue
    out.push({ offerId: offerId as number, quantity: Math.min(MAX_QUANTITY, quantity as number) })
  }
  return out
}

// ---------- browser store ----------

// When storage is blocked (private mode settings), carts last only for this page view.
const memory = new Map<string, string>()

function getRaw(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return memory.get(key) ?? null
  }
}

function putLines(key: string, lines: CartLine[]) {
  try {
    if (lines.length) localStorage.setItem(key, JSON.stringify(lines))
    else localStorage.removeItem(key)
  } catch {
    if (lines.length) memory.set(key, JSON.stringify(lines))
    else memory.delete(key)
  }
}

const readLines = (key: string) => parseCart(getRaw(key))

let owner: CartOwner | null = null
const listeners = new Set<() => void>()
let waiting: (() => void)[] = []

function notify() {
  listeners.forEach((l) => l())
}

/**
 * Moves a legacy `kf-cart-v1` cart to the unclaimed cart. Nobody can tell which account (if any)
 * filled it, so it is never put into an account's cart without that visitor choosing to.
 */
export function migrateLegacyCart() {
  const raw = getRaw(LEGACY_KEY)
  if (raw === null) return
  const legacy = parseCart(raw)
  // A tab still running the old code can write the legacy key again; join it to what waits.
  if (legacy.length) putLines(UNCLAIMED_KEY, mergeCarts(readLines(UNCLAIMED_KEY), legacy).lines)
  try {
    localStorage.removeItem(LEGACY_KEY)
  } catch {
    // blocked storage: nothing was stored there either
  }
}

/** Shows `next`'s cart: 'guest', an account's, or none while the session is unknown (null). */
export function setCartOwner(next: CartOwner | null) {
  migrateLegacyCart()
  owner = next
  notify()
  if (next) {
    const w = waiting
    waiting = []
    w.forEach((resolve) => resolve())
  }
}

/**
 * Call after a sign-in or sign-up succeeded (password, Google or the demo account): the guest
 * cart is merged into the account's cart and emptied, apart from lines that did not fit, which
 * stay in the guest cart (the cart page offers them again). Then the account's cart is shown. Not called when a page load finds an
 * existing session: that is not a sign-in, and the guest cart then waits for the next sign-out.
 */
export function cartSignedIn(accountId: string) {
  migrateLegacyCart()
  const account = userOwner(accountId)
  moveGuestInto(account)
  setCartOwner(account)
}

function moveGuestInto(account: CartOwner) {
  const guest = readLines(cartKey('guest'))
  if (!guest.length) return
  const { lines, leftover } = mergeCarts(readLines(cartKey(account)), guest)
  // Account first: if the page dies in between, the next merge gives the same result.
  putLines(cartKey(account), lines)
  putLines(cartKey('guest'), leftover)
}

/** Signed in: adds guest lines that did not fit at sign-in, as far as there is room now. */
export function moveGuestCartIntoAccount() {
  if (!owner || owner === 'guest') return
  moveGuestInto(owner)
  notify()
}

/** Whose cart is shown, or null while the session is unknown. */
export function cartOwner(): CartOwner | null {
  return owner
}

/** Resolves once a cart is shown (the session is known). */
export function cartReady(): Promise<void> {
  return owner ? Promise.resolve() : new Promise((resolve) => waiting.push(resolve))
}

/** Replaces the shown cart. Does nothing while the session is unknown (no owner yet). */
export function writeCart(lines: CartLine[]) {
  if (owner) writeCartOf(owner, lines)
}

/** Replaces one owner's cart, whoever is shown now (checkout clears the buyer's cart this way). */
export function writeCartOf(cartOwner: CartOwner, lines: CartLine[]) {
  putLines(cartKey(cartOwner), lines)
  notify()
}

/** The shown cart as stored right now, for code that runs after an await (a render's copy may be old). */
export function currentCart(): CartLine[] {
  return owner ? readLines(cartKey(owner)) : []
}

/** Adds the unclaimed legacy cart to the shown cart; what does not fit stays unclaimed. */
export function claimUnclaimedCart() {
  if (!owner) return
  const { lines, leftover } = mergeCarts(currentCart(), readLines(UNCLAIMED_KEY))
  putLines(cartKey(owner), lines)
  putLines(UNCLAIMED_KEY, leftover)
  notify()
}

export function discardUnclaimedCart() {
  putLines(UNCLAIMED_KEY, [])
  notify()
}

// useSyncExternalStore needs stable snapshots, so each is rebuilt only when its source changes.
export type CartState =
  | { ready: false; owner: null; lines: CartLine[]; waitingInGuest: CartLine[] }
  | { ready: true; owner: CartOwner; lines: CartLine[]; waitingInGuest: CartLine[] }

const NONE: CartLine[] = []
const NOT_READY: CartState = { ready: false, owner: null, lines: NONE, waitingInGuest: NONE }
let snap: { owner: CartOwner | null; raw: string | null; guestRaw: string | null; state: CartState } = { owner: null, raw: null, guestRaw: null, state: NOT_READY }

// `waitingInGuest`: while signed in, the guest cart holds only lines that did not fit at sign-in.
function readState(): CartState {
  if (!owner) return NOT_READY
  const raw = getRaw(cartKey(owner))
  const guestRaw = owner === 'guest' ? null : getRaw(cartKey('guest'))
  if (owner !== snap.owner || raw !== snap.raw || guestRaw !== snap.guestRaw) {
    snap = { owner, raw, guestRaw, state: { ready: true, owner, lines: parseCart(raw), waitingInGuest: guestRaw === null ? NONE : parseCart(guestRaw) } }
  }
  return snap.state
}

let unclaimedSnap: { raw: string | null; lines: CartLine[] } = { raw: null, lines: [] }
function readUnclaimed(): CartLine[] {
  const raw = getRaw(UNCLAIMED_KEY)
  if (raw !== unclaimedSnap.raw) unclaimedSnap = { raw, lines: parseCart(raw) }
  return unclaimedSnap.lines
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  // Another tab changed a cart. The snapshots compare stored text, so other owners' carts cause
  // no re-render here.
  const onStorage = (e: StorageEvent) => {
    if (e.key === LEGACY_KEY) migrateLegacyCart()
    if (e.key === null || e.key === LEGACY_KEY || e.key.startsWith(KEY_PREFIX)) onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function useCartState(): CartState {
  return useSyncExternalStore(subscribe, readState, () => NOT_READY)
}

/** The shown cart's lines; empty while the session is unknown (check useCartState().ready). */
export function useCart(): CartLine[] {
  return useCartState().lines
}

export function useUnclaimedCart(): CartLine[] {
  return useSyncExternalStore(subscribe, readUnclaimed, () => NONE)
}
