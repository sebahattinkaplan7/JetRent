const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('../../backend/node_modules/express');
const {breakdown,interval,quote} = require('../../backend/pricing');
process.env.NODE_ENV='development';
process.env.SESSION_STORE='memory';
process.env.ADMIN_TOTP_ENABLED='false';
process.env.OTP_SECRET = require('crypto').randomBytes(32).toString('hex');
const install = require('../../backend/security');
const bcrypt = require('../../backend/node_modules/bcrypt');

// Compare the expected mileage and final charge at the boundaries between rental tariffs.
test('pricing, discount and date limits',async () => {
    const car = {daily:1000, hourly_price:50, provizyon:200, km_saatlik:10};
    assert.deepEqual(breakdown(car,360),{charge:300,provision:200,km:60,fee:30,currency:'TRY'});
    assert.throws(()=>breakdown(car,359));
    assert.throws(()=>breakdown(car,43201));
    assert.throws(()=>interval({pickup_at:'invalid'}));
    const q = await quote({query:async()=>({rows:[car]})},1,1500,'a@example.org','TEST',async (_,p)=>({charge:p.amount-50}));
    assert.equal(q.total,1305);
});

// Use an in-memory account and inbox to check that identity comes from the session.
test('OTP lifecycle, identity, roles, CORS and logout using fake database and mail', async t => {
    process.env.OTP_SECRET = require('crypto').randomBytes(32).toString('hex');
    const app = express(), inbox = new Map(), users = new Map();
    const email = 'a@example.org';
    const admin = {ad:'Admin',sifre:await bcrypt.hash('test-only',4)};
    users.set('admin@example.org',admin);
    // Return fixture rows instead of making a database request.
    const pool = {async query(sql,params) {
        if (sql.startsWith('INSERT')) users.set(params[3],{ad:params[0]});
        const row = users.get(sql.startsWith('INSERT') ? params[3] : params[0]);
        return {rows:row?[row]:[],rowCount:row?1:0};
    }};
    install(app,pool,async (to,code)=>{inbox.set(to,code);});
    app.get('/api/favoriler',(req,res)=>res.json({email:req.auth.email}));
    app.get('/api/onaylar',(req,res)=>res.sendStatus(200));
    const server = app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    // Send a request to the local test handler and capture its response.
    const call = (path,body,token,origin) => fetch('http://127.0.0.1:'+server.address().port+path,{
        method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin}:{})},
        body:body ? JSON.stringify(body) : undefined
    });
    let now = Date.now();
    t.mock.method(Date,'now',()=>now);
    const signup = {email,ad:'Ada',soyad:'Test',telefon:'5551234567'};
    // Submit a code from the test inbox for either registration or login.
    const verify = (purpose,kod=inbox.get(email))=>call('/kod-dogrula',{email,purpose,kod});
    const result = await call('/kayit-ol',signup);
    assert.equal(result.status,200);
    assert.ok(!('kod' in await result.json()));
    assert.equal(users.has(email),false);
    assert.equal((await call('/kayit-ol',signup)).status,429);
    assert.equal((await verify('login')).status,400);
    assert.equal((await verify('reset')).status,400);
    assert.equal(users.has(email),false);
    const {token} = await (await verify('signup')).json();
    assert.ok(token);
    assert.equal((await verify('signup')).status,400);
    assert.equal((await call('/api/favoriler')).status,401);
    assert.equal((await call('/api/favoriler',null,token,'https://example.invalid')).status,403);
    assert.equal((await call('/api/favoriler?email=b@example.org',null,token)).status,403);
    assert.deepEqual(await (await call('/api/favoriler',null,token)).json(),{email});
    assert.equal((await call('/api/onaylar',null,token)).status,403);
    assert.equal((await call('/admin-login',{email:'admin@example.org',sifre:'invalid'})).status,401);
    // Obtain a session for the test account through the sign-in flow.
    const authenticate = async () => {
        const email='admin@example.org';
        const first = await (await call('/admin-login',{email,sifre:'test-only'})).json();
        assert.ok(first.challengeId && !first.token);
        return (await call('/admin-verify',{challengeId:first.challengeId,kod:inbox.get(email)})).json();
    };
    const auth = await authenticate();
    assert.equal((await call('/api/onaylar',null,auth.token)).status,200);
    users.delete('admin@example.org');
    assert.equal((await call('/api/onaylar',null,auth.token)).status,401);
    users.set('admin@example.org',admin);
    assert.equal((await call('/api/onaylar',null,auth.token)).status,401);
    now+=60001;
    const renewed = await authenticate();
    assert.equal((await call('/logout',{},token)).status,204);
    assert.equal((await call('/api/favoriler',null,token)).status,401);
    now+=60001;
    // Request a customer code through the test server.
    const send = () => call('/kod-gonder',{email});
    assert.equal((await send()).status,200);
    for(let i=0;i<2;i++) assert.equal((await verify('login','0000')).status,400);
    now+=60001;
    assert.equal((await send()).status,200);
    assert.equal((await verify('login','0000')).status,400);
    now+=60001;
    assert.equal((await send()).status,429);
    assert.equal((await verify('login')).status,400);
    now+=16*60000;
    await send();
    now+=300000;
    assert.equal((await verify('login')).status,400);
    await send();
    assert.equal((await verify('login')).status,200);
    now+=31*60000;
    assert.equal((await call('/api/onaylar',null,renewed.token)).status,401);
});

