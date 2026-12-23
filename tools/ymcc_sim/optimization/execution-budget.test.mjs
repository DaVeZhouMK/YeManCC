import nodeTest,{after} from 'node:test';
import crypto from 'node:crypto';
import {createRequire,syncBuiltinESMExports} from 'node:module';
import childProcess from 'node:child_process';
import {PassThrough,Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
const filterSpecified=process.env.YMCC_BUDGET_CASE_FILTER!==undefined;
const CaseFilter=filterSpecified?JSON.parse(process.env.YMCC_BUDGET_CASE_FILTER):null,availableCases=new Set(),selectedCases=[];
if(filterSpecified&&(!Array.isArray(CaseFilter)||!CaseFilter.length||CaseFilter.some(name=>typeof name!=='string')||new Set(CaseFilter).size!==CaseFilter.length))throw Error('BUDGET_CASE_FILTER_INVALID');
const test=(name,fn,directedOnly=false)=>{
 availableCases.add(name);
 if(CaseFilter===null){if(!directedOnly)return nodeTest(name,context=>{prepareControlFixture();return fn(context);});}
 else if(CaseFilter.includes(name))selectedCases.push({name,fn});
};
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {runWithWallBudget,validateWallBudget,readBudgetWorker,validateLegacyRequest,readLegacyRequest} from './execution-budget.mjs';
import {executeAdapter,runAdapters,runProcess,verdictFor} from '../global/runner.mjs';
import {createFixtureCaseScratch} from '../../boot_modes_fixture/harness.mjs';
const repo=path.resolve(import.meta.dirname,'../../..'),core=path.resolve(process.env.YMCC_SIM_CORE_ROOT??'G:/YeManCC-Work/Testing/YMCC');
const root=path.resolve(process.env.YMCC_BUDGET_TEST_ROOT??path.join(core,'Evidence/Build/execution-budget-tests'));
const inside=(parent,file)=>{const relative=path.relative(parent,file);return relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);};
let own,worker;
function prepareControlFixture(){
 if(worker)return;
 const realCore=fs.realpathSync(core);
 if(!inside(realCore,root))throw Error('BUDGET_TEST_ROOT_OUTSIDE_CORE');
 let rootAncestor=root;while(!fs.existsSync(rootAncestor))rootAncestor=path.dirname(rootAncestor);
 const realAncestor=fs.realpathSync(rootAncestor);
 if(path.relative(realCore,realAncestor)!==''&&!inside(realCore,realAncestor))throw Error('BUDGET_TEST_ROOT_ESCAPE');
 fs.mkdirSync(root,{recursive:true});if(!inside(realCore,fs.realpathSync(root)))throw Error('BUDGET_TEST_ROOT_ESCAPE');
 const owned=fs.mkdtempSync(path.join(root,'owned-')),entry=path.join(owned,'synthetic-worker.mjs');
 // An inert owned child and descendant, not a product or a formal acceptance result.
 fs.writeFileSync(entry,`import fs from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';
const ctx=JSON.parse(fs.readFileSync(process.argv[3],'utf8')),mode=ctx.args[0];
if(mode==='hang'){const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true});fs.writeFileSync(path.join(ctx.runDir,'owned-descendant.json'),JSON.stringify({pid:child.pid}));setInterval(()=>{},1000);}
else{
 if(mode==='exit-with-descendant'){const child=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{detached:true,stdio:'ignore',windowsHide:true});fs.writeFileSync(path.join(ctx.runDir,'owned-descendant.json'),JSON.stringify({pid:child.pid}));child.unref();}
 if(mode==='drift')fs.appendFileSync(process.argv[1],'\\n// changed after launch\\n');
 if(mode==='receipt-job-publish-failure')fs.mkdirSync(path.join(ctx.runDir,'owned-job.json'));
 const result={schemaVersion:1,status:mode==='blocked'?'INCOMPLETE':'PASS_SELECTED_SCOPE',runDir:ctx.runDir,summary:{selected:1,executedThisRun:mode==='blocked'?0:1,actualPassedThisRun:mode==='blocked'?0:1}};
 const reports={'fail-zero':'FAIL','timeout-zero':'TIMEOUT','incomplete-zero':'INCOMPLETE','blocked-zero':'BLOCKED','not-run-zero':'NOT_RUN_BUSY'};
 if(reports[mode]){result.status=reports[mode];result.summary.actualPassedThisRun=0;}
 if(mode==='empty-bug-plan'){result.status='NOT_RUN_NO_RELEASE_BUGS';result.noTestsExecuted=true;result.summary={selected:0,executedThisRun:0,actualPassedThisRun:0};}
 if(mode==='missing-schema')delete result.schemaVersion;
 if(mode==='bad-schema')result.schemaVersion=2;
 if(mode==='nonstring-status')result.status=7;
 if(mode==='unknown-status')result.status='UNRECOGNIZED_SUCCESS';
 if(mode==='bad-summary')result.summary.actualPassedThisRun=-1;
 if(mode==='foreign-result')result.runDir=path.dirname(ctx.runDir);
 const planModes=['missing-with-run-plan','broken-with-plan','plan-only','selected-plan','bad-plan-schema','legacy-header-plan','legacy-selected-plan','modeless-run-plan','conflicting-plan'];
 if(mode==='cached'){result.status='COMPLETE_WITH_CACHED_REFERENCES';result.summary={selected:1,executedThisRun:0,actualPassedThisRun:0,cachedReferences:1};result.rows=[{id:'inert',status:'CACHED_REFERENCE',executedThisRun:false,actualPassedThisRun:false}];}
 if(mode.startsWith('delegated')){result.status='EXPLICIT_FULL_DELEGATED';result.exitCode=mode==='delegated-failure'?2:mode==='delegated-mismatch'?2:0;result.fullProductAcceptance=false;delete result.summary;delete result.runDir;}
 if(planModes.includes(mode))fs.writeFileSync(path.join(ctx.runDir,'plan.json'),JSON.stringify({schemaVersion:mode==='bad-plan-schema'?2:1,...(mode==='plan-only'?{status:'PLAN_ONLY',executedThisRun:0}:{mode:mode==='missing-with-run-plan'?'run':'plan',noTestsExecuted:true,tests:[]})}));
 if(mode==='legacy-header-plan')fs.writeFileSync(path.join(ctx.runDir,'plan.json'),JSON.stringify({schemaVersion:1,status:'PLAN_ONLY'}));
 if(mode==='legacy-selected-plan'||mode==='modeless-run-plan')fs.writeFileSync(path.join(ctx.runDir,'plan.json'),JSON.stringify({schemaVersion:1,noTestsExecuted:true,tests:[{id:'inert'}]}));
 if(mode==='conflicting-plan')fs.writeFileSync(path.join(ctx.runDir,'plan.json'),JSON.stringify({schemaVersion:1,status:'FAIL',mode:'plan',noTestsExecuted:true,tests:[]}));
 if(mode==='broken-with-plan')fs.writeFileSync(path.join(ctx.runDir,'result.json'),'{broken');
 else if(!['missing-result',...planModes].includes(mode))fs.writeFileSync(path.join(ctx.runDir,'result.json'),JSON.stringify(result));
 process.exitCode=mode==='blocked'?10:mode==='bad-exit'||mode==='delegated-failure'?2:0;
}`);
 own=owned;worker=entry;
}
const run=(mode,budgetMs=10000)=>runWithWallBudget([mode,...(mode==='modeless-run-plan'?['--mode','run']:[])],{repoRoot:repo,coreRoot:core,workerEntry:worker,budgetMs,outDir:own});
if(!filterSpecified&&process.platform==='win32'&&!process.env.YMCC_SIM_CORE_ROOT)nodeTest('managed cache identity binds configuration but not the allocated run name',async()=>{
 const {parseOptions,selectCases,fingerprintSelectedCase}=await import('./cli.mjs');
 const options=parseOptions(['--mode','run','--test','steam.contact-source']);
 const {adapters:[adapter]}=await selectCases(options);
 const runs=path.join(core,'Evidence/Build/Sim/Runs');
 const saved=new Map(['YMCC_SIM_MANAGED_RUN','YMCC_SIM_IDENTITY_CONTROL'].map(k=>[k,process.env[k]]));
 const fingerprint=(dir,run=dir)=>{
  process.env.YMCC_SIM_MANAGED_RUN=path.join(runs,dir);
  const value=fingerprintSelectedCase(adapter,null,options,null,path.join(runs,run,'child'));
  return value.manifest.options.environmentIdentity;
 };
 try{
  const current=fingerprint('original');
  assert.equal(fingerprint('next'),current);
  assert.notEqual(fingerprint('other','next'),current);
  assert.notEqual(fingerprint('../other'),current);
  process.env.YMCC_SIM_IDENTITY_CONTROL=crypto.randomUUID();
  assert.notEqual(fingerprint('next'),current);
 }finally{
  for(const [key,value] of saved)if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});
if(!filterSpecified&&process.platform==='win32')nodeTest('scratch profile admission reserves the complete selected entry budget',()=>{
 const script=String.raw`
  $ErrorActionPreference='Stop'
  . ./tools/ymcc_sim/optimization/fixture-storage.ps1
  $limits=Get-FixtureStoragePolicy
  function Get-FixtureStoragePolicy { $limits }
  function Measure-FixtureTree {param($Path,$MaxEntries,[switch]$Details)
   [pscustomobject]@{entries=$simEntries;bytes=$simBytes;truncated=$false}
  }
  foreach($case in @(@('boot',512),@('committed-delivery',256),@('browser',2048),@('monitor-native',128),@('monitor-report',2),@('hud-module',8),@('standalone-output',4096),@('native-scratch',2048),@('plan',128),@('snapshot',2),@('default',10000))){
   $simEntries=$limits.maxEntries-$case[1]-3
   $simBytes=0L
   $fit=Get-FixtureStorageStatus -ScratchProfile $case[0]
   if(!$fit.canReserveRun -or $fit.policy.runEntries -ne $case[1] -or $limits.runEntries -ne 10000){throw 'exact entry boundary'}
   $simEntries++
   if((Get-FixtureStorageStatus -ScratchProfile $case[0]).blockedBy -ne 'TOTAL_ENTRIES'){throw 'entry overflow'}
   $simEntries=0
   $expectedBytes=if($case[0] -eq 'snapshot'){16MB}elseif($case[0] -eq 'monitor-native'){128MB}elseif($case[0] -eq 'monitor-report'){1MB}elseif($case[0] -eq 'hud-module'){24MB}elseif($case[0] -eq 'native-scratch'){512MB}elseif($case[0] -eq 'plan'){64MB}else{$limits.runBytes}
   if($fit.policy.runBytes -ne $expectedBytes){throw 'wrong byte reservation'}
   $simBytes=$limits.maxBytes-$expectedBytes+1
   if((Get-FixtureStorageStatus -ScratchProfile $case[0]).blockedBy -ne 'TOTAL_BYTES'){throw 'byte overflow'}
  }
 `;
 const result=childProcess.spawnSync('G:/YeManCC-Work/Environment/Toolchains/PowerShell/7.4.6/pwsh.exe',
  ['-NoProfile','-NonInteractive','-Command',script],{cwd:repo,encoding:'utf8',windowsHide:true,timeout:15000,
   env:{...process.env,PSModuleAnalysisCachePath:'NUL',POWERSHELL_TELEMETRY_OPTOUT:'1'}});
 assert.equal(result.status,0,result.stderr);
});
if(!filterSpecified&&process.platform==='win32'&&!process.env.YMCC_SIM_CORE_ROOT)nodeTest('managed fixture storage rejects overflow, redirection and reuse without touching history',()=>{
 const scratch=createFixtureCaseScratch();
 try{
  const script=String.raw`
   $ErrorActionPreference='Stop'
   . ./tools/ymcc_sim/optimization/fixture-storage.ps1
   $limits=Get-FixtureStoragePolicy
   $limits.root=Join-Path $env:TEMP 'Sim'
   $limits.runBytes=16
   $limits.maxBytes=32
   $limits.runEntries=4
   $limits.maxEntries=16
   function Get-FixtureStoragePolicy { $limits }
   function Get-FixtureWriterMutexName { 'Local\YMCC-Storage-Test-'+$PID }
   function Need($ok,$message){if(!$ok){throw $message}}
   function Reject([scriptblock]$op,$reason){
    try{& $op}catch{if($_.Exception.Message -like "*$reason*"){return};throw}
    throw "Unexpected admission: $reason"
   }
   $runDir=Join-Path $limits.root 'Runs\new'
   $bytes=Join-Path $runDir 'raw'
   $empty=Get-FixtureStorageStatus -Details
   Need ($empty.capacity.smallRuns.plan.entryLimit -eq 4 -and $empty.capacity.smallRuns.snapshot.entryLimit -eq 2) 'small run summary did not respect policy'
   Need ($empty.capacity.smallRuns.plan.entryMargin -eq 9 -and $empty.capacity.smallRuns.browser.entryMargin -eq 8) 'wrong lock reservation'
   Need ($empty.canReserveRun -and $empty.canStartWriter -and !(Test-Path $limits.root)) 'empty writer status or unexpected files'
   Need ($empty.writerMutex -eq 'absent' -and $empty.standaloneWriter -eq 'absent' -and !$empty.usage.largestFiles.Count) 'unexpected idle state'
   $absent=Get-FixtureNativeToolchain $env:TEMP
   Need ($absent.missingOrRedirected.Count -eq 4 -and !(Test-Path $absent.selected)) 'missing SDK probe wrote files'
   foreach($part in $absent.missingOrRedirected){
    $inputFile=Join-Path $absent.selected $part
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($inputFile))
    [IO.File]::WriteAllText($inputFile,'synthetic only')
   }
   $legacy=Get-FixtureNativeToolchain $env:TEMP
   Need ($legacy.usesLegacyLocation -and !$legacy.cleanupAllowed -and !$legacy.missingOrRedirected.Count) 'legacy SDK not protected'
   [void][IO.Directory]::CreateDirectory($legacy.preferred)
   $partial=Get-FixtureNativeToolchain $env:TEMP
   Need (!$partial.usesLegacyLocation -and $partial.missingOrRedirected.Count -eq 4) 'incomplete SDK mixed with legacy'
   [IO.Directory]::Delete($legacy.preferred,$false)
   $null=New-Item -ItemType Junction -Path $legacy.preferred -Target $legacy.selected
   try{Reject {Get-FixtureNativeToolchain $env:TEMP} 'UNSAFE_DIRECTORY'}
   finally{[IO.Directory]::Delete($legacy.preferred,$false)}
   $env:YMCC_SIM_MANAGED_RUN=$limits.root
   Reject {Get-FixtureScratchParent} 'INVALID_RUN'
   Remove-Item Env:YMCC_SIM_MANAGED_RUN
   Need ((Get-FixtureScratchParent) -eq (Join-Path $limits.root 'Temp')) 'scratch not managed'
   $marker=Join-Path $limits.root '.monitor-writer.lock'
   [IO.File]::WriteAllText($marker,'do not replace')
   try{
    $busy=Get-FixtureStorageStatus -Details
    Need ($busy.capacity.smallRuns.plan.blockedBy -eq 'BUSY') 'small plan ignored standalone marker'
    Need ($busy.standaloneWriter -eq 'present' -and $busy.canReserveRun -and !$busy.canStartWriter) 'marker not visible'
    Reject {Invoke-FixtureStorageRun $runDir {throw 'ran'}} 'FIXTURE_STORAGE_BUSY'
    Need (!(Test-Path $runDir) -and [IO.File]::ReadAllText($marker) -eq 'do not replace') 'pre-existing lock or output changed'
   }finally{[IO.File]::Delete($marker)}
   Invoke-FixtureStorageRun $runDir {
    $busy=Get-FixtureStorageStatus -Details
    Need ($busy.writerMutex -eq 'present' -and !$busy.canStartWriter) 'writer not visible'
    [IO.File]::WriteAllBytes($bytes,[byte[]]::new(16))
   }
   Need ((Get-FixtureStorageStatus -Details).writerMutex -eq 'absent') 'writer not released'
   $env:YMCC_SIM_MANAGED_RUN=$runDir
   Need ((Get-FixtureScratchParent) -eq $runDir) 'nested scratch left run'
   Remove-Item Env:YMCC_SIM_MANAGED_RUN
   Need ((Get-FixtureStorageStatus).canReserveRun) 'exact limit rejected'
   Assert-FixtureRunBudget $runDir -SourceSnapshot
   Assert-FixtureRunBudget $runDir -PlanOnly
   Reject {Assert-FixtureRunBudget $runDir -SourceSnapshot -PlanOnly} 'PROFILE_CONFLICT'
   Reject {Invoke-FixtureStorageRun (Join-Path $limits.root 'Runs\Snapshot-Conflict') {throw 'ran'} -SourceSnapshot -PlanOnly} 'PROFILE_CONFLICT'
   $second=Join-Path $runDir 'second'
   [IO.File]::WriteAllText($second,'')
   try{Reject {Assert-FixtureRunBudget $runDir -SourceSnapshot} 'RUN_ENTRIES'}
   finally{[IO.File]::Delete($second)}
   Need ($limits.runEntries -eq 4 -and $limits.runBytes -eq 16) 'snapshot changed default policy'
   Reject {Invoke-FixtureStorageRun $runDir {throw 'ran'}} 'exists'
   [IO.File]::AppendAllText($bytes,'x')
   Reject {Assert-FixtureRunBudget $runDir} 'RUN_BYTES'
   Reject {Assert-FixtureRunBudget $runDir -SourceSnapshot} 'RUN_BYTES'
   Reject {Assert-FixtureRunBudget $runDir -PlanOnly} 'RUN_BYTES'
   Reject {Invoke-FixtureStorageRun (Join-Path $limits.root 'Runs\blocked') {throw 'ran'}} 'TOTAL_BYTES'
   Need ((Get-Item $bytes).Length -eq 17) 'history changed'
   $limits.maxBytes=100
   $limits.runBytes=32
   foreach($n in 1..3){[IO.File]::WriteAllText((Join-Path $runDir $n),'')}
   Reject {Assert-FixtureRunBudget $runDir} 'RUN_ENTRIES'
   Reject {Assert-FixtureRunBudget $runDir -PlanOnly} 'RUN_ENTRIES'
   $limits.maxEntries=8
   Need ((Get-FixtureStorageStatus).blockedBy -eq 'TOTAL_ENTRIES') 'entry admission'
   $limits.maxEntries=32
   $limits.minimumFreeBytes=100TB
   $low=Get-FixtureStorageStatus -CheckWriters
   Need ($low.blockedBy -eq 'FREE_SPACE' -and !$low.canStartWriter) 'free space admission'
   $limits.minimumFreeBytes=0
   $temp=Join-Path $limits.root 'Temp'
   [IO.Directory]::Delete($temp,$false)
   $null=New-Item -ItemType Junction -Path $temp -Target $runDir
   try{Reject {Get-FixtureStorageStatus} 'UNSAFE_DIRECTORY'}
   finally{[IO.Directory]::Delete($temp,$false)}
   Invoke-FixtureStorageRun (Join-Path $limits.root 'Runs\fresh') {}
   Need ((Test-Path $temp) -and (Get-Item $bytes).Length -eq 17) 'missing temp recovery'
   foreach($i in 1..6){
    $extra=[IO.Directory]::CreateDirectory((Join-Path $limits.root "Runs\sample$i"))
    [IO.File]::WriteAllBytes((Join-Path $extra.FullName 'raw'),[byte[]]::new($i))
   }
   $alias=Join-Path $temp 'external'
   $null=New-Item -ItemType Junction -Path $alias -Target $runDir
   try{
    $snapshot=Get-FixtureStorageStatus -Details
    $details=$snapshot.usage
    Need ($details.bytes -eq 38 -and $details.byArea.Runs.bytes -eq 38 -and $details.files -eq 10) 'incorrect area totals'
    Need ($details.skippedLinks -eq 1 -and $details.byArea.Temp.bytes -eq 0) 'junction counted twice'
    Need ($details.byType.Other.bytes -eq 38 -and $details.byType.Other.files -eq 10) 'extensionless files or junction accounting'
    Need ($details.tempDirectoryCount -eq 0 -and !$details.largestTemp.Count) 'junction counted as temporary directory'
    Need ($details.runCount -eq 7 -and ($details.largestRuns.bytes -join ',') -eq '17,6,5,4,3') 'run breakdown ordering'
    Need (($details.largestFiles.bytes -join ',') -eq '17,6,5,4,3' -and $details.largestFiles[0].path -eq 'Runs\new\raw') 'bounded file listing'
    Need ($snapshot.capacity.remainingEntries -eq 32-$details.entries) 'incorrect headroom'
    Need ($snapshot.capacity.requiredEntriesForRun -eq 7 -and $snapshot.capacity.entryMargin -eq 32-$details.entries-7) 'incorrect entry reservation'
    Need ($details.entries -eq ($details.byArea.Values | Measure-Object entries -Sum).Sum) 'entry totals differ'
    Need ((Measure-FixtureTree $limits.root 3 -Details).truncated) 'missing capped scan flag'
    $oldBytes=$limits.maxBytes
    $limits.maxBytes=$details.bytes+$limits.runBytes
    $limits.maxEntries=$details.entries+7
    $exact=Get-FixtureStorageStatus -Details
    Need ($exact.capacity.entryMargin -eq 0 -and $exact.canReserveRun) 'exact reservation must fit'
    $limits.maxEntries--
    $short=Get-FixtureStorageStatus -Details
    Need ($short.capacity.entryMargin -eq -1 -and $short.blockedBy -eq 'TOTAL_ENTRIES') 'missing entry not reported'
    $limits.maxBytes=$oldBytes
    $limits.maxEntries=3
    $limited=Get-FixtureStorageStatus -Details
    Need (!$limited.canReserveRun -and $null -eq $limited.capacity.remainingMiB -and $limited.capacity.remainingEntries -eq 0) 'truncated scan reported capacity'
    Need ($null -eq $limited.capacity.entryMargin) 'truncated scan reported exact entry margin'
    $limits.maxEntries=32
   }finally{[IO.Directory]::Delete($alias,$false)}
   $limits.maxEntries=64
   foreach($i in 1..6){
    $nested=[IO.Directory]::CreateDirectory((Join-Path $temp "sample$i\nested"))
    [IO.File]::WriteAllBytes((Join-Path $nested.FullName 'raw'),[byte[]]::new(2*$i))
   }
   $details=(Get-FixtureStorageStatus -Details).usage
   Need ($details.tempDirectoryCount -eq 6 -and ($details.largestTemp.bytes -join ',') -eq '12,10,8,6,4') 'temp breakdown ordering'
   Need ($details.byArea.Temp.bytes -eq 42 -and $details.largestTemp[0].entries -eq 3 -and $details.largestTemp[0].files -eq 1) 'nested temp accounting'
   Need ($details.mostEntriesTemp.Count -eq 5 -and $details.mostEntriesTemp[0].name -eq 'sample1') 'entry ranking tie break'
   $family=$details.mostEntriesRepeatedPrefixes | Where-Object prefix -eq 'Temp/sample'
   Need ($family.directories -eq 6 -and $family.entries -eq 18 -and $family.files -eq 6 -and $family.bytes -eq 42) 'numbered temp family'
   Need ($details.bytes -eq 80 -and ($details.largestRuns.bytes -join ',') -eq '17,6,5,4,3') 'same name in Runs and Temp merged'
   [IO.File]::WriteAllBytes((Join-Path $temp 'sample1\nested\check.OBJ'),[byte[]]::new(11))
   [IO.File]::WriteAllBytes((Join-Path $runDir 'check.obj'),[byte[]]::new(7))
   [IO.File]::WriteAllBytes((Join-Path $temp 'check.obj.log'),[byte[]]::new(4))
   [IO.File]::WriteAllBytes((Join-Path $limits.root 'Cache\test.json'),[byte[]]::new(3))
   $details=(Get-FixtureStorageStatus -Details).usage
   $objects=$details.byType.Objects
   Need ($objects.files -eq 2 -and $objects.bytes -eq 18 -and $objects.tempBytes -eq 11 -and $objects.runBytes -eq 7) 'object grouping or area split'
   Need ($details.mostEntriesTemp[0].entries -eq 4 -and $details.mostEntriesTemp[0].name -eq 'sample1') 'temp entry ranking'
   Need ($details.mostEntriesRuns.Count -eq 5 -and $details.mostEntriesRuns[0].name -eq 'new') 'run entry ranking'
   Need ($details.byType.Logs.bytes -eq 4 -and $details.byType.Reports.bytes -eq 3 -and !$details.byType.Reports.runBytes) 'suffix and cache grouping'
   Need ($details.byType.Count -eq 10 -and ($details.byType.Values | Measure-Object bytes -Sum).Sum -eq $details.bytes) 'bounded type totals'
   Need (($details.byType.Values | Measure-Object files -Sum).Sum -eq $details.files) 'type file count'
   Need (!(Measure-FixtureTree $limits.root 64).PSObject.Properties['byType']) 'details leaked into polling'
   Need ($details.repeatedTempNames.Count -eq 1 -and $details.repeatedTempNames[0].name -eq 'raw' -and $details.repeatedTempNames[0].files -eq 6 -and $details.repeatedTempNames[0].bytes -eq 42) 'same-name totals must exclude Runs and singletons'
   [IO.File]::WriteAllBytes((Join-Path $temp 'check.obj'),[byte[]]::new(40))
   $groups=(Get-FixtureStorageStatus -Details).usage.repeatedTempNames
   Need (($groups.bytes -join ',') -eq '51,42' -and $groups[0].files -eq 2) 'case folding and descending same-name totals'
   Need (!(Measure-FixtureTree $limits.root 64).PSObject.Properties['repeatedTempNames']) 'name grouping leaked into polling'
   Reject {Invoke-FixtureStorageRun (Join-Path $limits.root 'outside') {throw 'ran'}} 'INVALID_RUN'
   foreach($suffix in 'file1','browser12','web6','1','18'){
    [void][IO.Directory]::CreateDirectory((Join-Path $temp "Compact1219-$suffix"))
   }
   $variants=(Get-FixtureStorageStatus -Details).usage.mostEntriesRepeatedPrefixes | Where-Object prefix -eq 'Temp/Compact1219'
   Need ($variants.directories -eq 5 -and $variants.entries -eq 5 -and $variants.files -eq 0) 'numbered variants must share one family'
   foreach($suffix in 'file1','browser12','web6','1','18'){
    [IO.Directory]::Delete((Join-Path $temp "Compact1219-$suffix"),$false)
   }
   $limits.maxEntries=260
   $limits.maxBytes=1MB
   $store=[IO.Directory]::CreateDirectory((Join-Path $temp 'browser-failures'))
   [IO.File]::WriteAllBytes((Join-Path $store.FullName (('A'*64)+'.zip')),[byte[]]::new(17))
   $probe=Join-Path $store.FullName (('B'*64)+'.zip')
   [IO.File]::WriteAllBytes($probe,[byte[]]::new(0))
   Need ((Get-FixtureStorageStatus -Details).usage.browserRetention.blockedBy -eq 'BROWSER_FAILURE_INVALID_FILE') 'empty browser archive'
   [IO.File]::Delete($probe)
   foreach($family in 'browser','boot'){
    $prefix=if($family -eq 'browser'){'boot-file-ui-'}else{'hwinfo-boot-'}
    $dir=[IO.Directory]::CreateDirectory((Join-Path $temp ($prefix+'ABC123')))
    $legacy=Join-Path $dir.FullName 'FAILURE.ZIP'
    [IO.File]::WriteAllBytes($legacy,[byte[]]::new(0))
    $snapshot=Get-FixtureStorageStatus -Details
    Need ($snapshot.capacity.smallRuns[$family].blockedBy -eq ($family.ToUpperInvariant()+'_FAILURE_INVALID_FILE')) 'empty legacy archive'
    Need (!$snapshot.capacity.smallRuns.'monitor-native'.blockedBy) 'legacy archive affected native'
    [IO.File]::Delete($legacy)
    [IO.Directory]::Delete($dir.FullName,$false)
   }
   foreach($i in 1..62){[void][IO.Directory]::CreateDirectory((Join-Path $temp ('boot-file-ui-'+$i.ToString('D6'))))}
   $snapshot=Get-FixtureStorageStatus -Details
   Need ($snapshot.usage.browserRetention.bytes -eq 17 -and $snapshot.usage.browserRetention.archives -eq 1) 'browser archive accounting'
   Need ($snapshot.capacity.smallRuns.browser.remainingFailureSlots -eq 1 -and !$snapshot.capacity.smallRuns.browser.blockedBy) 'browser final slot'
   [IO.File]::WriteAllBytes((Join-Path $store.FullName (('B'*64)+'.zip')),[byte[]]::new(18))
   $snapshot=Get-FixtureStorageStatus -Details
   Need ($snapshot.capacity.smallRuns.browser.remainingFailureSlots -eq 0 -and $snapshot.capacity.smallRuns.browser.blockedBy -eq 'BROWSER_FAILURE_RUN_LIMIT') 'combined browser retention limit'
   Need (!$snapshot.capacity.smallRuns.boot.blockedBy -and $snapshot.usage.browserRetention.legacyRoots -eq 62) 'browser limit leaked to boot'
   foreach($i in 1..15){[void][IO.Directory]::CreateDirectory((Join-Path $temp ('hwinfo-boot-'+$i.ToString('D6'))))}
   $snapshot=Get-FixtureStorageStatus -Details
   Need ($snapshot.capacity.smallRuns.boot.remainingFailureSlots -eq 1 -and !$snapshot.capacity.smallRuns.boot.blockedBy) 'boot final slot'
   $last=[IO.Directory]::CreateDirectory((Join-Path $temp 'hwinfo-boot-000016'))
   [IO.File]::WriteAllBytes((Join-Path $last.FullName 'failure.zip'),[byte[]]::new(23))
   $snapshot=Get-FixtureStorageStatus -Details
   Need ($snapshot.usage.bootRetention.bytes -eq 23 -and $snapshot.usage.bootRetention.entries -eq 1) 'boot receipt usage'
   Need ($snapshot.capacity.smallRuns.boot.remainingFailureSlots -eq 0 -and $snapshot.capacity.smallRuns.boot.blockedBy -eq 'BOOT_FAILURE_RUN_LIMIT') 'boot retention limit'
   Need (!$snapshot.capacity.smallRuns.'monitor-native'.blockedBy) 'boot limit leaked to native monitor'
   `;
  const env={...process.env,TEMP:scratch.root,TMP:scratch.root,TMPDIR:scratch.root,PSModuleAnalysisCachePath:'NUL'};
  const probe=childProcess.spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',script],{cwd:repo,env,encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(probe.status,0,probe.error?.message??probe.stderr);
 }finally{scratch.remove();}
});
if(!filterSpecified)nodeTest('budget disk admission precedes every evidence directory write',async t=>{
 const stop=Error('controlled first directory write');
 const mkdir=t.mock.method(fs,'mkdirSync',()=>{throw stop;});
 const outDir=path.join(core,'Evidence','disk-admission-'+crypto.randomUUID());
 const options={repoRoot:repo,coreRoot:core,workerEntry:fileURLToPath(import.meta.url),budgetMs:10000,outDir};
 const blockBytes=4096n,minimumBlocks=768n*1024n*1024n/blockBytes;
 let blocks=minimumBlocks-1n;
 const stat=t.mock.method(fs,'statfsSync',(ancestor,opts)=>{
  assert.equal(ancestor,path.dirname(outDir));assert.equal(opts.bigint,true);
  return {bavail:blocks,bsize:blockBytes};
 });
 await assert.rejects(runWithWallBudget([],options),/BUDGET_INSUFFICIENT_DISK_SPACE: availableBytes=805302272, minimumBytes=805306368/);
 assert.equal(mkdir.mock.callCount(),0);
 blocks=minimumBlocks;
 await assert.rejects(runWithWallBudget([],options),error=>error===stop);
 assert.equal(mkdir.mock.callCount(),1);
 stat.mock.mockImplementation(()=>{throw Error('controlled volume query failure');});
 await assert.rejects(runWithWallBudget([],options),/controlled volume query failure/);
 assert.equal(mkdir.mock.callCount(),1);
 assert.equal(fs.existsSync(outDir),false);
});
if(!filterSpecified)nodeTest('case disk admission rechecks the same volume before the next case',async t=>{
 const stop=Error('controlled first case directory write');
 const mkdir=t.mock.method(fs,'mkdirSync',()=>{throw stop;});
 const runDir=path.join(core,'Evidence','case-disk-admission-'+crypto.randomUUID());
 let blocks=196608n;
 const stat=t.mock.method(fs,'statfsSync',(ancestor,options)=>{
  assert.equal(ancestor,path.dirname(runDir));assert.equal(options.bigint,true);
  return {bavail:blocks,bsize:4096n};
 });
 await assert.rejects(executeAdapter({id:'first'},{repoRoot:repo,runDir}),error=>error===stop);
 --blocks;
 await assert.rejects(executeAdapter({id:'second'},{repoRoot:repo,runDir}),/BUDGET_INSUFFICIENT_DISK_SPACE/);
 assert.equal(stat.mock.callCount(),2);
 assert.equal(mkdir.mock.callCount(),1);
 assert.equal(fs.existsSync(runDir),false);
});
if(!filterSpecified)nodeTest('batch disk admission refuses to claim a run without space',async t=>{
 const mkdir=t.mock.method(fs,'mkdirSync',()=>{});
 const write=t.mock.method(fs,'writeFileSync',()=>{});
 const stat=t.mock.method(fs,'statfsSync',()=>({bavail:196607n,bsize:4096n}));
 const runDir=path.join(core,'Evidence','batch-disk-admission-'+crypto.randomUUID());
 const adapter={id:'first',domain:'lifecycle',kind:'node',scope:'source-contract',path:'tools/ymcc_sim/global/runner.mjs',args:[],profiles:['desktop'],evidenceInputs:[],timeoutMs:1000,blockedReason:'inert synthetic control'};
 const events=[];
 const options={repoRoot:repo,runDir,onProgress:event=>events.push(event)};
 for(const reason of ['BUDGET_INSUFFICIENT_DISK_SPACE','BUDGET_EVIDENCE_VOLUME_UNAVAILABLE']){
  if(reason==='BUDGET_EVIDENCE_VOLUME_UNAVAILABLE')stat.mock.mockImplementation(()=>{throw Error('controlled volume query failure');});
  const [result]=await runAdapters([adapter],options);
  assert.deepEqual([result.status,result.reason,result.attemptedThisRun,result.evidenceDir],['NOT_RUN_DISK_SPACE',reason,false,undefined]);
  assert.deepEqual(verdictFor({results:[result],selectedCount:1}),{status:'BLOCKED',exitCode:10});
 }
 assert.deepEqual(events,[]);
 assert.equal(mkdir.mock.callCount(),0);
 assert.equal(write.mock.callCount(),0);
 assert.equal(fs.existsSync(runDir),false);
});
if(!filterSpecified)nodeTest('frozen joint disk stop preserves completed rows and does not claim Decky evidence', async t => {
 const {runFrozenJointAdapters}=await import('../global/cli.mjs');
 const controller={id:'controller.coordinator-lifecycle'},monitor={id:'lifecycle.monitor-notice-real-webview'};
 const decky=[{id:'plugins.decky-persistent-lifecycle'},{id:'plugins.decky-owned-runtime-lifecycle'}];
 const all=[controller,monitor,...decky],error=Object.assign(Error('controlled disk stop'),{code:'BUDGET_INSUFFICIENT_DISK_SPACE'});
 const mkdir=t.mock.method(fs,'mkdirSync',()=>{});
 const stat=t.mock.method(fs,'statfsSync',()=>({bavail:196607n,bsize:4096n}));
 for(const jointTriage of [false,true])for(const controllerStops of [false,true]){
  const deckyDir=path.join(core,'Evidence',`disk-decky-${crypto.randomUUID()}`),calls=[];
  const results=await runFrozenJointAdapters(all,{jointTriage,onProgress:()=>{}},{controller},{decky:deckyDir},{
   execute:async row=>{calls.push(row.id);if(controllerStops)throw error;return {id:row.id,status:'PASS'};},
   run:async rows=>{calls.push(...rows.map(row=>row.id));return rows.map(row=>({id:row.id,status:'PASS'}));},
  });
  assert.deepEqual(results.map(row=>row.id),all.map(row=>row.id));
  const completed=controllerStops?0:2;
  assert.deepEqual(calls,all.slice(0,controllerStops?1:2).map(row=>row.id));
  assert.ok(results.slice(0,completed).every(row=>row.status==='PASS'));
  assert.ok(results.slice(completed).every(row=>row.status==='NOT_RUN_DISK_SPACE'&&row.reason===error.code&&row.executedThisRun===false));
  assert.equal(fs.existsSync(deckyDir),false);
 }
 assert.equal(stat.mock.callCount(),2);
 assert.equal(mkdir.mock.callCount(),0);
 stat.mock.mockImplementation(()=>({bavail:196608n,bsize:4096n}));
 for(const [jointTriage,monitorStatus,dispatch] of [[false,'FAIL',true],[true,'FAIL',false],[true,'PASS',true],[false,'NOT_RUN_DISK_SPACE',false]]){
  const deckyDir=path.join(core,'Evidence',`disk-decky-${crypto.randomUUID()}`),calls=[];
  const mkdirBefore=mkdir.mock.callCount();
  const results=await runFrozenJointAdapters(all,{jointTriage,onProgress:()=>{}},{controller},{decky:deckyDir},{
   execute:async row=>{calls.push(row.id);return {id:row.id,status:'PASS'};},
   run:async (rows,options)=>{
    calls.push(...rows.map(row=>row.id));
    if(rows[0]===decky[0])assert.equal(options.runDir,deckyDir);
    return rows.map(row=>({id:row.id,status:row===monitor?monitorStatus:'PASS',reason:error.code}));
   },
  });
  assert.deepEqual(calls,(dispatch?all:all.slice(0,2)).map(row=>row.id));
  assert.equal(mkdir.mock.callCount()-mkdirBefore,Number(dispatch));
  assert.deepEqual(results.map(row=>row.status),['PASS',monitorStatus,...decky.map(()=>dispatch?'PASS':monitorStatus==='FAIL'?'NOT_RUN':'NOT_RUN_DISK_SPACE')]);
 }
});

if(!filterSpecified)nodeTest('disk admission preserves prior case evidence and skips remaining cases',async t=>{
 const mkdir=t.mock.method(fs,'mkdirSync',()=>{}),writes=new Map();
 t.mock.method(fs,'writeFileSync',(file,contents)=>writes.set(file,JSON.parse(contents)));
 const stat=t.mock.method(fs,'statfsSync',()=>({bavail:stat.mock.callCount()<2?196608n:196607n,bsize:4096n}));
 const runDir=path.join(core,'Evidence','disk-stop-'+crypto.randomUUID());
 const adapters=['first','second','third'].map(id=>({id,domain:'lifecycle',kind:'node',scope:'source-contract',path:'tools/ymcc_sim/global/runner.mjs',args:[],profiles:['desktop'],evidenceInputs:[],timeoutMs:1000,blockedReason:'inert synthetic control'}));
 const results=await runAdapters(adapters,{repoRoot:repo,runDir});
 assert.deepEqual(results.map(row=>row.status),['BLOCKED','NOT_RUN_DISK_SPACE','NOT_RUN_DISK_SPACE']);
 assert.equal(stat.mock.callCount(),3);
 assert.deepEqual(verdictFor({results,selectedCount:3}),{status:'BLOCKED',exitCode:10});
 const progress= writes.get(path.join(runDir,'progress.json'));
 assert.deepEqual(progress.results.map(row=>row.receiptPath??null),['cases/first/result.json',null,null]);
 assert.equal(writes.get(path.join(runDir,'cases','first','result.json')).reason,'inert synthetic control');
 assert.equal(writes.size,2);
 assert.ok(mkdir.mock.calls.every(call=>!['second','third'].includes(path.basename(call.arguments[0]))));
 assert.equal(fs.existsSync(runDir),false);
});
if(!filterSpecified)nodeTest('budget receipt staging preserves a replacement before publication or cleanup',async t=>{
 for(const phase of ['publish-final','remove-temporary'])await t.test(phase,async c=>{
  const scratch=createFixtureCaseScratch(path.join(core,'Workspace'));c.after(()=>scratch.remove());
  const {openSync,closeSync,linkSync}=fs,sentinel='replacement pending bytes';
  let stagedFd,temporary,originalBytes,replacements=0;
  const replace=()=>{
   const retired=temporary+'.retired';
   originalBytes=fs.readFileSync(temporary);
   fs.renameSync(temporary,retired);
   fs.writeFileSync(temporary,sentinel,{flag:'wx'});replacements++;
   // The scratch remover rejects hard links; keep only the final alias, if published.
   fs.unlinkSync(retired);
  };
  c.mock.method(fs,'openSync',(file,...args)=>{
   const fd=openSync(file,...args);
   if(temporary===undefined&&typeof file==='string'&&path.basename(file).startsWith('budget-context.json.')&&file.endsWith('.pending')){temporary=file;stagedFd=fd;}
   return fd;
  });
  c.mock.method(fs,'closeSync',fd=>{
   closeSync(fd);
   if(fd===stagedFd){stagedFd=undefined;if(phase==='publish-final')replace();}
  });
  c.mock.method(fs,'linkSync',(source,destination)=>{
   linkSync(source,destination);
   if(source===temporary&&phase==='remove-temporary')replace();
  });
  const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:2000,outDir:scratch.root,workerEntry:path.join(scratch.root,'deliberately-unavailable.mjs')});
  assert.equal(replacements,1);assert.equal(stagedFd,undefined);
  const final=path.join(result.runDir,'budget-context.json');
  if(phase==='publish-final')assert.equal(fs.existsSync(final),false);
  else assert.deepEqual(fs.readFileSync(final),originalBytes);
  assert.equal(fs.readFileSync(temporary,'utf8'),sentinel);
  assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE_RECORDING');assert.equal(result.processStarted,false);
  assert.equal(result.recording.errors[0].stage,phase);
  assert.equal(result.recording.errors[0].code,'RECEIPT_STAGING_IDENTITY_CHANGED');
  assert.equal(fs.existsSync(path.join(result.runDir,'budget-arguments.json')),false);
  const saved=JSON.parse(fs.readFileSync(path.join(result.runDir,'execution-budget.json'),'utf8'));
  assert.equal(saved.recording.errors[0].stage,phase);
  assert.deepEqual(fs.readdirSync(result.runDir).filter(name=>name.endsWith('.pending')),[path.basename(temporary)]);
 });
});
test('invalid owned command creates no run directory',async()=>{
 const outDir=path.join(own,'invalid-owned-command');
 for(const command of [null,{executable:42,args:[],sourceInputs:[worker]},
  {executable:process.execPath,args:['bad\0argument'],sourceInputs:[worker]}]){
  await assert.rejects(runWithWallBudget([],{repoRoot:repo,coreRoot:core,outDir,command}),/OWNED_COMMAND_INVALID/);
  assert.equal(fs.existsSync(outDir),false);
 }
});
test('legacy request input limits bytes and rejects a stalled writer',async()=>{
 const payload=Buffer.from('\uFEFF{"label":"\u4e2d"}');
 const split=payload.length-3;
 assert.deepEqual(await readLegacyRequest(Readable.from([payload.subarray(0,split),payload.subarray(split)])),{label:'\u4e2d'});
 const oversized=new PassThrough();oversized.write(Buffer.alloc(256*1024+1));
 await assert.rejects(readLegacyRequest(oversized),/LEGACY_BUDGET_REQUEST_TOO_LARGE/);
 assert.equal(oversized.destroyed,true);
 const stalled=new PassThrough();stalled.write('{');
 await assert.rejects(readLegacyRequest(stalled,{timeoutMs:25}),/LEGACY_BUDGET_REQUEST_TIMEOUT/);
 assert.equal(stalled.destroyed,true);
});
test('normal owned work produces current result, one guard and a finite shared budget',async()=>{
 const {exitCode,result}=await run('normal');assert.equal(exitCode,0);assert.equal(result.status,'PASS_SELECTED_SCOPE');assert.equal(result.ownedJob.jobDisposed,true);assert.equal(result.actualPassedThisRun,1);
 assert.equal(result.resourceZeroVerified,true);assert.equal(result.ownedJob.activeProcessesFinal,0);assert.equal(result.ownedJob.zeroObservedBeforeDispose,true);assert.equal(result.ownedJob.cleanupError,null);assert.equal(result.ownedJob.rootExitCode,0);
 assert.equal(result.resourceNaturalZeroVerified,true);
 for(const name of ['budget-context.json','budget-arguments.json','execution-budget.json']){
  const raw=fs.readFileSync(path.join(result.runDir,name),'utf8');
  assert.equal(raw,JSON.stringify(JSON.parse(raw))+'\n');
 }
});
test('local budget guard binds child scratch to its G drive run directory',async()=>{
 const outside={Temp:path.join(own,'inherited-temp'),NODE_V8_COVERAGE:path.join(own,'inherited-coverage'),NODE_COMPILE_CACHE:path.join(own,'inherited-cache'),psmoduleanalysiscachepath:path.join(own,'inherited-module-cache')};
 const saved=Object.fromEntries(Object.keys(outside).map(key=>[key,process.env[key]]));
 const entry=path.join(own,'child-environment.mjs');
 fs.writeFileSync(entry,`console.log(JSON.stringify(Object.fromEntries(['TEMP','TMP','TMPDIR','NODE_V8_COVERAGE','NODE_COMPILE_CACHE','NODE_DISABLE_COMPILE_CACHE','PSModuleAnalysisCachePath','POWERSHELL_TELEMETRY_OPTOUT'].map(key=>[key,process.env[key]??null]))));`,{flag:'wx'});
 try{
  Object.assign(process.env,outside);
  const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,command:{executable:process.execPath,args:[entry],sourceInputs:[entry]}});
  assert.equal(exitCode,0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.runDir,'budget.stdout.log'),'utf8').trim().split(/\r?\n/).at(-1)),{
   TEMP:result.runDir,TMP:result.runDir,TMPDIR:result.runDir,NODE_V8_COVERAGE:'',NODE_COMPILE_CACHE:null,NODE_DISABLE_COMPILE_CACHE:'1',
   PSModuleAnalysisCachePath:path.join(result.runDir,'ps-module-analysis-cache'),POWERSHELL_TELEMETRY_OPTOUT:'1'
  });
  for(const [key,value] of Object.entries(outside)){assert.equal(process.env[key],value);assert.equal(fs.existsSync(value),false);}
 }finally{for(const [key,value] of Object.entries(saved))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
test('a stale PASS-shaped file cannot mask the actual nonzero child exit',async()=>{
 const {exitCode,result}=await run('bad-exit');assert.equal(exitCode,2);assert.equal(result.status,'FAIL');
});
test('unexecuted closure evidence stays incomplete rather than becoming a product failure or a pass',async()=>{
 const {exitCode,result}=await run('blocked');assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE');assert.equal(result.actualPassedThisRun,0);
});
test('one deadline reclaims an owned hanging worker and its descendant and preserves timeout evidence',async()=>{
 const {exitCode,result}=await run('hang',6000);assert.equal(exitCode,124);assert.equal(result.status,'TIMEOUT');assert.equal(result.timedOut,true);assert.ok(result.wallMs<8000);
 const pidFile=path.join(result.runDir,'owned-descendant.json');assert.equal(fs.existsSync(pidFile),true,'inert grandchild must actually start before testing cleanup');
 const {pid}=JSON.parse(fs.readFileSync(pidFile,'utf8'));assert.throws(()=>process.kill(pid,0));
 assert.equal(fs.existsSync(path.join(result.runDir,'execution-budget.json')),true);assert.notEqual(result.status,'PASS_SELECTED_SCOPE');
 assert.equal(result.resourceZeroVerified,true);assert.equal(result.ownedJob.activeProcessesFinal,0);assert.equal(result.ownedJob.zeroObservedBeforeDispose,true);assert.equal(result.ownedJob.terminationRequested,true);assert.equal(result.ownedJob.terminationSucceeded,true);assert.equal(result.ownedJob.cleanupError,null);
 assert.equal(result.resourceNaturalZeroVerified,false);
});
function assertForcedReturn(result,pid){
 const job=result.ownedJob;
 assert.equal(result.processExitCode,0);assert.equal(result.timedOut,false);assert.equal(result.ownedJobVerified,true);
 assert.equal(job.rootExitCode,0);assert.equal(job.childExitedBeforeReturn,true);assert(job.activeProcessesBeforeCleanup>0);
 assert.equal(job.terminationRequested,true);assert.equal(job.terminationSucceeded,true);assert.equal(job.activeProcessesFinal,0);
 assert.equal(job.zeroObservedBeforeDispose,true);assert.equal(job.cleanupError,null);assert.equal(result.resourceZeroVerified,true);
 assert(Number.isInteger(pid)&&pid>0);assert(job.membersBeforeTermination.some(member=>member.pid===pid&&member.ownedAtQuery));
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
}
test('a PASS worker that leaves an owned descendant cannot pass after forced reclaim',async()=>{
 const {exitCode,result}=await run('exit-with-descendant');
 assertForcedReturn(result,JSON.parse(fs.readFileSync(path.join(result.runDir,'owned-descendant.json'),'utf8')).pid);
 assert.equal(result.workerStatus,'PASS_SELECTED_SCOPE');assert.equal(result.workerActualPassedThisRun,1);
 assert.equal(result.status,'FAIL_RESOURCE_RETURN');assert.equal(exitCode,2);assert.equal(result.actualPassedThisRun,null);
 assert.equal(result.resourceNaturalZeroVerified,false);
},true);
test('a zero-exit original domain that leaves an owned descendant cannot report success after forced reclaim',async()=>{
 const entry=path.join(own,'original-exit-with-descendant.mjs');
 fs.writeFileSync(entry,"import {spawn} from 'node:child_process';const child=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{detached:true,stdio:'ignore',windowsHide:true});console.log('OWNED_DESCENDANT_PID='+child.pid);child.unref();",{flag:'wx'});
 const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,command:{executable:process.execPath,args:[entry],sourceInputs:[entry]}});
 assertForcedReturn(result,Number(fs.readFileSync(path.join(result.runDir,'budget.stdout.log'),'utf8').match(/^OWNED_DESCENDANT_PID=(\d+)\s*$/m)?.[1]));
 assert.equal(result.status,'FAIL_RESOURCE_RETURN');assert.equal(exitCode,2);assert.equal(result.actualPassedThisRun,null);
 assert.equal(result.resourceNaturalZeroVerified,false);
},true);
test('worker context rejects changed nonce and evidence outside the selected core',async()=>{
 const {result}=await run('normal');const context=path.join(result.runDir,'budget-context.json');
 assert.throws(()=>readBudgetWorker(context,'wrong',{coreRoot:core,repoRoot:repo}),/BUDGET_CONTEXT_INVALID/);
 assert.throws(()=>readBudgetWorker(context,'wrong',{coreRoot:path.join(own,'other'),repoRoot:repo}));
 for(const n of [0,999,1800001,NaN])assert.throws(()=>validateWallBudget(n));assert.equal(validateWallBudget(1800000),1800000);
});

