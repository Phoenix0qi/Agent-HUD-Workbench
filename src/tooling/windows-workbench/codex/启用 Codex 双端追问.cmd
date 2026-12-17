@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Configure-CodexQuestions.ps1" -Action Enable
set "hud_result=%ERRORLEVEL%"
pause
exit /b %hud_result%
