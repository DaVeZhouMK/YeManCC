[CmdletBinding(DefaultParameterSetName='Capture')]
param(
    [Parameter(Mandatory, ParameterSetName='Capture')][ValidateSet('ymcc','joyxoff')][string]$Backend,
    [Parameter(ParameterSetName='Capture')][ValidateRange(30,180)][int]$Duration=120,
    [Parameter(ParameterSetName='Capture')][int]$NativeProcessId,
    [Parameter(ParameterSetName='Capture')][string]$OutputRoot=$env:TEMP,
    [Parameter(ParameterSetName='Capture')][switch]$ExitCheck,
    [Parameter(ParameterSetName='Capture')][switch]$GameCheck,
    [Parameter(Mandatory, ParameterSetName='Read')][string]$SessionDirectory,
    [Parameter(ParameterSetName='Read')][string]$LogZip,
    [string]$PackageDirectory=(Split-Path (Split-Path $PSScriptRoot))
)
$ErrorActionPreference='Stop'

function Require([bool]$Condition,[string]$Reason){if(!$Condition){throw $Reason}}
function Read-JsonFile([string]$Path){Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json}
function Is-Unsigned($Value){($Value -is [int] -or $Value -is [long] -or $Value -is [uint64]) -and $Value -ge 0}
function Get-ProcessIdentity([Diagnostics.Process]$Process){
    Require (!$Process.HasExited -and !!$Process.Path) 'native-process-path-unavailable'
    $path=$Process.Path
    $birth=[string]$Process.StartTime.ToUniversalTime().ToFileTimeUtc()
    $hash=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    Require (!$Process.HasExited) 'native-process-exited-during-check'
    [pscustomobject]@{pid=$Process.Id;birth=$birth;exeSha256=$hash;path=$path}
}
function Same-Process($A,$B){
    $A.pid -eq $B.pid -and [string]$A.birth -ceq [string]$B.birth -and
        $A.exeSha256 -eq $B.exeSha256 -and $A.path -ieq $B.path
}
function Read-ExportOperation([string]$Path){
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $Path).FullName)
    try {
        $entries=@($zip.Entries | Where-Object FullName -CEQ 'YeManCC-export-manifest.txt')
        Require ($entries.Count -eq 1 -and $entries[0].Length -le 1MB) 'missing-export-manifest'
        $reader=[IO.StreamReader]::new($entries[0].Open())
        try {
            $operations=@(while($null -ne ($line=$reader.ReadLine())){
                if($line.StartsWith('exportOperation=',[StringComparison]::Ordinal)){$line.Substring(16) | ConvertFrom-Json}
            })
        } finally {$reader.Dispose()}
        Require ($operations.Count -eq 1) 'missing-export-operation'
        $operations[0]
    } finally {$zip.Dispose()}
}
function Get-ClockAnchor {
    $low=[Win5MouseSessionClock]::GetTickCount64()
    $utc=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $high=[Win5MouseSessionClock]::GetTickCount64()
    [pscustomobject]@{low=$low;high=$high;utcMs=$utc}
}
function Read-ProviderWindow($Rows,$Phase,[long]$OffsetLow,[long]$OffsetHigh,[bool]$IncludeTransition){
    $start=if($IncludeTransition){$Phase.modeAcknowledgedTick}else{$Phase.startTick}
    $matched=@(foreach($item in $Rows){
        if($item.utcMs-$OffsetHigh -ge $start+32 -and $item.utcMs-$OffsetLow -lt $Phase.endTick-32){$item.row}
    })
    $on=@($matched | Where-Object {$_.stateKnown -eq $true -and $_.on -eq $true})
    $off=@($matched | Where-Object {$_.stateKnown -eq $true -and $_.on -eq $false})
    @{
        state='CLOCK_QUALIFIED';rows=$matched;knownOn=$on.Count;knownOff=$off.Count;
        exclusiveClaimed=@($on | Where-Object {$_.desktopIsolationTrialSupported -eq $true -and $_.desktopIsolationRequestInput -eq 2}).Count;
        confirmedGameYield=@($off | Where-Object {$_.policyReason -ceq 'game_foreground'}).Count
    }
}

