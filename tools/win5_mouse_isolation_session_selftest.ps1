[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][string]$VerifiedPackage
)
$ErrorActionPreference='Stop'
$shell=(Get-Process -Id $PID).Path
$subject=Join-Path $PSScriptRoot 'Win5MouseIsolationSession.ps1'
$crossings=Join-Path $OutputDirectory 'crossings'
& (Join-Path $PSScriptRoot 'win5_mouse_crossing_reader_selftest.ps1') -OutputDirectory $crossings
$package=Join-Path $OutputDirectory 'package'
$offline=Join-Path $package 'Offline'
$crossing=Join-Path $offline 'Crossing'
$null=New-Item -ItemType Directory -Path $crossing -Force
Copy-Item -LiteralPath (Join-Path $VerifiedPackage 'Offline/Read-Win5MouseLog.ps1') -Destination $offline
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Read-Win5MouseCrossing.ps1') -Destination $crossing
$build='a'*64
$hash='B'*64
$commit='c'*40
$birth='134408771825053996'
@{status='LOCAL_TEST_EXPORT_VERIFIED';nativeBuildId=$build;commit=$commit;archiveFiles=@{'YeManCC.exe'=@{sha256=$hash}}} |
    ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $package 'PACKAGE-READBACK.json') -Encoding UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Add-Text($Zip,[string]$Entry,[string]$Value){
    $writer=[IO.StreamWriter]::new($Zip.CreateEntry($Entry).Open())
    try {$writer.WriteLine($Value)} finally {$writer.Dispose()}
}
function Write-Log([string]$Path,$Case){
    $utcBase=[datetime]::new(2026,12,5,10,0,0,[DateTimeKind]::Utc)
    $time=$utcBase.AddHours(8).AddMilliseconds($Case.rowTick ?? 14000).ToString('yyyy-MM-ddTHH:mm:ss.fff')
    $row=@{pid=800;writerProcessCreation100ns=$birth;event='mouse-mode-context';time=$time;backend='ymcc';mode='auto';
        stateKnown=$true;on=!$Case.off;desktopIsolationTrialSupported=$true;desktopIsolationRequestInput=2;sequence=6}
    if($Case.off){$row.desktopIsolationRequestInput=0}
    if($Case.unclaimed){$row.desktopIsolationRequestInput=1}
    $op=@{schema=1;writerPid=800;writerProcessCreation100ns=($Case.logBirth ?? $birth);startedTickMs=[string]($Case.exportTick ?? 40000)} |
        ConvertTo-Json -Compress
    $zip=[IO.Compression.ZipFile]::Open($Path,[IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-Text $zip 'YeManCC-export-manifest.txt' (@(
            ('nativeSha256='+($Case.logHash ?? $hash)), 'processId=800', 'timeZoneBiasMinutes=-480', "exportOperation=$op"
        ) -join "`n")
        Add-Text $zip 'native-lifecycle.log' ($row | ConvertTo-Json -Compress)
    } finally {$zip.Dispose()}
}
$cases=@(
    @{name='matched-quiet';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW'},
    @{name='matched-raw-leak';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';crossing='raw-leak';raw='CHANGED_GAME_HID_REPORTS_IN_AUTO'},
    @{name='on-row-not-claimed';expected='ON_ROW_WITHOUT_EXCLUSIVE_CLAIM_IN_AUTO_WINDOW';unclaimed=$true},
    @{name='off-row';expected='OFF_ROW_IN_AUTO_WINDOW';off=$true},
    @{name='edge-row';expected='NO_KNOWN_PROVIDER_STATE_ROW_IN_AUTO_WINDOW';rowTick=12005},
    @{name='wall-clock-step';expected='CLOCK_UNQUALIFIED';clockStep=650},
    @{name='unrelated-exe';logHash=('d'*64);reject='log-is-not-from-the-captured-process'},
    @{name='pid-reuse';logBirth='134408771825053997';reject='log-is-not-from-the-captured-process'},
    @{name='restarted-during-capture';captureBirth='134408771825053997';reject='session-package-or-process-mismatch'},
    @{name='log-before-end';exportTick=26000;reject='log-export-precedes-capture-end'}
)
$base=[DateTimeOffset]::new(2026,12,5,10,0,0,[TimeSpan]::Zero).ToUnixTimeMilliseconds()
$capture='ymcc-cross-ymcc-'+('a'*32)
foreach($case in $cases){
    $dir=Join-Path $OutputDirectory $case.name
    $null=New-Item -ItemType Directory -Path $dir
    Copy-Item -LiteralPath (Join-Path $crossings ($case.crossing ?? 'quiet')) -Destination (Join-Path $dir $capture) -Recurse
    $identity=@{pid=800;birth=$birth;exeSha256=$hash;path='C:\YMCCFixture\YeManCC.exe'}
    $identityAfter=$identity.Clone()
    if($case.captureBirth){$identityAfter.birth=$case.captureBirth}
    @{schema=1;nativeBuildId=$build;commit=$commit;backend='ymcc';nativeProcess=$identity;nativeProcessAfter=$identityAfter;
        before=@{low=898;high=900;utcMs=$base+900};after=@{low=32000;high=32002;utcMs=$base+32000+$case.clockStep};capture=$capture} |
        ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $dir 'session.json') -Encoding UTF8
    $zip=Join-Path $dir 'logs.zip'
    Write-Log $zip $case
    $actual=& $shell -NoProfile -File $subject -SessionDirectory $dir -LogZip $zip -PackageDirectory $package 2>&1
    $code=$LASTEXITCODE
    $actual | Set-Content -LiteralPath (Join-Path $dir 'readback.txt') -Encoding UTF8
    if($case.reject){
        if(!$code -or ($actual -join "`n") -notmatch [regex]::Escape($case.reject)){throw "Did not reject $($case.name): $actual"}
        continue
    }
    if($code){throw "Reader failed $($case.name): $actual"}
    $result=($actual -join "`n") | ConvertFrom-Json
    if($result.status -ne 'SAME_PROCESS_CAPTURE_AND_LOG' -or $result.provider.state -ne $case.expected -or
        $result.externalSuppression -ne 'NOT_DETERMINED' -or ($case.raw -and $result.rawInput -ne $case.raw)){
        throw "Unexpected readback $($case.name): $actual"
    }
}
$wrongExe=& $shell -NoProfile -File $subject -Backend ymcc -NativeProcessId $PID -PackageDirectory $package 2>&1
if(!$LASTEXITCODE -or ($wrongExe -join "`n") -notmatch 'Different YeManCC.exe'){throw "Wrong-EXE capture gate was not enforced: $wrongExe"}
$exitCases=@(
    @{name='exit-quiet';expected='NO_ACTIVE_STATE_IN_AUTO_WITH_BEFORE_AND_AFTER_EXIT_CONTROLS'},
    @{name='exit-no-return';crossing='no-return';expected='NO_UNIQUE_BEFORE_AND_AFTER_EXIT_GESTURE_CONTROLS'},
    @{name='exit-raw-leak';crossing='raw-leak';expected='NO_ACTIVE_STATE_IN_AUTO_WITH_BEFORE_AND_AFTER_EXIT_CONTROLS';raw='CHANGED_GAME_HID_REPORTS_IN_AUTO'},
    @{name='exit-wrong-process';pid=801;reject='exit-session-process-or-arguments-mismatch'},
    @{name='exit-after-window';terminal=22500;reject='invalid-exit-observation'},
    @{name='exit-not-alive-after-auto';alive=17800;reject='invalid-exit-observation'},
    @{name='exit-nonzero';exitCode=1;reject='invalid-exit-observation'},
    @{name='exit-labelled-off-capture';wrongScenario=$true;reject='session-crossing-scenario-mismatch'}
)
foreach($case in $exitCases){
    $dir=Join-Path $OutputDirectory $case.name
    $null=New-Item -ItemType Directory -Path $dir
    $crossDir=Join-Path $dir $capture
    Copy-Item -LiteralPath (Join-Path $crossings ($case.crossing ?? 'quiet')) -Destination $crossDir -Recurse
    $markerPath=Join-Path $crossDir 'phases.json'
    $p=Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json -AsHashtable
    if(!$case.wrongScenario){
        $p.scenario='exit'
        $p.phases[2].name='after-exit'
        $p.nativeExit=@{pid=($case.pid ?? 800);lastObservedAliveTick=($case.alive ?? 18100);
            observedExitedTick=($case.terminal ?? 19800);exitCode=($case.exitCode ?? 0)}
    }
    $p | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $markerPath -Encoding utf8
    @{schema=2;nativeBuildId=$build;commit=$commit;backend='ymcc';nativeProcess=$identity;
        before=@{low=898;high=900;utcMs=$base+900};after=@{low=32000;high=32002;utcMs=$base+32000};capture=$capture} |
        ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $dir 'session.json') -Encoding utf8
    $actual=& $shell -NoProfile -File $subject -SessionDirectory $dir -PackageDirectory $package 2>&1
    $code=$LASTEXITCODE
    $actual | Set-Content -LiteralPath (Join-Path $dir 'readback.txt') -Encoding utf8
    $text=$actual -join [Environment]::NewLine
    if($case.reject){
        if(!$code -or $text -notmatch [regex]::Escape($case.reject)){throw "Did not reject $($case.name): $actual"}
        continue
    }
    if($code){throw "Reader failed $($case.name): $actual"}
    $result=$text | ConvertFrom-Json
    if($result.status -cne 'SAME_PROCESS_EXIT_CAPTURE' -or $result.xinput -cne $case.expected -or
        $result.physicalReturn -cne 'NOT_DETERMINED' -or $result.physicalIdentity -cne 'NOT_BOUND' -or
        ($case.raw -and $result.rawInput -cne $case.raw)){
        throw "Unexpected exit readback $($case.name): $actual"
    }
}
$total=$cases.Count+$exitCases.Count+1
"WIN5_MOUSE_ISOLATION_SESSION_SELFTEST PASS ($total/$total; no controller I/O)"
