import assert from 'node:assert/strict';

export function projectWin4Replay(extract, runtime, cold, emit){
 const method=(symbol,signature)=>{
  const index=cold.indexOf(signature);
  assert(index>=0&&cold.indexOf(signature,index+1)===-1,`unique method: ${symbol}`);
  const code=extract('static '+cold.slice(index),symbol).code.slice(7);
  assert.equal(cold.slice(index,index+code.length),code);
  return {symbol,code};
 };
 const worker=extract(cold,'runWin5PsReclaim');
 const ports=[['claim::ProductionPort claimPort;','ReplayClaimPort claimPort;'],
  ['claim::Lease<claim::ProductionPort>','claim::Lease<ReplayClaimPort>'],
  ['reclaim::ProductionPort pnp;','ReplayPnpPort pnp;'],
  ['duty::pnpAbsence::verify(work.ids)','replayAbsence(work.ids)'],
  ['legacy::SystemLogPort history;','ReplayHistory history;'],['legacy::FixedZoneUtc utc;','ReplayUtc utc;'],
  ['duty::psOwnerEvidence::rootTransportMatches(binding,scope)','replayRootTransportMatches(binding,scope)'],
  ['duty::psOwnerEvidence::observe(binding,&scope)','replayOwnerObservation(binding,&scope)']];
 let bound=worker.code;
 for(const [original,port] of ports){assert.equal(bound.split(original).length,2,original);bound=bound.replace(original,port);}
 assert.equal(ports.reduceRight((code,[original,port])=>code.replace(port,original),bound),worker.code);
 emit('win4-replay-model.inc','model',[extract(runtime,'psColdReclaimModelSupported')]);
 emit('win4-replay-methods.inc','cold',[
  method('recordedNeptuneRoot','std::string recordedNeptuneRoot() const {'),
  method('targetAbsent','bool targetAbsent(const std::vector<std::string>& ids){'),
  method('exactPinnedTargetSeen','bool exactPinnedTargetSeen(const duty::AcceptedPsPin& pin) const {'),
  method('targetOriginMaySettle','bool targetOriginMaySettle(const duty::Obligation& group) const {'),
  method('consumeOrigin','bool consumeOrigin(const duty::Origin& origin){')]);
 emit('win4-replay-work.inc','cold',[extract(cold,'Win5PsReclaimWork','struct')]);
 emit('win4-replay-dispatch.inc','cold',[extract(cold,'win5PsReclaimRunningLocked'),
  {...worker,compiled:bound},extract(cold,'submitWin5PsReclaim'),
  method('ColdEnvironment::dispatchWin5PsReclaim','duty::coldExecution::ReclaimDispatch ColdEnvironment::dispatchWin5PsReclaim(')]);
 return {worker:worker.sha256,replacements:ports};
}

export function verifyWin4Replay(report,oldGate,caseName){
 const rows=report.cases[0].fieldReplay;
 const modes=['start','off','foreign-owner','unknown-owner','native-alive','host-unknown',
  'missing-history','second-unknown','wrong-model','other-persona'];
 assert.deepEqual(rows.map(row=>[row.match,row.mode]),['root','hid-child'].flatMap(match=>modes.map(mode=>[match,mode])));
 const refusal='complete-target-absence-unproven',pending='original-context-retired-or-paused';
 const noNative='recorded-native-alive-or-unknown',noHost='recorded-host-alive-or-unknown';
 for(const row of rows){
  const {mode}=row,label=`${row.match}/${mode}`;
  if(oldGate||mode!=='second-unknown')assert.equal(row.newBoot,undefined,label);
  const positive=mode==='start'||mode==='off';
  if(!oldGate&&positive){
   assert.deepEqual(row.reasons,[pending,pending,'complete'],label);
   assert(row.settled&&row.emptyAfterReopen&&row.revision===4&&row.ownerReads>0&&row.historyReads>0&&row.freshTicketReason==='complete',label);
   continue;
  }
  assert(row.unchanged&&row.revision===3&&!row.emptyAfterReopen&&!row.settled,label);
  if(mode==='native-alive'||mode==='host-unknown'||oldGate||mode==='wrong-model'||mode==='other-persona'){
   const reason=mode==='native-alive'?noNative:mode==='host-unknown'?noHost:refusal;
   assert.deepEqual(row.reasons,[reason,reason,reason],label);
   assert(!row.submissions&&!row.uninstalls&&!row.ownerReads&&!row.historyReads&&!row.fenceArmed,label);
   assert.equal(row.census.length,reason===refusal?3:0,label);
  }else{
   assert.equal(row.submissions,1,label);
   assert.equal(row.workerLogs[0]?.installProvenance,'legacy-setupapi',label);
   assert(row.ownerReads>0,label);
   if(mode==='second-unknown'){
    assert.deepEqual(row.reasons,[pending,pending,'scoped-target-reclaim-boot-pending'],label);
    assert.deepEqual(row.workerCensus,['absent','unknown'],label);
    assert(row.uninstalls===1&&row.fencedAtUninstall&&row.fenceArmed&&row.freshTicketReason==='scoped-target-reclaim-boot-pending',label);
    assert.deepEqual(row.newBoot,{unknownReason:refusal,lostReason:refusal,absentReason:'complete',revision:4,
      uninstalls:1,submissions:1,unknownCensusReads:1,lostCensusReads:2,absentCensusReads:2},label);
   }else{
    assert.deepEqual(row.reasons,[pending,pending,'scoped-target-reclaim-unconfirmed'],label);
    assert.equal(row.historyReads>0,mode==='missing-history',label);
    assert(!row.uninstalls&&!row.fenceArmed&&row.workerCensus.length===0,label);
   }
  }
 }
 const failure={assertion:'field replay reclaims exactly once and durably settles after two complete absence reads',case:caseName};
 assert.deepEqual(report.failures,oldGate?Array.from({length:4},()=>failure):[]);
}
