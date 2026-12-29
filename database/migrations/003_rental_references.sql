-- JetRent only. No application startup script executes this file.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, public;
-- Keep concurrent writes from changing the rows while the migration checks them.
LOCK TABLE public.kiralamalar IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.kiralamalar ADD COLUMN rental_reference text;
-- Allocate a distinct number for each customer-facing rental reference.
CREATE SEQUENCE public.jetrent_rental_ref_seq AS bigint START WITH 1 INCREMENT BY 1
    MINVALUE 1 NO CYCLE CACHE 1 OWNED BY public.kiralamalar.rental_reference;

-- A locked, ordered backfill consumes the same sequence as subsequent inserts.
DO $$
DECLARE
    rental_id integer;
    digits text;
BEGIN
    FOR rental_id IN SELECT id FROM public.kiralamalar ORDER BY id LOOP
        digits := nextval('public.jetrent_rental_ref_seq'::regclass)::text;
        -- Backfill references for rentals created before the reference trigger existed.
        UPDATE public.kiralamalar
        SET rental_reference = 'JR-' || lpad(digits, greatest(6,length(digits)), '0')
        WHERE id = rental_id;
    END LOOP;
END $$;

ALTER TABLE public.kiralamalar
    ALTER COLUMN rental_reference SET NOT NULL,
    ADD CONSTRAINT kiralamalar_rental_reference_key UNIQUE (rental_reference),
    ADD CONSTRAINT kiralamalar_rental_reference_format CHECK (rental_reference ~ '^JR-[0-9]{6,19}$');

-- Generate a reference for each new rental and reject attempts to rewrite it later.
CREATE FUNCTION public.jetrent_rental_reference() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE digits text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        digits := nextval('public.jetrent_rental_ref_seq'::regclass)::text;
        NEW.rental_reference := 'JR-' || lpad(digits, greatest(6,length(digits)), '0');
    ELSIF NEW.rental_reference IS DISTINCT FROM OLD.rental_reference THEN
        RAISE EXCEPTION 'Immutable JetRent rental reference';
    END IF;
    RETURN NEW;
END $$;

-- Run the reference check inside PostgreSQL for each affected rental row.
CREATE TRIGGER jetrent_assign_rental_reference
BEFORE INSERT OR UPDATE ON public.kiralamalar
FOR EACH ROW EXECUTE FUNCTION public.jetrent_rental_reference();
REVOKE ALL ON FUNCTION public.jetrent_rental_reference() FROM PUBLIC;
DO $$
BEGIN
    IF to_regrole('jetrent_runtime') IS NOT NULL THEN
        -- Give the runtime role the permissions needed for these objects.
        GRANT USAGE ON SEQUENCE public.jetrent_rental_ref_seq TO jetrent_runtime;
        -- Give the runtime role the permissions needed for these objects.
        GRANT SELECT (rental_reference) ON public.kiralamalar TO jetrent_runtime;
    END IF;
END $$;
COMMIT;
