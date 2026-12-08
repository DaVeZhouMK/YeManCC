#requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)][int]$GamePid,
    [Parameter(Mandatory)][long]$GameBirth,
    [switch]$CheckOnly,
    [switch]$PeakSweep,
    [string]$PeakReplayExe,
    [switch]$BuildBeforeElevation,
    [string]$PreparedRulesPair,
    [string]$AutoFocusPlan,
    [string[]]$AutoNativeLog,
    [ValidatePattern('^OverlayStartup-[0-9a-f]{12}$')][string]$StartupId,
    [ValidateSet('OverlaySettings','GameLinkTracker','GameLinkFreshProjection','GameLinkReplyMove','GameLinkPacket','GameRulesDedup','MouseSampleCommit','MouseSampleCommit0046','SharedForeground0046','GameLinkDedup0046','AutoLibraryIndex0046','WriterStandbyGate0046')][string]$Candidate='OverlaySettings'
)
$ErrorActionPreference='Stop'
if($StartupId -and $Candidate -ne 'OverlaySettings'){throw 'Tracker is admitted only for steady measurements'}
$freshProjection=$Candidate -eq 'GameLinkFreshProjection'
$replyMove=$Candidate -eq 'GameLinkReplyMove'
$packet=$Candidate -eq 'GameLinkPacket'
$rulesDedup=$Candidate -eq 'GameRulesDedup'
$mouse0046=$Candidate -ceq 'MouseSampleCommit0046'
$mouseSample=$mouse0046 -or $Candidate -eq 'MouseSampleCommit'
$autoLibraryIndex=$Candidate -ceq 'AutoLibraryIndex0046'
$autoForeground=$autoLibraryIndex -or $Candidate -ceq 'SharedForeground0046'
$gameLinkDedup=$Candidate -ceq 'GameLinkDedup0046'
$writerStandbyGate=$Candidate -ceq 'WriterStandbyGate0046'
$fixedBounds=$gameLinkDedup -or $writerStandbyGate
$validatedSlots=$autoForeground -or $fixedBounds
$privateCaptures=$mouseSample -or $validatedSlots
$installedRelease=if($mouse0046 -or $validatedSlots){'0.0.46'}else{'0.0.45'}
$profileArgs0046=if($gameLinkDedup){@{Current0046=$true}}else{@{}}
$slotProfileArgs=if($writerStandbyGate){@{WriterStandbyGate0046=$true}}elseif($autoLibraryIndex){@{AutoLibraryIndex0046=$true}}else{$profileArgs0046}
$inlineReplay=$replyMove -or $packet -or $rulesDedup -or $mouseSample -or $validatedSlots
if(($freshProjection -or $inlineReplay) -and !$PeakSweep){throw 'This candidate requires scheduling measurements'}
if($PeakSweep -and ($StartupId -or $Candidate -eq 'OverlaySettings')){throw 'PeakSweep is admitted only for Tracker steady measurements'}
$captureProfile=if($PeakSweep){'Scheduling'}else{'Samples'}
$launchMode=if($StartupId){'startup-recorder'}elseif($Candidate -ne 'OverlaySettings'){'minimized'}else{'default'}
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
if($writerStandbyGate){. (Join-Path $PSScriptRoot 'WriterStandbySettings.ps1')}
if($mouseSample -or $fixedBounds){. (Join-Path $PSScriptRoot 'PeakSweepForeground.ps1')}
if($mouseSample){. (Join-Path $PSScriptRoot 'MouseSampleExposure.ps1')}
if($validatedSlots){. (Join-Path $PSScriptRoot 'AutoSlotHostRoles.ps1')}
$installed='C:\SOFT\YeMan\YeManCC'
$image=Join-Path $installed 'YeManCC.exe'
$evidence=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..\..\Testing\YMCC\Evidence\YmccPeakIndex-20261201')).ProviderPath
$slotRunner=Join-Path $PSScriptRoot 'Invoke-OverlaySettings0045Slot.ps1'
$builder=Join-Path $PSScriptRoot 'Build-OverlaySettings0045Pair.ps1'
$capture=Join-Path $PSScriptRoot 'Capture-YmccCpuStacks.ps1'
$mouseReaderScript=Join-Path $PSScriptRoot 'Read-StockMouseSampleCounters.ps1'
$wpr=Join-Path $env:SystemRoot 'System32\wpr.exe'
$session=(Get-Process -Id $PID).SessionId
$admin=([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if(!$autoForeground -and ($AutoFocusPlan -or $AutoNativeLog)){throw 'Auto focus inputs require an Auto foreground candidate.'}
if($autoForeground){
    if(!$AutoFocusPlan -or $AutoNativeLog.Count -lt 1 -or $AutoNativeLog.Count -gt 4){throw 'Provide the controlled focus plan and one to four chronological native log paths.'}
    $planPath=(Assert-OverlayOrdinaryPath $AutoFocusPlan).FullName
    if((Get-Item -LiteralPath $planPath).Length -gt 65536){throw 'Auto focus plan is too large.'}
    $fieldPlan=Get-Content -LiteralPath $planPath -Raw | ConvertFrom-Json -AsHashtable
    . (Join-Path $PSScriptRoot 'AlternatingFocusSchedule.ps1')
    if(!@(Get-AlternatingFocusSchedule $fieldPlan 20000).Count -or $fieldPlan.game.pid -ne $GamePid -or
        $fieldPlan.game.birth -cne [string]$GameBirth -or $fieldPlan.backend -cnotin @('ymcc','joyxoff') -or
        $fieldPlan.desktop.pid -le 0 -or $fieldPlan.desktop.pid -eq $GamePid -or
        @($fieldPlan.game,$fieldPlan.desktop | Where-Object { $_.hwnd -isnot [string] -or $_.hwnd -cnotmatch '^[1-9][0-9]{0,18}$' -or $_.birth -isnot [string] -or $_.birth -cnotmatch '^[1-9][0-9]{0,18}$' }).Count){
        throw 'Auto plan must bind CK3 and a distinct desktop window under a valid schedule.'
    }
    foreach($inputLog in $AutoNativeLog){
        if(![IO.Path]::IsPathFullyQualified($inputLog)){throw 'Auto log arguments must be absolute file paths.'}
    }
    $AutoNativeLog=@($AutoNativeLog | ForEach-Object {[IO.Path]::GetFullPath($_)})
    if(@($AutoNativeLog | Sort-Object -Unique).Count -ne $AutoNativeLog.Count -or
        !@($AutoNativeLog | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}).Count){throw 'Auto log inputs must be distinct and at least one must already exist.'}
    foreach($inputLog in $AutoNativeLog){if(Test-Path -LiteralPath $inputLog){$null=Assert-OverlayOrdinaryPath $inputLog}}
    $autoSettingsPath=(Assert-OverlayOrdinaryPath 'C:\SOFT\YeMan\PowerControl\yeman-settings.json').FullName
    $autoSettingsHash=(Get-FileHash -LiteralPath $autoSettingsPath).Hash
    $autoNode=(Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class OverlaySteadyForeground {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    public static bool BelongsTo(IntPtr hwnd, uint expected) {
        return hwnd != IntPtr.Zero && GetWindowThreadProcessId(hwnd, out uint pid) != 0 && pid == expected;
    }
    public static bool IsVisible(IntPtr hwnd) => IsWindowVisible(hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    public static IntPtr GetForegroundWindowHandle() => GetForegroundWindow();
    public static uint Owner() {
        var hwnd = GetForegroundWindow();
        return GetWindowThreadProcessId(hwnd, out uint pid) != 0 && GetForegroundWindow() == hwnd ? pid : 0;
    }
}
'@

function Assert-Game([switch]$Focus,[switch]$IdentityOnly){
    $g=Get-Process -Id $GamePid
    try {
        $null=$g.Handle
        if($g.HasExited -or $g.StartTime.ToFileTimeUtc() -ne $GameBirth -or $g.Path -ine 'D:\Game\CK3\binaries\ck3.exe' -or
            $g.SessionId -ne $session -or !$g.Responding -or !$g.MainWindowHandle){throw 'CK3 identity or responsiveness changed'}
        if($IdentityOnly){return}
        $hwnd=$g.MainWindowHandle
        if(![OverlaySteadyForeground]::BelongsTo($hwnd,$GamePid)){throw 'CK3 window owner changed'}
        if($Focus -and ([OverlaySteadyForeground]::IsIconic($hwnd) -or [OverlaySteadyForeground]::Owner() -ne $GamePid)){
            if([OverlaySteadyForeground]::IsIconic($hwnd)){
                # SW_RESTORE: SetForegroundWindow by itself does not restore a minimized game.
                [void][OverlaySteadyForeground]::ShowWindowAsync($hwnd,9)
                Start-Sleep -Milliseconds 350
            }
            if($g.HasExited -or ![OverlaySteadyForeground]::BelongsTo($hwnd,$GamePid)){throw 'CK3 window owner changed during restore'}
            [void][OverlaySteadyForeground]::SetForegroundWindow($hwnd)
            Start-Sleep -Milliseconds 350
        }
        if($g.HasExited -or ![OverlaySteadyForeground]::BelongsTo($hwnd,$GamePid) -or
            [OverlaySteadyForeground]::IsIconic($hwnd) -or [OverlaySteadyForeground]::Owner() -ne $GamePid){
            $observedOwner=[OverlaySteadyForeground]::Owner()
            throw "CK3 does not own the foreground (expected PID $GamePid; observed PID $observedOwner on rejection)"
        }
    } finally { $g.Dispose() }
}

# This variant measures an already controlled scene. Never steal foreground
# or interrupt another running game to recover a failed admission.
function Assert-WriterStandbyScene([switch]$PendingStartup) {
    if(Get-Process -Name EscapeFromTarkov -ErrorAction SilentlyContinue){throw 'Close Escape from Tarkov before a CK3 writer standby campaign; no game was stopped.'}
    if($env:YEMAN_POWER_CONTROL_DIR -or (!$PendingStartup -and (Get-FileHash -LiteralPath $writerSettingsPath).Hash -cne $writerSettingsState.Current.RawSha256)){throw 'Writer standby settings drifted.'}
    Assert-Game
}

function Assert-IdleRecorder {
    $status=@(& $wpr -status)
    if($LASTEXITCODE -ne 0 -or $status -cnotcontains 'WPR is not recording'){throw 'WPR is not confirmed idle'}
}

function Test-MouseSample0046Detail {
    if($env:YEMAN_POWER_CONTROL_DIR){throw 'An inherited settings override is not admitted for the sealed v0.0.46 pair'}
    $file=(Assert-OverlayOrdinaryPath 'C:\SOFT\YeMan\PowerControl\yeman-settings.json').FullName
    $config=Get-Content -LiteralPath $file -Raw | ConvertFrom-Json -AsHashtable
    return ($config.domainLogs -is [System.Collections.IDictionary] -and $config.domainLogs.virtual -is [bool] -and $config.domainLogs.virtual)
}

function Assert-AutoCampaignScene([switch]$FocusDesktop){
    if($env:YEMAN_POWER_CONTROL_DIR -or (Get-FileHash -LiteralPath $autoSettingsPath).Hash -cne $autoSettingsHash){throw 'Auto campaign settings drifted.'}
    $config=Get-Content -LiteralPath $autoSettingsPath -Raw | ConvertFrom-Json -AsHashtable
    if($config.gamepad.mouseMode -cne 'auto' -or $config.gamepad.mouseBackend -cne $fieldPlan.backend){throw 'Auto campaign requires the saved Auto mouse mode and matching backend.'}
    Assert-AutoPersistedMouseOwner $config
    foreach($role in 'game','desktop'){
        $spec=$fieldPlan[$role];$p=Get-Process -Id $spec.pid
        try {
            $null=$p.Handle
            $hwnd=[IntPtr]::new([long]$spec.hwnd)
            if($p.HasExited -or $p.StartTime.ToFileTimeUtc().ToString() -cne $spec.birth -or $p.SessionId -ne $session -or
                !$p.Responding -or ![OverlaySteadyForeground]::BelongsTo($hwnd,$p.Id) -or
                ![OverlaySteadyForeground]::IsVisible($hwnd)){
                throw "Auto campaign $role window changed or is not ready."
            }
            if([OverlaySteadyForeground]::IsIconic($hwnd)){
                if($role -ceq 'game'){throw 'CK3 is minimized. Use borderless/windowed display and keep it restored when switching to the test desktop window.'}
                throw 'The Auto campaign desktop window is minimized; restore it before testing.'
            }
            if($FocusDesktop -and $role -ceq 'desktop'){
                if([OverlaySteadyForeground]::GetForegroundWindowHandle() -ne $hwnd){
                    [void][OverlaySteadyForeground]::SetForegroundWindow($hwnd)
                    Start-Sleep -Milliseconds 350
                }
                if([OverlaySteadyForeground]::GetForegroundWindowHandle() -ne $hwnd){throw 'Could not focus the prepared desktop window.'}
            }
        } finally {$p.Dispose()}
    }
}

function Stop-InstalledSlot([int]$ExpectedHost,[long]$ExpectedBirth){
    $processes=@(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue)
    try {
        $hosts=@($processes | Where-Object ProcessName -eq 'YeManCC')
        $services=@($processes | Where-Object ProcessName -eq 'YeManRecoveryService')
        if((!$validatedSlots -and $hosts.Count -gt 1) -or $hosts.Count -gt 2 -or $services.Count -gt 1){throw 'Unexpected number of YMCC or recovery processes'}
        foreach($p in $processes){
            $null=$p.Handle
            if($p.Path -ine (Join-Path $installed ($p.ProcessName+'.exe')) -or $p.SessionId -ne $session){
                throw "Unverified process in YMCC slot: $($p.Id)"
            }
            if(!$validatedSlots -and $ExpectedHost -and $p.ProcessName -eq 'YeManCC' -and
                ($p.Id -ne $ExpectedHost -or $p.StartTime.ToFileTimeUtc() -ne $ExpectedBirth)){throw 'YMCC was replaced during the arm'}
            if($ExpectedBirth -and $p.ProcessName -eq 'YeManRecoveryService' -and $p.StartTime.ToFileTimeUtc() -lt $ExpectedBirth){
                throw 'Recovery process predates this arm'
            }
        }
        $stopTargets=$processes
        $heldWorker=$null
        if($validatedSlots){
            $heldRows=@(foreach($h in $hosts){
                $birth=$h.StartTime.ToFileTimeUtc()
                $os=Get-CimInstance Win32_Process -Filter "ProcessId=$($h.Id)"
                if($h.HasExited -or !$os -or !$os.CreationDate -or
                   [Math]::Abs([long]$os.CreationDate.ToFileTimeUtc()-$birth) -gt 10 -or $os.ExecutablePath -ine $image -or $os.SessionId -ne $session){
                    throw 'Could not bind same-image slot instance to its held process.'
                }
                @{Pid=$h.Id;Birth=$birth;ParentPid=$os.ParentProcessId;Command=$os.CommandLine;Held=$h}
            })
            $roles=Split-ValidatedAutoSlotHosts $heldRows $image
            if($ExpectedHost -and (!$roles.root -or $roles.root.Pid -ne $ExpectedHost -or $roles.root.Birth -ne $ExpectedBirth)){
                throw 'The expected YMCC main instance is no longer in the slot.'
            }
            $heldWorker=$roles.worker.Held
            # Let the root's owned Job close the binding worker. Never kill it directly.
            $stopTargets=@($services)+@($roles.root.Held | Where-Object {$_})
        }
        foreach($p in ($stopTargets | Sort-Object { $_.ProcessName -ne 'YeManRecoveryService' })){
            if(!$p.HasExited){
                $p.Kill()
                if(!$p.WaitForExit(8000)){throw "Process $($p.Id) did not exit"}
            }
        }
        if($heldWorker -and !$heldWorker.WaitForExit(8000)){throw 'The held YMCC binding worker did not exit with its owner.'}
        if(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue){throw 'YMCC slot is still occupied'}
    } finally { foreach($p in $processes){$p.Dispose()} }
}

function Write-Receipt([string]$path,$value){
    $value | ConvertTo-Json -Depth 8 | Out-File -LiteralPath $path -NoClobber -Encoding utf8
}

function Read-Json([string]$path){
    $jsonArgs=@{AsHashtable=$true}
    if((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')){$jsonArgs.DateKind='String'}
    Get-Content -LiteralPath (Assert-OverlayOrdinaryPath $path).FullName -Raw | ConvertFrom-Json @jsonArgs
}

function Get-FixedHostPeakComparison($arms){
    if($arms.Count -ne 6 -or ($arms.arm -join '') -cne 'AAABBA' -or
        @($arms.traceSha256 | Sort-Object -Unique).Count -ne 6 -or @($arms.hostBirth | Sort-Object -Unique).Count -ne 6){
        throw 'Expected six distinct chronological fixed-foreground capture arms'
    }
    $base=$arms[0]; $prior=[datetimeoffset]::MinValue
    $duration=([datetimeoffset]$base.endUtc-[datetimeoffset]$base.beginUtc).TotalMilliseconds
    foreach($arm in $arms){
        $begin=[datetimeoffset]$arm.beginUtc; $end=[datetimeoffset]$arm.endUtc
        if($begin -lt $prior -or [Math]::Abs(($end-$begin).TotalMilliseconds-10000) -gt 250 -or
            [Math]::Abs(($end-$begin).TotalMilliseconds-$duration) -gt 250 -or
            $arm.foreground.pid -ne $base.foreground.pid -or $arm.foreground.birth -cne $base.foreground.birth -or
            $arm.profileSha256 -cne $base.profileSha256 -or $arm.logicalProcessors -ne $base.logicalProcessors -or
            ($arm.bounds.windowMs -join ',') -cne '10,25,100,250'){throw 'Fixed foreground, clocks or recorder profile drifted'}
        $prior=$end
    }
    [ordered]@{status='HOST_PEAK_BOUNDS_COMPARED';order='AAABBA';scope='fixed CK3 foreground; held YMCC host only';
        cpuAcceptance=$false;wholeTreePeakAcceptance=$false;traceSha256=$arms.traceSha256;windows=@(foreach($i in 0..3){
            $driftLow=$arms[1].bounds[$i].lowerScheduledMs-$arms[0].bounds[$i].upperScheduledMs
            $driftHigh=$arms[1].bounds[$i].upperScheduledMs-$arms[0].bounds[$i].lowerScheduledMs
            $control=[Math]::Max([Math]::Abs($driftLow),[Math]::Abs($driftHigh))
            $abUpper=$arms[3].bounds[$i].upperScheduledMs-$arms[2].bounds[$i].lowerScheduledMs
            $baUpper=$arms[4].bounds[$i].upperScheduledMs-$arms[5].bounds[$i].lowerScheduledMs
            [ordered]@{windowMs=$base.bounds[$i].windowMs;control=@($driftLow,$driftHigh);controlEnvelopeMs=$control;
                ab=@(($arms[3].bounds[$i].lowerScheduledMs-$arms[2].bounds[$i].upperScheduledMs),$abUpper);
                ba=@(($arms[4].bounds[$i].lowerScheduledMs-$arms[5].bounds[$i].upperScheduledMs),$baUpper);
                bothPairsBelowControl=$abUpper -lt -$control -and $baUpper -lt -$control}
        })}
}

function Get-WriterStandbyStackExposure($windows,$symbols,[int]$targetPid){
    foreach($window in $windows){
        $count=0;$weight=0
        foreach($stack in $window.samples){
            if($stack.pid -ne $targetPid){continue}
            $names=@(foreach($frame in $stack.frames){if($frame -match '^yemancc\+0x([0-9a-f]+)$'){$symbols[$Matches[1]]}})
            if(($names -ccontains 'inputCaptureBusTick' -or $names -ccontains 'inputCaptureTimerEventProc') -and
                $names -ccontains 'inputHostSubmitPad'){$count++;$weight+=$stack.weight}
        }
        @{windowMs=$window.windowMs;busSubmitSamples=$count;busSubmitSampleWeight=$weight}
    }
}

function Save-GameLinkPeakAnalysis($pair,[string]$campaignPath,[string]$replayTool){
    # Both arm EXEs/PDBs are still held in build scratch. Replay only after
    # all six recordings, so analysis cannot load the machine between arms.
    $replayRoot=(Split-Path -Parent (Split-Path -Parent $pair.A.Exe))
    $resolver=Join-Path $PSScriptRoot 'Resolve-OverlaySteadySymbols.ps1'
    $dedupArms=[Collections.Generic.List[object]]::new()
    $writerStackArms=[Collections.Generic.List[object]]::new()
    foreach($ordinal in 1..6){
        $name=[string]'AAABBA'[$ordinal-1]
        $key='{0:D2}-{1}' -f $ordinal,$name
        $dir=Join-Path $campaignPath $key
        $arm=Get-Content -LiteralPath (Join-Path $dir 'ARM.json') -Raw | ConvertFrom-Json
        $temp=Join-Path $replayRoot ('Replay-'+$key)
        $null=& $replayTool --peak-sweep $arm.capture $temp
        if($LASTEXITCODE){throw "Scheduling replay failed: $key"}
        $result=Read-Json (Join-Path $temp 'PEAKS.json')
        $stop=Get-Content -LiteralPath (Join-Path $arm.capture 'WPR-STOP.json') -Raw | ConvertFrom-Json
        if($result.eventsLost -ne 0 -or $result.sha256 -cne $stop.sha256 -or $result.report.targetPid -ne $arm.pid){throw "Scheduling replay mismatch: $key"}
        if($mouseSample){
            $window=Read-Json (Join-Path $arm.capture 'PEAK-SWEEP-WINDOW.json')
            $captureId=Read-Json (Join-Path $arm.capture 'IDENTITY.json')
            $scene=Read-ForegroundQualification $captureId $window $arm.capture
            $etl=(Assert-OverlayOrdinaryPath (Join-Path $arm.capture 'YMCC-CPU.etl')).FullName
            if(!$scene -or $scene.pid -ne $GamePid -or $scene.birth -cne [string]$GameBirth -or
                !$stop.traceSaved -or $null -eq $stop.exitCode -or $stop.exitCode -ne 0 -or $stop.failure -or $stop.scratchCleanupError -or
                $stop.path -ine $etl -or $result.etl -ine $etl -or $result.sha256 -notmatch '^[0-9a-f]{64}$' -or
                $captureId.profile -cne 'YmccCpuScheduling.Verbose.File' -or $captureId.profileSha256 -notmatch '^[0-9a-f]{64}$' -or
                $stop.onlyOwnInstanceStopped -cne $captureId.instanceName -or !$captureId.peakSweep -or !$window.heldAlive -or
                $window.pid -ne $arm.pid -or $captureId.pid -ne $arm.pid -or
                $window.birthFileTime -cne $arm.birth -or $captureId.birthFileTime -cne $arm.birth -or
                $captureId.diskImageSha256 -cne $window.diskImageSha256 -or $window.diskImageSha256 -ine $pair[$name].ExeSha256 -or
                $result.report.beginUtc -cne $window.beginUtc -or $result.report.endUtc -cne $window.endUtc){throw "Mouse replay identity mismatch: $key"}
            $exposure=Read-MouseSampleExposure $window $window.mouseSampleExposure.before $window.mouseSampleExposure.after
            Write-Receipt (Join-Path $dir 'MOUSE-EXPOSURE.json') ([ordered]@{traceSha256=$result.sha256;profileSha256=$captureId.profileSha256;
                imageSha256=$window.diskImageSha256;pid=$arm.pid;birth=$arm.birth;foreground=$scene;
                beginQpc=$window.beginQpc;endQpc=$window.endQpc;qpcFrequency=$window.qpcFrequency;
                before=$window.mouseSampleExposure.before;after=$window.mouseSampleExposure.after;result=$exposure})
        }
        if($fixedBounds){
            $window=Read-Json (Join-Path $arm.capture 'PEAK-SWEEP-WINDOW.json')
            $captureId=Read-Json (Join-Path $arm.capture 'IDENTITY.json')
            $scene=Read-ForegroundQualification $captureId $window $arm.capture
            $etl=(Assert-OverlayOrdinaryPath (Join-Path $arm.capture 'YMCC-CPU.etl')).FullName
            $peak=$result.report
            $complete=$peak.status -ceq 'COMPLETE_SCHEDULER_INTERVAL'
            if(!$scene -or $scene.pid -ne $GamePid -or $scene.birth -cne [string]$GameBirth -or
                !$stop.traceSaved -or $null -eq $stop.exitCode -or $stop.exitCode -ne 0 -or $stop.failure -or $stop.scratchCleanupError -or
                $stop.path -ine $etl -or $result.etl -ine $etl -or $result.sha256 -cnotmatch '^[0-9a-f]{64}$' -or
                $captureId.profile -cne 'YmccCpuScheduling.Verbose.File' -or $captureId.profileSha256 -cnotmatch '^[0-9a-f]{64}$' -or
                $stop.onlyOwnInstanceStopped -cne $captureId.instanceName -or !$captureId.peakSweep -or !$window.heldAlive -or
                $window.pid -ne $arm.pid -or $captureId.pid -ne $arm.pid -or
                $window.birthFileTime -cne $arm.birth -or $captureId.birthFileTime -cne $arm.birth -or
                $captureId.diskImageSha256 -cne $window.diskImageSha256 -or $window.diskImageSha256 -ine $pair[$name].ExeSha256 -or
                $peak.rootImage.path -ine $captureId.imagePath -or [datetimeoffset]$peak.beginUtc -ne [datetimeoffset]$window.beginUtc -or
                [datetimeoffset]$peak.endUtc -ne [datetimeoffset]$window.endUtc -or
                $peak.status -cnotin @('COMPLETE_SCHEDULER_INTERVAL','PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY') -or
                $null -eq $peak.unboundCpuMs -or $null -eq $peak.unobservedCpuMs -or $peak.unboundCpuMs -lt 0 -or $peak.unobservedCpuMs -lt 0 -or
                $complete -ne ($peak.unboundCpuMs -eq 0 -and $peak.unobservedCpuMs -eq 0) -or $peak.logicalProcessors -le 0 -or
                $peak.hostPeakBoundsStatus -cne 'LOWER_KNOWN_HOST_UPPER_ALL_UNRESOLVED' -or
                ($peak.hostPeakBounds.windowMs -join ',') -cne '10,25,100,250'){
                throw "$Candidate replay did not qualify: $key"
            }
            foreach($bound in $peak.hostPeakBounds){
                if($null -eq $bound.lowerScheduledMs -or $null -eq $bound.upperScheduledMs -or $bound.lowerScheduledMs -lt 0 -or
                    $bound.lowerScheduledMs -gt $bound.upperScheduledMs -or $bound.upperScheduledMs -gt $bound.windowMs*$peak.logicalProcessors -or
                    ($complete -and $bound.lowerScheduledMs -ne $bound.upperScheduledMs)){throw "Invalid fixed-foreground peak bounds: $key"}
            }
            $boundArm=[ordered]@{arm=$name;traceSha256=$result.sha256;imageSha256=$window.diskImageSha256;hostBirth=$arm.birth;
                hostPid=$arm.pid;foreground=$scene;beginUtc=([datetimeoffset]$window.beginUtc).UtcDateTime.ToString('o');
                endUtc=([datetimeoffset]$window.endUtc).UtcDateTime.ToString('o');profileSha256=$captureId.profileSha256;
                logicalProcessors=$peak.logicalProcessors;bounds=$peak.hostPeakBounds;unboundCpuMs=$peak.unboundCpuMs;
                unobservedCpuMs=$peak.unobservedCpuMs;schedulerCoverage=$peak.status}
            $dedupArms.Add($boundArm)
            $boundsFile=if($writerStandbyGate){'WRITER-STANDBY-ARM-BOUNDS.json'}else{'GAMELINK-ARM-BOUNDS.json'}
            Write-Receipt (Join-Path $dir $boundsFile) $boundArm
        }
        $windows=@(foreach($width in 10,25,100,250){$result.report.peaks | Where-Object {$_.scope -ceq 'host' -and $_.windowMs -eq $width} | Select-Object -First 1})
        $rvas=@($windows.samples | Where-Object pid -eq $arm.pid | ForEach-Object frames |
            Where-Object {$_ -match '^yemancc\+0x[0-9a-f]+$'} | ForEach-Object {($_ -split '0x',2)[1]} | Sort-Object -Unique)
        $symbols=@{};$pdbSha=$null
        if($rvas.Count){
            $symbolInput=Join-Path $temp 'NATIVE-RVAS.json'
            Write-Receipt $symbolInput @{exeSha256=$pair[$name].ExeSha256;nativeImageRanges=1;eventsLost=$result.eventsLost;
                etlSha256=$result.sha256;rvas=@($rvas | ForEach-Object {@{rva=$_;samples=0}})}
            $mapped=& $resolver -Exe $pair[$name].Exe -StackReport $symbolInput | ConvertFrom-Json
            if($mapped.etlSha256 -cne $result.sha256 -or $mapped.exeSha256 -ine $pair[$name].ExeSha256){throw "Symbol binding mismatch: $key"}
            $pdbSha=$mapped.pdbSha256
            foreach($row in $mapped.rows){$symbols[$row.rva]=$row.name}
        }
        $symbolReceipt=@{traceSha256=$result.sha256;imageSha256=$pair[$name].ExeSha256;
            pdbSha256=$pdbSha;traceImage=$result.report.rootImage;nativeRvas=$rvas.Count;
            resolved=@($symbols.Values | Where-Object {$_}).Count;windows=@(foreach($window in $windows){
                $stackRows=@($window.samples | Where-Object pid -eq $arm.pid)
                $linkSamples=@(foreach($sample in $stackRows){
                    $names=@(foreach($frame in $sample.frames){if($frame -match '^yemancc\+0x([0-9a-f]+)$'){$symbols[$Matches[1]]}})
                    if(@($names -match 'SteamGameLink::|steamGameLinkStart').Count){$sample.weight}
                })
                $leader=$window.threads | Where-Object pid -eq $arm.pid | Sort-Object -Property @{Expression='scheduledMs';Descending=$true},threadInstance | Select-Object -First 1
                $leaderReport=if($leader){
                    $own=@($stackRows | Where-Object threadInstance -ceq $leader.threadInstance)
                    $weights=@{}
                    foreach($sample in $own){
                        $names=@(foreach($frame in $sample.frames){
                            if($frame -match '^yemancc\+0x([0-9a-f]+)$' -and $symbols[$Matches[1]]){$symbols[$Matches[1]]}
                        }) | Sort-Object -Unique
                        foreach($symbol in $names){$weights[$symbol]+=$sample.weight}
                    }
                    @{threadInstance=$leader.threadInstance;tid=$leader.tid;scheduledMs=$leader.scheduledMs;
                        sampleWeight=($own | Measure-Object -Property weight -Sum).Sum;
                        sampledNativeFunctions=@($weights.GetEnumerator() | Sort-Object -Property @{Expression='Value';Descending=$true},Name |
                            Select-Object -First 12 | ForEach-Object {@{name=$_.Name;sampleWeight=$_.Value}})}
                }
                @{windowMs=$window.windowMs;beginUtc=$window.startUtc;endUtc=$window.endUtc;hostScheduledMs=$window.scheduledMs;
                    hostSampleWeight=($stackRows | Measure-Object -Property weight -Sum).Sum;gameLinkSampleWeight=($linkSamples | Measure-Object -Sum).Sum;
                    leader=$leaderReport}
            })}
        if($writerStandbyGate){
            # Corroborate only what these observed peak windows actually sampled.
            # Inlining, unresolved frames and missed peaks can all hide the path.
            $symbolReceipt.writerExposure=@(Get-WriterStandbyStackExposure $windows $symbols $arm.pid)
            $writerStackArms.Add(@{arm=$name;pid=$arm.pid;traceSha256=$result.sha256;windows=$symbolReceipt.writerExposure})
        }
        Write-Receipt (Join-Path $dir 'PEAK-SYMBOLS.json') $symbolReceipt
        # Persist only the fields consumed by the campaign reader, not raw stack JSON.
        $summary=[ordered]@{etl=$result.etl;sha256=$result.sha256;eventsLost=$result.eventsLost;report=[ordered]@{}}
        foreach($field in 'beginUtc','endUtc','targetPid','status','hostPeakBounds','hostPeakBoundsStatus','logicalProcessors','unboundCpuMs','unobservedCpuMs'){
            $summary.report[$field]=$result.report[$field]
        }
        Write-Receipt (Join-Path $dir 'PEAKS.json') $summary
    }
    if($fixedBounds){
        $comparison=Get-FixedHostPeakComparison $dedupArms
        if($writerStandbyGate){
            $comparison.workload='CK3 fixed foreground; virtual-input BUS submission stack corroboration only; no cadence proof'
            $comparison.busSubmissionObservedInEveryArm=(@($writerStackArms | Where-Object {
                !@($_.windows | Where-Object busSubmitSamples -gt 0).Count
            }).Count -eq 0 -and $writerStackArms.Count -eq 6)
            $comparison.writerStackArms=$writerStackArms.ToArray()
            Write-Receipt (Join-Path $campaignPath 'WRITER-STANDBY-HOST-COMPARISON.json') $comparison
        }else{Write-Receipt (Join-Path $campaignPath 'GAMELINK-HOST-COMPARISON.json') $comparison}
    }
}

# Diagnostic only. Keep sampled stack weights separate from scheduled CPU time,
# and never let a symbol failure turn a valid numeric comparison into a pass/fail.
function Get-AutoPeakStackSummary($report,[int]$targetPid,$symbols){
    foreach($width in 10,25,100,250){
        $window=$report.peaks | Where-Object {$_.scope -ceq 'host' -and $_.windowMs -eq $width} | Select-Object -First 1
        if(!$window){continue}
        $weights=@{};$sampleWeight=0;$symbolizedWeight=0
        foreach($sample in $window.samples){
            if($sample.pid -ne $targetPid){continue}
            $sampleWeight+=$sample.weight
            $names=@(foreach($frame in $sample.frames){
                if($frame -match '^yemancc\+0x([0-9a-f]+)$' -and $symbols[$Matches[1]]){$symbols[$Matches[1]]}
            }) | Sort-Object -Unique
            if($names){$symbolizedWeight+=$sample.weight}
            foreach($name in $names){$weights[$name]+=$sample.weight}
        }
        $leader=$window.threads | Where-Object pid -eq $targetPid | Select-Object -First 1
        [ordered]@{windowMs=$width;beginUtc=$window.startUtc;endUtc=$window.endUtc;scheduledMs=$window.scheduledMs;
            leadingTid=$leader.tid;leadingThreadInstance=$leader.threadInstance;leadingThreadScheduledMs=$leader.scheduledMs;
            hostSampleWeight=$sampleWeight;symbolizedSampleWeight=$symbolizedWeight;
            sampledNativeFunctions=@($weights.GetEnumerator() | Sort-Object -Property @{Expression='Value';Descending=$true},Name |
                Select-Object -First 12 | ForEach-Object {@{name=$_.Name;sampleWeight=$_.Value}})}
    }
}

function Save-AutoPeakStacks($pairArm,[int]$targetPid,[string]$peaksPath,[string]$armDir,[string]$traceSha){
    $output=[ordered]@{status='UNAVAILABLE';traceSha256=$traceSha;exeSha256=$pairArm.ExeSha256;
        limit='Sample locations, not CPU time or call counts. Each stack contributes at most once per function; different functions can overlap.'}
    try {
        $raw=Get-Content -LiteralPath $peaksPath -Raw | ConvertFrom-Json
        if($raw.sha256 -cne $traceSha -or $raw.eventsLost -ne 0 -or $raw.report.targetPid -ne $targetPid){throw 'Replay identity mismatch'}
        $output.traceImage=$raw.report.rootImage
        $rvas=@($raw.report.peaks | Where-Object {$_.scope -ceq 'host' -and $_.windowMs -in 10,25,100,250} |
            ForEach-Object { $_.samples } | Where-Object pid -eq $targetPid | ForEach-Object frames |
            Where-Object {$_ -match '^yemancc\+0x[0-9a-f]+$'} | ForEach-Object {($_ -split '0x',2)[1]} | Sort-Object -Unique)
        $symbols=@{}
        if($rvas.Count){
            $inputPath=Join-Path (Split-Path -Parent $peaksPath) 'AUTO-NATIVE-RVAS.json'
            Write-Receipt $inputPath @{exeSha256=$pairArm.ExeSha256;nativeImageRanges=1;eventsLost=$raw.eventsLost;
                etlSha256=$traceSha;rvas=@($rvas | ForEach-Object {@{rva=$_;samples=0}})}
            $mapped=& (Join-Path $PSScriptRoot 'Resolve-OverlaySteadySymbols.ps1') -Exe $pairArm.Exe -StackReport $inputPath | ConvertFrom-Json
            if($mapped.etlSha256 -cne $traceSha -or $mapped.exeSha256 -ine $pairArm.ExeSha256){throw 'Symbol identity mismatch'}
            $output.pdbSha256=$mapped.pdbSha256
            foreach($row in $mapped.rows){if($row.name){$symbols[$row.rva]=$row.name}}
        }
        $output.nativeRvas=$rvas.Count
        $output.resolvedRvas=$symbols.Count
        $output.windows=@(Get-AutoPeakStackSummary $raw.report $targetPid $symbols)
        $output.status=if($symbols.Count){'SYMBOLIZED_SAMPLE_LOCATIONS'}else{'NO_RESOLVED_NATIVE_FRAMES'}
    }catch{
        $output.failure=$_.Exception.Message
    }
    Write-Receipt (Join-Path $armDir 'AUTO-PEAK-STACKS.json') $output
}

function Save-AutoForegroundComparison($pair,[string]$campaignRoot,[string]$replayTool){
    $privateRoot=Split-Path -Parent (Split-Path -Parent $pair.A.Exe)
    $logPaths=@(foreach($log in $AutoNativeLog){if(Test-Path -LiteralPath $log){(Assert-OverlayOrdinaryPath $log).FullName}})
    if(!$logPaths.Count){throw 'No readable native lifecycle logs for Auto replay.'}
    $receiptFiles=@(foreach($i in 1..6){
        $armName=[string]'AAABBA'[$i-1];$key='{0:D2}-{1}' -f $i,$armName
        $armDir=Join-Path $campaignRoot $key
        $arm=Get-Content -LiteralPath (Join-Path $armDir 'ARM.json') -Raw | ConvertFrom-Json
        $temp=Join-Path $privateRoot ('Replay-'+$key)
        $null=& $replayTool --peak-sweep $arm.capture $temp
        if($LASTEXITCODE){throw "Auto replay failed: $key"}
        $receipt=& $autoNode (Join-Path $PSScriptRoot 'Read-AutoMousePeakArm.mjs') $arm.capture (Join-Path $temp 'PEAKS.json') (Join-Path $armDir 'FOCUS.json') @logPaths
        if($LASTEXITCODE){throw "Auto workload or trace was not qualified: $key"}
        $file=Join-Path $armDir 'HOST-BOUNDS.json'
        $receipt | Out-File -LiteralPath $file -NoClobber -Encoding utf8
        $qualified=$receipt -join "`n" | ConvertFrom-Json
        Save-AutoPeakStacks $pair[$armName] $arm.pid (Join-Path $temp 'PEAKS.json') $armDir $qualified.trace.sha256
        $file
    })
    $sealPath=Join-Path $campaignRoot 'AUTO-EXE-SEALS.json'
    Write-Receipt $sealPath @{A=$pair.A.ExeSha256;B=$pair.B.ExeSha256}
    $comparison=& $autoNode (Join-Path $PSScriptRoot 'Compare-AutoMousePeaks.mjs') $sealPath @receiptFiles
    if($LASTEXITCODE){throw 'Auto field campaign receipts did not match.'}
    # Save the Node output directly so PowerShell 7.4 cannot reformat its clocks.
    $comparison | Out-File -LiteralPath (Join-Path $campaignRoot 'AUTO-HOST-COMPARISON.json') -NoClobber -Encoding utf8
}

if($inlineReplay){
    if(!$PeakReplayExe){throw 'Campaign requires the verified local scheduling replay tool'}
    $PeakReplayExe=(Assert-OverlayOrdinaryPath $PeakReplayExe).FullName
    if((Get-FileHash -LiteralPath $PeakReplayExe).Hash -cne '0B5D5F7744B09D426A50457D7BDB77E181934238C6ACB3BF6B4D3EE11932DF61'){
        throw 'Unverified scheduling replay tool'
    }
}elseif($PeakReplayExe){throw 'PeakReplayExe applies only to campaigns with inline replay'}
$initial=& $slotRunner -CheckOnly -InstalledRelease $installedRelease @slotProfileArgs
$detail0046=if($mouse0046){Test-MouseSample0046Detail}
if($mouse0046 -and !$CheckOnly -and !$detail0046){throw 'Persisted mouse diagnostic detail is off; no slot swap or WPR recording attempted'}
if($writerStandbyGate){
    $writerSettingsPath=(Assert-OverlayOrdinaryPath 'C:\SOFT\YeMan\PowerControl\yeman-settings.json').FullName
    $writerSettingsState=@{Current=[YmccWriterSettingsSnapshot]::Read($writerSettingsPath);Initial=$null};$writerSettingsState.Initial=$writerSettingsState.Current
    Assert-WriterStandbyScene
}elseif($autoForeground){Assert-AutoCampaignScene;Assert-Game -IdentityOnly}
elseif($privateCaptures){Assert-Game -IdentityOnly}else{Assert-Game}
Assert-IdleRecorder
$pins=& $builder -CheckOnly -Candidate $Candidate @profileArgs0046
if(($fixedBounds -or $autoLibraryIndex) -and $pins.BaselineExportExeSha256 -cne $initial.Original.Image){throw 'Candidate is not based on the installed export'}
if(($BuildBeforeElevation -or $PreparedRulesPair) -and (!$rulesDedup -or $CheckOnly -or $StartupId)){
    throw 'Split elevation is only for a live GameRulesDedup campaign'
}
if($BuildBeforeElevation){
    if($admin -or $PreparedRulesPair){throw 'Start split elevation in an ordinary shell without a prepared pair'}
    $hostExe=(Get-Process -Id $PID).Path
    & $builder -Candidate $Candidate -BeforeArm { Assert-Game -IdentityOnly } -UsePair {
        param($pair)
        Assert-Game
        Assert-IdleRecorder
        $root=Split-Path -Parent (Split-Path -Parent $pair.A.Exe)
        $manifest=Join-Path $root 'RULES-PAIR.json'
        Write-Receipt $manifest $pair
        $hash=(Get-FileHash -LiteralPath $manifest).Hash
        $quoted=@($PSCommandPath,$PeakReplayExe,$manifest) | ForEach-Object { "'"+$_.Replace("'","''")+"'" }
        $command=@"
`$ErrorActionPreference='Stop'
try {
    if((Get-FileHash -LiteralPath $($quoted[2])).Hash -cne '$hash'){throw 'Prepared pair receipt changed'}
    & $($quoted[0]) -Candidate GameRulesDedup -PeakSweep -PeakReplayExe $($quoted[1]) -GamePid $GamePid -GameBirth $GameBirth -PreparedRulesPair $($quoted[2]) *> '$($root.Replace("'","''"))\FIELD.log'
    exit 0
} catch {
    `$_ | Out-String | Add-Content -LiteralPath '$($root.Replace("'","''"))\FIELD.log'
    exit 1
}
"@
        $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
        $elevated=Start-Process -FilePath $hostExe -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoLogo','-NoProfile','-EncodedCommand',$encoded -PassThru
        try {
            # The restored YMCC is a child and should remain running.
            $elevated.WaitForExit()
            $log=Join-Path $root 'FIELD.log'
            if(Test-Path -LiteralPath $log){Get-Content -LiteralPath $log}
            if($elevated.ExitCode){throw "Elevated capture exited $($elevated.ExitCode)"}
        } finally { $elevated.Dispose() }
    }
    return
}
if($CheckOnly){
    [pscustomobject]@{Status='CHECK_ONLY';Admin=$admin;GamePid=$GamePid;GameBirth=[string]$GameBirth;
        Slot=$initial;Build=$pins;WprIdle=$true;Candidate=$Candidate;LaunchMode=$launchMode;CaptureProfile=$captureProfile;
        PersistedMouseDetail=$detail0046}
    return
}
if(!$admin){throw 'Run the steady campaign in an elevated shell'}
if($mouseSample -and !$mouse0046){
    $stock=Get-Process -Name YeManCC
    try {
        if(@($stock).Count -ne 1){throw 'Expected one running stock YMCC for the mouse preflight'}
        $stockSample=& $mouseReaderScript -TargetPid $stock.Id -BirthFileTime ($stock.StartTime.ToFileTimeUtc())
        if(!$stockSample.route.detailEnabledAtSnapshot){throw 'Mouse diagnostic detail is off; no slot swap or WPR recording attempted'}
    } finally { $stock | ForEach-Object { $_.Dispose() } }
}
if($PreparedRulesPair){
    $manifest=(Assert-OverlayOrdinaryPath $PreparedRulesPair).FullName
    $pairRoot=Split-Path -Parent $manifest
    if((Split-Path -Parent $pairRoot) -ine $pins.Scratch -or (Split-Path -Leaf $pairRoot) -cnotmatch '^CK3-SealedPair-[0-9a-f]{32}$' -or
        (Split-Path -Leaf $manifest) -cne 'RULES-PAIR.json'){throw 'Invalid prepared pair location'}
    $prepared=Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json -AsHashtable
    foreach($name in 'A','B'){
        $arm=$prepared[$name]
        $dir=(Assert-OverlayOrdinaryPath (Join-Path $pairRoot $name) -Directory).FullName
        $seal=Get-Slot $dir
        if($arm.Exe -ine (Join-Path $dir 'YeManCC.exe') -or $arm.Identity -ine (Join-Path $dir 'native-build-identity.json') -or
            $arm.Pdb -ine (Assert-OverlayOrdinaryPath (Join-Path $dir 'YeManCC.pdb')).FullName -or
            $arm.ExeSha256 -ine $seal.Image -or $arm.BuildId -cne $seal.BuildId){throw "Invalid prepared arm $name"}
        foreach($file in $pins.GameRulesInputs[$name].Keys){
            if($arm.GameRulesInputs[$file] -cne $pins.GameRulesInputs[$name][$file]){throw "Unexpected prepared source: $name/$file"}
        }
    }
    if($prepared.A.ExeSha256 -ieq $prepared.B.ExeSha256 -or $prepared.A.BuildId -ceq $prepared.B.BuildId){throw 'Prepared arms must differ'}
}
if([IO.DriveInfo]::new('G:\').AvailableFreeSpace -lt 55GB){throw 'G: free space below 55 GiB'}
$null=Assert-OverlayOrdinaryPath $evidence -Directory
$out=if($StartupId){
    (Assert-OverlayOrdinaryPath (Join-Path $evidence $StartupId) -Directory).FullName
}else{
    $prefix=if($writerStandbyGate){'WriterStandbyGate0046Peak-'}elseif($gameLinkDedup){'GameLinkDedup0046Peak-'}elseif($autoLibraryIndex){'AutoLibraryIndexPeak-'}elseif($autoForeground){'SharedAutoPeak-'}elseif($mouseSample){'MouseSamplePeak-'}elseif($rulesDedup){'GameRulesDedupPeak-'}elseif($freshProjection){'TrackerFreshPeak-'}elseif($packet){'GameLinkPacketPeak-'}elseif($replyMove){'GameLinkReplyPeak-'}elseif($PeakSweep){'TrackerPeak-'}elseif($Candidate -eq 'GameLinkTracker'){'TrackerSteady-'}else{'OverlaySteady-'}
    (New-Item -ItemType Directory -Path (Join-Path $evidence ($prefix+[guid]::NewGuid().ToString('N').Substring(0,12)))).FullName
}
if($StartupId){
    $stockRecorder=Join-Path $evidence 'Record-YmccStartup.ps1'
    if((Get-FileHash -LiteralPath $stockRecorder).Hash -cne '3C96FFA426181C0A928D862F217A6511A738E5291438E84305BA0F5BB7E12625'){
        throw 'Startup recorder drifted'
    }
    if(@(Get-ChildItem -LiteralPath $out -Force).Count){throw 'Expected a fresh startup campaign directory'}
}
Write-Output $out
$campaign=@{Started=$false;Stage='build';Failure=$null}
$complete=$false
try {
    $usePair={
        $sealedPair=$args[0]
        $campaign.Stage='pre-swap scene check'
        # Check the installed pair before diagnosing settings or touching processes.
        # Another task may have replaced both the binaries and the settings.
        Assert-Slot $installed $initial.Original
        Assert-IdleRecorder
        if($writerStandbyGate){Assert-WriterStandbyScene}elseif($autoForeground){Assert-Game -IdentityOnly;Assert-AutoCampaignScene}else{Assert-Game -Focus}
        if($mouse0046 -and !(Test-MouseSample0046Detail)){throw 'Persisted mouse diagnostic detail changed before slot swap'}
        Assert-Slot $installed $initial.Original
        $campaign.Started=$true
        $campaign.Stage='quiesce installed slot'
        Stop-InstalledSlot 0 0
        $campaign.Stage='slot transaction'
        $beforeSwapArgs=if($writerStandbyGate){@{BeforeSwap={Assert-WriterStandbyScene}}}else{@{}}
        & $slotRunner -InstalledRelease $installedRelease @slotProfileArgs @beforeSwapArgs -Pair $sealedPair -CaptureArm {
            param($arm)
            $stagePrefix="arm $($arm.Ordinal)-$($arm.Arm)"
            $campaign.Stage="$stagePrefix pre-launch scene check"
            Assert-IdleRecorder
            if($writerStandbyGate){Assert-WriterStandbyScene}elseif($autoForeground){Assert-Game -IdentityOnly;Assert-AutoCampaignScene}else{Assert-Game -Focus}
            $armDir=(New-Item -ItemType Directory -Path (Join-Path $out ('{0:D2}-{1}' -f $arm.Ordinal,$arm.Arm))).FullName
            $sealPath=Join-Path $armDir 'EXPECTED.json'
            $expected=@{exeSha256=$arm.Seal.Image;nativeBuildId=$arm.Seal.BuildId;identitySha256=$arm.Seal.Identity;
                ordinal=$arm.Ordinal;arm=$arm.Arm;gamePid=$GamePid;gameBirth=[string]$GameBirth;launchedElevated=(!$StartupId);candidate=$Candidate;launchMode=$launchMode}
            if($PeakSweep){
                $sourceArm=$sealedPair[$arm.Arm]
                $expected.captureProfile=$captureProfile
                if($freshProjection){
                    $expected.freshRouteHeaderSha256=$sourceArm.HeaderSha256
                    $expected.sharedParserHeaderSha256=$sourceArm.SharedParserHeaderSha256
                    $expected.sharedTrackingHeaderSha256=$sourceArm.SharedTrackingHeaderSha256
                }elseif($rulesDedup){
                    $expected.rulesMainSha256=$sourceArm.GameRulesInputs['main.cpp']
                    $expected.rulesRecoverySha256=$sourceArm.GameRulesInputs['sleep_steam_recovery.h']
                    $expected.rulesLinkSha256=$sourceArm.GameRulesInputs['steam_game_link_runtime.h']
                }elseif($writerStandbyGate){
                    $expected.writerStandbyMainSha256=$sourceArm.WriterStandbyMainSha256
                    $expected.writerStandbySharedPowerSha256=$sourceArm.HeaderSha256
                    $expected.persistedSettingsSha256=$writerSettingsState.Current.RawSha256
                }elseif($gameLinkDedup){
                    $expected.gameLinkDedupInputs=$sourceArm.GameLinkDedupInputs
                }elseif($autoForeground){
                    $expected.foregroundInputs=if($autoLibraryIndex){$sourceArm.AutoLibraryIndexInputs}else{$sourceArm.FoldedForegroundInputs}
                    $expected.foregroundPdb=$sourceArm.FoldedForegroundPdbProof
                }elseif($mouseSample){
                    $expected.mouseSampleInputs=$sourceArm.MouseSampleInputs
                    $expected.mouseSampleLayout=$sourceArm.MouseSampleLayout
                }elseif($packet){
                    $expected.packetHeaderSha256=$sourceArm.HeaderSha256
                }elseif($replyMove){
                    $expected.replyHeaderSha256=$sourceArm.HeaderSha256
                }else{
                    $expected.trackerCaptureHeaderSha256=$sourceArm.HeaderSha256
                    $expected.trackerBindingHeaderSha256=$sourceArm.TrackingHeaderSha256
                }
            }
            Write-Receipt $sealPath $expected
            if($StartupId){
                $runId='StartupTrace-'+[guid]::NewGuid().ToString('N').Substring(0,12)
                $traceDir=Join-Path $evidence $runId
                Write-Receipt (Join-Path $armDir 'REQUEST.tmp') @{runId=$runId;ordinal=$arm.Ordinal;image=$arm.Seal.Image;identity=$arm.Seal.Identity}
                [IO.File]::Move((Join-Path $armDir 'REQUEST.tmp'),(Join-Path $armDir 'REQUEST.json'))
                try {
                    $null=& $stockRecorder -Mode Record -RunId $runId -ScheduleOnly -WindowSeconds 5
                    Assert-Game
                    $launch=Get-Content -LiteralPath (Join-Path $traceDir 'LAUNCH.json') -Raw | ConvertFrom-Json
                    Write-Receipt (Join-Path $armDir 'ARM.json') @{status='CAPTURED';capture=$traceDir;pid=$launch.pid;birth=$launch.birth;runId=$runId}
                } finally {
                    $launchPath=Join-Path $traceDir 'LAUNCH.json'
                    if(Test-Path -LiteralPath (Join-Path $traceDir 'LAUNCH-ATTEMPT.json')){
                        if(Test-Path -LiteralPath $launchPath){
                            $la=Get-Content -LiteralPath $launchPath -Raw | ConvertFrom-Json
                            if($la.runId -cne $runId -or $la.imageSha -cne $arm.Seal.Image -or $la.pid -le 0 -or $la.birth -notmatch '^[1-9][0-9]{16,17}$'){
                                throw 'Cannot safely bind the launched process for rollback'
                            }
                            Stop-InstalledSlot $la.pid ([long]$la.birth)
                        } elseif(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue){
                            throw 'Launch receipt missing; preserving installation backup'
                        }
                    }
                }
                return
            }
            $target=$null
            $mouseReader=$null
            $birth=0L
            try {
                $campaign.Stage="$stagePrefix launch"
                if($writerStandbyGate){Assert-WriterStandbyScene}
                $launchArgs=@{}
                if($launchMode -ceq 'minimized'){$launchArgs.ArgumentList='--minimized'}
                $target=Start-Process -FilePath $image -WorkingDirectory $installed -PassThru @launchArgs
                $null=$target.Handle
                $birth=$target.StartTime.ToFileTimeUtc()
                Start-Sleep -Seconds 20
                $campaign.Stage="$stagePrefix post-launch scene check"
                if($writerStandbyGate){
                    Assert-WriterStandbyScene -PendingStartup
                    if($target.HasExited -or $target.StartTime.ToFileTimeUtc() -ne $birth){throw 'Writer standby arm exited during input startup.'}
                    $before=$writerSettingsState.Current
                    $after=[YmccWriterSettingsSnapshot]::Read($writerSettingsPath)
                    Assert-WriterStandbyStartupSettings $before $after $target.Id $birth ([DateTime]::UtcNow.ToFileTimeUtc())
                    $writerSettingsState.Current=$after
                    Assert-WriterStandbyScene
                    Write-Receipt (Join-Path $armDir 'STARTUP-SETTINGS.json') @{pid=$target.Id;birth=[string]$birth;
                        beforeSha256=$before.RawSha256;afterSha256=$after.RawSha256;policySha256=$after.PolicySha256;
                        beforeRevision=$before.Revision;afterRevision=$after.Revision}
                }elseif($autoForeground){Assert-Game -IdentityOnly;Assert-AutoCampaignScene -FocusDesktop}else{Assert-Game -Focus}
                $campaign.Stage="$stagePrefix capture"
                $profileArgs=if($PeakSweep){@{PeakSweep=$true}}else{@{FullDuration=$true}}
                $captureEvidence=$out
                $captureOutput=$armDir
                if($mouseSample){
                    $mouseReader=& $mouseReaderScript -TargetPid $target.Id -BirthFileTime $birth -Hold -SealedArm $sourceArm
                    if(!$mouseReader.ReadSample().Detail){throw 'Mouse diagnostic detail is off in the sealed arm'}
                    $profileArgs.MouseSampleReader=$mouseReader
                    # Replay while this builder-owned directory and its exact PDBs are still held.
                    $captureEvidence=Split-Path -Parent (Split-Path -Parent $sourceArm.Exe)
                    $captureOutput=Join-Path $captureEvidence ('Capture-'+(Split-Path -Leaf $armDir))
                }
                if($fixedBounds){
                    $captureEvidence=Split-Path -Parent (Split-Path -Parent $sourceArm.Exe)
                    $captureOutput=Join-Path $captureEvidence ('Capture-'+(Split-Path -Leaf $armDir))
                }
                $captureSeconds=10
                if($autoForeground){
                    $captureSeconds=20
                    $captureEvidence=Split-Path -Parent (Split-Path -Parent $sourceArm.Exe)
                    $captureOutput=Join-Path $captureEvidence ('Capture-'+(Split-Path -Leaf $armDir))
                    $frozenPlan=Join-Path $armDir 'FOCUS.json'
                    $armPlan=$fieldPlan.Clone();$armPlan.exeSha256=$sourceArm.ExeSha256
                    Write-Receipt $frozenPlan $armPlan
                    $profileArgs.AlternatingForegroundPlan=$frozenPlan
                }else{
                    $profileArgs.ExpectedForegroundProcessId=$GamePid
                    $profileArgs.ExpectedForegroundBirthFileTime=[string]$GameBirth
                }
                $saved=& $capture -Mode Capture @profileArgs -MaximumSeconds $captureSeconds -TargetProcessId $target.Id `
                    -ExpectedBirthFileTime ([string]$birth) -ExpectedIdentityPath $sealPath -ExpectedImagePath $image `
                    -EvidenceRoot $captureEvidence -OutputRoot $captureOutput -MinimumFreeGiB 50
                $receipt=$saved | ConvertFrom-Json
                if($receipt.status -cne 'ETL_SAVED_SOURCE_ANALYSIS_REQUIRED'){throw 'The recorder did not save a qualified arm'}
                if($writerStandbyGate){Assert-WriterStandbyScene}else{Assert-Game}
                if($autoForeground){Assert-AutoCampaignScene}
                Assert-IdleRecorder
                Write-Receipt (Join-Path $armDir 'ARM.json') @{status='CAPTURED';capture=$receipt.path;pid=$target.Id;birth=[string]$birth;candidate=$Candidate;launchMode=$launchMode}
            } finally {
                if($mouseReader){$mouseReader.Dispose()}
                if($target){
                    try { Stop-InstalledSlot $target.Id $birth } finally { $target.Dispose() }
                }
            }
        }
        if($inlineReplay){
            $campaign.Stage='post-capture symbol and scheduling replay'
            Assert-Slot $installed $initial.Original
            if($autoForeground){Assert-AutoCampaignScene;Save-AutoForegroundComparison $sealedPair $out $PeakReplayExe}
            else{Save-GameLinkPeakAnalysis $sealedPair $out $PeakReplayExe}
        }
    }
    if($PreparedRulesPair){& $usePair $prepared}
    else{& $builder -Candidate $Candidate @profileArgs0046 -BeforeArm {
        if($writerStandbyGate -or $autoForeground){Assert-Slot $installed $initial.Original}
        if($writerStandbyGate){Assert-WriterStandbyScene}else{Assert-Game -IdentityOnly}
    } -UsePair $usePair}
    $complete=$true
} catch {
    $campaign.Failure=$_.Exception.Message
    throw
} finally {
    $restored=$false
    try { Assert-Slot $installed $initial.Original; $restored=$true } catch { }
    $installState=if(!$campaign.Started){
        if($restored){'ORIGINAL_UNCHANGED_NO_QUIESCE'}else{'INSTALL_DRIFT_NO_QUIESCE'}
    }elseif($restored){'ORIGINAL_HASHES_VERIFIED_AFTER_QUIESCE'}else{'ORIGINAL_HASHES_NOT_VERIFIED_AFTER_QUIESCE'}
    $restarted=$false
    if($campaign.Started -and $restored -and !(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue)){
        Start-Process -FilePath $image -WorkingDirectory $installed
        $restarted=$true
    }
    Write-Receipt (Join-Path $out 'CAMPAIGN.json') @{complete=$complete;originalHashesRestored=$restored;originalRestartRequested=$restarted;
        gamePid=$GamePid;gameBirth=[string]$GameBirth;scope=$(if($StartupId){'five-second startup scheduling'}elseif($autoForeground){'alternating Auto game/desktop; held YMCC host'}elseif($PeakSweep){'steady-state scheduling; foreground sampled'}else{'steady-state host counters and CPU Samples, not startup'});sequence='AAABBA';
        persistedSettingsSha256=$(if($writerStandbyGate){$writerSettingsState.Initial.RawSha256}else{$autoSettingsHash});
        writerSettingsPolicySha256=$(if($writerStandbyGate){$writerSettingsState.Initial.PolicySha256});
        transientCaptures=$privateCaptures;candidateCpuAcceptance=$false;
        stage=$campaign.Stage;failure=$campaign.Failure;quiesceAttempted=$campaign.Started;installState=$installState;
        candidate=$Candidate;launchMode=$launchMode}
}
