[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputRoot)

$ErrorActionPreference='Stop'
$env:PSModulePath=(Join-Path $PSHOME 'Modules')+';'+$env:PSModulePath
$project=Split-Path -Parent $PSScriptRoot
$main=Join-Path $project 'native/main.cpp'
$sourceHash=(Get-FileHash -LiteralPath $main).Hash
$fixture=& (Join-Path $PSScriptRoot 'updater_handshake_pump_selftest.ps1') -OutputRoot $OutputRoot -PrepareRelaunch
$root=$fixture.root
$exeDir=Join-Path $root 'installed'
$pcDir=Join-Path $root 'PowerControl'
$null=New-Item -ItemType Directory -Path $exeDir,$pcDir
$exePath=Join-Path $exeDir 'cycle-window.exe'
$oldHash=(Get-FileHash -LiteralPath $fixture.outgoing).Hash
$newHash=(Get-FileHash -LiteralPath $fixture.incoming).Hash
if ($oldHash -ceq $newHash) { throw 'Fixture images are indistinguishable.' }
$version=(Get-Content (Join-Path $project 'version.json') -Raw -Encoding UTF8|ConvertFrom-Json).version
$helper=Join-Path $root 'emitted-helper.ps1'
$config=Join-Path $root 'config.json'
@{install=$exeDir;staging=(Join-Path $root 'staging');script=$helper;parentPid=1;version=$version;
    progress=(Join-Path $root 'update-progress.json')}|ConvertTo-Json|Set-Content -LiteralPath $config -Encoding UTF8
& node (Join-Path $PSScriptRoot 'updater_helper_extract.mjs') $main $config
if ($LASTEXITCODE -or (Get-FileHash -LiteralPath $main).Hash -cne $sourceHash) { throw 'Helper extraction or input binding failed.' }

# Extract only the real process, transaction, file and diagnostic functions.
# Do not execute the top-level installer or its device and service actions.
$tokens=$null
$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in @(
    'Initialize-YmccUpdaterProcessIdentity','Get-YmccUpdaterProcessIdentity','Stop-YmccUpdaterParent','Confirm-YmccRollbackChildExit',
    'Test-YmccRecoveryInteger','Initialize-YmccModuleJournalJson','Assert-YmccRecoveryDepth','Assert-YmccRecoveryDocument',
    'Get-YmccRecoverySnapshot','Get-YmccRecoverySnapshotOnce','Get-YmccInstallJournal','Test-YmccRecoveryBytes','Set-YmccInstallJournal',
    'Write-YmccRecoveryFile','Add-YmccInstallIssue','Test-YmccInstallDiskFull','Test-YmccRecoverySharingViolation',
    'Resolve-YmccDeckyPath','Get-YmccDeckyHash','Get-YmccOrdinaryFileHash','Set-YmccDeckyAtomic','Assert-YmccUpdateTargetWritable',
    'Clear-YmccManagedReadOnly','Test-YmccUpdaterUserSettingsTarget','Copy-YmccManagedFile','Confirm-YmccManagedCore',
    'Restore-OrdinaryFiles','Get-YmccLegacyInputArchive','Write-Utf8Atomic','Write-YmccInstallState',
    'Set-YmccInstallCheckpoint','Write-YmccInstallTrace'
)) {
    $defs=@($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true))
    if ($defs.Count -ne 1) { throw "Missing or ambiguous generated function: $name" }
    . ([scriptblock]::Create($defs[0].Extent.Text))
}
$source=[IO.File]::ReadAllText($helper).Replace([Environment]::NewLine,[string][char]10)
$start=$source.IndexOf("  Set-YmccInstallCheckpoint 'launch-new'")
$end=$source.IndexOf(('} finally {'+[char]10+'  try {'+[char]10+'  if (!$tdpRollbackIncomplete)'),$start)
if ($start -lt 0 -or $end -le $start) { throw 'Generated launch/catch boundary changed.' }
$launch=[scriptblock]::Create('try {'+[char]10+$source.Substring($start,$end-$start)+'}')

