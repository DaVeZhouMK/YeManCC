#requires -Version 7.5
param([Parameter(Mandatory)][string]$OutputRoot)
$ErrorActionPreference='Stop'
if(Test-Path -LiteralPath $OutputRoot){throw 'Use a fresh output root.'}
$null=New-Item -ItemType Directory -Path $OutputRoot
$checks=0
function Check([bool]$Passed,[string]$Case) {
    if(!$Passed){throw "FAIL: $Case"}
    $script:checks++
}
function Write-Zip([string]$Name,[hashtable]$Members) {
    $path=Join-Path $OutputRoot $Name
    $zip=[IO.Compression.ZipFile]::Open($path,[IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach($member in $Members.Keys){
            $writer=[IO.StreamWriter]::new($zip.CreateEntry($member).Open())
            try {$writer.Write($Members[$member])} finally {$writer.Dispose()}
        }
    } finally {$zip.Dispose()}
    $path
}
function To-Jsonl($Rows) { @($Rows | ForEach-Object { $_ | ConvertTo-Json -Depth 8 -Compress }) -join "`n" }
$build='a'*64
$image='fixture-image-not-executable'
$hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($image))).ToLowerInvariant()
$identity=@{schema='ymcc.native-build-identity.v1';nativeBuildId=$build;nativeSha256=$hash;nativeBytes=$image.Length} | ConvertTo-Json -Compress
$package=Write-Zip 'package.zip' @{'YeManCC\YeManCC.exe'=$image;'YeManCC\native-build-identity.json'=$identity}
$birth='134409656485319927'
$op=@{schema=1;writerPid=800;writerProcessCreation100ns=$birth;startedTickMs='5000';id='fixture'} | ConvertTo-Json -Compress
$manifest="nativeSha256=$hash`nexportOperation=$op"
function Mouse-Context([int]$Seq,[int]$Second,[int]$InputState,[int]$Power=7,[string]$Birth=$birth) {
    @{event='mouse-mode-context';pid=800;writerProcessCreation100ns=$Birth;sequence=$Seq;powerGeneration=$Power;powerLifecycle='ready';
        time=('2026-12-06T01:04:{0:00}.000' -f $Second);backend='ymcc';mode='auto';policyReason='desktop_foreground';requestedOn=$true;
        desktopIsolationTrialSupported=$true;desktopIsolationRequestInput=$InputState;desktopInputPending=($InputState -eq 0);on=($InputState -eq 2);stateKnown=($InputState -eq 2)}
}
function Cost-Window([int]$Begin,[int]$End,[int]$Cpu,[string]$Birth=$birth) {
    @{event='input-idle-window';writerPid=800;writerProcessCreation100ns=$Birth;nativeProcessCost=@{
        schemaVersion=1;cpuCounterSource='GetProcessTimes';cpuCounterUnit='100ns';cpuRateAvailable=$true;cpuStatus='observed';pid=800;
        processCreation100ns=$Birth;intervalBeginTick=$Begin;sampleTick=$End;intervalMs=($End-$Begin);kernelDelta100ns=0;userDelta100ns=$Cpu}}
}
function Lease-Phase([string]$Phase,[string]$At,[int]$Edge=41,[int]$Power=7) {
    @{event='native-foreground-isolation';pid=800;writerProcessCreation100ns=$birth;family='gpd';desktopMouse=$true;
        desktopMouseBackend='ymcc';edge=$Edge;producerPowerGeneration=$Power;powerGeneration=$Power;
        phase=$Phase;time="2026-12-06T01:04:$At";cycleAccepted=($Phase -ceq 'config-cycle-accepted');
        configurationReturned=($Phase -ceq 'config-returned')}
}
function Fse-Marker([string]$Stage,$Focus,$Power=7,[string]$Birth=$birth,$Probe=$null) {
    $marker=@{event='desktop-mouse-fse-recovery';stage=$Stage;focus=$Focus;powerGeneration=$Power;
        pid=800;writerProcessCreation100ns=$Birth;time='2026-12-06T01:04:03.000'}
    if($Stage -ceq 'exit-observed'){$marker.suspendSerial=0}
    if($null -ne $Probe){$marker.probe=$Probe}
    $marker
}
function S0-Fact([string]$At,[long]$Duration,[int]$Tick=2000,[int]$Power=7,[string]$Birth=$birth) {
    $entered=$Duration -gt 0
    @{event='s0-low-power-residency';writerPid=800;writerProcessCreation100ns=$Birth;
        factSchemaVersion=2;writerPowerGeneration=$Power;observedTickMs=$Tick;details=@{
            schemaVersion=1;source='Microsoft-Windows-Kernel-Power/507';generation=$Power;fileTime="2026-12-06 01:04:$At";
            windowsEntryOutcome=if($entered){'entered'}else{'not-entered'};
            raw=@{SleepEntered=if($entered){'true'}else{'false'};SleepDurationInUs=[string]$Duration};
            values=@{SleepEntered=$entered;SleepDurationInUs=$Duration}}}
}
function New-Log([string]$Name,[string]$Build,[switch]$Overlap,[switch]$NoSamples,[hashtable]$Route,$Lease=@(),
                 $MoreContexts=@(),$InputReads=@(),
                 [switch]$SampleLane,[switch]$MixedLanes,[switch]$CrossLaneOverlap,[switch]$CompactCounters,[switch]$MissingAcquisitionPower,$S0=@(),[switch]$BrokenS0,
                 $OlderFse=@(),$CurrentFse=@(),$OlderSummon=@(),$CurrentSummon=@()) {
    $cost=@((Cost-Window 1000 2000 100000),(Cost-Window 2000 3500 300000),(Cost-Window 3500 4000 100000 '123'),(Cost-Window 4500 5500 999999))
    if($Overlap){$cost+=Cost-Window 3499 4499 100000}
    if($NoSamples){$cost=@()}
    if($CompactCounters){
        $cost+=@(3000..3005 | ForEach-Object {Cost-Window $_ ($_+100) 10000})
        foreach($row in $cost){
            $row.scopeSchema=1;$row.processCostScopeSchema=1
            $counter=$row.nativeProcessCost
            $counter.Remove('cpuCounterSource');$counter.Remove('cpuCounterUnit')
            $counter.counterMetadataV1=1;$counter.cpuCounterAvailable=$true;$counter.memoryAvailable=$true
            $counter.processCreation100ns=[long]$counter.processCreation100ns
        }
        $cost[4].nativeProcessCost.counterMetadataV1=$true
        $cost[5].nativeProcessCost.cpuCounterUnit='100ns'
        $cost[6].nativeProcessCost.cpuError=0
        $cost[7].processCostScopeSchema=2
        $cost[8].nativeProcessCost.memoryAvailable='true'
        $cost[9].nativeProcessCost.processCreation100ns=$birth
    }
    $availability=@{runningNativeBuild=@{schemaVersion=1;markerKnown=$true;writerPid=800;writerProcessCreation100ns=$birth;
        compiledMarker="YMCC-NATIVE-BUILD:v1:$Build"}}
    if($Route){$availability.desktopMouseRouteEvidence=$Route}
    $older=@((Mouse-Context 1 1 0);(Mouse-Context 8 1 2 7 '123');$Lease | Select-Object -First 1)
    $current=@((Mouse-Context 2 2 2),(Mouse-Context 3 3 0),(Mouse-Context 4 4 2 8),
        (Mouse-Context 5 5 0 8),(Mouse-Context 7 7 2 8),(Mouse-Context 8 8 0 8))+@($Lease | Select-Object -Skip 1)+$MoreContexts
    $older+=$OlderFse
    $current+=$CurrentFse
    $older+=$OlderSummon
    $current+=$CurrentSummon
    if($MissingAcquisitionPower){$older[0].Remove('powerGeneration');$current[0].Remove('powerGeneration')}
    $members=@{
        'YeManCC-export-manifest.txt'=$manifest;'log-export-availability.json'=($availability | ConvertTo-Json -Depth 7 -Compress);
        'native-lifecycle.log.1'=(To-Jsonl $older);'native-lifecycle.log'=(To-Jsonl $current);
        'virtual-gamepad.log'=(To-Jsonl $cost)
    }
    if($S0.Count){
        $members['sleep-facts.log.previous']=To-Jsonl @($S0[0])
        $members['sleep-facts.log']=To-Jsonl @($S0 | Select-Object -Skip 1)
    }
    if($BrokenS0){$members['sleep-facts.log']='{"event":"s0-low-power-residency",broken'}
    if($InputReads.Count){$members['native-detail.log']=To-Jsonl $InputReads}
    if($SampleLane){
        $members.Remove('virtual-gamepad.log')
        $members['virtual-gamepad-samples.log.1']=To-Jsonl @($cost[0])
        $members['virtual-gamepad-samples.log']=To-Jsonl @($cost | Select-Object -Skip 1)
    }elseif($MixedLanes){
        $members['virtual-gamepad.log']=To-Jsonl @($cost | Select-Object -Skip 1)
        $members['virtual-gamepad-samples.log.1']=To-Jsonl @($cost[0])
    }elseif($CrossLaneOverlap){
        $members['virtual-gamepad-samples.log']=To-Jsonl @((Cost-Window 3499 4499 100000))
    }
    Write-Zip $Name $members
}
$reader=Join-Path $PSScriptRoot 'Read-Win5MousePerformance.ps1'
$good=New-Log 'good.zip' $build
$r=& $reader -LogZip $good -PackageZip $package | ConvertFrom-Json
foreach($laneCase in @('SampleLane','MixedLanes')){
    $laneSwitch=@{$laneCase=$true}
    $laneZip=New-Log "$laneCase.zip" $build @laneSwitch
    $laneResult=& $reader -LogZip $laneZip -PackageZip $package | ConvertFrom-Json
    Check ($laneResult.cpu.samples -eq 2 -and $laneResult.cpu.coveredMs -eq 2500 -and
        $laneResult.cpu.msPerSec -eq 16 -and $laneResult.cpu.excluded -eq $r.cpu.excluded) "CPU uses the same writer and windows in $laneCase"
}
$compact=& $reader -LogZip (New-Log 'compact-counters.zip' $build -SampleLane -CompactCounters) -PackageZip $package | ConvertFrom-Json
Check ($compact.cpu.samples -eq 2 -and $compact.cpu.coveredMs -eq 2500 -and $compact.cpu.msPerSec -eq 16 -and
    $compact.cpu.excluded -eq ($r.cpu.excluded+6)) 'validate compact counters; reject bad version, conflicting fields, and invalid types'
