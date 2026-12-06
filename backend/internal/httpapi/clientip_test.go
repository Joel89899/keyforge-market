package httpapi

import (
	"bytes"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
)

// Addresses below are documentation ranges (RFC 5737, RFC 3849).

var cloudflare = ClientAddressSource{Header: "CF-Connecting-IP"}

// On a public Render web service every request passes Cloudflare, which puts the visitor's address
// in CF-Connecting-IP (one address) and refuses requests whose client already sent that header
// (Render's PocketBase article, Cloudflare error 1000). X-Forwarded-For is client-extendable and
// its hop count is undocumented, so in this mode it is never read.
func TestClientIPFromCFConnectingIPIgnoresForwardedFor(t *testing.T) {
	r := httptest.NewRequest("POST", "/api/auth/signup", nil)
	r.RemoteAddr = "10.21.157.68:41000"
	r.Header.Set("CF-Connecting-IP", " 198.51.100.23 ")
	r.Header.Set("X-Forwarded-For", "10.0.0.1, 203.0.113.7, 203.0.113.9")
	got, fb := clientIP(r, cloudflare)
	if got != "198.51.100.23" || fb != nil {
		t.Fatalf("clientIP = %q (fallback %+v), want the CF-Connecting-IP address", got, fb)
	}
}

func TestClientIPFromCFConnectingIPNormalisesIPv6(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.Header.Set("CF-Connecting-IP", "2001:DB8:0:0::1")
	if got, _ := clientIP(r, cloudflare); got != "2001:db8::1" {
		t.Fatalf("clientIP = %q, want 2001:db8::1", got)
	}
	r.Header.Set("CF-Connecting-IP", "::ffff:198.51.100.23")
	if got, _ := clientIP(r, cloudflare); got != "198.51.100.23" {
		t.Fatalf("clientIP = %q, want the plain IPv4 form", got)
	}
}

// Without one usable header value the request did not come the way the setting says, so the
// connection address (Render's proxy) is used: such requests share one budget, the strict side.
func TestClientIPFromCFConnectingIPFallsBackToTheConnection(t *testing.T) {
	cases := []struct {
		name    string
		values  []string
		present bool
		parses  bool
	}{
		{"absent", nil, false, false},
		{"empty", []string{""}, true, false},
		{"not an address", []string{"unknown"}, true, false},
		{"a list", []string{"198.51.100.23, 198.51.100.24"}, true, false},
		{"sent twice", []string{"198.51.100.23", "198.51.100.24"}, true, true},
		{"with a port", []string{"198.51.100.23:443"}, true, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/", nil)
			r.RemoteAddr = "10.21.157.68:41000"
			for _, v := range tc.values {
				r.Header.Add("CF-Connecting-IP", v)
			}
			r.Header.Set("X-Forwarded-For", "10.0.0.1, 198.51.100.23")
			got, fb := clientIP(r, cloudflare)
			if got != "10.21.157.68" {
				t.Fatalf("clientIP = %q, want the connection address", got)
			}
			if fb == nil || fb.Present != tc.present || fb.Values != len(tc.values) || fb.ForwardedForEntries != 2 {
				t.Fatalf("fallback = %+v, want present=%v values=%d forwarded-for entries=2", fb, tc.present, len(tc.values))
			}
			if tc.name == "sent twice" && !fb.Parses {
				t.Fatalf("fallback = %+v: each value parses, only the count is wrong", fb)
			}
		})
	}
}

// For a host with one reverse proxy that appends X-Forwarded-For (not Render: its hop count is not
// documented), the proxy's entry is the last one; anything to its left came from the client.
func TestClientIPBehindOneAppendingProxyUsesTheLastEntry(t *testing.T) {
	one := ClientAddressSource{ProxyHops: 1}
	cases := map[string][]string{
		"no client header":              {"198.51.100.23"},
		"spoofed client entries":        {"10.0.0.1, 1.2.3.4 ,198.51.100.23"},
		"chain split over header lines": {"10.0.0.1", "198.51.100.23"},
	}
	for name, lines := range cases {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/", nil)
			r.RemoteAddr = "10.21.157.68:41000"
			for _, l := range lines {
				r.Header.Add("X-Forwarded-For", l)
			}
			if got, fb := clientIP(r, one); got != "198.51.100.23" || fb != nil {
				t.Fatalf("clientIP = %q (fallback %+v), want 198.51.100.23", got, fb)
			}
		})
	}
}

