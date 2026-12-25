import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { parse } from 'vue/compiler-sfc';
import { runInNewContext } from 'node:vm';
// An editor observing another view's reset must not write preferences back.
{
 const vue=await import('vue');
 const key='ymcc.appearance.v1', writes=[];
 const initial=JSON.stringify({size:110,font:2,lang:'en'});
 let raw=initial,listener,unavailable=false;
 const localStorage={getItem(k){assert.equal(k,key);if(unavailable)throw Error('offline');return raw;},
  setItem(k,v){assert.equal(k,key);writes.push(v);raw=v;}};
 const root={style:{setProperty(){}},toggleAttribute(){}};
 const ctx={exports:{},localStorage,document:{documentElement:root},
  window:{addEventListener(name,cb){assert.equal(name,'storage');listener=cb;}},
  require:name=>name==='vue'?vue:{}};
 const source=fs.readFileSync(new URL('../src/locale/render.ts',import.meta.url),'utf8');
 runInNewContext(ts.transpile(source,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}),ctx);
 const {prefs,applyAppearance}=ctx.exports;
 applyAppearance();
 const notify=async(newValue,storageArea=localStorage,eventKey=key)=>{
  listener({key:eventKey,newValue,storageArea});await vue.nextTick();
 };
 assert.equal(root.lang,'en');
 raw=null;await notify(null);
 assert.equal(root.lang,'zh-CN');assert.equal(prefs.size,100);assert.equal(prefs.font,0);
 assert.equal(raw,null,'editor recreated cleared appearance after reset');
 raw=JSON.stringify({size:90,font:1,lang:'en',future:42});
 await notify(null); // Older deletion arrives after a new choice.
 assert.equal(root.lang,'en');assert.equal(prefs.size,90);assert.equal(prefs.font,1);
 await notify(initial);assert.equal(prefs.size,90);
 raw=null;
 await notify(null,{});await notify(null,localStorage,'another-key');
 assert.equal(root.lang,'en');
 unavailable=true;await notify(null);assert.equal(root.lang,'en');unavailable=false;
 await notify(null,localStorage,null);assert.equal(root.lang,'zh-CN');
 assert.deepEqual(writes,[]);
 prefs.size=110;await vue.nextTick();
 assert.deepEqual(writes,[JSON.stringify({size:110,font:0,lang:'zh-CN'})]);
 console.log('PASS appearance reset, late storage notifications, inaccessible storage and subsequent local edit');
}
const file = new URL('../src/views/SettingsView.vue', import.meta.url);
const ast = ts.createSourceFile('SettingsView.ts', parse(fs.readFileSync(file,'utf8')).descriptor.scriptSetup.content, ts.ScriptTarget.Latest,true);
const selected = new Set(['onFloatingSummonChange','onFxSoundRepairChange','onVideoBatteryPauseChange','changeScopedUiSwitch','reconcileScopedUiSwitches']);
const code = ts.transpile(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&selected.has(n.name?.text)).map(n=>n.getText(ast)).join('\n'), {target:ts.ScriptTarget.ES2022});
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
const appPowerAst=ts.createSourceFile('App.vue.ts',parse(fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content,ts.ScriptTarget.Latest,true);
const bootWaitFunction=appPowerAst.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='waitForBootModePower');
assert(bootWaitFunction);
const bootWaitCode=ts.transpile(bootWaitFunction.getText(appPowerAst),{target:ts.ScriptTarget.ES2022});
for(const mode of ['immediate','late-ready','ready-before-old-reply','same-scope-republication','suspend-without-ready','timeout','abort','abort-during-read','rejected-claim','read-lost','read-persistent','read-denied','read-expired','read-aborted','read-retired']){
 const lifetime=new AbortController(),attempts=[];
 let operation=['immediate','ready-before-old-reply','same-scope-republication','suspend-without-ready','abort-during-read','rejected-claim'].includes(mode)||mode.startsWith('read-')?1:0;
 let publication=1;
 let listener,deadline,unsubscribed=0,cleared=0;
 const capture=()=>{
  const key=operation, revision=publication;
  return key?{operationKey:String(key),wire:{powerScope:[key,0,1],powerPublicationRevision:revision},
   current:()=>operation===key&&publication===revision}:null;
 };
 const confirm=(wire,signal)=>new Promise((resolve,reject)=>{
  attempts.push({scope:wire.powerScope,publication:wire.powerPublicationRevision,signal,resolve,reject});
  signal.addEventListener('abort',()=>resolve(false),{once:true});
 });
 const ctx={AbortController,resumeLifecycleActive:true,captureSharedPowerPublicationPermit:capture,
  setTimeout:(fn,ms)=>{assert.equal(ms,3000);deadline=fn;return 1;},clearTimeout:id=>{assert.equal(id,1);cleared++;},
  onSharedPowerLifecycle:(fn,options)=>{listener=fn;assert.equal(options.onReadyRecheck,fn);if(operation)fn();return()=>{listener=undefined;unsubscribed++;};},
  powerLifecycleReadyForWrites:(scope,signal)=>confirm({powerScope:scope,powerPublicationRevision:publication},signal),
  confirmSharedPowerPublication:(permit,signal)=>confirm(permit.wire,signal),
 };
 const wait=runInNewContext(bootWaitCode+'\nwaitForBootModePower',ctx);
 const pending=wait(lifetime.signal,mode==='rejected-claim'?1:undefined);
 if(mode==='rejected-claim'){
  listener();assert.equal(attempts.length,0,'Cannot resubmit a rejected claim on the same publication');
  publication=2;listener();assert.deepEqual(attempts.map(x=>x.publication),[2]);
 }
 if(mode==='late-ready'){assert.equal(attempts.length,0);operation=1;listener();listener();}
 if(mode==='ready-before-old-reply'){
  operation=2;listener();assert(attempts[0].signal.aborted);await flush();
  assert.deepEqual(attempts.map(x=>x.scope[0]),[1,2]);
 }
 if(mode==='same-scope-republication'){
  publication=2;listener();assert(attempts[0].signal.aborted,'New Ready must retire the old confirmation even within one operation scope');
  await flush();listener();
  assert.deepEqual(attempts.map(x=>[x.scope[0],x.publication]),[[1,1],[1,2]]);
 }
 if(mode==='suspend-without-ready'){
  operation=0;listener();assert(attempts[0].signal.aborted,'Suspend must retire the old confirmation before the next Ready');
  await flush();assert.equal(attempts.length,1);
  operation=2;publication=2;listener();
 }
 if(mode.startsWith('read-')){
  if(mode==='read-denied')attempts[0].resolve(false);
  else attempts[0].reject(Error('lost power reply'));
  if(mode==='read-expired')deadline();
  if(mode==='read-aborted')lifetime.abort();
  if(mode==='read-retired'){publication=2;listener();}
  await flush();
  const retried=['read-lost','read-persistent','read-retired'].includes(mode);
  assert.equal(attempts.length,retried?2:1,mode);
  if(mode==='read-retired')assert.equal(attempts[1].publication,2);
  if(mode==='read-persistent')attempts[1].reject(Error('lost again'));
  else if(retried)attempts[1].resolve(true);
  await flush();listener?.();await flush();
  assert.equal(attempts.length,retried?2:1,'no third read on the same publication');
  deadline();
  const result=await pending;
  assert.equal(result?.wire.powerPublicationRevision,mode==='read-retired'?2:mode==='read-lost'?1:undefined);
  assert.equal(unsubscribed,1);assert.equal(cleared,1);
  console.log('PASS App boot Ready gate '+mode);
  continue;
 }
 if(mode==='timeout')deadline();
 else if(mode.startsWith('abort'))lifetime.abort();
 else attempts.at(-1).resolve(true);
 const granted=await pending;
 if(mode==='abort-during-read')attempts[0].resolve(true);
 await flush();
 const followsNewOperation=['ready-before-old-reply','suspend-without-ready'].includes(mode);
 assert.equal(granted?.operationKey,followsNewOperation?'2':['immediate','late-ready','same-scope-republication','rejected-claim'].includes(mode)?'1':undefined);
 if(mode==='same-scope-republication')assert.equal(granted.wire.powerPublicationRevision,2);
 assert.equal(attempts.length,followsNewOperation||mode==='same-scope-republication'?2:['timeout','abort'].includes(mode)?0:1);
 assert.equal(unsubscribed,1);assert.equal(cleared,1);assert(attempts.every(attempt=>attempt.signal.aborted));
 console.log('PASS App boot Ready gate '+mode);
}
// Run the App's actual startup loop. A fresh gate may follow one proven
// pre-writer refusal, but must not spin if the replacement is also denied.
const loops=[];
function findBootLoop(node){
 if(ts.isWhileStatement(node)&&node.getText(appPowerAst).includes('await restoreSelectedBootMode('))loops.push(node);
 ts.forEachChild(node,findBootLoop);
}
findBootLoop(appPowerAst);assert.equal(loops.length,1);
const loop=loops[0],block=loop.parent.statements,i=block.indexOf(loop);
assert(block[i-1].getText(appPowerAst).includes('rejectedPublication'));
const appStartupCode=ts.transpile('(async()=>{'+block.slice(i-1,i+1).map(n=>n.getText(appPowerAst)).join('\n')+'})()', {target:ts.ScriptTarget.ES2022});
for(const responses of [['retry-rejected-claim',undefined],['retry-rejected-claim','retry-rejected-claim'],['retry-before-claim','retry-rejected-claim',undefined],[undefined]]){
 const gates=[],calls=[],lifetime=new AbortController();
 let reconciles=0,stopped=0;
 await runInNewContext(appStartupCode,{
  AbortController,bootModeSignal:lifetime.signal,resumeLifecycleActive:true,aiFanMockActive:false,aiCpuIsolated:false,
  waitForBootModePower:async(_,rejected)=>{
   assert(gates.length<responses.length,'extra claim after a second rejection');
   gates.push(rejected);return {wire:{powerPublicationRevision:40+gates.length},current:()=>true};
  },
  onSharedPowerLifecycle:()=>()=>stopped++,
  restoreSelectedBootMode:async permit=>{calls.push(permit.wire.powerPublicationRevision);return responses[calls.length-1];},
  requestSharedPowerLifecycleReconcile:()=>reconciles++,
 });
 assert.equal(calls.length,responses.length);assert.equal(stopped,calls.length);
 assert.equal(reconciles,Number(responses.includes('retry-rejected-claim')));
 assert.deepEqual(gates,responses.map((_,n)=>responses[n-1]==='retry-rejected-claim'?calls[n-1]:undefined));
 console.log('PASS App bounded boot claim loop '+JSON.stringify(responses));
}
const bootAst=ts.createSourceFile('bootModes.ts',fs.readFileSync(new URL('../src/bridge/bootModes.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
const bootNames=['applyRuntimeModule','ownedBootAction','requireBootActionOwner','bootPreferenceWrite'];
const bootFunctions=bootAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&bootNames.includes(n.name?.text));
assert.equal(bootFunctions.length,bootNames.length);
const bootCode=ts.transpile(bootFunctions.map(n=>n.getText(bootAst)).join('\n'),{target:ts.ScriptTarget.ES2022});
for(const module of ['steamWallpaper','background'])for(const mode of ['denied','current','owner-lost']){
 let writes=0,checks=0;
 const permit={current:()=>true},bootContext={input:{revision:3}},states=[];
 const owner=async()=>++checks!==2||mode!=='owner-lost';
 owner.bootContext=()=>bootContext;owner.dispatchCurrent=()=>true;
 const background={theme:'red-black',dynamicBackgroundEnabled:true,backgroundOpacity:0.45,backgroundBlur:11,videoBatteryPause:false};
 const ctx={BACKGROUND_KEYS:Object.keys(background),captureSharedPowerPublicationPermit:()=>mode==='denied'?null:permit,
  recordModule:(_receipt,_id,state)=>states.push(state),
  setBootBackgroundPreferences:async(patch,options,p,current)=>{
   writes++;assert.deepEqual({...patch},background);
   assert.equal(p,permit);assert.equal(options.bootContext,bootContext);assert(current());
  },
  setBootSteamWallpaperPreferences:async(patch,options,p,current)=>{
   writes++;assert.deepEqual({...patch},{steamDynamicWallpaperEnabled:false,steamWallpaperBackgroundDownload:false,steamWallpaperDownloadCpuThreshold:30});
   assert.equal(p,permit);assert.equal(options.origin,'boot-mode');assert.equal(options.bootContext,bootContext);assert(current());
  },
 };
 const apply=runInNewContext(bootCode+'\napplyRuntimeModule',ctx);
 const receipt={pending:[],skipped:[]};
 const run=apply(module,module==='background'?{ui:{...background,unrelated:true}}:{enabled:false,download:false,cpuThreshold:30},null,receipt,owner);
 if(mode==='owner-lost')await assert.rejects(run,/所属配置已变化/);else await run;
 assert.deepEqual(states,mode==='owner-lost'?['requested']:['requested',mode==='denied'?'waiting':'saved']);
 assert.equal(receipt.pending.length,Number(mode==='denied'));assert.equal(writes,Number(mode==='current'));
 console.log('PASS boot '+module+' dispatch '+mode);
}
const startupAst=ts.createSourceFile('PowerView.ts',parse(fs.readFileSync(new URL('../src/views/PowerView.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content,ts.ScriptTarget.Latest,true);
const startupNames=new Set(['onSteamOverlayBootToggle','reconcileSteamOverlayBoot']);
const startupCode=ts.transpile(startupAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&startupNames.has(n.name?.text)).map(n=>n.getText(startupAst)).join('\n'),{target:ts.ScriptTarget.ES2022});
for(const mode of ['denied','current','late-success','late-error','ready-first','hidden']){
 let ready=mode!=='denied',visible=true,revision=1,writes=0,reads=0,cues=0,disk=true,finish;
 const ctx={startupFeedbackEpoch:0,steamOverlayBootRevision:0,steamOverlayReadbackPending:false,steamOverlayReading:false,
  busy:{value:false},errMsg:{value:''},steamOverlayOnBoot:{value:true},canRefresh:()=>visible,
  ownsStartupFeedback:e=>visible&&e===ctx.startupFeedbackEpoch,
  captureSharedPowerPublicationPermit:()=>{const n=revision;return ready?{wire:{powerPublicationRevision:n},current:()=>ready&&n===revision}:null;},
  saveSettingsSection:(section,patch,_g,_o,check,wire)=>{
   assert.equal(section,'startupDesired');assert.equal(patch.steamOverlayOnBoot,false);assert.equal(wire.powerPublicationRevision,1);check();writes++;
   return new Promise((resolve,reject)=>{finish=()=>{disk=false;if(mode==='late-error')reject(Error('retired'));else resolve();};});
  },
  readPersistedSteamOverlayBoot:async check=>{check();reads++;return disk;},
 };
 const handlers=runInNewContext(startupCode+'\n({change:onSteamOverlayBootToggle,read:reconcileSteamOverlayBoot})',ctx);
 const pending=handlers.change(false,()=>cues++);
 assert.equal(ctx.steamOverlayOnBoot.value,true,'no optimistic state');
 if(mode.startsWith('late')||mode==='ready-first'){ready=mode==='ready-first';revision++;handlers.read();}
 if(mode==='hidden'){visible=false;ctx.startupFeedbackEpoch++;}
 finish?.();await pending;await flush();
 if(mode.startsWith('late')||mode==='hidden'){
  assert.equal(ctx.steamOverlayOnBoot.value,true);assert.equal(cues,0);
  ready=visible=true;revision++;handlers.read();await flush();
 }
 assert.deepEqual([writes,reads,cues,ctx.errMsg.value,ctx.steamOverlayOnBoot.value],
  [Number(mode!=='denied'),mode==='hidden'?2:Number(mode!=='denied'),Number(mode==='current'),'',mode==='denied']);
 console.log('PASS startup Steam overlay '+mode);
}
const steamView=parse(fs.readFileSync(new URL('../src/views/SteamView.vue', import.meta.url),'utf8')).descriptor;
const steam = ts.createSourceFile('SteamView.ts', steamView.scriptSetup.content, ts.ScriptTarget.Latest,true);
// Exercise each handler in the slot that actually renders the switch.
const steamSlots=new Map();
function collectSteamSlots(node,section){
 const slot=node.props?.find(p=>p.name==='slot')?.arg?.content;
 if(slot)section=slot;
 const handler=node.props?.find(p=>p.name==='bind'&&p.arg?.content==='commit')?.exp?.content;
 if(handler&&section)steamSlots.set(handler,section);
 for(const child of node.children??[])collectSteamSlots(child,section);
}
collectSteamSlots(steamView.template.ast);
for(const key of ['changeWallpaper','changeWallpaperDownloads','changeDownloadCpuThreshold','changeWallpaperPauseOnBattery'])
 assert.equal(steamSlots.get(key),'integration',key);
for(const key of ['changeOptiClientLink','changeControllerCursorHide','changeMenuGameIdRepair'])
 assert.equal(steamSlots.get(key),'library',key);
const steamHandlers = new Set(['changeControllerToast','changeOptiClientLink','changeControllerCursorHide','changeMenuGameIdRepair','changeSteamIntegrationPreference','reconcileSteamIntegrationPreferences','selectSteamSettingsSection','changeWallpaperPauseOnBattery','changeWallpaperDownloads','changeDownloadCpuThreshold','canUseWallpaperDownloadPreferences','reconcileWallpaperDownloadPreferences','changeWallpaper']);
const steamCode = ts.transpile(steam.statements.filter(n=>ts.isFunctionDeclaration(n)&&steamHandlers.has(n.name?.text)).map(n=>n.getText(steam)).join('\n'),{target:ts.ScriptTarget.ES2022});
assert.equal(steamSlots.get('changeControllerToast'),'library');
for(const mode of ['hide','show','idle','logged-out','retired','left-page','wrong-reply','failed','restart','repeat']){
 const calls=[],notes=[];let cues=0,finish;
 const state={known:true,running:true,pid:777,birth:'1',observedAccount:mode==='logged-out'?undefined:42};
 const ctx={steamActive:true,steamSettingsSection:'library',steamSectionFeedbackEpoch:0,isUiVisible:()=>true,
  controllerToastBusy:{value:false},steamUiState:{value:state},steamStateStale:{value:false},showNotice:s=>notes.push(s),
  captureSharedPowerPublicationPermit:()=>({wire:{powerScope:[1,0,0],powerPublicationRevision:8},current:()=>true}),
  steamSettings:{setControllerToast:(value,wire)=>{calls.push([value,wire]);return new Promise(resolve=>finish=()=>resolve({
    ok:mode!=='failed',via:'live',enabled:mode==='wrong-reply'?!value.enabled:value.enabled}));}}};
 const change=runInNewContext(steamCode+'\nchangeControllerToast',ctx);
 assert.equal(calls.length,0);
 const pending=change(mode==='show'?'show':mode==='idle'?'':'hide',()=>cues++);
 if(mode==='repeat')await change('show',()=>cues++);
 if(mode==='left-page')ctx.steamSectionFeedbackEpoch++;
 if(mode==='restart')ctx.steamUiState.value={...state,birth:'2'};
 if(mode==='retired')ctx.steamActive=false;
 finish?.();await pending;
 assert.equal(calls.length,Number(!['logged-out','idle'].includes(mode)));
 if(calls.length)assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),[{enabled:mode==='show',pid:777,birth:'1',account:42},{powerScope:[1,0,0],powerPublicationRevision:8}]);
 assert.equal(cues,Number(['hide','show','repeat'].includes(mode)));
 assert.equal(ctx.controllerToastBusy.value,false);
 console.log('PASS Steam controller toast '+mode);
}
for(const mode of ['denied','current','retired','left-page']){
 let ready=mode!=='denied',writes=0,cues=0,finish;
 const ctx={steamActive:true,steamSettingsSection:steamSlots.get('changeWallpaper'),steamSectionFeedbackEpoch:0,isUiVisible:()=>true,
  wallpaperBusy:{value:false},wallpaperError:{value:''},wallpaperEnabled:{value:true},
  captureSharedPowerPublicationPermit:()=>ready?{current:()=>ready}:null,
  setSteamWallpaperEnabled:(value,permit)=>{assert.equal(value,false);assert(permit.current());writes++;return new Promise(resolve=>finish=()=>resolve(false));},
 };
 const change=runInNewContext(steamCode+'\nchangeWallpaper',ctx);
 const pending=change(false,()=>cues++);
 if(mode==='retired')ready=false;
 if(mode==='left-page'){ctx.steamSettingsSection='library';ctx.steamSectionFeedbackEpoch++;}
 finish?.();await pending;
 assert.deepEqual([writes,cues,ctx.wallpaperEnabled.value,ctx.wallpaperBusy.value],[Number(mode!=='denied'),Number(mode==='current'),mode!=='current',false]);
 console.log('PASS wallpaper playback handler '+mode);
}
const mediaAst=ts.createSourceFile('sharedGameMedia.ts',fs.readFileSync(new URL('../src/bridge/sharedGameMedia.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
const mediaNames=new Set(['steamWallpaperPlaybackAllowed','setSteamWallpaperEnabled','reconcileSteamWallpaperPreference']);
const mediaCode=ts.transpile(mediaAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&mediaNames.has(n.name?.text)).map(n=>n.getText(mediaAst)).join('\n'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
for(const mode of ['ready-first','late-error','read-retired']){
 let epoch=1,ready=true,disk=true,cache=true,writes=0,reads=0,notifications=0,finish,finishRead;
 const capture=()=>{const n=epoch;return ready?{current:()=>ready&&n===epoch}:null;};
 const ctx={exports:{},steamWallpaperPreferenceKey:'steamDynamicWallpaperEnabled',steamWallpaperWrite:undefined,
  steamWallpaperReadbackPending:false,steamWallpaperReading:false,steamWallpaperEnabled:()=>cache,
  captureSharedPowerPublicationPermit:capture,sharedGameMedia:{changed:()=>notifications++},
  setUiScopedSwitch:(key,value,p)=>{assert.equal(key,'steamDynamicWallpaperEnabled');assert(p.current());writes++;return new Promise((resolve,reject)=>finish=()=>{disk=value;mode==='late-error'?reject(Error('retired')):resolve(value);});},
  refreshUiScopedSwitch:async(key,p)=>{assert.equal(key,'steamDynamicWallpaperEnabled');assert(p.current());reads++;
   if(mode==='read-retired'&&reads===1)await new Promise(resolve=>finishRead=resolve);
   if(!p.current())throw Error('retired read');cache=disk;return disk;
  },
 };
 const api=runInNewContext(mediaCode+'\n({set:setSteamWallpaperEnabled,allowed:steamWallpaperPlaybackAllowed,reconcile:reconcileSteamWallpaperPreference})',ctx);
 const write=api.set(false,capture());
 const terminal=mode==='late-error'?assert.rejects(write,/retired/):write;
 epoch++;ready=mode!=='late-error';api.reconcile();assert.equal(reads,0);assert.equal(api.allowed(),false);
 finish();await terminal;await flush();
 if(mode==='late-error'){assert.equal(reads,0);ready=true;api.reconcile();await flush();}
 if(mode==='read-retired'){assert.equal(reads,1);assert.equal(api.allowed(),false);epoch++;api.reconcile();finishRead();await flush();}
 assert.deepEqual([writes,reads,notifications,cache,api.allowed()],[1,mode==='read-retired'?2:1,1,false,false]);
 console.log('PASS wallpaper owner '+mode);
}
for(const key of ['download','cpu'])for(const mode of ['denied','current','ready-first','late-error','left-page']){
 let epoch=1,ready=mode!=='denied',writes=0,reads=0,cues=0,finish;
 const initial=key==='cpu'?15:true,desired=key==='cpu'?30:false;
 const write=(value,p)=>{assert.equal(value,desired);assert(p.current());writes++;return new Promise((resolve,reject)=>{
  finish=()=>mode==='late-error'?reject(Error('retired')):resolve(desired);
 });};
 const read=async p=>{assert(p.current());reads++;return desired;};
 const ctx={steamActive:true,isUiVisible:()=>true,steamSettingsSection:steamSlots.get(key==='cpu'?'changeDownloadCpuThreshold':'changeWallpaperDownloads'),steamSectionFeedbackEpoch:0,nextTick:async()=>{},
  wallpaperDownloadReadback:new Set(),wallpaperDownloadEnabled:{value:initial},downloadCpuThreshold:{value:initial},
  wallpaperDownloadSettingBusy:{value:false},wallpaperDownloadSettingError:{value:''},downloadCpuBusy:{value:false},downloadCpuError:{value:false},
  captureSharedPowerPublicationPermit:()=>{const n=epoch;return ready?{current:()=>ready&&n===epoch}:null;},
  setUiWallpaperDownloadCpuThreshold:write,refreshUiWallpaperDownloadCpuThreshold:read,
  setUiScopedSwitch:(k,v,p)=>{assert.equal(k,'steamWallpaperBackgroundDownload');return write(v,p);},
  refreshUiScopedSwitch:(k,p)=>{assert.equal(k,'steamWallpaperBackgroundDownload');return read(p);},
 };
 const {change,reconcile}=runInNewContext(steamCode+`\n({change:${key==='cpu'?'changeDownloadCpuThreshold':'changeWallpaperDownloads'},reconcile:reconcileWallpaperDownloadPreferences})`,ctx);
 const ref=key==='cpu'?ctx.downloadCpuThreshold:ctx.wallpaperDownloadEnabled;
 const pending=change(desired,()=>cues++);assert.equal(ref.value,initial);
 if(mode==='ready-first'){epoch++;reconcile();assert.equal(reads,0);}
 if(mode==='late-error'){epoch++;ready=false;}
 if(mode==='left-page'){ctx.steamSettingsSection='library';ctx.steamSectionFeedbackEpoch++;}
 finish?.();await pending;await flush();
 if(mode==='late-error'){assert.equal(ref.value,initial);ready=true;reconcile();await flush();}
 assert.deepEqual([writes,reads,cues,ref.value],[Number(mode!=='denied'),Number(mode==='ready-first'||mode==='late-error'),Number(mode==='current'),mode==='denied'?initial:desired]);
 assert.deepEqual([ctx.downloadCpuError.value,ctx.wallpaperDownloadSettingError.value],[false,'']);
 console.log('PASS wallpaper '+key+' '+mode);
}
for(const mode of ['denied','current','retired','left-page']){
 let writes=0,cues=0,settle,ready=mode!=='denied';
 const ctx={steamActive:true,steamSettingsSection:steamSlots.get('changeWallpaperPauseOnBattery'),steamSectionFeedbackEpoch:0,isUiVisible:()=>true,
  wallpaperBatteryBusy:{value:false},wallpaperBatteryError:{value:''},wallpaperPauseOnBattery:{value:false},
  captureSharedPowerPublicationPermit:()=>ready?{current:()=>ready}:null,
  setWallpaperBatteryPreference:(_value,permit)=>{assert(permit.current());writes++;return new Promise(resolve=>{settle=resolve;});},
 };
 const change=runInNewContext(steamCode+'\nchangeWallpaperPauseOnBattery',ctx);
 const result=change(true,()=>cues++);
 if(mode==='retired')ready=false;
 if(mode==='left-page'){ctx.steamActive=false;ctx.steamSectionFeedbackEpoch++;}
 settle?.(true);await result;
 assert.deepEqual([writes,cues,ctx.wallpaperPauseOnBattery.value,ctx.wallpaperBatteryError.value],[Number(mode!=='denied'),Number(mode==='current'),mode==='current','']);
 console.log('PASS steamWallpaperPauseOnBattery handler '+mode);
}
for (const [key, handler] of [['steamOptiClientLink','changeOptiClientLink'],['steamControllerCursorHide','changeControllerCursorHide'],['steamMenuGameIdRepair','changeMenuGameIdRepair']]) {
 for (const mode of ['denied','current','late-success','late-error','section-retired']) {
  let ready=mode!=='denied', revision=1, writes=0, reads=0, cues=0, finish;
  const target={value:{value:true},busy:{value:false},error:{value:''},pending:false};
  const ctx={steamActive:true,steamSettingsSection:steamSlots.get(handler),steamSectionFeedbackEpoch:0,isUiVisible:()=>true,
   steamIntegrationPreferences:{[key]:target},wallpaperDownloadReadback:new Set(),retireSteamSectionFeedback:()=>ctx.steamSectionFeedbackEpoch++,
   captureSharedPowerPublicationPermit:()=>{const original=revision;return ready?{current:()=>ready&&original===revision}:null;},
   setUiScopedSwitch:(_key,_next,p)=>{assert.equal(_key,key);assert(p.current());writes++;return new Promise((resolve,reject)=>{finish=()=>mode==='late-error'?reject(Error('retired write')):resolve(false);});},
   refreshUiScopedSwitch:async(_key,p)=>{assert.equal(_key,key);assert(p.current());reads++;return false;},
  };
  const {change,reconcile,select}=runInNewContext(steamCode+`\n({change:${handler},reconcile:reconcileSteamIntegrationPreferences,select:selectSteamSettingsSection})`,ctx);
  ctx.steamSettingsSection='integration';
  await change(false,()=>cues++);
  assert.deepEqual([writes,reads,cues],[0,0,0],key+' must not submit from another section');
  ctx.steamSettingsSection=steamSlots.get(handler);
  const pending=change(false,()=>cues++);
  if(mode.startsWith('late')){ready=false;revision++;}
  if(mode==='section-retired')select('integration');
  finish?.();await pending;
  if(mode.startsWith('late')){
   assert.deepEqual([reads,cues,target.value.value,target.error.value],[0,0,true,'']);
   ready=true;revision++;reconcile();await flush();
  }
  assert.deepEqual([writes,reads,cues,target.value.value],[Number(mode!=='denied'),Number(mode.startsWith('late')),Number(mode==='current'),mode==='denied']);
  console.log('PASS '+key+' '+mode);
 }
}
for(const [handler,key,busyName,valueName] of [
 ['onFloatingSummonChange','floatingSummonEnabled','floatingSummonBusy','floatingSummonEnabled'],
 ['onFxSoundRepairChange','fxSoundAutoRepair','fxSoundRepairBusy','fxSoundAutoRepair'],
 ['onVideoBatteryPauseChange','videoBatteryPause','videoBatteryPauseBusy','videoBatteryPause'],
]) for(const mode of ['denied','success','old-success','old-error','hidden']) {
 let ready=mode!=='denied', rev=1, writes=0, reads=0, cues=0, disk=false, settle;
 const value={value:false},busy={value:false};
 const captureSharedPowerPublicationPermit=()=>{const bound=rev;return ready?{current:()=>ready&&rev===bound}:null;};
 const write=()=>{writes++;return new Promise((resolve,reject)=>settle=()=>{disk=true;if(mode==='old-error')reject(Error('committed before retire'));else resolve(true);});};
 const switches={[key]:{busy,value,needsReadback:false,reading:false,section:key==='fxSoundAutoRepair'?'diagnostics':'appearance'}};
 const context={
  switches, scopedUiSwitches:switches, settingsActive:{value:true},settingsSection:{value:key==='fxSoundAutoRepair'?'diagnostics':'appearance'},isUiVisible:()=>true,
  [busyName]:busy,[valueName]:value,settingsFeedbackEpoch:0,errMsg:{value:''},
  setUiSettings:write,getUiSetting:()=>disk,captureSharedPowerPublicationPermit,
  setUiScopedSwitch:write,refreshUiScopedSwitch:async()=>{reads++;return disk;},
 };
 const parsed=runInNewContext(code+`\n({run:${handler},reconcile:typeof reconcileScopedUiSwitches==='function'?reconcileScopedUiSwitches:()=>{}})`,context);
 const gesture=parsed.run(true,()=>cues++);await flush();
 if(mode==='denied')assert.equal(writes,0,`${key} must not dispatch while denied`);
 if(mode.startsWith('old')){ready=false;rev++;}
 if(mode==='hidden')context.settingsFeedbackEpoch++;
 settle?.();await gesture;
 assert.equal(writes,Number(mode!=='denied'));assert.equal(cues,Number(mode==='success'));assert.equal(context.errMsg.value,'');
 if(mode.startsWith('old')){
   assert.equal(value.value,false);ready=true;rev++;parsed.reconcile();await flush();
   assert.equal(value.value,true);assert.equal(reads,1);assert.equal(writes,1);assert.equal(cues,0);
 }
 console.log('PASS '+key+' '+mode);
}

const bridgeSource = fs.readFileSync(new URL('../src/bridge/uiSettings.ts',import.meta.url),'utf8');
const bridgeAst=ts.createSourceFile('uiSettings.ts',bridgeSource,ts.ScriptTarget.Latest,true);
const bridgeNames=new Set(['runUiScopedPreference','setUiScopedSwitch','refreshUiScopedSwitch']);
const bridge=ts.transpile(bridgeAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&bridgeNames.has(n.name?.text)).map(n=>n.getText(bridgeAst)).join('\n'), {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const defer=()=>{let release;const task=new Promise(resolve=>{release=resolve;});return {task,release};};
for(const mode of ['queued-across-suspend','native-cas-denied','committed-before-late-reply','readback-retired','current']){
 const blocker=defer(),checkpoint=defer();let sequence=1, writes=0, reads=0, notices=0, disk=false;
 const generation=23,key='floatingSummonEnabled',wire={powerScope:[2,1,1],powerPublicationRevision:4};
 const capture=()=>{const n=sequence;return {wire,current:()=>n===sequence};};
 const original=capture(), origin={captured:true};
 const ctx={writeQueue:blocker.task,settings:{[key]:false,fxSoundAutoRepair:true},exports:{},
  getSettingsGeneration:()=>generation,assertSettingsGeneration:g=>assert.equal(g,generation),captureBootPreferenceWrite:()=>origin,
  CustomEvent:class{},window:{dispatchEvent:()=>notices++},getUiSettings:()=>ctx.settings,
  saveSettingsSection:async(section,patch,g,originAtSubmit,check,scope)=>{
    writes++;assert.equal(section,'ui');assert.deepEqual({...patch},{[key]:true});assert.equal(g,generation);
    assert.equal(originAtSubmit,origin);assert.equal(scope,wire);check();
    if(mode==='native-cas-denied'){await checkpoint.task;check();}
    disk=true;
    if(mode==='committed-before-late-reply')await checkpoint.task;
  },
  readPersistedUiScopedSwitch:async(_key,check)=>{check();reads++;if(mode==='readback-retired'&&reads===1)await checkpoint.task;check();return disk;},
 };
 const api=runInNewContext(bridge+'\n({setUiScopedSwitch,refreshUiScopedSwitch});',ctx);
 const pending=api.setUiScopedSwitch(key,true,original);
 const failed=mode!=='current'?assert.rejects(pending,/SUPERSEDED/):null;
 if(mode==='queued-across-suspend')sequence++;
 blocker.release();await flush();
 if(mode!=='queued-across-suspend'&&mode!=='current')sequence++;
 checkpoint.release();
 if(failed)await failed;else assert.equal(await pending,true);
 assert.equal(writes,Number(mode!=='queued-across-suspend'));
 assert.equal(ctx.settings[key],mode==='current');assert.equal(notices,Number(mode==='current'));
 if(mode==='committed-before-late-reply'||mode==='readback-retired'){
   assert.equal(await api.refreshUiScopedSwitch(key,capture()),true);
   assert.equal(writes,1);assert.equal(notices,1);assert.equal(ctx.settings[key],true);
 }else if(mode!=='current'){assert.equal(reads,0);assert.equal(disk,false);}
 console.log('PASS actual settings bridge '+mode);
}

// Exercise the real repository, UI write queue, API and IPC envelope with a
// memory terminal. The terminal deliberately commits before retirement.
const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
const bw=await compileSettingsConsumer(process.cwd(),{uiSettings:true});
const defaults=JSON.parse(fs.readFileSync(new URL('../PowerControl/settings-defaults-v1.json',import.meta.url),'utf8'));
const {runtimeBundle}=await import('./boot_modes_fixture/harness.mjs');
const {inputReceipts}=await runtimeBundle(undefined,{inMemory:true});
for(const mode of ['denied','denied-after-notice','legacy-reply','ambiguous-late']){
 const files=new Map();
 let active=true,submissions=0;
 const storage={
  snapshot:()=>files,seed:(file,value)=>files.set(file,value),
  read:async({path})=>({content:files.get(path)??'',stamp:'frozen',unchanged:false}),
  write:async args=>{
   assert.equal(args.guardBootMode,true);assert.equal(args.powerPublicationRevision,27);
   if(mode==='denied-after-notice'||mode==='ambiguous-late')active=false;
   return {ok:false,reason:'settings-power-superseded',content:'',
    ...(mode.startsWith('denied')?{writeStarted:false}:mode==='legacy-reply'?{}:{writeStarted:true})};
  },
 };
 const f=createSettingsFixture(bw,defaults,undefined,{storage});
 const settings=await f.repo.loadSettings(),before=f.text();
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>active};
 await assert.rejects(f.repo.updateSettingsForInputReceipt(inputReceipts.inputApplicationRequest(settings.input),value=>{
  value.extensions.bootModesClaimWriteId='test-only';return true;
 },undefined,{origin:'boot-mode',power,beforeSubmit:()=>submissions++}),error=>
  error instanceof f.repo.SettingsPowerSuperseded&&error.nativeWriteNotStarted===mode.startsWith('denied'));
 assert.equal(submissions,1);assert.equal(f.text(),before);assert.equal(f.state.writes.length,0);
 console.log('PASS boot claim denial evidence '+mode);
}
for(const mode of ['current','queued-retired','late-receipt','boot-conflict','input-conflict']){
 const boot={schema:1,revision:7,current:'steam'};
 const f=createSettingsFixture(bw,{...defaults,extensions:{...defaults.extensions,bootModes:boot}});
 const settings=await f.repo.loadSettings(),identity=inputReceipts.inputApplicationRequest(settings.input);
 const base=f.state.writes.length,begin=f.state.calls.length;
 const held=defer(),submitted=defer();
 let current=true, submitCalls=0;
 const preSubmit=new AbortController();
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 if(mode==='late-receipt')f.state.beforeWrite=()=>{submitted.release();return held.task;};
 if(mode.endsWith('conflict'))f.state.beforeWrite=()=>{
  const concurrent=f.document();
  if(mode==='boot-conflict')concurrent.extensions.bootModes.revision++;
  else concurrent.input.revision++;
  f.state.files.set(f.state.file.toLowerCase(),JSON.stringify(concurrent));
 };
 const run=f.repo.updateSettingsForInputReceipt(identity,value=>{
  value.extensions.bootModesClaimWriteId='claim-test';return true;
 },undefined,{origin:'boot-mode',power,preSubmitSignal:preSubmit.signal,beforeSubmit(){
  assert.equal(current,true);
  assert.equal(f.state.calls.slice(begin).some(row=>row.cmd==='settings.write'),false);
  submitCalls++;
 }});
 if(mode==='queued-retired')current=false;
 if(mode==='late-receipt'){
  const denied=assert.rejects(run,error=>error instanceof f.repo.SettingsPowerSuperseded);
  await submitted.task;current=false;preSubmit.abort();
  const outcome=await Promise.race([denied.then(()=> 'settled'),new Promise(resolve=>setImmediate(()=>resolve('held')))]);
  held.release();await denied;
  assert.equal(outcome,'held','Abort after Native submission must preserve ownership until the write settles');
 }else assert.equal(await run,mode==='current');
 const calls=f.state.calls.slice(begin).filter(row=>row.cmd==='settings.write');
 assert.equal(calls.length,Number(mode!=='queued-retired'));
 assert.equal(submitCalls,calls.length);
 if(calls.length){
  const args=calls[0].args;
  assert.equal(args.expectedInputRevision,identity.revision);assert.equal(args.guardBootMode,true);
  assert.deepEqual(Array.from(args.powerScope),[2,1,5]);assert.equal(args.powerPublicationRevision,27);
 }
 const committed=['current','late-receipt'].includes(mode);
 assert.equal(f.state.writes.length,base+Number(committed));
 assert.equal(f.document().extensions.bootModesClaimWriteId,committed?'claim-test':undefined);
 console.log('PASS boot claim repository '+mode);
}
{
 const f=createSettingsFixture(bw,defaults);
 const settings=await f.repo.loadSettings(),identity=inputReceipts.inputApplicationRequest(settings.input);
 const held=defer(),entered=defer();
 f.state.beforeWrite=()=>{entered.release();return held.task;};
 const prior=f.repo.updateSettingsForInputReceipt(identity,doc=>{doc.extensions.queueTestPrior=true;return true;});
 await entered.task;
 const controller=new AbortController();
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>!controller.signal.aborted};
 let retiredMutations=0;
 const retired=f.repo.updateSettingsForInputReceipt(identity,()=>{retiredMutations++;return true;},undefined,{power,preSubmitSignal:controller.signal});
 controller.abort();
 const result=await Promise.race([retired,new Promise(resolve=>setImmediate(()=>resolve('held')))]);
 let successorMutations=0;
 const next=f.repo.updateSettingsForInputReceipt(identity,doc=>{successorMutations++;doc.extensions.queueTestSuccessor=true;return true;});
 await new Promise(setImmediate);
 const beforeSettlement=successorMutations;
 held.release();await prior;
 assert.equal(result,false,'The retired attempt must settle while the preceding write is still held');
 assert.equal(beforeSettlement,0,'The successor must wait for the preceding write to settle');
 assert.equal(await next,true);
 assert.equal(successorMutations,1);
 assert.equal(retiredMutations,0);
 assert.equal(f.document().extensions.queueTestPrior,true);
 assert.equal(f.document().extensions.queueTestSuccessor,true);
 console.log('PASS boot claim retires while queued behind a submitted write');
}
for(const mode of ['identity-retired','submitted-retired','committed-retired','steam-read-retired','ack-lost-current','rejected-only','rejected-before-notice']){
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;ports.settings.extensions.bootModes=structuredClone(doc);
 ports.hooks.recoveryState={source:'main'};
 const begin=ports.calls.length,held=defer(),entered=defer();
 const preClaim = new AbortController();
 let current=true,commits=0;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 const rejected=mode.startsWith('rejected-');
 if(rejected)ports.hooks.inputReceiptCommit=async()=>{
  entered.release();await held.task;
  throw Object.assign(new ports.SettingsPowerSuperseded(),{nativeWriteNotStarted:true});
 };
 if(mode==='identity-retired')ports.hooks.bootIdentity=async()=>{entered.release();await held.task;return 'fixture-windows-boot-1';};
 if(mode==='submitted-retired')ports.hooks.inputReceiptCommit=async()=>{entered.release();await held.task;};
 if(mode==='steam-read-retired')ports.hooks.steamStartupRead=async()=>{entered.release();await held.task;throw Error('fixture retired Steam read');};
 let writeId;
 ports.hooks.scopedInputReceiptAfterCommit=async draft=>{
  if(draft.extensions.bootModes?.revision!==doc.revision || !draft.extensions.bootModesStartupResult?.pending?.[0]?.includes('已领取') || draft.extensions.bootModesActiveBoot)return;
  commits++;writeId=ports.settings.extensions.bootModesClaimWriteId;
  if(mode==='steam-read-retired'||mode==='identity-retired'||rejected)return;
  entered.release();await held.task;
  if(mode==='ack-lost-current')throw Error('fixture lost claim acknowledgement');
 };
 const run=boot.restoreSelectedBootMode(power, preClaim.signal);
 const boundary=await Promise.race([entered.task.then(()=>true),run.then(()=>false)]);
 assert(boundary,'startup returned before reaching '+mode);
 const beforeDiagnostic=ports.calls.length;
 const during=boot.getBootModeStartupEvidence();
 assert.equal(during.outcome,'running');
 assert.equal(during.stage,mode==='identity-retired'?'identity':mode==='steam-read-retired'?'steam-startup':'claim');
 assert.equal(during.claim,mode==='identity-retired'?'none':mode==='steam-read-retired'?'confirmed':'submitted');
 assert.equal(during.publication,27);
 during.stage='mutated-by-observer';
 assert.notEqual(boot.getBootModeStartupEvidence().stage,during.stage);
 assert.equal(ports.calls.length,beforeDiagnostic,'diagnostics must not issue reads or replay a claim');
 if(mode!=='ack-lost-current'&&mode!=='rejected-before-notice'){current=false;preClaim.abort();}
 if(mode==='identity-retired'){
  const outcome=await Promise.race([run,new Promise(resolve=>setImmediate(()=>resolve('held')))]);
  if(outcome==='held'){held.release();await run;}
  assert.equal(outcome,'retry-before-claim','The retired identity reply is still held');
  delete ports.hooks.bootIdentity;
 }else{
  held.release();await run;
 }
 if(rejected){
  assert.equal(await run,'retry-rejected-claim');
  assert.equal(boot.getBootModeStartupEvidence().outcome,'refused-before-write');
  assert.equal(commits,0);
  assert.equal(ports.settings.extensions.bootModesAppliedBoot,undefined);
  assert(!ports.calls.slice(begin).some(c=>c.op==='startup.steam'||c.op==='input.cas'||c.op==='monitor.apply'));
  delete ports.hooks.inputReceiptCommit;
  await boot.restoreSelectedBootMode({wire:{...power.wire,powerPublicationRevision:28},current:()=>true});
 }else if(mode==='identity-retired'){
  const next=boot.restoreSelectedBootMode({wire:{...power.wire,powerPublicationRevision:28},current:()=>true});
  assert.notEqual(next,run);
  await next;
  held.release();
 }else if(mode!=='ack-lost-current'){
  // A submitted claim keeps its original startup promise.
  assert.equal(boot.restoreSelectedBootMode({...power,current:()=>true}),run);
  await run;
 }
 assert.equal(commits,Number(mode!=='submitted-retired'));
 assert.equal(ports.settings.extensions.bootModesClaimWriteId,writeId);
 const writes=ports.calls.slice(begin).filter(row=>row.op==='startup.steam');
 const applied=mode==='ack-lost-current'||mode==='identity-retired'||rejected;
 assert.equal(writes.length,Number(applied));
 const evidence=boot.getBootModeStartupEvidence();
 assert.equal(evidence.outcome,applied?'active-marked':'power-retired',mode);
 assert.equal(evidence.claim,applied||mode==='steam-read-retired'?'confirmed':'submitted');
 assert.equal(evidence.attempt,rejected||mode==='identity-retired'?2:1);
 assert.equal(evidence.publication,evidence.attempt===2?28:27);
 assert.equal(evidence.mode,'steam');assert.equal(evidence.sourceRevision,doc.revision);
 assert.deepEqual(boot.getBootModeStartupEvidence(),evidence,'finished evidence must not accrue idle time');
 assert(!JSON.stringify(evidence).includes('fixture-'),'do not include raw boot IDs or settings');
 assert.equal(ports.settings.extensions.bootModesActiveBoot,applied?'fixture-windows-boot-1':undefined);
 if(['committed-retired','steam-read-retired'].includes(mode))assert.equal(ports.settings.extensions.bootModesStartupResult.status,'partial');
 console.log('PASS boot claim startup '+mode);
}
{
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;ports.settings.extensions.bootModes=doc;
 ports.hooks.recoveryState={source:'main'};
 let attempts=0;
 ports.hooks.inputReceiptCommit=async()=>{
  if(++attempts===1)throw Error('earlier claim completion unknown');
  throw Object.assign(new ports.SettingsPowerSuperseded(),{nativeWriteNotStarted:true});
 };
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>true};
 const run=boot.restoreSelectedBootMode(power);
 assert.equal(await run,undefined);assert.equal(attempts,2);
 assert.equal(boot.restoreSelectedBootMode(power),run);
 assert(!ports.calls.some(c=>c.op==='startup.steam'||c.op==='input.cas'||c.op==='monitor.apply'));
 console.log('PASS boot claim later rejection cannot disprove an earlier lost reply');
}
for(const mode of ['current','retired-before-commit','native-retired-first','retired-after-commit','ack-lost-current']){
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;ports.settings.extensions.bootModes=structuredClone(doc);
 ports.hooks.recoveryState={source:'main'};
 let current=true,submitted=0,committed=0,resultBefore,scopedReads=0;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 ports.hooks.settingsRead=()=>{if(submitted)scopedReads++;};
 ports.hooks.settingsWrite=draft=>{
  if(!draft.extensions.bootModesActiveBoot)return;
  submitted++;resultBefore=structuredClone(ports.settings.extensions.bootModesStartupResult);
  if(mode==='retired-before-commit')current=false;
  if(mode==='native-retired-first')throw new ports.SettingsPowerSuperseded();
 };
 ports.hooks.scopedInputReceiptAfterCommit=(draft,permit)=>{
  if(!draft.extensions.bootModesActiveBoot)return;
  assert.equal(permit,power);committed++;
  if(mode==='retired-after-commit')current=false;
  if(mode==='ack-lost-current')throw Error('fixture lost active marker acknowledgement');
 };
 const run=boot.restoreSelectedBootMode(power);
 await run;
 assert.equal(boot.restoreSelectedBootMode({...power,current:()=>true}),run);
 assert.equal(submitted,1);
 assert.equal(committed,Number(!['retired-before-commit','native-retired-first'].includes(mode)));
 assert.equal(scopedReads,Number(mode==='ack-lost-current'));
 assert.equal(ports.settings.extensions.bootModesActiveBoot,committed?'fixture-windows-boot-1':undefined);
 assert.deepEqual(ports.settings.extensions.bootModesStartupResult,resultBefore);
 console.log('PASS boot active marker '+mode);
}
for(const mode of ['current','native-retired-first','retired-after-commit']){
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;ports.settings.extensions.bootModes=structuredClone(doc);
 ports.hooks.recoveryState={source:'main'};
 let current=true,submitted=0,committed=0,events=0;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 const isResult=draft=>draft.extensions.bootModesStartupResult?.revision===doc.revision+1&&!draft.extensions.bootModesActiveBoot;
 ports.hooks.settingsWrite=draft=>{
  if(!isResult(draft))return;
  submitted++;
  if(mode==='native-retired-first')throw new ports.SettingsPowerSuperseded();
 };
 ports.hooks.scopedInputReceiptAfterCommit=(draft,permit)=>{
  if(!isResult(draft))return;
  assert.equal(permit,power);committed++;
  if(mode==='retired-after-commit')current=false;
 };
 const previousWindow=globalThis.window;
 const target=new EventTarget();globalThis.window=target;
 target.addEventListener('boot-mode:changed',()=>events++);
 try{await boot.restoreSelectedBootMode(power);}finally{
  if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;
 }
 assert.equal(submitted,1);
 assert.equal(committed,Number(mode!=='native-retired-first'));
 assert.equal(events,Number(mode==='current'));
 assert.equal(ports.settings.extensions.bootModesStartupResult.revision,doc.revision+committed);
 assert.equal(ports.settings.extensions.bootModesActiveBoot,mode==='current'?'fixture-windows-boot-1':undefined);
 console.log('PASS boot initial result '+mode);
}
for(const mode of ['current','native-retired-first','retired-after-commit']){
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;ports.settings.extensions.bootModes=structuredClone(doc);
 ports.hooks.recoveryState={source:'main'};
 let current=true,submitted=0,committed=0;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 const isSnapshot=draft=>draft.extensions.bootModes?.revision===doc.revision+1 &&
  draft.extensions.bootModesStartupResult?.revision===doc.revision;
 ports.hooks.settingsWrite=(draft,kind)=>{
  if(kind!=='input-receipt'||!isSnapshot(draft)||ports.settings.extensions.bootModes?.revision!==doc.revision+1)return;
  submitted++;
  if(mode==='native-retired-first')throw new ports.SettingsPowerSuperseded();
 };
 ports.hooks.scopedInputReceiptAfterCommit=(draft,permit)=>{
  if(!isSnapshot(draft)||submitted===committed)return;
  assert.equal(permit,power);committed++;
  if(mode==='retired-after-commit')current=false;
 };
 const run=boot.restoreSelectedBootMode(power);
 await run;
 assert.equal(boot.restoreSelectedBootMode({...power,current:()=>true}),run);
 assert.equal(submitted,1);
 assert.equal(committed,Number(mode!=='native-retired-first'));
 assert.equal(ports.settings.extensions.bootModesStartupResult.revision,doc.revision+Number(mode==='current'));
 assert.equal(ports.settings.extensions.bootModesActiveBoot,mode==='current'?'fixture-windows-boot-1':undefined);
 console.log('PASS boot active snapshot '+mode);
}
for(const mode of ['current','native-retired-first','retired-after-input-commit','ordinary-mode-write-failure']){
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;
 doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'disabled',mouse:'off'};
 ports.settings.extensions.bootModes=structuredClone(doc);
 const initial=ports.settings.input.revision,persona=ports.settings.input.outputTarget.persona;
 let current=true,inputAttempts=0,inputCommits=0,modeWrites=0;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 ports.hooks.inputCas=permit=>{
  assert.equal(permit,power);inputAttempts++;
  if(mode==='native-retired-first')throw new ports.SettingsPowerSuperseded();
 };
 ports.hooks.scopedInputCasAfterCommit=()=>{
  inputCommits++;
  if(mode==='retired-after-input-commit')current=false;
 };
 ports.hooks.settingsWrite=(draft,kind)=>{
  if(kind!=='input-receipt'||draft.extensions.bootModes?.revision!==doc.revision+1||ports.settings.extensions.bootModes?.revision===doc.revision+1)return;
  modeWrites++;
  if(mode==='ordinary-mode-write-failure')throw Error('fixture mode write failed');
 };
 const run=boot.restoreSelectedBootMode(power);
 if(mode==='ordinary-mode-write-failure')await assert.rejects(run,/fixture mode write failed/);else await run;
 assert.equal(inputAttempts,mode==='ordinary-mode-write-failure'?2:1);
 assert.equal(inputCommits,mode==='native-retired-first'?0:inputAttempts);
 assert.equal(modeWrites,Number(['current','ordinary-mode-write-failure'].includes(mode)));
 assert.equal(ports.settings.input.revision,initial+inputCommits);
 assert.equal(ports.settings.input.outputTarget.persona,['current','retired-after-input-commit'].includes(mode)?'disabled':persona);
 assert.equal(ports.settings.extensions.bootModes.current,mode==='current'?'steam':doc.current);
 assert.equal(ports.settings.extensions.bootModesActiveBoot,mode==='current'?'fixture-windows-boot-1':undefined);
 console.log('PASS boot input transaction '+mode);
}
for(const mode of ['current','retired-after-submit']){
 const f=createSettingsFixture(bw,{...defaults});
 const old=await f.repo.loadSettings(),begin=f.state.calls.length;
 const submitted=defer(),held=defer();
 let current=true;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 if(mode==='retired-after-submit')f.state.beforeWrite=()=>{submitted.release();return held.task;};
 const run=f.repo.compareAndSwapInputSettings(old.input.revision,
  {outputTarget:{...old.input.outputTarget,persona:'steamdeck'}},undefined,{origin:'boot-mode',powerPublication:power});
 if(mode==='retired-after-submit'){
  const denied=assert.rejects(run,error=>error instanceof f.repo.SettingsPowerSuperseded);
  await Promise.race([submitted.task,run]);current=false;held.release();await denied;
 }else assert.equal((await run).ok,true);
 const calls=f.state.calls.slice(begin).filter(row=>row.cmd==='settings.write');
 assert.equal(calls.length,1);
 assert.equal(calls[0].args.expectedInputRevision,old.input.revision);assert.equal(calls[0].args.guardBootMode,true);
 assert.deepEqual(Array.from(calls[0].args.powerScope),[2,1,5]);assert.equal(calls[0].args.powerPublicationRevision,27);
 assert.equal(f.document().input.revision,old.input.revision+1);
 assert.equal(f.document().input.outputTarget.persona,'steamdeck');
 console.log('PASS boot input repository '+mode);
}
for(const mode of ['current','native-retires-backend-first','late-enable-success']){
 const {boot,model,ports}=await runtimeBundle(undefined,{inMemory:true});
 const doc=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 doc.boot='steam';doc.bootEnabled=true;
 doc.scenes.steam.overrides.input={...structuredClone(doc.global.input),persona:'dualsense-edge',mouse:'ymcc'};
 ports.settings.extensions.bootModes=structuredClone(doc);
 let current=true;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 ports.hooks.mouseBackend=(_owner,_backend,permit)=>{
  assert.equal(permit,power);
  if(mode==='native-retires-backend-first')return {ok:false,reason:'power-transition'};
 };
 ports.hooks.mouseWrite=(_owner,on,permit)=>{
  assert.equal(permit,power);
  if(on===true&&mode==='late-enable-success')current=false;
 };
 const run=boot.restoreSelectedBootMode(power);
 await run;
 assert.equal(boot.restoreSelectedBootMode({...power,current:()=>true}),run);
 assert.equal(ports.calls.filter(row=>row.op==='input.cas').length,1);
 assert.equal(ports.calls.filter(row=>row.op==='mouse.backend').length,1);
 assert.deepEqual(ports.calls.filter(row=>row.op==='mouse.enable').map(row=>row.value),
  mode==='native-retires-backend-first'?[false]:[false,true]);
 assert.equal(ports.settings.input.outputTarget.persona,'dualsense-edge');
 assert.equal(ports.settings.extensions.bootModesActiveBoot,mode==='current'?'fixture-windows-boot-1':undefined);
 assert.equal(ports.settings.extensions.bootModesStartupResult.revision,doc.revision+Number(mode==='current'));
 console.log('PASS boot mouse transaction '+mode);
}
{
 const source=ts.createSourceFile('gameproc.ts',fs.readFileSync(new URL('../src/bridge/gameproc.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
 const names=['requestMouseControl','setMouseModeEnabled','setMouseBackend','setMouseModePolicy'];
 const declarations=source.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text));
 assert.equal(declarations.length,names.length);
 const bridge=ts.transpile(declarations.map(n=>n.getText(source)).join('\n'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
 const exports={},calls=[],owner={input:{revision:4},extensions:{}};
 let current=true,captures=0;
 const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 const fallback={wire:{powerScope:[3,2,6],powerPublicationRevision:29},current:()=>true};
 runInNewContext(bridge,{exports,isNativeRuntime:true,captureSharedPowerPublicationPermit:()=>{captures++;return fallback;},
  confirmSharedPowerPublication:async permit=>permit.current(),
  invoke:async(cmd,args)=>{calls.push({cmd,args});return {ok:true};}});
 await exports.setMouseModeEnabled(false,owner,power);
 await exports.setMouseBackend('ymcc',owner,undefined,power);
 await exports.setMouseModePolicy('auto',owner,undefined,undefined,1,power);
 assert.deepEqual(calls.map(row=>row.cmd),['mouseMode.set','mouseMode.setBackend','mouseMode.setPolicy']);
 assert(calls.every(row=>row.args.powerScope===power.wire.powerScope&&row.args.powerPublicationRevision===27&&row.args.bootContext===owner));
 current=false;
 await assert.rejects(exports.setMouseModeEnabled(true,owner,power),/电源状态/);
 assert.equal(calls.length,3);assert.equal(captures,0);
 await exports.setMouseModeEnabled(true);
 assert.equal(captures,1);assert.equal(calls[3].args.powerPublicationRevision,29);
 console.log('PASS boot mouse bridge forwards the original power permit');
}
// Global library switches are not scene preferences. Check the actual
// settings writer and fresh readers before and after both boot UI batches.
{
 const {model,boot}=await runtimeBundle(undefined,{inMemory:true,reuseCompiled:true});
 const base=model.createBootModeDocument(await boot.captureBootModeSnapshot());
 const permit={wire:{powerScope:[2,1,5],powerPublicationRevision:28},current:()=>true};
 const keys=['steamOptiClientLink','steamControllerCursorHide','steamMenuGameIdRepair'];
 for(const id of model.BOOT_MODE_IDS)for(const key of keys)for(const initial of [undefined,true,false]){
  const doc={...structuredClone(base),current:id,boot:id,bootEnabled:true,revision:17};
  const ui={...defaults.ui,...Object.fromEntries(keys.map(k=>[k,false]))};
  if(initial===undefined)delete ui[key];else ui[key]=initial;
  const f=createSettingsFixture(bw,{...defaults,ui,extensions:{...defaults.extensions,bootModes:doc}});
  await f.ui.loadUiSettings();
  assert.equal(f.ui.getUiSetting(key),initial!==false);
  assert.equal(await f.ui.refreshUiScopedSwitch(key,permit),initial!==false);
  const desired=initial===false;
  assert.equal(await f.ui.setUiScopedSwitch(key,desired,permit),desired);
  const origin={origin:'boot-mode',bootContext:{input:f.document().input,extensions:{bootModes:doc}}};
  await f.ui.setBootSteamWallpaperPreferences({steamDynamicWallpaperEnabled:false,steamWallpaperBackgroundDownload:false,steamWallpaperDownloadCpuThreshold:30},origin,permit,()=>true);
  await f.ui.setBootBackgroundPreferences({theme:'red-black',videoBatteryPause:false},origin,permit,()=>true);
  const reopened=createSettingsFixture(bw,f.text());
  await reopened.ui.loadUiSettings();
  for(const other of keys){
   assert.equal(reopened.document().ui[other],other===key?desired:false);
   assert.equal(reopened.ui.getUiSetting(other),other===key?desired:false);
  }
  assert.deepEqual(reopened.document().extensions.bootModes,JSON.parse(JSON.stringify(doc)));
  console.log('PASS global Steam library switch across boot UI batches',id,key,String(initial));
 }
}
for(const module of ['steamWallpaper','background'])for(const mode of ['current','queued-retired','owner-retired','late-receipt','boot-conflict']){
 const background=module==='background';
 const initial=background?{theme:'blue-black',dynamicBackgroundEnabled:false,backgroundOpacity:0.35,backgroundBlur:5,videoBatteryPause:true}:
  {steamDynamicWallpaperEnabled:true,steamWallpaperBackgroundDownload:true,steamWallpaperDownloadCpuThreshold:15};
 const desired=background?{theme:'red-black',dynamicBackgroundEnabled:true,backgroundOpacity:0.45,backgroundBlur:11,videoBatteryPause:false}:
  {steamDynamicWallpaperEnabled:false,steamWallpaperBackgroundDownload:false,steamWallpaperDownloadCpuThreshold:30};
 const pick=ui=>Object.fromEntries(Object.keys(initial).map(key=>[key,ui[key]]));
 const boot={schema:1,revision:7,current:'steam'};
 const f=createSettingsFixture(bw,{...defaults,ui:{...defaults.ui,...initial},extensions:{...defaults.extensions,bootModes:boot}});
 await f.ui.loadUiSettings();
 const base=f.state.writes.length, begin=f.state.calls.length;
 const options={origin:'boot-mode',bootContext:{input:f.document().input,extensions:{bootModes:boot}}};
 const held=defer(),submitted=defer();
 let current=true,owner=true;
 const permit={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
 if(mode==='late-receipt')f.state.beforeWrite=args=>{submitted.release(args);return held.task;};
 if(mode==='boot-conflict')f.state.beforeWrite=()=>{
  const concurrent=f.document();concurrent.extensions.bootModes.revision++;
  f.state.files.set(f.state.file.toLowerCase(),JSON.stringify(concurrent));
 };
 const run=f.ui[background?'setBootBackgroundPreferences':'setBootSteamWallpaperPreferences'](desired,options,permit,()=>owner);
 if(mode==='queued-retired')current=false;
 if(mode==='owner-retired')owner=false;
 if(mode==='late-receipt'){
  const reject=assert.rejects(run,/SUPERSEDED/);await submitted.task;current=false;held.release();await reject;
 }else if(mode==='current')await run;
 else await assert.rejects(run,mode==='queued-retired'?/SUPERSEDED/:mode==='owner-retired'?/OWNER_CHANGED/:/配置|BOOT|conflict/);
 const calls=f.state.calls.slice(begin).filter(row=>row.cmd==='settings.write');
 const submittedWrite=['current','late-receipt','boot-conflict'].includes(mode),committed=['current','late-receipt'].includes(mode);
 assert.equal(calls.length,Number(submittedWrite));assert.equal(f.state.writes.length,base+Number(committed));
 if(submittedWrite){
  const args=calls[0].args;
  assert.equal(args.guardBootMode,true);assert.deepEqual(Array.from(args.powerScope),[2,1,5]);assert.equal(args.powerPublicationRevision,27);
  assert.deepEqual(pick(JSON.parse(args.content).ui),background?{...desired,backgroundBlur:0}:desired);
 }
 // Legacy blur is ignored by the current UI. A retired or rejected write
 // must still leave the original disk value intact, not rewrite it to zero.
 const normalizedDesired=background?{...desired,backgroundBlur:0}:desired;
 const normalizedInitial=background?{...initial,backgroundBlur:0}:initial;
 assert.deepEqual(pick(f.document().ui),committed?normalizedDesired:initial);
 assert.deepEqual(pick(f.ui.getUiSettings()),mode==='current'?normalizedDesired:normalizedInitial);
 console.log('PASS boot '+module+' batch '+mode);
}
for (const key of ['steamOptiClientLink','steamControllerCursorHide','steamMenuGameIdRepair','steamWallpaperPauseOnBattery','steamWallpaperBackgroundDownload','steamWallpaperDownloadCpuThreshold','steamDynamicWallpaperEnabled']) {
 const numeric=key==='steamWallpaperDownloadCpuThreshold',initial=numeric?15:true,desired=numeric?30:false;
 const f=createSettingsFixture(bw,{...defaults,ui:{...defaults.ui,[key]:initial}});
 await f.ui.loadUiSettings();
 const held=defer(),submitted=defer(),base=f.state.writes.length;
 let revision=11;
 const permit=()=>{const n=revision;return {operationKey:'2:1:1:0',wire:{powerScope:[2,1,1],powerPublicationRevision:n},current:()=>n===revision};};
 f.state.beforeWrite=args=>{submitted.release(args);return held.task;};
 const stale=assert.rejects(numeric?f.ui.setUiWallpaperDownloadCpuThreshold(desired,permit()):f.ui.setUiScopedSwitch(key,desired,permit()),/SUPERSEDED/);
 const args=await submitted.task;
 assert.deepEqual(Array.from(args.powerScope),[2,1,1]);assert.equal(args.powerPublicationRevision,11);
 revision++;held.release();await stale;
 assert.equal(f.document().ui[key],desired);assert.equal(f.ui.getUiSetting(key),initial);
 assert.equal(await (numeric?f.ui.refreshUiWallpaperDownloadCpuThreshold(permit()):f.ui.refreshUiScopedSwitch(key,permit())),desired);
 assert.equal(f.ui.getUiSetting(key),desired);assert.equal(f.state.writes.length,base+1);
 console.log('PASS production Steam preference IPC + retired receipt '+key);
}
{
 const f=createSettingsFixture(bw,{...defaults, ui:{...defaults.ui,floatingSummonEnabled:true,fxSoundAutoRepair:true}});
 await f.ui.loadUiSettings();
 assert.equal(f.ui.getUiSetting('floatingSummonEnabled'),true);
 let revision=4;
 const make=()=>{const n=revision;return {operationKey:'2:1:1:0',wire:{powerScope:[2,1,1],powerPublicationRevision:n},current:()=>revision===n};};
 const port=defer(), submitted=defer();
 f.state.beforeWrite=args=>{submitted.release(args);return port.task;};
 const operation=f.ui.setUiScopedSwitch('floatingSummonEnabled',false,make());
 const err=assert.rejects(operation,/SUPERSEDED/);
 const call=await submitted.task;
 assert.equal(call.powerPublicationRevision,4);assert.deepEqual(Array.from(call.powerScope),[2,1,1]);
 revision++;port.release();await err;
 assert.equal(f.document().ui.floatingSummonEnabled,false);
 assert.equal(f.ui.getUiSetting('floatingSummonEnabled'),true);
 const callsBeforeReadback = f.state.calls.length;
 assert.equal(await f.ui.refreshUiScopedSwitch('floatingSummonEnabled',make()),false);
 const readback = f.state.calls.slice(callsBeforeReadback).filter(call => call.cmd === 'fs.readTextFile');
 assert.equal(readback.length, 1);
 assert.deepEqual(Array.from(readback[0].args.powerScope), [2,1,1]);
 assert.equal(readback[0].args.powerPublicationRevision, 5);
 assert.equal(f.ui.getUiSetting('floatingSummonEnabled'),false);
 assert.equal(f.state.writes.length,1);assert.equal(f.document().ui.fxSoundAutoRepair,true);
 assert.equal(await f.ui.setUiScopedSwitch('fxSoundAutoRepair',false,make()),false);
 assert.equal(f.state.writes.length,2);assert.equal(f.document().ui.floatingSummonEnabled,false);
 console.log('PASS production repository + IPC ambiguous commit and fresh scoped readback');
}

{
 const ui={...defaults.ui, floatingSummonEnabled:false};
 delete ui.videoBatteryPause;
 const f=createSettingsFixture(bw,{...defaults,ui});
 await f.ui.loadUiSettings();
 assert.equal(f.ui.getUiSetting('videoBatteryPause'),true);
 const writesBefore=f.state.writes.length;
 let rev=7;
 const permit=()=>{const n=rev;return {operationKey:'2:1:1:0',wire:{powerScope:[2,1,1],powerPublicationRevision:n},current:()=>rev===n};};
 const port=defer(), submitted=defer();
 f.state.beforeWrite=args=>{submitted.release(args);return port.task;};
 const rejected=assert.rejects(f.ui.setUiScopedSwitch('videoBatteryPause',false,permit()),/SUPERSEDED/);
 const call=await submitted.task;
 assert.equal(call.powerPublicationRevision,7);assert.deepEqual(Array.from(call.powerScope),[2,1,1]);
 rev++;port.release();await rejected;
 assert.equal(f.document().ui.videoBatteryPause,false);
 assert.equal(f.ui.getUiSetting('videoBatteryPause'),true);
 assert.equal(await f.ui.refreshUiScopedSwitch('videoBatteryPause',permit()),false);
 assert.equal(f.ui.getUiSetting('videoBatteryPause'),false);
 assert.equal(f.state.writes.length,writesBefore+1);assert.equal(f.document().ui.floatingSummonEnabled,false);
 console.log('PASS video repository default + production IPC retired reply and fresh readback');
}

function extractFunctions(name,source,names){
 const tree=ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true);
 const list=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text));
 assert.equal(list.length,names.length);
 return list.map(n=>n.getText(tree)).join('\n');
}
const app=parse(fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content;
const battery=fs.readFileSync(new URL('../src/bridge/backgroundPolicy.ts',import.meta.url),'utf8').replace('export function nextLowBatteryStatic','function nextLowBatteryStatic');
const appCode=ts.transpile([
 extractFunctions('App.ts',app,['onUiSettingsLoaded','updateLowBatteryStatic','reconcileBackgroundLifecycle','shouldSuspendBackgroundVideo','isVideoPlaybackBlockedByPower']),
 extractFunctions('backgroundPolicy.ts',battery,['nextLowBatteryStatic']),
].join('\n'),{target:ts.ScriptTarget.ES2022});
for(const [label,batteryPercent,current,next,ready,initiallySuspended,finalStatic,wantsReconcile,wantsSuspend,wantsResume] of [
 ['DC above threshold enables pause',60,false,true,true,false,false,1,1,0],
 ['low-battery threshold enters static once',15,false,true,true,false,true,1,1,0],
 ['unrelated settings do not restart media',60,false,false,true,false,false,0,0,0],
 ['denied lifecycle prevents resume',60,true,false,false,true,false,1,0,0],
 ['Ready permits resume on DC after disable',60,true,false,true,true,false,1,0,1],
]){
 const ref=value=>({value});let reconciles=0,suspends=0,resumes=0;
 const ctx={backgroundPosition:ref(''),backgroundOpacity:ref(0),backgroundBlur:ref(0),
  getBackgroundPosition:()=>'',getBackgroundOpacity:()=>0,getBackgroundBlur:()=>0,getUiSetting:()=>next,
  backgroundVideoAutoPause:ref(current),lowBatteryStatic:ref(false),
  topMonitorData:ref({batteryPercent,chargeW:-2,ac:0,hasBattery:true}),
  backgroundKind:ref('video'),documentVisible:ref(true),nativeWindowVisible:ref(true),backgroundVideoSuspended:ref(initiallySuspended),
  getSharedPowerLifecycle:()=>({ready}),isUiPowerReady:power=>power.ready,
  recordReconcile:()=>reconciles++,
  wallpaperPowerPaused:ref(false),videoPowerState:ref('discharging'),
  LOW_BATTERY_STATIC_PERCENT:20,LOW_BATTERY_RESUME_PERCENT:25,
  suspendBackgroundVideo:()=>suspends++,resumeBackgroundVideo:()=>resumes++,
 };
 runInNewContext(appCode+'\nconst originalReconcile = reconcileBackgroundLifecycle; reconcileBackgroundLifecycle = () => { recordReconcile(); originalReconcile(); }; onUiSettingsLoaded();',ctx);
 assert.equal(ctx.lowBatteryStatic.value,finalStatic,label);
 assert.deepEqual([reconciles,suspends,resumes],[wantsReconcile,wantsSuspend,wantsResume],label);
 console.log('PASS App video settings: '+label);
}

// Run the repository reset against a delayed Native receipt, not a real profile.
{
 const repo=ts.createSourceFile('settingsRepository.ts',fs.readFileSync(new URL('../src/bridge/settingsRepository.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
 const resetCode=ts.transpile(repo.statements.filter(n=>ts.isFunctionDeclaration(n)&&
  ['localSettingsForReset','resetAllUserSettings'].includes(n.name?.text)).map(n=>n.getText(repo)).join('\n'),
  {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
 for(const mode of ['clean','changed','new-game','new-display','read-failure','backup-failure','unconfirmed']){
  const old='ymcc.y.lossless.v1:', restore='ymcc.menu.brightness.restore.v1:ac';
  const added=mode==='new-display'?'ymcc.menu.display.v1:other:ac':old+'other';
  const data={[old]:'global',[restore]:'pending',unrelated:'keep'};
  let invalidations=0,failRead=false;
  const localStorage=new Proxy(data,{
   get:(target,k)=>k==='getItem'?key=>target[key]??null:k==='removeItem'?key=>delete target[key]:target[k],
   ownKeys:target=>{if(failRead)throw Error('storage unavailable');return Object.keys(target);}
  });
  const ctx={exports:{},localStorage,writeQueue:Promise.resolve(),settingsLocationResolved:true,SETTINGS_FILE:'memory',
   getSettingsGeneration:()=>1,assertSettingsGeneration:g=>assert.equal(g,1),normalize:x=>x,clearSettingsCache:()=>invalidations++,
   settingsStore:{resetAll:async(_,defaults,local)=>{
    assert.deepEqual({...local},{[old]:'global'});
    await Promise.resolve();
    if(mode.startsWith('new-'))data[added]='game';
    if(mode==='changed')data[old]='edited';
    failRead=mode==='read-failure';
    return {ok:mode!=='unconfirmed',allSettingsReset:true,backups:['memory.ui.before-user-reset-42-1000-1'],backupReady:mode!=='backup-failure'};
   }}};
  runInNewContext(resetCode,ctx);
  const run=ctx.exports.resetAllUserSettings({current:()=>true,wire:{}},()=>true);
  if(mode==='unconfirmed'){
   // Even an unconfirmed reset may have committed; discard stale writes, not local data.
   await assert.rejects(run);assert.equal(invalidations,1);assert.equal(data[old],'global');
  }else{
   const result=await run;
   assert.equal(result.localReady,['clean','backup-failure'].includes(mode),mode);
   assert.equal(result.backupReady,mode!=='backup-failure');
   assert.equal(invalidations,1);
   assert.equal(data[old],mode==='changed'?'edited':undefined);
   if(mode.startsWith('new-'))assert.equal(data[added],'game');
  }
  assert.equal(data[restore],'pending');assert.equal(data.unrelated,'keep');
  console.log('PASS user reset: '+mode);
 }
}

{
 const confirm=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='confirmMaintenance');
 const confirmCode=ts.transpile(confirm.getText(ast),{target:ts.ScriptTarget.ES2022});
 const translations=JSON.parse(fs.readFileSync(new URL('../src/locale/en.json',import.meta.url),'utf8'));
 for(const [localReady,backupReady,fragment,reason] of [
  [false,false,'恢复主配置','Recover primary settings before full reset'],
  [false,false,'写入校验','Cannot verify reset recovery copy'],
  [false,false,'备份失败','Cannot back up settings; reset cancelled'],
  [true,true,'全部生效'],[false,true,'本地偏好已清除'],[true,false,'恢复副本已更新'],[false,false,'本地偏好或恢复副本']
 ]){
  let message='',reloads=0;
  const dialog={},ctx={maintenanceAction:{value:'reset'},maintenancePower:{current:()=>true},
   maintenanceDialog:{value:dialog},document:{},topGamepadModal:()=>dialog,settingsActive:{value:true},
   isUiVisible:()=>true,settingsSection:{value:'appearance'},maintenanceOpening:{value:false},
   Error,maintenanceError:{value:''},updateActionFeedback:()=>()=>{},
   resetAllUserSettings:async()=>{if(reason)throw Error(reason);return {localReady,backupReady};},
   resetMessage:{value:''},resetWarningKey:'ymcc.reset-result',closeMaintenance:()=>{},
   sessionStorage:{setItem:(_,v)=>{message=v;}},window:{location:{reload:()=>reloads++}}};
  await runInNewContext(confirmCode+'\nconfirmMaintenance({})',ctx);
  if(reason){
   assert.equal(reloads,0);assert.equal(message,'');assert.ok(ctx.maintenanceError.value.includes(fragment));
   assert.ok(translations[ctx.maintenanceError.value]);console.log('PASS reset rejected: '+fragment);continue;
  }
  assert.equal(reloads,1);assert.ok(message.includes(fragment),message);
  assert.ok(translations[message]);assert.equal(ctx.resetMessage.value,message);
  console.log('PASS reset receipt: '+fragment);
 }
}

// Exercise the production queue, API and IPC with a reset that commits before
// the renderer knows its outcome. Only the storage and host reply are simulated.
for(const full of [true,false])for(const mode of ['lost','malformed','accepted','directory','primary-readback',
 ...(full?['missing-ui','other-ui','bad-ui','main-only','wrong-type','mixed-reset','duplicate-ui','normalized-ui']:[])]){
 const archived=mode==='accepted'||mode==='normalized-ui';
 const unconfirmedLocal=full&&!archived&&!['lost','malformed','directory','primary-readback'].includes(mode);
 const sent=defer(),finish=defer(),key='ymcc.y.lossless.v1:game';
 const localStorage={[key]:'old',getItem(k){return this[k]??null;},removeItem(k){delete this[k];}};
 const powerScope=[7,3,19],permit={current:()=>true,wire:{powerScope,powerPublicationRevision:11}};
 const f=createSettingsFixture(bw,defaults,undefined,{localStorage,resetSettings:async args=>{
  sent.release(args);await finish.task;
  if(mode==='lost')throw Error('reset reply lost');
  if(mode==='primary-readback')throw Error('Cannot verify reset primary settings');
  if(mode==='malformed')return {ok:true};
  const suffix='.before-user-reset-42-1000-1',ui=args.path+'.ui'+suffix;
  const backups=mode==='missing-ui'?[]:mode==='other-ui'?['Q:/other/yeman-settings.json.ui'+suffix]:
   mode==='bad-ui'?[ui+'.tmp']:mode==='main-only'?[args.path+suffix]:mode==='wrong-type'?[null,1]:
   mode==='mixed-reset'?[args.path+suffix,args.path+'.ui.before-user-reset-42-999-1']:mode==='duplicate-ui'?[ui,ui]:
   mode==='normalized-ui'?[ui.toUpperCase().replace(/\\/g,'/')]:full?[args.path+suffix,ui]:[args.path+suffix];
  return {ok:true,allSettingsReset:full,backupReady:true,backups,protectedDataRecovered:!full};
 }});
 await f.repo.loadSettings();
 const before=f.repo.getSettingsGeneration();
 const reset=full?f.repo.resetAllUserSettings(permit,()=>true):f.repo.resetApplicationSettings(()=>powerScope);
 const request=await sent.task;
 assert.equal(request.confirm,full?'reset-all-ymcc-settings':'reset-application-settings');
 f.seed(f.state.file,request.defaults);
 const writes=f.state.writes.length;
 let mutations=0;
 const queued=f.repo.updateSettings(doc=>{
  mutations++;doc.cpu.ccdMode=2;
  doc.extensions.bootModes={schema:1,current:'steam',boot:'steam',bootEnabled:true,revision:1};
 });
 const result=Promise.allSettled([reset,queued]);
 if(mode==='directory')f.repo.setSettingsDirectory('Q:/other-memory-profile');
 finish.release();
 const [receipt,edit]=await result;
 const label=(full?'full':'repair')+' '+mode;
 if(edit.status!=='rejected')console.error('unexpected reset replay',label,{mutations,writes:f.state.writes.length-writes,
  ccd:f.document().cpu.ccdMode,boot:f.document().extensions.bootModes?.boot});
 assert.equal(edit.status,'rejected',label+' replayed queued edit');
 assert.match(edit.reason.message,/旧请求已取消/,label);
 assert.equal(mutations,0,label);assert.equal(f.state.writes.length,writes,label);
 assert.equal(f.document().extensions.bootModes,undefined,label);
 assert.equal(f.repo.getSettingsGeneration(),before+1,label);
 assert.equal(receipt.status,archived||unconfirmedLocal?'fulfilled':'rejected',label);
 assert.equal(localStorage[key],archived&&full?undefined:'old',label);
 if(full&&receipt.status==='fulfilled')assert.equal(receipt.value.localReady,archived,label);
 if(mode!=='directory'){
  await f.repo.updateSettings(doc=>{doc.cpu.ccdMode=1;});
  assert.equal(f.document().cpu.ccdMode,1,label+' blocked a new edit after settlement');
  assert.equal(f.document().extensions.bootModes,undefined,label);
 }
 console.log('PASS production reset queue: '+label);
}

for(const full of [true,false])for(const cancel of [true,false]){
 const sent=defer(),finish=defer(),powerScope=[7,3,19];
 let live=true,calls=0;
 const f=createSettingsFixture(bw,defaults,undefined,{resetSettings:args=>{
  calls++;assert.equal(f.document().cpu.ccdMode,2);
  f.seed(f.state.file,args.defaults);
  return {ok:true,allSettingsReset:full,backupReady:true,backups:[],protectedDataRecovered:!full};
 }});
 await f.repo.loadSettings();
 const generation=f.repo.getSettingsGeneration();
 f.state.beforeWrite=()=>{sent.release();return finish.task;};
 const edit=f.repo.updateSettings(doc=>{doc.cpu.ccdMode=2;});
 await sent.task;
 const reset=full?f.repo.resetAllUserSettings({wire:{powerScope,powerPublicationRevision:11},current:()=>live},()=>true)
  :f.repo.resetApplicationSettings(()=>live?powerScope:null);
 await flush();
 assert.equal(calls,0,'reset overtook an earlier write');
 live=!cancel;finish.release();await edit;
 const receipt=await reset;
 assert.equal(receipt===null,cancel);
 assert.equal(calls,cancel?0:1);
 assert.equal(f.repo.getSettingsGeneration(),generation+calls);
 assert.equal(f.document().cpu.ccdMode,cancel?2:defaults.cpu.ccdMode);
 console.log('PASS production reset waits for earlier edit: '+(full?'full':'repair')+(cancel?' cancelled':' accepted'));
}

// Let the real IPC timers expire together, then deliver the late responses.
// No simulation of the Native clock guard: this checks renderer behavior only.
await Promise.all([true,false].map(async full=>{
 const sent=defer(),release=defer(),wire={powerScope:[7,3,19],powerPublicationRevision:11};
 const localStorage={['ymcc.y.lossless.v1:late']:'keep',getItem(key){return this[key]??null;},removeItem(key){delete this[key];}};
 const f=createSettingsFixture(bw,defaults,undefined,{localStorage,resetSettings:async args=>{
  sent.release(args);await release.task;
  return {ok:true,allSettingsReset:full,backupReady:true,backups:[]};
 }});
 await f.repo.loadSettings();
 const generation=f.repo.getSettingsGeneration(),started=Date.now();
 const op=full?f.repo.resetAllUserSettings({wire,current:()=>true},()=>true):f.repo.resetApplicationSettings(()=>wire.powerScope);
 const timedOut=assert.rejects(op,e=>e.code==='IPC_TIMEOUT'&&e.command==='settings.reset');
 const request=await sent.task;
 assert.ok(Number.isSafeInteger(request.requestedAtUnixMs)&&request.requestedAtUnixMs>=started&&request.requestedAtUnixMs<=Date.now());
 const queued=assert.rejects(f.repo.updateSettings(doc=>{doc.cpu.ccdMode=2;}),/旧请求已取消/);
 await timedOut;await queued;
 const elapsed=Date.now()-request.requestedAtUnixMs;
 assert.ok(elapsed>=14950);
 release.release();await flush();
 assert.equal(f.repo.getSettingsGeneration(),generation+1);
 assert.equal(localStorage['ymcc.y.lossless.v1:late'],'keep');
 assert.equal(f.document().cpu.ccdMode,defaults.cpu.ccdMode);
 console.log('PASS production IPC reset timeout and late receipt: '+(full?'full':'repair')+' '+elapsed+'ms');
}));
