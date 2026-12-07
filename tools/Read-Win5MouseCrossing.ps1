[CmdletBinding()]
param([Parameter(Mandatory)][string]$CaptureDirectory,[switch]$IncludeInstanceForLeaseJoin)

$ErrorActionPreference = 'Stop'

function Require($Condition, [string]$Reason) {
    if (!$Condition) { throw [IO.InvalidDataException]::new($Reason) }
}

function Is-Integer($Value, [long]$Min, [long]$Max) {
    ($Value -is [int] -or $Value -is [long]) -and $Value -ge $Min -and $Value -le $Max
}

function Read-CaptureRows([string]$Name) {
    $file = Get-Item -LiteralPath (Join-Path $CaptureDirectory $Name)
    Require (!$file.PSIsContainer -and $file.Length -gt 0 -and $file.Length -le 64MB) "invalid-file-size:$Name"
    Get-Content -LiteralPath $file.FullName -Encoding UTF8 | ForEach-Object {
        Require ($_.Length -gt 0 -and $_.Length -le 16384) "invalid-row-size:$Name"
        $row = ConvertFrom-Json -InputObject $_
        Require ($row -is [pscustomobject]) "invalid-row:$Name"
        $row
    }
}

function Read-XInputWindow($Phase, [object[]]$Samples) {
    $carry = [bool[]]::new(4)
    $atOpen = [bool[]]::new(4)
    $newActive = [bool[]]::new(4)
    $button = [bool[]]::new(4)
    $stick = [bool[]]::new(4)
    $lastActiveRecordTick = $null
    foreach ($row in $Samples) {
        if ($row.tick -ge $Phase.endTick) { break }
        $i = $row.slot
        $active = $row.result -eq 0 -and $row.active
        if ($row.tick -le $Phase.startTick) { $atOpen[$i] = $active }
        if ($row.tick -lt $Phase.startTick) { $carry[$i] = $active; continue }
        if (!$active) { continue }
        $lastActiveRecordTick = $row.tick
        $newActive[$i] = $true
        $button[$i] = $button[$i] -or (($row.controls[0] -band 0x5000) -ne 0)
        $stick[$i] = $stick[$i] -or ([Math]::Abs($row.controls[3]) -gt 16000 -or [Math]::Abs($row.controls[4]) -gt 16000)
    }
    [ordered]@{
        carriedActiveSlots = @(0..3 | Where-Object { $carry[$_] -and $atOpen[$_] })
        activeRecordSlots = @(0..3 | Where-Object { $newActive[$_] })
        gestureSlots = @(0..3 | Where-Object { $button[$_] -and $stick[$_] })
        lastActiveRecordTick = $lastActiveRecordTick
    }
}

function Read-AutoWindow($Window,$Before,$After,[string]$Control) {
    $x = if ($Window.xinput.activeRecordSlots.Count) { 'ACTIVE_RECORD_IN_AUTO' }
        elseif ($Window.xinput.carriedActiveSlots.Count) { 'ACTIVE_STATE_CARRIED_INTO_AUTO' }
        elseif ($Before.xinput.gestureSlots.Count -ne 1 -or $After.xinput.gestureSlots.Count -ne 1 -or
            $Before.xinput.activeRecordSlots.Count -ne 1 -or $After.xinput.activeRecordSlots.Count -ne 1) { "NO_UNIQUE_${Control}_GESTURE_CONTROLS" }
        else { "NO_ACTIVE_STATE_IN_AUTO_WITH_${Control}_CONTROLS" }
    $raw = if ($Window.rawInput.changes) { 'CHANGED_GAME_HID_REPORTS_IN_AUTO' }
        elseif ($Window.rawInput.reports) { 'GAME_HID_REPORTS_WITHOUT_CHANGES_IN_AUTO' }
        elseif (!$Before.rawInput.changes -or !$After.rawInput.changes) { "NO_CHANGED_${Control}_REPORT_CONTROLS" }
        else { "NO_GAME_HID_REPORTS_IN_AUTO_WITH_${Control}_CONTROLS" }
    @{xinput=$x;rawInput=$raw}
}

