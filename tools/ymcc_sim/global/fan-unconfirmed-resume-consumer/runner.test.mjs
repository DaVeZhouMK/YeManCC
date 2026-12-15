import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {parseArgs,verifyReport,verifyExecution,verifyLeafCoverage,runPending,resumeJobEnvironment} from './run.mjs';import {getFanUnconfirmedResumeAdapters,REPO,CASE_ID} from './adapter.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8'));
function report(fault=null){const failed=new Map((fault?.expectedFailures??[]).map(r=>[r.index,r]));return{ok:!fault,checks:30,hardwareCalls:0,scope:spec.originalScope,results:spec.expectedNames.map((name,i)=>failed.has(i)?{name,ok:false,error:failed.get(i).error,calls:[],counts:{launches:1,stops:0,handshakes:1,identities:0,powerReads:1}}:{name,ok:true,evidence:{original:true}})};}
function raw(fault=null){return{exitCode:fault?1:0,signal:null,error:null,stdout:JSON.stringify(report(fault)),boundary:{kind:'fan-global-runtime-boundary',status:fault?'FAIL':'PASS',exitCode:fault?1:0,explicitExitCalled:false,denied:[],boundaries:{realNetwork:false,realChildProcess:false,nativeLibraryLoad:false,writesOutsideEvidence:false,realHostMain:false,hardwareAccess:false,operatingSystemSleep:false}}};}
function coverage(){let program='',functions=[];for(const[role,text]of Object.entries(spec.leafCoverageTexts)){const start=program.length;program+=text+'\n';functions.push({functionName:role,ranges:[{startOffset:start,endOffset:start+text.length,count:role.startsWith('memory')?1:0}]});}return{program,data:{result:[{url:'file:///owned/program.mjs',functions}]}};}
test('descriptor uses only original public resume sources and explicit leaf proof',()=>{const[a]=getFanUnconfirmedResumeAdapters();assert.equal(a.id,CASE_ID);assert(a.evidenceInputs.includes(spec.original));assert(a.evidenceInputs.includes(spec.leafControl));assert(!a.evidenceInputs.includes('native/main.cpp'));assert.equal(a.artifactInputs.length,58);});
test('original30 ordered complete JSON passes',()=>assert.equal(verifyExecution(raw(),spec).passedRows,30));
test('partial, duplicated and reordered original rows are refused',()=>{for(const rows of[report().results.slice(1),[...report().results].reverse(),[...report().results.slice(0,29),report().results[0]]])assert.throws(()=>verifyReport({...report(),results:rows},spec));});
test('scope, hardware counter, root shape and borrowed summaries cannot pass',()=>{for(const patch of[{scope:'real sleep'},{hardwareCalls:1},{checks:29},{physicalAccepted:true}])assert.throws(()=>verifyReport({...report(),...patch},spec));for(const stdout of['',raw().stdout+'\n'+raw().stdout,'borrowed\n'+raw().stdout])assert.throws(()=>verifyExecution({...raw(),stdout},spec));});
test('private source fault keeps20 assertion errors separate from5 original production refusals',()=>{const fault=spec.faults[0],r=verifyExecution(raw(fault),spec,{fault});assert.equal(r.assertionFailures,20);assert.equal(r.productionErrors,5);const changed=report(fault);changed.results[0].error='compiler failed';assert.throws(()=>verifyReport(changed,spec,{fault}));assert.throws(()=>verifyReport(report(),spec,{fault}));});
test('wrong exit, timeout, signal, guard denial or explicit exit cannot replace completion',()=>{for(const patch of[{exitCode:1},{error:'ETIMEDOUT'},{signal:'SIGTERM'}])assert.throws(()=>verifyExecution({...raw(),...patch},spec));for(const patch of[{denied:['outside']},{explicitExitCalled:true},{boundaries:{}}])assert.throws(()=>verifyExecution({...raw(),boundary:{...raw().boundary,...patch}},spec));});
test('leaf control requires captured fake2, no native export call, and memory-only process counters',()=>{const report={ok:true,kind:'fan-unconfirmed-resume-leaf-boundary',capturedFakeFindExactCalls:2,nativeExportCalls:0,memoryLauncherStarts:1,memoryLauncherStops:0,hardwareCalls:0,realPidControlled:false,scope:spec.leafControlScope};assert(verifyExecution({...raw(),stdout:JSON.stringify(report)},spec,{leaf:true}).leafControl);for(const patch of[{capturedFakeFindExactCalls:0},{nativeExportCalls:1},{realPidControlled:true},{memoryLauncherStarts:2}])assert.throws(()=>verifyExecution({...raw(),stdout:JSON.stringify({...report,...patch})},spec,{leaf:true}));});
test('coverage binds exact function ranges and original program URL',()=>{const c=coverage();assert.equal(verifyLeafCoverage(c.data,c.program,'file:///owned/program.mjs',spec).nativeFindExact.calls,0);assert.throws(()=>verifyLeafCoverage(c.data,c.program,'file:///borrowed/program.mjs',spec));assert.throws(()=>verifyLeafCoverage(c.data,c.program+'modified','file:///wrong/program.mjs',spec));});
test('coverage refuses native lookup, unexercised memory launcher and duplicated function evidence',()=>{for(const mode of['native','memory','duplicate','range']){const c=coverage(),funcs=c.data.result[0].functions;if(mode==='native')funcs[1].ranges[0].count=1;else if(mode==='memory')funcs[2].ranges[0].count=0;else if(mode==='duplicate')funcs.push(funcs[0]);else funcs[0].ranges[0].endOffset--;assert.throws(()=>verifyLeafCoverage(c.data,c.program,'file:///owned/program.mjs',spec));}});
test('failure rows retain counters and original error text',()=>{const fault=spec.faults[0];for(const key of['counts','calls','error']){const r=report(fault);delete r.results[fault.expectedFailures[0].index][key];assert.throws(()=>verifyReport(r,spec,{fault}));}});
test('CLI and direct runner require fresh G-workspace evidence and contain inherited caches',async t=>{
 const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));t.after(remove);
 const fresh=path.join(root,'fresh'),outside='D:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 for(const args of [[],['--evidence-dir','relative'],['--evidence-dir',REPO],['--bad',fresh],['--evidence-dir',root]])assert.throws(()=>parseArgs(args));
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
 const env=resumeJobEnvironment(root,{Temp:'D:/temp',Node_V8_Coverage:'C:/coverage',Node_Compile_Cache:'D:/cache',Node_Path:'C:/modules',PSModuleAnalysisCachePath:'C:/ps-cache'});
 for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[key],root);
 assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');assert.equal(env.PSModuleAnalysisCachePath,path.join(root,'ps-module-analysis-cache'));
 assert(!Object.keys(env).some(key=>['NODE_OPTIONS','NODE_PATH','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'].includes(key.toUpperCase())));
});
