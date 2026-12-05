package seed

import (
	"context"
	"errors"
	"regexp"
	"testing"

	"github.com/google/uuid"

	"keyforge/internal/db"
	"keyforge/internal/keyvault"
	"keyforge/internal/testdb"
)

var codeFormat = regexp.MustCompile(`^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$`)

// Proves every migration can be applied to an empty database, fully rolled back, and applied again.
func TestMigrationsUpDownUp(t *testing.T) {
	pool, url := testdb.New(t) // already migrated up once
	ctx := context.Background()
	tables := func() int {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.tables
			WHERE table_schema = 'public' AND table_name <> 'goose_db_version'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if got := tables(); got != 12 {
		t.Fatalf("after first up: %d tables, want 12", got)
	}
	if err := db.Reset(ctx, url); err != nil {
		t.Fatal(err)
	}
	if got := tables(); got != 0 {
		t.Fatalf("after down: %d tables left, want 0", got)
	}
	if err := db.Migrate(ctx, url); err != nil {
		t.Fatal(err)
	}
	if got := tables(); got != 12 {
		t.Fatalf("after second up: %d tables, want 12", got)
	}
}

// Proves the seed creates the approved catalog shape and that every offer can actually be bought.
func TestSeedCreatesApprovedCatalog(t *testing.T) {
	pool, _ := testdb.New(t)
	ctx := context.Background()
	vault, _ := keyvault.New(keyvault.GenerateKey())
	sum, err := Run(ctx, pool, vault, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if sum.Products != 30 || sum.Platforms != 3 || sum.Regions != 2 || sum.Sellers != 5 || sum.HomeSections != 3 {
		t.Fatalf("unexpected counts: %+v", sum)
	}
	if sum.SingleKeyOffers < 3 {
		t.Errorf("only %d single-key offers; want at least 3 to demo last-key behaviour", sum.SingleKeyOffers)
	}

	var badOfferCount, offersWithoutKeys, overpriced, notAvailable int
	err = pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM products p WHERE (SELECT count(*) FROM offers o WHERE o.product_id = p.id AND o.active) NOT BETWEEN 2 AND 4),
		(SELECT count(*) FROM offers o WHERE NOT EXISTS (SELECT 1 FROM digital_keys k WHERE k.offer_id = o.id)),
		(SELECT count(*) FROM offers o JOIN products p ON p.id = o.product_id WHERE o.price_cents >= p.list_price_cents),
		(SELECT count(*) FROM digital_keys WHERE status <> 'available')`).
		Scan(&badOfferCount, &offersWithoutKeys, &overpriced, &notAvailable)
	if err != nil {
		t.Fatal(err)
	}
	if badOfferCount != 0 || offersWithoutKeys != 0 || overpriced != 0 || notAvailable != 0 {
		t.Fatalf("products without 2-4 offers: %d, offers without keys: %d, offers at or above list price: %d, keys not available: %d",
			badOfferCount, offersWithoutKeys, overpriced, notAvailable)
	}

	// The platform filter needs overlap: at least one title must exist on all three platforms.
	var onAll int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM (SELECT title FROM products GROUP BY title
		HAVING count(DISTINCT platform_id) = 3) t`).Scan(&onAll); err != nil {
		t.Fatal(err)
	}
	if onAll == 0 {
		t.Error("no title is available on all three platforms")
	}

	// The featured section must point at a real product, or the homepage block would be empty.
	var featuredExists bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM products p JOIN home_sections h
		ON h.kind = 'featured' AND p.slug = h.config->>'product_slug')`).Scan(&featuredExists); err != nil {
		t.Fatal(err)
	}
	if !featuredExists {
		t.Error("featured section points at a product slug that does not exist")
	}
}

// Proves key codes are stored only as ciphertext and decrypt to valid codes with the right master key.
func TestSeedStoresKeysEncrypted(t *testing.T) {
	pool, _ := testdb.New(t)
	ctx := context.Background()
	vault, _ := keyvault.New(keyvault.GenerateKey())
	if _, err := Run(ctx, pool, vault, Options{}); err != nil {
		t.Fatal(err)
	}
	other, _ := keyvault.New(keyvault.GenerateKey())

	rows, err := pool.Query(ctx, `SELECT id, code_ciphertext FROM digital_keys`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seen := map[string]bool{}
	n := 0
	for rows.Next() {
		var id uuid.UUID
		var sealed []byte
		if err := rows.Scan(&id, &sealed); err != nil {
			t.Fatal(err)
		}
		if regexp.MustCompile(`[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}`).Match(sealed) {
			t.Fatalf("key %s: stored bytes contain a readable code", id)
		}
		code, err := vault.Open(id, sealed)
		if err != nil || !codeFormat.MatchString(code) {
			t.Fatalf("key %s: decrypt gave %q, %v", id, code, err)
		}
		if seen[code] {
			t.Fatalf("duplicate code generated")
		}
		seen[code] = true
		if _, err := other.Open(id, sealed); err == nil {
			t.Fatalf("key %s opened with the wrong master key", id)
		}
		n++
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if n == 0 {
		t.Fatal("no keys seeded")
	}
}

// Proves seeding twice does not silently duplicate or wipe data, and that an explicit reset replaces it.
func TestSeedRefusesToOverwriteWithoutReset(t *testing.T) {
	pool, _ := testdb.New(t)
	ctx := context.Background()
	vault, _ := keyvault.New(keyvault.GenerateKey())
	first, err := Run(ctx, pool, vault, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Run(ctx, pool, vault, Options{}); !errors.Is(err, ErrAlreadySeeded) {
		t.Fatalf("second run without reset: err = %v, want ErrAlreadySeeded", err)
	}
	if again, _ := Count(ctx, pool); again != first {
		t.Fatalf("counts changed after refused run: %+v vs %+v", again, first)
	}
	reset, err := Run(ctx, pool, vault, Options{Reset: true})
	if err != nil {
		t.Fatal(err)
	}
	// Offer layout is deterministic, so a reset reproduces the same shape.
	if reset != first {
		t.Fatalf("reset produced different counts: %+v vs %+v", reset, first)
	}
}

func TestProductSlug(t *testing.T) {
	cases := map[[3]string]string{
		{"Baldur's Gate 3", "steam", "global"}:                  "baldurs-gate-3-steam-global",
		{"Sekiro: Shadows Die Twice", "steam", "global"}:        "sekiro-shadows-die-twice-steam-global",
		{"Marvel's Spider-Man 2", "playstation", "europe"}:      "marvels-spider-man-2-playstation-europe",
		{"The Witcher 3: Wild Hunt Complete Edition", "x", "y"}: "the-witcher-3-wild-hunt-complete-edition-x-y",
	}
	for in, want := range cases {
		if got := ProductSlug(in[0], in[1], in[2]); got != want {
			t.Errorf("ProductSlug(%q) = %q, want %q", in[0], got, want)
		}
	}
}
