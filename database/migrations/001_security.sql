-- Review with the database owner. Do not execute automatically.
-- Requires the existing JetRent schema and a separate, non-owner jetrent_runtime role.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
-- Give the runtime role the permissions needed for these objects.
GRANT USAGE ON SCHEMA public TO jetrent_runtime;
GRANT SELECT (ad,soyad,telefon,email,rol,sifre), INSERT (ad,soyad,telefon,email,rol),
    UPDATE (ad,soyad,telefon) ON public.kullanicilar TO jetrent_runtime;
-- Give the runtime role the permissions needed for these objects.
GRANT SELECT, INSERT, DELETE ON public.kiralamalar TO jetrent_runtime;
GRANT UPDATE (status,cancel_previous_status,pickup_attempts,pickup_rejected_at,
    return_requested_at,return_rejected_at,iade_durumu) ON public.kiralamalar TO jetrent_runtime;
-- Give the runtime role the permissions needed for these objects.
GRANT SELECT, INSERT, DELETE, UPDATE (kiralama_sayisi) ON public.araclar TO jetrent_runtime;
GRANT SELECT, INSERT, DELETE, UPDATE (email,language,updated_at) ON public.push_tokens TO jetrent_runtime;
GRANT SELECT, INSERT, DELETE ON public.kampanyalar, public.favoriler,
    public.kiralama_islem_gecmisi, public.kupon_kampanyalari TO jetrent_runtime;
-- Give the runtime role the permissions needed for these objects.
GRANT UPDATE (kod) ON public.kupon_kampanyalari TO jetrent_runtime;
GRANT SELECT, INSERT ON public.kupon_kullanimlari, public.app_notification_dismissals TO jetrent_runtime;
GRANT SELECT, INSERT, UPDATE ON public.app_notifications TO jetrent_runtime;
DO $$
DECLARE seqname text;
BEGIN
    FOR seqname IN SELECT pg_get_serial_sequence('public.' || tab,'id')
        FROM unnest(ARRAY['kullanicilar','kiralamalar','araclar','kampanyalar','favoriler',
          'kiralama_islem_gecmisi','kupon_kampanyalari','kupon_kullanimlari','app_notifications']) AS tab
        WHERE EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tab AND column_name='id')
    LOOP
        IF seqname IS NOT NULL THEN EXECUTE format('GRANT USAGE ON SEQUENCE %s TO jetrent_runtime',seqname::regclass); END IF;
    END LOOP;
END $$;
-- Prevent duplicate values for the indexed combination of fields.
CREATE UNIQUE INDEX IF NOT EXISTS jetrent_stripe_intent_unique ON public.kiralamalar(stripe_payment_intent_id)
    WHERE stripe_payment_intent_id IS NOT NULL;
COMMIT;