test('source drift after launch prevents PASS even when the child reports success',async()=>{
 const {exitCode,result}=await run('drift');assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE_IDENTITY_DRIFT');assert.equal(result.sourceDrift.length,1);
});

test('the original PowerShell script guard remains usable without opting into a new budget',async()=>{
 const script=path.join(own,'legacy-inert.ps1'),args=path.join(own,'legacy-arguments.json');
 fs.writeFileSync(script,"param([string]$Value)\nWrite-Output ('LEGACY_OWNED_GUARD_OK:'+ $Value)\nexit 0\n");fs.writeFileSync(args,JSON.stringify(['-Value','中文-🎮']));
 const result=await runProcess('pwsh.exe',['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(repo,'tools/ymcc_sim/global/host-process.ps1'),'-ScriptPath',script,'-ArgumentsPath',args],{cwd:repo,timeoutMs:10000});
 assert.equal(result.exitCode,0);assert.match(result.stdout,/LEGACY_OWNED_GUARD_OK:中文-🎮/);assert.equal(result.timedOut,false);
});

test('explicit case deadline forwarding clamps without changing the parent environment',async()=>{
 const name='YMCC_SIM_CASE_DEADLINE_EPOCH_MS', previous=process.env[name];
 const entry=path.join(own,'case-deadline.mjs');
 fs.writeFileSync(entry,`console.log(process.env.${name}??'absent');`,{flag:'wx'});
 try{
  for(const [forward,inherited] of [[false,undefined],[true,undefined],[true,String(Date.now()+60000)],[true,'1'],[true,'invalid']]){
   if(inherited===undefined)delete process.env[name];else process.env[name]=inherited;
   const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,command:{executable:process.execPath,args:[entry],sourceInputs:[entry],forwardCaseDeadline:forward}});
   assert.equal(exitCode,0);
   const context=JSON.parse(fs.readFileSync(path.join(result.runDir,'budget-context.json'),'utf8'));
   const bound=context.deadlineEpochMs-context.cleanupReserveMs-Math.min(1000,context.cleanupReserveMs);
   const stdout=fs.readFileSync(path.join(result.runDir,'budget.stdout.log'),'utf8');
   const value=stdout.trim().split(/\r?\n/).at(-1);
   assert.equal(value,forward?(inherited==='1'||inherited==='invalid'?inherited:String(bound)):'absent');
   if(!forward)assert.equal(context.caseDeadlineForwarding,undefined);
   else assert.deepEqual(context.caseDeadlineForwarding,{
    status:inherited===undefined?'derived':inherited==='invalid'?'invalid-inherited':'clamped',guardBoundEpochMs:bound,
    requestedEpochMs:inherited===undefined||inherited==='invalid'?null:Number(inherited),
    effectiveEpochMs:inherited==='invalid'?null:Number(value)
   });
   assert.equal(process.env[name],inherited);
  }
 }finally{if(previous===undefined)delete process.env[name];else process.env[name]=previous;}
});

