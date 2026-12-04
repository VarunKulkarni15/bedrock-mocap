@echo off
cd /d "%~dp0endstone_server"
:loop
if exist ".switch_restart" del ".switch_restart"
".venv\Scripts\endstone.exe" -s bedrock_server -y
if exist ".switch_restart" (
  echo [Mocap Endstone] Switching world and restarting...
  goto loop
)
pause
