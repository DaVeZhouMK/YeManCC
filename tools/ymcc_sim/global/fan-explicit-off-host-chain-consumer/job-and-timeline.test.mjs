import assert from "node:assert/strict";
import test from "node:test";
import fs,{readFileSync} from 'node:fs';
import path from 'node:path';
import {compileManaged,remainingStageTimeout} from './compile-managed.mjs';
import {runHostSupplementalProbe} from './host-supplemental-probe.mjs';
import {runNativePowerProbe} from './native-power-probe.mjs';
import {verifyRequestTimeline,verifyAndRecordRequestTimeline} from './timeline.mjs';
import {parseArgs,explicitOffJobBudget,ownedJobCompleted,reviewedSourceMap,verifyManagedCompileInputs,verifyFaultProjection,verifyAllowedPair} from './run.mjs';
import {createHash} from 'node:crypto';
import {getFanExplicitOffHostChainAdapters,MODULE} from './adapter.mjs';
import {claimEvidenceRoot} from './run.mjs';

test('fan evidence root refuses a late competing owner',t=>{
 const root=path.resolve('synthetic-output','run');
 const collision=Object.assign(new Error('already owned'),{code:'EEXIST'});
 const mkdir=t.mock.method(fs,'mkdirSync',(dir,options)=>{
  if(dir===root&&!options?.recursive)throw collision;
 });
 assert.throws(()=>claimEvidenceRoot(root),error=>error===collision);
 assert.deepEqual(mkdir.mock.calls.map(call=>call.arguments),[[path.dirname(root),{recursive:true}],[root]]);
});

test('fan allowed pair requires the original semantic failure, not an unrelated or absent failure',()=>{
 const {fault}=JSON.parse(readFileSync(new URL('./spec.json',import.meta.url)));
 const positive={mode:'allowed',fault:false,checks:82,failedChecks:[],timelineValidation:{status:'PASS'}};
 const negative={...positive,fault:true,failedChecks:[{name:fault.expectedManagedFailure,passed:false}],originalOutput:{error:fault.expectedTsError}};
 const receipt={status:'PASS_ALLOWED_PAIR',positiveModes:[positive],negative};
 verifyAllowedPair(receipt,fault);
 for(const rejected of [{...receipt,negative:undefined},{...receipt,negative:positive},
  {...receipt,negative:{...negative,failedChecks:[{name:'unrelated',passed:false}]}},
  {...receipt,negative:{...negative,originalOutput:{error:'timeout'}}},
  {...receipt,negative:{...negative,timelineValidation:{status:'FAIL'}}}])
  assert.throws(()=>verifyAllowedPair(rejected,fault),/EXPLICIT_CHAIN_ALLOWED_PAIR_INCOMPLETE/);
});

test('fan allowed pair is explicit and rejects unknown or repeated flags',()=>{
 const root=path.resolve(import.meta.dirname,'../../../../../..','Testing/YMCC/Workspace','unused-fan-allowed-'+process.pid);
 const args=['--evidence-dir',root];
 assert.deepEqual(parseArgs(args),{root,allowedPair:false});
 assert.deepEqual(parseArgs([...args,'--allowed-pair']),{root,allowedPair:true});
 assert.throws(()=>parseArgs([...args,'--allowed']),/EXPLICIT_CHAIN_ARGUMENTS/);
 assert.throws(()=>parseArgs([...args,'--allowed-pair','--allowed-pair']),/EXPLICIT_CHAIN_ARGUMENTS/);
});

test('fan timeline records the failed mode exactly once before propagating the original error',()=>{
 const receipts=[];
 assert.throws(()=>verifyAndRecordRequestTimeline({}, {}, {mode:'allowed',fault:true},row=>receipts.push(row)),/^Error: EXPLICIT_TIMELINE_MISSING$/);
 assert.deepEqual(receipts,[{schemaVersion:1,status:'FAIL',mode:'allowed',fault:true,reason:'EXPLICIT_TIMELINE_MISSING'}]);
});

