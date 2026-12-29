# Keep this terminal open. Both local servers stop on Ctrl+C.
[CmdletBinding()]
param([switch]$NoBrowser)

function Start-JetRent {
    . (Join-Path $PSScriptRoot 'scripts\windows.ps1')
    Test-JetRentRequirements
    if (!(Test-Path -LiteralPath $settingsFile) -or !(Test-Path -LiteralPath (Join-Path $root 'backend\node_modules\express'))) {
        throw 'No complete installation found. Run .\setup.ps1 first.'
    }
    Test-JetRentPorts
    Invoke-JetRentTool 'start' @{config=(Read-JetRentSettings);python=$script:pythonPath;browser=(!$NoBrowser)}
}
try { Start-JetRent } catch { Write-Host "Startup failed: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
