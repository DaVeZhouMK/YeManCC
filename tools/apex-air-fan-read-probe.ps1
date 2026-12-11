# Field evidence only. Never invokes a write method or claims fan ownership.
[CmdletBinding()]
param([string]$OutputPath, [switch]$HostStyle)
$ErrorActionPreference = 'Stop'
$owned = [Collections.Generic.List[object]]::new()
$result = [ordered]@{
    schemaVersion = 1
    observedAtUtc = [DateTime]::UtcNow.ToString('o')
    status = 'not-started'
    invocation = if ($HostStyle) { 'system-management-positional' } else { 'cim-named' }
    identity = $null
    firmware = [ordered]@{ status = 'not-read'; biosVersion = $null; ecMajor = $null; ecMinor = $null; error = $null }
    endpoint = [ordered]@{ namespace = 'root/wmi'; class = 'SuRwECRegInterface'; count = $null; countCappedAt = if ($HostStyle) { 2 } else { $null } }
    reads = @()
    hardwareWritePerformed = $false
    error = $null
    cleanupErrors = @()
}

try {
    $result.status = 'identity-query-failed'
    $boards = @(Get-CimInstance -Namespace root/cimv2 -ClassName Win32_BaseBoard -OperationTimeoutSec 10)
    if ($boards.Count -ne 1) { throw 'Expected exactly one baseboard.' }
    $board = $boards[0]
    $maker = ([string]$board.Manufacturer).Trim().ToUpperInvariant()
    $model = ([string]$board.Product).Trim().ToUpperInvariant()
    $result.identity = [ordered]@{ manufacturer = $maker; boardProduct = $model }
    $result.status = 'identity-not-admitted'
    if ($maker -cne 'ONE-NETBOOK' -or $model -cne 'ONEXPLAYER APEX AIR') {
        throw 'Board identity does not match the exact APEX AIR capability.'
    }

    try {
        $biosRows = @(Get-CimInstance -Namespace root/cimv2 -ClassName Win32_BIOS -OperationTimeoutSec 10)
        if ($biosRows.Count -ne 1) { throw 'Expected exactly one SMBIOS firmware record.' }
        $bios = $biosRows[0]
        $result.firmware.biosVersion = $bios.SMBIOSBIOSVersion
        foreach ($entry in @(@('ecMajor', 'EmbeddedControllerMajorVersion'), @('ecMinor', 'EmbeddedControllerMinorVersion'))) {
            $component = $bios.($entry[1])
            if ($null -ne $component -and $component -ge 0 -and $component -lt 255) {
                $result.firmware[$entry[0]] = $component
            }
        }
        $result.firmware.status = 'smbios-observed'
    } catch {
        $result.firmware.status = 'unavailable'
        $result.firmware.error = $_.Exception.Message
    }

    $result.status = 'endpoint-query-failed'
    if ($HostStyle) {
        Add-Type -AssemblyName System.Management
        $searcher = New-Object -TypeName System.Management.ManagementObjectSearcher -ArgumentList 'root\WMI', 'SELECT * FROM SuRwECRegInterface'
        $owned.Add($searcher)
        $searcher.Options.Timeout = [TimeSpan]::FromSeconds(3)
        $collection = $searcher.Get()
        $owned.Add($collection)
        $enumerator = $collection.GetEnumerator()
        $owned.Add($enumerator)
        $endpoints = @()
        while ($endpoints.Count -lt 2 -and $enumerator.MoveNext()) {
            $endpoint = $enumerator.Current
            $owned.Add($endpoint)
            $endpoints += $endpoint
        }
    } else {
        $endpoints = @(Get-CimInstance -Namespace root/wmi -ClassName SuRwECRegInterface -OperationTimeoutSec 10)
    }
    $result.endpoint.count = $endpoints.Count
    $result.status = 'endpoint-not-unique'
    if ($endpoints.Count -ne 1) { throw 'Expected exactly one vendor WMI instance.' }
    if ($HostStyle -and [string]::IsNullOrWhiteSpace($endpoints[0].Path.Path)) {
        $result.status = 'endpoint-path-missing'
        throw 'Expected a nonempty WMI instance path.'
    }

    $result.status = 'read-method-schema-unconfirmed'
    if ($HostStyle) {
        $target = $endpoints[0]
        $invoke = $target.GetType().GetMethod('InvokeMethod', [type[]]@([string], [object[]]))
        if (-not $invoke) { throw 'Expected the Host positional InvokeMethod overload.' }
        # The product releases enumeration resources before using the selected row.
        for ($i = 2; $i -ge 0; $i--) {
            $owned[$i].Dispose()
            $owned.RemoveAt($i)
        }
    } else {
        $class = Get-CimClass -Namespace root/wmi -ClassName SuRwECRegInterface -OperationTimeoutSec 10
        $readMethod = $class.CimClassMethods['ReadECReg']
        if (-not $readMethod -or [string]$readMethod.Parameters['GroupOffset'].CimType -cne 'UInt32' -or
            [string]$readMethod.Parameters['uStringReturn'].CimType -cne 'String') {
            throw 'Expected ReadECReg with UInt32 GroupOffset and string uStringReturn.'
        }
    }

    foreach ($register in @(0x044A, 0x044B)) {
        $packed = [uint32](($register -shr 8) -bor (($register -band 0xFF) -shl 8))
        $sample = [ordered]@{ register = '0x{0:X4}' -f $register; groupOffset = '0x{0:X4}' -f $packed; rawReply = $null; format = 'unrecognized'; star = $null; value = $null }
        $result.reads += $sample
        $result.status = 'read-method-failed'
        if ($HostStyle) {
            $argumentArray = [object[]]@($packed, $null)
            $sample.methodReturnValue = $invoke.Invoke($target, [object[]]@('ReadECReg', $argumentArray))
            $sample.rawReply = $argumentArray[1]
        } else {
            $reply = Invoke-CimMethod -InputObject $endpoints[0] -MethodName ReadECReg -Arguments @{ GroupOffset = $packed } -OperationTimeoutSec 10
            $sample.rawReply = $reply.uStringReturn
            $sample.methodReturnValue = $reply.ReturnValue
        }
        $text = ([string]$sample.rawReply).Trim()
        if ($text -cmatch '^([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})[0-9A-Fa-f]{12}$') {
            $sample.format = 'contiguous-16-hex'
        } elseif ($text -match '^(?:0x)?([0-9a-f]{1,2})\s*,\s*(?:0x)?([0-9a-f]{1,2})(?:,.*)?$') {
            $sample.format = 'comma-delimited'
        }
        $result.status = 'read-reply-unconfirmed'
        if ($sample.format -eq 'unrecognized') { throw 'Unrecognized ReadECReg reply shape.' }
        $sample.star = [Convert]::ToByte($Matches[1], 16)
        if ($sample.star -ne 0) { throw 'ReadECReg returned a nonzero STAR.' }
        $sample.value = [Convert]::ToByte($Matches[2], 16)
    }
    $result.status = 'two-read-replies-observed'
} catch {
    $result.error = $_.Exception.Message
} finally {
    for ($i = $owned.Count - 1; $i -ge 0; $i--) {
        try { $owned[$i].Dispose() }
        catch { $result.cleanupErrors += $_.Exception.Message }
    }
}

$json = $result | ConvertTo-Json -Depth 6
if ($OutputPath) {
    $json | Out-File -LiteralPath $OutputPath -Encoding utf8 -NoClobber
} else {
    $json
}
