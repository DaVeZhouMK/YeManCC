[CmdletBinding()]
param([string]$RecoveryScript='',[string]$CasesPath='',[string]$OutputDirectory='')
$ErrorActionPreference='Stop'
if(!$RecoveryScript){$RecoveryScript=Join-Path $PSScriptRoot '../PowerControl/YeManHWiNFO.ps1'}
if(!$CasesPath){$CasesPath=Join-Path $PSScriptRoot 'fixtures/hwinfo_header_budget_cases.json'}
$RecoveryScript=(Resolve-Path -LiteralPath $RecoveryScript).ProviderPath
$CasesPath=(Resolve-Path -LiteralPath $CasesPath).ProviderPath
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
$failed=$false
Invoke-YmccWorkspaceFixture -Prefix 'hwinfo-header-probe' -OutputDirectory $OutputDirectory -ToolsDirectory $PSScriptRoot -Action {
param($output)
$sourceSha=(Get-FileHash -LiteralPath $RecoveryScript -Algorithm SHA256).Hash
$casesSha=(Get-FileHash -LiteralPath $CasesPath -Algorithm SHA256).Hash
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile([IO.Path]::GetFullPath($RecoveryScript),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Production helper parse failure'}
$function=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-HWiNFOSharedMemory'},$false)
if(!$function){throw 'Production probe missing'}
$body=$function.Body.Extent.Text;$body=$body.Substring(1,$body.Length-2)
function Get-HWiNFOClockMs{return 1700000000000L}
$cases=[IO.File]::ReadAllText([IO.Path]::GetFullPath($CasesPath))|ConvertFrom-Json
$results=@()
foreach($case in $cases){
 $mapping=$null;$view=$null
 try{
  $name='YMCC_HEADER_BUDGET_'+[Guid]::NewGuid().ToString('N')
  $probeText=$body
  foreach($original in @('Global\HWiNFO_SENS_SM2','HWiNFO_SENS_SM2','Global\HWiNFO_SENS_SM','HWiNFO_SENS_SM')){$probeText=$probeText.Replace($original,$name)}
  $probe=[scriptblock]::Create($probeText)
  if([long]$case.capacity -lt 44 -or [long]$case.capacity -gt 34MB){throw 'Fixture mapping capacity out of bounds'}
  $mapping=[IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew($name,[long]$case.capacity)
  $view=$mapping.CreateViewAccessor()
  $view.Write(0,[uint32]0x53695748);$view.Write(4,[uint32]$case.version);$view.Write(8,[uint32]1);$view.Write(12,[int64]1700000000)
  $fields=@{sensorOffset=20;sensorSize=24;sensorCount=28;readingOffset=32;readingSize=36;readingCount=40}
  foreach($field in $fields.Keys){$view.Write([long]$fields[$field],[uint32]$case.$field)}
  if($case.sensorOffset -ge 48){$view.Write(44,[uint32]3000)}
  $proof=$null;$ok=& $probe -ProducerProof ([ref]$proof)
  $results+=@{name=$case.name;accepted=[bool]$ok;expected=[bool]$case.expected;producerProof=$proof;mapCapacity=$view.Capacity}
 }finally{if($view){$view.Dispose()};if($mapping){$mapping.Dispose()}}
}
if((Get-FileHash -LiteralPath $RecoveryScript -Algorithm SHA256).Hash -cne $sourceSha -or (Get-FileHash -LiteralPath $CasesPath -Algorithm SHA256).Hash -cne $casesSha){throw 'HWiNFO header probe inputs changed during the fixture'}
$result=@{helperSha256=$sourceSha;casesSha256=$casesSha;actualProductionProbe=$true;realNamedMappings=$true;realHWiNFOMap=$false;realProcessesOrRegistryChanged=$false;cases=$results;mismatches=@($results|Where-Object{$_.accepted -ne $_.expected})}
[IO.File]::WriteAllText((Join-Path $output 'HELPER-RESULT.json'),($result|ConvertTo-Json -Depth 15),[Text.UTF8Encoding]::new($false))
Write-Output ('Production helper probe: '+$results.Count+' cases; mismatches='+$result.mismatches.Count)
if($result.mismatches.Count -gt 0){$script:failed=$true}
}
if($failed){exit 1}
