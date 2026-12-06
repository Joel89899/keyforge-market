package firebaseauth

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const project = "keyforge-test"

var now = time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)

// signer stands in for Google: an RSA key, a certificate for it, and a certificate endpoint shaped
// like https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com.
type signer struct {
	key     *rsa.PrivateKey
	kid     string
	fetches atomic.Int32
	srv     *httptest.Server
	certs   map[string]string
}

func newSigner(t *testing.T) *signer {
	t.Helper()
	s := &signer{key: mustKey(t), kid: "kid-1", certs: map[string]string{}}
	s.certs[s.kid] = certPEM(t, s.key)
	s.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.fetches.Add(1)
		w.Header().Set("Cache-Control", "public, max-age=3600, must-revalidate, no-transform")
		_ = json.NewEncoder(w).Encode(s.certs)
	}))
	t.Cleanup(s.srv.Close)
	return s
}

func mustKey(t *testing.T) *rsa.PrivateKey {
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func certPEM(t *testing.T, k *rsa.PrivateKey) string {
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "securetoken"},
		NotBefore: now.Add(-time.Hour), NotAfter: now.Add(24 * time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &k.PublicKey, k)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func (s *signer) verifier() *Verifier {
	v := New(project)
	v.certsURL = s.srv.URL
	v.now = func() time.Time { return now }
	return v
}

// claims returns a valid Google sign-in token's claims, as Firebase issues them.
func claims() map[string]any {
	return map[string]any{
		"iss": "https://securetoken.google.com/" + project, "aud": project,
		"sub": "google-uid-123", "user_id": "google-uid-123",
		"iat": now.Add(-time.Minute).Unix(), "exp": now.Add(59 * time.Minute).Unix(),
		"auth_time": now.Add(-time.Minute).Unix(),
		"email":     "Ada@Example.com", "email_verified": true, "name": "Ada Lovelace",
		"firebase": map[string]any{"sign_in_provider": "google.com",
			"identities": map[string]any{"google.com": []string{"1234"}, "email": []string{"ada@example.com"}}},
	}
}

func (s *signer) sign(t *testing.T, header map[string]any, c map[string]any) string {
	t.Helper()
	if header == nil {
		header = map[string]any{"alg": "RS256", "kid": s.kid, "typ": "JWT"}
	}
	h, _ := json.Marshal(header)
	p, _ := json.Marshal(c)
	input := b64(h) + "." + b64(p)
	sum := sha256.Sum256([]byte(input))
	sig, err := rsa.SignPKCS1v15(rand.Reader, s.key, crypto.SHA256, sum[:])
	if err != nil {
		t.Fatal(err)
	}
	return input + "." + b64(sig)
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func TestVerifyAcceptsAGoogleSignInToken(t *testing.T) {
	s := newSigner(t)
	id, err := s.verifier().Verify(context.Background(), s.sign(t, nil, claims()))
	if err != nil {
		t.Fatal(err)
	}
	if id.Subject != "google-uid-123" || id.Email != "ada@example.com" || id.Name != "Ada Lovelace" {
		t.Fatalf("identity = %+v", id)
	}
}

func TestVerifyRejects(t *testing.T) {
	s := newSigner(t)
	other := mustKey(t)
	with := func(k string, v any) map[string]any { c := claims(); c[k] = v; return c }
	without := func(k string) map[string]any { c := claims(); delete(c, k); return c }
	cases := map[string]func() string{
		"alg none": func() string {
			h, _ := json.Marshal(map[string]any{"alg": "none", "kid": s.kid})
			p, _ := json.Marshal(claims())
			return b64(h) + "." + b64(p) + "."
		},
		"alg HS256":           func() string { return s.sign(t, map[string]any{"alg": "HS256", "kid": s.kid}, claims()) },
		"unknown kid":         func() string { return s.sign(t, map[string]any{"alg": "RS256", "kid": "nope"}, claims()) },
		"signed by other key": func() string { return (&signer{key: other, kid: s.kid}).sign(t, nil, claims()) },
		"tampered payload": func() string {
			tok := s.sign(t, nil, claims())
			parts := strings.Split(tok, ".")
			c := claims()
			c["sub"] = "someone-else"
			p, _ := json.Marshal(c)
			return parts[0] + "." + b64(p) + "." + parts[2]
		},
		"other project (aud)":  func() string { return s.sign(t, nil, with("aud", "other-project")) },
		"other issuer":         func() string { return s.sign(t, nil, with("iss", "https://accounts.google.com")) },
		"expired":              func() string { return s.sign(t, nil, with("exp", now.Add(-2*time.Minute).Unix())) },
		"issued in the future": func() string { return s.sign(t, nil, with("iat", now.Add(10*time.Minute).Unix())) },
		"no subject":           func() string { return s.sign(t, nil, with("sub", "")) },
		"subject too long":     func() string { return s.sign(t, nil, with("sub", strings.Repeat("a", 129))) },
		"email not verified":   func() string { return s.sign(t, nil, with("email_verified", false)) },
		"no email":             func() string { return s.sign(t, nil, without("email")) },
		"password provider":    func() string { return s.sign(t, nil, with("firebase", map[string]any{"sign_in_provider": "password"})) },
		"anonymous provider": func() string {
			return s.sign(t, nil, with("firebase", map[string]any{"sign_in_provider": "anonymous"}))
		},
		"old sign-in (auth_time)": func() string { return s.sign(t, nil, with("auth_time", now.Add(-time.Hour).Unix())) },
		"auth_time in the future": func() string { return s.sign(t, nil, with("auth_time", now.Add(10*time.Minute).Unix())) },
		"not a token":             func() string { return "abc" },
		"too large":               func() string { return strings.Repeat("a", 9000) },
		"aud as list of projects": func() string { return s.sign(t, nil, with("aud", []string{project, "other"})) },
	}
	v := s.verifier()
	for name, tok := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := v.Verify(context.Background(), tok()); !errors.Is(err, ErrInvalidToken) {
				t.Fatalf("err = %v, want ErrInvalidToken", err)
			}
		})
	}
}

