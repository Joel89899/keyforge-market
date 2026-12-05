package orders

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"

	"keyforge/internal/payment"
)

var (
	ErrNotFound = errors.New("orders: not found")
	// ErrIdempotencyKeyReused: the key was already used for a different cart.
	ErrIdempotencyKeyReused = errors.New("orders: idempotency key already used for a different cart")
)

// OutOfStockError names the offer that does not have enough keys left.
type OutOfStockError struct{ OfferID int64 }

func (e OutOfStockError) Error() string {
	return fmt.Sprintf("orders: offer %d is out of stock", e.OfferID)
}

// UnavailableError names an offer that does not exist or was withdrawn.
type UnavailableError struct{ OfferID int64 }

func (e UnavailableError) Error() string {
	return fmt.Sprintf("orders: offer %d is unavailable", e.OfferID)
}

type PlaceOrderInput struct {
	UserID         string
	IdempotencyKey string
	Lines          []Line
	Card           payment.Card
}

// PlaceOrder prices the lines, takes keys, charges the card and records the order.
// replayed is true when the idempotency key was already used and the existing order is returned.
func (s *Service) PlaceOrder(ctx context.Context, in PlaceOrderInput) (o Order, replayed bool, err error) {
	reqHash := requestHash(in.Lines)
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Order{}, false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op after commit

	// Step 1: claim the idempotency key by inserting the order row first. If another request with
	// the same key is in flight, this INSERT waits on the unique (user_id, idempotency_key) index
	// until that request commits or rolls back. Committed: we get no row back and return its order.
	// Rolled back (e.g. out of stock): our insert goes through and we carry on normally.
	var orderID string
	err = tx.QueryRow(ctx, `INSERT INTO orders (user_id, status, total_cents, idempotency_key, request_hash, created_at)
		VALUES ($1, 'pending', 0, $2, $3, $4)
		ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`,
		in.UserID, in.IdempotencyKey, reqHash, s.Now()).Scan(&orderID)
	if errors.Is(err, pgx.ErrNoRows) {
		_ = tx.Rollback(ctx)
		return s.replay(ctx, in.UserID, in.IdempotencyKey, reqHash)
	}
	if err != nil {
		return Order{}, false, err
	}

	type taken struct {
		line  Line
		price int
		keys  []string
	}
	// Lines are handled in offer_id order and keys in id order, so two checkouts with overlapping
	// carts always lock rows in the same order and cannot deadlock each other.
	sorted := slices.Clone(in.Lines)
	slices.SortFunc(sorted, func(a, b Line) int { return cmp.Compare(a.OfferID, b.OfferID) })

	var lines []taken
	total := 0
	for _, l := range sorted {
		var price int
		err := tx.QueryRow(ctx, `SELECT price_cents FROM offers WHERE id = $1 AND active`, l.OfferID).Scan(&price)
		if errors.Is(err, pgx.ErrNoRows) {
			return Order{}, false, UnavailableError{l.OfferID}
		}
		if err != nil {
			return Order{}, false, err
		}
		// FOR UPDATE locks the chosen keys until this transaction ends; SKIP LOCKED makes a
		// concurrent checkout pass over keys another buyer holds instead of taking the same ones.
		rows, err := tx.Query(ctx, `SELECT id FROM digital_keys WHERE offer_id = $1 AND status = 'available'
			ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED`, l.OfferID, l.Quantity)
		if err != nil {
			return Order{}, false, err
		}
		keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return Order{}, false, err
		}
		if len(keys) < l.Quantity {
			return Order{}, false, OutOfStockError{l.OfferID}
		}
		lines = append(lines, taken{l, price, keys})
		total += price * l.Quantity
	}

	// Record the order lines (titles, sellers and prices copied now) for both outcomes.
	itemIDs := make([]string, len(lines))
	for i, t := range lines {
		if err := tx.QueryRow(ctx, `INSERT INTO order_items (order_id, offer_id, product_id, product_title,
				platform_name, region_name, seller_name, unit_price_cents, quantity)
			SELECT $1, o.id, p.id, p.title, pl.name, r.name, se.name, $3, $4
			FROM offers o JOIN products p ON p.id = o.product_id JOIN platforms pl ON pl.id = p.platform_id
			JOIN regions r ON r.id = p.region_id JOIN sellers se ON se.id = o.seller_id
			WHERE o.id = $2 RETURNING id`, orderID, t.line.OfferID, t.price, t.line.Quantity).Scan(&itemIDs[i]); err != nil {
			return Order{}, false, err
		}
	}

	// Charge while the keys are locked. The simulated provider answers instantly; a real one would
	// need reserve-then-confirm instead of holding locks over a network call (docs/decisions.md).
	res, err := s.payment.Charge(ctx, total, in.Card)
	if err != nil {
		return Order{}, false, err // rollback: no order, keys untouched
	}
	now := s.Now()
	if !res.Approved {
		// Declined: keep the order as 'failed' with its payment record; the keys are never touched
		// and their locks are released at commit. Retrying needs a new Idempotency-Key.
		if _, err := tx.Exec(ctx, `UPDATE orders SET status = 'failed', total_cents = $2 WHERE id = $1`,
			orderID, total); err != nil {
			return Order{}, false, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO payments (order_id, provider, status, amount_cents, card_last4,
				decline_reason, created_at) VALUES ($1, $2, 'declined', $3, $4, $5, $6)`,
			orderID, s.payment.Name(), total, in.Card.Last4(), res.DeclineReason, now); err != nil {
			return Order{}, false, err
		}
	} else {
		if _, err := tx.Exec(ctx, `UPDATE orders SET status = 'paid', total_cents = $2, paid_at = $3 WHERE id = $1`,
			orderID, total, now); err != nil {
			return Order{}, false, err
		}
		for i, t := range lines {
			tag, err := tx.Exec(ctx, `UPDATE digital_keys SET status = 'sold', order_item_id = $1, sold_at = $2
				WHERE id = ANY($3::uuid[]) AND status = 'available'`, itemIDs[i], now, t.keys)
			if err != nil {
				return Order{}, false, err
			}
			if int(tag.RowsAffected()) != len(t.keys) { // cannot happen while the rows are locked; checked anyway
				return Order{}, false, fmt.Errorf("orders: %d of %d keys changed state", tag.RowsAffected(), len(t.keys))
			}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO payments (order_id, provider, status, amount_cents, card_last4, created_at)
			VALUES ($1, $2, 'approved', $3, $4, $5)`, orderID, s.payment.Name(), total, in.Card.Last4(), now); err != nil {
			return Order{}, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Order{}, false, err
	}
	o, err = s.Order(ctx, in.UserID, orderID)
	return o, false, err
}

// replay returns the order already placed with this idempotency key, if the cart matches.
func (s *Service) replay(ctx context.Context, userID, key string, reqHash []byte) (Order, bool, error) {
	var id string
	var storedHash []byte
	err := s.db.QueryRow(ctx, `SELECT id, request_hash FROM orders WHERE user_id = $1 AND idempotency_key = $2`,
		userID, key).Scan(&id, &storedHash)
	if err != nil {
		return Order{}, false, err
	}
	if !bytes.Equal(storedHash, reqHash) {
		return Order{}, false, ErrIdempotencyKeyReused
	}
	o, err := s.Order(ctx, userID, id)
	return o, true, err
}

// requestHash fingerprints a cart (offer ids and quantities, order-independent).
func requestHash(lines []Line) []byte {
	sorted := slices.Clone(lines)
	slices.SortFunc(sorted, func(a, b Line) int { return cmp.Compare(a.OfferID, b.OfferID) })
	h := sha256.New()
	for _, l := range sorted {
		fmt.Fprintf(h, "%d:%d;", l.OfferID, l.Quantity)
	}
	return h.Sum(nil)
}
