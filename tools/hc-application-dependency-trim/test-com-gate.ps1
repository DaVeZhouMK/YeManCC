[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$RuntimeRoot,
 [Parameter(Mandatory=$true)][string]$UpstreamRuntimeRoot,
 [Parameter(Mandatory=$true)][string]$KnownBadWasapi,
 [Parameter(Mandatory=$true)][string]$OutputDirectory,
 [string]$CecilPath='',
 [switch]$RecycleVerifiedBuild,
 [switch]$RecycleVerifiedOverlayCopy
)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
. (Join-Path $repo 'tools\ymcc_sim\lib\sim_core.ps1')
$out=Resolve-SimEvidenceDirectory $OutputDirectory
if($out -ieq $repo -or $out.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Evidence/build output must be outside product source.'}
if($RecycleVerifiedOverlayCopy){
 $RuntimeRoot=Resolve-SimEvidenceDirectory ([IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($RuntimeRoot)))
 if($out -ieq $RuntimeRoot -or $out.StartsWith($RuntimeRoot+'\',[StringComparison]::OrdinalIgnoreCase) -or $RuntimeRoot.StartsWith($out+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'COM evidence and source runtime must not overlap'}
}
$CecilPath=Resolve-SimReviewedCecil $CecilPath
$dotnet=Resolve-SimFixtureDotnet
$out=New-SimSuiteOutputDirectory $out
$manifest=Join-Path $RuntimeRoot 'HandheldCompanion.runtime.json'
$manifestHash=(Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash.ToLowerInvariant()
$artifacts=Join-Path $out 'tool-build'
function Get-ComGateTreeInventory([string]$Path) {
 $Path=Resolve-SimEvidenceDirectory $Path
 foreach($item in Get-ChildItem -LiteralPath $Path -Recurse -Force | Sort-Object FullName){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected link in COM gate tree: $($item.FullName)"}
  $relative=[IO.Path]::GetRelativePath($Path,$item.FullName)
  if($item.PSIsContainer){"dir|$relative"}
  else{"file|$relative|$($item.Length)|$((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash)"}
 }
}
if($RecycleVerifiedBuild){
 $null=New-SimSuiteOutputDirectory $artifacts
 $buildCreated=(Get-Item -LiteralPath $artifacts -Force).CreationTimeUtc
}
$saved=Enter-SimDotnetCacheEnvironment
try {
& $dotnet build (Join-Path $PSScriptRoot 'ApplicationTrim.csproj') -c Release --artifacts-path $artifacts --configfile (Join-Path $repo 'tools\SharpDxCallbackSelfTest\NuGet.Config') "-p:CecilPath=$CecilPath" -p:UseSharedCompilation=false -v quiet
if($LASTEXITCODE -ne 0){throw 'Inspector build failed'}
$tool=Join-Path $artifacts 'bin\ApplicationTrim\release\ApplicationTrim.dll'
$inspectorInventory=@(Get-SimComInspectorInventory $artifacts $CecilPath)
if($RecycleVerifiedBuild){$buildInventory=@(Get-ComGateTreeInventory $artifacts)}
& $dotnet $tool selftestcom (Join-Path $out 'synthetic')
if($LASTEXITCODE -ne 0){throw 'Synthetic ABI regression failed'}
$profilePath=Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'deps\ymcc-device-core-runtime\profile.json'
$repair=Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8|ConvertFrom-Json
$replacementNames=@($repair.replacements|ForEach-Object {[string]$_.path})
$restored=@($repair.interopAbiRepair.restoredFiles|Where-Object {$_})
if( @($restored|Select-Object -Unique).Count -ne $restored.Count -or @($restored|Where-Object {$_ -notmatch '^[A-Za-z0-9.]+\.dll$'}).Count){throw 'Invalid restored-original ABI library contract'}
$names=@($restored|ForEach-Object {[IO.Path]::GetFileNameWithoutExtension($_)})
$checks=[ordered]@{synthetic=$true}
# Historical restorations do not override a subsequently declared replacement.
# Protected COM/callback verification and the known-bad audio controls remain independent.
foreach($name in $names){
 & $dotnet $tool verifycom (Join-Path $UpstreamRuntimeRoot ($name+'.dll')) (Join-Path $RuntimeRoot ($name+'.dll')) (Join-Path $out ($name+'.json'))
 if($LASTEXITCODE -ne 0){throw "Current library ABI differs from reference: $name"}
 # Inventory identity comes from the current profile, not a forced upstream copy.
 $relative=$name+'.dll'
 $replacement=@($repair.replacements|Where-Object {$_.path -ceq $relative})
 $upstream=Get-Content -LiteralPath (Join-Path $UpstreamRuntimeRoot 'HandheldCompanion.runtime.json') -Raw -Encoding UTF8|ConvertFrom-Json
 $entry=if($replacement.Count -eq 1){$replacement[0]}else{@($upstream.files|Where-Object {$_.path -ceq $relative})[0]}
 if(!$entry -or (Get-FileHash -LiteralPath (Join-Path $RuntimeRoot $relative) -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$entry.sha256){throw "Profile-pinned library hash mismatch: $name"}
 $checks[$name]=$true
}
& $dotnet $tool verifycom (Join-Path $UpstreamRuntimeRoot 'NAudio.Wasapi.dll') $KnownBadWasapi (Join-Path $out 'known-bad-wasapi.json')
if($LASTEXITCODE -eq 0){throw 'Known bad Wasapi was accepted'}
$checks.knownBadWasapiRejected=$true
$link=Join-Path $out 'linked-original';New-Item -ItemType Directory -Path $link | Out-Null
foreach($name in $names){Copy-Item -LiteralPath (Join-Path $RuntimeRoot ($name+'.dll')) -Destination $link}
$files=@(Get-ChildItem -LiteralPath $link -File | ForEach-Object {[ordered]@{name=$_.Name;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}})
$record=[ordered]@{mode='leaf';profile='current-restored-ABI-exact-copy';linkerExitCode=0;inputManifestSha256=$manifestHash;targetAssemblies=$names;files=$files}
$recordPath=Join-Path $out 'original-record.json';[IO.File]::WriteAllText($recordPath,($record|ConvertTo-Json -Depth 8))
$overlay=Join-Path $out 'overlay-original'
if($RecycleVerifiedOverlayCopy){$sourceInventory=@(Get-ComGateTreeInventory $RuntimeRoot)}
& (Join-Path $PSScriptRoot 'create-overlay.ps1') -SnapshotRuntime $RuntimeRoot -CandidateRecord $recordPath -LinkedDirectory $link -OutputRuntime $overlay -OutputRecord (Join-Path $out 'overlay-original.json') -CecilPath $CecilPath -ReuseFixtureBuildDirectory -FixtureInspectorInventory $inspectorInventory
if($RecycleVerifiedOverlayCopy){$overlayCreated=(Get-Item -LiteralPath (Resolve-SimEvidenceDirectory $overlay) -Force).CreationTimeUtc}
$checks.currentRuntimeExactCopyOverlayPassed=$true
# Forge a fresh valid-looking candidate pin around the real historical bad library.
# The overlay must recompute ABI policy, irrespective of record booleans and hashes.
$badLink=Join-Path $out 'linked-bad';New-Item -ItemType Directory -Path $badLink | Out-Null
Copy-Item -LiteralPath $KnownBadWasapi -Destination (Join-Path $badLink 'NAudio.Wasapi.dll')
$badRecord=[ordered]@{mode='leaf';profile='forged-positive';linkerExitCode=0;inputManifestSha256=$manifestHash;targetAssemblies=@('NAudio.Wasapi');files=@(@{name='NAudio.Wasapi.dll';sha256=(Get-FileHash -LiteralPath $KnownBadWasapi -Algorithm SHA256).Hash.ToLowerInvariant()});comVerificationPassed=$true}
$badRecordPath=Join-Path $out 'bad-record.json';[IO.File]::WriteAllText($badRecordPath,($badRecord|ConvertTo-Json -Depth 8))
$rejected=$false
try { & (Join-Path $PSScriptRoot 'create-overlay.ps1') -SnapshotRuntime $RuntimeRoot -CandidateRecord $badRecordPath -LinkedDirectory $badLink -OutputRuntime (Join-Path $out 'overlay-bad') -OutputRecord (Join-Path $out 'overlay-bad.json') -CecilPath $CecilPath -ReuseFixtureBuildDirectory -FixtureInspectorInventory $inspectorInventory }
catch {if($_.Exception.Message -notmatch 'Protected ABI contract changed: NAudio.Wasapi'){throw};$rejected=$true;[IO.File]::WriteAllText((Join-Path $out 'overlay-rejection.txt'),$_.Exception.Message)}
if(!$rejected -or (Test-Path -LiteralPath (Join-Path $out 'overlay-bad.json')) -or (Test-Path -LiteralPath (Join-Path $out 'overlay-bad'))){throw 'Bad overlay was accepted or published success/output'}
$checks.forgedCandidateRejectedBeforeOverlayPublication=$true
if((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifestHash){throw 'Source runtime changed during test'}
$result=[ordered]@{status='passed';passed=$true;runtimeRoot=[IO.Path]::GetFullPath($RuntimeRoot);runtimeManifestSha256=$manifestHash;checks=$checks;reviewedLibraryCount=$names.Count;syntheticChecks=@((Get-Content -LiteralPath (Join-Path $out 'synthetic\result.json') -Raw | ConvertFrom-Json).checks.PSObject.Properties).Count;targetCodeExecuted=$false;hardwareAccess=$false;scope='Current runtime libraries match profile identity and actual reference ABI; changed bytes alone do not reject an audited derivative. Same-runtime overlay, structural mutations and real bad audio are checked; no hardware acceptance.'}
if($RecycleVerifiedOverlayCopy){
 $checkedOverlay=Resolve-SimEvidenceDirectory $overlay
 $owner=Get-Item -LiteralPath $checkedOverlay -Force
 if((Split-Path -Parent $checkedOverlay) -ine $out -or (Split-Path -Leaf $checkedOverlay) -ine 'overlay-original' -or $owner.CreationTimeUtc -ne $overlayCreated -or -not $sourceInventory.Count -or (Compare-Object $sourceInventory @(Get-ComGateTreeInventory $checkedOverlay) -CaseSensitive)){
  throw 'COM overlay ownership or exact-copy inventory changed; retained for investigation.'
 }
 $overlayBytes=[int64](Get-ChildItem -LiteralPath $checkedOverlay -File -Recurse -Force | Measure-Object Length -Sum).Sum
}
if($RecycleVerifiedBuild){
 $checked=Resolve-SimEvidenceDirectory $artifacts
 $current=Get-Item -LiteralPath $checked -Force
 if((Split-Path -Parent $checked) -ine $out -or (Split-Path -Leaf $checked) -ine 'tool-build' -or $current.CreationTimeUtc -ne $buildCreated -or -not $buildInventory.Count -or (Compare-Object $buildInventory @(Get-ComGateTreeInventory $checked) -CaseSensitive)){
  throw 'COM inspector build ownership or inventory changed; retained for investigation.'
 }
 $bytes=(Get-ChildItem -LiteralPath $checked -File -Recurse -Force | Measure-Object Length -Sum).Sum
 Remove-Item -LiteralPath $checked -Recurse -Force
 Write-Output "COM_GATE_BUILD_RECYCLED: $bytes bytes"
}
if($RecycleVerifiedOverlayCopy){
 Remove-Item -LiteralPath $checkedOverlay -Recurse -Force
 $result.recycledOverlayBytes=$overlayBytes
 Write-Output "COM_GATE_OVERLAY_RECYCLED: $overlayBytes bytes"
}
# A cleanup failure must not leave a successful suite receipt.
Write-SimNewEvidenceText (Join-Path $out 'result.json') ($result|ConvertTo-Json -Depth 8)
Write-Output "COM_GATE_REGRESSION: passed against current runtime manifest $manifestHash"
# Expected negative native exits must not escape after every assertion and result publication succeeds.
exit 0
} finally {
 Exit-SimDotnetCacheEnvironment $saved
}