function Read-RawCollection($Phase, $Lifetimes) {
    $counts = $Phase.rawInput.deviceCounts
    if (!$counts.Count) { return @{state='NO_REPORTS'} }
    if ($counts.Count -ne 1) { return @{state='MULTIPLE_REPORTING_LIFETIMES'} }
    $id = @($counts.Keys)[0]
    if (!$counts[$id].changes) { return @{state='NO_CHANGED_REPORTS';device=$id} }
    $identity = $Lifetimes[$id].identity
    if ($identity.status -cne 'resolved') { return @{state='IDENTITY_UNAVAILABLE';device=$id} }
    @{state='ONE_WINDOWS_COLLECTION';device=$id}
}

function Compare-RawCollection($Reference, $Observed, $Lifetimes) {
    if ($Reference.state -cne 'ONE_WINDOWS_COLLECTION' -or $Observed.state -cne 'ONE_WINDOWS_COLLECTION') { return 'UNKNOWN' }
    $a = $Lifetimes[$Reference.device].identity
    $b = $Lifetimes[$Observed.device].identity
    $cmp = [StringComparison]::OrdinalIgnoreCase
    if ([string]::Equals($a.interfacePath,$b.interfacePath,$cmp) -and [string]::Equals($a.instanceId,$b.instanceId,$cmp)) {
        return 'SAME_WINDOWS_COLLECTION_OBSERVED'
    }
    'DIFFERENT_WINDOWS_COLLECTION_OBSERVED'
}

