import test from 'node:test';import assert from 'node:assert/strict';import {validateObserveOnlyFailure,observeOnlyHarness,OBSERVE_ONLY_FAILURE}from './observe-only-negative.mjs';
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
import vm from 'node:vm';
const processResult={status:1,signal:null},raw={schemaVersion:1,status:'FAIL',phase:'original-automatic-appearance-initial-call',message:OBSERVE_ONLY_FAILURE,automaticFunctionInStack:true,applied:0,starts:0,resets:0,completedOriginalAssertions:0,realSteamOperations:0,realCssLaunches:0,rendered:false,live:true,backendRows:7,themeCount:7,renderSamples:5,observedReadDelays:[{milliseconds:2000},{milliseconds:7000},{milliseconds:15000},{milliseconds:24000}]};
test('parent failure reports an exact stage candidate only after cleanup',()=>{
 const source=fs.readFileSync(new URL('./run.mjs',import.meta.url),'utf8');
 const begin=source.indexOf('  const stageFailure=cssReceipt.bootstrap?.error;');
 const end=source.indexOf("  throw Error('Parallel original CSS chain failed",begin);
 assert(begin>=0&&end>begin);
 const work=path.resolve('synthetic-css-work'),candidate=path.join(work,'css','STAGES.json');
 for(const [resourcesDestroyed,input,expected] of [[true,candidate,candidate],[false,candidate,undefined],[true,path.join(work,'other.json'),undefined],[true,undefined,undefined]]){
  const report={cssParallelExecution:{}};
  const cssReceipt={work,resourcesDestroyed,bootstrap:{error:'crash\nstack',failureEvidence:{stageReceiptCandidate:input}}};
  vm.runInNewContext(source.slice(begin,end),{path,report,cssReceipt});
  assert.equal(report.cssParallelExecution.stageReceiptCandidate,expected);
  assert.equal(report.cssParallelExecution.stageFailure,'crash');
 }
});
test('exact actual finite-window missing-Reconcile receipt is accepted as a preserved raw negative',()=>{assert.equal(validateObserveOnlyFailure(processResult,raw).originalRawStatus,'FAIL');assert(observeOnlyHarness().includes('. $taskTestSource -Out $taskResultRoot -ComponentRoot $taskComponentRoot'));});
for(const[field,value]of [['message','compile failed'],['automaticFunctionInStack',false],['renderSamples',0],['starts',1],['applied',8],['completedOriginalAssertions',1],['rendered',true],['themeCount',8],['phase','unrelated']])test('reject wrong negative '+field,()=>assert.throws(()=>validateObserveOnlyFailure(processResult,{...raw,[field]:value})));
test('natural positive exit cannot count as negative detection',()=>assert.throws(()=>validateObserveOnlyFailure({status:0},raw)));
test('timeout or process errors cannot count as business detection',()=>assert.throws(()=>validateObserveOnlyFailure({...processResult,error:Error('timeout')},raw)));
test('runtime crash is reported before reading the business receipt',()=>{
 let reads=0;
 assert.throws(()=>validateObserveOnlyFailure({...processResult,status:3221225477},()=>{reads++;return raw;}),error=>error.actual===3221225477&&error.message.includes('OBSERVE_ONLY_MUST_FAIL_NATURALLY'));
 assert.equal(reads,0);
 assert.throws(()=>validateObserveOnlyFailure(processResult,()=>null),/OBSERVE_ONLY_PRODUCTION_GUARD_RECEIPT_REQUIRED/);
 assert.equal(validateObserveOnlyFailure(processResult,()=>raw).originalRawStatus,'FAIL');
});
test('CSS sequence refuses expired admission and preserves the observe-only crash stage',async t=>{
 const parent=fs.realpathSync('G:/YeManCC-Work/Testing/YMCC/Workspace');
 const root=fs.mkdtempSync(path.join(parent,'css-stage-unit-'));
 assert.equal(path.dirname(fs.realpathSync(root)),parent);
 t.after(()=>fs.rmSync(root,{recursive:true}));
 const pack=path.join(root,'PowerControl','steam-appearance');fs.mkdirSync(pack,{recursive:true});
 fs.writeFileSync(path.join(pack,'manifest.json'),'{"files":[]}');
 for(const name of ['preset.ps1','idle.ps1','resident.ps1'])fs.writeFileSync(path.join(pack,name),'');
 fs.writeFileSync(path.join(root,'PowerControl','steam-appearance.ps1'),"$applied=Invoke-AppearanceControl 'Reconcile'");
 const original=cp.spawnSync;let calls=0;
 cp.spawnSync=(_program,args,options)=>{
  assert(options.timeout>0&&options.timeout<=45000);
  const id=String(calls+1).padStart(2,'0');
  const dispatch=JSON.parse(fs.readFileSync(path.join(root,'crash','process-'+id+'.dispatch.json'),'utf8'));
  assert.equal(dispatch.index,calls);assert.equal(dispatch.actualTimeoutMs,options.timeout);
  assert.deepEqual(dispatch.args,args);assert.equal(Object.hasOwn(dispatch,'pid'),false);
  if(++calls===1){const out=args[args.indexOf('-Out')+1];fs.mkdirSync(out);fs.writeFileSync(path.join(out,'result.json'),'{"passed":64}');return {status:0,pid:111};}
  return {status:3221225477,pid:222};
 };
 syncBuiltinESMExports();
 try{
  const {runCssAppearanceSequence:run}=await import('./css-appearance-sequence.mjs');
  const options={repo:root,powershell:process.execPath};
  assert.throws(()=>run({...options,work:path.join(root,'expired'),deadlineMs:Date.now()}),/SHARED_DEADLINE_BEFORE_STAGE/);
  assert.equal(calls,0);
  assert.deepEqual(fs.readdirSync(path.join(root,'expired')),[]);
  const work=path.join(root,'crash');
  assert.throws(()=>run({...options,work,deadlineMs:Date.now()+5000}),/OBSERVE_ONLY_MUST_FAIL_NATURALLY/);
  assert.equal(calls,2);
  const stages=JSON.parse(fs.readFileSync(path.join(work,'STAGES.json'),'utf8'));
  assert.equal(stages.length,2);assert.equal(stages[1].stage,'observe-only');assert.equal(stages[1].pid,222);
  assert.equal(stages[1].status,3221225477);assert(stages[1].actualTimeoutMs<=5000);
 }finally{cp.spawnSync=original;syncBuiltinESMExports();}
});
