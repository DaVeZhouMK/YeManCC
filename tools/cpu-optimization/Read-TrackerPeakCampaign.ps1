#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$CampaignPath,[Parameter(Mandatory)][string]$ReplayRoot, [switch]$RecoverReplyScheduling)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
. (Join-Path $PSScriptRoot 'PeakSweepForeground.ps1')
function Read-Json([string]$path){
    Get-Content -LiteralPath (Assert-OverlayOrdinaryPath $path).FullName -Raw | ConvertFrom-Json -AsHashtable -DateKind String
}
$root=(Assert-OverlayOrdinaryPath $CampaignPath -Directory).FullName
$replays=(Assert-OverlayOrdinaryPath $ReplayRoot -Directory).FullName
$c=Read-Json (Join-Path $root 'CAMPAIGN.json')
$freshProjection=$c.candidate -ceq 'GameLinkFreshProjection'
$replyMove=$c.candidate -ceq 'GameLinkReplyMove'
$packet=$c.candidate -ceq 'GameLinkPacket'
$rulesDedup=$c.candidate -ceq 'GameRulesDedup'
$campaignPrefix=if($rulesDedup){'GameRulesDedupPeak'}elseif($freshProjection){'TrackerFreshPeak'}elseif($packet){'GameLinkPacketPeak'}elseif($replyMove){'GameLinkReplyPeak'}else{'TrackerPeak'}
$recoveredScheduling=$RecoverReplyScheduling -and $replyMove -and !$c.complete -and
    $c.stage -ceq 'post-capture symbol and scheduling replay' -and $c.failure -ceq 'Symbol binding mismatch: 01-A'
if($RecoverReplyScheduling -and !$recoveredScheduling){throw 'Expected the recorded reply symbol binding failure'}
if((Split-Path -Leaf $root) -cnotmatch "^${campaignPrefix}-[0-9a-f]{12}$" -or (!$c.complete -and !$recoveredScheduling) -or !$c.originalHashesRestored -or
    $c.candidate -cnotin @('GameLinkTracker','GameLinkFreshProjection','GameLinkReplyMove','GameLinkPacket','GameRulesDedup') -or $c.launchMode -cne 'minimized' -or $c.sequence -cne 'AAABBA' -or
    $c.scope -cne 'steady-state scheduling; foreground sampled'){throw 'Expected a complete restored Tracker scheduling campaign'}
