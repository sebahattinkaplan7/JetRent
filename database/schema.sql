-- JetRent | Fresh PostgreSQL 18 database only. Run in a single transaction.
-- Snapshot includes the vehicle cleanup through 005. Optional session and MFA migrations are separate.
-- Refuse to initialize a database that already contains public tables.
DO $guard$
BEGIN
    IF EXISTS (SELECT FROM pg_catalog.pg_tables WHERE schemaname = 'public') THEN
        RAISE EXCEPTION 'Expected a fresh database with no public tables';
    END IF;
END
$guard$;

-- Use the database session settings expected by the exported schema.
SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

-- Generate a reference for each new rental and reject attempts to rewrite it later.
CREATE FUNCTION public.jetrent_rental_reference() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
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

SET default_table_access_method = heap;

-- Store the messages each customer has chosen to hide in app_notification_dismissals.
CREATE TABLE public.app_notification_dismissals (
    email text NOT NULL,
    source_key text NOT NULL,
    deleted_at timestamp without time zone DEFAULT now() NOT NULL
);

-- Store inbox messages and their delivery details in app_notifications.
CREATE TABLE public.app_notifications (
    id integer NOT NULL,
    email text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    route text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    read_at timestamp without time zone,
    source_key text,
    title_en text,
    body_en text,
    deleted_at timestamp without time zone
);

CREATE SEQUENCE public.app_notifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.app_notifications_id_seq OWNED BY public.app_notifications.id;

-- Store vehicle specifications, location, rates, mileage limits and photo paths in araclar.
CREATE TABLE public.araclar (
    id integer NOT NULL,
    sehir character varying(50),
    marka character varying(50),
    model character varying(50),
    yil integer,
    fiyat_tl numeric,
    para_birimi character varying(3) DEFAULT 'TRY'::character varying,
    foto1 text,
    foto2 text,
    foto3 text,
    ilce character varying(120),
    aciklama text,
    yuklenme_tarihi date DEFAULT CURRENT_DATE,
    created_at timestamp without time zone DEFAULT now(),
    kiralama_sayisi integer DEFAULT 0 NOT NULL,
    foto4 text,
    foto5 text,
    acik_adres text,
    latitude double precision,
    longitude double precision,
    provizyon numeric,
    yakit_turleri jsonb DEFAULT '[]'::jsonb NOT NULL,
    plaka character varying(16),
    hourly_price numeric,
    weekly_price numeric,
    monthly_price numeric,
    km_saatlik integer,
    km_gunluk integer,
    km_haftalik integer,
    km_aylik integer,
    vites_tipi character varying(30),
    foto6 text,
    foto7 text,
    foto8 text,
    foto9 text,
    foto10 text,
    minute_price numeric,
    km_dakikalik integer,
    time_zone character varying(80)
);

CREATE SEQUENCE public.araclar_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.araclar_id_seq OWNED BY public.araclar.id;

