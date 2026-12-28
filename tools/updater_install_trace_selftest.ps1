param([Parameter(Mandatory=$true)][string]$EvidenceDir)
$ErrorActionPreference='Stop'
$env:PSModulePath=(Join-Path $PSHOME 'Modules')+';'+$env:PSModulePath
$root=[IO.Path]::GetFullPath($EvidenceDir)
if (Test-Path -LiteralPath $root) { throw 'Use a new scratch directory' }
$null=[IO.Directory]::CreateDirectory($root)
$helper=Join-Path $root 'emitted-helper.ps1'
$config=Join-Path $root 'config.json'
@{install=(Join-Path $root 'unused');staging=(Join-Path $root 'stage');script=$helper;
    progress=(Join-Path $root 'update-progress.json');parentPid=1;version='0.0.41'} |
    ConvertTo-Json | Set-Content -LiteralPath $config -Encoding UTF8
& node (Join-Path $PSScriptRoot 'updater_helper_extract.mjs') (Join-Path $PSScriptRoot '../native/main.cpp') $config
if ($LASTEXITCODE) { throw 'Helper extraction failed' }
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors.Message -join '; ') }
foreach ($name in @('Test-YmccRecoveryInteger','Resolve-YmccDeckyPath','Get-YmccLegacyInputArchive','Confirm-YmccManagedCore','Confirm-YmccRollbackChildExit','Write-YmccRecoveryFile','Set-YmccInstallCheckpoint','Write-YmccInstallTrace','Write-YmccInstallState','Add-YmccInstallIssue')) {
    $defs=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
    if ($defs.Count -ne 1) { throw "Missing or ambiguous function: $name" }
    . ([scriptblock]::Create($defs[0].Extent.Text))
}
# Use actual startup and catch branches. All product/ACL/authority ports are
# inert; the trace's filesystem serialization, replace and cleanup are real.
$source=[IO.File]::ReadAllText($helper).Replace("`r`n","`n")
$start=$source.IndexOf("  Set-YmccInstallCheckpoint 'launch-new'")
$catch=$source.IndexOf("} catch {`n  `$installError = `$_.Exception.Message",$start)
$end=$source.IndexOf("} finally {`n  try {`n  if (!`$tdpRollbackIncomplete)",$catch)
if ($start -lt 0 -or $catch -le $start -or $end -le $catch) { throw 'Startup/catch boundaries changed' }
$branch=[scriptblock]::Create("try {`n"+$source.Substring($start,$end-$start)+"}`n")
$parentStart=$source.IndexOf("  Set-YmccInstallCheckpoint 'parent-exit'")
$parentEnd=$source.IndexOf("  Set-YmccInstallCheckpoint 'verify-layout'",$parentStart)
if ($parentStart -lt 0 -or $parentEnd -le $parentStart) { throw 'Parent exit boundaries changed' }
$parentBranch=[scriptblock]::Create("try {`n"+$source.Substring($parentStart,$parentEnd-$parentStart)+$source.Substring($catch,$end-$catch)+"}`n")