// Replace real payments, email and database calls before exercising the rental route.
test('rental route with fake PostgreSQL and SMTP', async t => {
    const pg = require('../../backend/node_modules/pg'), mail = require('../../backend/node_modules/nodemailer');
    const adminHash=await bcrypt.hash('test-only',4);
    const changes={rental:false,favorite:false,notification:false};
    let app, code, inserted, favorite, reserved=false;
    const client = {
        // Release the pending test operation so the next step can continue.
        release() {},
        // Return fixture rows instead of making a database request.
        async query(sql,args) {
            if (sql.includes('FROM kampanyalar k') || sql.includes('FROM araclar a') && sql.includes('a.yuklenme_tarihi')) {
                const row = { marka:'Test' };
                for (const field of ['telefon','telefon2']) {
                    if (sql.includes('a.' + field) || sql.includes('a.*')) row[field] = 'private';
                }
                return {rows:[row],rowCount:1};
            }
            if (sql.includes('UPDATE kiralamalar SET cancel_previous_status')) {
                assert.match(sql,/WHERE id = \$1 AND kullanici_email = \$2/);
                changes.rental = args[0]==='42' && args[1]==='other@example.org';
                return {rows:[],rowCount:Number(changes.rental)};
            }
            if (sql.includes('DELETE FROM favoriler')) {
                assert.match(sql,/WHERE kullanici_email = \$1 AND arac_id = \$2/);
                changes.favorite = args[1]==='42' && args[0]==='other@example.org';
            }
            if (sql.includes('UPDATE app_notifications SET deleted_at')) {
                assert.match(sql,/WHERE id = \$1 AND email = \$2/);
                changes.notification = args[0]==='42' && args[1]==='other@example.org';
            }
            if (sql.includes('INSERT INTO favoriler')) favorite=args;
            if (sql.includes('UPDATE kullanicilar')) return {rows:[{email:args[3],ad:args[0]}]};
            if (sql.includes("rol='admin'")) return {rows:[{sifre:adminHash}],rowCount:1};
            if (sql.includes('WHERE k.rental_reference=$1')) {
                if(args[0]==='JR-000003') throw Object.assign(Error(),{code:'42703'});
                const rows=args[0]==='JR-000005'?[{rentalReference:args[0]}]:[];
                return {rows,rowCount:rows.length};
            }
            if (sql.includes('FROM kullanicilar')) return {rows:[{ad:'Ada'}],rowCount:1};
            if (sql.includes('AS daily')) return {rows:[{daily:1200,provizyon:100,marka:'Jet',time_zone:'Europe/Istanbul'}]};
            if (sql.includes('AS reserved')) return {rows:[{reserved}]};
            if (sql.includes('INSERT INTO kiralamalar')) {
                inserted=args;
                return {rows:[{id:1,rental_reference:'JR-000005'}],rowCount:1};
            }
            return {rows:[],rowCount:0};
        }
    };
    t.mock.method(pg.Pool.prototype,'connect',async ()=>client);
    t.mock.method(pg.Pool.prototype,'query',client.query);
    // Simulate email delivery and inspect the generated message locally.
    t.mock.method(mail,'createTransport',()=>({async verify() { return true; }, async sendMail(msg) {
        if (msg.subject === 'JetRent | Yönetici girişi') code = msg.text.match(/^\d{6}$/m)?.[0];
        if (msg.subject === 'JetRent | E-posta Doğrulama') code = msg.text.match(/^\d{4}$/m)?.[0];
        assert.ok(msg.from.address===process.env.SMTP_USER);
        return {accepted:[msg.to],rejected:[]};
    }}));
    const listen = express.application.listen;
    t.mock.method(express.application,'listen',function(){ app=this; });
    // Provide the timer interface expected by the code under test.
    const timer = t.mock.method(global,'setInterval',()=>({unref(){}}));
    process.env.NODE_ENV='development';
    process.env.PGHOST='localhost'; process.env.PGPORT='5432'; process.env.PGDATABASE='test';
    for (const key of ['PGUSER','PGPASSWORD','SMTP_USER','SMTP_PASS']) process.env[key]='test';
    t.mock.method(require('../../backend/node_modules/dotenv'),'config',()=>({parsed:{}}));
    require('../../backend/index');
    timer.mock.restore();
    const server=listen.call(app,0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    // Send a JSON request to the local test server.
    const post = (path,body,token)=>fetch('http://127.0.0.1:'+server.address().port+path,{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)
    });
    const email='demo@example.org';
    await post('/kod-gonder',{email});
    const {token}=await (await post('/kod-dogrula',{email,kod:code,purpose:'login'})).json();
    assert.ok(token);
    // Send the test session token to the local protected route.
    const request = (path, method='GET', bearer=token) => fetch('http://127.0.0.1:'+server.address().port+path,{
        method,headers:bearer ? {Authorization:'Bearer '+bearer} : {}
    });
    for (const [path,method] of [
        ['/api/admin/araclar','GET'],['/api/onaylar','GET'],['/api/arac-ekle','POST'],
        ['/api/arac-sil/1','DELETE'],['/api/kampanya-ekle','POST'],['/api/kampanya-sil/1','DELETE'],
        ['/api/kupon-kampanya-sil/1','DELETE'],['/api/kiralama-islem-gecmisi/1','DELETE'],['/api/kiralamalar/1/onay','POST']
    ]) {
        assert.equal((await request(path,method,null)).status,401,path);
        assert.equal((await request(path,method)).status,403,path);
    }
    for (const path of ['/api/kiralamalar','/api/bildirimler','/api/favoriler?view=summary']) {
        assert.equal((await request(path,'GET',null)).status,401);
        assert.equal((await request(path+(path.includes('?')?'&':'?')+'email=other@example.org')).status,403);
        assert.equal((await request(path)).status,200,path);
    }
    assert.equal((await post('/profil-guncelle',{email:'other@example.org'},token)).status,403);
    assert.equal((await post('/profil-guncelle',{tamAdSoyad:'Ada Test',telefon:'5551234567'},token)).status,200);
    assert.equal((await post('/api/favoriler',{arac_id:1,rol:'admin'},token)).status,200);
    assert.deepEqual(favorite,[email,1]);
    const other='other@example.org';
    await post('/kod-gonder',{email:other});
    const second=await (await post('/kod-dogrula',{email:other,kod:code,purpose:'login'})).json();
    assert.ok(second.token);
    // Both accounts have a valid session. Only the owner can change these fixtures.
    for (const [bearer,owner] of [[token,false],[second.token,true]]) {
        const cancellation=await post('/api/kiralamalar/42/iptal',{},bearer);
        assert.equal(cancellation.status,owner ? 200 : 409);
        assert.equal((await request('/api/favoriler/42','DELETE',bearer)).status,200);
        assert.equal((await request('/api/bildirimler/42','DELETE',bearer)).status,200);
        assert.deepEqual(changes,{rental:owner,favorite:owner,notification:owner});
    }
    assert.equal((await post('/profil-guncelle',{tamAdSoyad:'<b>test</b>',telefon:'5551234567'},token)).status,400);

    for (const path of ['/api/katalog','/api/araclar','/api/populer-araclar','/api/kampanyalar']) {
        const response = await request(path,'GET',null);
        assert.equal(response.status,200,path);
        const rows = await response.json();
        assert.ok(rows.some(row => row.marka === 'Test'),path);
        assert.ok(rows.every(row => !('telefon' in row) && !('telefon2' in row)),path);
    }
    assert.equal((await request('/api/rezervasyonlar','GET',null)).status,200);
    assert.equal((await post('/api/push-token',{token:'invalid'},token)).status,400);
    assert.equal((await post('/api/payments/stripe/session',{},null)).status,401);
    const preflight = await fetch('http://127.0.0.1:'+server.address().port+'/api/favoriler',{
        method:'OPTIONS',headers:{Origin:'http://localhost:8080','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}
    });
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get('access-control-allow-origin'),'http://localhost:8080');
    const start=Date.now()+3600000;
    const draft={arac_id:1,pickup_at:new Date(start).toISOString(),return_at:new Date(start+21600000).toISOString(),
        payment_status:'demo_paid',payment_provider:'demo',payment_reference:'DEMO-1',totalPrice:430,currency:'TRY',approval_requested:true};
    // Submit a modified booking draft to the local test handler.
    const rent = changes=>post('/api/kiralamalar',{...draft,...changes},token);
    assert.equal((await rent({payment_status:'paid'})).status,402);
    assert.equal((await rent({totalPrice:10})).status,400);
    reserved=true;
    assert.equal((await rent()).status,409);
    assert.equal(inserted,undefined);
    reserved=false;
    const created=await rent({rentalReference:'JR-999999'});
    assert.equal(created.status,200);
    assert.equal((await created.json()).rentalReference,'JR-000005');
    assert.ok(!inserted.includes('JR-999999'));
    const path='/api/onaylar?reference=';
    for (const [bearer,status] of [[null,401],[token,403]])
        assert.equal((await request(path+'JR-000005','GET',bearer)).status,status);
    const {challengeId}=await (await post('/admin-login',{email:'admin@example.org',sifre:'test-only'})).json();
    const manager=await (await post('/admin-verify',{challengeId,kod:code})).json();
    assert.ok(manager.token);
    for(const [ref,status] of [['jr-000005',200],['JR-000004',404],['JR-000003',503],['invalid',400]]) {
        const response=await request(path+ref,'GET',manager.token);
        assert.equal(response.status,status);
        if(status===200) assert.equal((await response.json()).rentalReference,'JR-000005');
    }
    assert.deepEqual(inserted.slice(0,5),[email,1,1,430,'TRY']);
    process.env.NODE_ENV='production';
    assert.equal((await rent()).status,402);
});

