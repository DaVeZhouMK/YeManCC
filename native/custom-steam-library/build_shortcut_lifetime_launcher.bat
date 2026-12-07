@echo off
setlocal
if "%~1"=="" exit /b 87
set "OUTDIR=%~f1"
if not exist "%OUTDIR%\" exit /b 3
where cl.exe >nul 2>nul
if errorlevel 1 call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /MT /O2 ^
  "%~dp0steam_shortcut_lifetime_launcher.cpp" ^
  /Fo"%OUTDIR%\steam_shortcut_lifetime_launcher.obj" /Fe"%OUTDIR%\YeManSteamShortcut.exe" ^
  /link /SUBSYSTEM:WINDOWS /MACHINE:X64 /MANIFEST:EMBED /MANIFESTUAC:"level='asInvoker' uiAccess='false'" shell32.lib
exit /b %errorlevel%
