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
    [ValidatePattern('^OverlayStartup-[0-9a-f]{12}$')][string]$StartupId,
    [ValidateSet('OverlaySettings','GameLinkTracker','GameLinkFreshProjection','GameLinkReplyMove','GameLinkPacket','GameRulesDedup','MouseSampleCommit')][string]$Candidate='OverlaySettings'
)
$ErrorActionPreference='Stop'
if($StartupId -and $Candidate -ne 'OverlaySettings'){throw 'Tracker is admitted only for steady measurements'}
$freshProjection=$Candidate -eq 'GameLinkFreshProjection'
$replyMove=$Candidate -eq 'GameLinkReplyMove'
$packet=$Candidate -eq 'GameLinkPacket'
$rulesDedup=$Candidate -eq 'GameRulesDedup'
$mouseSample=$Candidate -eq 'MouseSampleCommit'
$inlineReplay=$replyMove -or $packet -or $rulesDedup -or $mouseSample
if(($freshProjection -or $inlineReplay) -and !$PeakSweep){throw 'This candidate requires scheduling measurements'}
if($PeakSweep -and ($StartupId -or $Candidate -eq 'OverlaySettings')){throw 'PeakSweep is admitted only for Tracker steady measurements'}
$captureProfile=if($PeakSweep){'Scheduling'}else{'Samples'}
$launchMode=if($StartupId){'startup-recorder'}elseif($Candidate -ne 'OverlaySettings'){'minimized'}else{'default'}
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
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

function Assert-IdleRecorder {
    $status=@(& $wpr -status)
    if($LASTEXITCODE -ne 0 -or $status -cnotcontains 'WPR is not recording'){throw 'WPR is not confirmed idle'}
}

function Stop-InstalledSlot([int]$ExpectedHost,[long]$ExpectedBirth){
    $processes=@(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue)
    try {
        $hosts=@($processes | Where-Object ProcessName -eq 'YeManCC')
        $services=@($processes | Where-Object ProcessName -eq 'YeManRecoveryService')
        if($hosts.Count -gt 1 -or $services.Count -gt 1){throw 'More than one YMCC or recovery process'}
        foreach($p in $processes){
            $null=$p.Handle
            if($p.Path -ine (Join-Path $installed ($p.ProcessName+'.exe')) -or $p.SessionId -ne $session){
                throw "Unverified process in YMCC slot: $($p.Id)"
            }
            if($ExpectedHost -and $p.ProcessName -eq 'YeManCC' -and
                ($p.Id -ne $ExpectedHost -or $p.StartTime.ToFileTimeUtc() -ne $ExpectedBirth)){throw 'YMCC was replaced during the arm'}
            if($ExpectedBirth -and $p.ProcessName -eq 'YeManRecoveryService' -and $p.StartTime.ToFileTimeUtc() -lt $ExpectedBirth){
                throw 'Recovery process predates this arm'
            }
        }
        foreach($p in ($processes | Sort-Object { $_.ProcessName -ne 'YeManRecoveryService' })){
            if(!$p.HasExited){
                $p.Kill()
                if(!$p.WaitForExit(8000)){throw "Process $($p.Id) did not exit"}
            }
        }
        if(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue){throw 'YMCC slot is still occupied'}
    } finally { foreach($p in $processes){$p.Dispose()} }
}

function Write-Receipt([string]$path,$value){
    $value | ConvertTo-Json -Depth 8 | Out-File -LiteralPath $path -NoClobber -Encoding utf8
}

