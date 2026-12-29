const test = require('node:test');
const assert = require('node:assert/strict');
const { getVehicleAvailability, getVehicleBookings, bookingDayAvailability, firstAvailablePickup } = require('../../shared/core/vehicle-availability');

const car = { id: 58, time_zone: 'Europe/Istanbul', is_rented: true };
const now = Date.parse('2026-12-13T09:00:00Z');
const rental = {
  carId: '58', status: 'active',
  pickup_at: '2026-12-11T21:55:00Z', return_at: '2026-12-13T12:30:00+03:00',
};
// Read the availability state for this test interval.
const status = rows => getVehicleAvailability(car, rows, { now });

// Check the earliest valid start when short gaps cannot fit the minimum rental.
test('first pickup starts at the return minute or skips gaps shorter than six hours', () => {
  // Find the first available pickup in the test calendar.
  const first = rows => firstAvailablePickup(getVehicleBookings(car, rows, now), '2026-12-13', car.time_zone, now);
  const later = { ...rental, pickup_at: '2026-12-13T18:30:00+03:00', return_at: '2026-12-13T21:15:12+03:00' };
  assert.equal(first([rental]), Date.parse(rental.return_at));
  assert.equal(first([later, rental]), Date.parse(rental.return_at));
  assert.equal(first([{ ...later, pickup_at: '2026-12-13T18:29:00+03:00' }, rental]), Date.parse('2026-12-13T21:16:00+03:00'));
  assert.equal(first([later]), now + 60000);
});

test('future pickup starts at midnight and never spills into another day', () => {
  const midnight = Date.parse('2026-12-14T00:00:00+03:00');
  // Find the first available pickup in the test calendar.
  const first = bookings => firstAvailablePickup(bookings, '2026-12-14', car.time_zone, now);
  const hour = 3600000;
  assert.equal(first([{ start: midnight + 6 * hour, end: midnight + 15 * hour }]), midnight);
  const evening = { start: midnight - hour, end: midnight + 22 * hour };
  assert.equal(first([evening]), evening.end);
  assert.equal(first([evening, { start: midnight + 25 * hour, end: midnight + 32 * hour }]), null);
});

test('a rental ending at 12:30 local time matches the partial day in the calendar', () => {
  assert.equal(status([rental]), 'partial');
  const bookings = getVehicleBookings(car, [rental], now);
  assert.equal(bookingDayAvailability(bookings, '2026-12-13', car.time_zone, now), 'partial');
  assert.equal(status([{ ...rental, pickup_at: '2026-12-13T09:15:00Z' }]), 'partial');
  const next = { ...rental, pickup_at: rental.return_at, return_at: '2026-12-14T00:00:00+03:00' };
  assert.equal(status([next, rental]), 'busy');
});

test('date search checks overlaps independently of current occupancy', () => {
  // Evaluate the same booking at different proposed pickup times.
  const search = pickupTime => getVehicleAvailability(car, [rental], {
    now, pickupDate: '2026-12-13', pickupTime, dropoffDate: '2026-12-14', dropoffTime: '11:00',
  });
  assert.equal(search('12:29'), 'busy');
  assert.equal(search('12:30'), 'available');
  assert.equal(status([rental]), 'partial');
});

test('a currently rented vehicle can be available later, unless another booking overlaps', () => {
  const current = { ...rental, return_at: '2026-12-14T09:30:00Z' };
  const range = { now, pickupDate: '2026-12-17', pickupTime: '12:30', dropoffDate: '2026-12-25', dropoffTime: '12:30' };
  const future = { carId: 58, status: 'pending_pickup', pickup_at: '2026-12-20T10:00:00Z', return_at: '2026-12-21T10:00:00Z' };
  assert.equal(status([current]), 'busy');
  assert.equal(getVehicleAvailability(car, [current], range), 'available');
  assert.equal(getVehicleAvailability(car, [current, future], range), 'busy');
  assert.equal(status([current]), 'busy');
});

test('inventory is a fallback only until reservation data arrives', () => {
  assert.equal(status(null), 'busy');
  assert.equal(status([]), 'available');
  assert.equal(status([{ ...rental, carId: 56 }]), 'available');
  assert.equal(getVehicleAvailability({ ...car, is_rented: false }, [rental], { now }), 'partial');
  assert.equal(getVehicleAvailability({ ...car, bookings: [rental] }, null, { now }), 'partial');
});

test('return approval, cancellation and payment states', () => {
  for (const state of ['active', 'return_requested']) {
    assert.equal(status([{ ...rental, status: state, return_at: '2026-12-13T08:00:00Z' }]), 'busy');
  }
  for (const state of ['cancelled', 'returned', 'completed', 'pickup_denied']) {
    assert.equal(status([{ ...rental, status: state }]), 'available');
  }
  assert.equal(status([{ ...rental, status: 'cancel_requested' }]), 'partial');
  assert.equal(status([{ ...rental, paymentStatus: 'failed' }]), 'available');
  assert.equal(status([{ ...rental, paymentStatus: 'succeeded' }]), 'partial');
});
