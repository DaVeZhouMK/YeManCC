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
function New-Log([string]$Name,[string]$Build,[switch]$Overlap,[switch]$NoSamples,[hashtable]$Route,$Lease=@()) {
    $cost=@((Cost-Window 1000 2000 100000),(Cost-Window 2000 3500 300000),(Cost-Window 3500 4000 100000 '123'),(Cost-Window 4500 5500 999999))
    if($Overlap){$cost+=Cost-Window 3499 4499 100000}
    if($NoSamples){$cost=@()}
    $availability=@{runningNativeBuild=@{schemaVersion=1;markerKnown=$true;writerPid=800;writerProcessCreation100ns=$birth;
        compiledMarker="YMCC-NATIVE-BUILD:v1:$Build"}}
    if($Route){$availability.desktopMouseRouteEvidence=$Route}
    $older=@((Mouse-Context 1 1 0);(Mouse-Context 8 1 2 7 '123');$Lease | Select-Object -First 1)
    $current=@((Mouse-Context 2 2 2),(Mouse-Context 3 3 0),(Mouse-Context 4 4 2 8),
        (Mouse-Context 5 5 0 8),(Mouse-Context 7 7 2 8),(Mouse-Context 8 8 0 8))+@($Lease | Select-Object -Skip 1)
    Write-Zip $Name @{
        'YeManCC-export-manifest.txt'=$manifest;'log-export-availability.json'=($availability | ConvertTo-Json -Depth 7 -Compress);
        'native-lifecycle.log.1'=(To-Jsonl $older);'native-lifecycle.log'=(To-Jsonl $current);
        'virtual-gamepad.log'=(To-Jsonl $cost)
    }
}
$reader=Join-Path $PSScriptRoot 'Read-Win5MousePerformance.ps1'
$good=New-Log 'good.zip' $build
$r=& $reader -LogZip $good -PackageZip $package | ConvertFrom-Json
Check ($r.status -ceq 'MATCHED_BUILD_LOG' -and $r.nativeBuildId -ceq $build) 'package bytes, marker and writer matched'
Check ($r.acquisition.completed -eq 1 -and $r.acquisition.unpairedPending -eq 3 -and $r.acquisition.meanMs -eq 1000) 'rotated pair, foreign writer, power change, gap, open pending'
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
$r=& $reader -LogZip (New-Log 'no-motion.zip' $build -Route (New-Route)) -PackageZip $package | ConvertFrom-Json
Check ($r.firstMouseOutput.status -ceq 'NO_OBSERVED_OUTPUT' -and !$r.firstMouseOutput.samples.Count) 'empty first submission evidence is not a speed sample'
$invalidMove=$move.Clone();$invalidMove.frameTickMs=4899
foreach($scenario in @(
    @{log=New-Log 'wrong-marker.zip' ('b'*64);reason='Log does not identify the matching executing build and writer.'},
    @{log=New-Log 'overlap.zip' $build -Overlap;reason='CPU sample intervals overlap or are out of order.'},
    @{log=New-Log 'foreign-motion.zip' $build -Route (New-Route @($move) 801);reason='First mouse submission identity or snapshot is not qualified.'},
    @{log=New-Log 'early-snapshot.zip' $build -Route (New-Route @() 800 4999);reason='First mouse submission identity or snapshot is not qualified.'},
    @{log=New-Log 'future-motion.zip' $build -Route (New-Route @($move) 800 5019);reason='First mouse submission order or API is not qualified.'},
    @{log=New-Log 'stale-motion.zip' $build -Route (New-Route @($invalidMove));reason='First mouse submission order or API is not qualified.'},
    @{log=New-Log 'duplicate-motion.zip' $build -Route (New-Route @($move,$move));reason='First mouse submission order or API is not qualified.'},
    @{log=New-Log 'oversized-motion.zip' $build -Route (New-Route (@($move)*17));reason='First mouse submission identity or snapshot is not qualified.'}
)){
    $evidence=$null
    try { & $reader -LogZip $scenario.log -PackageZip $package | Out-Null } catch { $evidence=$_.Exception.Message }
    Check ($evidence -ceq $scenario.reason) $scenario.reason
}
[ordered]@{status='PASS';checks=$checks;hardwareAccess=$false;productionStarted=$false} | ConvertTo-Json
