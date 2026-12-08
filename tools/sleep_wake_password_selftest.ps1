[CmdletBinding()]
param([string]$OutputDirectory = '', [switch]$LiveReadOnly)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'sleep-wake-password' -OutputDirectory $OutputDirectory -ToolsDirectory $PSScriptRoot -Action {
    param($OutputDirectory)
    @'
@echo off
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if errorlevel 1 exit /b %errorlevel%
cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE /I"%YMCC_FIXTURE_PROJECT_ROOT%\native" /I"%YMCC_FIXTURE_PROJECT_ROOT%\deps\json" "%YMCC_FIXTURE_PROJECT_ROOT%\tools\sleep_wake_password_selftest.cpp" /Fosleep-wake-password.obj /Fesleep-wake-password.exe
exit /b %errorlevel%
'@ | Set-Content -LiteralPath 'compile.cmd' -Encoding ASCII
    & (Join-Path $env:SystemRoot 'System32\cmd.exe') /d /v:off /c compile.cmd
    if ($LASTEXITCODE -ne 0) { throw "Sleep wake password fixture compilation failed: $LASTEXITCODE" }
    $arguments = @('.')
    if ($LiveReadOnly) { $arguments += '--live-read-only' }
    & (Join-Path $OutputDirectory 'sleep-wake-password.exe') @arguments
    if ($LASTEXITCODE -ne 0) { throw "Sleep wake password native selftest failed: $LASTEXITCODE" }
}
