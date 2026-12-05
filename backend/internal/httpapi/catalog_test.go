package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/catalog"
	"keyforge/internal/keyvault"
	"keyforge/internal/payment"
	"keyforge/internal/seed"
	"keyforge/internal/testdb"
)

// newTestAPI starts the real router against a fresh, seeded database.
func newTestAPI(t *testing.T) (*httptest.Server, *pgxpool.Pool) {
	t.Helper()
	srv, pool, _ := newTestServer(t)
	return srv, pool
}

// newTestServer also returns the Server, for tests that control its clock.
func newTestServer(t *testing.T) (*httptest.Server, *pgxpool.Pool, *Server) {
	t.Helper()
	pool, _ := testdb.New(t)
	vault, err := keyvault.New(keyvault.GenerateKey())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := seed.Run(context.Background(), pool, vault, seed.Options{}); err != nil {
		t.Fatal(err)
	}
	api := New(pool, Options{AppOrigin: testOrigin, Vault: vault, Payment: payment.Simulated{}})
	srv := httptest.NewServer(api.Routes())
	t.Cleanup(srv.Close)
	return srv, pool, api
}

// get fetches path, checks the status, and decodes the JSON body into out (if not nil).
func get(t *testing.T, srv *httptest.Server, path string, wantStatus int, out any) []byte {
	t.Helper()
	res, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var body json.RawMessage
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("GET %s: body is not JSON: %v", path, err)
	}
	if res.StatusCode != wantStatus {
		t.Fatalf("GET %s: status %d, want %d; body %s", path, res.StatusCode, wantStatus, body)
	}
	if out != nil {
		if err := json.Unmarshal(body, out); err != nil {
			t.Fatal(err)
		}
	}
	return body
}

func list(t *testing.T, srv *httptest.Server, query string) catalog.ListResult {
	t.Helper()
	var res catalog.ListResult
	get(t, srv, "/api/products?"+query, http.StatusOK, &res)
	return res
}

func mustExec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

// Proves platform, region and price filters narrow results correctly, alone and combined.
func TestStoreFilters(t *testing.T) {
	srv, _ := newTestAPI(t)
	cases := []struct {
		query     string
		wantTotal int
		check     func(catalog.ProductSummary) bool
	}{
		{"platform=xbox", 5, func(p catalog.ProductSummary) bool { return p.Platform.Slug == "xbox" }},
		{"region=europe", 15, func(p catalog.ProductSummary) bool { return p.Region.Slug == "europe" }},
		{"region=global", 15, func(p catalog.ProductSummary) bool { return p.Region.Slug == "global" }},
		{"platform=playstation&region=global", 2, func(p catalog.ProductSummary) bool {
			return p.Platform.Slug == "playstation" && p.Region.Slug == "global"
		}},
		{"platform=steam&platform=xbox", 25, func(p catalog.ProductSummary) bool { return p.Platform.Slug != "playstation" }},
		{"platform=nintendo", 0, nil},
		{"price_min=2000&price_max=4000", -1, func(p catalog.ProductSummary) bool {
			return p.FromPriceCents != nil && *p.FromPriceCents >= 2000 && *p.FromPriceCents <= 4000
		}},
	}
	for _, c := range cases {
		t.Run(c.query, func(t *testing.T) {
			res := list(t, srv, c.query+"&page_size=48")
			if c.wantTotal >= 0 && res.Total != c.wantTotal {
				t.Fatalf("total %d, want %d", res.Total, c.wantTotal)
			}
			if c.wantTotal < 0 && res.Total == 0 {
				t.Fatal("price range returned nothing")
			}
			if len(res.Items) != res.Total {
				t.Fatalf("%d items for total %d", len(res.Items), res.Total)
			}
			for _, p := range res.Items {
				if c.check != nil && !c.check(p) {
					t.Errorf("%s does not satisfy the filter", p.Slug)
				}
			}
		})
	}
}

