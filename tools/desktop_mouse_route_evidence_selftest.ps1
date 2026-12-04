#requires -Version 7.5
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$tool = Join-Path $PSScriptRoot 'Compare-YmccMouseRouteEvidence.ps1'
$marker = 'YMCC-NATIVE-BUILD:v1:' + ('a' * 64)
$birth = '134412345678900000'
$limit = [uint32]::MaxValue
$baseFields = ('guiUnavailable activeWindow capture destination cursorPositionChanged guiChangedAtHit contextRevoked ' +
    'staleFrame sourceChanged positionRejected cursorUnknown cursorHidden cursorSuppressed cursorVisible ' +
    'wakeRouteChanged wakeNotSubmitted wakeRejected wakeSubmitted feedSafety feedDeckProof feedFocus feedRelease ' +
    'feedGameProof feedSilence feedOverflow mapperReset').Split(' ')
$newFields = ('producerQueuedFrames producerQueuedPointerFrames consumerFrames consumerPointerFrames ' +
    'consumerLeaseRejected moveDispatch positionSubmitted positionNoop').Split(' ')
$member = 'metadata/log-export-availability.json'
$root = [IO.Directory]::CreateTempSubdirectory('ymcc-mouse-evidence-').FullName
$pin = Join-Path $root 'PACKAGE-READBACK.json'
$beforeZip = Join-Path $root 'before.zip'
$afterZip = Join-Path $root 'after.zip'
$passed = [Collections.Generic.List[string]]::new()

function New-Report([int]$Schema, [uint64]$Tick) {
    $fields = $baseFields
    if ($Schema -eq 2) { $fields += $newFields }
    $counts = [ordered]@{}
    foreach ($field in $fields) { $counts[$field] = 0 }
    return [ordered]@{
        runningNativeBuild = [ordered]@{ schemaVersion = 1; markerKnown = $true; compiledMarker = $marker
            writerPid = 2458; writerProcessCreation100ns = $birth }
        desktopMouseRouteEvidence = [ordered]@{ schemaVersion = $Schema; writerPid = 2458
            writerProcessCreation100ns = $birth; detailEnabledAtSnapshot = $true; capturedAtTickMs = $Tick
            counterLimit = $limit; snapshotAtomicAcrossCounters = $false; snapshotAtomicWithLogFiles = $false; counts = $counts }
    }
}

