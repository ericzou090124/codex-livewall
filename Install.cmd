@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-shortcuts.ps1" -TakeOverCodexIcon -RestartService
if errorlevel 1 (
  echo.
  echo Codex LiveWall shortcut installation failed. Review the message above.
)
pause
