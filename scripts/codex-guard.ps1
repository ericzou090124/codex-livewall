[CmdletBinding()]
param(
  [int]$Port = 0,
  [switch]$LaunchNow,
  [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$homeDir = if ($env:CODEX_LIVEWALL_HOME) { $env:CODEX_LIVEWALL_HOME } else { Join-Path $env:LOCALAPPDATA 'CodexLiveWall' }

function Get-GuardAction([bool]$PortReady, [bool]$LaunchRequested, [int]$UnmanagedCount) {
  if ($PortReady) {
    if ($UnmanagedCount -gt 0) { return 'takeover-existing' }
    if ($LaunchRequested) { return 'focus-existing' }
    return 'idle'
  }
  if ($LaunchRequested -or $UnmanagedCount -gt 0) { return 'launch-managed' }
  return 'idle'
}

if ($SelfTest) {
  if ((Get-GuardAction $false $false 0) -ne 'idle') { throw 'guard policy: idle failed' }
  if ((Get-GuardAction $false $true 0) -ne 'launch-managed') { throw 'guard policy: explicit launch failed' }
  if ((Get-GuardAction $false $false 1) -ne 'launch-managed') { throw 'guard policy: normal entry failed' }
  if ((Get-GuardAction $true $false 1) -ne 'takeover-existing') { throw 'guard policy: duplicate takeover failed' }
  if ((Get-GuardAction $true $true 0) -ne 'focus-existing') { throw 'guard policy: focus existing failed' }
  if ((Get-GuardAction $true $false 0) -ne 'idle') { throw 'guard policy: managed idle failed' }
  Write-Output 'CODEX_GUARD_SELFTEST_OK'
  exit 0
}

if ($Port -eq 0) {
  $configPath = Join-Path $homeDir 'config.json'
  $Port = if (Test-Path -LiteralPath $configPath) { [int](Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).cdpPort } else { 9337 }
}
if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Port must be between 1024 and 65535.' }
New-Item -ItemType Directory -Path $homeDir -Force | Out-Null
$lockFile = Join-Path $homeDir 'guard.lock'
$requestFile = Join-Path $homeDir 'guard.launch'
$logFile = Join-Path $homeDir 'livewall.log'

if (Test-Path -LiteralPath $lockFile) {
  try {
    $existingGuard = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
    $guardProcess = Get-Process -Id ([int]$existingGuard.pid) -ErrorAction SilentlyContinue
    if ($guardProcess -and $guardProcess.Id -ne $PID) { exit 0 }
  } catch {}
}

$package = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1
if (-not $package) { throw 'The official Microsoft Store OpenAI.Codex package is not installed for this user.' }
$exe = Join-Path $package.InstallLocation 'app\ChatGPT.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'The registered OpenAI.Codex package has no app\ChatGPT.exe.' }
$profileDir = Join-Path $homeDir 'cdp-profile'
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
$managedArguments = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=$Port --user-data-dir=`"$profileDir`""

function Write-GuardLog([string]$Message) {
  try {
    $line = "[{0}] guard: {1}" -f (Get-Date).ToUniversalTime().ToString('o'), $Message
    Add-Content -LiteralPath $logFile -Value $line -Encoding utf8
  } catch {}
}

function Test-DebugEndpoint {
  try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 1
    return [bool]$version.Browser
  } catch { return $false }
}

function Get-CodexWindows {
  return @(Get-Process -Name 'ChatGPT' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
    [pscustomobject]@{ Id = [int]$_.Id; Handle = [int64]$_.MainWindowHandle; Title = [string]$_.MainWindowTitle }
  })
}

function Get-ManagedCodexPid {
  try {
    $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop | Select-Object -First 1
    if ($listener -and $listener.OwningProcess) { return [int]$listener.OwningProcess }
  } catch {}
  try {
    $managed = Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' -and $_.CommandLine -match "--remote-debugging-port=$Port" } | Select-Object -First 1
    if ($managed) { return [int]$managed.ProcessId }
  } catch {}
  return 0
}

