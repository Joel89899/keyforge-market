package config

import "testing"

// Neon gives two strings: pooled (DATABASE_URL, for app traffic) and direct
// (DATABASE_URL_UNPOOLED). Migrations take a session-level advisory lock, which the pooler does
// not support, so they must use the direct one when it is set.
func TestMigrationURLPrefersTheDirectConnection(t *testing.T) {
	t.Setenv("KEY_ENCRYPTION_KEY", "k")
	t.Setenv("DATABASE_URL", "postgres://app@pooled/db")
	t.Setenv("DATABASE_URL_UNPOOLED", "postgres://app@direct/db")
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.DatabaseURL != "postgres://app@pooled/db" {
		t.Errorf("DatabaseURL = %q, want the pooled string for app traffic", c.DatabaseURL)
	}
	if c.MigrationURL != "postgres://app@direct/db" {
		t.Errorf("MigrationURL = %q, want the direct string", c.MigrationURL)
	}
}

func TestMigrationURLFallsBackToDatabaseURL(t *testing.T) {
	t.Setenv("KEY_ENCRYPTION_KEY", "k")
	t.Setenv("DATABASE_URL", "postgres://app@local/db")
	t.Setenv("DATABASE_URL_UNPOOLED", "")
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.MigrationURL != "postgres://app@local/db" {
		t.Errorf("MigrationURL = %q, want DATABASE_URL when no direct string is set", c.MigrationURL)
	}
}
