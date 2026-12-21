#requires -Version 7.5
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$LogZip,
    [Parameter(Mandatory)][string]$PackageZip,
    [ValidateRange(0,[long]::MaxValue)][long]$CpuStartTick=0,
    [ValidateRange(0,[long]::MaxValue)][long]$CpuEndTick=0,
    [ValidateRange(1,[long]::MaxValue)][long]$InputPowerGeneration,
    [ValidateRange(1,[long]::MaxValue)][long]$MouseContextPowerGeneration,
    [switch]$IncludeRouteCounters,
    [switch]$IncludeFseRecovery,
    [switch]$IncludeSummonRecovery,
    [switch]$IncludeExternalGapRecovery,
    [switch]$IncludeExactRequests,
    [switch]$IncludeEarlyTopologyRecovery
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
function Test-ProcessCpuCounterMetadata($Row,$Cost) {
    if(!$Cost.PSObject.Properties['counterMetadataV1']){
        return $Cost.cpuCounterSource -ceq 'GetProcessTimes' -and $Cost.cpuCounterUnit -ceq '100ns'
    }
    # Match compactObservedCounterMetadata and the ordinary AI log reader.
    foreach($version in @($Row.scopeSchema,$Row.processCostScopeSchema,$Cost.counterMetadataV1,$Cost.schemaVersion)){
        if(!(Is-UInt $version) -or $version -ne 1){return $false}
    }
    foreach($name in 'cpuCounterSource','cpuCounterUnit','memorySource','cpuError','win32Error','memoryError'){
        if($Cost.PSObject.Properties[$name]){return $false}
    }
    foreach($flag in @($Cost.cpuRateAvailable,$Cost.cpuCounterAvailable,$Cost.memoryAvailable)){
        if($flag -isnot [bool] -or !$flag){return $false}
    }
    (Is-UInt $Cost.pid) -and $Cost.pid -gt 0 -and
        (Is-UInt $Cost.processCreation100ns) -and $Cost.processCreation100ns -gt 0
}
function Match-FirstMoveClaim($Move,$Op,[long]$ExportTick,$Contexts,[string]$RequestMode) {
    if($Move.submittedTickMs -gt $ExportTick){return [ordered]@{status='SUBMISSION_AFTER_EXPORT_STARTED'}}
    $matched=$null
    $agreeing=0
    $conflicts=0
    $policyReason=if($RequestMode -ceq 'on'){'manual_on'}else{'desktop_foreground'}
    foreach($entry in $Contexts){
        $row=$entry.row
        $started=$row.desktopIsolationRequestStartedTick
        if(!(Is-UInt $row.pid) -or $row.pid -ne $Op.writerPid -or
           $row.backend -cne 'ymcc' -or $row.mode -cne $RequestMode -or $row.policyReason -cne $policyReason -or
           $row.powerLifecycle -cne 'ready' -or !(Is-UInt $row.desktopIsolationRequestInput) -or $row.desktopIsolationRequestInput -ne 2 -or
           !(Is-UInt $started) -or $started -ne $Move.requestTickMs){continue}

        $power=$row.desktopIsolationRequestPower
        $refresh=$row.desktopIsolationRefreshTick
        $valid=(Is-UInt $power) -and $power -gt 0 -and (Is-UInt $row.powerGeneration) -and $row.powerGeneration -eq $power -and
            (Is-UInt $refresh) -and $refresh -eq $Move.refreshProvedTickMs -and
            (!$Move.PSObject.Properties['requestPowerGeneration'] -or $Move.requestPowerGeneration -eq $power)
        foreach($key in 'producerPowerGeneration','observedPowerGeneration'){
            if($row.PSObject.Properties[$key] -and (!(Is-UInt $row.$key) -or $row.$key -ne $power)){$valid=$false}
        }
        foreach($key in 'requestedOn','on','stateKnown','desktopIsolationTrialSupported'){
            if($row.$key -isnot [bool] -or !$row.$key){$valid=$false}
        }
        if(!$valid -or ($matched -and $matched.powerGeneration -ne $power)){++$conflicts;continue}
        if(!$matched){
            $matched=[ordered]@{status='MATCHED';powerGeneration=$power;firstClaimSequence=$row.sequence;
                member=$entry.member;line=$entry.line}
        }
        ++$agreeing
    }
    if(!$matched){return [ordered]@{status=if($conflicts){'UNQUALIFIED_CLAIM'}else{'NO_EXACT_CLAIM'}}}
    if($conflicts){return [ordered]@{status='AMBIGUOUS_CLAIM'}}
    $matched['agreeingRows']=$agreeing
    $matched
}
function Read-FirstMove($Route,$Op,[long]$ExportTick,$Contexts) {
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
        $requestMode='auto'
        if($row.PSObject.Properties['requestMode']){
            if($row.requestMode -isnot [string] -or $row.requestMode -cnotin @('auto','on')){
                throw 'First mouse submission request mode is not qualified.'
            }
            $requestMode=$row.requestMode
        }
        $hasRequestPower=$null -ne $row.PSObject.Properties['requestPowerGeneration']
        if($hasRequestPower -and (!(Is-UInt $row.requestPowerGeneration) -or !$row.requestPowerGeneration)){
            throw 'First mouse submission request power is not qualified.'
        }
        if($row.requestTickMs -lt $previous -or $row.requestTickMs -gt $row.refreshProvedTickMs -or
           $row.refreshProvedTickMs -gt $row.feedArmedTickMs -or $row.feedArmedTickMs -gt $row.frameTickMs -or
           $row.frameTickMs -gt $row.submittedTickMs -or $row.submittedTickMs -gt $capture -or
           $row.api -cnotin @('SendInput','SetCursorPos')){throw 'First mouse submission order or API is not qualified.'}
        $previous=$row.submittedTickMs
        $sample=[ordered]@{requestTickMs=$row.requestTickMs;refreshProvedTickMs=$row.refreshProvedTickMs;
            feedArmedTickMs=$row.feedArmedTickMs;frameTickMs=$row.frameTickMs;submittedTickMs=$row.submittedTickMs;api=$row.api;
            requestToRefreshMs=($row.refreshProvedTickMs-$row.requestTickMs);refreshToArmMs=($row.feedArmedTickMs-$row.refreshProvedTickMs);
            armToFirstMovingFrameMs=($row.frameTickMs-$row.feedArmedTickMs);frameToSubmitMs=($row.submittedTickMs-$row.frameTickMs);
            requestToSubmitMs=($row.submittedTickMs-$row.requestTickMs);afterExportStarted=($row.submittedTickMs -gt $ExportTick);
            requestMode=$requestMode;archivedClaim=(Match-FirstMoveClaim $row $Op $ExportTick $Contexts $requestMode)}
        if($hasRequestPower){$sample['requestPowerGeneration']=$row.requestPowerGeneration}
        $samples.Add($sample)
    }
    $detailAtSnapshot=$null
    if($Route.detailEnabledAtSnapshot -is [bool]){$detailAtSnapshot=$Route.detailEnabledAtSnapshot}
    [ordered]@{status=if($samples.Count){'OBSERVED'}else{'NO_OBSERVED_OUTPUT'};
        scope='Win5 cold exclusive feed. Older samples without requestMode came from Auto. First accepted distinct-point submission, not cursor visibility or gesture-to-output time.';
        evidenceLimits='Collected only while virtual input detail is enabled during arming and submission; retention stops at capacity. Absence is not proof of missing output. When present, requestPowerGeneration comes from the armed request and matching input frame; it does not identify a sleep cycle. An archived claim can corroborate a pre-export submission by its request and refresh ticks; it does not time the claim row or prove visible motion or clicks.';
        detailEnabledAtSnapshot=$detailAtSnapshot;retentionAtCapacity=($evidence.rows.Count -eq $evidence.capacity);
        capturedAtTickMs=$capture;exportStartedTickMs=$ExportTick;capacity=$evidence.capacity;samples=$samples}
}
function Read-RouteCounters($Route,$Op,[long]$ExportTick) {
    $scope='Matched process, accumulated only while detail was enabled. Not a power-generation, request, or CPU interval.'
    $limits='Snapshot is not atomic across counters or with logs; it can include activity after export started. Cursor queries and accepted submissions do not prove visible movement or clicks. Zero counters do not prove inactivity.'
    if($null -eq $Route){return [ordered]@{status='NOT_IN_ARCHIVE';scope=$scope;evidenceLimits=$limits}}
    if(!(Is-UInt $Route.schemaVersion) -or $Route.schemaVersion -ne 2 -or
       !(Is-UInt $Route.writerPid) -or $Route.writerPid -ne $Op.writerPid -or
       [string]$Route.writerProcessCreation100ns -cne [string]$Op.writerProcessCreation100ns -or
       !(Is-UInt $Route.capturedAtTickMs) -or $Route.capturedAtTickMs -lt $ExportTick -or
       !(Is-UInt $Route.counterLimit) -or $Route.counterLimit -ne [uint32]::MaxValue -or
       $Route.scope -cne 'current-process;opt-in-detail-periods;route-observations-not-device-or-visibility-proof' -or
       $Route.detailEnabledAtSnapshot -isnot [bool] -or
       $Route.snapshotAtomicAcrossCounters -isnot [bool] -or $Route.snapshotAtomicAcrossCounters -or
       $Route.snapshotAtomicWithLogFiles -isnot [bool] -or $Route.snapshotAtomicWithLogFiles -or
       $Route.counts -isnot [pscustomobject]){
        return [ordered]@{status='UNQUALIFIED_SNAPSHOT';scope=$scope;evidenceLimits=$limits}
    }
    # Keep the disjoint counters separate. Different lanes do not have a common capture instant.
    $names=@('guiUnavailable','activeWindow','capture','destination','cursorPositionChanged','guiChangedAtHit','contextRevoked',
        'staleFrame','sourceChanged','positionRejected','cursorUnknown','cursorHidden','cursorSuppressed','cursorVisible',
        'wakeRouteChanged','wakeNotSubmitted','wakeRejected','wakeSubmitted','feedSafety','feedDeckProof','feedFocus','feedRelease',
        'feedGameProof','feedSilence','feedOverflow','mapperReset','producerQueuedFrames','producerQueuedPointerFrames','consumerFrames',
        'consumerPointerFrames','consumerLeaseRejected','moveDispatch','positionSubmitted','positionNoop','firstMoveWakeSubmitted')
    $counts=[ordered]@{}
    $nonzero=$false
    $saturated=@(foreach($name in $names){
        $property=$Route.counts.PSObject.Properties[$name]
        if(!$property -or $property.Name -cne $name -or !(Is-UInt $property.Value) -or $property.Value -gt $Route.counterLimit){continue}
        $counts[$name]=$property.Value
        if($property.Value){$nonzero=$true}
        if($property.Value -eq $Route.counterLimit){$name}
    })
    if($counts.Count -ne $names.Count){return [ordered]@{status='UNQUALIFIED_COUNTS';scope=$scope;evidenceLimits=$limits}}
    [ordered]@{status=if($nonzero){'COUNTERS_PRESENT'}else{'ALL_REPORTED_COUNTS_ZERO'};scope=$scope;evidenceLimits=$limits;
        capturedAtTickMs=$Route.capturedAtTickMs;exportStartedTickMs=$ExportTick;detailEnabledAtSnapshot=$Route.detailEnabledAtSnapshot;
        saturatedCounters=$saturated;counts=$counts}
}
function Read-Event($Zip,[string[]]$Names,[string]$Name,[switch]$WithLocation) {
    foreach($member in $Names){
        $entry=Read-Member $Zip $member 16MB -Optional
        if(!$entry){continue}
        $reader=[IO.StreamReader]::new($entry.Open())
        try {
            $lineNumber=0
            while($null -ne ($line=$reader.ReadLine())){
                ++$lineNumber
                if(!$line.Contains('"'+$Name+'"',[StringComparison]::Ordinal)){continue}
                $row=$line | ConvertFrom-Json -DateKind String
                if($row.event -cne $Name){continue}
                if($WithLocation){[pscustomobject]@{row=$row;member=$member;line=$lineNumber}}else{$row}
            }
        } finally {$reader.Dispose()}
    }
}