function Get-LogUtcMs($Time,[int]$Bias){
    if($Time -is [datetime]){$local=$Time}
    else {
        $local=[datetime]::MinValue
        if(![datetime]::TryParseExact([string]$Time,'yyyy-MM-ddTHH:mm:ss.fff',
            [Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$local)){return}
    }
    ([DateTimeOffset]::new([datetime]::SpecifyKind($local,[DateTimeKind]::Unspecified),[timespan]::FromMinutes(-$Bias))).ToUnixTimeMilliseconds()
}

function Read-LeaseReturn($Path,$Native,$Auto,$Game,$Candidate,[int]$Bias,[long]$OffsetLow,[long]$OffsetHigh){
    $leases=[Collections.Generic.List[object]]::new()
    $zip=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $Path).FullName)
    try {
        $entries=@($zip.Entries | Where-Object FullName -CMatch '^native-lifecycle\.log(\.1)?$')
        if(!$entries.Count -or @($entries | Group-Object FullName | Where-Object Count -GT 1).Count){return @{state='LOG_UNQUALIFIED'}}
        foreach($entry in $entries){
            if($entry.Length -gt 16MB){return @{state='LOG_UNQUALIFIED'}}
            $reader=[IO.StreamReader]::new($entry.Open())
            try {
                while($null -ne ($line=$reader.ReadLine())){
                    if($line -cnotmatch '"event"\s*:\s*"native-foreground-isolation"' -or
                        $line -cnotmatch '"phase"\s*:\s*"(config-cycle-accepted|config-returned)"'){continue}
                    try {$row=ConvertFrom-Json -InputObject $line -ErrorAction Stop} catch {return @{state='LOG_UNQUALIFIED'}}
                    if($row.event -cne 'native-foreground-isolation' -or $row.pid -ne $Native.pid -or
                        [string]$row.writerProcessCreation100ns -cne [string]$Native.writerProcessCreation100ns -or
                        $row.family -cne 'gpd' -or $row.desktopMouse -isnot [bool] -or !$row.desktopMouse -or
                        $row.desktopMouseBackend -cne 'ymcc'){continue}
                    $ms=Get-LogUtcMs $row.time $Bias
                    if($null -eq $ms){return @{state='LOG_UNQUALIFIED'}}
                    $low=$ms-$OffsetHigh-32
                    $high=$ms-$OffsetLow+32
                    if($low -ge $Auto.modeAcknowledgedTick -and $high -lt $Game.endTick){
                        $leases.Add(@{row=$row;low=$low;high=$high})
                    } elseif($high -ge $Auto.modeAcknowledgedTick -and $low -lt $Game.endTick){
                        return @{state='LEASE_TIME_AMBIGUOUS'}
                    }
                }
            } finally {$reader.Dispose()}
        }
    } finally {$zip.Dispose()}
    $on=@($leases | Where-Object {$_.row.phase -ceq 'config-cycle-accepted'})
    $off=@($leases | Where-Object {$_.row.phase -ceq 'config-returned'})
    if($on.Count -ne 1 -or $off.Count -ne 1){return @{state='NO_UNIQUE_LEASE_PAIR'}}
    if($on[0].high -ge $Auto.endTick -or $off[0].low -lt $Game.modeAcknowledgedTick -or $off[0].high -ge $Candidate.lastChangedTick){
        return @{state='LEASE_OR_RAW_ORDER_UNQUALIFIED'}
    }
    $a=$on[0].row; $b=$off[0].row
    if(!(Is-Unsigned $a.edge) -or !$a.edge -or $a.edge -ne $b.edge -or
        !(Is-Unsigned $a.producerPowerGeneration) -or $a.producerPowerGeneration -ne $b.producerPowerGeneration -or
        $a.powerGeneration -ne $a.producerPowerGeneration -or $b.powerGeneration -ne $b.producerPowerGeneration -or
        !$a.sourceRoot -or !$b.sourceRoot -or ![string]::Equals($a.sourceRoot,$b.sourceRoot,[StringComparison]::OrdinalIgnoreCase)){
        return @{state='LEASE_IDENTITY_UNQUALIFIED'}
    }
    foreach($row in @($a,$b)){
        if(@($row.ownedPaths | Where-Object {[string]::Equals($_,$Candidate.instanceId,[StringComparison]::OrdinalIgnoreCase)}).Count -ne 1){
            return @{state='COLLECTION_NOT_IN_LEASE'}
        }
    }
    $hidden=$a.hiddenConfigurationEvidence; $returned=$b.returnConfigurationEvidence
    if($a.cycleAccepted -isnot [bool] -or !$a.cycleAccepted -or $b.configurationReturned -isnot [bool] -or !$b.configurationReturned -or
        $hidden.schema -ne 1 -or $hidden.snapshotRead -isnot [bool] -or !$hidden.snapshotRead -or
        $hidden.selectedConfiguration -cne 'hidden-from-unlisted-readers' -or
        $returned.schema -ne 1 -or $returned.snapshotRead -isnot [bool] -or !$returned.snapshotRead -or
        $returned.selectedPathsComplete -isnot [bool] -or !$returned.selectedPathsComplete -or
        $returned.selectedConfiguration -cne 'no-filter-for-selected-paths' -or $returned.ownedEntriesCurrentlyAbsent -cne 'yes'){
        return @{state='LEASE_CONFIGURATION_UNQUALIFIED'}
    }
    @{state='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT';edge=$a.edge;powerGeneration=$a.producerPowerGeneration;
        returnLatestPossibleTick=$off[0].high;lastChangedReportTick=$Candidate.lastChangedTick}
}

