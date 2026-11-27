@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist ".venv\Scripts\python.exe" (
    echo The project Python environment is missing. See README.md for setup.
    goto :failure
)
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo Node.js and npm are required. See README.md for setup.
    goto :failure
)
pushd "frontend" || goto :failure
if not exist "node_modules\.bin\esbuild.cmd" (
    call npm.cmd ci --no-audit --no-fund
    if errorlevel 1 goto :frontend_failure
)
call npm.cmd run build
if errorlevel 1 goto :frontend_failure
popd

echo Keep this window open while using the Admissions Assistant.
".venv\Scripts\python.exe" app.py --open
if errorlevel 1 goto :failure
popd
exit /b 0

:frontend_failure
popd
:failure
popd
echo The app could not start.
pause
exit /b 1
