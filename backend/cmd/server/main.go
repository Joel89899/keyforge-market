// Command server runs the marketplace JSON API and, when STATIC_DIR is set, serves the built
// frontend from the same origin.
package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/config"
	"keyforge/internal/db"
	"keyforge/internal/firebaseauth"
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
	for _, w := range cfg.Warnings {
		slog.Warn("config", "warning", w)
	}

	// Fail at startup, not at the first key reveal, if the encryption key is malformed.
	vault, err := keyvault.New(cfg.KeyEncryptionKey)
	if err != nil {
		return err
	}

	// Fail at startup if the built frontend was asked for but is not there.
	var static fs.FS
	if cfg.StaticDir != "" {
		static = os.DirFS(cfg.StaticDir)
		if _, err := fs.Stat(static, "index.html"); err != nil {
			return fmt.Errorf("STATIC_DIR %q has no index.html (build the frontend first): %w", cfg.StaticDir, err)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Free hosting tiers have no separate release step, so the server applies pending migrations
	// itself. goose takes a Postgres advisory lock, so two instances cannot migrate at once.
	if err := db.Migrate(ctx, cfg.MigrationURL); err != nil {
		return err
	}

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	var google *httpapi.GoogleSignIn
	if f := cfg.Firebase; f != nil {
		google = &httpapi.GoogleSignIn{
			Web:      httpapi.FirebaseWebConfig{APIKey: f.APIKey, AuthDomain: f.AuthDomain, ProjectID: f.ProjectID},
			Verifier: firebaseauth.New(f.ProjectID),
		}
	}

	srv := &http.Server{
		Addr: net.JoinHostPort(cfg.Host, cfg.Port),
		Handler: httpapi.New(pool, httpapi.Options{
			AppOrigin: cfg.AppOrigin, CookieSecure: cfg.CookieSecure, ClientAddress: httpapi.ClientAddressSource{Header: cfg.ClientIPHeader, ProxyHops: cfg.ProxyHops},
			Vault: vault, Payment: payment.Simulated{}, Static: static, Google: google,
		}).Routes(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", srv.Addr, "serving_app", static != nil, "google_sign_in", google != nil,
			"client_address", clientAddressSource(cfg))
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

// clientAddressSource names where rate limits take the client's address from, for the startup log.
func clientAddressSource(cfg config.Config) string {
	switch {
	case cfg.ClientIPHeader != "":
		return cfg.ClientIPHeader
	case cfg.ProxyHops > 0:
		return "X-Forwarded-For, " + strconv.Itoa(cfg.ProxyHops) + " from the right"
	}
	return "connection"
}
