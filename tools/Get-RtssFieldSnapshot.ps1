[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('before', 'after')]
    [string] $Phase
)

$culture = [Globalization.CultureInfo]::InvariantCulture
$started = [DateTimeOffset]::Now
$targets = @()
$queryState = 'enumeration-failed'
try {
    $processes = @(Get-Process -ErrorAction Stop)
    $queryState = 'not-observed'
    $targets = @(foreach ($process in $processes) {
        if ($process.ProcessName -ine 'RTSS') { continue }
        $created = $null
        try {
            $start = $process.StartTime
            if ($start -is [DateTime]) {
                $filetime = $start.ToFileTimeUtc()
                if ($filetime -gt 0) { $created = $filetime.ToString($culture) }
            }
        } catch {}
        [ordered]@{
            pid = $process.Id
            sessionId = $process.SessionId
            processCreated = $created
            identityState = if ($null -eq $created) { 'creation-time-unavailable' } else { 'reported' }
        }
    })
    if ($targets.Count -gt 0) { $queryState = 'observed-by-name' }
} catch {
    $queryState = 'enumeration-failed'
    $targets = @()
}

[ordered]@{
    schemaVersion = 1
    phase = $Phase.ToLowerInvariant()
    startedLocal = $started.ToString('o', $culture)
    finishedLocal = [DateTimeOffset]::Now.ToString('o', $culture)
    state = $queryState
    targets = $targets
    scope = 'One local name-based RTSS snapshot. Not image verification, family enumeration, exit, restart, or action attribution.'
} | ConvertTo-Json -Depth 4
