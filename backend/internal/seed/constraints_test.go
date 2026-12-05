package seed

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"keyforge/internal/keyvault"
	"keyforge/internal/testdb"
)

// These tests prove the database itself refuses states the checkout code must never create,
// so a bug in application code cannot leave a key sold-but-unlinked or an order duplicated.

const (
	checkViolation  = "23514"
	uniqueViolation = "23505"
)

func wantSQLState(t *testing.T, err error, code, what string) {
	t.Helper()
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != code {
		t.Errorf("%s: got err %v, want SQLSTATE %s", what, err, code)
	}
}

func TestSchemaRejectsInvalidStates(t *testing.T) {
	pool, _ := testdb.New(t)
	ctx := context.Background()
	vault, _ := keyvault.New(keyvault.GenerateKey())
	if _, err := Run(ctx, pool, vault, Options{}); err != nil {
		t.Fatal(err)
	}

	var userID string
	if err := pool.QueryRow(ctx, `INSERT INTO users (email, password_hash, display_name)
		VALUES ('buyer@example.com', 'x', 'Buyer') RETURNING id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}

	t.Run("key marked sold without an order item", func(t *testing.T) {
		_, err := pool.Exec(ctx, `UPDATE digital_keys SET status = 'sold', sold_at = now()
			WHERE id = (SELECT id FROM digital_keys LIMIT 1)`)
		wantSQLState(t, err, checkViolation, "sold key without order_item_id")
	})

	t.Run("available key marked revealed", func(t *testing.T) {
		_, err := pool.Exec(ctx, `UPDATE digital_keys SET revealed_at = now()
			WHERE id = (SELECT id FROM digital_keys LIMIT 1)`)
		wantSQLState(t, err, checkViolation, "revealed_at on an unsold key")
	})

	t.Run("same idempotency key twice for one user", func(t *testing.T) {
		const q = `INSERT INTO orders (user_id, status, total_cents, idempotency_key)
			VALUES ($1, 'failed', 0, 'idem-key-0001')`
		if _, err := pool.Exec(ctx, q, userID); err != nil {
			t.Fatal(err)
		}
		_, err := pool.Exec(ctx, q, userID)
		wantSQLState(t, err, uniqueViolation, "duplicate (user_id, idempotency_key)")
	})

	t.Run("paid order without paid_at", func(t *testing.T) {
		_, err := pool.Exec(ctx, `INSERT INTO orders (user_id, status, total_cents, idempotency_key)
			VALUES ($1, 'paid', 100, 'idem-key-0002')`, userID)
		wantSQLState(t, err, checkViolation, "paid order without paid_at")
	})

	t.Run("order line quantity above 5", func(t *testing.T) {
		var orderID string
		if err := pool.QueryRow(ctx, `INSERT INTO orders (user_id, status, total_cents, idempotency_key)
			VALUES ($1, 'failed', 0, 'idem-key-0003') RETURNING id`, userID).Scan(&orderID); err != nil {
			t.Fatal(err)
		}
		_, err := pool.Exec(ctx, `INSERT INTO order_items (order_id, offer_id, product_id, product_title,
				platform_name, region_name, seller_name, unit_price_cents, quantity)
			SELECT $1, o.id, o.product_id, 't', 'p', 'r', 's', 100, 6 FROM offers o LIMIT 1`, orderID)
		wantSQLState(t, err, checkViolation, "quantity 6")
	})

	t.Run("payment storing more than last four digits", func(t *testing.T) {
		_, err := pool.Exec(ctx, `INSERT INTO payments (order_id, provider, status, amount_cents, card_last4)
			SELECT id, 'simulated', 'declined', 0, '42424' FROM orders LIMIT 1`)
		if err == nil {
			t.Error("a 5-digit card fragment was accepted")
		}
	})

	t.Run("email unique regardless of case", func(t *testing.T) {
		_, err := pool.Exec(ctx, `INSERT INTO users (email, password_hash, display_name)
			VALUES ('BUYER@example.com', 'x', 'Other')`)
		wantSQLState(t, err, uniqueViolation, "same email in different case")
	})
}
