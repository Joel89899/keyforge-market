// Command seed applies migrations and fills an empty database with the demo catalog.
//
//	go run ./cmd/seed          # refuses if products already exist
//	go run ./cmd/seed -reset   # deletes ALL data (users and orders too) and reseeds
package main

import (
	"context"
	"flag"
	"fmt"
	"os"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/config"
	"keyforge/internal/db"
	"keyforge/internal/keyvault"
	"keyforge/internal/seed"
)

func main() {
	reset := flag.Bool("reset", false, "delete all data, including users and orders, before seeding")
	flag.Parse()
	if err := run(*reset); err != nil {
		fmt.Fprintln(os.Stderr, "seed:", err)
		os.Exit(1)
	}
}

func run(reset bool) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	vault, err := keyvault.New(cfg.KeyEncryptionKey)
	if err != nil {
		return err
	}
	ctx := context.Background()
	if err := db.Migrate(ctx, cfg.MigrationURL); err != nil {
		return err
	}
	pool, err := pgxpool.New(ctx, cfg.MigrationURL) // a one-off admin job: direct connection
	if err != nil {
		return err
	}
	defer pool.Close()

	s, err := seed.Run(ctx, pool, vault, seed.Options{Reset: reset})
	if err != nil {
		return err
	}
	fmt.Printf("seeded: %d platforms, %d regions, %d products, %d sellers, %d offers (%d with a single key), %d keys, %d home sections, %d users\n",
		s.Platforms, s.Regions, s.Products, s.Sellers, s.Offers, s.SingleKeyOffers, s.Keys, s.HomeSections, s.Users)
	fmt.Printf("demo account: %s / %s\n", seed.DemoEmail, seed.DemoPassword)
	return nil
}
