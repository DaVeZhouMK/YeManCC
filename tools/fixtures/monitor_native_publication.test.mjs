import {singleFixtureFile} from './single_fixture_file.mjs';
import assert from 'node:assert/strict';
import childProcess,{spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {bootFixtureChildEnvironment,createFixtureCaseScratch,displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';
import {runPublicationParser} from './monitor_native_publication.mjs';
import {readSettingsResult,replaySettings} from './monitor_settings_replay.mjs';
import {fixtureBrowserExecutable,compileFixtureText,monitorMemoryTemp,monitorReportJson,resolveHwinfoOutput,withBootFixtureOutput,withFreshFixtureOutput,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';
import {openHudReplay} from './monitor_hud_replay.mjs';
import {replayHudArtifact} from './monitor_hud_artifact.mjs';
import {replayLayout} from './monitor_layout_replay.mjs';
import {createHash} from 'node:crypto';
import {withHudModule} from './monitor_hud_module.mjs';
import {pinBaselineBuild,pinMonitorBuild,motionCompiler} from './baseline_build_storage.mjs';
import {verifyBootProjection} from './log_snapshot_boot.mjs';

test('fixed recovery archive checks Decky modules without copying or modifying them',async ()=>{
 const {archivePowerShell,archiveEnvironment}=await import('./fixture_failure_budget.mjs');
 const script=String.raw`$ErrorActionPreference='Stop'
$root='G:\YeManCC-Work'
$ast=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path '模拟夹具-唯一保留/更新恢复包.ps1').Path,[ref]$null,[ref]$null)
$defs=$ast.EndBlock.Statements|Where-Object {
 $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and
 $_.Name -in 'Test-DeckyInputs','CheckPath','Get-RecoveryFileDigest','Get-CleanupReview'
}
. ([scriptblock]::Create('using namespace System.IO'+[Environment]::NewLine+
 'using namespace System.Security.Cryptography'+[Environment]::NewLine+($defs.Extent.Text -join [Environment]::NewLine)))
$original=(Get-Command Get-RecoveryFileDigest).ScriptBlock
function Get-RecoveryFileDigest($member){
 if($member.EndsWith('/wsrouter.ts')){
  if($mode -eq 'drift'){return '0'*64}
  if($mode -eq 'missing'){throw 'simulated missing router'}
 }
 & $original $member
}
foreach($mode in 'present','drift','missing'){
 $r=Test-DeckyInputs
 $review=Get-CleanupReview @{workspace=@{deckyInputs=$r};remainingBytes=1MB}
 if($review.keepDeckyPath -ne $r.root){throw 'missing protection'}
 if($mode -eq 'present'){
  if($r.status -ne 'present' -or $r.checked -ne 272 -or $review.issues -contains 'deckyInputs'){throw 'baseline mismatch'}
 }else{
  if($review.issues -notcontains 'deckyInputs'){throw 'missing warning'}
  if($mode -eq 'drift' -and ($r.changed.Count -ne 1 -or $r.changed[0] -ne 'assets')){throw 'wrong group'}
  if($mode -eq 'missing' -and $r.status -ne 'unavailable'){throw 'missing input accepted'}
 }
}
'PASS'`;
 const r=spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-Command',script],{
  cwd:path.resolve(import.meta.dirname,'../../../../..'),env:archiveEnvironment(monitorMemoryTemp()),
  encoding:'utf8',windowsHide:true,timeout:15000
 });
 assert.equal(r.status,0,r.stderr);
 assert.equal(r.stdout.trim(),'PASS');
});

test('fixed recovery archive protects inactive SDK and incomplete browser paths',async ()=>{
  const {archivePowerShell,archiveEnvironment}=await import('./fixture_failure_budget.mjs');
  const script=String.raw`using namespace System.IO
$ErrorActionPreference='Stop'
$root='G:\YeManCC-Work'
$ast=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path '模拟夹具-唯一保留/更新恢复包.ps1').Path,[ref]$null,[ref]$null)
$defs=$ast.EndBlock.Statements | Where-Object {
  $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and
  $_.Name -in 'CheckPath','Get-CleanupReview','Get-CleanupImpact'
}
. ([scriptblock]::Create('using namespace System.IO'+[Environment]::NewLine+($defs.Extent.Text -join [Environment]::NewLine)))
$locations=@(@{root='Temp/absent';missing=@('a','b');changed=@()},
             @{root='Temp/partial';missing=@('a');changed=@()})
$w=@{dependencies=@{keepTempSdk=$false;sdkRoot='Environment/Toolchains/SleepSdk6'}
     headlessBrowser=@{availableCount=0;checkedPerRoot=2;knownLocations=$locations}}
$review=Get-CleanupReview @{workspace=$w;remainingBytes=1MB}
$impact=Get-CleanupImpact 'Temp' $review @{sha256=@{}}
if($impact.status -ne 'protected-overlap' -or $impact.deletionAuthorized -or
   $impact.overlaps -ne 3 -or $impact.examples -notcontains 'Temp/SleepSdk6' -or
   $review.activeSdkRoot -ne $w.dependencies.sdkRoot -or $review.incompleteBrowserPaths.Count -ne 2 -or
   $review.issues -notcontains 'headlessBrowser'){throw 'incomplete fallback protection'}
'PASS'`;
  const r=spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-Command',script],{
    cwd:path.resolve(import.meta.dirname,'../../../../..'),env:archiveEnvironment(monitorMemoryTemp()),
    encoding:'utf8',windowsHide:true,timeout:15000
  });
  assert.equal(r.status,0,r.error?.message||r.stderr);
  assert.equal(r.stdout.trim(),'PASS');
});

test('fixed recovery archive readers reject ambiguous and oversized inputs in memory',async ()=>{
  const {archivePowerShell,archiveEnvironment}=await import('./fixture_failure_budget.mjs');
  const script=String.raw`using namespace System.IO.Compression
$ErrorActionPreference='Stop'
$zipBuffer=[byte[]]::new(65536)
$buffer=[byte[]]::new(1MB)
foreach($file in 'Mainline/YeManCC-source/YeManCC/tools/fixtures/open_recovery_zip.ps1','模拟夹具-唯一保留/更新恢复包.ps1'){
  & {
    # Load only reader definitions, never the package update entry point.
    $ast=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $file).Path,[ref]$null,[ref]$null)
    $defs=$ast.EndBlock.Statements | Where-Object {
      $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and
      $_.Name -in 'Test-RecoveryMembers','Read-RecoveryEnvelope','Get-ZipMemberDigest'
    }
    . ([scriptblock]::Create("using namespace System.IO.Compression"+[Environment]::NewLine+
      "using namespace System.Security.Cryptography"+[Environment]::NewLine+($defs.Extent.Text -join [Environment]::NewLine)))
    $cases=@{
      'legacy'=''
      'a/b,A\B'='Ambiguous recovery archive'
      'old,YMCC-solid-v1-extra'='Ambiguous recovery archive'
      'YMCC-solid-broken'='Invalid solid envelope'
      'large,overflow'='Recovery expansion limit'
      ("YMCC-solid-v1-"+('0'*64)+'-'+('1'*64)+'.zip.br')='Solid payload changed'
    }
    foreach($key in $cases.Keys){
      $m=[IO.MemoryStream]::new()
      $z=[ZipArchive]::new($m,'Create',$true)
      foreach($name in $key.Split(',')){
        $level=if($name -eq 'large'){[CompressionLevel]::Fastest}else{[CompressionLevel]::NoCompression}
        $w=$z.CreateEntry($name,$level).Open()
        if($name -eq 'large'){1..96 | ForEach-Object {$w.Write($buffer)}}else{$w.WriteByte(42)}
        $w.Dispose()
      }
      $z.Dispose();$m.Position=0
      $errorText=''
      try {
        $view=Read-RecoveryEnvelope ([ZipArchive]::new($m,'Read'))
        try {if($view.GetEntry('legacy').Open().ReadByte() -ne 42){throw 'legacy data lost'}}
        finally {$view.Dispose()}
      } catch {$errorText=$_.Exception.Message}
      if($errorText -cne $cases[$key] -or $m.CanRead){throw "$file / $key : $errorText or leaked stream"}
    }
    'PASS'
  }
}`;
  const result=spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-Command',script],{
    cwd:path.resolve(import.meta.dirname,'../../../../..'),env:archiveEnvironment(monitorMemoryTemp()),
    encoding:'utf8',windowsHide:true,timeout:30000
  });
  assert.equal(result.status,0,result.error?.message||result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\s+/),['PASS','PASS']);
});

