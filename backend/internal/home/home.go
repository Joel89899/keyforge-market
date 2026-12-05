// Package home assembles the homepage from the home_sections table.
//
// The table decides which sections appear, in what order, with what title and settings.
// Each section kind has its own provider with its own data source:
//   - featured:     an editorial pick named in the section's config;
//   - best_sellers: products ranked by recent sales (seeded history plus real paid orders);
//   - deals:        in-stock products ranked by discount from list price.
//
// The frontend first asks for the layout, then loads each section separately, so one failing
// section does not break the rest of the page.
package home

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/catalog"
)

var ErrNotFound = errors.New("home: section not found")

type SectionRef struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	Title string `json:"title"`
}

type Section struct {
	SectionRef
	Data any `json:"data"`
}

// Provider loads one section kind's content from its own source.
type Provider func(ctx context.Context, cat *catalog.Store, config json.RawMessage) (any, error)

type Service struct {
	db        *pgxpool.Pool
	cat       *catalog.Store
	providers map[string]Provider
}

func NewService(db *pgxpool.Pool, cat *catalog.Store) *Service {
	return &Service{db: db, cat: cat, providers: map[string]Provider{
		"featured":     featured,
		"best_sellers": bestSellers,
		"deals":        deals,
	}}
}

// Layout returns the enabled sections in display order.
func (s *Service) Layout(ctx context.Context) ([]SectionRef, error) {
	rows, err := s.db.Query(ctx, `SELECT id, kind, title FROM home_sections WHERE enabled ORDER BY position`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (SectionRef, error) {
		var ref SectionRef
		err := r.Scan(&ref.ID, &ref.Kind, &ref.Title)
		return ref, err
	})
}

// Section loads one enabled section's content. Disabled or unknown ids return ErrNotFound.
func (s *Service) Section(ctx context.Context, id string) (Section, error) {
	var sec Section
	var cfg json.RawMessage
	err := s.db.QueryRow(ctx, `SELECT id, kind, title, config FROM home_sections WHERE id = $1 AND enabled`, id).
		Scan(&sec.ID, &sec.Kind, &sec.Title, &cfg)
	if errors.Is(err, pgx.ErrNoRows) {
		return sec, ErrNotFound
	}
	if err != nil {
		return sec, err
	}
	provider, ok := s.providers[sec.Kind]
	if !ok {
		return sec, fmt.Errorf("home: no provider for section kind %q", sec.Kind)
	}
	sec.Data, err = provider(ctx, s.cat, cfg)
	if err != nil {
		return sec, fmt.Errorf("home: section %s: %w", sec.ID, err)
	}
	return sec, nil
}

// ---------- providers ----------

type featuredConfig struct {
	ProductSlug string `json:"product_slug"`
}

type FeaturedData struct {
	Product catalog.ProductSummary `json:"product"`
	Blurb   string                 `json:"blurb"`
}

func featured(ctx context.Context, cat *catalog.Store, raw json.RawMessage) (any, error) {
	var cfg featuredConfig
	if err := json.Unmarshal(raw, &cfg); err != nil || cfg.ProductSlug == "" {
		return nil, errors.New("featured: config needs product_slug")
	}
	p, err := cat.Product(ctx, cfg.ProductSlug)
	if err != nil {
		return nil, fmt.Errorf("featured product %q: %w", cfg.ProductSlug, err)
	}
	return FeaturedData{Product: p.ProductSummary, Blurb: p.Description}, nil
}

type listConfig struct {
	Limit int `json:"limit"`
}

type ProductsData struct {
	Products []catalog.ProductSummary `json:"products"`
}

func productList(sort string) Provider {
	return func(ctx context.Context, cat *catalog.Store, raw json.RawMessage) (any, error) {
		cfg := listConfig{Limit: 8}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &cfg); err != nil {
				return nil, fmt.Errorf("config: %w", err)
			}
		}
		if cfg.Limit < 1 || cfg.Limit > 24 {
			return nil, fmt.Errorf("config: limit %d outside 1-24", cfg.Limit)
		}
		res, err := cat.List(ctx, catalog.ListParams{
			Words: []string{}, Sort: sort, InStockOnly: true, Page: 1, PageSize: cfg.Limit,
		})
		if err != nil {
			return nil, err
		}
		return ProductsData{Products: res.Items}, nil
	}
}

var (
	bestSellers = productList(catalog.SortPopular)
	deals       = productList(catalog.SortDiscount)
)
