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

func TestProxyHops(t *testing.T) {
	cases := []struct {
		trust, hops string
		want        int
		wantErr     bool
	}{
		{"", "", 0, false},      // no proxy trusted: the header is ignored
		{"", "2", 0, false},     // hops mean nothing unless TRUST_PROXY=true
		{"true", "", 1, false},  // one proxy by default
		{"true", "2", 2, false}, // Render: Cloudflare, then Render's proxy
		{"true", "0", 0, true},  // trusting the header with zero proxies would trust the client
		{"true", "x", 0, true},  // typos must stop the server, not silently pick a default
		{"true", "9", 0, true},  // no real deployment has that many appending proxies
	}
	for _, tc := range cases {
		t.Setenv("KEY_ENCRYPTION_KEY", "k")
		t.Setenv("DATABASE_URL", "postgres://app@local/db")
		t.Setenv("TRUST_PROXY", tc.trust)
		t.Setenv("TRUSTED_PROXY_HOPS", tc.hops)
		c, err := Load()
		if tc.wantErr {
			if err == nil {
				t.Errorf("TRUST_PROXY=%q TRUSTED_PROXY_HOPS=%q: want an error", tc.trust, tc.hops)
			}
			continue
		}
		if err != nil || c.ProxyHops != tc.want {
			t.Errorf("TRUST_PROXY=%q TRUSTED_PROXY_HOPS=%q: ProxyHops = %d, err %v; want %d", tc.trust, tc.hops, c.ProxyHops, err, tc.want)
		}
	}
}
