import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {checkStructuredEvidence} from '../../ymcc_sim/global/runner.mjs';
import {inspectPcDirect,pcDirectOriginalCase,pcDirectScope} from './pc_dead_host_direct_loader.mjs';
import {inspectPcReturn,pcReturnRecordPath,readPcReturn} from './pc_return_receipt.mjs';

import {receiptSlot} from './receipt-slot.mjs';
const virtualRoot=path.join(path.parse(import.meta.dirname).root,'virtual-pc-fixture');
const assertions=['actual unknown endpoint topology keeps old return debt and forbids replacement Host',
 'dead-Host wake return proof names exact retired tuple and completion names actual new Host',
 'dead-Host wake case ends without target visibility or process ownership debt'];

function example(root=virtualRoot){
 const origin=(epoch,hostPid)=>({epoch,runId:`run-${epoch}`,transactionId:`txn-${epoch}`,hostPid,hostBirth:`1234${epoch}`,
  parentPid:10,parentBirth:'1233',persona:'dualsense-edge',targetId:'test-target',targetMayExist:true});
 const owners=[origin(1,101),origin(2,102)];
 const wire=({epoch,runId,persona,targetId},owner)=>({stage:'before-actual-wire-write',command:'PREPARE_TARGET',
  captureBasis:'real107-process-handle',caseSerial:27,request:{command:'PREPARE_TARGET',epoch,runId,persona,targetId,powerGeneration:100+epoch},
  disk:{loadState:1,win32Error:0,revision:epoch===1?2:5,origins:[owner]}});
 const prepare=owners.map(who=>wire(who,who));
 const recordPath=pcReturnRecordPath(root,{targetReturnObservations:prepare});
 const record=(phase,{transactionId,epoch,runId},revision,origins)=>({event:'input-host-target-return-record',
  detail:{recordPath,phase,originKey:transactionId,epoch,runId,revision,origins,reason:'controlled',ready:true,historyBindingMatched:true}});
 const wake=(stage,hostEpoch)=>({event:'input-host-wake-execution',detail:{stage,hostEpoch,powerGeneration:102,wakeSerial:8,armedAt:55,requestId:6}});
 const [first,second]=owners;
 const child=who=>({processId:who.hostPid,parentPid:who.parentPid,nativeObservedProcessExit:true,finalCleanupOk:true,hasController:false,hasContext:false});
 const row={name:pcDirectOriginalCase,onRequestId:6,retiredManagedReceipt:child(first),managedReceipt:child(second),
  nativeEvents:[record('target-reserved',first,2,1),wake('armed',0),record('target-settled',first,4,0),
   record('target-reserved',second,5,1),wake('complete',2),
   {event:'virtual-start-protection',detail:{action:'accepted',persona:'disabled',requestId:7}},
   {event:'input-host-stop-request',detail:{stopReason:'virtual-target-disabled',epoch:second.epoch,runId:second.runId,hostPid:second.hostPid}},
   record('target-settled',second,7,0)]};
 const raw={status:'PASS',normalProductMainExecuted:false,realDeviceIo:false,forbiddenIo:0,failures:[],checks:assertions.length,
  cases:[row],targetReturnObservations:prepare,assertionTrace:assertions.map((assertion,i)=>({assertion,case:row.name,checkIndex:i+1,passed:true}))};
 const terminal={schemaVersion:1,machineBinding:'fixture-machine',revision:7,obligations:[]};
 return {root,raw,recordPath,terminal,row,prepare};
}

const verify=({raw,recordPath,terminal})=>inspectPcReturn(raw,terminal,recordPath,{direct:true});
const deadlineAssertion='public PC unknown topology preserves the original return request and wake deadline';

