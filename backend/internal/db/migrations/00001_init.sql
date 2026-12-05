-- +goose Up
-- Initial schema for the marketplace. Money is stored as integer cents (EUR) to avoid float rounding.
-- Catalog tables use bigint identity keys; anything a user can reference in a URL that belongs to them
-- (orders, keys) uses random UUIDs so ids cannot be guessed or counted.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------- catalog ----------

CREATE TABLE platforms (
    id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL UNIQUE,
    name text NOT NULL
);

CREATE TABLE regions (
    id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL UNIQUE,
    name text NOT NULL
);

CREATE TABLE products (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug               text NOT NULL UNIQUE,
    title              text NOT NULL,
    platform_id        smallint NOT NULL REFERENCES platforms(id),
    region_id          smallint NOT NULL REFERENCES regions(id),
    developer          text NOT NULL,
    description        text NOT NULL,
    release_date       date NOT NULL,
    list_price_cents   integer NOT NULL CHECK (list_price_cents > 0),
    -- Two hues (0-359) the frontend uses to draw an original CSS cover; no image assets needed.
    cover_hue_a        smallint NOT NULL CHECK (cover_hue_a BETWEEN 0 AND 359),
    cover_hue_b        smallint NOT NULL CHECK (cover_hue_b BETWEEN 0 AND 359),
    -- Units sold in the 30 days before the demo started; "Best sellers" adds real paid orders on top.
    seeded_sales_count integer NOT NULL DEFAULT 0 CHECK (seeded_sales_count >= 0),
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (title, platform_id, region_id)
);

-- Trigram index for typo-tolerant search on titles.
CREATE INDEX products_title_trgm ON products USING gin (lower(title) gin_trgm_ops);

CREATE TABLE sellers (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug        text NOT NULL UNIQUE,
    name        text NOT NULL,
    rating      numeric(2,1) NOT NULL CHECK (rating BETWEEN 0 AND 5),
    sales_count integer NOT NULL DEFAULT 0 CHECK (sales_count >= 0),
    verified    boolean NOT NULL DEFAULT false,
    joined_on   date NOT NULL
);

CREATE TABLE offers (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id  bigint NOT NULL REFERENCES products(id),
    seller_id   bigint NOT NULL REFERENCES sellers(id),
    price_cents integer NOT NULL CHECK (price_cents > 0),
    active      boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (product_id, seller_id)
);

CREATE INDEX offers_product ON offers (product_id) WHERE active;

-- ---------- accounts ----------

CREATE TABLE users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email         text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
    password_hash text NOT NULL,
    display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 50),
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

-- Only a SHA-256 hash of the session token is stored, so a database leak does not leak live sessions.
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

CREATE INDEX sessions_user ON sessions (user_id);

-- ---------- orders and keys ----------

-- An order row is inserted first inside the checkout transaction, so the unique
-- (user_id, idempotency_key) index makes a concurrent duplicate request wait and then
-- find the existing order. 'pending' exists only inside that transaction.
CREATE TABLE orders (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES users(id),
    status          text NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
    total_cents     integer NOT NULL CHECK (total_cents >= 0),
    currency        char(3) NOT NULL DEFAULT 'EUR',
    idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 100),
    created_at      timestamptz NOT NULL DEFAULT now(),
    paid_at         timestamptz,
    CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
    UNIQUE (user_id, idempotency_key)
);

CREATE INDEX orders_user_created ON orders (user_id, created_at DESC);

-- Titles, seller names and prices are copied at purchase time so order history
-- stays correct if the catalog changes later.
CREATE TABLE order_items (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id         uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    offer_id         bigint NOT NULL REFERENCES offers(id),
    product_id       bigint NOT NULL REFERENCES products(id),
    product_title    text NOT NULL,
    platform_name    text NOT NULL,
    region_name      text NOT NULL,
    seller_name      text NOT NULL,
    unit_price_cents integer NOT NULL CHECK (unit_price_cents > 0),
    quantity         smallint NOT NULL CHECK (quantity BETWEEN 1 AND 5),
    UNIQUE (order_id, offer_id)
);

-- A key is either available, or sold and linked to exactly one order item.
-- The CHECK makes "sold but not linked" and "linked but still available" impossible.
-- code_ciphertext is AES-256-GCM output (nonce || ciphertext), bound to the key's id.
CREATE TABLE digital_keys (
    id              uuid PRIMARY KEY,
    offer_id        bigint NOT NULL REFERENCES offers(id),
    code_ciphertext bytea NOT NULL,
    status          text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'sold')),
    order_item_id   uuid REFERENCES order_items(id),
    sold_at         timestamptz,
    revealed_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'sold') = (order_item_id IS NOT NULL)),
    CHECK ((status = 'sold') = (sold_at IS NOT NULL)),
    CHECK (revealed_at IS NULL OR status = 'sold')
);

-- Checkout picks available keys per offer in id order; this partial index serves exactly that query.
CREATE INDEX digital_keys_available ON digital_keys (offer_id, id) WHERE status = 'available';
CREATE INDEX digital_keys_order_item ON digital_keys (order_item_id) WHERE order_item_id IS NOT NULL;

-- Records every simulated payment attempt. Only the last four card digits are ever stored.
CREATE TABLE payments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id       uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    provider       text NOT NULL,
    status         text NOT NULL CHECK (status IN ('approved', 'declined')),
    amount_cents   integer NOT NULL CHECK (amount_cents >= 0),
    card_last4     char(4) NOT NULL CHECK (card_last4 ~ '^[0-9]{4}$'),
    decline_reason text,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payments_order ON payments (order_id);

-- ---------- homepage ----------

-- The homepage layout lives here: which sections show, in what order, with what settings.
-- The frontend renders whatever this table and the section providers return.
CREATE TABLE home_sections (
    id       text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{1,40}$'),
    kind     text NOT NULL CHECK (kind IN ('featured', 'best_sellers', 'deals')),
    title    text NOT NULL,
    position integer NOT NULL UNIQUE,
    enabled  boolean NOT NULL DEFAULT true,
    config   jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- +goose Down
DROP TABLE home_sections;
DROP TABLE payments;
DROP TABLE digital_keys;
DROP TABLE order_items;
DROP TABLE orders;
DROP TABLE sessions;
DROP TABLE users;
DROP TABLE offers;
DROP TABLE sellers;
DROP TABLE products;
DROP TABLE regions;
DROP TABLE platforms;
DROP EXTENSION IF EXISTS pg_trgm;
