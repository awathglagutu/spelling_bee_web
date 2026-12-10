@echo off
title Spelling Bee Launcher
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if not exist "node_modules\ws" goto install
if not exist "node_modules\sharp" goto install
goto run
:install
(
  echo Installing packages, one moment...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
:run
echo Starting the Spelling Bee launcher. Keep this window open; closing it stops the server.
node launcher\launcher.mjs
if errorlevel 1 pause
