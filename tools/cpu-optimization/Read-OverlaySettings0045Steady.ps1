#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$CampaignPath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
function Read-Json([string]$path){Get-Content -LiteralPath $path -Raw | ConvertFrom-Json}
$path=(Assert-OverlayOrdinaryPath $CampaignPath -Directory).FullName
$campaign=Read-Json (Join-Path $path 'CAMPAIGN.json')
if(!$campaign.complete -or !$campaign.originalHashesRestored -or $campaign.sequence -cne 'AAABBA'){
    throw 'Incomplete campaign or original slot not restored'
}
$candidate=if($campaign.PSObject.Properties['candidate']){$campaign.candidate}else{'OverlaySettings'}
if($candidate -cnotin @('OverlaySettings','GameLinkTracker')){throw 'Unknown steady candidate'}
$launchMode=if($candidate -ceq 'GameLinkTracker'){'minimized'}else{'default'}
$legacy=$candidate -ceq 'OverlaySettings' -and !$campaign.PSObject.Properties['launchMode']
if(!$legacy -and $campaign.launchMode -cne $launchMode){throw 'Unexpected steady campaign launch mode'}
$sequence='A','A','A','B','B','A'
$armHashes=@{}
$seenPids=[Collections.Generic.HashSet[string]]::new()
$runs=@(for($i=0;$i -lt $sequence.Count;$i++){
    $ordinal=$i+1
    $name=$sequence[$i]
    $armDir=Join-Path $path ('{0:D2}-{1}' -f $ordinal,$name)
    $expect=Read-Json (Join-Path $armDir 'EXPECTED.json')
    $armCandidate=if($expect.PSObject.Properties['candidate']){$expect.candidate}else{'OverlaySettings'}
    $arm=Read-Json (Join-Path $armDir 'ARM.json')
    if($legacy){
        if($expect.PSObject.Properties['launchMode'] -or $arm.PSObject.Properties['launchMode'] -or
            ($arm.PSObject.Properties['candidate'] -and $arm.candidate -cne $candidate)){throw "Mixed legacy arm receipts: $ordinal"}
    } elseif($expect.launchMode -cne $launchMode -or $arm.launchMode -cne $launchMode -or
        $expect.candidate -cne $candidate -or $arm.candidate -cne $candidate){throw "Arm launch or candidate mismatch: $ordinal"}
    $capture=(Assert-OverlayOrdinaryPath $arm.capture -Directory).FullName
    if((Split-Path -Parent $capture) -cne $armDir -or $arm.status -cne 'CAPTURED' -or
        $expect.ordinal -ne $ordinal -or $expect.arm -cne $name -or $armCandidate -cne $candidate -or
        $expect.gamePid -ne $campaign.gamePid -or $expect.gameBirth -cne $campaign.gameBirth -or
        !$seenPids.Add("$($arm.pid):$($arm.birth)")){throw "Invalid arm receipt: $ordinal"}
    $id=Read-Json (Join-Path $capture 'IDENTITY.json')
    $finish=Read-Json (Join-Path $capture 'CAPTURE.json')
    $focus=Read-Json (Join-Path $capture 'FOREGROUND-END.json')
    $stop=Read-Json (Join-Path $capture 'WPR-STOP.json')
    if($id.pid -ne $arm.pid -or $id.birthFileTime -cne $arm.birth -or $id.diskImageSha256 -ine $expect.exeSha256 -or
        $id.profileMode -cne 'Samples' -or $finish.reason -cne 'FIXED_DURATION' -or !$finish.finalHeldAliveVerified -or
        !$finish.finalHeldBirthVerified -or $finish.finalDiskImageSha256 -ine $expect.exeSha256 -or
        !$focus.matched -or $focus.pid -ne $campaign.gamePid -or !$stop.traceSaved -or $stop.exitCode -ne 0 -or
        $stop.sha256 -notmatch '^[0-9a-f]{64}$'){throw "Capture receipts disagree: $ordinal"}
    if(!$armHashes.ContainsKey($name)){$armHashes[$name]=$expect.exeSha256}
    if($armHashes[$name] -cne $expect.exeSha256){throw "Arm $name image drift"}
    $rows=@(Get-Content -LiteralPath (Join-Path $capture 'CPU.jsonl') | ForEach-Object { $_ | ConvertFrom-Json })
    if($rows.Count -lt 2){throw "No measurable counter interval: $ordinal"}
    $freq=[long]$rows[0].qpcFrequency
    if($freq -le 0){throw 'Missing counter frequency'}
    $clockGap=0.0
    $previous=$null
    for($j=0;$j -lt $rows.Count;$j++){
        $row=$rows[$j]
        if($row.sample -ne $j -or $row.pid -ne $arm.pid -or $row.birthFileTime -cne $arm.birth -or
            $row.qpcFrequency -ne $freq -or !$row.cpuCyclesKnown -or !$row.foreground.matched -or
            $row.foreground.pid -ne $campaign.gamePid){throw "Unqualified periodic row $ordinal/$j"}
        if($previous){
            if([long]$row.qpc -le [long]$previous.qpc -or [long]$row.cpu100ns -lt [long]$previous.cpu100ns -or
                [uint64]$row.cpuCycles -lt [uint64]$previous.cpuCycles){throw "Regressed counter in arm $ordinal"}
            $clockGap=[Math]::Max($clockGap,1000.0*([long]$row.qpc-[long]$previous.qpc)/$freq)
        }
        $previous=$row
    }
    $first=$rows[0]
    $last=$rows[-1]
    $elapsed=([long]$last.qpc-[long]$first.qpc)*1000.0/$freq
    $rejections=@(
        if($rows.Count -lt 35){'insufficient-periodic-samples'}
        if($elapsed -lt 9000 -or $elapsed -gt 10500){'counter-window-duration'}
        if($clockGap -gt 600){'counter-window-gap'}
    )
    $cpuMs=([long]$last.cpu100ns-[long]$first.cpu100ns)/10000.0
    $cycles=[uint64]$last.cpuCycles-[uint64]$first.cpuCycles
    $peak=$rows | Where-Object {$null -ne $_.cpuPercentMachine1s} | Sort-Object cpuPercentMachine1s -Descending | Select-Object -First 1
    [pscustomobject]@{ordinal=$ordinal;arm=$name;pid=$arm.pid;birth=$arm.birth;exeSha256=$expect.exeSha256;
        elapsedMs=$elapsed;cpuMs=$cpuMs;cpuMsPerSecond=$cpuMs*1000/$elapsed;cycles=[string]$cycles;
        cyclesPerSecond=$cycles*1000.0/$elapsed;peakMachinePercentApprox1s=$peak.cpuPercentMachine1s;
        peakWindowMs=$peak.windowMs;sampleCount=$rows.Count;maxGapMs=$clockGap;counterQualified=($rejections.Count -eq 0);
        counterRejections=$rejections;etlSha256=$stop.sha256;capture=$capture}
})
if($armHashes.A -ceq $armHashes.B){throw 'Arms unexpectedly share an image'}
$pairs=@(for($i=0;$i -lt $runs.Count;$i+=2){
    $left=$runs[$i]
    $right=$runs[$i+1]
    $qualified=$left.counterQualified -and $right.counterQualified
    [pscustomobject]@{order=$left.arm+$right.arm;counterQualified=$qualified;
        cpuRateRightOverLeft=if($qualified -and $left.cpuMsPerSecond -gt 0){$right.cpuMsPerSecond/$left.cpuMsPerSecond};
        cycleRateRightOverLeft=if($qualified -and $left.cyclesPerSecond -gt 0){$right.cyclesPerSecond/$left.cyclesPerSecond}}
})
$report=[pscustomobject]@{scope='held YMCC host counters; sampled foreground and approximate 1 s peaks';runs=$runs;pairs=$pairs;
    completeCounterComparison=(@($pairs | Where-Object {!$_.counterQualified}).Count -eq 0);
    stackAttribution='not performed by this reader';wholeTreePeakAcceptance=$false}
if(!$legacy){
    $report | Add-Member -NotePropertyMembers @{candidate=$candidate;launchMode=$launchMode}
}
$report | ConvertTo-Json -Depth 8
