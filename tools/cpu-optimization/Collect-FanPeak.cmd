@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "result=FanPeak-%RANDOM%-%RANDOM%.json"
echo Keep existing fan control active for 30 seconds.
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File ".\Measure-FanHostPeak.ps1" -OutputPath "%result%"
set "rc=%errorlevel%"
if "%rc%"=="0" echo Result: "%CD%\%result%"
if not "%rc%"=="0" echo No complete sample. Check the error above.
popd
pause
exit /b %rc%
