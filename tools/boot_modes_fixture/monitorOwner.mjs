import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {pathToFileURL} from 'node:url';import {importBootMemoryModule,require} from './harness.mjs';
export async function compileMonitorOwner(out,{inMemory=false,diskEditor=false}={}){
 const root=process.cwd();
 const memory=String.raw`
 import {assertBootPreferenceOwner,bootStartupReceiptOwner} from ACTUAL_OWNER;
 import {captureSharedPowerPublicationPermit as captureRealPower} from ACTUAL_POWER;
 import {steamSettings as realSteamSettings} from ACTUAL_STEAM;
 export const state={settings:null,effects:[],prefEvents:[],applyEvents:[],applying:[],backend:false,layout:'Empty.ovl',ownerReads:0,rtssReads:0,global:false,hook:async()=>{},block:null};
 export function cachedBootStartupReceiptOwner(){return state.settings?bootStartupReceiptOwner(state.settings):undefined;}
 state.power={known:true,phase:'ready',generation:2,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1,hardwareWritesAllowed:true,notificationPending:false};
 export function captureSharedPowerPublicationPermit(){return captureRealPower(()=>state.power??null);}
 export async function confirmSharedPowerPublication(permit){await state.hook('power-confirm');return permit.current();}
 export async function loadSettings(){state.ownerReads++;return structuredClone(state.settings);}
 export async function loadScopedSettings(){await state.hook('scoped-read');return loadSettings();}
 export class SettingsPowerSuperseded extends Error {}
 export async function readSettingsSection(name){return structuredClone(state.settings[name]);}
 export async function updateSettings(mutator,options={},scope){scope?.check();if(options.bootContext)assertBootPreferenceOwner(state.settings,options);const doc=structuredClone(state.settings);mutator(doc);if(scope){state.wire={powerScope:scope.powerScope,powerPublicationRevision:scope.powerPublicationRevision};await state.hook('before-save');await scope.confirm();scope.check();}state.settings=doc;state.effects.push('settings-save');await state.hook('post-save');return structuredClone(doc);}
 export async function updateSettingsWithReceipt(mutator,select){return select(await updateSettings(mutator));}
 export class MonitorUnderlayWriteConflict extends Error {}
 export async function updateMonitorEditorWithReceipt(...args){
  if(!state.editorWrite)throw Error('Unexpected monitor editor writer');
  return state.editorWrite(...args);
 }
 export async function updateMonitorUnderlayWithReceipt(){throw Error('Unexpected monitor underlay writer');}
 export async function saveSettingsSection(){throw Error('Unexpected section writer');}
 export const deckySidebar={get:async()=>({steamKnown:true,steamRunning:true})};
 const steamState=()=>({ok:true,available:true,pending:false,applicationConfirmed:true,via:'live',liveConfirmed:true,position:0,detail:1,scale:1,saturation:1,opacity:1});
 export async function invoke(command,args){
  if(!state.steamWire||command!=='steam.settings.set')throw Error('Unexpected Steam IPC');
  state.steamWire.push(structuredClone(args));
  return applySteamPatch(args.monitor);
 }
 async function applySteamPatch(patch){const label=patch.position===0?'steam-hide':'steam-show';state.effects.push(label);await state.hook(label);return {...steamState(),...patch};}
 export const steamSettings={get:async()=>{if(state.block){const block=state.block;state.block=null;block.enter();await block.wait;}await state.hook('steam-read');return steamState();},applyMonitor:(patch,options,wire)=>state.steamWire?realSteamSettings.applyMonitor(patch,options,wire):applySteamPatch(patch)};
 export async function rtssRunning(){const label='rtss-read-'+(++state.rtssReads);await state.hook(label);return state.backend;}
 export async function toggleRtss(on){state.effects.push('rtss-toggle');state.backend=on;await state.hook('rtss-toggle');}
 export async function readRtssMonitorState(check){const layout=await readOverlayLayout();return {layout,visible:check?.(layout)===false?null:await monitorOn(layout)}};export async function readOverlayLayout(){await state.hook('layout-read');return state.layout;};export async function monitorOn(layout){return !!layout&&layout!=="Empty.ovl"}
 export async function readRtssZoom(){return 5;}
 export async function setOverlayLayout(template,zoom,current,power,options){
  if(options?.visibilityOnly){
   if(template!=='off')throw Error('Unexpected RTSS visibility-only request');
   if(current&&!await current())throw Error('RTSS_OUTPUT_REQUEST_EXPIRED');
   state.effects.push('rtss:hide-only');
   await state.hook('rtss-hide-only');
   return {mode:'hidden'};
  }
  const label=template==='off'?'rtss-hide':'rtss-show';state.effects.push('rtss:'+template);state.layout=template==='off'?'Empty.ovl':({'W':'YeManOBS-W-1.ovl','L':'YeManOBS-L-1.ovl','J':'YeManOBS-JJ-1.ovl'})[template];await state.hook(label);return {mode:'live'};
 }
 `.replace('ACTUAL_OWNER',JSON.stringify(root+'/src/bridge/bootModeGlobalPreferences.ts')).replace('ACTUAL_POWER',JSON.stringify(root+'/src/bridge/powerLifecycleState.ts')).replace('ACTUAL_STEAM',JSON.stringify(root+'/src/bridge/steamSettings.ts'));
 const editorExports=diskEditor?"export {monitorHudChoiceContext,monitorEditorContext,setCpuAlert} from './src/bridge/monitorHudModel.ts';export {setSettingsDirectory} from './src/bridge/settingsRepository.ts';":"export {monitorMasterChange} from './src/bridge/monitorOverview.ts';export {effectiveMonitorOutput,HUD_VISIBILITIES} from './src/bridge/monitorHudVisibility.ts';export {monitorEditorContext,MonitorVisibilityChanged,switchMonitorHudTemplate,selectMonitorStyle,setCpuAlert} from './src/bridge/monitorHudModel.ts';export {rememberOrdinaryBootPreferences} from './src/bridge/bootModeGlobalPreferences.ts';";
 const build=await require('esbuild').build({stdin:{contents:editorExports+"export * as monitor from './src/bridge/monitorOutput.ts';export {normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts';export {state} from 'monitor-owned-memory';",resolveDir:root,sourcefile:'monitor-owned-entry.ts',loader:'ts'},absWorkingDir:root,bundle:true,platform:'node',format:'esm',write:false,metafile:true,plugins:[{name:'monitor-memory',setup(b){
  b.onResolve({filter:/^\.\/performanceSchedule$/},args=>path.basename(args.importer)==='bootModePerformance.ts'
   ?{path:path.join(root,'tools/boot_modes_fixture/runtimePorts.ts')}:undefined);
  if(diskEditor){
   b.onResolve({filter:/^\.\/settingsRepository$/},()=>({path:path.join(root,'src/bridge/settingsRepository.ts')}));
   b.onResolve({filter:/^\.\/api$/},args=>args.importer.endsWith('settingsRepository.ts')?{path:path.join(root,'tools/boot_modes_fixture/diskApiPort.ts')}:undefined);
  }
  b.onResolve({filter:/^(monitor-owned-memory|\.\/settingsRepository|\.\/yeman|\.\/steamSettings|\.\/deckySidebar)$/},()=>({path:'terminal',namespace:'monitor-owned'}));b.onResolve({filter:/^\.\/(powerLifecycleState|ipc)$/},({importer,path})=>(path==='./powerLifecycleState'&&importer.endsWith('monitorOutput.ts')||path==='./ipc'&&importer.endsWith('steamSettings.ts'))?{path:'terminal',namespace:'monitor-owned'}:undefined);b.onLoad({filter:/.*/,namespace:'monitor-owned'},()=>({contents:memory,loader:'ts',resolveDir:root}));}}]});
 if(inMemory)return {build,m:await importBootMemoryModule('monitor-owner',build.outputFiles[0].contents)};
 const bundle=path.join(out,'monitor-owner.mjs');fs.writeFileSync(bundle,build.outputFiles[0].text,{flag:'wx'});
 return {build,m:await import(pathToFileURL(bundle))};
}
/** Same monitor editor and native settings guard, without a real display or game. */
export async function runLegacyMonitorEdits(out,native){
 const {createDiskRuntime}=await import('./diskSettings.mjs');
 const {displayOwnerDirectory,bootFixtureOutputFile}=await import('./harness.mjs');
 const root=displayOwnerDirectory(out),report=bootFixtureOutputFile(root,'legacy-monitor-edits.json');
 assert(native?.invoke&&!fs.existsSync(report),'Fresh evidence and an owned file helper required');
 const {m:owner}=await compileMonitorOwner(root,{inMemory:true,diskEditor:true});
 const rows=[],moduleDirectory=path.join(root,'editor-runtime');
 const pair=file=>[file,file+'.bak'].map(name=>createHash('sha256').update(fs.readFileSync(name)).digest('hex'));
 const modes=['global','xbox','steam','xbox-steam'];
 for(const mode of modes)for(const from of ['A','B'])for(const action of ['switch','crosshair','always','peer','cpu-alerts']){
  const key=mode+'-'+from+'-'+action,dir=path.join(root,key),to=from==='A'?'B':'A';
  assert(!fs.existsSync(dir),'Fresh monitor scenario required');
  const disk=await createDiskRuntime(dir,native,{moduleDirectory}),a=disk.a;
  const afterEdit=action==='always'?'always':'game-running',selected=action==='switch'?from:to;
  const legacy=(bank,revision,changed)=>{
   const banks={A:{visibility:'always',scale:.9,font:'system',textScale:1.1},B:{visibility:'always',scale:1.4,font:'mono',textScale:1.3}};
   if(changed)banks[from].visibility='game-running';
   return {enabled:true,output:'ymcc',ymccTemplate:bank,ymccTemplateRevision:revision,
    ymcc:structuredClone(banks[bank]),ymccTemplates:banks};
  };
  const initial=await a.repository.loadSettings(),doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
  doc.boot=doc.current=mode;doc.bootEnabled=true;doc.revision=7;
  doc.global.monitor.preferences=legacy(to,5,true);
  doc.activeSnapshot.monitor.preferences=legacy(from,4,false);
  const alerts=action==='cpu-alerts';
  const on=from==='A';
  const stale={popupEnabled:!on,cpuThrottleAlert:!on,cpuTemperatureAlert:!on,cpuTemperatureLimit:90};
  if(alerts){
   Object.assign(doc.global.monitor.preferences,stale);
   if(mode!=='global')doc.scenes[mode].overrides.monitor={preferences:{...stale,enabled:false}};
  }
  const seed=structuredClone(initial);
  seed.rtss.monitorOutput=legacy(to,5,true);
  if(alerts)Object.assign(seed.rtss.monitorOutput,stale);
  seed.extensions.bootModes=doc;
  seed.extensions.unrelatedMonitorPeer={keep:17};
  const before=disk.read();
  assert((await native.invoke(disk.file,{operation:'write',content:JSON.stringify(seed),baseline:before})).ok);
  owner.setSettingsDirectory(disk.config);
  const prefs=await owner.monitor.readMonitorOutputPreferences();
  assert.equal(prefs.ymccVisibility,'game-running',key);
  const scope=owner.monitorHudChoiceContext(prefs);
  const write=()=>owner.monitor.saveMonitorHudChoice(scope,action==='always'?{key:'visibility',value:'always'}:{key:'crosshair',value:'dot'});
  if(action==='peer'){
   disk.faults.holdWrite=true;
   const pending=write().then(()=>null,error=>String(error));
   try{
    const end=Date.now()+1500;
    while(!disk.faults.releaseWrite&&Date.now()<end)await new Promise(r=>setTimeout(r,2));
    assert(disk.faults.releaseWrite,'Editor did not submit the write');
    const baseline=disk.read(),peer=structuredClone(baseline);
    peer.rtss.monitorOutput=legacy(from,6,false);
    assert((await native.invoke(disk.file,{operation:'write',content:JSON.stringify(peer),baseline})).ok);
    const hashes=pair(disk.file);
    disk.faults.releaseWrite();
    assert.match(await pending,/监控|MONITOR/);
    assert.deepEqual(pair(disk.file),hashes,'Rejected edit changed main or backup');
    rows.push({key,rejected:true,hashes});continue;
   }finally{disk.faults.releaseWrite?.();await pending;}
  }
  const change={context:owner.monitorEditorContext(prefs),update(p){
    owner.setCpuAlert(p,'cpuThrottleAlert',on);
    owner.setCpuAlert(p,'cpuTemperatureAlert',on,on?85:undefined);
    p.popupEnabled=on;
  },matches:p=>p.popupEnabled===on&&p.cpuThrottleAlert===on&&p.cpuTemperatureAlert===on&&p.cpuTemperatureLimit===(on?85:90)};
  const edited=alerts?(await owner.monitor.saveMonitorEditorChanges(new Map([['cpu-alerts',change]]))).saved:action==='switch'?await owner.monitor.saveMonitorHudTemplate(from,6,()=>true):await write();
  const check=(raw,stage)=>{
   const label=key+'/'+stage;
   if(alerts)assert(change.matches(raw),label+' shared CPU alerts');
   assert.equal(raw.ymccVisibility,afterEdit,label);
   assert.equal(raw.ymcc.visibility,afterEdit,label);
   assert.equal(raw.ymccTemplate,selected,label);
   const prefs=owner.normalizeMonitorOutput(raw);
   for(const bank of ['A','B']){
    assert(!Object.hasOwn(raw.ymccTemplates[bank],'visibility'),label+'/'+bank+': obsolete timing remained on disk');
    const {scale,font,textScale}=prefs.ymccTemplates[bank];
    assert.deepEqual([scale,font,textScale],bank==='A'?[.9,'system',1.1]:[1.4,'mono',1.3],label+'/'+bank);
   }
   if(action==='crosshair')assert.equal(prefs.ymcc.crosshair,'dot',label);
  };
  check(edited,'receipt');
  const saved=disk.read();check(saved.rtss.monitorOutput,'disk');check(saved.extensions.bootModes.global.monitor.preferences,'global');
  assert.deepEqual(saved.extensions.bootModes.scenes,doc.scenes);
  const bootId='fixture-windows-boot-2';
  assert((await disk.startup(bootId,'fixture-next-native')).ok);
  const fresh=await disk.moduleAt('reopened'),q=fresh.ports;
  Object.assign(q.settings,await fresh.repository.loadSettings());q.state.monitor=structuredClone(q.settings.rtss.monitorOutput);
  q.hooks.bootIdentity=()=>bootId;
  q.hooks.monitorWriter=(value,options,power)=>owner.monitor.saveMonitorOutputPreferences(value,options,power);
  try{
   await fresh.boot.restoreSelectedBootMode();
   const final=disk.read(),calls=q.calls.filter(row=>row.op==='monitor.apply');
   assert.equal(calls.length,1,key+': '+JSON.stringify(final.extensions.bootModesStartupResult?.modules?.monitor));
   check(calls[0].value,'applied');check(final.rtss.monitorOutput,'after startup');
   check(final.extensions.bootModes.global.monitor.preferences,'after startup global');
   assert.equal(final.extensions.unrelatedMonitorPeer.keep,17);
   assert.deepEqual(final.extensions.bootModes.scenes,doc.scenes);
   const again=await disk.moduleAt('again'),loaded=await again.boot.loadBootModes({editorOnly:true});
   check(again.model.resolveBootMode(loaded.document,mode).monitor.preferences,'reopened');
   rows.push({key,selected,timing:afterEdit,applies:calls.length,hashes:pair(disk.file)});
  }finally{fresh.boot.cancelBootModeLaunches();fresh.boot.cancelBootModeDeferredMouse();}
 }
 const result={pass:true,rows,scope:'Isolated native file IO, editor guard, boot policy and fresh repositories. Memory-only display, power and device ports.'};
 if(!process.argv.includes('--keep-copies')){
  const {gzipSync,gunzipSync}=await import('node:zlib');
  const pending=[],lines=[];
  let bytes=0;
  function read(item){
   const file=bootFixtureOutputFile(item.dir,item.name);
   assert(fs.statSync(file).size<=1024*1024,'Oversized HUD settings');
   const raw=fs.readFileSync(file);
   assert.equal(createHash('sha256').update(raw).digest('hex'),item.sha,'HUD store changed');
   return raw;
  }
  for(const row of rows){
   const dir=path.join(root,row.key,'PowerControl');
   const data=row.hashes.map((sha,i)=>{
    const item={dir,name:'yeman-settings.json'+(i?'.bak':''),sha};
    pending.push(item);
    return read(item).toString('base64');
   });
   const line=JSON.stringify({key:row.key,main:data[0],backup:data[1]})+'\n';
   bytes+=Buffer.byteLength(line);
   assert(bytes<=16*1024*1024,'HUD archive exceeds 16 MiB uncompressed');
   lines.push(line);
  }
  const archive='legacy-monitor-stores.jsonl.gz',file=bootFixtureOutputFile(root,archive);
  const payload=Buffer.from(lines.join(''));
  fs.writeFileSync(file,gzipSync(payload),{flag:'wx'});
  assert(gunzipSync(fs.readFileSync(file),{maxOutputLength:bytes}).equals(payload),'HUD archive readback failed');
  result.stores={archive,encoding:'base64',pairs:rows.length};
  for(const item of pending)read(item);
  for(const item of pending){
   read(item);
   fs.unlinkSync(bootFixtureOutputFile(item.dir,item.name));
  }
  for(const row of rows){
   const dir=path.join(root,row.key);
   for(const folder of [path.join(dir,'PowerControl'),dir]){
    displayOwnerDirectory(folder);
    if(!fs.readdirSync(folder).length)fs.rmdirSync(folder);
   }
  }
 }
 fs.writeFileSync(report,JSON.stringify(result,null,2),{flag:'wx'});return result;
}
export async function runMonitorOwner(out,args=[]){
 const root=process.cwd(),choose=name=>args.find(v=>v.startsWith('--monitor-owner-'+name+'='))?.split('=').slice(1).join('=');
 const kinds=['revision','hash','mode','result','observed','ack','unrelated','current'],modes=['global','xbox','steam','xbox-steam'];
 const plans=[
  {name:'ymcc-game',output:'ymcc',carrier:'steam-preferred',enabled:true,global:false,stages:['route-read','steam-read','available-read','power-confirm','steam-hide','ymcc-hide','ymcc-show']},
  {name:'ymcc-global',output:'ymcc',enabled:true,global:true,stages:['available-read','ymcc-hide','ymcc-show']},
  {name:'ymcc-fallback',output:'ymcc',carrier:'steam-preferred',enabled:true,global:true,stages:['route-read','available-read','ymcc-hide','ymcc-show']},
  {name:'global-off',output:'ymcc',enabled:false,global:true,stages:['ymcc-hide']},
  {name:'rtss-on',output:'rtss',enabled:true,global:false,stages:['rtss-read-1','rtss-toggle','rtss-read-2','ymcc-hide','rtss-show','layout-read']},
  {name:'game-off',output:'rtss',enabled:false,global:false,stages:['ymcc-hide','rtss-hide','layout-read']},
  {name:'steam-on',output:'steam',enabled:true,global:false,stages:['steam-read','available-read','power-confirm','steam-hide','rtss-hide','layout-read','ymcc-hide','steam-show']},
  {name:'steam-off',output:'steam',enabled:false,global:false,stages:['ymcc-hide','steam-read','available-read','power-confirm','steam-hide','rtss-hide','layout-read']},
  {name:'save',stages:['post-save']},{name:'queued',stages:['queued-entry']},
 ];
 const selected={mode:choose('mode'),scenario:choose('scenario'),stage:choose('stage'),kind:choose('kind')};
 for(const [name,values]of Object.entries({mode:modes,scenario:plans.map(p=>p.name),stage:[...new Set(plans.flatMap(p=>p.stages))],kind:kinds}))assert(!selected[name]||values.includes(selected[name]),'Unknown monitor owner '+name);
 const {build,m}=await compileMonitorOwner(out);
 const q=m.state,monitor=m.monitor;
 const defaults=JSON.parse(fs.readFileSync(root+'/PowerControl/settings-defaults-v1.json','utf8')),rows=[],ordinary=[],receiptPower=[],preferenceRaces=[];
 const offAdapter=monitor.registerYmccHudOutputAdapter({globalFor:async()=>{await q.hook('route-read');return q.global;},available:async()=>{await q.hook('available-read');return true;},visible:async()=>false,setVisible:async(show)=>{const label=show?'ymcc-show':'ymcc-hide';q.effects.push(label);await q.hook(label);return {confirmed:true};}});
 const offPreferences=monitor.onMonitorOutputPreferencesChanged(p=>q.prefEvents.push({output:p.output,template:p.rtssTemplate})),offApplied=monitor.onMonitorOutputApplied((p,r)=>q.applyEvents.push({output:p.output,template:p.rtssTemplate,result:r})),offApplying=monitor.onMonitorOutputApplying(value=>q.applying.push(value));
 const raw=path.join(out,'monitor-owner-observations.jsonl');fs.closeSync(fs.openSync(raw,'wx'));
 function reset(mode,plan){q.settings=structuredClone(defaults);q.settings.input.revision=7;q.settings.extensions={bootModes:{schema:1,revision:3,current:mode}};q.effects=[];q.prefEvents=[];q.applyEvents=[];q.applying=[];q.backend=false;q.layout='Empty.ovl';q.ownerReads=q.rtssReads=0;q.global=!!plan.global;q.hook=async()=>{};q.block=null;const context={input:structuredClone(q.settings.input),extensions:structuredClone(q.settings.extensions)};return {origin:'boot-mode',bootContext:context};}
 function mutate(kind){if(kind==='revision')q.settings.input.revision++;if(kind==='hash')q.settings.input.diagnostics.inputLoggingEnabled=!q.settings.input.diagnostics.inputLoggingEnabled;if(kind==='mode')q.settings.extensions.bootModes.revision++;if(kind==='result')q.settings.extensions.bootModesStartupResult={schema:1,revision:99};if(kind==='observed')q.settings.input.startupObservedBoot='other-boot';if(kind==='ack')q.settings.input.hostAcknowledgedRevision=17;if(kind==='unrelated')q.settings.extensions.peer=true;}
 const prefs=plan=>m.normalizeMonitorOutput({enabled:plan.enabled??true,output:plan.output??'rtss',ymccCarrier:plan.carrier,rtssTemplate:'W',ymccTemplate:'A'});
 const wait=async(promise,label)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Monitor fixture wait expired '+label)),1500);})]);}finally{clearTimeout(timer);}};
 try{
 for(const mode of modes)for(const plan of plans)for(const stage of plan.stages)for(const kind of kinds){
  if(Object.entries(selected).some(([name,value])=>value&&value!==({mode,scenario:plan.name,stage,kind})[name]))continue;
  const options=reset(mode,plan),allowed=['ack','unrelated','current'].includes(kind);let changed=false,at=0,result,error='';
  if(plan.name!=='save')q.settings.rtss.monitorOutput=plan.name==='queued'
   ?m.normalizeMonitorOutput({enabled:true,output:'rtss',rtssTemplate:'J'}):prefs(plan);
  if(plan.name==='queued'){
   let enter,release,queued;const entered=new Promise(r=>enter=r),hold=new Promise(r=>release=r),queuedSignal=new Promise(r=>queued=r);let applyingCount=0;
   const off=monitor.onMonitorOutputApplying(value=>{if(value&&++applyingCount===2)queued();});q.block={enter,wait:hold};
   const first=monitor.monitorOutputCoordinator.apply(m.normalizeMonitorOutput({enabled:false,output:'steam'}));
   let second;
   try{await wait(entered,'first preflight');const value=m.normalizeMonitorOutput({enabled:true,output:'rtss',rtssTemplate:'J'});second=monitor.monitorOutputCoordinator.apply(value,options).then(value=>({value}),error=>({error:String(error)}));await wait(queuedSignal,'second enqueued');changed=true;at=q.effects.length;mutate(kind);release();await first;const settled=await second;result=settled.value;error=settled.error??'';}
   finally{release();await first.catch(()=>{});if(second)await second;off();}
  }else{
   q.hook=async label=>{if(changed||label!==stage)return;changed=true;at=q.effects.length;mutate(kind);};
   try{if(plan.name==='save')await monitor.saveMonitorOutputPreferences(prefs(plan),options);else result=await monitor.monitorOutputCoordinator.apply(prefs(plan),options);}catch(e){error=String(e);}
  }
  const late=plan.name==='queued'?q.effects.filter(value=>value==='rtss:J'):q.effects.slice(at),publications=plan.name==='save'?q.prefEvents.length:plan.name==='queued'?q.applyEvents.filter(e=>e.template==='J').length:q.applyEvents.length;
  const row={mode,scenario:plan.name,stage,kind,allowed,changed,error,result,lateEffects:late,publications,ownerReads:q.ownerReads};fs.appendFileSync(raw,JSON.stringify(row)+'\n');assert(changed,'Selected monitor boundary not reached '+JSON.stringify(row));
  if(plan.name!=='rtss-on'&&plan.name!=='queued'){
   assert.equal(q.rtssReads,0,'Non-RTSS output probed the RTSS backend');
   assert(!q.effects.includes('rtss-toggle'),'Non-RTSS output tried to start RTSS');
  }
  if(plan.output==='ymcc')assert(!q.effects.includes('rtss:off'),'YMCC retirement rewrote the RTSS layout');
  if(plan.output==='rtss'||plan.global)assert(!q.effects.some(effect=>effect.startsWith('steam-')),'Local output changed Steam');
  if(allowed){assert(!error,JSON.stringify(row));if(plan.name!=='save')assert.equal(result?.ok,true,JSON.stringify(row));assert.equal(publications,1,JSON.stringify(row));}
  else{assert.equal(late.length,0,'Expired monitor request reached later output '+JSON.stringify(row));assert.equal(publications,0,'Expired monitor request published success/preferences '+JSON.stringify(row));assert.match(error,/BOOT_PREFERENCE_REQUEST_EXPIRED|MONITOR_OUTPUT_REQUEST_EXPIRED/,'No specific owner rejection '+JSON.stringify(row));}
  rows.push(row);
 }
 assert(rows.length,'No selected monitor scenario/stage');
 for(const mode of modes)for(const boundary of ['post-save','before-output','available-read','ymcc-show','unrelated-frame-limit']){
  const plan=plans.find(p=>p.name==='ymcc-global'),options=reset(mode,plan);
  const power={wire:{powerScope:[2,0,0],powerPublicationRevision:4},current:()=>true};
  const change=()=>{
   if(boundary==='unrelated-frame-limit')q.settings.rtss.frameRates=[35,55];
   else q.settings.rtss.monitorOutput.enabled=false;
  };
  let changed=false;
  q.hook=async label=>{if(!changed&&boundary===label){change();changed=true;}};
  const run=async()=>{
   const saved=await monitor.saveMonitorOutputPreferences(prefs(plan),options,power);
   if(boundary==='before-output'||boundary==='unrelated-frame-limit'){change();changed=true;}
   return monitor.monitorOutputCoordinator.applyStartup(saved,options,power);
  };
  const accepted=boundary==='unrelated-frame-limit';
  if(accepted)assert.equal((await run()).ok,true);
  else await assert.rejects(run(),/MONITOR_OUTPUT_REQUEST_EXPIRED/);
  assert(changed);
  assert.equal(q.settings.rtss.monitorOutput.enabled,accepted);
  assert.equal(q.prefEvents.length,boundary==='post-save'?0:1);
  assert.equal(q.effects.includes('ymcc-show'),accepted||boundary==='ymcc-show');
  assert.equal(q.applyEvents.length,accepted?1:0);
  const row={mode,preferenceBoundary:boundary,accepted,effects:q.effects,ackCount:q.applyEvents.length};
  preferenceRaces.push(row);fs.appendFileSync(raw,JSON.stringify(row)+'\n');
 }
 for(const mode of modes)for(const bank of ['A','B'])for(const boundary of ['startup','recovery','stale-always','changed-live']){
  const plan=plans.find(p=>p.name==='ymcc-global'),options=reset(mode,plan);
  const timing=bank==='A'?'game-running':'game-focused';
  const global={monitor:{preferences:{ymccVisibility:timing}}};
  q.settings.extensions.bootModes.global=global;
  options.bootContext.extensions.bootModes.global=structuredClone(global);
  const live={enabled:true,output:'ymcc',ymccTemplate:bank,ymcc:{scale:1.2}};
  q.settings.rtss.monitorOutput=live;
  const value=m.normalizeMonitorOutput({...live,ymccVisibility:boundary==='stale-always'?'always':timing});
  if(boundary==='changed-live')q.hook=async label=>{if(label==='available-read')live.ymccVisibility='always';};
  const power={wire:{powerScope:[2,0,0],powerPublicationRevision:4},current:()=>true};
  const run=boundary==='startup'?monitor.monitorOutputCoordinator.applyStartup(value,options,power)
   :monitor.monitorOutputCoordinator.apply(value,options,()=>true,power);
  const accepted=boundary==='startup'||boundary==='recovery';
  if(accepted)assert.equal((await run).ok,true);
  else await assert.rejects(run,/MONITOR_OUTPUT_REQUEST_EXPIRED/);
  assert.equal(q.effects.includes('ymcc-show'),accepted);
  assert.equal(q.effects.includes('settings-save'),false);
  assert.equal(q.applyEvents.length,Number(accepted));
  if(boundary==='changed-live')assert.equal(live.ymccVisibility,'always');
  const row={mode,bank,timing,boundary,accepted,effects:q.effects};
  preferenceRaces.push(row);fs.appendFileSync(raw,JSON.stringify(row)+'\n');
 }
 for(const plan of plans.filter(p=>p.name!=='queued')){reset('global',plan);if(plan.name==='save')await monitor.saveMonitorOutputPreferences(prefs(plan));else assert.equal((await monitor.monitorOutputCoordinator.apply(prefs(plan))).ok,true);assert.equal(q.ownerReads,0,'Unscoped monitor gained owner settings reads');ordinary.push({scenario:plan.name,ownerReads:0});}
 for(const boundary of ['current','late-ack','not-admitted-at-start']){
  const plan=plans.find(p=>p.name==='ymcc-global');reset('global',plan);
  q.settings.input.startupObservedBoot='fixture-boot';
  Object.assign(q.settings.extensions,{bootModesAppliedBoot:'fixture-boot',bootModesClaimWriteId:'fixture-claim'});
  const ready={known:true,phase:'ready',generation:2,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1,hardwareWritesAllowed:true,notificationPending:false};
  q.power=boundary==='not-admitted-at-start'?null:ready;
  q.hook=async label=>{if(boundary!=='current'&&label==='ymcc-show')q.power={...ready,publicationRevision:2};};
  const off=monitor.onMonitorOutputApplied((_,ack,intent,power)=>receiptPower.push({boundary,ok:ack.ok,claim:intent.startupReceiptOwner?.writeId,revision:power?.wire.powerPublicationRevision??null,current:power?.current()??false}));
  try{assert.equal((await monitor.monitorOutputCoordinator.apply(prefs(plan))).ok,true);}finally{off();q.power=null;}
 }
 assert.deepEqual(receiptPower,[
  {boundary:'current',ok:true,claim:'fixture-claim',revision:1,current:true},
  {boundary:'late-ack',ok:true,claim:'fixture-claim',revision:1,current:false},
  {boundary:'not-admitted-at-start',ok:true,claim:'fixture-claim',revision:null,current:false},
 ]);
 for(const row of receiptPower)fs.appendFileSync(raw,JSON.stringify(row)+'\n');
 for(const boundary of ['current','before-save','post-save','scoped-read','ymcc-show']){
  const plan=plans.find(p=>p.name==='ymcc-global');reset('global',plan);
  q.settings.input.startupObservedBoot='fixture-boot';
  Object.assign(q.settings.extensions,{bootModesAppliedBoot:'fixture-boot',bootModesClaimWriteId:'fixture-claim'});
  const options={origin:'boot-mode',bootContext:{input:structuredClone(q.settings.input),extensions:structuredClone(q.settings.extensions)}};
  const wire={powerScope:[2,0,0],powerPublicationRevision:4};
  let current=true;
  const power={wire,current:()=>current};
  q.wire=null;q.hook=async label=>{if(boundary===label&&(label!=='scoped-read'||q.effects.filter(e=>e==='settings-save').length===1&&q.prefEvents.length===1))current=false;};
  let ackPower,ackCount=0;
  const off=monitor.onMonitorOutputApplied((_,ack,_intent,permit)=>{if(ack.ok){ackPower=permit;ackCount++;}});
  try{
   const run=async()=>{await monitor.saveMonitorOutputPreferences(prefs(plan),options,power);return monitor.monitorOutputCoordinator.applyStartup(prefs(plan),options,power);};
   if(boundary==='current'){assert.equal((await run()).ok,true);assert.equal(ackPower,power);}
   else await assert.rejects(run(),/MONITOR_OUTPUT_REQUEST_EXPIRED|开机监控的电源许可已失效/);
   assert.deepEqual(q.wire,wire);
   assert.equal(q.effects.includes('settings-save'),boundary!=='before-save');
   assert.equal(q.prefEvents.length,Number(!['before-save','post-save'].includes(boundary)));
   assert.equal(q.effects.includes('ymcc-show'),['current','ymcc-show'].includes(boundary));
   assert.equal(ackCount,Number(boundary==='current'));
   const row={startupBoundary:boundary,wire:q.wire,settingsCommitted:q.effects.includes('settings-save'),outputDispatched:q.effects.includes('ymcc-show'),ackCount};
   receiptPower.push(row);fs.appendFileSync(raw,JSON.stringify(row)+'\n');
  }finally{off();}
 }
 for(const boundary of ['current','steam-hide']){
  const plan=plans.find(p=>p.name==='steam-on'),options=reset('global',plan);
  q.settings.rtss.monitorOutput=prefs(plan);
  const wire={powerScope:[2,1,3],powerPublicationRevision:42};
  let current=true;
  q.steamWire=[];
  q.hook=async label=>{if(boundary===label)current=false;};
  try{
   const result=monitor.monitorOutputCoordinator.applyStartup(prefs(plan),options,{wire,current:()=>current});
   if(boundary==='current')assert.equal((await result).ok,true);
   else await assert.rejects(result,/MONITOR_OUTPUT_REQUEST_EXPIRED/);
   assert.deepEqual(q.steamWire.map(args=>args.monitor.position),boundary==='current'?[0,prefs(plan).steamPosition]:[0]);
   for(const args of q.steamWire){assert.equal(args.origin,'boot-mode');assert.equal(args.awaitApplied,true);assert.deepEqual(args.powerScope,wire.powerScope);assert.equal(args.powerPublicationRevision,wire.powerPublicationRevision);}
   const row={steamBoundary:boundary,ipc:q.steamWire.map(({powerScope,powerPublicationRevision,monitor})=>({powerScope,powerPublicationRevision,monitor}))};
   receiptPower.push(row);fs.appendFileSync(raw,JSON.stringify(row)+'\n');
  }finally{q.steamWire=null;}
 }
 }finally{offPreferences();offApplied();offApplying();offAdapter();}
 const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex'),inputs=[...new Set(Object.keys(build.metafile.inputs).filter(file=>!file.startsWith('monitor-owned:')&&file!=='monitor-owned-entry.ts').map(file=>path.resolve(root,file)))].map(file=>({path:file,bytes:fs.statSync(file).size,sha256:hash(file)}));
 const result={status:'PASS',actualRows:rows.length,expectedAllRows:modes.length*kinds.length*plans.reduce((n,p)=>n+p.stages.length,0),selected,plans:plans.map(p=>({name:p.name,stages:p.stages})),ordinary,receiptPower,preferenceRaces,inputs,scope:'Actual monitor module/core queue/dependency callbacks, actual owner assertion and publication permit; settings/Steam/RTSS/HUD and power readback are memory leaves. Internal already-dispatched native operations NOT accepted.'};fs.writeFileSync(path.join(out,'monitor-owner-result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});return result;
}
