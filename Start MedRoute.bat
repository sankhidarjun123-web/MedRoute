@echo off
rem Double-click this file to start MedRoute AI. It opens in your browser by itself.
title MedRoute AI
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  MedRoute needs Node.js, which is not installed on this computer.
  echo  Install it from https://nodejs.org and then double-click this file again.
  echo.
  pause
  exit /b 1
)

node scripts\start.mjs
if errorlevel 1 (
  echo.
  pause
)
