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
- longer words match as a substring or with `word_similarity >= 0.5`;
- a product matches when at least half of the words match (short typos like "rng" are too weak
  to require), and ranks by the average score over all words plus a bonus when the whole query
  starts or appears in the title.

Known gaps: acronyms ("gta") do not match; the per-word check does not use the trigram index, which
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
