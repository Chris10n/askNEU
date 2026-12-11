<#
.SYNOPSIS
    Write the kiosk's shared device token into the gitignored firmware/sdkconfig.

.DESCRIPTION
    The token is the value the backend checks in X-Device-Token. Set the same
    value as DEVICE_TOKEN on the server, then rebuild and flash.

    Nothing is echoed back, so the secret does not land in the terminal
    transcript. Pass it as an argument or let the script ask for it.

.EXAMPLE
    .\tools\set-device-token.ps1 -Token "paste-the-token-here"
#>

[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string] $Token
)

$ErrorActionPreference = 'Stop'

$sdkconfig = Join-Path (Split-Path -Parent $PSScriptRoot) 'sdkconfig'

if (-not (Test-Path $sdkconfig)) {
    throw "sdkconfig not found at $sdkconfig. Build the firmware once so ESP-IDF creates it."
}

if ([string]::IsNullOrWhiteSpace($Token)) {
    $secure = Read-Host -AsSecureString 'Device token'
    $Token = [System.Net.NetworkCredential]::new('', $secure).Password
}

$Token = $Token.Trim()

if ($Token.Length -eq 0) {
    throw 'The token is empty.'
}

if ($Token -match '[\r\n"\\]') {
    throw 'The token contains a newline, double quote or backslash, which sdkconfig cannot store as-is.'
}

$line = 'CONFIG_ASKNEU_DEVICE_TOKEN="' + $Token + '"'
$lines = [System.IO.File]::ReadAllLines($sdkconfig)
$replaced = $false

for ($i = 0; $i -lt $lines.Length; $i++) {
    if ($lines[$i] -match '^\s*CONFIG_ASKNEU_DEVICE_TOKEN\s*=') {
        $lines[$i] = $line
        $replaced = $true
    }
}

if (-not $replaced) {
    $lines += $line
}

[System.IO.File]::WriteAllLines($sdkconfig, $lines, [System.Text.UTF8Encoding]::new($false))

Write-Host "Wrote CONFIG_ASKNEU_DEVICE_TOKEN to $sdkconfig"
Write-Host ''
Write-Host 'The server needs the same value as DEVICE_TOKEN.'
Write-Host 'Then rebuild and flash (in the firmware directory):'
Write-Host '  idf.py -B <build-dir> -p COM3 build flash'
