-- Run manually in the JetRent database only, after approval.
-- Requires the existing restricted jetrent_runtime role. No changes to other databases.
BEGIN;
-- Store token digests, account roles, expiration times and revocation state in jetrent_sessions.
CREATE TABLE public.jetrent_sessions (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    email text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
    is_admin boolean NOT NULL,
    admin_mfa boolean NOT NULL DEFAULT false CHECK (NOT admin_mfa OR is_admin),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CHECK (expires_at > created_at AND expires_at <= created_at +
        CASE WHEN is_admin THEN interval '30 minutes' ELSE interval '24 hours' END)
);
-- Support lookups by the fields in this index without scanning the whole table.
CREATE INDEX jetrent_sessions_active_email ON public.jetrent_sessions(email)
    WHERE revoked_at IS NULL;
CREATE INDEX jetrent_sessions_expiry ON public.jetrent_sessions(expires_at);
REVOKE ALL ON public.jetrent_sessions FROM PUBLIC;
-- Give the runtime role the permissions needed for these objects.
GRANT SELECT (token_hash, email, is_admin, admin_mfa, expires_at, revoked_at),
      INSERT (token_hash, email, is_admin, admin_mfa, expires_at),
      UPDATE (revoked_at) ON public.jetrent_sessions TO jetrent_runtime;
COMMIT;
