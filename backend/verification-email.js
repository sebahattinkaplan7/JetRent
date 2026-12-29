const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const logo = readFileSync(join(__dirname, 'email-assets', 'jetrent.png'));
const logoId = 'jetrent-logo@jetrent.invalid';

// Keep separate instructions for registration, customer login and administrator sign-in.
const copy = {
    tr: {
        subject: 'JetRent | E-posta Doğrulama',
        heading: 'E-posta Doğrulama',
        hello: 'Merhaba',
        intro: 'İşleminizi tamamlamak için aşağıdaki doğrulama kodunu girin.',
        label: 'DOĞRULAMA KODUNUZ',
        // Describe how long the verification code stays valid.
        validity: minutes => `Kod oluşturulduğu andan itibaren ${minutes} dakika geçerlidir.`,
        security: 'Güvenliğiniz bizim için önemli.',
        warning: 'Doğrulama kodunuzu hiç kimseyle paylaşmayın. JetRent ekibi sizden hiçbir zaman doğrulama kodunuzu istemez.',
        unexpected: 'Bu işlemi siz gerçekleştirmediyseniz kodu kullanmayın. Bu e-postayı dikkate almayabilirsiniz.',
        regards: 'Saygılarımızla,',
        team: 'JetRent Ekibi',
        automatic: 'Bu e-posta otomatik olarak oluşturulmuştur.',
        rights: 'Tüm hakları saklıdır.',
    },
    en: {
        subject: 'JetRent | Email Verification',
        heading: 'Email Verification',
        hello: 'Hello',
        intro: 'Enter the verification code below to complete your request.',
        label: 'YOUR VERIFICATION CODE',
        // Describe how long the verification code stays valid.
        validity: minutes => `This code is valid for ${minutes} minutes from the time it was generated.`,
        security: 'Your security matters to us.',
        warning: 'Never share your verification code with anyone. The JetRent team will never ask you for this code.',
        unexpected: 'If you didn’t request this code, don’t use it. You can ignore this email.',
        regards: 'Best regards,',
        team: 'The JetRent Team',
        automatic: 'This email was generated automatically.',
        rights: 'All rights reserved.',
    },
};

// Encode dynamic email text so it cannot introduce HTML elements.
function escapeHtml(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return value.replace(/[&<>"']/g, c => entities[c]);
}

// Build the localized message and its sign-in or registration instructions.
function verificationEmail({ name, code, language, minutes, purpose }) {
    const admin = purpose === 'admin';
    if (typeof code !== 'string' || !(admin ? /^\d{6}$/ : /^\d{4}$/).test(code) || !Number.isSafeInteger(minutes) || minutes < 1) {
        throw new Error('Invalid verification message parameters');
    }
    const lang = typeof language === 'string' && language.toLowerCase() === 'en' ? 'en' : 'tr';
    const t = admin ? { ...copy.tr, subject: 'JetRent | Yönetici girişi',
        intro: 'Yönetici paneline girişinizi tamamlamak için bu kodu yalnızca JetRent yönetici ekranında kullanın.' } : copy[lang];
    const firstName = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 100) : '';
    const greeting = t.hello + (firstName ? ' ' + firstName : '') + ',';
    const validity = t.validity(minutes);
    const copyright = `© ${new Date().getFullYear()} JetRent. ${t.rights}`;
    const text = [greeting, t.intro, code, validity, t.security + '\n' + t.warning,
        t.unexpected, t.regards + '\n' + t.team, t.automatic + '\n' + copyright].join('\n\n');
    const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
    const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f6fd;font-family:Arial,Helvetica,sans-serif;color:#20314e;">
<table ${table} width="100%" bgcolor="#f1f6fd" style="width:100%;">
<tr><td align="center" style="padding:24px 10px;">
<!--[if mso]><table ${table} width="560"><tr><td><![endif]-->
<table ${table} width="100%" bgcolor="#ffffff" style="width:100%;max-width:560px;table-layout:fixed;border-radius:18px;border:1px solid #dce7f6;">
<tr><td style="padding:24px 6% 20px;border-bottom:1px solid #e3edf9;">
  <table ${table}><tr>
    <td width="56" valign="middle"><img src="cid:${logoId}" width="48" height="42" alt="" style="display:block;border:0;"></td>
    <td valign="middle" style="font:bold 22px Arial,Helvetica,sans-serif;letter-spacing:1px;color:#090b0f;">JET<span style="color:#007aff;">RENT</span></td>
  </tr></table>
</td></tr>
<tr><td style="padding:26px 6% 0;font:16px/24px Arial,Helvetica,sans-serif;color:#354d6b;overflow-wrap:anywhere;word-wrap:break-word;">
  <h1 style="margin:0 0 20px;font:bold 24px/30px Arial,Helvetica,sans-serif;color:#142d54;">${t.heading}</h1>
  <p style="margin:0 0 6px;font-weight:bold;">${escapeHtml(greeting)}</p>
  <p style="margin:0 0 20px;">${t.intro}</p>
  <table ${table} width="100%" bgcolor="#edf5ff" style="width:100%;border:1px solid #d0e4ff;border-radius:14px;">
    <tr><td align="center" style="padding:20px 8px 4px;font:bold 12px/18px Arial,Helvetica,sans-serif;color:#245da7;letter-spacing:1px;">${t.label}</td></tr>
    <tr><td align="center" dir="ltr" style="padding:0 0 6px 8px;font:bold 42px/54px Arial,Helvetica,sans-serif;color:#134fc4;letter-spacing:8px;white-space:nowrap;"><span style="-webkit-user-select:all;user-select:all;">${code}</span></td></tr>
    <tr><td align="center" style="padding:0 14px 20px;font:14px/20px Arial,Helvetica,sans-serif;color:#385878;">${validity}</td></tr>
  </table>
  <p style="margin:24px 0 6px;font:bold 15px/22px Arial,Helvetica,sans-serif;color:#142d54;">${t.security}</p>
  <p style="margin:0 0 12px;font:14px/21px Arial,Helvetica,sans-serif;">${t.warning}</p>
  <p style="margin:0 0 22px;font:14px/21px Arial,Helvetica,sans-serif;">${t.unexpected}</p>
  <p style="margin:0 0 24px;font:15px/22px Arial,Helvetica,sans-serif;">${t.regards}<br><strong style="color:#174e9c;">${t.team}</strong></p>
</td></tr>
<tr><td align="center" style="padding:18px 6%;border-top:1px solid #e3edf9;font:12px/19px Arial,Helvetica,sans-serif;color:#56708e;">
  ${t.automatic}<br>${copyright}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
    return {
        subject: t.subject, text, html,
        attachments: [{ filename:'jetrent.png', content:logo, contentType:'image/png', cid:logoId, contentDisposition:'inline' }],
    };
}

module.exports = { verificationEmail };
