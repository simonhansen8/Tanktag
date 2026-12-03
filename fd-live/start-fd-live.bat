@echo off
rem Starter Tanktag live. Ekstra valg, fx --vaelg-mappe, kan skrives efter.
cd /d "%~dp0"
py fd_live.py %*
pause
