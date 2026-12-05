// Package catalog answers read-only questions about products: listing with filters and sorting,
// typo-tolerant search, and product details with seller offers. It never reads key codes.
package catalog

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrNotFound = errors.New("catalog: not found")

type Store struct {
	db *pgxpool.Pool
}

func NewStore(db *pgxpool.Pool) *Store { return &Store{db: db} }

type Ref struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
}

type Cover struct {
	HueA int `json:"hue_a"`
	HueB int `json:"hue_b"`
}

// ProductSummary is what product cards show. Prices only count offers that still have keys.
type ProductSummary struct {
	Slug            string `json:"slug"`
	Title           string `json:"title"`
	Platform        Ref    `json:"platform"`
	Region          Ref    `json:"region"`
	Cover           Cover  `json:"cover"`
	ReleaseDate     string `json:"release_date"`
	ListPriceCents  int    `json:"list_price_cents"`
	FromPriceCents  *int   `json:"from_price_cents"` // cheapest in-stock offer; null when sold out
	DiscountPercent *int   `json:"discount_percent"` // from price vs list price; null when sold out
	OfferCount      int    `json:"offer_count"`      // offers with at least one key left
	InStock         bool   `json:"in_stock"`
}

type Seller struct {
	Slug       string  `json:"slug"`
	Name       string  `json:"name"`
	Rating     float64 `json:"rating"`
	SalesCount int     `json:"sales_count"`
	Verified   bool    `json:"verified"`
}

type Offer struct {
	ID         int64  `json:"id"`
	Seller     Seller `json:"seller"`
	PriceCents int    `json:"price_cents"`
	Stock      int    `json:"stock"`
	InStock    bool   `json:"in_stock"`
}

type ProductDetail struct {
	ProductSummary
	Developer   string           `json:"developer"`
	Description string           `json:"description"`
	Offers      []Offer          `json:"offers"`   // in-stock first, then cheapest first
	Editions    []ProductSummary `json:"editions"` // the same game on other platforms or regions
}

// ---------- listing ----------

// Sort names accepted by the API. Each maps to a fixed ORDER BY clause below; user input never
// reaches the SQL text.
const (
	SortRelevance = "relevance"
	SortPopular   = "popular"
	SortPriceAsc  = "price_asc"
	SortPriceDesc = "price_desc"
	SortDiscount  = "discount"
	SortNewest    = "newest"
)

var orderBy = map[string]string{
	SortRelevance: "score DESC, popularity DESC, id",
	SortPopular:   "popularity DESC, id",
	SortPriceAsc:  "from_price ASC, id",
	SortPriceDesc: "from_price DESC, id",
	SortDiscount:  "discount_ratio DESC, id",
	SortNewest:    "release_date DESC, id",
}

// ValidSort reports whether s is an accepted sort name.
func ValidSort(s string) bool { _, ok := orderBy[s]; return ok }

// SortNames lists accepted sort names, for the filters endpoint.
func SortNames() []string {
	return []string{SortRelevance, SortPopular, SortPriceAsc, SortPriceDesc, SortDiscount, SortNewest}
}

type ListParams struct {
	Query       string   // normalised, see Normalize
	Words       []string // words of Query
	Platforms   []string // platform slugs; empty means all
	Regions     []string // region slugs; empty means all
	PriceMin    *int     // cents, applied to the from price
	PriceMax    *int
	InStockOnly bool
	Sort        string
	Page        int // 1-based
	PageSize    int
}

type ListResult struct {
	Items    []ProductSummary `json:"items"`
	Total    int              `json:"total"`
	Page     int              `json:"page"`
	PageSize int              `json:"page_size"`
	Sort     string           `json:"sort"`
	Query    string           `json:"query"`
}

