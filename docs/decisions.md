# Design decisions

Short records of the choices that shape this project, why they were made, and what they cost.
Newest last.

## 1. Go for the backend

Go builds one static binary that runs in a small container on a free hosting tier, its standard
library covers HTTP routing (Go 1.22+ patterns) without a framework, and its explicit transactions
make the checkout's locking easy to read. Cost: more code for plain CRUD than a PHP framework.

## 2. One origin for API and frontend

In production the Go server serves `/api/*` and the built React app (`STATIC_DIR`, decision 32),
so session cookies stay first-party and no CORS configuration is needed. In development Vite
proxies `/api` to Go, which gives the same single origin.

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

The simulated payment answers instantly, so one transaction does everything, in this order:

1. **Claim the idempotency key**: insert the order row as `pending` with
   `ON CONFLICT (user_id, idempotency_key) DO NOTHING`. A concurrent request with the same key
   waits on the unique index; when the first commits, the second gets no row back and returns the
   existing order (200, `Idempotent-Replayed: true`). If the first rolls back (out of stock), the
   second proceeds normally. `pending` is never visible outside the transaction.
2. **Lock keys**: lines in `offer_id` order, keys in `id` order, `FOR UPDATE SKIP LOCKED`. A key
   another checkout holds is skipped, never shared. Too few keys for any line: roll back
   everything (409 `out_of_stock` naming the offer; nothing recorded, nothing charged).
3. **Price** every line from `offers` inside the transaction and record the order lines.
4. **Charge** through the `PaymentProvider` interface.
5. **Approved**: keys become `sold` and linked to their order line (`UPDATE ... AND status =
   'available'`, row count checked), order `paid`, payment recorded. **Declined**: order `failed`,
   payment recorded with the reason, keys untouched. Commit.

A retry must send the same cart as the original request: `orders.request_hash` (SHA-256 of offer
ids and quantities) is compared, and a different cart under a used key gets 422. A declined order
stays declined under its key; the client retries with a new Idempotency-Key.

Measured before the fix (tests written first, naive code): without row locks, eight buyers racing
for one key were all "sold" it; with check-then-insert idempotency, concurrent duplicates
produced 500s and a false out-of-stock. Both tests pass 20/20 runs with the design above.

Costs: locks are held during the payment call (fine for an instant simulation; a real provider
would need reserve-with-expiry, and the `PaymentProvider` interface is where that changes).
With `SKIP LOCKED`, a buyer can be told "out of stock" while another buyer holds the last key and
is then declined; the key returns to stock and a retry succeeds. Row ordering is belt and braces:
`SKIP LOCKED` never waits on a key, so the opposite-order checkout test would pass without it.

Inventory is finite on purpose (no automatic top-up), so sold-out behaviour stays real.

## 9. Browser-only cart (approved)

The cart is `{offerId, qty}` pairs in localStorage. The server prices it whenever it is shown and
again at checkout, so the client never supplies prices. Sign-in is needed only at checkout.
Cost: the cart does not follow the user across devices. Since decision 40 each account (and the
signed-out visitor) has its own cart in the browser.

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
identical. At most four hashes run at once (about 76 MiB; a test with a stand-in hash function
shows the peak is exactly four with sixteen concurrent calls, and sixteen without the cap), so a burst of sign-ins from many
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
account is being guessed at, until the window passes. Behind Render the client address is read from
Cloudflare's `CF-Connecting-IP` (decision 41); `X-Forwarded-For` counting is kept only for hosts
with documented appending proxies. Counters live in memory: right for one instance, which is what the free
plan runs; several instances would need a shared store.

## 16. Demo account

The seed creates `demo@example.com` / `keyforge-demo-2027`, an ordinary user (the schema has no
roles), documented in the README so reviewers can test checkout without signing up. The address
is a reserved example domain and the password is public on purpose.

## 17. Look: Eneba-inspired, original

Reference: Eneba's homepage and search page, viewed in a browser on 5 December 2026 (violet page,
white text, wide outlined search box, dark product cards with a struck-through list price, a big
price and a green discount, yellow buttons). Kept: that family of colours and the store
conventions buyers already know. Ours: the palette values, the typeface (Figtree, self-hosted,
OFL; Eneba uses Metropolis), the key wordmark, the layout and the covers. No Eneba asset, image,
icon or text is used, and the footer says the demo is not affiliated with Eneba.

