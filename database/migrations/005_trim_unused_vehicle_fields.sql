-- JetRent: only apply after a verified backup and separate approval.
-- An older campaign can contain a historical price. Never discard populated values.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, public;

-- Keep concurrent writes from changing the rows while the migration checks them.
LOCK TABLE public.araclar, public.kampanyalar IN ACCESS EXCLUSIVE MODE;

-- Stop the migration when the previous values cannot safely be discarded.
DO $guard$
DECLARE
    col record;
    populated boolean;
BEGIN
    FOR col IN
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema='public'
          AND ((table_name='araclar' AND column_name IN ('motor_gucu','hp','telefon','telefon2'))
            OR (table_name='kampanyalar' AND column_name='normal_fiyat'))
    LOOP
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I IS NOT NULL)',
                       col.table_name, col.column_name) INTO populated;
        IF populated THEN
            RAISE EXCEPTION 'JetRent: %.% contains data. Migration stopped.', col.table_name, col.column_name;
        END IF;
    END LOOP;
END;
$guard$;

ALTER TABLE public.araclar
    DROP COLUMN IF EXISTS motor_gucu RESTRICT,
    DROP COLUMN IF EXISTS hp RESTRICT,
    DROP COLUMN IF EXISTS telefon RESTRICT,
    DROP COLUMN IF EXISTS telefon2 RESTRICT;

-- Remove only the retired columns after the migration checks have succeeded.
ALTER TABLE public.kampanyalar DROP COLUMN IF EXISTS normal_fiyat RESTRICT;
COMMIT;
