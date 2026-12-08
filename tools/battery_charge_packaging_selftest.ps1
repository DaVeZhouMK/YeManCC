[CmdletBinding()]
param([string]$WorkspaceRoot=$env:YEMAN_WORKSPACE_ROOT, [switch]$StaticOnly)
$ErrorActionPreference='Stop'
$ProjectRoot=Split-Path -Parent $PSScriptRoot
$ProjectRoot=(Resolve-Path -LiteralPath $ProjectRoot).ProviderPath
$sourceParent=Split-Path -Parent $ProjectRoot
$mainline=Split-Path -Parent $sourceParent
$ownedWorkspace=if((Split-Path -Leaf $sourceParent) -ieq 'YeManCC-source' -and (Split-Path -Leaf $mainline) -ieq 'Mainline') {Split-Path -Parent $mainline} else {$ProjectRoot}
if(-not $WorkspaceRoot){$WorkspaceRoot=$ownedWorkspace}
if(-not [IO.Path]::IsPathFullyQualified($WorkspaceRoot)){throw 'Workspace must be an absolute existing directory'}
$WorkspaceRoot=[IO.Path]::GetFullPath($WorkspaceRoot).TrimEnd('\','/')
$prefix=$ownedWorkspace.TrimEnd('\','/')+[IO.Path]::DirectorySeparatorChar
if($WorkspaceRoot -ine $ownedWorkspace -and -not $WorkspaceRoot.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Workspace escapes the owning checkout'}
$probe=$WorkspaceRoot
while($probe){
  $directory=Get-Item -LiteralPath $probe -Force
  if(-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Workspace must contain only plain directory ancestors'}
  $parent=Split-Path -Parent $probe
  if($parent -eq $probe){break}
  $probe=$parent
}
function Clear-BatteryPackagingFixture([string]$Directory) {
  if((Split-Path -Parent $Directory) -ine $WorkspaceRoot -or (Split-Path -Leaf $Directory) -cnotmatch '^ymcc-battery-package-[a-f0-9]{32}$' -or
     (Resolve-Path -LiteralPath $Directory).ProviderPath -ine $Directory){throw 'Refusing unexpected fixture cleanup root'}
  if((Get-Item -LiteralPath $Directory -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Refusing replaced fixture directory'}
  $stack=[Collections.Generic.Stack[string]]::new()
  $stack.Push($Directory)
  $dirs=[Collections.Generic.List[string]]::new();$files=[Collections.Generic.List[string]]::new()
  $bytes=0L
  while($stack.Count){
    $current=$stack.Pop();$dirs.Add($current)
    foreach($entry in Get-ChildItem -LiteralPath $current -Force){
      if(-not $entry.FullName.StartsWith($Directory+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or
         ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Refusing unexpected fixture entry'}
      if($entry.PSIsContainer){$stack.Push($entry.FullName)}else{$files.Add($entry.FullName);$bytes+=$entry.Length}
    }
  }
  if($files.Count){Remove-Item -LiteralPath ($files.ToArray())}
  for($i=$dirs.Count-1;$i -ge 0;$i--){
    if(Get-ChildItem -LiteralPath $dirs[$i] -Force){throw 'Fixture changed during cleanup'}
    Remove-Item -LiteralPath $dirs[$i]
  }
  if(Test-Path -LiteralPath $Directory){throw 'Fixture scratch still exists'}
  Write-Output "BATTERY_PACKAGE_FIXTURE_CLEANUP_OK: $($files.Count) files, $bytes bytes"
}
# Parse definitions only. Never execute the package/deploy script bodies.
foreach($item in @(
  @{Path='build-battery-host.ps1';Name='Remove-BatteryHostLegacyAppHost'},
  @{Path='package-release.ps1';Name='Test-IsExcludedPowerControlPath'},
  @{Path='package-release.ps1';Name='Get-RelativePath'},
  @{Path='package-release.ps1';Name='Get-FullPath'},
  @{Path='deploy-installed.ps1';Name='Test-InstalledPowerControlExcluded'})) {
  $parseErrors=$null;$tokens=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $item.Path),[ref]$tokens,[ref]$parseErrors)
  if($parseErrors.Count){throw ($parseErrors | Out-String)}
  $definition=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $item.Name},$true)
  if(-not $definition){throw "Missing packaging function $($item.Name)"}
  Invoke-Expression $definition.Extent.Text
}
$allowed=(Get-Content -LiteralPath (Join-Path $ProjectRoot 'native/BatteryHost/payload-files.json') -Raw | ConvertFrom-Json)
foreach($name in $allowed){
  $relative='battery-host\'+$name
  if((Test-IsExcludedPowerControlPath $relative $false) -or (Test-InstalledPowerControlExcluded $relative $false)){throw "Required payload excluded: $relative"}
}
foreach($name in @('YeManBatteryHost.exe','battery-charge.settings.json','battery-charge.recovery.json','random.dll','YeManBatteryHost.pdb','subdir\YeManBatteryHost.exe')){
  $relative='battery-host\'+$name
  if(-not (Test-IsExcludedPowerControlPath $relative $false) -or -not (Test-InstalledPowerControlExcluded $relative $false)){throw "Unexpected battery payload admitted: $relative"}
}
# Exercise the production cleanup function using only tiny isolated evidence files.
$cleanupRoot=Join-Path $WorkspaceRoot ('ymcc-battery-package-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $cleanupRoot | Out-Null
try {
  foreach($relative in @('Build\App\BatteryHost','PowerControl\battery-host')) {
    $fixture=Join-Path $cleanupRoot $relative
    New-Item -ItemType Directory -Path (Join-Path $fixture 'subdir') -Force | Out-Null
    foreach($name in @('YeManBatteryHost.exe','battery-charge.settings.json','battery-charge.recovery.json','YeManBatteryHost.dll','subdir\YeManBatteryHost.exe')) {
      [IO.File]::WriteAllText((Join-Path $fixture $name),'preserve-except-exact-legacy-apphost')
    }
    $rejected=$false
    try { Remove-BatteryHostLegacyAppHost $fixture -RejectOnly } catch { $rejected=$true }
    if(-not $rejected) { throw 'Legacy apphost residue was admitted' }
    Remove-BatteryHostLegacyAppHost $fixture
    Remove-BatteryHostLegacyAppHost $fixture
    Remove-BatteryHostLegacyAppHost $fixture -RejectOnly
    foreach($name in @('battery-charge.settings.json','battery-charge.recovery.json','YeManBatteryHost.dll','subdir\YeManBatteryHost.exe')) {
      if([IO.File]::ReadAllText((Join-Path $fixture $name)) -cne 'preserve-except-exact-legacy-apphost') { throw "Cleanup changed unrelated payload/state: $name" }
    }
    New-Item -ItemType Directory -Path (Join-Path $fixture 'YeManBatteryHost.exe') | Out-Null
    $rejected=$false
    try { Remove-BatteryHostLegacyAppHost $fixture } catch { $rejected=$true }
    if(-not $rejected -or -not (Test-Path -LiteralPath (Join-Path $fixture 'YeManBatteryHost.exe') -PathType Container)) { throw 'Legacy apphost directory was removed or admitted' }
  }
  Write-Output 'BATTERY_LEGACY_APPHOST_CLEANUP_OK: exact files removed; state/nested files preserved; residue/directories rejected.'
  # Exercise the real final staging scan too: its generic document filter must agree with copy policy.
  $packageSource=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package-release.ps1') -Raw -Encoding UTF8
  $scanStart=$packageSource.IndexOf('$forbidden = @()')
  $scanEnd=$packageSource.IndexOf('if ($forbidden.Count -gt 0)', $scanStart)
  if($scanStart -lt 0 -or $scanEnd -lt 0){throw 'Missing final staging scanner'}
  $scan=[scriptblock]::Create($packageSource.Substring($scanStart,$scanEnd-$scanStart)+'; $forbidden')
  $StagingRoot=Join-Path $cleanupRoot 'staging'
  $batteryFixture=Join-Path $StagingRoot 'PowerControl\battery-host'
  New-Item -ItemType Directory -Force -Path $batteryFixture | Out-Null
  foreach($name in $allowed){[IO.File]::WriteAllText((Join-Path $batteryFixture $name),'')}
  $found=@(& $scan)
  if($found.Count){throw "Battery payload rejected by final scanner: $($found -join ', ')"}
  foreach($name in @('foreign.md','debug.pdb')){[IO.File]::WriteAllText((Join-Path $batteryFixture $name),'')}
  $found=@(& $scan)
  if($found.Count -ne 2){throw 'Final scanner did not reject unrelated docs/debug symbols'}
  Write-Output 'BATTERY_FINAL_STAGING_SCAN_OK: exact payload admitted; foreign documents and debug symbols rejected.'
  . (Join-Path $PSScriptRoot 'release-export-identity.ps1')
  $hostRoot=Join-Path $ProjectRoot 'PowerControl/battery-host'
  $manifest=Get-Content -LiteralPath (Join-Path $hostRoot 'battery-host.payload.json') -Raw | ConvertFrom-Json
  $sourceContract=Get-Content -LiteralPath (Join-Path $ProjectRoot 'native/BatteryHost/runtime-contract.json') -Raw | ConvertFrom-Json
  $nativeContract=Get-Content -LiteralPath (Join-Path $ProjectRoot 'native/battery_host_contract.h') -Raw
  if($manifest.schema -ne 1 -or $manifest.component -cne 'YeManBatteryHost' -or $manifest.execution -cne 'in-process' -or
     ($manifest.contract | ConvertTo-Json -Compress) -cne ($sourceContract | ConvertTo-Json -Compress) -or
     $sourceContract.sourceId -cnotmatch '^[a-f0-9]{64}$' -or
     $nativeContract -cnotmatch ('\bkHostSourceId="'+$sourceContract.sourceId+'"')){throw 'Battery payload contract does not match source JSON and native header'}
  $members=@($allowed | Where-Object {$_ -cne 'battery-host.payload.json'})
  if($members.Count -ne $manifest.files.Count -or (Compare-Object $members @($manifest.files.path) -CaseSensitive)){
    throw 'Battery manifest inventory differs from the exact payload allowlist'
  }
  foreach($file in $manifest.files){
    $path=Join-Path $hostRoot $file.path
    $actual=Get-ExportFileHash $path
    if($actual -cne $file.sha256 -or (Get-Item -LiteralPath $path).Length -ne $file.bytes){throw "Battery manifest hash or size mismatch: $($file.path)"}
  }
  Write-Output "BATTERY_PACKAGE_SOURCE_OK: $($members.Count) manifest members match; JSON and C++ identity agree."
  if($StaticOnly) {
    Write-Output "BATTERY_PACKAGE_STATIC_OK: $($allowed.Count) allowlisted files admitted; build identity NOT_RUN."
  } else {
    $built=Join-Path $WorkspaceRoot 'Build/App/BatteryHost'
    if(-not (Test-Path -LiteralPath $built -PathType Container)){throw "BATTERY_PACKAGE_BUILD_MISSING: $built"}
    $payload=@(Get-BatteryHostBuildPayload $WorkspaceRoot $ProjectRoot)
    if($payload.Count -ne $allowed.Count){throw 'Battery export coverage differs from allowlist'}
    Write-Output "BATTERY_PACKAGE_CONTRACT_OK: $($payload.Count) immutable files, source/build hashes match; runtime state rejected. No deployment."
  }
} finally {
  Clear-BatteryPackagingFixture $cleanupRoot
}
