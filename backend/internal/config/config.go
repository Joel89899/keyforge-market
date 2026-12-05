// Package config reads server settings from environment variables.
package config

import (
	"errors"
	"os"
)

type Config struct {
	Port        string // HTTP port to listen on
	DatabaseURL string // Postgres connection string
}

// Load reads the environment. DATABASE_URL is required; PORT defaults to 8081.
func Load() (Config, error) {
	c := Config{
		Port:        getenv("PORT", "8081"),
		DatabaseURL: os.Getenv("DATABASE_URL"),
	}
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is not set")
	}
	return c, nil
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
