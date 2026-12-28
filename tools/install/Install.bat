@echo off
setlocal
set "PSModulePath="
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-AkashicGrimoire.ps1" %*
set "result=%errorlevel%"
pause
exit /b %result%
