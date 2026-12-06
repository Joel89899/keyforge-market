# Keyforge Market

A game-key marketplace built for the Eneba Software Engineer Intern assignment. Demo project: no real payments, not affiliated with Eneba.

Stack: React + TypeScript (Vite) frontend, Go REST API, PostgreSQL.

> Status: the store, accounts, checkout, orders and key reveal work end to end. The Docker image
> (API and built app on one origin) builds and runs locally. It is not deployed yet; the steps are
> in [Deployment](#deployment).

**Demo data.** Game titles and developers are real. Release dates were entered from memory and not checked against a source. List prices are approximate. Region assignments, sales figures, sellers, offers, prices and key codes are invented. Game artwork is each game's official Steam "library hero" image (key art without text or logos), downloaded once, cropped and stored as WebP in `frontend/public/art` (2.8 MB); the app never loads images from another site. Titles, platform labels, prices and buttons are HTML on top. A game without art falls back to a generated CSS cover. Sources per game: [docs/artwork-sources.md](docs/artwork-sources.md). No image from Eneba is used.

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

- **Header**: logo, search, Saved, account and Cart controls, then a row of category links
  (All games, each platform, Top deals, Best sellers, New releases, each region, Under €15). Every
  category link is a store filter or sort the API supports; there are no locale or currency
  switches because the store has neither.
- **Homepage**: sections from `/api/home`, each loaded on its own. The featured game opens as a
  wide hero with its key art (its own figures only: discount from list price and offers in stock), followed by a
  category tile row and the product rails with "See all" links.
- **Product cards**: hovering or focusing a card lifts it and shows a heart (save), "Add to cart"
  and "View offers" over the lower part of its cover, inside the card, so nothing around it moves. On touch screens
  and narrow windows the buttons are always shown. "Add to cart" loads the game's offers and adds
  the cheapest one in stock, with the same limits and confirmation as the product page; the
  card's summary price is never used for that.
- **Saved games** (`/saved`): the heart keeps a game in this browser only (its slug, nothing
  else). The Saved page loads each one fresh from the API, so prices and stock are current.
- **Store**: search, platform, region, price (euros) and in-stock filters, sorting and pages. All
  of it is in the URL, so a filtered view can be shared: `/store?q=elden&platform=steam&price_to=40&in_stock=true`.
  Filter counts follow the current search and the other filters.
- **Product page**: compares every seller's offer (price, difference from the lowest, stock,
  rating, sales, verified sellers), sortable by price or rating, with add to cart. On phones each
  offer is a card with a full-width button. A successful add opens a short confirmation dialog
  ("Continue shopping" or "View cart"); stock and per-order limits are explained inline instead.
- **Header cart**: the Cart control opens a preview anchored under it over a dimmed page: each
  line's game, seller, quantity (with + and −), remove and price, and the total, all from
  `/api/cart/quote` (loading, error, empty and unavailable-offer states), then "View cart" and
  "Checkout now".
- **Cart** (`/cart`): kept in this browser only (offer ids and quantities). Prices, titles and
  stock always come from `/api/cart/quote`; lines with too little stock or a withdrawn offer are
  flagged and left out of the total. "Check out" leads to checkout, through sign-in for guests.
  See "Carts and accounts" below. Cart and checkout use a compact header (logo, the progress
  Cart, Payment, Keys delivered, and "Continue shopping"); order pages show the same progress in
  the page. Only a paid order completes it.
- **Sign in and sign up** (`/signin`, `/signup`): return to the page that asked (only paths on
  this site). The sign-in page shows the demo account and can fill it in.
- **Checkout** (`/checkout`, signed in): order summary priced by the API and a simulated card
  payment. Test cards: `4242 4242 4242 4242` pays, `4000 0000 0000 0002` is declined; any future
  expiry and any 3 digits. Card details stay in the page's memory and are sent once; nothing about
  the card is stored in the browser. A declined card keeps the cart for another try.
