#requires -Version 7.5
<#
.SYNOPSIS
Compares desktop mouse route counter endpoints from two YMCC log ZIPs.
.DESCRIPTION
Use -PackageReadback to pin the expected compiled marker when running from the
repo. In a field kit the default is ../PACKAGE-READBACK.json. Snapshots are live,
not atomic across counters or with logs. Saturation may hide increments.
Endpoint deltas do not establish event order, causality, or input.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$BeforeZip,
    [Parameter(Mandatory)][string]$AfterZip,
    [string]$PackageReadback = (Join-Path $PSScriptRoot '../PACKAGE-READBACK.json')
)
$ErrorActionPreference = 'Stop'
$fieldsV1 = @('guiUnavailable','activeWindow','capture','destination','cursorPositionChanged',
    'guiChangedAtHit','contextRevoked','staleFrame','sourceChanged','positionRejected',
    'cursorUnknown','cursorHidden','cursorSuppressed','cursorVisible','wakeRouteChanged',
    'wakeNotSubmitted','wakeRejected','wakeSubmitted','feedSafety','feedDeckProof','feedFocus',
    'feedRelease','feedGameProof','feedSilence','feedOverflow','mapperReset')
$fieldsV2 = $fieldsV1 + @('producerQueuedFrames','producerQueuedPointerFrames','consumerFrames',
    'consumerPointerFrames','consumerLeaseRejected','moveDispatch','positionSubmitted','positionNoop')
$limit = [long][uint32]::MaxValue

function Read-Properties($Element, [string]$ErrorCode) {
    if ($null -eq $Element -or $Element.ValueKind -ne [Text.Json.JsonValueKind]::Object) { throw $ErrorCode }
    # Reject duplicate keys before validation so a parser cannot silently collapse them.
    $properties = [Collections.Generic.Dictionary[string,Text.Json.JsonElement]]::new([StringComparer]::Ordinal)
    foreach ($property in $Element.EnumerateObject()) {
        if (!$properties.TryAdd($property.Name, $property.Value)) { throw 'DUPLICATE_JSON_PROPERTY' }
    }
    return ,$properties
}

function Read-UInt($Element, [uint64]$Max, [string]$ErrorCode) {
    [uint64]$value = 0
    if ($null -eq $Element -or $Element.ValueKind -ne [Text.Json.JsonValueKind]::Number -or
        !$Element.TryGetUInt64([ref]$value) -or $value -gt $Max) { throw $ErrorCode }
    return $value
}

function Read-Birth($Element) {
    [uint64]$parsed = 0
    if ($null -eq $Element -or $Element.ValueKind -ne [Text.Json.JsonValueKind]::String) { throw 'WRITER_NOT_BOUND' }
    $text = $Element.GetString()
    if ($text -cnotmatch '\A[1-9][0-9]{0,19}\z' -or ![uint64]::TryParse($text, [ref]$parsed)) {
        throw 'WRITER_NOT_BOUND'
    }
    return $text
}

function Read-JsonDocument([IO.Stream]$Stream) {
    # Retain compatibility with UTF-8 BOM files written by older PowerShell.
    if ($Stream.ReadByte() -ne 0xef -or $Stream.ReadByte() -ne 0xbb -or $Stream.ReadByte() -ne 0xbf) {
        $Stream.Position = 0
    }
    return [Text.Json.JsonDocument]::Parse($Stream)
}

$proofStream = [IO.File]::OpenRead((Resolve-Path -LiteralPath $PackageReadback).ProviderPath)
try {
    $proofDoc = Read-JsonDocument $proofStream
    try {
        $proof = Read-Properties $proofDoc.RootElement 'PACKAGE_MARKER_UNAVAILABLE'
        if (!$proof.ContainsKey('nativeBuildMarker') -or $proof['nativeBuildMarker'].ValueKind -ne [Text.Json.JsonValueKind]::String -or
            ($marker = $proof['nativeBuildMarker'].GetString()) -cnotmatch '\AYMCC-NATIVE-BUILD:v1:[a-f0-9]{64}\z') {
            throw 'PACKAGE_MARKER_UNAVAILABLE'
        }
    } finally { $proofDoc.Dispose() }
} finally { $proofStream.Dispose() }

