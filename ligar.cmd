@echo off
chcp 65001 >nul
title Bot do UNMAPPED
cd /d "%~dp0"
if not exist node_modules call npm ci
node src\index.js
pause
