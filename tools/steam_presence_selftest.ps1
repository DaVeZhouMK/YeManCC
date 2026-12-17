[CmdletBinding()]
param([string]$OutputDirectory = '')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'steam-presence' -OutputDirectory $OutputDirectory -ToolsDirectory $PSScriptRoot -Action {
    param($OutputDirectory)
    Invoke-YmccFixtureCompiler @('/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2',
        "/I$env:YMCC_FIXTURE_PROJECT_ROOT\native","$env:YMCC_FIXTURE_PROJECT_ROOT\tools\steam_presence_selftest.cpp",
        "/Fo$OutputDirectory\steam-presence.obj","/Fe$OutputDirectory\steam-presence.exe",'/link','advapi32.lib')
    & (Join-Path $OutputDirectory 'steam-presence.exe')
    if ($LASTEXITCODE -ne 0) { throw "Steam presence selftest failed: $LASTEXITCODE" }
}