The one bold element is the generated box art: each product's two seeded hues meet on a hard
diagonal, with the title in heavy type. White titles keep at least 4.68:1 contrast on the lighter
half at every hue (computed over all 360 hues), so the covers stay readable whatever the seed.
Covers are decorative (`aria-hidden`); the title is always in the text below.

Deliberately avoided: all-caps labels, middle-dot separators, arrows on buttons, carousels,
animated prices. One motion only: the featured cover fades and grows in on load, and is off under
`prefers-reduced-motion`.

## 18. Homepage rendering follows the backend

The frontend asks `/api/home` for the section list, then loads each section on its own, so a slow
or failing section shows its own error and retry without blocking the rest. Kinds it does not know
are skipped, so the backend can add a kind first. Rails take their length from the section's
`limit` setting; it was lowered from 8 to 6 so rails fill whole rows (6 across on desktop, 3 on
tablets, a sideways row on phones). "Shop by platform" is navigation built from
`/api/catalog/filters`, not a configured section.

## 19. Store state lives in the URL

Search text, platform and region filters, sort and page are query parameters (`/store?q=gta&platform=steam`),
so results can be bookmarked, shared and restored with Back, and homepage links ("See all top
deals", platform shortcuts) are plain links. The header search box is an ARIA 1.2 combobox:
suggestions after two characters with a 150 ms pause, arrow keys to choose, Enter to open the
highlighted game or search the store, Escape to close then clear. Older requests are cancelled so
a slow answer cannot replace a newer one.

## 20. Filter counts follow the search and the other filters

`/api/catalog/filters` takes the same parameters as `/api/products` and counts with the same SQL
conditions (one shared search match). Each group ignores its own selection but follows everything
else: with Xbox chosen, the platform counts still show how many PlayStation games match, while the
region counts shrink to Xbox games. A count therefore never promises results the list will not
show. Prices stay a plain range in euros; the placeholders show the catalog's lowest and highest
offer.

## 21. Browser cart rules

The cart stores only offer ids and quantities in `localStorage` (approved: browser-only cart).
The rules mirror the checkout API's own checks, so the browser never builds a cart the server
would refuse: at most 10 different offers, 1 to 5 keys per offer, never more than the stock the
buyer was shown. A stored cart is read defensively (bad JSON, duplicates, odd values are dropped;
quantities above 5 are capped), and anything stored besides ids and quantities is ignored, so
editing it cannot change a price. The cart page re-prices through `/api/cart/quote` on every
change and flags lines whose stock fell or whose offer was withdrawn. Another tab's changes show
up through the `storage` event. Since decision 40 there is one such cart per owner.

## 22. Offer comparison layout

Offers are a list, not a table: on wide screens each offer is one row with aligned columns
(seller with rating and sales, stock, price with the difference from the lowest, button); on
phones the same item stacks as a card with a full-width button. Sold-out offers stay visible at
the end. "Add lowest price to cart" near the top covers the common case. When an offer's limit is
reached its button is replaced by a note ("The last key is in your cart") and keyboard focus moves
to that note.

## 23. Idempotency keys in the browser

One key covers one attempt to buy one cart (`src/lib/checkoutAttempt.ts`, unit-tested). The page
makes a key when Pay is pressed and keeps it in memory only. It reuses the key only while the
outcome is unknown: no response (network failure) or a 5xx. Retrying then cannot buy twice,
because the server replays the order that key already made. Any definite answer ends the attempt:
paid (201, or 200 on a replay) clears the cart and opens the order; declined (402) keeps the cart,
and the next Pay uses a new key, since retrying the old key would only replay the decline; 409
(stock or offer changed) re-prices the cart and names the item. A changed cart always gets a new
key, so the server's 422 for "same key, different cart" cannot happen from this page. The e2e
test checks the headers of a decline followed by a paid retry: two valid, different keys.

## 24. Sign-in screens and the cart

The session stays an HttpOnly cookie; the page learns who is signed in from `/api/auth/me` once
on load. A guest who presses Check out is sent to `/signin?next=/checkout` with the note "Your
cart is kept", and comes back with that cart merged into the account's (decision 40; until then
there was a single browser-wide cart that signing in or out never touched). `next` is accepted only as a path on
this site (no `//host`, backslashes or other schemes; `src/lib/returnPath.ts`, unit-tested),
so the sign-in page cannot be used to send people elsewhere. Errors appear next to their fields,
and focus moves to the first problem after a failed submit. The move happens in an effect, after
React has drawn the message; a timer could run before the message exists, and the first version
did exactly that. Wrong email or password gives one message for both, as the API does.

## 25. Card details and key codes stay out of storage