function Save-GameLinkPeakAnalysis($pair,[string]$campaignPath,[string]$replayTool){
    # Both arm EXEs/PDBs are still held in build scratch. Replay only after
    # all six recordings, so analysis cannot load the machine between arms.
    $replayRoot=(Split-Path -Parent (Split-Path -Parent $pair.A.Exe))
    $resolver=Join-Path $PSScriptRoot 'Resolve-OverlaySteadySymbols.ps1'
    foreach($ordinal in 1..6){
        $name=[string]'AAABBA'[$ordinal-1]
        $key='{0:D2}-{1}' -f $ordinal,$name
        $dir=Join-Path $campaignPath $key
        $arm=Get-Content -LiteralPath (Join-Path $dir 'ARM.json') -Raw | ConvertFrom-Json
        $temp=Join-Path $replayRoot ('Replay-'+$key)
        $null=& $replayTool --peak-sweep $arm.capture $temp
        if($LASTEXITCODE){throw "Scheduling replay failed: $key"}
        $result=Get-Content -LiteralPath (Join-Path $temp 'PEAKS.json') -Raw | ConvertFrom-Json -AsHashtable -DateKind String
        $stop=Get-Content -LiteralPath (Join-Path $arm.capture 'WPR-STOP.json') -Raw | ConvertFrom-Json
        if($result.eventsLost -ne 0 -or $result.sha256 -cne $stop.sha256 -or $result.report.targetPid -ne $arm.pid){throw "Scheduling replay mismatch: $key"}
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
        Write-Receipt (Join-Path $dir 'PEAK-SYMBOLS.json') @{traceSha256=$result.sha256;imageSha256=$pair[$name].ExeSha256;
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
        # Persist only the fields consumed by the campaign reader, not raw stack JSON.
        $summary=[ordered]@{etl=$result.etl;sha256=$result.sha256;eventsLost=$result.eventsLost;report=[ordered]@{}}
        foreach($field in 'beginUtc','endUtc','targetPid','status','hostPeakBounds','hostPeakBoundsStatus','logicalProcessors','unboundCpuMs','unobservedCpuMs'){
            $summary.report[$field]=$result.report[$field]
        }
        Write-Receipt (Join-Path $dir 'PEAKS.json') $summary
    }
}

if($inlineReplay){
    if(!$PeakReplayExe){throw 'Campaign requires the verified local scheduling replay tool'}
    $PeakReplayExe=(Assert-OverlayOrdinaryPath $PeakReplayExe).FullName
    if((Get-FileHash -LiteralPath $PeakReplayExe).Hash -cne '0B5D5F7744B09D426A50457D7BDB77E181934238C6ACB3BF6B4D3EE11932DF61'){
        throw 'Unverified scheduling replay tool'
    }
}elseif($PeakReplayExe){throw 'PeakReplayExe applies only to campaigns with inline replay'}
$initial=& $slotRunner -CheckOnly
if($mouseSample){Assert-Game -IdentityOnly}else{Assert-Game}
Assert-IdleRecorder
$pins=& $builder -CheckOnly -Candidate $Candidate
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
        Slot=$initial;Build=$pins;WprIdle=$true;Candidate=$Candidate;LaunchMode=$launchMode;CaptureProfile=$captureProfile}
    return
}
if(!$admin){throw 'Run the steady campaign in an elevated shell'}
if($mouseSample){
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
    $prefix=if($mouseSample){'MouseSamplePeak-'}elseif($rulesDedup){'GameRulesDedupPeak-'}elseif($freshProjection){'TrackerFreshPeak-'}elseif($packet){'GameLinkPacketPeak-'}elseif($replyMove){'GameLinkReplyPeak-'}elseif($PeakSweep){'TrackerPeak-'}elseif($Candidate -eq 'GameLinkTracker'){'TrackerSteady-'}else{'OverlaySteady-'}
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
        Assert-IdleRecorder
        Assert-Game -Focus
        $campaign.Started=$true
        $campaign.Stage='quiesce installed slot'
        Stop-InstalledSlot 0 0
        $campaign.Stage='slot transaction'
        & $slotRunner -Pair $sealedPair -CaptureArm {
            param($arm)
            $stagePrefix="arm $($arm.Ordinal)-$($arm.Arm)"
            $campaign.Stage="$stagePrefix pre-launch scene check"
            Assert-IdleRecorder
            Assert-Game -Focus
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
                $launchArgs=@{}
                if($launchMode -ceq 'minimized'){$launchArgs.ArgumentList='--minimized'}
                $target=Start-Process -FilePath $image -WorkingDirectory $installed -PassThru @launchArgs
                $null=$target.Handle
                $birth=$target.StartTime.ToFileTimeUtc()
                Start-Sleep -Seconds 20
                $campaign.Stage="$stagePrefix post-launch scene check"
                Assert-Game -Focus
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
                $saved=& $capture -Mode Capture @profileArgs -MaximumSeconds 10 -TargetProcessId $target.Id `
                    -ExpectedBirthFileTime ([string]$birth) -ExpectedIdentityPath $sealPath -ExpectedImagePath $image `
                    -ExpectedForegroundProcessId $GamePid -ExpectedForegroundBirthFileTime ([string]$GameBirth) `
                    -EvidenceRoot $captureEvidence -OutputRoot $captureOutput -MinimumFreeGiB 50
                $receipt=$saved | ConvertFrom-Json
                if($receipt.status -cne 'ETL_SAVED_SOURCE_ANALYSIS_REQUIRED'){throw 'The recorder did not save a qualified arm'}
                if($mouseSample){
                    $window=Get-Content -LiteralPath (Join-Path $receipt.path 'PEAK-SWEEP-WINDOW.json') -Raw | ConvertFrom-Json -AsHashtable
                    Write-Receipt (Join-Path $armDir 'MOUSE-EXPOSURE.json') $window
                }
                Assert-Game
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
            Save-GameLinkPeakAnalysis $sealedPair $out $PeakReplayExe
        }
    }
    if($PreparedRulesPair){& $usePair $prepared}
    else{& $builder -Candidate $Candidate -BeforeArm { Assert-Game -IdentityOnly } -UsePair $usePair}
    $complete=$true
} catch {
    $campaign.Failure=$_.Exception.Message
    throw
} finally {
    $restored=$false
    try { Assert-Slot $installed $initial.Original; $restored=$true } catch { }
    $restarted=$false
    if($campaign.Started -and $restored -and !(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue)){
        Start-Process -FilePath $image -WorkingDirectory $installed
        $restarted=$true
    }
    Write-Receipt (Join-Path $out 'CAMPAIGN.json') @{complete=$complete;originalHashesRestored=$restored;originalRestartRequested=$restarted;
        gamePid=$GamePid;gameBirth=[string]$GameBirth;scope=$(if($StartupId){'five-second startup scheduling'}elseif($PeakSweep){'steady-state scheduling; foreground sampled'}else{'steady-state host counters and CPU Samples, not startup'});sequence='AAABBA';
        transientCaptures=$mouseSample;candidateCpuAcceptance=$false;
        stage=$campaign.Stage;failure=$campaign.Failure;quiesceAttempted=$campaign.Started;candidate=$Candidate;launchMode=$launchMode}
}