function publicExample(){
 const x=example();
 x.row.name='WAKE/PC/wake-dead-host-public-ready-real-managed-pipe';
 for(const entry of x.raw.assertionTrace)entry.case=x.row.name;
 x.raw.assertionTrace.push({assertion:deadlineAssertion,case:x.row.name,checkIndex:++x.raw.checks,passed:true});
 x.row.jointPcPower={ready:{generation:102},wakeSerial:8,rescanArm:55};
 return x;
}
const verifyPublic=({raw,recordPath,terminal})=>inspectPcReturn(raw,terminal,recordPath);
test('PC public return refuses incomplete or contradictory green assertion traces',()=>{
 assert.equal(verifyPublic(publicExample()).checks.publicAssertionTraceComplete,true);
 for(const mutate of [trace=>trace.splice(1,1),trace=>{trace[1].passed=false;},
  trace=>{trace[1].checkIndex=1;},trace=>{trace[1].case=pcDirectOriginalCase;}]){
  const x=publicExample();
  mutate(x.raw.assertionTrace);
  const result=verifyPublic(x);
  assert.equal(result.checks.publicOriginalWakeDeadlineAssertion,true);
  assert.equal(result.checks.publicUnknownTopologyAssertion,true);
  assert.equal(result.checks.publicAssertionTraceComplete,false);
  assert.equal(result.passed,false);
 }
});
test('PC public return requires explicit simulation isolation',()=>{
 for(const [key,bad] of [['forbiddenIo',1],['normalProductMainExecuted',true],['realDeviceIo',true]]){
  const x=publicExample();
  x.raw[key]=bad;
  assert.equal(verifyPublic(x).checks.publicNativeAssertionsPassed,true);
  assert.equal(verifyPublic(x).passed,false);
  delete x.raw[key];
  assert.equal(verifyPublic(x).checks.publicSimulationIsolated,false);
  assert.equal(verifyPublic(x).passed,false);
 }
});
test('PC public return requires one passing original wake deadline assertion in the selected case',()=>{
 for(const mutate of [trace=>trace.pop(),trace=>trace.push({...trace.at(-1)}),
  trace=>{trace.at(-1).passed=false;},trace=>{trace.at(-1).case=pcDirectOriginalCase;}]){
  const x=publicExample();
  mutate(x.raw.assertionTrace);
  const result=verifyPublic(x);
  assert.equal(result.checks.publicUnknownTopologyAssertion,true);
  assert.equal(result.checks.publicOriginalWakeDeadlineAssertion,false);
  assert.equal(result.passed,false);
 }
});
test('PC public return requires the original unknown topology assertion even if the native summary is green',()=>{
 for(const trace of [[],[{assertion:assertions[0],passed:false}],Array(2).fill({assertion:assertions[0],passed:true}),
  [{assertion:assertions[0],passed:true,case:pcDirectOriginalCase}]]){
  const x=publicExample();
  x.raw.assertionTrace=trace;
  const result=verifyPublic(x);
  assert.equal(result.checks.publicNativeAssertionsPassed,true);
  assert.equal(result.checks.publicUnknownTopologyAssertion,false);
  assert.equal(result.passed,false);
 }
});
test('PC public return cannot pass a failed native scenario with a settled ledger',()=>{
 const x=publicExample();
 x.raw.status='FAIL';
 x.raw.failures=[{assertion:'unknown topology must retain return debt'}];
 const result=verifyPublic(x);
 assert.equal(result.checks.oldSettledBeforeReplacement,true);
 assert.equal(result.checks.privateStoreEmptyAtOff,true);
 assert.equal(result.checks.publicNativeAssertionsPassed,false);
 assert.equal(result.passed,false);
});
test('PC public return rejects missing replacement PREPARE even with an empty OFF ledger',()=>{
 const x=publicExample();
 assert.equal(verifyPublic(x).passed,true);
 x.prepare.pop();
 const result=verifyPublic(x);
 assert.equal(result.checks.twoPrivatePrepares,false);
 assert.equal(result.checks.privateStoreEmptyAtOff,true);
 assert.equal(result.passed,false);
});
test('PC public return rejects a second arm for the same request in another power generation',()=>{
 const x=publicExample(),stale=structuredClone(x.row.nativeEvents[1]);
 stale.detail.powerGeneration--;
 x.row.nativeEvents.splice(1,0,stale);
 const result=inspectPcReturn(x.raw,x.terminal,x.recordPath);
 assert.equal(result.checks.exactCurrentWakeCompletion,false);
 assert.equal(result.passed,false);
});
test('PC public return rejects a wake armed only after replacement reservation',()=>{
 const x=publicExample();
 assert.equal(verifyPublic(x).passed,true);
 const events=x.row.nativeEvents;
 const [arm]=events.splice(1,1);
 events.splice(3,0,arm);
 const view=verifyPublic(x);
 assert.equal(view.checks.exactCurrentWakeCompletion,true);
 assert.equal(view.checks.oldSettledBeforeReplacement,true);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.publicWakeArmedBeforeReplacement,false);
 assert.equal(view.passed,false);
});
test('PC public return rejects a recycled parent PID despite an empty ledger',()=>{
 const x=publicExample();
 assert.equal(verifyPublic(x).passed,true);
 x.prepare[1].disk.origins[0].parentBirth='1235';
 const result=verifyPublic(x);
 assert.equal(result.checks.privateStoreEmptyAtOff,true);
 assert.equal(result.checks.exactDistinctOwners,false);
 assert.equal(result.passed,false);
});
test('PC public return rejects an older OFF request despite an empty ledger',()=>{
 const x=publicExample();
 assert.equal(verifyPublic(x).passed,true);
 x.row.nativeEvents.find(event=>event.event==='virtual-start-protection').detail.requestId=x.row.onRequestId-1;
 const result=verifyPublic(x);
 assert.equal(result.checks.privateStoreEmptyAtOff,true);
 assert.equal(result.checks.publicOffOrder,false);
 assert.equal(result.passed,false);
});
for(const [index,receipt] of [[0,'retiredManagedReceipt'],[1,'managedReceipt']]){
 test(`PC public return rejects the parent PID as the Host in PREPARE ${index+1}`,()=>{
  const x=publicExample(),origin=x.prepare[index].disk.origins[0];
  origin.hostPid=x.row[receipt].processId=origin.parentPid;
  if(index===1)x.row.nativeEvents.find(e=>e.event==='input-host-stop-request').detail.hostPid=origin.parentPid;
  const view=verifyPublic(x);
  assert.equal(view.checks.twoPrivatePrepares,true);
  assert.equal(view.checks.privateStoreEmptyAtOff,true);
  assert.equal(view.checks.exactDistinctOwners,false);
  assert.equal(view.passed,false);
 });
}
test('PC public return preserves failed wake and OFF diagnostics with a malformed nonempty ledger',()=>{
 const x=publicExample();
 x.row.nativeEvents.splice(4,1);
 x.terminal.obligations.push(null);
 const view=verifyPublic(x);
 assert.equal(view.checks.exactCurrentWakeCompletion,false);
 assert.equal(view.remainingAtOff,1);
 assert.equal(view.checks.privateStoreEmptyAtOff,false);
 assert.equal(view.passed,false);
});
test('PC public return rejects a duplicate replacement reservation at another revision',()=>{
 const x=publicExample(),duplicate=structuredClone(x.row.nativeEvents[3]);
 duplicate.detail.revision++;
 x.row.nativeEvents.splice(4,0,duplicate);
 const view=verifyPublic(x);
 assert.equal(view.checks.oldSettledBeforeReplacement,false);
 assert.equal(view.passed,false);
});
test('PC public return rejects old debt on disk despite successful settlement logs',()=>{
 const x=publicExample(),old=x.prepare[0].disk.origins[0];
 assert.equal(verifyPublic(x).passed,true);
 x.prepare[1].disk.origins.push(old);
 x.terminal.obligations.push({origin:{...old,
  host:{pid:old.hostPid,creationTime:old.hostBirth},parent:{pid:old.parentPid,creationTime:old.parentBirth}}});
 const view=verifyPublic(x);
 assert.equal(view.checks.oldSettledBeforeReplacement,true);
 assert.equal(view.checks.replacementSettledAtOff,true);
 assert.equal(view.checks.exactCurrentWakeCompletion,true);
 assert.equal(view.oldAtReplacementPrepare,true);
 assert.equal(view.oldAtOff,true);
 assert.equal(view.checks.exclusivePrepare,false);
 assert.equal(view.checks.privateStoreEmptyAtOff,false);
 assert.equal(view.passed,false);
});
test('PC public return refuses duplicate replacement settlement outside the reservation revision',()=>{
 const x=publicExample(),duplicate=structuredClone(x.row.nativeEvents.at(-1));
 duplicate.detail.revision=x.prepare[1].disk.revision;
 x.row.nativeEvents.push(duplicate);
 const view=verifyPublic(x);
 assert.equal(view.checks.oldSettledBeforeReplacement,true);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.replacementSettledAtOff,false);
 assert.equal(view.passed,false);
});
for(const [name,event,detail] of [
 ['Host restart','input-host-started',{epoch:3}],
 ['Host process creation without successful startup','input-host-primary-thread-retirement',{phase:'created',epoch:3,handleClosed:true}],
 ['target reservation','input-host-target-return-record',{phase:'target-reserved'}],
 ['wake retry','input-host-wake-execution',{stage:'start-attempt',requestId:6}],
 ['wake recreate','input-host-wake-execution',{stage:'recreate-attempt',requestId:6}],
 ['wake rearm','input-host-wake-execution',{stage:'armed',requestId:6}],
 ['wake completion','input-host-wake-execution',{stage:'complete',requestId:6}],
])test(`PC public return rejects a late ${name} after OFF despite an empty ledger`,()=>{
 const x=publicExample();
 x.row.nativeEvents.push({event,detail});
 const view=verifyPublic(x);
 assert.equal(view.checks.publicOffOrder,true);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.noPublicRestartAfterOff,false);
 assert.equal(view.publicOff.lateStarts,1);
 assert.equal(view.passed,false);
});
test('PC public return allows an explicitly blocked start after OFF',()=>{
 const x=publicExample();
 x.row.nativeEvents.push({event:'input-host-start-blocked',detail:{reason:'input-module-update-pending',newHostCreated:false}});
 const view=verifyPublic(x);
 assert.equal(view.checks.noPublicRestartAfterOff,true);
 assert.equal(view.publicOff.lateStarts,0);
 assert.equal(view.passed,true);
});
test('PC public return rejects an OFF stop for the wrong Host despite an empty ledger',()=>{
 const x=publicExample();
 const stop=x.row.nativeEvents.find(row=>row.event==='input-host-stop-request');
 stop.detail.hostPid++;
 const view=verifyPublic(x);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.noPublicRestartAfterOff,true);
 assert.equal(view.checks.publicOffOrder,false);
 assert.equal(view.passed,false);
});
test('PC public return accepts one current completion and ignores a different request',()=>{
 const x=publicExample(),other=structuredClone(x.row.nativeEvents[4]);
 other.detail.requestId--;
 x.row.nativeEvents.splice(4,0,other);
 assert(verifyPublic(x).passed);
});
test('PC public return refuses a second completion for the same request in a stale generation',()=>{
 const x=publicExample(),stale=structuredClone(x.row.nativeEvents[4]);
 stale.detail.powerGeneration--;
 x.row.nativeEvents.push(stale);
 const view=verifyPublic(x);
 assert.equal(view.checks.exactCurrentWakeCompletion,false);
 assert.equal(view.passed,false);
});
test('PC public return refuses completion when the real replacement PREPARE names another generation',()=>{
 const x=publicExample();
 x.prepare[1].request.powerGeneration--;
 const view=verifyPublic(x);
 assert.equal(view.checks.exactCurrentWakeCompletion,false);
 assert.equal(view.passed,false);
});

