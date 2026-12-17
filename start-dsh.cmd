@echo off
setlocal
if "%~1"=="" (
  echo Usage: start-dsh.cmd "C:\path\to\DSH.exe" ["C:\path\to\dsh-home"]
  exit /b 2
)
node "%~dp0start.mjs" "%~f1" "%~f2"
exit /b %errorlevel%
