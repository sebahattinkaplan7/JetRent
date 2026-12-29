require('dotenv').config({ path: require('path').join(__dirname, '.env'), quiet: true });
for (const key of ['PGHOST','PGDATABASE','PGPORT','PGUSER','PGPASSWORD','SMTP_USER','SMTP_PASS','OTP_SECRET']) {
    if (!process.env[key] || (key === 'OTP_SECRET' && process.env[key].length < 32)) throw Error('Missing configuration: ' + key);
}
const express = require('express');
const nodemailer = require('nodemailer');
const { verificationEmail } = require('./verification-email');
const { Pool } = require('pg');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const createNotificationPush = require('./notification-push');
const { sendStyledTile } = require('./map-tile-style');
const { VECTOR_STYLE, MAX_VECTOR_ZOOM, needsCorrectedRoadTile, sendVectorTile, findMapPlace } = require('./vector-map-tile');
const sharp = require('sharp'); // Convert uploaded images with Sharp.

const app = express();
// Install access checks before registering the routes that handle customer and manager data.
require('./security')(app, { query: (...args) => pool.query(...args) }, mailGonder, { replyFloorMs: 2500, verifyMail: () => transporter.verify() });

// Look up a map feature near the supplied coordinates and return the matching place.
app.get('/api/map-place', async (req, res) => {
    const { q, lat, lon } = req.query;
    const latitude = Number(lat);
    const longitude = Number(lon);
    if (typeof q !== 'string' || !q.trim() || q.length > 120 ||
        typeof lat !== 'string' || !lat.trim() || typeof lon !== 'string' || !lon.trim() ||
        !Number.isFinite(latitude) || Math.abs(latitude) >= 85.05112878 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
        return res.status(400).json({ error: 'Invalid place lookup' });
    }
    try {
        res.json(await findMapPlace(q, latitude, longitude));
    } catch {
        res.status(502).json({ error: 'Map places unavailable' });
    }
});

// Proxy only the map tiles the mobile map is currently displaying. The
// identifying User-Agent prevents anonymous native image requests to OSM.
// Validate zoom and tile coordinates before selecting a vector or raster image.
app.get(['/api/map-tiles/:z/:x/:y.png', '/api/map-tiles/:style/:z/:x/:y.png'], async (req, res) => {
    const z = Number(req.params.z), x = Number(req.params.x), y = Number(req.params.y);
    const vectorStyle = req.params.style === VECTOR_STYLE;
    const maxZoom = vectorStyle ? MAX_VECTOR_ZOOM : 19;
    if (!Number.isInteger(z) || z < 0 || z > maxZoom || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
        return res.status(400).send('Invalid map tile coordinates');
    }
    const correctedFallback = req.params.style === 'coastal-blue-v2' && needsCorrectedRoadTile(z, x, y);
    if (vectorStyle || correctedFallback) return sendVectorTile(req, res, z, x, y);
    if (req.params.style) return sendStyledTile(req, res, z, x, y);
    try {
        const upstream = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, {
            headers: { 'User-Agent': 'JetRentMapProxy/1.0', Accept: 'image/png' }
        });
        if (!upstream.ok) return res.status(upstream.status).send('Map tile unavailable');
        res.set('Content-Type', upstream.headers.get('content-type') || 'image/png');
        res.set('Cache-Control', upstream.headers.get('cache-control') || 'public, max-age=604800');
        const etag = upstream.headers.get('etag');
        if (etag) res.set('ETag', etag);
        res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
        console.error('Map tile request failed:');
        res.status(502).send('Map tile request failed');
    }
});

// Request the configured Carto tile without exposing the provider key to the browser.
app.get('/api/map-tiles-carto/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);

    if (
        !Number.isInteger(z) ||
        z < 0 ||
        z > 20 ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= 2 ** z ||
        y >= 2 ** z
    ) {
        return res.status(400).send('Invalid tile coordinates');
    }

    const apiKey = process.env.CARTO_API_KEY;

    if (!apiKey) {
        return res.status(500).send('CARTO API key missing');
    }

    try {
        const tileUrl =
            `https://basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png?key=${encodeURIComponent(apiKey)}`;

        const response = await fetch(tileUrl, {
            headers: {
                'User-Agent': 'JetRentMapProxy/1.0',
                'Accept': 'image/png'
            }
        });

        if (!response.ok) {
            console.error('CARTO error:', response.status);
            return res.status(response.status).send('CARTO tile unavailable');
        }

        const contentType = response.headers.get('content-type') || '';

        if (!contentType.startsWith('image/')) {
            return res.status(502).send('Invalid CARTO image');
        }

        res.set('Content-Type', contentType);
        res.set('Cache-Control', 'public, max-age=86400');

        res.send(Buffer.from(await response.arrayBuffer()));

    } catch (error) {
        console.error('CARTO tile error:');
        res.status(502).send('CARTO request failed');
    }
});

const uploadDir = path.join(__dirname, '../storage', 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

// Keep each upload in memory so Sharp can validate and convert it before saving.
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { files: 10, fileSize: 8 * 1024 * 1024, fields: 50, fieldSize: 16384, parts: 61 }
});

const pool = new Pool({
    user: process.env.PGUSER,
    host: process.env.PGHOST,
    database: process.env.PGDATABASE,
    password: process.env.PGPASSWORD,
    port: Number(process.env.PGPORT),
    ssl: process.env.PG_TLS === 'true' ? { rejectUnauthorized: true } : undefined,
});

const notificationPush = createNotificationPush(pool);

let notificationSchemaPromise;
// Prepare the notification tables when local startup is allowed to manage them.
async function ensureNotificationSchema() {
    if (process.env.NODE_ENV === 'production' || process.env.SESSION_STORE === 'postgres') return;
    if (!notificationSchemaPromise) {
        // Share the setup promise so concurrent requests wait for the same notification tables.
        notificationSchemaPromise = (async () => {
            // Create storage for inbox messages and their delivery details if the local installation is missing it.
            await pool.query(`CREATE TABLE IF NOT EXISTS app_notifications (
                id SERIAL PRIMARY KEY, email TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
                route TEXT NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW(), read_at TIMESTAMP,
                source_key TEXT, title_en TEXT, body_en TEXT, deleted_at TIMESTAMP
            )`);
            await pool.query('ALTER TABLE app_notifications ADD COLUMN IF NOT EXISTS source_key TEXT');
            await pool.query('ALTER TABLE app_notifications ADD COLUMN IF NOT EXISTS title_en TEXT');
            await pool.query('ALTER TABLE app_notifications ADD COLUMN IF NOT EXISTS body_en TEXT');
            await pool.query('ALTER TABLE app_notifications ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP');
            await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS app_notifications_email_source_key_uidx ON app_notifications(email, source_key) WHERE source_key IS NOT NULL');
            // Create storage for the messages each customer has chosen to hide if the local installation is missing it.
            await pool.query(`CREATE TABLE IF NOT EXISTS app_notification_dismissals (
                email TEXT NOT NULL, source_key TEXT NOT NULL, deleted_at TIMESTAMP NOT NULL DEFAULT NOW(),
                PRIMARY KEY (email, source_key)
            )`);
        })().catch(error => { notificationSchemaPromise = null; throw error; });
    }
    return notificationSchemaPromise;
}

// Prepare the notification title, body and destination for delivery.
function pushMessage(title, body, route, options = {}) {
    const kind = route.startsWith('/kampanyalar') ? 'campaign' : /^\/(?:kiralama|araclar)\b/.test(route) ? 'vehicle' : 'general';
    return { title, body, route, kind, titleEn: options.titleEn, bodyEn: options.bodyEn, tag: options.sourceKey };
}

// Send the notification to the selected device tokens.
async function sendPushToTokens(recipients, message) {
    const messages = recipients.map(({ token, language }) => ({
        to: token, sound: 'default', channelId: 'default', priority: 'high', ttl: 86400,
        title: language === 'en' ? message.titleEn || message.title : message.title,
        body: language === 'en' ? message.bodyEn || message.body : message.body,
        data: { route: message.route, kind: message.kind },
    }));
    for (let index = 0; index < messages.length; index += 100) {
        try {
            const batch = messages.slice(index, index + 100);
            const res = await fetch('https://exp.host/--/api/v2/push/send', {
                method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(batch), signal: AbortSignal.timeout(10000),
            });
            if (!res.ok) throw Error('HTTP ' + res.status);
            const { data } = await res.json();
            if (!Array.isArray(data)) throw new Error('Invalid Expo push response');
            for (const ticket of data) {
                if (ticket?.status === 'error') console.warn('Expo rejected notification:', ticket.details?.error || 'Unknown error');
            }
            const retired = data.flatMap((ticket, i) => ticket?.details?.error === 'DeviceNotRegistered' && batch[i] ? [batch[i].to] : []);
            // Drop expired device registrations after the delivery service reports them.
            if (retired.length) await pool.query('DELETE FROM push_tokens WHERE token = ANY($1::text[])', [retired]);
        } catch (error) { console.error('Expo push send failed:'); }
    }
}

// Look up registered devices before attempting delivery.
async function sendDeviceNotifications(email, message) {
    try {
        const result = await pool.query(email ? 'SELECT token, language FROM push_tokens WHERE email = $1' : 'SELECT token, language FROM push_tokens', email ? [email] : []);
        await sendPushToTokens(result.rows, message);
    } catch (error) { console.error('Mobile push failed:'); }
}

// Share a fleet or campaign announcement with the intended audience.
async function notifyAllUsers(title, body, route = '/homepage', options = {}) {
    await ensureNotificationSchema();
    // Store inbox messages and their delivery details using parameters for the supplied values.
    await pool.query(`INSERT INTO app_notifications (email, title, body, route, title_en, body_en)
        SELECT emails.email, $1, $2, $3, $4, $5 FROM (
            SELECT lower(email) AS email FROM kullanicilar WHERE email IS NOT NULL
            UNION SELECT lower(email) AS email FROM push_tokens WHERE email IS NOT NULL
        ) emails WHERE emails.email <> ''`, [title, body, route, options.titleEn || null, options.bodyEn || null]);
    void sendDeviceNotifications(null, pushMessage(title, body, route, options));
}

// Start device delivery for the notification that was just saved.
async function notifyUser(email, title, body, route = '/homepage', options = {}) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) return;
    await ensureNotificationSchema();
    // Save one notification for its recipient before attempting delivery.
    const stored = await pool.query(`INSERT INTO app_notifications (email, title, body, route, source_key, title_en, body_en)
        SELECT $1, $2, $3, $4, $5, $6, $7
        WHERE $5::text IS NULL OR NOT EXISTS (SELECT 1 FROM app_notification_dismissals WHERE email = $1 AND source_key = $5)
        ON CONFLICT (email, source_key) WHERE source_key IS NOT NULL DO NOTHING RETURNING id`,
        [normalizedEmail, title, body, route, options.sourceKey || null, options.titleEn || null, options.bodyEn || null]);
    if (stored.rowCount) void sendDeviceNotifications(normalizedEmail, pushMessage(title, body, route, options));
}

const handover = require('./handover');
const delayCancellation = require('./delay-cancellation');

// Warn the next customer when the previous handover is delayed.
async function notifyFollowingDriver(rentalId) {
    const { rows } = await pool.query(handover.resolved, [rentalId]);
    for (const next of rows) {
        await notifyUser(next.email, 'Aracın önceki iadesi onaylandı', 'Kiralamalarım bölümünden alış durumunuzu kontrol edin. Rezervasyon saatiniz değişmedi.', rentalRoute(next.id), {
            sourceKey: 'handover-resolved-' + rentalId + '-' + next.id,
            titleEn: 'Previous return confirmed', bodyEn: 'Check My rentals for pickup status. Your booking time has not changed.',
        });
    }
}

// Send each handover message to the customer it concerns.
async function sendHandoverAlerts(rentalId = null) {
    const { rows } = await pool.query(handover.risks, [rentalId]);
    for (const row of rows) {
        for (const alert of handover.alerts(row)) {
            await notifyUser(alert.email, alert.title, row.vehicle + ' · ' + alert.body, rentalRoute(alert.id), {
                sourceKey: alert.key, titleEn: alert.titleEn, bodyEn: row.vehicle + ' · ' + alert.bodyEn,
            });
        }
    }
}

// Record a late return report and warn the customer waiting for this vehicle.
app.post('/api/kiralamalar/:id/gecikme-bildir', async (req, res) => {
    const { id } = req.params;
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) return res.sendStatus(400);
    try {
        await ensureNotificationSchema();
        // Record the delay against the caller's rental before warning the next driver.
        const saved = await pool.query(handover.report, [id, req.auth.email.toLowerCase(), rentalRoute(id)]);
        if (!saved.rowCount) return res.status(409).json({ hata: 'Bildirim zaten alındı veya kiralama aktif değil.' });
        res.sendStatus(204);
        void sendHandoverAlerts(id).catch(() => console.warn('Handover alert will be retried'));
    } catch {
        res.status(500).json({ hata: 'Gecikme bildirimi kaydedilemedi.' });
    }
});

// Link a notification to the correct rental using its encoded ID.
const rentalRoute = id => '/kiralama?focusRentalId=' + encodeURIComponent(String(id));
const nativeTokenPattern = /^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,250}\]$/;
// Associate the device token with the signed-in customer for future notifications.
app.post('/api/push-token', async (req, res) => {
    try {
        const email = await notificationPush.authorizedEmail(req);
        if (!email) return res.status(401).json({ hata: 'Bildirim ayarı için tekrar giriş yapın.' });
        const token = String(req.body?.token || '');
        if (!nativeTokenPattern.test(token)) return res.status(400).json({ hata: 'Geçerli Expo token gerekli.' });
        // Store registered device tokens for notification delivery using parameters for the supplied values.
        await pool.query(`INSERT INTO push_tokens(email, token, language) VALUES($1, $2, $3)
            ON CONFLICT(token) DO UPDATE SET email = EXCLUDED.email, language = EXCLUDED.language, updated_at = NOW()`,
            [email, token, req.body.language === 'en' ? 'en' : 'tr']);
        res.json({ ok: true });
    } catch { res.status(500).json({ hata: 'Push token kaydedilemedi.' }); }
});

