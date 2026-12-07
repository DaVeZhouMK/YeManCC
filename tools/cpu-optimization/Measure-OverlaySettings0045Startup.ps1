#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][int]$GamePid,[Parameter(Mandatory)][long]$GameBirth,[switch]$CheckOnly,[switch]$TrayStartup)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$evidence=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..\..\Testing\YMCC\Evidence\YmccPeakIndex-20261201')).ProviderPath
$recorder=Join-Path $evidence 'Record-YmccStartup.ps1'
$worker=Join-Path $PSScriptRoot 'Measure-OverlaySettings0045Steady.ps1'
$image='C:\SOFT\YeMan\YeManCC\YeManCC.exe'
$session=(Get-Process -Id $PID).SessionId
if(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    throw 'The startup coordinator must run from the normal-user session'
}
if((Get-FileHash -LiteralPath $recorder).Hash -cne '3C96FFA426181C0A928D862F217A6511A738E5291438E84305BA0F5BB7E12625'){
    throw 'Startup recorder drifted'
}
$null=& $recorder -Mode Capture -ScheduleOnly -CheckOnly
$check=& $worker -GamePid $GamePid -GameBirth $GameBirth -CheckOnly
foreach($key in [Environment]::GetEnvironmentVariables().Keys){
    if($key -like 'WEBVIEW2_*' -or $key -in 'YEMAN_POWER_CONTROL_DIR','YEMAN_WEBVIEW_DATA_DIR','YEMAN_TRACE','YEMAN_ASYNC','YEMAN_POOL'){
        if([Environment]::GetEnvironmentVariable($key)){throw "Unexpected launch override: $key"}
    }
}
if($CheckOnly){$check;return}

function Read-Json([string]$path){Get-Content -LiteralPath (Assert-OverlayOrdinaryPath $path).FullName -Raw | ConvertFrom-Json}
function Assert-CompilerIdle {
    if(Get-Process -Name cl,link -ErrorAction SilentlyContinue){throw 'Compiler active at a startup measurement boundary'}
}
function Start-TrayArm($request,$readyReceipt,[string]$traceDir) {
    $frequency=[Diagnostics.Stopwatch]::Frequency
    $now=[Diagnostics.Stopwatch]::GetTimestamp()
    if($readyReceipt.frequency -ne $frequency -or $readyReceipt.factoryTimeline -ne $false -or
        $readyReceipt.browserStartup -or $now -lt $readyReceipt.readyQpc -or $now -gt $readyReceipt.launchDeadlineQpc){
        throw 'Tray launch requires a live ordinary recorder handoff'
    }
    if(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue){throw 'YMCC slot is occupied before tray launch'}
    $attempt=Join-Path $traceDir 'LAUNCH-ATTEMPT.json'
    @{runId=$request.runId;qpc=$now;launchMode='tray'} | ConvertTo-Json |
        Out-File -LiteralPath $attempt -NoClobber -Encoding utf8
    Assert-Scene
    $from=[Diagnostics.Stopwatch]::GetTimestamp()
    if($from -gt $readyReceipt.launchDeadlineQpc){throw 'Tray launch handoff expired'}
    $target=Start-Process -FilePath $image -WorkingDirectory (Split-Path -Parent $image) -ArgumentList '--minimized' -PassThru
    try {
        $to=[Diagnostics.Stopwatch]::GetTimestamp()
        @{runId=$request.runId;frequency=$frequency;pid=$target.Id;birth=[string]$target.StartTime.ToFileTimeUtc();
            imageSha=$request.image;rootStartMin=$from;rootStartMax=$to;hi=$from+5*$frequency;launchMode='tray'} |
            ConvertTo-Json | Out-File -LiteralPath (Join-Path $traceDir 'LAUNCH.tmp') -NoClobber -Encoding utf8
        [IO.File]::Move((Join-Path $traceDir 'LAUNCH.tmp'),(Join-Path $traceDir 'LAUNCH.json'))
    } finally { $target.Dispose() }
}
function Assert-Scene {
    $game.Refresh()
    if($game.HasExited -or $game.StartTime.ToFileTimeUtc() -ne $GameBirth -or $game.Path -ine 'D:\Game\CK3\binaries\ck3.exe' -or
        $game.SessionId -ne $session -or !$game.Responding -or [OverlaySteadyForeground]::Owner() -ne $GamePid){
        throw 'CK3 no longer qualifies as the responsive foreground target'
    }
}

$game=Get-Process -Id $GamePid
$null=$game.Handle
Assert-CompilerIdle
Assert-Scene
$campaignId='OverlayStartup-'+[guid]::NewGuid().ToString('N').Substring(0,12)
$root=(New-Item -ItemType Directory -Path (Join-Path $evidence $campaignId)).FullName
$log="$root.worker.log"
$command="try { & '$($worker.Replace("'","''"))' -GamePid $GamePid -GameBirth $GameBirth -StartupId '$campaignId' *> '$log'; exit 0 } catch { `$_ | Out-String | Add-Content -LiteralPath '$log'; exit 1 }"
$encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$proc=Start-Process -FilePath (Join-Path $PSHOME 'pwsh.exe') -Verb RunAs -WindowStyle Hidden -PassThru `
    -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded)