function Write-TestZip([string]$Path, [string]$Json, [string[]]$MemberNames = @($member)) {
    $file = [IO.File]::Open($Path, [IO.FileMode]::Create)
    try {
        $zip = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($name in $MemberNames) {
                $writer = [IO.StreamWriter]::new($zip.CreateEntry($name).Open())
                try { $writer.Write($Json) } finally { $writer.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $file.Dispose() }
}

function Write-Report([string]$Path, $Report) {
    Write-TestZip $Path ($Report | ConvertTo-Json -Depth 6 -Compress)
}

function Invoke-Comparison {
    & $tool -BeforeZip $beforeZip -AfterZip $afterZip -PackageReadback $pin
}

function Assert-Result([string]$Name, [bool]$Condition) {
    if (!$Condition) { throw "FAILED: $Name" }
    $passed.Add($Name)
}

function Assert-Rejected([string]$Name, [string]$Expected) {
    $actual = 'accepted'
    try { $null = Invoke-Comparison } catch { $actual = $_.Exception.Message }
    if ($actual -cne $Expected) { throw "FAILED: ${Name}; expected [$Expected], got [$actual]" }
    $passed.Add($Name)
}

function Assert-MutationRejected([string]$Name, [string]$Expected, [scriptblock]$Mutation) {
    $report = New-Report 2 101
    $null = & $Mutation $report.desktopMouseRouteEvidence $report.runningNativeBuild $report
    Write-Report $afterZip $report
    Assert-Rejected $Name $Expected
}

try {
    @{ nativeBuildMarker = $marker } | ConvertTo-Json | Set-Content -LiteralPath $pin -Encoding utf8NoBOM
    $baseline = New-Report 1 100
    $later = New-Report 1 101
    $later.desktopMouseRouteEvidence.counts.positionRejected = 2
    Write-Report $beforeZip $baseline
    Write-Report $afterZip $later
    $result = Invoke-Comparison | ConvertFrom-Json -AsHashtable
    Assert-Result 'schema1 pair' ($result.schemaVersion -eq 1 -and $result.build -ceq $marker -and
        $result.writerPid -eq 2458 -and $result.writerProcessCreation100ns -ceq $birth -and
        $result.beforeTickMs -eq 100 -and $result.afterTickMs -eq 101 -and
        $result.nonzeroDeltas.Count -eq 1 -and $result.nonzeroDeltas.positionRejected -eq 2 -and
        $result.saturatedCounters.Count -eq 0)

    $later = New-Report 2 101
    Write-Report $afterZip $later
    Assert-Rejected 'mixed schema 1 to 2' 'MOUSE_DIAGNOSTIC_SCHEMA_CHANGED'
    Write-Report $beforeZip (New-Report 2 100)
    Write-Report $afterZip (New-Report 1 101)
    Assert-Rejected 'mixed schema 2 to 1' 'MOUSE_DIAGNOSTIC_SCHEMA_CHANGED'

    # These observations are deliberately not a coherent event trace.
    $amount = 1
    foreach ($field in $newFields) { $later.desktopMouseRouteEvidence.counts[$field] = $amount++ }
    $later.desktopMouseRouteEvidence.counts.mapperReset = $limit
    Write-Report $afterZip $later
    $result = Invoke-Comparison | ConvertFrom-Json -AsHashtable
    $matches = $result.nonzeroDeltas.Count -eq 9
    $amount = 1
    foreach ($field in $newFields) { $matches = $matches -and $result.nonzeroDeltas[$field] -eq $amount; $amount++ }
    Assert-Result 'schema2 appended counts and saturation' ($result.schemaVersion -eq 2 -and $matches -and
        $result.nonzeroDeltas.mapperReset -eq $limit -and $result.saturatedCounters.Count -eq 1 -and
        $result.saturatedCounters[0] -ceq 'mapperReset')
    Assert-Result 'non-atomic endpoint scope' ($result.detailEnabledAtBothEndpoints -eq $true -and
        $result.continuousDetailProven -eq $false -and $result.physicalInputOrVisibleCursorProven -eq $false -and
        $result.snapshotAtomicAcrossCounters -eq $false -and $result.snapshotAtomicWithLogFiles -eq $false -and
        $result.deltaScope -ceq 'observed-counter-endpoint-differences-only')

    $saturatedBefore = New-Report 2 100
    $saturatedBefore.desktopMouseRouteEvidence.counts.mapperReset = $limit
    $saturatedAfter = New-Report 2 101
    $saturatedAfter.desktopMouseRouteEvidence.counts.mapperReset = $limit
    Write-Report $beforeZip $saturatedBefore
    Write-Report $afterZip $saturatedAfter
    $result = Invoke-Comparison | ConvertFrom-Json -AsHashtable
    Assert-Result 'already saturated and unchanged' ($result.nonzeroDeltas.Count -eq 0 -and
        $result.saturatedCounters.Count -eq 1 -and $result.saturatedCounters[0] -ceq 'mapperReset')
    foreach ($field in @('mapperReset') + $newFields) {
        $regression = New-Report 2 100
        $regression.desktopMouseRouteEvidence.counts[$field] = 1
        Write-Report $beforeZip $regression
        Write-Report $afterZip (New-Report 2 101)
        Assert-Rejected "regression $field" "COUNTER_REGRESSED: $field"
    }
    Write-Report $beforeZip (New-Report 2 100)

    Assert-MutationRejected 'missing route row' 'MOUSE_DIAGNOSTIC_UNAVAILABLE' { param($r,$n,$p) $p.Remove('desktopMouseRouteEvidence') }
    Assert-MutationRejected 'unsupported schema' 'MOUSE_DIAGNOSTIC_UNAVAILABLE' { param($r) $r.schemaVersion = 3 }
    Assert-MutationRejected 'string schema' 'MOUSE_DIAGNOSTIC_UNAVAILABLE' { param($r) $r.schemaVersion = '2' }
    Assert-MutationRejected 'wrong compiled marker' 'WRONG_RUNNING_BUILD' { param($r,$n) $n.compiledMarker = $marker.Replace('a','b') }
    Assert-MutationRejected 'ignorable Unicode in marker' 'WRONG_RUNNING_BUILD' { param($r,$n) $n.compiledMarker = $marker.Insert(21,[string][char]0xad) }
    Assert-MutationRejected 'string known marker' 'WRONG_RUNNING_BUILD' { param($r,$n) $n.markerKnown = 'true' }
    Assert-MutationRejected 'boolean native PID' 'WRITER_NOT_BOUND' { param($r,$n) $n.writerPid = $true }
    Assert-MutationRejected 'string route PID' 'WRITER_NOT_BOUND' { param($r) $r.writerPid = '2458' }
    Assert-MutationRejected 'mismatched PID' 'WRITER_NOT_BOUND' { param($r,$n) $n.writerPid = 2459 }
    Assert-MutationRejected 'different PID lifetime' 'PROCESS_LIFETIME_CHANGED' { param($r,$n) $r.writerPid = $n.writerPid = 2459 }
    Assert-MutationRejected 'mismatched birth' 'WRITER_NOT_BOUND' { param($r,$n) $n.writerProcessCreation100ns = '1' }
    Assert-MutationRejected 'numeric birth' 'WRITER_NOT_BOUND' { param($r,$n) $n.writerProcessCreation100ns = [long]$birth }
    Assert-MutationRejected 'birth outside uint64' 'WRITER_NOT_BOUND' { param($r,$n) $r.writerProcessCreation100ns = $n.writerProcessCreation100ns = '18446744073709551616' }
    Assert-MutationRejected 'same PID reused' 'PROCESS_LIFETIME_CHANGED' { param($r,$n) $r.writerProcessCreation100ns = $n.writerProcessCreation100ns = '134412345678900001' }
    Assert-MutationRejected 'disabled detail' 'DETAIL_NOT_ENABLED_AT_EXPORT' { param($r) $r.detailEnabledAtSnapshot = $false }
    Assert-MutationRejected 'string detail' 'DETAIL_NOT_ENABLED_AT_EXPORT' { param($r) $r.detailEnabledAtSnapshot = 'true' }
    Assert-MutationRejected 'equal ticks' 'EXPORT_ORDER_UNCONFIRMED' { param($r) $r.capturedAtTickMs = 100 }
    Assert-MutationRejected 'reverse ticks' 'EXPORT_ORDER_UNCONFIRMED' { param($r) $r.capturedAtTickMs = 99 }
    Assert-MutationRejected 'negative tick' 'INVALID_COUNTER_SCHEMA' { param($r) $r.capturedAtTickMs = -1 }
    Assert-MutationRejected 'string limit' 'INVALID_COUNTER_SCHEMA' { param($r) $r.counterLimit = '4294967295' }
    Assert-MutationRejected 'wrong limit' 'INVALID_COUNTER_SCHEMA' { param($r) $r.counterLimit = 4294967294 }
    Assert-MutationRejected 'missing appended counter' 'INVALID_COUNTER_SCHEMA' { param($r) $r.counts.Remove('positionNoop') }
    Assert-MutationRejected 'unknown extra counter' 'INVALID_COUNTER_SCHEMA' { param($r) $r.counts['newUnrecognizedCount'] = 0 }
    Assert-MutationRejected 'wrong counter case' 'INVALID_COUNTER: positionNoop' { param($r) $r.counts.Remove('positionNoop'); $r.counts['PositionNoop'] = 0 }
    Assert-MutationRejected 'overflow counter' 'INVALID_COUNTER: positionSubmitted' { param($r) $r.counts.positionSubmitted = 4294967296 }
    Assert-MutationRejected 'negative counter' 'INVALID_COUNTER: consumerLeaseRejected' { param($r) $r.counts.consumerLeaseRejected = -1 }
    Assert-MutationRejected 'fractional counter' 'INVALID_COUNTER: moveDispatch' { param($r) $r.counts.moveDispatch = 0.5 }
    Assert-MutationRejected 'string counter' 'INVALID_COUNTER: consumerFrames' { param($r) $r.counts.consumerFrames = '0' }
    Assert-MutationRejected 'null counter' 'INVALID_COUNTER: producerQueuedPointerFrames' { param($r) $r.counts.producerQueuedPointerFrames = $null }
    $json = New-Report 2 101 | ConvertTo-Json -Depth 6 -Compress
    Write-TestZip $afterZip ($json.Replace('"capturedAtTickMs":101','"capturedAtTickMs":1e3'))
    Assert-Rejected 'exponent tick' 'INVALID_COUNTER_SCHEMA'
    Write-TestZip $afterZip $json @('unrelated.json')
    Assert-Rejected 'missing member' 'AVAILABILITY_MEMBER_MISSING_OR_AMBIGUOUS'
    Write-TestZip $afterZip $json @($member, 'extra/LOG-EXPORT-AVAILABILITY.JSON')
    Assert-Rejected 'ambiguous basename' 'AVAILABILITY_MEMBER_MISSING_OR_AMBIGUOUS'
    Write-TestZip $afterZip ($json.Replace('"positionNoop":0','"positionNoop":1,"positionNoop":0'))
    Assert-Rejected 'duplicate counter key' 'DUPLICATE_JSON_PROPERTY'
    Write-TestZip $afterZip ($json.Replace('"markerKnown":true','"markerKnown":false,"markerKnown":true'))
    Assert-Rejected 'duplicate marker key' 'DUPLICATE_JSON_PROPERTY'

    @{ nativeBuildMarker = $marker } | ConvertTo-Json | Set-Content -LiteralPath $pin -Encoding utf8BOM
    Write-TestZip $afterZip ([string][char]0xfeff + $json)
    $result = Invoke-Comparison | ConvertFrom-Json -AsHashtable
    Assert-Result 'UTF-8 BOM compatibility' ($result.schemaVersion -eq 2 -and $result.nonzeroDeltas.Count -eq 0)

    Write-Report $afterZip (New-Report 2 101)
    @{ nativeBuildMarker = "$marker`n" } | ConvertTo-Json | Set-Content -LiteralPath $pin -Encoding utf8NoBOM
    Assert-Rejected 'invalid marker pin' 'PACKAGE_MARKER_UNAVAILABLE'
    [ordered]@{ passed = $passed.Count; cases = $passed.ToArray() } | ConvertTo-Json -Depth 3
} finally {
    foreach ($file in @($beforeZip,$afterZip,$pin)) { [IO.File]::Delete($file) }
    [IO.Directory]::Delete($root)
}
