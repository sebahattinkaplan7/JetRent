hocam when you want to run program following this steps
Professor, first, to run the system, type .\setup.ps1 in the terminal and enter the requested information. Create your admin email password. Enter different email accounts for the admin email and the Gmail sender address. For the account you entered in the Gmail sender field, generate an App Password from your Google account settings and enter the 16-character password without any spaces. I set up this system as a formality because I didn't want to share my personal account and passwords. The email you enter as the Gmail sender will be used to send you the verification code via email. Also, use a different email address for the customer account—do not use the same one.

Once everything succeeds, it will display the following output:

SMTP authentication verified. No message was sent.
PostgreSQL verified. Tables: 13. Vehicles: 3.
Ready. Database: jetrent_1f94bc56c2e4. Run .\start.ps1 from the repository root.

After that, run .\start.ps1 in the same terminal.


# JetRent | Engineering Design I

JetRent is a bilingual car rental website with a customer interface, an administrator panel and a Node.js API backed by PostgreSQL. The first-semester project runs locally on one computer. It includes three sample vehicles, five redacted photos and no preconfigured accounts.

## What comes with this repository

- `web/` contains the customer site. `admin/public/` contains the login page. Express serves the protected pages in `admin/panels/` after authentication.
- `backend/` contains the API, email verification, access controls, map rendering and pricing. `shared/` contains shared assets and utilities.
- `database/schema.sql` initializes 13 tables with 156 columns. The optional `database/seed.sql` adds three cars and no accounts, rentals or payments.
- `storage/uploads/` contains five original catalog photos that may show license plates. The catalog uses the source catalog plate labels and approximate city centres unrelated to the original pickup addresses. Prices and technical fields come from the source catalog. Never use these map pins for a real pickup.
- `tests/` contains automated checks. No database credentials, authentication codes or payment keys are provided.

## Quick start on Windows

Open a new PowerShell terminal **in the project root**. After completing the prerequisites and Gmail steps below, run these commands one at a time.

```powershell
.\setup.ps1
.\start.ps1
```

Run setup once per installation. On later visits, use only `.\start.ps1`. The starter checks the database and ports, waits for the customer website, administrator login and catalog API to respond, then opens both interfaces. Keep that terminal open. Press **Ctrl+C** to stop the servers. To print the links without opening browser tabs, use `.\start.ps1 -NoBrowser`.

