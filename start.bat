@echo off
title TypeApp
cd /d "%~dp0"
echo Iniciando TypeApp em http://localhost:8765 ...
start "" http://localhost:8765
python server.py
pause
