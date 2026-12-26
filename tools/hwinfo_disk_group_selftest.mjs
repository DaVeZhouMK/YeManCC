// Actual recovery/budget functions, isolated files and inert registry/process boundaries.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const root = process.cwd().replaceAll('\\', '/');
const explicitOutput = process.env.YMCC_HWINFO_DISK_OUT;
withHwinfoFixtureOutput(explicitOutput, 'disk-group', (out, childEnv) => {
const base=fs.readFileSync('tools/hwinfo_recovery_selftest.ps1','utf8').replaceAll('\r\n','\n'),begin=base.indexOf("try {\n    Test-Case 'healthy start"),end=base.lastIndexOf('} finally {\n    # One shell');assert(begin>0&&end>begin);
let prefix=base.slice(0,begin).replace('function Reset-Test([bool]','function Reset-TestBase([bool]');prefix=prefix.replace("    Write-Output ('PASS ' + $name)","    [void]$script:names.Add($name)\n    Write-Output ('PASS ' + $name)");
const fixture=path.join(out,'pinned-version-fixture.exe'),csc=path.join(process.env.WINDIR||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe'),cs=path.join(out,'pinned-version-fixture.cs');
fs.writeFileSync(cs,'using System.Reflection;[assembly:AssemblyFileVersion("8.54.6090.0")]public static class Fixture{public static int Main(){return 0;}}');
const compile=spawnSync(csc,['/nologo','/target:exe','/out:'+fixture,cs],{ env: childEnv,encoding:'utf8',windowsHide:true,timeout:15000});assert.equal(compile.status,0,compile.stdout+compile.stderr);
const bt=String.fromCharCode(96);
const tests=String.raw`
$script:names = New-Object Collections.ArrayList
$script:expectedGroups = @('F0000101','F0000302' | ForEach-Object { $family=$_;0..31 | ForEach-Object { $family+'_'+$_ } }) + @('F00F5000_0')
$script:imageVerifier = [scriptblock]::Create('param([string]$Executable)' + ($ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-HWiNFOSensorBudgetImage' }, $false)).Body.Extent.Text.Trim([char[]]'{}'))
$script:actualReadState = [scriptblock]::Create(($ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-HWiNFOSensorBudgetState' }, $false)).Extent.Text + [Environment]::NewLine + 'Read-HWiNFOSensorBudgetState $args[0]')
$script:actualWriteState = [scriptblock]::Create(($ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Write-HWiNFOSensorBudgetState' }, $false)).Extent.Text + [Environment]::NewLine + 'Write-HWiNFOSensorBudgetState $args[0] $args[1]')
function Reset-Test([bool]$running = $true, [bool]$healthy = $false) {
 Reset-TestBase $running $healthy
 $script:registry=@{};$script:imageKnown=$true;$script:imageChecks=0;$script:reads=0;$script:writes=0
 $script:writeGroups=New-Object Collections.ArrayList;$script:writeFailure=0;$script:writeAfterFailure=0;$script:corruptWrite=0;$script:readFailure=0;$script:raceRead=0;$script:spawnAtWrite=0
 foreach($suffix in @('.ymcc-sensor-groups-original.json','.ymcc-sensor-groups-last.json','.ymcc-sensor-groups-cstate-original.json','.ymcc-sensor-groups-rtss-original.json')) { $p=$dstPath+$suffix;if([IO.File]::Exists($p)){[IO.File]::Delete($p)} }
}
function Test-HWiNFOSensorBudgetImage([string]$Executable) { $script:imageChecks++;return $script:imageKnown }
function Read-HWiNFOSensorBudgetState([string]$Group) {
 Assert-HWiNFOSensorBudgetGroup $Group;$script:reads++
 if($script:readFailure -eq $script:reads){throw 'Wrong registry kind'}
 if($script:raceRead -eq $script:reads){$script:registry[$Group]=7}
 if($script:registry.ContainsKey($Group)){return [pscustomobject]@{Exists=$true;Value=$script:registry[$Group]}}
 return [pscustomobject]@{Exists=$false;Value=0}
}
function Write-HWiNFOSensorBudgetState([string]$Group,$State) {
 Assert-HWiNFOSensorBudgetGroup $Group;$script:writes++;[void]$script:writeGroups.Add($Group)
 if($script:writeFailure -eq $script:writes){throw [UnauthorizedAccessException]::new('Registry denied')}
 if($State.Exists){$script:registry[$Group]=[int]$State.Value}else{$script:registry.Remove($Group)}
 if($script:corruptWrite -eq $script:writes){$script:registry[$Group]=7}
 if($script:spawnAtWrite -eq $script:writes){[void]$script:state.Running.Add((New-TestProcess 777))}
 if($script:writeAfterFailure -eq $script:writes){throw 'Failure after registry write'}
}
function Save-LegacySensorReceipt([string]$Kind,[string[]]$Groups) {
 $values=[ordered]@{}
 foreach($group in $Groups){$values[$group]=Read-HWiNFOSensorBudgetState $group}
 $receipt=[ordered]@{
  schema=1
  executableSha256='e4ce0c85c4288fa7e8eb12ebeece99efff4d81e0b13de53f091daabc81a3c9d3'
  values=$values
 }
 $receiptPath=$dstPath+'.ymcc-sensor-groups-'+$Kind+'.json'
 [IO.File]::WriteAllText($receiptPath,($receipt|ConvertTo-Json -Depth 5 -Compress))
}
function Budget { return Invoke-HWiNFOSensorBudget -Executable $exePath -Destination $dstPath }
function Registry-Text { $ordered=[ordered]@{};foreach($key in @($script:registry.Keys | Sort-Object)){$ordered[$key]=$script:registry[$key]};return ($ordered|ConvertTo-Json -Compress) }
try {
 Test-Case 'unknown producer build cannot read or write any group preferences' { $script:imageKnown=$false;Assert ((Budget) -eq 'unsupported-image') 'Unknown build accepted';Assert ($script:reads -eq 0 -and $script:writes -eq 0) 'Unknown build touched registry' }
 Test-Case 'actual fake/non-PE fixture fails the image verifier' { Assert (-not (& $script:imageVerifier $exePath)) 'Non-PE was accepted' }
 Test-Case 'actual verified-version image guard accepts the real hyphenated uppercase hash format' { function Get-HWiNFOConfigHash([string]$path){return 'E4-CE-0C-85-C4-28-8F-A7-E8-EB-12-EB-EE-CE-99-EF-FF-4D-81-E0-B1-3D-E5-3F-09-1D-AA-BC-81-A3-C9-D3'};Assert (& $script:imageVerifier '__IMAGE_FIXTURE__') 'Correct version/hash format rejected' }
 Test-Case 'actual same-version image guard rejects different contents' { function Get-HWiNFOConfigHash([string]$path){return '00-00-00'};Assert (-not (& $script:imageVerifier '__IMAGE_FIXTURE__')) 'Version string bypassed image proof' }
 Test-Case 'disabled preference persistence defers this optimization without registry access' { $state.Running.Clear();[IO.File]::WriteAllText($dstPath,"[Settings]${bt}r${bt}nRememberPreferences=0${bt}r${bt}n");Assert ((Budget) -eq 'preferences-disabled') 'Persistence-disabled accepted';Assert ($script:reads -eq 0) 'Read disabled persistence' }
 foreach($remember in @('00','0x0','invalid','')) { Test-Case ('non-enabled or unrecognized persistence stays untouched: '+$remember) { $state.Running.Clear();[IO.File]::WriteAllText($dstPath,"[Settings]${bt}r${bt}nRememberPreferences="+$remember+"${bt}r${bt}n");Assert ((Budget) -eq 'preferences-disabled') 'Unproved persistence accepted';Assert ($script:reads -eq 0 -and $script:writes -eq 0) 'Unproved state touched' } }
 Test-Case 'exactly the 65 verified disk C-state and single RTSS mirror identities are configured' { $state.Running.Clear();Assert ((Budget) -eq 'configured') 'Budget not configured';Assert ($script:writes -eq 65) 'Wrong write count';foreach($group in $script:expectedGroups){Assert ($script:registry[$group] -eq 0) 'Wrong value'};Assert ($script:registry.Count -eq 65) 'Other families changed' }
 Test-Case 'all configured groups are a no-write no-backup operation' { $state.Running.Clear();foreach($group in $script:expectedGroups){$script:registry[$group]=0};Assert ((Budget) -eq 'already-configured') 'Configured state missed';Assert ($script:writes -eq 0 -and -not [IO.File]::Exists($dstPath+'.ymcc-sensor-groups-last.json')) 'No-op wrote state' }
 Test-Case 'original and last backups retain exact absent and explicit old values within budget' { $state.Running.Clear();$script:registry['F0000101_0']=1;$script:registry['F0000101_2']=-1;$script:registry['F0000101_4']=0;Assert ((Budget) -eq 'configured') 'Config failed';$p=$dstPath+'.ymcc-sensor-groups-original.json';$doc=ConvertFrom-Json ([IO.File]::ReadAllText($p));Assert ($doc.values.F0000101_0.Value -eq 1 -and $doc.values.F0000101_2.Value -eq -1 -and -not $doc.values.F0000101_1.Exists) 'Original states lost';Assert (@($doc.values.PSObject.Properties).Count -eq 32 -and -not $doc.values.F0000302_0) 'Legacy original receipt format changed';Assert (([IO.FileInfo]$p).Length -le 16384) 'Unbounded receipt';$original=& $script:ProductionHash $p;$script:registry['F0000101_2']=5;Assert ((Budget) -eq 'configured') 'Second config failed';Assert ((& $script:ProductionHash $p) -eq $original) 'Original overwritten';$last=ConvertFrom-Json ([IO.File]::ReadAllText($dstPath+'.ymcc-sensor-groups-last.json'));Assert ($last.values.F0000101_2.Value -eq 5) 'Last snapshot stale' }
 Test-Case 'disk-only legacy original backup is preserved while newly managed C-state originals are captured' { $state.Running.Clear();$p=$dstPath+'.ymcc-sensor-groups-original.json';$script:registry['F0000101_0']=1;$diskGroups=@($script:expectedGroups|Where-Object{$_ -clike 'F0000101_*'});Save-LegacySensorReceipt 'original' $diskGroups;Save-LegacySensorReceipt 'last' $diskGroups;$old=& $script:ProductionHash $p;$script:registry['F0000302_0']=1;$script:registry['F0000302_7']=-1;Assert ((Budget) -eq 'configured') 'Extended policy failed';Assert ((& $script:ProductionHash $p) -eq $old) 'Disk-only original rewritten';$cpu=ConvertFrom-Json ([IO.File]::ReadAllText($dstPath+'.ymcc-sensor-groups-cstate-original.json'));Assert ($cpu.values.F0000302_0.Value -eq 1 -and $cpu.values.F0000302_7.Value -eq -1 -and -not $cpu.values.F0000302_1.Exists) 'New family originals lost';$cpuHash=& $script:ProductionHash ($dstPath+'.ymcc-sensor-groups-cstate-original.json');$script:registry['F0000302_0']=5;Assert ((Budget) -eq 'configured') 'Later repair failed';Assert ((& $script:ProductionHash ($dstPath+'.ymcc-sensor-groups-cstate-original.json')) -eq $cpuHash) 'C-state first state overwritten' }
 Test-Case 'existing disk policy writes only newly managed C-state groups' { $state.Running.Clear();for($i=0;$i -lt 32;$i++){$script:registry['F0000101_'+$i]=0};$script:registry['F00F5000_0']=0;Assert ((Budget) -eq 'configured') 'New family not configured';Assert ($script:writes -eq 32) 'Already managed disk groups rewritten';foreach($g in $script:writeGroups){Assert ($g -clike 'F0000302_*') 'Unexpected family write'} }
 Test-Case 'failure inside C-state family rolls back earlier disk and C-state writes' { $state.Running.Clear();$script:registry['F0000101_0']=1;$script:registry['F0000302_0']=-1;$script:writeFailure=34;$old=Registry-Text;Assert ((Budget) -eq 'unconfirmed') 'Second-family failure accepted';Assert ((Registry-Text) -eq $old) 'Cross-family rollback lost original values' }
 Test-Case 'new family original backup failure prevents every registry mutation' { $state.Running.Clear();$p=$dstPath+'.ymcc-sensor-groups-cstate-original.json';[void][IO.Directory]::CreateDirectory($p);try{Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'New family backup error ignored';Assert ($script:writes -eq 0) 'Registry mutated before all originals secured'}finally{[IO.Directory]::Delete($p)} }
 Test-Case 'existing 64-group policy configures only the single RTSS mirror' { $state.Running.Clear();foreach($g in $script:expectedGroups){if($g -cne 'F00F5000_0'){$script:registry[$g]=0}};Assert ((Budget) -eq 'configured') 'Mirror upgrade missed';Assert ($script:writes -eq 1 -and $script:writeGroups[0] -ceq 'F00F5000_0') 'Existing groups rewritten';Assert ($script:registry['F00F5000_0'] -eq 0) 'Mirror not disabled' }
 Test-Case 'mirror original keeps exactly the first real state and last receipt includes all 65 identities' { $state.Running.Clear();$script:registry['F00F5000_0']=-1;Assert ((Budget) -eq 'configured') 'Mirror failed';$p=$dstPath+'.ymcc-sensor-groups-rtss-original.json';$doc=ConvertFrom-Json ([IO.File]::ReadAllText($p));Assert (@($doc.values.PSObject.Properties).Count -eq 1 -and $doc.values.F00F5000_0.Exists -and $doc.values.F00F5000_0.Value -eq -1) 'Mirror first state lost';Assert (([IO.FileInfo]$p).Length -le 16384) 'Mirror receipt unbounded';$first=& $script:ProductionHash $p;$script:registry['F00F5000_0']=5;Assert ((Budget) -eq 'configured') 'Mirror repair failed';Assert ((& $script:ProductionHash $p) -eq $first) 'Mirror original overwritten';$last=ConvertFrom-Json ([IO.File]::ReadAllText($dstPath+'.ymcc-sensor-groups-last.json'));Assert (@($last.values.PSObject.Properties).Count -eq 65 -and $last.values.F00F5000_0.Value -eq 5) 'Complete transaction state missing' }
 Test-Case 'mirror upgrade preserves both earlier original receipts byte exactly' { $state.Running.Clear();$disk=$dstPath+'.ymcc-sensor-groups-original.json';$cpu=$dstPath+'.ymcc-sensor-groups-cstate-original.json';Save-LegacySensorReceipt 'original' @($script:expectedGroups|Where-Object{$_ -clike 'F0000101_*'});Save-LegacySensorReceipt 'cstate-original' @($script:expectedGroups|Where-Object{$_ -clike 'F0000302_*'});Save-LegacySensorReceipt 'last' @($script:expectedGroups|Where-Object{$_ -cne 'F00F5000_0'});$d=& $script:ProductionHash $disk;$c=& $script:ProductionHash $cpu;Assert ((Budget) -eq 'configured') 'Upgrade failed';Assert ((& $script:ProductionHash $disk) -eq $d -and (& $script:ProductionHash $cpu) -eq $c) 'Earlier original receipt changed' }
 Test-Case 'mirror original backup failure prevents writes to any family' { $state.Running.Clear();$p=$dstPath+'.ymcc-sensor-groups-rtss-original.json';[void][IO.Directory]::CreateDirectory($p);try{Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Mirror backup failure ignored';Assert ($script:writes -eq 0) 'Writes preceded mirror backup'}finally{[IO.Directory]::Delete($p)} }
 Test-Case 'failure at the last mirror write rolls back every earlier family' { $state.Running.Clear();$script:registry['F0000101_0']=1;$script:registry['F0000302_0']=-1;$script:registry['F00F5000_0']=7;$script:writeAfterFailure=65;$old=Registry-Text;Assert ((Budget) -eq 'unconfirmed') 'Last family failure accepted';Assert ((Registry-Text) -eq $old) 'All-family original state lost' }
 Test-Case 'non-managed Presented FPS and GPU groups survive the mirror policy' { $state.Running.Clear();$script:registry['F0000FF0_0']=1;$script:registry['F0000400_0']=1;Assert ((Budget) -eq 'configured') 'Config failed';Assert ($script:registry['F0000FF0_0'] -eq 1 -and $script:registry['F0000400_0'] -eq 1) 'Required data source disabled';Assert ($script:writes -eq 65) 'Unexpected group writes' }
 Test-Case 'unexpected registry type is rejected before backups or writes' { $state.Running.Clear();$script:readFailure=5;Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Bad kind not rejected';Assert ($script:writes -eq 0 -and -not [IO.File]::Exists($dstPath+'.ymcc-sensor-groups-last.json')) 'Failure mutated state' }
 Test-Case 'backup failure cannot mutate registry values' { $state.Running.Clear();$p=$dstPath+'.ymcc-sensor-groups-original.json';[void][IO.Directory]::CreateDirectory($p);try{Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Backup failure not rejected';Assert ($script:writes -eq 0) 'Writes preceded backup'}finally{[IO.Directory]::Delete($p)} }
 Test-Case 'write access denial rolls back prior writes and exact absent states' { $state.Running.Clear();$script:registry['F0000101_0']=1;$script:registry['F0000101_1']=-1;$script:writeFailure=4;$old=Registry-Text;Assert ((Budget) -eq 'unconfirmed') 'Denied write accepted';Assert ((Registry-Text) -eq $old) 'Original values not restored' }
 Test-Case 'exception after a successful write restores that current group as well' { $state.Running.Clear();$script:registry['F0000101_0']=1;$script:writeAfterFailure=3;$old=Registry-Text;Assert ((Budget) -eq 'unconfirmed') 'Partial write accepted';Assert ((Registry-Text) -eq $old) 'Current partial value not restored' }
 Test-Case 'concurrent edits before a write survive while earlier managed writes roll back' { $state.Running.Clear();$script:raceRead=70;Assert ((Budget) -eq 'unconfirmed') 'Concurrent edit accepted';Assert ($script:registry.Count -eq 1 -and @($script:registry.Values)[0] -eq 7) 'Concurrent data clobbered' }
 Test-Case 'a post-write concurrent value is preserved instead of falsely marked verified' { $state.Running.Clear();$script:corruptWrite=3;Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Wrong readback accepted';Assert ($script:registry.Count -eq 1 -and @($script:registry.Values)[0] -eq 7) 'Concurrent preference overwritten by rollback' }
 Test-Case 'a live producer prevents all new sensor mutations' { Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Live producer accepted';Assert ($script:writes -eq 0) 'Live producer modified' }
 Test-Case 'producer appearing mid-transaction stops further writes and defers rollback' { $state.Running.Clear();$script:spawnAtWrite=1;Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'New live process accepted';Assert ($script:writes -eq 1) 'Continued writes with live process' }
 Test-Case 'malformed original receipt blocks sensor writes and preserves its bytes' {
  $state.Running.Clear()
  $receiptPath=$dstPath+'.ymcc-sensor-groups-original.json'
  $malformed='legacy-disk-original'
  [IO.File]::WriteAllText($receiptPath,$malformed)
  Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Malformed receipt accepted'
  Assert ($script:reads -eq 0 -and $script:writes -eq 0) 'Registry accessed before receipt validation'
  Assert ([IO.File]::ReadAllText($receiptPath) -ceq $malformed) 'Malformed receipt changed'
  Assert (-not [IO.File]::Exists($dstPath+'.ymcc-sensor-groups-last.json')) 'Unexpected last receipt'
 }
 Test-Case 'pending rollback restores the original value before a new transaction' {
  $state.Running.Clear()
  $group=$script:expectedGroups[0]
  $script:registry[$group]=7
  $script:spawnAtWrite=1
  Assert ((Budget) -eq 'unconfirmed-rollback-deferred') 'Producer race did not defer rollback'
  $receiptPath=$dstPath+'.ymcc-sensor-groups-last.json'
  $pending=Read-HWiNFOSensorReceipt $receiptPath
  Assert ($pending.phase -ceq 'rollback-pending' -and $pending.values.$group.Value -eq 7) 'Pending receipt lost the original value'
  $state.Running.Clear()
  $script:spawnAtWrite=0
  $script:writeFailure=3
  Assert ((Budget) -eq 'unconfirmed') 'New transaction did not roll back'
  $closed=Read-HWiNFOSensorReceipt $receiptPath
  Assert ($closed.phase -ceq 'rolled-back' -and $script:registry[$group] -eq 7) 'Recovery left the old managed value in place'
  Assert ($script:writes -eq 3) 'Recovery did not restore the pending value before attempting the new write'
 }
 Test-Case 'a healthy start bypasses image hashing and sensor configuration' { $script:Mode='start';$state.Healthy=$true;Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Healthy start failed';Assert ($script:imageChecks -eq 0 -and $script:reads -eq 0 -and $script:writes -eq 0) 'Healthy start performs upstream work' }
 Test-Case 'actual full recovery configures groups only after stop and preserves hardware-only policy' { Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Recovery failed';Assert ($script:writes -eq 65 -and $state.LaunchCount -eq 1) 'Group policy not integrated';$values=@{};foreach($e in (Get-HWiNFOIniEntries (Read-HWiNFOIni $dstPath))){$values[$e.Section+'/'+$e.Key]=$e.Value};Assert ($values['Settings/PresentMon'] -eq '0' -and $values['Settings/NvClockMeasuring'] -eq '0') 'Required source configuration lost' }
 Test-Case 'optional sensor failure returns 16 after required producer and FPS recovery' {
  $script:readFailure=3
  Assert ((Invoke-HWiNFORecoveryEntry) -eq 16) 'Unconfirmed budget did not return 16'
  Assert ($state.LaunchCount -eq 1 -and $script:writes -eq 0) 'Required producer missing or sensor state changed'
  $fps=@(Get-HWiNFOIniEntries (Read-HWiNFOIni $dstPath) | Where-Object {$_.Section -ieq 'Settings' -and $_.Key -ieq 'PresentMon'})
  Assert ($fps.Count -eq 1 -and $fps[0].Value -eq '0') 'Hardware-only policy setting missing'
 }
 Test-Case 'producer race in the budget still triggers the existing duplicate-launch refusal' { $script:spawnAtWrite=1;Assert ((Invoke-HWiNFORecoveryEntry) -eq 4) 'Race not detected';Assert ($state.LaunchCount -eq 0) 'Duplicate process launched' }
 foreach($group in @('F0000100_0','F0000101_32','F0000101_-1','F0000101_00','F0000101_1\Temp1','F0000FF0_0','F0000400_0','f0000101_0','..','C:\Windows','F0000101_0;bad','F0000301_0','F0000300_0','F0000302_32','F0000302_-1','F0000302_00','F0000302_1\Temp1','F00F5000_1','F00F5000_31','F00F5000_00','F00F5000_-1','F00F5000_0\Child','f00f5000_0','F00F5001_0')) { Test-Case ('actual registry adapters reject non-approved identity '+$group) { $ok=$false;try{& $script:actualReadState $group}catch{$ok=$true};Assert $ok 'Read accepted invalid identity';$ok=$false;try{& $script:actualWriteState $group ([pscustomobject]@{Exists=$true;Value=0})}catch{$ok=$true};Assert $ok 'Write accepted invalid identity' } }
 [ordered]@{ok=$true;checks=$script:passed;cases=@($names.ToArray());realRegistryWrites=$false;realHWiNFOChanges=$false;hardwareReads=$false} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath '__RESULT__' -Encoding UTF8
`;
const file=out+'/disk-group-fixtures.ps1',source=(process.env.YMCC_HWINFO_SENSOR_SCRIPT||root+'/PowerControl/YeManHWiNFO.ps1');
fs.writeFileSync(file,'\uFEFF'+prefix+'\n'+tests.replaceAll('${bt}',bt).replaceAll('__IMAGE_FIXTURE__',fixture).replace('__RESULT__',out+'/DISK-GROUP-RESULT.json')+'\n'+base.slice(end));
const run=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,'-RecoveryScript',source],{ env: childEnv,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:3e6});fs.writeFileSync(out+'/DISK-GROUP.log',(run.stdout||'')+(run.stderr||''));console.log(((run.stdout||'')+(run.stderr||'')).slice(-9000));assert.equal(run.status,0);
const result=JSON.parse(fs.readFileSync(out+'/DISK-GROUP-RESULT.json','utf8').replace(/^\uFEFF/,''));result.sourceSha256=crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');fs.writeFileSync(out+'/DISK-GROUP-RESULT.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({ok:true,checks:result.checks},null,2));
});
