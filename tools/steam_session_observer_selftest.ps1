[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [switch]$NativeReadObservation,
    [switch]$TrackerFreshGameLink,
    [switch]$HistoricalStartupRetention,
    [switch]$TemporaryGameLinkJoin
)
$ErrorActionPreference = 'Stop'
if ($HistoricalStartupRetention -and ($NativeReadObservation -or $TrackerFreshGameLink -or $TemporaryGameLinkJoin)) {
    throw 'Historical startup retention must run alone'
}
if ($NativeReadObservation -and $TrackerFreshGameLink) { throw 'Select only one observer mode' }
if ($TemporaryGameLinkJoin -and ($NativeReadObservation -or $TrackerFreshGameLink -or $PSBoundParameters.ContainsKey('OutputDirectory'))) {
    throw 'TemporaryGameLinkJoin uses both focused modes and owns its output directory'
}
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
$root = Split-Path -Parent $PSScriptRoot

function Get-ObserverBody([string]$Source, [string]$Signature) {
    $pattern = '(?m)^' + [regex]::Escape($Signature) + '\([^;{}]+\)\s*\{[\s\S]*?^\}'
    $found = [regex]::Matches($Source, $pattern)
    if ($found.Count -ne 1) { throw "Expected one original definition: $Signature" }
    $found[0].Value
}

Invoke-YmccWorkspaceFixture -Prefix 'steam-session-observer' -OutputDirectory $OutputDirectory -ToolsDirectory $PSScriptRoot -Action {
    param($scratch)
    $native = Join-Path $root 'native'
    $main = [IO.File]::ReadAllText((Join-Path $native 'main.cpp'))
    $link = [IO.File]::ReadAllText((Join-Path $native 'steam_game_link_runtime.h'))
    $recovery = [IO.File]::ReadAllText((Join-Path $native 'sleep_steam_recovery.h'))
    $group = Get-ObserverBody $main 'static std::optional<ymcc::steamgamefacts::SteamProcessGroupObservation> nativeSteamOriginalProcessGroup'
    $original = Get-ObserverBody $link 'static TrackerRead trackingOriginal'
    $primaryRows = Get-ObserverBody $recovery 'static json nativePrimaryJoinRows'
    $primaryLegacy = Get-ObserverBody $recovery 'static json nativePrimaryJoin'
    [IO.File]::WriteAllText((Join-Path $scratch 'steam-observer-primary-join.inc'), "template<class TrackerRows>`n$primaryRows`n$primaryLegacy`n")
    [IO.File]::WriteAllText((Join-Path $scratch 'steam-observer-original.inc'), "$group`nnamespace SteamGameLink {`n$original`n}`n")

    $exe = Join-Path $scratch 'observer-selftest.exe'
    $obj = Join-Path $scratch 'observer-selftest.obj'
    $fixture = Join-Path $PSScriptRoot 'steam_session_observer_selftest.cpp'
    $json = Join-Path $root 'deps\json'
    $toolEnvLines = & $env:ComSpec /d /s /c 'call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set'
    if ($LASTEXITCODE -ne 0) { throw 'Steam observer fixture MSVC setup failed' }
    $previous = @{}
    try {
        foreach ($line in $toolEnvLines) {
            if ($line -match '^(Path|Include|Lib|LibPath)=(.*)$') {
                $name = $Matches[1]
                $previous[$name] = [Environment]::GetEnvironmentVariable($name)
                [Environment]::SetEnvironmentVariable($name, $Matches[2])
            }
        }
        $compiler = (Get-Command cl.exe -CommandType Application -ErrorAction Stop).Source
        & $compiler /nologo /std:c++20 /utf-8 /EHsc /MT /O2 "/I$scratch" "/I$native" "/I$json" $fixture "/Fo$obj" "/Fe$exe" /link advapi32.lib user32.lib shell32.lib
        if ($LASTEXITCODE -ne 0) { throw "Steam observer fixture compilation failed: $LASTEXITCODE" }
    } finally {
        foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
    }

    $fixtureArgs = @($scratch)
    if ($HistoricalStartupRetention) {
        $fixtureArgs += @('--steam-log-source','--case','historical-startup-retention')
    } elseif ($NativeReadObservation) {
        $fixtureArgs += '--native-read-observation'
    } elseif ($TrackerFreshGameLink -or $TemporaryGameLinkJoin) {
        if ($TemporaryGameLinkJoin) { $fixtureArgs = @(Join-Path $scratch 'fresh') }
        $fixtureArgs += '--tracker-fresh-gamelink'
    }
    & $exe @fixtureArgs
    if ($LASTEXITCODE -ne 0) { throw "Steam session observer selftest failed: $LASTEXITCODE" }
    if ($TemporaryGameLinkJoin) {
        & $exe (Join-Path $scratch 'original') --native-read-observation
        if ($LASTEXITCODE -ne 0) { throw "Original observation selftest failed: $LASTEXITCODE" }
    }
}
