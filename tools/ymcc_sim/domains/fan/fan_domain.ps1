<# Real dependency initialization plus existing mock lifecycle, in the existing simulator.
   No real-backend Host, device Open, firmware/EC writes or OS sleep are permitted. #>
[CmdletBinding()]
param(
 [ValidateSet('connect','plan')][string]$Mode='connect',
 [string]$RuntimeRoot='',
 [string]$SharedRuntimeRoot='',
 [string]$HostPayloadRoot='',
 [string]$EvidenceDir=''
)
$ErrorActionPreference='Stop'
$simRoot=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$repo=Split-Path -Parent (Split-Path -Parent $simRoot)
. (Join-Path $simRoot 'lib\sim_core.ps1')
if(-not $RuntimeRoot){$RuntimeRoot=Join-Path $repo 'PowerControl\handheldcompanion-runtime\YMCC-DEVICECORE-20261018-v1'}
if(-not $SharedRuntimeRoot){$SharedRuntimeRoot=Join-Path $repo 'PowerControl\ymcc-shared-runtime'}
if(-not $HostPayloadRoot){$HostPayloadRoot=$env:YEMAN_SIM_PAYLOAD_ROOT}
if(-not $HostPayloadRoot){$HostPayloadRoot=Join-Path $repo 'PowerControl\fan-host'}
if(-not $EvidenceDir){$EvidenceDir=Join-Path (Get-SimDefaults).evidenceDir ('fan-connect-'+[guid]::NewGuid().ToString('N'))}
$EvidenceDir=Resolve-SimEvidenceDirectory $EvidenceDir
if($EvidenceDir -ieq $repo -or $EvidenceDir.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Evidence/build output must be outside product source.'}
$EvidenceDir=New-SimSuiteOutputDirectory $EvidenceDir
$run=New-SimRun -Domain 'fan' -Mode $Mode -ModeKind 'offline-injection' -ToolPath $PSCommandPath -Notes @{realDllInitializationRequired=$true;nullBackendAloneCannotPass=$true;newEnvironmentRequired=$false}
$run.extra['acceptanceBoundary']='Real HC assemblies, audited derivative COM ABI with broken-library rejection, and all 13 manager constructors, followed by reviewed mocked fan lifecycle; real handheld firmware/RPM/EC acceptance is not claimed.'
$dependencyProfile=Get-Content -LiteralPath (Join-Path $repo 'deps\ymcc-device-core-runtime\profile.json') -Raw -Encoding UTF8|ConvertFrom-Json
$upstreamRuntimeRoot=Join-Path $repo $dependencyProfile.sourceDirectory
$phases=@(
 [ordered]@{id='runtime-integrity-positive-negative';script=(Join-Path $repo 'tools\hc-device-runtime\runtime-selftest.ps1');arguments=@('-ProjectRoot',$repo,'-RuntimeRoot',$RuntimeRoot,'-ScratchRoot',(Join-Path $EvidenceDir 'integrity'),'-RecycleVerifiedCopies');receipt=(Join-Path $EvidenceDir 'integrity\verification.json')},
 [ordered]@{id='interop-abi-positive-negative';script=(Join-Path $repo 'tools\hc-application-dependency-trim\test-com-gate.ps1');arguments=@('-RuntimeRoot',$RuntimeRoot,'-UpstreamRuntimeRoot',$upstreamRuntimeRoot,'-KnownBadWasapi',(Join-Path $repo 'deps\ymcc-device-core-runtime\regression-fixtures\pre-abi-repair\NAudio.Wasapi.dll'),'-OutputDirectory',(Join-Path $EvidenceDir 'interop'),'-RecycleVerifiedBuild','-RecycleVerifiedOverlayCopy');receipt=(Join-Path $EvidenceDir 'interop\result.json')},
 [ordered]@{id='sharpdx-callback-positive-negative';script=(Join-Path $repo 'tools\SharpDxCallbackSelfTest\Run-SelfTest.ps1');arguments=@('-RuntimeRoot',$RuntimeRoot,'-SharedRuntimeRoot',$SharedRuntimeRoot,'-UpstreamRuntimeRoot',$upstreamRuntimeRoot,'-KnownTrimmedRoot',(Join-Path $repo 'deps\ymcc-device-core-runtime\regression-fixtures\pre-abi-repair'),'-ExpectedManifestSha256',((Get-FileHash -LiteralPath (Join-Path $RuntimeRoot 'HandheldCompanion.runtime.json') -Algorithm SHA256).Hash.ToLowerInvariant()),'-Scope','full','-OutputDirectory',(Join-Path $EvidenceDir 'sharpdx'),'-RecycleVerifiedBuild');receipt=(Join-Path $EvidenceDir 'sharpdx\result.json')},
 [ordered]@{id='real-manager-initialization-positive-negative';script=(Join-Path $repo 'tools\HcManagerInitializationSelfTest\Run-SelfTest.ps1');arguments=@('-EvidenceRoot',(Join-Path $EvidenceDir 'manager-initialization'),'-RuntimeRoot',$RuntimeRoot,'-SharedRuntimeRoot',$SharedRuntimeRoot,'-RecycleVerifiedNegativeCopy','-RecycleVerifiedBuild');receipt=(Join-Path $EvidenceDir 'manager-initialization\verification.json')},
 [ordered]@{id='fan-mock-open-control-close-return';script=(Join-Path $simRoot 'tests\fan_runtime_connection.ps1');arguments=@('-RuntimeRoot',$RuntimeRoot,'-SharedRuntimeRoot',$SharedRuntimeRoot,'-HostPayloadRoot',$HostPayloadRoot,'-OutDir',(Join-Path $EvidenceDir 'connection'));receipt=(Join-Path $EvidenceDir 'connection\verification.json')}
)
$run.extra['requiredPhases']=@($phases|ForEach-Object {$_.id})
$run.identity['runtimeManifest']=Get-SimFileIdentity (Join-Path $RuntimeRoot 'HandheldCompanion.runtime.json')
$run.identity['host']=Get-SimFileIdentity (Join-Path $HostPayloadRoot 'YeManFanHost.dll')
$engine=Join-Path $PSHOME 'pwsh.exe'
if(-not(Test-Path -LiteralPath $engine)){ $engine=(Get-Command pwsh.exe -ErrorAction Stop).Source }
if($Mode -eq 'plan'){
 $run.extra['plan']=@($phases|ForEach-Object {[ordered]@{phase=$_.id;script=$_.script;receipt=$_.receipt}})
 Add-SimStatus -Run $run -Scope 'execution' -Status 'NOT_RUN' -Detail 'Plan only; neither initialization nor mock was executed.' -Required $true
}else{
 $managerProof=$null
 $failedPhase=$null
 foreach($phase in $phases){
  if($failedPhase){
   $reason='Required phase failed: '+$failedPhase
   # Skips are consequences of the required failure, not independent blockers.
   Add-SimStatus -Run $run -Scope $phase.id -Status 'NOT_RUN' -Detail $reason
   Add-SimStep $run ([ordered]@{phase=$phase.id;status='NOT_RUN';detail=$reason;exitCode=$null;fresh=$false;receipt=$null;log=$null;passed=$false})
   continue
  }
  $phaseLog=Join-Path $EvidenceDir ($phase.id+'.log')
  $logCreated=$false
  $code=$null
  $fresh=$false
  try{
   if(-not(Test-Path -LiteralPath $phase.script -PathType Leaf)){throw ('REQUIRED_PHASE_MISSING: '+$phase.id)}
   $beganUtc=[DateTime]::UtcNow
   $phaseArgs=$phase.arguments
   if($phase.id -eq 'fan-mock-open-control-close-return'){
    if(-not $managerProof){throw 'FAN_CONNECTION_REQUIRES_SAME_RUN_MANAGER_PASS'}
    $phaseArgs+=@('-ManagerReceiptSha256',$managerProof.receipt,'-ManagerApprovedSha256',$managerProof.approved)
   }
   $phaseOutput=Resolve-SimEvidenceDirectory (Split-Path -Parent $phase.receipt)
   if(Get-Item -LiteralPath $phaseOutput -Force -ErrorAction SilentlyContinue){throw "FAN_PHASE_OUTPUT_ALREADY_EXISTS: $phaseOutput"}
   $null=Resolve-SimEvidenceDirectory $EvidenceDir
   $stream=[IO.File]::Open($phaseLog,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
   $logCreated=$true
   try {
    $child=Invoke-SimPowerShellFixture $engine $phase.script $phaseArgs
    $code=$child.ExitCode
    $bytes=[Text.UTF8Encoding]::new($false).GetBytes($child.Output)
    $stream.Write($bytes,0,$bytes.Length)
   } finally {$stream.Dispose()}
   $receiptExists=Test-Path -LiteralPath $phase.receipt -PathType Leaf
   $fresh=$receiptExists -and (Get-Item -LiteralPath $phase.receipt).LastWriteTimeUtc -ge $beganUtc.AddSeconds(-1)
   $receipt=if($receiptExists){Get-Content -LiteralPath $phase.receipt -Raw -Encoding UTF8|ConvertFrom-Json}else{$null}
   $passed=$code -eq 0 -and $fresh -and $receipt.status -in @('PASS','passed')
   if($passed -and $phase.id -eq 'real-manager-initialization-positive-negative'){
    $managerProof=@{
     receipt=(Get-FileHash -LiteralPath $phase.receipt -Algorithm SHA256).Hash.ToLowerInvariant()
     approved=(Get-FileHash -LiteralPath (Join-Path $EvidenceDir 'manager-initialization\approved-runtime\result.json') -Algorithm SHA256).Hash.ToLowerInvariant()
    }
   }
   Add-SimCheck -Run $run -Form 'FAN-CONNECTION' -Name $phase.id -Ok $passed -Detail ('exit='+$code+' fresh='+$fresh+' receipt='+$phase.receipt)|Out-Null
   Add-SimStep $run ([ordered]@{phase=$phase.id;status=$(if($passed){'PASS'}else{'FAIL'});exitCode=$code;fresh=$fresh;receipt=$phase.receipt;log=$phaseLog;passed=$passed})
   if(-not $passed){$failedPhase=$phase.id}
  }catch{
   $failedPhase=$phase.id
   $reason=$_.Exception.Message
   Add-SimCheck -Run $run -Form 'FAN-CONNECTION' -Name $phase.id -Ok $false -Detail $reason|Out-Null
   Add-SimStep $run ([ordered]@{phase=$phase.id;status='FAIL';detail=$reason;exitCode=$code;fresh=$fresh;receipt=$phase.receipt;log=$(if($logCreated){$phaseLog});passed=$false})
  }
 }
}
Add-SimStatus -Run $run -Scope 'physical-handheld-firmware-rpm-ec' -Status 'NOT_RUN' -Detail 'Desktop software simulation cannot prove handheld firmware or physical fan control.' -Required $false
$exitCode=Complete-SimRun -Run $run -EvidenceDir $EvidenceDir
$receiptPath=Join-Path $EvidenceDir 'verification.json'
$receipt=[ordered]@{status=$(if($exitCode -eq 0){'PASS'}else{'FAIL'});exitCode=$exitCode;runId=$run.runId;checks=@($run.checks);steps=@($run.steps);realDllInitializationRequired=$true;hardwareAcceptance=$false;existingEnvironment=$true}
Write-SimNewEvidenceText $receiptPath ($receipt | ConvertTo-Json -Depth 9)
exit $exitCode
