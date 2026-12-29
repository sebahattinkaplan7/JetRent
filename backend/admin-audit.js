const {createHmac} = require('node:crypto');

// Log only known action names. Never serialize headers, URLs, request bodies or errors.
const actions = [
    [/^\/api\/admin\/session$/, 'session.manage'],
    [/^\/api\/admin\/panel\//, 'panel.read'],
    [/^\/admin-login$/, 'login'],
    [/^\/logout$/, 'logout'],
    [/^\/api\/admin\/araclar$/, 'fleet.read'],
    [/^\/api\/onaylar$/, 'approvals.read'],
    [/^\/api\/arac-ekle$/, 'vehicle.create'],
    [/^\/api\/arac-sil\/[^/]+$/, 'vehicle.delete'],
    [/^\/api\/kampanya-ekle$/, 'campaign.create'],
    [/^\/api\/kampanya-sil\/[^/]+$/, 'campaign.delete'],
    [/^\/api\/kupon-kampanya-sil\/[^/]+$/, 'coupon.delete'],
    [/^\/api\/kiralama-islem-gecmisi\/[^/]+$/, 'history.delete'],
    [/^\/api\/kiralamalar\/[^/]+\/onay$/, 'rental.decision']
];
// Map a protected route to a known audit action without logging raw URLs.
function adminAction(path) {
    return actions.find(([pattern]) => pattern.test(path.replace(/\/$/, '')))?.[1];
}
// Record the outcome of an administrator action without storing credentials.
function audit(res, action, actor, write) {
    const actorId = actor ? createHmac('sha256',process.env.OTP_SECRET)
        .update('admin-audit:'+actor).digest('hex').slice(0,24) : null;
    res.once('finish', () => write({
        time:new Date().toISOString(), event:'jetrent.admin', action, actorId, status:res.statusCode
    }));
}
module.exports = {adminAction,audit};
