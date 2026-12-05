package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

// The built frontend as Vite writes it: index.html, hashed assets and public files.
func builtApp() fstest.MapFS {
	return fstest.MapFS{
		"index.html":             {Data: []byte("<!doctype html><title>Keyforge</title><div id=root></div>")},
		"assets/index-abc12.js":  {Data: []byte("console.log('app')")},
		"assets/index-abc12.css": {Data: []byte("body{}")},
		"favicon.svg":            {Data: []byte("<svg xmlns='http://www.w3.org/2000/svg'/>")},
	}
}

func serve(t *testing.T, h http.Handler, method, path string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(method, path, nil))
	return w
}

func TestServesTheBuiltAppAndItsRoutes(t *testing.T) {
	h := New(nil, Options{AppOrigin: "https://shop.example", Static: builtApp()}).Routes()

	for _, path := range []string{"/", "/store?q=elden", "/product/hollow-knight-steam-global", "/orders/123", "/checkout"} {
		w := serve(t, h, http.MethodGet, path)
		if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `<div id=root>`) {
			t.Fatalf("GET %s: status %d, body %q; want the app's index.html", path, w.Code, w.Body.String())
		}
		if !strings.HasPrefix(w.Header().Get("Content-Type"), "text/html") {
			t.Fatalf("GET %s: content type %q", path, w.Header().Get("Content-Type"))
		}
		if cc := w.Header().Get("Cache-Control"); cc != "no-cache" {
			t.Fatalf("GET %s: index.html must be revalidated on each load, Cache-Control = %q", path, cc)
		}
		if csp := w.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "script-src 'self'") {
			t.Fatalf("GET %s: missing content security policy, got %q", path, csp)
		}
	}
}

func TestServesHashedAssetsWithLongCaching(t *testing.T) {
	h := New(nil, Options{AppOrigin: "https://shop.example", Static: builtApp()}).Routes()

	w := serve(t, h, http.MethodGet, "/assets/index-abc12.js")
	if w.Code != http.StatusOK || w.Body.String() != "console.log('app')" {
		t.Fatalf("asset: status %d body %q", w.Code, w.Body.String())
	}
	if ct := w.Header().Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Fatalf("asset content type %q", ct)
	}
	if cc := w.Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Fatalf("hashed asset Cache-Control = %q, want long-lived immutable", cc)
	}
	if w := serve(t, h, http.MethodGet, "/favicon.svg"); w.Code != http.StatusOK {
		t.Fatalf("favicon: status %d", w.Code)
	}
}

// A missing file must not be answered with index.html: a browser asking for a script would get
// HTML, and an old cached page would fail in confusing ways.
func TestMissingFilesAndDirectoriesAreNotFound(t *testing.T) {
	h := New(nil, Options{AppOrigin: "https://shop.example", Static: builtApp()}).Routes()

	for _, path := range []string{"/assets/index-old99.js", "/robots.txt", "/assets/", "/assets"} {
		w := serve(t, h, http.MethodGet, path)
		if w.Code != http.StatusNotFound {
			t.Fatalf("GET %s: status %d, want 404", path, w.Code)
		}
		if strings.Contains(w.Body.String(), "index-abc12") {
			t.Fatalf("GET %s listed a directory: %q", path, w.Body.String())
		}
	}
	for _, path := range []string{"/../go.mod", "/assets/../../etc/passwd", "/%2e%2e/go.mod"} {
		if w := serve(t, h, http.MethodGet, path); w.Code == http.StatusOK && !strings.Contains(w.Body.String(), "<div id=root>") {
			t.Fatalf("GET %s escaped the app directory: %q", path, w.Body.String())
		}
	}
}

func TestAPIStaysJSONNextToTheApp(t *testing.T) {
	h := New(nil, Options{AppOrigin: "https://shop.example", Static: builtApp()}).Routes()

	w := serve(t, h, http.MethodGet, "/api/no-such-endpoint")
	var body struct{ Error struct{ Code string } }
	if w.Code != http.StatusNotFound || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Error.Code != "not_found" {
		t.Fatalf("unknown API path: status %d body %q, want the JSON 404", w.Code, w.Body.String())
	}
	if w := serve(t, h, http.MethodPost, "/checkout"); w.Code == http.StatusOK {
		t.Fatalf("POST to an app page should not serve the app, got %d", w.Code)
	}
}

func TestWithoutAStaticDirectoryOnlyTheAPIIsServed(t *testing.T) {
	h := New(nil, Options{AppOrigin: "http://localhost:5173"}).Routes()
	if w := serve(t, h, http.MethodGet, "/"); w.Code != http.StatusNotFound {
		t.Fatalf("GET / without a built app: status %d, want 404", w.Code)
	}
}