$offline=Join-Path $PackageDirectory 'Offline'
$crossing=Join-Path $offline 'Crossing'
$package=Read-JsonFile (Join-Path $PackageDirectory 'PACKAGE-READBACK.json')
$hash=[string]$package.archiveFiles.'YeManCC.exe'.sha256
Require ($package.status -ceq 'LOCAL_TEST_EXPORT_VERIFIED' -and $hash -match '^[0-9a-f]{64}$' -and
    $package.nativeBuildId -cmatch '^[0-9a-f]{64}$') 'invalid-package-receipt'

if($PSCmdlet.ParameterSetName -eq 'Capture'){
    if(!('Win5MouseSessionClock' -as [type])){
        Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public static class Win5MouseSessionClock {
    [DllImport("kernel32.dll", ExactSpelling=true)]
    public static extern ulong GetTickCount64();
}
"@
    }
    if(!$NativeProcessId){
        $matches=@(Get-Process -Name YeManCC -ErrorAction SilentlyContinue)
        try {
            Require ($matches.Count -eq 1) 'Start only the YeManCC.exe from this package, or specify -NativeProcessId.'
            $NativeProcessId=$matches[0].Id
        } finally {foreach($match in $matches){$match.Dispose()}}
    }
    Require (!($ExitCheck -and $GameCheck)) 'ExitCheck and GameCheck are separate scenarios.'
    Require (!$ExitCheck -or ($Backend -ceq 'ymcc' -and $Duration -ge 60)) 'ExitCheck requires YMCC and at least 60 seconds.'
    $process=Get-Process -Id $NativeProcessId -ErrorAction Stop
    try {
        # Retain the same kernel process handle through capture, including after exit.
        $null=$process.Handle
        $start=Get-ProcessIdentity $process
        Require ($start.exeSha256 -eq $hash) 'Different YeManCC.exe. Exit the old process and start the EXE from this test package.'
        $folder=Join-Path (Get-Item -LiteralPath $OutputRoot).FullName ('ymcc-session-'+[guid]::NewGuid().ToString('N'))
        $null=New-Item -ItemType Directory -Path $folder
        Write-Host "Session directory: $folder"
        $before=Get-ClockAnchor
        $captureArgs=@{Backend=$Backend;Duration=$Duration;OutputRoot=$folder}
        if($ExitCheck){$captureArgs.ExitProcess=$process}
        if($GameCheck){$captureArgs.GameCheck=$true}
        & (Join-Path $crossing 'Measure-Win5MouseCrossing.ps1') @captureArgs
        $after=Get-ClockAnchor
        $captures=@(Get-ChildItem -LiteralPath $folder -Directory -Filter 'ymcc-cross-*')
        Require ($captures.Count -eq 1) 'expected-one-capture-directory'
        $phases=Read-JsonFile (Join-Path $captures[0].FullName 'phases.json')
        Require ($phases.status -ceq 'CROSSING_CAPTURED') 'capture-incomplete'
        $session=[ordered]@{schema=1;nativeBuildId=$package.nativeBuildId;commit=$package.commit;backend=$Backend;
            nativeProcess=$start;before=$before;after=$after;capture=$captures[0].Name}
        if($ExitCheck){
            Require ($phases.scenario -ceq 'exit' -and $phases.nativeExit.pid -eq $start.pid -and
                $process.HasExited -and $process.ExitCode -eq 0) 'exit-not-confirmed-for-held-process'
            $session.schema=2
        } else {
            if($GameCheck){
                Require ($phases.scenario -ceq 'game') 'game-capture-scenario-mismatch'
                $session.schema=3
            }
            $end=Get-ProcessIdentity $process
            Require (Same-Process $start $end) 'native-process-or-exe-changed-during-capture'
            $session.nativeProcessAfter=$end
        }
        $session | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $folder 'session.json') -Encoding utf8
        if(!$ExitCheck){Write-Host 'Capture completed. Export YMCC logs before closing this same YMCC process.'}
    } finally {$process.Dispose()}
    return
}

