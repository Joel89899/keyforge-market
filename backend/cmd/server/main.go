// Command server runs the marketplace JSON API.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/config"
	"keyforge/internal/db"
	"keyforge/internal/httpapi"
	"keyforge/internal/keyvault"
	"keyforge/internal/payment"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	// Fail at startup, not at the first key reveal, if the encryption key is malformed.
	vault, err := keyvault.New(cfg.KeyEncryptionKey)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Free hosting tiers have no separate release step, so the server applies pending migrations
	// itself. goose takes a Postgres advisory lock, so two instances cannot migrate at once.
	if err := db.Migrate(ctx, cfg.DatabaseURL); err != nil {
		return err
	}

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	srv := &http.Server{
		Addr: net.JoinHostPort(cfg.Host, cfg.Port),
		Handler: httpapi.New(pool, httpapi.Options{
			AppOrigin: cfg.AppOrigin, CookieSecure: cfg.CookieSecure, TrustProxy: cfg.TrustProxy,
			Vault: vault, Payment: payment.Simulated{},
		}).Routes(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	stop() // a second Ctrl-C now ends the process at once instead of waiting for Shutdown

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}