test('fixed recovery archive supplies monitor and OneX inputs without historical folders',async t=>{
  const {readMonitorRecoveryInput}=await import('./monitor_recovery_input.mjs');
  const {deriveOracle}=await import('./hc_onex_x2_protocol/oracle.mjs');
  const workspace=path.resolve(import.meta.dirname,'../../../../..');
  for(const [name,size] of [['global',908],['limit',7519],['low',66408]])
    assert.equal(readMonitorRecoveryInput(name).length,size);
  const fixtures=path.join(import.meta.dirname,'hc_onex_x2_protocol');
  const original=process.env.YMCC_SIM_RECOVERY_ONLY;
  t.after(()=>{
    if(original===undefined)delete process.env.YMCC_SIM_RECOVERY_ONLY;
    else process.env.YMCC_SIM_RECOVERY_ONLY=original;
  });
  delete process.env.YMCC_SIM_RECOVERY_ONLY;
  const {inputOrigin:normal,...expected}=deriveOracle(workspace,fixtures);
  process.env.YMCC_SIM_RECOVERY_ONLY='1';
  const {inputOrigin:archive,...actual}=deriveOracle(workspace,fixtures);
  assert.equal(archive.kind,'recovery');
  assert.equal(new Set(archive.archiveMembers).size,6);
  assert.deepEqual(actual,expected);
  t.diagnostic('reference origin: '+normal.kind+'; compared with recovery-only');
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('browser rechecks replacement reserve before creating a profile',async t=>{
 const {launchBootBrowser}=await import('../boot_modes_fixture/harness.mjs');
 const {withBrowserFixtureOutput}=await import('./browser_fixture_output.mjs');
 const actual=fs.statfsSync;
 let calls=0,owned,attempted=false;
 await withBrowserFixtureOutput(null,async out=>{
  owned=out;
  const mock=t.mock.method(fs,'statfsSync',(dir,options)=>{
   if(path.resolve(dir)===path.resolve(storage)){
    calls++;
    return {bavail:20n*1024n**3n/4096n,bsize:4096n};
   }
   return actual(dir,options);
  });
  try{
   await assert.rejects(launchBootBrowser(()=>{attempted=true;throw Error('unexpected launch');}),
                        /FIXTURE_STORAGE_FREE_SPACE/);
   assert.equal(attempted,false);
   assert.equal(calls,1);
   assert.deepEqual(fs.readdirSync(out),[]);
  }finally{mock.mock.restore();}
 });
 assert.equal(fs.existsSync(owned),false);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('closed browser overflow retires the profile but cannot be swallowed or relaunched',async t=>{
 const {launchBootBrowser}=await import('../boot_modes_fixture/harness.mjs');
 const {withBrowserFixtureOutput}=await import('./browser_fixture_output.mjs');
 const status={policy:{root:storage,runBytes:4,runEntries:10,minimumFreeBytes:1},
   canReserveRun:true,writerMutex:'absent',standaloneWriter:'present'};
 t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
 let profile,output,launches=0,closed=0,checked=false;
 await assert.rejects(withBrowserFixtureOutput(null,async out=>{
  output=out;
  const fake=()=>({launch:async options=>{
   launches++;
   profile=options.downloadsPath;
   fs.writeFileSync(path.join(profile,'over.log'),'12345',{flag:'wx'});
   return {close:async()=>{assert(fs.existsSync(profile));closed++;}};
  }});
  const session=await launchBootBrowser(fake);
  await assert.rejects(session.close(),/FIXTURE_STORAGE_RUN_BYTES/);
  assert.equal(fs.existsSync(profile),false);
  await assert.rejects(launchBootBrowser(fake),/FIXTURE_STORAGE_RUN_BYTES/);
  checked=true;
 }),/FIXTURE_STORAGE_RUN_BYTES/);
 assert(checked);
 assert.equal(launches,1);
 assert.equal(closed,1);
 assert.equal(fs.existsSync(output),false);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('closed browser overflow and low free space still reclaim disposable bytes',async t=>{
 const {launchBootBrowser}=await import('../boot_modes_fixture/harness.mjs');
 const {withBrowserFixtureOutput}=await import('./browser_fixture_output.mjs');
 const status={policy:{root:storage,runBytes:16,runEntries:10,minimumFreeBytes:1024},
   canReserveRun:true,writerMutex:'absent',standaloneWriter:'present'};
 t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
 let low=false;
 const actual=fs.statfsSync;
 t.mock.method(fs,'statfsSync',(dir,options)=>low?{bavail:0n,bsize:4096n}:actual(dir,options));
 for(const mode of ['profile','final','bytes']){
  let root,closed=false;
  low=false;
  await assert.rejects(withBrowserFixtureOutput(null,async out=>{
   root=out;
   const session=await launchBootBrowser(()=>({launch:async options=>{
    fs.writeFileSync(path.join(options.downloadsPath,'trace'),'trace',{flag:'wx'});
    return {close:async()=>{closed=true;low=mode==='profile';}};
   }}));
   await session.close();
   fs.writeFileSync(path.join(out,'result'),mode==='bytes'?'x'.repeat(17):'ok',{flag:'wx'});
   low=mode==='final';
  }),mode==='bytes'?/FIXTURE_STORAGE_RUN_BYTES/:/FIXTURE_STORAGE_FREE_SPACE/);
  assert(closed);
  assert.equal(fs.existsSync(path.dirname(root)),false);
 }
});

test('browser log isolation keeps diagnostic files under the owned profile',async t=>{
 const {launchBootBrowser}=await import('../boot_modes_fixture/harness.mjs');
 const {withBrowserFixtureOutput}=await import('./browser_fixture_output.mjs');
 const {createRequire}=await import('node:module');
 const workspace=path.resolve(import.meta.dirname,'../../../../..');
 const modules=path.join(workspace,'Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps');
 const executablePath=fixtureBrowserExecutable();
 const {chromium}=createRequire(path.join(modules,'_browser_test.cjs'))('playwright');
 const inherited=process.env.CHROME_LOG_FILE;
 let log;
 try{
  await withBrowserFixtureOutput(null,async out=>{
   const redirect=path.join(out,'unexpected.log');
   process.env.CHROME_LOG_FILE=redirect;
   const session=await launchBootBrowser(()=>({launch(options){
    log=options.env.CHROME_LOG_FILE;
    assert.equal(path.dirname(log),options.env.TEMP);
    assert.deepEqual(options.args,['--log-file='+log]);
    assert.notEqual(log,redirect);
    return chromium.launch({...options,args:[...options.args,'--enable-logging','--log-level=0']});
   }}),{executablePath});
   try{
    const page=await session.browser.newPage();
    await page.evaluate(()=>console.error('ymcc-local-log-isolation'));
    assert.equal(fs.existsSync(redirect),false);
    const seen=()=>{
     if(!fs.existsSync(log))return false;
     assert(fs.statSync(log).size<1024*1024);
     return fs.readFileSync(log,'utf8').includes('ymcc-local-log-isolation');
    };
    for(let i=0;i<20&&!seen();i++)await new Promise(resolve=>setTimeout(resolve,50));
    assert.ok(seen(),'expected diagnostic marker in private log');
   }finally{await session.close();}
   assert.equal(fs.existsSync(path.dirname(log)),false);
   assert.equal(process.env.CHROME_LOG_FILE,redirect);
  });
 }finally{
  if(inherited===undefined)delete process.env.CHROME_LOG_FILE;
  else process.env.CHROME_LOG_FILE=inherited;
 }
});

test('explicit Chromium 1194 uses pinned resources without switching browsers',t=>{
 const base=path.join('G:/YeManCC-Work/Temp/monitor-historical-browser-20261213-intake/browsers/chromium_headless_shell-1194/chrome-win');
 const exe=path.join(base,'headless_shell.exe');
 if(!fs.existsSync(exe))return t.skip('local 1194 primary not installed');
 assert.equal(fixtureBrowserExecutable(exe),exe);
 assert.throws(()=>fixtureBrowserExecutable(path.join(base,'icudtl.dat')),/Expected pinned/);
 const read=fs.readSync;
 let changed=false;
 t.mock.method(fs,'readSync',(fd,buf,offset,length,pos)=>{
  const n=read(fd,buf,offset,length,pos);
  if(n&&!changed){buf[offset]^=1;changed=true;}
  return n;
 });
 assert.throws(()=>fixtureBrowserExecutable(exe.toUpperCase()),e=>
  e instanceof AggregateError&&e.errors.length===1&&/baseline mismatch/.test(e.errors[0].message));
 assert.equal(changed,true);
});

test('GPU memory slot retains unconfirmed generator and blocks retries',async t=>{
 const {syncBuiltinESMExports}=await import('node:module');
 const {runGpuMemoryEvidence}=await import('../monitor_gpu_memory_evidence_selftest.mjs');
 const {reclaimOwnedFixtureScratch}=await import('./hc_reviewed_calibration/toolchain.mjs');
 preserve(t,'YMCC_SIM_MANAGED_RUN');
 const original=childProcess.spawnSync;
 let dir,identity,calls=0;
 const stub=t.mock.method(childProcess,'spawnSync',(program,args,options)=>{
   if(!args.includes('--emit-source'))return original(program,args,options);
   ++calls;
   dir=path.resolve(options.env.TEMP);
   identity=fs.lstatSync(dir,{bigint:true});
   return {status:null,signal:'SIGTERM',error:Error('injected GPU generator timeout')};
 });
 try{
   syncBuiltinESMExports();
   assert.throws(()=>runGpuMemoryEvidence(),/injected GPU generator timeout/);
   assert(fs.existsSync(dir),'Unconfirmed GPU scratch removed');
   assert.equal(path.basename(dir),'hwinfo-gpu-memory-evidence-single');
   assert.throws(()=>runGpuMemoryEvidence(),/FIXTURE_STORAGE_PENDING_SCRATCH/);
   assert.equal(calls,1);
 }finally{
   stub.mock.restore();syncBuiltinESMExports();
   if(identity&&fs.existsSync(dir))reclaimOwnedFixtureScratch(path.resolve('../../..'),dir,identity);
 }
});

test('fixed monitor slots isolate pressure and parser jobs under one reservation',async()=>{
 await withHwinfoFixtureOutput(null,'detail-backpressure',async outer=>{
  assert.equal(path.basename(outer),'hwinfo-detail-backpressure-single');
  for(const prefix of ['top-payload','gpu-active-copy','sensor-classification','fps1-proof','session-cleanup']){
   let owned;
   await withHwinfoFixtureOutput(null,prefix,dir=>{
    owned=dir;
    assert.equal(path.basename(dir),'hwinfo-'+prefix+'-single');
    assert.throws(()=>withHwinfoFixtureOutput(null,prefix,()=>assert.fail()),/FIXTURE_STORAGE_PENDING_SCRATCH/);
    assert(fs.existsSync(outer));
   });
   assert(!fs.existsSync(owned));
  }
 });
});

test('fixed detail bounds caps log across stages and rejects oversized receipts',async()=>{
 const {nativeSlotLog,nativeSlotReceipt}=await import('./native_slot_sampler.mjs');
 await withHwinfoFixtureOutput(null,'detail-bounds',dir=>{
  const file=path.join(dir,'stage.log'),append=nativeSlotLog(file);
  assert(append('界'.repeat(100)));
  assert(append('x'.repeat(1024**2-300)));
  assert.equal(append('!'),false);
  assert.equal(append(''),false);
  assert.equal(fs.statSync(file).size,1024**2);
  assert.throws(()=>nativeSlotLog(file)('new'),/EEXIST/);
  const other=path.join(dir,'other.log'),write=nativeSlotLog(other);
  assert(write('abc'));
  fs.renameSync(other,other+'.old');
  fs.writeFileSync(other,'xyz',{flag:'wx'});
  assert.throws(()=>write('extra'),/Native log changed/);
  assert.equal(fs.readFileSync(other,'utf8'),'xyz');
  const report=path.join(dir,'receipt.json');
  fs.writeFileSync(report,'{}'.padEnd(256*1024),{flag:'wx'});
  assert.deepEqual(nativeSlotReceipt(report),{});
  fs.appendFileSync(report,' ');
  assert.throws(()=>nativeSlotReceipt(report),/receipt size/);
 });
});

test('fixed detail bounds rejects malformed bytes and replaced same-length receipts',async()=>{
 const {nativeSlotReceipt}=await import('./native_slot_sampler.mjs');
 await withHwinfoFixtureOutput(null,'detail-bounds',dir=>{
  const file=path.join(dir,'sample.json');
  fs.writeFileSync(file,Buffer.from([34,255,34]),{flag:'wx'});
  assert.throws(()=>nativeSlotReceipt(file),/encoded data/);
  fs.writeFileSync(file,'{"ok":true}');
  const read=fs.readSync;
  try{
   fs.readSync=(fd,data,start,length,pos)=>read(fd,data,start,Math.min(length,2),pos);
   assert.deepEqual(nativeSlotReceipt(file),{ok:true});
   fs.readSync=()=>0;
   assert.throws(()=>nativeSlotReceipt(file),/Short native receipt/);
   fs.readSync=(...args)=>{
    const count=read(...args);
    fs.renameSync(file,file+'.old');
    fs.writeFileSync(file,'{"no":true}',{flag:'wx'});
    return count;
   };
   assert.throws(()=>nativeSlotReceipt(file),/Native receipt changed/);
  }finally{fs.readSync=read;}
  assert.deepEqual(nativeSlotReceipt(file),{no:true});
 });
});

test('fixed detail bounds refuses same-length log edits and truncates only at UTF-8 boundaries',async()=>{
 const {nativeSlotLog}=await import('./native_slot_sampler.mjs');
 await withHwinfoFixtureOutput(null,'detail-bounds',dir=>{
  const file=path.join(dir,'edit.log'),write=nativeSlotLog(file);
  assert(write('abc'));
  fs.writeFileSync(file,'xyz');
  assert.throws(()=>write('tail'),/Native log changed/);
  assert.equal(fs.readFileSync(file,'utf8'),'xyz');
  const full=path.join(dir,'boundary.log'),append=nativeSlotLog(full);
  assert(append('A'.repeat(1024**2-2)));
  assert.equal(append('界'.repeat(500000)),false);
  assert.equal(append('B'),false);
  assert.equal(fs.statSync(full).size,1024**2-2);
 });
});

test('fixed detail bounds slot refuses overlap and reuses its path after cleanup',async()=>{
  const run=fn=>withHwinfoFixtureOutput(null,'detail-bounds',fn);
  let first;
  await run(dir=>{
    first=dir;
    assert.equal(path.basename(dir),'hwinfo-detail-bounds-single');
    const marker=path.join(dir,'control.txt');
    fs.writeFileSync(marker,'owned',{flag:'wx'});
    assert.throws(()=>run(()=>assert.fail('nested scratch admitted')),/FIXTURE_STORAGE_PENDING_SCRATCH/);
    assert.equal(fs.readFileSync(marker,'utf8'),'owned');
  });
  assert(!fs.existsSync(first));
  await run(dir=>{
    assert.equal(dir,first);
    assert.deepEqual(fs.readdirSync(dir),[]);
  });
  assert(!fs.existsSync(first));
});

const control={
  variable:'YMCC_PARSER_CONTROL_OUT',name:'parser-control',receipt:'rows.json',recordedRows:true,
  buildSource(){assert.fail('Rejected input reached source generation');},
  verify(){assert.fail('Rejected input reached native verification');},
};
function preserve(t,key){
  const saved=process.env[key];
  delete process.env[key];
  t.after(()=>{if(saved===undefined)delete process.env[key];else process.env[key]=saved;});
}

test('shared fixture compiler bounds entries and text and restores temp on failure',()=>{
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const env=()=>keys.map(k=>process.env[k]);
  const original=env(),dir=monitorMemoryTemp();
  let calls=0;
  const compiler=(text,options)=>{
    ++calls;
    assert.deepEqual(env(),keys.map(()=>dir));
    return {code:JSON.stringify(options)+text};
  };
  const run=(s,loader='ts',jsx=false)=>compileFixtureText(compiler,s,loader,jsx);
  const sample='x\ud800',first=run(sample);
  assert.equal(run(sample),first);
  assert.equal(calls,1);
  assert.notEqual(run('x\ufffd'),first);
  assert.notEqual(run(sample,'js'),first);
  assert.notEqual(run(sample,'ts',true),first);
  assert.throws(()=>compileFixtureText(()=>({code:{}}),sample,'ts',false),/compiler output/);
  assert.throws(()=>compileFixtureText(()=>{throw Error('injected')},sample,'ts',false),/injected/);
  assert.deepEqual(env(),original);
  run('oldest');
  for(let i=0;i<127;i++)run('entry'+i);
  let n=calls;run('oldest');assert.equal(calls,n);
  run('entry127');
  n=calls;run('oldest');assert.equal(calls,n+1);
  run(sample);
  for(let i=0;i<6;i++)run('x'.repeat(400000)+i);
  n=calls;run(sample);assert.equal(calls,n+1);
  const oversize='z'.repeat(2097152);
  n=calls;run(oversize);run(oversize);assert.equal(calls,n+2);
  assert.deepEqual(env(),original);
});

test('monitor report counts UTF-8 bytes including the optional final newline',()=>{
  const report={label:'监控'};
  const limit=1024*1024;
  report.label+='x'.repeat(limit-Buffer.byteLength(JSON.stringify(report,null,2)));
  const text=monitorReportJson(report);
  assert.equal(Buffer.byteLength(text),limit);
  assert.deepEqual(JSON.parse(text),report);
  assert.throws(()=>monitorReportJson(report,{trailingNewline:true}),/FILE_BYTES/);
  assert.throws(()=>monitorReportJson({label:report.label+'x'}),/FILE_BYTES/);
  assert.throws(()=>monitorReportJson(undefined),/INVALID_REPORT/);
  assert.equal(monitorReportJson({ok:true},{trailingNewline:true}),JSON.stringify({ok:true},null,2)+'\n');
});

test('monitor memory builds tolerate missing Sim but reject redirects and missing managed runs',t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const sim=path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim');
  const original=fs.lstatSync;
  let redirected=false;
  t.mock.method(fs,'mkdirSync',()=>assert.fail('unexpected scratch creation'));
  t.mock.method(fs,'lstatSync',(file,options)=>{
    if(file!==sim)return original(file,options);
    assert.equal(options?.throwIfNoEntry,false);
    return redirected?{isDirectory:()=>true,isSymbolicLink:()=>true}:undefined;
  });
  assert.equal(monitorMemoryTemp(),sim);
  process.env.YMCC_SIM_MANAGED_RUN=path.join(sim,'Runs','absent-memory-test');
  assert.throws(monitorMemoryTemp,/FIXTURE_STORAGE_INVALID_RUN/);
  delete process.env.YMCC_SIM_MANAGED_RUN;
  redirected=true;
  assert.throws(monitorMemoryTemp,/ordinary directories/);
});

test('boot export projection requires every mode, exact timings and no added fields',()=>{
  const requests=[];
  for(const mode of ['global','xbox','steam','xbox-steam']){
    for(const [outcome,stage] of [['running','steam-startup'],['power-retired','steam-startup'],
      ['already-claimed','claim'],['active-marked','active-boot']]){
      requests.push({bootModeStartup:{schema:1,attempt:1,mode,sourceRevision:859,outcome,stage,
        publication:stage==='steam-startup'?27:null,claim:stage==='claim'?'none':'confirmed',elapsedMs:8,stageMs:2}});
    }
  }
  const cases=requests.map(row=>({bootModeStartup:{...row.bootModeStartup,scope:'current-renderer-last-attempt;not-proof-of-hardware-application'}}));
  const check=(rows,inputs=requests)=>verifyBootProjection(inputs,rows.map(row=>JSON.stringify(row)).join('\r\n'));
  assert.equal(check(cases).passed,16);
  assert.throws(()=>check(cases.slice(1)));
  assert.throws(()=>check([cases[0],...cases.slice(0,-1)]));
  assert.throws(()=>check([...cases].reverse(),[...requests].reverse()));
  for(const patch of [{stageMs:3},{publication:28},{unexpected:'leak'},{scope:'applied'}]){
    const changed=structuredClone(cases);
    Object.assign(changed[0].bootModeStartup,patch);
    assert.throws(()=>check(changed));
  }
});

test('monitor object release verifies both objects before deleting either and retains the linked EXE',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const first='target.obj',second='monitor_lossless_window_selftest.obj';
  for(const drift of [true,false]){
    const dir=path.join(owned.root,drift?'changed':'original');
    fs.mkdirSync(dir);
    const file=name=>path.join(dir,name);
    for(const name of [first,second,'target.exe'])fs.writeFileSync(file(name),name,{flag:'wx'});
    assert.throws(()=>pinMonitorBuild(dir,'unrelated'),/Unsupported monitor build/);
    const build=pinMonitorBuild(dir,'target');
    if(drift){
      fs.appendFileSync(file(second),'changed');
      assert.throws(()=>build.releaseObject(),/artifact changed/);
      assert(fs.existsSync(file(first))&&fs.existsSync(file(second)));
      assert(!fs.existsSync(file('linked-artifacts.json')));
    }else{
      const removed=build.releaseObject();
      assert(!fs.existsSync(file(first))&&!fs.existsSync(file(second)));
      assert.deepEqual(removed,JSON.parse(fs.readFileSync(file('linked-artifacts.json'),'utf8')).objects);
      assert.deepEqual(removed.map(r=>path.basename(r.path)),[first,second]);
      assert.deepEqual(build.retire(true).removedObjects,removed);
    }
    assert.equal(fs.readFileSync(file('target.exe'),'utf8'),'target.exe');
  }
});

test('motion compiler rejects pre-existing symbols and leaves retained evidence alone',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const dir=owned.root,exe=path.join(dir,'mutant.exe');
  const leaves=['compiler.pdb','mutant.pdb'];
  let calls=0;
  const fake=retained=>motionCompiler({retained,spawnSync(){calls++;return {status:0};},
    logged:(_,r)=>r,success:r=>assert.equal(r.status,0)});
  for(const name of leaves){
    const file=path.join(dir,name);
    fs.writeFileSync(file,'prior',{flag:'wx'});
    assert.throws(()=>fake(false).compile(['/Zi'],'log',dir,{},exe),/Pre-existing motion debug symbols/);
    assert.equal(calls,0);
    assert.equal(fs.readFileSync(file,'utf8'),'prior');
    fs.unlinkSync(file);
  }
  const kept=path.join(dir,leaves[0]);
  fs.writeFileSync(kept,'retain',{flag:'wx'});
  assert.equal(fake(true).compile(['/Zi'],'log',dir,{},exe),null);
  assert.equal(fs.readFileSync(kept,'utf8'),'retain');
  assert.equal(calls,1);
});

test('shortcut transient build releases pinned objects and refuses substituted files',async t=>{
  const {pinShortcutBuild}=await import('./baseline_build_storage.mjs');
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  for(const mode of ['success','changed-object','changed-exe','existing-receipt']){
    const dir=path.join(owned.root,mode);
    fs.mkdirSync(dir);
    const stem=path.join(dir,'input-shortcut-real-route.fixture');
    const obj=stem+'.obj',exe=stem+'.exe',receipt=path.join(dir,'linked-artifacts.json');
    fs.writeFileSync(obj,Buffer.alloc(65537,7),{flag:'wx'});
    fs.writeFileSync(exe,'inert',{flag:'wx'});
    const build=pinShortcutBuild(dir);
    if(mode==='changed-object')fs.appendFileSync(obj,'changed');
    if(mode==='existing-receipt')fs.writeFileSync(receipt,'prior',{flag:'wx'});
    if(mode==='changed-object'||mode==='existing-receipt'){
      assert.throws(()=>build.releaseObject());
      assert(fs.existsSync(obj)&&fs.existsSync(exe));
      continue;
    }
    build.releaseObject();
    assert(!fs.existsSync(obj)&&fs.existsSync(exe));
    assert.equal(JSON.parse(fs.readFileSync(receipt)).object.bytes,65537);
    if(mode==='changed-exe'){
      fs.appendFileSync(exe,'changed');
      assert.throws(()=>build.retire(false));
      assert(fs.existsSync(exe));
    }else{
      build.retire(false);
      assert.deepEqual(fs.readdirSync(dir),['linked-artifacts.json']);
    }
  }
});

test('settings baseline retires only the unchanged pair after success',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const pair=(label,content='object')=>{
    const dir=path.join(owned.root,label);
    fs.mkdirSync(dir);
    const obj=path.join(dir,'settings-baseline-native.obj'),exe=path.join(dir,'settings-baseline-native.exe');
    fs.writeFileSync(obj,content,{flag:'wx'});
    fs.writeFileSync(exe,'program',{flag:'wx'});
    return {obj,exe,build:pinBaselineBuild(dir)};
  };
  const payload=Buffer.alloc(65536*2+17,0x6a);
  payload[65536]=0;payload[payload.length-1]=0xff;
  const large=pair('multi-chunk',payload);
  const [row]=large.build.releaseObject();
  assert.equal(row.bytes,payload.length);
  assert.equal(row.sha256,createHash('sha256').update(payload).digest('hex'));
  assert.deepEqual(large.build.retire(false).removedObject,row);
  for(const keep of [false,true]){
    const {obj,exe,build}=pair('retire-'+keep);
    build.releaseObject();
    assert(!fs.existsSync(obj)&&fs.existsSync(exe));
    const receipt=build.retire(keep);
    assert(!fs.existsSync(obj));
    assert.equal(fs.existsSync(exe),keep);
    assert.equal(receipt.executable.retained,keep);
    assert.equal(receipt.executable.sha256,createHash('sha256').update('program').digest('hex'));
    assert.equal(receipt.removedObject.bytes,6);
  }
  const replaced=pair('replaced');
  fs.renameSync(replaced.exe,replaced.exe+'.prior');
  fs.writeFileSync(replaced.exe,'program',{flag:'wx'});
  assert.throws(()=>replaced.build.releaseObject(),/artifact changed/);
  assert(fs.existsSync(replaced.obj)&&fs.existsSync(replaced.exe));
  const changed=pair('changed');
  fs.writeFileSync(changed.obj,'tamper');
  assert.throws(()=>changed.build.releaseObject(),/artifact changed/);
  assert(fs.existsSync(changed.obj)&&fs.existsSync(changed.exe));
  const linked=pair('linked');
  fs.linkSync(linked.exe,linked.exe+'.alias');
  try{
    assert.throws(()=>linked.build.releaseObject(),/shared output file/);
    assert(fs.existsSync(linked.obj)&&fs.existsSync(linked.exe));
  }finally{fs.unlinkSync(linked.exe+'.alias');}
  const late=pair('late-change');
  late.build.releaseObject();
  fs.writeFileSync(late.exe,'changed');
  assert.throws(()=>late.build.retire(false),/artifact changed/);
  assert.equal(fs.readFileSync(late.exe,'utf8'),'changed');
  const foreign=pair('late-object');
  foreign.build.releaseObject();
  fs.writeFileSync(foreign.obj,'other',{flag:'wx'});
  assert.throws(()=>foreign.build.retire(false),/replacement object/);
  assert(fs.existsSync(foreign.exe));
});

test('settings baseline preparation and execution refuse output outside Sim before compilation',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  delete env.YMCC_BASELINE_KEEP_EXE;
  const preload='--import=data:text/javascript;base64,'+Buffer.from('import fs from "node:fs";fs.mkdirSync=fs.writeFileSync=()=>{throw Error("unexpected write")}').toString('base64');
  for(const entry of ['prepare','selftest']){
    for(const suffix of ['Temp/legacy','Testing/YMCC/Evidence/Build/Sim/Cache/invalid']){
      const result=spawnSync(process.execPath,[preload,'tools/settings_baseline_native_'+entry+'.mjs'],{
        windowsHide:true,timeout:5000,encoding:'utf8',env:{...env,YMCC_BASELINE_EVIDENCE:'G:/YeManCC-Work/'+suffix},
      });
      assert.ifError(result.error);
      assert.equal(result.status,1);
      assert.match(result.stderr,/Error: FIXTURE_STORAGE_OUTPUT_ESCAPE/);
    }
  }
});

test('HUD module storage preserves exact bytes only on request and protects prior reports',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const source=Buffer.from('export const check=()=>42;');
  const sha256=createHash('sha256').update(source).digest('hex');
  const name='host-under-test.mjs',report='HOST-STARTUP-SELFTEST.json';
  const run=async ({loadModule,emitArtifact})=>{
    const m=await loadModule(source);
    assert.equal(m.check(),42);
    emitArtifact(report,'{"ok":true}');
  };
  const original=process.argv;
  try{
    process.argv=original.slice(0,2);
    await withHudModule('host',undefined,run);
    assert.deepEqual(fs.readdirSync(owned.root),[]);
    await assert.rejects(withHudModule('host','G:/YeManCC-Work/Temp/old',run),/OUTPUT_ESCAPE/);
    const compact=path.join(owned.root,'compact');
    await withHudModule('host',compact,run);
    const receipt=dir=>JSON.parse(fs.readFileSync(path.join(dir,'host-bundle.json'),'utf8'));
    assert.deepEqual(receipt(compact),{name,bytes:source.length,sha256,retained:false});
    assert(!fs.existsSync(path.join(compact,name)));
    await assert.rejects(withHudModule('host',compact,run),/already exists/);
    assert.equal(fs.readFileSync(path.join(compact,report),'utf8'),'{"ok":true}');
    const oversized=path.join(owned.root,'oversized');
    await assert.rejects(withHudModule('host',oversized,({emitArtifact})=>emitArtifact(report,'x'.repeat(1024*1024+1))),/FILE_BYTES/);
    assert.deepEqual(fs.readdirSync(oversized),[]);
    process.argv.push('--keep-bundle');
    await assert.rejects(withHudModule('host',undefined,run),/explicit HUD output/);
    const kept=path.join(owned.root,'kept');
    await withHudModule('host',kept,run);
    assert.deepEqual(receipt(kept),{name,bytes:source.length,sha256,retained:true});
    assert.deepEqual(fs.readFileSync(path.join(kept,name)),source);
  }finally{process.argv=original;}
});

