import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {spawnSync} from 'node:child_process';
import {allocateScratch,verifyScratch,scratchFor,cleanupScratch} from './scratch.mjs';import {parseArgs,verifyWorker,runFanBrowser,fanBrowserJobEnvironment} from './run.mjs';import {getFanMonitorBrowserAdapters,CASE_ID,REPO} from './adapter.mjs';import {buildVersionedBrowserFixture} from './fixture-contract.mjs';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {collectFanBrowserArtifacts,recordFanBrowserFailure,finishFanBrowserScratch} from './run.mjs';
import {browserJobReceipt} from './fixture-contract.mjs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8')),tool=JSON.parse(fs.readFileSync(new URL('./toolchain-inputs.json',import.meta.url),'utf8'));
const raw=()=>({passed:true,status:'PASS',original:{status:'INCOMPATIBLE_SYNTHETIC_FPS_FIXTURE',line:18},originalAssertionsRecoverable:true,positive:{checks:41,naturalOriginalEndpoint:true,caseNames:[...spec.expectedCaseNames]},negative:{line:15,expectedCase:spec.fault.expectedCase},nativeBusinessReexecuted:false,physicalAcceptance:false,productChanges:0});
const readUpstream=()=>JSON.parse(fs.readFileSync(new URL('./upstream-current.json',import.meta.url),'utf8'));
function mockOriginal(t,respond){const upstream=readUpstream(),readFile=fs.readFileSync;t.mock.method(fs,'readFileSync',(file,...args)=>file===upstream.originalGlobalResult?respond():readFile(file,...args));return upstream;}
test('descriptor binds exact upstream source/artifact identities and actual renderer sources',t=>{
 const candidate='fixture-candidate.dll';
 mockOriginal(t,()=>JSON.stringify({results:[{id:'sensor.passive-fan-monitor-consumer',sourceInputs:[{path:'native/main.cpp'}],candidateArtifacts:[{path:candidate}]}]}));
 const [a]=getFanMonitorBrowserAdapters();assert.equal(a.id,CASE_ID);assert.equal(a.blockedReason,undefined);assert(a.evidenceInputs.includes('src/components/MonitorHudTemplate.vue'));assert(a.evidenceInputs.includes('src/bridge/monitorHudRenderer.ts'));assert(a.evidenceInputs.includes('native/main.cpp'),'upstream main provenance remains current');assert(a.artifactInputs.length<=640);assert(a.artifactInputs.includes(candidate));assert(a.artifactInputs.some(file=>file.endsWith('NATIVE-FAN-PAYLOADS.json')));assert.deepEqual(a.resultFiles,['fan-browser/result.json']);
});
test('artifact snapshot validates the exact tool bytes without a duplicate initial read',t=>{
 const file=path.join(REPO,'synthetic-tool-pin.bin'),bytes=Buffer.from('tool bytes'),sha256=createHash('sha256').update(bytes).digest('hex');
 const read=fs.readFileSync;
 let reads=0;
 t.mock.method(fs,'readFileSync',(actual,...args)=>{if(actual!==file)return read(actual,...args);reads++;return bytes;});
 assert.deepEqual(collectFanBrowserArtifacts([file],[{path:file,sha256}]),[{path:file,sha256}]);
 assert.equal(reads,1);
 assert.throws(()=>collectFanBrowserArtifacts([file],[{path:file,sha256:'0'.repeat(64)}]),/FAN_BROWSER_TOOLCHAIN_IDENTITY/);
 assert.throws(()=>collectFanBrowserArtifacts([],[{path:file,sha256}]),/FAN_BROWSER_TOOLCHAIN_IDENTITY/);
 assert.equal(reads,2);
});
test('descriptor blocks only a missing original and preserves the upstream paths',t=>{
 const missing=Object.assign(new Error('missing original'),{code:'ENOENT'});
 const upstream=mockOriginal(t,()=>{throw missing;});
 const [a]=getFanMonitorBrowserAdapters();assert.equal(a.id,CASE_ID);assert.equal(a.blockedReason,'FAN_BROWSER_UPSTREAM_ORIGINAL_MISSING');
 for(const file of [upstream.originalGlobalResult,upstream.payload,upstream.sourceReceipt])assert(a.artifactInputs.includes(file));
});
test('descriptor still rejects malformed, unrelated, or unreadable originals',t=>{
 let respond=()=>'{';mockOriginal(t,()=>respond());
 assert.throws(()=>getFanMonitorBrowserAdapters(),SyntaxError);
 respond=()=>JSON.stringify({results:[]});assert.throws(()=>getFanMonitorBrowserAdapters(),/FAN_BROWSER_UPSTREAM_DESCRIPTOR_MISSING/);
 const denied=Object.assign(new Error('unreadable original'),{code:'EACCES'});respond=()=>{throw denied;};assert.throws(()=>getFanMonitorBrowserAdapters(),error=>error===denied);
});
test('all41 exact original case names and natural endpoint are mandatory',()=>{assert.deepEqual(verifyWorker(raw(),spec),{versionedRendererChecks:41,originalAssertCallSites:14});for(const change of ['count','case','endpoint']){const r=raw();if(change==='count')r.positive.checks--;else if(change==='case')r.positive.caseNames.pop();else r.positive.naturalOriginalEndpoint=false;assert.throws(()=>verifyWorker(r,spec),/V2_INCOMPLETE/);}});
test('original FPS failure stays separate and cannot be relabelled a complete original pass',()=>{for(const change of ['status','line','recoverable']){const r=raw();if(change==='status')r.original.status='PASS';else if(change==='line')r.original.line=17;else r.originalAssertionsRecoverable=false;assert.throws(()=>verifyWorker(r,spec),/ORIGINAL_COMPATIBILITY/);}});
test('wrong renderer fault, duplicate native execution and physical/product upgrades remain rejected',()=>{for(const change of ['fault','line','native','physical','product']){const r=raw();if(change==='fault')r.negative.expectedCase='wrong';else if(change==='line')r.negative.line=14;else if(change==='native')r.nativeBusinessReexecuted=true;else if(change==='physical')r.physicalAcceptance=true;else r.productChanges=1;assert.throws(()=>verifyWorker(r,spec),/FAULT_OR_SCOPE/);}});
test('versioned fixture adds only two producer-proof changes and retains all original assertions',()=>{const original=fs.readFileSync(path.join(REPO,spec.original),'utf8'),adapted=buildVersionedBrowserFixture(original);assert.equal(adapted.changes.length,2);let restored=adapted.source;for(const row of [...adapted.changes].reverse())restored=restored.replace(row.after,row.before);assert.equal(restored,original);assert.equal(adapted.originalAssertionsChanged,false);});
test('filesystem, descriptor, process and network boundaries actually reject escaped operations',t=>{const {root:base,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace'),root=path.join(base,'case'),outside=path.join(base,'outside');fs.mkdirSync(root);fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'marker.txt'),'outside control');fs.copyFileSync(new URL('./io.cjs',import.meta.url),path.join(root,'io.cjs'));const escape=path.join(root,'escape');fs.symlinkSync(outside,escape,'junction');const identity=fs.lstatSync(escape,{bigint:true});t.diagnostic('Owned boundary evidence location: '+base);
 const config=path.join(root,'config.json');fs.writeFileSync(config,JSON.stringify({caseRoot:root,toolFile:path.join(root,'tool.json'),readRoots:[],snapshotRoot:root}));fs.writeFileSync(path.join(root,'tool.json'),JSON.stringify(tool));
 const code=`const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),http=require('node:http');const root=${JSON.stringify(root)},outside=${JSON.stringify(outside)};const checks=[];function refused(name,fn){assert.throws(fn,/FAN_BROWSER_FORBIDDEN/);checks.push(name);}fs.writeFileSync(path.join(root,'good.txt'),'inside');assert.equal(fs.readFileSync(path.join(root,'good.txt'),'utf8'),'inside');refused('outside-read',()=>fs.readFileSync(path.join(outside,'marker.txt')));refused('outside-write',()=>fs.writeFileSync(path.join(outside,'marker.txt'),'bad'));refused('reparse-read',()=>fs.readFileSync(path.join(root,'escape/marker.txt')));refused('root-delete',()=>fs.rmSync(root,{recursive:true,force:true}));refused('new-link',()=>fs.symlinkSync(outside,path.join(root,'new-link')));const fd=fs.openSync(path.join(root,'fd.txt'),'w');fs.writeFileSync(fd,'fd');fs.closeSync(fd);refused('retired-fd',()=>fs.readFileSync(fd));refused('process',()=>cp.spawn(process.execPath,['--version']));refused('http-client',()=>http.get('http://127.0.0.1:1/'));refused('foreign-listen',()=>http.createServer().listen(0,'0.0.0.0'));refused('worker',()=>new(require('node:worker_threads').Worker)(''));refused('native-addon',()=>process.dlopen({},'x.node'));console.log(JSON.stringify({passed:true,checks}));`;
 const file=path.join(root,'checks.cjs');fs.writeFileSync(file,code);const child=spawnSync(process.execPath,['--require',path.join(root,'io.cjs'),file],{env:{...fanBrowserJobEnvironment(base),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});assert.equal(child.status,0,child.stderr);const observed=JSON.parse(fs.readFileSync(path.join(root,'boundary-observation.json'),'utf8'));assert.equal(observed.denied.length,11);assert.equal(observed.processes.length,0);assert.equal(fs.readFileSync(path.join(outside,'marker.txt'),'utf8'),'outside control');assert.equal(fs.existsSync(path.join(root,'new-link')),false);assert.equal(fs.existsSync(root),true);const current=fs.lstatSync(escape,{bigint:true});assert(current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino&&current.birthtimeNs===identity.birthtimeNs);fs.unlinkSync(escape);remove();});
test('original browser evidence writes preserve HTML, screenshot and result on collisions',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const hook=path.join(root,'io.cjs'),toolFile=path.join(root,'tool.json'),config=path.join(root,'config.json'),driver=path.join(root,'driver.mjs');
 fs.copyFileSync(new URL('./io.cjs',import.meta.url),hook);fs.writeFileSync(toolFile,'{}');
 fs.writeFileSync(config,JSON.stringify({caseRoot:root,toolFile,readRoots:[],snapshotRoot:root}));
 fs.writeFileSync(driver,`import assert from 'node:assert/strict';import * as fs from 'node:fs';import {writeFile} from 'node:fs/promises';import path from 'node:path';
 const dir=path.join(${JSON.stringify(root)},'private-output','fan-browser');fs.mkdirSync(dir,{recursive:true});
 const html=path.join(dir,'index.html'),png=path.join(dir,'fan-85.png'),report=path.join(dir,'RESULT.json'),other=path.join(dir,'transient.txt');
 const writeReport=bytes=>new Promise((resolve,reject)=>fs.writeFile(report,bytes,error=>error?reject(error):resolve()));
 const bytes=Buffer.from([0,137,255]);fs.writeFileSync(html,'original');await writeFile(png,bytes);await writeReport('{}');
 assert.throws(()=>fs.writeFileSync(html,'replacement','utf8'),{code:'EEXIST'});
 await assert.rejects(writeFile(png,'replacement',{flag:'w'}),{code:'EEXIST'});
 await assert.rejects(writeReport('replacement'),{code:'EEXIST'});
 assert.equal(fs.readFileSync(html,'utf8'),'original');assert.deepEqual(fs.readFileSync(png),bytes);assert.equal(fs.readFileSync(report,'utf8'),'{}');
 fs.writeFileSync(other,'first');await writeFile(other,'second');assert.equal(fs.readFileSync(other,'utf8'),'second');`);
 const child=spawnSync(process.execPath,['--require',hook,driver],{env:{...fanBrowserJobEnvironment(root),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
 assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
 const observation=JSON.parse(fs.readFileSync(path.join(root,'boundary-observation.json'),'utf8'));
 assert.deepEqual(observation.denied,[]);assert.deepEqual(observation.processes,[]);assert.equal(observation.browserLaunched,0);
});
test('observer output collisions preserve each original artifact and reject the run',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 for(const leaf of ['io.cjs','observe.cjs'])fs.copyFileSync(new URL('./'+leaf,import.meta.url),path.join(root,leaf));
 const toolFile=path.join(root,'tool.json'),driver=path.join(root,'driver.cjs'),mock=path.join(root,'node_modules','esbuild');
 fs.mkdirSync(mock,{recursive:true});
 fs.writeFileSync(toolFile,'{}');
 fs.writeFileSync(path.join(mock,'index.js'),`exports.build=async ({metafile})=>({outputFiles:[{contents:Buffer.from('fixture program')}],metafile:metafile?{inputs:{},outputs:{}}:undefined});`);
 fs.writeFileSync(driver,`require('esbuild').build({}).catch(error=>{console.error(error.message);process.exitCode=1;});`);
 const original=Buffer.from('previous evidence\n'),outputs=['executed-program.js','unobserved-rebuild.js','build.json','boundary-observation.json'];
 for(const collision of [null,...outputs]){
  const caseRoot=path.join(root,collision??'fresh');fs.mkdirSync(caseRoot);
  const config=path.join(caseRoot,'config.json');fs.writeFileSync(config,JSON.stringify({caseRoot,toolFile,readRoots:[root],snapshotRoot:root}));
  if(collision)fs.writeFileSync(path.join(caseRoot,collision),original,{flag:'wx'});
  const child=spawnSync(process.execPath,['--require',path.join(root,'observe.cjs'),driver],{env:{...fanBrowserJobEnvironment(root),YMCC_FAN_BROWSER_BOUNDARY:config},encoding:'utf8',windowsHide:true,timeout:5000});
  assert.ifError(child.error);
  if(collision){
   assert.equal(child.status,collision==='boundary-observation.json'?2:1,child.stderr);
   assert.match(child.stderr,/EEXIST/);assert(child.stderr.includes(collision));
   assert.deepEqual(fs.readFileSync(path.join(caseRoot,collision)),original);
  }else{
   assert.equal(child.status,0,child.stderr);
   for(const leaf of outputs.slice(0,2))assert.equal(fs.readFileSync(path.join(caseRoot,leaf),'utf8'),'fixture program');
   const boundary=JSON.parse(fs.readFileSync(path.join(caseRoot,'boundary-observation.json'),'utf8'));
   assert.equal(boundary.builds.length,1);assert.deepEqual(boundary.processes,[]);assert.equal(boundary.browserLaunched,0);
  }
 }
});
test('fan scratch is reclaimed after failed worker retirement but not without the Job proof',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const job={status:7,signal:null,stdout:'YMCC_SIM_OWNED_JOB childPid=123\r\n'};
 const terminal={schemaVersion:1,status:'FAILED',exitCode:7,rootExitCode:7,childPid:123,jobAssigned:true,childExitedBeforeReturn:true,jobDisposed:true,zeroObservedBeforeDispose:true,activeProcessesFinal:0,cleanupError:null,deadlineExpired:false,terminationRequested:false};
 const scratch=allocateScratch(root);
 try{
  const unconfirmed=browserJobReceipt(job,'fixture-powershell',[],{...terminal,zeroObservedBeforeDispose:false});
  assert.equal(unconfirmed.retired,false);
  assert.equal(finishFanBrowserScratch(scratch,root,{jobLaunched:true,jobReturned:unconfirmed.retired}).retainedForUnconfirmedJob,true);
  assert.equal(verifyScratch(scratch,root),scratch.root);
  const confirmed=browserJobReceipt(job,'fixture-powershell',[],terminal);
  assert.equal(confirmed.retired,true);assert.equal(confirmed.completed,false);
  assert.equal(finishFanBrowserScratch(scratch,root,{jobLaunched:true,jobReturned:confirmed.retired}).cleaned,true);
 }finally{if(fs.existsSync(scratch.root))cleanupScratch(scratch,root);}
});
test('failure receipt is created once and a collision preserves the original error and bytes',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const file=path.join(root,'failure.json'),first=Error('first failure'),scratchCleanup={cleaned:true};
 assert.equal(recordFanBrowserFailure(root,first,scratchCleanup),first);
 assert.equal(first.evidenceError,undefined);
 const original=fs.readFileSync(file);
 assert.deepEqual(JSON.parse(original),{status:'FAIL',message:first.message,originalFailuresPreserved:true,scratchCleanup});
 const next=Error('new failure');
 assert.equal(recordFanBrowserFailure(root,next,null),next);
 assert.equal(next.evidenceError?.code,'EEXIST');
 assert.deepEqual(fs.readFileSync(file),original);
});
test('worker receipt collisions leave prior evidence intact and fail before launching a browser',t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const input=path.join(root,'input-sources'),fixture=path.relative(REPO,fileURLToPath(new URL('.',import.meta.url)));
 for(const relative of [path.join(fixture,'spec.json'),path.join(fixture,'toolchain-inputs.json'),spec.original]){
  const to=path.join(input,relative);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(REPO,relative),to);
 }
 const contract=path.join(root,'versioned-fixture-contract.json'),failure=path.join(root,'worker-failure.json'),original=Buffer.from('{"previous":true}\n');
 fs.writeFileSync(contract,original,{flag:'wx'});
 const run=()=>spawnSync(process.execPath,[fileURLToPath(new URL('./worker.mjs',import.meta.url)),root],{env:fanBrowserJobEnvironment(root),encoding:'utf8',windowsHide:true,timeout:5000});
 const first=run();assert.ifError(first.error);assert.equal(first.status,2,first.stderr);assert.match(first.stderr,/EEXIST.*versioned-fixture-contract\.json/);
 const priorFailure=fs.readFileSync(failure),receipt=JSON.parse(priorFailure);
 assert.equal(receipt.status,'FAIL');assert.match(receipt.message,/EEXIST.*versioned-fixture-contract\.json/);assert.deepEqual(receipt.ledger,[]);
 const second=run();assert.ifError(second.error);assert.equal(second.status,2,second.stderr);
 const lines=second.stderr.split(/\r?\n/);
 assert.match(lines[0],/EEXIST.*versioned-fixture-contract\.json/);
 assert(lines.some(line=>/^Worker failure receipt not written:.*EEXIST.*worker-failure\.json/.test(line)));
 assert.deepEqual(fs.readFileSync(contract),original);assert.deepEqual(fs.readFileSync(failure),priorFailure);
 assert.deepEqual(fs.readdirSync(root).sort(),['input-sources','versioned-fixture-contract.json','worker-failure.json']);
});
test('CLI and direct browser runner reject out-of-workspace and redirected evidence',async t=>{
 const {root,remove}=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');t.after(remove);
 const fresh=path.join(root,'fresh'),outside='C:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 for(const args of [[],['--wrong',fresh],['--evidence-dir','relative'],['--evidence-dir',REPO],['--evidence-dir',root],['--evidence-dir',fresh,'extra']])assert.throws(()=>parseArgs(args));
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runFanBrowser(outside),/inside G:/);
 const cli=spawnSync(process.execPath,[fileURLToPath(new URL('./run.mjs',import.meta.url)),'--evidence-dir',outside],{env:fanBrowserJobEnvironment(root),encoding:'utf8',windowsHide:true,timeout:5000});
 assert.ifError(cli.error);assert.equal(cli.status,2);assert.match(cli.stderr,/inside G:/);
 const link=path.join(root,'alias'),target=path.join(root,'target');fs.mkdirSync(target);fs.symlinkSync(target,link,'junction');
 const identity=fs.lstatSync(link,{bigint:true});
 try{
  const redirected=path.join(link,'fresh');
  assert.throws(()=>parseArgs(['--evidence-dir',redirected]),/ordinary directories/);
  await assert.rejects(runFanBrowser(redirected),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  const now=fs.lstatSync(link,{bigint:true});
  assert(now.isSymbolicLink()&&now.dev===identity.dev&&now.ino===identity.ino&&now.birthtimeNs===identity.birthtimeNs);
  fs.unlinkSync(link);
 }
 const record=allocateScratch(root);
 try{
  const poison='C:/outside-fixture',env=fanBrowserJobEnvironment(record.root,{Temp:poison,tMP:poison,node_compile_cache:poison,Node_Path:poison,PSMODULEANALYSISCACHEPATH:poison});
  assert(!Object.values(env).includes(poison));
  for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[key],record.root);
  assert.equal(env.PSModuleAnalysisCachePath,path.join(record.root,'ps-module-analysis-cache'));
  assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');
 }finally{cleanupScratch(record,root);}
});
test('owned short scratch stays independent of deep evidence paths and verifies ownership before cleanup',t=>{t.mock.method(os,'tmpdir',()=> 'C:/never-use-browser-temp');const evidence=path.join('G:/YeManCC-Work/Testing/YMCC/Workspace','deep-browser-evidence',...Array.from({length:9},(_,i)=>'case-'+i+'-abcdefghijklmno'));assert(evidence.length>240);const record=allocateScratch(evidence),scratch=scratchFor(record,evidence,'positive-v2');assert.equal(path.dirname(record.root),path.resolve('G:/YeManCC-Work/Temp'));assert(record.root.length<160);assert.throws(()=>verifyScratch({...record,tempBase:os.tmpdir()},evidence),/SCRATCH_OWNERSHIP/);assert.equal(path.dirname(scratch),record.root);assert.throws(()=>verifyScratch({...record,evidenceRoot:evidence+'-other'},evidence),/SCRATCH_OWNERSHIP/);assert.throws(()=>verifyScratch({...record,ownershipKey:'0'.repeat(64)},evidence),/SCRATCH_OWNERSHIP/);assert.throws(()=>verifyScratch({...record,root:record.tempBase},evidence),/SCRATCH_OWNERSHIP/);assert.throws(()=>scratchFor(record,evidence,'../foreign'),/SCRATCH_CASE/);fs.writeFileSync(path.join(scratch,'owned.txt'),'private');const result=cleanupScratch(record,evidence);assert.equal(result.verifiedBeforeRemoval,true);assert.equal(result.cleaned,true);assert.equal(fs.existsSync(record.root),false);});
test('scratch allocation reclaims its partial marker and preserves the write error',t=>{
 const evidence='G:/YeManCC-Work/Testing/YMCC/Workspace/browser-partial-marker-control';
 const make=fs.mkdtempSync,write=fs.writeFileSync;
 const writeError=Object.assign(Error('injected partial marker write'),{code:'ENOSPC'});
 let allocated;
 t.mock.method(fs,'mkdtempSync',(...args)=>allocated=make(...args));
 t.mock.method(fs,'writeFileSync',(fd,...args)=>{
  if(typeof fd!=='number')return write(fd,...args);
  write(fd,'partial marker');throw writeError;
 });
 assert.throws(()=>allocateScratch(evidence),error=>error===writeError);
 assert(allocated);
 assert.equal(fs.existsSync(allocated),false);
});
test('scratch cleanup retains verifiable ownership after child or final directory removal fails',t=>{
 const evidence=path.join(os.tmpdir(),'owned-browser-cleanup-retry'),rm=fs.rmSync,rmdir=fs.rmdirSync;
 let blockedPath;
 const busy=Object.assign(Error('injected busy scratch path'),{code:'EBUSY'});
 t.mock.method(fs,'rmSync',(target,...args)=>{if(target===blockedPath)throw busy;return rm(target,...args);});
 t.mock.method(fs,'rmdirSync',(target,...args)=>{if(target===blockedPath)throw busy;return rmdir(target,...args);});
 for(const stage of ['child','root']){
  const record=allocateScratch(evidence),child=path.join(record.root,'private.txt'),marker=path.join(record.root,'.ymcc-browser-owner.json');
  try{
   fs.writeFileSync(child,'private');const original=fs.readFileSync(marker);
   blockedPath=stage==='child'?child:record.root;
   assert.throws(()=>cleanupScratch(record,evidence),error=>error===busy);
   assert.equal(verifyScratch(record,evidence),record.root);
   assert.deepEqual(fs.readFileSync(marker),original);
   assert.equal(fs.existsSync(child),stage==='child');
  }finally{blockedPath=undefined;if(fs.existsSync(record.root))cleanupScratch(record,evidence);}
  assert.equal(fs.existsSync(record.root),false);
 }
});
test('scratch marker tampering and borrowed nonce reject before any cleanup',()=>{const evidence=path.join(os.tmpdir(),'owned-browser-marker-case'),record=allocateScratch(evidence),marker=path.join(record.root,'.ymcc-browser-owner.json'),original=fs.readFileSync(marker);try{fs.writeFileSync(marker,JSON.stringify({schemaVersion:1,nonce:'0'.repeat(32),root:record.root,evidenceRoot:evidence}));assert.throws(()=>verifyScratch(record,evidence),/SCRATCH_MARKER/);assert.equal(fs.existsSync(record.root),true);}finally{fs.writeFileSync(marker,original);}assert.throws(()=>verifyScratch({...record,nonce:'f'.repeat(32)},evidence),/SCRATCH_OWNERSHIP/);assert.equal(cleanupScratch(record,evidence).cleaned,true);});
test('a reparse substitute for the allocated root is rejected without following or deleting its target',()=>{const evidence=path.join(os.tmpdir(),'owned-browser-reparse-case'),target=allocateScratch(evidence),borrowed=allocateScratch(evidence);cleanupScratch(borrowed,evidence);fs.symlinkSync(target.root,borrowed.root,'junction');assert.throws(()=>verifyScratch(borrowed,evidence),/SCRATCH_OWNERSHIP/);assert.equal(fs.existsSync(path.join(target.root,'.ymcc-browser-owner.json')),true);fs.unlinkSync(borrowed.root);assert.equal(cleanupScratch(target,evidence).cleaned,true);});
