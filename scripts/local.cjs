'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {spawn, execFile} = require('node:child_process');
const {createRequire} = require('node:module');
const root = path.resolve(__dirname, '..');
const lib = createRequire(path.join(root, 'backend/index.js'));
const {Client} = lib('pg');
const bcrypt = lib('bcrypt');
const nodemailer = lib('nodemailer');
const email = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i;
let step = 'Read the protected settings with setup.ps1 or start.ps1.';
const check = (ok, hint) => { if (!ok) { step = hint; throw new Error('check failed'); } };

// A local install must never inherit a different database or service from the shell.
for (const key of Object.keys(process.env)) {
    if (/^(PG|DOTENV_|SMTP_|ADMIN_|JETRENT_|STRIPE_|CARTO_|OTP_SECRET|SESSION_STORE|TRUST_LOOPBACK_PROXY|WEB_ORIGINS|NODE_TLS_REJECT_UNAUTHORIZED)/i.test(key)) delete process.env[key];
}
function validate(c) {
    const id = /^jetrent_([a-f0-9]{12})$/.exec(c.PGDATABASE);
    check(id && c.PGUSER === 'jr_owner_' + id[1] && c.PGHOST === '127.0.0.1' &&
        /^\d{1,5}$/.test(c.PGPORT) && +c.PGPORT > 0 && +c.PGPORT <= 65535 &&
        c.OTP_SECRET?.length >= 32 && c.PGPASSWORD?.length >= 32,
        'The automatic configuration is invalid. Use the original Windows installation and settings.');
    check(email.test(c.SMTP_USER) && c.SMTP_PASS?.length === 16,
        'Enter a Gmail address and a 16-character Google app password. For an existing installation use setup.ps1 -UpdateGmail.');
}
async function connect(c, owner) {
    step = 'Cannot connect to local PostgreSQL. Start PostgreSQL 18 and check the port, role and password.';
    const db = new Client({host:c.PGHOST, port:+c.PGPORT, database:owner ? 'postgres' : c.PGDATABASE,
        user:owner ? owner.user : c.PGUSER, password:owner ? owner.password : c.PGPASSWORD,
        connectionTimeoutMillis:6000, statement_timeout:30000, ssl:false});
    try {
        await db.connect();
        const {rows:[v]} = await db.query("SELECT current_setting('server_version_num')::int AS version");
        check(v.version >= 180000, 'Install and start PostgreSQL 18 or later on the selected port.');
        return db;
    } catch (e) { await db.end().catch(()=>{}); throw e; }
}

// Authenticate to Gmail without sending a test message.
async function verifyMail(c) {
    step = 'Gmail SMTP verification failed. Check 2-Step Verification, the app password and outgoing SMTP access. Use setup.ps1 -UpdateGmail to replace saved mail settings.';
    const mail = nodemailer.createTransport({service:'gmail',requireTLS:true,connectionTimeout:10000,
        greetingTimeout:10000,socketTimeout:20000,auth:{user:c.SMTP_USER,pass:c.SMTP_PASS}});
    try { await mail.verify(); } finally { mail.close(); }
    console.log('SMTP authentication verified. No message was sent.');
}
async function verifyDatabase(c) {
    const db = await connect(c);
    try {
        step = 'Could not verify the installation. Check the selected database, owner, schema and administrator.';
        const {rows:[info]} = await db.query(`
          SELECT pg_get_userbyid(datdba)=current_user AS owned,
            (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE') AS tables,
            (SELECT count(*) FROM public.araclar) AS vehicles,
            EXISTS(SELECT FROM public.kullanicilar WHERE rol='admin' AND sifre IS NOT NULL) AS ready
          FROM pg_database WHERE datname=current_database()`);
        check(info.owned && info.ready && +info.tables >= 13,step);
        console.log('PostgreSQL verified. Tables: %s. Vehicles: %s.',info.tables,info.vehicles);
    } finally { await db.end(); }
}

