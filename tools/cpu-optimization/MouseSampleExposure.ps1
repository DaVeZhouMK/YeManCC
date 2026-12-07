# Dot-source only. This validates evidence; it does not sample or export logs.
function Convert-MouseSampleRead($sample,[int]$writerPid,[long]$birth) {
    [ordered]@{beginQpc=$sample.BeginQpc;endQpc=$sample.EndQpc;qpcFrequency=$sample.Frequency;route=@{
        schemaVersion=2;writerPid=$writerPid;writerProcessCreation100ns=[string]$birth
        capturedAtTickMs=$sample.TickMs;detailEnabledAtSnapshot=$sample.Detail;counterLimit=[uint32]::MaxValue
        counts=@{producerQueuedFrames=$sample.Queued;producerQueuedPointerFrames=$sample.Pointer}
    }}
}

function Read-MouseSampleExposure($window, $before, $after) {
    function Read-UInt($value, [string]$field) {
        if ($value -isnot [int] -and $value -isnot [long] -and $value -isnot [uint32] -and $value -isnot [uint64]) {
            throw "Expected integer: $field"
        }
        if ($value -lt 0 -or $value -gt [long]::MaxValue) { throw "Integer out of range: $field" }
        [long]$value
    }
    $lo=Read-UInt $window.beginQpc 'window begin QPC'
    $hi=Read-UInt $window.endQpc 'window end QPC'
    $frequency=Read-UInt $window.qpcFrequency 'QPC frequency'
    $pidValue=Read-UInt $window.pid 'writer PID'
    if (!$pidValue -or !$lo -or $hi -le $lo -or !$frequency -or
        $window.birthFileTime -isnot [string] -or $window.birthFileTime -cnotmatch '^[1-9][0-9]{0,18}$') {
        throw 'Invalid measurement window or writer identity'
    }
    $previous=$lo
    $previousTick=0L
    $points=@(foreach ($read in @($before,$after)) {
        $begin=Read-UInt $read.beginQpc 'counter read begin QPC'
        $end=Read-UInt $read.endQpc 'counter read end QPC'
        $route=$read.route
        $tick=Read-UInt $route.capturedAtTickMs 'producer snapshot tick'
        if ($begin -le $previous -or $end -lt $begin -or $end -ge $hi -or
            (Read-UInt $read.qpcFrequency 'counter read QPC frequency') -ne $frequency -or $tick -le $previousTick) {
            throw 'Counter reads must be distinct and wholly inside the measurement window'
        }
        if ((Read-UInt $route.schemaVersion 'route schema') -ne 2 -or
            (Read-UInt $route.writerPid 'route writer PID') -ne $pidValue -or
            $route.writerProcessCreation100ns -isnot [string] -or $route.writerProcessCreation100ns -cne $window.birthFileTime -or
            $route.detailEnabledAtSnapshot -isnot [bool] -or !$route.detailEnabledAtSnapshot -or
            (Read-UInt $route.counterLimit 'counter limit') -ne [uint32]::MaxValue) {
            throw 'Unexpected writer identity or route counter schema'
        }
        $queued=Read-UInt $route.counts.producerQueuedFrames 'queued frames'
        $pointer=Read-UInt $route.counts.producerQueuedPointerFrames 'queued pointer frames'
        if ($queued -ge [uint32]::MaxValue -or $pointer -gt $queued) { throw 'Invalid or saturated producer counter' }
        $previous=$end
        $previousTick=$tick
        @{queued=$queued;pointer=$pointer;begin=$begin;end=$end}
    })
    $queuedDelta=$points[1].queued-$points[0].queued
    $pointerDelta=$points[1].pointer-$points[0].pointer
    if ($queuedDelta -le 0 -or $pointerDelta -lt 0 -or $pointerDelta -gt $queuedDelta) {
        throw 'No proven enqueue exposure or inconsistent producer deltas'
    }
    # The individual loads are not simultaneous. Use the outer bounds for
    # minimum rates and the inner bounds for maximum rates, never a midpoint.
    $outer=[decimal]($points[1].end-$points[0].begin)/$frequency
    $inner=[decimal]($points[1].begin-$points[0].end)/$frequency
    [pscustomobject]@{
        queuedDelta=$queuedDelta;pointerDelta=$pointerDelta
        queuedPerSecondLower=$queuedDelta/$outer;queuedPerSecondUpper=$queuedDelta/$inner
        pointerPerSecondLower=$pointerDelta/$outer;pointerPerSecondUpper=$pointerDelta/$inner
    }
}
