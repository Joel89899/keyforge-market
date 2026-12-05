// Package orders prices carts, places and pays for orders, and hands out purchased keys.
package orders

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// Line is one cart line as the client sends it: which offer and how many. Never a price.
type Line struct {
	OfferID  int64 `json:"offer_id"`
	Quantity int   `json:"quantity"`
}

type QuoteProduct struct {
	Slug     string `json:"slug"`
	Title    string `json:"title"`
	Platform string `json:"platform"`
	Region   string `json:"region"`
	HueA     int    `json:"cover_hue_a"`
	HueB     int    `json:"cover_hue_b"`
}

type QuoteSeller struct {
	Name     string  `json:"name"`
	Rating   float64 `json:"rating"`
	Verified bool    `json:"verified"`
}

// Line statuses in a quote.
const (
	LineOK                = "ok"
	LineInsufficientStock = "insufficient_stock" // fewer keys left than requested (maybe zero)
	LineUnavailable       = "unavailable"        // offer unknown or withdrawn
)

type QuoteLine struct {
	OfferID        int64        `json:"offer_id"`
	Quantity       int          `json:"quantity"`
	Status         string       `json:"status"`
	Available      int          `json:"available"`
	UnitPriceCents int          `json:"unit_price_cents"`
	LineTotalCents int          `json:"line_total_cents"`
	Product        QuoteProduct `json:"product"`
	Seller         QuoteSeller  `json:"seller"`
}

type Quote struct {
	Lines       []QuoteLine `json:"lines"`
	TotalCents  int         `json:"total_cents"` // sum of the OK lines
	Purchasable bool        `json:"purchasable"` // every line is OK
}

// Quote prices a cart from the current offers. It reads stock without locking, so it is a
// preview: checkout re-checks everything inside its transaction.
func (s *Service) Quote(ctx context.Context, lines []Line) (Quote, error) {
	q := Quote{Lines: make([]QuoteLine, 0, len(lines)), Purchasable: len(lines) > 0}
	for _, l := range lines {
		ql := QuoteLine{OfferID: l.OfferID, Quantity: l.Quantity}
		err := s.db.QueryRow(ctx, `
SELECT o.price_cents, p.slug, p.title, pl.name, r.name, p.cover_hue_a, p.cover_hue_b,
       se.name, se.rating::float8, se.verified,
       (SELECT count(*) FROM digital_keys k WHERE k.offer_id = o.id AND k.status = 'available')
FROM offers o
JOIN products p ON p.id = o.product_id
JOIN platforms pl ON pl.id = p.platform_id
JOIN regions r ON r.id = p.region_id
JOIN sellers se ON se.id = o.seller_id
WHERE o.id = $1 AND o.active`, l.OfferID).Scan(
			&ql.UnitPriceCents, &ql.Product.Slug, &ql.Product.Title, &ql.Product.Platform, &ql.Product.Region,
			&ql.Product.HueA, &ql.Product.HueB, &ql.Seller.Name, &ql.Seller.Rating, &ql.Seller.Verified, &ql.Available)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			ql.Status = LineUnavailable
		case err != nil:
			return Quote{}, err
		case ql.Available < l.Quantity:
			ql.Status = LineInsufficientStock
		default:
			ql.Status = LineOK
			ql.LineTotalCents = ql.UnitPriceCents * l.Quantity
			q.TotalCents += ql.LineTotalCents
		}
		if ql.Status != LineOK {
			q.Purchasable = false
		}
		q.Lines = append(q.Lines, ql)
	}
	return q, nil
}
