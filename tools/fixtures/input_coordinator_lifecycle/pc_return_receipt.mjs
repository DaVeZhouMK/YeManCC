import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';

const ownerFields=['epoch','runId','transactionId','hostPid','hostBirth','parentPid','parentBirth','persona','targetId'];
const owner=row=>Object.fromEntries(ownerFields.map(key=>[key,row[key]]));
const durableOwner=row=>owner({...row,hostPid:row.host?.pid,hostBirth:row.host?.creationTime,
 parentPid:row.parent?.pid,parentBirth:row.parent?.creationTime});
const positiveId=n=>Number.isSafeInteger(n)&&n>0;
const timeIdentity=value=>typeof value==='string'&&/^[1-9]\d+$/.test(value);
const validOwner=row=>positiveId(row.epoch)&&positiveId(row.hostPid)&&positiveId(row.parentPid)&&row.hostPid!==row.parentPid&&
 timeIdentity(row.hostBirth)&&timeIdentity(row.parentBirth)&&
 ['runId','transactionId','persona','targetId'].every(key=>typeof row[key]==='string'&&row[key].length>0);

function privatePrepares(raw){
 const prepares=raw.targetReturnObservations.filter(item=>item.stage==='before-actual-wire-write'&&item.command==='PREPARE_TARGET');
 return prepares.length===2&&prepares.every(item=>item.captureBasis==='real107-process-handle'&&
  item.request?.command==='PREPARE_TARGET'&&item.disk?.loadState===1&&item.disk.win32Error===0&&
  positiveId(item.caseSerial)&&positiveId(item.disk.revision)&&Array.isArray(item.disk.origins))&&
  prepares[0].caseSerial===prepares[1].caseSerial&&prepares[0].disk.revision<prepares[1].disk.revision?prepares:null;
}

export function pcReturnRecordPath(coreRoot,raw){
 assert(path.isAbsolute(coreRoot),'PC_RETURN_ABSOLUTE_CORE_ROOT_REQUIRED');
 const prepares=privatePrepares(raw);
 assert(prepares,'PC_RETURN_TWO_BOUND_PREPARES_REQUIRED');
 return path.resolve(coreRoot,'target-return-private',`case-${prepares[0].caseSerial}`,'record.json');
}

// Windows path stats may omit the volume id that fstat reports.
const sameRecord=(before,after,pathToHandle=false)=>after.isFile()&&['ino','size','mtimeNs','ctimeNs'].every(key=>before[key]===after[key])&&
 (before.dev===after.dev||(pathToHandle&&process.platform==='win32'&&before.dev===0n));