// baseCTE computes, per product, the cheapest in-stock offer, the number of in-stock offers and
// popularity (seeded recent sales + units in paid orders from the last 30 days).
// At this catalog size the aggregate over digital_keys is cheap; a large catalog would keep a
// stock counter per offer instead.
const baseCTE = `
WITH stock AS (
    SELECT offer_id, count(*) AS available
    FROM digital_keys WHERE status = 'available' GROUP BY offer_id
), offer_stats AS (
    SELECT o.product_id,
           min(o.price_cents) FILTER (WHERE s.available > 0) AS from_price,
           count(*) FILTER (WHERE s.available > 0) AS offers_in_stock
    FROM offers o LEFT JOIN stock s ON s.offer_id = o.id
    WHERE o.active GROUP BY o.product_id
), sales AS (
    SELECT oi.product_id, sum(oi.quantity) AS units
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.status = 'paid' AND o.paid_at > now() - interval '30 days'
    GROUP BY oi.product_id
), base AS (
    SELECT p.id, p.slug, p.title, p.search_text, p.developer, p.description,
           pl.slug AS platform_slug, pl.name AS platform_name,
           r.slug AS region_slug, r.name AS region_name,
           p.cover_hue_a, p.cover_hue_b, p.release_date, p.list_price_cents,
           os.from_price, coalesce(os.offers_in_stock, 0) AS offers_in_stock,
           (p.list_price_cents - os.from_price)::float8 / p.list_price_cents AS discount_ratio,
           p.seeded_sales_count + coalesce(sa.units, 0) AS popularity
    FROM products p
    JOIN platforms pl ON pl.id = p.platform_id
    JOIN regions r ON r.id = p.region_id
    LEFT JOIN offer_stats os ON os.product_id = p.id
    LEFT JOIN sales sa ON sa.product_id = p.id
)`

const summaryColumns = `slug, title, platform_slug, platform_name, region_slug, region_name,
    cover_hue_a, cover_hue_b, release_date, list_price_cents, from_price, offers_in_stock`

// Search rules (measured against the seeded titles; see docs/decisions.md):
//   - each query word gets a score: 1 when it starts a title word (required for words of 1-2
//     characters, "re" -> "resident") or, for longer words, appears in the title; otherwise its
//     pg_trgm word_similarity ("witchr" -> 0.71, "eldn" -> 0.60, "rng" -> 0.29, "xyz" -> 0);
//   - a product matches when EVERY word scores at least 0.25 and at least one word scores 0.5.
//     So "eldn rng" finds Elden Ring (0.60 and 0.29), but "elden xyz" finds nothing, because an
//     unrelated word rules the match out instead of being ignored;
//   - relevance = average word score, plus a bonus when the whole query starts the title (0.5)
//     or appears in it (0.25).
const wordScore = `CASE WHEN length(w) < 3 THEN (CASE WHEN search_text ~ ('(^| )' || w) THEN 1.0 ELSE 0.0 END)
             WHEN search_text LIKE '%' || w || '%' THEN 1.0
             ELSE word_similarity(w, search_text) END`

const searchMatch = `(coalesce(cardinality($1::text[]), 0) = 0 OR (
    SELECT min(` + wordScore + `) >= 0.25 AND max(` + wordScore + `) >= 0.5 FROM unnest($1::text[]) w))`

const searchScore = `CASE WHEN coalesce(cardinality($1::text[]), 0) = 0 THEN 0 ELSE
    (SELECT avg(` + wordScore + `) FROM unnest($1::text[]) w)
    + CASE WHEN search_text LIKE $2 || '%' THEN 0.5 WHEN search_text LIKE '%' || $2 || '%' THEN 0.25 ELSE 0 END
END`

