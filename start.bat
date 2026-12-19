@echo off
title Mimetic
cd /d "%~dp0"
echo Iniciando Mimetic em http://localhost:8765 ...
start "" http://localhost:8765
python server.py
pause


