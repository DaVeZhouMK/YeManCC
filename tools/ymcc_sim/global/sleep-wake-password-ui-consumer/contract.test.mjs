import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {verifyFixtureContract,verifyReport,verifyBoundary,faultSource,verifyAssertion} from './contract.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8')),contract=JSON.parse(fs.readFileSync(new URL('./fixture-contract.json',import.meta.url),'utf8')),original=fs.readFileSync(new URL('./fixtures/original-script.mjs.txt',import.meta.url),'utf8'),current=fs.readFileSync(new URL('./fixtures/current-design-v1.mjs.txt',import.meta.url),'utf8');
const report=()=>({suite:spec.currentDesign.suite,passed:14,cases:[...spec.currentDesign.expectedCaseNames],scope:spec.originalScope,pageErrors:[],screenshots:['C:/owned/sleep-wake-password-default.png']});
function boundary(){return {exitCode:0,denied:[],serversCreated:1,browserLaunched:1,browserClosed:1,pagesCreated:1,builds:[{observerPreservedProgramBytes:true}],processes:[{compiler:true},{browser:true}],port:1234,browserRequests:[{url:'http://127.0.0.1:1234/fixture.js',allowed:true}]};}
const call=()=>({method:'power.wakePassword.set',args:{enabled:true}});
function trace(){return {serverClosed:1,pageErrors:[],consoleMessages:[],snapshotErrors:[],served:[{finished:true}],snapshots:[3,5].map((count,index)=>({reason:index?'before-original-browser-close':'before-original-reload',preference:true,ac:1,dc:1,invokes:Array.from({length:count},call),guardWrites:index?[{}]:[],guardReads:3,localStorageKeys:[],sessionStorageKeys:['wake-password-preference'],switches:[{role:'switch',label:'唤醒需要密码'}]}))};}
test('current fixture is exactly reversible and original14 remain separately identified',()=>{const result=verifyFixtureContract(original,current,contract,spec);assert.equal(result.currentCases,14);assert.equal(result.historicalDesignCasesReplaced,1);assert.equal(result.functionalNamesPreserved,13);assert.equal(original.split('\n').length,current.split('\n').length);});
test('unlisted expectation edits and hiding historic design replacement are rejected',()=>{assert.throws(()=>verifyFixtureContract(original,current.replace("'错误 2'","'错误 3'"),contract,spec));const forged=structuredClone(contract);forged.mapping[1].status='FUNCTIONAL_EXPECTATIONS_PRESERVED';assert.throws(()=>verifyFixtureContract(original,current,forged,spec),/HISTORICAL_DESIGN_NOT_SEPARATE/);});
test('complete current-design report accepted but original suite cannot be relabeled as current',()=>{assert.equal(verifyReport(report(),spec).currentDesignChecks,14);const row=report();row.suite=spec.originalSuite;assert.throws(()=>verifyReport(row,spec),/CURRENT_REPORT_INCOMPLETE/);});
test('missing, reordered and duplicate functional cases fail',()=>{for(const alter of [row=>row.cases.pop(),row=>row.cases.reverse(),row=>row.cases[2]=row.cases[1],row=>row.passed=13]){const row=report();alter(row);assert.throws(()=>verifyReport(row,spec));}});
test('page errors and missing original screenshot evidence fail',()=>{for(const alter of [row=>row.pageErrors.push('actual error'),row=>row.screenshots=[],row=>row.screenshots[0]='C:/owned/other.png']){const row=report();alter(row);assert.throws(()=>verifyReport(row,spec));}});
test('exact memory action lifecycle and natural closure accepted',()=>{const result=verifyBoundary(boundary(),trace());assert.equal(result.nativeMemorySetCalls,8);assert.equal(result.actualNativeActions,0);});
test('external origin, native process mismatch or missing natural close rejects',()=>{for(const alter of [row=>row.browserRequests[0].allowed=false,row=>row.browserRequests[0].url='http://localhost:1234/',row=>row.browserClosed=0,row=>row.processes.push({browser:true}),row=>row.denied.push('unexpected')]){const row=boundary();alter(row);assert.throws(()=>verifyBoundary(row,trace()));}});
test('unexpected IPC, nonboolean preference, unrelated storage and duplicate calls reject',()=>{for(const alter of [row=>row.snapshots[0].invokes[0].method='power.wakePassword.get',row=>row.snapshots[0].invokes[0].args.enabled=1,row=>row.snapshots[0].localStorageKeys.push('installed-user'),row=>row.snapshots[1].invokes.push(call()),row=>row.consoleMessages.push({type:'error',text:'actual'})]){const row=trace();alter(row);assert.throws(()=>verifyBoundary(boundary(),row));}});
test('ACK fault requires exactly one actual consumer commit anchor',()=>{assert.equal(faultSource(spec.fault.before,spec.fault),spec.fault.after);assert.throws(()=>faultSource('',spec.fault));assert.throws(()=>faultSource(spec.fault.before+spec.fault.before,spec.fault));});
test('only effective original112 state assertion counts as fault detection',()=>{const row={exitCode:1,error:null,signal:null},stderr='AssertionError [ERR_ASSERTION]: false !== true\n    at file:///owned/'+spec.currentDesign.script+':112:3';assert.equal(verifyAssertion(row,stderr,spec).line,112);for(const text of ['SyntaxError compile failure','TimeoutError selector',stderr.replace(':112:',':94:')])assert.throws(()=>verifyAssertion(row,text,spec));assert.throws(()=>verifyAssertion({...row,error:'ETIMEDOUT'},stderr,spec));});

