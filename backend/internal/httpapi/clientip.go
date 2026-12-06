package httpapi

import (
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync/atomic"
)

// ClientAddressSource says where the caller's address for rate limits comes from (decision 41).
// The zero value trusts no header and uses the connection address.
type ClientAddressSource struct {
	// Header names a single-address header that a trusted edge sets on every request and that
	// clients cannot supply: "CF-Connecting-IP" on Render, where all public traffic passes
	// Cloudflare, which refuses requests that already carry it. When set, ProxyHops is unused.
	Header string
	// ProxyHops is for hosts with documented reverse proxies that append to X-Forwarded-For: the
	// visitor is the entry ProxyHops places from the right. 0 ignores X-Forwarded-For.
	ProxyHops int
}

// addressFallback describes, without any address, why the configured source was not usable.
type addressFallback struct {
	Source              string // the header that was expected
	Present             bool   // whether the request carried it at all
	Values              int    // header lines (Header mode) or chain entries (X-Forwarded-For mode)
	Parses              bool   // whether the value(s) looked at are IP addresses
	ForwardedForEntries int    // X-Forwarded-For entries, for comparison
}

// clientIP returns the caller's address for rate limits, and a description when the configured
// source could not be used and the connection address was taken instead. The connection address is
// the strict side: behind a proxy it is the proxy's, so every such request shares one budget.
func clientIP(r *http.Request, src ClientAddressSource) (string, *addressFallback) {
	forwarded := forwardedFor(r)
	switch {
	case src.Header != "":
		values := r.Header.Values(src.Header)
		fb := &addressFallback{Source: src.Header, Present: len(values) > 0, Values: len(values), ForwardedForEntries: len(forwarded)}
		if len(values) > 0 {
			fb.Parses = true
			for _, v := range values {
				if _, err := netip.ParseAddr(strings.TrimSpace(v)); err != nil {
					fb.Parses = false
				}
			}
		}
		// Exactly one value, and a bare address: anything else did not come from the edge as set.
		if len(values) == 1 {
			if ip, err := netip.ParseAddr(strings.TrimSpace(values[0])); err == nil {
				return ip.Unmap().String(), nil
			}
		}
		return connectionAddr(r), fb
	case src.ProxyHops > 0:
		fb := &addressFallback{Source: "X-Forwarded-For", Present: len(forwarded) > 0, Values: len(forwarded), ForwardedForEntries: len(forwarded)}
		if len(forwarded) >= src.ProxyHops {
			// Entries further left than this came from the client and are never read.
			if ip, err := netip.ParseAddr(forwarded[len(forwarded)-src.ProxyHops]); err == nil {
				return ip.Unmap().String(), nil
			}
		}
		return connectionAddr(r), fb
	}
	return connectionAddr(r), nil
}

func forwardedFor(r *http.Request) []string {
	var entries []string
	for _, line := range r.Header.Values("X-Forwarded-For") {
		for _, e := range strings.Split(line, ",") {
			entries = append(entries, strings.TrimSpace(e))
		}
	}
	return entries
}

func connectionAddr(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// fallbackLogged makes the fallback report once per process: enough to tell, after a deploy,
// whether the configured header arrives, without a log line (or an address) per request.
var fallbackLogged atomic.Bool

// clientIP is the address the rate limits key on, as configured for this server.
func (s *Server) clientIP(r *http.Request) string {
	addr, fb := clientIP(r, s.opts.ClientAddress)
	if fb != nil && fallbackLogged.CompareAndSwap(false, true) {
		slog.Warn("client_address_fallback", "header", fb.Source, "present", fb.Present, "values", fb.Values,
			"parses", fb.Parses, "forwarded_for_entries", fb.ForwardedForEntries, "using", "connection address")
	}
	return addr
}