// Move the test clock forward to check quotas and lockouts without waiting in real time.
test('email and IP quotas, neutral replies, resend and lock duration', async t => {
    const app = express(), email='member@example.org';
    let delivered=0, now=Date.now();
    t.mock.method(Date,'now',()=>now);
    install(app,{/* Return fixture rows instead of making a database request. */ query: async (_,args)=>({rows:args[0]===email?[{ad:'Test'}]:[]})},async()=>{delivered++;});
    const server = app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    // Request a customer code through the test server.
    const send=(address,path='/kod-gonder')=>fetch('http://127.0.0.1:'+server.address().port+path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:address,purpose:'login',kod:'0000'})
    });
    const first = await send(email);
    const unknown = await send('missing@example.org');
    assert.equal(first.status,unknown.status);
    assert.deepEqual(await first.json(),await unknown.json());
    assert.equal(delivered,1);
    now+=59999;
    assert.equal((await send(email)).status,429);
    now++;
    for(let i=0;i<4;i++){assert.equal((await send(email)).status,200); now+=60000;}
    assert.equal((await send(email)).status,429);
    assert.equal(delivered,5);
    now+=16*60000;
    for(let i=0;i<30;i++) assert.equal((await send('u'+i+'@example.org')).status,200);
    assert.equal((await send('last@example.org')).status,429);
    now+=16*60000;
    await send(email);
    await send(email,'/kod-dogrula');
    now+=14*60000;
    await send(email);
    await send(email,'/kod-dogrula');
    now+=61000;
    await send(email,'/kod-dogrula');
    assert.equal((await send(email)).status,429);
});

