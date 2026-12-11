$ErrorActionPreference = 'Stop'

function Get-CimInstance {
    param($Namespace, $ClassName, $OperationTimeoutSec)
    if ($ClassName -ceq 'Win32_BaseBoard') { return @{ Manufacturer = 'ONE-NETBOOK'; Product = $mock.model } }
    if ($ClassName -ceq 'Win32_BIOS') {
        if ($mock.biosError) { throw 'Fixture SMBIOS unavailable.' }
        return @{ SMBIOSBIOSVersion = 'FIXTURE'; EmbeddedControllerMajorVersion = 0; EmbeddedControllerMinorVersion = 255 }
    }
    if ($ClassName -cne 'SuRwECRegInterface' -or $Namespace -cne 'root/wmi') { throw 'Unexpected query.' }
    for ($i = 0; $i -lt $mock.endpointCount; $i++) { @{ InstanceName = "fixture$i" } }
}
function Get-CimClass {
    param($Namespace, $ClassName, $OperationTimeoutSec)
    @{ CimClassMethods = @{ ReadECReg = @{ Parameters = @{
        GroupOffset = @{ CimType = $mock.argumentType }
        uStringReturn = @{ CimType = 'String' }
    } } } }
}
function Invoke-CimMethod {
    param($InputObject, $MethodName, $Arguments, $OperationTimeoutSec)
    $offset = $Arguments.GroupOffset
    if ($MethodName -cne 'ReadECReg' -or $offset -isnot [uint32] -or $InputObject.InstanceName -cne 'fixture0') {
        throw 'Unexpected method or endpoint.'
    }
    $mock.calls.Add($offset)
    if ($mock.ioError) { throw 'Fixture I/O error.' }
    $reply = switch ($offset) { 0x4A04 { $mock.mode }; 0x4B04 { $mock.duty }; default { throw 'Unexpected address.' } }
    @{ uStringReturn = $reply; ReturnValue = 0 }
}

$cases = @(
    @{ name = 'legacy'; status = 'two-read-replies-observed'; calls = 2; mode = '00, 01'; duty = '0x00,0xb8' }
    @{ name = 'continuous'; status = 'two-read-replies-observed'; calls = 2; mode = '0001000000000000'; duty = '00b8000000000000' }
    @{ name = 'op3'; status = 'identity-not-admitted'; calls = 0; model = 'ONEXPLAYER 3' }
    @{ name = 'engineering-label-not-dmi'; status = 'identity-not-admitted'; calls = 0; model = 'AIR Intel G3E' }
    @{ name = 'ambiguous'; status = 'endpoint-not-unique'; calls = 0; endpointCount = 2 }
    @{ name = 'absent'; status = 'endpoint-not-unique'; calls = 0; endpointCount = 0 }
    @{ name = 'wrong-schema'; status = 'read-method-schema-unconfirmed'; calls = 0; argumentType = 'UInt16' }
    @{ name = 'star'; status = 'read-reply-unconfirmed'; calls = 1; mode = '0101000000000000' }
    @{ name = 'bad-duty'; status = 'read-reply-unconfirmed'; calls = 2; duty = '00A' }
    @{ name = 'invoke-error'; status = 'read-method-failed'; calls = 1; ioError = $true }
    @{ name = 'bios-unavailable-does-not-block-read'; status = 'two-read-replies-observed'; calls = 2; biosError = $true }
)
foreach ($case in $cases) {
    $mock = @{ model = 'ONEXPLAYER APEX AIR'; endpointCount = 1; argumentType = 'UInt32'; ioError = $false; biosError = $false
        mode = '00,01'; duty = '00,B8'; calls = [Collections.Generic.List[uint32]]::new() }
    foreach ($key in @('model', 'endpointCount', 'argumentType', 'ioError', 'biosError', 'mode', 'duty')) {
        if ($case.ContainsKey($key)) { $mock[$key] = $case[$key] }
    }
    $receipt = & (Join-Path $PSScriptRoot '../apex-air-fan-read-probe.ps1') | ConvertFrom-Json
    if ($receipt.status -cne $case.status -or $receipt.invocation -cne 'cim-named' -or $mock.calls.Count -ne $case.calls -or $receipt.hardwareWritePerformed) {
        throw "$($case.name): unexpected receipt $($receipt | ConvertTo-Json -Depth 6 -Compress)"
    }
    if (($case.calls -ge 1 -and $mock.calls[0] -ne 0x4A04) -or ($case.calls -eq 2 -and $mock.calls[1] -ne 0x4B04)) {
        throw "$($case.name): unexpected packed address order."
    }
    if ($case.status -eq 'two-read-replies-observed' -and ($receipt.reads[0].value -ne 1 -or $receipt.reads[1].value -ne 184)) {
        throw "$($case.name): unexpected parsed values."
    }
    if ($case.biosError) {
        if ($receipt.firmware.status -cne 'unavailable' -or $receipt.firmware.error -cne 'Fixture SMBIOS unavailable.') {
            throw 'Missing independent firmware failure receipt.'
        }
    } elseif ($case.status -eq 'identity-not-admitted') {
        if ($receipt.firmware.status -cne 'not-read') { throw 'Unexpected firmware query on a mismatched board.' }
    } elseif ($receipt.firmware.status -cne 'smbios-observed' -or $receipt.firmware.biosVersion -cne 'FIXTURE' -or
        $null -eq $receipt.firmware.ecMajor -or $receipt.firmware.ecMajor -ne 0 -or $null -ne $receipt.firmware.ecMinor) {
        throw 'Firmware receipt did not preserve zero or filter the unknown EC component.'
    }
    Write-Output "PASS $($case.name)"
}

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
namespace AirFanProbeFixture {
    public class Searcher {
        public static readonly List<string> Trace = new List<string>();
        public class State { public TimeSpan Timeout { get; set; } }
        public State Options = new State();
        public int Rows;
        public Collection Get() {
            if (Options.Timeout.TotalSeconds != 3) throw new Exception("Unexpected timeout");
            return new Collection { Rows = Rows };
        }
        public void Dispose() { Trace.Add("searcher"); }
    }
    public class Collection {
        public int Rows;
        public Cursor GetEnumerator() { return new Cursor { Rows = Rows }; }
        public void Dispose() { Searcher.Trace.Add("collection"); }
    }
    public class Cursor {
        public int Rows;
        public Row Current { get; private set; }
        public bool MoveNext() {
            if (Rows-- <= 0) return false;
            Current = new Row();
            return true;
        }
        public void Dispose() { Searcher.Trace.Add("enumerator"); }
    }
    public class Row {
        public class Address { public string Path { get { return "fixture:one"; } } }
        public Address Path = new Address();
        public object InvokeMethod(string method, object[] args) {
            if (method != "ReadECReg" || args.Length != 2 || !(args[0] is uint) || args[1] != null)
                throw new Exception("Unexpected method or arguments");
            if (String.Join(",", Searcher.Trace.ToArray()) != "enumerator,collection,searcher" &&
                String.Join(",", Searcher.Trace.ToArray()) != "enumerator,collection,searcher,4A04")
                throw new Exception("Enumeration still owned at time of read");
            uint offset = (uint)args[0];
            if (offset == 0x4A04) args[1] = "00,01";
            else if (offset == 0x4B04) args[1] = "00B8000000000000";
            else throw new Exception("Unexpected offset");
            Searcher.Trace.Add(offset.ToString("X4"));
            return 0;
        }
        public void Dispose() { Searcher.Trace.Add("row"); }
    }
}
"@

