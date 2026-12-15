#requires -Version 7.0
param([Parameter(Mandatory=$true)][string]$EvidenceRoot)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($EvidenceRoot)
if(Test-Path -LiteralPath $root){throw 'Use a fresh evidence directory outside the repository'}
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
if($root.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Use external evidence'}
[IO.Directory]::CreateDirectory($root) | Out-Null
$missing=Join-Path $root 'no-metadata-tool.dll'
$config=Join-Path $root 'YeManFanHost.runtimeconfig.json'
$cases=[ordered]@{
 valid='"System.Runtime.TieredCompilation":false'
 absent=''
 enabled='"System.Runtime.TieredCompilation":true'
 text='"System.Runtime.TieredCompilation":"false"'
 number='"System.Runtime.TieredCompilation":0'
 nullValue='"System.Runtime.TieredCompilation":null'
 duplicate='"System.Runtime.TieredCompilation":true,"System.Runtime.TieredCompilation":false'
 wrongCase='"System.Runtime.tieredCompilation":false'
}
foreach($case in $cases.GetEnumerator()){
 $out=Join-Path $root $case.Key
 [IO.File]::WriteAllText($config,'{"runtimeOptions":{"configProperties":{'+$case.Value+'}}}')
 $failure=$null
 try {
  & (Join-Path $PSScriptRoot 'prepare-fan-host-candidate.ps1') -ArtifactRoot $root -BuildEvidenceRoot $root -MetadataToolDll $missing -OutputRoot $out
 } catch { $failure=$_.Exception.Message }
 # Stop at the next required input. Do not execute any metadata tool or stage a package.
 $expected=if($case.Key -eq 'valid'){"Candidate input missing: $missing"}
 elseif($case.Key -in 'absent','duplicate','wrongCase'){'Candidate requires unique runtime setting: System.Runtime.TieredCompilation'}
 else{'Candidate requires System.Runtime.TieredCompilation=false'}
 if($failure -cne $expected -or (Test-Path -LiteralPath $out)){throw "Unexpected result for $($case.Key): $failure"}
 "PASS $($case.Key)"
}
