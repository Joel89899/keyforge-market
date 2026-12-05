package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"

	"keyforge/internal/catalog"
)

// productOffers reads a product's offers through the public product endpoint.
func productOffers(t *testing.T, srv *httptest.Server, slug string) []catalog.Offer {
	t.Helper()
	var d catalog.ProductDetail
	get(t, srv, "/api/products/"+slug, http.StatusOK, &d)
	return d.Offers
}

// findOffer returns the first offer in the catalog whose stock satisfies want, and its product slug.
func findOffer(t *testing.T, srv *httptest.Server, want func(stock int) bool) (catalog.Offer, string) {
	t.Helper()
	for _, p := range list(t, srv, "page_size=48").Items {
		for _, o := range productOffers(t, srv, p.Slug) {
			if want(o.Stock) {
				return o, p.Slug
			}
		}
	}
	t.Fatal("no offer with the wanted stock")
	return catalog.Offer{}, ""
}

type quoteLine struct {
	OfferID        int64  `json:"offer_id"`
	Quantity       int    `json:"quantity"`
	UnitPriceCents int    `json:"unit_price_cents"`
	LineTotalCents int    `json:"line_total_cents"`
	Available      int    `json:"available"`
	Status         string `json:"status"`
	Product        struct {
		Slug  string `json:"slug"`
		Title string `json:"title"`
	} `json:"product"`
	Seller struct {
		Name string `json:"name"`
	} `json:"seller"`
}

type quote struct {
	Lines       []quoteLine `json:"lines"`
	TotalCents  int         `json:"total_cents"`
	Purchasable bool        `json:"purchasable"`
}

func items(pairs ...any) string { // offerID, qty, offerID, qty, ...
	s := `[`
	for i := 0; i < len(pairs); i += 2 {
		if i > 0 {
			s += ","
		}
		s += fmt.Sprintf(`{"offer_id":%v,"quantity":%v}`, pairs[i], pairs[i+1])
	}
	return s + `]`
}

// Seam: POST /api/cart/quote.
// Proves the cart is priced by the server from current offers (the client sends only offer ids and
// quantities and cannot send a price), and that shortages and unknown offers are reported per line.
func TestCartQuoteUsesServerPrices(t *testing.T) {
	srv, _ := newTestAPI(t)
	cheapest := productOffers(t, srv, "elden-ring-steam-global")[0] // the product page sorts cheapest first
	single, _ := findOffer(t, srv, func(stock int) bool { return stock == 1 })

	res := do(t, srv, "POST", "/api/cart/quote", `{"items":`+items(cheapest.ID, 2, single.ID, 3, 999999, 1)+`}`, nil)
	if res.Status != http.StatusOK {
		t.Fatalf("quote: status %d %s", res.Status, res.Body)
	}
	var q quote
	if err := json.Unmarshal(res.Body, &q); err != nil {
		t.Fatal(err)
	}
	if len(q.Lines) != 3 {
		t.Fatalf("%d lines", len(q.Lines))
	}
	a, b, c := q.Lines[0], q.Lines[1], q.Lines[2]
	if a.Status != "ok" || a.UnitPriceCents != cheapest.PriceCents || a.LineTotalCents != 2*cheapest.PriceCents ||
		a.Product.Slug != "elden-ring-steam-global" || a.Seller.Name != cheapest.Seller.Name {
		t.Errorf("line 1: %+v (offer %+v)", a, cheapest)
	}
	if b.Status != "insufficient_stock" || b.Available != 1 {
		t.Errorf("line 2 (asks 3 of a 1-key offer): %+v", b)
	}
	if c.Status != "unavailable" {
		t.Errorf("line 3 (unknown offer): %+v", c)
	}
	if q.Purchasable {
		t.Error("cart with problem lines marked purchasable")
	}

	// A client-supplied price is refused outright rather than ignored.
	withPrice := `{"items":[{"offer_id":` + fmt.Sprint(cheapest.ID) + `,"quantity":1,"unit_price_cents":1}]}`
	if r := do(t, srv, "POST", "/api/cart/quote", withPrice, nil); r.Status != http.StatusBadRequest {
		t.Errorf("quote with a client price: status %d, want 400", r.Status)
	}
}

type orderKey struct {
	ID         string  `json:"id"`
	RevealedAt *string `json:"revealed_at"`
}

