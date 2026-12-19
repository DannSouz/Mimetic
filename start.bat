@echo off
title Outloud
cd /d "%~dp0"
echo Iniciando Outloud em http://localhost:8765 ...
start "" http://localhost:8765
python server.py
pause