// Recreate the app against the same simulated store to test session persistence.
test('postgres mode survives app replacement, isolates accounts, expires and revokes (fake SQL)',async t=>{
    const accounts=['one@example.org','two@example.org','manager@example.org'];
    const sessions=new Map(), codes=new Map(), events=[];
    const adminHash=await bcrypt.hash('mock-password',4);
    let time=Date.now(), adminEnabled=true, unavailable=false;
    t.mock.method(Date,'now',()=>time);
    // Return fixture rows instead of making a database request.
    const pool={async query(sql,params){
        const [key,email,admin,minutes]=params;
        if(sql.includes('jetrent_sessions')){
            if(unavailable) throw Error('fake storage offline');
            assert.ok(/^[a-f0-9]{64}$/.test(key));
            if(sql.startsWith('INSERT')){
                const expires_at=new Date(time+minutes*60000);
                sessions.set(key,{email,admin,expires_at,mfa:params[4]});
                return {rows:[{expires_at}]};
            }
            const row=sessions.get(key);
            if(sql.startsWith('UPDATE')){
                if(row)row.revoked=true;
                return {rowCount:1};
            }
            assert.ok(sql.includes('revoked_at IS NULL') && sql.includes('expires_at > now()'));
            return {rows:row && !row.revoked && row.expires_at>time ? [{email:row.email,admin:row.admin,mfa:row.mfa}]:[]};
        }
        const allowed=sql.includes("rol='admin'") ? adminEnabled && key===accounts[2] : accounts.includes(key);
        return {rowCount:allowed?1:0,rows:allowed?[{ad:'Test',sifre:adminHash}]:[]};
    }};
    // Start a fresh local server against the simulated session store.
    async function start(){
        const app=express();
        install(app,pool,async (to,code)=>codes.set(to,code),{mode:'postgres',log:event=>events.push(event)});
        app.get('/api/favoriler',(req,res)=>res.json({owner:req.auth.email}));
        app.get('/api/onaylar',(_req,res)=>res.sendStatus(200));
        app.use((err,req,res,next)=>res.sendStatus(503));
        const server=app.listen(0,'127.0.0.1');
        // Close the resources opened by this test.
        const stop=()=>new Promise(resolve=>server.listening?server.close(resolve):resolve());
        t.after(stop);
        await new Promise(resolve=>server.once('listening',resolve));
        // Send the test session token to the local protected route.
        const request=async (path,token,body)=>{
            const r=await fetch('http://127.0.0.1:'+server.address().port+path,{
                method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
                body:body && JSON.stringify(body)
            });
            return {status:r.status,data:await r.json().catch(()=>null)};
        };
        return {request,stop};
    }
    const first=await start();
    // Simulate the login step for this test account.
    async function login(email){
        await first.request('/kod-gonder',null,{email});
        const r=await first.request('/kod-dogrula',null,{email,kod:codes.get(email),purpose:'login'});
        assert.equal(r.status,200);
        return r.data.token;
    }
    const a=await login(accounts[0]), b=await login(accounts[1]);
    // Complete the administrator challenge using the test mailbox.
    async function adminLogin(request) {
        const email=accounts[2];
        const {data}=await request('/admin-login',null,{email,sifre:'mock-password'});
        assert.ok(data.challengeId && !data.token);
        return (await request('/admin-verify',null,{challengeId:data.challengeId,kod:codes.get(email)})).data.token;
    }
    const manager=await adminLogin(first.request);
    assert.equal(sessions.size,3);
    assert.ok(!JSON.stringify([...sessions]).includes(a));
    await first.stop();
    const {request}=await start();
    assert.equal((await request('/api/favoriler',a)).data.owner,accounts[0]);
    assert.equal((await request('/api/favoriler',b)).data.owner,accounts[1]);
    assert.equal((await request('/api/favoriler?email='+accounts[1],a)).status,403);
    assert.equal((await request('/api/onaylar',a)).status,403);
    assert.equal((await request('/api/onaylar',manager)).status,200);
    assert.equal((await request('/api/favoriler',manager)).status,403);
    unavailable=true;
    assert.equal((await request('/api/favoriler',a)).status,503);
    unavailable=false;
    assert.equal((await request('/logout',a,{})).status,204);
    assert.equal((await request('/api/favoriler',a)).status,401);
    adminEnabled=false;
    assert.equal((await request('/api/onaylar',manager)).status,401);
    adminEnabled=true;
    assert.equal((await request('/api/onaylar',manager)).status,401);
    const reissued=await adminLogin(request);
    time+=30*60000;
    assert.equal((await request('/api/onaylar',reissued)).status,401);
    assert.equal((await request('/api/favoriler',b)).status,200);
    time+=24*3600000;
    assert.equal((await request('/api/favoriler',b)).status,401);
    for(let i=0;i<5;i++)assert.equal((await request('/admin-login',null,{email:accounts[2],sifre:'wrong'})).status,401);
    assert.equal((await request('/admin-login',null,{email:accounts[2],sifre:'mock-password'})).status,429);
    assert.ok(events.some(e=>e.action==='approvals.read' && e.status===200));
    assert.ok(events.some(e=>e.action==='login' && e.status===429));
    for (const event of events) {
        assert.deepEqual(Object.keys(event),['time','event','action','actorId','status']);
        assert.ok(!event.actorId || /^[a-f0-9]{24}$/.test(event.actorId));
    }
    for (const secret of [a,b,manager,'mock-password',...accounts]) assert.ok(!JSON.stringify(events).includes(secret));
});