type orderItem struct {
	OfferID        int64      `json:"offer_id"`
	ProductSlug    string     `json:"product_slug"`
	ProductTitle   string     `json:"product_title"`
	SellerName     string     `json:"seller_name"`
	UnitPriceCents int        `json:"unit_price_cents"`
	Quantity       int        `json:"quantity"`
	Keys           []orderKey `json:"keys"`
}

type order struct {
	ID            string      `json:"id"`
	Status        string      `json:"status"`
	TotalCents    int         `json:"total_cents"`
	DeclineReason string      `json:"decline_reason"`
	Items         []orderItem `json:"items"`
}

func cardJSON(number string) string {
	return `{"number":"` + number + `","exp_month":12,"exp_year":2030,"cvc":"123"}`
}

const approveCard = "4242 4242 4242 4242"
const declineCard = "4000 0000 0000 0002"

// placeOrder sends a checkout request as the browser app would, with an Idempotency-Key header.
func placeOrder(t *testing.T, srv *httptest.Server, c *http.Cookie, idemKey, itemsJSON, card string) (response, order) {
	t.Helper()
	res := do(t, srv, "POST", "/api/orders", `{"items":`+itemsJSON+`,"card":`+card+`}`, c,
		func(r *http.Request) {
			if idemKey != "" {
				r.Header.Set("Idempotency-Key", idemKey)
			}
		})
	var b struct {
		Order order `json:"order"`
	}
	_ = json.Unmarshal(res.Body, &b)
	return res, b.Order
}

func stockOf(t *testing.T, srv *httptest.Server, slug string, offerID int64) int {
	t.Helper()
	for _, o := range productOffers(t, srv, slug) {
		if o.ID == offerID {
			return o.Stock
		}
	}
	t.Fatalf("offer %d not on %s", offerID, slug)
	return 0
}

var codePattern = regexp.MustCompile(`[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}`)

// Seams: POST /api/orders, GET /api/orders, GET /api/orders/{id}, POST .../keys/{keyId}/reveal.
// Proves the buyer journey end to end: a signed-in buyer pays with the approving test card, is
// charged the server's prices, receives one key per unit bought, sees the order in their history,
// and can reveal each key; codes appear only in the reveal response.
func TestBuyerPaysAndRevealsKeys(t *testing.T) {
	srv, _ := newTestAPI(t)
	c := signUp(t, srv, "buyer@example.com", "a long enough password")
	a := productOffers(t, srv, "elden-ring-steam-global")[0]
	b := productOffers(t, srv, "hades-steam-europe")[0]
	stockA := stockOf(t, srv, "elden-ring-steam-global", a.ID)

	res, o := placeOrder(t, srv, c, "order-key-0001", items(a.ID, 2, b.ID, 1), cardJSON(approveCard))
	if res.Status != http.StatusCreated || o.Status != "paid" {
		t.Fatalf("checkout: status %d %s", res.Status, res.Body)
	}
	if want := 2*a.PriceCents + b.PriceCents; o.TotalCents != want {
		t.Errorf("total %d, want %d (prices from the product pages)", o.TotalCents, want)
	}
	if len(o.Items) != 2 || len(o.Items[0].Keys)+len(o.Items[1].Keys) != 3 {
		t.Fatalf("items/keys: %+v", o.Items)
	}
	if codePattern.Match(res.Body) {
		t.Error("checkout response contains a key code")
	}
	if got := stockOf(t, srv, "elden-ring-steam-global", a.ID); got != stockA-2 {
		t.Errorf("stock after buying 2: %d, want %d", got, stockA-2)
	}

	var history struct {
		Orders []order `json:"orders"`
	}
	h := do(t, srv, "GET", "/api/orders", "", c)
	_ = json.Unmarshal(h.Body, &history)
	if h.Status != http.StatusOK || len(history.Orders) != 1 || history.Orders[0].ID != o.ID || codePattern.Match(h.Body) {
		t.Fatalf("history: status %d %s", h.Status, h.Body)
	}

	key := o.Items[0].Keys[0]
	reveal := func() string {
		r := do(t, srv, "POST", "/api/orders/"+o.ID+"/keys/"+key.ID+"/reveal", "", c)
		var k struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(r.Body, &k)
		if r.Status != http.StatusOK || !codePattern.MatchString(k.Code) {
			t.Fatalf("reveal: status %d %s", r.Status, r.Body)
		}
		return k.Code
	}
	if first, second := reveal(), reveal(); first != second {
		t.Errorf("revealing twice gave different codes")
	}
	var detail struct {
		Order order `json:"order"`
	}
	d := do(t, srv, "GET", "/api/orders/"+o.ID, "", c)
	_ = json.Unmarshal(d.Body, &detail)
	if d.Status != http.StatusOK || detail.Order.Items[0].Keys[0].RevealedAt == nil {
		t.Errorf("order detail does not record the reveal: %s", d.Body)
	}
}

