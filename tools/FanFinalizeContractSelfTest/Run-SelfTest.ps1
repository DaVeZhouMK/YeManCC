[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$HostPayloadRoot,
 [Parameter(Mandatory=$true)][string]$EvidenceRoot,
 [switch]$RecycleVerifiedBuild
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\ymcc_sim\lib\sim_core.ps1')
$EvidenceRoot=Resolve-SimEvidenceDirectory $EvidenceRoot
$cecil=Resolve-SimReviewedCecil
$dotnet=Resolve-SimFixtureDotnet
$EvidenceRoot=New-SimSuiteOutputDirectory $EvidenceRoot
function Get-FinalizeBuildInventory([string]$Path) {
 $null=Resolve-SimEvidenceDirectory $Path
 foreach($entry in Get-ChildItem -LiteralPath $Path -Recurse -Force | Sort-Object FullName){
  if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'FAN_FINALIZE_BUILD_REDIRECTED'}
  if($entry.PSIsContainer){"dir|$($entry.FullName)"}
  else{"file|$($entry.FullName)|$($entry.Length)|$((Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256).Hash)"}
 }
}
$saved=Enter-SimDotnetCacheEnvironment
try {
$artifacts=Join-Path $EvidenceRoot 'build'
if($RecycleVerifiedBuild){
 $null=New-SimSuiteOutputDirectory $artifacts
 $buildCreated=(Get-Item -LiteralPath $artifacts -Force).CreationTimeUtc
}
# Keep compiler processes inside the lifetime of this one-shot fixture.
& $dotnet build (Join-Path $PSScriptRoot 'FanFinalizeContractSelfTest.csproj') -c Release --artifacts-path $artifacts --configfile (Join-Path $PSScriptRoot '..\SharpDxCallbackSelfTest\NuGet.Config') -v quiet "-p:YMCC_FAN_FIXTURE_CECIL_PATH=$cecil" -p:UseSharedCompilation=false -nodeReuse:false *> (Join-Path $EvidenceRoot 'build.log')
if($LASTEXITCODE -ne 0){throw 'Finalize contract test build failed'}
if($RecycleVerifiedBuild){$buildInventory=@(Get-FinalizeBuildInventory $artifacts)}
$tool=Join-Path $artifacts 'bin\FanFinalizeContractSelfTest\release\FanFinalizeContractSelfTest.dll'
$positiveReceipt=Join-Path $EvidenceRoot 'positive-verification.json'
& $dotnet $tool $HostPayloadRoot $EvidenceRoot $positiveReceipt *> (Join-Path $EvidenceRoot 'execution.log')
$code=$LASTEXITCODE
if($code -ne 0){Get-Content -LiteralPath (Join-Path $EvidenceRoot 'execution.log');exit $code}
$positiveBytes=[IO.File]::ReadAllBytes($positiveReceipt)
$result=[Text.Encoding]::UTF8.GetString($positiveBytes).TrimStart([char]0xFEFF)|ConvertFrom-Json
if($result.status -ne 'PASS' -or $result.passed -ne $true -or $result.terminalOnly -ne $false){throw 'Full finalize contract result invalid'}
# The copied Host DLL must fail the same terminal assertion in directed mode.
# This DLL never has an EXE or payload manifest.
$negativeHost=Join-Path $EvidenceRoot 'negative-host'
New-Item -ItemType Directory -Path $negativeHost | Out-Null
foreach($name in @('YeManFanBackend.dll','Microsoft.Windows.SDK.NET.dll','WinRT.Runtime.dll')){
 $source=Join-Path $HostPayloadRoot $name
 if(Test-Path -LiteralPath $source){Copy-Item -LiteralPath $source -Destination $negativeHost}
}
& $dotnet $tool '--write-negative-fixture' (Join-Path $HostPayloadRoot 'YeManFanHost.dll') (Join-Path $negativeHost 'YeManFanHost.dll') *> (Join-Path $EvidenceRoot 'negative-mutation.log')
if($LASTEXITCODE -ne 0){throw 'Exact honest-terminal mutation fixture failed'}
$negativeEvidence=Join-Path $EvidenceRoot 'negative-evidence'
$negativeReceipt=Join-Path $EvidenceRoot 'negative-verification.json'
& $dotnet $tool $negativeHost $negativeEvidence $negativeReceipt --negative-terminal-only *> (Join-Path $EvidenceRoot 'negative-execution.log')
$negativeCode=$LASTEXITCODE
$negativeBytes=[IO.File]::ReadAllBytes($negativeReceipt)
$negative=[Text.Encoding]::UTF8.GetString($negativeBytes).TrimStart([char]0xFEFF)|ConvertFrom-Json
if($negativeCode -ne 1 -or $negative.status -ne 'FAIL' -or $negative.terminalOnly -ne $true -or
 @($negative.checks).Count -ne 1 -or $negative.checks[0].name -ne 'exhausted finalize is honest failure, never restoration success' -or
 $negative.checks[0].passed -ne $false -or $negative.checks[0].detail.state -ne 'Ready' -or @($negative.nativeAttempts).Count -ne 0){
 throw 'A forged Ready terminal was not rejected by the actual state assertion'
}
$result|Add-Member -NotePropertyName knownBadReadyTerminalRejected -NotePropertyValue $true
$result|Add-Member -NotePropertyName negativeExitCode -NotePropertyValue $negativeCode
$result|Add-Member -NotePropertyName negativeReceipt -NotePropertyValue $negativeReceipt
# Retain both original results. The negative itself must still be FAIL.
$positiveSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($positiveBytes)).ToLowerInvariant()
$negativeSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($negativeBytes)).ToLowerInvariant()
$result|Add-Member -NotePropertyName sourceHashes -NotePropertyValue @(@{path=$positiveReceipt;sha256=$positiveSha},@{path=$negativeReceipt;sha256=$negativeSha})
if($RecycleVerifiedBuild){
 $checked=Resolve-SimEvidenceDirectory $artifacts
 $current=Get-Item -LiteralPath $checked -Force
 if($checked -ine (Join-Path $EvidenceRoot 'build') -or $current.CreationTimeUtc -ne $buildCreated -or -not $buildInventory.Count -or (Compare-Object $buildInventory @(Get-FinalizeBuildInventory $checked) -CaseSensitive)){
  throw 'Finalize build ownership or inventory changed; retained for investigation.'
 }
 $bytes=[int64](Get-ChildItem -LiteralPath $checked -Recurse -Force -File | Measure-Object Length -Sum).Sum
 Remove-Item -LiteralPath $checked -Recurse -Force -ErrorAction Stop
 $result|Add-Member -NotePropertyName recycledBuildBytes -NotePropertyValue $bytes
}
Write-SimNewEvidenceText (Join-Path $EvidenceRoot 'verification.json') ($result|ConvertTo-Json -Depth 12)
Write-Output ('FAN_FINALIZE_CONTRACT PASS checks='+@($result.checks).Count+' known-bad-terminal-rejected=True')
exit 0
} finally {
 Exit-SimDotnetCacheEnvironment $saved
}