// Replay a used authenticator step and check that it cannot authorize a second login.
test('admin MFA login, replay prevention and role separation',async t=>{
    const {adminFactor,codeAt}=require('../../backend/admin-totp');
    const email='admin@example.org', sifre='test-only';
    const factorEnv={ADMIN_TOTP_ENABLED:'true',ADMIN_TOTP_KEYS:JSON.stringify({[email]:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'})};
    const key=Buffer.from('12345678901234567890'); // RFC 6238 public test vector
    assert.ok(codeAt(key,1)==='287082');
    assert.throws(()=>adminFactor({},'memory',{...factorEnv,NODE_ENV:'production'}));
    assert.throws(()=>adminFactor({},'postgres',{...factorEnv,ADMIN_TOTP_KEYS:'{}'}));
    const hash=await bcrypt.hash(sifre,4);
    let last=-1;
    // Return fixture rows instead of making a database request.
    const pool={async query(sql,args){
        if(sql.includes('jetrent_admin_totp')){
            assert.ok(sql.includes('WHERE t.last_step < EXCLUDED.last_step'));
            const accept=args[1]>last;
            if(accept) last=args[1];
            return {rowCount:Number(accept)};
        }
        return {rows:[{email,sifre:hash}],rowCount:1};
    }};
    const app=express();
    let adminCode;
    install(app,pool,async(_,code)=>{adminCode=code;},{mode:'memory',factorEnv,log:()=>{}});
    app.get('/api/onaylar',(req,res)=>res.sendStatus(200));
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    // Simulate the login step for this test account.
    const login=totp=>fetch(base+'/admin-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,sifre,totp})});
    const challenge=await login();
    assert.equal(challenge.status,401);
    assert.ok((await challenge.json()).totpRequired);
    const now=Math.floor(Date.now()/30000), code=codeAt(key,now);
    const wrong=['000000','111111','222222','333333'].find(x=>![now-1,now,now+1].some(i=>codeAt(key,i)===x));
    assert.equal((await login(wrong)).status,401);
    const result=await login(code);
    assert.equal(result.status,200);
    const {challengeId}=await result.json();
    const {token}=await (await fetch(base+'/admin-verify',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({challengeId,kod:adminCode})})).json();
    assert.ok(token);
    for(const [path,status] of [['/api/onaylar',200],['/api/favoriler',403]])
        assert.equal((await fetch(base+path,{headers:{Authorization:'Bearer '+token}})).status,status);
    assert.equal((await login(code)).status,401);
    for(const expected of [true,false]) assert.equal(await adminFactor(pool,'postgres',factorEnv)(email,code),expected);
});

// Simulate a delivery error and check that the unsent code cannot authorize a session.
test('SMTP failure returns 503, invalidates OTP and preserves cooldown without logging secrets',async t=>{
    const email='smtp-test@example.org';
    const app=express();
    let otp, now=Date.now(), calls=0;
    t.mock.method(Date,'now',()=>now);
    const warnings=t.mock.method(console,'warn',()=>{});
    install(app,{query:async()=>({rows:[{ad:'Test'}]})},async (_,code)=>{
        calls++;
        otp=code;
        await new Promise(resolve=>setImmediate(resolve));
        if(calls===1)throw Object.assign(Error('private'),{code:'EAUTH',responseCode:535});
    });
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    // Send a JSON request to the local test server.
    const post=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    // Request a customer code through the test server.
    const send=()=>post('/kod-gonder',{email});
    // Verify the customer code that the simulated mail service captured.
    const verify=()=>post('/kod-dogrula',{email,kod:otp,purpose:'login'});
    const failure=await send();
    assert.equal(failure.status,503);
    const data=await failure.json();
    assert.deepEqual(Object.keys(data),['hata']);
    assert.ok(!JSON.stringify(data).includes(otp));
    assert.ok(JSON.stringify(warnings.mock.calls[0].arguments)===JSON.stringify(['OTP delivery failed','EAUTH',535]));
    assert.equal((await verify()).status,400);
    assert.equal((await send()).status,429);
    now+=61000;
    assert.equal((await send()).status,200);
    assert.equal((await verify()).status,200);
    assert.equal((await verify()).status,400);
});

// Inspect the email content and inline image without contacting a mail provider.
test('verification email localizes, escapes names and packages a single inline logo',async ()=>{
    const {verificationEmail}=require('../../backend/verification-email');
    const transport=require('../../backend/node_modules/nodemailer').createTransport({
        streamTransport:true,buffer:true,disableFileAccess:true,disableUrlAccess:true
    });
    for(const [language,subject,validity] of [
        ['TR','JetRent | E-posta Doğrulama','5 dakika'],
        ['en','JetRent | Email Verification','5 minutes']
    ]) {
        const name='Ada & İpek <img src=x> "Test"';
        const code='0123'; // synthetic fixture
        const msg=verificationEmail({name,code,language,minutes:5});
        assert.equal(msg.subject,subject);
        assert.ok(msg.html.includes('Ada &amp; İpek &lt;img src=x&gt; &quot;Test&quot;'));
        assert.ok(!msg.html.includes(name) && msg.text.includes(name));
        for(const body of [msg.text,msg.html]){
            assert.ok(body.includes(validity) && body.includes('© '+new Date().getFullYear()+' JetRent.'));
            assert.ok(body.includes(code));
            assert.ok(!body.includes('https://'));
        }
        assert.ok(msg.html.includes('>'+code+'</span>'));
        assert.equal(msg.attachments.length,1);
        const [logo]=msg.attachments;
        assert.ok(logo.content.length<10000 && logo.content.readUInt32BE(0)===0x89504e47);
        assert.ok(msg.html.includes('src="cid:'+logo.cid+'"'));
        const output=await transport.sendMail({...msg,from:'test@example.invalid',to:'sample@example.invalid'});
        const mime=output.message.toString('utf8');
        for(const type of ['multipart/alternative','multipart/related','text/plain','text/html','image/png']){
            assert.ok(mime.includes('Content-Type: '+type));
        }
        assert.ok(mime.includes('Content-ID: <'+logo.cid+'>') && mime.includes('Content-Disposition: inline'));
    }
    assert.throws(()=>verificationEmail({code:'<b>1',minutes:5}));
    const fallback=verificationEmail({code:'0123',language:'<script>',minutes:5});
    assert.ok(fallback.text.startsWith('Merhaba,') && !fallback.html.includes('<script>'));
});

// Compare the name used for a new signup with the one read from an existing profile.
test('login uses stored name, signup uses supplied name and both receive locale and expiry',async t=>{
    const app=express();
    const deliveries=[];
    const pool={/* Return fixture rows instead of making a database request. */ query:async(_,args)=>({rows:args[0]==='member@example.org'?[{ad:'İpek'}]:[]})};
    install(app,pool,async (_,code,name,language,minutes)=>{
        deliveries.push({name,language,minutes,valid:/^\d{4}$/.test(code)});
    });
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    // Send a request to the local test handler and capture its response.
    const call=(route,body)=>fetch('http://127.0.0.1:'+server.address().port+route,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    assert.equal((await call('/kod-gonder',{email:'member@example.org',ad:'Other',dil:'EN'})).status,200);
    assert.equal((await call('/kayit-ol',{email:'new@example.org',ad:'Deniz',soyad:'Test',telefon:'05000000000',dil:'TR'})).status,200);
    assert.deepEqual(deliveries,[
        {name:'İpek',language:'EN',minutes:5,valid:true},
        {name:'Deniz',language:'TR',minutes:5,valid:true}
    ]);
});

// Use separate administrator inboxes to catch challenges accepted for the wrong account.
test('admin email verification, independent inboxes, protected panels and logout',async t=>{
    const app=express(), inbox=new Map(), events=[];
    const accounts=['first@example.invalid','second@example.invalid'];
    const password=require('crypto').randomBytes(16).toString('hex');
    const hash=await bcrypt.hash(password,4);
    let time=Date.now(), offline=false;
    t.mock.method(Date,'now',()=>time);
    // Return fixture rows instead of making a database request.
    const pool={async query(_, [email]){
        const rows=accounts.includes(email)?[{email,sifre:hash,ad:'Test'}]:[];
        return {rows,rowCount:rows.length};
    }};
    install(app,pool,async(to,code)=>{
        if(offline)throw Error('offline');
        inbox.set(to,code);
    },{log:record=>events.push(record)});
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    // Send a request to the local test handler and capture its response.
    const call=(path,body,token)=>fetch(base+path,{method:body?'POST':'GET',redirect:'manual',
        headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
        body:body?JSON.stringify(body):undefined});
    // Start the local test server or login challenge for this scenario.
    const start=email=>call('/admin-login',{email,sifre:password});
    // Pair the administrator code with the challenge being tested.
    const verify=(challengeId,kod)=>call('/admin-verify',{challengeId,kod});
    const [a,b]=accounts;
    assert.equal((await start('other@example.invalid')).status,401);
    assert.equal(inbox.size,0);
    const first=await (await start(a)).json(),second=await (await start(b)).json();
    assert.ok(first.challengeId && second.challengeId && !first.token && !second.token);
    assert.equal(inbox.size,2);
    assert.ok([...inbox.values()].every(code=>/^\d{6}$/.test(code)));
    assert.equal((await start(a)).status,429);
    assert.equal((await verify(first.challengeId,'000000')).status,401);
    const attempts=await Promise.all([verify(first.challengeId,inbox.get(a)),verify(first.challengeId,inbox.get(a))]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,401]);
    const {token,email}=await attempts.find(r=>r.ok).json();
    assert.ok(token && email===a);
    assert.equal((await (await verify(second.challengeId,inbox.get(b))).json()).email,b);
    // Simulate a panel that is still open and renewing its session.
    const heartbeat = (page,closing=false)=>call('/api/admin/session',{page,closing},token);
    const page='a'.repeat(32), reload='b'.repeat(32);
    assert.equal((await call('/api/admin/session',{page})).status,401);
    time+=25*60000;
    assert.equal((await heartbeat(page)).status,200);
    time+=25*60000;
    assert.equal((await heartbeat(page,true)).status,204);
    assert.equal((await heartbeat(page)).status,401);
    assert.equal((await heartbeat(reload)).status,200);
    assert.equal((await heartbeat(page,true)).status,204);
    assert.equal((await heartbeat(reload)).status,200);
    for(const file of ['admin','kampanya','onay']){
        const legacy=await call('/'+file+'.html');
        assert.equal(legacy.status,302);
        assert.ok(legacy.headers.get('location').startsWith('/yonetici.html#'));
        const path='/api/admin/panel/'+file;
        assert.equal((await call(path)).status,401);
        assert.equal((await call(path,null,first.challengeId)).status,401);
        const panel=await call(path,null,token);
        assert.ok(panel.ok && (await panel.text()).includes('admin-session.js?v=4'));
    }
    assert.equal((await call('/logout',{},token)).status,204);
    assert.equal((await call('/api/admin/panel/admin',null,token)).status,401);
    time+=60001;
    assert.equal((await heartbeat(reload)).status,401);
    const expiry=await (await start(b)).json();
    time+=300001;
    assert.equal((await verify(expiry.challengeId,inbox.get(b))).status,401);
    const retry=await (await start(a)).json();
    for(const status of [401,401,429])assert.equal((await verify(retry.challengeId,'000000')).status,status);
    time+=60001;
    assert.equal((await start(a)).status,429);
    time+=15*60000;
    const next=await (await start(a)).json();
    const verified = await verify(next.challengeId,inbox.get(a));
    assert.equal(verified.status,200);
    const closingToken = (await verified.json()).token;
    const endpoint = '/api/admin/session';
    assert.equal((await call(endpoint,{page},closingToken)).status,200);
    const realTimeout = global.setTimeout;
    let finishClose;
    const timer = t.mock.method(global,'setTimeout',(fn,ms,...args)=>{
        if (ms !== 15000) return realTimeout(fn,ms,...args);
        finishClose = fn;
        return {/* Provide the timer interface expected by the code under test. */ unref(){}};
    });
    assert.equal((await call(endpoint,{page,closing:true},closingToken)).status,204);
    timer.mock.restore();
    await finishClose();
    assert.equal((await call('/api/admin/panel/admin',null,closingToken)).status,401);
    assert.equal((await call(endpoint,{page:reload},closingToken)).status,401);
    offline=true;
    assert.equal((await start(b)).status,503);
    assert.ok(events.every(e=>Object.keys(e).every(k=>['actorId','event','time','action','status'].includes(k))));
});

// Both login paths must expose the same public state, even if a mailbox rejects delivery.
test('login checks the normalized address, sends only to members and hides recipient errors',async t=>{
    const app=express(), outbox=[], lookups=[];
    t.mock.method(console,'warn',()=>{});
    const pool={async query(sql,[email]){
        assert.match(sql,/lower\(email\)=\$1/);
        lookups.push(email);
        return {rows:email.startsWith('missing')?[]:[{ad:'Test'}]};
    }};
    let probes=0;
    install(app,pool,async (email,code)=>{
        outbox.push({email,code});
        if(email.startsWith('reject')) throw Object.assign(Error(),{code:'EENVELOPE'});
    },{verifyMail:async()=>{probes++;return true}});
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    const post=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    for(const dil of ['TR','EN']){
        const expected=dil==='EN'
            ? 'If your email address is registered, a verification code will be sent. If you do not have an account, please create one.'
            : 'E-posta adresiniz sistemde kayıtlıysa doğrulama kodu gönderilecektir. Henüz hesabınız yoksa hesap oluşturun.';
        for(const prefix of ['missing','member','reject']){
            const email=prefix+dil.toLowerCase()+'@example.invalid';
            const reply=await post('/kod-gonder',{email:' '+email.toUpperCase()+' ',dil});
            assert.equal(reply.status,200);
            assert.deepEqual(await reply.json(),{mesaj:expected});
            assert.equal(lookups.at(-1),email);
            const sent=outbox.find(x=>x.email===email);
            if(prefix==='missing')assert.equal(sent,undefined);
            else assert.match(sent.code,/^\d{4}$/);
            if(prefix!=='member'){
                const invalid=await post('/kod-dogrula',{email,purpose:'login',kod:sent?.code||'0000'});
                assert.equal(invalid.status,400);
            }
            assert.equal((await post('/kod-gonder',{email,dil})).status,429);
        }
    }
    assert.equal(probes,1);
    assert.equal(outbox.length,4);
});

// A failed service check must not depend on who owns the address.
test('SMTP outage is reported identically before either account can receive mail',async t=>{
    const app=express();
    let sent=0;
    install(app,{query:async(_,args)=>({rows:args[0].startsWith('known')?[{ad:'Test'}]:[]})},
        async()=>{sent++},{verifyMail:async()=>{throw Error('unavailable')}});
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    const request=email=>fetch('http://127.0.0.1:'+server.address().port+'/kod-gonder',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email})
    });
    const a=await request('missing@example.invalid'),b=await request('known@example.invalid');
    assert.equal(a.status,503);
    assert.equal(b.status,503);
    assert.deepEqual(await a.json(),await b.json());
    assert.equal(sent,0);
});

