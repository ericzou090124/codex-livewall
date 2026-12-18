$ErrorActionPreference = 'Stop'
$homeDir = if ($env:CODEX_LIVEWALL_HOME) { $env:CODEX_LIVEWALL_HOME } else { Join-Path $env:LOCALAPPDATA 'CodexLiveWall' }
$lockFile = Join-Path $homeDir 'service.lock'
if (-not (Test-Path -LiteralPath $lockFile)) { Write-Output 'Codex LiveWall is not running.'; exit 0 }
$lock = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
$body = @{ action = 'shutdown' } | ConvertTo-Json -Compress
try {
  Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($lock.controlPort)/api/action" -ContentType 'application/json' -Body $body -TimeoutSec 3 | Out-Null
  Start-Sleep -Milliseconds 800
  Write-Output 'Codex LiveWall stopped and its renderer layer was removed.'
} catch { throw "Could not stop the verified local service: $($_.Exception.Message)" }