test('the runtime fingerprint binds its execution inputs but not standalone tests',()=>{
 const [adapter]=getFanExplicitOffHostChainAdapters();
 assert.equal(adapter.inheritExecutionDeadline,true);
 for(const name of ['run.mjs','worker.mjs','timeline.mjs','contract.mjs','spec.json'])
  assert(adapter.evidenceInputs.includes(`${MODULE}/${name}`),name);
 for(const name of ['contract.test.mjs','job-and-timeline.test.mjs'])
  assert(!adapter.evidenceInputs.includes(`${MODULE}/${name}`),name);
 const compiler=JSON.parse(readFileSync(new URL('./managed-compiler-contract.json',import.meta.url),'utf8'));
 const inputs=new Set(adapter.evidenceInputs);
 for(const project of compiler.projects)
  for(const entry of project.compile)
   assert(inputs.has(entry.source),`${project.key}: missing snapshot input ${entry.source}`);
 const entry={source:'Host.cs',sha256:'a'.repeat(64)},other={source:'Power.cs',sha256:'b'.repeat(64)};
 const contract={projects:[{compile:[entry,other]},{compile:[entry]}]};
 verifyManagedCompileInputs(contract,new Map([[entry.source,entry.sha256],[other.source,other.sha256]]));
 assert.throws(()=>verifyManagedCompileInputs(contract,new Map([[entry.source,'c'.repeat(64)]])),
  /EXPLICIT_CHAIN_MANAGED_SOURCE_DRIFT:Host\.cs,Power\.cs$/);
});

test('fan compiler refuses later source drift before creating output',t=>{
 const root=path.resolve('synthetic-fan-compile');
 const moduleRelative='fixture';
 const digest=text=>createHash('sha256').update(text).digest('hex');
 const contract={projects:[
  {key:'Backend',compile:[{source:'Backend.cs',sha256:digest('valid')}]},
  {key:'Host',compile:[{source:'Host.cs',sha256:digest('reviewed')}]},
 ]};
 const inputs=new Map([
  [path.join(root,moduleRelative,'managed-compiler-contract.json'),JSON.stringify(contract)],
  [path.join(root,moduleRelative,'toolchain-inputs.json'),'{}'],
  [path.join(root,'Backend.cs'),'valid'],
  [path.join(root,'Host.cs'),'changed'],
 ]);
 t.mock.method(fs,'readFileSync',file=>{assert(inputs.has(file),String(file));return inputs.get(file);});
 t.mock.method(fs,'existsSync',()=>false);
 const mkdir=t.mock.method(fs,'mkdirSync',()=>assert.fail('output creation precedes complete source admission'));
 assert.throws(()=>compileManaged({inputRoot:root,moduleRelative,root}),/^Error: MANAGED_SOURCE_IDENTITY_DIFFERS:Host\.cs$/);
 assert.equal(mkdir.mock.callCount(),0);
});

test('fan compiler reads a source once per identity check before compiler dispatch',t=>{
 const root=path.resolve('synthetic-fan-compile'),moduleRelative='fixture';
 const source=path.join(root,'Backend.cs'),bytes=Buffer.from('reviewed');
 const sha256=createHash('sha256').update(bytes).digest('hex');
 const contract={projects:[{key:'Backend',properties:{AssemblyName:'Backend'},
  compile:[{source:'Backend.cs',sha256}],references:[],analyzers:[]}]};
 let reads=0;
 t.mock.method(fs,'readFileSync',file=>{
  if(file===source){reads++;return bytes;}
  if(file===path.join(root,moduleRelative,'managed-compiler-contract.json'))return JSON.stringify(contract);
  assert.equal(file,path.join(root,moduleRelative,'toolchain-inputs.json'));
  return '{"files":[]}';
 });
 t.mock.method(fs,'existsSync',()=>false);
 t.mock.method(fs,'mkdirSync',()=>{});
 const stop=Error('stop before compiler dispatch');
 t.mock.method(fs,'writeFileSync',file=>{
  assert.equal(file,path.join(root,'managed-direct-payload','Backend.csc.rsp'));
  throw stop;
 });
 assert.throws(()=>compileManaged({inputRoot:root,moduleRelative,root}),error=>error===stop);
 assert.equal(reads,2);
});

