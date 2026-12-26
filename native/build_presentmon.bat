@echo off
setlocal
if "%~1"=="" exit /b 2
set "PM_OUT=%~f1\presentmon"
if not exist "%PM_OUT%" mkdir "%PM_OUT%"
if not exist "%PM_OUT%" exit /b 2
pushd "%PM_OUT%" || exit /b 2
rem Static, private ETW consumer. Never install or discover a third-party service.
cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /bigobj /DNDEBUG /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN %NATIVE_SYMBOL_COMPILE% /MP3 /c "%~dp0monitor_presentmon.cpp" "%~dp0presentmon\GpuTrace.cpp" "%~dp0presentmon\Hash.cpp" "%~dp0presentmon\InterPresentActivity.cpp" "%~dp0presentmon\NvidiaTraceConsumer.cpp" "%~dp0presentmon\PresentMonTraceConsumer.cpp" "%~dp0presentmon\PresentMonTraceSession.cpp" "%~dp0presentmon\TraceConsumer.cpp" /I"%~dp0..\deps\json"
if not "%errorlevel%"=="0" goto :failed
lib /nologo /OUT:"%PM_OUT%\ymcc_presentmon.lib" monitor_presentmon.obj GpuTrace.obj Hash.obj InterPresentActivity.obj NvidiaTraceConsumer.obj PresentMonTraceConsumer.obj PresentMonTraceSession.obj TraceConsumer.obj
if not "%errorlevel%"=="0" goto :failed
popd
exit /b 0
:failed
popd
exit /b 1
