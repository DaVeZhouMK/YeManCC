function Read-ForegroundQualification($identity, $window, [string]$folder) {
    if ($window.Contains('foregroundTrajectory')) { throw 'Alternating focus requires the separate Auto workload gate; it is not a single-foreground replay.' }
    if (!$identity.Contains('foregroundAdmission') -and !$identity.Contains('expectedForegroundBirthFileTime') -and !$window.Contains('foreground')) { return }
    $scene = $window.foreground
    $begin = $identity.foregroundAdmission
    $end = Read-Json (Join-Path $folder 'FOREGROUND-END.json')
    if ($scene.pid -le 0 -or $scene.birthFileTime -cnotmatch '^[1-9][0-9]{0,18}$' -or
        $scene.birthFileTime -cne $identity.expectedForegroundBirthFileTime -or $scene.frequency -le 0 -or $scene.samples.Count -lt 3) {
        throw "Incomplete foreground qualification: $folder"
    }
    $last = 0L
    foreach ($sample in (@($begin) + $scene.samples + @($end))) {
        if ($sample.matched -cne $true -or $sample.heldAlive -cne $true -or $sample.pid -ne $scene.pid -or
            $sample.expectedPid -ne $scene.pid -or $sample.capturedAtQpc -le $last) { throw "Invalid foreground sample: $folder" }
        $last = [long]$sample.capturedAtQpc
    }
    $maxGap = 0.0
    for ($i = 1; $i -lt $scene.samples.Count; ++$i) {
        $maxGap = [Math]::Max($maxGap, 1000.0 * ($scene.samples[$i].capturedAtQpc - $scene.samples[$i - 1].capturedAtQpc) / $scene.frequency)
    }
    $duration = ([datetimeoffset]$window.endUtc - [datetimeoffset]$window.beginUtc).TotalMilliseconds
    $span = 1000.0 * ($scene.samples[-1].capturedAtQpc - $scene.samples[0].capturedAtQpc) / $scene.frequency
    if ($maxGap -gt 600 -or [Math]::Abs($duration - $span) -gt 50) { throw "Foreground samples do not cover the measured window: $folder" }
    [ordered]@{pid=$scene.pid; birth=$scene.birthFileTime; samples=$scene.samples.Count; maxGapMs=$maxGap}
}
