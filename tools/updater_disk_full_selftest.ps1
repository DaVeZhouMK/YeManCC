#requires -Version 5.1
param([Parameter(Mandatory)][string]$OutputRoot)
$ErrorActionPreference='Stop'
$WarningPreference='SilentlyContinue'
$root=Split-Path -Parent $PSScriptRoot
$native=Join-Path $root 'native'
$helper=Join-Path $native 'update_install_recovery.ps1'
. (Join-Path $native 'module_package_maintenance.ps1')
. (Join-Path $native 'decky_package_maintenance.ps1')
. $helper
$dir=Join-Path ([IO.Path]::GetFullPath($OutputRoot)) ('disk-full-'+[guid]::NewGuid().ToString('N'))
$null=[IO.Directory]::CreateDirectory($dir)
$report=[Collections.Generic.List[string]]::new()
function Assert-Case($Pass,[string]$Name){if(!$Pass){throw $Name};$report.Add($Name)}
function Reset-Case {
    $script:ymccInstallIssues=[ordered]@{}
    $script:ymccCoreWriteFailures=0
    $script:ymccUnresolvedManagedLocks=0
    $script:ymccDeferredModuleRepair=$false
    $script:ymccDeferredManagedRepair=$false
    $script:ymccDeckyIssueKinds=$null
    $script:ordinaryFileLedger=[Collections.Generic.List[object]]::new()
}
$tdpRepairPending=$false;$immutableRepairPending=$false;$hcCleanupRepairPending=$false
$main=Get-Content -LiteralPath (Join-Path $native 'main.cpp') -Raw
$commit=[regex]::Match($main,'(?m)f << "  (\$otherRepairPending = [^"\r\n]+)\\n";')
if(!$commit.Success){throw 'Missing repair commit predicate'}
$shouldRepair=[scriptblock]::Create($commit.Groups[1].Value+'; $otherRepairPending')
$full=[IO.IOException]::new('non-English or arbitrary message',-2147024784)
$failure=[pscustomobject]@{Exception=[InvalidOperationException]::new('wrapper',$full)}
Assert-Case (Test-YmccInstallDiskFull $failure) 'Wrapped HRESULT_DISK_FULL detected'
Assert-Case (Test-YmccInstallDiskFull ([pscustomobject]@{Exception=[ComponentModel.Win32Exception]::new(39)})) 'Win32 handle disk full detected'
Assert-Case (!(Test-YmccInstallDiskFull ([pscustomobject]@{Exception=[IO.IOException]::new('disk full',-2147024864)}))) 'Sharing violation not treated as disk full'
Assert-Case (!(Test-YmccInstallDiskFull ([pscustomobject]@{Exception=[IO.IOException]::new('disk full',-2146233040)}))) 'Message alone does not classify a failure'
foreach($step in 'apply-input','apply-decky'){
    Reset-Case
    Add-YmccInstallIssue $step $failure
    Assert-Case ((& $shouldRepair) -and !$script:ymccCoreWriteFailures) "$step persists repair rather than failing core"
}
Reset-Case
Add-YmccInstallIssue 'apply-decky' ([pscustomobject]@{Exception=[UnauthorizedAccessException]::new('disk full')})
Assert-Case (!(& $shouldRepair)) 'Access denied does not become capacity repair'

$source=Join-Path $dir 'source.bin'
$targetRoot=Join-Path $dir 'target'
$rollbackFiles=Join-Path $dir 'rollback'
$ordinaryUndoRoot=$null
$ordinaryUndoReplay=$null
$null=[IO.Directory]::CreateDirectory($targetRoot)
$target=Join-Path $targetRoot 'runtime.bin'
[IO.File]::WriteAllText($source,'verified new file')
[IO.File]::WriteAllText($target,'old file')
$productionHash=(Get-Command Get-YmccDeckyHash).ScriptBlock
function Get-YmccDeckyHash([string]$Path) {
    if ($script:injectAccessDenied -and [IO.Path]::GetFileName($Path).StartsWith('.ymcc-incoming-')) {
        throw [UnauthorizedAccessException]::new('fixture optional target denied')
    }
    if ($script:injectFull -and [IO.Path]::GetFileName($Path).StartsWith('.ymcc-incoming-')) { throw $full }
    & $productionHash $Path
}
Reset-Case
$script:injectFull=$true
Copy-YmccManagedFile $source $targetRoot 'runtime.bin' 'PowerControl'
Assert-Case ((& $shouldRepair) -and !$script:ymccCoreWriteFailures) 'Optional copy with full disk persists same-version repair'
Assert-Case (([IO.File]::ReadAllText($target) -ceq 'old file') -and !@(Get-ChildItem -LiteralPath $targetRoot -Filter '.ymcc-incoming-*' -Force).Count) 'Old bytes preserved and partial copy removed'
Reset-Case
Copy-YmccManagedFile $source $targetRoot 'runtime.bin' 'YeManCC' -Core
Assert-Case ($script:ymccCoreWriteFailures -eq 1 -and !(& $shouldRepair) -and [IO.File]::ReadAllText($target) -ceq 'old file') 'Core failure remains a commit blocker'
Reset-Case
$script:injectFull=$false
$script:injectAccessDenied=$true
Copy-YmccManagedFile $source $targetRoot 'runtime.bin' 'PowerControl'
Assert-Case ((& $shouldRepair) -and !$script:ymccCoreWriteFailures -and [IO.File]::ReadAllText($target) -ceq 'old file') 'Optional access denied preserves old bytes and persists same-version repair'
Reset-Case
$script:injectAccessDenied=$false
Copy-YmccManagedFile $source $targetRoot 'runtime.bin' 'PowerControl'
Assert-Case (!(& $shouldRepair) -and [IO.File]::ReadAllText($target) -ceq 'verified new file') 'Retry clears repair after replacing old bytes'
[ordered]@{status='PASS';engine=$PSVersionTable.PSVersion.ToString();sourceSha256=(Get-FileHash -LiteralPath $helper).Hash;cases=$report.ToArray()} |
    ConvertTo-Json -Depth 3 | Tee-Object -FilePath (Join-Path $dir 'result.json')