// Remove the device registration when the customer stops using push notifications.
app.delete('/api/push-token', async (req, res) => {
    try {
        const email = await notificationPush.authorizedEmail(req);
        if (!email) return res.status(401).json({ hata: 'Bildirim ayarı için tekrar giriş yapın.' });
        await pool.query('DELETE FROM push_tokens WHERE email = $1 AND token = $2', [email, String(req.body?.token || '')]);
        res.json({ ok: true });
    } catch { res.status(500).json({ hata: 'Push token kaldırılamadı.' }); }
});

// Process the notification request for the authenticated account.
app.post('/api/bildirimler', async (req, res) => {
    const { email } = req.auth;
    const sourceKey = String(req.body.sourceKey || '').trim().slice(0, 240);
    if (sourceKey.startsWith(handover.delayKey)) return res.sendStatus(400);
    const title = String(req.body.title || 'Bildirim').trim().slice(0, 500);
    const body = String(req.body.body || '').trim().slice(0, 2000);
    const titleEn = String(req.body.titleEn || '').trim().slice(0, 500);
    const bodyEn = String(req.body.bodyEn || '').trim().slice(0, 2000);
    const route = String(req.body.route || '').trim().slice(0, 1000);
    if (route && !/^\/[a-zA-Z0-9_-]+(?:\?[^\s<>]*)?$/.test(route)) return res.sendStatus(400);
    if (!email || !sourceKey || !title) return res.status(400).json({ hata: 'Kullanıcı, bildirim anahtarı ve başlık gerekli.' });
    try {
        await ensureNotificationSchema();
        // Respect a previous dismissal when the same event arrives again.
        const dismissed = await pool.query('SELECT 1 FROM app_notification_dismissals WHERE email = $1 AND source_key = $2', [email, sourceKey]);
        if (dismissed.rowCount) return res.json({ ok: true, deleted: true });
        const prior = await pool.query(`SELECT id, deleted_at FROM app_notifications WHERE email = $1 AND title = $2 AND route = $3 AND source_key IS NULL ORDER BY created_at DESC LIMIT 1`, [email, title, route]);
        if (prior.rowCount && prior.rows[0].deleted_at) {
            await pool.query('INSERT INTO app_notification_dismissals(email, source_key) VALUES($1, $2) ON CONFLICT(email, source_key) DO NOTHING', [email, sourceKey]);
            return res.json({ ok: true, deleted: true });
        }
        if (prior.rowCount) {
            const attached = await pool.query(`UPDATE app_notifications SET source_key = $2, title_en = NULLIF($3, ''), body_en = NULLIF($4, ''), read_at = CASE WHEN $5 THEN COALESCE(read_at, NOW()) ELSE read_at END WHERE id = $1 AND email = $6 AND NOT EXISTS (SELECT 1 FROM app_notification_dismissals WHERE email = $6 AND source_key = $2) RETURNING id`, [prior.rows[0].id, sourceKey, titleEn, bodyEn, Boolean(req.body.read), email]);
            if (attached.rowCount) return res.json({ ok: true, id: attached.rows[0].id, sourceKey });
            return res.json({ ok: true, deleted: true });
        }
        // Store inbox messages and their delivery details using parameters for the supplied values.
        const result = await pool.query(`INSERT INTO app_notifications (email, title, body, route, source_key, title_en, body_en, read_at)
            SELECT $1, $2, $3, $4, $5, NULLIF($6, ''), NULLIF($7, ''), CASE WHEN $8 THEN NOW() ELSE NULL END
            WHERE NOT EXISTS (SELECT 1 FROM app_notification_dismissals WHERE email = $1 AND source_key = $5)
            ON CONFLICT (email, source_key) WHERE source_key IS NOT NULL DO UPDATE SET source_key = EXCLUDED.source_key
            RETURNING id, source_key`, [email, title, body, route, sourceKey, titleEn, bodyEn, Boolean(req.body.read)]);
        if (!result.rowCount) return res.json({ ok: true, deleted: true });
        res.json({ ok: true, id: result.rows[0].id, sourceKey: result.rows[0].source_key });
    } catch (error) { console.error('Notification sync failed:'); res.status(500).json({ hata: 'Bildirim eşitlenemedi.' }); }
});

// Load the customer's inbox and respect dismissed messages.
app.get('/api/bildirimler', async (req, res) => {
    const { email } = req.auth;
    if (!email) return res.status(400).json({ hata: 'Kullanıcı e-postası gerekli.' });
    try {
        await ensureNotificationSchema();
        if (req.query.sync === '1') {
            const [notifications, deleted] = await Promise.all([
                pool.query('SELECT id, title, body, route, title_en, body_en, source_key, created_at, read_at FROM app_notifications WHERE email = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100', [email]),
                pool.query('SELECT source_key FROM app_notification_dismissals WHERE email = $1', [email]),
            ]);
            return res.json({ notifications: notifications.rows, deletedSourceKeys: deleted.rows.map(row => row.source_key) });
        }
        const unreadOnly = req.query.unread === '1';
        if (req.query.markRead === '1') await pool.query('UPDATE app_notifications SET read_at = NOW() WHERE email = $1 AND read_at IS NULL AND deleted_at IS NULL', [email]);
        const result = await pool.query(`SELECT id, title, body, route, title_en, body_en, source_key, created_at, read_at FROM app_notifications WHERE email = $1 AND deleted_at IS NULL ${unreadOnly ? 'AND read_at IS NULL' : ''} ORDER BY created_at DESC LIMIT 100`, [email]);
        res.json(result.rows);
    } catch (error) { res.status(500).json({ hata: 'Bildirimler alınamadı.' }); }
});

// Dismiss a notification by its source so the same event stays hidden.
app.delete('/api/bildirimler/source/:sourceKey', async (req, res) => {
    const { email } = req.auth;
    const sourceKey = String(req.params.sourceKey || '').trim().slice(0, 240);
    if (!email || !sourceKey) return res.status(400).json({ hata: 'Kullanıcı ve bildirim anahtarı gerekli.' });
    try {
        await ensureNotificationSchema();
        await pool.query('INSERT INTO app_notification_dismissals(email, source_key) VALUES($1, $2) ON CONFLICT(email, source_key) DO NOTHING', [email, sourceKey]);
        await pool.query('UPDATE app_notifications SET deleted_at = NOW() WHERE email = $1 AND source_key = $2 AND deleted_at IS NULL', [email, sourceKey]);
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ hata: 'Bildirim silinemedi.' }); }
});

// Remove the selected notification for its owner.
app.delete('/api/bildirimler/:id', async (req, res) => {
    const { email } = req.auth;
    if (!email) return res.status(400).json({ hata: 'Kullanıcı e-postası gerekli.' });
    try {
        await ensureNotificationSchema();
        const existing = await pool.query('SELECT source_key FROM app_notifications WHERE id = $1 AND email = $2 AND deleted_at IS NULL', [req.params.id, email]);
        const sourceKey = existing.rows[0]?.source_key;
        if (sourceKey) await pool.query('INSERT INTO app_notification_dismissals(email, source_key) VALUES($1, $2) ON CONFLICT(email, source_key) DO NOTHING', [email, sourceKey]);
        await pool.query('UPDATE app_notifications SET deleted_at = NOW() WHERE id = $1 AND email = $2 AND deleted_at IS NULL', [req.params.id, email]);
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ hata: 'Bildirim silinemedi.' }); }
});

pool.on('error', () => console.error('PostgreSQL connection error'));
pool.connect((err, client, release) => {
    if (err) return console.error('Veritabanına bağlanılamadı.');
    console.log('✅ Veritabanı bağlantısı başarılı!');
    release();
});

// Configure the mail transport used for verification messages.
const transporter = nodemailer.createTransport({
    service: 'gmail',
    requireTLS: true,
    disableFileAccess: true,
    disableUrlAccess: true,
    pool: true,
    maxConnections: 5,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});

// Send a verification email and check that the recipient was accepted.
async function mailGonder(email, kod, ad, language, minutes, purpose) {
    const delivery = await transporter.sendMail({
        from: { name: 'JetRent', address: process.env.SMTP_USER },
        to: email,
        ...verificationEmail({ name: ad, code: kod, language, minutes, purpose }),
    });
    if (!delivery?.accepted?.some(address => address.toLowerCase() === email) || delivery.rejected?.length) {
        throw Object.assign(new Error('SMTP recipient rejected'), {code:'EENVELOPE'});
    }
}

// Refuse permanent deletion if the vehicle has a rental history.
app.delete('/api/arac-sil/:id', async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Lock the vehicle and remember its photo paths before deleting the row.
        const car = await client.query('SELECT id, foto1, foto2, foto3, foto4, foto5, foto6, foto7, foto8, foto9, foto10 FROM araclar WHERE id = $1 FOR UPDATE', [req.params.id]);
        if (!car.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ hata: 'Araç bulunamadı.' });
        }

        // Keep the vehicle if any rental still refers to it, even a completed one.
        const history = await client.query('SELECT 1 FROM kiralamalar WHERE arac_id = $1 LIMIT 1', [req.params.id]);
        if (history.rowCount) {
            await client.query('ROLLBACK');
            return res.status(409).json({ hata: 'Kiralama geçmişi bulunan araç silinemez.' });
        }
        await client.query('DELETE FROM araclar WHERE id = $1', [req.params.id]);
        // Commit the database change before checking whether any photo can be removed.
        await client.query('COMMIT');
        try {
            await require('./vehicle-photos').removeUnusedPhotos(client, uploadDir, car.rows[0]);
        } catch {
            console.warn('Vehicle deleted. Check unused photos manually.');
        }
        res.json({ mesaj: 'Araç silindi.' });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => { });
        console.error('Araç silme hatası:');
        res.status(500).json({ hata: 'Araç silinemedi.' });
    } finally {
        client.release();
    }
});
// Determine the rental time zone from the vehicle location.
function vehicleTimeZoneFor(vehicle = {}) {
    // Strip accents and case differences before comparing place names.
    const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLowerCase();
    const text = normalize([vehicle.sehir, vehicle.ilce, vehicle.acik_adres, vehicle.country, vehicle.ulke].filter(Boolean).join(' '));
    const lat = Number(vehicle.latitude), lon = Number(vehicle.longitude);
    if (/kktc|trnc|cyprus|kibris|girne|lefko|nicosia|kyrenia|magusa|famagusta|guzelyurt|iskele/.test(text) || (lat >= 34.4 && lat <= 35.8 && lon >= 32 && lon <= 34.8)) return 'Asia/Nicosia';
    if (/turkey|turkiye|antalya|istanbul|ankara|izmir|nigde/.test(text) || (lat >= 35.7 && lat <= 42.2 && lon >= 25.5 && lon <= 45)) return 'Europe/Istanbul';
    if (/united kingdom|england|london|manchester|scotland|wales/.test(text)) return 'Europe/London';
    if (/greece|athens/.test(text)) return 'Europe/Athens';
    if (/germany|berlin|munich/.test(text)) return 'Europe/Berlin';
    if (/france|paris/.test(text)) return 'Europe/Paris';
    if (/united arab emirates|uae|dubai|abu dhabi/.test(text)) return 'Asia/Dubai';
    if (/saudi arabia|riyadh|jeddah/.test(text)) return 'Asia/Riyadh';
    if (/azerbaijan|baku/.test(text)) return 'Asia/Baku';
    if (/georgia|tbilisi/.test(text)) return 'Asia/Tbilisi';
    if (/japan|tokyo|osaka/.test(text)) return 'Asia/Tokyo';
    if (/india|mumbai|delhi|kolkata/.test(text)) return 'Asia/Kolkata';
    if (/singapore/.test(text)) return 'Asia/Singapore';
    if (/australia|sydney|melbourne/.test(text)) return 'Australia/Sydney';
    return null;
}
// Validate vehicle fields and accept up to ten images in the same upload.
app.post('/api/arac-ekle', upload.array('fotograflar', 10), async (req, res) => {
    const { sehir, ilce, acik_adres, latitude, longitude, marka, model, yil, fiyat, birim, aciklama, provizyon, yakit_turleri, vites_tipi, yuklenme_tarihi, plaka, minute_price, km_dakikalik, hourly_price, weekly_price, monthly_price, km_saatlik, km_gunluk, km_haftalik, km_aylik, time_zone } = req.body;
    if (![marka,model,sehir].every(v => typeof v === 'string' && v.trim() && v.length <= 120 && !/[<>]/.test(v))
        || ![fiyat,provizyon,minute_price,hourly_price,weekly_price,monthly_price].every(v => v == null || (Number.isFinite(Number(v)) && Number(v) >= 0))
        || !(Number(fiyat)>0)) return res.status(400).json({hata:'Araç veya fiyat bilgileri geçersiz.'});
    let resolvedTimeZone = null;
    if (time_zone) { try { new Intl.DateTimeFormat('en', { timeZone: String(time_zone) }); resolvedTimeZone = String(time_zone); } catch { return res.status(400).json({ hata: 'Geçerli bir araç saat dilimi seçin.' }); } } else { resolvedTimeZone = vehicleTimeZoneFor({ sehir, ilce, acik_adres, latitude, longitude }); if (!resolvedTimeZone) return res.status(400).json({ hata: 'Bu konumun saat dilimi otomatik bulunamadı. Admin ekranından saat dilimi seçin.' }); }
    let fotoYollari = [];

    try {
        if (req.files && req.files.length > 0) {
            for (const {buffer} of req.files) {
                const header = buffer.subarray(0,12);
                if (!(header[0]===255 && header[1]===216 && header[2]===255)
                    && !header.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
                    && !(header.toString('ascii',0,4)==='RIFF' && header.toString('ascii',8,12)==='WEBP')
                    && header.toString('ascii',4,8)!=='ftyp') return res.sendStatus(415);
            }
            for (let file of req.files) {
                const uniqueSuffix = require('crypto').randomUUID();
                const image = sharp(file.buffer, { limitInputPixels: 40000000 });
                const metadata = await image.metadata();
                if (!['jpeg','png','webp','heif','avif'].includes(metadata.format)) return res.sendStatus(415);
                const yeniDosyaAdi = uniqueSuffix + '.jpg';
                const hedefYol = path.join(uploadDir, yeniDosyaAdi);

                // Rotate each photo according to its metadata and write a JPEG at the configured quality.
                await image
                    .rotate()
                    .jpeg({ quality: 85 })
                    .toFile(hedefYol);

                fotoYollari.push('/uploads/' + yeniDosyaAdi);
            }
        }

        let foto1 = fotoYollari[0] || null;
        let foto2 = fotoYollari[1] || null;
        let foto3 = fotoYollari[2] || null;
        let foto4 = fotoYollari[3] || null;
        let foto5 = fotoYollari[4] || null;
        let foto6 = fotoYollari[5] || null;
        let foto7 = fotoYollari[6] || null;
        let foto8 = fotoYollari[7] || null;
        let foto9 = fotoYollari[8] || null;
        let foto10 = fotoYollari[9] || null;

        // Store the validated specifications and generated photo paths together in the vehicle row.
        const query = `INSERT INTO araclar (sehir, ilce, acik_adres, latitude, longitude, marka, model, yil, fiyat_tl, para_birimi, minute_price, km_dakikalik, hourly_price, weekly_price, monthly_price, km_saatlik, km_gunluk, km_haftalik, km_aylik, aciklama, provizyon, yakit_turleri, yuklenme_tarihi, foto1, foto2, foto3, foto4, foto5, foto6, foto7, foto8, foto9, foto10, plaka, vites_tipi, time_zone)
                       VALUES ($1, $2, $3, $4, $5, $6, $7, NULLIF($8, '')::integer, $9, $10, NULLIF($11, '')::numeric, NULLIF($12, '')::integer, NULLIF($13, '')::numeric, NULLIF($14, '')::numeric, NULLIF($15, '')::numeric, NULLIF($16, '')::integer, NULLIF($17, '')::integer, NULLIF($18, '')::integer, NULLIF($19, '')::integer, $20, NULLIF($21, '')::numeric, COALESCE(NULLIF($22, '')::jsonb, '[]'::jsonb), COALESCE($23::date, CURRENT_DATE), $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36)`;
        const insertedCar = await pool.query(`${query} RETURNING id`, [sehir, ilce || null, acik_adres || null, latitude || null, longitude || null, marka, model, yil, fiyat, birim, minute_price || '', km_dakikalik || '', hourly_price || '', weekly_price || '', monthly_price || '', km_saatlik || '', km_gunluk || '', km_haftalik || '', km_aylik || '', aciklama || null, provizyon || '', yakit_turleri || '[]', yuklenme_tarihi || null, foto1, foto2, foto3, foto4, foto5, foto6, foto7, foto8, foto9, foto10, String(plaka || '').trim().toLocaleUpperCase('tr-TR') || null, vites_tipi || null, resolvedTimeZone]);
        notifyAllUsers('Yeni araç eklendi', `${marka} ${model} aracı yeni eklendi.`, `/araclar?carId=${insertedCar.rows[0].id}`, {
            titleEn: 'New vehicle added', bodyEn: marka + ' ' + model + ' was added.'
        }).catch(error => console.error('New vehicle notification failed:'));
        res.status(200).send({ mesaj: 'Arac eklendi.', id: insertedCar.rows[0].id, minute_price: minute_price || null, km_dakikalik: km_dakikalik || null });
    } catch (err) {
        console.error("❌ Araç ekleme ve dönüştürme hatası:");
        res.status(500).send({ hata: 'Sunucu hatası veya geçersiz görsel formatı' });
    }
});