function Get-RequestStage($Row) {
    $fields=$Row.PSObject.Properties
    $stateField=$fields['desktopIsolationRequestInput']
    $trialField=$fields['desktopIsolationTrialSupported']
    if(!$trialField){
        if($stateField){return 'UNQUALIFIED'}
        return 'NOT_RECORDED'
    }
    if($trialField.Value -isnot [bool]){return 'UNQUALIFIED'}
    if(!$trialField.Value){
        if($stateField){return 'UNQUALIFIED'}
        return 'NOT_SUPPORTED'
    }
    if(!$stateField){return 'NOT_RECORDED'}
    $state=$stateField.Value
    if($null -eq $state){
        foreach($key in 'desktopIsolationRequestStartedTick','desktopIsolationRequestPower','desktopIsolationRefreshTick',
            'desktopIsolationVisibilityStarted','desktopIsolationReconnectFlags'){
            if($fields[$key]){return 'UNQUALIFIED'}
        }
        return 'NO_REQUEST'
    }
    if($state -isnot [int] -and $state -isnot [long]){return 'UNQUALIFIED'}
    switch($state){
        0 {return 'WAITING_FOR_FRESH_INPUT'}
        1 {return 'FRESH_INPUT_NOT_CLAIMED'}
        2 {return 'CLAIM_MARKER'}
        -1 {return 'RETIRED'}
        -2 {return 'STOPPING_AFTER_LOSS'}
        -3 {return 'YIELDING'}
        default {return 'UNQUALIFIED'}
    }
}

