@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Configure-CodexQuestions.ps1" -Action Disable
set "hud_result=%ERRORLEVEL%"
pause
exit /b %hud_result%
