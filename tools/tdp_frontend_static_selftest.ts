// Real frontend entry points + isolated IPC responders. No commands reach Windows hardware.
import 'vue';
import { emitMockIpcEvent, holdMockIpcReply } from './mock-shell';
import { hasScheduledTask, registerScheduledTask } from '../src/scheduler';
import { startForegroundPowerSourceRefresh } from '../src/bridge/powerSource';
import { getSharedPowerLifecycle } from '../src/bridge/powerLifecycleState';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { armTdpReadmission } from './fixtures/tdp_readmission_reentry';
import { setTdp, setTdpCurrentMode, setPowerControlDir, ensureTdpDaemon, resumeTdpDaemonAfterWake, stopTdpDaemon, primeTdpSession, reconcileTdpPowerSession, invalidateTdpPowerSession, detectPowerMode, detectPowerModeReliable, detectPowerModeStable, detectVendor, setActiveScheme, applyFloatPowerParams, applyManualPowerParams, PW } from '../src/bridge/yeman';
import { resetTdpCapabilityState } from '../src/bridge/tdpCircuitBreaker';
import { tdpRuntimeStore } from '../src/bridge/tdpRuntimeState';
import { tdpDiagnosticDeliveryFailures, tdpDiagnosticDeliveryEvidence, beginTdpObservation, markTdpOperatorMode } from '../src/bridge/tdpStaticDiagnostics';
const base=resolve(process.argv[2]);mkdirSync(base,{recursive:true});
const checks:Array<{name:string;pass:boolean}>=[];let scenario='cli',selected=false,floating=false,ready=true,logFails=false,phase='ready';
let sourceRevision=0;
const sourceReceipt=(state:Record<string,unknown>)=>({...state,generation:powerGeneration,revision:++sourceRevision});
const emitSource=(state:Record<string,unknown>)=>emitMockIpcEvent('power.sourceChanged',sourceReceipt(state));
let calls:Array<{cmd:string;args:any}>=[],rows:Array<{event:string;detail:any}>=[];let resumedGeneration=0;let powerGeneration=1;let holdPower:((value:any)=>void)|null=null;let holdResume:((value:any)=>void)|null=null;let holdSet:((value:any)=>void)|null=null;
let demandHelperStarted=false;
let nativePublicationRevision=0;
const sharedSleepOnly=process.argv.includes('--shared-sleep-only');
(globalThis as any).__mockShellDryRun=true;
(globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
 calls.push({cmd,args});
 if(cmd==='tdp.observe'){rows.push(...structuredClone(args.events ?? [args]));if(logFails)throw new Error('fixture-log-delivery-failed');return {ok:true};}
 if(cmd==='tdp.capability'){if(scenario==='capability-throws')throw Error('fixture-capability-not-ready');return {provider:selected?'msi-g3e-wmi':'default',selected,ready,minPL1:selected?8:2,maxPL1:selected?35:200,cpuFamily:selected?'intel-arc-g3-extreme':'other-or-unverified',generation:powerGeneration,deadlineTick:123456};}
 if(cmd==='power.setActiveScheme'){if(scenario==='activation-old')throw Error('unknown: power.setActiveScheme');if(scenario==='activation-timeout')throw Error('operation observer timed out');return {ok:scenario!=='activation-failed',code:scenario==='activation-failed'?5:0};}
 if(cmd==='power.sourceSnapshot'){if(scenario==='power-held')return new Promise(resolve=>{const stamp=sourceReceipt({});holdPower=value=>resolve({...value,...stamp});});return sourceReceipt(scenario==='power-unknown'?{known:false,acLine:255}:{known:true,acLine:1});}
 if(cmd==='power.lifecycle')return {known:true,phase,generation:powerGeneration,publicationRevision:nativePublicationRevision,suspendSerial:0,observedNotificationSequence:0,hardwareWritesAllowed:phase==='ready',inputReady:phase==='ready'};
 if(cmd==='registry.writePowerBatch'){
  if(scenario==='cpu-lease')throw Error('hardware writes are blocked during power transition');
  if(scenario==='cpu-malformed')return {ok:false,written:0,failed:[]};
  const failed=scenario==='cpu-required'?[{setting:PW.G_FREQ1,code:5}]:scenario==='cpu-optional'?[{setting:PW.G_THROT,code:50}]:[];
  return {ok:failed.length===0,written:args.entries.length-failed.length,failed};
 }
 if(cmd==='registry.read')return args.name==='VendorIdentifier'?'GenuineIntel':null;
 if(cmd==='fs.stat'&&String(args.path).endsWith('float-active')){if(floating)return {modified:Date.now()/1000};throw new Error('fixture-float-disabled');}
 if(cmd==='tdpDaemon.start'){
  if(scenario==='daemon-startup-on-demand'){demandHelperStarted=true;return {ok:true};}
  throw new Error('fixture-daemon-start-unavailable');
 }
 if(cmd==='tdpDaemon.request'){
  if(args.op==='resume'){if(scenario==='daemon-pending-resume')return new Promise(resolve=>{holdResume=resolve;});if(scenario==='daemon-failed-resume')return {ok:false,rc:6,result:{reinitialized:false,resumeGeneration:powerGeneration}};resumedGeneration=Number(args.args.generation)||1;if(scenario==='daemon-stale-resume')invalidateTdpPowerSession('resuming');if(scenario==='daemon-late-resume')throw new Error('observer timeout after actual completion');return {ok:true,rc:0,result:{reinitialized:true,resumeGeneration:resumedGeneration,resumeSuspendSerial:args.args.powerScope?.[1]}};}
  if(args.op==='ping'){
   const alive=scenario==='daemon-startup-on-demand'?demandHelperStarted:scenario.startsWith('daemon')&&scenario!=='daemon-unavailable';
   return {result:{reinitialized:resumedGeneration>0,resumeGeneration:resumedGeneration,resumeSuspendSerial:resumedGeneration>0?0:undefined},ok:alive,rc:alive?0:7,requestId:'fixture-existing-daemon-id'};
  }
  if(args.op==='set'&&scenario==='daemon-held-set')return new Promise(resolve=>{holdSet=resolve;});
  if(args.op==='set'&&scenario==='daemon-verified-amd')return {ok:true,rc:0,result:{amdObservation:{schemaVersion:1,hardwareCommandReturned:true,readbackMatched:true,verificationScope:'StrixHalo_PM_table_limit_fields_only'}}};
  if(args.op==='set'&&scenario==='daemon-mismatch-amd')return {ok:false,rc:6,error:'amd_tdp_readback_mismatch: requested=31W observed=55W'};
  if(args.op==='set')return {ok:!['daemon-fail','daemon-native-power-block','daemon-unsupported','daemon-helper-notready'].includes(scenario),rc:['daemon-fail','daemon-native-power-block','daemon-unsupported','daemon-helper-notready'].includes(scenario)?7:0,requestId:'fixture-existing-daemon-id',error:scenario==='daemon-fail'?'fixture-original-daemon-error':scenario==='daemon-native-power-block'?'hardware writes are blocked during power transition':scenario==='daemon-unsupported'?'TDP unsupported on this transport':scenario==='daemon-helper-notready'?'hardware_resume_not_ready':undefined};
  return {ok:true,rc:0};
 }
 if(cmd==='tdpMsi.set')return {ok:scenario!=='msi-fail',rc:scenario==='msi-fail'?6:0,readbackMatched:scenario!=='msi-fail',error:'fixture-OEM-partial-unknown'};
 if(cmd==='shell.run'){
  if(scenario==='stale')tdpRuntimeStore.invalidatePower();
  return {exitCode:scenario==='cli-fail'?7:0,stdout:'fixture-control-output',stderr:scenario==='cli-fail'?'fixture-first-error':''};
 }
 return undefined;
};
function check(name:string,pass:unknown){checks.push({name,pass:!!pass});}
async function reset(name:string){scenario=name;selected=name.startsWith('msi');floating=name.startsWith('daemon');ready=true;phase='ready';logFails=false;resumedGeneration=0;if(sharedSleepOnly)powerGeneration=1;holdResume=null;holdSet=null;holdPower=null;calls=[];rows=[];resetTdpCapabilityState();emitSource({known:false,acLine:255});tdpRuntimeStore.invalidatePower();setPowerControlDir(join(base,name));await Promise.resolve();}
async function settle(){await new Promise(r=>setImmediate(r));}
const daemonResumeCalls=()=>calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume');
async function awaitResumeCalls(count:number, timeoutMs=1500){
 const deadline=performance.now()+timeoutMs;
 while(daemonResumeCalls().length<count&&performance.now()<deadline)await new Promise(r=>setTimeout(r,5));
 await settle();
}
function terminals(){return rows.filter(r=>['tdp.completed','tdp.failed','tdp.skipped'].includes(r.event));}
function correlated(){const request=rows.find(r=>r.event==='tdp.request');return !!request&&rows.every(r=>r.detail.operationId===request.detail.operationId);}
async function main(){
 const identityResponder=(globalThis as any).__mockIpcResponder;
 let nativeIdentity:unknown=undefined,registryIdentity:unknown='GenuineIntel',oldAmd=true,oldIntel=false;
 (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
  if(cmd==='tdp.capability'){
   const value=identityResponder(cmd,args);
   return nativeIdentity===undefined ? value : {...value,cpuVendorIdentity:nativeIdentity};
  }
  if(cmd==='registry.read'&&args.name==='VendorIdentifier'){calls.push({cmd,args});return registryIdentity;}
  if(cmd==='fs.exists'&&/\\(?:AMD|intel)\.txt$/i.test(args.path)){
   calls.push({cmd,args});return /\\AMD\.txt$/i.test(args.path)?oldAmd:oldIntel;
  }
  return identityResponder(cmd,args);
 };
 await settle(); // Finish the original shared startup observation before a write scenario.
 try {
  nativeIdentity='GenuineIntel';await reset('cli-stale-amd-marker');
  const intel=await setTdp('ac',25,{apply:true,save:false,vendor:'amd',source:'ui'});await settle();
  check('current-native-Intel-identity-overrides-stale-AMD-option-and-install-marker',intel&&calls.some(c=>c.cmd==='shell.run'&&c.args.args.join(' ')==='set 25 --vendor intel')&&!calls.some(c=>c.cmd==='registry.read'||c.cmd==='fs.exists'&&/\.txt$/i.test(c.args.path)));
  nativeIdentity='AuthenticAMD\0';oldAmd=false;oldIntel=true;await reset('cli-stale-intel-marker');
  const amd=await setTdp('dc',26,{apply:true,save:false,vendor:'intel',source:'ui'});await settle();
  check('current-native-AMD-identity-overrides-stale-Intel-option-and-install-marker',amd&&calls.some(c=>c.cmd==='shell.run'&&c.args.args.join(' ')==='set 26 --vendor amd --verify-tdp')&&!calls.some(c=>c.cmd==='registry.read'));
  for(const invalid of ['GenuineIntel-extra','AuthenticAMD\0extra',true]){
   nativeIdentity=invalid;await reset('cli-invalid-vendor');let rejected=false;
   try{await setTdp('ac',25,{apply:true,save:false,vendor:'intel',source:'ui'});}catch{rejected=true;}
   check('malformed-current-vendor-cannot-fall-through-to-legacy-authority-'+String(invalid),rejected&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='tdpDaemon.start'||c.cmd==='tdpDaemon.request'));
  }
  await reset('legacy-current-registry');nativeIdentity=undefined;registryIdentity='GenuineIntel';oldAmd=true;oldIntel=false;
  check('current-registry-identity-wins-before-stale-AMD-marker',await detectVendor()==='intel'&&!calls.some(c=>c.cmd==='fs.exists'&&/\.txt$/i.test(c.args.path)));
  registryIdentity='AuthenticAMD\0';calls=[];
  check('current-registry-AMD-with-terminal-NUL-wins-before-stale-Intel-marker',await detectVendor()==='amd');
  registryIdentity=null;oldAmd=true;oldIntel=true;calls=[];
  check('ambiguous-legacy-install-markers-do-not-silently-choose-AMD',await detectVendor()==='unknown'&&calls.filter(c=>c.cmd==='fs.exists').length===2);
  oldAmd=false;calls=[];check('legacy-single-Intel-marker-remains-compatible-with-unreadable-identity',await detectVendor()==='intel');
  registryIdentity='GenuineIntel-extra';calls=[];
  check('invalid-nonempty-registry-identity-is-not-replaced-with-an-old-marker',await detectVendor()==='unknown'&&!calls.some(c=>c.cmd==='fs.exists'));
  nativeIdentity='GenuineIntel';await reset('daemon-native-current-identity');calls=[];
  for(let i=0;i<1000;i++)await setTdp('ac',30,{apply:true,save:false,source:'autofloat'});await settle();
  check('current-identity-is-cached-for-1000-float-writes-without-marker-or-registry-probes',calls.filter(c=>c.cmd==='tdp.capability').length===1&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1000&&!calls.some(c=>c.cmd==='registry.read'||c.cmd==='power.sourceSnapshot'||c.cmd==='fs.exists'&&/\.txt$/i.test(c.args.path)));
 } finally {(globalThis as any).__mockIpcResponder=identityResponder;}
 await reset('save-only');const saved=await setTdp('ac',30,{apply:false,save:true,source:'ui'});await settle();
 check('save-only-terminal-config-saved-no-helper',saved&&terminals().length===1&&terminals()[0].detail.configSaved===true&&!calls.some(c=>['shell.run','tdpMsi.set','tdpDaemon.start','tdpDaemon.request'].includes(c.cmd)));
 for(const source of ['ui','decky','hotkey','schedule','startup','resume','autofloat'] as const){
  await reset('cli-'+source);const result=await setTdp('dc',30,{apply:true,save:false,vendor:'intel',source});await settle();const control=calls.find(c=>c.cmd==='shell.run');
  check('real-unified-entry-'+source+'-argv-and-causal-id',result&&correlated()&&terminals().length===1&&rows[0].detail.source===source&&JSON.stringify(control?.args.args)===JSON.stringify(['set','30','--vendor','intel'])&&control?.args.tdpObservation.operationId===rows[0].detail.operationId);
 }
 await reset('cli-fail');let error='';try{await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'ui'});}catch(e){error=String(e);}await settle();check('failed-CLI-original-error-preserved-terminal',error.includes('fixture-first-error')&&terminals()[0]?.event==='tdp.failed'&&correlated());
 await reset('daemon-ok');const daemon=await setTdp('dc',30,{apply:true,save:false,vendor:'intel',source:'autofloat'});await settle();const sent=calls.find(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set');check('daemon-success-diagnostic-metadata-not-in-hardware-args',daemon&&sent?.args.tdpObservation.operationId===rows[0].detail.operationId&&JSON.stringify(sent.args.args)==='{"watts":30}'&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('daemon-unavailable');const fallback=await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'autofloat'});await settle();check('daemon-unavailable-before-write-fallback-linked-to-same-request',fallback&&correlated()&&calls.filter(c=>c.cmd==='shell.run').length===1&&rows.some(r=>r.event==='tdp.route-selected'&&r.detail.fallbackReason));
 await reset('daemon-fail');error='';try{await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'autofloat'});}catch(e){error=String(e);}await settle();check('daemon-write-failure-never-replayed-or-falsely-applied',error.includes('fixture-original-daemon-error')&&terminals()[0]?.event==='tdp.failed'&&correlated()&&!calls.some(c=>c.cmd==='shell.run')&&tdpRuntimeStore.get().status==='failed');
 for(const source of ['ui','decky','hotkey','schedule','startup','resume','autofloat'] as const){await reset('daemon-hot-'+source);await setTdp('ac',30,{apply:true,save:false,source});await settle();calls=[];rows=[];for(let i=0;i<8;i++)await setTdp('ac',31+i,{apply:true,save:false,source});await settle();check('hot-session-'+source+'-no-process-ping-marker-or-vendor-probe',calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===8&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='power.lifecycle'||c.cmd==='tdpDaemon.start'||c.cmd==='fs.stat'||c.cmd==='registry.read'||c.cmd==='fs.exists'||c.cmd==='tdpDaemon.request'&&c.args.op==='ping'));check('hot-session-'+source+'-bounded-log-ipc-preserves-causal-rows',calls.filter(c=>c.cmd==='tdp.observe').length===16&&rows.filter(r=>r.event==='tdp.completed').length===8&&rows.filter(r=>r.event==='tdp.request').length===8);}

 await reset('daemon-startup-on-demand');demandHelperStarted=false;
 const primed=await primeTdpSession(undefined,{startHelper:false});await settle();
 const passiveStartup=primed&&calls.some(c=>c.cmd==='power.lifecycle')&&calls.some(c=>c.cmd==='tdp.capability')&&
  !calls.some(c=>['shell.run','tdpDaemon.start','tdpDaemon.request'].includes(c.cmd));
 calls=[];
 const firstDemand=await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'ui'});await settle();
 check('startup-primes-capability-lifecycle-session-without-hardware-write',passiveStartup&&firstDemand&&
  calls.filter(c=>c.cmd==='tdpDaemon.start').length===1&&
  calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('daemon-late-resume');await primeTdpSession();calls=[];rows=[];const late=await resumeTdpDaemonAfterWake(true);await settle();check('late-resume-success-reconciles-generation-without-restart-or-replay',late&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume').length===1&&!calls.some(c=>c.cmd==='tdpDaemon.start'||c.cmd==='tdpDaemon.request'&&c.args.op==='quit'));
 await reset('daemon-stale-resume');await primeTdpSession();const oldResume=await resumeTdpDaemonAfterWake(true);await settle();check('new-power-boundary-rejects-old-resume-completion',!oldResume);
 await reset('daemon-power-block');await primeTdpSession();calls=[];rows=[];invalidateTdpPowerSession('suspending');error='';try{await setTdp('ac',30,{apply:true,save:false,source:'autofloat'});}catch(e){error=String(e);}await settle();check('suspend-event-blocks-from-memory-without-poll-or-hardware',!!error&&!calls.some(c=>c.cmd==='power.lifecycle'||c.cmd==='shell.run'||c.cmd==='tdpDaemon.request'));
 await reset('daemon-pending-resume');await primeTdpSession();calls=[];const shared1=resumeTdpDaemonAfterWake(true);await settle();const shared2=resumeTdpDaemonAfterWake(true);await settle();const sharedCount=calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume').length;const sharedRelease=holdResume as unknown as ((value:any)=>void);sharedRelease({ok:true,rc:0,result:{reinitialized:true,resumeGeneration:powerGeneration,resumeSuspendSerial:0}});check('same-power-epoch-shares-one-pending-resume',sharedCount===1&&await shared1&&await shared2);
 await reset('daemon-pending-resume');await primeTdpSession();calls=[];
 const previous=resumeTdpDaemonAfterWake(true);await settle();
 const oldRelease=holdResume as unknown as ((value:any)=>void);const previousGeneration=powerGeneration++;
 invalidateTdpPowerSession('resuming',powerGeneration);invalidateTdpPowerSession('ready',powerGeneration);
 await reconcileTdpPowerSession();await awaitResumeCalls(2);
 const next=resumeTdpDaemonAfterWake(false);
 const newRelease=holdResume as unknown as ((value:any)=>void);
 check('new-power-epoch-starts-own-resume-before-old-completion',newRelease!==oldRelease&&daemonResumeCalls().length===2);
 newRelease({ok:true,rc:0,result:{reinitialized:true,resumeGeneration:powerGeneration,resumeSuspendSerial:0}});
 const nextOk=await next;oldRelease({ok:true,rc:0,result:{reinitialized:true,resumeGeneration:previousGeneration,resumeSuspendSerial:0}});
 check('late-old-epoch-cannot-clear-or-publish-new-recovery',nextOk&&!await previous);await settle();
 await reset('msi-ok');const msi=await setTdp('ac',30,{apply:true,save:false,source:'decky'});await settle();check('native-MSI-no-helper-or-MSR-replay',msi&&calls.filter(c=>c.cmd==='tdpMsi.set').length===1&&!calls.some(c=>['shell.run','tdpDaemon.start','tdpDaemon.request'].includes(c.cmd))&&terminals()[0].detail.readbackMatched===true);
 await reset('msi-fail');error='';try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}await settle();check('native-MSI-partial-failure-no-direct-fallback',error.includes('fixture-OEM-partial-unknown')&&terminals()[0]?.event==='tdp.failed'&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('not-ready');ready=false;error='';try{await setTdp('ac',30,{apply:true,save:true,source:'ui'});}catch(e){error=String(e);}await settle();check('early-capability-refusal-still-has-terminal-unclamped-target',!!error&&terminals().length===1&&terminals()[0].detail.clampedW===null&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('sleep-blocked');phase='resuming';error='';try{await setTdp('dc',30,{apply:true,save:false,vendor:'intel',source:'resume'});}catch(e){error=String(e);}await settle();check('existing-lifecycle-gate-rejected-no-extra-write',!!error&&terminals()[0]?.event==='tdp.failed'&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('stale');
 // Finish the previous fixture's real gate closure before testing a stale write receipt.
 ++nativePublicationRevision;
 emitMockIpcEvent('power.lifecycleChanged',identityResponder('power.lifecycle',{}));
 await settle();calls=[];rows=[];
 let staleAccepted=0;const stale=await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'ui',onAccepted:()=>{staleAccepted++;}});await settle();check('sleep-generation-old-result-static-stale-not-current-proof',!stale&&staleAccepted===0&&terminals()[0].detail.stale===true&&terminals()[0].detail.ignored===true&&tdpRuntimeStore.get().status!=='applied');
 await reset('log-fails');logFails=true;const failures=tdpDiagnosticDeliveryFailures();const success=await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'ui'});await settle();check('log-delivery-failure-never-changes-control-result',success&&tdpDiagnosticDeliveryFailures()>failures&&calls.filter(c=>c.cmd==='shell.run').length===1);
 await reset('operator-marker');markTdpOperatorMode('MSI Center M 智能模式');await settle();check('operator-marker-never-changes-mode-or-hardware',calls.length===1&&calls[0].cmd==='tdp.observe'&&rows[0].event==='tdp.operator-marker');
 await reset('resume-no-owner');await stopTdpDaemon();calls=[];rows=[];const resumed=await resumeTdpDaemonAfterWake(false);await settle();check('manual-resume-no-daemon-owner-explicit-skip',resumed&&rows.some(r=>r.event==='tdp.skipped')&&!calls.some(c=>c.cmd==='tdpDaemon.start'||c.cmd==='shell.run'));
 await reset('power-known');emitSource({known:true,acLine:1});calls=[];for(let i=0;i<1000;i++)await detectPowerModeReliable();const stableAc=await detectPowerModeStable();check('known-source-event-serves-1000-calls-with-zero-IO',stableAc==='ac'&&calls.length===0);
 emitSource({known:true,acLine:0});check('source-event-immediately-selects-DC-without-query',await detectPowerMode()==='dc'&&await detectPowerModeReliable()==='dc'&&calls.length===0);
 await reset('power-held');const cold=detectPowerModeReliable();await settle();emitSource({known:true,acLine:0});(holdPower as unknown as ((value:any)=>void))({known:true,acLine:1});const currentPower=await cold;check('late-startup-source-read-cannot-overwrite-newer-event',currentPower==='dc'&&tdpRuntimeStore.get().mode==='dc'&&calls.filter(c=>c.cmd==='power.sourceSnapshot').length===1);
 await reset('power-unknown');let unknown=true;for(let i=0;i<1000;i++)unknown=unknown&&(await detectPowerModeReliable())===null;check('unknown-source-caches-refusal-without-per-adjustment-probe',unknown&&calls.filter(c=>c.cmd==='power.sourceSnapshot').length===1&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('power-held');const concurrent=Array.from({length:12},()=>detectPowerModeReliable());await settle();const sourceCalls=calls.filter(c=>c.cmd==='power.sourceSnapshot').length;(holdPower as unknown as ((value:any)=>void))({known:true,acLine:1});const answers=await Promise.all(concurrent);check('concurrent-cold-callers-share-one-existing-source-snapshot',sourceCalls===1&&answers.every(side=>side==='ac'));
 await reset('activation-ok');for(let i=0;i<100;i++)await setActiveScheme(PW.YEMAN);check('CPU-policy-reapply-uses-native-without-process-or-source-query',calls.filter(c=>c.cmd==='power.setActiveScheme').length===100&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='power.sourceSnapshot'||c.cmd==='system.info'));
 await reset('activation-old');await setActiveScheme(PW.YEMAN);check('old-shell-explicit-unknown-retains-single-CLI-activation',calls.filter(c=>c.cmd==='shell.run'&&c.args.program==='powercfg').length===1);
 await reset('activation-failed');error='';try{await setActiveScheme(PW.YEMAN)}catch(e){error=String(e)}check('native-policy-rejection-never-replays-through-CLI',!!error&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('activation-timeout');error='';try{await setActiveScheme(PW.YEMAN)}catch(e){error=String(e)}check('uncertain-policy-activation-never-starts-duplicate-command',!!error&&!calls.some(c=>c.cmd==='shell.run'));
 const cpuPacket={acFreq:2800,dcFreq:1600,acAggr:55,dcAggr:25,acTurbo:true,dcTurbo:false,acMinState:37,dcMinState:20,sides:['ac'] as Array<'ac'|'dc'>,restoreMaxState:false};
 await reset('cpu-ok');const cpuOk=await applyFloatPowerParams(cpuPacket);const cpuCalls=calls.filter(c=>c.cmd==='registry.writePowerBatch'),cpuEntries=cpuCalls[0]?.args.entries;
 check('floating-CPU-single-batch-preserves-all-three-core-class-values',cpuOk&&cpuCalls.length===1&&cpuCalls[0].args.valueName==='ACSettingIndex'&&cpuEntries?.length===11&&[PW.G_FREQ1,PW.G_FREQ2,PW.G_FREQ3].every(setting=>cpuEntries.some((e:any)=>e.setting===setting&&e.value===2800))&&[PW.G_MIN1,PW.G_MIN2,PW.G_MIN3].every(setting=>cpuEntries.some((e:any)=>e.setting===setting&&e.value===37)));
 await reset('cpu-required');error='';try{await applyFloatPowerParams(cpuPacket)}catch(e){error=String(e)}check('floating-required-CPU-failure-cannot-report-applied-or-replay',error.includes(':5')&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='power.setActiveScheme'));
 await reset('cpu-optional');check('floating-optional-unsupported-setting-keeps-original-compatibility',await applyFloatPowerParams(cpuPacket)&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1);
 await reset('cpu-lease');error='';try{await applyFloatPowerParams(cpuPacket)}catch(e){error=String(e)}check('floating-CPU-power-lease-refusal-reaches-existing-controller-backoff',error.includes('power transition')&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1);
 await reset('cpu-malformed');error='';try{await applyFloatPowerParams(cpuPacket)}catch(e){error=String(e)}check('floating-negative-batch-without-failure-detail-stays-unconfirmed',!!error&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1);
 await reset('cpu-required');error='';try{await applyManualPowerParams(cpuPacket)}catch(e){error=String(e)}check('explicit-manual-CPU-required-failure-stays-unconfirmed',error.includes(':5'));
 for(const side of ['ac','dc'] as const){
  await reset('cpu-lease');error='';try{await applyManualPowerParams({...cpuPacket,sides:[side]});}catch(e){error=String(e);}
  check('manual-CPU-'+side+'-lease-refusal-is-not-success-or-CLI-replay',error.includes('power transition')&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='power.setActiveScheme'));
  scenario='cpu-ok';calls=[];const applied=await applyManualPowerParams({...cpuPacket,sides:[side]});
  check('manual-CPU-'+side+'-recovered-submit-retains-original-values',applied&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1&&calls[0].args.valueName===(side==='ac'?'ACSettingIndex':'DCSettingIndex')&&calls[0].args.entries.some((e:any)=>e.setting===PW.G_FREQ1&&e.value===(side==='ac'?2800:1600))&&!calls.some(c=>c.cmd==='power.lifecycle'||c.cmd==='power.sourceSnapshot'||c.cmd==='shell.run'));
 }


 await reset('cpu-ok');let rejectedCpu=0;for(const value of [null,NaN,Infinity,-1]){try{await applyManualPowerParams({...cpuPacket,acFreq:value as number});}catch{rejectedCpu++;}}
 check('CPU-invalid-frequency-never-enters-native-or-falls-back-unlimited',rejectedCpu===4&&!calls.some(c=>c.cmd==='registry.writePowerBatch'));
 await reset('cpu-ok');let overCpu=0;for(const value of [0,3000]){try{await applyFloatPowerParams({...cpuPacket,acFreq:value},{maxMHz:1800});}catch{overCpu++;}}
 check('CPU-final-bounded-admission-rejects-unlimited-and-over-ceiling',overCpu===2&&!calls.some(c=>c.cmd==='registry.writePowerBatch'));
 await reset('cpu-ok');const cancelledCpu=await applyManualPowerParams(cpuPacket,{isCurrent:()=>false,maxMHz:2800});
 check('CPU-revoked-owner-does-not-dispatch-or-report-success',!cancelledCpu&&!calls.some(c=>c.cmd==='registry.writePowerBatch'));
 await reset('cpu-ok');const lowCpu=await applyManualPowerParams({...cpuPacket,acFreq:1800,acTurbo:true},{maxMHz:1800});const lowEntries=calls.find(c=>c.cmd==='registry.writePowerBatch')?.args.entries;
 check('CPU-low-finite-selection-cannot-retain-boost-above-request',lowCpu&&lowEntries?.some((e:any)=>e.setting===PW.G_TURBO&&e.value===0)&&[PW.G_FREQ1,PW.G_FREQ2,PW.G_FREQ3].every(id=>lowEntries.some((e:any)=>e.setting===id&&e.value===1800)));
 await reset('cpu-ok');let admissionChecks=0;const bothCpu=await applyManualPowerParams({...cpuPacket,sides:['ac','dc']},{isCurrent:()=>++admissionChecks===1});
 check('CPU-owner-revoked-between-banks-skips-old-second-side',!bothCpu&&calls.filter(c=>c.cmd==='registry.writePowerBatch').length===1&&calls[0].args.valueName==='ACSettingIndex');
 await reset('daemon-missed-ready');await primeTdpSession();++powerGeneration;invalidateTdpPowerSession('resuming',powerGeneration);calls=[];
 phase='resuming';check('reconcile-cannot-admit-real-native-transition',!await reconcileTdpPowerSession()&&!calls.some(c=>c.cmd==='tdpDaemon.request'||c.cmd==='shell.run'));
 phase='ready';calls=[];await awaitResumeCalls(1);
 check('missed-ready-native-snapshot-heals-without-hardware-replay',getSharedPowerLifecycle()?.phase==='ready'&&calls.some(c=>c.cmd==='power.lifecycle')&&daemonResumeCalls().length===1&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'||c.cmd==='shell.run'));
 calls=[];await setTdp('ac',30,{apply:true,save:false,source:'ui'});await settle();check('healed-session-accepts-new-user-request-without-per-write-power-probe',calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set')&&!calls.some(c=>c.cmd==='power.lifecycle'||c.cmd==='power.sourceSnapshot'));
 await reset('daemon-all-events-missed');await primeTdpSession();++powerGeneration;calls=[];
 await reconcileTdpPowerSession();await awaitResumeCalls(1);
 check('missed-entire-power-boundary-resumes-owned-helper-once-without-replay',getSharedPowerLifecycle()?.generation===powerGeneration&&daemonResumeCalls().length===1&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'||c.cmd==='shell.run'));
 await reset('daemon-native-power-block');error='';try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}scenario='daemon-recovered';calls=[];
 const powerHealed=await reconcileTdpPowerSession();await setTdp('ac',31,{apply:true,save:false,source:'ui'});await settle();
 check('confirmed-ready-clears-only-power-refusal-backoff-for-new-request',error.includes('power transition')&&powerHealed&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1);
 await reset('daemon-fail');try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch{}scenario='daemon-recovered';calls=[];await reconcileTdpPowerSession();error='';try{await setTdp('ac',31,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}await settle();
 check('ready-reconciliation-does-not-clear-other-failure-backoff-or-replay',error.includes('backoff')&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'||c.cmd==='shell.run'));

 await reset('capability-cold');ready=false;for(let i=0;i<3;i++){try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch{}}await settle();
 check('negative-capability-is-cached-with-one-shared-recovery-task',calls.filter(c=>c.cmd==='tdp.capability').length===1&&hasScheduledTask('tdp-session-recovery')&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='tdpDaemon.request'));
 ready=true;calls=[];const capabilityHealed=await reconcileTdpPowerSession();
 check('negative-capability-fresh-check-recovers-without-hardware-write',capabilityHealed&&calls.filter(c=>c.cmd==='tdp.capability').length===1&&!hasScheduledTask('tdp-session-recovery')&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='tdpDaemon.request'));
 await reset('capability-throws');for(let i=0;i<3;i++){try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch{}}await settle();
 check('failed-capability-IPC-does-not-reprobe-on-every-adjustment',calls.filter(c=>c.cmd==='tdp.capability').length===1&&hasScheduledTask('tdp-session-recovery'));
 scenario='cli';calls=[];check('failed-capability-IPC-recovers-on-read-only-reconciliation',await reconcileTdpPowerSession()&&calls.filter(c=>c.cmd==='tdp.capability').length===1&&!hasScheduledTask('tdp-session-recovery')&&!calls.some(c=>c.cmd==='shell.run'));
 await reset('daemon-unsupported');try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch{}calls=[];
 const heartbeatUnsupported=await reconcileTdpPowerSession();
 check('heartbeat-does-not-automatically-replay-unsupported-backend',!heartbeatUnsupported&&!hasScheduledTask('tdp-session-recovery')&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'||c.cmd==='shell.run'));
 scenario='daemon-recovered';calls=[];const reopened=await reconcileTdpPowerSession(true);await setTdp('ac',31,{apply:true,save:false,source:'ui'});await settle();
 check('explicit-reopen-rechecks-capability-before-new-unsupported-retry',reopened&&calls.filter(c=>c.cmd==='tdp.capability').length===1&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1);
 await reset('daemon-unsupported');try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch{}setPowerControlDir(join(base,'restart-fresh'));scenario='daemon-recovered';calls=[];await setTdp('ac',32,{apply:true,save:false,source:'ui'});await settle();
 check('new-runtime-session-clears-old-unsupported-latch-and-recovery-task',calls.filter(c=>c.cmd==='tdp.capability').length===1&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1&&!hasScheduledTask('tdp-session-recovery'));
 await reset('capability-throws');try{await setTdp('ac',30,{apply:true,save:false,source:'ui'});}catch{}await stopTdpDaemon();check('explicit-OFF-clears-recovery-even-with-capability-IPC-failure',!hasScheduledTask('tdp-session-recovery'));
 await reset('daemon-helper-notready');try{await setTdp('dc',19,{apply:true,save:false,source:'ui'});}catch{}scenario='daemon-recovered';calls=[];const helperHealed=await reconcileTdpPowerSession();
 check('helper-not-ready-recovers-handles-without-replaying-old-watts',helperHealed&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume').length===1&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'||c.cmd==='shell.run')&&!hasScheduledTask('tdp-session-recovery'));
 await reset('daemon-pending-resume');await primeTdpSession();++powerGeneration;invalidateTdpPowerSession('resuming',powerGeneration);invalidateTdpPowerSession('ready',powerGeneration);await reconcileTdpPowerSession();await awaitResumeCalls(1);const stoppedRecovery=reconcileTdpPowerSession();await settle();const stoppedRelease=holdResume as unknown as ((value:any)=>void);if(!stoppedRelease)throw Error('fixture recovery did not reach owned resume');await stopTdpDaemon();calls=[];stoppedRelease({ok:true,rc:0,result:{reinitialized:true,resumeGeneration:powerGeneration,resumeSuspendSerial:0}});const stoppedResult=await stoppedRecovery;await settle();
 check('late-recovery-completion-after-explicit-OFF-cannot-revive-session',!stoppedResult&&!hasScheduledTask('tdp-session-recovery')&&!calls.some(c=>c.cmd==='tdpDaemon.start'||c.cmd==='tdpDaemon.request'&&c.args.op==='set'));
 await reset('daemon-late-startup');let releaseStartup!: (state:any)=>void;
 const oldStartup=primeTdpSession(new Promise(resolve=>{releaseStartup=resolve;}));await settle();await stopTdpDaemon();calls=[];
 releaseStartup({phase:'ready',generation:powerGeneration,hardwareWritesAllowed:true,inputReady:true});const lateStartup=await oldStartup;await settle();
 check('late-startup-lifecycle-after-explicit-OFF-cannot-acquire-daemon',!lateStartup&&!hasScheduledTask('tdp-session-recovery')&&!calls.some(c=>c.cmd==='tdpDaemon.start'||c.cmd==='tdpDaemon.request'));
 await reset('daemon-late-capability');let releaseCapability!: (state:any)=>void;let capabilityHeld=false;
 const normalResponder=(globalThis as any).__mockIpcResponder;
 (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{if(cmd==='tdp.capability'&&!capabilityHeld){capabilityHeld=true;calls.push({cmd,args});return new Promise(resolve=>{releaseCapability=resolve;});}return normalResponder(cmd,args);};
 try {
  const oldEnsure=ensureTdpDaemon();await settle();const stopping=stopTdpDaemon();await settle();
  releaseCapability({provider:'default',selected:false,ready:true,minPL1:2,maxPL1:200,cpuFamily:'other-or-unverified'});
  const [lateEnsure]=await Promise.all([oldEnsure,stopping]);await settle();
  check('late-capability-after-explicit-OFF-cannot-acquire-daemon',!lateEnsure&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='ping').length===1&&!calls.some(c=>c.cmd==='tdpDaemon.start')&&!hasScheduledTask('tdp-session-recovery'));
 } finally {(globalThis as any).__mockIpcResponder=normalResponder;}
 await reset('daemon-pending-stop');await primeTdpSession();let releaseStopPing!: (state:any)=>void;let stopPingHeld=false;let helperAlive=true;
 const stopResponder=(globalThis as any).__mockIpcResponder;
 (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
  if(cmd==='tdpDaemon.start'){calls.push({cmd,args});helperAlive=true;return {ok:true};}
  if(cmd==='tdpDaemon.request'){
   if(args.op==='ping'&&!stopPingHeld){stopPingHeld=true;calls.push({cmd,args});return new Promise(resolve=>{releaseStopPing=resolve;});}
   if(args.op==='ping'&&!helperAlive){calls.push({cmd,args});return {ok:false,rc:7};}
   if(args.op==='quit')helperAlive=false;
   if(args.op==='set'&&!helperAlive){calls.push({cmd,args});return {ok:false,rc:7,error:'fixture-daemon-already-stopped'};}
  }
  return stopResponder(cmd,args);
 };
 try {
  const oldStop=stopTdpDaemon();await settle();const sharedStop=stopTdpDaemon();calls=[];const newRequest=setTdp('ac',25,{apply:true,save:false,source:'ui'});await settle();
  releaseStopPing({ok:true,rc:0});const [,,newApplied]=await Promise.all([oldStop,sharedStop,newRequest]);await settle();
  const quitAt=calls.findIndex(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='quit'),setAt=calls.findIndex(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set');
  check('new-request-waits-for-owned-stop-before-acquiring-daemon',newApplied&&helperAlive&&quitAt>=0&&setAt>quitAt&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='quit').length===1&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1);
 } finally {(globalThis as any).__mockIpcResponder=stopResponder;}
 await reset('daemon-pending-start');let releaseStart!: (state:any)=>void;let startedHelper=false;let stopCompleted=false;
 const startResponder=(globalThis as any).__mockIpcResponder;
 (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
  if(cmd==='tdpDaemon.start'){calls.push({cmd,args});return new Promise(resolve=>{releaseStart=resolve;});}
  if(cmd==='tdpDaemon.request'&&args.op==='ping'){calls.push({cmd,args});return {ok:startedHelper,rc:startedHelper?0:7};}
  if(cmd==='tdpDaemon.request'&&args.op==='quit')startedHelper=false;
  return startResponder(cmd,args);
 };
 try {
  const acquiring=ensureTdpDaemon();await settle();const retiring=stopTdpDaemon().then(()=>{stopCompleted=true;});await settle();const stoppedTooSoon=stopCompleted;
  startedHelper=true;releaseStart({ok:true});const [acquired]=await Promise.all([acquiring,retiring]);await settle();
  check('submitted-start-is-retired-before-stop-reports-complete',!stoppedTooSoon&&!acquired&&stopCompleted&&!startedHelper&&calls.filter(c=>c.cmd==='tdpDaemon.start').length===1&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='quit').length===1&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'));
 } finally {(globalThis as any).__mockIpcResponder=startResponder;}
 await reset('daemon-invalid-command');let invalidRefusals=0;for(const value of [0,-1,NaN,Infinity,201]){try{await setTdp('ac',value,{apply:true,save:true,source:'autofloat'});}catch{invalidRefusals++;}}await settle();
 check('invalid-floating-command-never-clamps-to-2W-or-writes-config',invalidRefusals===5&&!calls.some(c=>['tdp.capability','shell.run','tdpDaemon.request','tdpMsi.set','fs.write','fs.writeText'].includes(c.cmd)));
 calls=[];await setTdp('ac',2,{apply:true,save:false,source:'autofloat'});await setTdp('ac',30,{apply:true,save:false,source:'autofloat'});await settle();
 check('invalid-command-does-not-latch-failure-or-ban-legitimate-2W',calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').map(c=>c.args.args.watts).join(',')==='2,30');
 await reset('daemon-controller-cancel');const cancelled=await setTdp('ac',2,{apply:true,save:false,source:'autofloat',isCurrent:()=>false});await settle();
 check('revoked-controller-request-skips-before-capability-or-hardware',!cancelled&&!calls.some(c=>['tdp.capability','shell.run','tdpDaemon.request','tdpMsi.set'].includes(c.cmd))&&terminals().length===1&&terminals()[0].event==='tdp.skipped');
 await reset('daemon-held-set');const earlier=setTdp('ac',30,{apply:true,save:false,source:'ui'});await settle();const oldLow=setTdp('ac',2,{apply:true,save:false,source:'autofloat'});await settle();const latest=setTdp('ac',32,{apply:true,save:false,source:'ui'});await settle();const setRelease=holdSet as unknown as ((value:any)=>void);if(!setRelease)throw Error('fixture write did not reach held daemon');scenario='daemon-recovered';setRelease({ok:true,rc:0});const queuedResults=await Promise.all([earlier,oldLow,latest]);await settle();
 check('superseded-queued-low-target-never-reaches-hardware-or-poisons-next',queuedResults[1]===false&&queuedResults[2]===true&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').map(c=>c.args.args.watts).join(',')==='30,32');
 await reset('daemon-invalid-hotkey');let invalidHotkeys=0;for(const value of [0,-1,NaN,Infinity,201]){try{await setTdpCurrentMode(value);}catch{invalidHotkeys++;}}await settle();
 check('invalid-current-mode-command-is-rejected-before-clamp-probes-or-write',invalidHotkeys===5&&!calls.some(c=>['power.sourceSnapshot','tdp.capability','shell.run','tdpDaemon.request','tdpMsi.set','fs.write','fs.writeText'].includes(c.cmd)));
 calls=[];await setTdp('ac',2,{apply:true,save:false,source:'hotkey'});await setTdp('ac',30,{apply:true,save:false,source:'hotkey'});await settle();
 check('low-level-targets-remain-usable-after-invalid-current-mode-command',calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').map(c=>c.args.args.watts).join(',')==='2,30');
 await reset('daemon-held-set');const staleSession=setTdp('ac',30,{apply:true,save:false,source:'ui'});await settle();const staleSessionRelease=holdSet as unknown as ((value:any)=>void);if(!staleSessionRelease)throw Error('fixture stale session did not reach held daemon');
 setPowerControlDir(join(base,'reset-during-old-write'));scenario='daemon-recovered';calls=[];staleSessionRelease({ok:false,rc:7,error:'TDP unsupported on this old transport'});const staleSessionResult=await staleSession;await settle();
 const newSessionResult=await setTdp('ac',32,{apply:true,save:false,source:'ui'});await settle();
 check('late-old-session-unsupported-cannot-relatch-new-session-or-block-next-target',!staleSessionResult&&newSessionResult&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').map(c=>c.args.args.watts).join(',')==='32'&&!hasScheduledTask('tdp-session-recovery'));
 await reset('daemon-controller-envelope');let envelopeRejected=0;
 for(const value of [2,9,16,30]){try{await setTdp('ac',value,{apply:true,save:true,source:'autofloat',minWatts:10,maxWatts:15});}catch{envelopeRejected++;}}await settle();
 check('controller-envelope-rejects-below-floor-and-above-budget-before-save-or-hardware',envelopeRejected===4&&!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'||c.cmd==='shell.run'||c.cmd==='tdpMsi.set'||c.cmd==='fs.write'||c.cmd==='fs.writeText'));
 calls=[];await setTdp('ac',10,{apply:true,save:false,source:'autofloat',minWatts:10,maxWatts:15});await setTdp('ac',15,{apply:true,save:false,source:'autofloat',minWatts:10,maxWatts:15});await settle();
 check('controller-envelope-keeps-valid-floor-and-budget-writes-usable',calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').map(c=>c.args.args.watts).join(',')==='10,15');
 await reset('msi-controller-envelope');let resolvedRejected=false;try{await setTdp('ac',5,{apply:true,save:false,source:'autofloat',minWatts:2,maxWatts:5});}catch{resolvedRejected=true;}await settle();
 check('resolved-device-minimum-cannot-expand-controller-budget-at-real-dispatch',resolvedRejected&&!calls.some(c=>c.cmd==='tdpMsi.set'||c.cmd==='shell.run'||c.cmd==='tdpDaemon.request'&&c.args.op==='set'));
 await reset('daemon-held-set');let currentOwner=true,revokedAccepted=0;
 const revokedAfterDispatch=setTdp('ac',30,{apply:true,save:false,source:'autofloat',isCurrent:()=>currentOwner,onAccepted:()=>{revokedAccepted++;}});await settle();
 const revokedRelease=holdSet as unknown as ((value:any)=>void);if(!revokedRelease)throw Error('revoked write did not reach held daemon');currentOwner=false;scenario='daemon-recovered';revokedRelease({ok:true,rc:0});
 const revokedResult=await revokedAfterDispatch;await settle();
 check('revoked-after-dispatch-ack-cannot-publish-current-accepted-watts',!revokedResult&&revokedAccepted===0&&tdpRuntimeStore.get().status!=='applied');
 const compatibilityBoundaries:string[]=[];
 const compatibilityRealNow=Date.now;let compatibilityNow=compatibilityRealNow();Date.now=()=>compatibilityNow;
 await reset('daemon-verified-amd');const verified=await setTdp('ac',31,{apply:true,save:false,source:'ui'});await settle();
 if(!verified||!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'&&c.args.args.verifyTdp===true)||terminals()[0]?.detail.readbackMatched!==true)throw Error('Strix Halo static verification was not consumed');
 compatibilityBoundaries.push('static-request-verification-and-returned-limits-consumed');
 await reset('daemon-mismatch-amd');error='';try{await setTdp('ac',31,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}await settle();
 if(!error.includes('amd_tdp_readback_mismatch')||terminals()[0]?.event!=='tdp.failed'||calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length!==1||calls.some(c=>c.cmd==='shell.run'))throw Error('Strix Halo mismatch was hidden or replayed');
 compatibilityBoundaries.push('mismatch-is-explicit-and-no-write-replay');
 const writesBeforeRetry=calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length;
 let earlyRetry='';try{await setTdp('ac',31,{apply:true,save:false,source:'ui'});}catch(e){earlyRetry=String(e);}await settle();
 if(!earlyRetry.includes('backoff')||calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length!==writesBeforeRetry)throw Error('Existing TDP failure backoff was bypassed');
 compatibilityNow+=5001; // Existing 5000ms breaker, advanced only in this inert fixture.
 scenario='daemon-verified-amd';const recovered=await setTdp('ac',31,{apply:true,save:false,source:'ui'});await settle();if(!recovered)throw Error('Strix Halo mismatch permanently latched the next request');
 compatibilityBoundaries.push('new-explicit-request-recovers-without-permanent-latch');
 await reset('daemon-float-compat');await setTdp('ac',30,{apply:true,save:false,source:'autofloat'});await settle();
 if(!calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set'&&JSON.stringify(c.args.args)==='{"watts":30}')||calls.some(c=>c.cmd==='power.sourceSnapshot'||c.cmd==='registry.read'))throw Error('Strix Halo compatibility added high-frequency read work');
 compatibilityBoundaries.push('float-stays-watts-only-no-extra-read-or-power-probe');Date.now=compatibilityRealNow;
 const report={checks,compatibilityBoundaries,failures:checks.filter(c=>!c.pass).length,scope:'REAL_FRONTEND_UNIFIED_ENTRY_WITH_OFFLINE_IPC_NO_PRODUCT_OR_HARDWARE',realHardwareExecuted:false};writeFileSync(join(base,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));process.exitCode=report.failures?1:0;
}

async function sharedSleepMain(){
 await settle();
 const originalResponder=(globalThis as any).__mockIpcResponder;
 let lifecycleFails=false,lifecycleUnknown=false,lifecycleScope:Record<string,unknown>|undefined;
 let denyResumeBeforeTransfer=false;
 let denyStartBeforeTransfer=false;
 let heldLifecycle:Promise<unknown>|null=null,settleOld:(value:unknown)=>void=()=>{};
 let heldCapability:Promise<unknown>|null=null,releaseCapability:()=>void=()=>{};
 (globalThis as any).__mockIpcResponder=(command:string,args:any)=>{
  if(command==='power.lifecycle'&&lifecycleFails)throw Error('fixture-current-power-reader-unavailable');
  if(command==='power.lifecycle'&&lifecycleUnknown)return {known:false,phase:'ready',generation:powerGeneration,hardwareWritesAllowed:false,inputReady:false};
  if(command==='power.lifecycle'&&heldLifecycle)return heldLifecycle;
  if(command==='power.lifecycle'&&lifecycleScope)return {...originalResponder(command,args),...lifecycleScope};
  if(command==='tdp.capability'&&heldCapability){calls.push({cmd:command,args});return heldCapability;}
  if(command==='tdpDaemon.request'&&args.op==='resume'&&denyResumeBeforeTransfer){
   calls.push({cmd:command,args});throw Error('TDP daemon resume power scope retired before dispatch (submitted=false)');
  }
  if(command==='tdpDaemon.start'&&denyStartBeforeTransfer){
   calls.push({cmd:command,args});throw Error('TDP daemon start power scope retired (submitted=false)');
  }
  return originalResponder(command,args);
 };
 const sentControl=()=>calls.some(c=>c.cmd==='shell.run'||c.cmd==='tdpMsi.set'||c.cmd==='tdpDaemon.request'&&c.args.op==='set');
 try{
  await reset('daemon-shared-reader-unavailable');lifecycleFails=true;calls=[];let error='';
  try{await setTdp('ac',29,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}await settle();
  check('shared-sleep-unavailable-reader-cannot-dispatch-watts',!!error&&!sentControl());
  lifecycleFails=false;calls=[];const healed=await reconcileTdpPowerSession();await settle();
  check('shared-sleep-fresh-ready-heals-without-replaying-old-watts',healed&&!sentControl()&&!hasScheduledTask('tdp-session-recovery'));
  calls=[];let applied=false;for(let i=0;i<10;i++)applied=await setTdp('ac',30,{apply:true,save:false,source:'autofloat'});await settle();
  check('shared-sleep-healed-new-requests-retain-cached-power-read',applied&&calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===10&&!calls.some(c=>c.cmd==='power.lifecycle'||c.cmd==='power.sourceSnapshot'));
  await reset('daemon-shared-explicit-unknown');lifecycleUnknown=true;calls=[];error='';try{await setTdp('ac',31,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}await settle();
  check('shared-sleep-explicit-unknown-remains-blocked',!!error&&!sentControl());
  lifecycleUnknown=false;await reset('daemon-shared-same-generation');
  const publish=(revision:number,suspendSerial:number,notificationPending:boolean)=>{
   lifecycleScope={publicationRevision:revision,observedNotificationSequence:revision,suspendSerial,notificationPending};
   emitMockIpcEvent('power.lifecycleChanged',{...originalResponder('power.lifecycle',{}),...lifecycleScope});
  };
  publish(100,1,false);await settle();calls=[];
  publish(101,1,true);const pending=await reconcileTdpPowerSession();error='';
  try{await setTdp('ac',31,{apply:true,save:false,source:'ui'});}catch(e){error=String(e);}
  check('shared-sleep-pending-notification-revokes-ready-before-tdp-dispatch',!pending&&!!error&&!sentControl());
  publish(102,1,false);await settle();
  heldLifecycle=new Promise(resolve=>{settleOld=resolve;});
  const oldRead=reconcileTdpPowerSession();await settle();heldLifecycle=null;
  publish(103,2,false);await settle();
  const sameGenerationHealed=await reconcileTdpPowerSession();
  settleOld({known:true,phase:'ready',generation:powerGeneration,suspendSerial:1,hardwareWritesAllowed:true,inputReady:true});
  check('shared-sleep-new-suspend-serial-releases-old-read-without-replaying-watts',sameGenerationHealed&&!await oldRead&&!sentControl());
  scenario='daemon-held-set';calls=[];
  const committed=setTdp('ac',32,{apply:true,save:false,source:'ui'});await settle();
  const finishWrite=holdSet as unknown as ((value:any)=>void);
  if(!finishWrite)throw Error('fixture did not hold committed set');
  try{publish(104,3,false);await settle();}
  finally{finishWrite({ok:true,rc:0});}
  check('shared-sleep-late-committed-write-settles-without-publishing-or-repeating',!await committed&&
    calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1&&tdpRuntimeStore.get().status!=='applied');
  await reset('daemon-shared-held-capability');
  heldCapability=new Promise(resolve=>{releaseCapability=()=>resolve({provider:'default',selected:false,ready:true,minPL1:2,maxPL1:200});});
  const previousOwner=resumeTdpDaemonAfterWake(true);await settle();
  const waiting=calls.filter(c=>c.cmd==='tdp.capability').length===1&&
    !calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume');
  publish(105,4,false);await settle();
  const currentOwner=resumeTdpDaemonAfterWake(true);await settle();
  releaseCapability();
  const [oldAccepted,currentAccepted]=await Promise.all([previousOwner,currentOwner]);
  check('shared-sleep-late-capability-cannot-dispatch-through-the-next-owner',waiting&&!oldAccepted&&currentAccepted&&
    calls.filter(c=>c.cmd==='tdp.capability').length===1&&
    calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume').length===1&&!sentControl());
  heldCapability=null;
  await reset('daemon-shared-same-suspend-sequence');
  publish(106,5,false);await settle();
  const oldReady={...originalResponder('power.lifecycle',{}),...lifecycleScope};
  const oldReply=holdMockIpcReply('power.lifecycle');
  let retired:boolean|undefined,fresh:boolean|undefined;
  const staleOwner=reconcileTdpPowerSession().then(value=>{retired=value;return value;});await settle();
  if(!oldReply.captured())throw Error('fixture did not capture the old lifecycle request');
  calls=[];
  publish(107,5,false);
  const freshOwner=reconcileTdpPowerSession().then(value=>{fresh=value;return value;});await settle();
  const releasedWithoutOldReply=retired===false&&fresh===true;
  oldReply.release(oldReady);await Promise.all([staleOwner,freshOwner]);
  check('shared-sleep-new-sequence-retires-a-held-read-before-its-reply',releasedWithoutOldReply&&!sentControl());

  // A new call can itself receive an old Ready response after the event.
  heldLifecycle=Promise.resolve({...oldReady,publicationRevision:107});
  calls=[];
  const acceptedStale=await reconcileTdpPowerSession();await settle();
  heldLifecycle=null;
  check('shared-sleep-same-revision-old-sequence-cannot-confirm-recovery',!acceptedStale&&!sentControl());
  calls=[];
  const sequenceHealed=await reconcileTdpPowerSession();
  const newWrite=await setTdp('ac',33,{apply:true,save:false,source:'ui'});await settle();
  check('shared-sleep-current-sequence-admits-one-new-write-without-helper-rebuild',sequenceHealed&&newWrite&&
    calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').length===1&&
    !calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume'||c.cmd==='shell.run'));

  // Advance the clock used for the existing 30s slot, without expiring IPC.
  function runRecoverySlot(){
   const fixtureGlobal=globalThis as any,originalClock=fixtureGlobal.performance;
   fixtureGlobal.performance={now:()=>originalClock.now()+31000};
   let runs=0;
   const stop=registerScheduledTask('tdp-fixture-following-work',60000,()=>{runs++;},{runImmediately:true});
   return {runs:()=>runs,stop(){stop();fixtureGlobal.performance=originalClock;}};
  }
  for(const off of [false,true]){
   await reset('daemon-shared-scheduled-capability');
   publish(off?110:108,off?7:6,false);await settle();
   ready=false;await primeTdpSession(undefined,{startHelper:false});ready=true;
   if(!hasScheduledTask('tdp-session-recovery'))throw Error('fixture did not queue TDP recovery');
   const oldCapability=holdMockIpcReply('tdp.capability'),slot=runRecoverySlot();
   const retiredCapability={provider:'default',selected:false,ready:false,minPL1:2,maxPL1:200};
   try{
    await settle();
    if(!oldCapability.captured()||slot.runs()!==0)throw Error('fixture did not hold the scheduled capability read');
    calls=[];
    if(off)await stopTdpDaemon();else publish(109,6,false);
    await settle();await settle();
    const released=slot.runs()===1&&!hasScheduledTask('tdp-session-recovery')&&calls.filter(c=>c.cmd==='tdp.capability').length===(off?0:1);
    oldCapability.release(retiredCapability);await settle();
    check(off?'shared-sleep-off-releases-scheduled-capability-without-retry':'shared-sleep-new-sequence-releases-scheduled-capability-before-old-reply',
      released&&slot.runs()===1&&!hasScheduledTask('tdp-session-recovery')&&!sentControl());
   }finally{oldCapability.release(retiredCapability);slot.stop();}
  }

  await reset('daemon-pending-resume');publish(111,8,false);await settle();
  if(!await primeTdpSession())throw Error('fixture did not prime the helper');
  invalidateTdpPowerSession('resuming',powerGeneration,true);
  calls=[];
  const slot=runRecoverySlot();
  let resumeAck:((value:any)=>void)|null=null;
  try{
   await settle();resumeAck=holdResume;
   if(!resumeAck||slot.runs()!==0)throw Error('fixture did not hold the scheduled helper resume');
   scenario='daemon-shared-scheduled-resume';powerGeneration=2;publish(112,9,false);
   await settle();await settle();
   const resumes=()=>calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume').map(c=>c.args.args.generation).join(',');
   const held=slot.runs()===0&&resumes()==='1,2';
   resumeAck({ok:true,rc:0,result:{reinitialized:true,resumeGeneration:1}});await settle();
   check('shared-sleep-scheduled-submitted-resume-settles-before-releasing-queue',held&&slot.runs()===1&&resumes()==='1,2'&&!sentControl());
  }finally{resumeAck?.({ok:false,rc:6});slot.stop();}
  await reset('daemon-shared-direct-denial');powerGeneration=2;publish(113,10,false);await settle();
  if(getSharedPowerLifecycle()?.observedNotificationSequence!==113||getSharedPowerLifecycle()?.hardwareWritesAllowed!==true)
   throw Error('fixture did not establish the public Ready before the missed suspend');
  calls=[];
  phase='suspended';lifecycleScope={publicationRevision:114,observedNotificationSequence:114,suspendSerial:11};
  const missedSuspend=await reconcileTdpPowerSession();await settle();
  const publicDenial=getSharedPowerLifecycle();
  check('shared-sleep-direct-denial-retires-the-public-ready',!missedSuspend&&publicDenial?.phase==='suspended'&&
    publicDenial.suspendSerial===11&&publicDenial.observedNotificationSequence===114&&
    publicDenial.hardwareWritesAllowed===false&&!sentControl());
  phase='ready';publish(115,11,false);await settle();
  const directDenialHealed=await reconcileTdpPowerSession();
  check('shared-sleep-direct-denial-heals-without-replaying-watts',directDenialHealed&&!sentControl());

  await reset('daemon-shared-missed-cycle-ready');powerGeneration=2;publish(116,12,false);await settle();
  const beforeMissedCycle=getSharedPowerLifecycle();
  if(beforeMissedCycle?.suspendSerial!==12||beforeMissedCycle.hardwareWritesAllowed!==true)
   throw Error('fixture did not establish the old public Ready');
  calls=[];
  const directReady=holdMockIpcReply('power.lifecycle');
  const firstReader=reconcileTdpPowerSession();await settle();
  if(!directReady.captured())throw Error('fixture did not capture the TDP reconciliation read');
  const publicConfirmation=holdMockIpcReply('power.lifecycle');
  try{
   lifecycleScope={publicationRevision:117,observedNotificationSequence:117,suspendSerial:13};
   const nextReady={...originalResponder('power.lifecycle',{}),...lifecycleScope};
   directReady.release(nextReady);await settle();
   const provisional=getSharedPowerLifecycle();
   const retired=!await firstReader&&publicConfirmation.captured()&&provisional?.scopeReadbackPending===true&&
     provisional.suspendSerial===12&&provisional.hardwareWritesAllowed===false&&!sentControl();
   let earlyWrite=false;
   if(publicConfirmation.captured()){
    try{earlyWrite=await setTdp('ac',29,{apply:true,save:false,source:'ui'});}catch{/* gated */}
   }
   const closedUntilConfirmation=!earlyWrite&&!sentControl();
   publicConfirmation.release(nextReady);await settle();
   const confirmed=getSharedPowerLifecycle();
   const continuedWithoutReplay=calls.some(c=>c.cmd==='power.lifecycle')&&!hasScheduledTask('tdp-session-recovery')&&!sentControl();
   check('shared-sleep-direct-new-ready-needs-public-confirmation',retired&&closedUntilConfirmation&&continuedWithoutReplay&&
    confirmed?.suspendSerial===13&&confirmed.observedNotificationSequence===117&&confirmed.hardwareWritesAllowed===true);

   heldLifecycle=Promise.resolve({...nextReady,observedNotificationSequence:116,suspendSerial:12});
   const oldAccepted=await reconcileTdpPowerSession();
   heldLifecycle=Promise.resolve({...nextReady,publicationRevision:116});
   const oldRevisionAccepted=await reconcileTdpPowerSession();
   heldLifecycle=Promise.resolve({...nextReady,suspendSerial:undefined,observedNotificationSequence:118,publicationRevision:118});
   const incompleteAccepted=await reconcileTdpPowerSession();
   heldLifecycle=null;
   check('shared-sleep-stale-or-incomplete-ready-cannot-change-confirmed-scope',!oldAccepted&&!oldRevisionAccepted&&!incompleteAccepted&&
    getSharedPowerLifecycle()?.observedNotificationSequence===117&&!sentControl());
   calls=[];
   const duplicateAccepted=await reconcileTdpPowerSession();await settle();
   check('shared-sleep-duplicate-ready-does-not-start-public-confirmation',duplicateAccepted&&
    calls.filter(c=>c.cmd==='power.lifecycle').length===1&&!sentControl());
   calls=[];
   let newWrite=false;
   try{newWrite=await setTdp('ac',34,{apply:true,save:false,source:'ui'});}catch{/* record a failed assertion below */}
   await settle();
   check('shared-sleep-confirmed-new-scope-admits-only-the-new-target',newWrite&&
    calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set').map(c=>c.args.args.watts).join(',')==='34'&&
    !calls.some(c=>c.cmd==='power.lifecycle'||c.cmd==='shell.run'||c.cmd==='tdpMsi.set'));
   // A previously successful same-generation helper ping cannot settle an
   // attempt Native explicitly rejected before sending it to the pipe.
   calls=[];resumedGeneration=powerGeneration;denyResumeBeforeTransfer=true;
   const denied=await resumeTdpDaemonAfterWake(true);
   const daemonOps=calls.filter(c=>c.cmd==='tdpDaemon.request').map(c=>c.args.op);
   const sentScope=calls.find(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume')?.args.args.powerScope;
   check('shared-sleep-resume-sends-the-original-public-scope',JSON.stringify(sentScope)==='[2,13,117]');
   check('shared-sleep-unsent-resume-cannot-borrow-an-old-ping',!denied&&daemonOps.join(',')==='ping,resume'&&!sentControl());
  }finally{denyResumeBeforeTransfer=false;directReady.release(null);publicConfirmation.release(null);}
  await reset('daemon-startup-on-demand');demandHelperStarted=false;powerGeneration=2;publish(118,14,false);await settle();calls=[];
  denyStartBeforeTransfer=true;
  const cancelledStart=await setTdp('ac',35,{apply:true,save:false,source:'ui'});
  check('shared-sleep-denied-helper-start-does-not-fall-back-to-cli',!cancelledStart&&!sentControl()&&
   calls.filter(c=>c.cmd==='tdpDaemon.start').length===1&&JSON.stringify(calls.find(c=>c.cmd==='tdpDaemon.start')?.args.powerScope)==='[2,14,118]');
  denyStartBeforeTransfer=false;
  const oldPing=holdMockIpcReply('tdpDaemon.request');calls=[];
  const oldStart=ensureTdpDaemon();
  try {
   await settle();if(!oldPing.captured())throw Error('fixture did not hold previous helper ping');
   publish(119,15,false);await settle();
   const nextStart=ensureTdpDaemon();await settle();
   const noEarlyLaunch=!calls.some(c=>c.cmd==='tdpDaemon.start');
   oldPing.release({ok:false,rc:7});
   const [oldStarted,nextStarted]=await Promise.all([oldStart,nextStart]);
   const starts=calls.filter(c=>c.cmd==='tdpDaemon.start');
   check('shared-sleep-retired-start-probe-hands-off-to-the-current-scope',noEarlyLaunch&&!oldStarted&&nextStarted&&!sentControl()&&
    starts.length===1&&JSON.stringify(starts[0].args.powerScope)==='[2,15,119]');
  }finally{oldPing.release({ok:false,rc:7});}
  calls=[];
  publish(120,16,false);await settle();
  const continued=await reconcileTdpPowerSession();await settle();
  const retryResumes=calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume');
  const continuedOnce=continued&&!sentControl()&&retryResumes.length===1&&
   JSON.stringify(retryResumes[0].args.args.powerScope)==='[2,16,120]';
  if(!continuedOnce)console.error('coalesced TDP recovery',JSON.stringify({continued,shared:getSharedPowerLifecycle(),calls}));
  check('shared-sleep-coalesced-same-generation-ready-rebuilds-owned-helper-once',continuedOnce);
  calls=[];
  const sharedResponder=(globalThis as any).__mockIpcResponder;
  let settledSerial=16;
  (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
   if(cmd==='tdpDaemon.request'&&args.op==='resume'){
    calls.push({cmd,args});throw Error('fixture response lost');
   }
   if(cmd==='tdpDaemon.request'&&args.op==='ping'){
    calls.push({cmd,args});return {ok:true,rc:0,result:{reinitialized:true,resumeGeneration:2,resumeSuspendSerial:settledSerial}};
   }
   return sharedResponder(cmd,args);
  };
  try{
   publish(121,17,false);await settle();
   const acceptedOldReceipt=await resumeTdpDaemonAfterWake(true);
   check('shared-sleep-old-helper-receipt-cannot-settle-current-suspend',!acceptedOldReceipt&&!sentControl()&&
    calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='resume').length===1);
   calls=[];settledSerial=17;
   const acceptedCurrentReceipt=await resumeTdpDaemonAfterWake(true);
   check('shared-sleep-current-helper-receipt-settles-a-lost-response',acceptedCurrentReceipt&&!sentControl()&&
    calls.filter(c=>c.cmd==='tdpDaemon.request').map(c=>c.args.op).join(',')==='ping');
  }finally{(globalThis as any).__mockIpcResponder=sharedResponder;}

  calls=[];
  (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
   if(cmd==='tdpDaemon.request'&&args.op==='set'){
    calls.push({cmd,args});throw Error('TDP daemon request power scope retired before dispatch (submitted=false)');
   }
   return sharedResponder(cmd,args);
  };
  let oldWrite:boolean|undefined;
  try{oldWrite=await setTdp('ac',36,{apply:true,save:false,source:'ui'});}catch{/* old rejection classification */}
  finally{(globalThis as any).__mockIpcResponder=sharedResponder;}
  const rejectedWrite=calls.find(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set');
  check('shared-sleep-unsent-daemon-set-is-scoped-and-does-not-poison-session',oldWrite===false&&
   JSON.stringify(rejectedWrite?.args.powerScope)==='[2,17,121]'&&!calls.some(c=>c.cmd==='shell.run'));
  calls=[];
  let recoveredWrite=false;
  try{recoveredWrite=await setTdp('ac',37,{apply:true,save:false,source:'ui'});}catch{/* record a failed assertion below */}
  check('shared-sleep-new-daemon-set-after-unsent-rejection-uses-healthy-session',recoveredWrite&&
   calls.filter(c=>c.cmd==='tdpDaemon.request').map(c=>c.args.op).join(',')==='set'&&
   calls.some(c=>c.cmd==='tdpDaemon.request'&&c.args.args.watts===37)&&!calls.some(c=>c.cmd==='shell.run'||c.cmd==='tdpDaemon.start'));

  for(const msi of [true,false]){
   await reset(msi?'msi-shared-write':'cli-shared-write');powerGeneration=2;
   publish(msi?121:123,msi?17:19,false);await settle();
   const route=msi?'tdpMsi.set':'shell.run';
   const previous=(globalThis as any).__mockIpcResponder;
   let refuse=true;
   (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
    if(cmd==='tdp.capability'&&msi)return {...previous(cmd,args),generation:2};
    if(cmd===route&&refuse){
     calls.push({cmd,args});
     if(msi)return {ok:false,rc:6,submitted:false,partial:false,outcomeUnknown:false,readbackMatched:false};
     throw Error('TDP CLI power scope retired before dispatch (submitted=false)');
    }
    return previous(cmd,args);
   };
   const scopeOf=({args}:any)=>msi?args.powerScope:[args.expectedPowerGeneration,args.expectedPowerSuspendSerial,args.expectedPowerNotificationSequence];
   const publicationOf=({args}:any)=>msi?args.powerPublicationRevision:args.expectedPowerPublicationRevision;
   try{
    calls=[];let first:boolean|undefined;
    try{first=await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'ui'});}catch{/* observe original failure below */}
    const previousRequests=calls.filter(c=>c.cmd===route);
    const retired=first===false&&previousRequests.length===1&&JSON.stringify(scopeOf(previousRequests[0]))===(msi?'[2,17,121]':'[2,19,123]')&&publicationOf(previousRequests[0])===(msi?121:123);
    refuse=false;
    publish(msi?122:124,msi?18:20,false);await settle();calls=[];
    let next=false;
    try{next=await setTdp('ac',31,{apply:true,save:false,vendor:'intel',source:'ui'});}catch{/* record a failed assertion below */}
    const live=calls.filter(c=>c.cmd===route);
    check(msi?'shared-sleep-msi-writes-keep-original-scope-and-recover':'shared-sleep-cli-writes-keep-original-scope-and-recover',retired&&next&&live.length===1&&
     JSON.stringify(scopeOf(live[0]))===(msi?'[2,18,122]':'[2,20,124]')&&
     publicationOf(live[0])===(msi?122:124)&&
     !calls.some(c=>c.cmd===(msi?'shell.run':'tdpMsi.set')||c.cmd==='tdpDaemon.request'&&c.args.op==='set'));
   }finally{(globalThis as any).__mockIpcResponder=previous;}
  }
  await reset('daemon-shared-readmission');powerGeneration=2;
  publish(125,21,false);await settle();
  const prior = {...originalResponder('power.lifecycle',{}),...lifecycleScope};
  const reply = holdMockIpcReply('power.lifecycle');
  let staleResult:boolean|undefined,currentResult:boolean|undefined,revision=0;
  const stale = reconcileTdpPowerSession().then(value=>staleResult=value);
  await settle();
  if(!reply.captured())throw Error('fixture did not capture the old TDP read');
  const restored={...prior,publicationRevision:127};
  armTdpReadmission(value=>{
   revision=value;
   lifecycleScope={publicationRevision:127,observedNotificationSequence:125,suspendSerial:21,notificationPending:false};
   emitMockIpcEvent('power.lifecycleChanged',restored);
  });
  const previousRevision=getSharedPowerLifecycle()?.admissionRevision??0;
  calls=[];
  emitMockIpcEvent('power.lifecycleChanged',{...prior,publicationRevision:126,phase:'resuming',hardwareWritesAllowed:false,inputReady:false});
  const current=reconcileTdpPowerSession().then(value=>currentResult=value);
  await settle();
  const released=staleResult===false&&currentResult===true;
  reply.release(prior);
  await Promise.all([stale,current]);
  check('shared-sleep-same-scope-readmission-releases-old-tdp-read',revision>previousRevision&&released&&!sentControl());
  scenario='daemon-held-set';calls=[];
  const oldPower={scope:[2,21,125] as const,publication:127};
  const inFlight=setTdp('ac',32,{apply:true,save:false,power:oldPower});await settle();
  const complete=holdSet as unknown as ((value:unknown)=>void)|null;
  if(!complete)throw Error('fixture did not capture original publication write');
  const queued=setTdp('ac',33,{apply:true,save:false,power:oldPower});
  lifecycleScope={publicationRevision:128,observedNotificationSequence:125,suspendSerial:21,notificationPending:false};
  emitMockIpcEvent('power.lifecycleChanged',{...restored,publicationRevision:128});await settle();
  scenario='daemon-shared-readmission';complete({ok:true,rc:0});
  const oldResults=await Promise.all([inFlight,queued]);
  const newResult=await setTdp('ac',34,{apply:true,save:false});
  const writes=calls.filter(c=>c.cmd==='tdpDaemon.request'&&c.args.op==='set');
  check('shared-sleep-same-scope-publication-retires-queued-watts-and-late-receipt',oldResults.every(result=>!result)&&newResult&&
   JSON.stringify(writes.map(c=>[c.args.args.watts,c.args.powerScope,c.args.powerPublicationRevision]))===JSON.stringify([[32,[2,21,125],127],[34,[2,21,125],128]]));

  const priorWatts=tdpRuntimeStore.get();
  check('shared-sleep-generation-only-control-has-confirmed-old-watts',priorWatts.status==='applied'&&priorWatts.watts===34);
  calls=[];
  powerGeneration=3;
  lifecycleScope={publicationRevision:129,observedNotificationSequence:125,suspendSerial:21,notificationPending:false};
  emitMockIpcEvent('power.lifecycleChanged',{...restored,...lifecycleScope,generation:3});
  const immediatePower=getSharedPowerLifecycle();
  const immediateWatts=tdpRuntimeStore.get();
  await settle();
  check('shared-sleep-generation-only-ready-retires-applied-watts-without-replay',
   immediatePower?.generation===3&&immediatePower.suspendSerial===21&&immediatePower.observedNotificationSequence===125&&
   immediateWatts.status==='unknown'&&immediateWatts.watts===null&&tdpRuntimeStore.get().status!=='applied'&&!sentControl());
 }finally{settleOld(null);releaseCapability();lifecycleFails=lifecycleUnknown=false;(globalThis as any).__mockIpcResponder=originalResponder;await stopTdpDaemon();}
 const report={checks,failures:checks.filter(c=>!c.pass).length,selection:'shared-sleep-only',scope:'REAL_FRONTEND_UNIFIED_ENTRY_WITH_OFFLINE_IPC_NO_PRODUCT_OR_HARDWARE',realHardwareExecuted:false};writeFileSync(join(base,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));process.exitCode=report.failures?1:0;
}

async function diagnosticDeliveryMain(){
 await settle();
 // The two original logging/control-boundary assertions are reused verbatim.
 await reset('log-fails');logFails=true;const failures=tdpDiagnosticDeliveryFailures();const success=await setTdp('ac',30,{apply:true,save:false,vendor:'intel',source:'ui'});await settle();check('log-delivery-failure-never-changes-control-result',success&&tdpDiagnosticDeliveryFailures()>failures&&calls.filter(c=>c.cmd==='shell.run').length===1);
 await reset('operator-marker');markTdpOperatorMode('MSI Center M 智能模式');await settle();check('operator-marker-never-changes-mode-or-hardware',calls.length===1&&calls[0].cmd==='tdp.observe'&&rows[0].event==='tdp.operator-marker');
 const originalResponder=(globalThis as any).__mockIpcResponder;
 const replyWith=(value:unknown)=>{(globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{
   if(cmd!=='tdp.observe')return originalResponder(cmd,args);
   calls.push({cmd,args});rows.push(...structuredClone(args.events??[args]));return value;
 };};
 let before=tdpDiagnosticDeliveryEvidence();replyWith({ok:false});markTdpOperatorMode('YMCC 自动优化');await settle();
 let after=tdpDiagnosticDeliveryEvidence();
 check('operator-marker-native-not-ok-receipt-is-counted',after.nativeNotOkRequests===before.nativeNotOkRequests+1&&after.nativeNotOkRows===before.nativeNotOkRows+1&&after.unconfirmedRows===before.unconfirmedRows+1&&after.inFlightRequests===0);
 before=after;
 for(const value of [null,{},true,{ok:null},{ok:1},{ok:'true'}]){replyWith(value);markTdpOperatorMode('YMCC 自动优化');await settle();}
 after=tdpDiagnosticDeliveryEvidence();
 check('unrecognized-replies-never-count-as-accepted-ingress',after.unrecognizedReplyRequests===before.unrecognizedReplyRequests+6&&after.unconfirmedRows===before.unconfirmedRows+6&&after.ackAcceptedRequests===before.ackAcceptedRequests);
 before=after;replyWith({ok:true});calls=[];rows=[];
 const trace=beginTdpObservation({source:'ui',requestedW:30,clampedW:null,requestedMode:'ac',observedMode:'ac',apply:true,save:false});
 for(let i=0;i<16;i++)trace.emit('tdp.route-selected',{route:'fixture-only',ordinal:i});
 trace.emit('tdp.completed',{hardwareCommandReturned:'not-observed',readbackMatched:'not-observed'});await settle();after=tdpDiagnosticDeliveryEvidence();
 check('original-sixteen-row-batches-and-causal-order-unchanged',calls.length===3&&calls[1].args.events.length===16&&rows.length===18&&rows[0].event==='tdp.request'&&rows[17].event==='tdp.completed'&&rows.every(r=>r.detail.operationId===trace.context.operationId));
 check('accepted-ingress-counts-rows-separately-from-requests',after.ackAcceptedRequests===before.ackAcceptedRequests+3&&after.ackAcceptedRows===before.ackAcceptedRows+18&&after.inFlightRows===0&&after.nativeWriteOutcome==='UNKNOWN');
 before=after;
 (globalThis as any).__mockIpcResponder=(cmd:string,args:any)=>{if(cmd!=='tdp.observe')return originalResponder(cmd,args);calls.push({cmd,args});throw Error('fixture-diagnostic-rejected');};
 markTdpOperatorMode('YMCC 自动优化');await settle();after=tdpDiagnosticDeliveryEvidence();
 check('invoke-rejection-isolated-from-control-and-releases-admission',after.invokeRejectedRequests===before.invokeRejectedRequests+1&&after.unconfirmedRows===before.unconfirmedRows+1&&after.inFlightRequests===0);
 const view=(globalThis as any).window.chrome.webview,post=view.postMessage;
 const held:Array<{id:number;cmd:string;args:unknown}>=[];
 const pendingProbe=(globalThis as any).__tdpLoggingFixturePendingCount as (()=>number)|undefined;
 check('diagnostic-admission-is-quiescent-before-lost-reply-boundary',after.inFlightRequests===0&&(!pendingProbe||pendingProbe()===0));
 before=after;calls=[];
 view.postMessage=(message:{id:number;cmd:string;args:unknown})=>{if(message.cmd==='tdp.observe'){held.push(message);return;}post.call(view,message);};
 let timerCalls=0;const oldTimeout=globalThis.setTimeout,oldInterval=globalThis.setInterval;
 (globalThis as any).setTimeout=(...args:any[])=>{++timerCalls;return (oldTimeout as any)(...args);};
 (globalThis as any).setInterval=(...args:any[])=>{++timerCalls;return (oldInterval as any)(...args);};
 try{for(let i=0;i<32+50000;i++)markTdpOperatorMode('YMCC 自动优化');}
 finally{globalThis.setTimeout=oldTimeout;globalThis.setInterval=oldInterval;}
 after=tdpDiagnosticDeliveryEvidence();
 check('lost-replies-bound-native-posts-and-bridge-pending-without-timers',held.length===32&&after.maxInFlightRequests===32&&after.inFlightRequests===32&&after.inFlightRows===32&&timerCalls===0&&(!pendingProbe||pendingProbe()===32));
 check('capacity-rejection-is-counted-without-adding-promises-or-requests',after.capacityRejectedRequests===before.capacityRejectedRequests+50000&&after.capacityRejectedRows===before.capacityRejectedRows+50000&&after.unconfirmedRows===before.unconfirmedRows+50000&&after.highWaterRequests===32&&calls.length===0);
 const snapshot=tdpDiagnosticDeliveryEvidence();snapshot.capacityRejectedRows=0;
 check('export-snapshot-is-a-copy-and-does-not-reset-sender-capacity',tdpDiagnosticDeliveryEvidence().capacityRejectedRows===after.capacityRejectedRows&&tdpDiagnosticDeliveryEvidence().inFlightRequests===32);
 view.postMessage=post;replyWith({ok:true});
 emitMockIpcEvent('webview.recovering',{reason:'fixture-existing-recovery-rejection'});await settle();after=tdpDiagnosticDeliveryEvidence();
 check('existing-WebView-rejection-settles-all-borrowed-diagnostic-promises',after.inFlightRequests===0&&after.inFlightRows===0&&after.invokeRejectedRows===before.invokeRejectedRows+32&&(!pendingProbe||pendingProbe()===0));
 const recoveryEventCommands=calls.map(c=>c.cmd);calls=[];
 before=after;markTdpOperatorMode('YMCC 自动优化');await settle();after=tdpDiagnosticDeliveryEvidence();
 check('later-explicit-diagnostic-admitted-without-replay-or-counter-refund',after.ackAcceptedRequests===before.ackAcceptedRequests+1&&after.unconfirmedRows===before.unconfirmedRows&&after.capacityRejectedRows===before.capacityRejectedRows&&after.inFlightRequests===0&&calls.length===1);
 check('diagnostic-only-burst-never-sends-hardware-probe-or-control-command',calls.every(c=>c.cmd==='tdp.observe')&&after.requestRecoveryTriggered===false&&after.snapshotAtomicWithNative===false);
 check('legacy-failure-counter-keeps-current-unconfirmed-row-total',tdpDiagnosticDeliveryFailures()===after.unconfirmedRows&&JSON.stringify(after).length<2048);
 (globalThis as any).__mockIpcResponder=originalResponder;
 const report={checks,failures:checks.filter(c=>!c.pass).length,selection:'diagnostic-delivery-only',bridgePendingProbeUsed:!!pendingProbe,
   evidence:after,recoveryEventCommands,scope:'REAL_TDP_DIAGNOSTIC_SENDER_AND_TWO_ORIGINAL_CONTROL_BOUNDARIES_WITH_INERT_IPC',realHardwareExecuted:false};
 writeFileSync(join(base,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));process.exitCode=report.failures?1:0;
}

const diagnosticDeliveryOnly=process.argv.includes('--diagnostic-delivery-only');
if(diagnosticDeliveryOnly&&process.argv.includes('--shared-sleep-only'))throw Error('Incompatible diagnostic selection');
const stopPowerSource = diagnosticDeliveryOnly ? () => {} : startForegroundPowerSourceRefresh(() => {});
(diagnosticDeliveryOnly?diagnosticDeliveryMain():process.argv.includes('--shared-sleep-only')?sharedSleepMain():main()).catch(e=>{console.error(`TDP fixture failed in ${scenario}: ${e?.stack ?? e}`);process.exitCode=1;}).finally(stopPowerSource);
