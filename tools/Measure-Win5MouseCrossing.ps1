[CmdletBinding(DefaultParameterSetName='Capture')]
param(
    [Parameter(Mandatory, ParameterSetName='Capture')][ValidateSet('ymcc','joyxoff')][string]$Backend,
    [Parameter(ParameterSetName='Capture')][ValidateRange(30,180)][int]$Duration=90,
    [Parameter(ParameterSetName='Capture')][ValidateRange(5,15)][int]$Seconds=8,
    [Parameter(ParameterSetName='Capture')][string]$OutputRoot=$env:TEMP,
    [Parameter(ParameterSetName='Capture')][Diagnostics.Process]$ExitProcess,
    [Parameter(ParameterSetName='Capture')][switch]$GameCheck,
    [Parameter(ParameterSetName='Capture')][switch]$HandoffCheck,
    [Parameter(Mandatory, ParameterSetName='Verify')][switch]$VerifyOnly
)
$ErrorActionPreference='Stop'

function Read-Rows([string]$Path) {
    Get-Content -LiteralPath $Path | ForEach-Object { $_ | ConvertFrom-Json }
}

$offline=Split-Path $PSScriptRoot
$receipt=Get-Content -LiteralPath (Join-Path (Split-Path $offline) 'PACKAGE-READBACK.json') -Raw | ConvertFrom-Json
$probeReceipt=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'clock-probe.json') -Raw | ConvertFrom-Json
$xinput=Join-Path $offline 'YMCCMouseXInputProbe.exe'
$raw=Join-Path $PSScriptRoot 'YMCCRawInputClockProbe.exe'
if((Get-FileHash -LiteralPath $xinput).Hash -ne $receipt.offlineProbes.xinputSha256 -or
   (Get-FileHash -LiteralPath $raw).Hash -ne $probeReceipt.sha256 -or
   $probeReceipt.sha256 -ne $receipt.offlineProbes.clockProbeSha256){throw 'Probe hash mismatch.'}
if($VerifyOnly){
    $standardRaw=Join-Path $offline 'YMCCRawInputProbe.exe'
    if((Get-FileHash -LiteralPath $standardRaw).Hash -ne $receipt.offlineProbes.rawInputSha256){throw 'Probe hash mismatch.'}
    [ordered]@{status='CROSSING_PROBES_VERIFIED';commit=$receipt.commit;nativeBuildId=$receipt.nativeBuildId;probesLaunched=$false} | ConvertTo-Json
    return
}
if(@($ExitProcess,$GameCheck,$HandoffCheck).Where({$_}).Count -gt 1){throw 'Exit, game and handoff captures are separate scenarios.'}
if($HandoffCheck -and $Backend -cne 'ymcc'){throw 'Handoff starts with the YMCC backend.'}
$finalPhase=if($ExitProcess){'after-exit'}elseif($HandoffCheck){'after-handoff'}else{'after-off'}
$phaseNames=@('before-off','desktop-auto')
if($GameCheck){$phaseNames+=@('game-foreground','desktop-return')}
$phaseNames+=$finalPhase
if($Duration -lt $phaseNames.Count*($Seconds+2)+9){throw 'Choose a longer duration for all capture phases.'}
if($ExitProcess -and ($Backend -cne 'ymcc' -or $Duration -lt 60 -or $ExitProcess.HasExited)){
    throw 'Exit capture requires a live YMCC process and a duration of at least 60 seconds.'
}

