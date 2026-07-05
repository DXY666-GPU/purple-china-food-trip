@echo off
cd /d %~dp0
python main.py
if errorlevel 1 (
  echo.
  echo Python was not found. Please install Python 3, or run this project from GitHub Pages.
  pause
)
