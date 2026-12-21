#requires -Version 5.1
# Run on the same computer, as the user who authorized the session.
[CmdletBinding(DefaultParameterSetName='Prompt')]
param(
    [Parameter(ParameterSetName='Prompt')][Security.SecureString]$PairingCode,
    [Parameter(ParameterSetName='Clipboard',Mandatory)][switch]$FromClipboard,
    [ValidateSet('status','log','message','wake','cancelwake','sleepcheck')][string]$Action='status',
    [ValidateRange(30,3600)][int]$Seconds=120,
    [string]$Name,
    [long]$Offset=-1,
    [string]$FileId,
    [uint32]$ServerPid,
    [string]$Text
)
$ErrorActionPreference='Stop'
if ($FromClipboard) {
    $value=(Get-Clipboard -Raw).Trim()
} else {
    if (!$PairingCode) { $PairingCode=Read-Host 'YMCC pairing code' -AsSecureString }
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($PairingCode)
    try {$value=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}
    finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
}
if ($value -cnotmatch '\A(P|[1-9][0-9]{0,9}):([0-9a-f]{32})\z') {throw 'Invalid YMCC pairing code'}
$target=$Matches[1]
$secret=$Matches[2]
$value=$Matches=$null
if ($target -ceq 'P') {
    $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
    if ($ServerPid) {
        $peerProcess=Get-Process -Id $ServerPid
        if ($peerProcess.SessionId -ne $session) {throw 'Unexpected YMCC session'}
    } else {
        $peers=@(Get-Process -Name 'YeManCC' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session })
        if ($peers.Count -ne 1) {throw 'Start YMCC or choose its process using -ServerPid.'}
        $peerProcess=$peers[0]
        $ServerPid=$peerProcess.Id
    }
    $created=$peerProcess.StartTime.ToFileTimeUtc()
    $context=[Text.Encoding]::ASCII.GetBytes("YeManCC.Debug.v1:"+$ServerPid+":"+$created)
    $keyBytes=[Text.Encoding]::ASCII.GetBytes($secret)
    $mac=[Security.Cryptography.HMACSHA256]::new($keyBytes)
    try {
        $token=[BitConverter]::ToString($mac.ComputeHash($context)).Replace('-','').ToLowerInvariant()
    } finally {
        $mac.Dispose()
        [Array]::Clear($keyBytes,0,$keyBytes.Length)
    }
} else {
    if ($ServerPid -and $ServerPid -ne [uint32]$target) { throw 'Unexpected YMCC process' }
    $ServerPid=[uint32]$target
    $token=$secret
}
$request=@{op=$Action.ToLowerInvariant();key=$token}
$secret=$token=$null
if ($Action -eq 'wake') { $request.seconds=$Seconds }
if ($Action -eq 'log') {
    $request.name=$Name
    if ($Offset -ge 0 -or $FileId) {
        if ($Offset -lt 0 -or !$FileId) { throw 'Both Offset and FileId are required to continue.' }
        $request.offset=$Offset
        $request.fileId=$FileId
    }
}
if ($Action -eq 'message' -and $PSBoundParameters.ContainsKey('Text')) {$request.text=$Text}
if (!('YmccDebug.Peer' -as [type])) {
    Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace YmccDebug {
    public static class Peer {
        [DllImport("kernel32.dll", SetLastError=true)]
        public static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint id);
    }
}
"@
}
$pipe=[IO.Pipes.NamedPipeClientStream]::new('.', "YeManCC.Debug.v1.$serverPid",
    [IO.Pipes.PipeDirection]::InOut,[IO.Pipes.PipeOptions]::Asynchronous,
    [Security.Principal.TokenImpersonationLevel]::Identification)
try {
    $pipe.Connect(1800)
    [uint32]$peer=0
    if (![YmccDebug.Peer]::GetNamedPipeServerProcessId($pipe.SafePipeHandle,[ref]$peer) -or $peer -ne $serverPid) {
        throw 'Unexpected YMCC pipe owner'
    }
    $pipe.ReadMode=[IO.Pipes.PipeTransmissionMode]::Message
    $data=[Text.Encoding]::UTF8.GetBytes(($request|ConvertTo-Json -Compress))
    if ($data.Length -gt 4096) {throw 'Request too large'}
    if (!$pipe.WriteAsync($data,0,$data.Length).Wait(3000)) { throw 'Write timeout' }
    $buffer=[byte[]]::new(65536)
    $read=$pipe.ReadAsync($buffer,0,$buffer.Length)
    if (!$read.Wait(5000) -or !$read.Result -or !$pipe.IsMessageComplete) { throw 'No complete response' }
    $pipe.WriteByte(1)
    $result=[Text.Encoding]::UTF8.GetString($buffer,0,$read.Result)|ConvertFrom-Json
    if ($result.ok -ne $true) {throw ('YMCC rejected this request: '+$result.error)}
    $result
} finally {
    $pipe.Dispose()
    $request.Clear()
    if ($data) { [Array]::Clear($data,0,$data.Length) }
}