async function install(c,setup) {
    check(email.test(setup.admin) && setup.admin.length <= 100,'Enter a valid administrator email (at most 100 characters).');
    check([...setup.adminPassword.trim()].length >= 15 && Buffer.byteLength(setup.adminPassword)<=72 &&
        !setup.adminPassword.includes('\0'),'Use at least 15 characters and at most 72 UTF-8 bytes for the administrator password.');
    step = 'Check that database/schema.sql, database/seed.sql and all five catalog photos are present.';
    const sql = name => fs.readFileSync(path.join(root,'database',name+'.sql'),'utf8');
    const schema = sql('schema'), seed = sql('seed');
    const photos = seed.match(/vehicle-\d+-\d+\.jpg/g) || [];
    check(photos.length === 5 && photos.every(n=>fs.existsSync(path.join(root,'storage/uploads',n))),step);
    const bootstrap = await connect(c,setup);
    try {
        await verifyMail(c);
        step = 'PostgreSQL could not create the isolated role or database. Use a local database administrator with role and database creation rights.';
        const {rows:[v]} = await bootstrap.query('SELECT quote_ident($1) AS role, quote_ident($2) AS db, quote_literal($3) AS pass, quote_ident(current_user) AS creator, (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser',
            [c.PGUSER,c.PGDATABASE,c.PGPASSWORD]);
        // CREATE has no replacement path. A name collision must stop setup.
        await bootstrap.query('CREATE ROLE '+v.role+' LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD '+v.pass);
        if (!v.superuser) await bootstrap.query('GRANT '+v.role+' TO '+v.creator+' WITH SET TRUE');
        await bootstrap.query('CREATE DATABASE '+v.db+' OWNER '+v.role+" TEMPLATE template0 ENCODING 'UTF8'");
    } finally { await bootstrap.end(); }

    const db = await connect(c);
    try {
        step = 'Database initialization failed for '+c.PGDATABASE+'. Check the schema, seed and administrator input. No existing database was replaced.';
        const hash = await bcrypt.hash(setup.adminPassword,12);
        await db.query('BEGIN');
        await db.query(schema);
        await db.query(seed);
        await db.query("INSERT INTO public.kullanicilar(ad,soyad,email,rol,sifre) VALUES('Local','Administrator',$1,'admin',$2)",[setup.admin,hash]);
        const {rows:[info]} = await db.query("SELECT count(DISTINCT table_name) AS tables, count(*) AS cols, (SELECT count(*) FROM public.araclar) AS cars FROM information_schema.columns WHERE table_schema='public'");
        check(+info.tables===13 && +info.cols===156 && +info.cars===3,step);
        await db.query('COMMIT');
    } catch(e) { await db.query('ROLLBACK').catch(()=>{}); throw e; }
    finally { await db.end(); }
    await verifyDatabase(c);
}

async function start(c,python,browser) {
    await verifyDatabase(c);
    step = 'Server startup failed. Check the dependencies, database and ports 3000 and 8080.';
    const home='http://127.0.0.1:8080/', admin='http://127.0.0.1:3000/yonetici.html';
    // Serve only the web directory. Keep API credentials out of the Python environment.
    const web=spawn(python,['-m','http.server','8080','--bind','127.0.0.1'],{
        cwd:path.join(root,'web'),windowsHide:true,stdio:'ignore'});
    const api=spawn(process.execPath,['index.js'],{cwd:path.join(root,'backend'),stdio:['ignore','inherit','inherit'],windowsHide:true,
        env:{...process.env,PGHOST:c.PGHOST,PGPORT:c.PGPORT,PGDATABASE:c.PGDATABASE,PGUSER:c.PGUSER,PGPASSWORD:c.PGPASSWORD,
            SMTP_USER:c.SMTP_USER,SMTP_PASS:c.SMTP_PASS,OTP_SECRET:c.OTP_SECRET,PG_TLS:'false',NODE_ENV:'development',JETRENT_LOCAL_EVALUATION:'true',
            SESSION_STORE:'memory',ADMIN_TOTP_ENABLED:'false',TRUST_LOOPBACK_PROXY:'false',WEB_ORIGINS:'http://127.0.0.1:8080,http://localhost:8080'}});
    let closing=false;
    function stop(code) {
        if(closing) return;
        closing=true;
        if(code) console.error(step);
        for(const child of [api,web]) if(child.pid && child.exitCode===null) child.kill();
        process.exitCode=code;
    }
    for(const child of [api,web]) {
        child.once('error',()=>stop(1));
        child.once('exit',()=>stop(1));
    }
    process.once('SIGINT',()=>stop(0));
    process.once('SIGTERM',()=>stop(0));
    const ready=async url=>{
        const r=await fetch(url,{signal:AbortSignal.timeout(1500),redirect:'error'});
        await r.body?.cancel();
        return r.ok;
    };
    for(let attempt=0;attempt<40&&!closing;attempt++){
        await new Promise(resolve=>setTimeout(resolve,400));
        try {
            if(!await ready(home)||!await ready(admin)||!await ready('http://127.0.0.1:3000/api/katalog'))continue;
        } catch { continue; }
        console.log('Customer site: '+home+'\nAdministrator: '+admin+'\nPress Ctrl+C to stop both servers.');
        if(browser) execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',
            "Start-Process '"+home+"'; Start-Process '"+admin+"'"],{windowsHide:true},err=>{
                if(err)console.warn('Could not open the browser automatically. Use the addresses above.');
            });
        return;
    }
    stop(1);
}

async function main(){
    let raw='';
    process.stdin.setEncoding('utf8');
    for await(const chunk of process.stdin) raw+=chunk;
    const {config,setup,python,browser}=JSON.parse(raw.replace(/^\uFEFF/,''));
    validate(config);
    switch(process.argv[2]){
        case 'install': return install(config,setup);
        case 'verify': await verifyDatabase(config); return verifyMail(config);
        case 'start': return start(config,python,browser);
        default: throw new Error();
    }
}
main().catch(()=>{console.error(step);process.exitCode=1;});