import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {allocateScratch,cleanupScratch} from '../fan-monitor-browser-consumer/scratch.mjs';
import {parseArgs,runWakeUi,wakeUiJobEnvironment,finishWakeUiScratch} from './run.mjs';
import {moduleSources} from './adapter.mjs';
const workspace='G:/YeManCC-Work/Testing/YMCC/Workspace';
test('workspace-only entry and owned cleanup preserve unconfirmed Job files',async t=>{
 const {root,remove}=createFixtureCaseScratch(workspace);t.after(remove);
 assert(moduleSources().includes('tools/boot_modes_fixture/harness.mjs'));
 const fresh=path.join(root,'fresh'),outside='C:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runWakeUi(outside),/inside G:/);
 const target=path.join(root,'target'),alias=path.join(root,'alias');fs.mkdirSync(target);fs.symlinkSync(target,alias,'junction');
 const identity=fs.lstatSync(alias,{bigint:true});
 try{
  await assert.rejects(runWakeUi(path.join(alias,'fresh')),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  const now=fs.lstatSync(alias,{bigint:true});
  assert(now.isSymbolicLink()&&now.dev===identity.dev&&now.ino===identity.ino&&now.birthtimeNs===identity.birthtimeNs);
  fs.unlinkSync(alias);
 }
 const scratch=allocateScratch(root);
 try{
  const poison='C:/unowned',env=wakeUiJobEnvironment(scratch.root,{tMp:poison,node_path:poison,node_compile_cache:poison,PSMODULEANALYSISCACHEPATH:poison});
  assert(!Object.values(env).includes(poison));assert.equal(env.TMP,scratch.root);
  assert.equal(env.PSModuleAnalysisCachePath,path.join(scratch.root,'ps-module-analysis-cache'));
  const retained=await finishWakeUiScratch(scratch,root,{launchAttempted:true,jobReturned:false});
  assert.equal(retained.retainedForUnconfirmedJob,true);assert(fs.existsSync(scratch.root));
  assert.equal((await finishWakeUiScratch(scratch,root,{launchAttempted:true,jobReturned:true})).cleaned,true);
 }finally{if(fs.existsSync(scratch.root))cleanupScratch(scratch,root);}
});
test('unchanged shared IO guard refuses root mkdir but permits diagnostic child',t=>{const {root:evidence,remove}=createFixtureCaseScratch(workspace);t.after(remove);const shared=fileURLToPath(new URL('../fan-monitor-browser-consumer/',import.meta.url));const config=path.join(evidence,'config.json');fs.writeFileSync(config,JSON.stringify({caseRoot:evidence,toolFile:path.join(shared,'toolchain-inputs.json'),readRoots:[],snapshotRoot:evidence}));const code="const fs=require('node:fs'),path=require('node:path');const root="+JSON.stringify(evidence)+";fs.promises.mkdir(root,{recursive:true}).then(()=>{throw Error('ROOT_SHOULD_REJECT')}).catch(async e=>{if(!e.message.startsWith('FAN_BROWSER_FORBIDDEN:'))throw e;await fs.promises.mkdir(path.join(root,'diagnostic'),{recursive:true});fs.writeFileSync(path.join(root,'diagnostic','owned.txt'),'owned');});";const child=spawnSync(process.execPath,['--require',path.join(shared,'io.cjs'),'-e',code],{env:{...wakeUiJobEnvironment(evidence),YMCC_FAN_BROWSER_BOUNDARY:config},windowsHide:true,encoding:'utf8',timeout:10000});assert.equal(child.status,0,child.stderr);const observed=JSON.parse(fs.readFileSync(path.join(evidence,'boundary-observation.json'),'utf8'));assert.equal(observed.denied.length,1);assert(observed.denied[0].startsWith('fsp.mkdir@'));assert.equal(fs.readFileSync(path.join(evidence,'diagnostic','owned.txt'),'utf8'),'owned');assert.equal(observed.browserLaunched,0);assert.equal(observed.serversCreated,0);});
