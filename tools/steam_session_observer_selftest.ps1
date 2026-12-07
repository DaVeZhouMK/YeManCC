param([string]$OutputDirectory='G:\YeManCC-Work\_scratch\steam-session-20261006\observer-selftest',[switch]$NativeReadObservation,[switch]$TrackerFreshGameLink,[switch]$TemporaryGameLinkJoin)
$ErrorActionPreference='Stop'
if($NativeReadObservation -and $TrackerFreshGameLink){throw 'Select only one observer mode'}
if($TemporaryGameLinkJoin -and ($NativeReadObservation -or $TrackerFreshGameLink -or $PSBoundParameters.ContainsKey('OutputDirectory'))){
    throw 'TemporaryGameLinkJoin uses both focused modes and owns its output directory'
}
$root=Split-Path $PSScriptRoot
$OutputDirectory=[IO.Path]::GetFullPath($OutputDirectory)
$temporary=$null
if($TemporaryGameLinkJoin){
    $temporary=[IO.Directory]::CreateTempSubdirectory('ymcc-join-')
    $OutputDirectory=$temporary.FullName
}else{
    New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
}
$main=[IO.File]::ReadAllText((Join-Path $root 'native/main.cpp'))
$link=[IO.File]::ReadAllText((Join-Path $root 'native/steam_game_link_runtime.h'))
$recovery=[IO.File]::ReadAllText((Join-Path $root 'native/sleep_steam_recovery.h'))
function Get-Body($source,$signature){
    $pattern='(?m)^'+[regex]::Escape($signature)+'\([^;{}]+\)\s*\{[\s\S]*?^\}'
    $found=[regex]::Matches($source,$pattern)
    if($found.Count -ne 1){throw "Expected one original definition: $signature"}
    $found[0].Value
}
$group=Get-Body $main 'static std::optional<ymcc::steamgamefacts::SteamProcessGroupObservation> nativeSteamOriginalProcessGroup'
$original=Get-Body $link 'static TrackerRead trackingOriginal'
$primaryRows=Get-Body $recovery 'static json nativePrimaryJoinRows'
$primaryLegacy=Get-Body $recovery 'static json nativePrimaryJoin'
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'steam-observer-primary-join.inc'),"template<class TrackerRows>`n$primaryRows`n$primaryLegacy`n")
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'steam-observer-original.inc'),"$group`nnamespace SteamGameLink {`n$original`n}`n")
$selection=if($NativeReadObservation){' --native-read-observation'}elseif($TrackerFreshGameLink -or $TemporaryGameLinkJoin){' --tracker-fresh-gamelink'}else{''}
$fixtureRoot=if($temporary){Join-Path $OutputDirectory 'fresh'}else{$OutputDirectory}
if($temporary){Write-Host "Temporary observer output: $OutputDirectory"}
$bat=Join-Path $OutputDirectory 'compile.bat'
@"
@echo off
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /I"$OutputDirectory" /I"$root\native" /I"$root\deps\json" "$root\tools\steam_session_observer_selftest.cpp" /Fo"$OutputDirectory\observer-selftest.obj" /Fe"$OutputDirectory\observer-selftest.exe" /link advapi32.lib user32.lib shell32.lib
if errorlevel 1 exit /b 1
"$OutputDirectory\observer-selftest.exe" "$fixtureRoot"$selection
"@ | Set-Content -LiteralPath $bat -Encoding ascii
& $bat
if($LASTEXITCODE -ne 0){throw "Steam session observer selftest failed: $LASTEXITCODE"}
if($temporary){
    & (Join-Path $OutputDirectory 'observer-selftest.exe') (Join-Path $OutputDirectory 'original') --native-read-observation
    if($LASTEXITCODE -ne 0){throw "Original observation selftest failed: $LASTEXITCODE"}

    # Only the private, successful run is disposable; refuse links before descent.
    $resolved=Get-Item -LiteralPath $OutputDirectory -Force
    $tempBase=[IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath([IO.Path]::GetTempPath()))
    if($resolved.FullName -ine $temporary.FullName -or $resolved.Parent.FullName -ine $tempBase -or !$resolved.PSIsContainer){
        throw "Unexpected private output path: $OutputDirectory"
    }
    $pending=[Collections.Generic.Queue[IO.FileSystemInfo]]::new()
    $pending.Enqueue($resolved)
    while($pending.Count){
        $item=$pending.Dequeue()
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Refusing to clean reparse point: $($item.FullName)"}
        if($item.PSIsContainer){foreach($child in (Get-ChildItem -LiteralPath $item.FullName -Force)){$pending.Enqueue($child)}}
    }
    Remove-Item -LiteralPath $resolved.FullName -Recurse -Force
    if(Test-Path -LiteralPath $OutputDirectory){throw "Private output cleanup incomplete: $OutputDirectory"}
    Write-Host 'Temporary observer output removed.'
}
