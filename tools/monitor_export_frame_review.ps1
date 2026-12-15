# Offline only. Do not use a nearby sample as proof of the exported frame.
param([Parameter(Mandatory)][string]$Archive, [switch]$Resume)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
function Read-Member($name, $limit) {
    $entries = @($zip.Entries | Where-Object FullName -CEQ $name)
    if (!$entries.Count) { return }
    if ($entries.Count -ne 1 -or $entries[0].Length -gt $limit) { throw "Invalid archive member: $name" }
    $reader = [IO.StreamReader]::new($entries[0].Open())
    try { $reader.ReadToEnd() } finally { $reader.Dispose() }
}
try {
    $manifest = Read-Member 'YeManCC-export-manifest.txt' 1MB
    $operations = @($manifest -split '\n' | Where-Object { $_ -cmatch '^exportOperation=' })
    if ($operations.Count -ne 1) { throw 'Unique export identity unavailable' }
    $owner = $operations[0].Substring('exportOperation='.Length) | ConvertFrom-Json
    $exportState = Read-Member 'monitor-export-state.json' 32KB | ConvertFrom-Json
    $summary = $exportState.snapshot
    $keys = 'session','generation','relayEpoch','seq','collectedAt'
    foreach ($key in $keys) {
        if ($summary.$key -isnot [long] -and $summary.$key -isnot [int]) { throw "Missing numeric $key" }
    }
    if ($owner.writerPid -le 0 -or $owner.writerProcessCreation100ns -notmatch '^[1-9][0-9]{15,18}$') {
        throw 'Invalid writer identity'
    }
    $allowed = 'no-game','producer-unavailable','no-accepted-row','foreign-target','target-unconfirmed','usable-row','below-display-minimum'
    $found = 0
    $invalid = 0
    $result = [ordered]@{seq=$summary.seq;match='not-found';fpsPresent=($summary.fpsPresent -eq $true)}
    if ($Resume) {
        # The HUD can become visible after the last cached sensor sample.
        $eventEnd = $summary.collectedAt
        if ($exportState.observedAtMs -is [long] -and $exportState.observedAtMs -gt 0) {
            $eventEnd = $exportState.observedAtMs
        }
        $wake = $null
        foreach ($file in 'sleep-facts.log','sleep-facts.log.previous') {
            foreach ($line in ((Read-Member $file 4MB) -split '\n')) {
                if (!$line.Contains('pbt-resume-keep-writer')) { continue }
                try { $fact = $line | ConvertFrom-Json } catch { $invalid++; continue }
                if ($fact.event -ceq 'pbt-resume-keep-writer' -and $fact.writerPid -eq $owner.writerPid -and
                    $fact.writerProcessCreation100ns -ceq $owner.writerProcessCreation100ns -and
                    $fact.utcEpochMs -is [long] -and $fact.utcEpochMs -gt 0 -and $fact.utcEpochMs -le $eventEnd -and
                    (!$wake -or $fact.utcEpochMs -gt $wake)) {
                    $wake = $fact.utcEpochMs
                    $wakeGeneration = $fact.writerPowerGeneration
                }
            }
        }
        # Offsets describe retained samples only, not the actual recovery latency.
        $timeline = [ordered]@{resumeUtcMs=$wake; samples=0; firstRetainedSampleMs=$null; firstUsableRowMs=$null; firstFpsPacketMs=$null; firstBothForeignMs=$null}
        $result.resume = $timeline
        $timeline.firstWindowShownMs = $null
        if ($wake -and $wakeGeneration -gt 0) {
            foreach ($file in 'native-lifecycle.log','native-lifecycle.log.1') {
                foreach ($line in ((Read-Member $file 8MB) -split '\n')) {
                    if (!$line.Contains('desktopHud.windowShown')) { continue }
                    try { $event = $line | ConvertFrom-Json } catch { $invalid++; continue }
                    if ($event.event -cne 'desktop-hud-event' -or $event.hudEvent -cne 'desktopHud.windowShown' -or
                        $event.pid -ne $owner.writerPid -or $event.writerProcessCreation100ns -cne $owner.writerProcessCreation100ns -or
                        $event.powerGeneration -ne $wakeGeneration -or $event.hud.visible -isnot [bool] -or !$event.hud.visible) { continue }
                    $shown = $event.hud.shownUtcMs
                    if ($shown -isnot [long] -or $shown -lt $wake -or $shown -gt $eventEnd) { continue }
                    $elapsed = $shown - $wake
                    if ($null -eq $timeline.firstWindowShownMs -or $elapsed -lt $timeline.firstWindowShownMs) {
                        $timeline.firstWindowShownMs = $elapsed
                    }
                }
            }
        }
    }
    foreach ($file in 'monitor-detail.log','monitor-detail.log.1') {
        foreach ($line in ((Read-Member $file 4MB) -split '\n')) {
            if (!$line.Trim()) { continue }
            try { $row = $line | ConvertFrom-Json } catch { $invalid++; continue }
            if ($row.writerPid -ne $owner.writerPid -or $row.writerProcessCreation100ns -cne $owner.writerProcessCreation100ns) { continue }
            $s = $row.snapshot
            if ($Resume -and $wake -and $s.session -eq $summary.session -and $s.relayEpoch -eq $summary.relayEpoch -and
                $s.collectedAt -is [long] -and $s.collectedAt -ge $wake -and $s.collectedAt -le $summary.collectedAt) {
                $timeline.samples++
                $elapsed = $s.collectedAt - $wake
                $hw = $row.hwinfoFpsEvidence
                $observations = @{
                    firstRetainedSampleMs = $true
                    firstUsableRowMs = ($hw.presented -ceq 'usable-row' -or $hw.displayed -ceq 'usable-row')
                    firstFpsPacketMs = ($s.fps -is [string] -and $s.fps.Length -gt 0)
                    firstBothForeignMs = ($hw.presented -ceq 'foreign-target' -and $hw.displayed -ceq 'foreign-target')
                }
                foreach ($key in $observations.Keys) {
                    if ($observations[$key] -and ($null -eq $timeline[$key] -or $elapsed -lt $timeline[$key])) { $timeline[$key] = $elapsed }
                }
            }
            $same = $true
            foreach ($key in $keys) {
                if (![object]::Equals($row.snapshot.$key,$summary.$key)) { $same=$false; break }
            }
            if (!$same) { continue }
            $found++
            $evidence = $row.hwinfoFpsEvidence
        }
    }
    $result.invalidRows = $invalid
    if ($found -gt 1) { $result.match='ambiguous' }
    if ($found -eq 1) {
        $result.match='exact'
        $selected = $evidence.selectedRowsV1
        if ($selected -is [pscustomobject] -and $selected.gameIsBin -is [bool]) {
            $result.selectedRowsV1 = [ordered]@{gameIsBin=$selected.gameIsBin;presented=$null;displayed=$null}
        }
        foreach ($key in 'presented','displayed') {
            $value = $evidence.$key
            $result[$key] = if ($value -is [string] -and $value -cin $allowed) { $value } else { 'unknown' }
            if (!$result.selectedRowsV1) { continue }
            $sensor = $selected.$key
            if ($sensor -is [pscustomobject] -and $sensor.captionKind -is [string] -and
                $sensor.captionKind -cin 'exe','bin','other','unrecognized' -and $sensor.atLeastOneFps -is [bool]) {
                $result.selectedRowsV1[$key] = @{captionKind=$sensor.captionKind;atLeastOneFps=$sensor.atLeastOneFps}
            }
        }
    }
    $result | ConvertTo-Json
} finally { $zip.Dispose() }
