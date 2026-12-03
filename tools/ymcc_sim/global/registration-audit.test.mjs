import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath}from'node:url';import{spawnSync}from'node:child_process';
import{auditReceipts,auditRegisteredScope}from'./receipt-audit.mjs';import{parseArgs}from'./cli.mjs';
import{simulationCorePath}from'./release-host-environment.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const prefix='ymcc-registration-audit-';
let owned,sourceInputs;
function directoryIdentity(dir){
 const identity=fs.lstatSync(dir,{bigint:true});
 assert(identity.isDirectory()&&!identity.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='','Redirected registration audit directory: '+dir);
 return identity;
}
function scratchRoot(){
 if(!owned){
  const parent=simulationCorePath('Workspace'),parentIdentity=directoryIdentity(parent);
  const root=fs.mkdtempSync(path.join(parent,prefix));
  owned={parent,parentIdentity,root,rootIdentity:directoryIdentity(root)};
 }
 return owned.root;
}
test.after(()=>{
 if(!owned)return;
 const {parent,parentIdentity,root,rootIdentity}=owned;
 assert.equal(path.relative(parent,path.dirname(root)),'');assert(path.basename(root).startsWith(prefix));
 for(const [dir,expected]of [[parent,parentIdentity],[root,rootIdentity]]){
  const actual=directoryIdentity(dir);assert(actual.dev===expected.dev&&actual.ino===expected.ino,'Registration audit directory identity changed: '+dir);
 }
 fs.rmSync(root,{recursive:true});
});
const adapter=(id,domain='fan',profiles=['desktop','full'])=>({id,domain,profiles,scope:'behavioral-mock',evidenceInputs:[],path:`fixtures/${id}.mjs`});
const registry=[adapter('fan.a'),adapter('fan.b'),adapter('sleep.a','sleep',['sleep','full'])];
const report=(cases=[{id:'fan.a',status:'PASS'}])=>({status:'CURRENT_RECEIPTS_VALID',cases:cases.map(row=>({...row,execution:row.execution??{source:`fixtures/${row.id}.mjs`,scope:'behavioral-mock',sourceInputs:[`fixtures/${row.id}.mjs`]},structuredEvidence:row.structuredEvidence??[]})),diagnostics:[],needsRerun:[],summary:{cases:cases.length,currentPass:cases.filter(row=>row.status==='PASS').length,stale:0,failed:0,blocked:0},executedTests:0,fullProductAcceptance:false,physicalHardwareAcceptance:false});
function receipt(name,id='performance.snapshot-bounds-source',extra={}){
 const directory=path.join(scratchRoot(),name);fs.mkdirSync(directory);const file=path.join(directory,'result.json');
 // Share only synthetic setup. Each real CLI still revalidates live source independently.
 sourceInputs??=['tools/monitor_snapshot_bounds_selftest.mjs','native/main.cpp','native/monitor_detail_log.h','native/monitor_snapshot_contract.h'].map(input=>({path:input,sha256:hash(fs.readFileSync(path.join(repo,input)))}));
 fs.writeFileSync(file,JSON.stringify({schemaVersion:1,tool:'ymcc_sim-global',mode:'run',profile:'full',runId:name,startedAt:new Date().toISOString(),results:[{id,status:'PASS',exitCode:0,source:'tools/monitor_snapshot_bounds_selftest.mjs',scope:'source-contract',sourceInputs,structuredEvidence:[],...extra}]}));return file;
}
// A stale index can require all registration factories, but still runs no workload.
const fullRegistrationAuditTimeoutMs=120000;
function cli(name,args,{timeoutMs=15000}={}){const env={};for(const key of ['SystemRoot','WINDIR','PATH','PATHEXT','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP'])if(process.env[key])env[key]=process.env[key];const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),'--mode','audit','--out-dir',path.join(scratchRoot(),name),...args],{cwd:repo,env,windowsHide:true,encoding:'utf8',timeout:timeoutMs});assert.ifError(child.error);const file=child.stdout.match(/^RESULT (.+)$/m)?.[1]?.trim();return{...child,file,value:file?JSON.parse(fs.readFileSync(file,'utf8')):null};}
test('new registered tests require execution receipts even while every supplied case passed',()=>{const before=report(),copy=structuredClone(before);const result=auditRegisteredScope(before,registry,{profile:'full'});assert.equal(result.status,'REGISTERED_CASES_NOT_EXECUTED');assert.deepEqual(result.registeredScope.missing.map(row=>row.id),['fan.b','sleep.a']);assert.deepEqual(result.needsRerun,['fan.b','sleep.a']);assert.equal(result.registeredScope.complete,false);assert.equal(result.executedTests,0);assert.equal(result.summary.cases,1);assert.equal(result.summary.registeredSelected,3);assert.equal(result.summary.registeredMissing,2);assert.deepEqual(before,copy);});
test('an explicit profile/domain/test selection can validate its complete selected registered scope',()=>{const result=auditRegisteredScope(report(),registry,{profile:'full',domains:['fan'],tests:['fan.a']});assert.equal(result.status,'CURRENT_RECEIPTS_VALID');assert.equal(result.registeredScope.complete,true);assert.equal(result.registeredScope.selectedCount,1);assert.deepEqual(result.registeredScope.missing,[]);assert.equal(result.fullProductAcceptance,false);assert.equal(result.physicalHardwareAcceptance,false);});
test('same source path cannot stand in for another registered capability execution',()=>{const adapters=[adapter('fan.a'),{...adapter('fan.b'),path:'fixtures/fan.a.mjs'}];const result=auditRegisteredScope(report(),adapters);assert.deepEqual(result.registeredScope.missing.map(row=>row.id),['fan.b']);});
test('profile filtering uses registration, not the profile label saved in an old receipt',()=>{const result=auditRegisteredScope(report(registry.map(row=>({id:row.id,status:'PASS'}))),registry,{profile:'desktop'});assert.deepEqual(result.registeredScope.ids,['fan.a','fan.b']);assert.equal(result.registeredScope.complete,true);});
test('unknown selection and duplicate or malformed registry identities fail closed',()=>{for(const options of [{tests:['nonexistent']},{domains:['unknown']},{profile:'future'},{tests:[null]}])assert.throws(()=>auditRegisteredScope(report(),registry,options),/UNKNOWN_SELECTION|INPUT_INVALID/);for(const rows of [[registry[0],registry[0]],[{...registry[0],profiles:['future']}],[{...registry[0],id:'bad id'}]])assert.throws(()=>auditRegisteredScope(report(),rows),/SCHEMA_INVALID/);});
test('empty registry or a selected test outside its profile is BLOCKED, never a complete empty pass',()=>{for(const [adapters,options]of [[[],{}],[registry,{profile:'desktop',tests:['sleep.a']}]]){const result=auditRegisteredScope(report(),adapters,options);assert.equal(result.status,'BLOCKED');assert.equal(result.registeredScope.complete,false);assert(result.diagnostics.some(row=>row.code==='EMPTY_REGISTERED_SELECTION'));}});
test('stale or blocked cases stay unaccepted and keep their original revalidation reason',()=>{for(const state of ['STALE_SOURCE','BLOCKED','FAIL']){const source={...report([{id:'fan.a',status:state}]),status:state==='FAIL'?'FAIL':'REVALIDATION_REQUIRED',needsRerun:['fan.a']};const result=auditRegisteredScope(source,registry,{tests:['fan.a']});assert.equal(result.status,source.status);assert.equal(result.registeredScope.complete,false);assert.equal(result.registeredScope.notPassed[0].status,state);assert.deepEqual(result.needsRerun,['fan.a']);}});
test('existing FAIL is not masked by missing newly registered tests',()=>{const source={...report([{id:'fan.a',status:'FAIL'}]),status:'FAIL',needsRerun:['fan.a']};const result=auditRegisteredScope(source,registry);assert.equal(result.status,'FAIL');assert.deepEqual(result.needsRerun,['fan.a','fan.b','sleep.a']);});
test('removed registry entries do not create new obligations while their existing receipt failures remain visible',()=>{const result=auditRegisteredScope({...report([{id:'fan.a',status:'PASS'},{id:'removed',status:'FAIL'}]),status:'FAIL'},[registry[0]]);assert.equal(result.registeredScope.complete,true);assert.equal(result.status,'FAIL');assert.deepEqual(result.registeredScope.ids,['fan.a']);});
test('duplicate execution rows cannot manufacture ambiguous registration acceptance',()=>{assert.throws(()=>auditRegisteredScope(report([{id:'fan.a',status:'PASS'},{id:'fan.a',status:'PASS'}]),registry),/CASE_SCHEMA_INVALID/);});
test('the real CLI keeps ordinary receipt-only auditing compatible and explicit registered auditing rejects omitted current cases',()=>{const file=receipt('base-real');const ordinary=cli('ordinary',['--receipt',file]);assert.equal(ordinary.status,0,ordinary.stderr);assert.equal(ordinary.value.status,'CURRENT_RECEIPTS_VALID');assert.equal(ordinary.value.registeredScope,undefined);const scoped=cli('registered',['--receipt',file,'--profile','full','--audit-registered'],{timeoutMs:fullRegistrationAuditTimeoutMs});assert.equal(scoped.status,10,scoped.stderr);assert.equal(scoped.value.status,'REGISTERED_CASES_NOT_EXECUTED');assert(scoped.value.registeredScope.selectedCount>70);assert(scoped.value.registeredScope.missing.length>60);assert.equal(scoped.value.executedTests,0);assert.equal(scoped.value.fullProductAcceptance,false);});
test('real CLI explicit test acceptance succeeds and require-all still cannot prove whole-product acceptance',()=>{const file=receipt('selected-real');const args=['--receipt',file,'--profile','full','--test','performance.snapshot-bounds-source','--audit-registered'];const selected=cli('selected',args);assert.equal(selected.status,0,selected.stderr);assert.equal(selected.value.registeredScope.complete,true);assert.equal(selected.value.summary.registeredMissing,0);const full=cli('require-all',[...args,'--require-all']);assert.equal(full.status,10,full.stderr);assert.equal(full.value.status,'INCOMPLETE_ACCEPTANCE');assert.equal(full.value.fullProductAcceptance,false);});
test('explicit fan audit leaves unrelated receipts outside the selected scope without loading unrelated tools',()=>{
 const id='fan.explicit-off-host-chain-consumer';
 const result=cli('selected-fan-missing',['--receipt',receipt('other-fan-audit-receipt'),'--test',id,'--audit-registered']);
 assert.equal(result.status,10,result.stderr);
 assert.equal(result.value.status,'REGISTERED_CASES_NOT_EXECUTED');
 assert.deepEqual(result.value.registeredScope.ids,[id]);
 assert.deepEqual(result.value.registeredScope.missing.map(row=>row.id),[id]);
 assert.equal(result.value.registeredScope.complete,false);
 assert.equal(result.value.executedTests,0);
});
test('actual latest BLOCKED execution supersedes the earlier PASS before registration is checked',()=>{const first=receipt('first'),second=receipt('second','performance.snapshot-bounds-source',{status:'BLOCKED',exitCode:3});const result=cli('latest-blocked',['--receipt',first,'--receipt',second,'--profile','full','--test','performance.snapshot-bounds-source','--audit-registered']);assert.equal(result.status,10);assert.equal(result.value.registeredScope.complete,false);assert.equal(result.value.registeredScope.notPassed[0].status,'BLOCKED');});
test('registered auditing rejects unknown/duplicate switches and cannot silently apply to run mode',()=>{assert.equal(parseArgs(['--mode','audit','--audit-registered']).auditRegistered,true);assert.throws(()=>parseArgs(['--mode','audit','--audit-registered','--audit-registered']),/DUPLICATE/);assert.throws(()=>parseArgs(['--mode','run','--audit-registered']),/REQUIRES_AUDIT_MODE/);const file=receipt('unknown-test');const result=cli('unknown-test-audit',['--receipt',file,'--audit-registered','--test','future.not-registered']);assert.equal(result.status,3);assert.match(result.stderr,/UNKNOWN_SELECTION/);});

