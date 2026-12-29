'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pg = require('../../backend/node_modules/pg');
const delay = require('../../backend/delay-cancellation');

// Run only on a new, empty, disposable PostgreSQL cluster owned by the test.
async function verify(config, directory) {
    assert.equal(config.host, '127.0.0.1');
    assert.match(path.basename(directory), /^\.handover-[a-f0-9]{32}$/);
    const pool = new pg.Pool({ ...config, max: 5 });
    // Run a statement against the disposable database used by the test.
    const sql = (q, args) => pool.query(q, args).then(r => r.rows);
    const email = 'customer@example.invalid';
    // Ask the delay handler to cancel the fixture booking as the test customer.
    const cancel = () => delay.cancel(pool, 2, email);
    // Check whether the test booking qualifies for delay cancellation.
    const eligible = async () => (await sql(`SELECT ${delay.eligible} AS ok FROM kiralamalar k WHERE id=2`))[0].ok;
    try {
        const location = (await sql('SHOW data_directory'))[0].data_directory;
        assert.equal(path.resolve(location), path.resolve(directory, 'cluster'));
        assert.equal((await sql('SELECT count(*) FROM pg_tables WHERE schemaname=\'public\''))[0].count, '0');
        await sql(fs.readFileSync(path.join(__dirname, '../../database/schema.sql'), 'utf8'));
        await sql('SET search_path=public');
        await sql(`INSERT INTO araclar(id,marka,model,sehir) VALUES(1,'QA','Sample','Test'),(2,'QA','Other','Test');
            INSERT INTO kiralamalar(id,arac_id,kullanici_email,pickup_at,return_at,status,payment_status,total_price,currency)
            VALUES(1,1,'prior@example.invalid',now()-interval '5 hours',now()-interval '30 minutes','active','demo_paid',800,'TRY'),
                  (2,1,'customer@example.invalid',now()-interval '20 minutes',now()+interval '5 hours','pending_pickup','demo_paid',1370.25,'TRY');
            INSERT INTO kupon_kampanyalari(id,baslik,slogan,kod,indirim_turu,indirim_degeri,sure_gun)
            VALUES(1,'QA','Sample','QA','fixed',100,7);
            INSERT INTO kupon_kullanimlari(promo_id,kullanici_email,kiralama_id)
            VALUES(1,'customer@example.invalid',2),(1,'prior@example.invalid',1)`);
        assert.equal(await eligible(),true);
        assert.equal(await delay.cancel(pool,2,'other@example.invalid'),null);
        for (const modifier of ["arac_id=2", "pickup_at=now()+interval '2 hours'", "status='active'",
            "status='completed'", "payment_status='failed'", "status='pickup_rejected'",
            "status='pickup_rejected', delay_rejection_prior_id=99"]) {
            await sql('UPDATE kiralamalar SET '+modifier+' WHERE id=2');
            assert.equal(await cancel(),null,modifier);
            await sql(`UPDATE kiralamalar SET arac_id=1,pickup_at=now()-interval '20 minutes',
                status='pickup_requested',payment_status='demo_paid',delay_rejection_prior_id=NULL WHERE id=2`);
        }
        await sql("UPDATE kiralamalar SET return_at=now()+interval '2 hours' WHERE id=1");
        assert.equal(await cancel(),null);
        await sql("UPDATE kiralamalar SET status='return_requested',return_at=now()-interval '30 minutes' WHERE id=1");
        assert.equal((await sql(delay.rejectReason,[2]))[0].prior,1);
        const source = fs.readFileSync(path.join(__dirname,'../../backend/index.js'),'utf8');
        const update = source.split('const changed = await client.query([')[1].split("].join(' ')")[0];
        const decision = JSON.parse('[' + update + ']').join(' ');
        const reject = ['pickup_rejected',false,'saglam',true,false,false,2,'pickup_requested',false,1];
        assert.equal((await sql(decision,reject)).length,1);
        assert.equal(await eligible(),true);
        await sql("UPDATE kiralamalar SET status='pickup_requested' WHERE id=2");
        const approve = ['active',false,'saglam',false,false,false,2,'pickup_requested',true,null];
        const admin = await pool.connect();
        try {
            await admin.query('BEGIN');
            await admin.query('SELECT id FROM kiralamalar WHERE id=2 FOR UPDATE');
            const race = cancel();
            // Hold the manager lock until the cancellation has actually issued its locking query.
            const limit = Date.now() + 3000;
            while (!(await sql("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT id FROM kiralamalar%FOR UPDATE'")).length) {
                assert.ok(Date.now() < limit, 'cancellation did not wait for the approval lock');
            }
            assert.equal((await admin.query(delay.preserve,[1,1])).rowCount,1);
            await admin.query("UPDATE kiralamalar SET status='completed' WHERE id=1");
            assert.equal((await admin.query(decision,approve)).rowCount,1);
            await admin.query('COMMIT');
            assert.equal(await race,null);
            assert.equal(await eligible(),false);
            await sql('UPDATE kiralamalar SET delay_base=960 WHERE id=2');
            const credit = (await sql(delay.recordPickup,[2]))[0].delay_credit;
            assert.equal(credit.priorId,1);
            assert.equal(credit.moneyMoved,false);
            assert.ok(Math.abs(credit.amount-60)<0.1);
            assert.equal((await sql(delay.recordPickup,[2])).length,0);
        } finally {
            await admin.query('ROLLBACK');
            admin.release();
        }
        await sql("UPDATE kiralamalar SET status='pending_pickup',delay_credit=NULL,delivered_at=NULL,delay_prior_id=NULL,delay_rejection_prior_id=NULL WHERE id=2");
        assert.equal(await cancel(),null);
        await sql("UPDATE kiralamalar SET status='return_requested' WHERE id=1");
        await sql(delay.preserve,[1,1]);
        assert.equal(await eligible(),true);
        await sql("UPDATE kiralamalar SET status='pickup_requested' WHERE id=2");
        await sql(decision,[...reject.slice(0,9),null]);
        await sql(delay.preserve,[1,1]);
        await sql("UPDATE kiralamalar SET status='completed' WHERE id=1");
        assert.equal(await eligible(),false);
        await sql("UPDATE kiralamalar SET status='return_requested' WHERE id=1");
        await sql("UPDATE kiralamalar SET delay_rejection_prior_id=1 WHERE id=2");
        await sql(delay.preserve,[1,1]);
        await sql("UPDATE kiralamalar SET status='completed' WHERE id=1");
        assert.equal(await eligible(),true);
        const restored = await cancel();
        assert.equal(restored.amount,1370.25);
        assert.equal(restored.priorId,1);
        await sql("UPDATE kiralamalar SET status='pending_pickup',delay_refund=NULL,delay_prior_id=NULL WHERE id=2");
        await sql("INSERT INTO kupon_kullanimlari(promo_id,kullanici_email,kiralama_id) VALUES(1,'customer@example.invalid',2)");
        await sql("UPDATE kiralamalar SET status='active' WHERE id=1");
        await sql("UPDATE kiralamalar SET status='pickup_requested' WHERE id=2");
        const [a,b] = await Promise.all([cancel(),cancel()]);
        assert.equal([a,b].filter(Boolean).length,1);
        const refund = a || b;
        assert.equal(refund.amount,1370.25);
        assert.equal(refund.currency,'TRY');
        assert.equal(refund.mode,'demo');
        assert.equal(refund.moneyMoved,false);
        assert.equal(refund.status,'full_refund_due_simulated');
        assert.deepEqual(await sql('SELECT kiralama_id FROM kupon_kullanimlari'),[{kiralama_id:1}]);
        await sql("INSERT INTO kupon_kullanimlari(promo_id,kullanici_email,kiralama_id) VALUES(1,'customer@example.invalid',3)");
        assert.equal((await sql(decision,approve)).length,0);
        assert.equal((await sql("SELECT status FROM kiralamalar WHERE id=2"))[0].status,'cancelled');
        await sql("INSERT INTO kiralamalar(id,arac_id,kullanici_email,pickup_at,status,payment_status,total_price) VALUES(3,1,'customer@example.invalid',now()-interval '3 minutes','pickup_rejected','paid',90)");
        await sql('UPDATE kiralamalar SET delay_rejection_prior_id=1 WHERE id=3');
        const test = await delay.cancel(pool,3,email);
        assert.equal(test.mode,'stripe_test');
        assert.equal(test.moneyMoved,false);
        assert.equal(test.amount,90);
        await sql("INSERT INTO kiralamalar(id,arac_id,kullanici_email,pickup_at,return_at,status,payment_status,total_price) VALUES(4,1,'legacy@example.invalid',now()-interval '4 minutes',now()+interval '1 hour','active','paid',100)");
        await sql("UPDATE kiralamalar SET delay_prior_id=1 WHERE id=4");
        const legacy = (await sql(delay.recordPickup,[4]))[0].delay_credit;
        assert.equal(legacy.amount,null);
        assert.equal(legacy.status,'manual_review');
    } finally {
        await pool.end();
    }
}

module.exports = verify;
