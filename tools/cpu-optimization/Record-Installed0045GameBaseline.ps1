#requires -Version 7.4
[CmdletBinding()]
param(
    [ValidateSet('Check','Record','Launch')][string]$Mode = 'Check',
    [ValidatePattern('^StartupTrace-[a-f0-9]{12}$')][string]$RunId,
    [int]$GameId,
    [long]$GameBirth,
    [ValidateSet('RDR2','TaleOfWuxia','CK3')][string]$Game = 'RDR2'
)
$ErrorActionPreference = 'Stop'
$evidence = 'G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201'
$recorder = Join-Path $evidence 'Record-YmccStartup.ps1'
$expectedRecorder = '3C96FFA426181C0A928D862F217A6511A738E5291438E84305BA0F5BB7E12625'
$image = 'C:\SOFT\YeMan\YeManCC\YeManCC.exe'
$expectedImage = '9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
$expectedProfile = '45370614D9AE8DC8A2FD3C4CB71D7EA1A78FE7329143E261F3494BE1E9F180A7'
$expectedGamePath = @{
    RDR2 = 'D:\Game\Red Dead Redemption 2\RDR2.exe'
    TaleOfWuxia = 'D:\Game\xkfyz\wuxia.exe'
    CK3 = 'D:\Game\CK3\binaries\ck3.exe'
}[$Game]
$gameName = [IO.Path]::GetFileNameWithoutExtension($expectedGamePath)
$requireGameForeground = $Game -in 'TaleOfWuxia','CK3'
$elevated = ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$session = (Get-Process -Id $PID).SessionId
function Get-GameIdentity {
    $games = @(Get-Process -Name $gameName -ErrorAction SilentlyContinue)
    try {
        if ($games.Count -ne 1) { return }
        $p = $games[0]
        if ($p.SessionId -ne $session -or $p.Path -ine $expectedGamePath) { return }
        $null = $p.Handle
        if (!$p.HasExited) { @{pid=$p.Id; birth=[string]$p.StartTime.ToFileTimeUtc(); image=$p.Path; session=$p.SessionId} }
    } catch {
        if ($Mode -ne 'Check') { throw }
    } finally { foreach ($p in $games) { $p.Dispose() } }
}
function Assert-SameGame {
    $now = Get-GameIdentity
    if (!$now -or $now.pid -ne $GameId -or $now.birth -cne [string]$GameBirth) { throw "Expected $Game game instance is not present." }
}
function Assert-SceneIdentity($receipt) {
    if ($receipt.runId -cne $RunId -or $receipt.gamePid -ne $GameId -or
        $receipt.gameBirth -isnot [string] -or $receipt.gameBirth -cne [string]$GameBirth -or
        $receipt.gameImage -ine $expectedGamePath -or $null -eq $receipt.session -or $receipt.session -ne $session) {
        throw 'Record and Launch did not select the same game instance.'
    }
}
function Wait-GameForeground($ready) {
    if (!('YmccBaselineForeground' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class YmccBaselineForeground {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    public static uint Pid() {
        var window = GetForegroundWindow();
        return window != IntPtr.Zero && GetWindowThreadProcessId(window, out uint pid) != 0 &&
            GetForegroundWindow() == window ? pid : 0;
    }
}
'@
    }
    $freq = [Diagnostics.Stopwatch]::Frequency
    $now = [Diagnostics.Stopwatch]::GetTimestamp()
    if ($ready.runId -cne $RunId -or $ready.frequency -ne $freq -or $now -lt $ready.readyQpc -or $now -ge $ready.launchDeadlineQpc) {
        throw 'Recorder foreground wait has no valid deadline.'
    }
    $deadline = [math]::Min($ready.launchDeadlineQpc - 2*$freq, $now + 45*$freq)
    Write-Host "Switch back to $Game now. YMCC will only launch after the game owns the foreground."
    do {
        Assert-SameGame
        $sample = [Diagnostics.Stopwatch]::GetTimestamp()
        if ($sample -ge $deadline) { break }
        if ([YmccBaselineForeground]::Pid() -eq $GameId) { return $sample }
        Start-Sleep -Milliseconds 100
    } while ($true)
    throw "$Game never became the foreground before the launch deadline."
}
function Get-LaunchOverrides {
    $productOverrides = 'YEMAN_POWER_CONTROL_DIR','YEMAN_WEBVIEW_DATA_DIR','YEMAN_TRACE','YEMAN_ASYNC','YEMAN_POOL'
    foreach ($entry in [Environment]::GetEnvironmentVariables().GetEnumerator()) {
        if ($entry.Value -and ($entry.Key -in $productOverrides -or $entry.Key -like 'WEBVIEW2_*')) { $entry.Key }
    }
}
if ((Get-FileHash -LiteralPath $recorder).Hash -cne $expectedRecorder) { throw 'The pinned ordinary recorder changed.' }
if ((Get-FileHash -LiteralPath $image).Hash -cne $expectedImage) { throw 'The installed executable is not the pinned 0.0.45 export.' }
$gameIdentity = Get-GameIdentity
$occupied = @(Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue)
try { $occupiedIds = @(foreach ($p in $occupied) { $p.Id }) } finally { foreach ($p in $occupied) { $p.Dispose() } }
if ($Mode -eq 'Check') {
    $profile = $null
    $profileCheckError = $null
    if (!$elevated) {
        try {
            $profile = & $recorder -Mode Capture -ScheduleOnly -CheckOnly
            if ($profile.name -cne 'ControllerReplacement' -or $profile.profile.Hash -cne $expectedProfile -or $profile.wprIdle -ne $true) {
                throw 'Expected the pinned scheduling profile and a confirmed idle WPR.'
            }
        } catch {
            $profileCheckError = $_.Exception.Message
        }
    }
    $overrides = @(Get-LaunchOverrides | Sort-Object)
    $blockers = @(
        if ($elevated) { 'check-requires-normal-shell' }
        if ($profileCheckError) { 'recording-preflight-failed' }
        if (!$gameIdentity) { 'expected-game-instance-unavailable' }
        if ($occupiedIds.Count) { 'installed-slot-occupied' }
        if ($overrides.Count) { 'launch-overrides-present' }
    )
    [ordered]@{status='CHECK_ONLY'; profile=$profile; elevated=$elevated; game=$gameIdentity;
        installedSlotOccupiedBy=$occupiedIds; launchOverrides=$overrides;
        fieldReady=($blockers.Count -eq 0); blockers=$blockers; profileCheckError=$profileCheckError;
        installedSha256=$expectedImage; captureStarted=$false} | ConvertTo-Json -Depth 5
    return
}
if (!$RunId -or $GameId -le 0 -or $GameBirth -le 0) { throw 'Both shells need the same RunId, GameId and GameBirth from the current scene.' }
if (($Mode -eq 'Record') -ne $elevated) { throw 'Use an elevated shell for Record and a non-elevated shell for Launch.' }
if ($occupiedIds.Count) { throw 'Close the installed YMCC normally and wait for its recovery process to exit.' }
Assert-SameGame
$dir = Join-Path $evidence $RunId
$launchPath = Join-Path $dir 'LAUNCH.json'
$sceneLaunchPath = Join-Path $dir 'GAME-LAUNCH.json'
$sceneReadyPath = Join-Path $dir 'GAME-READY.json'
$readyPath = Join-Path $dir 'READY.json'
$requestedScene = [ordered]@{runId=$RunId; gamePid=$GameId; gameBirth=[string]$GameBirth; gameImage=$expectedGamePath; session=$session}
if ($Mode -eq 'Record') {
    $launchCommand = "& '{0}' -Mode Launch -RunId {1} -Game {2} -GameId {3} -GameBirth {4}" -f $PSCommandPath.Replace("'","''"),$RunId,$Game,$GameId,$GameBirth
    $ownsSceneReady = $false
    $sceneReadySha = $null
    try {
        & $recorder -Mode Record -RunId $RunId -ScheduleOnly -WindowSeconds 5 6>&1 | ForEach-Object {
            if ($_ -is [Management.Automation.InformationRecord]) {
                $message = [string]$_.MessageData
                if ($message.StartsWith('Run in NON-elevated PowerShell:', [StringComparison]::Ordinal)) {
                    Assert-SameGame
                    $requestedScene.readySha256 = (Get-FileHash -LiteralPath $readyPath).Hash
                    $stream = [IO.File]::Open($sceneReadyPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
                    $ownsSceneReady = $true
                    try { $stream.Write([Text.Encoding]::UTF8.GetBytes(($requestedScene | ConvertTo-Json -Compress))) }
                    finally { $stream.Dispose() }
                    $sceneReadySha = (Get-FileHash -LiteralPath $sceneReadyPath).Hash
                    Write-Host "Run in NON-elevated PowerShell: $launchCommand"
                } elseif ('PSHOST' -in $_.Tags) {
                    Write-Host $message
                } else { Write-Information -MessageData $_.MessageData -Tags $_.Tags }
            }
        }
    } finally {
        if ($ownsSceneReady) { Remove-Item -LiteralPath $sceneReadyPath }
    }
    $receipt = Get-Content -LiteralPath (Join-Path $dir 'RESULT.json') -Raw | ConvertFrom-Json
    if ($receipt.status -cne 'RECORDED_PENDING_REPLAY' -or $receipt.tempCleaned -ne $true -or
        $receipt.image.Hash -cne $expectedImage -or $receipt.scheduleOnly -ne $true -or $receipt.factoryTimeline -ne $false -or
        $receipt.profileName -cne 'ControllerReplacement' -or $receipt.profile.Hash -cne $expectedProfile -or
        $receipt.windowSeconds -ne 5 -or $receipt.runId -cne $RunId -or
        $receipt.wprStart.exit -ne 0 -or $receipt.wprStop.exit -ne 0) { throw 'Recording did not produce a qualified 0.0.45 baseline receipt.' }
    $anchor = Get-Content -LiteralPath (Join-Path $dir 'ANCHORS.json') -Raw | ConvertFrom-Json
    $launch = Get-Content -LiteralPath $launchPath -Raw | ConvertFrom-Json
    $sceneLaunch = Get-Content -LiteralPath $sceneLaunchPath -Raw | ConvertFrom-Json
    Assert-SceneIdentity $sceneLaunch
    if (!$sceneReadySha -or $sceneLaunch.sceneReadySha256 -cne $sceneReadySha -or
        $sceneLaunch.launchSha256 -cne (Get-FileHash -LiteralPath $launchPath).Hash) {
        throw 'Normal-user launch did not bind the same game instance.'
    }
    if ($requireGameForeground -and ($null -eq $sceneLaunch.gameForegroundQpc -or $sceneLaunch.gameForegroundQpc -le 0 -or
        $sceneLaunch.gameForegroundQpc -gt $launch.rootStartMin -or $launch.rootStartMin - $sceneLaunch.gameForegroundQpc -gt 2*$launch.frequency)) {
        throw 'Missing or stale game foreground observation before launch.'
    }
    $etl = Get-FileHash -LiteralPath (Join-Path $dir 'RUNTIME.etl')
    if ($etl.Hash -cne $receipt.etl.Hash -or $anchor.etlSha -cne $etl.Hash -or $anchor.windowKind -cne 'startup' -or
        $anchor.image -cne 'YeManCC.exe' -or $anchor.startupWidePeak -ne $true -or
        $launch.runId -cne $RunId -or $launch.imageSha -cne $expectedImage -or $launch.pid -le 0 -or
        $anchor.pid -ne $launch.pid -or $anchor.lo -ne $launch.rootStartMin -or $anchor.hi -ne $launch.hi -or
        $anchor.frequency -ne $receipt.frequency -or $launch.frequency -ne $receipt.frequency -or
        $anchor.hi - $anchor.lo -ne 5 * $receipt.frequency) { throw 'Installed baseline launch, trace or anchors do not agree.' }
} else {
    $overrides = @(Get-LaunchOverrides | Sort-Object)
    if ($overrides.Count) { throw "Unexpected inherited launch overrides: $($overrides -join ', ')" }
    $sceneReadyBytes = [IO.File]::ReadAllBytes($sceneReadyPath)
    $sceneReady = [Text.Encoding]::UTF8.GetString($sceneReadyBytes) | ConvertFrom-Json
    Assert-SceneIdentity $sceneReady
    if ($sceneReady.readySha256 -cne (Get-FileHash -LiteralPath $readyPath).Hash) { throw 'The game handoff points to a different recorder readiness receipt.' }
    Assert-SameGame
    $gameForegroundQpc = if ($requireGameForeground) { Wait-GameForeground (Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json) }
    & $recorder -Mode Launch -RunId $RunId
    Assert-SameGame
    [ordered]@{runId=$RunId; gamePid=$GameId; gameBirth=[string]$GameBirth; gameImage=$expectedGamePath;
        session=$session; launchSha256=(Get-FileHash -LiteralPath $launchPath).Hash;
        sceneReadySha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($sceneReadyBytes)); gameForegroundQpc=$gameForegroundQpc} |
        ConvertTo-Json | Out-File -LiteralPath $sceneLaunchPath -NoClobber -Encoding utf8
}
# A capture from a changed scene may be retained for diagnosis, not used as this baseline.
Assert-SameGame
if ($Mode -eq 'Record') {
    $pins = @(Get-FileHash -LiteralPath (Join-Path $dir 'RESULT.json'),(Join-Path $dir 'ANCHORS.json'),$launchPath,$sceneLaunchPath)
    [ordered]@{status='INSTALLED_BASELINE_PENDING_REPLAY'; runId=$RunId; installedSha256=$expectedImage;
        gamePid=$GameId; gameBirth=[string]$GameBirth; gameImage=$expectedGamePath; session=$session;
        gameIdentityCheckedAtBothEnds=$true; runtimeEtl=$etl; checkedFiles=$pins; productImprovementProven=$false} |
        ConvertTo-Json -Depth 5 | Out-File -LiteralPath (Join-Path $dir 'BASELINE-SCENE.json') -NoClobber -Encoding utf8
    $dir
}
