// Package config reads server settings from environment variables.
package config

import (
	"errors"
	"os"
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
	TrustProxy       bool   // take the client address from the proxy's X-Forwarded-For entry
	StaticDir        string // built frontend to serve outside /api (empty: API only, as in development)
}

// Load reads the environment. DATABASE_URL and KEY_ENCRYPTION_KEY are required; DATABASE_URL_UNPOOLED
// is optional (Neon's direct string, used for migrations and the seed). PORT defaults to 8081,
// APP_ORIGIN to the Vite dev server, COOKIE_SECURE to false (set it to true in production). HOST is
// empty (all interfaces) unless set; the e2e server sets 127.0.0.1. STATIC_DIR is the built
// frontend to serve (the container image sets it); empty serves the API only.
func Load() (Config, error) {
	c := Config{
		Host:             os.Getenv("HOST"),
		Port:             getenv("PORT", "8081"),
		DatabaseURL:      os.Getenv("DATABASE_URL"),
		KeyEncryptionKey: os.Getenv("KEY_ENCRYPTION_KEY"),
		AppOrigin:        strings.TrimSuffix(getenv("APP_ORIGIN", "http://localhost:5173"), "/"),
		CookieSecure:     os.Getenv("COOKIE_SECURE") == "true",
		TrustProxy:       os.Getenv("TRUST_PROXY") == "true",
		StaticDir:        os.Getenv("STATIC_DIR"),
	}
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is not set")
	}
	// Migrations hold a session-level advisory lock, which Neon's pooler does not support, so they
	// use the direct connection when one is given.
	c.MigrationURL = getenv("DATABASE_URL_UNPOOLED", c.DatabaseURL)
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
