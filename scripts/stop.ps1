$ErrorActionPreference = 'Stop'
$homeDir = if ($env:CODEX_LIVEWALL_HOME) { $env:CODEX_LIVEWALL_HOME } else { Join-Path $env:LOCALAPPDATA 'CodexLiveWall' }
$guardLock = Join-Path $homeDir 'guard.lock'
$guardRequest = Join-Path $homeDir 'guard.launch'
if (Test-Path -LiteralPath $guardLock) {
  try {
    $guard = Get-Content -LiteralPath $guardLock -Raw | ConvertFrom-Json
    Stop-Process -Id ([int]$guard.pid) -Force -ErrorAction SilentlyContinue
  } catch {}
  Remove-Item -LiteralPath $guardLock -Force -ErrorAction SilentlyContinue
}
Remove-Item -LiteralPath $guardRequest -Force -ErrorAction SilentlyContinue
$lockFile = Join-Path $homeDir 'service.lock'
if (-not (Test-Path -LiteralPath $lockFile)) { Write-Output 'Codex LiveWall is not running.'; exit 0 }
$lock = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
$body = @{ action = 'shutdown' } | ConvertTo-Json -Compress
try {
  Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($lock.controlPort)/api/action" -ContentType 'application/json' -Body $body -TimeoutSec 3 | Out-Null
  Start-Sleep -Milliseconds 800
  Write-Output 'Codex LiveWall stopped and its renderer layer was removed.'
} catch { throw "Could not stop the verified local service: $($_.Exception.Message)" }
