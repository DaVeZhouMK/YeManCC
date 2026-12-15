import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {faultSource,verifyOriginalReport,verifyBoundary,verifyAssertionFailure} from './contract.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8'));
const report=()=>({suite:spec.expectedReportSuite,passed:22,cases:[...spec.expectedCaseNames],hardwareOperations:0,liveSteamOperations:0});
function observation(){return {exitCode:0,denied:[],serversCreated:1,browserLaunched:1,browserClosed:1,pagesCreated:2,builds:[{observerPreservedProgramBytes:true}],processes:[{compiler:true},{browser:true}],port:12345,browserRequests:[{url:'http://127.0.0.1:12345/fixture.js',allowed:true}]};}
function trace(){return {serverClosed:1,pageErrors:[],snapshotErrors:[],served:[{finished:true}],snapshots:[0,1].map(page=>({page,calls:[{cmd:'sleepRecovery.autoGet',args:{}}],opened:[],sessionStorageKeys:['sleep-auto'],localStorageKeys:[]}))};}
test('complete unchanged original report is accepted',()=>assert.equal(verifyOriginalReport(report(),spec).checks,22));
test('missing, duplicated, reordered or falsely counted original cases are rejected',()=>{for(const alter of [r=>r.cases.pop(),r=>r.cases.reverse(),r=>r.cases[1]=r.cases[0],r=>r.passed=21]){const r=report();alter(r);assert.throws(()=>verifyOriginalReport(r,spec),/ORIGINAL_CASES_INCOMPLETE/);}});
test('hardware or Steam operations cannot be admitted as the memory UI case',()=>{for(const key of ['hardwareOperations','liveSteamOperations']){const r=report();r[key]=1;assert.throws(()=>verifyOriginalReport(r,spec),/ORIGINAL_SCOPE/);}});
test('actual source fault requires exactly one reviewed anchor',()=>{assert.equal(faultSource(spec.fault.before,spec.fault),spec.fault.after);assert.throws(()=>faultSource('',spec.fault),/FAULT_ANCHOR/);assert.throws(()=>faultSource(spec.fault.before+spec.fault.before,spec.fault),/FAULT_ANCHOR/);});
const positiveBoundary={expectedPages:2,childExitCode:0};
test('closed isolated browser and exact memory contract are accepted',()=>assert.equal(verifyBoundary(observation(),trace(),positiveBoundary).pageErrors,0));
test('external requests, missing closure and actual page errors reject false success',()=>{for(const alter of [o=>o.denied.push('network'),o=>o.browserClosed=0,o=>o.browserRequests[0].allowed=false,o=>o.browserRequests[0].url='http://localhost:12345/fixture.js']){const o=observation();alter(o);assert.throws(()=>verifyBoundary(o,trace(),positiveBoundary),/SLEEP_UI_(RUNTIME_BOUNDARY|BROWSER_ORIGIN)/);}for(const alter of [t=>t.serverClosed=0,t=>t.pageErrors.push('actual'),t=>t.snapshotErrors.push('missing'),t=>t.served[0].finished=false]){const t=trace();alter(t);assert.throws(()=>verifyBoundary(observation(),t,positiveBoundary),/SLEEP_UI_PAGE_OR_CLOSE_EVIDENCE/);}});
test('unexpected native action, malformed preference and unrelated storage reject',()=>{for(const alter of [t=>t.snapshots[0].calls.push({cmd:'sleepRecovery.repair',args:{}}),t=>t.snapshots[0].calls.push({cmd:'sleepRecovery.autoSet',args:{enabled:1}}),t=>t.snapshots[0].localStorageKeys.push('user'),t=>t.snapshots[0].opened.push('fake-path')]){const t=trace();alter(t);assert.throws(()=>verifyBoundary(observation(),t,positiveBoundary),/SLEEP_UI_(UNEXPECTED_NATIVE_ACTION|NATIVE_ARGUMENTS|NATIVE_MEMORY_SNAPSHOT)/);}});
test('current memory contract admits only the two reviewed readback shapes',()=>{
 const current={...positiveBoundary,memoryContract:spec.currentCandidate.memoryContract},t=trace(),calls=t.snapshots[0].calls;
 calls.push({cmd:'power.lifecycle',args:{}},{cmd:'steamGameLink.get'});
 assert.deepEqual(verifyBoundary(observation(),t,current).nativeCommands,['power.lifecycle','sleepRecovery.autoGet','steamGameLink.get']);
 assert.throws(()=>verifyBoundary(observation(),t,positiveBoundary),/SLEEP_UI_UNEXPECTED_NATIVE_ACTION/);
 assert.throws(()=>verifyBoundary(observation(),t,{...current,memoryContract:'unknown'}),/SLEEP_UI_UNKNOWN_MEMORY_CONTRACT/);
 for(const row of [{cmd:'power.lifecycle'},{cmd:'power.lifecycle',args:{generation:1}},{cmd:'steamGameLink.get',args:{}},{cmd:'sleepRecovery.repair',args:{}},{cmd:'steamGameLink.set',args:{}}]){
  calls.push(row);
  assert.throws(()=>verifyBoundary(observation(),t,current),/SLEEP_UI_(NATIVE_ARGUMENTS|UNEXPECTED_NATIVE_ACTION)/);
  calls.pop();
 }
});
test('observer exit must match the real child exit on both arms',()=>{
 for(const exitCode of [undefined,null,'0',1])assert.throws(()=>verifyBoundary({...observation(),exitCode},trace(),positiveBoundary),/SLEEP_UI_OBSERVED_EXIT_MISMATCH/);
 const faultTrace=trace();faultTrace.snapshots.pop();
 assert.equal(verifyBoundary({...observation(),exitCode:1,pagesCreated:1},faultTrace,{expectedPages:1,childExitCode:1}).pagesCreated,1);
 assert.throws(()=>verifyBoundary(observation(),trace(),{expectedPages:2}),/SLEEP_UI_OBSERVED_EXIT_MISMATCH/);
});
test('page snapshots must cover both actual page indexes even with repeats',()=>{
 for(const page of [0,2,-1,'1',undefined]){const t=trace();t.snapshots[1].page=page;assert.throws(()=>verifyBoundary(observation(),t,positiveBoundary),/SLEEP_UI_PAGE_SNAPSHOT_COVERAGE/);}
 const t=trace();t.snapshots.push(t.snapshots[0]);assert.equal(verifyBoundary(observation(),t,positiveBoundary).memorySnapshots,3);
});
test('compile failure, guard rejection and wrong assertion cannot count as behavioral detection',()=>{const row={exitCode:1,signal:null,error:null},frame='AssertionError [ERR_ASSERTION]: false == true\n    at file:///case/'+spec.original+':52:1';assert.equal(verifyAssertionFailure(row,frame,spec).line,52);for(const stderr of ['SyntaxError: compile failed','FAN_BROWSER_FORBIDDEN:process',frame.replace(':52:',':48:')])assert.throws(()=>verifyAssertionFailure(row,stderr,spec),/EXPECTED_ORIGINAL_ASSERTION/);assert.throws(()=>verifyAssertionFailure({...row,exitCode:null,error:'ETIMEDOUT'},frame,spec),/EXPECTED_ORIGINAL_ASSERTION/);});

