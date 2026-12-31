@echo off
rem doci build entry. All real work lives in tools\build.ps1.
rem Usage: build.bat            build using the version in VERSION
rem        build.bat 1.2.0      build with an explicit version
chcp 65001 >nul
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\build.ps1" %*
set "CODE=%ERRORLEVEL%"
if not "%CODE%"=="0" echo. & echo BUILD FAILED, exit code %CODE%
endlocal & exit /b %CODE%