// Seam: POST /api/orders under concurrency, different buyers.
// Proves the last key is sold exactly once: when eight buyers check out the same one-key offer at
// the same moment, one is paid and receives it, and the other seven are told it is out of stock.
func TestBuyersRacingForTheLastKey(t *testing.T) {
	srv, _ := newTestAPI(t)
	last, slug := findOffer(t, srv, func(stock int) bool { return stock == 1 })

	const buyers = 8
	cookies := make([]*http.Cookie, buyers)
	for i := range cookies {
		cookies[i] = signUp(t, srv, "racer"+strconv.Itoa(i)+"@example.com", "a long enough password")
	}

	type result struct {
		status int
		code   string
		keys   int
	}
	results := make(chan result, buyers)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range buyers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			res, o := placeOrder(t, srv, cookies[i], "race-key-"+strconv.Itoa(i), items(last.ID, 1), cardJSON(approveCard))
			n := 0
			for _, it := range o.Items {
				n += len(it.Keys)
			}
			results <- result{res.Status, res.errorCode(), n}
		}()
	}
	close(start)
	wg.Wait()
	close(results)

	paid, outOfStock, keysHandedOut := 0, 0, 0
	for r := range results {
		switch {
		case r.status == http.StatusCreated:
			paid++
		case r.status == http.StatusConflict && r.code == "out_of_stock":
			outOfStock++
		default:
			t.Errorf("unexpected result %+v", r)
		}
		keysHandedOut += r.keys
	}
	if paid != 1 || outOfStock != buyers-1 || keysHandedOut != 1 {
		t.Fatalf("paid %d, out of stock %d, keys handed out %d; want 1, %d, 1", paid, outOfStock, keysHandedOut, buyers-1)
	}
	if got := stockOf(t, srv, slug, last.ID); got != 0 {
		t.Errorf("stock after the race: %d, want 0", got)
	}
}

// Seam: POST /api/orders under concurrency, one buyer, one Idempotency-Key.
// Proves a double-click or network retry cannot buy twice: eight simultaneous requests with the same
// key produce one order (one 201, the rest 200 replays of it), one charge and one key taken.
// Reusing the key for a different cart is refused instead of returning an unrelated order.
func TestSameIdempotencyKeyConcurrently(t *testing.T) {
	srv, _ := newTestAPI(t)
	c := signUp(t, srv, "clicker@example.com", "a long enough password")
	offer, slug := findOffer(t, srv, func(stock int) bool { return stock >= 3 })
	before := stockOf(t, srv, slug, offer.ID)

	const attempts = 8
	type result struct {
		status   int
		orderID  string
		replayed string
	}
	results := make(chan result, attempts)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for range attempts {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			res, o := placeOrder(t, srv, c, "same-key-0001", items(offer.ID, 1), cardJSON(approveCard))
			results <- result{res.Status, o.ID, res.Header.Get("Idempotent-Replayed")}
		}()
	}
	close(start)
	wg.Wait()
	close(results)

	created, replays := 0, 0
	ids := map[string]bool{}
	for r := range results {
		switch {
		case r.status == http.StatusCreated && r.replayed == "":
			created++
		case r.status == http.StatusOK && r.replayed == "true":
			replays++
		default:
			t.Errorf("unexpected result %+v", r)
		}
		ids[r.orderID] = true
	}
	if created != 1 || replays != attempts-1 || len(ids) != 1 {
		t.Fatalf("created %d, replays %d, distinct order ids %d; want 1, %d, 1", created, replays, len(ids), attempts-1)
	}
	if got := stockOf(t, srv, slug, offer.ID); got != before-1 {
		t.Errorf("stock %d, want %d (one key taken)", got, before-1)
	}
	var history struct {
		Orders []order `json:"orders"`
	}
	_ = json.Unmarshal(do(t, srv, "GET", "/api/orders", "", c).Body, &history)
	if len(history.Orders) != 1 {
		t.Errorf("%d orders in history, want 1", len(history.Orders))
	}

	other := productOffers(t, srv, "elden-ring-steam-global")[0]
	if r, _ := placeOrder(t, srv, c, "same-key-0001", items(other.ID, 1), cardJSON(approveCard)); r.Status != http.StatusUnprocessableEntity || r.errorCode() != "idempotency_key_reused" {
		t.Errorf("same key, different cart: status %d %s", r.Status, r.Body)
	}
}