for(const [label,destination] of [['before replacement reservation',3],['after replacement settlement',7]]){
 test(`PC public return refuses completion ${label}`,()=>{
  const x=publicExample(),events=x.row.nativeEvents;
  const [completion]=events.splice(4,1);
  events.splice(destination,0,completion);
  const view=verifyPublic(x);
  assert.equal(view.checks.oldSettledBeforeReplacement,true);
  assert.equal(view.checks.replacementSettledAtOff,true);
  assert.equal(view.passed,false);
  assert.equal(view.checks.wakeCompletionWithinReplacement,false);
 });
}

test('PC public return refuses old settlement that still leaves an obligation before replacement',()=>{
 const x=publicExample();
 x.row.nativeEvents[2].detail.origins=1;
 const view=verifyPublic(x);
 assert.equal(view.checks.exclusivePrepare,true);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.oldSettledBeforeReplacement,false);
 assert.equal(view.passed,false);
});

test('PC public return refuses old settlement observed after replacement reservation',()=>{
 const x=publicExample();
 const events=x.row.nativeEvents;
 [events[2],events[3]]=[events[3],events[2]];
 const view=verifyPublic(x);
 assert.equal(view.checks.exclusivePrepare,true);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.oldSettledBeforeReplacement,false);
 assert.equal(view.passed,false);
});