test('original domain command preserves its plan exit without inventing an actual PASS',async()=>{
 const entry=path.join(own,'original-plan.mjs');fs.writeFileSync(entry,"console.log('ORIGINAL_DOMAIN_PLAN_ONLY:原始计划：中文-🎮');process.exitCode=12;");
 const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,command:{executable:process.execPath,args:[entry],sourceInputs:[entry]}});
 assert.equal(exitCode,12);assert.equal(result.status,'ORIGINAL_DOMAIN_PLANNED');assert.equal(result.actualPassedThisRun,null);assert.equal(result.scope,'original-domain');assert.equal(result.ownedJob.jobDisposed,true);assert.match(fs.readFileSync(path.join(result.runDir,'budget.stdout.log'),'utf8'),/原始计划：中文-🎮/);
});
test('original domain admits matching expected inputs without granting acceptance',async()=>{
 const entry=path.join(own,'original-matching-pin.mjs');
 const bytes='process.exitCode=12;';fs.writeFileSync(entry,bytes);
 const expected={path:entry,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,
  command:{executable:process.execPath,args:[entry],sourceInputs:[entry],expectedSourcePins:[expected]}});
 assert.equal(exitCode,12);assert.equal(result.status,'ORIGINAL_DOMAIN_PLANNED');
 assert.equal(result.processStarted,true);assert.equal(result.actualPassedThisRun,null);
 assert.equal(result.sourceIdentity.status,'MATCH');assert.deepEqual(result.sourceDrift,[]);
 assert.deepEqual(result.sourcePins.find(row=>row.path===entry),expected);
});
test('original domain rejects a stale expected input before process launch',async()=>{
 const entry=path.join(own,'original-stale-pin.mjs');fs.writeFileSync(entry,'throw Error("must not launch");');
 const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,
  command:{executable:process.execPath,args:[entry],sourceInputs:[entry],expectedSourcePins:[{path:entry,sha256:'0'.repeat(64)}]}});
 assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE_IDENTITY_DRIFT');
 assert.equal(result.processStarted,false);assert.equal(result.actualPassedThisRun,null);
 assert.equal(result.sourceDrift.length,1);assert.equal(result.sourceDrift[0].path,entry);
});
test('original domain refuses to launch when the scan omits a required pin',async()=>{
 const entry=path.join(own,'original-missing-pin.mjs');fs.writeFileSync(entry,'throw Error("must not launch");');
 const omitted=path.join(own,'omitted-binding.json');fs.writeFileSync(omitted,'{}');
 const expected={path:omitted,sha256:'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'};
 const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,
  command:{executable:process.execPath,args:[entry],sourceInputs:[entry],expectedSourcePins:[expected]}});
 assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE_IDENTITY_DRIFT');
 assert.equal(result.processStarted,false);assert.equal(result.actualPassedThisRun,null);
 assert.deepEqual(result.sourceDrift,[{...expected,actual:null}]);
});
test('legacy requests cannot replace the original front door, forge a domain, or widen the budget',()=>{
 const request={schemaVersion:1,kind:'ymcc-legacy-domain-budget',domain:'sleep',arguments:['-Domain','sleep','-Mode','sleeptypes'],budgetMs:10000,executable:'C:/synthetic/pwsh.exe'};
 const valid=validateLegacyRequest(request,repo);assert.equal(valid.entry,path.join(repo,'tools/ymcc_sim/ymcc_sim.ps1'));assert.deepEqual(valid.command.args.slice(-4),['-Domain','sleep','-Mode','sleeptypes']);
 assert.equal(valid.command.legacyGlobalDispatch,false);
 const global=validateLegacyRequest({...request,domain:'global',arguments:['-Domain','global','-Mode','run']},repo);
 assert.equal(global.command.legacyGlobalDispatch,true);
 assert.deepEqual(global.command.sourceInputs,['tools/ymcc_sim/ymcc_sim.ps1','tools/ymcc_sim/domains/global/global_domain.ps1','tools/ymcc_sim/global/cli.mjs'].map(file=>path.join(repo,file)));
 assert.equal(validateLegacyRequest({...request,legacyGlobalDispatch:true},repo).command.legacyGlobalDispatch,false);
 for(const patch of [{domain:'unknown'},{arguments:['-Domain','fan']},{executable:'C:/synthetic/cmd.exe'},{budgetMs:1800001},{arguments:['-Domain','sleep',null]}])assert.throws(()=>validateLegacyRequest({...request,...patch},repo));
});