function Focus-ManagedWindow([int]$ManagedPid) {
  if ($ManagedPid -le 0) { return }
  try {
    $shell = New-Object -ComObject WScript.Shell
    [void]$shell.AppActivate($ManagedPid)
  } catch {}
  try {
    if (-not ('LiveWallNative.Window' -as [type])) {
      Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; namespace LiveWallNative { public static class Window { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); } }'
    }
    $process = Get-Process -Id $ManagedPid -ErrorAction Stop
    if ($process.MainWindowHandle -ne 0) {
      [void][LiveWallNative.Window]::ShowWindow($process.MainWindowHandle, 9)
      [void][LiveWallNative.Window]::SetForegroundWindow($process.MainWindowHandle)
    }
  } catch {}
}

function Close-UnmanagedCodex([int[]]$Ids, [int]$ManagedPid) {
  $targets = @($Ids | Where-Object { $_ -gt 0 -and $_ -ne $ManagedPid } | Select-Object -Unique)
  if (-not $targets.Count) { return }
  Write-GuardLog "closing plain Codex instance(s) $($targets -join ','); managed PID $ManagedPid remains authoritative"
  foreach ($id in $targets) {
    try { [void](Get-Process -Id $id -ErrorAction Stop).CloseMainWindow() } catch {}
  }
  $deadline = (Get-Date).AddSeconds(10)
  do {
    Start-Sleep -Milliseconds 300
    $left = @($targets | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
  } while ($left.Count -gt 0 -and (Get-Date) -lt $deadline)
  foreach ($id in $left) { try { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue } catch {} }
}

Set-Content -LiteralPath $lockFile -Value (@{ pid = $PID; port = $Port; startedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress) -Encoding ascii
$launchRequested = [bool]$LaunchNow
$managedPid = 0
$lastLaunchAttempt = [datetime]::MinValue
Write-GuardLog "session guard started PID=$PID port=$Port launch=$launchRequested"

try {
  while ($true) {
    if (Test-Path -LiteralPath $requestFile) {
      Remove-Item -LiteralPath $requestFile -Force -ErrorAction SilentlyContinue
      $launchRequested = $true
      Write-GuardLog 'launch request received from LiveWall launcher'
    }
    $portReady = Test-DebugEndpoint
    $windows = @(Get-CodexWindows)
    if ($portReady) {
      $aliveManaged = $managedPid -gt 0 -and [bool](Get-Process -Id $managedPid -ErrorAction SilentlyContinue)
      if (-not $aliveManaged) { $managedPid = Get-ManagedCodexPid }
      $unmanagedIds = @($windows | Where-Object { $_.Id -ne $managedPid } | ForEach-Object { $_.Id })
      $action = Get-GuardAction $true $launchRequested $unmanagedIds.Count
      if ($action -eq 'takeover-existing') {
        Close-UnmanagedCodex -Ids $unmanagedIds -ManagedPid $managedPid
        Focus-ManagedWindow $managedPid
        $launchRequested = $false
      } elseif ($action -eq 'focus-existing') {
        Focus-ManagedWindow $managedPid
        $launchRequested = $false
      }
    } else {
      $managedPid = 0
      $plainIds = @($windows | ForEach-Object { $_.Id })
      $action = Get-GuardAction $false $launchRequested $plainIds.Count
      if ($action -eq 'launch-managed' -and ((Get-Date) - $lastLaunchAttempt).TotalSeconds -ge 20) {
        $lastLaunchAttempt = Get-Date
        Write-GuardLog "official Codex lacks loopback port $Port; launching managed session"
        try { Start-Process -FilePath $exe -ArgumentList $managedArguments | Out-Null } catch { Write-GuardLog "launch failed: $($_.Exception.Message)" }
        $deadline = (Get-Date).AddSeconds(45)
        $ready = $false
        do {
          Start-Sleep -Milliseconds 400
          $ready = Test-DebugEndpoint
        } while (-not $ready -and (Get-Date) -lt $deadline)
        if ($ready) {
          $managedPid = Get-ManagedCodexPid
          if ($plainIds.Count) { Close-UnmanagedCodex -Ids $plainIds -ManagedPid $managedPid }
          Focus-ManagedWindow $managedPid
          Write-GuardLog "managed Codex ready PID=$managedPid"
          $launchRequested = $false
        } else {
          Write-GuardLog "managed Codex did not expose port $Port within 45 seconds"
          $launchRequested = $false
        }
      }
    }
    Start-Sleep -Milliseconds 1200
  }
} finally {
  try {
    $current = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
    if ([int]$current.pid -eq $PID) { Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue }
  } catch {}
}