test('PC public return refuses a duplicate old settlement after replacement reservation',()=>{
 const x=publicExample(),duplicate=structuredClone(x.row.nativeEvents[2]);
 duplicate.detail.revision=x.row.nativeEvents[3].detail.revision+1;
 x.row.nativeEvents.push(duplicate);
 const view=verifyPublic(x);
 assert.equal(view.checks.oldSettledBeforeReplacement,false);
 assert.equal(view.passed,false);
});

test('PC public return refuses multiple settlements for the same replacement even when one matches disk',()=>{
 const x=publicExample(),duplicate=structuredClone(x.row.nativeEvents.at(-1));
 duplicate.detail.revision++;
 x.row.nativeEvents.push(duplicate);
 const view=verifyPublic(x);
 assert.equal(view.checks.privateStoreEmptyAtOff,true);
 assert.equal(view.checks.replacementSettledAtOff,false);
 assert.equal(view.passed,false);
});

for(const [label,change] of [
 ['no accepted OFF',events=>events[5].detail.action='rejected'],
 ['Stop aimed at the retired Host',events=>Object.assign(events[6].detail,{epoch:1,runId:'run-1',hostPid:101})],
 ['settlement before the replacement Stop',events=>[events[6],events[7]]=[events[7],events[6]]],
]){
 test('PC public return rejects an empty ledger with '+label,()=>{
  const x=publicExample();change(x.row.nativeEvents);
  const view=verifyPublic(x);
  assert.equal(view.checks.privateStoreEmptyAtOff,true);
  assert.equal(view.checks.replacementSettledAtOff,true);
  assert.equal(view.checks.wakeCompletionWithinReplacement,true);
  assert.equal(view.checks.publicOffOrder,false);
  assert.equal(view.passed,false);
 });
}