// Proves every sort option orders the full catalog as named.
func TestStoreSorting(t *testing.T) {
	srv, _ := newTestAPI(t)
	price := func(p catalog.ProductSummary) int { return *p.FromPriceCents }
	cases := map[string]func(a, b catalog.ProductSummary) bool{ // must hold for each neighbouring pair
		"price_asc":  func(a, b catalog.ProductSummary) bool { return price(a) <= price(b) },
		"price_desc": func(a, b catalog.ProductSummary) bool { return price(a) >= price(b) },
		"discount":   func(a, b catalog.ProductSummary) bool { return *a.DiscountPercent >= *b.DiscountPercent },
		"newest":     func(a, b catalog.ProductSummary) bool { return a.ReleaseDate >= b.ReleaseDate },
	}
	for sort, ok := range cases {
		res := list(t, srv, "page_size=48&sort="+sort)
		if res.Total != 30 || res.Sort != sort {
			t.Fatalf("%s: total %d sort %q", sort, res.Total, res.Sort)
		}
		for i := 1; i < len(res.Items); i++ {
			if !ok(res.Items[i-1], res.Items[i]) {
				t.Errorf("%s: %s placed before %s", sort, res.Items[i-1].Slug, res.Items[i].Slug)
			}
		}
	}
	if res := list(t, srv, ""); res.Sort != "popular" {
		t.Errorf("default sort without a query = %q, want popular", res.Sort)
	}
	if res := list(t, srv, "q=elden"); res.Sort != "relevance" {
		t.Errorf("default sort with a query = %q, want relevance", res.Sort)
	}
}

// Proves pages do not overlap or skip products, and the total stays correct past the last page.
func TestStorePagination(t *testing.T) {
	srv, _ := newTestAPI(t)
	seen := map[string]bool{}
	for page := 1; page <= 3; page++ {
		res := list(t, srv, "page_size=10&page="+string(rune('0'+page)))
		if res.Total != 30 || len(res.Items) != 10 {
			t.Fatalf("page %d: total %d, %d items", page, res.Total, len(res.Items))
		}
		for _, p := range res.Items {
			if seen[p.Slug] {
				t.Fatalf("%s appears on two pages", p.Slug)
			}
			seen[p.Slug] = true
		}
	}
	if res := list(t, srv, "page_size=10&page=4"); len(res.Items) != 0 || res.Total != 30 {
		t.Fatalf("page past the end: %d items, total %d", len(res.Items), res.Total)
	}
}

// Proves invalid input is rejected with a field error instead of being ignored or reaching SQL.
func TestStoreRejectsInvalidParams(t *testing.T) {
	srv, _ := newTestAPI(t)
	cases := map[string]string{ // query -> field that must be reported
		"q=" + strings.Repeat("a", 65): "q",
		"page=0":                       "page",
		"page_size=49":                 "page_size",
		"price_min=-1":                 "price_min",
		"price_min=500&price_max=100":  "price_min",
		"sort=" + url.QueryEscape("title;DROP TABLE products"):  "sort",
		"platform=" + url.QueryEscape("steam' OR '1'='1"):       "platform",
		"region=a&region=b&region=c&region=d&region=e&region=f": "region",
	}
	for query, field := range cases {
		var body struct {
			Error struct {
				Code   string            `json:"code"`
				Fields map[string]string `json:"fields"`
			} `json:"error"`
		}
		get(t, srv, "/api/products?"+query, http.StatusBadRequest, &body)
		if body.Error.Code != "invalid_request" || body.Error.Fields[field] == "" {
			t.Errorf("%s: want field error on %q, got %+v", query, field, body.Error)
		}
	}
}