function Read-MouseContext($Rows,[long]$Generation) {
    $stageCounts=[ordered]@{}
    $pendingWithoutRequestCounts=[ordered]@{auto=[ordered]@{};on=[ordered]@{}}
    $pendingStages=@('mode-off','external-priority-owner','power-not-ready','virtual-persona',
        'retry-route-not-ready','initial-route-not-ready','admission-changed','waiting',
        'request-context-changed','power-context-changed','policy-context-changed','request-replaced','source-binding-changed')
    $observations=@(foreach($entry in $Rows){
        $row=$entry.row
        if(!(Is-UInt $row.powerGeneration) -or $row.powerGeneration -ne $Generation){continue}
        $item=[ordered]@{member=$entry.member;line=$entry.line;sequence=$row.sequence;time=$row.time}
        foreach($key in 'backend','mode','powerLifecycle','policyReason','reason','requestedOn','on','stateKnown',
            'desktopIsolationTrialSupported','desktopInputPending','desktopIsolationRequestInput',
            'desktopIsolationRequestStartedTick','desktopIsolationRequestPower','desktopIsolationRefreshTick',
            'desktopIsolationVisibilityStarted','desktopIsolationReconnectFlags'){
            if($row.PSObject.Properties[$key]){$item[$key]=$row.$key}
        }
        $stage=Get-RequestStage $row
        $item['requestStage']=$stage
        $stageCounts[$stage]=1+$stageCounts[$stage]
        if($stage -ceq 'NO_REQUEST' -and $row.backend -ceq 'ymcc' -and $row.mode -cin 'auto','on' -and
           $row.reason -ceq 'desktop_exclusive_input_pending' -and $row.requestedOn -is [bool] -and $row.requestedOn -and
           $row.desktopInputPending -is [bool] -and $row.desktopInputPending -and $row.on -is [bool] -and !$row.on){
            $field=$row.PSObject.Properties['desktopMouseNoRequestStageV1']
            $pendingStage=if(!$field){'NOT_RECORDED'}
                elseif($field.Value -is [string] -and $field.Value -cin $pendingStages){$field.Value}
                else{'UNQUALIFIED'}
            $item['noRequestStage']=$pendingStage
            $counts=$pendingWithoutRequestCounts[$row.mode]
            $counts[$pendingStage]=1+$counts[$pendingStage]
        }
        $item
    })
    [ordered]@{status=if($observations.Count){'OBSERVED'}else{'NO_MATCHED_CONTEXT'};powerGeneration=$Generation;
        scope='Retained lifecycle rows for the matched export writer and power generation, in sequence order. Not bounded by export start. Rows are not paired with sleep exits, requests or cursor actions.';
        requestStageCounts=$stageCounts;requestStageScope='Row counts only. A retired request is not necessarily a timeout, and a claim marker does not prove visible motion or clicks.';
        pendingWithoutRequestCounts=$pendingWithoutRequestCounts;
        pendingWithoutRequestScope='Counts of desktop input pending rows with an explicitly null request, by Auto or On mode.';
        observations=$observations}
}

function Get-AcquisitionStamp($Row,[bool]$Claimed) {
    $fields=$Row.PSObject.Properties
    if(!$fields['desktopIsolationRequestStartedTick'] -and !$fields['desktopIsolationRequestPower'] -and
       !$fields['desktopIsolationRefreshTick']){return 'legacy'}
    $start=$Row.desktopIsolationRequestStartedTick
    $power=$Row.desktopIsolationRequestPower
    $refresh=$Row.desktopIsolationRefreshTick
    if(!(Is-UInt $start) -or !$start -or !(Is-UInt $power) -or $power -ne $Row.powerGeneration -or
       !(Is-UInt $Row.desktopIsolationRequestInput) -or $Row.on -isnot [bool] -or
       $Row.requestedOn -isnot [bool] -or $Row.desktopIsolationTrialSupported -isnot [bool] -or
       ($Claimed -and ($Row.stateKnown -isnot [bool] -or !(Is-UInt $refresh) -or $refresh -lt $start)) -or
       ($fields['desktopIsolationRefreshTick'] -and (!(Is-UInt $refresh) -or ($refresh -ne 0 -and $refresh -lt $start)))){return}
    foreach($key in 'producerPowerGeneration','observedPowerGeneration'){
        if($fields[$key] -and (!(Is-UInt $Row.$key) -or $Row.$key -ne $power)){return}
    }
    "request:$start"
}

function Read-ExactRequests($Rows,[long]$ExportTick) {
    $unqualified=0
    $observations=@(foreach($entry in $Rows){
        $row=$entry.row
        if($row.backend -cne 'ymcc' -or $row.mode -cnotin 'auto','on'){continue}
        $stage=Get-RequestStage $row
        if($stage -ceq 'NO_REQUEST' -or $stage -ceq 'NOT_SUPPORTED'){continue}
        # Use the captured request's start and power, not nearby context rows,
        # the display clock, or the later request named by neither recovery marker.
        if($stage -cin 'NOT_RECORDED','UNQUALIFIED' -or !(Is-UInt $row.powerGeneration) -or !$row.powerGeneration -or
           !(Is-UInt $row.desktopIsolationRequestStartedTick) -or !$row.desktopIsolationRequestStartedTick -or
           !(Is-UInt $row.desktopIsolationRequestPower) -or $row.desktopIsolationRequestPower -ne $row.powerGeneration){
            ++$unqualified;continue
        }
        $stamp=Get-AcquisitionStamp $row ($stage -ceq 'CLAIM_MARKER')
        # Request input <- retired/stopping/yielding is signed; the older Auto
        # acquisition predicate only accepts nonnegative states. Check the
        # common provenance fields explicitly for those terminal rows.
        $identityOk=$true
        foreach($key in 'producerPowerGeneration','observedPowerGeneration'){
            if($row.PSObject.Properties[$key] -and (!(Is-UInt $row.$key) -or $row.$key -ne $row.powerGeneration)){$identityOk=$false}
        }
        $refresh=$row.desktopIsolationRefreshTick
        if(!$identityOk -or ($row.PSObject.Properties['desktopIsolationRefreshTick'] -and
            (!(Is-UInt $refresh) -or ($refresh -ne 0 -and $refresh -lt $row.desktopIsolationRequestStartedTick))) -or
           ($stage -ceq 'CLAIM_MARKER' -and (!$stamp -or !$row.on -or !$row.requestedOn -or !$row.stateKnown -or $row.powerLifecycle -cne 'ready'))){
            ++$unqualified;continue
        }
        $item=[ordered]@{member=$entry.member;line=$entry.line;sequence=$row.sequence;time=$row.time;
            powerGeneration=$row.powerGeneration;requestStartedTick=$row.desktopIsolationRequestStartedTick;
            mode=$row.mode;stage=$stage;policyReason=$row.policyReason}
        if($null -ne $refresh){$item['refreshTick']=$refresh}
        if($row.desktopIsolationVisibilityStarted -is [bool]){$item['visibilityStarted']=$row.desktopIsolationVisibilityStarted}
        if(Is-UInt $row.desktopIsolationReconnectFlags){$item['reconnectFlags']=$row.desktopIsolationReconnectFlags}
        [pscustomobject]$item
    })
    $requests=@(foreach($group in ($observations | Group-Object -Property powerGeneration,requestStartedTick)){
        $first=$group.Group[0]
        [ordered]@{powerGeneration=$first.powerGeneration;requestStartedTick=$first.requestStartedTick;
            requestStartedAfterExport=($first.requestStartedTick -gt $ExportTick);
            observedModes=@($group.Group.mode | Sort-Object -Unique);
            claimMarkerRetained=('CLAIM_MARKER' -cin $group.Group.stage);rows=@($group.Group)}
    })
    [ordered]@{status=if($requests.Count){'EXACT_REQUEST_ROWS_RETAINED'}else{'NO_EXACT_REQUEST_ROWS'};
        scope='Matched export writer, paired by exact request start tick and power (Auto and Manual On). Rows and their logged policy mode are observations; a request can span multiple reported modes. No timing inferred for rows relative to export. Missing rows do not establish failure. A provider claim never establishes visible movement or clicks.';
        unqualifiedRows=$unqualified;requests=$requests}
}