The card form is ordinary React state. Its values are sent once to `POST /api/orders` and never
written to `localStorage`, `sessionStorage` or the URL. After a decline the number and security
code fields are cleared. The e2e test reads both storages after a purchase to check no card digits
are there. Key codes are fetched one at a time with the owner's "Reveal key" (POST, never
prefetched or cached) and held only in that component; leaving the page forgets them. Declined
orders show no key rows at all, and the API returns 404 for keys of an order that is not paid or
not yours. A stranger opening an order link sees "Order not found": the page gives no hint that
the order exists.

## 26. End-to-end test setup

Playwright starts its own API (port 8091) on a separate `keyforge_e2e` database, reseeded on each
run with a random encryption key, plus Vite on 5174 pointing at it, so the tests never depend on
or change the dev data. Every test signs up its own account; only the sign-in tests use the
shared demo account. The API's sign-up limit is 10 an hour per IP, which the whole suite passes
from one machine, so the e2e server alone runs with `TRUST_PROXY=true` and each browser context
sends its own made-up `X-Forwarded-For`. That trust is limited to this throwaway server: it binds
to 127.0.0.1 only (`HOST`), so nothing else on the network can reach it, and the dev and production
settings keep `TRUST_PROXY` off unless a real proxy sets the header. The limit itself is covered by
the Go tests. The suite
runs twice, as a 1280 px desktop and as a 375 px phone, and includes a keyboard-only purchase
(Tab, arrow keys and Enter, checking where focus lands after each message) and the owner-only
rules: another account gets 404 for the order page, the order API and the reveal API; a visitor
who is not signed in is sent to sign in and gets 401 from the reveal API.

## 27. Offer buttons

The "Add to cart" button of the lowest-priced offer in stock stays yellow (the same offer that
"Add lowest price to cart" picks); every other offer's button is outlined. Both kinds have the
same size (at least 44 px tall), the same accessible name pattern ("Add to cart: game from seller,
price") and the same behaviour, which the e2e test checks by adding from an outlined button. Every
in-stock offer tied for the lowest price is yellow and says "Lowest price" (`src/lib/offers.ts`,
unit-tested; the e2e test makes a tie by editing the API response, as the seed has none). "Add
lowest price to cart" picks the first of them in the API's order.

## 28. Phone header

With Orders and Sign out the header has four items. On screens up to 640 px the menu moves to its
own full-width row under the search box, with visible labels; below 360 px the cart keeps its
icon and count, and its name stays "Cart" for screen readers. It stays on one line with 44 px
targets from 320 to 768 px.

## 29. Expected answers are not logged as failures

`GET /api/auth/me` answers 401 for a visitor who is not signed in. The contract stays as it is,
and every protected endpoint keeps answering 401. The client treats that 401 as the normal guest
state rather than an error, and the server writes no log line for it (it has no access log; only
failures are logged). A request the browser cancels (it navigated away, or a newer search replaced
an older one) used to be logged as `ERROR request failed` with a 500 written to nobody. It is now
logged at DEBUG as "request canceled by client" and nothing is written. Only a cancellation the
client caused counts: a server timeout (`DeadlineExceeded`), or a `context.Canceled` while the
request is still live, is still an error. Go tests cover the three cases.

## 30. The full backend suite cannot pass by skipping

Database tests skip when `TEST_DATABASE_URL` is unset, which is convenient for quick runs but
once made a Stage 7 run look green while all 29 database tests in `httpapi` were skipped. `scripts/test-backend.sh` is the full
suite: it stops with instructions when the variable is missing, runs `go vet`, and sets
`KEYFORGE_REQUIRE_TEST_DB=1`, under which any database test fails instead of skipping.


## 31. The transcript leaves out the user's private notes

`docs/ai-conversation.md` is generated from the session logs. A code review in Stage 8 found two
leaks in it: tool calls that wrote to the user's private notes (outside the project) showed their
full input even though their result was hidden, and one earlier search command listed names of
the user's unrelated projects. The exporter now leaves out both the input and the result of any
call that touches those private locations, keeping only its one-line summary. It also redacts a
list of private names kept in a file outside version control. The independent checker applies
the same redactions and the same handling of pasted text. Shell commands and command output
(including stderr) are no longer exported as user prompts. The earlier transcripts were then
removed from the local history with `git filter-repo` (approved, before anything was published):
the stage commits keep their code unchanged, and the transcript exists only from the commit that
regenerated it.

## 32. Serving the built app

With `STATIC_DIR` set (the image sets `/app/dist`), every path outside `/api` is served from the
Vite build. Files are served as they are; a path without a file extension that is not a file
(`/product/x`, `/orders/y`) gets `index.html`, so a deep link or a reload works. A missing path
that looks like a file (`/assets/old.js`) is a 404, never HTML, so a stale page fails clearly
instead of running HTML as a script, and directories are never listed. Unknown `/api` paths
keep their JSON 404. Vite puts a content hash in every asset name, so `/assets/*` is cached for a
year as immutable, while `index.html` is revalidated on every load and a new release shows up at
once. The server refuses to start when `STATIC_DIR` has no `index.html`.

The app's pages carry a Content-Security-Policy that allows only this origin (`script-src 'self'`,
`style-src 'self'`, no inline scripts, `frame-ancestors 'none'`). React sets the covers' inline
styles through the DOM style API, which the policy allows, so `'unsafe-inline'` is not needed. A
browser run of the full purchase on the built app recorded no policy violations. Go tests cover
routes, assets, caching, missing files, directories, path traversal and the API's 404.