$session=Read-JsonFile (Join-Path $SessionDirectory 'session.json')
$exitScenario=$session.schema -eq 2
$gameScenario=$session.schema -eq 3
Require ($session.schema -in @(1,2,3) -and $session.nativeBuildId -ceq $package.nativeBuildId -and $session.commit -ceq $package.commit -and
    $session.capture -cmatch '^ymcc-cross-(ymcc|joyxoff)-[a-f0-9]{32}$' -and $session.backend -cin @('ymcc','joyxoff') -and
    (Is-Unsigned $session.nativeProcess.pid) -and $session.nativeProcess.pid -gt 0 -and
    [string]$session.nativeProcess.birth -cmatch '^[1-9][0-9]{0,18}$' -and !!$session.nativeProcess.path -and
    $session.nativeProcess.exeSha256 -eq $hash -and
    (($exitScenario -and $session.backend -ceq 'ymcc') -or (!$exitScenario -and (Same-Process $session.nativeProcess $session.nativeProcessAfter)))) 'session-package-or-process-mismatch'
$capture=Join-Path $SessionDirectory $session.capture
$observation=& (Join-Path $crossing 'Read-Win5MouseCrossing.ps1') -CaptureDirectory $capture -IncludeInstanceForLeaseJoin | ConvertFrom-Json
Require ($observation.status -ceq 'CAPTURE_PARSED' -and $observation.backend -ceq $session.backend -and
    $observation.expectedNativeBuild -ceq $package.nativeBuildId) "crossing-capture-mismatch: $($observation.reason)"
foreach($anchor in @($session.before,$session.after)){
    Require ((Is-Unsigned $anchor.low) -and (Is-Unsigned $anchor.high) -and (Is-Unsigned $anchor.utcMs) -and
        $anchor.high -ge $anchor.low -and ($anchor.high-$anchor.low) -le 50) 'invalid-clock-anchor'
}
$before=$observation.phases.'before-off'
$auto=$observation.phases.'desktop-auto'
$finalPhase=if($exitScenario){'after-exit'}else{'after-off'}
$after=$observation.phases.$finalPhase
Require (($observation.scenario -ceq 'exit') -eq $exitScenario -and
    ($observation.scenario -ceq 'game') -eq $gameScenario) 'session-crossing-scenario-mismatch'
Require ($session.before.high -le $before.startTick -and $session.after.low -ge $after.endTick) 'phases-outside-session-anchors'
if($exitScenario){
    Require (!$LogZip -and $observation.nativeExit.pid -eq $session.nativeProcess.pid) 'exit-session-process-or-arguments-mismatch'
    [ordered]@{status='SAME_PROCESS_EXIT_CAPTURE';commit=$package.commit;pid=$session.nativeProcess.pid;nativeExit=$observation.nativeExit;
        xinput=$observation.xinput;rawInput=$observation.rawInput;rawCollections=$observation.rawCollections;
        phases=$observation.phases;operatorObservation=$observation.operatorObservation;
        physicalIdentity='NOT_BOUND';externalSuppression='NOT_DETERMINED';physicalReturn='NOT_DETERMINED';
        scope='External samples after observed process exit. Provider state, physical identity and return latency are not verified.'} | ConvertTo-Json -Depth 10
    return
}
Require (!!$LogZip) 'Off and game captures require a same-process LogZip.'
$native=& (Join-Path $offline 'Read-Win5MouseLog.ps1') -LogZip $LogZip | ConvertFrom-Json
Require ($native.exportExeMatches -eq $true -and $native.expectedCommit -ceq $package.commit -and
    $native.pid -eq $session.nativeProcess.pid -and [string]$native.writerProcessCreation100ns -ceq [string]$session.nativeProcess.birth) 'log-is-not-from-the-captured-process'