- **Orders** (`/orders`, `/orders/{id}`): history with paid and declined orders. Keys of a paid
  order are shown one at a time with "Reveal key", only to the owner; the code is never stored in
  the browser.

### Carts and accounts

Each browser keeps one cart for the signed-out visitor and one per account, in `localStorage`
(`kf-cart-v2:guest`, `kf-cart-v2:user:<account id>`; offer ids and quantities only, never
prices). The details are in decision 40.

- **Signing in or up** (password, Google or the demo account) moves the guest cart into that
  account's cart. An offer in both carts keeps the larger quantity, not the sum. New offers are
  added after the account's own, up to the limit of 10 different offers; any that do not fit stay
  in the signed-out cart, and the cart page offers to add them once there is room.
- **Signing out** keeps the account's cart in the browser and shows the signed-out cart. Signing
  in to the same account in the same browser shows that account's cart again; another account
  never sees it.
- **Opening the site** with a session already active shows that account's cart and leaves the
  signed-out cart alone. No cart is shown until `/api/auth/me` answers, so the wrong one never
  flashes. An add made in that moment waits for the answer.
- **Paying** clears only the buyer's cart; a declined card keeps it.
- **Other tabs** follow cart changes, and a sign-in or sign-out in one tab makes the others check
  who is signed in.
- **Carts from before this change** (`kf-cart-v1`, one cart for everyone using the browser) cannot
  be matched to an account. On the first visit after the update they move aside: they are not
  given to anyone, and the cart page shows them under "Items from an earlier visit" with "Add to
  this cart" and "Remove them".

Carts stay in the browser: no server cart, no sync between devices. Separate carts keep one
account's choices out of another account's screens, but anyone with the browser's developer tools
can read every cart stored in it.

## Demo account

Sign in with **demo@example.com** / **keyforge-demo-2027** to try checkout without creating an account.
It is an ordinary account with fake details and no special rights; anyone can use it, so do not
store anything private there. You can also sign up with any address (no email is ever sent).

## Google sign-in (optional, off by default)

"Continue with Google" uses Firebase Authentication on its no-cost Spark plan (no card; 50,000
monthly active users). Firebase only proves which Google account the visitor holds. The Go API
checks the Firebase ID token itself (signature against Google's published keys, project, issuer,
times, Google provider, verified email, sign-in in the last 10 minutes), then signs the visitor
in with its own session cookie, as for a password sign-in. Accounts, orders and sessions stay in
this app's database (decision 39).

- A Google account is matched by its Firebase uid, never by email. A first sign-in creates an
  account without a password.
- If the Google email already belongs to a password account, nothing is linked. The visitor is
  asked for that account's password; after signing in, Google is connected to it. Linking needs a
  session started within 10 minutes and the same verified email.
- With no Firebase settings, the API reports Google as off and the sign-in pages show no Google
  button. The demo account and email/password sign-in work as before either way.

To turn it on (all values are public web configuration, not secrets; no service account is needed):