// Proves search copes with typos, partial names, punctuation and spacing, ranking the intended game first.
func TestSearchHandlesTyposAndPartialNames(t *testing.T) {
	srv, _ := newTestAPI(t)
	cases := map[string]string{ // query -> expected first result
		"witchr":           "The Witcher 3: Wild Hunt Complete Edition",
		"cyberpnk":         "Cyberpunk 2077",
		"eldn rng":         "Elden Ring",
		"sekro":            "Sekiro: Shadows Die Twice",
		"spiderman":        "Marvel's Spider-Man 2",
		"baldur":           "Baldur's Gate 3",
		"forza horizn":     "Forza Horizon 5",
		"hollow":           "Hollow Knight",
		"  RED   dead!!  ": "Red Dead Redemption 2",
		"hogwart":          "Hogwarts Legacy",
	}
	for q, want := range cases {
		res := list(t, srv, "q="+url.QueryEscape(q))
		if len(res.Items) == 0 || res.Items[0].Title != want {
			got := "nothing"
			if len(res.Items) > 0 {
				got = res.Items[0].Title
			}
			t.Errorf("q=%q: first result %s, want %s", q, got, want)
		}
	}
	if res := list(t, srv, "q=zzqxv"); res.Total != 0 {
		t.Errorf("nonsense query returned %d results", res.Total)
	}

	// One valid word plus an unrelated word must not match on the valid word alone:
	// showing Elden Ring for "elden xyz" would claim a match the user did not ask for.
	// ("forza horizn" may still list Horizon Forbidden West second: "forza" and "forbidden" share
	// trigrams and score 0.50, the same as the real typo "sekro" -> "sekiro". That is a related
	// word, not an unrelated one; the typo table above checks Forza Horizon 5 ranks first.)
	exact := map[string][]string{ // query -> the complete, exact list of expected titles
		"elden xyz":     {},
		"witcher pizza": {},
		"cyberpunk qqq": {},
		// Common abbreviation, matched through the product's search aliases.
		"gta": {"Grand Theft Auto V"},
	}
	for _, q := range []string{"gta 5", "GTA V", "gtav"} {
		res := list(t, srv, "q="+url.QueryEscape(q))
		if len(res.Items) == 0 || res.Items[0].Title != "Grand Theft Auto V" {
			t.Errorf("q=%q: Grand Theft Auto V not first: %+v", q, res.Items)
		}
	}
	for q, want := range exact {
		res := list(t, srv, "q="+url.QueryEscape(q))
		var got []string
		for _, p := range res.Items {
			got = append(got, p.Title)
		}
		if strings.Join(got, "|") != strings.Join(want, "|") {
			t.Errorf("q=%q: got %q, want exactly %q", q, got, want)
		}
	}

	var sug struct {
		Items []struct{ Title string } `json:"items"`
	}
	get(t, srv, "/api/search/suggest?q=cyberpnk", http.StatusOK, &sug)
	if len(sug.Items) == 0 || sug.Items[0].Title != "Cyberpunk 2077" {
		t.Errorf("suggest cyberpnk: %+v", sug.Items)
	}
	get(t, srv, "/api/search/suggest?q=c", http.StatusOK, &sug)
	if len(sug.Items) != 0 {
		t.Errorf("one-letter suggest returned %d items, want 0", len(sug.Items))
	}
}

// Proves a product with no buyable offers stays visible but marked sold out, sorts last,
// and is left out of price filters and the homepage lists.
func TestSoldOutProducts(t *testing.T) {
	srv, pool := newTestAPI(t)
	mustExec(t, pool, `UPDATE offers SET active = false
		WHERE product_id = (SELECT id FROM products WHERE slug = 'stardew-valley-steam-global')`)

	res := list(t, srv, "page_size=48")
	last := res.Items[len(res.Items)-1]
	if last.Slug != "stardew-valley-steam-global" || last.InStock || last.FromPriceCents != nil {
		t.Fatalf("sold-out product not last or not marked: %+v", last)
	}
	for _, q := range []string{"price_min=0", "in_stock=true"} {
		for _, p := range list(t, srv, q+"&page_size=48").Items {
			if p.Slug == "stardew-valley-steam-global" {
				t.Errorf("%s still includes the sold-out product", q)
			}
		}
	}
	var sec struct {
		Data struct{ Products []catalog.ProductSummary } `json:"data"`
	}
	get(t, srv, "/api/home/sections/best-sellers", http.StatusOK, &sec)
	for _, p := range sec.Data.Products {
		if p.Slug == "stardew-valley-steam-global" {
			t.Error("best sellers shows a product that cannot be bought")
		}
	}
}

// Proves the product page lists offers cheapest-first, reports the right from price and editions,
// and that unknown or malformed slugs are 404.
func TestProductDetail(t *testing.T) {
	srv, _ := newTestAPI(t)
	var d catalog.ProductDetail
	get(t, srv, "/api/products/elden-ring-steam-global", http.StatusOK, &d)
	if len(d.Offers) < 2 {
		t.Fatalf("%d offers", len(d.Offers))
	}
	for i := 1; i < len(d.Offers); i++ {
		if d.Offers[i-1].PriceCents > d.Offers[i].PriceCents {
			t.Errorf("offers not sorted by price: %d before %d", d.Offers[i-1].PriceCents, d.Offers[i].PriceCents)
		}
	}
	if *d.FromPriceCents != d.Offers[0].PriceCents {
		t.Errorf("from price %d, cheapest offer %d", *d.FromPriceCents, d.Offers[0].PriceCents)
	}
	if len(d.Editions) != 2 {
		t.Errorf("Elden Ring editions = %d, want 2 (PlayStation and Xbox)", len(d.Editions))
	}
	get(t, srv, "/api/products/no-such-game", http.StatusNotFound, nil)
	get(t, srv, "/api/products/"+url.PathEscape("Elden Ring"), http.StatusNotFound, nil)
}

