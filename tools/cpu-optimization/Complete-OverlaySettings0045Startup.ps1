#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$CampaignPath,[switch]$KeepRaw)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
function Read-Json([string]$p){Get-Content -LiteralPath (Assert-OverlayOrdinaryPath $p).FullName -Raw | ConvertFrom-Json}
function Hash([string]$p){(Get-FileHash -LiteralPath (Assert-OverlayOrdinaryPath $p).FullName).Hash}
$workspace=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..\..')).ProviderPath
$evidence=Join-Path $workspace 'Testing\YMCC\Evidence\YmccPeakIndex-20261201'
$root=(Assert-OverlayOrdinaryPath $CampaignPath -Directory).FullName
if((Split-Path -Parent $root) -ine $evidence -or (Split-Path -Leaf $root) -cnotmatch '^OverlayStartup-[0-9a-f]{12}$'){
    throw 'Expected a startup campaign under the peak evidence directory'
}
$campaign=Read-Json (Join-Path $root 'CAMPAIGN.json')
if(!$campaign.complete -or !$campaign.originalHashesRestored -or $campaign.sequence -cne 'AAABBA' -or
    $campaign.scope -cne 'five-second startup scheduling'){throw 'Startup campaign incomplete or original slot not restored'}
$resultPath=Join-Path $root 'STARTUP.json'
$cleanupPath=Join-Path $root 'ETL-CLEANUP.json'
if((Test-Path -LiteralPath $resultPath) -or (Test-Path -LiteralPath $cleanupPath)){throw 'Campaign already finalized'}
$profile='45370614D9AE8DC8A2FD3C4CB71D7EA1A78FE7329143E261F3494BE1E9F180A7'
$pkg=Join-Path $evidence 'TraceEventValidation-e0dfff3e9dc34960a02a40b3ba74197c\microsoft.diagnostics.tracing.traceevent.3.2.8.nupkg'
$ref=Join-Path $workspace 'Environment\Toolchains\dotnet-sdk\10.0.100\packs\Microsoft.NETCore.App.Ref\10.0.0\ref\net10.0'
$node=Join-Path $workspace 'Environment\Toolchains\nodejs\node-v22.14.0-win-x64\node.exe'
$seen=[Collections.Generic.HashSet[string]]::new()
$builds=@{}
$seals=@{}
$gameSession=$null
$launchMode=$null
$topology=[Collections.Generic.List[object]]::new()
$raw=[Collections.Generic.List[object]]::new()
$runs=@(for($i=0;$i -lt 6;$i++){
    $ordinal=$i+1
    $label=[string]$campaign.sequence[$i]
    $armDir=Join-Path $root ('{0:D2}-{1}' -f $ordinal,$label)
    $arm=Read-Json (Join-Path $armDir 'ARM.json')
    $expected=Read-Json (Join-Path $armDir 'EXPECTED.json')
    $request=Read-Json (Join-Path $armDir 'REQUEST.json')
    $scene=Read-Json (Join-Path $armDir 'SCENE.json')
    if($arm.status -cne 'CAPTURED' -or $arm.runId -cnotmatch '^StartupTrace-[0-9a-f]{12}$' -or !$seen.Add($arm.runId) -or
        $request.runId -cne $arm.runId -or $request.ordinal -ne $ordinal -or $expected.ordinal -ne $ordinal -or $expected.arm -cne $label -or
        $request.image -cne $expected.exeSha256 -or $request.identity -cne $expected.identitySha256 -or $expected.launchedElevated -ne $false -or
        $expected.gamePid -ne $campaign.gamePid -or $expected.gameBirth -cne $campaign.gameBirth -or
        $expected.nativeBuildId -cnotmatch '^[0-9a-f]{64}$' -or $request.identity -notmatch '^[0-9a-f]{64}$' -or
        $scene.runId -cne $arm.runId -or $scene.gamePid -ne $campaign.gamePid -or $scene.gameBirth -cne $campaign.gameBirth -or
        $scene.gameImage -ine 'D:\Game\CK3\binaries\ck3.exe' -or $scene.session -le 0 -or $scene.checks -lt 35 -or $scene.mismatches -ne 0){throw "Invalid arm or scene receipt: $ordinal"}
    if($null -eq $gameSession){$gameSession=$scene.session}
    if($scene.session -ne $gameSession){throw 'Game session changed between startup arms'}
    $sealedIdentity=$expected.nativeBuildId+':'+$request.identity
    if(!$seals.ContainsKey($label)){$seals[$label]=$sealedIdentity}
    if($seals[$label] -cne $sealedIdentity){throw 'Arm seal changed during the campaign'}
    $dir=(Assert-OverlayOrdinaryPath $arm.capture -Directory).FullName
    if($dir -cne (Join-Path $evidence $arm.runId)){throw 'Trace belongs to a different run'}
    $recordingPath=Join-Path $dir 'RESULT.json'
    $launchPath=Join-Path $dir 'LAUNCH.json'
    $anchorsPath=Join-Path $dir 'ANCHORS.json'
    $recording=Read-Json $recordingPath
    $launch=Read-Json $launchPath
    $anchors=Read-Json $anchorsPath
    $thisLaunchMode=if($launch.launchMode){$launch.launchMode}else{'ordinary'}
    $sceneLaunchMode=if($scene.launchMode){$scene.launchMode}else{'ordinary'}
    if($thisLaunchMode -cnotin 'ordinary','tray' -or $thisLaunchMode -cne $sceneLaunchMode){throw 'Launch mode does not match scene'}
    if($null -eq $launchMode){$launchMode=$thisLaunchMode}
    if($thisLaunchMode -cne $launchMode){throw 'Startup launch mode changed across arms'}
    if($recording.runId -cne $arm.runId -or $recording.image.Hash -cne $request.image -or $recording.profile.Hash -cne $profile -or
        $recording.factoryTimeline -ne $false -or $recording.tempCleaned -ne $true -or (Hash $launchPath) -cne $scene.launchSha256 -or
        $launch.runId -cne $arm.runId -or $launch.imageSha -cne $request.image -or $launch.pid -ne $arm.pid -or $launch.birth -cne $arm.birth -or
        $anchors.pid -ne $arm.pid -or $anchors.lo -ne $launch.rootStartMin -or $anchors.hi -ne $launch.hi -or
        $scene.beforeQpc -le 0 -or $scene.beforeQpc -gt $launch.rootStartMin -or $launch.rootStartMin-$scene.beforeQpc -gt 2*$launch.frequency){
        throw "Launch or recorder identities differ: $ordinal"
    }
    $etl=Assert-OverlayOrdinaryPath (Join-Path $dir 'RUNTIME.etl')
    if($recording.etl.Hash -cne (Hash $etl.FullName) -or $recording.etl.Hash -cne $anchors.etlSha){throw 'ETL or anchors drifted'}
    $replayPath=Join-Path $dir 'OVERLAY-REPLAY.json'
    if(!(Test-Path -LiteralPath $replayPath)){
        $payload=& (Join-Path $PSHOME 'pwsh.exe') -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'Read-StartupSchedule.ps1') `
            -Etl $etl.FullName -Anchors $anchorsPath -ReplaySourceRoot $evidence -FrameworkReferenceDirectory $ref `
            -TraceEventPackage $pkg -ReplayScratchDirectory (Join-Path $workspace 'Scratch') -WebViewPeakRoles
        if($LASTEXITCODE){throw "Schedule replay rejected $($arm.runId)"}
        $null=$payload | ConvertFrom-Json
        $payload | Out-File -LiteralPath $replayPath -NoClobber -Encoding utf8
    }
    $replay=Read-Json $replayPath
    if($replay.etlSha -ine $recording.etl.Hash -or $replay.inputSha -ine (Hash $anchorsPath) -or $replay.EventsLost -ne 0 -or
        $replay.lo -ne $anchors.lo -or $replay.hi -ne $anchors.hi){throw "Replay does not bind arm $ordinal"}
    $direct=@($replay.processes | Where-Object {$_.Parent -eq $launch.pid -and $_.Name -ieq 'msedgewebview2.exe' -and $_.start -ge $replay.lo -and $_.start -lt $replay.hi})
    $tree=$replay.scopes | Where-Object label -eq 'dynamic-tree'
    $topology.Add([pscustomobject]@{ordinal=$ordinal;arm=$label;runId=$arm.runId;processes=$replay.processes.Count;
        directWebViewBirthsMs=@($direct | ForEach-Object {($_.start-$replay.lo)*1000.0/$replay.freq});
        webViewAtPeak=@($tree.windows | ForEach-Object {
            $webTicks=($_.parts | Where-Object Name -ieq 'msedgewebview2.exe' | Measure-Object ticks -Sum).Sum
            [pscustomobject]@{widthMs=$_.widthMs;cpuMs=$webTicks*1000.0/$replay.freq}
        })})
    $raw.Add([pscustomobject]@{path=$etl.FullName;sha256=$recording.etl.Hash;bytes=$etl.Length;deleted=$false})
    if(!$builds.ContainsKey($label)){$builds[$label]=$request.image}
    if($builds[$label] -cne $request.image){throw 'Arm executable changed during the campaign'}
    @{arm=$label;buildSha256=$request.image;capture=$recordingPath;captureSha256=(Hash $recordingPath);
        replay=$replayPath;replaySha256=(Hash $replayPath)}
})
$manifest=@{scene="CK3 foreground startup ($launchMode), fixed same process instance";profileSha256=$profile;baselineBuildSha256=$builds.A;requireCapturedBuildSha256=$true;
    candidateBuildSha256=$builds.B;pairs=@(@($runs[0],$runs[1]),@($runs[2],$runs[3]),@($runs[4],$runs[5]))}
$result=($manifest | ConvertTo-Json -Depth 8 -Compress) | & $node (Join-Path $PSScriptRoot 'Compare-StartupPeakPairs.mjs') '-'
if($LASTEXITCODE){throw 'Paired startup comparison rejected the campaign'}
@{comparison=($result | ConvertFrom-Json);topology=$topology.ToArray()} | ConvertTo-Json -Depth 16 |
    Out-File -LiteralPath $resultPath -NoClobber -Encoding utf8
try {
    if(!$KeepRaw){
        foreach($entry in $raw){
            if((Hash $entry.path) -cne $entry.sha256){throw 'ETL changed after comparison'}
            [IO.File]::Delete($entry.path)
            $entry.deleted=!(Test-Path -LiteralPath $entry.path)
            if(!$entry.deleted){throw 'ETL still exists after cleanup'}
        }
    }
} finally {
    $raw.ToArray() | ConvertTo-Json -Depth 4 | Out-File -LiteralPath $cleanupPath -NoClobber -Encoding utf8
}
$resultPath