test('fan Job clips its deadline and leaves parent receipt and cleanup time',()=>{
 assert.deepEqual(explicitOffJobBudget(undefined,1000),{deadline:196000,timeoutMs:200000});
 assert.deepEqual(explicitOffJobBudget('31000',1000),{deadline:23500,timeoutMs:27500});
 assert.throws(()=>explicitOffJobBudget('11000',1000),/PARENT_DEADLINE_EXHAUSTED/);
 assert.throws(()=>explicitOffJobBudget('invalid',1000),/PARENT_DEADLINE_INVALID/);
});

test('fan child launch does not reset or outlive its stage deadline',()=>{
 assert.equal(remainingStageTimeout(45000,90000,1000),45000);
 assert.equal(remainingStageTimeout(50000,90000,89900),100);
 assert.throws(()=>remainingStageTimeout(50000,90000,90000),/EXPLICIT_CHAIN_WORKER_DEADLINE_EXHAUSTED/);
 assert.throws(()=>remainingStageTimeout(50000,NaN,90000),/EXPLICIT_CHAIN_WORKER_DEADLINE_INVALID/);
});

test('expired fan compiler and probes refuse before inspecting inputs or creating outputs',async t=>{
 const input=t.mock.method(fs,'readFileSync',()=>assert.fail('probe read after expiry'));
 const output=t.mock.method(fs,'mkdirSync',()=>assert.fail('probe created output after expiry'));
 const root=path.resolve('synthetic-expired-fan-probe');
 const options={inputRoot:root,moduleRelative:'fixture',root,stageTimeout:cap=>remainingStageTimeout(cap,1000,1000)};
 assert.throws(()=>compileManaged(options),/^Error: EXPLICIT_CHAIN_WORKER_DEADLINE_EXHAUSTED$/);
 for(const probe of [runNativePowerProbe,runHostSupplementalProbe])
  await assert.rejects(probe(options),/^Error: EXPLICIT_CHAIN_WORKER_DEADLINE_EXHAUSTED$/);
 assert.equal(input.mock.callCount(),0);
 assert.equal(output.mock.callCount(),0);
});

test('fan compiler stops reading the source closure when the deadline expires',t=>{
 const root=path.resolve('synthetic-fan-compile-expiry'),moduleRelative='fixture';
 const files=['Backend.cs','Host.cs'];
 const sha256=createHash('sha256').update('valid').digest('hex');
 const contract={projects:[{compile:files.map(source=>({source,sha256}))}]};
 const reads=[];let now=0;
 t.mock.method(fs,'readFileSync',file=>{
  if(file===path.join(root,moduleRelative,'managed-compiler-contract.json'))return JSON.stringify(contract);
  if(file===path.join(root,moduleRelative,'toolchain-inputs.json'))return '{}';
  reads.push(path.basename(file));now=10;return 'valid';
 });
 t.mock.method(fs,'existsSync',()=>false);
 const mkdir=t.mock.method(fs,'mkdirSync',()=>assert.fail('expired compiler created output'));
 assert.throws(()=>compileManaged({inputRoot:root,moduleRelative,root,stageTimeout:cap=>remainingStageTimeout(cap,10,now)}),/EXPLICIT_CHAIN_WORKER_DEADLINE_EXHAUSTED/);
 assert.deepEqual(reads,['Backend.cs']);
 assert.equal(mkdir.mock.callCount(),0);
});

