$ErrorActionPreference = 'Stop'
$reader = Join-Path $PSScriptRoot 'Get-RtssFieldSnapshot.ps1'
$failEnumeration = $false
$processRows = @()

function Get-Process {
    [CmdletBinding()]
    param()
    if ($failEnumeration) { throw 'fixture enumeration failure' }
    $processRows
}

$start = [DateTime]::new(2026, 12, 7, 0, 0, 0, [DateTimeKind]::Utc).AddTicks(123)
$processRows = @(
    [pscustomobject]@{ ProcessName = 'rtss'; Id = 12; SessionId = 1; StartTime = $start }
    [pscustomobject]@{ ProcessName = 'RTSS'; Id = 13; SessionId = 2; StartTime = $null }
    [pscustomobject]@{ ProcessName = 'RTSSHooksLoader64'; Id = 14; SessionId = 1; StartTime = $start }
)
$result = & $reader -Phase before | ConvertFrom-Json
if ($result.state -cne 'observed-by-name' -or $result.phase -cne 'before' -or $result.targets.Count -ne 2 -or
    $result.targets[0].pid -ne 12 -or $result.targets[0].processCreated -isnot [string] -or
    $result.targets[0].processCreated -cne $start.ToFileTimeUtc().ToString() -or
    $result.targets[1].identityState -cne 'creation-time-unavailable' -or
    $null -ne $result.targets[1].processCreated) { throw 'observed targets not preserved' }

$processRows = @()
$result = & $reader -Phase after | ConvertFrom-Json
if ($result.state -cne 'not-observed' -or $result.targets.Count -ne 0) { throw 'absence not distinguished' }

$failEnumeration = $true
$result = & $reader -Phase after | ConvertFrom-Json
if ($result.state -cne 'enumeration-failed' -or $result.targets.Count -ne 0) { throw 'query failure not distinguished' }
Write-Output 'RTSS field snapshot self-test passed.'
