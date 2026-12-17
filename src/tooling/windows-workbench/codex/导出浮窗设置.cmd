@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Transfer-HudAppearance.ps1" -Action Export
set "hud_result=%ERRORLEVEL%"
pause
exit /b %hud_result%