function Expect([bool]$Passed,[string]$Reason) { if (!$Passed) { throw $Reason } }
function Assert-YmccRecoveryAcl($Path) {
    Expect ([IO.Path]::GetFullPath($Path).StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or $Path -ieq $root) 'Unexpected journal location'
}
function Set-Acl($LiteralPath,$AclObject,$ErrorAction) { Assert-YmccRecoveryAcl $LiteralPath }
function Restore-YmccDeckyPackage($Transaction) { Expect (!$Transaction) 'Unexpected Decky operation' }
function Remove-YmccOrdinaryUndo($UndoRoot) { Expect (!$UndoRoot) 'Unexpected persistent undo root' }
function Set-UpdateProgress($Phase,$Message,$ErrorMessage) { $script:progress=$Phase }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CycleWindow {
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr hwnd,uint msg,UIntPtr w,IntPtr l,uint flags,uint timeout,out UIntPtr answer);
  public static bool Responds(long value,uint expected) {
    var hwnd=new IntPtr(value);uint pid;UIntPtr answer;
    return GetWindowThreadProcessId(hwnd,out pid)!=0 && pid==expected &&
      SendMessageTimeoutW(hwnd,0,UIntPtr.Zero,IntPtr.Zero,3,800,out answer)!=IntPtr.Zero;
  }
}
'@
function Read-Window($Process,$Path) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while (!(Test-Path -LiteralPath $Path) -and !$Process.HasExited -and $clock.ElapsedMilliseconds -lt 5000) {
        Start-Sleep -Milliseconds 25
    }
    $window=Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    $identity=Get-YmccUpdaterProcessIdentity -Process $Process
    Expect ($identity.Image -ieq $exePath -and $window.pid -eq $Process.Id -and
        $window.created -ceq $identity.Creation -and !$Process.HasExited) 'Fixture identity mismatch'
    $window
}