for(const [mode,status,code] of [['fail-zero','FAIL',2],['timeout-zero','TIMEOUT',124],['incomplete-zero','INCOMPLETE',10],['blocked-zero','BLOCKED',10],['not-run-zero','NOT_RUN_BUSY',10]])test('zero-exit worker report stays non-successful: '+mode,async()=>{
 const {exitCode,result}=await run(mode);assert.equal(result.status,status);assert.equal(exitCode,code);assert.equal(result.exitCode,code);assert.equal(result.processExitCode,0);assert.equal(result.timedOut,status==='TIMEOUT');
});
for(const mode of ['missing-result','missing-with-run-plan','broken-with-plan','missing-schema','bad-schema','nonstring-status','unknown-status','bad-summary','foreign-result','bad-plan-schema'])test('invalid current worker evidence cannot authorize success: '+mode,async()=>{
 const {exitCode,result}=await run(mode);assert.equal(exitCode,10);assert.match(result.status,/^INCOMPLETE/);assert.equal(result.exitCode,10);assert.equal(result.processExitCode,0);assert.equal(result.actualPassedThisRun,null);
});
for(const mode of ['plan-only','selected-plan'])test('a schema-valid current plan remains explicitly unexecuted: '+mode,async()=>{
 const {exitCode,result}=await run(mode);assert.equal(exitCode,0);assert.equal(result.status,'PLAN_ONLY');assert.equal(result.actualPassedThisRun,null);
});
test('an empty release bug plan remains NOT_RUN_NO_RELEASE_BUGS with zero actual passes',async()=>{
 const {exitCode,result}=await run('empty-bug-plan');assert.equal(exitCode,0);assert.equal(result.status,'NOT_RUN_NO_RELEASE_BUGS');assert.equal(result.actualPassedThisRun,0);assert.equal(result.timedOut,false);
});
test('wrapper pins and owned-job evidence state their partial scope',async()=>{
 const {exitCode,result}=await run('normal');assert.equal(exitCode,0);assert.equal(result.ownedJobVerified,true);assert.equal(result.sourceClosureComplete,false);assert.match(result.sourceIdentityScope,/entry|explicit/i);
 const context=JSON.parse(fs.readFileSync(path.join(result.runDir,'budget-context.json'),'utf8'));assert.equal(result.ownedJob.deadlineEpochMs,context.deadlineEpochMs);assert.equal(result.ownedJob.cleanupReserveMs,context.cleanupReserveMs);assert.equal(result.ownedJob.schemaVersion,1);assert.equal(result.ownedJob.exitCode,result.processExitCode);assert.ok(result.ownedJob.childPid>0);
});
test('legacy domain exits remain original, including failure during source drift',async()=>{
 const entry=path.join(own,'legacy-exits.mjs');fs.writeFileSync(entry,"import fs from 'node:fs';if(process.argv[3]==='drift')fs.appendFileSync(process.argv[1],'\\n// changed after launch\\n');process.exitCode=Number(process.argv[2]);");
 for(const [code,drift,status]of [[0,false,'ORIGINAL_DOMAIN_EXITED'],[10,false,'BLOCKED'],[2,false,'FAIL'],[12,true,'ORIGINAL_DOMAIN_PLANNED'],[2,true,'FAIL']]){
  const {exitCode,result}=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:10000,outDir:own,command:{executable:process.execPath,args:[entry,String(code),drift?'drift':'steady'],sourceInputs:[entry]}});
  assert.equal(exitCode,code);assert.equal(result.exitCode,code);assert.equal(result.status,status);assert.equal(result.actualPassedThisRun,null);assert.equal(result.sourceDrift.length,drift?1:0);
 }
});


