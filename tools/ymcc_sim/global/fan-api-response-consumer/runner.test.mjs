import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {parseArgs,verifyOriginalOutcome,runFanResponse,fanResponseJobEnvironment,releaseFanResponseJobScratch} from './run.mjs';import {getFanApiResponseConsumerAdapters,CASE_ID,REPO} from './adapter.mjs';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8'));
function raw(negative=false){return{exitCode:negative?1:0,signal:null,error:null,stdout:JSON.stringify({ok:!negative,checks:negative?80:81,failed:negative?1:0,scope:spec.originalScope,failures:negative?[spec.fault.expectedFailure]:[]}),boundary:{kind:'fan-global-runtime-boundary',status:negative?'FAIL':'PASS',exitCode:negative?1:0,explicitExitCalled:false,denied:[],boundaries:{realNetwork:false,realChildProcess:false,nativeLibraryLoad:false,writesOutsideEvidence:false,realHostMain:false,hardwareAccess:false,operatingSystemSleep:false}}};}
test('descriptor directly executes the original adapter contract without a main or Host source dependency',()=>{const[a]=getFanApiResponseConsumerAdapters();assert.equal(a.id,CASE_ID);for(const file of [spec.original,'src/bridge/fanApi.ts','src/bridge/api.ts','src/bridge/fanDiagnostics.ts','src/bridge/ipc.ts'])assert(a.evidenceInputs.includes(file));assert(!a.evidenceInputs.includes('native/main.cpp'));assert(!a.evidenceInputs.some(file=>file.startsWith('FanLab/')));assert.deepEqual(a.resultFiles,['fan-response/result.json']);});
test('the exact original81 summary and natural process endpoint pass',()=>{const report=verifyOriginalOutcome(raw(),spec);assert.equal(report.checks,81);assert.equal(report.failed,0);assert.equal(report.ok,true);});
test('the private heartbeat identity fault requires80 successes and its one exact original failed check',()=>{const report=verifyOriginalOutcome(raw(true),spec,{negative:true});assert.equal(report.checks,80);assert.deepEqual(report.failures,[spec.fault.expectedFailure]);for(const patch of [{failures:['unrelated compile error']},{checks:79},{ok:true},{failures:[spec.fault.expectedFailure,'extra'],failed:2,checks:79}]){const r=raw(true);r.stdout=JSON.stringify({...JSON.parse(r.stdout),...patch});assert.throws(()=>verifyOriginalOutcome(r,spec,{negative:true}));}});
test('zero exit without an original complete report cannot pass',()=>{for(const text of ['',JSON.stringify({ok:true}),JSON.stringify({...JSON.parse(raw().stdout),checks:80}),JSON.stringify({...JSON.parse(raw().stdout),scope:'physical-host'}),'compiler failed'])assert.throws(()=>verifyOriginalOutcome({...raw(),stdout:text},spec));});
test('borrowed or repeated final JSON objects are rejected',()=>{const r=raw();for(const text of [r.stdout+'\n'+r.stdout,'other producer\n'+r.stdout])assert.throws(()=>verifyOriginalOutcome({...r,stdout:text},spec),/FINAL_JSON_REQUIRED/);});
test('timeout, signal, wrong exit and explicit producer exit cannot substitute for natural completion',()=>{for(const patch of [{error:'ETIMEDOUT'},{signal:'SIGTERM'},{exitCode:1}])assert.throws(()=>verifyOriginalOutcome({...raw(),...patch},spec),/PROCESS_NOT_COMPLETE/);const explicit=raw();explicit.boundary.explicitExitCalled=true;assert.throws(()=>verifyOriginalOutcome(explicit,spec),/RUNTIME_BOUNDARY/);});
test('a caught forbidden operation still invalidates otherwise valid success text',()=>{for(const mode of ['denied','network','hardware','missing']){const r=raw();if(mode==='denied')r.boundary.denied.push('outside file');else if(mode==='network')r.boundary.boundaries.realNetwork=true;else if(mode==='hardware')r.boundary.boundaries.hardwareAccess=true;else delete r.boundary.boundaries.realHostMain;assert.throws(()=>verifyOriginalOutcome(r,spec),/RUNTIME_BOUNDARY/);}});
test('original report counters and unknown fields cannot upgrade or conceal failures',()=>{for(const patch of [{checks:80.5,failed:.5},{failed:1,failures:[]},{ok:false},{hardwareAccepted:true}]){const r=raw();r.stdout=JSON.stringify({...JSON.parse(r.stdout),...patch});assert.throws(()=>verifyOriginalOutcome(r,spec));}});
test('CLI and direct runner accept only fresh evidence inside the workspace',async t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const fresh=path.join(root,'fresh'),outside='C:/ymcc-fan-response-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 for(const args of [[],['--bad',fresh],['--evidence-dir','relative'],['--evidence-dir',REPO],['--evidence-dir',root],['--evidence-dir',fresh,'extra']])assert.throws(()=>parseArgs(args));
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runFanResponse(outside),/inside G:/);
 const target=path.join(root,'target'),junction=path.join(root,'alias');fs.mkdirSync(target);fs.symlinkSync(target,junction,'junction');
 const identity=fs.lstatSync(junction,{bigint:true});
 try{
  assert.throws(()=>parseArgs(['--evidence-dir',path.join(junction,'fresh')]),/ordinary directories/);
  await assert.rejects(runFanResponse(path.join(junction,'fresh')),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  const observed=fs.lstatSync(junction,{bigint:true});
  assert(observed.isSymbolicLink()&&observed.dev===identity.dev&&observed.ino===identity.ino&&observed.birthtimeNs===identity.birthtimeNs);
  fs.unlinkSync(junction);
 }
});
test('fixture Job environment replaces mixed-case temp and cache overrides',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const [adapter]=getFanApiResponseConsumerAdapters();assert(adapter.evidenceInputs.includes('tools/boot_modes_fixture/harness.mjs'));
 const poison='C:/outside-fixture',env=fanResponseJobEnvironment(root,{Temp:poison,tMP:poison,TmpDir:poison,esbuild_temp_dir:poison,Node_Options:poison,node_path:poison,NODE_COMPILE_CACHE:poison,NODE_V8_COVERAGE:poison,psmoduleanalysiscachepath:poison,SystemRoot:'C:/Windows'});
 assert(!Object.values(env).includes(poison));
 for(const name of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[name],root);
 assert.equal(env.PSModuleAnalysisCachePath,path.join(root,'ps-module-analysis-cache'));
 assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');assert.equal(env.SystemRoot,'C:/Windows');
});
test('Job cache is removed only after natural zero and leaves evidence intact',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const scratch=createFixtureCaseScratch(root),cache=path.join(scratch.root,'cache'),raw=path.join(root,'job.stdout.log');
 fs.writeFileSync(cache,'regenerable');fs.writeFileSync(raw,'original');
 const receipt={status:'EXITED',rootExitCode:0,jobAssigned:true,childExitedBeforeReturn:true,zeroObservedBeforeDispose:true,activeProcessesFinal:0,terminationRequested:false,jobDisposed:true};
 for(const incomplete of [null,{...receipt,status:'TIMEOUT'},{...receipt,activeProcessesFinal:1},{...receipt,terminationRequested:true},{...receipt,jobDisposed:false}]){
  assert.throws(()=>releaseFanResponseJobScratch(scratch,incomplete),/JOB_NOT_NATURAL_ZERO/);
  assert.equal(fs.readFileSync(cache,'utf8'),'regenerable');
 }
 releaseFanResponseJobScratch(scratch,receipt);
 assert(!fs.existsSync(scratch.root));assert.equal(fs.readFileSync(raw,'utf8'),'original');
});
