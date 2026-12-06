-- +goose Up
-- Google sign-in (Firebase Authentication). An identity is the provider's stable account id (the
-- Firebase uid), never the email: emails change and can be reassigned. One Google account maps to
-- at most one app account, and an app account has at most one Google account.
CREATE TABLE user_identities (
    provider   text NOT NULL CHECK (provider IN ('google')),
    subject    text NOT NULL CHECK (length(subject) BETWEEN 1 AND 128),
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject),
    CONSTRAINT user_identities_one_per_provider UNIQUE (user_id, provider)
);

-- An account created through Google has no password; password sign-in refuses it like a wrong
-- password.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- +goose Down
-- Accounts without a password keep their orders; they get an empty hash, which no password matches.
UPDATE users SET password_hash = '' WHERE password_hash IS NULL;
ALTER TABLE users ALTER COLUMN password_hash SET NOT NULL;
DROP TABLE user_identities;
