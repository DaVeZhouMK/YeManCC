import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {parseArgs,verifyReport,verifyExecution,runPending,pendingJobEnvironment} from './run.mjs';import {getFanPendingAcquisitionAdapters,REPO,CASE_ID} from './adapter.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8'));
function report(fault=null){const failures=new Map((fault?.expectedFailures??[]).map(r=>[r.index,r]));return {ok:!fault,checks:44,hardwareCalls:0,scope:spec.originalScope,results:spec.expectedRows.map((r,i)=>failures.has(i)?{...r,ok:false,error:failures.get(i).error,calls:[],adoptions:[],observations:[]}:{...r,ok:true,evidence:{original:true}})};}
function raw(fault=null){return {exitCode:fault?1:0,signal:null,error:null,stdout:JSON.stringify(report(fault)),boundary:{kind:'fan-global-runtime-boundary',status:fault?'FAIL':'PASS',exitCode:fault?1:0,explicitExitCalled:false,denied:[],boundaries:{realNetwork:false,realChildProcess:false,nativeLibraryLoad:false,writesOutsideEvidence:false,realHostMain:false,hardwareAccess:false,operatingSystemSleep:false}}};}
test('descriptor selects real public frontend acquisition suite, no main or Host dependency',()=>{const[a]=getFanPendingAcquisitionAdapters();assert.equal(a.id,CASE_ID);for(const source of[spec.original,'src/bridge/fanHost.ts','tools/fixtures/fan_no_io_host.ts'])assert(a.evidenceInputs.includes(source));assert(!a.evidenceInputs.includes('native/main.cpp'));assert.deepEqual(a.resultFiles,['fan-pending-acquisition/result.json']);});
test('exact original44 ordered successful rows reach the endpoint',()=>{assert.equal(verifyExecution(raw(),spec).passedRows,44);});
test('family and name order remains exact even when names repeat in different families',()=>{for(const mutate of[r=>r.results.reverse(),r=>{r.results[0].family='MSI';},r=>{r.results[1]={...r.results[0]};}]){const r=report();mutate(r);assert.throws(()=>verifyReport(r,spec));}});
test('empty, partial, duplicate or borrowed final JSON cannot pass',()=>{for(const stdout of['',JSON.stringify({...report(),results:report().results.slice(1)}),raw().stdout+'\n'+raw().stdout,'borrowed\n'+raw().stdout])assert.throws(()=>verifyExecution({...raw(),stdout},spec));});
test('scope, hardware counter, root shape and row status are enforced',()=>{for(const patch of[{scope:'physical'},{hardwareCalls:1},{checks:43},{ok:false},{acceptedHardware:true}])assert.throws(()=>verifyReport({...report(),...patch},spec));const r=report();r.results[0].ok='true';assert.throws(()=>verifyReport(r,spec));});
test('both private faults require all44 rows and their exact original failure matrices',()=>{for(const fault of spec.faults){const r=verifyExecution(raw(fault),spec,{fault});assert.equal(r.failedRows,fault.expectedFailures.length);const wrong=report(fault);wrong.results[fault.expectedFailures[0].index].error='compiler failed';assert.throws(()=>verifyReport(wrong,spec,{fault}));assert.throws(()=>verifyReport(report(),spec,{fault}));}});
test('wrong fault identity or failure-family cannot substitute for required rejection',()=>{assert.throws(()=>verifyExecution(raw(spec.faults[0]),spec,{fault:spec.faults[1]}));const r=report(spec.faults[0]);r.results[0].family='wrong';assert.throws(()=>verifyReport(r,spec,{fault:spec.faults[0]}));});
test('failed rows require original assertion errors and retained calls/adoptions/observations',()=>{for(const key of['error','calls','adoptions','observations']){const fault=spec.faults[0],r=report(fault);delete r.results[fault.expectedFailures[0].index][key];assert.throws(()=>verifyReport(r,spec,{fault}));}});
test('timeout, signal or wrong exit cannot substitute for natural completion',()=>{for(const patch of[{error:'ETIMEDOUT'},{signal:'SIGTERM'},{exitCode:1}])assert.throws(()=>verifyExecution({...raw(),...patch},spec));});
test('missing/denied/explicit-exit runtime evidence invalidates valid-looking JSON',()=>{for(const patch of[{explicitExitCalled:true},{denied:['outside']},{status:'FAIL'},{boundaries:{}}])assert.throws(()=>verifyExecution({...raw(),boundary:{...raw().boundary,...patch}},spec));assert.throws(()=>verifyExecution({...raw(),boundary:null},spec));});
test('CLI and direct runner require fresh G-workspace evidence with no redirected ancestors',async t=>{
 const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));t.after(remove);
 const fresh=path.join(root,'fresh'),outside='D:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 for(const args of [[],['--bad',root],['--evidence-dir','relative'],['--evidence-dir',root],['--evidence-dir',path.join(REPO,'fresh-pending')],['--evidence-dir',root,'extra']])assert.throws(()=>parseArgs(args));
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runPending(outside),/inside G:/);
 const target=path.join(root,'target'),alias=path.join(root,'alias');fs.mkdirSync(target);fs.symlinkSync(target,alias,'junction');
 const identity=fs.lstatSync(alias,{bigint:true});
 try{
  const redirected=path.join(alias,'fresh');
  assert.throws(()=>parseArgs(['--evidence-dir',redirected]),/ordinary directories/);
  await assert.rejects(runPending(redirected),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  displayOwnerDirectory(path.dirname(alias));
  const current=fs.lstatSync(alias,{bigint:true});
  assert(current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino&&current.birthtimeNs===identity.birthtimeNs);
  assert.equal(path.relative(target,fs.realpathSync.native(alias)),'');fs.unlinkSync(alias);
 }
 const env=pendingJobEnvironment(root,{Temp:'D:/temp',NODE_V8_COVERAGE:'C:/coverage',Node_Compile_Cache:'D:/cache',Node_Path:'C:/modules',PSModuleAnalysisCachePath:'C:/ps-cache'});
 for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[key],root);
 assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');assert.equal(env.PSModuleAnalysisCachePath,path.join(root,'ps-module-analysis-cache'));
 assert(!Object.keys(env).some(key=>['NODE_OPTIONS','NODE_PATH','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'].includes(key.toUpperCase())));
});