function Read-AdmittedInput($Zip,[long]$Generation,[long]$ExportTick) {
    $rows=[Collections.Generic.List[object]]::new()
    $excluded=0
    foreach($entry in (Read-Event $Zip @('native-detail.log.previous','native-detail.log.1','native-detail.log') 'win5-menu-guide-read' -WithLocation)){
        $r=$entry.row
        if(!(Same-Writer $r) -or !(Is-UInt $r.powerGeneration) -or $r.powerGeneration -ne $Generation){continue}
        if($r.schema -ne 1 -or !(Is-UInt $r.schema) -or $r.readEpochsStable -isnot [bool] -or !$r.readEpochsStable -or
           !(Is-UInt $r.readPower) -or $r.readPower -ne $Generation -or !(Is-UInt $r.readTopology) -or
           !(Is-UInt $r.readIdentity) -or !(Is-UInt $r.sequence) -or !$r.sequence -or
           !(Is-UInt $r.observedTick) -or !(Is-UInt $r.readStartedTick) -or !$r.readStartedTick -or
           $r.observedTick -lt $r.readStartedTick -or $r.observedTick -gt $ExportTick -or
           !(Is-UInt $r.xinputSelectedSlot) -or $r.xinputSelectedSlot -gt 3 -or $r.slots -isnot [array] -or $r.slots.Count -ne 4){++$excluded;continue}
        $index=[int]$r.xinputSelectedSlot
        $slot=$r.slots[$index]
        if(!(Is-UInt $slot.slot) -or $slot.slot -ne $index -or $slot.admitted -isnot [bool] -or !$slot.admitted -or
           $slot.status -cnotin 'up','down' -or !(Is-UInt $slot.slotEpisode) -or !$slot.slotEpisode -or
           ($slot.PSObject.Properties['classifiedVirtual'] -and ($slot.classifiedVirtual -isnot [bool] -or $slot.classifiedVirtual)) -or
           ($slot.PSObject.Properties['identityUnknown'] -and ($slot.identityUnknown -isnot [bool] -or $slot.identityUnknown))){++$excluded;continue}
        $bit=1 -shl $index
        $validMasks=$true
        foreach($key in 'knownSlotMaskV1','idleSlotMaskV1','canonicalDisconnectedMaskV1'){
            if($r.PSObject.Properties[$key] -and (!(Is-UInt $r.$key) -or $r.$key -lt 1 -or $r.$key -gt 15 -or
               !(Is-UInt $r.slotDefaultsV1) -or $r.slotDefaultsV1 -ne 1)){$validMasks=$false;break}
        }
        if(!$validMasks -or ($r.idleSlotMaskV1 -band $bit) -or ($r.canonicalDisconnectedMaskV1 -band $bit)){++$excluded;continue}
        if($r.knownSlotMaskV1 -band $bit){
            if($slot.PSObject.Properties['canonicalRc'] -or $slot.PSObject.Properties['ordinalRc'] -or
               $slot.PSObject.Properties['ordinalGuideDown']){++$excluded;continue}
        }elseif(!(Is-UInt $slot.canonicalRc) -or $slot.canonicalRc -ne 0 -or !(Is-UInt $slot.ordinalRc) -or
                $slot.ordinalRc -ne 0 -or $slot.ordinalGuideDown -isnot [bool] -or $slot.ordinalGuideDown -ne ($slot.status -ceq 'down')){
            ++$excluded;continue
        }
        $rows.Add([ordered]@{time=$r.time;readStartedTick=$r.readStartedTick;observedTick=$r.observedTick;sequence=$r.sequence;
            slot=$index;slotEpisode=$slot.slotEpisode;topology=$r.readTopology;identity=$r.readIdentity;guide=$slot.status;
            member=$entry.member;line=$entry.line})
    }
    [ordered]@{status=if($rows.Count){'OBSERVED'}else{'NO_QUALIFIED_SLOT_READ'};powerGeneration=$Generation;
        scope='Matched writer, admitted selected slot with a successful canonical and ordinal read at recorded points only. Not continuous input, stick motion, fresh route proof, mouse isolation, visibility, or click.';
        excludedInGeneration=$excluded;observations=@($rows | Sort-Object -Stable -Property { $_.observedTick },{ $_.sequence })}
}

