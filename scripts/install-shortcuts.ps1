param([switch]$NoStartup, [switch]$TakeOverCodexIcon, [switch]$RestartService)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$start = Join-Path $PSScriptRoot 'start.ps1'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shell = New-Object -ComObject WScript.Shell
$homeDir = if ($env:CODEX_LIVEWALL_HOME) { $env:CODEX_LIVEWALL_HOME } else { Join-Path $env:LOCALAPPDATA 'CodexLiveWall' }
function New-AppLink([string]$Path, [string]$ExtraArguments, [string]$Description, [string]$IconLocation = "$powershell,0") {
  $link = $shell.CreateShortcut($Path)
  $link.TargetPath = $powershell
  $link.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$start`" $ExtraArguments"
  $link.WorkingDirectory = $root
  $link.IconLocation = $IconLocation
  $link.Description = $Description
  $link.Save()
}
if ($RestartService) {
  & (Join-Path $PSScriptRoot 'stop.ps1')
  & $start
}
$desktop = [Environment]::GetFolderPath('Desktop')
$desktopLink = Join-Path $desktop 'Codex LiveWall.lnk'
New-AppLink -Path $desktopLink -ExtraArguments '-Open' -Description 'Open Codex LiveWall control panel'
Write-Output "Desktop shortcut: $desktopLink"
if (-not $NoStartup) {
  $startup = [Environment]::GetFolderPath('Startup')
  $startupLink = Join-Path $startup 'Codex LiveWall.lnk'
  New-AppLink -Path $startupLink -ExtraArguments '' -Description 'Start Codex with LiveWall when signing in'
  Write-Output "Startup shortcut: $startupLink"
}
if ($TakeOverCodexIcon) {
  New-Item -ItemType Directory -Path $homeDir -Force | Out-Null
  $iconFile = Join-Path $homeDir 'codex.ico'
  try {
    Add-Type -AssemblyName System.Drawing
    $package = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1
    if (-not $package) { throw 'OpenAI.Codex package not found' }
    $exe = Join-Path $package.InstallLocation 'app\ChatGPT.exe'
    $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
    $stream = [IO.File]::Create($iconFile)
    try { $icon.Save($stream) } finally { $stream.Dispose(); $icon.Dispose() }
  } catch {
    Write-Warning "Could not extract the official icon; the launcher keeps the same visible name but uses the PowerShell icon: $($_.Exception.Message)"
    $iconFile = $powershell
  }
  $backup = Join-Path $homeDir 'backups'
  New-Item -ItemType Directory -Path $backup -Force | Out-Null
  $codexDesktop = Join-Path $desktop 'ChatGPT.lnk'
  if (Test-Path -LiteralPath $codexDesktop) {
    $saved = Join-Path $backup 'ChatGPT.lnk.before-livewall'
    if (-not (Test-Path -LiteralPath $saved)) { Copy-Item -LiteralPath $codexDesktop -Destination $saved }
  }
  New-AppLink -Path $codexDesktop -ExtraArguments '' -Description 'Codex with LiveWall' -IconLocation "$iconFile,0"
  Write-Output "Codex launcher: $codexDesktop"
  $userPrograms = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
  if (Test-Path -LiteralPath $userPrograms) {
    $codexStart = Join-Path $userPrograms 'Codex.lnk'
    if (Test-Path -LiteralPath $codexStart) {
      $savedStart = Join-Path $backup 'StartMenu-Codex.lnk.before-livewall'
      if (-not (Test-Path -LiteralPath $savedStart)) { Copy-Item -LiteralPath $codexStart -Destination $savedStart }
    }
    New-AppLink -Path $codexStart -ExtraArguments '' -Description 'Codex with LiveWall' -IconLocation "$iconFile,0"
    Write-Output "Start menu Codex launcher: $codexStart"
  }
}
