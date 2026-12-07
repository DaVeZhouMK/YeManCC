export function isolatePublicReadyConsumers(before){
 const sharedFactPort=[['ipc_emit_shared_power_fact(state,sameFact,superseded,delivery.refusedFactReceivers)','((void)state,true)'],
  ['ipc_emit_shared_power_fact(state,sameFact&&delivery.mainPostRefused,superseded)','((void)state,true)'],
  ['ipc_emit_shared_power_fact(state,sameFact&&delivery.mainPostRefused)','((void)state,true)'],
  ['ipc_emit_shared_power_fact(state,delivery.mainPostRefused)','((void)state,true)']].find(([from])=>before.includes(from));
 if(before.includes('ipc_emit_shared_power_fact(')&&!sharedFactPort)throw Error('INPUT_PUBLIC_READY_UNKNOWN_FACT_PORT');
 if(sharedFactPort&&(before.split('ipc_emit_shared_power_fact(').length!==2||before.includes('ipc_emit("power.lifecycleChanged",state);')))
  throw Error('INPUT_PUBLIC_READY_AMBIGUOUS_FACT_PORT');
 const ports=[
  ['g_gameOverlay.sharedPowerChanged(power);','(void)power;'],
  ['radialOverlaySharedPowerChanged(power)','true'],
  ['(void)cpuUvTrialPowerChanged();','(void)0;'],
  ['focusIsolationSharedPowerChanged(power)','true'],
  ['if(!sgOfferStartupResume(power))readyDeferred=true;','(void)power;'],
  ['[&]{sgNotifyParkedWakeGameRecovery();}','[&]{/* non-Input consumer */}'],
  ['!inputCaptureResumeSensorsForPower()','false'],
  ['admitted?msiNativeForegroundSharedPowerReady(power):msiNativeForegroundSharedPowerBoundary(power)','true'],
  ['SleepRecoveryAuto::powerReady(power.generation);','(void)power;'],
  ['steamOriginalRecoveryPowerReady(power.generation);','(void)power;'],
  ['ymcc::lossless::runtimeMonitor().powerChanged();','(void)0;'],
  ['SteamControllerCursor::power(power);','(void)power;'],
  ['ymcc::screenpads::ownerSharedPowerChanged(power);','(void)power;'],
  ['monitorSharedPowerChanged();','(void)0;'],
  ['fanHostPhysicalWakeCurrent()','false'],
  ['admitted?fanHostScheduleEmergencyResume(power.generation):fanHostPublishPhysicalWake(fanGeneration,true)','FanReadyDelivery::Idle'],
  ['cssDeferred=!steamAppearancePublicReady(power.generation,&power);','cssDeferred=false;'],
  ['nativeAyaLightingPublicReady(power)','true'],
  ['projectPowerSourceRecovery(window,power)','true'],
  ['deckySidebarRecheckPublicReady(power)','true'],
  ['steamWallpaperForegroundSharedPowerChanged(power)','true'],
  ...(sharedFactPort?[sharedFactPort]:
   [['ipc_emit("power.lifecycleChanged",state);','(void)state;']])
 ];
 // Exact local ports only. The projection reads the original authority and
 // invokes the actual Input delivery; unrelated owners do not run on this lane.
 let after=before;const edits=[];
 for(const [from,to] of ports){
  const locations=after.split(from).length-1;
  if(locations!==(from.includes('sgNotifyParkedWakeGameRecovery')?2:1))throw Error('INPUT_PUBLIC_READY_PORT_CHANGED:'+from);
  const marker=`/* input-fixture-port:${edits.length} */${to}`;
  after=after.split(from).join(marker);edits.push({from,marker,locations});
 }
 let restored=after;for(const {from,marker,locations} of edits){if(restored.split(marker).length!==locations+1)throw Error('INPUT_PUBLIC_READY_PORT_REVERSE_CHANGED');restored=restored.split(marker).join(from);}
 if(restored!==before)throw Error('INPUT_PUBLIC_READY_NONPORT_CHANGE');
 return {after,edits};
}

export function isolatePublicPcWakeFanout(before){
 const ports=[
  'steamAppearanceResumeCommitted(generation);',
  'ymcc::screenpads::ownerResumeReady(generation);',
  'msiVisibilityObserverWakeReady(generation);',
  'inputHostQueueSubmitStatsJob("wake-recover");',
 ];
 let after=before;
 for(const [i,port] of ports.entries()){
  if(after.split(port).length!==2)throw Error('INPUT_PUBLIC_PC_WAKE_PORT_CHANGED:'+port);
  after=after.replace(port,`(void)0; /* input-fixture-pc-wake-port:${i} */`);
 }
 const registration=[
  ['progress.rawOk=gamepadRegisterRawInput();','progress.rawOk=fixturePcRegisterRawInput(false);'],
  ['recovery.gamepad.rawOk=gamepadRegisterRawInput(true);','recovery.gamepad.rawOk=fixturePcRegisterRawInput(true);'],
  ['(void)rogRecoverBindSerialized("resume",generation,&dispatched,admitted);','(void)0;'],
  ['try{rogEnsureXboxFaceEnabled("resume");}','try{(void)0;}'],
  ['[&]{ipc_emit("power.resumed", {','[&]{fixturePcObserveResumed({'],
 ];
 for(const [from,to] of registration){
  if(after.split(from).length!==2)throw Error('INPUT_PUBLIC_PC_WAKE_PORT_CHANGED:'+from);
  after=after.replace(from,to);
 }
 return after;
}
