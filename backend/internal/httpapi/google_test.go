package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"keyforge/internal/firebaseauth"
)

// fakeGoogle stands in for Firebase: each test token maps to the identity it proves. Real
// signature and claim checks are tested in internal/firebaseauth.
type fakeGoogle map[string]firebaseauth.Identity

func (f fakeGoogle) Verify(_ context.Context, token string) (firebaseauth.Identity, error) {
	if token == "keys-down" {
		return firebaseauth.Identity{}, firebaseauth.ErrKeysUnavailable
	}
	if id, ok := f[token]; ok {
		return id, nil
	}
	return firebaseauth.Identity{}, fmt.Errorf("%w: test", firebaseauth.ErrInvalidToken)
}

var googleWeb = FirebaseWebConfig{APIKey: "AIzaTestKeyNotSecret_0123456789", AuthDomain: "keyforge-test.firebaseapp.com", ProjectID: "keyforge-test"}

func newGoogleServer(t *testing.T, ids fakeGoogle) (*httptest.Server, *Server) {
	t.Helper()
	srv, _, api := newTestServer(t)
	api.opts.Google = &GoogleSignIn{Web: googleWeb, Verifier: ids}
	return srv, api
}

func google(t *testing.T, srv *httptest.Server, path, token string, c *http.Cookie) response {
	t.Helper()
	return do(t, srv, "POST", path, `{"id_token":"`+token+`"}`, c)
}

// Seam: GET /api/auth/providers, POST /api/auth/google.
// Proves the app offers Google only when it is configured: the browser learns whether to show the
// button from the API, and the endpoint does not exist otherwise.
func TestGoogleSignInIsOffUnlessConfigured(t *testing.T) {
	srv, _, _ := newTestServer(t)
	var off struct{ Google *FirebaseWebConfig }
	get(t, srv, "/api/auth/providers", http.StatusOK, &off)
	if off.Google != nil {
		t.Fatalf("providers without config: %+v", off.Google)
	}
	if r := google(t, srv, "/api/auth/google", "anything", nil); r.Status != http.StatusNotFound {
		t.Fatalf("POST /api/auth/google when off: %d", r.Status)
	}

	on, _ := newGoogleServer(t, fakeGoogle{})
	var got struct{ Google *FirebaseWebConfig }
	get(t, on, "/api/auth/providers", http.StatusOK, &got)
	if got.Google == nil || *got.Google != googleWeb {
		t.Fatalf("providers with config: %+v", got.Google)
	}
}

// Seam: POST /api/auth/google, GET /api/auth/me.
// Proves a first Google sign-in creates an app account and an app session (the same HttpOnly
// cookie as password sign-in), and later sign-ins with the same Google account reach the same
// app account even if the Google email changed: the link is the Firebase uid, not the email.
func TestGoogleSignInCreatesThenReusesAnAccount(t *testing.T) {
	srv, _ := newGoogleServer(t, fakeGoogle{
		"first":   {Subject: "uid-grace", Email: "grace@example.com", Name: "Grace Hopper"},
		"renamed": {Subject: "uid-grace", Email: "grace.h@example.com", Name: "Grace"},
	})
	res := google(t, srv, "/api/auth/google", "first", nil)
	if res.Status != http.StatusCreated {
		t.Fatalf("first Google sign-in: %d %s", res.Status, res.Body)
	}
	u := res.user(t)
	if u.Email != "grace@example.com" || u.DisplayName != "Grace Hopper" {
		t.Fatalf("created %+v", u)
	}
	c := sessionCookie(t, res)
	if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode {
		t.Errorf("cookie %+v", c)
	}
	if me := do(t, srv, "GET", "/api/auth/me", "", c); me.Status != http.StatusOK || me.user(t).ID != u.ID {
		t.Fatalf("me: %d %s", me.Status, me.Body)
	}

	again := google(t, srv, "/api/auth/google", "renamed", nil)
	if again.Status != http.StatusOK || again.user(t).ID != u.ID {
		t.Fatalf("second sign-in: %d %s", again.Status, again.Body)
	}

	// The account has no password: password sign-in fails like any wrong password, and the email
	// cannot be registered again.
	if r := logIn(t, srv, "grace@example.com", "any password at all"); r.Status != http.StatusUnauthorized {
		t.Errorf("password sign-in to a Google account: %d", r.Status)
	}
	if r := do(t, srv, "POST", "/api/auth/signup", `{"email":"grace@example.com","password":"a long enough password","display_name":"G"}`, nil); r.Status != http.StatusConflict {
		t.Errorf("password sign-up with a Google account's email: %d", r.Status)
	}
}

