@echo off
setlocal
set "agent_node=node.exe"
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "agent_node=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if "%~1"=="" (
  "%agent_node%" "%~dp0launch.mjs" chat
) else (
  "%agent_node%" "%~dp0launch.mjs" chat "%~1"
)
if errorlevel 1 (
  pause
  exit /b 1
)
