param([string]$OutputDirectory, [string]$CompilerEnvironment='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat', [switch]$ReceiptStormOnly, [switch]$ReadObservationOnly, [switch]$PrepareOnly, [string]$CaseFilter="read-observation")
$ErrorActionPreference='Stop'
$batch = $CaseFilter -eq 'all-directed'
if ($batch) {
 if (!$ReadObservationOnly -or $PrepareOnly) {throw 'all-directed requires ReadObservationOnly execution'}
 $CaseFilter='read-observation'
}
if($CaseFilter -notin @('read-observation','read-probe-owner-control','reconcile-identity','reconcile-after-get','reconcile-target-after-get','apply-identity','apply-post-set-control','apply-offline-guards','apply-target-control','apply-final-value-control','enqueue-identity','enqueue-stale-control','power-boundaries')){throw 'Unknown or empty native mouse case filter'}
if($CaseFilter -ne 'read-observation' -and -not $ReadObservationOnly){throw 'Reconcile selection requires original ReadObservationOnly scope'}
$root=Split-Path $PSScriptRoot
if ($batch) {
 $batchFiles=@($PSCommandPath,"$root/native/main.cpp","$root/native/steam_session_observer.h",
     "$root/deps/json/json.hpp","$root/native/steamdeck_mouse_vdf.h",
     "$PSScriptRoot/fixtures/steamdeck-mouse/receipt_harness.cpp",
     "$PSScriptRoot/fixtures/steamdeck-mouse/read_observation_ports.inc")
 $batchFiles+=(Get-ChildItem -LiteralPath "$PSScriptRoot/fixtures/steamdeck-mouse" -File -Filter '*_cases.inc').FullName
 $frozenBatch=Get-FileHash -LiteralPath $batchFiles
}
$main=[IO.File]::ReadAllText((Join-Path $root 'native\main.cpp'))
$identitySource=[IO.File]::ReadAllText((Join-Path $root 'native\steam_session_observer.h'))
$identityStart=$identitySource.IndexOf('struct Session {');$identityEnd=$identitySource.IndexOf('using IdentityPublished',$identityStart)
if($identityStart -lt 0 -or $identityEnd -lt $identityStart){throw 'Original public Steam identity types missing'}
$identityTypes='namespace ymcc::steamsession {'+"`n"+$identitySource.Substring($identityStart,$identityEnd-$identityStart)+"`n}"
# Extract the predicate and its comparator, not adjacent process-handle methods.
$identityCurrent=@(foreach($method in @('matchesEpoch','sameIdentityEpoch')){
    $definitions=[regex]::Matches($identitySource,"(?ms)^    (?:static )?bool $method\([^\r\n]+\{.*?^    \}")
    if($definitions.Count -ne 1){throw "Expected one original identity method: $method"}
    $definitions[0].Value
}) -join "`n"
$start=$main.IndexOf('// SteamDeck desktop right-stick sensitivity.')
$end=$main.IndexOf('// End of SteamDeck mouse runtime.',$start)
if($end -lt 0){$end=$main.IndexOf('#include "steam_settings_runtime.h"',$start)}
if($start -lt 0 -or $end -lt $start){throw 'Production SteamDeck mouse runtime block not found'}
$storm=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\receipt_storm.inc'))
if($ReceiptStormOnly -and $ReadObservationOnly){throw 'Select only one native mouse scope'}
if($PrepareOnly -and -not $ReadObservationOnly){throw 'PrepareOnly requires ReadObservationOnly'}
$sdmGate=[regex]::Match($main,'(?ms)^static bool sdmMouseTargetEnabled\(.*?^}').Value
if(!$sdmGate){throw 'Missing mouse target gate'}
$sdmGate='static bool fixturePhysicalSteam=false; static bool physicalDeckSteamMouse(){return fixturePhysicalSteam;}'+[Environment]::NewLine+$sdmGate+[Environment]::NewLine
if($ReadObservationOnly){
 $presenceStart=$main.IndexOf('static bool sofSteamRunning() {')
 $presenceEnd=$main.IndexOf('// localconfig.vdf',$presenceStart)
 if($presenceStart -lt 0 -or $presenceEnd -lt $presenceStart){throw 'Production Steam presence block not found'}
 $ports=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\read_observation_ports.inc')).Replace('//__PRODUCTION_PRESENCE__',$main.Substring($presenceStart,$presenceEnd-$presenceStart))
 $cases=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\read_observation_cases.inc'))
 if($CaseFilter -eq 'read-probe-owner-control'){$cases='#define YMCC_SDM_READ_PROBE_OWNER_CONTROL 1'+"`n"+$cases}
 if($CaseFilter -in @('reconcile-identity','reconcile-after-get','reconcile-target-after-get')){$cases=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\reconcile_identity_cases.inc'));if($CaseFilter -eq 'reconcile-after-get'){$cases='#define YMCC_SDM_RECONCILE_AFTER_GET_ONLY 1'+"`n"+$cases};if($CaseFilter -eq 'reconcile-target-after-get'){$cases='#define YMCC_SDM_RECONCILE_TARGET_ONLY 1'+"`n"+$cases}}
 if($CaseFilter -in @('apply-identity','apply-post-set-control','apply-target-control','apply-final-value-control','enqueue-identity','enqueue-stale-control')){$cases=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\apply_identity_cases.inc'));if($CaseFilter -eq 'apply-post-set-control'){$cases='#define YMCC_SDM_APPLY_POST_SET_ONLY 1'+"`n"+$cases};if($CaseFilter -eq 'apply-target-control'){$cases='#define YMCC_SDM_APPLY_TARGET_ONLY 1'+"`n"+$cases};if($CaseFilter -eq 'apply-final-value-control'){$cases='#define YMCC_SDM_APPLY_FINAL_VALUE_ONLY 1'+"`n"+$cases}}
 if($CaseFilter -eq 'apply-offline-guards'){$cases=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\apply_offline_cases.inc'))}
 if($CaseFilter -eq 'power-boundaries'){$cases=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\power_boundaries_cases.inc'))}
 if($CaseFilter -in @('enqueue-identity','enqueue-stale-control')){$cases=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\enqueue_identity_cases.inc'));if($CaseFilter -eq 'enqueue-stale-control'){$cases='#define YMCC_SDM_ENQUEUE_STALE_ONLY 1'+"`n"+$cases}}
 $fixture='#define YMCC_SDM_READ_OBSERVATION_ONLY 1'+"`n"+[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\receipt_harness.cpp')).Replace('//__PRODUCTION_RUNTIME__',$sdmGate+$main.Substring($start,$end-$start)).Replace('//__READ_OBSERVATION_PORTS__',$ports).Replace('//__READ_OBSERVATION_CASES__',$cases)
 if ($batch) {
  $groups=[ordered]@{'read-observation'='read_observation';'reconcile-identity'='reconcile_identity';'apply-identity'='apply_identity';'apply-offline-guards'='apply_offline';'enqueue-identity'='enqueue_identity';'power-boundaries'='power_boundaries'}
  $branches=foreach ($group in $groups.Keys) {
   $body=[IO.File]::ReadAllText((Join-Path $PSScriptRoot "fixtures/steamdeck-mouse/$($groups[$group])_cases.inc"))
   'if(argc==2 && std::string(argv[1])=="'+$group+'"){'+[Environment]::NewLine+$body+[Environment]::NewLine+'} else '
  }
  if (!$fixture.Contains('int main(){try{') -or !$fixture.Contains($cases)) {throw 'Missing mouse case selector'}
  $fixture=$fixture.Replace('int main(){try{','int main(int argc,char** argv){try{').Replace($cases,($branches -join '')+'throw std::runtime_error("invalid group");')
 }
}elseif($ReceiptStormOnly){
 $fixture=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\steamdeck-mouse\receipt_harness.cpp')).Replace('//__PRODUCTION_RUNTIME__',$sdmGate+$main.Substring($start,$end-$start)).Replace('//__RECEIPT_STORM__',$storm)
}else{
$fixture=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'steamdeck_mouse_native_fixture.cpp')).Replace('//__PRODUCTION_RUNTIME__',$main.Substring($start,$end-$start).Replace('static json steamDeckMouseSet(', 'static json fixtureMouseEnqueue('))
$overlayStart=$main.IndexOf('static std::atomic<bool> g_sofQueued{false};')
$overlayEnd=$main.IndexOf('static bool mouseModeSteamDeckBlocked();',$overlayStart)
if($overlayStart -lt 0 -or $overlayEnd -lt $overlayStart){throw 'Production Steam overlay runtime block not found'}
$fixture=$fixture.Replace('//__PRODUCTION_OVERLAY_RUNTIME__',$main.Substring($overlayStart,$overlayEnd-$overlayStart).Replace('static void steamOverlayFixKick(', 'static void fixtureOverlayEnqueue('))
$liveStart=$main.IndexOf('static json steamLiveRequest(DWORD account, json request, ')
if($liveStart -lt 0){throw 'Missing current Steam request definition'}
$liveEnd=$main.IndexOf('static bool steamLightGamepadUiProbeCanIdle(',$liveStart)
if($liveStart -lt 0 -or $liveEnd -lt $liveStart){throw 'Production Steam live preflight block not found'}
$fixture=$fixture.Replace('//__PRODUCTION_LIVE_PREFLIGHT__',$main.Substring($liveStart,$liveEnd-$liveStart))
$transport=[IO.File]::ReadAllText((Join-Path $root 'native\steam_live_cdp.h'))
$policyStart=$transport.IndexOf('inline bool canDefer(')
$policyEnd=$transport.LastIndexOf('}')
if($policyStart -lt 0 -or $policyEnd -lt $policyStart){throw 'Production Steam live deferral policy not found'}
$fixture=$fixture.Replace('//__PRODUCTION_DEFER_POLICY__',$transport.Substring($policyStart,$policyEnd-$policyStart))
$observerStart=$main.IndexOf('static void steamSettingsObserverStart() {')
$callback=$main.IndexOf('g_steamObserverConsumers.attach([](bool sessionChanged)',$observerStart)
$queueAt=$main.IndexOf('if (sessionChanged || g_sdmEventPending.load()',$callback)
$queueEnd=$main.IndexOf('if (sessionChanged) {',$queueAt)
$retryAt=$main.IndexOf('[] { return g_sdmEventPending.load() || g_steamClientPending.load(); }',$queueEnd)
if($retryAt -lt 0 -or $retryAt-$callback -gt 3000){throw 'Missing current Steam observer retry callback'}
$queueBody=$main.Substring($queueAt,$queueEnd-$queueAt)
$retryBody=$main.Substring($retryAt,$main.IndexOf('},',$retryAt)-$retryAt+1)
$fixture=$fixture.Replace('//__PRODUCTION_OBSERVER__',"static void steamSettingsObserverStart(){if(g_aiFanMockSession.isolated)return;g_steamSettingsObserver.start([](bool sessionChanged){$queueBody},$retryBody);}")
$localConfig=[regex]::Matches($main,'(?ms)^static bool steamSettingsObservedLocalConfig\([^\r\n]+\{.*?^\}')
if($localConfig.Count -ne 1){throw 'Expected one observed local config definition'}
$fixture=$fixture.Replace('//__TARGET_GATE__',$sdmGate+$localConfig[0].Value)

 $fixture=$fixture.Replace('//__RECEIPT_STORM__',$storm)
}

$fixture=$fixture.Replace('//__PUBLIC_IDENTITY_TYPES__',$identityTypes).Replace('//__PUBLIC_IDENTITY_CURRENT__',$identityCurrent)
if($fixture.Contains('//__PUBLIC_IDENTITY_')){throw 'Public identity fixture source was not paired'}
$temporary = [string]::IsNullOrWhiteSpace($OutputDirectory)
if ($temporary) {
    if ($PrepareOnly) { throw 'PrepareOnly requires a fresh output directory in Sim\Runs' }
    $OutputDirectory = Join-Path 'G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Runs' ('SteamDeckMouse-' + [guid]::NewGuid().ToString('N'))
}
$OutputDirectory = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($OutputDirectory))
. "$PSScriptRoot/steamdeck_pad_fixture_storage.ps1"
Invoke-SteamDeckFixtureEvidence $OutputDirectory {
function Assert-MouseOutputDirectory {
    for ($directory = Get-Item -LiteralPath $OutputDirectory; $null -ne $directory; $directory = $directory.Parent) {
        if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Redirected fixture directory: $($directory.FullName)"
        }
    }
}
Assert-MouseOutputDirectory
try {
$source = Join-Path $OutputDirectory 'native-selftest.cpp'
foreach ($name in 'native-selftest.cpp', 'compile.bat', 'native-selftest.obj', 'native-selftest.exe') {
    if (Test-Path -LiteralPath (Join-Path $OutputDirectory $name)) { throw "Native mouse fixture output already exists: $name" }
}
$sourceStream = [IO.File]::Open($source, [IO.FileMode]::CreateNew)
try {
    $bytes = [Text.Encoding]::UTF8.GetBytes($fixture)
    $sourceStream.Write($bytes, 0, $bytes.Length)
} finally { $sourceStream.Dispose() }
if ($PrepareOnly) { Write-Output $source; return }
$bat=Join-Path $OutputDirectory 'compile.bat'
$execute='"'+$OutputDirectory+'\native-selftest.exe" "'+$root+'\tools\fixtures\steamdeck-mouse\configset_controller_neptune.vdf" "'+$root+'\tools\fixtures\steamdeck-mouse\controller_neptune-100.vdf" "'+$root+'\tools\fixtures\steamdeck-mouse\controller_neptune-137.vdf"'
if ($batch) {
 $execute=($groups.Keys | ForEach-Object { "echo GROUP $_`r`n`"$OutputDirectory\native-selftest.exe`" $_`r`nif errorlevel 1 exit /b 1" }) -join "`r`n"
}
$sdk=Join-Path (Get-FixtureNativeToolchain).selected 'sdk'
$inc=Join-Path $sdk 'Include\10.0.26100.0'
$lib=Join-Path $sdk 'Lib\10.0.26100.0'
@"
@echo off
setlocal
set "TEMP=$OutputDirectory"
set "TMP=$OutputDirectory"
set "TMPDIR=$OutputDirectory"
call "$CompilerEnvironment" >nul
if errorlevel 1 exit /b 1
set "INCLUDE=$inc\ucrt;$inc\shared;$inc\um;$inc\winrt;$inc\cppwinrt;%INCLUDE%"
set "LIB=$lib\ucrt\x64;$lib\um\x64;%LIB%"
set "CL="
set "_CL_="
set "LINK="
set "_LINK_="
cl /nologo /std:c++20 /utf-8 /EHsc /MT /I"$root\deps\json" /I"$root\native" "$source" /Fo"$OutputDirectory\native-selftest.obj" /Fe"$OutputDirectory\native-selftest.exe"
if errorlevel 1 exit /b 1
$execute
"@ | Set-Content -LiteralPath $bat -Encoding ascii
& $bat
if($LASTEXITCODE -ne 0){throw "SteamDeck native selftest failed: $LASTEXITCODE"}
if ($batch) {
 foreach($entry in $frozenBatch){
  if((Get-FileHash -LiteralPath $entry.Path).Hash -ne $entry.Hash){throw "Batch source changed: $($entry.Path)"}
 }
 Write-Output "STEAMDECK_MOUSE_BATCH_OK groups=$($groups.Count) inputs=$($frozenBatch.Count)"
}

} finally {
Assert-MouseOutputDirectory
$reclaimedBytes = 0L
$ownedNames = if ($temporary) { 'native-selftest.obj', 'native-selftest.exe', 'native-selftest.cpp', 'compile.bat' }
              elseif (!$PrepareOnly -and $LASTEXITCODE -eq 0) { 'native-selftest.obj', 'native-selftest.exe' }
foreach ($name in $ownedNames) {
    $path = Join-Path $OutputDirectory $name
    if (!(Test-Path -LiteralPath $path)) { continue }
    $file = Get-Item -LiteralPath $path
    if ($file.PSIsContainer -or $file.DirectoryName -ne $OutputDirectory -or
        ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unexpected native mouse fixture output: $path"
    }
    $reclaimedBytes += $file.Length
    Remove-Item -LiteralPath $path
}
if (!$PrepareOnly) { Write-Output "STEAMDECK_MOUSE_RECLAIMED_BYTES $reclaimedBytes" }
}
if (!$temporary) { Write-Output "STEAMDECK_MOUSE_OUTPUT $OutputDirectory" }
}
