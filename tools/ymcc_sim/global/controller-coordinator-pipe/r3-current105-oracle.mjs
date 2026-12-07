// Portable exact semantic oracle. It grants no runtime/source/public approval by itself.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {observeCurrentOrderedReport,terminal26RuntimeExpected,terminal29RuntimeExpected,terminal29PsSuspendReport,terminal29RecreateRevocationPipeSha256} from './r3-current105-ordered-observation.mjs';
import {verifyReviewedDisposeBranches} from './r3-reviewed-contract.mjs';
import {verifyOwnershipReturn} from './r3-current-ownership.mjs';
import {verifySharedInputPowerOwners} from '../../../fixtures/input_coordinator_lifecycle/public_power_ownership.mjs';
const root=import.meta.dirname,hash=bytes=>createHash('sha256').update(bytes).digest('hex'),fileHash=file=>hash(fs.readFileSync(file)),read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const need=(value,code)=>{if(!value)throw Error('CURRENT_EXACT_'+code);};const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),key=p=>path.resolve(p).toLowerCase();
const contractFile=root+'/r3-current105-expectations.json';const CONTRACT_SHA256='43f5de340a6ab0abc5fe1362fecbb27745daab7e0d32ef329d89e9107f858b78';need(fileHash(contractFile)===CONTRACT_SHA256,'CONTRACT_CHANGED');const contract=read(contractFile);
export function currentRoles(){return Object.keys(contract.expectations);}
function reviewedRecreatePair(options){
 return options.psPowerPauseContinuation===true&&options.pipeCasesSourceSha256===terminal29RecreateRevocationPipeSha256;
}
function terminal29Expected(role,options){
 if(role==='cancellation'&&reviewedRecreatePair(options)){
  const positive=terminal29RuntimeExpected('positive',options);
  const {mutation,expectedExit,expectedStatus,exactFailures,requiredOriginalPassingInstances}=contract.expectations.cancellation;
  // These five historical failures now pass under independent power and binding guards.
  const protectedChecks=new Set([1398,1401,1444,1935,1937]);
  return {...positive,mutation,expectedExit,expectedStatus,checks:7295,
   traceIdentitySha256:'7b2fcfdb201585b13dfe55823b4c0c52db4fa812daf0ceb861ce5df548cd33ae',
   exactFailures:exactFailures.filter(row=>!protectedChecks.has(row.checkIndex)),
   requiredOriginalPassingInstances:[...requiredOriginalPassingInstances,...exactFailures.filter(row=>protectedChecks.has(row.checkIndex)).map(row=>({...row,passed:true}))],
   boundaries:{pre:{...positive.boundaries.pre,checks:6674},post:{...positive.boundaries.post,checks:7295}}};
 }
 // Keep the reviewed fault identities and use the positive trace envelope only
 // for the fixture pairs actually observed for each mutation.
 if((role==='psOwnership'||role==='psBinding')&&(reviewedRecreatePair(options)||
    (options.psPowerPauseContinuation===true&&options.pipeCasesSourceSha256==='22124869e16f5e4929721e83252f1417d3d9b1e15d3da4cd1e1452214592a576'))){
  const positive=terminal29RuntimeExpected('positive',options);
  const {mutation,expectedExit,expectedStatus,exactFailures,requiredOriginalPassingInstances}=contract.expectations[role];
  return {...positive,mutation,expectedExit,expectedStatus,exactFailures,requiredOriginalPassingInstances};
 }
 return terminal29RuntimeExpected(role,options);
}
export function currentExpected(role,options={}){const id=options.managedInputContract;need(id===undefined||['current105-exact21-v1','current105-terminal22-v1','current105-terminal23-sd-decoder-v1','current105-terminal26-sdk-lifetime-compact-v1','current105-terminal29-shared-input-power-v1'].includes(id),'UNKNOWN_MANAGED_CONTRACT');const e=id==='current105-terminal29-shared-input-power-v1'?terminal29Expected(role,options):id==='current105-terminal26-sdk-lifetime-compact-v1'?terminal26RuntimeExpected(role):contract.expectations[role];need(e,'UNKNOWN_ROLE');return structuredClone(e);}
export function normalizedCurrentTrace(report){const counts=new Map();return report.assertionTrace.map((row,index)=>{need(row.checkIndex===index+1,'CHECK_INDEX_CHANGED');const k=JSON.stringify([row.case,row.nameOccurrence,row.assertion]),assertionOccurrence=(counts.get(k)??0)+1;counts.set(k,assertionOccurrence);return {...row,assertionOccurrence,id:JSON.stringify([row.case,row.nameOccurrence,row.assertion,assertionOccurrence])};});}
export function verifyCurrentSemantics(role,report,options={}){
 const expected=currentExpected(role,{...options,psSuspendScope:terminal29PsSuspendReport(report,options)});need(report&&report.forbiddenIo===0&&report.fullTranslationUnit===true&&report.normalProductMainExecuted===false&&report.realDeviceIo===false&&!report.exception,'OFFLINE_COMPLETED_REPORT_REQUIRED');
 const observation=observeCurrentOrderedReport(report,options);need(new Set(report.cases.map(row=>row.name)).size===expected.uniqueNames,'SOURCE_UNIQUE_CASE_NAMES_REQUIRED');need(report.status===expected.expectedStatus,'EXPECTED_ORIGINAL_STATUS_REQUIRED');need(report.checks===expected.checks&&report.cases.length===expected.cases,'COMPLETE_CURRENT_CHECK_AND_CASE_COUNTS_REQUIRED');
 const currentCancellation=role==='cancellation'&&options.managedInputContract==='current105-terminal29-shared-input-power-v1'&&reviewedRecreatePair(options);
 if((role==='positive'||role==='psBinding'||role==='psOwnership'||currentCancellation)&&options.managedInputContract==='current105-terminal29-shared-input-power-v1'&&options.pipeCasesSourceSha256===terminal29RecreateRevocationPipeSha256){
  const receipt=report.cases[11]?.psRecreateRevokedBeforeWrite;
  need(receipt?.entered===true&&receipt.returned===false&&receipt.commandsAdded===0&&receipt.previousPinValid===true&&
   receipt.pinValidAtRevocation===true&&receipt.retainedPinValid===true&&receipt.revisionUnchanged===true,'RECREATE_REVOKED_BEFORE_WRITE_RECEIPT_REQUIRED');
 }
 const trace=normalizedCurrentTrace(report),shape=trace.map(row=>[row.sourceOrdinal,row.nameOccurrence,row.case,row.assertion,row.assertionOccurrence]);need(hash(JSON.stringify(shape))===expected.traceIdentitySha256,'EXACT_COMPLETE_ASSERTION_OCCURRENCES_REQUIRED');
 const expectedFailed=new Set(expected.exactFailures.map(row=>row.id));need(expectedFailed.size===expected.exactFailures.length,'DUPLICATE_EXPECTATION');
 need(equal(trace.filter(row=>!row.passed).map(row=>row.id).sort(),[...expectedFailed].sort()),'EXACT_CURRENT_FAILURE_INSTANCES_REQUIRED');for(const row of trace)need(row.passed===!expectedFailed.has(row.id),'EVERY_CURRENT_PASS_AND_FAIL_STATE_REQUIRED');
 for(const wanted of expected.requiredOriginalPassingInstances)need(trace.some(row=>row.id===wanted.id&&row.passed),'ORIGINAL_EXECUTED_PASS_INSTANCE_REQUIRED');
 if(expected.boundaries){
  const before=report.orderedReturn.preTargetReturnBody,after=report.orderedReturn.postTargetReturnTail;
  for(const [actual,wanted]of [[before,expected.boundaries.pre],[after,expected.boundaries.post]]){
   need(actual.afterSourceOrdinal===wanted.ordinal&&actual.checks===wanted.checks&&actual.lastCaseName===wanted.lastCaseName&&actual.resources.msiModeDebt===wanted.msiModeDebt,'TERMINAL26_EXACT_RESOURCE_BOUNDARY_REQUIRED');
   for(const field of ['hostHandle','pipeHandle','pipeConnected','prepared','quarantined','visibility','psRetirement','msiSdDebt','workRequested','workInFlight'])need(actual.resources[field]===false,'TERMINAL26_LOCAL_RESOURCE_STILL_OWNED');
   need(actual.resources.childObservers===0&&actual.resources.workQueue===0,'TERMINAL26_CHILD_OR_WORK_NOT_RETURNED');
  }
  need(Number.isSafeInteger(before.resources.msiModeDebtEpisode)&&before.resources.msiModeDebtEpisode>0&&after.resources.msiModeDebtEpisode===before.resources.msiModeDebtEpisode+1,'TERMINAL26_MSI_DEBT_EPISODE_REQUIRED');
  const debt=report.cases.at(-1).retainedDebtProof;need(debt?.returnDebtEpisodeId===after.resources.msiModeDebtEpisode&&debt.retained.length>0&&debt.retained.every(row=>row.returnDebtRetained===true)&&debt.discharged.length===0,'TERMINAL26_UNRETURNED_MSI_DEBT_WITNESS_REQUIRED');
 }else{
 need(report.orderedReturn.preTargetReturnBody.afterSourceOrdinal===100&&report.orderedReturn.preTargetReturnBody.lastCaseName==='OFF-LIFECYCLE/MSI-return-unproven'&&report.orderedReturn.preTargetReturnBody.resources.msiModeDebt===true&&report.orderedReturn.preTargetReturnBody.resources.msiModeDebtEpisode>0,'ORIGINAL_BODY_MSI_DEBT_WITNESS_REQUIRED');
 need(report.orderedReturn.postTargetReturnTail.afterSourceOrdinal===105,'SEPARATE_TAIL_OBSERVATION_REQUIRED');need(report.orderedReturn.postTargetReturnTail.resources.spawnCount===expected.expectedOwnedChildren,'ACTUAL_CURRENT_CHILD_COUNT_REQUIRED');
 }
 need(report.orderedReturn.postTargetReturnTail.resources.spawnCount===expected.expectedOwnedChildren,'ACTUAL_CURRENT_CHILD_COUNT_REQUIRED');
 verifyReviewedDisposeBranches(report);verifyOwnershipReturn(report,role==='psOwnership');
 if(currentCancellation){
  need(expected.exactFailures.length===10&&expected.requiredOriginalPassingInstances.length===19,'ALL_ORIGINAL29_ACCOUNTED');
  for(const [kind,commands,reason] of [
   ['off',1,'target-binding-changed-during-probe'],['exit',0,'admission-changed-before-rebuild'],
   ['power',0,'admission-changed-during-probe'],['generation',0,'admission-changed-during-probe'],
   ['persona',1,'target-binding-changed-during-probe'],['reentry',0,'admission-changed-before-rebuild'],
   ['target',1,'target-binding-changed-during-probe'],
  ]){
   const row=report.cases.find(c=>c.psWakeCancellation?.kind===kind),q=row?.psWakeCancellation;
   need(q?.callbackExecuted===true&&q.probeCalls===(kind==='generation'||kind==='target'?2:1)&&
    q.markedRebuilt===false&&q.rearmRequested===false&&q.recreateCommandsAdded===commands&&q.directRecreateReturned===(commands===1),
    'CURRENT_CANCELLATION_CALLBACK_REQUIRED');
   const observed=reason=>row.nativeEvents.some(e=>e.event==='ps-wake-rearm-deferred'&&e.detail?.reason===reason&&
    e.detail.queryRequestId===q.requestIdBefore&&e.detail.currentRequestId===q.requestIdAfter);
   need(observed(reason),'CURRENT_CANCELLATION_GUARD_EVENT_REQUIRED');
   if(kind==='power'){
    const successor=row.psWakeSameGenerationSuccessor;
    need(observed('admission-paused-during-probe')&&successor?.queries===2&&successor.sameArmTick===true&&
     successor.suspendSerial===1&&successor.transientNoticeDelivered===true&&successor.resumedFrame?.hostSubmission==='frame-accepted',
     'CURRENT_CANCELLATION_POWER_SUCCESSOR_REQUIRED');
   }
   if(kind==='target'){
    const binding=row.psWakeBindingGeneration;
    need(binding?.sameRootInstanceId===true&&Number.isSafeInteger(binding.beforeGeneration)&&binding.beforeGeneration>0&&
     Number.isSafeInteger(binding.afterGeneration)&&binding.afterGeneration>binding.beforeGeneration&&binding.retiredQueryDeferred===true&&
     binding.oldQueryMarkedReady===false&&binding.currentFrame?.hostSubmission==='frame-accepted','CURRENT_CANCELLATION_BINDING_SUCCESSOR_REQUIRED');
   }
  }
 }else if(role==='cancellation'){
  need(expected.exactFailures.length===15&&expected.requiredOriginalPassingInstances.length===14&&expected.exactFailures.length+expected.requiredOriginalPassingInstances.length===29,'ALL_ORIGINAL29_ACCOUNTED');
  for(const kind of ['off','exit','power','generation','persona','reentry']){const row=report.cases.find(c=>c.psWakeCancellation?.kind===kind),q=row?.psWakeCancellation;need(q?.callbackExecuted===true&&q.probeCalls===(kind==='generation'?2:1)&&q.markedRebuilt===false&&q.rearmRequested===false,'ORIGINAL_CALLBACK_PROBE_REQUIRED');const held=['exit','generation','reentry'].includes(kind);need(q.recreateCommandsAdded===(held?0:1),'SOURCE_REVIEWED_RECREATE_POLARITY_REQUIRED');need(row.nativeEvents.some(e=>e.event==='ps-wake-rearm-deferred'&&e.detail.reason==='admission-changed-before-rebuild'&&e.detail.queryRequestId===q.requestIdBefore&&e.detail.currentRequestId===q.requestIdAfter),'ORIGINAL_CANCELLATION_GUARD_EVENT_REQUIRED');if(kind==='exit')need(q.directRecreateReturned===false,'CURRENT_EXIT_RESERVATION_GUARD_MUST_REJECT');}
 }
 return {status:'CURRENT_EXACT_SEMANTIC_INSTANCES_MATCHED',role,observed:observation.observed,exactFailedInstances:expected.exactFailures.length,requiredOriginalPassingInstances:expected.requiredOriginalPassingInstances.length,originalCancellation29Accounted:role==='cancellation'?29:null,allTracePassAndFailStatesChecked:true,nativeExecutionProvenanceVerified:false,fullPublicConsumerAccepted:false,publicSingle60Accepted:false};
}
function verifyBindingGroup(rows,expected,hashFile){need(Array.isArray(rows)&&rows.length===expected.length,'CHILD_BINDING_MEMBERSHIP_REQUIRED');for(let index=0;index<rows.length;index++){const row=rows[index],wanted=expected[index];need(row.matched===true&&key(row.path)===key(wanted.path)&&row.sha256===wanted.sha256,'CHILD_EXACT_BINDING_ROW_REQUIRED');need(hashFile(row.path)===row.sha256,'CHILD_BOUND_FILE_CHANGED');}}
export function verifyCurrentChildren(role,report,managed,nativePid,{hashFile=fileHash,...options}={}){
 const {managedInputContract}=options;
 const expected=currentExpected(role,options),collected=[];function visit(value){if(!value||typeof value!=='object')return;if(value.buildReceiptSha256&&value.inputManifestSha256&&value.processId){collected.push(value);return;}for(const child of Object.values(value))if(child&&typeof child==='object')visit(child);}visit(report.cases);
 const children=new Map();for(const row of collected){const token=JSON.stringify([row.processId,row.startupNonce]),old=children.get(token);need(!old||equal(old,row),'DUPLICATE_CHILD_RECEIPT_CONTRADICTS');children.set(token,row);}
 need(children.size===expected.expectedOwnedChildren,'ALL'+expected.expectedOwnedChildren+'_ACTUAL_OWNED_CHILDREN_REQUIRED');need(Number.isInteger(nativePid)&&nativePid>0,'EXACT_NATIVE_PARENT_REQUIRED');
 const m=managed.inputBindings,bindingGroups={sourceOriginals:m.sources.map(row=>({path:row.path,sha256:row.sha256})),sourceSnapshots:m.sources.map(row=>({path:row.snapshot,sha256:row.sha256})),generated:m.generatedInputs,runtimeArtifacts:managed.runtimeArtifacts},allowedTools=new Map(m.toolchainAllowlist.map(row=>[key(row.path),row.sha256]));const manifestHash=hashFile(managed.manifestPath),dllHash=hashFile(managed.fixtureDll);let bindingHashReads=0,loadedHashReads=0;
 const ledger=[];for(const c of children.values()){
  need(c.nativeObservedProcessExit===true&&Number.isInteger(c.nativeObservedExitCode)&&c.finalCleanupAttempted===true&&typeof c.finalCleanupOk==='boolean','ACTUAL_OWNED_EXIT_AND_CLEANUP_OBSERVATION_REQUIRED');need(c.parentPid===nativePid&&Number.isInteger(c.processId)&&c.processId>0&&typeof c.startupNonce==='string'&&c.startupNonce.length>0,'ACTUAL_PARENT_AND_NONCE_REQUIRED');
  need(c.status==='OBSERVED'&&c.failure===null&&c.realSdkLoaded===false&&c.hardwareIo===false&&c.productMainExecuted===false,'SDK_FREE_ACTUAL_CHILD_REQUIRED');need(c.actualProductionHostSessionConsumer===true&&c.actualProductionMessageCodec===true&&c.actualProductionParentProcessLifetime===true&&c.actualProductionPipeLoop===true,'ACTUAL_MANAGED_CONSUMERS_REQUIRED');need(c.buildReceiptSha256===manifestHash&&c.inputManifestSha256===managed.inputManifestSha256,'CHILD_BUILD_AND_INPUT_BINDING_REQUIRED');
  for(const stage of ['startupBindings','finalBindings']){const bindings=c[stage];need(bindings&&Array.isArray(bindings.loadedAssemblies),'BOTH_ACTUAL_BINDING_STAGES_REQUIRED');for(const [group,wanted]of Object.entries(bindingGroups)){if(group==='runtimeArtifacts'&&stage==='finalBindings'){need(bindings.runtimeArtifacts===undefined,'FINAL_RUNTIME_GROUP_NOT_EMITTED_BY_ORIGINAL_SOURCE');for(const row of wanted){need(hashFile(row.path)===row.sha256,'PARENT_FINAL_RUNTIME_ARTIFACT_CHANGED');}continue;}verifyBindingGroup(bindings[group],wanted,hashFile);bindingHashReads+=wanted.length;}
   let own=0;const seen=new Set();for(const row of bindings.loadedAssemblies){need(!seen.has(key(row.path)),'DUPLICATE_LOADED_ASSEMBLY');seen.add(key(row.path));need(hashFile(row.path)===row.sha256,'ACTUAL_LOADED_ASSEMBLY_CHANGED');loadedHashReads++;if(row.ownAssembly){need(key(row.path)===key(managed.fixtureDll)&&row.sha256===dllHash&&row.assembly==='Fixture','WRONG_OWN_ASSEMBLY');own++;}else need(allowedTools.get(key(row.path))===row.sha256&&/^System(?:\.|$)|^Microsoft\.Win32\./.test(row.assembly),'NON_BCL_OR_UNBOUND_LOADED_ASSEMBLY');}need(own===1,'ONE_ACTUAL_OWN_ASSEMBLY_REQUIRED');
  }
  ledger.push({pid:c.processId,parentPid:c.parentPid,exitCode:c.nativeObservedExitCode,finalCleanupOk:c.finalCleanupOk,actualStartupAndFinalBindingsVerified:true});
 }
 const publicPowerOwnership=managedInputContract==='current105-terminal29-shared-input-power-v1'?verifySharedInputPowerOwners(report,{nativePid,children:[...children.values()]}):null;
 return {status:'ALL_CURRENT_OWNED_CHILD_BINDINGS_AND_ASSEMBLIES_VERIFIED',children:ledger,ownedChildren:children.size,receiptOccurrences:collected.length,bindingHashReads,loadedHashReads,allSourceOriginalAndSnapshotGroupsVerified:true,...(publicPowerOwnership?{publicPowerOwnership}:{})};
}