function Assert-YmccRecoveryAcl($Path) { }
function Set-Acl($LiteralPath,$AclObject,$ErrorAction) { }
function Get-YmccRecoverySnapshotOnce($Path) {
    @{Document=@{operationId=$operationId;version=$version;sha256=$sha256;authorizedAt=1000}}
}
function Set-YmccInstallJournal($Phase,[switch]$RepairPending,[switch]$BaselineRestored,[switch]$RestorePriorRepair) { $script:journalPhase=$Phase }
function Set-UpdateProgress($Phase,$Message,$ErrorMessage) { }
function Write-Utf8Atomic($Path,$Text) { }
function Get-Process($Id,$ErrorAction) { if ($Id -eq 200) { if ($scenario -ceq 'after-handshake-exit') { $newProcess.HasExited=$true }; return @{Id=$Id} } }
function Get-YmccUpdaterProcessIdentity($Process) {
    $script:identityReads++
    if ($scenario -eq 'identity-missing') { return }
    if ($scenario -eq 'identity-exit-race') { $Process.HasExited=$true; throw 'identity read raced natural exit' }
    @{Creation='1'}
}
function Stop-YmccUpdaterParent {
    if ($scenario -eq 'parent-timeout') { throw 'UPDATE_PARENT_EXIT_TIMEOUT' }
    if ($scenario -eq 'parent-invalid') { return 'unverified' }
    $script:childStops++
    if ($scenario -eq 'blocked-child') { throw 'fake child lock' }
    if ($scenario -eq 'stop-returned-live') { return 'already-exited' }
    $newProcess.HasExited=$true
    return 'forced-owned-parent'
}
function Restore-YmccDeckyPackage { }
function Restore-OrdinaryFiles { $script:restored=$true; if ($scenario -eq 'rollback-fails') { throw 'fake write error' } }
function Start-Process($FilePath,$WorkingDirectory,$ArgumentList,[switch]$PassThru) {
    if (!$ArgumentList) {
        if ($scenario -eq 'relaunch-fails') { throw 'fake recovery launch failure' }
        return @{Id=300}
    }
    if ($scenario -eq 'launch-fails') { throw [ComponentModel.Win32Exception]::new(5,'private path and token') }
    $process=[pscustomobject]@{Id=200;HasExited=($scenario -in @('early-exit','rollback-fails','relaunch-fails'));ExitCode=73}
    $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($timeout); return $this.HasExited }
    return $process
}
function Need([bool]$Ok,[string]$What) { if (!$Ok) { throw $What } }
function Run-Case([string]$scenario,[string]$expectedError,[string]$expectedRollback,[string]$expectedRelaunch) {
    $dir=Join-Path $root $scenario
    $null=[IO.Directory]::CreateDirectory($dir)
    $operationId='private-operation';$version='0.0.41';$sha256='a'*64
    $recoveryJournal=Join-Path $dir 'test-journal.json';$trace=$recoveryJournal+'.install-trace.json'
    $exeDir=$dir;$exePath=Join-Path $dir 'dummy.exe';$pcDir=Join-Path $dir 'PowerControl';[IO.File]::WriteAllText($exePath,'not an executable')
    $backup=Join-Path $dir 'backup';$handshakePath=Join-Path $dir 'handshake.json';$state=Join-Path $dir 'state.json'
    $handshakeToken='private-token';$deckyResumeArgs=@();$parentPid=100;$parentExitMode='forced-owned-parent'
    $deckyPreparationLease=$null;$deckyTransaction=$null;$moduleTransaction=$null;$tdpOriginalMoved=$false;$tdpCommitted=$false
    $newProcess=$null;$rollbackChildExitConfirmed=$true;$ordinaryRollbackPrepared=$true;$ordinaryFileLedger=@()
    $immutablePayloadStarted=$false;$immutablePayloadComplete=$false;$immutableRepairPending=$false
    $updateCommitted=$false;$rollbackSucceeded=$false;$recoveryError=$null
    $script:ymccTraceSourceV1=$null
    if ($scenario -eq 'commit') {
        $hint=@([IO.File]::ReadAllLines($helper) | Where-Object { $_.StartsWith('$script:ymccTraceSourceV1 = ') })
        Need ($hint.Count -eq 1) 'missing or duplicate archive diagnostics'
        Need ($hint[0] -ceq "`$script:ymccTraceSourceV1 = @{sourceVersion='0.0.40';sourceBuild='0123456789ab';reader='unicode';reason='extract-fallback';archiveMs=321}") 'wrong generated archive diagnostics'
        $script:ymccTraceSourceV1=@{sourceVersion='0.0.40';sourceBuild='0123456789ab';reader='unicode';reason='extract-fallback';archiveMs=321}
    } elseif ($scenario -eq 'launch-fails') {
        $script:ymccTraceSourceV1=@{reason=('x'*4096)}
    }
    $script:ymccInstallStep=$null;$script:ymccTraceAuthorizedAt=$null;$script:ymccStartupFailure=$null;$script:ymccStartupExitCode=$null
    $script:ymccInstallIssues=[ordered]@{'apply-decky'=1}
    $script:ymccResidentStopKind=$null
    if ($scenario -eq 'commit') {
        try { throw 'resident YeMan runtime process could not be force-closed before update: private-token' }
        catch { Add-YmccInstallIssue 'stop-residents' $_ }
    } elseif ($scenario -eq 'early-exit') {
        try { throw 'unable to verify a resident updater process path: private-token' }
        catch { Add-YmccInstallIssue 'stop-residents' $_ }
    }
    $script:journalPhase=$null;$script:restored=$false;$script:identityReads=0;$script:childStops=0
    $success=$scenario -in @('commit','blocked-write')
    $handshakeTimeoutSeconds=if ($success -or $scenario -in @('early-exit','after-handshake-exit','rollback-fails','relaunch-fails')) { 2 } else { 0 }
    if ($success -or $scenario -ceq 'after-handshake-exit') {
        @{pid=200;phase='started';token=$handshakeToken} | ConvertTo-Json | Set-Content -LiteralPath $handshakePath
    }
    if ($scenario -in 'wrong-case-token','wrong-child','stale-marker') {
        $handshakeTimeoutSeconds=1
        $candidate=@{pid=200;phase='started';token=$handshakeToken}
        if ($scenario -eq 'wrong-case-token') { $candidate.token=$handshakeToken.ToUpperInvariant() }
        if ($scenario -eq 'wrong-child') { $candidate.pid=201 }
        if ($scenario -eq 'stale-marker') { $candidate.token='old-operation' }
        $candidate | ConvertTo-Json | Set-Content -LiteralPath $handshakePath
    }
    $lock=$null
    if ($scenario -eq 'blocked-write') {
        [IO.File]::WriteAllText($trace,'locked')
        $lock=[IO.File]::Open($trace,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    }
    $parentBlocked=$scenario -in @('parent-timeout','parent-invalid')
    if ($parentBlocked) { $parentExitMode=$null;$ordinaryRollbackPrepared=$false }
    try {
        $selected=if ($parentBlocked) { $parentBranch } else { $branch }
        Need (@(. $selected).Count -eq 0) "$scenario leaked output"
    }
    finally { if ($lock) { $lock.Dispose() } }
    Need ($updateCommitted -eq $success) "$scenario changed commit behavior"
    Need ($script:restored -eq (!$success -and !$parentBlocked -and $expectedRollback -ne 'blocked-child')) "$scenario changed rollback behavior"
    if ($expectedRollback -eq 'blocked-child') { Need ($script:journalPhase -eq 'repair-required') "$scenario lost repair authorization" }
    if ($scenario -in @('identity-missing','identity-exit-race')) { Need ($script:identityReads -eq 1 -and $script:childStops -eq 0) "$scenario tried to stop without valid identity" }
    if ($scenario -in @('timeout','stop-returned-live')) { Need ($script:identityReads -eq 1 -and $script:childStops -eq 1) "$scenario skipped the authenticated stop" }
    if ($scenario -eq 'early-exit') { Need ($script:identityReads -eq 0 -and $script:childStops -eq 0) 'existing exit was not recognized by the original handle' }
    Need (@(Get-ChildItem -LiteralPath $dir -Filter '*.tmp-*').Count -eq 0) "$scenario leaked temp files"
    if ($lock) { Need ([IO.File]::ReadAllText($trace) -ceq 'locked') 'locked preimage changed';return }
    $raw=[IO.File]::ReadAllText($trace);$r=$raw | ConvertFrom-Json
    Need ($r.schemaVersion -eq 1 -and $r.authorizedAt -eq 1000 -and $(if ($parentBlocked) { !$r.parentExit } else { $r.parentExit -eq 'forced-owned-parent' })) 'trace identity/parent exit incorrect'
    if ($parentBlocked) { Need ($r.issues.'parent-exit' -eq 1 -and $script:journalPhase -eq 'repair-required') 'parent exit failure lost diagnostic or repair authorization' }
    if ($scenario -eq 'commit') {
        Need ($r.upgradeV1.reader -ceq 'unicode' -and $r.upgradeV1.archiveMs -eq 321) 'source diagnostics missing'
    } else { Need (!$r.PSObject.Properties['upgradeV1']) 'legacy or oversize diagnostics changed trace' }
    Need ($r.issues.'apply-decky' -eq 1) 'continuation issue summary missing'
    Need (!$raw.Contains('private-token') -and !$raw.Contains('private path and token')) 'trace leaked raw exception or handshake token'
    if ($success) {
        Need ($r.outcome -eq 'committed' -and $r.step -eq 'commit' -and $script:journalPhase -eq 'committed') 'commit trace missing'
    } else {
        Need ($r.outcome -eq 'failed' -and $r.errorKind -eq $expectedError) "$scenario misclassified failure"
        Need ($r.rollback -eq $expectedRollback -and $r.relaunch -eq $expectedRelaunch) "$scenario wrong rollback or relaunch"
        if ($expectedError -eq 'startup-exited') { Need ($r.exitCode -eq 73) "$scenario exit code missing" }
        if ($expectedError -eq 'startup-launch') { Need ($r.win32Code -eq 5) "$scenario Win32 code missing" }
    }
}
Run-Case 'commit' '' '' ''
Run-Case 'blocked-write' '' '' ''
Run-Case 'launch-fails' 'startup-launch' 'succeeded' 'started'
Run-Case 'early-exit' 'startup-exited' 'succeeded' 'started'
Run-Case 'after-handshake-exit' 'startup-exited' 'succeeded' 'started'
Run-Case 'timeout' 'handshake-timeout' 'succeeded' 'started'
Run-Case 'wrong-case-token' 'handshake-timeout' 'succeeded' 'started'
Run-Case 'wrong-child' 'handshake-timeout' 'succeeded' 'started'
Run-Case 'stale-marker' 'handshake-timeout' 'succeeded' 'started'
Run-Case 'blocked-child' 'handshake-timeout' 'blocked-child' 'not-attempted'
Run-Case 'identity-missing' 'handshake-timeout' 'blocked-child' 'not-attempted'
Run-Case 'stop-returned-live' 'handshake-timeout' 'blocked-child' 'not-attempted'
Run-Case 'identity-exit-race' 'handshake-timeout' 'succeeded' 'started'
Run-Case 'rollback-fails' 'startup-exited' 'failed' 'not-attempted'
Run-Case 'relaunch-fails' 'startup-exited' 'succeeded' 'failed'
Run-Case 'parent-timeout' 'parent-exit-unconfirmed' 'not-required' 'not-attempted'
Run-Case 'parent-invalid' 'parent-exit-unconfirmed' 'not-required' 'not-attempted'
Write-Output 'PASS: 17 parent exit, startup, rollback and trace-write cases'

# The backup marker precedes cleanup. Simulate both failure points with
# inert intent/removal ports, but keep the generated writer and real trace IO.
$cleanupStart=$source.IndexOf('    if ($tdpCommitted -and $tdpOriginalMoved -and')
$cleanupEnd=$source.IndexOf('    foreach ($cleanupPath in @($rollbackRoot))',$cleanupStart)
Need ($cleanupStart -ge 0 -and $cleanupEnd -gt $cleanupStart) 'TDP cleanup boundaries changed'
$cleanupBranch=[scriptblock]::Create($source.Substring($cleanupStart,$cleanupEnd-$cleanupStart))
function Test-BackupTrace([string]$mode) {
    $pcDir=Join-Path $root ('cleanup-'+$mode)
    $null=[IO.Directory]::CreateDirectory($pcDir)
    $recoveryJournal=Join-Path $pcDir 'test-journal.json'
    $operationId='private-operation';$version='0.0.41';$sha256='a'*64
    $script:ymccTraceAuthorizedAt=1000;$script:ymccInstallStep='commit'
    $script:ymccInstallIssues=[ordered]@{};$script:ymccTraceSourceV1=$null
    $script:ymccResidentStopKind=$null;$script:journalPhase='committed'
    $tdpCommitted=$tdpOriginalMoved=$tdpIntentOpened=$updateCommitted=$true
    $tdpBackup=Join-Path $pcDir 'unused';$script:removeCalls=0
    function Clear-YmccPawnioSwapIntent { if($mode -eq 'intent'){throw 'private-token'} }
    function Remove-Item($LiteralPath,[switch]$Recurse,[switch]$Force,$ErrorAction) {
        $script:removeCalls++
        if ($mode -eq 'remove') { throw 'private-token' }
    }
    Write-YmccInstallTrace 'committed'
    . $cleanupBranch
    $raw=[IO.File]::ReadAllText($recoveryJournal+'.install-trace.json')
    $receipt=$raw | ConvertFrom-Json
    Need ($receipt.outcome -ceq 'committed' -and $updateCommitted -and $script:journalPhase -ceq 'committed') 'cleanup must not change install outcome'
    Need ($script:removeCalls -eq [int]($mode -ne 'intent') -and $tdpIntentOpened -eq ($mode -eq 'intent')) 'cleanup order changed'
    Need ([int]$receipt.issues.'tdp-cleanup-backup' -eq [int]($mode -ne 'ok') -and !$raw.Contains('private-token')) "missing or unsafe TDP cleanup outcome: $mode"
}
foreach($mode in 'ok','remove','intent'){ Test-BackupTrace $mode }
Write-Output 'PASS: committed cleanup has distinct success and failure receipts without extra removal'

& {
    foreach ($name in @('Initialize-YmccModuleJournalJson','Assert-YmccRecoveryDepth','Assert-YmccRecoveryDocument',
        'Test-YmccRecoverySharingViolation','Get-YmccRecoverySnapshot','Get-YmccRecoverySnapshotOnce',
        'Get-YmccInstallJournal','Test-YmccRecoveryBytes','Set-YmccInstallJournal')) {
        $defs=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
        if ($defs.Count -ne 1) { throw "Missing or ambiguous function: $name" }
        . ([scriptblock]::Create($defs[0].Extent.Text))
    }
    # Only privilege is stubbed here; the production writer, validator, flush,
    # replace, on-disk reader and identity checks still execute.
    $dir=Join-Path $root 'committed-repair-journal'
    $null=[IO.Directory]::CreateDirectory($dir)
    $recoveryJournal=Join-Path $dir 'journal.json'
    $exePath=Join-Path $dir 'YeManCC.exe';$pcDir=Join-Path $dir 'PowerControl'
    $version='0.0.41';$sha256='a'*64
    foreach ($pending in @($true,$false)) {
        $operationId=if ($pending) {'first-install'} else {'repair-reinstall'}
        $original=[pscustomobject]@{schema=1;owner='YMCC.FullInstall';phase='applying';operationId=$operationId;version=$version;sha256=$sha256;exePath=$exePath;powerControl=$pcDir}
        $original|Add-Member -NotePropertyName rollbackBaselineUnverified -NotePropertyValue $true
        [IO.File]::WriteAllText($recoveryJournal,($original|ConvertTo-Json -Compress))
        $rejected=$false
        try { Set-YmccInstallJournal 'repair-required' -BaselineRestored } catch { $rejected=$_.Exception.Message -match 'UPDATE_RECOVERY_BASELINE_TRANSITION_INVALID' }
        Need ($rejected -and (Get-YmccInstallJournal).rollbackBaselineUnverified) 'unverified baseline could be marked restored'
        Set-YmccInstallJournal 'repair-required'
        Need ((Get-YmccInstallJournal).rollbackBaselineUnverified) 'failure did not preserve the unverified baseline'
        Set-YmccInstallJournal 'preparing'
        Set-YmccInstallJournal 'applying'
        Need ((Get-YmccInstallJournal).rollbackBaselineUnverified) 'a new apply forgot the unverified baseline'
        Set-YmccInstallJournal 'committed' -RepairPending:$pending
        $receipt=Get-YmccInstallJournal
        Need (!$receipt.PSObject.Properties['rollbackBaselineUnverified']) 'successful commit retained the stale baseline guard'
        Need ($receipt.phase -ceq 'committed' -and [bool]$receipt.repairPending -eq $pending) 'committed repair receipt did not round-trip'
        Need ($pending -or !$receipt.PSObject.Properties['repairPending']) 'clean commit retained repair authorization'
        if ($pending) {
            $foreign=$receipt.PSObject.Copy();$foreign.helperCreation='1'
            [IO.File]::WriteAllText($recoveryJournal,($foreign|ConvertTo-Json -Compress))
            $rejected=$false
            try { Set-YmccInstallJournal 'committed' -FinalizeCleanup } catch { $rejected=$_.Exception.Message -match 'UPDATE_RECOVERY_CLEANUP_TRANSITION_INVALID' }
            Need ($rejected -and (Get-YmccInstallJournal).repairPending) 'a different helper could clear the committed receipt'
            [IO.File]::WriteAllText($recoveryJournal,($receipt|ConvertTo-Json -Compress))
            Set-YmccInstallJournal 'committed' -FinalizeCleanup
            $clean=Get-YmccInstallJournal
            Need (!$clean.PSObject.Properties['repairPending'] -and $clean.phase -ceq 'committed' -and $clean.helperCreation -ceq $receipt.helperCreation) 'same helper did not finish cleanup receipt'
        }
        Need (!@(Get-ChildItem -LiteralPath $dir -Filter '*.tmp-*').Count) 'journal publication leaked temp files'
    }
    Write-Output 'PASS: real journal publish/readback preserves pending repair and clears it on a fresh clean commit'
    foreach ($mode in 'verified-rollback','no-rollback','ineligible-rollback','commit') {
        $operationId='successor-'+$mode
        $prior=@{operationId='prior-repair';version='0.0.40';sha256=('b'*64)}
        $original=[pscustomobject]@{schema=1;owner='YMCC.FullInstall';phase='authorized';operationId=$operationId;version=$version;sha256=$sha256;exePath=$exePath;powerControl=$pcDir;priorCommittedRepair=$prior}
        [IO.File]::WriteAllText($recoveryJournal,($original|ConvertTo-Json -Depth 4 -Compress))
        Set-YmccInstallJournal 'preparing'
        Set-YmccInstallJournal 'applying' -OrdinaryUndoId ('d'*32)
        $applying=Get-YmccInstallJournal
        Need ($applying.priorCommittedRepair.operationId -ceq 'prior-repair' -and $applying.ordinaryUndoId -ceq ('d'*32)) 'claim discarded prior repair or lost undo authority'
        if ($mode -eq 'commit') { Set-YmccInstallJournal 'committed' }
        else {
            Set-YmccInstallJournal 'repair-required' -BaselineRestored:($mode -ne 'no-rollback') -RestorePriorRepair:($mode -eq 'verified-rollback')
        }
        $saved=Get-YmccInstallJournal
        Need ([bool]$saved.PSObject.Properties['priorCommittedRepair'] -eq ($mode -eq 'verified-rollback')) "wrong prior repair disposition: $mode"
        Need ([bool]$saved.PSObject.Properties['ordinaryUndoId'] -eq ($mode -eq 'no-rollback')) "wrong undo disposition: $mode"
    }
    Write-Output 'PASS: prior repair survives only verified eligible rollback; unverified rollback keeps successor undo'
}