export function readPcReturn(coreRoot,raw,{direct=false}={}){
 const recordPath=pcReturnRecordPath(coreRoot,raw);
 const stat=fs.lstatSync(recordPath,{bigint:true});
 assert(stat.isFile()&&path.relative(recordPath,fs.realpathSync.native(recordPath))==='', 'PC_RETURN_PLAIN_PRIVATE_RECORD_REQUIRED');
 // Match the native private ledger's read bound.
 assert(stat.size>0n&&stat.size<=64n*1024n,'PC_RETURN_RECORD_SIZE_INVALID');
 const fd=fs.openSync(recordPath,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
 let bytes;
 try{
  const opened=fs.fstatSync(fd,{bigint:true});
  assert(sameRecord(stat,opened,true),'PC_RETURN_RECORD_IDENTITY_CHANGED');
  const length=Number(stat.size),buffer=Buffer.allocUnsafe(length+1);
  let consumed=0;
  while(consumed<buffer.length){
   const count=fs.readSync(fd,buffer,consumed,buffer.length-consumed,consumed);
   if(count===0)break;
   consumed+=count;
  }
  assert.equal(consumed,length,'PC_RETURN_RECORD_SIZE_CHANGED');
  assert(sameRecord(opened,fs.fstatSync(fd,{bigint:true}))&&sameRecord(stat,fs.lstatSync(recordPath,{bigint:true}))&&
   path.relative(recordPath,fs.realpathSync.native(recordPath))==='','PC_RETURN_RECORD_IDENTITY_CHANGED');
  bytes=buffer.subarray(0,consumed);
 }finally{fs.closeSync(fd);}
 return {record:{path:recordPath,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},
  durable:inspectPcReturn(raw,JSON.parse(bytes),recordPath,{direct})};
}

function inspectWakeCompletion(row,replacement,direct){
 const power=row.jointPcPower;
 const events=row.nativeEvents.flatMap((item,index)=>item.event==='input-host-wake-execution'&&item.detail?
  [{index,detail:item.detail}]:[]);
 const forRequest=events.filter(x=>x.detail.requestId===row.onRequestId);
 const requestArms=forRequest.filter(x=>x.detail.stage==='armed');
 const directArm=direct&&requestArms.length===1?requestArms[0].detail:null;
 const expected={powerGeneration:direct?directArm?.powerGeneration:power?.ready?.generation,wakeSerial:direct?directArm?.wakeSerial:power?.wakeSerial,
  armedAt:direct?directArm?.armedAt:power?.rescanArm,requestId:row.onRequestId};
 const valid=Object.values(expected).every(positiveId);
 const sameWake=item=>Object.entries(expected).every(([key,value])=>item.detail[key]===value);
 const armed=valid?events.filter(item=>item.detail.stage==='armed'&&sameWake(item)):[];
 const completed=valid?events.filter(item=>item.detail.stage==='complete'&&sameWake(item)):[];
 return {armIndex:armed.length===1?armed[0].index:null,completionIndex:completed.length===1?completed[0].index:null,
  expected,arms:armed.length,completions:completed.length,replacementEpoch:replacement?.epoch??null,
  observedCompletionEpochs:completed.map(item=>item.detail.hostEpoch),passed:Boolean(replacement&&requestArms.length===1&&armed.length===1&&
   completed.length===1&&forRequest.filter(x=>x.detail.stage==='complete').length===1&&
   completed[0].index>armed[0].index&&completed[0].detail.hostEpoch===replacement.epoch)};
}

function inspectOff(row,replacement,reserveIndex,settlementIndex,completionIndex){
 const oneIndex=test=>{
  let found=null;
  for(const [index,event] of row.nativeEvents.entries())if(test(event)){
   if(found!==null)return null;
   found=index;
  }
  return found;
 };
 const offIndex=oneIndex(({event,detail:d})=>event==='virtual-start-protection'&&d?.action==='accepted'&&
  d.persona==='disabled'&&positiveId(d.requestId)&&positiveId(row.onRequestId)&&d.requestId>row.onRequestId);
 const stopIndex=replacement?oneIndex(({event,detail:d})=>event==='input-host-stop-request'&&
  d?.stopReason==='virtual-target-disabled'&&d.epoch===replacement.epoch&&d.runId===replacement.runId&&d.hostPid===replacement.hostPid):null;
 const indices=[reserveIndex,completionIndex,offIndex,stopIndex,settlementIndex];
 const ordered=indices.every((index,i)=>Number.isSafeInteger(index)&&(!i||index>indices[i-1]));
 const afterOff=offIndex===null?[]:row.nativeEvents.slice(offIndex+1);
 const lateStarts=afterOff.filter(({event,detail:d})=>event==='input-host-started'||
  (event==='input-host-primary-thread-retirement'&&d?.phase==='created')||
  (event==='input-host-target-return-record'&&d?.phase==='target-reserved')||
  (event==='input-host-wake-execution'&&['armed','start-attempt','recreate-attempt','complete'].includes(d?.stage)));
 return {ordered,noRestart:offIndex!==null&&lateStarts.length===0,
  positions:{reserveIndex,completionIndex,offIndex,stopIndex,settlementIndex},lateStarts:lateStarts.length};
}

export function inspectPcReturn(raw,terminal,recordPath,{direct=false}={}){
 assert(raw.cases.length===1&&raw.cases[0].name===`WAKE/PC/wake-dead-host${direct?'':'-public-ready'}-real-managed-pipe`);
 assert(path.isAbsolute(recordPath));
 const result={oldOwner:null,newOwner:null,oldAtReplacementPrepare:null,oldAtOff:null,remainingAtOff:null,
  priorSettlement:false,replacementSettlement:false,checks:{}};
 const checks=result.checks;
 const [row]=raw.cases;
 const oldChild=row.retiredManagedReceipt,replacementChild=row.managedReceipt;
 const prepares=privatePrepares(raw);
 let reserveIndex=null,settlementIndex=null;
 checks.twoPrivatePrepares=Boolean(prepares);
 if(prepares){
  const [first,second]=prepares;
  const matches=(frame,child)=>frame.disk.origins.filter(item=>item.targetMayExist===true&&
   item.epoch===frame.request.epoch&&item.runId===frame.request.runId&&item.persona===frame.request.persona&&
   item.targetId===frame.request.targetId&&item.hostPid===child?.processId&&item.parentPid===child?.parentPid);
  const retired=matches(first,oldChild),replacement=matches(second,replacementChild);
  if(retired.length===1&&validOwner(retired[0]))result.oldOwner=owner(retired[0]);
  if(replacement.length===1&&validOwner(replacement[0]))result.newOwner=owner(replacement[0]);
  const old=result.oldOwner,now=result.newOwner;
  checks.exactDistinctOwners=Boolean(old&&now&&old.epoch<now.epoch&&old.runId!==now.runId&&old.transactionId!==now.transactionId&&
   old.hostPid!==now.hostPid&&old.parentPid===now.parentPid&&old.parentBirth===now.parentBirth&&old.targetId===now.targetId);
  if(old){
   result.oldAtReplacementPrepare=second.disk.origins.some(item=>isDeepStrictEqual(owner(item),old));
  }
  // This scenario starts with a private empty store and expects a return, not an ownership transfer.
  checks.exclusivePrepare=checks.exactDistinctOwners&&first.disk.origins.length===1&&second.disk.origins.length===1;
  const timeline=row.nativeEvents.flatMap(({event,detail},index)=>event==='input-host-target-return-record'&&detail?.recordPath===recordPath?
   [{...detail,index}]:[]);
  const exact=(phase,who)=>timeline.filter(event=>event.phase===phase&&event.originKey===who.transactionId&&
    event.runId===who.runId&&event.epoch===who.epoch&&event.ready===true&&event.historyBindingMatched===true&&positiveId(event.revision));
  const settled=(who,after,before)=>exact('target-settled',who).filter(event=>event.revision>after&&event.revision<before&&
    typeof event.reason==='string'&&event.reason.length>0);
  if(checks.exactDistinctOwners){
   const prior=settled(old,first.disk.revision,second.disk.revision);
   const reservation=(frame,who)=>exact('target-reserved',who).filter(event=>event.revision===frame.disk.revision&&event.origins===1);
   const before=reservation(first,old),after=reservation(second,now);
   const reservationsBound=before.length===1&&after.length===1&&
    exact('target-reserved',old).length===1&&exact('target-reserved',now).length===1;
   result.priorSettlement=prior.length===1&&exact('target-settled',old).length===1&&prior[0].origins===0&&reservationsBound&&
    before[0].index<prior[0].index&&prior[0].index<after[0].index;
   const finish=settled(now,second.disk.revision,Infinity);
   result.replacementSettlement=finish.length===1&&exact('target-settled',now).length===1&&
    finish[0].origins===0&&finish[0].revision===terminal?.revision;
   if(after.length===1)reserveIndex=after[0].index;
   if(result.replacementSettlement)settlementIndex=finish[0].index;
   if(direct){
    checks.exclusivePrepare=checks.exclusivePrepare&&reservationsBound;
    result.priorSettlement=result.priorSettlement&&checks.exclusivePrepare;
   }
  }
 }
 checks.oldSettledBeforeReplacement=result.priorSettlement;
 const {armIndex,completionIndex,...wakeCompletion}=inspectWakeCompletion(row,result.newOwner,direct);
 result.wakeCompletion=wakeCompletion;
 checks.exactCurrentWakeCompletion=result.wakeCompletion.passed&&
  result.wakeCompletion.expected.powerGeneration===prepares?.[1].request.powerGeneration;
 checks.wakeCompletionWithinReplacement=[reserveIndex,completionIndex,settlementIndex].every(Number.isSafeInteger)&&
  reserveIndex<completionIndex&&completionIndex<settlementIndex;
 checks.finalRecordReadable=Boolean(terminal?.schemaVersion===1&&terminal.machineBinding==='fixture-machine'&&
  positiveId(terminal.revision)&&Array.isArray(terminal.obligations));
 if(checks.finalRecordReadable){
  result.remainingAtOff=terminal.obligations.length;
  if(result.oldOwner)result.oldAtOff=terminal.obligations.some(item=>isDeepStrictEqual(durableOwner(item?.origin??{}),result.oldOwner));
 }
 checks.privateStoreEmptyAtOff=checks.finalRecordReadable&&result.remainingAtOff===0;
 checks.replacementSettledAtOff=result.replacementSettlement;
 const off=inspectOff(row,result.newOwner,reserveIndex,settlementIndex,completionIndex);
 if(direct){
  result.directOff=off;
  checks.directOffOrder=result.directOff.ordered;
  checks.noDirectRestartAfterOff=result.directOff.noRestart;
 }else{
  checks.publicNativeAssertionsPassed=raw.status==='PASS'&&Array.isArray(raw.failures)&&raw.failures.length===0;
  checks.publicAssertionTraceComplete=positiveId(raw.checks)&&Array.isArray(raw.assertionTrace)&&
   raw.assertionTrace.length===raw.checks&&raw.assertionTrace.every((entry,index)=>entry?.checkIndex===index+1&&
    entry.case===row.name&&entry.passed===true&&typeof entry.assertion==='string'&&entry.assertion.length>0);
  checks.publicSimulationIsolated=raw.forbiddenIo===0&&raw.normalProductMainExecuted===false&&raw.realDeviceIo===false;
  const unknownChecks=Array.isArray(raw.assertionTrace)?raw.assertionTrace.filter(entry=>
   entry?.assertion==='actual unknown endpoint topology keeps old return debt and forbids replacement Host'):[];
  checks.publicUnknownTopologyAssertion=unknownChecks.length===1&&unknownChecks[0].passed===true&&unknownChecks[0].case===row.name;
  const deadlineChecks=Array.isArray(raw.assertionTrace)?raw.assertionTrace.filter(entry=>
   entry?.assertion==='public PC unknown topology preserves the original return request and wake deadline'):[];
  checks.publicOriginalWakeDeadlineAssertion=deadlineChecks.length===1&&deadlineChecks[0].passed===true&&deadlineChecks[0].case===row.name;
  checks.publicWakeArmedBeforeReplacement=Number.isSafeInteger(armIndex)&&Number.isSafeInteger(reserveIndex)&&armIndex<reserveIndex;
  result.publicOff=off;
  checks.publicOffOrder=off.ordered;
  checks.noPublicRestartAfterOff=off.noRestart;
 }
 return {...result,passed:Object.values(checks).every(Boolean)};
}