for(const mode of ['legacy-header-plan','legacy-selected-plan'])test('original plan envelope stays compatible without new required fields: '+mode,async()=>{
 const {exitCode,result}=await run(mode);assert.equal(exitCode,0);assert.equal(result.status,'PLAN_ONLY');assert.equal(result.actualPassedThisRun,null);
});
for(const mode of ['modeless-run-plan','conflicting-plan'])test('plan envelope cannot mask missing run evidence or an explicit failure: '+mode,async()=>{
 const {exitCode,result}=await run(mode);assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE_RESULT');
});
for(const [mode,status,code]of [['delegated','EXPLICIT_FULL_DELEGATED',0],['delegated-failure','FAIL',2],['delegated-mismatch','INCOMPLETE_RESULT',10]])test('original full delegation envelope stays compatible: '+mode,async()=>{
 const {exitCode,result}=await run(mode);assert.equal(exitCode,code);assert.equal(result.status,status);assert.equal(result.fullProductAcceptance,false);assert.equal(result.actualPassedThisRun,null);
});
test('cached references retain their original envelope without inventing actual passes',async()=>{
 const {exitCode,result}=await run('cached');assert.equal(exitCode,0);assert.equal(result.status,'COMPLETE_WITH_CACHED_REFERENCES');assert.equal(result.actualPassedThisRun,0);
});

