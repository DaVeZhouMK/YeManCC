[CmdletBinding(DefaultParameterSetName='Capture')]
param(
    [Parameter(Mandatory, ParameterSetName='Capture')][ValidateSet('ymcc','joyxoff')][string]$Backend,
    [Parameter(ParameterSetName='Capture')][ValidateRange(30,180)][int]$Duration=120,
    [Parameter(ParameterSetName='Capture')][int]$NativeProcessId,
    [Parameter(ParameterSetName='Capture')][string]$OutputRoot=$env:TEMP,
    [Parameter(ParameterSetName='Capture')][switch]$ExitCheck,
    [Parameter(ParameterSetName='Capture')][switch]$GameCheck,
    [Parameter(ParameterSetName='Capture')][switch]$HandoffCheck,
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
function Read-ProviderWindow($Rows,[long]$Start,[long]$End,[long]$OffsetLow,[long]$OffsetHigh){
    $matched=@(foreach($item in $Rows){
        if($item.utcMs-$OffsetHigh -ge $Start+32 -and $item.utcMs-$OffsetLow -lt $End-32){$item}
    })
    $on=@($matched | Where-Object {$_.row.stateKnown -eq $true -and $_.row.on -eq $true})
    $off=@($matched | Where-Object {$_.row.stateKnown -eq $true -and $_.row.on -eq $false})
    $claims=@($on | Where-Object {$_.row.desktopIsolationTrialSupported -eq $true -and $_.row.desktopIsolationRequestInput -eq 2})
    $firstClaim=$claims | Sort-Object utcMs | Select-Object -First 1
    @{
        state='CLOCK_QUALIFIED';rows=@($matched | ForEach-Object row);knownOn=$on.Count;knownOff=$off.Count;
        exclusiveClaimed=$claims.Count;
        firstClaimLatestTick=if($firstClaim){$firstClaim.utcMs-$OffsetLow+32};
        confirmedGameYield=@($off | Where-Object {$_.row.policyReason -ceq 'game_foreground'}).Count
    }
}

function Read-PriorMouseProviderRow($Rows,$Provider,[long]$Start,[long]$Tick,[long]$OffsetLow,[long]$OffsetHigh){
    if(!$Tick){return @{state='NO_RECORD_IN_GESTURE_WINDOW'}}
    if($Provider.state -ceq 'CLOCK_UNQUALIFIED'){return @{state='CLOCK_UNQUALIFIED'}}
    $prior=$null
    $tied=$false
    foreach($item in $Rows){
        $low=$item.utcMs-$OffsetHigh-32
        $high=$item.utcMs-$OffsetLow+32
        if($high -lt $Start -or $low -gt $Tick){continue}
        if(!$prior -or $item.utcMs -gt $prior.utcMs){
            $prior=$item; $earliest=$low; $latest=$high; $tied=$false
        }elseif($item.utcMs -eq $prior.utcMs){$tied=$true}
    }
    if(!$prior){return @{state='NO_PRIOR_PROVIDER_ROW'}}
    # Do not step back over a row that could have preceded the sample.
    if($tied -or $earliest -lt $Start -or $latest -ge $Tick){return @{state='ORDER_UNQUALIFIED'}}
    $row=$prior.row
    $state=if($row.backend -cne 'ymcc'){'OTHER_BACKEND_OBSERVED'}
        elseif($row.stateKnown -isnot [bool] -or !$row.stateKnown -or $row.on -isnot [bool]){'UNKNOWN_OBSERVED'}
        elseif(!$row.on){'OFF_OBSERVED'}
        elseif($row.desktopIsolationTrialSupported -eq $true -and $row.desktopIsolationRequestInput -eq 2){'EXCLUSIVE_ON_OBSERVED'}
        else{'ON_WITHOUT_EXCLUSIVE_CLAIM_OBSERVED'}
    @{state=$state;sequence=$row.sequence;backend=$row.backend;mode=$row.mode;
        policyReason=$row.policyReason;latestPossibleTick=$latest}
}

function Test-YmccAutoClaimDuringGesture($Rows,$Provider,$Window,[long]$Start,[long]$OffsetLow,[long]$OffsetHigh){
    $atStart=Read-PriorMouseProviderRow $Rows $Provider $Start $Window.startTick $OffsetLow $OffsetHigh
    if($atStart.state -cne 'EXCLUSIVE_ON_OBSERVED' -or $atStart.mode -cne 'auto'){return $false}
    foreach($item in $Rows){
        # Include uncertain edges and all modes/backends, unlike the stage counters.
        if($item.utcMs-$OffsetHigh-32 -ge $Window.endTick -or $item.utcMs-$OffsetLow+32 -lt $Window.startTick){continue}
        $row=$item.row
        if($row.backend -cne 'ymcc' -or $row.mode -cne 'auto' -or $row.stateKnown -isnot [bool] -or !$row.stateKnown -or
            $row.on -isnot [bool] -or !$row.on -or $row.desktopIsolationTrialSupported -ne $true -or
            $row.desktopIsolationRequestInput -ne 2){return $false}
    }
    $true
}

function Read-DesktopExternalInput($Window,$Provider,$Before,$After,[bool]$SameCollection,
    $Rows,[long]$Start,[long]$OffsetLow,[long]$OffsetHigh){
    $claim=$Provider.firstClaimLatestTick
    $x=$Window.xinput.lastActiveRecordTick
    $raw=$Window.rawInput.lastReportTick
    $carried=!!$Window.xinput.carriedActiveSlots.Count
    $controls=$SameCollection -and $Before.xinput.gestureSlots.Count -eq 1 -and $After.xinput.gestureSlots.Count -eq 1 -and
        $Before.xinput.activeRecordSlots.Count -eq 1 -and $After.xinput.activeRecordSlots.Count -eq 1
    $state=if($null -eq $claim){'NO_CLOCK_QUALIFIED_CLAIM'}
        elseif($x -gt $claim -or $raw -gt $claim){'EXTERNAL_RECORD_AFTER_CLAIM'}
        elseif($x -or $raw -or $carried){'ACTIVITY_WITHOUT_ORDERED_POST_CLAIM_RECORD'}
        elseif(!$controls){'NO_MATCHED_INPUT_CONTROLS'}
        elseif($claim -ge $Window.startTick){'CLAIM_OBSERVED_DURING_GESTURE_WINDOW'}
        elseif($Provider.knownOff){'OFF_ALSO_OBSERVED'}
        elseif(!(Test-YmccAutoClaimDuringGesture $Rows $Provider $Window $Start $OffsetLow $OffsetHigh)){'DESKTOP_PROVIDER_STATE_UNQUALIFIED'}
        else{'NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW'}
    @{state=$state;firstClaimLatestTick=$claim;lastActiveXInputRecordTick=$x;lastRawReportTick=$raw;
        carriedXInputState=$carried;matchedInputControls=$controls;
        lastRawReportPriorProvider=Read-PriorMouseProviderRow $Rows $Provider $Start $raw $OffsetLow $OffsetHigh;
        lastActiveXInputPriorProvider=Read-PriorMouseProviderRow $Rows $Provider $Start $x $OffsetLow $OffsetHigh}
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

function Read-DesktopLeaseRows($Path,$Native,[int]$Bias,[long]$OffsetLow,[long]$OffsetHigh){
    $leases=[Collections.Generic.List[object]]::new()
    $diagnostics=[Collections.Generic.List[object]]::new()
    $diagnosticsQualified=$true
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
                        $line -cnotmatch '"phase"\s*:\s*"(config-cycle-accepted|config-returned|restore-refresh-unverified)"'){continue}
                    $leaseLine=$line -cmatch '"phase"\s*:\s*"(config-cycle-accepted|config-returned)"'
                    try {$row=ConvertFrom-Json -InputObject $line -ErrorAction Stop} catch {
                        if($leaseLine){return @{state='LOG_UNQUALIFIED'}}
                        $diagnosticsQualified=$false
                        continue
                    }
                    if($row.event -cne 'native-foreground-isolation' -or $row.pid -ne $Native.pid -or
                        [string]$row.writerProcessCreation100ns -cne [string]$Native.writerProcessCreation100ns -or
                        $row.family -cne 'gpd' -or $row.desktopMouse -isnot [bool] -or !$row.desktopMouse -or
                        $row.desktopMouseBackend -cne 'ymcc'){continue}
                    $ms=Get-LogUtcMs $row.time $Bias
                    if($row.phase -ceq 'restore-refresh-unverified'){
                        if($null -eq $ms){$diagnosticsQualified=$false;continue}
                        $diagnostics.Add(@{blocker=$row.admissionBlocker;low=$ms-$OffsetHigh-32;high=$ms-$OffsetLow+32})
                        continue
                    }
                    if($row.phase -cnotin @('config-cycle-accepted','config-returned')){continue}
                    if($null -eq $ms){return @{state='LOG_UNQUALIFIED'}}
                    $leases.Add(@{row=$row;low=$ms-$OffsetHigh-32;high=$ms-$OffsetLow+32})
                }
            } finally {$reader.Dispose()}
        }
    } finally {$zip.Dispose()}
    @{state='LEASE_ROWS_READ';rows=$leases;diagnostics=$diagnostics;diagnosticsQualified=$diagnosticsQualified}
}

