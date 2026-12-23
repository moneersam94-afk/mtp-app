@echo off
rem The owner's wallet window (docs/WALLET_SETUP.md). Runs on this computer only.
cd /d "%~dp0"
title King4Trade wallet
node tools\wallet\app.ts
if errorlevel 1 pause