// Seam: POST /api/orders with the declining test card, then retries.
// Proves a declined payment takes no keys and grants no access to any key, is recorded as a failed
// order, cannot be turned into a paid order by retrying with the same Idempotency-Key, and that a
// retry with a fresh key and a good card succeeds.
func TestDeclinedPaymentThenRetry(t *testing.T) {
	srv, pool := newTestAPI(t)
	c := signUp(t, srv, "declined@example.com", "a long enough password")
	offer, slug := findOffer(t, srv, func(stock int) bool { return stock >= 2 })
	before := stockOf(t, srv, slug, offer.ID)

	res, failed := placeOrder(t, srv, c, "decline-key-1", items(offer.ID, 1), cardJSON(declineCard))
	if res.Status != http.StatusPaymentRequired || res.errorCode() != "payment_declined" ||
		failed.Status != "failed" || failed.DeclineReason != "card_declined" {
		t.Fatalf("declined checkout: status %d %s", res.Status, res.Body)
	}
	for _, it := range failed.Items {
		if len(it.Keys) != 0 {
			t.Fatalf("failed order lists keys: %+v", it)
		}
	}
	if got := stockOf(t, srv, slug, offer.ID); got != before {
		t.Fatalf("stock after decline %d, want %d", got, before)
	}

	// Even knowing a real key id of the offer, the failed order cannot reveal it.
	var keyID string
	if err := pool.QueryRow(context.Background(), `SELECT id FROM digital_keys WHERE offer_id = $1 LIMIT 1`, offer.ID).Scan(&keyID); err != nil {
		t.Fatal(err)
	}
	if r := do(t, srv, "POST", "/api/orders/"+failed.ID+"/keys/"+keyID+"/reveal", "", c); r.Status != http.StatusNotFound || codePattern.Match(r.Body) {
		t.Fatalf("reveal through a failed order: status %d %s", r.Status, r.Body)
	}

	// Same key, good card: the request is a replay of the failed order, not a new charge.
	again, replayed := placeOrder(t, srv, c, "decline-key-1", items(offer.ID, 1), cardJSON(approveCard))
	if again.Status != http.StatusPaymentRequired || replayed.ID != failed.ID || again.Header.Get("Idempotent-Replayed") != "true" {
		t.Fatalf("retry with the same key: status %d %s", again.Status, again.Body)
	}
	if got := stockOf(t, srv, slug, offer.ID); got != before {
		t.Fatalf("stock after same-key retry %d, want %d", got, before)
	}

	// Fresh key, good card: paid.
	ok, paid := placeOrder(t, srv, c, "decline-key-2", items(offer.ID, 1), cardJSON(approveCard))
	if ok.Status != http.StatusCreated || paid.Status != "paid" || paid.ID == failed.ID {
		t.Fatalf("retry with a fresh key: status %d %s", ok.Status, ok.Body)
	}
	if got := stockOf(t, srv, slug, offer.ID); got != before-1 {
		t.Errorf("stock after paying %d, want %d", got, before-1)
	}
	var history struct {
		Orders []order `json:"orders"`
	}
	_ = json.Unmarshal(do(t, srv, "GET", "/api/orders", "", c).Body, &history)
	if len(history.Orders) != 2 || history.Orders[0].Status == history.Orders[1].Status {
		t.Errorf("history should show one failed and one paid order: %+v", history.Orders)
	}
}

