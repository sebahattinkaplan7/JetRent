'use strict';

// Define the start and end expressions once so booking checks use the same deadlines.
const start = 'COALESCE(pickup_at, created_at)';
const end = "COALESCE(return_at, rental_end_at, created_at + COALESCE(days, 1) * INTERVAL '1 day')";
const paid = "COALESCE(payment_status,'demo_paid') IN ('demo_paid','paid')";
const held = "status IN ('active','return_requested')";
const reserved = "(status IN ('pending_pickup','pickup_requested','active','return_requested','cancel_requested') OR (status = 'pickup_rejected' AND COALESCE(pickup_attempts, 0) < 3))";
const overdue = `(${held} AND ${end} <= NOW())`;
// The server-issued receipt survives inbox dismissal. It never changes a rental deadline.
const delayKey = 'handover-report-';

// Expose the occupied periods needed by the calendar without returning account details.
const availability = `
    SELECT arac_id AS "carId", status, ${start} AS pickup_at, ${end} AS return_at
    FROM kiralamalar
    WHERE ${reserved} AND ${paid} AND (${held} OR ${end} > NOW())`;

// Test whether another reservation or an overdue vehicle blocks the requested interval.
const conflict = `
    SELECT EXISTS (
        SELECT 1 FROM kiralamalar
        WHERE (arac_id = $1 OR kullanici_email = $4) AND ${paid} AND ${reserved}
          AND (${overdue} OR (${start} < TO_TIMESTAMP($3 / 1000.0)
               AND ${end} > TO_TIMESTAMP($2 / 1000.0)))
    ) AS reserved`;

// Check whether a previous driver still holds this vehicle at pickup time.
const pickupConflict = `
    SELECT EXISTS (
        SELECT 1 FROM kiralamalar
        WHERE arac_id = $1 AND id <> $2 AND ${paid} AND ${reserved}
          AND (${overdue} OR (${held} AND ${start} <= NOW() AND ${start} < $3::timestamptz)
               OR (${start} < $4::timestamptz AND ${end} > $3::timestamptz))
    ) AS reserved`;

// Pair each handover with the following booking so warnings reach the right driver.
const handovers = `
    WITH bookings AS (
        SELECT id, arac_id, kullanici_email, status, ${start} AS begins, ${end} AS due
        FROM kiralamalar WHERE ${paid} AND ${reserved} AND (${held} OR ${end} > NOW())
    ), handovers AS (
        SELECT prior.id, prior.arac_id, prior.kullanici_email, prior.due,
               prior.status, following.id AS next_id, following.begins AS next_pickup,
               following.kullanici_email AS next_email, following.status AS next_status,
               EXISTS (SELECT 1 FROM app_notifications n
                       WHERE n.email = lower(prior.kullanici_email)
                         AND n.source_key = '${delayKey}' || prior.id) AS reported
        FROM bookings prior
        LEFT JOIN LATERAL (
            SELECT b.* FROM bookings b
            WHERE b.arac_id = prior.arac_id AND b.id <> prior.id
              AND b.begins > prior.begins
              AND b.status IN ('pending_pickup','pickup_requested','cancel_requested')
              AND b.begins <= GREATEST(prior.due, NOW()) + INTERVAL '2 hours'
            ORDER BY b.begins, b.id LIMIT 1
        ) following ON TRUE
        WHERE prior.status IN ('active','return_requested') AND prior.begins <= NOW()
    )`;

// Select the handover details used by the rental and approval views.
const fields = `
    EXISTS (SELECT 1 FROM handovers h WHERE h.id = k.id AND h.reported) AS "delayReported",
    (SELECT h.next_pickup FROM handovers h WHERE h.id = k.id) AS "nextPickupAt",
    EXISTS (SELECT 1 FROM handovers h WHERE h.next_id = k.id
            AND (h.reported OR h.due <= NOW())) AS "pickupAtRisk"`;

// Record that a driver has reported a delay for this handover.
const report = `
    WITH own AS (
        SELECT id, kullanici_email FROM kiralamalar
        WHERE id = $1 AND lower(kullanici_email) = $2 AND status = 'active'
          AND ${paid} AND ${start} <= NOW()
        FOR UPDATE
    )
    INSERT INTO app_notifications(email, title, body, route, source_key, title_en, body_en)
    SELECT $2, 'Gecikme bildiriminiz alındı', 'İade saatiniz değişmedi. Aracı getirdiğinizde iadeyi bildirin.',
           $3, '${delayKey}' || own.id, 'Delay reported', 'Your return time is unchanged. Report the return when you arrive.'
    FROM own
    ON CONFLICT (email, source_key) WHERE source_key IS NOT NULL DO NOTHING RETURNING id`;

// Find handovers that may prevent the next customer from collecting a vehicle.
const risks = `${handovers}
    SELECT h.*, NOW() AS clock, CONCAT_WS(' ', a.marka, a.model) AS vehicle
    FROM handovers h JOIN araclar a ON a.id = h.arac_id
    WHERE h.next_id IS NOT NULL AND ($1::int IS NULL OR h.id = $1) AND (h.reported OR h.due <= NOW() + INTERVAL '1 hour')`;

// Identify delays that are no longer blocking the next booking.
const resolved = `
    SELECT upcoming.kullanici_email AS email, upcoming.id
    FROM kiralamalar prior
    JOIN kiralamalar upcoming ON upcoming.arac_id = prior.arac_id AND upcoming.id <> prior.id
    JOIN app_notifications warning ON warning.email = lower(upcoming.kullanici_email)
      AND warning.source_key = 'handover-risk-' || prior.id || '-' || upcoming.id
    WHERE prior.id = $1 AND prior.status = 'completed'
      AND upcoming.status IN ('pending_pickup','pickup_requested')
      AND COALESCE(upcoming.return_at, upcoming.rental_end_at) > NOW()
      AND NOT EXISTS (
          SELECT 1 FROM kiralamalar
          WHERE arac_id = prior.arac_id AND id <> upcoming.id AND ${paid} AND ${overdue}
      )`;

// Build the messages needed when a late return affects the next driver.
function alerts(row) {
    const remaining = new Date(row.due).getTime() - new Date(row.clock).getTime();
    const late = remaining <= 0;
    const key = row.id + '-' + row.next_id;
    const events = [];
    if (row.status === 'active' && !row.reported && remaining > 15 * 60000 && remaining <= 3600000) {
        events.push({ id: row.id, email: row.kullanici_email, key: 'handover-hour-' + key,
            title: 'Aracınızdan sonra rezervasyon var', titleEn: 'Another booking follows yours',
            body: 'İadeye bir saatten az kaldı. Lütfen zamanında getirin. Gecikecekseniz Kiralamalarım üzerinden bildirin.',
            bodyEn: 'Your return is due within an hour. Please return on time or report a delay in My rentals.' });
    }
    if ((late || row.reported) && row.next_status !== 'cancel_requested') {
        events.push({ id: row.next_id, email: row.next_email, key: 'handover-risk-' + key,
            title: 'Araç tesliminde gecikme riski', titleEn: 'Possible pickup delay',
            body: 'Rezervasyonunuz korunuyor. Aracı almaya gitmeden önce teslim durumunu kontrol edin ve destekle iletişime geçin.',
            bodyEn: 'Your reservation is protected. Please check pickup status and contact support before travelling.' });
    }
    return events;
}

module.exports = { availability, conflict, pickupConflict, handovers, fields, delayKey, report, risks, resolved, alerts };
