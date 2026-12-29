const {createHmac, timingSafeEqual} = require('node:crypto');

// Convert a Base32 authenticator secret into bytes.
function decode(value) {
    // 160 random bits in canonical, unpadded Base32.
    if (typeof value !== 'string' || !/^[A-Z2-7]{32}$/.test(value)) throw Error('Invalid admin MFA configuration');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0, acc = 0;
    const bytes = [];
    for (const char of value) {
        acc = (acc << 5) | alphabet.indexOf(char);
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((acc >>> bits) & 255);
        }
    }
    return Buffer.from(bytes);
}

// Calculate the one-time authenticator code for a specific time step.
function codeAt(key, step) {
    const input = Buffer.alloc(8);
    input.writeBigUInt64BE(BigInt(step));
    const mac = createHmac('sha1',key).update(input).digest();
    const value = mac.readUInt32BE(mac[19] & 15) & 0x7fffffff;
    return String(value % 1000000).padStart(6,'0');
}

// Configure the optional second factor and check its setup before accepting logins.
function adminFactor(pool, mode, env = process.env) {
    // Leave the extra factor disabled unless it has been explicitly configured.
    if (!env.ADMIN_TOTP_ENABLED || env.ADMIN_TOTP_ENABLED === 'false') return null;
    if (env.ADMIN_TOTP_ENABLED !== 'true' || (env.NODE_ENV === 'production' && mode !== 'postgres')) {
        throw Error('Invalid admin MFA configuration');
    }
    let entries;
    try { entries = Object.entries(JSON.parse(env.ADMIN_TOTP_KEYS)); }
    catch { throw Error('Invalid admin MFA configuration'); }
    const keys = new Map(), used = new Map();
    if (!entries.length || new Set(entries.map(([,v])=>v)).size !== entries.length) throw Error('Missing or duplicate admin MFA key');
    for (const [email,value] of entries) {
        if (!email.includes('@') || email !== email.trim().toLowerCase()) throw Error('Invalid admin MFA account');
        keys.set(email,decode(value));
    }
    // Compare the supplied authenticator code with allowed time steps and reject repeated use.
    return async (email, code) => {
        if (!keys.has(email) || typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
        const now = Math.floor(Date.now()/30000);
        let matched = -1;
        for (const step of [now-1,now,now+1]) {
            if (timingSafeEqual(Buffer.from(code),Buffer.from(codeAt(keys.get(email),step)))) matched=step;
        }
        if (matched < 0) return false;
        if (mode === 'postgres') {
            // Accept a database-backed code only if its time step is newer than the last accepted one.
            const result = await pool.query(
                `INSERT INTO public.jetrent_admin_totp AS t (email,last_step) VALUES($1,$2)
                 ON CONFLICT(email) DO UPDATE SET last_step=EXCLUDED.last_step
                 WHERE t.last_step < EXCLUDED.last_step`, [email,matched]);
            return result.rowCount === 1;
        }
        if (matched <= (used.get(email) ?? -1)) return false;
        used.set(email,matched);
        return true;
    };
}
module.exports = {adminFactor, codeAt};
