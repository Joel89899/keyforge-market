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
		{"true", "2", 2, false}, // two documented appending proxies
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

func TestClientIPHeader(t *testing.T) {
	cases := []struct {
		header, trust string
		hops          string
		want          string
		wantErr       bool
	}{
		{"", "", "", "", false},
		{"CF-Connecting-IP", "", "", "CF-Connecting-IP", false},
		{" cf-connecting-ip ", "", "", "CF-Connecting-IP", false}, // header names are case-insensitive
		{"X-Forwarded-For", "", "", "", true},                     // client-extendable: never a single trusted value
		{"X-Real-IP", "", "", "", true},                           // not set by this deployment's edge
		{"CF-Connecting-IP", "true", "", "", true},                // two sources would be ambiguous
		{"CF-Connecting-IP", "false", "", "", true},               // a leftover TRUST_PROXY must be removed
		{"CF-Connecting-IP", "", "2", "", true},                   // and a leftover hop count too
	}
	for _, tc := range cases {
		t.Setenv("KEY_ENCRYPTION_KEY", "k")
		t.Setenv("DATABASE_URL", "postgres://app@local/db")
		t.Setenv("CLIENT_IP_HEADER", tc.header)
		t.Setenv("TRUST_PROXY", tc.trust)
		t.Setenv("TRUSTED_PROXY_HOPS", tc.hops)
		c, err := Load()
		if tc.wantErr {
			if err == nil {
				t.Errorf("CLIENT_IP_HEADER=%q TRUST_PROXY=%q TRUSTED_PROXY_HOPS=%q: want an error", tc.header, tc.trust, tc.hops)
			}
			continue
		}
		if err != nil || c.ClientIPHeader != tc.want || c.ProxyHops != 0 {
			t.Errorf("CLIENT_IP_HEADER=%q: got %q hops %d err %v, want %q", tc.header, c.ClientIPHeader, c.ProxyHops, err, tc.want)
		}
	}
}

func TestFirebaseSettings(t *testing.T) {
	base := func() {
		t.Setenv("KEY_ENCRYPTION_KEY", "k")
		t.Setenv("DATABASE_URL", "postgres://app@local/db")
		t.Setenv("FIREBASE_PROJECT_ID", "")
		t.Setenv("FIREBASE_API_KEY", "")
		t.Setenv("FIREBASE_AUTH_DOMAIN", "")
	}
	base()
	if c, err := Load(); err != nil || c.Firebase != nil {
		t.Fatalf("nothing set: Firebase = %+v, err %v; want off", c.Firebase, err)
	}

	base()
	t.Setenv("FIREBASE_PROJECT_ID", "keyforge-market-1a2b")
	t.Setenv("FIREBASE_API_KEY", "AIzaSyD-not_a_real_key_0123456789abcd")
	c, err := Load()
	if err != nil || c.Firebase == nil {
		t.Fatalf("project and key set: %+v %v", c.Firebase, err)
	}
	if c.Firebase.AuthDomain != "keyforge-market-1a2b.firebaseapp.com" {
		t.Errorf("default auth domain %q", c.Firebase.AuthDomain)
	}

	bad := map[string][2]string{
		"only the project":         {"FIREBASE_API_KEY", ""},
		"only the key":             {"FIREBASE_PROJECT_ID", ""},
		"project with a space":     {"FIREBASE_PROJECT_ID", "keyforge market"},
		"project injecting policy": {"FIREBASE_PROJECT_ID", "x; script-src *"},
		"key with a quote":         {"FIREBASE_API_KEY", "AIza'abc"},
		"auth domain with a path":  {"FIREBASE_AUTH_DOMAIN", "evil.example/x"},
		"auth domain with policy":  {"FIREBASE_AUTH_DOMAIN", "a.example; script-src *"},
	}
	for name, kv := range bad {
		base()
		t.Setenv("FIREBASE_PROJECT_ID", "keyforge-market-1a2b")
		t.Setenv("FIREBASE_API_KEY", "AIzaSyD-not_a_real_key_0123456789abcd")
		t.Setenv(kv[0], kv[1])
		if _, err := Load(); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
}
