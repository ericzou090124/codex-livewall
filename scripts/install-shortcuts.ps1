param([switch]$NoStartup)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$start = Join-Path $PSScriptRoot 'start.ps1'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shell = New-Object -ComObject WScript.Shell
function New-AppLink([string]$Path, [string]$ExtraArguments, [string]$Description) {
  $link = $shell.CreateShortcut($Path)
  $link.TargetPath = $powershell
  $link.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$start`" $ExtraArguments"
  $link.WorkingDirectory = $root
  $link.IconLocation = "$powershell,0"
  $link.Description = $Description
  $link.Save()
}
$desktop = [Environment]::GetFolderPath('Desktop')
$desktopLink = Join-Path $desktop 'Codex LiveWall.lnk'
New-AppLink -Path $desktopLink -ExtraArguments '-Open' -Description 'Open Codex LiveWall control panel'
Write-Output "Desktop shortcut: $desktopLink"
if (-not $NoStartup) {
  $startup = [Environment]::GetFolderPath('Startup')
  $startupLink = Join-Path $startup 'Codex LiveWall.lnk'
  New-AppLink -Path $startupLink -ExtraArguments '' -Description 'Start Codex LiveWall when signing in'
  Write-Output "Startup shortcut: $startupLink"
}
