'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// Accept only application-generated image names and the anonymized catalog photos.
const allowedPhoto = /^\/uploads\/((?:\d{13}-\d{1,10}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|vehicle-\d+-\d+)\.jpg)$/i;

// Recheck every candidate after deletion and keep files still referenced by another row.
async function removeUnusedPhotos(client, directory, vehicle) {
    const candidates = new Set();
    // Limit cleanup to the ten photo fields captured from the deleted vehicle.
    for (let i = 1; i <= 10; i++) {
        const match = allowedPhoto.exec(vehicle['foto' + i] || '');
        if (match) candidates.add(match[1]);
    }
    if (!candidates.size) return;
    // After the vehicle deletion commits, check references again in a separate transaction.
    await client.query('BEGIN');
    try {
        await client.query("SET LOCAL lock_timeout = '2s'");
        await client.query("SET LOCAL statement_timeout = '5s'");
        await client.query('SET LOCAL row_security = off');
        // Look for references in other records before allowing a file to be removed.
        await client.query('LOCK TABLE public.araclar, public.kampanyalar, public.kupon_kampanyalari, public.kiralamalar, public.kiralama_islem_gecmisi IN SHARE MODE');
        const {rows} = await client.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public'");
        if (!rows.some(r => r.tablename === 'araclar')) throw new Error('Missing vehicle table');
        for (const {tablename} of rows) {
            if (!candidates.size) break;
            if (!/^[a-z_][a-z0-9_]*$/.test(tablename)) throw new Error('Unexpected table name');
            const refs = await client.query(
                'SELECT DISTINCT f.name FROM public."' + tablename + '" AS r CROSS JOIN unnest($1::text[]) AS f(name) WHERE strpos(lower(to_jsonb(r)::text), lower(f.name)) > 0',
                [[...candidates]]);
            for (const row of refs.rows) candidates.delete(row.name);
        }
        const dir = await fs.lstat(directory);
        if (!dir.isDirectory() || dir.isSymbolicLink()) throw new Error('Unsafe upload directory');
        for (const name of candidates) {
            const target = path.join(directory, name);
            try {
                const stat = await fs.lstat(target);
                if (stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1) await fs.unlink(target);
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    }
}
module.exports = {removeUnusedPhotos};
