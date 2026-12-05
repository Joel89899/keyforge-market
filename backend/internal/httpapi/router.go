// Package httpapi holds the HTTP handlers and routing for the JSON API.
package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"keyforge/internal/catalog"
	"keyforge/internal/home"
)

type Server struct {
	db      *pgxpool.Pool
	catalog *catalog.Store
	home    *home.Service
}

func New(db *pgxpool.Pool) *Server {
	cat := catalog.NewStore(db)
	return &Server{db: db, catalog: cat, home: home.NewService(db, cat)}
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

	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "no such endpoint", nil)
	})
	return withMiddleware(mux)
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
	slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
	writeError(w, http.StatusInternalServerError, "internal", "something went wrong", nil)
}

// ---------- middleware ----------

func withMiddleware(next http.Handler) http.Handler {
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
		next.ServeHTTP(w, r)
	})
}
