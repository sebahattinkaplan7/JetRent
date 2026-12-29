const { randomBytes } = require('node:crypto');
const webPush = require('web-push');

// Prepare the web push routes and delivery functions for this database.
module.exports = function createNotificationPush(pool) {
    let settingsPromise;
    // Load or initialize the keys used to identify this push sender.
    async function settings() {
        if (!settingsPromise) {
            // Share key initialization between concurrent requests.
            settingsPromise = (async () => {
                // Create storage for web push configuration shared by the server if the local installation is missing it.
                await pool.query(`CREATE TABLE IF NOT EXISTS notification_push_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL,
                    private_key TEXT NOT NULL, grant_secret TEXT NOT NULL
                )`);
                // Create storage for browser subscriptions for web notifications if the local installation is missing it.
                await pool.query(`CREATE TABLE IF NOT EXISTS web_push_subscriptions (
                    endpoint TEXT PRIMARY KEY, email TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
                    language TEXT NOT NULL DEFAULT 'tr'
                )`);
                await pool.query('CREATE INDEX IF NOT EXISTS web_push_subscriptions_email_idx ON web_push_subscriptions(email)');
                let { rows } = await pool.query('SELECT public_key, private_key, grant_secret FROM notification_push_settings WHERE id = 1');
                if (!rows.length) {
                    const keys = webPush.generateVAPIDKeys();
                    // Store web push configuration shared by the server using parameters for the supplied values.
                    await pool.query(`INSERT INTO notification_push_settings(id, public_key, private_key, grant_secret)
                        VALUES (1, $1, $2, $3) ON CONFLICT (id) DO NOTHING`,
                        [keys.publicKey, keys.privateKey, randomBytes(32).toString('base64url')]);
                    ({ rows } = await pool.query('SELECT public_key, private_key, grant_secret FROM notification_push_settings WHERE id = 1'));
                }
                return rows[0];
            })().catch(error => { settingsPromise = undefined; throw error; });
        }
        return settingsPromise;
    }

    // Resolve the signed-in account before changing a subscription.
    function authorizedEmail(req) { return req.auth?.email || ""; }

    // Check the notification destination before allowing an outbound request.
    function allowedEndpoint(value) {
        if (typeof value !== 'string' || value.length > 2048) return false;
        try {
            const url = new URL(value);
            if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/') return false;
            return url.hostname === 'fcm.googleapis.com'
                || /^web\.push\.apple\.com$|^[a-z0-9-]+\.push\.apple\.com$/.test(url.hostname)
                || /^[a-z0-9-]+\.push\.services\.mozilla\.com$/.test(url.hostname)
                || url.hostname === 'updates.push.services.mozilla.com'
                || /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname);
        } catch { return false; }
    }

    // Register the routes and middleware used by this module.
    function install(app) {
        // Return the public key the browser needs to create a push subscription.
        app.get('/api/web-push-key', async (req, res) => {
            try {
                if (!await authorizedEmail(req)) return res.status(401).json({ hata: 'Bildirim ayarı için tekrar giriş yapın.' });
                const config = await settings();
                return res.json({ publicKey: config.public_key });
            } catch { return res.status(503).json({ hata: 'Cihaz bildirimleri şu anda kullanılamıyor.' }); }
        });

        // Save the validated browser subscription for the signed-in customer.
        app.post('/api/web-push-subscription', async (req, res) => {
            try {
                const email = await authorizedEmail(req);
                if (!email) return res.status(401).json({ hata: 'Bildirim ayarı için tekrar giriş yapın.' });
                const { endpoint, keys } = req.body?.subscription || {};
                if (!allowedEndpoint(endpoint) || !/^[A-Za-z0-9_-]{87}=?$/.test(keys?.p256dh || '') || !/^[A-Za-z0-9_-]{22}={0,2}$/.test(keys?.auth || '')) {
                    return res.status(400).json({ hata: 'Geçerli tarayıcı bildirim bilgisi gerekli.' });
                }
                // Store browser subscriptions for web notifications using parameters for the supplied values.
                await pool.query(`INSERT INTO web_push_subscriptions (endpoint, email, p256dh, auth, language)
                    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (endpoint) DO UPDATE SET
                    email = EXCLUDED.email, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, language = EXCLUDED.language`,
                    [endpoint, email, keys.p256dh, keys.auth, req.body.language === 'en' ? 'en' : 'tr']);
                return res.json({ ok: true });
            } catch { return res.status(503).json({ hata: 'Cihaz bildirimi kaydedilemedi.' }); }
        });

        // Remove a browser subscription belonging to the current account.
        app.delete('/api/web-push-subscription', async (req, res) => {
            try {
                const email = await authorizedEmail(req);
                if (!email) return res.status(401).json({ hata: 'Bildirim ayarı için tekrar giriş yapın.' });
                await pool.query('DELETE FROM web_push_subscriptions WHERE email = $1 AND endpoint = $2', [email, String(req.body?.endpoint || '')]);
                return res.json({ ok: true });
            } catch { return res.status(503).json({ hata: 'Cihaz bildirimi kapatılamadı.' }); }
        });
    }

    // Deliver the notification to the selected subscriptions.
    async function send(email, message) {
        const config = await settings();
        const { rows } = await pool.query(
            email ? 'SELECT * FROM web_push_subscriptions WHERE email = $1' : 'SELECT * FROM web_push_subscriptions',
            email ? [email] : [],
        );
        for (let index = 0; index < rows.length; index += 20) {
            // Process a batch of subscriptions independently so one failure does not stop the others.
            await Promise.allSettled(rows.slice(index, index + 20).map(async row => {
                if (!allowedEndpoint(row.endpoint)) return;
                const payload = {
                    ...message,
                    title: row.language === 'en' ? message.titleEn || message.title : message.title,
                    body: row.language === 'en' ? message.bodyEn || message.body : message.body,
                };
                try {
                    await webPush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
                        JSON.stringify(payload), {
                            TTL: 3600, timeout: 8000,
                            vapidDetails: {
                                subject: process.env.JETRENT_WEB_PUSH_SUBJECT || ('mailto:' + process.env.SMTP_USER),
                                publicKey: config.public_key, privateKey: config.private_key,
                            },
                        });
                } catch (error) {
                    if (error.statusCode === 404 || error.statusCode === 410) {
                        // Remove subscriptions that the push service no longer recognizes.
                        await pool.query('DELETE FROM web_push_subscriptions WHERE endpoint = $1 AND email = $2', [row.endpoint, row.email]);
                    } else {
                        console.warn('Web Push delivery failed:', error.statusCode || error.code || error.name);
                    }
                }
            }));
        }
    }

    return { install, authorizedEmail, send };
};