test('HUD audit rejects a changed authority before starting the compiler',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const dir=path.join(owned.root,'host'),config=path.join(dir,'config.json');
  fs.mkdirSync(dir);
  const authoritySha256=createHash('sha256').update('{}').digest('hex');
  fs.writeFileSync(path.join(owned.root,'tools.before.json'),'{"changed":true}',{flag:'wx'});
  fs.writeFileSync(config,JSON.stringify({authoritySha256,traceFile:path.join(dir,'runtime.json')}),{flag:'wx'});
  const child=spawnSync(process.execPath,['tools/ymcc_sim/global/monitor-owned-close-consumer/runtime.mjs'],{
    windowsHide:true,timeout:5000,encoding:'utf8',
    env:{...bootFixtureChildEnvironment(owned.root),YMCC_MONITOR_CLOSE_CONFIG:config},
  });
  assert.ifError(child.error);
  assert.equal(child.status,1);
  assert.match(child.stderr,/Error: HUD_TOOL_AUTHORITY_CHANGED/);
  assert.deepEqual(fs.readdirSync(dir),['config.json']);
});

test('parser rejects unbounded or malformed archive rows before compilation',t=>{
  preserve(t,control.variable);
  preserve(t,'YMCC_MONITOR_MACHINE_ROWS');
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  t.mock.method(childProcess,'spawnSync',()=>assert.fail('Invalid input requested storage or compilation'));
  const valid={name:'CPU',unit:'W',value:12,sensorIndex:1};
  const input=[
    ['oversized',' '.repeat(1024*1024+1),/exceeds 1 MiB/],
    ['empty',JSON.stringify({rows:[]}),/unavailable or out of bounds/],
    ['too-many',JSON.stringify({rows:Array(4097).fill(valid)}),/unavailable or out of bounds/],
    ...Object.entries({name:'x'.repeat(256),unit:'x'.repeat(16),sensorIndex:32,value:'unknown'})
      .map(([field,value])=>[field,JSON.stringify({rows:[{...valid,[field]:value}]}),/row invalid/]),
  ];
  for(const [name,text,error] of input){
    const file=path.join(owned.root,name+'.json');
    fs.writeFileSync(file,text,{flag:'wx'});
    process.env.YMCC_MONITOR_MACHINE_ROWS=file;
    assert.throws(()=>runPublicationParser(control),error);
    assert.equal(fs.readFileSync(file,'utf8'),text);
  }
});

