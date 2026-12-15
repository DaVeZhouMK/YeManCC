#requires -Version 7.0
param([switch] $WithNativeFanFixture, [string] $NativeRotationEvidence, [string] $OutputDirectory)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
$wrapper = Join-Path $PSScriptRoot 'Invoke-JointLogAudit.ps1'
$fixturePython = 'G:\YeManCC-Work\Environment\Toolchains\python-embed\3.13.17\python.exe'
Assert-YmccFixturePlainDirectory (Split-Path -Parent $fixturePython)
$exe = Get-Item -LiteralPath $fixturePython -Force
if ($exe.PSIsContainer -or ($exe.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Expected a regular workspace Python executable' }
$python = {
    if ($args.Count -lt 2 -or $args[0] -cne '-B') { throw 'Expected a no-bytecode audit invocation' }
    if ($args[1] -ceq '-c') {
        & $fixturePython -B -X utf8 @($args[1..($args.Count - 1)])
    } else {
        # The embedded runtime deliberately omits the script directory from sys.path.
        $bootstrap = 'import os,runpy,sys; path=sys.argv[1]; sys.path.insert(0,os.path.dirname(path)); sys.argv=sys.argv[1:]; runpy.run_path(path,run_name="__main__")'
        & $fixturePython -B -X utf8 -c $bootstrap @($args[1..($args.Count - 1)])
    }
}.GetNewClosure()

function New-TestZip([string] $Name, [string] $Text, [string] $Manifest, [string] $Member = 'native-lifecycle.log', [string] $FocusSidecar, [string] $Availability, [hashtable] $AdditionalMembers = @{}) {
    $path = Join-Path $root $Name
    $zip = [System.IO.Compression.ZipFile]::Open($path, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        $writer = [System.IO.StreamWriter]::new($zip.CreateEntry($Member).Open())
        try { $writer.Write($Text) } finally { $writer.Dispose() }
        if ($Manifest) {
            $writer = [System.IO.StreamWriter]::new($zip.CreateEntry('YeManCC-export-manifest.txt').Open())
            try { $writer.Write($Manifest) } finally { $writer.Dispose() }
        }
        if ($FocusSidecar) {
            $writer = [System.IO.StreamWriter]::new($zip.CreateEntry('remote-input-environment.json').Open())
            try { $writer.Write($FocusSidecar) } finally { $writer.Dispose() }
        }
        if ($Availability) {
            $writer = [System.IO.StreamWriter]::new($zip.CreateEntry('log-export-availability.json').Open())
            try { $writer.Write($Availability) } finally { $writer.Dispose() }
        }
        foreach ($entry in $AdditionalMembers.GetEnumerator()) {
            $writer = [System.IO.StreamWriter]::new($zip.CreateEntry($entry.Key).Open())
            try { $writer.Write($entry.Value) } finally { $writer.Dispose() }
        }
    } finally { $zip.Dispose() }
    $path
}

function Assert-Equal($Actual, $Expected, [string] $Label) {
    if ($Actual -cne $Expected) { throw "${Label}: expected '$Expected', got '$Actual'" }
}

function Assert-Run([string] $Output, [string[]] $Inputs, [int] $ExitCode, [string] $AudioState) {
    $text = @(& $wrapper -PythonCommand $python -Zip $Inputs -OutputDirectory $Output)
    Assert-Equal $LASTEXITCODE $ExitCode 'Wrapper exit code'
    $headline = $text[-1] | ConvertFrom-Json
    $verifier = Get-Content -LiteralPath (Join-Path $Output 'verifier.json') -Raw | ConvertFrom-Json
    $handoff = Get-Content -LiteralPath (Join-Path $Output 'ai-handoff.json') -Raw | ConvertFrom-Json
    Assert-Equal $headline.laneState 'verified' 'Printed lane state'
    Assert-Equal $headline.keyFeedbackState $AudioState 'Printed key-feedback state'
    Assert-Equal $verifier.state 'verified' 'Saved lane state'
    Assert-Equal $verifier.keyFeedbackComparisonVerification.state $AudioState 'Saved key-feedback state'
    Assert-Equal $verifier.keyFeedbackLaneInputAlignmentV1.state 'same-ordered-inputs' 'Saved alignment state'
    Assert-Equal $handoff.lane.state 'verified' 'Handoff lane state'
    Assert-Equal $handoff.keyFeedback.state $AudioState 'Handoff key-feedback state'
    Assert-Equal $handoff.inputAlignment.state 'same-ordered-inputs' 'Handoff alignment state'
    Assert-Equal $handoff.sourceReadback.fullReport 'verified-bytes' 'Full report readback'
    Assert-Equal $handoff.sourceReadback.keyFeedbackComparison 'verified-bytes' 'Key-feedback report readback'
    $comparison = $handoff.keyFeedback.receiptComparison
    Assert-Equal $comparison.inputCount $Inputs.Count 'Receipt comparison input count'
    Assert-Equal $comparison.readAndGroupingComplete $verifier.keyFeedbackComparisonVerification.readAndGroupingComplete 'Receipt grouping coverage'
    Assert-Equal $comparison.verifiedPrefixCoverageV1.state $verifier.keyFeedbackComparisonVerification.verifiedPrefixCoverageV1.state 'Receipt prefix coverage'
    Assert-Equal ($null -ne $comparison.verifiedIncompleteInputsV1) ($AudioState -eq 'verified-incomplete') 'Incomplete receipt input evidence'
    $audio = $verifier.keyFeedbackComparisonVerification.comparisonInputBindingV1
    Assert-Equal $audio.orderedArchiveIdentities.Count $Inputs.Count 'Bound input count'
    for ($i = 0; $i -lt $Inputs.Count; $i++) {
        $hash = (Get-FileHash -LiteralPath $Inputs[$i]).Hash.ToLowerInvariant()
        Assert-Equal $audio.orderedArchiveIdentities[$i].sha256 $hash "Archive hash at index $i"
    }
    foreach ($row in $handoff.keyFeedback.inputs) {
        Assert-Equal $row.archiveSha256 $audio.orderedArchiveIdentities[$row.inputIndex].sha256 'Handoff input identity'
    }
    foreach ($file in @('decisions.json', 'lanes.json', 'key-feedback.json')) {
        $binding = switch ($file) {
            'decisions.json' { $verifier.laneInputBindingV1.summary }
            'lanes.json' { $verifier.laneInputBindingV1.report }
            'key-feedback.json' { $audio.report }
        }
        $path = Join-Path $Output $file
        Assert-Equal (Get-Item -LiteralPath $path).Length $binding.byteLength "$file byte length"
        Assert-Equal (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() $binding.sha256 "$file SHA-256"
        $projectedBinding = switch ($file) {
            'decisions.json' { $handoff.summaryBinding }
            'lanes.json' { $handoff.fullReportBinding }
            'key-feedback.json' { $handoff.keyFeedback.comparisonReportBinding }
        }
        Assert-Equal $projectedBinding.byteLength $binding.byteLength "$file handoff byte length"
        Assert-Equal $projectedBinding.sha256 $binding.sha256 "$file handoff SHA-256"
    }
    Assert-Equal $handoff.fullReportBinding.fileName 'lanes.json' 'Handoff full report name'
}

function Assert-NativeFanHandoff([scriptblock] $Python) {
    $fixture = Join-Path $root 'fan-fixture'
    & $Python -B (Join-Path $PSScriptRoot 'fan_msi_renderer_mode_delivery_selftest.py') `
        --native (Join-Path $PSScriptRoot '../native/main.cpp') --output $fixture
    Assert-Equal $LASTEXITCODE 0 'Extracted Fan Native fixture'
    $captures = (Get-Content -Raw -LiteralPath (Join-Path $fixture 'lease-log-sequence.json') | ConvertFrom-Json -AsHashtable).fanLifecycleWrites
    Assert-Equal $captures.Count 5 'Fan boundaries only; same-lease heartbeat emits no row'
    # The fixture captures the production writer arguments; mimic its flat envelope and LF framing.
    $rows = @(foreach ($capture in $captures) {
        $row = @{} + $capture.details
        $row.event = $capture.event
        $row.pid = 18120
        $row.writerProcessCreation100ns = '134409656485319927'
        $row | ConvertTo-Json -Depth 20 -Compress
    })
    $rotated = ($rows[0..2] -join "`n") + "`n"
    $current = ($rows[3..4] -join "`n") + "`n"
    $legacyRow = $rows[3] | ConvertFrom-Json -AsHashtable
    $legacyRow.Remove('leaseSequence')
    $legacy = ($legacyRow | ConvertTo-Json -Depth 20 -Compress) + "`n"
    $priorWriter = $rows[3] | ConvertFrom-Json -AsHashtable
    $priorWriter.writerProcessCreation100ns = '134409656485319926'
    $priorWriterLine = ($priorWriter | ConvertTo-Json -Depth 20 -Compress) + "`n"
    $operation = @{schema=1; id='18120-89829203-2'; writerPid=18120; writerProcessCreation100ns='134409656485319927';
        ordinal='2'; startedTickMs='89829203'; scope='admitted-ordinary-log-export;diagnostic-correlation-only'} |
        ConvertTo-Json -Compress
    $manifest = "processId=18120`nexportOperation=$operation`n"
    $inputs = @(
        New-TestZip -Name 'fan joined.zip' -Text ($current + $priorWriterLine) -Manifest $manifest -Member 'fan-lifecycle.log' `
            -AdditionalMembers @{'fan-lifecycle.log.1' = $rotated; 'native-detail.log' = $current; 'other/fan-lifecycle.log' = $current}
        New-TestZip -Name 'fan duplicated.zip' -Text $current -Member 'fan-lifecycle.log' `
            -AdditionalMembers @{'fan-lifecycle.log.1' = $rotated + $rows[3] + "`n"}
        New-TestZip -Name 'fan legacy.zip' -Text $legacy -Member 'fan-lifecycle.log'
    )
    $output = Join-Path $root 'fan output'
    Assert-Run $output $inputs 0 'verified'
    $handoff = (Get-Content -Raw -LiteralPath (Join-Path $output 'ai-handoff.json') | ConvertFrom-Json -AsHashtable).lane.fanKeepaliveLeaseBoundariesV1
    Assert-Equal $handoff.state 'verified' 'Fan projection state'
    Assert-Equal $handoff.byArchiveSha256.Count 3 'Fan archive bindings'
    $sha = @(foreach ($zip in $inputs) { (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() })
    $joined = $handoff.byArchiveSha256[$sha[0]]
    Assert-Equal $joined.groupsByState.'start-and-stop-retained' 2 'Two independent lease keys join across rotation'
    Assert-Equal $joined.groupsByState.'start-only' 2 'Initial lease and previous writer retain only starts'
    Assert-Equal $joined.retainedRowsByEvent.'native-lease-keepalive-refreshed' 2 'Do not count Native detail or nested copies'
    $attribution = $joined.exportWriterAttributionV1
    Assert-Equal $attribution.state 'reported-export-writer-available' 'Manifest PID and birth available'
    Assert-Equal $attribution.retainedRowsByWriterAndEvent.'export-writer'.'native-lease-keepalive-refreshed' 1 'Current export writer'
    Assert-Equal $attribution.retainedRowsByWriterAndEvent.'same-pid-other-birth'.'native-lease-keepalive-refreshed' 1 'Prior process with reused PID'
    $replacement = $joined.groupExamplesByState.'start-and-stop-retained'[0]
    Assert-Equal $replacement.leaseSequence '2' 'Late replacement uses the retired lease, not its successor'
    $start = $replacement.events.'native-lease-keepalive-refreshed'.example
    $stop = $replacement.events.'native-lease-keepalive-stopped'.example
    Assert-Equal $start.member 'fan-lifecycle.log' 'Late start locate in active volume'
    Assert-Equal $stop.member 'fan-lifecycle.log.1' 'Earlier stop locate in rotated volume'
    Assert-Equal $handoff.byArchiveSha256[$sha[1]].groupsByState.'ambiguous-boundary' 1 'Duplicate physical starts stay ambiguous'
    $old = $handoff.byArchiveSha256[$sha[2]]
    Assert-Equal $old.unresolvedRowsByState.'sequence-not-reported' 1 'Legacy row remains unresolved'
    Assert-Equal $old.exportWriterAttributionV1.retainedRowsByWriterAndEvent.'export-writer-unresolved'.'native-lease-keepalive-refreshed' 1 'Missing manifest never implies current writer'
    Assert-Equal $old.groupsByState.Count 0 'Legacy row did not join another archive'
    foreach ($witness in @(@{ locator = $start; raw = $rows[3] }, @{ locator = $stop; raw = $rows[1] })) {
        $loc = $witness.locator
        $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($witness.raw + "`n"))).ToLowerInvariant()
        Assert-Equal $loc.rawLineSha256 $digest 'Fan evidence hashes the original LF-terminated row'
        $readback = & $Python -B (Join-Path $PSScriptRoot 'verify_log_line_locator.py') --zip $inputs[0] `
            --archive-sha256 $sha[0] --member $loc.member --occurrence $loc.archiveEntryOccurrence `
            --line $loc.line --offset $loc.byteOffset --length $loc.byteLength --line-sha256 $loc.rawLineSha256
        Assert-Equal $LASTEXITCODE 0 'Fan evidence is directly replayable'
        Assert-Equal ($readback | ConvertFrom-Json).state 'verified-line-bytes' 'Fan locator verification'
    }
}

Invoke-YmccWorkspaceFixture -Prefix 'ymcc-joint-audit' -SingleScratch -OutputDirectory $OutputDirectory -ToolsDirectory $PSScriptRoot -Action {
    param($root)
    if (!$OutputDirectory) {
        foreach ($probe in @(
            @{ Path = ''; Reason = 'Fixture scratch slot is already occupied' },
            @{ Path = $root; Reason = 'Explicit evidence cannot use the reserved fixture scratch slot' },
            @{ Path = (Join-Path $root 'nested'); Reason = 'Explicit evidence cannot use the reserved fixture scratch slot' }
        )) {
            $message = $null
            try {
                Invoke-YmccWorkspaceFixture -Prefix 'ymcc-joint-audit' -SingleScratch -OutputDirectory $probe.Path -ToolsDirectory $PSScriptRoot -Action {
                    throw 'Unexpected second scratch action'
                }
            } catch { $message = $_.Exception.Message }
            Assert-Equal ($message -like ($probe.Reason + '*')) $true 'Occupied slot/explicit overlap refused before a second action'
        }
        Assert-Equal @(Get-ChildItem -LiteralPath $root -Force).Count 0 'Rejected launches leave the owned slot untouched'
    }
    $first = New-TestZip 'first [literal].zip' "{}`n"
    $second = New-TestZip 'second with spaces.zip' "{}`n{}`n"
    $partial = New-TestZip 'partial.zip' "{}`n{bad}`n"
    $completeOut = Join-Path $root 'complete output'
    $partialOut = Join-Path $root 'partial output'
    Assert-Run $completeOut @($second, $first) 0 'verified'
    Assert-Run $partialOut @($first, $partial, $first) 1 'verified-incomplete'

    $aclOp = '{"schema":1,"id":"37-400-1","writerPid":37,"writerProcessCreation100ns":"10","ordinal":"1","startedTickMs":"400","scope":"admitted-ordinary-log-export;diagnostic-correlation-only"}'
    $aclRow = '{"event":"fan-session-acl-refused","object":"fan-directory","reason":"FAN_SESSION_ACL_FOREIGN_OWNER","pid":37,"writerProcessCreation100ns":"10"}'
    $aclZip = New-TestZip 'acl.zip' "$aclRow`n" "processId=37`nexportOperation=$aclOp`n" 'fan-lifecycle.log.1'
    $aclOut = Join-Path $root 'fan acl output'
    Assert-Run $aclOut @($aclZip, $first) 0 'verified'
    $acl = (Get-Content -LiteralPath (Join-Path $aclOut 'ai-handoff.json') -Raw | ConvertFrom-Json -AsHashtable).lane.fanAclRefusalsV1
    $aclHash = (Get-FileHash -LiteralPath $aclZip).Hash.ToLowerInvariant()
    Assert-Equal $acl.state 'verified' 'Fan ACL replay in joint handoff'
    $aclMatch = $acl.byArchiveSha256[$aclHash]
    Assert-Equal $aclMatch.writerRelations.'export-writer' 1 'Fan ACL same manifest writer count'
    $aclLocator = $aclMatch.members[0].exportWriterWitnessesV1.rows[0].rawLineLocationV1
    Assert-Equal $aclLocator.member 'fan-lifecycle.log.1' 'Fan ACL rotation locator'
    $aclLineHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("$aclRow`n"))).ToLowerInvariant()
    Assert-Equal $aclLocator.rawLineSha256 $aclLineHash 'Fan ACL locator preserves original LF bytes'

    $focusZips = @(foreach ($tick in 400, 500) {
        $enabled = $tick -eq 500
        $operation = @{schema=1; id="37-$tick-1"; writerPid=37; writerProcessCreation100ns='10';
            ordinal='1'; startedTickMs=[string]$tick; scope='admitted-ordinary-log-export;diagnostic-correlation-only'}
        $events = @(if ($enabled) { @{sequence=8} })
        $sidecar = @{exportEntry='logs.exportAll'; edgeDrainAtExport=@{attempted=$true; drained=$true; enabled=$enabled;
            emissionAttempted=$true; status='emission-attempted-no-sink-ack'; drainId=4; events=$events.Count;
            lastEventSequence=$(if ($enabled) {8} else {0}); overwritten=0; recorderContention=0}}
        if (!$enabled) { $sidecar.exportOperation = $operation; $sidecar.edgeDrainAtExport.discardedOnConfig = 3 }
        $op = $operation | ConvertTo-Json -Compress
        $edge = @{event='input-edge-window'; schemaVersion=1; writerEnvelopeSchema=1; writerPid=37;
            writerProcessCreation100ns='10'; enabled=$enabled; drainId=4; drainTick=$tick+1;
            events=$events; overwrittenOldest=0; droppedContention=0;
            discardedOnConfig=$(if ($enabled) {0} else {3}); coverage='explicit boundary context'}
        $row = $edge | ConvertTo-Json -Depth 4 -Compress
        $shortcut = '{"event":"focus-shortcut-input"}'
        New-TestZip "focus-$tick.zip" "$row`n$shortcut`n" "processId=37`nexportOperation=$op`n" 'focus-trace.log.1' `
            ($sidecar | ConvertTo-Json -Depth 4 -Compress)
    })
    $focusOut = Join-Path $root 'focus output'
    Assert-Run $focusOut $focusZips 0 'verified'
    $focus = (Get-Content -LiteralPath (Join-Path $focusOut 'ai-handoff.json') -Raw | ConvertFrom-Json).focusExportDrainV1
    Assert-Equal $focus.state 'replayed-verified-inputs' 'Focus ZIP replay'
    Assert-Equal ($focus.inputs.state -join ',') 'matching-retained-reported-drain,legacy-candidate-only' 'Focus drain binding states'
    Assert-Equal $focus.inputs[0].focusRow.member 'focus-trace.log.1' 'Focus rotation member'
    Assert-Equal $focus.inputs[0].diagnosticsEnabledAtDrain $false 'Focus discard boundary does not imply enabled capture'
    Assert-Equal $focus.inputs[0].receiptDiscardedOnConfig 3 'Focus receipt discard count'
    Assert-Equal $focus.inputs[0].focusRowDiscardedOnConfig 3 'Focus retained discard count'
    Assert-Equal $focus.inputs[0].inputAbsenceProven $false 'Focus discard boundary does not prove input absence'
    Assert-Equal $focus.inputs[0].archiveSha256 (Get-FileHash -LiteralPath $focusZips[0]).Hash.ToLowerInvariant() 'Focus locator archive identity'
    $activity = $focus.inputs[0].activityLanesV1
    Assert-Equal $activity.state 'retained-scan' 'Activity lane replay in final handoff'
    $groups = $activity.members[0].groups
    Assert-Equal ($groups.kind -join ',') 'edge-window,shortcut-boundary' 'Keep windows and shortcut boundaries separate'
    Assert-Equal $groups[0].encoding 'full-scope' 'Full edge boundary stays explicit'
    $expectedSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes('{"event":"focus-shortcut-input"}' + "`n"))).ToLowerInvariant()
    Assert-Equal $groups[1].firstRetainedRow.rawLineSha256 $expectedSha 'Shortcut boundary locator hashes original LF bytes'
    if ($WithNativeFanFixture) { Assert-NativeFanHandoff $python }
    $reordered = Join-Path $focusOut 'reordered-handoff.json'
    $null = & $python -B (Join-Path $PSScriptRoot 'build_joint_log_handoff.py') `
        --summary (Join-Path $focusOut 'decisions.json') --verifier (Join-Path $focusOut 'verifier.json') `
        --zip $focusZips[1] --zip $focusZips[0] --output $reordered 2>&1
    Assert-Equal $LASTEXITCODE 2 'Focus replay rejects reordered ZIPs'
    Assert-Equal (Test-Path -LiteralPath $reordered) $false 'No handoff for reordered ZIPs'

    $package = New-TestZip 'field-package.zip' 'fixture exe' '' 'YeManCC/YeManCC.exe'
    $exe = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes('fixture exe'))).ToLowerInvariant()
    $receipt = Join-Path $root 'field package receipt.json'
    @{zipSha256=(Get-FileHash -LiteralPath $package).Hash; nativeSha256=$exe} |
        ConvertTo-Json | Set-Content -LiteralPath $receipt -Encoding utf8
    $nativeRotationInput = if ($NativeRotationEvidence) {
        Get-Content -LiteralPath $NativeRotationEvidence -Raw | ConvertFrom-Json -AsHashtable
    }
    $nativeRotationWrapper = $nativeRotationInput.bufferedNativeLogEvidence
    $nativeCaptureTick = $nativeRotationWrapper.domainSnapshotTickMs
    $fieldZips = @(foreach ($label in 'off','on') {
        $ordinal = if ($label -eq 'off') { '1' } else { '2' }
        $flag = if ($label -eq 'off') { 0 } else { 1 }
        $startedTick = if ($label -eq 'off' -and $nativeRotationWrapper) { '390' } else { '400' }
        $operation = @{schema=1; id="37-$startedTick-$ordinal"; writerPid=37; writerProcessCreation100ns='10';
            ordinal=$ordinal; startedTickMs=$startedTick; scope='admitted-ordinary-log-export;diagnostic-correlation-only'} |
            ConvertTo-Json -Compress
        $hostFlagObservation = if ($label -eq 'off') { 'missing' } else { 'empty' }
        $manifest = "processId=37`nnativeSha256=$exe`nexportOperation=$operation`ndetailedLogging=$label`ndomainLogsVirtual=$flag`nfanDiagnosticEnabled=$flag`nfanHostLoggingFlagV1=$hostFlagObservation`n"
        $wait = '{"event":"native-foreground-isolation","pid":37,"writerProcessCreation100ns":"10","phase":"restore-wait","reason":"same-cycle-helper-still-live","helperPending":true,"refreshFailed":false}'
        $repeat = $wait.Replace('"helperPending":true','"helperPending":true,"foregroundWaitRepeat":true') + "`r`n"
        $terminal = '{"event":"native-foreground-isolation","pid":37,"writerProcessCreation100ns":"10","phase":"refresh-completed","reason":"same-helper-terminal-receipt","helperPending":false,"helperExitCode":0,"helperFailure":""}'
        $extra = if ($label -eq 'on') {
            @{'native-detail.log'=$repeat; 'native-detail.log.1'=$repeat.Replace('"10"','"9"'); 'nested/native-detail.log'=$repeat;
              'virtual-gamepad-samples.log'=('{"event":"input-idle-window","writerEnvelopeSchema":1,"writerPid":37,"writerProcessCreation100ns":"10","time":"2026-12-07T14:15:00.000"}' + "`n");
              'log-export-snapshot.json'='{"schemaVersion":1,"evidenceScope":"actual-staged-files","files":[{"entry":"virtual-gamepad-samples.log.1","status":"rotated-log-disappeared-before-snapshot","originalBytesRetained":false}]}';
              'yeman-fan-host-runtime.log'=('{"eventName":"oem.power-boundary-sample","details":{"state":"entered"}}' + "`n")}
        } else {
            @{'fan-host-fault.log'=('{"eventName":"oem.power-boundary","details":{"state":"scope-ended"}}' + "`n")}
        }
        if ($label -eq 'on') {
            $wrapperEvidence = if ($nativeRotationWrapper) {
                # Archive fixture uses PID 37 throughout; preserve the Native tick and slot payloads.
                $nativeRotationWrapper.writerPid = 37
                $nativeRotationWrapper
            } else {
                $slot = if ($nativeRotationInput) { $nativeRotationInput } else {
                    @{file='virtual-gamepad-samples.log'; failureObservations=0; counterSaturated=$false; pendingRows=0;
                      streamOpen=$false; streamGood=$true; first=$null; last=$null;
                      rotationObservationsV1=@{attempts=3; reopenedBelowLimit=2; reopenedAtOrAboveLimit=0}}
                }
                @{
                    schemaVersion=1; writerPid=37; counterLimit=9007199254740991L;
                    evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof';
                    snapshotAtomicAcrossSinks=$false; fileWriteProof=$false; sinks=@($slot)
                }
            }
        } elseif ($nativeRotationWrapper) {
            $wrapperEvidence = @{
                schemaVersion=1; writerPid=37; counterLimit=9007199254740991L;
                evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof';
                snapshotAtomicAcrossSinks=$false; fileWriteProof=$false; domainSnapshotTickMs='395';
                sinks=@(@{file='virtual-gamepad-samples.log'; failureObservations=0; counterSaturated=$false; pendingRows=0;
                    streamOpen=$false; streamGood=$true; first=$null; last=$null;
                    rotationObservationsV1=@{attempts=1; reopenedBelowLimit=1; reopenedAtOrAboveLimit=0}})
            }
        } else { $wrapperEvidence = $null }
        if ($wrapperEvidence) {
            $extra['log-export-availability.json'] = @{
                schemaVersion=1; evidenceScope='discovery-before-snapshot-not-packed-byte-proof'; files=@();
                exportOperation=($operation | ConvertFrom-Json -AsHashtable);
                bufferedNativeLogEvidence=$wrapperEvidence
            } | ConvertTo-Json -Depth 12 -Compress
        }
        New-TestZip -Name "field-$label.zip" -Text "$wait`n$terminal`n" -Manifest $manifest -AdditionalMembers $extra
    })
    $fieldArgs = @{Package=$package; PackageReceipt=$receipt}
    $fieldOut = Join-Path $root 'field output'
    $offWindow = @('2026-12-07T14:10:00.000', '2026-12-07T14:11:00.000')
    $onWindow = @('2026-12-07T14:15:00.000', '2026-12-07T14:16:00.000')
    $unpaired = Join-Path $root 'field unpaired window'
    $windowRejected = $false
    try { & $wrapper -PythonCommand $python @fieldArgs -HighOff $fieldZips[0] -HighOn $fieldZips[1] -OffVirtualLocalWindow $offWindow -OutputDirectory $unpaired }
    catch { $windowRejected = $_.Exception.Message -like 'Specify both OffVirtualLocalWindow*' }
    Assert-Equal $windowRejected $true 'One-sided virtual window is refused'
    Assert-Equal (Test-Path -LiteralPath $unpaired) $false 'No output for a one-sided virtual window'
    $offAction = @($offWindow | ForEach-Object { $_ + '+08:00' })
    $onAction = @('2026-12-07T15:15:00.000+09:00', '2026-12-07T15:16:00.000+09:00')
    $unpairedAction = Join-Path $root 'field unpaired action window'
    $actionRejected = $false
    try { & $wrapper -PythonCommand $python @fieldArgs -HighOff $fieldZips[0] -HighOn $fieldZips[1] -OffActionWindow $offAction -OutputDirectory $unpairedAction }
    catch { $actionRejected = $_.Exception.Message -like 'Specify both OffActionWindow*' }
    Assert-Equal $actionRejected $true 'One-sided action window is refused'
    Assert-Equal (Test-Path -LiteralPath $unpairedAction) $false 'No output for a one-sided action window'
    $fieldText = @(& $wrapper -PythonCommand $python @fieldArgs -HighOff $fieldZips[0] -HighOn $fieldZips[1] -OutputDirectory $fieldOut `
        -OffVirtualLocalWindow $offWindow -OnVirtualLocalWindow $onWindow -OffActionWindow $offAction -OnActionWindow $onAction)
    Assert-Equal $LASTEXITCODE 0 'Field pair accepted for offline audit'
    $fieldHeadline = $fieldText[-1] | ConvertFrom-Json
    Assert-Equal $fieldHeadline.fieldInputState 'candidate-pair' 'Candidate pair state'
    Assert-Equal $fieldHeadline.fieldAuditInputBinding 'same-ordered-inputs' 'Audited field digests'
    Assert-Equal (Test-Path -LiteralPath $fieldHeadline.handoff) $true 'Candidate pair handoff exists'
    $preflight = Get-Content -LiteralPath $fieldHeadline.fieldPreflight -Raw | ConvertFrom-Json
    Assert-Equal $preflight.labeledHighOff.zipSha256 (Get-FileHash -LiteralPath $fieldZips[0]).Hash.ToLowerInvariant() 'Off ZIP bound'
    Assert-Equal $preflight.labeledHighOn.zipSha256 (Get-FileHash -LiteralPath $fieldZips[1]).Hash.ToLowerInvariant() 'On ZIP bound'
    $fieldBinding = Get-Content -LiteralPath $fieldHeadline.fieldBindingReceipt -Raw | ConvertFrom-Json
    foreach ($name in 'retainedPairActionWindowsV1','virtualPairWindowChecksV1','virtualPairPeriodicObservationsV1','virtualPairOptimizationReviewV1') {
        Assert-Equal ($fieldBinding.$name | ConvertTo-Json -Depth 30 -Compress) `
            ($preflight.$name | ConvertTo-Json -Depth 30 -Compress) "Complete preflight projection: $name"
    }
    $action = $fieldBinding.retainedPairActionWindowsV1
    Assert-Equal $action.off.zipSha256 $preflight.labeledHighOff.zipSha256 'Off action window ZIP bound'
    Assert-Equal $action.on.zipSha256 $preflight.labeledHighOn.zipSha256 'On action window ZIP bound'
    $alignment = $fieldBinding.virtualPairWindowChecksV1.actionWindowAlignmentV1
    $rawBinding = [System.Text.Json.JsonDocument]::Parse([IO.File]::ReadAllText($fieldHeadline.fieldBindingReceipt))
    try {
        $rawAlignment = $rawBinding.RootElement.GetProperty('virtualPairWindowChecksV1').GetProperty('actionWindowAlignmentV1')
        foreach ($item in @(@{arm='off'; bounds=$offAction}, @{arm='on'; bounds=$onAction})) {
            $bounds = @($rawAlignment.GetProperty($item.arm).GetProperty('actionBoundsWithOffsets').EnumerateArray() |
                ForEach-Object { $_.GetString() })
            Assert-Equal ($bounds -join ',') ($item.bounds -join ',') "Original offsets retained: $($item.arm)"
        }
    } finally { $rawBinding.Dispose() }
    Assert-Equal $alignment.off.sameWallBounds $true 'Off windows align'
    Assert-Equal $alignment.on.sameWallBounds $false 'On windows differ in wall time'
    $virtual = $fieldBinding.virtualPairPeriodicObservationsV1
    Assert-Equal $virtual.off.zipSha256 $preflight.labeledHighOff.zipSha256 'Off virtual window ZIP bound'
    Assert-Equal $virtual.on.zipSha256 $preflight.labeledHighOn.zipSha256 'On virtual window ZIP bound'
    Assert-Equal $virtual.off.bufferReview.rotationObservationsV1.Count $(if ($nativeRotationWrapper) { 1 } else { 0 }) 'Off snapshot has only the supplied slots'
    $rotation = $virtual.on.bufferReview.rotationObservationsV1
    Assert-Equal $rotation.Count $(if ($nativeRotationWrapper) { 2 } else { 1 }) 'Expected virtual rotation slots survive the field binding'
    $sampleRotation = $rotation | Where-Object member -ceq 'virtual-gamepad-samples.log'
    Assert-Equal $sampleRotation.attempts 3 'Rotation attempts survive projection'
    Assert-Equal $sampleRotation.unknownOutcomeAttempts 1 'Unknown attempt is not a known reopen'
    if ($NativeRotationEvidence) {
        Assert-Equal $sampleRotation.reopenedBelowLimit 1 'Native below-limit count bound'
        Assert-Equal $sampleRotation.reopenedAtOrAboveLimit 1 'Native at-limit count bound'
        Assert-Equal $virtual.on.bufferReview.rotationLimitWitnessesV1[0].reportedEndpoints.first.tick 200 'Native failure endpoint bound'
    }
    $bufferSource = $fieldBinding.retainedLaneEvidenceV1.on.exportMemberInventorySourcesV1.virtualBufferSlotsV1
    $snapshotComparison = $fieldBinding.retainedPairDeltaV1.virtualRotationSnapshotsV1
    if ($nativeRotationWrapper) {
        Assert-Equal $bufferSource.domainSnapshotClockV1.state 'reported' 'Native capture clock qualified'
        Assert-Equal $bufferSource.domainSnapshotClockV1.tickMs $nativeCaptureTick 'Original Native capture tick bound'
        $archive = [IO.Compression.ZipFile]::OpenRead($fieldZips[1])
        try {
            $stream = $archive.GetEntry('log-export-availability.json').Open()
            try { $memberSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant() }
            finally { $stream.Dispose() }
        } finally { $archive.Dispose() }
        Assert-Equal $bufferSource.receiptSha256 $memberSha 'Raw availability member digest bound'
        Assert-Equal $snapshotComparison.state 'reviewed-ordered-snapshots' 'Snapshots are comparable in reported export order'
        Assert-Equal $snapshotComparison.earlierLabel 'off' 'Earlier snapshot is the synthetic baseline'
        Assert-Equal $snapshotComparison.laterLabel 'on' 'Later snapshot carries the Native capture'
        Assert-Equal $snapshotComparison.captureClockV1.state 'reported-increasing' 'Both snapshot clocks are strictly ordered'
        Assert-Equal $snapshotComparison.captureClockV1.byLabel.off.tickMs '395' 'Synthetic baseline tick is preserved'
        Assert-Equal $snapshotComparison.captureClockV1.byLabel.on.tickMs $nativeCaptureTick 'Native clock is preserved in ordered comparison'
        Assert-Equal $snapshotComparison.receiptSha256ByLabel.on $memberSha 'Comparison binds to actual later ZIP receipt'
        $offReceipt = $fieldBinding.retainedLaneEvidenceV1.off.exportMemberInventorySourcesV1.virtualBufferSlotsV1
        Assert-Equal $snapshotComparison.receiptSha256ByLabel.off $offReceipt.receiptSha256 'Comparison binds to the earlier receipt'
        $sampleDelta = $snapshotComparison.members | Where-Object member -ceq 'virtual-gamepad-samples.log'
        Assert-Equal $sampleDelta.state 'snapshot-difference-observed' 'Sample snapshot difference survives joint binding'
        Assert-Equal $sampleDelta.difference.attempts 2 'Two more attempts reported'
        Assert-Equal $sampleDelta.difference.reopenedBelowLimit 0 'No additional below-limit outcomes reported'
        Assert-Equal $sampleDelta.difference.reopenedAtOrAboveLimit 1 'One additional at-limit outcome reported'
        Assert-Equal $sampleDelta.difference.unknownOutcomeAttempts 1 'One additional unknown outcome reported'
        $eventDelta = $snapshotComparison.members | Where-Object member -ceq 'virtual-gamepad.log'
        Assert-Equal $eventDelta.state 'counter-evidence-missing' 'Missing earlier event slot is not inferred as zero'
        Assert-Equal ($eventDelta.PSObject.Properties.Name -contains 'difference') $false 'No event counter difference calculated'
    } else {
        Assert-Equal $bufferSource.domainSnapshotClockV1.state 'not-reported' 'Old wrapper does not acquire an invented capture clock'
        Assert-Equal $snapshotComparison.state 'reported-export-order-unqualified' 'Equal export start ticks do not produce differences'
    }
    Assert-Equal $virtual.off.retainedCoverageState 'no-selected-retained-volumes-readable' 'No readable Off volumes is not zero writes'
    Assert-Equal $virtual.on.observationState 'bound-rows-observed' 'On window retains a sample'
    Assert-Equal $virtual.on.retainedCoverageState 'retained-evidence-gap-indicated' 'On sample does not hide a gap'
    $optimization = $fieldBinding.virtualPairOptimizationReviewV1
    Assert-Equal $optimization.state 'resolve-evidence-gaps' 'Joint binding retains the unresolved optimization review'
    Assert-Equal ($optimization.blockers -contains 'on:retained-evidence-gap-indicated') $true 'On gap is actionable'
    Assert-Equal ($optimization.blockers -contains 'on:action-and-virtual-wall-bounds-differ') $true 'On time mismatch is actionable'
    $gap = $virtual.on.members | Where-Object member -eq 'virtual-gamepad-samples.log.1'
    Assert-Equal $gap.exportMemberPresenceV1.snapshot 'reported-rotation-disappeared' 'Snapshot receipt travels with the missing volume'
    Assert-Equal $fieldBinding.state 'same-ordered-inputs' 'Saved field input binding'
    Assert-Equal $fieldBinding.packageSha256 (Get-FileHash -LiteralPath $package).Hash.ToLowerInvariant() 'Bound test package'
    Assert-Equal $fieldBinding.expectedNativeSha256 $exe 'Bound native digest'
    Assert-Equal ($fieldBinding.orderedLogInputs.label -join ',') 'off,on' 'Bound label order'
    Assert-Equal $fieldBinding.retainedLaneEvidenceV1.off.zipSha256 $preflight.labeledHighOff.zipSha256 'Off retained lane ZIP bound'
    Assert-Equal $fieldBinding.retainedLaneEvidenceV1.on.zipSha256 $preflight.labeledHighOn.zipSha256 'On retained lane ZIP bound'
    $memberComparison = $fieldBinding.retainedPairMemberComparisonV1
    Assert-Equal $memberComparison.offArchiveSha256 $preflight.labeledHighOff.zipSha256 'Member comparison off ZIP bound'
    Assert-Equal $memberComparison.onArchiveSha256 $preflight.labeledHighOn.zipSha256 'Member comparison on ZIP bound'
    $sampleComparison = $memberComparison.members | Where-Object member -eq 'virtual-gamepad-samples.log'
    Assert-Equal $sampleComparison.state 'not-comparable' 'Missing sample member is not a byte comparison'
    Assert-Equal $fieldBinding.reportedModelComparisonV1.state 'not-comparable' 'Missing model does not assert a match'
    Assert-Equal $fieldBinding.fanExportReadingsV1.off.state 'off' 'Off Fan API reading is bound'
    Assert-Equal $fieldBinding.fanExportReadingsV1.on.virtualExportComparison 'agrees' 'On Fan API reading corroborates only the export reading'
    Assert-Equal $fieldBinding.fanHostFlagExportReadingsV1.off.state 'missing' 'Off Host flag observation persisted'
    Assert-Equal $fieldBinding.fanHostFlagExportReadingsV1.on.nativeExportComparison 'disagrees' 'Empty Host flag is not conflated with Native on'
    Assert-Equal $fieldBinding.fanPayloadDiskComparisonV1.off.'YeManFanHost.dll'.state 'package-pin-not-provided' 'Legacy receipt lacks a Host identity pin'
    $offSample = $fieldBinding.retainedLaneEvidenceV1.off.members | Where-Object member -eq 'virtual-gamepad-samples.log'
    $onSample = $fieldBinding.retainedLaneEvidenceV1.on.members | Where-Object member -eq 'virtual-gamepad-samples.log'
    Assert-Equal $offSample.state 'missing-member' 'Off missing member is explicit'
    Assert-Equal $onSample.virtualGamepadFrequencyV1[0].kind 'periodic-sample' 'On sample is retained'
    Assert-Equal $onSample.virtualGamepadFrequencyV1[0].reportedWriter 'export-writer' 'On sample writer is exact'
    $offFan = $fieldBinding.retainedLaneEvidenceV1.off.members | Where-Object member -eq 'fan-host-fault.log'
    $onFan = $fieldBinding.retainedLaneEvidenceV1.on.members | Where-Object member -eq 'yeman-fan-host-runtime.log'
    Assert-Equal $offFan.fanPowerBoundaryVolumeV1[0].route 'gate-free-ledger' 'Off keeps the fan fault boundary'
    Assert-Equal $offFan.fanPowerBoundaryVolumeV1[0].phase 'scope-ended' 'Off keeps the fan scope end'
    Assert-Equal $onFan.fanPowerBoundaryVolumeV1[0].route 'gated-sample' 'On reports fan samples separately'
    Assert-Equal $fieldBinding.verifierExitCode 0 'Bound verifier exit code'
    Assert-Equal $fieldHeadline.foregroundWaitEvidenceState 'retained-lane-pattern-observed' 'Both arms have the expected retained rows'
    Assert-Equal $fieldBinding.foregroundWaitEvidenceV1.fieldAcceptance 'not-determined' 'Retained rows are not field acceptance'
    Assert-Equal ($fieldBinding.foregroundWaitEvidenceV1.eventsWithExpectedRetainedRows -join ',') 'native-foreground-isolation' 'Matched event family'
    $foreground = (Get-Content -LiteralPath $fieldHeadline.handoff -Raw | ConvertFrom-Json -AsHashtable).lane.foregroundWaitLanesV1
    Assert-Equal $foreground.state 'verified' 'Foreground lane evidence state'
    $offForeground = $foreground.byArchiveSha256[$preflight.labeledHighOff.zipSha256]
    $onForeground = $foreground.byArchiveSha256[$preflight.labeledHighOn.zipSha256]
    Assert-Equal $offForeground.groups.Count 2 'Off example retains wait and terminal'
    Assert-Equal $onForeground.groups.Count 4 'Current detail and historical rotation; nested copy ignored'
    $currentWait = @($onForeground.groups | Where-Object { $_.lane -eq 'detail' -and $_.reportedWriter -eq 'export-writer' })
    Assert-Equal $currentWait.Count 1 'One current detailed wait group'
    Assert-Equal $currentWait[0].observation 'reported-repeat-wait' 'Repeat is explicit'
    Assert-Equal $currentWait[0].volume 'active' 'Current detail member'
    $historyWait = @($onForeground.groups | Where-Object { $_.reportedWriter -eq 'same-pid-other-birth' })
    Assert-Equal $historyWait.Count 1 'Prior process with reused PID remains separate'
    Assert-Equal $historyWait[0].volume 'rotation' 'Rotation remains separate from active member'
    $loc = $currentWait[0].firstRow
    $verifiedWait = & $python -B (Join-Path $PSScriptRoot 'verify_log_line_locator.py') --zip $fieldZips[1] `
        --archive-sha256 $loc.archiveSha256 --member $loc.member --occurrence $loc.archiveEntryOccurrence `
        --line $loc.line --offset $loc.byteOffset --length $loc.byteLength --line-sha256 $loc.rawLineSha256
    Assert-Equal $LASTEXITCODE 0 'Foreground wait locator replays against original ZIP'
    Assert-Equal ($verifiedWait | ConvertFrom-Json).state 'verified-line-bytes' 'Foreground witness state'
    $onManifest = "processId=37`nnativeSha256=$exe`nexportOperation=$operation`ndetailedLogging=on`ndomainLogsVirtual=1`n"
    $offManifest = $onManifest.Replace('37-400-2','37-400-1').Replace('"ordinal":"2"','"ordinal":"1"').Replace('detailedLogging=on','detailedLogging=off').Replace('domainLogsVirtual=1','domainLogsVirtual=0')
    $noExercise = New-TestZip 'field-no-exercise.zip' "{}`n" $onManifest
    $oppositeLane = New-TestZip -Name 'field-opposite.zip' -Text "$wait`n" -Manifest $onManifest `
        -AdditionalMembers @{'native-detail.log'="$terminal`n"}
    $retainedOff = New-TestZip -Name 'field-off-retained.zip' -Text "$wait`n$terminal`n" -Manifest $offManifest `
        -AdditionalMembers @{'native-detail.log'=$repeat}
    foreach ($case in @(
        @{off=$fieldZips[0]; on=$noExercise; state='insufficient-targeted-witnesses'},
        @{off=$fieldZips[0]; on=$oppositeLane; state='opposite-lane-witness-present'},
        @{off=$retainedOff; on=$fieldZips[1]; state='off-detail-retained-origin-time-unverified'}
    )) {
        $target = Join-Path $root $case.state
        $line = @(& $wrapper -PythonCommand $python @fieldArgs -HighOff $case.off -HighOn $case.on -OutputDirectory $target)[-1] | ConvertFrom-Json
        Assert-Equal $line.fieldInputState 'candidate-pair' "Preflight independent of evidence: $($case.state)"
        Assert-Equal $line.foregroundWaitEvidenceState $case.state 'Field foreground evidence classification'
    }
    for ($i=0; $i -lt 2; $i++) {
        Assert-Equal $fieldBinding.orderedLogInputs[$i].sha256 (Get-FileHash -LiteralPath $fieldZips[$i]).Hash.ToLowerInvariant() "Bound input SHA-256 $i"
        Assert-Equal $fieldBinding.orderedLogInputs[$i].bytes (Get-Item -LiteralPath $fieldZips[$i]).Length "Bound input bytes $i"
    }
    foreach ($artifact in @($fieldBinding.preflight, $fieldBinding.verifier, $fieldBinding.handoff)) {
        $path = Join-Path $fieldOut $artifact.fileName
        Assert-Equal $artifact.sha256 (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() "$($artifact.fileName) SHA-256"
        Assert-Equal $artifact.byteLength (Get-Item -LiteralPath $path).Length "$($artifact.fileName) bytes"
    }
    $rejectOut = Join-Path $root 'reversed field output'
    $rejected = & $wrapper -PythonCommand $python @fieldArgs -HighOff $fieldZips[1] -HighOn $fieldZips[0] -OutputDirectory $rejectOut
    Assert-Equal $LASTEXITCODE 1 'Reversed field labels rejected'
    Assert-Equal ($rejected | ConvertFrom-Json).fieldInputState 'not-admitted' 'Rejected pair state'
    Assert-Equal ((Get-ChildItem -LiteralPath $rejectOut).Name -join ',') 'field-inputs.json' 'Rejection retains only preflight evidence'

    $asset = '{"event":"key-feedback-sound-unavailable","file":"deck_ui_ok.wav","pid":37,"writerProcessCreation100ns":"10"}'
    $audioZips = @(foreach ($index in 0..3) {
        $writerPid = if ($index -lt 2) { 37 } else { 38 }
        $birth = if ($index -lt 2) { '10' } else { '11' }
        $tick = 400 + $index
        $operation = @{schema=1; id="$writerPid-$tick-1"; writerPid=$writerPid; writerProcessCreation100ns=$birth;
            ordinal='1'; startedTickMs=[string]$tick; scope='admitted-ordinary-log-export;diagnostic-correlation-only'} |
            ConvertTo-Json -Compress
        $member = if ($index -eq 3) { "$asset`n{}`n" } else { "$asset`n" }
        New-TestZip "audio-$index.zip" $member "processId=$writerPid`nexportOperation=$operation`n"
    })
    $audioOut = Join-Path $root 'audio output'
    Assert-Run $audioOut $audioZips 0 'verified'
    $audioHandoff = (Get-Content -LiteralPath (Join-Path $audioOut 'ai-handoff.json') -Raw | ConvertFrom-Json).keyFeedback
    Assert-Equal $audioHandoff.inputs[0].failureEvidenceV1.namedAssetReadCopiesByReason.'not-reported' 1 'Named audio receipt with no reason'
    Assert-Equal $audioHandoff.inputs[2].failureEvidenceV1.assetReadReceiptState 'only-other-writer-receipts-retained' 'Historical receipt attribution'
    Assert-Equal $audioHandoff.inputs[3].failureEvidenceV1.assetReadReceiptState 'only-other-writer-receipts-retained' 'Historical receipt in changed member'
    $audioCopies = $audioHandoff.receiptComparison.namedAssetFirstWitnessCopiesV1
    Assert-Equal $audioCopies.matchingGroups 1 'Named audio groups across distinct ZIPs'
    Assert-Equal ($audioCopies.examples[0].references.inputIndex -join ',') '0,1' 'Exact export writer references'
    $retained = $audioHandoff.receiptComparison.namedAssetOtherWriterRetentionV1.examples[0]
    Assert-Equal ($retained.otherWriterOnlyReferences.inputIndex -join ',') '2' 'Identical member retained for another writer'
    $rawSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("$asset`n"))).ToLowerInvariant()
    Assert-Equal $audioCopies.examples[0].rawLineSha256 $rawSha 'Current raw line identity'
    Assert-Equal $retained.rawLineSha256 $rawSha 'Historical raw line identity'

    $guide = '{"event":"win5-menu-guide-read","schema":1,"slotDefaultsV1":1,"slots":[{"slot":0},{"slot":1},{"slot":2},{"slot":3}]}'
    $control = '{"event":"input-native-signal-window","formatVersion":1,"nativeSignalScopeSchema":1,"nativeControlFieldOrderSchema":1,"allObservedControls":{"schemaVersion":1}}'
    $changed = $guide.Insert(1, '"observationKind":"first-or-changed","readEpochsStable":true,"readStartedTick":97,"observedTick":100,"readWindowMs":3,"embeddedMenuVerified":false,')
    $sample = $guide.Insert(1, '"observationKind":"periodic-sample","readEpochsStable":false,"readStartedTick":105,"observedTick":111,"readWindowDerivedV1":1,')
    $invalid = $guide.Insert(1, '"observationKind":null,"readEpochsStable":1,"readWindowDerivedV1":1,"readWindowMs":2,')
    $catchup = $guide.Insert(1, '"observationKind":"omission-catchup","readEpochsStable":false,"readTopology":10,"readEpochMismatchV1":{"firstFailedCheck":"topology","observedValue":11},"observedTick":150,"omittedRows":3,"omissionReceiptV1":{"firstOmittedTick":120,"lastOmittedTick":140,"omittedSampledEdges":2},')
    $changedReceipt = $guide.Insert(1, '"observationKind":"first-or-changed","readEpochsStable":true,"observedTick":190,"omittedRows":2,"omissionReceiptV1":{"firstOmittedTick":151,"lastOmittedTick":160,"omittedSampledEdges":1},')
    $longSample = $sample.Replace(':111,', ':115,')
    $guideZip = New-TestZip 'guide.zip' "$guide`r`n$changed`n$sample`n$longSample`n$invalid`n$catchup`n$changedReceipt`n$control" '' 'native-detail.log.1'
    $guideOut = Join-Path $root 'guide output'
    Assert-Run $guideOut @($guideZip, $first) 0 'verified'
    $guideHandoff = Get-Content -LiteralPath (Join-Path $guideOut 'ai-handoff.json') -Raw | ConvertFrom-Json
    Assert-Equal $guideHandoff.lane.checks.win5GuideSlotEncodingWitnesses 'verified' 'Guide replay in AI handoff'
    $guideVerifier = Get-Content -LiteralPath (Join-Path $guideOut 'verifier.json') -Raw | ConvertFrom-Json
    Assert-Equal $guideVerifier.win5GuideSlotEncodingWitnesses.countsByState.verified 1 'Archive with Guide rows'
    Assert-Equal $guideVerifier.win5GuideSlotEncodingWitnesses.countsByState.'verified-no-guide-rows' 1 'Archive without Guide rows'
    $guideHash = (Get-FileHash -LiteralPath $guideZip).Hash.ToLowerInvariant()
    $guideMembers = $guideHandoff.lane.win5GuideObservationKindsV1.byArchiveSha256.$guideHash
    Assert-Equal $guideMembers.Count 1 'Only the member with Guide observations'
    Assert-Equal $guideMembers[0].member 'native-detail.log.1' 'Guide rotation name'
    Assert-Equal $guideMembers[0].archiveEntryOccurrence 0 'Guide member occurrence'
    $guideKinds = $guideMembers[0].groups | Group-Object -Property observationKind -AsHashTable
    Assert-Equal $guideKinds.Count 5 'Five distinct Guide observation kinds'
    Assert-Equal $guideKinds.'not-reported'[0].readEpochStability 'not-reported' 'Legacy Guide remains unclassified'
    Assert-Equal $guideKinds.invalid[0].readEpochStability 'invalid' 'Non-boolean stability rejected'
    Assert-Equal $guideKinds.'first-or-changed'[0].readEpochStability 'stable' 'Change observation stability'
    $periodic = $guideKinds.'periodic-sample'[0]
    Assert-Equal $periodic.readEpochStability 'unstable' 'Periodic observation independent of stability'
    Assert-Equal $periodic.rows 2 'Retained periodic rows'
    Assert-Equal $periodic.example.line 3 'First periodic physical line'
    Assert-Equal $periodic.example.byteOffset ([Text.Encoding]::UTF8.GetByteCount("$guide`r`n$changed`n")) 'Periodic byte offset'
    $periodicBytes = [Text.Encoding]::UTF8.GetBytes("$sample`n")
    Assert-Equal $periodic.physicalLineBytes (2 * $periodicBytes.Length) 'Retained periodic bytes'
    Assert-Equal $periodic.example.rawLineSha256 ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($periodicBytes)).ToLowerInvariant()) 'Periodic raw line hash'
    Assert-Equal $periodic.exampleReadEpochMismatchV1.state 'not-reported' 'No legacy instability cause backfill'
    $derivedWindow = $periodic.readWindowEvidenceV1.'derived-exact'
    Assert-Equal $derivedWindow.rows 2 'Derived window count'
    Assert-Equal $derivedWindow.minMs 6 'Minimum derived window within-row duration'
    Assert-Equal $derivedWindow.maxMs 10 'Maximum derived window within-row duration'
    Assert-Equal $derivedWindow.minLocator.line 3 'Minimum points to first sample'
    Assert-Equal $derivedWindow.maxLocator.line 4 'Maximum points to later sample'
    Assert-Equal $derivedWindow.maxLocator.byteOffset ($periodic.example.byteOffset + $periodicBytes.Length) 'Maximum byte offset'
    $longSampleBytes = [Text.Encoding]::UTF8.GetBytes("$longSample`n")
    Assert-Equal $derivedWindow.maxLocator.rawLineSha256 ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($longSampleBytes))).ToLowerInvariant() 'Maximum physical line hash'
    Assert-Equal $derivedWindow.example.embeddedMenuVerified $false 'Derived window does not certify menu'
    Assert-Equal $derivedWindow.locator.rawLineSha256 $periodic.example.rawLineSha256 'Exact derived window physical locator'
    Assert-Equal $guideKinds.'first-or-changed'[0].readWindowEvidenceV1.'inline-exact'.minMs 3 'Legacy inline exact window'
    Assert-Equal $guideKinds.'first-or-changed'[0].readWindowEvidenceV1.'not-reported'.locator.line 7 'Missing window remains unknown'
    $conflictingWindow = $guideKinds.invalid[0].readWindowEvidenceV1.'conflicting-inline-fields'
    Assert-Equal $conflictingWindow.locator.line 5 'Conflict retains physical line'
    Assert-Equal ($null -eq $conflictingWindow.maxMs) $true 'Conflict has no duration'
    Assert-Equal ($null -eq $conflictingWindow.maxLocator) $true 'Conflict has no maximum locator'
    $detailPrefix = New-TestZip 'guide-prefix.zip' "$sample`n" '' 'native-detail.log'
    $detailAppend = "`n$longSample`n[]`n{"
    $detailLong = New-TestZip 'guide-long.zip' "$sample`n$detailAppend" '' 'native-detail.log'
    $detailOut = Join-Path $root 'guide detail prefix output'
    Assert-Run $detailOut @($detailPrefix, $detailLong) 1 'verified-incomplete'
    $detailHandoff = (Get-Content -LiteralPath (Join-Path $detailOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane.crossArchiveLfDeltas
    Assert-Equal $detailHandoff.shorterSourceBindingState 'verified' 'Exact Native detail prefix binding'
    $detailDelta = $detailHandoff.domains.nativeDetail.nearestLfDeltaParse[0]
    Assert-Equal $detailDelta.shorterSource.archiveSha256 (Get-FileHash -LiteralPath $detailPrefix).Hash.ToLowerInvariant() 'Detail prefix archive identity'
    Assert-Equal $detailDelta.largerArchiveSha256 (Get-FileHash -LiteralPath $detailLong).Hash.ToLowerInvariant() 'Detail longer archive identity'
    Assert-Equal $detailDelta.appendedByteOffset $periodicBytes.Length 'Detail suffix byte offset'
    Assert-Equal $detailDelta.firstAppendedMemberLine 2 'Detail suffix line origin'
    Assert-Equal $detailDelta.completeLines 3 'Inherited row and unterminated tail excluded'
    Assert-Equal $detailDelta.validObjectRows 1 'Only appended complete object counted'
    Assert-Equal $detailDelta.blankLines 1 'Blank line counted separately'
    Assert-Equal $detailDelta.rejectedLinesByKind.'non-object' 1 'JSON array counted separately'
    Assert-Equal $detailDelta.unterminatedTailBytes 1 'Native detail tail not parsed as a complete row'
    $detailRank = $detailDelta.nativeEventVolumeV1.top[0]
    Assert-Equal $detailRank.event 'win5-menu-guide-read' 'Ranked explicit event'
    Assert-Equal $detailRank.rows 1 'Only the appended Guide row contributes to the rank'
    Assert-Equal $detailRank.physicalLineBytes $longSampleBytes.Length 'Physical bytes include newline'
    Assert-Equal $detailRank.first.line 2 'Rank locator line is relative to the suffix'
    Assert-Equal $detailRank.first.byteOffset 1 'Rank locator byte offset is relative to the suffix'
    Assert-Equal $detailRank.first.rawLineSha256 $derivedWindow.maxLocator.rawLineSha256 'Rank binds exact appended line'
    $catchupEvidence = $guideKinds.'omission-catchup'[0]
    Assert-Equal $catchupEvidence.exampleReadEpochMismatchV1.firstFailedCheck 'topology' 'Read first failed check from exact catch-up row'
    Assert-Equal $catchupEvidence.exampleReadEpochMismatchV1.expectedValue 10 'Preserve original pre-read generation'
    Assert-Equal $catchupEvidence.exampleReadEpochMismatchV1.observedValue 11 'Preserve failed post-read comparison value'
    Assert-Equal $catchupEvidence.example.rawLineSha256 ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("$catchup`n")))).ToLowerInvariant() 'Catch-up mismatch points to original line'
    $catchupReceipt = $catchupEvidence.omissionEvidenceV1.'reported-omission'
    Assert-Equal $catchupReceipt.rows 1 'Retained receipt row count, not omitted count'
    Assert-Equal $catchupReceipt.example.omittedRows 3 'Catch-up preserves omitted rows'
    Assert-Equal $catchupReceipt.locator.line 6 'Catch-up receipt locator'
    $changeReceipt = $guideKinds.'first-or-changed'[0].omissionEvidenceV1.'reported-omission'
    Assert-Equal $guideKinds.'first-or-changed'[0].example.line 2 'First change has no receipt'
    Assert-Equal $changeReceipt.locator.line 7 'Separate receipt locator even within the same group'
    Assert-Equal $changeReceipt.example.omittedSampledEdges 1 'Change row preserves the omitted sampled edges'
    Assert-Equal $guideHandoff.lane.checks.nativeControlFieldOrderEncodingWitnesses 'verified' 'Control-order replay in AI handoff'
    Assert-Equal $guideVerifier.nativeControlFieldOrderEncodingWitnesses.countsByState.verified 1 'Archive with control-order rows'
    Assert-Equal $guideVerifier.nativeControlFieldOrderEncodingWitnesses.countsByState.'verified-no-control-order-rows' 1 'Archive without control-order rows'

    $hidLegacy = '{"event":"gamepad-common-hid-observation"}'
    $hidCompact = '{"event":"gamepad-common-hid-observation","schemaVersion":1,"commonHidScopeV1":1,"observationKind":"steady-sample","pipeline":{},"isolationSharedReader":{},"eligibility":{},"registration":{"commonHidRegistrationV1":1,"readError":5}}'
    $hidOrphan = $hidCompact.Replace('"commonHidScopeV1":1,', '')
    $hidZip = New-TestZip 'common hid.zip' "$hidLegacy`r`n$hidCompact`n$hidOrphan" '' 'native-detail.log.1'
    $hidOut = Join-Path $root 'common hid output'
    Assert-Run $hidOut @($hidZip, $first) 0 'verified'
    $hidView = (Get-Content -LiteralPath (Join-Path $hidOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane
    Assert-Equal $hidView.checks.commonHidReadScopeEncodingWitnesses 'verified' 'Common HID original ZIP replay'
    $hidHash = (Get-FileHash -LiteralPath $hidZip).Hash.ToLowerInvariant()
    $hidMember = $hidView.commonHidReadScopeEncodingV1.byArchiveSha256.$hidHash[0]
    Assert-Equal $hidMember.member 'native-detail.log.1' 'Common HID rotation member'
    Assert-Equal $hidMember.archiveEntryOccurrence 0 'Common HID member occurrence'
    $hidGroups = $hidMember.groups | Group-Object -Property encodingState -AsHashTable
    Assert-Equal $hidGroups.Count 3 'Separate full, compact and orphan groups'
    Assert-Equal $hidGroups.'legacy-unmarked'[0].rows 1 'Legacy row count'
    Assert-Equal $hidGroups.'registration-marker-without-scope'[0].example.line 3 'Orphan marker locator'
    $hidRef = $hidGroups.'restored-with-registration-v1'[0].example
    Assert-Equal $hidRef.line 2 'Compact line number'
    Assert-Equal $hidRef.byteOffset ([Text.Encoding]::UTF8.GetByteCount("$hidLegacy`r`n")) 'Compact byte offset'
    Assert-Equal $hidRef.rawLineSha256 ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("$hidCompact`n"))).ToLowerInvariant()) 'Compact raw SHA-256'

    $monitorDefault = '{"event":"monitor-inventory-detail-fallback","fallbackFlagsV1":64,"firstFailureDefaultsV1":1}'
    $monitorFirst = '{"event":"monitor-inventory-detail-fallback","available":true,"firstFailureStage":1,"firstFailureCode":5,"firstFailurePid":42,"firstFailureSequence":"9007199254740993"}'
    $monitorLast = $monitorFirst.Replace('"firstFailurePid":42', '"firstFailurePid":43')
    $monitorUnknown = '{"event":"monitor-inventory-detail-fallback","available":true}'
    $monitorConflict = $monitorFirst.Insert(1, '"fallbackFlagsV1":0,"firstFailureDefaultsV1":1,')
    $monitorRaw = "$monitorDefault`r`n$monitorFirst`n$monitorLast`n$monitorUnknown`n$monitorConflict"
    $monitorZip = New-TestZip 'monitor inventory.zip' $monitorRaw '' 'native-detail.log.1'
    $monitorOut = Join-Path $root 'monitor inventory output'
    Assert-Run $monitorOut @($first, $monitorZip) 0 'verified'
    $monitorLane = (Get-Content -LiteralPath (Join-Path $monitorOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane
    Assert-Equal $monitorLane.checks.monitorInventoryFailureEncodingWitnesses 'verified' 'Monitor failure encoding and bytes verified'
    $monitorHash = (Get-FileHash -LiteralPath $monitorZip).Hash.ToLowerInvariant()
    $monitorMembers = $monitorLane.monitorInventoryOutcomesV1.byArchiveSha256.$monitorHash
    Assert-Equal $monitorMembers[0].member 'native-detail.log.1' 'Original monitor member'
    $monitorGroups = $monitorMembers[0].groups | Group-Object -Property firstFailureState -AsHashTable
    Assert-Equal $monitorGroups.Count 4 'Failure, explicit absence, legacy missing and conflict remain distinct'
    $monitorFailure = $monitorGroups.'reported-first-failure'[0]
    Assert-Equal $monitorFailure.availability 'available' 'A candidate failure does not make inventory unavailable'
    Assert-Equal $monitorFailure.firstFailureStage 'open' 'Preserved failure stage'
    Assert-Equal $monitorFailure.rows 2 'Both retained failure rows counted'
    Assert-Equal $monitorFailure.example.firstFailure.sequence '9007199254740993' 'Sequence remains exact decimal string'
    Assert-Equal $monitorFailure.lastExample.firstFailure.candidatePid 43 'Last example is not the first candidate duplicated'
    Assert-Equal $monitorFailure.lastExample.locator.line 3 'Last example points to physical line 3'
    Assert-Equal $monitorFailure.lastExample.locator.byteOffset ([Text.Encoding]::UTF8.GetByteCount("$monitorDefault`r`n$monitorFirst`n")) 'No newline normalization in locator'
    Assert-Equal $monitorFailure.lastExample.locator.rawLineSha256 ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("$monitorLast`n")))).ToLowerInvariant() 'Last failure exact line digest'
    Assert-Equal $monitorGroups.'conflicting-inline-fields'[0].availability 'conflicting-inline-fields' 'Conflicting flags do not become an availability claim'

    $gateInputs = @(foreach ($ordinal in 1..4) {
        $tick = 400 + $ordinal
        $operation = @{schema=1; id="37-$tick-$ordinal"; writerPid=37; writerProcessCreation100ns='10';
            ordinal="$ordinal"; startedTickMs="$tick"; scope='admitted-ordinary-log-export;diagnostic-correlation-only'}
        $birth = if ($ordinal -eq 4) { '11' } else { '10' }
        $calls = if ($ordinal -eq 3) { 1 } else { $ordinal * 10 }
        $doc = @{exportOperation=$operation; gamepadUiGateEvidence=@{schema=1; writerPid=37;
            writerProcessCreation100ns=$birth; detailedEnabledAtExport=($ordinal -eq 1); counters=@{
                'radial-owner'=@{calls=0;nonzeroButtons=0;changedButtons=0};
                'ui-ineligible'=@{calls=$calls;nonzeroButtons=1;changedButtons=0};
                'ui-eligible'=@{calls=40;nonzeroButtons=2;changedButtons=1}}}} | ConvertTo-Json -Compress -Depth 8
        $manifest = "processId=37`nexportOperation=$($operation | ConvertTo-Json -Compress)`n"
        New-TestZip "gate-$ordinal.zip" "{}`n" $manifest -Availability $doc
    })
    $gateOut = Join-Path $root 'ui gate output'
    Assert-Run $gateOut @($gateInputs[0], $gateInputs[0], $gateInputs[1], $gateInputs[2], $gateInputs[3]) 0 'verified'
    $gate = (Get-Content -LiteralPath (Join-Path $gateOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane.gamepadUiGateV1
    Assert-Equal $gate.state 'verified' 'UI gate sidecar replay'
    Assert-Equal $gate.snapshots[2].snapshot.detailedEnabledAtExport $false 'Off does not erase earlier retained counts'
    Assert-Equal $gate.snapshots[4].operationBinding 'unestablished' 'Wrong birth cannot bind'
    Assert-Equal $gate.adjacentInputComparisons.Count 2 'Duplicate input and wrong birth do not yield deltas'
    Assert-Equal $gate.adjacentInputComparisons[0].counters.'ui-ineligible'.calls 10 'Same writer adjacent retained counter delta'
    Assert-Equal $gate.adjacentInputComparisons[1].state 'counter-decrease-or-wrap' 'No modulo delta inferred on decrease'

    $uiNative = @(1..3 | ForEach-Object {
        @{event='gamepad-ui-input-emitted'; target='yemancc'; pid=37; writerProcessCreation100ns='500';
            action='page-next'; repeat=$false; uiActionLink=@{schema=1;session='37:200';sequence=$_}} |
            ConvertTo-Json -Compress -Depth 5
    }) -join "`n"
    function New-UiStage([int] $Sequence, [string] $Birth, [string] $Action, [string] $Stage) {
        @{event='frontend-trace'; where='gamepad-admission'; writerPid=37; writerEnvelopeSchema=1;
            writerProcessCreation100ns=$Birth; trace=@{action=$Action;stage=$Stage;
            uiActionLink=@{schema=1;session='37:200';sequence=$Sequence}}} | ConvertTo-Json -Compress -Depth 5
    }
    $rotatedStage = (New-UiStage 1 '500' 'page-next' 'exec-run') + "`n"
    $activeStages = ((New-UiStage 2 '501' 'page-next' 'entry-pass'),
        (New-UiStage 3 '500' 'page-prev' 'entry-pass') -join "`n") + "`n"
    $packed = New-UiStage 1 '500' 'page-next' 'nav-done' | ConvertFrom-Json -AsHashtable
    $packed.trace.initialFocusApplied = $true
    $packed.trace.t = 123
    $packed.trace.qSeq = 4
    $packed.message = $packed.trace | ConvertTo-Json -Compress -Depth 5
    $packed.Remove('trace')
    $packed.frontendLinkedNavigationFromMessageV1 = $true
    $packed.traceParseStatus = 'parsed'
    $packed.messageTruncated = $false
    $packed.lane = 'event'
    $packedLine = ($packed | ConvertTo-Json -Compress -Depth 6) + "`n"
    $packed.trace = (New-UiStage 2 '500' 'page-next' 'nav-done' | ConvertFrom-Json -AsHashtable).trace
    $conflictingPackedLine = ($packed | ConvertTo-Json -Compress -Depth 6) + "`n"
    $drop = New-UiStage 4 '500' 'confirm' 'exec-drop' | ConvertFrom-Json -AsHashtable
    $drop.trace.execGuard = @{schema=1; scope='original-short-circuit-at-execution;null=not-evaluated';
        overlaySessionMatch=$true; epochMatch=$false; loopAllowed=$null; childOwned=$null}
    $dropLine = ($drop | ConvertTo-Json -Compress -Depth 6) + "`n"
    $uiInputs = @(
        (New-TestZip 'ui-narrow.zip' "$uiNative`n" '' -Member 'native-detail.log' -AdditionalMembers @{
            'frontend-trace.log'="{}`n"}),
        (New-TestZip 'ui-complete.zip' "$uiNative`n" '' -Member 'native-detail.log' -AdditionalMembers @{
            'frontend-trace.log'=$dropLine+$packedLine+$conflictingPackedLine; 'frontend-trace-detail.log'=$activeStages;
            'frontend-trace-detail.log.1'=$rotatedStage})
    )
    $uiOut = Join-Path $root 'ui linked stages output'
    Assert-Run $uiOut $uiInputs 0 'verified'
    $uiLinks = (Get-Content -LiteralPath (Join-Path $uiOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane.uiActionLinksV1
    Assert-Equal $uiLinks.state 'verified' 'UI root-member replay'
    $uiNarrowSha = (Get-FileHash -LiteralPath $uiInputs[0]).Hash.ToLowerInvariant()
    $uiFullSha = (Get-FileHash -LiteralPath $uiInputs[1]).Hash.ToLowerInvariant()
    $uiNarrow = $uiLinks.byArchiveSha256.$uiNarrowSha
    $uiFull = $uiLinks.byArchiveSha256.$uiFullSha
    Assert-Equal $uiNarrow.keysByState.'native-only' 3 'Narrow replay has no front-end stage'
    Assert-Equal $uiFull.keysByState.'matched-reported-stages' 1 'Rotated detail stage matches'
    Assert-Equal $uiFull.keysByState.'native-only' 1 'Wrong writer birth does not match Native'
    Assert-Equal $uiFull.keysByState.'frontend-only' 2 'Wrong writer birth and renderer-only drop remain separate'
    Assert-Equal $uiFull.keysByState.ambiguous 1 'Same key with different actions is ambiguous'
    Assert-Equal $uiFull.execRunMeansBeforeDispatch $true 'Stage is not delivery'
    Assert-Equal $uiFull.postAcceptedOrNavigationProven $false 'Replay does not verify navigation'
    $rotated = ($uiFull.examples | Where-Object state -CEQ 'matched-reported-stages').firstWitnessByStage.'exec-run'
    Assert-Equal $rotated.file 'frontend-trace-detail.log.1' 'Rotated receipt witness source'
    Assert-Equal $rotated.archiveEntryOccurrence 0 'Rotated receipt occurrence'
    Assert-Equal $rotated.byteOffset 0 'Rotated receipt byte start'
    $rotatedRaw = [Text.Encoding]::UTF8.GetBytes($rotatedStage)
    Assert-Equal $rotated.byteLength $rotatedRaw.Length 'Rotated receipt byte count'
    $rotatedSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($rotatedRaw)).ToLowerInvariant()
    Assert-Equal $rotated.rawLineSha256 $rotatedSha 'Rotated receipt line digest'
    $navDone = ($uiFull.examples | Where-Object state -CEQ 'matched-reported-stages').firstWitnessByStage.'nav-done'
    Assert-Equal $navDone.file 'frontend-trace.log' 'Packed resident receipt source'
    Assert-Equal $navDone.initialFocusApplied $true 'Packed resident receipt restored'
    $packedSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($packedLine))).ToLowerInvariant()
    Assert-Equal $navDone.rawLineSha256 $packedSha 'Packed resident locator binds the encoded line'
    Assert-Equal $uiFull.rejectedTraceMessageProjections 1 'Conflicting inline and packed trace rejected'
    Assert-Equal $uiFull.coverageState 'retained-row-coverage-limited' 'Rejected compact row limits evidence coverage'
    Assert-Equal $uiFull.linkedDropRowsV1.byStageAndReportedReason.'exec-drop'.'owner-epoch' 1 'Retained linked drop reason count'
    $dropWitness = ($uiFull.examples | Where-Object sequence -EQ 4).firstWitnessByStage.'exec-drop'
    Assert-Equal $dropWitness.reportedDropReason 'owner-epoch' 'Original execution guard reason'
    $dropSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($dropLine))).ToLowerInvariant()
    Assert-Equal $dropWitness.rawLineSha256 $dropSha 'Drop reason binds original renderer row'

    $partialInputs = (Get-Content -LiteralPath (Join-Path $partialOut 'ai-handoff.json') -Raw |
        ConvertFrom-Json).lane.inputs
    Assert-Equal $partialInputs[0].laneAssessmentV1.coverageWarnings 'none-reported' 'Input without warnings'
    Assert-Equal $partialInputs[1].laneAssessmentV1.coverageWarnings 'reported-warnings' 'Input with warnings'
    Assert-Equal $partialInputs[1].laneAssessmentV1.wrongLane 'none-reported' 'Warning is not a wrong-lane finding'
    Assert-Equal $partialInputs[1].laneAssessmentV1.memberReads 'reported-complete' 'Member read can succeed despite a parse warning'
    $projection = $partialInputs[1].warningProjectionV1
    Assert-Equal $projection.state 'reconciled' 'Input warning projection reconciled'
    Assert-Equal ($projection.projectedRootParseItemIndices -join ',') '0' 'Projected warning item index'
    Assert-Equal $projection.groupsWithoutProjectedRootParseWitness 0 'All input warning groups projected'
    Assert-Equal ($projection.projectedItemIndicesByInvalidRowShape.'non-tail-invalid-rows' -join ',') '0' 'Non-tail warning grouped'
    Assert-Equal $projection.projectedStagedTailDigestMatchItemIndices.Count 0 'No positive staged tail match'
    $completeWarnings = (Get-Content -LiteralPath (Join-Path $completeOut 'ai-handoff.json') -Raw |
        ConvertFrom-Json).lane.coverageWarnings
    Assert-Equal $completeWarnings.parseWitnesses.state 'no-listed-warning-witnesses' 'No listed warning witness'
    Assert-Equal $completeWarnings.rootWarningOmissionScan.scanCoverage.scannedMembers 2 'Complete root scan coverage'
    $partialWarnings = (Get-Content -LiteralPath (Join-Path $partialOut 'ai-handoff.json') -Raw |
        ConvertFrom-Json).lane.coverageWarnings
    Assert-Equal $partialWarnings.parseWitnesses.state 'verified' 'Saved warning replay state'
    $warning = $partialWarnings.parseWitnesses.examples[0]
    Assert-Equal $warning.inputIndex 1 'Warning input index'
    Assert-Equal $warning.archiveEntryOccurrence 0 'Warning member occurrence'
    Assert-Equal $warning.parseBoundary.invalidNonTailRows 1 'Non-tail warning count'
    $badLine = $warning.invalidLineLocations.examples[0]
    Assert-Equal $badLine.line 2 'Warning member line'
    Assert-Equal $badLine.byteOffset 3 'Warning byte offset'
    Assert-Equal $badLine.terminatedByLf $true 'Warning LF boundary'
    $archives = (Get-Content -LiteralPath (Join-Path $partialOut 'ai-handoff.json') -Raw |
        ConvertFrom-Json).lane.archiveCoverage
    Assert-Equal $archives.outerZipIntegrity.state 'verified' 'Outer ZIP integrity state'
    Assert-Equal $archives.outerZipIntegrity.membersInVerifiedZipInputs 2 'Outer ZIP members checked once per distinct archive'
    Assert-Equal $archives.reportCoverage.inputCounts.allInputs.archives 3 'All supplied inputs'
    Assert-Equal $archives.reportCoverage.inputCounts.distinctZipInputs.archives 2 'Distinct archive inputs'
    Assert-Equal $archives.reportCoverage.inputCounts.duplicateZipInputs.archives 1 'Repeated archive inputs'

    $misplaced = '{"event":"hidhide-cli-writer","scope":"CLI writer only; no target/physical-return/game proof","phase":"settled","reason":"exact-owned-CLI-root-and-subtree-exited","attemptId":"OWN-1","jobName":"Local\\YMCC.HidHide.Cli.OWN-1","parentPid":37,"parentBirth":"134393820000419716","childPid":51,"childBirth":"134393820000419717","pid":37,"writerProcessCreation100ns":"134393820000419716","writerReadSettlementV1":"dev-list"}'
    $wrong = New-TestZip 'wrong lane.zip' ("{}`n" + $misplaced + "`n")
    $wrongOut = Join-Path $root 'wrong lane output'
    Assert-Run $wrongOut @($first, $wrong) 0 'verified'
    $wrongInputs = (Get-Content -LiteralPath (Join-Path $wrongOut 'ai-handoff.json') -Raw |
        ConvertFrom-Json).lane.inputs
    Assert-Equal $wrongInputs[0].laneAssessmentV1.wrongLane 'none-reported' 'Input without findings'
    Assert-Equal $wrongInputs[1].laneAssessmentV1.wrongLane 'reported-findings' 'Input with findings'
    $findings = (Get-Content -LiteralPath (Join-Path $wrongOut 'ai-handoff.json') -Raw |
        ConvertFrom-Json).lane.violations
    Assert-Equal $findings.count 1 'Reported wrong-lane findings'
    Assert-Equal $findings.lineWitnesses.summaryProjectionState 'verified' 'Finding summary projection'
    Assert-Equal $findings.lineWitnesses.rowReplayBindingState 'verified' 'Finding exact per-row replay binding'
    Assert-Equal $findings.lineWitnesses.countsByState.'verified-rule-and-bytes' 1 'Finding rule and bytes'
    $finding = $findings.lineWitnesses.examples[0]
    Assert-Equal $finding.kind 'hidhide-read-settlement-in-native-low' 'Wrong-lane kind'
    Assert-Equal $finding.archiveSha256 (Get-FileHash -LiteralPath $wrong).Hash.ToLowerInvariant() 'Finding archive identity'
    Assert-Equal $finding.rawLineLocations.examples[0].line 2 'Finding line number'
    Assert-Equal $finding.rawLineLocations.examples[0].byteOffset 3 'Finding byte offset'
    Assert-Equal $finding.rawLineLocations.examples[0].replayState 'verified-rule-and-bytes' 'Finding per-row replay'

    $adjusted = '{"event":"tdp.accepted","schemaVersion":1,"source":"autofloat","pid":37,"runId":"ymcc:37:123","operationId":"tdp:1:1","outcome":"oem-adjusted","requestMatched":false,"acceptedW":22}'
    $adjustment = "$adjusted`r`n"
    $oemGood = New-TestZip 'oem resident.zip' $adjustment '' 'tdp.log'
    $oemWrong = New-TestZip 'oem wrong lane.zip' ("{}`n" + $adjustment) '' 'tdp-detail.log.1'
    $oemOut = Join-Path $root 'oem lane output'
    Assert-Run $oemOut @($oemGood, $oemWrong) 0 'verified'
    $oem = (Get-Content -LiteralPath (Join-Path $oemOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane
    Assert-Equal $oem.inputs[0].laneAssessmentV1.wrongLane 'none-reported' 'Resident OEM adjustment'
    Assert-Equal $oem.inputs[1].laneAssessmentV1.wrongLane 'reported-findings' 'OEM adjustment in optional detail'
    Assert-Equal $oem.violations.count 1 'OEM lane finding count'
    $example = $oem.violations.lineWitnesses.examples[0]
    Assert-Equal $example.kind 'tdp-oem-adjustment-in-detail' 'OEM finding kind'
    Assert-Equal $example.rawLineLocations.examples[0].line 2 'OEM line number'
    Assert-Equal $example.rawLineLocations.examples[0].byteOffset 3 'OEM byte offset'
    Assert-Equal $example.rawLineLocations.examples[0].replayState 'verified-rule-and-bytes' 'OEM rule replay'
    $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($adjustment))).ToLowerInvariant()
    Assert-Equal $example.rawLineLocations.examples[0].rawLineSha256 $digest 'OEM raw CRLF line SHA-256'

    $treeWrongLow = '{"event":"device-change","details":{"code":7,"userStandby":false,"standbyAgeEligible":false}}' + "`r`n"
    $treeWrongDetail = '{"event":"sleep-device-tree-sample","factEvent":"device-change","details":{"code":32768}}' + "`n"
    $treeConflict = '{"event":"sleep-device-tree-sample","factEvent":"device-change","idleDetailsV1":1,"details":{"code":32768}}' + "`n"
    $treeLowZip = New-TestZip 'tree wrong low.zip' $treeWrongLow '' 'sleep-facts.log.previous'
    $treeDetailZip = New-TestZip 'tree wrong detail.zip' ($treeConflict + $treeWrongDetail) '' 'native-detail.log.1'
    $treeOut = Join-Path $root 'sleep device lane output'
    Assert-Run $treeOut @($treeLowZip, $treeDetailZip) 0 'verified'
    $tree = (Get-Content -LiteralPath (Join-Path $treeOut 'ai-handoff.json') -Raw | ConvertFrom-Json).lane
    Assert-Equal $tree.violations.count 2 'Both sleep device lane directions'
    Assert-Equal $tree.coverageWarnings.count 1 'Conflicting compact row is only a warning'
    $treeRows = $tree.violations.lineWitnesses.examples | Group-Object -Property kind -AsHashTable
    $treeLow = $treeRows.'device-tree-sample-in-sleep-low'[0].rawLineLocations.examples[0]
    $treeDetail = $treeRows.'resident-sleep-device-change-in-native-detail'[0].rawLineLocations.examples[0]
    Assert-Equal $treeLow.line 1 'Sleep low physical line'
    Assert-Equal $treeDetail.line 2 'True detail finding, not conflicting line'
    Assert-Equal $treeDetail.byteOffset ([Text.Encoding]::UTF8.GetByteCount($treeConflict)) 'Sleep detail offset'
    foreach ($pair in @(@{row=$treeLow; raw=$treeWrongLow}, @{row=$treeDetail; raw=$treeWrongDetail})) {
        Assert-Equal $pair.row.replayState 'verified-rule-and-bytes' 'Sleep device lane rule replay'
        $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($pair.raw))).ToLowerInvariant()
        Assert-Equal $pair.row.rawLineSha256 $digest 'Sleep device finding raw digest'
    }

    $PSNativeCommandUseErrorActionPreference = $false
    $changed = Join-Path $root 'changed-summary.json'
    $refusedHandoff = Join-Path $root 'refused-handoff.json'
    $original = Get-Content -Raw -LiteralPath (Join-Path $completeOut 'decisions.json')
    Set-Content -LiteralPath $changed -Value ($original + "`n") -Encoding utf8
    & $python -B (Join-Path $PSScriptRoot 'build_joint_log_handoff.py') --summary $changed `
        --verifier (Join-Path $completeOut 'verifier.json') --output $refusedHandoff 2>$null
    Assert-Equal $LASTEXITCODE 2 'Different summary bytes refused'
    Assert-Equal (Test-Path -LiteralPath $refusedHandoff) $false 'No handoff for mismatched summary'

    $summary = Join-Path $completeOut 'decisions.json'
    $verifier = Join-Path $completeOut 'verifier.json'
    $handoffTool = Join-Path $PSScriptRoot 'build_joint_log_handoff.py'
    foreach ($case in @(
        @{ Option = '--report'; File = 'lanes.json'; Label = 'full report' }
        @{ Option = '--comparison'; File = 'key-feedback.json'; Label = 'key-feedback comparison' }
    )) {
        $changed = Join-Path $root ('changed-' + $case.File)
        $bytes = [IO.File]::ReadAllBytes((Join-Path $completeOut $case.File))
        $bytes[0] = $bytes[0] -bxor 1
        [IO.File]::WriteAllBytes($changed, $bytes)
        $option = $case.Option
        $errorText = & $python -B $handoffTool --summary $summary --verifier $verifier `
            $option $changed --output $refusedHandoff 2>&1
        Assert-Equal $LASTEXITCODE 2 "Different $($case.Label) digest refused"
        Assert-Equal (($errorText -join "`n").Contains("$($case.Label) bytes do not match")) $true 'Readback refusal reason'
        Assert-Equal (Test-Path -LiteralPath $refusedHandoff) $false "No handoff for mismatched $($case.Label)"
    }

    $saved = Join-Path $completeOut 'verifier.json'
    $before = (Get-FileHash -LiteralPath $saved).Hash
    $refused = $false
    try { & $wrapper -PythonCommand $python -Zip @($first, $second) -OutputDirectory $completeOut | Out-Null }
    catch { $refused = $true }
    Assert-Equal $refused $true 'Existing output refused'
    Assert-Equal (Get-FileHash -LiteralPath $saved).Hash $before 'Existing verifier unchanged'

    $missingOut = Join-Path $root 'missing input output'
    $refused = $false
    try { & $wrapper -PythonCommand $python -Zip @($first, (Join-Path $root 'missing.zip')) -OutputDirectory $missingOut | Out-Null }
    catch { $refused = $true }
    Assert-Equal $refused $true 'Missing input refused'
    Assert-Equal (Test-Path -LiteralPath $missingOut) $false 'No output directory for missing input'

    $zeroZip = Join-Path $root 'zero-filled.zip'
    [IO.File]::WriteAllBytes($zeroZip, [byte[]]::new(389120))
    $invalidOut = Join-Path $root 'invalid input output'
    $refusal = $null
    try { & $wrapper -PythonCommand $python -Zip @($first, $zeroZip) -OutputDirectory $invalidOut | Out-Null }
    catch { $refusal = $_.Exception.Message }
    Assert-Equal ($refusal -like 'Cannot read ZIP directory*zero-filled.zip') $true 'Zero-filled input rejected with archive name'
    Assert-Equal (Test-Path -LiteralPath $invalidOut) $false 'No output directory for invalid ZIP input'
    foreach ($dirOnly in $false, $true) {
        $name = if ($dirOnly) { 'directory-only.zip' } else { 'empty.zip' }
        $filelessZip = Join-Path $root $name
        $archive = [IO.Compression.ZipFile]::Open($filelessZip, [IO.Compression.ZipArchiveMode]::Create)
        try { if ($dirOnly) { $null = $archive.CreateEntry('logs/') } } finally { $archive.Dispose() }
        $refusal = $null
        try {
            & $wrapper -PythonCommand { throw 'Unexpected audit invocation for a ZIP without files' } `
                -Zip @($first, $filelessZip) -OutputDirectory $invalidOut | Out-Null
        } catch { $refusal = $_.Exception.Message }
        Assert-Equal ($refusal -like "ZIP has no file entries*$name") $true "Fileless archive rejected: $name"
        Assert-Equal (Test-Path -LiteralPath $invalidOut) $false "No output directory for $name"
    }
    'Joint log audit self-test passed.'
}
