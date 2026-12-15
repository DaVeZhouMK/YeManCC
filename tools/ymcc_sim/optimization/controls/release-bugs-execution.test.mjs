import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {performance} from 'node:perf_hooks';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {selectReleaseBugs,RELEASE_CANDIDATE_PATH_KEYS} from '../release-bugs.mjs';
import {simulationCorePath} from '../../global/release-host-environment.mjs';
import {displayOwnerDirectory,createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {requireEvidenceFreeSpace,isEvidenceSpaceError,diskSpaceNotRun} from '../../global/runner.mjs';

const entry=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../cli.mjs');
const repo=path.resolve(path.dirname(entry),'../../..');
const ids=['steam.shared-mode-source','steam.contact-source'];
if(process.platform==='win32'&&!process.env.YMCC_SIM_CORE_ROOT)test('managed cache-lock forced exit releases only its own lock',async()=>{
 const {openCacheLock,releaseCacheLock}=await import('../cli.mjs');
 const owned=createFixtureCaseScratch(simulationCorePath('Workspace'));
 const file=path.join(owned.root,'inert.json'),name=file+'.lock';
 const source=[
  "import fs from 'node:fs';",
  "import {openCacheLock} from './tools/ymcc_sim/optimization/cli.mjs';",
  'const lock=openCacheLock(process.argv[1]);',
  "fs.writeFileSync(lock.fd,'owned');",
  'process.send({pid:process.pid,handleOwned:lock.handleOwned});',
  'setTimeout(()=>process.exit(3),10000);'
 ].join('\n');
 let child,closed;
 try{
  fs.writeFileSync(file,'unchanged',{flag:'wx'});
  child=spawn(process.execPath,['--input-type=module','-e',source,file],{cwd:repo,windowsHide:true,
   stdio:['ignore','ignore','inherit','ipc'],env:{...process.env,YMCC_SIM_MANAGED_RUN:owned.root,
    TMP:owned.root,TEMP:owned.root,TMPDIR:owned.root,NODE_DISABLE_COMPILE_CACHE:'1'}});
  closed=once(child,'close');
  const [message]=await Promise.race([once(child,'message'),closed.then(()=>{throw Error('Lock owner exited before admission');})]);
  assert.deepEqual(message,{pid:child.pid,handleOwned:true});
  assert.equal(fs.existsSync(name),true);
  assert.throws(()=>openCacheLock(file),error=>['EEXIST','EBUSY','EPERM'].includes(error.code));
  assert.equal(child.kill('SIGKILL'),true);
  const [,signal]=await closed;
  assert.equal(signal,'SIGKILL');
  assert.equal(fs.existsSync(name),false);
  const next=openCacheLock(file);
  releaseCacheLock(next);
  assert.equal(fs.existsSync(name),false);
  assert.equal(fs.readFileSync(file,'utf8'),'unchanged');
 }finally{
  if(child?.pid&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await closed;}
  owned.remove();
 }
});
// Complete original optimizer worker and actual release selector; only registry,
// source identity and execution ports are inert. These are not business PASSes.
for(const scenario of ['plan-without-cache','failed','timeout','cached-failure','identity-drift','all-pass','ordinary-diagnostic','rerun-preparation','rerun-preparation-stops','cache-lock-metadata','cache-lock-foreign','cache-lock-roundtrip','cache-lock-replaced','cache-lock-redirected','cache-publish-failure','cache-publish-write','cache-publish-sync','cache-stage-collision','uncacheable-rerun','uncacheable-required-manifest']){
 test(`release bug execution ${scenario}`,async(t)=>{
  assert.equal(typeof vm.SourceTextModule,'function','Run with --experimental-vm-modules');
  const evidence=fs.realpathSync(simulationCorePath(process.env.YMCC_SIM_RELEASE_BUG_EXECUTION_TEST_ROOT?'Evidence':'Workspace'));
  const base=path.resolve(process.env.YMCC_SIM_RELEASE_BUG_EXECUTION_TEST_ROOT??path.join(evidence,'ReleaseBugExecutionControls'));
  const relative=path.relative(evidence,base);assert(relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));
  fs.mkdirSync(base,{recursive:true});const owner=fs.realpathSync(base);assert.equal(owner.toLowerCase(),base.toLowerCase());
  const root=fs.mkdtempSync(path.join(owner,'required-bug-')),created=fs.lstatSync(root,{bigint:true});
  const cacheRoot=path.join(root,'State/ExecutionCache');
  const redirectedTarget=path.join(root,'redirected-cache');
  let timer;
  const heldLocks=new Set();
  try{
   const lockScenario=scenario.startsWith('cache-lock-');
   const publishScenario=scenario.startsWith('cache-publish-')||scenario==='cache-stage-collision';
   const selectedIds=lockScenario||publishScenario?[ids[0]]:ids;
   const runDir=path.join(root,'run');fs.mkdirSync(runDir);
   const planFile=path.join(root,'bug-plan.json');
   fs.writeFileSync(planFile,JSON.stringify({schemaVersion:1,kind:'ymcc-release-bug-plan',issues:[{id:'controlled-required-bugs',reason:'Inert original-worker execution-order control',purpose:'bug-regression',testIds:selectedIds}]}));
   const planOnly=scenario==='plan-without-cache';
   if(scenario==='cache-lock-redirected'){
    fs.mkdirSync(path.dirname(cacheRoot));
    fs.mkdirSync(redirectedTarget);
    fs.symlinkSync(redirectedTarget,cacheRoot,'junction');
   }else if(!planOnly&&scenario!=='cache-lock-roundtrip')fs.mkdirSync(cacheRoot,{recursive:true});
   const firstLock=path.join(cacheRoot,ids[0]+'.json.lock'),foreignBytes='foreign lock owner sentinel';
   const stageUuid='00000000-0000-4000-8000-000000000001';
   const firstCache=path.join(cacheRoot,ids[0]+'.json'),stage=firstCache+'.tmp-'+process.pid+'-'+stageUuid;
   if(publishScenario)fs.writeFileSync(firstCache,'{"old":true}');
   if(scenario==='cache-stage-collision')fs.writeFileSync(stage,foreignBytes);
   if(scenario==='cache-lock-foreign')fs.writeFileSync(firstLock,foreignBytes);
   if(scenario==='cached-failure')fs.writeFileSync(path.join(cacheRoot,ids[0]+'.json'),JSON.stringify({result:{path:path.join(root,'prior-failure.json'),sha256:'f'.repeat(64)}}));
   const calls=[],locks=[],fingerprints=new Map(),fingerprintEvents=[],logs=[],cacheOutputReads=[];
   const uncacheable=scenario.startsWith('uncacheable-');
   let metadataFaults=0,stageFd,stageOpenAttempts=0,publishFaults=0;
   const fakeConfiguration=JSON.stringify({aliases:{},modules:{}});
   const configuration=path.resolve(repo,'tools/ymcc_sim/optimization/modules.json');
   const registration=path.resolve(repo,'tools/ymcc_sim/global/extra-adapter-index.json');
   const controlledFs=new Proxy(fs,{get(target,key){
    if(key==='readFileSync')return function(file,...args){
     const full=path.resolve(String(file));const text=full===configuration?fakeConfiguration:full===registration?' {"groups":[]}':null;
     if(text!==null)return typeof args[0]==='string'||args[0]?.encoding?text:Buffer.from(text);
     return target.readFileSync(file,...args);
    };
    if(key==='openSync')return function(file,...args){
     const isLock=String(file).endsWith('.lock'),isStage=publishScenario&&file===stage;
     if(isLock)locks.push(path.basename(String(file)));
     if(isStage)stageOpenAttempts++;
     const fd=target.openSync(file,...args);
     if(isLock)heldLocks.add(fd);
     if(isStage)stageFd=fd;
     return fd;
    };
    if(key==='closeSync')return function(fd){
     const result=target.closeSync(fd),wasLock=heldLocks.delete(fd);
     if(wasLock&&scenario==='cache-lock-replaced'){
      target.renameSync(firstLock,firstLock+'.retired');
      target.writeFileSync(firstLock,foreignBytes,{flag:'wx'});
     }
     if(fd===stageFd)stageFd=undefined;
     return result;
    };
    if(key==='writeFileSync')return function(file,...args){
     if(scenario==='cache-lock-metadata'&&heldLocks.has(file)&&metadataFaults===0){metadataFaults++;throw Object.assign(new Error('controlled cache lock metadata write failure'),{code:'ENOSPC'});}
     if(scenario==='cache-publish-write'&&file===stageFd){target.writeFileSync(file,'partial');publishFaults++;throw Error('controlled cache stage write failure');}
     return target.writeFileSync(file,...args);
    };
    if(key==='fsyncSync')return function(fd){
     if(scenario==='cache-publish-sync'&&fd===stageFd){publishFaults++;throw Error('controlled cache stage sync failure');}
     return target.fsyncSync(fd);
    };
    if(key==='renameSync')return function(file,destination){
     if(scenario==='cache-publish-failure'&&destination===firstCache){publishFaults++;throw Error('controlled cache publish failure');}
     return target.renameSync(file,destination);
    };
    return target[key];
   }});
   const hash=file=>{if(['stdout.log','stderr.log','nested-proof.json'].includes(path.basename(file)))cacheOutputReads.push(file);return crypto.createHash('sha256').update(controlledFs.readFileSync(file)).digest('hex');};
   const adapters=ids.map((id,index)=>({id,domain:'steam',kind:'node',path:`inert-${index}.mjs`,args:[],profiles:['desktop'],scope:'source-contract',timeoutMs:1000,evidenceInputs:[]}));
   if(scenario==='uncacheable-required-manifest')adapters[0].cacheOutputManifest='cache-graph.json';
   const executeAdapter=async(adapter)=>{
    calls.push(adapter.id);const first=adapter.id===ids[0];
    if(scenario==='cache-lock-roundtrip'){const metadata=JSON.parse(fs.readFileSync(firstLock,'utf8'));assert.equal(metadata.pid,process.pid);assert.equal(metadata.id,adapter.id);assert.equal(heldLocks.size,1);}
    const status=first&&['failed','ordinary-diagnostic','rerun-preparation-stops'].includes(scenario)?'FAIL':first&&scenario==='timeout'?'TIMEOUT':'PASS';
    const evidenceDir=path.join(runDir,'cases',adapter.id);fs.mkdirSync(evidenceDir,{recursive:true});
    for(const name of ['stdout.log','stderr.log'])fs.writeFileSync(path.join(evidenceDir,name),'inert executor output');
    if(adapter.cacheOutputManifest){
     const nested=path.join(evidenceDir,'nested-proof.json'),body='inert nested proof';fs.writeFileSync(nested,body);
     fs.writeFileSync(path.join(evidenceDir,adapter.cacheOutputManifest),JSON.stringify({sourceHashes:[{path:nested,sha256:crypto.createHash('sha256').update(body).digest('hex')}]}));
    }
    const result={id:adapter.id,status,pid:10000+calls.length,evidenceDir,...(first&&scenario==='ordinary-diagnostic'?{reason:'SYNTHETIC_CASE_FAILURE'}:{})};fs.writeFileSync(path.join(evidenceDir,'result.json'),JSON.stringify(result));return result;
   };
   const fingerprintCase=({adapter})=>{
    const count=(fingerprints.get(adapter.id)??0)+1;fingerprints.set(adapter.id,count);
    fingerprintEvents.push({id:adapter.id,count,locked:fs.existsSync(path.join(cacheRoot,adapter.id+'.json.lock')),afterExecution:calls.includes(adapter.id)});
    const digest=scenario==='identity-drift'&&adapter.id===ids[0]&&calls.includes(adapter.id)?'2'.repeat(64):'1'.repeat(64);
    const cacheable=!(uncacheable&&adapter.id===ids[0]);
    return {adapterId:adapter.id,cacheable,identity:cacheable?adapter.id+digest:null,reasons:[],manifest:{inputs:[{role:'source',path:adapter.path,sha256:digest}],tools:[],options:{}}};
   };
   const inspectCachedResult=({identity})=>scenario==='cached-failure'&&identity.adapterId===ids[0]
    ?{reusable:true,status:'UNCHANGED_FAILURE_REFERENCE',previousStatus:'FAIL',reasons:[]}
    :{reusable:false,status:'NOT_CACHED',reasons:[]};
   const ordinary=scenario==='ordinary-diagnostic';
   const args=ordinary?['--mode','run','--test',ids.join(',')]:['--mode','run','--bug-plan',planFile];
   if(planOnly)args.splice(0,args.length,'--mode','plan','--test',ids.join(','));
   else if(!ordinary&&scenario!=='cached-failure')args.push('--rerun');
   const contextPort={args,runDir,deadlineEpochMs:Date.now()+20000,cleanupReserveMs:0,remainingMs:()=>20000};
   let finish;
   const finished=new Promise(resolve=>{finish=resolve;});
   const processPort={argv:[process.execPath,entry,'--budget-worker','owned-context','owned-nonce'],execPath:process.execPath,execArgv:[],pid:process.pid,platform:process.platform,env:{}};
   Object.defineProperty(processPort,'exitCode',{set(value){finish(value);}});
   const context=vm.createContext({process:processPort,console:{log:value=>logs.push(String(value)),error:value=>logs.push(String(value))},performance,Buffer,URL});
   const module=new vm.SourceTextModule(fs.readFileSync(entry,'utf8'),{context,identifier:entry,initializeImportMeta(meta){meta.url=pathToFileURL(entry).href;meta.dirname=path.dirname(entry);}});
   const unused=()=>{throw new Error('Unselected capability or nested launcher must not run');};
   const bindings={
    'node:fs':{default:controlledFs},'node:path':{default:path},'node:crypto':{default:publishScenario?{...crypto,randomUUID:()=>stageUuid}:crypto},'node:url':{fileURLToPath},
    '../global/adapters.mjs':{getAdapters:()=>adapters},'../global/sleep.mjs':{getSleepAdapters:()=>[]},
    '../global/runner.mjs':{executeAdapter,validateAdapters:()=>{},sha256File:hash,makeRunDirectory:unused,orderDeckyOwnedAfterParent:rows=>rows,deckyOwnedExecutionOptions:(_adapter,_rows,options)=>options,deckyOwnedParentNotRun:()=>null,requireEvidenceFreeSpace,isEvidenceSpaceError,diskSpaceNotRun},
    '../global/candidate-options.mjs':{configureCandidateAdapters:a=>a,validateCommonHidSelection:()=>{},validateInputResumeSelection:()=>{}},
    '../global/input-resume-options.mjs':{INPUT_RESUME_ID:'controller.unselected-resume'},
    '../global/bundled-node-tool-authority.mjs':{BUNDLED_AUTHORITY_SOURCES:[],lockBundledNodeTools:unused},
    './identity-cache.mjs':{fingerprintCase,inspectCachedResult,deduplicateCases:a=>({canonical:a,deduplicated:[]})},
    '../global/release-host-environment.mjs':{simulationCorePath:()=>root},
    '../global/controller-lifecycle-pipe/wire-contract.mjs':{WIRE_ID:'controller.unselected-wire',wireDescriptorContract:unused},
    '../global/controller-foreground-latency/prehost-cache-contract.mjs':{PREHOST_ID:'controller.unselected-prehost',isPreHostCacheAdapter:()=>false,preHostDescriptorContract:unused,preHostDependencyPaths:()=>[],preHostEvidenceFiles:()=>[]},
    '../global/controller-lifecycle-completion/host-cache-contract.mjs':{HOST_PROTOCOL_ID:'controller.unselected-protocol',HOST_PARENT_ID:'controller.unselected-parent',isHostLifecycleCacheAdapter:()=>false,hostLifecycleCacheAdapter:unused,hostLifecycleDescriptorContract:unused,hostLifecycleEvidenceFiles:()=>[],captureHostProtocolLookupGuards:unused},
    './release-bugs.mjs':{selectReleaseBugs,RELEASE_CANDIDATE_PATH_KEYS},
    './selection-policy.mjs':{validateSelectionPolicy:()=>({scope:'inert-explicit-original-ID-control'})},
    './ui-power-cache-contract.mjs':{configureUiPowerCache:a=>a,uiPowerCacheStillQualified:()=>false,uiPowerResolutionMembership:unused,verifyUiPowerBuildReceipt:unused,verifyUiPowerParentReturn:unused},
    './execution-budget.mjs':{runWithWallBudget:unused,readBudgetWorker:()=>contextPort,validateWallBudget:n=>n,MAX_WALL_BUDGET_MS:1800000,localDefaultCli:unused,dispatchLocalCli:unused},
    '../../boot_modes_fixture/harness.mjs':{displayOwnerDirectory,createFixtureCaseScratch:unused}
   };
   await module.link(specifier=>{assert(Object.hasOwn(bindings,specifier),'Unreviewed dependency '+specifier);const values=bindings[specifier];return new vm.SyntheticModule(Object.keys(values),function(){for(const[key,value]of Object.entries(values))this.setExport(key,value);},{context,identifier:specifier});});
   await module.evaluate();
   const exit=await Promise.race([finished,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Original optimizer worker did not terminate')),5000);})]);
   if(planOnly){
    assert.equal(exit,0,logs.join('\n'));
    assert.deepEqual(fs.readdirSync(runDir),['plan.json']);
    const plan=JSON.parse(fs.readFileSync(path.join(runDir,'plan.json'),'utf8'));
    assert.equal(plan.noTestsExecuted,true);
    assert.deepEqual(plan.tests.map(row=>row.id),ids);
    assert.deepEqual(calls,[]);
    assert.deepEqual(locks,[]);
    assert.equal(fs.existsSync(cacheRoot),false);
    return;
   }
   if(publishScenario){
    assert.equal(exit,3,logs.join('\n'));
    assert.deepEqual(calls,[ids[0]]);
    assert.equal(stageOpenAttempts,1);
    assert.equal(publishFaults,scenario==='cache-stage-collision'?0:1);
    assert.equal(stageFd,undefined);
    assert.equal(heldLocks.size,0);
    assert.equal(fs.existsSync(firstLock),false);
    assert.equal(fs.readFileSync(firstCache,'utf8'),'{"old":true}');
    const expected=[path.basename(firstCache)];
    if(scenario==='cache-stage-collision'){
     assert.equal(fs.readFileSync(stage,'utf8'),foreignBytes);
     expected.push(path.basename(stage));
    }
    assert.deepEqual(fs.readdirSync(cacheRoot).sort(),expected.sort());
    return;
   }
   assert(fs.existsSync(path.join(runDir,'result.json')),logs.join('\n'));
   const result=JSON.parse(fs.readFileSync(path.join(runDir,'result.json'),'utf8'));
   const preparedPlan=JSON.parse(fs.readFileSync(path.join(runDir,'plan.json'),'utf8'));
   const ownedOpenFdsAtWorkerReturn=heldLocks.size,lockExistsAtWorkerReturn=fs.existsSync(firstLock);
   let lockReacquired=null,reacquireError=null;
   if(scenario==='cache-lock-metadata'){
    try{const fd=fs.openSync(firstLock,'wx');try{lockReacquired=true;}finally{fs.closeSync(fd);fs.unlinkSync(firstLock);}}
    catch(error){lockReacquired=false;reacquireError=error.code??error.message;}
   }
   t.diagnostic(JSON.stringify({scenario,exit,executorPortCalls:calls,locks,fingerprints:Object.fromEntries(fingerprints),fingerprintEvents,ownedOpenFdsAtWorkerReturn,lockExistsAtWorkerReturn,lockReacquired,reacquireError,metadataFaults,planned:preparedPlan.tests.map(r=>({id:r.id,identity:r.identity,identityDeferredToLockedExecution:r.identityDeferredToLockedExecution})),rows:result.rows.map(r=>({id:r.id,status:r.status,reason:r.reason,executedThisRun:r.executedThisRun,actualPassedThisRun:r.actualPassedThisRun}))}));
   if(lockScenario){
    assert.equal(result.rows.length,1);assert.equal(ownedOpenFdsAtWorkerReturn,0,'Owned metadata-write failure must close its acquired fd');
    const row=result.rows[0];
    if(scenario==='cache-lock-metadata'){
     assert.equal(exit,10);assert.equal(row.status,'NOT_RUN_LOCK_RECORDING_FAILED');assert.equal(row.reason,'ENOSPC');
     assert.equal(row.executedThisRun,false);assert.equal(row.actualPassedThisRun,false);assert.deepEqual(calls,[]);
     assert.equal(metadataFaults,1);assert.equal(lockExistsAtWorkerReturn,false);assert.equal(lockReacquired,true);
    }else if(scenario==='cache-lock-foreign'){
     assert.equal(exit,10);assert.equal(row.status,'NOT_RUN_BUSY');assert.equal(row.reason,'EEXIST');assert.deepEqual(calls,[]);
     assert.equal(lockExistsAtWorkerReturn,true);assert.equal(fs.readFileSync(firstLock,'utf8'),foreignBytes);assert.equal(metadataFaults,0);
    }else if(scenario==='cache-lock-redirected'){
     assert.equal(exit,10);assert.equal(row.status,'NOT_RUN_BUSY');assert.equal(row.reason,'CACHE_DIRECTORY_UNSAFE');
     assert.deepEqual(calls,[]);assert.deepEqual(locks,[]);assert.deepEqual(fs.readdirSync(redirectedTarget),[]);
    }else{
     assert.equal(exit,0);assert.equal(row.status,'PASS');assert.deepEqual(calls,[ids[0]]);
     if(scenario==='cache-lock-replaced')assert.equal(fs.readFileSync(firstLock,'utf8'),foreignBytes);
     else assert.equal(lockExistsAtWorkerReturn,false);
     assert.equal(fingerprints.get(ids[0]),2);assert(fingerprintEvents.every(event=>event.locked));
    }
    return;
   }
   const stop=['failed','timeout','cached-failure','identity-drift','rerun-preparation-stops'].includes(scenario);
   assert.equal(exit,uncacheable||['all-pass','rerun-preparation'].includes(scenario)?0:scenario==='identity-drift'?10:2);
   assert.equal(result.rows.length,2);assert.deepEqual(result.rows.map(r=>r.id),ids);
   const first=result.rows[0],second=result.rows[1];
   if(ordinary){assert.equal(first.reason,'SYNTHETIC_CASE_FAILURE');assert.equal(Object.hasOwn(second,'reason'),false);}
   if(stop){
    assert.deepEqual(calls,scenario==='cached-failure'?[]:[ids[0]]);
    assert.equal(second.status,'NOT_RUN_AFTER_FAILURE');assert.equal(second.blockedBy,ids[0]);assert.equal(second.blockingStatus,first.status);
    assert.equal(second.executedThisRun,false);assert.equal(second.actualPassedThisRun,false);assert.equal(second.attemptedThisRun,false);
    assert.equal(locks.includes(ids[1]+'.json.lock'),false);assert.equal(fs.existsSync(path.join(cacheRoot,ids[1]+'.json')),false);
   }else{
    assert.deepEqual(calls,ids);assert.equal(second.status,'PASS');assert.equal(second.actualPassedThisRun,true);
   }
   assert.equal(first.status,scenario==='failed'||ordinary||scenario==='rerun-preparation-stops'?'FAIL':scenario==='timeout'?'TIMEOUT':scenario==='cached-failure'?'UNCHANGED_FAILURE_REFERENCE':scenario==='identity-drift'?'INCOMPLETE_IDENTITY_DRIFT':'PASS');
   if(scenario==='identity-drift')assert.deepEqual(first.identityDriftDetails,{changedPins:[{role:'source',path:'inert-0.mjs',beforeSha256:'1'.repeat(64),afterSha256:'2'.repeat(64)}],changedContracts:[]});
   if(uncacheable){
    const outputs=id=>cacheOutputReads.filter(file=>path.dirname(file)===path.join(runDir,'cases',id)).map(file=>path.basename(file));
    assert.deepEqual(outputs(ids[0]),scenario==='uncacheable-required-manifest'?['nested-proof.json','stdout.log','stderr.log','nested-proof.json']:[]);
    assert.deepEqual(outputs(ids[1]),['stdout.log','stderr.log']);
    assert.equal(fingerprints.get(ids[0]),2);
    assert.equal(first.cacheable,false);assert.equal(first.actualPassedThisRun,true);
    assert(!fs.existsSync(path.join(cacheRoot,ids[0]+'.json')));
    assert(fs.existsSync(path.join(cacheRoot,ids[1]+'.json')));
   }
   if(scenario==='cached-failure'){assert.equal(first.executedThisRun,false);assert.equal(first.actualPassedThisRun,false);}
   if(scenario.startsWith('rerun-preparation')){
    assert.equal(fingerprints.get(ids[0]),2,'Only locked before/after identity scans are needed for an explicit rerun');
    assert.equal(fingerprints.get(ids[1])??0,stop?0:2,'A never-started required case needs no initial identity scan');
    for(const id of stop?[ids[0]]:ids){
     const events=fingerprintEvents.filter(row=>row.id===id);
     assert.deepEqual(events.map(row=>row.locked),[true,true]);assert.deepEqual(events.map(row=>row.afterExecution),[false,true]);
    }
    assert(preparedPlan.tests.every(row=>row.identityDeferredToLockedExecution===true&&row.identity===null&&row.cacheable===null&&row.decision==='RUN_EXPLICIT'));
   }
   assert.equal(fs.readdirSync(cacheRoot).some(name=>name.endsWith('.lock')),false);
  }finally{
   if(timer)clearTimeout(timer);
   for(const fd of heldLocks){fs.closeSync(fd);heldLocks.delete(fd);}
   const actual=fs.realpathSync(root);assert.equal(actual,root);assert.equal(path.dirname(actual),owner);assert(path.basename(actual).startsWith('required-bug-'));
   const current=fs.lstatSync(root,{bigint:true});
   assert(current.isDirectory()&&!current.isSymbolicLink()&&current.dev===created.dev&&current.ino===created.ino&&current.birthtimeNs===created.birthtimeNs);
   if(scenario==='cache-lock-redirected'&&fs.existsSync(cacheRoot)){
    assert(fs.lstatSync(cacheRoot).isSymbolicLink());
    assert.equal(path.relative(redirectedTarget,fs.realpathSync(cacheRoot)),'');
    fs.rmdirSync(cacheRoot);
   }
   fs.rmSync(actual,{recursive:true,force:true});
  }
 });
}