function Select-LeaseWindow($Rows,[long]$Start,[long]$End){
    $overlap=@($Rows | Where-Object {$_.high -ge $Start -and $_.low -lt $End})
    if(@($overlap | Where-Object {$_.low -lt $Start -or $_.high -ge $End}).Count){
        return @{state='LEASE_TIME_AMBIGUOUS'}
    }
    @{state='LEASE_ROWS_READ';rows=$overlap}
}

function Read-ReturnPlanDiagnostics($Leases,[long]$Start,[long]$End){
    if($Leases.state -cne 'LEASE_ROWS_READ' -or !$Leases.diagnosticsQualified){return @{state='LOG_UNQUALIFIED'}}
    $window=Select-LeaseWindow $Leases.diagnostics $Start $End
    if($window.state -cne 'LEASE_ROWS_READ'){return @{state='DIAGNOSTIC_TIME_AMBIGUOUS'}}
    $counts=[ordered]@{
        'return-inventory-incomplete'=0
        'return-no-admitted-target'=0
        'return-no-admitted-xusb'=0
        'return-target-limit-exceeded'=0
    }
    $unclassified=0
    foreach($receipt in $window.rows){
        $blocker=$receipt.blocker
        if($blocker -is [string] -and $blocker -cin $counts.Keys){$counts[$blocker]++}
        else{$unclassified++}
    }
    $state=if($window.rows.Count){'UNVERIFIED_REFRESH_RECEIPTS_OBSERVED'}else{'NO_UNVERIFIED_REFRESH_RECEIPT_OBSERVED'}
    @{state=$state;blockers=$counts;unclassifiedReceipts=$unclassified}
}

