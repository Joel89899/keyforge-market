// Package httpapi holds the HTTP handlers and routing for the JSON API.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/auth"
	"keyforge/internal/catalog"
	"keyforge/internal/home"
	"keyforge/internal/keyvault"
	"keyforge/internal/orders"
	"keyforge/internal/payment"
	"keyforge/internal/ratelimit"
)

// Options holds settings that differ between development, tests and production.
type Options struct {
	// AppOrigin is the browser origin allowed to make state-changing requests,
	// e.g. "https://keyforge.example" (no trailing slash).
	AppOrigin string
	// CookieSecure marks the session cookie HTTPS-only. True in production.
	CookieSecure bool
	// ClientAddress says where the caller's address for rate limits comes from: on Render the
	// CF-Connecting-IP header. The zero value uses the connection address. See clientip.go.
	ClientAddress ClientAddressSource
	// Google turns on "Continue with Google" through Firebase Authentication. Nil: off.
	Google *GoogleSignIn
	// Vault decrypts purchased key codes; Payment charges buyers. Both are required.
	Vault   *keyvault.Vault
	Payment payment.Provider
	// Static is the built frontend (frontend/dist), served for every path outside /api. Nil in
	// development, where Vite serves the app and proxies /api here.
	Static fs.FS
}

type Server struct {
	db      *pgxpool.Pool
	opts    Options
	catalog *catalog.Store
	home    *home.Service
	auth    *auth.Service
	orders  *orders.Service

	// clock is the one source of time for sessions and rate limits; tests replace it.
	clock func() time.Time

	loginPerEmail *ratelimit.Limiter
	loginPerIP    *ratelimit.Limiter
	signupPerIP   *ratelimit.Limiter
}

func New(db *pgxpool.Pool, opts Options) *Server {
	cat := catalog.NewStore(db)
	s := &Server{db: db, opts: opts, catalog: cat, home: home.NewService(db, cat), auth: auth.NewService(db),
		clock: time.Now}
	now := func() time.Time { return s.clock() }
	s.auth.Now = now
	s.orders = orders.NewService(db, opts.Vault, opts.Payment)
	s.orders.Now = now
	s.loginPerEmail = ratelimit.New(10, 15*time.Minute, now)
	s.loginPerIP = ratelimit.New(20, 15*time.Minute, now)
	s.signupPerIP = ratelimit.New(10, time.Hour, now)
	return s
}

// Routes returns the API router. Go 1.22+ ServeMux supports method and path patterns,
// so no third-party router is needed.
func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.health)

	mux.HandleFunc("GET /api/products", s.listProducts)
	mux.HandleFunc("GET /api/products/{slug}", s.getProduct)
	mux.HandleFunc("GET /api/search/suggest", s.suggest)
	mux.HandleFunc("GET /api/catalog/filters", s.filters)

	mux.HandleFunc("GET /api/home", s.homeLayout)
	mux.HandleFunc("GET /api/home/sections/{id}", s.homeSection)

	mux.HandleFunc("POST /api/auth/signup", s.signUp)
	mux.HandleFunc("POST /api/auth/login", s.logIn)
	mux.HandleFunc("POST /api/auth/logout", s.logOut)
	mux.HandleFunc("GET /api/auth/me", s.requireUser(s.me))
	mux.HandleFunc("GET /api/auth/providers", s.providers)
	mux.HandleFunc("POST /api/auth/google", s.googleSignIn)
	mux.HandleFunc("POST /api/auth/google/link", s.requireUser(s.linkGoogle))

	mux.HandleFunc("POST /api/cart/quote", s.cartQuote)
	mux.HandleFunc("POST /api/orders", s.requireUser(s.placeOrder))
	mux.HandleFunc("GET /api/orders", s.requireUser(s.listOrders))
	mux.HandleFunc("GET /api/orders/{id}", s.requireUser(s.getOrder))
	mux.HandleFunc("POST /api/orders/{id}/keys/{keyId}/reveal", s.requireUser(s.revealKey))

	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "no such endpoint", nil)
	})
	if s.opts.Static != nil {
		// "/" rather than "GET /": the method is checked inside, and "GET /" would conflict with
		// the "/api/" catch-all above in Go's router.
		mux.HandleFunc("/", appHandler(s.opts.Static, pagePolicy(s.opts.Google)))
	}
	return s.withMiddleware(mux)
}

// health reports whether the server is up and can reach the database.
func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.db.Ping(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded", "db": "unreachable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "db": "ok"})
}

// ---------- responses ----------

type apiError struct {
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Fields  map[string]string `json:"fields,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError sends {"error": {...}}. Messages are written for API users and never include
// internal error text; the real cause is logged instead.
func writeError(w http.ResponseWriter, status int, code, message string, fields map[string]string) {
	writeJSON(w, status, map[string]apiError{"error": {Code: code, Message: message, Fields: fields}})
}

func internalError(w http.ResponseWriter, r *http.Request, err error) {
	if clientGone(r, err) {
		// Expected and frequent: the browser navigated away or a newer search replaced this one.
		// Nobody is left to read a response, so none is written.
		slog.Debug("request canceled by client", "method", r.Method, "path", r.URL.Path)
		return
	}
	slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
	writeError(w, http.StatusInternalServerError, "internal", "something went wrong", nil)
}

// clientGone reports whether err only reflects the client closing the request. A server-side
// timeout (DeadlineExceeded) or a context.Canceled on a request that is still live is a real
// failure and is not covered.
func clientGone(r *http.Request, err error) bool {
	return errors.Is(err, context.Canceled) && errors.Is(r.Context().Err(), context.Canceled)
}

// ---------- middleware ----------

// withMiddleware adds panic recovery, security headers and, for state-changing methods,
// cross-site request forgery protection (see checkUnsafeRequest).
func (s *Server) withMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				slog.Error("panic", "method", r.Method, "path", r.URL.Path, "panic", v)
				writeError(w, http.StatusInternalServerError, "internal", "something went wrong", nil)
			}
		}()
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Cache-Control", "no-store") // handlers that are safe to cache override this
		if !s.checkUnsafeRequest(w, r) {
			return
		}
		next.ServeHTTP(w, r)
	})
}

// checkUnsafeRequest guards POST, PUT, PATCH and DELETE against cross-site request forgery:
//   - the Origin header must be the app's own origin (browsers always send it on these methods,
//     and a page on another site cannot fake it);
//   - a body, if present, must be JSON. HTML forms on other sites can only send form or plain-text
//     bodies, and a cross-site JSON request needs a CORS preflight, which this API never approves.
//
// The SameSite=Lax session cookie is a third layer. GET requests never change state, so they are open.
func (s *Server) checkUnsafeRequest(w http.ResponseWriter, r *http.Request) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	if r.Header.Get("Origin") != s.opts.AppOrigin || s.opts.AppOrigin == "" {
		writeError(w, http.StatusForbidden, "forbidden_origin", "request must come from the app", nil)
		return false
	}
	if r.ContentLength != 0 {
		mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mt != "application/json" {
			writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", "send the body as application/json", nil)
			return false
		}
	}
	return true
}
