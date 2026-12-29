// The token is returned to the client once. Only its SHA-256 digest is persisted.
const {randomBytes, createHash} = require('node:crypto');
// Hash the token with SHA-256 so stored sessions can be located without keeping the raw token.
const digest = token => createHash('sha256').update(token).digest('hex');

// Choose the in-memory or PostgreSQL implementation for session operations.
function sessionStore(pool, mode = process.env.SESSION_STORE || 'memory') {
    if (!['memory','postgres'].includes(mode)) throw Error('Invalid SESSION_STORE');
    const memory = mode === 'memory' ? new Map() : null;
    if (memory) {
        setInterval(() => {
            const now = Date.now();
            for (const [id, session] of memory) if (session.until <= now) memory.delete(id);
        }, 60000).unref();
    }
    // Give the browser the session token and keep only its digest in the session record.
    async function issue(email, admin = false, mfa = false) {
        const token = randomBytes(32).toString('base64url');
        const id = digest(token);
        const minutes = admin ? 30 : 1440;
        let expiresAt;
        if (memory) {
            expiresAt = Date.now() + minutes * 60000;
            memory.set(id, {email,admin,mfa,until:expiresAt});
        } else {
            // Persist the digest and expiry while keeping the original token out of the database.
            const result = await pool.query(
                `INSERT INTO public.jetrent_sessions(token_hash,email,is_admin,expires_at,admin_mfa)
                 VALUES ($1,$2,$3,now() + $4::integer * interval '1 minute',$5)
                 RETURNING expires_at`, [id,email,admin,minutes,mfa]);
            expiresAt = result.rows[0].expires_at.getTime();
        }
        return {token,expiresAt};
    }
    // Look up the session using the token digest and check that it is still valid.
    async function find(token) {
        if (!token) return null;
        const id = digest(token);
        if (memory) {
            const session = memory.get(id);
            return session && session.until > Date.now() ? session : null;
        }
        // Find a matching token that has neither expired nor been revoked.
        const {rows} = await pool.query(
            `SELECT s.email, s.is_admin AS admin, s.admin_mfa AS mfa FROM public.jetrent_sessions s
             WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at > now()
               AND EXISTS (SELECT 1 FROM public.kullanicilar u WHERE lower(u.email)=s.email)`, [id]);
        return rows[0] || null;
    }
    // PostgreSQL limits each individual admin token to 30 minutes.
    // Replace it atomically near expiry without changing the schema or grants.
    // Extend a valid administrator session when it is due for renewal.
    async function renewAdmin(token) {
        const id = digest(token);
        if (memory) {
            const record = memory.get(id);
            if (!record?.admin || !record.mfa || record.until <= Date.now()) return null;
            record.until = Date.now() + 30 * 60000;
            return {expiresAt:record.until};
        }
        const next = randomBytes(32).toString('base64url');
        // Rotate the eligible administrator token with one database statement.
        const {rows} = await pool.query(
            `WITH old AS (
                UPDATE public.jetrent_sessions SET revoked_at=now()
                 WHERE token_hash=$1 AND is_admin AND admin_mfa AND revoked_at IS NULL
                   AND expires_at > now() AND expires_at <= now()+interval '10 minutes'
                 RETURNING email
            )
            INSERT INTO public.jetrent_sessions(token_hash,email,is_admin,admin_mfa,expires_at)
            SELECT $2,email,true,true,now()+interval '30 minutes' FROM old
            RETURNING expires_at`,[id,digest(next)]);
        if (rows.length) return {token:next,expiresAt:rows[0].expires_at.getTime()};
        // Check whether the current administrator token can still be used without rotation.
        const active = await pool.query(
            'SELECT expires_at FROM public.jetrent_sessions WHERE token_hash=$1 AND is_admin AND admin_mfa AND revoked_at IS NULL AND expires_at>now()',[id]);
        return active.rows.length ? {expiresAt:active.rows[0].expires_at.getTime()} : null;
    }
    // Invalidate the stored session identified by its internal key.
    async function revokeId(id) {
        if (memory) memory.delete(id);
        else await pool.query(
            'UPDATE public.jetrent_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL',[id]);
    }
    return {issue,find,renewAdmin,digest,revokeId,revoke:token=>revokeId(digest(token))};
}
module.exports = sessionStore;
