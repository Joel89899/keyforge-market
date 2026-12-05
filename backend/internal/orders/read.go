package orders

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type KeyRef struct {
	ID         string     `json:"id"`
	RevealedAt *time.Time `json:"revealed_at"`
}

type OrderItem struct {
	ID             string   `json:"id"`
	OfferID        int64    `json:"offer_id"`
	ProductSlug    string   `json:"product_slug"`
	ProductTitle   string   `json:"product_title"`
	PlatformName   string   `json:"platform_name"`
	RegionName     string   `json:"region_name"`
	SellerName     string   `json:"seller_name"`
	UnitPriceCents int      `json:"unit_price_cents"`
	Quantity       int      `json:"quantity"`
	Keys           []KeyRef `json:"keys"` // key ids only; codes come from Reveal
}

type Order struct {
	ID            string      `json:"id"`
	Status        string      `json:"status"`
	TotalCents    int         `json:"total_cents"`
	Currency      string      `json:"currency"`
	CreatedAt     time.Time   `json:"created_at"`
	PaidAt        *time.Time  `json:"paid_at"`
	DeclineReason string      `json:"decline_reason,omitempty"`
	Items         []OrderItem `json:"items"`
}

// Every read below is scoped by user id: another user's order is simply "not found".

const orderColumns = `o.id, o.status, o.total_cents, o.currency, o.created_at, o.paid_at,
	coalesce((SELECT pa.decline_reason FROM payments pa WHERE pa.order_id = o.id
	          ORDER BY pa.created_at DESC LIMIT 1), '')`

func scanOrder(row pgx.Row) (Order, error) {
	var o Order
	err := row.Scan(&o.ID, &o.Status, &o.TotalCents, &o.Currency, &o.CreatedAt, &o.PaidAt, &o.DeclineReason)
	return o, err
}

// Order returns one of the user's orders with its items and key ids.
func (s *Service) Order(ctx context.Context, userID, orderID string) (Order, error) {
	if uuid.Validate(orderID) != nil {
		return Order{}, ErrNotFound
	}
	o, err := scanOrder(s.db.QueryRow(ctx, `SELECT `+orderColumns+` FROM orders o
		WHERE o.id = $1 AND o.user_id = $2 AND o.status <> 'pending'`, orderID, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Order{}, ErrNotFound
	}
	if err != nil {
		return Order{}, err
	}
	o.Items, err = s.items(ctx, o.ID)
	return o, err
}

// Orders returns the user's 50 most recent orders, newest first.
func (s *Service) Orders(ctx context.Context, userID string) ([]Order, error) {
	rows, err := s.db.Query(ctx, `SELECT `+orderColumns+` FROM orders o
		WHERE o.user_id = $1 AND o.status <> 'pending' ORDER BY o.created_at DESC, o.id LIMIT 50`, userID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Order, error) { return scanOrder(r) })
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].Items, err = s.items(ctx, list[i].ID); err != nil {
			return nil, err
		}
	}
	return list, nil
}

func (s *Service) items(ctx context.Context, orderID string) ([]OrderItem, error) {
	rows, err := s.db.Query(ctx, `SELECT oi.id, oi.offer_id, p.slug, oi.product_title, oi.platform_name,
			oi.region_name, oi.seller_name, oi.unit_price_cents, oi.quantity
		FROM order_items oi JOIN products p ON p.id = oi.product_id
		WHERE oi.order_id = $1 ORDER BY oi.offer_id`, orderID)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (OrderItem, error) {
		var it OrderItem
		err := r.Scan(&it.ID, &it.OfferID, &it.ProductSlug, &it.ProductTitle, &it.PlatformName,
			&it.RegionName, &it.SellerName, &it.UnitPriceCents, &it.Quantity)
		return it, err
	})
	if err != nil {
		return nil, err
	}
	for i := range items {
		krows, err := s.db.Query(ctx, `SELECT id, revealed_at FROM digital_keys
			WHERE order_item_id = $1 AND status = 'sold' ORDER BY id`, items[i].ID)
		if err != nil {
			return nil, err
		}
		items[i].Keys, err = pgx.CollectRows(krows, func(r pgx.CollectableRow) (KeyRef, error) {
			var k KeyRef
			err := r.Scan(&k.ID, &k.RevealedAt)
			return k, err
		})
		if err != nil {
			return nil, err
		}
	}
	return items, nil
}

// Reveal decrypts one purchased key. It succeeds only when the key belongs to an item of a PAID
// order owned by userID; every other case is ErrNotFound, so callers cannot probe for keys.
// The first reveal time is recorded.
func (s *Service) Reveal(ctx context.Context, userID, orderID, keyID string) (string, error) {
	if uuid.Validate(orderID) != nil || uuid.Validate(keyID) != nil {
		return "", ErrNotFound
	}
	var id uuid.UUID
	var sealed []byte
	err := s.db.QueryRow(ctx, `UPDATE digital_keys k SET revealed_at = coalesce(k.revealed_at, $4)
		FROM order_items oi JOIN orders o ON o.id = oi.order_id
		WHERE k.id = $1 AND k.order_item_id = oi.id AND k.status = 'sold'
		  AND o.id = $2 AND o.user_id = $3 AND o.status = 'paid'
		RETURNING k.id, k.code_ciphertext`, keyID, orderID, userID, s.Now()).Scan(&id, &sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return s.vault.Open(id, sealed)
}