// Seam: POST /api/auth/google, POST /api/auth/login, POST /api/auth/google/link, GET /api/orders.
// Proves an email that already has a password account is never joined to a Google account on the
// email alone: the visitor is told to sign in with the password, gets no session, and only after
// signing in can they connect Google. From then on Google reaches that same account and its orders.
func TestGoogleEmailCollisionNeedsThePasswordFirst(t *testing.T) {
	srv, _ := newGoogleServer(t, fakeGoogle{
		"hedy":     {Subject: "uid-hedy", Email: "hedy@example.com", Name: "Hedy"},
		"stranger": {Subject: "uid-stranger", Email: "stranger@example.com"},
	})
	pw := signUp(t, srv, "hedy@example.com", "the right password")
	offer := productOffers(t, srv, "hades-steam-europe")[0]
	if res, o := placeOrder(t, srv, pw, "hedy-order-0001", items(offer.ID, 1), cardJSON(approveCard)); res.Status != http.StatusCreated {
		t.Fatalf("order: %d %s %+v", res.Status, res.Body, o)
	}

	clash := google(t, srv, "/api/auth/google", "hedy", nil)
	if clash.Status != http.StatusConflict || clash.errorCode() != "link_required" {
		t.Fatalf("Google sign-in for an email with a password account: %d %s", clash.Status, clash.Body)
	}
	for _, c := range clash.Cookies {
		if c.Name == "kf_session" && c.Value != "" {
			t.Fatal("collision answer set a session cookie")
		}
	}

	if r := google(t, srv, "/api/auth/google/link", "hedy", nil); r.Status != http.StatusUnauthorized {
		t.Fatalf("link without a session: %d", r.Status)
	}
	// A Google account with a different email cannot be attached to this account.
	if r := google(t, srv, "/api/auth/google/link", "stranger", pw); r.Status != http.StatusConflict || r.errorCode() != "email_mismatch" {
		t.Fatalf("link with another email: %d %s", r.Status, r.Body)
	}

	signedIn := logIn(t, srv, "hedy@example.com", "the right password")
	if signedIn.Status != http.StatusOK {
		t.Fatalf("password sign-in: %d", signedIn.Status)
	}
	fresh := sessionCookie(t, signedIn)
	if r := google(t, srv, "/api/auth/google/link", "hedy", fresh); r.Status != http.StatusOK {
		t.Fatalf("link after password sign-in: %d %s", r.Status, r.Body)
	}
	if r := google(t, srv, "/api/auth/google/link", "hedy", fresh); r.Status != http.StatusOK {
		t.Fatalf("linking again is harmless: %d %s", r.Status, r.Body)
	}

	viaGoogle := google(t, srv, "/api/auth/google", "hedy", nil)
	if viaGoogle.Status != http.StatusOK || viaGoogle.user(t).Email != "hedy@example.com" {
		t.Fatalf("Google sign-in after linking: %d %s", viaGoogle.Status, viaGoogle.Body)
	}
	list := do(t, srv, "GET", "/api/orders", "", sessionCookie(t, viaGoogle))
	var b struct{ Orders []order }
	_ = json.Unmarshal(list.Body, &b)
	if list.Status != http.StatusOK || len(b.Orders) != 1 {
		t.Fatalf("orders through the Google session: %d %s", list.Status, list.Body)
	}
	// The password still works too.
	if r := logIn(t, srv, "hedy@example.com", "the right password"); r.Status != http.StatusOK {
		t.Fatalf("password after linking: %d", r.Status)
	}
}

// Seam: POST /api/auth/google/link.
// Proves linking needs a session that was just started with the password (a session left open on
// a shared computer cannot be used to attach someone else's Google account later), and that one
// Google account belongs to one app account.
func TestGoogleLinkNeedsARecentSignInAndAFreeIdentity(t *testing.T) {
	srv, api := newGoogleServer(t, fakeGoogle{
		"ada":  {Subject: "uid-ada", Email: "ada@example.com"},
		"ada2": {Subject: "uid-ada-second", Email: "ada@example.com"},
	})
	c := signUp(t, srv, "ada@example.com", "a long enough password")
	later := time.Now().Add(11 * time.Minute)
	api.clock = func() time.Time { return later }
	if r := google(t, srv, "/api/auth/google/link", "ada", c); r.Status != http.StatusForbidden || r.errorCode() != "reauthenticate" {
		t.Fatalf("link with an old session: %d %s", r.Status, r.Body)
	}
	api.clock = time.Now

	fresh := sessionCookie(t, logIn(t, srv, "ada@example.com", "a long enough password"))
	if r := google(t, srv, "/api/auth/google/link", "ada", fresh); r.Status != http.StatusOK {
		t.Fatalf("link: %d %s", r.Status, r.Body)
	}
	if r := google(t, srv, "/api/auth/google/link", "ada2", fresh); r.Status != http.StatusConflict || r.errorCode() != "already_linked" {
		t.Fatalf("second Google account on one app account: %d %s", r.Status, r.Body)
	}
}

// Seam: POST /api/auth/google.
// Proves refused tokens get a 401 without a session, an outage at Google is a 503 (not the
// visitor's fault), and Google sign-in is rate limited per address like password sign-in.
func TestGoogleSignInRefusals(t *testing.T) {
	srv, _ := newGoogleServer(t, fakeGoogle{"ok": {Subject: "uid-ok", Email: "ok@example.com"}})
	if r := google(t, srv, "/api/auth/google", "forged", nil); r.Status != http.StatusUnauthorized || r.errorCode() != "google_token_invalid" {
		t.Fatalf("invalid token: %d %s", r.Status, r.Body)
	}
	if r := google(t, srv, "/api/auth/google", "keys-down", nil); r.Status != http.StatusServiceUnavailable {
		t.Fatalf("keys unavailable: %d %s", r.Status, r.Body)
	}
	if r := do(t, srv, "POST", "/api/auth/google", `{"id_token":""}`, nil); r.Status != http.StatusBadRequest {
		t.Fatalf("empty token: %d", r.Status)
	}
	noOrigin := func(r *http.Request) { r.Header.Del("Origin") }
	if r := do(t, srv, "POST", "/api/auth/google", `{"id_token":"ok"}`, nil, noOrigin); r.Status != http.StatusForbidden {
		t.Fatalf("cross-site request: %d", r.Status)
	}
	for i := 4; i <= 20; i++ {
		google(t, srv, "/api/auth/google", "forged", nil)
	}
	if r := google(t, srv, "/api/auth/google", "ok", nil); r.Status != http.StatusTooManyRequests {
		t.Fatalf("21st attempt from one address: %d", r.Status)
	}
}