## 33. Deployment: one image, Render and Neon

The Dockerfile builds the frontend with Node, the server and seed binaries with Go (static, no
cgo), and copies them with `dist` into a distroless image that runs as a non-root user and has no
shell. `.dockerignore` admits only `backend/` and `frontend/` sources, so `.env`, the private
transcript patterns, docs and git history can never enter an image. The image is 40 MB.

Render (free web service, `render.yaml`) builds that image and runs a health check on
`/api/health`. Neon (free plan) is the database. The server uses one `DATABASE_URL` for migrations
and queries, and goose takes a session-level advisory lock while migrating, which Neon's pooled
connections do not support, so the direct connection string is used. The free tiers fit a demo:
Render sleeps after 15 idle minutes (about a minute to wake) and has no shell, so the seed runs
once from a laptop with the same encryption key; Neon suspends its compute after 5 idle minutes.

Render's documentation does not describe its `X-Forwarded-For` header. The first deploy assumed
the client address was the header's last entry; the live check disproved that (decision 38).
Decision 41 settles it with `CF-Connecting-IP`. Using no header at all is not a real fallback there: the server would see only the proxy's address,
so all visitors would share one rate-limit budget and one visitor could block sign-up and sign-in
for everyone.


## 34. Motion answers the buyer, nothing else moves

Four motions, each a reply to something the buyer did, all in CSS with no motion library. On a
real pointer, hovering or keyboard-focusing a product card grows its cover to 104% inside the
card's clipped frame, overshooting slightly before it settles, so the card and its neighbours
never move. Touch screens get none of it (`hover: hover` and `pointer: fine`). The header cart
badge pops once when the count goes up (not on page load, not when it goes down); the number is
the new one at once. The add-to-cart message fades and scales in, and replays on every add. A
revealed key pops in, settles, and its dashed border glows briefly; focus still moves to Copy.

Nothing autoplays, loops, slides sideways, bounces or reacts to scrolling, and prices and totals
never animate. With reduced motion, every movement is off: the cover stays still, and the other
three become fades or a fading ring, so each change is still visible.

## 35. Add-to-cart dialog, header cart preview and checkout progress

These adapt three ideas from the brief's shopping-flow reference (acknowledge the add, preview
the cart in place, show where checkout is) in Keyforge's own look; nothing is copied from it.

**Dialog.** A successful add opens a native modal `<dialog>`: it takes focus (on "Continue
shopping"), keeps keyboard and screen reader focus inside, closes with Escape or a click on the
backdrop, and the page behind does not scroll. On close, focus returns to the button that was
pressed, or to the "in your cart" note when that add filled the offer and its button disappeared.
The dialog's title and description are what a screen reader hears; the page's live region now
speaks only refusals, so a success is not announced twice. Stock and per-order limits are not
successes, so they stay inline and never open the dialog. The inline note from the motion pass
stays under the button as a lasting record after the dialog closes.

**Preview.** The header keeps its Cart link to `/cart` (and its count); a separate button opens a
compact preview as a disclosure, not a modal: Escape (focus back to the button when it was
inside), a click or tap outside, moving focus out of it, or any navigation closes it. The browser
cart holds only offer ids and quantities, so names, quantities and prices come from
`/api/cart/quote`, fetched each time it opens; until that answers it says "Loading your cart",
and a failed quote offers "Try again". On phones it hangs full width under the header.

**Progress.** Cart, Payment, Keys delivered, from a small pure function with unit tests. Cart is
current on `/cart`, Payment on `/checkout` (also after a decline, which stays there), and "Keys
delivered" is complete only for a paid order. A declined order's page marks Payment as declined
and leaves delivery not reached, so it can never look finished. Each step also says its state in
text ("done", "current step", "not yet"), not only by colour.

**Motion.** The dialog enters in 200 ms and leaves in 120 ms; the preview in 160 ms and out in
100 ms; the progress line grows once from the step the buyer came from, and the current dot and
new check marks settle in. With reduced motion the dialog and preview only fade and the progress
shows its final state at once. No page transitions, loops or price animation.

## 36. Storefront layout pass: header, hero, active cards, saved games

A visual and interaction pass so the store reads like a dense, image-led key marketplace, in
Keyforge's own name, logo, palette (violet layers, deep purple panels, yellow actions, mint
accents) and Figtree. No other store's logo, artwork, slogans or claims are used. An image
generator (Canva) was tried for hero artwork, but it produced an unrelated image, so the hero art
is drawn in SVG and CSS like the covers.

