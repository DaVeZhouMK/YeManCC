import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {PACKAGE_BASELINE_BUDGET,packageBaselineBudgetArgs} from './package-fixture-tools.mjs';
import {allocateResourceBudget,executeBaselineResources} from './resource-execution.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {assertNativeModeCoverage,prepareNativeSource,prepareSharedPowerProjectionSource,cppBlock} from './native-source-admission.mjs';
import {wakeChainTests} from '../../../decky_wake_chain_selftest.mjs';
import {assertWorkspaceOutput} from './committed-delivery.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../../../..');
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');
const main=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
const inputs={main,template:fs.readFileSync(path.join(here,'native-fixture.cpp'),'utf8'),repairHeader:fs.readFileSync(path.join(root,'native/decky_sidebar_manual_repair.h'),'utf8'),automaticHeader:fs.readFileSync(path.join(root,'native/decky_sidebar_automatic_repair.h'),'utf8'),mainSha256:digest(main)};
const retainedArm=inputs.repairHeader.includes('inline bool retainedRepairable(')?'(phase=="frontend-attached"&&reason=="retained-frontend-connected")':
 '(runtime.at("phase")=="frontend-attached"&&runtime.at("reason")=="retained-frontend-connected")';
const modes=['fixed','prewarm-negative','wake-preparation-negative','legacy','retained-negative','repair-uncertain-negative','repair-retained-negative','repair-auto-repeat-negative','repair-auto-ui-negative','repair-stale-mode-negative','wake-power-guard-negative','wake-binding-negative','wake-ready-event-negative'];
const modeAnchor='modeObserver.changedWithTrigger = []';
test('baseline records the first source identity failure at the check that observed it',()=>{
 const body=fs.readFileSync(path.join(here,'run.mjs'),'utf8');
 const source=body.match(/^function verifyBaselineInputs\(phase\)\{[\s\S]*?^\}/m)?.[0];
 assert(source);
 for(const [phase,missing] of [['before-cleanup',false],['after-cleanup',true]]){
  const report={},seen=[];
  const verify=vm.runInNewContext(source+'\nverifyBaselineInputs',{
   inputs:['unchanged','changed','later'].map(path=>({path,sha256:'before'})),report,root,path,loaderData:null,
   hash(file){const name=path.basename(file);seen.push(name);if(name==='unchanged')return 'before';
    if(missing)throw Object.assign(new Error('missing'),{code:'ENOENT'});return 'after';},
  });
  assert.throws(()=>verify(phase),/Sources changed while running fixture/);
  assert.deepEqual(seen,['unchanged','changed']);
  assert.equal(report.inputsUnchanged,false);
  assert.deepEqual({...report.sourceIdentityFailure},{phase,path:'changed',expectedSha256:'before',actualSha256:missing?null:'after',readError:missing?'ENOENT':null});
 }
});
test('retained-session verdict gates original native execution after compilation',async()=>{
 const body=fs.readFileSync(path.join(here,'run.mjs'),'utf8');
 const gate=body.match(/^ if\(beforeExecution\)await beforeExecution\(\);\r?\n baselineStageTimeout\(20000\);$/m)?.[0];
 const route=body.match(/^  await runOriginalNativeVariants\(async\(\)=>\{[\s\S]*?^  \}\);$/m)?.[0];
 assert(gate&&route,'NATIVE_SCHEDULING_CONTROL_ANCHORS');
 assert(body.indexOf('if(build.status!==0)')<body.indexOf(gate));
 assert(body.indexOf(gate)<body.indexOf('for(const mode of modes){if(retainedWorker)'));
 for(const outcome of ['pass','reject','expired']){
  const shouldPass=outcome!=='reject';
  const events=[],report={};
  let settle;
  const completion=new Promise((resolve,reject)=>{settle=shouldPass?resolve:reject;});
  const context={events,report,baselineStageTimeout(){if(outcome==='expired')throw Error('DECKY_BASELINE_DEADLINE_EXHAUSTED');},retainedWorker:{finish(){events.push('retained');return completion;}}};
  const run=vm.runInNewContext(`(async()=>{async function runOriginalNativeVariants(beforeExecution){events.push('compiled');${gate} events.push('variants');}${route}})()`,context,{timeout:1000});
  assert.deepEqual(events,['compiled','retained']);
  if(shouldPass){
   settle({value:{pass:true},execution:{parallelWithOriginalNative:true}});
   if(outcome==='expired'){
    await assert.rejects(run,/DECKY_BASELINE_DEADLINE_EXHAUSTED/);
    assert.deepEqual(events,['compiled','retained']);
    continue;
   }
   await run;
   assert.deepEqual(events,['compiled','retained','variants']);
   assert.equal(report.retainedSessionExecution.parallelWithOriginalNative,false);
  }else{
   settle(new Error('retained rejected'));
   await assert.rejects(run,/retained rejected/);
   assert.deepEqual(events,['compiled','retained']);
  }
 }
});
test('original wake chain refuses invalid Native receipts before reading other inputs',async t=>{
 const out=path.join(root,'inert-wake-receipt');
 const receiptPath=path.join(out,'native-wake-commit.json');
 let receipt;
 const read=t.mock.method(fs,'readFileSync',file=>{
  assert.equal(file,receiptPath);
  return JSON.stringify(receipt);
 });
 for(const value of [null,false,{},{passed:false}]){
  receipt=value;
  await assert.rejects(wakeChainTests(root,out),/Native wake commit receipt must have passed/);
 }
 assert.equal(read.mock.callCount(),4);
});
test('resource admission leaves the original cleanup reserve untouched',async()=>{
 const deadline=250000;
 assert.throws(()=>allocateResourceBudget(deadline,deadline-5000),/resource budget exhausted/);
 assert.equal(allocateResourceBudget(deadline,deadline-5001).allocatedBudgetMs,5001);
 await assert.rejects(executeBaselineResources({deadlineEpochMs:Date.now()}),/resource budget exhausted/);
});
for(const stopAt of ['cache-failure','cache-deadline','worker-deadline','receipt-exists'])test(`original sequential resource cutoff: ${stopAt}`,async()=>{
 const source=fs.readFileSync(path.join(here,'resource-execution.mjs'),'utf8');
 const writes=[],calls=[];
 const deadline=500000;
 let now=deadline-240000;
 const context={path,Date:class extends Date{static now(){return now;}},performance,process,fs:{writeFileSync:(file,text,options)=>{assert.equal(options.flag,'wx');if(stopAt==='receipt-exists')throw Error('EEXIST');writes.push({file,value:JSON.parse(text)});}},
  rawProgramLauncherDeclaration:()=>null,resourceFixtureEnvironment:()=>({}),packagePin:()=>({}),
  resourceCacheTests:async()=>{calls.push('cache');if(stopAt==='cache-failure'||stopAt==='receipt-exists')throw Error('controlled cache failure');if(stopAt==='cache-deadline')now=deadline-5000;return {negativeMutations:[]};},
  resourceWorkerTests:async()=>{calls.push('worker');now=deadline;return {negativeMutations:[]};}};
 const start=source.indexOf('export function allocateResourceBudget');
 assert.ok(start>=0);
 vm.runInNewContext(source.slice(start).replaceAll('export ',''),context,{timeout:1000});
 if(stopAt==='receipt-exists'){
  await assert.rejects(context.executeBaselineResources({repo:root,out:'inert',sourceInputs:[],deadlineEpochMs:deadline}),error=>{
   assert.equal(error.name,'AggregateError');
   assert.deepEqual(Array.from(error.errors,e=>e.message),['controlled cache failure','EEXIST']);
   return true;
  });
  assert.deepEqual(calls,['cache']);assert.equal(writes.length,0);return;
 }
 await assert.rejects(context.executeBaselineResources({repo:root,out:'inert',sourceInputs:[],deadlineEpochMs:deadline}),stopAt==='cache-failure'?/controlled cache failure/:/resource budget exhausted/);
 assert.deepEqual(calls,stopAt==='worker-deadline'?['cache','worker']:['cache']);
 assert.equal(writes.length,1);
 assert.equal(path.basename(writes[0].file),'resource-execution-failure.json');
 const receipt=writes[0].value;
 assert.equal(receipt.status,'FAIL');
 assert.equal(receipt.resourceScheduling.mode,'original-sequential');
 assert.ok(Number.isFinite(receipt.resourceScheduling.elapsedMs));
 assert.deepEqual(Object.keys(receipt.resourceExecutions),stopAt==='worker-deadline'?['cache','worker']:stopAt==='cache-deadline'?['cache']:[]);
 assert.equal(Boolean(receipt.resourceScheduling.allocations.worker),stopAt==='worker-deadline');
});
test('owned resource success cannot override a deadline crossed during retirement',async()=>{
 const source=fs.readFileSync(path.join(here,'resource-execution.mjs'),'utf8');
 const deadline=500000,compiler=path.join(root,'inert','cl.exe');
 const cancelled=[],writes=new Map();
 let now=deadline-240000;
 const proof={error:null,exitCode:0,rawExecution:{collectionComplete:true,job:{disposed:true}}};
 const context={path,performance,process,Date:class extends Date{static now(){return now;}},
  fs:{readFileSync:()=>'{"negativeMutations":[]}',writeFileSync:(file,text)=>writes.set(path.basename(file),JSON.parse(text))},
  packagePin:file=>({path:file}),resourceFixtureEnvironment:()=>({}),resourceDeclaredSourcePins:()=>[],
  rawProgramLauncherDeclaration:()=>({program:'inert'}),selectedNativeTools:()=>({native:{compiler}}),
  getDeckyUpdateRecoveryAdapters:()=>[{artifactInputs:[path.join(path.dirname(compiler),'vctip.exe')]}],
  spawnSync:()=>({status:0,stdout:'134400334548771392'}),resourceCacheTests:null,resourceWorkerTests:null,
  startOwnedRawProducer:({id})=>({wait:async()=>proof,cancel:async()=>{cancelled.push(id);now=deadline;return proof;}})};
 vm.runInNewContext(source.slice(source.indexOf('export function allocateResourceBudget')).replaceAll('export ',''),context,{timeout:1000});
 await assert.rejects(context.executeBaselineResources({repo:root,out:'inert',sourceInputs:[],mode:'owned-sequential',deadlineEpochMs:deadline}),/resource budget exhausted/);
 assert.deepEqual(cancelled,['resource-cache','resource-worker']);
 const failure=writes.get('resource-execution-failure.json');
 assert.equal(failure.status,'FAIL');
 for(const field of ['toolDeclarationAndPinMs','ownerQueryMs'])assert.ok(Number.isFinite(failure.resourceScheduling.ownedPreparation[field]));
 assert.deepEqual(failure.cleanupErrors,[]);
 assert.deepEqual(Object.keys(failure.resourceExecutions),['cache','worker']);
});
test('prepares all original 13 native modes and nine mutant headers without executing them',()=>{
 const result=prepareNativeSource(inputs);
 assertNativeModeCoverage(result.outputs,modes);
 const missing=new Map(result.outputs);missing.delete('fixed.cpp');
 assert.throws(()=>assertNativeModeCoverage(missing,modes),/"missingModes":\["fixed"\]/);
 const extra=new Map(result.outputs);extra.set('unregistered.cpp','');
 assert.throws(()=>assertNativeModeCoverage(extra,modes),/"unregisteredModes":\["unregistered"\]/);
 assert.throws(()=>assertNativeModeCoverage(result.outputs,[...modes,modes[0]]),/Native mode coverage mismatch/);
 assert.deepEqual([...result.outputs.keys()].filter(name=>name.endsWith('.cpp')).sort(),modes.map(name=>name+'.cpp').sort());
 assert.equal(result.outputs.size,22);
 assert.equal(result.outputs.get('retained-manual.h'),inputs.repairHeader.replace(retainedArm,'false'));
 for(const text of result.outputs.values())assert.doesNotMatch(text,/\/\*__[A-Z_]+__\*\//);
 assert.equal(result.extraction.mainSha256,inputs.mainSha256);
 assert.equal(result.extraction.committedDelivery.includesSenderAndTimerConsumer,true);
 assert.ok(main.includes('sleepPowerPostResumeCommit(g_hwnd,generation);'));
 const timerBegin=main.indexOf('if(w==kSleepPowerRedeliveryTimer){');
 const timer=cppBlock(main,main.indexOf('{',timerBegin),'committed repair timer').body;
 assert.ok(timer.includes('sleepPowerRedeliverCommitted(h);'));
 for(const [field,anchor] of [['admission','[]() -> ymcc::deckysidebar::LaunchAdmission {'],['modeChanged',modeAnchor],['stableBigPicture','modeObserver.stableBigPicture = []']]){
  const body=result.extraction[field],start=main.indexOf(anchor);
  assert.ok(start>=0&&body.begin>=start&&body.end>body.begin);
  const text=main.slice(body.begin+1,body.end-1);
  assert.equal(digest(text),body.sha256);
  assert.equal(result.outputs.get('fixed.cpp').split(text).length,2);
 }
 const fixed=result.outputs.get('fixed.cpp');
 assert.match(fixed,/const char\* publicationTrigger=fixtureDirectModeTrigger/);
 assert.match(fixed,/\.changedWithTrigger=productionModeChanged/);
 assert.doesNotMatch(fixed,/\.changed=productionModeChanged/);
 const begin=main.indexOf('    case WM_POWER_RESUME_COMMIT:')+'    case WM_POWER_RESUME_COMMIT:'.length;
 const end=main.indexOf('    case WM_POWER_INPUT_RECOVER:',begin);
 const commit=main.slice(begin,end);
 const entry='g_powerLifecycle.load(std::memory_order_acquire) != PowerLifecycle::Ready';
 const fanout='g_powerLifecycle.load(std::memory_order_acquire) == PowerLifecycle::Ready';
 const readyMismatch='g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready';
 const dispatch=readyMismatch+')return false;';
 assert.ok(begin<end&&fixed.includes(commit));
 for(const term of [entry,fanout,dispatch])assert.equal(commit.split(term).length,2);
 assert.equal(result.outputs.get('wake-power-guard-negative.cpp'),fixed.replace(commit,()=>
  commit.replace(entry,'false').replace(fanout,'true').replace(dispatch,'false)return false;')));
 for(const replacement of ['false)return false;',readyMismatch+' || '+dispatch]){
  const drifted=main.slice(0,begin)+commit.replace(dispatch,replacement)+main.slice(end);
  assert.throws(()=>prepareNativeSource({...inputs,main:drifted}),/Review unique native wake power dispatch mutation anchor/);
 }
 if(commit.includes('if(exiting()||generation!=currentPowerGeneration()||')){
  const owner='const auto exiting=[] { return g_nativeQuitPosted||g_exitRequested.load(std::memory_order_acquire); };';
  assert.ok(commit.includes(owner));
  const changedOwner=commit.replace(owner,'const auto exiting=[] { return false; };');
  assert.throws(()=>prepareNativeSource({...inputs,main:main.slice(0,begin)+changedOwner+main.slice(end)}),/Review native wake power dispatch exit owner/);
 }
 const unreviewed=main.slice(0,begin)+commit.replace('auto pendingCommit=generation;',`if(${readyMismatch})return 0;auto pendingCommit=generation;`)+main.slice(end);
 assert.throws(()=>prepareNativeSource({...inputs,main:unreviewed}),/Review native wake power phase predicate set/);
 for(const [variant,call] of [['wake-binding-negative','requestBindingRefresh'],['wake-preparation-negative','requestPreparationRefresh']]){
  const needle='g_deckySidebarRuntime.'+call+'(generation)';
  assert.equal(fixed.split(needle).length,2);
  assert.equal(result.outputs.get(variant+'.cpp'),fixed.replace(needle,'false'));
  assert.throws(()=>prepareNativeSource({...inputs,main:main.replace(needle,needle+' || '+needle)}),/wake .* mutation anchor/);
 }
});
for(const name of ['SESSION_DIAGNOSTIC','PREPARE_ENVIRONMENT','WAKE_READY','ADMISSION','MODE_CHANGED','STABLE_BIGPICTURE','WAKE_COMMIT','WAKE_MESSAGE','WAKE_DELIVERY']){
 const marker='/*__'+name+'__*/';
 test('missing '+name+' template slot rejects',()=>assert.throws(()=>prepareNativeSource({...inputs,template:inputs.template.replace(marker,'')}),/Review unique native fixture template/));
 test('duplicate '+name+' template slot rejects',()=>assert.throws(()=>prepareNativeSource({...inputs,template:inputs.template+'\n'+marker}),/Review unique native fixture template/));
}
for(const anchor of ['[]() -> ymcc::deckysidebar::LaunchAdmission {',modeAnchor,'modeObserver.stableBigPicture = []','static bool deckySidebarResumeAfterIntent(','static std::string deckySidebarPrepareEnvironment(','static void deckySidebarSessionDiagnostic(','static void sleepPowerPostResumeCommit(','static void sleepPowerRedeliverCommitted(']){
 test('missing current callback '+anchor,()=>assert.throws(()=>prepareNativeSource({...inputs,main:main.replace(anchor,'MISSING_NATIVE_ANCHOR')}),/Review unique native/));
 test('duplicate current callback '+anchor,()=>assert.throws(()=>prepareNativeSource({...inputs,main:main+'\n'+anchor}),/Review unique native/));
}
test('mode observer assignment rejects a changed callback signature',()=>{
 const signature='const char* publicationTrigger) {';
 assert.ok(main.includes(signature));
 assert.throws(()=>prepareNativeSource({...inputs,main:main.replace(signature,'const char* otherTrigger) {')}),/Review native mode observer callback signature/);
});
for(const [field,anchor,message,expected=message] of [
 ['repairHeader','dispatchEntered=true;','Uncertain-dispatch mutation anchor missing','Uncertain manual-dispatch mutation anchor must be unique'],
 ['repairHeader',retainedArm,'Retained backend repair mutation anchor missing or ambiguous'],
 ['repairHeader','origin!=Origin::Automatic&&deps.freshMode?deps.freshMode(session):deps.mode(session)','Manual stale-cache mutation anchor missing'],
 ['repairHeader','if(origin==Origin::Automatic)return refuse("steam-ui-refresh-requires-user");','Automatic UI guard anchor missing'],
 ['automaticHeader','if(spent_||','Automatic budget mutation anchor missing']
])test('late original mutation is now admitted early: '+message,()=>{
 assert.ok(inputs[field].includes(anchor));
 assert.throws(()=>prepareNativeSource({...inputs,[field]:inputs[field].replaceAll(anchor,'MISSING_MUTATION_ANCHOR')}),error=>error.message===expected);
});
test('retained repair mutation rejects an ambiguous arm inside its owner',()=>{
 const repairHeader=inputs.repairHeader.replace(retainedArm,retainedArm+'||'+retainedArm);
 assert.throws(()=>prepareNativeSource({...inputs,repairHeader}),/Retained backend repair mutation anchor missing or ambiguous/);
});
test('balanced extractor preserves braces inside strings and comments',()=>{
 const source=String.raw`{const char* s="}";char c='{';/* } */ // }
 if(true){ return; }} rest`;
 const block=cppBlock(source,0,'control');
 assert.equal(source.slice(block.end),' rest');
 assert.throws(()=>cppBlock('{R"(raw)";}',0,'control'),/Review raw literal/);
 assert.throws(()=>cppBlock('{',0,'control'),/Unterminated/);
});
test('shared projection binds exact pair Startup selection and final admission before any compiler',()=>{
 const projectionInputs={main,
  template:fs.readFileSync(path.join(here,'shared-power-projection.cpp'),'utf8'),
  msiHeader:fs.readFileSync(path.join(root,'native/msi_native_foreground_isolation_runtime.h'),'utf8'),
  recoveryRuntime:fs.readFileSync(path.join(root,'native/steam_original_recovery_runtime.h'),'utf8'),
  recoveryAuto:fs.readFileSync(path.join(root,'native/sleep_recovery_auto.h'),'utf8'),
  classificationSource:fs.readFileSync(path.join(root,'native/sleep_resume_classification_native.inc'),'utf8')};
 const prepared=prepareSharedPowerProjectionSource(projectionInputs);
 const dialogBefore='retireShowingFileDialog(h);';
 const originalWindow=prepared.extraction.windowCase;
 const windowBody=main.slice(originalWindow.begin,originalWindow.end);
 if(windowBody.includes(dialogBefore)){
  assert(prepared.code.includes(windowBody),'Window delegate remains verbatim');
  const changedWindow=windowBody.replace(dialogBefore,'').replace('projectSharedPowerLifecycle(h);','projectSharedPowerLifecycle(h); '+dialogBefore);
  assert.throws(()=>prepareSharedPowerProjectionSource({...projectionInputs,main:main.replace(windowBody,changedWindow)}),/Projection window delegate changed/);
 }
 assert.equal(prepared.extraction.recoveryStartupSelector.kind,'actual-pair-ledger-selector-block');
 for(const name of ['recoveryStartupSelector','recoveryFinalAdmission']){
  const row=prepared.extraction[name],body=projectionInputs.recoveryRuntime.slice(row.begin,row.end);
  assert.equal(digest(body),row.sha256);assert.equal(prepared.code.split(body).length,2,'Exact original '+name+' is included once');
 }
 assert.equal(prepared.caseNames.filter(name=>name==='ready-classification-startup-current-consumer').length,1);
 assert.doesNotMatch(prepared.code,/@@[A-Z_]+@@/);
 if(main.includes('"fanStartupWakeGeneration"')){
  for(const name of ['fanStartupWakeCurrent','fanPublishedWakeGeneration','fanClaimStartupWake']){
   const {begin,end,sha256}=prepared.extraction[name],body=main.slice(begin,end);
   assert.equal(digest(body),sha256);
   assert.equal(prepared.code.split(body).length,2);
  }
  const close='fanHostQueueSuspend("startup-fan-wake-close",fanGeneration);';
  assert.throws(()=>prepareSharedPowerProjectionSource({...projectionInputs,main:main.replace(close,'MISSING_STARTUP_CLOSE;')}),/Fan startup Close port/);
 }
 const pair='// Startup belongs to the exact Steam/game pair in each original ledger.';
 const admission='{std::lock_guard<std::mutex> lock(c->mx);decision=routeAdmission.admit(scope,{pending.kind,pending.generation,pending.sequence},enabled);';
 for(const [name,patch,pattern] of [
  ['missing pair contract',{recoveryRuntime:projectionInputs.recoveryRuntime.replace(pair,'MISSING_PAIR_CONTRACT')},/current pair Startup contract/],
  ['duplicate pair contract',{recoveryRuntime:projectionInputs.recoveryRuntime+'\n'+pair},/current pair Startup contract/],
  ['missing actual preview',{recoveryRuntime:projectionInputs.recoveryRuntime.replace('routeAdmission.preview(scope,startup,enabled).accepted','unreviewedPairAdmission')},/Actual pair Startup admission selector missing/],
  ['missing final admission',{recoveryRuntime:projectionInputs.recoveryRuntime.replace(admission,'MISSING_FINAL_ADMISSION')},/current route final admission/],
  ['duplicate final admission',{recoveryRuntime:projectionInputs.recoveryRuntime+'\n'+admission},/current route final admission/],
  ['missing final slot',{template:projectionInputs.template.replace('@@RECOVERY_FINAL_ADMISSION@@','MISSING_FINAL_SLOT')},/current projection fixture RECOVERY_FINAL_ADMISSION/],
  ['duplicate final slot',{template:projectionInputs.template+'\n@@RECOVERY_FINAL_ADMISSION@@'},/current projection fixture RECOVERY_FINAL_ADMISSION/]
 ])assert.throws(()=>prepareSharedPowerProjectionSource({...projectionInputs,...patch}),pattern,name);
});
const run=fs.readFileSync(path.join(here,'run.mjs'),'utf8');
test('Ready pair preserves its executed prefix and rejects invalid receipts',async()=>{
 const {executeReadyPair}=await import('./committed-delivery.mjs');
 const names=['first','second'];
 for(const failure of ['none','nonzero','timeout','malformed','wrong-case','null-receipt','second-failure']){
  const calls=[],processes=[];
  const result=executeReadyPair(names,name=>{
   calls.push(name);
   const fault=failure==='second-failure'?(name==='second'?'nonzero':'none'):failure;
   const status=fault==='timeout'?null:fault==='nonzero'?1:0;
   processes.push({name:'execute-'+name,exitCode:status});
   if(fault==='timeout')throw Error('fixture timeout');
   const stdout=fault==='malformed'?'!':fault==='null-receipt'?'null':JSON.stringify({cases:[fault==='wrong-case'?'other':name]});
   return {status,stdout};
  },processes);
  const count=['none','second-failure'].includes(failure)?2:1;
  assert.deepEqual(calls,names.slice(0,count),failure);
  assert.deepEqual(result.notRun,names.slice(count),failure);
  assert.equal(result.passed,failure==='none',failure);
  assert.equal(result.results.at(-1).exitCode,processes.at(-1).exitCode,failure);
  if(['timeout','malformed','wrong-case','null-receipt'].includes(failure))assert(result.results[0].error,failure);
 }
});
const routeStart=run.indexOf('const here=path.dirname(fileURLToPath(import.meta.url)),root=');

test('Ready pair does not dispatch its second case after the parent deadline',async()=>{
 const {executeReadyPair}=await import('./committed-delivery.mjs');
 for(const n of [0,1]){
  const calls=[];
  const result=executeReadyPair(['first','second'],(name,timeout)=>{
   assert.equal(timeout,17);
   calls.push(name);return {status:0,stdout:JSON.stringify({cases:[name]})};
  },[],()=>calls.length<n?17:0);
  assert.deepEqual(calls,['first','second'].slice(0,n));
  assert.deepEqual(result.notRun,['first','second'].slice(n));
  assert.equal(result.passed,false);
 }
});

test('committed delivery refuses expired or invalid deadlines before source or output access',async t=>{
 const {runCommittedDelivery}=await import('./committed-delivery.mjs');
 t.mock.method(fs,'existsSync',()=>assert.fail('unexpected output access'));
 t.mock.method(fs,'readFileSync',()=>assert.fail('unexpected source read'));
 const key='YMCC_SIM_CASE_DEADLINE_EPOCH_MS',previous=process.env[key];
 try{
  for(const [value,code] of [['1',/COMMITTED_DELIVERY_DEADLINE_EXHAUSTED/],['bad',/COMMITTED_DELIVERY_INVALID_DEADLINE/]]){
   process.env[key]=value;
   assert.throws(()=>runCommittedDelivery({out:'inert',sharedPowerProjection:true}),code);
  }
 }finally{if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});
test('compact committed evidence refuses a directory outside the fixture core before reading files',async t=>{
 const {compactCommittedEvidence}=await import('./committed-delivery.mjs');
 t.mock.method(fs,'lstatSync',()=>assert.fail('unexpected artifact access'));
 assert.throws(()=>compactCommittedEvidence(fs.realpathSync(here),1000),/COMMITTED_DELIVERY_COMPACT_OUTSIDE_CORE/);
});
test('normal committed delivery rejects workspace escapes and redirected ancestors before source or directory creation',async t=>{
 const {runCommittedDelivery}=await import('./committed-delivery.mjs');
 const workspace=path.resolve(here,'../../../../../../..');
 const outside=path.resolve(workspace,'..','inert-outside'),parent=path.join(workspace,'inert-redirected');
 const out=path.join(parent,'missing','receipt');
 const inspected=[];
 t.mock.method(fs,'readFileSync',()=>assert.fail('unexpected source access'));
 t.mock.method(fs,'mkdirSync',()=>assert.fail('unexpected output creation'));
 t.mock.method(fs,'lstatSync',file=>{
  inspected.push(file);
  return file===parent?{isDirectory:()=>true,isSymbolicLink:()=>false}:undefined;
 });
 t.mock.method(fs,'realpathSync',file=>{assert.equal(file,parent);return outside;});
 assert.throws(()=>runCommittedDelivery({out:outside}),/COMMITTED_DELIVERY_OUTPUT_OUTSIDE_WORKSPACE/);
 assert.deepEqual(inspected,[]);
 assert.throws(()=>runCommittedDelivery({out}),/COMMITTED_DELIVERY_OUTPUT_REDIRECTED_OR_NOT_DIRECTORY/);
 assert.deepEqual(inspected,[out,path.dirname(out),parent]);
});
test('committed delivery replaces all spellings of inherited temp variables for children',async()=>{
 const {committedDeliveryChildEnvironment}=await import('./committed-delivery.mjs');
 const out=path.join(here,'inert-owned-output');
 const inherited=Object.freeze({Temp:'old-temp',TMP:'old-tmp',tmp:'old-tmp-alias',tmpDir:'old-tmpdir',Path:'retained'});
 assert.deepEqual(committedDeliveryChildEnvironment(out,inherited),{Path:'retained',TEMP:out,TMP:out,TMPDIR:out});
});
test('ephemeral failure budget counts old archives and loose files before dispatch',async()=>{
 const {checkFailureBudget}=await import('./committed-delivery.mjs');
 const current=path.join(here,'hwinfo-committed-delivery-Xyz123');
 let count=1,bytes=112*1024*1024,link=false;
 const io={
  readdirSync(dir){
   if(dir===here)return [path.basename(current),'unrelated',...Array.from({length:count},(_,i)=>'hwinfo-committed-delivery-'+String(i).padStart(6,'0'))];
   return path.basename(dir)==='run'?['compile.log']:['failure.zip','run'];
  },
  lstatSync(file){
   const leaf=path.basename(file),regular=leaf==='failure.zip'||leaf==='compile.log';
   return {isSymbolicLink:()=>link,isDirectory:()=>!regular,isFile:()=>regular,size:leaf==='compile.log'?1:bytes-1};
  }
 };
 assert.deepEqual(checkFailureBudget(current,io),{runs:1,entries:3,bytes});
 bytes++;
 assert.throws(()=>checkFailureBudget(current,io),/BYTE_LIMIT/);
 link=true;
 assert.throws(()=>checkFailureBudget(current,io),/FAILURE_LINK/);
 link=false;bytes=2;count=15;
 assert.equal(checkFailureBudget(current,io).runs,15);
 count++;
 assert.throws(()=>checkFailureBudget(current,io),/RUN_LIMIT/);
 count=1;
 const crowded={...io,readdirSync:dir=>dir===here?io.readdirSync(dir):Array(2049).fill('file')};
 assert.throws(()=>checkFailureBudget(current,crowded),/ENTRY_LIMIT/);
 const {checkScratchBudget}=await import('../../../fixtures/fixture_failure_budget.mjs');
 const boot=path.join(here,'hwinfo-boot-Xyz123');
 for(const full of ['boot','committed-delivery']){
  const siblings=Array.from({length:16},(_,i)=>'hwinfo-'+full+'-'+String(i).padStart(6,'0'));
  siblings.push(full==='boot'?'hwinfo-committed-delivery-Old123':'hwinfo-boot-Old123');
  const mixed={...io,readdirSync:dir=>dir===here?[path.basename(boot),path.basename(current),...siblings]:[]};
  const checkBoot=()=>checkScratchBudget(boot,'boot',mixed);
  const checkDelivery=()=>checkFailureBudget(current,mixed);
  if(full==='boot'){
   assert.throws(checkBoot,/BOOT_FAILURE_RUN_LIMIT/);
   assert.equal(checkDelivery().runs,1);
  }else{
   assert.throws(checkDelivery,/COMMITTED_FAILURE_RUN_LIMIT/);
   assert.equal(checkBoot().runs,1);
  }
 }
});
test('archive write failure removes only an owned incomplete prefix',async()=>{
 const {writeFailureArchive,archiveEnvironment}=await import('../../../fixtures/fixture_failure_budget.mjs');
 const inherited=Object.freeze({Temp:'old',TMP:'old',tmp:'old',tmpDir:'old',psModuleAnalysisCachePath:'old',
  powershell_telemetry_optout:'old',Path:'preserve'});
 assert.deepEqual(archiveEnvironment(here,inherited),{
  TEMP:here,TMP:here,TMPDIR:here,PSModuleAnalysisCachePath:'NUL',POWERSHELL_TELEMETRY_OPTOUT:'1',Path:'preserve'
 });
 for(const fault of ['ok','exists','short','empty','replaced','changed','flush','shared']){
  let removed=false,closed=false;
  const data=Buffer.from('payload');
  const id={isFile:()=>true,nlink:1n,ino:2n,dev:3n,birthtimeNs:4n,mtimeNs:5n};
  const io={
   openSync:(_,mode)=>{assert.equal(mode,'wx');if(fault==='exists')throw Error('exists');return 45;},
   fstatSync:()=>id,
   writeFileSync:()=>{if(!['ok','flush'].includes(fault))throw Error('full');},
   fsyncSync:()=>{if(fault==='flush')throw Error('full');},
   closeSync:()=>{closed=true;},
   lstatSync:()=>({...id,size:fault==='empty'?0n:fault==='flush'?7n:2n,
    ino:fault==='replaced'?3n:2n,nlink:fault==='shared'?2n:1n}),
   readFileSync:()=>Buffer.from(fault==='empty'?'':fault==='changed'?'xx':'pa'),
   unlinkSync:()=>{removed=true;}
  };
  const write=()=>writeFailureArchive('failure.zip',data,io);
  if(fault==='ok')write();else assert.throws(write,/exists|full/);
  assert.equal(closed,fault!=='exists');
  assert.equal(removed,['short','empty'].includes(fault),fault);
 }
});
test('compile failure archive requires a matching completed compiler receipt',async()=>{
 const {completedCompileFailure}=await import('./committed-delivery.mjs');
 const record={name:'compile',pid:42,signal:null,exitCode:2,args:['/c',path.join(here,'build.cmd')]};
 for(const message of ['COMMITTED_DELIVERY_COMPILE_FAILED','RECOVERY_POWER_COMPILE_FAILED']){
  const error=new assert.AssertionError({message,actual:2,expected:0});
  assert.equal(completedCompileFailure(error,record,here),true);
  for(const changed of [{pid:0},{signal:'SIGTERM'},{error:'ETIMEDOUT'},{exitCode:null},{exitCode:1},{args:['other.cmd']},{name:'execute'}]){
   assert.equal(completedCompileFailure(error,{...record,...changed},here),false);
  }
 }
});
test('optional evidence compression leaves a receipt reserve and does not dispatch on expiration',async()=>{
 const {finishCommittedEvidence}=await import('./committed-delivery.mjs');
 const calls=[],options={enabled:true,out:'inert',now:()=>1000,compact:(out,timeout)=>{
  calls.push([out,timeout]);return {status:'COMPRESSED'};
 }};
 assert.deepEqual(finishCommittedEvidence({...options,enabled:false,deadline:Infinity}),{});
 for(const deadline of [999,3000])assert.deepEqual(finishCommittedEvidence({...options,deadline}),
  {evidenceStorage:{status:'SKIPPED_DEADLINE'}});
 assert.deepEqual(calls,[]);
 for(const deadline of [3001,Infinity])assert.deepEqual(finishCommittedEvidence({...options,deadline}),
  {evidenceStorage:{status:'COMPRESSED'}});
 assert.deepEqual(calls,[['inert',1],['inert',20000]]);
 const sim=path.resolve(here,'../../../../../../../Testing/YMCC/Evidence/Build/Sim');
 const automatic=out=>finishCommittedEvidence({...options,out,enabled:false,deadline:5000});
 for(const area of ['Cache/task','Runs','Temp-old/task','../Runs/task']){
  assert.deepEqual(automatic(path.resolve(sim,area)),{});
 }
 for(const area of ['Runs','Temp']){
  const out=path.join(sim,area,'task','committed-delivery');
  const before=calls.length;
  assert.deepEqual(finishCommittedEvidence({...options,out,enabled:false,ephemeral:true,deadline:5000}),{});
  assert.equal(calls.length,before,'temporary outputs must not run compact.exe before ZIP archival');
  assert.deepEqual(automatic(out),{evidenceStorage:{status:'COMPRESSED'}});
  assert.deepEqual(calls.at(-1),[out,2000]);
 }
});
const routeEnd=run.indexOf('const hash=file=>',routeStart);
assert.ok(routeStart>=0&&routeEnd>routeStart);
const actualArgumentAdmission=run.slice(routeStart,routeEnd).replace('import.meta.url','runUrl');
const runUrl=pathToFileURL(path.join(here,'run.mjs')).href;
function admitArguments(args,creates,env={},existingResult=null){
 return JSON.parse(vm.runInNewContext(actualArgumentAdmission+`\nJSON.stringify({
  out,mode:typeof mode==='undefined'?null:mode,selectedCase:typeof selectedCase==='undefined'?null:selectedCase
 })`,{fileURLToPath,runUrl,path,assertWorkspaceOutput,process:{argv:['node','run.mjs',...args],env},fs:{existsSync:p=>p===existingResult,mkdirSync(p){creates.push(p);}}},{timeout:1000}));
}
test('actual baseline argument admission rejects outside output and binds admitted temp paths',()=>{
 const creates=[],outside=path.resolve(root,'../../../../unused-decky-baseline-outside');
 for(const [args,env] of [[['--evidence-dir',outside],{}],[[],{YMCC_DECKY_ARTIFACT_ROOT:outside}]]){
  assert.throws(()=>admitArguments(args,creates,env),/COMMITTED_DELIVERY_OUTPUT_OUTSIDE_WORKSPACE/);
  assert.deepEqual(creates,[]);
 }
 const out=path.join(here,'inert-baseline-temp-control'),env={Temp:'old',TMP:'old',tmpdir:'old'};
 admitArguments(['--evidence-dir',out],creates,env);
 assert.deepEqual(creates,[out]);
 assert.deepEqual(env,{TEMP:out,TMP:out,TMPDIR:out});
});
test('actual argument admission rejects a directed case without a mode before preparing a baseline',()=>{
 const creates=[],out=path.join(here,'non-writing-argument-control');
 assert.throws(()=>admitArguments(['--evidence-dir',out,'--case','decky-repeated-commit-inflight-owner'],creates),
  /^Error: COMMITTED_SELECTION_MODE_REQUIRED$/);
 assert.deepEqual(creates,[]);
});
test('actual argument admission refuses an existing baseline result before output creation',()=>{
 const creates=[],out=path.join(here,'non-writing-argument-control');
 assert.throws(()=>admitArguments(['--evidence-dir',out],creates,{},path.join(out,'result.json')),
  /^Error: DECKY_BASELINE_FRESH_RESULT_REQUIRED$/);
 assert.deepEqual(creates,[]);
});
test('actual argument admission preserves scoped routes and rejects malformed requests before output creation',()=>{
 const out=path.join(here,'non-writing-argument-control'),selectedCase='decky-repeated-commit-inflight-owner';
 const modes=['--committed-delivery-only','--shared-power-revocation-only','--shared-power-projection-only','--recovery-shared-power-only'];
 for(const mode of modes){
  const creates=[];
  assert.deepEqual(admitArguments(['--case',selectedCase,mode,'--evidence-dir',out],creates),{out,mode,selectedCase});
  assert.deepEqual(admitArguments(['--evidence-dir',out,mode],creates),{out,mode,selectedCase:null});
  assert.deepEqual(creates,[]);
 }
 for(const args of [[],['--evidence-dir',out]]){
  const creates=[];
  assert.deepEqual(admitArguments(args,creates,{YMCC_DECKY_ARTIFACT_ROOT:out}),{out,mode:null,selectedCase:null});
  assert.deepEqual(creates,[out]);
 }
 const projection=modes[2];
 for(const [args,reason] of [
  [[projection,'--case',selectedCase],'INVALID_COMMITTED_SELECTION_SHAPE'],
  [[projection,modes[1],'--evidence-dir',out],'INVALID_COMMITTED_SELECTION_SHAPE'],
  [[projection,projection,'--evidence-dir',out],'INVALID_COMMITTED_SELECTION_SHAPE'],
  [[projection,'--evidence-dir',out,'--case',selectedCase,'--case',selectedCase],'INVALID_COMMITTED_SELECTION_SHAPE'],
  [['--evidence-dir',out,'--evidence-dir',out],'INVALID_COMMITTED_SELECTION_SHAPE'],
  [[projection,'--evidence-dir',out,'--case'],'MISSING_COMMITTED_SELECTION_VALUE'],
  [['--evidence-dir',projection],'MISSING_COMMITTED_SELECTION_VALUE'],
  [['--evidence-dir',out,'--shared-power-projecton-only'],'UNKNOWN_COMMITTED_SELECTION_ARGUMENT']
 ]){
  const creates=[];
  assert.throws(()=>admitArguments(args,creates),error=>error?.message===reason,args.join(' '));
  assert.deepEqual(creates,[],args.join(' '));
 }
});
const workerScope=run.indexOf('let nativeLaunchWorker=null,cssAppearanceWorker=null;');
assert.ok(workerScope>=0);
const start=run.indexOf('try{',workerScope),end=run.indexOf(" report.additionalFieldRegressions.push('decky-local-resource-repair-and-owned-worker-20261023');",start);
assert.ok(start>workerScope&&end>start);
const actualEarlySequence=run.slice(start+4,end);
function actualSequence(overrides={},packageExit=0,resourceFailure=false,missingMutationReceipt=false){
 const calls=[],report={additionalFieldRegressions:[]},writes=new Map();
 const out='inert',packageOut=path.join(out,'package-maintenance');
 let packageRuns=0;
 const given={...inputs,...overrides};
 const values=new Map([
  [path.join(root,'native/main.cpp'),given.main],
  [path.join(here,'native-fixture.cpp'),given.template],
  [path.join(root,'native/decky_sidebar_manual_repair.h'),given.repairHeader],
  [path.join(root,'native/decky_sidebar_automatic_repair.h'),given.automaticHeader],
  [path.join(here,'field-record-community-maintenance-20261023.json'),'{}'],
  [path.join(packageOut,'result.json'),'{}']
 ]);
 const context={root,here,out,performance,baselineStartedAt:1,baselineDeadline:240001,workerParallelCompile:false,report,path,Buffer,inputs:[],hash:()=>given.mainSha256,
  process:{env:{},cwd:()=>root},
  fs:{readFileSync(file){assert.ok(values.has(file),file);return values.get(file);},
   writeFileSync(file,bytes){assert.equal(path.dirname(file),out);assert.ok(!writes.has(file));writes.set(file,bytes);},
   statSync(file){assert.ok(writes.has(file)||file===path.join(packageOut,'result.json'),file);return {size:1};}},
  PACKAGE_BASELINE_BUDGET,packageBaselineBudgetArgs,verifyPackageFixtureTools(){return {files:[]};},packageMaintenanceEnvironment(){return {};},
  spawnSync(_shell,args,options){
   assert.deepEqual(calls,['prepare']);
   assert.deepEqual(Array.from(args).slice(-6),['-TotalBudgetMs','45000','-RunBudgetMs','40000','-CleanupReserveMs','5000']);
   assert.equal(options.timeout,45000);
   assert.equal(++packageRuns,1);
   const mutationRetirement=missingMutationReceipt?[{name:'missing',independentRoot:path.join(out,'missing-mutation')}]:[];
   values.set(path.join(packageOut,'result.json'),JSON.stringify({pass:true,status:'PASS',complete:true,mutationRetirement}));
   return {status:packageExit};
  },
  prepareNativeSource(value){calls.push('prepare');return prepareNativeSource(value);},
  async executeBaselineResources({deadlineEpochMs}){assert.equal(deadlineEpochMs,240001);calls.push('resources');if(resourceFailure)throw Error('resource failure');return {};},
  startNativeLaunchWorker({deadlineMs}){assert.equal(deadlineMs,240001);calls.push('native');return {};},
  startCssAppearanceWorker({deadlineMs}){assert.equal(deadlineMs,240001);calls.push('css');return {};}};
 return {calls,report,get packageRuns(){return packageRuns;},get packageProcess(){return JSON.parse(writes.get(path.join(out,'package-maintenance-process.json')));},execute(){return vm.runInNewContext(`(async()=>{let startRelated,nativeLaunchWorker,cssAppearanceWorker;${actualEarlySequence}})()`,context,{timeout:1000});}};
}
test('actual baseline sequence prepares once, completes resources, then dispatches CSS first',async()=>{
 const observed=actualSequence();await observed.execute();
 assert.deepEqual(observed.calls,['prepare','resources','css','native']);
 assert.equal(observed.packageRuns,1);
 assert.equal(observed.report.nativeSourceAdmission.preparedFiles,22);
 assert.equal(observed.report.nativeSourceAdmission.businessRuns,0);
 const {spawnReturnedMs,identityVerifiedMs,rawWrittenMs,receiptsBoundMs}=observed.report.packageMaintenanceTiming;
 assert.ok(0<=spawnReturnedMs&&spawnReturnedMs<=identityVerifiedMs&&identityVerifiedMs<=rawWrittenMs&&rawWrittenMs<=receiptsBoundMs);
});
test('actual baseline sequence launches zero workers on source rejection',async()=>{
 const observed=actualSequence({main:main.replace('[]() -> ymcc::deckysidebar::LaunchAdmission {','MISSING')});
 await assert.rejects(observed.execute(),/Review unique native launch admission anchor/);
 assert.deepEqual(observed.calls,['prepare']);
 assert.equal(observed.packageRuns,0);
});
test('actual baseline sequence launches zero workers on formerly late mutation rejection',async()=>{
 const observed=actualSequence({repairHeader:inputs.repairHeader.replaceAll('dispatchEntered=true;','MISSING')});
 await assert.rejects(observed.execute(),/^Error: Uncertain manual-dispatch mutation anchor must be unique$/);
 assert.deepEqual(observed.calls,['prepare']);
 assert.equal(observed.packageRuns,0);
});
test('actual baseline sequence launches zero workers on package rejection',async()=>{
 const observed=actualSequence({},1);
 await assert.rejects(observed.execute(),/^Error: Decky package-maintenance consumer nonzero exit: 1$/);
 const {spawnReturnedMs,identityVerifiedMs}=observed.report.packageMaintenanceTiming;
 assert.deepEqual(observed.packageProcess.timing,{spawnReturnedMs,identityVerifiedMs});
 assert.ok(Number.isFinite(observed.report.packageMaintenanceTiming.rawWrittenMs));
 assert.equal(observed.report.packageMaintenanceTiming.receiptsBoundMs,undefined);
 assert.deepEqual(observed.calls,['prepare']);
 assert.equal(observed.packageRuns,1);
});
test('actual baseline sequence does not start background suites after resource failure',async()=>{
 const observed=actualSequence({},0,true);
 await assert.rejects(observed.execute(),/resource failure/);
 assert.deepEqual(observed.calls,['prepare','resources']);
});
test('actual baseline sequence does not admit resources when a mutation receipt is missing',async()=>{
 const observed=actualSequence({},0,false,true);
 await assert.rejects(observed.execute(),/missing-mutation.*evidence.*result\.json/);
 assert.equal(observed.packageRuns,1);
 assert.deepEqual(observed.calls,['prepare']);
 assert.ok(Number.isFinite(observed.report.packageMaintenanceTiming.rawWrittenMs));
 assert.equal(observed.report.packageMaintenanceTiming.receiptsBoundMs,undefined);
});