function Read-CounterSnapshot([string]$Path) {
    $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Path).ProviderPath)
    try {
        $entries = @($zip.Entries | Where-Object { [string]::Equals($_.Name, 'log-export-availability.json', [StringComparison]::OrdinalIgnoreCase) })
        if ($entries.Count -ne 1 -or $entries[0].Length -gt 32MB) { throw 'AVAILABILITY_MEMBER_MISSING_OR_AMBIGUOUS' }
        $entryStream = $entries[0].Open()
        try {
            # Bound actual inflated bytes as well as the ZIP's declared uncompressed size.
            $buffer = [byte[]]::new(64KB)
            $jsonStream = [IO.MemoryStream]::new()
            try {
                while (($read = $entryStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                    if ($jsonStream.Length + $read -gt 32MB) { throw 'AVAILABILITY_MEMBER_MISSING_OR_AMBIGUOUS' }
                    $jsonStream.Write($buffer, 0, $read)
                }
                if ($jsonStream.Length -ne $entries[0].Length) { throw 'AVAILABILITY_MEMBER_LENGTH_MISMATCH' }
                $jsonStream.Position = 0
                $doc = Read-JsonDocument $jsonStream
            } finally { $jsonStream.Dispose() }
        } finally { $entryStream.Dispose() }
    } finally { $zip.Dispose() }

    try {
        $report = Read-Properties $doc.RootElement 'INVALID_AVAILABILITY_JSON'
        $row = Read-Properties $report['desktopMouseRouteEvidence'] 'MOUSE_DIAGNOSTIC_UNAVAILABLE'
        $schema = Read-UInt $row['schemaVersion'] 2 'MOUSE_DIAGNOSTIC_UNAVAILABLE'
        if ($schema -eq 1) { $fields = $fieldsV1 }
        elseif ($schema -eq 2) { $fields = $fieldsV2 }
        else { throw 'MOUSE_DIAGNOSTIC_UNAVAILABLE' }

        $native = Read-Properties $report['runningNativeBuild'] 'WRONG_RUNNING_BUILD'
        if (!$native.ContainsKey('markerKnown') -or !$native.ContainsKey('compiledMarker') -or
            $native['markerKnown'].ValueKind -ne [Text.Json.JsonValueKind]::True -or
            $native['compiledMarker'].ValueKind -ne [Text.Json.JsonValueKind]::String -or
            ![string]::Equals($native['compiledMarker'].GetString(), $marker, [StringComparison]::Ordinal)) {
            throw 'WRONG_RUNNING_BUILD'
        }
        $writerPid = Read-UInt $row['writerPid'] $limit 'WRITER_NOT_BOUND'
        $nativePid = Read-UInt $native['writerPid'] $limit 'WRITER_NOT_BOUND'
        $birth = Read-Birth $row['writerProcessCreation100ns']
        $nativeBirth = Read-Birth $native['writerProcessCreation100ns']
        if ($writerPid -eq 0 -or $writerPid -ne $nativePid -or $birth -cne $nativeBirth) { throw 'WRITER_NOT_BOUND' }
        if (!$row.ContainsKey('detailEnabledAtSnapshot') -or
            $row['detailEnabledAtSnapshot'].ValueKind -ne [Text.Json.JsonValueKind]::True) { throw 'DETAIL_NOT_ENABLED_AT_EXPORT' }

        $tick = Read-UInt $row['capturedAtTickMs'] ([uint64]::MaxValue) 'INVALID_COUNTER_SCHEMA'
        if ((Read-UInt $row['counterLimit'] $limit 'INVALID_COUNTER_SCHEMA') -ne $limit) { throw 'INVALID_COUNTER_SCHEMA' }
        $counterValues = Read-Properties $row['counts'] 'INVALID_COUNTER_SCHEMA'
        if ($counterValues.Count -ne $fields.Count) { throw 'INVALID_COUNTER_SCHEMA' }
        $counts = [ordered]@{}
        foreach ($field in $fields) {
            $counts[$field] = [long](Read-UInt $counterValues[$field] $limit "INVALID_COUNTER: $field")
        }
        return @{ schemaVersion = $schema; writerPid = $writerPid; writerProcessCreation100ns = $birth
            capturedAtTickMs = $tick; counts = $counts; fields = $fields }
    } finally { $doc.Dispose() }
}

$before = Read-CounterSnapshot $BeforeZip
$after = Read-CounterSnapshot $AfterZip
if ($before.schemaVersion -ne $after.schemaVersion) { throw 'MOUSE_DIAGNOSTIC_SCHEMA_CHANGED' }
if ($before.writerPid -ne $after.writerPid -or $before.writerProcessCreation100ns -cne $after.writerProcessCreation100ns) {
    throw 'PROCESS_LIFETIME_CHANGED'
}
if ($after.capturedAtTickMs -le $before.capturedAtTickMs) { throw 'EXPORT_ORDER_UNCONFIRMED' }
$delta = [ordered]@{}
$saturated = [Collections.Generic.List[string]]::new()
foreach ($field in $before.fields) {
    $a = $before.counts[$field]
    $b = $after.counts[$field]
    if ($b -lt $a) { throw "COUNTER_REGRESSED: $field" }
    if ($b -eq $limit) { $saturated.Add($field) }
    if ($b -ne $a) { $delta[$field] = $b - $a }
}
[ordered]@{
    schemaVersion = $before.schemaVersion; build = $marker
    writerPid = $before.writerPid; writerProcessCreation100ns = $before.writerProcessCreation100ns
    beforeTickMs = $before.capturedAtTickMs; afterTickMs = $after.capturedAtTickMs
    nonzeroDeltas = $delta; saturatedCounters = $saturated.ToArray()
    deltaScope = 'observed-counter-endpoint-differences-only'
    snapshotAtomicAcrossCounters = $false; snapshotAtomicWithLogFiles = $false
    detailEnabledAtBothEndpoints = $true; continuousDetailProven = $false
    physicalInputOrVisibleCursorProven = $false
} | ConvertTo-Json -Depth 4