function Read-S0Residency($Zip,[long]$ExportTick) {
    $scope='Windows S0 event 507 for the matched writer before export. Not-entered is not proof of a display-only test. Neither result proves hardware low power, first-move visibility, or a click.'
    try {
        $rows=@(Read-Event $Zip @('sleep-facts.log.previous','sleep-facts.log.1','sleep-facts.log') 's0-low-power-residency')
    } catch {
        return [ordered]@{status='UNREADABLE_S0_507';scope=$scope;observations=@()}
    }
    $qualified=[Collections.Generic.List[object]]::new()
    $foreign=0;$rejected=0;$duplicates=0
    foreach($row in $rows){
        if(!(Is-UInt $row.writerPid) -or !(Same-Writer $row)){++$foreign;continue}
        $d=$row.details
        $generation=$row.writerPowerGeneration
        $duration=$d.values.SleepDurationInUs
        $entered=$d.values.SleepEntered
        if(!(Is-UInt $row.factSchemaVersion) -or $row.factSchemaVersion -ne 2 -or
           !(Is-UInt $d.schemaVersion) -or $d.schemaVersion -ne 1 -or
           $d.source -cne 'Microsoft-Windows-Kernel-Power/507' -or
           !(Is-UInt $generation) -or !$generation -or !(Is-UInt $d.generation) -or $d.generation -ne $generation -or
           !(Is-UInt $row.observedTickMs) -or !$row.observedTickMs -or $row.observedTickMs -gt $ExportTick -or
           !(Is-UInt $duration) -or $entered -isnot [bool] -or $d.raw.SleepDurationInUs -isnot [string] -or
           $d.raw.SleepEntered -isnot [string] -or $d.fileTime -isnot [string] -or
           $d.raw.SleepDurationInUs -cne [string]$duration -or $d.raw.SleepEntered -cne $(if($entered){'true'}else{'false'})){
            ++$rejected;continue
        }
        $outcome=if($entered){'entered'}else{'not-entered'}
        $at=[datetime]::MinValue
        if($entered -ne ($duration -gt 0) -or $d.windowsEntryOutcome -cne $outcome -or
           ![datetime]::TryParseExact([string]$d.fileTime,'yyyy-MM-dd HH:mm:ss.fff',
               [Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$at)){
            ++$rejected;continue
        }
        $qualified.Add([pscustomobject]@{powerGeneration=$generation;originalEventLocalTime=$d.fileTime;
            outcome=$outcome;sleepDurationUs=$duration;observedTickMs=$row.observedTickMs})
    }
    $observations=@(foreach($group in ($qualified | Group-Object originalEventLocalTime)){
        $first=$group.Group[0]
        if(@($group.Group | Where-Object {$_.powerGeneration -ne $first.powerGeneration -or
                $_.outcome -cne $first.outcome -or $_.sleepDurationUs -ne $first.sleepDurationUs}).Count){
            $rejected+=$group.Count;continue
        }
        $duplicates+=$group.Count-1
        $group.Group | Sort-Object observedTickMs | Select-Object -First 1
    })
    [ordered]@{status=if($observations.Count){'OBSERVED'}else{'NO_QUALIFIED_S0_507'};scope=$scope;
        foreignWriterRows=$foreign;rejectedRows=$rejected;duplicateRows=$duplicates;observations=$observations}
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

function Test-DesktopIntent($Row) {
    $Row.backend -ceq 'ymcc' -and $Row.powerLifecycle -ceq 'ready' -and
        $Row.requestedOn -is [bool] -and $Row.requestedOn -and $Row.on -is [bool] -and
        $Row.mode -is [string] -and $Row.policyReason -is [string] -and
        (($Row.mode -ceq 'auto' -and $Row.policyReason -ceq 'desktop_foreground') -or
         ($Row.mode -ceq 'on' -and $Row.policyReason -ceq 'manual_on'))
}

function Read-FirstDesktopRun($Exit,$Markers,$MouseRows,$OutputEvidence) {
    $stop=[long]::MaxValue
    foreach($entry in $Markers){
        if($entry.member -ceq $Exit.member -and $entry.line -gt $Exit.line -and $entry.stage -ceq 'exit-observed'){
            $stop=[Math]::Min($stop,[long]$entry.line)
        }
    }
    $run=$null
    foreach($entry in $MouseRows){
        if($entry.member -cne $Exit.member -or $entry.line -le $Exit.line -or $entry.line -ge $stop){continue}
        $row=$entry.row
        if(!(Is-UInt $row.powerGeneration) -or $row.powerGeneration -ne $Exit.powerGeneration){break}
        if(!(Test-DesktopIntent $row)){
            if($run){break}
            continue
        }
        if(!$run){
            $run=[ordered]@{mode=$row.mode;firstSequence=$row.sequence;pendingWithoutRequest=0}
        }elseif($row.mode -cne $run.mode -or $row.sequence -ne ($run.lastSequence+1)){break}
        $stage=Get-RequestStage $row
        if($stage -ceq 'NO_REQUEST'){
            if($run.requestStartedTick -or $row.on -or $row.reason -cne 'desktop_exclusive_input_pending' -or
                $row.desktopInputPending -isnot [bool] -or !$row.desktopInputPending){break}
            $run.pendingWithoutRequest++
            $run.lastSequence=$row.sequence
            continue
        }
        if($stage -cnotin 'WAITING_FOR_FRESH_INPUT','FRESH_INPUT_NOT_CLAIMED','CLAIM_MARKER'){break}
        $claimed=$stage -ceq 'CLAIM_MARKER'
        $stamp=Get-AcquisitionStamp $row $claimed
        if(!$stamp -or $stamp -ceq 'legacy' -or $row.on -ne $claimed -or
            ($run.requestStartedTick -and $row.desktopIsolationRequestStartedTick -ne $run.requestStartedTick)){break}
        $run.requestStartedTick=$row.desktopIsolationRequestStartedTick
        $run.lastSequence=$row.sequence
        if(!$claimed){continue}
        if(!$row.stateKnown){break}
        $run.claimSequence=$row.sequence
        # A repeated claim after exit does not move an earlier submission into this window.
        $matchesHere=@($OutputEvidence.samples | Where-Object {
            $_.archivedClaim.status -ceq 'MATCHED' -and $_.archivedClaim.member -ceq $entry.member -and
            $_.archivedClaim.line -eq $entry.line -and $_.archivedClaim.firstClaimSequence -eq $row.sequence
        })
        if($matchesHere.Count -eq 1){$run.submittedTickMs=$matchesHere[0].submittedTickMs}
        break
    }
    if(!$run -or !$run.lastSequence){return}
    if($run.requestStartedTick){
        foreach($entry in $MouseRows){
            if($entry.member -cne $Exit.member -or $entry.line -ge $Exit.line){continue}
            $row=$entry.row
            if($row.mode -cne $run.mode -or !(Test-DesktopIntent $row) -or
               !(Is-UInt $row.powerGeneration) -or $row.powerGeneration -ne $Exit.powerGeneration -or
               $row.desktopIsolationRequestStartedTick -ne $run.requestStartedTick){continue}
            $stage=Get-RequestStage $row
            if($stage -cnotin 'WAITING_FOR_FRESH_INPUT','FRESH_INPUT_NOT_CLAIMED','CLAIM_MARKER'){continue}
            $claimed=$stage -ceq 'CLAIM_MARKER'
            if($row.on -ne $claimed -or (Get-AcquisitionStamp $row $claimed) -cne "request:$($run.requestStartedTick)"){continue}
            if(!$run.priorRequestSequence){$run.priorRequestSequence=$row.sequence}
            if($claimed -and $row.stateKnown){
                $run.priorClaimSequence=$row.sequence
                break
            }
        }
    }
    $run
}

function Read-FseExternalPriorityWindow($Exit,$Markers,$PriorityRows,$MouseRows) {
    $prior=$PriorityRows | Where-Object { $_.member -ceq $Exit.member -and $_.line -lt $Exit.line } | Select-Object -Last 1
    if(!$prior -or !(Is-UInt $prior.row.powerGeneration) -or $prior.row.powerGeneration -ne $Exit.powerGeneration -or
       $prior.row.state -cne 'active' -or $prior.row.reason -cne 'external-ready-builtin-hidden-virtual-removed' -or
       $prior.row.requestedPersona -cne 'disabled' -or $prior.row.builtinHidden -isnot [bool] -or !$prior.row.builtinHidden -or
       $prior.row.enabled -isnot [bool] -or !$prior.row.enabled){return}
    $stop=[long]::MaxValue
    foreach($entry in $Markers){
        if($entry.member -ceq $Exit.member -and $entry.line -gt $Exit.line -and $entry.stage -ceq 'exit-observed'){
            $stop=[Math]::Min($stop,[long]$entry.line)
        }
    }
    foreach($entry in $PriorityRows){
        if($entry.member -ceq $Exit.member -and $entry.line -gt $Exit.line){$stop=[Math]::Min($stop,[long]$entry.line)}
    }
    $pending=@(foreach($entry in $MouseRows){
        if($entry.member -cne $Exit.member -or $entry.line -le $Exit.line -or $entry.line -ge $stop){continue}
        $row=$entry.row
        if(!(Is-UInt $row.powerGeneration) -or $row.powerGeneration -ne $Exit.powerGeneration){break}
        if((Test-DesktopIntent $row) -and $row.reason -ceq 'desktop_exclusive_input_pending' -and !$row.on -and
           $row.desktopInputPending -is [bool] -and $row.desktopInputPending -and
           (Get-RequestStage $row) -ceq 'NO_REQUEST'){
            [ordered]@{line=$entry.line;time=$row.time;mode=$row.mode;
                explicitExternalOwner=($row.desktopMouseNoRequestStageV1 -is [string] -and
                    $row.desktopMouseNoRequestStageV1 -ceq 'external-priority-owner')}
        }
    })
    [ordered]@{priorActiveLine=$prior.line;priorActiveTime=$prior.row.time;
        pendingWithoutRequestCount=$pending.Count;
        explicitExternalOwnerCount=@($pending | Where-Object { $_.explicitExternalOwner }).Count;
        firstPending=if($pending.Count){$pending[0]};lastPending=if($pending.Count){$pending[-1]}}
}

function Read-SamePadRecovery($Zip,[string[]]$Names,$OutputEvidence,[string]$EventName,$MouseRows) {
    $autoOnly=$EventName -ceq 'desktop-mouse-early-topology-recovery'
    $foreign=0;$unqualified=0
    $markers=@(foreach($entry in (Read-Event $Zip $Names $EventName -WithLocation)){
        $row=$entry.row
        if(!(Is-UInt $row.pid) -or !$row.pid){++$unqualified;continue}
        if(!(Same-Writer $row)){++$foreign;continue}
        if($row.stage -isnot [string] -or $row.stage -cne 'same-pad-retry-submitted' -or
           !(Is-UInt $row.powerGeneration) -or !$row.powerGeneration -or
           !(Is-UInt $row.requestStartedTick) -or !$row.requestStartedTick -or
           !(Is-UInt $row.successorStartedTick) -or $row.successorStartedTick -le $row.requestStartedTick){
            ++$unqualified;continue
        }
        [pscustomobject]@{member=$entry.member;line=$entry.line;powerGeneration=$row.powerGeneration;
            requestStartedTick=$row.requestStartedTick;successorStartedTick=$row.successorStartedTick}
    })
    $episodes=@(foreach($group in ($markers | Group-Object -Property powerGeneration,successorStartedTick)){
        $first=$group.Group[0]
        $moves=@($OutputEvidence.samples | Where-Object {
            $_.requestTickMs -eq $first.successorStartedTick -and $_.requestPowerGeneration -eq $first.powerGeneration -and
                (!$autoOnly -or $_.requestMode -ceq 'auto')
        })
        $episode=[ordered]@{powerGeneration=$first.powerGeneration;successorStartedTick=$first.successorStartedTick;
            rows=@($group.Group);status='RETRY_SUBMITTED'}
        if($group.Count -ne 1 -or $moves.Count -gt 1){$episode.status='AMBIGUOUS'}
        elseif($moves.Count -eq 1){
            $move=$moves[0]
            $episode.status=if($move.afterExportStarted){'OUTPUT_AFTER_EXPORT_START'}
                elseif($move.archivedClaim.status -ceq 'MATCHED'){'OUTPUT_WITH_CLAIM'}
                else{'OUTPUT_WITHOUT_VERIFIED_CLAIM'}
            $episode['claimStatus']=$move.archivedClaim.status
            $episode['submittedTickMs']=$move.submittedTickMs
            $episode['retryToSubmitMs']=$move.requestToSubmitMs
        }
        elseif($autoOnly){
            # First-move capture is optional. Match only the successor's own Auto claim.
            $refresh=$null
            foreach($entry in $MouseRows){
                $row=$entry.row
                if($row.mode -cne 'auto' -or !(Test-DesktopIntent $row) -or
                   $row.desktopIsolationRequestStartedTick -ne $first.successorStartedTick -or
                   $row.powerGeneration -ne $first.powerGeneration -or
                   (Get-RequestStage $row) -cne 'CLAIM_MARKER'){continue}
                if(!(Is-UInt $row.pid) -or !(Is-UInt $row.powerGeneration) -or !$row.on -or !$row.stateKnown -or
                   (Get-AcquisitionStamp $row $true) -cne "request:$($first.successorStartedTick)"){
                    $episode.status='UNQUALIFIED_CLAIM'
                    break
                }
                if($refresh -and $refresh -ne $row.desktopIsolationRefreshTick){$episode.status='AMBIGUOUS';break}
                if(!$refresh){$sequence=$row.sequence}
                $refresh=$row.desktopIsolationRefreshTick
            }
            if($episode.status -ceq 'RETRY_SUBMITTED' -and $refresh){
                $episode.status='CLAIM_WITHOUT_VERIFIED_OUTPUT'
                $episode['firstClaimSequence']=$sequence
            }
        }
        $episode
    })
    [ordered]@{status=if($markers.Count){'MATCHED_MARKERS'}else{'NO_MATCHED_MARKERS'};
        scope='Same writer, successor tick and direct request power. Missing output is inconclusive. Submission cannot prove visible motion or application response.';
        foreignRows=$foreign;unqualifiedRows=$unqualified;episodes=$episodes}
}

function Read-FseRecovery($Zip,[string[]]$Names,$MouseRows,$OutputEvidence) {
    $foreign=0;$unqualified=0
    $markers=@(foreach($entry in (Read-Event $Zip $Names 'desktop-mouse-fse-recovery' -WithLocation)){
        $row=$entry.row
        if(!(Is-UInt $row.pid) -or !$row.pid){++$unqualified;continue}
        if(!(Same-Writer $row)){++$foreign;continue}
        if($row.stage -isnot [string] -or $row.stage -cnotin @('exit-observed','same-pad-cold-retry-submitted') -or
           !(Is-UInt $row.focus) -or !$row.focus -or !(Is-UInt $row.powerGeneration) -or !$row.powerGeneration -or
           ($row.stage -ceq 'exit-observed' -and !(Is-UInt $row.suspendSerial))){++$unqualified;continue}
        $marker=[ordered]@{member=$entry.member;line=$entry.line;stage=$row.stage;focus=$row.focus;powerGeneration=$row.powerGeneration;time=$row.time}
        if($row.stage -ceq 'exit-observed'){
            $marker['suspendSerial']=$row.suspendSerial
            if($row.probe -is [string] -and $row.probe -cin @('foreground-event','window-change','deferred')){
                $marker['probe']=$row.probe
            }
        }
        [pscustomobject]$marker
    })
    $priorityRows=@(if($markers.Count){
        Read-Event $Zip $Names 'external-controller-priority' -WithLocation | Where-Object {
            (Is-UInt $_.row.pid) -and (Same-Writer $_.row) -and $_.row.state -cne 'lifecycle-request-suppressed'
        }
    })
    $episodes=@(foreach($group in ($markers | Group-Object -Property powerGeneration,focus)){
        $exits=@($group.Group | Where-Object stage -CEQ 'exit-observed').Count
        $retries=$group.Count-$exits
        $status=if($exits -gt 1 -or $retries -gt 1){'AMBIGUOUS_DUPLICATE_MARKERS'}
            elseif($exits -and $retries){'EXIT_AND_RETRY_RETAINED'}
            elseif($exits){'EXIT_MARKER_ONLY'}else{'RETRY_MARKER_ONLY'}
        $episode=[ordered]@{status=$status;focus=$group.Group[0].focus;powerGeneration=$group.Group[0].powerGeneration;rows=@($group.Group)}
        if($exits -eq 1){
            $exit=$group.Group | Where-Object stage -CEQ 'exit-observed'
            $run=Read-FirstDesktopRun $exit $markers $MouseRows $OutputEvidence
            if($run){$episode['firstDesktopRun']=$run}
            $priority=Read-FseExternalPriorityWindow $exit $markers $priorityRows $MouseRows
            if($priority){$episode['externalPriorityWindow']=$priority}
        }
        $episode
    })
    [ordered]@{status=if($episodes.Count){'MARKERS_RETAINED'}else{'NO_MATCHED_MARKERS'};
        firstDesktopRunScope='First retained contiguous desktop intent in the same member and power after the exit row. Stops at the first request change, claim, sequence gap, mode or foreground-policy interruption, or next exit. Prior sequences refer to the same request stamp before the exit row in that member. A submitted tick requires the exact first archived claim. Log order does not time the exit against submission or prove visible motion. Missing data is not failure.';
        externalPriorityWindowScope='Same member and writer from a retained active priority observation. A later priority state, exit marker, or mouse power generation ends the window. Only explicitExternalOwnerCount counts rows with the recorded owner reason.';
        scope='Matched executing writer, same power generation and exit focus. Archive row order is not cross-thread action order. A missing marker does not prove a missed exit or recovery failure; older builds may not emit it. Retry submission does not prove input claim, visible motion, or clicks. Rows may be later than export start.';
        foreignWriterRows=$foreign;unqualifiedRows=$unqualified;episodes=$episodes}
}

function Read-SummonRecovery($Zip,[string[]]$Names,[long]$ExportTick) {
    $foreign=0;$unqualified=0
    $markers=@(foreach($entry in (Read-Event $Zip $Names 'desktop-mouse-summon-recovery' -WithLocation)){
        $row=$entry.row
        if(!(Is-UInt $row.pid) -or !$row.pid -or
           ($row.PSObject.Properties['writerPid'] -and (!(Is-UInt $row.writerPid) -or !$row.writerPid))){++$unqualified;continue}
        if(!(Same-Writer $row)){++$foreign;continue}
        if($row.stage -isnot [string] -or $row.stage -cnotin @('config-handoff','same-pad-cold-retry-submitted') -or
           !(Is-UInt $row.requestStartedTick) -or !$row.requestStartedTick -or
           !(Is-UInt $row.powerGeneration) -or !$row.powerGeneration -or !(Is-UInt $row.suspendSerial)){
            ++$unqualified;continue
        }
        $marker=[ordered]@{member=$entry.member;line=$entry.line;stage=$row.stage;requestStartedTick=$row.requestStartedTick;
            powerGeneration=$row.powerGeneration;suspendSerial=$row.suspendSerial;time=$row.time}
        if($row.stage -ceq 'config-handoff'){
            if($row.reason -isnot [string] -or $row.reason -cne 'retired-hid-disable-veto' -or
               !(Is-UInt $row.isolationEdge) -or !$row.isolationEdge -or
               $row.returnMarked -isnot [bool] -or $row.coldTimeoutAlreadyPublished -isnot [bool] -or
               ($row.coldTimeoutAlreadyPublished -and !$row.returnMarked)){++$unqualified;continue}
            $marker['reason']=$row.reason
            $marker['isolationEdge']=$row.isolationEdge
            $marker['returnMarked']=$row.returnMarked
            $marker['coldTimeoutAlreadyPublished']=$row.coldTimeoutAlreadyPublished
        }
        [pscustomobject]$marker
    })
    # The retry marker names the OLD request, not the newly submitted request.
    # Do not pair either marker with a later claim based on proximity in the log.
    $episodes=@(foreach($group in ($markers | Group-Object -Property powerGeneration,suspendSerial,requestStartedTick)){
        $handoffs=@($group.Group | Where-Object stage -CEQ 'config-handoff')
        $retries=$group.Count-$handoffs.Count
        $first=$group.Group[0]
        $status=if($handoffs.Count -gt 1 -or $retries -gt 1){'AMBIGUOUS_DUPLICATE_MARKERS'}
            elseif(!$handoffs.Count){'RETRY_MARKER_ONLY'}
            elseif(!$handoffs[0].returnMarked){if($retries){'RETRY_WITH_UNMARKED_HANDOFF'}else{'UNMARKED_HANDOFF_ONLY'}}
            elseif($retries){'HANDOFF_AND_RETRY_SUBMISSION_RETAINED'}else{'HANDOFF_MARKER_ONLY'}
        [ordered]@{status=$status;requestStartedTick=$first.requestStartedTick;powerGeneration=$first.powerGeneration;
            suspendSerial=$first.suspendSerial;requestStartedAfterExport=($first.requestStartedTick -gt $ExportTick);rows=@($group.Group)}
    })
    [ordered]@{status=if($episodes.Count){'MARKERS_RETAINED'}else{'NO_MATCHED_MARKERS'};
        scope='Matched executing writer. Paired only by exact old request start tick, power generation and suspend serial. Log order is not cross-thread action order; markers can postdate export start. A submission does not identify the new claim or prove visible motion or clicks. Missing rows may reflect producer version, rotation or export timing, not recovery failure.';
        foreignWriterRows=$foreign;unqualifiedRows=$unqualified;episodes=$episodes}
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
    $exportTick=[long]$op.startedTickMs
    function Same-Writer($Row) {
        $writer=$Row.writerPid ?? $Row.pid
        $writer -eq $op.writerPid -and ($null -eq $Row.pid -or $Row.pid -eq $writer) -and
            [string]$Row.writerProcessCreation100ns -ceq [string]$op.writerProcessCreation100ns
    }
    $lifecycleNames=@('native-lifecycle.log.1','native-lifecycle.log')
    $cycles=@(Read-Event $log $lifecycleNames 'mouse-mode-context' -WithLocation | Where-Object { Same-Writer $_.row })
    $leaseRows=@(Read-Event $log $lifecycleNames 'native-foreground-isolation' | Where-Object { Same-Writer $_ })
    $elapsed=[Collections.Generic.List[object]]::new()
    $start=$null;$startStamp=$null;$last=0L;$unpaired=0;$afterExport=0
    foreach($entry in $cycles){
        $row=$entry.row
        if(!(Is-UInt $row.sequence) -or $row.sequence -le $last){throw 'Mouse context order is not qualified.'}
        $adjacent=$row.sequence -eq ($last+1)
        $last=$row.sequence
        $inScope=$row.backend -ceq 'ymcc' -and $row.mode -ceq 'auto' -and $row.policyReason -ceq 'desktop_foreground' -and
            $row.powerLifecycle -ceq 'ready' -and $row.requestedOn -is [bool] -and $row.requestedOn -and
            $row.desktopIsolationTrialSupported -is [bool] -and $row.desktopIsolationTrialSupported -and $row.on -is [bool] -and
            (Is-UInt $row.powerGeneration) -and $row.powerGeneration -gt 0 -and (Is-UInt $row.desktopIsolationRequestInput)
        $pending=$inScope -and $row.desktopInputPending -is [bool] -and $row.desktopInputPending -and !$row.on -and $row.desktopIsolationRequestInput -eq 0
        $claimed=$inScope -and $row.stateKnown -is [bool] -and $row.stateKnown -and $row.on -and $row.desktopIsolationRequestInput -eq 2
        $stamp=if($pending -or $claimed){Get-AcquisitionStamp $row $claimed}
        if($start -and (!$adjacent -or $row.powerGeneration -ne $start.powerGeneration -or (!$pending -and !$claimed) -or
            $stamp -cne $startStamp -or ($claimed -and !$stamp))){++$unpaired;$start=$null}
        if($pending -and !$start){$start=$row;$startStamp=$stamp;continue}
        if(!$claimed -or !$start){continue}
        $begin=[datetime]::ParseExact($start.time,'yyyy-MM-ddTHH:mm:ss.fff',[Globalization.CultureInfo]::InvariantCulture)
        $end=[datetime]::ParseExact($row.time,'yyyy-MM-ddTHH:mm:ss.fff',[Globalization.CultureInfo]::InvariantCulture)
        if($end -ge $begin){
            $episode=[ordered]@{powerGeneration=$row.powerGeneration;pendingAt=$start.time;claimedAt=$row.time;ms=($end-$begin).TotalMilliseconds;firstSequence=$start.sequence;claimSequence=$row.sequence}
            $episode['exportStartRelation']='UNKNOWN'
            if($startStamp -cne 'legacy'){
                $episode['requestStartedTick']=$start.desktopIsolationRequestStartedTick
                $episode['refreshProvedTick']=$row.desktopIsolationRefreshTick
                # Only a lower bound is available: even an earlier refresh does not date the claim.
                if($episode.refreshProvedTick -gt $exportTick){
                    $episode['exportStartRelation']='PROVEN_AFTER_EXPORT_START'
                    ++$afterExport
                }
            }
            $elapsed.Add([pscustomobject]$episode)
        }
        else{++$unpaired}
        $start=$null
    }
    if($start){++$unpaired}
    $limit=if($CpuEndTick){[Math]::Min($CpuEndTick,$exportTick)}else{$exportTick}
    $windows=[Collections.Generic.List[object]]::new()
    $discarded=0
    foreach($lane in 'virtual-gamepad','virtual-gamepad-samples'){
        $lastEnd=0L
        foreach($row in (Read-Event $log @("$lane.log.1","$lane.log") 'input-idle-window')){
            if(!(Same-Writer $row)){continue}
            $p=$row.nativeProcessCost
            if(!$p -or $p.cpuRateAvailable -ne $true -or $p.cpuStatus -cne 'observed' -or
               $p.schemaVersion -ne 1 -or !(Test-ProcessCpuCounterMetadata $row $p) -or
               $p.pid -ne $op.writerPid -or [string]$p.processCreation100ns -cne [string]$op.writerProcessCreation100ns -or
               !(Is-UInt $p.intervalBeginTick) -or !(Is-UInt $p.sampleTick) -or !(Is-UInt $p.intervalMs) -or
               !(Is-UInt $p.kernelDelta100ns) -or !(Is-UInt $p.userDelta100ns) -or
               $p.intervalMs -le 0 -or $p.intervalMs -gt 3000 -or $p.sampleTick-$p.intervalBeginTick -ne $p.intervalMs -or
               $p.intervalBeginTick -lt $CpuStartTick -or $p.sampleTick -gt $limit){++$discarded;continue}
            if($p.intervalBeginTick -lt $lastEnd){throw 'CPU sample intervals overlap or are out of order.'}
            $lastEnd=$p.sampleTick
            $windows.Add($p)
        }
    }
    # The two lanes have independent rotation and capture order.
    $wall=0L;$cpu100ns=0D;$count=0;$lastEnd=0L
    foreach($p in ($windows | Sort-Object -Property intervalBeginTick)){
        if($p.intervalBeginTick -lt $lastEnd){throw 'CPU sample intervals overlap or are out of order.'}
        $lastEnd=$p.sampleTick
        $wall+=$p.intervalMs;$cpu100ns+=([decimal]$p.kernelDelta100ns+[decimal]$p.userDelta100ns);++$count
    }
    $summary=$elapsed | Measure-Object -Property ms -Minimum -Maximum -Average
    $report=[ordered]@{status='MATCHED_BUILD_LOG';nativeBuildId=$identity.nativeBuildId;nativeSha256=$exeHash;
        writerPid=$op.writerPid;writerProcessCreation100ns=[string]$op.writerProcessCreation100ns;exportOperation=$op.id;
        s0Residency=(Read-S0Residency $log $exportTick);
        acquisition=[ordered]@{scope='Auto: first pending log row to first exclusive provider claim row in the retained archive, not restricted to pre-export. Wall-clock log timing, not a gesture, complete isolation, or first mouse output.';
            exportStartedTickMs=$exportTick;completed=$elapsed.Count;completedProvenAfterExportStart=$afterExport;
            timingLimits='A matched refresh tick after export start proves a later claim. An earlier, equal, or missing refresh tick leaves the relation unknown.';
            unpairedPending=$unpaired;minMs=$summary.Minimum;maxMs=$summary.Maximum;meanMs=$summary.Average;episodes=$elapsed};
        isolationLifecycle=(Read-IsolationLifecycle $leaseRows);
        firstMouseOutput=(Read-FirstMove $availability.desktopMouseRouteEvidence $op $exportTick $cycles);
        cpu=[ordered]@{scope='Whole Native process only. Selected diagnostic intervals; not mouse-only, coverage outside samples unknown.';
            selectedStartTick=$CpuStartTick;selectedEndTick=$limit;samples=$count;excluded=$discarded;coveredMs=$wall;
            msPerSec=if($wall){[double]($cpu100ns/(10*$wall))}else{$null}}}
    if($InputPowerGeneration){$report['admittedInputReads']=Read-AdmittedInput $log $InputPowerGeneration $exportTick}
    if($MouseContextPowerGeneration){$report['mouseContext']=Read-MouseContext $cycles $MouseContextPowerGeneration}
    if($IncludeRouteCounters){$report['routeCounters']=Read-RouteCounters $availability.desktopMouseRouteEvidence $op $exportTick}
    if($IncludeFseRecovery){$report['fseRecovery']=Read-FseRecovery $log $lifecycleNames $cycles $report.firstMouseOutput}
    if($IncludeSummonRecovery){$report['summonRecovery']=Read-SummonRecovery $log $lifecycleNames $exportTick}
    if($IncludeExternalGapRecovery){$report['externalGapRecovery']=Read-SamePadRecovery $log $lifecycleNames $report.firstMouseOutput 'desktop-mouse-external-gap-recovery' $cycles}
    if($IncludeEarlyTopologyRecovery){$report['earlyTopologyRecovery']=Read-SamePadRecovery $log $lifecycleNames $report.firstMouseOutput 'desktop-mouse-early-topology-recovery' $cycles}
    if($IncludeExactRequests){$report['exactRequests']=Read-ExactRequests $cycles $exportTick}
    $report | ConvertTo-Json -Depth 7
} finally {$log.Dispose()}
