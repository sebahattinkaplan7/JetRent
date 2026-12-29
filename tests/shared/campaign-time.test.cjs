const test = require('node:test');
const assert = require('node:assert/strict');
const { formatCampaignExpiry, activeCouponCampaigns } = require('../../shared/core/campaign-availability');
const coupon = { kampanya_turu: 'kupon', kod: 'TEST', indirim_degeri: 10, bitis_tarihi: '2027-01-01T01:00:00Z' };

// Compare the same calendar value across time zones and interface languages.
test('The device zone determines the local date independently of language', t => {
  const original = process.env.TZ;
  t.after(() => { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; });
  process.env.TZ = 'America/Los_Angeles';
  assert.match(formatCampaignExpiry(coupon, 'tr-TR'), /31.*2026.*17:00/);
  process.env.TZ = 'Europe/London';
  const vehicle = { ...coupon, arac: { time_zone: 'Europe/Istanbul' } };
  assert.match(formatCampaignExpiry(vehicle, 'en-GB'), /01:00 \(local time\)$/);
  assert.match(formatCampaignExpiry({ ...vehicle, bitis_tarihi: '2027-07-01T01:00:00Z' }, 'tr-TR'), /02:00 \(yerel saat\)$/);
  const december = { ...vehicle, bitis_tarihi: '2026-12-20T12:00:00+03:00' };
  process.env.TZ = 'Asia/Nicosia';
  assert.match(formatCampaignExpiry(december, 'tr-TR'), /20.*2026.*11:00 \(yerel saat\)$/);
  process.env.TZ = 'Europe/Istanbul';
  assert.match(formatCampaignExpiry(december, 'tr-TR'), /20.*2026.*12:00 \(yerel saat\)$/);
});

// Test both sides of the exact expiration instant.
test('The coupon expires at exactly one instant', () => {
  const cutoff = Date.parse(coupon.bitis_tarihi);
  assert.equal(activeCouponCampaigns([coupon], cutoff - 1).length, 1);
  assert.equal(activeCouponCampaigns([coupon], cutoff).length, 0);
});
