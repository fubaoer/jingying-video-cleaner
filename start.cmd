@echo off
setlocal
cd /d "%~dp0"

if not exist node_modules\ (
  echo Installing local UI dependencies...
  call npm install
  if errorlevel 1 goto :error
)

call npm start
if errorlevel 1 goto :error
exit /b 0

:error
echo.
echo Failed to start the tool. See the message above.
pause
exit /b 1
