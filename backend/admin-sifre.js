'use strict';
// Run locally in a terminal. No HTTP route, password argument or plaintext file.
const { Writable } = require('node:stream');
const { createInterface } = require('node:readline/promises');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { Client } = require('pg');
const bcrypt = require('bcrypt');
let email, expectedDatabase;

// Read and confirm a password without echoing it to the terminal.
async function promptPassword() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error();
    // Discard terminal output while the password prompt is active.
    const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
    const rl = createInterface({input:process.stdin, output:silent, terminal:true, historySize:0});
    rl.on('SIGINT', () => { rl.close(); process.exit(1); });
    try {
        console.log('JetRent Admin · ' + email);
        console.log('Yeni, benzersiz bir şifre seçin. En az 15 karakter, en fazla 72 bayt. Yazarken görünmez.');
        process.stdout.write('Yeni şifre: ');
        const password = await rl.question('');
        process.stdout.write('\nŞifreyi tekrar girin: ');
        const repeat = await rl.question('');
        if (password !== repeat || [...password.trim()].length < 15 || Buffer.byteLength(password)>72 || password.includes('\0')) {
            console.log('\nŞifreler eşleşmiyor veya uzunluk uygun değil. Komutu tekrar çalıştırın.');
            return null;
        }
        return password;
    } finally { rl.close(); }
}

// Store a bcrypt hash only for the intended administrator with no password yet.
async function setInitialPassword(db,password) {
    const hash = await bcrypt.hash(password,12);
    const result = await db.query(
        "UPDATE public.kullanicilar SET sifre=$1 WHERE lower(email)=$2 AND rol='admin' AND sifre IS NULL AND current_database()=$3",
        [hash,email,expectedDatabase]);
    return result.rowCount===1;
}

// Verify the target database and administrator before opening the password prompt.
async function main() {
    const env = require('dotenv').parse(readFileSync(join(__dirname,'.env')));
    email = env.ADMIN_INITIAL_EMAIL?.trim().toLowerCase();
    expectedDatabase = env.ADMIN_INITIAL_DATABASE;
    if (!email || !email.includes('@') || !expectedDatabase || env.PGDATABASE !== expectedDatabase) throw Error();
    const db = new Client({host:env.PGHOST,port:Number(env.PGPORT),database:env.PGDATABASE,
        user:env.PGUSER,password:env.PGPASSWORD,connectionTimeoutMillis:5000});
    try {
        await db.connect();
        const check=await db.query("SELECT (rol='admin' AND sifre IS NULL) AS ready FROM public.kullanicilar WHERE lower(email)=$1 AND current_database()=$2",[email,env.PGDATABASE]);
        if(check.rowCount!==1 || !check.rows[0].ready){
            console.log('İlk şifre bekleyen yönetici bulunamadı. Var olan şifre değiştirilmedi.');
            return;
        }
        const password=await promptPassword();
        if(!password) return;
        const done=await setInitialPassword(db,password);
        console.log(done?'\nŞifre kaydedildi. JetRent yönetim paneline giriş yapabilirsiniz.':'\nŞifre ayarlanamadı. Hesap durumunu kontrol edin.');
    } finally { await db.end(); }
}

if(require.main===module) main().catch(()=>{ console.error('İşlem tamamlanamadı. Yerel CMD ve JetRent bağlantısını kontrol edin.'); process.exitCode=1; });
module.exports={setInitialPassword};
