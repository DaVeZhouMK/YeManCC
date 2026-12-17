$ErrorActionPreference='Stop'
if ($env:YMCC_SIM_MANAGED_RUN) { throw 'Run this standalone scope test outside managed runs' }
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
$tools=$PSScriptRoot
$previousLocation=(Get-Location).Path
$prev=$env:TEMP
$expected='G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Temp'
Invoke-YmccWorkspaceFixture -Prefix 'scope-nesting' -ToolsDirectory $tools -SingleScratch -Action {
 param($owned)
 if($env:TEMP -ne $owned -or [IO.Path]::GetDirectoryName($owned) -ne $expected){throw 'temp'}
 foreach($path in @('',(Join-Path $owned 'second'), 'G:\YeManCC-Work\Temp\not-a-fixture')){
  try{Invoke-YmccWorkspaceFixture -Prefix 'scope-nesting' -SingleScratch -ToolsDirectory $tools -OutputDirectory $path -Action {throw 'unexpected callback'};throw 'unexpected admission'}
  catch{if($_.Exception.Message -notmatch 'already occupied|reserved fixture|OUTPUT_ESCAPE'){throw}}
 }
 Invoke-YmccWorkspaceFixture -Prefix 'scope-child' -SingleScratch -ToolsDirectory $tools -Action {
  param($childPath)
  if($env:TEMP -ne $childPath -or $childPath -eq $owned){throw 'nested temp'}
  [IO.File]::WriteAllText((Join-Path $childPath 'case.txt'),'control')
 }
 if($env:TEMP -ne $owned -or (Test-Path -LiteralPath (Join-Path $expected 'scope-child-scratch'))){throw 'restore'}
 try {
  Invoke-YmccWorkspaceFixture -Prefix 'scope-child' -SingleScratch -ToolsDirectory $tools -Action {
   param($failedPath)
   [IO.File]::WriteAllText((Join-Path $failedPath 'failure-control.txt'),'control')
   throw 'expected action failure'
  }
  throw 'missing action failure'
 } catch {
  if($_.Exception.Message -ne 'expected action failure'){throw}
 }
 if($env:TEMP -ne $owned -or (Get-Location).Path -ne $owned -or
    (Test-Path -LiteralPath (Join-Path $expected 'scope-child-scratch'))){throw 'failed action leaked scratch or environment'}
}
if((Get-Location).Path -ne $previousLocation -or $env:TEMP -ne $prev -or (Test-Path -LiteralPath (Join-Path $expected 'scope-nesting-scratch'))){throw 'leaked'}
'PASS scope nesting, collision, output exclusion and failure cleanup'
