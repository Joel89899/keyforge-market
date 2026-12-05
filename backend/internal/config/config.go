// Package config reads server settings from environment variables.
package config

import (
	"errors"
	"os"
)

type Config struct {
	Port             string // HTTP port to listen on
	DatabaseURL      string // Postgres connection string
	KeyEncryptionKey string // base64 32-byte key that encrypts digital key codes at rest
}

// Load reads the environment. DATABASE_URL and KEY_ENCRYPTION_KEY are required; PORT defaults to 8081.
func Load() (Config, error) {
	c := Config{
		Port:             getenv("PORT", "8081"),
		DatabaseURL:      os.Getenv("DATABASE_URL"),
		KeyEncryptionKey: os.Getenv("KEY_ENCRYPTION_KEY"),
	}
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is not set")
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