| Page | Local address |
| --- | --- |
| Customer website | [Home](http://127.0.0.1:8080/) |
| New customer | [Sign up](http://127.0.0.1:8080/auth.html?mode=signup) |
| Returning customer | [Sign in](http://127.0.0.1:8080/auth.html?mode=login) |
| Administrator | [Management login](http://127.0.0.1:3000/yonetici.html) |
| Catalog check | [Vehicle JSON](http://127.0.0.1:3000/api/katalog) |

### 1. Prepare the computer

- Use Windows PowerShell 5.1 or PowerShell 7 on Windows. Extract or clone the repository to a writable folder, for example `C:\Projects\JetRent`. Avoid folder names beginning with a dot because Express protects hidden paths.
- Install [Node.js with npm](https://nodejs.org/) version 22.21 or newer and [Python](https://www.python.org/downloads/) 3.9 or newer. Enable **Add Python to PATH** or install the Python launcher.
- Install [PostgreSQL 18](https://www.postgresql.org/download/windows/) with its server and command-line tools. Start the PostgreSQL service and remember its local port and administrator password. The default port is 5432. The installer connects only to 127.0.0.1.
- Reopen PowerShell after installing software. Check `node --version`, `npm.cmd --version`, `python --version` or `py --version`, and `psql --version` if psql is on PATH.
- Close other applications using TCP 3000 or 8080. Keep the development API behind a local firewall. It listens on all interfaces. The website binds to loopback. Do not expose these development servers to the public internet.
- Internet access is needed for dependency installation, Gmail and externally hosted map and interface assets. If Windows blocks downloaded scripts, review their source and use your organization's approved PowerShell execution policy. No global policy change is required by JetRent.

### 2. Create a Gmail app password

1. Sign in to the Google account that will send verification emails.
2. Open [Google Account Security](https://myaccount.google.com/security) and enable **2-Step Verification**. Complete the setup before continuing.
3. Open [App passwords](https://myaccount.google.com/apppasswords). Sign in again if prompted. Enter a label such as JetRent Local, create the password and copy the 16-character value.
4. Enter the sender address and this app password in the setup prompts. Spaces between groups are removed automatically. Never use your normal Google password.
5. If the option is unavailable, consult [Google's app password help](https://support.google.com/accounts/answer/185833?hl=en). A managed account, Advanced Protection or a security-key-only setup may restrict app passwords. Use an eligible account. Revoke the app password when this installation is retired.

The sender is the mailbox used by Nodemailer. It does not automatically gain administrator rights. The installer authenticates over a secure Gmail SMTP connection without sending a message. Actual signup and login requests send real emails. Verifying SMTP alone cannot guarantee inbox delivery.

### 3. Run setup

Run `.\setup.ps1` and answer the prompts. Passwords are hidden as you type.

1. Enter the local PostgreSQL port and setup role, or press Enter to accept the defaults. Supply the role password. This role needs permission to create a database and a login role. The standard local PostgreSQL administrator works.
2. Enter an accessible **administrator email**. Choose a new JetRent administrator password and confirm it. Use at least 15 characters and at most 72 UTF-8 bytes. This password is independent of the PostgreSQL and Gmail passwords.
3. Enter the Gmail sender and app password. Wait for both PostgreSQL and SMTP verification to succeed.

Setup installs the exact backend dependency versions with `npm ci`, generates separate random values for the database password and OTP_SECRET, and creates a dedicated database and restricted owner with unique names. It loads `database/schema.sql`, `database/seed.sql` and the administrator in one transaction. The expected starting state is **13 tables, 156 columns, 3 vehicles, 1 administrator, 0 rentals**. The administrator password is stored as a bcrypt hash. The setup role password is never saved.

Local settings are encrypted with Windows DPAPI in `.jetrent-local/settings.dpapi`. The file is private to this Windows user on this computer. Keep it out of source control and leave it in place. The scripts neither create nor overwrite a `backend/.env` file. If a manual installation already exists, use a separate fresh checkout for automatic setup.

Running setup again with the same settings reinstalls dependencies and verifies the existing database and SMTP account. It does not rerun the seed, reset accounts or remove existing records. Stop JetRent before rerunning setup. To rotate the sender credentials after an app password change, use `.\setup.ps1 -UpdateGmail`. The previous encrypted settings are replaced only after verification.

### 4. Create accounts and sign in

- **Customer** — Open [Sign up](http://127.0.0.1:8080/auth.html?mode=signup). Use a different mailbox from the administrator. Enter your first name, last name, phone and email. Request a code and enter the **four digits** from your email within five minutes. On later visits, use Sign in and request a new code.
- **Administrator** — Open [Management login](http://127.0.0.1:3000/yonetici.html). Enter the administrator email and password chosen at setup, then enter the **six-digit** email code within five minutes. Use the same browser page that requested the challenge.
- Sessions are held in memory for this local configuration. Sign in again after restarting the server. If a message is delayed, check spam and wait at least one minute before requesting a replacement.

## Demo Payment Testing

Use only the synthetic examples below with **Demo Student** as the cardholder. Never enter a real card. This checkout simulates the result locally. It does not contact a bank, verify the account balance or collect money. No Stripe key is required.

1. Sign in as a customer. Choose an available vehicle and a future pickup within the next 30 days. A 24-hour rental is a convenient test. Continue from vehicle details to checkout so the browser has a valid rental draft.
2. Try the invalid examples first, then the forced decline, then the successful case. Enter the expiry as MM/YY. Use a future month if the example date is no longer current.
3. For an English presentation, select English before entering checkout.

| Scenario | Synthetic card number | Expiry | CVV | Expected result |
| --- | --- | --- | --- | --- |
| Invalid checksum | `4242 4242 4242 4241` | `12/39` | `123` | Inline validation. No booking request. |
| Expired card | `4242 4242 4242 4242` | `01/20` | `123` | Inline validation. No booking request. |
| Short CVV | `4242 4242 4242 4242` | `12/39` | `12` | Inline validation. No booking request. |
| Simulated decline | `4000 0000 0000 0002` | `12/39` | `123` | **Payment failed**. The demo attempt is recorded as `failed`. |
| Simulated approval | `4242 4242 4242 4242` | `12/39` | `123` | **Payment successful** after server checks. The demo attempt is recorded as `demo_paid`. |

The browser checks the name, a 12–19 digit Luhn checksum, a current or future month and three or four CVV digits. Only the special decline number triggers the failure screen after passing format validation. The app does not determine whether another correctly formatted number is a real, valid bank card. Incorrect formatting produces a field error. A price change, an expired session or overlapping dates can also prevent checkout.

The demo posts a status and reference to the local API. It omits the card number, expiry and CVV from the rental payload. Both completed demo outcomes can create local history and send a status email through the configured SMTP mailbox. A successful attempt can block the selected dates and request pickup approval. Use a separate test installation and fresh, non-overlapping dates for a repeat presentation.

See `web/js/payment/payment.js` for browser validation and `backend/index.js` and `backend/pricing.js` for server checks.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Required software missing | Install the listed software and reopen PowerShell. The PostgreSQL client is optional for the automatic path if the local service is running. |
| PostgreSQL connection or role creation fails | Check the local service, port, PostgreSQL login and permissions. Use PostgreSQL 18 or newer. |
| Gmail verification fails | Check the sender, app password, 2-Step Verification and SMTP network access. Use `-UpdateGmail` for an existing install. |
| A port is unavailable | Close the other process yourself or stop an older JetRent terminal with Ctrl+C. The scripts never stop another application to free a port. |
| Cannot decrypt settings | Use the original Windows account and its local settings. Keep existing databases and files intact. A new checkout creates an independent installation. |
| Setup was interrupted | If the encrypted settings were saved, rerun setup. Otherwise a partial database or role may remain. Inspect it with the database administrator. No existing database is automatically dropped or adopted. |
| Browser did not open | Use the links printed by the starter. Check the catalog and verify the five photos in `storage/uploads`. |
| Protected panel cannot be opened | Use the management login through port 3000, keep the project outside hidden directories and sign in again. |

## Optional manual setup

Use this alternative **only in a separate checkout** if you want to manage the database and configuration yourself. Follow the manual steps below instead of the automatic scripts. Never run the manual database initialization against an existing installation.

### 1. Prerequisites

Use Node.js 22.21 with npm, PostgreSQL 18 with its command-line tools on PATH, Python 3 and two PowerShell terminals. Start in the repository root. PostgreSQL must be running. The examples use port 5432 for PostgreSQL, 3000 for the API and panel, and 8080 for the website. Use a trusted machine with inbound access blocked. The development API listens on all network interfaces.

Internet access is needed for npm, Gmail delivery, map tiles and externally hosted browser assets. Use a Gmail account with 2-Step Verification and permission to create an [app password](https://support.google.com/accounts/answer/185833). If the option is unavailable, check the account policy before continuing.

### 2. Initialize a fresh database

Choose unique names if the example role or database already exists. Use the same names throughout. Replace `postgres` with your local database administrator if necessary. The first command prompts for the new owner's password. Keep it for the backend. Stop on any error.

```powershell
createuser -h 127.0.0.1 -p 5432 -U postgres -P jetrent_owner
createdb -h 127.0.0.1 -p 5432 -U postgres -O jetrent_owner -T template0 -E UTF8 jetrent_local
psql -X -h 127.0.0.1 -p 5432 -U jetrent_owner -d jetrent_local -v ON_ERROR_STOP=1 -1 -f database/schema.sql
psql -X -h 127.0.0.1 -p 5432 -U jetrent_owner -d jetrent_local -v ON_ERROR_STOP=1 -1 -f database/seed.sql
```

Skip the last command for an empty fleet. Run the seed once. The schema and seed refuse a populated public schema and a populated fleet respectively. Do not run historical migrations sequentially on this snapshot. It already includes rental references and the vehicle field cleanup. The optional PostgreSQL session store and database-backed MFA require separate configuration and grants. Local development uses memory sessions, which expire when the API restarts.

### 3. Configure the API

In terminal one, run

```powershell
Set-Location backend
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Set `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD` for the database from step 2. Use the database owner for this local installation. Quote values containing spaces or # in the dotenv file. Keep `PG_TLS=false` only for local development. Inherited environment variables take precedence over the file. Check the destination before starting the server. Development startup can create missing database objects and update time zones and rental counters.

Set `SMTP_USER` to your Gmail address and `SMTP_PASS` to its app password without grouping spaces. JetRent uses Gmail SMTP over TLS. Generate a unique secret locally and put the result in `OTP_SECRET` (minimum 32 characters). Keep the output private.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Leave optional integration keys blank for the basic setup. The default map uses the backend vector tile route. Stripe test checkout requires a separate test key and development mode. Use no live payment keys. Do not expose your .env, database or backend directory through a file server.

### 4. Create the first administrator

Use a separate mailbox you control that is not already registered. The SMTP sender does not automatically become an administrator. In a terminal, connect to the new database as its owner.

```powershell
psql -X -h 127.0.0.1 -p 5432 -U jetrent_owner -d jetrent_local -v ON_ERROR_STOP=1
```

In psql run the following commands. Enter the actual address at the prompt. The password must initially be NULL. If the insert does not return one row, stop and check the address. Never reset an existing user's password through this procedure.

```sql
\prompt 'Administrator email: ' admin_email
INSERT INTO public.kullanicilar (ad, soyad, email, rol, sifre)
SELECT 'Local', 'Administrator', lower(trim(:'admin_email')), 'admin', NULL
WHERE NOT EXISTS (
  SELECT 1 FROM public.kullanicilar WHERE lower(email) = lower(trim(:'admin_email'))
)
RETURNING id, rol;
\q
```

Temporarily set `ADMIN_INITIAL_DATABASE` to the exact value of `PGDATABASE` and `ADMIN_INITIAL_EMAIL` to the inserted address in `backend/.env`. From the backend directory, run

```powershell
node admin-sifre.js
```

Enter the same unique password twice in the terminal. Input is hidden. Use at least 15 characters and at most 72 UTF-8 bytes. Clear both ADMIN_INITIAL fields immediately after success. This tool only initializes an administrator whose password is still NULL.

### 5. Start both interfaces

In terminal one from `backend/` run

```powershell
node index.js
```

In terminal two from the repository root run

```powershell
Set-Location web
python -m http.server 8080 --bind 127.0.0.1
```

- Open [the website](http://127.0.0.1:8080/) and [the catalog API](http://127.0.0.1:3000/api/katalog). The seeded catalog contains Audi RS7, McLaren GT/GTS and Cupra Leon.
- Open [customer registration](http://127.0.0.1:8080/auth.html), choose sign up, provide your first and last name, phone and a different email address. Enter the four-digit code within five minutes. Returning customers request a new code with their email address.
- Open [administrator login](http://127.0.0.1:3000/yonetici.html). Use the administrator email and password, then the six-digit email code. Additional authenticator verification applies when configured.
- Stop each server with Ctrl+C. Never serve the repository root or admin/panels as static content.

If mail does not arrive, check the recipient, spam folder, Gmail app password, outbound SMTP access and rate limits. Verification sends real email. If photos are missing, check that the five seed files are in storage/uploads and that the API is running. Permanent deletion of a vehicle can remove its unreferenced local photos. Vehicles with rental history cannot be deleted through the panel. Restore public seed photos from the original checkout only when restoring their associated catalog.

## Checks and publication

Run the following from the root after installing dependencies.

```powershell
npm.cmd --prefix backend test
node --test tests/backend/map-labels.test.js tests/backend/vehicle-photos.test.js tests/shared/*.test.cjs
```

These checks use fixtures. Keep integration tests away from real data. Before publishing a fork, review the support phone, WhatsApp link, email and privacy notices in `web/index.html` and `web/member.html`.

Keep credentials local. Review `git status --short` and `git diff --cached --stat` before every commit. Runtime uploads, backups and generated data belong outside Git. Never force-add ignored files. Verify redistribution rights for all images and third-party assets before publishing. This walkthrough is for local development. Production requires a separate deployment and security review.
