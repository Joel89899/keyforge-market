# Keyforge Market

A game-key marketplace built for the Eneba Software Engineer Intern assignment. Demo project: no real payments, not affiliated with Eneba.

Stack: React + TypeScript (Vite) frontend, Go REST API, PostgreSQL.

> Status: the store, accounts, checkout, orders and key reveal work end to end locally. It is not
> deployed yet: serving the built frontend from the Go server and a container image are still to
> do (see [Deployment](#deployment)).

**Demo data.** Game titles and developers are real. Release dates were entered from memory and not checked against a source. List prices are approximate. Region assignments, sales figures, sellers, offers, prices and key codes are invented. No game artwork is used; covers are generated with CSS.

## Run locally

Requirements: Go 1.27+, Node 22+, Docker.

Terminal 1, from the repository root (database, demo data, API):

```bash
docker compose up -d --wait                      # Postgres on 127.0.0.1:55432
cp .env.example .env                             # then set KEY_ENCRYPTION_KEY=$(openssl rand -base64 32)
cd backend && set -a && . ../.env && set +a
go run ./cmd/seed                                # migrate + demo catalog (-reset wipes ALL data first)
go run ./cmd/server                              # API on :8081 (also applies pending migrations at startup)
```

Terminal 2, from the repository root (the app):

```bash
cd frontend && npm install && npm run dev        # http://localhost:5173 (proxies /api to :8081)
```

Backend tests, the full suite (`go vet`, then every test; each database test gets its own
throwaway database). The script stops at once if `TEST_DATABASE_URL` is missing, and makes any
database test fail rather than skip, so a green run means the integration tests ran:

```bash
TEST_DATABASE_URL='postgres://keyforge:keyforge_dev_only@127.0.0.1:55432/keyforge?sslmode=disable' scripts/test-backend.sh
```

A plain `go test ./...` without `TEST_DATABASE_URL` runs only the tests that need no database and
skips the rest; use it for quick checks only.

Health check: `curl localhost:8081/api/health`

Frontend checks:

```bash
cd frontend && npm run lint && npm run build && npx vitest run
```

End-to-end tests (Playwright, desktop 1280 px and mobile 375 px). They start their own API on
:8091 against a separate `keyforge_e2e` database (created and reseeded on every run, with a
random key encryption key) and Vite on :5174, so the dev database is not touched. Postgres must
be running; Chromium is taken from `CHROMIUM` or `/usr/bin/chromium`, else Playwright's own
(`npx playwright install chromium`):

```bash
cd frontend && npx playwright test
```

Browser checks (screenshots at 1440, 1024, 768 and 375 px, axe-core WCAG 2.2 AA scan, overflow,
touch targets, console errors, keyboard search journey, reduced motion) run with Playwright against
the dev server; see the header of `tools/ui-check.mjs`. Screenshots per stage are in
[docs/screenshots](docs/screenshots). From Stage 6 the checks run through the Playwright MCP
server in Claude Code (with the system Chromium).

## Frontend

- **Homepage**: sections from `/api/home`, each loaded on its own.
- **Store**: search, platform, region, price (euros) and in-stock filters, sorting and pages. All
  of it is in the URL, so a filtered view can be shared: `/store?q=elden&platform=steam&price_to=40&in_stock=true`.
  Filter counts follow the current search and the other filters.
- **Product page**: compares every seller's offer (price, difference from the lowest, stock,
  rating, sales, verified sellers), sortable by price or rating, with add to cart. On phones each
  offer is a card with a full-width button.
- **Cart** (`/cart`): kept in this browser only (offer ids and quantities). Prices, titles and
  stock always come from `/api/cart/quote`; lines with too little stock or a withdrawn offer are
  flagged and left out of the total. "Check out" leads to checkout, through sign-in for guests.
  Signing in or up keeps the cart.
- **Sign in and sign up** (`/signin`, `/signup`): return to the page that asked (only paths on
  this site). The sign-in page shows the demo account and can fill it in.
- **Checkout** (`/checkout`, signed in): order summary priced by the API and a simulated card
  payment. Test cards: `4242 4242 4242 4242` pays, `4000 0000 0000 0002` is declined; any future
  expiry and any 3 digits. Card details stay in the page's memory and are sent once; nothing about
  the card is stored in the browser. A declined card keeps the cart for another try.
- **Orders** (`/orders`, `/orders/{id}`): history with paid and declined orders. Keys of a paid
  order are shown one at a time with "Reveal key", only to the owner; the code is never stored in
  the browser.

## Demo account

Sign in with **demo@example.com** / **keyforge-demo-2027** to try checkout without creating an account.
It is an ordinary account with fake details and no special rights; anyone can use it, so do not
store anything private there. You can also sign up with any address (no email is ever sent).

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/products` | Store listing. `q`, `platform` (repeatable), `region` (repeatable), `price_min`/`price_max` (cents), `in_stock=true`, `sort` (`relevance`, `popular`, `price_asc`, `price_desc`, `discount`, `newest`), `page`, `page_size` (max 48) |
| GET | `/api/products/{slug}` | Product details, offers (cheapest in-stock first), other editions |
| GET | `/api/search/suggest?q=` | Up to 6 matches for the header search |
| GET | `/api/catalog/filters` | Platforms and regions with counts, price range and sorts. Accepts the same search and filter parameters as `/api/products`; counts then follow them |
| GET | `/api/home` | Homepage layout: enabled sections in order |
| GET | `/api/home/sections/{id}` | One section's content |
| POST | `/api/auth/signup` | `{email, password, display_name}`; creates the account and signs in (201) |
| POST | `/api/auth/login` | `{email, password}`; sets the `kf_session` cookie |
| POST | `/api/auth/logout` | Ends the session (204) |
| GET | `/api/auth/me` | The signed-in user, or 401 |
| POST | `/api/cart/quote` | `{items: [{offer_id, quantity}]}`; prices and stock per line from the server (no sign-in needed) |
| POST | `/api/orders` | Checkout. Header `Idempotency-Key`; body `{items, card: {number, exp_month, exp_year, cvc}}`. 201 paid, 200 replay, 402 declined, 409 out of stock, 422 key reused for another cart |
| GET | `/api/orders` | The signed-in buyer's orders, newest first (key ids, never codes) |
| GET | `/api/orders/{id}` | One of the buyer's orders |
| POST | `/api/orders/{id}/keys/{keyId}/reveal` | The key code, only for the buyer of a paid order; records the first reveal |

**Test cards (simulated payment, no real money):** `4242 4242 4242 4242` is approved,
`4000 0000 0000 0002` is declined. Any future expiry date and any 3-digit CVC. Other numbers are refused.

POST requests must send `Origin` equal to `APP_ORIGIN` and a JSON body (cross-site request protection).

Errors use `{"error": {"code", "message", "fields"}}`.

Environment: `DATABASE_URL`, `KEY_ENCRYPTION_KEY` (required); `PORT` (8081), `HOST` (empty: all
interfaces), `APP_ORIGIN` (`http://localhost:5173`), `COOKIE_SECURE` (`true` in production),
`TRUST_PROXY` (`true` only behind a proxy that sets `X-Forwarded-For`, such as Render's; never on a
server clients reach directly, since they could then choose their own address for rate limits). Design decisions are in [docs/decisions.md](docs/decisions.md).

## Known limitations

- Payments are simulated: only the two test card numbers are accepted, nothing is charged, and
  only the last four digits are stored.
- No email verification, password reset or account deletion; sessions last 7 days or until sign-out.
- Rate limits live in memory, which suits one server instance; several instances would need a
  shared store (decision 15).
- The demo account is shared by every reviewer, and stock is finite. If keys run out, reseed with
  `go run ./cmd/seed -reset` (this wipes all accounts and orders).
- For a visitor who is not signed in, the browser console shows a 401 for `/api/auth/me`. That is
  the API's documented answer for "not signed in"; the app treats it as the normal guest state
  (decision 29), but browsers always print 4xx responses and page code cannot hide them.
- The owner can reveal a key as many times as they like; only the first reveal is recorded.
- Game data is demo data (see the note at the top).

## Deployment

Not done yet. What is ready: the API reads all settings from the environment, applies migrations
at startup, and has a health check at `/api/health`. What is missing, in order:

1. Serve the built frontend (`frontend/dist`) from the Go server for every path outside `/api`,
   falling back to `index.html` for app routes (decision 2), so the app and the API share one origin.
2. A Dockerfile: build the frontend with Node, build the Go binary, copy both into a small
   runtime image that runs the server.
3. A managed Postgres (for example Neon or Render Postgres) with the `pg_trgm` extension allowed.
4. A web service (for example Render) with `DATABASE_URL`, a new `KEY_ENCRYPTION_KEY`
   (`openssl rand -base64 32`, never the local one), `APP_ORIGIN` set to the public URL,
   `COOKIE_SECURE=true` and `TRUST_PROXY=true`, and the health check path `/api/health`.
5. Seed once against the production database: `go run ./cmd/seed` (without `-reset`).
6. Smoke test: run the Playwright suite against the public URL, or follow the e2e journeys by hand.

## AI conversation record

`docs/ai-conversation.md` is generated from the Claude Code session logs, never written by hand:

```bash
node tools/export-transcript.mjs     # export, self-verify, scan for secrets (writes nothing on failure)
python3 tools/check-transcript.py    # independent completeness check
```

Only sessions listed in `docs/transcript-sessions.txt` are exported.

Before the first push: commits up to Stage 8 contain earlier versions of the transcript, which
include a few private details since redacted (decision 31). Rewrite them once, while the history
is still only local (this needs [git-filter-repo](https://github.com/newren/git-filter-repo);
`tools/transcript-private.txt` holds the patterns and is not committed):

```bash
git filter-repo --force --path docs/ai-conversation.md --invert-paths   # drop old transcripts from history
node tools/export-transcript.mjs && python3 tools/check-transcript.py   # regenerate the current one
git add docs/ai-conversation.md && git commit -m "AI conversation record"
```
