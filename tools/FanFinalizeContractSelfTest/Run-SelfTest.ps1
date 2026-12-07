[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$HostPayloadRoot,
 [Parameter(Mandatory=$true)][string]$EvidenceRoot
)
$ErrorActionPreference='Stop'
$EvidenceRoot=[IO.Path]::GetFullPath($EvidenceRoot)
if(Test-Path -LiteralPath $EvidenceRoot){throw 'Fresh evidence directory required'}
New-Item -ItemType Directory -Path $EvidenceRoot | Out-Null
$artifacts=Join-Path $EvidenceRoot 'build'
# Keep compiler processes inside the lifetime of this one-shot fixture.
& dotnet build (Join-Path $PSScriptRoot 'FanFinalizeContractSelfTest.csproj') -c Release --artifacts-path $artifacts -v quiet -p:UseSharedCompilation=false -nodeReuse:false *> (Join-Path $EvidenceRoot 'build.log')
if($LASTEXITCODE -ne 0){throw 'Finalize contract test build failed'}
$tool=Join-Path $artifacts 'bin\FanFinalizeContractSelfTest\release\FanFinalizeContractSelfTest.dll'
& dotnet $tool $HostPayloadRoot $EvidenceRoot (Join-Path $EvidenceRoot 'verification.json') *> (Join-Path $EvidenceRoot 'execution.log')
$code=$LASTEXITCODE
if($code -ne 0){Get-Content -LiteralPath (Join-Path $EvidenceRoot 'execution.log');exit $code}
$result=Get-Content -LiteralPath (Join-Path $EvidenceRoot 'verification.json') -Raw -Encoding UTF8|ConvertFrom-Json
if($result.status -ne 'PASS' -or $result.passed -ne $true -or $result.terminalOnly -ne $false){throw 'Full finalize contract result invalid'}
# The copied Host DLL must fail the same terminal assertion in directed mode.
# This DLL never has an EXE or payload manifest.
$negativeHost=Join-Path $EvidenceRoot 'negative-host'
New-Item -ItemType Directory -Path $negativeHost | Out-Null
foreach($name in @('YeManFanBackend.dll','Microsoft.Windows.SDK.NET.dll','WinRT.Runtime.dll')){
 $source=Join-Path $HostPayloadRoot $name
 if(Test-Path -LiteralPath $source){Copy-Item -LiteralPath $source -Destination $negativeHost}
}
& dotnet $tool '--write-negative-fixture' (Join-Path $HostPayloadRoot 'YeManFanHost.dll') (Join-Path $negativeHost 'YeManFanHost.dll') *> (Join-Path $EvidenceRoot 'negative-mutation.log')
if($LASTEXITCODE -ne 0){throw 'Exact honest-terminal mutation fixture failed'}
$negativeEvidence=Join-Path $EvidenceRoot 'negative-evidence'
$negativeReceipt=Join-Path $EvidenceRoot 'negative-verification.json'
& dotnet $tool $negativeHost $negativeEvidence $negativeReceipt --negative-terminal-only *> (Join-Path $EvidenceRoot 'negative-execution.log')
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
# Use the audited in-case evidence binding; the negative itself must still be FAIL.
$negativeSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($negativeBytes)).ToLowerInvariant()
$result|Add-Member -NotePropertyName sourceHashes -NotePropertyValue @(@{path=$negativeReceipt;sha256=$negativeSha})
$result|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'verification.json') -Encoding UTF8
Write-Output ('FAN_FINALIZE_CONTRACT PASS checks='+@($result.checks).Count+' known-bad-terminal-rejected=True')
exit 0
