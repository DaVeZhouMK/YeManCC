// Original detailed group verifiers copied without body changes. Only the exported
// entry name differs; counts/status/exact occurrence admission belongs to the current oracle.
import {LIFECYCLE_VERSION,verifyR3ProtectedPs,verifyR3BoundaryPs} from './r3-contract.mjs';
import {LEGACY_SPEC} from './r3-reviewed-contract.mjs';
import {terminal29PsSuspendReport,terminal29RecreateRevocationPipeSha256} from './r3-current105-ordered-observation.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const PS_CASE='ROG/full-coordinator-real-managed-pipe/';
export function verifySwitchVerification(test,options={}){
 const waits=test.playerLockWaits,stops=test.stopProtectionReceipts,rejected=test.lockedPlayerRequests;
 need(Array.isArray(waits)&&waits.length>0&&Array.isArray(stops)&&stops.length>0&&Array.isArray(rejected)&&rejected.length>0,'SWITCH_VERIFICATION_RECEIPTS_MISSING');
 const locked=v=>v?.locked===true&&Number.isSafeInteger(v.requestId)&&v.requestId>0&&Number.isSafeInteger(v.elapsedMs)&&v.elapsedMs>=0&&v.elapsedMs<30000&&v.remainingMs===30000-v.elapsedMs;
 for(const row of rejected)need(locked(row.protection)&&row.sideEffectsUnchanged===true&&row.result?.ok===false&&row.result.reason==='virtual-start-protection-active'&&row.result.startProtection?.locked===true&&row.result.startProtection.requestId===row.protection.requestId,'LOCKED_PLAYER_REQUEST_CHANGED_SETTINGS_QUEUE_OR_PROCESS');
 for(const stop of stops){
  const pending=options.currentRogOffExecution===true&&test.name==='VERIFICATION/current-source-lineage-real-managed-pipe'&&test.controlledFamily==='ROG'&&test.requestedPersona==='steamdeck'&&stop.phase==='pending';
  if(pending){
   need(locked(stop)&&stop.persona==='disabled'&&stop.candidateOutcome===''&&stop.verificationPending===false&&stop.verificationRemainingMs===0,'ROG_PENDING_OFF_MUST_NOT_FABRICATE_CANDIDATE');
   const wait=waits.find(row=>row.before.requestId===stop.requestId);need(wait&&JSON.stringify(wait.before)===JSON.stringify(stop)&&wait.afterVerification===null&&wait.after.phase==='expired'&&wait.after.elapsedMs===30000,'ROG_PENDING_OFF_ORIGINAL_EXPIRY_REQUIRED');
  }else need(locked(stop)&&stop.persona==='disabled'&&stop.phase==='verifying'&&stop.verificationPending===true&&['success','failure'].includes(stop.candidateOutcome)&&stop.verificationRemainingMs===10000,'ACTUAL_STOP_CANDIDATE_WAS_FINAL_OR_RENEWED');
 }
 const verification=test.nativeEvents.filter(e=>e.event==='input-host-switch-verification').map(e=>e.detail);
 need(verification.every(v=>v.stage==='inspection'||v.stage==='final'),'SWITCH_VERIFICATION_STAGE_UNKNOWN');
 const finals=verification.filter(v=>v.stage==='final'),inspections=verification.filter(v=>v.stage==='inspection');
 for(const v of inspections)need(Number.isSafeInteger(v.requestId)&&v.requestId>0&&waits.some(w=>w.before.requestId===v.requestId)&&Number.isSafeInteger(v.checks)&&v.checks>0&&v.candidateIsFinal===false&&v.replay===false&&typeof v.evidence==='string'&&v.evidence.length>0&&(['expected-paused','classified-transport-fault','current-local-chain-healthy','evidence-unknown'].includes(v.state)||(v.state==='classified-owned-endpoint-fault'&&v.evidence==='complete-current-owned-ps-endpoint-absence')),'SWITCH_INSPECTION_INVALID');
 for(const v of finals){need(typeof v.inspectionFactsAvailable==='boolean','SWITCH_INSPECTION_SCOPE_MISSING');need(v.lifecycleVersion==='VC-LIFECYCLE-20261020-R3'&&Number.isSafeInteger(v.fallbackAttempts)&&v.fallbackAttempts>=0&&v.fallbackAttempts<=1,'SWITCH_LIFECYCLE_CONTRACT_MISSING');}
 for(const v of finals)if(v.inspectionFactsAvailable){
  need(Number.isSafeInteger(v.inspectionChecks)&&v.inspectionChecks>=0&&['healthyChecks','excludedChecks','knownFaultChecks'].every(k=>Number.isSafeInteger(v[k])&&v[k]>=0&&v[k]<=v.inspectionChecks),'SWITCH_INSPECTION_COUNTERS_INVALID');
  if(v.inspectionChecks>0)need(inspections.some(i=>i.requestId===v.requestId&&i.checks<=v.inspectionChecks),'SWITCH_INSPECTION_MISSING');
 }
 need(finals.length===waits.length&&new Set(finals.map(v=>v.requestId)).size===finals.length&&new Set(waits.map(w=>w.before.requestId)).size===waits.length,'SWITCH_FINAL_MISSING_OR_DUPLICATED');
 const candidates=test.nativeEvents.filter(e=>e.event==='virtual-start-protection'&&e.detail.action==='verification-pending').map(e=>e.detail);
 need(candidates.some(v=>v.requestId===1&&v.origin==='current-source-frame-accepted'&&v.phase==='verifying'&&v.candidateOutcome==='success'&&v.verificationPending===true&&v.verificationRemainingMs===10000),'CURRENT_FRAME_SUCCESS_CANDIDATE_MISSING');
 for(const {before,afterVerification,after}of waits){
  need(locked(before)&&after?.requestId===before.requestId&&after.persona===before.persona&&after.candidateOutcome===before.candidateOutcome&&!after.locked&&!after.verificationPending&&after.remainingMs===0&&after.verificationRemainingMs===0,'SWITCH_RELEASE_CHANGED_INTENT_OR_LEFT_LOCKED');
  if(before.verificationPending){
   need(before.phase==='verifying'&&['success','failure'].includes(before.candidateOutcome)&&Number.isSafeInteger(before.verificationRemainingMs)&&before.verificationRemainingMs>=0&&before.verificationRemainingMs<=10000,'SWITCH_CANDIDATE_CLOCK_INVALID');
   if(before.verificationRemainingMs<before.remainingMs){
    need(afterVerification?.requestId===before.requestId&&afterVerification.persona===before.persona&&afterVerification.candidateOutcome===before.candidateOutcome&&afterVerification.elapsedMs===before.elapsedMs+before.verificationRemainingMs&&afterVerification.verificationRemainingMs===0,'FIRST_TEN_SECOND_VERIFICATION_CHECK_MISSING');
    if(afterVerification.locked)need(locked(afterVerification)&&afterVerification.phase==='verifying'&&afterVerification.verificationPending===true&&after.phase==='expired','MISSING_PROOF_UNLOCKED_OR_RENEWED_SWITCH');
    else need(JSON.stringify(afterVerification)===JSON.stringify(after)&&['success','failure'].includes(after.phase),'VERIFIED_FINAL_CHANGED_AFTER_RELEASE');
   }else need(afterVerification===null&&after.phase==='expired','LATE_CANDIDATE_EXTENDED_ORIGINAL_CAP');
  }else need(before.phase==='pending'&&before.candidateOutcome===''&&before.verificationRemainingMs===0&&afterVerification===null&&after.phase==='expired','INITIAL_PENDING_COMPLETED_WITHOUT_CANDIDATE');
  const final=finals.find(v=>v.requestId===before.requestId),expired=after.phase==='expired';
  need(expired?after.elapsedMs===30000:['success','failure'].includes(after.phase)&&after.elapsedMs<30000&&after.elapsedMs>=before.elapsedMs+before.verificationRemainingMs,'SWITCH_RELEASE_BEFORE_VERIFICATION_OR_AFTER_CAP');
  const reason=expired?'original-admission-deadline-expired':after.persona==='disabled'?(after.phase==='success'?'disabled-local-cleanup-verified':'disabled-local-cleanup-unproven'):after.phase==='success'?'current-intent-host-and-fresh-source-verified':'candidate-failure';
  need(final?.stage==='final'&&final.persona===after.persona&&final.candidateOutcome===after.candidateOutcome&&final.candidateIsFinal===false&&final.outcome===(expired?'failure':after.phase)&&final.finalReason===reason&&final.elapsedMs===after.elapsedMs&&final.gameInputVerified===false&&final.resultScope==='local-switch-verification','SWITCH_FINAL_NOT_BOUND_TO_ACTUAL_VERIFICATION');
 }
 if(test.controlledFamily==='GPD'||test.name==='full-coordinator-real-managed-pipe/context-dispose-once')need(stops[0].elapsedMs===27000&&stops[0].remainingMs===3000&&stops[0].verificationRemainingMs===10000,'LATE_STOP_DID_NOT_RETAIN_THIRTY_SECOND_CAP');
}
function verifyCleanPsChild(test,creates){const child=test.managedReceipt;
 need(test.controlledFamily==='ROG'&&test.requestedPersona==='dualsense-edge'&&child?.status==='OBSERVED'&&child.failure===null&&child.creates===creates&&child.nativeObservedProcessExit&&child.nativeObservedExitCode===0&&child.finalCleanupOk&&!child.hasController&&!child.hasContext&&child.pipeLoopReturned&&!test.afterStop.quarantined&&!test.afterStop.prepared,'PS_OWNED_CHILD_NOT_RELEASED');
 need(child.startupBindings&&child.finalBindings&&child.actualProductionPipeLoop&&child.actualProductionMessageCodec&&!child.hardwareIo&&!child.realSdkLoaded&&!child.productMainExecuted,'PS_CHILD_SOURCE_BINDING_MISSING');
}
function verifyPsRecovery(test,{ownershipRollback=false}={}){const stages=test.psWakeRecovery,child=test.managedReceipt;
 need(test.requestedPersona==='dualsense-edge'&&test.psWakeQueuedBeforeOff===true&&stages?.length===5,'PS_CURRENT_WORKER_CHAIN_MISSING');
 need(stages[0].phase==='unknown-budget-exhausted'&&stages[0].queryCalls===5&&stages[0].recreateCommands===0,'PS_UNKNOWN_READ_EXCEEDED_BUDGET_OR_REBUILT');
 for(const [i,suffix]of [[1,'HIDMAESTRO-OTHER-PROCESS-B'],[2,'HIDMAESTRO-OLD-TARGET-GENERATION']]){const stage=stages[i];need(stage.phase==='same-profile-not-current-target'&&stage.injectedPath==='HID#VID_054C&PID_0DF2#'+suffix&&stage.profileOnlyTruth==='controlled-terminal-not-native-ownership-proof'&&stage.actualReady===ownershipRollback&&stage.rearmRequested===!ownershipRollback&&stage.recreateCommands===0&&stage.hostEpochUnchanged===true&&stage.requestIdUnchanged===true,'PS_SAME_PROFILE_PEER_OR_RETIRED_WAS_OWNED');}
 need(stages.every((s,i)=>Number.isSafeInteger(s.generation)&&(i===0||s.generation>stages[i-1].generation)),'PS_RECOVERY_STAGES_NOT_DISTINCT');
 need(stages[3].phase==='foreign-then-own-reused'&&stages[3].recreateCommands===0,'PS_FOREIGN_OR_PRESENT_REBUILT');
 need(stages[4].phase==='complete-absence-rebuilt'&&stages[4].recreateCommands===1&&stages[4].resumedFrame.hostSubmission==='frame-accepted'&&stages[4].resumedFrame.persona==='dualsense-edge','PS_REPLACEMENT_DID_NOT_RESUME_CURRENT_EDGE_INPUT');
 const unknown=test.nativeEvents?.filter(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='probe-unknown')??[];
 need(unknown.length===5&&unknown.every(e=>e.detail.probeComplete===false&&e.detail.probeReadError===5&&!e.detail.probeLimitReached),'PS_DIAGNOSTIC_READ_FAILURE_EVIDENCE_MISSING');
 need(child.creates===2&&child.observations.filter(v=>v.kind==='command-decoded'&&v.command==='RECREATE_TARGET').length===1,'PS_REAL_PIPE_RECREATE_MISSING');
}
function verifyTargetBinding(test,{bindingRollback=false}={}){const q=test.psWakeCancellation,b=test.psWakeBindingGeneration;
 need(test.name===PS_CASE+'target-during-ps-probe/dualsense-edge'&&q?.kind==='target'&&q.callbackExecuted&&q.probeCalls===(bindingRollback?1:2)&&q.directRecreateReturned&&q.recreateCommandsAdded===1&&q.processesAdded===0&&q.frameCommandsAdded===0&&!q.markedRebuilt&&!q.rearmRequested&&q.requestIdBefore===q.requestIdAfter,'PS_TARGET_BINDING_QUERY_CHAIN_MISSING');
 need(b?.sameRootInstanceId===true&&b.beforeGeneration===1&&b.afterGeneration===2&&b.retiredQueryDeferred===!bindingRollback&&b.oldQueryMarkedReady===bindingRollback,'PS_SAME_NAME_OLD_QUERY_NOT_RETIRED');
 need(b.currentFrame?.hostSubmission==='frame-accepted'&&b.currentFrame.persona==='dualsense-edge'&&test.frameInputChain?.length===9&&test.managedReceipt.events.filter(e=>e==='frame').length===7,'PS_NEW_BINDING_FRESH_QUERY_DID_NOT_RECOVER');
 const pins=test.nativeEvents.filter(e=>e.event==='ps-endpoint-ownership').map(e=>e.detail);
 need(pins.length===2&&pins[0].phase==='prepare'&&pins[1].phase==='recreate'&&pins.every(p=>p.complete)&&pins[0].bindingGeneration===1&&pins[1].bindingGeneration===2&&pins[0].sdkRootInstanceId&&pins[0].sdkRootInstanceId===pins[1].sdkRootInstanceId,'PS_SAME_INSTANCE_GENERATION_PROOF_MISSING');
 verifyCleanPsChild(test,2);
}
function verifyLateOwnership(test,options={}){const late=test.lateOwnershipRecovery,child=test.managedReceipt;
 need(test.name===PS_CASE+'ps-late-ownership-read/dualsense-edge'&&late?.beforeComplete===false&&late.afterComplete===true&&late.bindingGeneration===1&&late.queriesAdded===1&&late.recreatesAdded===0&&late.processesAdded===0,'PS_LATE_OWNERSHIP_REBUILT_OR_SPAWNED');
 need([late.beforeFrame,late.afterFrame].every(f=>f?.hostSubmission==='frame-accepted'&&f.persona==='dualsense-edge'),'PS_LATE_OWNERSHIP_INTERRUPTED_INPUT');
 const decoded=child.observations.filter(o=>o.kind==='command-decoded'),queries=decoded.filter(o=>o.command==='QUERY_TARGET_OWNERSHIP');
 need(queries.length===1&&child.observations.filter(o=>o.kind==='handle-end'&&o.command==='QUERY_TARGET_OWNERSHIP').length===1&&decoded.some(o=>o.command==='SUBMIT_FRAME'&&o.index<queries[0].index)&&decoded.some(o=>o.command==='SUBMIT_FRAME'&&o.index>queries[0].index),'PS_LATE_OWNERSHIP_READ_ONLY_COMMAND_MISSING');
 need(test.frameInputChain?.length===9&&child.events.filter(e=>e==='frame').length===9,'PS_LATE_OWNERSHIP_FRAME_CHAIN_MISSING');
 verifyCleanPsChild(test,2);verifyPsRecovery(test,options);
}
const READER_EXPECTATIONS=[
 ['open-unavailable','unknown'],['complete-empty','absent'],['complete-own-present','present'],['complete-foreign-present','foreign'],['complete-physical-only','absent'],['enumeration-denied-before-first','unknown'],['enumeration-failed-after-own','unknown'],['detail-size-unavailable','unknown'],['detail-read-failed','unknown'],['interface-bound-without-complete-end','unknown'],['partial-detail-after-foreign','unknown'],
 ['complete-same-profile-peer','foreign'],['complete-same-profile-retired','foreign'],['new-HID-same-SDK-root','present'],['parent-query-denied','unknown'],['instance-query-unavailable','unknown'],['parent-cycle','unknown'],['parent-depth-truncated','unknown'],['profile-present-without-owned-pin','unknown']
];
const OWNERSHIP_ROLLBACK_PRESENT=new Set(['complete-same-profile-peer','complete-same-profile-retired','parent-query-denied','instance-query-unavailable','parent-cycle','parent-depth-truncated']);
function verifyReader(probe,{ownershipRollback=false}={}){
 need(probe.name==='PS-WAKE/read-only-endpoint-enumeration'&&probe.actualProductionReaderAndDecision===true&&probe.controlledSetupApiLeaves===true&&probe.endpointReads?.length===19,'PS_READ_BOUNDARY_GROUP_MISSING');
 for(const [i,row]of probe.endpointReads.entries()){
  const expectedActual=ownershipRollback&&OWNERSHIP_ROLLBACK_PRESENT.has(row.scenario)?'present':READER_EXPECTATIONS[i][1];
  need(row.scenario===READER_EXPECTATIONS[i][0]&&row.expected===READER_EXPECTATIONS[i][1]&&row.actual===expectedActual&&row.rebuild===(expectedActual==='absent')&&row.enumerationCalls>=0&&row.enumerationCalls<=256,'PS_READ_FAILURE_BECAME_REBUILD_AUTHORITY');
  need(row.destroyCalls===(['open-unavailable','profile-present-without-owned-pin'].includes(row.scenario)?0:1),'PS_READ_HANDLE_NOT_RELEASED');
  need(row.action===(expectedActual==='absent'?'rebuild':expectedActual==='present'?'reuse':'defer'),'PS_READ_DECISION_MISSING');
  if(['complete-same-profile-peer','complete-same-profile-retired'].includes(row.scenario))need(row.ownMatches===(ownershipRollback?1:0)&&row.foreignVirtual===(ownershipRollback?0:1)&&row.terminalEnumerationObserved===true,'PS_READER_PEER_OR_RETIRED_WAS_OWNED');
  if(row.scenario==='new-HID-same-SDK-root')need(row.ownMatches===1&&row.foreignVirtual===0&&row.terminalEnumerationObserved===true,'PS_READER_NEW_HID_LOST_SDK_ROOT');
 }
}
export function verifyLineageReceipt(test){
 need(test?.name==='VERIFICATION/current-source-lineage-real-managed-pipe'&&test.controlledFamily==='ROG'&&test.requestedPersona==='steamdeck','SOURCE_LINEAGE_GROUP_MISSING');
 const p=test.lineageProof,c=p?.candidate,w=p?.withoutAck,v=p?.verified,child=test.managedReceipt;
 need(c?.locked&&c.phase==='verifying'&&c.candidateOutcome==='success'&&c.verificationRemainingMs===10000,'SOURCE_LINEAGE_CANDIDATE_MISSING');
 need(w?.requestId===c.requestId&&w.locked&&w.phase==='verifying'&&w.verificationRemainingMs===0&&w.elapsedMs===10000&&w.remainingMs===20000,'SOURCE_LINEAGE_UNLOCKED_BEFORE_CURRENT_ACK');
 need(Number.isSafeInteger(p.oldContinuity)&&p.oldContinuity>0&&Number.isSafeInteger(p.newContinuity)&&p.newContinuity>p.oldContinuity,'SOURCE_LINEAGE_DID_NOT_ADVANCE');
 need(p.firstAck?.hostSubmission==='frame-accepted'&&p.newAck?.hostSubmission==='frame-accepted'&&p.newAck.focusIsolationSemanticNeutral===false&&p.processes===1&&p.hostEpoch>0,'SOURCE_LINEAGE_CURRENT_ACK_MISSING');
 need(v?.requestId===c.requestId&&v.phase==='success'&&!v.locked&&v.elapsedMs===10000&&v.remainingMs===0,'SOURCE_LINEAGE_ON_NOT_VERIFIED');
 const final=test.nativeEvents.find(e=>e.event==='input-host-switch-verification'&&e.detail.stage==='final'&&e.detail.requestId===v.requestId)?.detail;
 need(final?.outcome==='success'&&final.acceptedSourceRequestId===v.requestId&&final.acceptedSourceHostEpoch===p.hostEpoch&&final.acceptedSourceContinuity===p.newContinuity&&Number.isSafeInteger(final.acceptedSourceSequence)&&final.acceptedSourceSequence>0,'SOURCE_LINEAGE_FINAL_USED_OLD_OR_FOREIGN_RECEIPT');
 need(final.fallbackAttempts===0&&!test.nativeEvents.some(e=>e.event==='input-host-recovery-start'||e.event==='input-host-switch-recovery'&&e.detail.stage==='started'),'SOURCE_LINEAGE_NEEDED_FALLBACK');
 need(child?.status==='OBSERVED'&&child.failure===null&&child.nativeObservedProcessExit&&child.nativeObservedExitCode===0&&child.creates===1&&child.finalCleanupOk&&child.pipeLoopReturned&&child.events.filter(e=>e==='frame').length>=2&&!test.afterStop?.prepared&&!test.afterStop?.quarantined,'SOURCE_LINEAGE_CHILD_NOT_CLEAN');
}

