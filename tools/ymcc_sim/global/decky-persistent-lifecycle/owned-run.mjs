import {simulationCorePath} from '../release-host-environment.mjs';
import {typedIds,verifyDeferredResourceGroup,verifyDeferredResourceProof} from './typed-binding-gate.mjs';
import {OBSERVER_PUBLICATION_GENERATOR,OBSERVER_PUBLICATION_SOURCE,steamSessionObserverPublication} from '../../../fixtures/steam_session_observer_publication.mjs';
import {cppBlock,uniqueAnchor,extractDeckyReady,deckyReadyFixtureDelivery} from '../decky-update-recovery/native-source-admission.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {OWNED_ID,OWNED_SOURCES,OWNED_INPUTS,ownedToolDeclaration,standaloneOwnedToolDeclaration} from './owned-adapter.mjs';
import {startOwnedRawProducer} from './raw-owned-producer.mjs';

// Reviewed registration/result pairs from the unchanged original native producer.
// Added source cases require review; counts derive from this single contract.
export const ORIGINAL_CASES=Object.freeze([
 {
  "registrationId": "native.typed-runtime-live-watch",
  "id": "native.typed-runtime-drains-live-watch-without-extra-reader-thread"
 },
 {
  "registrationId": "native.typed-stalled-binding-stop",
  "id": "native.typed-stalled-binding-stop-before-fixture-release"
 },
 {
  "registrationId": "native.typed-stalled-binding-descendants",
  "id": "native.typed-stalled-binding-descendants-stop-before-release"
 },
 {
  "registrationId": "native.typed-rejected-final-admission",
  "id": "native.typed-rejected-final-admission-releases-watch-before-off"
 },
 {
  "registrationId": "native.typed-ready-rebind",
  "id": "native.typed-ready-rebind-keeps-original-owned-loader"
 },
 {
  "registrationId": "native.typed-retained-ready-rebind",
  "id": "native.typed-retained-ready-rebind-never-starts-loader"
 }
]);
export const ORIGINAL_IDS=Object.freeze(ORIGINAL_CASES.map(row=>row.id));
export const ORIGINAL_REGISTRATION_IDS=Object.freeze(ORIGINAL_CASES.map(row=>row.registrationId));
// Select the unchanged six-case parent scope explicitly. New producer cases
// retain their independent full entry and cannot silently alter this receipt.
export const ORIGINAL_SELECTION=ORIGINAL_REGISTRATION_IDS.join(',');
export function originalReadyConsumer(source,{write=false}={}){
 const origin='native/main.cpp',file=path.join(source,origin),text=fs.readFileSync(file,'utf8');
 const ready=extractDeckyReady(text);
 const target=path.join(source,'native/decky_wake_ready_consumer.inc'),expected=ready.code+'\n';
 if(write)fs.writeFileSync(target,expected);assert.equal(fs.readFileSync(target,'utf8'),expected,'ORIGINAL_READY_CONSUMER_BYTES');
 return {...pin(target),origin,originSha256:sha(fs.readFileSync(file)),slice:{begin:ready.index,end:ready.index+ready.code.length,appendNewline:true},bytePreserved:true};
}


// This generated include is used by the original shared preamble too. Bind
// its exact current product slice rather than trusting a generated filename.
export function originalCommittedReadyConsumer(source,{write=false}={}){
 const origin='native/main.cpp',file=path.join(source,origin),text=fs.readFileSync(file,'utf8');
 // Some frozen sources contain only a committed consumer; retain that extract below.
 if(text.includes('static bool deckySidebarResumeAfterIntent(const ymcc::sleeppower::SharedPowerV1&')){
  const ready=extractDeckyReady(text),expected=deckyReadyFixtureDelivery(ready);
  const target=path.join(source,'native/decky_wake_committed_consumer.inc');
  if(write)fs.writeFileSync(target,expected);assert.equal(fs.readFileSync(target,'utf8'),expected,'ORIGINAL_PUBLIC_READY_CONSUMER_BYTES');
  return {...pin(target),origin,originSha256:sha(fs.readFileSync(file)),slice:{begin:ready.deliveryAt,end:ready.deliveryAt+ready.delivery.length},bytePreserved:false,entry:'public-ready',adaptation:'Exact public delivery with an explicit fixture power port; OS dispatch is not executed.'};
 }
 const matches=[...text.matchAll(/case WM_POWER_RESUME_COMMIT:[\s\S]*?(?=\n\s*case WM_POWER_INPUT_RECOVER:)/g)];
 assert.equal(matches.length,1,'ORIGINAL_COMMITTED_READY_EVENT_UNIQUE');const commit=matches[0];
 assert(commit[0].includes('PowerLifecycle::Ready'),'ORIGINAL_COMMITTED_READY_GUARD_REQUIRED');
 const direct='g_deckySidebarRuntime.requestBindingRefresh(currentPowerGeneration())',shared='deckySidebarResumeAfterIntent(currentPowerGeneration(),"committed-ready")',captured='deckySidebarResumeAfterIntent(generation,"committed-ready")',call=commit[0].includes(captured)?captured:commit[0].includes(shared)?shared:direct;
 assert.equal(commit[0].split(call).length-1,1,'ORIGINAL_COMMITTED_READY_CALL_UNIQUE');
 const begin=commit[0].indexOf('// YMCC Decky:'),end=commit[0].indexOf('ipc_emit("power.resumed"');
 assert(begin>=0&&end>begin,'ORIGINAL_COMMITTED_READY_SLICE_REQUIRED');
 const capturedBegin=commit[0].indexOf(captured),capturedEnd=capturedBegin+captured.length;
 const code=call===captured?'const auto generation=currentPowerGeneration();\n'+commit[0].slice(capturedBegin,capturedEnd)+';':commit[0].slice(begin,end).trim(),expected='inline void productionCommittedReady(){\n'+code+'\n}\n';
 const target=path.join(source,'native/decky_wake_committed_consumer.inc');
 if(write)fs.writeFileSync(target,expected);assert.equal(fs.readFileSync(target,'utf8'),expected,'ORIGINAL_COMMITTED_READY_CONSUMER_BYTES');
 return {...pin(target),origin,originSha256:sha(fs.readFileSync(file)),slice:{begin:commit.index+(call===captured?capturedBegin:begin),end:commit.index+(call===captured?capturedEnd:end)},bytePreserved:call!==captured,...(call===captured?{adaptation:'Exact captured-generation Decky leaf, with the borrowed current-generation context supplied by the standalone typed fixture; fanout stages are not executed or proven here.'}:{})};
}

