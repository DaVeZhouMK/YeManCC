#requires -Version 7.0
[CmdletBinding(DefaultParameterSetName = 'Archive')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Archive')] [ValidateCount(2, 2147483647)] [string[]] $Zip,
    [Parameter(Mandatory, ParameterSetName = 'Field')] [string] $HighOff,
    [Parameter(Mandatory, ParameterSetName = 'Field')] [string] $HighOn,
    [Parameter(Mandatory, ParameterSetName = 'Field')] [string] $Package,
    [Parameter(Mandatory, ParameterSetName = 'Field')] [string] $PackageReceipt,
    [Parameter(ParameterSetName = 'Field')] [ValidateCount(2, 2)] [string[]] $OffVirtualLocalWindow,
    [Parameter(ParameterSetName = 'Field')] [ValidateCount(2, 2)] [string[]] $OnVirtualLocalWindow,
    [Parameter(ParameterSetName = 'Field')] [ValidateCount(2, 2)] [string[]] $OffActionWindow,
    [Parameter(ParameterSetName = 'Field')] [ValidateCount(2, 2)] [string[]] $OnActionWindow,
    [scriptblock] $PythonCommand,
    [Parameter(Mandatory)] [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$python = if ($PythonCommand) { $PythonCommand } else { (Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source }
$field = $PSCmdlet.ParameterSetName -eq 'Field'
$virtualWindowArgs = @()
if ($PSBoundParameters.ContainsKey('OffVirtualLocalWindow') -xor $PSBoundParameters.ContainsKey('OnVirtualLocalWindow')) {
    throw 'Specify both OffVirtualLocalWindow and OnVirtualLocalWindow, or neither'
}
if ($PSBoundParameters.ContainsKey('OffVirtualLocalWindow')) {
    $virtualWindowArgs = @('--off-virtual-local-window') + $OffVirtualLocalWindow +
        @('--on-virtual-local-window') + $OnVirtualLocalWindow
}
$actionWindowArgs = @()
if ($PSBoundParameters.ContainsKey('OffActionWindow') -xor $PSBoundParameters.ContainsKey('OnActionWindow')) {
    throw 'Specify both OffActionWindow and OnActionWindow, or neither'
}
if ($PSBoundParameters.ContainsKey('OffActionWindow')) {
    $actionWindowArgs = @('--off-action-window') + $OffActionWindow + @('--on-action-window') + $OnActionWindow
}
if ($field) { $Zip = @($HighOff, $HighOn) }
$zips = @(foreach ($path in $Zip) {
    $item = Get-Item -LiteralPath $path
    if ($item -isnot [System.IO.FileInfo]) { throw "Expected an original ZIP file: $path" }
    $item.FullName
})
if (!$field) {
    # Field mode keeps its existing structured preflight rejection report.
    foreach ($path in $zips) {
        $archive = $null
        $hasFile = $false
        try {
            $archive = [IO.Compression.ZipFile]::OpenRead($path)
            foreach ($entry in $archive.Entries) {
                $name = $entry.FullName
                if ($name.Length -gt 0 -and !$name.EndsWith('/') -and !$name.EndsWith('\')) {
                    $hasFile = $true
                    break
                }
            }
        } catch {
            throw "Cannot read ZIP directory; re-export or resend the original archive: $path"
        } finally {
            if ($null -ne $archive) { $archive.Dispose() }
        }
        if (!$hasFile) { throw "ZIP has no file entries; re-export or resend the original archive: $path" }
    }
}
$zipArgs = @(foreach ($path in $zips) {
    '--zip'
    $path
})
$rest = $zips[1..($zips.Count - 1)]
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$scopeCheck = 'import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from log_lane_audit import scoped_audit_output; scoped_audit_output(Path(sys.argv[2]), Path(sys.argv[3]))'
# Validate a prospective child before the wrapper or any audit stage creates files.
& $python -B -c $scopeCheck $PSScriptRoot $workspace (Join-Path $outputPath 'lanes.json')
if ($LASTEXITCODE -ne 0) { throw 'Joint log audit output must be an unredirected directory inside the workspace' }
$out = (New-Item -Path $outputPath -ItemType Directory).FullName
$lanes = Join-Path $out 'lanes.json'
$decisions = Join-Path $out 'decisions.json'
$comparison = Join-Path $out 'key-feedback.json'
$verifier = Join-Path $out 'verifier.json'
$handoff = Join-Path $out 'ai-handoff.json'
$source = Join-Path $PSScriptRoot '../native/main.cpp'
$headline = [ordered]@{}

function Read-JsonEvidence([string] $Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $text = [Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF)
    $value = $text | ConvertFrom-Json
    $alignment = $value.virtualPairWindowChecksV1.actionWindowAlignmentV1
    if ($null -ne $alignment) {
        # ConvertFrom-Json can normalize ISO strings to local DateTime values.
        $document = [System.Text.Json.JsonDocument]::Parse($text)
        try {
            $original = $document.RootElement.GetProperty('virtualPairWindowChecksV1').GetProperty('actionWindowAlignmentV1')
            foreach ($arm in 'off', 'on') {
                $alignment.$arm.actionBoundsWithOffsets = @(
                    foreach ($bound in $original.GetProperty($arm).GetProperty('actionBoundsWithOffsets').EnumerateArray()) {
                        $bound.GetString()
                    }
                )
            }
        } finally { $document.Dispose() }
    }
    [pscustomobject]@{
        value = $value
        binding = [ordered]@{
            fileName = [IO.Path]::GetFileName($Path)
            byteLength = $bytes.LongLength
            sha256 = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
        }
    }
}

function Get-ForegroundFieldEvidence($Check, [string[]] $Archives) {
    if ($Check.state -cne 'verified') { return @{state='foreground-replay-unavailable'} }
    $sides = @(for ($i=0; $i -lt 2; $i++) {
        $sha = $Archives[$i]
        $row = $Check.byArchiveSha256.PSObject.Properties[$sha].Value
        $rows = @($row.groups | Where-Object { $_.reportedWriter -ceq 'export-writer' -and $_.volume -ceq 'active' })
        $waits = @($rows | Where-Object { $_.lane -ceq 'resident' -and $_.observation -ceq 'reported-unmarked-pending-wait' })
        $terminals = @($rows | Where-Object { $_.lane -ceq 'resident' -and $_.role -ceq 'helper-terminal' -and $_.observation -clike 'reported-*' })
        $repeats = @($rows | Where-Object { $_.lane -ceq 'detail' -and $_.observation -ceq 'reported-repeat-wait' })
        $opposite = @($rows | Where-Object {
            ($_.lane -ceq 'resident' -and $_.observation -ceq 'reported-repeat-wait') -or
            ($_.lane -ceq 'detail' -and $_.role -ceq 'helper-terminal' -and $_.observation -clike 'reported-*')
        })
        [ordered]@{
            label = @('off', 'on')[$i]
            archiveSha256 = $sha
            rootNativeRead = if ($null -eq $row -or $row.writerContext -cne 'reported-export-writer-available' -or
                    $null -eq $row.activeMemberOccurrences -or $row.activeMemberOccurrences.'native-lifecycle.log' -ne 1 -or
                    $row.activeMemberOccurrences.'native-detail.log' -gt 1 -or $row.unparseableNativeRows -ne 0) {'partial-or-ambiguous'} else {'read'}
            residentWaitGroups = $waits
            residentTerminalGroups = $terminals
            detailRepeatGroups = $repeats
            oppositeLaneGroups = $opposite
        }
    })
    $comparableEvents = @(foreach ($event in @('native-foreground-isolation', 'msi-native-foreground-isolation')) {
        if (($event -cin $sides[0].residentWaitGroups.event) -and ($event -cin $sides[0].residentTerminalGroups.event) -and
            ($event -cin $sides[1].residentWaitGroups.event) -and ($event -cin $sides[1].residentTerminalGroups.event) -and
            ($event -cin $sides[1].detailRepeatGroups.event)) { $event }
    })
    $state = if ($sides[0].oppositeLaneGroups.Count -gt 0 -or $sides[1].oppositeLaneGroups.Count -gt 0) {
        'opposite-lane-witness-present'
    } elseif ($sides[0].rootNativeRead -ne 'read' -or $sides[1].rootNativeRead -ne 'read') {
        'insufficient-readable-evidence'
    } elseif ($sides[0].detailRepeatGroups.Count -gt 0) {
        'off-detail-retained-origin-time-unverified'
    } elseif ($comparableEvents.Count -eq 0) {
        'insufficient-targeted-witnesses'
    } else {
        'retained-lane-pattern-observed'
    }
    [ordered]@{state=$state; sides=$sides; eventsWithExpectedRetainedRows=$comparableEvents; fieldAcceptance='not-determined';
        scope='Active root Native members for the reported export writer only. Retained rows do not prove the exercise window, a 1 s cadence, or device success. An off ZIP can retain earlier on rows from the same writer.'}
}

if ($field) {
    $preflightPath = Join-Path $out 'field-inputs.json'
    $preflightText = & $python -B (Join-Path $PSScriptRoot 'check_log_field_inputs.py') --package $Package `
        --receipt $PackageReceipt --high-off $zips[0] --high-on $zips[1] --retained-lane-evidence @virtualWindowArgs @actionWindowArgs
    $preflightExit = $LASTEXITCODE
    if ($preflightExit -notin @(0, 1)) { throw "Field preflight failed to run: $preflightExit" }
    $preflightText | Set-Content -LiteralPath $preflightPath -Encoding utf8
    $preflightEvidence = Read-JsonEvidence $preflightPath
    $preflight = $preflightEvidence.value
    $headline.fieldPreflight = $preflightPath
    $headline.fieldInputState = $preflight.state
    if ($preflightExit -eq 1 -and $preflight.state -ceq 'not-admitted') {
        $headline | ConvertTo-Json -Compress
        exit 1
    }
    if ($preflightExit -ne 0 -or $preflight.state -cne 'candidate-pair') { throw 'Unexpected field preflight result' }
}

& $python -B (Join-Path $PSScriptRoot 'log_lane_audit.py') --source $source @zipArgs --output $lanes `
    --workspace-output-root $workspace --compact-output --decision-summary-output $decisions `
    --verify-native-low-prefixes --extended-native-low-deltas --verify-native-detail-prefixes `
    --verify-frontend-low-prefixes --verify-steam-recovery-prefixes --verify-tdp-detail-prefixes --extended-tdp-detail-deltas
if ($LASTEXITCODE -ne 0) { throw "Lane audit failed: $LASTEXITCODE" }

& $python -B (Join-Path $PSScriptRoot 'ai_log_reader.py') $zips[0] --compare-key-feedback @rest |
    Set-Content -LiteralPath $comparison -Encoding utf8
if ($LASTEXITCODE -notin @(0, 3)) { throw "Key-feedback comparison failed: $LASTEXITCODE" }

& $python -B (Join-Path $PSScriptRoot 'verify_log_decision_summary.py') --report $lanes --summary $decisions @zipArgs `
    --verify-all-evidence --key-feedback-comparison $comparison |
    Set-Content -LiteralPath $verifier -Encoding utf8
$verificationExit = $LASTEXITCODE
if ($verificationExit -notin @(0, 1)) { throw "Verifier failed to run: $verificationExit" }
$verifierEvidence = Read-JsonEvidence $verifier
$result = $verifierEvidence.value
if (-not $result.state -or -not $result.keyFeedbackComparisonVerification.state) {
    throw "Verifier did not produce a joint result: $verifier"
}
if ($field) {
    $expected = @($preflight.labeledHighOff.zipSha256, $preflight.labeledHighOn.zipSha256)
    $actual = @($result.keyFeedbackComparisonVerification.comparisonInputBindingV1.orderedArchiveIdentities)
    if ($result.keyFeedbackLaneInputAlignmentV1.state -cne 'same-ordered-inputs' -or $actual.Count -ne 2 -or
        $actual[0].sha256 -cne $expected[0] -or $actual[1].sha256 -cne $expected[1]) {
        throw 'Audited ZIP identities do not match the admitted off/on pair; no field handoff generated'
    }
    $headline.fieldAuditInputBinding = 'same-ordered-inputs'
}
& $python -B (Join-Path $PSScriptRoot 'build_joint_log_handoff.py') --summary $decisions --verifier $verifier `
    --report $lanes --comparison $comparison @zipArgs --output $handoff
if ($LASTEXITCODE -ne 0) { throw "AI handoff generation failed: $LASTEXITCODE" }
if ($field) {
    $handoffEvidence = Read-JsonEvidence $handoff
    foreach ($item in @(@{path=$preflightPath; evidence=$preflightEvidence}, @{path=$verifier; evidence=$verifierEvidence})) {
        if ((Get-FileHash -LiteralPath $item.path).Hash -ine $item.evidence.binding.sha256) {
            throw "Evidence changed during field audit: $($item.path)"
        }
    }
    $fieldBindingPath = Join-Path $out 'field-input-binding.json'
    $foreground = Get-ForegroundFieldEvidence $handoffEvidence.value.lane.foregroundWaitLanesV1 $expected
    [ordered]@{
        schemaVersion = 1
        state = 'same-ordered-inputs'
        packageSha256 = $preflight.packageSha256
        expectedNativeSha256 = $preflight.expectedNativeSha256
        orderedLogInputs = @(
            @{label='off'; sha256=$expected[0]; bytes=$actual[0].bytes}
            @{label='on'; sha256=$expected[1]; bytes=$actual[1].bytes}
        )
        preflight = $preflightEvidence.binding
        verifier = $verifierEvidence.binding
        handoff = $handoffEvidence.binding
        verifierExitCode = $verificationExit
        foregroundWaitEvidenceV1 = $foreground
        retainedLaneEvidenceV1 = $preflight.retainedLaneEvidenceV1
        retainedPairMemberComparisonV1 = $preflight.retainedPairMemberComparisonV1
        retainedPairDeltaV1 = $preflight.retainedPairDeltaV1
        retainedPairActionWindowsV1 = $preflight.retainedPairActionWindowsV1
        virtualPairWindowChecksV1 = $preflight.virtualPairWindowChecksV1
        virtualPairPeriodicObservationsV1 = $preflight.virtualPairPeriodicObservationsV1
        virtualPairOptimizationReviewV1 = $preflight.virtualPairOptimizationReviewV1
        fanExportReadingsV1 = $preflight.fanExportReadingsV1
        fanHostFlagExportReadingsV1 = $preflight.fanHostFlagExportReadingsV1
        fanPayloadDiskComparisonV1 = $preflight.fanPayloadDiskComparisonV1
        reportedModelComparisonV1 = $preflight.reportedModelComparisonV1
        scope = 'Input alignment, artifact bytes and selected retained lane evidence; not field acceptance.'
    } | ConvertTo-Json -Depth 14 | Set-Content -LiteralPath $fieldBindingPath -Encoding utf8
    $headline.fieldBindingReceipt = $fieldBindingPath
    $headline.foregroundWaitEvidenceState = $foreground.state
}
$headline.verifier = $verifier
$headline.handoff = $handoff
$headline.laneState = $result.state
$headline.keyFeedbackState = $result.keyFeedbackComparisonVerification.state
$headline.inputAlignmentState = $result.keyFeedbackLaneInputAlignmentV1.state
$headline | ConvertTo-Json -Compress
exit $verificationExit
