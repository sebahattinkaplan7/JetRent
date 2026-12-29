(() => {
  const TURKISH_CITIES = new Set([
    'adana', 'adiyaman', 'afyonkarahisar', 'agri', 'amasya', 'ankara', 'antalya', 'artvin', 'aydin', 'balikesir', 'bilecik', 'bingol', 'bitlis', 'bolu', 'burdur', 'bursa', 'canakkale', 'cankiri', 'corum', 'denizli', 'diyarbakir', 'edirne', 'elazig', 'erzincan', 'erzurum', 'eskisehir', 'gaziantep', 'giresun', 'gumushane', 'hakkari', 'hatay', 'isparta', 'mersin', 'istanbul', 'izmir', 'kars', 'kastamonu', 'kayseri', 'kirklareli', 'kirsehir', 'kocaeli', 'konya', 'kutahya', 'malatya', 'manisa', 'kahramanmaras', 'mardin', 'mugla', 'mus', 'nevsehir', 'nigde', 'ordu', 'rize', 'sakarya', 'samsun', 'siirt', 'sinop', 'sivas', 'tekirdag', 'tokat', 'trabzon', 'tunceli', 'sanliurfa', 'usak', 'van', 'yozgat', 'zonguldak', 'aksaray', 'bayburt', 'karaman', 'kirikkale', 'batman', 'sirnak', 'bartin', 'ardahan', 'igdir', 'yalova', 'karabuk', 'kilis', 'osmaniye', 'duzce',
  ]);

  // Compare regional names consistently when choosing the vehicle time zone.
  const normalize = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLocaleLowerCase('en').trim();
  // Check that the runtime can format dates in this time zone.
  const validTimeZone = (value) => {
    if (typeof value !== 'string' || !value.trim()) return false;
    try { if (!zoneFormatters.has(value.trim())) zonedParts(0, value.trim()); return true; } catch { return false; }
  };

  /** Resolve the vehicle's IANA zone from its saved zone or known TR/Cyprus location data. */
  // Use the vehicle's local time zone to decide which calendar days a booking occupies.
  function vehicleTimeZone(vehicle) {
    const explicit = vehicle?.timeZone ?? vehicle?.time_zone ?? vehicle?.timezone ?? vehicle?.time_zone_id;
    if (validTimeZone(explicit)) return explicit.trim();
    const location = normalize([vehicle?.country, vehicle?.ulke, vehicle?.sehir, vehicle?.city, vehicle?.ilce, vehicle?.district, vehicle?.acik_adres, vehicle?.address].filter(Boolean).join(' '));
    const lat = Number(vehicle?.latitude ?? vehicle?.lat), lon = Number(vehicle?.longitude ?? vehicle?.lng ?? vehicle?.lon);
    if (/\b(cyprus|kktc|trnc|north cyprus|kibris|lefkosa|nicosia|girne|kyrenia|gazimagusa|magusa|famagusta|guzelyurt|iskele)\b/.test(location)
        || (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 34.4 && lat <= 35.8 && lon >= 32.0 && lon <= 34.8)) return 'Asia/Nicosia';
    const city = normalize(String(vehicle?.sehir ?? vehicle?.city ?? '').split(',')[0]);
    if (/\b(turkey|turkiye)\b/.test(location) || TURKISH_CITIES.has(city)
        || (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 35.7 && lat <= 42.2 && lon >= 25.5 && lon <= 45.0)) return 'Europe/Istanbul';
    if (/\b(united kingdom|great britain|england|scotland|wales|london|manchester|birmingham|edinburgh)\b/.test(location)) return 'Europe/London';
    if (/\b(greece|athens|thessaloniki)\b/.test(location)) return 'Europe/Athens';
    if (/\b(germany|berlin|munich|frankfurt)\b/.test(location)) return 'Europe/Berlin';
    if (/\b(france|paris|lyon|marseille)\b/.test(location)) return 'Europe/Paris';
    if (/\b(united arab emirates|uae|dubai|abu dhabi)\b/.test(location)) return 'Asia/Dubai';
    if (/\b(qatar|doha)\b/.test(location)) return 'Asia/Qatar';
    if (/\b(saudi arabia|riyadh|jeddah)\b/.test(location)) return 'Asia/Riyadh';
    if (/\b(azerbaijan|baku)\b/.test(location)) return 'Asia/Baku';
    if (/\b(georgia|tbilisi)\b/.test(location)) return 'Asia/Tbilisi';
    if (/\b(japan|tokyo|osaka)\b/.test(location)) return 'Asia/Tokyo';
    if (/\b(singapore)\b/.test(location)) return 'Asia/Singapore';
    if (/\b(india|mumbai|delhi|kolkata)\b/.test(location)) return 'Asia/Kolkata';
    if (/\b(thailand|bangkok)\b/.test(location)) return 'Asia/Bangkok';
    if (/\b(australia|sydney|melbourne)\b/.test(location)) return 'Australia/Sydney';
    // Keep old listings usable until their location has an explicit IANA zone.
    return 'Europe/Istanbul';
  }

  const zoneFormatters = new Map();
  // Read the calendar and clock fields in the vehicle's time zone.
  const zonedParts = (instant, zone) => {
    let formatter = zoneFormatters.get(zone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
      zoneFormatters.set(zone, formatter);
    }
    const parts = formatter.formatToParts(new Date(instant));
    return Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  };
  // Build a stable local date key for matching calendar days.
  const zonedDateKey = (instant, zone) => { const p = zonedParts(instant, zone); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; };
  // Convert local clock fields to a timestamp for calendar comparisons.
  const zonedWallEpoch = (date, time, zone) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''), clock = /^(\d{2}):(\d{2})$/.exec(time || '');
    if (!match || !clock) return NaN;
    const [year, month, day, hour, minute] = [+match[1], +match[2], +match[3], +clock[1], +clock[2]], desired = Date.UTC(year, month - 1, day, hour, minute), target = { year, month, day, hour, minute };
    let guess = desired;
    for (let i = 0; i < 4; i++) { const shown = zonedParts(guess, zone), represented = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute); const next = guess + desired - represented; if (next === guess) break; guess = next; }
    const p = zonedParts(guess, zone);
    return p.year === target.year && p.month === target.month && p.day === target.day && p.hour === target.hour && p.minute === target.minute ? guess : NaN;
  };

  const cancelledStatuses = new Set([
    'cancelled', 'canceled', 'cancel', 'cancelled_by_admin', 'canceled_by_admin', 'cancelled_by_user',
    'canceled_by_user', 'cancel_requested_rejected', 'cancellation_approved', 'cancel_approved',
    'iptal_onaylandi', 'iptal_edildi', 'iptal', 'completed', 'expired', 'rejected', 'declined',
    'complete', 'returned', 'tamamlandi', 'pickup_denied',
  ]);
  const ongoingStatuses = new Set(['active', 'return_requested']);
  const MIN_RENTAL_MINUTES = 6 * 60;
  // Read the vehicle identifier from the supported reservation formats.
  const reservationCarId = (item) => item.carId ?? item.car_id ?? item.arac_id ?? item.aracId;
  const RESERVATION_REFRESH_MS = 15000;
  // Extract the public booking intervals used by the availability view.
  const publicReservationRows = (payload) => Array.isArray(payload) ? payload
    : ['reservations', 'rezervasyonlar', 'bookings', 'items', 'data', 'results', 'value', 'list']
      .map((key) => payload?.[key]).find(Array.isArray) ?? null;

  // Refresh reservations when the customer returns to the page.
  function watchReservationSnapshots(read, onRefresh) {
    let request = null;
    let rows = null;
    // Request a fresh reservation list while retaining confirmed data during network errors.
    const refresh = () => {
      if (request) return request;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      request = read(controller.signal)
        .then((payload) => { rows = publicReservationRows(payload) ?? rows; })
        .catch(() => { /* Keep the last confirmed snapshot while offline. */ })
        .then(() => onRefresh(rows, Date.now()))
        .finally(() => { clearTimeout(timeout); request = null; });
      return request;
    };
    // Refresh availability after the user returns to the tab.
    const refreshWhenVisible = () => { if (!document.hidden) void refresh(); };
    window.addEventListener('focus', refreshWhenVisible);
    window.addEventListener('pageshow', event => { if (event.persisted) refreshWhenVisible(); });
    document.addEventListener('visibilitychange', refreshWhenVisible);
    setInterval(refreshWhenVisible, RESERVATION_REFRESH_MS);
    return refresh;
  }

  // Convert a reservation time into a comparable timestamp.
  function reservationTimestamp(value, date, time, fallback, zone) {
    const raw = value ?? (date ? date + 'T' + (time || '00:00') : '');
    if (typeof raw === 'number' || /^\d{12,}$/.test(String(raw))) return Number(raw);
    const wallTime = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(raw));
    const parsed = wallTime
      ? zonedWallEpoch(wallTime[1], wallTime[2], zone) + Number(wallTime[3] || 0) * 1000 + Number((wallTime[4] || '').padEnd(3, '0'))
      : Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : Number(fallback ?? NaN);
  }

  // Match bookings to the current vehicle before checking its calendar.
  function vehicleBookings(car, reservations, now, zone) {
    const id = car.id ?? car.arac_id ?? car.carId ?? car.aracId ?? car.car_id;
    // A successful public snapshot can be empty after a return or cancellation.
    // Embedded inventory records are only a fallback before that snapshot arrives.
    const embedded = reservations == null ? [car.reservations, car.active_reservations, car.bookings, car.kiralamalar]
      .flatMap((items) => Array.isArray(items) ? items : []) : [];
    const related = (reservations ?? []).filter((item) => item && id != null && String(reservationCarId(item)) === String(id));
    const bookings = [...related, ...embedded.filter((item) => item &&
      (reservationCarId(item) == null || String(reservationCarId(item)) === String(id)))];
    return bookings.flatMap((item) => {
      const status = normalize(item.status || item.durum || item.rental_status || item.rentalStatus).replace(/[\s-]+/g, '_');
      const payment = normalize(item.paymentStatus ?? item.payment_status ?? 'demo_paid');
      if (cancelledStatuses.has(status) || (status === 'pickup_rejected' && Number(item.pickupAttempts ?? item.pickup_attempts) >= 3)) return [];
      if (payment && !['demo_paid', 'paid', 'success', 'succeeded'].includes(payment)) return [];
      const start = reservationTimestamp(item.pickupAt ?? item.pickup_at, item.pickup_date ?? item.pickupDate,
        item.pickup_time ?? item.pickupTime, item.rentalStartAt ?? item.rental_start_at, zone);
      const end = reservationTimestamp(item.returnAt ?? item.return_at, item.return_date ?? item.returnDate,
        item.return_time ?? item.returnTime, item.rentalEndAt ?? item.rental_end_at, zone);
      return Number.isFinite(start) && Number.isFinite(end) && start < end && (end > now || ongoingStatuses.has(status))
        ? [{ status, start, end, rentalStartAt: start, rentalEndAt: end, fullDay: Boolean(item.fullDay) }]
        : [];
    });
  }

  // Select the relevant reservations for a single vehicle.
  function getVehicleBookings(car, reservations, now = Date.now()) {
    return vehicleBookings(car, reservations, now, vehicleTimeZone(car));
  }

  // Check whether a vehicle is still held after its expected return.
  const hasOverdueBooking = (bookings, now) => bookings.some(({ end, status }) => ongoingStatuses.has(status) && end <= now);

  // Test the requested time span against the occupied intervals.
  function bookingIntervalConflicts(bookings, start, end, now = Date.now()) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return true;
    return hasOverdueBooking(bookings, now) || bookings.some((booking) => booking.start < end && booking.end > start);
  }

  // Check whether the proposed pickup or return time is blocked.
  function rentalTimeUnavailable(bookings, instant, pickup = null, now = Date.now()) {
    const minimumDuration = MIN_RENTAL_MINUTES * 60000;
    if (pickup === null) return instant <= now || bookingIntervalConflicts(bookings, instant, instant + minimumDuration, now);
    return pickup <= now || instant - pickup < minimumDuration || bookingIntervalConflicts(bookings, pickup, instant, now);
  }

  // Find the earliest free pickup time on the selected local day.
  function firstAvailablePickup(bookings, day, timeZone, now = Date.now()) {
    const midnight = zonedWallEpoch(day, '00:00', timeZone);
    if (!Number.isFinite(midnight) || hasOverdueBooking(bookings, now)) return null;
    let candidate = Math.max(midnight, (Math.floor(now / 60000) + 1) * 60000);
    // The rental may continue into tomorrow, so include bookings beyond midnight.
    for (const { start, end } of [...bookings].sort((a, b) => a.start - b.start)) {
      if (end <= candidate) continue;
      if (candidate + MIN_RENTAL_MINUTES * 60000 <= start) break;
      candidate = Math.ceil(end / 60000) * 60000;
    }
    return zonedDateKey(candidate, timeZone) === day ? candidate : null;
  }

  // Look for a valid minute within the chosen hour.
  function availableRentalMinute(bookings, hourStart, preferredMinute, pickup = null, now = Date.now()) {
    // Check whether the candidate minute is allowed by the booking rules.
    const available = (minute) => !rentalTimeUnavailable(bookings, hourStart + minute * 60000, pickup, now);
    if (available(preferredMinute)) return preferredMinute;
    for (let minute = 0; minute < 60; minute += 1) {
      if (available(minute)) return minute;
    }
    return null;
  }

  // Determine whether the calendar day is full, partly booked or free.
  function bookingDayAvailability(bookings, day, timeZone, now = Date.now()) {
    if (!bookings.length) return 'available';
    if (hasOverdueBooking(bookings, now)) return 'busy';
    const dayStart = zonedWallEpoch(day, '00:00', timeZone);
    const nextDay = new Date(day + 'T00:00:00Z');
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    if (!Number.isFinite(dayStart) || !Number.isFinite(nextDay.getTime())) return 'available';
    const dayEnd = zonedWallEpoch(nextDay.toISOString().slice(0, 10), '00:00', timeZone);
    const availableFrom = day === zonedDateKey(now, timeZone) ? Math.max(dayStart, now) : dayStart;
    const intervals = bookings.filter(({ start, end }) => start < dayEnd && end > availableFrom).sort((a, b) => a.start - b.start);
    let coveredUntil = availableFrom;
    for (const { start, end } of intervals) {
      if (start > coveredUntil) break;
      coveredUntil = Math.max(coveredUntil, end);
      if (coveredUntil >= dayEnd) return 'busy';
    }
    return intervals.length ? 'partial' : 'available';
  }

  // Combine the search interval and booking list into a vehicle availability state.
  function getVehicleAvailability(car, reservations, {
    now = Date.now(), timeZone = vehicleTimeZone(car), pickupDate = '', pickupTime = '', dropoffDate = '', dropoffTime = '',
  } = {}) {
    const bookings = vehicleBookings(car, reservations, now, timeZone);
    // Inventory can arrive first. Once fetched, even an empty reservation list is authoritative.
    if (!bookings.length) {
      return reservations == null && [true, 1, '1', 'true'].includes(car.is_rented) ? 'busy' : 'available';
    }

    const pickup = zonedWallEpoch(pickupDate, pickupTime, timeZone);
    const dropoff = zonedWallEpoch(dropoffDate, dropoffTime, timeZone);
    if (Number.isFinite(pickup) && Number.isFinite(dropoff) && dropoff > pickup) {
      return bookingIntervalConflicts(bookings, pickup, dropoff, now) ? 'busy' : 'available';
    }

    // Without a specific time range, match the detail calendar's day color.
    return bookingDayAvailability(bookings, pickupDate || zonedDateKey(now, timeZone), timeZone, now);
  }

  const availability = { firstAvailablePickup, getVehicleAvailability, getVehicleBookings, bookingDayAvailability, bookingIntervalConflicts, rentalTimeUnavailable, availableRentalMinute, MIN_RENTAL_MINUTES, publicReservationRows, RESERVATION_REFRESH_MS, watchReservationSnapshots, vehicleTimeZone, zonedParts, zonedDateKey, zonedWallEpoch };
  if (typeof module !== 'undefined' && module.exports) module.exports = availability;
  else window.JetRentAvailability = availability;
})();
