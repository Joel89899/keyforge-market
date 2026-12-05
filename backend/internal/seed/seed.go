// Package seed fills an empty database with the demo catalog: platforms, regions, products,
// sellers, offers, encrypted digital keys and the homepage sections.
package seed

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"hash/fnv"
	mrand "math/rand/v2"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/auth"
	"keyforge/internal/keyvault"
)

// Demo account published in the README so reviewers can test checkout without signing up.
// These are deliberately public, fake credentials for a demo with no real money or keys.
const (
	DemoEmail       = "demo@example.com"
	DemoPassword    = "keyforge-demo-2027"
	DemoDisplayName = "Demo Buyer"
)

// ErrAlreadySeeded is returned when the catalog already has products and Reset was not requested.
var ErrAlreadySeeded = errors.New("seed: database already has products; use reset to replace them")

type Options struct {
	// Reset deletes ALL data (including users and orders) before seeding.
	Reset bool
}

// Summary holds row counts read back from the database after seeding.
type Summary struct {
	Platforms, Regions, Products, Sellers, Offers, Keys, SingleKeyOffers, HomeSections, Users int
}

// Offer layout is generated from a fixed seed so every run produces the same offers and prices.
// Key codes themselves come from crypto/rand and differ on every run.
const rngSeed1, rngSeed2 = 2027, 5

