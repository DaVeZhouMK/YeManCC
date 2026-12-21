#requires -Version 5.1
# Pass the absolute path of a compiled manual_debug_session_selftest.cpp fixture.
# No running YMCC, clipboard, installed profile or device is used.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Fixture)
$ErrorActionPreference='Stop'
$Fixture=(Resolve-Path -LiteralPath $Fixture).Path
$lab=Split-Path -Parent $Fixture
$tool=Join-Path $PSScriptRoot 'Invoke-YmccDebug.ps1'
function Start-DebugFixture([string]$Path,[string]$Mode){
    $start=[Diagnostics.ProcessStartInfo]::new($Fixture)
    $start.Arguments='"'+$Path+'" --'+$Mode
    $start.CreateNoWindow=$true
    $start.UseShellExecute=$false
    $start.RedirectStandardInput=$start.RedirectStandardOutput=$true
    $start.WorkingDirectory=$lab
    return [Diagnostics.Process]::Start($start)
}
function Stop-DebugFixture([Diagnostics.Process]$FixtureProcess){
    $FixtureProcess.StandardInput.Close()
    if(!$FixtureProcess.WaitForExit(5000)){$FixtureProcess.Kill()}
    $FixtureProcess.Dispose()
}
$server=Start-DebugFixture (Join-Path $lab ('client-'+[guid]::NewGuid().ToString('N'))) 'client'
try{
    $token=$server.StandardOutput.ReadLine()
    if($token -notmatch '^\d+:[a-f0-9]{32}$'){throw 'no test credential'}
    $credential=ConvertTo-SecureString $token -AsPlainText -Force
    $token=$null
    $status=& $tool -PairingCode $credential
    if($status.pid -ne $server.Id -or $status.version -ne 'test-1' -or $status.update.percent -ne 17){throw 'wrong server status'}
    $log=& $tool -PairingCode $credential -Action log -Name model-adaptation
    if([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($log.dataBase64)) -ne 'short'){throw 'log mismatch'}
    $delta=& $tool -PairingCode $credential -Action log -Name model-adaptation -Offset $log.next -FileId $log.fileId
    if($delta.dataBase64 -ne ''){throw 'delta mismatch'}
    $msg=& $tool -PairingCode $credential -Action message
    if ($msg.reply -ne ([string][char]0x6536+[char]0x5230)){throw 'reply mismatch'}
    $sent=& $tool -PairingCode $credential -Action message -Text (-join [char[]](0x4E3B,0x63A7,0x6D4B,0x8BD5))
    if ($sent.text -ne (-join [char[]](0x4E3B,0x63A7,0x6D4B,0x8BD5)) -or $sent.reply){throw 'message mismatch'}
    if ($status.wake.enabled -or $status.wake.ready) {throw 'Unexpected wake authorization'}
    try{ $null=& $tool -PairingCode $credential -Action wake; throw 'accepted without consent' }
    catch {if($_.Exception.Message -notmatch 'wake-disabled'){throw}}
    $server.StandardInput.WriteLine('mock-wake')
    if ($server.StandardOutput.ReadLine() -ne 'mock-ready'){throw 'missing mock authorization'}
    $scheduled=& $tool -PairingCode $credential -Action wake -Seconds 75
    if (!$scheduled.wake.ready -or $scheduled.wake.seconds -ne 75){throw 'bad mock alarm'}
    $allowed=& $tool -PairingCode $credential -Action sleepcheck
    if (!$allowed.wake.ready){throw 'preflight blocked'}
    $cancelled=& $tool -PairingCode $credential -Action cancelwake
    if ($cancelled.wake.armed -or $cancelled.wake.ready){throw 'alarm not cancelled'}
    try{ $null=& $tool -PairingCode $credential -Action sleepcheck; throw 'allowed without timer' }
    catch {if($_.Exception.Message -notmatch 'wake-not-ready'){throw}}
    'PASS mock wake permission, schedule, sleep preflight, cancellation and rejection'
    $server.StandardInput.WriteLine('complete')
    if(!$server.WaitForExit(7000) -or $server.ExitCode){throw 'server exit failed'}
    $server.StandardOutput.ReadToEnd()
    'PASS actual PowerShell client status + tail + cursor + UTF8 reply + send'
}finally{
    Stop-DebugFixture $server
}
$testPath=Join-Path $lab ('restart-'+[guid]::NewGuid().ToString('N'))
foreach ($mode in @('grant','resume')) {
    $server=Start-DebugFixture $testPath $mode
    try {
        $line=$server.StandardOutput.ReadLine()
        if($mode -eq 'grant'){
            if($line -cnotmatch '^P:[a-f0-9]{32}$'){throw 'missing credential'}
            $credential=ConvertTo-SecureString $line -AsPlainText -Force
            $line=$null
            $previous=$server.Id
        } elseif($line -ne 'resumed' -or $server.Id -eq $previous) {throw 'no fresh process'}
        $status=& $tool -PairingCode $credential -ServerPid $server.Id
        if ($status.wake.enabled -or $status.wake.armed -or !$status.permanent -or $status.scopes.logs -or !$status.scopes.messages -or $status.pid -ne $server.Id){throw 'wrong grant'}
        $sent=& $tool -PairingCode $credential -ServerPid $server.Id -Action message -Text (-join [char[]](0x6062,0x590D,0x6D4B,0x8BD5))
        if ($sent.text -ne (-join [char[]](0x6062,0x590D,0x6D4B,0x8BD5))){throw 'message mismatch'}
        $wrong=ConvertTo-SecureString ('P:'+('0'*32)) -AsPlainText -Force
        try{ $null=& $tool -PairingCode $wrong -ServerPid $server.Id;throw 'wrong credential accepted' }
        catch {if($_.Exception.Message -notmatch 'denied'){throw}}
        if($mode -eq 'grant'){$server.StandardInput.WriteLine('exit')}else{$server.StandardInput.WriteLine('revoke')}
        if(!$server.WaitForExit(7000) -or $server.ExitCode){throw 'server exit failed'}
        "PASS $mode process, pairing, status, exact scope, UTF8 message, rejected wrong credential"
    }finally{
        Stop-DebugFixture $server
    }
}
& $Fixture $testPath --revoked
exit $LASTEXITCODE
