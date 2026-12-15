param([Parameter(Mandatory=$true)][string]$EvidenceDir,
    [ValidateSet('tdp-backup-moved','replace-exe','prepare-launch','retire-old-input-archive','confirm-old-input-archive-retired')][string]$CrashAt,
    [switch]$CrashReplayOnly,[switch]$DirectoryLockOnly,[switch]$ReverseChild,[switch]$ForwardChild,[switch]$UserSettingsOnly,[switch]$ManagedRepairOnly)
$ErrorActionPreference='Stop'
$fixturePowerShell=(Get-Process -Id $PID).Path
$root=[IO.Path]::GetFullPath($EvidenceDir)
if (Test-Path -LiteralPath $root) { throw 'Use an unused scratch directory' }
$null=[IO.Directory]::CreateDirectory($root)
$sourceDir=Join-Path $root 'package'; $target=Join-Path $root 'install'; $rollbackFiles=Join-Path $root 'rollback'
$sandbox=$root;$installRoot=$root;$recoveryJournal=Join-Path $root 'fixture-ordinary-journal.json'
$helper=Join-Path $root 'emitted-helper.ps1'; $config=Join-Path $root 'config.json'
@{install=$target;staging=$sourceDir;script=$helper;progress=(Join-Path $root 'progress.json');parentPid=1;version='0.0.41'} |
    ConvertTo-Json | Set-Content -LiteralPath $config -Encoding UTF8
