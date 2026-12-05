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
function New-Log([string]$Name,[string]$Build,[switch]$Overlap,[switch]$NoSamples) {
    $cost=@((Cost-Window 1000 2000 100000),(Cost-Window 2000 3500 300000),(Cost-Window 3500 4000 100000 '123'),(Cost-Window 4500 5500 999999))
    if($Overlap){$cost+=Cost-Window 3499 4499 100000}
    if($NoSamples){$cost=@()}
    $availability=@{runningNativeBuild=@{schemaVersion=1;markerKnown=$true;writerPid=800;writerProcessCreation100ns=$birth;
        compiledMarker="YMCC-NATIVE-BUILD:v1:$Build"}} | ConvertTo-Json -Compress
    Write-Zip $Name @{
        'YeManCC-export-manifest.txt'=$manifest;'log-export-availability.json'=$availability;
        'native-lifecycle.log.1'=(To-Jsonl @((Mouse-Context 1 1 0),(Mouse-Context 8 1 2 7 '123')));
        'native-lifecycle.log'=(To-Jsonl @((Mouse-Context 2 2 2),(Mouse-Context 3 3 0),(Mouse-Context 4 4 2 8),
            (Mouse-Context 5 5 0 8),(Mouse-Context 7 7 2 8),(Mouse-Context 8 8 0 8)));
        'virtual-gamepad.log'=(To-Jsonl $cost)
    }
}
$reader=Join-Path $PSScriptRoot 'Read-Win5MousePerformance.ps1'
$good=New-Log 'good.zip' $build
$r=& $reader -LogZip $good -PackageZip $package | ConvertFrom-Json
Check ($r.status -ceq 'MATCHED_BUILD_LOG' -and $r.nativeBuildId -ceq $build) 'package bytes, marker and writer matched'
Check ($r.acquisition.completed -eq 1 -and $r.acquisition.unpairedPending -eq 3 -and $r.acquisition.meanMs -eq 1000) 'rotated pair, foreign writer, power change, gap, open pending'
Check ($r.firstMouseOutput -ceq 'NOT_IN_ARCHIVE') 'enable receipt is not first cursor output'
Check ($r.cpu.samples -eq 2 -and $r.cpu.coveredMs -eq 2500 -and $r.cpu.msPerSec -eq 16) 'wall-weighted CPU ignores foreign process and post-export interval'
$r=& $reader -LogZip $good -PackageZip $package -CpuStartTick 1500 -CpuEndTick 4000 | ConvertFrom-Json
Check ($r.cpu.samples -eq 1 -and $r.cpu.coveredMs -eq 1500 -and $r.cpu.msPerSec -eq 20) 'operator window uses only complete intervals'
$r=& $reader -LogZip (New-Log 'no-samples.zip' $build -NoSamples) -PackageZip $package | ConvertFrom-Json
Check ($r.cpu.samples -eq 0 -and $null -eq $r.cpu.msPerSec) 'no sample does not become zero CPU'
foreach($scenario in @(
    @{log=New-Log 'wrong-marker.zip' ('b'*64);reason='Log does not identify the matching executing build and writer.'},
    @{log=New-Log 'overlap.zip' $build -Overlap;reason='CPU sample intervals overlap or are out of order.'}
)){
    $evidence=$null
    try { & $reader -LogZip $scenario.log -PackageZip $package | Out-Null } catch { $evidence=$_.Exception.Message }
    Check ($evidence -ceq $scenario.reason) $scenario.reason
}
[ordered]@{status='PASS';checks=$checks;hardwareAccess=$false;productionStarted=$false} | ConvertTo-Json