test('selector maintenance is exactly reversible with all prior business lines retained',()=>{const prior=fs.readFileSync(new URL('./fixtures/prior-script.mjs.txt',import.meta.url),'utf8');let current=fs.readFileSync(new URL('../../../../'+spec.original,import.meta.url),'utf8');for(const change of [...spec.fixtureMaintenance.changes].reverse())current=current.replaceAll(change.after,change.before);assert.ok(current===prior,'Reversed selector script does not match the frozen prior script');assert.equal(spec.expectedCaseNames.length,22);});
test('historical reviewed script is reconstructible without storing another copy',()=>{
 const prior=fs.readFileSync(new URL('./fixtures/prior-script.mjs.txt',import.meta.url),'utf8'),sha=text=>createHash('sha256').update(text).digest('hex');
 assert.equal(sha(prior),spec.fixtureMaintenance.priorOriginalSha256);
 let reviewed=prior;
 for(const {before,after,count} of spec.fixtureMaintenance.changes){assert.equal(reviewed.split(before).length-1,count);reviewed=reviewed.replaceAll(before,after);}
 assert.equal(sha(reviewed),spec.fixtureMaintenance.currentOriginalSha256);
 assert.equal(sha(reviewed),spec.originalSha256);
 for(const {before,after,count} of [...spec.fixtureMaintenance.changes].reverse()){assert.equal(reviewed.split(after).length-1,count);reviewed=reviewed.replaceAll(after,before);}
 assert.equal(reviewed,prior);
});