// These two original boundary cases are explicit-only; default tests create no delay fixtures.
const identityCaseNames={pre:'source identity pre scan stops at the original deadline before worker admission',post:'source identity post scan cannot authorize PASS after the original deadline'};
const identityDeadlineCase=async stage=>{
 const caseName=identityCaseNames[stage],caseDir=fs.mkdtempSync(path.join(own,'identity-'+stage+'-')),fixtureDir=path.join(caseDir,'files');fs.mkdirSync(fixtureDir);
 const helper=path.join(repo,'tools/fixtures/execution_budget_identity_delay.cjs'),delay=createRequire(import.meta.url)(helper);
 const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),fixtures=[];
 for(let index=0;index<90;index++){
  const file=path.join(fixtureDir,String(index).padStart(3,'0')+'.identity-fixture');
  const bytes=Buffer.from(Array.from({length:257},(_,i)=>(i*131+index*17+(stage==='post'?19:0))%256));fs.writeFileSync(file,bytes);
  fixtures.push({path:file,bytes:fs.statSync(file).size,sha256:sha(file)});
 }
 const files=fixtures.map(row=>row.path),declaredInputs=[helper,fileURLToPath(import.meta.url)],inputs=declaredInputs.map(file=>({path:file,bytes:fs.statSync(file).size,sha256:sha(file)}));
 const manifestFile=path.join(caseDir,'inputs.json'),configFile=path.join(caseDir,'delay-config.json'),traceFile=path.join(caseDir,'trace.jsonl'),rawFile=path.join(caseDir,'identity-'+stage+'.raw.json');
 fs.writeFileSync(manifestFile,JSON.stringify({schemaVersion:1,caseName,stage,fixtures,inputs},null,2)+'\n');
 fs.writeFileSync(configFile,JSON.stringify({schemaVersion:1,fixtureDir,files,phase:stage,delayMs:stage==='pre'?20:40,traceFile},null,2)+'\n');
 let outcome,runError=null;
 delay.begin(configFile);
 try{outcome=await runWithWallBudget(['normal'],{repoRoot:repo,coreRoot:core,workerEntry:worker,budgetMs:stage==='pre'?1000:3000,outDir:caseDir,additionalInputs:[...files,...declaredInputs]});}
 catch(error){runError={name:error.name,message:error.message};}
 finally{delay.end();}
 const trace=fs.readFileSync(traceFile,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
 const observed=rows=>rows.map(row=>{try{return {...row,actualSha256:sha(row.path),readError:null};}catch(error){return {...row,actualSha256:null,readError:error.code??error.message};}});
 const fixtureChecks=observed(fixtures),inputChecks=observed(inputs),pinChecks=observed(outcome?.result.sourcePins??[]);
 const raw={schemaVersion:1,group:'execution-budget',caseName,caseCount:1,stage,fixtureCount:fixtures.length,fixtureBytes:fixtures.reduce((n,row)=>n+row.bytes,0),manifestFile,configFile,traceFile,delayedFiles:trace.filter(row=>row.delayed).length,trace,fixtureChecks,inputChecks,pinChecks,outcome,runError};
 fs.writeFileSync(rawFile,JSON.stringify(raw,null,2)+'\n');
 console.log('IDENTITY_DEADLINE_RAW '+JSON.stringify({caseName,path:rawFile,status:outcome?.result.status??'ERROR',wallMs:outcome?.result.wallMs??null,delayedFiles:raw.delayedFiles}));
 assert.equal(runError,null);assert.ok(outcome);
 const {exitCode,result}=outcome;
 assert.equal(exitCode,124);assert.equal(result.status,'TIMEOUT');assert.equal(result.timedOut,true);
 assert.equal(result.sourceIdentity.status,'INCOMPLETE');assert.deepEqual(result.sourceDrift,[]);assert.deepEqual(result.sourceReadErrors,[]);
 assert.equal(result.actualPassedThisRun,null);assert.equal(result.fullProductAcceptance,false);
 const scan=result.sourceIdentity[stage];assert.equal(scan.complete,false);assert.equal(scan.timedOut,true);assert.ok(scan.completed<scan.requested);assert.ok(raw.delayedFiles>0&&raw.delayedFiles<files.length);
 assert.ok(trace.every(row=>files.includes(row.path)&&row.api==='readSync'&&row.requestBytes<=64*1024),'only owned fixture byte reads may be delayed');
 const delayed=trace.filter(row=>row.delayed);assert.equal(new Set(delayed.map(row=>row.path)).size,delayed.length);assert.ok(delayed.every(row=>row.delayMs>0&&row.delayMs<=40));
 for(const row of [...fixtureChecks,...inputChecks,...pinChecks]){assert.equal(row.readError,null);assert.equal(row.actualSha256,row.sha256,'raw byte SHA mismatch: '+row.path);}
 const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));assert.deepEqual(manifest.fixtures,fixtures);assert.deepEqual(manifest.inputs,inputs);
 assert.equal(fs.existsSync(path.join(result.runDir,'execution-budget.json')),true);
 if(stage==='pre'){
  assert.ok(result.wallMs<1300,'pre scan must stop near the original 1000ms deadline');
  assert.equal(result.processStarted,false);assert.equal(result.ownedJob,null);assert.equal(result.ownedJobVerified,false);assert.equal(result.processExitCode,null);assert.equal(result.workerStatus,null);assert.equal(result.workerActualPassedThisRun,null);assert.equal(result.sourceIdentity.post,null);
  assert.equal(Object.hasOwn(result,'childPid'),false);
  for(const name of ['owned-job.json','result.json'])assert.equal(fs.existsSync(path.join(result.runDir,name)),false);
 }else{
  assert.ok(result.wallMs<3300,'post scan must stop near the original 3000ms deadline');
  assert.equal(result.sourceIdentity.pre.complete,true);assert.equal(result.workerStatus,'PASS_SELECTED_SCOPE');assert.equal(result.workerActualPassedThisRun,1);assert.equal(result.processExitCode,0);assert.equal(result.ownedJobVerified,true);assert.equal(result.ownedJob.jobDisposed,true);assert.equal(result.ownedJob.deadlineExpired,false);assert.equal(result.ownedJob.exitCode,0);assert.ok(result.ownedJob.childPid>0);
  const context=JSON.parse(fs.readFileSync(path.join(result.runDir,'budget-context.json'),'utf8'));
  assert.equal(result.ownedJob.deadlineEpochMs,context.deadlineEpochMs);assert.equal(result.ownedJob.cleanupReserveMs,context.cleanupReserveMs);
  const business=JSON.parse(fs.readFileSync(path.join(result.runDir,'result.json'),'utf8'));assert.equal(business.status,'PASS_SELECTED_SCOPE');assert.equal(business.summary.actualPassedThisRun,1);
 }
};
test(identityCaseNames.pre,()=>identityDeadlineCase('pre'),true);
test(identityCaseNames.post,()=>identityDeadlineCase('post'),true);
test('missing preflight input records a terminal no-launch receipt',async()=>{
 const missing=path.join(own,'missing-declared-input.json'),marker=path.join(own,'must-not-launch.json');
 const args=['-e','require("node:fs").writeFileSync(process.argv[1],"started")',marker];
 const attempts=[];
 for(const scope of ['optimized-adapters','original-domain']){
  const options={repoRoot:repo,coreRoot:core,workerEntry:worker,budgetMs:10000,outDir:own,additionalInputs:[missing]};
  if(scope==='original-domain')options.command={executable:process.execPath,args,sourceInputs:[worker]};
  try{attempts.push({scope,outcome:await runWithWallBudget(scope==='original-domain'?args:['normal'],options)});}
  catch(error){attempts.push({scope,error:{name:error.name,code:error.code,message:error.message}});}
 }
 fs.writeFileSync(path.join(own,'missing-preflight.raw.json'),JSON.stringify(attempts,null,2)+'\n',{flag:'wx'});
 assert.equal(fs.existsSync(marker),false);
 for(const attempt of attempts){
  assert.equal(attempt.error,undefined,attempt.scope+' must record a terminal preflight result');
  const {exitCode,result}=attempt.outcome;
  assert.equal(exitCode,10);assert.equal(result.status,'INCOMPLETE_IDENTITY_READ');assert.equal(result.scope,attempt.scope);
  assert.equal(result.processStarted,false);assert.equal(result.processExitCode,null);assert.equal(result.ownedJob,null);assert.equal(result.ownedJobVerified,false);
  assert.equal(result.timedOut,false);assert.equal(result.timeoutPhase,null);assert.equal(result.actualPassedThisRun,null);
  assert.deepEqual(result.sourceReadErrors,[{path:missing,code:'ENOENT'}]);assert.deepEqual(result.sourceDrift,[]);
  assert.equal(result.sourceIdentity.status,'INCOMPLETE');assert.equal(result.sourceIdentity.post,null);
  assert.equal(result.sourceIdentity.pre.complete,false);assert.equal(result.sourceIdentity.pre.timedOut,false);
  assert.equal(result.sourceIdentity.pre.attempted,2);assert.equal(result.sourcePins.length,1);
  for(const name of ['owned-job.json','result.json','budget.stdout.log'])assert.equal(fs.existsSync(path.join(result.runDir,name)),false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.runDir,'execution-budget.json'),'utf8')),result);
 }
});
async function withReceiptWriteFailure(leaf,action){const o={open:fs.openSync,write:fs.writeFileSync,close:fs.closeSync,spawn:childProcess.spawn},names=new Map(),pending=new Set();let hits=0,spawns=0,lastFile=null,value=null,error=null;const selected=f=>typeof f==='string'&&(path.basename(f)===leaf||path.basename(f).startsWith(leaf+'.'));
fs.openSync=function(f,...a){const fd=o.open.call(fs,f,...a);names.set(fd,String(f));if(selected(String(f)))pending.add(fd);return fd;};fs.closeSync=function(fd){try{return o.close.call(fs,fd);}finally{names.delete(fd);pending.delete(fd);}};fs.writeFileSync=function(f,...a){const name=typeof f==='number'?names.get(f):String(f);if(hits===0&&selected(name)){hits++;lastFile=name;o.write.call(fs,f,'');throw Object.assign(new Error('controlled ENOSPC at actual receipt writer'),{code:'ENOSPC',path:name});}return o.write.call(fs,f,...a);};childProcess.spawn=function(...a){spawns++;return o.spawn(...a);};syncBuiltinESMExports();try{value=await action();}catch(e){error={code:e.code,message:e.message};}finally{fs.openSync=o.open;fs.writeFileSync=o.write;fs.closeSync=o.close;childProcess.spawn=o.spawn;syncBuiltinESMExports();}return{value,error,hits,spawns,lastFile,pendingFds:pending.size};}

