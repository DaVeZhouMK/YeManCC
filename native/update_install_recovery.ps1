# Embedded from current native source. Cached LocalAppData helpers never serve
# as authorization for a same-version installation.
function Assert-YmccRecoveryAcl([string]$Path) {
    $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'UPDATE_RECOVERY_REPARSE_POINT'}
    $acl=Get-Acl -LiteralPath $Path -ErrorAction Stop
    $allowed=@('S-1-5-18','S-1-5-32-544')
    if(!$acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $allowed){throw 'UPDATE_RECOVERY_UNPROTECTED_OWNER'}
    $seen=@{}
    foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
        if($rule.AccessControlType -ne 'Allow' -or $rule.IdentityReference.Value -notin $allowed){throw 'UPDATE_RECOVERY_UNPROTECTED_ACCESS'}
        $seen[$rule.IdentityReference.Value]=$true
    }
    if(!$seen['S-1-5-18'] -or !$seen['S-1-5-32-544']){throw 'UPDATE_RECOVERY_MISSING_ACCESS'}
}
function Test-YmccRecoveryInteger($Value,[uint64]$Maximum=[int64]::MaxValue){
    return ($Value -is [byte] -or $Value -is [sbyte] -or $Value -is [int16] -or $Value -is [uint16] -or $Value -is [int32] -or $Value -is [uint32] -or $Value -is [int64] -or $Value -is [uint64]) -and $Value -ge 0 -and $Value -le $Maximum
}
function Assert-YmccRecoveryDepth($Value,[int]$Depth=0){
    if($Depth -gt 32){throw 'UPDATE_RECOVERY_DEPTH_LIMIT'}
    if($Value -is [pscustomobject]){foreach($property in $Value.PSObject.Properties){Assert-YmccRecoveryDepth $property.Value ($Depth+1)}}
    elseif($Value -is [Collections.IDictionary]){foreach($key in $Value.Keys){Assert-YmccRecoveryDepth $Value[$key] ($Depth+1)}}
    elseif($Value -is [array]){foreach($item in $Value){Assert-YmccRecoveryDepth $item ($Depth+1)}}
}
function Assert-YmccRecoveryDocument($Journal){
    Assert-YmccRecoveryDepth $Journal
    if(!$Journal -or $Journal -isnot [pscustomobject] -or !(Test-YmccRecoveryInteger $Journal.schema 1) -or $Journal.schema -ne 1 -or $Journal.owner -isnot [string] -or $Journal.owner -cne 'YMCC.FullInstall'){throw 'UPDATE_RECOVERY_SCHEMA_INVALID'}
    if($Journal.PSObject.Properties['schemaVersion'] -and (!(Test-YmccRecoveryInteger $Journal.schemaVersion 1) -or $Journal.schemaVersion -ne 1)){throw 'UPDATE_RECOVERY_SCHEMA_INVALID'}
    foreach($key in @('operationId','version','sha256','exePath','powerControl','phase')){
        $value=$Journal.$key;$limit=if($key -eq 'operationId'){128}else{32768}
        if($value -isnot [string] -or !$value.Length -or $value.Length -gt $limit -or $value.IndexOf([char]0) -ge 0){throw ('UPDATE_RECOVERY_FIELD_INVALID_'+$key)}
    }
    if($Journal.version -cnotmatch '^(0|[1-9][0-9]{0,9})\.(0|[1-9][0-9]{0,9})\.(0|[1-9][0-9]{0,9})$' -or @($Journal.version.Split('.')|Where-Object{[uint64]$_ -gt [int32]::MaxValue}).Count -or $Journal.sha256 -cnotmatch '^[a-fA-F0-9]{64}$'){throw 'UPDATE_RECOVERY_ID_INVALID'}
    if($Journal.phase -cnotin @('authorized','preparing','applying','repair-required','committed','rolled-back','failed')){throw 'UPDATE_RECOVERY_PHASE_INVALID'}
    if($Journal.PSObject.Properties['repairPending'] -and ($Journal.phase -cne 'committed' -or $Journal.repairPending -isnot [bool])){throw 'UPDATE_RECOVERY_PENDING_INVALID'}
    if($Journal.PSObject.Properties['rollbackBaselineUnverified'] -and ($Journal.rollbackBaselineUnverified -isnot [bool] -or $Journal.phase -ceq 'committed' -or (!$Journal.rollbackBaselineUnverified -and $Journal.phase -cne 'repair-required'))){throw 'UPDATE_RECOVERY_BASELINE_INVALID'}
    if($Journal.PSObject.Properties['ordinaryUndoId'] -and ($Journal.phase -ceq 'committed' -or $Journal.ordinaryUndoId -isnot [string] -or $Journal.ordinaryUndoId -cnotmatch '\A[0-9a-f]{32}\z')){throw 'UPDATE_ORDINARY_UNDO_ID_INVALID'}
    foreach($key in @('exePath','powerControl','launcherImage','helperImage')){
        if(!$Journal.PSObject.Properties[$key]){continue};$value=$Journal.$key
        if($value -isnot [string] -or !$value.Length -or $value.Length -gt 32768 -or $value.IndexOf([char]0) -ge 0 -or ![IO.Path]::IsPathRooted($value)){throw 'UPDATE_RECOVERY_PATH_INVALID'}
        $null=[IO.Path]::GetFullPath($value)
    }
    foreach($key in @('authorizedAt','updatedAt')){if($Journal.PSObject.Properties[$key] -and !(Test-YmccRecoveryInteger $Journal.$key)){throw 'UPDATE_RECOVERY_TIME_INVALID'}}
    foreach($key in @('launcherPid','helperPid')){if($Journal.PSObject.Properties[$key] -and !(Test-YmccRecoveryInteger $Journal.$key ([uint32]::MaxValue))){throw 'UPDATE_RECOVERY_PID_INVALID'}}
    foreach($key in @('launcherCreation','helperCreation')){if($Journal.PSObject.Properties[$key] -and ($Journal.$key -isnot [string] -or $Journal.$key -cnotmatch '^[0-9]{1,20}$')){throw 'UPDATE_RECOVERY_CREATION_INVALID'}}
}
function Test-YmccRecoverySharingViolation($ErrorRecord,[switch]$Replacing,[switch]$AtomicRestore){
    $exception=$ErrorRecord.Exception
    while($exception.InnerException){$exception=$exception.InnerException}
    $code=$exception.HResult -band 65535
    return ($code -in @(32,33,1224) -or ($Replacing -and $code -eq 5) -or (($Replacing -or $AtomicRestore) -and $code -eq 1175))
}
function Get-YmccRecoverySnapshot([string]$Path){
    for($attempt=0;$attempt -lt 6;$attempt++){
        try{return (Get-YmccRecoverySnapshotOnce $Path)}catch{
            if(!(Test-YmccRecoverySharingViolation $_) -or $attempt -eq 5){throw}
            Start-Sleep -Milliseconds 50
        }
    }
}
function Get-YmccRecoverySnapshotOnce([string]$Path){
    Assert-YmccRecoveryAcl (Split-Path -Parent $Path);Assert-YmccRecoveryAcl $Path
    if(([IO.File]::GetAttributes($Path) -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)) -ne 0){throw 'UPDATE_RECOVERY_NOT_REGULAR'}
    $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try{
        if($stream.Length -lt 1 -or $stream.Length -gt 65536){throw 'UPDATE_RECOVERY_JOURNAL_SIZE_INVALID'}
        $bytes=[byte[]]::new([int]$stream.Length);$offset=0
        while($offset -lt $bytes.Length){$count=$stream.Read($bytes,$offset,$bytes.Length-$offset);if(!$count){throw 'UPDATE_RECOVERY_JOURNAL_SHORT_READ'};$offset+=$count}
        if($stream.ReadByte() -ne -1 -or $stream.Length -ne $bytes.Length){throw 'UPDATE_RECOVERY_JOURNAL_CHANGED'}
    }finally{$stream.Dispose()}
    $skip=0;$encoding=[Text.UTF8Encoding]::new($false,$true)
    if($bytes.Length -ge 2 -and $bytes[0] -eq 255 -and $bytes[1] -eq 254){$skip=2;$encoding=[Text.UnicodeEncoding]::new($false,$true,$true)}
    elseif($bytes.Length -ge 2 -and $bytes[0] -eq 254 -and $bytes[1] -eq 255){$skip=2;$encoding=[Text.UnicodeEncoding]::new($true,$true,$true)}
    elseif($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191){$skip=3}
    $text=$encoding.GetString($bytes,$skip,$bytes.Length-$skip)
    Initialize-YmccModuleJournalJson;[Ymcc.ModuleJournalJson]::AssertObject($text)
    $j=$text|ConvertFrom-Json -ErrorAction Stop;Assert-YmccRecoveryDocument $j
    return [pscustomobject]@{Document=$j;Bytes=$bytes;Text=$text}
}
function Get-YmccInstallJournal {
    $j=(Get-YmccRecoverySnapshot $recoveryJournal).Document
    if($j.operationId -cne $operationId -or $j.version -cne $version -or $j.sha256 -ine $sha256 -or
        [IO.Path]::GetFullPath($j.exePath).TrimEnd('\') -ine [IO.Path]::GetFullPath($exePath).TrimEnd('\') -or
        [IO.Path]::GetFullPath($j.powerControl).TrimEnd('\') -ine [IO.Path]::GetFullPath($pcDir).TrimEnd('\')){throw 'UPDATE_RECOVERY_TRANSACTION_MISMATCH'}
    return $j
}
function Test-YmccRecoveryBytes([byte[]]$Left,[byte[]]$Right){
    if($Left.Length -ne $Right.Length){return $false};for($i=0;$i -lt $Left.Length;$i++){if($Left[$i] -ne $Right[$i]){return $false}};return $true
}
function Write-YmccRecoveryFile([string]$Path,[byte[]]$Bytes) {
    # CreateNew never replaces a pre-existing backup. The protected parent is
    # still required; apply the explicit file ACL before writing journal bytes.
    $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{
        $acl=[Security.AccessControl.FileSecurity]::new();$acl.SetSecurityDescriptorSddlForm('O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)')
        Set-Acl -LiteralPath $Path -AclObject $acl -ErrorAction Stop;Assert-YmccRecoveryAcl $Path
        $stream.Write($Bytes,0,$Bytes.Length);$stream.Flush($true)
    }finally{$stream.Dispose()}
}
function Test-YmccInstallDiskFull($Failure) {
    $exception=$Failure.Exception
    for ($depth=0; $exception -and $depth -lt 8; $depth++) {
        if ($exception.HResult -in @(-2147024857,-2147024784) -or
            ($exception -is [ComponentModel.Win32Exception] -and $exception.NativeErrorCode -in @(39,112))) { return $true }
        $exception=$exception.InnerException
    }
    return $false
}
function Get-YmccDeckyInstallIssueKind($Failure) {
    if (Test-YmccInstallDiskFull $Failure) { return 'disk-full' }
    $exception=$Failure.Exception
    for ($depth=0; $exception -and $depth -lt 8; $depth++) {
        switch -CaseSensitive -Regex ([string]$exception.Message) {
            '^DECKY_BACKEND_IN_USE_OR_UNAVAILABLE:' { return 'backend-unavailable' }
            '^DECKY_PREPARATION_LEASE_INVALID(?:;|$)' { return 'preparation-lease-invalid' }
            '^MODULE_MAINTENANCE_BUSY:' { return 'maintenance-busy' }
            '^DECKY_ROLLBACK_INCOMPLETE:' { return 'rollback-incomplete' }
            '^DECKY_(?:PACKAGE_HASH_MISMATCH |PACKAGE_FILE_MISSING |(?:MANIFEST_INVALID|MANAGED_FILE_INVALID|LOADER_IDENTITY_INVALID|PACKAGE_FILESET_INVALID|PLUGIN_IDENTITY_INVALID)(?:;|$))' { return 'package-invalid' }
            '^DECKY_TARGET_CHANGED_(?:BEFORE|DURING)_INSTALL(?:;|$)' { return 'target-changed' }
            '^DECKY_(?:REPARSE_POINT_REFUSED|PATH_NOT_ABSOLUTE|PATH_IS_VOLUME_ROOT|PATH_INVALID|PATH_ESCAPES_HOME|SOURCE_TARGET_OVERLAP)(?:;|$)' { return 'path-refused' }
            '^DECKY_(?:STAGED|COMMIT|FINAL|BACKUP)_HASH_MISMATCH(?:;|$)' { return 'write-verification-failed' }
        }
        if (($exception.HResult -band 65535) -in @(32,33,1224) -or
            ($exception -is [ComponentModel.Win32Exception] -and $exception.NativeErrorCode -in @(32,33,1224))) { return 'file-busy' }
        if ($exception -is [UnauthorizedAccessException] -or $exception.HResult -eq -2147024891 -or
            ($exception -is [ComponentModel.Win32Exception] -and $exception.NativeErrorCode -eq 5)) { return 'access-denied' }
        $exception=$exception.InnerException
    }
    return 'unclassified'
}
function Add-YmccInstallIssue([string]$Step, $Failure, [switch]$Core) {
    if (!$script:ymccInstallIssues) { $script:ymccInstallIssues=[ordered]@{} }
    $script:ymccInstallIssues[$Step]=1+[int]$script:ymccInstallIssues[$Step]
    if ($Step -ceq 'stop-residents') {
        # Never trust or retain executable names or exception text. A failure
        # here remains diagnostic, not permission to stop additional processes.
        try {
            $script:ymccResidentStopKind=switch -CaseSensitive -Regex ([string]$Failure.Exception.Message) {
                '^unable to verify a resident updater process path: ' { 'identity-unconfirmed'; break }
                '^resident YeMan runtime process could not be force-closed before update: ' { 'exit-timeout'; break }
                default { 'unclassified' }
            }
        } catch { }
    }
    if ($Step -cin @('apply-input','plan-decky','apply-decky')) {
        try {
            $kind=Get-YmccDeckyInstallIssueKind $Failure
            if ($kind -cin @('file-busy','disk-full','backend-unavailable','preparation-lease-invalid','maintenance-busy','rollback-incomplete')) {
                $script:ymccDeferredModuleRepair=$true
            }
            if ($Step -cne 'apply-input') {
                if ($null -eq $script:ymccDeckyIssueKinds) { $script:ymccDeckyIssueKinds=[ordered]@{} }
                if (!$script:ymccDeckyIssueKinds.Contains($Step)) { $script:ymccDeckyIssueKinds[$Step]=$kind }
            }
        } catch { } # Classification cannot change the install outcome.
    }
    if ($Core) { $script:ymccCoreWriteFailures++ }
    Write-Warning ('UPDATE_CONTINUED ['+$Step+']: '+$Failure.Exception.Message) -WarningAction Continue
}
function Write-YmccInstallState([string]$Phase, [int]$ProcessId=0) {
    try {
        $snapshot=[ordered]@{phase=$Phase;version=$version}
        if ($ProcessId) { $snapshot.pid=$ProcessId }
        if ($script:ymccInstallIssues) { $snapshot.issues=$script:ymccInstallIssues }
        Write-Utf8Atomic $state ($snapshot | ConvertTo-Json -Compress) 2
    } catch { Add-YmccInstallIssue 'write-state' $_ }
}
# Only package-declared destinations reach this function. Keep the old name live
# until an atomic replace succeeds, except for a directory at an exact file path.
function Clear-YmccManagedReadOnly([string]$Path) {
    $flags=[IO.File]::GetAttributes($Path)
    if ($flags -band [IO.FileAttributes]::ReadOnly) { [IO.File]::SetAttributes($Path,($flags -band (-bnot [IO.FileAttributes]::ReadOnly))) }
}
function Get-YmccOrdinaryFileHash([string]$Path) {
    return (Get-YmccDeckyHash $Path)
}
function Get-YmccOrdinaryUndoPath([string]$Id) {
    if ($Id -cnotmatch '\A[0-9a-f]{32}\z') { throw 'UPDATE_ORDINARY_UNDO_ID_INVALID' }
    $parent=[IO.Path]::GetDirectoryName($recoveryJournal)
    Assert-YmccRecoveryAcl $parent
    return (Resolve-YmccDeckyPath $parent ('ordinary-'+$Id))
}
function New-YmccOrdinaryUndoRoot([string]$Id) {
    $root=Get-YmccOrdinaryUndoPath $Id
    if (Test-Path -LiteralPath $root) { throw 'UPDATE_ORDINARY_UNDO_ALREADY_EXISTS' }
    $null=[IO.Directory]::CreateDirectory($root)
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetSecurityDescriptorSddlForm('O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)')
    Set-YmccOrdinaryUndoAcl $root $acl
    return $root
}
function Set-YmccOrdinaryUndoAcl([string]$Path,$Acl) {
    Set-Acl -LiteralPath $Path -AclObject $Acl -ErrorAction Stop
    Assert-YmccRecoveryAcl $Path
}
function Write-YmccOrdinaryPreimage([string]$Target,[string]$Path) {
    $src=[IO.File]::Open($Target,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try {
        if ($src.Length -gt 1073741824) { throw 'UPDATE_ORDINARY_PREIMAGE_TOO_LARGE' }
        $dst=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try { $src.CopyTo($dst); $dst.Flush($true) } finally { $dst.Dispose() }
    } finally { $src.Dispose() }
}
function Write-YmccOrdinaryUndoRecord([string]$Root,[string]$Target,$Entry) {
    $base=(Resolve-YmccDeckyPath $installRoot)+'\'
    if (!$Target.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)) { throw 'UPDATE_ORDINARY_UNDO_TARGET_OUTSIDE_INSTALL' }
    $relative=$Target.Substring($base.Length).Replace('\','/')
    if ($relative.Length -gt 4096 -or $relative -match '[\x00-\x1f]') { throw 'UPDATE_ORDINARY_UNDO_TARGET_INVALID' }
    $doc=[ordered]@{relative=$relative;before=[string]$Entry.backupHash;after=$Entry.expected;readOnly=$Entry.readOnly}
    if ($Entry.directoryId) { $doc.directoryId=$Entry.directoryId }
    $path=Join-Path $Root ($Entry.undoKey+'.json')
    $temp=$path+'.tmp'
    try {
        Write-YmccRecoveryFile $temp ([Text.UTF8Encoding]::new($false,$true).GetBytes(($doc | ConvertTo-Json -Compress)))
        [IO.File]::Move($temp,$path)
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
function Restore-YmccOrdinaryUndoRow([string]$Root,$File,$Row,[string]$Target) {
    if ($Row.directoryId) { return (Restore-YmccOrdinaryDirectory $Row $Target) }
    try { $kind=[IO.File]::GetAttributes($Target) } catch [IO.FileNotFoundException],[IO.DirectoryNotFoundException] { $kind=$null }
    if ($null -ne $kind -and ($kind -band [IO.FileAttributes]::Directory)) { return $false }
    $current=if ($null -ne $kind) { Get-YmccOrdinaryFileHash $Target } else { '' }
    if ($current -cne $Row.before) {
        if ($current -cne $Row.after) { return $false }
        if ($Row.before) {
            $data=Resolve-YmccDeckyPath $Root ($File.BaseName+'.bin')
            Assert-YmccOrdinaryPreimage $data $Row.before
            if ((Get-YmccOrdinaryFileHash $Target) -cne $Row.after) { return $false }
            Set-YmccDeckyAtomic $installRoot $Row.relative $data $null $Row.before
        } else {
            if ((Get-YmccOrdinaryFileHash $Target) -cne $Row.after) { return $false }
            [IO.File]::Delete($Target)
            if ([IO.File]::Exists($Target)) { throw 'UPDATE_ORDINARY_UNDO_REMOVE_UNCONFIRMED' }
        }
    }
    if ($Row.before -and $Row.readOnly) { [IO.File]::SetAttributes($Target,([IO.File]::GetAttributes($Target) -bor [IO.FileAttributes]::ReadOnly)) }
    return $true
}
function Restore-YmccOrdinaryDirectory($Row,[string]$Target) {
    $parent=[IO.Path]::GetDirectoryName($Target)
    $saved=Resolve-YmccDeckyPath $parent ('.ymcc-retired-'+$Row.directoryId)
    $incoming=Resolve-YmccDeckyPath $parent ('.ymcc-unpublished-'+$Row.directoryId)
    if ([IO.Directory]::Exists($Target)) {
        if ([IO.Directory]::Exists($saved)) { return $false }
        return (Remove-YmccUnpublishedDirectoryFile $incoming $Row.after)
    }
    if (![IO.Directory]::Exists($saved)) { return $false }
    if ([IO.File]::Exists($Target)) {
        if ((Get-YmccOrdinaryFileHash $Target) -cne $Row.after -or [IO.File]::Exists($incoming)) { return $false }
        [IO.File]::Move($Target,$incoming)
    }
    try {
        if ([IO.File]::Exists($incoming) -and (Get-YmccOrdinaryFileHash $incoming) -cne $Row.after) {
            # The name could have changed owners after our first hash read.
            if (![IO.File]::Exists($Target) -and ![IO.Directory]::Exists($Target)) { [IO.File]::Move($incoming,$Target) }
            return $false
        }
        [IO.Directory]::Move($saved,$Target)
    }
    catch {
        # Leave the published file recoverable if the name cannot be reclaimed.
        if (![IO.File]::Exists($Target) -and ![IO.Directory]::Exists($Target) -and [IO.File]::Exists($incoming)) {
            [IO.File]::Move($incoming,$Target)
        }
        throw
    }
    return (Remove-YmccUnpublishedDirectoryFile $incoming $Row.after)
}
function Remove-YmccUnpublishedDirectoryFile([string]$Path,[string]$Hash) {
    try {
        $attributes=[IO.File]::GetAttributes($Path)
        if ($attributes -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)) { return $false }
        if ((Get-YmccOrdinaryFileHash $Path) -cne $Hash) { return $false }
        [IO.File]::Delete($Path)
        return $true
    } catch [IO.FileNotFoundException],[IO.DirectoryNotFoundException] { return $true }
    catch { throw [IO.IOException]::new('UPDATE_UNPUBLISHED_DIRECTORY_CLEANUP_PENDING', $_.Exception) }
}
function Assert-YmccOrdinaryPreimage([string]$Path,[string]$Expected) {
    try { $hash=Get-YmccOrdinaryFileHash $Path }
    catch [IO.FileNotFoundException],[IO.DirectoryNotFoundException] { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_PREIMAGE_MISSING', $_.Exception) }
    if ($hash -cne $Expected) { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_PREIMAGE_CHANGED') }
}
function Read-YmccOrdinaryUndoRow($File) {
    Assert-YmccRecoveryAcl $File.FullName
    try { $row=Read-YmccDeckyDocument $File.FullName } catch {
        $reason=$_.Exception
        while($reason.InnerException){$reason=$reason.InnerException}
        if ($reason -is [ArgumentException] -or $reason.Message -cmatch '\ADECKY_DOCUMENT_[A-Z_]+\z') {
            throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_RECORD_INVALID', $_.Exception)
        }
        throw
    }
    if ($row.relative -isnot [string] -or !$row.relative -or $row.relative.Length -gt 4096 -or
        $row.relative -match '[\\:*?"<>|\x00-\x1f]|^/|/$|//|(^|/)\.{1,2}(/|$)|[. ](/|$)' -or
        $row.before -isnot [string] -or ($row.before -and $row.before -cnotmatch '\A[0-9a-f]{64}\z') -or
        $row.after -isnot [string] -or $row.after -cnotmatch '\A[0-9a-f]{64}\z' -or $row.readOnly -isnot [bool] -or
        ($row.PSObject.Properties['directoryId'] -and ($row.directoryId -isnot [string] -or $row.directoryId -cnotmatch '\A[0-9a-f]{32}\z' -or $row.before -or $row.readOnly))) {
        throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_RECORD_INVALID')
    }
    return $row
}
function Test-YmccUpdaterUserSettingsTarget([string]$Root,[string]$Relative,[switch]$ProtectContainers,[switch]$MemReductIniOnly) {
    if (!$pcDir) { return $false }
    $target=[IO.Path]::GetFullPath((Join-Path $Root $Relative)).Replace('/','\').TrimEnd('\')
    $configRoots=@()
    if ($exeDir) { $configRoots += Join-Path $exeDir 'PowerControl' }
    $configRoots += $pcDir
    # Ordinary file publication may retire a directory, so protect these
    # exact ancestor names without excluding managed children or old restore rows.
    $path=$null
    foreach ($configRoot in $configRoots) {
        $base=[IO.Path]::GetFullPath($configRoot).Replace('/','\').TrimEnd('\')
        if ($ProtectContainers -and $target.Equals($base,[StringComparison]::OrdinalIgnoreCase)) { return $true }
        if (!$target.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase)) { continue }
        $path=$target.Substring($base.Length+1)
        break
    }
    if ($null -eq $path) { return $false }
    if ($MemReductIniOnly) { return $path -ieq 'MG-AUTO\memreduct.ini' }
    # These files belong to the local process recovery owner, including during rollback.
    if ($path -match '\A(?:Sleep\\(?:manual-suspended|suspended)(?:\\|\z)|Sleep\\quickapp_suspended\.json\z)') { return $true }
    if ($ProtectContainers -and $path -match '\A(?:Sleep|ui-background)\z') { return $true }
    # Mirror PowerControl/settings-baseline.json and the package ownership
    # filter; incoming settings or manifests cannot expand this exclusion.
    return $path -match '\A(?:yeman-settings\.json|ui-settings\.json|summon\.json|music_player\.json|performance-schedule\.json|control-config\.json|tdp\.txt|fps-ac\.txt|autofloat\.json|tdp-auto-apply\.json|cpu_profiles\.json|cpu_autostart\.json|cpu_auto_enable\.json|cpu_lock\.json|Sleep\\sleepguard\.json|launch_apps\.json|boot_config\.json|yeman-power-scheme\.json|tray_resident\.json|autoclose\.json|ui-background\\(?:background|dynamic-online|dynamic)\.json|game-custom\.json)(?:\z|\\|\.bak|\.corrupt-|\.before-(?:user-reset|upgrade|auto-recovery|bounded-recovery|backup-replacement)-|\.ymcc-retired-)'
}
function Recover-YmccOrdinaryUndo([string]$Root) {
    try { $kind=[IO.File]::GetAttributes($Root) }
    catch [IO.FileNotFoundException],[IO.DirectoryNotFoundException] { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_ROOT_MISSING', $_.Exception) }
    Assert-YmccRecoveryAcl $Root
    if (!($kind -band [IO.FileAttributes]::Directory)) { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_ROOT_INVALID') }
    $records=@(Get-ChildItem -LiteralPath $Root -Filter '*.json' -Force -ErrorAction Stop | Select-Object -First 4097)
    if ($records.Count -gt 4096) { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_RECORD_LIMIT') }
    $checked=[Collections.Generic.List[object]]::new()
    $conflicts=0
    foreach ($file in $records) {
        if ($file.Name -cnotmatch '\A(?:[0-9]{4}|[0-9]{10})-[0-9a-f]{32}\.json\z' -or $file.PSIsContainer -or $file.Length -gt 32768) { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_RECORD_INVALID') }
        $row=Read-YmccOrdinaryUndoRow $file
        # Older helpers could claim these paths. Keep that journal as evidence,
        # but do not let matching after-bytes authorize modifying user data.
        if ((Test-YmccUpdaterUserSettingsTarget $installRoot $row.relative) -or
            ($row.relative -imatch '(?:^|/)MG-AUTO/memreduct\.ini\z' -and (Test-YmccUpdaterUserSettingsTarget $installRoot $row.relative -MemReductIniOnly))) {
            $conflicts++; continue
        }
        $checked.Add([pscustomobject]@{file=$file;row=$row;target=(Resolve-YmccDeckyPath $installRoot $row.relative)})
    }
    $blocked=@{}
    $pending=[Collections.Generic.List[object]]::new()
    foreach ($record in $checked | Sort-Object { [long]$_.file.BaseName.Split('-')[0] } -Descending) {
        $file=$record.file; $row=$record.row; $target=$record.target
        if (!$blocked.ContainsKey($target)) {
            try {
                if (!(Restore-YmccOrdinaryUndoRow $Root $file $row $target)) { $conflicts++ }
                continue
            } catch {
                # A committed journal cannot retain ordinary undo rows. Keep
                # this journal authoritative until the displaced file is gone.
                if ($_.Exception.Message -ceq 'UPDATE_UNPUBLISHED_DIRECTORY_CLEANUP_PENDING') { throw }
                if (!(Test-YmccRecoverySharingViolation $_ -Replacing)) { throw }
                $blocked[$target]=$_
            }
        }
        # Preserve the complete remaining history for this exact blocked path.
        $pending.Add($record)
    }
    return [pscustomobject]@{conflicts=$conflicts;blocked=$blocked;pending=$pending}
}
function Copy-YmccPendingOrdinaryUndo($Result,[string]$NewRoot) {
    # Publish the new journal pointer only after the pending rows are complete.
    # A killed copy therefore cannot strand the prior journal's evidence.
    for ($i=$Result.pending.Count-1; $i -ge 0; $i--) {
        $record=$Result.pending[$i]; $row=$record.row
        $key=('{0:D10}-{1}' -f ($Result.pending.Count-$i),[guid]::NewGuid().ToString('N'))
        if ($row.before) {
            $old=Resolve-YmccDeckyPath $record.file.DirectoryName ($record.file.BaseName+'.bin')
            $next=Join-Path $NewRoot ($key+'.bin')
            try { Write-YmccOrdinaryPreimage $old $next }
            catch [IO.FileNotFoundException],[IO.DirectoryNotFoundException] { throw [IO.InvalidDataException]::new('UPDATE_ORDINARY_UNDO_PREIMAGE_MISSING', $_.Exception) }
            Assert-YmccOrdinaryPreimage $next $row.before
        }
        Write-YmccOrdinaryUndoRecord $NewRoot $record.target ([pscustomobject]@{undoKey=$key;backupHash=$row.before;expected=$row.after;readOnly=$row.readOnly;directoryId=$row.directoryId})
    }
}
function Remove-YmccOrdinaryUndo([string]$Root) {
    if (!$Root) { return }
    Assert-YmccRecoveryAcl $Root
    foreach ($file in Get-ChildItem -LiteralPath $Root -Force -ErrorAction Stop) {
        if ($file.PSIsContainer -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.Name -cnotmatch '\A(?:[0-9]{4}|[0-9]{10})-[0-9a-f]{32}\.(?:bin|json(?:\.tmp)?)\z') { throw 'UPDATE_ORDINARY_UNDO_CLEANUP_INVALID' }
        [IO.File]::Delete($file.FullName)
    }
    [IO.Directory]::Delete($Root,$false)
}
function Copy-YmccManagedFile([string]$Source, [string]$Root, [string]$Relative, [string]$Bucket, [switch]$Core, $RetryEntry=$null) {
    $temporary=$null
    $entry=$RetryEntry
    $publishing=$false
    $replacingTarget=$false
    $restoreTargetReadOnly=$false
    $retiringDirectory=$false
    $forwardId=$null
    if ($entry) { $entry.pending=$null }
    try {
        $relativePath=$Relative.Replace('\','/')
        if (Test-YmccUpdaterUserSettingsTarget $Root $relativePath -ProtectContainers) { return }
        $target=Resolve-YmccDeckyPath $Root $relativePath
        # The bundled INI seeds an absent Mem Reduct configuration only.
        $seedMemReduct=$relativePath -imatch '(?:^|/)MG-AUTO/memreduct\.ini\z' -and
            (Test-YmccUpdaterUserSettingsTarget $Root $relativePath -MemReductIniOnly)
        if ($seedMemReduct -and !($entry -and $entry.written) -and ([IO.File]::Exists($target) -or [IO.Directory]::Exists($target))) { return }
        if ($ordinaryUndoReplay -and $ordinaryUndoReplay.blocked.ContainsKey($target)) { throw $ordinaryUndoReplay.blocked[$target] }
        if ($entry -and $entry.written) {
            # Publication already succeeded; never restage or replace on a readback retry.
            if ((Get-YmccDeckyHash $target) -cne $entry.expected) { throw 'UPDATE_INSTALLED_FILE_HASH_MISMATCH' }
            if ($entry.backupIssue) { Add-YmccInstallIssue 'old-file-backup' $entry.backupIssue }
            return
        }
        $parent=[IO.Path]::GetDirectoryName($target)
        $null=[IO.Directory]::CreateDirectory($parent)
        $expected=Get-YmccDeckyHash $Source
        if (!$entry) {
            $entry=[pscustomobject]@{root=$Root;relative=$relativePath;expected=$expected;backup=$null;backupHash=$null;retired=$null;directoryId=$null;directoryRetry=$false;lost=$false;written=$false;unchanged=$false;readOnly=$false;source=$Source;bucket=$Bucket;core=[bool]$Core;pending=$null;backupIssue=$null;undoKey=$null;undoReady=$false;ordinal=($ordinaryFileLedger.Count+1+$ordinaryUndoReplay.pending.Count)}
            $ordinaryFileLedger.Add($entry)
        } elseif ($entry.expected -cne $expected) { throw 'UPDATE_RETRY_SOURCE_CHANGED' }
        if (!$seedMemReduct -and $ordinaryUndoRoot -and !$entry.undoReady -and !$entry.backup -and [IO.File]::Exists($target) -and
            [IO.FileInfo]::new($target).Length -eq [IO.FileInfo]::new($Source).Length) {
            $publishing=$true # An occupied target remains eligible for the shared retry budget.
            if ((Get-YmccOrdinaryFileHash $target) -ceq $expected) { $entry.unchanged=$true; return }
            $publishing=$false
        }
        $temporary=Join-Path $parent ('.ymcc-incoming-'+[guid]::NewGuid().ToString('N'))
        [IO.File]::Copy($Source,$temporary,$false)
        Clear-YmccManagedReadOnly $temporary
        if ((Get-YmccDeckyHash $temporary) -cne $expected) { throw 'UPDATE_STAGED_FILE_HASH_MISMATCH' }
        $target=Resolve-YmccDeckyPath $Root $relativePath
        $targetIsDirectory=[IO.Directory]::Exists($target)
        if ($seedMemReduct -and ($targetIsDirectory -or [IO.File]::Exists($target))) { $entry.unchanged=$true; return }
        if ($RetryEntry -and $targetIsDirectory -ne $entry.directoryRetry) { throw 'UPDATE_RETRY_TARGET_TYPE_CHANGED' }
        if ($targetIsDirectory) {
            $forwardId=[guid]::NewGuid().ToString('N')
            $retired=Join-Path $parent ('.ymcc-retired-'+$forwardId)
            if ($ordinaryUndoRoot) {
                if ($entry.ordinal -gt 4096) { $script:ymccUnresolvedManagedLocks++; throw 'UPDATE_ORDINARY_UNDO_RECORD_LIMIT' }
                $entry.directoryId=$forwardId
                $entry.undoKey=('{0:D10}-{1}' -f $entry.ordinal,[guid]::NewGuid().ToString('N'))
                Write-YmccOrdinaryUndoRecord $ordinaryUndoRoot $target $entry
            }
            Write-YmccReverseFileIntent $target $forwardId $expected -ForwardDirectory
            $retiringDirectory=$true
            try { [IO.Directory]::Move($target,$retired) }
            catch { Clear-YmccReverseFileIntent $forwardId -ForwardDirectory; throw }
            $retiringDirectory=$false
            $entry.retired=$retired
        } elseif (!$seedMemReduct -and [IO.File]::Exists($target) -and !$entry.backup) {
            # Core files require a verified preimage. Optional files also defer
            # when a transient lock prevents backing up the original bytes.
            try {
                if ($ordinaryUndoRoot) {
                    if ($entry.ordinal -gt 4096) { throw 'UPDATE_ORDINARY_UNDO_RECORD_LIMIT' }
                    $entry.undoKey=('{0:D10}-{1}' -f $entry.ordinal,[guid]::NewGuid().ToString('N'))
                    $preimage=Join-Path $ordinaryUndoRoot ($entry.undoKey+'.bin')
                    $entry.readOnly=[bool]([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReadOnly)
                    Write-YmccOrdinaryPreimage $target $preimage
                } else {
                    $preimage=Resolve-YmccDeckyPath (Join-Path $rollbackFiles $Bucket) $relativePath
                    if ($RetryEntry) { $preimage += '.retry-'+[guid]::NewGuid().ToString('N') }
                    $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($preimage))
                    [IO.File]::Copy($target,$preimage,$false)
                    $entry.readOnly=[bool]([IO.File]::GetAttributes($preimage) -band [IO.FileAttributes]::ReadOnly)
                }
                Clear-YmccManagedReadOnly $preimage
                $entry.backupHash=Get-YmccOrdinaryFileHash $preimage
                $entry.backup=$preimage
                $entry.lost=$false
                $entry.backupIssue=$null
            } catch { $entry.lost=$true; $entry.backupIssue=$_ }
        }
        $target=Resolve-YmccDeckyPath $Root $relativePath
        # A crash can leave a successfully published seed, but a hash-only undo
        # row cannot tell it from a competing writer with identical bytes.
        if (!$seedMemReduct -and $ordinaryUndoRoot -and !$entry.retired -and !$entry.undoReady) {
            if ($entry.lost) {
                if (!(Test-YmccRecoverySharingViolation $entry.backupIssue)) { $script:ymccUnresolvedManagedLocks++ }
                $publishing=$true
                throw $entry.backupIssue
            }
            if ($entry.ordinal -gt 4096) { $script:ymccUnresolvedManagedLocks++; throw 'UPDATE_ORDINARY_UNDO_RECORD_LIMIT' }
            if (!$entry.undoKey) { $entry.undoKey=('{0:D10}-{1}' -f $entry.ordinal,[guid]::NewGuid().ToString('N')) }
            try { Write-YmccOrdinaryUndoRecord $ordinaryUndoRoot $target $entry; $entry.undoReady=$true }
            catch { $script:ymccUnresolvedManagedLocks++; throw }
        }
        $publishing=$true
        if ($seedMemReduct) {
            # Unlike File.Replace, Move cannot overwrite a late first writer.
            try { [IO.File]::Move($temporary,$target) }
            catch [IO.IOException] {
                if (!([IO.File]::Exists($target) -or [IO.Directory]::Exists($target))) { throw }
                $entry.unchanged=$true
                return
            }
        } elseif ([IO.File]::Exists($target)) {
            if ($entry.backup) {
                if ((Get-YmccOrdinaryFileHash $entry.backup) -cne $entry.backupHash) { throw 'UPDATE_PREIMAGE_CHANGED' }
                if ((Get-YmccOrdinaryFileHash $target) -cne $entry.backupHash) { throw 'UPDATE_RETRY_TARGET_CHANGED' }
            } elseif (!$entry.lost) { throw 'UPDATE_UNEXPECTED_TARGET_FILE' }
            elseif ($Core -or (Test-YmccRecoverySharingViolation $entry.backupIssue) -or (Test-YmccInstallDiskFull $entry.backupIssue)) { throw $entry.backupIssue }
            $restoreTargetReadOnly=$entry.backupHash -and ([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReadOnly)
            Clear-YmccManagedReadOnly $target
            $replacingTarget=$true
            [IO.File]::Replace($temporary,$target,[NullString]::Value)
            $replacingTarget=$false
            $restoreTargetReadOnly=$false
        } else {
            if ($entry.backup -or $entry.lost) { throw 'UPDATE_ORIGINAL_TARGET_DISAPPEARED' }
            [IO.File]::Move($temporary,$target)
        }
        $publishing=$false
        $entry.written=$true
        if ($forwardId) { try { Clear-YmccReverseFileIntent $forwardId -ForwardDirectory } catch { Add-YmccInstallIssue 'clear-directory-intent' $_ } }
        if ((Get-YmccDeckyHash $target) -cne $expected) { throw 'UPDATE_INSTALLED_FILE_HASH_MISMATCH' }
        if ($entry.backupIssue) { Add-YmccInstallIssue 'old-file-backup' $entry.backupIssue }
    } catch {
        $failure=$_
        if ($restoreTargetReadOnly) {
            try {
                $original=Resolve-YmccDeckyPath $Root $entry.relative
                if ([IO.File]::Exists($original) -and (Get-YmccOrdinaryFileHash $original) -ceq $entry.backupHash) {
                    [IO.File]::SetAttributes($original,([IO.File]::GetAttributes($original) -bor [IO.FileAttributes]::ReadOnly))
                }
            } catch { Add-YmccInstallIssue 'restore-file-attributes' $_ }
        }
        if ($entry -and $entry.retired -and !$entry.written) {
            # Move refuses an occupied destination, so a concurrent writer wins.
            try {
                $original=Resolve-YmccDeckyPath $Root $entry.relative
                $retired=Resolve-YmccDeckyPath ([IO.Path]::GetDirectoryName($original)) ([IO.Path]::GetFileName($entry.retired))
                [IO.Directory]::Move($retired,$original)
                $entry.retired=$null
                Clear-YmccReverseFileIntent $forwardId -ForwardDirectory
                if (Test-YmccRecoverySharingViolation $failure) { $script:ymccUnresolvedManagedLocks++ }
            } catch { Add-YmccInstallIssue 'restore-retired-directory' $_ }
        } elseif ($retiringDirectory -and (Test-YmccRecoverySharingViolation $failure -Replacing)) {
            # An open child can surface as access denied for Directory.Move.
            $entry.directoryRetry=$true
            $entry.pending=$failure
            return
        } elseif (($publishing -or ($entry -and $entry.written)) -and (Test-YmccRecoverySharingViolation $failure -Replacing:$replacingTarget)) {
            $entry.pending=$failure
            return
        }
        if (!$Core) { $script:ymccDeferredManagedRepair=$true }
        if ($entry -and $entry.backupIssue) { Add-YmccInstallIssue 'old-file-backup' $entry.backupIssue }
        Add-YmccInstallIssue $Bucket $failure -Core:$Core
    }
    finally { if ($temporary -and [IO.File]::Exists($temporary)) { try { [IO.File]::Delete($temporary) } catch { Add-YmccInstallIssue 'temp-cleanup' $_ } } }
}
function Retry-YmccManagedFiles {
    $pending=@($ordinaryFileLedger.Where({$_.pending}) | Sort-Object -Property core -Descending)
    if (!$pending.Count) { return }
    # One shared wait budget, not a separate sleep for each locked file.
    $clock=[Diagnostics.Stopwatch]::StartNew()
    for ($round=0; $round -lt 3 -and $pending.Count -and $clock.ElapsedMilliseconds -lt 1500; $round++) {
        if ($round) { Start-Sleep -Milliseconds 150 }
        foreach ($entry in $pending) {
            if ($clock.ElapsedMilliseconds -ge 1500) { break }
            Copy-YmccManagedFile $entry.source $entry.root $entry.relative $entry.bucket -Core:$entry.core -RetryEntry $entry
        }
        $pending=@($pending.Where({$_.pending}))
    }
    foreach ($entry in $pending) {
        $script:ymccUnresolvedManagedLocks++
        if ($entry.backupIssue) { Add-YmccInstallIssue 'old-file-backup' $entry.backupIssue }
        Add-YmccInstallIssue $entry.bucket $entry.pending -Core:$entry.core
        $entry.pending=$null
    }
}
function Copy-YmccManagedTree([string]$Source, [string]$Root, [string]$Bucket, [string[]]$Excluded, [switch]$Core) {
    foreach ($file in Get-ChildItem -LiteralPath $Source -Recurse -File -Force) {
        $relative=$file.FullName.Substring($Source.Length).TrimStart('\')
        if ($relative -in $Excluded -or @($Excluded | Where-Object { $relative.StartsWith($_+'\',[StringComparison]::OrdinalIgnoreCase) }).Count) { continue }
        # The executable is installed separately. Optional persisted settings
        # and feature sidecars in the program tree cannot veto its startup.
        $required=$Core -and ($relative -in @('index.html','version.json') -or $relative -match '^assets\\.*\.(?:js|css)$' -or $file.Extension -ieq '.dll')
        Copy-YmccManagedFile $file.FullName $Root $relative $Bucket -Core:$required
    }
}
# The native install journal is replaced when a repair starts. Keep the
# PawnIO rename intent beside it, on the same protected authority, so a
# process death between the two directory moves cannot strand the old tree.
function Read-YmccPawnioSwapIntent([string]$Path) {
    Assert-YmccRecoveryAcl (Split-Path -Parent $Path)
    try { $attributes=[IO.File]::GetAttributes($Path) }
    catch [IO.FileNotFoundException] { return }
    if ($attributes -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)) { throw 'UPDATE_TDP_INTENT_NOT_REGULAR' }
    Assert-YmccRecoveryAcl $Path
    $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try {
        if ($stream.Length -ne 32) { throw [IO.InvalidDataException]::new('UPDATE_TDP_INTENT_INVALID') }
        $bytes=[byte[]]::new(32);$offset=0
        while ($offset -lt 32) { $n=$stream.Read($bytes,$offset,32-$offset); if (!$n) { throw [IO.InvalidDataException]::new('UPDATE_TDP_INTENT_INVALID') };$offset+=$n }
        if ($stream.ReadByte() -ne -1) { throw [IO.InvalidDataException]::new('UPDATE_TDP_INTENT_INVALID') }
        $id=[Text.Encoding]::ASCII.GetString($bytes)
        if ($id -cnotmatch '\A[0-9a-f]{32}\z') { throw [IO.InvalidDataException]::new('UPDATE_TDP_INTENT_INVALID') }
        return $id
    } finally { $stream.Dispose() }
}
function Write-YmccPawnioSwapIntent([string]$Path,[string]$Id) {
    if ($Id -cnotmatch '\A[0-9a-f]{32}\z' -or (Read-YmccPawnioSwapIntent $Path)) { throw 'UPDATE_TDP_INTENT_ALREADY_EXISTS_OR_INVALID' }
    $temp=$Path+'.tmp-'+[guid]::NewGuid().ToString('N')
    try {
        Write-YmccRecoveryFile $temp ([Text.Encoding]::ASCII.GetBytes($Id))
        if ((Read-YmccPawnioSwapIntent $temp) -cne $Id) { throw 'UPDATE_TDP_INTENT_READBACK_FAILED' }
        [IO.File]::Move($temp,$Path)
        if ((Read-YmccPawnioSwapIntent $Path) -cne $Id) { throw 'UPDATE_TDP_INTENT_READBACK_FAILED' }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
function Clear-YmccPawnioSwapIntent([string]$Path,[string]$Id) {
    if ((Read-YmccPawnioSwapIntent $Path) -cne $Id) { throw 'UPDATE_TDP_INTENT_CHANGED' }
    [IO.File]::Delete($Path)
}
function Recover-YmccPawnioInterruptedSwap([string]$Path,[string]$Root) {
    try { $id=Read-YmccPawnioSwapIntent $Path }
    catch [IO.InvalidDataException] {
        # Only an already ACL-checked regular record can reach this branch.
        # Do not derive a rollback path from invalid bytes.
        [IO.File]::Move($Path,($Path+'.invalid-'+[guid]::NewGuid().ToString('N')))
        Add-YmccInstallIssue 'recover-tdp-intent' $_
        return
    }
    if (!$id) { return }
    $target=Resolve-YmccDeckyPath $Root 'pawnio'
    $backup=Resolve-YmccDeckyPath $Root ('pawnio.rollback-'+$id)
    $targetExists=[IO.Directory]::Exists($target) -or [IO.File]::Exists($target)
    $backupDirectory=[IO.Directory]::Exists($backup)
    $backupExists=$backupDirectory -or [IO.File]::Exists($backup)
    if ($targetExists -and $backupExists) {
        # Ambiguous (new runtime published, or a competing writer). Preserve
        # both. Archive this authorization, never use it to overwrite live.
        if ((Read-YmccPawnioSwapIntent $Path) -cne $id) { throw 'UPDATE_TDP_INTENT_CHANGED' }
        [IO.File]::Move($Path,($Path+'.preserved-'+$id))
        return
    }
    if (!$targetExists) {
        if (!$backupExists) {
            if ((Read-YmccPawnioSwapIntent $Path) -cne $id) { throw 'UPDATE_TDP_INTENT_CHANGED' }
            [IO.File]::Move($Path,($Path+'.missing-backup-'+[guid]::NewGuid().ToString('N')))
            try { throw 'UPDATE_TDP_BACKUP_MISSING' } catch { Add-YmccInstallIssue 'recover-tdp-intent' $_ }
            return
        }
        if ($backupDirectory) { Rename-DirectoryChecked $backup $target 'PawnIO interrupted restore' }
        else { [IO.File]::Move($backup,$target) }
    }
    Clear-YmccPawnioSwapIntent $Path $id
}
function Confirm-YmccManagedCore([string]$IssueBucket='verify-core') {
    # A successful per-file copy is not a launch authorization. Recheck the
    # recorded core set once all writes and late retry passes are complete.
    $pending=[Collections.Generic.List[object]]::new()
    foreach ($entry in $ordinaryFileLedger) {
        if ($entry.core) { $pending.Add([pscustomobject]@{entry=$entry;failure=$null}) }
    }
    $clock=$null
    for ($round=0; $round -lt 3 -and $pending.Count; $round++) {
        if ($round) {
            if ($clock.ElapsedMilliseconds -ge 650) { break }
            Start-Sleep -Milliseconds 100
        }
        $retry=[Collections.Generic.List[object]]::new()
        foreach ($item in $pending) {
            if ($round -and $clock.ElapsedMilliseconds -ge 650) { $retry.Add($item); continue }
            $entry=$item.entry
            try {
                if (!$entry.written -and !$entry.unchanged) { throw ('UPDATE_CORE_FILE_NOT_WRITTEN: '+$entry.relative) }
                $target=Resolve-YmccDeckyPath $entry.root $entry.relative
                if ((Get-YmccOrdinaryFileHash $target) -cne $entry.expected) { throw ('UPDATE_CORE_FILE_HASH_MISMATCH: '+$entry.relative) }
            } catch {
                if (Test-YmccRecoverySharingViolation $_) { $item.failure=$_; $retry.Add($item) }
                else { Add-YmccInstallIssue $IssueBucket $_ -Core }
            }
        }
        $pending=$retry
        if (!$round) { $clock=[Diagnostics.Stopwatch]::StartNew() }
    }
    foreach ($item in $pending) { Add-YmccInstallIssue $IssueBucket $item.failure -Core }
}
function Get-YmccLegacyInputArchive([string]$PowerControl) {
    $archive=Resolve-YmccDeckyPath $PowerControl 'redist/ymcc-input-payload.zip'
    try { $item=Get-Item -LiteralPath $archive -Force -ErrorAction Stop }
    catch [Management.Automation.ItemNotFoundException] { return }
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'UPDATE_LEGACY_INPUT_ARCHIVE_REPARSE_POINT' }
    if (!$item.PSIsContainer) { return $archive }
}
function Read-YmccReverseFileIntent([string]$Path) {
    $Path=Resolve-YmccDeckyPath (Split-Path -Parent $Path) (Split-Path -Leaf $Path)
    Assert-YmccRecoveryAcl (Split-Path -Parent $Path)
    try { $kind=[IO.File]::GetAttributes($Path) } catch [IO.FileNotFoundException] { return }
    if ($kind -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)) { throw 'UPDATE_REVERSE_INTENT_NOT_REGULAR' }
    Assert-YmccRecoveryAcl $Path
    try { $record=Read-YmccDeckyDocument $Path } catch {
        $reason=$_.Exception
        while($reason.InnerException){$reason=$reason.InnerException}
        if ($reason -is [ArgumentException] -or $reason.Message -cmatch '\ADECKY_DOCUMENT_[A-Z_]+\z') {
            throw [IO.InvalidDataException]::new('UPDATE_REVERSE_INTENT_INVALID',$_.Exception)
        }
        throw
    }
    if ($record.id -isnot [string] -or $record.id -cnotmatch '\A[0-9a-f]{32}\z' -or
        $record.hash -isnot [string] -or $record.hash -cnotmatch '\A[0-9a-f]{64}\z' -or
        $record.relative -isnot [string] -or !$record.relative -or $record.relative.Length -gt 4096 -or
        $record.relative -match '[\\:*?"<>|\x00-\x1f]|^/|/$|//|(^|/)\.{1,2}(/|$)|[. ](/|$)') {
        throw [IO.InvalidDataException]::new('UPDATE_REVERSE_INTENT_INVALID')
    }
    return $record
}
function Write-YmccReverseFileIntent([string]$Target,[string]$Id,[string]$Hash,[switch]$ForwardDirectory) {
    $base=(Resolve-YmccDeckyPath $installRoot)+'\'
    if (!$Target.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)) { throw 'UPDATE_REVERSE_TARGET_OUTSIDE_INSTALL' }
    $path=$recoveryJournal+$(if($ForwardDirectory){'.forward-directory'}else{'.reverse-file'})
    if (Read-YmccReverseFileIntent $path) { throw 'UPDATE_REVERSE_INTENT_EXISTS' }
    $relative=$Target.Substring($base.Length).Replace('\','/')
    $record=@{relative=$relative;id=$Id;hash=$Hash}|ConvertTo-Json -Compress
    $temp=$path+'.tmp-'+[guid]::NewGuid().ToString('N')
    try {
        Write-YmccRecoveryFile $temp ([Text.UTF8Encoding]::new($false).GetBytes($record))
        $check=Read-YmccReverseFileIntent $temp
        if ($check.relative -cne $relative -or $check.id -cne $Id -or $check.hash -cne $Hash) { throw 'UPDATE_REVERSE_INTENT_READBACK_FAILED' }
        [IO.File]::Move($temp,$path)
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
function Clear-YmccReverseFileIntent([string]$Id,[switch]$ForwardDirectory) {
    $path=$recoveryJournal+$(if($ForwardDirectory){'.forward-directory'}else{'.reverse-file'})
    if ((Read-YmccReverseFileIntent $path).id -cne $Id) { throw 'UPDATE_REVERSE_INTENT_CHANGED' }
    [IO.File]::Delete($path)
}
function Recover-YmccReverseFileIntent([switch]$ForwardDirectory) {
    $path=$recoveryJournal+$(if($ForwardDirectory){'.forward-directory'}else{'.reverse-file'})
    try { $record=Read-YmccReverseFileIntent $path } catch [IO.InvalidDataException] {
        # Only ACL-checked ordinary records with invalid contents reach here.
        # Keep their bytes for diagnostics, but never derive a target from them.
        [IO.File]::Move($path,($path+'.invalid-'+[guid]::NewGuid().ToString('N')))
        Add-YmccInstallIssue 'invalid-rename-intent' $_
        return
    }
    if (!$record) { return }
    $target=Resolve-YmccDeckyPath $installRoot $record.relative
    $prefix=if($ForwardDirectory){'.ymcc-retired-'}else{'.ymcc-reverse-'}
    $saved=Resolve-YmccDeckyPath ([IO.Path]::GetDirectoryName($target)) ($prefix+$record.id)
    if (![IO.File]::Exists($target) -and ![IO.Directory]::Exists($target)) {
        if ($ForwardDirectory) {
            if (![IO.Directory]::Exists($saved)) { throw 'UPDATE_FORWARD_SAVED_DIRECTORY_UNAVAILABLE' }
            [IO.Directory]::Move($saved,$target)
        } else {
            if (![IO.File]::Exists($saved) -or (Get-YmccOrdinaryFileHash $saved) -cne $record.hash) { throw 'UPDATE_REVERSE_SAVED_FILE_UNVERIFIED' }
            [IO.File]::Move($saved,$target)
        }
    }
    # Both old-directory completion and a competing writer can occupy the name.
    # Do not overwrite it or delete a saved file on this cross-process path.
    Clear-YmccReverseFileIntent $record.id -ForwardDirectory:$ForwardDirectory
}
function Restore-OrdinaryFiles {
    # Compare each preimage with the digest recorded before publication.
    $pending=[Collections.Generic.List[object]]::new()
    for ($i=$ordinaryFileLedger.Count-1; $i -ge 0; $i--) {
        $entry=$ordinaryFileLedger[$i]
        if (!$entry.written -and (!$entry.retired -or ![IO.Directory]::Exists($entry.retired))) { continue }
        $pending.Add([pscustomobject]@{entry=$entry;restoreHash=$null;fileRestored=$false;failure=$null})
    }
    $failures=0
    $clock=$null
    for ($round=0; $round -lt 3 -and $pending.Count; $round++) {
        if ($round) { Start-Sleep -Milliseconds 125 }
        $retry=[Collections.Generic.List[object]]::new()
        foreach ($item in $pending) {
            if ($round -and $clock.ElapsedMilliseconds -ge 1000) { $retry.Add($item); continue }
            $entry=$item.entry
            $directoryMove=$false
            $atomicRestore=$false
            try {
                $target=Resolve-YmccDeckyPath $entry.root $entry.relative
                if ($entry.retired) {
                    $parent=[IO.Path]::GetDirectoryName($target)
                    $retired=Resolve-YmccDeckyPath $parent ([IO.Path]::GetFileName($entry.retired))
                    if (![IO.Directory]::Exists($retired) -or $retired -ine $entry.retired) { throw 'UPDATE_ROLLBACK_PREIMAGE_UNAVAILABLE' }
                    $savedNew=$null
                    if ($entry.written) {
                        if (![IO.File]::Exists($target) -or (Get-YmccOrdinaryFileHash $target) -cne $entry.expected) { throw 'UPDATE_ROLLBACK_TARGET_CHANGED' }
                        # Retain the published bytes until the old directory has its name back.
                        $reverseId=[guid]::NewGuid().ToString('N')
                        $temporary=Join-Path $parent ('.ymcc-reverse-'+$reverseId)
                        Write-YmccReverseFileIntent $target $reverseId $entry.expected
                        $directoryMove=$true
                        try { [IO.File]::Move($target,$temporary) }
                        catch { Clear-YmccReverseFileIntent $reverseId; throw }
                        $savedNew=$temporary
                    }
                    try {
                        $directoryMove=$true
                        [IO.Directory]::Move($retired,$target)
                    } catch {
                        $restoreFailure=$_
                        if ($savedNew) {
                            try { [IO.File]::Move($savedNew,$target); Clear-YmccReverseFileIntent $reverseId }
                            catch {
                                $directoryMove=$false
                                throw ('UPDATE_ROLLBACK_PUBLISH_RETAINED: '+[IO.Path]::GetFileName($savedNew)+'; '+$_.Exception.Message)
                            }
                        }
                        throw $restoreFailure
                    }
                    $entry.retired=$null
                    $entry.written=$false
                    if ($savedNew) { try { Clear-YmccReverseFileIntent $reverseId; [IO.File]::Delete($savedNew) } catch { Add-YmccInstallIssue 'temp-cleanup' $_ } }
                    continue
                }
                if (!$item.fileRestored -and $entry.written) {
                    if (![IO.File]::Exists($target)) { throw 'UPDATE_ROLLBACK_TARGET_CHANGED' }
                    $actual=Get-YmccOrdinaryFileHash $target
                    # Replace may have completed before its final hash read hit a lock.
                    if ($actual -cne $entry.expected -and $actual -cne $item.restoreHash) { throw 'UPDATE_ROLLBACK_TARGET_CHANGED' }
                    if ($entry.lost) { throw 'UPDATE_ROLLBACK_PREIMAGE_UNAVAILABLE' }
                    if ($entry.backup) {
                        $backupHash=Get-YmccOrdinaryFileHash $entry.backup
                        if (!$entry.backupHash -or $entry.backupHash -cne $backupHash) { throw 'UPDATE_ROLLBACK_PREIMAGE_CHANGED' }
                        $item.restoreHash=$backupHash
                        if ($actual -cne $backupHash) {
                            $atomicRestore=$true
                            Set-YmccDeckyAtomic $entry.root $entry.relative $entry.backup $null $backupHash
                            $atomicRestore=$false
                        }
                        if ($entry.readOnly) { [IO.File]::SetAttributes($target,([IO.File]::GetAttributes($target) -bor [IO.FileAttributes]::ReadOnly)) }
                    } else { [IO.File]::Delete($target) }
                    $item.fileRestored=$true
                }
            } catch {
                if (Test-YmccRecoverySharingViolation $_ -Replacing:$directoryMove -AtomicRestore:$atomicRestore) { $item.failure=$_; $retry.Add($item) }
                else { $failures++; Add-YmccInstallIssue 'rollback-file' $_ }
            }
        }
        $pending=$retry
        if (!$round) { $clock=[Diagnostics.Stopwatch]::StartNew() }
        if ($clock.ElapsedMilliseconds -ge 1000) { break }
    }
    foreach ($item in $pending) { $failures++; Add-YmccInstallIssue 'rollback-file' $item.failure }
    if ($failures) { throw ('UPDATE_ROLLBACK_FILES_INCOMPLETE: '+$failures) }
}
function Write-YmccInstallTrace([string]$Outcome='running', $Failure=$null,
    [string]$Rollback='not-attempted', [string]$Relaunch='not-attempted') {
    try {
        if (!$script:ymccInstallStep) { return }
        if ($null -eq $script:ymccTraceAuthorizedAt) {
            $j=(Get-YmccRecoverySnapshotOnce $recoveryJournal).Document
            if ($j.operationId -cne $operationId -or $j.version -cne $version -or $j.sha256 -ine $sha256 -or
                !(Test-YmccRecoveryInteger $j.authorizedAt)) { return }
            $script:ymccTraceAuthorizedAt=$j.authorizedAt
        }
        $row=[ordered]@{schemaVersion=1; operationId=$operationId; version=$version; sha256=$sha256;
            authorizedAt=$script:ymccTraceAuthorizedAt;
            step=$script:ymccInstallStep; outcome=$Outcome; rollback=$Rollback; relaunch=$Relaunch;
            updatedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
        if ($parentExitMode -cin @('already-exited','graceful','forced-owned-parent')) { $row.parentExit=$parentExitMode }
        if ($script:ymccInstallIssues) { $row.issues=$script:ymccInstallIssues }
        if ($script:ymccDeckyIssueKinds) { $row.deckyIssueKinds=$script:ymccDeckyIssueKinds }
        if ($Outcome -eq 'failed') {
            $row.errorKind=switch ($script:ymccInstallStep) {
                'parent-exit' { 'parent-exit-unconfirmed' }
                'launch-new' { 'startup-launch' }
                'await-handshake' { if ($script:ymccStartupFailure) { $script:ymccStartupFailure } else { 'handshake-check' } }
                'commit' { if ($script:ymccStartupFailure) { $script:ymccStartupFailure } elseif ($script:ymccInstallIssues['verify-core-after-start']) { 'core-changed-during-startup' } else { 'step-failed' } }
                default { 'step-failed' }
            }
            if ($script:ymccStartupFailure -ceq 'startup-exited' -and $null -ne $script:ymccStartupExitCode) {
                $row.exitCode=$script:ymccStartupExitCode
            }
            if ($Failure -and $Failure.Exception) {
                $exception=$Failure.Exception
                for ($depth=0; $depth -lt 8 -and $exception.InnerException; $depth++) { $exception=$exception.InnerException }
                $row.hresult=[int]$exception.HResult
                if ($exception -is [ComponentModel.Win32Exception]) { $row.win32Code=[int]$exception.NativeErrorCode }
            }
            $row.immutableRepairPending=[bool]$immutableRepairPending
        }
        $bytes=[Text.UTF8Encoding]::new($false,$true).GetBytes(($row | ConvertTo-Json -Compress))
        if ($bytes.Length -gt 4096) { return }
        # Optional, fixed native diagnostics never change journal eligibility.
        # Preserve the original bounded record even if extra data cannot fit.
        try {
            if ($script:ymccTraceSourceV1 -or $script:ymccResidentStopKind) {
                if ($script:ymccTraceSourceV1) { $row.upgradeV1=$script:ymccTraceSourceV1 }
                if ($script:ymccResidentStopKind) { $row.residentStopKindV1=$script:ymccResidentStopKind }
                $extra=[Text.UTF8Encoding]::new($false,$true).GetBytes(($row | ConvertTo-Json -Compress))
                if ($extra.Length -le 4096) { $bytes=$extra }
            }
        } catch { }
        $parent=Split-Path -Parent $recoveryJournal
        Assert-YmccRecoveryAcl $parent
        $path=Resolve-YmccDeckyPath $parent ((Split-Path -Leaf $recoveryJournal)+'.install-trace.json')
        $temporary=$path+'.tmp-'+[guid]::NewGuid().ToString('N')
        try {
            Write-YmccRecoveryFile $temporary $bytes
            if ([IO.File]::Exists($path)) {
                Assert-YmccRecoveryAcl $path
                [IO.File]::Replace($temporary,$path,[NullString]::Value)
            } else { [IO.File]::Move($temporary,$path) }
        } finally {
            if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
        }
    } catch { } # No retries, warnings, or failures enter the installation flow.
}
function Set-YmccInstallCheckpoint([string]$Step) {
    $script:ymccInstallStep=$Step
    Write-YmccInstallTrace
}
function Set-YmccInstallJournal([string]$Phase,[switch]$RepairPending,[switch]$FinalizeCleanup,[switch]$BaselineRestored,[string]$OrdinaryUndoId,[switch]$RestorePriorRepair) {
    $before=Get-YmccRecoverySnapshot $recoveryJournal;$j=Get-YmccInstallJournal
    $current=Get-YmccRecoverySnapshot $recoveryJournal
    if($before.Text -cne $current.Text){throw 'UPDATE_RECOVERY_SOURCE_CHANGED'}
    $allowed=@{authorized=@('preparing','repair-required');preparing=@('preparing','applying','repair-required');applying=@('applying','committed','repair-required');'repair-required'=@('repair-required','preparing')}
    $self=[Diagnostics.Process]::GetCurrentProcess()
    try{
        $creation=$self.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()
        if($FinalizeCleanup){
            if($Phase -cne 'committed' -or $j.phase -cne 'committed' -or !$j.repairPending -or $RepairPending -or
                $j.helperPid -ne $self.Id -or $j.helperCreation -cne $creation){throw 'UPDATE_RECOVERY_CLEANUP_TRANSITION_INVALID'}
            $j.PSObject.Properties.Remove('repairPending')
        }elseif(!$allowed.ContainsKey($j.phase) -or $Phase -cnotin $allowed[$j.phase]){throw 'UPDATE_RECOVERY_PHASE_TRANSITION_INVALID'}
        if($BaselineRestored){
            if($Phase -cne 'repair-required' -or $j.rollbackBaselineUnverified){throw 'UPDATE_RECOVERY_BASELINE_TRANSITION_INVALID'}
            $j|Add-Member -NotePropertyName rollbackBaselineUnverified -NotePropertyValue $false -Force
        }elseif($Phase -ceq 'committed' -or ($Phase -cne 'repair-required' -and !$j.rollbackBaselineUnverified)){
            $j.PSObject.Properties.Remove('rollbackBaselineUnverified')
        }
        # Keep the prior receipt inert while applying. Expose it only after the
        # same helper attests a clean rollback and relinquishes its lease.
        $restorePrior=$RestorePriorRepair -and $BaselineRestored -and $j.phase -cin @('preparing','applying') -and
            $j.helperPid -eq $self.Id -and $j.helperCreation -ceq $creation
        if($Phase -ceq 'committed' -or ($Phase -ceq 'repair-required' -and !$restorePrior)){
            $j.PSObject.Properties.Remove('priorCommittedRepair')
        }
        $j.phase=$Phase
        if($RepairPending){$j|Add-Member -NotePropertyName repairPending -NotePropertyValue $true -Force}
        $j|Add-Member -NotePropertyName helperPid -NotePropertyValue $self.Id -Force
        $j|Add-Member -NotePropertyName helperCreation -NotePropertyValue $creation -Force
        $j|Add-Member -NotePropertyName helperImage -NotePropertyValue $self.MainModule.FileName -Force
        $j|Add-Member -NotePropertyName updatedAt -NotePropertyValue ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -Force
    }finally{$self.Dispose()}
    if ($OrdinaryUndoId) {
        if ($Phase -cne 'applying') { throw 'UPDATE_ORDINARY_UNDO_TRANSITION_INVALID' }
        $j|Add-Member -NotePropertyName ordinaryUndoId -NotePropertyValue $OrdinaryUndoId -Force
    } elseif ($Phase -ceq 'committed' -or $BaselineRestored) {
        $j.PSObject.Properties.Remove('ordinaryUndoId')
    }
    Assert-YmccRecoveryDocument $j;$text=$j|ConvertTo-Json -Depth 32 -Compress
    Initialize-YmccModuleJournalJson;[Ymcc.ModuleJournalJson]::AssertObject($text)
    $bytes=[Text.UTF8Encoding]::new($false,$true).GetBytes($text);if($bytes.Length -gt 65536){throw 'UPDATE_RECOVERY_JOURNAL_SIZE_INVALID'}
    $temporary=$recoveryJournal+'.tmp-'+[guid]::NewGuid().ToString('N')
    if(!(Test-YmccRecoveryBytes $before.Bytes (Get-YmccRecoverySnapshot $recoveryJournal).Bytes)){throw 'UPDATE_RECOVERY_SOURCE_CHANGED'}
    try{
        Write-YmccRecoveryFile $temporary $bytes
        if(!(Test-YmccRecoveryBytes $bytes (Get-YmccRecoverySnapshot $temporary).Bytes)){throw 'UPDATE_RECOVERY_TEMP_UNCONFIRMED'}
        for($attempt=0;$attempt -lt 6;$attempt++){
            try{
                if(!(Test-YmccRecoveryBytes $before.Bytes (Get-YmccRecoverySnapshot $recoveryJournal).Bytes)){throw 'UPDATE_RECOVERY_SOURCE_CHANGED'}
                # Replace publishes on the same volume without deleting the old
                # authority first. Never fall back to remove-then-move.
                [IO.File]::Replace($temporary,$recoveryJournal,[NullString]::Value)
                break
            }catch{
                if(!(Test-YmccRecoverySharingViolation $_ -Replacing) -or $attempt -eq 5){throw}
                Start-Sleep -Milliseconds 50
            }
        }
        if(!(Test-YmccRecoveryBytes $bytes (Get-YmccRecoverySnapshot $recoveryJournal).Bytes)){throw 'UPDATE_RECOVERY_READBACK_FAILED'}
    }finally{
        if([IO.File]::Exists($temporary)){try{[IO.File]::Delete($temporary)}catch{Write-Warning 'UPDATE_RECOVERY_TEMP_CLEANUP_PENDING'}}
    }
}
