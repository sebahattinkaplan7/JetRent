const test = require('node:test');
const assert = require('node:assert/strict');
const { rentalStatus } = require('../../shared/core/rental-status');

const now = 1800000000000;
// Format the value for display in the approval panel.
function display(status, extra = {}, start = now, lang = 'TR') {
  return rentalStatus({ status, paymentStatus: 'paid', ...extra }, start, now, lang);
}

// Check that the clock alone cannot confirm pickup.
test('time passing does not imply pick-up approval', () => {
  for (const start of [now + 1, now, now - 1]) {
    const pending = display('pickup_requested', {}, start);
    assert.equal(pending.tone, 'waiting');
    assert.equal(pending.step, start > now ? 0 : 1);
    assert.equal(pending.title, 'Alış onayı bekleniyor');
  }
  assert.equal(display('active', {}, now + 1).tone, 'scheduled');
  assert.equal(display('active').tone, 'active');
});

// Keep pending handovers separate from final decisions.
test('requests are distinct from final decisions', () => {
  assert.equal(display('cancel_requested').tone, 'waiting');
  assert.equal(display('cancelled').tone, 'alert');
  assert.deepEqual(display('return_requested').stages, ['Rezervasyon', 'Aktif kiralama', 'Teslim onayı', 'Tamamlandı']);
  assert.equal(display('return_requested').step, 2);
  assert.equal(display('completed').step, 3);
  assert.equal(display('return_requested', {returnRejectedAt: now - 1}).tone, 'returning');
  assert.equal(display('active', {returnRejectedAt: now}).title, 'İade reddedildi');
  assert.equal(display('active', {pickupRejectedAt: now}).title, 'Alış onaylanmadı');
});

// Prevent completed or failed operations from appearing as normal rental progress.
test('terminal errors do not display normal progress', () => {
  assert.deepEqual(display('pickup_rejected', {pickupAttempts: 3}).stages, []);
  assert.deepEqual(display('active', {paymentStatus: 'failed'}).stages, []);
  assert.deepEqual(display('expired').stages, []);
  assert.deepEqual(display('unknown').stages, []);
  assert.equal(display('return_requested', {}, now, 'en').title, 'Return approval pending');
});

// Keep delayed customers eligible for the correct pickup state after their scheduled time.
test('late handover keeps paid pickups waiting past their start time', () => {
  for (const status of ['pending_pickup', 'pickup_requested', 'pickup_rejected']) {
    const state = display(status, { freeCancelEligible: true, pickupAttempts: 3 }, now - 600000);
    assert.equal(state.tone, 'waiting');
    assert.equal(state.step, 0);
    assert.match(state.note, /Ücretsiz iptal/);
  }
});