**Header.** Two rows on desktop: logo, search, Saved, account and the Cart control; then category
links. Every link is a real route or a filter or sort `/api/products` supports. Locale and
currency switches were left out because the store has one language and one currency. On phones
the controls become icons (their accessible names keep the words) and search drops to its own
row; under 420 px the logo shows only its key mark.

**Hero and rails.** The featured section is a wide hero with the game's cover. It shows only real
fields (discount from list price, offers in stock) and no cashback, giveaway or promotion copy.
Its background stays violet whatever the game's colours, so every visit opens on the same brand.
A tile row of the same category links follows, then the rails, six across on desktop, three on
tablets and sideways-scrolling on phones.

**Active card.** On hover or keyboard focus a card lifts by 4 px with a mint ring, its cover
zooms slightly, and a panel with "Add to cart" and "View offers" appears below it. The panel is
absolutely positioned over the gap, so the grid never reflows and neighbours never move (an e2e
test compares their boxes). Hidden actions use opacity and pointer-events, not visibility, so
they stay in the accessibility tree and the tab order, and focusing one reveals it. On touch
screens and windows under 641 px the buttons are always shown in reserved space. The phone rails
scroll, and an overlay would be clipped by the scroll container. The card's title link stretches
over the card for whole-card navigation; the buttons sit above that layer. The add button's name
starts with its visible words ("Add to cart for Hades") so voice control can use it.

**Quick add.** The card's summary price and stock are display only. "Add to cart" fetches the
product's offers, picks the cheapest in stock (`cheapestAvailable`, unit tested), and runs the
same `addToCart` limits as the product page. The cart still stores only offer ids, and the server
quote prices it. Success opens the shared confirmation dialog. A refusal or failure is shown under
the buttons and spoken once through one shared live region.

**One add flow.** The confirmation dialog and live region moved from the product page into a
provider in the layout, so cards and the product page share them. The dialog is shorter now: a
cart icon with a mint check, "Added to cart", the cart's key count, then "Continue shopping"
(yellow, focused) and "View cart".

**Cart preview (replaces part of decision 35).** The Cart control itself opens the preview, with
no separate arrow. The preview is now a modal dialog anchored under the control over a dimmed
page, with a close button, so it behaves like the add dialog: focus inside, Escape, the backdrop
or the close button close it, and focus returns to the Cart control. Its position is corrected
from where the panel actually renders, because browsers differ on whether a modal's frame
includes the scrollbar gutter. `scrollbar-gutter: stable` stops the scroll lock shifting the page.
Lines gained + and − (up to the per-seller limit and the stock) and Remove; "Checkout now" is
disabled while the quote is stale or the cart cannot be bought.

**Saved games.** Frontend only, as asked: slugs (validated, at most 50, newest first) in
`localStorage`, read through the same external-store pattern as the cart. The Saved page fetches
each game fresh and forgets slugs the catalog no longer has. No account wishlist API was added.

**Purchase flow header.** `/cart` and `/checkout` swap the storefront header for the logo, the
progress row and "Continue shopping". The progress rules are unchanged (decision 35). Payment is
still the card form only.

**Motion** stays within decision 34. The card reveal takes 180 ms in and 110 ms out, the preview
180/120 ms, the dialog 200/120 ms. With reduced motion, cards change state without lifting or
zooming and the overlays only fade.

## 37. Official key art, cards with attached actions, one success confirmation