$op=Read-ExportOperation $LogZip
$exportTick=0L
Require ($op.schema -eq 1 -and $op.writerPid -eq $native.pid -and
    [string]$op.writerProcessCreation100ns -ceq [string]$native.writerProcessCreation100ns -and
    [long]::TryParse([string]$op.startedTickMs,[ref]$exportTick) -and $exportTick -ge $after.endTick) 'log-export-precedes-capture-end'
# UTC is used only for correlation. Refuse to place rows near an edge or when
# the sampled wall and monotonic clocks disagree appreciably across capture.
$offsetLow=[Math]::Min(($session.before.utcMs-$session.before.high),($session.after.utcMs-$session.after.high))
$offsetHigh=[Math]::Max(($session.before.utcMs-$session.before.low),($session.after.utcMs-$session.after.low))
$report=@{state='CLOCK_UNQUALIFIED';rows=@();knownOn=0;exclusiveClaimed=0;knownOff=0}
$gameReport=@{state='CLOCK_UNQUALIFIED';rows=@();confirmedGameYield=0}
$returnReport=@{state='CLOCK_UNQUALIFIED';rows=@();knownOn=0;exclusiveClaimed=0;knownOff=0}
$leaseReturn=@{state='CLOCK_UNQUALIFIED'}
if($offsetHigh-$offsetLow -le 100 -and $null -ne $native.timeZoneBiasMinutes -and
    [string]$native.timeZoneBiasMinutes -match '^-?[0-9]{1,4}$'){
    $bias=[int]$native.timeZoneBiasMinutes
    Require ([Math]::Abs($bias) -le 840) 'invalid-log-time-zone-bias'
    $rows=@(foreach($row in $native.mouseContexts){
        if($row.backend -cne $session.backend -or $row.mode -cne 'auto'){continue}
        $ms=Get-LogUtcMs $row.time $bias
        if($null -eq $ms){continue}
        @{utcMs=$ms;row=$row}
    })
    $report=Read-ProviderWindow $rows $auto $offsetLow $offsetHigh $gameScenario
    $report.state=if($report.exclusiveClaimed){'EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW'}
        elseif($report.knownOn){'ON_ROW_WITHOUT_EXCLUSIVE_CLAIM_IN_AUTO_WINDOW'}
        elseif($report.knownOff){'OFF_ROW_IN_AUTO_WINDOW'}
        else{'NO_KNOWN_PROVIDER_STATE_ROW_IN_AUTO_WINDOW'}
    if($gameScenario){
        $gameReport=Read-ProviderWindow $rows $observation.phases.'game-foreground' $offsetLow $offsetHigh $true
        $returnReport=Read-ProviderWindow $rows $observation.phases.'desktop-return' $offsetLow $offsetHigh $true
        $leaseReturn=if($session.backend -cne 'ymcc'){@{state='NOT_APPLICABLE'}}
            elseif(!$observation.leaseJoinCandidate){@{state='NO_MATCHED_RAW_COLLECTION'}}
            else{Read-LeaseReturn $LogZip $native $auto $observation.phases.'game-foreground' $observation.leaseJoinCandidate $bias $offsetLow $offsetHigh}
    }
}
$result=[ordered]@{status='SAME_PROCESS_CAPTURE_AND_LOG';commit=$package.commit;pid=$native.pid;provider=$report;
    xinput=$observation.xinput;rawInput=$observation.rawInput;rawCollections=$observation.rawCollections;
    operatorObservation=$observation.operatorObservation;physicalIdentity='NOT_BOUND';
    externalSuppression='NOT_DETERMINED';scope='Same process, on-disk EXE identity and window-level observations; not continuous provider state, gesture attribution or hardware isolation proof.'}
if($gameScenario){
    $result.scenario='game'
    $result.phases=$observation.phases
    $result.gameForeground=@{provider=$gameReport;xinput=$observation.gameForeground.xinput;rawInput=$observation.gameForeground.rawInput}
    $result.desktopReturn=@{provider=$returnReport;xinput=$observation.desktopReturn.xinput;rawInput=$observation.desktopReturn.rawInput}
    $result.leaseReturn=$leaseReturn
    $result.physicalReturn='NOT_DETERMINED'
}
$result | ConvertTo-Json -Depth 10
