package orders

import (
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/keyvault"
	"keyforge/internal/payment"
)

type Service struct {
	db      *pgxpool.Pool
	vault   *keyvault.Vault
	payment payment.Provider
	Now     func() time.Time
}

func NewService(db *pgxpool.Pool, vault *keyvault.Vault, p payment.Provider) *Service {
	return &Service{db: db, vault: vault, payment: p, Now: time.Now}
}
