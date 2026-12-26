[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [Parameter(Mandatory)][string]$VerifiedPackage
)
$ErrorActionPreference='Stop'
$workspace='G:\YeManCC-Work'
if(!$PSBoundParameters.ContainsKey('OutputDirectory')){
    . (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
    $packageInput=(Resolve-Path -LiteralPath $VerifiedPackage).ProviderPath
    $entryScript=$PSCommandPath
    Invoke-YmccWorkspaceFixture -Prefix 'win5-mouse' -ToolsDirectory $PSScriptRoot -SingleScratch -Action {
        param($scratch)
        & $entryScript -VerifiedPackage $packageInput -OutputDirectory (Join-Path $scratch 'session')
    }
    return
}
if([string]::IsNullOrWhiteSpace($OutputDirectory)){throw 'OutputDirectory must not be empty.'}
$OutputDirectory=[IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($OutputDirectory,(Get-Location).ProviderPath))
if(!$OutputDirectory.StartsWith($workspace+'\',[StringComparison]::OrdinalIgnoreCase) -or
    $OutputDirectory.Substring($workspace.Length+1) -match '[:*?\[\]]|[ .](?:\\|$)'){
    throw 'OutputDirectory must be a new directory under G:\YeManCC-Work.'
}
function Assert-PlainOutputPath {
    param([IO.FileSystemInfo]$Item)
    for($dir=$Item;$null -ne $dir;$dir=$dir.Parent){
        if($dir -isnot [IO.DirectoryInfo] -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){
            throw "Output paths must use plain directories: $($dir.FullName)"
        }
    }
}
$parent=Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($OutputDirectory)) -Force
Assert-PlainOutputPath $parent
if(Test-Path -LiteralPath $OutputDirectory){throw "Output directory already exists; inspect it before retrying: $OutputDirectory"}
$null=New-Item -ItemType Directory -Path $OutputDirectory
$oldTemp=$env:TEMP
$oldTmp=$env:TMP
try {
$temp=Join-Path $OutputDirectory 'tmp'
$null=New-Item -ItemType Directory -Path $temp
$env:TEMP=$temp
$env:TMP=$temp
$shell=(Get-Process -Id $PID).Path
$subject=Join-Path $PSScriptRoot 'Win5MouseIsolationSession.ps1'
$crossings=Join-Path $OutputDirectory 'crossings'
& (Join-Path $PSScriptRoot 'win5_mouse_crossing_reader_selftest.ps1') -OutputDirectory $crossings
$package=Join-Path $OutputDirectory 'package'
$offline=Join-Path $package 'Offline'
$crossing=Join-Path $offline 'Crossing'
$null=New-Item -ItemType Directory -Path $crossing -Force
if([IO.Path]::GetFullPath($VerifiedPackage,(Get-Location).ProviderPath) -ieq (Join-Path $workspace '模拟夹具-唯一保留\恢复.zip')){
    $archive=Get-Item -LiteralPath $VerifiedPackage -Force
    Assert-PlainOutputPath $archive.Directory
    if(($archive.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $archive.Length -gt 16MB){throw 'Unsafe recovery archive'}
    $source=& (Join-Path $PSScriptRoot 'fixtures/open_recovery_zip.ps1') $archive.FullName
    try{
        $member='Deliverables/YMCC-Win5-MouseReturn-Diagnostic-20261206/Offline/Read-Win5MouseLog.ps1'
        $entries=@($source.Entries | Where-Object FullName -CEQ $member)
        if($entries.Count -ne 1 -or $entries[0].Length -ne 7120){throw 'Missing or invalid Win5 reader'}
        $data=[byte[]]::new(7120)
        $stream=$entries[0].Open()
        try{
            $stream.ReadExactly($data,0,$data.Length)
            if($stream.ReadByte() -ne -1 -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($data)) -cne
                '84EB7400ED72EDD00B24A7B0299A31D5D398A2C53DDE9F104E4B4D77C838EAB9'){throw 'Win5 reader identity changed'}
        }finally{$stream.Dispose()}
    }finally{$source.Dispose()}
    $target=[IO.File]::Open((Join-Path $offline 'Read-Win5MouseLog.ps1'),'CreateNew','Write','None')
    try{$target.Write($data)}finally{$target.Dispose()}
}else{
    Copy-Item -LiteralPath (Join-Path $VerifiedPackage 'Offline/Read-Win5MouseLog.ps1') -Destination $offline
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Read-Win5MouseCrossing.ps1') -Destination $crossing
$build='a'*64
$hash='B'*64
$commit='c'*40
$birth='134408771825053996'
@{status='LOCAL_TEST_EXPORT_VERIFIED';nativeBuildId=$build;commit=$commit;archiveFiles=@{'YeManCC.exe'=@{sha256=$hash}}} |
    ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $package 'PACKAGE-READBACK.json') -Encoding UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Add-Text($Zip,[string]$Entry,[string]$Value){
    $writer=[IO.StreamWriter]::new($Zip.CreateEntry($Entry).Open())
    try {$writer.WriteLine($Value)} finally {$writer.Dispose()}
}
function Write-Log([string]$Path,$Case){
    $utcBase=[datetime]::new(2026,12,5,10,0,0,[DateTimeKind]::Utc)
    $time=$utcBase.AddHours(8).AddMilliseconds($Case.rowTick ?? 14000).ToString('yyyy-MM-ddTHH:mm:ss.fff')
    $row=@{pid=800;writerProcessCreation100ns=$birth;event='mouse-mode-context';time=$time;backend='ymcc';mode='auto';
        stateKnown=$true;on=!$Case.off;desktopIsolationTrialSupported=$true;desktopIsolationRequestInput=2;sequence=6}
    if($Case.off){$row.desktopIsolationRequestInput=0}
    if($Case.unclaimed){$row.desktopIsolationRequestInput=1}
    $rows=@(
        $row
        if($Case.desktopOffTick){
            $paused=$row.Clone();$paused.sequence=10;$paused.on=$false;$paused.desktopIsolationRequestInput=0
            $paused.mode=$Case.desktopOffMode ?? 'auto'
            $paused.policyReason='ymcc_foreground_paused'
            $paused.time=$utcBase.AddHours(8).AddMilliseconds($Case.desktopOffTick).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            $paused
        }
        if($Case.desktopOnTick){
            $resumed=$row.Clone();$resumed.sequence=11
            if($Case.otherBackend){$resumed.backend='joyxoff';$resumed.desktopIsolationRequestInput=0}
            $resumed.time=$utcBase.AddHours(8).AddMilliseconds($Case.desktopOnTick).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            $resumed
        }
        if($Case.game){
            $yield=$row.Clone();$yield.sequence=7;$yield.on=$false;$yield.desktopIsolationRequestInput=0
            $yield.policyReason=$Case.gameReason ?? 'game_foreground'
            $yield.time=$utcBase.AddHours(8).AddMilliseconds($Case.gameTick ?? 18800).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            $yield
            $return=$row.Clone();$return.sequence=8
            $return.time=$utcBase.AddHours(8).AddMilliseconds(22200).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            $return
        }
        if($Case.extraProviderTick){
            $extraProvider=$row.Clone();$extraProvider.sequence=12
            $extraProvider.time=$utcBase.AddHours(8).AddMilliseconds($Case.extraProviderTick).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            switch($Case.extraProviderKind){
                'off' {$extraProvider.mode='off';$extraProvider.on=$false;$extraProvider.desktopIsolationRequestInput=0}
                'joyxoff' {$extraProvider.backend='joyxoff';$extraProvider.desktopIsolationRequestInput=0}
                'unknown' {$extraProvider.stateKnown=$false}
                'unclaimed' {$extraProvider.desktopIsolationRequestInput=1}
            }
            $extraProvider
        }
        if($Case.handoff -and !$Case.noJoyRow){
            $joy=$row.Clone();$joy.sequence=7;$joy.backend='joyxoff';$joy.desktopIsolationRequestInput=0
            $joy.time=$utcBase.AddHours(8).AddMilliseconds(24100).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            $joy
        }
        if($Case.lease){
            $on=@{event='native-foreground-isolation';pid=800;writerProcessCreation100ns=$birth;family='gpd';desktopMouse=$true;
                desktopMouseBackend='ymcc';edge=45;producerPowerGeneration=12;powerGeneration=12;sourceRoot='USB\VID_1\ROOT';
                ownedPaths=@('HID\A\1','USB\VID_1\ROOT');phase='config-cycle-accepted';cycleAccepted=$true;
                time=$utcBase.AddHours(8).AddMilliseconds($Case.firstHideTick ?? 13000).ToString('yyyy-MM-ddTHH:mm:ss.fff');
                hiddenConfigurationEvidence=@{schema=1;snapshotRead=$true;selectedConfiguration='hidden-from-unlisted-readers'}}
            $on
            $off=$on.Clone();$off.phase='config-returned';$off.configurationReturned=$true
            $off.time=$utcBase.AddHours(8).AddMilliseconds($Case.leaseTick ?? 18900).ToString('yyyy-MM-ddTHH:mm:ss.fff')
            $off.returnConfigurationEvidence=@{schema=1;snapshotRead=$true;selectedPathsComplete=$true;
                selectedConfiguration='no-filter-for-selected-paths';ownedEntriesCurrentlyAbsent='yes'}
            if($Case.wrongPath){$off.ownedPaths=@('HID\A\11','USB\VID_1\ROOT')}
            if($Case.wrongRoot){$off.sourceRoot='USB\VID_1\DIFFERENT'}
            if($Case.wrongPower){$off.producerPowerGeneration=13;$off.powerGeneration=13}
            if($Case.wrongEdge){$off.edge=46}
            if($Case.wrongWriter){$off.writerProcessCreation100ns='134408771825053997'}
            if($Case.noReadback){$off.returnConfigurationEvidence.snapshotRead=$false}
            $off
            if($Case.ambiguous){$on2=$on.Clone();$on2.edge=50;$on2}
            if($Case.roundTrip){
                $again=$on.Clone();$again.edge=$Case.secondEdge ?? 49
                $again.time=$utcBase.AddHours(8).AddMilliseconds($Case.reacquireTick ?? 22100).ToString('yyyy-MM-ddTHH:mm:ss.fff')
                if($Case.secondPower){$again.producerPowerGeneration=$Case.secondPower;$again.powerGeneration=$Case.secondPower}
                if($Case.secondRoot){$again.sourceRoot='USB\VID_1\OTHER'}
                $again
                $final=$again.Clone();$final.phase='config-returned';$final.configurationReturned=$true
                $final.returnConfigurationEvidence=$off.returnConfigurationEvidence
                $final.time=$utcBase.AddHours(8).AddMilliseconds($Case.finalReturnTick ?? 25300).ToString('yyyy-MM-ddTHH:mm:ss.fff')
                $final
                if($Case.extraGap){
                    $extra=$again.Clone();$extra.time=$utcBase.AddHours(8).AddMilliseconds(21600).ToString('yyyy-MM-ddTHH:mm:ss.fff')
                    $extra
                }
            }
        }
        foreach($item in $Case.diagnostics){
            $diag=@{event='native-foreground-isolation';pid=800;writerProcessCreation100ns=($item.birth ?? $birth);
                family='gpd';desktopMouse=$true;desktopMouseBackend='ymcc';phase='restore-refresh-unverified';
                time=$utcBase.AddHours(8).AddMilliseconds($item.tick).ToString('yyyy-MM-ddTHH:mm:ss.fff')}
            if($item.blocker){$diag.admissionBlocker=$item.blocker}
            if($item.badTime){$diag.time='invalid'}
            $diag
        }
    )
    $op=@{schema=1;writerPid=800;writerProcessCreation100ns=($Case.logBirth ?? $birth);startedTickMs=[string]($Case.exportTick ?? 40000)} |
        ConvertTo-Json -Compress
    $zip=[IO.Compression.ZipFile]::Open($Path,[IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-Text $zip 'YeManCC-export-manifest.txt' (@(
            ('nativeSha256='+($Case.logHash ?? $hash)), 'processId=800', 'timeZoneBiasMinutes=-480', "exportOperation=$op"
        ) -join "`n")
        Add-Text $zip 'native-lifecycle.log' (($rows | ForEach-Object {$_ | ConvertTo-Json -Compress}) -join "`n")
    } finally {$zip.Dispose()}
}
$cases=@(
    @{name='matched-quiet';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW'},
    @{name='matched-raw-leak';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';crossing='raw-leak';raw='CHANGED_GAME_HID_REPORTS_IN_AUTO'},
    @{name='on-row-not-claimed';expected='ON_ROW_WITHOUT_EXCLUSIVE_CLAIM_IN_AUTO_WINDOW';unclaimed=$true},
    @{name='off-row';expected='OFF_ROW_IN_AUTO_WINDOW';off=$true},
    @{name='edge-row';expected='NO_KNOWN_PROVIDER_STATE_ROW_IN_AUTO_WINDOW';rowTick=12005},
    @{name='wall-clock-step';expected='CLOCK_UNQUALIFIED';clockStep=650},
    @{name='unrelated-exe';logHash=('d'*64);reject='log-is-not-from-the-captured-process'},
    @{name='pid-reuse';logBirth='134408771825053997';reject='log-is-not-from-the-captured-process'},
    @{name='restarted-during-capture';captureBirth='134408771825053997';reject='session-package-or-process-mismatch'},
    @{name='log-before-end';exportTick=26000;reject='log-export-precedes-capture-end'},
    @{name='game-matched';game=$true;crossing='game-yield';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1},
    @{name='game-post-claim-return-leak';game=$true;crossing='game-return-leak';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;returnRaw='CHANGED_GAME_HID_REPORTS_IN_AUTO';returnSuppression='EXTERNAL_RECORD_AFTER_CLAIM'},
    @{name='game-ymcc-pause';game=$true;crossing='game-yield';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';gameReason='ymcc_foreground_paused';yieldCount=0;returnCount=1},
    @{name='game-misaligned';game=$true;crossing='game-yield';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';gameTick=21405;yieldCount=0;returnCount=1},
    @{name='game-unqualified-clock';game=$true;crossing='game-yield';expected='CLOCK_UNQUALIFIED';clockStep=650;yieldCount=0;returnCount=0},
    @{name='game-wrong-scenario';game=$true;reject='session-crossing-scenario-mismatch'},
    @{name='lease-matches';lease=$true;leaseState='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT';roundTripState='NO_UNIQUE_ROUND_TRIP'},
    @{name='lease-wrong-path';lease=$true;wrongPath=$true;leaseState='COLLECTION_NOT_IN_LEASE'},
    @{name='lease-wrong-root';lease=$true;wrongRoot=$true;leaseState='LEASE_IDENTITY_UNQUALIFIED'},
    @{name='lease-wrong-power';lease=$true;wrongPower=$true;leaseState='LEASE_IDENTITY_UNQUALIFIED'},
    @{name='lease-wrong-edge';lease=$true;wrongEdge=$true;leaseState='LEASE_IDENTITY_UNQUALIFIED'},
    @{name='lease-wrong-writer';lease=$true;wrongWriter=$true;leaseState='NO_UNIQUE_LEASE_PAIR'},
    @{name='lease-ambiguous';lease=$true;ambiguous=$true;leaseState='NO_UNIQUE_LEASE_PAIR'},
    @{name='lease-no-readback';lease=$true;noReadback=$true;leaseState='LEASE_CONFIGURATION_UNQUALIFIED'},
    @{name='lease-after-raw';lease=$true;leaseTick=19700;leaseState='LEASE_OR_RAW_ORDER_UNQUALIFIED'},
    @{name='lease-at-edge';lease=$true;leaseTick=21405;leaseState='LEASE_TIME_AMBIGUOUS'},
    @{name='lease-different-collection';lease=$true;crossing='identity-different-path';leaseState='NO_MATCHED_RAW_COLLECTION'},
    @{name='game-return-plan-diagnostics';lease=$true;crossing='identity-different-path';leaseState='NO_MATCHED_RAW_COLLECTION';
        diagnostics=@(@{tick=19000;blocker='return-no-admitted-xusb'},@{tick=19100;blocker='return-inventory-incomplete'},
            @{tick=19200;blocker='return-inventory-incomplete';birth='134408771825053997'},@{tick=22300;blocker='return-no-admitted-target'},
            @{tick=22400;blocker='return-target-limit-exceeded'},@{tick=22500},@{tick=22600;blocker='unexpected-private-value'},
            @{tick=32000;blocker='return-target-limit-exceeded'});
        diagnosticExpectations=@{gameForeground=@{'return-no-admitted-xusb'=1;'return-inventory-incomplete'=1};
            desktopReturn=@{'return-no-admitted-target'=1;'return-target-limit-exceeded'=1;unclassifiedReceipts=2}}},
    @{name='diagnostic-invalid-time-does-not-break-lease';lease=$true;leaseState='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT';
        diagnostics=@(@{tick=19000;badTime=$true;blocker='return-inventory-incomplete'});
        diagnosticExpectations=@{gameForeground=@{state='LOG_UNQUALIFIED'}}},
    @{name='round-trip';roundTrip=$true;roundTripState='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS'},
    @{name='round-trip-before-ack';roundTrip=$true;firstHideTick=9700;rowTick=9750;roundTripState='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS';
        attribution='MATCHED_GAME_YIELD_AND_RETURN_BEFORE_RAW_REPORT';gamePrior='OFF_OBSERVED';gamePolicyReason='game_foreground'},
    @{name='game-yield-later-than-matching-report';roundTrip=$true;gameTick=20000;roundTripState='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS';
        attribution='NO_GAME_YIELD_OBSERVED_BEFORE_REPORT';gamePrior='NO_PRIOR_PROVIDER_ROW'},
    @{name='game-yield-report-clock-overlap';roundTrip=$true;gameTick=19610;
        attribution='NO_GAME_YIELD_OBSERVED_BEFORE_REPORT';gamePrior='ORDER_UNQUALIFIED'},
    @{name='game-yield-overwritten-by-mode-change';roundTrip=$true;extraProviderTick=19350;extraProviderKind='off';
        attribution='NO_GAME_YIELD_OBSERVED_BEFORE_REPORT';gamePrior='OFF_OBSERVED'},
    @{name='game-yield-overwritten-by-backend-change';roundTrip=$true;extraProviderTick=19350;extraProviderKind='joyxoff';
        attribution='NO_GAME_YIELD_OBSERVED_BEFORE_REPORT';gamePrior='OTHER_BACKEND_OBSERVED'},
    @{name='game-yield-reason-is-ymcc';roundTrip=$true;gameReason='ymcc_foreground_paused';yieldCount=0;
        attribution='NO_GAME_YIELD_OBSERVED_BEFORE_REPORT';gamePrior='OFF_OBSERVED';gamePolicyReason='ymcc_foreground_paused'},
    @{name='round-trip-first-desktop-explicit-off';roundTrip=$true;rowTick=9750;extraProviderTick=11500;extraProviderKind='off';
        suppression='DESKTOP_PROVIDER_STATE_UNQUALIFIED';returnSuppression='NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW'},
    @{name='round-trip-first-desktop-backend-changed';roundTrip=$true;rowTick=9750;extraProviderTick=15500;extraProviderKind='joyxoff';
        suppression='DESKTOP_PROVIDER_STATE_UNQUALIFIED';returnSuppression='NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW'},
    @{name='round-trip-returned-desktop-clock-overlap';roundTrip=$true;rowTick=9750;extraProviderTick=24905;extraProviderKind='unknown';
        suppression='NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW';returnSuppression='DESKTOP_PROVIDER_STATE_UNQUALIFIED'},
    @{name='round-trip-returned-desktop-unclaimed';roundTrip=$true;rowTick=9750;extraProviderTick=23000;extraProviderKind='unclaimed';
        suppression='NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW';returnSuppression='DESKTOP_PROVIDER_STATE_UNQUALIFIED'},
    @{name='round-trip-returned-desktop-change-certainly-after-end';roundTrip=$true;rowTick=9750;extraProviderTick=24950;extraProviderKind='off';
        suppression='NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW';returnSuppression='NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW'},
    @{name='round-trip-post-claim-report';roundTrip=$true;crossing='identity-desktop-post-claim-report';raw='CHANGED_GAME_HID_REPORTS_IN_AUTO';suppression='EXTERNAL_RECORD_AFTER_CLAIM';roundTripState='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS'},
    @{name='desktop-report-after-pause';game=$true;crossing='identity-desktop-post-claim-report';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOffTick=15500;suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='OFF_OBSERVED';priorSequence=10},
    @{name='desktop-report-before-pause';game=$true;crossing='identity-desktop-post-claim-report';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOffTick=16300;suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='EXCLUSIVE_ON_OBSERVED';priorSequence=6},
    @{name='desktop-report-uncertain-pause-order';game=$true;crossing='identity-desktop-post-claim-report';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOffTick=16005;suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='ORDER_UNQUALIFIED'},
    @{name='desktop-report-after-explicit-off';game=$true;crossing='identity-desktop-post-claim-report';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOffTick=15500;desktopOffMode='off';suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='OFF_OBSERVED';priorSequence=10;priorMode='off'},
    @{name='desktop-report-after-backend-change';game=$true;crossing='identity-desktop-post-claim-report';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOnTick=15500;otherBackend=$true;suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='OTHER_BACKEND_OBSERVED';priorSequence=11;priorBackend='joyxoff'},
    @{name='desktop-report-after-reclaim';game=$true;crossing='identity-desktop-post-claim-report';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOffTick=15100;desktopOnTick=15900;suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='EXCLUSIVE_ON_OBSERVED';priorSequence=11},
    @{name='desktop-xinput-after-pause';game=$true;crossing='identity-desktop-post-claim-xinput';expected='EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW';yieldCount=1;returnCount=1;
        desktopOffTick=14500;suppression='EXTERNAL_RECORD_AFTER_CLAIM';rawPrior='NO_RECORD_IN_GESTURE_WINDOW';xPrior='OFF_OBSERVED';xPriorSequence=10},
    @{name='round-trip-near-claim-report';roundTrip=$true;crossing='identity-desktop-near-claim-report';raw='CHANGED_GAME_HID_REPORTS_IN_AUTO';suppression='ACTIVITY_WITHOUT_ORDERED_POST_CLAIM_RECORD';roundTripState='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS'},
    @{name='round-trip-post-claim-xinput';roundTrip=$true;crossing='identity-desktop-post-claim-xinput';x='ACTIVE_RECORD_IN_AUTO';suppression='EXTERNAL_RECORD_AFTER_CLAIM';roundTripState='MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS'},
    @{name='round-trip-before-off-control-ends';roundTrip=$true;firstHideTick=7900;rowTick=7950;
        expected='NO_KNOWN_PROVIDER_STATE_ROW_IN_AUTO_WINDOW';leaseState='NO_UNIQUE_LEASE_PAIR';roundTripState='NO_UNIQUE_ROUND_TRIP'},
    @{name='round-trip-auto-start-clock-overlap';roundTrip=$true;firstHideTick=8005;rowTick=8010;
        expected='NO_KNOWN_PROVIDER_STATE_ROW_IN_AUTO_WINDOW';leaseState='LEASE_TIME_AMBIGUOUS';roundTripState='LEASE_TIME_AMBIGUOUS'},
    @{name='round-trip-final-collection-changed';roundTrip=$true;crossing='identity-final-different-instance';roundTripState='NO_MATCHED_FINAL_RAW_COLLECTION';suppression='NO_MATCHED_INPUT_CONTROLS'},
    @{name='round-trip-duplicate-edge';roundTrip=$true;secondEdge=45;roundTripState='LEASE_IDENTITY_UNQUALIFIED'},
    @{name='round-trip-power-changed';roundTrip=$true;secondPower=13;roundTripState='LEASE_IDENTITY_UNQUALIFIED'},
    @{name='round-trip-root-changed';roundTrip=$true;secondRoot=$true;roundTripState='LEASE_IDENTITY_UNQUALIFIED'},
    @{name='round-trip-final-return-late';roundTrip=$true;finalReturnTick=27100;roundTripState='LEASE_OR_RAW_ORDER_UNQUALIFIED'},
    @{name='round-trip-reacquire-at-edge';roundTrip=$true;reacquireTick=22005;roundTripState='LEASE_TIME_AMBIGUOUS'},
    @{name='round-trip-extra-gap-event';roundTrip=$true;extraGap=$true;roundTripState='NO_UNIQUE_ROUND_TRIP'},
    @{name='handoff-same-collection';handoff=$true;lease=$true;leaseState='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT'},
    @{name='handoff-return-plan-diagnostic';handoff=$true;lease=$true;leaseState='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT';
        diagnostics=@(@{tick=24100;blocker='return-no-admitted-xusb'});
        diagnosticExpectations=@{afterHandoff=@{'return-no-admitted-xusb'=1}}},
    @{name='handoff-diagnostic-at-edge';handoff=$true;lease=$true;leaseState='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT';
        diagnostics=@(@{tick=18000;blocker='return-no-admitted-xusb'});
        diagnosticExpectations=@{afterHandoff=@{state='DIAGNOSTIC_TIME_AMBIGUOUS'}}},
    @{name='handoff-other-collection';handoff=$true;lease=$true;crossing='identity-final-different-instance';leaseState='NO_MATCHED_RAW_COLLECTION'},
    @{name='handoff-late-return';handoff=$true;lease=$true;leaseTick=27100;leaseState='LEASE_OR_RAW_ORDER_UNQUALIFIED'},
    @{name='handoff-without-live-joy-row';handoff=$true;lease=$true;noJoyRow=$true;leaseState='MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT'},
    @{name='handoff-start-only';handoff=$true;lease=$true;wrongWriter=$true;leaseState='NO_UNIQUE_LEASE_PAIR'},
    @{name='handoff-mislabelled-game';handoff=$true;gameCapture=$true;reject='session-crossing-scenario-mismatch'}
)
$base=[DateTimeOffset]::new(2026,12,5,10,0,0,[TimeSpan]::Zero).ToUnixTimeMilliseconds()
$capture='ymcc-cross-ymcc-'+('a'*32)
foreach($case in $cases){
    if($case.roundTrip){$case.lease=$true;$case.leaseState=$case.leaseState ?? 'MATCHED_LEASE_RETURN_AND_LATER_RAW_REPORT'}
    if($case.lease){
        if(!$case.handoff){$case.game=$true;$case.yieldCount=$case.yieldCount ?? 1;$case.returnCount=$case.returnCount ?? 1}
        $case.expected=$case.expected ?? 'EXCLUSIVE_ON_ROW_IN_AUTO_WINDOW'
    }
    if($case.lease -or $case.handoff){$case.crossing=$case.crossing ?? 'identity-same'}
    $dir=Join-Path $OutputDirectory $case.name
    $null=New-Item -ItemType Directory -Path $dir
    $crossDir=Join-Path $dir $capture
    Copy-Item -LiteralPath (Join-Path $crossings ($case.crossing ?? 'quiet')) -Destination $crossDir -Recurse
    if($case.handoff -and !$case.gameCapture){
        $markerPath=Join-Path $crossDir 'phases.json'
        $marker=Get-Content -LiteralPath $markerPath -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
        $marker.scenario='handoff'
        $marker.phases=$marker.phases[0,1,4]
        $marker.phases[2].name='after-handoff'
        $marker | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $markerPath -Encoding utf8
    }
    $identity=@{pid=800;birth=$birth;exeSha256=$hash;path='C:\YMCCFixture\YeManCC.exe'}
    $identityAfter=$identity.Clone()
    if($case.captureBirth){$identityAfter.birth=$case.captureBirth}
    $schema=if($case.game){3}elseif($case.handoff){4}else{1}
    @{schema=$schema;nativeBuildId=$build;commit=$commit;backend='ymcc';nativeProcess=$identity;nativeProcessAfter=$identityAfter;
        before=@{low=898;high=900;utcMs=$base+900};after=@{low=32000;high=32002;utcMs=$base+32000+$case.clockStep};capture=$capture} |
        ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $dir 'session.json') -Encoding UTF8
    $zip=Join-Path $dir 'logs.zip'
    Write-Log $zip $case
    $actual=& $shell -NoProfile -File $subject -SessionDirectory $dir -LogZip $zip -PackageDirectory $package 2>&1
    $code=$LASTEXITCODE
    $actual | Set-Content -LiteralPath (Join-Path $dir 'readback.txt') -Encoding UTF8
    if($case.reject){
        if(!$code -or ($actual -join "`n") -notmatch [regex]::Escape($case.reject)){throw "Did not reject $($case.name): $actual"}
        continue
    }
    if($code){throw "Reader failed $($case.name): $actual"}
    $result=($actual -join "`n") | ConvertFrom-Json
    if($result.status -ne 'SAME_PROCESS_CAPTURE_AND_LOG' -or $result.provider.state -ne $case.expected -or
        $result.externalSuppression -ne 'NOT_DETERMINED' -or ($case.raw -and $result.rawInput -ne $case.raw) -or
        ($case.x -and $result.xinput -cne $case.x)){
        throw "Unexpected readback $($case.name): $actual"
    }
    if($case.game -and ($result.scenario -cne 'game' -or $result.gameForeground.provider.confirmedGameYield -ne $case.yieldCount -or
        $result.desktopReturn.provider.exclusiveClaimed -ne $case.returnCount -or $result.gameForeground.xinput -cne 'UNIQUE_GESTURE_SLOT' -or
        $result.desktopReturn.rawInput -cne ($case.returnRaw ?? 'NO_GAME_HID_REPORTS_IN_AUTO_WITH_OFF_CONTROLS') -or
        $result.physicalReturn -cne 'NOT_DETERMINED')){
        throw "Unexpected game readback $($case.name): $actual"
    }
    if($case.lease -and ($result.leaseReturn.state -cne $case.leaseState -or $result.physicalIdentity -cne 'NOT_BOUND' -or
        ($actual -join "`n") -cmatch 'instanceId|leaseJoinCandidate|HID\\\\A')){throw "Unexpected lease readback $($case.name): $actual"}
    if($case.diagnosticExpectations){
        foreach($window in $case.diagnosticExpectations.Keys){
            $expected=$case.diagnosticExpectations[$window]
            $diag=$result.returnPlanDiagnostics.$window
            if($diag.state -cne ($expected.state ?? 'UNVERIFIED_REFRESH_RECEIPTS_OBSERVED') -or
                $result.physicalReturn -cne 'NOT_DETERMINED' -or ($actual -join [Environment]::NewLine) -match 'unexpected-private-value'){
                throw "Unexpected return diagnosis $($case.name)/$window"
            }
            if(!$expected.state){
                if($diag.unclassifiedReceipts -ne ($expected.unclassifiedReceipts ?? 0) -or
                    @($diag.blockers.PSObject.Properties).Count -ne 4){throw "Invalid receipt counts $($case.name)/$window"}
                foreach($blocker in $diag.blockers.PSObject.Properties){
                    if($blocker.Value -ne ($expected[$blocker.Name] ?? 0)){throw "Wrong blocker count $($case.name)/$window/$($blocker.Name)"}
                }
            }
        }
    }
    if($case.handoff -and ($result.scenario -cne 'handoff' -or !$result.phases.'after-handoff'.startTick -or
        $result.afterHandoff.provider.knownOn -ne [int](!$case.noJoyRow) -or $result.physicalReturn -cne 'NOT_DETERMINED')){
        throw "Unexpected handoff readback $($case.name): $actual"
    }
    if($case.roundTripState -and $result.leaseRoundTrip.state -cne $case.roundTripState){
        throw "Unexpected round trip $($case.name): $actual"
    }
    if($case.attribution){
        $handover=$result.gameForeground.yieldAndReturn
        if($handover.state -cne $case.attribution -or $handover.lastChangedReportTick -ne $result.leaseReturn.lastChangedReportTick -or
            $handover.priorProvider.state -cne $case.gamePrior -or
            ($case.gamePolicyReason -and $handover.priorProvider.policyReason -cne $case.gamePolicyReason)){
            throw "Unexpected game yield and return ordering $($case.name): $actual"
        }
    }
    $expectedSuppression=switch($case.name){
        'round-trip' {'CLAIM_OBSERVED_DURING_GESTURE_WINDOW'}
        'round-trip-before-ack' {'NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW'}
        'round-trip-auto-start-clock-overlap' {'NO_CLOCK_QUALIFIED_CLAIM'}
        default {$case.suppression}
    }
    if($expectedSuppression -and $result.desktopExternalInput.initial.state -cne $expectedSuppression){
        throw "Unexpected desktop samples $($case.name): $actual"
    }
    if($case.rawPrior -or $case.xPrior){
        $initial=$result.desktopExternalInput.initial
        if(($case.rawPrior -and ($initial.lastRawReportPriorProvider.state -cne $case.rawPrior -or
            $initial.lastRawReportPriorProvider.sequence -ne $case.priorSequence)) -or
           ($case.priorMode -and $initial.lastRawReportPriorProvider.mode -cne $case.priorMode) -or
           ($case.priorBackend -and $initial.lastRawReportPriorProvider.backend -cne $case.priorBackend) -or
           ($case.xPrior -and ($initial.lastActiveXInputPriorProvider.state -cne $case.xPrior -or
            $initial.lastActiveXInputPriorProvider.sequence -ne $case.xPriorSequence))){
            throw "Unexpected provider ordering $($case.name): $actual"
        }
    }
    $expectedReturn=if($case.name -ceq 'round-trip-before-ack'){'NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW'}else{$case.returnSuppression}
    if($expectedReturn -and $result.desktopExternalInput.returned.state -cne $expectedReturn){
        throw "Unexpected returned desktop samples: $actual"
    }
    if($case.roundTripState -ceq 'MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS'){
        $trip=$result.leaseRoundTrip
        if($trip.firstEdge -ne 45 -or $trip.secondEdge -ne 49 -or $trip.powerGeneration -ne 12 -or
            $trip.gameReturnLatestPossibleTick -ge $trip.gameLastChangedReportTick -or
            $trip.finalReturnLatestPossibleTick -ge $trip.finalLastChangedReportTick){throw "Bad round trip ordering: $actual"}
    }
}
$wrongExe=& $shell -NoProfile -File $subject -Backend ymcc -NativeProcessId $PID -PackageDirectory $package 2>&1
if(!$LASTEXITCODE -or ($wrongExe -join "`n") -notmatch 'Different YeManCC.exe'){throw "Wrong-EXE capture gate was not enforced: $wrongExe"}
$exitCases=@(
    @{name='exit-quiet';expected='NO_ACTIVE_STATE_IN_AUTO_WITH_BEFORE_AND_AFTER_EXIT_CONTROLS'},
    @{name='exit-no-return';crossing='no-return';expected='NO_UNIQUE_BEFORE_AND_AFTER_EXIT_GESTURE_CONTROLS'},
    @{name='exit-raw-leak';crossing='raw-leak';expected='NO_ACTIVE_STATE_IN_AUTO_WITH_BEFORE_AND_AFTER_EXIT_CONTROLS';raw='CHANGED_GAME_HID_REPORTS_IN_AUTO'},
    @{name='exit-wrong-process';pid=801;reject='exit-session-process-or-arguments-mismatch'},
    @{name='exit-after-window';terminal=22500;reject='invalid-exit-observation'},
    @{name='exit-not-alive-after-auto';alive=17800;reject='invalid-exit-observation'},
    @{name='exit-nonzero';exitCode=1;reject='invalid-exit-observation'},
    @{name='exit-labelled-off-capture';wrongScenario=$true;reject='session-crossing-scenario-mismatch'}
)
foreach($case in $exitCases){
    $dir=Join-Path $OutputDirectory $case.name
    $null=New-Item -ItemType Directory -Path $dir
    $crossDir=Join-Path $dir $capture
    Copy-Item -LiteralPath (Join-Path $crossings ($case.crossing ?? 'quiet')) -Destination $crossDir -Recurse
    $markerPath=Join-Path $crossDir 'phases.json'
    $p=Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json -AsHashtable
    if(!$case.wrongScenario){
        $p.scenario='exit'
        $p.phases[2].name='after-exit'
        $p.nativeExit=@{pid=($case.pid ?? 800);lastObservedAliveTick=($case.alive ?? 18100);
            observedExitedTick=($case.terminal ?? 19800);exitCode=($case.exitCode ?? 0)}
    }
    $p | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $markerPath -Encoding utf8
    @{schema=2;nativeBuildId=$build;commit=$commit;backend='ymcc';nativeProcess=$identity;
        before=@{low=898;high=900;utcMs=$base+900};after=@{low=32000;high=32002;utcMs=$base+32000};capture=$capture} |
        ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $dir 'session.json') -Encoding utf8
    $actual=& $shell -NoProfile -File $subject -SessionDirectory $dir -PackageDirectory $package 2>&1
    $code=$LASTEXITCODE
    $actual | Set-Content -LiteralPath (Join-Path $dir 'readback.txt') -Encoding utf8
    $text=$actual -join [Environment]::NewLine
    if($case.reject){
        if(!$code -or $text -notmatch [regex]::Escape($case.reject)){throw "Did not reject $($case.name): $actual"}
        continue
    }
    if($code){throw "Reader failed $($case.name): $actual"}
    $result=$text | ConvertFrom-Json
    if($result.status -cne 'SAME_PROCESS_EXIT_CAPTURE' -or $result.xinput -cne $case.expected -or
        $result.physicalReturn -cne 'NOT_DETERMINED' -or $result.physicalIdentity -cne 'NOT_BOUND' -or
        ($case.raw -and $result.rawInput -cne $case.raw)){
        throw "Unexpected exit readback $($case.name): $actual"
    }
}
$total=$cases.Count+$exitCases.Count+1
} catch {
    throw "Win5 mouse self-test failed; fixture evidence retained at $OutputDirectory. $($_.Exception.Message)"
} finally {
    $env:TEMP=$oldTemp
    $env:TMP=$oldTmp
}
"WIN5_MOUSE_ISOLATION_SESSION_SELFTEST PASS ($total/$total; no controller I/O)"