Check ($r.status -ceq 'MATCHED_BUILD_LOG' -and $r.nativeBuildId -ceq $build) 'package bytes, marker and writer matched'
Check (!$r.PSObject.Properties['summonRecovery']) 'summon recovery projection is opt-in'
$noSummon=(& $reader -LogZip $good -PackageZip $package -IncludeSummonRecovery | ConvertFrom-Json).summonRecovery
Check ($noSummon.status -ceq 'NO_MATCHED_MARKERS' -and !$noSummon.episodes.Count) 'old archives do not establish a summon recovery failure'
function Summon-Marker([string]$Stage,$Request,$Power=7,$Suspend=0,[bool]$Marked=$true) {
    $row=@{event='desktop-mouse-summon-recovery';stage=$Stage;requestStartedTick=$Request;
        powerGeneration=$Power;suspendSerial=$Suspend;pid=800;writerProcessCreation100ns=$birth;time='2026-12-06T01:04:03.000'}
    if($Stage -ceq 'config-handoff'){
        $row.reason='retired-hid-disable-veto';$row.isolationEdge=41
        $row.returnMarked=$Marked;$row.coldTimeoutAlreadyPublished=$false
    }
    $row
}
$foreignSummon=Summon-Marker 'same-pad-cold-retry-submitted' 301
$foreignSummon.writerProcessCreation100ns='123'
$oldHandoff=Summon-Marker 'config-handoff' 300
$oldHandoff.coldTimeoutAlreadyPublished=$true
$badBool=Summon-Marker 'config-handoff' 308
$badBool.returnMarked='true'
$badEdge=Summon-Marker 'config-handoff' 309
$badEdge.isolationEdge=0
$badReason=Summon-Marker 'config-handoff' 310
$badReason.reason='other-return'
$impossibleTimeout=Summon-Marker 'config-handoff' 311 -Marked $false
$impossibleTimeout.coldTimeoutAlreadyPublished=$true
$duplicate=Summon-Marker 'config-handoff' 303
$oldSummon=@($oldHandoff,(Summon-Marker 'config-handoff' 301),(Summon-Marker 'same-pad-cold-retry-submitted' 302),$duplicate,
    (Summon-Marker 'config-handoff' 304 -Marked $false),(Summon-Marker 'config-handoff' 305 7 2),
    (Summon-Marker 'config-handoff' 306 7 0),(Summon-Marker 'config-handoff' 307 -Marked $false))
$newSummon=@((Summon-Marker 'same-pad-cold-retry-submitted' 300),$foreignSummon,(Summon-Marker 'config-handoff' 302),$duplicate,
    (Summon-Marker 'same-pad-cold-retry-submitted' 303),(Summon-Marker 'same-pad-cold-retry-submitted' 305 7 3),
    (Summon-Marker 'same-pad-cold-retry-submitted' 306 8 0),(Summon-Marker 'same-pad-cold-retry-submitted' 307),
    $badBool,$badEdge,$badReason,$impossibleTimeout,(Summon-Marker 'same-pad-cold-retry-submitted' '312'),
    (Summon-Marker 'same-pad-cold-retry-submitted' 313 7 $true),(Summon-Marker 'future-stage' 314),
    (Summon-Marker 'same-pad-cold-retry-submitted' 7000))
$summonZip=New-Log 'summon-recovery.zip' $build -OlderSummon $oldSummon -CurrentSummon $newSummon
$summon=(& $reader -LogZip $summonZip -PackageZip $package -IncludeSummonRecovery | ConvertFrom-Json).summonRecovery
Check ($summon.status -ceq 'MARKERS_RETAINED' -and $summon.episodes.Count -eq 11 -and $summon.unqualifiedRows -eq 7 -and $summon.foreignWriterRows -eq 1) 'summon retains qualified marker groups only'
$paired=$summon.episodes | Where-Object requestStartedTick -eq 300
Check ($paired.status -ceq 'HANDOFF_AND_RETRY_SUBMISSION_RETAINED' -and $paired.rows[0].member -ceq 'native-lifecycle.log.1' -and
    $paired.rows[1].member -ceq 'native-lifecycle.log' -and $paired.rows[0].isolationEdge -eq 41 -and
    $paired.rows[0].returnMarked -eq $true -and $paired.rows[0].coldTimeoutAlreadyPublished -eq $true -and
    $paired.rows[0].line -gt 0 -and $paired.rows[1].line -gt 0) 'pair rotated same-writer markers on retired request and retain terminal evidence'
Check (($summon.episodes | Where-Object requestStartedTick -eq 301).status -ceq 'HANDOFF_MARKER_ONLY') 'foreign writer birth does not furnish a retry'
$backwards=$summon.episodes | Where-Object requestStartedTick -eq 302
Check ($backwards.status -ceq 'HANDOFF_AND_RETRY_SUBMISSION_RETAINED' -and $backwards.rows[0].stage -ceq 'same-pad-cold-retry-submitted') 'archive append order does not prevent the exact match'
Check (($summon.episodes | Where-Object requestStartedTick -eq 303).status -ceq 'AMBIGUOUS_DUPLICATE_MARKERS') 'duplicate handoff cannot prove a unique link'
Check (($summon.episodes | Where-Object requestStartedTick -eq 304).status -ceq 'UNMARKED_HANDOFF_ONLY') 'handoff without request flag is not a qualified mouse retry'
foreach($oldRequest in @(305,306)){
    $split=@($summon.episodes | Where-Object requestStartedTick -eq $oldRequest)
    Check ($split.Count -eq 2 -and 'HANDOFF_MARKER_ONLY' -cin $split.status -and 'RETRY_MARKER_ONLY' -cin $split.status) "separate explicit power/suspend boundaries for request $oldRequest"
}
Check (($summon.episodes | Where-Object requestStartedTick -eq 307).status -ceq 'RETRY_WITH_UNMARKED_HANDOFF') 'do not associate retry causally with an unmarked handoff'
Check (($summon.episodes | Where-Object requestStartedTick -eq 7000).requestStartedAfterExport -eq $true -and
    $paired.requestStartedAfterExport -eq $false) 'old request tick after export start is recognized without claiming earlier marker action timing'
Check (!$r.PSObject.Properties['fseRecovery']) 'FSE recovery projection is opt-in'
$none=& $reader -LogZip $good -PackageZip $package -IncludeFseRecovery | ConvertFrom-Json
Check ($none.fseRecovery.status -ceq 'NO_MATCHED_MARKERS' -and !$none.fseRecovery.episodes.Count) 'old or incomplete archive is not evidence that the observer missed an exit'
$oversize=Fse-Marker 'exit-observed' 21
$oversize.suspendSerial='0'
$wrongPid=Fse-Marker 'same-pad-cold-retry-submitted' 14
$wrongPid.pid='800'
$fseZip=New-Log 'fse-recovery.zip' $build -OlderFse @((Fse-Marker 'exit-observed' 10)) -CurrentFse @(
    (Fse-Marker 'same-pad-cold-retry-submitted' 10),(Fse-Marker 'same-pad-cold-retry-submitted' 10 8),
    (Fse-Marker 'exit-observed' 11 -Probe 'window-change'),(Fse-Marker 'same-pad-cold-retry-submitted' 11 7 '123'),
    (Fse-Marker 'same-pad-cold-retry-submitted' 12),(Fse-Marker 'exit-observed' 12 -Probe 'deferred'),
    (Fse-Marker 'exit-observed' 13),(Fse-Marker 'exit-observed' 13),(Fse-Marker 'same-pad-cold-retry-submitted' 13),
    (Fse-Marker 'exit-observed' 14 -Probe 1),$wrongPid,(Fse-Marker 'exit-observed' '20'),$oversize,(Fse-Marker 'future-stage' 22))