test('owned fan Job requires assigned natural zero for its exact child and deadline',()=>{
 const deadline=1000,stdout='YMCC_SIM_OWNED_JOB childPid=19\r\n',job={status:'EXITED',exitCode:0,rootExitCode:0,jobAssigned:true,jobDisposed:true,
  childExitedBeforeReturn:true,zeroObservedBeforeDispose:true,activeProcessesFinal:0,terminationRequested:false,cleanupError:null,deadlineExpired:false,deadlineEpochMs:deadline,childPid:19};
 assert(ownedJobCompleted(job,stdout,deadline));
 for(const delta of [{jobAssigned:false},{childExitedBeforeReturn:false},{zeroObservedBeforeDispose:false},{activeProcessesFinal:1},{terminationRequested:true},
  {cleanupError:'query failed'},{deadlineExpired:true},{childPid:20},{deadlineEpochMs:999}])assert(!ownedJobCompleted({...job,...delta},stdout,deadline));
 assert(!ownedJobCompleted(job,stdout+stdout,deadline));assert(!ownedJobCompleted(null,stdout,deadline));
 assert(!ownedJobCompleted(job,stdout+'YMCC_SIM_OWNED_JOB\r\n',deadline));
 assert(!ownedJobCompleted(job,stdout+'YMCC_SIM_OWNED_JOB\tchildPid=19\r\n',deadline));
});

function emptyWakeTimeline(){
 const ready={native:{generation:3,phase:'ready',resumeReady:true,hardwareWritesAllowed:true},coordinator:{powerGeneration:3,wakeReadyGeneration:3}};
 const wake={event:'committed-wake-settled',...structuredClone(ready),intent:false};
 const late={event:'late-auto-settled',...structuredClone(ready),intent:false,submitted:false,offRetired:true,ok:true};
 const send={event:'request-issued',request:1,path:'/api/state'},receive={event:'response-received',request:1,path:'/api/state',status:200};
 const timeline=[{event:'sleep-observed'},{event:'disable-completed'},{event:'client-wake-notice',...structuredClone(ready)},wake,send,receive,late,{event:'cleanup-completed'}];
 const sequence=()=>timeline.forEach((row,i)=>{row.sequence=i+1;row.at=i;});
 sequence();
 return {output:{mode:'empty-apply',ok:true,error:'',timelineSchemaVersion:1,timeline},node:{requests:[{path:'/api/state',status:200}]},wake,late,send,receive,ready,sequence};
}
test('empty wake timeline permits read-only observations after OFF',()=>{
 const {output,node}=emptyWakeTimeline(), receipt=verifyRequestTimeline(output,node);
 assert.equal(receipt.status,'PASS');assert.equal(receipt.newControlsAfterOff,0);
});
test('manual control requires a concrete generation and a post-OFF native read',()=>{
 const {output,node,ready,send,receive,sequence}=emptyWakeTimeline();
 output.mode='allowed';
 const read={event:'native-read',...structuredClone(ready)};
 output.timeline.splice(output.timeline.indexOf(send),0,read);
 Object.assign(send,structuredClone(ready),{path:'/api/enable'});
 receive.path=node.requests[0].path=send.path;
 sequence();
 assert.equal(verifyRequestTimeline(output,node).newControlsAfterOff,1);
 const generation=send.native.generation;
 delete send.native.generation;delete send.coordinator.powerGeneration;
 assert.throws(()=>verifyRequestTimeline(output,node),/EXPLICIT_NEW_CONTROL_WITHOUT_NATIVE_PERMISSION/);
 send.native.generation=send.coordinator.powerGeneration=generation;
 output.timeline.splice(output.timeline.indexOf(read),1);
 output.timeline.splice(1,0,read);sequence();
 assert.throws(()=>verifyRequestTimeline(output,node),/EXPLICIT_NEW_CONTROL_WITHOUT_OBSERVED_NATIVE_PERMISSION/);
});
test('empty wake timeline rejects missing, repeated or displaced terminal observations',()=>{
 for(const event of ['sleep-observed','disable-completed']){
  const {output,node,sequence}=emptyWakeTimeline();
  output.timeline.splice(2,0,{event});sequence();
  assert.throws(()=>verifyRequestTimeline(output,node),new RegExp('EXPLICIT_EMPTY_WAKE_EVENT:'+event));
 }
 const missing=emptyWakeTimeline();missing.wake.event='native-read';
 assert.throws(()=>verifyRequestTimeline(missing.output,missing.node),/EXPLICIT_EMPTY_WAKE_EVENT/);
 const repeat=emptyWakeTimeline();repeat.output.timeline.splice(4,0,structuredClone(repeat.late));repeat.sequence();
 assert.throws(()=>verifyRequestTimeline(repeat.output,repeat.node),/EXPLICIT_EMPTY_WAKE_EVENT/);
 const reversed=emptyWakeTimeline();reversed.wake.event='late-auto-settled';reversed.late.event='committed-wake-settled';
 assert.throws(()=>verifyRequestTimeline(reversed.output,reversed.node),/EXPLICIT_EMPTY_WAKE_ORDER/);
});
test('empty wake timeline rejects stale or unavailable write permission',()=>{
 for(const update of [row=>{row.native.generation=2;},row=>{row.native.hardwareWritesAllowed=false;},row=>{row.coordinator.wakeReadyGeneration=2;}]){
  const {output,node,late}=emptyWakeTimeline();update(late);
  assert.throws(()=>verifyRequestTimeline(output,node),/EXPLICIT_EMPTY_WAKE_GENERATION/);
 }
});
test('empty wake timeline rejects retired callbacks, intent replay and control sends',()=>{
 for(const update of [r=>{r.wake.intent=true;},r=>{r.late.intent=true;},r=>{r.late.submitted=true;},r=>{r.late.offRetired=false;}]){
  const input=emptyWakeTimeline();update(input);
  assert.throws(()=>verifyRequestTimeline(input.output,input.node),/EXPLICIT_EMPTY_WAKE_REPLAY_NOT_RETIRED/);
 }
 const {output,node,send,receive,ready,sequence}=emptyWakeTimeline();
 output.timeline.splice(4,0,{event:'native-read',...structuredClone(ready)});
 Object.assign(send,ready,{path:'/api/enable'});receive.path=node.requests[0].path='/api/enable';sequence();
 assert.throws(()=>verifyRequestTimeline(output,node),/EXPLICIT_EMPTY_WAKE_REPLAY_NOT_RETIRED/);
});