import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';
import {allocateScratch,cleanupScratch} from '../fan-monitor-browser-consumer/scratch.mjs';
import {cleanupOwnedScratch} from './cleanup.mjs';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {parseArgs,runSleepUi,sleepUiJobEnvironment,finishSleepUiScratch,recordSleepUiFailure,sleepUiJobReceipt,writeSleepUiJobEvidence,writePortableSleepUiProfile,sleepUiFrozenSourcePaths} from './run.mjs';
import {MODULE,SHARED,moduleSources,getSleepRecoveryUiAdapters} from './adapter.mjs';
test('current candidate has separate ordered cases, exact fault frame and source pins',()=>{
 const candidate=spec.currentCandidate,root=new URL('../../../../',import.meta.url),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
 assert.equal(candidate.admission,'REVIEWED_SOURCE_ONLY');
 assert.equal(candidate.buildInputs.length,38);
 assert.equal(new Set(candidate.buildInputs).size,38);
 const sources=candidate.buildInputs.filter(file=>file!=='<stdin>'&&!file.startsWith('fixture:')&&!file.startsWith('node_modules/'));
 assert.deepEqual(Object.keys(candidate.sourceSha256),[...sources,candidate.original,'package.json','src/styles/tokens.css','tsconfig.json','tsconfig.node.json'].sort());
 const original=fs.readFileSync(new URL(candidate.original,root));
 assert.equal(candidate.originalSha256,candidate.sourceSha256[candidate.original]);
 assert.equal(sha(original),candidate.originalSha256);
 const readNames=[...original.toString().matchAll(/cases\.push\('([^'\r\n]+)'\)/g)].map(m=>m[1]);
 assert.deepEqual(readNames,candidate.expectedCaseNames);
 const current={...report(),passed:40,cases:readNames};
 assert.equal(verifyOriginalReport(current,candidate).checks,40);
 assert.throws(()=>verifyOriginalReport(current,spec),/ORIGINAL_CASES_INCOMPLETE/);
 assert.throws(()=>verifyOriginalReport(report(),candidate),/ORIGINAL_CASES_INCOMPLETE/);
 assert.throws(()=>verifyOriginalReport({...current,cases:[...readNames].reverse()},candidate),/ORIGINAL_CASES_INCOMPLETE/);
 const panel=fs.readFileSync(new URL(candidate.fault.path,root),'utf8');
 assert.notEqual(faultSource(panel,candidate.fault),panel);
 const row={exitCode:1,signal:null,error:null},frame='AssertionError [ERR_ASSERTION]: false == true\r\n    at file:///case/'+candidate.original+':79:265 {\r\n  code: \'ERR_ASSERTION\'\r\n}';
 assert.equal(verifyAssertionFailure(row,frame,candidate).line,79);
 for(const failure of [frame.replace(':265',':264'),frame.replace(':79:',':52:'),frame.replace('sleep_recovery_ui_browser_selftest.mjs:79:265','sleep_recovery_ui_browser_selftest.mjs:79:265/other.mjs:1:2')])assert.throws(()=>verifyAssertionFailure(row,failure,candidate),/EXPECTED_ORIGINAL_ASSERTION/);
 assert.throws(()=>verifyAssertionFailure(row,frame.replace('    at file:','    at other (file:///case/wrong.mjs:79:265)\r\n    at file:'),candidate),/EXPECTED_ORIGINAL_ASSERTION/);
});
test('current panel rejects a superseded same-scope read and the targeted guard is necessary',async()=>{
 const panel=fs.readFileSync(new URL('../../../../src/components/SleepRecoveryPanel.vue',import.meta.url),'utf8');
 function slice(start,end){
  assert.equal(panel.split(start).length,2);
  const first=panel.indexOf(start),last=panel.indexOf(end,first+start.length);
  assert(last>first);return panel.slice(first,last);
 }
 const read=slice('function statusIsFresh(', 'async function change(');
 const event=slice("  unsubscribe = on<AutomaticSleepRecoveryStatus>('sleep.recovery-auto'",'  stopPower = onSharedPowerLifecycle(');
 const before=/await getAutomaticSleepRecovery\(permit, owner\.controller\.signal\);(\r?\n\s*)if \(read !== owner \|\| currentScope\(\) !== scope\) return;/g;
 assert.equal([...read.matchAll(before)].length,1);
 const mutant=read.replace(before,'await getAutomaticSleepRecovery(permit, owner.controller.signal);$1if (currentScope() !== scope) return;');
 const simulate=async source=>{
  let resolveRead,signal,receive;
  const compile=new Function('getAutomaticSleepRecovery','on',stripTypeScriptTypes(`
   const active=true, saving={value:false}, enabled={value:true}, status={value:null}, error={value:''};
   const powerScope={value:'same-ready-scope'},currentScope=()=>powerScope.value;
   const getSharedPowerLifecycle=()=>({generation:1}),statusScopeKey=currentScope;
   const permit={wire:{powerScope:[1,1,1],powerPublicationRevision:1}};
   const captureSharedPowerPublicationPermit=()=>permit;
   let read, cancelConfirmation, statusReadPending, pendingSaveReadback, unsubscribe, lastStatusRevision=0;
   ${source}
   ${event}
   `)+'\nreturn {refresh,enabled,status};');
  const model=compile((permit,s)=>{assert.deepEqual(permit.wire,{powerScope:[1,1,1],powerPublicationRevision:1});signal=s;return new Promise(resolve=>{resolveRead=resolve;});},(event,handler)=>{assert.equal(event,'sleep.recovery-auto');receive=handler;});
  const pending=model.refresh();
  assert.equal(signal.aborted,false);
  receive({ok:true,enabled:false,phase:'off',generation:1});
  assert.equal(signal.aborted,true);assert.equal(model.enabled.value,false);
  // The old IPC completion can still arrive after local cancellation.
  resolveRead({ok:true,enabled:true,phase:'idle',generation:1});await pending;
  return {enabled:model.enabled.value,phase:model.status.value.phase};
 };
 assert.deepEqual(await simulate(read),{enabled:false,phase:'off'});
 assert.deepEqual(await simulate(mutant),{enabled:true,phase:'idle'});
});
function fixtureEvidence(t){
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');
 t.after(remove);
 return root;
}
test('adapter reports drift, missing sources and conflicting pins before execution',t=>{
 const repo=fixtureEvidence(t);
 for(const folder of [MODULE,SHARED])fs.mkdirSync(path.join(repo,folder),{recursive:true});
 const original='original.mjs',other='reviewed.ts',originalBytes='original',reviewedBytes='reviewed';
 const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
 const spec={original,originalSha256:sha(originalBytes),sources:[original,other]};
 const boundary={original:{path:original,sha256:spec.originalSha256},reviewedSources:[{path:other,sha256:sha(reviewedBytes)}]};
 const writeBoundary=()=>fs.writeFileSync(path.join(repo,MODULE,'boundary.json'),JSON.stringify(boundary));
 fs.writeFileSync(path.join(repo,MODULE,'spec.json'),JSON.stringify(spec));
 fs.writeFileSync(path.join(repo,SHARED,'toolchain-inputs.json'),JSON.stringify({files:[]}));writeBoundary();
 const reason=()=>getSleepRecoveryUiAdapters(repo)[0].blockedReason;
 assert.equal(reason(),'SLEEP_UI_REVIEWED_SOURCE_MISSING: '+original);
 fs.writeFileSync(path.join(repo,original),originalBytes);
 assert.equal(reason(),'SLEEP_UI_REVIEWED_SOURCE_MISSING: '+other);
 fs.writeFileSync(path.join(repo,other),reviewedBytes);assert.equal(reason(),undefined);
 fs.writeFileSync(path.join(repo,other),'changed');assert.equal(reason(),'SLEEP_UI_REVIEWED_SOURCE_CHANGED: '+other);
 fs.writeFileSync(path.join(repo,original),'changed');assert.equal(reason(),'SLEEP_UI_REVIEWED_SOURCE_CHANGED: '+original);
 boundary.original.sha256='0'.repeat(64);writeBoundary();assert.equal(reason(),'SLEEP_UI_ORIGINAL_PIN_CONFLICT');
});
test('workspace admission and unconfirmed Job cleanup fail closed',async t=>{
 const root=fixtureEvidence(t);
 assert(moduleSources().includes('tools/boot_modes_fixture/harness.mjs'));
 const fresh=path.join(root,'fresh'),outside='C:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runSleepUi(outside),/inside G:/);
 const link=path.join(root,'alias'),target=path.join(root,'target');fs.mkdirSync(target);fs.symlinkSync(target,link,'junction');
 const original=fs.lstatSync(link,{bigint:true});
 try{
  await assert.rejects(runSleepUi(path.join(link,'fresh')),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  const current=fs.lstatSync(link,{bigint:true});
  assert(current.isSymbolicLink()&&current.dev===original.dev&&current.ino===original.ino&&current.birthtimeNs===original.birthtimeNs);
  fs.unlinkSync(link);
 }
 const scratch=allocateScratch(root);
 try{
  const poison='C:/outside-fixture',env=sleepUiJobEnvironment(scratch.root,{tMp:poison,TEMP:poison,Node_Path:poison,node_compile_cache:poison,PSMODULEANALYSISCACHEPATH:poison});
  assert(!Object.values(env).includes(poison));assert.equal(env.TEMP,scratch.root);
  assert.equal(env.PSModuleAnalysisCachePath,path.join(scratch.root,'ps-module-analysis-cache'));
  const marker=path.join(scratch.root,'.ymcc-browser-owner.json');
  assert.deepEqual(await finishSleepUiScratch(scratch,root,{launchAttempted:true,jobReturned:false}),{cleaned:false,retainedForUnconfirmedJob:true,root:scratch.root});
  assert(fs.existsSync(marker));
  assert.equal((await finishSleepUiScratch(scratch,root,{launchAttempted:true,jobReturned:true})).cleaned,true);
 }finally{if(fs.existsSync(scratch.root))cleanupScratch(scratch,root);}
});
test('portable profile rejects relative and out-of-workspace roots without falling back',()=>{
 const repo=fileURLToPath(new URL('../../../../',import.meta.url));
 const historical=getSleepRecoveryUiAdapters(repo,{location:''})[0];
 assert.match(historical.blockedReason,/REVIEWED_SOURCE_CHANGED/);
 for(const [location,issue] of [['relative-tool-root',/PORTABLE_ABSOLUTE_ROOT/],['C:/unused-sleep-ui-tool-root',/inside G:/]]){
  const current=getSleepRecoveryUiAdapters(repo,{location})[0];
  assert.equal(current.id,historical.id);
  assert.match(current.blockedReason,issue);
 }
});
test('job evidence collisions preserve old bytes without changing the cleanup decision',async t=>{
 const root=fixtureEvidence(t),job={status:0,signal:null,stdout:'YMCC_SIM_OWNED_JOB childPid=123\n',stderr:''};
 const terminal={schemaVersion:1,status:'EXITED',exitCode:0,rootExitCode:0,childPid:123,jobAssigned:true,childExitedBeforeReturn:true,jobDisposed:true,zeroObservedBeforeDispose:true,activeProcessesFinal:0,cleanupError:null,deadlineExpired:false,terminationRequested:false};
 const failed={...job,status:2},failedTerminal={...terminal,exitCode:2,rootExitCode:2,status:'FAILED'};
 for(const [name,result,record,expected,success] of [
  ['confirmed',job,terminal,true,true],['failed',failed,failedTerminal,true,false],
  ['unconfirmed',job,null,false,false],['wrong-pid',job,{...terminal,childPid:124},false,false],
  ['nonzero-tree',failed,{...failedTerminal,activeProcessesFinal:1},false,false],
  ['interrupted',{...job,error:{code:'ETIMEDOUT'}},terminal,false,false],
  ['forced',job,{...terminal,terminationRequested:true},true,false],
 ]){
  const evidence=path.join(root,name);fs.mkdirSync(evidence);
  const log=path.join(evidence,'job.stdout.log'),old=Buffer.from('original log');fs.writeFileSync(log,old,{flag:'wx'});
  const scratch=allocateScratch(evidence);
  try{
   const {retired,completed,receipt}=sleepUiJobReceipt(result,'fixture-powershell',[],record);
   assert.equal(retired,expected);assert.equal(completed,success);
   let originalError;
   assert.throws(()=>writeSleepUiJobEvidence(evidence,result,receipt),error=>{originalError=error;return error.code==='EEXIST';});
   const cleanup=await finishSleepUiScratch(scratch,evidence,{launchAttempted:true,jobReturned:retired});
   assert.equal(cleanup.cleaned,expected);assert.equal(fs.existsSync(scratch.root),!expected);
   assert.deepEqual(fs.readFileSync(log),old);
   const failure=path.join(evidence,'failure.json');assert.equal(recordSleepUiFailure(evidence,originalError,cleanup),originalError);
   const before=fs.readFileSync(failure);assert.deepEqual(JSON.parse(before).scratchCleanup,cleanup);
   const later=Error('new failure');assert.equal(recordSleepUiFailure(evidence,later,cleanup),later);
   assert.equal(later.evidenceError?.code,'EEXIST');assert.deepEqual(fs.readFileSync(failure),before);
  }finally{if(fs.existsSync(scratch.root))cleanupScratch(scratch,evidence);}
 }
});
function stageObserver(root){
 const sleep=path.join(root,'sleep-recovery-ui-consumer'),shared=path.join(root,'fan-monitor-browser-consumer');
 fs.mkdirSync(sleep);fs.mkdirSync(shared);
 fs.copyFileSync(new URL('./observe.cjs',import.meta.url),path.join(sleep,'observe.cjs'));
 for(const leaf of ['observe.cjs','io.cjs'])fs.copyFileSync(new URL('../fan-monitor-browser-consumer/'+leaf,import.meta.url),path.join(shared,leaf));
 return path.join(sleep,'observe.cjs');
}
test('observer protects staged source inside writable scratch',t=>{
 const root=fixtureEvidence(t),observer=stageObserver(root),caseRoot=path.join(root,'case'),scratch=path.join(root,'scratch'),parent=path.join(scratch,'stage'),source=path.join(parent,'source'),config=path.join(root,'config.json'),toolFile=path.join(root,'tool.json'),driver=path.join(root,'driver.cjs');
 fs.mkdirSync(caseRoot);fs.mkdirSync(source,{recursive:true});fs.writeFileSync(path.join(source,'input.txt'),'frozen');fs.writeFileSync(toolFile,'{}');
 fs.writeFileSync(config,JSON.stringify({caseRoot,toolFile,readRoots:[root],snapshotRoot:root,scratchRoot:scratch,readOnlyRoots:[source]}));
 fs.writeFileSync(driver,`const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
 const [scratch,parent,source]=process.argv.slice(2),file=path.join(source,'input.txt');
 assert.equal(fs.readFileSync(file,'utf8'),'frozen');
 assert.throws(()=>fs.writeFileSync(file,'changed'),/FAN_BROWSER_FORBIDDEN/);
 assert.throws(()=>fs.renameSync(parent,path.join(scratch,'moved')),/FAN_BROWSER_FORBIDDEN/);
 fs.writeFileSync(path.join(scratch,'output.txt'),'allowed');`);
 const child=spawnSync(process.execPath,['--require',observer,driver,scratch,parent,source],{env:{...sleepUiJobEnvironment(root),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
 assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
 assert.equal(fs.readFileSync(path.join(source,'input.txt'),'utf8'),'frozen');
 assert.equal(fs.readFileSync(path.join(scratch,'output.txt'),'utf8'),'allowed');
 assert.equal(JSON.parse(fs.readFileSync(path.join(caseRoot,'boundary-observation.json'))).denied.length,2);
});
test('observer collisions preserve served bytes and the old trace without changing the response',t=>{
 const root=fixtureEvidence(t),observer=stageObserver(root);
 const mock=path.join(root,'mock.cjs'),driver=path.join(root,'driver.cjs'),toolFile=path.join(root,'tool.json');
 fs.writeFileSync(toolFile,'{}');
 fs.writeFileSync(mock,`const {EventEmitter}=require('node:events');require('node:http').createServer=listener=>Object.assign(new EventEmitter(),{listener});`);
 fs.writeFileSync(driver,`const {EventEmitter}=require('node:events');const {createServer}=require('node:http');
 const server=createServer((req,res)=>{res.write('first-');res.end('last');});
 const response=new EventEmitter(),chunks=[];response.write=chunk=>chunks.push(chunk);response.end=chunk=>{chunks.push(chunk);response.emit('finish');};
 server.listener({url:'/fixture.js'},response);server.emit('close');console.log(chunks.join(''));`);
 for(const collision of [null,'served-0.js','ui-observation.json']){
  const caseRoot=path.join(root,collision??'fresh');fs.mkdirSync(caseRoot);
  const config=path.join(caseRoot,'config.json'),prior=Buffer.from('original evidence');
  fs.writeFileSync(config,JSON.stringify({caseRoot,toolFile,readRoots:[root],snapshotRoot:root}));
  if(collision)fs.writeFileSync(path.join(caseRoot,collision),prior,{flag:'wx'});
  const child=spawnSync(process.execPath,['--require',mock,'--require',observer,driver],{env:{...sleepUiJobEnvironment(root),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
  assert.ifError(child.error);assert.equal(child.status,collision?2:0,child.stderr);assert.equal(child.stdout.trim(),'first-last');
  const boundary=JSON.parse(fs.readFileSync(path.join(caseRoot,'boundary-observation.json')));assert.equal(boundary.exitCode,child.status);
  if(collision){assert.match(child.stderr,/EEXIST/);assert(child.stderr.includes(collision));assert.deepEqual(fs.readFileSync(path.join(caseRoot,collision)),prior);}
  if(collision!=='served-0.js')assert.equal(fs.readFileSync(path.join(caseRoot,'served-0.js'),'utf8'),'first-last');
  if(collision!=='ui-observation.json'){
   const trace=JSON.parse(fs.readFileSync(path.join(caseRoot,'ui-observation.json')));
   assert.equal(trace.serverClosed,1);assert.equal(trace.served.length,collision?0:1);
   if(!collision){assert.equal(trace.served[0].finished,true);assert.equal(trace.served[0].sha256,createHash('sha256').update('first-last').digest('hex'));}
  }
 }
});
test('observer reuses compiled JS only after a same-run byte match',t=>{
 const root=fixtureEvidence(t),observer=stageObserver(root);
 const mock=path.join(root,'mock.cjs'),driver=path.join(root,'driver.cjs'),toolFile=path.join(root,'tool.json');
 fs.writeFileSync(toolFile,'{}');
 fs.writeFileSync(mock,`const {EventEmitter}=require('node:events'),m=require('node:module'),load=m._load;require('node:http').createServer=listener=>Object.assign(new EventEmitter(),{listener}); const esbuild={build:async o=>({outputFiles:[{contents:Buffer.from(!o.metafile&&process.argv[2]==='drift'?'drift':'compiled')}],metafile:{}})};m._load=function(name){return name==='esbuild'?esbuild:load.apply(this,arguments)};`);
 fs.writeFileSync(driver,`const assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
 (async()=>{const mode=process.argv[2];if(mode!=='preexisting')await require('esbuild').build({});
 const body=mode==='different'?'different':'compiled',server=require('node:http').createServer((req,res)=>res.end(body));
 const response=new EventEmitter();response.write=()=>{};response.end=chunk=>{assert.equal(chunk,body);response.emit('finish');};
 server.listener({url:'/fixture.js'},response);server.emit('close');})().catch(error=>{console.error(error.message);process.exitCode=1;});`);
 for(const [mode,reuse,expected] of [['match',true,'executed-program.js'],['match',false,'served-0.js'],['different',true,'served-0.js'],['preexisting',true,'served-0.js'],['drift',true,null]]){
  const caseRoot=path.join(root,mode+'-'+reuse);fs.mkdirSync(caseRoot);
  const config=path.join(caseRoot,'config.json'),program=path.join(caseRoot,'executed-program.js');
  fs.writeFileSync(config,JSON.stringify({caseRoot,toolFile,readRoots:[root],snapshotRoot:root,reuseCompiledBody:reuse}));
  if(mode==='preexisting')fs.writeFileSync(program,'compiled',{flag:'wx'});
  const child=spawnSync(process.execPath,['--require',mock,'--require',observer,driver,mode],{env:{...sleepUiJobEnvironment(root),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
  assert.ifError(child.error);assert.equal(child.status,expected?0:1,child.stderr);
  const trace=JSON.parse(fs.readFileSync(path.join(caseRoot,'ui-observation.json')));
  if(!expected){assert.match(child.stderr,/observer-program-bytes/);assert.equal(trace.served.length,0);assert(!fs.existsSync(program));continue;}
  assert.equal(trace.served.length,1);assert.equal(path.basename(trace.served[0].file),expected);assert.equal(trace.served[0].finished,true);
  const bytes=fs.readFileSync(trace.served[0].file);
  assert.equal(bytes.toString(),mode==='different'?'different':'compiled');
  assert.equal(trace.served[0].sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(fs.existsSync(path.join(caseRoot,'served-0.js')),expected==='served-0.js');
  if(mode!=='preexisting')assert.equal(fs.readFileSync(path.join(caseRoot,'unobserved-rebuild.js'),'utf8'),'compiled');
 }
});
test('observer bounds served evidence without truncating HTTP responses',t=>{
 const root=fixtureEvidence(t),observer=stageObserver(root);
 const mock=path.join(root,'mock.cjs'),driver=path.join(root,'driver.cjs'),toolFile=path.join(root,'tool.json');
 fs.writeFileSync(toolFile,'{}');
 fs.writeFileSync(mock,`const {EventEmitter}=require('node:events');require('node:http').createServer=listener=>Object.assign(new EventEmitter(),{listener});`);
 fs.writeFileSync(driver,`const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const {createServer}=require('node:http');
 const server=createServer((req,res)=>{res.write(req.body);res.end('z');});
 const send=body=>{const res=new EventEmitter();let total=0;res.write=chunk=>{total+=chunk.length;};res.end=chunk=>{total+=chunk.length;res.emit('finish');};server.listener({url:'/fixture.js',body},res);assert.equal(total,body.length+1);};
 if(process.argv[2]==='count'){for(let i=0;i<65;i++)send(i%2?'b':'a');}
 else if(process.argv[2]==='changed'){
  const {native,root}=require('./fan-monitor-browser-consumer/io.cjs'),file=require('node:path').join(root,'served-0.js');
  send('a');native.write(file,'bz');send('a');assert.equal(native.read(file,'utf8'),'bz');
 }else{send('a');send(Buffer.alloc(16*1024*1024-1));}
 server.emit('close');console.log('responses complete');`);
 for(const [mode,count,files,error] of [['count',64,2,/SLEEP_UI_SERVED_EVIDENCE_LIMIT/],['bytes',1,1,/SLEEP_UI_SERVED_EVIDENCE_LIMIT/],['changed',1,1,/SLEEP_UI_SERVED_BODY_CHANGED/]]){
  const caseRoot=path.join(root,mode);fs.mkdirSync(caseRoot);
  const config=path.join(caseRoot,'config.json');fs.writeFileSync(config,JSON.stringify({caseRoot,toolFile,readRoots:[root],snapshotRoot:root}));
  const child=spawnSync(process.execPath,['--require',mock,'--require',observer,driver,mode],{env:{...sleepUiJobEnvironment(root),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
  assert.ifError(child.error);assert.equal(child.status,2,child.stderr);assert.match(child.stderr,error);assert.equal(child.stdout.trim(),'responses complete');
  const trace=JSON.parse(fs.readFileSync(path.join(caseRoot,'ui-observation.json'),'utf8'));
  assert.equal(trace.served.length,count);assert(trace.served.every(row=>row.finished&&row.bytes===2));
  assert.equal(fs.readdirSync(caseRoot).filter(name=>name.startsWith('served-')).length,files);
  assert.equal(new Set(trace.served.map(row=>row.file)).size,files);
  for(const [index,row] of trace.served.entries()){
   const expected=index%2?'bz':'az';
   assert.equal(fs.readFileSync(row.file,'utf8'),mode==='changed'?'bz':expected);
   assert.equal(row.sha256,createHash('sha256').update(expected).digest('hex'));
  }
 }
});
test('original sleep UI screenshots and result reject same-name writes in owned scratch',t=>{
 const root=fixtureEvidence(t),scratch=path.join(root,'scratch'),out=path.join(scratch,'output');fs.mkdirSync(out,{recursive:true});
 const toolFile=path.join(root,'tool.json'),config=path.join(root,'config.json'),driver=path.join(root,'driver.mjs');
 fs.writeFileSync(toolFile,'{}');fs.writeFileSync(config,JSON.stringify({caseRoot:root,scratchRoot:scratch,toolFile,readRoots:[],snapshotRoot:root}));
 fs.writeFileSync(driver,`import assert from 'node:assert/strict';import fs from 'node:fs';import {writeFile} from 'node:fs/promises';import path from 'node:path';
 const out=${JSON.stringify(out)},bytes=Buffer.from([137,80,78,71]);
 for(const name of ['sleep-auto-switch-360.png','sleep-auto-switch-cropped.png']){
  const file=path.join(out,name);await writeFile(file,bytes);await assert.rejects(writeFile(file,'changed',{flag:'w'}),{code:'EEXIST'});assert.deepEqual(fs.readFileSync(file),bytes);
 }
 const result=path.join(out,'result.json');fs.writeFileSync(result,'{}');assert.throws(()=>fs.writeFileSync(result,'changed'),{code:'EEXIST'});assert.equal(fs.readFileSync(result,'utf8'),'{}');
 const temporary=path.join(out,'cache.bin');fs.writeFileSync(temporary,'first');await writeFile(temporary,'second');assert.equal(fs.readFileSync(temporary,'utf8'),'second');`);
 const child=spawnSync(process.execPath,['--require',stageObserver(root),driver],{env:{...sleepUiJobEnvironment(scratch),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
 assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
 const boundary=JSON.parse(fs.readFileSync(path.join(root,'boundary-observation.json')));assert.deepEqual(boundary.denied,[]);assert.deepEqual(boundary.processes,[]);
});
test('portable source snapshot keeps runtime inputs and does not copy provenance-only files',()=>{
 const sources=[...Object.keys(spec.currentCandidate.sourceSha256),...spec.sources.filter(file=>file.startsWith('tools/ymcc_sim/'))];
 const declared=[...moduleSources(),...sources,SHARED+'/fixture-contract.mjs'];
 const frozen=sleepUiFrozenSourcePaths({sources},declared,{portable:true});
 for(const file of [...sources.filter(file=>file!==SHARED+'/toolchain-inputs.json'),MODULE+'/worker.mjs',MODULE+'/worker.ps1',MODULE+'/contract.mjs',MODULE+'/observe.cjs','tools/boot_modes_fixture/harness.mjs'])assert(frozen.has(file),file);
 for(const file of [MODULE+'/fixtures/actual-page.png',MODULE+'/README.md',MODULE+'/contract.test.mjs',SHARED+'/toolchain-inputs.json']){
  assert(declared.includes(file));assert(!frozen.has(file),file);
 }
 assert.deepEqual(sleepUiFrozenSourcePaths({sources},declared),new Set(declared));
 assert.throws(()=>sleepUiFrozenSourcePaths({sources},declared.filter(file=>file!==MODULE+'/worker.mjs'),{portable:true}),/UNDECLARED_FROZEN_SOURCE: .*worker\.mjs/);
});
test('portable worker consumes one pinned tool manifest without rewriting it',t=>{
 const parent=fixtureEvidence(t),target=path.join(parent,'dependency');fs.mkdirSync(target);
 const worker=fileURLToPath(new URL('./worker.mjs',import.meta.url)),original='fixture.cjs',body='process.exitCode=7;';
 const digest=createHash('sha256').update(body).digest('hex'),spec={original,originalSha256:digest,sources:[original],sourceSha256:{[original]:digest}};
 const tool={esbuildPackageRoot:target,vuePackageRoot:target,runtimeReadRoots:[],nodeExecutable:process.execPath,bundledPackagesRoot:target,browserExecutable:process.execPath,esbuildExecutable:process.execPath,files:[{path:process.execPath,sha256:'0'.repeat(64)}]};
 for(const mode of ['exact','drift','missing-profile']){
  const root=path.join(parent,mode),toolPath=path.join(root,'active-toolchain.json'),profilePath=path.join(root,'active-profile.json');fs.mkdirSync(root);
  const pins=writePortableSleepUiProfile(root,spec,tool),toolBytes=fs.readFileSync(toolPath),profileBytes=fs.readFileSync(profilePath);
  assert.deepEqual(JSON.parse(profileBytes),{spec,toolchainSha256:pins[0].sha256});
  assert.deepEqual(JSON.parse(toolBytes),tool);
  assert.throws(()=>writePortableSleepUiProfile(root,spec,{files:[]}),{code:'EEXIST'});
  if(mode==='drift')fs.appendFileSync(toolPath,' ');
  if(mode==='missing-profile')fs.unlinkSync(profilePath);
  const expected=fs.readFileSync(toolPath);
  const scratch=allocateScratch(root);
  const source=path.join(scratch.root,'p','source-repo');
  try{
   const input=path.join(root,'input-sources');fs.mkdirSync(path.join(input,MODULE),{recursive:true});
   fs.writeFileSync(path.join(input,original),body);fs.writeFileSync(path.join(input,MODULE,'observe.cjs'),'');
   fs.writeFileSync(path.join(root,'scratch-allocation.json'),JSON.stringify(scratch));
   const child=spawnSync(process.execPath,[worker,root],{env:sleepUiJobEnvironment(scratch.root),encoding:'utf8',windowsHide:true,timeout:7000});
   assert.ifError(child.error);assert.equal(child.status,2,child.stderr);
   assert.deepEqual(fs.readFileSync(toolPath),expected);
   const ledger=path.join(root,'process-ledger.json');
   if(mode==='exact'){
    assert.match(child.stderr,/boundary-observation\.json/);
    const config=JSON.parse(fs.readFileSync(path.join(root,'positive-original','config.json')));
    assert.equal(config.toolFile,toolPath);assert.equal(config.reuseCompiledBody,true);assert.deepEqual(config.readOnlyRoots,[source]);
    const receipt=JSON.parse(fs.readFileSync(path.join(root,'positive-original','staged-source.json')));
    assert.equal(receipt.sourceRoot,source);assert.deepEqual(receipt.files,[{path:original,sha256:digest}]);
    assert(!fs.existsSync(path.join(root,'positive-original','source-repo')));
    for(const name of ['esbuild','vue'])assert(!fs.existsSync(path.join(source,'node_modules',name)));
    assert.equal(JSON.parse(fs.readFileSync(ledger))[0].exitCode,7);
   }else{
    assert.match(child.stderr,mode==='drift'?/ACTIVE_TOOLCHAIN_IDENTITY/:/ENOENT.*active-profile\.json/);
    assert(!fs.existsSync(ledger));assert(!fs.existsSync(source));
   }
  }finally{
   for(const name of ['esbuild','vue']){
    const link=path.join(source,'node_modules',name),entry=fs.lstatSync(link,{throwIfNoEntry:false});
    if(entry){assert(entry.isSymbolicLink());assert.equal(fs.realpathSync(link),target);fs.unlinkSync(link);}
   }
   if(fs.existsSync(scratch.root))cleanupScratch(scratch,root);
  }
 }
});
test('worker records the child exit once and preserves colliding ledger and failure receipts',t=>{
 const parent=fixtureEvidence(t),target=path.join(parent,'dependency');fs.mkdirSync(target);
 const original='fixture.cjs',body=`console.log(JSON.stringify(process.env));process.exitCode=7;\n`,originalSha256=createHash('sha256').update(body).digest('hex');
 for(const collision of [false,true]){
  const root=path.join(parent,collision?'collision':'fresh');fs.mkdirSync(root);
  const input=path.join(root,'input-sources'),ledger=path.join(root,'process-ledger.json'),failure=path.join(root,'worker-failure.json');
  for(const folder of [MODULE,SHARED])fs.mkdirSync(path.join(input,folder),{recursive:true});
  fs.writeFileSync(path.join(input,original),body);
  fs.writeFileSync(path.join(input,MODULE,'observe.cjs'),'');
  fs.writeFileSync(path.join(input,MODULE,'spec.json'),JSON.stringify({original,originalSha256,sources:[original]}));
  fs.writeFileSync(path.join(input,SHARED,'toolchain-inputs.json'),JSON.stringify({esbuildPackageRoot:target,vuePackageRoot:target,runtimeReadRoots:[],nodeExecutable:process.execPath,bundledPackagesRoot:target,browserExecutable:process.execPath,esbuildExecutable:process.execPath}));
  const prior=Buffer.from('original evidence\n');
  if(collision)for(const file of [ledger,failure])fs.writeFileSync(file,prior,{flag:'wx'});
  const scratch=allocateScratch(root);
  try{
   fs.writeFileSync(path.join(root,'scratch-allocation.json'),JSON.stringify(scratch));
   const poison='C:/unused-sleep-ui-cache',inherited=sleepUiJobEnvironment(scratch.root,{Path:process.env.Path??process.env.PATH,SystemRoot:process.env.SystemRoot,localappdata:poison,playwright_browsers_path:poison,playwright_skip_browser_gc:'0',esbuild_binary_path:poison});
   const child=spawnSync(process.execPath,[fileURLToPath(new URL('./worker.mjs',import.meta.url)),root],{env:inherited,encoding:'utf8',windowsHide:true,timeout:7000});
   assert.ifError(child.error);assert.equal(child.status,2,child.stderr);
   const lines=child.stderr.split(/\r?\n/);assert.match(lines[0],/ENOENT.*boundary-observation\.json/);
   const env=JSON.parse(fs.readFileSync(path.join(root,'positive-original','stdout.log'),'utf8')),owned=path.join(scratch.root,'p');
   assert(!Object.values(env).includes(poison));
   for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[key],path.join(owned,'t'));
   assert.equal(env.LOCALAPPDATA,path.join(owned,'local'));
   assert.equal(env.PLAYWRIGHT_BROWSERS_PATH,path.join(owned,'c'));assert.equal(env.PLAYWRIGHT_SKIP_BROWSER_GC,'1');
   assert.equal(env.ESBUILD_BINARY_PATH,process.execPath);assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');
   if(collision){
    assert(lines.some(line=>/^Worker process ledger not written:.*EEXIST/.test(line)));
    assert(lines.some(line=>/^Worker failure receipt not written:.*EEXIST/.test(line)));
    assert.deepEqual(fs.readFileSync(ledger),prior);assert.deepEqual(fs.readFileSync(failure),prior);
   }else{
    const rows=JSON.parse(fs.readFileSync(ledger,'utf8')),receipt=JSON.parse(fs.readFileSync(failure,'utf8'));
    assert.equal(rows.length,1);assert.equal(rows[0].exitCode,7);assert.equal(rows[0].label,'positive-original');assert.deepEqual(receipt.ledger,rows);
   }
  }finally{
   for(const name of ['esbuild','vue']){
    const link=path.join(root,'positive-original','source-repo','node_modules',name),entry=fs.lstatSync(link,{throwIfNoEntry:false});
    if(entry){assert(entry.isSymbolicLink());assert.equal(fs.realpathSync(link),target);fs.unlinkSync(link);}
   }
   cleanupScratch(scratch,root);
  }
 }
});
test('owned cleanup removes children before its authenticated marker',async t=>{const evidence=fixtureEvidence(t),record=allocateScratch(evidence);try{fs.mkdirSync(path.join(record.root,'p'));fs.writeFileSync(path.join(record.root,'p','owned.txt'),'owned');const result=await cleanupOwnedScratch(record,evidence);assert.equal(result.cleaned,true);assert.equal(result.markerPreservedUntilFinalCleanup,true);assert.deepEqual(result.childrenRemoved,['p']);assert.equal(fs.existsSync(record.root),false);}finally{if(fs.existsSync(record.root))cleanupScratch(record,evidence);}});
test('wrong evidence owner is rejected before touching scratch children',async t=>{const evidence=fixtureEvidence(t),record=allocateScratch(evidence);try{fs.writeFileSync(path.join(record.root,'sentinel'),'owned');await assert.rejects(cleanupOwnedScratch(record,evidence+'-other'),/SCRATCH_OWNERSHIP/);assert.equal(fs.readFileSync(path.join(record.root,'sentinel'),'utf8'),'owned');assert.equal(fs.existsSync(path.join(record.root,'.ymcc-browser-owner.json')),true);}finally{cleanupScratch(record,evidence);}});

test('busy child retries retain the authenticated marker until removal succeeds',async t=>{const evidence=fixtureEvidence(t),record=allocateScratch(evidence),child=path.join(record.root,'busy'),remove=fs.rmSync;let attempts=0;try{fs.mkdirSync(child);fs.writeFileSync(path.join(child,'owned'),'owned');fs.rmSync=function(target,...args){if(target===child&&attempts++<2){assert.equal(fs.existsSync(path.join(record.root,'.ymcc-browser-owner.json')),true);const error=new Error('controlled owned-file busy');error.code='EBUSY';throw error;}return remove.call(this,target,...args);};const result=await cleanupOwnedScratch(record,evidence);assert.equal(result.cleaned,true);assert.equal(result.retryErrors.length,2);assert.equal(result.markerPreservedUntilFinalCleanup,true);}finally{fs.rmSync=remove;if(fs.existsSync(record.root))cleanupScratch(record,evidence);}});