// List vehicles with their active campaign prices when a discount applies.
app.get('/api/araclar', async (req, res) => {
    try {

        // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
        const result = await pool.query(`
            SELECT a.id, a.sehir, a.time_zone, a.acik_adres, a.latitude, a.longitude, a.marka, a.model, a.plaka, a.yil, a.provizyon, a.minute_price, a.km_dakikalik, a.yakit_turleri, a.vites_tipi, a.hourly_price, a.weekly_price, a.monthly_price, a.km_saatlik, a.km_gunluk, a.km_haftalik, a.km_aylik, a.para_birimi, a.foto1, a.foto2, a.foto3, a.foto4, a.foto5, a.foto6, a.foto7, a.foto8, a.foto9, a.foto10,
                    a.ilce, a.aciklama, a.yuklenme_tarihi, a.created_at, COALESCE(a.kiralama_sayisi, 0) AS kiralama_sayisi,
                    EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_rented,
                    EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_reserved,
                    a.fiyat_tl AS normal_fiyat, COALESCE(k.indirimli_fiyat, a.fiyat_tl) AS fiyat_tl
            FROM araclar a
            LEFT JOIN LATERAL (SELECT indirimli_fiyat FROM kampanyalar WHERE arac_id=a.id AND created_at + sure_gun * INTERVAL '1 day' > NOW() ORDER BY id DESC LIMIT 1) k ON TRUE
            WHERE NOT EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested'))
            ORDER BY a.id DESC
        `);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("❌ Araçları getirme hatası:");
        res.status(500).send({ hata: 'Veriler alınamadı' });
    }
});

// Public fleet projection for the guest map and its vehicle cards.
app.get('/api/harita-araclar', async (_req, res) => {
    try {
        // Read vehicle specifications, location, rates, mileage limits and photo paths using the conditions for this request.
        const { rows } = await pool.query(`
            SELECT a.id, a.latitude, a.longitude, a.marka, a.model, a.sehir, a.ilce, a.time_zone,
                   a.foto1, a.hourly_price, a.minute_price, a.para_birimi, a.provizyon,
                   COALESCE(k.indirimli_fiyat, a.fiyat_tl) AS fiyat_tl
            FROM araclar a
            LEFT JOIN LATERAL (
                SELECT indirimli_fiyat FROM kampanyalar
                WHERE arac_id = a.id AND created_at + (sure_gun * INTERVAL '1 day') > NOW()
                ORDER BY created_at DESC LIMIT 1
            ) k ON TRUE
            WHERE a.latitude IS NOT NULL AND a.longitude IS NOT NULL
            ORDER BY a.id DESC
        `);
        res.json(rows);
    } catch (error) {
        console.error('Public map inventory failed:');
        res.status(500).json({ error: 'Map inventory unavailable.' });
    }
});

