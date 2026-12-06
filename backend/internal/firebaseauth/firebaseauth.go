// Package firebaseauth verifies Firebase Authentication ID tokens from Google sign-in.
//
// The app's own accounts and sessions stay in the Go API: a verified token only proves that the
// person controls a Google account (its stable uid and verified email). The checks follow
// https://firebase.google.com/docs/auth/admin/verify-id-tokens, done with the standard library
// instead of the Admin SDK: RS256 only, a key Google currently publishes, this project's audience
// and issuer, a non-empty uid, times in range. On top of that, the token must come from the Google
// provider with a verified email and a sign-in in the last few minutes, since it is exchanged once
// for an app session right after the popup closes.
package firebaseauth

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// GoogleCertsURL is where Google publishes the certificates that sign Firebase ID tokens.
const GoogleCertsURL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"

const (
	maxTokenBytes = 8 << 10
	clockSkew     = time.Minute      // tolerance for clocks that disagree slightly
	MaxSignInAge  = 10 * time.Minute // the Google sign-in must be this recent
	refetchGap    = time.Minute      // an unknown kid refreshes the keys at most this often
)

var (
	// ErrInvalidToken covers every reason a token is refused; the wrapped text says which, for
	// logs only.
	ErrInvalidToken = errors.New("firebaseauth: invalid ID token")
	// ErrKeysUnavailable means Google's certificates could not be fetched: a server-side problem,
	// not the visitor's.
	ErrKeysUnavailable = errors.New("firebaseauth: signing keys unavailable")
)

// Identity is what a verified token proves.
type Identity struct {
	Subject string // Firebase uid: stable for this Google account in this Firebase project
	Email   string // verified by Google, normalised to lower case
	Name    string // display name from the Google profile; may be empty
}

type Verifier struct {
	projectID string
	certsURL  string
	client    *http.Client
	now       func() time.Time

	mu        sync.Mutex
	keys      map[string]*rsa.PublicKey
	expires   time.Time // when the cached keys go stale (Cache-Control max-age)
	lastFetch time.Time
}

func New(projectID string) *Verifier {
	return &Verifier{projectID: projectID, certsURL: GoogleCertsURL,
		client: &http.Client{Timeout: 5 * time.Second}, now: time.Now}
}

func invalid(reason string) error { return fmt.Errorf("%w: %s", ErrInvalidToken, reason) }

type header struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type tokenClaims struct {
	Iss           string          `json:"iss"`
	Aud           json.RawMessage `json:"aud"`
	Sub           string          `json:"sub"`
	Iat           int64           `json:"iat"`
	Exp           int64           `json:"exp"`
	AuthTime      int64           `json:"auth_time"`
	Email         string          `json:"email"`
	EmailVerified bool            `json:"email_verified"`
	Name          string          `json:"name"`
	Firebase      struct {
		SignInProvider string `json:"sign_in_provider"`
	} `json:"firebase"`
}

// Verify checks token and returns the identity it proves.
func (v *Verifier) Verify(ctx context.Context, token string) (Identity, error) {
	if len(token) > maxTokenBytes {
		return Identity{}, invalid("too large")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Identity{}, invalid("not a JWT")
	}
	var h header
	if err := decodeSegment(parts[0], &h); err != nil {
		return Identity{}, invalid("header: " + err.Error())
	}
	// Only RS256: refusing everything else rules out "none" and key-confusion (HS256) attacks.
	if h.Alg != "RS256" || h.Kid == "" {
		return Identity{}, invalid("algorithm or key id")
	}
	key, err := v.key(ctx, h.Kid)
	if err != nil {
		return Identity{}, err
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return Identity{}, invalid("signature encoding")
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err := rsa.VerifyPKCS1v15(key, crypto.SHA256, sum[:], sig); err != nil {
		return Identity{}, invalid("signature")
	}

	// The payload is read only after the signature is known to be Google's.
	var c tokenClaims
	if err := decodeSegment(parts[1], &c); err != nil {
		return Identity{}, invalid("payload: " + err.Error())
	}
	var aud string
	if json.Unmarshal(c.Aud, &aud) != nil || aud != v.projectID {
		return Identity{}, invalid("audience")
	}
	if c.Iss != "https://securetoken.google.com/"+v.projectID {
		return Identity{}, invalid("issuer")
	}
	if c.Sub == "" || len(c.Sub) > 128 {
		return Identity{}, invalid("subject")
	}
	now := v.now()
	switch {
	case !now.Before(time.Unix(c.Exp, 0).Add(clockSkew)):
		return Identity{}, invalid("expired")
	case time.Unix(c.Iat, 0).After(now.Add(clockSkew)):
		return Identity{}, invalid("issued in the future")
	case c.AuthTime == 0 || time.Unix(c.AuthTime, 0).After(now.Add(clockSkew)):
		return Identity{}, invalid("sign-in time")
	case now.Sub(time.Unix(c.AuthTime, 0)) > MaxSignInAge:
		return Identity{}, invalid("sign-in too old")
	}
	if c.Firebase.SignInProvider != "google.com" {
		return Identity{}, invalid("provider " + strconv.Quote(c.Firebase.SignInProvider))
	}
	email := strings.ToLower(strings.TrimSpace(c.Email))
	if email == "" || len(email) > 254 || !c.EmailVerified {
		return Identity{}, invalid("email missing or not verified")
	}
	return Identity{Subject: c.Sub, Email: email, Name: strings.TrimSpace(c.Name)}, nil
}

func decodeSegment(seg string, out any) error {
	b, err := base64.RawURLEncoding.DecodeString(seg)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, out)
}

// key returns the public key for kid, fetching Google's certificates when the cache is stale or
// does not know kid (keys rotate), but not more than once per refetchGap for unknown kids.
func (v *Verifier) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	now := v.now()
	stale := v.keys == nil || !now.Before(v.expires)
	if k, ok := v.keys[kid]; ok && !stale {
		return k, nil
	}
	if stale || now.Sub(v.lastFetch) >= refetchGap {
		if err := v.fetch(ctx, now); err != nil {
			return nil, err
		}
	}
	if k, ok := v.keys[kid]; ok {
		return k, nil
	}
	return nil, invalid("unknown key id")
}

func (v *Verifier) fetch(ctx context.Context, now time.Time) error {
	v.lastFetch = now
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.certsURL, nil)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrKeysUnavailable, err)
	}
	res, err := v.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrKeysUnavailable, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: status %d", ErrKeysUnavailable, res.StatusCode)
	}
	var certs map[string]string
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&certs); err != nil {
		return fmt.Errorf("%w: %v", ErrKeysUnavailable, err)
	}
	keys := make(map[string]*rsa.PublicKey, len(certs))
	for kid, p := range certs {
		block, _ := pem.Decode([]byte(p))
		if block == nil {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			continue
		}
		if k, ok := cert.PublicKey.(*rsa.PublicKey); ok && k.N.BitLen() >= 2048 {
			keys[kid] = k
		}
	}
	if len(keys) == 0 {
		return fmt.Errorf("%w: no usable keys", ErrKeysUnavailable)
	}
	v.keys = keys
	v.expires = now.Add(maxAge(res.Header.Get("Cache-Control")))
	return nil
}

// maxAge reads max-age from Cache-Control, defaulting to an hour and capped at a day.
func maxAge(cc string) time.Duration {
	for _, d := range strings.Split(cc, ",") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(d), "max-age="); ok {
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				return min(time.Duration(n)*time.Second, 24*time.Hour)
			}
		}
	}
	return time.Hour
}
