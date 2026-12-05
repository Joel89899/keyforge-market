-- +goose Up
-- SHA-256 of the cart an order was placed with (offer ids and quantities). A retry with the same
-- Idempotency-Key must send the same cart; a different cart under a used key is refused instead of
-- returning an unrelated order.
ALTER TABLE orders ADD COLUMN request_hash bytea NOT NULL DEFAULT '\x'::bytea;

-- +goose Down
ALTER TABLE orders DROP COLUMN request_hash;
