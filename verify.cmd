@echo off
setlocal
pushd "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "OPENBLAS_NUM_THREADS=1"
chcp 65001 >nul
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -m tools.verify
) else (
  python -m tools.verify
)
set "RESULT=%ERRORLEVEL%"
popd
echo.
if not "%RESULT%"=="0" echo Verification failed. See README.md.
if /i not "%~1"=="--no-pause" pause
exit /b %RESULT%
