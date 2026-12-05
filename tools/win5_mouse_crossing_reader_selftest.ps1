[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$reader = Join-Path $PSScriptRoot 'Read-Win5MouseCrossing.ps1'
$shell = (Get-Process -Id $PID).Path
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$cases = @(
    @{ name = 'quiet'; x = 'NO_ACTIVE_STATE_IN_AUTO_WITH_OFF_CONTROLS'; raw = 'NO_GAME_HID_REPORTS_IN_AUTO_WITH_OFF_CONTROLS' },
    @{ name = 'carry'; x = 'ACTIVE_STATE_CARRIED_INTO_AUTO' },
    @{ name = 'carry-cleared-at-open'; x = 'NO_ACTIVE_STATE_IN_AUTO_WITH_OFF_CONTROLS' },
    @{ name = 'xinput-leak'; x = 'ACTIVE_RECORD_IN_AUTO' },
    @{ name = 'raw-leak'; x = 'NO_ACTIVE_STATE_IN_AUTO_WITH_OFF_CONTROLS'; raw = 'CHANGED_GAME_HID_REPORTS_IN_AUTO' },
    @{ name = 'raw-repeated'; raw = 'GAME_HID_REPORTS_WITHOUT_CHANGES_IN_AUTO' },
    @{ name = 'no-return'; x = 'NO_UNIQUE_OFF_GESTURE_CONTROLS'; raw = 'NO_CHANGED_OFF_REPORT_CONTROLS' },
    @{ name = 'extra-before-slot'; x = 'NO_UNIQUE_OFF_GESTURE_CONTROLS' },
    @{ name = 'at-end-boundary'; x = 'NO_ACTIVE_STATE_IN_AUTO_WITH_OFF_CONTROLS'; raw = 'NO_GAME_HID_REPORTS_IN_AUTO_WITH_OFF_CONTROLS' },
    @{ name = 'truncated'; rejects = $true },
    @{ name = 'wrong-pid'; rejects = $true },
    @{ name = 'overlap'; rejects = $true },
    @{ name = 'summary-mismatch'; rejects = $true },
    @{ name = 'falsely-neutral'; rejects = $true },
    @{ name = 'xinput-api-error'; rejects = $true },
    @{ name = 'raw-api-error'; rejects = $true }
    @{ name = 'game-yield'; game = $true; gameX = 'UNIQUE_GESTURE_SLOT'; gameRaw = 'CHANGED_GAME_HID_REPORTS'; returnX = 'NO_ACTIVE_STATE_IN_AUTO_WITH_OFF_CONTROLS'; returnRaw = 'NO_GAME_HID_REPORTS_IN_AUTO_WITH_OFF_CONTROLS' }
    @{ name = 'game-no-yield'; game = $true; gameX = 'NO_UNIQUE_GESTURE_SLOT'; gameRaw = 'NO_CHANGED_GAME_HID_REPORTS' }
    @{ name = 'game-return-leak'; game = $true; returnX = 'ACTIVE_RECORD_IN_AUTO'; returnRaw = 'CHANGED_GAME_HID_REPORTS_IN_AUTO' }
    @{ name = 'game-missing-return'; game = $true; rejects = $true }
    @{ name = 'game-overlap'; game = $true; rejects = $true }
    @{ name = 'identity-same'; game = $true; identity = $true; collection = 'SAME_WINDOWS_COLLECTION_OBSERVED' }
    @{ name = 'identity-desktop-post-claim-report'; game = $true; identity = $true; collection = 'SAME_WINDOWS_COLLECTION_OBSERVED'; autoReportMs = 15000 }
    @{ name = 'identity-desktop-near-claim-report'; game = $true; identity = $true; collection = 'SAME_WINDOWS_COLLECTION_OBSERVED'; autoReportMs = 13010 }
    @{ name = 'identity-desktop-post-claim-xinput'; game = $true; identity = $true; collection = 'SAME_WINDOWS_COLLECTION_OBSERVED'; autoXInput = $true }
    @{ name = 'identity-different-path'; game = $true; identity = $true; collection = 'DIFFERENT_WINDOWS_COLLECTION_OBSERVED' }
    @{ name = 'identity-different-instance'; game = $true; identity = $true; collection = 'DIFFERENT_WINDOWS_COLLECTION_OBSERVED' }
    @{ name = 'identity-final-different-instance'; game = $true; identity = $true; collection = 'SAME_WINDOWS_COLLECTION_OBSERVED'; finalCollection = 'DIFFERENT_WINDOWS_COLLECTION_OBSERVED' }
    @{ name = 'identity-unavailable'; game = $true; identity = $true; collection = 'UNKNOWN'; collectionState = 'IDENTITY_UNAVAILABLE' }
    @{ name = 'identity-multiple'; game = $true; identity = $true; collection = 'UNKNOWN'; collectionState = 'MULTIPLE_REPORTING_LIFETIMES' }
    @{ name = 'identity-missing'; game = $true; identity = $true; rejects = $true }
    @{ name = 'identity-duplicate'; game = $true; identity = $true; rejects = $true }
    @{ name = 'identity-after-removal'; game = $true; identity = $true; rejects = $true }
)

function Sample([int]$Slot, [int]$Ms, [int]$Result, [int]$Button = 0, [int]$Stick = 0) {
    $row = [ordered]@{ event = 'sample'; slot = $Slot; ms = $Ms; tick = (1000 + $Ms); result = $Result }
    if ($Result -eq 0) {
        $row.controls = @($Button,0,0,$Stick,0,0,0)
        $row.active = $Button -ne 0 -or [Math]::Abs($Stick) -gt 7849
    }
    $row
}

function Raw([int]$Ms, [int]$Device, [int]$Changes) {
    [ordered]@{ event = 'input'; ms = $Ms; device = $Device; reports = 2; comparisons = 1; changes = $Changes }
}

function Write-Rows($Rows, $Path) {
    $Rows | ForEach-Object { ConvertTo-Json -InputObject $_ -Depth 6 -Compress } | Set-Content -LiteralPath $Path -Encoding UTF8
}

foreach ($case in $cases) {
    $name = $case.name
    $dir = Join-Path $OutputDirectory $name
    New-Item -ItemType Directory -Path $dir | Out-Null
    $marker = [ordered]@{
        status = 'CROSSING_CAPTURED'; backend = 'ymcc'; expectedNativeBuild = ('a' * 64); clock = 'GetTickCount64'; launchTick = 995
        readerExitCodes = @{ xinput = 0; rawInput = 0 }; readerPids = @{ xinput = 42; rawInput = 43 }
        phases = @(
            @{ name = 'before-off'; modeAcknowledgedTick = 2000; startTick = 4000; endTick = 8000 },
            @{ name = 'desktop-auto'; modeAcknowledgedTick = 10000; startTick = 12000; endTick = 18000 },
            @{ name = 'after-off'; modeAcknowledgedTick = 20000; startTick = 22000; endTick = 27000 }
        )
    }
    if ($name -eq 'wrong-pid') { $marker.readerPids.rawInput = 44 }
    if ($name -eq 'overlap') { $marker.phases[1].modeAcknowledgedTick = 7000 }
    if ($case.game) {
        $marker.scenario = 'game'
        $marker.phases = @(
            $marker.phases[0..1]
            @{ name = 'game-foreground'; modeAcknowledgedTick = 18500; startTick = 19000; endTick = 21400 }
            if ($name -ne 'game-missing-return') {
                $ack = if ($name -eq 'game-overlap') { 21000 } else { 22000 }
                @{ name = 'desktop-return'; modeAcknowledgedTick = $ack; startTick = 22500; endTick = 24900 }
            }
            @{ name = 'after-off'; modeAcknowledgedTick = 25500; startTick = 26300; endTick = 29000 }
        )
    }
    $marker | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $dir 'phases.json') -Encoding UTF8
    $xs = @(
        Sample 0 0 0
        Sample 1 0 1167
        Sample 2 0 1167
        Sample 3 0 1167
        Sample 0 3100 0 4096
        Sample 0 3200 0 16384 22000
        if ($name -eq 'extra-before-slot') { Sample 1 3500 0 4096; Sample 1 8000 1167 }
        if ($name -ne 'carry') {
            $disconnected = if ($name -eq 'carry-cleared-at-open') { 11000 } else { 10000 }
            Sample 0 $disconnected 1167
        }
        if ($name -eq 'xinput-leak' -or $name -eq 'falsely-neutral') {
            $row = Sample 0 12000 0 4096 22000
            if ($name -eq 'falsely-neutral') { $row.active = $false }
            $row
        }
        if ($case.autoXInput) { Sample 0 15000 0 4096 22000; Sample 0 16200 1167 }
        if ($name -eq 'at-end-boundary') { Sample 0 17000 0 4096 22000 }
        if ($name -eq 'xinput-api-error') { Sample 0 15000 5 }
        if ($case.game) {
            if ($name -ne 'game-no-yield') { Sample 0 18500 0 4096 22000; Sample 0 21000 1167 }
            if ($name -eq 'game-return-leak') { Sample 0 22500 0 4096 22000 }
            Sample 0 26000 0 16384 -22000
        } elseif ($name -ne 'no-return') { Sample 0 21700 0 16384 -22000 }
    )
    $sum = foreach ($i in 0..3) {
        $active = @($xs | Where-Object { $_.slot -eq $i -and $_.active }).Count
        $connected = if ($i -eq 0 -or $active) { 700 } else { 0 }
        @{ slot = $i; activeSamples = $active; connectedSamples = $connected; disconnectedSamples = (1200 - $connected); queryErrors = 0 }
    }
    $xrows = @(
        @{ event = 'start'; pid = 42; seconds = 30; sampleMs = 25; tick = 1000; scope = 'unprivileged external XInput 1.4 only' }
        $xs
        if ($name -ne 'truncated') { @{ event = 'end'; elapsedMs = 30010; slots = @($sum) } }
    )
    Write-Rows $xrows (Join-Path $dir 'xinput.jsonl')
    $inputs = @(
        Raw 3100 1 1
        if ($name -eq 'raw-leak') { Raw 12500 1 1 }
        if ($name -eq 'raw-repeated') { Raw 12500 1 0 }
        if ($name -eq 'at-end-boundary') { Raw 16995 1 1 }
        if ($case.game) {
            if ($name -ne 'game-no-yield') { Raw 18600 2 1 }
            if ($name -eq 'game-return-leak') { Raw 22500 3 1 }
            Raw 26000 4 1
        } elseif ($name -ne 'no-return') { Raw 21700 2 1 }
    )
    if ($case.identity) {
        $inputs = @(
            Raw 3100 1 1
            $extra = [int][bool]$case.autoReportMs
            if ($extra) { Raw $case.autoReportMs 2 1 }
            Raw 18600 (2 + $extra) 1
            if ($name -eq 'identity-multiple') { Raw 18610 3 0 }
            Raw 26000 $(if ($name -eq 'identity-multiple') { 4 } else { 3 + $extra }) 1
        )
    }
    $changes = ($inputs | ForEach-Object { $_.changes } | Measure-Object -Sum).Sum
    if ($name -eq 'summary-mismatch') { ++$changes }
    $rawRows = @(
        @{ event = 'start'; schema = (1 + [int][bool]$case.identity); ms = 0; durationMs = 30000; scope = 'generic_desktop_joystick_gamepad' }
        @{ event = 'registered'; pid = 43; tick = 1005; ms = 1 }
        if (!$case.identity) { $inputs }
        else {
            foreach ($inputRow in $inputs) {
                $id = $inputRow.device
                $identity = @{ event='identity'; ms=$inputRow.ms; device=$id; status='resolved'; interfacePath='\\?\HID#A'; instanceId='HID\A\1' }
                if ($id -eq 3 -and $name -eq 'identity-final-different-instance') { $identity.instanceId = 'HID\A\2' }
                if ($id -eq 2) {
                    $identity.interfacePath = '\\?\hid#a'; $identity.instanceId = 'hid\a\1'
                    if ($name -eq 'identity-different-path') { $identity.interfacePath = '\\?\HID#B' }
                    if ($name -eq 'identity-different-instance') { $identity.instanceId = 'HID\A\2' }
                    if ($name -eq 'identity-unavailable') {
                        $identity.status = 'unavailable'; $identity.Remove('interfacePath'); $identity.Remove('instanceId')
                    }
                    if ($name -eq 'identity-after-removal') { $inputRow.device = 1 }
                }
                if ($id -ne 2 -or $name -ne 'identity-missing') { $identity }
                if ($id -eq 2 -and $name -eq 'identity-duplicate') { $identity }
                $inputRow
                @{event='removal'; ms=$inputRow.ms + 10; device=$id}
            }
            foreach ($id in 1..$inputs.Count) { @{event='device_summary';ms=30010;device=$id} }
        }
        if ($name -eq 'raw-api-error') { @{ event = 'error'; ms = 29900; stage = 'GetRawInputData'; win32 = 5 } }
        @{ event = 'end'; ms = 30010; complete = $true; messages = $inputs.Count; reports = 2 * $inputs.Count;
            comparisons = $inputs.Count; changes = [int]$changes; devices=$inputs.Count }
    )
    Write-Rows $rawRows (Join-Path $dir 'raw-input.jsonl')
    $out = & $shell -NoProfile -File $reader -CaptureDirectory $dir
    $code = $LASTEXITCODE
    $out | Set-Content -LiteralPath (Join-Path $dir 'readback.json') -Encoding UTF8
    $v = ($out -join "`n") | ConvertFrom-Json
    if ($case.rejects) {
        if ($code -ne 1 -or $v.status -ne 'INCOMPLETE_CAPTURE') { throw "Expected rejection: $name ($out)" }
    } elseif ($code -ne 0 -or $v.status -ne 'CAPTURE_PARSED' -or $v.productIsolation -ne 'NOT_DETERMINED' -or
        ($case.x -and $v.xinput -cne $case.x) -or ($case.raw -and $v.rawInput -cne $case.raw)) {
        throw "Wrong classification: $name ($out)"
    }
    if ($case.game -and !$case.rejects -and ($v.scenario -cne 'game' -or $v.physicalIdentity -cne 'NOT_BOUND' -or
        ($case.gameX -and $v.gameForeground.xinput -cne $case.gameX) -or ($case.gameRaw -and $v.gameForeground.rawInput -cne $case.gameRaw) -or
        ($case.returnX -and $v.desktopReturn.xinput -cne $case.returnX) -or ($case.returnRaw -and $v.desktopReturn.rawInput -cne $case.returnRaw))) {
        throw "Wrong game crossing classification: $name ($out)"
    }
    if ($name -eq 'quiet' -and ($v.phases.'before-off'.rawInput.deviceCounts.'1'.changes -ne 1 -or
        $v.phases.'after-off'.rawInput.deviceCounts.'2'.changes -ne 1 -or $v.physicalIdentity -ne 'NOT_BOUND' -or
        $v.rawCollections.state -cne 'NOT_RECORDED')) {
        throw 'Opaque device lifetime observations were not preserved separately'
    }
    if ($case.identity -and !$case.rejects -and ($v.rawCollections.state -cne 'WINDOWS_COLLECTIONS_ONLY' -or
        $v.rawCollections.phases.'game-foreground'.comparedToBeforeOff -cne $case.collection -or
        ($case.collectionState -and $v.rawCollections.phases.'game-foreground'.state -cne $case.collectionState) -or
        $v.rawCollections.phases.'after-off'.comparedToBeforeOff -cne ($case.finalCollection ?? 'SAME_WINDOWS_COLLECTION_OBSERVED') -or
        $v.leaseJoinCandidate -or ($out -join "`n") -cmatch 'interfacePath|instanceId')) { throw "Wrong collection readback: $name ($out)" }
}
"WIN5_MOUSE_CROSSING_READER_SELFTEST PASS ($($cases.Count)/$($cases.Count))"