// With N hops the entry N places from the right is used when the chain has at least N entries.
// A shorter chain, or an entry that is not an address, falls back to the connection address; it
// does not read some other entry.
func TestClientIPForwardedForFallsBackWhenTheChainDoesNotFit(t *testing.T) {
	cases := map[string]struct {
		hops  int
		lines []string
	}{
		"no header":                     {2, nil},
		"chain shorter than the hops":   {3, []string{"198.51.100.23, 203.0.113.9"}},
		"selected entry not an address": {2, []string{"10.0.0.1, unknown, 203.0.113.9"}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/", nil)
			r.RemoteAddr = "10.21.157.68:41000"
			for _, l := range tc.lines {
				r.Header.Add("X-Forwarded-For", l)
			}
			got, fb := clientIP(r, ClientAddressSource{ProxyHops: tc.hops})
			if got != "10.21.157.68" || fb == nil {
				t.Fatalf("clientIP = %q (fallback %+v), want the connection address and a fallback", got, fb)
			}
		})
	}
	// Enough entries: the one N places from the right, whatever it is.
	r := httptest.NewRequest("POST", "/", nil)
	r.Header.Set("X-Forwarded-For", "10.0.0.1, 198.51.100.23, 203.0.113.9")
	if got, _ := clientIP(r, ClientAddressSource{ProxyHops: 3}); got != "10.0.0.1" {
		t.Fatalf("clientIP = %q, want the third entry from the right", got)
	}
}

func TestClientIPUsesTheConnectionWhenNothingIsTrusted(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "192.0.2.5:5000"
	r.Header.Set("X-Forwarded-For", "198.51.100.23")
	r.Header.Set("CF-Connecting-IP", "198.51.100.24")
	if got, fb := clientIP(r, ClientAddressSource{}); got != "192.0.2.5" || fb != nil {
		t.Fatalf("clientIP = %q (fallback %+v), want the connection address, no fallback", got, fb)
	}
}

// The fallback is reported once per process, with facts about the headers only: never an address.
func TestClientIPFallbackIsLoggedOnceWithoutAddresses(t *testing.T) {
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })

	fallbackLogged.Store(false)
	t.Cleanup(func() { fallbackLogged.Store(false) })
	s := &Server{opts: Options{ClientAddress: cloudflare}}
	for i := 0; i < 3; i++ {
		r := httptest.NewRequest("POST", "/", nil)
		r.RemoteAddr = "192.0.2.77:5000"
		r.Header.Set("CF-Connecting-IP", "198.51.100.66, 198.51.100.67")
		r.Header.Set("X-Forwarded-For", "203.0.113.88, 203.0.113.99")
		if got := s.clientIP(r); got != "192.0.2.77" {
			t.Fatalf("clientIP = %q, want the connection address", got)
		}
	}
	out := buf.String()
	if strings.Count(out, "client_address_fallback") != 1 {
		t.Fatalf("want exactly one fallback log line, got:\n%s", out)
	}
	for _, want := range []string{"header=CF-Connecting-IP", "present=true", "values=1", "parses=false", "forwarded_for_entries=2"} {
		if !strings.Contains(out, want) {
			t.Errorf("log lacks %q:\n%s", want, out)
		}
	}
	for _, addr := range []string{"192.0.2.77", "198.51.100.66", "198.51.100.67", "203.0.113.88", "203.0.113.99"} {
		if strings.Contains(out, addr) {
			t.Fatalf("log contains the address %s:\n%s", addr, out)
		}
	}
}
