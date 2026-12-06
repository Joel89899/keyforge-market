// Package auth handles accounts and sessions.
//
// Sessions are opaque random tokens. The browser holds the token in an HttpOnly cookie; the
// database stores only its SHA-256 hash, so reading the sessions table does not give anyone a
// usable session. Signing out deletes the row, which revokes the session immediately.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const SessionTTL = 7 * 24 * time.Hour

var (
	ErrEmailTaken         = errors.New("auth: email already registered")
	ErrInvalidCredentials = errors.New("auth: invalid email or password")
	ErrNoSession          = errors.New("auth: no valid session")

	// ErrLinkRequired: an account with this email exists but is not linked to this identity.
	// It is never linked automatically; the owner signs in with the password and links.
	ErrLinkRequired = errors.New("auth: email belongs to an account not linked to this identity")
	// ErrIdentityTaken: the identity is already linked to a different account.
	ErrIdentityTaken = errors.New("auth: identity linked to another account")
	// ErrAlreadyLinked: the account already has a different identity from this provider.
	ErrAlreadyLinked = errors.New("auth: account already linked to another identity of this provider")
)

type User struct {
	ID          string    `json:"id"`
	Email       string    `json:"email"`
	DisplayName string    `json:"display_name"`
	CreatedAt   time.Time `json:"-"`
}

type Service struct {
	db  *pgxpool.Pool
	Now func() time.Time // replaceable in tests; time is a system boundary
}

func NewService(db *pgxpool.Pool) *Service {
	return &Service{db: db, Now: time.Now}
}

// NormalizeEmail trims and lower-cases an email address, so "Ada@Example.com " and
// "ada@example.com" are the same account.
func NormalizeEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

// SignUp creates an account. Inputs must already be validated.
func (s *Service) SignUp(ctx context.Context, email, password, displayName string) (User, error) {
	hash, err := HashPassword(password)
	if err != nil {
		return User{}, err
	}
	u := User{Email: NormalizeEmail(email), DisplayName: displayName}
	err = s.db.QueryRow(ctx, `INSERT INTO users (email, password_hash, display_name)
		VALUES ($1, $2, $3) RETURNING id, created_at`, u.Email, hash, u.DisplayName).Scan(&u.ID, &u.CreatedAt)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return User{}, ErrEmailTaken
	}
	return u, err
}

// CreateSession starts a session for userID and returns the token for the cookie.
func (s *Service) CreateSession(ctx context.Context, userID string) (token string, expires time.Time, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", time.Time{}, err
	}
	token = base64.RawURLEncoding.EncodeToString(raw)
	expires = s.Now().Add(SessionTTL)
	_, err = s.db.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
		VALUES ($1, $2, $3, $4)`, hashToken(token), userID, s.Now(), expires)
	return token, expires, err
}

// UserBySession returns the user for a live session token, or ErrNoSession.
func (s *Service) UserBySession(ctx context.Context, token string) (User, error) {
	if token == "" || len(token) > 100 {
		return User{}, ErrNoSession
	}
	var u User
	err := s.db.QueryRow(ctx, `SELECT u.id, u.email, u.display_name, u.created_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > $2`, hashToken(token), s.Now()).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNoSession
	}
	return u, err
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// dummyHash is verified against when the email is unknown, so a login for a missing account
// takes about as long as one for a real account and timing does not reveal which emails exist.
var dummyHash = func() string {
	h, err := HashPassword("not a real password, only used to equalise timing")
	if err != nil {
		panic(err)
	}
	return h
}()

// LogIn checks credentials. Any failure is ErrInvalidCredentials, whatever the cause.
func (s *Service) LogIn(ctx context.Context, email, password string) (User, error) {
	var u User
	var hash string
	// COALESCE: accounts created through Google have no password (NULL) and must fail here
	// exactly like a wrong password.
	err := s.db.QueryRow(ctx, `SELECT id, email, display_name, created_at, COALESCE(password_hash, '')
		FROM users WHERE lower(email) = $1`, NormalizeEmail(email)).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		_, _ = VerifyPassword(password, dummyHash)
		return User{}, ErrInvalidCredentials
	}
	if err != nil {
		return User{}, err
	}
	if hash == "" {
		_, _ = VerifyPassword(password, dummyHash)
		return User{}, ErrInvalidCredentials
	}
	ok, err := VerifyPassword(password, hash)
	if err != nil {
		return User{}, err
	}
	if !ok {
		return User{}, ErrInvalidCredentials
	}
	return u, nil
}

// LogOut deletes the session, so the token stops working everywhere at once.
// An unknown token is not an error: the result (no session) is the same.
func (s *Service) LogOut(ctx context.Context, token string) error {
	if token == "" || len(token) > 100 {
		return nil
	}
	_, err := s.db.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, hashToken(token))
	return err
}