Write-Host "$campaignId worker PID $($proc.Id)"
$sequence='AAABBA'
try {
    for($ordinal=1;$ordinal -le 6;$ordinal++){
        $dir=Join-Path $root ('{0:D2}-{1}' -f $ordinal,$sequence[$ordinal-1])
        $requestPath=Join-Path $dir 'REQUEST.json'
        while(!$proc.HasExited -and !(Test-Path -LiteralPath $requestPath)){Start-Sleep -Milliseconds 300}
        if($proc.HasExited){throw "Startup worker exited before arm $ordinal"}
        $request=Read-Json $requestPath
        $expected=Read-Json (Join-Path $dir 'EXPECTED.json')
        if($request.runId -cnotmatch '^StartupTrace-[0-9a-f]{12}$' -or $request.ordinal -ne $ordinal -or
            $expected.ordinal -ne $ordinal -or $expected.arm -cne [string]$sequence[$ordinal-1] -or
            $expected.gamePid -ne $GamePid -or $expected.gameBirth -cne [string]$GameBirth -or
            $request.image -cne $expected.exeSha256 -or $request.identity -cne $expected.identitySha256){throw 'Startup request does not match the current arm'}
        $traceDir=Join-Path $evidence $request.runId
        $ready=Join-Path $traceDir 'READY.json'
        while(!$proc.HasExited -and !(Test-Path -LiteralPath $ready)){Start-Sleep -Milliseconds 100}
        if($proc.HasExited){throw "Startup recorder exited before readiness: $($request.runId)"}
        $readyReceipt=Read-Json $ready
        $seal=Get-Slot (Split-Path -Parent $image)
        if($readyReceipt.imageSha -cne $request.image -or $readyReceipt.runId -cne $request.runId -or
            $readyReceipt.windowSeconds -ne 5 -or $seal.Image -cne $request.image -or $seal.Identity -cne $request.identity){throw 'Recorder and installed arm disagree'}
        Assert-CompilerIdle
        $before=[Diagnostics.Stopwatch]::GetTimestamp()
        Assert-Scene
        if($TrayStartup){Start-TrayArm $request $readyReceipt $traceDir}else{& $recorder -Mode Launch -RunId $request.runId}
        $launch=Read-Json (Join-Path $traceDir 'LAUNCH.json')
        $launchMode=if($TrayStartup){'tray'}else{'ordinary'}
        $samples=0
        $mismatches=0
        $firstMismatch=$null
        while([Diagnostics.Stopwatch]::GetTimestamp() -lt $launch.hi){
            $owner=[OverlaySteadyForeground]::Owner()
            if($owner -ne $GamePid){
                if(!$firstMismatch){$firstMismatch=@{owner=$owner;qpc=[Diagnostics.Stopwatch]::GetTimestamp()}}
                $mismatches++
            }
            $samples++
            Start-Sleep -Milliseconds 100
        }
        $endOwner=[OverlaySteadyForeground]::Owner()
        try {
            Assert-Scene
            Assert-CompilerIdle
            if($mismatches -or $samples -lt 35 -or $launch.rootStartMin -lt $before -or $launch.rootStartMin-$before -gt 2*$launch.frequency){
                throw "Foreground gate rejected arm $ordinal ($samples checks, $mismatches mismatches)"
            }
        } catch {
            $game.Refresh()
            $iconic=if(!$game.HasExited -and [OverlaySteadyForeground]::BelongsTo($game.MainWindowHandle,$GamePid)){
                [OverlaySteadyForeground]::IsIconic($game.MainWindowHandle)
            }
            @{runId=$request.runId;gamePid=$GamePid;gameBirth=[string]$GameBirth;checks=$samples;
                launchMode=$launchMode;mismatches=$mismatches;firstMismatch=$firstMismatch;endOwner=$endOwner;
                gameMinimized=$iconic;reason=$_.Exception.Message} |
                ConvertTo-Json | Out-File -LiteralPath (Join-Path $dir 'SCENE-REJECTED.json') -NoClobber -Encoding utf8
            throw
        }
        @{runId=$request.runId;gamePid=$GamePid;gameBirth=[string]$GameBirth;gameImage=$game.Path;session=$session;
            beforeQpc=$before;checks=$samples;mismatches=$mismatches;launchMode=$launchMode;
            launchSha256=(Get-FileHash -LiteralPath (Join-Path $traceDir 'LAUNCH.json')).Hash} |
            ConvertTo-Json | Out-File -LiteralPath (Join-Path $dir 'SCENE.json') -NoClobber -Encoding utf8
        Write-Host "Arm $ordinal $($expected.arm): $($request.runId), $samples foreground checks"
    }
} finally {
    $proc.WaitForExit()
    if(Test-Path -LiteralPath $log){
        [IO.File]::Move((Assert-OverlayOrdinaryPath $log).FullName,(Join-Path $root 'WORKER.log'))
    }
    $game.Dispose()
}
if($proc.ExitCode -ne 0){throw "Startup campaign failed. See $root"}
# Finalize successful campaigns in the same invocation; the finalizer verifies
# identity and coverage before removing this campaign's raw traces.
& (Join-Path $PSScriptRoot 'Complete-OverlaySettings0045Startup.ps1') -CampaignPath $root