& node (Join-Path $PSScriptRoot 'updater_helper_extract.mjs') (Join-Path $PSScriptRoot '../native/main.cpp') $config
if ($LASTEXITCODE) { throw 'Helper extraction failed' }
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors.Message -join '; ') }
foreach ($name in @('Resolve-YmccDeckyPath','Get-YmccDeckyHash','Assert-YmccUpdateTargetWritable','Set-YmccDeckyAtomic',
    'Get-YmccDeckyInstallIssueKind','Add-YmccInstallIssue','Clear-YmccManagedReadOnly','Get-YmccOrdinaryFileHash','Copy-YmccManagedFile','Copy-YmccManagedTree','Retry-YmccManagedFiles','Confirm-YmccManagedCore','Restore-OrdinaryFiles','Test-YmccRecoverySharingViolation','Test-YmccInstallDiskFull',
    'Get-YmccLegacyInputArchive','Write-YmccInstallState','Write-Utf8Atomic','Set-UpdateProgress','Assert-FileMatch','Assert-TreeMatch','Copy-TreeChecked',
    'Rename-DirectoryChecked','Undo-YmccTdpUpdate','Write-YmccRecoveryFile','Read-YmccPawnioSwapIntent','Write-YmccPawnioSwapIntent','Clear-YmccPawnioSwapIntent','Recover-YmccPawnioInterruptedSwap','Test-AdditionalLayoutRootPayloads','Copy-AdditionalLayoutRootsChecked',
    'Read-YmccDeckyDocument','Read-YmccReverseFileIntent','Write-YmccReverseFileIntent','Clear-YmccReverseFileIntent','Recover-YmccReverseFileIntent',
    'Get-YmccOrdinaryUndoPath','New-YmccOrdinaryUndoRoot','Set-YmccOrdinaryUndoAcl','Write-YmccOrdinaryPreimage','Write-YmccOrdinaryUndoRecord',
    'Restore-YmccOrdinaryUndoRow','Restore-YmccOrdinaryDirectory','Remove-YmccUnpublishedDirectoryFile','Assert-YmccOrdinaryPreimage',
    'Read-YmccOrdinaryUndoRow','Test-YmccUpdaterUserSettingsTarget','Recover-YmccOrdinaryUndo','Copy-YmccPendingOrdinaryUndo','Remove-YmccOrdinaryUndo')) {
    $defs=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
    if ($defs.Count -ne 1) { throw "Missing or ambiguous function: $name" }
    . ([scriptblock]::Create($defs[0].Extent.Text))
}
function Assert-YmccRecoveryAcl([string]$Path) {
    Need (([IO.Path]::GetFullPath($Path)+'\').StartsWith($sandbox+'\',[StringComparison]::OrdinalIgnoreCase)) 'fixture authority port outside scratch'
}
function Set-Acl($LiteralPath,$AclObject,$ErrorAction) { Assert-YmccRecoveryAcl $LiteralPath }
$originalRenameScript=(Get-Item Function:\Rename-DirectoryChecked).ScriptBlock
function Rename-DirectoryChecked([string]$source,[string]$destination,[string]$label) {
    if ($TdpCollision -and $label -ceq 'PawnIO commit') {
        Need ([IO.Directory]::Exists($tdpBackup) -and ![IO.Directory]::Exists($destination)) 'collision fault did not hit the moved-old boundary'
        $null=Put $destination 'external-marker.txt' 'competing directory writer'
    }
    & $originalRenameScript $source $destination $label
}
function Need([bool]$Pass,[string]$Message) { if (!$Pass) { throw $Message } }
if ($ReverseChild -or $ForwardChild) {
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $old=Join-Path $root 'sidecar.bin'
    $null=[IO.Directory]::CreateDirectory($old)
    [IO.File]::WriteAllText((Join-Path $old 'before.txt'),'old directory bytes')
    $file=Join-Path $root 'incoming.bin'
    [IO.File]::WriteAllText($file,'original published bytes')
    if ($ForwardChild) {
        $body=(Get-Item Function:\Copy-YmccManagedFile).ScriptBlock.ToString()
        $anchor='try { [IO.Directory]::Move($target,$retired) }'
        Need ([regex]::Matches($body,[regex]::Escape($anchor)).Count -eq 1) 'forward move fault anchor is not unique'
        $body=$body.Replace($anchor,'try { [IO.Directory]::Move($target,$retired); [Diagnostics.Process]::GetCurrentProcess().Kill() }')
        & ([scriptblock]::Create($body)) $file $root 'sidecar.bin' 'Optional'
        throw 'forward child did not terminate'
    }
    Copy-YmccManagedFile $file $root 'sidecar.bin' 'Optional'
    Need ($ordinaryFileLedger[0].written -and $ordinaryFileLedger[0].retired) 'reverse fault did not reach a published file'
    $body=(Get-Item Function:\Restore-OrdinaryFiles).ScriptBlock.ToString()
    $anchor='try { [IO.File]::Move($target,$temporary) }'
    Need ([regex]::Matches($body,[regex]::Escape($anchor)).Count -eq 1) 'reverse move fault anchor is not unique'
    $body=$body.Replace($anchor,'try { [IO.File]::Move($target,$temporary); [Diagnostics.Process]::GetCurrentProcess().Kill() }')
    & ([scriptblock]::Create($body))
    throw 'reverse child did not terminate'
}
function Put([string]$Base,[string]$Relative,[string]$Value) {
    $path=Join-Path $Base $Relative
    $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
    [IO.File]::WriteAllText($path,$Value)
    return $path
}
if ($UserSettingsOnly) {
    $powerControlSource=$sourceDir; $pcDir=$target; $playerBlacklistExisted=$false
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $script:ymccInstallIssues=[ordered]@{}; $script:ymccCoreWriteFailures=0
    $configName='yeman-settings.json'; $backupName='yeman-settings.json.bak'
    $current=Put $target $configName '{"gamepad":{"mouseMode":"auto"},"extensions":{"bootModes":{"schema":1}}}'
    $backup=Put $target $backupName '{"gamepad":{"mouseMode":"off"}}'
    $before=(Get-FileHash -LiteralPath $current,$backup).Hash
    $null=Put $sourceDir 'YEMAN-SETTINGS.JSON' 'must not overwrite main'
    $null=Put $sourceDir 'yeman-settings.json.bak' 'must not overwrite backup'
    $null=Put $target 'settings-defaults-v1.json' 'old defaults'
    $null=Put $sourceDir 'settings-defaults-v1.json' 'new defaults'
    $contract=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../PowerControl/settings-baseline.json') -Raw | ConvertFrom-Json
    $owned=@($contract.legacyImports.path)+@($contract.independentUserFiles.path)+@($contract.independentUserFiles.backup | Where-Object { $_ })
    $owned+=@('game-custom.json.bak.corrupt-123','YEMAN-SETTINGS.JSON.corrupt-native-123','yeman-settings.json.before-user-reset-1','yeman-settings.json.bak.before-auto-recovery-1')
    . (Join-Path $PSScriptRoot 'settings-baseline-contract.ps1')
    $contractPaths=@($configName,$backupName)+$owned
    foreach ($relative in $contractPaths) {
        foreach ($suffix in @('', '/private.json', '.bak', '.bak.corrupt-1', '.corrupt-1', '.before-user-reset-1', '.before-upgrade-1', '.before-auto-recovery-1', '.before-bounded-recovery-1', '.before-backup-replacement-1', '.ymcc-retired-1', '.txt')) {
            $probe=$relative+$suffix
            Need ((Test-YmccUpdaterUserSettingsTarget $pcDir $probe) -eq (Test-YmccMutableSettingsPath $probe $contract)) ('contract parity mismatch for '+$probe)
        }
    }
    Need (!(Test-YmccUpdaterUserSettingsTarget $root 'install-sibling/game-custom.json')) 'unrelated root claimed'
    foreach ($pausePath in @('Sleep/quickapp_suspended.json','Sleep/manual-suspended/123.txt','Sleep/manual-suspended/.123.resume.json','Sleep/suspended/.123.suspend-pending.json')) {
        Need (Test-YmccUpdaterUserSettingsTarget $pcDir $pausePath) ('local pause recovery state is not protected '+$pausePath)
    }
    Need (!(Test-YmccUpdaterUserSettingsTarget $pcDir 'Sleep/manual-suspended-other/resource.json')) 'unrelated resource claimed by pause path exclusion'
    Need (!(Test-YmccUpdaterUserSettingsTarget $pcDir 'settings-defaults-v1.json')) 'immutable defaults claimed'
    $exeDir=Join-Path $root 'YeManCC'
    $legacyBackup=Put $exeDir 'PowerControl/yeman-settings.json.bak' 'legacy user backup'
    $legacySource=Put $root 'legacy-settings.payload' 'incoming legacy settings'
    Copy-YmccManagedFile $legacySource $exeDir 'PowerControl/yeman-settings.json.bak' 'YeManCC' -Core
    Copy-YmccManagedFile $legacySource $exeDir 'PowerControl/yeman-settings.json' 'YeManCC' -Core
    Need ([IO.File]::ReadAllText($legacyBackup) -ceq 'legacy user backup' -and
        ![IO.File]::Exists((Join-Path $exeDir 'PowerControl/yeman-settings.json')) -and !$ordinaryFileLedger.Count) 'Legacy PowerControl copy replaced or seeded user settings'
    Need (Test-YmccUpdaterUserSettingsTarget $root 'YeManCC/PowerControl/game-custom.json.before-upgrade-1') 'Legacy PowerControl replay does not recognize a protected archive'
    Need (Test-YmccUpdaterUserSettingsTarget $exeDir 'PowerControl/Sleep' -ProtectContainers) 'Legacy configuration container is not protected'
    Need (!(Test-YmccUpdaterUserSettingsTarget $exeDir 'PowerControl/settings-defaults-v1.json' -ProtectContainers)) 'Managed legacy child incorrectly protected'
    $ownedBefore=@{}
    foreach ($relative in $owned) {
        $p=Put $target $relative ('user bytes '+$relative)
        $ownedBefore[$p]=(Get-FileHash -LiteralPath $p).Hash
        $null=Put $sourceDir $relative ('incoming bytes '+$relative)
    }
    $copyBlock=[regex]::Match([IO.File]::ReadAllText($helper),'(?m)^[ \t]*\$powerControlExclusions=@[^\r\n]*\r?\n(?:[ \t]*[^\r\n]*\$powerControlExclusions[^\r\n]*\r?\n)*?[ \t]*Copy-YmccManagedTree \$powerControlSource \$pcDir ''PowerControl'' \$powerControlExclusions\r?$')
    Need $copyBlock.Success 'emitted PowerControl copy block missing'
    $copy=[scriptblock]::Create($copyBlock.Value)
    $userLock=[IO.File]::Open((Join-Path $pcDir 'game-custom.json'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    try { . $copy; Retry-YmccManagedFiles } finally { $userLock.Dispose() }
    Need (!$script:ymccInstallIssues.Count) 'protected file lock leaked into managed copy'
    Need (((Get-FileHash -LiteralPath $current,$backup).Hash -join ',') -ceq ($before -join ',')) 'managed copy changed user settings or backup'
    $changed=@($ownedBefore.Keys | Where-Object { (Get-FileHash -LiteralPath $_).Hash -cne $ownedBefore[$_] })
    Need (!$changed.Count) ('managed copy changed user-owned files: '+(($changed | Sort-Object) -join ', '))
    Need ($ordinaryFileLedger.Count -eq 1 -and $ordinaryFileLedger[0].relative -eq 'settings-defaults-v1.json') 'user settings entered the managed transaction'
    Need ([IO.File]::ReadAllText((Join-Path $target 'settings-defaults-v1.json')) -ceq 'new defaults') 'managed defaults did not update'
    Restore-OrdinaryFiles
    Need ([IO.File]::ReadAllText((Join-Path $target 'settings-defaults-v1.json')) -ceq 'old defaults') 'managed defaults did not roll back'
    Need (((Get-FileHash -LiteralPath $current,$backup).Hash -join ',') -ceq ($before -join ',')) 'rollback changed user settings or backup'
    foreach ($p in $ownedBefore.Keys) { Need ((Get-FileHash -LiteralPath $p).Hash -ceq $ownedBefore[$p]) ('rollback changed '+$p) }
    # A file at a parent path must not retire a directory containing settings.
    $parentPayload=Put $root 'directory-as-file.bin' 'incoming ordinary file'
    $ordinaryFileLedger.Clear()
    foreach ($relative in @('ui-background','SLEEP')) {
        Copy-YmccManagedFile $parentPayload $pcDir $relative 'PowerControl'
        Need ([IO.Directory]::Exists((Join-Path $pcDir $relative))) ('managed file displaced configuration directory '+$relative)
    }
    Copy-YmccManagedFile $parentPayload $root 'install' 'AdditionalLayout'
    Need ([IO.Directory]::Exists($pcDir)) 'managed file displaced configuration root'
    Need (!$ordinaryFileLedger.Count) 'configuration directories entered the managed ledger'
    foreach ($p in $ownedBefore.Keys) { Need ((Get-FileHash -LiteralPath $p).Hash -ceq $ownedBefore[$p]) ('parent collision changed '+$p) }
    $managedSibling=Join-Path $pcDir 'ui-background/managed-resource.dat'
    Copy-YmccManagedFile $parentPayload $pcDir 'ui-background/managed-resource.dat' 'PowerControl'
    Need ([IO.File]::ReadAllText($managedSibling) -ceq 'incoming ordinary file') 'parent protection blocked a managed child'
    Restore-OrdinaryFiles
    Need (![IO.File]::Exists($managedSibling)) 'managed child did not roll back'
    $pcDir=Join-Path $root 'fresh-install'; $ordinaryFileLedger.Clear(); . $copy
    Need (!(Test-Path -LiteralPath (Join-Path $pcDir $configName)) -and !(Test-Path -LiteralPath (Join-Path $pcDir $backupName))) 'managed copy seeded user settings from the package'
    foreach ($relative in $owned) { Need (!(Test-Path -LiteralPath (Join-Path $pcDir $relative))) ('managed copy seeded '+$relative) }
    $pcDir=Join-Path $root 'unprotected-control'; $ordinaryFileLedger.Clear()
    $controlMain=Put $pcDir $configName 'user main'; $controlBackup=Put $pcDir $backupName 'user backup'
    $guardLine='(?m)^[ \t]*\$powerControlExclusions \+= @\(''yeman-settings\.json'',''yeman-settings\.json\.bak''\)\r?\n'
    Need ([regex]::Matches($copyBlock.Value,$guardLine).Count -eq 1) 'user-settings guard mutation anchor missing or ambiguous'
    $legacyPcDir=$pcDir
    $ordinaryUndoRoot=New-YmccOrdinaryUndoRoot ([guid]::NewGuid().ToString('N'))
    $null=Put $legacyPcDir 'settings-defaults-v1.json' 'pre-update defaults'
    $historicalChild=Put $legacyPcDir 'ui-background/dynamic.json' 'user background before interrupted update'
    # Recreate an older updater claiming user files, using real durable rows.
    & {
        $pcDir=$null
        foreach ($relative in @($configName,$backupName,'game-custom.json','game-custom.json.bak','game-custom.json.bak.corrupt-123','settings-defaults-v1.json')) {
            Copy-YmccManagedFile (Join-Path $sourceDir $relative) $legacyPcDir $relative 'PowerControl'
        }
        Copy-YmccManagedFile $parentPayload $legacyPcDir 'ui-background' 'PowerControl'
        Copy-YmccManagedFile $legacySource $exeDir 'PowerControl/yeman-settings.json' 'YeManCC' -Core
    }
    Need ([IO.File]::ReadAllText($controlMain) -ceq 'must not overwrite main' -and [IO.File]::ReadAllText($controlBackup) -ceq 'must not overwrite backup') 'unprotected control did not reproduce both overwrites'
    Need ([IO.File]::Exists((Join-Path $legacyPcDir 'ui-background'))) 'historical control did not displace the directory'
    Need (@(Get-ChildItem -LiteralPath $ordinaryUndoRoot -Filter '*.json').Count -eq 8) 'unprotected control did not publish eight undo rows'
    $replayPaths=@($configName,$backupName,'game-custom.json','game-custom.json.bak','game-custom.json.bak.corrupt-123') | ForEach-Object { Join-Path $pcDir $_ }
    $replayBefore=(Get-FileHash -LiteralPath $replayPaths).Hash -join ','
    $replay=Recover-YmccOrdinaryUndo $ordinaryUndoRoot
    Need ($replay.conflicts -eq 6 -and !$replay.blocked.Count -and !$replay.pending.Count) 'old user rows did not register as six ownership conflicts'
    Need ([IO.File]::ReadAllText((Join-Path $exeDir 'PowerControl/yeman-settings.json')) -ceq 'incoming legacy settings') 'old replay consumed user bytes in the legacy directory'
    Need (((Get-FileHash -LiteralPath $replayPaths).Hash -join ',') -ceq $replayBefore) 'legacy replay modified or removed user-owned bytes'
    Need ([IO.File]::ReadAllText((Join-Path $pcDir 'settings-defaults-v1.json')) -ceq 'pre-update defaults') 'legacy replay failed to restore managed defaults'
    Need ([IO.File]::ReadAllText($historicalChild) -ceq 'user background before interrupted update') 'legacy replay did not restore the displaced configuration directory'
    Need (@(Get-ChildItem -LiteralPath $ordinaryUndoRoot -Filter '*.json').Count -eq 8) 'legacy replay removed recovery evidence'
    # A bundled INI is a fresh-install seed, not a managed preference update.
    $pcDir=Join-Path $root 'mem-reduct-seed'; $ordinaryFileLedger.Clear(); $ordinaryUndoRoot=$null
    $ini='MG-AUTO/memreduct.ini'; $iniSource=Put $sourceDir $ini 'factory configuration'
    $iniTarget=Put $pcDir $ini 'user configuration'
    $iniLock=[IO.File]::Open($iniTarget,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    try { Copy-YmccManagedFile $iniSource $pcDir $ini 'PowerControl' } finally { $iniLock.Dispose() }
    Need ([IO.File]::ReadAllText($iniTarget) -ceq 'user configuration' -and !$ordinaryFileLedger.Count) 'bundled INI overwrote or enrolled user configuration'
    [IO.File]::Delete($iniTarget)
    Copy-YmccManagedFile $iniSource $pcDir $ini 'PowerControl'
    Need ([IO.File]::ReadAllText($iniTarget) -ceq 'factory configuration' -and $ordinaryFileLedger.Count -eq 1) 'bundled INI failed to seed missing configuration'
    Restore-OrdinaryFiles
    Need (![IO.File]::Exists($iniTarget)) 'INI seed did not roll back'
    [IO.Directory]::CreateDirectory($iniTarget) | Out-Null
    $null=Put $iniTarget 'keep.txt' 'unexpected directory with user data'
    $ordinaryFileLedger.Clear()
    Copy-YmccManagedFile $iniSource $pcDir $ini 'PowerControl'
    Need ([IO.File]::Exists((Join-Path $iniTarget 'keep.txt')) -and !$ordinaryFileLedger.Count) 'bundled INI displaced an occupied path'
    Write-Output 'PASS: bundled Mem Reduct INI preserves locked existing settings and occupied directories, seeds missing files and rolls back the seed'
    $pcDir=Join-Path $root 'mem-reduct-durable'; $ordinaryFileLedger.Clear()
    $ordinaryUndoRoot=New-YmccOrdinaryUndoRoot ([guid]::NewGuid().ToString('N'))
    $iniTarget=Join-Path $pcDir $ini
    $copyBody=(Get-Item Function:\Copy-YmccManagedFile).ScriptBlock.ToString()
    $moveAnchor='try { [IO.File]::Move($temporary,$target) }'
    Need ([regex]::Matches($copyBody,[regex]::Escape($moveAnchor)).Count -eq 1) 'late writer fault anchor is not unique'
    $copyBody=$copyBody.Replace($moveAnchor,'[IO.File]::Copy($Source,$target,$false); '+$moveAnchor)
    & ([scriptblock]::Create($copyBody)) $iniSource $pcDir $ini 'PowerControl'
    Need ([IO.File]::ReadAllText($iniTarget) -ceq 'factory configuration' -and !$ordinaryFileLedger[0].written) 'identical late writer was not the source of the file'
    $replay=Recover-YmccOrdinaryUndo $ordinaryUndoRoot
    Need ([IO.File]::Exists($iniTarget) -and [IO.File]::ReadAllText($iniTarget) -ceq 'factory configuration') 'durable recovery deleted the competing INI with identical template bytes'
    Need (!$replay.conflicts -and !$replay.blocked.Count -and !$replay.pending.Count -and !@(Get-ChildItem -LiteralPath $ordinaryUndoRoot -Filter '*.json').Count) 'optional user seed still enrolled in durable recovery'
    [IO.File]::Delete($iniTarget); $ordinaryFileLedger.Clear()
    Copy-YmccManagedFile $iniSource $pcDir $ini 'PowerControl'
    Need ($ordinaryFileLedger[0].written -and [IO.File]::ReadAllText($iniTarget) -ceq 'factory configuration' -and !@(Get-ChildItem -LiteralPath $ordinaryUndoRoot -Filter '*.json').Count) 'successful seed not published outside durable recovery'
    $oldIniRow=[pscustomobject]@{undoKey=('0001-'+[guid]::NewGuid().ToString('N'));backupHash='';expected=(Get-YmccOrdinaryFileHash $iniTarget);readOnly=$false}
    Write-YmccOrdinaryUndoRecord $ordinaryUndoRoot $iniTarget $oldIniRow
    $legacyIniRelative='PowerControl/'+$ini
    $oldLegacyIni=Put $exeDir $legacyIniRelative 'legacy preferences'
    Copy-YmccManagedFile $iniSource $exeDir $legacyIniRelative 'YeManCC'
    Need ([IO.File]::ReadAllText($oldLegacyIni) -ceq 'legacy preferences') 'legacy program subtree overwrote existing Mem Reduct preferences'
    [IO.File]::Delete($oldLegacyIni)
    Copy-YmccManagedFile $iniSource $exeDir $legacyIniRelative 'YeManCC'
    Need ([IO.File]::ReadAllText($oldLegacyIni) -ceq 'factory configuration' -and @(Get-ChildItem -LiteralPath $ordinaryUndoRoot -Filter '*.json').Count -eq 1) 'legacy INI was not seeded outside durable recovery'
    $oldIniRow.undoKey=('0002-'+[guid]::NewGuid().ToString('N'))
    Write-YmccOrdinaryUndoRecord $ordinaryUndoRoot $oldLegacyIni $oldIniRow
    $replay=Recover-YmccOrdinaryUndo $ordinaryUndoRoot
    Need ($replay.conflicts -eq 2 -and !$replay.blocked.Count -and !$replay.pending.Count -and ([IO.File]::ReadAllText($iniTarget) -ceq 'factory configuration') -and ([IO.File]::ReadAllText($oldLegacyIni) -ceq 'factory configuration')) 'obsolete INI records still authorize deleting matching user bytes'
    Write-Output 'PASS: durable recovery preserves an identical late INI writer, does not enroll new seeds, and skips old INI rows in both layouts'
    Write-Output ('PASS: emitted updater preserved '+(2+$owned.Count)+' canonical user paths and legacy primary/backup; '+($contractPaths.Count*12)+' contract comparisons; six old user undo rows skipped, managed defaults and historical directory restored')
    return
}
$configPath=Put $target '01-config.json' '{ broken'
[IO.File]::SetAttributes($configPath,[IO.FileAttributes]::ReadOnly)
$lockedPath=Put $target '02-locked.bin' 'old locked'
$dirPath=Put $target '03-wrong-type.json\old.txt' 'directory data'
$userPath=Put $target 'Sleep\player-blacklist.txt' 'keep byte for byte'
foreach ($file in @('01-config.json','02-locked.bin','03-wrong-type.json','04-following.bin','Sleep\player-blacklist.txt')) {
    $null=Put $sourceDir $file ('new '+$file)
}
$ordinaryFileLedger=[Collections.Generic.List[object]]::new()
$script:ymccInstallIssues=[ordered]@{}; $script:ymccCoreWriteFailures=0
$lock=[IO.File]::Open($lockedPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
try {
    Copy-YmccManagedTree $sourceDir $target 'PowerControl' @('Sleep\player-blacklist.txt')
    Need (!$script:ymccInstallIssues['PowerControl']) 'transient lock counted as final failure before retry'
    Retry-YmccManagedFiles
    Need ($script:ymccInstallIssues['PowerControl'] -eq 1 -and $script:ymccInstallIssues['old-file-backup'] -eq 1) 'locked optional file not reported'
    Need ($script:ymccCoreWriteFailures -eq 0) 'optional lock marked core failure'
    Need ([IO.File]::ReadAllText($configPath) -ceq 'new 01-config.json') 'bad read-only config was not covered'
    Need ([IO.File]::ReadAllText((Join-Path $target '03-wrong-type.json')) -ceq 'new 03-wrong-type.json') 'old wrong-type directory blocked replacement'
    Need ([IO.File]::ReadAllText((Join-Path $target '04-following.bin')) -ceq 'new 04-following.bin') 'copy stopped after optional failure'
    Need ([IO.File]::ReadAllText($userPath) -ceq 'keep byte for byte') 'excluded user data was changed'
    $core=Put $sourceDir 'new-exe.bin' 'new core'; $after=Put $sourceDir 'other.bin' 'other core'
    Copy-YmccManagedFile $core $target '02-locked.bin' 'YeManCC' -Core
    Copy-YmccManagedFile $after $target 'later-core.bin' 'YeManCC' -Core
    Retry-YmccManagedFiles
    Need ($script:ymccCoreWriteFailures -eq 1 -and [IO.File]::Exists((Join-Path $target 'later-core.bin'))) 'locked core file did not allow following file, or was not reported'
} finally { $lock.Dispose() }
$missing=Put $sourceDir 'YeManCC.exe' 'new executable bytes'
Copy-YmccManagedFile $missing $target 'YeManCC.exe' 'YeManCC' -Core
Need ([IO.File]::ReadAllText((Join-Path $target 'YeManCC.exe')) -ceq 'new executable bytes') 'missing old executable blocked new bytes'
Restore-OrdinaryFiles
Need ([IO.File]::ReadAllText($configPath) -ceq '{ broken') 'original config rollback failed'
Need ([bool]([IO.File]::GetAttributes($configPath) -band [IO.FileAttributes]::ReadOnly)) 'original read-only bit was lost'
Need ([IO.File]::ReadAllText($dirPath) -ceq 'directory data') 'isolated directory rollback failed'
Need ([IO.File]::ReadAllText($lockedPath) -ceq 'old locked') 'locked preimage changed'
Need (![IO.File]::Exists((Join-Path $target 'YeManCC.exe'))) 'new file survived rollback'
Need (!@(Get-ChildItem -LiteralPath $target -Filter '.ymcc-incoming*' -Force).Count) 'temporary file leaked'
$version='0.0.41'
$state=Join-Path $root 'update-state.json'; [IO.File]::WriteAllText($state,'old state')
$stateLock=[IO.File]::Open($state,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
try { Write-YmccInstallState 'launching' } finally { $stateLock.Dispose() }
Need ($script:ymccInstallIssues['write-state'] -eq 1 -and [IO.File]::ReadAllText($state) -ceq 'old state') 'locked diagnostic state was not isolated from install'
$coreSource=Join-Path $root 'core-package'; $coreTarget=Join-Path $root 'core-install'
$oldConfig=Put $coreTarget 'app.config.json' 'bad legacy config'
$null=Put $coreSource 'app.config.json' 'new config'; $null=Put $coreSource 'index.html' 'new UI'
$oldConfigLock=[IO.File]::Open($oldConfig,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
try { Copy-YmccManagedTree $coreSource $coreTarget 'Program' @() -Core; Retry-YmccManagedFiles } finally { $oldConfigLock.Dispose() }
Need ($script:ymccInstallIssues['Program'] -eq 1 -and $script:ymccCoreWriteFailures -eq 1 -and [IO.File]::Exists((Join-Path $coreTarget 'index.html'))) 'ordinary app config blocked core UI copy or increased the core failure count'
$emitted=[IO.File]::ReadAllText($helper)
$gate=$emitted.IndexOf("throw ('UPDATE_CORE_FILES_INCOMPLETE:")
Need ($gate -gt $emitted.IndexOf('Copy-YmccManagedTree $programSource') -and $gate -lt $emitted.IndexOf('Start-Process -FilePath $exePath -WorkingDirectory $exeDir -ArgumentList')) 'core failure must be tested after copy but before launch'
Write-Output 'PASS: overwrite, optional/core locks, later copies, rollback, protected user file, and diagnostic failure'

function Test-ManagedPreimageIntegrity {
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $script:ymccInstallIssues=[ordered]@{}
    $script:ymccCoreWriteFailures=0
    $rollbackFiles=Join-Path $root 'preimage-integrity-rollback'
    $installed=Join-Path $root 'preimage-integrity-installed'
    $incoming=Join-Path $root 'preimage-integrity-incoming'
    $targetPath=Put $installed 'index.html' 'verified original UI'
    $incomingFile=Put $incoming 'index.html' 'new UI'
    Copy-YmccManagedFile $incomingFile $installed 'index.html' 'Program' -Core
    Need ($ordinaryFileLedger.Count -eq 1 -and $ordinaryFileLedger[0].written -and $ordinaryFileLedger[0].backup) 'preimage fixture failed to apply its replacement'
    [IO.File]::WriteAllText($ordinaryFileLedger[0].backup,'corrupt backup')
    $refused=$false
    try { Restore-OrdinaryFiles } catch { $refused=$_.Exception.Message -like 'UPDATE_ROLLBACK_FILES_INCOMPLETE:*' }
    Need ($refused -and $script:ymccInstallIssues['rollback-file'] -eq 1 -and [IO.File]::ReadAllText($targetPath) -ceq 'new UI') 'rollback accepted changed preimage or changed the installed bytes'
    [IO.File]::WriteAllText($ordinaryFileLedger[0].backup,'verified original UI')
    Restore-OrdinaryFiles
    Need ([IO.File]::ReadAllText($targetPath) -ceq 'verified original UI') 'rollback did not recover the verified bytes when retried'
    Write-Output 'PASS: changed preimage rejected; verified original bytes restored on retry'
}
Test-ManagedPreimageIntegrity

function Test-ManagedPreimageLock([switch]$Core) {
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $script:ymccInstallIssues=[ordered]@{}
    $script:ymccCoreWriteFailures=0
    $kind=if($Core){'core'}else{'optional'}
    $rollbackFiles=Join-Path $root "range-lock-$kind-rollback"
    $installed=Join-Path $root "range-lock-$kind-installed"
    $incoming=Join-Path $root "range-lock-$kind-incoming"
    $old='o'*200000
    $targetPath=Put $installed 'index.html' $old
    $incomingFile=Put $incoming 'index.html' 'new UI'
    $hold=[IO.File]::Open($targetPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::Read -bor [IO.FileShare]::Delete))
    try {
        $hold.Lock(130000,20)
        try {
            Copy-YmccManagedFile $incomingFile $installed 'index.html' 'Program' -Core:$Core
            Need ($ordinaryFileLedger.Count -eq 1 -and !$ordinaryFileLedger[0].written -and $ordinaryFileLedger[0].pending) "$kind copy did not wait for a verified preimage under a byte-range lock"
        } finally { $hold.Unlock(130000,20) }
    } finally { $hold.Dispose() }
    Need ([IO.File]::ReadAllText($targetPath) -ceq $old) 'core changed before a good preimage was available'
    Retry-YmccManagedFiles
    Need (!$script:ymccCoreWriteFailures -and $ordinaryFileLedger[0].backupHash -and [IO.File]::ReadAllText($targetPath) -ceq 'new UI') 'unlocked core preimage did not allow retry'
    Restore-OrdinaryFiles
    Need ([IO.File]::ReadAllText($targetPath) -ceq $old) 'core retry did not roll back byte-for-byte'
    Write-Output "PASS: byte-range locked $kind file waits for a verified preimage, then applies and reverses"
}
Test-ManagedPreimageLock -Core
Test-ManagedPreimageLock

function Test-ManagedMappedFileRetry {
    foreach ($case in @('released','persistent','denied')) {
        $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
        $script:ymccInstallIssues=[ordered]@{}
        $script:ymccCoreWriteFailures=0
        $script:ymccUnresolvedManagedLocks=0
        $rollbackFiles=Join-Path $root "mapped-$case-rollback"
        $installed=Join-Path $root "mapped-$case-installed"
        $targetPath=Put $installed 'sidecar.bin' 'old sidecar'
        $incomingFile=Put (Join-Path $root "mapped-$case-incoming") 'sidecar.bin' 'new sidecar'
        $forcedHresult=if ($case -eq 'denied') { -2147024891 } else { -2147023672 }
        function Get-YmccOrdinaryFileHash([string]$Path) {
            if ($forcedHresult -and $Path -ceq $targetPath) { throw [IO.IOException]::new('fixture publish preflight error',$forcedHresult) }
            Get-YmccDeckyHash $Path
        }
        Copy-YmccManagedFile $incomingFile $installed 'sidecar.bin' 'Optional'
        Need ([bool]$ordinaryFileLedger[0].pending -eq ($case -ne 'denied')) 'mapped-file publish failure was not distinguished from access denial'
        Need ([IO.File]::ReadAllText($targetPath) -ceq 'old sidecar') 'failed optional publication changed original bytes'
        if ($case -eq 'released') { $forcedHresult=0 }
        Retry-YmccManagedFiles
        $expected=if ($case -eq 'released') { 'new sidecar' } else { 'old sidecar' }
        Need ([IO.File]::ReadAllText($targetPath) -ceq $expected -and !$ordinaryFileLedger[0].pending) 'mapped-file retry did not reach the expected terminal outcome'
        Need ($script:ymccUnresolvedManagedLocks -eq [int]($case -eq 'persistent') -and !$script:ymccCoreWriteFailures) 'optional mapped-file deferral was not counted correctly'
    }
    Write-Output 'PASS: mapped-file publish retries after release, preserves repair debt if persistent, and does not retry access denial'
}
Test-ManagedMappedFileRetry

function Test-ManagedReplaceDenialRetry {
    $copy=(Get-Item Function:\Copy-YmccManagedFile).ScriptBlock.ToString()
    $replace='[IO.File]::Replace($temporary,$target,[NullString]::Value)'
    Need (([regex]::Matches($copy,[regex]::Escape($replace))).Count -eq 1) 'fixture cannot identify managed publication'
    $fault='if ($faultState.Active) { throw [IO.IOException]::new("fixture replace could not remove target",-2147023721) }; '
    Set-Item Function:\local:Copy-YmccManagedFile -Value ([scriptblock]::Create($copy.Replace($replace,$fault+$replace)))
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $script:ymccInstallIssues=[ordered]@{}
    $script:ymccCoreWriteFailures=0
    $script:ymccUnresolvedManagedLocks=0
    $installed=Join-Path $root 'replace-denied-installed'
    $rollbackFiles=Join-Path $root 'replace-denied-rollback'
    $targetPath=Put $installed 'sidecar.bin' 'old bytes'
    $incomingFile=Put (Join-Path $root 'replace-denied-source') 'sidecar.bin' 'new bytes'
    [IO.File]::SetAttributes($targetPath,[IO.File]::GetAttributes($targetPath) -bor [IO.FileAttributes]::ReadOnly)
    $faultState=@{Active=$true}
    Copy-YmccManagedFile $incomingFile $installed 'sidecar.bin' 'Optional'
    Need ($ordinaryFileLedger[0].pending -and [IO.File]::ReadAllText($targetPath) -ceq 'old bytes') 'replace denial did not queue a retry with unchanged old bytes'
    Need ([bool]([IO.File]::GetAttributes($targetPath) -band [IO.FileAttributes]::ReadOnly)) 'failed replacement cleared the original read-only attribute'
    $faultState.Active=$false
    Retry-YmccManagedFiles
    Need ($ordinaryFileLedger[0].written -and !$ordinaryFileLedger[0].pending -and !$script:ymccInstallIssues.Optional -and
        [IO.File]::ReadAllText($targetPath) -ceq 'new bytes') 'released replace denial did not recover'
    Restore-OrdinaryFiles
    Need ([IO.File]::ReadAllText($targetPath) -ceq 'old bytes') 'replace denial lost its rollback preimage'
    Write-Output 'PASS: transient atomic replacement denial retries and keeps a reversible preimage'
}
Test-ManagedReplaceDenialRetry

function Test-ManagedRollbackReplaceDenial {
    $restore=(Get-Item Function:\Set-YmccDeckyAtomic).ScriptBlock
    function Set-YmccDeckyAtomic([string]$Root,[string]$Relative,[string]$Source,[byte[]]$Bytes,[string]$Expected) {
        $fault.Attempts++
        if ($fault.Persistent -or $fault.Attempts -eq 1) { throw [IO.IOException]::new('fixture rollback could not remove target',-2147023721) }
        & $restore $Root $Relative $Source $Bytes $Expected
    }
    foreach ($persistent in @($false,$true)) {
        $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
        $script:ymccCoreWriteFailures=0
        $script:ymccInstallIssues=[ordered]@{}
        $installed=Join-Path $root "rollback-replace-$persistent-installed"
        $rollbackFiles=Join-Path $root "rollback-replace-$persistent-backup"
        $targetPath=Put $installed 'index.html' 'old core'
        $incomingFile=Put (Join-Path $root "rollback-replace-$persistent-source") 'index.html' 'new core'
        Copy-YmccManagedFile $incomingFile $installed 'index.html' 'Program' -Core
        Need ($ordinaryFileLedger[0].written -and [IO.File]::ReadAllText($targetPath) -ceq 'new core') 'fixture did not publish the new file'
        $fault=@{Persistent=$persistent;Attempts=0}
        if ($persistent) {
            $blocked=$false
            try { Restore-OrdinaryFiles } catch { $blocked=$_.Exception.Message -ceq 'UPDATE_ROLLBACK_FILES_INCOMPLETE: 1' }
            Need ($blocked -and $fault.Attempts -eq 3 -and [IO.File]::ReadAllText($targetPath) -ceq 'new core') 'persistent rollback denial did not exhaust its budget safely'
            Need ([IO.File]::ReadAllText($ordinaryFileLedger[0].backup) -ceq 'old core') 'persistent rollback denial lost the original preimage'
            $fault.Persistent=$false
        }
        Restore-OrdinaryFiles
        Need ($fault.Attempts -eq $(if($persistent){4}else{2}) -and [IO.File]::ReadAllText($targetPath) -ceq 'old core') 'rollback did not retry atomic replacement after release'
    }
    Write-Output 'PASS: rollback retries transient atomic replacement denial and preserves preimage after budget exhaustion'
}
Test-ManagedRollbackReplaceDenial

function Test-ManagedPostWriteReadback {
    $hashFile=(Get-Item Function:\Get-YmccDeckyHash).ScriptBlock
    function Get-YmccDeckyHash([string]$Path) {
        if ($fault.Locked -and $Path -ceq $targetPath -and $ordinaryFileLedger.Count -and $ordinaryFileLedger[0].written) {
            throw [IO.IOException]::new('fixture post-publication read lock',-2147024864)
        }
        if (!$fault.Locked -and $Path -ceq $incomingFile) { throw 'readback must not restage or hash the package source' }
        & $hashFile $Path
    }
    foreach ($scenario in @('released','persistent','changed')) {
        $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
        $script:ymccInstallIssues=[ordered]@{}
        $script:ymccCoreWriteFailures=0
        $script:ymccUnresolvedManagedLocks=0
        $fault=@{Locked=$true}
        $installed=Join-Path $root "readback-$scenario-installed"
        $rollbackFiles=Join-Path $root "readback-$scenario-rollback"
        $targetPath=Put $installed 'sidecar.bin' 'original bytes'
        $incomingFile=Put (Join-Path $root "readback-$scenario-incoming") 'sidecar.bin' 'new bytes'
        Copy-YmccManagedFile $incomingFile $installed 'sidecar.bin' 'Optional'
        $entry=$ordinaryFileLedger[0]
        Need ($entry.written -and $entry.pending -and !$script:ymccInstallIssues.Optional) 'post-write sharing did not queue readback'
        Need ([IO.File]::ReadAllText($targetPath) -ceq 'new bytes') 'first publication did not install new bytes'
        if ($scenario -ne 'persistent') { $fault.Locked=$false }
        if ($scenario -eq 'changed') { [IO.File]::WriteAllText($targetPath,'competing writer') }
        Retry-YmccManagedFiles
        Need (!$entry.pending -and !$script:ymccCoreWriteFailures) 'readback retry did not drain optional entry'
        Need ($script:ymccUnresolvedManagedLocks -eq [int]($scenario -eq 'persistent') -and [int]$script:ymccInstallIssues.Optional -eq [int]($scenario -ne 'released')) 'readback retry misclassified final outcome'
        $expected=if($scenario -eq 'changed'){'competing writer'}else{'new bytes'}
        Need ([IO.File]::ReadAllText($targetPath) -ceq $expected) 'readback retry rewrote the destination'
        if ($scenario -eq 'released') {
            Restore-OrdinaryFiles
            Need ([IO.File]::ReadAllText($targetPath) -ceq 'original bytes') 'readback retry lost original rollback data'
        }
    }
    Write-Output 'PASS: post-write sharing retries hash only, keeps original rollback data, and preserves competing writes'
}
Test-ManagedPostWriteReadback

function Test-RetiredDirectoryPublishFailure {
    $resolvePath=(Get-Item Function:\Resolve-YmccDeckyPath).ScriptBlock
    function Resolve-YmccDeckyPath([string]$Root,[string]$Relative='') {
        $path=& $resolvePath $Root $Relative
        if ($path -ceq $configuration -and $ordinaryFileLedger.Count -and $ordinaryFileLedger[0].retired -and !$fault.Fired) {
            $fault.Fired=$true
            if ($collision) { [IO.File]::WriteAllText($path,'competing writer') }
            else { throw [IO.IOException]::new('fixture destination sharing violation',-2147024864) }
        }
        return $path
    }
    foreach ($collision in @($false,$true)) {
        $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
        $script:ymccInstallIssues=[ordered]@{}
        $script:ymccCoreWriteFailures=0
        $script:ymccUnresolvedManagedLocks=0
        $fault=@{Fired=$false}
        $installed=Join-Path $root "retired-dir-$collision"
        $original=Put $installed 'config.json\old.txt' 'old directory contents'
        $configuration=Split-Path -Parent $original
        $incoming=Put (Join-Path $root "retired-source-$collision") 'config.json' 'new config'
        Copy-YmccManagedFile $incoming $installed 'config.json' 'Optional'
        Need ($fault.Fired -and !$script:ymccCoreWriteFailures -and $script:ymccInstallIssues.Optional -eq 1) 'fixture did not fail optional publication after retiring the directory'
        $entry=$ordinaryFileLedger[0]
        if ($collision) {
            Need ([IO.File]::ReadAllText($configuration) -ceq 'competing writer' -and [IO.File]::ReadAllText((Join-Path $entry.retired 'old.txt')) -ceq 'old directory contents' -and $script:ymccInstallIssues.'restore-retired-directory' -eq 1) 'retired directory recovery overwrote or lost one side of the collision'
        } else {
            Need ([IO.File]::Exists($original) -and [IO.File]::ReadAllText($original) -ceq 'old directory contents' -and !$entry.retired) 'failed publication stranded the original directory'
            Need ($script:ymccUnresolvedManagedLocks -eq 1) 'directory publication sharing failure did not leave repair debt'
            Copy-YmccManagedFile $incoming $installed 'config.json' 'Optional'
            Need ([IO.File]::ReadAllText($configuration) -ceq 'new config') 'fresh attempt did not replace the restored directory'
            Restore-OrdinaryFiles
            Need ([IO.File]::ReadAllText($original) -ceq 'old directory contents') 'later directory rollback lost original contents'
        }
    }
    Write-Output 'PASS: failed file publication restores retired directory, defers sharing, and preserves a competing target'
}
function Test-ManagedDirectoryLock {
    foreach ($scenario in @('released','persistent','competing-file')) {
        $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
        $script:ymccInstallIssues=[ordered]@{}
        $script:ymccCoreWriteFailures=0
        $script:ymccUnresolvedManagedLocks=0
        $rollbackFiles=Join-Path $root "directory-lock-$scenario-rollback"
        $installed=Join-Path $root "directory-lock-$scenario-installed"
        $member=Put $installed 'sidecar.bin\old.txt' 'old directory bytes'
        $targetPath=Split-Path -Parent $member
        $incoming=Put (Join-Path $root "directory-lock-$scenario-incoming") 'sidecar.bin' 'new file bytes'
        $held=[IO.File]::Open($member,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
        try {
            Copy-YmccManagedFile $incoming $installed 'sidecar.bin' 'Optional'
            Need ($ordinaryFileLedger[0].pending -and [IO.File]::Exists($member)) "directory rename lock was not queued: $scenario"
            if ($scenario -ne 'persistent') { $held.Dispose() }
            if ($scenario -eq 'competing-file') {
                [IO.Directory]::Move($targetPath,(Join-Path $installed 'moved-by-other-owner'))
                [IO.File]::WriteAllText($targetPath,'other owner')
            }
            Retry-YmccManagedFiles
            Need (!$ordinaryFileLedger[0].pending -and !$script:ymccCoreWriteFailures) 'directory lock retry did not terminate'
            if ($scenario -eq 'released') {
                Need ([IO.File]::ReadAllText($targetPath) -ceq 'new file bytes' -and !$script:ymccUnresolvedManagedLocks) 'released directory did not install'
                Restore-OrdinaryFiles
                Need ([IO.File]::ReadAllText($member) -ceq 'old directory bytes') 'rollback lost the original directory'
            } elseif ($scenario -eq 'persistent') {
                Need ($script:ymccUnresolvedManagedLocks -eq 1 -and $script:ymccInstallIssues.Optional -eq 1 -and [IO.File]::Exists($member)) 'persistent directory lock lost repair debt or old bytes'
            } else {
                Need ([IO.File]::ReadAllText($targetPath) -ceq 'other owner' -and [IO.File]::Exists((Join-Path $installed 'moved-by-other-owner/old.txt'))) 'retry took over a competing file'
            }
            Write-Output "PASS real managed directory lock: $scenario"
        } finally { $held.Dispose() }
    }
}
Test-ManagedDirectoryLock
function Test-DirectoryRollbackLock {
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $script:ymccInstallIssues=[ordered]@{}
    $script:ymccCoreWriteFailures=0
    $script:ymccUnresolvedManagedLocks=0
    $rollbackFiles=Join-Path $root 'rollback-directory-busy-snapshots'
    $installed=Join-Path $root 'rollback-directory-busy-installed'
    $member=Put $installed 'sidecar.bin\old.txt' 'old directory bytes'
    $targetPath=Split-Path -Parent $member
    $incoming=Put (Join-Path $root 'rollback-directory-busy-incoming') 'sidecar.bin' 'new file bytes'
    Copy-YmccManagedFile $incoming $installed 'sidecar.bin' 'Optional'
    $entry=$ordinaryFileLedger[0]
    Need ($entry.written -and $entry.retired) 'directory rollback fixture did not publish'
    $retiredMember=Join-Path $entry.retired 'old.txt'
    $held=[IO.File]::Open($retiredMember,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try {
        $failed=$false
        try { Restore-OrdinaryFiles } catch { $failed=$_.Exception.Message -match 'UPDATE_ROLLBACK_FILES_INCOMPLETE' }
        Need ($failed -and [IO.File]::Exists($targetPath) -and [IO.File]::ReadAllText($targetPath) -ceq 'new file bytes') 'blocked reverse directory restore removed the live file'
        Need ([IO.File]::ReadAllText($retiredMember) -ceq 'old directory bytes') 'failed rollback lost original directory bytes'
    } finally { $held.Dispose() }
    Restore-OrdinaryFiles
    Need ([IO.File]::ReadAllText($member) -ceq 'old directory bytes' -and !(Get-ChildItem -LiteralPath $installed -Force -Filter '.ymcc-reverse-*')) 'released directory rollback did not restore and clean up'
    Write-Output 'PASS blocked reverse directory restore preserves the live file and can retry'
}
Test-DirectoryRollbackLock
& {
    $sandbox=Join-Path $root 'intent-quarantine'
    $null=[IO.Directory]::CreateDirectory($sandbox)
    $installRoot=$sandbox;$recoveryJournal=Join-Path $sandbox 'install-journal.json'
    $path=$recoveryJournal+'.forward-directory'
    $hash='a'*64;$id='b'*32
    foreach ($bad in @('{broken', ('{"id":"'+$id+'","id":"'+$id+'","hash":"'+$hash+'","relative":"sidecar.bin"}'),
        ('{"id":"'+$id+'","hash":"'+$hash+'","relative":"../neighbor.bin"}'))) {
        [IO.File]::WriteAllText($path,$bad)
        Recover-YmccReverseFileIntent -ForwardDirectory
        Need (![IO.File]::Exists($path) -and @((Get-ChildItem -LiteralPath $sandbox -Filter '*.invalid-*') | Where-Object {[IO.File]::ReadAllText($_.FullName) -ceq $bad}).Count -eq 1) 'invalid authority did not quarantine intact'
    }
    $target=Join-Path $sandbox 'sidecar.bin'
    Write-YmccReverseFileIntent $target $id $hash -ForwardDirectory
    $held=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    try {
        $refused=$false
        try { Recover-YmccReverseFileIntent -ForwardDirectory } catch { $refused=$true }
        Need ($refused -and [IO.File]::Exists($path) -and @(Get-ChildItem -LiteralPath $sandbox -Filter '*.invalid-*').Count -eq 3) 'busy record was treated as invalid'
    } finally { $held.Dispose() }
    Clear-YmccReverseFileIntent $id -ForwardDirectory
    Write-Output 'PASS corrupt rename records quarantine without blocking fresh authority; occupied record preserved'
}
foreach ($case in @('missing','competing','tampered')) {
    $childRoot=Join-Path $root ('reverse-crash-'+$case)
    $null=& $fixturePowerShell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -EvidenceDir $childRoot -ReverseChild
    $childExit=$LASTEXITCODE
    & {
        $sandbox=$childRoot;$installRoot=$childRoot;$recoveryJournal=Join-Path $childRoot 'fixture-ordinary-journal.json'
        $target=Join-Path $childRoot 'sidecar.bin'
        $record=Read-YmccReverseFileIntent ($recoveryJournal+'.reverse-file')
        Need ($record -and $record.relative -ceq 'sidecar.bin') 'reverse child did not publish the target identity'
        $saved=Join-Path $childRoot ('.ymcc-reverse-'+$record.id)
        Need ($childExit -ne 0 -and [IO.File]::Exists($recoveryJournal+'.reverse-file') -and [IO.File]::Exists($saved) -and ![IO.File]::Exists($target)) 'child did not reach the hard-stop boundary'
        if ($case -ceq 'competing') { [IO.File]::WriteAllText($target,'competing bytes') }
        if ($case -ceq 'tampered') { [IO.File]::WriteAllText($saved,'changed bytes') }
        $failure=$null
        try { Recover-YmccReverseFileIntent } catch { $failure=$_.Exception.Message }
        if ($case -ceq 'tampered') {
            Need ($failure -match 'UPDATE_REVERSE_SAVED_FILE_UNVERIFIED' -and ![IO.File]::Exists($target) -and [IO.File]::Exists($recoveryJournal+'.reverse-file')) 'tampered bytes were consumed'
        } else {
            $expected=if ($case -ceq 'competing') {'competing bytes'} else {'original published bytes'}
            Need (!$failure -and [IO.File]::ReadAllText($target) -ceq $expected -and ![IO.File]::Exists($recoveryJournal+'.reverse-file')) 'hard stop replay failed or overwrote another writer'
            Need ([IO.File]::Exists($saved) -eq ($case -ceq 'competing')) 'replay removed the wrong saved content'
        }
        Write-Output "PASS hard stop inside reverse rename: $case"
    }
}
foreach ($case in @('missing','competing','wrong-type')) {
    $childRoot=Join-Path $root ('forward-crash-'+$case)
    $null=& $fixturePowerShell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -EvidenceDir $childRoot -ForwardChild
    $childExit=$LASTEXITCODE
    & {
        $sandbox=$childRoot;$installRoot=$childRoot;$recoveryJournal=Join-Path $childRoot 'fixture-ordinary-journal.json'
        $intent=$recoveryJournal+'.forward-directory'
        $record=Read-YmccReverseFileIntent $intent
        Need ($record -and $record.relative -ceq 'sidecar.bin') 'forward child did not publish target identity'
        $target=Join-Path $childRoot 'sidecar.bin';$saved=Join-Path $childRoot ('.ymcc-retired-'+$record.id)
        Need ($childExit -ne 0 -and [IO.Directory]::Exists($saved) -and ![IO.Directory]::Exists($target) -and ![IO.File]::Exists($target)) 'child did not hit the forward rename boundary'
        if ($case -ceq 'competing') { [IO.File]::WriteAllText($target,'competing bytes') }
        if ($case -ceq 'wrong-type') {
            [IO.Directory]::Move($saved,(Join-Path $childRoot 'moved-aside'))
            [IO.File]::WriteAllText($saved,'not the retired directory')
        }
        $failure=$null
        try { Recover-YmccReverseFileIntent -ForwardDirectory } catch { $failure=$_.Exception.Message }
        if ($case -ceq 'wrong-type') {
            Need ($failure -match 'UPDATE_FORWARD_SAVED_DIRECTORY_UNAVAILABLE' -and ![IO.File]::Exists($target) -and [IO.File]::Exists($intent)) 'wrong-type backup was consumed'
        } elseif ($case -ceq 'competing') {
            Need (!$failure -and [IO.File]::ReadAllText($target) -ceq 'competing bytes' -and [IO.File]::ReadAllText((Join-Path $saved 'before.txt')) -ceq 'old directory bytes' -and ![IO.File]::Exists($intent)) 'forward replay changed competing or old data'
        } else {
            Need (!$failure -and [IO.File]::ReadAllText((Join-Path $target 'before.txt')) -ceq 'old directory bytes' -and ![IO.Directory]::Exists($saved) -and ![IO.File]::Exists($intent)) 'forward replay did not restore the directory'
        }
        Write-Output "PASS hard stop inside forward rename: $case"
    }
}
if ($DirectoryLockOnly) { return }
Test-RetiredDirectoryPublishFailure

function Test-ManagedRetryStorm {
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $script:ymccInstallIssues=[ordered]@{}
    $script:ymccCoreWriteFailures=0
    $rollbackFiles=Join-Path $root 'storm-rollback'
    $installed=Join-Path $root 'storm-installed'
    $incoming=Join-Path $root 'storm-incoming'
    $locks=[Collections.Generic.List[IDisposable]]::new()
    try {
        foreach ($i in 1..32) {
            $name="locked-$i.bin"
            $path=Put $installed $name 'old'
            $source=Put $incoming $name 'new'
            $locks.Add([IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None))
            Copy-YmccManagedFile $source $installed $name 'storm' -Core:($i -gt 16)
        }
        Need ($ordinaryFileLedger.Where({$_.pending}).Count -eq 32) 'storm did not queue all sharing failures'
        foreach ($i in 0..15) { $locks[$i].Dispose() }
        $clock=[Diagnostics.Stopwatch]::StartNew()
        Retry-YmccManagedFiles
        Need ($clock.ElapsedMilliseconds -lt 3500) 'sharing retry storm exceeded shared time window'
        Need ($script:ymccInstallIssues['storm'] -eq 16 -and $script:ymccCoreWriteFailures -eq 16) 'unresolved storm files were not counted exactly once'
        Need ($ordinaryFileLedger.Where({$_.written}).Count -eq 16 -and !$ordinaryFileLedger.Where({$_.pending}).Count) 'retry storm did not complete/drain correctly'
        Need (!@(Get-ChildItem -LiteralPath $installed -Filter '.ymcc-incoming*' -Force).Count) 'storm leaked staged files'
        Restore-OrdinaryFiles
        foreach ($i in 1..16) { Need ([IO.File]::ReadAllText((Join-Path $installed "locked-$i.bin")) -ceq 'old') 'storm rollback lost original file' }
        Write-Output "PASS: 32 real sharing locks; 16 recovered and rolled back; 16 reported once; elapsed=$($clock.ElapsedMilliseconds)ms"
    } finally { foreach ($handle in $locks) { $handle.Dispose() } }
}
Test-ManagedRetryStorm

# Run the production top-level install/catch/finally. Hardware, foreign processes,
# package authorization, and new-process startup are explicit inert test ports.
$installer=@($ast.EndBlock.Statements | Where-Object { $_ -is [Management.Automation.Language.TryStatementAst] -and $_.Body.Extent.Text.Contains('Enter-YmccModuleMaintenance 15000') })
Need ($installer.Count -eq 1) 'ambiguous installer statement'
$installBody=[scriptblock]::Create($installer[0].Extent.Text)
$nameAssignment=@($ast.EndBlock.Statements | Where-Object { $_ -is [Management.Automation.Language.AssignmentStatementAst] -and $_.Left.Extent.Text -ceq '$maintenanceBundleName' })
Need ($nameAssignment.Count -eq 1) 'Missing maintenance attachment name'
. ([scriptblock]::Create($nameAssignment[0].Extent.Text))
function Test-PawnioRepairIntent {
    $sandbox=Join-Path $root 'invalid-pawnio-intent'
    $pc=Join-Path $sandbox 'PowerControl'
    $intent=Put $sandbox 'journal.tdp-swap' '../not-an-intent'
    $neighbor=Put $pc ('pawnio.rollback-'+('c'*32)+'/sentinel.txt') 'unrelated backup'
    $script:ymccInstallIssues=[ordered]@{}
    Recover-YmccPawnioInterruptedSwap $intent $pc
    $archived=@(Get-ChildItem -LiteralPath $sandbox -Filter 'journal.tdp-swap.invalid-*' -File)
    Need ($archived.Count -eq 1 -and [IO.File]::ReadAllText($archived[0].FullName) -ceq '../not-an-intent' -and ![IO.File]::Exists($intent)) 'corrupt intent not archived intact'
    Write-YmccPawnioSwapIntent $intent ('d'*32)
    $hold=[IO.File]::Open($intent,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    try {
        $refused=$false
        try { Recover-YmccPawnioInterruptedSwap $intent $pc } catch { $refused=$true }
        Need ($refused -and [IO.File]::Exists($intent)) 'locked intent should not be bypassed'
    } finally { $hold.Dispose() }
    Recover-YmccPawnioInterruptedSwap $intent $pc
    $archived=@(Get-ChildItem -LiteralPath $sandbox -Filter 'journal.tdp-swap.missing-backup-*' -File)
    Need ($archived.Count -eq 1 -and [IO.File]::ReadAllText($archived[0].FullName) -ceq ('d'*32) -and ![IO.File]::Exists($intent)) 'missing backup intent blocked later repair'
    Need ([IO.File]::ReadAllText($neighbor) -ceq 'unrelated backup' -and ![IO.Directory]::Exists((Join-Path $pc 'pawnio')) -and $script:ymccInstallIssues.'recover-tdp-intent' -eq 2) 'recovery guessed a backup or lost diagnostics'
    Write-Output 'PASS: stale PawnIO intent is archived without guessing backups; locked intent stays protected'
}
function Enter-YmccModuleMaintenance { 'fixture-lease' }
function Exit-YmccModuleMaintenance($Lease) { Need ($Lease -ceq 'fixture-lease') 'maintenance lease missing' }
function Set-YmccInstallCheckpoint([string]$Step) {
    $script:ymccInstallStep=$Step; $steps.Add($Step)
    if ($Step -ceq 'retry-locked-exe' -and $ReleaseAtRetry) {
        Need ($script:ymccCoreWriteFailures -eq 0) 'retryable lock counted as a final core failure'
        Need ([IO.File]::ReadAllText($oldUi) -ceq 'new core UI') 'later core file did not copy before retry'
        $lock.Dispose()
    }
    if ($Step -ceq 'prepare-launch' -and !$AfterHardStop) {
        if ($FinalCoreGate -ceq 'changed') { [IO.File]::WriteAllText($oldUi,'late external change') }
        if ($FinalCoreGate -ceq 'transient-lock') { $rollbackLocks.Add([IO.File]::Open($oldUi,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)) }
    }
    if ($Step -ceq 'commit' -and $CommitGate) {
        if ($CommitGate -ceq 'exited') { $newProcess.HasExited=$true; $newProcess.ExitCode=13 }
        else { [IO.File]::WriteAllText($oldUi,'changed during startup') }
    }
    if ($Step -ceq 'tdp-stage-ready' -and $AfterHardStop -and $root.EndsWith('kill-tdp-backup-moved')) {
        Need ([IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq 'old TDP' -and ![IO.File]::Exists($tdpSwapIntent)) 'prior old directory was not restored before retry'
        [IO.File]::WriteAllText((Join-Path $sandbox 'tdp-restored-before-retry.txt'),'restored')
    }
    if ($Step -ceq $CrashAt) {
        [IO.File]::WriteAllText((Join-Path $sandbox 'crash-checkpoint.txt'),$Step)
        [Diagnostics.Process]::GetCurrentProcess().Kill()
    }
}
function Get-YmccInstallJournal {
    $id=$null
    if (!$FailedCrashReplay -and [IO.File]::Exists($fixtureJournal)) {
        $id=(Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json).ordinaryUndoId
    }
    return @{rollbackBaselineUnverified=[bool]$FailedCrashReplay;ordinaryUndoId=$id}
}
function Assert-FixtureUiPreimage {
    $entries=@($ordinaryFileLedger.Where({$_.relative -ceq 'index.html'}))
    Need ($entries.Count -eq 1 -and $entries[0].backup -and $ordinaryUndoRoot) 'missing ordinary UI backup'
    $backup=$entries[0].backup
    Need ((Split-Path -Parent $backup) -ieq $ordinaryUndoRoot -and [IO.File]::Exists($backup)) 'UI backup is not in the current ordinary transaction'
    Need ((Get-YmccOrdinaryFileHash $backup) -ceq $entries[0].backupHash -and [IO.File]::ReadAllText($backup) -ceq 'old core UI') 'ordinary UI backup is invalid'
}
$productionManagedRepairHash=(Get-Command Get-YmccDeckyHash).ScriptBlock
function Get-YmccDeckyHash([string]$Path) {
    if ($Case -ceq 'managed-copy-denied' -and !$AfterRollback -and
        [IO.Path]::GetDirectoryName($Path) -ieq $pcDir -and
        [IO.Path]::GetFileName($Path).StartsWith('.ymcc-incoming-') -and
        [IO.File]::ReadAllText($Path) -ceq 'new managed repair witness') {
        $hostObserved.Add('managed-copy-denied')
        throw [UnauthorizedAccessException]::new('fixture managed file write denied')
    }
    & $productionManagedRepairHash $Path
}
function Set-YmccInstallJournal([string]$Phase,[switch]$RepairPending,[switch]$FinalizeCleanup,[switch]$BaselineRestored,[string]$OrdinaryUndoId,[switch]$RestorePriorRepair) {
    $phases.Add($Phase)
    if ($Phase -ceq 'committed') { $commitReceipts.Add([bool]$RepairPending) }
    if ($LegacyArchive -or $ModuleDeferral -or $TdpLockCase -or $TdpCollision -or $Case -cin @('managed-directory-lock','managed-copy-denied')) {
        if ($FinalizeCleanup) { Need ($commitReceipts.Count -eq 2 -and $commitReceipts[0]) 'cleanup finalized without a pending commit' }
        if ($Phase -ceq 'committed' -and $commitReceipts.Count -eq 1 -and !$AfterHardStop -and $LegacyArchive -in @('clean','locked','module-failed','other-repair')) {
            if (!$AfterRollback) { Need ([IO.File]::Exists($legacyZip)) 'legacy file was removed before commit' }
        }
    }
    $journal=@{phase=$Phase;repairPending=[bool]$RepairPending}
    if ($OrdinaryUndoId) { $journal.ordinaryUndoId=$OrdinaryUndoId }
    elseif ($Phase -cne 'committed' -and !$BaselineRestored) { $journal.ordinaryUndoId=(Get-YmccInstallJournal).ordinaryUndoId }
    [IO.File]::WriteAllText($fixtureJournal,($journal|ConvertTo-Json -Compress))
}
function Write-YmccInstallTrace([string]$Outcome) {
    if ($script:ymccInstallStep -ceq 'tdp-cleanup-backup' -and $Case -ceq 'tdp-partial-cleanup') {
        Need ($Outcome -ceq 'committed' -and $commitReceipts.Count -eq 1 -and !$commitReceipts[0]) 'PawnIO cleanup did not preserve core commit'
        Need (![IO.File]::Exists($tdpSwapIntent)) 'rollback intent survived into destructive PawnIO cleanup'
        Need ([IO.File]::ReadAllText((Join-Path $tdpBackup 'YeManTdpCtl.exe')) -ceq 'old TDP') 'fixture did not reach intact backup'
        [IO.File]::Delete((Join-Path $tdpBackup 'YeManTdpCtl.exe'))
        $hostObserved.Add('partial-tdp-cleanup')
        throw 'simulated interruption after deleting a backup member'
    }
    if ($script:ymccInstallIssues['maintenance-refresh']) {
        Need ($Outcome -ceq 'committed') 'maintenance error overwrote committed app outcome'
        $hostObserved.Add('maintenance-warning')
    }
}
function Confirm-YmccRollbackChildExit($Process,[string]$ExpectedPath) {
    Need ($Process -eq $newProcess -and $ExpectedPath -ceq $exePath) 'rollback targeted the wrong launched process'
    $hostObserved.Add('confirm-child-exit')
    if ($CommitGate -ceq 'cannot-stop') { throw 'fixture original child still running' }
    $Process.HasExited=$true
}
function Stop-YmccUpdateHookTools { throw 'simulated tool auto-restart' }
function Stop-YmccUpdaterParent { if ($ParentBlocked -and !$AfterRollback) { throw 'UPDATE_PARENT_EXIT_TIMEOUT' }; 'forced-owned-parent' }
function Stop-AdditionalLayoutRootProcesses { }
function Stop-ResidentProcesses {
    if ($replayResidentLock) { $replayResidentLock.Dispose(); $hostObserved.Add('replay-resident-released'); return }
    throw 'simulated resident refuses to exit'
}
function Get-UpdateLayoutRoots { @() }
function Assert-YmccModuleManifest { }
function Assert-FanHostV2Payload { Need ([bool]$HcCleanupCase) 'unexpected fan payload fixture' }
function Sync-YmccImmutableFanPayload { @{runtimeId='HC-CURRENT-FIXTURE'} }
function Remove-YmccSupersededHcRuntimes { if(!$AfterRollback){throw 'HC_RUNTIME_CLEANUP_INCOMPLETE: 1; fixture retired runtime lock'} }
function Assert-YmccDeckyManifest { }
function Get-YmccModulePlan {
    if ($Case -ceq 'managed-copy-denied') { return @{ready=$true} }
    if ($ModuleDeferral -ceq 'input-locked') { $null=Get-YmccDeckyHash $moduleTarget; return @{ready=$true} }
    if ($ModuleDeferral -ceq 'input-invalid') { throw 'MODULE_PACKAGE_HASH_MISMATCH feature-assets/virtual-gamepad/HIDMaestro.Core.dll' }
    if ($LegacyArchive -and ($LegacyArchive -ne 'module-failed' -or $AfterRollback)) { return @{ready=$true} }
    throw 'simulated HIDM module in use'
}
function Install-YmccModulePackage($Plan) { Need $Plan.ready 'missing input plan'; return @{installed=$true} }
function Restore-YmccModulePackage($Transaction) { Need $Transaction.installed 'missing input rollback transaction'; $hostObserved.Add('input-restored') }
function Get-YmccDeckyPlan {
    if ($Case -ceq 'managed-copy-denied') { return @{Ready=$true} }
    if ($ModuleDeferral -ceq 'decky-busy') {
        if ($AfterRollback) { return @{Ready=$true} }
        throw 'DECKY_BACKEND_IN_USE_OR_UNAVAILABLE: fixture backend still listening'
    }
    throw 'DECKY_BACKEND_IN_USE_OR_UNAVAILABLE'
}
function Install-YmccDeckyPackage($Plan,[string]$Snapshot,$PreparationLease) {
    Need (($ModuleDeferral -ceq 'decky-busy' -or $Case -ceq 'managed-copy-denied') -and $Plan.Ready) 'unexpected Decky install'
    return @{installed=$true}
}
function Restore-YmccDeckyPackage { }
function Get-Process([int]$Id,$ErrorAction) { if ($Id -eq 5000) { @{Id=$Id} } }
function Start-Sleep([int]$Milliseconds,[int]$Seconds) {
    if ($FinalCoreGate -ceq 'transient-lock' -and !$hostObserved.Contains('released-final-core-lock') -and @(Get-PSCallStack | Where-Object FunctionName -CEQ 'Confirm-YmccManagedCore').Count) {
        foreach ($rollbackLock in $rollbackLocks) { $rollbackLock.Dispose() }
        $hostObserved.Add('released-final-core-lock')
    }
    if ($ReleaseRollbackLock -and !$hostObserved.Contains('released-rollback-lock') -and @(Get-PSCallStack | Where-Object FunctionName -CEQ 'Restore-OrdinaryFiles').Count) {
        foreach ($rollbackLock in $rollbackLocks) { $rollbackLock.Dispose() }
        if ($ChangeRollbackTarget) { [IO.File]::WriteAllText($oldUi,'written by another owner') }
        $hostObserved.Add('released-rollback-lock')
    }
    if ($Milliseconds) { Microsoft.PowerShell.Utility\Start-Sleep -Milliseconds $Milliseconds }
    elseif ($Seconds) { Microsoft.PowerShell.Utility\Start-Sleep -Seconds $Seconds }
}
function Start-Process($FilePath,$WorkingDirectory,$ArgumentList,$WindowStyle,[switch]$PassThru) {
    if ($FilePath -ceq $maintenanceUpdater) {
        Need ($ArgumentList[0] -ceq '--refresh' -and $ArgumentList[1] -ceq ('"'+(Join-Path $programSource $maintenanceBundleName)+'"')) 'wrong maintenance handoff'
        Need ($phases[-1] -ceq 'committed' -and !$coreSetupLocked) 'maintenance started before app commit or while holding its mutex'
        Need ([IO.File]::Exists((Join-Path $programSource $maintenanceBundleName))) 'maintenance attachment removed before handoff'
        $hostObserved.Add('maintenance')
        $result=[pscustomobject]@{ExitCode=$(if ($RejectMaintenance) {1} else {0})}
        $result | Add-Member ScriptMethod WaitForExit { param($Timeout) return $true }
        return $result
    }
    if (!$ArgumentList) { $hostObserved.Add('relaunch-old'); return @{Id=5100} }
    if ($LegacyArchive -eq 'launch-fails' -or $FailedCrashReplay) { throw 'simulated launch failure after input installation' }
    if ($BlockRollback) {
        $rollbackLocks.Add([IO.File]::Open($oldUi,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None))
        throw 'simulated launch failure with a real rollback file lock'
    }
    $hostObserved.Add('launch-new')
    Need ([IO.File]::ReadAllText($FilePath) -ceq 'new core EXE') 'stale core launched'
    Need ([IO.File]::ReadAllText((Join-Path $exeDir 'index.html')) -ceq 'new core UI') 'stale UI launched'
    [IO.File]::WriteAllText($handshakePath,(@{phase='started';pid=5000;token=$handshakeToken}|ConvertTo-Json -Compress))
    return @{Id=5000;HasExited=$false}
}
function Run-InstallCase([string]$Case,[switch]$LockCore,[switch]$AfterRollback,[switch]$RejectMaintenance,[switch]$ReleaseAtRetry,[switch]$LockUi,[switch]$AfterHardStop,[switch]$BlockRollback,[switch]$ReleaseRollbackLock,[switch]$ChangeRollbackTarget,[switch]$HcCleanupCase,[string]$LegacyArchive,[switch]$ParentBlocked,[string]$FinalCoreGate,[string]$CommitGate,[string]$ModuleDeferral,[switch]$TdpLockCase,[switch]$TdpCollision,[switch]$FailedCrashReplay,[switch]$ReleaseReplayAtResidentExit) {
    $sandbox=Join-Path $root $Case
    $installRoot=Join-Path $sandbox 'installed';$staging=Join-Path $sandbox $(if($AfterHardStop){'repair-staging'}else{'staging'})
    $programSource=Join-Path $staging 'YeManCC';$powerControlSource=Join-Path $staging 'PowerControl'
    $maintenanceUpdater=Join-Path $sandbox 'fixture-maintenance-updater.exe'
    $null=Put $programSource $maintenanceBundleName 'fake attachment; execution is intercepted by fixture'
    $exeDir=Join-Path $installRoot 'YeManCC';$pcDir=Join-Path $installRoot 'PowerControl'
    $packageExe=Put $programSource 'YeManCC.exe' 'new core EXE';$exePath=Join-Path $exeDir 'YeManCC.exe'
    $null=Put $programSource 'index.html' 'new core UI';$oldUi=Join-Path $exeDir 'index.html'
    $null=Put $programSource 'app.config.json' '{}';$oldConfig=Join-Path $exeDir 'app.config.json'
    $null=Put $programSource 'YeMan-Support.html' 'new support';$supportPath=Join-Path $exeDir 'YeMan-Support.html'
    if (!$AfterRollback -and !$AfterHardStop) {
        $null=Put $exeDir 'YeManCC.exe' 'old core EXE';$null=Put $exeDir 'index.html' 'old core UI'
        $null=Put $exeDir 'app.config.json' 'invalid old JSON';$null=Put $exeDir 'YeMan-Support.html' 'old support'
    }
    $layoutManifestPath=Put $programSource 'update-manifest.json' '{"deckyManaged":{}}'
    $null=Put $programSource 'module-package.json' '{}'
    $systemBlacklistSource=Put $powerControlSource 'Sleep\system-blacklist.txt' 'new system rules'
    $null=Put $powerControlSource 'pawnio\YeManTdpCtl.exe' 'new TDP'
    $null=Put $powerControlSource 'pawnio\_internal\python3.dll' 'new TDP DLL'
    $tdpSource=Join-Path $powerControlSource 'pawnio';$tdpTarget=Join-Path $pcDir 'pawnio'
    if (!$AfterRollback -and !$AfterHardStop) { $null=Put $tdpTarget 'YeManTdpCtl.exe' 'old TDP' }
    $tdpTransactionId=if($AfterHardStop){'b'*32}else{'a'*32};$transaction=$tdpTransactionId
    $tdpStage=Join-Path $pcDir ('pawnio.update-'+$transaction);$tdpBackup=Join-Path $pcDir ('pawnio.rollback-'+$transaction)
    $copyRetries=1;$copyWaitSeconds=0;$playerBlacklistExisted=$false
    $fanHostSource=Join-Path $powerControlSource 'fan-host-v2'
    if($HcCleanupCase){$null=[IO.Directory]::CreateDirectory($fanHostSource)}
    $customSteamLibraryDir=Join-Path $exeDir 'CustomSteamLibrary';$customSteamLibrarySource=Join-Path $programSource 'CustomSteamLibrary'
    $legacyCustomSteamLibrarySource=Join-Path $staging 'CustomSteamLibrary'
    $state=Join-Path $sandbox 'update-state.json';$progressPath=Join-Path $sandbox 'update-progress.json'
    $fixtureJournal=Join-Path $sandbox 'fixture-journal.json';$recoveryJournal=$fixtureJournal;$tdpSwapIntent=$fixtureJournal+'.tdp-swap';$tdpIntentOpened=$false
    $expectedUndoReplay=$AfterHardStop -and !$FailedCrashReplay -and [bool](Get-YmccInstallJournal).ordinaryUndoId
    if ($Case -ceq 'tdp-corrupt-intent') { [IO.File]::WriteAllText($tdpSwapIntent,'corrupt-intent') }
    $legacyZip=Join-Path $pcDir 'redist/ymcc-input-payload.zip'
    $archiveLock=$null
    $directoryHold=$null
    if ($Case -ceq 'managed-copy-denied') {
        $repairSource=Put $powerControlSource 'fixture-repair.bin' 'new managed repair witness'
        $repairTarget=Join-Path $pcDir 'fixture-repair.bin'
        if (!$AfterRollback) { $null=Put $pcDir 'fixture-repair.bin' 'old managed repair witness' }
        else {
            $previous=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
            Need ($previous.phase -ceq 'committed' -and $previous.repairPending) 'access-denied retry lacked prior repair intent'
        }
        $repairExpectedHash=(Get-FileHash -LiteralPath $repairSource).Hash
    }
    if ($Case -ceq 'managed-directory-lock') {
        $directoryTarget=Join-Path $pcDir 'fixture-sidecar.bin'
        $null=Put $powerControlSource 'fixture-sidecar.bin' 'new sidecar bytes'
        if (!$AfterRollback) {
            $directoryMember=Put $pcDir 'fixture-sidecar.bin\old.txt' 'old directory bytes'
            $directoryHold=[IO.File]::Open($directoryMember,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
        } else {
            $previous=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
            Need ($previous.phase -ceq 'committed' -and $previous.repairPending) 'same-version replay lacked prior repair intent'
        }
    }
    $tdpHold=$null
    if ($TdpLockCase -and !$AfterRollback) { $tdpHold=[IO.File]::Open((Join-Path $tdpTarget 'YeManTdpCtl.exe'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read) }
    $moduleHold=$null
    if ($ModuleDeferral -ceq 'input-locked') {
        $moduleTarget=Put $pcDir 'feature-assets/virtual-gamepad/HIDMaestro.Core.dll' 'fixture old input DLL'
        if (!$AfterRollback) { $moduleHold=[IO.File]::Open($moduleTarget,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None) }
    }
    if ($LegacyArchive -and !$AfterRollback -and !$AfterHardStop) {
        $null=Put $pcDir 'redist/neighbor.zip' 'unrelated file'
        if ($LegacyArchive -eq 'directory') { $null=Put $legacyZip 'keep.txt' 'directory contents' }
        elseif ($LegacyArchive -eq 'junction') {
            $junctionTarget=Join-Path $sandbox 'junction-target'
            $null=Put $junctionTarget 'keep.txt' 'junction target'
            $null=New-Item -ItemType Junction -Path $legacyZip -Target $junctionTarget
        } else { $null=Put $pcDir 'redist/ymcc-input-payload.zip' 'original legacy bytes' }
        if ($LegacyArchive -eq 'locked') { $archiveLock=[IO.File]::Open($legacyZip,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None) }
    }
    $rollbackRoot=Join-Path $sandbox $(if($AfterHardStop){'repair-rollback'}else{'rollback'});$rollbackFiles=Join-Path $rollbackRoot 'files'
    $customHealthHandshakePath=Join-Path $staging 'custom-health-fixture.json'
    $handshakePath=Join-Path $sandbox 'handshake.json';$handshakeToken='fixture-token';$handshakeTimeoutSeconds=2
    $scriptPath=Join-Path $sandbox 'not-used-by-fixture.ps1';$deckyResumeArgs=@('--should-not-be-used')
    $operationId='fixture-operation';$sha256='a'*64;$parentPid=4000;$parentCreationFileTime='1'
    $script:ymccInstallIssues=[ordered]@{};$script:ymccCoreWriteFailures=0;$script:ymccUnresolvedManagedLocks=0;$script:ymccDeferredModuleRepair=$false;$script:ymccDeferredManagedRepair=$false;$script:ymccDeckyIssueKinds=$null
    $ordinaryFileLedger=[Collections.Generic.List[object]]::new()
    $steps=[Collections.Generic.List[string]]::new();$phases=[Collections.Generic.List[string]]::new();$hostObserved=[Collections.Generic.List[string]]::new()
    $commitReceipts=[Collections.Generic.List[bool]]::new()
    $rollbackLocks=[Collections.Generic.List[IDisposable]]::new()
    $newProcess=$null;$rollbackChildExitConfirmed=$true;$ordinaryRollbackPrepared=$false;$rollbackBaselineUnverified=$true
    $immutablePayloadStarted=$false;$immutablePayloadComplete=$false;$immutableRepairPending=$false;$hcCleanupRepairPending=$false
    $moduleTransaction=$null;$deckyTransaction=$null;$deckyPreparationLease=$null
    $tdpCommitted=$false;$tdpOriginalMoved=$false;$tdpRepairPending=$false;$updateCommitted=$false;$rollbackSucceeded=$false;$recoveryError=$null
    # Simulate the fixed-install gate holding its lease, without touching the live named mutex.
    $coreSetupMutex=[Threading.Mutex]::new($true);$coreSetupLocked=$true
    $locked=if($LockCore){$exePath}elseif($LockUi){$oldUi}else{$oldConfig}
    $replayResidentLock=if($ReleaseReplayAtResidentExit){
        Need ($expectedUndoReplay -and [IO.File]::ReadAllText($oldUi) -ceq 'new core UI') 'fixture lacks interrupted UI generation'
        [IO.File]::Open($oldUi,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    }
    $lock=if(!$AfterRollback -and !$AfterHardStop -and !$HcCleanupCase -and !$ModuleDeferral -and !$TdpLockCase -and !$TdpCollision -and $Case -cnotin @('tdp-partial-cleanup','managed-directory-lock','managed-copy-denied') -and (!$LegacyArchive -or $LegacyArchive -eq 'other-repair')){[IO.File]::Open($locked,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)}else{$null}
    try { . $installBody } finally { if($replayResidentLock){$replayResidentLock.Dispose()}; if($lock){$lock.Dispose()}; if($archiveLock){$archiveLock.Dispose()}; if($directoryHold){$directoryHold.Dispose()}; if($moduleHold){$moduleHold.Dispose()}; if($tdpHold){$tdpHold.Dispose()}; foreach($rollbackLock in $rollbackLocks){$rollbackLock.Dispose()} }
    $receipt=Get-Content -LiteralPath $state -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($ReleaseReplayAtResidentExit) {
        Need ($hostObserved.Contains('replay-resident-released') -and $receipt.phase -ceq 'committed' -and !$script:ymccUnresolvedManagedLocks) 'replay did not recover the core file after its resident released the lock'
    }
    if ($Case -ceq 'managed-copy-denied') {
        $durable=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
        $progress=Get-Content -LiteralPath $progressPath -Raw -Encoding UTF8 | ConvertFrom-Json
        Need ($receipt.phase -ceq 'committed' -and $durable.phase -ceq 'committed' -and $hostObserved.Contains('launch-new')) 'access denied blocked core commit'
        Need ($durable.repairPending -eq !$AfterRollback -and $script:ymccDeferredManagedRepair -eq !$AfterRollback) 'access denied did not preserve or clear repair intent'
        Need (!$script:ymccUnresolvedManagedLocks -and !$script:ymccDeferredModuleRepair) 'unrelated fault masked the managed-repair check'
        if ($AfterRollback) {
            Need ($progress.phase -ceq 'completed' -and (Get-FileHash -LiteralPath $repairTarget).Hash -ceq $repairExpectedHash) 'same-version retry did not replace the old file and finish'
        } else {
            Need ($hostObserved.Contains('managed-copy-denied') -and $progress.phase -ceq 'interrupted' -and [IO.File]::ReadAllText($repairTarget) -ceq 'old managed repair witness') 'access denied modified old bytes or misreported progress'
        }
        Write-Output "PASS production access-denied commit: retry=$AfterRollback"
        return
    }
    if ($Case -ceq 'managed-directory-lock') {
        $durable=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
        Need ($receipt.phase -ceq 'committed' -and $durable.phase -ceq 'committed' -and $hostObserved.Contains('launch-new')) 'sidecar directory blocked core commit'
        Need ($durable.repairPending -eq !$AfterRollback -and $script:ymccUnresolvedManagedLocks -eq [int](!$AfterRollback)) 'sidecar directory did not preserve or clear repair intent'
        if ($AfterRollback) { Need ([IO.File]::ReadAllText($directoryTarget) -ceq 'new sidecar bytes') 'same-version replay did not replace sidecar' }
        else { Need ([IO.File]::ReadAllText($directoryMember) -ceq 'old directory bytes') 'locked sidecar directory was damaged' }
        Write-Output "PASS production directory lock commit: retry=$AfterRollback"
        return
    }
    if ($FailedCrashReplay) {
        Need ($receipt.phase -ceq 'failed' -and $receipt.error -match 'UPDATE_ROLLBACK_BASELINE_UNCONFIRMED' -and !$hostObserved.Contains('relaunch-old') -and $phases[-1] -ceq 'repair-required') "mixed baseline was reported as recovered: $($receipt.phase)"
        Need ([IO.File]::ReadAllText($exePath) -ceq 'old core EXE' -and [IO.File]::ReadAllText($oldUi) -ceq 'new core UI') 'failed replay did not exercise the mixed baseline'
        Need ([IO.Directory]::Exists($staging) -and [IO.Directory]::Exists($ordinaryUndoRoot)) 'failed replay removed recovery evidence'
        Write-Output 'PASS failed replay did not relaunch a mixed baseline'
        return
    }
    if ($Case -ceq 'tdp-partial-cleanup') {
        Need ($receipt.phase -ceq 'committed' -and $hostObserved.Contains('partial-tdp-cleanup')) 'did not exercise interrupted committed PawnIO cleanup'
        Need ([IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq 'new TDP') 'cleanup damaged committed runtime'
        Rename-DirectoryChecked $tdpTarget (Join-Path $pcDir 'fixture-missing-target') 'simulate missing runtime'
        Recover-YmccPawnioInterruptedSwap $tdpSwapIntent $pcDir
        Need (![IO.Directory]::Exists($tdpTarget) -and [IO.Directory]::Exists($tdpBackup)) 'retry restored a partially deleted backup'
        Write-Output 'PASS: interrupted cleanup cannot authorize restoring a partial PawnIO backup'
        return
    }
    if ($Case -ceq 'tdp-corrupt-intent') {
        Need ($receipt.phase -ceq 'committed' -and $receipt.issues.'recover-tdp-intent' -eq 1 -and !$receipt.issues.'apply-tdp') 'stale intent blocked the complete install flow'
        Need ([IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq 'new TDP' -and ![IO.File]::Exists($tdpSwapIntent)) 'new runtime did not replace the old runtime after stale intent'
        Write-Output 'PASS: corrupt PawnIO intent did not block the verified replacement'
        return
    }
    if ($TdpCollision) {
        $durable=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
        Need ($durable.phase -ceq 'committed' -and $durable.repairPending -and $receipt.issues.'apply-tdp' -eq 1 -and $receipt.issues.'rollback-tdp' -eq 1) 'rollback obstruction did not record TDP repair'
        Need ([IO.File]::ReadAllText((Join-Path $tdpTarget 'external-marker.txt')) -ceq 'competing directory writer') 'rollback clobbered a competing directory'
        Need ([IO.File]::ReadAllText((Join-Path $tdpBackup 'YeManTdpCtl.exe')) -ceq 'old TDP' -and [IO.File]::ReadAllText((Join-Path $tdpStage 'YeManTdpCtl.exe')) -ceq 'new TDP') 'incomplete rollback discarded old or staged runtime'
        Write-Output "PASS TDP deferral: $Case kept old and staged runtimes and competing directory"
        return
    }
    if ($TdpLockCase) {
        $durable=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
        Need ($receipt.phase -ceq 'committed' -and $durable.phase -ceq 'committed' -and $hostObserved.Contains('launch-new')) 'TDP lock prevented good core commit'
        Need ($durable.repairPending -eq !$AfterRollback -and $commitReceipts.Count -eq 1 -and !$script:ymccUnresolvedManagedLocks) 'TDP contention did not preserve repair authorization'
        $expected=if($AfterRollback){'new TDP'}else{'old TDP'}
        Need ([IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq $expected -and ([bool]$receipt.issues.'apply-tdp' -eq !$AfterRollback)) 'TDP files or error state do not match committed generation'
        Write-Output "PASS TDP deferral: $Case retry=$AfterRollback"
        return
    }
    if ($ModuleDeferral) {
        $durable=Get-Content -LiteralPath $fixtureJournal -Raw -Encoding UTF8 | ConvertFrom-Json
        $expected=(!$AfterRollback -and $ModuleDeferral -cne 'input-invalid')
        Need ($receipt.phase -ceq 'committed' -and $durable.phase -ceq 'committed' -and $hostObserved.Contains('launch-new')) 'module deferral prevented good core commit'
        Need ($durable.repairPending -eq $expected -and $commitReceipts.Count -eq 1 -and !$script:ymccUnresolvedManagedLocks -and ![IO.File]::Exists($legacyZip)) 'module lock did not authorize isolated same-version repair, or permanent failure did'
        $issue=if($ModuleDeferral -ceq 'decky-busy'){'plan-decky'}else{'apply-input'}
        Need ([bool]$receipt.issues.$issue -eq !$AfterRollback) 'module repair source warning did not follow module result'
        Write-Output "PASS module deferral: $Case retry=$AfterRollback"
        return
    }
    if ($CommitGate) {
        Need ($hostObserved.Contains('launch-new') -and $hostObserved.Contains('confirm-child-exit') -and !$hostObserved.Contains('maintenance') -and !$commitReceipts.Count -and $phases[-1] -ceq 'repair-required') 'stale startup handshake was treated as committed or bypassed the rollback child gate'
        if ($CommitGate -ceq 'exited') {
            Need ($receipt.phase -ceq 'rolled-back' -and $receipt.error -match 'UPDATE_NEW_PROCESS_EXITED_BEFORE_COMMIT' -and $script:ymccStartupExitCode -eq 13 -and $hostObserved.Contains('relaunch-old')) 'exited child was not diagnosed and rolled back'
            Need ([IO.File]::ReadAllText($exePath) -ceq 'old core EXE' -and [IO.File]::ReadAllText($oldUi) -ceq 'old core UI') 'child exit did not restore the old generation'
        } else {
            Need ($receipt.phase -ceq 'failed' -and $receipt.error -match 'UPDATE_CORE_FILES_CHANGED_DURING_STARTUP' -and !$hostObserved.Contains('relaunch-old')) 'post-start core drift did not retain repair status'
            $expectedExe=if($CommitGate -ceq 'cannot-stop'){'new core EXE'}else{'old core EXE'}
            Need ([IO.File]::ReadAllText($exePath) -ceq $expectedExe -and [IO.File]::ReadAllText($oldUi) -ceq 'changed during startup') 'rollback ignored child exit or clobbered third-party changes'
            Assert-FixtureUiPreimage
            Need ($script:ymccInstallIssues['verify-core-after-start'] -eq 1) 'post-start integrity issue not recorded once'
        }
        Write-Output "PASS commit gate: $Case"
        return
    }
    if ($FinalCoreGate -and !$AfterHardStop) {
        if ($FinalCoreGate -ceq 'changed') {
            Need (!$hostObserved.Contains('launch-new') -and !$hostObserved.Contains('relaunch-old') -and !$hostObserved.Contains('maintenance')) 'late core drift reached startup or maintenance'
            Need ($receipt.phase -ceq 'failed' -and $receipt.error -match 'UPDATE_CORE_FILES_INCOMPLETE' -and $phases[-1] -ceq 'repair-required') 'late core drift lost the repair outcome'
            Need ([IO.File]::ReadAllText($exePath) -ceq 'old core EXE' -and [IO.File]::ReadAllText($oldUi) -ceq 'late external change') 'late change was clobbered'
            Assert-FixtureUiPreimage
        } else {
            Need ($hostObserved.Contains('released-final-core-lock') -and $hostObserved.Contains('launch-new') -and $receipt.phase -ceq 'committed' -and !$script:ymccInstallIssues['verify-core']) 'temporary late read lock prevented verified startup'
        }
        Write-Output "PASS final core gate: $Case"
        return
    }
    if ($ParentBlocked -and !$AfterRollback) {
        Need ($receipt.phase -ceq 'failed' -and $receipt.error -match 'UPDATE_PARENT_EXIT_TIMEOUT' -and $phases[-1] -ceq 'repair-required') 'unconfirmed parent exit lost repair authorization'
        Need ($steps[-1] -ceq 'parent-exit' -and !$hostObserved.Count -and !$ordinaryFileLedger.Count) 'unconfirmed parent exit reached write or restart flow'
        Need ([IO.File]::ReadAllText($exePath) -ceq 'old core EXE' -and [IO.File]::ReadAllText($oldUi) -ceq 'old core UI' -and [IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq 'old TDP') 'unconfirmed parent exit mixed installed generations'
        Need ([IO.Directory]::Exists($staging) -and !$rollbackSucceeded) 'unconfirmed parent exit discarded staging or reported rollback'
        Write-Output "PASS production install control flow: $Case retained old generation before any writes"
        return
    }
    if ($LegacyArchive) {
        $durable=Get-Content -LiteralPath $fixtureJournal -Raw | ConvertFrom-Json
        Need ([IO.File]::ReadAllText((Join-Path $pcDir 'redist/neighbor.zip')) -ceq 'unrelated file') 'cleanup changed unrelated file'
        Need (![IO.File]::Exists((Join-Path $powerControlSource 'redist/ymcc-input-payload.zip'))) 'test staged a forbidden duplicate archive'
        if ($LegacyArchive -eq 'launch-fails') {
            Need ($receipt.phase -ceq 'rolled-back' -and $hostObserved.Contains('input-restored') -and $hostObserved.Contains('relaunch-old')) 'startup failure did not roll back input and core'
            Need (!$commitReceipts.Count -and [IO.File]::ReadAllText($legacyZip) -ceq 'original legacy bytes') 'startup failure touched legacy archive'
        } else {
            Need ($receipt.phase -ceq 'committed' -and $durable.phase -ceq 'committed') 'archive problem blocked verified core commit'
            $expectedPending=(!$AfterRollback -and !$AfterHardStop -and $LegacyArchive -in @('locked','module-failed','junction','other-repair'))
            Need ($durable.repairPending -eq $expectedPending) 'incorrect cleanup repair intent'
            if ($expectedPending -and $LegacyArchive -in @('locked','module-failed')) {
                Need ([IO.File]::ReadAllText($legacyZip) -ceq 'original legacy bytes') 'blocked cleanup damaged original archive'
                $issue=if ($LegacyArchive -eq 'locked') {'cleanup-old-input-archive'} else {'apply-input'}
                Need ($receipt.issues.$issue -eq 1) 'blocked cleanup not reported exactly once'
            } elseif ($LegacyArchive -in @('directory','junction')) {
                Need ([IO.Directory]::Exists($legacyZip) -and [IO.File]::Exists((Join-Path $legacyZip 'keep.txt'))) 'non-file archive path was removed'
            } else { Need (![IO.File]::Exists($legacyZip)) 'verified module install did not retire duplicate archive' }
        }
        Write-Output "PASS production archive case: $Case retry=$AfterRollback interrupted=$AfterHardStop"
        return
    }
    Need (!(Test-Path -LiteralPath (Join-Path $exeDir $maintenanceBundleName))) 'maintenance attachment was copied into installed files'
    Need ($hostObserved.Contains('maintenance') -eq ((!$LockCore -and !$LockUi -and !$BlockRollback) -or $ReleaseAtRetry)) 'maintenance handoff did not follow app commit'
    Need ($hostObserved.Contains('maintenance-warning') -eq [bool]$RejectMaintenance) 'maintenance failure not handled independently'
    Need ($steps.Contains('copy-program') -and $steps.Contains('prepare-launch')) 'an optional failure cut off copying'
    if (!$LockCore -and !$LockUi -and !$BlockRollback -or $ReleaseAtRetry) {
        Need ($commitReceipts.Count -eq 1 -and $commitReceipts[0] -eq (!$ReleaseAtRetry -and !$AfterRollback -and !$AfterHardStop)) 'wrong durable repair intent after startup'
    } else { Need (!$commitReceipts.Count) 'failed core committed repair intent' }
    Need ($script:ymccInstallIssues['stop-hooks'] -eq 1 -and [int]$script:ymccInstallIssues['stop-residents'] -eq [int](!$ReleaseReplayAtResidentExit) -and $script:ymccInstallIssues['apply-input'] -eq 1 -and $script:ymccInstallIssues['plan-decky'] -eq 1) 'optional failures not reported'
    if ($HcCleanupCase) {
        Need ($receipt.phase -ceq 'committed' -and $immutablePayloadComplete) 'old HC cleanup fault prevented the new app or runtime from committing'
        Need ([bool]$script:ymccInstallIssues['cleanup-old-hc'] -eq !$AfterRollback) 'HC cleanup status did not clear on repair'
        Need ($script:ymccUnresolvedManagedLocks -eq 0 -and !$immutableRepairPending) 'HC cleanup repair intent did not originate solely from cleanup'
    } elseif ($ReleaseAtRetry) {
        Need ($hostObserved.Contains('launch-new') -and $receipt.phase -eq 'committed' -and $phases[-1] -eq 'committed') 'transient core lock prevented same-install commit'
        Need (!$receipt.issues.'old-file-backup' -and !$receipt.issues.YeManCC) 'resolved lock reported as an incomplete update'
        $retried=@($ordinaryFileLedger.Where({$_.relative -ceq 'YeManCC.exe'}))
        Need ($retried.Count -eq 1 -and $retried[0].written -and !$retried[0].lost -and $retried[0].backup) 'retry did not preserve a single rollback entry with a good preimage'
    } elseif ($LockUi) {
        Need (!$steps.Contains('replace-exe') -and !$hostObserved.Contains('launch-new')) 'a locked core asset still published the new exe'
        Need ([IO.File]::ReadAllText($exePath) -ceq 'old core EXE' -and $receipt.phase -ceq 'rolled-back') 'core asset lock lost the old exe or rollback outcome'
    } elseif ($LockCore) {
        Need (!$hostObserved.Contains('launch-new') -and $hostObserved.Contains('relaunch-old')) 'core failure did not recover to old app'
        Need ($receipt.phase -eq 'rolled-back' -and $phases[-1] -eq 'repair-required' -and $receipt.error -match 'UPDATE_CORE_FILES_INCOMPLETE') 'failed core incorrectly confirmed'
        Need ($ordinaryFileLedger.Where({$_.relative -eq 'index.html' -and $_.written}).Count -eq 1) 'core lock skipped following UI update'
        Need ([IO.File]::ReadAllText($exePath) -ceq 'old core EXE' -and [IO.File]::ReadAllText($oldUi) -ceq 'old core UI') 'old core did not recover'
        Need ([IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq 'old TDP') 'TDP transaction was not restored'
    } elseif ($ReleaseRollbackLock -and !$ChangeRollbackTarget) {
        Need ($hostObserved.Contains('released-rollback-lock') -and $hostObserved.Contains('relaunch-old')) 'transient rollback block prevented recovery'
        Need ($receipt.phase -ceq 'rolled-back' -and $phases[-1] -ceq 'repair-required' -and !$script:ymccInstallIssues['rollback-file']) 'resolved rollback lock reported as incomplete'
        Need ([IO.File]::ReadAllText($oldUi) -ceq 'old core UI' -and [IO.File]::ReadAllText($exePath) -ceq 'old core EXE') 'transient rollback lock left mixed core files'
    } elseif ($BlockRollback) {
        Need ($receipt.phase -ceq 'failed' -and $phases[-1] -ceq 'repair-required' -and $receipt.error -match 'UPDATE_ROLLBACK_FILES_INCOMPLETE') 'locked rollback incorrectly reported success'
        $expectedUi=if ($ChangeRollbackTarget) {'written by another owner'} else {'new core UI'}
        Need (!$hostObserved.Contains('relaunch-old') -and [IO.File]::ReadAllText($oldUi) -ceq $expectedUi) 'failed rollback launched a mixed install or changed another owner''s data'
        Need ($script:ymccInstallIssues['rollback-file'] -eq 1) 'rollback failure reported more than once'
        Need ([IO.Directory]::Exists($staging)) 'failed rollback removed staging evidence'
        Assert-FixtureUiPreimage
    } elseif ($AfterRollback -or $AfterHardStop) {
        Need ($hostObserved.Contains('launch-new') -and $receipt.phase -eq 'committed' -and $phases[-1] -eq 'committed') 'releasing the lock on the same installation did not allow commit'
        Need ([IO.File]::ReadAllText($oldConfig) -ceq '{}' -and [IO.File]::ReadAllText((Join-Path $tdpTarget 'YeManTdpCtl.exe')) -ceq 'new TDP') 'retry did not install new config and TDP'
        if ($AfterHardStop) {
            Need ([IO.Directory]::Exists((Join-Path $sandbox 'staging'))) 'new transaction consumed the interrupted staging workspace'
            if ($expectedUndoReplay) { Need ($steps.Contains('recover-ordinary-files')) 'new transaction skipped interrupted ordinary-file recovery' }
        }
    } else {
        Need ($hostObserved.Contains('launch-new') -and $receipt.phase -eq 'committed' -and $phases[-1] -eq 'committed') 'optional lock prevented commit'
        Need ($receipt.issues.YeManCC -eq 1 -and [IO.File]::ReadAllText($oldConfig) -ceq 'invalid old JSON') 'locked config missing issue or changed'
    }
    Write-Output "PASS production install control flow: $Case retry=$AfterRollback"
}
if ($CrashAt) {
    if ($CrashAt -like '*old-input-archive*') { . Run-InstallCase 'terminated-install' -LegacyArchive clean }
    else { . Run-InstallCase 'terminated-install' }
    throw 'The requested crash checkpoint was not reached'
}
if (!$CrashReplayOnly) {
. Run-InstallCase 'managed-copy-denied'
. Run-InstallCase 'managed-copy-denied' -AfterRollback
if ($ManagedRepairOnly) { return }
Test-PawnioRepairIntent
. Run-InstallCase 'managed-directory-lock'
. Run-InstallCase 'managed-directory-lock' -AfterRollback
. Run-InstallCase 'tdp-partial-cleanup'
. Run-InstallCase 'tdp-corrupt-intent' -AfterRollback
. Run-InstallCase 'tdp-real-lock' -TdpLockCase
. Run-InstallCase 'tdp-real-lock' -TdpLockCase -AfterRollback
. Run-InstallCase 'tdp-collision-after-backup' -TdpCollision
foreach ($moduleCase in @('input-locked','decky-busy','input-invalid')) {
    . Run-InstallCase "module-$moduleCase" -ModuleDeferral $moduleCase
    if ($moduleCase -cne 'input-invalid') { . Run-InstallCase "module-$moduleCase" -ModuleDeferral $moduleCase -AfterRollback }
}
. Run-InstallCase 'post-start-exited' -CommitGate exited
. Run-InstallCase 'post-start-drift' -CommitGate changed
. Run-InstallCase 'post-start-child-still-running' -CommitGate cannot-stop
. Run-InstallCase 'late-core-change' -FinalCoreGate changed
. Run-InstallCase 'late-core-change' -AfterHardStop
. Run-InstallCase 'late-core-transient-lock' -FinalCoreGate transient-lock
. Run-InstallCase 'forward-optional-failures'
. Run-InstallCase 'forward-optional-failures' -AfterRollback
. Run-InstallCase 'reverse-core-lock' -LockCore
. Run-InstallCase 'reverse-core-lock' -AfterRollback
. Run-InstallCase 'transient-core-lock' -LockCore -ReleaseAtRetry
. Run-InstallCase 'persistent-ui-lock' -LockUi
. Run-InstallCase 'hc-cleanup-repair' -HcCleanupCase
. Run-InstallCase 'hc-cleanup-repair' -HcCleanupCase -AfterRollback
. Run-InstallCase 'rollback-ui-transient' -BlockRollback -ReleaseRollbackLock
. Run-InstallCase 'rollback-ui-concurrent-change' -BlockRollback -ReleaseRollbackLock -ChangeRollbackTarget
. Run-InstallCase 'rollback-ui-lock' -BlockRollback
. Run-InstallCase 'rollback-ui-lock' -AfterHardStop
. Run-InstallCase 'maintenance-rejected' -RejectMaintenance
. Run-InstallCase 'parent-exit-deferred' -ParentBlocked
. Run-InstallCase 'parent-exit-deferred' -ParentBlocked -AfterRollback
foreach ($scenario in @('clean','locked','module-failed','launch-fails','directory','junction','other-repair')) {
    . Run-InstallCase "archive-$scenario" -LegacyArchive $scenario
    if ($scenario -in @('locked','module-failed')) { . Run-InstallCase "archive-$scenario" -LegacyArchive $scenario -AfterRollback }
}

}
$checkpoints=if ($CrashReplayOnly) { 'replace-exe' } else { @('tdp-backup-moved','replace-exe','prepare-launch','retire-old-input-archive','confirm-old-input-archive-retired') }
foreach ($checkpoint in $checkpoints) {
    $childRoot=Join-Path $root ('kill-'+$checkpoint)
    $childOutput=& $fixturePowerShell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -EvidenceDir $childRoot -CrashAt $checkpoint
    $childExit=$LASTEXITCODE
    $case=Join-Path $childRoot 'terminated-install'
    $marker=Join-Path $case 'crash-checkpoint.txt'
    if (!$childExit -or ![IO.File]::Exists($marker)) { throw "Crash subprocess did not reach $checkpoint`: $childOutput" }
    Need ([IO.File]::ReadAllText($marker) -ceq $checkpoint) 'crash checkpoint differs'
    if ($checkpoint -ceq 'tdp-backup-moved') {
        $intent=Join-Path $case 'fixture-journal.json.tdp-swap';$pc=Join-Path $case 'installed/PowerControl'
        Need ([IO.File]::ReadAllText($intent) -ceq ('a'*32) -and ![IO.Directory]::Exists((Join-Path $pc 'pawnio'))) 'interrupted swap lost its intent or did not hit missing target boundary'
        Need ([IO.File]::ReadAllText((Join-Path $pc ('pawnio.rollback-'+('a'*32)+'/YeManTdpCtl.exe'))) -ceq 'old TDP') 'interrupted update lost the previous runtime'
        & { $root=$childRoot; . Run-InstallCase 'terminated-install' -AfterHardStop }
        Need ([IO.File]::Exists((Join-Path $case 'tdp-restored-before-retry.txt')) -and ![IO.File]::Exists($intent) -and [IO.File]::ReadAllText((Join-Path $pc 'pawnio/YeManTdpCtl.exe')) -ceq 'new TDP') 'retry did not reconstitute old then verify new PawnIO'
        Write-Output 'PASS: hard PawnIO swap interruption replays the protected old-runtime intent before retry'
        continue
    }
    if ($checkpoint -like '*old-input-archive*') {
        $durable=Get-Content -LiteralPath (Join-Path $case 'fixture-journal.json') -Raw | ConvertFrom-Json
        $crashZip=Join-Path $case 'installed/PowerControl/redist/ymcc-input-payload.zip'
        Need ($durable.phase -ceq 'committed' -and $durable.repairPending) 'cleanup interruption lost durable repair authorization'
        Need ([IO.File]::Exists($crashZip) -eq ($checkpoint -ceq 'retire-old-input-archive')) 'unexpected file state at interruption boundary'
        & { $root=$childRoot; . Run-InstallCase 'terminated-install' -AfterHardStop -LegacyArchive clean }
        continue
    }
    $program=Join-Path $case 'installed/YeManCC'
    $expectedExe=if($checkpoint -ceq 'replace-exe'){'old core EXE'}else{'new core EXE'}
    Need ([IO.File]::ReadAllText((Join-Path $program 'YeManCC.exe')) -ceq $expectedExe) 'crash boundary left the wrong exe generation'
    Need ([IO.File]::ReadAllText((Join-Path $program 'index.html')) -ceq 'new core UI') 'core assets were not verified before exe boundary'
    Need (![IO.File]::Exists((Join-Path $case 'handshake.json')) -and [IO.Directory]::Exists((Join-Path $case 'staging'))) 'hard stop launched a process or ran normal cleanup'
    Write-Output "PASS: hard process termination at $checkpoint left expected on-disk generation"
    if ($checkpoint -ceq 'replace-exe') {
        & { $root=$childRoot; . Run-InstallCase 'terminated-install' -AfterHardStop -FailedCrashReplay }
        # Use a second isolated hard stop for the existing success-direction test.
        $childRoot=Join-Path $root 'kill-replace-exe-success'
        $null=& $fixturePowerShell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -EvidenceDir $childRoot -CrashAt $checkpoint
        Need ($LASTEXITCODE -and [IO.File]::Exists((Join-Path $childRoot 'terminated-install/crash-checkpoint.txt'))) 'success replay did not reach hard stop'
        & { $root=$childRoot; . Run-InstallCase 'terminated-install' -AfterHardStop -ReleaseReplayAtResidentExit }
        Write-Output 'PASS: replay recovered a core file released by resident process shutdown'
        continue
    }
    & { $root=$childRoot; . Run-InstallCase 'terminated-install' -AfterHardStop }
}
