#Requires -Version 7.4
[CmdletBinding()]
param([switch]$Launch)
$ErrorActionPreference = 'Stop'
$cli = Join-Path $PSScriptRoot 'live.mjs'
if ($Launch) {
    $config = node $cli config
    if ($LASTEXITCODE -ne 0) { throw 'Run setup first' }
    $exe = ($config | ConvertFrom-Json).exe
    if (-not (Get-Process -Name WorkBuddy-app -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath $exe -Environment @{WORKBUDDY_REMOTE_DEBUGGING_PORT='0'} -WindowStyle Hidden
    }
}
$attempts = if ($Launch) { 20 } else { 1 }
for ($i=0; $i -lt $attempts; $i++) {
    $result = node $cli doctor 2>&1
    if ($LASTEXITCODE -eq 0) { $result; return }
    if ($i+1 -lt $attempts) { Start-Sleep -Seconds 1 }
}
throw "WorkBuddy unavailable. Check the running instance and debug consent. $result"
