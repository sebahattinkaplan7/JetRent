'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const handover = require('../../backend/handover');
const { getVehicleAvailability } = require('../../shared/core/vehicle-availability');
const car = { id: 7, time_zone: 'Europe/Istanbul' };
const now = Date.parse('2026-12-26T12:00:00+03:00');
const row = {
    id: 1, next_id: 2, next_status: 'pending_pickup', status: 'active',
    kullanici_email: 'first@example.invalid', next_email: 'next@example.invalid',
    due: now, next_pickup: now + 600000, clock: now - 3600000, reported: false
};

// Follow two consecutive bookings as the first driver's return time passes.
test('12:00 return with 12:10 pickup: early reminder, report, late handover', () => {
    // Create a repeatable timestamp for the test timeline.
    const at = (minutes, changes = {}) => handover.alerts({ ...row, clock: now + minutes * 60000, ...changes });
    assert.deepEqual(at(-61), []);
    assert.deepEqual(at(-60).map(a => a.id), [1]);
    assert.deepEqual(at(-15), []);
    assert.deepEqual(at(-30, {reported: true}).map(a => a.id), [2]);
    assert.deepEqual(at(0).map(a => a.id), [2]);
    assert.equal(at(0)[0].key, at(20)[0].key);
    assert.deepEqual(at(0, {next_status:'cancel_requested'}), []);
    assert.deepEqual(at(1, {status:'return_requested'}).map(a => a.id), [2]);
    assert(!at(1)[0].body.includes(row.kullanici_email));
});

// Distinguish the impact of an overdue car from a cancellation awaiting approval.
test('overdue returns block future dates, cancellation holds only the booked interval', () => {
    // Evaluate the rental state at the chosen point in time.
    const state = (status, pickupDate, pickupTime) => getVehicleAvailability(car, [{
        carId: 7, status, pickup_at:'2026-12-26T06:00:00+03:00', return_at:'2026-12-26T12:00:00+03:00'
    }], {now:now+1, pickupDate, pickupTime, dropoffDate:pickupDate, dropoffTime:'19:00'});
    for (const status of ['active','return_requested']) {
        assert.equal(state(status,'2026-12-26','12:10'),'busy');
        assert.equal(state(status,'2027-01-02','12:10'),'busy');
    }
    assert.equal(state('completed','2026-12-26','12:10'),'available');
    // Represent a vehicle that is still in the previous customer's possession.
    const held = status => getVehicleAvailability(car, [{carId:7,status,
        pickup_at:'2026-12-27T12:00:00+03:00',return_at:'2026-12-27T18:00:00+03:00'}],
        {now,pickupDate:'2026-12-27',pickupTime:'12:10',dropoffDate:'2026-12-27',dropoffTime:'19:00'});
    assert.equal(held('cancel_requested'),'busy');
    assert.equal(held('cancelled'),'available');
});