function Test-LeasePair($a,$b,[string]$Instance){
    if(!(Is-Unsigned $a.edge) -or !$a.edge -or $a.edge -ne $b.edge -or
        !(Is-Unsigned $a.producerPowerGeneration) -or $a.producerPowerGeneration -ne $b.producerPowerGeneration -or
        $a.powerGeneration -ne $a.producerPowerGeneration -or $b.powerGeneration -ne $b.producerPowerGeneration -or
        !$a.sourceRoot -or !$b.sourceRoot -or ![string]::Equals($a.sourceRoot,$b.sourceRoot,[StringComparison]::OrdinalIgnoreCase)){
        return 'LEASE_IDENTITY_UNQUALIFIED'
    }
    foreach($row in @($a,$b)){
        if(@($row.ownedPaths | Where-Object {[string]::Equals($_,$Instance,[StringComparison]::OrdinalIgnoreCase)}).Count -ne 1){
            return 'COLLECTION_NOT_IN_LEASE'
        }
    }
    $hidden=$a.hiddenConfigurationEvidence; $returned=$b.returnConfigurationEvidence
    if($a.cycleAccepted -isnot [bool] -or !$a.cycleAccepted -or $b.configurationReturned -isnot [bool] -or !$b.configurationReturned -or
        $hidden.schema -ne 1 -or $hidden.snapshotRead -isnot [bool] -or !$hidden.snapshotRead -or
        $hidden.selectedConfiguration -cne 'hidden-from-unlisted-readers' -or
        $returned.schema -ne 1 -or $returned.snapshotRead -isnot [bool] -or !$returned.snapshotRead -or
        $returned.selectedPathsComplete -isnot [bool] -or !$returned.selectedPathsComplete -or
        $returned.selectedConfiguration -cne 'no-filter-for-selected-paths' -or $returned.ownedEntriesCurrentlyAbsent -cne 'yes'){
        return 'LEASE_CONFIGURATION_UNQUALIFIED'
    }
    'LEASE_PAIR_MATCHED'
}

