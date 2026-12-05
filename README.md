# Keyforge Market

A game-key marketplace built for the Eneba Software Engineer Intern assignment. Demo project: no real payments, not affiliated with Eneba.

Stack: React + TypeScript (Vite) frontend, Go REST API, PostgreSQL.

> Work in progress. Architecture, decisions and deployment notes are added stage by stage.

**Demo data.** Game titles and developers are real. Release dates were entered from memory and not checked against a source. List prices are approximate. Region assignments, sales figures, sellers, offers, prices and key codes are invented. No game artwork is used; covers are generated with CSS.

## Run locally

Requirements: Go 1.27+, Node 22+, Docker.

```bash
docker compose up -d --wait                      # Postgres on 127.0.0.1:55432
cp .env.example .env                             # then set KEY_ENCRYPTION_KEY=$(openssl rand -base64 32)
cd backend && set -a && . ../.env && set +a
go run ./cmd/seed                                # migrate + demo catalog (-reset wipes ALL data first)
go run ./cmd/server                              # API on :8081 (also applies pending migrations at startup)
cd ../frontend && npm install && npm run dev     # app on http://localhost:5173 (proxies /api to :8081)
```

Backend tests (each database test gets its own throwaway database):

```bash
cd backend && TEST_DATABASE_URL='postgres://keyforge:keyforge_dev_only@127.0.0.1:55432/keyforge?sslmode=disable' go test ./...
```

Health check: `curl localhost:8081/api/health`

Frontend checks:

```bash
cd frontend && npm run lint && npm run build && npx vitest run
```

Browser checks (screenshots at 1440, 1024, 768 and 375 px, axe-core WCAG 2.2 AA scan, overflow,
touch targets, console errors, keyboard search journey, reduced motion) run with Playwright against
the dev server; see the header of `tools/ui-check.mjs`. Stage 5 results and screenshots are in
[docs/screenshots/stage-5](docs/screenshots/stage-5).

## Frontend

Pages so far: the homepage (sections from `/api/home`), the store with search, platform and
region filters, sorting and pages (state kept in the URL, so results can be shared), and a basic
product page. The header search suggests games as you type and handles typos (`eldn rng`).

## Demo account

Sign in with **demo@example.com** / **keyforge-demo-2027** to try checkout without creating an account.
It is an ordinary account with fake details and no special rights; anyone can use it, so do not
store anything private there. You can also sign up with any address (no email is ever sent).

## API (so far)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/products` | Store listing. `q`, `platform` (repeatable), `region` (repeatable), `price_min`/`price_max` (cents), `in_stock=true`, `sort` (`relevance`, `popular`, `price_asc`, `price_desc`, `discount`, `newest`), `page`, `page_size` (max 48) |
| GET | `/api/products/{slug}` | Product details, offers (cheapest in-stock first), other editions |
| GET | `/api/search/suggest?q=` | Up to 6 matches for the header search |
| GET | `/api/catalog/filters` | Platforms, regions, price range and sorts for the store page |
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

Environment: `DATABASE_URL`, `KEY_ENCRYPTION_KEY` (required); `PORT` (8081), `APP_ORIGIN`
(`http://localhost:5173`), `COOKIE_SECURE` (`true` in production), `TRUST_PROXY` (`true` behind Render's proxy). Design decisions are in [docs/decisions.md](docs/decisions.md).

## AI conversation record

`docs/ai-conversation.md` is generated from the Claude Code session logs, never written by hand:

```bash
node tools/export-transcript.mjs     # export, self-verify, scan for secrets (writes nothing on failure)
python3 tools/check-transcript.py    # independent completeness check
```

Only sessions listed in `docs/transcript-sessions.txt` are exported.
