package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"keyforge/internal/auth"
	"keyforge/internal/firebaseauth"
)

// FirebaseWebConfig is the public Firebase web configuration the browser needs to open the Google
// sign-in popup. None of it is secret (Firebase web API keys identify the project; access is
// controlled elsewhere), so it is served from the API instead of being built into the bundle.
type FirebaseWebConfig struct {
	APIKey     string `json:"apiKey"`
	AuthDomain string `json:"authDomain"`
	ProjectID  string `json:"projectId"`
}

// IdentityVerifier checks a Firebase ID token; *firebaseauth.Verifier is the real one.
type IdentityVerifier interface {
	Verify(ctx context.Context, idToken string) (firebaseauth.Identity, error)
}

// GoogleSignIn turns on "Continue with Google". Nil in Options means it is off: no button, and the
// endpoints answer 404.
type GoogleSignIn struct {
	Web      FirebaseWebConfig
	Verifier IdentityVerifier
}

const googleProvider = "google"

// linkMaxSessionAge: connecting Google to an account needs a session started this recently, i.e.
// the password was just typed, not a session left open somewhere.
const linkMaxSessionAge = 10 * 60 // seconds

func (s *Server) providers(w http.ResponseWriter, r *http.Request) {
	var google *FirebaseWebConfig
	if s.opts.Google != nil {
		google = &s.opts.Google.Web
	}
	writeJSON(w, http.StatusOK, map[string]*FirebaseWebConfig{"google": google})
}

type idTokenRequest struct {
	IDToken string `json:"id_token"`
}

// verifyGoogle reads the request, applies the per-address sign-in limit and verifies the token.
// It writes the error response itself and returns ok=false on any failure.
func (s *Server) verifyGoogle(w http.ResponseWriter, r *http.Request) (firebaseauth.Identity, bool) {
	if s.opts.Google == nil {
		writeError(w, http.StatusNotFound, "not_found", "no such endpoint", nil)
		return firebaseauth.Identity{}, false
	}
	var req idTokenRequest
	if !decodeJSON(w, r, &req) {
		return firebaseauth.Identity{}, false
	}
	if !s.allow(w, s.loginPerIP, clientIP(r, s.opts.ProxyHops)) {
		return firebaseauth.Identity{}, false
	}
	if req.IDToken == "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "id_token is required", nil)
		return firebaseauth.Identity{}, false
	}
	id, err := s.opts.Google.Verifier.Verify(r.Context(), req.IDToken)
	switch {
	case err == nil:
		return id, true
	case errors.Is(err, firebaseauth.ErrKeysUnavailable):
		slog.Error("google sign-in keys", "err", err)
		writeError(w, http.StatusServiceUnavailable, "google_unavailable",
			"Google sign-in is unavailable right now, try again or use your password", nil)
	default:
		writeError(w, http.StatusUnauthorized, "google_token_invalid", "Google sign-in could not be verified, try again", nil)
	}
	return firebaseauth.Identity{}, false
}

// googleSignIn exchanges a Firebase ID token for an app session.
func (s *Server) googleSignIn(w http.ResponseWriter, r *http.Request) {
	id, ok := s.verifyGoogle(w, r)
	if !ok {
		return
	}
	u, created, err := s.auth.SignInWithIdentity(r.Context(), googleProvider, id.Subject, id.Email, id.Name)
	if errors.Is(err, auth.ErrLinkRequired) {
		writeError(w, http.StatusConflict, "link_required",
			"An account with this email already exists. Sign in with your password to connect Google to it.", nil)
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	if !s.startSession(w, r, u.ID) {
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(w, status, map[string]auth.User{"user": u})
}

// linkGoogle connects the verified Google account to the signed-in account. Only a Google account
// with the same (verified) email, and only right after a password sign-in.
func (s *Server) linkGoogle(w http.ResponseWriter, r *http.Request) {
	id, ok := s.verifyGoogle(w, r)
	if !ok {
		return
	}
	u := currentUser(r)
	c, _ := r.Cookie(sessionCookieName) // present: requireUser let the request through
	started, err := s.auth.SessionStartedAt(r.Context(), c.Value)
	if err != nil {
		internalError(w, r, err)
		return
	}
	if s.clock().Sub(started).Seconds() > linkMaxSessionAge {
		writeError(w, http.StatusForbidden, "reauthenticate", "Sign in with your password again to connect Google.", nil)
		return
	}
	if id.Email != auth.NormalizeEmail(u.Email) {
		writeError(w, http.StatusConflict, "email_mismatch",
			"This Google account uses a different email. Use the Google account with this account's email.", nil)
		return
	}
	switch err := s.auth.LinkIdentity(r.Context(), u.ID, googleProvider, id.Subject); {
	case err == nil:
		writeJSON(w, http.StatusOK, map[string]auth.User{"user": u})
	case errors.Is(err, auth.ErrIdentityTaken):
		writeError(w, http.StatusConflict, "google_linked_elsewhere", "This Google account is already connected to another account.", nil)
	case errors.Is(err, auth.ErrAlreadyLinked):
		writeError(w, http.StatusConflict, "already_linked", "A different Google account is already connected to this account.", nil)
	default:
		internalError(w, r, err)
	}
}