try {
    $m = @(Read-CaptureRows 'xinput.jsonl')
    $r = @(Read-CaptureRows 'raw-input.jsonl')
    $marker = Get-Item -LiteralPath (Join-Path $CaptureDirectory 'phases.json')
    Require (!$marker.PSIsContainer -and $marker.Length -le 64KB) 'invalid-phase-file'
    $p = Get-Content -LiteralPath $marker.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    $maxTick = [long]::MaxValue - 1000000
    Require ($p.status -ceq 'CROSSING_CAPTURED' -and $p.clock -ceq 'GetTickCount64' -and
        $p.backend -cin @('ymcc','joyxoff') -and $p.expectedNativeBuild -cmatch '^[a-f0-9]{64}$' -and
        (Is-Integer $p.launchTick 1 $maxTick) -and $p.readerExitCodes.xinput -eq 0 -and $p.readerExitCodes.rawInput -eq 0) 'capture-not-complete'
    Require ($m.Count -ge 6 -and $r.Count -ge 3) 'missing-capture-rows'
    $xStart = $m[0]; $xEnd = $m[-1]
    $rawStart = $r[0]; $registered = $r[1]; $rawEnd = $r[-1]
    Require ($xStart.event -ceq 'start' -and $xStart.scope -ceq 'unprivileged external XInput 1.4 only' -and
        $xStart.sampleMs -eq 25 -and (Is-Integer $xStart.seconds 30 180) -and
        (Is-Integer $xStart.pid 1 0xffffffffL) -and $xStart.pid -eq $p.readerPids.xinput -and
        (Is-Integer $xStart.tick $p.launchTick $maxTick) -and $xEnd.event -ceq 'end' -and
        (Is-Integer $xEnd.elapsedMs ($xStart.seconds * 1000) 360000)) 'invalid-xinput-lifetime'
    Require ($rawStart.event -ceq 'start' -and (Is-Integer $rawStart.schema 1 2) -and
        $rawStart.scope -ceq 'generic_desktop_joystick_gamepad' -and $rawStart.durationMs -eq ($xStart.seconds * 1000) -and
        $registered.event -ceq 'registered' -and (Is-Integer $registered.pid 1 0xffffffffL) -and
        $registered.pid -eq $p.readerPids.rawInput -and $registered.pid -ne $xStart.pid -and
        (Is-Integer $registered.tick $p.launchTick $maxTick) -and (Is-Integer $registered.ms 0 1000) -and
        $rawEnd.event -ceq 'end' -and $rawEnd.complete -is [bool] -and $rawEnd.complete -and
        (Is-Integer $rawEnd.ms $rawStart.durationMs 360000)) 'invalid-raw-lifetime'

    $coverageStart = [Math]::Max([long]$xStart.tick, [long]($registered.tick + $registered.ms))
    $coverageEnd = [Math]::Min([long]($xStart.tick + $xStart.seconds * 1000), [long]($registered.tick + $rawStart.durationMs))
    $exitScenario = $p.scenario -ceq 'exit'
    $gameScenario = $p.scenario -ceq 'game'
    $handoffScenario = $p.scenario -ceq 'handoff'
    Require (!$p.scenario -or $gameScenario -or (($exitScenario -or $handoffScenario) -and $p.backend -ceq 'ymcc')) 'invalid-crossing-scenario'
    $finalPhase = if ($exitScenario) { 'after-exit' } elseif ($handoffScenario) { 'after-handoff' } else { 'after-off' }
    $names = @('before-off','desktop-auto')
    if ($gameScenario) { $names += @('game-foreground','desktop-return') }
    $names += $finalPhase
    Require (@($p.phases).Count -eq $names.Count) 'missing-phase'
    $lastEnd = $p.launchTick
    for ($i = 0; $i -lt $names.Count; ++$i) {
        $phase = $p.phases[$i]
        Require ($phase.name -ceq $names[$i] -and
            (Is-Integer $phase.modeAcknowledgedTick $lastEnd $coverageEnd) -and
            (Is-Integer $phase.startTick ([Math]::Max([long]$phase.modeAcknowledgedTick, $coverageStart)) $coverageEnd) -and
            (Is-Integer $phase.endTick ($phase.startTick + 1) $coverageEnd)) 'phase-order-or-coverage'
        $lastEnd = $phase.endTick
    }
    if ($exitScenario) {
        $edge = $p.nativeExit
        Require ((Is-Integer $edge.pid 1 0xffffffffL) -and $edge.pid -notin @($xStart.pid,$registered.pid) -and
            (Is-Integer $edge.lastObservedAliveTick $p.phases[1].endTick $coverageEnd) -and
            (Is-Integer $edge.observedExitedTick $edge.lastObservedAliveTick $p.phases[2].modeAcknowledgedTick) -and
            (Is-Integer $edge.exitCode 0 0)) 'invalid-exit-observation'
    }

    $samples = $m[1..($m.Count-2)]
    $seen = [bool[]]::new(4)
    $activeRows = [int[]]::new(4)
    $ms = 0
    foreach ($row in $samples) {
        Require ($row.event -ceq 'sample' -and (Is-Integer $row.slot 0 3) -and
            (Is-Integer $row.ms $ms ($xStart.seconds * 1000 - 1)) -and $row.tick -eq ($xStart.tick + $row.ms) -and
            $row.result -in @(0,1167)) 'invalid-xinput-sample'
        $ms = $row.ms
        if (!$seen[$row.slot]) { Require ($ms -eq 0) 'missing-initial-slot-state'; $seen[$row.slot] = $true }
        if ($row.result -ne 0) { continue }
        $c = @($row.controls)
        Require ($c.Count -eq 7 -and $row.active -is [bool] -and (Is-Integer $c[0] 0 65535) -and
            (Is-Integer $c[1] 0 255) -and (Is-Integer $c[2] 0 255)) 'invalid-xinput-controls'
        foreach ($axis in $c[3..6]) { Require (Is-Integer $axis -32768 32767) 'invalid-xinput-axis' }
        $active = $c[0] -ne 0 -or $c[1] -gt 30 -or $c[2] -gt 30 -or
            [Math]::Abs($c[3]) -gt 7849 -or [Math]::Abs($c[4]) -gt 7849 -or
            [Math]::Abs($c[5]) -gt 8689 -or [Math]::Abs($c[6]) -gt 8689
        Require ($row.active -eq $active) 'xinput-active-flag-mismatch'
        if ($active) { ++$activeRows[$row.slot] }
    }
    $slots = @($xEnd.slots | Sort-Object slot)
    Require ($slots.Count -eq 4 -and $seen -notcontains $false) 'missing-xinput-slot'
    for ($i = 0; $i -lt 4; ++$i) {
        $s = $slots[$i]
        Require ($s.slot -eq $i -and $null -ne $s.queryErrors -and $s.queryErrors -eq 0 -and
            (Is-Integer $s.connectedSamples 0 10000) -and (Is-Integer $s.disconnectedSamples 0 10000) -and
            (Is-Integer $s.activeSamples $activeRows[$i] $s.connectedSamples) -and
            ($s.connectedSamples + $s.disconnectedSamples) -ge ($xStart.seconds * 10) -and
            (($s.activeSamples -eq 0) -eq ($activeRows[$i] -eq 0))) 'invalid-xinput-summary'
    }

    $output = [ordered]@{}
    foreach ($phase in $p.phases) {
        $output[$phase.name] = [ordered]@{
            modeAcknowledgedTick = $phase.modeAcknowledgedTick; startTick = $phase.startTick; endTick = $phase.endTick
            xinput = Read-XInputWindow $phase $samples
            rawInput = [ordered]@{ messages = 0L; reports = 0L; comparisons = 0L; changes = 0L; lastReportTick = $null; deviceCounts = [ordered]@{} }
        }
    }
    $ms = $registered.ms
    $total = @{ messages = 0L; reports = 0L; comparisons = 0L; changes = 0L }
    $identitySchema = $rawStart.schema -eq 2
    $lifetimes = @{}
    $summaryStarted = $false
    $rawEvents = @('input','arrival','removal','device_summary')
    if ($identitySchema) { $rawEvents += 'identity' }
    for ($i = 2; $i -lt $r.Count - 1; ++$i) {
        $row = $r[$i]
        Require ($row.event -cin $rawEvents -and
            (Is-Integer $row.ms $ms $rawEnd.ms) -and (Is-Integer $row.device 1 1000000)) 'invalid-raw-row'
        $ms = $row.ms
        if ($identitySchema) {
            $id = [string]$row.device
            if ($row.event -ceq 'device_summary') {
                $summaryStarted = $true
                Require ($lifetimes.ContainsKey($id) -and !$lifetimes[$id].summarized -and $ms -eq $rawEnd.ms) 'invalid-raw-device-summary'
                $lifetimes[$id].summarized = $true
                continue
            }
            Require (!$summaryStarted -and $ms -lt $rawStart.durationMs) 'raw-event-outside-lifetime'
            if ($row.event -ceq 'identity') {
                Require (!$lifetimes.ContainsKey($id) -and $row.device -eq ($lifetimes.Count + 1) -and
                    $row.status -cin @('resolved','unavailable')) 'invalid-raw-identity-row'
                if ($row.status -ceq 'resolved') {
                    Require ($row.interfacePath -is [string] -and $row.interfacePath.Length -ge 5 -and $row.interfacePath.Length -le 1023 -and
                        $row.interfacePath.StartsWith('\\?\',[StringComparison]::Ordinal) -and $row.interfacePath -cnotmatch '[\x00-\x1f]' -and
                        $row.instanceId -is [string] -and $row.instanceId.Length -le 199 -and
                        $row.instanceId -cmatch '^[^\\\x00-\x1f]+\\[^\\\x00-\x1f]+\\[^\\\x00-\x1f]+$') 'invalid-raw-identity-value'
                } else {
                    Require (!$row.PSObject.Properties['interfacePath'] -and !$row.PSObject.Properties['instanceId']) 'unexpected-raw-identity-value'
                }
                $lifetimes[$id] = @{identity=$row;retired=$false;summarized=$false}
                continue
            }
            Require ($lifetimes.ContainsKey($id) -and !$lifetimes[$id].retired) 'raw-event-without-live-lifetime'
            if ($row.event -ceq 'removal') { $lifetimes[$id].retired = $true }
        }
        if ($row.event -cne 'input') { continue }
        Require ((Is-Integer $row.reports 1 65536) -and (Is-Integer $row.comparisons 0 $row.reports) -and
            (Is-Integer $row.changes 0 $row.comparisons)) 'invalid-raw-counts'
        ++$total.messages
        foreach ($key in @('reports','comparisons','changes')) { $total[$key] += $row.$key }
        $tick = $registered.tick + $ms
        foreach ($phase in $output.Values) {
            if ($tick -lt $phase.startTick -or $tick -ge $phase.endTick) { continue }
            $counts = $phase.rawInput
            ++$counts.messages
            $counts.lastReportTick = $tick
            foreach ($key in @('reports','comparisons','changes')) { $counts[$key] += $row.$key }
            $id = [string]$row.device
            if (!$counts.deviceCounts.Contains($id)) { $counts.deviceCounts[$id] = [ordered]@{ reports = 0L; changes = 0L } }
            $counts.deviceCounts[$id].reports += $row.reports
            $counts.deviceCounts[$id].changes += $row.changes
            if ($identitySchema -and $row.changes) { $counts.deviceCounts[$id].lastChangedTick = $tick }
        }
    }
    foreach ($key in $total.Keys) {
        Require ((Is-Integer $rawEnd.$key 0 ([long]::MaxValue)) -and $total[$key] -eq $rawEnd.$key) 'raw-summary-mismatch'
    }
    $rawCollections = [ordered]@{state='NOT_RECORDED'}
    if ($identitySchema) {
        Require ((Is-Integer $rawEnd.devices 0 1000000) -and $rawEnd.devices -eq $lifetimes.Count -and
            @($lifetimes.Values | Where-Object { !$_.summarized }).Count -eq 0) 'missing-raw-lifetime-summary'
        $collections = [ordered]@{}
        foreach ($name in $output.Keys) { $collections[$name] = Read-RawCollection $output[$name] $lifetimes }
        foreach ($name in $output.Keys) {
            if ($name -ceq 'before-off') { continue }
            $collections[$name].comparedToBeforeOff = Compare-RawCollection $collections['before-off'] $collections[$name] $lifetimes
        }
        $rawCollections = [ordered]@{state='WINDOWS_COLLECTIONS_ONLY';phases=$collections}
    }

    $before = $output['before-off']; $auto = $output['desktop-auto']; $after = $output[$finalPhase]
    $control = if ($exitScenario) { 'BEFORE_AND_AFTER_EXIT' } elseif ($handoffScenario) { 'BEFORE_AND_AFTER_HANDOFF' } else { 'OFF' }
    $observedAuto = Read-AutoWindow $auto $before $after $control
    $result = [ordered]@{
        status = 'CAPTURE_PARSED'; backend = $p.backend; expectedNativeBuild = $p.expectedNativeBuild
        xinput = $observedAuto.xinput; rawInput = $observedAuto.rawInput; phases = $output
        operatorObservation = $p.operatorObservation
        rawCollections = $rawCollections
        physicalIdentity = 'NOT_BOUND'; runningNativeBuild = 'NOT_VERIFIED'; productIsolation = 'NOT_DETERMINED'
        scope = 'Reader observations only. Compare operator gestures, YMCC log identity, and Start11 separately.'
    }
    if ($exitScenario) {
        $result.scenario = 'exit'
        $result.nativeExit = $p.nativeExit
        $result.scope = 'Input samples before and after observed exit. A matching Windows collection is not a physical device or XInput slot binding.'
    }
    if ($handoffScenario) {
        $result.scenario = 'handoff'
        if ($IncludeInstanceForLeaseJoin -and $identitySchema -and
            $collections[$finalPhase].comparedToBeforeOff -ceq 'SAME_WINDOWS_COLLECTION_OBSERVED') {
            $id = $collections[$finalPhase].device
            $result.leaseJoinCandidate = @{
                instanceId=$lifetimes[$id].identity.instanceId;lastChangedTick=$after.rawInput.deviceCounts[$id].lastChangedTick
            }
        }
    }
    if ($gameScenario) {
        $result.scenario = 'game'
        $game = $output['game-foreground']
        $result.gameForeground = [ordered]@{
            xinput = if ($game.xinput.gestureSlots.Count -eq 1 -and $game.xinput.activeRecordSlots.Count -eq 1) { 'UNIQUE_GESTURE_SLOT' } else { 'NO_UNIQUE_GESTURE_SLOT' }
            rawInput = if ($game.rawInput.changes) { 'CHANGED_GAME_HID_REPORTS' } else { 'NO_CHANGED_GAME_HID_REPORTS' }
        }
        $result.desktopReturn = Read-AutoWindow $output['desktop-return'] $before $after $control
        if ($IncludeInstanceForLeaseJoin -and $identitySchema -and
            $collections['game-foreground'].comparedToBeforeOff -ceq 'SAME_WINDOWS_COLLECTION_OBSERVED') {
            $id = $collections['game-foreground'].device
            $result.leaseJoinCandidate = @{
                instanceId=$lifetimes[$id].identity.instanceId;lastChangedTick=$game.rawInput.deviceCounts[$id].lastChangedTick
            }
            if ($collections['after-off'].comparedToBeforeOff -ceq 'SAME_WINDOWS_COLLECTION_OBSERVED') {
                $finalId = $collections['after-off'].device
                $result.leaseJoinCandidate.finalChangedTick=$after.rawInput.deviceCounts[$finalId].lastChangedTick
            }
        }
        $result.scope = 'Operator-marked game and desktop windows. Windows collection readback does not bind a physical pad to the YMCC lease, prove focus continuity, or establish isolation.'
    }
    $result | ConvertTo-Json -Depth 9
} catch {
    [ordered]@{ status = 'INCOMPLETE_CAPTURE'; reason = $_.Exception.Message; productIsolation = 'NOT_DETERMINED' } | ConvertTo-Json
    exit 1
}
