package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"keyforge/internal/orders"
	"keyforge/internal/payment"
)

const (
	maxCartLines = 10
	maxLineQty   = 5
)

// validateLines checks cart lines: 1-10 lines, quantity 1-5, positive offer ids, no offer twice.
func validateLines(lines []orders.Line) map[string]string {
	errs := map[string]string{}
	if len(lines) == 0 || len(lines) > maxCartLines {
		errs["items"] = fmt.Sprintf("send 1 to %d items", maxCartLines)
		return errs
	}
	seen := map[int64]bool{}
	for i, l := range lines {
		key := fmt.Sprintf("items[%d]", i)
		switch {
		case l.OfferID <= 0:
			errs[key] = "offer_id must be a positive number"
		case l.Quantity < 1 || l.Quantity > maxLineQty:
			errs[key] = fmt.Sprintf("quantity must be 1 to %d", maxLineQty)
		case seen[l.OfferID]:
			errs[key] = "each offer may appear once"
		}
		seen[l.OfferID] = true
	}
	return errs
}

type quoteRequest struct {
	Items []orders.Line `json:"items"`
}

// cartQuote prices the browser's cart. It is public: the cart exists before sign-in.
func (s *Server) cartQuote(w http.ResponseWriter, r *http.Request) {
	var req quoteRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if errs := validateLines(req.Items); len(errs) > 0 {
		writeError(w, http.StatusBadRequest, "invalid_request", "the cart is invalid", errs)
		return
	}
	q, err := s.orders.Quote(r.Context(), req.Items)
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, q)
}

var idempotencyKeyPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,100}$`)

type cardRequest struct {
	Number   string `json:"number"`
	ExpMonth int    `json:"exp_month"`
	ExpYear  int    `json:"exp_year"`
	CVC      string `json:"cvc"`
}

type placeOrderRequest struct {
	Items []orders.Line `json:"items"`
	Card  cardRequest   `json:"card"`
}

// validateCard accepts only the simulated test cards, unexpired, with a 3-4 digit CVC.
// Spaces and dashes in the number are ignored. The full number is never stored or logged.
func validateCard(c cardRequest, now time.Time, errs map[string]string) payment.Card {
	number := strings.NewReplacer(" ", "", "-", "").Replace(c.Number)
	if !payment.IsTestCard(number) {
		errs["card.number"] = "use a test card: 4242 4242 4242 4242 (approved) or 4000 0000 0000 0002 (declined)"
	}
	if c.ExpMonth < 1 || c.ExpMonth > 12 || c.ExpYear < 2000 || c.ExpYear > 2100 {
		errs["card.expiry"] = "enter a valid expiry month and year"
	} else if c.ExpYear < now.Year() || (c.ExpYear == now.Year() && c.ExpMonth < int(now.Month())) {
		errs["card.expiry"] = "this card has expired"
	}
	if len(c.CVC) < 3 || len(c.CVC) > 4 || strings.Trim(c.CVC, "0123456789") != "" {
		errs["card.cvc"] = "enter the 3 or 4 digit security code"
	}
	return payment.Card{Number: number, ExpMonth: c.ExpMonth, ExpYear: c.ExpYear, CVC: c.CVC}
}

// placeOrder is checkout: price, take keys, charge and record, in one transaction (see orders).
// The Idempotency-Key header makes retries safe: the same key returns the same order.
func (s *Server) placeOrder(w http.ResponseWriter, r *http.Request) {
	errs := map[string]string{}
	key := r.Header.Get("Idempotency-Key")
	if !idempotencyKeyPattern.MatchString(key) {
		errs["idempotency_key"] = "send an Idempotency-Key header of 8-100 letters, digits, - or _"
	}
	var req placeOrderRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	for k, v := range validateLines(req.Items) {
		errs[k] = v
	}
	card := validateCard(req.Card, s.clock(), errs)
	if len(errs) > 0 {
		writeError(w, http.StatusBadRequest, "invalid_request", "the order is invalid", errs)
		return
	}

	o, replayed, err := s.orders.PlaceOrder(r.Context(), orders.PlaceOrderInput{
		UserID: currentUser(r).ID, IdempotencyKey: key, Lines: req.Items, Card: card,
	})
	var oos orders.OutOfStockError
	var unavailable orders.UnavailableError
	switch {
	case errors.As(err, &oos):
		writeError(w, http.StatusConflict, "out_of_stock", "not enough keys left for one of the items; nothing was charged",
			map[string]string{"offer_id": strconv.FormatInt(oos.OfferID, 10)})
		return
	case errors.As(err, &unavailable):
		writeError(w, http.StatusConflict, "offer_unavailable", "one of the items is no longer sold; nothing was charged",
			map[string]string{"offer_id": strconv.FormatInt(unavailable.OfferID, 10)})
		return
	case errors.Is(err, orders.ErrIdempotencyKeyReused):
		writeError(w, http.StatusUnprocessableEntity, "idempotency_key_reused",
			"this Idempotency-Key was already used for a different cart; send a new key", nil)
		return
	case err != nil:
		internalError(w, r, err)
		return
	}
	writeOrderResult(w, o, replayed)
}

// writeOrderResult answers a checkout: 201 for a new paid order, 200 when an idempotent retry
// returns an existing paid order, 402 (with the order) when the payment was declined.
func writeOrderResult(w http.ResponseWriter, o orders.Order, replayed bool) {
	if replayed {
		w.Header().Set("Idempotent-Replayed", "true")
	}
	switch {
	case o.Status == "failed":
		writeJSON(w, http.StatusPaymentRequired, map[string]any{
			"error": apiError{Code: "payment_declined", Message: "the card was declined; nothing was charged"},
			"order": o,
		})
	case replayed:
		writeJSON(w, http.StatusOK, map[string]any{"order": o})
	default:
		writeJSON(w, http.StatusCreated, map[string]any{"order": o})
	}
}

func (s *Server) listOrders(w http.ResponseWriter, r *http.Request) {
	list, err := s.orders.Orders(r.Context(), currentUser(r).ID)
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"orders": list})
}

func (s *Server) getOrder(w http.ResponseWriter, r *http.Request) {
	o, err := s.orders.Order(r.Context(), currentUser(r).ID, r.PathValue("id"))
	if errors.Is(err, orders.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "order not found", nil)
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": o})
}

// revealKey returns one purchased key code. POST, not GET: it records the reveal, and must not
// be prefetched or cached. Anything but the owner of a paid order gets 404.
func (s *Server) revealKey(w http.ResponseWriter, r *http.Request) {
	code, err := s.orders.Reveal(r.Context(), currentUser(r).ID, r.PathValue("id"), r.PathValue("keyId"))
	if errors.Is(err, orders.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "key not found", nil)
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"code": code})
}