// Proves no catalog or homepage response carries key material, for every product.
func TestCatalogResponsesContainNoKeyMaterial(t *testing.T) {
	srv, pool := newTestAPI(t)
	paths := []string{"/api/products?page_size=48", "/api/search/suggest?q=elden", "/api/catalog/filters",
		"/api/home", "/api/home/sections/featured", "/api/home/sections/best-sellers", "/api/home/sections/deals"}
	rows, err := pool.Query(context.Background(), `SELECT slug FROM products`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var slug string
		_ = rows.Scan(&slug)
		paths = append(paths, "/api/products/"+slug)
	}
	rows.Close()

	codeLike := regexp.MustCompile(`[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}`)
	forbiddenKey := regexp.MustCompile(`"[a-z_]*(code|cipher|key_id)[a-z_]*"\s*:`)
	for _, p := range paths {
		body := get(t, srv, p, http.StatusOK, nil)
		if codeLike.Match(body) || forbiddenKey.Match(body) {
			t.Errorf("%s exposes key material: %s", p, body)
		}
	}
}

// Proves the homepage is driven by the home_sections table: order, titles and visibility come
// from the database, and one broken section does not affect the others.
func TestHomeSectionsAreDataDriven(t *testing.T) {
	srv, pool := newTestAPI(t)
	type layout struct {
		Sections []struct{ ID, Kind, Title string } `json:"sections"`
	}
	var l layout
	get(t, srv, "/api/home", http.StatusOK, &l)
	if len(l.Sections) != 3 || l.Sections[0].ID != "featured" || l.Sections[2].ID != "deals" {
		t.Fatalf("layout %+v", l.Sections)
	}

	var deals struct {
		Kind string
		Data struct{ Products []catalog.ProductSummary } `json:"data"`
	}
	get(t, srv, "/api/home/sections/deals", http.StatusOK, &deals)
	var limit int
	if err := pool.QueryRow(context.Background(), `SELECT (config->>'limit')::int FROM home_sections WHERE id = 'deals'`).Scan(&limit); err != nil {
		t.Fatal(err)
	}
	if deals.Kind != "deals" || limit < 2 || len(deals.Data.Products) != limit {
		t.Fatalf("deals: kind %q, %d products, configured limit %d", deals.Kind, len(deals.Data.Products), limit)
	}
	for i := 1; i < len(deals.Data.Products); i++ {
		if *deals.Data.Products[i-1].DiscountPercent < *deals.Data.Products[i].DiscountPercent {
			t.Error("deals not sorted by discount")
		}
	}

	// Reorder, retitle and hide sections in the database only.
	mustExec(t, pool, `UPDATE home_sections SET position = 1, title = 'Weekend deals' WHERE id = 'deals'`)
	mustExec(t, pool, `UPDATE home_sections SET enabled = false WHERE id = 'best-sellers'`)
	get(t, srv, "/api/home", http.StatusOK, &l)
	if len(l.Sections) != 2 || l.Sections[0].ID != "deals" || l.Sections[0].Title != "Weekend deals" {
		t.Fatalf("layout after database change: %+v", l.Sections)
	}
	get(t, srv, "/api/home/sections/best-sellers", http.StatusNotFound, nil)

	// Break the featured section's config: only that section fails.
	mustExec(t, pool, `UPDATE home_sections SET config = '{"product_slug": "deleted-game"}' WHERE id = 'featured'`)
	get(t, srv, "/api/home/sections/featured", http.StatusServiceUnavailable, nil)
	get(t, srv, "/api/home/sections/deals", http.StatusOK, nil)
	get(t, srv, "/api/home", http.StatusOK, &l)
	if len(l.Sections) != 2 {
		t.Errorf("a broken section changed the layout: %+v", l.Sections)
	}
}