1. In the [Firebase console](https://console.firebase.google.com), choose **Create a project**
   (Google Analytics is not needed). New projects are on the Spark plan; do not upgrade.
2. **Project settings** (gear icon) > **General** > **Your apps** > **Add app** > **Web** (`</>`).
   Give it a nickname, leave Firebase Hosting unticked, and register it. Note `apiKey`,
   `authDomain` and `projectId` from the `firebaseConfig` shown.
3. **Build** > **Authentication** > **Get started** > **Sign-in method** > **Add new provider** >
   **Google**: enable it, choose the project support email, **Save**.
4. **Authentication** > **Settings** > **Authorized domains** > **Add domain**: the Render host,
   for example `keyforge-market.onrender.com` (no `https://`). `localhost` is there already, for
   trying it locally.
5. In Render, open the service > **Environment** and add `FIREBASE_PROJECT_ID` (the `projectId`)
   and `FIREBASE_API_KEY` (the `apiKey`). Add `FIREBASE_AUTH_DOMAIN` only if the `authDomain` is
   not `<projectId>.firebaseapp.com`. Save and redeploy. The server refuses to start if only one
   of the first two is set or a value has the wrong format.
6. Locally, put the same three lines in `.env` and restart the API.

Firebase also keeps its own record of each Google user (uid, email, name) in that Firebase
project, under Google's terms.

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
| GET | `/api/auth/providers` | `{google: {apiKey, authDomain, projectId}}` when Google sign-in is configured, else `{google: null}` |
| POST | `/api/auth/google` | `{id_token}` (Firebase ID token); signs in (200) or creates the account (201); 409 `link_required` if the email has a password account |
| POST | `/api/auth/google/link` | `{id_token}`; signed in, session under 10 minutes old, same email; connects Google to the account |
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
interfaces), `APP_ORIGIN` (`http://localhost:5173`), `STATIC_DIR` (the built frontend to serve; empty in
development, `/app/dist` in the image), `COOKIE_SECURE` (`true` in production),
`CLIENT_IP_HEADER` (`CF-Connecting-IP` on Render, where Cloudflare sets it; empty: the connection
address; any other value stops the server), `TRUST_PROXY` and `TRUSTED_PROXY_HOPS` (only for a
host with its own documented reverse proxies that append to `X-Forwarded-For`: `TRUST_PROXY=true`
and the number of such proxies, 1 to 5, default 1; ignored with a startup warning when
`CLIENT_IP_HEADER` is set, and never on a server clients reach directly, since they could then choose their own address for rate
limits), `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN` (optional Google
sign-in, see above; all empty means off). Design decisions are in [docs/decisions.md](docs/decisions.md).

## Known limitations

- Payments are simulated: only the two test card numbers are accepted, nothing is charged, and
  only the last four digits are stored.
- No email verification, password reset or account deletion; sessions last 7 days or until sign-out.
- Google sign-in: Google can only be connected through the sign-in page's "already exists" step
  (there is no account settings page to connect or disconnect it), and an account created
  through Google cannot add a password. The popup flow is used (no redirect), so a browser that
  blocks pop-ups shows a message asking to allow them. If a connect attempt is interrupted (page
  reload), the visitor simply chooses Google again.
- Rate limits live in memory, which suits one server instance; several instances would need a
  shared store (decision 15).
- The demo account is shared by every reviewer, and stock is finite. If keys run out, reseed with
  `go run ./cmd/seed -reset` (this wipes all accounts and orders).
- For a visitor who is not signed in, the browser console shows a 401 for `/api/auth/me`. That is
  the API's documented answer for "not signed in"; the app treats it as the normal guest state
  (decision 29), but browsers always print 4xx responses and page code cannot hide them.
- The owner can reveal a key as many times as they like; only the first reveal is recorded.
- Carts are kept per account but only in one browser; they do not follow the buyer to another
  device (decision 40).
- Saved games live in one browser (up to 50); they are not tied to an account (unlike the cart)
  and do not follow the buyer to another device.
- Game data is demo data (see the note at the top).

## Deployment

One Docker image holds the Go server and the built React app, served from the same origin
(decision 2): `/api/*` is the API, every other path is the app. The plan is Render (free web
service, from `render.yaml`) with a Neon Postgres database (free plan). Not deployed yet.

### Try the image locally

```bash
docker build -t keyforge .
docker run --rm --network host --env-file .env -e PORT=8090 -e APP_ORIGIN=http://localhost:8090 keyforge
# open http://localhost:8090  (uses the local database from docker compose)
```

The image contains only the two binaries (`/app/server`, `/app/seed`) and `/app/dist`, runs as a
non-root user, and has no shell. `.dockerignore` keeps `.env`, docs, git history and tests out of
the build.

### 1. Neon (database)

1. Create a Neon project on the Free plan, in a European region close to Render's Frankfurt
   (pick it from the region list when creating the project).
