# Run from a fresh Windows checkout. Use -UpdateGmail to replace only the mail credentials.
[CmdletBinding()]
param([switch]$UpdateGmail)

function Install-JetRent {
    . (Join-Path $PSScriptRoot 'scripts\windows.ps1')
    Test-JetRentRequirements
    Test-JetRentPorts
    $existing = Test-Path -LiteralPath $settingsFile
    if ($UpdateGmail -and !$existing) { throw 'Run setup.ps1 once before using -UpdateGmail.' }
    Write-Host 'Installing the locked backend dependencies...'
    & npm.cmd ci --prefix (Join-Path $root 'backend') --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed. Check your network, Node.js version and permissions, then retry.' }

    $setup = @{}
    if ($existing) {
        $config = Read-JetRentSettings
        Write-Host 'Checking the existing installation. The catalog and accounts will not be recreated.'
    } else {
        $port = Read-Host 'Local PostgreSQL port [5432]'
        if (!$port) { $port = '5432' }
        if ($port -notmatch '^\d{1,5}$' -or [int]$port -lt 1 -or [int]$port -gt 65535) { throw 'Enter a valid PostgreSQL port.' }
        $setup.user = (Read-Host 'PostgreSQL setup role with CREATEDB and CREATEROLE [postgres]').Trim()
        if (!$setup.user) { $setup.user = 'postgres' }
        $setup.password = Read-JetRentSecret 'PostgreSQL setup role password'
        $setup.admin = (Read-Host 'First JetRent administrator email').Trim().ToLowerInvariant()
        $setup.adminPassword = Read-JetRentSecret 'New administrator password (15+ characters, at most 72 UTF-8 bytes)'
        if ($setup.adminPassword -cne (Read-JetRentSecret 'Confirm administrator password')) { throw 'Administrator passwords do not match.' }

        # Use independent random values for the database password and OTP signing key.
        $bytes = New-Object byte[] 64
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $id = [Guid]::NewGuid().ToString('N').Substring(0,12)
        $config = [PSCustomObject]@{
            PGHOST='127.0.0.1'; PGPORT="$port"; PGUSER="jr_owner_$id"; PGDATABASE="jetrent_$id"
            PGPASSWORD=[Convert]::ToBase64String($bytes,0,32)
            OTP_SECRET=[Convert]::ToBase64String($bytes,32,32)
            SMTP_USER=''; SMTP_PASS=''
        }
    }
    if (!$existing -or $UpdateGmail) {
        Write-Host 'Enable Google 2-Step Verification and create an app password at https://myaccount.google.com/apppasswords'
        $config.SMTP_USER = (Read-Host 'Gmail sender address').Trim()
        $config.SMTP_PASS = (Read-JetRentSecret 'Gmail app password (16 characters, not your account password)') -replace '\s',''
    }
    $operation = if ($existing) { 'verify' } else { 'install' }
    Invoke-JetRentTool $operation @{config=$config;setup=$setup}
    if (!$existing -or $UpdateGmail) { Save-JetRentSettings $config $existing }
    Write-Host "Ready. Database: $($config.PGDATABASE). Run .\start.ps1 from the repository root."
}
try { Install-JetRent } catch { Write-Host "Setup failed: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