// Explicit directed parameters of the existing budget entry; default test set stays unchanged.
test('receipt write failures retain exits and observed resources without restarting owned work',async()=>{
 const rows=[];
 for(const leaf of ['budget-context.json','budget-arguments.json']){
  const f=await withReceiptWriteFailure(leaf,()=>run('normal'));assert.equal(f.error,null);assert.equal(f.hits,1);assert.equal(f.spawns,0);assert.equal(f.pendingFds,0);assert.equal(f.value.exitCode,10);assert.equal(f.value.result.status,'INCOMPLETE_RECORDING');assert.equal(f.value.result.processStarted,false);assert.equal(fs.existsSync(path.join(f.value.result.runDir,leaf)),false);rows.push({parameter:leaf,status:'PASS',spawns:0,pendingFds:0});
 }
 for(const leaf of ['budget.stdout.log','execution-budget.json']){
  const f=await withReceiptWriteFailure(leaf,()=>run('normal'));assert.equal(f.error,null);assert.equal(f.hits,1);assert.equal(f.pendingFds,0);assert.equal(f.value.exitCode,10);assert.equal(f.value.result.status,'INCOMPLETE_RECORDING');assert.equal(f.value.result.processExitCode,0);assert.equal(f.value.result.resourceZeroVerified,true);assert.equal(f.value.result.actualPassedThisRun,null);assert.equal(fs.existsSync(path.join(f.value.result.runDir,leaf)),false);assert(f.value.unpersistedRecords.length>0);rows.push({parameter:leaf,status:'PASS',processExit:0,resourceZeroVerified:true});
 }
 const failed=await withReceiptWriteFailure('budget.stdout.log',()=>run('bad-exit'));assert.equal(failed.error,null);assert.equal(failed.value.exitCode,2);assert.equal(failed.value.result.status,'FAIL');assert.equal(failed.value.result.actualPassedThisRun,null);rows.push({parameter:'real-nonzero-with-recording-failure',status:'PASS',exitCode:2});
 const publication=await run('receipt-job-publish-failure');assert.equal(publication.exitCode,10);assert.equal(publication.result.status,'INCOMPLETE_RECORDING');assert.equal(publication.result.ownedJobVerified,false);assert.equal(publication.result.resourceZeroVerified,false);const d=publication.result.guardRecordingDiagnostic;assert(d);assert.equal(d.originalEffectiveExitCode,0);assert.equal(d.effectiveExitCode,10);for(const key of ['process','ready','temporaryStream'])assert.equal(d.dispose[key].returned,true);assert.equal(d.receipt.zeroObservedBeforeDispose,true);rows.push({parameter:'real-guard-publication-failure',status:'PASS',diagnosticNotOriginalJobProof:true});
 assert.equal(rows.length,6);fs.writeFileSync(path.join(own,'receipt-failure-parameters.raw.json'),JSON.stringify({schemaVersion:1,group:'execution-budget',caseName:'receipt write failures retain exits and observed resources without restarting owned work',rows},null,2)+'\n',{flag:'wx'});
},true);