test('PC public return reports all three failures in the incomplete wake handoff',()=>{
 const fixture=publicExample();
 fixture.row.nativeEvents.splice(4,1); // Current wake never completes.
 fixture.row.nativeEvents.splice(2,1); // Old reservation never settles.
 fixture.prepare[1].disk.origins.push(fixture.prepare[0].disk.origins[0]);
 fixture.terminal.obligations.push({origin:{}});
 const view=verifyPublic(fixture);
 assert.equal(view.passed,false);
 for(const check of ['oldSettledBeforeReplacement','exclusivePrepare','exactCurrentWakeCompletion','privateStoreEmptyAtOff'])
  assert.equal(view.checks[check],false,check);
});

test('PC return binds the exact owners and derives a non-default case record',()=>{
 const fixture=example(),view=verify(fixture);
 assert.equal(fixture.recordPath,path.join(virtualRoot,'target-return-private','case-27','record.json'));
 assert.equal(view.passed,true);
 assert.deepEqual([view.oldOwner.hostPid,view.newOwner.hostPid,view.oldAtReplacementPrepare,view.remainingAtOff],[101,102,false,0]);
 assert.deepEqual(view.wakeCompletion.observedCompletionEpochs,[2]);
 assert.deepEqual(view.directOff.positions,{reserveIndex:3,completionIndex:4,offIndex:5,stopIndex:6,settlementIndex:7});
});

