@echo off
rem Chạy toàn bộ dự án — xem run.js. Ví dụ: run.cmd app --setup
node "%~dp0run.js" %*
if errorlevel 1 pause