// Homepage ranking includes available vehicles only.
app.get('/api/populer-araclar', async (_req, res) => {
    try {
        // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
        const result = await pool.query(`
            SELECT a.id, a.sehir, a.time_zone, a.acik_adres, a.latitude, a.longitude, a.marka, a.model, a.plaka, a.yil, a.provizyon, a.minute_price, a.km_dakikalik, a.yakit_turleri, a.vites_tipi, a.hourly_price, a.weekly_price, a.monthly_price, a.km_saatlik, a.km_gunluk, a.km_haftalik, a.km_aylik, a.para_birimi, a.foto1, a.foto2, a.foto3, a.foto4, a.foto5, a.foto6, a.foto7, a.foto8, a.foto9, a.foto10,
                   a.ilce, a.aciklama, a.yuklenme_tarihi, a.created_at,
                   COALESCE(a.kiralama_sayisi, 0) AS kiralama_sayisi,
                   EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_rented,
                   EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_reserved,
                   a.fiyat_tl AS normal_fiyat, COALESCE(k.indirimli_fiyat, a.fiyat_tl) AS fiyat_tl
            FROM araclar a
            LEFT JOIN LATERAL (SELECT indirimli_fiyat FROM kampanyalar WHERE arac_id=a.id AND created_at + sure_gun * INTERVAL '1 day' > NOW() ORDER BY id DESC LIMIT 1) k ON TRUE
            WHERE NOT EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested'))
            ORDER BY COALESCE(a.kiralama_sayisi, 0) DESC, a.id DESC
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('Popüler araç listesi alınamadı:');
        res.status(500).json({ hata: 'Popüler araçlar alınamadı.' });
    }
});

// Include rented vehicles in the inventory so managers can still review them.
app.get(['/api/admin/araclar','/api/katalog'], async (req, res) => {
    try {
        // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
        const result = await pool.query(`
            SELECT a.id, a.sehir, a.time_zone, a.acik_adres, a.latitude, a.longitude, a.marka, a.model, a.plaka, a.yil, a.provizyon, a.minute_price, a.km_dakikalik, a.yakit_turleri, a.vites_tipi, a.hourly_price, a.weekly_price, a.monthly_price, a.km_saatlik, a.km_gunluk, a.km_haftalik, a.km_aylik, a.para_birimi, a.foto1, a.foto2, a.foto3, a.foto4, a.foto5, a.foto6, a.foto7, a.foto8, a.foto9, a.foto10,
                   a.ilce, a.aciklama, a.yuklenme_tarihi, a.created_at, COALESCE(a.kiralama_sayisi, 0) AS kiralama_sayisi,
                   EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active', 'return_requested')) AS is_rented,
                   a.fiyat_tl AS normal_fiyat, COALESCE(k.indirimli_fiyat, a.fiyat_tl) AS fiyat_tl
            FROM araclar a
            LEFT JOIN LATERAL (SELECT indirimli_fiyat FROM kampanyalar WHERE arac_id=a.id AND created_at + sure_gun * INTERVAL '1 day' > NOW() ORDER BY id DESC LIMIT 1) k ON TRUE
            ORDER BY a.id DESC
        `);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error('Admin ara? listesi al?namad?:');
        res.status(500).json({ hata: 'Ara?lar al?namad?.' });
    }
});

// Validate and manage coupons and price reductions.

const {quote,interval,currencyOf,cents} = require('./pricing');
// Make the submitted coupon code comparable with the stored code.
const normalizeCoupon = (value) => String(value || '').trim().toUpperCase().replace(/\s+/g, '');
// Check the campaign rules and calculate the allowed reduction.
async function calculateCoupon(client, { code, email, carId, amount, minutes, currency }) {
    const emailNorm = String(email || '').trim().toLowerCase(); const found = await client.query("SELECT * FROM kupon_kampanyalari WHERE kod=$1 AND aktif=TRUE AND COALESCE(bitis_tarihi, created_at + (sure_gun * INTERVAL '1 day')) > NOW()", [normalizeCoupon(code)]); if (!found.rowCount) throw Error('Kupon kodu geçersiz veya süresi dolmuş.'); const p = found.rows[0], price = Number(amount || 0), mins = Number(minutes || 0), curr = String(currency || 'TRY').toUpperCase().replace(/^TL$/, 'TRY'), pc = String(p.para_birimi || 'TRY').toUpperCase().replace(/^TL$/, 'TRY');
    if (p.arac_id && Number(p.arac_id) !== Number(carId)) throw Error('Bu kupon seçilen araçta geçerli değil.'); if (mins < Number(p.minimum_saat || 0) * 60) throw Error('Kiralama süresi bu kupon için yeterli değil.'); if ((p.indirim_turu === 'fixed' || Number(p.minimum_tutar) > 0) && curr !== pc) throw Error('Kupon bu para biriminde geçerli değil.'); if (price < Number(p.minimum_tutar || 0)) throw Error('Kiralama tutarı kuponun alt limitini karşılamıyor.');
    // Check the vehicle against any location, make, model or year restrictions on this coupon.
    if (p.sehir || p.ilce || p.marka || p.model || p.yil) { const cr = await client.query('SELECT sehir,ilce,marka,model,yil FROM araclar WHERE id=$1', [carId]); if (!cr.rowCount) throw Error('Araç bulunamadı.'); for (const f of ['sehir', 'ilce', 'marka', 'model', 'yil']) if (p[f] && String(p[f]).toLocaleLowerCase('tr-TR') !== String(cr.rows[0][f] || '').toLocaleLowerCase('tr-TR')) throw Error('Kupon seçilen araç için geçerli değil.'); }
    // Count prior redemptions before accepting another use by this customer.
    const uses = await client.query('SELECT COUNT(*)::int AS n FROM kupon_kullanimlari WHERE promo_id=$1', [p.id]); if (p.kullanim_limiti && Number(uses.rows[0].n) >= Number(p.kullanim_limiti)) throw Error('Kupon kullanım sınırına ulaştı.'); if ((await client.query('SELECT 1 FROM kupon_kullanimlari WHERE promo_id=$1 AND kullanici_email=$2', [p.id, emailNorm])).rowCount) throw Error('Bu kupon hesabınızda daha önce kullanılmış.');
    if (p.ilk_kiralama && (await client.query("SELECT 1 FROM kiralamalar WHERE lower(kullanici_email)=$1 AND COALESCE(payment_status,'') IN ('demo_paid','paid') AND COALESCE(status,'') NOT IN ('cancelled','failed') LIMIT 1", [emailNorm])).rowCount) throw Error('Bu kampanya yalnızca ilk kiralamada kullanılabilir.'); let discount = p.indirim_turu === 'percent' ? price * Number(p.indirim_degeri) / 100 : Number(p.indirim_degeri); if (p.maksimum_indirim != null) discount = Math.min(discount, Number(p.maksimum_indirim)); discount = Math.max(0, Math.min(price, Math.round(discount * 100) / 100)); return { promo: p, discount, charge: Math.round((price - discount) * 100) / 100, originalCharge: Math.round(price * 100) / 100, currency: curr };
}
// Check the supplied code against the rental terms before showing the customer a discount.
app.post('/api/kampanya-dogrula', async (req,res) => {
    try {
        const p = await quote(pool,req.body.arac_id,Number(req.body.sure_dakika),req.auth.email,normalizeCoupon(req.body.kod),calculateCoupon);
        const x = p.discount;
        res.json({kod:x.promo.kod,indirim_tutari:x.discount,kira_tutari:x.charge,hizmet_bedeli:p.fee,provizyon:p.provision,toplam_tutar:p.total,para_birimi:p.currency});
    } catch { res.status(400).json({hata:'Kupon doğrulanamadı.'}); }
});
// Remove a coupon by its campaign ID without deleting a vehicle.
app.delete('/api/kupon-kampanya-sil/:id', async (req, res) => { try { const x = await pool.query('DELETE FROM kupon_kampanyalari WHERE id=$1 RETURNING id', [req.params.id]); if (!x.rowCount) return res.status(404).json({ hata: 'Kampanya bulunamadı.' }); res.json({ mesaj: 'Kupon kampanyası silindi.' }); } catch (e) { res.status(500).json({ hata: 'Kupon kampanyası silinemedi.' }); } });
// Collect current vehicle offers and coupon campaigns for the interface.
app.get('/api/kampanyalar', async (req, res) => {
    try {

        // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
        const result = await pool.query(`
            SELECT k.id, k.indirimli_fiyat, k.sure_gun, k.aciklama, k.created_at AS kampanya_created_at,
                   a.id as arac_id, a.sehir, a.time_zone, a.ilce, a.acik_adres, a.latitude, a.longitude, a.aciklama as arac_aciklama, a.yuklenme_tarihi, k.para_birimi as kampanya_para_birimi,
                   a.marka, a.model, a.plaka, a.yil, a.provizyon, a.minute_price, a.km_dakikalik, a.yakit_turleri, a.vites_tipi, a.hourly_price, a.weekly_price, a.monthly_price, a.km_saatlik, a.km_gunluk, a.km_haftalik, a.km_aylik, a.fiyat_tl AS normal_fiyat, k.indirimli_fiyat as fiyat_tl, a.para_birimi, a.foto1, a.foto2, a.foto3, a.foto4, a.foto5, a.foto6, a.foto7, a.foto8, a.foto9, a.foto10,
                   a.created_at, COALESCE(a.kiralama_sayisi, 0) AS kiralama_sayisi,
                   EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_rented
            FROM kampanyalar k
            JOIN araclar a ON a.id = k.arac_id
            WHERE k.created_at + k.sure_gun * INTERVAL '1 day' > NOW() AND NOT EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested'))
            ORDER BY k.id DESC
        `);
        // Load coupons separately because their conditions differ from a fixed vehicle price offer.
        const coupons = await pool.query("SELECT p.*,a.sehir AS arac_sehir,a.marka AS arac_marka,a.model AS arac_model,a.yil AS arac_yil,a.para_birimi AS arac_para_birimi,a.foto1,a.foto2,a.foto3 FROM kupon_kampanyalari p LEFT JOIN araclar a ON a.id=p.arac_id WHERE p.aktif=TRUE AND COALESCE(p.bitis_tarihi, p.created_at + (p.sure_gun * INTERVAL '1 day')) > NOW() ORDER BY p.id DESC");
        const couponRows = coupons.rows.map(p => ({ ...p, id: 'kupon-' + p.id, promo_id: p.id, kampanya_turu: 'kupon', arac: p.arac_id ? { id: p.arac_id, sehir: p.arac_sehir, marka: p.arac_marka, model: p.arac_model, yil: p.arac_yil, para_birimi: p.arac_para_birimi, foto1: p.foto1, foto2: p.foto2, foto3: p.foto3 } : null }));
        res.status(200).json([...couponRows, ...result.rows]);
    } catch (err) {
        console.error("❌ Kampanyaları getirme hatası:");
        res.status(500).json({ hata: 'Kampanyalar alınamadı.' });
    }
});

// Validate the promotion and save either a coupon or a price change for a vehicle.
app.post('/api/kampanya-ekle', async (req, res) => {
    if (req.body.kod) {
        const b = req.body;
        const code = normalizeCoupon(b.kod);
        const amount = Number(b.indirim_degeri);
        if (!/^[A-Z0-9_-]{3,32}$/.test(code) || !String(b.baslik || '').trim() || !String(b.slogan || '').trim()) {
            return res.status(400).json({ hata: 'Başlık, slogan ve 3-32 karakterli kupon kodu gerekli.' });
        }

        let expiry = null;
        let days = Number(b.sure_gun);
        if (b.bitis_tarihi != null && b.bitis_tarihi !== '') {
            // Interpret the submitted expiry as an instant and compare it with the server clock.
            const expirationTime = typeof b.bitis_tarihi === 'string' ? Date.parse(b.bitis_tarihi) : NaN;
            const remaining = expirationTime - Date.now();
            if (!Number.isFinite(expirationTime) || remaining <= 0 || remaining > 365 * 86400000) {
                return res.status(400).json({ hata: 'Bitiş tarihi ve saati gelecek 365 gün içinde olmalı.' });
            }
            expiry = new Date(expirationTime).toISOString();
            if (expiry !== b.bitis_tarihi) {
                return res.status(400).json({ hata: 'Bitiş tarihi ve saatini kontrol edin.' });
            }
            days = Math.ceil(remaining / 86400000);
        }

        if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(days) || days < 1 || days > 365
            || !['percent', 'fixed'].includes(b.indirim_turu) || (b.indirim_turu === 'percent' && amount > 100)) {
            return res.status(400).json({ hata: 'İndirim veya geçerlilik süresi bilgilerini kontrol edin.' });
        }
        try {
            // Bind the checked discount and rental conditions to the new coupon record.
            const r = await pool.query(`
                INSERT INTO kupon_kampanyalari (
                    baslik, slogan, kod, indirim_turu, indirim_degeri, para_birimi, minimum_tutar, maksimum_indirim,
                    minimum_saat, sure_gun, ilk_kiralama, kullanim_limiti, arac_id, sehir, ilce, marka, model, yil,
                    aciklama, bitis_tarihi
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id
            `, [
                String(b.baslik).trim(), String(b.slogan).trim(), code, b.indirim_turu, amount,
                String(b.para_birimi || 'TRY').toUpperCase(), Number(b.minimum_tutar || 0),
                b.maksimum_indirim == null ? null : Number(b.maksimum_indirim), Number(b.minimum_saat || 0),
                days, Boolean(b.ilk_kiralama), b.kullanim_limiti == null ? null : Number(b.kullanim_limiti), b.arac_id || null,
                String(b.sehir || '').trim() || null, String(b.ilce || '').trim() || null, String(b.marka || '').trim() || null,
                String(b.model || '').trim() || null, String(b.yil || '').trim() || null, String(b.aciklama || '').trim(), expiry,
            ]);
            notifyAllUsers('Yeni kampanya', String(b.slogan).trim(), '/kampanyalar', { titleEn: 'New campaign' }).catch(() => {});
            return res.status(201).json({ mesaj: 'Kupon kampanyası yayınlandı.', id: r.rows[0].id });
        } catch (error) {
            if (error.code === '23505') return res.status(409).json({ hata: 'Bu kupon kodu zaten kullanılıyor.' });
            return res.status(500).json({ hata: 'Kupon kampanyası kaydedilemedi.' });
        }
    }

    const { arac_id, indirimli_fiyat, sure_gun, aciklama, birim } = req.body;

    if (!arac_id || !indirimli_fiyat || !sure_gun) {
        return res.status(400).json({ hata: 'Araç ID, indirimli fiyat ve süre (gün) gereklidir.' });
    }

    try {
        // Store temporary price offers linked to individual vehicles using parameters for the supplied values.
        await pool.query(
            `INSERT INTO kampanyalar (arac_id, indirimli_fiyat, sure_gun, aciklama, para_birimi) VALUES ($1, $2, $3, $4, $5)`,
            [arac_id, indirimli_fiyat, sure_gun, aciklama || '', birim || 'TRY']
        );
        notifyAllUsers('Yeni kampanyalı araç', `Yeni kampanya başladı. ${aciklama || 'Fırsatı kaçırmayın.'}`, `/kampanyalar?carId=${arac_id}`).catch(() => { });
        console.log(`✅ Yeni kampanya eklendi (Araç ID: ${arac_id}, Süre: ${sure_gun} gün)`);
        res.status(200).json({ mesaj: 'Kampanya başarıyla eklendi!' });
    } catch (err) {
        console.error("❌ Kampanya ekleme hatası:");
        res.status(500).json({ hata: 'Kampanya kaydedilemedi.' });
    }
});

// Delete only the campaign and leave the associated vehicle in the fleet.
app.delete('/api/kampanya-sil/:id', async (req, res) => {
    const { id } = req.params;

    try {
        const result = await pool.query(`DELETE FROM kampanyalar WHERE id = $1`, [id]);

        if (result.rowCount > 0) {
            console.log(`ğŸ—‘️ Kampanya silindi (ID: ${id}) - Araç normal fiyatına döndü.`);
            res.status(200).json({ mesaj: 'Kampanya başarıyla kaldırıldı!' });
        } else {
            res.status(404).json({ hata: 'Kampanya bulunamadı.' });
        }
    } catch (err) {
        console.error("❌ Kampanya silme hatası:");
        res.status(500).json({ hata: 'Kampanya silinemedi.' });
    }
});

// Include current campaign prices when loading saved vehicles.
app.get('/api/favoriler', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { email } = req.auth;

    if (!email) {
        return res.status(400).json({ hata: 'E-posta adresi gerekli.' });
    }

    try {
        if (req.query.view === 'summary') {
            // Read links between customer accounts and saved vehicles using the conditions for this request.
            const { rows } = await pool.query(
                'SELECT arac_id, created_at AS favorited_at FROM favoriler WHERE kullanici_email = $1 ORDER BY created_at DESC, arac_id DESC',
                [email]
            );
            return res.json(rows);
        }

        // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
        const result = await pool.query(
            `SELECT a.id, a.sehir, a.time_zone, a.ilce, a.acik_adres, a.latitude, a.longitude, a.aciklama, a.yuklenme_tarihi, a.created_at,
                    a.marka, a.model, a.plaka, a.yil, a.provizyon, a.minute_price, a.km_dakikalik, a.yakit_turleri, a.vites_tipi, a.hourly_price, a.weekly_price, a.monthly_price, a.km_saatlik, a.km_gunluk, a.km_haftalik, a.km_aylik, a.para_birimi, a.foto1, a.foto2, a.foto3, a.foto4, a.foto5, a.foto6, a.foto7, a.foto8, a.foto9, a.foto10, f.created_at AS favorited_at,
                    COALESCE(a.kiralama_sayisi, 0) AS kiralama_sayisi,
                    EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_rented,
                    EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested')) AS is_reserved,
                    a.fiyat_tl AS normal_fiyat, COALESCE(k.indirimli_fiyat, a.fiyat_tl) AS fiyat_tl
               FROM favoriler f
               JOIN araclar a ON a.id = f.arac_id
               LEFT JOIN LATERAL (SELECT indirimli_fiyat FROM kampanyalar WHERE arac_id=a.id AND created_at + sure_gun * INTERVAL '1 day' > NOW() ORDER BY id DESC LIMIT 1) k ON TRUE
               WHERE f.kullanici_email = $1
                 AND NOT EXISTS (SELECT 1 FROM kiralamalar r WHERE r.arac_id = a.id AND r.status IN ('active','return_requested'))
               ORDER BY f.created_at DESC`,
            [email]
        );

        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Favoriler getirme hatasi:");
        res.status(500).json({ hata: 'Favoriler alınamadı.' });
    }
});

// Save a favorite for the account identified by the session.
app.post('/api/favoriler', async (req, res) => {
    const { email } = req.auth;
    const { arac_id } = req.body;

    if (!email || !arac_id) {
        return res.status(400).json({ hata: 'E-posta ve arac id gerekli.' });
    }

    try {
        // Store links between customer accounts and saved vehicles using parameters for the supplied values.
        await pool.query(
            `INSERT INTO favoriler (kullanici_email, arac_id)
             VALUES ($1, $2)
             ON CONFLICT (kullanici_email, arac_id) DO NOTHING`,
            [String(email).trim().toLowerCase(), arac_id]
        );

        res.status(200).json({ mesaj: 'Araç favorilere eklendi.' });
    } catch (err) {
        console.error("Favori ekleme hatasi:");
        res.status(500).json({ hata: 'Favori eklenemedi.' });
    }
});

// Remove only the selected vehicle from the caller's favorites.
app.delete('/api/favoriler/:aracId', async (req, res) => {
    const { aracId } = req.params;
    const { email } = req.auth;

    if (!email) {
        return res.status(400).json({ hata: 'E-posta adresi gerekli.' });
    }

    try {
        // Remove only the matching entries from favoriler.
        await pool.query(
            `DELETE FROM favoriler
             WHERE kullanici_email = $1 AND arac_id = $2`,
            [String(email).trim().toLowerCase(), aracId]
        );

        res.status(200).json({ mesaj: 'Araç favorilerden kaldırıldı.' });
    } catch (err) {
        console.error("Favori silme hatasi:");
        res.status(500).json({ hata: 'Favori silinemedi.' });
    }
});

// Handle rental dates, payment checks and changes to existing bookings.

// Stripe Checkout is deliberately restricted to Stripe test-mode credentials.
// Prepare a Stripe test checkout using an amount calculated on the server.
app.post('/api/payments/stripe/session', async (req, res) => {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (process.env.NODE_ENV !== 'development' || !stripeKey || !stripeKey.startsWith('sk_test_')) {
        return res.status(503).json({ hata: 'Stripe sandbox yapılandırılmamış. Sunucuya STRIPE_SECRET_KEY (sk_test_...) ekleyin.' });
    }

    const email = req.auth.email, carId = req.body.arac_id ?? req.body.metadata?.arac_id;
    const promo = normalizeCoupon(req.body.promo_code);
    let price, dates;
    try {
        dates = interval(req.body);
        price = await quote(pool,carId,dates.minutes,email,promo,calculateCoupon);
    } catch { return res.sendStatus(400); }
    const amount = cents(price.total), currency = price.currency.toLowerCase();
    if (Number(req.body.amount)!==amount || currencyOf(req.body.currency)!==price.currency) return res.sendStatus(400);
    const productName = [price.car.marka,price.car.model].join(' ');
    try {
        const form = new URLSearchParams();
        form.set('mode', 'payment');
        form.set('origin_context', 'mobile_app');
        form.set('payment_method_types[0]', 'card');
        form.set('locale', 'tr');
        form.set('success_url', 'arackiralamaapp://payment?session_id={CHECKOUT_SESSION_ID}');
        form.set('cancel_url', 'arackiralamaapp://payment?cancelled=1');
        form.set('customer_email', email);
        form.set('line_items[0][quantity]', '1');
        form.set('line_items[0][price_data][currency]', currency);
        form.set('line_items[0][price_data][unit_amount]', String(amount));
        form.set('line_items[0][price_data][product_data][name]', productName);
        form.set('metadata[user_email]', email);
        form.set('metadata[arac_id]',String(carId));
        form.set('metadata[pickup]',String(dates.start));
        form.set('metadata[return]',String(dates.end));
        form.set('metadata[promo]',promo);
        const stripeResponse = await fetch('https://api.stripe.com/v1/checkout/sessions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form,
        });
        const session = await stripeResponse.json();
        if (!stripeResponse.ok) {
            console.error('Stripe test checkout creation failed:', session?.error?.type || stripeResponse.status);
            return res.status(502).json({ hata: 'Stripe test ödeme oturumu oluşturulamadı.' });
        }
        res.status(200).json({ id: session.id, url: session.url });
    } catch (error) {
        console.error('Stripe test checkout request failed:');
        res.status(502).json({ hata: 'Stripe sandbox hizmetine bağlanılamadı.' });
    }
});

// Retrieve the test checkout status before accepting a payment reference.
app.get('/api/payments/stripe/session/:id', async (req, res) => {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (process.env.NODE_ENV !== 'development' || !stripeKey || !stripeKey.startsWith('sk_test_')) {
        return res.status(503).json({ hata: 'Stripe sandbox yapılandırılmamış.' });
    }
    const sessionId = String(req.params.id || '');
    if (!/^cs_test_[A-Za-z0-9_]+$/.test(sessionId)) return res.status(400).json({ hata: 'Stripe test oturum numarası geçersiz.' });
    try {
        const stripeResponse = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
            headers: { Authorization: `Bearer ${stripeKey}` },
        });
        const session = await stripeResponse.json();
        if (!stripeResponse.ok) return res.status(502).json({ hata: 'Stripe ödeme durumu doğrulanamadı.' });
        if (session.metadata?.user_email !== req.auth.email || session.livemode !== false) return res.sendStatus(403);
        res.status(200).json({ id: session.id, payment_status: session.payment_status, livemode: session.livemode, amount_total: session.amount_total, currency: session.currency, customer_email: session.customer_email, payment_intent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id });
    } catch (error) {
        console.error('Stripe test checkout verification failed:');
        res.status(502).json({ hata: 'Stripe ödeme durumu doğrulanamadı.' });
    }
});

// Minimal availability feed: only vehicle IDs and booked time ranges are returned.
app.get('/api/rezervasyonlar', async (_req, res) => {
    try {
        const result = await pool.query(handover.availability);
        res.json(result.rows);
    } catch (err) {
        console.error('Availability feed failed:');
        res.status(500).json({ error: 'Availability feed failed.' });
    }
});

// Load the signed-in customer's rentals with the details needed for handover and history.
app.get('/api/kiralamalar', async (req, res) => {
    const { email } = req.auth;

    if (!email) {
        return res.status(400).json({ hata: 'E-posta adresi gerekli.' });
    }

    try {
        const result = await pool.query(
            `${handover.handovers} SELECT k.*, ${handover.fields}, ${delayCancellation.eligible} AS "freeCancelEligible", a.marka, a.model, a.plaka, a.yil, a.sehir, a.time_zone, a.fiyat_tl as price, COALESCE(k.currency,a.para_birimi) as currency, a.foto1, a.foto2, a.foto3, a.foto4, a.foto5, a.foto6, a.foto7, a.foto8, a.foto9, a.foto10
             FROM kiralamalar k
             JOIN araclar a ON a.id = k.arac_id
             WHERE k.kullanici_email = $1
             ORDER BY k.created_at DESC`,
            [String(email).trim().toLowerCase()]
        );

        // Shape the rental records for the customer view, including the available vehicle photos.
        const formatliListe = result.rows.map(row => ({
            id: row.id,
            arac_id: row.arac_id,
            marka: row.marka,
            model: row.model,
            yil: row.yil,
            sehir: row.sehir,
            timeZone: row.time_zone || vehicleTimeZoneFor(row) || 'Europe/Istanbul',
            totalPrice: row.total_price,
            currency: row.currency,
            paymentProvider: row.payment_provider,
            paymentStatus: row.payment_status,
            rentalReference: row.rental_reference ?? null,
            paymentReference: row.payment_reference,
            stripePaymentIntentId: row.stripe_payment_intent_id,
            days: row.days,
            kmLimit: row.km_limit,
            status: row.status,
            createdAt: new Date(row.created_at).getTime(),
            rentalStartAt: row.pickup_at ? new Date(row.pickup_at).getTime() : new Date(row.created_at).getTime(),
            freeCancelEligible: row.freeCancelEligible, delayRefund: row.delay_refund, delayCredit: row.delay_credit,
            deliveredAt: row.delivered_at ? new Date(row.delivered_at).getTime() : null,
            delayReported: row.delayReported, nextPickupAt: row.nextPickupAt, pickupAtRisk: row.pickupAtRisk,
            rentalEndAt: row.return_at ? new Date(row.return_at).getTime() : new Date(row.rental_end_at).getTime(),
            pickupDeadlineAt: row.pickup_deadline_at ? new Date(row.pickup_deadline_at).getTime() : null,
            pickupAttempts: Number(row.pickup_attempts || 0),
            pickupRejectedAt: row.pickup_rejected_at ? new Date(row.pickup_rejected_at).getTime() : null,
            returnRejectedAt: row.return_rejected_at ? new Date(row.return_rejected_at).getTime() : null,
            returnRequestedAt: row.return_requested_at ? new Date(row.return_requested_at).getTime() : null,
            photoUris: Array.from({ length: 10 }, (_, index) => row[`foto${index + 1}`]).filter(Boolean)
        }));

        res.status(200).json(formatliListe);
    } catch (err) {
        console.error("Kiralamaları getirme hatasi:");
        res.status(500).json({ hata: 'Kiralamalar alınamadı.' });
    }
});

// Send the customer an email about the recorded payment status.
async function mailOdemeDurumu(email, details) {
    // Escape special characters before placing a value in generated HTML.
    const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const approved = ['demo_paid', 'paid'].includes(String(details.status || '').toLowerCase());
    const statusText = approved ? 'Ödeme başarılı' : 'Ödeme reddedildi';
    const car = [details.brand, details.model].filter(Boolean).join(' ') || details.carName || 'Araç kiralama';
    const amount = `${Number(details.total || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} ${String(details.currency || 'TRY').toUpperCase() === 'TRY' ? 'TL' : esc(details.currency)}`;
    const pickup = details.pickupAt ? new Intl.DateTimeFormat('tr-TR', { timeZone: details.timeZone || 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(details.pickupAt)) : '—';
    const returned = details.returnAt ? new Intl.DateTimeFormat('tr-TR', { timeZone: details.timeZone || 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(details.returnAt)) : '—';
    const reference = details.reference || '—';
    const text = `Jet Rent ödeme ve kiralama özeti\n\n${statusText}\nAraç: ${car}\nAlış: ${pickup}\nTeslim: ${returned}\nTutar: ${amount}\nİşlem numarası: ${reference}\n\nBu ileti ödeme durumu ve kiralama özeti için gönderilmiştir.`;
    const html = `<div style="margin:0;background:#f4f7fb;padding:28px;font-family:Arial,sans-serif;color:#23354d"><div style="max-width:560px;margin:auto;background:#fff;border:1px solid #e1e8f2;border-radius:18px;overflow:hidden"><div style="padding:22px 26px;background:#e6f0ff;color:#233f68"><div style="font-size:22px;font-weight:bold">Jet Rent</div><div style="margin-top:4px">Ödeme ve kiralama özeti</div></div><div style="padding:24px 26px"><h2 style="margin:0 0 18px;font-size:20px">${statusText}</h2><table style="width:100%;border-collapse:collapse"><tr><td style="padding:10px 0;border-bottom:1px solid #e8edf5;color:#718098">Araç</td><td style="padding:10px 0;border-bottom:1px solid #e8edf5;text-align:right;font-weight:bold">${esc(car)}</td></tr><tr><td style="padding:10px 0;border-bottom:1px solid #e8edf5;color:#718098">Alış</td><td style="padding:10px 0;border-bottom:1px solid #e8edf5;text-align:right">${esc(pickup)}</td></tr><tr><td style="padding:10px 0;border-bottom:1px solid #e8edf5;color:#718098">Teslim</td><td style="padding:10px 0;border-bottom:1px solid #e8edf5;text-align:right">${esc(returned)}</td></tr><tr><td style="padding:12px 0;color:#718098">Toplam tutar</td><td style="padding:12px 0;text-align:right;font-size:18px;font-weight:bold">${esc(amount)}</td></tr></table><div style="margin-top:12px;color:#718098;font-size:12px">İşlem numarası: ${esc(reference)}</div><p style="margin:20px 0 0;color:#718098;font-size:12px;line-height:1.5">Bu ileti ödeme durumu ve kiralama özeti için gönderilmiştir.</p></div></div></div>`;
    return transporter.sendMail({ from: { name: 'Jet Rent', address: process.env.SMTP_USER }, to: email, subject: `Jet Rent · ${statusText}`, text, html });
}
// Recalculate the price and check for overlapping dates before saving a reservation.
// Validate the payment mode and rental interval before reserving a vehicle.
app.post('/api/kiralamalar', async (req, res) => {
    const { email } = req.auth;
    const { arac_id, pickup_at, return_at, payment_provider, payment_status, payment_reference, approval_requested } = req.body;
    const promoCode = normalizeCoupon(req.body.promo_code || req.body.kupon_kodu);
    const stripe = payment_provider === 'stripe' && payment_status === 'paid';
    const demo = payment_provider === 'demo' && ['demo_paid','failed'].includes(payment_status);
    if (process.env.NODE_ENV !== 'development' || !(stripe || demo)) {
        return res.status(402).json({hata:'Doğrulanmış ödeme gerekli.'});
    }
    if (typeof approval_requested !== 'undefined' && typeof approval_requested !== 'boolean') return res.sendStatus(400);
    if (typeof payment_reference !== 'string' || payment_reference.length > 255) return res.sendStatus(400);
    let dates;
    try { dates = interval(req.body); } catch { return res.status(400).json({hata:'Geçersiz tarihler.'}); }
    const {start:requestedStart, end:requestedEnd, minutes} = dates;
    const storedDays = Math.ceil(minutes/1440);
    let verifiedPaymentIntentId = null, session;
    if (stripe) {
        const key = process.env.STRIPE_SECRET_KEY;
        if (!key?.startsWith('sk_test_') || !/^cs_test_[a-zA-Z0-9_]+$/.test(payment_reference)) return res.sendStatus(402);
        const response = await fetch('https://api.stripe.com/v1/checkout/sessions/'+payment_reference, {
            headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)
        });
        session = await response.json();
        if (!response.ok || session.id !== payment_reference || session.payment_status !== 'paid' || session.livemode !== false
            || session.customer_email?.toLowerCase() !== email || session.metadata?.user_email !== email
            || session.metadata?.arac_id !== String(arac_id) || session.metadata?.pickup !== String(requestedStart)
            || session.metadata?.return !== String(requestedEnd) || (session.metadata?.promo || '') !== promoCode
            || typeof session.payment_intent !== 'string' || !session.payment_intent) return res.sendStatus(402);
        verifiedPaymentIntentId = session.payment_intent;
    }
    const client = await pool.connect();
    try {
        // Use one transaction for pricing, availability, booking and coupon usage.
        await client.query('BEGIN');
        await client.query('SELECT email FROM kullanicilar WHERE lower(email)=$1 FOR UPDATE',[email]);
        let price;
        try {
            // Rebuild the quote from the current database rates before accepting the client's total.
            price = await quote(client,arac_id,minutes,email,payment_status==='failed' ? '' : promoCode,calculateCoupon,true);
        } catch {
            await client.query('ROLLBACK');
            return res.status(400).json({hata:'Araç, süre veya kupon doğrulanamadı.'});
        }
        const {total:finalTotal,currency,km:km_limit,discount:couponResult} = price;
        const car = { rows:[price.car] };
        // Compare currency and amounts in minor units so a changed price cannot pass checkout.
        if (payment_status !== 'failed' && (currencyOf(req.body.currency || req.body.birim) !== currency ||
            cents(Number(req.body.totalPrice ?? req.body.toplam_tutar)) !== cents(finalTotal) ||
            (stripe && (session.amount_total !== cents(finalTotal) || currencyOf(session.currency) !== currency)))) {
            await client.query('ROLLBACK');
            return res.status(400).json({hata:'Fiyat değişti. Tekrar deneyin.'});
        }
        // Reject a Stripe session that is already linked to another booking.
        if (stripe && (await client.query('SELECT 1 FROM kiralamalar WHERE stripe_payment_intent_id=$1 OR payment_reference=$2',[verifiedPaymentIntentId,payment_reference])).rowCount) {
            await client.query('ROLLBACK');
            return res.sendStatus(409);
        }
        // Check for conflicting reservations only when this attempt would occupy the car.
        if (String(payment_status || '').toLowerCase() !== 'failed') {
            const reserved = await client.query(
                handover.conflict,
                [arac_id, requestedStart, requestedEnd, email]
            );
            if (reserved.rows[0].reserved) {
                await client.query('ROLLBACK');
                return res.status(409).json({ hata: 'Bu araç şu anda başka bir kullanıcı tarafından kiralanıyor.' });
            }
        }
        // Save the verified terms and return the reference generated by PostgreSQL.
        const result = await client.query(
            `INSERT INTO kiralamalar (kullanici_email, arac_id, days, total_price, currency, status, rental_end_at, pickup_deadline_at, pickup_at, return_at, payment_provider, payment_status, payment_reference, stripe_payment_intent_id, km_limit, kupon_kodu, kupon_indirimi, delay_base)
             VALUES ($1, $2, $3, $4, $5, CASE WHEN $10::varchar = 'failed' THEN 'failed' WHEN $13 THEN 'pickup_requested' ELSE 'pending_pickup' END, TO_TIMESTAMP($6 / 1000.0), NULL, NULLIF($7, '')::timestamptz, NULLIF($8, '')::timestamptz, $9, $10, $11, $12, $14, $15, $16, $17)
             RETURNING id, to_jsonb(kiralamalar)->>'rental_reference' AS rental_reference`,
            [
                String(email).trim().toLowerCase(),
                arac_id,
                storedDays,
                finalTotal,
                currency,
                requestedEnd,
                pickup_at || '',
                return_at || '',
                payment_provider || null,
                payment_status || null,
                payment_reference || null,
                verifiedPaymentIntentId,
                Boolean(approval_requested),
                km_limit == null || String(km_limit).trim() === '' ? null : km_limit,
                couponResult ? couponResult.promo.kod : null, couponResult ? couponResult.discount : 0,
                couponResult?.charge ?? price.charge
            ]
        );
        // Record coupon use in the same transaction as the successful booking.
        if (couponResult && ['demo_paid', 'paid'].includes(String(payment_status || '').toLowerCase())) await client.query('INSERT INTO kupon_kullanimlari(promo_id,kullanici_email,kiralama_id,indirim_tutari) VALUES($1,$2,$3,$4)', [couponResult.promo.id, String(email).trim().toLowerCase(), result.rows[0].id, couponResult.discount]);

        // Commit before attempting email delivery so a mail error cannot undo the booking.
        await client.query('COMMIT');
        let emailSent = false;
        const normalizedPaymentStatus = String(payment_status || '').toLowerCase();
        if (['demo_paid', 'paid'].includes(normalizedPaymentStatus)) {
            const id = result.rows[0].id;
            const vehicle = [car.rows[0].marka, car.rows[0].model].filter(Boolean).join(' ');
            await notifyUser(email, 'Araç rezervasyonunuz oluşturuldu', vehicle, rentalRoute(id),
                { sourceKey: 'rental-created-' + id, titleEn: 'Your vehicle reservation was created', bodyEn: vehicle })
                .catch(error => console.warn('Rental notification could not be saved'));
        }
        if (['demo_paid', 'paid', 'failed'].includes(normalizedPaymentStatus)) {
            try {
                await mailOdemeDurumu(String(email).trim().toLowerCase(), {
                    status: normalizedPaymentStatus, brand: price.car.marka, model: price.car.model,
                    pickupAt: pickup_at, returnAt: return_at, timeZone: car.rows[0].time_zone || vehicleTimeZoneFor(car.rows[0]) || 'Europe/Istanbul', total: finalTotal,
                    currency: currency, reference: payment_reference
                });
                emailSent = true;
            } catch (mailError) { console.error('Payment status email could not be sent:'); }
        }
        res.status(200).json({ mesaj: 'Rental created.', id: result.rows[0].id, rentalReference: result.rows[0].rental_reference ?? null, status: payment_status === 'failed' ? 'failed' : approval_requested ? 'pickup_requested' : 'pending_pickup', approvalRequested: Boolean(approval_requested), emailSent, kupon_indirimi: couponResult?.discount || 0, toplam_tutar: finalTotal });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => { });
        console.error("Kiralama ekleme hatasi:");
        res.status(500).json({ hata: 'Kiralama kaydedilemedi.' });
    } finally {
        client.release();
    }
});

// Recheck the previous handover on the server before allowing a free cancellation.
app.post('/api/kiralamalar/:id/ucretsiz-iptal', async (req, res) => {
    if (!/^[1-9]\d{0,9}$/.test(req.params.id) || Number(req.params.id) > 2147483647) return res.sendStatus(400);
    try {
        const delayRefund = await delayCancellation.cancel(pool, req.params.id, req.auth.email.trim().toLowerCase());
        if (!delayRefund) return res.status(409).json({ hata: 'Ücretsiz iptal koşulları sağlanmıyor. Kiralamalarınızı yenileyin.' });
        res.json({ status: 'cancelled', delayRefund });
    } catch {
        res.status(500).json({ hata: 'Ücretsiz iptal tamamlanamadı.' });
    }
});

// Remember the current state and send an eligible cancellation to the manager for review.
app.post('/api/kiralamalar/:id/iptal', async (req, res) => {
    const { id } = req.params;
    const { email } = req.auth;
    if (!/^\d+$/.test(String(id))) return res.status(400).json({ hata: 'Geçersiz kiralama numarası.' });
    try {
        // Apply the new values only to matching rows in kiralamalar.
        const result = await pool.query(
            `UPDATE kiralamalar SET cancel_previous_status = status, status = 'cancel_requested'
             WHERE id = $1 AND kullanici_email = $2 AND (
                 status IN ('pending_pickup','pickup_requested','pickup_rejected')
                 OR (status = 'active' AND pickup_at > NOW())
             ) RETURNING id`,
            [id, email]
        );
        if (!result.rowCount) return res.status(409).json({ hata: 'Bu kiralama için iptal talebi oluşturulamadı.' });
        res.status(200).json({ mesaj: 'İptal talebi yönetici onayına gönderildi.', status: 'cancel_requested' });
    } catch (err) {
        console.error('Kiralama iptal talebi hatası:');
        res.status(500).json({ hata: 'İptal talebi kaydedilemedi.' });
    }
});

// Accept the alternate cancellation request method with the same ownership and status checks.
app.put('/api/kiralamalar/:id/iptal', async (req, res) => {
    const { id } = req.params;
    const { email } = req.auth;
    try {
        if (!/^\d+$/.test(String(id))) return res.status(400).json({ hata: 'Geçersiz kiralama numarası.' });
        // Apply the new values only to matching rows in kiralamalar.
        const result = await pool.query(
            `UPDATE kiralamalar SET cancel_previous_status = status, status = 'cancel_requested'
             WHERE id = $1 AND kullanici_email = $2 AND (
                 status IN ('pending_pickup','pickup_requested','pickup_rejected')
                 OR (status = 'active' AND pickup_at > NOW())
             ) RETURNING id`,
            [id, email]
        );
        if (!result.rowCount) return res.status(409).json({ hata: 'Bu kiralama için iptal talebi oluşturulamadı.' });
        res.status(200).json({ mesaj: 'İptal talebi yönetici onayına gönderildi.', status: 'cancel_requested' });
    } catch (err) {
        console.error("Kiralama iptal hatasi:");
        res.status(500).json({ hata: 'Kiralama iptal edilemedi.' });
    }
});

// Restrict history deletion to the owner's eligible rental records.
app.delete('/api/kiralamalar/:id', async (req, res) => {
    const { id } = req.params;
    const { email } = req.auth;

    try {
        // Remove only the matching entries from kiralamalar.
        const result = await pool.query(
            `DELETE FROM kiralamalar WHERE id = $1 AND kullanici_email = $2 AND stripe_payment_intent_id IS NULL AND delay_refund IS NULL
             AND (status IN ('completed','cancelled','expired','pickup_denied','failed') OR (status IN ('pending_pickup','pickup_requested','pickup_rejected','cancel_requested'))) RETURNING id`,
            [id, String(email || '').trim().toLowerCase()]
        );
        if (!result.rowCount) {
            // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
            const existing = await pool.query(
                'SELECT 1 FROM kiralamalar WHERE id = $1 AND kullanici_email = $2',
                [id, String(email || '').trim().toLowerCase()]
            );
            // Deleting a vehicle can also remove its rental row through a cascading foreign key.
            // Let the client clear an outdated history entry when its database row is already gone.
            if (!existing.rowCount) return res.status(200).json({ mesaj: 'Kiralama kaydı zaten silinmiş.' });
            return res.status(409).json({ hata: 'Kiralama henüz silinemez.' });
        }
        res.status(200).json({ mesaj: 'Kiralama silindi.' });
    } catch (err) {
        console.error("Kiralama silme hatasi:");
        res.status(500).json({ hata: 'Kiralama silinemedi.' });
    }
});

// Update the authenticated customer's name and phone without replacing the account email.
app.post('/profil-guncelle', async (req, res) => {
    const { email } = req.auth;
    const { tamAdSoyad, telefon } = req.body;

    if (![tamAdSoyad,telefon].every(v => typeof v === 'string' && v.trim() && v.length <= 100 && !/[<>]/.test(v)) || telefon.length>32) return res.sendStatus(400);

    try {
        const isimParcalari = tamAdSoyad.trim().split(' ');
        let ad = isimParcalari[0] || '';
        let soyad = '';

        if (isimParcalari.length > 1) {
            soyad = isimParcalari.pop();
            ad = isimParcalari.join(' ');
        }

        const updateQuery = `
            UPDATE kullanicilar 
            SET ad = $1, soyad = $2, telefon = $3 
            WHERE email = $4 
            RETURNING ad, soyad, telefon, email
        `;

        const result = await pool.query(updateQuery, [ad, soyad, telefon, email]);

        if (result.rows.length === 0) return res.status(404).json({ hata: "Kullanıcı bulunamadı." });

        const guncelKullanici = result.rows[0];
        res.status(200).json({
            mesaj: "Profil başarıyla güncellendi.",
            ad: guncelKullanici.ad,
            soyad: guncelKullanici.soyad,
            telefon: guncelKullanici.telefon,
            email: guncelKullanici.email
        });
    } catch (error) {
        console.error("Profil güncelleme hatası:");
        res.status(500).json({ hata: "Sunucu hatası, güncellenemedi." });
    }
});

// Start the API and run the development schema checks only in the configured mode.
app.listen(3000, (process.env.NODE_ENV === 'production' || process.env.JETRENT_LOCAL_EVALUATION === 'true') ? '127.0.0.1' : '0.0.0.0', async () => {
    if (process.env.NODE_ENV === 'production' || process.env.SESSION_STORE === 'postgres') {
        console.log('JetRent listening on port 3000. Session store:', process.env.SESSION_STORE === 'postgres' ? 'postgres' : 'memory');
        return;
    }
    console.log("-----------------------------------------");
    console.log("Sunucu 3000 portunda hazır ve dinliyor (JPG Dönüştürücü Aktif)!");
    console.log("-----------------------------------------");

    // Initialize the database objects expected by local development installations.
    try {
        await pool.query("ALTER TABLE kullanicilar ADD COLUMN IF NOT EXISTS rol VARCHAR(20) DEFAULT 'user'");
        await pool.query("ALTER TABLE kullanicilar ADD COLUMN IF NOT EXISTS sifre VARCHAR(255)");

        // Create storage for links between customer accounts and saved vehicles if the local installation is missing it.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS favoriler (
                id SERIAL PRIMARY KEY,
                kullanici_email VARCHAR(255) NOT NULL,
                arac_id INTEGER NOT NULL REFERENCES araclar(id) ON DELETE CASCADE,
                created_at TIMESTAMP DEFAULT NOW(),
                UNIQUE (kullanici_email, arac_id)
            )
        `);
        await pool.query("CREATE INDEX IF NOT EXISTS idx_favoriler_email ON favoriler(kullanici_email)");
        await pool.query("CREATE INDEX IF NOT EXISTS idx_favoriler_arac_id ON favoriler(arac_id)");

        // Create storage for booking times, agreed amounts, handover states and cancellation details if the local installation is missing it.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS kiralamalar (
                id SERIAL PRIMARY KEY,
                kullanici_email VARCHAR(255) NOT NULL,
                arac_id INTEGER NOT NULL REFERENCES araclar(id) ON DELETE CASCADE,
                days INTEGER DEFAULT 1,
                total_price NUMERIC,
                currency VARCHAR(10) DEFAULT 'TL',
                status VARCHAR(50) DEFAULT 'active',
                iade_durumu VARCHAR(30),
                rental_end_at TIMESTAMP,
                pickup_deadline_at TIMESTAMP,
                pickup_at TIMESTAMPTZ,
                return_at TIMESTAMPTZ,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS iade_durumu VARCHAR(30)");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS payment_provider VARCHAR(30)");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30)");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS km_limit INTEGER");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(255)");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS stripe_payment_intent_id VARCHAR(255)");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS pickup_attempts INTEGER DEFAULT 0");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS pickup_rejected_at TIMESTAMP");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS delay_rejection_prior_id INTEGER, ADD COLUMN IF NOT EXISTS delay_refund JSONB");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS delay_prior_id INTEGER, ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS delay_base NUMERIC, ADD COLUMN IF NOT EXISTS delay_credit JSONB");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS return_rejected_at TIMESTAMP");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS return_requested_at TIMESTAMPTZ");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS cancel_previous_status VARCHAR(50)");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS pickup_at TIMESTAMPTZ");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS return_at TIMESTAMPTZ");
        await pool.query("ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS return_reminder_sent_at TIMESTAMP");
        await pool.query("CREATE TABLE IF NOT EXISTS push_tokens (email TEXT NOT NULL, token TEXT PRIMARY KEY, updated_at TIMESTAMP NOT NULL DEFAULT NOW())");
        await pool.query("ALTER TABLE push_tokens ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'tr'");
        // Create storage for a history of rental actions for administrative review if the local installation is missing it.
        await pool.query(`CREATE TABLE IF NOT EXISTS kiralama_islem_gecmisi (
            id SERIAL PRIMARY KEY, rental_id INTEGER NOT NULL, kullanici_email VARCHAR(255) NOT NULL,
            marka VARCHAR(120), model VARCHAR(120), type VARCHAR(20) NOT NULL, approved BOOLEAN NOT NULL,
            status VARCHAR(50) NOT NULL, created_at TIMESTAMP DEFAULT NOW()
        )`);
        await pool.query("CREATE INDEX IF NOT EXISTS idx_kiralama_islem_gecmisi_created ON kiralama_islem_gecmisi(created_at DESC)");
        await pool.query("CREATE INDEX IF NOT EXISTS idx_kiralamalar_email ON kiralamalar(kullanici_email)");

        // Create storage for temporary price offers linked to individual vehicles if the local installation is missing it.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS kampanyalar (
                id SERIAL PRIMARY KEY,
                arac_id INTEGER NOT NULL REFERENCES araclar(id) ON DELETE CASCADE,
                indirimli_fiyat NUMERIC NOT NULL,
                sure_gun INTEGER DEFAULT 1,
                aciklama TEXT,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query("ALTER TABLE kampanyalar ADD COLUMN IF NOT EXISTS sure_gun INTEGER DEFAULT 1");
        await pool.query("CREATE INDEX IF NOT EXISTS idx_kampanyalar_arac_id ON kampanyalar(arac_id)");
        await pool.query(`CREATE TABLE IF NOT EXISTS kupon_kampanyalari(id SERIAL PRIMARY KEY,baslik VARCHAR(90) NOT NULL,slogan VARCHAR(130) NOT NULL,kod VARCHAR(32) NOT NULL UNIQUE,indirim_turu VARCHAR(10) NOT NULL CHECK(indirim_turu IN ('percent','fixed')),indirim_degeri NUMERIC NOT NULL,para_birimi VARCHAR(10) NOT NULL DEFAULT 'TRY',minimum_tutar NUMERIC NOT NULL DEFAULT 0,maksimum_indirim NUMERIC,minimum_saat NUMERIC NOT NULL DEFAULT 0,sure_gun INTEGER NOT NULL,ilk_kiralama BOOLEAN NOT NULL DEFAULT FALSE,kullanim_limiti INTEGER,arac_id INTEGER REFERENCES araclar(id) ON DELETE CASCADE,sehir VARCHAR(120),ilce VARCHAR(120),marka VARCHAR(120),model VARCHAR(120),yil VARCHAR(12),aciklama TEXT,aktif BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('ALTER TABLE kupon_kampanyalari ADD COLUMN IF NOT EXISTS bitis_tarihi TIMESTAMPTZ');
        await pool.query(`CREATE TABLE IF NOT EXISTS kupon_kullanimlari(id SERIAL PRIMARY KEY,promo_id INTEGER NOT NULL REFERENCES kupon_kampanyalari(id) ON DELETE CASCADE,kullanici_email VARCHAR(255) NOT NULL,kiralama_id INTEGER,indirim_tutari NUMERIC NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(promo_id,kullanici_email))`);
        await pool.query('ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS kupon_kodu VARCHAR(32)'); await pool.query('ALTER TABLE kiralamalar ADD COLUMN IF NOT EXISTS kupon_indirimi NUMERIC DEFAULT 0');

        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS ilce VARCHAR(120)");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS time_zone VARCHAR(80)");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS provizyon NUMERIC");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS plaka VARCHAR(16)");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS yakit_turleri JSONB NOT NULL DEFAULT '[]'::jsonb");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS vites_tipi VARCHAR(30)");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS minute_price NUMERIC");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS km_dakikalik INTEGER");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS hourly_price NUMERIC");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS weekly_price NUMERIC");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS monthly_price NUMERIC");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS km_saatlik INTEGER");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS km_gunluk INTEGER");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS km_haftalik INTEGER");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS km_aylik INTEGER");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS acik_adres TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION");
        await pool.query("UPDATE araclar SET time_zone = 'Asia/Nicosia' WHERE time_zone IS NULL AND (lower(COALESCE(sehir, '')) ~ '(kktc|trnc|cyprus|kibris|girne|lefko|nicosia|kyrenia|magusa|famagusta)' OR (latitude BETWEEN 34.4 AND 35.8 AND longitude BETWEEN 32 AND 34.8))");
        await pool.query("UPDATE araclar SET time_zone = 'Europe/Istanbul' WHERE time_zone IS NULL AND latitude BETWEEN 35.7 AND 42.2 AND longitude BETWEEN 25.5 AND 45.0");
        await pool.query("ALTER TABLE kampanyalar ADD COLUMN IF NOT EXISTS para_birimi VARCHAR(10) DEFAULT 'TRY'");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS aciklama TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto4 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto5 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto6 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto7 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto8 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto9 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS foto10 TEXT");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS yuklenme_tarihi DATE DEFAULT CURRENT_DATE");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()");
        await pool.query("ALTER TABLE araclar ADD COLUMN IF NOT EXISTS kiralama_sayisi INTEGER NOT NULL DEFAULT 0");
        await pool.query(`UPDATE araclar a SET kiralama_sayisi = GREATEST(COALESCE(a.kiralama_sayisi, 0), (SELECT COUNT(*)::INTEGER FROM kiralamalar k WHERE k.arac_id = a.id AND k.status = 'completed'))`);
    } catch (err) {
        console.error("⚠️ Sunucu açılış tablo/indeks hatası:");
    }
});

// Rental reminders run on the server for both website and mobile users.
// Find approaching handovers and send reminders only for qualifying rentals.
setInterval(async () => {
    try {
        await ensureNotificationSchema();
        const due = await pool.query(`
            ${handover.handovers}, rental_times AS (
                SELECT k.id, lower(k.kullanici_email) AS email, k.return_reminder_sent_at,
                    CONCAT_WS(' ', a.marka, a.model) AS vehicle,
                    k.pickup_at AS pickup, COALESCE(k.return_at, k.rental_end_at) AS returned
                FROM kiralamalar k JOIN araclar a ON a.id = k.arac_id
                WHERE k.status IN ('active', 'pickup_requested', 'pickup_rejected')
                    AND COALESCE(k.payment_status, 'demo_paid') IN ('demo_paid', 'paid')
                    AND NOT (k.status = 'pickup_rejected' AND COALESCE(k.pickup_attempts, 0) >= 3)
                    AND COALESCE(k.pickup_at, k.created_at) <= NOW() AND NOT ${delayCancellation.eligible}
            ), events AS (
                SELECT id, email, vehicle, 'pickup-due' AS event FROM rental_times
                    WHERE pickup <= NOW() AND pickup > NOW() - INTERVAL '20 minutes'
                      AND NOT EXISTS (SELECT 1 FROM handovers h WHERE h.next_id = rental_times.id AND (h.due <= NOW() OR h.reported))
                UNION ALL
                SELECT id, email, vehicle, 'return-15' AS event FROM rental_times
                    WHERE returned > NOW() AND returned <= NOW() + INTERVAL '15 minutes' AND return_reminder_sent_at IS NULL
                UNION ALL
                SELECT id, email, vehicle, 'return-due' AS event FROM rental_times
                    WHERE returned <= NOW() AND returned > NOW() - INTERVAL '1 hour'
            )
            SELECT e.*, h.next_pickup FROM events e LEFT JOIN handovers h ON h.id=e.id WHERE NOT EXISTS (
                SELECT 1 FROM app_notifications n WHERE n.email = e.email AND n.source_key = e.event || '-' || e.id
            )
        `);
        const wording = {
            'pickup-due': ['Araç alış saatiniz geldi', 'Your pick-up time has arrived'],
            'return-15': ['Araç teslimine 15 dakika kaldı', '15 minutes until your vehicle return'],
            'return-due': ['Araç teslim saatiniz geldi', 'Your vehicle return time has arrived'],
        };
        await Promise.all(due.rows.map(item => {
            const [title, titleEn] = wording[item.event];
            const tight = item.next_pickup && item.event.startsWith('return-');
            const body = tight ? item.vehicle + ' · Sırada başka bir rezervasyon var. Gecikecekseniz Kiralamalarım üzerinden bildirin. Aracı getirdiğinizde iadeyi bildirin.' : item.vehicle;
            const bodyEn = tight ? item.vehicle + ' · Another booking follows. Report delays in My rentals and confirm your return on arrival.' : item.vehicle;
            return notifyUser(item.email, title, body, rentalRoute(item.id),
                { sourceKey: item.event + '-' + item.id, titleEn, bodyEn });
        }));
        await sendHandoverAlerts();
    } catch (error) { console.error('Rental reminder job failed:'); }
}, 60 * 1000);

// Ask a manager to confirm that the customer has picked up the vehicle.
app.post('/api/kiralamalar/:id/teslim-alma-talebi', async (req, res) => {
    const { email } = req.auth;
    try {
        // Apply the new values only to matching rows in kiralamalar.
        const result = await pool.query(
            `UPDATE kiralamalar SET status = 'pickup_requested', pickup_attempts = COALESCE(pickup_attempts, 0) + 1, pickup_rejected_at = NULL, delay_rejection_prior_id = NULL
             WHERE id = $1 AND kullanici_email = $2 AND payment_status IN ('paid','demo_paid') AND COALESCE(pickup_attempts, 0) < 3
             AND NOT EXISTS (SELECT 1 FROM kiralamalar previous
                 WHERE previous.arac_id = kiralamalar.arac_id AND previous.id <> kiralamalar.id
                   AND previous.status IN ('active','return_requested')
                   AND COALESCE(previous.payment_status,'demo_paid') IN ('paid','demo_paid')
                   AND COALESCE(previous.return_at,previous.rental_end_at,previous.created_at + COALESCE(previous.days,1) * INTERVAL '1 day') <= NOW())
             AND (
                 status IN ('pending_pickup', 'pickup_rejected')
                 OR (status = 'active' AND pickup_rejected_at IS NOT NULL)
             ) RETURNING id`,
            [req.params.id, String(email || '').trim().toLowerCase()]
        );
        if (!result.rowCount) return res.status(409).json({ hata: 'Teslim alma talebi oluşturulamadı.' });
        res.json({ mesaj: 'Teslim alma talebi gönderildi.' });
    } catch (err) { res.status(500).json({ hata: 'Teslim alma talebi kaydedilemedi.' }); }
});

// Allow the customer to withdraw a pickup request while it is still awaiting approval.
app.put('/api/kiralamalar/:id/teslim-alma-talebi/iptal', async (req, res) => {
    const { email } = req.auth;
    try {
        // Apply the new values only to matching rows in kiralamalar.
        const result = await pool.query(
            `UPDATE kiralamalar SET status = 'pending_pickup'
             WHERE id = $1 AND kullanici_email = $2 AND status = 'pickup_requested' RETURNING id`,
            [req.params.id, String(email || '').trim().toLowerCase()]
        );
        if (!result.rowCount) return res.status(409).json({ hata: 'Bekleyen teslim alma talebi iptal edilemedi.' });
        res.json({ mesaj: 'Teslim alma talebi iptal edildi.' });
    } catch (err) { res.status(500).json({ hata: 'Teslim alma talebi iptal edilemedi.' }); }
});

// A manager must confirm a return before the handover is complete.
app.post('/api/kiralamalar/:id/teslim-etme-talebi', async (req, res) => {
    const { email } = req.auth;
    try {
        // Apply the new values only to matching rows in kiralamalar.
        const result = await pool.query(
            `UPDATE kiralamalar AS k SET status = 'return_requested', return_requested_at = NOW()
             WHERE id = $1 AND kullanici_email = $2 AND (
                 status = 'active'
                 OR (status = 'pickup_requested' AND COALESCE(payment_status, '') IN ('demo_paid','paid') AND COALESCE(pickup_at, created_at) <= NOW()
                     AND NOT ${delayCancellation.eligible})
             ) RETURNING id, return_requested_at`,
            [req.params.id, String(email || '').trim().toLowerCase()]
        );
        if (!result.rowCount) return res.status(409).json({ hata: 'İade talebi oluşturulamadı.' });
        await notifyUser(email, 'Araç iade bildiriminiz alındı', 'Yönetici onayı bekleniyor.', rentalRoute(result.rows[0].id),
            { sourceKey: 'return-request-' + result.rows[0].id + '-' + new Date(result.rows[0].return_requested_at).getTime(), titleEn: 'Your vehicle return was received', bodyEn: 'Waiting for approval.' })
            .catch(error => console.warn('Rental notification could not be saved'));
        res.json({ mesaj: 'İade talebi gönderildi.' });
    } catch (err) { res.status(500).json({ hata: 'İade talebi kaydedilemedi.' }); }
});

// Withdraw a pending return request while the vehicle is still in use.
app.put('/api/kiralamalar/:id/teslim-etme-talebi/iptal', async (req, res) => {
    const { email } = req.auth;
    try {
        const result = await pool.query(`UPDATE kiralamalar SET status = 'active', return_requested_at = NULL WHERE id = $1 AND kullanici_email = $2 AND status = 'return_requested' RETURNING id`, [req.params.id, String(email || '').trim().toLowerCase()]);
        if (!result.rowCount) return res.status(409).json({ hata: 'Bekleyen iade talebi iptal edilemedi.' });
        res.json({ mesaj: 'İade talebi iptal edildi.' });
    } catch (err) { res.status(500).json({ hata: 'İade talebi iptal edilemedi.' }); }
});

// Restrict the pending pickup and return queues to the administration panel.
// Load handover and cancellation queues or look up a rental by reference.
app.get('/api/onaylar', async (req, res) => {
    try {
        // Search all statuses, including bookings outside the recent approval history.
        if (req.query.reference !== undefined) {
            const value = req.query.reference;
            const reference = typeof value === 'string' ? value.trim().toUpperCase() : '';
            if (!/^JR-[0-9]{6,19}$/.test(reference)) return res.status(400).json({hata:'JR-000001 biçiminde bir numara girin.'});
            try {
                // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
                const match = await pool.query(
                    `SELECT k.rental_reference AS "rentalReference", k.status, k.pickup_at, k.return_at,
                            a.marka, a.model, CONCAT_WS(' ',u.ad,u.soyad) AS musteri_adi
                     FROM public.kiralamalar k JOIN public.araclar a ON a.id=k.arac_id
                     LEFT JOIN public.kullanicilar u ON lower(u.email)=lower(k.kullanici_email)
                     WHERE k.rental_reference=$1`, [reference]);
                if (!match.rowCount) return res.status(404).json({hata:'Kiralama bulunamadı.'});
                return res.json(match.rows[0]);
            } catch (error) {
                if (error.code === '42703') return res.status(503).json({hata:'Kiralama numaraları henüz etkinleştirilmedi.'});
                throw error;
            }
        }

        const { historyId = '', historyName = '' } = req.query;
        if (typeof historyId !== 'string' || typeof historyName !== 'string' ||
            historyId.length > 32 || historyName.length > 120) return res.sendStatus(400);
        const [pending, history, activeRentals] = await Promise.all([
            pool.query(`${handover.handovers} SELECT ${handover.fields}, ${delayCancellation.eligible} AS "freeCancelEligible", a.time_zone, k.id, to_jsonb(k)->>'rental_reference' AS "rentalReference", CASE WHEN k.status='failed' THEN 'pickup_requested' ELSE k.status END AS status, k.days, k.kullanici_email, k.payment_status, k.pickup_at, k.return_at, a.marka, a.model, a.plaka, a.yil,
                   CONCAT_WS(' ', u.ad, u.soyad) AS musteri_adi
                FROM kiralamalar k JOIN araclar a ON a.id = k.arac_id
                LEFT JOIN kullanicilar u ON LOWER(u.email) = LOWER(k.kullanici_email)
                WHERE k.status IN ('pickup_requested', 'return_requested', 'cancel_requested','failed') ORDER BY k.created_at DESC`),
            pool.query(`SELECT h.*, to_jsonb(r)->>'rental_reference' AS "rentalReference", CONCAT_WS(' ', u.ad, u.soyad) AS musteri_adi, r.days AS rental_days, r.iade_durumu, r.pickup_at AS rental_pickup_at, r.return_at, r.rental_end_at, r.return_requested_at
                FROM kiralama_islem_gecmisi h LEFT JOIN kullanicilar u ON LOWER(u.email) = LOWER(h.kullanici_email)
                LEFT JOIN kiralamalar r ON r.id = h.rental_id
                WHERE ($1::text = '' OR h.rental_id::text = $1 OR upper(to_jsonb(r)->>'rental_reference') = $1)
                  AND ($2::text = '' OR strpos(lower(translate(COALESCE(NULLIF(trim(CONCAT_WS(' ',u.ad,u.soyad)),''),h.kullanici_email),'İIı','iii')), $2) > 0)
                ORDER BY h.created_at DESC LIMIT 300`, [historyId.trim().toUpperCase(), historyName.trim().replace(/[İIı]/g,'i').toLowerCase()]),
            pool.query(`${handover.handovers} SELECT ${handover.fields}, a.time_zone, k.id, to_jsonb(k)->>'rental_reference' AS "rentalReference", k.status, k.days, k.kullanici_email, k.pickup_at, k.return_at, k.rental_end_at, k.return_requested_at, k.pickup_rejected_at, k.return_rejected_at, a.marka, a.model,
                   CONCAT_WS(' ', u.ad, u.soyad) AS musteri_adi
                FROM kiralamalar k JOIN araclar a ON a.id = k.arac_id
                LEFT JOIN kullanicilar u ON LOWER(u.email) = LOWER(k.kullanici_email)
                WHERE k.status IN ('active','return_requested') OR k.id IN (SELECT next_id FROM handovers WHERE reported OR due <= NOW())
                   OR (k.status = 'pickup_requested' AND COALESCE(k.payment_status, '') IN ('demo_paid','paid') AND COALESCE(k.pickup_at, k.created_at) <= NOW() AND NOT ${delayCancellation.eligible})
                ORDER BY k.pickup_at ASC`)
        ]);
        res.json({ pending: pending.rows, history: history.rows, activeRentals: activeRentals.rows });
    } catch (err) { res.status(500).json({ hata: 'Onay talepleri alınamadı.' }); }
});

// Remove the selected action from the administrator's history list.
app.delete('/api/kiralama-islem-gecmisi/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ hata: 'Geçersiz geçmiş kaydı.' });
    try {
        const result = await pool.query('DELETE FROM kiralama_islem_gecmisi WHERE id = $1 RETURNING id', [id]);
        if (!result.rowCount) return res.status(404).json({ hata: 'Geçmiş kaydı bulunamadı.' });
        res.json({ mesaj: 'Geçmiş kaydı silindi.' });
    } catch (err) { res.status(500).json({ hata: 'Geçmiş kaydı silinemedi.' }); }
});

// Lock the rental row until the transaction finishes applying the manager's decision.
// Validate the decision type and the current status before changing the rental.
app.post('/api/kiralamalar/:id/onay', async (req, res) => {
    const { type, approved, iade_durumu } = req.body;
    if (!/^\d+$/.test(String(req.params.id)) || !['pickup', 'return', 'cancel'].includes(type) || typeof approved !== 'boolean') {
        return res.status(400).json({ hata: '\u0047e\u00e7ersiz onay iste\u011fi.' });
    }

    const expectedStatus = type === 'cancel' ? 'cancel_requested' : type === 'return' ? 'return_requested' : 'pickup_requested';
    const client = await pool.connect();
    try {
        // Lock the booking before checking its status to prevent competing approvals.
        await client.query('BEGIN');
        // Read booking times, agreed amounts, handover states and cancellation details using the conditions for this request.
        const rentalResult = await client.query(
            'SELECT arac_id, payment_status, status, pickup_at, return_at, rental_end_at, cancel_previous_status, pickup_attempts FROM kiralamalar WHERE id = $1 FOR UPDATE',
            [req.params.id]
        );
        if (!rentalResult.rowCount) throw Object.assign(new Error('Kiralama kayd\u0131 bulunamad\u0131.'), { status: 404 });
        const rental = rentalResult.rows[0];
        // Reject a stale decision if another request has already changed this booking.
        if (rental.status !== expectedStatus && !(type === 'pickup' && !approved && rental.status === 'failed')) throw Object.assign(new Error('Talep art\u0131k beklemede de\u011fil.'), { status: 409 });
        if (type === 'pickup' && approved && (process.env.NODE_ENV !== 'development' || !['demo_paid','paid'].includes(rental.payment_status))) {
            throw Object.assign(new Error('\u00d6deme ba\u015far\u0131s\u0131z oldu\u011fu i\u00e7in onay verilemez.'), { status: 409 });
        }

        // Lock the vehicle before checking whether another driver is still using it.
        await client.query('SELECT id FROM araclar WHERE id = $1 FOR UPDATE', [rental.arac_id]);
        if (type === 'pickup' && approved) {
            const startAt = rental.pickup_at || new Date();
            const endAt = rental.return_at || rental.rental_end_at;
            const conflict = await client.query(handover.pickupConflict, [rental.arac_id, req.params.id, startAt, endAt]);
            if (conflict.rows[0].reserved) throw Object.assign(new Error('Car already rented'), { status: 409 });
        }

        let delayPrior = null;
        if (type === 'pickup' && !approved && req.body.reason === 'previous_return_pending') {
            const check = await client.query(delayCancellation.rejectReason, [req.params.id]);
            delayPrior = check.rows[0]?.prior;
            if (!delayPrior) throw Object.assign(new Error('Önceki iade gecikmesi doğrulanamadı.'), { status: 409 });
        }

        let nextStatus;
        if (type === 'pickup') {
            nextStatus = rental.payment_status === 'failed' ? 'pickup_denied' : approved ? 'active'
                : delayPrior ? 'pickup_rejected'
                : Number(rental.pickup_attempts || 0) >= 3 ? 'pickup_denied' : 'pickup_rejected';
        } else if (type === 'return') {
            nextStatus = approved ? 'completed' : 'active';
        } else {
            nextStatus = approved ? 'cancelled' : (rental.cancel_previous_status || 'pending_pickup');
        }

        // Handle the next customer's delay entitlement while confirming the previous return.
        if (type === 'return' && approved) {
            await client.query(delayCancellation.preserve, [req.params.id, rental.arac_id]);
        }
        // Save the decision and the resulting rental state in the same transaction.
        const changed = await client.query([
            "UPDATE kiralamalar SET status = $1,",
            "iade_durumu = CASE WHEN $2 THEN $3 ELSE iade_durumu END,",
            "delay_prior_id = CASE WHEN $4 AND $10::int IS NULL THEN NULL ELSE delay_prior_id END,",
            "delay_rejection_prior_id = CASE WHEN $4 OR $9 THEN $10::int ELSE delay_rejection_prior_id END,",
            "pickup_rejected_at = CASE WHEN $4 THEN NOW() WHEN $9 THEN NULL ELSE pickup_rejected_at END,",
            "return_rejected_at = CASE WHEN $5 THEN NOW() ELSE return_rejected_at END,",
            "cancel_previous_status = CASE WHEN $6 THEN NULL ELSE cancel_previous_status END",
            "WHERE id = $7 AND status = $8 RETURNING id, arac_id, kullanici_email, status"
        ].join(' '), [
            nextStatus, type === 'return' && approved, iade_durumu || 'saglam',
            type === 'pickup' && !approved, type === 'return' && !approved,
            type === 'cancel', req.params.id, rental.status, type === 'pickup' && approved, delayPrior
        ]);
        if (!changed.rowCount) throw Object.assign(new Error('Talep art\u0131k beklemede de\u011fil.'), { status: 409 });

        if (type === 'pickup' && approved) {
            const end = rental.return_at || rental.rental_end_at;
            if (end && new Date(end).getTime() <= Date.now()) {
                throw Object.assign(new Error('Rezervasyon süresi doldu. Teslim onaylanamaz.'), { status: 409 });
            }
            await client.query(delayCancellation.recordPickup, [req.params.id]);
        }
        if (type === 'return' && approved) {
            await client.query('UPDATE araclar SET kiralama_sayisi = COALESCE(kiralama_sayisi, 0) + 1 WHERE id = $1', [rental.arac_id]);
        }
        await client.query([
            "INSERT INTO kiralama_islem_gecmisi (rental_id, kullanici_email, marka, model, type, approved, status)",
            "SELECT k.id, k.kullanici_email, a.marka, a.model, $2, $3, $4",
            "FROM kiralamalar k JOIN araclar a ON a.id = k.arac_id WHERE k.id = $1"
        ].join(' '), [req.params.id, type, approved, nextStatus]);
        // Finish the decision before notifying the customer of the outcome.
        await client.query('COMMIT');

        const updateText = type === 'return'
            ? (approved ? 'İadeniz onaylandı. Kiralama tamamlandı.' : 'İadeniz reddedildi. Kiralama devam ediyor.')
            : type === 'pickup'
                ? (approved ? 'Alış talebiniz onaylandı.' : 'Alış talebiniz reddedildi.')
                : (approved ? 'Kiralama iptal talebiniz onaylandı.' : 'Kiralama iptal talebiniz reddedildi.');
        const translated = {
            pickup: approved ? 'Your vehicle pickup was approved.' : 'Your vehicle pickup request was declined.',
            return: approved ? 'Your return was approved. The rental is complete.' : 'Your return was declined. The rental is still active.',
            cancel: approved ? 'Your cancellation request was approved.' : 'Your cancellation request was declined.',
        };
        const id = changed.rows[0].id;
        if (type === 'return' && approved) {
            void notifyFollowingDriver(id).catch(() => console.warn('Return update could not be sent'));
        }
        const sourceKey = type + (approved ? '-approved-' : '-rejected-') + id
            + (approved ? '' : '-' + Date.now());
        await notifyUser(changed.rows[0].kullanici_email, updateText, '', rentalRoute(id),
            { sourceKey, titleEn: translated[type] }).catch(error => console.warn('Rental notification could not be saved'));
        res.json({ mesaj: approved ? 'Talep onayland\u0131.' : 'Talep reddedildi.', status: nextStatus });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => { });
        console.error('Rental approval action failed:');
        const message = err.status === 409
            ? (err.message === 'Car already rented' ? 'Se\u00e7ilen saatlerde ba\u015fka bir kiralama var.' : err.message)
            : err.status === 404 ? err.message : 'Onay i\u015flemi kaydedilemedi; sunucu g\u00fcnl\u00fc\u011f\u00fcn\u00fc kontrol edin.';
        res.status(err.status || 500).json({ hata: message });
    } finally {
        client.release();
    }
});


// Convert upload and validation errors into HTTP responses without exposing internal details.
app.use((err, req, res, next) => {
    if (res.headersSent) return res.end();
    const status = err instanceof multer.MulterError ? 413 : [400,413,415].includes(err.status) ? err.status : 500;
    res.status(status).json({ hata: 'İşlem tamamlanamadı.' });
});
