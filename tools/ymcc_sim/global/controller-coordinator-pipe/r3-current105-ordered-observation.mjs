// Ordered trace contract. Counts of checks and children come only from a report.
// This module cannot promote static projection or JS samples to native execution.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const hashSource=bytes=>createHash('sha256').update(bytes).digest('hex');
const planBytes=fs.readFileSync(new URL('./r3-current105-source-order.json',import.meta.url));if(hashSource(planBytes)!=='9ce43009e475c3bc935f2698ed7febeabce9958e58176d87b2003625bae431f1')throw Error('CURRENT_ORDERED_SOURCE_PLAN_CHANGED');const sealed=JSON.parse(planBytes.toString('utf8'));
const need=(value,code)=>{if(!value)throw Error('CURRENT_ORDERED_'+code);};
const terminal29Contract='current105-terminal29-shared-input-power-v1';
const terminal29File=new URL('./r3-terminal29-runtime-expectations.json',import.meta.url);
function terminal29Data(){const bytes=fs.readFileSync(terminal29File);need(hashSource(bytes)==='2afe29cc6995c8ddc343a189cfe33820d0b9166b831bddffab147d23638c7b03','TERMINAL29_CONTRACT_CHANGED');const value=JSON.parse(bytes.toString('utf8'));need(value.kind==='EXACT_TERMINAL29_SHARED_POWER_SOFTWARE_RUNTIME_EXPECTATIONS'&&value.managedInputContract===terminal29Contract&&value.publicRuntimeAccepted===false&&value.sourceApprovalGranted===false,'TERMINAL29_SCOPE_REQUIRED');return value;}
const terminal29PsPauseFile=new URL('./r3-terminal29-ps-pause-expectations.json',import.meta.url);
export const terminal29RecreateRevocationPipeSha256='af8e05bc242dcef1bf6ca1fc8af5691d74c052adf8af5a9c157ec1a80cb4c591';
function terminal29PsPauseData(){
 const bytes=fs.readFileSync(terminal29PsPauseFile);
 need(hashSource(bytes)==='d3e80924e0356ccf8ecc73110f37f9bff94dcde061cb2bf3eef119bf4774f029','TERMINAL29_PS_PAUSE_CONTRACT_CHANGED');
 const value=JSON.parse(bytes.toString('utf8'));
 need(value.kind==='EXACT_TERMINAL29_PS_POWER_PAUSE_EXPECTATION'&&value.baseline===hashSource(fs.readFileSync(terminal29File)),'TERMINAL29_PS_PAUSE_BASELINE_REQUIRED');
 return value;
}
export function terminal29PsSuspendReport(report,options={}){
 return options.managedInputContract===terminal29Contract&&options.psPowerPauseContinuation===true&&
  report?.cases?.[11]?.psWakeSameGenerationSuccessor!==undefined;
}
export function terminal29RuntimeExpected(role,options={}){
 const baseline=terminal29Data(),wanted=(options.psPowerPauseContinuation===true?terminal29PsPauseData():baseline).expectations[role];
 need(wanted,'TERMINAL29_ROLE_NOT_QUALIFIED');
 const expected=structuredClone(wanted);
 const deferredPsStop=options.pipeCasesSourceSha256==='22124869e16f5e4929721e83252f1417d3d9b1e15d3da4cd1e1452214592a576'||
  (role==='positive'&&options.pipeCasesSourceSha256===terminal29RecreateRevocationPipeSha256);
 if(deferredPsStop)need(options.prepareAckCasesSourceSha256==='7829d42f980b234c4b875d359a64e5b8e61ef3913f9c844858f10496ea570a05','TERMINAL29_DEFERRED_PS_STOP_FIXTURE_PAIR_REQUIRED');
 const pcHelloExpiryChecks=role==='positive'&&options.psPowerPauseContinuation===true&&[
  'd93fb1b79604647f89620c35d4444ace823a0e9524e2e7a61d424e0064cd6bd2',
  // The return transaction IDs add report fields without changing the assertions.
  '6d4fbd4a52c274c3736b2bf0f0a979ae1d1f3b727b12109caee0788411c72abf',
  '6a082f627bca2abb92303cde58419a8a703218bedb2806d5fe0a49fda6c2a079',
  // The separately selected PC wake case does not change the default trace.
  '92a44a772f434bcc421e028425ed2d4ef6496c51ae3642a77b7629f3f4ecaf95',
  '473876cc550f74ced27b90c7fcab46ac4fa84b80160f7b508bed39d8e48e37ca',
  // The offline mouse handoff stops the current owner without changing the trace.
  'cc2fffe6570270df6a7e373027124e33f6f9f1e4cbfc6cd830e9c0638f878767',
 ].includes(options.pipeCasesSourceSha256);
 if(role==='positive'&&options.psPowerPauseContinuation===true&&deferredPsStop){
  expected.checks=7291;
  expected.traceIdentitySha256='919367ac68f0f960edf324536000013ffeb5b0389d92841559952f666bc68124';
  expected.boundaries.pre.checks=6670;
  expected.boundaries.post.checks=7291;
  expected.countsOrigin='Deferred PS Stop receipt and exact owner settlement through the original OFF verification, including the queued lifecycle drains.';
 }else if(pcHelloExpiryChecks){
  // Three PC HELLO expiry assertions precede both resource boundaries.
  expected.checks=7276;
  expected.traceIdentitySha256='84901badc830c80fc6d8149233659d23f56171d9c24812332d89d88bd7e9ee16';
  expected.boundaries.pre.checks=6658;
  expected.boundaries.post.checks=7276;
  expected.countsOrigin='PS suspend continuation plus three reviewed PC HELLO expiry assertions (case 68).';
 }else if(options.psSuspendScope===true){
  need(role==='positive'&&options.psPowerPauseContinuation===true,'TERMINAL29_PS_SUSPEND_SCOPE_REQUIRED');
  // The only changed ordered occurrence is case 12. Both debt boundaries stay fixed.
  expected.checks=7273;
  expected.traceIdentitySha256='2ecec9e5b2161b5bb222387998d568fb167373e132d41153d3357222eb2fd66a';
  expected.boundaries.pre.checks=6655;
  expected.boundaries.post.checks=7273;
  expected.countsOrigin='PS suspend and revision-only continuation (case 12); all other assertion occurrences unchanged.';
 }
 return expected;
}
const terminal26Contract='current105-terminal26-sdk-lifetime-compact-v1';
const terminal26File=new URL('./r3-terminal26-runtime-expectations.json',import.meta.url);
const terminal26Sha256='42a59c8226fb5852cd7d19b57fd9b1036cfe26d4e1482f84252df993f5325842';
let terminal26Sealed;
function terminal26Data(){
 if(!terminal26Sealed){const bytes=fs.readFileSync(terminal26File);need(hashSource(bytes)===terminal26Sha256,'TERMINAL26_CONTRACT_CHANGED');const value=JSON.parse(bytes.toString('utf8'));need(value.kind==='EXACT_TERMINAL26_SOFTWARE_RUNTIME_EXPECTATIONS'&&value.managedInputContract===terminal26Contract&&value.publicRuntimeAccepted===false&&value.sourceApprovalGranted===false,'TERMINAL26_SCOPE_REQUIRED');terminal26Sealed=value;}
 return terminal26Sealed;
}
function planFor(options={}){
 const id=options.managedInputContract;need(id===undefined||['current105-exact21-v1','current105-terminal22-v1','current105-terminal23-sd-decoder-v1',terminal26Contract,terminal29Contract].includes(id),'UNKNOWN_MANAGED_CONTRACT');
 return id===terminal29Contract?terminal29Data().sourceOrder:id===terminal26Contract?terminal26Data().sourceOrder:sealed;
}
export function terminal26RuntimeExpected(role){const wanted=terminal26Data().expectations[role];need(wanted,'TERMINAL26_ROLE_NOT_QUALIFIED');return structuredClone(wanted);}
export function currentOrderedPlan(options={}){return structuredClone(planFor(options).occurrences);}
export function observeCurrentOrderedReport(report,options={}){
 const selected=planFor(options),expected=currentOrderedPlan(options);
 need(selected.kind==='STATIC_SOURCE_PROJECTION_NOT_NATIVE_EXECUTION','STATIC_PLAN_LABEL_REQUIRED');
 need(Array.isArray(report?.cases)&&report.cases.length===expected.length,'COMPLETE_SOURCE_OCCURRENCES_REQUIRED');
 need(Array.isArray(report.assertionTrace)&&Array.isArray(report.failures),'ORIGINAL_TRACES_REQUIRED');
 const cases=report.cases.map((actual,index)=>{const row=expected[index];need(actual.name===row.name,'SOURCE_ORDER_CHANGED:'+row.sourceOrdinal);need(actual.sourceOrdinal===row.sourceOrdinal&&actual.nameOccurrence===row.nameOccurrence,'CASE_OCCURRENCE_CHANGED:'+row.sourceOrdinal);return {...structuredClone(actual),occurrenceId:row.occurrenceId};});
 const assertions=new Map(),checkCounts=new Map();let previous=1;
 const assertionTrace=report.assertionTrace.map((actual,index)=>{
  need(actual.checkIndex===index+1,'RUNTIME_CHECK_SEQUENCE_CHANGED');
  const row=expected[actual.sourceOrdinal-1];
  need(row&&actual.case===row.name&&actual.nameOccurrence===row.nameOccurrence&&typeof actual.assertion==='string'&&actual.assertion.length>0&&typeof actual.passed==='boolean','ASSERTION_OCCURRENCE_REQUIRED');
  need(actual.sourceOrdinal>=previous,'CHECK_CASE_ORDER_CHANGED');previous=actual.sourceOrdinal;
  const key=JSON.stringify([row.sourceOrdinal,actual.assertion]),occurrence=(assertions.get(key)??0)+1;assertions.set(key,occurrence);checkCounts.set(row.sourceOrdinal,(checkCounts.get(row.sourceOrdinal)??0)+1);
  return {...structuredClone(actual),occurrenceId:row.occurrenceId,assertionOccurrence:occurrence};
 });
 need(report.checks===assertionTrace.length,'RUNTIME_CHECK_TOTAL_DIFFERS');
 need(expected.every(row=>checkCounts.has(row.sourceOrdinal)),'UNOBSERVED_CASE_CHECKS');
 const failed=report.assertionTrace.filter(row=>!row.passed);
 need(failed.length===report.failures.length&&report.failures.every((failure,index)=>{const actual=failed[index];return failure.case===actual.case&&failure.assertion===actual.assertion&&failure.sourceOrdinal===actual.sourceOrdinal&&failure.nameOccurrence===actual.nameOccurrence&&failure.checkIndex===actual.checkIndex;}),'ORIGINAL_FAILURES_CHANGED');
 need(report.status===(failed.length?'FAIL':'PASS'),'STATUS_CONTRADICTS_BUSINESS_ASSERTIONS');
 const boundary=report.orderedReturn?.preTargetReturnBody,post=report.orderedReturn?.postTargetReturnTail;
 need(boundary?.afterSourceOrdinal===selected.preTargetReturnBodyBoundary&&post?.afterSourceOrdinal===expected.length,'SEPARATE_DEBT_BOUNDARIES_REQUIRED');
 need(boundary.lastCaseName===expected[boundary.afterSourceOrdinal-1].name&&post.lastCaseName===expected.at(-1).name,'BOUNDARY_CASE_CHANGED');
 need(boundary.checks===assertionTrace.filter(row=>row.sourceOrdinal<=selected.preTargetReturnBodyBoundary).length&&post.checks===report.checks,'BOUNDARY_CHECK_OFFSET_DIFFERS');
 need(typeof boundary.resources?.msiModeDebt==='boolean'&&typeof post.resources?.msiModeDebt==='boolean','OBSERVED_DEBT_VALUES_REQUIRED');
 need(Array.isArray(boundary.nativeEvents)&&Array.isArray(post.nativeEvents),'BOUNDARY_RAW_EVENTS_REQUIRED');
 return {status:'ORDERED_OBSERVATION_ONLY',businessAcceptancePerformed:false,originalStatus:report.status,cases,assertionTrace,failures:structuredClone(report.failures),orderedReturn:structuredClone(report.orderedReturn),observed:{cases:cases.length,uniqueNames:new Set(cases.map(row=>row.name)).size,checks:report.checks},expectedRuntimeChecks:null,expectedOwnedChildren:null,partitionClosureVerified:false};
}
export function verifyPreTargetReturnBodyWitness(boundary){
 need(boundary?.afterSourceOrdinal===sealed.preTargetReturnBodyBoundary&&boundary.lastCaseName==='OFF-LIFECYCLE/MSI-return-unproven','LEGACY_WITNESS_POSITION_CHANGED');
 need(boundary.resources?.msiModeDebt===true,'LEGACY_MODE_DEBT_WITNESS_LOST');
 need(Number.isSafeInteger(boundary.resources.msiModeDebtEpisode)&&boundary.resources.msiModeDebtEpisode>0,'LEGACY_DEBT_EPISODE_MISSING');
 return {status:'PRE_TARGET_RETURN_BODY_DEBT_WITNESS_ONLY',postTailPolarityRequired:null,partitionClosureVerified:false};
}
// Read the original producer's mutation-to-business-assertion contract as data.
export function currentSourceMutationAssertions(producer){
 need(hashSource(producer)==='880d6734d536e4c12cea53cb61572bae230aea640096236badc328076d0a1346','ORIGINAL_MUTATION_PRODUCER_REQUIRED');
 const marker='const expectedMutationAssertion=(',start=producer.indexOf(marker),end=producer.indexOf(')[mutation];',start);need(start>=0&&end>start,'ORIGINAL_MUTATION_MAP_REQUIRED');const object=JSON.parse(producer.slice(start+marker.length,end));need(object&&typeof object==='object','MUTATION_MAP');return object;
}
export function verifyCurrentBusinessEnvelope(report,{execution,mutation=null,producerSource}={}){
 // Callers still own executable/managed/build provenance and must bind the raw
 // files. An exception, failed compilation, timeout or launch is never a fault.
 need(execution?.stage==='native-runtime'&&execution.compiledSuccessfully===true&&execution.timedOut===false&&execution.signal===null&&execution.launchError===null,'SUCCESSFUL_BUILD_AND_COMPLETE_NATIVE_EXECUTION_REQUIRED');
 need(report?.forbiddenIo===0&&report.fullTranslationUnit===true&&report.normalProductMainExecuted===false&&report.realDeviceIo===false&&!report.exception,'ORIGINAL_OFFLINE_EXECUTION_FLAGS_REQUIRED');
 const observation=observeCurrentOrderedReport(report),mutations=currentSourceMutationAssertions(producerSource);verifyPreTargetReturnBodyWitness(report.orderedReturn.preTargetReturnBody);
 if(mutation){need(Object.hasOwn(mutations,mutation),'UNKNOWN_MUTATION');need(execution.exitCode===1&&report.status==='FAIL'&&report.failures.length>0,'REAL_BUSINESS_FAILURE_REQUIRED');need(report.failures.some(row=>row.assertion===mutations[mutation]),'EXPECTED_ORIGINAL_BUSINESS_ASSERTION_NOT_FAILED');}
 else need(execution.exitCode===0&&report.status==='PASS'&&report.failures.length===0,'POSITIVE_BUSINESS_ASSERTIONS_FAILED');
 return {status:'ORDERED_SOURCE_AND_ORIGINAL_FAULT_ENVELOPE_ONLY',fullOriginalBusinessFaultSetVerified:false,fullCurrentConsumerAccepted:false,nativeExecutionProvenanceVerified:false,originalBusinessFailures:structuredClone(report.failures),observed:observation.observed,expectedRuntimeChecks:null,expectedOwnedChildren:null,partitionClosureVerified:false,publicSingle60Accepted:false};
}
