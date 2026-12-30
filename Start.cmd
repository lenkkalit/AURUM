@echo off
setlocal
cd /d "%~dp0"
title AURUM
set "PYTHONUTF8=1"
set "PYTHONDONTWRITEBYTECODE=1"
set "PIP_DISABLE_PIP_VERSION_CHECK=1"
set "PY=python"
python -c "import sys; sys.exit(sys.version_info[:2] != (3,12) or sys.maxsize < 2**32)" 2>nul
if errorlevel 1 set "PY=py -3.12"
%PY% -c "import sys; sys.exit(sys.version_info[:2] != (3,12) or sys.maxsize < 2**32)" 2>nul
if errorlevel 1 (
  echo Please install Python 3.12 x64 and enable Add Python to PATH.
  goto fail
)
if not exist ".venv\Scripts\python.exe" (
  echo Preparing the AURUM environment...
  %PY% -m venv .venv
  if errorlevel 1 goto fail
)
set "VENV=.venv\Scripts\python.exe"
if not exist ".venv\aurum-ready" (
  if not exist "wheels.zip" (
    echo Missing wheels.zip. Extract the complete project first.
    goto fail
  )
  echo Unpacking offline dependencies...
  "%VENV%" -m zipfile -e wheels.zip .venv\wheels
  if errorlevel 1 goto fail
  "%VENV%" -m pip install --no-index --find-links=.venv\wheels -r requirements.txt
  if errorlevel 1 goto fail
  "%VENV%" -m pip check
  if errorlevel 1 goto fail
  echo ok>".venv\aurum-ready"
)
if /i "%~1"=="--check" (
  "%VENV%" -c "from app import create_app; c=create_app(':memory:').test_client(); s=c.get('/api/state').json; assert s['matches'] and s['supply']==1000 and c.get('/').status_code==200; print('AURUM OK')"
  exit /b
)
"%VENV%" app.py --open
if errorlevel 1 goto fail
exit /b 0
:fail
echo AURUM could not start.
pause
exit /b 1