$fse=(& $reader -LogZip $fseZip -PackageZip $package -IncludeFseRecovery | ConvertFrom-Json).fseRecovery
Check ($fse.status -ceq 'MARKERS_RETAINED' -and $fse.episodes.Count -eq 6 -and $fse.unqualifiedRows -eq 4 -and $fse.foreignWriterRows -eq 1) 'qualify writer and numeric FSE fields; retain the two power generations separately'
$across=$fse.episodes | Where-Object {$_.focus -eq 10 -and $_.powerGeneration -eq 7}
Check ($across.status -ceq 'EXIT_AND_RETRY_RETAINED' -and $across.rows[0].member -ceq 'native-lifecycle.log.1' -and
    $across.rows[1].member -ceq 'native-lifecycle.log' -and $across.rows[0].line -gt 0) 'associate rotated markers only by the same power and exact exit focus'
$retryOnly=$fse.episodes | Where-Object powerGeneration -eq 8
Check ($retryOnly.status -ceq 'RETRY_MARKER_ONLY') 'retry marker survives rotation without inventing a matched exit in another power generation'
Check (($fse.episodes | Where-Object focus -eq 11).status -ceq 'EXIT_MARKER_ONLY') 'foreign birth does not pair with same numerical PID, focus and power'
$reverse=$fse.episodes | Where-Object focus -eq 12
Check ($reverse.status -ceq 'EXIT_AND_RETRY_RETAINED' -and $reverse.rows[0].stage -ceq 'same-pad-cold-retry-submitted') 'retained order may differ from cross-thread action order'
Check ($reverse.rows[1].probe -ceq 'deferred' -and ($fse.episodes | Where-Object focus -eq 11).rows[0].probe -ceq 'window-change') 'preserve supported optional exit observation sources'
Check (!$across.rows[0].PSObject.Properties['probe'] -and !($fse.episodes | Where-Object focus -eq 14).rows[0].PSObject.Properties['probe']) 'do not infer an observation source for old archives or malformed optional data'
Check (($fse.episodes | Where-Object focus -eq 13).status -ceq 'AMBIGUOUS_DUPLICATE_MARKERS') 'duplicates remain ambiguous rather than inventing a unique pair'
$active=@{event='external-controller-priority';pid=800;writerProcessCreation100ns=$birth;powerGeneration=7;
    state='active';reason='external-ready-builtin-hidden-virtual-removed';requestedPersona='disabled';builtinHidden=$true;enabled=$true}
$returning=$active.Clone()
$returning.state='returning'
$suppressed=$active.Clone()
$suppressed.state='lifecycle-request-suppressed'
$foreignReturn=$returning.Clone()
$foreignReturn.writerProcessCreation100ns='123'
$pending=@(foreach($n in 21..26){
    $row=Mouse-Context $n $n 0
    $row.desktopIsolationRequestInput=$null
    $row.reason='desktop_exclusive_input_pending'
    $row
})
$pending[0].desktopMouseNoRequestStageV1='external-priority-owner'
$pending[2].powerGeneration=8
$pending[4].desktopMouseNoRequestStageV1=@('external-priority-owner')
$priorityZip=New-Log 'fse-external-priority.zip' $build -OlderFse @($active) -CurrentFse @(
    (Fse-Marker 'exit-observed' 31),$active,(Fse-Marker 'exit-observed' 32),$pending[0],$foreignReturn,$suppressed,$pending[1],
    $pending[2],$pending[3],(Fse-Marker 'exit-observed' 33),$pending[4],$returning,$pending[5],(Fse-Marker 'exit-observed' 34))
$priorityEpisodes=(& $reader -LogZip $priorityZip -PackageZip $package -IncludeFseRecovery | ConvertFrom-Json).fseRecovery.episodes
Check (!($priorityEpisodes | Where-Object focus -eq 31).externalPriorityWindow) 'active state in rotated member does not authorize a new member window'
$activeWindow=($priorityEpisodes | Where-Object focus -eq 32).externalPriorityWindow
Check ($activeWindow.pendingWithoutRequestCount -eq 2 -and $activeWindow.explicitExternalOwnerCount -eq 1 -and
    $activeWindow.firstPending.line -lt $activeWindow.lastPending.line) 'count matched pending rows before power change and separate the explicit cause'
$returnWindow=($priorityEpisodes | Where-Object focus -eq 33).externalPriorityWindow
Check ($returnWindow.pendingWithoutRequestCount -eq 1 -and $returnWindow.explicitExternalOwnerCount -eq 0) 'returning state ends the window and a malformed cause stays unverified'
Check (!($priorityEpisodes | Where-Object focus -eq 34).externalPriorityWindow) 'latest retained returning state supersedes the earlier active observation'
Check ($r.acquisition.completed -eq 1 -and $r.acquisition.unpairedPending -eq 3 -and $r.acquisition.meanMs -eq 1000) 'rotated pair, foreign writer, power change, gap, open pending'
Check ($r.acquisition.episodes[0].powerGeneration -eq 7) 'expose the matched acquisition power generation'
Check (!$r.PSObject.Properties['mouseContext']) 'mouse context projection is opt-in'
$loss=Mouse-Context 9 9 1 8
$loss.requestedOn=$false;$loss.stateKnown=$true;$loss.policyReason='desktop_exclusive_input_lost';$loss.reason='backend_stopped'
$again=Mouse-Context 10 10 0 8
$claim=Mouse-Context 11 11 2 8
$claim.reason='backend_started';$claim.desktopIsolationRequestStartedTick=3100;$claim.desktopIsolationRequestPower=8
$paused=Mouse-Context 12 12 1 8
$paused.policyReason='ymcc_foreground_paused';$paused.requestedOn=$false
$other=Mouse-Context 13 13 2 7
$foreign=Mouse-Context 99 14 2 8 '123'
$transitionZip=New-Log 'mouse-context.zip' $build -MoreContexts @($loss,$again,$claim,$paused,$other,$foreign)
$projection=& $reader -LogZip $transitionZip -PackageZip $package -MouseContextPowerGeneration 8 | ConvertFrom-Json -DateKind String
$states=$projection.mouseContext.observations
Check ($projection.mouseContext.status -ceq 'OBSERVED' -and $projection.mouseContext.powerGeneration -eq 8 -and
       ($states.sequence -join ',') -ceq '4,5,7,8,9,10,11,12') 'project only same-writer same-power contexts, retaining sequence gaps and pause'
Check ($states[4].policyReason -ceq 'desktop_exclusive_input_lost' -and $states[4].on -eq $false -and
       $states[6].reason -ceq 'backend_started' -and $states[6].on -eq $true -and $states[6].member -ceq 'native-lifecycle.log' -and
       $states[6].line -gt $states[4].line -and $states[6].desktopIsolationRequestStartedTick -eq 3100 -and
       $null -eq $states[4].desktopIsolationRequestStartedTick) 'preserve loss then later claim without inferring a shared request'