// Google rotates its signing keys. The certificates are cached for the max-age Google sends; a
// token with an unknown kid triggers one refresh, at most once a minute, so garbage kids cannot
// make the server hammer Google.
func TestVerifyCachesKeysAndRefreshesForANewKid(t *testing.T) {
	s := newSigner(t)
	v := s.verifier()
	for i := 0; i < 3; i++ {
		if _, err := v.Verify(context.Background(), s.sign(t, nil, claims())); err != nil {
			t.Fatal(err)
		}
	}
	if n := s.fetches.Load(); n != 1 {
		t.Fatalf("fetches = %d, want 1 (cached)", n)
	}
	for i := 0; i < 3; i++ {
		_, _ = v.Verify(context.Background(), s.sign(t, map[string]any{"alg": "RS256", "kid": "garbage"}, claims()))
	}
	if n := s.fetches.Load(); n != 1 {
		t.Fatalf("fetches = %d after unknown kids within a minute, want 1", n)
	}

	rotated := mustKey(t)
	s.certs["kid-2"] = certPEM(t, rotated)
	later := now.Add(2 * time.Minute)
	v.now = func() time.Time { return later }
	r := &signer{key: rotated, kid: "kid-2"}
	c := claims()
	c["auth_time"], c["iat"] = later.Add(-time.Minute).Unix(), later.Add(-time.Minute).Unix()
	if _, err := v.Verify(context.Background(), r.sign(t, nil, c)); err != nil {
		t.Fatalf("token signed with a rotated key: %v", err)
	}
	if n := s.fetches.Load(); n != 2 {
		t.Fatalf("fetches = %d, want 2", n)
	}
}

func TestVerifyReportsUnreachableKeysSeparately(t *testing.T) {
	s := newSigner(t)
	v := s.verifier()
	s.srv.Close()
	_, err := v.Verify(context.Background(), s.sign(t, nil, claims()))
	if !errors.Is(err, ErrKeysUnavailable) {
		t.Fatalf("err = %v, want ErrKeysUnavailable", err)
	}
}