test('parser rejects conflicting destinations and never replaces an existing receipt',t=>{
  preserve(t,control.variable);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  process.env[control.variable]='G:/YeManCC-Work/Build/Tasks/old-parser';
  assert.throws(()=>runPublicationParser(control),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  process.env[control.variable]=owned.root;
  const file=path.join(owned.root,control.receipt);
  fs.writeFileSync(file,'preserve',{flag:'wx'});
  assert.throws(()=>runPublicationParser({...control,report:'../outer.json'}),/Invalid or duplicate/);
  assert.throws(()=>runPublicationParser({...control,report:'ROWS.JSON'}),/Invalid or duplicate/);
  assert.throws(()=>runPublicationParser(control),/Report already exists/);
  assert.deepEqual(fs.readdirSync(owned.root),[control.receipt]);
  assert.equal(fs.readFileSync(file,'utf8'),'preserve');
});

test('parser returns scratch and does not hide the original error when log publication fails',t=>{
  preserve(t,control.variable);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  process.env[control.variable]=owned.root;
  const failure=Error('controlled generation failure');
  const logFile='parser.log',log=path.join(owned.root,logFile);
  const fail={...control,recordedRows:false,logFile,buildSource(){
    fs.writeFileSync(log,'preserve',{flag:'wx'});
    throw failure;
  }};
  assert.throws(()=>runPublicationParser(fail),error=>error instanceof AggregateError&&
    error.cause===failure&&error.errors[1]?.code==='EEXIST');
  assert.deepEqual(fs.readdirSync(owned.root),[logFile]);
  assert.equal(fs.readFileSync(log,'utf8'),'preserve');
});

test('oversized parser diagnostics keep a labelled, bounded tail and return compiler scratch',t=>{
  preserve(t,control.variable);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  process.env[control.variable]=owned.root;
  const logFile='large.log';
  const failure=Error('x'.repeat(1024*1024)+'last diagnostic');
  assert.throws(()=>runPublicationParser({...control,recordedRows:false,logFile,
    buildSource(){throw failure;}}),error=>error===failure);
  assert.deepEqual(fs.readdirSync(owned.root),[logFile]);
  const bytes=fs.readFileSync(path.join(owned.root,logFile));
  assert.equal(bytes.length,1024*1024);
  assert(bytes.toString().startsWith('[log truncated:'));
  assert(bytes.toString().endsWith('last diagnostic\n'));
});

test('settings reject missing archives, unsupported selectors and duplicate sweeps before writes',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const output=path.join(owned.root,'reports');
  const env={...bootFixtureChildEnvironment(owned.root),YMCC_HWINFO_BUFFER_OUT:output,
    YMCC_HWINFO_PROJECTION_OUT:output,YMCC_HWINFO_BUFFER_BEFORE:path.join(owned.root,'missing.h')};
  for(const [entry,args,expected] of [
    ['buffer',[],/Historical HWiNFO input is missing/],
    ['projection',['--unknown'],/Unknown or duplicate/],
    ['projection',Array(2).fill('--fixture-policy-final-readback'),/Unknown or duplicate/],
    ['projection',['--fixture-policy-write-boundaries','--fixture-policy-receipt-boundaries'],/already included/],
  ]){
    const result=spawnSync(process.execPath,['tools/monitor_hwinfo_settings_'+entry+'_selftest.mjs',...args],
      {env,encoding:'utf8',windowsHide:true,timeout:5000});
    assert.ifError(result.error);
    assert.equal(result.status,1);
    assert.match(result.stderr,expected);
    assert.deepEqual(fs.readdirSync(owned.root),[]);
  }
});

test('settings refuse stale outputs and record a bounded failure without overwriting',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const explicit=path.join(owned.root,'new');
  const fail={name:'controlled',inputs:[],explicit,source(){throw Error('x'.repeat(10000)+'end');}};
  assert.throws(()=>replaySettings({...fail,explicit:'G:/YeManCC-Work/Build/Tasks/stale'}),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  assert.throws(()=>replaySettings(fail),/end$/);
  const file=path.join(explicit,'FAILURE.json');
  const saved=readSettingsResult(file);
  assert.equal(saved.reason.length,4096);
  assert(saved.reason.endsWith('end'));
  assert.throws(()=>replaySettings(fail),/receipt already exists/);
  assert.deepEqual(readSettingsResult(file),saved);
  assert.deepEqual(fs.readdirSync(explicit),['FAILURE.json']);
  const existing=path.join(owned.root,'RESULT.json');
  fs.writeFileSync(existing,' '.repeat(1024*1024+1),{flag:'wx'});
  assert.throws(()=>readSettingsResult(existing),/exceeds 1 MiB/);
  assert.throws(()=>replaySettings({...fail,explicit:owned.root}),/receipt already exists/);
  assert.equal(fs.statSync(existing).size,1024*1024+1);
});

test('settings do not publish failure receipts to a replaced directory',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const explicit=path.join(owned.root,'new');
  const failure=Error('controlled replacement');
  assert.throws(()=>replaySettings({name:'controlled',inputs:[],explicit,source(){
    const original=displayOwnerDirectory(explicit);
    const saved=displayOwnerDirectory(path.join(owned.root,'original'));
    assert.equal(path.dirname(original),owned.root);
    assert.equal(path.dirname(saved),owned.root);
    fs.renameSync(original,saved);
    fs.mkdirSync(original);
    throw failure;
  }}),error=>error instanceof AggregateError&&error.cause===error.errors[0]&&
    error.cause.cause===failure&&/replaced settings output/.test(error.cause.errors[1].message)&&
    /refuses replaced output/.test(error.errors[1].message));
  assert.deepEqual(fs.readdirSync(explicit),[]);
});

const storage=path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim');
test('layout replay refuses oversized HTML, stale outputs and unowned artifacts before browser launch',async t=>{
  const variable='YMCC_LAYOUT_CONTROL_OUT';
  preserve(t,variable);
  const saved=process.argv;
  process.argv=saved.slice(0,2);
  t.after(()=>{process.argv=saved;});
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const options={variable,name:'layout-control',html:'<body>test</body>',receipt:'RESULT.json'};
  const reject=()=>assert.fail('Invalid output reached the browser');
  await assert.rejects(replayLayout({...options,html:'x'.repeat(8*1024*1024+1)},reject),/exceeds 8 MiB/);
  await assert.rejects(replayLayout({...options,folder:'../other'},reject),/Invalid layout output/);
  process.argv.push('--keep-artifacts');
  await assert.rejects(replayLayout(options,reject),/only with an explicit/);
  process.env[variable]='G:/YeManCC-Work/Build/Tasks/old-layout';
  await assert.rejects(replayLayout(options,reject),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  process.env[variable]=owned.root;
  const original=path.join(owned.root,'RESULT.json');
  fs.writeFileSync(original,'preserve',{flag:'wx'});
  await assert.rejects(replayLayout(options,reject),/fresh output directory/);
  assert.deepEqual(fs.readdirSync(owned.root),['RESULT.json']);
  assert.equal(fs.readFileSync(original,'utf8'),'preserve');
});
test('HUD build retains only served assets, rejects stale evidence, and returns temporary builds after failure',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  let builds=0, web, fail=false;
  t.mock.method(childProcess,'spawnSync',(exe,args,options)=>{
    if(exe!==process.execPath)return spawnSync(exe,args,options);
    builds++;
    assert.equal(args[1],'build');
    web=displayOwnerDirectory(args[args.indexOf('--outDir')+1]);
    assert.equal(path.dirname(web),options.env.TEMP);
    assert.equal(path.dirname(path.dirname(path.dirname(web))),owned.root);
    fs.mkdirSync(web);
    fs.mkdirSync(path.join(web,'assets'));
    fs.writeFileSync(path.join(web,'hud-output.html'),'page',{flag:'wx'});
    fs.writeFileSync(path.join(web,'assets/main.js'),'code',{flag:'wx'});
    fs.writeFileSync(path.join(web,'unused.bin'),'not requested',{flag:'wx'});
    return {status:fail?1:0,stdout:'',stderr:fail?'controlled build failure':''};
  });
  const read=({read,entry,checks})=>{
    assert.equal(read(entry).toString(),'page');
    assert.equal(read('assets/main.js').toString(),'code');
    assert.equal(read('assets/main.js').toString(),'code');
    assert.throws(()=>read('../other.js'),/Unexpected HUD asset/);
    checks.push('loaded');
  };
  const output=name=>path.join(owned.root,name);
  const record=name=>JSON.parse(fs.readFileSync(path.join(output(name),'HUD-OUTPUT-ARTIFACT.json')));
  const first=await replayHudArtifact('--build',output('built'),read);
  assert.equal(first.retainedBytes,8);
  assert(!fs.existsSync(web));
  const saved=record('built');
  assert.equal(saved.storage.buildUsage.files,3);
  assert.equal(saved.storage.buildUsage.bytes,21);
  assert(!fs.existsSync(path.join(saved.dist,'unused.bin')));
  await assert.rejects(replayHudArtifact('--build',output('built'),read),/already exists/);
  assert.equal(builds,1);
  assert.deepEqual(record('built'),saved);
  assert.throws(()=>replayHudArtifact(saved.dist,path.join(saved.dist,'output'),read),/must not modify/);
  await replayHudArtifact(saved.dist,output('replay'),read);
  assert.equal(record('replay').storage.retainedBytes,0);
  assert.deepEqual(record('replay').artifactHashes,saved.artifactHashes);
  await assert.rejects(replayHudArtifact('--build',output('drift'),context=>{
    read(context);
    fs.appendFileSync(path.join(web,'assets/main.js'),'changed');
  }),/Changed HUD build resource/);
  assert(!record('drift').ok);
  assert(!fs.existsSync(web));
  await assert.rejects(replayHudArtifact('--build',output('oversize'),({read})=>{
    fs.truncateSync(path.join(web,'assets/main.js'),8*1024*1024+1);
    read('assets/main.js');
  }),/asset budget exceeded/);
  assert(!record('oversize').ok);
  assert.deepEqual(fs.readdirSync(output('oversize')),['HUD-OUTPUT-ARTIFACT.json']);
  fail=true;
  await assert.rejects(replayHudArtifact('--build',output('failed'),()=>assert.fail()),/controlled build failure/);
  assert(!record('failed').ok);
  assert.deepEqual(fs.readdirSync(output('failed')),['HUD-OUTPUT-ARTIFACT.json']);
});
test('HUD replay keeps the archive read-only, checks for input changes and does not replace a report',t=>{
  const variable='YMCC_CONTROL_HUD_OUT',input='YMCC_CONTROL_HUD_INPUT';
  preserve(t,variable);
  preserve(t,input);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const archive=path.join(owned.root,'archive.json'),dir=path.join(owned.root,'proof');
  const open=()=>openHudReplay(variable,'frames.json','result.json');
  fs.writeFileSync(archive,'[1]',{flag:'wx'});
  process.env[input]=archive;
  open().write({ok:true});
  assert.deepEqual(fs.readdirSync(owned.root),['archive.json']);
  process.env[variable]=dir;
  const pending=open();
  fs.writeFileSync(archive,'[2]');
  assert.throws(()=>pending.write({ok:true}),/input changed/);
  assert(!fs.existsSync(path.join(dir,'result.json')));
  const current=open();
  assert.deepEqual(current.data,[2]);
  current.write({ok:true});
  assert.throws(open,/requires a fresh receipt/);
  const result=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));
  assert.equal(result.input.bytes,3);
  assert.equal(result.input.name,'archive.json');
  assert.equal(fs.readFileSync(archive,'utf8'),'[2]');
});
test('shared monitor output refuses old roots, area roots and managed escapes',t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  for(const dir of ['G:/YeManCC-Work/Build/Tasks/old','G:/YeManCC-Work/Temp/old',
    storage,...['Runs','Temp','Cache/sample','Runs-other/test'].map(file=>path.join(storage,file))]){
    assert.throws(()=>resolveHwinfoOutput(dir),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  }
  const owned=createFixtureCaseScratch(path.join(storage,'Runs'));
  t.after(()=>owned.remove());
  process.env.YMCC_SIM_MANAGED_RUN=owned.root;
  t.mock.method(childProcess,'spawnSync',()=>assert.fail('Managed output queried admission twice'));
  assert.throws(()=>resolveHwinfoOutput(path.join(storage,'Temp','other')),/OUTPUT_ESCAPE/);
  assert.throws(()=>resolveHwinfoOutput(path.join(storage,'Runs','other')),/OUTPUT_ESCAPE/);
  const dir=path.join(owned.root,'result');
  assert.equal(withHwinfoFixtureOutput(dir,'owned',out=>path.resolve(out)),dir);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('boot output checks capacity before mkdir and restores temp on every exit',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const target=path.join(owned.root,'attempt');
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const previous=keys.map(key=>process.env[key]);
  const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},
    canReserveRun:false,blockedBy:'TOTAL_BYTES',writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
  const run=action=>withBootFixtureOutput(['--out-dir',target],action);
  assert.throws(()=>run(()=>assert.fail()),/RESERVATION_DENIED: TOTAL_BYTES/);
  assert(!fs.existsSync(target));
  status.canReserveRun=true;
  const failure=Error('controlled boot failure');
  await assert.rejects(run(async out=>{
    await Promise.resolve();
    assert.equal(out,target);
    for(const name of keys)assert.equal(process.env[name],target);
    fs.writeFileSync(path.join(out,'prior'),'1234',{flag:'wx'});
    throw failure;
  }),e=>e===failure);
  assert.deepEqual(keys.map(key=>process.env[key]),previous);
  await assert.rejects(run(async out=>{
    await Promise.resolve();
    fs.writeFileSync(path.join(out,'extra'),'5',{flag:'wx'});
  }),/RUN_BYTES/);
  assert.deepEqual(keys.map(key=>process.env[key]),previous);
  assert.equal(fs.readFileSync(path.join(target,'prior'),'utf8'),'1234');
  assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
});
if(!process.env.YMCC_SIM_MANAGED_RUN)test('boot CLI writers refuse a competing writer before building or creating evidence',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  env.SELENIUM_REMOTE_URL='blocked-for-fixture-test';
  await withBootFixtureOutput([path.join(owned.root,'first')],async()=>{
    await Promise.resolve();
    for(const [entry,flags] of [
      ['boot_modes',['--case','global mouse defaults to automatic YMCC and explicit scene overrides remain independent']],
      ['boot_modes_browser',['--editor-memory-only']],
      ['boot_modes_file_ui',['--owned-native-reuse']],
      ['boot_mode_startup',[]],
      ['gyro_steam_boot_modes',[]],
      ['input_startup_policy_browser',[]],
    ]){
      const out=path.join(owned.root,entry);
      const result=spawnSync(process.execPath,['tools/'+entry+'_selftest.mjs','--out-dir',out,...flags],
        {env,encoding:'utf8',windowsHide:true,timeout:10000});
      assert.ifError(result.error);
      assert.equal(result.status,1);
      assert.match(result.stderr,/Error: FIXTURE_STORAGE_BUSY: standalone/);
      assert(!fs.existsSync(out));
    }
  });
  assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
});