2. Copy both connection strings (or run `npx neon@latest env pull`, which writes them to a local
   env file; never commit it). `DATABASE_URL` is the **pooled** string (host with `-pooler`), used
   for app traffic. `DATABASE_URL_UNPOOLED` is the **direct** string, used for migrations and the
   seed: migrations take a session-level advisory lock, which Neon's pooler does not support.
   Keep the `sslmode=require` part. With only `DATABASE_URL` set, everything uses it, so in that
   case it must be the direct string.
3. Nothing else to set up: `pg_trgm` is supported, and the migrations create it.

Free plan notes: the compute suspends after 5 minutes without queries and wakes on the next
connection; 1 GB of storage per project.

### 2. Encryption key

Generate a new key for production, store it in a password manager, and never reuse the local one:

```bash
openssl rand -base64 32
```

Key codes are encrypted with it, so the seed (step 4) and the server must use the same value. If
it is lost, the purchased and unsold keys can no longer be read.

### 3. Render (web service)

1. Push the repository to GitHub (see the publication steps), then in Render choose
   **New > Blueprint** and select the repository. Render reads `render.yaml`: a free Docker web
   service named `keyforge-market` in Frankfurt with health check `/api/health`.
2. When asked, enter `DATABASE_URL` (Neon pooled string), `DATABASE_URL_UNPOOLED` (Neon direct
   string), `KEY_ENCRYPTION_KEY` (step 2) and
   `APP_ORIGIN` (the service URL, e.g. `https://keyforge-market.onrender.com`, no trailing slash;
   if the URL is not known yet, set it after the first deploy and redeploy). `COOKIE_SECURE`,
   `CLIENT_IP_HEADER` (`CF-Connecting-IP`) are already in the file. A service created from an
   older version of the file has `TRUST_PROXY` and `TRUSTED_PROXY_HOPS` instead: see "Moving an
   existing service to `CF-Connecting-IP`" below.
3. Do not set `PORT`: Render sets it (10000) and the server listens on it. `STATIC_DIR` is set in
   the image.

#### Moving an existing service to `CF-Connecting-IP`

A service set up before decision 41 has `TRUST_PROXY=true` and `TRUSTED_PROXY_HOPS=2`. Render
keeps variables that `render.yaml` no longer lists, so they must be removed by hand. Each step below
leaves the service in a working state: older code ignores `CLIENT_IP_HEADER`, and newer code
ignores the old pair whenever `CLIENT_IP_HEADER` is set.

1. Before pushing the new code: **Environment**, add `CLIENT_IP_HEADER` = `CF-Connecting-IP`, and
   choose **Save only**. The running version does not read it.
2. Push. The automatic deploy starts with `CLIENT_IP_HEADER` set. In **Logs**, the startup lines
   read `WARN config warning="CLIENT_IP_HEADER is set, so TRUST_PROXY and TRUSTED_PROXY_HOPS are
   ignored; remove them"` and `listening ... client_address=CF-Connecting-IP`. If Blueprint sync
   is on, it adds the same variable; nothing changes.
3. **Environment**: delete `TRUST_PROXY` and `TRUSTED_PROXY_HOPS`, then **Save and deploy**. The
   new startup shows `client_address=CF-Connecting-IP` and no warning.
4. Run the check in section 5, step 3.

`APP_ORIGIN` must match the public origin exactly: every POST (sign-in, checkout) is refused
unless the browser's `Origin` header equals it.

Free plan notes: the service sleeps after 15 minutes without traffic, and the next request waits
about a minute while it starts. It may be restarted at any time, which also resets the in-memory
rate limits. There is no shell and no one-off jobs, which is why the seed runs from a laptop.

### 4. Seed once

From a laptop, against the Neon database, with the production key. `read -rs` keeps both values
out of the shell history and off the screen:

```bash
cd backend
read -rs DATABASE_URL && export DATABASE_URL          # paste the Neon direct string
                                                      # (the seed uses DATABASE_URL_UNPOOLED if set)
read -rs KEY_ENCRYPTION_KEY && export KEY_ENCRYPTION_KEY
go run ./cmd/seed                                     # never -reset against production
unset DATABASE_URL KEY_ENCRYPTION_KEY
```

