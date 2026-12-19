param([switch]$Open, [switch]$NoCodex)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$bundledNode = Join-Path $root 'runtime\node.exe'
$node = if (Test-Path -LiteralPath $bundledNode -PathType Leaf) { $bundledNode } else { (Get-Command node.exe -ErrorAction Stop).Source }
$version = (& $node --version).TrimStart('v').Split('.')
if ([int]$version[0] -lt 22) { throw "Node.js 22+ is required; found $(& $node --version)." }
$homeDir = if ($env:CODEX_LIVEWALL_HOME) { $env:CODEX_LIVEWALL_HOME } else { Join-Path $env:LOCALAPPDATA 'CodexLiveWall' }
$lockFile = Join-Path $homeDir 'service.lock'
$running = $false
if (Test-Path -LiteralPath $lockFile) {
  try {
    $lock = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
    $process = Get-Process -Id ([int]$lock.pid) -ErrorAction SilentlyContinue
    $running = $null -ne $process
    if ($running -and $Open) { Start-Process "http://127.0.0.1:$($lock.controlPort)/" }
  } catch { $running = $false }
}
if (-not $running) {
  $arguments = '"' + (Join-Path $root 'src\main.mjs') + '"'
  if ($Open) { $arguments += ' --open' }
  Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $root -WindowStyle Hidden | Out-Null
  Start-Sleep -Milliseconds 1800
  try {
    $newLock = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$($newLock.controlPort)/api/status" -TimeoutSec 2
    Write-Output "Codex LiveWall background service started on port $($newLock.controlPort) (pid $($health.pid))."
  } catch { throw 'The background service did not become ready. Run src/main.mjs from a terminal to inspect the error.' }
} elseif (-not $Open) { Write-Output 'Codex LiveWall is already running.' }
$configPath = Join-Path $homeDir 'config.json'
$cdpPort = if (Test-Path -LiteralPath $configPath) { [int](Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).cdpPort } else { 9337 }
if (-not $NoCodex) {
  $guardScript = Join-Path $PSScriptRoot 'codex-guard.ps1'
  $guardLock = Join-Path $homeDir 'guard.lock'
  $guardRequest = Join-Path $homeDir 'guard.launch'
  $guardAlive = $false
  if (Test-Path -LiteralPath $guardLock) {
    try {
      $guard = Get-Content -LiteralPath $guardLock -Raw | ConvertFrom-Json
      $guardAlive = $null -ne (Get-Process -Id ([int]$guard.pid) -ErrorAction SilentlyContinue)
    } catch { $guardAlive = $false }
  }
  if ($guardAlive) {
    Set-Content -LiteralPath $guardRequest -Value (Get-Date).ToUniversalTime().ToString('o') -Encoding ascii
  } else {
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $guardArguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$guardScript`" -Port $cdpPort -LaunchNow"
    Start-Process -FilePath $powershell -ArgumentList $guardArguments -WorkingDirectory $root -WindowStyle Hidden | Out-Null
  }
}