// Current26 consumes the original extended return cases; legacy105 remains unchanged.
function verifyTerminal26ReturnGroups(report){
 const one=name=>{const rows=report.cases.filter(row=>row.name===name);need(rows.length===1,'TERMINAL26_EXACT_RETURN_CASE_REQUIRED');return rows[0];};
 for(const [suffix,result,held]of [['root-without-HID-present',0,true],['root-query-unknown',51,true],['root-nonpresent-record',13,false]]){
  const row=one('PS-RETURN/ROG/owned-HID-absent/xinput-mask-0/'+suffix),root=row.independentRootWitness,w=row.ownedReturnWitness;
  need(root?.ownerInjected===false&&root.hidInterfaces===0&&root.result===result&&root.root===w?.oldRoot&&root.root.length>0,'TERMINAL26_INDEPENDENT_ROOT_OBSERVATION_REQUIRED');
  need(w.queryComplete===true&&w.queryError===0&&w.ownedMatches===0&&w.psQueriesDuringConsumer===1&&w.verdict==='absent','TERMINAL26_HID_AND_ROOT_PLANES_REQUIRED');
  if(held)need(w.stateAfter.quarantined===true&&w.stateAfter.prepared===true&&w.stateAfter.epoch===w.stateBefore.epoch&&w.stateAfter.runId===w.stateBefore.runId&&w.restoreCallsAfter===w.restoreCallsBefore,'TERMINAL26_ROOT_UNKNOWN_OR_PRESENT_MUST_RETAIN_OWNER');
  else need(w.stateAfter.quarantined===false&&w.stateAfter.prepared===false&&w.stateAfter.hostHandle===false&&w.stateAfter.epoch===0&&w.restoreCallsAfter===w.restoreCallsBefore+1,'TERMINAL26_NONPRESENT_ROOT_RETURN_REQUIRED');
 }
 const prefix='TARGET-RETURN/PC/source-free-normal-complete-stop/';
 for(const suffix of ['commit-denial-transient','commit-denial-persistent','commit-denial-transient/io-deadline','commit-denial-transient/io-power','commit-denial-transient/recording','commit-denial-transient/external-priority','commit-denial-transient/native-lease','commit-denial-persistent/post-io-recording']){
  const row=one(prefix+suffix),blocked=row.commitBlockedObservation;
  need(blocked?.proofRetained===true&&blocked.cleanupProven===false&&blocked.storeFailure==='atomic-replace-failed'&&blocked.disk.loadState===1&&blocked.disk.origins.length===1,'TERMINAL26_FAILED_COMMIT_MUST_RETAIN_EXACT_DUTY');
  const origin=blocked.disk.origins[0];need(origin.targetMayExist===true&&origin.hasAcceptedPin===true&&origin.paths===0&&origin.parentPid>0&&origin.hostPid>0&&origin.runId.length>0,'TERMINAL26_COMMIT_CURRENT_TARGET_ORIGIN_REQUIRED');
  if(suffix.endsWith('/io-deadline')||suffix.endsWith('/io-power')){
   const io=row.retiredDuringIo,kind=suffix.endsWith('/io-power')?'io-power':'io-deadline';
   need(io?.interleaved===true&&io.kind===kind&&io.disk.loadState===1&&io.disk.origins.length===0&&io.protection.phase==='expired'&&io.protection.elapsedMs===30000&&io.protection.requestId===blocked.protection.requestId,'TERMINAL26_LATE_IO_CANNOT_PUBLISH_OLD_RESULT');
   need(kind==='io-power'?io.powerAfter===io.powerBefore+1:io.powerAfter===io.powerBefore,'TERMINAL26_EXACT_IO_POWER_EDGE_REQUIRED');
  }else{
   const final=row.commitFinal,persistent=suffix.startsWith('commit-denial-persistent');
   need(final&&final.continuationPending===false&&final.currentProofRemaining===persistent&&final.successFinals===(persistent?0:1)&&final.failureFinals===(persistent?1:0)&&final.protection.phase===(persistent?'failure':'success')&&final.protection.elapsedMs===10000&&final.protection.requestId===blocked.protection.requestId,'TERMINAL26_SINGLE_ORIGINAL_COMMIT_FINAL_REQUIRED');
   need(final.continuationPasses===(persistent?3:0)&&final.disk.loadState===1&&final.disk.origins.length===(persistent?1:0),'TERMINAL26_BOUNDED_COMMIT_OBSERVATIONS_REQUIRED');
   if(persistent)need(JSON.stringify(final.disk.origins[0])===JSON.stringify(origin),'TERMINAL26_UNCOMMITTED_ORIGIN_MUST_NOT_CHANGE');
   for(const kind of ['recording','external-priority','native-lease'])if(suffix==='commit-denial-transient/'+kind)need(row.knownPause?.kind===kind&&row.knownPause.remainingMs===blocked.protection.remainingMs-1000,'TERMINAL26_PAUSE_MUST_KEEP_ORIGINAL_BUDGET');
   if(suffix.endsWith('/post-io-recording'))need(row.postIoPauseBudget?.chargedFailures===3&&row.postIoPauseBudget.fixedConsumerIo===3&&row.postIoPauseBudget.oldControlIo===1,'TERMINAL26_REAL_FAILURE_COST_CANNOT_BE_REFUNDED');
  }
 }
 const live=one('TARGET-RETURN/PC/live-recreate-predecessor-commit-denied').liveRecreate;
 need(live?.before.loadState===1&&live.before.origins.length===2&&live.after.loadState===1&&live.after.origins.length===0&&live.managedReceipt.creates===2&&live.managedReceipt.nativeObservedProcessExit===true&&live.managedReceipt.nativeObservedExitCode===0&&live.managedReceipt.finalCleanupOk===true,'TERMINAL26_LIVE_PREDECESSOR_AND_CURRENT_SETTLEMENT_REQUIRED');
 const [old,current]=live.before.origins;need(old.runId===current.runId&&old.hostPid===current.hostPid&&old.hostBirth===current.hostBirth&&old.epoch===current.epoch&&old.transactionId!==current.transactionId&&old.hasAcceptedPin===true&&current.hasAcceptedPin===false,'TERMINAL26_EXACT_PREDECESSOR_AND_NEW_DUTY_REQUIRED');
 const history=one('TARGET-RETURN/PC/unrelated-physical-history-retained').physicalHistory;
 need(history?.before.loadState===1&&history.before.origins.length===2&&history.after.loadState===1&&history.after.origins.length===1,'TERMINAL26_UNRELATED_HISTORY_MUST_REMAIN');
 const retained=history.after.origins[0];need(retained.paths===1&&retained.hasAcceptedPin===true&&retained.physicalRoot.length>0&&history.before.origins.some(row=>JSON.stringify(row)===JSON.stringify(retained)),'TERMINAL26_UNRELATED_ORIGIN_PIN_AND_PATH_MUST_NOT_CHANGE');
}