$emptyProjection=& $reader -LogZip $transitionZip -PackageZip $package -MouseContextPowerGeneration 99 | ConvertFrom-Json
Check ($emptyProjection.mouseContext.status -ceq 'NO_MATCHED_CONTEXT' -and !$emptyProjection.mouseContext.observations.Count) 'absent context is not a failed or successful attempt'
foreach($case in 'string-pending','string-claim','false-like-on','string-supported'){
    $pending=Mouse-Context 9 9 0 9
    $claimed=Mouse-Context 10 10 2 9
    switch($case){
        'string-pending' {$pending.desktopIsolationRequestInput='0'}
        'string-claim' {$claimed.desktopIsolationRequestInput='2'}
        'false-like-on' {$pending.on=0}
        'string-supported' {$pending.desktopIsolationTrialSupported='true'}
    }
    $malformed=New-Log "acquisition-$case.zip" $build -MoreContexts @($pending,$claimed)
    $read=& $reader -LogZip $malformed -PackageZip $package | ConvertFrom-Json
    Check (@($read.acquisition.episodes | Where-Object powerGeneration -EQ 9).Count -eq 0) "$case cannot manufacture an acquisition"
}
$stageSequence=9
$stageRows=@(foreach($state in @($null,0,1,2,-1,-2,-3,'0',2.0,3,$false)){
    $stage=Mouse-Context ($stageSequence++) 9 0 9
    $stage.desktopIsolationRequestInput=$state
    $stage
})
$legacy=Mouse-Context 20 20 0 9
$legacy.Remove('desktopIsolationRequestInput')
$unsupported=$legacy.Clone();$unsupported.sequence=21;$unsupported.desktopIsolationTrialSupported=$false
$contradiction=$unsupported.Clone();$contradiction.sequence=22;$contradiction.desktopIsolationRequestInput=2
$nullWithStamp=$stageRows[0].Clone();$nullWithStamp.sequence=23;$nullWithStamp.desktopIsolationRequestStartedTick=4000
$unqualifiedStage=Mouse-Context 24 24 2 9 '123'
$stageLog=New-Log 'request-stages.zip' $build -MoreContexts ($stageRows+@($legacy,$unsupported,$contradiction,$nullWithStamp,$unqualifiedStage))
$stageReport=& $reader -LogZip $stageLog -PackageZip $package -MouseContextPowerGeneration 9 | ConvertFrom-Json -DateKind String
$stages=$stageReport.mouseContext.observations
Check (($stages.requestStage -join ',') -ceq ('NO_REQUEST,WAITING_FOR_FRESH_INPUT,FRESH_INPUT_NOT_CLAIMED,CLAIM_MARKER,RETIRED,'+
    'STOPPING_AFTER_LOSS,YIELDING,UNQUALIFIED,UNQUALIFIED,UNQUALIFIED,UNQUALIFIED,NOT_RECORDED,NOT_SUPPORTED,UNQUALIFIED,UNQUALIFIED')) 'project typed request markers without interpreting row labels as a fault'
Check ($stageReport.mouseContext.requestStageCounts.NO_REQUEST -eq 1 -and $stageReport.mouseContext.requestStageCounts.UNQUALIFIED -eq 6 -and
    $stageReport.mouseContext.requestStageCounts.CLAIM_MARKER -eq 1) 'count only matched-writer rows, never infer request success rate'
Check ($stages[0].PSObject.Properties['desktopIsolationRequestInput'] -and $null -eq $stages[0].desktopIsolationRequestInput -and
    !$stages[11].PSObject.Properties['desktopIsolationRequestInput'] -and $stages[7].desktopIsolationRequestInput -is [string] -and
    $stages[3].on -eq $false) 'keep null, absent and raw types distinct; claim marker is not observed ON'
function Stamped-Context([int]$Seq,[int]$InputState,[long]$Start) {
    $c=Mouse-Context $Seq $Seq $InputState 9
    $c.desktopIsolationRequestStartedTick=$Start
    $c.desktopIsolationRequestPower=9
    $c.desktopIsolationRefreshTick=if($InputState -eq 2){$Start+40}else{0}
    $c
}
foreach($case in 'replaced','same','pending-replaced','mixed','invalid-legacy-join','wrong-power','changed-producer','wrong-refresh','string-tick'){
    $pending=Stamped-Context 9 0 2200
    $claimed=Stamped-Context 10 2 2200
    $extra=@()
    switch($case){
        'replaced' {$claimed=Stamped-Context 10 2 3000}
        'pending-replaced' {$extra=@(Stamped-Context 10 0 3000);$claimed=Stamped-Context 11 2 3000}
        'mixed' {$pending=Mouse-Context 9 9 0 9}
        'invalid-legacy-join' {$pending.desktopIsolationRequestStartedTick=0;$claimed=Mouse-Context 10 10 2 9}
        'wrong-power' {$claimed.desktopIsolationRequestPower=8}
        'changed-producer' {$claimed.producerPowerGeneration=8}
        'wrong-refresh' {$claimed.desktopIsolationRefreshTick=2000}
        'string-tick' {$pending.desktopIsolationRequestStartedTick='2200'}
    }
    $claimed.desktopIsolationVisibilityStarted=$true
    $claimed.desktopIsolationReconnectFlags=0
    $zip=New-Log "acquisition-$case.zip" $build -MoreContexts (@($pending)+$extra+@($claimed))
    $read=& $reader -LogZip $zip -PackageZip $package -MouseContextPowerGeneration 9 | ConvertFrom-Json -DateKind String
    $matched=@($read.acquisition.episodes | Where-Object powerGeneration -EQ 9)
    $expected=if($case -ceq 'same'){2200}elseif($case -ceq 'pending-replaced'){3000}else{0}
    if($expected){
        Check ($matched.Count -eq 1 -and $matched[0].requestStartedTick -eq $expected -and $matched[0].ms -eq 1000) "$case uses only the matching request and first pending row"
    }else{Check ($matched.Count -eq 0) "$case must not count a successful acquisition"}
    $lastContext=$read.mouseContext.observations[-1]
    Check ($lastContext.desktopIsolationVisibilityStarted -is [bool] -and $lastContext.desktopIsolationVisibilityStarted -and
        $lastContext.PSObject.Properties['desktopIsolationReconnectFlags'] -and $lastContext.desktopIsolationReconnectFlags -eq 0) "$case preserves the recorded visibility and zero reconnect flags"
}
foreach($case in 'post-request','post-refresh','equal-refresh','older-refresh','legacy'){
    $startTick=if($case -ceq 'post-request'){5001}elseif($case -ceq 'post-refresh'){4961}elseif($case -ceq 'equal-refresh'){4960}else{4000}
    $pending=if($case -ceq 'legacy'){Mouse-Context 9 9 0 9}else{Stamped-Context 9 0 $startTick}
    $claim=if($case -ceq 'legacy'){Mouse-Context 10 10 2 9}else{Stamped-Context 10 2 $startTick}
    $zip=New-Log "export-boundary-$case.zip" $build -MoreContexts @($pending,$claim)
    $read=& $reader -LogZip $zip -PackageZip $package | ConvertFrom-Json
    $matched=@($read.acquisition.episodes | Where-Object powerGeneration -EQ 9)
    $after=$case -in 'post-request','post-refresh'
    Check ($matched.Count -eq 1 -and $read.acquisition.completed -eq 2 -and
        $read.acquisition.completedProvenAfterExportStart -eq [int]$after -and
        $matched[0].exportStartRelation -ceq $(if($after){'PROVEN_AFTER_EXPORT_START'}else{'UNKNOWN'})) "$case separates proven post-export claims from unknown timing without losing the archive episode"
    if($case -cne 'legacy'){
        Check ($matched[0].refreshProvedTick -eq $claim.desktopIsolationRefreshTick) "$case preserves the monotonic refresh lower bound"
    }else{
        Check (!$matched[0].PSObject.Properties['refreshProvedTick']) 'legacy claim has no fabricated monotonic lower bound'
    }
}
Check ($r.s0Residency.status -ceq 'NO_QUALIFIED_S0_507' -and !$r.s0Residency.observations.Count) 'absent S0 evidence does not classify the attempt'
$s0=@((S0-Fact '00.000' 650000),(S0-Fact '03.000' 0),(S0-Fact '00.000' 650000 2001),
    (S0-Fact '04.000' 780000 2200 7 '123'),(S0-Fact '05.000' 890000),
    (S0-Fact '06.000' 900000 5001),(S0-Fact '07.000' 910000),
    (S0-Fact '08.000' 920000),(S0-Fact '08.000' 0))
$s0[4].details.generation=8
$s0[6].details.raw.SleepEntered='false'
$s0Result=& $reader -LogZip (New-Log 's0-residency.zip' $build -S0 $s0) -PackageZip $package | ConvertFrom-Json -DateKind String
$s0Evidence=$s0Result.s0Residency
Check ($s0Evidence.status -ceq 'OBSERVED' -and $s0Evidence.observations.Count -eq 2 -and
    $s0Evidence.observations[0].outcome -ceq 'entered' -and $s0Evidence.observations[1].outcome -ceq 'not-entered' -and
    $s0Evidence.observations[0].powerGeneration -eq $s0Evidence.observations[1].powerGeneration) 'split distinct original S0 exits within one power generation'
Check ($s0Evidence.foreignWriterRows -eq 1 -and $s0Evidence.rejectedRows -eq 5 -and $s0Evidence.duplicateRows -eq 1 -and
    $s0Evidence.observations[0].originalEventLocalTime -ceq '2026-12-06 01:04:00.000' -and
    $s0Evidence.observations[0].observedTickMs -eq 2000 -and $s0Evidence.observations[0].sleepDurationUs -eq 650000) 'qualify writer, raw fields, dedupe across rotation, conflicts and cutoff'
