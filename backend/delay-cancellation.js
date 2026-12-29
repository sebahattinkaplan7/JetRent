'use strict';

// k is the undelivered booking. A notification or a client timestamp is never proof.
// Look for an earlier rental of the same car that still blocks pickup.
const blocker = `SELECT p.id FROM kiralamalar p
    WHERE p.arac_id = k.arac_id AND p.id <> k.id
      AND p.status IN ('active','return_requested')
      AND COALESCE(p.pickup_at,p.created_at) < k.pickup_at
      AND COALESCE(p.return_at,p.rental_end_at,p.created_at + COALESCE(p.days,1)*INTERVAL '1 day') <= NOW()
      AND (k.status <> 'pickup_rejected' OR k.delay_rejection_prior_id = p.id)
    ORDER BY p.pickup_at DESC, p.id DESC LIMIT 1`;

// Use saved delay evidence when a past rejection needs an explanation.
const evidence = `COALESCE(CASE WHEN k.status <> 'pickup_rejected'
    OR k.delay_prior_id=k.delay_rejection_prior_id THEN k.delay_prior_id END,(${blocker}))`;

// Require a waiting customer, a passed pickup time and evidence of a blocked handover.
const eligible = `(k.status IN ('pending_pickup','pickup_requested','pickup_rejected')
    AND k.pickup_at <= NOW() AND k.payment_status IN ('demo_paid','paid')
    AND k.total_price >= 0 AND k.total_price < 'Infinity'::numeric
    AND k.delay_refund IS NULL AND ${evidence} IS NOT NULL)`;

// Look up the prior rental before storing the reason for a rejected pickup.
const rejectReason = `SELECT ${evidence} AS prior FROM kiralamalar k
    WHERE k.id=$1 AND k.status='pickup_requested' AND ${eligible}`;

// Lock the same rental as the administrator first, then recheck the blocking return.
async function cancel(pool, id, email) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Lock the customer booking first so a manager cannot confirm pickup at the same time.
        const own = await client.query(
            'SELECT id FROM kiralamalar WHERE id=$1 AND lower(kullanici_email)=$2 FOR UPDATE', [id, email]);
        if (!own.rowCount) {
            await client.query('ROLLBACK');
            return null;
        }
        // Recheck the previous rental before granting a cancellation without approval.
        const prior = await client.query(`SELECT ${evidence} AS id
            FROM kiralamalar k WHERE k.id=$1 AND ${eligible}`, [id]);
        if (!prior.rows[0]?.id) {
            await client.query('ROLLBACK');
            return null;
        }
        // total_price is the final discounted checkout total including service and provision.
        // Record the amount due back and the payment mode without claiming money was transferred.
        const result = await client.query(`
            UPDATE kiralamalar SET status='cancelled', delay_refund=jsonb_build_object(
                'reason','previous_return_pending', 'priorId',$2::int,
                'amount',total_price, 'currency',currency, 'recordedAt',clock_timestamp(),
                'mode',CASE WHEN payment_status='demo_paid' THEN 'demo' ELSE 'stripe_test' END,
                'status','full_refund_due_simulated', 'moneyMoved',false)
            WHERE id=$1 RETURNING delay_refund`, [id, prior.rows[0].id]);
        // Release the redemption belonging to this rental so the customer can reuse the coupon.
        await client.query(`DELETE FROM kupon_kullanimlari
            WHERE kiralama_id=$1 AND lower(kullanici_email)=$2`, [id,email]);
        await client.query('COMMIT');
        return result.rows[0].delay_refund;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

// Persist the entitlement on the waiting booking before closing the prior rental.
// The return and this grant are committed together, even if the old history is removed.
// Preserve the link to the earlier rental before its return changes the live availability.
const preserve = `UPDATE kiralamalar k SET delay_prior_id=$1
    WHERE k.arac_id=$2 AND k.id<>$1 AND k.delay_prior_id IS NULL
      AND ${eligible} AND (${blocker})=$1`;


// Only the rental portion after discounts is time-based. Never infer a historical
// provision from today's tariff. The original payment remains an immutable receipt.
// Keep the handover record consistent when the manager makes a pickup decision.
const recordPickup = `
    WITH delivery AS (
        SELECT k.id, k.pickup_at, COALESCE(k.return_at,k.rental_end_at) AS due,
               clock_timestamp() AS delivered, k.delay_base AS base, k.currency,
               k.payment_status, k.delay_prior_id AS prior
        FROM kiralamalar k WHERE k.id=$1 AND k.status='active'
    )
    UPDATE kiralamalar r SET delivered_at=d.delivered,
        delay_credit=jsonb_build_object(
            'priorId',d.prior, 'amount',ROUND(d.base * EXTRACT(EPOCH FROM d.delivered-d.pickup_at)
                / NULLIF(EXTRACT(EPOCH FROM d.due-d.pickup_at),0),2),
            'seconds',FLOOR(EXTRACT(EPOCH FROM d.delivered-d.pickup_at)),
            'currency',d.currency,'moneyMoved',false,
            'mode',CASE WHEN d.payment_status='demo_paid' THEN 'demo' ELSE 'stripe_test' END,
            'status',CASE WHEN d.base IS NULL THEN 'manual_review' ELSE 'partial_refund_due_simulated' END)
    FROM delivery d WHERE r.id=d.id AND d.prior IS NOT NULL AND d.delivered>=d.pickup_at
        AND d.delivered<d.due AND r.delay_credit IS NULL
    RETURNING r.delay_credit`;
module.exports = { eligible, rejectReason, preserve, recordPickup, cancel };
