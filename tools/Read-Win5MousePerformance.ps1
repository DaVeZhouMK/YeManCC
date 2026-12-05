#requires -Version 7.5
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$LogZip,
    [Parameter(Mandatory)][string]$PackageZip,
    [ValidateRange(0,[long]::MaxValue)][long]$CpuStartTick=0,
    [ValidateRange(0,[long]::MaxValue)][long]$CpuEndTick=0
)
$ErrorActionPreference='Stop'

function Read-Member($Zip,[string]$Name,[long]$Limit,[switch]$Optional) {
    $entries=@($Zip.Entries | Where-Object { $_.FullName.Replace('\','/') -ceq $Name })
    if(!$entries.Count -and $Optional){return}
    if($entries.Count -ne 1 -or $entries[0].Length -gt $Limit){throw "Invalid or missing ZIP member: $Name"}
    $entries[0]
}
function Read-Text($Entry) {
    $reader=[IO.StreamReader]::new($Entry.Open())
    try {$reader.ReadToEnd()} finally {$reader.Dispose()}
}
function Is-UInt($Value) {
    ($Value -is [long] -or $Value -is [int] -or $Value -is [uint64]) -and $Value -ge 0
}
function Read-FirstMove($Route,$Op,[long]$ExportTick) {
    if(!$Route -or !$Route.PSObject.Properties['firstExclusiveMove']){return 'NOT_IN_ARCHIVE'}
    $evidence=$Route.firstExclusiveMove
    $capture=$Route.capturedAtTickMs
    if($Route.schemaVersion -ne 2 -or !(Is-UInt $Route.writerPid) -or $Route.writerPid -ne $Op.writerPid -or
       [string]$Route.writerProcessCreation100ns -cne [string]$Op.writerProcessCreation100ns -or
       !(Is-UInt $capture) -or $capture -lt $ExportTick -or $evidence.schemaVersion -ne 1 -or
       $evidence.capacity -ne 16 -or $evidence.rows -isnot [array] -or $evidence.rows.Count -gt 16){
        throw 'First mouse submission identity or snapshot is not qualified.'
    }
    $samples=[Collections.Generic.List[object]]::new()
    $previous=0L
    foreach($row in $evidence.rows){
        foreach($key in @('requestTickMs','refreshProvedTickMs','feedArmedTickMs','frameTickMs','submittedTickMs')){
            if(!(Is-UInt $row.$key) -or !$row.$key){throw 'First mouse submission clock is not qualified.'}
        }
        if($row.requestTickMs -lt $previous -or $row.requestTickMs -gt $row.refreshProvedTickMs -or
           $row.refreshProvedTickMs -gt $row.feedArmedTickMs -or $row.feedArmedTickMs -gt $row.frameTickMs -or
           $row.frameTickMs -gt $row.submittedTickMs -or $row.submittedTickMs -gt $capture -or
           $row.api -cnotin @('SendInput','SetCursorPos')){throw 'First mouse submission order or API is not qualified.'}
        $previous=$row.submittedTickMs
        $samples.Add([ordered]@{requestTickMs=$row.requestTickMs;refreshProvedTickMs=$row.refreshProvedTickMs;
            feedArmedTickMs=$row.feedArmedTickMs;frameTickMs=$row.frameTickMs;submittedTickMs=$row.submittedTickMs;api=$row.api;
            requestToRefreshMs=($row.refreshProvedTickMs-$row.requestTickMs);refreshToArmMs=($row.feedArmedTickMs-$row.refreshProvedTickMs);
            armToFirstMovingFrameMs=($row.frameTickMs-$row.feedArmedTickMs);frameToSubmitMs=($row.submittedTickMs-$row.frameTickMs);
            requestToSubmitMs=($row.submittedTickMs-$row.requestTickMs);afterExportStarted=($row.submittedTickMs -gt $ExportTick)})
    }
    [ordered]@{status=if($samples.Count){'OBSERVED'}else{'NO_OBSERVED_OUTPUT'};
        scope='Win5 Auto cold exclusive feed. First accepted distinct-point submission, not cursor visibility or gesture-to-output time.';
        capturedAtTickMs=$capture;exportStartedTickMs=$ExportTick;capacity=$evidence.capacity;samples=$samples}
}
function Read-Event($Zip,[string[]]$Names,[string]$Name) {
    foreach($member in $Names){
        $entry=Read-Member $Zip $member 16MB -Optional
        if(!$entry){continue}
        $reader=[IO.StreamReader]::new($entry.Open())
        try {
            while($null -ne ($line=$reader.ReadLine())){
                if(!$line.Contains('"'+$Name+'"',[StringComparison]::Ordinal)){continue}
                $row=$line | ConvertFrom-Json -DateKind String
                if($row.event -ceq $Name){$row}
            }
        } finally {$reader.Dispose()}
    }
}

function Read-IsolationLifecycle($Rows) {
    $phases=@('before-hide','hide-wait','desktop-refresh-late-interface','config-cycle-accepted','before-return','config-returned')
    $selected=@($Rows | Where-Object {
        $_.family -ceq 'gpd' -and $_.desktopMouse -eq $true -and $_.desktopMouseBackend -ceq 'ymcc' -and
        (Is-UInt $_.edge) -and $_.edge -gt 0 -and (Is-UInt $_.producerPowerGeneration) -and
        $_.producerPowerGeneration -gt 0 -and $_.powerGeneration -eq $_.producerPowerGeneration -and $_.phase -cin $phases
    })
    $episodes=@(foreach($group in ($selected | Group-Object edge,producerPowerGeneration)){
        $times=@{}
        foreach($phase in ($group.Group | Group-Object phase)){
            if($phase.Count -ne 1){continue}
            $row=$phase.Group[0]
            if(($row.phase -ceq 'config-cycle-accepted' -and $row.cycleAccepted -ne $true) -or
               ($row.phase -ceq 'config-returned' -and $row.configurationReturned -ne $true)){continue}
            $value=[datetime]::MinValue
            if([datetime]::TryParseExact([string]$row.time,'yyyy-MM-ddTHH:mm:ss.fff',
                [Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$value)){
                $times[$row.phase]=$value
            }
        }
        $hide=$times['before-hide'];$proof=$times['config-cycle-accepted']
        $wait=$times['hide-wait'];$late=$times['desktop-refresh-late-interface']
        $returnBegin=$times['before-return'];$returnEnd=$times['config-returned']
        $hasHide=$hide -and $proof -and $hide -le $proof
        $hasReturn=$returnBegin -and $returnEnd -and $returnBegin -le $returnEnd
        if(!$hasHide -and !$hasReturn){continue}
        $hasWait=$hasHide -and $wait -and $hide -le $wait -and $wait -le $proof
        $hasLate=$hasHide -and $late -and $hide -le $late -and $late -le $proof
        if($hasWait -and $hasLate -and $late -lt $wait){$hasWait=$hasLate=$false}
        [ordered]@{edge=$group.Group[0].edge;powerGeneration=$group.Group[0].producerPowerGeneration;
            hideToProofMs=if($hasHide){($proof-$hide).TotalMilliseconds};
            hideToRefreshWaitMs=if($hasWait){($wait-$hide).TotalMilliseconds};
            refreshWaitToLateInterfaceMs=if($hasWait -and $hasLate){($late-$wait).TotalMilliseconds};
            lateInterfaceToProofMs=if($hasLate){($proof-$late).TotalMilliseconds};
            returnToConfigurationMs=if($hasReturn){($returnEnd-$returnBegin).TotalMilliseconds}}
    })
    [ordered]@{status=if($episodes.Count){'OBSERVED'}else{'NO_MATCHED_PHASES'};
        scope='Same-writer YMCC desktop isolation, same edge and power generation. Wall-clock log distances only; not helper runtime, cursor output, or physical return.';
        episodes=$episodes}
}

if(($CpuStartTick -or $CpuEndTick) -and $CpuEndTick -le $CpuStartTick){throw 'Invalid CPU tick interval.'}
$package=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $PackageZip).FullName)
try {
    $identity=Read-Text (Read-Member $package 'YeManCC/native-build-identity.json' 16KB) | ConvertFrom-Json
    $exe=Read-Member $package 'YeManCC/YeManCC.exe' 128MB
    $stream=$exe.Open()
    try {$exeHash=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash.ToLowerInvariant()} finally {$stream.Dispose()}
    if($identity.schema -cne 'ymcc.native-build-identity.v1' -or $identity.nativeBuildId -cnotmatch '^[a-f0-9]{64}$' -or
       $identity.nativeSha256 -cne $exeHash -or $identity.nativeBytes -ne $exe.Length){throw 'Package native identity mismatch.'}
} finally {$package.Dispose()}

$log=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $LogZip).FullName)
try {
    $manifest=(Read-Text (Read-Member $log 'YeManCC-export-manifest.txt' 1MB)) -split '\r?\n'
    $operations=@($manifest | Where-Object { $_.StartsWith('exportOperation=',[StringComparison]::Ordinal) })
    $disk=@($manifest | Where-Object { $_.StartsWith('nativeSha256=',[StringComparison]::Ordinal) })
    if($operations.Count -ne 1 -or $disk.Count -ne 1 -or $disk[0].Substring(13) -ine $exeHash){throw 'Log and package disk identities do not match.'}
    $op=$operations[0].Substring(16) | ConvertFrom-Json
    $availability=Read-Text (Read-Member $log 'log-export-availability.json' 4MB) | ConvertFrom-Json
    $marker=$availability.runningNativeBuild
    if($op.schema -ne 1 -or !(Is-UInt $op.writerPid) -or !$op.writerPid -or
       [string]$op.writerProcessCreation100ns -cnotmatch '^[1-9][0-9]{0,18}$' -or
       [string]$op.startedTickMs -cnotmatch '^[1-9][0-9]{0,17}$' -or !$marker.markerKnown -or $marker.schemaVersion -ne 1 -or
       $marker.compiledMarker -cne "YMCC-NATIVE-BUILD:v1:$($identity.nativeBuildId)" -or
       $marker.writerPid -ne $op.writerPid -or [string]$marker.writerProcessCreation100ns -cne [string]$op.writerProcessCreation100ns){
        throw 'Log does not identify the matching executing build and writer.'
    }
    function Same-Writer($Row) {
        $writer=$Row.writerPid ?? $Row.pid
        $writer -eq $op.writerPid -and ($null -eq $Row.pid -or $Row.pid -eq $writer) -and
            [string]$Row.writerProcessCreation100ns -ceq [string]$op.writerProcessCreation100ns
    }
    $lifecycleNames=@('native-lifecycle.log.1','native-lifecycle.log')
    $cycles=@(Read-Event $log $lifecycleNames 'mouse-mode-context' | Where-Object { Same-Writer $_ })
    $leaseRows=@(Read-Event $log $lifecycleNames 'native-foreground-isolation' | Where-Object { Same-Writer $_ })
    $elapsed=[Collections.Generic.List[object]]::new()
    $start=$null;$last=0L;$unpaired=0
    foreach($row in $cycles){
        if(!(Is-UInt $row.sequence) -or $row.sequence -le $last){throw 'Mouse context order is not qualified.'}
        $adjacent=$row.sequence -eq ($last+1)
        $last=$row.sequence
        $inScope=$row.backend -ceq 'ymcc' -and $row.mode -ceq 'auto' -and $row.policyReason -ceq 'desktop_foreground' -and
            $row.powerLifecycle -ceq 'ready' -and $row.requestedOn -eq $true -and $row.desktopIsolationTrialSupported -eq $true
        $pending=$inScope -and $row.desktopInputPending -eq $true -and $row.on -eq $false -and $null -ne $row.desktopIsolationRequestInput -and $row.desktopIsolationRequestInput -eq 0
        $claimed=$inScope -and $row.stateKnown -eq $true -and $row.on -eq $true -and $row.desktopIsolationRequestInput -eq 2
        if($start -and (!$adjacent -or $row.powerGeneration -ne $start.powerGeneration -or (!$pending -and !$claimed))){++$unpaired;$start=$null}
        if($pending -and !$start){$start=$row;continue}
        if(!$claimed -or !$start){continue}
        $begin=[datetime]::ParseExact($start.time,'yyyy-MM-ddTHH:mm:ss.fff',[Globalization.CultureInfo]::InvariantCulture)
        $end=[datetime]::ParseExact($row.time,'yyyy-MM-ddTHH:mm:ss.fff',[Globalization.CultureInfo]::InvariantCulture)
        if($end -ge $begin){$elapsed.Add([pscustomobject]@{pendingAt=$start.time;claimedAt=$row.time;ms=($end-$begin).TotalMilliseconds;firstSequence=$start.sequence;claimSequence=$row.sequence})}
        else{++$unpaired}
        $start=$null
    }
    if($start){++$unpaired}
    $exportTick=[long]$op.startedTickMs
    $limit=if($CpuEndTick){[Math]::Min($CpuEndTick,$exportTick)}else{$exportTick}
    $cpuRows=@(Read-Event $log @('virtual-gamepad.log.1','virtual-gamepad.log') 'input-idle-window' | Where-Object { Same-Writer $_ })
    $wall=0L;$cpu100ns=0D;$count=0;$discarded=0;$lastEnd=0L
    foreach($row in $cpuRows){
        $p=$row.nativeProcessCost
        if(!$p -or $p.cpuRateAvailable -ne $true -or $p.cpuStatus -cne 'observed' -or
           $p.schemaVersion -ne 1 -or $p.cpuCounterSource -cne 'GetProcessTimes' -or $p.cpuCounterUnit -cne '100ns' -or
           $p.pid -ne $op.writerPid -or [string]$p.processCreation100ns -cne [string]$op.writerProcessCreation100ns -or
           !(Is-UInt $p.intervalBeginTick) -or !(Is-UInt $p.sampleTick) -or !(Is-UInt $p.intervalMs) -or
           !(Is-UInt $p.kernelDelta100ns) -or !(Is-UInt $p.userDelta100ns) -or
           $p.intervalMs -le 0 -or $p.intervalMs -gt 3000 -or $p.sampleTick-$p.intervalBeginTick -ne $p.intervalMs -or
           $p.intervalBeginTick -lt $CpuStartTick -or $p.sampleTick -gt $limit){++$discarded;continue}
        if($p.intervalBeginTick -lt $lastEnd){throw 'CPU sample intervals overlap or are out of order.'}
        $lastEnd=$p.sampleTick
        $wall+=$p.intervalMs;$cpu100ns+=([decimal]$p.kernelDelta100ns+[decimal]$p.userDelta100ns);++$count
    }
    $summary=$elapsed | Measure-Object -Property ms -Minimum -Maximum -Average
    [ordered]@{status='MATCHED_BUILD_LOG';nativeBuildId=$identity.nativeBuildId;nativeSha256=$exeHash;
        writerPid=$op.writerPid;writerProcessCreation100ns=[string]$op.writerProcessCreation100ns;exportOperation=$op.id;
        acquisition=[ordered]@{scope='Auto: first observed pending row to first exclusive provider claimed row. Wall-clock log timing, not a gesture, complete isolation, or first mouse output.';
            completed=$elapsed.Count;unpairedPending=$unpaired;minMs=$summary.Minimum;maxMs=$summary.Maximum;meanMs=$summary.Average;episodes=$elapsed};
        isolationLifecycle=(Read-IsolationLifecycle $leaseRows);
        firstMouseOutput=(Read-FirstMove $availability.desktopMouseRouteEvidence $op $exportTick);
        cpu=[ordered]@{scope='Whole Native process only. Selected diagnostic intervals; not mouse-only, coverage outside samples unknown.';
            selectedStartTick=$CpuStartTick;selectedEndTick=$limit;samples=$count;excluded=$discarded;coveredMs=$wall;
            msPerSec=if($wall){[double]($cpu100ns/(10*$wall))}else{$null}}} | ConvertTo-Json -Depth 7
} finally {$log.Dispose()}