$s0Unreadable=& $reader -LogZip (New-Log 'unreadable-s0.zip' $build -BrokenS0) -PackageZip $package | ConvertFrom-Json
Check ($s0Unreadable.s0Residency.status -ceq 'UNREADABLE_S0_507' -and $s0Unreadable.acquisition.completed -eq 1) 'unreadable optional S0 log does not erase other evidence'
$noPower=& $reader -LogZip (New-Log 'missing-acquisition-power.zip' $build -MissingAcquisitionPower) -PackageZip $package | ConvertFrom-Json
Check ($noPower.acquisition.completed -eq 0) 'no fabricated acquisition when both generation fields are missing'
Check ($r.firstMouseOutput -ceq 'NOT_IN_ARCHIVE') 'enable receipt is not first cursor output'
Check ($r.isolationLifecycle.status -ceq 'NO_MATCHED_PHASES') 'no lease evidence is not a zero duration'
Check ($r.cpu.samples -eq 2 -and $r.cpu.coveredMs -eq 2500 -and $r.cpu.msPerSec -eq 16) 'wall-weighted CPU ignores foreign process and post-export interval'
$r=& $reader -LogZip $good -PackageZip $package -CpuStartTick 1500 -CpuEndTick 4000 | ConvertFrom-Json
Check ($r.cpu.samples -eq 1 -and $r.cpu.coveredMs -eq 1500 -and $r.cpu.msPerSec -eq 20) 'operator window uses only complete intervals'
$r=& $reader -LogZip (New-Log 'no-samples.zip' $build -NoSamples) -PackageZip $package | ConvertFrom-Json
Check ($r.cpu.samples -eq 0 -and $null -eq $r.cpu.msPerSec) 'no sample does not become zero CPU'
$lease=@(
    (Lease-Phase 'before-hide' '10.100'),(Lease-Phase 'hide-wait' '10.350'),
    (Lease-Phase 'desktop-refresh-late-interface' '11.250'),(Lease-Phase 'config-cycle-accepted' '11.480'),
    (Lease-Phase 'before-return' '20.500'),(Lease-Phase 'config-returned' '21.050')
)
$foreign=Lease-Phase 'hide-wait' '10.300';$foreign.writerProcessCreation100ns='123'
$nonMouse=Lease-Phase 'hide-wait' '10.301';$nonMouse.desktopMouse=$false
$r=& $reader -LogZip (New-Log 'lease-stages.zip' $build -Lease ($lease+@($foreign,$nonMouse))) -PackageZip $package | ConvertFrom-Json
$stage=$r.isolationLifecycle.episodes[0]
Check ($r.isolationLifecycle.status -ceq 'OBSERVED' -and $r.isolationLifecycle.episodes.Count -eq 1 -and
    $stage.edge -eq 41 -and $stage.powerGeneration -eq 7 -and $stage.hideToProofMs -eq 1380 -and
    $stage.hideToRefreshWaitMs -eq 250 -and $stage.refreshWaitToLateInterfaceMs -eq 900 -and
    $stage.lateInterfaceToProofMs -eq 230 -and $stage.returnToConfigurationMs -eq 550) 'same-writer same-edge lifecycle and rotated boundaries'
$duplicate=Lease-Phase 'desktop-refresh-late-interface' '11.260'
$r=& $reader -LogZip (New-Log 'lease-duplicate.zip' $build -Lease ($lease+@($duplicate))) -PackageZip $package | ConvertFrom-Json
$stage=$r.isolationLifecycle.episodes[0]
Check ($stage.hideToProofMs -eq 1380 -and $null -eq $stage.refreshWaitToLateInterfaceMs -and
    $null -eq $stage.lateInterfaceToProofMs -and $stage.returnToConfigurationMs -eq 550) 'ambiguous optional phase does not infer a substage or poison independent timing'
$r=& $reader -LogZip (New-Log 'lease-changed-power.zip' $build -Lease @($lease[0],(Lease-Phase 'config-cycle-accepted' '11.480' 41 8))) -PackageZip $package | ConvertFrom-Json
Check ($r.isolationLifecycle.status -ceq 'NO_MATCHED_PHASES' -and !$r.isolationLifecycle.episodes.Count) 'do not bridge power generations'
$r=& $reader -LogZip (New-Log 'lease-backward-time.zip' $build -Lease @($lease[0],(Lease-Phase 'config-cycle-accepted' '10.000'))) -PackageZip $package | ConvertFrom-Json
Check ($r.isolationLifecycle.status -ceq 'NO_MATCHED_PHASES') 'reversed clock cannot yield a duration'
$move=@{requestTickMs=3300;refreshProvedTickMs=4800;feedArmedTickMs=4900;frameTickMs=5010;submittedTickMs=5020;api='SendInput'}
function New-Route($Rows=@(),[int]$Writer=800,[int]$Capture=5100) {
    @{schemaVersion=2;writerPid=$Writer;writerProcessCreation100ns=$birth;capturedAtTickMs=$Capture;
        firstExclusiveMove=@{schemaVersion=1;capacity=16;rows=@($Rows)}}
}
$r=& $reader -LogZip (New-Log 'first-move.zip' $build -Route (New-Route @($move))) -PackageZip $package | ConvertFrom-Json
$sample=$r.firstMouseOutput.samples[0]
Check ($r.firstMouseOutput.status -ceq 'OBSERVED' -and $sample.requestToRefreshMs -eq 1500 -and $sample.refreshToArmMs -eq 100 -and
    $sample.armToFirstMovingFrameMs -eq 110 -and $sample.frameToSubmitMs -eq 10 -and $sample.requestToSubmitMs -eq 1720) 'first submission stages remain separate'
Check ($sample.afterExportStarted -and $r.firstMouseOutput.capturedAtTickMs -eq 5100 -and $r.cpu.selectedEndTick -eq 5000) 'snapshot and export operation have distinct cutoffs'
$inTime=$move.Clone();$inTime.frameTickMs=4980;$inTime.submittedTickMs=4990
function Claim-Context([int]$Seq,[int]$Power=9,[string]$Birth=$birth) {
    $c=Mouse-Context $Seq $Seq 2 $Power $Birth
    $c.desktopIsolationRequestStartedTick=$inTime.requestTickMs
    $c.desktopIsolationRefreshTick=$inTime.refreshProvedTickMs
    $c.desktopIsolationRequestPower=$Power
    $c.observedPowerGeneration=$Power
    $c.producerPowerGeneration=$Power
    $c
}
$match=Claim-Context 10
$again=Claim-Context 11
$otherWriter=Claim-Context 12 10 '123'
$linked=& $reader -LogZip (New-Log 'exact-claim.zip' $build -Route (New-Route @($inTime)) -MoreContexts @($match,$again,$otherWriter)) -PackageZip $package | ConvertFrom-Json
$claim=$linked.firstMouseOutput.samples[0].archivedClaim
Check ($claim.status -ceq 'MATCHED' -and $claim.powerGeneration -eq 9 -and $claim.firstClaimSequence -eq 10 -and
    $claim.agreeingRows -eq 2 -and $claim.member -ceq 'native-lifecycle.log' -and $claim.line -eq 7) 'join exact request and refresh, allow repeated agreeing rows, exclude foreign writer'
Check ($linked.acquisition.completed -eq 1 -and $linked.firstMouseOutput.evidenceLimits -like '*not time the claim row*') 'an exact request join does not infer acquisition or claim row time'
$manualMove=$inTime.Clone();$manualMove.requestMode='on'
$manualContext=Claim-Context 12
$manualContext.mode='on';$manualContext.policyReason='manual_on'
$manualWait=Mouse-Context 11 11 0 9
$manualWait.desktopIsolationRequestInput=$null;$manualWait.reason='desktop_exclusive_input_pending'
$manualWait.desktopMouseNoRequestStageV1='external-priority-owner'
$manualWait.mode='on';$manualWait.policyReason='manual_on'
$active9=$active.Clone();$active9.powerGeneration=9
$manualExit=New-Log 'manual-exit.zip' $build -Route (New-Route @($manualMove)) -CurrentFse @(
    $active9,(Fse-Marker 'exit-observed' 44 9),$manualWait,$manualContext)
$manualEpisode=(& $reader -LogZip $manualExit -PackageZip $package -IncludeFseRecovery | ConvertFrom-Json).fseRecovery.episodes[0]
Check ($manualEpisode.externalPriorityWindow.explicitExternalOwnerCount -eq 1) 'manual_on pending after FSE exit is also an external owner observation'
Check ($manualEpisode.firstDesktopRun.mode -ceq 'on' -and $manualEpisode.firstDesktopRun.pendingWithoutRequest -eq 1 -and
    $manualEpisode.firstDesktopRun.claimSequence -eq 12 -and $manualEpisode.firstDesktopRun.submittedTickMs -eq 4990) 'match manual submission to first exact retained claim'