test('the real audit maximum-receipt guard remains BLOCKED with registered scope and retains its diagnostic',()=>{const file=receipt('bounded');const result=cli('over-limit',[...Array.from({length:129},()=>['--receipt',file]).flat(),'--profile','full','--test','performance.snapshot-bounds-source','--audit-registered']);assert.equal(result.status,10,result.stderr);assert.equal(result.value.status,'BLOCKED');assert(result.value.diagnostics.some(row=>row.code==='RECEIPT_LIST_REQUIRED_MAX_128'));assert.deepEqual(result.value.registeredScope.ids,['performance.snapshot-bounds-source']);assert.equal(result.value.registeredScope.complete,false);assert.equal(result.value.executedTests,0);});

test('same id with a different source entry cannot reuse a still-existing old file receipt',()=>{const result=auditRegisteredScope(report(),[{...registry[0],path:'fixtures/replacement.mjs'}]);assert.equal(result.status,'REVALIDATION_REQUIRED');assert.equal(result.cases[0].status,'STALE_REGISTRATION');assert(result.cases[0].registrationMismatches.some(row=>row.code==='REGISTERED_ENTRY_CHANGED'));assert.deepEqual(result.needsRerun,['fan.a']);assert.equal(result.summary.currentPass,0);assert.equal(result.summary.stale,1);});
test('source-contract evidence cannot become behavioral acceptance by only changing the registration scope',()=>{const before=report([{id:'fan.a',status:'PASS',execution:{source:'fixtures/fan.a.mjs',scope:'source-contract',sourceInputs:['fixtures/fan.a.mjs']}}]);const result=auditRegisteredScope(before,[registry[0]]);assert.equal(result.cases[0].status,'STALE_REGISTRATION');assert(result.cases[0].registrationMismatches.some(row=>row.code==='REGISTERED_SCOPE_CHANGED'));assert.equal(before.cases[0].status,'PASS');});
test('new required production inputs and result files need actual recorded evidence',()=>{const before=report();const result=auditRegisteredScope(before,[{...registry[0],evidenceInputs:['src/new-consumer.ts'],resultFiles:['new/result.json']}]);assert.equal(result.registeredScope.complete,false);assert(result.cases[0].registrationMismatches.some(row=>row.code==='REGISTERED_REQUIRED_SOURCE_NOT_EXECUTED'));assert(result.cases[0].registrationMismatches.some(row=>row.code==='REGISTERED_REQUIRED_RESULT_NOT_RECORDED'));});
test('current required result identity is matched inside the same executed case directory',()=>{const caseDir=path.join(repo,'source-record-case');const before=report([{id:'fan.a',status:'PASS',caseDir,structuredEvidence:[{path:path.join(caseDir,'result.json')}]}]);const result=auditRegisteredScope(before,[{...registry[0],resultFiles:['result.json']}]);assert.equal(result.status,'CURRENT_RECEIPTS_VALID');assert.equal(result.registeredScope.complete,true);});