**Artwork.** The generated diagonal covers and the drawn hero were the clearest sign of a
prototype. The brief asked for original generated art and no Canva. The only image generator
connected was Canva, and running a model on this laptop's 4 GB GPU is neither practical nor safe
under load, so the agreed fallback was used: each game's official Steam library hero image (key
art without text or logos), downloaded once and bundled as WebP (`docs/artwork-sources.md`).
Nothing is loaded from another site at runtime (an e2e test checks every image request). One
image serves all of a game's platform and region editions (`artworkFor`, unit tested). Covers are
a 3:4 crop around each image's subject; the homepage hero uses the wide image on the right,
fading into the violet panel where the text sits, and a band across the top on phones. Titles,
platform labels, prices and buttons stay HTML. A game without art keeps the generated cover and
drawn hero, so a new catalog entry never shows a broken image.

**Card actions inside the card.** The hover panel from decision 36 hung below the card and could
cover the next row or section. The actions now rise over the lower part of the cover on a dark
scrim, in a box the exact size of the cover, inside the card's mint outline. Nothing moves and
nothing outside the card is covered. While hidden they take no clicks, so a click on the cover
still opens the game. Touch screens and narrow windows keep them always shown below the price.

**One success confirmation.** The note under the product page's button after a successful add
repeated the dialog, so it is gone. Refusals (stock and per-order limits) stay inline next to the
button and are spoken once.

**Loading label.** Quick add shows "Adding…" and is named "Adding <game> to cart" while it looks
up the offers and adds; it stays disabled (`aria-disabled`, so focus stays on it) until done.
Errors are shown and spoken as before.


## 38. Client address on Render: two appending proxies (superseded by 41)

Superseded: the two-hop chain below was inferred from status codes and one write-up, never
confirmed, and Render does not document a hop count. One correction to the text below: a hop
count larger than the chain does not read a client entry; `clientIP` then falls back to the
connection address. A count that fits the chain reads whatever entry sits that far from the right.

The first deploy read the last `X-Forwarded-For` entry. The README check (eleven sign-ups with
made-up values) never reached 429. Further probes on 2026-12-06, with invalid sign-up bodies so
nothing was created, showed why: eleven attempts with the same made-up value, and eleven with no
header, also stayed at 400, and a longer run answered 400 and 429 in no order. So the last entry
was neither the client's value nor the visitor's address but something that changed between
requests from one machine: the Cloudflare edge Render's proxy received the request from. Every
`onrender.com` response carries Cloudflare headers (`server: cloudflare`, `cf-ray`), and a 2026
write-up on Rails behind Render shows the same chain, visitor then a Cloudflare address. Render
does not remove client-supplied entries, it only appends.

The header therefore arrives as `<client-supplied…>, <visitor (Cloudflare)>, <edge (Render)>`.
`clientIP` now counts `TRUSTED_PROXY_HOPS` entries from the right (2 on Render, 1 by default),
reads every `X-Forwarded-For` line rather than only the first, and accepts the entry only if it
parses as an IP address, normalised so one address is one key. If the chain is shorter than the
hop count or that entry is not an address, the request did not pass the proxies as configured and
the connection address is used: a shared, stricter budget, never a client-chosen one. The setting
is validated at startup (1 to 5; a typo stops the server instead of picking a default).

Considered: Cloudflare's `CF-Connecting-IP` / `True-Client-IP`. They hold the same address, but
Render documents neither, and reading a named header needs as much trust in the path as counting
hops; the hop count keeps one mechanism for every proxy setup (the e2e server uses 1). Not done:
logging addresses to confirm the chain. The limiter itself answers the question from outside, and
the README check uses only status codes. Limitation: if Render ever let requests reach the service
without Cloudflare, the hop count would be one too high and the second entry from the right would
be client-supplied; the README check detects this (eleven 400s) and the decision should be
revisited then.


## 39. Google sign-in: Firebase proves identity, the Go API keeps accounts

Firebase Authentication's Spark plan includes Google sign-in at no cost (50,000 monthly active
users, no card), so it was a real improvement that fits the free hosting. Replacing the app's
accounts with Firebase was not considered: orders, key ownership, sessions and rate limits all
key on the app's own users, and a second source of truth for "who is signed in" would split
authorization. Firebase is used for one thing only, proving which Google account the visitor
controls, and the result ends in the existing session cookie.

Token checks are done with the standard library instead of the Admin SDK (no service account, so
no credential to store): RS256 only (no `none`, no HMAC), a `kid` from Google's published
certificates (cached for the `max-age` Google sends; an unknown `kid` refetches at most once a
minute), `aud` and `iss` for this project, a non-empty uid, `exp`/`iat` with one minute of skew,
provider `google.com`, a verified email, and `auth_time` within 10 minutes, because the token is
exchanged right after the popup closes. The browser SDK uses in-memory persistence and signs out
of Firebase at once, so Firebase holds no session in the browser.