$wait9=Mouse-Context 10 10 0 9
$wait9.desktopIsolationRequestStartedTick=3300;$wait9.desktopIsolationRequestPower=9
$wait9.desktopIsolationRefreshTick=0;$wait9.reason='desktop_exclusive_input_pending'
foreach($boundary in 'exact','gap','game','power','replacement','later-exit','after-export','earlier-claim','earlier-request'){
    $firstWait=$wait9.Clone();$later=Claim-Context 11
    $between=@();$before=@();$sampleMove=$inTime
    switch($boundary){
        'gap' {$later.sequence=12}
        'game' {$mid=Mouse-Context 11 11 0 9;$mid.policyReason='game_foreground';$between=@($mid);$later.sequence=12}
        'power' {$between=@((Mouse-Context 11 11 0 10));$later.sequence=12}
        'replacement' {$firstWait.desktopIsolationRequestStartedTick=3200}
        'later-exit' {$between=@((Fse-Marker 'exit-observed' 46 9))}
        'after-export' {$sampleMove=$move}
        'earlier-claim' {$before=@((Claim-Context 9))}
        'earlier-request' {$oldWait=$firstWait.Clone();$oldWait.sequence=9;$before=@($oldWait)}
    }
    $orderedRows=$before+@((Fse-Marker 'exit-observed' 45 9),$firstWait)+$between+@($later)
    $file=New-Log "exit-$boundary.zip" $build -Route (New-Route @($sampleMove)) -CurrentFse $orderedRows
    $episode=(& $reader -LogZip $file -PackageZip $package -IncludeFseRecovery | ConvertFrom-Json).fseRecovery.episodes | Where-Object focus -eq 45
    $run=$episode.firstDesktopRun
    Check ($run.firstSequence -eq 10 -and ($null -ne $run.claimSequence) -eq ($boundary -in 'exact','after-export','earlier-claim','earlier-request') -and
        ($null -ne $run.submittedTickMs) -eq ($boundary -in 'exact','earlier-request')) "do not attach a later or unrelated submission to the first desktop run: $boundary"
    Check (($run.priorRequestSequence -eq 9) -eq ($boundary -in 'earlier-claim','earlier-request') -and
        ($run.priorClaimSequence -eq 9) -eq ($boundary -eq 'earlier-claim')) "distinguish prior request and prior claim: $boundary"
}
$manual=& $reader -LogZip (New-Log 'manual-first-move.zip' $build -Route (New-Route @($manualMove)) -MoreContexts @($match,$manualContext)) -PackageZip $package | ConvertFrom-Json
Check ($manual.firstMouseOutput.samples[0].requestMode -ceq 'on' -and $manual.firstMouseOutput.samples[0].archivedClaim.firstClaimSequence -eq 12 -and
    $manual.firstMouseOutput.samples[0].archivedClaim.agreeingRows -eq 1 -and $linked.firstMouseOutput.samples[0].requestMode -ceq 'auto') 'manual evidence joins only manual claim and legacy evidence reads as Auto'
$directMove=$inTime.Clone();$directMove.requestPowerGeneration=9
$direct=& $reader -LogZip (New-Log 'direct-power.zip' $build -Route (New-Route @($directMove))) -PackageZip $package | ConvertFrom-Json
Check ($direct.firstMouseOutput.samples[0].requestPowerGeneration -eq 9 -and
    $direct.firstMouseOutput.samples[0].archivedClaim.status -ceq 'NO_EXACT_CLAIM') 'keep direct request power even when lifecycle claim rotated out'
$directMatch=& $reader -LogZip (New-Log 'direct-match.zip' $build -Route (New-Route @($directMove)) -MoreContexts @($match)) -PackageZip $package | ConvertFrom-Json
Check ($directMatch.firstMouseOutput.samples[0].archivedClaim.status -ceq 'MATCHED') 'matching direct power still permits lifecycle corroboration'
$directMismatch=& $reader -LogZip (New-Log 'direct-mismatch.zip' $build -Route (New-Route @($directMove)) -MoreContexts @((Claim-Context 10 10))) -PackageZip $package | ConvertFrom-Json
Check ($directMismatch.firstMouseOutput.samples[0].requestPowerGeneration -eq 9 -and
    $directMismatch.firstMouseOutput.samples[0].archivedClaim.status -ceq 'UNQUALIFIED_CLAIM') 'do not join a context from another power to a direct sample'
$gap=@{event='desktop-mouse-external-gap-recovery';stage='same-pad-retry-submitted';pid=800;
    writerProcessCreation100ns=$birth;powerGeneration=9;requestStartedTick=1200;successorStartedTick=3300}