const preparedArtifact=path.join(repo,'fixture-recorded-prepared-artifact');
const preparedReport=()=>report([{id:'fan.a',status:'PASS',execution:{
 source:registry[0].path,scope:registry[0].scope,sourceInputs:[registry[0].path],
 candidateArtifacts:[{path:preparedArtifact,sha256:'a'.repeat(64)}],
}}]);
test('registered prerequisite blocks acceptance without comparing an incomplete artifact declaration',()=>{
 const original=preparedReport(),before=structuredClone(original),reason='EXACT_PREPARED_ROOT_REQUIRED';
 const result=auditRegisteredScope(original,[{...registry[0],blockedReason:reason,artifactInputs:[]}]);
 assert.equal(result.status,'REVALIDATION_REQUIRED');assert.equal(result.registeredScope.complete,false);
 assert.equal(result.cases[0].status,'STALE_REGISTRATION');assert.equal(result.summary.currentPass,0);
 assert.deepEqual(result.cases[0].registrationMismatches,[{code:'REGISTERED_PREREQUISITE_UNAVAILABLE',reason}]);
 assert.deepEqual(result.registeredScope.prerequisites,[{id:'fan.a',reason}]);
 assert.deepEqual(result.needsRerun,[]);assert.equal(result.executedTests,0);assert.deepEqual(original,before);
});
test('registered prerequisite does not mask an independent source mismatch or original failure',()=>{
 const row={...registry[0],blockedReason:'EXACT_PREPARED_ROOT_REQUIRED',evidenceInputs:['native/new-input.h'],artifactInputs:[]};
 const result=auditRegisteredScope(preparedReport(),[row]);
 assert.deepEqual(result.cases[0].registrationMismatches.map(x=>x.code),['REGISTERED_PREREQUISITE_UNAVAILABLE','REGISTERED_REQUIRED_SOURCE_NOT_EXECUTED']);
 assert.deepEqual(result.needsRerun,['fan.a']);
 const failed={...report([{id:'fan.a',status:'FAIL'}]),status:'FAIL',needsRerun:['fan.a']};
 const rejected=auditRegisteredScope(failed,[row]);
 assert.equal(rejected.status,'FAIL');assert.equal(rejected.cases[0].status,'FAIL');assert.deepEqual(rejected.needsRerun,['fan.a']);
});
test('registered prerequisite restoration resumes exact artifact matching',()=>{
 const original=preparedReport();
 const matching=auditRegisteredScope(original,[{...registry[0],artifactInputs:[preparedArtifact]}]);
 assert.equal(matching.status,'CURRENT_RECEIPTS_VALID');assert.equal(matching.registeredScope.complete,true);
 const changed=auditRegisteredScope(original,[{...registry[0],artifactInputs:[]}]);
 assert.equal(changed.cases[0].status,'STALE_REGISTRATION');assert.deepEqual(changed.needsRerun,['fan.a']);
 assert.deepEqual(changed.cases[0].registrationMismatches[0].extra,[preparedArtifact]);
});
