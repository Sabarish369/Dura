@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" goto setup
if not exist "main\DuraGuard.exe" goto setup
if not exist "os_helper\DuraUIA.exe" goto setup
if not exist "duradesk\.venv\Scripts\python.exe" goto setup
goto launch
:setup
echo Setting up Dura. The first download may take a few minutes.
call npm.cmd ci --include=dev --no-fund --no-audit || goto failed
call npm.cmd run setup || goto failed
:launch
call npm.cmd start || goto failed
exit /b 0
:failed
echo Setup or launch failed. Check the error above and the prerequisites in README.md.
pause
exit /b 1
