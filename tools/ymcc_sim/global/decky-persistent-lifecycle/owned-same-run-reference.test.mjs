// Synthetic sharing controls; these do not run the native producer.
import test,{after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {executeOwnedRuntime,sameRunOriginal} from './owned-run.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
import {OWNED_INPUTS} from './owned-adapter.mjs';
import {verifyRawOutputLimit,verifyRawProducerCompletion} from './raw-owned-producer.mjs';

test('raw output permits the exact per-stream cap and rejects inconsistent receipts',()=>{
 const cap=8*1024*1024;
 const receipt={maxOutputBytes:cap,outputLimitExceeded:false,stdoutBytes:cap,stderrBytes:cap,logs:{stdout:{bytes:cap},stderr:{bytes:cap}}};
 assert.doesNotThrow(()=>verifyRawOutputLimit(receipt,cap));
 assert.throws(()=>verifyRawOutputLimit({...receipt,maxOutputBytes:2*cap},cap),/RAW_OUTPUT_LIMIT_MISMATCH/);
 assert.throws(()=>verifyRawOutputLimit({...receipt,outputLimitExceeded:true},cap),/RAW_OUTPUT_LIMIT_EXCEEDED/);
 for(const field of ['stdoutBytes','stderrBytes'])assert.throws(()=>verifyRawOutputLimit({...receipt,[field]:cap+1},cap),/RAW_OUTPUT_SIZE_INVALID/);
 for(const stream of ['stdout','stderr'])assert.throws(()=>verifyRawOutputLimit({...receipt,[stream+'Bytes']:0},cap),new RegExp('RAW_OUTPUT_LOG_SIZE_MISMATCH:'+stream));
});

test('standalone tool finalization cannot waive a foreign or additional residual process',()=>{
 const program={path:path.resolve('vctip.exe'),sha256:'a'.repeat(64)};
 const policy={kind:'MSVC_VCTIP_AFTER_ROOT_EXIT',maximumProcesses:1,program};
 const member={pid:456,startFileTimeUtc:'134406644879545218',program,ownedAtQuery:true};
 const observed={pid:member.pid,startFileTimeUtc:member.startFileTimeUtc,image:program.path,ownedAtQuery:true,observed:true};
 const receipt={collectionComplete:true,reason:'DECLARED_TOOL_CLEANUP',
  job:{activeProcessesFinal:0,zeroObservedBeforeDispose:true,disposed:true,terminateRequested:true,terminateSucceeded:true,memberObservationError:null,membersBeforeTermination:[observed]},
  declaredToolCleanup:{policy,eligible:true,productResourcesWaived:false,treatedAsNaturalExit:false,verifiedMembers:[member]}};
 assert.equal(verifyRawProducerCompletion(receipt,policy,[program]).kind,'DECLARED_TOOL_FINALIZATION');
 const foreign=structuredClone(receipt);foreign.declaredToolCleanup.verifiedMembers[0].program={...program,sha256:'b'.repeat(64)};
 assert.throws(()=>verifyRawProducerCompletion(foreign,policy,[program]),{code:'ERR_ASSERTION'});
 const extra=structuredClone(receipt);extra.job.membersBeforeTermination.push({...observed,pid:789});
 assert.throws(()=>verifyRawProducerCompletion(extra,policy,[program]),/RAW_TOOL_ACTUAL_MEMBER_COUNT/);
 assert.throws(()=>verifyRawProducerCompletion(receipt,policy,[]),/RAW_TOOL_UNDECLARED/);
});
const privateParent=path.resolve(simulationCorePath(),'Workspace');
assert.equal(fs.realpathSync(privateParent).toLowerCase(),privateParent.toLowerCase());
const privateRoot=fs.mkdtempSync(path.join(privateParent,'decky-share-'));
after(()=>{assert.equal(path.dirname(privateRoot),privateParent);assert.equal(fs.realpathSync(privateRoot).toLowerCase(),privateRoot.toLowerCase());fs.rmSync(privateRoot,{recursive:true});});
const actual=path.join(privateRoot,'producer'),original=path.join(actual,'o'),read=file=>JSON.parse(fs.readFileSync(file,'utf8')),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),pin=file=>({path:file,sha256:sha(fs.readFileSync(file))});
const sourceView=path.join(privateRoot,'source-view');
function synthetic(file){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({controlOnly:true,file:path.basename(file)}),{flag:'wx'});return pin(file);}
for(const relative of OWNED_INPUTS)synthetic(path.join(sourceView,relative));
const sourceHashes=Object.fromEntries(OWNED_INPUTS.map(relative=>[relative,pin(path.join(sourceView,relative)).sha256]));
const executionFixture={program:process.execPath,cwd:sourceView,exitCode:0,signal:null,error:null,elapsedMs:100};
const expectedProgram=pin(executionFixture.program);
const proof={deferredRaw:synthetic(path.join(original,'runtime-fixtures/deferred-resource-branch/result.json')),raw:synthetic(path.join(original,'typed-runtime-result.json')),result:synthetic(path.join(original,'RESULT.json')),sourcePins:synthetic(path.join(original,'SOURCE-PINS.json')),exe:synthetic(path.join(original,'FixtureSteam/steam.exe'))};
synthetic(path.join(actual,'original-typed.stdout.log'));synthetic(path.join(actual,'original-typed.stderr.log'));
const actualRawPins=[...Object.values(proof),pin(path.join(actual,'original-typed.stdout.log')),pin(path.join(actual,'original-typed.stderr.log'))];
let serial=0;
function fixture(){const root=path.join(privateRoot,'control-'+serial++),cases=path.join(root,'cases'),parentDir=path.join(cases,'plugins.decky-persistent-lifecycle/decky-persistent-lifecycle'),childDir=path.join(root,'control-child');fs.mkdirSync(parentDir,{recursive:true});fs.mkdirSync(childDir);
 const childFile=path.join(childDir,'result.json'),execution={id:'original-typed',...executionFixture,program:{...expectedProgram},arguments:[path.join(sourceView,'tools/decky_binding_runtime_selftest.mjs'),original],timeoutMs:135000,stdout:pin(path.join(actual,'original-typed.stdout.log')),stderr:pin(path.join(actual,'original-typed.stderr.log'))};
 const child={id:'plugins.decky-current-parent-migration',sourceUnchanged:true,toolsUnchanged:true,sourceInputs:OWNED_INPUTS.map(p=>({path:p,sha256:sourceHashes[p]})),originalProducer:structuredClone(proof),executions:[execution],controlEnvelopeOnly:true};
 const names=['SOURCE-PINS.json','TOOL-PINS.json','REGRESSION-COVERAGE.json','LEGACY-TYPED-MIGRATION.json','RAW-EVIDENCE.json','HISTORY.json'],metadata=names.map(name=>{const file=path.join(parentDir,name);fs.writeFileSync(file,JSON.stringify({controlOnly:true,name}),{flag:'wx'});return pin(file);});
 const parent={id:'plugins.decky-persistent-lifecycle',status:'INCOMPLETE',passed:false,fullPersistentAcceptance:false,metadataIntegrity:true,metadataEvidence:metadata,sourceHashes:structuredClone(sourceHashes),childEvidence:childDir,childWork:actual,rawEvidence:[],controlEnvelopeOnly:true};
 const parentFile=path.join(parentDir,'result.json'),target=path.join(cases,'plugins.decky-owned-runtime-lifecycle/decky-owned-runtime-lifecycle');
 function save(){fs.writeFileSync(childFile,JSON.stringify(child));parent.rawEvidence=[pin(childFile)];fs.writeFileSync(parentFile,JSON.stringify(parent));}save();return {root,cases,parentDir,parentFile,childFile,target,parent,child,save,run:()=>sameRunOriginal(target,sourceView)};
}
test('same-run typed sharing resolves pinned inputs without producer or compile',t=>{
 assert(!OWNED_INPUTS.includes('tools/ymcc_sim/global/decky-persistent-lifecycle/README.md'));
 const f=fixture(),reads=new Map([[f.parentFile,[]],[f.childFile,[]]]),readFile=fs.readFileSync;
 const spy=t.mock.method(fs,'readFileSync',(...args)=>{
  const bytes=readFile(...args);
  reads.get(args[0])?.push(bytes);
  return bytes;
 });
 let r;
 try{r=f.run();}finally{spy.mock.restore();}
 for(const receipt of [r.parent,r.child]){
  const snapshots=reads.get(receipt.path);
  assert.equal(snapshots?.length,1,'each admitted receipt must be read exactly once');
  assert.equal(receipt.sha256,sha(snapshots[0]));
 }
 assert.equal(r.original,original);assert.equal(r.execution.timeoutMs,135000);assert.deepEqual(read(r.child.path).originalProducer,proof);assert(!fs.existsSync(f.target));assert.equal(read(r.parent.path).fullPersistentAcceptance,false);assert.equal(read(r.parent.path).status,'INCOMPLETE');assert.equal(r.execution.controlEnvelopeOnly,undefined);
});
test('standalone or missing-sibling calls retain original fresh-run selection',()=>{const f=fixture();assert.equal(sameRunOriginal(path.join(f.root,'standalone'),sourceView),null);assert.equal(sameRunOriginal(path.join(f.root,'another/cases/plugins.decky-owned-runtime-lifecycle/decky-owned-runtime-lifecycle'),sourceView),null);});
test('paired selection without a parent receipt records failure without a standalone producer',async()=>{
 const f=fixture();fs.unlinkSync(f.parentFile);
 const result=await executeOwnedRuntime({repoRoot:sourceView,evidenceDir:f.target,requireSameRunParent:true});
 assert.equal(result.status,'FAIL');assert.match(result.error,/SAME_RUN_PARENT_RECEIPT_REQUIRED/);
 assert.equal(result.originalWorkRoot,undefined);assert.equal(result.originalExecution,undefined);
 assert.equal(read(path.join(f.target,'result.json')).error,result.error);
});
for(const [name,mutate,expected]of [
 ['duplicate metadata',f=>f.parent.metadataEvidence[1]=f.parent.metadataEvidence[0],/SAME_RUN_METADATA_IDENTITY/],
 ['parent source drift',f=>f.parent.sourceHashes[OWNED_INPUTS[0]]='0'.repeat(64),/SAME_RUN_PARENT_SOURCE_CHANGED/],
 ['child source drift',f=>f.child.sourceInputs[0].sha256='0'.repeat(64),/SAME_RUN_CHILD_SOURCE_CHANGED/],
 ['changed original proof',f=>f.child.originalProducer.raw.sha256='0'.repeat(64),/SAME_RUN_ORIGINAL_CHANGED/],
 ['failed original process without success proof',f=>{f.child.executions[0].exitCode=1;delete f.child.originalProducer;},/SAME_RUN_ORIGINAL_PRODUCER_FAILED/],
 ['missing success proof',f=>delete f.child.originalProducer,/SAME_RUN_ORIGINAL_SUCCESS_PROOF_REQUIRED/],
 ['expanded original budget',f=>f.child.executions[0].timeoutMs=135001,/135000/],
 ['selected-only original command',f=>f.child.executions[0].arguments.push('native.typed-ready-rebind'),/SAME_RUN_COMPLETE_COMMAND_REQUIRED/],
 ['original deadline overrun',f=>f.child.executions[0].elapsedMs=135001,/SAME_RUN_ORIGINAL_ELAPSED_INVALID/],
 ['missing elapsed measurement',f=>f.child.executions[0].elapsedMs=null,/SAME_RUN_ORIGINAL_ELAPSED_INVALID/],
 ['negative elapsed measurement',f=>f.child.executions[0].elapsedMs=-1,/SAME_RUN_ORIGINAL_ELAPSED_INVALID/],
 ['string elapsed measurement',f=>f.child.executions[0].elapsedMs='100',/SAME_RUN_ORIGINAL_ELAPSED_INVALID/]
])test('same-run typed sharing rejects '+name,()=>{const f=fixture();mutate(f);f.save();assert.throws(f.run,expected);});
test('component records a same-run producer refusal without starting a fallback',async()=>{const f=fixture();f.child.executions[0].exitCode=1;delete f.child.originalProducer;f.save();const result=await executeOwnedRuntime({repoRoot:sourceView,evidenceDir:f.target});assert.equal(result.status,'FAIL');assert.match(result.error,/SAME_RUN_ORIGINAL_PRODUCER_FAILED/);assert.equal(result.originalExecution,undefined);assert.equal(result.originalWorkRoot,undefined);assert.deepEqual(result.cases.map(({id,passed})=>[id,passed]),[['owned-runtime-execution-integrity',false]]);assert.equal(read(path.join(f.target,'result.json')).error,result.error);});
test('same-run typed sharing refuses changed metadata and bound child bytes',()=>{const f=fixture();const file=f.parent.metadataEvidence[0].path;fs.appendFileSync(file,'changed');assert.throws(f.run,/SAME_RUN_METADATA_CHANGED/);const g=fixture();fs.appendFileSync(g.childFile,' ');assert.throws(g.run,/SAME_RUN_CURRENT_CHILD_CHANGED/);});
test('paired parent failure before child binding does not start a fallback',async()=>{
 const f=fixture();
 f.parent.status='FAIL';
 f.parent.rawEvidence=[];
 fs.writeFileSync(f.parentFile,JSON.stringify(f.parent));
 const result=await executeOwnedRuntime({repoRoot:sourceView,evidenceDir:f.target,requireSameRunParent:true});
 assert.equal(result.status,'FAIL');
 assert.match(result.error,/SAME_RUN_CURRENT_CHILD_NOT_BOUND/);
 assert.equal(result.originalExecution,undefined);
 assert.equal(result.originalWorkRoot,undefined);
 assert.equal(read(path.join(f.target,'result.json')).error,result.error);
});
test('source drift after same-run admission is rejected before producer execution',async t=>{
 const f=fixture(),source=path.join(sourceView,OWNED_INPUTS[0]),readFile=fs.readFileSync;
 let reads=0;
 const spy=t.mock.method(fs,'readFileSync',(...args)=>{
  const bytes=readFile(...args);
  return args[0]===source&&++reads===2?Buffer.concat([bytes,Buffer.from('changed')]):bytes;
 });
 let result;
 try{result=await executeOwnedRuntime({repoRoot:sourceView,evidenceDir:f.target,requireSameRunParent:true});}
 finally{spy.mock.restore();}
 assert.equal(reads,2);
 assert.equal(result.status,'FAIL');
 assert.match(result.error,/SAME_RUN_SOURCE_CHANGED_AFTER_ADMISSION/);
 assert.equal(result.originalExecution,undefined);
 assert.equal(result.sharedExecution,undefined);
});
test('same-run controls leave pinned producer files unchanged',()=>{for(const row of actualRawPins)assert.equal(pin(row.path).sha256,row.sha256);});
