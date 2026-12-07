// Public lifecycle wiring for the production typed binding path. Historical
// callback receipts remain negative evidence; this file never rewrites them.
import assert from 'node:assert/strict';
import {extractDeckyReady,deckyReadyFixtureDelivery} from '../decky-update-recovery/native-source-admission.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const slash = file => file.replaceAll('\\', '/');
const relative = (root, file) => slash(path.relative(root, file));
const hashFile = file => sha(fs.readFileSync(file));
export const typedIds = Object.freeze({
 offlineIdentity: 'native.typed-offline-current-ui-account-consumers',
 loaderTempPath: 'native.typed-loader-temp-path-budget',
 admissionPark: 'native.typed-admission-park-resume-without-budget-refill',
 healthy: 'native.typed-runtime-drains-live-watch-without-extra-reader-thread',
 inactive: 'native.typed-rejected-final-admission-releases-watch-before-off',
 stalled: 'native.typed-stalled-binding-stop-before-fixture-release',
 descendants: 'native.typed-stalled-binding-descendants-stop-before-release',
 ready: 'native.typed-ready-rebind-keeps-original-owned-loader',
 retained: 'native.typed-retained-ready-rebind-never-starts-loader',
 initialModePrewarm: 'native.typed-initial-mode-prewarm',
 preparation: 'native.typed-preparation-rechecks-admission-before-binding',
 s0Owned: 'native.typed-s0-intent-ready-owned',
 s0Retained: 'native.typed-s0-intent-ready-retained',
 healOwned: 'native.typed-healing-resume-disconnect-owned',
 healRetained: 'native.typed-healing-resume-disconnect-retained',
 healResumeFirst: 'native.typed-healing-resume-then-disconnect-owned',
 healLate: 'native.typed-healing-late-result-owned',
 healOff: 'native.typed-healing-off-beats-late-resume-result',
 healExitOwned: 'native.typed-healing-child-exit-owned',
 healExitRetained: 'native.typed-healing-child-exit-retained',
 historySessionFalseOwned: 'native.typed-history-session-false-owned',
 historySessionFalseRetained: 'native.typed-history-session-false-retained',
 historySessionTrue: 'native.typed-history-session-true-retained',
 historySessionNull: 'native.typed-history-session-null-retained',
 historySessionMissing: 'native.typed-history-session-missing-retained',
 historySessionString: 'native.typed-history-session-string-retained',
 historySessionNumber: 'native.typed-history-session-number-retained',
 historySessionOff: 'native.typed-history-session-off-retained',
 historySessionAdmission: 'native.typed-history-session-admission-retained',
 historyResourceRecover: 'native.typed-history-resource-recover',
 historyResourceReady: 'native.typed-history-resource-ready',
 historyResourceOff: 'native.typed-history-resource-off',
 historyResourceHash: 'native.typed-history-resource-hash',
 historyResourceCleanup: 'native.typed-history-resource-cleanup',
 historyResourceAdmission: 'native.typed-history-resource-admission',
 historyHandoffRecover: 'native.typed-history-resource-handoff-recover',
 historyHandoffAutomatic: 'native.typed-history-resource-handoff-automatic',
 historyHandoffReject: 'native.typed-history-resource-handoff-reject',
 historyHandoffOff: 'native.typed-history-resource-handoff-off',
 finalAutomatic: 'native.typed-final-admission-automatic',
 finalRetained: 'native.typed-final-admission-retained',
 finalOff: 'native.typed-final-admission-off',
 finalTerminal: 'native.typed-final-admission-terminal',

});
export const historicalStallId = 'native.stalled-binding-stop-requires-fixture-release';
export const productionWiringId = 'native.production-typed-binding-wiring';
export const historicalValidationId = 'native.historical-callback-negative-preserved';
export function resourceZero(s) {
 return s?.fullyDestroyed === true && s.handles === 0 && s.pendingIo === 0 && s.activeCalls === 0 && s.jobActiveProcesses === 0 && s.childExited === true &&
  s.ownerHandles === 0 && s.ownerPendingIo === 0 && s.readerHandles === 0 && s.readerPendingIo === 0 && s.clientHandles === 0;
}
// A post-bootstrap resource recheck is a separate failure boundary, not proof
// supplied by an earlier successful read. Keep it mandatory under the same IDs.
export function verifyDeferredResourceRevalidation(raw){
 assert([typedIds.historyResourceRecover,typedIds.historyResourceReady,typedIds.historyResourceOff,typedIds.historyResourceHash,typedIds.historyResourceCleanup,typedIds.historyResourceAdmission].includes(raw.id));
 const d=raw.afterDeferredBootstrap,heals=[typedIds.historyResourceRecover,typedIds.historyResourceReady].includes(raw.id);
 assert(d,'Missing post-deferred-bootstrap resource evidence');assert.equal(d.passed,true);assert.equal(d.variant,raw.id.slice('native.typed-history-resource-'.length));
 assert.equal(d.stage,'resource-revalidation-after-deferred-bootstrap');assert.equal(d.plansAtRejectedPreflight,2);
 assert(resourceZero(d.resourcesAtRejectedPreflight),'Rejected deferred preflight retained binding resources');
 assert(resourceZero(d.atExit),'Deferred resource case did not release owned resources');
 assert(Number.isSafeInteger(d.beforeHandles)&&d.beforeHandles===d.afterHandles);assert.equal(d.cefUnaffected,true);
 assert.equal(d.originalStopDeadlineMs,3200);assert(Number.isSafeInteger(d.stopElapsedMs)&&d.stopElapsedMs>=0&&d.stopElapsedMs<=3200);
 assert.equal(d.recovered,heals);assert.equal(d.bindingPlans,heals?3:2);
 assert.equal(d.preflightReads,raw.id===typedIds.historyResourceRecover?4:heals?3:2);
 if(heals){assert(d.loaderPid>0);assert.equal(d.phase,'loader-started');}
 else assert.equal(d.loaderPid,0);
 if(raw.id===typedIds.historyResourceRecover)assert(d.elapsedFromFailureMs>=2900,'Deferred resource retries refilled or bypassed original debt');
 if(raw.id===typedIds.historyResourceOff)assert.equal(d.phase,'disabled');
 if(raw.id===typedIds.historyResourceAdmission)assert.equal(d.phase,'waiting-manual-steam');
 if(raw.id===typedIds.historyResourceHash)assert.equal(d.reason,'resource-hash-mismatch');
 if(raw.id===typedIds.historyResourceCleanup)assert.equal(d.reason,'resource-worker-cleanup-incomplete');
 return d;
}
export function verifyDeferredResourceExecution(value,expectedCases=6){
 assert(value&&value.selected===true);assert.equal(value.childExecutions,1);
 assert(Number.isSafeInteger(value.pid)&&value.pid>0);assert.equal(value.exitCode,0);
 assert.equal(value.jobActiveProcesses,0);assert.equal(value.ownedParentHandlesAfterClose,0);assert.equal(value.parentReaderThreads,0);
 assert.equal(value.originalSharedOuterBudgetMs,45000);assert.equal(value.cases,expectedCases);
 for(const key of ['elapsedMs','parentObservationElapsedMs'])assert(Number.isSafeInteger(value[key])&&value[key]>=0&&value[key]<=45000);
 assert(typeof value.image==='string'&&value.image.length>0);assert(typeof value.raw==='string'&&value.raw.length>0);
 return value;
}
// A complete current producer must account for every nested case, not merely
// retain a total PASS. Reused by the original owned/current/global paths.
export function verifyDeferredResourceGroup(result){
 const execution=verifyDeferredResourceExecution(result.deferredResourceExecution);
 const ids=['recover','ready','off','hash','cleanup','admission'].map(v=>'native.typed-history-resource-'+v);
 const rows=result.cases.filter(row=>ids.includes(row.id));
 assert.deepEqual(rows.map(row=>row.id).sort(),ids.sort(),'Complete deferred resource membership required');
 for(const row of rows){assert.equal(row.passed,true);verifyDeferredResourceRevalidation(row);}
 return {execution,rows};
}
export function verifyDeferredResourceProof(result,producerDir){
 const {execution,rows}=verifyDeferredResourceGroup(result),dir=path.resolve(producerDir);
 const file=path.resolve(execution.raw),expected=path.join(dir,'runtime-fixtures/deferred-resource-branch/result.json');
 const normalized=p=>path.resolve(p).replaceAll('\\','/').toLowerCase();
 assert.equal(normalized(file),normalized(expected),'Deferred resource receipt is not the original producer output');
 assert.equal(normalized(fs.realpathSync(file)),normalized(file),'Deferred resource receipt reparse rejected');
 const child=read(file);assert.equal(child.pid,execution.pid);assert.equal(child.sourceImage,execution.image);
 assert.equal(normalized(child.sourceImage),normalized(path.join(dir,'FixtureSteam/steam.exe')),'Deferred child is not the current compiled image');
 assert.equal(child.elapsedMs,execution.elapsedMs);
 assert.deepEqual(Object.keys(child.cases).sort(),['recover','ready','off','hash','cleanup','admission'].sort());
 for(const row of rows)assert.deepEqual(row.afterDeferredBootstrap,child.cases[row.afterDeferredBootstrap.variant]);
 return {execution,raw:{path:file,sha256:hashFile(file)}};
}
function blockAfter(text, anchor) {
 const start = text.indexOf(anchor); assert(start >= 0, 'Production binding source anchor missing: ' + anchor);
 const open = text.indexOf('{', start); let depth = 0, quoted = '', comment = '';
 for (let i = open; i < text.length; ++i) {
  const c = text[i], next = text[i + 1];
  if (comment === '//') { if (c === '\n') comment = ''; continue; }
  if (comment === '/*') { if (c === '*' && next === '/') { comment = ''; ++i; } continue; }
  if (quoted) { if (c === '\\') ++i; else if (c === quoted) quoted = ''; continue; }
  if (c === '/' && (next === '/' || next === '*')) { comment = '/' + next; ++i; continue; }
  if (c === '"' || c === "'") { quoted = c; continue; }
  if (c === '{') ++depth;
  else if (c === '}' && --depth === 0) return text.slice(open + 1, i);
 }
 throw Error('Unclosed production source block: ' + anchor);
}
export function verifyProductionWiring({root, out, tools, execute}) {
 const source = path.join(out, 'production-binding-wiring.cpp'), preprocessed = path.join(out, 'production-binding-wiring.ii');
 fs.writeFileSync(source, '#ifndef WIN32_LEAN_AND_MEAN\n#define WIN32_LEAN_AND_MEAN\n#endif\n#ifdef YMCC_DECKY_RUNTIME_LEGACY_FIXTURE\n#error legacy fixture macro is forbidden in production evidence\n#endif\n#include "decky_sidebar_runtime.h"\n');
 const run = execute('build.production-binding-wiring', tools.native.compiler,
  ['/nologo', '/std:c++20', '/utf-8', '/EHsc', '/DNOMINMAX', '/DUNICODE', '/D_UNICODE', '/UYMCC_DECKY_RUNTIME_LEGACY_FIXTURE',
   '/I' + path.join(root, 'native'), '/I' + path.join(root, 'deps/json'), '/P', '/Fi' + preprocessed, source], {timeout: 60000, allowFailure: true});
 assert.equal(run.passed, true, 'Production Runtime preprocessing failed');
 const expanded = fs.readFileSync(preprocessed, 'utf8');
 const config = blockAfter(expanded, 'struct Config {'), runtime = blockAfter(expanded, 'class Runtime {');
 assert.match(config, /std::shared_ptr\s*<\s*ymcc::deckybinding::Client\s*>\s*ownedBinding\s*;/);
 assert.match(config, /bindingPlan\s*;/);
 for (const name of ['refreshBinding', 'prepareBinding', 'retainedBinding', 'beginPending', 'cancelPending', 'takeContextProcess']) {
  assert.doesNotMatch(config, new RegExp('\\b' + name + '\\b'), 'Legacy Config member executable in production: ' + name);
  assert.doesNotMatch(runtime, new RegExp('config_\\s*\\.\\s*' + name + '\\b'), 'Legacy Runtime callback executable: ' + name);
 }
 for (const method of ['enable', 'begin', 'next', 'cancel', 'stop', 'takeContextProcess'])
  assert.match(runtime, new RegExp('config_\\.ownedBinding\\s*->\\s*' + method + '\\s*\\('));
 assert.match(runtime, /client\s*->\s*duplicateWaitHandles\s*\(/);
 const mainFile = path.join(root, 'native/main.cpp'), main = fs.readFileSync(mainFile, 'utf8');
 assert.doesNotMatch(main, /^\s*#\s*define\s+YMCC_DECKY_RUNTIME_LEGACY_FIXTURE\b/m);
 const initialize = blockAfter(main, 'static void deckySidebarInitialize()');
 // The listener proxy adds Read/Post/WakeFactory arguments to the same owned Client.
 if (fs.existsSync(path.join(root, 'native/decky_listener_proxy.h'))) {
  assert.match(initialize, /config\.ownedBinding\s*=\s*std::make_shared\s*<\s*ymcc::deckybinding::Client\s*>\s*\(/);
  assert.match(initialize, /\[view=g_steamSettingsObserver\.identityReadView\(\)\]/);
  assert.match(initialize, /listenerproxy::readShared\(view,request\.steam,request\.windowsSession,end,current\)/);
  assert.match(initialize, /postFactRead\(std::move\(read\),std::move\(done\)\)/);
  assert.match(initialize, /listenerproxy::Wake\s*\{\s*\}\s*,\s*\[\]\s*\{\s*return\s+g_deckySidebarRuntime\.listenerFactsWake\(\)\s*;\s*\}\s*\)\s*;/);
 } else {
  assert.match(initialize, /config\.ownedBinding\s*=\s*std::make_shared\s*<\s*ymcc::deckybinding::Client\s*>\s*\(\s*\)/);
 }
 assert.match(initialize, /config\.bindingPlan\s*=\s*deckySidebarOwnedBindingPlan\s*;/);
 assert.match(initialize, /config\.bindingDiagnosticBorrowed\s*=\s*deckySidebarOwnedBindingDiagnostic\s*;/);
 assert.match(initialize, /g_deckySidebarRuntime\.initialize\s*\(/);
 assert.doesNotMatch(main, /config\s*\.\s*(refreshBinding|prepareBinding|retainedBinding|takeContextProcess|beginPending|cancelPending)\s*=/);
 const receipt = {schema: 'ymcc.decky.production-typed-binding-wiring.v1', passed: true,
  productionMacro: 'YMCC_DECKY_RUNTIME_LEGACY_FIXTURE undefined', executableLegacyCallbackFallback: false,
  mainOwnedBindingConnected: true, preprocessed: relative(out, preprocessed), preprocessedSha256: hashFile(preprocessed),
  mainSha256: hashFile(mainFile), runtimeSha256: hashFile(path.join(root, 'native/decky_sidebar_runtime.h')),
  scope: 'Actual compiler preprocessing of current Runtime plus current main Config wiring; not a full linked host/package acceptance'};
 fs.writeFileSync(path.join(out, 'production-binding-wiring.json'), JSON.stringify(receipt, null, 2) + '\n');
 return {id: productionWiringId, name: productionWiringId, passed: true, measurements: receipt};
}
export function verifyTypedRuntime({root, out, execution, runtimeDirectory}) {
 assert.equal(execution.passed, true, 'Fresh typed Runtime build/run failed');
 const dir = path.resolve(runtimeDirectory??path.join(out, 'typed-runtime')), file = path.join(dir, 'typed-runtime-result.json');
 assert(dir.toLowerCase().startsWith((path.resolve(out)+path.sep).toLowerCase()),'Typed Runtime directory must stay inside this evidence root');
 const result = read(file), build = read(path.join(dir, 'BUILD.json')), run = read(path.join(dir, 'RESULT.json')), pins = read(path.join(dir, 'SOURCE-PINS.json'));
 assert.equal(build.exit, 0); assert.equal(run.status, 'pass'); assert.equal(run.compilerExit, 0); assert.equal(run.runExit, 0);
 // The alternate S0 function is compiled from current main.cpp, not a
 // substitute that only calls the same Runtime method. Negative overrides
 // remain useful diagnostics, but can never authorize a release receipt.
 assert.equal(run.resumeConsumer?.intentOverride,undefined,'Negative Ready override is not production evidence');
 const readyMain=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
 const readyFunction=extractDeckyReady(readyMain);
 assert.equal(run.resumeConsumer.alternateReady.sourceSha256,sha(Buffer.from(readyFunction.code)));
 assert.equal(hashFile(path.join(dir,'source/native/decky_wake_ready_consumer.inc')),sha(Buffer.from(readyFunction.code+'\n')),'Compiled S0 Ready consumer drift');
 if(readyFunction.publicReady){
  assert.equal(run.resumeConsumer.event,'kSharedPowerStateMessage');
  assert.equal(run.resumeConsumer.publicReady.sourceSha256,sha(Buffer.from(readyFunction.delivery)));
  const generated=sha(Buffer.from(deckyReadyFixtureDelivery(readyFunction)));
  assert.equal(run.resumeConsumer.publicReady.generatedSha256,generated);
  assert.equal(hashFile(path.join(dir,'source/native/decky_wake_committed_consumer.inc')),generated,'Compiled public Ready consumer drift');
 }

 const planBegin=readyMain.indexOf('static ymcc::deckysidebar::BindingPlan deckySidebarOwnedBindingPlan('),planEnd=readyMain.indexOf('static void deckySidebarOwnedBindingDiagnostic(',planBegin);
 const diagnosticEnd=readyMain.indexOf('// Existing high-frequency lane only;',planEnd);
 const admissionStart=readyMain.match(/    config[.]launchAdmission=\s*\[\]\(\) -> ymcc::deckysidebar::LaunchAdmission \{/),admissionEnd=readyMain.indexOf('\n        };',admissionStart?.index??-1)+'\n        };'.length;
 assert(planBegin>=0&&planEnd>planBegin&&diagnosticEnd>planEnd&&admissionStart&&admissionEnd>admissionStart.index,'Missing exact offline consumer boundary');
 const plan=readyMain.slice(planBegin,planEnd).trim(),diagnostic=readyMain.slice(planEnd,diagnosticEnd).trim();
 const admission=readyMain.slice(admissionStart.index,admissionEnd).trim().replace(/^config.launchAdmission=/,'return ');
 const compiled=plan+'\n'+diagnostic+'\ninline auto actualAdmission(){'+admission+'}\n';
 assert.equal(run.resumeConsumer.offlineIdentity.planSha256,sha(Buffer.from(plan)));
 assert.equal(run.resumeConsumer.offlineIdentity.diagnosticSha256,sha(Buffer.from(diagnostic)));
 assert.equal(run.resumeConsumer.offlineIdentity.admissionSha256,sha(Buffer.from(admission)));
 assert.equal(hashFile(path.join(dir,'source/native/decky_offline_consumers.inc')),sha(Buffer.from(compiled)),'Compiled current offline consumer drift');
 assert.deepEqual(run.changedOriginalInputs, []); assert.equal(run.exeSha256, hashFile(path.join(dir, 'FixtureSteam/steam.exe')));
 assert(!build.args.some(arg => /^\/DYMCC_DECKY_RUNTIME_LEGACY_FIXTURE(?:=|$)/i.test(arg)));
 assert(pins.files.length > 0);
 for (const pin of pins.files) {
  assert(!path.isAbsolute(pin.path) && !pin.path.split(/[\\/]/).includes('..'), 'Invalid frozen source path');
  assert.equal(hashFile(path.join(root, pin.path)), pin.sha256, 'Typed source drift: ' + pin.path);
  assert.equal(hashFile(path.join(dir, 'source', pin.path)), pin.sha256, 'Frozen typed source changed: ' + pin.path);
 }
 for (const required of ['native/decky_sidebar_runtime.h', 'native/decky_sidebar_temp.h', 'native/decky_binding_client.h', 'native/decky_binding_process_owner.h', 'native/decky_binding_worker.h', 'tools/decky_binding_runtime_selftest.cpp'])
  assert(pins.files.some(pin => pin.path === required), 'Typed production dependency not frozen: ' + required);
 assert.equal(result.passed, true); assert.equal(result.tests, Object.keys(typedIds).length); assert.equal(result.passedCount, result.tests);
 assert.equal(result.deadlineMs, 3200); assert.equal(result.productCallbackMode, 'typed-only; legacy macro absent');
 assert.equal(result.originalHistoricalFailurePreserved, true); assert.equal(result.realSteamOrDeviceActions, 0);
 assert.deepEqual(result.cases.map(row => row.id).sort(), Object.values(typedIds).sort());
 const cold = result.sharedCryptoInitialization;
 assert(cold && cold.samples.length >= 10 && cold.samples.at(-1).elapsedMs >= 500, 'Shared CNG baseline stability not recorded');
 assert(cold.samples.every(sample => sample.handles === cold.afterHandles), 'Unstable shared CNG baseline');
 const deferredProof=verifyDeferredResourceProof(result,dir),deferredExecution=deferredProof.execution,deferredRaw=deferredProof.raw.path;
 const rawProof = {path: relative(out, file), sha256: hashFile(file)};
 const rows = result.cases.map(raw => {
  assert.equal(raw.passed, true, 'Typed business case failed: ' + raw.id);
  assert(resourceZero(raw.atExit ?? raw.atDeadline ?? raw.afterOff), 'Typed owned resources not zero: ' + raw.id);
  const before = raw.beforeHandles ?? raw.parentHandlesBefore, after = raw.afterHandles ?? raw.parentHandlesAfter;
  assert(Number.isSafeInteger(before) && before === after, 'Raw parent handle count mismatch: ' + raw.id);
  if(raw.id===typedIds.offlineIdentity){
   for(const key of ['actualMainConsumers','offlineAdmission','typedNonzeroProof','missingProofRefused','sameAccountOnline','ownerRevocation','cefUnaffected'])assert.equal(raw[key],true);
  } else if(raw.id===typedIds.loaderTempPath){
   assert.equal(raw.officialLoaderExecuted,false);assert.equal(raw.originalJobGatePreserved,true);assert.equal(raw.cefUnaffected,true);
   assert(raw.homeUnits>=148&&raw.ownedRunUnits<=190&&raw.officialPayloadUnits<260);
   assert(raw.inertLoaderPid>0&&raw.stopMs<3200);assert.equal(raw.runtimeTempFacts,1);
  } else if(raw.id===typedIds.admissionPark){
   for(const key of ['timerResumed','recoveredWithoutExtraEvent','originalBudgetAndStopAssertions','cefUnaffected'])assert.equal(raw[key],true);
   assert.equal(raw.bindingPlans,1);assert.equal(raw.refusalStormSignals,20000);
  } else if (raw.id === typedIds.healthy) {
   assert.equal(raw.watchDrained, true); assert.equal(raw.diagnosticFrames, 192); assert.equal(raw.cefUnaffected, true);
   assert.equal(raw.activeThreads, raw.beforeThreads + 1, 'Extra parent binding reader thread');
  } else if(raw.id.startsWith('native.typed-final-admission-')) {
   const heals=['automatic','retained'].includes(raw.variant);assert.equal(raw.recovered,heals);
   assert.equal(raw.inactiveBeforeRetry,true);assert.equal(raw.cefUnaffected,true);assert.equal(raw.bindingPlans,heals?2:1);
   assert.equal(raw.waitingRetryScheduled,raw.variant!=='terminal');
   assert(raw.variant==='automatic'?raw.loaderPid>0:raw.loaderPid===0);
   if(raw.variant==='retained')assert.equal(raw.phase,'frontend-attached');
   if(raw.variant==='off')assert.equal(raw.phase,'disabled');
  } else if (raw.id === typedIds.inactive) {
   assert(resourceZero(raw.beforeOff), 'Inactive watch survived rejected final admission');
   assert.equal(raw.loaderPid, 0); assert(raw.admissionReads >= 2); assert.equal(raw.cefUnaffected, true);
  } else if ([typedIds.stalled, typedIds.descendants].includes(raw.id)) {
   for (const name of ['completedBeforeFixtureRelease', 'fixtureReleaseUnsentAtMeasurement', 'ownedLoaderExited', 'bindingChildExited', 'descendantExited', 'cefUnaffected', 'lateRefreshRejected', 'lateRecoveryRejected']) assert.equal(raw[name], true, raw.id + ': ' + name);
   assert.equal(raw.deadlineMs, 3200); assert(raw.stopMs >= 0 && raw.stopMs < 3200);
   assert(raw.beforeStop.handles > 0 && raw.beforeStop.pendingIo > 0 && raw.beforeStop.childExited === false, 'Stall not exercised with live binding/IO');
  } else if ([typedIds.s0Owned,typedIds.s0Retained].includes(raw.id)) {
   for(const name of ['productionConsumerExtracted','loaderPidUnchanged','cefAlive'])assert.equal(raw[name],true,raw.id+': '+name);
   assert.equal(raw.plansAfter,raw.plansBefore+1);assert.equal(raw.modeReads,1);assert.equal(raw.duplicateSignals,512);
  } else if(raw.id===typedIds.preparation) {
   assert(raw.admissionReads>=2);assert.equal(raw.resourcePreparations,1);assert.equal(raw.bindingPlans,0);assert.equal(raw.loaderPid,0);assert.equal(raw.cefUnaffected,true);
  } else if(raw.id.startsWith('native.typed-history-session-')) {
   assert.equal(raw.cefUnaffected,true);assert.equal(raw.recovered,raw.variant==='false');
   assert.equal(raw.bindingPlans,raw.recovered?2:1);
   assert(raw.retained?raw.loaderPid===0:raw.loaderPid>0);
   if(raw.variant==='off')assert.equal(raw.phase,'disabled');
   else if(raw.variant==='admission')assert.equal(raw.phase,'waiting-manual-steam');
   else if(!raw.recovered)assert.equal(raw.phase,'unavailable');
   if(['null','missing','string','number'].includes(raw.variant))assert.notEqual(raw.reason,'mirror-bootstrap-session-changed');
  } else if(raw.id.startsWith('native.typed-history-resource-handoff-')) {
   const heals=['recover','automatic'].includes(raw.variant);assert.equal(raw.recovered,heals);
   assert.equal(raw.readsWhileDenied,1);assert.equal(raw.plansWhileDenied,0);assert.equal(raw.bindingPlans,heals?1:0);
   assert.equal(raw.preflightReads,heals?3:2);assert.equal(raw.pairedPlanDiagnostics,true);assert.equal(raw.cefUnaffected,true);
   if(heals)assert(raw.elapsedFromFirstFailureMs>=2900,'Resource clock was refilled or reset by a UI mode event');
   if(raw.variant==='off')assert.equal(raw.phase,'disabled');
   if(raw.variant==='reject')assert.equal(raw.reason,'resource-hash-mismatch');
  } else if(raw.id.startsWith('native.typed-history-resource-')) {
   const heals=[typedIds.historyResourceRecover,typedIds.historyResourceReady].includes(raw.id);
   assert.equal(raw.cefUnaffected,true);assert.equal(raw.recovered,heals);assert.equal(raw.preflightReads,heals?2:1);
   assert.equal(raw.bindingPlansBeforeValidResources,0);assert.equal(raw.bindingPlans,heals?1:0);
   if(raw.id===typedIds.historyResourceOff)assert.equal(raw.phase,'disabled');
   if(raw.id===typedIds.historyResourceAdmission)assert.equal(raw.phase,'waiting-manual-steam');
   verifyDeferredResourceRevalidation(raw);
  } else if(raw.id===typedIds.healOff) {
   for(const name of ['lateResultAttempted','resumeAfterOffRejected','recoveryAfterOffRejected'])assert.equal(raw[name],true,raw.id+': '+name);
   assert.equal(raw.afterOff.enabled,false);assert.equal(raw.afterOff.phase,'disabled');assert.equal(raw.acceptedResults,1);assert.equal(raw.plansAfterQuiet,2);
  } else if(raw.id.startsWith('native.typed-healing-')) {
   for(const name of ['currentEpochHealthy','noDuplicateWiring','loaderAndCefPreserved'])assert.equal(raw[name],true,raw.id+': '+name);
   assert(raw.quietObservationMs>=650);assert(raw.recovered.ownerGeneration>0);assert.equal(raw.recovered.ownerGeneration,raw.afterQuiet.ownerGeneration);
   assert.equal(raw.recovered.healthyGeneration,raw.afterQuiet.healthyGeneration);assert.equal(raw.recovered.resultGeneration,raw.afterQuiet.resultGeneration);
   assert.equal(raw.recovered.bindingPid,raw.afterQuiet.bindingPid);
  } else {
   for (const name of ['acceptedReady', 'duplicateReadyRejected', 'zeroReadyRejected', 'originalCefAlive']) assert.equal(raw[name], true, raw.id + ': ' + name);
   assert.equal(raw.plans, 2); assert(raw.initialBindingPid > 0 && raw.nextBindingPid > 0 && raw.initialBindingPid !== raw.nextBindingPid);
   assert.equal(raw.afterLoaderPid, raw.initialLoaderPid);
   assert(raw.id === typedIds.retained ? raw.initialLoaderPid === 0 : raw.initialLoaderPid > 0);
  }
  // Raw tables remain in the byte-pinned receipt; acceptance uses the measured
  // scalar and resource fields, without copying thousands of handle-table rows.
  const measurements = Object.fromEntries(Object.entries(raw).filter(([key, value]) => !['id', 'passed'].includes(key) && (value === null || typeof value !== 'object' || ['atExit', 'atDeadline', 'beforeStop', 'beforeOff', 'afterOff', 'active', 'afterDeferredBootstrap'].includes(key))));
  return {id: raw.id, name: raw.id, passed: true, evidence: rawProof, measurements};
 });
 return {rows, receipt: {schema: result.schema, passed: true, raw: rawProof, build: {path: relative(out, path.join(dir, 'BUILD.json')), sha256: hashFile(path.join(dir, 'BUILD.json'))},
  execution: {path: relative(out, path.join(dir, 'RESULT.json')), sha256: hashFile(path.join(dir, 'RESULT.json'))},
  sourcePins: {path: relative(out, path.join(dir, 'SOURCE-PINS.json')), sha256: hashFile(path.join(dir, 'SOURCE-PINS.json')), verifiedCurrentFiles: pins.files.length},
  deferredResourceExecution: {...deferredExecution, raw:{path:relative(out,deferredRaw),sha256:hashFile(deferredRaw)}},
  sharedCryptoInitialization: {scope: cold.scope, beforeHandles: cold.beforeHandles, afterHandles: cold.afterHandles, samples: cold.samples},
  currentEvidenceFor: 'destroyOnExit/destroyWhenStopStalls/explicitOffStaysOff/recoverAfterSleep; typed production path, legacy macro absent'}};
}
export function preserveHistoricalCallbackNegative({root, out, execution, nativeResult}) {
 const file = path.join(out, 'native/native-result.json'), bytes = fs.readFileSync(file);
 const source = path.join(root, 'tools/ymcc_sim/global/decky-persistent-lifecycle/native-fixture.cpp');
 const record = {classification: 'historical-in-process-callback-expected-negative', execution, path: relative(out, file), sha256: sha(bytes), bytes: bytes.length,
  source: relative(root, source), sourceSha256: hashFile(source), originalNativeResult: nativeResult,
  expectedExitCode: 1, expectedFailedCaseId: historicalStallId, currentProductionEvidence: 'typed-runtime/typed-runtime-result.json'};
 let error;
 try {
  assert.equal(execution.exitCode, 1); assert.equal(execution.passed, false); assert(!execution.error);
  assert.equal(nativeResult.nativeExecuted, true); assert.equal(nativeResult.passed, false);
  assert.match(fs.readFileSync(source, 'utf8'), /^\s*#define\s+YMCC_DECKY_RUNTIME_LEGACY_FIXTURE\s+1\b/m);
  assert.deepEqual(nativeResult.cases.filter(row => row.passed !== true).map(row => row.id), [historicalStallId]);
  const row = nativeResult.cases.find(row => row.id === historicalStallId), m = row.measurements;
  assert.equal(row.passed, false); assert.equal(m.deadlineMs, 3200); assert.equal(m.completedBeforeFixtureRelease, false);
  assert.equal(m.fixtureReleaseRequired, true); assert.equal(m.bounded, false); assert(m.elapsedMs >= 3200 && m.heldResourcesAtDeadline > 0);
  assert.equal(hashFile(file), record.sha256, 'Original historical bytes changed');
 } catch (cause) { error = cause.stack; }
 const validation = {schema: 'ymcc.decky.historical-callback-negative-validation.v1', passed: !error,
  raw: {path: record.path, sha256: record.sha256, originalExitCode: execution.exitCode, originalPassed: nativeResult.passed, expectedFailedCaseId: historicalStallId},
  originalStdout: {path: execution.stdout, sha256: execution.stdoutSha256}, originalStderr: {path: execution.stderr, sha256: execution.stderrSha256},
  ...(error ? {error} : {}), meaning: 'Expected negative preserved byte-for-byte; this is not current production callback acceptance'};
 fs.writeFileSync(path.join(out, 'native/historical-callback-negative-validation.json'), JSON.stringify(validation, null, 2) + '\n');
 return {record, validation, row: {id: historicalValidationId, name: historicalValidationId, passed: !error, measurements: validation}};
}