test('Steam-only scratch is temporary and explicit evidence stays separate',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {syncBuiltinESMExports}=await import('node:module');
  const previous=process.argv, exitCode=process.exitCode, cwd=process.cwd();
  const owned=createFixtureCaseScratch();
  t.after(owned.remove);
  const explicit=path.join(owned.root,'explicit');
  const invoked=[];
  let profile;
  const stub=t.mock.method(childProcess,'spawnSync',(cmd,args,options)=>{
    if(cmd.endsWith('pwsh.exe')){
      profile=args.at(-1).match(/-ScratchProfile ([a-z-]+)/)[1];
      return {status:0,stdout:JSON.stringify({writerMutex:'absent',standaloneWriter:'present',
        policy:{root:storage,runBytes:1024,runEntries:10,minimumFreeBytes:1},canReserveRun:true})};
    }
    assert.equal(cmd,'fixture-python');
    assert.equal(args[0],'-B');
    assert.equal(path.basename(args[1]),'sleep_steam_only_selftest.py');
    const target=args.at(-1);
    assert.equal(args.at(-2),'--output');
    assert.equal(options.env.YMCC_RESIDENCY_RESERVED_OUTPUT,target);
    assert.equal(options.env.YMCC_STEAM_ONLY_SCRATCH,profile==='native-scratch'?target:'');
    assert(Number.isInteger(options.stdio[0]));
    fs.writeFileSync(path.join(target,'marker'),'control',{flag:'wx'});
    invoked.push({profile,target});
    return {status:0};
  });
  const invoke=(mode,out,...args)=>{
    process.argv=[process.execPath,'standalone.mjs','sleep_steam_only_selftest.py',mode,out,'fixture-python',...args];
    return import('./sleep_residency/standalone.mjs?control='+mode+args.length);
  };
  try{
    syncBuiltinESMExports();
    await assert.rejects(invoke('scratch','-','--prepare-only'),/INVALID_SLEEP_ENTRY/);
    await invoke('scratch','-');
    assert.equal(invoked[0].profile,'native-scratch');
    assert(!fs.existsSync(invoked[0].target));
    await invoke('fresh',explicit,'--output',explicit);
    assert.deepEqual(invoked[1],{profile:'standalone-output',target:explicit});
    assert.equal(fs.readFileSync(path.join(explicit,'marker'),'utf8'),'control');
    assert.equal(invoked.length,2);
  }finally{
    stub.mock.restore();syncBuiltinESMExports();
    process.argv=previous;process.exitCode=exitCode;process.chdir(cwd);
  }
});
test('target policy asynchronous worker failure releases its owned snapshot',()=>{
  const inject=`import {isMainThread,workerData} from 'node:worker_threads';
    if(!isMainThread)queueMicrotask(()=>{throw Error('injected-async '+workerData.out)});`;
  const child=spawnSync(process.execPath,['--import=data:text/javascript;base64,'+Buffer.from(inject).toString('base64'),
    'tools/virtual_target_policy_selftest.mjs','--current-only'],{encoding:'utf8',windowsHide:true,timeout:20000});
  assert.ifError(child.error);
  const match=child.stderr.match(/Error: injected-async (.*lc-[a-zA-Z0-9]{6})/);
  assert(match,child.stderr.slice(-512));
  assert.equal(child.status,1);
  assert(!fs.existsSync(match[1]));
});

test('mouse fixture retires only the unchanged pair after a successful run',async ()=>{
  const {pinMouseBuild}=await import('./desktop_mouse_fixture_output.mjs');
  const {withMotionOutput}=await import('./hc_reviewed_calibration/toolchain.mjs');
  await withMotionOutput(path.resolve('../../..'),undefined,async dir=>{
    const exe=path.join(dir,'test.exe'),obj=path.join(dir,'test.obj');
    fs.writeFileSync(exe,'synthetic');
    fs.writeFileSync(obj,'original');
    const stale=pinMouseBuild(dir);
    fs.writeFileSync(obj,'modified');
    assert.throws(stale,/Mouse build changed/);
    assert.equal(fs.readFileSync(obj,'utf8'),'modified');
    assert.equal(fs.readFileSync(exe,'utf8'),'synthetic');
    const retire=pinMouseBuild(dir);
    retire();
    assert.deepEqual(fs.readdirSync(dir),['build-hashes.json']);
    const pins=JSON.parse(fs.readFileSync(path.join(dir,'build-hashes.json')));
    assert.deepEqual(pins.map(x=>x.bytes),[9,8]);
    assert.equal(pins[1].sha256,createHash('sha256').update('modified').digest('hex'));
  });
});

test('shared native scratch refuses prior fixed and legacy slots before exclusive creation',t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const root=path.join(storage,'Temp'),slot=path.join(root,'hwinfo-native-scratch-single');
  const read=fs.readdirSync;
  const run=fn=>withHwinfoFixtureOutput(null,'native-scratch',fn);
  for(const name of ['hwinfo-native-scratch-KQ282a','hwinfo-native-scratch-single']){
    const stub=t.mock.method(fs,'readdirSync',(p,...args)=>p===root&&!args.length?[name]:read(p,...args));
    try{assert.throws(()=>run(()=>assert.fail()),/FIXTURE_STORAGE_PENDING_SCRATCH/);}
    finally{stub.mock.restore();}
  }
  run(dir=>assert.equal(path.resolve(dir),slot));
  assert(!fs.existsSync(slot));
});

test('calibration scratch bounds startup failure, changed owner and output overflow',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {withCalibrationRun,reclaimOwnedFixtureScratch}=await import('./hc_reviewed_calibration/toolchain.mjs');
  const workspace=path.resolve('../../..');
  const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},
    canReserveRun:false,blockedBy:'TOTAL_ENTRIES',writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',(_exe,args)=>{
    assert.match(args.at(-1),/-ScratchProfile native-scratch /);
    return {status:0,stdout:JSON.stringify(status)};
  });
  const run=fn=>withCalibrationRun(workspace,true,fn);
  const vars=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','DOTNET_CLI_HOME','NUGET_PACKAGES','NUGET_HTTP_CACHE_PATH'];
  const previous=vars.map(key=>process.env[key]);
  await assert.rejects(run(()=>assert.fail()),/RESERVATION_DENIED/);
  status.canReserveRun=true;
  let dir;
  const read=fs.readdirSync;
  await assert.rejects(withCalibrationRun(path.join(workspace,'Mainline'),true,()=>assert.fail()),
    /FIXTURE_STORAGE_WORKSPACE_MISMATCH/);
  const simulated=t.mock.method(fs,'readdirSync',(p,...args)=>{
    if(p===path.join(storage,'Temp')&&!args.length)return ['lc-ab1234'];
    return read(p,...args);
  });
  try{
    await assert.rejects(run(()=>assert.fail()),/FIXTURE_STORAGE_PENDING_SCRATCH: .*lc-ab1234/);
    assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
  }finally{simulated.mock.restore();}
  await assert.rejects(run(out=>{
    dir=out;
    assert.equal(out,path.join(storage,'Temp','lc-single'));
    for(const key of vars)assert.equal(process.env[key],key.startsWith('NUGET_')?path.join(dir,key):dir);
    throw Error('injected setup failure');
  }),/injected setup failure/);
  assert.deepEqual(vars.map(key=>process.env[key]),previous);
  await run(async out=>{
    await Promise.resolve();
    assert.equal(out,dir);
    assert.equal(process.env.TEMP,out);
  });
  assert.deepEqual(vars.map(key=>process.env[key]),previous);
  assert(!fs.existsSync(dir));
  await assert.rejects(run(out=>{
    dir=out;
    fs.writeFileSync(path.join(out,'size'),'12345');
  }),/FIXTURE_STORAGE_RUN_BYTES/);
  assert(!fs.existsSync(dir));
  // Simulate a lost child receipt without starting a child. Retire only
  // the empty test-owned directory after proving the next run is refused.
  let simulatedOwner;
  try {
    await assert.rejects(withCalibrationRun(workspace,true,out=>{
      dir=out;
      simulatedOwner=fs.lstatSync(out,{bigint:true});
    },()=>false),/FIXTURE_STORAGE_CHILD_UNCONFIRMED/);
    assert.deepEqual(vars.map(key=>process.env[key]),previous);
    assert.deepEqual(fs.readdirSync(dir),[]);
    await assert.rejects(run(()=>assert.fail()),/FIXTURE_STORAGE_PENDING_SCRATCH/);
  } finally {
    if(simulatedOwner&&fs.existsSync(dir))reclaimOwnedFixtureScratch(workspace,dir,simulatedOwner);
  }
  const originalFailure=Error('injected fixture failure');
  await assert.rejects(run(async out=>{
    dir=out;
    fs.writeFileSync(path.join(out,'overflow'),'12345');
    throw originalFailure;
  }),error=>error instanceof AggregateError && error.cause===originalFailure &&
    error.errors[0]===originalFailure && /FIXTURE_STORAGE_RUN_BYTES/.test(error.errors[1].message));
  assert(!fs.existsSync(dir));
  assert.deepEqual(vars.map(key=>process.env[key]),previous);
  await run((out,retire)=>{
    const original=fs.lstatSync(out,{bigint:true});
    const moved=out+'-moved';
    assert(!fs.existsSync(moved));
    fs.renameSync(out,moved);
    try{
      fs.mkdirSync(out);
      const replacement=fs.lstatSync(out,{bigint:true});
      try{
        const marker=path.join(out,'marker');
        fs.writeFileSync(marker,'test');
        assert.throws(retire,/replaced calibration scratch/);
        assert.equal(fs.readFileSync(marker,'utf8'),'test');
      }finally{reclaimOwnedFixtureScratch(workspace,out,replacement);}
    }finally{reclaimOwnedFixtureScratch(workspace,moved,original);}
  });
  assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
});

test('generic fixed slot refuses concurrent use and legacy residue without random fallback',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {withStandaloneWriter}=await import('./hwinfo_fixture_output.mjs');
  const status={policy:{root:storage,runBytes:4096,runEntries:8,minimumFreeBytes:1},
    canReserveRun:true,writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
  const use=fn=>withHwinfoFixtureOutput(null,'generic-slot-check',fn);
  await withStandaloneWriter(async()=>{
    let slot;
    await use(async dir=>{
      slot=dir;
      assert.equal(path.basename(dir),'hwinfo-generic-slot-check-single');
      await Promise.resolve();
      assert.throws(()=>use(()=>assert.fail()),/FIXTURE_STORAGE_PENDING_SCRATCH/);
      assert.deepEqual(fs.readdirSync(dir),[]);
    });
    assert(!fs.existsSync(slot));
    const read=fs.readdirSync;
    const mock=t.mock.method(fs,'readdirSync',function(dir,...args){
      const entries=read.call(fs,dir,...args);
      return path.relative(dir,path.dirname(slot))===''&&!args.length?[...entries,'HWINFO-GENERIC-SLOT-CHECK-A0b123']:entries;
    });
    try{assert.throws(()=>use(()=>assert.fail()),/FIXTURE_STORAGE_PENDING_SCRATCH/);}
    finally{mock.mock.restore();}
    await use(dir=>assert.equal(dir,slot));
    assert(!fs.existsSync(slot));
  });
});