$foreignGap=$gap.Clone();$foreignGap.writerProcessCreation100ns='123'
$reverseGap=$gap.Clone();$reverseGap.requestStartedTick=3300
$otherGap=$gap.Clone();$otherGap.powerGeneration=10
$gapZip=New-Log 'gap.zip' $build -MoreContexts @($match,$gap,$foreignGap,$reverseGap,$otherGap) -Route (New-Route @($directMove))
$gapReport=(& $reader -LogZip $gapZip -PackageZip $package -IncludeExternalGapRecovery | ConvertFrom-Json).externalGapRecovery
Check ($gapReport.foreignRows -eq 1 -and $gapReport.unqualifiedRows -eq 1 -and $gapReport.episodes.Count -eq 2) 'exclude foreign and reversed retries'
$confirmed=$gapReport.episodes | Where-Object powerGeneration -eq 9
Check ($confirmed.status -ceq 'OUTPUT_WITH_CLAIM' -and $confirmed.retryToSubmitMs -eq 1690) 'exact retry and direct movement with corroborating claim'
Check (($gapReport.episodes | Where-Object powerGeneration -eq 10).status -ceq 'RETRY_SUBMITTED') 'same tick in a different power cannot prove output'
foreach($case in 'ambiguous','legacy','missing','rotated','after'){
    $rows=if($case -eq 'ambiguous'){@($gap,$gap)}else{@($gap)}
    $route=if($case -eq 'legacy'){New-Route @($inTime)}elseif($case -eq 'after'){
        $late=$directMove.Clone();$late.submittedTickMs=5020;New-Route @($late)
    }elseif($case -ne 'missing'){New-Route @($directMove)}
    $archive=New-Log "gap-$case.zip" $build -MoreContexts @($rows) -Route $route
    $episode=(& $reader -LogZip $archive -PackageZip $package -IncludeExternalGapRecovery | ConvertFrom-Json).externalGapRecovery.episodes[0]
    $expected=@{ambiguous='AMBIGUOUS';legacy='RETRY_SUBMITTED';missing='RETRY_SUBMITTED';rotated='OUTPUT_WITHOUT_VERIFIED_CLAIM';after='OUTPUT_AFTER_EXPORT_START'}
    Check ($episode.status -ceq $expected[$case]) "external recovery $case"
}
$early=$gap.Clone();$early.event='desktop-mouse-early-topology-recovery'
$wrongBirth=$early.Clone();$wrongBirth.writerProcessCreation100ns='123'
$earlyManual=$manualMove.Clone();$earlyManual.requestPowerGeneration=9
$changedRefresh=Claim-Context 11;$changedRefresh.desktopIsolationRefreshTick+=1
$invalidClaim=Claim-Context 11;$invalidClaim.producerPowerGeneration=8
foreach($case in 'confirmed','manual','no-output','duplicate','other-power','conflict','stale','external-only','no-claim'){
    $rows=@($gap,$wrongBirth)
    if($case -ne 'external-only'){$rows+=$early}
    if($case -eq 'duplicate'){$rows+=$early}
    if($case -eq 'manual'){$rows+=$manualContext}
    elseif($case -eq 'other-power'){$rows+=(Claim-Context 10 10)}
    elseif($case -ne 'no-claim'){$rows+=$match}
    if($case -eq 'conflict'){$rows+=$changedRefresh}
    if($case -eq 'stale'){$rows+=$invalidClaim}
    if($case -eq 'no-output'){$rows+=$again}
    $sampleRoute=if($case -eq 'manual'){New-Route @($earlyManual)}
        elseif($case -in 'confirmed','duplicate','external-only','no-claim'){New-Route @($directMove)}
    $archive=New-Log "early-$case.zip" $build -MoreContexts $rows -Route $sampleRoute
    $report=& $reader -LogZip $archive -PackageZip $package -IncludeEarlyTopologyRecovery -IncludeExternalGapRecovery | ConvertFrom-Json
    $result=$report.earlyTopologyRecovery
    Check ($result.foreignRows -eq 1 -and $report.externalGapRecovery.episodes.Count -eq 1) "separate writer and recovery cause $case"
    if($case -eq 'external-only'){
        Check ($result.status -ceq 'NO_MATCHED_MARKERS') 'an external gap alone cannot imply early topology recovery'
        continue
    }
    $expected=@{confirmed='OUTPUT_WITH_CLAIM';manual='RETRY_SUBMITTED';'no-output'='CLAIM_WITHOUT_VERIFIED_OUTPUT';
        duplicate='AMBIGUOUS';'other-power'='RETRY_SUBMITTED';conflict='AMBIGUOUS';stale='UNQUALIFIED_CLAIM';
        'no-claim'='OUTPUT_WITHOUT_VERIFIED_CLAIM'}
    Check ($result.episodes.Count -eq 1 -and $result.episodes[0].status -ceq $expected[$case]) "early topology recovery $case"
}
$wrongDirectPower=$directMove.Clone();$wrongDirectPower.requestPowerGeneration='9'
$zeroDirectPower=$directMove.Clone();$zeroDirectPower.requestPowerGeneration=0
$missingPower=Claim-Context 10;$missingPower.Remove('desktopIsolationRequestPower')
$wrongRefresh=Claim-Context 10;$wrongRefresh.desktopIsolationRefreshTick+=1
$foreignPower=Claim-Context 10;$foreignPower.desktopIsolationRequestPower=8
$producerChanged=Claim-Context 10;$producerChanged.producerPowerGeneration=8
$stringRefresh=Claim-Context 10;$stringRefresh.desktopIsolationRefreshTick='4800'
$wrongRequest=Claim-Context 10;$wrongRequest.desktopIsolationRequestStartedTick-=1
$wrongMode=Claim-Context 10;$wrongMode.mode='on'
$contradictingRefresh=Claim-Context 11;$contradictingRefresh.desktopIsolationRefreshTick+=1
foreach($case in @(
    @{name='legacy';move=$inTime;contexts=@();status='NO_EXACT_CLAIM'},
    @{name='wrong-request';move=$inTime;contexts=@($wrongRequest);status='NO_EXACT_CLAIM'},
    @{name='wrong-mode';move=$inTime;contexts=@($wrongMode);status='NO_EXACT_CLAIM'},
    @{name='foreign-claim';move=$inTime;contexts=@($otherWriter);status='NO_EXACT_CLAIM'},
    @{name='missing-power';move=$inTime;contexts=@($missingPower);status='UNQUALIFIED_CLAIM'},
    @{name='wrong-refresh';move=$inTime;contexts=@($wrongRefresh);status='UNQUALIFIED_CLAIM'},
    @{name='foreign-power';move=$inTime;contexts=@($foreignPower);status='UNQUALIFIED_CLAIM'},
    @{name='producer-changed';move=$inTime;contexts=@($producerChanged);status='UNQUALIFIED_CLAIM'},
    @{name='string-refresh';move=$inTime;contexts=@($stringRefresh);status='UNQUALIFIED_CLAIM'},
    @{name='two-power-claims';move=$inTime;contexts=@($match,(Claim-Context 11 10));status='AMBIGUOUS_CLAIM'},
    @{name='contradicting-refresh';move=$inTime;contexts=@($match,$contradictingRefresh);status='AMBIGUOUS_CLAIM'},
    @{name='post-export';move=$move;contexts=@($match);status='SUBMISSION_AFTER_EXPORT_STARTED'}
)){
    $log=New-Log "claim-$($case.name).zip" $build -Route (New-Route @($case.move)) -MoreContexts $case.contexts
    $result=& $reader -LogZip $log -PackageZip $package | ConvertFrom-Json
    $claim=$result.firstMouseOutput.samples[0].archivedClaim
    Check ($result.firstMouseOutput.status -ceq 'OBSERVED' -and $claim.status -ceq $case.status -and
        $null -eq $claim.powerGeneration) "never assign a power generation: $($case.name)"
}
$r=& $reader -LogZip (New-Log 'no-motion.zip' $build -Route (New-Route)) -PackageZip $package | ConvertFrom-Json
Check ($r.firstMouseOutput.status -ceq 'NO_OBSERVED_OUTPUT' -and !$r.firstMouseOutput.samples.Count) 'empty first submission evidence is not a speed sample'
Check ($null -eq $r.firstMouseOutput.detailEnabledAtSnapshot -and !$r.firstMouseOutput.retentionAtCapacity) 'legacy evidence does not infer the logging setting'
$off=New-Route
$off.detailEnabledAtSnapshot=$false
$r=& $reader -LogZip (New-Log 'detail-disabled.zip' $build -Route $off) -PackageZip $package | ConvertFrom-Json
Check ($r.firstMouseOutput.detailEnabledAtSnapshot -is [bool] -and !$r.firstMouseOutput.detailEnabledAtSnapshot -and
    $r.firstMouseOutput.evidenceLimits -like '*not proof of missing output*' -and !$r.firstMouseOutput.samples.Count) 'no submission proof when export snapshot reports detail off'
$prior=New-Route @($move)
$prior.detailEnabledAtSnapshot=$false
$r=& $reader -LogZip (New-Log 'detail-disabled-after-move.zip' $build -Route $prior) -PackageZip $package | ConvertFrom-Json
Check ($r.firstMouseOutput.status -ceq 'OBSERVED' -and $r.firstMouseOutput.samples.Count -eq 1 -and
    !$r.firstMouseOutput.detailEnabledAtSnapshot) 'export setting does not erase a prior valid sample'
$full=New-Route @(1..16 | ForEach-Object {
    $begin=$_*100
    @{requestTickMs=$begin;refreshProvedTickMs=$begin+10;feedArmedTickMs=$begin+20;
        frameTickMs=$begin+30;submittedTickMs=$begin+40;api='SetCursorPos'}
})
$full.detailEnabledAtSnapshot=$true
$r=& $reader -LogZip (New-Log 'full-first-move-retention.zip' $build -Route $full) -PackageZip $package | ConvertFrom-Json
Check ($r.firstMouseOutput.retentionAtCapacity -eq $true -and $r.firstMouseOutput.samples.Count -eq 16 -and
    $r.firstMouseOutput.detailEnabledAtSnapshot -eq $true) 'full retention cannot witness later acquisitions'
$diagnostics=New-Route @($inTime)
$diagnostics.scope='current-process;opt-in-detail-periods;route-observations-not-device-or-visibility-proof'
$diagnostics.counterLimit=[uint32]::MaxValue
$diagnostics.detailEnabledAtSnapshot=$false
$diagnostics.snapshotAtomicAcrossCounters=$false
$diagnostics.snapshotAtomicWithLogFiles=$false
$diagnostics.counts=@{}
foreach($name in 'guiUnavailable','activeWindow','capture','destination','cursorPositionChanged','guiChangedAtHit','contextRevoked',
    'staleFrame','sourceChanged','positionRejected','cursorUnknown','cursorHidden','cursorSuppressed','cursorVisible',
    'wakeRouteChanged','wakeNotSubmitted','wakeRejected','wakeSubmitted','feedSafety','feedDeckProof','feedFocus','feedRelease',
    'feedGameProof','feedSilence','feedOverflow','mapperReset','producerQueuedFrames','producerQueuedPointerFrames','consumerFrames',
    'consumerPointerFrames','consumerLeaseRejected','moveDispatch','positionSubmitted','positionNoop','firstMoveWakeSubmitted'){
    $diagnostics.counts[$name]=0
}
$diagnostics.counts.positionSubmitted=1
function Input-Read([int]$Seq,[int]$Tick) {
    @{event='win5-menu-guide-read';schema=1;pid=800;writerProcessCreation100ns=$birth;powerGeneration=9;
        sequence=$Seq;readEpochsStable=$true;readPower=9;readTopology=3;readIdentity=4;readStartedTick=($Tick-1);
        observedTick=$Tick;xinputSelectedSlot=0;slots=@(
            @{slot=0;admitted=$true;slotEpisode=3;status='up';canonicalRc=0;ordinalRc=0;ordinalGuideDown=$false},
            @{slot=1},@{slot=2},@{slot=3})}
}
$compactRead=Input-Read 2 4800
$compactRead.slotDefaultsV1=1;$compactRead.knownSlotMaskV1=1
foreach($key in 'canonicalRc','ordinalRc','ordinalGuideDown'){$compactRead.slots[0].Remove($key)}
$unstableRead=Input-Read 3 4900;$unstableRead.readEpochsStable=$false
$diagLog=New-Log 'diagnostics-with-join.zip' $build -Route $diagnostics -MoreContexts @($match) -InputReads @(
    (Input-Read 1 4700),$compactRead,$unstableRead,(Input-Read 4 5001))