The seed applies the migrations itself, so it can run before or after the first deploy.

### 5. Check the live site

1. `curl https://<service>.onrender.com/api/health` answers `{"db":"ok","status":"ok"}`.
2. In a browser: search, open a product, add to cart, sign in with the demo account, pay with
   `4000 0000 0000 0002` (declined), then `4242 4242 4242 4242` (paid), reveal the key, sign out.
3. Check the client address used for rate limits (decision 41). Every public request to a Render
   web service passes Cloudflare, which puts the visitor's address in `CF-Connecting-IP` and
   refuses requests that already carry that header. The server reads only that header when
   `CLIENT_IP_HEADER=CF-Connecting-IP`; `X-Forwarded-For` is ignored.

   a. In the service's **Environment**: `CLIENT_IP_HEADER` is `CF-Connecting-IP`, and there is no
      `TRUST_PROXY` or `TRUSTED_PROXY_HOPS`. In **Logs**, the latest startup line reads
      `listening ... client_address=CF-Connecting-IP`, with no `config warning` line before it.
   b. Cloudflare refuses a client-supplied header (no sign-up involved):

      ```bash
      curl -s -o /dev/null -w '%{http_code}\n' -H 'CF-Connecting-IP: 198.51.100.7' https://<service>.onrender.com/api/health
      ```

      Expected: `403` (Cloudflare error 1000). Without the header the same request answers `200`.
   c. Once, after a fresh start (a deploy or restart clears the in-memory limits; wait until the
      deploy is live), send eleven sign-up attempts from one machine. `-4` keeps every request on
      one IPv4 address; the made-up `X-Forwarded-For` shows that header is not read:

      ```bash
      U=https://<service>.onrender.com
      for i in $(seq 1 11); do curl -4 -s -o /dev/null -w '%{http_code} ' -H "X-Forwarded-For: 10.0.0.$i" \
        -H "Origin: $U" -H 'Content-Type: application/json' \
        -d '{"email":"x","password":"x","display_name":"x"}' "$U/api/auth/signup"; done; echo
      ```

      Expected: ten `400` (the fields are invalid, so nothing is created) and then `429` (10 an
      hour per address). A second run within the hour answers `429` from the start.
   d. In **Logs**, look for a `client_address_fallback` line. There should be none. The server
      writes it at most once per start, when a request arrives without one usable
      `CF-Connecting-IP`, and it holds only facts about the headers (`present`, `values`,
      `parses`, `forwarded_for_entries`), never an address.

   How to read other results:

   - Ten `400` then `429`, and no fallback line: working.
   - A fallback line with `present=false`: the header did not reach the server, so those requests
     were counted under the proxy's connection address (one shared, strict budget). Do not switch
     to `X-Forwarded-For`; the setup needs to be looked at again.
   - Eleven `400` and no fallback line: the header arrived, so the attempts left your network from
     more than one address (an IPv6/IPv4 mix, a VPN or a mobile network that changes addresses).
     Run step c again from a fixed connection after a fresh start.

   Do not log visitor addresses to diagnose this: they are personal data and the free plan keeps
   logs. Removing `CLIENT_IP_HEADER` is not a fix on Render either: the server would then use the
   proxy's address, so every visitor would share one budget (10 sign-ups an hour and 20 sign-in
   attempts per 15 minutes for the whole site), and one visitor could lock everyone else out.

## AI conversation record

`docs/ai-conversation.md` is generated from the Claude Code session logs, never written by hand:

```bash
node tools/export-transcript.mjs     # export, self-verify, scan for secrets (writes nothing on failure)
python3 tools/check-transcript.py    # independent completeness check
```

Only sessions listed in `docs/transcript-sessions.txt` are exported.

Earlier versions of this file contained a few private details; they were removed from the git
history before publication (decision 31). `tools/transcript-private.txt` holds the redaction
patterns and is not committed.