# Only the two images compiled above may start, and only at this one scratch path.
$children=[Collections.Generic.List[Diagnostics.Process]]::new()
function Start-Process($FilePath,$WorkingDirectory,$ArgumentList,[switch]$PassThru) {
    $expected=if($ArgumentList -and $ArgumentList[0] -ceq '--update-handshake'){$newHash}else{$oldHash}
    Expect ($FilePath -ceq $exePath -and $WorkingDirectory -ceq $exeDir -and $PassThru -and
        (Get-FileHash -LiteralPath $exePath).Hash -ceq $expected) 'Unexpected executable identity'
    $params=@{FilePath=$FilePath;WorkingDirectory=$WorkingDirectory;PassThru=$true;WindowStyle='Hidden'}
    if ($ArgumentList) { $params.ArgumentList=$ArgumentList }
    $child=Microsoft.PowerShell.Management\Start-Process @params
    $children.Add($child)
    $child
}
$operationId='isolated-cycle'
$sha256=$newHash.ToLowerInvariant()
$recoveryJournal=Join-Path $root 'recovery.json'
$state=Join-Path $root 'update-state.json'
$trace=$recoveryJournal+'.install-trace.json'
$handshakePath=Join-Path $root 'handshake.json'
$ordinaryUndoRoot=$null
$ordinaryUndoReplay=$null
$deckyTransaction=$null
$moduleTransaction=$null
$deckyPreparationLease=$null
$script:ymccTraceAuthorizedAt=$null
$script:ymccCoreWriteFailures=0
$script:ymccUnresolvedManagedLocks=0
$script:ymccInstallIssues=[ordered]@{}
$oldReady=Join-Path $root 'outgoing.json'
$rows=[Collections.Generic.List[object]]::new()
[IO.File]::Copy($fixture.outgoing,$exePath)
[IO.File]::WriteAllText($recoveryJournal,(@{
    schema=1;owner='YMCC.FullInstall';phase='authorized';operationId=$operationId;version=$version
    sha256=$sha256;exePath=$exePath;powerControl=$pcDir;authorizedAt=1000
}|ConvertTo-Json -Compress))
try {
    $parent=Start-Process -FilePath $exePath -WorkingDirectory $exeDir -PassThru -ArgumentList @('hung','--fixture-ready',('"'+$oldReady+'"'))
    foreach ($mode in 'late-hung','cycle-ok') {
        $failing=$mode -eq 'late-hung'
        $window=Read-Window $parent $oldReady
        $parentPid=$parent.Id
        $responsive=[CycleWindow]::Responds($window.hwnd,$parentPid)
        Expect ($responsive -ne $failing) "Wrong parent responsiveness: $mode"
        Set-YmccInstallJournal 'preparing'
        Set-YmccInstallJournal 'applying'
        $parentExitMode=Stop-YmccUpdaterParent $parentPid $exePath $window.created 1000 5000
        Expect ($parent.WaitForExit(0) -and $parentExitMode -ceq $(if($failing){'forced-owned-parent'}else{'graceful'})) "Unexpected parent exit: $parentExitMode"
        $rollbackFiles=Join-Path $root "rollback-$mode"
        $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
        Copy-YmccManagedFile $fixture.incoming $exeDir 'cycle-window.exe' 'program' -Core
        Confirm-YmccManagedCore
        Expect (!$script:ymccCoreWriteFailures -and $ordinaryFileLedger.Count -eq 1 -and
            $ordinaryFileLedger[0].backupHash -ieq $oldHash -and $ordinaryFileLedger[0].written) 'Failed to replace fixture with a verified preimage'
        $ordinaryRollbackPrepared=$true
        $rollbackChildExitConfirmed=$true
        $script:ymccStartupFailure=$null
        $script:ymccStartupExitCode=$null
        $newProcess=$null
        $recoveryProcess=$null
        $recoveryError=$null
        $updateCommitted=$false
        $rollbackSucceeded=$false
        $handshakeToken=[guid]::NewGuid().ToString('N')
        $handshakeTimeoutSeconds=if ($failing) { 3 } else { 10 }
        $ready=Join-Path $root "$mode.json"
        $deckyResumeArgs=@('--scenario',$mode,'--fixture-ready',('"'+$ready+'"'))
        . $launch
        $journal=Get-YmccInstallJournal
        $record=Get-Content -LiteralPath $trace -Raw | ConvertFrom-Json
        $phase=(Get-Content -LiteralPath $state -Raw|ConvertFrom-Json).phase
        $image=(Get-FileHash -LiteralPath $exePath).Hash
        if ($failing) {
            Expect ((Test-Path -LiteralPath "$ready.tick") -and !$updateCommitted -and $newProcess.WaitForExit(0) -and
                $rollbackChildExitConfirmed -and $rollbackSucceeded -and $image -ceq $oldHash -and $recoveryProcess -and
                $journal.phase -ceq 'repair-required' -and $phase -ceq 'rolled-back' -and $record.errorKind -ceq 'handshake-timeout' -and
                $record.rollback -ceq 'succeeded' -and $record.relaunch -ceq 'started' -and !(Test-Path -LiteralPath $handshakePath)) "Rollback failed: $errorMessage"
            $parent=$recoveryProcess
            $oldReady=$exePath+'.ready.json'
            [IO.File]::Copy($trace,(Join-Path $root 'rollback-trace.json'))
            [IO.File]::Copy($recoveryJournal,(Join-Path $root 'rollback-journal.json'))
        } else {
            $childWindow=Read-Window $newProcess $ready
            Expect ($updateCommitted -and $phase -ceq 'committed' -and $journal.phase -ceq 'committed' -and
                $record.outcome -ceq 'committed' -and !$journal.repairPending -and $image -ceq $newHash -and
                $script:progress -ceq 'completed' -and [CycleWindow]::Responds($childWindow.hwnd,$newProcess.Id)) "Retry failed: $errorMessage"
            Expect ($newProcess.CloseMainWindow() -and $newProcess.WaitForExit(5000) -and $newProcess.ExitCode -eq 0) 'Healthy child did not close gracefully'
        }
        $rows.Add([ordered]@{case=$mode;parent=$parentPid;parentResponsive=$responsive;parentExit=$parentExitMode;
            launched=$newProcess.Id;recovery=$recoveryProcess.Id;state=$phase;journal=$journal.phase;image=$image})
    }
    Expect ($children.Count -eq 4 -and !$children.Where({!$_.HasExited}).Count) 'Unexpected process count or surviving child'
    $result=[ordered]@{status='UPDATER_RELAUNCH_CYCLE_OK';source=$sourceHash;version=$version;rounds=$rows;processes=$children.Count;
        hardware='NOT_RUN';productInstall='NOT_RUN';protectedAcl='NOT_RUN';ordinaryFileRollback=$true}
    $result|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $root 'cycle.json') -Encoding UTF8
    $result|ConvertTo-Json -Depth 5
} finally {
    foreach ($child in $children) {
        if (!$child.HasExited) { $child.Kill(); $null=$child.WaitForExit(5000) }
        $child.Dispose()
    }
}
