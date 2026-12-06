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
	const legacyWarning = "CLIENT_IP_HEADER is set, so TRUST_PROXY and TRUSTED_PROXY_HOPS are ignored; remove them"
	cases := []struct {
		name               string
		header, trust, hop string
		want               string
		wantWarning        bool
		wantErr            bool
	}{
		{"off", "", "", "", "", false, false},
		{"Render", "CF-Connecting-IP", "", "", "CF-Connecting-IP", false, false},
		{"header names are case-insensitive", " cf-connecting-ip ", "", "", "CF-Connecting-IP", false, false},
		{"client-extendable header refused", "X-Forwarded-For", "", "", "", false, true},
		{"header this edge does not set refused", "X-Real-IP", "", "", "", false, true},
		{"an invalid header is refused even with legacy settings", "X-Real-IP", "true", "2", "", false, true},
		// Rollout on Render: the old TRUST_PROXY/TRUSTED_PROXY_HOPS may still be set when the new
		// variable arrives. The header wins, the old pair is ignored, and the start log says so.
		{"stale legacy pair", "CF-Connecting-IP", "true", "2", "CF-Connecting-IP", true, false},
		{"stale TRUST_PROXY only", "CF-Connecting-IP", "true", "", "CF-Connecting-IP", true, false},
		{"stale hop count only", "CF-Connecting-IP", "", "2", "CF-Connecting-IP", true, false},
		{"stale invalid hop count", "CF-Connecting-IP", "true", "x", "CF-Connecting-IP", true, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("KEY_ENCRYPTION_KEY", "k")
			t.Setenv("DATABASE_URL", "postgres://app@local/db")
			t.Setenv("CLIENT_IP_HEADER", tc.header)
			t.Setenv("TRUST_PROXY", tc.trust)
			t.Setenv("TRUSTED_PROXY_HOPS", tc.hop)
			c, err := Load()
			if tc.wantErr {
				if err == nil {
					t.Fatal("want an error")
				}
				return
			}
			if err != nil || c.ClientIPHeader != tc.want || c.ProxyHops != 0 {
				t.Fatalf("got header %q hops %d err %v, want %q and no hops", c.ClientIPHeader, c.ProxyHops, err, tc.want)
			}
			warned := len(c.Warnings) == 1 && c.Warnings[0] == legacyWarning
			if warned != tc.wantWarning || (!tc.wantWarning && len(c.Warnings) > 0) {
				t.Fatalf("warnings %q, want legacy warning: %v", c.Warnings, tc.wantWarning)
			}
		})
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