// List returns one page of products. Sold-out products always come after products in stock.
func (s *Store) List(ctx context.Context, p ListParams) (ListResult, error) {
	order, ok := orderBy[p.Sort]
	if !ok {
		return ListResult{}, fmt.Errorf("catalog: unknown sort %q", p.Sort)
	}
	// Query words only contain [a-z0-9] after Normalize, so LIKE wildcards and regex
	// metacharacters cannot appear in them; they are still passed as bind parameters.
	sql := baseCTE + `
SELECT ` + summaryColumns + `, count(*) OVER () AS total
FROM (SELECT *, ` + searchScore + ` AS score FROM base) b
WHERE ` + searchMatch + `
  AND (coalesce(cardinality($3::text[]), 0) = 0 OR platform_slug = ANY($3))
  AND (coalesce(cardinality($4::text[]), 0) = 0 OR region_slug = ANY($4))
  AND ($5::int IS NULL OR from_price >= $5)
  AND ($6::int IS NULL OR from_price <= $6)
  AND (NOT $7 OR from_price IS NOT NULL)
ORDER BY (from_price IS NULL), ` + order + `
LIMIT $8 OFFSET $9`

	rows, err := s.db.Query(ctx, sql, p.Words, p.Query, p.Platforms, p.Regions, p.PriceMin, p.PriceMax,
		p.InStockOnly, p.PageSize, (p.Page-1)*p.PageSize)
	if err != nil {
		return ListResult{}, err
	}
	res := ListResult{Items: []ProductSummary{}, Page: p.Page, PageSize: p.PageSize, Sort: p.Sort, Query: p.Query}
	for rows.Next() {
		var ps ProductSummary
		if err := scanSummary(rows, &ps, &res.Total); err != nil {
			return ListResult{}, err
		}
		res.Items = append(res.Items, ps)
	}
	if err := rows.Err(); err != nil {
		return ListResult{}, err
	}
	if len(res.Items) == 0 && p.Page > 1 {
		// count(*) OVER () is not returned for an empty page; count separately so total stays right.
		p2 := p
		p2.Page, p2.PageSize = 1, 1
		first, err := s.List(ctx, p2)
		if err != nil {
			return ListResult{}, err
		}
		res.Total = first.Total
	}
	return res, nil
}

func scanSummary(rows pgx.Row, ps *ProductSummary, extra ...any) error {
	var released time.Time
	var fromPrice *int
	dest := []any{&ps.Slug, &ps.Title, &ps.Platform.Slug, &ps.Platform.Name, &ps.Region.Slug, &ps.Region.Name,
		&ps.Cover.HueA, &ps.Cover.HueB, &released, &ps.ListPriceCents, &fromPrice, &ps.OfferCount}
	if err := rows.Scan(append(dest, extra...)...); err != nil {
		return err
	}
	ps.ReleaseDate = released.Format("2006-01-02")
	ps.FromPriceCents = fromPrice
	ps.InStock = fromPrice != nil
	if fromPrice != nil {
		d := int(float64(ps.ListPriceCents-*fromPrice)*100/float64(ps.ListPriceCents) + 0.5)
		ps.DiscountPercent = &d
	}
	return nil
}

// ---------- product detail ----------

func (s *Store) Product(ctx context.Context, slug string) (ProductDetail, error) {
	var d ProductDetail
	var id int64
	row := s.db.QueryRow(ctx, baseCTE+`
SELECT `+summaryColumns+`, id, developer, description FROM base WHERE slug = $1`, slug)
	if err := scanSummary(row, &d.ProductSummary, &id, &d.Developer, &d.Description); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return d, ErrNotFound
		}
		return d, err
	}

	rows, err := s.db.Query(ctx, `
SELECT o.id, se.slug, se.name, se.rating::float8, se.sales_count, se.verified, o.price_cents,
       (SELECT count(*) FROM digital_keys k WHERE k.offer_id = o.id AND k.status = 'available') AS stock
FROM offers o JOIN sellers se ON se.id = o.seller_id
WHERE o.product_id = $1 AND o.active
ORDER BY (SELECT count(*) = 0 FROM digital_keys k WHERE k.offer_id = o.id AND k.status = 'available'),
         o.price_cents, o.id`, id)
	if err != nil {
		return d, err
	}
	d.Offers = []Offer{}
	for rows.Next() {
		var o Offer
		if err := rows.Scan(&o.ID, &o.Seller.Slug, &o.Seller.Name, &o.Seller.Rating, &o.Seller.SalesCount,
			&o.Seller.Verified, &o.PriceCents, &o.Stock); err != nil {
			return d, err
		}
		o.InStock = o.Stock > 0
		d.Offers = append(d.Offers, o)
	}
	if err := rows.Err(); err != nil {
		return d, err
	}

	erows, err := s.db.Query(ctx, baseCTE+`
SELECT `+summaryColumns+` FROM base WHERE title = $1 AND slug <> $2 ORDER BY platform_slug, region_slug`,
		d.Title, d.Slug)
	if err != nil {
		return d, err
	}
	d.Editions = []ProductSummary{}
	for erows.Next() {
		var e ProductSummary
		if err := scanSummary(erows, &e); err != nil {
			return d, err
		}
		d.Editions = append(d.Editions, e)
	}
	return d, erows.Err()
}