if(CaseFilter!==null){
 if(CaseFilter.some(name=>!availableCases.has(name)))throw Error('BUDGET_CASE_FILTER_UNKNOWN');
 const selectedNames=selectedCases.map(row=>row.name),actualNames=[],results=[];
 assert.equal(selectedNames.length,CaseFilter.length);
 prepareControlFixture();
 fs.writeFileSync(path.join(own,'case-selection.json'),JSON.stringify({schemaVersion:1,group:'execution-budget',CaseFilter,selectedNames,selectedCount:selectedNames.length},null,2)+'\n');
 for(const row of selectedCases)nodeTest(row.name,async context=>{
  actualNames.push(row.name);
  try{await row.fn(context);results.push({name:row.name,status:'PASS'});}
  catch(error){results.push({name:row.name,status:'FAIL',error:error.message});throw error;}
 });
 after(()=>{
  const file=path.join(own,'case-results.raw.json'),raw={schemaVersion:1,group:'execution-budget',selectedNames,actualNames,selectedCount:selectedNames.length,actualCount:actualNames.length,results};
  fs.writeFileSync(file,JSON.stringify(raw,null,2)+'\n');console.log('BUDGET_CASES_RAW '+JSON.stringify({path:file,...raw}));
  assert.deepEqual(actualNames,selectedNames);assert.equal(results.length,selectedNames.length);
 });
}