Identities live in `user_identities (provider, subject)`, the Firebase uid, never the email:
Google emails can change. Email collisions are never resolved automatically. A Google sign-in
whose verified email already has a password account gets 409 `link_required` and no session; the
token waits in memory (not storage, not the URL), the visitor enters that account's password, and
only then `POST /api/auth/google/link` connects it. Linking also requires a session less than 10
minutes old and the same email, so a session left open on a shared computer cannot be used later
to attach another person's Google account. One Google account maps to one app account and vice
versa. Accounts created through Google have no password (`password_hash` NULL); password sign-in
treats them exactly like a wrong password, including the timing.

The button exists only when the API reports a configuration (`GET /api/auth/providers`), so a
deployment without Firebase settings shows no Google option. The page's Content-Security-Policy
widens only then, and only for what the popup flow loads: `https://apis.google.com` scripts, a
frame from the project's auth domain, and the two Firebase Auth APIs. The configuration values are
format-checked at startup because they end up in that policy. The Firebase SDK is a separate
chunk loaded on click.

Tested: the verifier against real RS256 tokens signed by a test key and served like Google's
certificate endpoint (23 refusal and caching cases); the HTTP flows against the database with a
stand-in verifier (new account, repeat sign-in after an email change, collision, link rules,
order ownership after linking, refusals, rate limit, CSRF); the pages in Playwright with the
popup replaced by a development-only hook that production builds do not contain. Not tested here:
the real Google popup, which needs a Firebase project (README steps). The CSP sources follow the
Firebase SDK's popup flow; a violation would show in the browser console during that first live
check.

## 40. One browser cart per account, and one for the signed-out visitor

The single browser-wide cart (`kf-cart-v1`) was right for one person but wrong for a browser that
several accounts use: it stayed on screen after sign-out and showed one account's choices to the
next. Carts are now kept per owner, still only in this browser (decision 9 stands: no server cart,
no sync between devices): `kf-cart-v2:guest` and `kf-cart-v2:user:<account id>`, each holding
offer ids and quantities only. Prices, titles and stock still come from `/api/cart/quote`.

Whose cart is shown follows `/api/auth/me`. Until it answers, no cart is shown and none can be
written. The header shows no count, the cart page and preview say "Loading your cart", and an add
pressed in that moment waits for the answer and then goes to the right cart. Showing the guest
cart first and swapping it a moment later was the alternative: it flashes one owner's cart at
another and lets an add land in the wrong one.

Merge policy, applied after a successful sign-in or sign-up of any kind (password, Google, the
demo account), in `src/lib/cart.ts` (`mergeCarts`, unit-tested):

- The account's lines keep their order. Guest offers the account lacks are appended in the guest
  cart's order.
- An offer in both carts gets the larger of the two quantities, never the sum, capped at 5. Keys
  are bought with money, and summing would buy two of something the buyer chose once in each
  cart. It also makes the merge safe to repeat: merging the same carts again changes nothing, so a
  page that dies halfway (the account cart is written before the guest cart is emptied) does no
  harm.
- Offers that would make an eleventh line are not dropped. They stay in the guest cart, and while
  signed in the cart page names them and offers "Add them to this cart" once there is room. This is
  worked out from storage, so it survives reloads.
- Stock is not checked at merge time, since the browser does not know it. The quote flags any line
  above the stock left, as for every cart, and checkout checks again.

Not a sign-in: a page load that finds an existing session shows that account's cart and leaves the
guest cart alone (it shows again after sign-out). Signing out deletes no cart. Paying clears only
the buyer's cart: checkout records the owner when Pay is pressed and clears that cart, whatever
another tab did meanwhile. A decline keeps it (decision 23).

Tabs: the `storage` event still carries cart changes to other tabs, and each tab reacts only to
the cart it shows. Sign-in and sign-out also write a meaningless value to `kf-auth-changed`, and
other tabs then ask `/api/auth/me` again. Without that, a tab still showing account A would keep
showing A's cart, and checking out from it, after B signed in elsewhere (the session cookie is
shared).