for(const [title,changed,check] of [
 ['unsettled old target',x=>x.row.nativeEvents.splice(2,1),'oldSettledBeforeReplacement'],
 ['replacement before settlement',x=>x.row.nativeEvents[2].detail.revision=5,'oldSettledBeforeReplacement'],
 ['second origin still present',x=>x.prepare[1].disk.origins.push(x.prepare[0].disk.origins[0]),'exclusivePrepare'],
 ['mismatched old process identity',x=>x.prepare[0].disk.origins[0].hostPid++,'exclusivePrepare'],
 ['settlement attributed to another transaction',x=>x.row.nativeEvents[2].detail.originKey='foreign','oldSettledBeforeReplacement'],
 ['completion for retired Host',x=>x.row.nativeEvents[4].detail.hostEpoch=1,'exactCurrentWakeCompletion'],
 ['duplicated completion',x=>x.row.nativeEvents.push(x.row.nativeEvents[4]),'exactCurrentWakeCompletion'],
 ['duplicate from another power generation',x=>{const duplicate=structuredClone(x.row.nativeEvents[4]);duplicate.detail.powerGeneration--;x.row.nativeEvents.push(duplicate);},'exactCurrentWakeCompletion'],
 ['completion mismatches the prepared generation',x=>x.prepare[1].request.powerGeneration++,'exactCurrentWakeCompletion'],
 ['ledger from another run',x=>x.recordPath=path.join(virtualRoot,'foreign','record.json'),'oldSettledBeforeReplacement'],
 ['terminal still owes one target',x=>x.terminal.obligations.push({origin:{}}),'privateStoreEmptyAtOff'],
 ['terminal revision from another settlement',x=>x.terminal.revision++,'replacementSettledAtOff'],
 ['old settlement logged after replacement reserve',x=>{const events=x.row.nativeEvents;[events[2],events[3]]=[events[3],events[2]];},'oldSettledBeforeReplacement'],
 ['completion moved after OFF',x=>{const events=x.row.nativeEvents;[events[4],events[5]]=[events[5],events[4]];},'directOffOrder'],
 ['a late new Host',x=>x.row.nativeEvents.push({event:'input-host-started',detail:{epoch:3}}),'noDirectRestartAfterOff'],
 ['a late target reservation',x=>x.row.nativeEvents.push(x.row.nativeEvents[3]),'noDirectRestartAfterOff'],
 ['a late wake attempt',x=>x.row.nativeEvents.push({event:'input-host-wake-execution',detail:{stage:'start-attempt'}}),'noDirectRestartAfterOff'],
 ['missing OFF admission',x=>x.row.nativeEvents.splice(5,1),'directOffOrder'],
 ['OFF stop request for another process',x=>x.row.nativeEvents[6].detail.hostPid++,'directOffOrder'],
 ['replacement settles before the OFF stop request',x=>{const events=x.row.nativeEvents;[events[6],events[7]]=[events[7],events[6]];},'directOffOrder'],
])test(`PC return rejects ${title}`,()=>{
 const fixture=example();changed(fixture);
 const view=verify(fixture);
 assert.equal(view.passed,false);assert.equal(view.checks[check],false);
});

test('PC return requires exactly two PREPAREs bound to one numeric case serial',()=>{
 for(const change of [x=>x.prepare[1].caseSerial++,x=>x.prepare.pop(),x=>x.prepare[1].caseSerial='../case-27',
  x=>x.prepare.push(structuredClone(x.prepare[1]))]){
  const fixture=example();change(fixture);
  assert.throws(()=>pcReturnRecordPath(fixture.root,fixture.raw),/PC_RETURN_TWO_BOUND_PREPARES_REQUIRED/);
 }
});

