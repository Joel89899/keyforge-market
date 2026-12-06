// Package config reads server settings from environment variables.
package config

import (
	"errors"
	"os"
	"regexp"
	"strconv"
	"strings"
)

type Config struct {
	Host             string    // interface to listen on; empty means all (needed in containers)
	Port             string    // HTTP port to listen on
	DatabaseURL      string    // Postgres connection string for app traffic (Neon: the pooled one)
	MigrationURL     string    // for migrations and the seed: DATABASE_URL_UNPOOLED if set, else DatabaseURL
	KeyEncryptionKey string    // base64 32-byte key that encrypts digital key codes at rest
	AppOrigin        string    // browser origin allowed to send state-changing requests
	CookieSecure     bool      // HTTPS-only session cookie
	ClientIPHeader   string    // "CF-Connecting-IP": take the client address from it (Render); empty: off
	ProxyHops        int       // trusted proxies appending X-Forwarded-For (0: ignore the header)
	StaticDir        string    // built frontend to serve outside /api (empty: API only, as in development)
	Firebase         *Firebase // Google sign-in through Firebase Authentication; nil: off
	Warnings         []string  // settings that were ignored; the server logs them at startup (no values)
}

// Firebase is the public web configuration of a Firebase project (none of it is secret).
type Firebase struct {
	ProjectID  string
	APIKey     string
	AuthDomain string
}

var (
	firebaseProjectID = regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)
	firebaseAPIKey    = regexp.MustCompile(`^[A-Za-z0-9_-]{20,100}$`)
	hostname          = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$`)
)

// loadFirebase reads FIREBASE_PROJECT_ID and FIREBASE_API_KEY (both, or neither) and the optional
// FIREBASE_AUTH_DOMAIN (default <project>.firebaseapp.com). The values end up in the page's
// Content-Security-Policy and the token issuer check, so they must match the exact formats.
func loadFirebase() (*Firebase, error) {
	f := Firebase{ProjectID: os.Getenv("FIREBASE_PROJECT_ID"), APIKey: os.Getenv("FIREBASE_API_KEY"),
		AuthDomain: os.Getenv("FIREBASE_AUTH_DOMAIN")}
	if f.ProjectID == "" && f.APIKey == "" {
		return nil, nil
	}
	if !firebaseProjectID.MatchString(f.ProjectID) {
		return nil, errors.New("FIREBASE_PROJECT_ID must be a Firebase project ID (set it together with FIREBASE_API_KEY)")
	}
	if !firebaseAPIKey.MatchString(f.APIKey) {
		return nil, errors.New("FIREBASE_API_KEY must be the project's web API key (set it together with FIREBASE_PROJECT_ID)")
	}
	if f.AuthDomain == "" {
		f.AuthDomain = f.ProjectID + ".firebaseapp.com"
	}
	if !hostname.MatchString(f.AuthDomain) {
		return nil, errors.New("FIREBASE_AUTH_DOMAIN must be a host name such as <project>.firebaseapp.com")
	}
	return &f, nil
}

// Load reads the environment. DATABASE_URL and KEY_ENCRYPTION_KEY are required; DATABASE_URL_UNPOOLED
// is optional (Neon's direct string, used for migrations and the seed). PORT defaults to 8081,
// APP_ORIGIN to the Vite dev server, COOKIE_SECURE to false (set it to true in production). HOST is
// empty (all interfaces) unless set; the e2e server sets 127.0.0.1. STATIC_DIR is the built
// frontend to serve (the container image sets it); empty serves the API only.
//
// The client address for rate limits (decision 41): CLIENT_IP_HEADER=CF-Connecting-IP reads that
// header, which Cloudflare sets on all public traffic to a Render web service. For a host with its
// own documented reverse proxies instead, TRUST_PROXY=true reads X-Forwarded-For,
// TRUSTED_PROXY_HOPS (default 1) entries from the right. When both are set, CLIENT_IP_HEADER wins
// and the old pair is ignored with a startup warning, so a rollout that adds the new variable
// before removing the old ones never stops or changes source halfway.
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
	if h := strings.TrimSpace(os.Getenv("CLIENT_IP_HEADER")); h != "" {
		// Only a header a trusted edge sets and clients cannot supply; Cloudflare's is the one this
		// deployment has evidence for. Anything else is a typo or an untrusted header.
		if !strings.EqualFold(h, "CF-Connecting-IP") {
			return c, errors.New("CLIENT_IP_HEADER must be CF-Connecting-IP or empty")
		}
		if os.Getenv("TRUST_PROXY") != "" || os.Getenv("TRUSTED_PROXY_HOPS") != "" {
			c.Warnings = append(c.Warnings, "CLIENT_IP_HEADER is set, so TRUST_PROXY and TRUSTED_PROXY_HOPS are ignored; remove them")
		}
		c.ClientIPHeader = "CF-Connecting-IP"
	} else if os.Getenv("TRUST_PROXY") == "true" {
		// How many reverse proxies append to X-Forwarded-For before the server, as documented by
		// the host: the visitor's address is that many entries from the right; anything further
		// left is client-supplied. Not for Render, whose hop count is not documented.
		hops, err := strconv.Atoi(getenv("TRUSTED_PROXY_HOPS", "1"))
		if err != nil || hops < 1 || hops > 5 {
			return c, errors.New("TRUSTED_PROXY_HOPS must be a whole number from 1 to 5")
		}
		c.ProxyHops = hops
	}
	fb, err := loadFirebase()
	if err != nil {
		return c, err
	}
	c.Firebase = fb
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
