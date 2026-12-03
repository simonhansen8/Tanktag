@echo off
rem Starter Tanktag live. Tilføj --vaelg-mappe for at vælge en ny mappe.
cd /d "%~dp0"
py fd_live.py %*
pause
