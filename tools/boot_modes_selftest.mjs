import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {runtimeBundle as buildRuntimeBundle,bootFixtureChildEnvironment,fingerprints,reserveBootFixtureReport,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBootFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const commonStartupCases=[
  'common startup preserves partial list failures in the durable module receipt',
  'unreadable common startup entries are reported without blocking valid apps',
  'legacy common startup blocks unconfirmed schedules and honors native switches after confirmation',
  'common startup launches once across four modes and respects disabled or changed entries',
  'common startup rechecks Lossless Scaling after compatibility work without blocking peers',
];
const startupRegressionCases=[
  'startup distinguishes desktop template materialization from an explicit frame edit',
  'startup accepts a verified first ordinary edit migrating named tiers without adopting live defaults',
  'late Steam and timer callbacks cannot replay or overwrite a retired startup application wait',
  'boot claim never adopts startup grants added during Steam preparation or scene capture',
  'EarlyStart requires a confirmed Steam BAT for enable but never for disable',
  'startup accepts exact ordinary CPU repairs but rejects cross-bank and mismatched values',
  'ordinary repairs clear only the replaced global performance fault through reboot',
  'ordinary core and scheme edits preserve legacy global banks through four-mode startup',
  'ordinary FPS choice survives divergent scene and global frame banks without adopting the other side',
  'FxSound defaults off in all four modes and scenes follow global',
  'legacy audio defaults migrate once without overriding explicit choices or later follow-global edits',
  'saved FxSound choices survive an unrelated editor save and startup across all modes',
  'FxSound cannot be restored as a per-mode choice after shared migration',
  'FxSound startup follows the global switch in all four modes by default',
  ...commonStartupCases,
  'manual scenes do not launch applications and FxSound/LS selections never write OS startup or game profiles',
  'linked application paths use the global library spelling and execute each Windows path only once',
  'removing a linked application during a held file check revokes that pending launch before execute',
  'sleep publication retires boot Steam handoff and scene delay without rebinding on Ready',
  'boot shortcut launch receipts retain their original Ready publication',
  'one shared startup list honors timing, revoked permissions and overlapping paths',
  'platform preparation stops obsolete steps and completion after another writer changes next boot',
  'Steam startup ownership rejects late advanced writes after another renderer changes any of the four modes',
  'Decky first mode separates automatic safety shutdown from an explicit user preference',
  'Decky recovery must finish before boot modes report an active connection',
  'Xbox and combined scenes repair and enable without probing platform, Steam connection or machine capability',
  'late input proofs cannot erase mixed or invalid preparation evidence',
  'a boot document changed outside the startup queue cannot replace the claimed startup target',
  'queued disable then enable follows latest mode and does not overlap .earlystart writes',
  'EarlyStart automatic restore preserves unrelated commands and only explicit selection authorizes replacement',
  'EarlyStart loss after preflight cannot confirm a new Steam request',
  'EarlyStart absent at logon leaves Steam untouched and recovers on a later boot',
  'platform preparation EarlyStart missing skips only Steam activation',
  'platform preparation preserves a concurrent linked file replacement or power change',
  'shared CPU alerts survive scene overrides and restores in all four modes',
  'input receipt keeps current global OEM rear assignments across stale four-mode snapshots',
  'four modes keep current gyro device calibration and sensor when applying a saved motion preset',
  'input receipt validates native schema, exact counters, enclosing Host and immutable request',
  'Decky intent survives saves while legacy frame grants are retired in every mode',
];
const inputMonitorCases=[
  'legacy HUD without a bank selector keeps independent A and B appearance after a scene edit',
  'explicit HUD enable restores the chosen timing instead of the dormant global value',
  'same boot native restart keeps virtual output off across interrupted renderer claims',
  'ordinary CPU alert edits preserve their full choice across all boot modes',
  'startup applies the monitor owner selection and matches its durable receipt in every mode',
  'input receipt confirms input and gyro separately in all four modes without replay or duplicate writes',
  'physical Deck never publishes a skipped mouse preset as applied on reopen',
  'input receipt retires a write on same-scope Ready republication',
  'input receipt joins only its matching Ready publication',
  'input receipt retires a queued commit and rejoins an out-of-order Ready',
  'input receipt does not cross a confirmed suspend at the same scope',
  'input receipt survives a rejected old commit after public Ready',
  'input receipt recovers when the new public Ready publication is lost',
  'input receipt recovers after an older public Ready readback',
  'monitor owner acknowledgement repairs matching startup evidence without replay and survives renderer restart',
  'monitor owner acknowledgement remains confirmed during a later startup publication from another renderer',
  'monitor receipt retains originating publication across late ACK and settings commit',
  'boot monitor startup save and output use the original Ready publication',
];
const sdInputCases=[
  'all four modes default virtual output OFF and Steam 3/4 enable standalone Steam special keys',
  'old factory SD migrates once to global input and standalone Steam keys while explicit edits and follow-global stay intact',
  'first combined-mode selection persists OFF and standalone Steam keys without requiring an earlier preset save',
  'legacy missing applied snapshots never turn default OFF input back into the currently running persona on edit',
  'SteamDeck mouse delegates to Steam with an explicit pending receipt and never attempts forbidden native ON or backend writes',
  'capture routes a global SteamDeck persona to Steam even though native mapping state is explicitly unknown',
  'capture of a non-Steam global persona under a SteamDeck game override uses saved native mouse policy and backend without editing that override',
  'memory native mouse owner reproduces GET and forbidden mutation receipts for effective, bound and building SteamDeck personas',
];
const sdInputRegression=process.argv.includes('--sd-input-stdout-only');
if(sdInputRegression){
 assert.deepEqual(process.argv.slice(2),['--sd-input-stdout-only']);
 process.argv.splice(2,1,'--runtime-stdout-only','--collect-failures',...sdInputCases.flatMap(name=>['--case',name]));
}
const inputMonitorRegression=process.argv.includes('--input-monitor-stdout-only');
if(inputMonitorRegression){
 assert.deepEqual(process.argv.slice(2),['--input-monitor-stdout-only']);
 process.argv.splice(2,1,'--runtime-stdout-only','--collect-failures',...inputMonitorCases.flatMap(name=>['--case',name]));
}
const startupRegression=process.argv.includes('--startup-regression-stdout-only');
if(startupRegression){
 assert.deepEqual(process.argv.slice(2),['--startup-regression-stdout-only']);
 process.argv.splice(2,1,'--runtime-stdout-only','--collect-failures',...startupRegressionCases.flatMap(name=>['--case',name]));
}
const explicitReceiptOnly=process.argv.includes('--runtime-receipt-only');
const keepBundles=process.argv.includes('--keep-bundles');
const deferredMouseStdout=process.argv.includes('--deferred-mouse-stdout-only');
const runtimeStdout=process.argv[2]==='--runtime-stdout-only';
const stdoutOnly=runtimeStdout||deferredMouseStdout;
const ephemeral=process.argv.includes('--ephemeral');
if(ephemeral){
 const args=process.argv.slice(2);
 assert.equal(args.shift(),'--ephemeral','Put --ephemeral first without an output directory');
 for(let i=0;i<args.length;i++){
  if(args[i]==='--collect-failures')continue;
  assert(['--case','--filter','--case-from'].includes(args[i])&&args[i+1]&&!args[i+1].startsWith('--'),
   'Temporary boot runs only accept case selectors and --collect-failures');
  i++;
 }
}
const deferredMouseCases=[
 'deferred mouse resumes from public Ready',
 'deferred mouse resumes from public Ready while old provider read is held',
 'deferred mouse resumes from public Ready after the old backend write settles',
 'deferred mouse retires a held backend attempt on same-scope Ready republication',
 'deferred mouse waits for a new publication after a native power refusal',
 'deferred mouse does not replay after a late snapshot acknowledgement',
 'deferred mouse does not replay after a late enable acknowledgement',
 'terminal deferred mouse failure preserves requested input and unknown applied snapshot across reopen, releases listeners and never retries on late events',
 ...['generation','current-mode','current-persona'].map(fence=>`deferred mouse reconnect rejects stale ${fence} before any native mutation`),
];
if(deferredMouseStdout)assert.deepEqual(process.argv.slice(2),['--deferred-mouse-stdout-only']);
function canRunInMemory(args){
 const supported=new Set([
  ...startupRegressionCases,
  ...inputMonitorCases,
  ...sdInputCases,
  'FxSound and the common app list retain independent startup receipts',
  'startup capture accepts only a matching ordinary performance edit before the first input step',
  'startup capture preserves independent AC and DC banks over global edits',
  'selected legacy schedule tiers survive modern global inheritance without replacing explicit controls',
  'old performance presets preserve unspecified frame sides and apply explicit OFF without capturing references',
  'first boot frame rates honor legacy sources, explicit off, and device templates',
  'empty and metadata-only scheduling fields never claim performance during frame restoration',
  'a frame-only scene never claims the global performance schedule on startup',
  'legacy schedule banks take precedence over inherited performance values without replacing explicit edits',
  'platform preparation actual native reader and strict audio startup reader reject unknown observation',
  'display startup preserves current resolution and rejects inverted mode fallback',
  'actual display platform rejects invented brightness and retains saved but inactive power-plan receipts',
  'save returns increasing revisions, rejects stale writers, and preserves games and unrelated extensions',
  'boot selection and bank reset compare saved mouse intent independently of SteamDeck delegation',
  'global mouse defaults to automatic YMCC and explicit scene overrides remain independent',
  'legacy input references never promote a running mouse template into another mode',
  'legacy global origin never launches missing inherited software or fabricates input activation',
  'deferred mouse reconnect respects retirement or replacement of the pending input snapshot',
  'saving a future mouse/persona draft and choosing a different next boot preserve the original startup deferred handoff',
  'deferred mouse resumes from public Ready',
  'overlapping native mouse events serialize one provider read and one confirmed backend/start transaction',
  'sleep publication retires boot Steam handoff and scene delay without rebinding on Ready',
  'Steam process existence without a confirmed instance remains pending until connection identity is available',
  'boot shortcut launch receipts retain their original Ready publication',
  'performance receipt rejects a reused PID and accepts the current game only',
  'performance receipt survives a rejected old commit after public Ready',
 ]);
 const selected=new Set();
 let outputs=0, flags=0;
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(runtimeStdout&&i===0)continue;
  if(runtimeStdout&&arg!=='--case'&&arg!=='--collect-failures')return false;
  if(arg==='--runtime-receipt-only'&&++flags===1)continue;
  if(!explicitReceiptOnly&&arg==='--collect-failures')continue;
  if(arg==='--out-dir'&&++outputs===1&&args[i+1]&&!args[i+1].startsWith('--')){i++;continue;}
  if(arg==='--case'&&supported.has(args[i+1])&&!selected.has(args[i+1])){selected.add(args[++i]);continue;}
  return false;
 }
 return selected.size>0&&outputs===(runtimeStdout?0:1);
}
const receiptOnly=canRunInMemory(process.argv.slice(2));
if(runtimeStdout&&!receiptOnly)throw Error('Runtime stdout requires supported exact --case names without output or source overrides');
if(explicitReceiptOnly&&!receiptOnly)throw Error('Runtime receipt-only supports only the designated exact --case values and one --out-dir');
const sourceIndex=process.argv.indexOf('--boot-modes-source');
if(sourceIndex>=0&&!process.argv[sourceIndex+1])throw Error('--boot-modes-source requires an original production source file');
const startupBridgeSourceIndex=process.argv.indexOf('--startup-bridge-source');
if(startupBridgeSourceIndex>=0&&!process.argv[startupBridgeSourceIndex+1])throw Error('--startup-bridge-source requires an original bridge source file');
const startupBridgeSource=path.resolve(startupBridgeSourceIndex<0?'src/bridge/yeman.ts':process.argv[startupBridgeSourceIndex+1]);
const modelSourceIndex=process.argv.indexOf('--boot-mode-model-source');
if(modelSourceIndex>=0&&!process.argv[modelSourceIndex+1])throw Error('--boot-mode-model-source requires an original model source file');

if(process.argv.includes('--static-wake-receipt-validation-only')){
 assert.deepEqual(process.argv.slice(2),['--static-wake-receipt-validation-only']);
 const {runStaticWakeReceiptValidation}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 const report=await runStaticWakeReceiptValidation();
 await new Promise(resolve=>process.stdout.write(JSON.stringify(report)+'\n',resolve));
 process.exit(report.pass?0:1);
}
if(process.argv.includes('--sleep-button-apply-status-only')){
 assert.deepEqual(process.argv.slice(2),['--sleep-button-apply-status-only']);
 const {runSleepButtonApplyStatus}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 const report=await runSleepButtonApplyStatus();
 await new Promise(resolve=>process.stdout.write(JSON.stringify(report)+'\n',resolve));
 process.exit(0);
}
if(process.argv.includes('--hibernate-size-bridge-only')){
 assert.deepEqual(process.argv.slice(2),['--hibernate-size-bridge-only']);
 const {runHibernateSizeBridge}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 console.log(JSON.stringify(await runHibernateSizeBridge()));
 process.exit(0);
}
if(process.argv.includes('--sleep-power-boot-owner')&&process.argv.includes('--stdout-only')){
 const args=process.argv.slice(2);
 assert(args.every(arg=>arg==='--sleep-power-boot-owner'||arg==='--stdout-only'||/^--sleep-power-owner-(mode|operation|stage|kind)=.+$/.test(arg)));
 const {runSleepPowerBootOwner}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 console.log(JSON.stringify(await runSleepPowerBootOwner(undefined,args)));
 process.exit(0);
}
if(process.argv.includes('--sleep-timeouts')&&process.argv.includes('--stdout-only')){
 const args=process.argv.slice(2);
 const scope=['--s4-admission-only','--publication-only'].filter(flag=>args.includes(flag));
 assert(args.length===3&&new Set(args).size===3&&scope.length===1,
  '--sleep-timeouts --stdout-only requires exactly one in-memory scope');
 const {runSleepTimeouts}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 const report=await runSleepTimeouts(undefined,args);
 await new Promise(resolve=>process.stdout.write(JSON.stringify(report)+'\n',resolve));
 process.exit(report.pass?0:1);
}
const standaloneModuleFiles=process.argv[2]==='--all-module-native-files'&&process.argv.slice(3).every(arg=>arg.startsWith('--all-module-only='));
if(standaloneModuleFiles){
 const {withMotionOutput}=await import('./fixtures/hc_reviewed_calibration/toolchain.mjs');
 await withMotionOutput(path.resolve(import.meta.dirname,'../../../..'),undefined,out=>runBoot(out));
}
else if(stdoutOnly){
 const {withMonitorModelOutput}=await import('./fixtures/hwinfo_fixture_output.mjs');
 await withMonitorModelOutput(null,'boot-memory',()=>runBoot(undefined));
}
else await withBootFixtureOutput(process.argv.slice(2),runBoot,{ephemeral});
async function runBoot(out,writer,archiveFailure){
const reusableRoot=(directory,options)=>directory===out&&!deferredMouseStdout&&sourceIndex<0&&modelSourceIndex<0&&!Object.keys(options).length;
const runtimeBundle=(directory,options={})=>buildRuntimeBundle(directory,{...options,
 inMemory:receiptOnly||deferredMouseStdout||!!options.actualDisplayPlatform,
 reuseCompiled:reusableRoot(directory,options),
 disposable:reusableRoot(directory,options)&&!keepBundles&&!receiptOnly&&startupBridgeSourceIndex<0,
 ...(sourceIndex<0?{}:{bootModesSource:path.resolve(process.argv[sourceIndex+1])}),
 ...(modelSourceIndex<0?{}:{bootModeModelSource:path.resolve(process.argv[modelSourceIndex+1])})});
if(process.argv.includes('--shell-public-wire')&&(process.argv.includes('--shell-public-power')||process.argv.includes('--shell-power-case')||process.argv.includes('--shell-power-reuse')))throw Error('SHELL_PUBLIC_SCOPE_CONFLICT');
if(process.argv.includes('--shell-public-wire')){const {runShellPublicWire}=await import('./boot_modes_fixture/brightnessOwner.mjs');const result=await runShellPublicWire(out);fs.writeFileSync(path.join(out,'boot-modes-runtime.json'),JSON.stringify({pass:true,selection:'shell-public-wire',actual:result,counts:{passed:13,failed:0},originalCanonicalId:'settings.boot-modes-runtime',fullDefaultRun:false},null,2)+'\n',{flag:'wx'});return;}
if(process.argv.includes('--shell-public-power')||process.argv.includes('--game-detect-public-power')){const {runShellOwnerNative}=await import('./boot_modes_fixture/brightnessOwner.mjs');const result=await runShellOwnerNative(out,process.argv.slice(2));fs.writeFileSync(path.join(out,'boot-modes-runtime.json'),JSON.stringify({pass:true,selection:'shell-public-power',actual:result,counts:{passed:result.actualRows,failed:0},originalCanonicalId:'settings.boot-modes-runtime',fullDefaultRun:false},null,2)+'\n',{flag:'wx'});return;}
if(process.argv.includes('--sleep-timeouts')){const {runSleepTimeouts}=await import('./boot_modes_fixture/sleepTimeouts.mjs');await runSleepTimeouts(out,process.argv.slice(2));return;}
if(process.argv.includes('--gpu-schedule')){const {runGpuScheduleFirstRun}=await import('./boot_modes_fixture/gpuScheduleFirstRun.mjs');await runGpuScheduleFirstRun(out,process.argv.slice(2));return;}
const filterIndex=process.argv.indexOf('--filter');
const filter=filterIndex>=0?process.argv[filterIndex+1]:null;
if(filterIndex>=0&&!filter)throw Error('--filter requires an exact case-name substring');
const exactCases=deferredMouseStdout?[...deferredMouseCases]:[];
if(standaloneModuleFiles)exactCases.push('partial scenes merge recursive defaults, replace arrays, follow latest global, and never alias the source');
for(let index=2;index<process.argv.length;index++)if(process.argv[index]==='--case'){
 const name=process.argv[++index];if(!name||name.startsWith('--')||exactCases.includes(name))throw Error('--case requires unique exact original case names');exactCases.push(name);
}
if(exactCases.length&&filter)throw Error('Choose --case or --filter');
const caseFromIndex=process.argv.indexOf('--case-from'),caseFrom=caseFromIndex>=0?process.argv[caseFromIndex+1]:null;
assert(caseFromIndex<0||typeof caseFrom==='string'&&!!caseFrom&&!filter&&!exactCases.length,'Choose an exact --case-from name without another selector');
let caseFromReached=!caseFrom;
const notRun=[];
const collectFailures=process.argv.includes('--collect-failures');
let halted=false;
const report={selection:exactCases.length?'cases:'+exactCases.join('|'):filter||(caseFrom?'from:'+caseFrom:'all'),notRun,schema:1,suite:'boot-modes-runtime',pass:false,isolation:'Bundled actual bootModeModel.ts and bootModes.ts; every imported native owner is aliased to memory; no installed application.',assertions:[],sourceHashes:{},errors:[]};
// Reserve the existing report name before bundling or running any cases. A failed
// setup keeps this ticket so a retry cannot overwrite a partial run's evidence.
const reportName='boot-modes-runtime.json';
if(!stdoutOnly)reserveBootFixtureReport(out,reportName,'Boot Modes runtime',{schema:1,suite:report.suite,selection:report.selection},['boot-runtime.mjs']);
const {model:m,boot:b,desktopStartup:desktop,gameBarStartup:gameBar,ports:p,shortcuts,inputs,releaseRuntime}=await runtimeBundle(out);
const suppliedControllerInput=process.argv.indexOf('--controller-input');if(suppliedControllerInput>=0){const file=path.resolve(process.argv[suppliedControllerInput+1]);if(!fs.existsSync(file))throw Error('Missing actual editor receipt');inputs.push(path.relative(process.cwd(),file));}
const nativeContractInputs=['src/bridge/bootModePlatform.ts','native/early_start_service.h','src/bridge/performanceSchedule.ts','PowerControl/settings-defaults-v1.json','tools/fixtures/performance_memory_fixture.mjs','src/bridge/gamePolicyRuntime.ts','src/bridge/settingsSnapshot.ts','src/bridge/powerLifecycleState.ts','src/bridge/frameRateLimits.ts','tools/continuous_performance_selftest.mjs','tools/boot_modes_fixture/performancePreferences.mjs','src/components/BootModeWorkbench.vue','tools/boot_modes_fixture/legacyOrigin.mjs','src/bridge/inputApplicationReceipt.ts','src/bridge/inputConfigHash.ts','native/input_application_receipt.h','tools/boot_modes_fixture/inputReceipts.mjs','src/bridge/bootModeGlobalPreferences.ts','src/bridge/steamAppearance.ts','src/bridge/steamAppearanceDraft.ts','src/views/SleepGuardView.vue','tools/boot_modes_fixture/sleepTimeouts.mjs','native/boot_mode_preferences.h','native/screen_touchpad_profile_store.h','src/App.vue','native/main.cpp','native/boot_mode_shortcuts.h','src/bridge/gameproc.ts','src/bridge/ipc.ts','src/bridge/yeman.ts','src/bridge/steamUi.ts','src/bridge/settingsRepository.ts','tools/fixtures/settings_baseline.mjs'];
report.sourceHashes=fingerprints([...new Set([...inputs,...nativeContractInputs,'src/bridge/powerResume.ts','tools/boot_modes_selftest.mjs','tools/boot_modes_fixture/harness.mjs','tools/boot_modes_fixture/preferenceRoundTrips.mjs'])]);
if(sdInputRegression)Object.assign(report.sourceHashes,fingerprints(['tools/fixtures/hwinfo_fixture_output.mjs']));
if(inputMonitorRegression)Object.assign(report.sourceHashes,fingerprints([
 'tools/fixtures/hwinfo_fixture_output.mjs','tools/boot_modes_fixture/inputReceipts.mjs',
 'tools/boot_modes_fixture/monitorOwner.mjs','src/bridge/monitorOutput.ts','src/bridge/monitorHudDrag.ts',
 'src/bridge/monitorHudVisibility.ts','src/bridge/monitorOverview.ts','src/components/MonitorOutputSettings.vue'
]));
if(startupRegression)Object.assign(report.sourceHashes,fingerprints([
 'tools/fixtures/hwinfo_fixture_output.mjs','tools/boot_modes_fixture/monitorOwner.mjs',
 'tools/boot_modes_fixture/preparation.mjs'
]));
if(!stdoutOnly)Object.assign(report.sourceHashes,fingerprints(['tools/fixtures/hwinfo_fixture_output.mjs',
 ...(ephemeral?['tools/fixtures/fixture_failure_budget.mjs','tools/ymcc_sim/global/decky-update-recovery/pack-failure.ps1']:[])]));
if(startupBridgeSourceIndex>=0)report.startupBridgeSource=fingerprints([path.relative(process.cwd(),startupBridgeSource)]);
if(!globalThis.window)globalThis.window=new EventTarget();
// No real browser storage in this fixture. Model a clean renderer without an active game.
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>null}});
// Hundreds of fresh ESM owners remain in Node's module cache until exit.
// Run the common-app matrix serially in a separate heap, not with a larger heap.
const commonRows=new Map();
if(startupRegression){
 const child=spawnSync(process.execPath,[import.meta.filename,'--runtime-stdout-only','--collect-failures',
  ...commonStartupCases.flatMap(name=>['--case',name])],{
  env:bootFixtureChildEnvironment(process.env.TEMP),encoding:'utf8',windowsHide:true,
  stdio:['ignore','pipe','inherit'],timeout:180000,maxBuffer:4*1024*1024
 });
 try{
  if(child.error)throw child.error;
  assert([0,1].includes(child.status),'Common startup child failed: '+(child.signal??child.status));
  const part=JSON.parse(child.stdout);
  assert.equal(part.suite,report.suite);
  assert.equal(part.selection,'cases:'+commonStartupCases.join('|'));
  assert.equal(part.pass,child.status===0);
  assert.equal(part.pass,part.assertions.every(row=>row.pass===true));
  assert.deepEqual(part.errors,[]);
  assert.deepEqual(part.assertions.map(row=>row.name).sort(),[...commonStartupCases].sort());
  for(const [file,sha] of Object.entries(part.sourceHashes)){
   if(Object.hasOwn(report.sourceHashes,file))assert.equal(report.sourceHashes[file],sha,file);
   else report.sourceHashes[file]=sha;
  }
  for(const row of part.assertions)commonRows.set(row.name,row);
 }catch(error){
  report.assertions.push({name:'common startup child',pass:false,error:error.stack||String(error)});
 }
}
const test=async(name,run)=>{
 if(startupRegression&&commonStartupCases.includes(name)){
  const row=commonRows.get(name);
  if(row)report.assertions.push(row);
  return;
 }
 if(!caseFromReached){if(name===caseFrom)caseFromReached=true;else{notRun.push(name);return;}}if(halted&&!collectFailures||filter&&!name.includes(filter)||exactCases.length&&!exactCases.includes(name)){notRun.push(name);return;}b.cancelBootModeDeferredMouse?.();p.reset();
 if(process.env.YMCC_BOOT_CASE_TRACE==='1')console.error('[boot-case]',Math.round(performance.now()),Math.round(process.memoryUsage().heapUsed/1048576),name);
 const powerWatches=[];
 const ready=async({ports=p,boot=b}={})=>{const stop=await ports.startAppPowerWatch();powerWatches.push(()=>{try{boot.cancelBootModeLaunches();}finally{stop();}});};
 try{const evidence=await run(ready);report.assertions.push({name,pass:true,...(evidence?{evidence:structuredClone(evidence)}:{})});}catch(error){halted=true;report.assertions.push({name,pass:false,error:error.stack||String(error)});}finally{for(const release of powerWatches.reverse())release();b.cancelBootModeDeferredMouse?.();}};
const waitSignal=async(signal,label)=>{let timer;try{return await Promise.race([signal,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out waiting for '+label)),1500);})]);}finally{clearTimeout(timer);}};
const startMode=(id,document)=>b.applyBootMode(id,document,{startup:true});
await test('masked mouse capture follows saved backend compatibility without recording the temporary owner',async()=>{
 const fields=input=>[input.mouse,input.mousePolicy,input.mouseBackend];
 const rows=[
  ['steam','auto',['off','off','ymcc']],
  ['unknown-backend','on',['joyxoff','on','joyxoff']],
  ['gamebar','on',['ymcc','on','ymcc']],
  ['ymcc','auto',['auto','auto','ymcc']],
  ['joyxoff','off',['off','off','joyxoff']],
 ];
 for(const state of [{provider:'steam',controlAllowed:true},{provider:'ymcc',controlAllowed:false}]){
  Object.assign(p.state.mouse,state,{backend:'ymcc',mode:'on',stateKnown:false,desktopMousePreset:3});
  for(const [mouseBackend,mouseMode,expected] of rows){
   Object.assign(p.settings.gamepad,{mouseBackend,mouseMode});
   const before=structuredClone(p.settings), snapshot=await b.captureBootModeSnapshot();
   assert.deepEqual(fields(snapshot.input),expected,`${state.provider}/${mouseBackend}/${mouseMode}`);
   assert.equal(snapshot.input.desktopMousePreset,undefined);
   assert.deepEqual(p.settings,before);
  }
 }
 p.settings.input.outputTarget.persona='steamdeck';
 assert.equal((await b.captureBootModeSnapshot()).input.mouse,'steamdeck');
 return {maskedPreferences:rows.length*2,explicitSteamDeckDelegation:true,settingsUnchanged:true};
});
if(process.argv.includes('--global-mouse-editor-files'))await test('global mouse editor receipt matches durable same-boot preset retirement',async()=>{
 const {createDiskRuntime,prepareDiskSettings,readDiskEvidence}=await import('./boot_modes_fixture/diskSettings.mjs');
 const {bootFixtureOutputFile}=await import('./boot_modes_fixture/harness.mjs');
 const compact=!process.argv.includes('--keep-copies');
 const boot='fixture-windows-boot-1',baseline=await b.captureBootModeSnapshot(),rows=[];
 const defaults=JSON.parse(fs.readFileSync('PowerControl/settings-defaults-v1.json','utf8'));
 const native=prepareDiskSettings(path.join(out,'native'),{storageRoot:out});
 try{
  for(const [name,mouse,mode,backend,preset,fail] of [
   ['policy','off','off','ymcc',undefined,false],
   ['backend','joyxoff','on','joyxoff',undefined,false],
   ['unchanged','ymcc','on','ymcc',2,false],
   ['unrelated',null,'auto','ymcc',2,false],
   ['retired-while-editing',null,'auto','ymcc',undefined,false],
   ['replaced-while-editing',null,'auto','ymcc',3,false],
   ['write-failed','off','auto','ymcc',2,true],
   ['retired-steam-auto','auto','auto','ymcc',undefined,false],
   ['retired-steam-unrelated',null,'off','steam',2,false],
   ['joyxoff-auto','auto','auto','joyxoff',undefined,false],
  ]){
   const dir=path.join(out,name);
   assert(!fs.existsSync(dir),'Fresh mouse editor case required');
   const disk=await createDiskRuntime(dir,native,{compactEvidence:compact&&!fail,moduleDirectory:path.join(out,'editor-module')});
   const initial=structuredClone(defaults),doc=m.createBootModeDocument(baseline);
   doc.current='steam';doc.boot='xbox';doc.bootEnabled=true;
   doc.scenes.steam.overrides.input={mouse:'ymcc',desktopMousePreset:2};
   doc.activeSnapshot.input={...doc.activeSnapshot.input,mouse:'ymcc',desktopMousePreset:2};
   if(name==='backend'||name==='unchanged')initial.gamepad.mouseMode='on';
   if(name.startsWith('retired-steam'))Object.assign(initial.gamepad,{mouseMode:'off',mouseBackend:'steam'});
   if(name==='joyxoff-auto')Object.assign(initial.gamepad,{mouseMode:'off',mouseBackend:'joyxoff'});
   initial.input.startupObservedBoot=boot;
   initial.extensions={...initial.extensions,bootModes:doc,bootModesAppliedBoot:boot,bootModesActiveBoot:boot,untouched:{keep:true}};
   disk.writeRaw(initial);
   disk.a.ports.hooks.bootIdentity=()=>boot;
   const {document,initialSource}=await disk.a.boot.loadBootModes({editorOnly:true}),draft=structuredClone(document);
   if(name.endsWith('-while-editing')){
    assert.equal(document.activeSnapshot.input.desktopMousePreset,2);
    for(const mouseMode of ['off','auto']){
     const baseline=disk.read(),next=structuredClone(baseline);
     next.gamepad.mouseMode=mouseMode;
     assert((await native.invoke(disk.file,{operation:'write',content:JSON.stringify(next),baseline})).ok);
     assert.equal(disk.read().extensions.bootModes.activeSnapshot.input.desktopMousePreset,undefined);
    }
    if(name==='replaced-while-editing'){
     const baseline=disk.read(),next=structuredClone(baseline);
     next.extensions.bootModes.activeSnapshot.input.desktopMousePreset=3;
     assert((await native.invoke(disk.file,{operation:'write',content:JSON.stringify(next),baseline})).ok);
    }
    assert.equal(disk.read().extensions.bootModes.revision,draft.revision);
    assert.equal(disk.read().extensions.bootModes.activeSnapshot.input.desktopMousePreset,preset);
   }
   if(mouse)draft.global.input.mouse=mouse;
   else draft.global.background.ui.backgroundOpacity=.47;
   const before=fs.readFileSync(disk.file),calls=disk.a.ports.calls.length;
   disk.faults.failWrite=fail;
   const save=disk.a.boot.saveBootModes(draft,draft.revision,initialSource,document);
   let receipt;
   if(fail){await assert.rejects(save);assert.deepEqual(fs.readFileSync(disk.file),before);assert(!fs.existsSync(disk.file+'.bak'));}
   else receipt=await save;
   const saved=disk.read(),reopened=await disk.moduleAt('reopened');
   const {document:readBack}=await reopened.boot.loadBootModes({editorOnly:true});
   assert.equal(saved.gamepad.mouseMode,mode,name);
   assert.equal(saved.gamepad.mouseBackend,backend,name);
   assert.deepEqual([saved.input.startupObservedBoot,saved.extensions.bootModesAppliedBoot,saved.extensions.bootModesActiveBoot],[boot,boot,boot],name);
   assert.equal(saved.extensions.bootModes.activeSnapshot.input.desktopMousePreset,preset,name+' persisted');
   assert.equal(readBack.activeSnapshot.input.desktopMousePreset,preset,name+' reopened');
   assert.deepEqual(readBack.scenes,document.scenes,name);
   assert.deepEqual([readBack.current,readBack.boot,readBack.bootEnabled],['steam','xbox',true],name);
   assert.equal(saved.extensions.bootModesAppliedBoot,boot,name);
   assert.equal(saved.extensions.bootModesDeferredBoot,fail?undefined:boot,name);
   assert.deepEqual(saved.extensions.untouched,{keep:true},name);
   assert(!disk.a.ports.calls.slice(calls).some(c=>['mouse.backend','mouse.enable','mouse.policy'].includes(c.op)),name);
   const fileEvidence=disk.flush();
   if(receipt)assert.equal(receipt.activeSnapshot.input.desktopMousePreset,preset,name+' save receipt');
   if(mouse==='auto')for(const doc of [saved.extensions.bootModes,receipt,readBack]){
    assert.deepEqual([doc.global.input.mouse,doc.global.input.mousePolicy,doc.global.input.mouseBackend],['auto','auto',backend],name);
   }
   rows.push({name,mode,backend,preset:preset??null,...(fileEvidence?{fileEvidence}:{})});
  }
  // Keep the injected failure and any unrecognized files in their original layout.
  function verify({name,fileEvidence}){
   const dir=path.join(out,name),config=path.join(dir,'PowerControl');
   const data=readDiskEvidence(dir,fileEvidence);
   assert(data.has('file-trace.json'));
   const files=fs.readdirSync(config).sort();
   assert.deepEqual(files,['yeman-settings.json','yeman-settings.json.bak']);
   return files.map(leaf=>{
    const file=bootFixtureOutputFile(config,leaf);
    assert(fs.readFileSync(file).equals(data.get('persisted/'+leaf)),'Mouse editor archive mismatch');
    return file;
   });
  }
  const packed=rows.filter(row=>row.fileEvidence);
  packed.forEach(verify);
  for(const row of packed){
   const files=verify(row);
   for(const file of files)fs.unlinkSync(file);
   fs.rmdirSync(path.dirname(files[0]));
  }
  return rows;
 }finally{await native.close();}
});
await test('boot selection and bank reset compare saved mouse intent independently of SteamDeck delegation',async ready=>{
 const rows=[];
 for(const action of ['select','reset','restore-select'])for(const backend of ['ymcc','joyxoff'])for(const policy of ['auto','on','off'])for(const conflict of ['none','policy','backend','scene']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,key=[action,backend,policy,conflict].join('/');
  Object.assign(q.settings.gamepad,{mouseBackend:backend,mouseMode:policy});
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.global.input.persona='steamdeck';
  Object.assign(doc.global.input.outputTarget,{persona:'steamdeck',buttonMappingEnabled:true});
  doc.global.softwareLaunch={paths:[],timing:'manual',delay:7};
  q.settings.extensions.bootModes=structuredClone(doc);
  const state=await a.boot.loadBootModes({overviewOnly:true});
  assert.equal(a.model.resolveBootMode(state.document,'global').input.persona,'steamdeck',key);
  if(action==='restore-select'){
   await a.boot.restoreSelectedBootMode(q.captureSharedPowerPublicationPermit(),new AbortController().signal);
   const result=q.settings.extensions.bootModesStartupResult;
   assert.notEqual(result.status,'failed',key);
   assert.equal(result.sourceRevision,state.document.revision,key);
   assert(result.revision>state.document.revision,key);
  }
  if(action==='select'){
   const stored=q.settings.extensions.bootModes;
   q.settings.extensions.bootModesStartupResult={schema:1,boot:q.settings.input.startupObservedBoot,mode:stored.current,
    sourceRevision:stored.revision,revision:++stored.revision,status:'applied',applied:[],pending:[],skipped:[]};
  }
  if(conflict==='policy')q.settings.gamepad.mouseMode=policy==='on'?'auto':'on';
  if(conflict==='backend')q.settings.gamepad.mouseBackend=backend==='ymcc'?'joyxoff':'ymcc';
  if(conflict==='scene')q.settings.extensions.bootModes.scenes.xbox.name='other window';
  const before=structuredClone(q.settings);
  if(conflict!=='none'){
   await assert.rejects(action==='reset'?a.boot.resetBootModeBanks(state):a.boot.chooseBootMode('xbox',state.document),/配置已变化/,key);
   assert.deepEqual(q.settings,before,key);
  }else if(action!=='reset'){
   const saved=await a.boot.chooseBootMode('xbox',state.document);
   assert.equal(saved.boot,'xbox',key);
   assert.equal(saved.global.input.persona,'steamdeck',key);
   assert.deepEqual(q.settings.gamepad,before.gamepad,key);
  }else{
   const saved=await a.boot.resetBootModeBanks(state);
   assert.equal(saved.bootEnabled,false,key);
   assert.equal(saved.global.input.persona,'disabled',key);
   assert.deepEqual(saved.global.softwareLaunch,doc.global.softwareLaunch,key);
   assert.deepEqual(q.settings.gamepad,before.gamepad,key);
   const fresh=(await a.boot.loadBootModes({overviewOnly:true})).document;
   assert.deepEqual([fresh.global.input.mousePolicy,fresh.global.input.mouseBackend],[policy,backend],key);
  }
  rows.push(key);
 }
 return rows;
});
await test('global mouse defaults to automatic YMCC and explicit scene overrides remain independent',async ready=>{
 for(const mode of m.BOOT_MODE_IDS){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports;
  try{
   Object.assign(q.settings.gamepad,{mouseMode:'auto',mouseBackend:'ymcc'});
   Object.assign(q.state.mouse,{mode:'off',on:false,backend:'ymcc',pending:false});
   const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   Object.assign(doc,{boot:mode,bootEnabled:true});
   q.settings.extensions.bootModes=doc;
   q.hooks.mouseWrite=(_ctx,value)=>{
    if(value==='auto')Object.assign(q.state.mouse,mode==='global'?{pending:true}:
      {pending:false,stateKnown:false,reason:mode==='steam'?'desktop_visibility_return_pending':'desktop_exclusive_input_pending'});
   };
   await a.boot.restoreSelectedBootMode();
   await a.boot.loadBootModes({overviewOnly:true});
   const ext=q.settings.extensions;
   assert.equal(q.calls.filter(c=>c.op==='mouse.policy').length,1,mode);
   assert(!ext.bootModesStartupResult.applied.includes('模拟鼠标'),mode+' pending was marked applied');
   assert(ext.bootModesStartupResult.pending.some(v=>v.includes('等待提供程序连接')),mode);
   assert.equal(ext.bootModes.activeSnapshot.input.mouse,null,mode);
   assert.equal(q.settings.gamepad.mouseMode,'auto');
   delete q.hooks.mouseWrite;
   const calls=()=>q.calls.filter(c=>['mouse.policy','mouse.enable','mouse.backend'].includes(c.op)).length;
   const prior=calls();
   Object.assign(q.state.mouse,{pending:false,stateKnown:true,mode:'auto',on:false,reason:'backend_stopped',policyReason:'ymcc_foreground_paused'});
   for(const stale of [{backend:'joyxoff'},{mode:'off'},{desktopMousePreset:2},{superseded:true},{desktopInputPending:true},{requestedOn:true},{reason:'desktop_exclusive_input_pending'}]){
    const saved=structuredClone(q.state.mouse);
    Object.assign(q.state.mouse,stale);
    await q.emitMemoryIpc('mouseMode.changed',structuredClone(q.state.mouse));
    await a.boot.loadBootModes({overviewOnly:true});
    assert.equal(q.settings.extensions.bootModes.activeSnapshot.input.mouse,null,mode+' '+JSON.stringify(stale));
    q.state.mouse=saved;
   }
   // The inverse race must not commit a superseded positive sample either.
   const beforeLoss=q.state.mouseReads;
   q.hooks.mouseAfterSample=async()=>{
    delete q.hooks.mouseAfterSample;
    q.state.mouse.pending=true;
    await q.emitMemoryIpc('mouseMode.changed',q.state.mouse);
   };
   await q.emitMemoryIpc('mouseMode.changed',q.state.mouse);
   for(let n=0;n<5;n++)await new Promise(resolve=>setImmediate(resolve));
   assert.equal(q.state.mouseReads,beforeLoss+2,mode+' revalidate a superseded positive sample');
   assert.equal(q.settings.extensions.bootModes.activeSnapshot.input.mouse,null,mode+' stale positive sample');
   // The final ready event arrives after the GET sampled pending but before its reply.
   const reads=q.state.mouseReads;
   q.state.mouse.pending=true;
   q.hooks.mouseAfterSample=async()=>{
    delete q.hooks.mouseAfterSample;
    q.state.mouse.pending=false;
    await Promise.all(['mouseMode.changed','gamepad.mouse-toggle'].map(event=>q.emitMemoryIpc(event,q.state.mouse)));
    assert.equal(q.state.mouseReads,reads+1,mode+' concurrent read');
   };
   await q.emitMemoryIpc('mouseMode.changed',structuredClone(q.state.mouse));
   for(let n=0;n<5;n++)await new Promise(resolve=>setImmediate(resolve));
   await a.boot.loadBootModes({overviewOnly:true});
   assert.equal(q.settings.extensions.bootModes.activeSnapshot.input.mouse,'auto',mode+' missed final mouse event');
   assert.equal(q.state.mouseReads,reads+2,mode+' coalesce final notifications');
   assert(q.settings.extensions.bootModesStartupResult.applied.includes('模拟鼠标'),mode);
   assert.equal(calls(),prior,mode+' must only read back the submitted policy');
  }finally{a.boot.cancelBootModeDeferredMouse();}
 }
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const compiled=await compileSettingsConsumer(process.cwd());
 const baseline=await b.captureBootModeSnapshot();
 const settings=await createSettingsFixture(compiled,null).repo.loadSettings();
 const mouse=({mouse,mousePolicy,mouseBackend})=>[mouse,mousePolicy,mouseBackend];
 const document=b.readStoredBootMode(settings,baseline);
 assert.deepEqual(mouse(document.global.input),['auto','auto','ymcc']);
 for(const [saved,expected] of [
  [{},['auto','auto','ymcc']],
  [{mouseMode:'off'},['off','off','ymcc']],
  [{mouseMode:'on'},['ymcc','on','ymcc']],
  [{mouseBackend:'joyxoff'},['auto','auto','joyxoff']],
  [{mouseMode:'auto',mouseBackend:'gamebar'},['auto','auto','ymcc']],
  [{mouseMode:'bad',mouseBackend:'ymcc'},['off','off','ymcc']],
 ]){
  const legacy=structuredClone(settings);
  delete legacy.gamepad.mouseMode;delete legacy.gamepad.mouseBackend;
  Object.assign(legacy.gamepad,saved);
  const loaded=await createSettingsFixture(compiled,legacy).repo.loadSettings();
  const parsed=b.readStoredBootMode(loaded,baseline);
  for(const mode of m.BOOT_MODE_IDS)
   assert.deepEqual(mouse(m.resolveBootMode(parsed,mode).input),expected,mode+' '+JSON.stringify(saved));
 }
 document.scenes.xbox.overrides.input={mouse:'joyxoff'};
 settings.extensions.bootModes=document;
 assert.equal(b.readStoredBootMode(settings,baseline).scenes.xbox.overrides.input.mouse,'joyxoff');
 Object.assign(settings.gamepad,{mouseMode:'off',mouseBackend:'joyxoff'});
 assert.deepEqual(mouse(b.readStoredBootMode(settings,baseline).global.input),['off','off','joyxoff']);
 const captured=structuredClone(baseline);
 captured.input.desktopMousePreset=2;
 const seed=m.createBootModeDocument(captured);
 assert.equal(seed.global.input.desktopMousePreset,undefined);
 assert.equal(seed.activeSnapshot.input.desktopMousePreset,2);
 seed.global.input.desktopMousePreset=1;
 delete seed.activeSnapshot.input.desktopMousePreset;
 seed.scenes.steam.overrides.input={mouse:'ymcc',desktopMousePreset:0};
 seed.scenes.xbox.rememberedOverrides={input:{mouse:'ymcc',desktopMousePreset:3}};
 const raw=structuredClone(seed),loaded=m.normalizeBootModeDocument(seed,captured);
 assert.deepEqual(seed,raw);
 assert.equal(loaded.activeSnapshot.input.desktopMousePreset,undefined);
 assert.equal(m.resolveBootMode(loaded,'global').input.desktopMousePreset,undefined);
 assert.equal(m.resolveBootMode(loaded,'steam').input.desktopMousePreset,0);
 for(const id of ['xbox','xbox-steam']){
  m.setBootModeModuleScope(loaded,id,'input',true);
  assert.equal(loaded.scenes[id].overrides.input.desktopMousePreset,id==='xbox'?3:undefined);
 }
 for(const preset of [0,1,2,3,null]){
  seed.activeSnapshot.input.desktopMousePreset=preset;
  assert.equal(m.normalizeBootModeDocument(seed,captured).activeSnapshot.input.desktopMousePreset,preset);
 }
});
await test('legacy input references never promote a running mouse template into another mode',async ready=>{
 await ready();
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const kind of id==='global'?['inherit']:['inherit','independent','explicit']){
  p.reset();
  Object.assign(p.settings.gamepad,{mouseMode:'auto',mouseBackend:'ymcc'});
  Object.assign(p.state.mouse,{mode:'on',on:true,provider:'ymcc',backend:'ymcc',desktopMousePreset:2});
  const before=await b.captureBootModeSnapshot(),raw=m.createBootModeDocument(before);
  raw.current='steam';raw.boot=id;raw.bootEnabled=true;
  delete raw.global.input;
  const expected=kind==='explicit'?0:undefined;
  if(kind!=='inherit'){
   const input={...structuredClone(before.input),mouse:'auto',mousePolicy:'auto'};
   delete input.desktopMousePreset;
   if(kind==='explicit')input.desktopMousePreset=expected;
   raw.scenes[id].overrides.input=input;
  }
  p.settings.extensions.bootModes=structuredClone(raw);
  const {document,baseline}=await b.loadBootModes();
  assert.equal(baseline.input.desktopMousePreset,undefined,'global reference imported the running preset');
  assert.equal(m.previewBootMode(document,id,before).input.desktopMousePreset,expected);
  assert.equal(m.unresolvedBootModeModules(document,id,before).includes('input'),kind==='inherit');
  const draft=structuredClone(document);
  if(id!=='global'){
   m.setBootModeModuleScope(draft,id,'input',false);
   assert.equal(m.previewBootMode(draft,id,before).input.desktopMousePreset,undefined);
   m.setBootModeModuleScope(draft,id,'input',true,before);
   assert.equal(draft.scenes[id].overrides.input.desktopMousePreset,expected);
  }
  m.adoptBootGlobalModule(draft,'input',before.input);
  assert.equal(draft.global.input.desktopMousePreset,undefined);
  assert.equal(before.input.desktopMousePreset,2,'reference was mutated');
  const result=await startMode(id,document),saved=p.settings.extensions.bootModes;
  assert.equal(p.state.mouse.mode,'auto');
  assert.equal(p.state.mouse.desktopMousePreset,expected);
  assert.equal(saved.activeSnapshot.input.desktopMousePreset,expected);
  assert.equal(saved.global.input.desktopMousePreset,undefined);
  assert.deepEqual(saved.scenes,document.scenes);
  assert.equal(result.receipt.pending.some(s=>s.includes('模拟鼠标：旧配置')),kind==='inherit');
  rows.push({id,kind,preset:expected??null});
 }
 return rows;
});
await test('damaged saved mouse backend repairs once without rewriting scene overrides',async()=>{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const compiled=await compileSettingsConsumer(process.cwd());
 const baseline=await b.captureBootModeSnapshot();
 const seed=await createSettingsFixture(compiled,null).repo.loadSettings();
 const document=b.readStoredBootMode(seed,baseline);
 document.boot='xbox-steam';
 document.bootEnabled=false;
 document.scenes.xbox.overrides.input={mouse:'ymcc'};
 document.scenes.steam.overrides.input={mouse:'off'};
 document.scenes['xbox-steam'].rememberedOverrides={input:{mouse:'joyxoff'}};
 const expected=JSON.parse(JSON.stringify(document)),rows=[];
 for(const damaged of [null,'','unknown-provider']){
  const storedSettings=JSON.parse(fs.readFileSync('PowerControl/settings-defaults-v1.json','utf8'));
  storedSettings.gamepad.mouseBackend=damaged;
  storedSettings.extensions.bootModes=structuredClone(document);
  const fixture=createSettingsFixture(compiled,storedSettings);
  const loaded=await fixture.repo.loadSettings();
  const resolved=b.readStoredBootMode(loaded,baseline);
  assert.deepEqual([resolved.global.input.mouse,resolved.global.input.mousePolicy,resolved.global.input.mouseBackend],['auto','auto','joyxoff']);
  const normalizedScenes=structuredClone(document.scenes);
  Object.assign(normalizedScenes.xbox.overrides.input,{mouseBackend:'ymcc',mousePolicy:'on'});
  normalizedScenes.steam.overrides.input.mousePolicy='off';
  Object.assign(normalizedScenes['xbox-steam'].rememberedOverrides.input,{mouseBackend:'joyxoff',mousePolicy:'on'});
  assert.deepEqual(resolved.scenes,normalizedScenes);
  assert.equal(m.startupBootMode(resolved),'global');
  assert.equal(fixture.state.writes.length,1);
  assert.equal(fixture.document().gamepad.mouseBackend,'joyxoff');
  assert.deepEqual(fixture.document().extensions.bootModes,expected);
  const reopened=createSettingsFixture(compiled,fixture.text());
  const afterReopen=b.readStoredBootMode(await reopened.repo.loadSettings(),baseline);
  assert.equal(afterReopen.global.input.mouseBackend,'joyxoff');
  assert.deepEqual(afterReopen.scenes,resolved.scenes);
  assert.equal(afterReopen.boot,'xbox-steam');
  assert.equal(afterReopen.bootEnabled,false);
  assert.equal(reopened.state.calls.filter(call=>call.cmd==='settings.write').length,0);
  rows.push({damaged,repairWrites:1,reopenWrites:0,sceneBankUnchanged:true,disabledSelectionPreserved:true});
 }
 return rows;
});
const {runPreparationCases}=await import('./boot_modes_fixture/preparation.mjs');
await runPreparationCases({test,out,runtimeBundle});
await test('platform preparation stops obsolete steps and completion after another writer changes next boot',async(ready)=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());a.ports.settings.extensions.bootModes=structuredClone(doc);
 await ready(a);
 let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),hold=new Promise(resolve=>{release=resolve;});
 a.ports.hooks.steamStartupWrite=async()=>{enter();await hold;};
 const pending=a.boot.chooseBootMode('steam',doc,true),settled=pending.then(value=>({value}),error=>({error:String(error)}));
 await waitSignal(entered,'platform preparation dispatch');
 const newer=structuredClone(a.ports.settings.extensions.bootModes);newer.revision++;newer.boot='xbox';newer.bootEnabled=true;delete newer.preparation;
 a.ports.settings.extensions.bootModes=newer;
 const count=a.ports.calls.length;release();const result=await settled;
 assert(result.error,'obsolete preparation returned successful completion');
 assert.match(result.error,/变化|过期|失效/);assert.equal(a.ports.settings.extensions.bootModes.revision,newer.revision);
 assert.equal(a.ports.settings.extensions.bootModes.boot,'xbox');
 assert(!a.ports.calls.slice(count).some(row=>row.op==='fx.set'||row.op==='addon.set'),'obsolete preparation dispatched later startup owners');
 const windows=[];
  for(const id of ['xbox','steam','xbox-steam'])for(const replacement of ['mode','same-revision']) {
  const x=await runtimeBundle(out);await ready(x);
  const q=x.ports,original=x.model.createBootModeDocument(await x.boot.captureBootModeSnapshot());
  q.settings.extensions.bootModes=structuredClone(original);
  q.state.deviceForm=3;q.state.xbox=id==='steam';q.state.homeApp='Previous.Home!App';
  const before={deviceForm:q.state.deviceForm,xbox:q.state.xbox,homeApp:q.state.homeApp};
  let enter,release;const reached=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  q.hooks.gamingHomeBackup=()=>{enter();return held;};
  const saving=x.boot.chooseBootMode(id,original,true).then(value=>({value}),error=>({error}));
  const label = `Windows startup registry backup (${id}/${replacement})`;
  try {
   await waitSignal(Promise.race([
    reached,
    saving.then(result => { throw Error(`${label} was not reached: ${result.error ?? JSON.stringify(result.value?.preparation)}`); }),
   ]), label);
  } catch (error) {
   release();
   throw error;
  }
   const newer=structuredClone(q.settings.extensions.bootModes);
   if(replacement==='mode'){newer.revision++;newer.boot='global';delete newer.preparation;}
   else newer.preparation.observedBoot='replacement-boot';
  q.settings.extensions.bootModes=newer;
  release();const result=await saving;
   assert.deepEqual({deviceForm:q.state.deviceForm,xbox:q.state.xbox,homeApp:q.state.homeApp},before,`${id}/${replacement}: stale Windows startup request changed registry values after the backup wait`);
  assert.match(String(result.error),/变化|过期|失效/);
  assert.deepEqual(q.settings.extensions.bootModes,newer);
   windows.push({id,replacement});
 }
 const legacy=[];
 for(const [step,key,initial] of [['legacyMouse','joyStartup','C:/SOFT/Joyxoff/Joyxoff.exe'],['audioStartup','fx',true],['frameStartup','addon',true]]){
  const x=await runtimeBundle(out);await ready(x);
  const q=x.ports,original=x.model.createBootModeDocument(await x.boot.captureBootModeSnapshot());
  q.settings.extensions.bootModes=structuredClone(original);q.state[key]=initial;
  let enter,release;const reached=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  if(step==='frameStartup')q.hooks.frameStartupRead=()=>{enter();return held;};
  else q.hooks.legacyStartupMutation=current=>{if(current===step){enter();return held;}};
  const saving=x.boot.chooseBootMode('steam',original,true).then(value=>({value}),error=>({error}));
  await waitSignal(reached,step+' terminal');
  const newer=structuredClone(q.settings.extensions.bootModes);newer.revision++;newer.boot='global';delete newer.preparation;
  q.settings.extensions.bootModes=newer;
  release();assert.match(String((await saving).error),/变化|过期|失效/);
  legacy.push({step,preserved:q.state[key]===initial,newerPreserved:JSON.stringify(q.settings.extensions.bootModes)===JSON.stringify(newer)});
 }
 assert.deepEqual(legacy.map(row=>[row.step,row.preserved,row.newerPreserved]),[['legacyMouse',true,true],['audioStartup',true,true],['frameStartup',true,true]],'Stale preparation must not retire any startup entry');
 return {newerSelectionPreserved:true,noLaterBusinessWrites:true,oldCompletionRejected:true,inFlightDispatchIsNotCancellationProof:true,windowsBackupOwnership:windows,legacyStartupOwnership:legacy};
});
await test('Steam startup ownership preparation keeps ordinary edits but rejects replaced request and input owners',async(ready)=>{
 const rows=[];
 for(const mode of ['global','xbox','steam','xbox-steam'])for(const change of ['ordinary','selection','new-request','disabled','input','observed','result','bootModesDeferredBoot','bootModesGlobalClaimBoot','bootModesIdentityMigration']){
  const a=await runtimeBundle(out),q=a.ports;q.reset();const document=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());q.settings.extensions.bootModes=structuredClone(document);
  await ready({ports:q,boot:a.boot}); const enabled=['steam','xbox-steam'].includes(mode);q.state.steam=!enabled;
  q.hooks.steamStartupWrite=async()=>{const newer=structuredClone(q.settings.extensions.bootModes);newer.revision++;
   if(change==='ordinary')newer.global.background={ui:{theme:'red-black'}};
   if(change==='selection')newer.boot=mode==='global'?'xbox':'global';
   if(change==='new-request')newer.preparation.revision=newer.revision;
   if(change==='disabled')newer.bootEnabled=false;
   q.settings.extensions.bootModes=newer;
   if(change==='input')q.settings.input.revision++;
   if(change==='observed')q.settings.input.startupObservedBoot='new-boot';
   if(change==='result')q.settings.extensions.bootModesStartupResult={schema:1,revision:99};
   if(change.startsWith('bootModes'))q.settings.extensions[change]=change.endsWith('Migration')?{from:'old',to:'new'}:'peer-boot';
  };
  const settled=await a.boot.chooseBootMode(mode,document).then(value=>({value}),error=>({error:String(error)}));
  if(change==='ordinary'){assert.equal(settled.value?.preparation.status,'prepared');assert.equal(q.state.steam,enabled);assert.equal(settled.value.global.background.ui.theme,'red-black');
   assert.equal(q.state.steamStartupOptions.bootContext.extensions.bootModesDeferredBoot,'fixture-windows-boot-1');}
  else {assert.equal(q.state.steam,!enabled,'expired preparation mutated Steam startup');assert(settled.error||settled.value?.preparation.status==='partial');}
  rows.push({mode,change,accepted:change==='ordinary',ordinaryEditRetained:true,staleRequestNeverMutates:change!=='ordinary'});
 }return rows;
});
await test('Steam startup ownership rejects late advanced writes after another renderer changes any of the four modes',async ready=>{
 const rows=[];
 for(const id of ['global','xbox','steam','xbox-steam']){
  const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());a.ports.settings.extensions.bootModes=structuredClone(doc);
  await ready(a);
  const next=id==='steam'||id==='xbox-steam'?'global':'steam',expected=next==='steam';let submitted,afterHook=0;
  a.ports.hooks.steamStartupWrite=async options=>{
   submitted=options;const newer=structuredClone(a.ports.settings.extensions.bootModes);newer.revision++;newer.boot=next;newer.bootEnabled=true;delete newer.preparation;
   a.ports.settings.extensions.bootModes=newer;a.ports.state.steam=expected;
   a.ports.state.earlyCommand=expected?'"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"':'';afterHook=a.ports.calls.length;
  };
  await assert.rejects(a.boot.chooseBootMode(id,doc,true),/变化|过期|失效/);
  assert.equal(a.ports.state.steam,expected,'late old request changed the newer advanced setting');
  assert.equal(!!a.ports.state.earlyCommand,expected,'late old request recreated or deleted the newer file');
  assert.equal(a.ports.settings.extensions.bootModes.boot,next);
  assert.equal(submitted.origin,'boot-mode');assert.equal(submitted.bootContext.extensions.bootModes.boot,id);
  assert(!a.ports.calls.slice(afterHook).some(row=>row.op==='fx.set'||row.op==='addon.set'));
  rows.push({id,newer:next,newerAdvancedPreserved:expected,oldWriteRejected:true});
 }
 return rows;
});
await test('Steam startup ownership carries the committed global boot into automatic legacy cleanup',async()=>{
 const a=await runtimeBundle(out);a.ports.reset();a.ports.settings.extensions={};a.ports.state.steam=true;a.ports.state.earlyCommand='"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';
 a.ports.hooks.steamStartupWrite=async()=>{
  const next=structuredClone(a.ports.settings.extensions.bootModes);next.boot='steam';next.bootEnabled=true;next.revision++;delete next.preparation;
  a.ports.settings.extensions.bootModes=next;a.ports.state.steam=true;a.ports.state.earlyCommand='"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';
 };
 await assert.rejects(a.boot.restoreSelectedBootMode(),/变化|过期|失效/);
 assert.equal(a.ports.state.steam,true);assert(a.ports.state.earlyCommand);
 assert.equal(a.ports.settings.extensions.bootModes.boot,'steam');
});
await test('Steam startup ownership keeps an ordinary setting unscoped and unchanged',async()=>{
 const a=await runtimeBundle(out);a.ports.reset();const settings=structuredClone(a.ports.settings);
 await a.ports.steamMasterSet(true,true);assert.equal(a.ports.state.steam,true);
 assert.equal(a.ports.state.steamStartupOptions.bootContext,undefined);assert.equal(a.ports.state.steamStartupOptions.origin,undefined);
 assert.deepEqual(a.ports.settings,settings);assert(!a.ports.calls.some(row=>row.op==='settings.update'));
});
await test('Steam startup ownership rejects a boot-mode write without its context before any change',async()=>{
 const a=await runtimeBundle(out);a.ports.reset();const settings=structuredClone(a.ports.settings),state=structuredClone(a.ports.state);
 await assert.rejects(a.ports.steamMasterSet(true,true,{origin:'boot-mode'}),/BOOT_STEAM_STARTUP_CONTEXT_REQUIRED/);
 assert.deepEqual(a.ports.settings,settings);assert.deepEqual(a.ports.state,state);assert.equal(a.ports.calls.length,0);
});
await test('Steam startup ownership actual bridge captures each request and preserves ordinary payload and service checks',async()=>{
 const require=createRequire(import.meta.url),ts=require('typescript'),esbuild=require('esbuild');
 const source=fs.readFileSync(startupBridgeSource,'utf8'),ast=ts.createSourceFile('actual-yeman.ts',source,ts.ScriptTarget.Latest,true);
 const functions=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='steamMasterSet');
 assert.equal(functions.length,1,'Exactly one production Steam startup bridge');
 const helpers={exports:{}};
 vm.runInNewContext(esbuild.buildSync({entryPoints:['src/bridge/bootModeGlobalPreferences.ts'],absWorkingDir:process.cwd(),bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,
  {module:helpers,exports:helpers.exports,structuredClone,TextEncoder});
 const calls=[],context={captureBootPreferenceWrite:helpers.exports.captureBootPreferenceWrite,reply:{ok:true,enabled:true,service:{ok:true}},
  nativeReady:true,confirmSharedPowerPublication:async permit=>permit.current()&&context.nativeReady,
  invoke:async(op,args,options)=>{calls.push({op,args,options});return context.reply;}};
 const code=functions[0].getText(ast).replace(/^export\s+/,'')+'\nglobalThis.actualSteamMasterSet=steamMasterSet;';
 vm.runInNewContext(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 const powerWire={powerScope:[2,0,0],powerPublicationRevision:1};
 const permit={current:()=>true,wire:powerWire};
 const rows=[];
 for(const enabled of [false,true])for(const repair of [false,true]){
  context.reply={ok:true,enabled,service:{ok:true}};await context.actualSteamMasterSet(enabled,repair,{},permit);
  const call=calls.at(-1);assert.equal(call.op,'steam.startup.set');
  assert.equal(JSON.stringify(call.args),JSON.stringify({enabled,...(repair?{repairCommand:true}:{}),...powerWire}));
  assert.equal(call.options.timeoutMs,6000);rows.push({ordinary:true,enabled,repair});
 }
 for(const mode of ['global','xbox','steam','xbox-steam']){
  const bootContext={input:{revision:7},extensions:{bootModes:{schema:1,revision:3,boot:mode}}};
  const options={origin:'boot-mode',bootContext},expected=structuredClone(bootContext);
  context.reply={ok:true,enabled:true,service:{ok:true}};
  const pending=context.actualSteamMasterSet(true,true,options,permit);
  bootContext.input.revision=99;bootContext.extensions.bootModes.boot='changed-after-submission';options.origin='ordinary';
  await pending;const call=calls.at(-1);assert.equal(call.args.origin,'boot-mode');
  assert.equal(JSON.stringify(call.args.bootContext),JSON.stringify(expected));
  rows.push({mode,submittedSnapshotPreserved:true});
 }
 const before=calls.length;
 for(const options of [
  {origin:'ordinary',bootContext:{input:{revision:1},extensions:{bootModes:{schema:1}}}},
  {origin:'boot-mode',bootContext:{input:{revision:-1},extensions:{bootModes:{schema:1}}}},
  {origin:'boot-mode',bootContext:{input:{revision:1},extensions:{bootModes:{schema:1},unknown:true}}}
 ])await assert.rejects(context.actualSteamMasterSet(true,true,options,permit),/INVALID_BOOT_PREFERENCE_CONTEXT/);
 assert.equal(calls.length,before,'Invalid context reached IPC');
 for(const enabled of [false,true]){
  await assert.rejects(context.actualSteamMasterSet(enabled),/未发送 Steam 开机配置/);
  await assert.rejects(context.actualSteamMasterSet(enabled,false,{}, {current:()=>false,wire:powerWire}),/未发送 Steam 开机配置/);
 }
 assert.equal(calls.length,before,'Missing or revoked permits reached IPC');
 for(const reply of [{ok:false,enabled:true},{ok:true,enabled:false}]){
  context.reply=reply;await assert.rejects(context.actualSteamMasterSet(true,false,{},permit),/设置未确认/);
 }
 for(const service of [undefined,{ok:false,reason:'service-missing'},{ok:false,win32Error:5}]){
  context.reply={ok:true,enabled:true,...(service?{service}:{})};
  await assert.rejects(context.actualSteamMasterSet(true,false,{},permit),/EarlyStart Service/);
 }
 context.reply={ok:true,enabled:false};await context.actualSteamMasterSet(false,false,{},permit);
 context.nativeReady=false;
 for(const enabled of [false,true]){
  context.reply={ok:true,enabled,service:{ok:true}};
  await assert.rejects(context.actualSteamMasterSet(enabled,false,{},permit),/命令已保存.*电源/);
 }
 context.nativeReady=true;
 return {rows,invalidContextsRejectedBeforeIpc:3,failedReceiptsRejected:5,offNeedsNoSharedServiceStart:true,
  sourceFunction:'Actual yeman.ts steamMasterSet, actual captureBootPreferenceWrite; only IPC reply is controlled'};
});
await test('Game Bar controller repairs Xbox-only drift and restores both routes on explicit ON',async()=>{
 p.state.gameBarControllerWindows=0;p.state.gameBarLegacyGuide=null;
 assert.equal(await gameBar.readGameBarControllerEnabled(),true);
 await gameBar.ensureGameBarControllerStartup();
 assert.equal(await gameBar.readGameBarControllerEnabled(),false);
 await gameBar.setGameBarControllerEnabled(false);
 await gameBar.setGameBarControllerEnabled(true);
 assert.deepEqual(p.calls.filter(c=>c.op==='registry.write').map(c=>[c.value.name,c.value.value]),[
  ['LegacyGamepadXboxGuideButtonEnabled',1],['UseNexusForGameBarEnabled',1],['LegacyGamepadXboxGuideButtonEnabled',0]]);
});
await test('Game Bar controller Xbox readback failure or malformed data cannot sign success',async()=>{
 p.state.gameBarControllerWindows=0;p.state.gameBarLegacyGuide=0;p.state.gameBarNoReadback=true;
 await assert.rejects(gameBar.ensureGameBarControllerStartup(),/回读不一致/);
 p.reset();p.state.gameBarControllerWindows=0;p.state.gameBarLegacyGuide=2;
 await assert.rejects(gameBar.ensureGameBarControllerStartup(),/Windows 设置无效/);
 assert(!p.calls.some(c=>c.op==='registry.write'));
});
await test('Game Bar controller missing preference actively disables the Windows shortcut once',async()=>{
 const before=structuredClone(p.settings);p.state.gameBarControllerWindows=1;
 await Promise.all(Array.from({length:4},()=>gameBar.ensureGameBarControllerStartup()));
 assert.equal(p.state.gameBarControllerWindows,0);assert.equal(p.calls.filter(c=>c.op==='registry.write').length,1);
 assert.deepEqual(p.settings,before);const count=p.calls.length;await gameBar.ensureGameBarControllerStartup();assert.equal(p.calls.length,count);
});
await test('Game Bar controller absent Windows value is explicitly written OFF',async()=>{
 await gameBar.ensureGameBarControllerStartup();assert.equal(p.state.gameBarControllerWindows,0);
 assert.deepEqual(p.calls.filter(c=>c.op==='registry.write').map(c=>c.value),[{hive:'HKCU',key:'Software\\Microsoft\\GameBar',name:'UseNexusForGameBarEnabled',value:0}]);
});
await test('Game Bar controller explicit startup ON and OFF are both applied',async()=>{
 for(const enabled of [true,false]){p.reset();p.settings.startupDesired.gameBarControllerOnBoot=enabled;p.state.gameBarControllerWindows=enabled?0:1;await gameBar.ensureGameBarControllerStartup();assert.equal(p.state.gameBarControllerWindows,enabled?1:0);assert.equal(p.settings.startupDesired.gameBarControllerOnBoot,enabled);}
});
await test('Game Bar controller matching Windows state stays static without registry or configuration writes',async()=>{
 p.state.gameBarControllerWindows=0;await gameBar.ensureGameBarControllerStartup();assert.deepEqual(p.calls.map(c=>c.op),['registry.read']);
});
await test('Game Bar controller ordinary read only reports actual Windows value',async()=>{
 for(const [value,enabled]of [[0,false],[1,true],[null,true]]){p.state.gameBarControllerWindows=value;assert.equal(await gameBar.readGameBarControllerEnabled(),enabled);}assert(!p.calls.some(c=>c.op==='registry.write'||c.op==='settings.update'));
});
await test('Game Bar controller manual choices persist globally and apply 1 then 0',async()=>{
 p.state.gameBarControllerWindows=0;const unrelated=structuredClone(p.settings.input);await gameBar.setGameBarControllerEnabled(true);assert.equal(p.settings.startupDesired.gameBarControllerOnBoot,true);assert.equal(p.state.gameBarControllerWindows,1);
 await gameBar.setGameBarControllerEnabled(false);assert.equal(p.settings.startupDesired.gameBarControllerOnBoot,false);assert.equal(p.state.gameBarControllerWindows,0);assert.deepEqual(p.settings.input,unrelated);assert.deepEqual(p.calls.filter(c=>c.op==='registry.write').map(c=>c.value.value),[1,0]);
});
await test('Game Bar controller saved ON survives a later settings generation without default OFF overriding it',async()=>{
 await gameBar.setGameBarControllerEnabled(true);p.invalidate();p.state.gameBarControllerWindows=0;await gameBar.ensureGameBarControllerStartup();assert.equal(p.state.gameBarControllerWindows,1);assert.equal(p.settings.startupDesired.gameBarControllerOnBoot,true);
});
await test('Game Bar controller bad startup preferences never authorize registry writes',async()=>{
 for(const bad of ['false',0,null,{},[]]){p.reset();p.settings.startupDesired.gameBarControllerOnBoot=bad;await assert.rejects(gameBar.ensureGameBarControllerStartup(),/偏好无效/);assert(!p.calls.some(c=>c.op==='registry.write'));}
});
await test('Game Bar controller unpersisted fallback configuration never changes Windows',async()=>{
 p.hooks.recoveryState={persisted:false};await assert.rejects(gameBar.ensureGameBarControllerStartup(),/配置尚未确认/);await assert.rejects(gameBar.setGameBarControllerEnabled(false),/配置尚未确认/);assert.equal(p.calls.length,0);
});
await test('Game Bar controller denied Windows write is reported once without background retry',async()=>{
 p.state.gameBarControllerWindows=1;p.state.gameBarWriteRejected=true;await assert.rejects(gameBar.ensureGameBarControllerStartup(),/未确认/);await assert.rejects(gameBar.ensureGameBarControllerStartup(),/未确认/);assert.equal(p.calls.filter(c=>c.op==='registry.write').length,1);assert.equal(p.state.gameBarControllerWindows,1);
});
await test('Game Bar controller divergent Windows readback cannot sign success',async()=>{
 p.state.gameBarControllerWindows=1;p.state.gameBarNoReadback=true;await assert.rejects(gameBar.ensureGameBarControllerStartup(),/回读不一致/);assert.equal(p.state.gameBarControllerWindows,1);
});
await test('Game Bar controller failed preference save prevents the explicit Windows write',async()=>{
 p.state.gameBarControllerWindows=0;p.faults['settings.update']=1;await assert.rejects(gameBar.setGameBarControllerEnabled(true),/injected:settings.update/);assert(!p.calls.some(c=>c.op==='registry.write'));assert.equal(p.state.gameBarControllerWindows,0);
});
await test('Game Bar controller malformed Windows values are rejected without writing',async()=>{
 for(const bad of ['0',2,{},undefined]){p.reset();p.state.gameBarControllerWindows=bad;await assert.rejects(gameBar.ensureGameBarControllerStartup(),/Windows 设置无效/);assert(!p.calls.some(c=>c.op==='registry.write'));}
});
await test('Game Bar controller stale configuration generation stops startup before Windows dispatch',async()=>{
 p.hooks.settingsRead=()=>{p.invalidate();};await assert.rejects(gameBar.ensureGameBarControllerStartup(),/stale generation/);assert.equal(p.calls.length,0);
});
await test('Game Bar controller explicit action revokes a delayed default startup read',async()=>{
 let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),hold=new Promise(resolve=>{release=resolve;});p.state.gameBarControllerWindows=0;
 p.hooks.settingsRead=async()=>{p.hooks.settingsRead=undefined;enter();await hold;};const startup=gameBar.ensureGameBarControllerStartup();const rejected=assert.rejects(startup,/用户操作接管/);await waitSignal(entered,'Game Bar startup read');const explicit=gameBar.setGameBarControllerEnabled(true);release();await rejected;await explicit;assert.equal(p.state.gameBarControllerWindows,1);assert.deepEqual(p.calls.filter(c=>c.op==='registry.write').map(c=>c.value.value),[1]);
});
await test('Game Bar startup rejoins a newer Ready before writing',async()=>{
 let publication=18, reads=0;
 p.hooks.taskPublicationRevision=()=>publication;
 p.hooks.settingsRead=()=>{if(++reads===1)++publication;};
 p.state.gameBarControllerWindows=1;
 const wire=[];p.hooks.gameBarWire=(_scope,revision)=>wire.push(revision);
 await gameBar.ensureGameBarControllerStartup();
 assert.equal(reads,2);assert.deepEqual(wire,[19]);assert.equal(p.state.gameBarControllerWindows,0);
});
await test('Game Bar startup settles a submitted write after Ready changes',async()=>{
 let publication=18;
 p.hooks.taskPublicationRevision=()=>publication;
 p.state.gameBarControllerWindows=1;
 p.hooks.gameBarWire=()=>{++publication;};
 await assert.rejects(gameBar.ensureGameBarControllerStartup(),/task power retired/);
 assert.equal(p.calls.filter(c=>c.op==='registry.write').length,1);
});
await test('Game Bar controller generation change during registry read stops the old write',async()=>{
 p.state.gameBarControllerWindows=1;p.hooks.gameBarRead=()=>{p.invalidate();};await assert.rejects(gameBar.ensureGameBarControllerStartup(),/stale generation/);assert(!p.calls.some(c=>c.op==='registry.write'));
});
await test('Game Bar controller waits for initial power without writing before Ready',async()=>{
 let release;const hold=new Promise(resolve=>{release=resolve;});p.hooks.waitFirstTaskPower=()=>hold;
 p.state.gameBarControllerWindows=1;const startup=gameBar.ensureGameBarControllerStartup();assert.deepEqual(p.calls,[]);
 release();await startup;assert.equal(p.state.gameBarControllerWindows,0);
});
await test('Game Bar controller manual action cancels a waiting startup without blocking the queue',async()=>{
 p.hooks.waitFirstTaskPower=signal=>new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
 p.state.gameBarControllerWindows=0;const startup=gameBar.ensureGameBarControllerStartup();
 await gameBar.setGameBarControllerEnabled(true);await startup;
 assert.deepEqual(p.calls.filter(c=>c.op==='registry.write').map(c=>c.value.value),[1]);
});
await test('Game Bar controller retirement after preference commit does not write Windows or retry',async()=>{
 let revision=7;p.hooks.taskAdmissionRevision=()=>revision;
 p.hooks.settingsAfterCommit=()=>{++revision;};p.state.gameBarControllerWindows=0;
 await assert.rejects(gameBar.setGameBarControllerEnabled(true),/开机偏好已保存.*Windows 当前状态未确认.*task power retired/);
 assert.equal(p.settings.startupDesired.gameBarControllerOnBoot,true);
 assert.equal(p.state.gameBarControllerWindows,0);assert(!p.calls.some(c=>c.op==='registry.write'));
});
await test('Game Bar controller Windows failure retains explicit intent for a later startup and leaves Steam untouched',async()=>{
 p.state.gameBarControllerWindows=1;p.state.gameBarWriteRejected=true;await assert.rejects(gameBar.setGameBarControllerEnabled(false),/未确认/);assert.equal(p.settings.startupDesired.gameBarControllerOnBoot,false);assert.equal(p.state.gameBarControllerWindows,1);p.invalidate();p.state.gameBarWriteRejected=false;await gameBar.ensureGameBarControllerStartup();assert.equal(p.state.gameBarControllerWindows,0);assert(p.calls.every(c=>['settings.update','registry.read','registry.write'].includes(c.op)));
});
await test('Game Bar controller confirmed startup broadcasts once without a registry polling subscriber',async()=>{
 const notices=[];const listener=event=>notices.push(event.detail);window.addEventListener(gameBar.GAME_BAR_CONTROLLER_CHANGED_EVENT,listener);
 try{p.state.gameBarControllerWindows=1;await gameBar.ensureGameBarControllerStartup();await gameBar.ensureGameBarControllerStartup();assert.deepEqual(notices,[{enabled:false}]);assert.equal(p.calls.filter(c=>c.op==='registry.write').length,1);}finally{window.removeEventListener(gameBar.GAME_BAR_CONTROLLER_CHANGED_EVENT,listener);}
});
await test('Game Bar controller before and after reads share the exact write publication',async()=>{
 const wire=[];p.hooks.taskPublicationRevision=()=>18;p.state.gameBarControllerWindows=0;
 p.hooks.gameBarReadWire=(scope,revision)=>wire.push(['read',[...scope],revision]);
 p.hooks.gameBarWire=(scope,revision)=>wire.push(['write',[...scope],revision]);
 await gameBar.setGameBarControllerEnabled(true);
 assert.deepEqual(wire,[['read',[1,0,0],18],['write',[1,0,0],18],['read',[1,0,0],18]]);
});
await test('Game Bar controller same-scope publication change during read rejects value without mutation',async()=>{
 let publication=18;p.hooks.taskPublicationRevision=()=>publication;p.state.gameBarControllerWindows=1;
 p.hooks.gameBarRead=()=>{++publication;};
 await assert.rejects(gameBar.readGameBarControllerEnabled(),/task power retired/);
 assert.equal(p.calls.filter(c=>c.op==='registry.read').length,1);assert(!p.calls.some(c=>c.op==='registry.write'));
});
await test('Game Bar controller same-scope publication change during final read never broadcasts',async()=>{
 let publication=18,reads=0;p.hooks.taskPublicationRevision=()=>publication;p.state.gameBarControllerWindows=0;
 p.hooks.gameBarRead=()=>{if(++reads===2)++publication;};
 const notices=[];const listener=event=>notices.push(event.detail);window.addEventListener(gameBar.GAME_BAR_CONTROLLER_CHANGED_EVENT,listener);
 try{await assert.rejects(gameBar.setGameBarControllerEnabled(true),/开机偏好已保存.*Windows 当前状态未确认.*task power retired/);
  assert.equal(p.state.gameBarControllerWindows,1);assert.deepEqual(notices,[]);assert.equal(reads,2);
  assert.equal(p.calls.filter(c=>c.op==='registry.write').length,1);
 }finally{window.removeEventListener(gameBar.GAME_BAR_CONTROLLER_CHANGED_EVENT,listener);}
});
await test('Game Bar controller rejected readback never broadcasts a successful change',async()=>{
 const notices=[];const listener=event=>notices.push(event.detail);window.addEventListener(gameBar.GAME_BAR_CONTROLLER_CHANGED_EVENT,listener);
 try{p.state.gameBarControllerWindows=1;p.state.gameBarNoReadback=true;await assert.rejects(gameBar.ensureGameBarControllerStartup(),/回读不一致/);assert.deepEqual(notices,[]);}finally{window.removeEventListener(gameBar.GAME_BAR_CONTROLLER_CHANGED_EVENT,listener);}
});
Object.assign(report.sourceHashes,fingerprints(['tools/boot_modes_fixture/preparation.mjs']));
const {runInputReceiptCases,confirmInputReceipt}=await import('./boot_modes_fixture/inputReceipts.mjs');
await runInputReceiptCases({test,out,runtimeBundle});
const {runLegacyOriginCases}=await import('./boot_modes_fixture/legacyOrigin.mjs');
await runLegacyOriginCases({test,out,runtimeBundle});
await test('ordinary performance and independent frame owners project exact global leaves through actual repository in four modes',async()=>{
 const directory=path.join(out,'performance-preferences-owner');fs.mkdirSync(directory);
  const started=performance.now(),execution=spawnSync(process.execPath,['tools/continuous_performance_selftest.mjs',directory,'--boot-preferences-only','--gzip-observations'],{cwd:process.cwd(),env:bootFixtureChildEnvironment(directory),stdio:[writer??'ignore','pipe','pipe'],windowsHide:true,encoding:'utf8',timeout:30000});
 fs.writeFileSync(path.join(directory,'owner.stdout.log'),execution.stdout??'',{flag:'wx'});fs.writeFileSync(path.join(directory,'owner.stderr.log'),execution.stderr??'',{flag:'wx'});
 fs.writeFileSync(path.join(directory,'PROCESS.json'),JSON.stringify({status:execution.status,signal:execution.signal,error:execution.error?.message,elapsedMs:performance.now()-started},null,2),{flag:'wx'});
 assert.equal(execution.status,0,execution.stdout+execution.stderr);
 const report=JSON.parse(fs.readFileSync(path.join(directory,'performance-preferences.json'),'utf8'));
 assert.equal(report.pass,true);assert.equal(report.rows.length,189);return {actualOwnerCases:report.rows.length,completePerformanceModule:true,actualRepository:true,nativeAndHardwareOwners:'memory only'};
});

const baseline=()=>b.captureBootModeSnapshot();
const fresh=async()=>m.createBootModeDocument(await baseline());
await test('boot preferences survive scope changes and JSON reloads across all scenes',async()=>{
 const {checkPreferenceRoundTrips}=await import('./boot_modes_fixture/preferenceRoundTrips.mjs');
 return checkPreferenceRoundTrips(m);
});
const stored=doc=>{p.settings.extensions.bootModes=structuredClone(doc);};
await test('batched HUD timing and template changes survive reboot in all four modes',async ready=>{
 const {checkHudTimingBatch}=await import('./boot_modes_fixture/preferenceRoundTrips.mjs');
 await ready();
 return checkHudTimingBatch(m,b,p);
});
await test('startup commands respect saved mouse backend, global HUD timing and FxSound',async ready=>{
 const {checkStartupPreferenceCommands}=await import('./boot_modes_fixture/preferenceRoundTrips.mjs');
 await ready();
 return checkStartupPreferenceCommands(m,b,p);
});
await test('boot automatic mouse requires its final backend acknowledgement',async()=>{
 const doc=await fresh();
 doc.scenes.steam.overrides.input={persona:'dualsense-edge',mouse:'auto',mouseBackend:'ymcc'};
 stored(doc);
 let mismatches=0;
 p.hooks.mouseWrite=(_context,value)=>{
  if(value==='auto'&&!mismatches){mismatches++;p.state.mouse.backend='joyxoff';}
 };
 try{
  await assert.rejects(startMode('steam',doc),error=>error.failedStep==='mouse-start');
  assert.equal(mismatches,1);
  assert.equal(p.settings.extensions.bootModes.current,'global');
  assert.equal(p.settings.extensions.bootModes.scenes.steam.overrides.input.mouseBackend,'ymcc');
 }finally{delete p.hooks.mouseWrite;}
});
await test('Decky first mode separates automatic safety shutdown from an explicit user preference',async()=>{
 for(const reason of ['decky-frontend-incompatible','decky-render-failed','loader-crash-loop']){
  p.reset();
  p.settings.extensions.deckySidebar={enabled:false,disabledReason:reason};
  p.hooks.deckyGet=()=>({enabled:false,phase:'disabled',reason});
  for(const options of [{overviewOnly:true},{editorOnly:true},{}]){
   const opened=await b.loadBootModes(options);
   assert.equal(opened.document.global.steamDecky.enabled,null);
  }
  const initial=await b.loadBootModes();
  delete p.settings.extensions.deckySidebar.disabledReason;
  await assert.rejects(b.saveBootModes(initial.document,0,initial.initialSource,initial.document),/草稿来源已变化/);
  const manual=await b.loadBootModes();
  assert.equal(manual.document.global.steamDecky.enabled,false);
  p.settings.extensions.deckySidebar={enabled:true};
  const enabled=await b.loadBootModes();
  assert.equal(enabled.document.global.steamDecky.enabled,true);
  stored(enabled.document);
  p.settings.extensions.deckySidebar={enabled:false,disabledReason:reason};
  assert.equal((await b.loadBootModes()).document.global.steamDecky.enabled,true);
  assert(!p.calls.some(call=>call.op==='decky.set'));
 }
});
await test('first captured preset saves once and still rejects changed durable settings or a peer document',async()=>{
 const initial=await b.loadBootModes();
 const draft=structuredClone(initial.document);draft.scenes.xbox.name='First saved scene';
 const saved=await b.saveBootModes(draft,0,initial.initialSource,initial.document);
 assert.equal(saved.revision,1);assert.equal(saved.scenes.xbox.name,'First saved scene');
 p.reset();
 const stale=await b.loadBootModes();
 await p.setMouseModePolicy('auto');
 const changed=structuredClone(p.settings);
 await assert.rejects(b.saveBootModes(stale.document,0,stale.initialSource,stale.document),/草稿来源已变化/);
 assert.deepEqual(p.settings,changed);
 const beforePeer=await b.loadBootModes();
 const peer=structuredClone(beforePeer.document);peer.scenes.steam.name='Peer revision zero';stored(peer);
 await assert.rejects(b.saveBootModes(beforePeer.document,0,beforePeer.initialSource,beforePeer.document),/草稿来源已变化/);
 const existing=await b.loadBootModes({editorOnly:true});
 peer.scenes.steam.name='Replacement at the same revision';stored(peer);
 await assert.rejects(b.saveBootModes(existing.document,0,undefined,existing.document),/已被其他窗口修改/);
 assert.deepEqual(p.settings.extensions.bootModes,peer);
 const future={schema:99,unknown:{keep:true}};
 stored(future);
 const protectedSettings=structuredClone(p.settings);
 for(const ctx of [beforePeer,existing]){
  await assert.rejects(b.saveBootModes(ctx.document,0,ctx.initialSource,ctx.document),m.BootSettingsVersionError);
  await assert.rejects(b.chooseBootMode('steam',ctx.document,true,ctx.initialSource),m.BootSettingsVersionError);
  assert.deepEqual(p.settings,protectedSettings);
 }
 return {futureSchemaRejected:4,ordinaryConflictsPreserved:true};
});
await test('mouse startup inherits remembered AUTO and keeps explicit scenes out of the global preference',async()=>{
 await p.setMouseBackend('ymcc');await p.setMouseModePolicy('auto');
 const doc=await fresh();doc.global.input.mouse='off';doc.global.input.mousePolicy='off';doc.global.input.mouseBackend='joyxoff';
 doc.scenes.xbox.overrides.input={mouse:'off'};
 doc.scenes.steam.overrides.input={mouse:'joyxoff'};
 stored(doc);
 const overview=await b.loadBootModes({overviewOnly:true});assert.equal(overview.document.global.input.mouse,'auto');
 for(const [id,policy,backend] of [['xbox','off','ymcc'],['steam','on','joyxoff'],['xbox-steam','auto','ymcc'],['global','auto','ymcc']]){
  const {document}=await b.loadBootModes({overviewOnly:true});await startMode(id,document);
  assert.equal(p.state.mouse.mode,policy,id);assert.equal(p.state.mouse.backend,backend,id);
  assert.deepEqual(p.settings.gamepad,{mouseMode:'auto',mouseBackend:'ymcc'});
  assert.equal(p.settings.input.outputTarget.persona,'disabled');
 }
 assert.equal(p.state.mouse.on,false,'AUTO remains selected when the foreground does not request a mouse');
 const globalProfile={version:1,preset:0};
 const customProfiles=[{version:1,preset:2,speed:140},{version:1,preset:3,speed:180}];
 Object.assign(p.settings.gamepad,{desktopMouseProfile:globalProfile,desktopMouseCustomProfiles:customProfiles});
 const sceneDoc=(await b.loadBootModes({overviewOnly:true})).document;
 sceneDoc.scenes.xbox.overrides.input={mouse:'ymcc',desktopMousePreset:2};
 sceneDoc.scenes.steam.overrides.input={mouse:'auto',mouseBackend:'ymcc',desktopMousePreset:3};
 stored(sceneDoc);
 for(const [id,policy,preset] of [['xbox','on',2],['steam','auto',3],['xbox-steam','auto',undefined],['global','auto',undefined]]){
  const {document}=await b.loadBootModes({overviewOnly:true});await startMode(id,document);
  assert.equal(p.state.mouse.mode,policy,id);
  assert.equal(p.state.mouse.backend,'ymcc',id);
  assert.equal(p.state.mouse.desktopMousePreset,preset,id+' leaked or lost the scene template');
  assert.deepEqual(p.settings.gamepad,{mouseMode:'auto',mouseBackend:'ymcc',desktopMouseProfile:globalProfile,desktopMouseCustomProfiles:customProfiles});
 }
});
const opNames=()=>p.calls.map(c=>c.op);
const changes=()=>p.calls.filter(c=>c.op!=='settings.update'&&c.op!=='ipc.bootMode.startup.identity');
await test('legacy sleep is discarded without applying it across all four modes',async()=>{
 if(process.argv.includes('--sleep-static-config')){assert(!process.argv.some(arg=>arg.startsWith('--sleep-guard-owner-')),'Choose static preference or guard owner scope');const {runSleepStaticBootPreferences}=await import('./boot_modes_fixture/sleepTimeouts.mjs');return await runSleepStaticBootPreferences(out,process.argv.slice(2),{native:globalThis.__bootFirstEditorNative});}
 if(process.argv.includes('--sleep-guard-owner-mutex-only')&&!process.argv.includes('--sleep-guard-owner-native'))throw Error('Sleep guard mutex-only requires native scope');
 if(process.argv.includes('--sleep-guard-owner-before')&&!process.argv.includes('--sleep-guard-owner-native'))throw Error('Sleep guard before control requires its native scope');
 if(process.argv.includes('--sleep-guard-owner-native')){const {runSleepGuardOwnerNative}=await import('./boot_modes_fixture/sleepGuardOwner.mjs');return await runSleepGuardOwnerNative(out,process.argv.slice(2));}
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const malformed of [false,true]){
  p.reset();const doc=await fresh();const sleep=structuredClone(p.settings.sleep);
  const old=malformed?{config:[],timeouts:'invalid'}:{config:{pauseGameOnSleep:!sleep.pauseGameOnSleep,sleepPowerPlanOptimizationEnabled:true,staticWakeAutoScanEnabled:true,wakePasswordEnabled:true},timeouts:{acScreen:1},acButton:3,dcButton:3,hibernate:true,hibernateSize:60,steamAutoRecovery:true};
  doc.global.sleep=old;doc.activeSnapshot.sleep=null;doc.unresolvedGlobal=['sleep'];
  for(const scene of Object.values(doc.scenes)){scene.overrides.sleep=old;scene.rememberedOverrides={sleep:old};}
  for(const mode of m.BOOT_MODE_IDS)doc.presets[mode]={Legacy:{name:'Legacy',overrides:{sleep:old},rememberedOverrides:{sleep:old}}};
  const assertRetired=value=>{
   const scenes=[...Object.values(value.scenes),...Object.values(value.presets).flatMap(Object.values)];
   for(const bank of [value.global,value.activeSnapshot,...scenes.flatMap(scene=>[scene.overrides,scene.rememberedOverrides])])assert(!Object.hasOwn(bank??{},'sleep'));
   assert(!value.unresolvedGlobal?.includes('sleep'));
  };
  assertRetired(m.normalizeBootModeDocument(doc,doc.global));
  stored(doc);const beforeOpen=structuredClone(p.settings),callsBeforeOpen=p.calls.length;
  for(const options of [{overviewOnly:true},{editorOnly:true}]){
   const context=await b.loadBootModes(options);assertRetired(context.document);
   assert.equal(context.requiresCapture,false,'retired sleep must not request live capture');
  }
  assert.deepEqual(p.settings,beforeOpen);assert.equal(p.calls.length,callsBeforeOpen);
  const editor=await b.loadBootModes({editorOnly:true});
  const saved=await b.saveBootModes(editor.document,editor.document.revision,editor.initialSource);assertRetired(saved);
  stored(doc);const result=await startMode(id,doc);
  assertRetired(result.document);assertRetired(p.settings.extensions.bootModes);
  assertRetired((await b.loadBootModes({editorOnly:true})).document);
  assert.equal(result.receipt.modules.sleep,undefined);assert(!opNames().some(op=>/^(sleep\.|hibernate\.|recovery\.|wakePassword\.)/.test(op)));
  assert((p.state.preferenceOrigins??[]).every(row=>!['recovery','wake-password'].includes(row.part)));
  assert.deepEqual(p.settings.sleep,sleep);
  const cold=await runtimeBundle(out);cold.ports.settings.sleep=structuredClone(sleep);
  cold.ports.settings.extensions.bootModes=structuredClone({...doc,boot:id,bootEnabled:true});
  await cold.boot.restoreSelectedBootMode();
  const coldMode=cold.ports.settings.extensions.bootModes;
  assert.equal(coldMode.current,id);assert.equal(coldMode.revision,doc.revision+1);assertRetired(coldMode);
  assert.deepEqual(cold.ports.settings.sleep,sleep);
  assert(!cold.ports.calls.some(({op})=>/^(sleep\.|hibernate\.|recovery\.|wakePassword\.)/.test(op)));
  rows.push({mode:id,malformed,legacyDiscarded:true,sharedSleepUnchanged:true,startupRestore:true});
 }
 return rows;
});
await test('display startup writes retain boot origin and require actual mode and brightness acceptance',async()=>{
 const old={id:'1280x800@60/0',width:1280,height:800,refresh:60,orientation:0},mode={id:'1920x1080@120/0',width:1920,height:1080,refresh:120,orientation:0},rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();p.state.displayModes={current:old.id,modes:[old,mode]};const doc=await fresh();for(const scene of Object.values(doc.scenes))delete scene.overrides.display;
  doc.global.display={brightness:50,resolution:'1920x1080',hz:'120'};stored(doc);const result=await startMode(id,doc);
  assert.equal(p.calls.filter(c=>c.op==='display.set').length,1);assert.equal(result.receipt.modules.display.state,'active');
  assert(p.state.preferenceOrigins.filter(row=>row.part==='display').every(row=>row.origin==='boot-mode'));
  assert.deepEqual(result.document.global.display,doc.global.display);rows.push({mode:id,origin:'boot-mode'});
 }
 for(const reply of [{...mode,ok:true,width:1280},{...mode}]){
  p.reset();p.state.displayModes={current:old.id,modes:[old,mode]};const doc=await fresh();doc.global.display={brightness:50,resolution:'1920x1080',hz:'120'};stored(doc);p.hooks.displayResult=()=>reply;
  const result=await startMode('global',doc);assert.equal(result.receipt.modules.display.state,'waiting');
 }
 p.reset();const doc=await fresh();doc.global.display.brightness=75;stored(doc);p.hooks.brightnessResult=()=>({saved:true,applied:false,reason:'fixture plan saved but inactive'});
 const result=await startMode('global',doc);assert.equal(result.receipt.modules.display.state,'waiting');assert(result.receipt.pending.some(v=>v.includes('plan saved')));
 return {fourModes:rows,matchingModeIdAloneIsNotProof:true,planSaveIsNotApplication:true};
});
await test('display startup keeps independent confirmed brightness and mode when another setting fails',async()=>{
 const active={id:'1920x1080@60/0',width:1920,height:1080,refresh:60,orientation:0},fast={...active,id:'1920x1080@120/0',refresh:120};
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const fault of ['unsupported','brightness-inactive','brightness-error','mode-error','mode-mismatch']){
  p.reset();
  p.state.displayModes={current:active.id,modes:fault==='unsupported'?[active]:[active,fast]};
  p.hooks.bootDisplaySnapshot=()=>({brightness:82,resolution:'1920x1080',hz:'60'});
  const doc=await fresh();
  for(const scene of Object.values(doc.scenes))delete scene.overrides.display;
  const target={brightness:23,resolution:'1920x1080',hz:'120'};
  doc.global.display=structuredClone(target);stored(doc);
  if(fault==='brightness-inactive')p.hooks.brightnessResult=()=>({saved:true,applied:false,reason:'inactive'});
  if(fault==='brightness-error')p.hooks.brightnessResult=()=>{throw Error('fixture brightness rejected')};
  if(fault==='mode-error')p.hooks.displayRead=()=>{throw Error('display read unavailable')};
  if(fault==='mode-mismatch')p.hooks.displayResult=()=>({...active,ok:true});
  const {document,receipt}=await startMode(mode,doc);
  const expected=fault.startsWith('brightness-')?{...target,brightness:82}:{...target,hz:'60'};
  assert.deepEqual(document.activeSnapshot.display,expected,mode+'/'+fault);
  if(fault==='unsupported')assert.match(receipt.modules.display.detail,/目标 1920x1080 120 Hz.*当前 1920x1080 60 Hz.*可选 60 Hz/);
  if(fault==='brightness-error'){
   assert.equal(p.calls.filter(c=>c.op==='display.set').length,1);
   assert.match(receipt.modules.display.detail,/fixture brightness rejected/);
  }
  assert.equal(receipt.modules.display.state,fault==='unsupported'?'skipped':fault==='mode-error'?'failed':'waiting');
  const reopened=(await b.loadBootModes({overviewOnly:true})).document;
  assert.deepEqual(reopened.activeSnapshot.display,expected);
  assert.deepEqual(reopened.global.display,target);
  assert.equal(p.calls.filter(c=>c.op==='brightness.set').length,1);
  rows.push({mode,fault,expected});
 }
 return rows;
});
await test('wireless startup preserves a confirmed switch when its sibling fails',async ready=>{
 await ready();
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const reject of ['bt','wifi']){
  p.reset();
  p.state.compactDevices={wifi:true,bt:false,reject};
  const doc=await fresh();
  doc.global.wireless={wifi:false,bluetooth:true};
  stored(doc);
  const result=await startMode(mode,doc);
  const expected=reject==='wifi'?{wifi:null,bluetooth:true}:{wifi:false,bluetooth:null};
  assert.equal(result.receipt.modules.wireless.state,'waiting');
  assert.deepEqual(result.document.activeSnapshot.wireless,expected);
  const reopened=(await b.loadBootModes({overviewOnly:true})).document;
  assert.deepEqual(reopened.activeSnapshot.wireless,expected);
  assert.deepEqual(reopened.global.wireless,doc.global.wireless);
  rows.push({mode,reject,expected});
 }
 return rows;
});
await test('display startup never switches refresh after power or owner loss during brightness',async()=>{
 for(const kind of ['power','owner']){
  p.reset();
  const old={id:'old',width:1920,height:1080,refresh:60,orientation:0};
  p.state.displayModes={current:old.id,modes:[old,{...old,id:'fast',refresh:120}]};
  p.hooks.bootDisplaySnapshot=()=>({brightness:82,resolution:'1920x1080',hz:'60'});
  const doc=await fresh();
  doc.global.display={brightness:23,resolution:'1920x1080',hz:'120'};stored(doc);
  p.hooks.brightnessResult=()=>{
   if(kind==='power')throw new p.SettingsPowerSuperseded('expired');
   p.settings.extensions.bootModes.revision++;
   throw Error('fixture owner changed');
  };
  const operation=startMode('global',doc);
  if(kind==='power')assert.equal((await operation).receipt.modules.display.state,'failed');
  else await assert.rejects(operation,/模式|配置/);
  assert.equal(p.calls.filter(c=>c.op==='brightness.set').length,1);
  assert.equal(p.calls.filter(c=>c.op==='display.set').length,0);
 }
});
await test('display startup records observed fields instead of keep-current placeholders after success',async()=>{
 const active={id:'1920x1080@60/0',width:1920,height:1080,refresh:60,orientation:0};
 const fast={...active,id:'1920x1080@120/0',refresh:120};
 const small={...active,id:'1280x720@60/0',width:1280,height:720};
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const [change,mode,level] of [
  [{hz:'120'},fast,82],[{resolution:'1280x720'},small,82],[{brightness:23},active,23]
 ]){
  p.reset();p.state.displayModes={current:active.id,modes:[active,fast,small]};
  p.hooks.bootDisplaySnapshot=()=>({brightness:82,resolution:'1920x1080',hz:'60'});
  const doc=await fresh();
  const target={brightness:null,resolution:'native',hz:'native',...change};
  doc.global.display=structuredClone(target);
  for(const scene of Object.values(doc.scenes))delete scene.overrides.display;
  stored(doc);
  const result=await startMode(id,doc);
  const expected={brightness:level,resolution:mode.width+'x'+mode.height,hz:String(mode.refresh)};
  assert.deepEqual(result.document.activeSnapshot.display,expected);
  assert.deepEqual(result.document.global.display,target);
  const reopened=await b.loadBootModes({overviewOnly:true});
  assert.deepEqual(reopened.document.activeSnapshot.display,expected);
  assert.deepEqual(reopened.document.global.display,target);
  assert.equal(p.calls.filter(c=>c.op==='brightness.set').length,mode===active?1:0);
  assert.equal(p.calls.filter(c=>c.op==='display.set').length,mode!==active?1:0);
  rows.push({id,target,expected});
 }
 return rows;
});
await test('display startup preserves current resolution and rejects inverted mode fallback',async()=>{
 const mode=(width,height,refresh,orientation)=>({id:width+'x'+height+'@'+refresh+'/'+orientation,width,height,refresh,orientation});
 const active=mode(1920,1200,60,3),inverted=mode(1280,800,60,1),safe=mode(1280,800,60,3),fast=mode(1920,1200,120,3);
 const partial=await baseline();delete partial.display;
 assert.equal(m.createBootModeDocument(partial).global.display.resolution,'native');
 const cases=[
  {name:'keep',resolution:'native',hz:'native',modes:[inverted,safe,active],expected:null},
  {name:'wrong-angle-only',resolution:'1280x800',hz:'native',modes:[inverted,active],expected:null,skipped:true},
  {name:'matching-angle',resolution:'1280x800',hz:'native',modes:[inverted,safe,active],expected:safe},
  {name:'refresh-only',resolution:'native',hz:'120',modes:[mode(1280,800,120,3),active,fast],expected:fast},
  {name:'legacy-number',resolution:'native',hz:120,modes:[active,fast],expected:fast},
  {name:'global-rate',resolution:'native',hz:'native',globalHz:'120',modes:[active,fast],expected:fast},
  ...['0x78','1.2e2','120.0','+120','60.5','',0,-1].map(hz=>({name:'invalid-rate-'+hz,resolution:'native',hz,modes:[active,fast],expected:null,skipped:true})),
  {name:'invalid-rate-with-size',resolution:'1280x800',hz:'6e1',modes:[active,safe],expected:null,skipped:true},
  {name:'invalid-global-rate',resolution:'native',hz:'native',globalHz:'0x78',modes:[active,fast],expected:null,skipped:true},
  {name:'unknown-current',resolution:'1280x800',hz:'60',modes:[inverted,safe],expected:null,skipped:true},
 ];
 for(const row of cases){
  p.reset();p.state.displayModes={current:active.id,modes:row.modes};
  p.hooks.bootDisplaySnapshot=()=>row.modes.includes(active)?{brightness:50,resolution:'1920x1200',hz:'60'}:{brightness:50,resolution:'native',hz:'native'};
  const doc=await fresh();
  if(row.modes.includes(active))assert.equal(doc.global.display.resolution,'native','A fresh configuration captured a resolution as an apply target');
  doc.global.display={brightness:null,resolution:'1280x800',hz:row.globalHz??'native'};
  doc.scenes.steam.overrides.display={brightness:null,resolution:row.resolution,hz:row.hz};stored(doc);
  const {receipt}=await startMode('steam',doc);
  assert.deepEqual(p.calls.filter(c=>c.op==='display.set').map(c=>c.value),row.expected?[row.expected]:[],row.name);
  assert.equal(receipt.skipped.some(s=>s.includes('显示模式')),row.skipped===true,row.name);
  if(row.name==='keep')assert.equal(receipt.modules.display.state,'unchanged');
 }
 const inherited=[]
 for(const id of ['xbox','steam','xbox-steam'])for(const rate of ['60','120']){
  p.reset()
  p.state.displayModes={current:active.id,modes:[active,fast]}
  p.hooks.bootDisplaySnapshot=()=>({brightness:50,resolution:'1920x1200',hz:'60'})
  const doc=await fresh()
  doc.global.display={brightness:50,resolution:'1920x1200',hz:rate}
  doc.scenes[id].overrides.display={brightness:50,resolution:'1920x1200',hz:'native'}
  stored(doc)
  const result=await startMode(id,doc)
  const label=id+'/'+rate
  assert.equal(result.receipt.modules.display.state,rate==='60'?'unchanged':'active',label)
  assert.equal(p.calls.filter(c=>c.op==='display.set').length,rate==='60'?0:1,label)
  assert.equal(result.document.activeSnapshot.display.hz,rate,label)
  assert.equal(result.document.scenes[id].overrides.display.hz,'native',label)
  const a=await runtimeBundle(out),q=a.ports
  try{
   q.state.displayModes={current:active.id,modes:[active,fast]}
   q.hooks.bootDisplaySnapshot=()=>({brightness:50,resolution:'1920x1200',hz:'60'})
   q.settings.extensions.bootModes={...structuredClone(doc),boot:id,bootEnabled:true}
   const stop=await q.startAppPowerWatch()
   try{
    await a.boot.restoreSelectedBootMode()
    const reopened=await a.boot.loadBootModes({overviewOnly:true})
    assert.equal(reopened.startupResult?.modules?.display?.state,rate==='60'?'unchanged':'active',label+' persisted')
    assert.equal(reopened.document.activeSnapshot.display.hz,rate,label+' observed')
    assert.equal(reopened.document.scenes[id].overrides.display.hz,'native',label+' stored')
    assert.equal(q.calls.filter(c=>c.op==='display.set').length,rate==='60'?0:1,label+' actual startup path')
   }finally{stop()}
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  inherited.push(label)
 }
 const transitions=[]
 for(const id of m.BOOT_MODE_IDS)for(const edge of ['new-current','no-proof','wrong-angle','known-false']){
  p.reset()
  const live=mode(1600,900,90,0), target=mode(1920,1080,120,0)
  p.state.displayModes={known:edge!=='known-false',current:live.id,modes:edge==='no-proof'?[target]:edge==='wrong-angle'?[live,mode(1920,1080,120,2)]:edge==='known-false'?[live,target]:[live]}
  p.hooks.bootDisplaySnapshot=()=>({brightness:82,resolution:'1920x1080',hz:'60'})
  const doc=await fresh()
  for(const scene of Object.values(doc.scenes))delete scene.overrides.display
  const desired={brightness:23,resolution:'1920x1080',hz:'120'}
  doc.global.display=structuredClone(desired);stored(doc)
  const result=await startMode(id,doc)
  const label=id+'/'+edge
  assert.equal(p.calls.filter(c=>c.op==='display.set').length,0,label)
  assert.equal(result.receipt.modules.display.state,'skipped',label)
  const current=['new-current','wrong-angle'].includes(edge)
  if(current)assert.match(result.receipt.modules.display.detail,/当前 1600x900 90 Hz/,label)
  const seen={brightness:23,resolution:current?'1600x900':'1920x1080',hz:current?'90':'60'}
  assert.deepEqual(result.document.activeSnapshot.display,seen,label)
  const reopened=(await b.loadBootModes({overviewOnly:true})).document
  assert.deepEqual(reopened.activeSnapshot.display,seen,label)
  assert.deepEqual(reopened.global.display,desired,label)
  transitions.push(label)
 }
 const panelRecovery=[]
 for(const id of m.BOOT_MODE_IDS){
  // Win5: 1080p120 is saved, but the current output only offers up to 60 Hz.
  // A skipped boot must not rewrite that choice or prevent the next boot.
  let durable
  const live=mode(1920,1080,60,0),wanted=mode(1920,1080,120,0)
  const desired={brightness:61,resolution:'1920x1080',hz:'120'}
  for(const available of [false,true]){
   const a=await runtimeBundle(out),q=a.ports
   const boot='fixture-windows-boot-'+(available?2:1)
   try{
    if(durable)Object.assign(q.settings,JSON.parse(durable))
    q.settings.input.startupObservedBoot=boot
    q.hooks.bootIdentity=()=>boot
    q.state.displayModes={current:live.id,modes:[23,24,29,30,50,59,60,...(available?[120]:[])].map(hz=>mode(1920,1080,hz,0))}
    q.hooks.bootDisplaySnapshot=()=>({brightness:available?61:18,resolution:'1920x1080',hz:'60'})
    const stop=await q.startAppPowerWatch()
    try{
     if(!durable){
      const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot())
      for(const scene of Object.values(doc.scenes))delete scene.overrides.display
      doc.boot=id;doc.bootEnabled=true;doc.global.display=structuredClone(desired)
      q.settings.extensions.bootModes=doc
     }
     await a.boot.restoreSelectedBootMode()
     await a.boot.restoreSelectedBootMode()
     const {document, startupResult}=await a.boot.loadBootModes({overviewOnly:true})
     const row=startupResult?.modules?.display
     assert.equal(q.settings.extensions.bootModesActiveBoot,boot,id)
     assert.equal(document.current,id)
     assert.deepEqual(document.global.display,desired,id)
     assert.deepEqual(document.activeSnapshot.display,{...desired,hz:available?'120':'60'},id)
     assert.equal(row?.state,available?'active':'skipped',id)
     if(!available)assert.match(row.detail,/23\/24\/29\/30\/50\/59\/60 Hz/)
     assert.deepEqual(q.calls.filter(c=>c.op==='display.set').map(c=>c.value.id),available?[wanted.id]:[],id)
     durable=JSON.stringify(q.settings)
     panelRecovery.push({id,available,state:row.state})
    }finally{stop()}
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  }
 }
 return {cases:cases.map(row=>row.name),inherited,transitions,panelRecovery,realMonitorWrites:0};
});
await test('actual display platform rejects invented brightness and retains saved but inactive power-plan receipts',async ready=>{
 assert(!process.argv.includes('--display-owner-before')||process.argv.includes('--display-boot-owner-native'),'Display before control requires its native scope');
 if(process.argv.includes('--display-boot-owner-native')){assert(!process.argv.includes('--shell-boot-owner-native')&&!process.argv.includes('--brightness-boot-owner'),'Choose one explicit display, brightness or shell owner scope');const {runDisplayOwnerNative}=await import('./boot_modes_fixture/displayOwner.mjs');return await runDisplayOwnerNative(out,process.argv.slice(2));}
 assert(!(process.argv.includes('--shell-boot-owner-native')&&process.argv.includes('--brightness-boot-owner')),'Choose one explicit brightness memory or native shell scope');
 assert(!process.argv.includes('--shell-owner-before')||process.argv.includes('--shell-boot-owner-native'),'Native before control requires its original shell scope');
 if(process.argv.includes('--shell-boot-owner-native')){
  const {runShellOwnerNative}=await import('./boot_modes_fixture/brightnessOwner.mjs');return await runShellOwnerNative(out,process.argv.slice(2));
 }
 if(process.argv.includes('--brightness-boot-owner')){
  const {runBrightnessOwner}=await import('./boot_modes_fixture/brightnessOwner.mjs');return await runBrightnessOwner(out,process.argv.slice(2));
 }
 const q=await runtimeBundle(out,{actualDisplayPlatform:true}),port=q.ports;port.reset();
 await ready({ports:port,boot:q.boot});
 for(const file of q.inputs)if(!report.sourceHashes[file])Object.assign(report.sourceHashes,fingerprints([file]));
 const mode={id:'1920x1080@120/0',width:1920,height:1080,refresh:120,orientation:0};
 port.state.brightnessRaw=77;
 for(const invalid of [{known:false},{known:'true'},{modes:[null]},{modes:[{...mode,orientation:4}]},
   {modes:[{...mode,refresh:'120'}]},{modes:[{...mode,width:0}]},{modes:[mode,{...mode,refresh:90}]}]){
  port.state.displayModes={current:mode.id,modes:[mode],...invalid};
  const observed=await q.platform.readBootDisplay();
  assert.deepEqual([observed.resolution,observed.hz,observed.brightness],['native','native',77],JSON.stringify(invalid));
 }
 port.state.displayModes={current:mode.id,modes:[mode]};
 const malformedLevels=[['1e-400',0],['1e2',100],['0b11',3],['0o10',8],['+52',52],['-0',0],['75.000000000000001',75]];
 for(const raw of [null,'',' ',false,{},'bad',-1,101,1.5,...malformedLevels.map(([raw])=>raw)]){
  port.state.brightnessRaw=raw;
  assert.equal((await q.platform.readBootDisplay()).brightness,null,'invalid brightness '+JSON.stringify(raw));
 }
 for(const [raw,value]of [[0,0],['0',0],['0x64',100],[' 0X0000004B ',75],[' 052 ',52],[75,75]]){port.state.brightnessRaw=raw;assert.equal((await q.platform.readBootDisplay()).brightness,value);}
 port.state.activeScheme='other-plan';port.calls.length=0;assert.equal((await q.platform.readBootDisplay()).brightness,null);assert.equal(port.calls.filter(c=>c.op==='registry.read').length,0);
 port.state.activeScheme=port.PW.YEMAN;port.state.powerMode='dc';port.calls.length=0;
 for(const bad of [0.1,49.5,99.9,-1,101]){
  await assert.rejects(q.platform.applyBootBrightness(bad),/亮度范围无效/);
 }
 assert(!port.calls.some(c=>c.op==='brightness.power.write'||c.op==='app.run'));
 assert.deepEqual(await q.platform.applyBootBrightness(75),{saved:true,applied:true});assert.equal(port.calls.find(c=>c.op==='brightness.power.write').value.mode,'dc');
 assert.equal(port.calls.filter(c=>c.op==='app.run').length,1);
 port.state.brightnessWriteNoReadback=true;
 for(const [raw,level] of [[null,0],...malformedLevels]){
  port.state.brightnessRaw=raw;
  await assert.rejects(q.platform.applyBootBrightness(level),/回读不一致/);
 }
 assert.equal(port.calls.filter(c=>c.op==='app.run').length,1,'bad brightness readback must not activate plan');
 delete port.state.brightnessWriteNoReadback;
 port.state.powerMode=null;const writes=port.calls.filter(c=>c.op==='brightness.power.write').length;await assert.rejects(q.platform.applyBootBrightness(50),/供电状态未确认/);assert.equal(port.calls.filter(c=>c.op==='brightness.power.write').length,writes);
 port.state.powerMode='ac';port.state.activeScheme='other-plan';port.calls.length=0;const inactive=await q.platform.applyBootBrightness(75);assert.equal(inactive.saved,true);assert.equal(inactive.applied,false);assert.equal(port.calls.filter(c=>c.op==='app.run').length,0);
 port.state.activeScheme=port.PW.YEMAN;port.state.shellExit=1;const rejected=await q.platform.applyBootBrightness(75);assert.equal(rejected.saved,true);assert.equal(rejected.applied,false);
 port.calls.length=0;await q.realDisplay.setMode(mode);await q.realDisplay.setMode(mode,{fields:['hz']});await q.realDisplay.setMode(mode,{origin:'boot-mode'});
 const args=port.calls.filter(c=>c.op==='ipc.display.setMode').map(c=>c.value);const scopedMode={...mode,powerScope:[2,0,0],powerPublicationRevision:1};assert.deepEqual(args,[scopedMode,{...scopedMode,preferenceFields:['hz']},{...scopedMode,origin:'boot-mode'}]);
 const targets=[[0,0.1,0],[52,-1,52],[100,100.1,100],[0.1,0.1,null],[101,0.1,null],[52,null,null],[101,27,27]];
 for(const id of m.BOOT_MODE_IDS)for(const [global,scene,fallback] of targets){
  const a=await runtimeBundle(out,{actualDisplayPlatform:true}),p=a.ports;
  p.reset();await ready(a);
  const active={...mode,id:'1920x1080@60/0',refresh:60};
  p.state.displayModes={current:active.id,modes:[active,mode]};
  p.state.brightnessRaw=73;p.state.activeScheme=p.PW.YEMAN;p.state.powerMode='ac';
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.bootEnabled=true;doc.boot=id;
  doc.global.display={brightness:global,resolution:'1920x1080',hz:'120'};
  if(id!=='global')doc.scenes[id].overrides.display={brightness:scene};
  p.settings.extensions.bootModes=structuredClone(doc);
  await a.boot.restoreSelectedBootMode();
  const target=id==='global'?([0,52,100].includes(global)?global:null):fallback;
  const expected=target===null?[]:[target];
  assert.deepEqual(p.calls.filter(c=>c.op==='brightness.power.write').map(c=>Number(c.value.value)),expected,id+' brightness '+global);
  assert.equal(p.calls.filter(c=>c.op==='ipc.display.setMode'||c.op==='display.set').length,1,id+' independent refresh');
  const stored=p.settings.extensions.bootModes;
  assert.equal(stored.activeSnapshot.display.brightness,target??73);
  assert.equal(stored.activeSnapshot.display.hz,'120');
  assert.equal(stored.global.display.brightness,global);
  if(id!=='global')assert.equal(stored.scenes[id].overrides.display.brightness,scene);
 }
 return {actualPlatformAndApi:true,brightnessFallbackRows:targets.length*m.BOOT_MODE_IDS.length,invalidBrightnessValues:9,validBrightnessValues:4,unknownPowerRefused:true,savedVersusApplied:true,ordinaryWireCompatible:true};
});
await test('legacy charge banks cannot overwrite Settings charge management at startup',async()=>{
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const software of [false,true])for(const enabled of [false,true,null]){
  p.reset();
  Object.assign(p.state.charge,{ok:enabled!==null,managed:true,requestedLimit:80,currentLimit:80,kind:software?'software-bypass-threshold':'firmware-percent'});
  const before=structuredClone(p.state.charge),doc=await fresh();
  if(enabled===null)assert.deepEqual((await baseline()).charge,{enabled:null,limit:null});
  doc.global.charge={enabled,limit:enabled?60:100};
  if(id!=='global')doc.scenes[id].overrides.charge={enabled:!enabled,limit:enabled?100:65};
  stored(doc);
  const result=await startMode(id,doc);
  assert.equal(result.receipt.modules.charge.state,'unchanged');
  assert.deepEqual(p.state.charge,before);
  assert.deepEqual(p.calls.filter(c=>c.op==='charge.set'||c.op==='charge.release'),[]);
  assert.deepEqual((p.state.preferenceOrigins??[]).filter(row=>row.part==='charge'),[]);
  assert.deepEqual(result.document.global.charge,doc.global.charge);
  if(id!=='global')assert.deepEqual(result.document.scenes[id].overrides.charge,doc.scenes[id].overrides.charge);
  rows.push({id,software,enabled});
 }
 return rows;
});
await test('Decky recovery must finish before boot modes report an active connection',async()=>{
 for(const phase of ['recovering','manual-required','idle']){
  p.reset();
  const doc=await fresh();
  doc.global.steamDecky.enabled=true;
  stored(doc);
  p.hooks.deckySet=()=>({enabled:true,phase:'loader-started',mirrorConnected:true,powerReady:true,recovery:{phase}});
  const {receipt}=await startMode('global',doc);
  assert.equal(receipt.modules.steamDecky.state,phase==='idle'?'active':'waiting');
  assert.equal(receipt.applied.includes('Decky'),phase==='idle');
  assert.equal(receipt.pending.some(line=>line.includes('手动修复')),phase==='manual-required');
  assert.equal(p.calls.filter(call=>call.op==='decky.set').length,1);
 }
 for(const id of m.BOOT_MODE_IDS){
  const a=await runtimeBundle(out),q=a.ports;
  const waiting={enabled:true,phase:'waiting-manual-steam',powerReady:true,mirrorConnected:false};
  const connected={...waiting,phase:'loader-started',mirrorConnected:true,revision:8,connectionRevision:2,pid:123};
  let state=waiting;
  q.hooks.deckyGet=()=>state;
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;doc.global.steamDecky.enabled=true;
  for(const scene of Object.values(doc.scenes))delete scene.overrides.steamDecky;
  q.settings.extensions.bootModes=structuredClone(doc);
  const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await a.boot.restoreSelectedBootMode();
   const result=()=>q.settings.extensions.bootModesStartupResult;
   const signal=()=>q.emitMemoryIpc('deckySidebar.updated',connected);
   assert.equal(result().modules.steamDecky.state,'waiting',id);
   const prior=structuredClone(result()),claim=q.settings.extensions.bootModesClaimWriteId;
   for(const edge of ['connected','late','edited','inactive','disabled','backup']){
    const other=await runtimeBundle(out),port=other.ports;
    Object.assign(port.settings,structuredClone(q.settings));
    const ext=port.settings.extensions;
    if(edge==='edited')ext.bootModes.revision++;
    if(edge==='inactive')delete ext.bootModesActiveBoot;
    if(edge==='disabled')ext.bootModes.activeSnapshot.steamDecky.enabled=false;
    port.hooks.recoveryState={source:edge==='backup'?'backup':'main'};
    let reads=0,live=edge==='late'?waiting:connected;
    port.hooks.deckyGet=()=>{reads++;return live;};
    const end=other.boot.observeBootModeRuntimeReceipts();
    try{
     await other.boot.restoreSelectedBootMode();
     await new Promise(resolve=>setImmediate(resolve));
     const saved=()=>port.settings.extensions.bootModesStartupResult;
     const eligible=edge==='connected'||edge==='late';
     assert.equal(saved().modules.steamDecky.state,edge==='connected'?'active':'waiting',id+' reboot '+edge);
     if(edge==='late')live=connected;
     await port.emitMemoryIpc('deckySidebar.updated',connected);
     await port.emitMemoryIpc('deckySidebar.updated',connected);
     assert.equal(saved().modules.steamDecky.state,eligible?'active':'waiting',id+' event '+edge);
     assert.equal(reads,eligible?(edge==='late'?2:1):0,id+' expected reads '+edge);
     assert.equal(port.calls.filter(c=>['decky.set','app.launch','input.cas','monitor.apply'].includes(c.op)).length,0);
     assert.equal(port.calls.filter(c=>c.op==='settings.update').length,Number(eligible),id+' receipt only '+edge);
     if(!eligible)assert.deepEqual(saved(),prior);
    }finally{end();other.boot.cancelBootModeDeferredMouse();other.boot.cancelBootModeLaunches();}
   }
   for(const phase of ['manual-required','recovering']){
    state={...connected,recovery:{phase}};await signal();assert.deepEqual(result(),prior);
   }
   state=connected;q.settings.extensions.bootModesClaimWriteId='peer';
   await signal();assert.deepEqual(result(),prior);
   q.settings.extensions.bootModesClaimWriteId=claim;
   for(const change of [{pid:456},{connectionRevision:3},{revision:9},{powerReady:false},{mirrorConnected:false},{enabled:false}]){
    state={...connected,...change};await signal();assert.deepEqual(result(),prior);
   }
   state=connected;
   q.hooks.deckyGet=async()=>{
    await q.emitMemoryIpc('deckySidebar.updated',waiting);
    return state;
   };
   await signal();assert.deepEqual(result(),prior,'disconnect cancels a late positive read');
   q.hooks.deckyGet=()=>state;
   q.hooks.inputReceiptCommit=async()=>{
    q.state.powerLifecycle={...q.defaultReceiptPower,publicationRevision:q.defaultReceiptPower.publicationRevision+1};
    await q.emitMemoryIpc('power.lifecycleChanged',q.state.powerLifecycle);
   };
   await signal();assert.deepEqual(result(),prior,'a superseded power publication cannot acknowledge Decky');
   delete q.hooks.inputReceiptCommit;
   q.settings.extensions.bootModes.revision++;
   await signal();assert.deepEqual(result(),prior,'edited boot preset');
   q.settings.extensions.bootModes.revision--;
   if(id==='xbox-steam'){
    result().pending.push('monitor pending');
    prior.pending.push('monitor pending');
   }
   await signal();
   assert.equal(result().modules.steamDecky.state,'active',id+' late connection');
   assert.deepEqual(result().pending,prior.pending.filter(x=>x!==prior.modules.steamDecky.detail));
   assert.equal(result().applied.filter(x=>x==='Decky').length,1);
   assert.equal(result().status,result().pending.length||prior.skipped.length?'partial':'applied');
   const writes=q.calls.filter(c=>c.op==='settings.update').length;
   await signal();assert.equal(q.calls.filter(c=>c.op==='settings.update').length,writes);
   assert.equal(q.calls.filter(c=>c.op==='decky.set').length,0);
  }finally{stop();a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();}
  assert.equal(q.ipcListenerCount('deckySidebar.updated'),0);
 }
 for(const during of ['capture','enable','disconnect','retire']){
 // A connection can arrive before the initial result is durable. Only the
 // event is synchronous; the queued acknowledgement must wait for activation.
 const a=await runtimeBundle(out),q=a.ports;
 const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 doc.boot='xbox-steam';doc.bootEnabled=true;doc.global.steamDecky.enabled=true;
 for(const scene of Object.values(doc.scenes))delete scene.overrides.steamDecky;
 q.settings.extensions.bootModes=structuredClone(doc);
 const live={enabled:true,phase:'loader-started',powerReady:true,mirrorConnected:true,pid:456,revision:8,connectionRevision:9};
 let ack;
 const notifyWhilePending=()=>{
  q.hooks.deckyGet=()=>live;
  ack=q.emitMemoryIpc('deckySidebar.updated',live);
  if(during==='disconnect')void q.emitMemoryIpc('deckySidebar.updated',{...live,mirrorConnected:false});
  if(during==='retire')stop();
  return {...live,mirrorConnected:false};
 };
 let captures=0;
 if(during!=='enable')q.hooks.deckyGet=()=>++captures===1?{...live,mirrorConnected:false}:notifyWhilePending();
 else q.hooks.deckySet=notifyWhilePending;
 const stop=a.boot.observeBootModeRuntimeReceipts();
 try{
  await a.boot.restoreSelectedBootMode();assert(ack);await ack;
  assert.equal(q.settings.extensions.bootModesStartupResult.modules.steamDecky.state,
   during==='disconnect'||during==='retire'?'waiting':'active',during);
  assert.equal(q.settings.extensions.bootModes.activeSnapshot.steamDecky.enabled,true,during+' confirmed switch');
  assert.equal(q.calls.filter(c=>c.op==='decky.set').length,Number(during==='enable'));
 }finally{stop();a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();}
 }
});
await test('Decky startup keeps its boot origin without writing shared sleep preferences',async()=>{
 const automatic=process.argv.includes('--automatic-recovery-owner-native');
 if(process.argv.includes('--automatic-recovery-owner-transport-compile-only')&&!process.argv.includes('--automatic-recovery-owner-transport'))throw Error('Compile-only requires explicit transport scope');
 if(process.argv.some(arg=>arg==='--automatic-recovery-owner-worker'||arg==='--automatic-recovery-owner-transport')&&!automatic)throw Error('Automatic recovery worker/transport requires native scope');
 if(process.argv.includes('--automatic-recovery-owner-before')&&!automatic)throw Error('Automatic recovery before requires native scope');
 if(automatic&&process.argv.some(arg=>arg.startsWith('--wake-password-owner')))throw Error('Choose one original native owner scope');
 if(automatic){const {runAutomaticRecoveryOwnerNative}=await import('./boot_modes_fixture/automaticRecoveryOwner.mjs');return await runAutomaticRecoveryOwnerNative(out,process.argv.slice(2));}
 if(process.argv.some(arg=>arg.startsWith('--wake-password-owner-failure')||arg.startsWith('--wake-password-owner-registry'))&&!process.argv.includes('--wake-password-owner-native'))throw Error('Wake-password failure modifiers require native scope');
 if(process.argv.includes('--wake-password-owner-mutex-only')&&!process.argv.includes('--wake-password-owner-native'))throw Error('Wake-password mutex-only requires native scope');
 if(process.argv.includes('--wake-password-owner-before')&&!process.argv.includes('--wake-password-owner-native'))throw Error('Wake-password before control requires its native scope');
 if(process.argv.includes('--wake-password-owner-native')){const {runWakePasswordOwnerNative}=await import('./boot_modes_fixture/wakePasswordOwner.mjs');return await runWakePasswordOwnerNative(out,process.argv.slice(2));}
 const rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();for(const scene of Object.values(doc.scenes))delete scene.overrides.steamDecky;
  doc.global.sleep={config:{wakePasswordEnabled:true},steamAutoRecovery:true};doc.global.steamDecky.enabled=true;stored(doc);
  const applied=await startMode(id,doc);
  assert.deepEqual(p.state.preferenceOrigins.map(row=>row.part),['decky']);
  assert(p.state.preferenceOrigins.every(row=>row.origin==='boot-mode'));
  assert(!applied.receipt.pending.some(row=>row.includes('唤醒密码')));
  rows.push({mode:id,deckyOrigin:'boot-mode',sharedSleepWrites:0});
 }
 return {origins:rows};
});
await test('module receipts separate saved input and disabled launch selections from confirmed output',async()=>{
 if(process.argv.includes('--empty-appearance-receipt')){const {runEmptyAppearanceReceipt}=await import('./boot_modes_fixture/preferenceOwner.mjs');return await runEmptyAppearanceReceipt(out,process.argv.slice(2),{runtimeBundle});}
 const rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();p.state.fanIntent=true;p.state.fanReady=true;p.state.monitor={...p.state.monitor,enabled:true,output:'ymcc',ymccEnabled:true,rtssEnabled:false};
  p.hooks.deckyGet=async()=>({enabled:true,phase:'loader-started',mirrorConnected:true,powerReady:true});
  const doc=await fresh();
  for(const scene of Object.values(doc.scenes)){delete scene.overrides.fan;delete scene.overrides.monitor;delete scene.overrides.steamDecky;}
  doc.global.fan={enabled:false};doc.global.monitor.preferences={...doc.global.monitor.preferences,enabled:false};doc.global.steamDecky.enabled=false;
  for(const scene of Object.values(doc.scenes)){delete scene.overrides.input;delete scene.overrides.gyro;delete scene.overrides.audioOptimization;delete scene.overrides.frameGeneration;}
  doc.global.input={...doc.global.input,persona:'elite',mouse:'off',outputTarget:{...doc.global.input.outputTarget,persona:'elite',buttonMappingEnabled:true}};
  doc.global.gyro.motion.motionSensitivityX=2.25;doc.global.audioOptimization.enabled=false;doc.global.frameGeneration.enabled=false;
  stored(doc);const {receipt}=await startMode(id,doc);
  assert.deepEqual(Object.keys(receipt.modules).sort(),[...m.BOOT_MODE_MODULES].sort());
  assert.equal(receipt.modules.input.state,'saved');assert.equal(receipt.modules.gyro.state,'saved');
  assert.equal(receipt.modules.audioOptimization.state,'disabled');assert.equal(receipt.modules.frameGeneration.state,'disabled');
  for(const [module,label] of [['monitor','监控'],['steamDecky','Decky']]){assert.equal(receipt.modules[module].state,'disabled',module+' OFF must not become active');assert(!receipt.applied.includes(label));}
  assert(!receipt.applied.includes('全局手柄与陀螺仪'));assert(!receipt.applied.includes('掌机音质优化'));assert(!receipt.applied.includes('小黄鸭联动'));
  assert(!p.calls.some(row=>row.op==='ipc.fxsound.setEnabled'||row.op==='app.launch'));
  const result={schema:1,boot:'b',mode:id,sourceRevision:0,revision:1,status:'applied',applied:receipt.applied,skipped:[],pending:[],modules:receipt.modules};
  assert.deepEqual(m.normalizeBootStartupResult(result,'b').modules,receipt.modules);
  assert.equal(m.normalizeBootStartupResult({...result,modules:{monitor:{state:'fabricated-ready'}}},'b'),undefined);
  assert.equal(m.normalizeBootStartupResult({...result,modules:{monitor:{state:'active',requested:[]}}},'b'),undefined);
  assert.equal(receipt.modules.fan,undefined);assert.equal(p.state.fanIntent,true,'Mode disabled the common live fan session');
  rows.push({mode:id,modules:m.BOOT_MODE_MODULES.length,inputAndGyro:'saved',offLaunches:'disabled',offSoftwareLaunches:0});
 }
 return rows;
});
await test('Decky intent survives saves while legacy frame grants are retired in every mode',async ready=>{
 await ready();
 for(const id of m.BOOT_MODE_IDS)for(const choice of [false,true,null]){
  p.reset();
  p.hooks.deckyGet=async()=>({enabled:choice!==true,phase:choice===true?'off':'loader-started'});
  const doc=await fresh();
  doc.global.steamDecky.enabled=choice===null;
  doc.global.frameGeneration.enabled=choice===null;
  stored(doc);
  const source=(await b.loadBootModes({overviewOnly:true})).document;
  const draft=structuredClone(source);
  const layer=id==='global'?draft.global:draft.scenes[id].overrides;
  layer.steamDecky={enabled:choice};
  layer.frameGeneration={enabled:choice};
  await b.saveBootModes(draft,source.revision,undefined,source);
  const reopened=(await b.loadBootModes({overviewOnly:true})).document;
  const resolved=m.resolveBootMode(reopened,id);
  assert.equal(resolved.steamDecky.enabled,choice);
  assert.equal(resolved.frameGeneration.enabled,false);
  for(const scene of Object.values(reopened.scenes))assert.equal(scene.overrides.frameGeneration,undefined);
  assert.equal(p.calls.filter(c=>c.op==='decky.set'||c.op==='app.launch').length,0);
  const {receipt}=await startMode(id,reopened);
  assert.deepEqual(p.calls.filter(c=>c.op==='decky.set').map(c=>c.value),choice===null?[]:[choice]);
  assert.equal(p.calls.filter(c=>c.op==='app.launch'&&c.value.path.endsWith('LosslessScaling.exe')).length,0);
  assert.equal(receipt.modules.steamDecky.state==='skipped',choice===null);
  assert.equal(p.settings.extensions.bootModes.activeSnapshot.steamDecky.enabled,choice??true);
  assert.equal((await b.loadBootModes({overviewOnly:true})).document.activeSnapshot.steamDecky.enabled,choice??true);
  assert.equal(receipt.modules.frameGeneration.state,'disabled');
 }
 let connections=0;
 for(const id of m.BOOT_MODE_IDS)for(const same of [false,true])
 for(const phase of ['failed','unavailable','waiting-steam','recovering','manual-required','connected','disconnected','power-pending']){
  p.reset();
  const state={enabled:true,phase:['failed','unavailable','waiting-steam'].includes(phase)?phase:'loader-started',
   mirrorConnected:phase!=='disconnected',powerReady:phase!=='power-pending',
   recovery:{phase:['recovering','manual-required'].includes(phase)?phase:'idle'}};
  p.hooks.deckyGet=()=>same?state:{enabled:false,phase:'disabled'};
  p.hooks.deckySet=()=>state;
  const doc=await fresh();
  doc.global.steamDecky.enabled=true;
  for(const scene of Object.values(doc.scenes))delete scene.overrides.steamDecky;
  stored(doc);
  const {receipt}=await startMode(id,doc);
  const expected=phase==='connected'?(same?'unchanged':'active'):phase==='failed'?'failed':'waiting';
  assert.equal(receipt.modules.steamDecky.state,expected,id+' '+phase);
  assert.equal(receipt.pending.some(line=>line.startsWith('Decky：')),phase!=='connected');
  assert.equal(receipt.applied.includes('Decky'),expected==='active');
  assert.equal(p.calls.filter(c=>c.op==='decky.set').length,Number(!same));
  assert.equal(p.settings.extensions.bootModes.global.steamDecky.enabled,true);
  assert.equal(p.settings.extensions.bootModes.activeSnapshot.steamDecky.enabled,true,id+' '+phase+' confirmed switch');
  connections++;
 }
 let rejected=0;
 for(const id of m.BOOT_MODE_IDS)for(const enabled of [true,false])for(const failure of ['mismatch','lost']){
  p.reset();
  p.hooks.deckyGet=()=>({enabled:!enabled,phase:enabled?'disabled':'loader-started'});
  p.hooks.deckySet=()=>{
   if(failure==='lost')throw Error('fixture missing switch receipt');
   return {enabled:!enabled,phase:'failed'};
  };
  const doc=await fresh();
  doc.global.steamDecky.enabled=enabled;
  for(const scene of Object.values(doc.scenes))delete scene.overrides.steamDecky;
  stored(doc);
  const {receipt}=await startMode(id,doc);
  assert.equal(receipt.modules.steamDecky.state,'failed');
  assert.equal(p.settings.extensions.bootModes.activeSnapshot.steamDecky.enabled,!enabled);
  assert.equal(p.settings.extensions.bootModes.global.steamDecky.enabled,enabled);
  assert.equal(p.calls.filter(c=>c.op==='decky.set').length,1);
  rejected++;
 }
 return {combinations:12,connections,rejected};
});
await test('unset Decky and frame generation report missing preset choices',async()=>{
 for(const id of m.BOOT_MODE_IDS){
  p.reset();
  p.hooks.deckyGet=async()=>({enabled:true,phase:'loader-started',mirrorConnected:true,powerReady:true});
  const doc=await fresh();
  for(const scene of Object.values(doc.scenes)){
   delete scene.overrides.steamDecky;
   delete scene.overrides.frameGeneration;
  }
  doc.global.steamDecky.enabled=null;
  doc.global.frameGeneration.enabled=null;
  stored(doc);
  const {receipt}=await startMode(id,doc);
  assert.equal(receipt.modules.steamDecky.state,'skipped',id);
  assert.equal(receipt.modules.frameGeneration.state,'disabled',id);
  assert.equal(receipt.modules.steamDecky.detail,'预设选择尚未确认',id);
  assert(receipt.skipped.includes('Decky：预设选择尚未确认'),id);
  assert(!receipt.skipped.some(item=>item.includes('小黄鸭')),id);
  assert(!p.calls.some(row=>row.op==='decky.set'||row.op==='app.launch'),id);
 }
});
await test('an appearance edit resolves inherited HUD timing at commit without overwriting explicit choices',async()=>{
 const rows=[];
 for(const explicit of [false,true]){
  const a=await runtimeBundle(out),q=a.ports;
  const doc=await fresh();
  doc.global.monitor.preferences={ymccTemplate:'A',ymcc:{scale:.75},...(explicit?{ymccVisibility:'always'}:{})};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.settings.rtss.monitorOutput={ymccVisibility:'game-running'};
  const {document,baseline}=await a.boot.loadBootModes({editorOnly:true});
  const draft=structuredClone(document);
  const timing=baseline.monitor.preferences.ymccVisibility;
  assert.equal(timing,explicit?'always':'game-running');
  draft.global.monitor.preferences={ymccTemplate:'B',ymccVisibility:timing,ymcc:{visibility:timing,scale:1.25}};
  q.settings.rtss.monitorOutput.ymccVisibility='game-focused';
  const saved=await a.boot.saveBootModes(draft,document.revision,undefined,document);
  const prefs=saved.global.monitor.preferences,expected=explicit?'always':'game-focused';
  assert.deepEqual([prefs.ymccTemplate,prefs.ymcc.scale,prefs.ymccVisibility,prefs.ymcc.visibility],['B',1.25,expected,expected]);
  assert.equal(q.settings.rtss.monitorOutput.ymccVisibility,'game-focused');
  rows.push({explicit,expected});
 }
 for(const from of ['always','game-running','game-focused'])for(const to of ['always','game-running','game-focused']){
  const a=await runtimeBundle(out),q=a.ports,doc=await fresh();
  doc.global.monitor.preferences={ymccTemplate:'A',ymcc:{scale:.75}};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.settings.rtss.monitorOutput={ymccVisibility:from};
  const {document,baseline}=await a.boot.loadBootModes({editorOnly:true});
  const draft=structuredClone(document),opening=baseline.monitor.preferences.ymccVisibility;
  assert.equal(opening,from);
  draft.global.monitor.preferences={ymccTemplate:'B',ymccVisibility:to,ymcc:{visibility:to,scale:1.25}};
  const live=from===to?(from==='always'?'game-focused':'always'):from;
  q.settings.rtss.monitorOutput.ymccVisibility=live;
  await a.boot.saveBootModes(draft,document.revision,undefined,document,opening);
  const reopened=await a.boot.loadBootModes({editorOnly:true});
  const expected=from===to?live:to;
  for(const mode of a.model.BOOT_MODE_IDS){
   const prefs=a.model.resolveBootMode(reopened.document,mode).monitor.preferences;
   assert.equal(prefs.ymccVisibility,expected,mode+': '+from+' -> '+to);
   assert.equal(prefs.ymcc.visibility,expected);
  }
  assert.equal(q.settings.rtss.monitorOutput.ymccVisibility,live);
  rows.push({from,to,live,expected});
 }
 return rows;
});
await test('legacy partial HUD mirrors keep matching bank timing below explicit global timing',async()=>{
 const {compileMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');
 const {m:owner}=await compileMonitorOwner(out,{inMemory:true});
 const rows=[];
 for(const bank of ['A','B'])for(const timing of ['game-running','game-focused']){
  const raw={enabled:true,output:'ymcc',ymccTemplate:bank,ymcc:{scale:1.25},
   ymccTemplates:{A:{visibility:timing},B:{visibility:timing}}};
  const prefs=owner.normalizeMonitorOutput(raw);
  assert.equal(prefs.ymccVisibility,timing);
  assert.equal(prefs.ymcc.scale,1.25);
  assert.equal(owner.normalizeMonitorOutput({...raw,ymccVisibility:'always'}).ymcc.visibility,'always');
  const settings={rtss:{monitorOutput:raw},extensions:{bootModes:{schema:1,global:{monitor:{preferences:{ymccVisibility:'always'}}}}}};
  assert.equal(owner.normalizeMonitorOutput(owner.effectiveMonitorOutput(settings)).ymccVisibility,'always');
  raw.ymccTemplates.B.visibility='always';
  assert.equal(owner.normalizeMonitorOutput(raw).ymccVisibility,'always');
  rows.push({bank,timing});
 }
 return rows;
});
await test('legacy HUD without a bank selector keeps independent A and B appearance after a scene edit',async ready=>{
 const {compileMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const rows=[];
 const {m:owner}=await compileMonitorOwner(null,{inMemory:true})
 const compiled=await compileSettingsConsumer(process.cwd())
 for(const selector of ['A','B','legacy'])
 for(const scene of ['steam','xbox','xbox-steam'])for(const bank of ['A','B'])for(const shape of ['banks','flat','both','empty','timing-only','timing-lock','lock-only']){
  const controlsOnly=['timing-only','timing-lock','lock-only'].includes(shape)
  const active=selector==='legacy'?'B':selector
  const live=owner.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:bank,ymcc:{scale:.65},ymccVisibility:'game-running'})
  const doc=m.createBootModeDocument(await b.captureBootModeSnapshot())
  const global=doc.global.monitor.preferences=owner.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:active,ymcc:{scale:1.25,font:'mono',textScale:1.3},ymccVisibility:'game-focused'})
  if(selector==='legacy')delete global.ymccTemplate
  if(shape==='banks'||shape==='empty')delete global.ymcc
  if(controlsOnly){
   global.ymcc=shape==='lock-only'?{dragLocked:true}:{visibility:'game-focused'}
   if(shape==='timing-lock')global.ymcc.dragLocked=true
   if(shape!=='lock-only')delete global.ymccVisibility
   const restored=owner.normalizeMonitorOutput(global)
   assert.equal(restored.ymcc.scale,1.25,selector+' '+shape+' mirror hid the selected template')
   for(const controls of [{language:'ja'},{...global.ymcc,language:'zh-CN'}]){
    const legacy={...global,ymcc:controls,ymccVisibility:'game-running'}
    delete legacy.ymccLanguage
    const recovered=owner.normalizeMonitorOutput(legacy)
    assert.equal(recovered.ymcc.scale,1.25,selector+' language mirror hid the selected template')
    assert.equal(recovered.ymcc.font,'mono')
    assert.equal(recovered.ymcc.language,controls.language)
    assert.equal(recovered.ymcc.visibility,'game-running')
    const explicitLanguage=owner.normalizeMonitorOutput({...legacy,ymccLanguage:'en',ymcc:{...controls,scale:.85}})
    assert.equal(explicitLanguage.ymcc.language,'en')
    assert.equal(explicitLanguage.ymcc.scale,.85)
   }
   if(shape!=='timing-only')assert.equal(restored.ymcc.dragLocked,true)
   assert.equal(restored.ymcc.font,'mono')
   assert.equal(restored.ymccVisibility,'game-focused')
   const explicit=owner.normalizeMonitorOutput({...global,ymccVisibility:'game-running',ymcc:{visibility:'always',scale:.85}})
   assert.equal(explicit.ymcc.scale,.85,'real appearance must not be replaced by a legacy bank')
   assert.equal(explicit.ymccVisibility,'game-running','explicit shared timing must win')
  }
  if(shape==='flat'||shape==='empty')delete global.ymccTemplates
  doc.current=scene
  doc.scenes[scene].overrides.monitor={preferences:{ymccTemplate:bank,ymcc:{scale:.65}}}
  if(controlsOnly){
   const preview=owner.normalizeMonitorOutput(m.resolveBootMode(doc,scene).monitor.preferences)
   assert.equal(preview.ymcc.scale,.65)
   assert.equal(preview.ymcc.font,global.ymccTemplates[bank].font,'scene must inherit the selected bank font')
   assert.equal(preview.ymccVisibility,'game-focused')
   if(active!==bank){
    const back=owner.switchMonitorHudTemplate(preview,active,8)
    assert.equal(back.ymcc.dragLocked,shape!=='timing-only',[selector,scene,bank,shape,'lost global lock on return'].join('/'))
    assert.equal(back.ymccVisibility,'game-focused')
    assert.equal(back.ymcc.scale,1.25)
    const edited=structuredClone(doc)
    edited.scenes[scene].overrides.monitor.preferences.ymccTemplates={[active]:{scale:1.45,dragLocked:false}}
    const editedBack=owner.switchMonitorHudTemplate(m.resolveBootMode(edited,scene).monitor.preferences,active,9)
    assert.equal(editedBack.ymcc.dragLocked,false,'explicit scene lock overrides prior mirror')
    assert.equal(editedBack.ymcc.scale,1.45)
    if(shape==='timing-lock'){
     const old=edited.global.monitor.preferences
     old.ymcc.dragLocked=false
     old.ymccTemplates[active].dragLocked=true
     const patch=edited.scenes[scene].overrides.monitor.preferences.ymccTemplates[active]
     delete patch.dragLocked
     const saved=structuredClone(edited)
     const resolved=owner.switchMonitorHudTemplate(m.resolveBootMode(edited,scene).monitor.preferences,active,10)
     assert.equal(resolved.ymcc.dragLocked,false,'legacy bank revived a retired drag lock')
     assert.equal(resolved.ymcc.scale,1.45)
     assert.deepEqual(edited,saved,'preview mutated a stored override')
     patch.dragLocked=true
     const locked=owner.switchMonitorHudTemplate(m.resolveBootMode(edited,scene).monitor.preferences,active,11)
     assert.equal(locked.ymcc.dragLocked,true,'explicit scene lock was ignored')
     // A genuine partial appearance is not a controls-only mirror. Preserve
     // the existing inactive bank rather than replacing it with that fragment.
     old.ymcc={scale:.8}
     const savedBank=owner.switchMonitorHudTemplate(m.resolveBootMode(edited,scene).monitor.preferences,active,12)
     assert.equal(savedBank.ymcc.font,'mono','partial mirror erased the saved inactive bank')
     assert.equal(savedBank.ymcc.scale,1.45)
    }
   }
  }
  const mem=createSettingsFixture(compiled,{extensions:{bootModes:doc},rtss:{monitorOutput:live}},undefined,{
   monitorEditorReply:({path,content})=>{mem.seed(path,content);return {ok:true,content,stamp:content}}
  })
  await mem.repo.loadSettings()
  owner.state.editorWrite=mem.repo.updateMonitorEditorWithReceipt
  const before=owner.normalizeMonitorOutput(global)
  const change={context:owner.monitorEditorContext(live),matches:p=>p.ymcc.scale===1.5,update:p=>{p.ymcc.scale=1.5}}
  const saved=await owner.monitor.saveMonitorEditorChanges(new Map([['scale',change]]))
  const fresh=createSettingsFixture(compiled,mem.text())
  const reopened=structuredClone((await fresh.repo.loadSettings()).extensions.bootModes)
  assert.deepEqual(reopened.scenes,doc.scenes)
  const next=reopened.global.monitor.preferences
  const after=owner.normalizeMonitorOutput(next)
  const key=[selector,scene,bank,shape].join('/')
  assert.equal(saved.saved.ymcc.scale,1.5,key)
  assert.equal(after.ymccTemplate,active,key)
  assert.equal(after.ymccVisibility,'game-focused',key)
  assert.equal(after.ymcc.scale,bank===active?1.5:before.ymcc.scale,key)
  for(const id of ['A','B']){
   const expected=structuredClone(before.ymccTemplates[id])
   if(id===bank)expected.scale=1.5
   assert.deepEqual(structuredClone(after.ymccTemplates[id]),expected,key+'/'+id)
  }
  for(const id of m.BOOT_MODE_IDS){
   const a=await runtimeBundle(out),q=a.ports
   await ready(a)
   q.settings.extensions.bootModes={...structuredClone(reopened),boot:id,bootEnabled:true}
   q.settings.rtss.monitorOutput=structuredClone(saved.saved)
   q.state.monitor=structuredClone(live)
   try{
    await a.boot.restoreSelectedBootMode()
    const applied=q.calls.findLast(c=>c.op==='monitor.apply')?.value
    assert(applied,key+'/'+id)
    assert.equal(applied.ymccVisibility,'game-focused',key+'/'+id)
    assert.equal(applied.ymccTemplate,id===scene?bank:active,key+'/'+id)
    assert.equal(applied.ymcc.scale,id===scene ? .65 : after.ymcc.scale,key+'/'+id)
    if(controlsOnly)assert.equal(applied.ymcc.font,after.ymccTemplates[id===scene?bank:active].font,key+'/'+id+'/font')
    if(id!==scene){
     assert.equal(applied.ymcc.dataPreset,after.ymcc.dataPreset,key+'/'+id+'/preset')
     assert.deepEqual(structuredClone(applied.ymcc.fields),structuredClone(after.ymcc.fields),key+'/'+id+'/fields')
    }
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  }
  for(const [i,selected] of (bank==='A'?['B','A','B']:['A','B']).entries()){
   assert(await owner.monitor.saveMonitorHudTemplate(selected,100+i,()=>true),key)
   const round=createSettingsFixture(compiled,mem.text())
   const persisted=(await round.repo.loadSettings()).extensions.bootModes
   assert.deepEqual(structuredClone(persisted.scenes),doc.scenes,key)
   const hud=owner.normalizeMonitorOutput(persisted.global.monitor.preferences)
   assert.equal(hud.ymccTemplate,selected,key)
   assert.equal(hud.ymccVisibility,'game-focused',key)
   for(const id of ['A','B'])for(const field of ['scale','textScale','font','layout','dataPreset']){
    assert.equal(hud.ymccTemplates[id][field],after.ymccTemplates[id][field],key+'/'+selected+'/'+id+'/'+field)
   }
   assert.deepEqual(structuredClone(hud.ymcc.fields),structuredClone(after.ymccTemplates[selected].fields),key+'/'+selected+'/fields')
  }
  rows.push(key)
 }
 return rows
});
await test('explicit HUD enable restores the chosen timing instead of the dormant global value',async()=>{
 const {compileMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const {m:owner}=await compileMonitorOwner(null,{inMemory:true});
 const compiled=await compileSettingsConsumer(process.cwd());
 const require=createRequire(import.meta.url),ts=require('typescript');
 const vue=fs.readFileSync('src/components/MonitorOutputSettings.vue','utf8');
 const source=vue.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1];
 const ast=ts.createSourceFile('editor.ts',source,ts.ScriptTarget.Latest,true);
 const methods=ast.statements.filter(fn=>ts.isFunctionDeclaration(fn)&&['saveSelection','applyOutputChoice','chooseVisibility','commitMaster'].includes(fn.name?.text));
 assert.equal(methods.length,4);
 const js=require('esbuild').transformSync(methods.map(fn=>fn.getText(ast)).join('\n'),{loader:'ts'}).code;
 const rows=[];
 for(const bank of ['A','B'])for(const mode of ['game-running','game-focused','always','master','off'])for(const shape of ['current','banks','flat']){
  const timing=mode==='always'?'game-focused':'always';
  const liveTiming=['master','off'].includes(mode)?'game-running':mode;
  const live=owner.normalizeMonitorOutput({enabled:mode==='off',output:'ymcc',ymccTemplate:bank,ymcc:{scale:.65},ymccVisibility:liveTiming});
  const doc=m.createBootModeDocument(await b.captureBootModeSnapshot());
  const target=bank==='A'?'B':'A';
  doc.global.monitor.preferences=owner.normalizeMonitorOutput({enabled:mode==='off',output:'ymcc',ymccTemplate:target,ymcc:{scale:1.25},ymccVisibility:timing});
  if(shape==='banks'){
   const global=doc.global.monitor.preferences;
   delete global.ymcc;
   for(const key of ['A','B'])global.ymccTemplates[key].visibility='always';
  }
  if(shape==='flat')delete doc.global.monitor.preferences.ymccVisibility;
  doc.current='steam';
  doc.scenes.steam.overrides.monitor={preferences:{ymccTemplate:bank,ymcc:{scale:.65}}};
  const memory=createSettingsFixture(compiled,{extensions:{bootModes:doc},rtss:{monitorOutput:live,osdBlocked:false}},undefined,{
   monitorEditorReply:({path,content})=>{memory.seed(path,content);return {ok:true,content,stamp:content}}
  });
  await memory.repo.loadSettings();
  owner.state.editorWrite=memory.repo.updateMonitorEditorWithReceipt;
  let accepted=0,saved;
  const ctx={prefs:structuredClone(live),osdBlockPreference:{value:false},active:true,feedbackEpoch:1,readEpoch:0,outputChoiceWork:undefined,
   loading:{value:false},busy:{value:false},failed:{value:false},templateControlsDisabled:{value:false},outputChoiceBusy:{},status:{},
   monitorEditorContext:owner.monitorEditorContext,saveMonitorEditorChanges:owner.monitor.saveMonitorEditorChanges,
   HUD_VISIBILITIES:owner.HUD_VISIBILITIES,
   liveEdits:{flush:async()=>{}},captureEditorOwner:()=>({current:()=>true}),nextTick:async()=>{},
   monitorMasterChange:owner.monitorMasterChange,
   adoptSaved:p=>Object.assign(ctx.prefs,p),applyMonitorOutput:async p=>{saved=p},accept:()=>accepted++,mode};
  ctx.MonitorVisibilityChanged=owner.MonitorVisibilityChanged;
  if(shape==='current' && (mode==='game-focused'||mode==='off')){
   const stale={...ctx,prefs:owner.normalizeMonitorOutput({...live,ymccVisibility:'always'}),
    failed:{value:false},status:{},refreshPending:false};
   const before=memory.text();
   await vm.runInNewContext(js+"\nchooseVisibility(mode,accept)",stale);
   assert.equal(stale.refreshPending,true,'a stale dropdown must request a fresh read');
   assert.equal(accepted,0);assert.equal(saved,undefined);
   assert.equal(memory.text(),before);
   assert.equal(memory.state.calls.filter(c=>c.cmd==='settings.monitorEditor.write').length,0);
  }
  await vm.runInNewContext(js+"\nmode==='master'?commitMaster(true,accept):chooseVisibility(mode,accept)",ctx);
  assert.equal(accepted,1,String(ctx.status.value));
  assert.equal(ctx.osdBlockPreference.value,true,bank+'/'+mode+' master transition re-arms external OSD block');
  assert.equal(JSON.parse(memory.text()).rtss.osdBlocked,true,bank+'/'+mode+' persisted external OSD block');
  assert.equal(memory.state.calls.filter(c=>c.cmd==='settings.monitorEditor.write').length,1);
  const reopened=createSettingsFixture(compiled,memory.text());
  const stored=structuredClone((await reopened.repo.loadSettings()).extensions.bootModes);
  assert.deepEqual(stored.scenes,doc.scenes);
  const global=stored.global.monitor.preferences;
  const expected=['master','off'].includes(mode)?timing:mode;
  if(shape==='flat'&&['master','off'].includes(mode))assert.equal(global.ymccVisibility,undefined,'no migration on master toggle');
  else assert.equal(global.ymccVisibility,expected,bank+'/'+mode+' persisted timing');
  if(shape==='banks')assert.equal(global.ymcc,undefined,'a partial mirror would hide the global bank');
  else assert.equal(global.ymcc.visibility,expected);
  assert.equal(global.ymccTemplate,target);
  assert.equal(owner.normalizeMonitorOutput(global).ymcc.scale,1.25);
  for(const template of ['A','B'])assert(!Object.hasOwn(global.ymccTemplates[template],'visibility'));
  for(const id of m.BOOT_MODE_IDS){
   const a=await runtimeBundle(out),q=a.ports;
   q.settings.extensions.bootModes={...structuredClone(stored),boot:id,bootEnabled:true};
   q.settings.rtss.monitorOutput=structuredClone(saved);
   q.state.monitor=structuredClone(live);
   try{
    await a.boot.restoreSelectedBootMode();
    const applied=q.calls.findLast(c=>c.op==='monitor.apply')?.value;
    const key=[bank,mode,shape,id].join('/');
    assert(applied,key+' missing dispatch');
    assert.equal(applied.enabled,mode!=='off',key);
    assert.equal(applied.ymccVisibility,expected,key);
    assert.equal(applied.ymcc.visibility,expected,key);
    rows.push(key);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  }
 }
 return rows;
});
await test('ordinary CPU alert edits preserve their full choice across all boot modes',async()=>{
 const {compileMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const {m:owner}=await compileMonitorOwner(null,{inMemory:true});
 const compiled=await compileSettingsConsumer(process.cwd());
 const rows=[];
 for(const [field,action] of [['cpuThrottleAlert','cpuThrottleAlert'],['cpuThrottleAlert','throttle'],
   ['cpuTemperatureAlert','cpuTemperatureAlert'],['cpuTemperatureAlert','temperature']])
 for(const edge of ['muted','popup','disable','template']){
  const heat=field==='cpuTemperatureAlert',enable=edge!=='disable';
  if(edge==='template'&&!heat)continue;
  const live=owner.normalizeMonitorOutput({enabled:true,ymccTemplate:'A',ymcc:{scale:.65},ymccVisibility:'game-focused',
   popupEnabled:edge!=='muted',cpuThrottleAlert:edge!=='popup',cpuTemperatureAlert:edge!=='popup',cpuTemperatureLimit:95});
  const doc=m.createBootModeDocument(await b.captureBootModeSnapshot());
  doc.global.monitor.preferences=owner.normalizeMonitorOutput({enabled:true,ymccTemplate:'A',ymcc:{scale:1.25},
   popupEnabled:false,cpuThrottleAlert:false,cpuTemperatureAlert:false,cpuTemperatureLimit:80,ymccVisibility:'game-running'});
  const memory=createSettingsFixture(compiled,{extensions:{bootModes:doc},rtss:{monitorOutput:live}},undefined,{
   monitorEditorReply:({path,content})=>{
    memory.seed(path,content);
    return {ok:true,content,stamp:content};
   }});
  await memory.repo.loadSettings();
  owner.state.editorWrite=memory.repo.updateMonitorEditorWithReceipt;
  const context=owner.monitorEditorContext(live),changes=new Map();
  if(edge==='template')changes.set('template',{context,matches:p=>p.ymccTemplate==='B',update:p=>Object.assign(p,owner.switchMonitorHudTemplate(p,'B',3))});
  const limit=edge==='template'?100:95;
  changes.set(action,{context,update:p=>owner.setCpuAlert(p,field,enable,heat&&enable?limit:undefined),
   matches:p=>p[field]===enable&&(!enable||p.popupEnabled&&(!heat||p.cpuTemperatureLimit===limit))});
  const {saved}=await owner.monitor.saveMonitorEditorChanges(changes);
  assert.equal(saved[field],enable);
  const writes=memory.state.calls.filter(c=>c.cmd==='settings.monitorEditor.write');
  assert.equal(writes.length,1);
  const stored=JSON.parse(writes[0].args.content).extensions.bootModes;
  const reopened=createSettingsFixture(compiled,memory.document());
  assert.deepEqual((await reopened.repo.loadSettings()).extensions.bootModes,stored);
  for(const id of m.BOOT_MODE_IDS){
   const prefs=m.resolveBootMode(stored,id).monitor.preferences;
   const key=[action,edge,id].join('/');
   assert.equal(prefs[field],enable,key+' child');
   assert.equal(prefs.popupEnabled,enable,key+' popup');
   assert.equal(prefs.cpuTemperatureLimit,heat&&enable?limit:80,key+' threshold');
   assert.equal(prefs[heat?'cpuThrottleAlert':'cpuTemperatureAlert'],false,key+' sibling');
   assert.equal(prefs.ymccVisibility,'game-running');
   if(edge!=='template')assert.equal(prefs.ymcc.scale,1.25);
   const a=await runtimeBundle(out),q=a.ports;
   q.settings.extensions.bootModes={...structuredClone(stored),boot:id,bootEnabled:true};
   q.settings.rtss.monitorOutput=structuredClone(saved);
   q.state.monitor=structuredClone(live);
   try{
    await a.boot.restoreSelectedBootMode();
    const applied=q.calls.findLast(c=>c.op==='monitor.apply')?.value;
    assert(applied,key+' missing startup dispatch');
    for(const alert of m.sharedMonitorAlerts)assert.equal(applied[alert],prefs[alert],key+' '+alert);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
   rows.push(key);
  }
 }
 return rows;
});
await test('startup applies the monitor owner selection and matches its durable receipt in every mode',async()=>{
 const {compileMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');
 const {m:owner}=await compileMonitorOwner(out,{inMemory:true}),rows=[];
 for(const id of ['xbox','steam','xbox-steam'])for(const patch of [{x:.9,revision:30},{y:.8,revision:30},{x:.5,y:.6},{x:2,y:.5,revision:30},{x:.9,y:.8,revision:30}]){
  const a=await runtimeBundle(out),q=a.ports;
  const global={x:.2,y:.3,revision:5},expected=patch.x===.9&&patch.y===.8?patch:global;
  const live=owner.normalizeMonitorOutput({enabled:false,gamepadStatusPosition:global});
  q.state.monitor=structuredClone(live);q.settings.rtss.monitorOutput=structuredClone(live);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;
  doc.global.monitor.preferences={enabled:true,gamepadStatusEnabled:true,gamepadStatusPosition:global};
  doc.scenes[id].overrides.monitor={preferences:{gamepadStatusPosition:patch}};
  q.settings.extensions.bootModes=structuredClone(doc);
  const {document,baseline}=await a.boot.loadBootModes({editorOnly:true});
  const prefs=a.model.previewBootMode(document,id,baseline).monitor.preferences;
  assert.deepEqual(prefs.gamepadStatusPosition,expected,id+' invalid mapping position must not borrow another axis');
  q.hooks.monitorWriter=async(value,options,power)=>{
   owner.state.settings=structuredClone(q.settings);
   return owner.monitor.saveMonitorOutputPreferences(value,options,power);
  };
  await a.boot.restoreSelectedBootMode();
  assert.deepEqual(q.calls.findLast(c=>c.op==='monitor.apply').value.gamepadStatusPosition,expected);
  assert.deepEqual(q.settings.extensions.bootModes.activeSnapshot.monitor.preferences.gamepadStatusPosition,expected);
  assert.deepEqual(q.settings.extensions.bootModes.scenes[id].overrides.monitor.preferences.gamepadStatusPosition,patch);
 }
 for(const kind of ['gamepad','hud'])for(const bank of ['A','B'])for(const axis of ['x','y']){
  const a=await runtimeBundle(out),q=a.ports;
  const make=(x,y,revision,scale)=>owner.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:bank,
   gamepadStatusEnabled:true,gamepadStatusPosition:{x,y,revision},ymcc:{dragX:x,dragY:y,dragRevision:revision,scale}});
  const live=make(.2,.3,5,.8),global=make(.6,.7,2,1.2);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.global.monitor.preferences=structuredClone(global);
  const before={extensions:{bootModes:doc},rtss:{monitorOutput:live}},next=structuredClone(before);
  owner.state.editorWrite=(mutate,select,confirm,power,project)=>{
   mutate(next);
   owner.rememberOrdinaryBootPreferences(before,next,{},undefined,project);
   const value=select(next);assert(confirm(value));return value;
  };
  const x=axis==='x'?.9:.2,y=axis==='y'?.1:.3;
  if(kind==='gamepad')await owner.monitor.saveMonitorGamepadStatusPlacement({x,y,revision:6},5,()=>true,
    {powerScope:[2,0,0],powerPublicationRevision:1});
  else await owner.monitor.saveMonitorHudPlacement({dragX:x,dragY:y,dragLocked:false,dragRevision:6},live.ymcc,()=>true);
  const saved=next.extensions.bootModes.global.monitor.preferences;
  assert.equal(saved.ymcc.scale,1.2);
  assert.deepEqual(saved.gamepadStatusPosition,kind==='gamepad'?{x,y,revision:6}:global.gamepadStatusPosition,kind+' '+bank+' '+axis);
  for(const view of [saved.ymcc,saved.ymccTemplates[bank]])
   assert.deepEqual([view.dragX,view.dragY,view.dragRevision],kind==='hud'?[x,y,6]:[.6,.7,2],kind+' '+bank+' '+axis);
  assert.equal(next.extensions.bootModes.revision,doc.revision+1);
 }
 for(const id of ['xbox','steam','xbox-steam'])for(const to of ['A','B'])for(const how of ['same','switch','newer','scale','bank-only','flat-only','both-layers','half-drag']){
  const a=await runtimeBundle(out),q=a.ports;
  const from=['switch','newer','scale'].includes(how)?(to==='A'?'B':'A'):to;
  const drag={position:2,scale:.75,dragX:.25,dragY:.35,dragRevision:3,
   alternateStyle:{layout:'steamOs',position:5,dragX:.3,dragY:.6,dragLocked:true},
   thirdStyle:{layout:'rtssClassic',position:2,dragX:.4,dragY:.7,dragLocked:false}};
  const base=owner.normalizeMonitorOutput({enabled:true,ymccTemplate:from,ymccTemplateRevision:5,
    ymccVisibility:'game-running',ymcc:drag,ymccTemplates:{[to]:drag}});
  const live=owner.normalizeMonitorOutput({enabled:false,ymccTemplate:to,ymccTemplateRevision:6,
    ymcc:{...drag,...(how==='newer'?{dragX:.8,dragY:.9,dragRevision:11}:{})}});
  q.state.monitor=structuredClone(live);q.settings.rtss.monitorOutput=structuredClone(live);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;doc.global.monitor.preferences=structuredClone(base);
  const scaleOnly=['scale','flat-only','half-drag'].includes(how);
  const edited=scaleOnly?{scale:1.1}:{position:4,dragRevision:9};
  edited.alternateStyle={layout:'steamOs',position:3,dragLocked:false};
  edited.thirdStyle=how==='half-drag'?{dragX:.95}:{scale:1.4};
  if(how==='switch'){
   edited.alternateStyle={layout:'rtssClassic',scale:1.4};
   edited.thirdStyle={layout:'steamOs',scale:.9};
  }
  if(how==='bank-only')edited.alternateStyle={layout:'steamOs',dragX:.1,dragY:.2};
  const scene={ymccTemplate:to,ymccTemplateRevision:8,ymcc:edited,ymccTemplates:{[to]:edited}};
  if(how==='bank-only')delete scene.ymcc;
  if(how==='flat-only'){delete base.ymcc;delete scene.ymccTemplates;doc.global.monitor.preferences=structuredClone(base);}
  if(how==='both-layers'){scene.ymcc={scale:1.2};scene.ymccTemplates[to].scale=.9;}
  if(how==='half-drag')edited.dragX=.95;
  doc.scenes[id].overrides.monitor={preferences:scene};
  q.settings.extensions.bootModes=structuredClone(doc);
  const check=(p,stage)=>{
   const expected=scaleOnly?[.25,.35]:how==='newer'&&stage!=='preview'?[.8,.9]:[undefined,undefined];
   assert.deepEqual([p.ymcc.dragX,p.ymcc.dragY],expected,[id,to,how,stage].join('/'));
   assert.equal(p.ymcc.position,scaleOnly?2:4);
   assert.equal(p.ymccVisibility,'game-running');
   assert.equal(p.ymcc.scale,scaleOnly?1.1:how==='both-layers'?1.2:.75);
   for(const style of ['steamOs','retro']){
    const restored=structuredClone(p);
    owner.selectMonitorStyle(restored,style);
    const s=restored.ymcc;
    const steam=how==='switch'?[5,.3,.6,true]:how==='bank-only'?[5,.1,.2,true]:[3,undefined,undefined,false];
    assert.deepEqual([s.position,s.dragX,s.dragY,s.dragLocked],style==='steamOs'?steam:[2,.4,.7,false],
      [id,to,how,stage,style].join('/'));
    assert.equal(restored.ymccVisibility,'game-running');
   }
  };
  const context=await a.boot.loadBootModes({editorOnly:true});
  check(owner.normalizeMonitorOutput(a.model.previewBootMode(context.document,id,context.baseline).monitor.preferences),'preview');
  q.hooks.monitorWriter=async(value,options,power)=>{
   owner.state.settings=structuredClone(q.settings);
   return owner.monitor.saveMonitorOutputPreferences(value,options,power);
  };
  await a.boot.restoreSelectedBootMode();
  check(q.calls.findLast(c=>c.op==='monitor.apply').value,'dispatch');
  check(q.settings.extensions.bootModes.activeSnapshot.monitor.preferences,'snapshot');
  assert.deepEqual(q.settings.extensions.bootModes.global.monitor.preferences,base);
  assert.deepEqual(q.settings.extensions.bootModes.scenes[id].overrides.monitor.preferences,scene);
 }
 for(const id of ['xbox','steam','xbox-steam'])for(const from of ['A','B'])for(const layer of ['selection','bank','flat','legacy']){
  const a=await runtimeBundle(out),q=a.ports,to=from==='A'?'B':'A';
  const live=owner.normalizeMonitorOutput({enabled:false,ymccTemplate:from,ymccTemplateRevision:2});
  q.settings.rtss.monitorOutput=structuredClone(live);q.state.monitor=structuredClone(live);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;
  const base=owner.normalizeMonitorOutput({enabled:true,ymccTemplate:from,ymccTemplateRevision:5,
   ymccVisibility:'game-focused',ymcc:{scale:.7,position:2,dragX:.2,dragY:.3},
   ymccTemplates:{[to]:{scale:1.3,position:4}}});
  const originalBank=structuredClone(base.ymccTemplates[from]);
  if(layer==='legacy')delete base.ymccTemplates[from];
  doc.global.monitor.preferences=structuredClone(base);
  const partial={ymccTemplate:to,ymccTemplateRevision:8,ymccVisibility:'always'};
  if(layer==='bank')partial.ymccTemplates={[to]:{scale:1.1}};
  if(layer==='flat')partial.ymcc={scale:1.2};
  doc.scenes[id].overrides.monitor={preferences:structuredClone(partial)};
  q.settings.extensions.bootModes=structuredClone(doc);
  const check=(prefs,stage)=>{
   const key=[id,from,to,layer,stage].join('/');
   assert.equal(prefs.ymccTemplate,to,key);
   assert.equal(prefs.ymcc.scale,layer==='flat'?1.2:layer==='bank'?1.1:1.3,key+' wrong template scale');
   assert.equal(prefs.ymcc.position,4,key+' wrong template position');
   assert.equal(prefs.ymcc.dragX,undefined,key+' inherited the other template drag');
   // The monitor writer keeps the live inactive bank; preview keeps the preset.
   assert.deepEqual(prefs.ymccTemplates[from],stage==='preview'?originalBank:live.ymccTemplates[from],key);
   assert.equal(prefs.ymccVisibility,'game-focused',key);
   assert.equal(prefs.ymcc.visibility,'game-focused',key);
  };
  const context=await a.boot.loadBootModes({editorOnly:true});
  const preview=owner.normalizeMonitorOutput(a.model.previewBootMode(context.document,id,context.baseline).monitor.preferences);
  check(preview,'preview');
  const back=owner.switchMonitorHudTemplate(preview,from,9);
  assert.equal(back.ymcc.scale,.7);
  assert.equal(back.ymcc.position,2);
  assert.equal(back.ymccVisibility,'game-focused');
  assert.equal(owner.switchMonitorHudTemplate(back,to,10).ymcc.scale,preview.ymcc.scale);
  q.hooks.monitorWriter=async(value,options,power)=>{
   owner.state.settings=structuredClone(q.settings);
   return owner.monitor.saveMonitorOutputPreferences(value,options,power);
  };
  await a.boot.restoreSelectedBootMode();
  check(q.calls.findLast(c=>c.op==='monitor.apply').value,'startup');
  check(q.settings.extensions.bootModes.activeSnapshot.monitor.preferences,'snapshot');
  assert.deepEqual(q.settings.extensions.bootModes.global.monitor.preferences,base);
  assert.deepEqual(q.settings.extensions.bootModes.scenes[id].overrides.monitor.preferences,partial);
 }
 for(const id of m.BOOT_MODE_IDS)for(const edge of ['template','reset','drag','late-ack','global-timing','missing-timing']){
  const a=await runtimeBundle(out),q=a.ports;
  const raw=owner.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:'A',ymccTemplateRevision:5,
    ymccVisibility:'game-running',ymcc:{scale:.8,dragX:.2,dragY:.3,dragRevision:1}});
  const late=edge==='late-ack'||edge==='global-timing';
  if(edge==='missing-timing'){delete raw.ymccVisibility;delete raw.ymcc.visibility;}
  const live=owner.normalizeMonitorOutput({enabled:false,output:'ymcc',ymccVisibility:edge==='missing-timing'?'game-running':'always',
    ymccTemplate:edge==='template'||late?'B':'A',ymccTemplateRevision:edge==='drag'?5:12,
    ...(edge==='reset'?{ymccTemplateResets:{A:12}}:{}),ymcc:{scale:1.5,dragX:.5,dragY:.7,dragRevision:11}});
  q.settings.rtss.monitorOutput=structuredClone(live);q.state.monitor=structuredClone(live);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;doc.global.monitor.preferences=structuredClone(raw);
  if(id!=='global')doc.scenes[id].overrides.monitor={preferences:{ymccVisibility:'always',ymcc:{visibility:'always'}}};
  q.settings.extensions.bootModes=structuredClone(doc);
  if(edge!=='missing-timing'){
   const resolved=a.model.resolveBootMode(doc,id).monitor.preferences;
   assert.equal(resolved.ymccVisibility,'game-running',id+' shared timing');
   assert.equal(resolved.ymcc.visibility,resolved.ymccVisibility,id+' display mirror must follow shared timing');
  }
  if(edge==='missing-timing'){
   const original=structuredClone(q.settings);
   for(const options of [{overviewOnly:true},{editorOnly:true}]){
    const context=await a.boot.loadBootModes(options);
    const preview=a.model.previewBootMode(context.document,id,context.baseline).monitor.preferences;
    assert.equal(preview.ymccVisibility,'game-running',id+': '+JSON.stringify(options));
    assert.equal(preview.ymcc.scale,.8);
    assert.deepEqual(context.document.global.monitor.preferences,raw);
    assert.deepEqual(q.settings,original);
   }
  }
  q.hooks.monitorWriter=async(value,options,power)=>{
   owner.state.settings=structuredClone(q.settings);
   const result=await owner.monitor.saveMonitorOutputPreferences(value,options,power);
   assert.deepEqual(owner.state.settings.rtss.monitorOutput,result);
   return result;
  };
  if(late)q.faults['monitor.pending']=1;
  const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await a.boot.restoreSelectedBootMode();
   const stored=q.settings.rtss.monitorOutput,applied=q.calls.filter(r=>r.op==='monitor.apply');
   const receipt=()=>q.settings.extensions.bootModesStartupResult.modules.monitor;
   assert.equal(applied.length,1,JSON.stringify(receipt()));
   assert.equal(stored.ymccTemplate,live.ymccTemplate);
   assert.equal(stored.ymccVisibility,'game-running',id+'/'+edge);
   assert.equal(stored.ymcc.visibility,'game-running');
   assert.equal(stored.ymcc.scale,edge==='drag'||edge==='missing-timing' ? .8 : 1.5);
   assert.equal(stored.ymcc.dragRevision,11);
   assert.deepEqual(applied[0].value,stored,id+'/'+edge+': dispatched the stale preset');
   assert.deepEqual(receipt().requested,stored);
   assert.deepEqual(q.settings.extensions.bootModes.global.monitor.preferences,raw);
   if(late){
    assert.equal(receipt().state,'waiting');
    await q.emitMonitorOutputApplied(raw,{ok:true,applied:'ymcc'});
    assert.equal(receipt().state,'waiting');
    if(edge==='global-timing'){
     // A legacy writer retained the appearance but stored timing only in global.
     const sparse=structuredClone(stored);
     delete sparse.ymccVisibility;delete sparse.ymcc.visibility;
     q.settings.rtss.monitorOutput=sparse;
     await q.emitMonitorOutputApplied({...stored,ymccVisibility:'always'},{ok:true,applied:'ymcc'});
     assert.equal(receipt().state,'waiting','a default always-visible ACK cannot confirm game-only output');
    }
    await q.emitMonitorOutputApplied(stored,{ok:true,applied:'ymcc'});
    if(edge==='global-timing')assert.equal(q.settings.rtss.monitorOutput.ymccVisibility,undefined);
   }
   assert.deepEqual(q.settings.extensions.bootModes.activeSnapshot.monitor.preferences,stored,id+' '+edge+' confirmed HUD snapshot');
   assert.equal(receipt().state,'active');
   assert.equal(q.calls.filter(r=>r.op==='monitor.apply').length,1);
   rows.push({id,edge,selected:stored.ymccTemplate,timing:stored.ymcc.visibility,receipt:receipt().state});
  }finally{stop();a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();}
 }
 return rows;
});
await test('monitor owner acknowledgement repairs matching startup evidence without replay and survives renderer restart',async()=>{
 if(process.argv.includes('--monitor-generation-native-files')){
  const {runMonitorGeneration}=await import('./boot_modes_fixture/monitorGeneration.mjs');
  return await runMonitorGeneration(out,process.argv.slice(2),{native:globalThis.__bootModeSaveNative,bootModesSource:sourceIndex<0?undefined:path.resolve(process.argv[sourceIndex+1])});
 }
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const enabled of [true,false]){
  const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;for(const scene of Object.values(doc.scenes))delete scene.overrides.monitor;
  doc.global.monitor.preferences={...doc.global.monitor.preferences,enabled,output:'ymcc',ymccEnabled:enabled,rtssEnabled:false};
  q.settings.extensions.bootModes=structuredClone(doc);q.faults['monitor.pending']=1;
  const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await a.boot.restoreSelectedBootMode();
   const result=q.settings.extensions.bootModesStartupResult,target=structuredClone(result.modules.monitor.requested),ack={ok:true,applied:enabled?'ymcc':'off'};
   assert.equal(result.modules.monitor.state,'waiting');assert(result.pending.some(row=>row.startsWith('监控：')));
   const writes=()=>q.calls.filter(row=>row.op==='settings.update').length,beforeWrites=writes();
   const submitted=q.state.monitorApplyOptions.bootContext.extensions.bootModesClaimWriteId;
   assert.equal(typeof submitted,'string');
   const replacement=`replacement-${id}-${enabled}`;
   q.settings.extensions.bootModesClaimWriteId=replacement;
   const replacementSettings=structuredClone(q.settings);
   for(const intent of [{startupReceiptOwner:{boot:result.boot,writeId:submitted}},
    {startupReceiptOwner:{boot:result.boot,writeId:null}},{}]){
    await q.emitMonitorOutputApplied(target,ack,intent);
    assert.deepEqual(q.settings,replacementSettings,'An ACK from an old or unknown claim must not confirm a replacement with identical mode, revisions and output');
   }
   assert.equal(writes(),beforeWrites);
   await q.emitMonitorOutputApplied(target,{ok:false,applied:'unknown'});
   await q.emitMonitorOutputApplied(target,{ok:true,applied:'rtss'});
   await q.emitMonitorOutputApplied({...target,ymccTemplate:target.ymccTemplate==='A'?'B':'A'},ack);
   const saved=structuredClone(q.settings.rtss.monitorOutput);q.settings.rtss.monitorOutput={...target,enabled:!enabled};
   await q.emitMonitorOutputApplied(target,ack);q.settings.rtss.monitorOutput=saved;
   const observedBoot=q.settings.input.startupObservedBoot;q.settings.input.startupObservedBoot='different-boot';
   await q.emitMonitorOutputApplied(target,ack);q.settings.input.startupObservedBoot=observedBoot;
   const mode=q.settings.extensions.bootModes;mode.current=id==='global'?'steam':'global';
   await q.emitMonitorOutputApplied(target,ack);mode.current=id;
   if(process.argv.includes('--future-schema-boundary')){
    mode.schema=99;const future=structuredClone(q.settings);
    await q.emitMonitorOutputApplied(target,ack);
    assert.deepEqual(q.settings,future,'monitor owner must preserve future mode schema');mode.schema=1;
   }
   assert.equal(writes(),beforeWrites,'unrelated or stale ACK must not write any receipt');
   // Next-boot draft edits do not cancel the pending evidence for this startup.
   mode.revision++;mode.boot=id==='global'?'xbox':'global';
   const edited=structuredClone(mode);
   await q.emitMonitorOutputApplied(target,ack);
   assert.deepEqual(q.settings.extensions.bootModes,edited,'a late ACK must not replace a newer preset revision');
   const confirmed=q.settings.extensions.bootModesStartupResult;
   assert.equal(confirmed.modules.monitor.state,enabled?'active':'disabled');assert(!confirmed.pending.some(row=>row.startsWith('监控：')));
   assert.equal(confirmed.applied.includes('监控'),enabled);assert.equal(confirmed.revision,result.revision);assert.equal(confirmed.sourceRevision,result.sourceRevision);
   assert.equal(q.calls.filter(row=>row.op==='monitor.apply').length,1,'ACK handling must not replay monitor or the scene');
   const afterWrites=writes();await q.emitMonitorOutputApplied(target,ack);assert.equal(writes(),afterWrites);
   // A fresh renderer consumes the durable pending record, without reapplying startup.
   const durable=structuredClone(q.settings);durable.extensions.bootModesStartupResult=structuredClone(result);
   const restarted=await runtimeBundle(out);Object.assign(restarted.ports.settings,durable);
   const stopRestarted=restarted.boot.observeBootModeRuntimeReceipts();
   try{
    await restarted.boot.restoreSelectedBootMode();await restarted.ports.emitMonitorOutputApplied(target,ack);
    assert.equal(restarted.ports.settings.extensions.bootModesStartupResult.modules.monitor.state,enabled?'active':'disabled');
    assert.equal(restarted.ports.calls.filter(row=>row.op==='monitor.apply'||row.op==='input.cas'||row.op==='app.launch').length,0);
   }finally{stopRestarted();}
   rows.push({mode:id,enabled,staleOrUnrelatedRejected:9,monitorApplies:1,rendererRestartReplays:0});
  }finally{stop();assert.equal(q.ipcListenerCount('fixture.monitor-applied'),0);a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }
 return rows;
});
await test('monitor owner acknowledgement remains confirmed during a later startup publication from another renderer',async ready=>{
 const rows=[];for(const enabled of [true,false])for(const conflict of ['none','other-module','other-preference']){
 const a=await runtimeBundle(out);await ready(a);const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.monitor={preferences:{...doc.global.monitor.preferences,enabled,output:'ymcc',ymccEnabled:enabled,rtssEnabled:false}};
 doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:1};
 q.settings.extensions.bootModes=structuredClone(doc);q.faults['monitor.pending']=1;
 try{
  await a.boot.restoreSelectedBootMode();const original=structuredClone(q.settings.extensions.bootModesStartupResult);
  const other=await runtimeBundle(out);Object.assign(other.ports.settings,structuredClone(q.settings));
  const stop=other.boot.observeBootModeRuntimeReceipts();
  try{await other.ports.emitMonitorOutputApplied(original.modules.monitor.requested,{ok:true,applied:enabled?'ymcc':'off'});}
  finally{stop();}
  const expectedMode=structuredClone(q.settings.extensions.bootModes);
  expectedMode.activeSnapshot.monitor.preferences=structuredClone(original.modules.monitor.requested);
  assert.deepEqual(other.ports.settings.extensions.bootModes,expectedMode,'late ACK must update only the active HUD snapshot');
  q.settings.extensions.bootModes=structuredClone(other.ports.settings.extensions.bootModes);
  q.settings.extensions.bootModesStartupResult=structuredClone(other.ports.settings.extensions.bootModesStartupResult);
  assert.equal(q.settings.extensions.bootModesStartupResult.modules.monitor.state,enabled?'active':'disabled');
  if(conflict==='other-module')q.settings.extensions.bootModes.activeSnapshot.softwareLaunch.paths=[];
  if(conflict==='other-preference')q.settings.extensions.bootModes.activeSnapshot.monitor.preferences.ymccTemplate='unconfirmed';
  await new Promise(resolve=>setTimeout(resolve,1100));
  const final=q.settings.extensions.bootModesStartupResult;
  assert.equal(final.modules.monitor.state,enabled?'active':'disabled');assert.equal(final.applied.includes('监控'),enabled);assert(!final.pending.some(row=>row.startsWith('监控：')));
  const launches=Number(conflict==='none');
  assert.equal(q.calls.filter(row=>row.op==='app.launch').length,launches,conflict);assert.equal(q.calls.filter(row=>row.op==='monitor.apply').length,1);
  rows.push({enabled,conflict,otherRendererAckPreserved:true,delayedAppRequests:launches,monitorReplays:0});
 }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }return rows;
});
await test('monitor receipt retains originating publication across late ACK and settings commit',async()=>{
 const rows=[];
 for(const boundary of ['no-permit','late-output-ack','pre-commit','native-refusal','late-commit-ack','current']){
  const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='global';doc.bootEnabled=true;
  doc.global.monitor.preferences={...doc.global.monitor.preferences,enabled:true,output:'ymcc',ymccEnabled:true,rtssEnabled:false};
  q.settings.extensions.bootModes=structuredClone(doc);q.faults['monitor.pending']=1;
  try{
   await a.boot.restoreSelectedBootMode();
   const receipt=()=>q.settings.extensions.bootModesStartupResult.modules.monitor;
   const requested=structuredClone(receipt().requested),old=q.captureSharedPowerPublicationPermit();
   assert.equal(receipt().state,'waiting');assert(old?.current());
   const republish=()=>{q.state.powerLifecycle={...q.defaultReceiptPower,publicationRevision:old.wire.powerPublicationRevision+1};};
   let published=0;
   const notify=()=>published++;
   const stop=a.boot.observeBootModeRuntimeReceipts();
   window.addEventListener('boot-mode:changed',notify);
   try{
    const writes=()=>q.calls.filter(row=>row.op==='settings.update').length,base=writes();
    if(boundary==='late-output-ack')republish();
    if(boundary==='pre-commit')q.hooks.inputReceiptCommit=republish;
    if(boundary==='native-refusal')q.hooks.inputReceiptCommit=()=>{throw new q.SettingsPowerSuperseded();};
    q.hooks.scopedInputReceiptAfterCommit=(_,power)=>{
     assert.deepEqual(power.wire,old.wire);
     if(boundary==='late-commit-ack')republish();
    };
    await q.emitMonitorOutputApplied(requested,{ok:true,applied:'ymcc'},undefined,boundary==='no-permit'?null:old);
    assert.equal(writes()-base,['no-permit','late-output-ack'].includes(boundary)?0:1);
    assert.equal(receipt().state,['current','late-commit-ack'].includes(boundary)?'active':'waiting');
    assert.equal(published,boundary==='current'?1:0);
    assert.equal(q.calls.filter(row=>row.op==='monitor.apply').length,1);
    rows.push({boundary,state:receipt().state,writes:writes()-base,published});
   }finally{window.removeEventListener('boot-mode:changed',notify);stop();}
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }
 return rows;
});
await test('boot monitor startup save and output use the original Ready publication',async()=>{
 const rows=[];
 for(const boundary of ['before-save-commit','late-output-ack','current']){
  const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='global';doc.bootEnabled=true;
  doc.global.monitor.preferences={...doc.global.monitor.preferences,enabled:true,output:'ymcc',ymccEnabled:true,rtssEnabled:false};
  q.settings.extensions.bootModes=structuredClone(doc);
  const power=q.captureSharedPowerPublicationPermit();assert(power?.current());
  const republish=()=>{q.state.powerLifecycle={...q.defaultReceiptPower,publicationRevision:power.wire.powerPublicationRevision+1};};
  const seen=[];
  q.hooks.monitorSave=permit=>{assert.equal(permit,power);seen.push('save');if(boundary==='before-save-commit')republish();};
  q.hooks.monitorApply=permit=>{assert.equal(permit,power);seen.push('output');if(boundary==='late-output-ack')republish();};
  try{
   await a.boot.restoreSelectedBootMode(power);
   assert.deepEqual(seen,boundary==='before-save-commit'?['save']:['save','output']);
   const saved=q.settings.rtss.monitorOutput,receipt=q.settings.extensions?.bootModesStartupResult;
   assert.equal(saved?.output==='ymcc'&&saved.enabled===true,boundary!=='before-save-commit');
   assert.equal(receipt?.modules?.monitor?.state==='active',boundary==='current');
   assert.equal(receipt?.applied?.includes('监控')===true,boundary==='current');
   rows.push({boundary,steps:seen,monitorSaved:saved?.output==='ymcc'&&saved.enabled===true,result:receipt?.modules?.monitor?.state??null});
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }
 return rows;
});
await test('startup distinguishes desktop template materialization from an explicit frame edit',async ready=>{
 const {createPerformanceMemoryFixture,frames}=await import('./fixtures/performance_memory_fixture.mjs');
 const rows=[];
 for(const capture of [1,2])for(const template of ['desktop','portable'])for(const side of ['dc','ac'])for(const kind of [...m.BOOT_MODE_IDS,'peer','mismatch','both']){
  const key=[capture,template,side,kind].join('/'),other=side==='ac'?'dc':'ac';
  const a=await runtimeBundle(out),q=a.ports;await ready(a);
  const effective=frames.templateFrameRatePair(template);
  const f=createPerformanceMemoryFixture({side,ports:{frameRateService:()=>({...frames,
   ensureGlobalFrameRates:async()=>structuredClone(f.settings.rtss.templateDefaults?effective:f.settings.rtss.frameRates),
   loadGlobalFrameRates:async()=>structuredClone(f.settings.rtss.templateDefaults?effective:f.settings.rtss.frameRates),publishFrameRatesChanged(){},applyIndependentFrameRates:async()=>true})}});
  q.hooks.cachedTemplate=q.hooks.performanceTemplate=()=>template;
  q.state.performanceSnapshot=f.schedule.snapshotPerformanceSchedule;
  q.state.performanceControls=f.schedule.continuousControlsFromSchedule;
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const valid=m.BOOT_MODE_IDS.includes(kind);
  doc.boot=valid?kind:'global';doc.bootEnabled=true;
  doc.global.performance.frames=structuredClone(frames.frameRatePair({ac:90,dc:45}));
  q.settings.extensions.bootModes=structuredClone(doc);
  q.settings.performanceSchedule=structuredClone(f.settings.performanceSchedule);
  Object.assign(q.settings.rtss,{templateDefaults:true,frameRates:structuredClone(frames.frameRatePair({}))});
  f.settings.rtss=structuredClone(q.settings.rtss);
  let captures=0,changed=false,editError;
  q.hooks.bootDisplaySnapshot=async()=>{
   if(++captures!==capture)return;
   try{
    f.settings.extensions=structuredClone(q.settings.extensions);
    const current=await f.schedule.getContinuousPerformanceSnapshot('global',side);
    const fps=side==='dc'?30:(template==='desktop'?120:100);
    await f.schedule.updateContinuousPerformanceControls(current.identity,{frameRate:frames.frameRateSetting(fps)});
    const next=structuredClone(f.settings.extensions.bootModes);
    assert.equal(next.revision,doc.revision+1,key);
    assert.equal(next.global.performance.frames[side].fps,fps,key);
    assert.deepEqual(next.global.performance.frames[other],doc.global.performance.frames[other],key);
    q.settings.extensions.bootModes=next;
    q.settings.rtss=structuredClone(f.settings.rtss);
    if(kind==='peer')next.global.performance.frames[other]=structuredClone(effective[other]);
    if(kind==='mismatch')q.settings.rtss.frameRates[side]=structuredClone(frames.frameRateSetting(15));
    if(kind==='both'){
     const extra=structuredClone(frames.frameRateSetting(75));
     next.global.performance.frames[other]=extra;
     q.settings.rtss.frameRates[other]=structuredClone(extra);
    }
    changed=true;
   }catch(e){editError=e;throw e}
  };
  try{
   let error;
   try{await a.boot.restoreSelectedBootMode()}catch(e){error=e}
   if(editError)throw editError;
   assert(changed,key);
   const writes=q.calls.filter(c=>c.op==='performance.save');
   if(valid){
    if(error)throw error;
    assert.equal(writes.length,1,key);
    const expected=structuredClone(f.settings.extensions.bootModes.global.performance.frames);
    assert.deepEqual(q.settings.extensions.bootModes.global.performance.frames,expected,key);
    assert.deepEqual(q.settings.rtss.frameRates,expected,key);
   }else{
    assert(error,key);
    assert.equal(writes.length,0,key);
   }
   rows.push(key);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 return rows;
});
await test('startup accepts a verified first ordinary edit migrating named tiers without adopting live defaults',async ready=>{
 const {createPerformanceMemoryFixture,models}=await import('./fixtures/performance_memory_fixture.mjs');
 const rows=[];
 for(const template of ['tiers','desktop','portable'])
 for(const capture of [1,2])for(const side of ['ac','dc'])for(const kind of [...m.BOOT_MODE_IDS,'deck','preset-only','peer','inconsistent',...(template==='tiers'?[]:['both','missing','cpu','cores'])]){
  const other=side==='ac'?'dc':'ac',key=[template,capture,side,kind].join('/');
  const a=await runtimeBundle(out),q=a.ports;await ready(a);
  const f=createPerformanceMemoryFixture({side:other,ports:{template:template==='tiers'?'portable':template}});
  q.hooks.cachedTemplate=()=>template==='desktop'?'desktop':'portable';
  q.state.performanceSnapshot=f.schedule.snapshotPerformanceSchedule;
  q.state.performanceControls=f.schedule.continuousControlsFromSchedule;
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const valid=m.BOOT_MODE_IDS.includes(kind)||['deck','cpu','cores'].includes(kind);
  doc.boot=m.BOOT_MODE_IDS.includes(kind)?kind:'global';doc.bootEnabled=true;
  if(kind==='deck'){
   q.state.bootPadSnapshot={virtualTargetPolicy:{steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'}};
   doc.global.input.persona='disabled';
   q.state.mouse.controlAllowed=false;
   q.state.mouse.ymccAvailable=false;
  }
  const original=structuredClone(models.normalizeContinuousControls());
  Object.assign(original.ac,{tdp:23,tdpCeiling:40});
  Object.assign(original.dc,{tdp:16,tdpCeiling:28});
  doc.global.performance.controls=structuredClone(original);
  doc.global.performance.schedule.controls=structuredClone(original);
  if(template!=='tiers'&&capture===2)doc.global.performance.schedule.templateDefaults=true;
  if(kind==='steam')doc.scenes.steam.overrides.performance={controls:{[side]:{tdp:13}}};
  q.settings.extensions.bootModes=structuredClone(doc);
  const legacy=structuredClone(f.schedule.defaultPerformanceScheduleConfig());
  delete legacy.controls;
  Object.assign(legacy,{configured:true,enabled:true});
  if(template!=='tiers'){
   Object.assign(legacy,{templateDefaults:true,profiles:{}});
   f.settings.performanceSchedule=structuredClone(legacy);
   q.state.performanceLoad=()=>f.schedule.loadPerformanceSchedule();
  }
  q.settings.performanceSchedule=structuredClone(legacy);
  q.settings.rtss.frameRates=structuredClone(f.settings.rtss.frameRates);
  let captures=0,changed=false;
  q.hooks.bootDisplaySnapshot=async()=>{
   if(++captures!==capture)return;
   f.settings.extensions=structuredClone(q.settings.extensions);
   f.settings.performanceSchedule=structuredClone(legacy);
   const current=await f.schedule.getContinuousPerformanceSnapshot('global',side);
   if(template!=='tiers')assert.equal(current.bank.tdp,models.defaultContinuousBank(side,template).tdp,key);
   const watts=current.bank.tdp===19?18:19;
   const patch=kind==='cpu'?{auto:{bias:75}}:kind==='cores'?{auto:{coreHigh:'littleOnly'}}:{tdp:watts};
   await f.schedule.updateContinuousPerformanceControls(current.identity,patch);
   const next=structuredClone(f.settings.extensions.bootModes);
   assert.equal(next.revision,doc.revision+1,key);
   const target=structuredClone(original[side]);
   if(patch.auto)Object.assign(target.auto,patch.auto);else target.tdp=watts;
   assert.deepEqual(next.global.performance.controls[side],target,key);
   assert.deepEqual(next.global.performance.schedule.controls[side],target,key+' nested');
   assert.deepEqual(next.global.performance.controls[other],original[other],key);
   q.settings.extensions.bootModes=next;
   if(kind!=='preset-only')q.settings.performanceSchedule=structuredClone(f.settings.performanceSchedule);
   if(kind==='peer')next.global.performance.controls[other].tdp=9;
   if(kind==='inconsistent')q.settings.performanceSchedule.controls[side].tdp=12;
   if(template!=='tiers'&&kind!=='preset-only')q.settings.performanceSchedule.templateDefaults=false;
   if(kind==='missing')delete q.settings.performanceSchedule.controls[other];
   if(kind==='both'){
    next.global.performance.controls[other].tdp=9;
    next.global.performance.schedule.controls[other].tdp=9;
    q.settings.performanceSchedule.controls[other].tdp=9;
   }
   changed=true;
  };
  try{
   let error;
   try{await a.boot.restoreSelectedBootMode()}catch(e){error=e}
   assert(changed,key);
   const writes=q.calls.filter(c=>c.op==='performance.save');
   if(valid){
    if(error)throw error;
    assert.equal(writes.length,1,key);
    const expected=structuredClone(f.settings.extensions.bootModes.global.performance.controls);
    assert.deepEqual(q.settings.extensions.bootModes.global.performance.controls,expected,key+' global');
    if(kind==='steam')expected[side].tdp=13;
    assert.deepEqual(structuredClone(writes[0].value.controls),expected,key);
    if(kind==='deck')assert(!q.calls.some(c=>c.op.startsWith('mouse.')),key);
    assert.equal(q.settings.extensions.bootModesActiveBoot,q.settings.input.startupObservedBoot,key);
   }else{
    assert(error,key);
    assert.equal(writes.length,0,key);
   }
   rows.push(key);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 return rows;
});
await test('startup capture accepts only a matching ordinary performance edit before the first input step',async ready=>{
 const cases=[];
 {
  const a=await runtimeBundle(out),q=a.ports;await ready(a);
  const before=structuredClone(q.settings);
  for(const persisted of [true,false]){
   q.hooks.recoveryState={status:'runtime-fallback',persisted,message:'injected stale boot snapshot'};
   await assert.rejects(a.boot.captureBootModeSnapshot(),/injected stale boot snapshot/);
   assert.deepEqual(q.settings,before);
  }
  delete q.hooks.recoveryState;
  assert((await a.boot.captureBootModeSnapshot()).input);
 }
 for(const capture of [1,2])
 for(const kind of ['global','xbox','steam','xbox-steam','preset-only','disagree','input','claim','mode','background','late','paired','paired-extra']){
  const a=await runtimeBundle(out),q=a.ports;await ready(a);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const paired=kind.startsWith('paired'),positive=a.model.BOOT_MODE_IDS.includes(kind)||kind==='paired';
  doc.boot=positive&&!paired?kind:'global';doc.bootEnabled=doc.boot!=='global';
  if(paired)q.settings.performanceSchedule.controls.ac.tdp=19;
  q.settings.extensions.bootModes=structuredClone(doc);
  let captures=0,edited=false;
  const edit=()=>{
   if(edited)return;
   edited=true;
   const changed=structuredClone(q.settings.extensions.bootModes);
   changed.revision++;
   changed.global.performance.controls.ac.tdp=19;
   changed.global.performance.schedule.controls.ac.tdp=19;
   if(kind!=='preset-only')q.settings.performanceSchedule.controls.ac.tdp=kind==='disagree'?20:19;
   if(paired){
    changed.global.performance.controls.ac.tdpCeiling=19;
    changed.global.performance.schedule.controls.ac.tdpCeiling=19;
    q.settings.performanceSchedule.controls.ac.tdpCeiling=19;
    if(kind==='paired-extra')changed.global.performance.controls.dc.tdp=17;
   }
   if(kind==='mode')changed.boot='xbox';
   if(kind==='input')q.settings.input.revision++;
   if(kind==='claim')q.settings.extensions.bootModesClaimWriteId='other';
   if(kind==='background')changed.global.background.ui.backgroundBlur=37;
   q.settings.extensions.bootModes=changed;
  };
  q.hooks.bootDisplaySnapshot=()=>{if(++captures===capture&&kind!=='late')edit();};
  if(kind==='late')q.hooks.mouseWrite=edit;
  let failure;
  try{await a.boot.restoreSelectedBootMode();}catch(error){failure=error;}
  assert(edited,kind);
  const mode=q.settings.extensions.bootModes,result=q.settings.extensions.bootModesStartupResult;
  const writes=q.calls.filter(row=>row.op==='performance.save');
  assert.equal(mode.global.performance.controls.ac.tdp,19,kind);
  if(positive){
   if(failure)throw failure;
   assert.equal(result.mode,doc.boot);
   assert.equal(result.revision,doc.revision+2);
   assert.equal(mode.revision,result.revision);
   assert.equal(result.sourceRevision,doc.revision);
   assert.equal(q.settings.extensions.bootModesActiveBoot,q.settings.input.startupObservedBoot);
   assert.deepEqual(writes.map(row=>row.value.controls.ac.tdp),[19]);
  }else{
   assert(failure,kind);
   assert.equal(mode.revision,doc.revision+1,kind);
   assert.equal(writes.length,0,kind);
  }
  cases.push({kind,capture});
 }
 return {cases};
});
await test('startup accepts exact ordinary CPU repairs but rejects cross-bank and mismatched values',async ready=>{
 const rows=[];
 for(const capture of [1,2])for(const side of ['ac','dc'])for(const kind of ['exact','extra','mismatch']){
  const a=await runtimeBundle(out),q=a.ports;await ready(a);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const other=side==='ac'?'dc':'ac';
  doc.boot='global';doc.bootEnabled=true;
  for(const controls of [doc.global.performance.controls,doc.global.performance.schedule.controls]){
   controls[side].cpuValid=false;
   controls[side].auto.bias=25;
  }
  q.settings.performanceSchedule.controls[side].cpuValid=false;
  q.settings.extensions.bootModes=structuredClone(doc);
  let captures=0;
  q.hooks.bootDisplaySnapshot=()=>{
   if(++captures!==capture)return;
   const changed=structuredClone(q.settings.extensions.bootModes);
   changed.revision++;
   for(const controls of [changed.global.performance.controls,changed.global.performance.schedule.controls]){
    delete controls[side].cpuValid;
    controls[side].auto.bias=kind==='mismatch'?75:50;
    if(kind==='extra')controls[other].tdp=22;
   }
   delete q.settings.performanceSchedule.controls[side].cpuValid;
   q.settings.extensions.bootModes=changed;
  };
  try{
   if(kind==='exact'){
    await a.boot.restoreSelectedBootMode();
    const writes=q.calls.filter(row=>row.op==='performance.save');
    assert.deepEqual(writes.map(row=>row.value.controls[side].auto.bias),[50]);
    assert.notEqual(writes[0].value.controls[side].cpuValid,false);
   }else{
    await assert.rejects(a.boot.restoreSelectedBootMode());
    assert.equal(q.calls.filter(row=>row.op==='performance.save').length,0);
   }
   assert(captures>=capture);
   rows.push({kind,capture,side});
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 return rows;
});
await test('startup capture preserves independent AC and DC banks over global edits',async ready=>{
 const cases=[];
 for(const id of ['xbox','steam','xbox-steam'])for(const capture of [1,2])for(const side of ['ac','dc']){
  const a=await runtimeBundle(out),q=a.ports;await ready(a);
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;
  doc.scenes[id].overrides.performance={controls:{[side]:{tdp:12}}};
  q.settings.extensions.bootModes=structuredClone(doc);
  let captures=0;
  q.hooks.bootDisplaySnapshot=()=>{
   if(++captures!==capture)return;
   const changed=structuredClone(q.settings.extensions.bootModes);
   changed.revision++;
   changed.global.performance.controls.ac.tdp=19;
   changed.global.performance.schedule.controls.ac.tdp=19;
   q.settings.performanceSchedule.controls.ac.tdp=19;
   q.settings.extensions.bootModes=changed;
  };
  await a.boot.restoreSelectedBootMode();
  const saved=q.settings.extensions.bootModes;
  assert.equal(saved.global.performance.controls.ac.tdp,19);
  assert.equal(saved.scenes[id].overrides.performance.controls[side].tdp,12);
  assert.deepEqual(q.calls.filter(row=>row.op==='performance.save').map(row=>[row.value.controls.ac.tdp,row.value.controls.dc.tdp]),
   [side==='ac'?[12,15]:[19,12]]);
  assert.equal(q.settings.extensions.bootModesActiveBoot,q.settings.input.startupObservedBoot);
  cases.push({id,capture,side});
 }
 return {cases};
});
await test('late startup failure preserves completed module proof and marks not-yet-processed intent waiting',async()=>{
 const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 doc.boot='global';doc.bootEnabled=true;
 doc.global.monitor.preferences={...doc.global.monitor.preferences,enabled:true,output:'ymcc',ymccEnabled:true,rtssEnabled:false};
 doc.global.display.brightness=75;q.settings.extensions.bootModes=structuredClone(doc);
 let changed=false;q.hooks.settingsRead=()=>{if(!changed&&q.calls.some(row=>row.op==='monitor.apply')){changed=true;const newer=structuredClone(q.settings.extensions.bootModes);newer.revision++;newer.global.background.ui.backgroundBlur=37;q.settings.extensions.bootModes=newer;}};
 const previousNow=Object.getOwnPropertyDescriptor(performance,'now');let clock=0;
 Object.defineProperty(performance,'now',{configurable:true,value:()=>clock});q.hooks.deckyGet=()=>{clock+=1250;return {enabled:false,phase:'off'};};
 try{
  await assert.rejects(()=>a.boot.restoreSelectedBootMode(),/其他窗口|当前模式已/);
  const result=q.settings.extensions.bootModesStartupResult;
  assert.equal(result.status,'partial');assert.equal(result.modules.monitor.state,'active');assert(result.applied.includes('监控'));
  assert.equal(result.modules.display.state,'waiting');assert(!result.applied.includes('画面'));assert.equal(q.calls.filter(row=>row.op==='monitor.apply').length,1);
  assert.match(result.error,/其他窗口|当前模式已/);
  const diff=JSON.parse(result.error.split('boot-owner-diff:')[1]?.split(' · ')[0]??'null');assert(diff,'original rejection must explain its existing read');
  assert.equal(diff.stage,'module:display:read');assert.deepEqual(diff.fields,['mode']);assert.deepEqual(diff.modeRevision,[doc.revision+1,doc.revision+2]);assert.deepEqual(diff.globalModules,['background']);
  const timing=JSON.parse(result.error.split('boot-stages:')[1]??'null');assert(timing,'original persisted failure must retain bounded stage costs');
  assert.equal(timing.at,'module:display:read');assert.equal(timing.elapsedMs,2500);assert(timing.slow.length<=3);
  for(const name of ['capture:owners','apply-capture:owners'])assert(timing.slow.some(([stage,ms])=>stage===name&&ms===1250));
  assert(result.error.length<=1000);assert(!q.calls.some(row=>row.op==='brightness.set'));assert.equal(q.settings.extensions.bootModes.global.background.ui.backgroundBlur,37);
  return {monitorProofPreserved:true,remainingDisplayIntent:'waiting',replays:0,firstOwnerDifference:diff,boundedStageCosts:timing};
 }finally{if(previousNow)Object.defineProperty(performance,'now',previousNow);else delete performance.now;delete q.hooks.deckyGet;delete q.hooks.settingsRead;a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
});
await test('four-mode touch preferences commit one complete bank and a failed batch preserves every persona',async()=>{
 if(process.argv.includes('--touch-profile-owner-boundaries')){
  const rows=[];
  for(const mode of m.BOOT_MODE_IDS)for(const boundary of ['unknown-boot','input-revision','unrelated-fan']){
   p.reset();for(const persona of ['disabled','elite','steamdeck','dualsense-edge'])p.state.touch[persona]={...p.screenTouchpadDefaults(persona),transparency:80};
   const document=await fresh();for(const scene of Object.values(document.scenes))delete scene.overrides.touch;
   for(const profile of Object.values(document.global.touch.profiles))profile.transparency=65;stored(document);
   if(boundary==='unknown-boot')p.settings.input.startupObservedBoot='';
   if(boundary==='input-revision')p.hooks.touchWrite=()=>{p.settings.input.revision++;};
   if(boundary==='unrelated-fan')p.hooks.touchWrite=()=>{p.settings.fan.preset='aggressive';};
   const before=structuredClone(p.state.touch);let result,error;
   try{result=await startMode(mode,document);}catch(e){error=String(e);}finally{delete p.hooks.touchWrite;}
   const requests=p.calls.filter(row=>row.op==='touch.saveProfiles');
   if(boundary==='unknown-boot'){assert.equal(error,undefined);assert.equal(requests.length,0,'Unknown startup degraded into an ordinary touch save');assert(result.receipt.pending.some(text=>text.includes('Windows')));assert.deepEqual(p.state.touch,before);}
   else if(boundary==='input-revision'){assert(error,'Late input owner change was accepted');assert.equal(requests.length,1);assert.deepEqual(p.state.touch,before,'Late old mode changed a persona');}
   else{assert.equal(error,undefined);assert.equal(requests.length,1);for(const persona of Object.keys(before))assert.equal(p.state.touch[persona].transparency,65);assert.equal(p.settings.fan.preset,'aggressive');assert.equal(result.receipt.modules.touch.state,'saved','Settings-only proof was promoted to active');}
   rows.push({mode,boundary,requests:requests.length,error:error??null,noOrdinaryStartupFallback:boundary==='unknown-boot',lateOldWriteRejected:boundary==='input-revision',unrelatedPreferenceRetained:boundary==='unrelated-fan'});
  }
  fs.writeFileSync(path.join(out,'touch-owner-boundaries.json'),JSON.stringify({rows,actualRows:rows.length},null,2),{flag:'wx'});return {rows,scope:'Actual boot-mode producer and original memory native boundaries; final native lock independently verified by native-touch consumer'};
 }
 const rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();for(const persona of ['disabled','elite','steamdeck','dualsense-edge'])p.state.touch[persona]={...p.screenTouchpadDefaults(persona),transparency:80};
  const doc=await fresh();for(const scene of Object.values(doc.scenes))delete scene.overrides.touch;
  for(const profile of Object.values(doc.global.touch.profiles))profile.transparency=65;
  stored(doc);const before=structuredClone(p.state.touch);p.faults['touch.saveProfiles']=1;
  const failed=await startMode(id,doc);assert.deepEqual(p.state.touch,before);assert.equal(p.calls.filter(c=>c.op==='touch.saveProfiles').length,1);assert.equal(p.calls.filter(c=>c.op==='touch.set').length,0);assert.ok(failed.receipt.pending.some(v=>v.includes('touch.saveProfiles')));
  p.calls.length=0;const retried=await startMode(id,failed.document);assert.equal(p.calls.filter(c=>c.op==='touch.saveProfiles').length,1);
  const context=p.calls.find(c=>c.op==='touch.saveProfiles').value.bootContext;
  assert.deepEqual(Object.keys(context).sort(),['boot','extensions','input','mode','revision']);
  assert.equal(context.input.revision,p.settings.input.revision);assert.equal(context.mode,id);assert.equal(context.revision,retried.document.revision);
  assert.equal(context.extensions.bootModes.current,id);assert.equal(context.extensions.bootModes.revision,context.revision);
  for(const persona of ['disabled','elite','steamdeck','dualsense-edge'])assert.equal(p.state.touch[persona].transparency,65);
  assert.ok(!retried.receipt.pending.some(v=>v.includes('屏幕触摸')));rows.push({mode:id,failedBatchDidNotPartlySave:true,savedProfiles:4,commits:1});
 }
 if(process.argv.includes('--touch-profile-wire')){const {runTouchProfileFrontendWire}=await import('./boot_modes_fixture/touchProfilesFileCases.mjs');return {rows,wire:await runTouchProfileFrontendWire(out)};}
 return rows;
});
await test('sleep timeout refresh rejects the old public suspend serial',async()=>{
 const {createSleepTimeoutOwnerFixture}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 const source=fs.readFileSync('src/bridge/yeman.ts','utf8');
 for(const phase of ['shell-return','scheme-read','native-dispatch']){
  const owner=createSleepTimeoutOwnerFixture(source),state=owner.state;
  state.power.suspendSerial=0;
  state.onBoundary=stage=>{
   if(stage===phase&&(phase!=='native-dispatch'||state.calls.filter(row=>row.kind==='shell').length===2)){
    state.power={...state.power,suspendSerial:1};delete state.onBoundary;
   }
  };
  await assert.rejects(()=>owner.api.setSleepTimeout('screen',true,8),/电源状态.*变化|Native public power admission retired/,phase);
  assert.equal(owner.stored('screen',true),480,'already submitted index stays saved');
  assert.equal(owner.live('screen',true),3600,'stale request must not refresh the active plan');
  assert.deepEqual({...await owner.api.setSleepTimeout('screen',true,9)},{saved:true,applied:true});
  assert.equal(owner.live('screen',true),540,'a fresh request can still refresh');
 }
});
await test('ordinary sleep timeouts follow global preferences across four modes without capturing scene writes',async()=>{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const {createSleepTimeoutOwnerFixture,createSleepTimeoutUiFixture}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 const code=await compileSettingsConsumer(process.cwd()),source=fs.readFileSync('src/bridge/yeman.ts','utf8'),rows=[];
 for(const mode of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();doc.boot=mode;doc.global.sleep={timeouts:{acScreen:9,dcScreen:9,acSleep:9,dcSleep:9,acHibernate:9,dcHibernate:9}};
  if(mode!=='global')doc.scenes[mode].overrides.sleep={timeouts:{acScreen:29}};
  const f=createSettingsFixture(code,{extensions:{bootModes:doc}});await f.repo.loadSettings();
  const owner=createSleepTimeoutOwnerFixture(source,{updateSettings:f.repo.updateSettings});
  for(const [index,[field,ac]]of [['screen',true],['screen',false],['sleep',true],['sleep',false],['hibernate',true],['hibernate',false]].entries()){
   const before=structuredClone(f.document().extensions.bootModes),writes=f.state.writes.length;
   for(const options of [{},{origin:'boot-mode'},{origin:'runtime'}]){
    assert.deepEqual({...await owner.api.setSleepTimeout(field,ac,index+1,options)},{saved:true,applied:true});
    assert.equal(owner.stored(field,ac),60*(index+1));assert.equal(owner.live(field,ac),60*(index+1));
   }
   assert.deepEqual(f.document().extensions.bootModes,before);assert.equal(f.state.writes.length,writes);
  }
  for(const origin of ['invalid',null]){const count=owner.state.calls.length;await assert.rejects(()=>owner.api.setSleepTimeout('screen',true,8,{origin}));assert.equal(owner.state.calls.length,count);}
  const before=structuredClone(f.document().extensions.bootModes);f.state.writeFailure=true;
  let result=await owner.api.setSleepTimeout('screen',true,7);assert.equal(result.saved,true);assert.equal(result.applied,true);assert.deepEqual(f.document().extensions.bootModes,before);
  const view=createSleepTimeoutUiFixture(owner),beforeInvalid=owner.state.calls.length;
  await view.functions.onSleepTimeout('screen',true,7);assert.equal(view.sleepTimeouts.acScreen,60);assert.equal(owner.state.calls.length,beforeInvalid);
  let acceptedTimeout=0;await view.functions.onSleepTimeout('screen',true,5,()=>acceptedTimeout++);assert.equal(view.sleepTimeouts.acScreen,5);assert.equal(acceptedTimeout,1);assert.equal(view.msg.value,'');assert.equal(view.busy.value,false);
  f.state.writeFailure=false;
  owner.state.activateExit=5;await assert.rejects(()=>owner.api.setSleepTimeout('screen',true,8),/已保存.*刷新未完成/);assert.equal(owner.stored('screen',true),480);owner.state.activateExit=0;
  owner.state.active=owner.other;result=await owner.api.setSleepTimeout('screen',true,9);assert.equal(result.saved,true);assert.equal(result.applied,false);
  const stable=structuredClone(f.document().extensions.bootModes);owner.state.readbackWrong=true;await assert.rejects(()=>owner.api.setSleepTimeout('screen',true,10),/回读不一致/);owner.state.readbackWrong=false;assert.deepEqual(f.document().extensions.bootModes,stable);
  owner.state.writeExit=5;await assert.rejects(()=>owner.api.setSleepTimeout('screen',true,10),/写入失败/);owner.state.writeExit=0;assert.deepEqual(f.document().extensions.bootModes,stable);
  const origin={origin:'boot-mode'};owner.state.afterWrite=()=>{origin.origin='ordinary';};await owner.api.setSleepTimeout('screen',true,11,origin);owner.state.afterWrite=null;assert.deepEqual(f.document().extensions.bootModes,stable,'in-flight origin mutation captured runtime values as global');
  owner.state.active=owner.api.PW.YEMAN;owner.state.beforeActivate=()=>{owner.state.active=owner.other;};result=await owner.api.setSleepTimeout('screen',true,12);owner.state.beforeActivate=null;assert.equal(result.applied,false);assert.equal(owner.stored('screen',true),720);assert.deepEqual(f.document().extensions.bootModes,stable);
  let peer;owner.state.afterWrite=()=>{peer=f.repo.updateSettings(settings=>{settings.extensions.peerFuture={keep:true};settings.extensions.bootModes.scenes.steam.overrides.sleep={timeouts:{dcScreen:43}};settings.extensions.bootModes.revision++;});};await owner.api.setSleepTimeout('screen',true,13);await peer;owner.state.afterWrite=null;assert.equal(f.document().extensions.peerFuture.keep,true);assert.equal(f.document().extensions.bootModes.scenes.steam.overrides.sleep.timeouts.dcScreen,43);
  for(const kind of ['future','revision','sleep-null','timeouts-null','absent']){
   await f.repo.updateSettings(settings=>{if(kind==='absent')delete settings.extensions.bootModes;else{settings.extensions.bootModes=structuredClone(doc);if(kind==='future')settings.extensions.bootModes.schema=99;if(kind==='revision')settings.extensions.bootModes.revision=Number.MAX_SAFE_INTEGER;if(kind==='sleep-null')settings.extensions.bootModes.global.sleep=null;if(kind==='timeouts-null')settings.extensions.bootModes.global.sleep.timeouts=null;}});
   const value=structuredClone(f.document().extensions.bootModes),writes=f.state.writes.length;result=await owner.api.setSleepTimeout('screen',true,14);assert.equal(result.saved,true);assert.deepEqual(f.document().extensions.bootModes,value);assert.equal(f.state.writes.length,writes);
  }
  rows.push({mode,ordinaryFields:6,bootAndRuntimeOriginsIsolated:true,modeRepositoryFailureDoesNotBlockGlobalPlan:true,inactivePlanSavedNotApplied:true});
 }
 return rows;
});
await test('ordinary sleep power preferences follow global across four modes without invented reads or scene capture',async()=>{
 if(process.argv.includes('--sleep-power-boot-owner')){const {runSleepPowerBootOwner}=await import('./boot_modes_fixture/sleepTimeouts.mjs');return await runSleepPowerBootOwner(out,process.argv.slice(2));}
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const {createSleepPowerOwnerFixture,createSleepPowerUiFixture}=await import('./boot_modes_fixture/sleepTimeouts.mjs');
 const code=await compileSettingsConsumer(process.cwd()),source=fs.readFileSync('src/bridge/yeman.ts','utf8'),rows=[];
 for(const mode of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();doc.boot=mode;doc.global.sleep={acButton:2,dcButton:2,hibernate:true,hibernateSize:40};
  if(mode!=='global')doc.scenes[mode].overrides.sleep={acButton:1,hibernateSize:70};
  const f=createSettingsFixture(code,{extensions:{bootModes:doc}});await f.repo.loadSettings();const owner=createSleepPowerOwnerFixture(source,{updateSettings:f.repo.updateSettings});
  for(const [key,value,write]of [
   ['acButton',3,options=>owner.api.setPowerBtnIdx(true,3,options)],
   ['dcButton',0,options=>owner.api.setPowerBtnIdx(false,0,options)],
   ['hibernate',false,options=>owner.api.setHibernate(false,options)],
   ['hibernateSize',60,options=>{owner.state.enabled=true;return owner.api.setHibernateSize(60,options);}]
  ]){
   const before=structuredClone(f.document().extensions.bootModes),writes=f.state.writes.length;
   for(const options of [{},{origin:'boot-mode'},{origin:'runtime'}]){
    const result=await write(options);assert.equal(result.saved,true);
    const actual=key==='acButton'?await owner.api.getPowerBtnIdx(true):key==='dcButton'?await owner.api.getPowerBtnIdx(false):key==='hibernate'?(await owner.api.readHibernateState()).enabled:await owner.api.readHibernateSize();
    assert.equal(actual,value);
   }
   assert.deepEqual(f.document().extensions.bootModes,before);assert.equal(f.state.writes.length,writes);
  }
  let before=structuredClone(f.document().extensions.bootModes);f.state.writeFailure=true;
  assert.equal((await owner.api.setPowerBtnIdx(true,0)).saved,true);assert.equal(await owner.api.getPowerBtnIdx(true),0);assert.deepEqual(f.document().extensions.bootModes,before);f.state.writeFailure=false;
  for(const origin of ['invalid',null])for(const write of [()=>owner.api.setPowerBtnIdx(true,1,{origin}),()=>owner.api.setHibernate(true,{origin}),()=>owner.api.setHibernateSize(55,{origin})]){const calls=owner.state.calls.length;await assert.rejects(write);assert.equal(owner.state.calls.length,calls);}
  for(const raw of [null,undefined,'',false,{},99]){owner.state.buttons.ac=raw;assert.equal(await owner.api.getPowerBtnIdx(true),null,'unknown button read became a default action');owner.state.buttons.dc=raw;assert.equal(await owner.api.getPowerBtnIdx(false),null,'unknown DC read borrowed the AC action');}
  owner.state.buttons.ac=0;owner.state.buttons.dc=null;assert.equal(await owner.api.getPowerBtnIdx(true),2);assert.equal(await owner.api.getPowerBtnIdx(false),null);
  for(const raw of [null,undefined,'',false,{},0,101,NaN]){owner.state.size=raw;assert.equal(await owner.api.readHibernateSize(),null,'unknown hibernate size became 50%');}
  owner.state.size=40;owner.state.buttons.ac=0;owner.state.buttons.dc=0;before=structuredClone(f.document().extensions.bootModes);
  owner.state.buttonMismatch=true;await assert.rejects(()=>owner.api.setPowerBtnIdx(true,3),/回读/);owner.state.buttonMismatch=false;assert.deepEqual(f.document().extensions.bootModes,before);
  owner.state.enabled=false;owner.state.hibernateMismatch=true;await assert.rejects(()=>owner.api.setHibernate(true),/回读/);owner.state.hibernateMismatch=false;assert.deepEqual(f.document().extensions.bootModes,before);
  owner.state.enabled=true;owner.state.sizeMismatch=true;await assert.rejects(()=>owner.api.setHibernateSize(65),/回读/);owner.state.sizeMismatch=false;assert.deepEqual(f.document().extensions.bootModes,before);
  owner.state.shellExit=5;for(const write of [()=>owner.api.setPowerBtnIdx(true,3),()=>owner.api.setHibernate(true),()=>owner.api.setHibernateSize(65)])await assert.rejects(write);owner.state.shellExit=0;assert.deepEqual(f.document().extensions.bootModes,before);
  owner.state.battery=false;const calls=owner.state.calls.length;await assert.rejects(()=>owner.api.setPowerBtnIdx(false,3),/电池/);assert.equal(owner.state.calls.length,calls);owner.state.battery=true;
  for(const write of [()=>owner.api.setPowerBtnIdx(true,9),()=>owner.api.setHibernate(null),()=>owner.api.setHibernateSize(NaN),()=>owner.api.setHibernateSize(Infinity)]){const calls=owner.state.calls.length;await assert.rejects(write);assert.equal(owner.state.calls.length,calls);}
  const options={origin:'boot-mode'};owner.state.afterWrite=()=>{options.origin='ordinary';};await owner.api.setPowerBtnIdx(true,3,options);owner.state.afterWrite=null;assert.deepEqual(f.document().extensions.bootModes,before);
  const ui=createSleepPowerUiFixture(owner);owner.state.buttons.ac=1;owner.state.shellExit=5;await ui.functions.onPwrBtn(true,3);assert.equal(ui.acBtnIdx.value,0,'failed UI write did not reread the actual button');assert.match(ui.msg.value,/电源按钮设置失败/);owner.state.shellExit=0;
  owner.state.buttons.ac=null;owner.state.buttonMismatch=true;await ui.functions.onPwrBtn(true,3);await new Promise(setImmediate);assert.equal(ui.acBtnIdx.value,null);owner.state.buttonMismatch=false;
  f.state.writeFailure=true;await ui.functions.onPwrBtn(true,2);assert.equal(ui.acBtnIdx.value,2);assert.equal(ui.msg.value,'');f.state.writeFailure=false;
  owner.state.enabled=false;ui.hibernateOn.value=false;ui.hibSize.value=null;const start=owner.state.calls.length;let acceptedHibernate=0;await ui.functions.onHibernate(true,()=>acceptedHibernate++);assert.equal(acceptedHibernate,1);assert.equal(ui.hibernateOn.value,true);await new Promise(setImmediate);assert.equal(ui.hibSize.value,owner.state.size);assert.equal(owner.state.calls.slice(start).filter(c=>c.kind==='shell'&&c.args[1]==='/size').length,0,'unknown hibernate size became an automatic 50% write');assert.equal(ui.msg.value,'');
  await ui.functions.onPwrBtn(true,2);assert.equal(ui.msg.value,'');
  for(const kind of ['future','revision','sleep-null','absent']){
   await f.repo.updateSettings(settings=>{if(kind==='absent')delete settings.extensions.bootModes;else{settings.extensions.bootModes=structuredClone(doc);if(kind==='future')settings.extensions.bootModes.schema=99;if(kind==='revision')settings.extensions.bootModes.revision=Number.MAX_SAFE_INTEGER;if(kind==='sleep-null')settings.extensions.bootModes.global.sleep=null;}});
   const stable=structuredClone(f.document().extensions.bootModes),writes=f.state.writes.length;assert.equal((await owner.api.setPowerBtnIdx(true,3)).saved,true);assert.deepEqual(f.document().extensions.bootModes,stable);assert.equal(f.state.writes.length,writes);
  }
  rows.push({mode,ordinaryFields:4,unknownReadsStayUnknown:true,sceneAndRuntimeOriginsIsolated:true,modeRepositoryFailureDoesNotBlockGlobalPlan:true});
 }
 return rows;
});
await test('explicit startup controller choices stay separate from ordinary toggles across four modes',async()=>{
 const separate=process.argv.includes('--ordinary-preferences-native-files')||process.argv.includes('--keep-startup-wires');
 const archive=path.join(out,'startup-controller.jsonl.gz'),wires=[];
 let wireBytes=0;
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs'); const nativeFiles=process.argv.includes('--ordinary-preferences-native-files');
 const fixtureFactory=nativeFiles?globalThis.__bootPreferenceFixtureFactory:createSettingsFixture;
 if(nativeFiles)assert(!process.argv.includes('--input-receipt-native-files'),'Explicit native preference scopes are mutually exclusive');
 assert.equal(typeof fixtureFactory,'function','Explicit native preferences require the owned native storage provider');
const code=await compileSettingsConsumer(process.cwd()),rows=[];
 try{
 for(const id of m.BOOT_MODE_IDS)for(const persona of ['disabled','steamdeck','dualsense-edge','elite'])for(const own of id==='global'?['follow']:['follow','off']){
  p.reset();p.settings.startupDesired={...p.settings.startupDesired,virtualGamepadPersona:persona,gyroPreset:'off'};
  p.settings.input.outputTarget={...p.settings.input.outputTarget,persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true};p.settings.input.gyroMotion.enabled=true;
  const baseline=await b.captureBootModeSnapshot(),draft=b.readStoredBootMode(p.settings,baseline);
  assert.equal(draft.global.input.persona,'disabled','startup draft must not adopt the ordinary toggle or startup cache');assert.equal(draft.global.gyro.motion.enabled,false,'temporary gyro ON is not startup intent');
  const legacy={schema:1,global:{},scenes:{}};
  const partial=b.readStoredBootMode({...p.settings,extensions:{bootModes:legacy}},baseline);
  assert.equal(partial.global.input.persona,undefined,'missing startup persona must not adopt the cache or fabricate an override');
  assert.equal(partial.global.gyro.motion.enabled,undefined);
  const explicitOff=b.readStoredBootMode({...p.settings,extensions:{bootModes:{...legacy,global:{input:{persona:'disabled'},gyro:{motion:{enabled:false}}}}}},baseline);
  assert.equal(explicitOff.global.input.persona,'disabled','saved startup OFF must remain authoritative');
  assert.equal(draft.activeSnapshot.input.persona,baseline.input.persona,'startup draft must preserve observed active input');
  draft.global.input.persona=persona;
  for(const scene of Object.values(draft.scenes))delete scene.overrides.input;
  if(own==='off')draft.scenes[id].overrides.input={persona:'disabled',outputTarget:{persona:'disabled',buttonMappingEnabled:false}};
  const live=JSON.stringify(p.settings.input);const saved=await b.saveBootModes(draft),chosen=await b.chooseBootMode(id,saved,true);
  const expected=own==='off'?'disabled':persona;assert.equal(p.settings.startupDesired.virtualGamepadPersona,expected);assert.equal(JSON.stringify(p.settings.input),live,'startup edit must not change current runtime input');
  const f=fixtureFactory(code,p.settings);let current=await f.repo.loadSettings(),startup=structuredClone(f.document().startupDesired),modes=structuredClone(f.document().extensions.bootModes);
  const result=await f.repo.compareAndSwapInputSettings(current.input.revision,{outputTarget:{persona:'elite',buttonMappingEnabled:true}},undefined,{origin:'ordinary'});assert.equal(result.ok,true);
  const disk=f.document();assert.deepEqual(disk.startupDesired,startup,'ordinary controller ON must not change explicit startup');assert.deepEqual(disk.extensions.bootModes,modes,'ordinary controller ON must not enter global mode memory');
  const file=path.join(out,'startup-controller-'+id+'-'+persona+'-'+own+'.json'),wire=JSON.stringify(disk);
  wireBytes+=Buffer.byteLength(wire)+1;
  assert(wireBytes<=16*1024*1024,'FIXTURE_STORAGE_FILE_BYTES: startup controller wires');
  if(separate)fs.writeFileSync(file,wire,{flag:'wx'});
  wires.push(wire);
  rows.push({mode:id,persona,own,...(separate?{file}:{archive:path.basename(archive),line:wires.length}),expectedPersona:expected,ordinaryToggleExcluded:true,liveInputUnchangedByStartupSave:true});
 }
 }catch(failure){
  if(!separate&&wires.length){
   try{
    const {gzipSync}=await import('node:zlib');
    const completed=rows.map(({archive,line,...metadata})=>({...metadata,settings:JSON.parse(wires[line-1])}));
    const body=JSON.stringify({status:'INCOMPLETE',pass:false,completed});
    assert(Buffer.byteLength(body)<=16*1024*1024,'FIXTURE_STORAGE_FILE_BYTES: incomplete controller wires');
    const compressed=gzipSync(body);
    assert(compressed.length<=16*1024*1024,'FIXTURE_STORAGE_FILE_BYTES: compressed controller wires');
    fs.writeFileSync(path.join(out,'startup-controller.incomplete.json.gz'),compressed,{flag:'wx'});
   }catch(error){
    throw new AggregateError([failure,error],failure.message+'; partial evidence: '+error.message,{cause:failure});
   }
  }
  throw failure;
 }
 if(!separate){
  const {gzipSync}=await import('node:zlib');
  const compressed=gzipSync(wires.join('\n')+'\n');
  assert(compressed.length<=16*1024*1024,'FIXTURE_STORAGE_FILE_BYTES: startup controller archive');
  fs.writeFileSync(archive,compressed,{flag:'wx'});
 }
 const {readStartupWires}=await import('./boot_modes_fixture/startupWires.mjs');
 assert.deepEqual(readStartupWires(out,rows),wires,'Startup settings changed on disk');
 fs.writeFileSync(path.join(out,'EXPLICIT-STARTUP-NATIVE-WIRES.json'),JSON.stringify(rows,null,2)+'\n',{flag:'wx'});return rows;
});
await test('ordinary saved preferences follow global across four modes without adopting runtime or independent scenes',async()=>{
 if(process.argv.includes('--explicit-section-native-files')){
  const {runExplicitSectionIntent}=await import('./boot_modes_fixture/explicitSectionIntent.mjs');
  return await runExplicitSectionIntent(out,process.argv.slice(2),{native:globalThis.__bootModeSaveNative});
 }
 if(process.argv.includes('--ordinary-canonical-sources')){const {runOrdinarySourceParity}=await import('./boot_modes_fixture/preferenceOwner.mjs');return await runOrdinarySourceParity(out,process.argv.slice(2),{native:globalThis.__bootCanonicalNative,settingsSources:globalThis.__bootCanonicalSources});}
 if(process.argv.includes('--first-document-source-native')){const {runFirstDocumentSourceFileCases}=await import('./boot_modes_fixture/preferenceOwner.mjs');return await runFirstDocumentSourceFileCases(out,process.argv.slice(2));}
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
  const nativeFiles=process.argv.includes('--ordinary-preferences-native-files');
 const fixtureFactory=nativeFiles?globalThis.__bootPreferenceFixtureFactory:createSettingsFixture;
 if(nativeFiles)assert(!process.argv.includes('--input-receipt-native-files'),'Explicit native preference scopes are mutually exclusive');
 assert.equal(typeof fixtureFactory,'function','Explicit native preferences require the owned native storage provider');
const code=await compileSettingsConsumer(process.cwd()),rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();doc.boot=id;doc.global.background.ui.backgroundOpacity=72;doc.global.steamWallpaper.enabled=false;
  if(id!=='global')doc.scenes[id].overrides.background={ui:{backgroundOpacity:89}};
  const f=fixtureFactory(code,{extensions:{bootModes:doc},ui:{backgroundOpacity:72,steamDynamicWallpaperEnabled:false}});
  await f.repo.loadSettings();await f.repo.saveSettingsSection('ui',{backgroundOpacity:41,steamDynamicWallpaperEnabled:true});
  let disk=f.document();assert.equal(disk.ui.backgroundOpacity,41);assert.equal(disk.extensions.bootModes.global.background.ui.backgroundOpacity,41);assert.equal(disk.extensions.bootModes.global.steamWallpaper.enabled,true);
  assert.equal(disk.extensions.bootModes.revision,doc.revision+1);
  if(id!=='global')assert.equal(disk.extensions.bootModes.scenes[id].overrides.background.ui.backgroundOpacity,89);
  const revision=disk.extensions.bootModes.revision;
  await f.repo.saveSettingsSection('ui',{backgroundOpacity:89},undefined,{origin:'boot-mode'});
  disk=f.document();assert.equal(disk.ui.backgroundOpacity,89);assert.equal(disk.extensions.bootModes.global.background.ui.backgroundOpacity,41);assert.equal(disk.extensions.bootModes.revision,revision);
  // A normal edit of another field cannot capture the active scene's opacity.
  await f.repo.saveSettingsSection('ui',{backgroundBlur:13});disk=f.document();assert.equal(disk.extensions.bootModes.global.background.ui.backgroundOpacity,41);assert.equal(disk.extensions.bootModes.global.background.ui.backgroundBlur,13);
  const targetBefore=structuredClone(disk.extensions.bootModes.global.input);
  let saved=await f.repo.loadSettings();const temp=await f.repo.compareAndSwapInputSettings(saved.input.revision,{outputTarget:{...saved.input.outputTarget,persona:'steamdeck',buttonMappingEnabled:true}});assert.equal(temp.ok,true);
  assert.deepEqual(f.document().extensions.bootModes.global.input,targetBefore,'temporary virtual pad request is not a boot preference');
  const modeBefore=structuredClone(f.document().extensions.bootModes);f.state.writeFailure=true;
  await assert.rejects(()=>f.repo.saveSettingsSection('ui',{backgroundOpacity:14}));assert.deepEqual(f.document().extensions.bootModes,modeBefore,'failed ordinary save does not partly change the preset');
  f.state.writeFailure=false;
  rows.push({mode:id,globalOpacity:disk.extensions.bootModes.global.background.ui.backgroundOpacity,independentOpacity:id==='global'?null:disk.extensions.bootModes.scenes[id].overrides.background.ui.backgroundOpacity,runtimeDidNotReplaceGlobal:true,temporaryInputNotPromoted:true});
 }
 return rows;
});
await test('ordinary Steam appearance preferences follow four-mode global through the actual saved owner',async()=>{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const code=await compileSettingsConsumer(process.cwd()),require=createRequire(path.join(process.cwd(),'package.json'));
 const {transformSync}=require('esbuild'),rows=[];
 const helper={exports:{}};
 vm.runInNewContext(require('esbuild').buildSync({entryPoints:['src/bridge/bootModeGlobalPreferences.ts'],absWorkingDir:process.cwd(),bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:helper,exports:helper.exports,structuredClone,TextEncoder});
 for(const id of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();doc.boot=id;doc.global.steamAppearance={states:{Round:true,'Art Hero':true}};
  if(id!=='global')doc.scenes[id].overrides.steamAppearance={states:{Round:true}};
  const f=createSettingsFixture(code,{extensions:{bootModes:doc}});await f.repo.loadSettings();
  let revision=1,failSave=false,mismatch=false,beforeApply=null,beforeStatus=null;const calls=[];
  const snapshot={controlProtocol:2,packAvailable:true,packPrepared:true,packOwned:true,packRepairRequired:false,backendReloadRequired:false,targetId:'a'.repeat(16),revision:String(revision).padStart(64,'0'),linked:true,backendReady:false,backendProcessCount:0,steamRunning:false,configuredMatchesBackend:false,note:'memory owner',themes:[]};
  const api={fs:{exists:async()=>true},settingsStore:{location:async()=>({directory:'Q:/ymcc-memory-fixture/PowerControl'})},shell:{hidden:async()=>{throw Error('unexpected launch');},run:async(_program,args)=>{
   const action=args[args.indexOf('-Action')+1];calls.push(action);
   if(action==='Status'){if(beforeStatus){const run=beforeStatus;beforeStatus=null;await run();}return {exitCode:0,stdout:JSON.stringify({ok:true,snapshot}),stderr:''};}
   if(beforeApply){const run=beforeApply;beforeApply=null;await run();}
   if(action==='Apply'){
    const payload=JSON.parse(Buffer.from(args[args.indexOf('-Payload')+1],'base64').toString('utf8'));
    for(const [name,value]of Object.entries(payload.states))snapshot.themes.find(row=>row.name===name).configured=mismatch?!value:value;
   }else if(action==='Reset'||action==='Restore'){for(const row of snapshot.themes)row.configured=action==='Reset';}
   else throw Error('unexpected appearance action '+action);
   snapshot.revision=String(++revision).padStart(64,'0');
   return {exitCode:failSave?1:0,stdout:JSON.stringify({ok:!failSave,saved:true,snapshot,message:failSave?'saved but backend unconfirmed':'saved'}),stderr:''};
  }}};
  const module={exports:{}};
  vm.runInNewContext(transformSync(fs.readFileSync('src/bridge/steamAppearance.ts','utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,structuredClone,TextEncoder,TextDecoder,setTimeout,clearTimeout,performance,btoa,require:name=>{
   if(name==='./api')return api;if(name==='./ipc')return {invoke:async command=>{assert.equal(command,'steamAppearance.idlePolicy');return {supported:true,version:3,manualObservationProtocol:1,sharedSteamReadProtocol:1,processQuery:'Local\\YMCC.CssInventory.'+'a'.repeat(32),pid:42,birth:'100'};}};if(name==='./settingsRepository')return f.repo;if(name==='./bootModeGlobalPreferences')return helper.exports;if(name==='./powerLifecycleState')return {captureSharedPowerPublicationPermit:p.captureSharedPowerPublicationPermit};throw Error('unexpected appearance dependency '+name);
  }});
  snapshot.themes=module.exports.STEAM_APPEARANCE_THEMES.map(theme=>({name:theme.name,installed:true,configured:theme.name!=='Art Hero',backendEnabled:null,parameterCount:0,error:''}));
  const service=module.exports.steamAppearance,read=()=>service.read();
  let result=await service.apply(await read(),{Round:false});
  let saved=f.document().extensions.bootModes;
  assert.equal(saved.global.steamAppearance.states.Round,false,'ordinary appearance save did not update global startup preference');
  assert.equal(result.preferenceSaved,true);assert.equal(saved.global.steamAppearance.states['Art Hero'],true,'scene-only theme captured as global');
  if(id!=='global')assert.deepEqual(saved.scenes[id].overrides.steamAppearance,doc.scenes[id].overrides.steamAppearance);
  const global=structuredClone(saved.global.steamAppearance),savedRevision=saved.revision;
  await service.apply(await read(),{Round:true},{origin:'boot-mode'});assert.deepEqual(f.document().extensions.bootModes.global.steamAppearance,global);assert.equal(f.document().extensions.bootModes.revision,savedRevision);
  await service.apply(await read(),{Round:false},{origin:'runtime'});assert.deepEqual(f.document().extensions.bootModes.global.steamAppearance,global);
  await f.repo.updateSettings(settings=>{settings.extensions.bootModes.global.steamAppearance.states.Round=true;settings.extensions.bootModes.revision++;});
  const applies=calls.filter(c=>c==='Apply').length;result=await service.apply(await read(),{Round:false});
  assert.equal(result.preferenceSaved,true);assert.equal(f.document().extensions.bootModes.global.steamAppearance.states.Round,false);assert.equal(calls.filter(c=>c==='Apply').length,applies,'same saved choice repeated backend application to repair the preference');
  f.state.writeFailure=true;result=await service.apply(await read(),{Round:true});assert.equal(result.ok,true);assert.equal(result.saved,true);assert.equal(result.preferenceSaved,false);assert.match(result.message,/开机全局外观偏好未保存/);assert.equal(f.document().extensions.bootModes.global.steamAppearance.states.Round,false);f.state.writeFailure=false;
  result=await service.apply(await read(),{Round:true});assert.equal(result.preferenceSaved,true);assert.equal(f.document().extensions.bootModes.global.steamAppearance.states.Round,true);
  failSave=true;result=await service.apply(await read(),{Round:false});assert.equal(result.ok,false);assert.equal(result.saved,true);assert.equal(result.preferenceSaved,true);assert.equal(f.document().extensions.bootModes.global.steamAppearance.states.Round,false);failSave=false;
  const before=structuredClone(f.document().extensions.bootModes);mismatch=true;result=await service.apply(await read(),{Round:true});mismatch=false;assert.equal(result.preferenceSaved,false);assert.deepEqual(f.document().extensions.bootModes,before,'mismatched saved owner changed global preferences');
  const count=calls.length;await assert.rejects(()=>service.apply(snapshot,{Round:false},{origin:'invalid'}));assert.equal(calls.length,count,'invalid origin reached external owner');
  beforeApply=()=>f.repo.updateSettings(settings=>{settings.extensions.peerFuture={keep:true};settings.extensions.bootModes.scenes.steam.overrides.steamAppearance={states:{Round:true}};settings.extensions.bootModes.revision++;});
  await service.apply(await read(),{Round:true});saved=f.document().extensions.bootModes;assert.equal(f.document().extensions.peerFuture.keep,true);assert.equal(saved.scenes.steam.overrides.steamAppearance.states.Round,true);
  result=await service.reset('preset');assert.equal(result.preferenceSaved,true);assert(Object.values(f.document().extensions.bootModes.global.steamAppearance.states).every(v=>v===true));
  result=await service.reset('previous');assert.equal(result.preferenceSaved,true);assert(Object.values(f.document().extensions.bootModes.global.steamAppearance.states).every(v=>v===false));
  failSave=true;result=await service.reset('preset');assert.equal(result.ok,false);assert.equal(result.saved,true);assert.equal(result.preferenceSaved,true);failSave=false;
  const scriptCount=calls.length;await assert.rejects(()=>service.apply(snapshot,{Round:false},{origin:null}));assert.equal(calls.length,scriptCount);
  let releaseRead,enteredRead;const readEntered=new Promise(r=>enteredRead=r),readHeld=new Promise(r=>releaseRead=r);
  beforeStatus=async()=>{enteredRead();await readHeld;};
  const intent={Round:false},operation=service.apply(structuredClone(snapshot),intent);await readEntered;intent.Round=true;releaseRead();await operation;
  assert.equal(f.document().extensions.bootModes.global.steamAppearance.states.Round,false,'caller mutated ordinary intent during external read');
  await f.repo.updateSettings(settings=>{delete settings.extensions.bootModes.global.steamAppearance;});
  result=await service.apply(await read(),{Round:false});
  assert.equal(result.preferenceSaved,true);
  const reopened=createSettingsFixture(code,f.text());
  const partial=(await reopened.repo.loadSettings()).extensions.bootModes;
  assert.deepEqual(partial.global.steamAppearance,{states:{Round:false}});
  assert(m.normalizeBootModeDocument(partial,doc.global).unresolvedGlobal?.includes('steamAppearance'),'one theme confirmed the entire module');
  for(const kind of ['future','revision','shape','absent']){
   await f.repo.updateSettings(settings=>{if(kind==='absent')delete settings.extensions.bootModes;else {settings.extensions.bootModes=structuredClone(doc);if(kind==='future')settings.extensions.bootModes.schema=99;if(kind==='revision')settings.extensions.bootModes.revision=Number.MAX_SAFE_INTEGER;if(kind==='shape')settings.extensions.bootModes.global.steamAppearance={states:null};}});
   const protectedValue=structuredClone(f.document().extensions.bootModes),writes=f.state.writes.length;
   result=await service.apply(await read(),{Round:!snapshot.themes.find(row=>row.name==='Round').configured});
   assert.equal(result.preferenceSaved,kind==='absent');assert.deepEqual(f.document().extensions.bootModes,protectedValue);assert.equal(f.state.writes.length,writes);
  }
  rows.push({mode:id,ordinaryProjection:true,sceneAndRuntimeIsolated:true,noOpRepairsPreferenceWithoutBackendWrite:true,partialSaveHonest:true,independentPeerPreserved:true});
 }
 return rows;
});
await test('boot Steam appearance applies carry scene origin across all four modes',async()=>{
 const nativeCss=process.argv.includes('--appearance-native-owner');
 const psTransactions=process.argv.includes('--appearance-ps-transactions');
 if(psTransactions&&process.argv.some(arg=>arg.startsWith('--appearance-native-owner')||arg==='--appearance-owner'||arg.startsWith('--appearance-owner-')))throw Error('Choose one actual PS, native CSS or JS appearance owner scope');
 if(psTransactions){const {runAppearancePsTransactions}=await import('./boot_modes_fixture/appearancePsTransactions.mjs');return await runAppearancePsTransactions(out,process.argv.slice(2));}
 if(process.argv.includes('--appearance-native-owner-settings-wake')&&!nativeCss)throw Error('Native CSS settings-wake requires its scope');
 if(process.argv.includes('--appearance-native-owner-settings-boundary')&&!process.argv.includes('--appearance-native-owner-settings-wake'))throw Error('Native CSS settings boundary requires settings-wake');
 if(process.argv.includes('--appearance-native-owner-assignment-only')&&!nativeCss)throw Error('Native CSS assignment-only requires its scope');
 if(process.argv.includes('--appearance-native-owner-negative')&&!nativeCss)throw Error('Native CSS mutation control requires its scope');
 if(process.argv.includes('--appearance-native-owner-before')&&!nativeCss)throw Error('Native CSS original control requires its scope');
 if(nativeCss&&process.argv.includes('--appearance-owner'))throw Error('Choose one appearance owner scope');
 if(nativeCss){const {runCssNativeOwner}=await import('./boot_modes_fixture/cssNativeOwner.mjs');return await runCssNativeOwner(out,process.argv.slice(2));}
 if(process.argv.includes('--appearance-owner-before')&&!process.argv.includes('--appearance-owner'))throw Error('Appearance original control requires owner scope');
 if(process.argv.includes('--appearance-owner')){const {runAppearanceOwner}=await import('./boot_modes_fixture/appearanceOwner.mjs');return await runAppearanceOwner(out,process.argv.slice(2));}
 const rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();doc.boot=id;doc.global.steamAppearance={states:{Round:false}};
  await startMode(id,doc);const calls=p.calls.filter(c=>c.op==='appearance.apply');
  assert.equal(calls.length,1);assert.equal(calls[0].origin,'boot-mode');assert.equal(calls[0].scopedAppearanceRead,true);rows.push({mode:id,origin:calls[0].origin,scopedAppearanceRead:true});
 }
 p.reset();const doc=await fresh();doc.boot='global';doc.global.steamAppearance={states:{Round:false}};
 let release,heldReads=0;const blocked=new Promise(resolve=>release=resolve);
 p.hooks.appearanceRead=()=>{if(p.settings.extensions.bootModes?.revision===doc.revision+1){heldReads++;return blocked;}};
 try{
  const {receipt}=await startMode('global',doc);
  assert.equal(heldReads,1);
  assert(receipt.pending.some(message=>message.includes('Steam 美化预设读取超时')));
  assert.equal(p.calls.filter(c=>c.op==='appearance.apply').length,0);
  release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(p.calls.filter(c=>c.op==='appearance.apply').length,0);
 }finally{release();}
 return {rows,scopedTimeoutDispatchedNoWrite:true};
});
await test('startup normalization defers Steam appearance until the capture used for application',async()=>{
 const rows=[];
 for(const [id,kind] of [['global','matching'],['xbox','change'],['steam','change'],['xbox-steam','change'],['global','unconfigured']]){
  const {boot,model,ports:q}=await runtimeBundle(out);
  const snapshot=configured=>({themes:[{name:'Round',configured}]});
  const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
  doc.boot=id;doc.bootEnabled=true;
  const requested=kind==='unconfigured'?{}:{Round:kind==='matching'};
  doc.global.steamAppearance={states:requested};
  if(kind!=='unconfigured')q.settings.extensions.bootModes=structuredClone(doc);
  const baseMouseReads=q.state.mouseReads,reads=[];
  q.state.appearance=snapshot(false);
  q.hooks.mouseRead=()=>{if(q.state.mouseReads===baseMouseReads+2)q.state.appearance=snapshot(true);};
  q.hooks.appearanceRead=()=>{
   const revision=q.settings.extensions.bootModes?.revision;
   reads.push(revision===doc.revision?`capture-${q.state.mouseReads-baseMouseReads}`:'scene-apply');
  };
  await boot.restoreSelectedBootMode();
  const changed=kind==='change';
  assert.deepEqual(reads,changed?['capture-2','scene-apply']:['capture-2'],`${id}/${kind}`);
  const saved=q.settings.extensions.bootModes;
  assert.equal(saved.current,id);
  assert.deepEqual(saved.global.steamAppearance.states,requested);
  assert.deepEqual(saved.activeSnapshot.steamAppearance.states,{Round:!changed});
  const writes=q.calls.filter(c=>c.op==='appearance.apply');
  assert.equal(writes.length,Number(changed));
  if(changed){assert.deepEqual(writes[0].value,requested);assert.equal(writes[0].scopedAppearanceRead,true);}
  assert(!q.calls.some(c=>c.op.startsWith('steam.')));
  const firstReads=[...reads];
  await boot.restoreSelectedBootMode();
  assert.deepEqual(reads,firstReads);
  assert.equal(q.calls.filter(c=>c.op==='appearance.apply').length,Number(changed));
  q.hooks.appearanceRead=()=>{reads.push('explicit');};
  assert.deepEqual((await boot.captureBootModeSnapshot()).steamAppearance.states,{Round:true});
  assert.equal(reads.at(-1),'explicit');
  rows.push({mode:id,kind,reads:firstReads,writes:writes.length});
 }
 return {rows,sameBootReplayReads:0,explicitCaptureRetained:true};
});
await test('external priority global memory survives every boot mode and legacy snapshots',async()=>{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const settingsCode=await compileSettingsConsumer(process.cwd());
 const f=createSettingsFixture(settingsCode,{input:{revision:3,ownership:{externalControllerPriority:true,otherPolicy:'keep'},gameOverride:{identity:'game-A',outputTarget:{persona:'elite'}}}});
 const first=await f.repo.loadSettings();assert.equal(first.input.ownership.externalControllerPriority,true);
 const saved=await f.repo.compareAndSwapInputSettings(first.input.revision,{ownership:{externalControllerPriority:false}});assert.equal(saved.ok,true);
 assert.deepEqual(saved.value.gameOverride,first.input.gameOverride);assert.deepEqual(saved.value.outputTarget,first.input.outputTarget);
 const reopened=createSettingsFixture(settingsCode,f.document());assert.equal((await reopened.repo.loadSettings()).input.ownership.externalControllerPriority,false);
 assert.equal((await reopened.repo.loadSettings()).input.ownership.otherPolicy,'keep');
 const rows=[];
 for(const enabled of [false,true])for(const id of m.BOOT_MODE_IDS){
  p.reset();p.settings.input.ownership={externalControllerPriority:enabled,futureOwnership:{keep:true}};
  const base=await baseline();assert.equal(base.input.ownership?.externalControllerPriority,undefined,'live boot capture must not own global external priority');
  const doc=m.createBootModeDocument(base);
  doc.global.input.ownership={externalControllerPriority:!enabled,frontendIsolationEnabled:true};
  doc.activeSnapshot.input.ownership={externalControllerPriority:!enabled};
  for(const scene of Object.values(doc.scenes)){scene.overrides.input={...scene.overrides.input,ownership:{externalControllerPriority:!enabled}};scene.rememberedOverrides={input:{ownership:{externalControllerPriority:!enabled}}};}
  doc.presets.global={legacy:{name:'legacy',overrides:{input:{ownership:{externalControllerPriority:!enabled}}}}};
  const normalized=m.normalizeBootModeDocument(doc,base);
  assert.equal(normalized.global.input.ownership?.externalControllerPriority,undefined);
  for(const scene of Object.values(normalized.scenes)){assert.equal(scene.overrides.input?.ownership?.externalControllerPriority,undefined);assert.equal(scene.rememberedOverrides?.input?.ownership?.externalControllerPriority,undefined);}
  assert.equal(normalized.presets.global.legacy.overrides.input?.ownership?.externalControllerPriority,undefined);
  stored(doc);await startMode(id,doc);
  assert.equal(p.settings.input.ownership.externalControllerPriority,enabled,'mode/startup must preserve current global external priority');
  assert.deepEqual(p.settings.input.ownership.futureOwnership,{keep:true});rows.push({enabled,id});
 }
 for(const enabled of [false,true]){
  p.reset();p.settings.input.ownership={externalControllerPriority:enabled,rollbackSentinel:'global'};
  const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',ownership:{externalControllerPriority:!enabled}};
  stored(doc);p.faults['mouse.backend']=1;
  await assert.rejects(startMode('steam',doc),error=>{assert.equal(error.failedStep,'mouse-start');assert(error.rollback.every(item=>item.ok));return true;});
  assert.equal(p.settings.input.ownership.externalControllerPriority,enabled);assert.equal(p.settings.input.ownership.rollbackSentinel,'global');
  for(const call of p.calls.filter(call=>call.op==='input.cas'))assert.equal(call.value.patch.ownership?.externalControllerPriority,undefined,'neither apply nor rollback may write global external priority');
 }
 return {globalRoundTrip:true,gameOverlayPreserved:true,rollbackCases:2,modeCombinations:rows};
});
await test('touch summon relative defaults and migration across four boot modes',async()=>{
 const base=await baseline();base.touch={profiles:{}};const doc=m.createBootModeDocument(base);
 for(const id of m.BOOT_MODE_IDS)for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){
  const profile=m.resolveBootMode(doc,id).touch.profiles[persona];assert.equal(profile.summonPosition,'opposite');assert.equal(profile.summonEnabled,true);assert.equal(profile.autoHideSeconds,15);
 }
 const legacy=structuredClone(doc);
 for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){const profile=legacy.global.touch.profiles[persona];delete profile.summonPlacementVersion;profile.summonPosition='right';profile.summonEnabled=false;profile.scale=135;}
 legacy.scenes.xbox.overrides.touch={profiles:{elite:{summonPosition:'off',summonEnabled:false,scale:125}}};
 const normalized=m.normalizeBootModeDocument(legacy,base);
 for(const id of m.BOOT_MODE_IDS)for(const persona of ['disabled','steamdeck','dualsense-edge','elite'])assert.equal(m.resolveBootMode(normalized,id).touch.profiles[persona].summonPosition,'opposite');
 assert.equal(normalized.global.touch.profiles.steamdeck.scale,135);assert.equal(normalized.scenes.xbox.overrides.touch.profiles.elite.scale,125);
 for(const persona of ['disabled','steamdeck','dualsense-edge','elite'])normalized.global.touch.profiles[persona].summonPosition='same';
 for(const id of ['xbox','steam','xbox-steam'])delete normalized.scenes[id].overrides.touch;
 const saved=m.normalizeBootModeDocument(normalized,base);for(const id of m.BOOT_MODE_IDS)for(const persona of ['disabled','steamdeck','dualsense-edge','elite'])assert.equal(m.resolveBootMode(saved,id).touch.profiles[persona].summonPosition,'same');
 saved.global.touch.profiles.disabled.summonPosition='off';saved.global.touch.profiles.disabled.summonEnabled=false;
 assert.equal(m.normalizeBootModeDocument(saved,base).global.touch.profiles.disabled.summonPosition,'off');
 const runtime=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();for(const persona of ['disabled','steamdeck','dualsense-edge','elite'])p.state.touch[persona]={...p.screenTouchpadDefaults(persona),summonPosition:'same',summonPlacementVersion:1,summonEnabled:true,autoHideSeconds:60};
  const runtimeBase=await baseline();runtimeBase.touch={profiles:{}};const template=m.createBootModeDocument(runtimeBase);stored(template);
  const applied=await startMode(id,template);
  for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){
   assert.equal(p.state.touch[persona].autoHideSeconds,15);
   assert.equal(p.state.touch[persona].summonPosition,'opposite');
  }
  for(const call of p.calls.filter(call=>call.op==='touch.saveProfiles'))for(const patch of Object.values(call.value.profiles))for(const key of ['layout','leftMode','rightMode','singleMode'])assert.equal(patch[key],undefined);
  runtime.push({mode:id,touchWrites:p.calls.filter(call=>call.op==='touch.saveProfiles').length,errors:applied.receipt.pending.filter(item=>item.includes('屏幕触摸'))});
 }
 return {bootModes:4,personaProfiles:4,oldAbsoluteAndOffMigrated:true,newPlayerEditsPreserved:true,runtime};
});
await test('sleep guard timeout config preserves shared defaults and partial saves',async()=>{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const code=await compileSettingsConsumer(process.cwd());
 const saved={sleep:{pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnNonUserWake:true}};
 const f=createSettingsFixture(code,saved);await f.repo.loadSettings();
 assert.equal(f.repo.normalizeSettings(saved).sleep.retryOnSleepTimeout,true);
 await f.repo.saveSettingsSection('sleep',{retryOnSleepTimeout:true});
 await f.repo.saveSettingsSection('sleep',{retryOnEntryFailure:true});
 assert.equal(f.document().sleep.retryOnSleepTimeout,true);assert.equal(f.document().sleep.retryOnNonUserWake,true);assert.equal(f.document().sleep.pauseGameOnSleep,false);
 const reopened=createSettingsFixture(code,f.document());assert.equal((await reopened.repo.loadSettings()).sleep.retryOnSleepTimeout,true);
 const {createRequire}=await import('node:module'),require=createRequire(path.resolve('package.json')),ts=require('typescript');
 const bridge=fs.readFileSync('src/bridge/yeman.ts','utf8'),ast=ts.createSourceFile('actual.ts',bridge,ts.ScriptTarget.Latest,true);
 const names=['sleepGuardGet','sleepGuardSetConfig'];
 const selected=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(ast).replace(/^export\s+/,''));
 assert.equal(selected.length,names.length);
 const js=require('esbuild').transformSync(selected.join('\n'),{loader:'ts',format:'cjs'}).code;
 const calls=[];let reply={enabled:false,mode:'custom',pauseGameOnSleep:false,retryOnEntryFailure:false,resleepEnabled:true};
 const bootPreferences={exports:{}};
 vm.runInNewContext(require('esbuild').buildSync({entryPoints:['src/bridge/bootModeGlobalPreferences.ts'],absWorkingDir:process.cwd(),bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:bootPreferences,exports:bootPreferences.exports,structuredClone,TextEncoder});
 const api=new Function('invoke','captureBootPreferenceWrite',js+';return {sleepGuardGet,sleepGuardSetConfig};')(async(cmd,value)=>{calls.push({cmd,value});return reply;},bootPreferences.exports.captureBootPreferenceWrite);
 const compat=await api.sleepGuardGet();assert.equal(compat.retryOnSleepTimeout,true);assert.equal(compat.retryOnEntryFailure,false);assert.equal(compat.retryOnNonUserWake,true);
 reply={...reply,retryOnSleepTimeout:true,retryOnNonUserWake:false};assert.equal((await api.sleepGuardGet()).retryOnSleepTimeout,true);assert.equal((await api.sleepGuardGet()).retryOnNonUserWake,false);
 reply=true;await api.sleepGuardSetConfig({retryOnSleepTimeout:true});assert.deepEqual(calls.at(-1),{cmd:'sleepGuard.setConfig',value:{retryOnSleepTimeout:true}});
 for(const invalidReceipt of [false,null,{ok:false}]){reply=invalidReceipt;await assert.rejects(api.sleepGuardSetConfig({retryOnSleepTimeout:false}),/未确认睡眠保护/);}
 for(const enabled of [false,true]){
  p.reset();p.settings.sleep={mode:'custom',pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnNonUserWake:false,retryOnSleepTimeout:enabled};
  const doc=await fresh();assert.equal(doc.global.sleep,undefined);
  doc.scenes.steam.overrides.sleep={config:{retryOnSleepTimeout:!enabled}};
  const initialSource=(await b.loadBootModes({editorOnly:true})).initialSource;const reopened=await b.saveBootModes(doc,doc.revision,initialSource);stored(reopened);
  const result=await startMode('steam',reopened);assert.equal(result.document.current,'steam');
  assert(!p.calls.some(c=>c.op==='sleep.config'));
  assert.equal(p.settings.sleep.retryOnSleepTimeout,enabled);
  assert.equal(p.settings.extensions.bootModes.activeSnapshot.sleep,undefined);
  const bad=structuredClone(reopened);bad.global.sleep={config:{retryOnSleepTimeout:'true'}};assert.equal(m.normalizeBootModeDocument(bad,doc.global).global.sleep,undefined);
 }
 return {currentDefaultRetryOnSleepTimeout:true,explicitChoicesPreserved:true,partialSaveAndReload:true,legacyModeOverrideIgnored:true,nativeExecution:'NOT_RUN'};
});
const startupOnly=c=>c.op.startsWith('startup.')||c.op==='ipc.bootMode.legacyStartup.retire'||c.op==='ipc.steam.links.config.get'&&c.value.key==='steamscale'||c.op==='joy.startup'&&c.value===false||c.op==='fx.set'&&c.value===false||c.op==='addon.set'&&c.value.enabled===false||c.op==='legacy.desktop.remove'&&c.value==='桌面模式-开机设置为桌面模式'||c.op==='registry.read'&&c.value.hive==='HKCU'&&c.value.key===String.raw`Software\Microsoft\Windows\CurrentVersion\Run`&&c.value.name==='Joyxoff';

const gameState=()=>JSON.stringify({profiles:p.settings.gameProfiles,games:p.settings.games});
await test('new documents disable startup application; schema 1 legacy missing bootEnabled preserves startup',async()=>{
 const doc=await fresh();assert.equal(doc.bootEnabled,false);const legacy=structuredClone(doc);delete legacy.bootEnabled;legacy.boot='steam';assert.equal(m.normalizeBootModeDocument(legacy,doc.global).bootEnabled,true);
 assert.equal(m.normalizeBootModeDocument({...legacy,bootEnabled:false},doc.global).bootEnabled,false);
 assert.equal(m.normalizeBootModeDocument(null,doc.global).bootEnabled,false);
});
await test('FxSound defaults off in all four modes and scenes follow global',async()=>{
 const base=await baseline();base.audioOptimization={enabled:true};const doc=m.createBootModeDocument(base);
 assert.equal(doc.audioDefaultsVersion,1);
 for(const id of Object.keys(doc.scenes))assert.equal(doc.scenes[id].overrides.audioOptimization,undefined);
 assert.equal(doc.global.audioOptimization.enabled,false);
 for(const enabled of [false,true]){
  doc.global.audioOptimization.enabled=enabled;
  for(const id of m.BOOT_MODE_IDS)assert.equal(m.resolveBootMode(doc,id).audioOptimization.enabled,enabled);
 }
 assert.equal(doc.activeSnapshot.audioOptimization.enabled,true);assert.equal(base.audioOptimization.enabled,true);
 return {defaults:{global:false,xbox:false,steam:false,'xbox-steam':false},scenesFollowGlobal:true,observedRuntimePreserved:true};
});
await test('legacy audio defaults migrate once without overriding explicit choices or later follow-global edits',async()=>{
 const doc=await fresh(),legacy=structuredClone(doc);delete legacy.audioDefaultsVersion;
 for(const id of ['xbox','steam','xbox-steam'])delete legacy.scenes[id].overrides.audioOptimization;
 const reorder=value=>Array.isArray(value)?value.map(reorder):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,reorder(value[key])])):value;const fromDisk=m.normalizeBootModeDocument(reorder(legacy),doc.global);assert.equal(fromDisk.scenes.xbox.overrides.input,undefined);assert.equal(fromDisk.scenes.xbox.overrides.touch,undefined);
 const before=JSON.stringify(legacy),next=m.normalizeBootModeDocument(legacy,doc.global);assert.equal(JSON.stringify(legacy),before);
 for(const id of m.BOOT_MODE_IDS)assert.equal(m.resolveBootMode(next,id).audioOptimization.enabled,false);
 legacy.global.audioOptimization.enabled=true;
 legacy.scenes.steam.overrides.audioOptimization={enabled:false};
 legacy.scenes.xbox.overrides.audioOptimization={enabled:true};
 for(const version of [undefined,1]){
  if(version!==undefined)legacy.audioDefaultsVersion=version;
  const custom=m.normalizeBootModeDocument(legacy,doc.global);
  assert.equal(m.resolveBootMode(custom,'global').audioOptimization.enabled,true);
  assert.equal(m.resolveBootMode(custom,'steam').audioOptimization.enabled,true);
  assert.equal(custom.scenes.xbox.overrides.audioOptimization,undefined);
  assert.equal(custom.scenes['xbox-steam'].overrides.audioOptimization,undefined);
  assert.equal(m.resolveBootMode(custom,'xbox-steam').audioOptimization.enabled,true);
 }
 next.scenes.steam.overrides.audioOptimization={enabled:false};m.setBootModeModuleScope(next,'xbox-steam','audioOptimization',false);
 const reopened=m.normalizeBootModeDocument(next,doc.global);assert.equal(reopened.scenes['xbox-steam'].overrides.audioOptimization,undefined);assert.equal(m.resolveBootMode(reopened,'steam').audioOptimization.enabled,false);
 return {oneTimeMigration:true,explicitEditsPreserved:true,followGlobalPreserved:true};
});
await test('saved FxSound choices survive an unrelated editor save and startup across all modes',async ready=>{
 await ready();
 const rows=[];
 for(const global of [false,true])for(const id of m.BOOT_MODE_IDS){
  p.reset();
  const doc=await fresh();delete doc.audioDefaultsVersion;
  doc.global.audioOptimization={enabled:global};
  doc.scenes.xbox.overrides.audioOptimization={enabled:!global};
  doc.scenes.steam.overrides.audioOptimization={enabled:global};
  doc.scenes['xbox-steam'].rememberedOverrides={audioOptimization:{enabled:!global}};
  stored(doc);p.calls.length=0;
  const draft=(await b.loadBootModes({editorOnly:true})).document;
  draft.global.background.ui.backgroundOpacity=.41;
  await b.saveBootModes(draft);
  const reopened=(await b.loadBootModes({editorOnly:true})).document;
  assert(!p.calls.some(c=>c.op==='ipc.fxsound.setEnabled'));
  const expected=global;
  const {document}=await startMode(id,reopened);
  assert.deepEqual(document.global.audioOptimization,doc.global.audioOptimization);
  for(const mode of Object.keys(doc.scenes)){
   assert.equal(document.scenes[mode].overrides.audioOptimization,undefined);
   assert.equal(document.scenes[mode].rememberedOverrides?.audioOptimization,undefined);
  }
  assert.deepEqual(p.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').map(c=>c.value.enabled),expected?[true]:[]);
  rows.push({global,id,expected});
 }
 return rows;
});
await test('FxSound cannot be restored as a per-mode choice after shared migration',async ready=>{
 await ready();
 p.reset();
 const doc=await fresh();
 const choices={xbox:false,steam:true,'xbox-steam':true};
 doc.global.audioOptimization={enabled:false};
 for(const [id,enabled] of Object.entries(choices))doc.scenes[id].overrides.audioOptimization={enabled};
 stored(doc);p.calls.length=0;
 const reopen=async()=> (await b.loadBootModes({editorOnly:true})).document;
 let draft=await reopen();
 for(const id of Object.keys(choices))m.setBootModeModuleScope(draft,id,'audioOptimization',false);
 await b.saveBootModes(draft);
 for(const enabled of [false,true]){
  draft=await reopen();
  assert.equal(draft.global.audioOptimization.enabled,enabled);
  for(const [id,prior] of Object.entries(choices)){
   assert.equal(draft.scenes[id].overrides.audioOptimization,undefined);
   assert.equal(draft.scenes[id].rememberedOverrides?.audioOptimization,undefined);
   assert.equal(m.resolveBootMode(draft,id).audioOptimization.enabled,enabled);
  }
  if(!enabled){draft.global.audioOptimization.enabled=true;await b.saveBootModes(draft);}
 }
 for(const id of Object.keys(choices))m.setBootModeModuleScope(draft,id,'audioOptimization',true);
 await b.saveBootModes(draft);
 const restored=await reopen();
 assert.equal(restored.global.audioOptimization.enabled,true);
 for(const id of Object.keys(choices))assert.equal(m.resolveBootMode(restored,id).audioOptimization.enabled,true);
 assert(!p.calls.some(c=>c.op==='ipc.fxsound.setEnabled'));
 return choices;
});
await test('FxSound startup follows the global switch in all four modes by default',async()=>{
 const stop=await p.startAppPowerWatch();try{
 const rows=[];
 for(const enabled of [false,true])for(const id of m.BOOT_MODE_IDS){
  p.reset();
  const doc=await fresh();
  if(enabled)doc.global.audioOptimization.enabled=true;
  stored(doc);
  p.calls.length=0;
  await startMode(id,doc);
  const writes=p.calls.filter(c=>c.op==='ipc.fxsound.setEnabled');
  assert.deepEqual(writes.map(write=>write.value.enabled),enabled?[true]:[]);
  await b.loadBootModes({editorOnly:true});
  assert.equal(p.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').length,writes.length);
  rows.push({id,enabled,onRequests:writes.length});
 }return {rows,noAudioWritesFromEditor:true,noForcedOffForManualInstances:true};
 }finally{stop();}
});
const oldSteamInput={persona:'steamdeck',mouse:'steamdeck',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true}};
const oldSteamTouch={profiles:{steamdeck:{masterEnabled:true,summonPosition:'off',standaloneSpecialMode:'off',specialMask:3,rearMask:0,summonEnabled:false,specialEnabled:true,rearEnabled:false,enabled:true,layout:'dual',singleMode:'mouse',leftMode:'steamdeck',rightMode:'steamdeck',transparency:80,mouseSensitivity:100,scale:100,touchFeedback:'medium',autoHideSeconds:60}}};
await test('all four modes default virtual output OFF and Steam 3/4 enable standalone Steam special keys',async()=>{
 const base=await baseline();for(const persona of ['disabled','elite','steamdeck','dualsense-edge']){const current=structuredClone(base);current.input.persona=persona;current.input.outputTarget.persona=persona;if(persona==='steamdeck')current.input.mouse='steamdeck';const original=structuredClone(current),doc=m.createBootModeDocument(current);assert.deepEqual(current,original);assert.deepEqual(doc.activeSnapshot,current);assert.equal(doc.controllerDefaultsVersion,2);
 for(const id of m.BOOT_MODE_IDS){const next=m.resolveBootMode(doc,id);assert.equal(next.input.persona,'disabled');assert.equal(next.input.outputTarget.persona,'disabled');assert.equal(next.input.outputTarget.buttonMappingEnabled,false);if(id!=='global')assert.equal(doc.scenes[id].overrides.input,undefined);}
 for(const id of ['steam','xbox-steam']){const profile=m.resolveBootMode(doc,id).touch.profiles.disabled;assert.equal(profile.masterEnabled,true);assert.equal(profile.standaloneSpecialMode,'steamdeck');assert.equal(profile.specialMask,0);assert.equal(profile.specialEnabled,false);assert.equal(profile.enabled,false);assert.equal(profile.layout,'off');}
 doc.scenes.steam.overrides.touch.profiles.disabled.standaloneSpecialMode='off';assert.equal(doc.scenes['xbox-steam'].overrides.touch.profiles.disabled.standaloneSpecialMode,'steamdeck');doc.global.input.persona='dualsense-edge';for(const id of ['xbox','steam','xbox-steam'])assert.equal(m.resolveBootMode(doc,id).input.persona,'dualsense-edge');
 }return {order:m.BOOT_MODE_IDS,defaultPersonas:['disabled','disabled','disabled','disabled'],standaloneSteamKeys:true,globalEditsFollowed:true,independentCopies:true};
});
await test('old factory SD migrates once to global input and standalone Steam keys while explicit edits and follow-global stay intact',async()=>{
 const doc=await fresh(),rows=[];
 for(const version of [undefined,1]){const legacy=structuredClone(doc);if(version===undefined)delete legacy.controllerDefaultsVersion;else legacy.controllerDefaultsVersion=version;for(const id of ['xbox','steam','xbox-steam']){legacy.scenes[id].overrides.input=structuredClone(oldSteamInput);legacy.scenes[id].overrides.touch=structuredClone(oldSteamTouch);}
 const before=JSON.stringify(legacy),next=m.normalizeBootModeDocument(legacy,doc.global);assert.equal(JSON.stringify(legacy),before);assert.equal(next.controllerDefaultsVersion,2);for(const id of m.BOOT_MODE_IDS)assert.equal(m.resolveBootMode(next,id).input.persona,'disabled');assert.equal(next.scenes.xbox.overrides.touch,undefined);for(const id of ['steam','xbox-steam'])assert.equal(next.scenes[id].overrides.touch.profiles.disabled.standaloneSpecialMode,'steamdeck');assert.deepEqual(m.normalizeBootModeDocument(next,doc.global),next);
 for(const id of ['xbox','steam','xbox-steam']){legacy.scenes[id].overrides.input={...structuredClone(oldSteamInput),customPreserve:true};legacy.scenes[id].overrides.touch={profiles:{disabled:{standaloneSpecialMode:'ps5',scale:130}}};}const custom=m.normalizeBootModeDocument(legacy,doc.global);for(const id of ['xbox','steam','xbox-steam']){assert.equal(m.resolveBootMode(custom,id).input.persona,'steamdeck');assert.equal(custom.scenes[id].overrides.input.customPreserve,true);assert.equal(custom.scenes[id].overrides.touch.profiles.disabled.standaloneSpecialMode,'ps5');}
 for(const id of ['steam','xbox-steam']){m.setBootModeModuleScope(next,id,'input',false);m.setBootModeModuleScope(next,id,'touch',false);}const reopened=m.normalizeBootModeDocument(next,doc.global);for(const id of ['steam','xbox-steam']){assert.equal(reopened.scenes[id].overrides.input,undefined);assert.equal(reopened.scenes[id].overrides.touch,undefined);m.setBootModeModuleScope(reopened,id,'touch',true);assert.equal(reopened.scenes[id].overrides.touch.profiles.disabled.standaloneSpecialMode,'steamdeck');}
 const savedCustom=structuredClone(doc);savedCustom.scenes.steam.overrides.input=structuredClone(oldSteamInput);assert.deepEqual(m.normalizeBootModeDocument(savedCustom,doc.global).scenes.steam.overrides.input,oldSteamInput,'version 2 explicit SD must not be reset');rows.push({version:version??'unversioned',migrated:true,customPreserved:true,followGlobalPreserved:true});}
 const follow=structuredClone(doc);follow.controllerDefaultsVersion=1;follow.scenes.steam.overrides={};assert.equal(m.normalizeBootModeDocument(follow,doc.global).scenes.steam.overrides.touch,undefined,'v1 explicit follow must not gain a forced touch module');return rows;
});
await test('legacy inherited Xbox modules upgrade once while explicit edits and a later follow-global choice survive save and reload',async()=>{
 const doc=await fresh(),legacy=structuredClone(doc);delete legacy.xboxDefaultsVersion;
 for(const id of ['xbox','xbox-steam'])legacy.scenes[id].overrides={};
 const before=JSON.stringify(legacy),upgraded=m.normalizeBootModeDocument(legacy,doc.global);assert.equal(JSON.stringify(legacy),before);assert.equal(upgraded.xboxDefaultsVersion,1);
 assert.deepEqual(m.resolveBootMode(upgraded,'xbox').input,doc.global.input);assert.equal(m.resolveBootMode(upgraded,'xbox-steam').input.persona,'disabled');
 m.setBootModeModuleScope(upgraded,'xbox','input',false);m.setBootModeModuleScope(upgraded,'xbox','touch',false);
 const initialSource=(await b.loadBootModes({editorOnly:true})).initialSource;const saved=await b.saveBootModes(upgraded,upgraded.revision,initialSource),reopened=m.normalizeBootModeDocument(saved,doc.global);assert.equal(m.resolveBootMode(reopened,'xbox').input.persona,doc.global.input.persona);assert.equal(reopened.scenes.xbox.overrides.touch,undefined);
 legacy.scenes.xbox.overrides.input={persona:'dualsense-edge',mouse:'off'};legacy.scenes.xbox.overrides.touch={profiles:{steamdeck:{enabled:false,layout:'off'}}};
 const custom=m.normalizeBootModeDocument(legacy,doc.global);assert.equal(m.resolveBootMode(custom,'xbox').input.persona,'dualsense-edge');assert.equal(m.resolveBootMode(custom,'xbox').touch.profiles.steamdeck.layout,'off');assert.equal(m.resolveBootMode(custom,'xbox-steam').input.persona,'disabled');
 return {oneTimeInheritedUpgrade:true,explicitEditsPreserved:true,followGlobalRoundTrip:true};
});
await test('both Xbox next-boot choices prepare requested platforms and default OFF without hot input/touch changes, and retain actual repair failures',async ready=>{
 await ready();
 const rows=[];for(const id of ['xbox','xbox-steam']){
  p.reset();const doc=await fresh(),input=structuredClone(p.settings.input),touch=structuredClone(p.state.touch),games=gameState();stored(doc);p.calls.length=0;
  const saved=await b.chooseBootMode(id,doc,true);assert.equal(saved.boot,id);assert.equal(p.state.xbox,true);assert.equal(p.state.steam,id==='xbox-steam');assert.equal(p.settings.startupDesired.virtualGamepadPersona,'disabled');assert.deepEqual(p.settings.input,input);assert.deepEqual(p.state.touch,touch);assert.equal(gameState(),games);assert(!p.calls.some(c=>c.op==='touch.set'||c.op==='touch.saveProfiles'||c.op==='input.cas'));
  p.faults['startup.xbox']=1;const failed=await b.chooseBootMode(id,saved,true);assert.match(failed.bootNotice,/Windows 开机配置/);assert.equal(failed.bootEnabled,true);assert.deepEqual(p.settings.input,input);rows.push({id,nextPersona:'disabled',xboxRepairAttempted:true,steamPrepared:id==='xbox-steam',hotInputWrites:0,hotTouchWrites:0,failureVisible:true});
 }return rows;
});
await test('first combined-mode selection persists OFF and standalone Steam keys without requiring an earlier preset save',async()=>{
 const before=structuredClone(p.settings.input),overview=await b.loadBootModes({overviewOnly:true});assert.equal(overview.requiresCapture,true);assert.equal(p.settings.extensions.bootModes,undefined);
 const full=await b.loadBootModes(),saved=await b.chooseBootMode('xbox-steam',full.document,true);
 assert.equal(saved.boot,'xbox-steam');assert.equal(p.settings.extensions.bootModes.bootEnabled,true);assert.equal(p.settings.startupDesired.virtualGamepadPersona,'disabled');assert.equal(m.resolveBootMode(p.settings.extensions.bootModes,'xbox-steam').input.persona,'disabled');assert.equal(p.settings.extensions.bootModesAppliedBoot,'fixture-windows-boot-1');assert.deepEqual(p.settings.input,before);
 const reopened=await b.loadBootModes({overviewOnly:true});assert.equal(m.resolveBootMode(reopened.document,'xbox-steam').input.persona,'disabled');assert.equal(m.resolveBootMode(reopened.document,'xbox-steam').touch.profiles.disabled.standaloneSpecialMode,'steamdeck');
 return {initialPresetSaveRequired:false,sceneAndNativeIntentWrittenTogether:true,currentInputUnchanged:true};
});
await test('legacy missing applied snapshots never turn default OFF input back into the currently running persona on edit',async()=>{
 const rows=[];for(const id of ['steam','xbox-steam'])for(const shape of ['missing','partial','empty-input']){
  p.reset();const doc=await fresh();delete doc.xboxDefaultsVersion;doc.current=id;doc.boot=id;doc.bootEnabled=true;delete doc.controllerDefaultsVersion;doc.scenes.steam.overrides={};doc.scenes['xbox-steam'].overrides={};
  if(shape==='missing')delete doc.activeSnapshot;else if(shape==='partial')delete doc.activeSnapshot.input;else doc.activeSnapshot.input={};stored(doc);
  const overview=await b.loadBootModes({overviewOnly:true});assert.equal(m.resolveBootMode(overview.document,id).input.persona,'disabled');
  const editor=await b.loadBootModes();assert.equal(m.resolveBootMode(editor.document,id).input.persona,'disabled');assert.equal(m.resolveBootMode(editor.document,id).touch.profiles.disabled.standaloneSpecialMode,'steamdeck');
  const saved=await b.saveBootModes(editor.document);assert.equal(m.resolveBootMode(saved,id).input.persona,'disabled');const reopened=await b.loadBootModes();assert.equal(m.resolveBootMode(reopened.document,id).input.persona,'disabled');assert.equal(p.settings.startupDesired.virtualGamepadPersona,'disabled');assert.equal(p.settings.input.outputTarget.persona,'elite');rows.push({id,shape,nextPersona:'disabled',currentPersona:'elite'});
 }return rows;
});
await test('partial scenes merge recursive defaults, replace arrays, follow latest global, and never alias the source',async()=>{
 const doc=await fresh();doc.global.input={persona:'elite',mouse:'off',residue:'global-only'};doc.scenes.steam.overrides.input={persona:'steamdeck',mouse:'steamdeck'};
 const next=m.resolveBootMode(doc,'steam');assert.equal(next.input.residue,'global-only');assert.deepEqual(m.mergeBootConfig({nested:{a:1,b:2},list:[1,2]}, {nested:{a:3},list:[9]}),{nested:{a:3,b:2},list:[9]});next.input.persona='disabled';assert.equal(doc.scenes.steam.overrides.input.persona,'steamdeck');
 m.setBootModeModuleScope(doc,'steam','input',false);doc.global.input.mouse='microsoft';assert.equal(m.resolveBootMode(doc,'steam').input.mouse,'ymcc');
 m.setBootModeModuleScope(doc,'steam','input',true);m.mutableBootModeModule(doc,'steam','input').mouse='off';assert.equal(doc.global.input.mouse,'microsoft');
 m.setBootModeModuleScope(doc,'xbox','input',false);assert.throws(()=>m.mutableBootModeModule(doc,'xbox','input'),/全局/);
 for(const module of m.BOOT_MODE_MODULES){const own=structuredClone(doc.global[module]);own.fixtureOwnMarker=module;doc.scenes.xbox.overrides[module]=own;m.setBootModeModuleScope(doc,'xbox',module,false);
  if(m.isCommonBootModule(module)){
   const restored=m.normalizeBootModeDocument(doc,doc.global);
   m.setBootModeModuleScope(restored,'xbox',module,true);
   assert.equal(restored.scenes.xbox.overrides[module],undefined);
   assert.equal(m.mutableBootModeModule(restored,'xbox',module),restored.global[module]);
   continue;
  }
  assert.throws(()=>m.mutableBootModeModule(doc,'xbox',module),/全局/);const restored=m.normalizeBootModeDocument(doc,doc.global);m.setBootModeModuleScope(restored,'xbox',module,true);assert.equal(restored.scenes.xbox.overrides[module].fixtureOwnMarker,module);assert.equal(doc.global[module].fixtureOwnMarker,undefined);}
 const {verifyAllBootModuleStorage}=await import('./boot_modes_fixture/legacyOrigin.mjs');
 const allModuleSelectors=process.argv.filter(value=>value.startsWith('--all-module-only='));assert(allModuleSelectors.length<=1,'Duplicate all-module storage selector');
 const nativeFiles=process.argv.includes('--all-module-native-files');
 assert(!allModuleSelectors.length||nativeFiles,'Native all-module selector requires its original native file terminal');
 if(!nativeFiles)return verifyAllBootModuleStorage({model:m,boot:b,ports:p});
 const provided=globalThis.__bootModeSaveNative;
 const native=provided??(await import('./boot_modes_fixture/diskSettings.mjs')).prepareDiskSettings(path.join(out,'native'),{storageRoot:out,tempRoot:out});
 try{
  const result=await verifyAllBootModuleStorage({model:m,boot:b,ports:p,native,storageRoot:path.join(out,'data'),keepCopies:process.argv.includes('--keep-all-module-copies'),only:allModuleSelectors[0]?.slice('--all-module-only='.length)});
  if(standaloneModuleFiles)console.log(JSON.stringify({actualRows:result.actualRows,repositoryWrites:result.repositoryWrites,hardwareActions:result.hardwareActions}));
  return result;
 }finally{if(!provided)await native.close();}
});
await test('controller edits and calibration remain global across four modes; stale mode parameters are deleted',async()=>{
 const rows=[];
 for(const id of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh(),controllerInputIndex=process.argv.indexOf('--controller-input'),controllerReceipt=controllerInputIndex>=0?JSON.parse(fs.readFileSync(process.argv[controllerInputIndex+1],'utf8'))[0]:null,globalRules=controllerReceipt?.input?.buttonMapping?.rules?.shortcutRules||[{id:'global-only',origin:'custom',enabled:true,inputs:[],actionId:'keyboard.key',params:{key:'F9'}}];
  p.settings.input.buttonMapping.rules={schemaVersion:2,shortcutRulesInitialized:true,shortcutRules:structuredClone(globalRules)};
  p.settings.input.axisCalibration={deviceKey:'global-device',left:{offsetX:.12},right:{offsetY:-.05}};
  const globalBefore=structuredClone({mapping:p.settings.input.buttonMapping,calibration:p.settings.input.axisCalibration,flags:p.settings.gamepad});
  doc.global.controller={name:'obsolete global snapshot',rules:[]};doc.global.input.axisCalibration={deviceKey:'old'};doc.controllerTemplates={legacy:{rules:[]}};
  for(const mode of ['xbox','steam','xbox-steam']){doc.scenes[mode].overrides.controller={name:'old mode',rules:[]};doc.scenes[mode].rememberedOverrides={controller:{rules:[]}};doc.scenes[mode].overrides.input={...structuredClone(doc.global.input),buttonMapping:{rules:{shortcutRules:[]}},axisCalibration:{deviceKey:'mode'}};}
  doc.presets.steam={old:{name:'old',overrides:{controller:{rules:[]},input:{axisCalibration:{deviceKey:'preset'}}}}};
  p.settings.input.bootModeShortcuts={schema:1,mode:'steam',boot:'fixture-windows-boot-1',rules:[]};stored(doc);
  const before=JSON.stringify(doc),normalized=m.normalizeBootModeDocument(doc,doc.global);assert.equal(JSON.stringify(doc),before,'Normalization mutated the caller');
  assert(!('controllerTemplates' in normalized));assert(!('controller' in normalized.global));assert(!('axisCalibration' in normalized.global.input));
  for(const mode of m.BOOT_MODE_IDS){const snapshot=m.resolveBootMode(normalized,mode);assert(!('controller' in snapshot));assert(!('buttonMapping' in snapshot.input));assert(!('axisCalibration' in snapshot.input));if(mode!=='global'){assert(!('controller' in normalized.scenes[mode].overrides));assert(!('controller' in (normalized.scenes[mode].rememberedOverrides||{})));}}
  assert(!('controller' in normalized.presets.steam.old.overrides));assert(!('axisCalibration' in normalized.presets.steam.old.overrides.input));
  const saved=await b.saveBootModes(normalized),running=await startMode(id,saved);assert.equal(p.settings.input.bootModeShortcuts,null);
  assert.deepEqual(p.settings.input.buttonMapping,globalBefore.mapping);assert.deepEqual(p.settings.input.axisCalibration,globalBefore.calibration);assert.deepEqual(p.settings.gamepad,globalBefore.flags);assert(!opNames().includes('summon.set'));
  const added={...globalRules[0],id:'edited-globally'};const updated=await p.compareAndSwapInputSettings(p.settings.input.revision,{buttonMapping:{rules:{shortcutRules:[added],shortcutRulesInitialized:true}}});assert(updated.ok);
  const reopened=await b.loadBootModes({editorOnly:true});await startMode(id,reopened.document);assert.equal(p.settings.input.buttonMapping.rules.shortcutRules[0].id,added.id);assert.deepEqual(p.settings.input.axisCalibration,globalBefore.calibration);
  rows.push({mode:id,oldParametersRemoved:true,globalEditsPreserved:true,globalCalibrationPreserved:true,actualEditorReceipt:!!controllerReceipt,savedRuleCount:globalRules.length});
 }return rows;
});

await test('normalization strips unsafe keys and foreign modules without changing game records',async()=>{
 const doc=await fresh();const raw=JSON.parse(JSON.stringify(doc));raw.scenes.steam.overrides.gameProfiles={danger:true};raw.global.input=JSON.parse('{"persona":"elite","__proto__":{"polluted":true},"constructor":1,"bad":null}');raw.global.input.invalid=Infinity;
 const normalized=m.normalizeBootModeDocument(raw,doc.global);assert(!('gameProfiles' in normalized.scenes.steam.overrides));assert(!Object.hasOwn(normalized.global.input,'__proto__'));assert(!Object.hasOwn(normalized.global.input,'constructor'));assert(!('invalid' in normalized.global.input));assert.equal({}.polluted,undefined);
});
await test('partial failure rolls back entered steps in reverse order and reports failed rollback truthfully',async()=>{
 const events=[];await assert.rejects(m.executeBootModeSteps([{id:'first',apply:async()=>events.push('apply-1'),rollback:async()=>{events.push('undo-1');throw new Error('undo failed');}},{id:'partial',apply:async()=>{events.push('apply-2');throw new Error('write failed');},rollback:async()=>events.push('undo-2')},{id:'unreached',apply:async()=>events.push('bad'),rollback:async()=>events.push('bad-undo')}]),e=>{assert.equal(e.failedStep,'partial');assert.deepEqual(e.rollback.map(r=>[r.step,r.ok]),[['partial',true],['first',false]]);assert.match(e.rollback[1].error,/undo failed/);return true;});assert.deepEqual(events,['apply-1','apply-2','undo-2','undo-1']);
});
await test('generation changes suppress rollback writes into new settings and prevent the next',async()=>{
 let current=true;const events=[];await assert.rejects(m.executeBootModeSteps([{id:'write',apply:async()=>{events.push('write');current=false;},rollback:async()=>events.push('undo')},{id:'never',apply:async()=>events.push('never'),rollback:async()=>{}}],()=>current),e=>{assert.equal(e.failedStep,'write');assert.equal(e.rollback[0].ok,false);return true;});assert.deepEqual(events,['write']);
});
await test('save returns increasing revisions, rejects stale writers, and preserves games and unrelated extensions',async()=>{
 if(process.argv.includes('--editor-conflict-native-files')){
  const {verifyBootEditorConflictChain}=await import('./boot_modes_fixture/legacyOrigin.mjs');
  const index=process.argv.indexOf('--workbench-source');
  return await verifyBootEditorConflictChain(out,process.argv.slice(2),{native:globalThis.__bootModeSaveNative,workbenchSource:index<0?undefined:process.argv[index+1]});
 }
 if(process.argv.includes('--first-editor-source')){const {runFirstEditorSourceCases}=await import('./boot_modes_fixture/preferenceOwner.mjs');return await runFirstEditorSourceCases(out,process.argv.slice(2),{native:globalThis.__bootFirstEditorNative,bootModesSource:sourceIndex<0?undefined:path.resolve(process.argv[sourceIndex+1])});}
 const doc=await fresh(),games=gameState();const initial=await b.loadBootModes({editorOnly:true}),a=await b.saveBootModes(doc,doc.revision,initial.initialSource);assert.equal(a.revision,1);a.scenes.steam.name='second save';const c=await b.saveBootModes(a);assert.equal(c.revision,2);
 const before=JSON.stringify(p.settings);await assert.rejects(b.saveBootModes(a),/修改|变化|revision/i);assert.equal(JSON.stringify(p.settings),before);assert.equal(gameState(),games);assert.deepEqual(p.settings.extensions.unrelated,{keep:true});
 const {verifyBootEditorDocumentUpdates}=await import('./boot_modes_fixture/legacyOrigin.mjs');return await verifyBootEditorDocumentUpdates({model:m,boot:b,ports:p});
});
await test('Xbox and combined scenes repair and enable without probing platform, Steam connection or machine capability',async ready=>{
 await ready();
 const originalPlatform=p.bootPlatform.read,originalSteam=p.steamUi.read;let platformReads=0,steamReads=0;
 p.bootPlatform.read=async()=>{platformReads++;throw Error('No platform admission allowed');};
 p.steamUi.read=async()=>{steamReads++;throw Error('No Steam admission allowed for combined mode');};
 try {
  for(const id of ['xbox','xbox-steam']){const result=await b.bootModeConnections(id);assert.deepEqual(result,[]);}
  assert.equal(platformReads,0);assert.equal(steamReads,0);
 }finally{p.bootPlatform.read=originalPlatform;p.steamUi.read=originalSteam;}
 return {xboxProbes:0,combinedSteamProbes:0,admissionDialogs:0};
});
await test('late input proofs cannot erase mixed or invalid preparation evidence',async()=>{
 const rows=[];
 for(const variant of ['mixed','legacy','invalid']){
  const a=await runtimeBundle(out),q=a.ports,doc=await fresh();
  doc.boot='steam';doc.bootEnabled=true;doc.revision=2;
  if(variant!=='legacy')doc.preparation={schema:1,mode:'steam',enabled:true,revision:1,observedBoot:'probe-boot',status:'partial',
   steps:{legacyMouse:{state:'confirmed',observed:{legacyJoyxoff:'removed'}},windows:{state:'failed'},steam:{state:'waiting'},
    audioStartup:{state:'confirmed',observed:{enabled:variant==='invalid',verification:'startup-shortcut-readback'}},
    frameStartup:{state:'requested'}}};
  q.settings.extensions.bootModes=doc;
  if(variant==='invalid'){
   const before=structuredClone(q.settings);
   await assert.rejects(a.boot.restoreSelectedBootMode(),/开机准备回执无效/);
   assert.deepEqual(q.settings,before);
   rows.push({variant,rejected:true,unchanged:true});
   continue;
  }
  await a.boot.restoreSelectedBootMode();
  await confirmInputReceipt(a);
  const result=q.settings.extensions.bootModesStartupResult;
  assert.equal(result.modules.input.state,'disabled');
  const expected=variant==='mixed'?['开机准备未确认：Windows 开机配置','开机准备未确认：小黄鸭开机联动']:[];
  assert.deepEqual(result.pending,expected,JSON.stringify({variant,status:result.status,pending:result.pending}));
  assert.equal(result.status,expected.length?'partial':'applied');
  rows.push({variant,status:result.status,pending:result.pending});
 }
 return rows;
});
await test('interrupted preparation keeps unverified non-Steam startup steps pending',async()=>{
 const rows=[];
 for(const mode of ['steam','xbox','xbox-steam','global']){
  const a=await runtimeBundle(out),q=a.ports,doc=await fresh();
  doc.boot=mode;doc.bootEnabled=true;doc.revision=1;
  doc.preparation={schema:1,mode,enabled:true,revision:1,observedBoot:'probe-boot',status:'preparing',
   steps:Object.fromEntries(m.BOOT_PREPARATION_STEPS.map(id=>[id,{state:mode==='global'&&id!=='steam'?'skipped':'waiting'}]))};
  q.settings.extensions.bootModes=doc;
  await a.boot.restoreSelectedBootMode();
  const result=q.settings.extensions.bootModesStartupResult;
  assert.equal(result.mode,mode);
  const pending=result.pending.filter(s=>s.startsWith('开机准备未确认：'));
  assert.equal(pending.length,mode==='global'?0:4,JSON.stringify({mode,status:result.status,pending:result.pending}));
  if(mode!=='global')assert.equal(result.status,'partial');
  assert(!pending.some(s=>s.includes('Steam')));
  rows.push({mode,status:result.status,pending});
 }
 return rows;
});
await test('mode startup matrix repairs both Xbox modes, disables Xbox for Windows Steam and preserves it in global Windows',async ready=>{
 await ready();
 const rows=[];
 for(const id of ['global','steam','xbox','xbox-steam'])for(const original of [true,false]){
  p.reset();p.state.xbox=original;const doc=await fresh();stored(doc);await b.chooseBootMode(id,doc,true);
  const writes=p.calls.filter(call=>call.op==='startup.xbox');const expected=id==='global'?original:id==='xbox'||id==='xbox-steam';assert.equal(p.state.xbox,expected);
  assert.equal(writes.length,id==='global'?0:1);assert.equal(p.state.steam,id==='steam'||id==='xbox-steam');rows.push({id,original,expected,xboxWrites:writes.length});
 }return rows;
});
await test('all four boot preparation paths immediately match Xbox or None selection, startup flag, handheld identity and original BAT without live launch',async(ready)=>{
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const initialXbox of [true,false]){
  p.reset();p.state.xbox=initialXbox;p.state.deviceForm=3;p.state.steam=true;p.state.earlyCommand='previous-command';await ready();const doc=await fresh();stored(doc);const input=structuredClone(p.settings.input),home=p.state.homeApp,firstCall=p.calls.length;await b.chooseBootMode(id,doc,true);
  assert.equal(p.state.homeApp,id==='global'?home:id==='xbox'||id==='xbox-steam'?'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App':'');assert.deepEqual(p.settings.input,input);assert(!p.calls.some(c=>['app.launch','steam.launch','platform.set'].includes(c.op)));
  if(id==='global'){assert.equal(p.state.xbox,initialXbox);assert.equal(p.state.deviceForm,3);assert.equal(p.state.steam,false);assert.equal(p.state.earlyCommand,'');assert.deepEqual(p.calls.slice(firstCall).filter(c=>c.op!=='settings.update'&&c.op!=='ipc.bootMode.startup.identity').map(c=>c.op),['startup.steam','startup.commandRepair']);}
  else {assert.equal(p.state.xbox,id==='xbox'||id==='xbox-steam');assert.equal(p.state.deviceForm,46);assert.equal(p.state.steam,id==='steam'||id==='xbox-steam');assert.equal(p.state.earlyCommand,id==='xbox'?'':'"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"');}
  assert.deepEqual(await b.bootModeConnections(id),[]);rows.push({id,initialXbox,xbox:p.state.xbox,deviceForm:p.state.deviceForm,advanced:p.state.steam,homeApp:p.state.homeApp,homePreserved:id==='global',currentInputUnchanged:true});
 }return rows;
});
await test('all four mode selections preserve the independent common desktop startup ON or OFF choice',async()=>{
 const rows=[];for(const id of ['global','steam','xbox','xbox-steam'])for(const enabled of [true,false]){p.reset();p.state.legacyDesktop=enabled;p.settings.startupDesired.desktopModeOnBoot=enabled;const doc=await fresh();stored(doc);await b.chooseBootMode(id,doc,true);assert.equal(p.state.legacyDesktop,enabled);assert.equal(p.settings.startupDesired.desktopModeOnBoot,enabled);assert.equal(opNames().includes('legacy.desktop.remove'),false);rows.push({id,desktopRetained:p.state.legacyDesktop});}return rows;
});
await test('unrecorded desktop startup defaults ON once without running the script or altering current input',async()=>{
 const input=structuredClone(p.settings.input),games=gameState();await Promise.all(Array.from({length:4},()=>desktop.ensureDesktopModeStartupDefault()));assert.equal(p.state.legacyDesktop,true);assert.equal(p.settings.startupDesired.desktopModeOnBoot,true);assert.equal(p.calls.filter(c=>c.op==='desktop.task.set').length,1);assert.deepEqual(p.settings.input,input);assert.equal(gameState(),games);assert(p.calls.every(c=>['desktop.task.read','desktop.task.set','settings.update'].includes(c.op)));return {taskCreatedOnce:true,concurrentCalls:4,currentInputUnchanged:true};
});
await test('existing desktop task is remembered without recreating it',async()=>{
 p.state.legacyDesktop=true;await desktop.ensureDesktopModeStartupDefault();assert.equal(p.settings.startupDesired.desktopModeOnBoot,true);assert(!opNames().includes('desktop.task.set'));
});
await test('an explicit desktop startup OFF survives later app bootstrap and no default recreates it',async()=>{
 await desktop.ensureDesktopModeStartupDefault();await desktop.setDesktopModeStartup(false);assert.equal(p.state.legacyDesktop,false);assert.equal(p.settings.startupDesired.desktopModeOnBoot,false);const count=p.calls.length;await desktop.ensureDesktopModeStartupDefault();assert.equal(p.state.legacyDesktop,false);assert.equal(p.calls.length,count);await desktop.setDesktopModeStartup(true);assert.equal(p.state.legacyDesktop,true);assert.equal(p.settings.startupDesired.desktopModeOnBoot,true);
});
await test('desktop startup preference write failure restores the previous task and stays retryable',async()=>{
 p.faults['settings.update']=1;await assert.rejects(desktop.ensureDesktopModeStartupDefault(),/injected:settings.update/);assert.equal(p.state.legacyDesktop,false);assert.equal(p.settings.startupDesired.desktopModeOnBoot,undefined);assert.deepEqual(p.calls.filter(c=>c.op==='desktop.task.set').map(c=>c.value.enabled),[true,false]);await desktop.ensureDesktopModeStartupDefault();assert.equal(p.state.legacyDesktop,true);assert.equal(p.settings.startupDesired.desktopModeOnBoot,true);
});
await test('failed desktop task creation never records default success',async()=>{
 p.faults['desktop.task.set']=1;await assert.rejects(desktop.ensureDesktopModeStartupDefault(),/injected:desktop.task.set/);assert.equal(p.state.legacyDesktop,false);assert.equal(p.settings.startupDesired.desktopModeOnBoot,undefined);await desktop.ensureDesktopModeStartupDefault();assert.equal(p.state.legacyDesktop,true);
});
await test('desktop startup rejoins a newer Ready before writing',async()=>{
 let publication=18, reads=0;
 p.hooks.taskPublicationRevision=()=>publication;
 p.hooks.settingsRead=()=>{if(++reads===1)++publication;};
 await desktop.ensureDesktopModeStartupDefault();
 assert.equal(reads,2);assert.equal(p.calls.filter(c=>c.op==='desktop.task.set').length,1);
 assert.equal(p.settings.startupDesired.desktopModeOnBoot,true);
});
await test('desktop startup settles a submitted write after Ready changes',async()=>{
 let publication=18;
 p.hooks.taskPublicationRevision=()=>publication;
 p.hooks.desktopTaskAfterCommit=()=>{++publication;};
 await assert.rejects(desktop.ensureDesktopModeStartupDefault(),/任务回退未确认/);
 assert.equal(p.calls.filter(c=>c.op==='desktop.task.set').length,1);
 assert.equal(p.settings.startupDesired.desktopModeOnBoot,undefined);
});
await test('desktop startup waiting for power does not recreate the task after explicit OFF',async()=>{
 const signal=new AbortController().signal;
 let release;const hold=new Promise(resolve=>{release=resolve;});p.hooks.waitFirstTaskPower=()=>hold;
 const startup=desktop.ensureDesktopModeStartupDefault(signal);
 try{await desktop.setDesktopModeStartup(false);assert.equal(p.settings.startupDesired.desktopModeOnBoot,false);}finally{release();await startup;}
 assert.equal(p.state.legacyDesktop,false);assert.deepEqual(opNames(),['desktop.task.read','settings.update']);
});
await test('desktop startup already writing yields to the queued explicit OFF',async()=>{
 const signal=new AbortController().signal;
 let enter,release;const entered=new Promise(resolve=>{enter=resolve;});const hold=new Promise(resolve=>{release=resolve;});
 p.hooks.desktopTaskAfterCommit=async()=>{p.hooks.desktopTaskAfterCommit=undefined;enter();await hold;};
 const startup=desktop.ensureDesktopModeStartupDefault(signal);
 let explicit;
 try{await waitSignal(entered,'desktop startup task write');explicit=desktop.setDesktopModeStartup(false);}finally{release();await startup;}
 await explicit;assert.equal(p.state.legacyDesktop,false);assert.equal(p.settings.startupDesired.desktopModeOnBoot,false);
 assert.deepEqual(p.calls.filter(c=>c.op==='desktop.task.set').map(c=>c.value.enabled),[true,false]);
});
await test('desktop startup and explicit changes never dispatch task operations using unconfirmed settings',async()=>{
 for(const [status,persisted] of [['runtime-fallback',false],['runtime-fallback',true],['ready',false]]){
  p.reset();p.hooks.recoveryState={status,persisted,message:'injected: settings not confirmed'};
  await assert.rejects(desktop.ensureDesktopModeStartupDefault(new AbortController().signal),/配置/);
  await assert.rejects(desktop.setDesktopModeStartup(true),/配置/);
  assert.deepEqual(p.calls,[]);assert.equal(p.settings.startupDesired.desktopModeOnBoot,undefined);
 }
});
await test('stale settings generation cannot create a desktop startup task',async()=>{
 p.hooks.settingsRead=()=>{p.invalidate();};await assert.rejects(desktop.ensureDesktopModeStartupDefault(),/stale generation/);assert.equal(p.state.legacyDesktop,false);assert.equal(p.settings.startupDesired.desktopModeOnBoot,undefined);assert(!opNames().includes('desktop.task.set'));
});
await test('desktop startup task is not rolled back with a renewed admission after revocation',async()=>{
 let revision=1;
 p.hooks.taskAdmissionRevision=()=>revision;
 p.hooks.desktopTaskAfterCommit=()=>{revision++;};
 await assert.rejects(desktop.setDesktopModeStartup(true),/任务回退未确认/);
 assert.equal(p.state.legacyDesktop,true);assert.equal(p.settings.startupDesired.desktopModeOnBoot,undefined);
 assert.deepEqual(p.calls.filter(c=>c.op==='desktop.task.set').map(c=>c.value.enabled),[true]);
 assert(!opNames().includes('settings.update'));
});
await test('desktop startup keeps a committed task and preference when the settings reply is lost',async()=>{
 p.hooks.settingsAfterCommit=()=>{throw Error('injected:settings reply lost');};
 await assert.rejects(desktop.setDesktopModeStartup(true),/settings reply lost/);
 assert.equal(p.state.legacyDesktop,true);assert.equal(p.settings.startupDesired.desktopModeOnBoot,true);
 assert.deepEqual(p.calls.filter(c=>c.op==='desktop.task.set').map(c=>c.value.enabled),[true]);
});
await test('saved overview does not wait for native mouse/device probes and never changes pending presets',async()=>{
 const doc=await fresh();doc.global.performance.controls.ac.tdpCeiling=49;doc.boot='xbox-steam';doc.bootEnabled=true;stored(doc);const before=structuredClone(p.settings),reads=p.state.mouseReads,calls=p.calls.length;
 p.hooks.mouseRead=()=>new Promise(()=>{});
 let timeout;try {
  const overview=await Promise.race([b.loadBootModes({overviewOnly:true}),new Promise((_,reject)=>timeout=setTimeout(()=>reject(Error('Overview blocked on device probes')),200))]);
  assert.equal(overview.document.boot,'xbox-steam');assert.equal(overview.document.global.performance.controls.ac.tdpCeiling,49);assert.deepEqual(overview.support,{});assert.equal(p.state.mouseReads,reads);assert.equal(p.calls.length,calls);assert.deepEqual(p.settings,before);
 }finally{clearTimeout(timeout);delete p.hooks.mouseRead;}
});
await test('first and partial overviews use saved settings without waiting for live devices; editing still captures fresh evidence',async()=>{
 if(process.argv.includes('--retired-fan-legacy')){
  const reference=await b.captureBootModeSnapshot(),rows=[];
  for(const mode of m.BOOT_MODE_IDS)for(const marker of [false,true])for(const editorOnly of [false,true]){
   p.reset();const document=m.createBootModeDocument(reference);
   document.boot=mode;document.current=mode;document.bootEnabled=mode!=='global';
   document.global.fan={enabled:true,preset:'aggressive'};document.activeSnapshot.fan={enabled:false,preset:'soft'};
   if(marker)document.unresolvedGlobal=['fan'];
   for(const scene of Object.values(document.scenes)){scene.overrides.fan={enabled:false};scene.rememberedOverrides={fan:{enabled:true}};}
   for(const id of m.BOOT_MODE_IDS)document.presets[id]={old:{name:'old',overrides:{fan:{enabled:false}},rememberedOverrides:{fan:{preset:'soft'}}}};
   const original=structuredClone(document);stored(document);const before=structuredClone(p.settings),calls=p.calls.length;
   const context=await b.loadBootModes(editorOnly?{editorOnly:true}:{overviewOnly:true});
   // Saving/applying may normalize a legacy document using its own old global
   // snapshot as baseline, not only a clean fresh capture.
   const normalized=m.normalizeBootModeDocument(document,document.global);
   const containers=[normalized.global,normalized.activeSnapshot,...Object.values(normalized.scenes).flatMap(scene=>[scene.overrides,scene.rememberedOverrides]),...Object.values(normalized.presets).flatMap(group=>Object.values(group).flatMap(scene=>[scene.overrides,scene.rememberedOverrides]))];
   rows.push({mode,marker,editorOnly,requiresCapture:context.requiresCapture,activeFan:normalized.activeSnapshot.fan??null,retiredEverywhere:containers.every(container=>container?.fan===undefined),sourceUnchanged:JSON.stringify(document)===JSON.stringify(original),settingsUnchanged:JSON.stringify(p.settings)===JSON.stringify(before),nativeCalls:p.calls.length-calls});
  }
  fs.writeFileSync(path.join(out,'retired-fan-legacy.json'),JSON.stringify({rows,actualRows:rows.length},null,2),{flag:'wx'});
  assert(rows.every(row=>!row.requiresCapture&&row.retiredEverywhere&&row.sourceUnchanged&&row.settingsUnchanged&&row.nativeCalls===0),'Retired fan metadata triggered a live recapture or survived a legacy baseline: '+JSON.stringify(rows.filter(row=>row.requiresCapture||!row.retiredEverywhere)));
  return {actualRows:rows.length,legacySourcesUnchanged:true,allModeFanLocationsRetired:true,noLiveCapture:true};
 }
 if(process.argv.includes('--first-document-performance-race')){
  const a=await runtimeBundle(out),q=a.ports,oldWatts=q.settings.performanceSchedule.controls.ac.tdp;
  let changed=false;q.hooks.deckyGet=()=>{
   if(!changed){changed=true;q.settings.performanceSchedule.controls.ac.tdp=88;q.settings.performanceSchedule.controls.ac.tdpCeiling=88;}
   return {enabled:false,phase:'off'};
  };
  const full=await a.boot.loadBootModes();
  assert(changed);assert.equal(full.document.global.performance.controls.ac.tdp,88,'first document must use the newly saved official performance bank');
  assert.equal(full.document.activeSnapshot.performance.controls.ac.tdp,oldWatts,'captured reference must stay separate');
  assert.equal(q.settings.extensions.bootModes,undefined);assert(!q.calls.some(row=>row.op==='settings.update'||row.op==='performance.save'));
  const stored=structuredClone(full.document);stored.global.performance.controls.ac.tdp=77;stored.global.performance.schedule.controls.ac.tdp=77;q.settings.extensions.bootModes=stored;
  q.settings.performanceSchedule.controls.ac.tdp=99;q.settings.performanceSchedule.controls.ac.tdpCeiling=99;
  const again=await a.boot.loadBootModes();assert.equal(again.document.global.performance.controls.ac.tdp,77,'existing template remains authoritative');
  return {firstDocumentNewWatts:88,capturedWatts:oldWatts,existingTemplateWatts:77,currentBankWatts:99,nativeWrites:0};
 }
 if(process.argv.includes('--durable-full-editor-seed')){
  const rows=[];
  for(const fan of [false,true])for(const changedDuringCapture of [false,true]){
   const a=await runtimeBundle(out),q=a.ports;
   q.settings.startupDesired.fanControl=fan;q.state.fanIntent=!fan;
   q.settings.ui={...q.settings.ui,theme:'blue-black',backgroundOpacity:0.42,backgroundBlur:9,dynamicBackgroundEnabled:true,videoBatteryPause:false,
    steamDynamicWallpaperEnabled:false,steamWallpaperBackgroundDownload:false,steamWallpaperDownloadCpuThreshold:24};
   q.settings.sleep={mode:'custom',pauseGameOnSleep:fan,retryOnEntryFailure:!fan,retryOnSleepTimeout:fan,retryOnNonUserWake:!fan,wakePasswordEnabled:fan,sleepPowerPlanOptimizationEnabled:true,staticWakeAutoScanEnabled:false};
   q.settings.screenTouchpads={profiles:{disabled:{...q.screenTouchpadDefaults('disabled'),masterEnabled:false,transparency:47}}};
   q.settings.rtss.monitorOutput={enabled:false,output:'off',ymccEnabled:false,rtssEnabled:false,ymccTemplate:'B'};
   const initial=structuredClone(q.settings);let changed=false;
   if(changedDuringCapture)q.hooks.deckyGet=()=>{
    if(!changed){changed=true;q.settings.ui.backgroundBlur=13;q.settings.sleep.pauseGameOnSleep=!fan;q.settings.input.gyroMotion.gyroWeight=2.2;}
    return {enabled:false,phase:'off'};
   };
   const full=await a.boot.loadBootModes();
   const same=await a.boot.loadBootModes({overviewOnly:true});
   assert.equal(full.document.global.fan,undefined,'Common fan preference entered a mode template');
   assert.equal(full.document.activeSnapshot.fan,undefined,'Common fan session entered the mode snapshot');
   assert.equal(full.document.global.background.ui.backgroundBlur,changedDuringCapture?13:9);
   assert.equal(full.document.global.background.ui.backgroundOpacity,0.42);assert.equal(full.document.global.background.ui.videoBatteryPause,false);
   assert.equal(full.document.global.steamWallpaper.enabled,false);assert.equal(full.document.global.steamWallpaper.download,false);assert.equal(full.document.global.steamWallpaper.cpuThreshold,24);
   assert.equal(full.document.global.sleep,undefined);
   assert.equal(q.settings.sleep.pauseGameOnSleep,changedDuringCapture?!fan:fan);
   assert.equal(full.document.global.touch.profiles.disabled.transparency,47);assert.equal(full.document.global.touch.profiles.disabled.masterEnabled,false);
   if(changedDuringCapture)assert.equal(full.document.global.gyro.motion.gyroWeight,2.2);
   for(const module of ['input','gyro','background','steamWallpaper','monitor'])assert.deepEqual(full.document.global[module],same.document.global[module],module+' first-entry durable source mismatch');
   const persisted=structuredClone(full.document);persisted.global.fan={enabled:!fan};persisted.global.background.ui.backgroundBlur=6;q.settings.extensions.bootModes=persisted;
   const existing=await a.boot.loadBootModes();assert.equal(existing.document.global.fan,undefined);assert.equal(q.settings.startupDesired.fanControl,fan);assert.equal(existing.document.global.background.ui.backgroundBlur,6);
   assert(!q.calls.some(row=>row.op==='settings.update'||row.op==='fan.start'||row.op==='fan.close'||row.op==='ui.set'||row.op==='touch.set'),'opening editor must remain read only');
   const after=structuredClone(q.settings);delete after.extensions.bootModes;
   if(changedDuringCapture){initial.ui.backgroundBlur=13;initial.sleep.pauseGameOnSleep=!fan;initial.input.gyroMotion.gyroWeight=2.2;}
   assert.deepEqual(after,initial);
   rows.push({fan,changedDuringCapture,latestDurableUiAndGyroPreserved:true,runtimeFanReference:!fan,existingTemplatePreserved:true,editorWrites:0});
  }
  return rows;
 }
 if(process.argv.includes('--durable-startup-seed')){
  const rows=[];
  for(const decky of [true,false,null,'invalid'])for(const recovery of [true,false,null,'invalid']){
   const a=await runtimeBundle(out),q=a.ports;
   if(decky!==null)q.settings.extensions.deckySidebar={enabled:decky,keep:'ordinary-native-choice'};
   if(recovery!==null)q.settings.sleep.autoWakeRecovery=recovery;
   // Legacy ui data and runtime owner state are not the durable Decky source.
   q.settings.ui.deckyEnabled=decky!==true;q.hooks.deckyGet=()=>{throw Error('saved overview must not query Decky')};
   q.hooks.recoveryRead=()=>{throw Error('saved overview must not query recovery')};
   const before=structuredClone(q.settings),calls=q.calls.length;
   const expectedDecky=typeof decky==='boolean'?decky:null;
   const shown=await a.boot.loadBootModes({overviewOnly:true});
   assert.equal(shown.document.global.steamDecky.enabled,expectedDecky,'saved native Decky intent must seed the first global document');
   assert.equal(shown.document.global.sleep,undefined);
   assert.deepEqual(q.settings,before);assert.equal(q.calls.length,calls,'saved-only seed must not perform native writes');
   if(typeof decky==='boolean'&&typeof recovery==='boolean'){
    q.hooks.deckyGet=()=>({enabled:!decky,phase:'off'});q.state.recovery={ok:true,enabled:!recovery};
    const editor=await a.boot.loadBootModes();
    assert.equal(editor.baseline.steamDecky.enabled,decky,'durable first editor intent must outrank temporary native state');
    assert.equal(editor.document.global.steamDecky.enabled,decky);assert.equal(editor.document.global.sleep,undefined);
    assert.deepEqual(q.settings,before,'full editor remains read only');
   }
   const stored=structuredClone(shown.document);stored.global.steamDecky.enabled=null;stored.global.sleep={steamAutoRecovery:null};q.settings.extensions.bootModes=stored;
   const existing=await a.boot.loadBootModes({overviewOnly:true});
   assert.equal(existing.document.global.steamDecky.enabled,null,'existing unknown template remains authoritative');assert.equal(existing.document.global.sleep,undefined);
   rows.push({decky,recovery,seededDecky:expectedDecky,recoveryRemainedShared:true,existingUnknownPreserved:true,nativeReads:0});
  }
  return rows;
 }
 const before=structuredClone(p.settings),reads=p.state.mouseReads;let timer;
 p.hooks.mouseRead=()=>new Promise(()=>{});
 try {
  const initial=await Promise.race([b.loadBootModes({overviewOnly:true}),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('First overview blocked on device probes')),200))]);
  assert.equal(p.state.mouseReads,reads);assert.deepEqual(initial.support,{});assert.equal(initial.requiresCapture,true);
  assert.equal(initial.document.global.input.persona,'disabled');assert.equal(initial.document.global.input.mouse,'joyxoff');
  assert.equal(initial.document.global.charge.enabled,null);assert.equal(initial.document.global.steamDecky.enabled,null);assert.deepEqual(p.settings,before);
  const malformed=structuredClone(initial.document);malformed.global.performance.controls.ac.tdpCeiling=49;delete malformed.global.charge;malformed.global.sleep={hibernate:'invalid'};stored(malformed);
  const partial=await b.loadBootModes({overviewOnly:true});assert.equal(partial.requiresCapture,true);assert.equal(partial.document.global.performance.controls.ac.tdpCeiling,49);assert.equal(partial.document.global.sleep,undefined);assert.equal(partial.baseline.sleep,undefined);assert(partial.document.unresolvedGlobal.includes('charge'));assert.equal(p.state.mouseReads,reads);
 }finally{clearTimeout(timer);delete p.hooks.mouseRead;}
 const editor=await b.loadBootModes();assert(p.state.mouseReads>reads);assert(editor.support.performance);assert.equal(editor.baseline.sleep,undefined);
 return {firstAndPartialNoNativeProbe:true,unknownsStayUnknown:true,editStillRefreshes:true};
});
await test('full editor reads device support without importing ordinary-page changes into saved presets',async()=>{
 const doc=await fresh();stored(doc);p.settings.performanceSchedule.controls.ac.tdpCeiling=44;
 for(const options of [{overviewOnly:true},{editorOnly:true},{}]){const context=await b.loadBootModes(options);assert.equal(context.document.global.performance.controls.ac.tdpCeiling,30);assert.deepEqual(context.document.global,doc.global);assert.deepEqual(context.document.scenes,doc.scenes);if(!options.overviewOnly&&!options.editorOnly)assert(context.support.performance);}
 assert.equal(p.settings.extensions.bootModes.revision,doc.revision);
});
await test('global OFF survives an actual combined-mode SD startup and returns OFF without template contamination',async()=>{
 p.settings.input.outputTarget={...p.settings.input.outputTarget,persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};p.settings.gamepad.mouseMode='off';p.state.mouse={...p.state.mouse,on:false,mode:'off'};
 const doc=await fresh();doc.scenes['xbox-steam'].overrides.input=structuredClone(oldSteamInput);stored(doc);const savedGlobal=structuredClone(doc.global),savedScenes=structuredClone(doc.scenes);
 const combined=await b.chooseBootMode('xbox-steam',doc,true);assert.equal(p.settings.startupDesired.virtualGamepadPersona,'steamdeck');
 const {document:running,receipt}=await startMode('xbox-steam',combined);assert.equal(p.settings.input.outputTarget.persona,'steamdeck');assert.equal(running.current,'xbox-steam');assert.deepEqual(running.global,savedGlobal);assert.deepEqual(running.scenes,savedScenes);
 const live=structuredClone(p.settings.input);const context=await b.loadBootModes({editorOnly:true});assert.deepEqual(context.document.global,savedGlobal);assert.deepEqual(context.document.scenes,savedScenes);
 context.document.global.performance.controls.ac.tdpCeiling=43;const saved=await b.saveBootModes(context.document);assert.deepEqual(saved.global.input,savedGlobal.input);assert.deepEqual(saved.global.gyro,savedGlobal.gyro);
 const reopened=await b.loadBootModes();assert.deepEqual(reopened.document.global.input,savedGlobal.input);const back=await b.chooseBootMode('global',reopened.document,true);
 assert.equal(back.boot,'global');assert.equal(p.settings.startupDesired.virtualGamepadPersona,'disabled');assert.equal(p.settings.startupDesired.gyroPreset,'off');assert.deepEqual(p.settings.input,live);assert.deepEqual(back.scenes,savedScenes);
 const templates=structuredClone({global:back.global,scenes:back.scenes});const {document:returned}=await startMode('global',back);assert.equal(p.settings.input.outputTarget.persona,'disabled');assert.equal(returned.current,'global');assert.deepEqual({global:returned.global,scenes:returned.scenes},templates);
 const again=await b.loadBootModes();assert.deepEqual({global:again.document.global,scenes:again.document.scenes},templates);
 return {savedGlobalPersona:'disabled',combinedStartupPersona:'steamdeck',runningPersonaBeforeReturn:'steamdeck',returnedStartupPersona:'disabled',appliedReturnedPersona:p.settings.input.outputTarget.persona,templatesUnchanged:true,hotApply:false};
});
await test('all four applied scenes keep inherited and independent templates isolated from later runtime edits',async()=>{
 const rows=[];for(const shape of ['complete','saved-optional-fields-absent'])for(const id of m.BOOT_MODE_IDS){
  p.reset();p.settings.input.outputTarget={...p.settings.input.outputTarget,persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};p.settings.gamepad.mouseMode='off';p.state.mouse={...p.state.mouse,on:false,mode:'off'};const doc=await fresh();
  if(shape==='saved-optional-fields-absent'){delete doc.global.input.ownership;delete doc.global.input.outputTarget.descriptorHash;delete doc.global.gyro.motion.calibration;}
  doc.scenes.xbox.overrides.gyro={motion:{...structuredClone(doc.global.gyro.motion),enabled:false,gyroWeight:2.1}};doc.scenes['xbox-steam'].overrides.input={...structuredClone(doc.global.input),persona:'elite',mouse:'off',outputTarget:{...doc.global.input.outputTarget,persona:'elite',buttonMappingEnabled:true}};
  doc.current=id;doc.activeSnapshot=m.resolveBootMode(doc,id);stored(doc);const templates=structuredClone({global:doc.global,scenes:doc.scenes});
  p.settings.input.outputTarget={...p.settings.input.outputTarget,persona:'dualsense-edge',buttonMappingEnabled:true};p.settings.input.gyroMotion={...p.settings.input.gyroMotion,enabled:true,gyroWeight:7};p.settings.performanceSchedule.controls.ac.tdpCeiling=51;p.state.ui.backgroundBlur=15;
  for(const options of [{overviewOnly:true},{editorOnly:true},{}]){const read=await b.loadBootModes(options);assert.deepEqual({global:read.document.global,scenes:read.document.scenes},templates,shape+' '+id+' must not fill saved templates from live state');if(shape==='complete')assert.deepEqual(read.document.activeSnapshot,doc.activeSnapshot);}
  const read=await b.loadBootModes({editorOnly:true});const saved=await b.saveBootModes(read.document);assert.deepEqual({global:saved.global,scenes:saved.scenes},templates);const back=await b.chooseBootMode('global',saved,true);assert.equal(p.settings.startupDesired.virtualGamepadPersona,'disabled');assert.equal(p.settings.startupDesired.gyroPreset,'off');assert.equal(back.scenes['xbox-steam'].overrides.input.persona,'elite');rows.push({id,shape,globalOff:true,independentCombined:'elite',runtimePersona:'dualsense-edge',templatesUnchanged:true});
 }return rows;
});
await test('explicitly saved edits change only the selected preset module for every mode',async()=>{
 const rows=[];for(const id of m.BOOT_MODE_IDS){
  p.reset();p.settings.input.outputTarget={...p.settings.input.outputTarget,persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};const doc=await fresh();doc.boot='xbox-steam';doc.bootEnabled=true;doc.current='xbox-steam';doc.activeSnapshot=m.resolveBootMode(doc,'xbox-steam');stored(doc);const original=structuredClone(doc);
  p.settings.input.outputTarget.persona='steamdeck';const read=await b.loadBootModes({editorOnly:true});assert.deepEqual(read.document.global,doc.global);assert.deepEqual(read.document.scenes,doc.scenes);
  const target=id==='global'?read.document.global:read.document.scenes[id].overrides;target.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'off',outputTarget:{...doc.global.input.outputTarget,persona:'dualsense-edge',buttonMappingEnabled:true}};
  const saved=await b.saveBootModes(read.document);assert.equal(saved.boot,'xbox-steam');assert.equal(p.settings.startupDesired.virtualGamepadPersona,m.resolveBootMode(saved,'xbox-steam').input.persona,'saving another mode changed the selected next-boot source');assert.equal(p.settings.input.outputTarget.persona,'steamdeck');if(id==='global'){assert.deepEqual(saved.scenes,original.scenes);}else{assert.deepEqual(saved.global,original.global);for(const other of m.BOOT_MODE_IDS.filter(other=>other!=='global'&&other!==id))assert.deepEqual(saved.scenes[other],original.scenes[other]);}
  const back=await b.chooseBootMode(id,saved,true);assert.equal(p.settings.startupDesired.virtualGamepadPersona,'dualsense-edge');assert.equal(m.resolveBootMode(back,id).input.persona,'dualsense-edge');assert.equal(p.settings.input.outputTarget.persona,'steamdeck');rows.push({id,savedPersona:'dualsense-edge',otherTemplatesUnchanged:true});
 }return rows;
});
// Shorten only the production read deadline; a separate watchdog still catches
// the former never-settling behavior. No native writes are given fake timeouts.
const fastReadClock=async(run)=>{const original=globalThis.setTimeout;globalThis.setTimeout=(callback,ms,...args)=>original(callback,ms===4000?15:ms,...args);try{return await run();}finally{globalThis.setTimeout=original;}};
await test('unanswered device reads become unknown, retries share one request and a late reply cannot change the returned snapshot',async()=>{
 const before=structuredClone(p.settings);let release;const held=new Promise(resolve=>release=resolve);p.hooks.mouseRead=()=>held;const reads=p.state.mouseReads;
 try{await fastReadClock(async()=>{const first=await waitSignal(b.captureBootModeSnapshot(),'bounded device read');assert.equal(first.input.mouse,null);const second=await waitSignal(b.captureBootModeSnapshot(),'bounded shared device retry');assert.equal(second.input.mouse,null);assert.equal(p.state.mouseReads,reads+1,'Retry submitted another unanswered mouse request');assert.deepEqual(p.settings,before);release();delete p.hooks.mouseRead;await new Promise(resolve=>setImmediate(resolve));assert.equal(first.input.mouse,null);const recovered=await b.captureBootModeSnapshot();assert.equal(recovered.input.mouse,'joyxoff');assert.equal(p.state.mouseReads,reads+2);assert.deepEqual(p.settings,before);});}finally{release();delete p.hooks.mouseRead;}
 return {timeoutIsUnknown:true,concurrentReadRequests:1,automaticRetry:false,lateReplyDoesNotEditSnapshot:true,recoveryOnExplicitRead:true};
});
await test('unanswered essential settings reads show a retryable error and a new settings generation does not reuse the old pending read',async()=>{
 const doc=await fresh();stored(doc);const before=structuredClone(p.settings);let release,reads=0;const held=new Promise(resolve=>release=resolve);p.hooks.settingsRead=()=>{reads++;return held;};
 try{await fastReadClock(async()=>{await assert.rejects(waitSignal(b.loadBootModes({overviewOnly:true}),'bounded settings read'),/读取超时/);await assert.rejects(waitSignal(b.loadBootModes({overviewOnly:true}),'bounded settings retry'),/读取超时/);assert.equal(reads,1);assert.deepEqual(p.settings,before);p.invalidate();delete p.hooks.settingsRead;const current=await waitSignal(b.loadBootModes({overviewOnly:true}),'fresh settings generation');assert.equal(current.document.revision,doc.revision);release();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(p.settings,before);assert.equal(p.calls.length,0);});}finally{release();delete p.hooks.settingsRead;}
 return {readTimeouts:2,underlyingRequests:1,newGenerationIndependent:true,nativeWrites:0,automaticRetries:0};
});
await test('duplicate global application paths preserve the existing name across Windows case and slash spelling',async()=>{
 const before=structuredClone(p.settings.quickApps);await assert.rejects(b.addBootSharedApplication('Do not rename',String.raw`c:\fixture\APP.exe`,before.apps),/已在全局快捷应用库/);assert.deepEqual(p.settings.quickApps,before);assert(!p.calls.some(c=>c.op==='settings.quickApps.write'||c.op==='app.launch'));return {globalNameUnchanged:true,duplicateEntries:0,launchedApplications:0};
});
await test('shared application add cannot cross a power notification',async()=>{
 const before=structuredClone(p.settings.quickApps.apps);
 p.hooks.settingsWrite=()=>{p.state.powerLifecycle={...p.defaultReceiptPower,observedNotificationSequence:1,publicationRevision:2};};
 const add=()=>b.addBootSharedApplication('New',String.raw`G:\fixture\new.exe`,before);
 assert.equal(await add(),undefined);
 assert.deepEqual(p.settings.quickApps.apps,before);
 delete p.hooks.settingsWrite;
 const saved=await add();
 assert.equal(saved.length,before.length+1);
 assert.deepEqual(saved,p.settings.quickApps.apps);
 return {retiredAttemptPublished:false,newReadySaved:true};
});
await test('all sixteen scene transitions preserve the current runtime and follow the latest Xbox/Steam startup matrix',async ready=>{
 await ready();
 const evidence=[];
 for(const from of ['global','steam','xbox','xbox-steam'])for(const to of ['global','steam','xbox','xbox-steam']){
  p.reset();p.state.xbox=true;const doc=await fresh();stored(doc);const current=structuredClone(p.settings.input),games=gameState();const first=await b.chooseBootMode(from,doc,true);const previousXbox=p.state.xbox,previousSteam=p.state.steam,beforeCalls=p.calls.length;const next=await b.chooseBootMode(to,first,true);const expectedXbox=to==='global'?previousXbox:to==='xbox'||to==='xbox-steam';assert.equal(p.state.xbox,expectedXbox);assert.equal(p.state.steam,to==='steam'||to==='xbox-steam');assert.equal(next.current,'global');assert.equal(next.boot,to);assert.deepEqual(p.settings.input,current);assert.equal(gameState(),games);assert.equal(p.calls.slice(beforeCalls).filter(row=>row.op==='startup.xbox').length,to==='global'?0:1);evidence.push({from,to,xbox:expectedXbox,steam:p.state.steam,currentUnchanged:true});
 }return evidence;
});
await test('all 16 mode transitions commit Windows Xbox or None before reboot while preserving live input',async ready=>{
 await ready();
 const rows=[];for(const from of m.BOOT_MODE_IDS)for(const to of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();stored(doc);const oldInput=structuredClone(p.settings.input);const first=await b.chooseBootMode(from,doc,true);const beforeHome=p.state.homeApp,beforeFlag=p.state.xbox;
  const next=await b.chooseBootMode(to,first,true);const expectedHome=to==='global'?beforeHome:to==='xbox'||to==='xbox-steam'?'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App':'';
  assert.equal(p.state.homeApp,expectedHome);assert.equal(p.state.xbox,to==='global'?beforeFlag:to==='xbox'||to==='xbox-steam');assert.deepEqual(p.settings.input,oldInput);assert.equal(next.current,doc.current);
  rows.push({from,to,home:p.state.homeApp,immediate:true,liveInputUnchanged:true});
 }return rows;
});
await test('failed home selection is retained as pending, and explicit selection retry repairs it now',async ready=>{
 await ready();
 const doc=await fresh();stored(doc);const live=structuredClone(p.settings.input);p.faults['startup.home']=1;const first=await b.chooseBootMode('xbox-steam',doc,true);assert.match(first.bootNotice,/Windows 开机配置.*startup.home/);assert.notEqual(p.state.homeApp,'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App');
 const retry=await b.chooseBootMode('xbox-steam',first,true);assert.equal(retry.bootNotice,undefined);assert.equal(p.state.homeApp,'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App');assert.equal(p.state.xbox,true);assert.deepEqual(p.settings.input,live);
});
await test('failed platform startup writes retain an honest pending notice and explicit retry clears it after success',async ready=>{
 await ready();
 const doc=await fresh();stored(doc);p.faults['startup.xbox']=1;const first=await b.chooseBootMode('xbox-steam',doc,true);assert.match(first.bootNotice,/Windows 开机配置.*injected/);assert.match(p.settings.extensions.bootModes.bootNotice,/Windows 开机配置/);assert.equal(first.current,'global');const retry=await b.chooseBootMode('xbox-steam',first,true);assert.equal(retry.bootNotice,undefined);assert.equal(p.state.xbox,true);assert.equal(p.state.steam,true);
});
await test('shared CPU alerts survive scene overrides and restores in all four modes',async ready=>{
 const {compileMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');
 const {m:owner,build}=await compileMonitorOwner(out,{inMemory:true});
 if(startupRegression){
  const files=Object.keys(build.metafile.inputs).filter(file=>file.startsWith('src/'));
  assert(files.includes('src/bridge/monitorHudModel.ts')&&files.includes('src/bridge/monitorOutput.ts'));
  for(const [file,hash] of Object.entries(fingerprints(files))){
   if(report.sourceHashes[file])assert.equal(report.sourceHashes[file],hash,file);
   else report.sourceHashes[file]=hash;
  }
 }
 for(const mode of m.BOOT_MODE_IDS){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  const live={popupEnabled:false,cpuThrottleAlert:true,cpuTemperatureAlert:true,cpuTemperatureLimit:85};
  const damaged={popupEnabled:null,cpuThrottleAlert:'true',cpuTemperatureAlert:false,cpuTemperatureLimit:-1};
  Object.assign(doc.global.monitor.preferences,damaged);
  if(mode!=='global')doc.scenes[mode].overrides.monitor={preferences:{popupEnabled:true,cpuThrottleAlert:false,cpuTemperatureAlert:true,cpuTemperatureLimit:100}};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.settings.rtss.monitorOutput={...doc.global.monitor.preferences,...live};
  q.state.monitor=structuredClone(q.settings.rtss.monitorOutput);
  await a.boot.restoreSelectedBootMode();
  const stored=q.settings.extensions.bootModes;
  for(const [key,value] of Object.entries({...live,cpuTemperatureAlert:false})){
   assert.equal(stored.activeSnapshot.monitor.preferences[key],value,mode+' restore '+key);
   assert.equal(q.calls.findLast(c=>c.op==='monitor.apply').value[key],value,mode+' apply '+key);
   assert.equal(stored.global.monitor.preferences[key],damaged[key],mode+' must not migrate on read '+key);
  }
 }
 for(const corrupt of [false,true])for(const partial of [false,true])
 for(const explicitTiming of [true,false])for(const muted of [false,true]){
  const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const legacy={ymccTemplate:'A',ymcc:{scale:.75},...(explicitTiming?{ymccVisibility:'always'}:{}),cpuTemperatureLimit:95};
  if(corrupt)Object.assign(legacy,{popupEnabled:null,cpuThrottleAlert:'false',cpuTemperatureAlert:1,cpuTemperatureLimit:999});
  doc.global.monitor.preferences=legacy;
  if(partial)doc.unresolvedGlobal=['softwareLaunch'];
  assert.equal(m.hasStoredBootOverview(doc),!partial);
  q.settings.extensions.bootModes=structuredClone(doc);
  const current={popupEnabled:!muted,cpuThrottleAlert:true,cpuTemperatureAlert:true,cpuTemperatureLimit:80};
  q.settings.rtss.monitorOutput={...current,ymccVisibility:'game-running',ymccTemplate:'B',ymcc:{scale:2}};
  const original=structuredClone(q.settings);
  const {document,baseline}=await a.boot.loadBootModes({editorOnly:true});
  assert.deepEqual(q.settings,original,'preview must not persist inherited choices');
  assert.deepEqual(document.global.monitor.preferences,legacy);
  const opening=baseline.monitor.preferences;
  for(const mode of m.BOOT_MODE_IDS){
   const prefs=m.previewBootMode(document,mode,baseline).monitor.preferences;
   assert.equal(prefs.cpuThrottleAlert,true,mode+' missing throttle');
   assert.equal(prefs.cpuTemperatureAlert,true);
   assert.equal(prefs.cpuTemperatureLimit,corrupt?80:95,'only a valid explicit global limit wins');
   assert.equal(prefs.popupEnabled,!muted);
   assert.equal(prefs.ymccVisibility,explicitTiming?'always':'game-running');
   assert.equal(prefs.ymcc.scale,.75);
   assert.equal(prefs.ymccTemplate,'A');
  }
  const draft=structuredClone(document);
  draft.global.monitor.preferences={...opening,ymccTemplate:'B',cpuTemperatureLimit:100,cpuThrottleAlert:false};
  q.settings.rtss.monitorOutput.cpuTemperatureAlert=false;
  const saved=await a.boot.saveBootModes(draft,document.revision,undefined,document,opening.ymccVisibility,undefined,opening);
  const final=saved.global.monitor.preferences;
  assert.equal(final.cpuTemperatureAlert,false,'unmodified inherited alert must use the latest value at save');
  assert.equal(final.cpuThrottleAlert,false,'explicit global edit wins');
  assert.equal(final.cpuTemperatureLimit,100);
  assert.equal(final.popupEnabled,!muted);
 }
 for(const mode of ['xbox','steam','xbox-steam','global'])for(const on of [true,false])
 for(const throttle of [true,false])for(const heat of [true,false]){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const desired={popupEnabled:on,cpuThrottleAlert:throttle,cpuTemperatureAlert:heat,cpuTemperatureLimit:on?85:95};
  const stale={popupEnabled:!on,cpuThrottleAlert:!throttle,cpuTemperatureAlert:!heat,cpuTemperatureLimit:90};
  doc.boot=mode;doc.bootEnabled=true;
  Object.assign(doc.global.monitor.preferences,desired);
  if(mode!=='global')doc.scenes[mode].overrides.monitor={preferences:{...doc.global.monitor.preferences,...stale,enabled:false}};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.hooks.monitorWriter=async(value,options,power)=>{
   owner.state.settings=structuredClone(q.settings);
   const result=await owner.monitor.saveMonitorOutputPreferences(value,options,power);
   assert.deepEqual(owner.state.settings.rtss.monitorOutput,result);
   return result;
  };
  await a.boot.restoreSelectedBootMode();
  const snapshot=q.settings.extensions.bootModes.activeSnapshot.monitor.preferences;
  for(const [key,value]of Object.entries(desired)){
   assert.equal(snapshot[key],value,mode+' snapshot '+key);
   assert.equal(q.settings.rtss.monitorOutput[key],value,mode+' saved '+key);
   assert.equal(q.calls.findLast(c=>c.op==='monitor.apply').value[key],value,mode+' dispatched '+key);
  }
  if(mode!=='global')assert.equal(snapshot.enabled,false);
 }
});
await test('common startup preserves partial list failures in the durable module receipt',async ready=>{
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const timing of ['scene','steam','manual'])for(const kind of ['unreadable','invalid','duplicate','mixed','uncertain','disabled','library','running','steamscale','steamcheat','scale-on']){
  const key=[mode,timing,kind].join('/');
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  const library='C:/fixture/quick.exe';
  const collision=['steamscale','steamcheat','scale-on'].includes(kind);
  if(kind==='library'||collision)q.settings.quickApps.apps=[{id:'quick',name:'Quick',path:library}];
  doc.global.softwareLaunch={paths:kind==='library'||collision?[library]:[],delay:0,timing};
  doc.global.audioOptimization.enabled=false;
  q.settings.extensions.bootModes=structuredClone(doc);
  const fixed={steamscale:{enabled:false,token:'off'},steamcheat:{enabled:false,token:'off'}};
  const valid={id:'good',name:'Good',exe:'C:/fixture/good.exe',enabled:true,token:'good'};
  if(kind==='scale-on')fixed.steamscale={enabled:true,token:'steamscale:original'};
  const custom=collision?[valid,{...valid,id:kind==='steamcheat'?kind:'steamscale',exe:library,enabled:kind!=='scale-on',token:'reserved'}]:
   kind==='invalid'?[{...valid,token:null}]:
   kind==='duplicate'?[valid,{...valid,id:'other',exe:'C:/FIXTURE/GOOD.exe',token:'other'}]:
   kind==='disabled'?[{...valid,enabled:false}]:['unreadable','library'].includes(kind)?[]:[valid];
  q.state.commonApps={ok:true,fixed,custom,...(['unreadable','mixed','uncertain','library','running'].includes(kind)?{unreadableCustom:1}:{})};
  if(kind==='running')q.state.runningApps=[valid.exe];
  const original=structuredClone(q.state.commonApps);
  q.state.steamUi={known:true,running:false};
  if(kind==='uncertain')q.hooks.shellExecute=()=>{throw Error('lost reply')};
  const result=()=>q.settings.extensions.bootModesStartupResult;
  const dispatched=()=>q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path);
  const selected=collision||['mixed','uncertain','library','running'].includes(kind);
  try{
   await a.boot.restoreSelectedBootMode();
   if(timing==='steam'&&selected){
    assert.equal(result().modules.softwareLaunch.state,'waiting',key);
    assert.deepEqual(dispatched(),[],key);
   }
   q.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.restoreSelectedBootMode();
   const sends=selected&&kind!=='running'&&timing!=='manual';
   const sent=sends?[kind==='library'?library:valid.exe]:[];
   if(kind==='scale-on'&&sends)sent.unshift('C:/fixture/LosslessScaling.exe');
   assert.deepEqual(dispatched(),sent,key);
   if(collision){
    assert.equal(result().modules.frameGeneration.state,kind==='scale-on'?(sends?'requested':'saved'):'disabled',key);
    assert(result().skipped.some(line=>line.includes('编号冲突')),key);
   }
   const expected=kind==='disabled'?'disabled':timing==='manual'&&selected?'saved':kind==='uncertain'?'waiting':'skipped';
   assert.equal(result().modules.softwareLaunch.state,expected,key);
   if(expected==='skipped')assert(result().skipped.includes(result().modules.softwareLaunch.detail),key);
   const reopened=await a.boot.loadBootModes({overviewOnly:true});
   assert.deepEqual(reopened.startupResult.modules.softwareLaunch,result().modules.softwareLaunch,key);
   assert.deepEqual(q.state.commonApps,original,key);
   rows.push(key);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 return rows;
});
await test('FxSound and the common app list retain independent startup receipts',async ready=>{
 // FxSound shares the clock, not the success/failure of unrelated apps.
 const audioRows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const timing of ['scene','steam'])
 for(const list of ['fixed','custom','running','empty'])for(const audio of ['lost','unconfirmed','ok','malformed']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const key=[mode,timing,list,audio].join('/'),exe='C:/fixture/music.exe';
  doc.boot=mode;doc.bootEnabled=true;
  doc.global.softwareLaunch={paths:[],timing,delay:0};
  doc.global.audioOptimization.enabled=true;
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:list==='fixed',token:'scale'},steamcheat:{enabled:false,token:'off'}},
   custom:['custom','running'].includes(list)?[{id:'player',name:'player',exe,enabled:true,token:'player'}]:[]};
  if(list==='running')q.state.runningApps=[exe];
  if(audio==='lost')q.hooks.fxSet=()=>{throw Error('lost audio receipt')};
  if(audio==='unconfirmed'||audio==='malformed')q.state.fxReply={ok:true,reason:'audio not confirmed',
   state:{known:true,installed:true,running:true,enabled:true,selected:audio==='malformed'?'false':false}};
  q.state.steamUi={known:true,running:false};
  try{
   await a.boot.restoreSelectedBootMode();
   q.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.restoreSelectedBootMode();
   assert.equal(q.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').length,1,key);
   assert.deepEqual(q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path),
    list==='fixed'?['C:/fixture/LosslessScaling.exe']:list==='custom'?[exe]:[],key);
   const result=(await a.boot.loadBootModes({overviewOnly:true})).startupResult;
   assert.equal(result.modules.frameGeneration.state,list==='fixed'?'requested':'disabled',key);
   assert.equal(result.modules.softwareLaunch.state,list==='empty'?'disabled':list==='running'?'active':'requested',key);
   assert.equal(result.modules.audioOptimization.state,audio==='lost'?'failed':audio==='ok'?'active':'waiting',key);
   assert.equal(result.pending.some(line=>line.includes('audio')),audio!=='ok',key);
   audioRows.push(key);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 return audioRows;
});
await test('unreadable common startup entries are reported without blocking valid apps',async ready=>{
 for(const mode of m.BOOT_MODE_IDS)for(const timing of ['scene','steam','manual'])for(const enabled of [false,true])for(const recovered of [false,true]){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=mode!=='global';
  doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing,delay:0};
  doc.global.audioOptimization.enabled=enabled;
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.commonApps={ok:false};
  if(recovered)q.hooks.steamStartupRead=()=>{
   q.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'late'},steamcheat:{enabled:false,token:'off'}},custom:[]};
  };
  q.state.steamUi={known:true,running:false};
  await a.boot.restoreSelectedBootMode();
  if(recovered)assert.equal(q.state.commonApps.ok,true);
  const audio=()=>q.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').map(c=>c.value.enabled);
  assert.deepEqual(audio(),enabled&&timing==='scene'?[true]:[]);
  q.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
  await q.emitMemoryIpc('steam.uiStateChanged',{});
  await q.emitMemoryIpc('steam.uiStateChanged',{});
  assert.deepEqual(audio(),enabled&&timing!=='manual'?[true]:[]);
  assert(!q.calls.some(c=>c.op==='app.launch'));
  const result=q.settings.extensions.bootModesStartupResult;
  assert.equal(result.modules.frameGeneration.state,'waiting');
  assert.equal(result.mode,mode);
  assert.equal(result.modules.softwareLaunch.state,'waiting',mode+' '+timing+' linked list unavailable, FxSound='+enabled);
  assert.equal(result.modules.audioOptimization.state,!enabled?'disabled':timing==='manual'?'saved':'active');
  assert.ok(result.pending.includes(result.modules.softwareLaunch.detail));
  assert.deepEqual(q.settings.extensions.bootModes.global.softwareLaunch,doc.global.softwareLaunch);
 }
 const a=await runtimeBundle(out);await ready(a);
 const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 q.settings.extensions.bootModes=structuredClone(doc);
 q.state.commonApps={ok:true,unreadableCustom:2,
  fixed:{steamscale:{enabled:true,token:null},steamcheat:{enabled:false,token:'off'}},
  custom:[{id:'conflicting',name:'conflict',exe:'C:/fixture/conflict.exe',enabled:false,token:null},
          {id:'valid',name:'valid',exe:'C:/fixture/valid.exe',enabled:true,token:'good'}]};
 await a.boot.restoreSelectedBootMode();
 const result=q.settings.extensions.bootModesStartupResult;
 assert.deepEqual(q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path),['C:/fixture/valid.exe']);
 for(const fragment of ['2 个自选启动文件','steamscale','conflicting'])
  assert(result.skipped.some(s=>s.includes(fragment)),JSON.stringify(result.skipped));
 assert(!q.calls.some(c=>c.op==='ipc.steam.links.config.edit'||c.op==='addon.set'));
});
await test('legacy common startup blocks unconfirmed schedules and honors native switches after confirmation',async ready=>{
 for(const mode of m.BOOT_MODE_IDS)for(const manual of [true,false]){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  doc.global.softwareLaunch={paths:[],...(manual?{timing:'manual',delay:-1}:{timing:'scene'})};
  doc.global.audioOptimization.enabled=true;
  q.settings.extensions.bootModes=structuredClone(doc);
  await a.boot.restoreSelectedBootMode();
  assert.equal(q.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').length,manual?0:1);
  assert(!q.settings.extensions.bootModesStartupResult.pending.some(v=>v.includes('延迟')));
 }
 for(const mode of m.BOOT_MODE_IDS)for(const timing of ['scene','steam'])for(const delay of [-1,31,0.5,null]){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  const plan={paths:['C:/fixture/app.exe'],timing,delay};
  doc.global.softwareLaunch=structuredClone(plan);
  doc.global.audioOptimization.enabled=true;
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'on'}},
   custom:[{id:'fixture',name:'custom',exe:'C:/fixture/custom.exe',enabled:true,token:'good'}]};
  try{
   await a.boot.restoreSelectedBootMode();
   q.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   const receipt=q.settings.extensions.bootModesStartupResult;
   assert.deepEqual(q.calls.filter(c=>c.op==='app.launch'||c.op==='ipc.fxsound.setEnabled').map(c=>c.op),[],mode+' '+timing+' invalid delay '+delay);
   assert.equal(receipt.modules.softwareLaunch.state,'waiting');
   assert(receipt.pending.some(v=>v.includes('延迟')));
   assert.equal(q.settings.extensions.bootModes.activeSnapshot.softwareLaunch.timing,null);
   assert.deepEqual(q.settings.extensions.bootModes.activeSnapshot.softwareLaunch.paths,[]);
   assert.deepEqual(q.settings.extensions.bootModes.global.softwareLaunch,plan);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 for(const mode of m.BOOT_MODE_IDS)for(const missing of [true,false]){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  const plan={paths:['C:/fixture/app.exe'],delay:0,...(missing?{}:{timing:null})};
  doc.global.softwareLaunch=structuredClone(plan);
  doc.global.audioOptimization.enabled=true;
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:true,token:'trainer'}},
   custom:[{id:'fixture',name:'custom',exe:'C:/fixture/custom.exe',enabled:true,token:'good'}]};
  await a.boot.restoreSelectedBootMode();
  const receipt=q.settings.extensions.bootModesStartupResult;
  assert.deepEqual(q.calls.filter(c=>c.op==='app.launch'||c.op==='ipc.fxsound.setEnabled').map(c=>c.op),[],mode+' missing timing='+missing);
  assert.equal(receipt.modules.softwareLaunch.state,'waiting');
  assert(receipt.pending.some(v=>v.includes('选择启动时机')));
  const reopened=await a.boot.loadBootModes({overviewOnly:true});
  assert(reopened.document.unresolvedGlobal.includes('softwareLaunch'));
  assert.deepEqual(reopened.document.global.softwareLaunch,plan);
  const active=q.settings.extensions.bootModes.activeSnapshot.softwareLaunch;
  assert.deepEqual(active.paths,[],'unconfirmed apps leaked into the startup snapshot');
  assert.equal(active.timing,null);
  assert.deepEqual(reopened.document.activeSnapshot.softwareLaunch.paths,[]);
  assert.equal(reopened.document.activeSnapshot.softwareLaunch.timing,null);
  assert.equal(reopened.document.global.audioOptimization.enabled,true);
 }
 for(const mode of m.BOOT_MODE_IDS)for(const confirmed of [false,true]){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  for(const key of ['charge','frameGeneration','audioOptimization'])delete doc.global[key];
  doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:0};
  if(!confirmed)doc.unresolvedGlobal=['softwareLaunch'];
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},custom:[]};
  await a.boot.restoreSelectedBootMode();
  const receipt=q.settings.extensions.bootModesStartupResult;
  assert.deepEqual(q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path).sort(),
    confirmed?['C:/fixture/LosslessScaling.exe','C:/fixture/app.exe']:[],mode);
  assert.equal(receipt.modules.charge.state,'unchanged');
  assert.equal(receipt.modules.frameGeneration.state,confirmed?'requested':'waiting');
  assert.deepEqual(q.settings.extensions.bootModes.activeSnapshot.softwareLaunch.paths,
   confirmed?['C:/fixture/app.exe']:[]);
  assert.equal(receipt.pending.some(v=>v.includes('选择启动时机')),!confirmed);
  assert(receipt.pending.some(v=>v.includes('确认是否启动 FxSound')));
  assert(!receipt.pending.some(v=>v.includes('充电限制')||v.includes('小黄鸭联动')));
 }
});
await test('EarlyStart automatic restore preserves unrelated commands and only explicit selection authorizes replacement',async ready=>{
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const entry of ['custom','racing','owned','explicit']){
  const a=await runtimeBundle(out);await ready(a);
  const p=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const advanced=mode.includes('steam'), custom='other application logon command';
  doc.boot=mode;doc.bootEnabled=true;
  p.settings.extensions.bootModes=structuredClone(doc);
  p.state.steam=false;p.state.earlyCommand=custom;
  if(entry==='explicit'){
   const saved=await a.boot.chooseBootMode(mode,doc);
   assert.equal(saved.preparation.steps.steam.state,'confirmed');
   assert.equal(p.calls.filter(c=>c.op==='startup.commandRepair').length,1);
   assert.equal(p.state.steam,advanced);
   assert.notEqual(p.state.earlyCommand,custom);
  }else{
   if(entry!=='custom'){
    p.state.steam=!advanced;
    p.state.earlyCommand=advanced?'':String.raw`"C:\SOFT\YeMan\PowerControl\YeManSteam.bat"`;
   }
   if(entry==='racing')p.hooks.steamStartupWrite=()=>{p.state.steam=false;p.state.earlyCommand=custom};
   await a.boot.restoreSelectedBootMode();
   await a.boot.restoreSelectedBootMode();
   const result=p.settings.extensions.bootModesStartupResult;
   assert.equal(result.mode,mode);
   assert.equal(p.state.earlyCommand===custom,entry!=='owned',mode+' '+entry+' command');
   assert.equal(p.calls.filter(c=>c.op==='startup.steam').length,entry==='custom'?0:1);
   assert(!p.calls.some(c=>c.op==='startup.commandRepair'));
   assert.equal(result.pending.some(s=>s.includes('Steam 开机路径')),entry!=='owned');
   if(entry==='owned')assert.equal(p.state.steam,advanced);
  }
  assert(!p.calls.some(c=>c.op==='steam.launch'));
  rows.push({mode,entry});
 }
 for(const kind of ['custom','owned','racing']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='steam';doc.bootEnabled=true;
  doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'manual',delay:7};
  q.settings.extensions.bootModes=structuredClone(doc);
  const custom='another program command';
  q.state.steam=kind!=='custom';
  q.state.earlyCommand=q.state.steam?String.raw`"C:\SOFT\YeMan\PowerControl\YeManSteam.bat"`:custom;
  if(kind==='racing')q.hooks.steamStartupWrite=()=>{q.state.earlyCommand=custom;q.state.steam=false};
  const state=await a.boot.loadBootModes({overviewOnly:true});
  const saved=await a.boot.resetBootModeBanks(state);
  assert.equal(q.state.earlyCommand,kind==='owned'?'':custom,'reset '+kind);
  assert.equal(saved.bootEnabled,false);
  assert.equal(saved.boot,'global');
  assert.equal(saved.preparation.steps.steam.state,kind==='owned'?'confirmed':'failed');
  assert.deepEqual(saved.global.softwareLaunch,doc.global.softwareLaunch);
  assert(!q.calls.some(c=>c.op==='startup.commandRepair'||c.op==='steam.launch'));
  rows.push({mode:'reset',entry:kind});
 }
 return rows;
});
await test('common startup rechecks Lossless Scaling after compatibility work without blocking peers',async ready=>{
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const kind of ['started','unknown','changed','failed','clear','running']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,scale='C:/fixture/LosslessScaling.exe',peer='C:/fixture/other.exe';
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  doc.global.softwareLaunch={paths:[],delay:0,timing:'scene'};
  q.settings.extensions.bootModes=structuredClone(doc);
  const grant={enabled:true,token:'initial'};
  q.state.commonApps={ok:true,fixed:{steamscale:grant,steamcheat:{enabled:false,token:'off'}},
   custom:[{id:'other',name:'other',exe:peer,enabled:true,token:'peer'}]};
  q.state.runningApps=kind==='running'?[scale]:[];
  let prepared=false;
  q.hooks.losslessPreflight=()=>{
   prepared=true;
   if(kind==='started')q.state.runningApps=[scale];
   if(kind==='changed')grant.token='replacement';
   if(kind==='failed')throw Error('compatibility unavailable');
  };
  q.hooks.processRead=path=>{if(path===scale&&prepared&&kind==='unknown')return {found:'false'};};
  try{
   await a.boot.restoreSelectedBootMode();await a.boot.restoreSelectedBootMode();
   const key=mode+' '+kind;
   assert.deepEqual(q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path).sort(),kind==='clear'?[scale,peer].sort():[peer],key);
   assert.equal(q.calls.filter(c=>c.op==='lossless.preflight').length,kind==='running'?0:1,key);
   const reopened=await a.boot.loadBootModes({overviewOnly:true});
   assert.equal(reopened.startupResult.modules.frameGeneration.state,
    kind==='clear'?'requested':kind==='running'||kind==='started'?'active':'waiting',key);
   rows.push({mode,kind});
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }
 return rows;
});
await test('common startup launches once across four modes and respects disabled or changed entries',async ready=>{
 for(const mode of m.BOOT_MODE_IDS)for(const timing of ['scene','steam'])for(const kind of ['running','both','mixed','lost','disable-scale','change-token','replace-library','invalid-process','false-string',
  'bad-file','missing-file','bad-ack','refused']){
  const scale='C:/fixture/LosslessScaling.exe',fixedCase=['disable-scale','change-token'].includes(kind);
  const stale=fixedCase||kind==='replace-library'||kind==='invalid-process'||kind==='false-string';
  const fileCase=kind==='bad-file'||kind==='missing-file',ackCase=kind==='bad-ack'||kind==='refused';
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const path='C:/fixture/app.exe',custom='C:/fixture/other.exe';
  doc.boot=mode;doc.bootEnabled=true;
  doc.global.softwareLaunch={paths:fixedCase?[]:[path],delay:0,timing};
  doc.global.audioOptimization.enabled=false;
  q.settings.quickApps.apps=[{id:'already',name:'already',path}];
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:false,token:'off'},steamcheat:{enabled:false,token:'off'}},
   custom:kind==='running'||stale?[]:[{id:'other',name:'other',exe:custom,enabled:true,token:'other'}]};
  q.state.runningApps=fixedCase?[scale]:kind==='both'?[path,custom]:[path];
  const grant=q.state.commonApps.fixed.steamscale;
  if(fixedCase)Object.assign(grant,{enabled:true,token:'initial'});
  q.hooks.processRead=exe=>{
   if(exe===scale&&fixedCase)Object.assign(grant,{enabled:kind==='change-token',token:'changed'});
   if(exe===path&&kind==='replace-library')q.settings.quickApps.apps[0].id='replacement';
   if(exe===path&&kind==='invalid-process')return {};
   if(exe===path&&kind==='false-string')return {found:'false'};
  };
  q.state.steamUi={known:true,running:false};
  if(kind==='lost')q.hooks.shellExecute=()=>{throw Error('lost linked reply')};
  if(fileCase)q.state.existsReplies={[custom]:kind==='missing-file'?false:'false'};
  if(ackCase)q.state.launchReplies={[custom]:kind==='refused'?false:{ok:false}};
  try{
   await a.boot.restoreSelectedBootMode();
   q.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.restoreSelectedBootMode();
   const sent=kind==='mixed'||kind==='lost'||ackCase;
   assert.deepEqual(q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path),sent?[custom]:[],mode+' '+timing+' '+kind);
   if(fileCase)assert(!q.calls.some(c=>c.op==='process.find'&&c.value===custom),kind+' must stop before process lookup');
   const result=q.settings.extensions.bootModesStartupResult;
   const state=kind==='replace-library'||kind==='missing-file'?'skipped':
    stale||kind==='lost'||ackCase||fileCase?'waiting':sent?'requested':'active';
   if(fixedCase)assert.equal(result.modules.frameGeneration.state,'waiting',mode+' '+timing+' '+kind);
   assert.equal(result.modules.softwareLaunch.state,state,mode+' '+timing+' '+kind);
   const reopened=await a.boot.loadBootModes({overviewOnly:true});
   assert.equal(reopened.startupResult.modules.softwareLaunch.state,state);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 for(const mode of ['global','xbox','steam','xbox-steam']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  if(mode==='steam')doc.scenes.steam.overrides.frameGeneration={enabled:true};
  const reserved=['Steam.exe.lnk','SteamWebHelper.EXE.LNK','FxSound.exe.lnk','LosslessScaling.exe.lnk','Game Cheats Manager.exe.lnk']
    .map(file=>'C:/fixture/'+file);
  const ordinary='C:/fixture/Steam Tools.exe.lnk';
  const paths=[...reserved,ordinary];
  doc.global.softwareLaunch={paths,listed:paths,timing:'scene',delay:0};
  q.settings.quickApps.apps=paths.map(path=>({name:path.split('/').pop(),path}));
  q.settings.extensions.bootModes=structuredClone(doc);
  const custom=['selected','disabled','changed'].map(id=>({id,name:id,exe:'C:/fixture/'+id+'.exe',enabled:id!=='disabled',token:id}));
  custom.push({id:'steam',name:'Steam',exe:'C:/fixture/Steam.exe',enabled:true,token:'steam-current'});
  const conflict='C:/fixture/duplicate.exe';
  const twins=[{id:'first',name:'duplicate',exe:conflict,enabled:false,token:'off'},
   {id:'second',name:'duplicate',exe:'c:\\FIXTURE\\DUPLICATE.EXE',enabled:true,token:'on'}];
  custom.push(...(mode.includes('xbox')?twins.reverse():twins));
  doc.global.softwareLaunch.paths.push(conflict);
  q.settings.extensions.bootModes=structuredClone(doc);
  q.settings.quickApps.apps.push({name:'duplicate',path:conflict});
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},custom};
  q.hooks.processRead=path=>{if(path.endsWith('changed.exe'))custom[2].enabled=false;};
  await a.boot.restoreSelectedBootMode();await a.boot.restoreSelectedBootMode();
  const dispatched=q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path).sort();
  assert.deepEqual(dispatched,['C:/fixture/LosslessScaling.exe',ordinary,'C:/fixture/selected.exe'],mode+': '+dispatched.join(', '));
  const reopened=a.boot.readStoredBootMode(q.settings,await a.boot.captureBootModeSnapshot());
  assert.deepEqual([...reopened.global.softwareLaunch.paths],[ordinary,conflict]);
  assert.deepEqual([...reopened.global.softwareLaunch.listed],[ordinary,conflict]);
  assert.equal(q.settings.quickApps.apps.length,reserved.length+2,'must leave manual library intact');
  assert.ok(q.settings.extensions.bootModesStartupResult.skipped.some(s=>s.includes('重复')));
  assert.deepEqual(q.calls.find(c=>c.op==='app.launch'&&c.value.path.endsWith('/LosslessScaling.exe')).value.commonStartup,
    {id:'steamscale',token:'on'});
 }
 // A delayed boot must not adopt a library entry added or replaced while waiting.
 for(const mode of ['global','xbox','steam','xbox-steam']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const row=id=>({id,name:id,path:'C:/fixture/'+id+'.exe'});
  const [keep,late,replaced,during,legacy,removed]=['keep','late','replaced','during','legacy','removed'].map(row);
  delete legacy.id;
  if(mode.includes('xbox'))delete replaced.id; // legacy row re-added by the new picker
  doc.boot=mode;doc.bootEnabled=true;
  doc.global.softwareLaunch={timing:'steam',delay:0,paths:[late,replaced,during,removed,keep,legacy].map(r=>r.path)};
  q.settings.quickApps.apps=[keep,replaced,during,legacy,removed];
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.steamUi={known:true,running:false};
  await a.boot.restoreSelectedBootMode();
  const launches=()=>q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path);
  assert.deepEqual(launches(),[]);
  assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'waiting');
  const renamed={...keep,name:'renamed',path:'c:\\FIXTURE\\KEEP.exe'};
  q.settings.quickApps.apps=[late,{...replaced,id:'replacement'},renamed,legacy,during];
  q.hooks.processRead=path=>{
   if(path===during.path)q.settings.quickApps.apps.find(r=>r.path===path).id='changed';
  };
  q.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
  await q.emitMemoryIpc('steam.uiStateChanged',{});
  await q.emitMemoryIpc('steam.uiStateChanged',{});
  assert.deepEqual(launches(),[renamed.path,legacy.path],mode+' queued library grants');
  assert.deepEqual(q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.quickAppGrant),[{id:keep.id},{}]);
  assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'skipped');
  assert.deepEqual(q.settings.extensions.bootModes.global.softwareLaunch.paths,doc.global.softwareLaunch.paths);
 }
 const a=await runtimeBundle(out);await ready(a);
 const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 doc.global.softwareLaunch={timing:'steam',delay:30,paths:['C:/fixture/gone.exe']};
 a.ports.settings.extensions.bootModes=structuredClone(doc);
 a.ports.state.steamUi={known:true,running:false};
 await a.boot.restoreSelectedBootMode();
 const result=a.ports.settings.extensions.bootModesStartupResult;
 assert.equal(result.modules.softwareLaunch.state,'skipped');
 assert.ok(!result.pending.some(s=>s.startsWith('快捷应用：')),'no waiting for a missing-only list');
});
await test('choosing boot is startup selection only, independent from current runtime and applications',async ready=>{
 await ready();
 assert.deepEqual(changes().map(c=>c.op),['ipc.power.lifecycle']);
 p.calls.length=0;
 const doc=await fresh(),games=gameState();doc.current='xbox';doc.boot='global';doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene'};stored(doc);const before=JSON.stringify(p.settings.input);
 const next=await b.chooseBootMode('steam',doc,true);assert.equal(next.boot,'steam');assert.equal(next.current,'xbox');assert.equal(next.bootEnabled,true);assert.equal(JSON.stringify(p.settings.input),before);assert.equal(gameState(),games);
 assert.deepEqual(changes().map(c=>c.op).sort(),['fx.set','ipc.bootMode.legacyStartup.retire','ipc.bootMode.legacyStartup.retire','ipc.steam.links.config.get','ipc.steam.links.config.get','startup.commandRepair','startup.handheld','startup.home','startup.steam','startup.xbox']);
 assert.deepEqual(p.calls.filter(c=>c.op==='ipc.bootMode.legacyStartup.retire').map(c=>c.value.step),['legacyMouse','audioStartup']);
 assert.deepEqual(p.calls.filter(c=>c.op==='fx.set'||c.op==='addon.set').map(c=>c.op==='fx.set'?c.value:c.value.enabled),[false]);assert.equal(p.state.steam,true);assert.equal(p.state.xbox,false);
});
await test('a replacement during frame startup baseline read prevents every platform write',async()=>{
 for(const id of ['xbox','steam','xbox-steam']){
  const a=await runtimeBundle(out),q=a.ports,draft=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  q.settings.extensions.bootModes=structuredClone(draft);
  let enter,release;const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  q.hooks.frameStartupBaselineRead=()=>{enter();return held;};
  const pending=a.boot.chooseBootMode(id,draft).then(value=>({value}),error=>({error}));
  try{
   await waitSignal(entered,'frame startup baseline read');
   assert.equal(q.settings.extensions.bootModes.boot,id,'frame baseline read preceded durable selection');
   assert.equal(q.settings.extensions.bootModes.preparation.status,'preparing');
   const newer=structuredClone(q.settings.extensions.bootModes);newer.revision++;newer.boot='global';delete newer.preparation;
   q.settings.extensions.bootModes=newer;release();
   assert.match(String((await pending).error),/所属配置已变化/);
   assert.deepEqual(q.settings.extensions.bootModes,newer);
   assert.deepEqual(q.calls.filter(c=>!['settings.update','ipc.bootMode.startup.identity'].includes(c.op)),[{op:'ipc.steam.links.config.get',value:{key:'steamscale'}}]);
  }finally{release();await pending;}
 }
});
await test('non-startup mode application rejects immediately for every mode without touching settings, native IO, input, or event ownership',async()=>{
 const doc=await fresh();stored(doc);const before=structuredClone(p.settings),native=structuredClone(p.state),events=structuredClone(p.ipcEvents);const rejected=[];
 for(const id of ['global','xbox','steam','xbox-steam'])for(const options of [undefined,{}, {startup:false},{startup:'true'},{startup:1}]){await assert.rejects(()=>b.applyBootMode(id,doc,options),/开机|重启|startup/i);assert.deepEqual(p.settings,before);assert.deepEqual(p.state,native);assert.deepEqual(p.calls,[]);assert.deepEqual(p.ipcEvents,events);rejected.push({id,startup:options?.startup??null});}
 await assert.rejects(()=>b.applyBootMode('steam',null),/开机|重启|startup/i);assert.deepEqual(p.settings,before);assert.deepEqual(p.calls,[]);return {rejectedCalls:rejected.length+1,nativeWrites:0,settingsWrites:0,eventOwnershipChanges:0};
});
await test('startup engine applies every mode without manually entering Steam or Xbox, cold-launching platforms, or rewriting OS startup preferences',async()=>{
 const evidence=[];for(const id of ['global','xbox','steam','xbox-steam']){p.reset();const doc=await fresh(),games=gameState();doc.boot=id;doc.bootEnabled=true;stored(doc);p.state.steamUi.known=false;p.faults['steam.launch']=1;const platformBefore={xbox:p.state.xbox,steamUi:structuredClone(p.state.steamUi)};const {document:next,receipt}=await startMode(id,doc);assert.equal(next.current,id);assert.equal(next.boot,id);assert.equal(next.bootEnabled,true);assert.equal(gameState(),games);assert.deepEqual({xbox:p.state.xbox,steamUi:p.state.steamUi},platformBefore);assert(!p.calls.some(c=>c.op.startsWith('steam.')||c.op==='platform.set'||c.op.startsWith('startup.')));assert(!receipt.applied.some(value=>value.includes('Steam 大屏')||value.includes('Xbox 全屏')));evidence.push({mode:id,currentAfterStartup:next.current,manualPlatformCalls:0,gameProfilesUnchanged:true});}return evidence;
});
await test('bootEnabled false disables both startup platforms and invokes no runtime or mouse owners',async ready=>{
 await ready();
 assert.deepEqual(changes().map(c=>c.op),['ipc.power.lifecycle']);
 p.calls.length=0;
 const doc=await fresh();doc.bootEnabled=true;p.state.xbox=true;p.state.steam=true;stored(doc);const next=await b.chooseBootMode('xbox-steam',doc,false);
 assert.equal(next.boot,'xbox-steam');assert.equal(next.bootEnabled,false);assert.equal(next.current,'global');assert.equal(p.state.xbox,false);assert.equal(p.state.steam,false);assert(changes().every(startupOnly));
});
await test('stale boot selection fails before external startup writes and keeps newer revision',async()=>{
 const doc=await fresh();const newer=structuredClone(doc);newer.revision=4;newer.boot='xbox';stored(newer);const before=JSON.stringify(p.settings);await assert.rejects(b.chooseBootMode('steam',doc,true));assert.deepEqual(changes(),[]);assert.equal(JSON.stringify(p.settings),before);
 for(const id of m.BOOT_MODE_IDS){
  const a=await runtimeBundle(out),q=a.ports,draft=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());q.settings.extensions.bootModes=structuredClone(draft);
  let enter,release;const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  q.hooks.bootIdentity=()=>{enter();return held;};
  const settled=a.boot.chooseBootMode(id,draft).then(value=>({value}),error=>({error}));
  await waitSignal(entered,'mode identity before settings reset');
  q.invalidate();const replacement=structuredClone(draft);replacement.global.background.ui.backgroundOpacity=.6;q.settings.extensions.bootModes=replacement;
  const beforeReset=structuredClone(q.settings),atReset=q.calls.length;release('fixture-windows-boot-1');
  const result=await settled;assert.match(String(result.error),/stale generation/);
  assert.deepEqual(q.settings,beforeReset,'A mode request from the old settings generation wrote into the new settings');
  assert.deepEqual(q.calls.slice(atReset),[],'Stale boot selection entered the settings transaction or dispatched startup');
 }
 for(const operation of ['selection','save']){
  const a=await runtimeBundle(out),q=a.ports,draft=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());q.settings.extensions.bootModes=structuredClone(draft);
  let enter,release;const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  q.hooks.bootIdentity=()=>{enter();return held;};
  const block=a.boot.saveBootModes(draft).then(value=>({value}),error=>({error}));
  await waitSignal(entered,'first save holding the boot-mode queue');
  const waiting=(operation==='selection'?a.boot.chooseBootMode('steam',draft):a.boot.saveBootModes(draft)).then(value=>({value}),error=>({error}));
  q.invalidate();const beforeReset=structuredClone(q.settings);delete q.hooks.bootIdentity;release('fixture-windows-boot-1');
  assert.match(String((await block).error),/stale generation/);assert.match(String((await waiting).error),/stale generation/);
  assert.deepEqual(q.settings,beforeReset,'An older queued settings request reached the replacement generation');
 }
 for(const operation of ['save','selection']){
  const a=await runtimeBundle(out),q=a.ports,persisted=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  q.settings.extensions.bootModes=structuredClone(persisted);
  let enter,release;const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  q.hooks.bootIdentity=()=>{enter();return held;};
  const block=assert.rejects(a.boot.saveBootModes(persisted,persisted.revision+1),/其他窗口修改/);
  await waitSignal(entered,'rejected save holding the queue');
  const draft=structuredClone(persisted);
  if(operation==='save')draft.scenes.steam.name='submitted';
  const pending=operation==='save'?a.boot.saveBootModes(draft):a.boot.chooseBootMode('steam',draft);
  draft.scenes.steam.name='changed after submission';draft.boot='xbox';draft.revision++;
  delete q.hooks.bootIdentity;release('fixture-windows-boot-1');await block;
  const saved=await pending;
  assert.equal(saved.revision,persisted.revision+1);
  assert.equal(saved.boot,operation==='save'?persisted.boot:'steam');
  assert.equal(q.settings.extensions.bootModes.scenes.steam.name,operation==='save'?'submitted':persisted.scenes.steam.name);
 }
 return {staleRevisionRejected:true,generationWhileReadingIdentity:4,staleQueuedRequests:2,immutableQueuedRequests:2};
});
await test('startup fallback materializes unconfigured global including an old same-boot ghost marker',async()=>{
 if(process.argv.includes('--startup-claim-sparse-storage')){
  const {runStartupClaimSparseStorage}=await import('./boot_modes_fixture/preparation.mjs');
  return await runStartupClaimSparseStorage(out,{native:globalThis.__bootModeSaveNative,seed:await b.captureBootModeSnapshot(),model:m});
 }
 const evidence=[];
 for(const ghost of [false,true]){
  const a=await runtimeBundle(out);a.ports.reset();
  a.ports.settings.extensions=ghost?{bootModesAppliedBoot:'fixture-windows-boot-1'}:{};
  a.ports.settings.startupDesired.virtualGamepadPersona='elite';a.ports.settings.startupDesired.gyroPreset='off';
  a.ports.settings.startupDesired.fanControl=false;
  a.ports.settings.input.outputTarget={...a.ports.settings.input.outputTarget,persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};
  a.ports.state.steam=true;a.ports.state.earlyCommand='"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';
  const games=structuredClone(a.ports.settings.gameProfiles);
  await a.boot.restoreSelectedBootMode();
  const saved=a.ports.settings.extensions.bootModes;
  assert.equal(saved.schema,1);assert.equal(saved.current,'global');assert.equal(saved.boot,'global');
  assert.equal(saved.global.input.persona,'disabled');assert.equal(saved.global.fan,undefined);assert.equal(a.ports.settings.startupDesired.fanControl,false);
  assert.equal(a.ports.settings.input.outputTarget.persona,'disabled');assert.equal(a.ports.state.steam,false);
  assert.equal(a.ports.settings.extensions.bootModesStartupResult.mode,'global');
  assert.deepEqual(a.ports.settings.gameProfiles,games);
  const revision=saved.revision,operations=a.ports.calls.length;await a.boot.restoreSelectedBootMode();
  assert.equal(a.ports.calls.length,operations);assert.equal(a.ports.settings.extensions.bootModes.revision,revision);
  evidence.push({ghost,materialized:true,current:'global',startupPersona:'disabled',advancedSteam:false,appliedOnce:true});
 }
 return evidence;
});
await test('explicit performance targets replace only their own inherited invalid flags',async ready=>{
 await ready();
 const rows=[];
 for(const mode of ['xbox','steam','xbox-steam'])for(const kind of ['complete','partial','invalid','nested','cpu-only','tdp-only']){
  p.reset();
  const doc=await fresh(),controls=doc.global.performance.controls;
  for(const side of ['ac','dc'])Object.assign(controls[side],{tdpValid:false,cpuValid:false});
  const ac=structuredClone(controls.ac);
  Object.assign(ac,{mode:'manual',tdp:24});
  if(kind!=='invalid'){delete ac.tdpValid;delete ac.cpuValid;}
  const own=kind==='partial'?{manual:{coreMode:'bigOnly'}}:
   kind==='tdp-only'?{tdp:24,tdpCeiling:30}:kind==='cpu-only'?{mode:'manual',manual:ac.manual}:ac;
  doc.scenes[mode].overrides.performance=kind==='nested'?{schedule:{controls:{ac:own}}}:{controls:{ac:own}};
  doc.boot=mode;doc.bootEnabled=true;
  stored(doc);
  const {document}=await b.loadBootModes({editorOnly:true});
  const original=structuredClone(document);
  const resolved=m.resolveBootMode(document,mode);
  const expected=[['complete','nested','tdp-only'].includes(kind),['complete','nested','cpu-only'].includes(kind)];
  const validity=bank=>[bank.tdpValid!==false,bank.cpuValid!==false];
  assert.deepEqual(validity(resolved.performance.controls.ac),expected,mode+' '+kind+' preview');
  assert.deepEqual(document,original);
  const started=await startMode(mode,document);
  const reopened=await b.loadBootModes({editorOnly:true});
  for(const target of [p.settings.performanceSchedule,started.document.activeSnapshot.performance,reopened.document.activeSnapshot.performance]){
   assert.deepEqual(validity(target.controls.ac),expected,mode+' '+kind+' applied');
   assert.deepEqual(validity(target.controls.dc),[false,false]);
  }
  assert.deepEqual(reopened.document.scenes,original.scenes);
  assert.deepEqual(reopened.document.global.performance,original.global.performance);
  rows.push({mode,kind,expected});
 }
 return rows;
});
await test('inactive named-tier defaults cannot claim scheduling or reset inherited power schemes',async()=>{
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const {schedule}=createPerformanceMemoryFixture(),rows=[];
 for(const mode of ['xbox','steam','xbox-steam'])for(const kind of ['defaults','inactive','bad-name','active','control','scheme','explicit-yeman','nested-choice']){
  const {boot,model,ports:q}=await runtimeBundle(out);
  q.state.performanceSnapshot=schedule.snapshotPerformanceSchedule;
  q.state.performanceControls=schedule.continuousControlsFromSchedule;
  const inherited={ac:'bal',dc:'besteff'};
  Object.assign(q.settings.performanceSchedule,{configured:false,enabled:false,powerSchemes:inherited});
  q.settings.performanceSchedule.controls.ac.tdp=27;
  const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  const legacy=structuredClone(schedule.defaultPerformanceScheduleConfig());
  if(kind==='inactive'){legacy.configured=true;legacy.profiles={ac:{eco:{tdpMax:12}}};}
  if(kind==='bad-name'){legacy.configured=true;legacy.active={ac:'unknown',dc:'unsupported'};}
  if(kind==='active'){legacy.configured=true;legacy.profiles.ac.elite.tdpMax=43;}
  if(kind==='nested-choice')legacy.powerSchemes.ac='bestperf';
  const own=doc.scenes[mode].overrides.performance={schedule:legacy,frames:{ac:{fps:72}}};
  if(kind==='control')own.controls={ac:{tdp:23}};
  if(kind==='scheme'||kind==='explicit-yeman')own.powerSchemes={ac:kind==='scheme'?'bestperf':'yeman'};
  const enabled=!['defaults','inactive','bad-name'].includes(kind);
  const schemes=kind==='active'||kind==='nested-choice'?legacy.powerSchemes:{...inherited,...own.powerSchemes};
  q.settings.extensions.bootModes=structuredClone(doc);
  const ctx=await boot.loadBootModes({editorOnly:true});
  const preview=model.previewBootMode(ctx.document,mode,ctx.baseline).performance;
  await boot.restoreSelectedBootMode();
  const saved=q.settings.performanceSchedule;
  assert.deepEqual([saved.configured,saved.enabled],[enabled,enabled],mode+' '+kind);
  assert.equal(saved.controls.ac.tdp,kind==='control'?23:kind==='active'?43:27,kind);
  assert.deepEqual(preview.powerSchemes,schemes,kind+' preview');
  assert.deepEqual(saved.powerSchemes,schemes,kind+' startup');
  assert.deepEqual(q.settings.extensions.bootModes.scenes,doc.scenes);
  assert.equal(q.settings.rtss.frameRates.ac.fps,72);
  rows.push({mode,kind,enabled,schemes});
 }
 return rows;
});
await test('inactive legacy tiers do not activate a frame-only scene or replace current watts',async()=>{
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const {schedule}=createPerformanceMemoryFixture();
 const rows=[];
 for(const mode of ['xbox','steam','xbox-steam'])for(const kind of ['inactive','missing','disabled','bad-name','fps-only','active','modern','single']){
  const {boot,model,ports:q}=await runtimeBundle(out);
  q.state.performanceSnapshot=schedule.snapshotPerformanceSchedule;
  q.state.performanceControls=schedule.continuousControlsFromSchedule;
  Object.assign(q.settings.performanceSchedule,{configured:false,enabled:false});
  q.settings.performanceSchedule.controls.ac.tdp=27;
  const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  const legacy={configured:kind!=='disabled',enabled:true,active:{ac:'balanced'},profiles:{ac:{performance:{tdpMax:40}}}};
  if(kind==='missing'||kind==='single')delete legacy.active;
  if(kind==='single')delete legacy.configured;
  if(kind==='bad-name'){legacy.active.ac='unknown';legacy.profiles.ac.elite={tdpMax:49};}
  if(kind==='fps-only')legacy.profiles.ac.balanced={fpsTarget:72};
  if(kind==='active'||kind==='disabled')legacy.active.ac='performance';
  const own=doc.scenes[mode].overrides.performance={schedule:legacy,frames:{ac:{fps:72}}};
  if(kind==='modern')own.controls={ac:{tdp:21}};
  q.settings.extensions.bootModes=structuredClone(doc);
  await boot.restoreSelectedBootMode();
  const saved=q.settings.performanceSchedule,enabled=['active','modern','single'].includes(kind);
  assert.deepEqual([saved.configured,saved.enabled],[enabled,enabled],mode+' '+kind);
  assert.equal(saved.controls.ac.tdp,kind==='modern'?21:enabled?40:27,mode+' '+kind);
  assert.equal(q.settings.rtss.frameRates.ac.fps,72);
  assert.deepEqual(q.settings.extensions.bootModes.scenes,doc.scenes);
  rows.push({mode,kind,enabled,tdp:saved.controls.ac.tdp});
 }
 return rows;
});
await test('selected legacy schedule tiers survive modern global inheritance without replacing explicit controls',async ready=>{
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const {schedule}=createPerformanceMemoryFixture({ports:{initialSettings:structuredClone(p.settings)}});
 const rows=[];
 await ready();
 for(const mode of ['global','xbox','steam','xbox-steam'])for(const kind of ['both','ac-only','modern','invalid','manual','sparse']){
  p.reset();
  p.state.performanceSnapshot=schedule.snapshotPerformanceSchedule;
  p.state.performanceControls=schedule.continuousControlsFromSchedule;
  const doc=await fresh(),legacy=structuredClone(schedule.defaultPerformanceScheduleConfig());
  legacy.enabled=kind!=='manual';legacy.configured=true;
  legacy.active={ac:'performance',dc:'balanced'};
  Object.assign(legacy.profiles.ac.performance,{tdpMax:43,coreMode:'only-big',tdpStrategy:'small'});
  Object.assign(legacy.profiles.dc.balanced,{tdpMax:17,coreMode:'only-small',tdpStrategy:'none'});
  if(kind==='invalid')legacy.profiles.ac.performance.tdpValid=false;
  if(kind==='ac-only')delete legacy.profiles.dc;
  const own={schedule:legacy};
  if(kind==='modern'){
   own.controls=structuredClone(doc.global.performance.controls);
   own.controls.ac.tdp=21;own.controls.ac.manual.coreMode='littleFirst';
  }
  const expected=structuredClone(own.controls??schedule.continuousControlsFromSchedule(schedule.snapshotPerformanceSchedule(legacy)));
  if(kind==='sparse'){own.controls={ac:{tdp:22}};expected.ac.tdp=22;}
  if(kind==='ac-only')expected.dc=structuredClone(doc.global.performance.controls.dc);
  if(mode==='global')doc.global.performance=own;
  else doc.scenes[mode].overrides.performance=own;
  doc.boot=mode;doc.bootEnabled=true;
  stored(doc);
  const ctx=await b.loadBootModes({editorOnly:true});
  const draft=structuredClone(ctx.document);draft.global.background.ui.backgroundOpacity=.46;
  const saved=await b.saveBootModes(draft,draft.revision,ctx.initialSource,ctx.document);
  const shown=m.previewBootMode(saved,mode,ctx.baseline).performance.controls;
  const result=await startMode(mode,saved);
  for(const bank of [shown,p.settings.performanceSchedule.controls,result.receipt.modules.performance.requested.controls]){
   for(const side of ['ac','dc']){
    const pick=x=>[x.mode,x.tdp,x.tdpCeiling,x.tdpValid,x.manual.coreMode,x.auto.coreLow,x.auto.coreHigh,x.auto.saving];
    assert.deepEqual(pick(bank[side]),pick(expected[side]),[mode,kind,side].join(':'));
   }
  }
  assert.deepEqual(p.settings.extensions.bootModes.scenes,doc.scenes);
  assert.deepEqual(p.settings.extensions.bootModes.global.performance,doc.global.performance);
  rows.push({mode,kind,ac:shown.ac.tdp,dc:shown.dc.tdp,invalid:shown.ac.tdpValid===false});
 }
 return rows;
});
await test('legacy schedule banks take precedence over inherited performance values without replacing explicit edits',async ready=>{
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const {schedule}=createPerformanceMemoryFixture({ports:{initialSettings:structuredClone(p.settings)}});
 await ready();
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const shape of ['nested','edited','partial']){
  p.reset();
  p.state.performanceSnapshot=schedule.snapshotPerformanceSchedule;
  p.state.performanceControls=schedule.continuousControlsFromSchedule;
  const doc=await fresh(),base=doc.global.performance;
  doc.boot=id;doc.bootEnabled=true;
  const controls=structuredClone(base.controls);
  Object.assign(controls.ac,{tdp:42,tdpCeiling:58,mode:'manual'});
  controls.ac.manual.coreMode='bigOnly';
  Object.assign(controls.dc,{tdp:17,tdpCeiling:24,mode:'auto'});
  Object.assign(controls.dc.auto,{coreLow:'littleOnly',coreHigh:'littleFirst',coreSplit:11});
  const powerSchemes={ac:'bestperf',dc:'besteff'};
  const legacy={schedule:{...base.schedule,configured:true,enabled:true,controls,powerSchemes},frames:base.frames};
  if(shape==='edited'){
   legacy.controls=structuredClone(controls);legacy.controls.ac.tdp=34;
   legacy.controls.ac.manual.coreMode='littleFirst';
   legacy.powerSchemes={...powerSchemes,ac:'bal'};
  }
  if(shape==='partial'){
   if(id==='global'){
    doc.unresolvedGlobal=['performance'];
   }else{
    base.powerSchemes.dc='bal';
   }
   legacy.schedule.controls={ac:controls.ac};
   legacy.schedule.powerSchemes={ac:powerSchemes.ac};
  }
  if(id==='global')doc.global.performance=legacy;
  else doc.scenes[id].overrides.performance=legacy;
  stored(doc);
  const {document}=await b.loadBootModes({editorOnly:true});
  const before=structuredClone(document);
  const reference=await b.captureBootModeSnapshot();
  const shown=m.previewBootMode(document,id,reference).performance;
  const ac=shape==='edited'?legacy.controls.ac:controls.ac;
  const dc=shape==='partial'?base.controls.dc:controls.dc;
  const schemes=shape==='edited'?legacy.powerSchemes:shape==='partial'?{ac:'bestperf',dc:id==='global'?reference.performance.powerSchemes.dc:'bal'}:powerSchemes;
  assert.deepEqual(shown.controls??shown.schedule.controls,{...controls,ac,dc},id+' '+shape+' preview');
  assert.deepEqual(shown.powerSchemes??shown.schedule.powerSchemes,schemes);
  assert.deepEqual(document,before,'preview mutated saved preferences');
  await startMode(id,document);
  const applied=p.settings.performanceSchedule;
  assert.equal(applied.controls.ac.tdp,ac.tdp);
  assert.equal(applied.controls.ac.manual.coreMode,ac.manual.coreMode);
  assert.equal(applied.controls.dc.tdp,dc.tdp);
  assert.equal(applied.controls.dc.auto.coreHigh,dc.auto.coreHigh);
  assert.deepEqual(applied.powerSchemes,schemes);
  assert.deepEqual(p.settings.extensions.bootModes.scenes,before.scenes);
  rows.push({id,shape,ac:ac.tdp,dc:dc.tdp,schemes});
 }
 return rows;
});
await test('ordinary repairs clear only the replaced global performance fault through reboot',async ready=>{
 await ready();
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const seed=m.createBootModeDocument(await b.captureBootModeSnapshot()),rows=[];
 const edits={
  slider:{tdp:19},frequency:{manual:{frequencyMHz:3200}},bias:{auto:{bias:75}},
  core:{manual:{coreMode:'littleOnly'}},otherMode:{manual:{frequencyMHz:3100}},
  sameTarget:{tdp:21},samePair:{tdp:21,tdpCeiling:21},
  repairOtherMode:{manual:{frequencyMHz:3200}},repairFrequency:{manual:{frequencyMHz:4000}},
  repairBias:{auto:{bias:75}},unlimited:{manual:{unlimited:true}},
 };
 for(const side of ['ac','dc'])for(const [kind,patch] of Object.entries(edits)){
  const other=side==='ac'?'dc':'ac',key=side+'/'+kind;
  const f=createPerformanceMemoryFixture({side:other,mode:kind==='bias'||kind==='repairBias'?'auto':'manual'});
  const doc=structuredClone(seed),schedule=structuredClone(f.settings.performanceSchedule);
  const bank=schedule.controls[side];
  Object.assign(bank,{tdp:12,tdpCeiling:27,tdpValid:false,cpuValid:false});
  if(kind==='otherMode'||kind==='repairOtherMode')bank.mode='auto';
  if(kind==='repairFrequency')bank.manual.frequencyMHz=2400;
  schedule.controls[other].tdpValid=false;
  schedule.controls[other].cpuValid=false;
  doc.global.performance={schedule};
  if(side==='ac')doc.global.performance.controls=structuredClone(schedule.controls);
  const live=f.settings.performanceSchedule.controls[side];
  live.tdp=21;
  if(kind.startsWith('repair'))live.cpuValid=false;
  if(kind==='repairBias')live.auto.bias=75;
  if(kind.startsWith('same'))live.tdpValid=false;
  if(kind==='samePair')live.tdpCeiling=21;
  doc.current='steam';
  doc.scenes.steam.overrides.performance={controls:structuredClone(f.settings.performanceSchedule.controls)};
  f.settings.extensions={bootModes:structuredClone(doc)};
  const current=await f.schedule.getContinuousPerformanceSnapshot('global',side);
  await f.schedule.updateContinuousPerformanceControls(current.identity,patch);
  const saved=structuredClone(f.settings.extensions.bootModes);
  assert.equal(saved.revision,doc.revision+1,key);
  assert.deepEqual(saved.scenes,doc.scenes,key);
  const expected=structuredClone(schedule.controls),target=expected[side];
  if(patch.tdp){
   Object.assign(target,patch);
   delete target.tdpValid;
  }else{
   Object.assign(target.manual,patch.manual);
   Object.assign(target.auto,patch.auto);
   if(['frequency','bias','repairFrequency','repairBias','unlimited'].includes(kind))delete target.cpuValid;
  }
  const perf=saved.global.performance;
  assert.deepEqual(perf.schedule.controls,expected,key+' schedule');
  assert.deepEqual(perf.controls,side==='ac'?expected:undefined,key+' mirror');
  for(const mode of m.BOOT_MODE_IDS){
   const a=await runtimeBundle(out),q=a.ports,copy=structuredClone(saved);
   q.state.performanceSnapshot=f.schedule.snapshotPerformanceSchedule;
   q.state.performanceControls=f.schedule.continuousControlsFromSchedule;
   copy.bootEnabled=true;copy.boot=mode;
   q.settings.extensions.bootModes=copy;
   try{
    await a.boot.restoreSelectedBootMode();
    const result=structuredClone(q.settings.performanceSchedule.controls);
    assert.deepEqual(result,mode==='steam'?doc.scenes.steam.overrides.performance.controls:expected,key+'/'+mode);
    rows.push(key+'/'+mode);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  }
 }
 return rows;
});
await test('ordinary core and scheme edits preserve legacy global banks through four-mode startup',async ready=>{
 await ready();
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const seed=m.createBootModeDocument(await b.captureBootModeSnapshot()),rows=[];
 const {evaluatePerformanceModule,models}=await import('./fixtures/performance_memory_fixture.mjs');
 const ts=createRequire(import.meta.url)('typescript');
 function editorFunction(file,name){
  const script=fs.readFileSync('src/components/'+file+'.vue','utf8').split('</script>')[0].split('<script setup lang="ts">')[1];
  const ast=ts.createSourceFile(file+'.ts',script,ts.ScriptTarget.Latest,true);
  return ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name).getText(ast);
 }
 const handlers='export '+editorFunction('BootPerformanceSettings','change')+'\n'+editorFunction('BootModeFields','set');
 for(const side of ['ac','dc'])for(const enabled of [false,true])for(const mode of m.BOOT_MODE_IDS){
  const f=createPerformanceMemoryFixture(),doc=structuredClone(seed),scene=mode!=='global';
  const schedule=structuredClone(f.settings.performanceSchedule);
  Object.assign(schedule,{configured:!enabled,enabled:!enabled});
  const controls=schedule.controls;
  controls[side].mode='auto';
  Object.assign(controls[side].auto,{bias:60,saving:'none',floatProtection:!enabled});
  doc.global.performance={schedule};
  const props={bank:side,module:'performance',scene,storedValue:scene?{}:doc.global.performance};
  let saved;
  const editor=evaluatePerformanceModule(handlers,{},{
   props,side:{value:side},performanceManual:{value:false},powerScheme:{value:'yeman'},
   data:{value:{controls}},patchContinuousBank:models.patchContinuousBank,
   emit:(event,value)=>{assert.equal(event,'change');saved=JSON.parse(JSON.stringify(value))},
  });
  editor.change({auto:{floatProtection:enabled}});
  if(scene){
   assert.deepEqual(saved,{controls:{[side]:{auto:{floatProtection:enabled}}}});
   doc.scenes[mode].overrides.performance=saved;
  }else doc.global.performance=saved;
  doc.bootEnabled=true;doc.boot=mode;
  const a=await runtimeBundle(out),q=a.ports,key='guard/'+mode+'/'+side+'/'+enabled;
  q.state.performanceSnapshot=f.schedule.snapshotPerformanceSchedule;
  q.state.performanceControls=f.schedule.continuousControlsFromSchedule;
  q.settings.extensions.bootModes=JSON.parse(JSON.stringify(doc));
  try{
   await a.boot.restoreSelectedBootMode();
   const applied=q.settings.performanceSchedule;
   assert.equal(applied.configured,true,key);
   assert.equal(applied.enabled,true,key);
   assert.equal(applied.controls[side].auto.floatProtection===true,enabled,key);
   assert.equal(applied.controls[side].auto.bias,60,key);
   const other=side==='ac'?'dc':'ac';
   assert.deepEqual(structuredClone(applied.controls[other]),controls[other],key);
   rows.push(key);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
 }
 for(const side of ['ac','dc'])for(const edit of ['core','scheme','watts','slider','cap','guardOn','guardOff'])for(const shape of ['nested','both']){
  const other=side==='ac'?'dc':'ac',key=side+'/'+edit+'/'+shape;
  const f=createPerformanceMemoryFixture({side:other}),doc=structuredClone(seed);
  const schedule=structuredClone(f.settings.performanceSchedule);
  Object.assign(schedule.controls.ac,{tdp:37,tdpCeiling:49});
  Object.assign(schedule.controls.dc,{tdp:18,tdpCeiling:23});
  if(edit==='watts'||edit==='cap')schedule.controls[side].tdp=12;
  schedule.controls[other].manual.coreMode='bigOnly';
  schedule.powerSchemes={[side]:'yeman',[other]:'bestperf'};
  const guard=edit.startsWith('guard');
  if(guard){
   schedule.controls[side].mode='auto';
   schedule.controls[side].auto.floatProtection=edit==='guardOff';
  }
  const expected=structuredClone(schedule);
  if(edit==='watts'&&side==='dc')schedule.controls[side].tdpValid=false;
  doc.global.performance={schedule};
  if(shape==='both'){
   Object.assign(doc.global.performance,structuredClone({controls:schedule.controls,powerSchemes:schedule.powerSchemes}));
   schedule.controls[other].tdp=16;
   schedule.powerSchemes[other]='bal';
  }
  doc.current='steam';
  doc.scenes.steam.overrides.performance={controls:structuredClone(f.settings.performanceSchedule.controls)};
  if(guard)delete doc.scenes.steam.overrides.performance.controls[side].auto.floatProtection;
  f.settings.extensions={bootModes:structuredClone(doc)};
  const live=f.settings.performanceSchedule.controls[side];
  live.tdp=16;
  if(guard){
   live.mode='auto';
   live.auto.floatProtection=edit==='guardOff';
  }
  const current=await f.schedule.getContinuousPerformanceSnapshot('global',side);
  const patch={core:{manual:{coreMode:'littleOnly'}},scheme:{powerScheme:'besteff'},
   watts:{tdp:16,tdpCeiling:16},slider:{tdp:17},cap:{tdpCeiling:16},guardOn:{auto:{floatProtection:true}},guardOff:{auto:{floatProtection:false}}}[edit];
  await f.schedule.updateContinuousPerformanceControls(current.identity,patch);
  if(edit==='core')expected.controls[side].manual.coreMode='littleOnly';
  else if(edit==='scheme')expected.powerSchemes[side]='besteff';
  else if(edit==='guardOn')expected.controls[side].auto.floatProtection=true;
  else if(edit==='guardOff')expected.controls[side].auto.floatProtection=false;
  else Object.assign(expected.controls[side],patch);
  const saved=structuredClone(f.settings.extensions.bootModes);
  assert.equal(saved.revision,doc.revision+1,key);
  assert.deepEqual(saved.scenes,doc.scenes,key);
  for(const mode of m.BOOT_MODE_IDS){
   const a=await runtimeBundle(out),q=a.ports,copy=structuredClone(saved);
   q.state.performanceSnapshot=f.schedule.snapshotPerformanceSchedule;
   q.state.performanceControls=f.schedule.continuousControlsFromSchedule;
   copy.bootEnabled=true;copy.boot=mode;
   q.settings.extensions.bootModes=copy;
   try{
    await a.boot.restoreSelectedBootMode();
    const applied=structuredClone(q.settings.performanceSchedule);
    const sceneControls=structuredClone(doc.scenes.steam.overrides.performance.controls);
    // Missing scene leaves follow ordinary changes; explicit off is covered above.
    if(guard)sceneControls[side].auto.floatProtection=edit==='guardOn';
    assert.deepEqual(applied.controls,mode==='steam'?sceneControls:expected.controls,key+'/'+mode);
    assert.deepEqual(applied.powerSchemes,expected.powerSchemes,key+'/'+mode);
    rows.push(key+'/'+mode);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  }
 }
 return rows;
});
await test('ordinary FPS choice survives divergent scene and global frame banks without adopting the other side',async ready=>{
 await ready();
 const {createPerformanceMemoryFixture,evaluatePerformanceModule,frames}=await import('./fixtures/performance_memory_fixture.mjs');
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const compiled=await compileSettingsConsumer(process.cwd());
 const seed=m.createBootModeDocument(await b.captureBootModeSnapshot());
 const rows=[];
 for(const writer of ['limits','performance'])for(const side of ['ac','dc'])for(const kind of ['off','target','ceiling','missing']){
  const other=side==='ac'?'dc':'ac',doc=structuredClone(seed);
  const live={fps:60,ceiling:120,lastFps:60},fallback={fps:30,ceiling:45,lastFps:30};
  const requested=kind==='off'?{fps:0,ceiling:0,lastFps:60}:kind==='target'?{fps:59,ceiling:120,lastFps:59}:{...live,ceiling:200};
  doc.global.performance.frames={[other]:fallback,...(kind==='missing'?{}:{[side]:{...fallback,futureKey:42}})};
  doc.scenes.steam.overrides.performance={frames:{[side]:live}};
  doc.current='steam';
  const rates=structuredClone(frames.frameRatePair({ac:live,dc:live}));
  const initial={extensions:{bootModes:structuredClone(doc)},rtss:{frameRates:rates,templateDefaults:false}};
  let saved;
  if(writer==='limits'){
   const memory=createSettingsFixture(compiled,initial);
   await memory.repo.loadSettings();
   const limits=evaluatePerformanceModule(fs.readFileSync('src/bridge/frameRateLimits.ts','utf8'),{
    './settingsRepository':memory.repo,'./frameRateModel':frames,'./gamePolicyTarget':{getPolicyGame:()=>null},
    './gamedetect':{isGameStatusCurrent:()=>true},'./yeman':{},'./powerSource':{},'./api':{},'./powerLifecycleState':{},'./performanceSchedule':{},'./autofloat':{}});
   await limits.saveGlobalFrameRate(side,requested);
   saved=memory.document();
  }else{
   const f=createPerformanceMemoryFixture({side});
   Object.assign(f.settings,initial);
   const current=await f.schedule.getContinuousPerformanceSnapshot('global',side);
   await f.schedule.updateContinuousPerformanceControls(current.identity,{frameRate:requested});
   saved=structuredClone(f.settings);
  }
  const key=writer+'/'+side+'/'+kind,stored=saved.extensions.bootModes;
  assert.deepEqual(saved.rtss.frameRates[side],requested,key+' live');
  assert.deepEqual(stored.global.performance.frames[side],{...requested,...(kind==='missing'?{}:{futureKey:42})},key+' global');
  assert.deepEqual(stored.global.performance.frames[other],fallback,key+' untouched side');
  assert.deepEqual(stored.scenes,doc.scenes,key+' scenes');
  assert.equal(stored.revision,doc.revision+1,key+' revision');
  assert.deepEqual(stored.global.performance.controls,doc.global.performance.controls);
  for(const mode of m.BOOT_MODE_IDS){
   const a=await runtimeBundle(out),q=a.ports;
   const copy=structuredClone(stored);
   copy.bootEnabled=true;copy.boot=mode;
   q.settings.extensions.bootModes=copy;
   q.settings.rtss.frameRates={ac:{fps:90},dc:{fps:90}};
   q.settings.rtss.templateDefaults=false;
   try{
    await a.boot.restoreSelectedBootMode();
    const expected=mode==='steam'?live:requested;
    for(const pair of [q.settings.rtss.frameRates,q.settings.extensions.bootModes.activeSnapshot.performance.frames]){
     assert.deepEqual(structuredClone(frames.frameRateSetting(pair[side])),expected,key+' '+mode+' restored side');
     assert.deepEqual(structuredClone(frames.frameRateSetting(pair[other])),fallback,key+' '+mode+' untouched side');
    }
    assert.deepEqual(q.settings.extensions.bootModes.scenes,doc.scenes);
    rows.push(key+'/'+mode);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse()}
  }
 }
 return rows;
});
await test('old performance presets preserve unspecified frame sides and apply explicit OFF without capturing references',async ready=>{
 await ready();
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const kind of ['neither','ac','dc-off','inherited']){
  p.reset();
  const ac={fps:84,ceiling:120,lastFps:84},dc={fps:0,ceiling:0,lastFps:59};
  if(kind==='dc-off')Object.assign(dc,{fps:51,ceiling:60,lastFps:51});
  p.settings.rtss.frameRates={ac,dc};p.settings.rtss.templateDefaults=false;
  const raw=await fresh();
  raw.boot=mode;raw.bootEnabled=true;
  delete raw.global.performance.frames;
  const own=mode==='global'?raw.global.performance:(raw.scenes[mode].overrides.performance={});
  if(kind==='ac')own.frames={ac:{fps:75}};
  if(kind==='dc-off')own.frames={dc:{fps:0}};
  if(kind==='inherited')raw.global.performance.frames={ac:{fps:0,lastFps:82,ceiling:0}};
  raw.global.performance.controls.ac.tdp=23;
  stored(raw);
  const expected=kind==='neither'?[84,0]:kind==='ac'?[75,0]:kind==='dc-off'?[84,0]:[0,0];
  const check=(pair,label)=>{
   assert.deepEqual([pair?.ac?.fps,pair?.dc?.fps],expected,mode+' '+kind+' '+label);
   assert.equal(pair.dc.lastFps,dc.lastFps);
   assert.equal(pair.dc.ceiling,0);
   if(kind==='neither'||kind==='dc-off')assert.deepEqual(pair.ac,ac);
   if(kind==='inherited')assert.equal(pair.ac.lastFps,82);
  };
  for(const options of [{overviewOnly:true},{editorOnly:true},{}]){
   const {document,baseline}=await b.loadBootModes(options);
   check(m.previewBootMode(document,mode,baseline).performance.frames,'preview');
   assert.deepEqual(document.global.performance.frames,raw.global.performance.frames);
   assert.deepEqual(document.scenes,raw.scenes);
  }
  const ctx=await b.loadBootModes({editorOnly:true});
  const draft=structuredClone(ctx.document);draft.global.background.ui.backgroundOpacity=.43;
  const saved=await b.saveBootModes(draft,draft.revision,ctx.initialSource,ctx.document);
  const result=await startMode(mode,saved);
  check(p.settings.rtss.frameRates,'runtime');
  check(result.receipt.modules.performance.requested.frames,'receipt');
  check(result.document.activeSnapshot.performance.frames,'active');
  assert.deepEqual(result.document.global.performance.frames,raw.global.performance.frames);
  assert.deepEqual(result.document.scenes,raw.scenes);
  rows.push({mode,kind,expected});
 }
 return rows;
});
await test('first boot frame rates honor legacy sources, explicit off, and device templates',async()=>{
 const rows=[];
 for(const [kind,ac,dc] of [['profile',72,0],['scalar',57,57],['desktop',200,60],['portable',120,60],['saved',0,49]]){
  const a=await runtimeBundle(out),q=a.ports;
  q.settings.extensions={};
  q.settings.tdp={fpsLimit:57};
  if(kind==='profile')Object.assign(q.settings.performanceSchedule,{configured:true,enabled:true,
   active:{ac:'perf',dc:'eco'},profiles:{ac:{perf:{fpsTarget:72}},dc:{eco:{fpsTarget:0}}}});
  if(kind==='profile'||kind==='scalar')delete q.settings.rtss.frameRates;
  else Object.assign(q.settings.rtss,{templateDefaults:kind!=='saved',frameRates:kind==='saved'?
   {ac:{fps:0,lastFps:73},dc:{fps:49}}:{ac:{fps:120},dc:{fps:60}}});
  let probes=0;
  q.hooks.performanceTemplate=async()=>{probes++;return kind==='portable'?'portable':'desktop';};
  const before=structuredClone(q.settings);
  const check=frames=>{
   assert.deepEqual([frames.ac.fps,frames.dc.fps],[ac,dc],kind);
   if(kind==='saved')assert.equal(frames.ac.lastFps,73);
  };
  for(const options of [{overviewOnly:true},{editorOnly:true},{}]){
   const {document}=await a.boot.loadBootModes(options);
   for(const mode of a.model.BOOT_MODE_IDS)check(a.model.resolveBootMode(document,mode).performance.frames);
  }
  assert.deepEqual(q.settings,before);
  await a.boot.restoreSelectedBootMode();
  check(q.settings.extensions.bootModes.global.performance.frames);
  check(q.settings.rtss.frameRates);
  const count=probes;
  await a.boot.loadBootModes({editorOnly:true});
  assert.equal(probes,count,'stored presets must not redetect the hardware');
  if(!['desktop','portable'].includes(kind))assert.equal(probes,0);
  rows.push({kind,ac,dc,probes});
 }
 const a=await runtimeBundle(out),q=a.ports;
 q.settings.extensions={};q.settings.tdp={fpsLimit:48};delete q.settings.rtss.frameRates;
 const ctx=await a.boot.loadBootModes({editorOnly:true});
 q.settings.tdp.fpsLimit=51;
 await assert.rejects(a.boot.saveBootModes(ctx.document),/来源已变化/);
 assert.equal(q.settings.extensions.bootModes,undefined);
 return {rows,staleLegacyEditRejected:true};
});
await test('startup fallback preserves hardware-aware first-install performance provenance after a ghost claim',async()=>{
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const a=await runtimeBundle(out),q=a.ports;
 q.settings.extensions={bootModesAppliedBoot:'fixture-windows-boot-1'};
 q.settings.performanceSchedule=structuredClone(JSON.parse(fs.readFileSync('PowerControl/settings-defaults-v1.json','utf8')).performanceSchedule);
 const performance=createPerformanceMemoryFixture({ports:{initialSettings:structuredClone(q.settings),template:'desktop'}});
 Object.assign(performance.settingsRepository,{loadSettings:q.loadSettings,getSettingsGeneration:q.getSettingsGeneration,assertSettingsGeneration:q.assertSettingsGeneration});
 q.state.performanceLoad=performance.schedule.loadPerformanceSchedule;
 q.state.performanceSnapshot=performance.schedule.snapshotPerformanceSchedule;
 q.state.performanceControls=performance.schedule.continuousControlsFromSchedule;
 const shown=await performance.schedule.loadPerformanceSchedule();
 assert.equal(performance.schedule.continuousControlsFromSchedule(shown).ac.tdp,120);
 await a.boot.restoreSelectedBootMode();
 const saved=q.settings.extensions.bootModes;
 for(const bank of [saved.global.performance.controls.ac,saved.activeSnapshot.performance.controls.ac,q.settings.performanceSchedule.controls.ac]){
  assert.equal(bank.tdp,120);assert.equal(bank.tdpCeiling,120);assert.equal(bank.auto.bias,0);
 }
 assert.equal(q.settings.extensions.bootModesStartupResult.modules.performance.requested.controls.ac.tdp,120);
 return {desktopDefault:120,cpuBias:0,originalSchedulerReader:true,ghostClaimMaterializedOnce:true,physicalOperations:false};
});
await test('startup fallback never promotes an ordinary temporary virtual-pad toggle into global startup',async()=>{
 const a=await runtimeBundle(out);a.ports.reset();a.ports.settings.extensions={};
 a.ports.settings.startupDesired.virtualGamepadPersona='disabled';a.ports.settings.startupDesired.gyroPreset='off';
 a.ports.settings.input.outputTarget={...a.ports.settings.input.outputTarget,persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true};
 await a.boot.restoreSelectedBootMode();
 assert.equal(a.ports.settings.extensions.bootModes.global.input.persona,'disabled');
 assert.equal(a.ports.settings.input.outputTarget.persona,'disabled');
 assert.equal(a.ports.settings.startupDesired.virtualGamepadPersona,'disabled');
});
await test('mode edits and selections preserve opaque document metadata',async()=>{
 const a=await runtimeBundle(out);a.ports.reset();
 const initial=await a.boot.loadBootModes({editorOnly:true});
 a.ports.settings.extensions={bootModes:structuredClone(initial.document),otherFeature:{keep:true}};
 const raw=()=>a.ports.settings.extensions.bootModes;
 const reopened=await a.boot.loadBootModes({editorOnly:true});
 const metadata={provider:'newer-writer',entries:[null,{flag:false}]};
 raw().futureMetadata=structuredClone(metadata); // Arrived after the editor opened, without changing its editable fields.
 const saved=await a.boot.saveBootModes(reopened.document,reopened.document.revision,undefined,reopened.document);
 assert.deepEqual(raw().futureMetadata,metadata);
 for(const id of a.model.BOOT_MODE_IDS){
  const context=await a.boot.loadBootModes({overviewOnly:true});
  await a.boot.chooseBootMode(id,context.document,true,context.initialSource);
  assert.equal(raw().boot,id);assert.deepEqual(raw().futureMetadata,metadata);
  assert.deepEqual(a.ports.settings.extensions.otherFeature,{keep:true});
 }
 assert.deepEqual(saved.futureMetadata,metadata);
});
await test('startup fallback preserves malformed documents instead of materializing over them',async()=>{
 for(const bad of [[],[{}],true,false,0,'steam',{boot:'steam',bootEnabled:true},{global:{performance:{controls:null}}}]){
  const a=await runtimeBundle(out);a.ports.reset();a.ports.settings.extensions={bootModes:structuredClone(bad)};
  const before=structuredClone(a.ports.settings);
  for(const options of [{overviewOnly:true},{editorOnly:true}])await assert.rejects(a.boot.loadBootModes(options),/配置格式无效|配置版本/);
  await assert.rejects(a.boot.restoreSelectedBootMode(),/配置格式无效|配置版本/);
  assert.deepEqual(a.ports.settings,before);assert(!a.ports.calls.some(row=>row.op==='settings.update'||row.op.startsWith('startup.')||row.op==='input.cas'));
 }
 for(const absent of [null,{}]){
  const a=await runtimeBundle(out);a.ports.reset();a.ports.settings.extensions={bootModes:absent};
  const context=await a.boot.loadBootModes({overviewOnly:true});
  assert.equal(context.document.boot,'global');assert.deepEqual(a.ports.settings.extensions.bootModes,absent);
  await a.boot.restoreSelectedBootMode();
  assert.equal(a.ports.settings.extensions.bootModes.current,'global');
  assert.equal(a.ports.settings.extensions.bootModes.schema,1);
 }
});
await test('startup fallback repairs an old disabled-scene ghost once but leaves an explicit same-boot selection deferred',async ready=>{
 if(process.argv.includes('--boot-identity-handoff-native')){
  const {runBootIdentityHandoff,runInputOnlyBootIdentityHandoff}=await import('./boot_modes_fixture/preparation.mjs');
  const run=process.argv.includes('--identity-input-only')?runInputOnlyBootIdentityHandoff:runBootIdentityHandoff;
  return await run(out,{native:globalThis.__bootModeSaveNative,seed:await b.captureBootModeSnapshot(),model:m});
 }
 const boot='fixture-windows-boot-1', nextBoot='fixture-windows-boot-2', rows=[];
 const native=globalThis.__bootModeSaveNative;
 if(native){
  const {createDiskRuntime}=await import('./boot_modes_fixture/diskSettings.mjs');
  const initial=JSON.parse(fs.readFileSync(path.resolve('PowerControl/settings-defaults-v1.json'),'utf8'));
  for(const id of ['xbox','steam','xbox-steam'])for(const selection of [false,true]){
   const disk=await createDiskRuntime(path.join(out,`defer-${id}-${selection}`),native,{moduleDirectory:path.join(out,'deferred-runtime')});
   const doc=m.createBootModeDocument(await b.captureBootModeSnapshot());
   doc.boot=id;doc.bootEnabled=false;doc.current=id;
   doc.global.input={...doc.global.input,persona:'elite',outputTarget:{persona:'elite',buttonMappingEnabled:true,gyroEnabled:false}};
   doc.scenes[id].overrides.input={...doc.global.input,persona:'steamdeck',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:false}};
   disk.writeRaw({...initial,extensions:{bootModes:doc,untouched:{keep:true}}});
   Object.assign(disk.a.ports.settings,await disk.a.repository.loadSettings());
   const loaded=await disk.a.boot.loadBootModes({overviewOnly:true});
   const draft=selection?await disk.a.boot.chooseBootMode(id,loaded.document,false):loaded.document;
   draft.global.background.ui.backgroundOpacity=.47;
   await disk.a.boot.saveBootModes(draft);
   assert.equal(disk.read().extensions.bootModesDeferredBoot,boot,'Explicit same-boot deferral must persist');
   assert.equal(disk.read().input.outputTarget.persona,'disabled');
   assert.equal((await disk.startup(boot,'same-windows-boot')).ok,true);
   const saved=disk.read();assert.equal(saved.input.outputTarget.persona,'disabled','Native same-boot input was replaced');
   const same=await disk.moduleAt('same');
   await same.boot.restoreSelectedBootMode();
   assert.deepEqual(disk.read(),saved,'Same-boot renderer changed persisted config');
   assert.equal((await disk.startup(nextBoot,'next-windows-boot')).ok,true);
   const initialized=disk.read();
   assert.equal(initialized.input.outputTarget.persona,'elite','Next Windows boot must take global input, not the disabled scene');
   assert.equal(initialized.extensions.bootModes.boot,id);assert.equal(initialized.extensions.bootModes.bootEnabled,false);
   assert.deepEqual(initialized.extensions.untouched,{keep:true});
   const next=await disk.moduleAt('next');next.ports.hooks.bootIdentity=()=>nextBoot;
   Object.assign(next.ports.settings,await next.repository.loadSettings());
   await ready(next);
   await next.boot.restoreSelectedBootMode();
   const actual=disk.read();
   assert.equal(actual.extensions.bootModes.current,'global');
   assert.equal(actual.extensions.bootModes.activeSnapshot.background.ui.backgroundOpacity,.47);
   assert.equal(actual.extensions.bootModesStartupResult.boot,nextBoot);
   assert.deepEqual(actual.extensions.bootModes.scenes,initialized.extensions.bootModes.scenes);
   rows.push({id,selection,sameBootUnchanged:true,nextBootGlobalInput:true,nextBootGlobalPreset:true});
   disk.flush();
  }
  return rows;
 }
 for(const scenario of ['old-ghost','disabled-choice','saved-after-choice','legacy-choice-after-save','draft-save']){
  const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='steam';doc.bootEnabled=false;doc.current='xbox';
  a.ports.settings.extensions.bootModes=structuredClone(doc);
  if(scenario==='old-ghost')a.ports.settings.extensions.bootModesAppliedBoot=boot;
  const chosen=scenario.includes('choice')?await a.boot.chooseBootMode('steam',doc,false):doc;
  if(['saved-after-choice','legacy-choice-after-save','draft-save'].includes(scenario)){
   const draft=structuredClone(chosen);draft.global.background.ui.backgroundOpacity=.47;
   await a.boot.saveBootModes(draft);
  }
  if(scenario==='legacy-choice-after-save')delete a.ports.settings.extensions.bootModesDeferredBoot;
  const saved=structuredClone(a.ports.settings),same=await runtimeBundle(out);
  Object.assign(same.ports.settings,structuredClone(saved));
  await same.boot.restoreSelectedBootMode();
  const result=same.ports.settings.extensions,applied=result.bootModesStartupResult?.boot===boot;
  rows.push({scenario,applied,current:result.bootModes.current,unchanged:JSON.stringify(same.ports.settings)===JSON.stringify(saved)});
  if(scenario==='old-ghost'){
   assert.equal(result.bootModesStartupResult.mode,'global');assert.equal(result.bootModesGlobalClaimBoot,boot);
  }else{
   const later=await runtimeBundle(out);Object.assign(later.ports.settings,structuredClone(saved));
   later.ports.hooks.bootIdentity=()=>nextBoot;later.ports.settings.input.startupObservedBoot=nextBoot;
   await ready(later);
   await later.boot.restoreSelectedBootMode();
   assert.equal(later.ports.settings.extensions.bootModes.current,'global','Next Windows boot must still consume global when the scene is disabled');
   assert.equal(later.ports.settings.extensions.bootModes.boot,'steam');
   assert.equal(later.ports.settings.extensions.bootModesStartupResult.boot,nextBoot);
   assert.deepEqual(later.ports.settings.extensions.bootModes.activeSnapshot.background,saved.extensions.bootModes.global.background,
    `${scenario}: ${JSON.stringify(later.ports.settings.extensions.bootModesStartupResult.modules.background)}`);
   assert.equal(later.ports.state.ui.backgroundOpacity,saved.extensions.bootModes.global.background.ui.backgroundOpacity);
  }
  const count=same.ports.calls.length;await same.boot.restoreSelectedBootMode();assert.equal(same.ports.calls.length,count);
 }
 assert.deepEqual(rows.map(({scenario,applied,current,unchanged})=>[scenario,applied,current,unchanged]),[
  ['old-ghost',true,'global',false],['disabled-choice',false,'xbox',true],['saved-after-choice',false,'xbox',true],
  ['legacy-choice-after-save',false,'xbox',true],['draft-save',false,'xbox',true]
 ],'Intentional same-boot deferral must not be mistaken for a stale legacy claim');
 return rows;
});
await test('startup fallback restores every selected mode and inherited global leaves while repairing a drifted Steam route',async ready=>{
 if(process.argv.includes('--startup-claim-acknowledgement')||process.argv.includes('--startup-claim-ack-late')){
  assert(!(process.argv.includes('--startup-claim-acknowledgement')&&process.argv.includes('--startup-claim-ack-late')),'Choose one acknowledgement scope');
  const {runStartupClaimAcknowledgement}=await import('./boot_modes_fixture/preparation.mjs');
  return await runStartupClaimAcknowledgement(out,{native:globalThis.__bootModeSaveNative,seed:await b.captureBootModeSnapshot(),model:m,waitSignal,late:process.argv.includes('--startup-claim-ack-late')});
 }
 if(process.argv.includes('--startup-claim-lock-race')){
  const {runStartupClaimLockRace}=await import('./boot_modes_fixture/preparation.mjs');
  return await runStartupClaimLockRace(out,{native:globalThis.__bootModeSaveNative,seed:await b.captureBootModeSnapshot(),model:m,waitSignal});
 }
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS){
  const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  await ready(a);
  doc.boot=mode;doc.bootEnabled=true;doc.global.input={...doc.global.input,persona:'elite',mouse:'off',outputTarget:{persona:'elite',buttonMappingEnabled:true,gyroEnabled:false}};
  doc.global.gyro={motion:{...doc.global.gyro.motion,enabled:false}};doc.global.background.ui.backgroundOpacity=.61;
  doc.scenes[mode]&&(doc.scenes[mode].overrides.background={ui:{backgroundBlur:7}});
  a.ports.settings.extensions.bootModes=structuredClone(doc);
  const expectedSteam=mode==='steam'||mode==='xbox-steam';a.ports.state.steam=!expectedSteam;
  a.ports.state.earlyCommand=expectedSteam?null:'"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';
  let enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);
  a.ports.hooks.mouseRead=()=>{enter();return held;};
  const restoring=a.boot.restoreSelectedBootMode();
  try {
   await waitSignal(entered,'startup claim before capture');
   const claimed=structuredClone(a.ports.settings),receipt=claimed.extensions.bootModesStartupResult;
   assert.equal(claimed.extensions.bootModesAppliedBoot,'fixture-windows-boot-1');
   assert(receipt,'A durable startup claim must record an unconfirmed receipt before applying configuration');
   assert.equal(receipt.mode,mode);assert.equal(receipt.boot,claimed.extensions.bootModesAppliedBoot);
   assert.equal(receipt.sourceRevision,doc.revision);assert.equal(receipt.revision,doc.revision);
   assert.equal(receipt.status,'partial');assert.equal(receipt.pending.length,1);assert.deepEqual(receipt.applied,[]);
   assert.deepEqual(receipt.skipped,[]);assert.equal(receipt.modules,undefined);assert.equal(claimed.extensions.bootModesActiveBoot,undefined);
   if(mode==='global'){
    const restart=await runtimeBundle(out);Object.assign(restart.ports.settings,claimed);
    await restart.boot.restoreSelectedBootMode();
    assert.deepEqual(restart.ports.settings.extensions.bootModesStartupResult,receipt);
    assert(!restart.ports.calls.some(call=>call.op==='input.cas'||call.op==='performance.restore'||call.op.startsWith('startup.')),'Same-boot reopen must not replay an unconfirmed claim');
   }
  } finally {delete a.ports.hooks.mouseRead;release();await restoring;}
  assert.equal(a.ports.settings.extensions.bootModes.current,mode);assert.equal(a.ports.settings.input.outputTarget.persona,'elite');
  assert.equal(a.ports.settings.extensions.bootModes.activeSnapshot.background.ui.backgroundOpacity,.61);
  if(mode!=='global')assert.equal(a.ports.settings.extensions.bootModes.activeSnapshot.background.ui.backgroundBlur,7);
  assert.equal(a.ports.state.steam,expectedSteam);assert.equal(a.ports.settings.extensions.bootModesStartupResult.mode,mode);
  assert.equal(a.ports.settings.extensions.bootModesStartupResult.revision,doc.revision+1);
  assert(!a.ports.settings.extensions.bootModesStartupResult.pending.some(value=>value.includes('已领取')),'A settled receipt must replace the claim placeholder');
  const count=a.ports.calls.length;await a.boot.restoreSelectedBootMode();assert.equal(a.ports.calls.length,count);
  rows.push({mode,inheritedPersona:'elite',inheritedOpacity:.61,sceneOverridePreserved:mode!=='global',advancedSteam:expectedSteam,appliedOnce:true});
 }
 return rows;
});
await test('startup fallback disabled scenes apply global without consuming the remembered scene overrides',async()=>{
 for(const mode of m.BOOT_MODE_IDS){
  const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot=mode;doc.bootEnabled=false;
  doc.global.input={...doc.global.input,persona:'elite',mouse:'off',outputTarget:{persona:'elite',buttonMappingEnabled:true,gyroEnabled:false}};
  if(mode!=='global')doc.scenes[mode].overrides.input={persona:'steamdeck',mouse:'steamdeck'};
  a.ports.settings.extensions.bootModes=structuredClone(doc);a.ports.state.steam=true;a.ports.state.earlyCommand='"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';
  await a.boot.restoreSelectedBootMode();const saved=a.ports.settings.extensions.bootModes;
  assert.equal(saved.current,'global');assert.equal(saved.boot,mode);assert.equal(saved.bootEnabled,false);
  assert.equal(a.ports.settings.input.outputTarget.persona,'elite');assert.equal(a.ports.state.steam,false);
  if(mode!=='global')assert.deepEqual(saved.scenes[mode].overrides,doc.scenes[mode].overrides);
 }
});
await test('startup fallback cleanup failure remains pending while global application proceeds',async()=>{
 const a=await runtimeBundle(out);a.ports.reset();a.ports.settings.extensions={};a.ports.state.steam=true;
 a.ports.state.earlyCommand='"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';
 a.ports.hooks.steamStartupWrite=()=>{throw Error('fixture-denied-route-cleanup');};
 await a.boot.restoreSelectedBootMode();const result=a.ports.settings.extensions.bootModesStartupResult;
 assert.equal(a.ports.settings.extensions.bootModes.current,'global');assert.equal(result.mode,'global');assert.equal(result.status,'partial');
 assert(result.pending.some(value=>value.includes('Steam 开机路径')&&value.includes('fixture-denied-route-cleanup')));
 assert.equal(a.ports.state.steam,true);
});
await test('four modes ignore disk key order but apply actual gyro edits exactly once',async()=>{
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const changed of [false,true]){
  p.reset();
  const base=await baseline(),doc=m.createBootModeDocument(base);
  // Keep the current persona. Only the ordering of the saved keys changes.
  doc.global.input=structuredClone(base.input);
  const motion=doc.global.gyro.motion;
  doc.global.gyro.motion=Object.fromEntries(Object.entries(motion).reverse());
  if(changed)doc.global.gyro.motion.motionSensitivityX=2.25;
  stored(doc);
  const before=structuredClone(p.settings.input);
  await startMode(mode,doc);
  const writes=p.calls.filter(row=>row.op==='input.cas');
  assert.equal(writes.length,changed?1:0,mode+': unexpected input write count');
  assert.equal(p.settings.input.revision,before.revision+Number(changed));
  if(changed)assert.equal(p.settings.input.gyroMotion.motionSensitivityX,2.25);
  else assert.deepEqual(p.settings.input,before);
  rows.push({mode,changed,writes:writes.length});
 }
 return rows;
});
await test('startup fallback same-boot application restart does not replay input or route writes',async()=>{
 const first=await runtimeBundle(out);first.ports.settings.extensions={};await first.boot.restoreSelectedBootMode();
 const durable=structuredClone(first.ports.settings),next=await runtimeBundle(out);Object.assign(next.ports.settings,durable);
 await next.boot.restoreSelectedBootMode();assert(!next.ports.calls.some(row=>row.op==='input.cas'||row.op.startsWith('startup.')||row.op==='monitor.apply'));
 assert.deepEqual(next.ports.settings.extensions.bootModes,durable.extensions.bootModes);
 const boot='fixture-windows-boot-1';
 for(const boundary of ['incomplete','active','unknown-boot','future-result','explicit-selection']){
  const a=await runtimeBundle(out);Object.assign(a.ports.settings,structuredClone(durable));
  const {extensions,input}=a.ports.settings;
  if(boundary!=='active')delete extensions.bootModesActiveBoot;
  delete extensions.bootModesStartupResult;
  if(boundary==='unknown-boot')input.startupObservedBoot=null;
  if(boundary==='future-result')extensions.bootModesStartupResult={schema:2,boot};
  if(boundary==='explicit-selection')await a.boot.chooseBootMode('global',extensions.bootModes,true);
  const before=structuredClone(a.ports.settings),count=a.ports.calls.length;
  await a.boot.restoreSelectedBootMode();
  const receipt=a.ports.settings.extensions.bootModesStartupResult;
  if(boundary==='incomplete'){
   assert.equal(receipt.boot,boot);assert.equal(receipt.mode,'global');assert.equal(receipt.revision,before.extensions.bootModes.revision);
   assert.equal(receipt.status,'partial');assert.equal(receipt.pending.length,1);assert.deepEqual(receipt.applied,[]);
   before.extensions.bootModesStartupResult=receipt;
  }
  assert.deepEqual(a.ports.settings,before);
  assert(!a.ports.calls.slice(count).some(row=>row.op==='input.cas'||row.op.startsWith('startup.')||row.op==='monitor.apply'));
 }
 return {settledClaimNotReplayed:true,incompleteClaimRecordedWithoutReplay:true,preservedBoundaries:4};
});
await test('empty and metadata-only scheduling fields never claim performance during frame restoration',async()=>{
 const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs');
 const {schedule}=createPerformanceMemoryFixture();
 const rows=[];
 for(const [kind,fields,activates] of [
  ['empty',{controls:{ac:{auto:{},manual:{}}}},false],
  ['unknown',{controls:{ac:{future:1}}},false],
  ['unset',{controls:{ac:{tdp:null,auto:{bias:null}}}},false],
  ['legacy-smt',{controls:{ac:{hyperThreadMode:'off'}}},false],
  ['legacy-fps',{schedule:{profiles:{ac:{balanced:{fpsTarget:72}}}}},false],
  ['unknown-scheme',{schedule:{powerSchemes:{dc:'unrecognized'}}},false],
  ['turbo-off',{controls:{ac:{manual:{turbo:false}}}},true],
  ['zero-bias',{controls:{ac:{auto:{bias:0}}}},true],
  ['legacy-tdp',{schedule:{profiles:{ac:{balanced:{tdpMax:23}}}}},true],
 ]){
  const a=await runtimeBundle(out),q=a.ports;
  q.state.performanceSnapshot=schedule.snapshotPerformanceSchedule;
  q.state.performanceControls=schedule.continuousControlsFromSchedule;
  Object.assign(q.settings.performanceSchedule,{configured:false,enabled:false});
  Object.assign(q.settings.performanceSchedule.controls.ac,{mode:'manual',tdp:27,tdpCeiling:40});
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='steam';doc.bootEnabled=true;
  doc.scenes.steam.overrides.performance={...fields,frames:{ac:{fps:72}}};
  q.settings.extensions.bootModes=structuredClone(doc);
  await a.boot.restoreSelectedBootMode();
  const saved=q.settings.performanceSchedule;
  assert.deepEqual([saved.configured,saved.enabled],[activates,activates],kind);
  if(!activates){
   assert.equal(saved.controls.ac.tdp,27,kind);
   assert.equal(saved.controls.ac.tdpValid,undefined,kind);
   assert.equal(saved.controls.ac.auto.bias,doc.global.performance.controls.ac.auto.bias,kind);
   assert.deepEqual(saved.powerSchemes,doc.global.performance.powerSchemes,kind);
  }
  if(kind==='turbo-off')assert.equal(saved.controls.ac.manual.turbo,false);
  if(kind==='zero-bias')assert.equal(saved.controls.ac.auto.bias,0);
  if(kind==='legacy-tdp')assert.equal(saved.controls.ac.tdp,23);
  assert.equal(q.settings.rtss.frameRates.ac.fps,72);
  assert.deepEqual(q.settings.extensions.bootModes.scenes,doc.scenes);
  rows.push({kind,activates});
 }
 return rows;
});
await test('a frame-only scene never claims the global performance schedule on startup',async()=>{
 const rows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const [configured,enabled] of [[false,false],[true,false],[true,true]]){
  for(const kind of mode==='global'?['frame-bank']:['frames','frame-bank','empty','controls']){
   const a=await runtimeBundle(out),q=a.ports;
   Object.assign(q.settings.performanceSchedule,{configured,enabled});
   Object.assign(q.settings.performanceSchedule.controls.ac,{mode:'manual',tdp:27,tdpCeiling:40});
   q.settings.performanceSchedule.controls.ac.manual.coreMode='bigOnly';
   q.state.performanceOwnership=configured||kind==='controls'?'manual':'none';
   const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   doc.boot=mode;doc.bootEnabled=true;
   if(kind==='frame-bank')doc.global.performance={frames:{ac:{fps:72}}};
   if(mode!=='global')doc.scenes[mode].overrides.performance=kind==='controls'?{controls:{ac:{tdp:23}}}:
    kind==='empty'?{}:{frames:{ac:{fps:72}}};
   const original=structuredClone(doc.scenes);
   q.settings.extensions.bootModes=structuredClone(doc);
   await a.boot.restoreSelectedBootMode();
   const writes=q.calls.filter(row=>row.op==='performance.save');
   const message=[mode,kind,configured,enabled].join(':');
   assert.equal(writes.length,1,message);
   const actual=writes[0].value,expected=kind==='controls'?[true,true]:[configured,enabled];
   assert.deepEqual([actual.configured,actual.enabled],expected,message);
   assert.deepEqual([actual.controls.ac.tdp,actual.controls.ac.manual.coreMode],[kind==='controls'?23:27,'bigOnly'],message);
   if(kind==='frames'||kind==='frame-bank')assert.equal(q.settings.rtss.frameRates.ac.fps,72);
   const receipt=q.settings.extensions.bootModesStartupResult.modules.performance;
   assert.equal(receipt.state,expected[0]?'active':'disabled',message);
   assert.deepEqual([receipt.requested.schedule.configured,receipt.requested.schedule.enabled],expected);
   assert.deepEqual(q.settings.extensions.bootModes.scenes,original);
   assert.deepEqual(q.settings.extensions.bootModes.global.performance,doc.global.performance);
   await a.boot.restoreSelectedBootMode();
   assert.equal(q.calls.filter(row=>row.op==='performance.save').length,1);
   rows.push({mode,kind,configured,enabled,expected});
  }
 }
 return rows;
});
await test('startup fallback activates a saved manual global bank once and preserves the unconfigured state',async()=>{
 for(const [configured,enabled] of [[true,true],[false,false],[true,false]]){
  const a=await runtimeBundle(out);a.ports.reset();a.ports.settings.extensions={};
  a.ports.settings.performanceSchedule.configured=configured;a.ports.settings.performanceSchedule.enabled=enabled;
  a.ports.settings.performanceSchedule.controls.ac.mode='manual';
  a.ports.state.performanceOwnership=configured?'manual':'none';
  await a.boot.restoreSelectedBootMode();
  const writes=a.ports.calls.filter(row=>row.op==='performance.save');assert.equal(writes.length,1);
  assert.equal(writes[0].value.configured,configured);assert.equal(writes[0].value.enabled,enabled);
  assert.equal(writes[0].value.controls.ac.mode,'manual');
  const result=a.ports.settings.extensions.bootModesStartupResult.modules.performance;
  assert.equal(result.state,configured?'active':'disabled');
  assert.equal(result.requested.schedule.configured,configured);
  assert.equal(result.requested.schedule.enabled,enabled);
 }
});
await test('disabled restoration applies the inherited global rather than the disabled scene',async()=>{
 const doc=await fresh();doc.boot='steam';doc.bootEnabled=false;stored(doc);await b.restoreSelectedBootMode();assert.equal(p.settings.extensions.bootModesAppliedBoot,'fixture-windows-boot-1');assert.equal(p.settings.extensions.bootModes.current,'global');assert.equal(p.settings.extensions.bootModesStartupResult.mode,'global');assert.equal(p.settings.extensions.bootModes.boot,'steam');assert(!p.calls.some(c=>c.op==='platform.set'));
});
await test('startup application updates the applied scope while preserving next-boot selection; stops old mouse before CAS, backend and start',async()=>{
 const doc=await fresh(),games=gameState();doc.boot='xbox';doc.bootEnabled=false;doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};stored(doc);
 const {document:next}=await startMode('steam',doc);assert.equal(next.current,'steam');assert.equal(next.boot,'xbox');assert.equal(next.bootEnabled,false);assert.equal(next.revision,1);assert.equal(gameState(),games);assert(!opNames().some(n=>n.startsWith('startup.')));
 const significant=p.calls.filter(c=>['mouse.enable','mouse.backend','input.cas'].includes(c.op));assert.deepEqual(significant.map(c=>[c.op,c.op==='input.cas'?c.value.expected:c.value]),[['mouse.enable',false],['input.cas',7],['mouse.backend','ymcc'],['mouse.enable',true]]);
 assert.equal(p.settings.input.outputTarget.persona,'dualsense-edge');assert.equal(p.state.mouse.on,true);
});
await test('mouse OFF stops the previous owner and never starts or selects any backend',async()=>{
 const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),mouse:'off'};stored(doc);await startMode('steam',doc);assert.equal(p.state.mouse.on,false);assert.deepEqual(p.calls.filter(c=>c.op.startsWith('mouse.')).map(c=>[c.op,c.value]),[['mouse.enable',false]]);
});
await test('global application completely removes scene residue in input, gyro, and action rules',async()=>{
 const doc=await fresh(),games=gameState();doc.current='steam';doc.global.input.outputTarget={persona:'elite',buttonMappingEnabled:true,gyroEnabled:false};doc.global.input.mouse='off';doc.global.gyro.motion={enabled:false};stored(doc);
 p.settings.input.outputTarget={persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true,sceneOnly:'must disappear'};p.settings.input.gyroMotion={enabled:true,sceneOnly:true};p.settings.input.buttonMapping.rules={shortcutRules:[],shortcutRulesInitialized:true};p.settings.input.bootModeShortcuts={schema:1,mode:'steam',boot:'',rules:[{id:'scene-only'}]};
 await startMode('global',doc);assert(!('sceneOnly' in p.settings.input.outputTarget));assert(!('sceneOnly' in p.settings.input.gyroMotion));assert.deepEqual(p.settings.input.buttonMapping.rules.shortcutRules,[]);assert.equal(p.settings.input.bootModeShortcuts,null);assert.equal(gameState(),games);
});
await test('enabling a mode from disabled native gyro defaults repairs both CAS payload and committed global settings without editing games',async()=>{
 const doc=await fresh(),games=gameState();assert.equal(p.settings.input.gyroMotion.enabled,false);assert.equal(p.settings.input.gyroMotion.outputMode,'disabled');assert.equal(p.settings.input.gyroMotion.unit,null);
 doc.scenes.steam.overrides.input={persona:'elite'};
 doc.scenes.steam.overrides.gyro={motion:{...structuredClone(doc.global.gyro.motion),enabled:true}};stored(doc);
 const {document:next}=await startMode('steam',doc);const cas=p.calls.filter(c=>c.op==='input.cas');assert.equal(cas.length,1);assert.equal(cas[0].value.expected,7);
 for(const motion of [cas[0].value.patch.gyroMotion,p.settings.input.gyroMotion]){assert.equal(motion.enabled,true);assert.equal(motion.outputMode,'virtual-stick');assert.equal(motion.unit,'deg/s');assert.equal(motion.motionSensitivityX,1.5);assert.equal(motion.provider,null);}
 assert.equal(cas[0].value.patch.outputTarget.gyroEnabled,true);assert.equal(p.settings.input.outputTarget.gyroEnabled,true);assert.equal(next.current,'steam');assert.equal(next.boot,'global');assert.equal(next.bootEnabled,false);assert.equal(gameState(),games);
 return {casExpected:cas[0].value.expected,casGyro:cas[0].value.patch.gyroMotion,committedGyro:p.settings.input.gyroMotion,gameProfilesUnchanged:true};
});
for(const autoOn of [false,true])await test('failed partial target mouse start restores AUTO-'+(autoOn?'ON':'OFF')+' policy, original backend and exact input before restarting the old owner',async()=>{
 p.state.mouse.mode='auto';p.state.mouse.on=autoOn;p.state.mouseAutoOn=autoOn;p.state.mouse.backend='gamebar';p.state.mouse.provider='ymcc';
 p.settings.input.outputTarget={...p.settings.input.outputTarget,buttonMappingEnabled:false,gyroEnabled:true,rollbackSentinel:'exact-output'};p.settings.input.ownership={...p.settings.input.ownership,rollbackSentinel:'exact-ownership'};p.settings.input.buttonMapping.rollbackSentinel={preserve:true};p.settings.input.gyroMotion.rollbackSentinel='exact-gyro';
 const doc=await fresh(),old=structuredClone(p.settings.input),games=gameState();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'joyxoff'};doc.scenes.steam.overrides.input={persona:'elite'};
 doc.scenes.steam.overrides.gyro={motion:{...structuredClone(doc.global.gyro.motion),enabled:true}};stored(doc);const oldDoc=structuredClone(p.settings.extensions.bootModes);p.faults['mouse.start.partial']=1;let rollback;
 await assert.rejects(startMode('steam',doc),error=>{assert.equal(error.failedStep,'mouse-start');assert.deepEqual(error.rollback.map(r=>r.step),['mouse-start','global-input','mouse-stop']);assert(error.rollback.every(r=>r.ok));rollback=error.rollback;return true;});
 assert.deepEqual(p.settings.input,{...old,revision:old.revision+2});assert.deepEqual(p.settings.extensions.bootModes,oldDoc);assert.equal(gameState(),games);assert.equal(p.state.mouse.mode,'auto');assert.equal(p.state.mouse.on,autoOn);assert.equal(p.state.mouse.backend,'ymcc');assert.equal(p.state.mouse.provider,'ymcc');
 const handoff=p.calls.filter(c=>['mouse.enable','input.cas','mouse.backend','mouse.policy'].includes(c.op));assert.deepEqual(handoff.map(c=>c.op),['mouse.enable','input.cas','mouse.backend','mouse.enable','mouse.enable','input.cas','mouse.backend','mouse.policy']);assert.deepEqual(handoff.filter(c=>c.op==='mouse.enable').map(c=>c.value),[false,true,false]);assert.equal(handoff.at(-1).value,'auto');
 const restored=handoff.filter(c=>c.op==='input.cas').at(-1).value.patch;assert.deepEqual(restored,{outputTarget:old.outputTarget,ownership:old.ownership,gyroMotion:old.gyroMotion,bootModeShortcuts:old.bootModeShortcuts});assert(!opNames().some(n=>n.startsWith('startup.')||n==='app.launch'||n==='monitor.apply'));
 return {autoOn,rollback,handoff,exactInputRestored:true,gameProfilesUnchanged:true};
});
await test('boot mouse rollback reports an unconfirmed automatic backend',async()=>{
 Object.assign(p.state.mouse,{mode:'auto',on:false,backend:'ymcc',provider:'ymcc'});
 const doc=await fresh();
 doc.scenes.steam.overrides.input={persona:'dualsense-edge',mouse:'joyxoff'};
 stored(doc);
 const saved=structuredClone(p.settings.extensions.bootModes);
 p.faults['mouse.start.partial']=1;
 let rollbackAuto=0;
 p.hooks.mouseWrite=(_context,value)=>{
  if(value==='auto'){rollbackAuto++;p.state.mouse.backend='joyxoff';}
 };
 try{
  await assert.rejects(startMode('steam',doc),error=>{
   assert.equal(error.failedStep,'mouse-start');
   assert.equal(error.rollback.find(step=>step.step==='mouse-stop')?.ok,false);
   assert.equal(error.rollback.find(step=>step.step==='global-input')?.ok,true);
   return true;
  });
  assert.equal(rollbackAuto,1);
  assert.deepEqual(p.settings.extensions.bootModes,saved);
 }finally{delete p.hooks.mouseWrite;}
});
await test('input CAS conflict aborts, restores previous mouse, and never commits current scene',async()=>{
 const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'disabled',mouse:'off'};stored(doc);p.faults['input.stale']=1;await assert.rejects(startMode('steam',doc));assert.equal(p.settings.extensions.bootModes.current,'global');assert.equal(p.settings.extensions.bootModes.revision,0);assert.equal(p.state.mouse.on,true);assert.equal(p.settings.input.outputTarget.persona,'elite');
});
await test('optional native failure is pending, never applied, and permits committing the mode',async()=>{
 if(process.argv.includes('--optional-action-owner')){
  const {runOptionalOwner}=await import('./boot_modes_fixture/optionalOwner.mjs');return await runOptionalOwner(out,process.argv.slice(2));
 }
 const doc=await fresh(),games=gameState();doc.scenes.steam.overrides.monitor={preferences:{...doc.global.monitor.preferences,ymccEnabled:true}};stored(doc);p.faults['monitor.apply']=1;
 const {document:next,receipt}=await startMode('steam',doc);assert.equal(next.current,'steam');assert(receipt.pending.some(v=>v.includes('injected:monitor.apply')));assert(!receipt.applied.includes('监控'));assert.equal(gameState(),games);
});
await test('unsupported display is skipped and cannot also be claimed applied',async()=>{
 const doc=await fresh();doc.scenes.steam.overrides.display={brightness:null,resolution:'9999x9999',hz:999};stored(doc);const {receipt}=await startMode('steam',doc);assert(receipt.skipped.some(s=>s.includes('显示')));assert(!receipt.applied.includes('画面'),'Unsupported display was incorrectly reported applied');assert(!opNames().includes('display.set'));
});
await test('pending monitor acknowledgement is not an applied receipt',async()=>{
 if(process.argv.includes('--monitor-boot-owner')){const {runMonitorOwner}=await import('./boot_modes_fixture/monitorOwner.mjs');return await runMonitorOwner(out,process.argv.slice(2));}
 const doc=await fresh();doc.scenes.steam.overrides.monitor={preferences:{...doc.global.monitor.preferences,ymccEnabled:true}};stored(doc);p.faults['monitor.pending']=1;const {receipt}=await startMode('steam',doc);assert(receipt.pending.some(s=>s.includes('not confirmed')));assert(!receipt.applied.includes('监控'),'Unconfirmed monitor was incorrectly reported applied');assert.equal(p.state.monitorApplyOptions?.origin,'boot-mode');assert.equal(p.state.monitorApplyOptions?.bootContext?.input?.revision,p.settings.input.revision);assert.equal(p.state.monitorApplyOptions?.bootContext?.extensions?.bootModes?.current,'steam');
});
await test('post-commit launches honor the shared library; failed and deleted applications are truthful',async()=>{
 const stop=await p.startAppPowerWatch();try{
 const doc=await fresh();doc.global.softwareLaunch={paths:['C:/fixture/app.exe','C:/deleted/not-owned.exe'],timing:'scene',delay:0};stored(doc);p.faults['app.launch']=1;const {document:next,receipt}=await startMode('steam',doc);assert.equal(next.current,'steam');assert.equal(p.calls.filter(c=>c.op==='app.launch').length,1);assert(receipt.pending.some(s=>s.includes('启动')&&s.includes('injected')));assert(receipt.skipped.some(s=>s.includes('删除')));
 }finally{b.cancelBootModeLaunches();stop();}
});
await test('platform startup write failure persists selected boot mode with notice and never changes current',async()=>{
 const doc=await fresh();doc.current='xbox';stored(doc);p.faults['startup.steam']=1;const next=await b.chooseBootMode('steam',doc,true);assert.equal(next.boot,'steam');assert.equal(next.current,'xbox');assert.equal(next.bootEnabled,true);assert.match(next.bootNotice,/Steam/);assert.equal(p.settings.extensions.bootModes.bootNotice,next.bootNotice);assert(changes().every(startupOnly));
});
await test('manual scenes do not launch applications and FxSound/LS selections never write OS startup or game profiles',async ready=>{
 if(process.argv.includes('--startup-software-cancel')){
  const a=await runtimeBundle(out),q=a.ports,rows=[];
  const only=process.argv.find(v=>v.startsWith('--startup-software-cancel-mode='))?.split('=')[1];assert(!only||a.model.BOOT_MODE_IDS.includes(only));
  for(const mode of a.model.BOOT_MODE_IDS){
   if(only&&only!==mode)continue;
   a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();q.reset();
   const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   for(const scene of Object.values(doc.scenes))for(const key of ['input','gyro','audioOptimization','frameGeneration','softwareLaunch'])delete scene.overrides[key];
   doc.global.audioOptimization={enabled:false};doc.global.frameGeneration={enabled:false};
   doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:1};q.settings.extensions.bootModes=structuredClone(doc);
   let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),hold=new Promise(resolve=>{release=resolve;});
   await a.boot.applyBootMode(mode,doc,{startup:true});
   q.hooks.processRead=()=>{let reads=0;q.hooks.settingsRead=async()=>{if(++reads===2){enter();await hold;}};};
   await waitSignal(entered,'final linked-app owner observation');a.boot.cancelBootModeLaunches();release();
   await new Promise(resolve=>setImmediate(resolve));
   assert(!q.calls.some(row=>row.op==='app.launch'),'canceled launch crossed asynchronous final owner observation');
   rows.push({mode,canceledDuringFinalOwnerRead:true,lateLaunches:0});
  }
  a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();return rows;
 }
 if(process.argv.includes('--startup-software-bridge')){
  const {runSoftwareBridge}=await import('./boot_modes_fixture/softwareOwner.mjs');return await runSoftwareBridge(out);
 }
 if(process.argv.includes('--startup-software-native')){
  const {runSoftwareNative}=await import('./boot_modes_fixture/softwareOwner.mjs');return await runSoftwareNative(out,process.argv.slice(2));
 }
 if(process.argv.includes('--startup-software-owner-boundary')){
  const stages=['frame-file','frame-process','frame-native','audio-native','audio-complete','software-file','software-process','software-native'];
  const kinds=['mode','revision','hash','result','observed','generation','ack','unrelated','current'];
  const stageOnly=process.argv.find(v=>v.startsWith('--startup-software-stage='))?.split('=')[1];
  const kindOnly=process.argv.find(v=>v.startsWith('--startup-software-kind='))?.split('=')[1];
  const from=process.argv.find(v=>v.startsWith('--startup-software-from='))?.slice('--startup-software-from='.length);let reached=!from;
  assert(!stageOnly||stages.includes(stageOnly));assert(!kindOnly||kinds.includes(kindOnly));
  const a=await runtimeBundle(out),q=a.ports,rows=[],raw=path.join(out,'startup-software-owner.jsonl');fs.closeSync(fs.openSync(raw,'wx'));
  for(const mode of a.model.BOOT_MODE_IDS)for(const stage of stageOnly?[stageOnly]:stages)for(const kind of kindOnly?[kindOnly]:kinds){
   if(!reached){if([mode,stage,kind].join('/')===from)reached=true;else continue;}
   // Cache invalidation alone changes no native durable owner. Once submitted,
   // that artificial renderer-only event cannot recall the admitted operation.
   if(kind==='generation'&&stage.endsWith('native'))continue;
   a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();q.reset();
   const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   for(const scene of Object.values(doc.scenes))for(const module of ['input','gyro','audioOptimization','frameGeneration','softwareLaunch'])delete scene.overrides[module];
   doc.global.audioOptimization={enabled:stage.startsWith('audio')};
   q.state.addon=stage.startsWith('frame')||stage==='audio-complete';
   doc.boot=mode;doc.bootEnabled=true;
   doc.global.softwareLaunch={paths:stage.startsWith('software')?['C:/fixture/app.exe']:[],timing:'scene',delay:0};
   q.settings.extensions.bootModes=structuredClone(doc);
   let changed=false,atEffect=0;
   const mutate=()=>{if(changed)return;changed=true;atEffect=(q.state.softwareEffects??[]).length;
    if(kind==='mode'){q.settings.extensions.bootModes.current=mode==='global'?'xbox':'global';q.settings.extensions.bootModes.revision++;}
    if(kind==='revision')q.settings.input.revision++;
    if(kind==='hash')q.settings.input.gyroMotion.motionSensitivityX+=0.5;
    if(kind==='result')q.settings.extensions.bootModesStartupResult={schema:1,mode:'xbox',boot:'new-owner',revision:999};
    if(kind==='observed')q.settings.input.startupObservedBoot='new-observed-boot';
    if(kind==='generation')q.invalidate();
    if(kind==='ack')q.settings.input.appliedRevision=100;
    if(kind==='unrelated')q.settings.extensions.unrelated.keep=false;
   };
   const pathMatches=path=>String(path).endsWith(stage.startsWith('frame')?'LosslessScaling.exe':'app.exe');
   if(stage.endsWith('file'))q.hooks.fileRead=path=>{if(pathMatches(path))mutate();};
   if(stage.endsWith('process'))q.hooks.processRead=path=>{if(pathMatches(path))mutate();};
   if(stage.endsWith('native')&&stage!=='audio-native')q.hooks.shellExecute=path=>{if(pathMatches(path))mutate();};
   if(stage==='audio-native')q.hooks.fxSet=mutate;
   if(stage==='audio-complete')q.hooks.fxCompleted=mutate;
   let error;try{await a.boot.restoreSelectedBootMode();}catch(e){error=String(e);}
   const effects=q.state.softwareEffects??[],allowed=['ack','unrelated','current'].includes(kind);
   const late=effects.slice(atEffect),row={mode,stage,kind,changed,error,allowed,lateEffects:late,effects};
   fs.appendFileSync(raw,JSON.stringify(row)+'\n');assert(changed,stage+' boundary was not reached');
   if(allowed){assert(!error,JSON.stringify(row));assert(late.length>0,JSON.stringify(row));}
   else {assert.equal(late.length,0,'expired startup action reached effect: '+JSON.stringify(row));
    if(stage.endsWith('file')||stage.endsWith('process'))assert(!q.calls.some(c=>c.op==='app.launch'&&pathMatches(c.value.path)),JSON.stringify(row));}
   rows.push({mode,stage,kind,staleActionStopped:!allowed,allowedCurrentControl:allowed});
  }
  assert(reached,'Unknown software ownership resume boundary');a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();return rows;
 }
 await ready();
 const doc=await fresh(),games=gameState();doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'manual',delay:0};doc.scenes.steam.overrides.audioOptimization={enabled:true};doc.scenes.steam.overrides.frameGeneration={enabled:true};stored(doc);await startMode('steam',doc);assert(!p.calls.some(c=>c.op==='app.launch'&&c.value.path==='C:/fixture/app.exe'));assert(!opNames().includes('fx.set'));assert.equal(p.calls.filter(c=>c.op==='ipc.fxsound.setEnabled'&&c.value.enabled===true).length,0);assert(!opNames().includes('addon.set'));assert(!opNames().includes('lossless.set'));assert.equal(gameState(),games);
});
await test('failure after input write restores mouse, input intent, and previous committed mode',async()=>{
 if(process.argv.includes('--rollback-generation-boundary')){
  const observations=path.join(out,'rollback-generation-observations.jsonl');fs.closeSync(fs.openSync(observations,'wx'));const rows=[];
  const selectedPolicy=process.argv.find(arg=>arg.startsWith('--rollback-mouse-policy='))?.split('=')[1];assert(!selectedPolicy||['on','auto'].includes(selectedPolicy));
  const stage=process.argv.find(arg=>arg.startsWith('--rollback-stage='))?.split('=')[1]??'restore-backend';assert(['restore-backend','forward-stop','rollback-stop'].includes(stage));
  for(const mode of m.BOOT_MODE_IDS)for(const policy of selectedPolicy?[selectedPolicy]:['on','auto']){
   const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   q.state.mouse.mode=policy;q.state.mouse.on=true;q.state.mouseAutoOn=true;q.settings.gamepad.mouseMode=policy;
   const wanted={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};
   if(mode==='global')doc.global.input=wanted;else doc.scenes[mode].overrides.input=wanted;
   q.settings.extensions.bootModes=structuredClone(doc);q.faults['mouse.backend']=1;let cancelledAt,oldGeneration,newGeneration,error;
   const cancel=()=>{oldGeneration=q.getSettingsGeneration();q.invalidate();newGeneration=q.getSettingsGeneration();cancelledAt=q.calls.length;};
   let reads=0;if(stage==='restore-backend')q.hooks.mouseBackend=cancel;else q.hooks.mouseRead=()=>{if(++reads===(stage==='forward-stop'?2:4)){q.state.mouse.on=true;q.state.mouse.mode=policy;cancel();}};
   try{await a.boot.applyBootMode(mode,doc,{startup:true});}catch(value){error=value;}finally{delete q.hooks.mouseBackend;delete q.hooks.mouseRead;}
   const actual={mode,policy,stage,failedStep:error?.failedStep,rollback:error?.rollback,oldGeneration,newGeneration,mouse:structuredClone(q.state.mouse),afterCancellation:structuredClone(q.calls.slice(cancelledAt)),calls:structuredClone(q.calls)};
   fs.appendFileSync(observations,JSON.stringify(actual)+'\n');
   assert(error&&error.failedStep===(stage==='forward-stop'?'mouse-stop':'mouse-start'),'original apply must fail at its actual writer');assert(Number.isInteger(cancelledAt));assert.equal(newGeneration,oldGeneration+1);
   assert.equal(q.state.mouse.on,stage!=='restore-backend',stage==='restore-backend'?'cancelled rollback must not revive the old mouse mode':'cancelled mouse step must not change the new owner');
   assert(!actual.afterCancellation.some(row=>['mouse.enable','mouse.policy','mouse.backend','input.cas'].includes(row.op)),'cancelled rollback dispatched another owned write');
   assert.equal(error.rollback.find(row=>row.step==='mouse-stop').ok,false,'cancelled restoration must not be marked confirmed');
   rows.push({mode,policy,stage,rollbackCancelled:true,oldMouseRevived:false,lateWrites:0,actualOriginalTransaction:true});
   a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();
  }
  return rows;
 }
 const doc=await fresh(),old=structuredClone(p.settings.input);doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};doc.scenes.steam.overrides.monitor={preferences:{...doc.global.monitor.preferences,ymccEnabled:true}};stored(doc);p.faults['mouse.backend']=1;
 await assert.rejects(startMode('steam',doc),error=>{assert.equal(error.failedStep,'mouse-start');assert(error.rollback.every(r=>r.ok));return true;});assert.deepEqual(p.settings.input,{...old,revision:old.revision+2});assert.equal(p.state.mouse.backend,'joyxoff');assert.equal(p.state.mouse.on,true);assert.equal(p.settings.extensions.bootModes.current,'global');assert(!opNames().includes('app.launch'));assert(!opNames().includes('monitor.apply'),'Optional hardware must wait until mandatory input and mode commit');
});
await test('actual apply observes generation fences and reports suppressed rollback without reviving mouse',async()=>{
 if(process.argv.includes('--mode-save-native-files')){assert(!process.argv.includes('--mode-save-owner-boundary')&&!process.argv.includes('--mouse-owner-boundary')&&!process.argv.includes('--input-boot-owner-boundary'),'Choose one actual mode-save scope');const {runModeSaveNativeOwner}=await import('./boot_modes_fixture/modeSaveNative.mjs');return await runModeSaveNativeOwner(out,process.argv.slice(2),{native:globalThis.__bootModeSaveNative});}
 if(process.argv.includes('--mode-save-owner-boundary')){
  assert(!process.argv.includes('--mouse-owner-boundary')&&!process.argv.includes('--input-boot-owner-boundary'));
  const kinds=['revision','hash','mode','result','observed','applied','active','ack','unrelated','order','current'];
  const selectedKind=process.argv.find(value=>value.startsWith('--mode-save-kind='))?.split('=')[1];assert(!selectedKind||kinds.includes(selectedKind));
  const observations=path.join(out,'mode-save-owner-observations.jsonl');fs.closeSync(fs.openSync(observations,'wx'));const rows=[];
  for(const mode of m.BOOT_MODE_IDS)for(const kind of selectedKind?[selectedKind]:kinds){
   const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   const wanted={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'off',outputTarget:{persona:'dualsense-edge'}};
   if(mode==='global')doc.global.input=wanted;else doc.scenes[mode].overrides.input=wanted;
   q.settings.extensions.bootModes=structuredClone(doc);let boundary,at,error,result;
   q.hooks.settingsWrite=draft=>{
    if(boundary||draft.extensions?.bootModes?.revision!==doc.revision+1||draft.extensions?.bootModes?.current!==mode)return;
    if(kind==='revision')q.settings.input.revision++;
    if(kind==='hash')q.settings.input.diagnostics={...(q.settings.input.diagnostics??{}),inputLoggingEnabled:true};
    if(kind==='mode'){q.settings.extensions.bootModes.revision+=5;q.settings.extensions.bootModes.boot=mode==='steam'?'xbox':'steam';}
    if(kind==='result')q.settings.extensions.bootModesStartupResult={schema:1,boot:'new-result',mode,revision:99,sourceRevision:98,status:'partial',applied:[],skipped:[],pending:[]};
    if(kind==='observed')q.settings.input.startupObservedBoot='new-observed-boot';
    if(kind==='applied')q.settings.extensions.bootModesAppliedBoot='new-applied-boot';
    if(kind==='active')q.settings.extensions.bootModesActiveBoot='new-active-boot';
    if(kind==='ack')q.settings.input.hostAcknowledgedRevision=q.settings.input.revision;
    if(kind==='unrelated')q.settings.extensions.peer={keep:true};
    if(kind==='order')q.settings.extensions.bootModes=Object.fromEntries(Object.entries(q.settings.extensions.bootModes).reverse());
    boundary=structuredClone(q.settings);at=q.calls.length;
   };
   try{result=await a.boot.applyBootMode(mode,doc,{startup:true});}catch(value){error=value;}finally{delete q.hooks.settingsWrite;}
   const rejected=!['ack','unrelated','order','current'].includes(kind),actual={mode,kind,rejected,error:error?.message,boundary,after:structuredClone(q.settings),afterBoundaryCalls:structuredClone(q.calls.slice(at))};fs.appendFileSync(observations,JSON.stringify(actual)+'\n');assert(boundary,'actual apply must reach the selected mode-save writer');
   if(rejected){assert(error,'stale mode save must stop');const detail=error.message.match(/boot-owner-diff:(\{.*\})/);assert(detail,'original failure must retain its first owner comparison');const diagnostic=JSON.parse(detail[1]);assert.equal(diagnostic.stage,'save-current-mode:write');assert(diagnostic.fields.includes({revision:'inputRevision',hash:'inputHash',mode:'mode',result:'startupResult',observed:'observedBoot',applied:'appliedBoot',active:'activeBoot'}[kind]));assert.deepEqual(diagnostic.generation,[q.getSettingsGeneration(),q.getSettingsGeneration()]);assert.deepEqual(q.settings.input,boundary.input);assert.deepEqual(q.settings.extensions,boundary.extensions,'stale mode save must not replace newer ownership');assert(!actual.afterBoundaryCalls.some(row=>['input.cas','mouse.enable','mouse.policy','mouse.backend','settings.update'].includes(row.op)),'stale mode save must not replay old rollback');}
   else{assert(!error,error?.stack);assert(result);assert.equal(q.settings.extensions.bootModes.current,mode);assert.equal(q.settings.extensions.bootModes.revision,doc.revision+1);}
   rows.push({mode,kind,rejected,actualOriginalTransaction:true});a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();
  }return rows;
 }
 if(process.argv.includes('--mouse-owner-boundary')){
  const stages=['stop-read','backend','start'],kinds=['mode','revision','result','observed'];
  const selectedStage=process.argv.find(value=>value.startsWith('--mouse-owner-stage='))?.split('=')[1],selectedKind=process.argv.find(value=>value.startsWith('--mouse-owner-kind='))?.split('=')[1];
  assert(!selectedStage||stages.includes(selectedStage));assert(!selectedKind||selectedKind==='current'||kinds.includes(selectedKind));
  const observations=path.join(out,'mouse-owner-observations.jsonl');fs.closeSync(fs.openSync(observations,'wx'));const rows=[];
  for(const mode of m.BOOT_MODE_IDS)for(const stage of selectedStage?[selectedStage]:stages)for(const kind of selectedKind?[selectedKind]:kinds){
   const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   const wanted={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};
   if(mode==='global')doc.global.input=wanted;else doc.scenes[mode].overrides.input=wanted;
   q.settings.extensions.bootModes=structuredClone(doc);const generation=q.getSettingsGeneration(),inputRevision=q.settings.input.revision;let boundary,cancelledAt,error;
   const changeOwner=()=>{if(boundary)return;
    if(kind==='mode'){q.settings.extensions.bootModes.revision++;q.settings.extensions.bootModes.boot=mode==='steam'?'xbox':'steam';}
    if(kind==='revision'){q.settings.input.revision++;q.settings.input.diagnostics={...(q.settings.input.diagnostics??{}),inputLoggingEnabled:true};}
    if(kind==='result')q.settings.extensions.bootModesStartupResult={schema:1,boot:'newer-owner',mode,revision:99,sourceRevision:98,status:'partial',applied:[],skipped:[],pending:[]};
    if(kind==='observed')q.settings.input.startupObservedBoot='newer-observed-boot';
    boundary=structuredClone(q.settings);cancelledAt=q.calls.length;
   };
   let reads=0,writes=0;
   if(stage==='stop-read')q.hooks.mouseRead=()=>{if(++reads===2)changeOwner();};
   if(stage==='backend')q.hooks.mouseBackend=changeOwner;
   if(stage==='start')q.hooks.mouseWrite=()=>{if(++writes===2)changeOwner();};
   try{await a.boot.applyBootMode(mode,doc,{startup:true});}catch(value){error=value;}finally{delete q.hooks.mouseRead;delete q.hooks.mouseBackend;delete q.hooks.mouseWrite;}
   const actual={mode,stage,kind,generation,currentGeneration:q.getSettingsGeneration(),boundary,after:structuredClone(q.settings),error:error?.message,failedStep:error?.failedStep,rollback:error?.rollback,afterCancellation:structuredClone(q.calls.slice(cancelledAt)),calls:structuredClone(q.calls)};
   fs.appendFileSync(observations,JSON.stringify(actual)+'\n');assert(boundary,'original transaction must reach selected mouse boundary');assert.equal(q.getSettingsGeneration(),generation,'mode ownership changed without changing configuration directory generation');
   if(kind==='current'){
    assert(!error,error?.stack);assert.equal(q.settings.extensions.bootModes.current,mode);assert.equal(q.settings.extensions.bootModes.revision,doc.revision+1);
    assert.equal(q.settings.input.revision,inputRevision+1);assert.equal(q.settings.input.outputTarget.persona,'dualsense-edge');assert.equal(q.state.mouse.on,true);assert.equal(q.state.mouse.backend,'ymcc');
   }else{
    assert(error,'obsolete mouse owner must stop the original transaction');
    assert(!actual.afterCancellation.some(row=>['mouse.enable','mouse.policy','mouse.backend','input.cas','settings.update'].includes(row.op)),'obsolete mouse owner dispatched another mouse/input/mode write');
    assert.deepEqual(q.settings.input,boundary.input,'obsolete mouse rollback changed newer input');assert.deepEqual(q.settings.extensions,boundary.extensions,'obsolete mouse rollback changed newer mode metadata');
   }
   rows.push({mode,stage,kind,actualOriginalTransaction:true,...(kind==='current'?{sameOwnerCompleted:true}:{newerOwnerPreserved:true,lateWrites:0})});a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();
  }return rows;
 }
 if(process.argv.includes('--input-boot-owner-boundary')){
  const observations=path.join(out,'input-boot-owner-observations.jsonl');fs.closeSync(fs.openSync(observations,'wx'));const rows=[];
  const kind=process.argv.find(value=>value.startsWith('--input-owner-kind='))?.split('=')[1]??'mode';assert(['mode','revision'].includes(kind));
  for(const mode of m.BOOT_MODE_IDS){
   const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   const wanted={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};
   if(mode==='global')doc.global.input=wanted;else doc.scenes[mode].overrides.input=wanted;
   q.settings.extensions.bootModes=structuredClone(doc);const before=structuredClone(q.settings.input);let boundary,cancelledAt,error;
   q.hooks.inputCas=()=>{if(boundary)return;const newer=structuredClone(q.settings.extensions.bootModes);if(kind==='mode'){newer.revision++;newer.boot=mode==='steam'?'xbox':'steam';}else{q.settings.input.revision++;q.settings.input.diagnostics??={};q.settings.input.diagnostics.inputLoggingEnabled=!q.settings.input.diagnostics.inputLoggingEnabled;Object.assign(before,structuredClone(q.settings.input));}q.settings.extensions.bootModes=newer;boundary=structuredClone(newer);cancelledAt=q.calls.length;};
   try{await a.boot.applyBootMode(mode,doc,{startup:true});}catch(value){error=value;}finally{delete q.hooks.inputCas;}
   const actual={mode,before,after:structuredClone(q.settings.input),boundary,afterCancellation:structuredClone(q.calls.slice(cancelledAt)),failedStep:error?.failedStep,rollback:error?.rollback};fs.appendFileSync(observations,JSON.stringify(actual)+'\n');
   assert(error&&boundary,'original startup must reach its input dispatch and reject obsolete mode ownership');
   assert.deepEqual(q.settings.input,before,'obsolete mode input dispatch must not change the current input bank');
   assert.deepEqual(q.settings.extensions.bootModes,boundary,'obsolete mode rollback must preserve the newer draft');
   assert(!actual.afterCancellation.some(row=>['mouse.enable','mouse.policy','mouse.backend','input.cas'].includes(row.op)),'obsolete mode input dispatch derived another old-owner write');
   rows.push({mode,kind,actualOriginalTransaction:true,olderInputRejected:true,newerDraftPreserved:true,lateWrites:0});a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();
  }return rows;
 }
 const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'disabled',mouse:'off'};stored(doc);p.faults['input.invalidate']=1;await assert.rejects(startMode('steam',doc),error=>{assert.equal(error.failedStep,'global-input');assert(error.rollback.length>=2);assert(error.rollback.every(r=>r.ok===false));return true;});assert.equal(p.state.mouse.on,false);assert.equal(p.calls.filter(c=>c.op==='input.cas').length,1);assert.equal(p.settings.extensions.bootModes.current,'global');
});
await test('SteamDeck mouse delegates to Steam with an explicit pending receipt and never attempts forbidden native ON or backend writes',async()=>{
 const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'steamdeck',mouse:'steamdeck'};stored(doc);const {document:saved,receipt}=await startMode('steam',doc);const actual=await p.getMouseModeState();assert.equal(saved.current,'steam');assert.equal(actual.provider,'steam');assert.equal(actual.on,false);assert.equal(actual.stateKnown,false);assert.equal(actual.controlAllowed,false);assert.equal(actual.reason,'steamdeck_managed');assert(!opNames().includes('mouse.backend'));const cas=p.calls.findIndex(c=>c.op==='input.cas');assert(cas>=0);assert(!p.calls.slice(cas+1).some(c=>c.op==='mouse.enable'||c.op==='mouse.policy'||c.op==='mouse.backend'),'Steam-owned target invoked a forbidden native mutator');assert(receipt.pending.some(value=>value.includes('由 Steam 管理')||value.includes('由Steam管理')));assert(!receipt.applied.includes('模拟鼠标'));return {actual,mouseRequests:p.calls.filter(c=>c.op.startsWith('mouse.')),pending:receipt.pending};
});
await test('startup result parsing rejects stale boots, malformed metadata and invalid lists while bounding displayed diagnostics',async()=>{
 const legacyInputRows=[];
 for(const mode of m.BOOT_MODE_IDS)for(const module of ['input','gyro'])for(const state of ['active','disabled'])for(const status of ['applied','failed']){
  const label=module==='input'?'虚拟手柄':'陀螺仪',other=module==='input'?'陀螺仪':'虚拟手柄';
  const raw={schema:1,boot:'proof-boot',mode,sourceRevision:2,revision:3,status,applied:[label,other,'监控'],skipped:[],pending:['保留原错误'],error:'原失败不能消失',modules:{[module]:{state,detail:'旧版本记录'},monitor:{state:'active'}}};
  const before=structuredClone(raw),normalized=m.normalizeBootStartupResult(raw,'proof-boot');
  assert(normalized,'legacy record and its failure details must remain visible');
  assert.equal(normalized.modules[module].state,'saved','unproved input terminal state must not become proof of output');
  assert.equal(normalized.status,status==='failed'?'failed':'partial');
  assert.equal(normalized.error,raw.error);assert(normalized.pending.includes('保留原错误'));
  assert(normalized.pending.some(p=>p.startsWith(module==='input'?'手柄输出：':'陀螺仪：')));
  assert(!normalized.applied.includes(label));assert(normalized.applied.includes(other));assert(normalized.applied.includes('监控'));
  assert.equal(normalized.modules.monitor.state,'active');assert.deepEqual(raw,before);
  assert.deepEqual(m.normalizeBootStartupResult(normalized,'proof-boot'),normalized,'legacy classification must be idempotent');
  legacyInputRows.push({mode,module,state,status});
 }
 assert.equal(legacyInputRows.length,32);

 const valid={schema:1,boot:'boot-current',mode:'steam',sourceRevision:2,revision:3,status:'partial',applied:[],skipped:[],pending:['monitor pending']};assert(m.normalizeBootStartupResult(valid,'boot-current'));for(const patch of [{schema:2},{mode:'unknown'},{status:'running'},{sourceRevision:-1},{revision:1},{sourceRevision:2.5},{pending:['good',3]},{skipped:null}])assert.equal(m.normalizeBootStartupResult({...valid,...patch},'boot-current'),undefined);assert.equal(m.normalizeBootStartupResult(valid,'other-boot'),undefined);assert.equal(m.normalizeBootStartupResult(valid,null),undefined);const bounded=m.normalizeBootStartupResult({...valid,pending:Array.from({length:100},()=> 'x'.repeat(2000)),error:'e'.repeat(2000)},'boot-current');assert.equal(bounded.pending.length,64);assert.equal(bounded.pending[0].length,500);assert.equal(bounded.error.length,1000);assert.match(m.bootStartupStatus(bounded),/部分完成/);assert.equal(m.bootStartupStatus(undefined),'');
 // Never coerce a corrupt JSON status into a success or a failed-read exception.
 for(const mode of m.BOOT_MODE_IDS){
  for(const status of [['failed'],['applied'],['partial'],[['failed']],{toString:null},null,true,{},42])
   assert.equal(m.normalizeBootStartupResult({...valid,mode,status},'boot-current'),undefined);
  for(const status of ['applied','partial','failed'])
   assert.equal(m.normalizeBootStartupResult({...valid,mode,status},'boot-current').status,status);
 }
 const optionalSkipped=['Decky：连接状态尚未确认','小黄鸭联动：预设选择尚未确认'];
 const retired=m.normalizeBootStartupResult({...valid,applied:['睡眠优化','监控'],skipped:['系统 S4 休眠：本机未确认支持'],pending:['睡眠优化：旧报错','monitor pending'],modules:{sleep:{state:'legacy-invalid'}}},'boot-current');
 assert.deepEqual(retired.applied,['监控']);assert.deepEqual(retired.skipped,[]);assert.deepEqual(retired.pending,['monitor pending']);assert.deepEqual(retired.modules,{});
 for(const mode of m.BOOT_MODE_IDS){
  const optional=m.normalizeBootStartupResult({...valid,mode,pending:[],skipped:optionalSkipped},'boot-current'),original=structuredClone(optional);
  assert.match(m.bootStartupStatus(optional),/Decky/,'Diagnostic formatting retains the skipped detail');
  assert.deepEqual(optional,original,'Presentation must not rewrite the diagnostic receipt');
  assert.equal(optional.status,'partial');assert.deepEqual(optional.skipped,optionalSkipped);
  assert.match(m.bootStartupStatus({...optional,pending:['monitor pending']}),/monitor pending/);
  assert.match(m.bootStartupStatus({...optional,status:'failed'}),/未完成/);
  assert.match(m.bootStartupStatus({...optional,status:'failed',error:'configuration write failed'}),/configuration write failed/);
 }
});
await test('startup and a queued next-mode choice complete in order, including unchanged current-mode names',async ready=>{
 const evidence=[];
 for(const current of ['global','steam']){
  const a=await runtimeBundle(out);await ready(a);const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.current=current;doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'disabled',mouse:'off'};a.ports.settings.extensions.bootModes=structuredClone(doc);const games=structuredClone(a.ports.settings.gameProfiles);let enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);a.ports.hooks.mouseRead=()=>{enter();return held;};
  const restoring=a.boot.restoreSelectedBootMode();await waitSignal(entered,'startup capture');let choiceDone=false,editorDone=false;const editor=a.boot.loadBootModes().then(value=>{editorDone=true;return value;});const choice=a.boot.chooseBootMode('xbox',structuredClone(doc),true).then(value=>{choiceDone=true;return value;});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(choiceDone,false);assert.equal(editorDone,false);release();delete a.ports.hooks.mouseRead;await waitSignal(restoring,'serialized startup');const viewed=await waitSignal(editor,'serialized editor load'),selected=await waitSignal(choice,'queued next-mode choice');assert.equal(viewed.document.current,'steam');assert.equal(selected.current,'steam');assert.equal(selected.boot,'xbox');assert.equal(selected.revision,2);assert.equal(a.ports.settings.input.outputTarget.persona,'disabled');assert.equal(a.ports.settings.startupDesired.virtualGamepadPersona,doc.global.input.persona);assert.deepEqual(a.ports.settings.gameProfiles,games);await confirmInputReceipt(a);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'applied');assert.equal(a.ports.settings.extensions.bootModesStartupResult.sourceRevision,0);assert.equal(a.ports.settings.extensions.bootModesStartupResult.revision,1);evidence.push({previousCurrent:current,current:'steam',next:'xbox',revision:2,gameProfilesUnchanged:true});
 }return evidence;
});
await test('saving an edited template before startup restoration waits for a new Windows boot instead of applying it now',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;a.ports.settings.extensions.bootModes=structuredClone(doc);const games=structuredClone(a.ports.settings.gameProfiles),input=structuredClone(a.ports.settings.input),draft=structuredClone(doc);draft.scenes.steam.overrides.performance={...structuredClone(doc.global.performance),controls:structuredClone(doc.global.performance.controls)};draft.scenes.steam.overrides.performance.controls.ac.tdpCeiling=47;const saved=await a.boot.saveBootModes(draft);await a.boot.restoreSelectedBootMode();assert.equal(a.ports.settings.performanceSchedule.controls.ac.tdpCeiling,30);assert.equal(a.ports.settings.extensions.bootModes.current,'global');assert.equal(a.ports.settings.extensions.bootModes.boot,'steam');assert.equal(a.ports.settings.extensions.bootModes.revision,saved.revision);assert.deepEqual(a.ports.settings.input,input);assert.deepEqual(a.ports.settings.gameProfiles,games);assert.equal(a.ports.calls.filter(c=>c.op==='performance.restore').length,0);const durable=structuredClone(a.ports.settings);const restarted=await runtimeBundle(out);Object.assign(restarted.ports.settings,durable);restarted.ports.hooks.nativeSession=()=> 'new-process-same-boot';await restarted.boot.restoreSelectedBootMode();assert.equal(restarted.ports.settings.performanceSchedule.controls.ac.tdpCeiling,30);const rebooted=await runtimeBundle(out);Object.assign(rebooted.ports.settings,durable);rebooted.ports.hooks.bootIdentity=()=> 'fixture-windows-boot-2';rebooted.ports.settings.input.startupObservedBoot='fixture-windows-boot-2';await rebooted.boot.restoreSelectedBootMode();assert.equal(rebooted.ports.settings.performanceSchedule.controls.ac.tdpCeiling,47);assert.equal(rebooted.ports.settings.extensions.bootModes.current,'steam');assert.deepEqual(rebooted.ports.settings.gameProfiles,games);return {savedTdp:47,currentTdp:30,sameBootRestartTdp:30,nextWindowsBootTdp:47,currentInputUnchanged:true};
});
await test('a boot document changed outside the startup queue cannot replace the claimed startup target',async()=>{
 if(process.argv.includes('--active-publication-native-files')){
  const {runActivePublicationOwner}=await import('./boot_modes_fixture/activePublicationOwner.mjs');
  return await runActivePublicationOwner(out,process.argv.slice(2),{native:globalThis.__bootModeSaveNative,bootModesSource:sourceIndex<0?undefined:path.resolve(process.argv[sourceIndex+1])});
 }
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'disabled',mouse:'off'};a.ports.settings.extensions.bootModes=structuredClone(doc);let enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);a.ports.hooks.mouseRead=()=>{enter();return held;};const restoring=a.boot.restoreSelectedBootMode();await waitSignal(entered,'startup claim');const changed=structuredClone(doc);changed.boot='xbox';changed.revision=7;a.ports.settings.extensions.bootModes=changed;const before=structuredClone(a.ports.settings.input);release();delete a.ports.hooks.mouseRead;await assert.rejects(()=>restoring,/开机模式已变化/);assert.equal(a.ports.settings.extensions.bootModes.boot,'xbox');assert.equal(a.ports.settings.extensions.bootModes.current,'global');assert.deepEqual(a.ports.settings.input,before);assert.equal(a.ports.calls.filter(c=>c.op==='input.cas').length,0);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'failed');assert.equal(a.ports.settings.extensions.bootModesStartupResult.mode,'steam');
});
await test('same boot native restart keeps virtual output off across interrupted renderer claims',async()=>{
 for(const mode of ['global','steam','xbox','xbox-steam']){
  const a=await runtimeBundle(out),q=a.ports;
  const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=mode;doc.bootEnabled=true;
  doc.global.input.persona='elite';doc.global.input.outputTarget={...doc.global.input.outputTarget,persona:'elite',buttonMappingEnabled:true};
  if(mode!=='global')doc.scenes[mode].overrides.input={...structuredClone(doc.global.input),persona:'steamdeck'};
  q.settings.extensions.bootModes=structuredClone(doc);
  Object.assign(q.settings.input,{startupObservedBoot:'fixture-windows-boot-1',startupRuntimeOff:true});
  q.settings.input.outputTarget.persona='disabled';
  const before=structuredClone(q.settings.input);
  await a.boot.restoreSelectedBootMode();
  assert.equal(q.settings.extensions.bootModesAppliedBoot,'fixture-windows-boot-1',mode);
  assert.deepEqual(q.settings.input,before,mode+' replayed input');
  assert.equal(q.settings.extensions.bootModes.global.input.persona,'elite',mode+' erased next boot preference');
  assert(!q.calls.some(row=>row.op==='input.cas'),mode+' dispatched runtime input');
 }
});
await test('startup marker changes revoke claimed configuration before later writes',async()=>{
 const rows=[];
 for(const hook of ['steamStartupRead','mouseRead'])for(const [key,value] of [
  ['bootModesDeferredBoot','fixture-windows-boot-1'],['bootModesGlobalClaimBoot','peer-boot'],
  ['bootModesIdentityMigration',{from:'peer',to:'fixture-windows-boot-1',policy:'preserve-current-until-next-boot'}],['ordinary',true],
 ]){
  const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='steam';doc.bootEnabled=true;
  q.settings.extensions.bootModes=structuredClone(doc);
  if(hook==='mouseRead'){q.state.steam=true;q.state.earlyCommand='"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat"';}
  let enter,release;
  const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);
  q.hooks[hook]=()=>{enter();return held;};
  const restoring=a.boot.restoreSelectedBootMode();
  await waitSignal(entered,'startup marker before '+hook);
  if(key==='ordinary')q.settings.ui.backgroundBlur=17;
  else q.settings.extensions[key]=value;
  const peer=structuredClone(q.settings),callCount=q.calls.length;
  delete q.hooks[hook];release();
  if(key==='ordinary'){
   await restoring;
   assert.equal(q.settings.extensions.bootModes.current,'steam');
   assert.equal(q.settings.ui.backgroundBlur,17);
  }else{
   await assert.rejects(restoring,/开机.*(变化|归属)/,hook+' '+key);
   assert.deepEqual(q.settings,peer,hook+' '+key+' must not publish stale settings or receipts');
   assert(!q.calls.slice(callCount).some(({op})=>op==='startup.steam'||op==='platform.set'||op==='input.cas'),hook+' '+key+' must not dispatch stale effects');
  }
  rows.push({hook,key,revoked:key!=='ordinary'});
 }
 return rows;
});
await test('disabled startup applies global while keeping the next-scene draft and its disabled flag',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=false;a.ports.settings.extensions.bootModes=structuredClone(doc);await waitSignal(a.boot.restoreSelectedBootMode(),'disabled startup global restoration');assert.equal(a.ports.settings.extensions.bootModes.current,'global');assert.equal(a.ports.settings.extensions.bootModesStartupResult.mode,'global');assert.equal(a.ports.settings.extensions.bootModes.boot,'steam');assert.equal(a.ports.settings.extensions.bootModes.bootEnabled,false);assert(!a.ports.calls.some(c=>c.op==='platform.set'));
});
await test('metadata rebase cannot overwrite an edited template or a newer independent next-boot choice',async()=>{
 for(const [id, patch] of [['global',{boot:'xbox'}],['xbox',{bootEnabled:false}],['steam',{boot:'xbox-steam'}],['xbox-steam',{bootEnabled:false}]]){
  const s=await runtimeBundle(out),q=s.ports;
  const original=s.model.createBootModeDocument(await s.boot.captureBootModeSnapshot());
  original.boot=id;original.bootEnabled=true;q.settings.extensions.bootModes=structuredClone(original);
  const {document:draft}=await s.boot.loadBootModes({overviewOnly:true});
  q.settings.extensions.bootModes={...structuredClone(original),...patch};
  const before=structuredClone(q.settings),calls=q.calls.length;
  let commits=0;q.hooks.settingsWrite=()=>{commits++;};
  await assert.rejects(s.boot.chooseBootMode(id,draft),/开机模式配置已变化/);
  assert.deepEqual(q.settings,before);
  assert.equal(commits,0);
  assert(q.calls.slice(calls).every(c=>['ipc.bootMode.startup.identity','settings.update'].includes(c.op)),'Same-revision next-boot conflict must not prepare the platform');
 }
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;a.ports.settings.extensions.bootModes=structuredClone(doc);await a.boot.restoreSelectedBootMode();const after=structuredClone(a.ports.settings.extensions.bootModes);after.global.performance.controls.ac.tdpCeiling=44;a.ports.settings.extensions.bootModes=after;const before=structuredClone(a.ports.settings);await assert.rejects(()=>a.boot.chooseBootMode('xbox',doc,true),/配置已变化/);assert.deepEqual(a.ports.settings,before);const current=structuredClone(after);current.revision=5;current.boot='xbox-steam';a.ports.settings.extensions.bootModes=current;await assert.rejects(()=>a.boot.chooseBootMode('xbox',doc,true),/配置已变化/);assert.equal(a.ports.settings.extensions.bootModes.boot,'xbox-steam');assert.equal(a.ports.settings.extensions.bootModes.global.performance.controls.ac.tdpCeiling,44);
 for(const id of m.BOOT_MODE_IDS){
  const s=await runtimeBundle(out),q=s.ports,draft=s.model.createBootModeDocument(await s.boot.captureBootModeSnapshot());
  draft.activeSnapshot.input.mouse=null;q.settings.extensions.bootModes=structuredClone(draft);
  // The deferred mouse acknowledgement changes only effective state, without advancing the preset revision.
  q.settings.extensions.bootModes.activeSnapshot.input.mouse='microsoft';
  const active=structuredClone(q.settings.extensions.bootModes.activeSnapshot),beforeInput=structuredClone(q.settings.input);
  active.input.mouse='ymcc'; // Preserve the acknowledged backend through legacy spelling migration.
  const selected=await s.boot.chooseBootMode(id,draft);
  assert.equal(selected.boot,id);assert.equal(selected.revision,draft.revision+1);
  assert.deepEqual(selected.activeSnapshot,active,'Selecting next boot overwrote a same-revision runtime acknowledgement');
  assert.deepEqual(q.settings.extensions.bootModes.activeSnapshot,active);assert.deepEqual(q.settings.input,beforeInput);
 }
 const native=globalThis.__bootModeSaveNative;
 for(const id of m.BOOT_MODE_IDS){
  const disk=native?await (await import('./boot_modes_fixture/diskSettings.mjs')).createDiskRuntime(path.join(out,'next-boot-metadata-'+id),native,{moduleDirectory:path.join(out,'next-boot-metadata-runtime')}):null;
  const s=disk?disk.a:await runtimeBundle(out),q=s.ports;
  if(disk)Object.assign(q.settings,await s.repository.loadSettings());
  const persisted=s.model.createBootModeDocument(await s.boot.captureBootModeSnapshot());
  q.settings.extensions.bootModes=structuredClone(persisted);
  if(disk)disk.writeRaw({...disk.read(),extensions:structuredClone(q.settings.extensions)});
  const {document:draft}=await s.boot.loadBootModes({overviewOnly:true});
  draft.global.input.persona='elite';draft.global.background.ui.backgroundOpacity=.35;
  draft.scenes.steam.name='unsaved';draft.presets.global={unsaved:{name:'unsaved',overrides:{}}};
  const selected=await s.boot.chooseBootMode(id,draft);
  assert.deepEqual(selected.global,persisted.global,'Selection saved an unsaved global template');
  assert.deepEqual(selected.scenes,persisted.scenes,'Selection saved an unsaved scene template');
  assert.deepEqual(selected.presets,persisted.presets,'Selection saved an unsaved named preset');
  const reopened=disk?await (await disk.moduleAt('reopen')).repository.loadSettings():q.settings;
  assert.equal(reopened.extensions.bootModes.boot,id);
  assert.deepEqual(reopened.extensions.bootModes.global,persisted.global);
  assert.deepEqual(reopened.extensions.bootModes.scenes,persisted.scenes);
  assert.deepEqual(reopened.extensions.bootModes.presets,persisted.presets);
  assert.equal(reopened.startupDesired.virtualGamepadPersona,s.model.resolveBootMode(persisted,id).input.persona);
 }
 return {concurrentRevisionsRefused:true,sameRevisionNextBootConflictsRefused:4,sameRevisionActiveSnapshotPreservedFor:4,unsavedTemplatesNotSelectedFor:4,realFileReopens:native?4:0};
});
await test('failed startup remains visible on overview and same-boot app restart without replaying the next chosen mode',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'disabled',mouse:'off'};a.ports.settings.extensions.bootModes=structuredClone(doc);a.ports.faults['input.stale']=1;await assert.rejects(()=>a.boot.restoreSelectedBootMode(),/revision-conflict/);const initial=await a.boot.loadBootModes({overviewOnly:true});assert.equal(initial.startupResult.status,'failed');assert.equal(initial.startupResult.mode,'steam');assert.match(initial.startupResult.error,/revision-conflict/);assert.match(a.model.bootStartupStatus(initial.startupResult),/未完成/);assert.equal(initial.document.current,'global');const selected=await a.boot.chooseBootMode('xbox',initial.document,true);const durable=structuredClone(a.ports.settings);const restart=await runtimeBundle(out);Object.assign(restart.ports.settings,durable);restart.ports.hooks.nativeSession=()=> 'different-ymcc-process';await restart.boot.restoreSelectedBootMode();const reopened=await restart.boot.loadBootModes({overviewOnly:true});assert.equal(reopened.startupResult.status,'failed');assert.equal(reopened.startupResult.mode,'steam');assert.equal(reopened.document.boot,'xbox');assert.equal(reopened.document.current,'global');assert.equal(reopened.document.revision,selected.revision);assert(restart.ports.calls.every(c=>c.op==='ipc.bootMode.startup.identity'||c.op==='settings.update'));return {persistedFailure:true,reopenDoesNotReplay:true,nextModeIsSeparate:true};
});
await test('partial startup result survives remount and is not presented for an unknown or different Windows boot',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.monitor={preferences:{...doc.global.monitor.preferences,ymccEnabled:true}};a.ports.settings.extensions.bootModes=structuredClone(doc);a.ports.faults['monitor.pending']=1;await a.boot.restoreSelectedBootMode();const saved=await a.boot.loadBootModes({overviewOnly:true});assert.equal(saved.startupResult.status,'partial');assert(saved.startupResult.pending.some(value=>value.includes('监控')));assert.equal(saved.document.current,'steam');const next=await a.boot.chooseBootMode('xbox',saved.document,true);const reopened=await a.boot.loadBootModes({overviewOnly:true});assert.equal(reopened.startupResult.status,'partial');assert.equal(next.boot,'xbox');a.ports.settings.input.startupObservedBoot=null;assert.equal((await a.boot.loadBootModes({overviewOnly:true})).startupResult,undefined);a.ports.settings.input.startupObservedBoot='other-windows-boot';assert.equal((await a.boot.loadBootModes({overviewOnly:true})).startupResult,undefined);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'partial');return {partialPersisted:true,nextChoiceDoesNotHideFailure:true,otherBootDoesNotShowOldResult:true};
});
await test('a failed result-file commit still publishes its uncertainty without retrying or replaying the startup scene',async()=>{
 const a=await runtimeBundle(out),q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;q.settings.extensions.bootModes=structuredClone(doc);
 const receipts=[],attempts=[];let recordedClaim;
 const receive=event=>receipts.push(structuredClone(event.detail));
 q.hooks.settingsWrite=draft=>{
  const pending=draft.extensions?.bootModesStartupResult;
  if(!pending?.modules)return;
  attempts.push(pending);
  recordedClaim??=structuredClone(q.settings.extensions.bootModesStartupResult);
  throw Error('injected:startup.result.write');
 };
 window.addEventListener('boot-mode:changed',receive);
 try{
  await a.boot.restoreSelectedBootMode();
  const callsAfterFirst=q.calls.length;
  await a.boot.restoreSelectedBootMode();
  assert.equal(q.calls.length,callsAfterFirst,'Same renderer must not replay the claimed scene');
 }finally{window.removeEventListener('boot-mode:changed',receive);delete q.hooks.settingsWrite;}
 assert.equal(q.settings.extensions.bootModes.current,'steam');assert.equal(q.settings.extensions.bootModes.revision,1);
 assert.equal(attempts.length,1);assert.equal(attempts[0].revision,1);
 assert.equal(recordedClaim?.status,'partial');assert.equal(recordedClaim.revision,0);assert.equal(recordedClaim.mode,'steam');
 assert.equal(recordedClaim.modules,undefined);assert(recordedClaim.pending.some(value=>value.includes('已领取')));
 assert.deepEqual(q.settings.extensions.bootModesStartupResult,recordedClaim,'An unacknowledged write must not replace the durable claim');
 assert.equal(receipts.length,1);assert(receipts[0].pending.some(value=>value.includes('开机处理结果：保存未确认')));
 assert(q.calls.filter(c=>c.op.startsWith('startup.')).every(c=>['startup.steam','startup.commandRepair'].includes(c.op)));
 return {startupAppliedOnce:true,unconfirmedClaimPreserved:true,resultSaveUncertaintyVisible:true,automaticRetries:0};
});
await test('an unanswered linked-app file observation cannot hold startup or launch late after its pending result',async ready=>{
 const a=await runtimeBundle(out);await ready(a);const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:0};a.ports.settings.extensions.bootModes=structuredClone(doc);let release;const held=new Promise(resolve=>release=resolve);a.ports.hooks.fileRead=()=>held;
 try{await fastReadClock(async()=>{await waitSignal(a.boot.restoreSelectedBootMode(),'bounded linked application read');const result=a.ports.settings.extensions.bootModesStartupResult;assert.equal(result.status,'partial');assert(result.pending.some(value=>value.includes('应用文件')&&value.includes('读取超时')));assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);const chosen=await waitSignal(a.boot.chooseBootMode('xbox',a.ports.settings.extensions.bootModes,true),'queue released after app observation timeout');assert.equal(chosen.current,'steam');assert.equal(chosen.boot,'xbox');release();delete a.ports.hooks.fileRead;await new Promise(resolve=>setImmediate(resolve));assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);assert.equal(a.ports.calls.filter(c=>c.op==='file.exists').length,1);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'partial');});}finally{release();delete a.ports.hooks.fileRead;a.boot.cancelBootModeLaunches();}
 return {startupReturned:true,queueReleased:true,applicationLaunches:0,lateLaunches:0};
});
await test('delayed startup applications update the durable pending result once when they complete',async ready=>{
 const a=await runtimeBundle(out);await ready(a);const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:1};a.ports.settings.extensions.bootModes=structuredClone(doc);await a.boot.restoreSelectedBootMode();assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'partial');assert(a.ports.settings.extensions.bootModesStartupResult.pending.some(value=>value.includes('1 秒')));await new Promise(resolve=>setTimeout(resolve,1100));assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);await confirmInputReceipt(a);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'applied');assert.deepEqual(a.ports.settings.extensions.bootModesStartupResult.pending,[]);a.boot.cancelBootModeLaunches();
});
await test('all four confirmed startup scenes persist their own outcome once without rewriting platform startup or dedicated games',async ready=>{
 const evidence=[];for(const mode of ['global','steam','xbox','xbox-steam']){const a=await runtimeBundle(out);await ready(a);const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot=mode;doc.bootEnabled=true;a.ports.settings.extensions.bootModes=structuredClone(doc);const games=structuredClone(a.ports.settings.gameProfiles);await a.boot.restoreSelectedBootMode();await a.boot.restoreSelectedBootMode();assert.equal(a.ports.settings.extensions.bootModes.current,mode);assert.equal(a.ports.settings.extensions.bootModes.revision,1);assert.equal(a.ports.settings.extensions.bootModesStartupResult.mode,mode);await confirmInputReceipt(a);const result=a.ports.settings.extensions.bootModesStartupResult;assert.equal(result.status,'applied');assert.equal(a.ports.settings.input.outputTarget.persona,'disabled');if(mode==='steam'||mode==='xbox-steam'){assert.deepEqual(result.pending,[]);assert.deepEqual(a.ports.state.touch.disabled,a.model.resolveBootMode(doc,mode).touch.profiles.disabled);assert.equal(a.ports.state.touch.disabled.standaloneSpecialMode,'steamdeck');}assert.deepEqual(a.ports.settings.gameProfiles,games);assert(!a.ports.calls.some(c=>c.op==='platform.set'||c.op.startsWith('startup.')&&!['startup.steam','startup.commandRepair'].includes(c.op)));assert.equal(a.ports.state.steam,mode==='steam'||mode==='xbox-steam');const reopened=await a.boot.loadBootModes({overviewOnly:true});assert.equal(reopened.startupResult.mode,mode);evidence.push({mode,current:mode,appliedOnce:true,osStartupWrites:a.ports.calls.filter(c=>c.op==='startup.steam').length,windowsStartupWrites:0,gameProfilesUnchanged:true});}return evidence;
});
await test('enabled startup restoration applies once while repairing only the drifted Steam route',async()=>{
 const isolated=await runtimeBundle(out);const doc=isolated.model.createBootModeDocument(await isolated.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;isolated.ports.settings.extensions.bootModes=structuredClone(doc);await isolated.boot.restoreSelectedBootMode();await isolated.boot.restoreSelectedBootMode();assert.equal(isolated.ports.settings.extensions.bootModes.current,'steam');assert.equal(isolated.ports.settings.extensions.bootModes.revision,1);assert(!isolated.ports.calls.some(c=>c.op==='platform.set'||c.op.startsWith('startup.')&&!['startup.steam','startup.commandRepair'].includes(c.op)||c.op.startsWith('steam.')));assert.equal(isolated.ports.state.steam,true);assert.equal(isolated.ports.calls.filter(c=>c.op==='startup.steam').length,1);
});
await test('save preserves current and next-boot selections even if a draft tries to change them',async()=>{
 const doc=await fresh();doc.current='xbox';doc.boot='steam';doc.bootEnabled=true;stored(doc);const draft=structuredClone(doc);draft.current='global';draft.boot='xbox-steam';draft.bootEnabled=false;const saved=await b.saveBootModes(draft);assert.equal(saved.current,'xbox');assert.equal(saved.boot,'steam');assert.equal(saved.bootEnabled,true);
});
await test('next-boot input preferences follow the selected scene while current input and game profiles stay intact',async()=>{
 const doc=await fresh(),games=gameState(),input=JSON.stringify(p.settings.input);doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'steamdeck'};doc.scenes.steam.overrides.gyro={motion:{enabled:true,preset:'racing'}};stored(doc);await b.chooseBootMode('steam',doc,true);assert.equal(p.settings.startupDesired.virtualGamepadPersona,'steamdeck');assert.equal(p.settings.startupDesired.gyroPreset,'racing');assert.equal(JSON.stringify(p.settings.input),input);assert.equal(gameState(),games);
});
await test('fan intent without an active session marker follows next boot and delegates current resume to the common owner',async()=>{
 if(process.argv.includes('--fan-intent-native-files')){const {runFanIntentInheritance}=await import('./boot_modes_fixture/preferenceOwner.mjs');return await runFanIntentInheritance(out,process.argv.slice(2),{native:globalThis.__bootModeSaveNative,bootModesSource:sourceIndex<0?undefined:path.resolve(process.argv[sourceIndex+1])});}
 const doc=await fresh();doc.boot='steam';doc.current='xbox';doc.bootEnabled=true;doc.scenes.steam.overrides.fan={enabled:true};doc.scenes.xbox.overrides.fan={enabled:false};stored(doc);assert.equal(await b.readBootModeFanIntent('startup'),null);assert.equal(await b.readBootModeFanIntent('current'),null);doc.bootEnabled=false;stored(doc);assert.equal(await b.readBootModeFanIntent('startup'),null);assert.equal(await b.readBootModeFanIntent('current'),null);assert(p.calls.every(c=>c.op==='ipc.bootMode.startup.identity'));
});
await test('fan startup and resume use only the common preference across mode and Windows boot changes',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 a.ports.settings.startupDesired.fanControl=true;doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.fan={enabled:false,preset:'soft'};
 a.ports.settings.extensions.bootModes=structuredClone(doc);const games=structuredClone(a.ports.settings.gameProfiles);await a.boot.restoreSelectedBootMode();
 const active=a.ports.settings.extensions.bootModesActiveBoot;assert.equal(active,'fixture-windows-boot-1');assert.equal(a.ports.state.fanIntent,false);
 const draft=structuredClone(a.ports.settings.extensions.bootModes);draft.scenes.xbox.overrides.fan={enabled:true,preset:'aggressive'};draft.global.fan={enabled:false,preset:'soft'};
 const saved=await a.boot.saveBootModes(draft),selected=await a.boot.chooseBootMode('xbox',saved,true);assert.equal(selected.current,'steam');
 assert.equal(saved.global.fan,undefined);assert.equal(saved.scenes.xbox.overrides.fan,undefined);
 for(const boot of [active,'fixture-windows-boot-2']){a.ports.hooks.bootIdentity=()=>boot;assert.equal(await a.boot.readBootModeFanIntent('current'),null);assert.equal(await a.boot.readBootModeFanIntent('startup'),null);}
 const disabled=await a.boot.chooseBootMode('xbox',selected,false);assert.equal(disabled.bootEnabled,false);assert.equal(a.ports.settings.startupDesired.fanControl,true);
 assert(!a.ports.calls.some(c=>c.op.startsWith('fan.')));assert.deepEqual(a.ports.settings.gameProfiles,games);
 return {commonPreferencePreserved:true,legacyModeFanRetired:true,fanActions:0};
});
await test('unconfirmed Windows boot returns no current or startup fan intent and never revives a stored fan snapshot',async()=>{
 const doc=await fresh();doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.fan={enabled:true,preset:'balanced'};stored(doc);p.settings.extensions.bootModesActiveBoot='fixture-windows-boot-1';p.faults['ipc.bootMode.startup.identity']=2;const before=structuredClone(p.settings);assert.equal(await b.readBootModeFanIntent('current'),null);assert.equal(await b.readBootModeFanIntent('startup'),null);assert.deepEqual(p.settings,before);assert.equal(p.state.fanIntent,false);assert(p.calls.every(c=>c.op==='ipc.bootMode.startup.identity'));return {currentFanIntent:null,startupFanIntent:null,fanWrites:0};
});
await test('legacy schema 1 missing bootEnabled retains its startup fan intent',async()=>{
 const doc=await fresh();doc.boot='steam';doc.scenes.steam.overrides.fan={enabled:true};delete doc.bootEnabled;stored(doc);assert.equal(await b.readBootModeFanIntent('startup'),null);
});
await test('durable Windows-boot claim prevents applying next-boot selection on renderer reload',async()=>{
 const a=await runtimeBundle(out);const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;a.ports.settings.extensions.bootModes=structuredClone(doc);await a.boot.restoreSelectedBootMode();const selected=await a.boot.chooseBootMode('xbox',a.ports.settings.extensions.bootModes,true);const durable=structuredClone(a.ports.settings);
 const reload=await runtimeBundle(out);Object.assign(reload.ports.settings,durable);await reload.boot.restoreSelectedBootMode();assert.equal(reload.ports.settings.extensions.bootModes.current,'steam');assert.equal(reload.ports.settings.extensions.bootModes.boot,'xbox');assert.equal(reload.ports.settings.extensions.bootModes.revision,selected.revision);assert.deepEqual(reload.ports.calls.map(c=>c.op),['ipc.bootMode.startup.identity']);assert.deepEqual(reload.ports.settings,durable);
});
await test('restarting YMCC in the same Windows boot cannot apply a selected next scene; the next confirmed boot applies it once',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.scenes.steam.overrides.fan={enabled:true,preset:'balanced'};doc.scenes.xbox.overrides.fan={enabled:false,preset:'soft'};doc.scenes.xbox.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge'};a.ports.settings.extensions.bootModes=structuredClone(doc);await a.boot.restoreSelectedBootMode();const selected=await a.boot.chooseBootMode('xbox',a.ports.settings.extensions.bootModes,true),durable=structuredClone(a.ports.settings);
 const restart=await runtimeBundle(out);Object.assign(restart.ports.settings,durable);restart.ports.hooks.nativeSession=()=> 'new-process-same-boot';await restart.boot.restoreSelectedBootMode();assert.equal(restart.ports.settings.extensions.bootModes.current,'steam');assert.equal(restart.ports.settings.extensions.bootModes.boot,'xbox');assert.equal(restart.ports.settings.extensions.bootModes.revision,selected.revision);assert.deepEqual(restart.ports.calls.map(c=>c.op),['ipc.bootMode.startup.identity']);assert.equal(await restart.boot.readBootModeFanIntent('startup'),null);assert.deepEqual(restart.ports.settings,durable);
 const next=await runtimeBundle(out),nextBoot='fixture-windows-boot-2';Object.assign(next.ports.settings,structuredClone(durable));next.ports.settings.input.startupObservedBoot=nextBoot;next.ports.hooks.bootIdentity=()=>nextBoot;await next.boot.restoreSelectedBootMode();await next.boot.restoreSelectedBootMode();assert.equal(next.ports.settings.extensions.bootModes.current,'xbox');assert.equal(next.ports.settings.extensions.bootModes.revision,selected.revision+1);assert.equal(next.ports.settings.extensions.bootModesActiveBoot,nextBoot);assert.equal(next.ports.settings.input.outputTarget.persona,'dualsense-edge');assert.equal(await next.boot.readBootModeFanIntent('startup'),null);assert.deepEqual(next.ports.settings.gameProfiles,durable.gameProfiles);return {sameBootCurrent:'steam',nextBoot:'xbox',confirmedNewBootCurrent:'xbox',restartWrites:0,gameProfilesUnchanged:true};
});
await test('selection before restoration consumes this boot without applying the newly chosen scene',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());a.ports.settings.extensions.bootModes=structuredClone(doc);const selected=await a.boot.chooseBootMode('xbox',doc,true);a.ports.calls.length=0;await a.boot.restoreSelectedBootMode();assert.equal(a.ports.settings.extensions.bootModes.current,'global');assert.equal(a.ports.settings.extensions.bootModes.revision,selected.revision);assert.equal(await a.boot.readBootModeFanIntent('startup'),null);assert(a.ports.calls.every(c=>c.op==='settings.update'||c.op==='ipc.bootMode.startup.identity'));
 const x=await runtimeBundle(out),q=x.ports,original=x.model.createBootModeDocument(await x.boot.captureBootModeSnapshot());
 q.settings.extensions.bootModes=structuredClone(original);
 let enter,release;const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
 q.hooks.bootIdentity=()=>{enter();return held;};
 const saving=x.boot.saveBootModes(original).then(value=>({value}),error=>({error}));
 await waitSignal(entered,'save holding the boot-mode queue before startup restoration');
 const restoring=x.boot.restoreSelectedBootMode().then(value=>({value}),error=>({error}));
 q.invalidate();delete q.hooks.bootIdentity;
 const replacement=structuredClone(original);replacement.boot='xbox-steam';replacement.bootEnabled=true;
 q.settings.extensions.bootModes=replacement;
 const before=structuredClone(q.settings),operations=q.calls.length;
 release('fixture-windows-boot-1');
 assert.match(String((await saving).error),/stale generation/);
 const outcome=await restoring;
 assert.deepEqual(q.settings,before,'Startup queued before reset applied a scene from the replacement configuration');
 assert.deepEqual(q.calls.slice(operations),[],'Stale queued restore dispatched native reads or writes');
 assert.match(String(outcome.error),/stale generation/);
 return {selectionDefersRestore:true,queuedRestoreCannotCrossGeneration:true};
});
await test('unknown Windows boot identity never falls back to a new process identity or applies a pending scene',async()=>{
 const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='xbox';doc.bootEnabled=true;a.ports.settings.extensions.bootModes=structuredClone(doc);a.ports.hooks.bootIdentity=()=> '';a.ports.hooks.nativeSession=()=> 'known-new-process';const before=structuredClone(a.ports.settings);await assert.rejects(()=>a.boot.restoreSelectedBootMode(),/Windows/);assert.deepEqual(a.ports.settings,before);assert.equal(await a.boot.readBootModeFanIntent('startup'),null);assert(a.ports.calls.every(c=>c.op==='ipc.bootMode.startup.identity'));
});
await test('linked application paths use the global library spelling and execute each Windows path only once',async ready=>{
 await ready();
 const doc=await fresh();doc.global.softwareLaunch={paths:[String.raw`c:\fixture\APP.exe`,'C:/fixture/app.exe','C:/fixture/app.exe'],timing:'scene',delay:0};stored(doc);const result=await startMode('steam',doc);const launches=p.calls.filter(c=>c.op==='app.launch');assert.equal(launches.length,1);assert.equal(launches[0].value.path,'C:/fixture/app.exe');assert(!result.receipt.skipped.some(value=>value.includes('快捷库删除')));return {configuredAliases:3,appLaunches:1,canonicalGlobalLibraryPath:true};
});
await test('removing a linked application during a held file check revokes that pending launch before execute',async ready=>{
 await ready();
 const doc=await fresh();doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:0};stored(doc);let enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);p.hooks.fileRead=()=>{enter();return held;};
 try{const applying=startMode('steam',doc);await waitSignal(entered,'held application file check');p.settings.quickApps.apps=[];release();const result=await applying;assert.equal(p.calls.filter(c=>c.op==='app.launch').length,0);assert(result.receipt.skipped.some(value=>value.includes('快捷库删除')));assert.equal(result.document.current,'steam');return {globalLibraryRemovalRevokesLaunch:true,appLaunches:0};}finally{release();delete p.hooks.fileRead;b.cancelBootModeLaunches();}
});
const readyLinkedSteam={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'};
const linkedSteamFixture=async()=>{const a=await runtimeBundle(out),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.boot='steam';doc.bootEnabled=true;doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'steam',delay:0};a.ports.settings.extensions.bootModes=structuredClone(doc);const stop=await a.ports.startAppPowerWatch();return {...a,boot:{...a.boot,cancelBootModeLaunches(){a.boot.cancelBootModeLaunches();stop();}}};};
await test('late Steam and timer callbacks cannot replay or overwrite a retired startup application wait',async()=>{
 const rows=[];
 for(const stage of ['steam','before-delay','timer','file','publish'])for(const conflict of ['completed','skipped','new-wait','removed','new-claim','new-mode','current']){
  const a=await linkedSteamFixture(),q=a.ports;
  const key=stage+'/'+conflict;
  try{
   const doc=q.settings.extensions.bootModes;
   doc.global.softwareLaunch.delay=stage==='before-delay'||stage==='timer'?1:0;
   if(stage==='timer')doc.global.softwareLaunch.timing='scene';
   await a.boot.restoreSelectedBootMode();
   const result=()=>q.settings.extensions.bootModesStartupResult;
   const waiting=result().modules.softwareLaunch.detail;
   assert.equal(result().modules.softwareLaunch.state,'waiting',key);
   let prior;
   const replace=()=>{
    const ext=q.settings.extensions,r=result();
    if(conflict==='new-claim')ext.bootModesClaimWriteId='fixture-other';
    else if(conflict==='new-mode')ext.bootModes.revision++;
    else if(conflict!=='current'){
     r.pending=r.pending.filter(s=>s!==waiting);
     if(conflict==='new-wait'){
      r.modules.softwareLaunch={state:'waiting',detail:'new wait'};
      r.pending.push('new wait');
     }else if(conflict!=='removed')r.modules.softwareLaunch={state:conflict==='completed'?'requested':'skipped',detail:'new owner'};
    }
    prior=structuredClone(r);
   };
   if(stage==='file')q.hooks.fileRead=replace;
   else if(stage==='publish')q.hooks.shellExecute=replace;
   else replace();
   if(stage==='timer')await new Promise(resolve=>setTimeout(resolve,1100));
   else{
    q.state.steamUi=structuredClone(readyLinkedSteam);
    await q.emitMemoryIpc('steam.uiStateChanged',{});
    await q.emitMemoryIpc('steam.uiStateChanged',{});
   }
   await a.boot.loadBootModes();
   assert(prior,key);
   const delay=stage==='before-delay';
   const launches=q.calls.filter(c=>c.op==='app.launch');
   assert.equal(launches.length,Number(stage==='publish'||conflict==='current'&&!delay),key);
   if(conflict==='current'){
    assert.equal(result().modules.softwareLaunch.state,delay?'waiting':'requested',key);
    if(delay)assert.match(result().modules.softwareLaunch.detail,/1 秒/);
   }else assert.deepEqual(result(),prior,key+' late receipt');
   assert.equal(q.ipcListenerCount('steam.uiStateChanged'),0,key);
   rows.push(key);
  }finally{a.boot.cancelBootModeLaunches()}
 }
 return rows;
});
await test('boot claim never adopts startup grants added during Steam preparation or scene capture',async ready=>{
 const rows=[];
 for(const edge of ['bad-read','bad-source','bad-write','bad-radio','valid']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot='xbox';doc.bootEnabled=true;
  doc.global.output={volume:0};doc.global.wireless={wifi:true,bluetooth:null};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.compactDevices={volume:71,wifi:false,bt:false,
    readReply:edge==='bad-read'?{ok:'false'}:edge==='bad-source'?{source:1}:{},
    writeReply:edge==='bad-write'?{ok:1}:{},radioReply:edge==='bad-radio'?{ok:'false'}:{}};
  try{
   await a.boot.restoreSelectedBootMode();
   const ext=q.settings.extensions,active=ext.bootModes.activeSnapshot;
   const badRead=edge==='bad-read'||edge==='bad-source';
   assert.equal(q.calls.filter(c=>c.op==='ipc.game.menuLevel'&&c.value.value!==undefined).length,badRead?0:1,edge);
   assert.equal(active.output.volume,badRead||edge==='bad-write'?null:0,edge);
   assert.equal(active.wireless.wifi,edge==='bad-radio'?null:true,edge);
   assert.equal(ext.bootModes.global.output.volume,0);
   assert.equal(ext.bootModes.global.wireless.wifi,true);
   rows.push('optional/'+edge);
  }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }
 // A wireless grant can wait behind a Y-menu request after the last settings read.
 for(const kind of ['wifi','bt'])for(const edge of ['current','changed','claim']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const field=kind==='wifi'?'wifi':'bluetooth';
  doc.boot='steam';doc.bootEnabled=true;
  doc.global.wireless={wifi:null,bluetooth:null,[field]:true};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.state.compactDevices={wifi:false,bt:false};
  let enter,release;
  const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  q.hooks.radioWrite=async args=>{if(!args.enabled){enter();await held;}};
  const first=a.radioRequest(kind,'power',{enabled:false});
  try{
   await waitSignal(entered,'Y wireless request');
   const startup=a.boot.restoreSelectedBootMode();
   for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
   const ext=q.settings.extensions;
   assert.equal(ext.bootModes.current,'steam');
   assert(ext.bootModesClaimWriteId);
   assert.equal(q.calls.filter(c=>c.op==='ipc.game.menuTools').length,1);
   if(edge==='changed')ext.bootModes.global.wireless[field]=false;
   if(edge==='claim')ext.bootModesClaimWriteId='new-claim';
   release();await first;
   if(edge==='current')await startup;
   else await assert.rejects(startup,/所属配置已变化/);
   const requests=q.calls.filter(c=>c.op==='ipc.game.menuTools').map(c=>c.value.enabled);
   assert.deepEqual(requests,edge==='current'?[false,true]:[false],kind+'/'+edge);
   assert.equal(q.state.compactDevices[kind],edge==='current');
   if(edge==='current')assert.equal(q.settings.extensions.bootModesStartupResult.modules.wireless.state,'active');
   rows.push('radio/'+kind+'/'+edge);
  }finally{release();await first;a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
 }
 for(const id of m.BOOT_MODE_IDS)for(const timing of ['scene','steam'])for(const stage of ['steamStartupRead','bootDisplaySnapshot','scopedInputReceiptAfterCommit']){
  const a=await runtimeBundle(out);await ready(a);
  const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  const row=name=>({name,id:name,path:'C:/fixture/'+name+'.exe'});
  const [keep,late,swap,reserved]=['keep','late','swap','reserved'].map(row);
  doc.boot=id;doc.bootEnabled=true;
  doc.global.softwareLaunch={paths:[keep,late,swap,reserved].map(r=>r.path),timing,delay:0};
  q.settings.extensions.bootModes=structuredClone(doc);
  q.settings.quickApps.apps=structuredClone([keep,swap,reserved]);
  const link=(id,enabled)=>({id,name:id,exe:row(id).path,enabled,token:enabled?'on':'off'});
  q.state.commonApps={ok:true,fixed:{steamscale:{enabled:false,token:'off'},steamcheat:{enabled:false,token:'off'}},
    custom:[link('reserved',false),link('disabled',false),link('unchanged',true),link('revoked',true)]};
  q.state.steamUi={known:true,running:false};
  let changed=false;
  const lost=stage==='scopedInputReceiptAfterCommit';
  if(lost)q.hooks.recoveryState={source:'main'};
  q.hooks[stage]=()=>{
   if(changed)return;
   assert(q.settings.extensions.bootModesClaimWriteId,'edit must follow claim');
   changed=true;
   q.settings.quickApps.apps=structuredClone([keep,late,{...swap,id:'replacement'},reserved]);
   q.state.commonApps.fixed.steamscale={enabled:true,token:'on'};
   q.state.commonApps.custom=[link('new',true),link('disabled',true),link('unchanged',true),link('revoked',false)];
   if(lost)throw Error('injected:claim acknowledgement lost after settings commit');
  };
  try{
   await a.boot.restoreSelectedBootMode(lost?q.captureSharedPowerPublicationPermit():undefined);
   assert(changed);
   const launched=()=>q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path);
   if(timing==='steam'){
    assert.deepEqual(launched(),[]);
    q.state.steamUi=structuredClone(readyLinkedSteam);
    await q.emitMemoryIpc('steam.uiStateChanged',{});
    await q.emitMemoryIpc('steam.uiStateChanged',{});
   }
   const key=id+'/'+timing+'/'+stage;
   assert.deepEqual(launched(),[row('unchanged').path,keep.path],key);
   assert.equal(q.settings.quickApps.apps[2].id,'replacement');
   rows.push(key);
  }finally{a.boot.cancelBootModeLaunches()}
 }
 return rows;
});
await test('one shared startup list honors timing, revoked permissions and overlapping paths',async()=>{
 // An earlier process may have marked the boot active without a final module receipt.
 for(const mode of m.BOOT_MODE_IDS)for(const state of ['incomplete','normal','not-active']){
  const prior=await linkedSteamFixture(),q=prior.ports;
  try{
   const doc=q.settings.extensions.bootModes,boot=q.settings.input.startupObservedBoot;
   Object.assign(doc,{current:mode,boot:mode,bootEnabled:mode!=='global',revision:2});
   Object.assign(q.settings.extensions,{bootModesAppliedBoot:boot,bootModesActiveBoot:boot,bootModesClaimWriteId:'prior',
    bootModesStartupResult:{schema:1,mode,boot,sourceRevision:0,revision:0,status:'partial',
     applied:[],skipped:[],pending:['本次开机预设已领取，应用结果尚未确认']}});
   if(state==='normal')Object.assign(q.settings.extensions.bootModesStartupResult,{revision:1,modules:{},pending:['other wait']});
   if(state==='not-active')delete q.settings.extensions.bootModesActiveBoot;
   const before=structuredClone(q.settings);
   await prior.boot.restoreSelectedBootMode();
   const evidence=prior.boot.getBootModeStartupEvidence();
   assert.equal(evidence.outcome,'already-claimed');
   assert.equal(evidence.stage,state==='incomplete'?'claim:active-unconfirmed':'claim',mode+' '+state);
   assert.deepEqual(q.settings,before);
   assert(!q.calls.some(c=>c.op==='app.launch'||c.op==='startup.steam'));
  }finally{prior.boot.cancelBootModeLaunches();}
 }
 // The Steam handoff can finish after startup evidence has been exported.
 const delayed=await linkedSteamFixture();
 try{
  const {ports:q,boot}=delayed;
  q.settings.extensions.bootModes.global.audioOptimization.enabled=true;
  q.state.steamUi={known:true,running:false};
  await boot.restoreSelectedBootMode();
  const finished=boot.getBootModeStartupEvidence();
  assert.equal(finished.outcome,'active-marked');
  assert.equal(finished.stage,'active-boot');
  q.state.steamUi=structuredClone(readyLinkedSteam);
  await q.emitMemoryIpc('steam.uiStateChanged',{});
  assert.equal(q.settings.extensions.bootModesStartupResult.modules.audioOptimization.state,'active');
  assert.deepEqual(boot.getBootModeStartupEvidence(),finished,'delayed FxSound cannot rewrite a finished startup trace');
 }finally{delayed.boot.cancelBootModeLaunches();}
 for(const fromLibrary of [true,false])for(const latePath of ['c:/FIXTURE/APP.EXE','C:/fixture/./app.exe','C:/fixture/old/../app.exe','C:/fixture//app.exe']){
  const a=await linkedSteamFixture(),q=a.ports;
  try{
   q.state.steamUi={known:true,running:false};
   const custom=fromLibrary?[]:[{id:'original',name:'app',exe:'C:/fixture/app.exe',enabled:true,token:'on'}];
   q.state.commonApps={ok:true,fixed:{steamscale:{enabled:false,token:'off'},steamcheat:{enabled:false,token:'off'}},custom};
   await a.boot.restoreSelectedBootMode();
   assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'waiting');
   custom.push({id:'late',name:'app',exe:latePath,enabled:false,token:'off'});
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,0,fromLibrary?'late custom owner must revoke library launch':'late duplicate must revoke original');
  }finally{a.boot.cancelBootModeLaunches();}
 }
 for(const timing of ['scene','steam','delay','manual'])for(const outcome of ['sent','failed','running','off','revoked']){
  const a=await linkedSteamFixture(),q=a.ports;
  try{
   const doc=q.settings.extensions.bootModes;
   doc.global.softwareLaunch={paths:['c:/FIXTURE/App.exe','C:/fixture/LosslessScaling.exe'],timing:timing==='delay'?'scene':timing,delay:timing==='delay'?30:0};
   doc.scenes.steam.overrides.softwareLaunch={paths:['C:/fixture/other.exe'],timing:'scene',delay:0};
   doc.scenes.steam.overrides.frameGeneration={enabled:true};
   q.settings.quickApps.apps=[{name:'app',path:'C:/fixture/app.exe'},{name:'other',path:'C:/fixture/other.exe'}];
   q.state.steamUi={known:true,running:false};
   q.state.commonApps={ok:true,fixed:{steamscale:{enabled:false,token:'off'},steamcheat:{enabled:false,token:'off'}},
     custom:[{id:'fixture',name:'app',exe:'C:/fixture/app.exe',enabled:outcome!=='off',token:'on'}]};
   if(outcome==='running')q.state.runningApps=['C:/fixture/app.exe'];
   if(outcome==='failed')q.hooks.shellExecute=()=>{throw Error('lost common launch response');};
   if(outcome==='revoked'&&timing==='scene')q.hooks.fileRead=()=>{q.state.commonApps.custom[0].enabled=false;};
   await a.boot.restoreSelectedBootMode();
   const requests=()=>q.calls.filter(c=>c.op==='app.launch').map(c=>c.value.path);
   const expected=['sent','failed'].includes(outcome)?['C:/fixture/app.exe']:[];
   assert.deepEqual(requests(),timing==='scene'?expected:[]);
   const result=q.settings.extensions.bootModesStartupResult;
   if(timing==='manual'||outcome==='off')assert(!result.pending.some(row=>row.startsWith('快捷应用：')));
   else if(timing==='steam'||timing==='delay')assert.equal(result.modules.softwareLaunch.state,'waiting');
   else assert.equal(result.modules.softwareLaunch.state,({sent:'requested',failed:'waiting',running:'active',revoked:'waiting'})[outcome]);
   if(timing==='steam'){
    if(outcome==='revoked')q.state.commonApps.custom[0].enabled=false;
    q.state.steamUi=structuredClone(readyLinkedSteam);
    await q.emitMemoryIpc('steam.uiStateChanged',{});
    await q.emitMemoryIpc('steam.uiStateChanged',{});
    assert.deepEqual(requests(),expected);
   }
  }finally{a.boot.cancelBootModeLaunches();}
 }
});
await test('sleep publication retires boot Steam handoff and scene delay without rebinding on Ready',async()=>{
 for(const conflict of ['claim','revision','completed','unrelated','cancel','audio-confirm','new-detail','other-wait']){
  const a=await linkedSteamFixture(),q=a.ports;
  try{
   const publish=async(phase,seq)=>{
    const state={...q.defaultReceiptPower,phase,generation:3,suspendSerial:1,observedNotificationSequence:seq,publicationRevision:seq+1,hardwareWritesAllowed:phase==='ready'};
    q.state.powerLifecycle=state;
    await q.emitMemoryIpc('power.lifecycleChanged',state);
   };
   if(conflict==='audio-confirm')q.settings.extensions.bootModes.unresolvedGlobal=['audioOptimization'];
   if(conflict==='new-detail'){
    q.settings.extensions.bootModes.global.audioOptimization.enabled=true;
    q.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},custom:[]};
   }
   await a.boot.restoreSelectedBootMode();
   const ext=q.settings.extensions,prior=structuredClone(ext.bootModesStartupResult);
   if(conflict==='audio-confirm'){
    assert.equal(prior.modules.audioOptimization.state,'waiting');
    assert.match(prior.modules.audioOptimization.detail,/FxSound/);
   }
   await publish('suspended',1);
   assert.deepEqual(q.settings.extensions.bootModesStartupResult,prior);
   if(conflict==='claim')ext.bootModesClaimWriteId='replacement';
   if(conflict==='revision')ext.bootModes.revision++;
   if(conflict==='completed')ext.bootModesStartupResult.modules.softwareLaunch={state:'requested'};
   if(conflict==='cancel')a.boot.cancelBootModeLaunches();
   if(conflict==='unrelated')ext.bootModesStartupResult.modules.display={state:'active',detail:'another-owner'};
   if(conflict==='other-wait'){
    assert.equal(prior.modules.frameGeneration.state,'disabled');
    ext.bootModesStartupResult.modules.frameGeneration={state:'waiting'};
   }
   if(conflict==='new-detail')for(const key of ['audioOptimization','frameGeneration'])
    ext.bootModesStartupResult.modules[key]={state:'waiting',detail:'newer '+key};
   const before=structuredClone(ext.bootModesStartupResult);
   await publish('ready',2);await a.boot.loadBootModes();
   const after=q.settings.extensions.bootModesStartupResult;
   if(['unrelated','audio-confirm','new-detail','other-wait'].includes(conflict)){
    assert.equal(after.modules.softwareLaunch.state,'skipped');
    for(const key of ['audioOptimization','frameGeneration'])assert.deepEqual(after.modules[key],before.modules[key],conflict+' '+key);
    if(conflict==='audio-confirm')assert(after.pending.includes(before.modules.audioOptimization.detail));
    assert.deepEqual(after.modules.display,before.modules.display);
   }else assert.deepEqual(after,before,conflict);
   await publish('ready',3);await a.boot.loadBootModes();
   assert.deepEqual(q.settings.extensions.bootModesStartupResult,after);
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,0);
  }finally{a.boot.cancelBootModeLaunches();}
 }
 for(const hook of ['fileRead','processRead','shellExecute','fxSet'])for(const fixed of [false,true]){
  const a=await linkedSteamFixture(),q=a.ports;
  const power=async(phase,seq)=>{
   const state={...q.defaultReceiptPower,phase,generation:3,suspendSerial:1,observedNotificationSequence:seq,publicationRevision:seq+1,hardwareWritesAllowed:phase==='ready'};
   q.state.powerLifecycle=state;
   await q.emitMemoryIpc('power.lifecycleChanged',state);
  };
  const key=hook+'/'+fixed;
  try{
   q.settings.extensions.bootModes.global.audioOptimization.enabled=hook==='fxSet';
   q.state.commonApps={ok:true,fixed:{steamscale:{enabled:fixed,token:'scale'},steamcheat:{enabled:false,token:'off'}},custom:[]};
   await a.boot.restoreSelectedBootMode();
   const result=()=>q.settings.extensions.bootModesStartupResult;
   const before=structuredClone(result());
   let interrupted=0;
   q.hooks[hook]=async()=>{interrupted++;await power('suspended',1)};
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.loadBootModes();
   assert.equal(interrupted,1,key);
   assert.deepEqual(result(),before,key+' wrote while suspended');
   await power('ready',2);await a.boot.loadBootModes();
   const after=structuredClone(result()),modules=after.modules;
   assert.equal(modules.softwareLaunch.state,hook==='shellExecute'?'waiting':'skipped',key+' launch status');
   assert.match(modules.softwareLaunch.detail,/睡眠/,key);
   assert(!after.pending.includes('快捷应用：等待 Steam 连接'),key);
   assert.equal(modules.frameGeneration.state,!fixed?'disabled':hook==='shellExecute'?'waiting':'skipped',key);
   assert.equal(modules.audioOptimization.state,hook==='fxSet'?'waiting':'disabled',key);
   assert.equal(after.pending.some(row=>row.includes('睡眠中断')),hook==='fxSet'||hook==='shellExecute',key);
   if(fixed&&hook==='shellExecute')assert.match(modules.frameGeneration.detail,/未确认/,key);
   assert.equal(after.skipped.some(row=>row.includes('睡眠已取消')),hook!=='shellExecute',key);
   if(hook==='fxSet')assert.match(modules.audioOptimization.detail,/未确认/,key);
   if(hook==='shellExecute')assert.match(modules.softwareLaunch.detail,/未确认/,key);
   await power('ready',3);await q.emitMemoryIpc('steam.uiStateChanged',{});await a.boot.loadBootModes();
   assert.deepEqual(result(),after,key);
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,Number(hook==='shellExecute'),key);
   assert.equal(q.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').length,Number(hook==='fxSet'),key);
  }finally{a.boot.cancelBootModeLaunches();}
 }
 for(const peer of [true,false]){
  const a=await linkedSteamFixture(),q=a.ports;
  const power=async(phase,seq)=>{
   q.state.powerLifecycle={...q.defaultReceiptPower,phase,generation:3,suspendSerial:1,observedNotificationSequence:seq,publicationRevision:seq+1,hardwareWritesAllowed:phase==='ready'};
   await q.emitMemoryIpc('power.lifecycleChanged',q.state.powerLifecycle);
  };
  try{
   q.settings.extensions.bootModes.global.softwareLaunch.delay=1;
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await a.boot.restoreSelectedBootMode();
   let entered;
   const interrupted=new Promise(resolve=>entered=resolve);
   q.hooks.shellExecute=async()=>{await power('suspended',1);entered()};
   await waitSignal(interrupted,'sleep during delayed app dispatch');
   await a.boot.loadBootModes();
   const result=()=>q.settings.extensions.bootModesStartupResult;
   assert.equal(result().modules.softwareLaunch.detail,'快捷应用：将在 1 秒后启动');
   if(peer){
    result().modules.softwareLaunch={state:'active',detail:'new confirmation'};
    result().pending=result().pending.filter(row=>!row.startsWith('快捷应用：'));
   }
   const prior=structuredClone(result());
   await power('ready',2);await a.boot.loadBootModes();
   if(peer)assert.deepEqual(result(),prior,'late sleep cleanup replaced a peer confirmation');
   else{
    assert.match(result().modules.softwareLaunch.detail,/睡眠.*未确认/);
    assert(!result().pending.some(row=>row.includes('将在 1 秒后启动')));
   }
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,1);
  }finally{a.boot.cancelBootModeLaunches();}
 }
 for(const stage of ['republished','second-sleep','after-commit','replaced','cancelled','early-notice','notice-only']){
  const a=await linkedSteamFixture(),q=a.ports;
  const publish=async(phase,seq,serial=1)=>{
   const state={...q.defaultReceiptPower,phase,generation:2+serial,suspendSerial:serial,observedNotificationSequence:seq,publicationRevision:seq+1,hardwareWritesAllowed:phase==='ready'};
   q.state.powerLifecycle=state;
   await q.emitMemoryIpc('power.lifecycleChanged',state);
  };
  try{
   await a.boot.restoreSelectedBootMode();
   if(stage==='early-notice'||stage==='notice-only'){
    const pending={...q.defaultReceiptPower,phase:'suspending',notificationPending:true,hardwareWritesAllowed:false,observedNotificationSequence:1,publicationRevision:2};
    q.state.powerLifecycle=pending;
    await q.emitMemoryIpc('power.lifecycleChanged',pending);
    if(stage==='notice-only'){
     const before=structuredClone(q.settings.extensions.bootModesStartupResult);
     await publish('ready',2,0);await a.boot.loadBootModes();
     assert.deepEqual(q.settings.extensions.bootModesStartupResult,before,'a pending notification is not proof of sleep');
     assert.equal(q.calls.filter(c=>c.op==='app.launch').length,0);
     continue;
    }
   }else await publish('suspended',1);
   const result=()=>q.settings.extensions.bootModesStartupResult;
   let attempts=0;
   q.hooks[stage==='after-commit'?'scopedInputReceiptAfterCommit':'settingsWrite']=async draft=>{
    if(draft.extensions.bootModesStartupResult?.modules?.softwareLaunch?.state!=='skipped'||++attempts!==1)return;
    if(stage==='early-notice')return;
    if(stage==='replaced')q.settings.extensions.bootModesClaimWriteId='newer';
    if(stage==='cancelled')a.boot.cancelBootModeLaunches();
    if(stage==='second-sleep')await publish('suspended',3,2);
    else await publish('ready',3);
   };
   await publish('ready',2);
   await a.boot.loadBootModes();
   if(stage==='second-sleep'){
    assert.equal(result().modules.softwareLaunch.state,'waiting');
    await publish('ready',4,2);
   }
   await a.boot.loadBootModes();
   const replaced=stage==='replaced'||stage==='cancelled';
   assert.equal(result().modules.softwareLaunch.state,replaced?'waiting':'skipped',stage+' interrupted sleep retirement');
   assert.equal(attempts,replaced||stage==='after-commit'||stage==='early-notice'?1:2,stage);
   assert.equal(result().skipped.filter(row=>row.includes('睡眠已取消')).length,replaced?0:1);
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,0);
   assert.equal(q.ipcListenerCount('steam.uiStateChanged'),0);
  }finally{a.boot.cancelBootModeLaunches();}
 }
 for(const stage of ['settingsWrite','scopedInputReceiptAfterCommit','different-wait']){
  const hook=stage==='different-wait'?'settingsWrite':stage;
  const a=await linkedSteamFixture(),q=a.ports;
  const power=async(phase,seq)=>{
   q.state.powerLifecycle={...q.defaultReceiptPower,phase,generation:3,suspendSerial:1,observedNotificationSequence:seq,publicationRevision:seq+1,hardwareWritesAllowed:phase==='ready'};
   await q.emitMemoryIpc('power.lifecycleChanged',q.state.powerLifecycle);
  };
  try{
   q.settings.extensions.bootModes.global.softwareLaunch.delay=10;
   await a.boot.restoreSelectedBootMode();
   let interrupted=0;
   q.hooks[hook]=async draft=>{
    if(draft.extensions.bootModesStartupResult?.modules?.softwareLaunch?.detail!=='快捷应用：将在 10 秒后启动')return;
    interrupted++;
    await power('suspended',1);
   };
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.loadBootModes();
   assert.equal(interrupted,1,hook);
   const result=()=>q.settings.extensions.bootModesStartupResult;
   assert.equal(result().modules.softwareLaunch.detail,hook==='settingsWrite'?'快捷应用：等待 Steam 连接':'快捷应用：将在 10 秒后启动');
   if(stage==='different-wait'){
    const replacement='快捷应用：将在 30 秒后启动';
    result().modules.softwareLaunch.detail=replacement;
    result().pending=result().pending.map(value=>value==='快捷应用：等待 Steam 连接'?replacement:value);
   }
   const before=structuredClone(result());
   await power('ready',2);await a.boot.loadBootModes();
   if(stage==='different-wait')assert.deepEqual(result(),before);
   else{
    assert.equal(result().modules.softwareLaunch.state,'skipped',hook+' left a cancelled handoff waiting');
    assert(!result().pending.some(value=>value.startsWith('快捷应用：')));
   }
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,0);
   assert.equal(q.ipcListenerCount('steam.uiStateChanged'),0);
  }finally{a.boot.cancelBootModeLaunches();}
 }
 for(const timing of ['steam','scene']){
  const a=await linkedSteamFixture();
  try{
   Object.assign(a.ports.settings.extensions.bootModes.global.softwareLaunch,{timing,delay:timing==='scene'?1:0});
   a.ports.settings.extensions.bootModes.global.audioOptimization.enabled=true;
   a.ports.state.commonApps={ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},custom:[]};
   await a.boot.restoreSelectedBootMode();
   assert(a.ports.settings.extensions.bootModesStartupResult.pending.some(value=>value.includes(timing==='scene'?'1 秒':'等待 Steam')));
   for(const [phase,seq] of [['suspended',1],['ready',2]]){
    const state={...a.ports.defaultReceiptPower,phase,generation:3,suspendSerial:1,observedNotificationSequence:seq,publicationRevision:seq+1,hardwareWritesAllowed:phase==='ready'};
    a.ports.state.powerLifecycle=state;
    await a.ports.emitMemoryIpc('power.lifecycleChanged',state);
   }
   assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),0);
   await a.boot.loadBootModes();
   const afterWake=a.ports.settings.extensions.bootModesStartupResult;
   assert.equal(afterWake.modules.softwareLaunch.state,'skipped',timing+' retained a cancelled startup');
   assert(!afterWake.pending.some(value=>value.startsWith('快捷应用：')));
   assert(afterWake.skipped.some(value=>value.includes('睡眠')));
   assert.equal(afterWake.modules.audioOptimization.state,'skipped');
   assert.equal(afterWake.modules.frameGeneration.state,'skipped');
   assert.equal(a.ports.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').length,0);
   a.ports.state.steamUi=structuredClone(readyLinkedSteam);
   await a.ports.emitMemoryIpc('steam.uiStateChanged',{});
   if(timing==='scene')await new Promise(resolve=>setTimeout(resolve,1100));
   assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);
  }finally{a.boot.cancelBootModeLaunches();}
 }
});
const linkedAppReceipt=a=>{let resolve;const promise=new Promise(done=>resolve=done),receive=event=>{if(event.detail?.mode==='steam'&&a.ports.calls.filter(c=>c.op==='app.launch').length===1)resolve(event.detail);};window.addEventListener('boot-mode:changed',receive);return {promise,stop:()=>window.removeEventListener('boot-mode:changed',receive)};};
await test('boot shortcut launch receipts retain their original Ready publication',async()=>{
 const rows=[];
 {
  const a=await linkedSteamFixture(),q=a.ports,done=linkedAppReceipt(a);
  let writes=0;
  try{
   await a.boot.restoreSelectedBootMode();
   q.hooks.settingsWrite=draft=>{
    if(draft.extensions.bootModesStartupResult?.modules?.softwareLaunch?.state==='requested'&&++writes===1)
     throw Error('fixture:launch-receipt-only');
   };
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await waitSignal(done.promise,'final receipt recovery');
   assert.equal(writes,2);
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,1);
   assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'requested');
  }finally{done.stop();a.boot.cancelBootModeLaunches();}
 }
 for(const delay of [0,1]){
  const a=await linkedSteamFixture(),q=a.ports,done=linkedAppReceipt(a);
  try{
   q.settings.extensions.bootModes.global.softwareLaunch.delay=delay;
   await a.boot.restoreSelectedBootMode();
   const prior=q.settings.extensions.bootModesStartupResult;
   prior.modules.display={state:'waiting',detail:'peer-display'};
   prior.modules.monitor={state:'waiting',detail:'peer-monitor'};
   prior.pending.push('监控：peer-monitor');
   prior.pending.push('画面：peer-display');
   prior.skipped.push('peer-skip');
   prior.applied=prior.applied.filter(label=>label!=='画面');
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   if(delay){
    const transition=q.settings.extensions.bootModesStartupResult;
    assert.equal(transition.modules.display.detail,'peer-display','Steam to delay');
    transition.modules.display={state:'active',detail:'peer-active'};
    transition.pending=transition.pending.filter(row=>row!=='画面：peer-display');
    transition.applied.push('画面');
   }
   const event=await waitSignal(done.promise,'peer result during launch');
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,1);
   for(const latest of [q.settings.extensions.bootModesStartupResult,event]){
    assert.equal(latest.modules.softwareLaunch.state,'requested');
    assert.equal(latest.modules.display.detail,delay?'peer-active':'peer-display','launch completion');
    assert.equal(latest.pending.includes('画面：peer-display'),!delay);
    assert.equal(latest.modules.monitor.detail,'peer-monitor');
    assert.equal(latest.pending.filter(row=>row==='监控：peer-monitor').length,1);
    assert.equal(latest.applied.includes('画面'),!!delay);
    assert(latest.skipped.includes('peer-skip'));
    assert(!latest.pending.some(row=>row.startsWith('快捷应用：')));
   }
  }finally{done.stop();a.boot.cancelBootModeLaunches();}
 }
 for(const fault of ['lost','other-claim','changed-result']){
  const a=await linkedSteamFixture(),q=a.ports,events=[];
  let writes=0;
  const receive=event=>events.push(structuredClone(event.detail));
  try{
   await a.boot.restoreSelectedBootMode();
   window.addEventListener('boot-mode:changed',receive);
   q.hooks.scopedInputReceiptAfterCommit=draft=>{
    if(draft.extensions.bootModesStartupResult?.modules?.softwareLaunch?.state!=='requested')return;
    writes++;
    if(fault==='other-claim')q.settings.extensions.bootModesClaimWriteId='replacement-owner';
    if(fault==='changed-result')q.settings.extensions.bootModesStartupResult.modules.display={state:'active',detail:'other-result'};
    throw Error('fixture:lost-launch-ack');
   };
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.loadBootModes();
   assert.equal(writes,1,fault);
   assert.equal(q.calls.filter(c=>c.op==='app.launch').length,1);
   assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'requested');
   assert.equal(events.filter(e=>e.modules?.softwareLaunch?.state==='requested').length,fault==='lost'?1:0,'panel refresh '+fault);
   if(fault==='changed-result')assert.equal(q.settings.extensions.bootModesStartupResult.modules.display.detail,'other-result');
  }finally{window.removeEventListener('boot-mode:changed',receive);a.boot.cancelBootModeLaunches();}
 }
 for(const fault of ['before','after','changed','persistent']){
  const a=await linkedSteamFixture(),q=a.ports,done=linkedAppReceipt(a);
  const delay='快捷应用：将在 1 秒后启动';
  let attempts=0;
  try{
   q.settings.extensions.bootModes.global.softwareLaunch.delay=1;
   await a.boot.restoreSelectedBootMode();
   q.hooks[fault==='after'?'scopedInputReceiptAfterCommit':'settingsWrite']=draft=>{
    if(draft.extensions.bootModesStartupResult?.modules?.softwareLaunch?.detail!==delay)return;
    if(++attempts===1||fault==='persistent'){
     if(fault==='changed')q.settings.extensions.bootModesStartupResult.modules.display={state:'active',detail:'other-owner'};
     throw Error('fixture:delay-write-'+fault);
    }
   };
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await a.boot.loadBootModes();
   assert.equal(attempts,['before','persistent'].includes(fault)?2:1,fault);
   if(fault==='changed'||fault==='persistent'){
    await new Promise(resolve=>setTimeout(resolve,1100));
    await a.boot.loadBootModes();
    assert.equal(q.calls.filter(c=>c.op==='app.launch').length,0);
    if(fault==='changed')assert.equal(q.settings.extensions.bootModesStartupResult.modules.display.detail,'other-owner');
   }else{
    await waitSignal(done.promise,'delay transition '+fault);
    assert.equal(q.calls.filter(c=>c.op==='app.launch').length,1);
    assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'requested');
   }
  }finally{done.stop();a.boot.cancelBootModeLaunches();}
 }
 for(const connectedAtStartup of [false,true]){
  const a=await linkedSteamFixture(),q=a.ports,done=linkedAppReceipt(a);
  const result=()=>q.settings.extensions.bootModesStartupResult;
  const launches=()=>q.calls.filter(c=>c.op==='app.launch').length;
  try{
   q.settings.extensions.bootModes.global.softwareLaunch.delay=1;
   if(connectedAtStartup)q.state.steamUi=structuredClone(readyLinkedSteam);
   await a.boot.restoreSelectedBootMode();
   if(!connectedAtStartup){
    assert(result().pending.includes('快捷应用：等待 Steam 连接'));
    q.state.steamUi=structuredClone(readyLinkedSteam);
    await q.emitMemoryIpc('steam.uiStateChanged',{});
   }
   assert.equal(launches(),0);
   assert(!result().pending.includes('快捷应用：等待 Steam 连接'),'connected Steam still reported as disconnected');
   assert(result().pending.includes('快捷应用：将在 1 秒后启动'));
   assert.equal(result().modules.softwareLaunch.detail,'快捷应用：将在 1 秒后启动');
   assert.equal(q.ipcListenerCount('steam.uiStateChanged'),0);
   await waitSignal(done.promise,'delayed Steam application');
   assert.equal(launches(),1);
   assert.equal(result().modules.softwareLaunch.state,'requested');
   assert(!result().pending.some(v=>v.startsWith('快捷应用：')));
  }finally{done.stop();a.boot.cancelBootModeLaunches();}
 }
 for(const retire of [false,true]){
  const a=await linkedSteamFixture(),q=a.ports,done=linkedAppReceipt(a);
  let enter,release;
  const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r);
  const launches=()=>q.calls.filter(c=>c.op==='app.launch').length;
  try{
   q.settings.extensions.bootModes.global.softwareLaunch.delay=1;
   await a.boot.restoreSelectedBootMode();
   q.hooks.scopedInputReceiptAfterCommit=async draft=>{
    if(draft.extensions.bootModesStartupResult.modules.softwareLaunch.detail==='快捷应用：将在 1 秒后启动'){
     enter();await held;
    }
   };
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await waitSignal(entered,'Steam delay receipt entered');
   await new Promise(resolve=>setTimeout(resolve,1100));
   assert.equal(launches(),0,'timer raced the unfinished delay receipt');
   if(retire){
    q.state.powerLifecycle={...q.defaultReceiptPower,phase:'suspended',generation:3,suspendSerial:1,observedNotificationSequence:1,publicationRevision:2,hardwareWritesAllowed:false};
    await q.emitMemoryIpc('power.lifecycleChanged',q.state.powerLifecycle);
   }
   release();
   if(!retire)await waitSignal(done.promise,'Steam launch after the held receipt');
   await a.boot.loadBootModes();
   assert.equal(launches(),retire?0:1);
   if(!retire)assert.equal(q.settings.extensions.bootModesStartupResult.modules.softwareLaunch.state,'requested');
  }finally{release();done.stop();a.boot.cancelBootModeLaunches();}
 }
 for(const mode of ['current','republished-before-steam','republished-after-save']){
  const a=await linkedSteamFixture(),q=a.ports,events=[];
  const receive=event=>events.push(event.detail),rev=q.defaultReceiptPower.publicationRevision;
  let current=true,successfulWrites=0;
  const power={wire:{powerScope:[2,0,0],powerPublicationRevision:rev},current:()=>current};
  const republish=async()=>{
   current=false;
   q.state.powerLifecycle={...q.defaultReceiptPower,publicationRevision:rev+1};
   await q.emitMemoryIpc('power.lifecycleChanged',q.state.powerLifecycle);
  };
  try{
   await a.boot.restoreSelectedBootMode(power);
   assert(q.settings.extensions.bootModesStartupResult.pending.some(row=>row.includes('等待 Steam')));
   window.addEventListener('boot-mode:changed',receive);
   q.hooks.scopedInputReceiptAfterCommit=async(draft,permit)=>{
    assert.equal(draft.extensions.bootModesStartupResult.modules.softwareLaunch.state,'requested');
    assert.equal(permit.wire,power.wire);successfulWrites++;
    if(mode==='republished-after-save')await republish();
   };
   if(mode==='republished-before-steam')await republish();
   q.state.steamUi=structuredClone(readyLinkedSteam);
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   await q.emitMemoryIpc('steam.uiStateChanged',{});
   const expected=Number(mode!=='republished-before-steam');
   assert.equal(q.calls.filter(row=>row.op==='app.launch').length,expected,mode);
   assert.equal(successfulWrites,expected,mode);
   assert.equal(events.length,Number(mode==='current'),mode);
   assert.equal(q.ipcListenerCount('steam.uiStateChanged'),0,mode);
   rows.push({mode,launchRequests:expected,resultCommits:successfulWrites,events:events.length});
  }finally{window.removeEventListener('boot-mode:changed',receive);a.boot.cancelBootModeLaunches();}
 }
 return rows;
});
await test('Steam connected during the first stopped snapshot is not lost between observation and subscription',async()=>{
 const a=await linkedSteamFixture(),done=linkedAppReceipt(a);let reads=0;a.ports.steamUi.read=async()=>{const before=structuredClone(a.ports.state.steamUi);if(++reads===1){a.ports.state.steamUi=structuredClone(readyLinkedSteam);await a.ports.emitMemoryIpc('steam.uiStateChanged',{});return before;}return structuredClone(a.ports.state.steamUi);};
 try{await a.boot.restoreSelectedBootMode();await waitSignal(done.promise,'in-flight Steam connected handoff');assert.equal(reads,2);assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),0);await confirmInputReceipt(a);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'applied');assert.deepEqual(a.ports.settings.extensions.bootModesStartupResult.pending,[]);assert(!a.ports.settings.extensions.bootModesStartupResult.pending.some(value=>value.includes('等待 Steam')));const events=a.ports.ipcEvents;assert(events.findIndex(e=>e.op==='subscribe'&&e.event==='steam.uiStateChanged')<events.findIndex(e=>e.op==='emit'&&e.event==='steam.uiStateChanged'));return {connectedEventNotLost:true,reads,appLaunches:1,listenerRemoved:true};}finally{done.stop();a.boot.cancelBootModeLaunches();}
});
await test('a newer Steam event during a queued read gets one follow-up instead of being discarded as busy',async()=>{
 const a=await linkedSteamFixture(),done=linkedAppReceipt(a);let reads=0,enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);a.ports.steamUi.read=async()=>{const before=structuredClone(a.ports.state.steamUi);if(++reads===2){enter();await held;return before;}return before;};
 try{await a.boot.restoreSelectedBootMode();assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);const firstEvent=a.ports.emitMemoryIpc('steam.uiStateChanged',{});await waitSignal(entered,'held Steam event observation');a.ports.state.steamUi=structuredClone(readyLinkedSteam);await a.ports.emitMemoryIpc('steam.uiStateChanged',{});release();await firstEvent;await waitSignal(done.promise,'latched Steam event follow-up');assert.equal(reads,3);assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),0);return {initialStoppedRead:1,heldRead:1,followUpReads:1,appLaunches:1};}finally{release();done.stop();a.boot.cancelBootModeLaunches();}
});
await test('Steam process existence without a confirmed instance remains pending until connection identity is available',async()=>{
 const a=await linkedSteamFixture(),done=linkedAppReceipt(a);a.ports.state.steamUi={known:true,running:true,mode:'unknown',pid:0,birth:'0',reason:'legacy-running-only'};
 try{await a.boot.restoreSelectedBootMode();assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);assert(a.ports.settings.extensions.bootModesStartupResult.pending.some(value=>value.includes('等待 Steam')));a.ports.state.steamUi=structuredClone(readyLinkedSteam);await a.ports.emitMemoryIpc('steam.uiStateChanged',{});await waitSignal(done.promise,'confirmed Steam instance');assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);return {processOnlyDoesNotLaunch:true,confirmedInstanceLaunchesOnce:true};}finally{done.stop();a.boot.cancelBootModeLaunches();}
});
await test('a retired connected Steam reply cannot dispatch a linked app',async()=>{
 const a=await linkedSteamFixture(),done=linkedAppReceipt(a);
 const stopped=structuredClone(a.ports.state.steamUi);
 let reads=0,enter,release;
 const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);
 a.ports.steamUi.read=async()=>{
  const state=structuredClone(a.ports.state.steamUi);
  if(++reads===2){enter();await held;}
  return state;
 };
 try{
  await a.boot.restoreSelectedBootMode();
  a.ports.state.steamUi=structuredClone(readyLinkedSteam);
  const observing=a.ports.emitMemoryIpc('steam.uiStateChanged',{});
  await waitSignal(entered,'held connected Steam reply');
  a.ports.state.steamUi=stopped;
  await a.ports.emitMemoryIpc('steam.uiStateChanged',{});
  release();await observing;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0,'retired connected reply triggered launch');
  assert.equal(reads,3,'the latest notification must receive exactly one fresh read');
  assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),1);
  assert(a.ports.settings.extensions.bootModesStartupResult.pending.some(value=>value.includes('等待 Steam')));
  a.ports.state.steamUi={...readyLinkedSteam,pid:4322,birth:'12346'};
  await a.ports.emitMemoryIpc('steam.uiStateChanged',{});
  await waitSignal(done.promise,'replacement Steam instance');
  assert.equal(reads,4);
  assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);
  assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),0);
  return {retiredReplyLaunches:0,followUpReads:1,replacementLaunches:1,listenerRemoved:true};
 }finally{release();done.stop();a.boot.cancelBootModeLaunches();}
});
await test('two hundred Steam events coalesce behind one in-flight read and leave no listener or read loop after launch',async()=>{
 const a=await linkedSteamFixture(),done=linkedAppReceipt(a);let reads=0,enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);a.ports.steamUi.read=async()=>{const before=structuredClone(a.ports.state.steamUi);if(++reads===1){enter();await held;return before;}return before;};
 try{const startup=a.boot.restoreSelectedBootMode();await waitSignal(entered,'initial Steam read');a.ports.state.steamUi=structuredClone(readyLinkedSteam);await Promise.all(Array.from({length:200},()=>a.ports.emitMemoryIpc('steam.uiStateChanged',{})));assert.equal(reads,1);release();await startup;await waitSignal(done.promise,'Steam event burst completion');assert.equal(reads,2);assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),0);const count=a.ports.calls.length;await a.ports.emitMemoryIpc('steam.uiStateChanged',{});await a.ports.emitMemoryIpc('steam.uiStateChanged',{});assert.equal(reads,2);assert.equal(a.ports.calls.length,count);return {events:200,reads:2,appLaunches:1,automaticPolling:false,listenersAfterLaunch:0};}finally{release();done.stop();a.boot.cancelBootModeLaunches();}
});
await test('cancelling a held Steam handoff retires its listener and makes the late connected reply inert',async()=>{
 const a=await linkedSteamFixture();let reads=0,enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);a.ports.steamUi.read=async()=>{if(++reads===2){enter();await held;}return structuredClone(a.ports.state.steamUi);};
 try{await a.boot.restoreSelectedBootMode();const pendingEvent=a.ports.emitMemoryIpc('steam.uiStateChanged',{});await waitSignal(entered,'held Steam handoff');a.boot.cancelBootModeLaunches();assert.equal(a.ports.ipcListenerCount('steam.uiStateChanged'),0);a.ports.state.steamUi=structuredClone(readyLinkedSteam);release();await pendingEvent;await a.ports.emitMemoryIpc('steam.uiStateChanged',{});await new Promise(resolve=>setImmediate(resolve));assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);assert.equal(reads,2);return {cancelledListener:true,lateLaunches:0,lateReads:0};}finally{release();a.boot.cancelBootModeLaunches();}
});
await test('Steam read failure leaves a pending receipt and a later real event can recover without automatic retries',async()=>{
 const a=await linkedSteamFixture(),done=linkedAppReceipt(a);let reads=0;a.ports.steamUi.read=async()=>{if(++reads===1)throw Error('fixture disconnected');return structuredClone(a.ports.state.steamUi);};
 try{await a.boot.restoreSelectedBootMode();assert.equal(reads,1);assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,0);assert.equal(a.ports.settings.extensions.bootModesStartupResult.status,'partial');a.ports.state.steamUi=structuredClone(readyLinkedSteam);await a.ports.emitMemoryIpc('steam.uiStateChanged',{});await waitSignal(done.promise,'Steam retry after a new event');assert.equal(reads,2);assert.equal(a.ports.calls.filter(c=>c.op==='app.launch').length,1);return {automaticRetries:0,newEventRecovered:true,appLaunches:1};}finally{done.stop();a.boot.cancelBootModeLaunches();}
});
await test('starting a failed new transaction cancels previously scheduled applications',async ready=>{
 await ready();
 const doc=await fresh();doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay:1};stored(doc);const first=await startMode('steam',doc);assert(first.receipt.pending.some(v=>v.includes('1')));const next=first.document;next.scenes.xbox.overrides.input={...structuredClone(next.global.input),persona:'dualsense-edge',mouse:'off'};p.faults['input.stale']=1;await assert.rejects(startMode('xbox',next));await new Promise(resolve=>setTimeout(resolve,1100));assert(!opNames().includes('app.launch'));b.cancelBootModeLaunches();
});
await test('first global template save preserves edits on reopen and leaves devices unchanged until reboot',async()=>{
 const opening=await b.loadBootModes({editorOnly:true}),doc=opening.document,before=structuredClone(doc.activeSnapshot);doc.global.performance.controls.ac.tdpCeiling=47;const saved=await b.saveBootModes(doc,doc.revision,opening.initialSource);const reopened=await b.loadBootModes();assert.equal(reopened.document.global.performance.controls.ac.tdpCeiling,47,'Reopening a first saved draft erased the unapplied edit');assert.deepEqual(saved.activeSnapshot,before,'Saving a first draft must preserve the observed active snapshot');assert.equal(p.settings.performanceSchedule.controls.ac.tdpCeiling,30);assert(!opNames().includes('performance.restore'));
});
await test('existing global template save is retained on reopen without startup application',async()=>{
 const doc=await fresh();stored(doc);doc.global.performance.controls.ac.tdpCeiling=49;await b.saveBootModes(doc);const reopened=await b.loadBootModes();assert.equal(reopened.document.global.performance.controls.ac.tdpCeiling,49);assert.equal(reopened.document.activeSnapshot.performance.controls.ac.tdpCeiling,30);assert.equal(p.settings.performanceSchedule.controls.ac.tdpCeiling,30);
});
await test('unsupported requested charge preset survives save, skipped Apply, and reopen',async()=>{
 const doc=await fresh();stored(doc);doc.global.charge={enabled:true,limit:73};const saved=await b.saveBootModes(doc);const {document:applied,receipt}=await startMode('global',saved);assert.equal(receipt.modules.charge.state,'unchanged');assert(!opNames().includes('charge.set'));assert.equal(applied.activeSnapshot.charge.enabled,false);assert.equal(applied.activeSnapshot.charge.limit,100);const reopened=await b.loadBootModes();assert.deepEqual(reopened.document.global.charge,{enabled:true,limit:73});
});
await test('ordinary-page edit remains runtime-only even when the last applied preset matched the baseline',async()=>{
 const doc=await fresh();stored(doc);p.settings.performanceSchedule.controls.ac.tdpCeiling=36;const reopened=await b.loadBootModes();assert.equal(reopened.document.global.performance.controls.ac.tdpCeiling,30);assert.equal(reopened.document.activeSnapshot.performance.controls.ac.tdpCeiling,30);assert.equal(p.settings.performanceSchedule.controls.ac.tdpCeiling,36);assert(!Object.hasOwn(reopened.document.scenes.steam.overrides,'performance'));assert.equal(p.calls.length,0);
});
await test('save cannot replace the active snapshot with edited draft values',async()=>{
 const doc=await fresh();stored(doc);const active=structuredClone(doc.activeSnapshot);doc.activeSnapshot.performance.controls.ac.tdpCeiling=99;doc.global.performance.controls.ac.tdpCeiling=44;const saved=await b.saveBootModes(doc);assert.deepEqual(saved.activeSnapshot,active);assert.equal(saved.global.performance.controls.ac.tdpCeiling,44);
});
await test('new Windows boots retry only the previous unconfirmed monitor output without repeating a saved edit',async()=>{
 const defaults=(await b.loadBootModes({editorOnly:true})).baseline.monitor.preferences;
 const rows=[];
 for(const enabled of [true,false]){
  const first=await runtimeBundle(out),q=first.ports;
  const prior={...defaults,output:'ymcc',enabled:!enabled};
  q.state.monitor=structuredClone(prior);q.settings.rtss.monitorOutput=structuredClone(prior);
  const doc=first.model.createBootModeDocument(await first.boot.captureBootModeSnapshot());
  doc.bootEnabled=true;doc.boot='steam';doc.global.monitor.preferences={...prior,enabled};
  q.settings.extensions.bootModes=structuredClone(doc);q.faults['monitor.pending']=1;
  await first.boot.restoreSelectedBootMode();
  const pending=structuredClone(q.settings),requested=pending.extensions.bootModesStartupResult.modules.monitor.requested;
  assert.equal(pending.extensions.bootModesStartupResult.modules.monitor.state,'waiting');
  assert.equal(pending.extensions.bootModes.activeSnapshot.monitor.preferences.enabled,!enabled);
  const stop=first.boot.observeBootModeRuntimeReceipts();
  try{await q.emitMonitorOutputApplied(requested,{ok:true,applied:enabled?'ymcc':'off'});}finally{stop();}
  assert.equal(q.settings.extensions.bootModesStartupResult.modules.monitor.state,enabled?'active':'disabled');
  for(const edge of ['same-boot','late-ack','changed','pending-again','retry']){
   const next=await runtimeBundle(out),port=next.ports;
   Object.assign(port.settings,structuredClone(edge==='late-ack'?q.settings:pending));
   if(edge==='changed'){
    port.settings.rtss.monitorOutput.enabled=!enabled;
    port.settings.extensions.bootModes.global.monitor.preferences.enabled=!enabled;
    port.settings.extensions.bootModes.revision++;
   }
   port.state.monitor=structuredClone(port.settings.rtss.monitorOutput);
   if(edge!=='same-boot'){
    port.settings.input.startupObservedBoot='fixture-windows-boot-2';
    port.hooks.bootIdentity=async()=>port.settings.input.startupObservedBoot;
   }
   if(edge==='pending-again')port.faults['monitor.pending']=1;
   await next.boot.restoreSelectedBootMode();
   const retry=edge==='pending-again'||edge==='retry';
   const applied=port.calls.filter(r=>r.op==='monitor.apply');
   assert.equal(applied.length,Number(retry),edge+' unexpected monitor dispatches');
   assert.equal(port.calls.filter(r=>r.op==='monitor.save').length,0,edge+' repeated a durable monitor preference write');
   if(retry){
    assert.deepEqual(applied[0].value,requested);
    assert.equal(port.settings.extensions.bootModesStartupResult.modules.monitor.state,edge==='pending-again'?'waiting':enabled?'active':'disabled');
    assert.equal(port.settings.extensions.bootModes.activeSnapshot.monitor.preferences.enabled,edge==='pending-again'?!enabled:enabled);
   }
   rows.push({edge,enabled,dispatches:applied.length});
   next.boot.cancelBootModeDeferredMouse();next.boot.cancelBootModeLaunches();
  }
  first.boot.cancelBootModeDeferredMouse();first.boot.cancelBootModeLaunches();
 }
 return rows;
});
await test('successful optional module records active snapshot; pending acknowledgement retains old active state',async()=>{
 const defaults=(await b.loadBootModes({editorOnly:true})).baseline.monitor.preferences;
 const rows=[];
 for(const id of m.BOOT_MODE_IDS)for(const enabled of [true,false]){
  p.reset();
  const prior={...defaults,output:'ymcc',enabled:!enabled};
  p.state.monitor=structuredClone(prior);p.settings.rtss.monitorOutput=structuredClone(prior);
  let doc=await fresh();
  const target={preferences:{...prior,enabled}};
  if(id==='global')doc.global.monitor=target;
  else doc.scenes[id].overrides.monitor=target;
  stored(doc);p.faults['monitor.pending']=2;
  for(const attempt of [1,2,3]){
   const result=await startMode(id,doc);
   doc=result.document;
   assert.equal(p.calls.filter(c=>c.op==='monitor.apply').length,attempt,id+' output attempts');
   assert.equal(p.settings.rtss.monitorOutput.enabled,enabled);
   assert.equal(result.receipt.modules.monitor.state,attempt<3?'waiting':enabled?'active':'disabled');
   assert.equal(doc.activeSnapshot.monitor.preferences.enabled,attempt<3?!enabled:enabled);
   assert.deepEqual(p.settings.extensions.bootModes.activeSnapshot.monitor,doc.activeSnapshot.monitor);
  }
  await startMode(id,doc);
  assert.equal(p.calls.filter(c=>c.op==='monitor.apply').length,3,'already confirmed target was replayed');
  rows.push({id,enabled,attempts:3});
 }
 return rows;
});
await test('transient auto-OFF is replaced by explicit OFF policy without restarting a mouse owner',async()=>{
 p.state.mouse.on=false;p.state.mouse.mode='auto';const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),mouse:'off'};stored(doc);await startMode('steam',doc);assert.equal(p.state.mouse.mode,'off');assert.equal(p.state.mouse.on,false);assert.deepEqual(p.calls.filter(c=>c.op==='mouse.enable').map(c=>c.value),[false]);
});
await test('capture routes a global SteamDeck persona to Steam even though native mapping state is explicitly unknown',async()=>{
 p.settings.input.outputTarget.persona='steamdeck';const snapshot=await baseline(),actual=await p.getMouseModeState();assert.equal(actual.provider,'steam');assert.equal(actual.on,false);assert.equal(actual.stateKnown,false);assert.equal(snapshot.input.mouse,'steamdeck');assert.equal(snapshot.input.persona,'steamdeck');
});
await test('capture of a non-Steam global persona under a SteamDeck game override uses saved native mouse policy and backend without editing that override',async()=>{
 p.settings.input.gameOverride={sessionId:'game-owner',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:false},sentinel:'native-owner'};
 const overlay=structuredClone(p.settings.input.gameOverride);p.settings.gamepad.mouseBackend='gamebar';p.state.mouse.backend='gamebar';
 for(const [policy,choice] of [['on','ymcc'],['auto','auto'],['off','off']]){
  p.settings.gamepad.mouseMode=policy;p.state.mouse.mode=policy;
  const snapshot=await baseline();assert.equal(snapshot.input.persona,'elite');assert.equal(snapshot.input.mouse,choice);assert.equal(snapshot.input.mousePolicy,policy);assert.equal(snapshot.input.mouseBackend,'ymcc');
 }
 assert.equal(p.settings.gamepad.mouseBackend,'gamebar');assert.deepEqual(p.settings.input.gameOverride,overlay);assert(!p.calls.some(c=>c.op.startsWith('mouse.')));
});
await test('unknown mouse state with allowed or unspecified provider gate still rejects mode entry',async()=>{
 for(const allowed of [true,undefined]){p.reset();const doc=await fresh();doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'steamdeck',mouse:'steamdeck'};stored(doc);p.state.mouse.stateKnown=false;p.state.mouse.controlAllowed=allowed;p.state.mouse.on=false;p.state.mouse.mode='off';await assert.rejects(startMode('steam',doc));assert.equal(p.settings.extensions.bootModes.current,'global');}
});
await test('legacy hibernation fields are ignored even on a device without S4',async()=>{
 const doc=await fresh();p.state.hibernate.supported=false;doc.scenes.steam.overrides.sleep={hibernate:true,hibernateSize:80,timeouts:{acHibernate:10,dcHibernate:20}};stored(doc);const {receipt}=await startMode('steam',doc);assert(!receipt.skipped.some(v=>v.includes('S4')));assert(!opNames().includes('hibernate.set'));assert(!opNames().includes('hibernate.size'));assert(!p.calls.some(c=>c.op==='sleep.timeout'&&c.value.kind==='hibernate'));
});
for(const boundary of ['startup','scene entry'])for(const terminal of ['disable','close'])await test('retired fan scene cannot undo common '+terminal+' at '+boundary,async()=>{
 const doc=await fresh();doc.scenes.steam.overrides.fan={enabled:true,preset:'soft'};stored(doc);
 if(boundary==='startup')await p.fanHostLifecycle[terminal]();
 else {let once=false;p.hooks.chargeRead=async()=>{if(!once){once=true;await p.fanHostLifecycle[terminal]();p.calls.length=0;}};}
 const before=structuredClone(p.settings.fan);p.calls.length=0;
 const result=await startMode('steam',doc);assert.equal(p.state.fanIntent,false);assert(!p.calls.some(c=>c.op.startsWith('fan.')));
 assert.equal(result.receipt.modules.fan,undefined);assert.deepEqual(p.settings.fan,before);
});
await test('retired fan OFF cannot close a newer common ON',async()=>{
 p.state.fanIntent=true;const doc=await fresh();doc.scenes.steam.overrides.fan={enabled:false,preset:'soft'};stored(doc);
 await p.fanHostLifecycle.applyPreset('aggressive',[{tempC:0,dutyPercent:100},{tempC:100,dutyPercent:100}]);p.calls.length=0;
 await startMode('steam',doc);assert(!p.calls.some(c=>c.op.startsWith('fan.')));assert.equal(p.state.fanIntent,true);
});
await test('retired fan scenes preserve the complete common custom curve table',async()=>{
 const original={soft:[{tempC:0,dutyPercent:0},{tempC:100,dutyPercent:70}],balanced:[{tempC:0,dutyPercent:0},{tempC:100,dutyPercent:90}],aggressive:[{tempC:0,dutyPercent:0},{tempC:100,dutyPercent:100}]};
 p.settings.fan={preset:'balanced',nodes:structuredClone(original.balanced),presetCurves:structuredClone(original),userMetadata:{keep:'custom-owner-setting'}};
 const doc=await fresh();assert.equal(doc.global.fan,undefined);
 const stale=[{tempC:0,dutyPercent:0},{tempC:100,dutyPercent:12}];doc.scenes.steam.overrides.fan={enabled:true,preset:'soft',settings:{nodes:stale,presetCurves:{soft:stale}}};stored(doc);
 p.settings.fan.presetCurves.soft=[{tempC:0,dutyPercent:5},{tempC:53,dutyPercent:27},{tempC:100,dutyPercent:73}];const expected=structuredClone(p.settings.fan);
 const {document:saved,receipt}=await startMode('steam',doc);assert.equal(receipt.modules.fan,undefined);assert(!p.calls.some(c=>c.op.startsWith('fan.')));assert.deepEqual(p.settings.fan,expected);
 await startMode('global',saved);assert.deepEqual(p.settings.fan,expected);assert.equal(p.state.fanIntent,false);
 return {customCurveTablePreserved:true,retiredPresetNotApplied:true};
});
await test('mode switching cannot replace global native shortcut flags or resurrect retired mode rules',async()=>{
 const doc=await fresh(),defaults=shortcuts.NATIVE_DEFAULT_SHORTCUTS;
 Object.assign(p.settings.gamepad,Object.fromEntries(defaults.map((v,i)=>[v.defaultKey,i%2===0])));
 const flags=structuredClone(p.settings.gamepad);for(const id of ['xbox','steam','xbox-steam'])doc.scenes[id].overrides.controller={rules:defaults.map(v=>({...v,enabled:true}))};stored(doc);
 let current=doc;for(const mode of ['xbox-steam','global','steam','xbox','global']){current=(await startMode(mode,current)).document;assert.deepEqual(p.settings.gamepad,flags);assert.equal(p.settings.input.bootModeShortcuts,null);assert(!opNames().includes('summon.set'));}
});

await test('new boot selection preserves common desktop startup and retires JoyXoff Run without changing current input',async ready=>{
 await ready();
 const doc=await fresh();stored(doc);p.state.legacyDesktop=true;p.state.joyStartup='"C:\\SOFT\\Joyxoff\\Joyxoff.exe"';const input=JSON.stringify(p.settings.input),mouse=structuredClone(p.state.mouse);const next=await b.chooseBootMode('xbox',doc,true);
 assert.equal(next.boot,'xbox');assert.equal(next.current,'global');assert.equal(p.state.legacyDesktop,true);assert.equal(p.state.joyStartup,null);assert.equal(JSON.stringify(p.settings.input),input);assert.deepEqual(p.state.mouse,mouse);assert(!opNames().some(name=>name.startsWith('mouse.')));assert(!opNames().includes('app.launch'));assert(!opNames().includes('steam.launch'));
});
await test('retired startup cleanup failures remain visible while preserving the requested boot mode',async()=>{
 const doc=await fresh();stored(doc);p.state.legacyDesktop=true;p.state.joyStartup='C:\\SOFT\\Joyxoff\\Joyxoff.exe';p.faults['joy.startup']=1;const next=await b.chooseBootMode('steam',doc,true);
 assert.equal(next.boot,'steam');assert.equal(next.current,'global');assert.equal(next.bootEnabled,true);assert(!next.bootNotice.includes('旧桌面启动入口'));assert.match(next.bootNotice,/旧模拟鼠标开机入口/);assert.equal(p.settings.extensions.bootModes.bootNotice,next.bootNotice);assert.equal(p.state.legacyDesktop,true);assert(p.state.joyStartup);assert(!opNames().includes('steam.launch'));
});
await test('legacy startup cleanup preserves a foreign application stored under the old Run value name',async()=>{
 const doc=await fresh();stored(doc);p.state.joyStartup='C:\\Tools\\DifferentSoftware.exe';const before=p.state.joyStartup;await b.chooseBootMode('global',doc,false);assert.equal(p.state.joyStartup,before);assert(!opNames().includes('joy.startup'));assert(changes().every(startupOnly));
});
await test('native guard and shortcut-cache fixture contracts remain anchored to the actual native and bridge API sources',async()=>{
 const native=fs.readFileSync(path.join(import.meta.dirname,'../native/main.cpp'),'utf8');const body=name=>{const start=native.indexOf(name);assert(start>=0,'Missing native API '+name);const end=native.indexOf('\n}',start);assert(end>start);return native.slice(start,end);};const guard=body('static bool mouseModeSteamDeckBlocked() {');assert(guard.includes('ymSettingsSectionView("input")'));assert(guard.includes('g_inputShortcutRuntime.steamDeckTargetEnabled(*input, gameInputOwnerSession())'));assert(guard.includes('g_inputHostBuildPersona == "steamdeck"'));assert(guard.includes('g_inputHostBoundPersona == "steamdeck"'));const receipt=body('static json mouseModeSteamDeckState(bool operation) {');for(const token of ['{"ok", !operation}','{"provider", "steam"}','{"on", false}','{"stateKnown", false}','{"controlAllowed", false}','steamdeck_managed'])assert(receipt.includes(token),'Native Steam guard receipt changed: '+token);
 for(const name of ['static json mouseModeSetBackend(const std::string& requestedBackend','static json mousePolicySet(const std::string& mode'])assert(body(name).includes('mouseModeSteamDeckBlocked()'),'Native mutation guard changed: '+name);const summon=body('ipc_on("summon.set", [](const json& a) -> json {');for(const token of ['g_openKeyboard =','g_mouseToggle =','summonSave();','{"openKeyboard", g_openKeyboard}','{"mouseToggle", g_mouseToggle}'])assert(summon.includes(token),'Native shortcut owner contract changed: '+token);
 const steamContract=fs.readFileSync(path.join(import.meta.dirname,'../src/bridge/steamUi.ts'),'utf8');assert.match(steamContract,/subscribe\(handler:[^\n]+\n\s*return on(?:<[^>]+>)?\('steam\.uiStateChanged',/);const gameproc=fs.readFileSync(path.join(import.meta.dirname,'../src/bridge/gameproc.ts'),'utf8');for(const operation of ["'mouseMode.get'","'mouseMode.setBackend'","'mouseMode.set'","'mouseMode.setPolicy'"])assert(gameproc.includes(operation));const yeman=fs.readFileSync(path.join(import.meta.dirname,'../src/bridge/yeman.ts'),'utf8');assert(yeman.includes("'summon.syncShortcutRules'"));const ipc=fs.readFileSync(path.join(import.meta.dirname,'../src/bridge/ipc.ts'),'utf8');assert(ipc.includes('export function on<'));return {nativeContractInputs,actualNativeHash:report.sourceHashes['native/main.cpp'],behavioralMouseAndCacheTests:'executed below against actual bootModes.ts'};
});
await test('memory native mouse owner reproduces GET and forbidden mutation receipts for effective, bound and building SteamDeck personas',async()=>{
 const evidence=[];for(const gate of ['global','game-override','bound','building']){p.reset();if(gate==='global')p.settings.input.outputTarget.persona='steamdeck';if(gate==='game-override')p.settings.input.gameOverride={sessionId:'fixture-native-game',outputTarget:{persona:'steamdeck'}};if(gate==='bound')p.state.boundPersona='steamdeck';if(gate==='building')p.state.buildPersona='steamdeck';const before=structuredClone(p.settings),mouse=structuredClone(p.state.mouse),get=await p.getMouseModeState();assert.equal(get.ok,true);for(const receipt of [get,await p.setMouseBackend('gamebar'),await p.setMouseModeEnabled(true),await p.setMouseModeEnabled(false),await p.setMouseModePolicy('auto')]){assert.equal(receipt.provider,'steam');assert.equal(receipt.on,false);assert.equal(receipt.stateKnown,false);assert.equal(receipt.controlAllowed,false);assert.equal(receipt.reason,'steamdeck_managed');if(receipt!==get)assert.equal(receipt.ok,false);}assert.deepEqual(p.settings,before);assert.deepEqual(p.state.mouse,mouse);evidence.push({gate,get,allMutationsRejected:true});}return evidence;
});
const installActiveDeckOverlay=()=>{p.settings.gameProfiles['C:/games/do-not-edit.exe'].input.persona='steamdeck';p.settings.input.gameOverride={sessionId:'fixture-game-override',gamePath:'C:/games/do-not-edit.exe',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:false},sentinel:{preserve:true}};p.state.boundPersona='steamdeck';p.state.mouse.on=false;p.state.mouse.mode='off';p.settings.gamepad.mouseMode='off';};
const pendingMicrosoft=async(mode='steam',preset)=>{
 installActiveDeckOverlay();
 if(mode==='global')Object.assign(p.settings.gamepad,{mouseMode:'on',mouseBackend:'ymcc'});
 const doc=await fresh(),scope=mode==='global'?doc.global:doc.scenes[mode].overrides;
 scope.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};
 if(preset!==undefined)scope.input.desktopMousePreset=preset;
 stored(doc);const games=gameState(),overlay=structuredClone(p.settings.input.gameOverride),result=await startMode(mode,doc);await new Promise(resolve=>setImmediate(resolve));assert.equal(result.document.current,mode);assert.equal(p.settings.input.outputTarget.persona,'dualsense-edge');assert.deepEqual(p.settings.input.gameOverride,overlay,'Global CAS replaced the active game override');assert.equal(gameState(),games);assert(result.receipt.pending.some(value=>value.includes('鼠标')));assert(!result.receipt.applied.includes('模拟鼠标'));return {...result,games,overlay};
};
const removeOverlay=()=>{delete p.settings.input.gameOverride;p.state.boundPersona=null;p.state.buildPersona=null;p.state.mouse.stateKnown=true;p.state.mouse.controlAllowed=true;p.state.mouse.provider='ymcc';p.state.mouse.on=false;p.state.mouse.mode='off';};
const readyMouse={ok:true,provider:'ymcc',controlAllowed:true,stateKnown:true,on:false};
await test('deferred mouse reconnect respects retirement or replacement of the pending input snapshot',async()=>{
 const rows=[];
 for(const mode of ['xbox','steam','xbox-steam'])for(const kind of ['retired','replaced','confirmed','unchanged']){
  b.cancelBootModeDeferredMouse();p.reset();
  const result=await pendingMicrosoft(mode,2);
  const input=p.settings.extensions.bootModes.activeSnapshot.input;
  assert.deepEqual([input.mouse,input.desktopMousePreset],[null,2]);
  if(kind==='retired')delete input.desktopMousePreset;
  if(kind==='replaced')input.desktopMousePreset=3;
  if(kind==='confirmed')input.mouse='auto';
  removeOverlay();
  const before=structuredClone(p.settings),count=p.calls.length;
  await p.emitMemoryIpc('mouseMode.changed',readyMouse);
  await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);
  const calls=p.calls.slice(count);
  if(kind==='unchanged'){
   assert.equal(p.state.mouse.desktopMousePreset,2);
   assert.equal(calls.filter(c=>c.op==='mouse.policy').length,1);
   assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,'ymcc');
   assert(result.receipt.applied.includes('模拟鼠标'));
  }else{
   assert.deepEqual(calls,[],mode+' '+kind+' must not reapply the obsolete template');
   assert.deepEqual(p.settings,before);
   assert(!result.receipt.applied.includes('模拟鼠标'));
  }
  assert.equal(p.ipcListenerCount('mouseMode.changed'),0);
  assert.equal(p.ipcListenerCount('gamepad.mouse-toggle'),0);
  rows.push({mode,kind,writes:calls.map(c=>c.op)});
 }
 return rows;
});
for(const oldRead of [false,true])await test('deferred mouse resumes from public Ready'+(oldRead?' while old provider read is held':''),async()=>{
 if(!oldRead)for(const change of ['late-commit','lost-reply','lost-claim','unchanged','peer','claim','active','completed','apps','hud','input']){
  const a=await linkedSteamFixture(),q=a.ports,doc=q.settings.extensions.bootModes;
  try{
   q.state.boundPersona='steamdeck';
   Object.assign(q.state.mouse,{on:false,mode:'off'});
   q.settings.gamepad.mouseMode='off';
   doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'microsoft',outputTarget:{persona:'dualsense-edge'}};
   await a.boot.restoreSelectedBootMode();
   await a.boot.loadBootModes();
   const ext=q.settings.extensions,prior=ext.bootModesStartupResult;
   const waiting='模拟鼠标：预设已保存，等待提供程序连接';
   assert(prior.pending.includes(waiting),JSON.stringify(prior.pending));
   if(change==='claim')ext.bootModesClaimWriteId='other-claim';
   if(change==='active')delete ext.bootModesActiveBoot;
   if(change==='completed')prior.pending=prior.pending.filter(row=>row!==waiting);
   if(change==='peer'){
    prior.modules.softwareLaunch={state:'skipped',detail:'peer-cancelled'};
    prior.pending=prior.pending.filter(row=>!row.startsWith('快捷应用：'));
    prior.skipped.push('peer-cancelled');
   }
   const before=structuredClone(q.settings),count=q.calls.length;
   let commits=0;
   q.hooks.scopedInputReceiptAfterCommit=async(draft,permit)=>{
    if(draft.extensions.bootModes.activeSnapshot.input.mouse!=='ymcc')return;
    commits++;
    if(change==='lost-claim')q.settings.extensions.bootModesClaimWriteId='replaced-after-commit';
    if(change==='lost-reply'||change==='lost-claim')throw Error('fixture:lost-mouse-commit-reply');
    if(change!=='late-commit'||commits!==1)return;
    q.state.powerLifecycle={...q.defaultReceiptPower,publicationRevision:permit.wire.powerPublicationRevision+1};
    await q.emitMemoryIpc('power.lifecycleChanged',q.state.powerLifecycle);
   };
   q.state.boundPersona=null;
   await q.emitMemoryIpc('mouseMode.changed',readyMouse);
   await a.boot.loadBootModes();
   const valid=['late-commit','lost-reply','lost-claim','unchanged','peer','apps','hud','input'].includes(change);
   assert.equal(q.calls.slice(count).filter(row=>row.op==='mouse.backend').length,valid?1:0,change);
   if(!valid)assert.deepEqual(q.settings,before,change);
   else{
    const latest=q.settings.extensions.bootModesStartupResult;
    assert(latest.applied.includes('模拟鼠标'),change+' snapshot committed without its receipt');
    assert(!latest.pending.includes(waiting),change);
    assert.equal(commits,1,change+' split mouse commit');
    delete q.hooks.scopedInputReceiptAfterCommit;
    if(change==='lost-claim')assert.equal(q.settings.extensions.bootModesClaimWriteId,'replaced-after-commit');
    if(change==='late-commit'||change==='lost-reply'||change==='lost-claim'){
     await q.emitMemoryIpc('mouseMode.changed',readyMouse);
     await a.boot.loadBootModes();
     assert.equal(q.calls.slice(count).filter(row=>row.op==='mouse.backend').length,1,change+' replayed mouse');
     assert.deepEqual(q.settings.extensions.bootModesStartupResult,latest);
    }
    const expected=structuredClone(before.extensions.bootModes);
    expected.activeSnapshot.input.mouse='ymcc';
    assert.deepEqual(q.settings.extensions.bootModes,expected,'mouse acknowledgement must not migrate other modules');
    if(change!=='peer'){
     const snapshot=q.settings.extensions.bootModes.activeSnapshot;
     if(change==='apps')snapshot.softwareLaunch.paths=[];
     if(change==='hud')snapshot.monitor.preferences.ymccVisibility='game-focused';
     if(change==='input')snapshot.input.mouse='off';
     q.state.steamUi=structuredClone(readyLinkedSteam);
     for(let i=0;i<2;i++){
      await q.emitMemoryIpc('steam.uiStateChanged',{});
      await a.boot.loadBootModes();
     }
     assert.equal(q.calls.filter(row=>row.op==='app.launch').length,Number(change==='unchanged'||change==='lost-reply'),change+' Steam application count');
    }
    if(change==='peer'){
     assert.equal(latest.modules.softwareLaunch.detail,'peer-cancelled');
     assert(latest.skipped.includes('peer-cancelled'));
     assert(!latest.pending.some(row=>row.startsWith('快捷应用：')));
     q.state.steamUi=structuredClone(readyLinkedSteam);
     await q.emitMemoryIpc('steam.uiStateChanged',{});
     await a.boot.loadBootModes();
     assert.equal(q.calls.filter(row=>row.op==='app.launch').length,0,'cancelled app cannot be revived by mouse');
    }
   }
   assert.equal(q.ipcListenerCount('mouseMode.changed'),0);
  }finally{a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();}
 }
 await pendingMicrosoft();
 const ready={...p.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:3};
 const power=async value=>{p.state.powerLifecycle=value;await p.emitMemoryIpc('power.lifecycleChanged',value);};
 let release,oldAttempt;
 try{
  removeOverlay();
  if(oldRead){
   let entered;const reached=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve);
   p.hooks.mouseRead=()=>{delete p.hooks.mouseRead;entered();return held;};
   oldAttempt=p.emitMemoryIpc('mouseMode.changed',readyMouse);
   await waitSignal(reached,'old provider read');
  }
  await power({...ready,phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2});
  if(!oldRead)await p.emitMemoryIpc('mouseMode.changed',readyMouse);
  assert.equal(p.state.mouse.on,false,'no mouse write during public suspend');
  await power(ready);
  assert.equal(p.state.mouse.on,true,'public Ready must resume without another mouse event or the old reply');
  release?.();await oldAttempt;
  await power({...ready,publicationRevision:4});
  assert.equal(p.calls.filter(row=>row.op==='mouse.backend').length,1);
 }finally{release?.();await oldAttempt;delete p.hooks.mouseRead;}
});
await test('deferred mouse resumes from public Ready after the old backend write settles',async()=>{
 await pendingMicrosoft();removeOverlay();
 let entered,release;
 const reached=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve);
 p.hooks.mouseBackend=()=>{delete p.hooks.mouseBackend;entered();return held;};
 const attempt=p.emitMemoryIpc('mouseMode.changed',readyMouse);
 const ready={...p.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:3};
 const power=async value=>{p.state.powerLifecycle=value;await p.emitMemoryIpc('power.lifecycleChanged',value);};
 const starts=()=>p.calls.filter(row=>row.op==='mouse.enable'&&row.value===true||row.op==='mouse.policy'&&row.value==='on');
 try{
  await waitSignal(reached,'old backend write');
  await power({...ready,phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2});
  await power(ready);
  assert.equal(p.calls.filter(row=>row.op==='mouse.backend').length,1,'new write must wait for the old terminal result');
  assert.equal(starts().length,0);
  release();await attempt;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(p.state.mouse.on,true);
  assert.equal(p.calls.filter(row=>row.op==='mouse.backend').length,2,'public Ready preserves one new attempt');
  assert.equal(starts().length,1,'only the admitted attempt may enable the mouse');
 }finally{release();await attempt;delete p.hooks.mouseBackend;}
});
await test('deferred mouse retires a held backend attempt on same-scope Ready republication',async()=>{
 await pendingMicrosoft();removeOverlay();
 let entered,release;
 const reached=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve);
 p.hooks.mouseBackend=()=>{delete p.hooks.mouseBackend;entered();return held;};
 const attempt=p.emitMemoryIpc('mouseMode.changed',readyMouse);
 const backends=()=>p.calls.filter(row=>row.op==='mouse.backend');
 const starts=()=>p.calls.filter(row=>row.op==='mouse.enable'&&row.value===true||row.op==='mouse.policy'&&row.value==='on');
 try{
  await waitSignal(reached,'old backend write in same scope');
  const ready={...p.defaultReceiptPower,publicationRevision:p.defaultReceiptPower.publicationRevision+1};
  p.state.powerLifecycle=ready;await p.emitMemoryIpc('power.lifecycleChanged',ready);
  assert.equal(backends().length,1,'new write must wait for the old terminal result');
  assert.equal(starts().length,0);
  const reads=p.state.mouseReads;
  release();await attempt;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(backends().length,2,'same-scope Ready must start a fresh attempt');
  assert(p.state.mouseReads>reads,'fresh attempt must re-read mouse state');
  assert.equal(starts().length,1,'the retired attempt must not enable');
  assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,'ymcc');
 }finally{release();await attempt;delete p.hooks.mouseBackend;}
});
await test('deferred mouse waits for a new publication after a native power refusal',async()=>{
 const result=await pendingMicrosoft();removeOverlay();
 const revision=p.defaultReceiptPower.publicationRevision;
 const attempts=[];
 p.hooks.mouseBackend=(_owner,_backend,permit)=>{
  attempts.push(permit.wire.powerPublicationRevision);
  if(attempts.length===1)return {ok:false,reason:'power-transition'};
 };
 await p.emitMemoryIpc('mouseMode.changed',readyMouse);
 await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);
 assert.deepEqual(attempts,[revision]);assert.equal(p.state.mouse.on,false);
 assert(result.receipt.pending.some(value=>value.includes('等待提供程序')));
 p.state.powerLifecycle={...p.defaultReceiptPower,publicationRevision:revision+1};
 await p.emitMemoryIpc('power.lifecycleChanged',p.state.powerLifecycle);
 assert.deepEqual(attempts,[revision,revision+1]);assert.equal(p.state.mouse.on,true);
 assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,'ymcc');
});
await test('deferred mouse does not replay after a late snapshot acknowledgement',async()=>{
 const result=await pendingMicrosoft();removeOverlay();
 let revision;
 const events=[],listen=event=>events.push(event.detail);
 window.addEventListener('boot-mode:changed',listen);
 try{
  p.hooks.scopedInputReceiptAfterCommit=async(draft,permit)=>{
   if(draft.extensions.bootModes.activeSnapshot.input.mouse!=='ymcc')return;
   revision=permit.wire.powerPublicationRevision;
   p.state.powerLifecycle={...p.defaultReceiptPower,publicationRevision:revision+1};
   await p.emitMemoryIpc('power.lifecycleChanged',p.state.powerLifecycle);
   assert.equal(permit.current(),false);
  };
  await p.emitMemoryIpc('mouseMode.changed',readyMouse);
  assert.equal(revision,p.defaultReceiptPower.publicationRevision);
  assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,'ymcc');
  await p.emitMemoryIpc('power.lifecycleChanged',p.state.powerLifecycle);
  await p.emitMemoryIpc('mouseMode.changed',readyMouse);
  assert.equal(p.calls.filter(row=>row.op==='mouse.backend').length,1);
  assert.deepEqual(events,[]);assert(!result.receipt.applied.includes('模拟鼠标'));
  assert.equal(p.ipcListenerCount('mouseMode.changed'),0);
 }finally{window.removeEventListener('boot-mode:changed',listen);}
});
await test('deferred mouse does not replay after a late enable acknowledgement',async()=>{
 const result=await pendingMicrosoft();removeOverlay();
 let revision;
 p.hooks.mouseWrite=async(_owner,on,permit)=>{
  if(on!==true)return;
  revision=permit.wire.powerPublicationRevision;
  p.state.powerLifecycle={...p.defaultReceiptPower,publicationRevision:revision+1};
  await p.emitMemoryIpc('power.lifecycleChanged',p.state.powerLifecycle);
  assert.equal(permit.current(),false);
 };
 await p.emitMemoryIpc('mouseMode.changed',readyMouse);
 assert.equal(revision,p.defaultReceiptPower.publicationRevision);
 await p.emitMemoryIpc('mouseMode.changed',readyMouse);
 assert.equal(p.state.mouse.on,true);
 assert.equal(p.calls.filter(row=>row.op==='mouse.backend').length,1);
 assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,null);
 assert(!result.receipt.applied.includes('模拟鼠标'));
 assert.equal(p.ipcListenerCount('mouseMode.changed'),0);
});
await test('active game-profile SteamDeck delays global Microsoft mouse until native GET confirms the overlay and bound owner are gone, then applies exactly once',async()=>{
 if(process.argv.includes('--deferred-owner-boundary')){
  const observations=path.join(out,'deferred-owner-observations.jsonl');fs.closeSync(fs.openSync(observations,'wx'));const rows=[];
  for(const mode of m.BOOT_MODE_IDS)for(const stage of ['backend','commit'])for(const kind of ['revision','hash','mode','current']){
   b.cancelBootModeDeferredMouse();p.reset();const pending=await pendingMicrosoft(mode);removeOverlay();let boundary,at,context;
   const change=()=>{if(boundary)return;
    if(kind==='revision')p.settings.input.revision++;
    if(kind==='hash')p.settings.input.diagnostics={...(p.settings.input.diagnostics??{}),inputLoggingEnabled:true};
    if(kind==='mode'){p.settings.extensions.bootModes.revision+=5;p.settings.extensions.bootModes.boot=mode==='steam'?'xbox':'steam';}
    boundary=structuredClone(p.settings);at=p.calls.length;
   };
   p.hooks.mouseBackend=value=>{context=structuredClone(value);assert(context?.input,'deferred actual mouse request must carry native boot context');assert.equal(context.input.revision,p.settings.input.revision);if(stage==='backend')change();};
   if(stage==='commit')p.hooks.settingsWrite=draft=>{if(draft.extensions?.bootModes?.activeSnapshot?.input?.mouse==='ymcc')change();};
   try{await p.emitMemoryIpc('mouseMode.changed',readyMouse);}finally{delete p.hooks.mouseBackend;delete p.hooks.settingsWrite;}
   const actual={mode,stage,kind,boundary,after:structuredClone(p.settings),context,afterBoundaryCalls:structuredClone(p.calls.slice(at)),receipt:pending.receipt};fs.appendFileSync(observations,JSON.stringify(actual)+'\n');assert(boundary&&context);
   if(kind==='current'){assert.equal(p.state.mouse.on,true);assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,'ymcc');assert(pending.receipt.applied.includes('模拟鼠标'));}
   else{assert.deepEqual(p.settings.input,boundary.input);assert.deepEqual(p.settings.extensions,boundary.extensions,'expired deferred save must preserve new owner');assert(!actual.afterBoundaryCalls.some(row=>['mouse.enable','mouse.policy','mouse.backend','input.cas','settings.update'].includes(row.op)),'expired deferred request must not replay old work');assert(!pending.receipt.applied.includes('模拟鼠标'));}
   assert.equal(gameState(),pending.games);assert.equal(p.ipcListenerCount('mouseMode.changed'),0);assert.equal(p.ipcListenerCount('gamepad.mouse-toggle'),0);rows.push({mode,stage,kind,contextForwarded:true});b.cancelBootModeDeferredMouse();
  }return rows;
 }
 const events=[],listener=event=>events.push(structuredClone(event.detail));window.addEventListener('boot-mode:changed',listener);try{const result=await pendingMicrosoft(),initialPending=structuredClone(result.receipt.pending);assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,null,'Pending native handoff was marked as an applied mouse snapshot');assert.equal(p.calls.filter(c=>c.op==='input.cas').length,1);assert(!p.calls.some(c=>c.op==='mouse.backend'||c.op==='mouse.enable'&&c.value===true));const before=p.calls.length;await p.emitMemoryIpc('mouseMode.changed',readyMouse);assert(!p.calls.slice(before).some(c=>c.op.startsWith('mouse.')),'Event payload bypassed the actual GET Steam guard');delete p.settings.input.gameOverride;await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);assert(!p.calls.slice(before).some(c=>c.op.startsWith('mouse.')),'Still-bound SteamDeck owner was ignored');
 const bootBefore={revision:p.settings.extensions.bootModes.revision,boot:p.settings.extensions.bootModes.boot,enabled:p.settings.extensions.bootModes.bootEnabled};removeOverlay();await p.emitMemoryIpc('mouseMode.changed',readyMouse);assert.deepEqual({revision:p.settings.extensions.bootModes.revision,boot:p.settings.extensions.bootModes.boot,enabled:p.settings.extensions.bootModes.bootEnabled},bootBefore);assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,'ymcc');assert.equal(p.state.mouse.backend,'ymcc');assert.equal(p.state.mouse.on,true);assert.equal(p.state.mouse.provider,'ymcc');assert.equal(p.settings.input.outputTarget.persona,'dualsense-edge');assert.equal(gameState(),result.games);assert.equal(p.calls.filter(c=>c.op==='input.cas').length,1,'Reconnect rewrote the input or game owner');assert.equal(p.calls.filter(c=>c.op==='mouse.backend').length,1);assert.equal(p.calls.filter(c=>c.op==='mouse.enable'&&c.value===true||c.op==='mouse.policy'&&c.value==='on').length,1);
 const settled=p.calls.length,reads=p.state.mouseReads;await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);await p.emitMemoryIpc('mouseMode.changed',readyMouse);assert.equal(p.calls.length,settled,'Confirmed handoff was repeated');assert.equal(p.state.mouseReads,reads,'Confirmed handoff kept reading the native provider');const last=events.at(-1);assert.equal(last.mode,'steam');assert(last.applied.includes('模拟鼠标'));assert(!last.pending.some(value=>value.includes('模拟鼠标')));assert(!p.calls.slice(before).some(c=>c.op==='app.launch'||c.op==='steam.launch'||c.op.startsWith('startup.')));return {initialPending,confirmedReceipt:last,events:p.ipcEvents,overlayPreservedUntilNativeRemoval:true,gameProfilesUnchanged:true};}finally{window.removeEventListener('boot-mode:changed',listener);}
});
await test('saving a future mouse/persona draft and choosing a different next boot preserve the original startup deferred handoff',async()=>{
 const initial=await pendingMicrosoft(),draft=structuredClone(initial.document);draft.scenes.steam.overrides.input={...draft.scenes.steam.overrides.input,persona:'elite',mouse:'joyxoff',outputTarget:{...draft.scenes.steam.overrides.input.outputTarget,persona:'elite'}};const count=p.calls.length,saved=await b.saveBootModes(draft),selected=await b.chooseBootMode('xbox',saved,true);assert.equal(selected.current,'steam');assert.equal(selected.boot,'xbox');assert.equal(p.settings.input.outputTarget.persona,'dualsense-edge');assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.persona,'dualsense-edge');assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,null);assert(p.ipcListenerCount('mouseMode.changed')>0);assert(!p.calls.slice(count).some(c=>c.op==='input.cas'||c.op.startsWith('mouse.')),'Saving a future draft touched current input');const revision=selected.revision;removeOverlay();await p.emitMemoryIpc('mouseMode.changed',readyMouse);
 assert.equal(p.state.mouse.backend,'ymcc');assert.equal(p.state.mouse.on,true);assert.equal(p.settings.input.outputTarget.persona,'dualsense-edge');const stored=p.settings.extensions.bootModes;assert.equal(stored.current,'steam');assert.equal(stored.boot,'xbox');assert.equal(stored.bootEnabled,true);assert.equal(stored.revision,revision);assert.equal(stored.scenes.steam.overrides.input.persona,'elite');assert.equal(stored.scenes.steam.overrides.input.mouse,'joyxoff');assert.equal(stored.activeSnapshot.input.persona,'dualsense-edge');assert.equal(stored.activeSnapshot.input.mouse,'ymcc');assert.equal(p.calls.filter(c=>c.op==='mouse.backend').length,1);assert.equal(p.calls.find(c=>c.op==='mouse.backend').value,'ymcc');assert.equal(gameState(),initial.games);assert.equal(p.ipcListenerCount('mouseMode.changed'),0);assert.equal(p.ipcListenerCount('gamepad.mouse-toggle'),0);return {currentPersona:'dualsense-edge',currentMouse:'ymcc',savedFuturePersona:'elite',savedFutureMouse:'joyxoff',nextBoot:'xbox',revision,gameProfilesUnchanged:true};
});
await test('terminal deferred mouse failure preserves requested input and unknown applied snapshot across reopen, releases listeners and never retries on late events',async()=>{
 const result=await pendingMicrosoft(),before={revision:p.settings.extensions.bootModes.revision,current:p.settings.extensions.bootModes.current,boot:p.settings.extensions.bootModes.boot,enabled:p.settings.extensions.bootModes.bootEnabled};removeOverlay();p.faults['mouse.backend']=1;await p.emitMemoryIpc('mouseMode.changed',readyMouse);assert.equal(p.state.mouse.on,false);assert.equal(p.settings.extensions.bootModes.activeSnapshot.input.mouse,null);assert.equal(p.settings.extensions.bootModes.scenes.steam.overrides.input.mouse,'ymcc');assert.deepEqual({revision:p.settings.extensions.bootModes.revision,current:p.settings.extensions.bootModes.current,boot:p.settings.extensions.bootModes.boot,enabled:p.settings.extensions.bootModes.bootEnabled},before);assert.equal(p.ipcListenerCount('mouseMode.changed'),0);assert.equal(p.ipcListenerCount('gamepad.mouse-toggle'),0);const reopened=await b.loadBootModes();assert.equal(m.resolveBootMode(reopened.document,'steam').input.mouse,'ymcc');assert.equal(reopened.document.activeSnapshot.input.mouse,null);assert.equal(gameState(),result.games);assert(!result.receipt.applied.includes('模拟鼠标'));assert(result.receipt.pending.some(value=>value.includes('injected:mouse.backend')));const count=p.calls.length,reads=p.state.mouseReads;await p.emitMemoryIpc('mouseMode.changed',readyMouse);assert.equal(p.calls.length,count);assert.equal(p.state.mouseReads,reads);return {requestedMouse:'ymcc',activeMouse:null,terminalReceipt:result.receipt,lateRetryWrites:0};
});
await test('overlapping native mouse events serialize one provider read and one confirmed backend/start transaction',async()=>{
 const result=await pendingMicrosoft();removeOverlay();let release,entered;const waiting=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);p.hooks.mouseRead=async()=>{delete p.hooks.mouseRead;entered();await gate;};const count=p.calls.length,first=p.emitMemoryIpc('mouseMode.changed',readyMouse);let second,third;
 try{await waitSignal(waiting,'serialized deferred native GET');const reads=p.state.mouseReads;second=p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);third=p.emitMemoryIpc('mouseMode.changed',readyMouse);await new Promise(resolve=>setImmediate(resolve));assert.equal(p.state.mouseReads,reads,'Duplicate native events started concurrent GET operations');assert.equal(p.calls.length,count,'A second event bypassed the in-flight provider gate');release();await Promise.all([first,second,third]);await new Promise(resolve=>setImmediate(resolve));assert.equal(p.state.mouse.backend,'ymcc');assert.equal(p.state.mouse.on,true);assert.equal(p.calls.filter(c=>c.op==='mouse.backend').length,1);assert.equal(p.calls.filter(c=>c.op==='mouse.enable'&&c.value===true||c.op==='mouse.policy'&&c.value==='on').length,1);assert.equal(gameState(),result.games);return {concurrentEvents:3,confirmedBackendWrites:1,confirmedStarts:1,gameProfilesUnchanged:true};}finally{release();delete p.hooks.mouseRead;await Promise.allSettled([first,second,third].filter(Boolean));}
});
await test('a new mode cancels an older deferred Microsoft handoff before provider-ready events can restart it',async()=>{
 const first=await pendingMicrosoft(),next=await startMode('global',first.document);assert.equal(next.document.current,'global');const before=p.calls.length;removeOverlay();await p.emitMemoryIpc('mouseMode.changed',readyMouse);await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);assert.equal(p.settings.extensions.bootModes.current,'global');assert.equal(p.state.mouse.on,false);assert(!p.calls.slice(before).some(c=>c.op==='mouse.backend'||c.op==='mouse.enable'&&c.value===true||c.op==='mouse.policy'&&c.value==='on'));assert.equal(gameState(),first.games);return {newCurrent:next.document.current,lateOldHandoffWrites:0};
});
for(const fence of ['generation','current-mode','current-persona'])await test('deferred mouse reconnect rejects stale '+fence+' before any native mutation',async()=>{
 const result=await pendingMicrosoft();removeOverlay();if(fence==='generation')p.invalidate();if(fence==='current-mode')p.settings.extensions.bootModes.current='xbox';if(fence==='current-persona')p.settings.input.outputTarget.persona='disabled';const before=structuredClone(p.settings),count=p.calls.length;await p.emitMemoryIpc('mouseMode.changed',readyMouse);await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);assert.deepEqual(p.settings,before);assert.equal(p.calls.length,count,'Stale reconnect mutated native IO or settings');assert.equal(p.state.mouse.on,false);assert.equal(gameState(),result.games);
});
await test('generation changes while deferred native GET is in flight prevent writing to the new settings path',async()=>{
 await pendingMicrosoft();removeOverlay();let release,entered;const waiting=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);p.hooks.mouseRead=async()=>{delete p.hooks.mouseRead;entered();await gate;};const attempt=p.emitMemoryIpc('mouseMode.changed',readyMouse);await waitSignal(waiting,'deferred native GET');const count=p.calls.length;p.invalidate();const before=structuredClone(p.settings);release();await attempt;await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(p.settings,before);assert.equal(p.calls.length,count);assert.equal(p.state.mouse.on,false);
});
await test('new current mode cancels a deferred native GET already in flight before it can select the old backend',async()=>{
 const result=await pendingMicrosoft();removeOverlay();let release,entered;const waiting=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);p.hooks.mouseRead=async()=>{delete p.hooks.mouseRead;entered();await gate;};const attempt=p.emitMemoryIpc('mouseMode.changed',readyMouse);await waitSignal(waiting,'deferred native GET');const count=p.calls.length,nextRequest=startMode('global',result.document);release();await attempt;const next=await nextRequest;await new Promise(resolve=>setImmediate(resolve));assert.equal(next.document.current,'global');assert(!p.calls.slice(count).some(c=>c.op==='mouse.backend'&&c.value==='ymcc'||c.op==='mouse.enable'&&c.value===true||c.op==='mouse.policy'&&c.value==='on'),'Queued newer apply allowed the older deferred callback to start Microsoft mouse first');assert.equal(p.state.mouse.on,false);assert.equal(p.settings.extensions.bootModes.current,'global');
});
await test('rejected non-startup request cannot cancel a legitimate startup deferred handoff or change its saved mode',async()=>{
 const result=await pendingMicrosoft(),settings=structuredClone(p.settings),native=structuredClone(p.state),count=p.calls.length,listeners={changed:p.ipcListenerCount('mouseMode.changed'),toggle:p.ipcListenerCount('gamepad.mouse-toggle')};assert(listeners.changed>0&&listeners.toggle>0);await assert.rejects(()=>b.applyBootMode('global',result.document),/开机|重启|startup/i);assert.deepEqual(p.settings,settings);assert.deepEqual(p.state,native);assert.equal(p.calls.length,count);assert.deepEqual({changed:p.ipcListenerCount('mouseMode.changed'),toggle:p.ipcListenerCount('gamepad.mouse-toggle')},listeners);removeOverlay();await p.emitMemoryIpc('mouseMode.changed',readyMouse);assert.equal(p.state.mouse.backend,'ymcc');assert.equal(p.state.mouse.on,true);assert.equal(p.settings.extensions.bootModes.current,'steam');return {rejectedHotApply:true,startupDeferredHandoffPreserved:true};
});
await test('explicit deferred-mouse cancellation removes native event ownership and makes late events inert without writing settings',async()=>{
 assert.equal(typeof b.cancelBootModeDeferredMouse,'function');await pendingMicrosoft();assert(p.ipcListenerCount('mouseMode.changed')>0);assert(p.ipcListenerCount('gamepad.mouse-toggle')>0);const count=p.calls.length,reads=p.state.mouseReads;b.cancelBootModeDeferredMouse();b.cancelBootModeDeferredMouse();assert.equal(p.ipcListenerCount('mouseMode.changed'),0);assert.equal(p.ipcListenerCount('gamepad.mouse-toggle'),0);removeOverlay();const settings=structuredClone(p.settings);await p.emitMemoryIpc('mouseMode.changed',readyMouse);await p.emitMemoryIpc('gamepad.mouse-toggle',readyMouse);assert.deepEqual(p.settings,settings);assert.equal(p.calls.length,count);assert.equal(p.state.mouseReads,reads);assert.equal(p.state.mouse.on,false);return {repeatedCancelSafe:true,nativeListenersAfterCancel:0,lateWrites:0};
});
await test('retired mode shortcuts never call the native shortcut writer, even when its acknowledgement would fail',async()=>{
 const doc=await fresh(),games=gameState(),flags=structuredClone(p.settings.gamepad);doc.scenes.steam.overrides.controller={name:'retired',rules:[{id:'mode',enabled:true}]};stored(doc);p.faults['summon.ack-mismatch']=1;
 await startMode('steam',doc);assert(!opNames().includes('summon.set'));assert.deepEqual(p.settings.gamepad,flags);assert.equal(gameState(),games);assert(!('controller' in p.settings.extensions.bootModes.scenes.steam.overrides));
});

await test('saved-only editor opens without touching stalled CPU, charge, mouse or sleep owners',async()=>{
 const doc=await fresh();stored(doc);const before=structuredClone(p.settings);let deviceReads=0;
 for(const key of ['cpuArchitectureRead','tdpCapabilityRead','chargeRead','hibernateRead','mouseRead'])p.hooks[key]=()=>{deviceReads++;throw Error('editor must not probe '+key);};
 const context=await b.loadBootModes({editorOnly:true});assert.equal(deviceReads,0);assert.deepEqual(p.settings,before);assert.deepEqual(context.support,{});assert.equal(context.document.boot,doc.boot);
 return {deviceReads,settingsUnchanged:true};
});
await test('category support reads only that category and never changes presets',async ready=>{
 await ready();
 let cpu=0,tdp=0,charge=0,hibernate=0;p.hooks.cpuArchitectureRead=()=>{cpu++;};p.hooks.tdpCapabilityRead=()=>{tdp++;};p.hooks.chargeRead=()=>{charge++;};p.hooks.hibernateRead=()=>{hibernate++;};const before=structuredClone(p.settings);
 const performance=await b.readBootModeSupport('performance');assert.deepEqual([cpu,tdp,charge,hibernate],[1,1,0,0]);assert(!('charge' in performance));assert.equal(performance.hybridCores.state,'supported');assert.equal(performance.smt.state,'supported');assert(!('hibernate' in performance));
 const steam=await b.readBootModeSupport('steam');assert.deepEqual(steam,{});assert.deepEqual([cpu,tdp,charge,hibernate],[1,1,0,0]);assert.deepEqual(p.settings,before);
 return {cpu,tdp,charge,hibernate,unrelatedReads:0};
});
await test('one complete capture shares charge observations without probing hibernation',async()=>{
 let charge=0,hibernate=0;p.hooks.chargeRead=()=>{charge++;};p.hooks.hibernateRead=()=>{hibernate++;};let release;const gate=new Promise(resolve=>release=resolve);p.hooks.settingsRead=()=>gate;
 const pending=b.loadBootModes();await new Promise(resolve=>setImmediate(resolve));release();await pending;assert.equal(charge,1);assert.equal(hibernate,0);
 return {charge,hibernate,scope:'single capture; no retained device cache'};
});
await test('saved-only editor retains unapplied default OFF and capability failure remains unknown',async()=>{
 const doc=await fresh();doc.current='xbox-steam';doc.boot='xbox-steam';doc.bootEnabled=true;stored(doc);const desired=m.resolveBootMode(doc,'xbox-steam').input.persona;
 const editor=await b.loadBootModes({editorOnly:true});assert.equal(m.resolveBootMode(editor.document,'xbox-steam').input.persona,desired);assert.equal(desired,'disabled');
 p.hooks.cpuArchitectureRead=()=>{throw Error('unavailable CPU observation');};const support=await b.readBootModeSupport('performance');assert.equal(support.hybridCores.state,'unknown');
 return {pendingPersona:desired,cpuState:support.hybridCores.state};
});

await test('malformed known module data is rejected before rendering, saving or preparing any of four modes',async()=>{
 const cases=[['performance',{controls:null}],['performance',{controls:{ac:{auto:[]}}}],['performance',{frames:{dc:42}}],['gyro',{motion:42}],['gyro',{motion:{presets:[]}}],['softwareLaunch',{paths:{bad:'path'}}],['softwareLaunch',{paths:[null,123]}],['monitor',{preferences:null}],['monitor',{preferences:{ymcc:[]}}],['touch',{profiles:{disabled:42}}],['input',{outputTarget:null}],['input',{persona:'invalid'}],['steamAppearance',{states:['bad']}],['background',{ui:false}],['display',{brightness:'bright'}],['charge',{limit:'80'}],['audioOptimization',{enabled:{}}],['frameGeneration',{enabled:[]}],['steamWallpaper',{cpuThreshold:'fast'}],['steamDecky',{enabled:1}]];
 let checked=0;for(const id of m.BOOT_MODE_IDS)for(const [module,value]of cases){
  p.reset();const doc=await fresh();if(id==='global')doc.global[module]=structuredClone(value);else doc.scenes[id].overrides[module]=structuredClone(value);stored(doc);const before=structuredClone(p.settings);
  for(const options of [{overviewOnly:true},{editorOnly:true}])await assert.rejects(b.loadBootModes(options),/开机模式数据格式异常/);
  await assert.rejects(b.saveBootModes(doc),/开机模式数据格式异常/);await assert.rejects(b.chooseBootMode(id,doc),/开机模式数据格式异常/);
  assert.deepEqual(p.settings,before);assert.equal(changes().length,0,'invalid config caused an OS/device write');checked++;
 }return {modes:4,malformedCases:checked,operationsPerCase:4,sourcePreserved:true,externalWrites:0};
});
await test('malformed hidden remembered presets, invalid metadata and future boot schema cannot be silently reset',async()=>{
 const cases=[d=>d.scenes.steam.rememberedOverrides={gyro:{motion:[]}},d=>d.presets.xbox={saved:{name:'saved',overrides:{softwareLaunch:{paths:{}}}}},d=>d.presets.xbox={saved:{name:'saved',overrides:{},rememberedOverrides:{gyro:{motion:[]}}}},d=>d.scenes=[],d=>d.global=null,d=>d.activeSnapshot=[],d=>d.current='unknown',d=>d.boot='unknown',d=>d.bootEnabled='true',d=>d.revision=-1,d=>d.schema=99];
 for(const mutate of cases){p.reset();const doc=await fresh();mutate(doc);stored(doc);const before=structuredClone(p.settings);await assert.rejects(b.loadBootModes({overviewOnly:true}));await assert.rejects(b.saveBootModes(doc));await assert.rejects(b.chooseBootMode('steam',doc));const startup=await runtimeBundle(out);startup.ports.settings.extensions.bootModes=structuredClone(doc);const startupBefore=structuredClone(startup.ports.settings);await assert.rejects(startup.boot.restoreSelectedBootMode());assert.deepEqual(startup.ports.settings,startupBefore);assert.deepEqual(p.settings,before);assert.equal(changes().length,0);}
 return {malformedDocuments:cases.length,originalsPreserved:true,noBootClaim:true};
});
await test('runtime settings fallback cannot masquerade as durable boot configuration or claim startup',async()=>{
 for(const reason of ['unsupported','read-failed','write-failed','corrupt']){
  p.reset();const doc=await fresh();stored(doc);const before=structuredClone(p.settings);p.hooks.recoveryState={status:'runtime-fallback',persisted:reason==='read-failed',message:'injected '+reason};
  for(const options of [{overviewOnly:true},{editorOnly:true},{}])await assert.rejects(b.loadBootModes(options),/尚未安全读取/);
  await assert.rejects(b.saveBootModes(doc),/尚未安全读取/);await assert.rejects(b.chooseBootMode('steam',doc),/尚未安全读取/);const startup=await runtimeBundle(out);startup.ports.settings.extensions.bootModes=structuredClone(doc);startup.ports.hooks.recoveryState=structuredClone(p.hooks.recoveryState);const startupBefore=structuredClone(startup.ports.settings);await assert.rejects(startup.boot.restoreSelectedBootMode(),/尚未安全读取/);assert.deepEqual(startup.ports.settings,startupBefore);
  assert.deepEqual(p.settings,before);assert.equal(changes().length,0);
 }return {fallbackReasons:4,operationsPerReason:6,noWrites:true};
});
await test('revision overflow and invalid requested mode cannot commit settings or startup side effects',async()=>{
 const doc=await fresh();doc.revision=Number.MAX_SAFE_INTEGER;stored(doc);const before=structuredClone(p.settings);
 await assert.rejects(b.saveBootModes(doc),/版本号/);await assert.rejects(b.chooseBootMode('steam',doc),/版本号/);await assert.rejects(b.chooseBootMode('__proto__',doc),/选择无效/);assert.deepEqual(p.settings,before);assert.equal(changes().length,0);
});

await test('modes 1 and 2 force advanced .earlystart OFF, modes 3 and 4 force it ON across all inverse selections',async ready=>{
 await ready();
 const rows=[];for(const from of m.BOOT_MODE_IDS)for(const to of m.BOOT_MODE_IDS){
  p.reset();const doc=await fresh();stored(doc);const before=structuredClone(p.settings.input);const first=await b.chooseBootMode(from,doc);const next=await b.chooseBootMode(to,first);const advanced=to==='steam'||to==='xbox-steam';
  assert.equal(p.state.steam,advanced);assert.equal(p.state.earlyCommand.length>0,advanced);assert.equal(next.boot,to);assert.deepEqual(p.settings.input,before);assert.equal(next.bootNotice,undefined);assert(!opNames().includes('steam.launch'));rows.push({from,to,advanced,currentInputUnchanged:true});
 }return rows;
});
await test('failed advanced close/open remains pending and explicit same-mode retry repairs all four choices',async ready=>{
 await ready();
 const rows=[];for(const id of m.BOOT_MODE_IDS){p.reset();const doc=await fresh();stored(doc);const target=id==='steam'||id==='xbox-steam';p.state.steam=!target;p.state.earlyCommand=target?'':'stale-command';const input=structuredClone(p.settings.input);p.faults['startup.steam']=1;
  const failed=await b.chooseBootMode(id,doc);assert.equal(failed.boot,id);assert.equal(p.state.steam,!target);assert.match(failed.bootNotice,/Steam 高级启动.*injected/);
  const retried=await b.chooseBootMode(id,failed);assert.equal(retried.bootNotice,undefined);assert.equal(p.state.steam,target);assert.equal(p.state.earlyCommand.length>0,target);assert.deepEqual(p.settings.input,input);rows.push({id,failedNoticeRetained:true,retryConfirmed:true});
 }return rows;
});
await test('queued disable then enable follows latest mode and does not overlap .earlystart writes',async ready=>{
 await ready();
 const doc=await fresh();stored(doc);let release,entered;const held=new Promise(r=>release=r),started=new Promise(r=>entered=r);let calls=0;
 p.hooks.steamStartupWrite=async()=>{if(++calls===1){entered();await held;}};
 const close=b.chooseBootMode('global',doc);await waitSignal(started,'advanced close');const next=close.then(saved=>b.chooseBootMode('steam',saved));assert.equal(calls,1);release();const saved=await next;assert.equal(saved.boot,'steam');assert.equal(p.state.steam,true);assert.deepEqual(p.calls.filter(c=>c.op==='startup.steam').map(c=>c.value),[false,true]);
 return {serialWrites:2,finalMode:'steam',restarts:0};
});
if(!caseFromReached)report.assertions.push({name:'requested exact --case-from was not registered',pass:false,error:'Unknown exact original case name: '+caseFrom});
for(const name of exactCases)if(!report.assertions.some(row=>row.name===name))report.assertions.push({name,pass:false,error:notRun.includes(name)?'Selected case not reached after failure':'Unknown exact --case name'});
if(startupRegression){
 const names=report.assertions.map(row=>row.name);
 if(names.length!==startupRegressionCases.length||new Set(names).size!==startupRegressionCases.length||names.some(name=>!startupRegressionCases.includes(name)))
  report.assertions.push({name:'Startup regression selection',pass:false,error:'Unexpected, missing or duplicate startup case'});
}
if(sdInputRegression){
 const names=report.assertions.map(row=>row.name);
 if(names.length!==sdInputCases.length||new Set(names).size!==sdInputCases.length||names.some(name=>!sdInputCases.includes(name)))
  report.assertions.push({name:'SD input selection',pass:false,error:'Unexpected, missing or duplicate SD input case'});
}
if(startupRegression||inputMonitorRegression||sdInputRegression){
 const changed=[];
 for(const [file,sha] of Object.entries(report.sourceHashes)){
  try{if(fingerprints([file])[file]!==sha)changed.push(file);}
  catch{changed.push(file);}
 }
 report.sourceChanges=changed;
 if(changed.length)report.assertions.push({name:'startup regression source review',pass:false,error:'Inputs changed or disappeared: '+changed.join(', ')});
}
report.pass=report.assertions.length>0&&report.assertions.every(a=>a.pass);report.counts={passed:report.assertions.filter(a=>a.pass).length,failed:report.assertions.filter(a=>!a.pass).length};
if(stdoutOnly)console.log(JSON.stringify(report));
else {
 if(report.pass)releaseRuntime?.();
 const retain=!ephemeral||!report.pass;
 if(retain)writeBootFixtureFile(out,reportName,JSON.stringify(report,null,2));
 let saved=retain&&!standaloneModuleFiles?path.join(out,reportName):null;
 if(!report.pass&&archiveFailure){
  try{saved=archiveFailure();}
  catch(error){console.error('BOOT_FAILURE_ARCHIVE_INCOMPLETE:',error.message);}
 }
 console.log(JSON.stringify({
  pass:report.pass,passed:report.counts.passed,failedCount:report.counts.failed,report:saved,
  failed:report.assertions.filter(a=>!a.pass).map(a=>({name:a.name,error:a.error.split('\n')[0]}))
 },null,2));
}
if(!report.pass)process.exitCode=1;
return report.pass;
}