// Seams: GET /api/orders/{id} and POST /api/orders/{id}/keys/{keyId}/reveal for the wrong caller.
// Proves only the buyer can see an order or reveal its keys: another signed-in user gets 404 (the
// order's existence is not confirmed), an anonymous caller gets 401, and pairing a real key with a
// different order of the same buyer, or malformed ids, gets 404.
func TestOnlyTheBuyerCanSeeOrdersAndRevealKeys(t *testing.T) {
	srv, _ := newTestAPI(t)
	owner := signUp(t, srv, "owner@example.com", "a long enough password")
	intruder := signUp(t, srv, "intruder@example.com", "a long enough password")
	a := productOffers(t, srv, "terraria-steam-global")[0]
	b := productOffers(t, srv, "stardew-valley-steam-global")[0]
	_, first := placeOrder(t, srv, owner, "owner-order-1", items(a.ID, 1), cardJSON(approveCard))
	_, second := placeOrder(t, srv, owner, "owner-order-2", items(b.ID, 1), cardJSON(approveCard))
	if first.Status != "paid" || second.Status != "paid" {
		t.Fatal("setup orders not paid")
	}
	key := first.Items[0].Keys[0].ID
	reveal := "/api/orders/" + first.ID + "/keys/" + key + "/reveal"

	cases := []struct {
		name   string
		method string
		path   string
		cookie *http.Cookie
		want   int
	}{
		{"intruder reads the order", "GET", "/api/orders/" + first.ID, intruder, 404},
		{"intruder reveals the key", "POST", reveal, intruder, 404},
		{"anonymous reads the order", "GET", "/api/orders/" + first.ID, nil, 401},
		{"anonymous reveals the key", "POST", reveal, nil, 401},
		{"anonymous lists orders", "GET", "/api/orders", nil, 401},
		{"key paired with the owner's other order", "POST", "/api/orders/" + second.ID + "/keys/" + key + "/reveal", owner, 404},
		{"malformed ids", "POST", "/api/orders/not-a-uuid/keys/also-not/reveal", owner, 404},
	}
	for _, c := range cases {
		r := do(t, srv, c.method, c.path, "", c.cookie)
		if r.Status != c.want || codePattern.Match(r.Body) {
			t.Errorf("%s: status %d %s", c.name, r.Status, r.Body)
		}
	}
	var list struct {
		Orders []order `json:"orders"`
	}
	_ = json.Unmarshal(do(t, srv, "GET", "/api/orders", "", intruder).Body, &list)
	if len(list.Orders) != 0 {
		t.Errorf("intruder sees %d orders", len(list.Orders))
	}
	if r := do(t, srv, "POST", reveal, "", owner); r.Status != http.StatusOK {
		t.Errorf("owner reveal after the attempts: %d", r.Status)
	}
}

// Seam: POST /api/orders when prices change between quote and checkout.
// Proves checkout charges the server's current price, not anything the client saw or sends.
func TestCheckoutChargesTheCurrentServerPrice(t *testing.T) {
	srv, pool := newTestAPI(t)
	c := signUp(t, srv, "pricey@example.com", "a long enough password")
	offer := productOffers(t, srv, "hollow-knight-steam-global")[0]

	var q quote
	_ = json.Unmarshal(do(t, srv, "POST", "/api/cart/quote", `{"items":`+items(offer.ID, 1)+`}`, nil).Body, &q)
	if q.TotalCents != offer.PriceCents {
		t.Fatalf("quote %d, offer %d", q.TotalCents, offer.PriceCents)
	}
	mustExec(t, pool, `UPDATE offers SET price_cents = 777 WHERE id = $1`, offer.ID) // the seller changes the price

	withPrice := `{"items":[{"offer_id":` + strconv.FormatInt(offer.ID, 10) + `,"quantity":1,"unit_price_cents":1}],"card":` + cardJSON(approveCard) + `}`
	if r := do(t, srv, "POST", "/api/orders", withPrice, c, func(r *http.Request) { r.Header.Set("Idempotency-Key", "price-key-0") }); r.Status != http.StatusBadRequest {
		t.Errorf("order with a client price: status %d, want 400", r.Status)
	}
	res, o := placeOrder(t, srv, c, "price-key-1", items(offer.ID, 1), cardJSON(approveCard))
	if res.Status != http.StatusCreated || o.TotalCents != 777 || o.Items[0].UnitPriceCents != 777 {
		t.Fatalf("status %d, total %d; want the current price 777", res.Status, o.TotalCents)
	}
}