$profiles=[Collections.Generic.HashSet[string]]::new()
$processes=[Collections.Generic.HashSet[string]]::new()
$traces=[Collections.Generic.HashSet[string]]::new()
$seals=@{}
$freshRoutes=@{}
$replyHeaders=@{}
$sharedHeaders=$null
$previousEnd=[datetimeoffset]::MinValue
$runs=@(for($i=0;$i -lt $c.sequence.Length;$i++){
    $ordinal=$i+1
    $name=[string]$c.sequence[$i]
    $key='{0:D2}-{1}' -f $ordinal,$name
    $armDir=(Assert-OverlayOrdinaryPath (Join-Path $root $key) -Directory).FullName
    $expected=Read-Json (Join-Path $armDir 'EXPECTED.json')
    $arm=Read-Json (Join-Path $armDir 'ARM.json')
    $capture=(Assert-OverlayOrdinaryPath $arm.capture -Directory).FullName
    if((Split-Path -Parent $capture) -cne $armDir -or (Split-Path -Leaf $capture) -cnotmatch '^\d{8}T\d{9}Z-[0-9a-f]{8}$' -or
        $expected.arm -cne $name -or $expected.ordinal -ne $ordinal -or $expected.gamePid -ne $c.gamePid -or $expected.gameBirth -cne $c.gameBirth -or
        $expected.launchMode -cne $c.launchMode -or $arm.launchMode -cne $c.launchMode -or $expected.candidate -cne $c.candidate -or
        $arm.candidate -cne $c.candidate -or $expected.captureProfile -cne 'Scheduling' -or !$expected.launchedElevated -or
        $arm.status -cne 'CAPTURED' -or !$processes.Add("$($arm.pid):$($arm.birth)")){throw "Invalid arm: $key"}
    $sourceFields=if($freshProjection){
        [ordered]@{freshRouteHeaderSha256=$expected.freshRouteHeaderSha256;sharedParserHeaderSha256=$expected.sharedParserHeaderSha256;
            sharedTrackingHeaderSha256=$expected.sharedTrackingHeaderSha256}
    }elseif($rulesDedup){
        [ordered]@{rulesMainSha256=$expected.rulesMainSha256;rulesRecoverySha256=$expected.rulesRecoverySha256;rulesLinkSha256=$expected.rulesLinkSha256}
    }elseif($packet){
        [ordered]@{packetHeaderSha256=$expected.packetHeaderSha256}
    }elseif($replyMove){
        [ordered]@{replyHeaderSha256=$expected.replyHeaderSha256}
    }else{
        [ordered]@{trackerCaptureHeaderSha256=$expected.trackerCaptureHeaderSha256;trackerBindingHeaderSha256=$expected.trackerBindingHeaderSha256}
    }
    $seal=@($expected.exeSha256,$expected.nativeBuildId,$expected.identitySha256)+@($sourceFields.Values)
    if(@($seal | Where-Object {$_ -notmatch '^[0-9a-f]{64}$'}).Count){throw "Missing seal: $key"}
    if($rulesDedup){
        $rulePins=if($name -ceq 'A'){
            'BA3A900F5D318712D2C81704F458672D98429CB23F3FB020F6A1122D36D57CAD:6B8E5A1739405BA56B37E5B9454E86F2BD674177FF542205219E8F80BFF962B4:F4E9F637D39AA9AB83CA3B675D05525FAA07CE469921718C7272466DFA917D9E'
        }else{
            'D866A29EBF5E24FA2ADF4650C162305831EFEA34437FD9E5FD786D8C11A67827:386EE692368E9B660E36B0BFAC01F33773D8CD2A20EFBAE846113C28D44E28FF:D8477D5B1AFDDA114B330535E577F1F231BB90CEAF016B4DEB0FD3EA7D610F6B'
        }
        if(($sourceFields.Values -join ':') -cne $rulePins){throw "Unexpected game-rule sources: $key"}
    }
    if($packet){
        $packetPin=if($name -ceq 'A'){'42F8D31BF2861B400D9374A5822859F9D93A6B07804EED50DA1DA2C8561DE45C'}else{'A53884F4E14C0C3E847EF2F9E73896355012CDFE7532B04057AE122B28B3CF02'}
        if($expected.packetHeaderSha256 -cne $packetPin){throw "Unexpected packet header: $key"}
    }
    if($seals.ContainsKey($name) -and $seals[$name] -cne ($seal -join ':')){throw "Source or binary drift: $key"}
    $seals[$name]=$seal -join ':'
    if($freshProjection){
        $shared="$($expected.sharedParserHeaderSha256):$($expected.sharedTrackingHeaderSha256)"
        if($sharedHeaders -and $sharedHeaders -cne $shared){throw "Shared Tracker input drift: $key"}
        $sharedHeaders=$shared
        $freshRoutes[$name]=$expected.freshRouteHeaderSha256
        if($freshRoutes.Count -eq 2 -and $freshRoutes.A -ceq $freshRoutes.B){throw 'Fresh route headers must differ between A and B'}
    }
    if($replyMove){
        $replyHeaders[$name]=$expected.replyHeaderSha256
        if($replyHeaders.Count -eq 2 -and $replyHeaders.A -ceq $replyHeaders.B){throw 'Reply headers must differ between A and B'}
    }
    $id=Read-Json (Join-Path $capture 'IDENTITY.json')
    $window=Read-Json (Join-Path $capture 'PEAK-SWEEP-WINDOW.json')
    $stop=Read-Json (Join-Path $capture 'WPR-STOP.json')
    $fg=Read-ForegroundQualification $id $window $capture
    $result=Read-Json (Join-Path (Join-Path $replays $key) 'PEAKS.json')
    $p=$result.report
    $etl=(Assert-OverlayOrdinaryPath (Join-Path $capture 'YMCC-CPU.etl')).FullName
    if(!$fg -or $fg.pid -ne $c.gamePid -or $fg.birth -cne $c.gameBirth -or $id.profile -cne 'YmccCpuScheduling.Verbose.File' -or
        !$id.peakSweep -or $id.profileSha256 -notmatch '^[0-9a-f]{64}$' -or $id.pid -ne $arm.pid -or $id.birthFileTime -cne $arm.birth -or
        !$window.heldAlive -or $window.pid -ne $id.pid -or $window.birthFileTime -cne $id.birthFileTime -or
        $id.diskImageSha256 -ine $expected.exeSha256 -or $window.diskImageSha256 -cne $id.diskImageSha256 -or
        !$stop.traceSaved -or $null -eq $stop.exitCode -or $stop.exitCode -ne 0 -or $stop.failure -or $stop.scratchCleanupError -or
        $stop.onlyOwnInstanceStopped -cne $id.instanceName -or $stop.path -ine $etl -or $result.etl -ine $etl -or $result.eventsLost -ne 0 -or
        $result.sha256 -cne $stop.sha256 -or (Get-FileHash -LiteralPath $etl).Hash -ine $result.sha256 -or !$traces.Add($result.sha256) -or
        $p.beginUtc -cne $window.beginUtc -or $p.endUtc -cne $window.endUtc -or $p.targetPid -ne $arm.pid -or
        [datetimeoffset]$window.beginUtc -lt $previousEnd -or
        $p.status -cnotin @('COMPLETE_SCHEDULER_INTERVAL','PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY')){throw "Trace, identity or window mismatch: $key"}
    $previousEnd=[datetimeoffset]$window.endUtc
    $null=$profiles.Add($id.profileSha256)
    $bounds=@($p.hostPeakBounds)
    if($p.hostPeakBoundsStatus -cne 'LOWER_KNOWN_HOST_UPPER_ALL_UNRESOLVED' -or ($bounds.windowMs -join ',') -cne '10,25,100,250'){
        throw "Missing host peak bounds: $key"
    }
    foreach($b in $bounds){
        if($null -eq $b.lowerScheduledMs -or $null -eq $b.upperScheduledMs -or $b.lowerScheduledMs -lt 0 -or
            $b.upperScheduledMs -lt $b.lowerScheduledMs -or $b.upperScheduledMs -gt $b.windowMs*$p.logicalProcessors){throw "Invalid host bounds: $key"}
    }
    $entry=[ordered]@{arm=$name; key=$key; pid=$arm.pid; birth=$arm.birth; foreground=$fg; traceSha256=$result.sha256;
        imageSha256=$expected.exeSha256}
    foreach($field in $sourceFields.Keys){$entry[$field]=$sourceFields[$field]}
    $entry.status=$p.status
    $entry.unboundCpuMs=$p.unboundCpuMs
    $entry.unobservedCpuMs=$p.unobservedCpuMs
    $entry.hostPeakBounds=$bounds
    $entry
})
if($profiles.Count -ne 1 -or $runs[0].imageSha256 -ceq $runs[3].imageSha256 -or $seals.A -ceq $seals.B){throw 'Expected matched profile and distinct A/B seals'}
$pairs=@(for($i=0;$i -lt $runs.Count;$i+=2){
    $left=$runs[$i]
    $right=$runs[$i+1]
    $order=$left.arm+$right.arm
    if($order -ceq 'BA'){$left,$right=$right,$left}
    [ordered]@{order=$order;reference=$left.key;comparison=$right.key;hostPeakDelta=@(for($j=0;$j -lt 4;$j++){
        $a=$left.hostPeakBounds[$j];$b=$right.hostPeakBounds[$j]
        [ordered]@{windowMs=$a.windowMs;lowerDeltaMs=$b.lowerScheduledMs-$a.upperScheduledMs;upperDeltaMs=$b.upperScheduledMs-$a.lowerScheduledMs}
    })}
})
[ordered]@{scope='observed held YMCC host; CK3 foreground sampled';runs=$runs;pairs=$pairs;recoveredScheduling=[bool]$recoveredScheduling;wholeTreePeakAcceptance=$false;
    note='Delta is comparison minus reference: B minus A for both AB and BA. Crossing zero includes no change. Does not account for between-run variance or establish Tracker linkage.'} | ConvertTo-Json -Depth 9