func Run(ctx context.Context, pool *pgxpool.Pool, vault *keyvault.Vault, opts Options) (Summary, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Summary{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op after commit

	if opts.Reset {
		if _, err := tx.Exec(ctx, `TRUNCATE home_sections, payments, digital_keys, order_items, orders,
			sessions, users, offers, sellers, products, regions, platforms RESTART IDENTITY CASCADE`); err != nil {
			return Summary{}, err
		}
	} else {
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM products`).Scan(&n); err != nil {
			return Summary{}, err
		}
		if n > 0 {
			return Summary{}, ErrAlreadySeeded
		}
	}

	platformIDs, err := insertLookup(ctx, tx, "platforms", platformPairs())
	if err != nil {
		return Summary{}, err
	}
	regionIDs, err := insertLookup(ctx, tx, "regions", regionPairs())
	if err != nil {
		return Summary{}, err
	}

	sellerIDs := make([]int64, len(sellers))
	for i, s := range sellers {
		err := tx.QueryRow(ctx, `INSERT INTO sellers (slug, name, rating, sales_count, verified, joined_on)
			VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
			s.Slug, s.Name, s.Rating, s.Sales, s.Verified, s.JoinedOn).Scan(&sellerIDs[i])
		if err != nil {
			return Summary{}, fmt.Errorf("seller %s: %w", s.Slug, err)
		}
	}

	rng := mrand.New(mrand.NewPCG(rngSeed1, rngSeed2))
	for _, p := range products {
		hueA, hueB := coverHues(p.Title)
		var productID int64
		err := tx.QueryRow(ctx, `INSERT INTO products (slug, title, platform_id, region_id, developer, description,
				release_date, list_price_cents, cover_hue_a, cover_hue_b, seeded_sales_count, aliases)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
			ProductSlug(p.Title, p.Platform, p.Region), p.Title, platformIDs[p.Platform], regionIDs[p.Region],
			p.Developer, p.Description, p.Released, p.ListPrice, hueA, hueB, p.SalesCount,
			searchAliases[p.Title]).Scan(&productID)
		if err != nil {
			return Summary{}, fmt.Errorf("product %s: %w", p.Title, err)
		}
		if err := insertOffers(ctx, tx, vault, rng, productID, p.ListPrice, sellerIDs); err != nil {
			return Summary{}, fmt.Errorf("offers for %s: %w", p.Title, err)
		}
	}

	for _, s := range homeSections {
		if _, err := tx.Exec(ctx, `INSERT INTO home_sections (id, kind, title, position, config)
			VALUES ($1, $2, $3, $4, $5::jsonb)`, s.ID, s.Kind, s.Title, s.Position, s.Config); err != nil {
			return Summary{}, fmt.Errorf("home section %s: %w", s.ID, err)
		}
	}

	// An ordinary account for reviewers (documented in the README). Fake address, no special rights:
	// the schema has no roles, so it can do exactly what any signed-up user can.
	demoHash, err := auth.HashPassword(DemoPassword)
	if err != nil {
		return Summary{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3)`,
		DemoEmail, demoHash, DemoDisplayName); err != nil {
		return Summary{}, fmt.Errorf("demo user: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Summary{}, err
	}
	return Count(ctx, pool)
}

// insertOffers creates 2-4 offers from different sellers, priced below the list price,
// each with 1-8 keys. About one product in four gets an offer with a single key,
// so "last key" and sold-out behaviour can be demonstrated.
func insertOffers(ctx context.Context, tx pgx.Tx, vault *keyvault.Vault, rng *mrand.Rand,
	productID int64, listPrice int, sellerIDs []int64) error {
	n := 2 + rng.IntN(3)
	order := rng.Perm(len(sellerIDs))[:n]
	singleKeyOffer := -1
	if rng.IntN(4) == 0 {
		singleKeyOffer = rng.IntN(n)
	}
	for i, si := range order {
		discount := 0.05 + rng.Float64()*0.40 // 5% to 45% below list price
		price := int(float64(listPrice) * (1 - discount))
		price = price - price%10 + 9 // end prices in 9, like retail pricing
		if price >= listPrice {
			price = listPrice - 10
		}
		var offerID int64
		if err := tx.QueryRow(ctx, `INSERT INTO offers (product_id, seller_id, price_cents)
			VALUES ($1, $2, $3) RETURNING id`, productID, sellerIDs[si], price).Scan(&offerID); err != nil {
			return err
		}
		keys := 2 + rng.IntN(7)
		if i == singleKeyOffer {
			keys = 1
		}
		batch := &pgx.Batch{}
		for range keys {
			id := uuid.New()
			sealed, err := vault.Seal(id, NewKeyCode())
			if err != nil {
				return err
			}
			batch.Queue(`INSERT INTO digital_keys (id, offer_id, code_ciphertext) VALUES ($1, $2, $3)`, id, offerID, sealed)
		}
		if err := tx.SendBatch(ctx, batch).Close(); err != nil {
			return err
		}
	}
	return nil
}

func insertLookup(ctx context.Context, tx pgx.Tx, table string, rows [][2]string) (map[string]int16, error) {
	ids := map[string]int16{}
	for _, r := range rows {
		var id int16
		// table is one of two fixed names chosen in this file, never user input.
		if err := tx.QueryRow(ctx, `INSERT INTO `+table+` (slug, name) VALUES ($1, $2) RETURNING id`,
			r[0], r[1]).Scan(&id); err != nil {
			return nil, fmt.Errorf("%s %s: %w", table, r[0], err)
		}
		ids[r[0]] = id
	}
	return ids, nil
}

func platformPairs() [][2]string {
	out := make([][2]string, len(platforms))
	for i, p := range platforms {
		out[i] = [2]string{p.Slug, p.Name}
	}
	return out
}

func regionPairs() [][2]string {
	out := make([][2]string, len(regions))
	for i, r := range regions {
		out[i] = [2]string{r.Slug, r.Name}
	}
	return out
}

// Count reads row counts back from the database.
func Count(ctx context.Context, pool *pgxpool.Pool) (Summary, error) {
	var s Summary
	err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM platforms), (SELECT count(*) FROM regions), (SELECT count(*) FROM products),
		(SELECT count(*) FROM sellers), (SELECT count(*) FROM offers), (SELECT count(*) FROM digital_keys),
		(SELECT count(*) FROM (SELECT offer_id FROM digital_keys GROUP BY offer_id HAVING count(*) = 1) one),
		(SELECT count(*) FROM home_sections), (SELECT count(*) FROM users)`).Scan(
		&s.Platforms, &s.Regions, &s.Products, &s.Sellers, &s.Offers, &s.Keys, &s.SingleKeyOffers, &s.HomeSections, &s.Users)
	return s, err
}

// ProductSlug builds a URL slug such as "baldurs-gate-3-steam-global".
func ProductSlug(title, platform, region string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(strings.ReplaceAll(title, "'", "")) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	return strings.TrimSuffix(b.String(), "-") + "-" + platform + "-" + region
}

// coverHues derives two hues from the title, so a game keeps the same cover colours on every platform.
func coverHues(title string) (int, int) {
	h := fnv.New32a()
	h.Write([]byte(title))
	v := h.Sum32()
	a := int(v % 360)
	b := (a + 40 + int((v>>9)%80)) % 360
	return a, b
}

// keyAlphabet leaves out 0/O and 1/I so codes are easy to read and type.
const keyAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// NewKeyCode returns a random code in the form XXXXX-XXXXX-XXXXX. These are fake demo codes.
func NewKeyCode() string {
	buf := make([]byte, 15)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	var b strings.Builder
	for i, x := range buf {
		if i > 0 && i%5 == 0 {
			b.WriteByte('-')
		}
		b.WriteByte(keyAlphabet[int(x)%len(keyAlphabet)]) // 256 is a multiple of 32: no bias
	}
	return b.String()
}