export function verifyCurrent105OriginalGroups(r,options={}){
for(const name of LEGACY_SPEC.pipeCaseNames.slice(0,19))verifySwitchVerification(r.cases.find(test=>test.name===name),options);
const names=['none','controller-dispose-once','context-dispose-once','none','none','recreate-owned-ids-rotate','recreate-owned-ids-foreign','recreate-owned-ids-unbound-ack','none'],families=['MSI','MSI','MSI','ROG','GPD','MSI','MSI','MSI','ROG'];for(let i=0;i<9;++i){const test=r.cases[i],child=test.managedReceipt;need(test.name===(i===3||i===8?'ROG/':i===4?'GPD/':'')+'full-coordinator-real-managed-pipe/'+names[i]+(i===8?'/dualsense-edge':'')&&test.controlledFamily===families[i],'CASE_MISSING');need(child.status==='OBSERVED'&&child.failure===null&&child.nativeObservedProcessExit&&child.creates===(i>=5?2:1)&&child.pipeLoopReturned,'ACTUAL_CHILD_LIFECYCLE_MISSING');need(child.startupBindings&&child.finalBindings&&child.actualProductionPipeLoop&&child.actualProductionMessageCodec,'CHILD_SOURCE_BINDING_MISSING');
const flow=test.frameInputChain;need(flow?.length===9&&child.events.filter(v=>v==='frame').length===(i===0||i===3||i===4?10:i===5||i===8?7:6),'FRAME_CHAIN_OBSERVATIONS_MISSING');
need(flow[0].phase==='previous-power-generation'&&flow[0].result.focusIsolationSemanticNeutral&&flow[0].result.sourceContextReason==='canonical-read-context-retired'&&flow[0].protectionPhase==='pending','OLD_SOURCE_COMPLETED_START');
need(flow[1].phase==='source-disconnected'&&flow[1].result.focusIsolationSemanticNeutral&&flow[1].protectionPhase==='pending','ABSENT_SOURCE_COMPLETED_START');
need(flow[2].phase==='explicit-semantic-neutral'&&flow[2].protectionPhase==='pending'&&(families[i]==='MSI'?flow[2].result.hostSubmission==='frame-accepted':flow[2].result.publicationReason==='opening-fresh-neutral'),'FAMILY_NEUTRAL_GATE_CHANGED');
need(flow[3].phase==='power-not-admitted'&&flow[3].result.hostSubmission==='not-admitted-or-failed'&&flow[3].hostSequence===flow[2].hostSequence&&flow[3].protectionPhase==='pending','POWER_HOLD_WROTE_FRAME');
need(flow[6].phase==='fresh-neutral-admission'&&flow[6].result.hostSubmission==='frame-accepted'&&!flow[6].result.focusIsolationSemanticNeutral&&flow[6].protectionPhase==='verifying','CURRENT_SOURCE_DID_NOT_CREATE_CANDIDATE');
need(flow[7].phase==='live-buttons-and-axis'&&flow[7].result.hostSubmission==='frame-accepted'&&!flow[7].result.focusIsolationSemanticNeutral&&flow[7].protectionPhase==='verifying','LIVE_FRAME_NOT_ACCEPTED');
need(flow[8].phase==='post-admission-semantic-neutral'&&flow[8].result.hostSubmission==='frame-accepted'&&flow[8].result.focusIsolationSemanticNeutral&&flow[8].protectionPhase==='verifying','RELEASE_NEUTRAL_FAILED');
if(i===0||i===3||i===4){const bursts=test.duplicateStartBursts;need(bursts?.length===2&&bursts[0].phase==='pending-before-first-frame'&&bursts[1].phase==='current-frame-success-candidate','START_STORM_PHASES_MISSING');need(bursts.every(b=>b.requests===128&&b.commandsAdded===0&&b.processesAdded===0&&b.requestIdBefore===b.requestIdAfter&&b.remainingBeforeMs===b.remainingAfterMs),'DUPLICATE_START_REBUILT_OR_RENEWED_PROTECTION');need(bursts[0].remainingBeforeMs===30000&&bursts[1].remainingBeforeMs===29900,'START_STORM_PROTECTION_BOUNDARY_MISSING');}
if(i===0||i===3||i===4){need(test.powerCycles?.length===2&&test.powerRearmQueuedBeforeOff===true,'POWER_CYCLES_MISSING');let previous=0;for(const cycle of test.powerCycles){need(cycle.generation>previous&&cycle.staleReleaseIgnored&&cycle.staleRearmIgnored,'STALE_POWER_GENERATION_ACCEPTED');previous=cycle.generation;need(cycle.suspended.hostSubmission==='not-admitted-or-failed'&&cycle.retainedProcessId===child.processId&&cycle.afterRearm.hostHandle&&cycle.afterRearm.prepared,'SUSPEND_LOST_TARGET_OR_WROTE');need(cycle.retiredRead.hostSubmission==='frame-accepted'&&cycle.retiredRead.focusIsolationSemanticNeutral&&cycle.retiredRead.sourceContextReason==='canonical-read-context-retired','OLD_POWER_READ_REPLAYED');need(cycle.resumed.hostSubmission==='frame-accepted'&&!cycle.resumed.focusIsolationSemanticNeutral&&cycle.protocolPowerGeneration<cycle.generation,'RETAINED_HOST_INPUT_DID_NOT_RESUME');const wake=cycle.wake;need(wake?.generation===cycle.generation&&wake.keptGeneration===cycle.generation&&wake.hideCalls===(options.retainedWakeHideRetry&&wake.controlledHideResult===false?2:1)&&wake.diagnosticReadbackExcluded===true,'WAKE_POLICY_OBSERVATION_MISSING');need(wake.keptReceipt?.action==='kept-target'&&wake.keptReceipt.hidRefreshed===(options.retainedWakeHideRetry?true:wake.controlledHideResult)&&wake.targetAfterWake.hostHandle&&wake.targetAfterWake.epoch===test.afterStart.epoch&&wake.targetAfterWake.runId===test.afterStart.runId,'WAKE_DID_NOT_RETAIN_CURRENT_TARGET');need(wake.controlledHideResult===(cycle===test.powerCycles[0]),'WAKE_HIDE_FAILURE_CASE_MISSING');if(options.retainedWakeHideRetry&&wake.controlledHideResult===false)need(wake.failedReceipt===null,'FAILED_WAKE_HIDE_CANNOT_PUBLISH_KEPT_RECEIPT');if(i===0)need(wake.msiNoSlotHandshake===true,'MSI_DINPUT_WRONGLY_REQUIRES_XINPUT_SLOT');}need(test.wakeQueuedBeforeOff===true,'LATE_WAKE_OFF_CASE_MISSING');need(!test.afterLateRearmOff.hostHandle&&!test.afterLateRearmOff.prepared&&!test.afterLateRearmOff.quarantined,'LATE_POWER_REARM_RESURRECTED_OFF');}

if(i===0||i===3||i===4||i===5||i===8)need(child.nativeObservedExitCode===0&&child.finalCleanupOk&&!child.hasController&&!child.hasContext&&!test.afterStop.quarantined,'ORDERED_RELEASE_FAILED');else if(i===1||i===2)need(child.nativeObservedExitCode===5&&!child.finalCleanupOk&&child.hasContext&&test.afterStop.quarantined&&test.afterStop.startBlocked,'UNPROVEN_RELEASE_WAS_CLEARED');else need((i===6||i===7)&&child.nativeObservedExitCode===5&&child.finalCleanupOk&&!child.hasController&&!child.hasContext&&test.afterStop.quarantined&&test.afterStop.startBlocked,'INVALID_IDENTITY_QUARANTINE_NOT_RETAINED');
if(i>=5&&i<=7){const pin=test.recreateOwnedPin;need(pin&&pin.before.includes('USB\\VID_28DE&PID_1205\\OWNED-1'),'INITIAL_RECREATE_OWNED_PIN_MISSING');if(i!==7)need(pin.wireEvidence?.required&&pin.wireEvidence.ownedTargetCount===3,'RECREATE_CURRENT_PIN_EVIDENCE_MISSING');need(child.events.filter(v=>v==='sdk-create').length===2&&child.observations.some(v=>v.kind==='command-decoded'&&v.command==='RECREATE_TARGET'),'ACTUAL_RECREATE_NOT_EXECUTED');need(pin.afterRecreate.epoch===test.afterStart.epoch&&pin.afterRecreate.runId===test.afterStart.runId,'RECREATE_HOST_TUPLE_CHANGED');if(i===5){need(pin.returned&&pin.pinnedAfter&&pin.after.includes('USB\\VID_28DE&PID_1205\\OWNED-2')&&!pin.after.includes('USB\\VID_28DE&PID_1205\\OWNED-1'),'RECREATE_RETAINED_OLD_PIN');need(JSON.stringify([...pin.after].sort())===JSON.stringify([...pin.wireEvidence.ownedTargets].sort())&&!test.afterStop.prepared&&!test.afterStop.quarantined,'RECREATE_RETURN_DID_NOT_FINISH');}else if(i===7){need(pin.unboundAck&&!pin.returned&&!pin.pinnedAfter&&!pin.oldIdsAbsentWhileNewTargetPresentWouldPass&&pin.afterRecreate.prepared&&!pin.afterRecreate.neutralized&&pin.sequenceAfter===pin.sequenceBefore&&test.afterStop.quarantined,'UNBOUND_RECREATE_RETAINED_OLD_AUTHORITY');const handled=child.observations.find(v=>v.kind==='handle-end'&&v.command==='RECREATE_TARGET');need(handled?.state.recreatedOwnedPin?.ownedTargets.includes('USB\\VID_28DE&PID_1205\\OWNED-2'),'UNBOUND_CONTROL_DID_NOT_CREATE_NEW_ENDPOINTS');}else need(pin.foreign&&!pin.returned&&!pin.pinnedAfter&&pin.afterRecreate.prepared&&!pin.afterRecreate.neutralized&&!pin.afterRecreate.active&&pin.sequenceAfter===pin.sequenceBefore+1&&test.afterStop.quarantined&&test.afterStop.startBlocked&&child.finalCleanupOk,'INVALID_RECREATE_IDENTITY_WAS_ADMITTED');}
if(i===8)verifyPsRecovery(test,options);
if(i===1||i===2){const phases=['unknown-PnP','incomplete-PnP','owned-endpoint-present','absent-wake-hold','physical-restore-failed','verified-restore'];need(test.recoveryProbes?.length===phases.length,'RECOVERY_OBSERVATIONS_MISSING');for(let k=0;k<phases.length;++k){const probe=test.recoveryProbes[k];need(probe.phase===phases[k]&&probe.state.quarantined===(k<5),'RECOVERY_GATE_BYPASSED');}need(test.recoveryProbes[5].state.startBlocked&&!test.recoveryProbes[5].state.prepared&&!test.recoveryProbes[5].state.runId,'DEAD_SESSION_NOT_RETIRED');need(test.afterExplicitRestart?.prepared&&!test.afterExplicitRestart.quarantined&&!test.afterExplicitRestart.startBlocked,'EXPLICIT_RESTART_FAILED');const restarted=test.restartManagedReceipt;need(restarted?.nativeObservedProcessExit&&restarted.nativeObservedExitCode===0&&restarted.finalCleanupOk&&!restarted.hasController&&!restarted.hasContext&&restarted.pipeLoopReturned,'RESTARTED_HOST_CLEANUP_FAILED');}}

for(let i=9;i<13;++i){if(options.cancellationRollback)continue;const test=r.cases[i],child=test.managedReceipt,c=test.psWakeCancellation,kind=['off','exit','power','generation'][i-9];
need(test.name==='ROG/full-coordinator-real-managed-pipe/'+kind+'-during-ps-probe/dualsense-edge'&&test.controlledFamily==='ROG'&&test.requestedPersona==='dualsense-edge','CANCELLATION_CASE_MISSING');
need(c?.kind===kind&&c.callbackExecuted&&!c.directRecreateReturned&&c.recreateCommandsAdded===0&&c.processesAdded===0&&!c.markedRebuilt&&!c.rearmRequested,'CANCELLED_QUERY_REBUILT_OR_REARMED');
need(child.status==='OBSERVED'&&child.failure===null&&child.nativeObservedProcessExit&&child.nativeObservedExitCode===0&&child.creates===1&&child.finalCleanupOk&&!child.hasController&&!child.hasContext&&child.pipeLoopReturned,'CANCELLED_QUERY_DID_NOT_RELEASE_INITIAL_TARGET');
const suspendScope=kind==='power'&&terminal29PsSuspendReport(r,options);
need(test.frameInputChain?.length===9&&child.events.filter(v=>v==='frame').length===(suspendScope?7:6)&&!test.afterStop.quarantined&&!test.afterStop.prepared,'CANCELLATION_SENT_EXTRA_INPUT_OR_RETAINED_TARGET');
const powerPause=kind==='power'&&options.psPowerPauseContinuation===true&&!suspendScope;
if(kind==='generation')need(c.probeCalls===2&&c.newerRequestPreserved&&c.newerRequestCompleted,'OLD_QUERY_CLEARED_NEWER_REQUEST');else need(c.probeCalls===(powerPause?2:1)&&c.frameCommandsAdded===0&&c.normalFrameResult?.hostSubmission!=='frame-accepted','CANCELLED_FRAME_REACHED_HOST');
if(kind==='off')need(c.actualSettingsOffDuringQuery&&!c.effectiveTargetEnabled&&c.unboundCommandsAdded===0&&c.unboundFrameAfterOff?.sourceContextReason==='virtual-target-disabled'&&c.normalFrameResult?.sourceContextReason==='virtual-target-disabled','ACTUAL_OFF_WAS_BYPASSED');
if(powerPause){
 const paused=test.nativeEvents.findIndex(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='admission-paused-during-probe'&&e.detail.generation===c.generation&&e.detail.probeComplete&&e.detail.retryDelayMs===250&&e.detail.queryRequestId===c.requestIdBefore&&e.detail.currentRequestId===c.requestIdAfter);
 const reused=test.nativeEvents.findIndex(e=>e.event==='ps-wake-rearm-reused-existing'&&e.detail.generation===c.generation&&e.detail.prepareTarget===false);
 need(paused>=0&&reused>paused&&c.requestIdBefore===c.requestIdAfter&&c.effectiveTargetEnabled,'PS_POWER_PAUSE_MUST_RESUME_CURRENT_REQUEST');
}else need(test.nativeEvents.some(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='admission-changed-during-probe'&&e.detail.probeComplete&&e.detail.retryDelayMs===0),'QUERY_CANCEL_EVIDENCE_MISSING');
if(suspendScope){
 const p=test.psWakeSameGenerationSuccessor;
 need(Number.isSafeInteger(p?.suspendSerial)&&p.suspendSerial>0&&p.queries===2&&p.sameArmTick===true&&p.transientNoticeDelivered===true&&
  p.resumedFrame?.hostSubmission==='frame-accepted'&&p.resumedFrame.focusIsolationSemanticNeutral===false&&
  c.requestIdBefore===c.requestIdAfter&&c.effectiveTargetEnabled,'PS_SUSPEND_MUST_RESUME_THROUGH_RETAINED_HOST');
 const retired=test.nativeEvents.findIndex(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='admission-changed-during-probe'&&e.detail.generation===c.generation&&e.detail.suspendSerial<p.suspendSerial&&e.detail.probeComplete&&e.detail.retryDelayMs===0);
 const paused=test.nativeEvents.findIndex(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='admission-paused-during-probe'&&e.detail.generation===c.generation&&e.detail.suspendSerial===p.suspendSerial&&e.detail.probeComplete&&e.detail.retryDelayMs===250);
 const reused=test.nativeEvents.findIndex(e=>e.event==='ps-wake-rearm-reused-existing'&&e.detail.generation===c.generation&&e.detail.prepareTarget===false);
 need(retired>=0&&paused>retired&&reused>paused,'PS_SUSPEND_REQUIRES_RETIRE_THEN_PAUSE_THEN_REUSE');
}
if(kind!=='generation')need(test.nativeEvents.some(e=>e.event==='recreate-target-result'&&e.detail.phase==='not-attempted'&&e.detail.failKind===(kind==='off'?'virtual-target-disabled':kind==='exit'?'exit-fence':'power-not-admitted')),'DIRECT_CANCEL_EVIDENCE_MISSING');
}
for(let i=13;i<16;++i){if(options.cancellationRollback&&i!==15)continue;const test=r.cases[i],child=test.managedReceipt,q=test.psWakeCancellation,kind=['persona','reentry','refresh'][i-13];
need(q?.kind===kind&&q.callbackExecuted&&test.controlledFamily==='ROG'&&test.requestedPersona==='dualsense-edge','REQUEST_OWNERSHIP_GROUP_MISSING');
need(q.probeCalls===1&&q.processesAdded===0&&!q.rearmRequested&&!q.directRecreateReturned,'REQUEST_PROBE_CREATED_EXTRA_PROCESS_OR_REARM');
need(child.status==='OBSERVED'&&child.failure===null&&child.nativeObservedProcessExit&&child.nativeObservedExitCode===0&&child.finalCleanupOk&&!child.hasController&&!child.hasContext&&child.pipeLoopReturned&&!test.afterStop.quarantined&&!test.afterStop.prepared,'NEW_REQUEST_DID_NOT_CLOSE_OWNED_RESOURCES');
if(kind==='refresh'){
 need(q.requestIdAfter===q.requestIdBefore&&q.intentRevisionAfter!==q.publicationRevisionBefore&&q.requestedMatchesBound&&q.recreateCommandsAdded===1&&q.markedRebuilt&&child.creates===2&&child.events.filter(e=>e==='frame').length===7,'ROUTINE_REFRESH_CANCELLED_VALID_RECOVERY');
 need(test.nativeEvents.some(e=>e.event==='ps-wake-rearm-rebuild-once'&&e.detail.ok),'REFRESH_DID_NOT_REACH_ACTUAL_RECREATE');
}else{
 need(q.requestIdAfter!==q.requestIdBefore&&q.recreateCommandsAdded===0&&!q.markedRebuilt,'OLD_QUERY_USED_NEW_REQUEST');
 const deferred=test.nativeEvents.find(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='admission-changed-during-probe');need(deferred?.detail.queryRequestId===q.requestIdBefore&&deferred.detail.currentRequestId===q.requestIdAfter&&deferred.detail.queryHostEpoch===deferred.detail.currentHostEpoch,'QUERY_REQUEST_OWNERSHIP_LOG_MISSING');
 const follow=test.psWakeNewIntentFollowup;need(follow?.kind===kind&&follow.phase==='verifying'&&follow.frame.hostSubmission==='frame-accepted'&&test.nativeEvents.some(e=>e.event==='virtual-start-protection'&&e.detail.action==='verification-pending'&&e.detail.requestId===q.requestIdAfter&&e.detail.phase==='verifying'&&e.detail.candidateOutcome==='success'&&e.detail.verificationPending===true&&e.detail.verificationRemainingMs===10000),'NEW_ADMITTED_INTENT_DID_NOT_CREATE_CANDIDATE');
 if(kind==='persona'){
  need(q.requestedPersonaAfter==='elite'&&q.boundPersonaAfter==='dualsense-edge'&&!q.requestedMatchesBound&&q.frameCommandsAdded===0&&q.unboundCommandsAdded===0&&q.normalFrameResult.sourceContextReason==='requested-persona-not-bound'&&q.unboundFrameAfterOff.sourceContextReason==='requested-persona-not-bound','DIFFERENT_REQUESTED_TYPE_REACHED_OLD_TARGET');
  const physical=follow.physicalSource;need(physical?.actualDiscoveryLoop&&physical.actualPhysicalAdmissionConsumer&&physical.physicalMask===1&&physical.selectedSourceMask===1&&physical.publishedSourceMask===1&&physical.completedBoundary&&physical.boundaryEpoch===physical.topologyEpoch&&JSON.stringify(physical.slotReads)==='[2,2,2,2]','ELITE_SOURCE_WAS_NOT_DISCOVERED_AND_ADMITTED_BY_ACTUAL_CONSUMER');
  const old=follow.oldManagedReceipt;need(old?.creates===1&&old.finalCleanupOk&&old.nativeObservedProcessExit&&old.nativeObservedExitCode===0&&old.events.filter(e=>e==='frame').length===6,'OLD_EDGE_RELEASE_BEFORE_NEW_ELITE_NOT_PROVEN');
  need(follow.newProcesses===1&&follow.boundPersona==='elite'&&follow.frames.length===3&&child.creates===1&&child.events.filter(e=>e==='frame').length===2,'NEW_ELITE_TARGET_OR_INPUT_NOT_VERIFIED');
  need(test.nativeEvents.some(e=>e.event==='input-host-xbox-startup'&&e.detail.phase==='xinput-ready'&&e.detail.slot===1&&e.detail.targetHid==='HID\\HIDMAESTRO_VID_045E_PID_0B00&IG_00\\OFFLINE_ELITE'),'ACTUAL_XBOX_STATE_PATH_ID_INDEX_READBACK_MISSING');
 }else need(q.requestedPersonaAfter==='dualsense-edge'&&q.requestedMatchesBound&&follow.newProcesses===0&&child.creates===1&&child.events.filter(e=>e==='frame').length===7&&follow.requestId===q.requestIdAfter,'SAME_PERSONA_REENTRY_DID_NOT_COMPLETE_OWN_NEW_REQUEST');
}
}
// This fixture pair retains independent binding protection under cancellation rollback.
const retainsBinding=options.cancellationRollback===true&&options.psPowerPauseContinuation===true&&
 options.managedInputContract==='current105-terminal29-shared-input-power-v1'&&
 options.pipeCasesSourceSha256===terminal29RecreateRevocationPipeSha256&&
 options.prepareAckCasesSourceSha256==='7829d42f980b234c4b875d359a64e5b8e61ef3913f9c844858f10496ea570a05';
verifyTargetBinding(r.cases[16],retainsBinding?{bindingRollback:false}:options);verifyLateOwnership(r.cases[17],options);verifyLineageReceipt(r.cases[18]);verifyR3ProtectedPs(r.cases[19]);for(const row of r.cases.filter(c=>['natural-return','expired-queued-task','new-same-persona-ticket','unprotected-task-new-ticket'].some(kind=>c.name==='PS-WAKE/protected-boundary/'+kind)))verifyR3BoundaryPs(row);verifyReader(r.cases.find(row=>row.name==='PS-WAKE/read-only-endpoint-enumeration'),options);
if(options.managedInputContract==='current105-terminal26-sdk-lifetime-compact-v1'||options.managedInputContract==='current105-terminal29-shared-input-power-v1')verifyTerminal26ReturnGroups(r);
}
