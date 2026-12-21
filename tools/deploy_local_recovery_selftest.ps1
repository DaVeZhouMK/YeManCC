# In-memory fault injection. Parse only the local process guard and outer failure handler.
# All product mutation functions and process lookups are replaced by test doubles.
$ErrorActionPreference='Stop'
$path=(Join-Path $PSScriptRoot 'deploy-local-mainline.ps1')
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors)
if($errors.Count){throw $errors[0]}
$gate=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-LocalDeploymentStopped'},$true)
$catch=$ast.Find({param($n) $n -is [Management.Automation.Language.CatchClauseAst] -and $n.Extent.Text.Contains("status='REPAIR_REQUIRED'")},$true)
if(!$gate -or !$catch){throw 'missing product guard or failure handler'}
. ([scriptblock]::Create($gate.Extent.Text))
$handler=[scriptblock]::Create("try{throw 'ORIGINAL_FAILURE'}"+$catch.Extent.Text)
function Test-Case([string]$case,[string]$expected) {
 $localReceipt=[ordered]@{};$localInstallParent='G:\YeManCC-Work\Testing\YMCC\Evidence\mock-deployment-root'
 $localImmutableStarted=$case -ne 'early'
 $localCommitted=$false;$localStage='stage';$localBefore=@('before');$localBackup='backup'
 $mutableState='mutable';$localNew=@{entries=@()};$localAllIncoming=@();$canonicalMutableWrites=@()
 $calls=[Collections.Generic.List[string]]::new()
 function Get-Process([string]$Name,[string]$ErrorAction){
  if($Name -ne 'YeManCC' -or $case -in 'stopped','early','repair-fault'){return}
  if(($case -eq 'after-immutable' -and $calls.Count -lt 1) -or ($case -eq 'after-mutable' -and $calls.Count -lt 2)){return}
  $file=switch($case){'unknown'{''} 'unrelated'{'G:\YeManCC-Work\Testing\YMCC\Evidence\mock-deployment-root-other\YeManCC.exe'} default {"$localInstallParent\YeManCC\YeManCC.exe"}}
  $row=[pscustomobject]@{Id=48520;MainModule=@{FileName=$file}}
  $row|Add-Member ScriptMethod Dispose {}
  $row
 }
 function Invoke-YmccLocalFanTransition { $calls.Add('immutable');if($case -eq 'repair-fault'){throw 'copy failure'};return 'ok' }
 function Restore-LocalDeploymentMutable { $calls.Add('mutable') }
 function Restore-LocalDeploymentOrdinary { $calls.Add('ordinary');return 'ok' }
 try{& $handler;throw 'missing exception'}catch{if($_.Exception.Message -ne 'ORIGINAL_FAILURE'){throw}}
 $status=if($case -eq 'early'){'REJECTED_BEFORE_INSTALL'}else{'REPAIR_REQUIRED'}
 if($localReceipt.status -ne $status -or $localReceipt.error -ne 'ORIGINAL_FAILURE'){throw 'failure lost'}
 if(($calls -join ',') -ne $expected){throw "$case unexpected writes: $calls"}
 if($case -in 'reopened','unknown','after-immutable','after-mutable' -and !$localReceipt.repairDeferredReason){throw 'missing reason'}
 if($case -eq 'repair-fault' -and $localReceipt.immutableRepairError -ne 'copy failure'){throw 'missing copy failure'}
 "PASS $case writes=$($calls.Count)"
}
foreach($case in 'reopened','unknown','early'){Test-Case $case ''}
foreach($case in 'stopped','unrelated','repair-fault'){Test-Case $case 'immutable,mutable,ordinary'}

Test-Case 'after-immutable' 'immutable'
Test-Case 'after-mutable' 'immutable,mutable'