Migration: a `kf-cart-v1` cart may have been filled by any account or by a signed-out visitor,
and nothing records which. Giving it to whoever happens to be signed in, or merging it at the next
sign-in, could hand one person's choices to another. On first load it moves to
`kf-cart-v2:unclaimed` and the old key is removed. It joins no cart by itself. The cart page lists
it under "Items from an earlier visit" with "Add to this cart" (the merge rules above) and "Remove
them". A tab still running the old code may write `kf-cart-v1` again, and that is moved the same
way.

Limits of this separation: it keeps one account's cart off another account's screens. It is not a
secret from someone at the same browser profile, since developer tools show every stored cart.
Saved games are still one list per browser.

Tested: the merge rules and the store (owners, sign-in merge, leftovers, legacy migration) as unit
tests over an in-memory storage; in Playwright on desktop and phone: guest to account merge with
the demo account, larger-quantity merge, two accounts in one browser with a removal that stays
removed, Google sign-in (stand-in identity), decline versus paid clearing only the buyer's cart,
no cart flash and no misplaced add while `/api/auth/me` is held, other tabs following cart
changes and sign-in/out, the legacy prompt, and axe on the new notices.

## 41. Client address on Render: Cloudflare's `CF-Connecting-IP`

Decision 38 chose `X-Forwarded-For`, 2 entries from the right. After that change, a live check
with distinct made-up values still gave eleven `400`, and nothing documents the hop count. Render's
DDoS article only says traffic passes Cloudflare and Render's load balancers, and its example reads
the leftmost `X-Forwarded-For` entry, which the client controls. Counting hops would keep resting on
a guess.

The evidence for `CF-Connecting-IP` is better. Cloudflare recommends it over `X-Forwarded-For` (one
address, set at its edge). Render's PocketBase article (July 2026) recommends it for public web
services, says Cloudflare adds it when forwarding to Render, and says a client-supplied copy is
refused with HTTP 403 (Cloudflare error 1000) rather than passed on. Cloudflare's error 1000 page
lists that cause. Checked on this service on 2026-12-06 with `/api/health` only: a request carrying a
made-up `CF-Connecting-IP` got `403`, `error code: 1000` from `server: cloudflare`, and the same
request without it got `200`.

Remaining paths, and why they do not open a bypass:

- **Render's private network** skips Cloudflare, and a caller there can set any value. Only services
  in the same Render workspace can use it, and this project has none.
- **Cloudflare Workers** in other zones arrive with a fixed Cloudflare address, so they cannot pick
  one. Same-zone Workers are Render's own.
- **Render** says all inbound traffic to web services passes Cloudflare. No public route to the
  container without it is documented.
- **A missing header** is not trusted to mean anything. Without exactly one value that parses as an
  IP address, the server uses the connection address, which is the proxy's. Such requests share one
  strict budget, so dropping the header cannot be used to escape the limit.

`CLIENT_IP_HEADER=CF-Connecting-IP` turns this on, and no other value is accepted (any other value
stops the server). Rollout on Render decides what happens when it meets the old settings. Render
keeps variables that `render.yaml` no longer lists, Blueprint sync may add the new one on push, and
the docs do not say which saved variables a free instance uses when it wakes. Refusing to start
when both were present would make the result depend on the order of these steps: a deploy that
fails, or a variable arriving before the code that reads it. So the new header takes precedence.
`TRUST_PROXY` and `TRUSTED_PROXY_HOPS` are then ignored, even an invalid hop count, and a
`config warning` names them (variable names only, no values) at every start until they are
deleted. Older code ignores `CLIENT_IP_HEADER`, so in every order of steps the service runs with
the old source or the new one, never neither. README "Moving an existing service" gives the
sequence. The `X-Forwarded-For` mode stays for hosts with documented appending proxies; the e2e
server uses it with 1.

Observability without addresses: the startup line names the source (`client_address=...`). The
first request that falls back writes one `client_address_fallback` line per process, with only
`present`, `values`, `parses` and `forwarded_for_entries`. A test checks that this line never
contains an address.

Not done: grouping IPv6 addresses by /64. A visitor with an IPv6 range can still spread attempts over
many addresses, as before this change; it is a separate rate-limit decision.

Tested: header mode with forged `X-Forwarded-For`, IPv6 and IPv4-mapped forms, absent, empty,
listed, repeated and port-suffixed values falling back; `X-Forwarded-For` mode with one proxy and a
too-short chain; the config rules; the address-free log line. An HTTP test covers one visitor with
changing `X-Forwarded-For` and proxy connections who gets `429` on the 11th attempt, another visitor
with their own budget, and headerless requests sharing one budget. Replacing header mode with the
leftmost `X-Forwarded-For` entry fails four of these tests.