// Seam: POST /api/orders with one line that cannot be filled, and with overlapping carts at once.
// Proves an order is all-or-nothing (a short line refuses the whole order and takes no keys from
// the other lines), and that checkouts locking the same offers in opposite cart order neither fail
// nor oversell.
func TestOrdersAreAllOrNothing(t *testing.T) {
	srv, _ := newTestAPI(t)
	c := signUp(t, srv, "atomic@example.com", "a long enough password")
	plenty, plentySlug := findOffer(t, srv, func(stock int) bool { return stock >= 6 })
	single, _ := findOffer(t, srv, func(stock int) bool { return stock == 1 })
	before := stockOf(t, srv, plentySlug, plenty.ID)

	res, _ := placeOrder(t, srv, c, "atomic-key-1", items(plenty.ID, 1, single.ID, 2), cardJSON(approveCard))
	if res.Status != http.StatusConflict || res.errorCode() != "out_of_stock" ||
		!strings.Contains(string(res.Body), strconv.FormatInt(single.ID, 10)) {
		t.Fatalf("short line: status %d %s", res.Status, res.Body)
	}
	if got := stockOf(t, srv, plentySlug, plenty.ID); got != before {
		t.Fatalf("the in-stock line lost keys: %d, want %d", got, before)
	}

	// Two buyers, carts {plenty, other} in opposite order, three rounds at the same time.
	other, otherSlug := findOffer(t, srv, func(stock int) bool { return stock >= 6 && stock != before })
	if other.ID == plenty.ID {
		t.Skip("need two different well-stocked offers")
	}
	otherBefore := stockOf(t, srv, otherSlug, other.ID)
	x := signUp(t, srv, "x@example.com", "a long enough password")
	y := signUp(t, srv, "y@example.com", "a long enough password")
	var wg sync.WaitGroup
	statuses := make(chan int, 6)
	for round := range 3 {
		wg.Add(2)
		go func() {
			defer wg.Done()
			r, _ := placeOrder(t, srv, x, "x-"+strconv.Itoa(round)+"-order", items(plenty.ID, 1, other.ID, 1), cardJSON(approveCard))
			statuses <- r.Status
		}()
		go func() {
			defer wg.Done()
			r, _ := placeOrder(t, srv, y, "y-"+strconv.Itoa(round)+"-order", items(other.ID, 1, plenty.ID, 1), cardJSON(approveCard))
			statuses <- r.Status
		}()
	}
	wg.Wait()
	close(statuses)
	for s := range statuses {
		if s != http.StatusCreated {
			t.Errorf("overlapping checkout: status %d", s)
		}
	}
	if stockOf(t, srv, plentySlug, plenty.ID) != before-6 || stockOf(t, srv, otherSlug, other.ID) != otherBefore-6 {
		t.Error("stock does not match six paid orders")
	}
}

// Seam: POST /api/orders input handling.
// Proves malformed checkouts are refused before anything is locked or charged.
func TestCheckoutRejectsInvalidRequests(t *testing.T) {
	srv, _ := newTestAPI(t)
	c := signUp(t, srv, "careful@example.com", "a long enough password")
	o := productOffers(t, srv, "elden-ring-steam-global")[0]
	ok := items(o.ID, 1)
	eleven := `[`
	for i := 1; i <= 11; i++ {
		if i > 1 {
			eleven += ","
		}
		eleven += `{"offer_id":` + strconv.Itoa(i) + `,"quantity":1}`
	}
	eleven += `]`
	expired := `{"number":"4242424242424242","exp_month":1,"exp_year":2020,"cvc":"123"}`

	cases := []struct {
		name, key, items, card, field string
		want                          int
	}{
		{"no idempotency key", "", ok, cardJSON(approveCard), "idempotency_key", 400},
		{"real-looking card number", "valid-key-01", ok, cardJSON("5555 5555 5555 4444"), "card.number", 400},
		{"expired card", "valid-key-02", ok, expired, "card.expiry", 400},
		{"quantity 6", "valid-key-03", items(o.ID, 6), cardJSON(approveCard), "items[0]", 400},
		{"eleven lines", "valid-key-04", eleven, cardJSON(approveCard), "items", 400},
		{"same offer twice", "valid-key-05", items(o.ID, 1, o.ID, 1), cardJSON(approveCard), "items[1]", 400},
		{"unknown offer", "valid-key-06", items(999999, 1), cardJSON(approveCard), "offer_id", 409},
	}
	for _, tc := range cases {
		res, _ := placeOrder(t, srv, c, tc.key, tc.items, tc.card)
		var b struct {
			Error struct{ Fields map[string]string } `json:"error"`
		}
		_ = json.Unmarshal(res.Body, &b)
		if res.Status != tc.want || b.Error.Fields[tc.field] == "" {
			t.Errorf("%s: status %d %s", tc.name, res.Status, res.Body)
		}
	}
	if r, _ := placeOrder(t, srv, nil, "anon-key-01", ok, cardJSON(approveCard)); r.Status != http.StatusUnauthorized {
		t.Errorf("anonymous checkout: %d, want 401", r.Status)
	}
}