test('standalone scratch checks capacity and shares only a live writer reservation',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {withStandaloneWriter}=await import('./hwinfo_fixture_output.mjs');
  const status={policy:{root:storage,runBytes:4096,runEntries:8,minimumFreeBytes:1},
    canReserveRun:false,blockedBy:'TOTAL_ENTRIES',writerMutex:'absent',standaloneWriter:'present'};
  let queries=0,attempts=0;
  t.mock.method(childProcess,'spawnSync',()=>{
    queries++;
    return {status:0,stdout:JSON.stringify(status)};
  });
  const mkdir=fs.mkdirSync;
  t.mock.method(fs,'mkdirSync',function(dir,...args){
    if(path.basename(dir)!=='hwinfo-capacity-check-single')return mkdir.call(fs,dir,...args);
    attempts++;
    throw Error('scratch creation reached');
  });
  const scratch=()=>withHwinfoFixtureOutput(null,'capacity-check',()=>assert.fail());
  const query=childProcess.spawnSync;
  const nativeProfiles=['sleep-api','session-cleanup','snapshot-envelope','amd-d3d-used','text-routing-bounds','gpu-active-copy','gpu-active-slots','fold-length','fold-search','sensor-classification','gpu-family-routing','cpu-unit-gates'];
  for(const prefix of nativeProfiles){
    assert.throws(()=>withHwinfoFixtureOutput(null,prefix,()=>assert.fail()),/RESERVATION_DENIED: TOTAL_ENTRIES/);
    assert.match(query.mock.calls.at(-1).arguments[1].at(-1),/-ScratchProfile monitor-native /);
  }
  assert.equal(queries,nativeProfiles.length);
  queries=0;
  assert.throws(scratch,/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert.equal(attempts,0);
  status.canReserveRun=true;
  let resume,later;
  await withStandaloneWriter(async()=>{
    await Promise.resolve();
    assert.throws(scratch,/scratch creation reached/);
    assert.equal(queries,2);
    later=new Promise(resolve=>{resume=resolve;}).then(scratch);
  });
  status.canReserveRun=false;
  resume();
  await assert.rejects(later,/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert.equal(queries,3);
  assert.equal(attempts,1);
});

test('standalone storage refuses unavailable space before creating reports and checks async output',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const dir=path.join(owned.root,'reports');
  const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},canReserveRun:false,blockedBy:'TOTAL_ENTRIES',
    writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
  const output=run=>withHwinfoFixtureOutput(dir,'control',run);
  const fresh=path.join(owned.root,'sleep','selected');
  assert.throws(()=>withFreshFixtureOutput(fresh,()=>assert.fail()),/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert(!fs.existsSync(path.dirname(fresh)));
  assert.throws(()=>output(()=>assert.fail()),/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert(!fs.existsSync(dir));
  status.canReserveRun=true;
  status.writerMutex='unknown';
  assert.throws(()=>output(()=>assert.fail()),/FIXTURE_STORAGE_BUSY/);
  status.writerMutex='absent';
  status.standaloneWriter='absent';
  assert.throws(()=>output(()=>assert.fail()),/WRITER_NOT_VISIBLE/);
  status.standaloneWriter='present';
  assert(!fs.existsSync(dir));
  await assert.rejects(withFreshFixtureOutput(fresh,async (target,env)=>{
    assert.equal(path.relative(target,fresh),'');
    for(const key of ['TEMP','TMP','TMPDIR'])assert.equal(env[key],fresh);
    fs.writeFileSync(path.join(target,'report'),'12345',{flag:'wx'});
  }),/RUN_BYTES/);
  assert.throws(()=>withFreshFixtureOutput(fresh,()=>assert.fail()),/EEXIST/);
  assert.equal(fs.readFileSync(path.join(fresh,'report'),'utf8'),'12345');
  const file=path.join(dir,'nested','test');
  await output(async out=>{
    await Promise.resolve();
    fs.mkdirSync(path.join(out,'nested'));
    fs.writeFileSync(file,'1234',{flag:'wx'});
  });
  await assert.rejects(output(async()=>{await Promise.resolve();fs.appendFileSync(file,'5');}),/RUN_BYTES/);
  assert.throws(()=>output(()=>assert.fail()),/RUN_BYTES/);
  assert.equal(fs.readFileSync(file,'utf8'),'12345');
  status.policy.runBytes=6;
  assert.throws(()=>output(()=>fs.mkdirSync(path.join(dir,'extra'))),/RUN_ENTRIES/);
  status.policy.runEntries=5;
  t.mock.method(fs,'statfsSync',()=>({bsize:4096n,bavail:0n}));
  assert.throws(()=>output(()=>{}),/FREE_SPACE/);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('standalone writer excludes a second writer and managed admission through asynchronous failure',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  env.PSModuleAnalysisCachePath='NUL';
  env.POWERSHELL_TELEMETRY_OPTOUT='1';
  const lock=path.join(storage,'.monitor-writer.lock');
  const second=path.join(owned.root,'other');
  const failure=Error('controlled rejected replay');
  const attempt=withHwinfoFixtureOutput(owned.root,'first',async()=>{
    await Promise.resolve();
    assert.throws(()=>withHwinfoFixtureOutput(second,'second',()=>assert.fail()),/FIXTURE_STORAGE_BUSY/);
    assert(!fs.existsSync(second));
    const probe=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',String.raw`
      $ErrorActionPreference='Stop'
      . ./tools/ymcc_sim/optimization/fixture-storage.ps1
      $status=Get-FixtureStorageStatus -Details
      if($status.standaloneWriter -ne 'present'){throw 'standalone writer was invisible'}
      $out=Join-Path $status.policy.root ('Runs\lock-probe-'+[guid]::NewGuid().ToString('N'))
      try{Invoke-FixtureStorageRun $out {throw 'unexpected managed admission'}}
      catch{if($_.Exception.Message -notlike 'FIXTURE_STORAGE_BUSY: standalone*'){throw}}
      if(Test-Path -LiteralPath $out){throw 'busy writer created output'}
    `],{env,windowsHide:true,encoding:'utf8',timeout:15000});
    assert.equal(probe.status,0,probe.error?.message??probe.stderr);
    assert(fs.existsSync(lock));
    throw failure;
  });
  await assert.rejects(attempt,error=>error===failure);
  assert(!fs.existsSync(lock));
  assert.deepEqual(fs.readdirSync(owned.root),[]);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('managed writer blocks standalone output before creation and abrupt exit releases the pinned runtime lock',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  env.PSModuleAnalysisCachePath='NUL';
  env.POWERSHELL_TELEMETRY_OPTOUT='1';
  env.YMCC_TEST_NODE=process.execPath;
  const lock=path.join(storage,'.monitor-writer.lock');
  const options={env,encoding:'utf8',windowsHide:true,timeout:25000};
  const entry="import {withHwinfoFixtureOutput as write} from './tools/fixtures/hwinfo_fixture_output.mjs';";
  env.YMCC_TEST_MONITOR_SCRIPT=entry+`
    import assert from 'node:assert/strict';
    assert.throws(()=>write(process.env.TEMP+'/unwanted','second',()=>assert.fail()),
      /FIXTURE_STORAGE_BUSY: managed writer/);
  `;
  const probe=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',`
    $ErrorActionPreference='Stop'
    . ./tools/ymcc_sim/optimization/fixture-storage.ps1
    $out=Join-Path (Get-FixtureStoragePolicy).root ('Runs/lock-probe-'+[guid]::NewGuid().ToString('N'))
    # Exercise the real managed mutex in a plan-sized empty run.
    Invoke-FixtureStorageRun $out -PlanOnly -Action {
      & $env:YMCC_TEST_NODE --input-type=module -e $env:YMCC_TEST_MONITOR_SCRIPT
      if($LASTEXITCODE -ne 0){throw 'missing standalone denial'}
    }
    if(Test-Path -LiteralPath $out){throw 'empty managed probe not returned'}
  `],options);
  assert.equal(probe.status,0,probe.error?.message??probe.stderr);
  assert(!fs.existsSync(lock));
  assert.deepEqual(fs.readdirSync(owned.root),[]);
  if(process.version==='v22.14.0'&&process.versions.uv==='1.49.2'){
    const abrupt=spawnSync(process.execPath,['--input-type=module','-e',entry+
      "write(process.env.TEMP,'abrupt',()=>process.exit(83));"],options);
    assert.equal(abrupt.status,83,abrupt.error?.message??abrupt.stderr);
    assert(!fs.existsSync(lock));
    assert.equal(withHwinfoFixtureOutput(owned.root,'successor',()=>42),42);
    assert(!fs.existsSync(lock));
  }
});

test('mouse and policy build cleanup validates both files before retiring either',async()=>{
  const {withMotionOutput}=await import('./hc_reviewed_calibration/toolchain.mjs');
  const {pinPolicyBuild,pinMouseBuild}=await import('./desktop_mouse_fixture_output.mjs');
  await withMotionOutput(path.resolve('../../..'),undefined,out=>{
    for(const [pin,a,b] of [[pinPolicyBuild,'policy.exe','harness.obj'],[pinMouseBuild,'test.exe','test.obj']]){
      const dir=path.join(out,a+'-case');
      fs.mkdirSync(dir);
      const file=name=>path.join(dir,name);
      for(const name of [a,b])fs.writeFileSync(file(name),'123');
      const retire=pin(dir);
      fs.writeFileSync(file(b),'456');
      assert.throws(retire,/changed before cleanup/);
      assert.deepEqual(fs.readdirSync(dir).sort(),[a,b].sort());
      const expected=[a,b].map(name=>createHash('sha256').update(fs.readFileSync(file(name))).digest('hex'));
      assert.equal(pin(dir)(),6);
      assert.deepEqual(fs.readdirSync(dir),['build-hashes.json']);
      assert.deepEqual(JSON.parse(fs.readFileSync(file('build-hashes.json'))).map(row=>row.sha256),expected);
    }
  });
});

test('monitor scratch overrun survives cleanup and keeps original failure',async()=>{
 const {withMotionOutput}=await import('./hc_reviewed_calibration/toolchain.mjs');
 const {retireMonitorScratch,checkContents,withFinalCheck}=await import('./hwinfo_fixture_output.mjs');
 await withMotionOutput(path.resolve('../../..'),undefined,owner=>{
  for(const [runBytes,runEntries,expected] of [[3,2,'RUN_BYTES'],[4,1,'RUN_ENTRIES'],[4,2,null]]){
   const scratch=createFixtureCaseScratch(owner);
   fs.writeFileSync(path.join(scratch.root,'input'),'abcd',{flag:'wx'});
   const retire=()=>retireMonitorScratch(scratch,dir=>checkContents(dir,{runBytes,runEntries}));
   if(expected){
    const failure=Error('original');
    assert.throws(()=>withFinalCheck(()=>{throw failure;},retire),err=>
     err instanceof AggregateError&&err.errors[0]===failure&&err.errors[1].message==='FIXTURE_STORAGE_'+expected);
   }else assert.deepEqual(retire(),{bytes:4,files:1,entries:2});
   assert(!fs.existsSync(scratch.root));
  }
 });
});

test('monitor parser preserves an interrupted generator and refuses another slot',async t=>{
 const {syncBuiltinESMExports}=await import('node:module');
 const {reclaimOwnedFixtureScratch}=await import('./hc_reviewed_calibration/toolchain.mjs');
 const original=childProcess.spawnSync;
 let dir,identity,calls=0;
 const stub=t.mock.method(childProcess,'spawnSync',(program,args,options)=>{
  if(!args.includes('--emit-source'))return original(program,args,options);
  ++calls;
  dir=options.env.TEMP;
  identity=fs.lstatSync(dir,{bigint:true});
  return {status:null,signal:'SIGTERM',error:Error('injected generator timeout')};
 });
 const trial=()=>runPublicationParser({...control,variable:null,name:'amd-csv-after',recordedRows:false});
 try{
  syncBuiltinESMExports();
  assert.throws(trial,/injected generator timeout/);
  assert(fs.existsSync(dir));
  assert.throws(trial,/FIXTURE_STORAGE_PENDING_SCRATCH/);
  assert.equal(calls,1);
 }finally{
  stub.mock.restore();syncBuiltinESMExports();
  if(identity&&fs.existsSync(dir))reclaimOwnedFixtureScratch(path.resolve('../../..'),dir,identity);
 }
});

test('monitor publisher refuses a second scratch after unconfirmed child termination',async t=>{
 const {syncBuiltinESMExports}=await import('node:module');
 const {publishFixture}=await import('./monitor_native_publication.mjs');
 const {reclaimOwnedFixtureScratch}=await import('./hc_reviewed_calibration/toolchain.mjs');
 const variable='YMCC_MONITOR_GPU_OUT',argv=process.argv;
 preserve(t,variable);preserve(t,'YMCC_SIM_MANAGED_RUN');
 const original=childProcess.spawnSync;
 let dir,identity,calls=0;
 const stub=t.mock.method(childProcess,'spawnSync',(program,args,options)=>{
  if(path.basename(program).toLowerCase()!=='cl.exe')return original(program,args,options);
  ++calls;
  dir=options.cwd;
  identity=fs.lstatSync(dir,{bigint:true});
  return {status:null,signal:'SIGTERM',error:Error('injected compiler timeout')};
 });
 const trial=()=>publishFixture({variable,name:'gpu',stem:'probe',executable:'probe',
  receipt:'unused.json',consumer:'unused.mjs',cpp:'// injected timeout'});
 try{
  syncBuiltinESMExports();
  process.argv=[...argv.slice(0,2),'--replay'];
  assert.throws(trial,/injected compiler timeout/);
  assert.equal(fs.readFileSync(path.join(dir,'probe.cpp'),'utf8'),'// injected timeout');
  assert.throws(trial,/FIXTURE_STORAGE_PENDING_SCRATCH/);
  assert.equal(calls,1);
 }finally{
  stub.mock.restore();syncBuiltinESMExports();process.argv=argv;
  if(identity&&fs.existsSync(dir))reclaimOwnedFixtureScratch(path.resolve('../../..'),dir,identity);
 }
});

test('oversized terminal scratch retires only after complete recheck and still fails',t=>{
 preserve(t,'YMCC_SIM_MANAGED_RUN');
 const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},
   canReserveRun:true,writerMutex:'absent',standaloneWriter:'present'};
 t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
 for(const mode of ['terminal','pending','entries','producer']){
  let root,identity,cleaned=0;
  const call=()=>withHwinfoFixtureOutput(null,'native-scratch',out=>{
   root=path.resolve(out);
   identity=fs.lstatSync(root,{bigint:true});
   fs.writeFileSync(path.join(root,'a'),'12345',{flag:'wx'});
   if(mode==='entries')for(const leaf of ['b','c'])fs.writeFileSync(path.join(root,leaf),'',{flag:'wx'});
   if(mode==='producer')throw Error('producer failed');
  },{retainScratch:()=>mode==='pending',logCleanup:()=>cleaned++});
  try{
   if(mode==='entries')assert.throws(call,e=>e.errors?.[0].message==='FIXTURE_STORAGE_RUN_BYTES'&&
      e.errors[1].message==='FIXTURE_STORAGE_RUN_ENTRIES');
   else if(mode==='producer')assert.throws(call,e=>e.cause?.message==='producer failed'&&
      e.errors[1].message==='FIXTURE_STORAGE_RUN_BYTES');
   else assert.throws(call,/FIXTURE_STORAGE_RUN_BYTES/);
   const retained=mode==='pending'||mode==='entries';
   assert.equal(fs.existsSync(root),retained);
   assert.equal(cleaned,retained?0:1);
  }finally{
   if(root&&identity&&fs.existsSync(root)){
    const current=fs.lstatSync(root,{bigint:true});
    assert.equal(current.ino,identity.ino);
    assert.equal(current.birthtimeNs,identity.birthtimeNs);
    assert.equal(path.dirname(root),path.join(storage,'Temp'));
    for(const leaf of ['a','b','c'])if(fs.existsSync(path.join(root,leaf)))fs.unlinkSync(path.join(root,leaf));
    fs.rmdirSync(root);
   }
  }
 }
});

test('compact native reports refuse a nonempty owner before starting a compiler',t=>{
 preserve(t,'YMCC_SIM_MANAGED_RUN');
 const scratch=createFixtureCaseScratch();
 try{
  const existing=path.join(scratch.root,'receipt');
  fs.writeFileSync(existing,'keep',{flag:'wx'});
  const status={policy:{root:storage,runBytes:128*1024*1024,runEntries:128,minimumFreeBytes:1},
    canReserveRun:true,writerMutex:'absent',standaloneWriter:'present'};
  const query=t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
  for(const prefix of ['cpu-unit-gates','gpu-family-routing','amd-d3d-used','gpu-active-copy','gpu-active-slots',
                         'sensor-classification','fold-length','fold-search','text-routing-bounds']){
   assert.throws(()=>withHwinfoFixtureOutput(scratch.root,prefix,()=>assert.fail()),/FIXTURE_STORAGE_NONEMPTY_OUTPUT/);
   assert.match(query.mock.calls.at(-1).arguments[1].at(-1),/-ScratchProfile monitor-native /);
  }
  assert.deepEqual(fs.readdirSync(scratch.root),['receipt']);
  assert.equal(fs.readFileSync(existing,'utf8'),'keep');
 }finally{scratch.remove()}
});

test('preserve the original monitor recheck reports before building',()=>{
 const scratch=createFixtureCaseScratch();
 try{
  const dir=scratch.root;
  for(const [name,report] of [['adversarial_data','ADVERSARIAL-DATA-RESULT.json'],['generation_ui','GENERATION-UI-RESULT.json']]){
   const target=path.join(dir,report);
   fs.writeFileSync(target,'existing',{flag:'wx'});
   const env={...bootFixtureChildEnvironment(dir),YMCC_MONITOR_RECHECK_OUT:dir};
   const result=spawnSync(process.execPath,['tools/monitor_'+name+'_selftest.mjs','--current-only'],
    {env,windowsHide:true,timeout:30000,encoding:'utf8'});
   assert.ifError(result.error);
   assert.notEqual(result.status,0);
   assert.match(result.stderr,/Existing monitor report|EEXIST|already exists|fresh/i);
   assert.equal(fs.readFileSync(target,'utf8'),'existing');
  }
  assert.deepEqual(fs.readdirSync(dir).sort(),['ADVERSARIAL-DATA-RESULT.json','GENERATION-UI-RESULT.json']);
 }finally{scratch.remove()}
});

test('clock and display cache reject existing reports and missing baselines before writing',()=>{
 const scratch=createFixtureCaseScratch();
 try{
  const dir=scratch.root;
  for(const [name,key,report] of [['clock_demand','CLOCK_DEMAND','CLOCK-DEMAND-RESULT.json'],['display_cache','DISPLAY_CACHE','DISPLAY-CACHE-RESULT.json']]){
   const file=path.join(dir,report);
   fs.writeFileSync(file,'existing',{flag:'wx'});
   const env={...bootFixtureChildEnvironment(dir),['YMCC_'+key+'_OUT']:dir,YMCC_DISPLAY_CACHE_INPUT:dir};
   const result=spawnSync(process.execPath,['tools/monitor_'+name+'_selftest.mjs',...(name==='clock_demand'?['--current-only']:[])],
    {env,windowsHide:true,timeout:30000,encoding:'utf8'});
   assert.ifError(result.error);
   assert.notEqual(result.status,0);
   assert.match(result.stderr,name==='display_cache'?/input is missing: .*BASELINE.json/:/EEXIST|already exists|fresh/i);
   assert.equal(fs.readFileSync(file,'utf8'),'existing');
  }
  assert.deepEqual(fs.readdirSync(dir).sort(),['CLOCK-DEMAND-RESULT.json','DISPLAY-CACHE-RESULT.json']);
 }finally{scratch.remove()}
});

test('monitor group refuses existing evidence, escaped paths and invalid selectors before writing',async()=>{
 const {runMonitorSignals}=await import('../ymcc_sim/global/monitor-signals/index.mjs');
 const scratch=createFixtureCaseScratch();
 try{
  const dir=scratch.root;
  const prior=path.join(dir,'worker-config.json');
  fs.writeFileSync(prior,'existing',{flag:'wx'});
  await assert.rejects(runMonitorSignals({evidenceDir:dir}),/FRESH_EVIDENCE_DIRECTORY_REQUIRED/);
  await assert.rejects(runMonitorSignals({evidenceDir:process.cwd()}),/OUTPUT_ESCAPE|OUTSIDE_SOURCE/);
  await assert.rejects(runMonitorSignals({evidenceDir:path.join(dir,'nested'),test:'invalid'}),/UNREVIEWED_TEST_SELECTION/);
  assert.deepEqual(fs.readdirSync(dir),['worker-config.json']);
  assert.equal(fs.readFileSync(prior,'utf8'),'existing');
 }finally{scratch.remove()}
});

test('pinned monitor JSON checks exact size and hash before any output',async()=>{
 const {readPinnedMonitorJson}=await import('./hwinfo_fixture_output.mjs');
 const scratch=createFixtureCaseScratch();
 try{
  const dir=scratch.root;
  const file=path.join(dir,'PD-DATA-EQUIVALENCE-RESULT.json');
  const data=Buffer.from('{"value":42}');
  const digest=createHash('sha256').update(data).digest('hex');
  fs.writeFileSync(file,data,{flag:'wx'});
  assert.deepEqual(readPinnedMonitorJson(file,data.length,digest),{value:42});
  for(const size of [0,-1,data.length-1,data.length+1,1024*1024+1])
   assert.throws(()=>readPinnedMonitorJson(file,size,digest),/MONITOR_INPUT_SIZE/);
  assert.throws(()=>readPinnedMonitorJson(file,data.length,'0'.repeat(64)),/MONITOR_INPUT_SHA256/);
  const out=path.join(dir,'result');
  for(const input of [data,Buffer.alloc(52004)]){
   fs.writeFileSync(file,input);
   const result=spawnSync(process.execPath,['tools/monitor_pd_consumer_selftest.mjs'],{
    env:{...bootFixtureChildEnvironment(dir),YMCC_HWINFO_PD_INPUT:dir,YMCC_HWINFO_PD_OUT:out},
    windowsHide:true,timeout:30000,encoding:'utf8'});
   assert.ifError(result.error);
   assert.notEqual(result.status,0);
   assert.match(result.stderr,input===data?/MONITOR_INPUT_SIZE/:/MONITOR_INPUT_SHA256/);
   assert(!fs.existsSync(out));
   assert.deepEqual(fs.readFileSync(file),input);
  }
 }finally{scratch.remove()}
});

test('small monitor builds retire failed compiler scratch and protect existing output',async()=>{
 const {runSmallMonitor}=await import('./monitor_small_native.mjs');
 const scratch=createFixtureCaseScratch();
 const output=scratch.root;
 const old=path.join(output,'RESULT.json');
 try{
  fs.writeFileSync(old,'original',{flag:'wx'});
  assert.throws(()=>runSmallMonitor({source:'#error refused',output}),/already exists|EEXIST/);
  assert.equal(fs.readFileSync(old,'utf8'),'original');
  assert.deepEqual(fs.readdirSync(output),['RESULT.json']);
  const parent=path.dirname(output);
  const previous=new Set(fs.readdirSync(parent));
  assert.throws(()=>runSmallMonitor({source:'#error planned_compile_failure'}),/planned_compile_failure/);
  const extra=fs.readdirSync(parent).filter(n=>n.startsWith('hwinfo-monitor-native-')&&!previous.has(n));
  assert.deepEqual(extra,[]);
 }finally{scratch.remove()}
});

test('model temp paths stay local during explicit reports, overlap rejection and errors',async()=>{
 const {withMonitorModelOutput}=await import('./hwinfo_fixture_output.mjs');
 const scratch=createFixtureCaseScratch();
 const read=()=>['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'].map(key=>process.env[key]);
 const initial=read();
 try{
  const dir=path.join(scratch.root,'report');
  await assert.rejects(withMonitorModelOutput(dir,'model-temp',async(out,env)=>{
   assert.equal(path.resolve(out),dir);
   assert.equal(path.resolve(env.TEMP),dir);
   assert.deepEqual(read(),Array(4).fill(dir));
   await assert.rejects(withMonitorModelOutput(null,'collision',()=>assert.fail()),/FIXTURE_STORAGE_BUSY/);
   assert.deepEqual(read(),Array(4).fill(dir));
   throw Error('planned model failure');
  }),/planned model failure/);
  assert(!fs.existsSync(dir));
  fs.mkdirSync(dir);
  await assert.rejects(withMonitorModelOutput(dir,'model-temp',async()=>{throw Error('existing leaf')}),/existing leaf/);
  assert.deepEqual(fs.readdirSync(dir),[]);
  assert.deepEqual(read(),initial);
  await withMonitorModelOutput(null,'memory',async out=>{
   assert.equal(out,null);
   assert.deepEqual(read(),Array(4).fill(monitorMemoryTemp()));
  });
  assert.deepEqual(read(),initial);
 }finally{scratch.remove()}
});

test('fresh report failures retire only their empty leaf',async()=>{
 const scratch=createFixtureCaseScratch();
 const dir=path.join(scratch.root,'fresh');
 const fresh=run=>withFreshFixtureOutput(dir,run,{boundedOutput:true});
 try{
  assert.throws(()=>fresh(()=>{throw Error('sync failure')}),/sync failure/);
  assert(!fs.existsSync(dir));
  await assert.rejects(fresh(async()=>{throw Error('async failure')}),/async failure/);
  assert(!fs.existsSync(dir));
  await assert.rejects(fresh(async out=>{
   fs.writeFileSync(path.join(out,'partial'),'keep',{flag:'wx'});
   throw Error('retain partial');
  }),/retain partial/);
  assert.equal(fs.readFileSync(path.join(dir,'partial'),'utf8'),'keep');
 }finally{scratch.remove()}
});

test('four monitor reports keep only JSON and refuse replacement',()=>{
 const scratch=createFixtureCaseScratch();
 try{
  for(const [name,key,report] of [
   ['payload_array_share','PAYLOAD_ARRAY','PAYLOAD-ARRAY-RESULT.json'],
   ['tdp_continuity','TDP_CONTINUITY','TDP-CONTINUITY-RESULT.json'],
   ['global_desktop','MONITOR_GLOBAL_TEST','summary.json'],
   ['visibility_exit_protection','VISIBILITY','RESULT.json'],
  ]){
   const out=path.join(scratch.root,name);
   const args=['tools/monitor_'+name+'_selftest.mjs'];
   if(name!=='tdp_continuity')args.push('--current-only');
   const env={...bootFixtureChildEnvironment(scratch.root),['YMCC_'+key+'_OUT']:out};
   delete env.YMCC_MONITOR_TDP_SOURCE;
   const run=()=>spawnSync(process.execPath,args,{env,encoding:'utf8',windowsHide:true,timeout:30000});
   const first=run();
   assert.ifError(first.error);
   assert.equal(first.status,0,first.stderr);
   assert.deepEqual(fs.readdirSync(out),[report]);
   const file=path.join(out,report);
   const bytes=fs.readFileSync(file);
   assert(bytes.length<=1024*1024);
   const result=JSON.parse(bytes);
   assert(result.ok??result.passed>0);
   const stamp=fs.statSync(file,{bigint:true}).mtimeNs;
   const again=run();
   assert.ifError(again.error);
   assert.notEqual(again.status,0);
   assert.match(again.stderr,/EEXIST|already exists/);
   assert.deepEqual(fs.readdirSync(out),[report]);
   assert.equal(fs.statSync(file,{bigint:true}).mtimeNs,stamp);
   assert.deepEqual(fs.readFileSync(file),bytes);
  }
 }finally{scratch.remove()}
});

test('sparse and reuse consumers reject missing and altered inputs before output',()=>{
 const scratch=createFixtureCaseScratch();
 try{
  for(const [name,size] of [['memory_sparse',724599],['parse_reuse',50414]]){
   const input=path.join(scratch.root,name),out=path.join(input,'output');
   const key='YMCC_'+name.toUpperCase();
   const env={...bootFixtureChildEnvironment(scratch.root),[key+'_INPUT']:input,[key+'_OUT']:out};
   const script='tools/monitor_'+name+'_consumer_selftest.mjs';
   const native=path.join(input,'native');
   fs.mkdirSync(native,{recursive:true});
   const file=path.join(native,'after.json');
   for(const pattern of [/input is missing/,/MONITOR_INPUT_SHA256/]){
    const r=spawnSync(process.execPath,[script],{env,encoding:'utf8',timeout:15000,windowsHide:true});
    assert.ifError(r.error);
    assert.notEqual(r.status,0);
    assert.match(r.stderr,pattern);
    assert.deepEqual(fs.readdirSync(input),['native']);
    if(!fs.existsSync(file))fs.writeFileSync(file,Buffer.alloc(size),{flag:'wx'});
   }
   assert.deepEqual(fs.readFileSync(file),Buffer.alloc(size));
   fs.mkdirSync(out);
   const prior=path.join(out,'CONSUMER-RESULT.json');
   fs.writeFileSync(prior,'existing',{flag:'wx'});
   const retry=spawnSync(process.execPath,[script],{env,encoding:'utf8',timeout:15000,windowsHide:true});
   assert.ifError(retry.error);
   assert.notEqual(retry.status,0);
   assert.match(retry.stderr,/Report already exists/);
   assert.deepEqual(fs.readdirSync(out),['CONSUMER-RESULT.json']);
   assert.equal(fs.readFileSync(prior,'utf8'),'existing');
  }
 }finally{scratch.remove()}
});

test('monitor readers reject missing baselines without creating output',()=>{
 const scratch=createFixtureCaseScratch();
 try{
  for(const [name,input,output] of [
   ['read_stop_race','YMCC_READ_STOP_INPUT','YMCC_READ_STOP_OUT'],
   ['read_session_retirement','YMCC_READ_SESSION_INPUT','YMCC_READ_SESSION_OUT'],
   ['read_source_reuse','YMCC_READ_SOURCE_INPUT','YMCC_READ_SOURCE_OUT'],
   ['owned_arrays','YMCC_OWNED_ARRAY_INPUT','YMCC_OWNED_ARRAY_OUT'],
   ['immutable_packets','YMCC_IMMUTABLE_PACKET_INPUT','YMCC_IMMUTABLE_PACKET_OUT'],
   ['invalid_payload_cache','YMCC_INVALID_PAYLOAD_INPUT','YMCC_INVALID_PAYLOAD_OUT'],
   ['feed_subscription_identity','YMCC_FEED_SUBSCRIPTION_INPUT','YMCC_FEED_SUBSCRIPTION_OUT'],
   ['read_metadata_isolation','YMCC_METADATA_BEFORE','YMCC_METADATA_READ_OUT'],
  ]){
   const out=path.join(scratch.root,name);
   const env={...bootFixtureChildEnvironment(scratch.root),[input]:path.join(scratch.root,'missing'),[output]:out};
   const r=spawnSync(process.execPath,['tools/monitor_'+name+'_selftest.mjs'],{env,encoding:'utf8',timeout:15000,windowsHide:true});
   assert.ifError(r.error);
   assert.notEqual(r.status,0);
   assert.match(r.stderr,/Error: Historical HWiNFO input is missing: .*missing/);
   assert.equal(fs.existsSync(out),false,name);
  }
 }finally{scratch.remove()}
});

test('single monitor report reserves one leaf and validates final bytes and entries',async()=>{
 const {withMonitorModelOutput}=await import('./hwinfo_fixture_output.mjs');
 const scratch=createFixtureCaseScratch();
 try{
  const save=(leaf,size,extra=false)=>withMonitorModelOutput(path.join(scratch.root,leaf),'fast-gate',async dir=>{
   fs.writeFileSync(path.join(dir,'report.json'),Buffer.alloc(size),{flag:'wx'});
   if(extra)fs.writeFileSync(path.join(dir,'extra'),'x',{flag:'wx'});
  });
  await save('exact',1024*1024);
  await assert.rejects(save('over',1024*1024+1),/FIXTURE_STORAGE_RUN_BYTES/);
  await assert.rejects(save('extra',1,true),/FIXTURE_STORAGE_RUN_ENTRIES/);
 }finally{scratch.remove()}
});

test('monitor report ownership for adapters, metadata and native wiring',()=>{
 const scratch=createFixtureCaseScratch();
 try {
  for(const [name,key,report,count] of [
   ['owned_arrays','OWNED_ARRAY','OWNED-ARRAY-RESULT.json',14],
   ['immutable_packets','IMMUTABLE_PACKET','IMMUTABLE-PACKET-RESULT.json',13],
   ['feed_subscription_identity','FEED_SUBSCRIPTION','FEED-SUBSCRIPTION-RESULT.json',19],
   ['invalid_payload_cache','INVALID_PAYLOAD','INVALID-PAYLOAD-RESULT.json',23],
   ['read_source_reuse','READ_SOURCE','READ-SOURCE-RESULT.json',15],
   ['read_session_retirement','READ_SESSION','READ-SESSION-RESULT.json',26],
   ['read_stop_race','READ_STOP','READ-STOP-RESULT.json',18],
   ['templates','MONITOR_TEMPLATES','RESULT.json'],
   ['fast_publish_gate','FAST_GATE','WIRING-RESULT.json'],
   ['global_adapter','GLOBAL_ADAPTER','adapter-summary.json'],
   ['read_metadata_isolation','METADATA_READ','READ-METADATA-RESULT.json'],
  ]){
   const out=path.join(scratch.root,name);
   const env={...bootFixtureChildEnvironment(scratch.root),['YMCC_'+key+'_OUT']:out};
   const run=()=>spawnSync(process.execPath,['tools/monitor_'+name+'_selftest.mjs',...(count?['--current-only']:[])],{env,encoding:'utf8',timeout:15000,windowsHide:true});
   const first=run();
   assert.ifError(first.error);
   assert.equal(first.status,0,first.stderr);
   assert.deepEqual(fs.readdirSync(out),[report]);
   const file=path.join(out,report);
   const saved=fs.readFileSync(file);
   assert.ok(saved.length<1024*1024);
   const data=JSON.parse(saved);
   assert.equal(name==='global_adapter'?data.passed===3:data.ok,true);
   if(count){
    assert.equal(data.currentOnly,true);
    assert.equal(data.cases,count);
    assert.equal(data.sourcePins.before,undefined);
    const after=data.operations.after;
    if(name==='owned_arrays'){
     assert.equal(data.operations.raw.coreValidationReads,128);
     assert.equal(after.frameCopies,0);
    }else if(name==='immutable_packets'){
     assert.equal(data.operations.raw.curveComparisons,120);
     assert.equal(after.curve.curveComparisons,0);
    }else if(name==='feed_subscription_identity'){
     assert.equal(after.notifications,402);
     assert.equal(after.entriesCopied,2);
    }else if(name==='read_source_reuse'){
     assert.equal(after.overlap.snapshotReads,1);
     assert.equal(after.overlap.consumed,2);
     for(const item of Object.values(after))assert.equal(item.pendingReceipts,0);
    }else if(name==='invalid_payload_cache'){
     assert.equal(data.operations.fullReplay.rejected,800);
     assert.equal(data.operations.fullReplay.accepted,1200);
    }else assert.equal(after.pendingReceipts,0);
   }
   const second=run();
   assert.ifError(second.error);
   assert.notEqual(second.status,0);
   assert.match(second.stderr,/EEXIST|already exists|fresh/i);
   assert.deepEqual(fs.readdirSync(out),[report]);
   assert.deepEqual(fs.readFileSync(file),saved);
  }
 }finally{scratch.remove()}
});

test('top publisher receipt rejects stale and missing parents and preserves existing reports',()=>{
const scratch=createFixtureCaseScratch();
try{
 const out=path.join(scratch.root,'native');
 const run=(kind,extra={},args=[])=>spawnSync(process.execPath,['tools/monitor_top_'+kind+'_selftest.mjs','--current-schema',...args],{windowsHide:true,env:{...bootFixtureChildEnvironment(scratch.root),YMCC_TOP_STRING_OUT:out,...extra},encoding:'utf8',timeout:85000});
 const first=run('string_reuse');assert.equal(first.status,0,first.stderr);
 const file=path.join(out,'RESULT.json'),bytes=fs.readFileSync(file);
 assert.deepEqual(fs.readdirSync(out),['RESULT.json']);
 const verify=parent=>run('string_timing',{YMCC_TOP_PARENT:parent},['--verify-only']);
 const good=verify(file);assert.equal(good.status,0,good.stderr);
 const copy=JSON.parse(bytes);copy.sourcePins.after='0'.repeat(64);
 const stale=path.join(scratch.root,'stale.json');
 fs.writeFileSync(stale,JSON.stringify(copy),{flag:'wx'});
 assert.match(verify(stale).stderr,/Publisher changed/);
 assert.match(verify(path.join(scratch.root,'missing.json')).stderr,/input is missing/);
 assert.match(run('string_reuse').stderr,/FIXTURE_STORAGE_NONEMPTY_OUTPUT/);
 assert.deepEqual(fs.readFileSync(file),bytes);
 assert(bytes.length<1024*1024);
}finally{scratch.remove()}
});

test('custom library staging rejects escapes and oversized copies and retires partial output',async t=>{
 const saved=process.argv,prior=process.cwd();
 const source=path.resolve(import.meta.dirname,'../../CustomSteamLibrary');
 const call=(id,dir=source)=>{
  process.argv=[process.execPath,'health',dir,'storage'];
  return import('./custom_steam_library_health.mjs?check='+id);
 };
 const lstat=fs.lstatSync,write=fs.writeSync,mkdir=fs.mkdirSync;
 const created=[];
 const target=path.join(source,'package-manifest.json');
 let oversize=true;
 const size=t.mock.method(fs,'lstatSync',function(file,...args){
  const info=lstat.call(fs,file,...args);
  if(oversize&&file===target)info.size=512*1024**2+1;
  return info;
 });
 const scratch=t.mock.method(fs,'mkdirSync',function(dir,...args){
  const result=mkdir.call(fs,dir,...args);
  if(path.basename(dir)==='hwinfo-standalone-output-single')created.push(dir);
  return result;
 });
 try{
  await assert.rejects(call('escape','G:/outside-ymcc'),/inside G:/);
  await assert.rejects(call('oversize'),/FIXTURE_STORAGE_RUN_BYTES/);
  assert.equal(created.length,0);
  oversize=false;
  const failure=t.mock.method(fs,'writeSync',function(fd,...args){
   if(created.length&&fd>2&&Buffer.isBuffer(args[0]))throw Error('fixture interrupted write');
   return write.call(fs,fd,...args);
  });
  try{await assert.rejects(call('interrupt'),/fixture interrupted write/);}
  finally{failure.mock.restore();}
  assert.equal(created.length,1);
  assert(!fs.existsSync(created[0]));
  await call('ok');
  assert.equal(created.length,2);
  assert.equal(created[0],created[1]);
  assert(!fs.existsSync(created[1]));
 }finally{
  process.argv=saved;process.chdir(prior);size.mock.restore();scratch.mock.restore();
 }
});

test('private TDP and gamepad scratch survives worker exit only until parent cleanup',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {syncBuiltinESMExports}=await import('node:module');
  const previous=process.argv,exitCode=process.exitCode,cwd=process.cwd();
  const targets=[];
  const stub=t.mock.method(childProcess,'spawnSync',(program,args,options)=>{
    if(program.endsWith('pwsh.exe')){
      assert.match(args.at(-1),/-ScratchProfile standalone-output/);
      return {status:0,stdout:JSON.stringify({writerMutex:'absent',standaloneWriter:'present',
        policy:{root:storage,runBytes:1024,runEntries:10,minimumFreeBytes:1},canReserveRun:true})};
    }
    const dir=options.env.YMCC_RESIDENCY_RESERVED_OUTPUT;
    assert.equal(program,'fixture-python');
    assert.equal(path.resolve(options.env.TEMP),path.resolve(dir));
    assert(Number.isInteger(options.stdio[0]));
    if(path.basename(args[1]).startsWith('tdp_'))assert.deepEqual(args.slice(-2),['--output-dir',dir]);
    else assert.deepEqual(args.slice(2),['candidate',dir,'--build-manifest','manifest']);
    fs.mkdirSync(path.join(dir,'fixture'));
    fs.writeFileSync(path.join(dir,'fixture','partial'),'interrupted');
    targets.push(dir);
    return {status:77};
  });
  try{
    syncBuiltinESMExports();
    for(const [name,args] of [['tdp_parent_static_selftest.py',['--resume-admission-only']],
      ['inputhost_shared_gate_mutation_selftest.py',['candidate','--build-manifest','manifest']]]){
      process.argv=[process.execPath,'standalone.mjs',name,'scratch','-','fixture-python',...args];
      await import('./sleep_residency/standalone.mjs?interrupt='+name);
      assert.equal(process.exitCode,77);
      assert(!fs.existsSync(targets.at(-1)));
    }
    assert.equal(targets.length,2);
  }finally{
    stub.mock.restore();syncBuiltinESMExports();
    process.argv=previous;process.exitCode=exitCode;process.chdir(cwd);
  }
});

test('single fixture output publishes only verified bytes and never replaces another writer',async t=>{
 const owned=createFixtureCaseScratch();
 t.after(()=>owned.remove());
 const file=path.join(owned.root,'report.json');
 const original=process.argv;
 const write=fs.writeFileSync,link=fs.linkSync;
 const run=data=>singleFixtureFile(save=>save(data));
 try{
  process.argv=[...original.slice(0,2),file];
  fs.writeFileSync=function(fd,...rest){
   if(typeof fd==='number'&&Buffer.isBuffer(rest[0])&&rest[0].toString()==='corrupt'){
    return write.call(this,fd,'changed');
   }
   if(typeof fd==='number'&&Buffer.isBuffer(rest[0])&&rest[0].toString()==='partial'){
    fs.writeSync(fd,'part');
    throw Error('injected short write');
   }
   return write.call(this,fd,...rest);
  };
  await assert.rejects(run('partial'),/injected short write/);
  assert.deepEqual(fs.readdirSync(owned.root),[]);
  await assert.rejects(run('corrupt'),/Fixture output readback mismatch/);
  assert.deepEqual(fs.readdirSync(owned.root),[]);
  fs.writeFileSync=write;
  fs.linkSync=function(src,dest){
   if(dest===file){
    assert.equal(fs.readFileSync(src,'utf8'),'complete');
    write(dest,'winner',{flag:'wx'});
   }
   return link(src,dest);
  };
  await assert.rejects(run('complete'),/EEXIST/);
  fs.linkSync=link;
  assert.equal(fs.readFileSync(file,'utf8'),'winner');
  assert.deepEqual(fs.readdirSync(owned.root),['report.json']);
  fs.unlinkSync(file);
  await assert.rejects(run('x'.repeat(1024**2+1)),/Invalid fixture output/);
  await run('x'.repeat(1024**2));
  assert.equal(fs.statSync(file).size,1024**2);
  assert.equal(fs.statSync(file).nlink,1);
  assert.deepEqual(fs.readdirSync(owned.root),['report.json']);
 }finally{
  process.argv=original;
  fs.writeFileSync=write;
  fs.linkSync=link;
 }
});
