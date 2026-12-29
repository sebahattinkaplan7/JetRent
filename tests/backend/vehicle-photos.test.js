'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {removeUnusedPhotos} = require('../../backend/vehicle-photos');

// Use a temporary directory to distinguish orphan photos from shared or unmanaged files.
test('Only unreferenced, managed vehicle files are removed', async t => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'jr-photos-'));
    t.after(() => fs.rm(temp, {recursive:true,force:true}));
    const dir = path.join(temp,'uploads');
    await fs.mkdir(dir);
    const a = 'vehicle-1-1.jpg', b = '1700000000000-234.jpg';
    const c = '44c330cb-400c-4f78-aa14-01ef1433953a.jpg';
    for (const name of [a,b,c,'other.jpg']) await fs.writeFile(path.join(dir,name), 'test');
    await fs.writeFile(path.join(temp,a),'outside');
    // Simulate which photo paths the database still references.
    const client = {async query(q) {
        if (q.startsWith('SELECT tablename')) return {rows:[{tablename:'araclar'},{tablename:'kiralamalar'}]};
        if (q.startsWith('SELECT DISTINCT')) return {rows:[{name:q.includes('"araclar"') ? b : c}]};
        return {};
    }};
    const car = {foto1:'/uploads/'+a, foto2:'/uploads/'+b, foto3:'/uploads/other.jpg',
        foto4:'/uploads/../'+a, foto9:'/uploads/'+a, foto10:'/uploads/'+c};
    await removeUnusedPhotos(client,dir,car);
    assert.deepEqual((await fs.readdir(dir)).sort(),[b,c,'other.jpg'].sort());
    assert.equal(await fs.readFile(path.join(temp,a),'utf8'),'outside');
    await removeUnusedPhotos(client,dir,car);
    // Simulate which photo paths the database still references.
    await assert.rejects(removeUnusedPhotos({async query(q){
        if (q.startsWith('SELECT')) throw Error('unavailable');
    }},dir,car));
    assert.deepEqual((await fs.readdir(dir)).sort(),[b,c,'other.jpg'].sort());
});
