@echo off
setlocal
set "t3_node=node.exe"
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "t3_node=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if "%~1"=="" (
  "%t3_node%" "%~dp0launch.mjs" desktop
) else (
  "%t3_node%" "%~dp0launch.mjs" desktop "%~1"
)
if errorlevel 1 (
  pause
  exit /b 1
)