test('reviewed source manifest rejects empty, malformed and duplicate bindings',()=>{
 const row={path:'src/bridge/fanHost.ts',sha256:'a'.repeat(64)};
 assert.equal(reviewedSourceMap([row]).get(row.path),row.sha256);
 assert.throws(()=>reviewedSourceMap([row,row]),/DUPLICATE_REVIEWED_SOURCE/);
 assert.throws(()=>reviewedSourceMap([]),/INVALID_REVIEWED_SOURCE_HASHES/);
 assert.throws(()=>reviewedSourceMap([{...row,sha256:'invalid'}]),/INVALID_REVIEWED_SOURCE_HASHES/);
});

test('fault projection rejects stale pins or ambiguous injection before compilation',()=>{
 const digest=value=>createHash('sha256').update(value).digest('hex');
 const source='Host.ts',before='anchor',addedLine='  injected();';
 for(const eol of ['\n','\r\n']){
  const bytes=Buffer.from(before+eol+'body'+eol);
  const fault={source,before,addedLine,originalSourceSha256:digest(bytes),
   privateFaultSha256:digest(before+eol+addedLine+eol+'body'+eol)};
  const declared=new Map([[source,fault.originalSourceSha256]]);
  verifyFaultProjection(fault,declared,()=>bytes);
  assert.throws(()=>verifyFaultProjection(fault,new Map(),()=>assert.fail('undeclared source read')),/ORIGINAL_FAULT_SOURCE_IDENTITY/);
  assert.throws(()=>verifyFaultProjection(fault,declared,()=>Buffer.from('changed')),/ORIGINAL_FAULT_SOURCE_IDENTITY/);
  assert.throws(()=>verifyFaultProjection({...fault,privateFaultSha256:'stale'},declared,()=>bytes),/PRIVATE_SOURCE_FAULT_IDENTITY/);
  const duplicate=Buffer.from(before+eol+before);
  const duplicateSha=digest(duplicate);
  assert.throws(()=>verifyFaultProjection({...fault,originalSourceSha256:duplicateSha},new Map([[source,duplicateSha]]),()=>duplicate),/SINGLE_REARM_FAULT_ANCHOR/);
 }
});
