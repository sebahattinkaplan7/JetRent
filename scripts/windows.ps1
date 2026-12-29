# Shared Windows helpers for the automatic local installation.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$privateDir = Join-Path $root '.jetrent-local'
$settingsFile = Join-Path $privateDir 'settings.dpapi'

function Test-JetRentRequirements {
    if ($env:OS -ne 'Windows_NT') { throw 'Use Windows PowerShell 5.1 or PowerShell 7 on Windows for this installer.' }
    if ($root -match '[\\/]\.[^\\/]+') { throw 'Extract the project into a normal folder without a leading dot in any folder name. Express protects hidden paths.' }
    $missing = @()
    if (!(Get-Command node.exe -ErrorAction SilentlyContinue) -or !(Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        $missing += 'Install Node.js 22.21 or newer with npm from https://nodejs.org/ and reopen PowerShell.'
    } else {
        & node.exe -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||a===22&&b>=21?0:1)"
        if ($LASTEXITCODE -ne 0) { $missing += 'Update Node.js to 22.21 or newer.' }
    }
    $script:pythonPath = $null
    foreach ($exe in @('python.exe','py.exe')) {
        $tool = Get-Command $exe -ErrorAction SilentlyContinue
        if (!$tool) { continue }
        try {
            $p = & $tool.Source -c "import sys; print(sys.executable if sys.version_info >= (3, 9) else '')" 2>$null
            if ($LASTEXITCODE -eq 0 -and $p -and (Test-Path -LiteralPath $p)) { $script:pythonPath = $p; break }
        } catch { continue }
    }
    if (!$script:pythonPath) { $missing += 'Install Python 3.9 or newer from https://www.python.org/downloads/ with Add Python to PATH.' }
    if (!(Get-Command psql.exe -ErrorAction SilentlyContinue) -and !(Test-Path "$env:ProgramFiles\PostgreSQL\18\bin\postgres.exe")) {
        Write-Warning 'PostgreSQL was not found on PATH. Install PostgreSQL 18 from https://www.postgresql.org/download/windows/ and start its service. The installer will also check your local database connection.'
    }
    if ($missing.Count) { throw ($missing -join [Environment]::NewLine) }
    if (Test-Path -LiteralPath (Join-Path $root 'backend\.env')) {
        throw 'A manual backend/.env already exists. Leave it intact and use a fresh checkout for the automatic installation.'
    }
}

function Test-JetRentPorts {
    $busy = @()
    foreach ($port in 3000,8080) {
        $address = if ($port -eq 3000) { [Net.IPAddress]::Any } else { [Net.IPAddress]::Loopback }
        $listener = [Net.Sockets.TcpListener]::new($address,$port)
        try { $listener.ExclusiveAddressUse = $true; $listener.Start() }
        catch { $busy += $port }
        finally { $listener.Stop() }
    }
    if ($busy.Count) { throw "Port(s) $($busy -join ', ') unavailable. Close the other server or application and retry. No process was stopped." }
}

function Read-JetRentSecret([string]$prompt) {
    $secret = Read-Host $prompt -AsSecureString
    try {
        if (!$secret.Length) { throw 'A required password was left empty.' }
        return [Net.NetworkCredential]::new('', $secret).Password
    } finally { $secret.Dispose() }
}

function Read-JetRentSettings {
    # DPAPI binds the file to this Windows account. Never print its contents.
    try {
        $secret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($settingsFile))
        try { return ([Net.NetworkCredential]::new('', $secret).Password | ConvertFrom-Json) }
        finally { $secret.Dispose() }
    } catch { throw 'Cannot unlock the installation settings. Sign in with the Windows account that ran setup on this computer.' }
}

function Save-JetRentSettings($settings, [bool]$replace) {
    [IO.Directory]::CreateDirectory($privateDir) | Out-Null
    $secret = ConvertTo-SecureString ($settings | ConvertTo-Json -Compress) -AsPlainText -Force
    $tempFile = Join-Path $privateDir ([IO.Path]::GetRandomFileName())
    try {
        [IO.File]::WriteAllText($tempFile, (ConvertFrom-SecureString $secret))
        if ($replace) {
            $previous = Join-Path $privateDir ([IO.Path]::GetRandomFileName())
            [IO.File]::Replace($tempFile,$settingsFile,$previous)
            [IO.File]::Delete($previous)
        }
        else { [IO.File]::Move($tempFile,$settingsFile) }
    } finally {
        $secret.Dispose()
        if ([IO.File]::Exists($tempFile)) { [IO.File]::Delete($tempFile) }
    }
}

function Invoke-JetRentTool([string]$action, $payload) {
    # Use a pipe instead of command-line arguments, history or plaintext configuration files.
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    $payload | ConvertTo-Json -Compress -Depth 4 | & node.exe (Join-Path $root 'scripts\local.cjs') $action
    if ($LASTEXITCODE -ne 0) { throw 'JetRent could not complete this step. See the message above.' }
}