// Verify the other generated include compiled by the complete producer. Its
// bytes are derived only from the pinned main source, never accepted by name.
export function originalOfflineConsumer(source){
 const origin='native/main.cpp',file=path.join(source,origin),main=fs.readFileSync(file,'utf8');
 const begin=main.indexOf('static ymcc::deckysidebar::BindingPlan deckySidebarOwnedBindingPlan(');
 const diagnostic=main.indexOf('static void deckySidebarOwnedBindingDiagnostic(',begin);
 const diagnosticEnd=main.indexOf('// Existing high-frequency lane only;',diagnostic);
 const admissionStart=main.match(/    config[.]launchAdmission=\s*\[\]\(\) -> ymcc::deckysidebar::LaunchAdmission \{/);
 assert(begin>=0&&diagnostic>begin&&diagnosticEnd>diagnostic&&admissionStart,'ORIGINAL_OFFLINE_CONSUMER_BOUNDARIES');
 const admissionClose='\n        };',admissionTerminator=main.indexOf(admissionClose,admissionStart.index);
 assert(admissionTerminator>admissionStart.index,'ORIGINAL_OFFLINE_CONSUMER_ADMISSION_END');
 const admissionEnd=admissionTerminator+admissionClose.length;
 const healthBegin=main.indexOf('    config.scopedConnectionHealth='),healthTerminator=main.indexOf('\n    };',healthBegin);
 assert(healthBegin>=0&&healthTerminator>healthBegin,'ORIGINAL_OFFLINE_CONSUMER_HEALTH_BOUNDARIES');
 const healthEnd=healthTerminator+7;
 const plan=main.slice(begin,diagnostic).trim(),log=main.slice(diagnostic,diagnosticEnd).trim();
 const admission=main.slice(admissionStart.index,admissionEnd).trim().replace(/^config.launchAdmission=/,'return ');
 const health=main.slice(healthBegin,healthEnd).trim().replace(/^config[.]scopedConnectionHealth=/,'return adaptFixtureHealth(').replace(/;$/,');');
 const changedBegin=uniqueAnchor(main,'    config.changed=','offline runtime changed'),demandBegin=main.indexOf('            g_steamModeObserver.setDemand(',changedBegin);
 const guard=main.match(/            if \(state.phase != "starting"[^\r\n]+g_deckyMirrorBroker.stop\(\); \}/)?.[0];
 assert(guard&&demandBegin>changedBegin,'ORIGINAL_OFFLINE_CHANGED_PREFIX');
 const guardBegin=main.indexOf(guard,demandBegin);
 assert(guardBegin>demandBegin,'ORIGINAL_OFFLINE_CHANGED_GUARD');
 const changedEnd=guardBegin+guard.length,changed=main.slice(demandBegin,changedEnd);
 const complete=(anchor,label)=>{
  const begin=uniqueAnchor(main,anchor,label),end=cppBlock(main,main.indexOf('{',begin),label).end;
  return {begin,end,text:main.slice(begin,end)};
 };
 const identity=complete('[](std::shared_ptr<const ymcc::steamsession::IdentitySnapshot> source) {','offline identity publication');
 const stable=complete('modeObserver.stableBigPicture = []','offline stable Big Picture');
 const callback=stable.text.trim().replace(/^modeObserver[.]stableBigPicture = /,'return ');
 const observer=identity.text.includes('deckySidebarObserveSteamSource(')?complete('static void deckySidebarObserveSteamSource(','offline Steam source forwarding'):null;
 const expected=(observer?.text??'')+'\ninline auto actualIdentityPublished(){return '+identity.text.trim()+';}\n'+
  'inline void actualRuntimeChanged(const ymcc::deckysidebar::State& state){'+changed+'}\n'+plan+'\n'+log+'\n'+
  'inline auto actualAdmission(){'+admission+'}\ninline auto actualConnectionHealth(){'+health+'}\ninline auto actualStableBigPicture(){'+callback+';}\n';
 const target=path.join(source,'native/decky_offline_consumers.inc');assert(fs.readFileSync(target).equals(Buffer.from(expected)),'ORIGINAL_OFFLINE_CONSUMER_BYTES');
 const metadataFile=path.join(source,'../RESUME-CONSUMER.json'),metadata=read(metadataFile).offlineIdentity;
 assert(metadata,'ORIGINAL_OFFLINE_CONSUMER_METADATA');
 for(const [field,text]of [['identityPublishedSha256',identity.text.trim()],['stableSha256',callback],['planSha256',plan],['diagnosticSha256',log],['admissionSha256',admission],['healthSha256',health],['compiledSha256',expected]])assert.equal(metadata[field],sha(Buffer.from(text)),'ORIGINAL_OFFLINE_CONSUMER_METADATA:'+field);
 const slices=[...(observer?[{begin:observer.begin,end:observer.end}]:[]),{begin:identity.begin,end:identity.end},{begin:demandBegin,end:changedEnd},{begin,end:diagnostic},{begin:diagnostic,end:diagnosticEnd},{begin:admissionStart.index,end:admissionEnd},{begin:healthBegin,end:healthEnd},{begin:stable.begin,end:stable.end}];
 return {...pin(target),origin,originSha256:sha(fs.readFileSync(file)),slices,metadata:pin(metadataFile),derivation:'Exact current offline observer, identity/changed/stable callbacks, plan, diagnostic, admission and connection health with their original fixture wrappers',bytePreserved:true};
}

// Admit only the exact managed-backend slice already generated by the full producer.
// Its two fixture seams are independently reconstructed; no include is trusted by name.
export function originalManagedBackendConsumer(source){
 const origin='native/main.cpp',birthOrigin='native/decky_context_cleanup_worker.h';
 const mainFile=path.join(source,origin),main=fs.readFileSync(mainFile,'utf8');
 const leaseBegin=main.indexOf('struct DeckyManagedBackendLease {');
 const proofBegin=main.indexOf('static bool deckySidebarAcquireManagedBackend(',leaseBegin);
 const proofEnd=main.indexOf('\n}',proofBegin)+2;
 assert(leaseBegin>=0&&proofBegin>leaseBegin&&proofEnd>proofBegin,'ORIGINAL_MANAGED_BACKEND_BOUNDARIES');
 const lease=main.slice(leaseBegin,proofBegin).trim(),rawProof=main.slice(proofBegin,proofEnd);
 const proof=rawProof.replaceAll('\r\n','\n').trim();
 const signature='static bool deckySidebarAcquireManagedBackend(DeckyManagedBackendLease& result,bool* absent=nullptr)';
 assert.equal(proof.split(signature).length-1,1,'ORIGINAL_MANAGED_BACKEND_SIGNATURE');
 assert.equal(proof.split('port(row.dwLocalPort)==1337').length-1,1,'ORIGINAL_MANAGED_BACKEND_PORT_SEAM');
 const compiled=proof.replace(signature,'static bool deckySidebarAcquireManagedBackend(DeckyManagedBackendLease& result,ymcc::deckysidebar::Runtime& g_deckySidebarRuntime,unsigned short fixturePort,bool* absent=nullptr)').replace('port(row.dwLocalPort)==1337','port(row.dwLocalPort)==fixturePort');
 const birthFile=path.join(source,birthOrigin),birthText=fs.readFileSync(birthFile,'utf8');
 const birth=birthText.match(/^inline unsigned long long processBirth\(HANDLE process\)\{[^\r\n]+\}$/m)?.[0];
 assert(birth,'ORIGINAL_MANAGED_BACKEND_PROCESS_BIRTH');
 const expected='namespace ymcc::deckyrepair::cleanupworker {\n'+birth+'\n}\nnamespace actualManagedBackend {\n'+lease+'\n'+compiled+'\n}\n';
 const target=path.join(source,'native/decky_managed_backend_consumer.inc');
 assert.equal(fs.readFileSync(target,'utf8'),expected,'ORIGINAL_MANAGED_BACKEND_BYTES');
 const metadataFile=path.join(source,'../MANAGED-BACKEND-CONSUMER.json'),metadata=read(metadataFile);
 assert.equal(metadata.path,origin,'ORIGINAL_MANAGED_BACKEND_METADATA_ORIGIN');
 assert.equal(metadata.sourceSha256,sha(Buffer.from(rawProof)),'ORIGINAL_MANAGED_BACKEND_RAW_PROOF');
 assert.equal(metadata.compiledProductSha256,sha(Buffer.from(proof)),'ORIGINAL_MANAGED_BACKEND_PRODUCT_PROOF');
 assert.equal(metadata.compiledFixtureSha256,sha(Buffer.from(expected)),'ORIGINAL_MANAGED_BACKEND_COMPILED_PROOF');
 assert.equal(metadata.actualNativeProcessBirthSha256,sha(Buffer.from(birth)),'ORIGINAL_MANAGED_BACKEND_BIRTH_PROOF');
 assert.deepEqual(metadata.adaptations,['Runtime reference parameter','exclusive high loopback port'],'ORIGINAL_MANAGED_BACKEND_ADAPTATIONS');
 assert.equal(metadata.ownershipAdapter,false,'ORIGINAL_MANAGED_BACKEND_OWNER_ADAPTER');
 assert.equal(metadata.osListenerTableAdapter,false,'ORIGINAL_MANAGED_BACKEND_LISTENER_ADAPTER');
 return {...pin(target),origin,originSha256:sha(fs.readFileSync(mainFile)),sourceOrigins:[{path:origin,sha256:sha(fs.readFileSync(mainFile)),slices:[{begin:leaseBegin,end:proofBegin},{begin:proofBegin,end:proofEnd}]},{path:birthOrigin,sha256:sha(fs.readFileSync(birthFile)),excerptSha256:sha(Buffer.from(birth))}],metadata:pin(metadataFile),derivation:'Exact original producer lease, LF-normalized classifier, real process-birth function and the two declared fixture seams',bytePreserved:false};
}

const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const pin=file=>({path:file,sha256:sha(fs.readFileSync(file))});
const parseReceipt=bytes=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
const read=file=>parseReceipt(fs.readFileSync(file));
const key=file=>path.resolve(file).toLowerCase();
const within=(root,file)=>key(file).startsWith(key(root)+path.sep);
// The legacy25/7 aggregation consumes six named observations. Execute the
// current producer without a selection so dynamic and new registrations remain
// real gates; a projection is only an aggregation view, never a passing subset.
export function originalAggregateCases(value){
 return ORIGINAL_CASES.map(spec=>{const rows=value.cases.filter(row=>row.id===spec.id||(row.passed===false&&row.id===spec.registrationId));assert.equal(rows.length,1,'ORIGINAL_AGGREGATE_CASE_MISSING_OR_DUPLICATE:'+spec.id);return rows[0];});
}
// Complete current receipts require the current nested boundary. Historical
// files keep their original verdict, but cannot authorize current acceptance.
export function validateOriginalResult(value,run){
 assert.equal(value.schema,'ymcc.typed-binding-runtime-gate.v1');
 assert(Number.isSafeInteger(value.tests)&&value.tests>=ORIGINAL_CASES.length,'ORIGINAL_TYPED_CASES_REQUIRED');assert.equal(value.tests,value.cases.length);assert.equal(value.deadlineMs,3200);
 assert.equal(value.productCallbackMode,'typed-only; legacy macro absent');assert.equal(value.realSteamOrDeviceActions,0);
 assert.equal(value.originalHistoricalFailurePreserved,true);assert.equal(value.fieldWakeOrS4Verified,false);assert.equal(value.hostPackagePassed,false);
 assert.equal(new Set(value.cases.map(row=>row.id)).size,value.cases.length,'ORIGINAL_TYPED_DUPLICATE_CASE');
 assert(value.cases.every(row=>typeof row.passed==='boolean'),'TYPED_CASE_VERDICT_REQUIRED');
 const selected=originalAggregateCases(value),passed=value.cases.filter(row=>row.passed).length;
 assert.equal(value.passedCount,passed);assert.equal(value.passed,passed===value.cases.length);
 const complete=value.selection==='';
 if(complete){
  assert.equal(run.selection,null,'ORIGINAL_FULL_PRODUCER_COMMAND_REQUIRED');
  if(value.passed){
   const declared=Object.values(typedIds);
   assert.equal(new Set(declared).size,declared.length,'ORIGINAL_TYPED_CATALOG_DUPLICATE');
   assert.deepEqual(value.cases.map(row=>row.id).sort(),declared.sort(),'ORIGINAL_TYPED_COMPLETE_MEMBERSHIP');
   verifyDeferredResourceGroup(value);
  }
 }else{assert.equal(value.selection,ORIGINAL_SELECTION);assert.equal(run.selection,ORIGINAL_SELECTION);assert.equal(value.tests,ORIGINAL_CASES.length);}
 assert.equal(run.runExit,value.passed?0:1);assert.equal(run.error,null);assert.equal(run.compilerExit,0);assert.deepEqual(run.changedOriginalInputs,[]);assert.equal(run.status,value.passed?'pass':'fail');
 return {cases:value.cases.length,passed,failed:value.cases.length-passed,failedCaseIds:value.cases.filter(row=>!row.passed).map(row=>row.id),completeCurrentProducer:complete,aggregateCases:selected.length,additionalCases:value.cases.length-selected.length};
}
export function verifyOriginalFrozenSources({repo,original,frozen,originalRun,sourcePins}){
 const source=path.join(original,'source');
 assert.equal(key(frozen.repo),key(repo),'ORIGINAL_FROZEN_REPO');
 assert.equal(key(frozen.source),key(source),'ORIGINAL_FROZEN_ROOT');
 assert.deepEqual(frozen.files.map(row=>row.path).sort(),[...OWNED_SOURCES].sort(),'ORIGINAL_FROZEN_SOURCE_MEMBERSHIP_CHANGED');
 const generator=path.join(repo,OBSERVER_PUBLICATION_GENERATOR);
 assert.equal(key(fs.realpathSync(generator)),key(generator),'ORIGINAL_PUBLICATION_GENERATOR_REPARSE');
 assert.equal(pin(generator).sha256,sourcePins.get(OBSERVER_PUBLICATION_GENERATOR)?.sha256,'ORIGINAL_PUBLICATION_GENERATOR_NOT_PINNED');
 const product=path.join(repo,OBSERVER_PUBLICATION_SOURCE);
 assert.equal(key(fs.realpathSync(product)),key(product),'ORIGINAL_PUBLICATION_PREIMAGE_REPARSE');
 const publication=steamSessionObserverPublication(fs.readFileSync(product));
 const publicationPath=path.join(source,OBSERVER_PUBLICATION_SOURCE);
 const publicationPort={path:publicationPath,bytes:publication.derived.bytes,sha256:publication.derived.sha256,
  generator:publication.generator,transformation:publication.transformation,original:publication.original,derived:publication.derived};
 // A derived compiler input is not a replacement for the product preimage pin.
 assert.deepEqual(frozen.fixturePorts,[publicationPort],'ORIGINAL_FROZEN_PUBLICATION_DECLARATION');
 assert.deepEqual(originalRun.fixturePorts,[publicationPort],'ORIGINAL_RUN_PUBLICATION_DECLARATION');
 const files=new Map();
 for(const row of frozen.files){
  assert(!path.isAbsolute(row.path)&&!row.path.split(/[\\/]/).includes('..'));
  assert.equal(sourcePins.get(row.path)?.sha256,row.sha256,'ORIGINAL_SOURCE_PREIMAGE_CHANGED:'+row.path);
  const file=path.join(source,row.path);
  assert.equal(key(fs.realpathSync(file)),key(file),'ORIGINAL_FROZEN_FILE_REPARSE:'+row.path);
  const bytes=fs.readFileSync(file);
  if(row.path===OBSERVER_PUBLICATION_SOURCE){
   assert.deepEqual({path:row.path,bytes:row.bytes,sha256:row.sha256},publication.original,'ORIGINAL_PUBLICATION_PREIMAGE');
   assert(bytes.equals(publication.bytes),'ORIGINAL_PUBLICATION_EXACT_BYTES');
   files.set(key(file),publicationPort);
  }else{
   assert.equal(bytes.length,row.bytes,'ORIGINAL_FROZEN_FILE_LENGTH:'+row.path);
   assert.equal(sha(bytes),row.sha256,'ORIGINAL_FROZEN_FILE_CHANGED:'+row.path);
   files.set(key(file),row);
  }
 }
 return {files,publicationPort};
}
// Reuse is deliberately confined to the sibling parent in this exact global
// invocation. Standalone calls keep executing the original producer. This is
// component evidence consumption, not a cached/previous-run business PASS.
export function sameRunOriginal(out,repo){
 if(path.basename(out)!=='decky-owned-runtime-lifecycle')return null;
 const casesRoot=path.resolve(out,'../..');if(path.basename(casesRoot)!=='cases')return null;
 const parentFile=path.join(casesRoot,'plugins.decky-persistent-lifecycle/decky-persistent-lifecycle/result.json');if(!fs.existsSync(parentFile))return null;
 const parentBytes=fs.readFileSync(parentFile),parent=parseReceipt(parentBytes);assert.equal(parent.id,'plugins.decky-persistent-lifecycle','SAME_RUN_PARENT_ID');
 assert.equal(parent.metadataIntegrity,true,'SAME_RUN_METADATA_INTEGRITY_REQUIRED');assert.equal(parent.metadataEvidence?.length,6,'SAME_RUN_METADATA_SET_REQUIRED');const metadataNames=new Set(['SOURCE-PINS.json','TOOL-PINS.json','REGRESSION-COVERAGE.json','LEGACY-TYPED-MIGRATION.json','RAW-EVIDENCE.json','HISTORY.json']);for(const row of parent.metadataEvidence){assert(metadataNames.delete(path.basename(row.path))&&within(path.dirname(parentFile),row.path),'SAME_RUN_METADATA_IDENTITY');assert.equal(pin(row.path).sha256,row.sha256,'SAME_RUN_METADATA_CHANGED');}assert.equal(metadataNames.size,0,'SAME_RUN_METADATA_MISSING');
 const currentSources=new Map();
 for(const relative of OWNED_INPUTS){
  const sha256=pin(path.join(repo,relative)).sha256;
  assert.equal(parent.sourceHashes?.[relative],sha256,'SAME_RUN_PARENT_SOURCE_CHANGED:'+relative);
  currentSources.set(relative,sha256);
 }
 const childFile=path.join(parent.childEvidence,'result.json'),binding=parent.rawEvidence?.find(row=>key(row.path)===key(childFile));assert(binding,'SAME_RUN_CURRENT_CHILD_NOT_BOUND');
 const childBytes=fs.readFileSync(childFile),childPin={path:childFile,sha256:sha(childBytes)};assert.equal(childPin.sha256,binding.sha256,'SAME_RUN_CURRENT_CHILD_CHANGED');
 const child=parseReceipt(childBytes);assert.equal(child.id,'plugins.decky-current-parent-migration');assert.equal(child.sourceUnchanged,true);assert.equal(child.toolsUnchanged,true);
 const sourceMap=new Map(child.sourceInputs.map(row=>[row.path,row.sha256]));for(const [relative,sha256] of currentSources)assert.equal(sourceMap.get(relative),sha256,'SAME_RUN_CHILD_SOURCE_CHANGED:'+relative);
 const execution=child.executions?.find(row=>row.id==='original-typed');assert(execution,'SAME_RUN_ORIGINAL_PROCESS_MISSING');
 const original=execution.arguments?.[1];assert(typeof original==='string'&&within(parent.childWork,original),'SAME_RUN_ORIGINAL_OUTSIDE_OWNED_WORK');
 assert.deepEqual(execution.arguments,[path.join(repo,'tools/decky_binding_runtime_selftest.mjs'),original],'SAME_RUN_COMPLETE_COMMAND_REQUIRED');assert.equal(execution.signal,null);assert.equal(execution.error,null);assert.equal(execution.timeoutMs,135000);
 assert(Number.isFinite(execution.elapsedMs)&&execution.elapsedMs>=0&&execution.elapsedMs<=execution.timeoutMs,'SAME_RUN_ORIGINAL_ELAPSED_INVALID');
 assert.equal(key(execution.program.path),key(process.execPath));
 for(const row of [execution.program,execution.stdout,execution.stderr])assert.equal(pin(row.path).sha256,row.sha256,'SAME_RUN_PROCESS_EVIDENCE_CHANGED');
 assert.equal(execution.exitCode,0,'SAME_RUN_ORIGINAL_PRODUCER_FAILED');
 const proof=child.originalProducer;assert(proof?.raw,'SAME_RUN_ORIGINAL_SUCCESS_PROOF_REQUIRED');
 assert.equal(key(path.dirname(proof.raw.path)),key(original),'SAME_RUN_ORIGINAL_PROOF_WORK_MISMATCH');
 for(const row of Object.values(proof)){assert(within(parent.childWork,row.path),'SAME_RUN_ORIGINAL_OUTSIDE_OWNED_WORK');assert.equal(key(fs.realpathSync(row.path)),key(row.path),'SAME_RUN_ORIGINAL_REPARSE');assert.equal(pin(row.path).sha256,row.sha256,'SAME_RUN_ORIGINAL_CHANGED');}
 return {original,execution,currentSources,parent:{path:parentFile,sha256:sha(parentBytes)},child:childPin};
}
export async function executeOwnedRuntime({repoRoot=path.resolve(import.meta.dirname,'../../../..'),evidenceDir,requireSameRunParent=process.env.YMCC_DECKY_REQUIRE_SAME_RUN_PARENT==='1'}){
 const parentStarted=Date.now();
 const repo=fs.realpathSync(repoRoot),out=path.resolve(evidenceDir);
 assert(!within(repo,out)&&key(repo)!==key(out),'EVIDENCE_OUTSIDE_SOURCE_REQUIRED');
 assert(!within(out,repo),'EVIDENCE_MUST_NOT_CONTAIN_SOURCE');assert(!fs.existsSync(out),'FRESH_EVIDENCE_REQUIRED');
 fs.mkdirSync(out,{recursive:true});assert.equal(key(fs.realpathSync(out)),key(out),'EVIDENCE_REPARSE');
 const report={schemaVersion:1,id:OWNED_ID,status:'FAIL',passed:false,cases:[],sourceHashes:{},sourceInputs:[],toolArtifacts:[],
  fullPersistentAcceptance:false,realSteamOrDeviceActions:0,operatingSystemSleep:false,installedApplicationsStarted:false,
  lifecycleComponent:{featureId:'plugins.decky',persistence:'persistent',role:'current-native-owned-binding-component',parentAdapterId:'plugins.decky-persistent-lifecycle'},
  historicalFailuresRetained:true,boundary:'Original typed Runtime/Client/Owner tests, exact original strict assertions. Not full Decky TS/native lifecycle, hardware, field recovery, package or release acceptance.'};
 const sourcePins=new Map(),toolPins=new Map();
 // Keep the original fixture's Win32 paths short while all new work stays in
 // the project core. Its raw receipts stay at their original live paths.
 const workspace=path.resolve(simulationCorePath("Workspace"));
 assert(fs.statSync(workspace).isDirectory(),'CORE_WORKSPACE_REQUIRED');
 const fixtureRoot=path.join(workspace,'DR');fs.mkdirSync(fixtureRoot,{recursive:true});assert.equal(key(fs.realpathSync(fixtureRoot)),key(fixtureRoot),'SHORT_WORKSPACE_REPARSE');
 try{
  const shared=sameRunOriginal(out,repo);
  assert(shared||!requireSameRunParent,'SAME_RUN_PARENT_RECEIPT_REQUIRED');
  const original=shared?.original??path.join(fixtureRoot,crypto.randomUUID().slice(0,8));if(!shared)assert(!fs.existsSync(original));
  report.originalWorkRoot=original;report.originalWorkRootOwner=shared?'same-global-run sibling parent original fixture, full identity reverified':'fresh single original typed-runtime fixture in the existing project core';
  for(const relative of OWNED_INPUTS){const file=path.join(repo,relative);assert(within(repo,file)&&key(fs.realpathSync(file))===key(file));const row=pin(file);if(shared)assert.equal(row.sha256,shared.currentSources.get(relative),'SAME_RUN_SOURCE_CHANGED_AFTER_ADMISSION:'+relative);sourcePins.set(relative,row);report.sourceHashes[relative]=row.sha256;}
  const declaration=shared?ownedToolDeclaration(repo):standaloneOwnedToolDeclaration(repo);assert(!declaration.blockedReason,declaration.blockedReason);
  const cpp=fs.readFileSync(path.join(repo,'tools/decky_binding_runtime_selftest.cpp'),'utf8');
  assert.deepEqual([...cpp.matchAll(/\btest\("([^"]+)"/g)].map(match=>match[1]).filter(id=>ORIGINAL_REGISTRATION_IDS.includes(id)),ORIGINAL_REGISTRATION_IDS,'ORIGINAL_SOURCE_REGISTRATIONS_CHANGED');
  report.sourceInputs=[...sourcePins].map(([relative,row])=>({path:relative,sha256:row.sha256}));
  const uniqueTools=new Map([...declaration.artifactInputs,process.execPath].map(file=>[key(file),file]));
  for(const [id,file] of uniqueTools)toolPins.set(id,pin(file));
  report.toolArtifacts=[...toolPins.values()];
  const originalArgs=[path.join(repo,'tools/decky_binding_runtime_selftest.mjs'),original];
  if(shared){
   report.originalExecution={...shared.execution,selection:null,coverage:'complete-current-producer-including-dynamic-registrations',reusedSameRun:true};
   report.sharedExecution={status:'SHARED_ACTUAL_RECEIPT',parent:shared.parent,child:shared.child,businessProcessesStartedByThisComponent:0,originalExecutedInThisGlobalRun:true};
  }else{
   const powershell=declaration.launcher.program;
   const owner=spawnSync(powershell,['-NoLogo','-NoProfile','-NonInteractive','-Command',`([Diagnostics.Process]::GetProcessById(${process.pid})).StartTime.ToUniversalTime().Ticks.ToString()`],{encoding:'utf8',windowsHide:true,timeout:5000});
   const ownerStartTicks=owner.stdout?.trim();assert(owner.status===0&&/^\d{17,20}$/.test(ownerStartTicks),'RAW_OWNER_BIRTH_QUERY_FAILED');
   const allocatedAtEpochMs=Date.now(),parentBudgetMs=145000,originalBudgetMs=135000;
   const parentRemainingBeforeMs=parentBudgetMs-(allocatedAtEpochMs-parentStarted),allocated=Math.min(originalBudgetMs,parentRemainingBeforeMs);
   assert(allocated>5000,'STANDALONE_RAW_BUDGET_EXHAUSTED');
   const execution=await startOwnedRawProducer({id:'decky-standalone-typed-runtime',program:process.execPath,args:originalArgs,cwd:out,env:process.env,
    host:path.join(repo,'tools/ymcc_sim/global/host-process.ps1'),powershell,ownerStartTicks,directory:path.join(out,'original-owned'),
    stdoutPath:path.join(out,'original.stdout.log'),stderrPath:path.join(out,'original.stderr.log'),
    deadlineEpochMs:allocatedAtEpochMs+allocated,allocatedAtEpochMs,parentStartedAtEpochMs:parentStarted,parentBudgetMs,originalBudgetMs,parentRemainingBeforeMs,
    sourceInputs:[...sourcePins.values()],toolArtifacts:report.toolArtifacts,maxOutputBytes:8*1024*1024,
    toolCleanupPolicy:{kind:'MSVC_VCTIP_AFTER_ROOT_EXIT',maximumProcesses:1,program:toolPins.get(key(declaration.telemetry))}}).wait();
   report.originalExecution={...execution,selection:null,coverage:'complete-current-producer-including-dynamic-registrations',reusedSameRun:false};
  }
  assert.equal(report.originalExecution.signal,null);assert(!report.originalExecution.error,'ORIGINAL_TYPED_RUNNER_ERROR');assert([0,1].includes(report.originalExecution.exitCode));
  const rawPath=path.join(original,'typed-runtime-result.json');
  if(!fs.existsSync(rawPath)){
   const buildPath=path.join(original,'BUILD.json'),compileLog=path.join(original,'compile.log');
   const evidence=report.incompleteProducerEvidence={};
   if(fs.existsSync(compileLog))evidence.compileLog=pin(compileLog);
   if(fs.existsSync(buildPath)){
    const bytes=fs.readFileSync(buildPath);
    evidence.build={path:buildPath,sha256:sha(bytes)};
    let build;
    try{build=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));}
    catch{evidence.buildReceiptMalformed=true;}
    if(Number.isInteger(build?.exit)&&build.exit!==0){
     evidence.compilerExitCode=build.exit;
     throw Error('ORIGINAL_TYPED_RUNTIME_COMPILE_FAILED: '+buildPath);
    }
   }
   throw Error('ORIGINAL_TYPED_RUNTIME_RECEIPT_MISSING: '+rawPath);
  }
  const originalResult=read(rawPath),originalRun=read(path.join(original,'RESULT.json'));
  report.summary=validateOriginalResult(originalResult,originalRun);assert.equal(report.summary.completeCurrentProducer,true,'ORIGINAL_FULL_PRODUCER_REQUIRED');
  assert.equal(report.originalExecution.exitCode,originalResult.passed?0:1);
  const frozen=read(path.join(original,'SOURCE-PINS.json'));
  const {files:frozenFiles,publicationPort}=verifyOriginalFrozenSources({repo,original,frozen,originalRun,sourcePins});
  report.originalPublicationPort=publicationPort;
  const graph=read(path.join(original,'dependencies.json'));assert.equal(graph.Version,'1.2');
  const readyConsumer=originalReadyConsumer(path.join(original,'source'));frozenFiles.set(key(readyConsumer.path),readyConsumer);report.generatedReadyConsumer=readyConsumer;
  const committedConsumer=originalCommittedReadyConsumer(path.join(original,'source'));frozenFiles.set(key(committedConsumer.path),committedConsumer);report.generatedCommittedReadyConsumer=committedConsumer;
  const offlineConsumer=originalOfflineConsumer(path.join(original,'source'));frozenFiles.set(key(offlineConsumer.path),offlineConsumer);report.generatedOfflineConsumer=offlineConsumer;
  const managedBackendConsumer=originalManagedBackendConsumer(path.join(original,'source'));frozenFiles.set(key(managedBackendConsumer.path),managedBackendConsumer);report.generatedManagedBackendConsumer=managedBackendConsumer;
  assert.equal(key(graph.Data.Source),key(path.join(original,'source/tools/decky_binding_runtime_selftest.cpp')));
  for(const file of [graph.Data.Source,...graph.Data.Includes]){const frozenRow=frozenFiles.get(key(file));if(frozenRow){assert.equal(pin(file).sha256,frozenRow.sha256);}else {const tool=toolPins.get(key(file));assert(tool,'UNDECLARED_ACTUAL_COMPILER_INPUT:'+file);assert.equal(pin(file).sha256,tool.sha256);}}
  const build=read(path.join(original,'BUILD.json'));assert.equal(build.exit,0);assert.equal(build.error,null);assert.equal(build.compilerSha256,toolPins.get(key(build.compiler))?.sha256);
  const exe=path.join(original,'FixtureSteam/steam.exe'),cef=path.join(original,'FixtureSteam/bin/cef/fixture/steamwebhelper.exe');assert.equal(pin(exe).sha256,originalRun.exeSha256);assert.equal(pin(cef).sha256,originalRun.exeSha256);assert.equal(pin(path.join(original,'binding-client.obj')).sha256,originalRun.objectSha256);
  report.deferredResourceProof=verifyDeferredResourceProof(originalResult,original);
  report.originalResults={deferredRaw:report.deferredResourceProof.raw,raw:pin(path.join(original,'typed-runtime-result.json')),run:pin(path.join(original,'RESULT.json')),frozenSources:pin(path.join(original,'SOURCE-PINS.json')),compilerGraph:pin(path.join(original,'dependencies.json')),build:pin(path.join(original,'BUILD.json')),exe:pin(exe)};
  report.compilerInputs={count:1+graph.Data.Includes.length,allDeclared:true,sourceMembers:frozen.files.length,osLoadedModuleGraph:false};
  report.cases=originalResult.cases;
  report.passed=originalResult.passed;
 }catch(error){report.error=String(error.stack??error);report.passed=false;report.cases.push({id:'owned-runtime-execution-integrity',passed:false,error:String(error.message??error)});}
 const currentHash=file=>{try{return pin(file).sha256;}catch{return null;}};
 for(const [relative,row]of sourcePins){if(currentHash(row.path)!==row.sha256){report.passed=false;(report.sourceMismatches??=[]).push(relative);}}
 for(const row of toolPins.values()){if(currentHash(row.path)!==row.sha256){report.passed=false;(report.toolMismatches??=[]).push(row.path);}}
 report.status=report.passed?'PASS':'FAIL';report.finishedAt=new Date().toISOString();
 const file=path.join(out,'result.json');fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({id:OWNED_ID,status:report.status,summary:report.summary,error:report.error??null,fullPersistentAcceptance:false,out}));return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){const args=process.argv.slice(2),at=args.indexOf('--evidence-dir');assert(at>=0&&args[at+1],'--evidence-dir required');const report=await executeOwnedRuntime({evidenceDir:args[at+1]});process.exitCode=report.passed?0:1;}