$diag=& $reader -LogZip $diagLog -PackageZip $package -InputPowerGeneration 9 -IncludeRouteCounters | ConvertFrom-Json
Check ($diag.firstMouseOutput.samples[0].archivedClaim.status -ceq 'MATCHED' -and $diag.routeCounters.status -ceq 'COUNTERS_PRESENT' -and
    $diag.routeCounters.counts.positionSubmitted -eq 1 -and !$diag.routeCounters.detailEnabledAtSnapshot -and
    $diag.routeCounters.evidenceLimits -like '*do not prove visible movement or clicks*') 'keep route counters opt-in and separate from the request join'
Check ($diag.admittedInputReads.status -ceq 'OBSERVED' -and $diag.admittedInputReads.observations.Count -eq 2 -and
    $diag.admittedInputReads.excludedInGeneration -eq 2 -and $diag.admittedInputReads.observations[1].line -eq 2) 'keep full and compact input receipts; reject unstable and after-export reads'
Check (!$r.PSObject.Properties['routeCounters'] -and !$r.PSObject.Properties['admittedInputReads']) 'optional namespaces stay absent without switches'
$invalidMove=$move.Clone();$invalidMove.frameTickMs=4899
foreach($scenario in @(
    @{log=New-Log 'wrong-marker.zip' ('b'*64);reason='Log does not identify the matching executing build and writer.'},
    @{log=New-Log 'overlap.zip' $build -Overlap;reason='CPU sample intervals overlap or are out of order.'},
    @{log=New-Log 'cross-lane-overlap.zip' $build -CrossLaneOverlap;reason='CPU sample intervals overlap or are out of order.'},
    @{log=New-Log 'foreign-motion.zip' $build -Route (New-Route @($move) 801);reason='First mouse submission identity or snapshot is not qualified.'},
    @{log=New-Log 'early-snapshot.zip' $build -Route (New-Route @() 800 4999);reason='First mouse submission identity or snapshot is not qualified.'},
    @{log=New-Log 'future-motion.zip' $build -Route (New-Route @($move) 800 5019);reason='First mouse submission order or API is not qualified.'},
    @{log=New-Log 'stale-motion.zip' $build -Route (New-Route @($invalidMove));reason='First mouse submission order or API is not qualified.'},
    @{log=New-Log 'duplicate-motion.zip' $build -Route (New-Route @($move,$move));reason='First mouse submission order or API is not qualified.'},
    @{log=New-Log 'oversized-motion.zip' $build -Route (New-Route (@($move)*17));reason='First mouse submission identity or snapshot is not qualified.'},
    @{log=New-Log 'wrong-direct-power.zip' $build -Route (New-Route @($wrongDirectPower));reason='First mouse submission request power is not qualified.'},
    @{log=New-Log 'zero-direct-power.zip' $build -Route (New-Route @($zeroDirectPower));reason='First mouse submission request power is not qualified.'}
)){
    $evidence=$null
    try { & $reader -LogZip $scenario.log -PackageZip $package | Out-Null } catch { $evidence=$_.Exception.Message }
    Check ($evidence -ceq $scenario.reason) $scenario.reason
}
# Exact request reports include Manual On without changing legacy Auto aggregation.
function Request-Context($Seq,[int]$State,[long]$Start,[int]$Power=7,[string]$BirthValue=$birth) {
    $row=Mouse-Context $Seq ($Seq-10) $State $Power $BirthValue
    $row.mode='on';$row.policyReason='manual_on';$row.desktopIsolationRequestStartedTick=$Start
    $row.desktopIsolationRequestPower=$Power;$row.desktopIsolationRefreshTick=if($State -eq 2){$Start+150}else{0}
    $row.desktopIsolationVisibilityStarted=$State -eq 2
    if($State -eq -1){$row.policyReason='desktop_exclusive_input_lost';$row.desktopIsolationReconnectFlags=4}
    $row
}
$crossGeneration=Request-Context 14 2 3100 8
$newRequest=Request-Context 16 2 5200
$malformedRequest=Request-Context 17 2 3100
$malformedRequest.desktopIsolationRequestPower=9
$falseClaim=Request-Context 18 2 6100
$falseClaim.stateKnown=$false
$foreignManual=Request-Context 19 2 7100 7 '123'
$exactLog=New-Log 'exact-requests.zip' $build -MoreContexts @(
    (Request-Context 11 0 3100),(Request-Context 13 -1 3100),$crossGeneration,$newRequest,$malformedRequest,$falseClaim,$foreignManual)
$ordinary=& $reader -LogZip $exactLog -PackageZip $package | ConvertFrom-Json
$diag=& $reader -LogZip $exactLog -PackageZip $package -IncludeExactRequests | ConvertFrom-Json
$requests=@($diag.exactRequests.requests)
$loss=@($requests | Where-Object {$_.powerGeneration -eq 7 -and $_.requestStartedTick -eq 3100})
Check (!$ordinary.PSObject.Properties['exactRequests'] -and $ordinary.acquisition.completed -eq $diag.acquisition.completed) 'exact-request diagnostic is opt-in and does not change Auto acquisition'
Check ($diag.exactRequests.status -ceq 'EXACT_REQUEST_ROWS_RETAINED' -and $requests.Count -eq 3) 'exact-request aggregation retains only qualified Manual request IDs'
Check ($loss.Count -eq 1 -and ($loss[0].rows.stage -join ',') -ceq 'WAITING_FOR_FRESH_INPUT,RETIRED' -and
       !$loss[0].claimMarkerRetained -and $loss[0].rows[1].reconnectFlags -eq 4 -and !$loss[0].rows[1].visibilityStarted) 'exact Manual cold loss not turned into a later claim'
$otherPower=@($requests | Where-Object powerGeneration -EQ 8)
Check ($otherPower.Count -eq 1 -and $otherPower[0].claimMarkerRetained -and $otherPower[0].requestStartedTick -eq 3100) 'same tick in another power stays separate'
$later=@($requests | Where-Object requestStartedTick -EQ 5200)
Check ($later.Count -eq 1 -and $later[0].requestStartedAfterExport -and $later[0].claimMarkerRetained) 'future request lower bound does not attach to preceding trial'
Check ($diag.exactRequests.unqualifiedRows -ge 2 -and 7100 -notin $requests.requestStartedTick) 'mismatched power, false claim and foreign writer excluded'
$pendingRows=@(9..16 | ForEach-Object {
    $row=Mouse-Context $_ $_ 0 9
    $row.desktopIsolationRequestInput=$null
    $row.reason='desktop_exclusive_input_pending'
    $row.desktopMouseNoRequestStageV1='external-priority-owner'
    $row
})
$pendingRows[1].mode='on';$pendingRows[1].desktopMouseNoRequestStageV1='initial-route-not-ready'
$pendingRows[2].Remove('desktopMouseNoRequestStageV1')
$pendingRows[3].desktopMouseNoRequestStageV1=@('external-priority-owner')
$pendingRows[4].desktopIsolationRequestInput=0
$pendingRows[5].writerProcessCreation100ns='123'
$pendingRows[6].powerGeneration=10
$pendingRows[7].desktopInputPending='true'
$pendingLog=New-Log 'no-request-reasons.zip' $build -MoreContexts $pendingRows
$pendingReport=(& $reader -LogZip $pendingLog -PackageZip $package -MouseContextPowerGeneration 9 | ConvertFrom-Json).mouseContext
$counts=$pendingReport.pendingWithoutRequestCounts
Check ($counts.auto.'external-priority-owner' -eq 1 -and $counts.on.'initial-route-not-ready' -eq 1) 'preserve pending causes and separate Auto from On'
Check ($counts.auto.NOT_RECORDED -eq 1 -and $counts.auto.UNQUALIFIED -eq 1) 'keep legacy and malformed pending causes distinct'
Check (($pendingReport.observations | Where-Object noRequestStage).Count -eq 4) 'exclude actual requests, other writers, other power generations and false-like pending flags'
$changes=@('request-context-changed','power-context-changed','policy-context-changed','request-replaced','source-binding-changed')
$changedRows=@(foreach($stage in ($changes+'unknown-context-change')){
    $row=$pendingRows[0].Clone()
    $row.sequence=20+[array]::IndexOf(($changes+'unknown-context-change'),$stage)
    $row.desktopMouseNoRequestStageV1=$stage
    $row
})
$changedLog=New-Log 'changed-admission.zip' $build -MoreContexts $changedRows
$changedReport=(& $reader -LogZip $changedLog -PackageZip $package -MouseContextPowerGeneration 9 | ConvertFrom-Json).mouseContext
foreach($stage in $changes){
    Check ($changedReport.pendingWithoutRequestCounts.auto.$stage -eq 1) "preserve exact pending admission stage $stage"
}
Check ($changedReport.pendingWithoutRequestCounts.auto.UNQUALIFIED -eq 1) 'unrecognized admission stage stays unqualified'
[ordered]@{status='PASS';checks=$checks;hardwareAccess=$false;productionStarted=$false} | ConvertTo-Json
