-- Optional. Apply only for the PostgreSQL-backed admin second factor.
BEGIN;
-- Store the last accepted authenticator step for each administrator to prevent replay in jetrent_admin_totp.
CREATE TABLE public.jetrent_admin_totp (
    email text PRIMARY KEY,
    last_step bigint NOT NULL CHECK (last_step >= 0)
);
REVOKE ALL ON public.jetrent_admin_totp FROM PUBLIC;
-- Give the runtime role the permissions needed for these objects.
GRANT SELECT, INSERT, UPDATE(last_step) ON public.jetrent_admin_totp TO jetrent_runtime;
COMMIT;