test('receipt slot refuses reuse and paths outside its own leaf',()=>{
 const {root,create,check}=receiptSlot('pc-return-record');
 try{
  assert.throws(()=>receiptSlot('pc-return-record'),{code:'EEXIST'});
  assert.throws(()=>create(path.dirname(root)),{code:'ERR_ASSERTION'});
  assert.deepEqual(fs.readdirSync(root),[]);
 }finally{check();fs.rmdirSync(root);}
});

function withPcReturnRecord(t,action){
 const {root,create,check}=receiptSlot('pc-return-record');
 const fixture=example(root),ledger=path.dirname(fixture.recordPath),privateDir=path.dirname(ledger);
 t.after(()=>{
  check();
  if(fs.existsSync(fixture.recordPath))fs.unlinkSync(fixture.recordPath);
  fs.rmdirSync(ledger);fs.rmdirSync(privateDir);fs.rmdirSync(root);
 });
 create(privateDir);create(ledger);
 action(fixture);
}

test('PC return record admits exactly the native ledger limit',t=>withPcReturnRecord(t,({root,raw,terminal,recordPath})=>{
 const json=JSON.stringify(terminal),limit=64*1024;
 fs.writeFileSync(recordPath,json.padEnd(limit),{flag:'wx'});
 const checked=readPcReturn(root,raw,{direct:true});
 assert.equal(checked.durable.passed,true);assert.equal(checked.record.bytes,limit);
 fs.appendFileSync(recordPath,' ');
 assert.throws(()=>readPcReturn(root,raw,{direct:true}),/PC_RETURN_RECORD_SIZE_INVALID/);
}));

test('PC return record rejects growth during read without consuming the enlarged record',t=>withPcReturnRecord(t,({root,raw,terminal,recordPath})=>{
 const original=Buffer.from(JSON.stringify(terminal)), whole=fs.readFileSync, read=fs.readSync;
 let growth=0,bytes=0,activeFd=null;
 const enlarge=()=>{if(!growth++){fs.appendFileSync(recordPath,Buffer.alloc(64*1024+512,32));}};
 fs.writeFileSync(recordPath,original,{flag:'wx'});
 t.mock.method(fs,'readFileSync',(file,...args)=>{
  if(file!==recordPath)return whole(file,...args);
  enlarge();const data=whole(file,...args);bytes+=data.length;return data;
 });
 t.mock.method(fs,'readSync',(fd,...args)=>{
  activeFd=fd;enlarge();const count=read(fd,...args);bytes+=count;return count;
 });
 assert.throws(()=>readPcReturn(root,raw,{direct:true}),/PC_RETURN_RECORD_SIZE_CHANGED/);
 assert(growth>0);assert.equal(bytes,original.length+1,'private receipt read must stop at the original length plus one');
 assert.throws(()=>fs.fstatSync(activeFd),{code:'EBADF'});
}));

test('PC return record refuses a same-length in-place rewrite during read',t=>withPcReturnRecord(t,({root,raw,terminal,recordPath})=>{
 const original=Buffer.from(JSON.stringify(terminal)), whole=fs.readFileSync, read=fs.readSync;
 let changed=false;
 const replace=()=>{
  if(changed)return;
  changed=true;
  fs.writeFileSync(recordPath,JSON.stringify({...terminal,revision:8}));
  fs.utimesSync(recordPath,1000000000,1000000000);
 };
 fs.writeFileSync(recordPath,original,{flag:'wx'});
 t.mock.method(fs,'readFileSync',(file,...args)=>{if(file===recordPath)replace();return whole(file,...args);});
 t.mock.method(fs,'readSync',(fd,...args)=>{replace();return read(fd,...args);});
 assert.throws(()=>readPcReturn(root,raw,{direct:true}),/PC_RETURN_RECORD_IDENTITY_CHANGED/);
 assert(changed);assert.equal(fs.statSync(recordPath).size,original.length);
}));