# Platform calls remain mocked on the alternate invocation path.
function Add-Type {
    param($AssemblyName)
    if ($AssemblyName -cne 'System.Management') { throw 'Unexpected assembly.' }
    if ($mock.loadError) { throw 'Fixture System.Management unavailable.' }
}
function New-Object {
    param($TypeName, $ArgumentList)
    if ($TypeName -cne 'System.Management.ManagementObjectSearcher' -or
        ($ArgumentList -join '|') -cne 'root\WMI|SELECT * FROM SuRwECRegInterface') { throw 'Unexpected searcher.' }
    $searcher = [AirFanProbeFixture.Searcher]::new()
    $searcher.Rows = $mock.endpointCount
    $searcher
}
function Get-CimClass { throw 'HostStyle must not need CIM metadata.' }

$mock.loadError = $true
$mock.calls.Clear()
$receipt = & (Join-Path $PSScriptRoot '../apex-air-fan-read-probe.ps1') -HostStyle | ConvertFrom-Json
if ($receipt.invocation -cne 'system-management-positional' -or $receipt.status -cne 'endpoint-query-failed' -or
    $receipt.error -cne 'Fixture System.Management unavailable.' -or $receipt.reads.Count -ne 0 -or
    $mock.calls.Count -ne 0 -or $receipt.hardwareWritePerformed) {
    throw 'HostStyle unexpectedly fell back or attempted a read.'
}
Write-Output 'PASS host-style-load-failure-no-fallback'

$mock.loadError = $false
$mock.endpointCount = 1
$receipt = & (Join-Path $PSScriptRoot '../apex-air-fan-read-probe.ps1') -HostStyle | ConvertFrom-Json
if ($receipt.status -cne 'two-read-replies-observed' -or $receipt.reads[0].value -ne 1 -or
    $receipt.reads[1].value -ne 184 -or $receipt.cleanupErrors.Count -ne 0 -or $receipt.hardwareWritePerformed -or
    ([AirFanProbeFixture.Searcher]::Trace -join ',') -cne 'enumerator,collection,searcher,4A04,4B04,row') {
    throw "Unexpected positional receipt: $($receipt | ConvertTo-Json -Depth 6 -Compress)"
}
Write-Output 'PASS host-style-positional-read-and-cleanup'

[AirFanProbeFixture.Searcher]::Trace.Clear()
$mock.endpointCount = 3
$receipt = & (Join-Path $PSScriptRoot '../apex-air-fan-read-probe.ps1') -HostStyle | ConvertFrom-Json
if ($receipt.status -cne 'endpoint-not-unique' -or $receipt.endpoint.count -ne 2 -or $receipt.reads.Count -ne 0 -or
    ([AirFanProbeFixture.Searcher]::Trace -join ',') -cne 'row,row,enumerator,collection,searcher') {
    throw "Unexpected ambiguous positional receipt: $($receipt | ConvertTo-Json -Depth 6 -Compress)"
}
Write-Output 'PASS host-style-ambiguous-no-read-and-cleanup'