// A slow mail transport must neither delay the public response nor activate a pending code.
test('login response is independent of a pending SMTP delivery',async t=>{
    const app=express();
    let release,code;
    const pending=new Promise(resolve=>{release=resolve});
    install(app,{query:async()=>({rows:[{ad:'Test'}]})},async(_,otp)=>{code=otp;await pending},
        {replyFloorMs:25,verifyMail:async()=>true});
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>{release();server.close()});
    await new Promise(resolve=>server.once('listening',resolve));
    const post=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(2500)
    });
    const email='waiting@example.invalid';
    assert.equal((await post('/kod-gonder',{email})).status,200);
    assert.match(code,/^\d{4}$/);
    assert.equal((await post('/kod-dogrula',{email,purpose:'login',kod:code})).status,400);
});


// Only a direct request from the local evaluation UI may learn that an account is missing.
test('local login requires a customer and successful SMTP acceptance',async t=>{
    const environment=process.env.NODE_ENV;
    process.env.NODE_ENV='development';
    t.after(()=>{process.env.NODE_ENV=environment});
    const previous=process.env.JETRENT_LOCAL_EVALUATION;
    process.env.JETRENT_LOCAL_EVALUATION='true';
    t.after(()=>{
        if(previous===undefined) delete process.env.JETRENT_LOCAL_EVALUATION;
        else process.env.JETRENT_LOCAL_EVALUATION=previous;
    });
    const app=express(), attempts=[];
    let accepted=false;
    install(app,{query:async(_, [email])=>({rows:email.startsWith('missing')?[]:[{ad:'Test'}]})},async email=>{
        attempts.push(email);
        if(email.startsWith('fail')) throw Object.assign(new Error(),{code:'EENVELOPE'});
        await new Promise(resolve=>setTimeout(resolve,60));
        accepted=true;
    },{replyFloorMs:5,verifyMail:async()=>true});
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await new Promise(resolve=>server.once('listening',resolve));
    const post=(email,headers={})=>fetch('http://127.0.0.1:'+server.address().port+'/kod-gonder',{
        method:'POST',headers:{'Content-Type':'application/json',Origin:'http://127.0.0.1:8080',...headers},
        body:JSON.stringify({email}),signal:AbortSignal.timeout(2500)
    });
    const missing=await post('missing@example.invalid');
    assert.equal(missing.status,404);
    assert.equal((await missing.json()).code,'CUSTOMER_NOT_REGISTERED');
    assert.equal(attempts.length,0);
    const valid=await post('Customer@example.invalid');
    assert.equal(accepted,true);
    assert.equal((await valid.json()).code,'LOGIN_CODE_SENT');
    assert.equal((await post('fail@example.invalid')).status,503);
    assert.deepEqual(attempts,['customer@example.invalid','fail@example.invalid']);
    const forwarded=await post('missing2@example.invalid',{'X-Forwarded-For':'192.0.2.1'});
    assert.equal(forwarded.status,200);
    process.env.NODE_ENV='production';
    assert.equal((await post('missing4@example.invalid')).status,200);
    process.env.NODE_ENV='development';
    delete process.env.JETRENT_LOCAL_EVALUATION;
    const normal=await post('missing3@example.invalid');
    assert.equal(normal.status,200);
    assert.deepEqual(await forwarded.json(),await normal.json());
});
