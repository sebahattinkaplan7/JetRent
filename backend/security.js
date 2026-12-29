const { randomBytes, randomInt, createHmac, timingSafeEqual } = require('node:crypto');
const bcrypt = require('bcrypt');
const minute = 60000;
const otpMinutes = 5;
// Use the same email format for lookups and verification keys.
const normalized = v => typeof v === 'string' ? v.trim().toLowerCase() : '';
// Check the email syntax and length before starting authentication.
const valid = email => email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email);
const sessionStore = require('./session-store');
const {adminAction,audit} = require('./admin-audit');
const origins = new Set((process.env.WEB_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean));
const production = process.env.NODE_ENV === 'production';
const local = new Set(['localhost', '127.0.0.1', '[::1]', ...Object.values(require('os').networkInterfaces()).flat().map(i => i.address)]);
// Compare the request origin with the addresses allowed in this environment.
function allowed(origin) {
    if (!origin) return true;
    try {
        const url = new URL(origin);
        return url.origin === origin && (origins.has(origin) && (!production || url.protocol === 'https:')
            || !production && /^https?:$/.test(url.protocol) && local.has(url.hostname));
    } catch { return false; }
}

// Register the routes and middleware used by this module.
function install(app, pool, send, { mode = process.env.SESSION_STORE || 'memory', factorEnv = process.env, replyFloorMs = 0, verifyMail, log = record => console.info(JSON.stringify(record)) } = {}) {
    const sessions = sessionStore(pool, mode);
    const verifyFactor = require('./admin-totp').adminFactor(pool,mode,factorEnv);
    // Track active administrator pages so a reload can replace the old page safely.
    const pages = new Map();
    const limits = new Map(), codes = new Map();
    setInterval(() => {
        for (const map of [limits, codes, pages]) {
            for (const [key, item] of map) if (item.until <= Date.now()) map.delete(key);
        }
    }, minute).unref();
    // Count attempts within a time window and stop requests over the limit.
    function take(key, max, duration) {
        let item = limits.get(key);
        if (!item || item.until <= Date.now()) {
            item = { until: Date.now() + duration, count: 0 };
            limits.set(key, item);
        }
        return ++item.count <= max;
    }
    // Send the rate-limit response without processing another attempt.
    const limited = res => res.status(429).json({ hata: 'Çok fazla deneme. Lütfen daha sonra tekrar deneyin.' });
    // Stop the request when the required authorization is missing.
    const deny = res => res.status(401).json({ hata: 'Oturum geçersiz. Tekrar giriş yapın.' });
    app.disable('x-powered-by');
    app.enable('case sensitive routing');
    if (process.env.TRUST_LOOPBACK_PROXY === 'true') app.set('trust proxy', 'loopback');
    // Set browser security headers and require a secure connection in production.
    app.use((req, res, next) => {
        res.set({
            'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
            'X-Frame-Options': 'SAMEORIGIN',
            'Content-Security-Policy': "object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
        });
        if (production && !req.secure) return res.sendStatus(403);
        if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
        if (!allowed(req.get('Origin'))) return res.sendStatus(403);
        if (!take('requests:'+req.ip, 1500, minute)) return limited(res);
        next();
    });
    // Allow cross-origin reads only for approved sites and limit the size of JSON bodies.
    app.use(require('cors')({ origin: (origin, done) => done(null, allowed(origin)) }));
    app.use(require('express').json({ limit: '100kb' }));
    // Serve the panel logo separately from protected administrator pages.
    app.get('/yonetici-logo.png', (_req,res)=>res.sendFile(require('path').join(__dirname,'email-assets','jetrent.png')));
    const sections = {admin:'araclar',kampanya:'kampanyalar',onay:'onaylar'};
    for (const [file,section] of Object.entries(sections)) {
        app.get('/'+file+'.html', (_req,res)=>res.redirect('/yonetici.html#'+section));
    }
    // Publish uploaded images and sign-in assets while keeping panel HTML behind the session check.
    app.use('/uploads', require('express').static(require('path').join(__dirname, '../storage/uploads'), { dotfiles: 'deny' }));
    app.use(require('express').static(require('path').join(__dirname, '../admin/public'), { dotfiles: 'deny' }));
    // Prevent caching of account responses and reject arrays where a request object is expected.
    app.use((req,res,next) => {
        res.set('Cache-Control', 'no-store');
        if (req.body == null) req.body = {};
        if (Array.isArray(req.body)) return res.sendStatus(400);
        next();
    });

    // Use a fallback password hash so an unknown email still incurs a password check.
    const dummy = bcrypt.hashSync(randomBytes(24).toString('hex'), 12);
    // Report a failed sign-in without revealing which credential was wrong.
    const loginFailed = res => res.status(401).json({ hata:'Yönetici giriş bilgileri doğrulanamadı. E-posta ve şifrenizi kontrol edin.' });
    // Check the administrator password and start the email challenge for this login attempt.
    app.post('/admin-login', async (req, res) => {
        const email = normalized(req.body.email), password = req.body.sifre;
        audit(res,'login',valid(email) ? email : null,log);
        if (!take('admin-ip:'+req.ip, 15, 15*minute)) return limited(res);
        if (!valid(email) || typeof password !== 'string' || !password || Buffer.byteLength(password)>72) return loginFailed(res);
        if (verifyFactor && req.body.totp === undefined) {
            return res.status(401).json({totpRequired:true,hata:'Doğrulama uygulamanızdaki 6 haneli kodu girin.'});
        }
        if (!take('admin:'+email, 5, 15*minute)) return limited(res);
        // Look up the administrator and check the password even when a fallback hash is needed.
        const { rows: [user] } = await pool.query("SELECT email, ad, soyad, sifre FROM kullanicilar WHERE lower(email)=$1 AND rol='admin'", [email]);
        const ok = await bcrypt.compare(password, user?.sifre || dummy);
        if (!user?.sifre || !ok) return loginFailed(res);
        if (verifyFactor && !await verifyFactor(email,req.body.totp)) return loginFailed(res);
        limits.delete('admin:'+email);
        const failures = limits.get('admin-tries:'+email);
        if (failures?.count >= 3 && failures.until > Date.now()) return limited(res);
        if (!take('admin-mail:'+email,1,minute) || !take('admin-sends:'+email,5,15*minute)) return limited(res);
        const id = randomBytes(32).toString('base64url');
        const key = 'admin:'+email;
        // Generate a six-digit email code and bind it to the new administrator challenge.
        const code = String(randomInt(100000,1000000));
        const entry = {email,id,mac:digest(email,'admin',id,code),until:Date.now()+otpMinutes*minute};
        const previous = codes.get(key);
        if (previous) codes.delete(previous.id);
        codes.set(key,entry);
        try {
            await send(email,code,user.ad,'TR',otpMinutes,'admin');
        } catch {
            if (codes.get(key) === entry) codes.delete(key);
            return res.status(503).json({hata:'Kod gönderilemedi. Bir dakika sonra tekrar giriş yapın.'});
        }
        if (codes.get(key) !== entry || entry.until <= Date.now()) return deny(res);
        codes.set(id,entry);
        return res.json({challengeId:id,emailRequired:true});
    });

    // Match the administrator's code to the login attempt that requested it.
    app.post('/admin-verify',async (req,res)=>{
        const {challengeId,kod}=req.body;
        const entry=typeof challengeId==='string' && /^[A-Za-z0-9_-]{43}$/.test(challengeId)
            ? codes.get(challengeId) : null;
        audit(res,'login.verify',entry?.email,log);
        if (!take('admin-verify-ip:'+req.ip,30,15*minute)) return limited(res);
        // Return the same challenge error for an invalid or expired administrator code.
        const invalid=()=>res.status(401).json({hata:'Kod geçersiz veya süresi doldu.'});
        if (!entry || entry.until<=Date.now() || codes.get('admin:'+entry.email)!==entry) return invalid();
        const {email}=entry;
        const attempts='admin-tries:'+email;
        if (!take(attempts,3,15*minute)) return limited(res);
        if (typeof kod!=='string' || !/^\d{6}$/.test(kod) ||
            !timingSafeEqual(entry.mac,digest(email,'admin',challengeId,kod))) {
            if (limits.get(attempts).count>=3) {
                codes.delete(challengeId);
                codes.delete('admin:'+email);
                return limited(res);
            }
            return invalid();
        }
        // Consume before the first await, so concurrent submissions cannot both succeed.
        codes.delete(challengeId);
        codes.delete('admin:'+email);
        limits.delete(attempts);
        // Verify that the account still has the administrator role before creating its session.
        const {rows:[user]}=await pool.query("SELECT email, ad, soyad FROM kullanicilar WHERE lower(email)=$1 AND rol='admin'",[email]);
        if (!user) return deny(res);
        res.json({...await sessions.issue(email,true,true),email,ad:user.ad,soyad:user.soyad,rol:'admin'});
    });

    // Bind each code to its email, purpose and unique challenge with an HMAC.
    const digest = (email, purpose, salt, code) => createHmac('sha256', process.env.OTP_SECRET)
        .update(JSON.stringify([email,purpose,salt,code])).digest();
    let mailUnavailableUntil = 0;
    let mailCheckedUntil = 0, mailCheck;
    // Probe the service without a recipient. Share a short-lived result across both account states.
    async function mailReady() {
        if (mailUnavailableUntil > Date.now()) return false;
        if (!verifyMail || mailCheckedUntil > Date.now()) return true;
        if (!mailCheck) {
            mailCheck = Promise.resolve().then(verifyMail).then(() => {
                mailCheckedUntil = Date.now() + minute;
                return true;
            }, () => {
                mailUnavailableUntil = Date.now() + minute;
                return false;
            }).finally(() => { mailCheck = null; });
        }
        return mailCheck;
    }
    // Prepare an email challenge for either registration or sign-in.
    function request(purpose) {
        // Return a handler that keeps login and registration challenges in separate namespaces.
        return async (req,res) => {
            const email = normalized(req.body.email);
            const { ad, soyad, telefon } = req.body;
            if (!valid(email) || (purpose === 'signup' && (![ad,soyad,telefon].every(v =>
                typeof v === 'string' && v.trim() && v.length <= 100 && !/[<>\x00-\x1f]/.test(v)) || telefon.length>32))) {
                return res.status(400).json({ hata:'Geçersiz bilgi.' });
            }
            if (!take('send:'+req.ip,30,15*minute) || !take('cool:'+email,1,minute)
                || !take('mail:'+email,5,15*minute)) return limited(res);
            const failures = limits.get('tries:'+email);
            if (failures?.count >= 3 && failures.until > Date.now()) return limited(res);
            const key = purpose+':'+email;
            codes.delete(key);
            // Only the local evaluation launcher may disclose a missing customer to its own UI.
            const localLogin = purpose === 'login' && process.env.NODE_ENV === 'development'
                && process.env.JETRENT_LOCAL_EVALUATION === 'true'
                && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
                && ['http://127.0.0.1:8080','http://localhost:8080'].includes(req.get('Origin'))
                && !req.get('Forwarded') && !req.get('X-Forwarded-For');
            const { rows: [user] } = await pool.query('SELECT ad FROM kullanicilar WHERE lower(email)=$1',[email]);
            if (localLogin && !user) return res.status(404).json({code:'CUSTOMER_NOT_REGISTERED'});
            // Generate four digits for the customer and store a challenge-specific digest.
            const code = String(randomInt(1000,10000));
            const salt = randomBytes(16).toString('hex');
            const eligible = purpose === 'signup' ? !user : !!user;
            // Keep the same neutral reply for both account states. Hide normal SMTP latency.
            const floor = !localLogin && replyFloorMs ? new Promise(resolve => setTimeout(resolve, replyFloorMs)) : null;
            const entry = { salt, mac:digest(email,purpose,salt,code), eligible:false, until:Date.now()+otpMinutes*minute, ad, soyad, telefon };
            codes.set(key,entry);
            const ready = await mailReady();
            // Delivery must not extend the public response time for a registered address.
            async function deliver() {
                if (!eligible || !ready || codes.get(key) !== entry || entry.until <= Date.now()) return;
                try {
                    await send(email,code,purpose === 'signup' ? ad : user?.ad,req.body.dil,otpMinutes);
                    // Never revive an expired, superseded or locked code.
                    if (codes.get(key) === entry && entry.until > Date.now()) entry.eligible = true;
                } catch (error) {
                    // A rejected recipient must look like any other unverified challenge.
                    entry.eligible = false;
                    const kind = ['EAUTH','ECONNECTION','ETIMEDOUT','ESOCKET','EDNS','EENVELOPE','EMESSAGE'].includes(error?.code) ? error.code : 'SMTP';
                    const status = Number.isInteger(error?.responseCode) && error.responseCode >= 400 && error.responseCode <= 599 ? error.responseCode : null;
                    console.warn('OTP delivery failed',kind,status);
                    // With a service probe, only its recipient-independent result may change the public status.
                    if (!verifyMail && ['EAUTH','ECONNECTION','ETIMEDOUT','ESOCKET','EDNS'].includes(kind)) mailUnavailableUntil = Date.now()+minute;
                }
            }
            const delivery = deliver();
            if (floor) await floor;
            else await delivery;
            if (!ready || (localLogin ? !entry.eligible : mailUnavailableUntil > Date.now())) {
                if (codes.get(key) === entry) codes.delete(key);
                return res.status(503).json({hata:'Doğrulama e-postası gönderilemedi. Bir dakika sonra tekrar deneyin.'});
            }
            if (localLogin) return res.json({code:'LOGIN_CODE_SENT'});
            const english = req.body.dil === 'EN';
            const notice = purpose === 'login'
                ? (english ? 'If your email address is registered, a verification code will be sent. If you do not have an account, please create one.' : 'E-posta adresiniz sistemde kayıtlıysa doğrulama kodu gönderilecektir. Henüz hesabınız yoksa hesap oluşturun.')
                : (english ? 'If this address can be used for a new account, a verification code will be sent.'
                    : 'Bu adresle yeni hesap oluşturulabiliyorsa doğrulama kodu gönderilecektir.');
            return res.json({ mesaj: notice });
        };
    }
    // Request a registration code for the new customer's email.
    app.post('/kayit-ol', request('signup'));
    // Start the returning customer's email sign-in flow.
    app.post('/kod-gonder', request('login'));
    // Check registration and login codes separately so one cannot authorize the other.
    // Match the submitted code with its email, purpose and expiration time.
    app.post('/kod-dogrula', async (req,res) => {
        const email = normalized(req.body.email);
        const { purpose, kod } = req.body;
        // Return a consistent error for an invalid or expired customer code.
        const fail = () => res.status(400).json({ hata:'Kod yanlış veya süresi doldu.' });
        if (!take('verify:'+req.ip,60,15*minute)) return limited(res);
        if (!valid(email) || !['signup','login'].includes(purpose) || typeof kod !== 'string' || !/^\d{4}$/.test(kod)) return fail();
        const key = purpose+':'+email, item = codes.get(key);
        if (!item || item.until <= Date.now()) return fail();
        // Count failed attempts across challenges for the same email address.
        const attempts = 'tries:'+email;
        const previous = limits.get(attempts);
        const failures = previous?.until > Date.now() ? previous.count : 0;
        if (failures >= 3) { codes.delete(key); return fail(); }
        // Compare the digests in constant time and reject codes issued for an ineligible request.
        if (!timingSafeEqual(item.mac,digest(email,purpose,item.salt,kod)) || !item.eligible) {
            // Keep the failure count across resends and time-window boundaries.
            limits.set(attempts, { count: failures+1, until: Date.now()+15*minute });
            if (failures+1 >= 3) {
                codes.delete('signup:'+email);
                codes.delete('login:'+email);
            }
            return fail();
        }
        // Consume both codes before any database work can yield to a second submission.
        codes.delete('signup:'+email);
        codes.delete('login:'+email);
        limits.delete(attempts);
        // Create the verified customer or look up the existing profile before issuing a session.
        const result = purpose === 'signup'
            ? await pool.query("INSERT INTO kullanicilar(ad,soyad,telefon,email,rol) SELECT $1,$2,$3,$4,'user' WHERE NOT EXISTS (SELECT 1 FROM kullanicilar WHERE lower(email)=$4::varchar) RETURNING ad,soyad,telefon", [item.ad,item.soyad,item.telefon,email])
            : await pool.query('SELECT ad,soyad,telefon FROM kullanicilar WHERE lower(email)=$1',[email]);
        if (result.rows.length !== 1) return fail();
        res.json({ mesaj:'Başarılı', ...result.rows[0], email, ...await sessions.issue(email) });
    });

    const open = /^\/api\/(araclar|katalog|harita-araclar|populer-araclar|kampanyalar|rezervasyonlar|map-place|map-tiles(-carto)?\/.+)\/?$/;
    const privileged = /^\/api\/(admin\/(?:session|araclar|panel\/(?:admin|kampanya|onay))|onaylar|arac-ekle|arac-sil\/[^/]+|kampanya-ekle|(?:kupon-)?kampanya-sil\/[^/]+|kiralama-islem-gecmisi\/[^/]+|kiralamalar\/[^/]+\/onay)\/?$/;
    // Authenticate protected requests and enforce separate customer and administrator permissions.
    app.use(async (req,res,next) => {
        if (['GET','HEAD'].includes(req.method) && open.test(req.path)) return next();
        const token = /^Bearer ([\w-]{43})$/.exec(req.get('Authorization') || '')?.[1];
        const session = await sessions.find(token);
        const action = adminAction(req.path);
        if (privileged.test(req.path) || (session?.admin && action === 'logout')) {
            audit(res,action || 'unknown',session?.email,log);
        }
        if (!session) return deny(res);
        // Revoke the caller's session on logout before processing protected actions.
        if (/^\/logout\/?$/.test(req.path) && req.method === 'POST') {
            pages.delete(sessions.digest(token));
            await sessions.revoke(token);
            return res.sendStatus(204);
        }
        if (/^\/api\/kiralamalar\/?$/.test(req.path) && req.method === 'POST' && !take('rent:'+session.email,10,minute)) return limited(res);
        if (!take('account:'+session.email,240,minute)) return limited(res);
        if (privileged.test(req.path)) {
            if (!session.admin) return res.sendStatus(403);
            if (!session.mfa) { await sessions.revoke(token); return deny(res); }
            // Recheck the database role so a revoked administrator cannot rely on an old token.
            const role = await pool.query("SELECT 1 FROM kullanicilar WHERE lower(email)=$1 AND rol='admin'",[session.email]);
            if (role.rowCount !== 1) { await sessions.revoke(token); return deny(res); }
        } else if (session.admin || !/^\/(?:profil-guncelle|api\/(?:favoriler|bildirimler|push-token|kiralamalar|payments|kampanya-dogrula|web-push-key|web-push-subscription)(?:\/.*)?)\/?$/.test(req.path)) return res.sendStatus(403);
        if ([req.body.email,req.query.email].some(v => v !== undefined && normalized(v) !== session.email)) return res.sendStatus(403);
        // Track the panel page associated with the current administrator session.
        if (req.path === '/api/admin/session' && req.method === 'POST') {
            const {page,closing} = req.body;
            if (typeof page !== 'string' || !/^[a-f0-9]{32}$/.test(page)) return res.sendStatus(400);
            const key = sessions.digest(token);
            if (closing === true) {
                const entry = pages.get(key);
                if (entry?.page === page && !entry.closing) {
                    entry.closing = true;
                    // A reload registers a different page before this grace period ends.
                    setTimeout(async () => {
                        if (pages.get(key) !== entry) return;
                        pages.delete(key);
                        try { await sessions.revokeId(key); }
                        catch { log({event:'jetrent.admin',action:'session.close.failed'}); }
                    },15000).unref();
                }
                return res.sendStatus(204);
            }
            if (pages.get(key)?.closing && pages.get(key).page === page) return deny(res);
            // Renew the active administrator session only after the page checks pass.
            const renewed = await sessions.renewAdmin(token);
            if (!renewed) return deny(res);
            pages.delete(key);
            pages.set(sessions.digest(renewed.token || token), {page,until:renewed.expiresAt});
            return res.json(renewed);
        }
        // Serve protected panel markup only after the session and role checks pass.
        if (req.path.startsWith('/api/admin/panel/') && req.method==='GET') {
            const file = req.path.slice('/api/admin/panel/'.length);
            if (!Object.hasOwn(sections,file)) return res.sendStatus(404);
            return res.sendFile(require('path').join(__dirname,'../admin/panels',file+'.html'));
        }
        req.auth = Object.freeze({ email:session.email, admin:session.admin });
        next();
    });
}
module.exports = install;