function Read-LeaseReturn($Rows,$Before,$Auto,$After,[long]$ReturnStart,$Candidate){
    $window=Select-LeaseWindow $Rows $Before.endTick $After.endTick
    if($window.state -cne 'LEASE_ROWS_READ'){return $window}
    $on=@($window.rows | Where-Object {$_.row.phase -ceq 'config-cycle-accepted'})
    $off=@($window.rows | Where-Object {$_.row.phase -ceq 'config-returned'})
    if($on.Count -ne 1 -or $off.Count -ne 1){return @{state='NO_UNIQUE_LEASE_PAIR'}}
    if($on[0].high -ge $Auto.endTick -or $off[0].low -lt $ReturnStart -or $off[0].high -ge $Candidate.lastChangedTick){
        return @{state='LEASE_OR_RAW_ORDER_UNQUALIFIED'}
    }
    $a=$on[0].row
    $match=Test-LeasePair $a $off[0].row $Candidate.instanceId
    if($match -cne 'LEASE_PAIR_MATCHED'){return @{state=$match}}
    @{state='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT';edge=$a.edge;powerGeneration=$a.producerPowerGeneration;
        returnLatestPossibleTick=$off[0].high;lastChangedReportTick=$Candidate.lastChangedTick}
}

function Read-LeaseRoundTrip($Rows,$Before,$Auto,$Game,$Desktop,$After,$Candidate){
    if(!$Candidate.finalChangedTick){return @{state='NO_MATCHED_FINAL_RAW_COLLECTION'}}
    # Switching Auto and Off happens before acknowledging the prompt. For
    # game and Explorer focus, the prompt instead precedes the focus change.
    $windows=@(
        @{start=$Before.endTick;end=$Auto.endTick;phase='config-cycle-accepted'},
        @{start=$Game.modeAcknowledgedTick;end=$Game.endTick;phase='config-returned'},
        @{start=$Desktop.modeAcknowledgedTick;end=$Desktop.endTick;phase='config-cycle-accepted'},
        @{start=$Desktop.endTick;end=$After.endTick;phase='config-returned'}
    )
    $interval=Select-LeaseWindow $Rows $Before.endTick $After.endTick
    if($interval.state -cne 'LEASE_ROWS_READ'){return $interval}
    $orderedRows=[Collections.Generic.List[object]]::new()
    foreach($bounds in $windows){
        $part=Select-LeaseWindow $interval.rows $bounds.start $bounds.end
        if($part.state -cne 'LEASE_ROWS_READ'){return $part}
        if($part.rows.Count -ne 1 -or $part.rows[0].row.phase -cne $bounds.phase){return @{state='NO_UNIQUE_ROUND_TRIP'}}
        $orderedRows.Add($part.rows[0])
    }
    if($interval.rows.Count -ne $orderedRows.Count){return @{state='NO_UNIQUE_ROUND_TRIP'}}
    for($i=0;$i -lt 4;$i+=2){
        $match=Test-LeasePair $orderedRows[$i].row $orderedRows[$i+1].row $Candidate.instanceId
        if($match -cne 'LEASE_PAIR_MATCHED'){return @{state=$match}}
    }
    $a=$orderedRows[0].row; $b=$orderedRows[2].row
    if($a.edge -ge $b.edge -or $a.producerPowerGeneration -ne $b.producerPowerGeneration -or
        ![string]::Equals($a.sourceRoot,$b.sourceRoot,[StringComparison]::OrdinalIgnoreCase)){
        return @{state='LEASE_IDENTITY_UNQUALIFIED'}
    }
    if($orderedRows[1].high -ge $Candidate.lastChangedTick -or $orderedRows[3].high -ge $Candidate.finalChangedTick){
        return @{state='LEASE_OR_RAW_ORDER_UNQUALIFIED'}
    }
    @{state='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS';firstEdge=$a.edge;secondEdge=$b.edge;
        powerGeneration=$a.producerPowerGeneration;gameReturnLatestPossibleTick=$orderedRows[1].high;
        gameLastChangedReportTick=$Candidate.lastChangedTick;finalReturnLatestPossibleTick=$orderedRows[3].high;
        finalLastChangedReportTick=$Candidate.finalChangedTick}
}