// ---------- filter options ----------

type FilterOption struct {
	Slug         string `json:"slug"`
	Name         string `json:"name"`
	ProductCount int    `json:"product_count"`
}

type Filters struct {
	Platforms     []FilterOption `json:"platforms"`
	Regions       []FilterOption `json:"regions"`
	PriceMinCents int            `json:"price_min_cents"`
	PriceMaxCents int            `json:"price_max_cents"`
	Sorts         []string       `json:"sorts"`
}

// Filters returns the options the store page offers, so the frontend does not hardcode platforms.
// facetSQL counts matching products per platform and per region. Every count follows the
// search, price and stock filters; platform counts also follow the region filter and region counts
// the platform filter, but neither follows its own, so the other choices in a group stay visible.
// Parameters are numbered as in List.
const facetSQL = baseCTE + `,
matched AS (
    SELECT platform_slug, region_slug
    FROM (SELECT *, ` + searchScore + ` AS score FROM base) b
    WHERE ` + searchMatch + `
      AND ($5::int IS NULL OR from_price >= $5)
      AND ($6::int IS NULL OR from_price <= $6)
      AND (NOT $7 OR from_price IS NOT NULL)
)
SELECT 'platform', t.id, t.slug, t.name, (SELECT count(*) FROM matched m WHERE m.platform_slug = t.slug
        AND (coalesce(cardinality($4::text[]), 0) = 0 OR m.region_slug = ANY($4)))
FROM platforms t
UNION ALL
SELECT 'region', t.id, t.slug, t.name, (SELECT count(*) FROM matched m WHERE m.region_slug = t.slug
        AND (coalesce(cardinality($3::text[]), 0) = 0 OR m.platform_slug = ANY($3)))
FROM regions t
ORDER BY 1, 2`

// Filters lists the filter options with product counts for the current search and filters in p
// (sort and page are ignored), plus the price range of all active offers.
func (s *Store) Filters(ctx context.Context, p ListParams) (Filters, error) {
	f := Filters{Sorts: SortNames(), Platforms: []FilterOption{}, Regions: []FilterOption{}}
	rows, err := s.db.Query(ctx, facetSQL, p.Words, p.Query, p.Platforms, p.Regions, p.PriceMin, p.PriceMax, p.InStockOnly)
	if err != nil {
		return f, err
	}
	for rows.Next() {
		var kind string
		var id int
		var o FilterOption
		if err := rows.Scan(&kind, &id, &o.Slug, &o.Name, &o.ProductCount); err != nil {
			rows.Close()
			return f, err
		}
		if kind == "platform" {
			f.Platforms = append(f.Platforms, o)
		} else {
			f.Regions = append(f.Regions, o)
		}
	}
	if err := rows.Err(); err != nil {
		return f, err
	}
	err = s.db.QueryRow(ctx, `SELECT coalesce(min(price_cents), 0), coalesce(max(price_cents), 0)
		FROM offers WHERE active`).Scan(&f.PriceMinCents, &f.PriceMaxCents)
	return f, err
}

// ---------- query normalisation ----------

const MaxQueryRunes = 64
const maxWords = 6

// Normalize lower-cases a search query and turns every run of characters other than a-z and 0-9
// into one space, mirroring products.search_text. It returns the normalised query and its words
// (at most six). Example: "  Baldur's   GATE " -> "baldur s gate", [baldur s gate].
func Normalize(raw string) (string, []string) {
	var b strings.Builder
	space := true
	for _, r := range strings.ToLower(raw) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			space = false
		} else if !space {
			b.WriteByte(' ')
			space = true
		}
	}
	q := strings.TrimSpace(b.String())
	if q == "" {
		return "", []string{}
	}
	words := strings.Fields(q)
	if len(words) > maxWords {
		words = words[:maxWords]
		q = strings.Join(words, " ")
	}
	return q, words
}
