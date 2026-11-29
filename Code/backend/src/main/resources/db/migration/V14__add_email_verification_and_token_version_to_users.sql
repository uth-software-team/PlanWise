-- V14: email verification + session revocation on users (TV1 2026-11-30, overrides D3 "log the link").
-- email_verified_at: NULL = not verified yet; such accounts cannot sign in (403 EMAIL_NOT_VERIFIED).
--   Existing accounts were created before verification existed, so they are backfilled as verified at created_at.
-- token_version: copied into the JWT claim "tv"; a password reset increments it, so every older token is rejected.
-- Never edit this file once applied; add a new V<n>__*.sql migration instead.

ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMP WITH TIME ZONE;
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD CONSTRAINT ck_users_token_version_non_negative CHECK (token_version >= 0);
