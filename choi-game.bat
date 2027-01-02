@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

title Tien Dao Mobile 3D - Launcher

where node >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Node.js. Vui long cai dat Node.js truoc khi chay game.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [1/3] Dang cai dat dependencies...
    call npm install
    if errorlevel 1 (
        echo [LOI] Cai dat dependencies that bai.
        pause
        exit /b 1
    )
)

if not exist "dist\index.html" (
    echo [2/3] Dang build game lan dau...
    call npm run build
    if errorlevel 1 (
        echo [LOI] Build game that bai.
        pause
        exit /b 1
    )
)

echo [3/3] Dang mo game tai http://localhost:4173 ...
echo Nhan Ctrl+C hoac dong cua so nay de tat game.
echo.
call ".\node_modules\.bin\vite.cmd" preview --host --port 4173 --open

if errorlevel 1 (
    echo.
    echo [LOI] Khong the khoi chay may chu game.
    pause
)