// Proves best sellers responds to real paid orders, and ignores failed ones.
func TestBestSellersFollowPaidOrders(t *testing.T) {
	srv, pool := newTestAPI(t)
	ctx := context.Background()
	top := func() []catalog.ProductSummary {
		var sec struct {
			Data struct{ Products []catalog.ProductSummary } `json:"data"`
		}
		get(t, srv, "/api/home/sections/best-sellers", http.StatusOK, &sec)
		return sec.Data.Products
	}
	contains := func(ps []catalog.ProductSummary, slug string) bool {
		for _, p := range ps {
			if p.Slug == slug {
				return true
			}
		}
		return false
	}

	// The least popular product, and how many units it needs to overtake the last place shown
	// (the section's configured limit).
	var target string
	var gap int
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT slug FROM products ORDER BY seeded_sales_count, id LIMIT 1),
		(SELECT seeded_sales_count FROM products ORDER BY seeded_sales_count DESC, id LIMIT 1
		   OFFSET (SELECT (config->>'limit')::int - 1 FROM home_sections WHERE id = 'best-sellers'))
		 - (SELECT min(seeded_sales_count) FROM products) + 1`).Scan(&target, &gap); err != nil {
		t.Fatal(err)
	}
	if contains(top(), target) {
		t.Fatalf("%s already in best sellers", target)
	}

	var userID string
	if err := pool.QueryRow(ctx, `INSERT INTO users (email, password_hash, display_name)
		VALUES ('fan@example.com', 'x', 'Fan') RETURNING id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	addOrder := func(status string, n int) {
		paidAt := "NULL"
		if status == "paid" {
			paidAt = "now()"
		}
		var orderID string
		if err := pool.QueryRow(ctx, `INSERT INTO orders (user_id, status, total_cents, idempotency_key, paid_at)
			VALUES ($1, $2, 0, 'test-'||gen_random_uuid(), `+paidAt+`) RETURNING id`, userID, status).Scan(&orderID); err != nil {
			t.Fatal(err)
		}
		mustExec(t, pool, `INSERT INTO order_items (order_id, offer_id, product_id, product_title, platform_name,
				region_name, seller_name, unit_price_cents, quantity)
			SELECT $1, o.id, p.id, p.title, 'x', 'x', 'x', o.price_cents, $2
			FROM products p JOIN offers o ON o.product_id = p.id WHERE p.slug = $3 ORDER BY o.id LIMIT 1`,
			orderID, n, target)
	}

	for left := gap; left > 0; left -= 5 { // failed orders must not count
		addOrder("failed", min(left, 5))
	}
	if contains(top(), target) {
		t.Fatal("failed orders moved a product into best sellers")
	}
	for left := gap; left > 0; left -= 5 {
		addOrder("paid", min(left, 5))
	}
	if !contains(top(), target) {
		t.Fatalf("%s not in best sellers after %d paid units", target, gap)
	}
}

// Proves filter counts describe the current search and the other filters, so a count never
// promises results that the store page will not show. Each facet ignores its own selection
// (choosing Xbox still shows how many PlayStation games match) but follows every other filter.
func TestFilterCountsFollowSearchAndOtherFilters(t *testing.T) {
	srv, pool := newTestAPI(t)
	type facets struct {
		Platforms []struct {
			Slug         string
			ProductCount int `json:"product_count"`
		}
		Regions []struct {
			Slug         string
			ProductCount int `json:"product_count"`
		}
	}
	counts := func(path string) map[string]int {
		var f facets
		get(t, srv, path, http.StatusOK, &f)
		m := map[string]int{}
		for _, p := range f.Platforms {
			m["platform:"+p.Slug] = p.ProductCount
		}
		for _, r := range f.Regions {
			m["region:"+r.Slug] = r.ProductCount
		}
		return m
	}
	want := func(path string, exp map[string]int) {
		t.Helper()
		got := counts(path)
		for k, v := range exp {
			if got[k] != v {
				t.Errorf("%s: %s = %d, want %d (all: %v)", path, k, got[k], v, got)
			}
		}
	}

	// Seed: Elden Ring is Steam/Global, PlayStation/Europe and Xbox/Europe.
	want("/api/catalog/filters?q=elden", map[string]int{
		"platform:steam": 1, "platform:playstation": 1, "platform:xbox": 1,
		"region:global": 1, "region:europe": 2,
	})
	// Choosing Xbox narrows the region counts but not the platform counts.
	want("/api/catalog/filters?q=elden&platform=xbox", map[string]int{
		"platform:steam": 1, "platform:playstation": 1, "platform:xbox": 1,
		"region:global": 0, "region:europe": 1,
	})
	// Selling out the Xbox edition removes it when only in-stock games are wanted.
	mustExec(t, pool, `DELETE FROM digital_keys WHERE offer_id IN (
		SELECT o.id FROM offers o JOIN products p ON p.id = o.product_id WHERE p.slug = 'elden-ring-xbox-europe')
		AND status = 'available'`)
	want("/api/catalog/filters?q=elden&in_stock=true", map[string]int{"platform:xbox": 0, "region:europe": 1})
	// Without parameters the counts cover the whole catalog, as before.
	want("/api/catalog/filters", map[string]int{"platform:steam": 20, "region:global": 15, "region:europe": 15})
	// Invalid parameters are refused like on /api/products.
	get(t, srv, "/api/catalog/filters?price_min=abc", http.StatusBadRequest, nil)
}
