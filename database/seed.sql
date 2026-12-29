-- Public vehicle catalog. Source catalog plate labels and city centres. No customer or transaction data.
SET standard_conforming_strings = on;
-- Stop before adding duplicate vehicles to a populated catalog.
DO $guard$ BEGIN IF EXISTS (SELECT FROM public.araclar) THEN RAISE EXCEPTION 'Expected an empty catalog'; END IF; END $guard$;
-- Load only catalog fields, source catalog plate labels, city centres and reviewed image paths.
INSERT INTO public.araclar (marka, model, yil, fiyat_tl, para_birimi, provizyon, yakit_turleri, vites_tipi, hourly_price, weekly_price, monthly_price, minute_price, km_saatlik, km_gunluk, km_haftalik, km_aylik, km_dakikalik, sehir, latitude, longitude, time_zone, plaka, foto1, foto2, foto3, foto4, foto5, foto6, foto7, foto8, foto9, foto10) VALUES
('Audi', 'RS7', NULL, '7800', 'TRY', '5000', '["benzin"]', 'otomatik', '890', '48710', '164570', '29', '50', '260', '1850', '3650', '1', 'Ankara', '39.92', '32.85', 'Europe/Istanbul', 'YN 879', '/uploads/vehicle-1-1.jpg', '/uploads/vehicle-1-2.jpg', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
('McLaren', 'GT/GTS', NULL, '80', 'GBP', '150', '["benzin"]', 'otomatik', '10', '400', '1500', '1', '50', '260', '1850', '3650', '1', 'İzmir', '38.42', '27.14', 'Europe/Istanbul', 'MC 001', '/uploads/vehicle-2-1.jpg', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
('Cupra', 'Leon', NULL, '4899', 'TRY', '3000', '["benzin"]', 'otomatik', '430', '33478', '114780', '17', '50', '260', '1850', '3650', '1', 'Antalya', '36.89', '30.7', 'Europe/Istanbul', '07 BTT 959', '/uploads/vehicle-3-1.jpg', '/uploads/vehicle-3-2.jpg', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