function Read-GameYieldAndReturn($Lease,$Rows,$Provider,$Game,[long]$OffsetLow,[long]$OffsetHigh){
    if($Lease.state -ceq 'NOT_APPLICABLE'){return @{state='NOT_APPLICABLE'}}
    if($Lease.state -cne 'MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT'){
        return @{state='NO_MATCHED_LEASE_RETURN';leaseReturnState=$Lease.state}
    }
    $tick=$Lease.lastChangedReportTick
    $prior=Read-PriorMouseProviderRow $Rows $Provider $Game.modeAcknowledgedTick $tick $OffsetLow $OffsetHigh
    $state=if($prior.state -ceq 'OFF_OBSERVED' -and $prior.mode -ceq 'auto' -and $prior.policyReason -ceq 'game_foreground'){
        'MATCHED_GAME_YIELD_AND_RETURN_BEFORE_RAW_REPORT'
    }else{'NO_GAME_YIELD_OBSERVED_BEFORE_REPORT'}
    @{state=$state;returnLatestPossibleTick=$Lease.returnLatestPossibleTick;lastChangedReportTick=$tick;priorProvider=$prior}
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
    Require (@($ExitCheck,$GameCheck,$HandoffCheck).Where({$_}).Count -le 1) 'ExitCheck, GameCheck and HandoffCheck are separate scenarios.'
    Require (!$ExitCheck -or ($Backend -ceq 'ymcc' -and $Duration -ge 60)) 'ExitCheck requires YMCC and at least 60 seconds.'
    Require (!$HandoffCheck -or $Backend -ceq 'ymcc') 'HandoffCheck starts with the YMCC backend.'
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
        if($HandoffCheck){$captureArgs.HandoffCheck=$true}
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
            if($HandoffCheck){
                Require ($phases.scenario -ceq 'handoff') 'handoff-capture-scenario-mismatch'
                $session.schema=4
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
$handoffScenario=$session.schema -eq 4
Require ($session.schema -in @(1,2,3,4) -and $session.nativeBuildId -ceq $package.nativeBuildId -and $session.commit -ceq $package.commit -and
    $session.capture -cmatch '^ymcc-cross-(ymcc|joyxoff)-[a-f0-9]{32}$' -and $session.backend -cin @('ymcc','joyxoff') -and
    (Is-Unsigned $session.nativeProcess.pid) -and $session.nativeProcess.pid -gt 0 -and
    [string]$session.nativeProcess.birth -cmatch '^[1-9][0-9]{0,18}$' -and !!$session.nativeProcess.path -and
    $session.nativeProcess.exeSha256 -eq $hash -and
    (!$handoffScenario -or $session.backend -ceq 'ymcc') -and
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
$finalPhase=if($exitScenario){'after-exit'}elseif($handoffScenario){'after-handoff'}else{'after-off'}
$after=$observation.phases.$finalPhase
Require (($observation.scenario -ceq 'exit') -eq $exitScenario -and
    ($observation.scenario -ceq 'game') -eq $gameScenario -and
    ($observation.scenario -ceq 'handoff') -eq $handoffScenario) 'session-crossing-scenario-mismatch'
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
Require (!!$LogZip) 'This capture requires a same-process LogZip.'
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
$leaseRoundTrip=$leaseReturn
$gameYieldAndReturn=$leaseReturn
$joyReport=$report
$returnPlanDiagnostics=[ordered]@{}
if($session.backend -ceq 'ymcc'){
    if($gameScenario){
        $returnPlanDiagnostics.gameForeground=@{state='CLOCK_UNQUALIFIED'}
        $returnPlanDiagnostics.desktopReturn=@{state='CLOCK_UNQUALIFIED'}
    }
    if($handoffScenario){$returnPlanDiagnostics.afterHandoff=@{state='CLOCK_UNQUALIFIED'}}
}
if($offsetHigh-$offsetLow -le 100 -and $null -ne $native.timeZoneBiasMinutes -and
    [string]$native.timeZoneBiasMinutes -match '^-?[0-9]{1,4}$'){
    $bias=[int]$native.timeZoneBiasMinutes
    Require ([Math]::Abs($bias) -le 840) 'invalid-log-time-zone-bias'
    $contextRows=@(foreach($row in $native.mouseContexts){
        $ms=Get-LogUtcMs $row.time $bias
        if($null -eq $ms){continue}
        @{utcMs=$ms;row=$row}
    })
    $autoRows=@($contextRows | Where-Object {$_.row.mode -ceq 'auto'})
    $rows=@($autoRows | Where-Object {$_.row.backend -ceq $session.backend})
    # The Auto prompt is acknowledged after the switch. Only game and return
    # prompts are acknowledged before the foreground transition.
    $autoStart=if($gameScenario -or $handoffScenario){$before.endTick}else{$auto.startTick}
    $report=Read-ProviderWindow $rows $autoStart $auto.endTick $offsetLow $offsetHigh
    $report.state=if($report.exclusiveClaimed){'EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW'}
        elseif($report.knownOn){'ON_ROW_WITHOUT_EXCLUSIVE_CLAIM_IN_AUTO_WINDOW'}
        elseif($report.knownOff){'OFF_ROW_IN_AUTO_WINDOW'}
        else{'NO_KNOWN_PROVIDER_STATE_ROW_IN_AUTO_WINDOW'}
    if($returnPlanDiagnostics.Count){$leases=Read-DesktopLeaseRows $LogZip $native $bias $offsetLow $offsetHigh}
    if($gameScenario){
        $game=$observation.phases.'game-foreground'
        $desktop=$observation.phases.'desktop-return'
        $gameReport=Read-ProviderWindow $rows $game.modeAcknowledgedTick $game.endTick $offsetLow $offsetHigh
        $returnReport=Read-ProviderWindow $rows $desktop.modeAcknowledgedTick $desktop.endTick $offsetLow $offsetHigh
        if($session.backend -ceq 'ymcc'){
            $returnPlanDiagnostics.gameForeground=Read-ReturnPlanDiagnostics $leases $game.modeAcknowledgedTick $game.endTick
            $returnPlanDiagnostics.desktopReturn=Read-ReturnPlanDiagnostics $leases $desktop.modeAcknowledgedTick $desktop.endTick
        }
        if($session.backend -cne 'ymcc'){$leaseReturn=$leaseRoundTrip=@{state='NOT_APPLICABLE'}}
        elseif(!$observation.leaseJoinCandidate){$leaseReturn=$leaseRoundTrip=@{state='NO_MATCHED_RAW_COLLECTION'}}
        else{
            if($leases.state -cne 'LEASE_ROWS_READ'){$leaseReturn=$leaseRoundTrip=$leases}
            else{
                $leaseReturn=Read-LeaseReturn $leases.rows $before $auto $game $game.modeAcknowledgedTick $observation.leaseJoinCandidate
                $leaseRoundTrip=Read-LeaseRoundTrip $leases.rows $before $auto $game $desktop $after $observation.leaseJoinCandidate
            }
        }
        $gameYieldAndReturn=Read-GameYieldAndReturn $leaseReturn $contextRows $gameReport $game $offsetLow $offsetHigh
    }
    if($handoffScenario){
        $joyRows=@($autoRows | Where-Object {$_.row.backend -ceq 'joyxoff'})
        $joyReport=Read-ProviderWindow $joyRows $auto.endTick $after.endTick $offsetLow $offsetHigh
        $returnPlanDiagnostics.afterHandoff=Read-ReturnPlanDiagnostics $leases $auto.endTick $after.endTick
        if(!$observation.leaseJoinCandidate){$leaseReturn=@{state='NO_MATCHED_RAW_COLLECTION'}}
        else{
            $leaseReturn=if($leases.state -cne 'LEASE_ROWS_READ'){$leases}else{
                # Opening YMCC to switch can release the lease before the selection is saved.
                Read-LeaseReturn $leases.rows $before $auto $after $auto.endTick $observation.leaseJoinCandidate
            }
        }
    }
}
$result=[ordered]@{status='SAME_PROCESS_CAPTURE_AND_LOG';commit=$package.commit;pid=$native.pid;provider=$report;
    xinput=$observation.xinput;rawInput=$observation.rawInput;rawCollections=$observation.rawCollections;
    operatorObservation=$observation.operatorObservation;physicalIdentity='NOT_BOUND';
    externalSuppression='NOT_DETERMINED';scope='Same process, on-disk EXE identity and window-level observations; not continuous provider state, gesture attribution or hardware isolation proof.'}
if($gameScenario){
    $result.scenario='game'
    $result.phases=$observation.phases
    $result.gameForeground=@{provider=$gameReport;xinput=$observation.gameForeground.xinput;rawInput=$observation.gameForeground.rawInput;
        yieldAndReturn=$gameYieldAndReturn}
    $result.desktopReturn=@{provider=$returnReport;xinput=$observation.desktopReturn.xinput;rawInput=$observation.desktopReturn.rawInput}
    $result.leaseReturn=$leaseReturn
    $result.leaseRoundTrip=$leaseRoundTrip
    $result.physicalReturn='NOT_DETERMINED'
}
if($handoffScenario){
    $result.scenario='handoff'
    $result.phases=$observation.phases
    $result.afterHandoff=@{provider=$joyReport;xinput=$after.xinput;rawInput=$after.rawInput}
    $result.leaseReturn=$leaseReturn
    $result.physicalReturn='NOT_DETERMINED'
    $result.scope='Operator-marked backend handoff. Raw Input may verify a Windows collection after returned configuration; it does not prove use by JoyXoff or bind the XInput slot.'
}
if(($gameScenario -or $handoffScenario) -and $session.backend -ceq 'ymcc'){
    $result.returnPlanDiagnostics=$returnPlanDiagnostics
    $sameCollection=$observation.rawCollections.phases.$finalPhase.comparedToBeforeOff -ceq 'SAME_WINDOWS_COLLECTION_OBSERVED'
    $result.desktopExternalInput=[ordered]@{
        initial=Read-DesktopExternalInput $auto $report $before $after $sameCollection $contextRows $autoStart $offsetLow $offsetHigh
    }
    if($gameScenario){
        $result.desktopExternalInput.returned=Read-DesktopExternalInput $desktop $returnReport $before $after $sameCollection `
            $contextRows $desktop.modeAcknowledgedTick $offsetLow $offsetHigh
    }
}
$result | ConvertTo-Json -Depth 10
