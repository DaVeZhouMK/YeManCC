[CmdletBinding()]
param([string]$OutputDirectory = '')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'steam-presence' -OutputDirectory $OutputDirectory -ToolsDirectory $PSScriptRoot -Action {
    param($OutputDirectory)
    @'
@echo off
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if errorlevel 1 exit /b %errorlevel%
cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /I"%YMCC_FIXTURE_PROJECT_ROOT%\native" "%YMCC_FIXTURE_PROJECT_ROOT%\tools\steam_presence_selftest.cpp" /Fosteam-presence.obj /Festeam-presence.exe /link advapi32.lib
exit /b %errorlevel%
'@ | Set-Content -LiteralPath 'compile.cmd' -Encoding ASCII
    & (Join-Path $env:SystemRoot 'System32\cmd.exe') /d /v:off /c compile.cmd
    if ($LASTEXITCODE -ne 0) { throw "Steam presence fixture compilation failed: $LASTEXITCODE" }
    & (Join-Path $OutputDirectory 'steam-presence.exe')
    if ($LASTEXITCODE -ne 0) { throw "Steam presence selftest failed: $LASTEXITCODE" }
}