if(-not ('YmccCrossingClock' -as [type])){
    Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public static class YmccCrossingClock {
    [DllImport("kernel32.dll", ExactSpelling=true)]
    public static extern ulong GetTickCount64();
}
"@
}
$root=Get-Item -LiteralPath $OutputRoot
if(!$root.PSIsContainer){throw 'OutputRoot must be an existing directory.'}
$out=Join-Path $root.FullName ('ymcc-cross-'+$Backend+'-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $out
$xfile=Join-Path $out 'xinput.jsonl'
$rfile=Join-Path $out 'raw-input.jsonl'
$markerPath=Join-Path $out 'phases.json'
$phases=[System.Collections.Generic.List[object]]::new()
$run=[ordered]@{backend=$Backend;expectedNativeBuild=$receipt.nativeBuildId;clock='GetTickCount64';
    scope='Operator phase labels, not proof of isolation. Compare gestures and Windows behavior separately.';phases=$phases}
if($ExitProcess){$run.scenario='exit'}
if($GameCheck){$run.scenario='game'}
if($HandoffCheck){$run.scenario='handoff'}

Write-Host "Capture directory: $out"
$null=Read-Host "Set $Backend to Off, close the panel and press Enter to start both readers"
$x=$null;$r=$null
try {
    $run.launchTick=[YmccCrossingClock]::GetTickCount64()
    $x=Start-Process -FilePath $xinput -ArgumentList @(('"'+$xfile+'"'),"$Duration") -WindowStyle Hidden -PassThru
    $r=Start-Process -FilePath $raw -ArgumentList @(('"'+$rfile+'"'),"$Duration") -WindowStyle Hidden -PassThru
    $run.readerPids=@{xinput=$x.Id;rawInput=$r.Id}
    foreach($phase in $phaseNames){
        if($x.HasExited -or $r.HasExited){break}
        if($phase -eq 'after-exit'){
            $alive=[YmccCrossingClock]::GetTickCount64()
            if($ExitProcess.HasExited){throw 'YMCC exited before the exit-test prompt.'}
            Write-Host 'Leave YMCC mouse on Auto. Exit YMCC normally now. Do not press Enter or relaunch YMCC.'
            $budget=[long]($run.launchTick+$Duration*1000)-[long][YmccCrossingClock]::GetTickCount64()-($Seconds+3)*1000
            if($budget -le 0 -or !$ExitProcess.WaitForExit([int]$budget)){
                throw 'YMCC did not exit within the remaining reader coverage.'
            }
            $terminal=[YmccCrossingClock]::GetTickCount64()
            if($ExitProcess.ExitCode -ne 0){throw 'YMCC did not exit normally.'}
            $run.nativeExit=@{pid=$ExitProcess.Id;lastObservedAliveTick=$alive;observedExitedTick=$terminal;exitCode=$ExitProcess.ExitCode}
        } elseif($phase -eq 'game-foreground'){
            $null=Read-Host 'Leave Auto on. Press Enter, then immediately focus the game that YMCC recognizes'
        } elseif($phase -eq 'desktop-return'){
            $null=Read-Host 'Leave Auto on and the game running. Press Enter, then immediately return to Explorer'
        } elseif($phase -eq 'after-handoff'){
            $null=Read-Host 'Switch the backend to JoyXoff, leave Auto selected, close the YMCC panel, then press Enter'
        } elseif($phase -ne 'before-off'){
            $mode=if($phase -eq 'desktop-auto'){'Auto'}else{'Off'}
            $null=Read-Host "Switch to $mode, close the YMCC panel, then press Enter"
        }
        $ack=[YmccCrossingClock]::GetTickCount64()
        if($x.HasExited -or $r.HasExited -or $ack+($Seconds+2)*1000 -ge $run.launchTick+$Duration*1000){break}
        $settle=if($phase -eq 'after-exit'){0}else{2}
        $focus=if($phase -eq 'game-foreground'){'the game'}elseif($GameCheck -or $HandoffCheck){'Explorer'}else{'the desktop or Start11'}
        Write-Host "[$phase] Focus $focus now. Push the stick and tap A/X repeatedly for $($Seconds+$settle) seconds, then release."
        if($settle){Start-Sleep -Seconds $settle}
        $start=[YmccCrossingClock]::GetTickCount64()
        Start-Sleep -Seconds $Seconds
        $end=[YmccCrossingClock]::GetTickCount64()
        $phases.Add([ordered]@{name=$phase;modeAcknowledgedTick=$ack;startTick=$start;endTick=$end})
        $run | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $markerPath -Encoding utf8
    }
    $run.operatorObservation=if($GameCheck){
        Read-Host 'Write what happened in desktop-auto, game-foreground and desktop-return, or type unknown'
    }elseif($HandoffCheck){Read-Host 'Did the pointer work before and after switching to JoyXoff? Note delays, touch or a mode toggle, or type unknown'
    }else{Read-Host 'During Auto, did the stick move the pointer, and did Windows or Start11 also navigate? Note when, or type unknown'}
    Write-Host 'Waiting for both bounded readers to write their final records.'
    if(!$x.WaitForExit(($Duration+5)*1000) -or !$r.WaitForExit(5000)){throw 'A reader did not finish in time.'}
    $run.readerExitCodes=@{xinput=$x.ExitCode;rawInput=$r.ExitCode}
    $xr=@(Read-Rows $xfile)
    $rr=@(Read-Rows $rfile)
    $registration=@($rr | Where-Object event -CEQ 'registered')
    $covered=$x.ExitCode -eq 0 -and $r.ExitCode -eq 0 -and $xr.Count -ge 6 -and $rr.Count -ge 3 -and
        $xr[0].event -ceq 'start' -and $xr[0].pid -eq $x.Id -and $xr[0].tick -ge $run.launchTick -and
        $xr[-1].event -ceq 'end' -and $xr[-1].elapsedMs -ge $Duration*1000 -and
        $rr[0].event -ceq 'start' -and $registration.Count -eq 1 -and $registration[0].pid -eq $r.Id -and
        $registration[0].tick -ge $run.launchTick -and $rr[-1].event -ceq 'end' -and
        $rr[-1].complete -eq $true -and $rr[-1].ms -ge $Duration*1000 -and $phases.Count -eq $phaseNames.Count
    if($covered){
        $coverageStart=[Math]::Max([uint64]$xr[0].tick,[uint64]($registration[0].tick+$registration[0].ms))
        $coverageEnd=[Math]::Min([uint64]($xr[0].tick+$Duration*1000),[uint64]($registration[0].tick+$Duration*1000))
        $covered=$phases[0].startTick -ge $coverageStart -and $phases[$phases.Count-1].endTick -le $coverageEnd
        $run.coverage=@{startTick=$coverageStart;endTick=$coverageEnd;xinputTick=$xr[0].tick;rawInputTick=$registration[0].tick}
    }
    $run.status=if($covered){'CROSSING_CAPTURED'}else{'INCOMPLETE'}
} catch {
    $run.status='INCOMPLETE'
    $run.error=$_.Exception.Message
    throw
} finally {
    if($null -ne $x){$x.Dispose()}
    if($null -ne $r){$r.Dispose()}
    $run | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $markerPath -Encoding utf8
}
Write-Host ($run.status+'; capture: '+$out)