-- Store links between customer accounts and saved vehicles in favoriler.
CREATE TABLE public.favoriler (
    id integer NOT NULL,
    kullanici_email character varying(255) NOT NULL,
    arac_id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE SEQUENCE public.favoriler_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.favoriler_id_seq OWNED BY public.favoriler.id;

-- Store booking times, agreed amounts, handover states and cancellation details in kiralamalar.
CREATE TABLE public.kiralamalar (
    id integer NOT NULL,
    kullanici_email character varying(255) NOT NULL,
    arac_id integer NOT NULL,
    days integer DEFAULT 1,
    total_price numeric,
    currency character varying(10) DEFAULT 'TL'::character varying,
    status character varying(50) DEFAULT 'active'::character varying,
    rental_end_at timestamp without time zone,
    pickup_deadline_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    iade_durumu character varying(30),
    pickup_attempts integer DEFAULT 0,
    delay_prior_id integer,
    delivered_at timestamptz,
    delay_base numeric,
    delay_credit jsonb,
    delay_rejection_prior_id integer,
    delay_refund jsonb,
    pickup_rejected_at timestamp without time zone,
    return_rejected_at timestamp without time zone,
    return_reminder_sent_at timestamp without time zone,
    payment_provider character varying(30),
    payment_status character varying(30),
    payment_reference character varying(255),
    stripe_payment_intent_id character varying(255),
    cancel_previous_status character varying(50),
    pickup_at timestamp with time zone,
    return_at timestamp with time zone,
    km_limit integer,
    return_requested_at timestamp with time zone,
    kupon_kodu character varying(32),
    kupon_indirimi numeric DEFAULT 0,
    rental_reference text NOT NULL,
    CONSTRAINT kiralamalar_rental_reference_format CHECK ((rental_reference ~ '^JR-[0-9]{6,19}$'::text))
);

-- Allocate a distinct number for each customer-facing rental reference.
CREATE SEQUENCE public.jetrent_rental_ref_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.jetrent_rental_ref_seq OWNED BY public.kiralamalar.rental_reference;

-- Store temporary price offers linked to individual vehicles in kampanyalar.
CREATE TABLE public.kampanyalar (
    id integer NOT NULL,
    arac_id integer NOT NULL,
    indirimli_fiyat numeric NOT NULL,
    aciklama text,
    created_at timestamp without time zone DEFAULT now(),
    sure_gun integer DEFAULT 1,
    para_birimi character varying(10) DEFAULT 'TRY'::character varying
);

CREATE SEQUENCE public.kampanyalar_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.kampanyalar_id_seq OWNED BY public.kampanyalar.id;

-- Store a history of rental actions for administrative review in kiralama_islem_gecmisi.
CREATE TABLE public.kiralama_islem_gecmisi (
    id integer NOT NULL,
    rental_id integer NOT NULL,
    kullanici_email character varying(255) NOT NULL,
    marka character varying(120),
    model character varying(120),
    type character varying(20) NOT NULL,
    approved boolean NOT NULL,
    status character varying(50) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE SEQUENCE public.kiralama_islem_gecmisi_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.kiralama_islem_gecmisi_id_seq OWNED BY public.kiralama_islem_gecmisi.id;

CREATE SEQUENCE public.kiralamalar_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.kiralamalar_id_seq OWNED BY public.kiralamalar.id;

-- Store account identities, contact details, roles and administrator password hashes in kullanicilar.
CREATE TABLE public.kullanicilar (
    id integer NOT NULL,
    ad character varying(50) NOT NULL,
    soyad character varying(50) NOT NULL,
    telefon character varying(20),
    email character varying(100) NOT NULL,
    kayit_tarihi timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    rol character varying(20) DEFAULT 'user'::character varying,
    sifre character varying(255)
);

CREATE SEQUENCE public.kullanicilar_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.kullanicilar_id_seq OWNED BY public.kullanicilar.id;

-- Store coupon rules, discount limits and expiration dates in kupon_kampanyalari.
CREATE TABLE public.kupon_kampanyalari (
    id integer NOT NULL,
    baslik character varying(90) NOT NULL,
    slogan character varying(130) NOT NULL,
    kod character varying(32) NOT NULL,
    indirim_turu character varying(10) NOT NULL,
    indirim_degeri numeric NOT NULL,
    para_birimi character varying(10) DEFAULT 'TRY'::character varying NOT NULL,
    minimum_tutar numeric DEFAULT 0 NOT NULL,
    maksimum_indirim numeric,
    minimum_saat numeric DEFAULT 0 NOT NULL,
    sure_gun integer NOT NULL,
    ilk_kiralama boolean DEFAULT false NOT NULL,
    kullanim_limiti integer,
    arac_id integer,
    sehir character varying(120),
    ilce character varying(120),
    marka character varying(120),
    model character varying(120),
    yil character varying(12),
    aciklama text,
    aktif boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    bitis_tarihi timestamp with time zone,
    CONSTRAINT kupon_kampanyalari_indirim_turu_check CHECK (((indirim_turu)::text = ANY (ARRAY[('percent'::character varying)::text, ('fixed'::character varying)::text])))
);

CREATE SEQUENCE public.kupon_kampanyalari_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.kupon_kampanyalari_id_seq OWNED BY public.kupon_kampanyalari.id;

-- Store coupon redemptions so a used coupon can be checked against the account in kupon_kullanimlari.
CREATE TABLE public.kupon_kullanimlari (
    id integer NOT NULL,
    promo_id integer NOT NULL,
    kullanici_email character varying(255) NOT NULL,
    kiralama_id integer,
    indirim_tutari numeric DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.kupon_kullanimlari_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.kupon_kullanimlari_id_seq OWNED BY public.kupon_kullanimlari.id;

-- Store web push configuration shared by the server in notification_push_settings.
CREATE TABLE public.notification_push_settings (
    id integer NOT NULL,
    public_key text NOT NULL,
    private_key text NOT NULL,
    grant_secret text NOT NULL,
    CONSTRAINT notification_push_settings_id_check CHECK ((id = 1))
);

-- Store registered device tokens for notification delivery in push_tokens.
CREATE TABLE public.push_tokens (
    email text NOT NULL,
    token text NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    language text DEFAULT 'tr'::text NOT NULL
);

-- Store browser subscriptions for web notifications in web_push_subscriptions.
CREATE TABLE public.web_push_subscriptions (
    endpoint text NOT NULL,
    email text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    language text DEFAULT 'tr'::text NOT NULL
);

ALTER TABLE ONLY public.app_notifications ALTER COLUMN id SET DEFAULT nextval('public.app_notifications_id_seq'::regclass);

ALTER TABLE ONLY public.araclar ALTER COLUMN id SET DEFAULT nextval('public.araclar_id_seq'::regclass);

ALTER TABLE ONLY public.favoriler ALTER COLUMN id SET DEFAULT nextval('public.favoriler_id_seq'::regclass);

ALTER TABLE ONLY public.kampanyalar ALTER COLUMN id SET DEFAULT nextval('public.kampanyalar_id_seq'::regclass);

ALTER TABLE ONLY public.kiralama_islem_gecmisi ALTER COLUMN id SET DEFAULT nextval('public.kiralama_islem_gecmisi_id_seq'::regclass);

ALTER TABLE ONLY public.kiralamalar ALTER COLUMN id SET DEFAULT nextval('public.kiralamalar_id_seq'::regclass);

ALTER TABLE ONLY public.kullanicilar ALTER COLUMN id SET DEFAULT nextval('public.kullanicilar_id_seq'::regclass);

ALTER TABLE ONLY public.kupon_kampanyalari ALTER COLUMN id SET DEFAULT nextval('public.kupon_kampanyalari_id_seq'::regclass);

ALTER TABLE ONLY public.kupon_kullanimlari ALTER COLUMN id SET DEFAULT nextval('public.kupon_kullanimlari_id_seq'::regclass);

ALTER TABLE ONLY public.app_notification_dismissals
    ADD CONSTRAINT app_notification_dismissals_pkey PRIMARY KEY (email, source_key);

ALTER TABLE ONLY public.app_notifications
    ADD CONSTRAINT app_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.araclar
    ADD CONSTRAINT araclar_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.favoriler
    ADD CONSTRAINT favoriler_kullanici_email_arac_id_key UNIQUE (kullanici_email, arac_id);

ALTER TABLE ONLY public.favoriler
    ADD CONSTRAINT favoriler_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kampanyalar
    ADD CONSTRAINT kampanyalar_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kiralama_islem_gecmisi
    ADD CONSTRAINT kiralama_islem_gecmisi_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kiralamalar
    ADD CONSTRAINT kiralamalar_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kiralamalar
    ADD CONSTRAINT kiralamalar_rental_reference_key UNIQUE (rental_reference);

ALTER TABLE ONLY public.kullanicilar
    ADD CONSTRAINT kullanicilar_email_key UNIQUE (email);

ALTER TABLE ONLY public.kullanicilar
    ADD CONSTRAINT kullanicilar_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kupon_kampanyalari
    ADD CONSTRAINT kupon_kampanyalari_kod_key UNIQUE (kod);

ALTER TABLE ONLY public.kupon_kampanyalari
    ADD CONSTRAINT kupon_kampanyalari_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kupon_kullanimlari
    ADD CONSTRAINT kupon_kullanimlari_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kupon_kullanimlari
    ADD CONSTRAINT kupon_kullanimlari_promo_id_kullanici_email_key UNIQUE (promo_id, kullanici_email);

ALTER TABLE ONLY public.notification_push_settings
    ADD CONSTRAINT notification_push_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.push_tokens
    ADD CONSTRAINT push_tokens_pkey PRIMARY KEY (token);

ALTER TABLE ONLY public.web_push_subscriptions
    ADD CONSTRAINT web_push_subscriptions_pkey PRIMARY KEY (endpoint);

-- Prevent duplicate values for the indexed combination of fields.
CREATE UNIQUE INDEX app_notifications_email_source_key_uidx ON public.app_notifications USING btree (email, source_key) WHERE (source_key IS NOT NULL);

CREATE INDEX idx_favoriler_arac_id ON public.favoriler USING btree (arac_id);

CREATE INDEX idx_favoriler_email ON public.favoriler USING btree (kullanici_email);

CREATE INDEX idx_kampanyalar_arac_id ON public.kampanyalar USING btree (arac_id);

CREATE INDEX idx_kiralama_islem_gecmisi_created ON public.kiralama_islem_gecmisi USING btree (created_at DESC);

CREATE INDEX idx_kiralamalar_email ON public.kiralamalar USING btree (kullanici_email);

CREATE INDEX web_push_subscriptions_email_idx ON public.web_push_subscriptions USING btree (email);

-- Run the reference check inside PostgreSQL for each affected rental row.
CREATE TRIGGER jetrent_assign_rental_reference BEFORE INSERT OR UPDATE ON public.kiralamalar FOR EACH ROW EXECUTE FUNCTION public.jetrent_rental_reference();

-- Connect dependent rows to their owners. Cascading deletes also remove the related records.
ALTER TABLE ONLY public.favoriler
    ADD CONSTRAINT favoriler_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES public.araclar(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.kampanyalar
    ADD CONSTRAINT kampanyalar_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES public.araclar(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.kiralamalar
    ADD CONSTRAINT kiralamalar_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES public.araclar(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.kupon_kampanyalari
    ADD CONSTRAINT kupon_kampanyalari_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES public.araclar(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.kupon_kullanimlari
    ADD CONSTRAINT kupon_kullanimlari_promo_id_fkey FOREIGN KEY (promo_id) REFERENCES public.kupon_kampanyalari(id) ON DELETE CASCADE;