test('PC direct consumer requires both producer acceptance and the private OFF record',async t=>{
 const {root,create,check}=receiptSlot('pc-return-control');
 const fixture=example(root),{raw,recordPath,terminal}=fixture,ledger=path.dirname(recordPath),privateDir=path.dirname(ledger);
 const observer=path.join(root,'observer.json');
 let ownedFile=false,ownedObserver=false;
 try{
  create(privateDir);create(ledger);
  const producer={status:'PASS',requestedModes:['full-pipe-core'],results:[{result:raw,exitCode:0,originalModeTimeoutMs:90000,timedOut:false}]};
  const observe=()=>inspectPcDirect(producer,raw,root,pcDirectScope());
  assert.deepEqual([observe().status,observe().passed],['FAIL',false]);
  fs.writeFileSync(recordPath,JSON.stringify(terminal),{flag:'wx'});ownedFile=true;
  assert.match(observe().problem,/PC_DIRECT_LATE_WAKE_CHECK_REQUIRED/);
  raw.assertionTrace.push({assertion:'same-power wake delivered after PC OFF return cannot reopen owned output',
   case:fixture.row.name,checkIndex:++raw.checks,passed:true});
  const late=structuredClone(fixture.row.nativeEvents[1]);late.detail.stage='retired';
  late.detail.reason='duplicate-power-notification-from-retired-player';
  const firstEventIndex=fixture.row.nativeEvents.length;
  fixture.row.lateWakeAfterReturn={firstEventIndex:firstEventIndex-1,powerGeneration:late.detail.powerGeneration};
  fixture.row.nativeEvents.push(late);
  assert.match(observe().problem,/PC_DIRECT_LATE_WAKE_AFTER_RETURN_REQUIRED/);
  fixture.row.lateWakeAfterReturn.firstEventIndex=firstEventIndex;
  ++late.detail.wakeSerial;
  assert.match(observe().problem,/PC_DIRECT_LATE_WAKE_DECISION_REQUIRED/);
  --late.detail.wakeSerial;
  const accepted=observe();assert.deepEqual([accepted.status,accepted.passed],['PASS_DIRECT_ORIGINAL_ONLY',true]);
  for(const [name,replacement] of [
   ['the original player still owns the wake',{stage:'duplicate',reason:'original-deadlines-retained'}],
   ['a different retirement reason',{stage:'retired',reason:'original-wake-budget-expired'}],
   ['the right decision exists but is not bound to the recorded dispatch',null],
  ])await t.test(`PC direct refuses ${name}`,()=>{
   const events=fixture.row.nativeEvents;
   const injected=replacement?{...late,detail:{...late.detail,...replacement}}:{event:'unrelated-observation',detail:{}};
   events.splice(firstEventIndex,replacement?1:0,injected);
   try{const bad=observe();assert.equal(bad.passed,false);assert.match(bad.problem,/PC_DIRECT_LATE_WAKE_DECISION_REQUIRED/);}
   finally{events.splice(firstEventIndex,1,...(replacement?[late]:[]));}
  });
  fs.writeFileSync(observer,JSON.stringify(accepted),{flag:'wx'});ownedObserver=true;
  assert.equal(checkStructuredEvidence(root,{resultFiles:['observer.json']},root).failed,false);
  assert.equal(readPcReturn(root,raw,{direct:true}).record.path,recordPath);
  producer.status='FAIL';
  const rejected=observe();
  assert.deepEqual([rejected.status,rejected.passed],['FAIL',false]);assert.match(rejected.problem,/PC_DIRECT_PRODUCER_NOT_ACCEPTED/);
  assert.equal(rejected.durableReturn.passed,true);
 }finally{
  check();
  if(ownedObserver)fs.unlinkSync(observer);
  if(ownedFile)fs.unlinkSync(recordPath);
  if(fs.existsSync(ledger))fs.rmdirSync(ledger);
  if(fs.existsSync(privateDir))fs.rmdirSync(privateDir);
  fs.rmdirSync(root);
 }
});
