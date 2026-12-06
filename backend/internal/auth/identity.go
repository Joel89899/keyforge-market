package auth

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Identities from an outside sign-in provider (Google through Firebase) map to app accounts by the
// provider's stable account id (subject), never by email. The app's own accounts, sessions and
// order ownership are unchanged: a provider sign-in ends in the same session cookie.

// SignInWithIdentity returns the account linked to (provider, subject). If none is linked yet it
// creates a new account without a password, unless the email already has an account: then it
// returns ErrLinkRequired and changes nothing. email must already be verified by the provider.
func (s *Service) SignInWithIdentity(ctx context.Context, provider, subject, email, name string) (u User, created bool, err error) {
	for attempt := 0; attempt < 2; attempt++ {
		u, err = s.userByIdentity(ctx, provider, subject)
		if !errors.Is(err, pgx.ErrNoRows) {
			return u, false, err
		}
		u, err = s.createWithIdentity(ctx, provider, subject, email, name)
		var pgErr *pgconn.PgError
		switch {
		case err == nil:
			return u, true, nil
		case errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "users_email_lower":
			return User{}, false, ErrLinkRequired
		case errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "user_identities_pkey":
			continue // a parallel first sign-in for the same identity won; read its account
		default:
			return User{}, false, err
		}
	}
	return User{}, false, errors.New("auth: identity sign-in did not settle")
}

func (s *Service) userByIdentity(ctx context.Context, provider, subject string) (User, error) {
	var u User
	err := s.db.QueryRow(ctx, `SELECT u.id, u.email, u.display_name, u.created_at
		FROM user_identities i JOIN users u ON u.id = i.user_id
		WHERE i.provider = $1 AND i.subject = $2`, provider, subject).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt)
	return u, err
}

func (s *Service) createWithIdentity(ctx context.Context, provider, subject, email, name string) (User, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	u := User{Email: NormalizeEmail(email), DisplayName: displayNameFor(name, email)}
	if err := tx.QueryRow(ctx, `INSERT INTO users (email, password_hash, display_name)
		VALUES ($1, NULL, $2) RETURNING id, created_at`, u.Email, u.DisplayName).Scan(&u.ID, &u.CreatedAt); err != nil {
		return User{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_identities (provider, subject, user_id) VALUES ($1, $2, $3)`,
		provider, subject, u.ID); err != nil {
		return User{}, err
	}
	return u, tx.Commit(ctx)
}

// displayNameFor uses the provider's profile name, else the part of the email before @, cut to
// the 50 characters the schema allows.
func displayNameFor(name, email string) string {
	n := strings.TrimSpace(name)
	if n == "" || !utf8.ValidString(n) {
		n, _, _ = strings.Cut(NormalizeEmail(email), "@")
	}
	if r := []rune(n); len(r) > 50 {
		n = strings.TrimSpace(string(r[:50]))
	}
	if n == "" {
		n = "Player"
	}
	return n
}

// LinkIdentity attaches (provider, subject) to userID. Linking the same pair again is not an error.
func (s *Service) LinkIdentity(ctx context.Context, userID, provider, subject string) error {
	_, err := s.db.Exec(ctx, `INSERT INTO user_identities (provider, subject, user_id) VALUES ($1, $2, $3)`,
		provider, subject, userID)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23505" {
		return err
	}
	var owner string
	if err := s.db.QueryRow(ctx, `SELECT user_id FROM user_identities WHERE provider = $1 AND subject = $2`,
		provider, subject).Scan(&owner); err == nil {
		if owner == userID {
			return nil
		}
		return ErrIdentityTaken
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	return ErrAlreadyLinked
}

// SessionStartedAt returns when the session for token was created (ErrNoSession if it is not
// live). Sensitive changes require a recent sign-in.
func (s *Service) SessionStartedAt(ctx context.Context, token string) (time.Time, error) {
	if token == "" || len(token) > 100 {
		return time.Time{}, ErrNoSession
	}
	var t time.Time
	err := s.db.QueryRow(ctx, `SELECT created_at FROM sessions WHERE token_hash = $1 AND expires_at > $2`,
		hashToken(token), s.Now()).Scan(&t)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, ErrNoSession
	}
	return t, err
}
