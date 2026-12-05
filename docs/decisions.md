# Design decisions

Short records of the choices that shape this project, why they were made, and what they cost.
Newest last.

## 1. Go for the backend

Go builds one static binary that runs in a small container on a free hosting tier, its standard
library covers HTTP routing (Go 1.22+ patterns) without a framework, and its explicit transactions
make the checkout's locking easy to read. Cost: more code for plain CRUD than a PHP framework.

## 2. One origin for API and frontend

In production the Go server serves `/api/*` and the built React app. Session cookies stay
first-party and no CORS configuration is needed. In development Vite proxies `/api` to Go.

## 3. Money as integer cents, EUR only

Avoids floating-point rounding. Multi-currency is out of scope.

## 4. UUIDs for user-owned records, numbers for the public catalog

Orders, order items, keys, payments and users use random UUIDs, so ids in URLs cannot be guessed
or counted. Catalog ids are not exposed in a way that matters, so they stay compact integers.
Ownership is still checked on every request; UUIDs are not the access control.

## 5. Key codes encrypted at rest (AES-256-GCM)

A database dump alone does not reveal keys. Each ciphertext is bound to its key row id, so it
cannot be moved to another row. The master key lives only in the `KEY_ENCRYPTION_KEY`
environment variable. Cost: losing that variable makes stored keys unreadable.

## 6. Database constraints back up the checkout code

`CHECK` constraints make "sold but not linked to an order", "revealed but not sold" and
"paid without a payment time" impossible; `UNIQUE (user_id, idempotency_key)` makes duplicate
orders impossible. Application bugs fail loudly instead of corrupting state.

## 7. Migrations run at server startup

Free hosting tiers have no separate release step. goose takes a Postgres advisory lock, so two
instances cannot migrate at once.

## 8. Single-transaction simulated checkout (approved)

The simulated payment answers instantly, so keys are locked (`FOR UPDATE SKIP LOCKED`), paid for
and marked sold in one transaction. No reservations or expiry jobs are needed.
The order row is inserted first, so a concurrent request with the same idempotency key waits on
the unique index and then returns the existing order. Cart lines are processed in `offer_id`
order and keys in `id` order, so overlapping carts lock rows in the same order (no deadlocks).
A declined payment commits the order as `failed` with its payment record and touches no keys;
retrying needs a new idempotency key. Out of stock rolls everything back.
Cost: locks are held during the payment call. A real provider (network latency, 3-D Secure)
would need reserve-with-expiry instead; the `PaymentProvider` interface is where that changes.

## 9. Browser-only cart (approved)

The cart is `{offerId, qty}` pairs in localStorage. The server prices it whenever it is shown and
again at checkout, so the client never supplies prices. Sign-in is needed only at checkout.
Cost: the cart does not follow the user across devices.

## 10. Search: per-word trigram matching in Postgres

Measured on the seeded titles (pg_trgm `word_similarity`):

| query word | best title word | score |
|---|---|---|
| witchr | witcher | 0.71 |
| cyberpnk | cyberpunk | 0.67 |
| eldn | elden | 0.60 |
| sekro | sekiro | 0.50 |
| rng | ring | 0.29 |

Comparing the whole query with the title failed for multi-word typos ("eldn rng" vs "elden ring"
scored 0.33). So the query and titles are normalised the same way (lower case, punctuation to
spaces), and each query word is matched on its own:

- words of 1-2 characters must start a title word ("re" finds "resident", not "forest");
- longer words score 1 when they appear in the title, otherwise their `word_similarity`;
- a product matches when **every** word scores at least 0.25 and at least one scores 0.5.
  "eldn rng" finds Elden Ring (0.60 and 0.29), while "elden xyz" finds nothing: an unrelated word
  rules the match out instead of being ignored. (Stage 2 first used "half the words must match",
  which returned Elden Ring for "elden xyz"; a regression test now pins the stricter rule.)
- ranking is the average word score plus a bonus when the whole query starts or appears in the title.

Trigram limits: words that share letters still look alike. "forza horizn" lists Horizon Forbidden
West second because "forza" and "forbidden" score 0.50, the same as the real typo "sekro" vs
"sekiro"; no threshold separates them.

Search aliases (`products.aliases`, migration 00003) add hidden words a product is found by.
Grand Theft Auto V has "gta gta 5 gtav gta5". Adding more is a data change.

Known gap: the per-word check does not use the trigram index, which
is fine for a catalog of this size but would need Postgres full-text search or a search engine
(e.g. Meilisearch) for a large one.

## 11. Homepage assembled from `home_sections`

The table holds which sections show, their order, titles and settings. Each section kind has its
own provider and data source: an editorial pick (featured), recent sales including real paid
orders (best sellers), and offer prices against list prices (deals). The frontend loads the
layout, then each section separately; a failing section returns 503 for itself only and has its
own timeout. Sold-out products never appear in homepage lists.

Seeded sales counts are "units sold in the 30 days before the demo started" (12 to 40), so a few
real purchases visibly move a game into best sellers.

## 12. Sessions: opaque tokens in an HttpOnly cookie, hashed in the database

Signing in creates a random 256-bit token. The browser keeps it in a cookie that page scripts
cannot read (`HttpOnly`), that is not sent on cross-site subrequests or form posts (`SameSite=Lax`),
and that is HTTPS-only in production (`Secure`). The `sessions` table stores only the token's
SHA-256, so a leaked table holds no usable session. Sessions last 7 days; signing out deletes the
row, so the session ends everywhere immediately. JWTs were not used: they cannot be revoked
without a server-side list, which would make them sessions with extra steps.

## 13. Passwords: argon2id, 10 to 128 characters

argon2id with OWASP's minimum settings (19 MiB, 2 passes, 1 lane); parameters are stored in each
hash so they can be raised later. Unknown emails are checked against a dummy hash, so response
time does not reveal which emails have accounts, and wrong-password and unknown-email answers are
identical. At most four hashes run at once (about 76 MiB), so a burst of sign-ins from many
addresses cannot exhaust a small instance's memory; the length cap bounds the work per request.
Trade-off kept from the plan: sign-up says when an email is already registered (409), which is
friendlier but reveals that an account exists; the sign-up rate limit slows enumeration.

## 14. Cross-site request forgery: origin check, JSON only, SameSite cookie

Every POST/PUT/PATCH/DELETE must carry the app's own `Origin` (set by `APP_ORIGIN`) and, if it
has a body, `Content-Type: application/json`. Another site cannot fake the Origin header, and an
HTML form cannot send JSON; a cross-site `fetch` with JSON needs a CORS preflight, which this API
never approves. GET requests never change state, so they stay open. Consequence: API clients such
as curl must send the Origin header for writes.

## 15. Rate limits in memory

Sign-in: 10 attempts per email and 20 per client address per 15 minutes; sign-up: 10 per address
per hour. Limits are checked before the password, so the right password is refused too once an
account is being guessed at, until the window passes. Behind Render's proxy the client address is
the last `X-Forwarded-For` entry (the one the proxy adds; earlier entries can be forged), enabled
by `TRUST_PROXY=true`. Counters live in memory: right for one instance, which is what the free
plan runs; several instances would need a shared store.

## 16. Demo account

The seed creates `demo@example.com` / `keyforge-demo-2027`, an ordinary user (the schema has no
roles), documented in the README so reviewers can test checkout without signing up. The address
is a reserved example domain and the password is public on purpose.
