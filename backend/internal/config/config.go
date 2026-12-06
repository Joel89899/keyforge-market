// Package config reads server settings from environment variables.
package config

import (
	"errors"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Host             string // interface to listen on; empty means all (needed in containers)
	Port             string // HTTP port to listen on
	DatabaseURL      string // Postgres connection string for app traffic (Neon: the pooled one)
	MigrationURL     string // for migrations and the seed: DATABASE_URL_UNPOOLED if set, else DatabaseURL
	KeyEncryptionKey string // base64 32-byte key that encrypts digital key codes at rest
	AppOrigin        string // browser origin allowed to send state-changing requests
	CookieSecure     bool   // HTTPS-only session cookie
	ProxyHops        int    // trusted proxies appending X-Forwarded-For (0: ignore the header)
	StaticDir        string // built frontend to serve outside /api (empty: API only, as in development)
}

// Load reads the environment. DATABASE_URL and KEY_ENCRYPTION_KEY are required; DATABASE_URL_UNPOOLED
// is optional (Neon's direct string, used for migrations and the seed). PORT defaults to 8081,
// APP_ORIGIN to the Vite dev server, COOKIE_SECURE to false (set it to true in production). HOST is
// empty (all interfaces) unless set; the e2e server sets 127.0.0.1. STATIC_DIR is the built
// frontend to serve (the container image sets it); empty serves the API only. TRUST_PROXY=true
// reads the client address from X-Forwarded-For, TRUSTED_PROXY_HOPS (default 1) entries from the
// right; set it only behind proxies that append that header.
func Load() (Config, error) {
	c := Config{
		Host:             os.Getenv("HOST"),
		Port:             getenv("PORT", "8081"),
		DatabaseURL:      os.Getenv("DATABASE_URL"),
		KeyEncryptionKey: os.Getenv("KEY_ENCRYPTION_KEY"),
		AppOrigin:        strings.TrimSuffix(getenv("APP_ORIGIN", "http://localhost:5173"), "/"),
		CookieSecure:     os.Getenv("COOKIE_SECURE") == "true",
		StaticDir:        os.Getenv("STATIC_DIR"),
	}
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is not set")
	}
	// Migrations hold a session-level advisory lock, which Neon's pooler does not support, so they
	// use the direct connection when one is given.
	c.MigrationURL = getenv("DATABASE_URL_UNPOOLED", c.DatabaseURL)
	if os.Getenv("TRUST_PROXY") == "true" {
		// How many proxies append to X-Forwarded-For before the server: 1 for a single reverse
		// proxy, 2 on Render (Cloudflare, then Render's proxy). The visitor's address is that many
		// entries from the right; anything further left is client-supplied.
		hops, err := strconv.Atoi(getenv("TRUSTED_PROXY_HOPS", "1"))
		if err != nil || hops < 1 || hops > 5 {
			return c, errors.New("TRUSTED_PROXY_HOPS must be a whole number from 1 to 5")
		}
		c.ProxyHops = hops
	}
	if c.KeyEncryptionKey == "" {
		return c, errors.New("KEY_ENCRYPTION_KEY is not set (generate one with: openssl rand -base64 32)")
	}
	return c, nil
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
