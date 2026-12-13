@echo off
cd /d "%~dp0" || exit /b 1
where.exe pythonw.exe >nul 2>&1
if not errorlevel 1 (
    start "" pythonw.exe desktop.py
    exit /b
)
python desktop.py
if errorlevel 1 pause
