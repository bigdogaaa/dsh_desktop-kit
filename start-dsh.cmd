@echo off
setlocal
if "%~1"=="" (
  echo Usage: start-dsh.cmd "C:\path\to\DSH.exe" ["C:\path\to\dsh-home"]
  exit /b 2
)
if not exist "%~1" (
  echo DSH executable not found.
  exit /b 2
)
if not "%~2"=="" set "DSH_HOME=%~2"
start "" "%~1"
