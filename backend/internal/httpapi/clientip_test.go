package httpapi

import (
	"net/http/httptest"
	"testing"
)

// On Render, Cloudflare appends the visitor's address to X-Forwarded-For and Render's proxy then
// appends the Cloudflare edge address it received the request from. Anything to the left of those
// two entries came from the client. Measured live on 2026-12-06: the last entry changes between
// requests from one machine whatever the client sends, so it is a proxy address, not the visitor.
// Addresses below are documentation ranges (RFC 5737, RFC 3849).
func TestClientIPBehindTwoProxiesSkipsTheEdgeAndIgnoresSpoofedEntries(t *testing.T) {
	const visitor = "198.51.100.23"
	cases := map[string][]string{
		"no client header":              {visitor + ", 203.0.113.9"},
		"spoofed client entry":          {"10.0.0.1, " + visitor + ", 203.0.113.9"},
		"several spoofed entries":       {"1.2.3.4, 10.0.0.7 ,  " + visitor + ",203.0.113.200"},
		"chain split over header lines": {"10.0.0.1", visitor + ", 203.0.113.9"},
	}
	for name, lines := range cases {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/api/auth/signup", nil)
			r.RemoteAddr = "10.21.157.68:41000"
			for _, l := range lines {
				r.Header.Add("X-Forwarded-For", l)
			}
			if got := clientIP(r, 2); got != visitor {
				t.Fatalf("clientIP = %q, want the address the first trusted proxy appended (%q)", got, visitor)
			}
		})
	}
}

func TestClientIPBehindOneProxyUsesTheLastEntry(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "10.21.157.68:41000"
	r.Header.Set("X-Forwarded-For", "10.0.0.1, 198.51.100.23")
	if got := clientIP(r, 1); got != "198.51.100.23" {
		t.Fatalf("clientIP = %q, want 198.51.100.23", got)
	}
}

func TestClientIPNormalisesIPv6(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.Header.Set("X-Forwarded-For", "2001:DB8:0:0::1, 203.0.113.9")
	if got := clientIP(r, 2); got != "2001:db8::1" {
		t.Fatalf("clientIP = %q, want 2001:db8::1 (one spelling, one rate-limit key)", got)
	}
}

// When the chain is shorter than the trusted proxies, or the trusted entry is not an address, the
// request did not come through the proxies as configured. Falling back to the connection address
// shares one stricter budget instead of letting a client-chosen value pick its own.
func TestClientIPFallsBackToTheConnectionWhenTheChainIsNotTrustworthy(t *testing.T) {
	cases := map[string]string{
		"no header":             "",
		"too short":             "198.51.100.23",
		"trusted entry garbage": "10.0.0.1, not-an-ip, 203.0.113.9",
		"empty trusted entry":   "10.0.0.1, , 203.0.113.9",
	}
	for name, xff := range cases {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/", nil)
			r.RemoteAddr = "10.21.157.68:41000"
			if xff != "" {
				r.Header.Set("X-Forwarded-For", xff)
			}
			if got := clientIP(r, 2); got != "10.21.157.68" {
				t.Fatalf("clientIP = %q, want the connection address", got)
			}
		})
	}
}

func TestClientIPIgnoresTheHeaderWhenNoProxyIsTrusted(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "192.0.2.5:5000"
	r.Header.Set("X-Forwarded-For", "198.51.100.23")
	if got := clientIP(r, 0); got != "192.0.2.5" {
		t.Fatalf("clientIP = %q, want 192.0.2.5", got)
	}
}
