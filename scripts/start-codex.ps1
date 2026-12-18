[CmdletBinding()]
param(
  [int]$Port = 0,
  [switch]$RestartCodex
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$homeDir = if ($env:CODEX_LIVEWALL_HOME) { $env:CODEX_LIVEWALL_HOME } else { Join-Path $env:LOCALAPPDATA 'CodexLiveWall' }
if ($Port -eq 0) {
  $configPath = Join-Path $homeDir 'config.json'
  $Port = if (Test-Path -LiteralPath $configPath) { [int](Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).cdpPort } else { 9337 }
}
if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Port must be between 1024 and 65535.' }
try {
  $null = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2
  Write-Output "A verified loopback debugging endpoint is already available on port $Port."
  exit 0
} catch {}
$package = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1
if (-not $package) { throw 'The official Microsoft Store OpenAI.Codex package is not installed for this user.' }
$exe = Join-Path $package.InstallLocation 'app\ChatGPT.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'The registered OpenAI.Codex package has no app\ChatGPT.exe.' }
$existing = @(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -ieq $exe })
if ($existing.Count -gt 0) {
  if (-not $RestartCodex) {
    throw 'Codex is already running without the requested loopback port. Save your work and rerun with -RestartCodex to replace it with the verified debugging session.'
  }
  foreach ($process in $existing) { try { [void](Get-Process -Id ([int]$process.ProcessId) -ErrorAction Stop).CloseMainWindow() } catch {} }
  $deadline = (Get-Date).AddSeconds(15)
  do {
    Start-Sleep -Milliseconds 300
    $left = @(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -ieq $exe })
  } while ($left.Count -gt 0 -and (Get-Date) -lt $deadline)
  foreach ($process in $left) { Stop-Process -Id ([int]$process.ProcessId) -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
$profileDir = Join-Path $homeDir 'cdp-profile'
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
$arguments = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=$Port --user-data-dir=`"$profileDir`""
Start-Process -FilePath $exe -ArgumentList $arguments | Out-Null
$deadline = (Get-Date).AddSeconds(45)
do {
  Start-Sleep -Milliseconds 500
  try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2
    if ($version.Browser) { Write-Output "Codex started with a loopback-only renderer on port $Port."; exit 0 }
  } catch {}
} while ((Get-Date) -lt $deadline)
throw "Codex did not expose 127.0.0.1:$Port within 45 seconds. No protected application files were modified."
