package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/mail"
	"net/netip"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"keyforge/internal/auth"
	"keyforge/internal/ratelimit"
)

const sessionCookieName = "kf_session"

type userKey struct{}

// decodeJSON reads a small JSON object body, rejecting unknown fields and trailing data.
func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "request body must be a JSON object with the documented fields", nil)
		return false
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid_json", "request body must contain a single JSON object", nil)
		return false
	}
	return true
}

func (s *Server) setSessionCookie(w http.ResponseWriter, token string, expires time.Time) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		Expires:  expires,
		MaxAge:   int(time.Until(expires).Seconds()),
		HttpOnly: true,                 // page scripts cannot read it
		Secure:   s.opts.CookieSecure,  // HTTPS only in production
		SameSite: http.SameSiteLaxMode, // not sent on cross-site POSTs or subrequests
	})
}

type signUpRequest struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
}

func (s *Server) signUp(w http.ResponseWriter, r *http.Request) {
	var req signUpRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if !s.allow(w, s.signupPerIP, clientIP(r, s.opts.ProxyHops)) {
		return
	}
	if errs := validateSignUp(&req); len(errs) > 0 {
		writeError(w, http.StatusBadRequest, "invalid_request", "some fields are invalid", errs)
		return
	}
	u, err := s.auth.SignUp(r.Context(), req.Email, req.Password, req.DisplayName)
	if errors.Is(err, auth.ErrEmailTaken) {
		writeError(w, http.StatusConflict, "email_taken", "an account with this email already exists", nil)
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	if !s.startSession(w, r, u.ID) {
		return
	}
	writeJSON(w, http.StatusCreated, map[string]auth.User{"user": u})
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request, userID string) bool {
	token, expires, err := s.auth.CreateSession(r.Context(), userID)
	if err != nil {
		internalError(w, r, err)
		return false
	}
	s.setSessionCookie(w, token, expires)
	return true
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]auth.User{"user": currentUser(r)})
}

// requireUser lets the request through only with a live session, and makes the user
// available to the handler through currentUser. Every protected route is wrapped in it.
func (s *Server) requireUser(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookieName)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "sign in to continue", nil)
			return
		}
		u, err := s.auth.UserBySession(r.Context(), c.Value)
		if errors.Is(err, auth.ErrNoSession) {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "sign in to continue", nil)
			return
		}
		if err != nil {
			internalError(w, r, err)
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), userKey{}, u)))
	}
}

func currentUser(r *http.Request) auth.User {
	u, _ := r.Context().Value(userKey{}).(auth.User)
	return u
}

type logInRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (s *Server) logIn(w http.ResponseWriter, r *http.Request) {
	var req logInRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	// Only size limits here: anything else wrong is simply "incorrect" (see LogIn).
	if len(req.Email) > maxEmailLen || utf8.RuneCountInString(req.Password) > maxPasswordRunes {
		writeError(w, http.StatusBadRequest, "invalid_request", "email or password is too long", nil)
		return
	}
	// Both limits are checked before the password, so the right password does not get through
	// once an account is under a guessing attack.
	if !s.allow(w, s.loginPerIP, clientIP(r, s.opts.ProxyHops)) ||
		!s.allow(w, s.loginPerEmail, auth.NormalizeEmail(req.Email)) {
		return
	}
	u, err := s.auth.LogIn(r.Context(), req.Email, req.Password)
	if errors.Is(err, auth.ErrInvalidCredentials) {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "email or password is incorrect", nil)
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	if !s.startSession(w, r, u.ID) {
		return
	}
	writeJSON(w, http.StatusOK, map[string]auth.User{"user": u})
}

func (s *Server) logOut(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookieName); err == nil {
		if err := s.auth.LogOut(r.Context(), c.Value); err != nil {
			internalError(w, r, err)
			return
		}
	}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookieName, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: s.opts.CookieSecure, SameSite: http.SameSiteLaxMode,
	})
	w.WriteHeader(http.StatusNoContent)
}

const (
	minPasswordRunes = 10
	maxPasswordRunes = 128 // bounds the cost of hashing
	maxEmailLen      = 254
	maxNameRunes     = 50
)

// validEmail accepts a plain address only ("ada@example.com"), not "Ada <ada@example.com>".
func validEmail(email string) bool {
	if len(email) > maxEmailLen {
		return false
	}
	a, err := mail.ParseAddress(email)
	return err == nil && a.Address == email && a.Name == ""
}

// validateSignUp trims the request in place and returns field errors.
func validateSignUp(req *signUpRequest) map[string]string {
	errs := map[string]string{}
	req.Email = auth.NormalizeEmail(req.Email)
	if !validEmail(req.Email) {
		errs["email"] = "enter a valid email address"
	}
	if n := utf8.RuneCountInString(req.Password); n < minPasswordRunes || n > maxPasswordRunes {
		errs["password"] = fmt.Sprintf("use %d to %d characters", minPasswordRunes, maxPasswordRunes)
	}
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	switch n := utf8.RuneCountInString(req.DisplayName); {
	case n == 0:
		errs["display_name"] = "enter a name"
	case n > maxNameRunes:
		errs["display_name"] = fmt.Sprintf("use at most %d characters", maxNameRunes)
	case strings.IndexFunc(req.DisplayName, unicode.IsControl) >= 0:
		errs["display_name"] = "remove control characters"
	}
	return errs
}

// allow applies a rate limit and writes a 429 with Retry-After when it is reached.
func (s *Server) allow(w http.ResponseWriter, l *ratelimit.Limiter, key string) bool {
	ok, wait := l.Allow(key)
	if !ok {
		w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(wait.Seconds()))))
		writeError(w, http.StatusTooManyRequests, "rate_limited", "too many attempts, try again later", nil)
	}
	return ok
}

// clientIP returns the caller's address for rate limits. proxyHops is how many trusted proxies
// append to X-Forwarded-For in front of the server (0: none, use the connection address). Each
// proxy appends the address it received the request from, so the visitor is the entry proxyHops
// places from the right: on Render that is 2 (Cloudflare appends the visitor, then Render's proxy
// appends the Cloudflare edge). Entries further left came from the client and can be forged, so
// they are never read. If the chain is shorter than expected or that entry is not an address, the
// request did not pass the proxies as configured and the connection address is used instead.
func clientIP(r *http.Request, proxyHops int) string {
	if proxyHops > 0 {
		var entries []string
		for _, line := range r.Header.Values("X-Forwarded-For") {
			entries = append(entries, strings.Split(line, ",")...)
		}
		if len(entries) >= proxyHops {
			if ip, err := netip.ParseAddr(strings.TrimSpace(entries[len(entries)-proxyHops])); err == nil {
				return ip.Unmap().String()
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
