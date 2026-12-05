package httpapi

import (
	"errors"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// contentSecurityPolicy is sent with the app's pages. Everything comes from this origin: Vite
// bundles scripts, styles and fonts into /assets, and there are no inline scripts. React sets
// inline styles through the DOM style API, which this policy allows.
const contentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
	"font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

// appHandler serves the built React app (frontend/dist) from the same origin as the API
// (decision 2). Files are served as they are; any other path without a file extension is an app
// route (/product/x, /orders/y) and gets index.html, so React Router can render it. A missing
// path that looks like a file (/assets/old.js) is a 404, never HTML, and directories are never
// listed.
func appHandler(static fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" || name == "index.html" {
			serveIndex(w, r, static)
			return
		}
		info, err := fs.Stat(static, name)
		switch {
		case err == nil && !info.IsDir():
			if strings.HasPrefix(name, "assets/") {
				// Vite puts a content hash in every asset name, so a file never changes.
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "public, max-age=3600")
			}
			http.ServeFileFS(w, r, static, name)
		case (err == nil && info.IsDir()) || strings.Contains(path.Base(name), "."):
			http.NotFound(w, r)
		case errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrInvalid):
			serveIndex(w, r, static)
		default:
			internalError(w, r, err)
		}
	}
}

func serveIndex(w http.ResponseWriter, r *http.Request, static fs.FS) {
	page, err := fs.ReadFile(static, "index.html")
	if err != nil {
		internalError(w, r, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache") // always revalidate, so a new release is picked up at once
	h.Set("Content-Security-Policy", contentSecurityPolicy)
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(page)
	}
}
