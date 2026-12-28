import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCompositionEnvironment} from './navigation.mjs';
const {profiles: splitRegistrationProfiles,localLaunchControl: ds2LaunchControl}=JSON.parse(readFileSync(new URL('./ds2-split-registration-field.json',import.meta.url),'utf8'));
const nativeShortcutField=JSON.parse(readFileSync(new URL('./native-shortcut-field.json',import.meta.url),'utf8'));
const exactShortcutField=JSON.parse(readFileSync(new URL('./exact-shortcut-field.json',import.meta.url),'utf8'));
const {profiles: stalkerStartupProfiles}=JSON.parse(readFileSync(new URL('./stalker-startup-pair-field.json',import.meta.url),'utf8'));
export function registerCompositionCases(environment){
 const {fixture,identityFixture,cacheFocusMethods,actualActivation,check,checks,cases,plain,compositionMethods,equalMethod,getState,promiseVariant}=environment;
 const allCases=[],contextReads=[];let activeCase=null;
async function execute(name,fn){activeCase=name;await fn();cases.push(name);activeCase=null;}
function model(options={}){
 const f=actualActivation({healthy:options.healthy===true}),w=f.overlay,windows=f.windows,ui=f.ui,info=w.params.browserInfo;
 if(options.observableParams){
  let currentAppid=w.params.appid;
  Object.defineProperty(w.params,'appid',{enumerable:true,configurable:true,get(){return currentAppid},set(value){currentAppid=value}});
 }
 const A=f.proof.appid,B=730,sourceA=options.signed?(A|0):A,sourceB=B;
 if(options.logicalBrowserApp){
  f.proof.registeredAppid=A;w.params.appid=A;info.m_unAppID=A;f.rows[0].appID=A;
 }
 const overview=f.window.appStore.m_mapApps.get(A);overview.appid=options.signed?(A|0):A;
 if(options.override!==undefined)overview.shortcut_override_appid=options.override;
 const other={appid:B,gameid:String(B),app_type:0,local_per_client_data:{display_status:4}};
 f.window.appStore.m_mapApps.set(B,other);ui.m_runningAppIDs=options.single?[sourceA]:[sourceA,sourceB];
 f.window.appStore.GetAppOverviewByAppID=id=>f.window.appStore.m_mapApps.get(id)||f.window.appStore.m_mapApps.get(id>>>0);
 windows.m_mapAppWindows=new Map([[sourceA,{focusedWindowID:0xabc}],[sourceB,{focusedWindowID:0xdef}]]);
 Object.assign(windows,new Function('return ({'+compositionMethods.GetAppFocusedWindowID+'});')());
 const native=[],globalStates=f.states;let phase='outside-key',desired=0;
 const browser=f.nav.RootWindow;browser.browserInfo=info;
 const api={SetComposition(mode,queue,windowID){native.push({phase,self:this,mode,queue:plain(queue),windowID});if(options.throwSupplement&&phase==='after-ensure')throw Error('native-uncertain');if(options.promiseSupplement&&phase==='after-ensure')return options.rejectPromiseSupplement?Promise.reject(new Error('native-composition-rejected')):Promise.resolve('unconfirmed');return undefined;}};
 browser.SteamClient={Window:api};
 w.BrowserWindow=options.late?null:browser;w.m_BrowserWindow=w.BrowserWindow;
 w.MainRunningAppID=options.globalA?sourceA:sourceB;w.MainRunningApp=options.globalA?overview:other;
 const methods=new Function('a','c','g','s','I','D','SteamClient','A','return ({'+[compositionMethods.EnsureCorrectComposition,compositionMethods.EnsureCorrectGameOverlayState,equalMethod,getState].join(',')+'});')(
  {tw:f.window.appStore},{U5N:769},{oy:ui},{I5:{Hidden:0,Notification:1,Overlay:2,Opaque:3,OverlayKeyboard:4,VirtualMenu:5}},769,()=>{},f.client,{j3:()=>({IN_GAMESCOPE:false})});
 const cs={...methods,m_Instance:w,GetName:()=> 'original-composition-vm',ComputeOverallMinimumRequestedComposition:()=>desired,GetOverridingComposition:()=>null,
  m_eLatestCompositionState:0,m_eLastPushedToWebHelperCompositionState:{eCompositionMode:0,appidCompositionQueue:[769],windowID:0},m_bPushedOverlayUISinceHidden:false};
 w.CompositionStateStore=cs;
 if(options.cache){const q=options.globalA?[overview.shortcut_override_appid||overview.appid,769]:[B,769];cs.m_eLastPushedToWebHelperCompositionState={eCompositionMode:2,appidCompositionQueue:q,windowID:options.globalA?0xabc:0xdef};cs.m_eLatestCompositionState=2;}
 if(options.close){f.setOverlayMenu(2);desired=2;}
 const receiver=f.originalQuickReceiver;
 w.OnQuickAccessButtonPressed=function(){
  if(!options.noop)receiver.call(this);else f.keyCalls.push(['overlay','OnQuickAccessButtonPressed']);
  desired=options.keyboard?4:(f.overlayMenu?2:0);phase='original-ensure';
  cs.EnsureCorrectComposition();f.ensureCache=plain(cs.m_eLastPushedToWebHelperCompositionState);
  f.ensureCacheObject=cs.m_eLastPushedToWebHelperCompositionState;f.ensureQueueObject=f.ensureCacheObject.appidCompositionQueue;
  phase='after-ensure';
  if(options.late){w.BrowserWindow=browser;w.m_BrowserWindow=browser;}
  options.afterEnsure?.(f);
 };
 if(options.homeComposition){
 const homeReceiver=w.OnHomeButtonPressed;
 w.OnHomeButtonPressed=function(){
  const value=homeReceiver.call(this);desired=f.overlayMenu?2:0;phase='original-ensure';
  cs.EnsureCorrectComposition();f.ensureCache=plain(cs.m_eLastPushedToWebHelperCompositionState);
  f.ensureCacheObject=cs.m_eLastPushedToWebHelperCompositionState;f.ensureQueueObject=f.ensureCacheObject.appidCompositionQueue;
  phase='after-ensure';options.afterEnsure?.(f);return value;
 };
 }
 f.composition={A,B,sourceA,overview,other,cs,browser,api,native,globalStates,windows,ui,info,setDesired:v=>{desired=v}};
 f.send=(operation='menu.button',menu='quick-access')=>f.fn({operation,menu,menuGame:f.proof});
 return f;
}
const extra=f=>f.composition.native.filter(x=>x.phase==='after-ensure');
const originalCalls=f=>f.composition.native.filter(x=>x.phase==='original-ensure');
function base(f,r,keys=1){
 check('one-original-key',f.keyCalls.length===keys);
 check('official-cache-object-preserved',f.composition.cs.m_eLastPushedToWebHelperCompositionState===f.ensureCacheObject);
 check('official-cache-queue-object-preserved',f.ensureQueueObject===f.composition.cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue);
 check('official-cache-values-preserved',JSON.stringify(f.ensureCache)===JSON.stringify(f.composition.cs.m_eLastPushedToWebHelperCompositionState));
 check('correct-native-this-mode',f.composition.native.every(x=>x.self===f.composition.api&&[0,2,4].includes(x.mode)));
 check('no-force-focus',f.forced.length===0);
}
function supplement(f,r){
 base(f,r);const calls=extra(f),q=[f.composition.overview.shortcut_override_appid||f.composition.overview.appid,769];
 check('selected-game-native-tuple-exactly-once',calls.length===1&&calls[0].mode===2&&JSON.stringify(calls[0].queue)===JSON.stringify(q)&&calls[0].windowID===0xabc);
 check('original-key-runtime-opened',r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===2);
 check('registered-short-never-forced',calls[0].queue[0]!==f.proof.registeredAppid);
 check('native-submit-receipt',r.menuTarget.composition?.nativeRequestSubmitted===true);
}
const add=(name,fn,tag='affected')=>allCases.push({name,fn,tag});
function missingReceiver({healthy=true, mode='repair', registration}={}) {
 const f=identityFixture({healthy,registration}),windows=f.window.SteamUIStore.WindowStore;
 const row=f.rows[0],cache=f.window.overlayStore.m_mapBrowserInfo;
 Object.assign(row,{nScreenWidth:842,nScreenHeight:474,flDisplayScale:1.14});
 Object.assign(f.window.overlayStore,{m_eUIMode:4,m_bVRMode:false});
 f.window.SteamUIStore.MainInstanceUIMode=mode==='desktop-main'?7:4;
 if(mode==='main-mode-change'){
  const values=cache.values.bind(cache);
  cache.values=()=>{f.window.SteamUIStore.MainInstanceUIMode=7;return values();};
 }
 windows.BHasVRMainWindow=()=>false;
 windows.GamepadUIMainWindowInstance.IsAnyVRWindow=()=>false;
 let receiver=mode==='existing'?f.overlay:undefined;
 const created=[];
 windows.GetInstanceForPID=pid=>pid===row.unPID?receiver:undefined;
 windows.OnOverlayBrowserCreated=function(info,width,height,scale){
  created.push({info:plain(info),width,height,scale});
  if(mode==='uncertain')return {then(){}};
  if(mode!=='no-receiver')receiver=f.overlay;
 };
 if(mode==='cache-mismatch')cache.set('host',{...f.overlay.params.browserInfo,m_nBrowserID:row.nBrowserID+1});
 if(mode==='cache-missing')cache.clear();
 if(mode==='duplicate')f.rows.push({...row,nBrowserID:row.nBrowserID+1,gameID:'9'});
 if(mode==='vr')f.window.overlayStore.m_bVRMode=true;
 if(mode==='account-change')f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};};
 return {f,created,row,publish:window=>{receiver=window;}};
}
add('explicit QAM repairs only the missing registered receiver then sends its original key',async()=>{
 const {f,created,row}=missingReceiver(),r=await f.send();
 check('missing-creation-once',created.length===1&&created[0].info.m_unPID===row.unPID&&created[0].info.m_nBrowserID===row.nBrowserID&&created[0].width===842&&created[0].height===474);
 check('missing-routed-to-overlay',r.ok&&r.mutated&&r.runtimeAccepted&&r.menuTarget.source==='steam-proven-game-overlay'&&r.menuTarget.routing.overlayRepair==='created-missing-receiver'&&f.keyCalls.length===1&&f.keyCalls[0][0]==='overlay');
},'missing-receiver');
add('explicit QAM recovers a full shortcut ID reported by Steam as the stored ID',async()=>{
 const {f,created,row}=missingReceiver({healthy:false});
 const id=String(f.proof.appid),app=f.proof.appid&0xffffff;f.proof.registeredGameid64=id;
 f.proof.registeredAppid=app;row.appID=app;f.overlay.params.appid=app;f.overlay.params.browserInfo.m_unAppID=app;
 row.gameID=id;f.overlay.params.gameid=id;f.overlay.params.browserInfo.m_gameID=id;
 const r=await f.send();
 check('missing-stored-registration',r.ok&&r.menuTarget.routing.overlayRepair==='created-missing-receiver'&&created[0].info.m_gameID===id&&f.keyCalls.length===1&&f.keyCalls[0][0]==='overlay');
 const registration={logical:4279376404,full:'18379781702487638016',registered:'4279376404',app:1186324};
 for(const variant of ['registered-alias','logical','foreign','registered-also-running','late-foreign','late-registered-also-running','created-with-foreign-override']){
  const {f,created,row}=missingReceiver({registration}),ui=f.window.SteamUIStore,windows=ui.WindowStore;
  const overview=f.window.appStore.m_mapApps.get(registration.logical),cache=f.window.overlayStore.m_mapBrowserInfo;
  f.overlay.MainRunningAppID=registration.logical|0;f.overlay.MainRunningApp=overview;
  ui.m_runningAppIDs=[registration.logical|0];
  overview.local_per_client_data.display_status=11;
  f.onRead=()=>{
   overview.local_per_client_data.display_status=4;
   overview.shortcut_override_appid=variant==='logical'?(registration.logical|0):variant==='foreign'?730:registration.app;
   if(variant==='registered-also-running')ui.m_runningAppIDs.push(registration.app);
  };
  if(variant.startsWith('late-')){
   const values=cache.values.bind(cache);
   cache.values=()=>{
    if(variant==='late-foreign')overview.shortcut_override_appid=730;
    else ui.m_runningAppIDs.push(registration.app);
    return values();
   };
  }
  if(variant==='created-with-foreign-override'){
   const create=windows.OnOverlayBrowserCreated;
   windows.OnOverlayBrowserCreated=function(...args){
    const value=create.apply(this,args);overview.shortcut_override_appid=730;return value;
   };
  }
  const r=await strict(f),accept=['registered-alias','logical'].includes(variant),create=accept||variant==='created-with-foreign-override';
  check('missing-qualified-override-'+variant,r.ok===accept&&r.mutated===create&&f.menu===0&&f.nativeReads===1&&
   f.keyCalls.length===Number(accept)&&created.length===Number(create));
  if(create)check('missing-qualified-override-exact-host-'+variant,created[0].info.m_unPID===row.unPID&&
   created[0].info.m_nBrowserID===row.nBrowserID&&created[0].info.m_unAppID===registration.app&&created[0].info.m_gameID===registration.registered);
  if(accept)check('missing-qualified-override-one-original-edge-'+variant,r.keyDelivered&&r.runtimeAccepted&&
   f.overlayMenu===2&&f.keyCalls[0][0]==='overlay'&&r.menuTarget.routing.overlayRepair==='created-missing-receiver');
  else check('missing-qualified-override-no-alias-or-write-'+variant,!f.window.__ymccMenuGameAlias&&f.states.length===0);
 }
 for(const variant of ['exact','split','foreign','main','owner-changed','receiver-vanished','expired','missing-account-changed','missing-expired','unlocked',
  'late-no-constructor','late-no-geometry-split','late-no-cache','late-two-running','missing-no-geometry',
  'missing-two-running','late-mode-changed','late-lock-screen','late-no-cache-split','late-mode-changed-during-lock-read',
  'late-other-cached','missing-other-cached','late-other-cached-split','late-cached-host-conflict','late-cached-game-conflict',
  'late-other-cached-add-matching','late-other-cached-add-conflict','late-other-cached-swap-cache',
  'late-other-cached-add-matching-split','late-other-cached-add-conflict-split','missing-other-cached-add-matching-split']){
  const {f,created,publish,row}=missingReceiver({healthy:!variant.endsWith('split')}),ui=f.window.SteamUIStore,windows=ui.WindowStore;
  const overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  if(variant==='late-no-constructor')delete windows.OnOverlayBrowserCreated;
  if(variant.includes('no-geometry'))delete row.nScreenWidth;
  if(variant.startsWith('late-no-cache'))f.window.overlayStore.m_mapBrowserInfo.clear();
  if(variant.includes('other-cached')||variant.startsWith('late-cached-')){
   const cache=f.window.overlayStore.m_mapBrowserInfo;
   const other={...f.overlay.params.browserInfo,m_unPID:row.unPID+1,m_nBrowserID:row.nBrowserID+1,m_unAppID:730,m_gameID:'730'};
   if(variant==='late-cached-host-conflict')other.m_unPID=row.unPID;
   if(variant==='late-cached-game-conflict')other.m_gameID=row.gameID;
   cache.clear();cache.set('unrelated',other);
  }
  if(variant.endsWith('two-running'))ui.m_runningAppIDs.push(730);
  let locked=false,lateLookup=false;
  if(variant==='late-lock-screen')ui.GetShowingLockScreen=()=>locked;
  if(variant==='late-mode-changed-during-lock-read')ui.GetShowingLockScreen=()=>{if(lateLookup)ui.MainInstanceUIMode=7;return false;};
  const original=windows.GetInstanceForPID;let lookedUp=0;
  windows.GetInstanceForPID=function(...args){
   if(++lookedUp===2){
    lateLookup=true;
    if(variant==='foreign')f.overlay.params={...f.overlay.params,gameid:'730'};
    if(variant==='main')windows.GamepadUIMainWindowInstance=f.overlay;
    if(variant==='owner-changed')f.overlay.MainRunningAppID=730;
    if(variant==='missing-account-changed')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(variant==='expired'||variant==='missing-expired')f.advance(3001);
    if(variant==='late-mode-changed')ui.MainInstanceUIMode=7;
    if(variant==='late-lock-screen')locked=true;
    if(variant.includes('other-cached-add-matching')||variant.includes('other-cached-add-conflict')){
     const inserted={...f.overlay.params.browserInfo};
     if(variant.includes('add-conflict'))inserted.m_nBrowserID++;
     f.window.overlayStore.m_mapBrowserInfo.set('target',inserted);
    }
    if(variant==='late-other-cached-swap-cache')f.window.overlayStore.m_mapBrowserInfo=new Map(f.window.overlayStore.m_mapBrowserInfo);
    if(!variant.startsWith('missing-'))publish(f.overlay);
   }
   if(lookedUp===3&&variant==='receiver-vanished')publish(null);
   return original.apply(this,args);
  };
  const r=variant==='unlocked'?await f.send():await strict(f),accepted=['exact','split','late-no-constructor','late-no-geometry-split','late-no-cache','late-two-running',
   'late-other-cached','late-other-cached-add-matching','late-other-cached-add-matching-split'].includes(variant);
  check('missing-receiver-publishes-during-check-'+variant,r.ok===accepted&&f.nativeReads===1&&f.keyCalls.length===Number(accepted)&&
   f.menu===0&&f.overlayMenu===2*Number(accepted)&&created.length===0);
  if(accepted)check('missing-receiver-published-owner-'+variant,r.keyDelivered&&r.runtimeAccepted&&
   r.menuTarget.routing.receiverPublication==='same-registered-receiver-confirmed'&&!r.menuTarget.routing.overlayRepair);
  else check('missing-receiver-published-refusal-'+variant,!r.mutated&&!r.keyDelivered&&!f.window.__ymccMenuGameAlias&&f.states.length===0&&
   r.reason===({'foreign':'steam-menu-game-window-changed','main':'steam-menu-game-window-changed',
    'owner-changed':'steam-qam-game-composition-unconfirmed','receiver-vanished':'steam-menu-game-window-changed',
    'expired':'steam-qam-game-edge-expired','missing-expired':'steam-qam-game-edge-expired',
    'missing-account-changed':'steam-menu-game-overlay-repair-context-changed','unlocked':'steam-menu-game-overlay-repair-context-changed',
    'missing-no-geometry':'steam-menu-game-overlay-repair-unavailable','missing-two-running':'steam-qam-game-composition-unconfirmed',
    'late-mode-changed':'steam-menu-game-overlay-repair-context-changed','late-lock-screen':'steam-menu-game-overlay-repair-context-changed',
    'late-no-cache-split':'steam-menu-game-native-cache-changed','late-mode-changed-during-lock-read':'steam-menu-game-overlay-repair-context-changed',
    'missing-other-cached':'steam-menu-game-overlay-repair-context-changed','late-other-cached-split':'steam-menu-game-overlay-repair-context-changed',
    'late-cached-host-conflict':'steam-menu-game-overlay-repair-context-changed','late-cached-game-conflict':'steam-menu-game-overlay-repair-context-changed',
    'late-other-cached-add-conflict':'steam-menu-game-overlay-repair-context-changed','late-other-cached-swap-cache':'steam-menu-game-overlay-repair-context-changed',
    'late-other-cached-add-conflict-split':'steam-menu-game-overlay-repair-context-changed',
    'missing-other-cached-add-matching-split':'steam-menu-game-overlay-repair-context-changed'})[variant]);
 }
 for(const variant of ['same-map-exact','new-map-split','unrelated-cache-split','stale-composition','wrong-game',
  'stopped','account-replaced','registration-replaced','lookup-replaced','expired','no-receiver',
  'first-map-exact','first-new-map-split','first-no-receiver','first-stale-composition',
  'first-wrong-game','first-expired','first-lookup-replaced','first-registration-replaced']){
  const publishOverviewAtFirstLookup=variant.startsWith('first-');
  const exact=!variant.endsWith('-split');
  const {f,created,publish,row}=missingReceiver({healthy:exact}),ui=f.window.SteamUIStore,windows=ui.WindowStore;
  const w=f.overlay,store=f.window.appStore,map=store.m_mapApps,appid=f.proof.appid,prior=map.get(appid);
  const cache=f.window.overlayStore.m_mapBrowserInfo;
  w.MainRunningAppID=appid;w.MainRunningApp=prior;
  if(variant==='unrelated-cache-split'||variant==='no-receiver'){
   cache.clear();cache.set('other',{...w.params.browserInfo,m_unPID:row.unPID+1,m_gameID:'730',m_unAppID:730});
  }
  const next={...prior,local_per_client_data:{display_status:variant==='stopped'?11:4}};
  if(variant.endsWith('wrong-game'))next.gameid='730';
  const lookup=windows.GetInstanceForPID;let reads=0;
  windows.GetInstanceForPID=function(pid){
   if(pid!==f.proof.hostPid)return lookup.call(this,pid);
   ++reads;
   if(reads===(publishOverviewAtFirstLookup?1:2)){
    if(variant==='same-map-exact'||variant==='first-map-exact')map.set(appid,next);
    else store.m_mapApps=new Map([[appid,next]]);
    if(!variant.endsWith('stale-composition'))w.MainRunningApp=next;
    if(variant==='account-replaced')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(variant.endsWith('registration-replaced'))w.params.browserInfo.m_nBrowserID++;
    if(variant.endsWith('lookup-replaced'))windows.GetInstanceForPID=lookup;
    if(variant.endsWith('expired'))f.advance(3001);
    if(variant==='unrelated-cache-split')cache.set('held',{...w.params.browserInfo});
   }
   if(reads===2&&!variant.endsWith('no-receiver'))publish(w);
   return lookup.call(this,pid);
  };
  const r=await strict(f),accepted=['same-map-exact','new-map-split','unrelated-cache-split',
    'first-map-exact','first-new-map-split'].includes(variant);
  check('missing-overview-late-same-edge-'+variant,reads>=(publishOverviewAtFirstLookup&&!accepted?1:2)&&
   f.nativeReads===1&&created.length===0&&r.ok===accepted&&
   f.keyCalls.length===Number(accepted)&&f.overlayMenu===2*Number(accepted)&&f.menu===0);
  check('missing-overview-late-keeps-owner-'+variant,accepted?r.keyDelivered&&r.runtimeAccepted&&
   r.menuTarget.routing.receiverPublication==='same-registered-receiver-confirmed'&&
   r.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed'&&!r.menuTarget.routing.overlayRepair:
   !r.keyDelivered&&!r.mutated&&!f.window.__ymccMenuGameAlias&&f.states.length===0);
  if(variant==='first-no-receiver')check('missing-overview-first-no-receiver-cannot-create',reads===2&&
   r.reason==='steam-menu-game-overlay-repair-context-changed');
 }
},'missing-receiver');
add('existing receiver and non-button operations do not create an overlay',async()=>{
 const {f,created}=missingReceiver({mode:'existing'});const r=await f.send();
 check('missing-existing-untouched',r.ok&&f.keyCalls.length===1&&created.length===0);
 for(const [operation,menu] of [['menu.inspect','quick-access'],['menu.button','main'],['menu.qam.retry','quick-access']]){
  const {f,created}=missingReceiver(),r=await f.fn({operation,menu,menuGame:f.proof});
  check('missing-non-owner-'+operation+menu,!r.ok&&!r.mutated&&created.length===0&&f.keyCalls.length===0);
 }
},'missing-receiver');
add('stale or ambiguous missing receiver is refused before any key or creation',async()=>{
 for(const mode of ['cache-mismatch','cache-missing','duplicate','vr','account-change','desktop-main','main-mode-change']){
  const {f,created}=missingReceiver({mode}),r=await f.send();
  check('missing-reject-'+mode,!r.ok&&!r.mutated&&created.length===0&&f.keyCalls.length===0);
 }
},'missing-receiver');
add('unconfirmed receiver creation is marked mutated with zero key replay',async()=>{
 for(const mode of ['uncertain','no-receiver']){
  const {f,created}=missingReceiver({mode}),r=await f.send();
  check('missing-uncertain-'+mode,!r.ok&&r.mutated&&created.length===1&&f.keyCalls.length===0);
 }
},'missing-receiver');
function provenFollowup(){
 const options={ignore:true},f=identityFixture({healthy:true}),original=f.overlay.OnQuickAccessButtonPressed;
 f.overlay.OnQuickAccessButtonPressed=function(){
  if(!options.ignore)return original.call(this);
  f.keyCalls.push(['overlay','OnQuickAccessButtonPressed']);
 };
 // The explicit proof targets the game even while the generic route is the main window.
 f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>0;
 const ticket={id:'proven-qam',startedAt:f.now};
 const send=(operation,menuGame=f.proof)=>f.fn({operation,menu:'quick-access',menuGame,qamFollowup:ticket});
 return {f,options,ticket,send};
}
add('proven game QAM never replays its original receiver while generic context is main',async()=>{
 const {f,options,send}=provenFollowup();
 const r=await send('menu.button');
 check('proof-first-edge',r.ok&&r.keyDelivered&&r.qamRecovery?.status==='awaiting-menu'&&f.keyCalls.length===1);
 options.ignore=false;f.advance(750);
 const retry=await send('menu.qam.retry');
 check('proof-no-second-key',retry.ok&&!retry.mutated&&retry.qamRecovery?.status==='game-replay-disabled'&&retry.qamRecovery.terminal&&f.overlayMenu===0&&f.menu===0&&f.keyCalls.length===1);
},'proven-followup');
const strict=(f,edge={issuedAt:f.now,deadline:f.now+3000},more={})=>f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'game',menuGame:f.proof,qamEdge:edge,...more});
add('Steam Home shares exact native launcher exclusion without redirecting the key',async()=>{
 for(const variant of ['launcher-first','game-first','close','no-proof','third','wrong-browser','same-host','window-replaced','composition-changed','not-running','shortcut','inspect']){
  const id=292030;
  const f=identityFixture({healthy:true,registration:variant==='shortcut'?undefined:{logical:id,full:String(id),registered:String(id),app:id}});
  Object.assign(f.proof,{steamCreated:'2',gameCreated:'4',hostCreated:'5'});
  const ui=f.window.SteamUIStore,store=ui.WindowStore,overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  if(variant!=='shortcut')overview.app_type=1;
  if(variant==='not-running')overview.local_per_client_data.display_status=11;
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  if(variant==='composition-changed')f.overlay.MainRunningApp={...overview};
  const older={...f.rows[0],unPID:902,nBrowserID:903};
  if(variant==='game-first')f.rows.push(older);else f.rows.unshift(older);
  if(variant==='third')f.rows.push({...older,unPID:904,nBrowserID:905});
  if(variant==='same-host')f.rows.push({...older,unPID:901,appID:730,gameID:'730'});
  let wrong=0,reads=0;
  const launcher={...f.overlay,OnHomeButtonPressed(){++wrong;}};
  ui.ActiveWindowInstance=launcher;
  store.GetInstanceForPID=pid=>pid!==901||(++reads>1&&variant==='window-replaced')?launcher:f.overlay;
  store.GetOverlayInstances=()=>[launcher,f.overlay];
  if(variant==='close')f.setOverlayMenu(1);
  const r=await f.fn({operation:variant==='inspect'?'menu.inspect':'menu.button',menu:'main',menuGame:f.proof,
   ...(variant==='no-proof'?{}:{menuGameOlderBrowser:{hostPid:902,browserId:variant==='wrong-browser'?904:903,hostCreated:'3'}})});
  const ok=['launcher-first','game-first','close'].includes(variant);
  check('native-home-launcher-'+variant,r.ok===ok&&wrong===0&&f.menu===0&&f.keyCalls.length===Number(ok)&&
   (ok?r.menuTarget.routing.olderRegistration==='excluded-proven-older-host'&&f.nativeReads===1&&
    f.overlayMenu===(variant==='close'?0:1)&&r.runtimeAccepted:!r.mutated));
 }
},'locked-foreground');
add('locked QAM only excludes one proven older same-card registration',async()=>{
 const card=3301072349,full='14177997780718452736',low=card&0xffffff;
 for(const variant of ['native-2077','native-witcher','native-window-replaced','native-stale-active','native-no-proof','native-no-window','native-third','native-equal','native-wrong-app','no-proof','wrong-browser','equal-birth','unknown-third','selected-host-conflict','no-window','not-running','only-older','lookup-replaced','older-gone','held-older',
   'short-logical','short-low24','short-without-proof','short-other-app','short-only-older','base-with-proof',
   'short-mixed-proven','short-mixed-reverse','short-mixed-foreign','short-mixed-row-changed','short-mixed-third',
   'publication-display','short-publication-full-id','publication-no-window','publication-lookup-replaced',
   'publication-expired','publication-unknown-row','publication-getter-only','publication-account-replaced']){
  const short=variant.startsWith('short-'),base=variant==='base-with-proof';
  const mixed=variant.startsWith('short-mixed-'),reverse=variant==='short-mixed-reverse';
  const native=variant.startsWith('native-'),id=variant==='native-witcher'?292030:1091500;
  const registration=native?{logical:id,full:String(id),registered:String(id),app:id}:short||base?{logical:card,full,registered:String(short?card:low),app:variant==='short-logical'||variant==='short-other-app'||mixed&&!reverse?card:low}:undefined;
  const f=identityFixture({healthy:true,registration}),ui=f.window.SteamUIStore,windows=ui.WindowStore;
  const overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  if(native)overview.app_type=1;
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  Object.assign(f.proof,{steamCreated:'2',gameCreated:'4',hostCreated:'5'});
  const publication=variant.includes('publication-'),fullPending=variant==='short-publication-full-id';
  let statusReads=0;
  if(fullPending)delete overview.gameid;
  else if(variant==='publication-getter-only')Object.defineProperty(overview.local_per_client_data,'display_status',{
   configurable:true,get:()=>++statusReads===1?11:4});
  else if(publication)overview.local_per_client_data.display_status=11;
  const older={...f.rows[0],unPID:902,nBrowserID:903};
  if(mixed)older.appID=reverse?card:low;
  if(variant==='short-other-app')older.appID=low;
  if(variant==='short-mixed-foreign')older.appID=730;
  if(variant==='short-mixed-row-changed')older.appID=card;
  if(variant==='native-wrong-app')older.appID=730;
  if(variant==='native-witcher')f.rows.unshift(older);
  else if(variant!=='older-gone')f.rows.push(older);
  if(variant==='only-older'||variant==='short-only-older')f.rows.shift();
  if(variant==='native-third'||variant==='unknown-third'||variant==='publication-unknown-row'||variant==='short-mixed-third')f.rows.push({...older,unPID:904,nBrowserID:905});
  if(variant==='selected-host-conflict')f.rows.push({...f.rows[0],gameID:'730',appID:730,nBrowserID:906});
  const lookedUp=[];let creates=0,launcherKeys=0;
  const launcher=native?{...f.overlay,params:{...f.overlay.params,browserInfo:{
   ...f.overlay.params.browserInfo,m_unPID:older.unPID,m_nBrowserID:older.nBrowserID}},
   OnQuickAccessButtonPressed(){++launcherKeys;}}:null;
  if(native){
   // The active window and the first AppID match can still point at the launcher.
   ui.ActiveWindowInstance=launcher;
   const receivers=variant==='native-no-window'?[launcher]:
    variant==='native-witcher'?[f.overlay,launcher]:[launcher,f.overlay];
   windows.GetOverlayInstances=app=>app===id?receivers:[];
   windows.GetOverlayInstance=(app,pid)=>windows.GetOverlayInstances(app).find(w=>!pid||w.params.browserInfo.m_unPID===pid);
   f.window.overlayStore.m_mapBrowserInfo.set('launcher',launcher.params.browserInfo);
   if(variant==='native-stale-active')f.window.FocusedAppWindowStore.GetFocusedOverlayPID=()=>older.unPID;
  }
  windows.GetInstanceForPID=pid=>{
   lookedUp.push(pid);
   if(native&&(pid===older.unPID||variant==='native-window-replaced'&&lookedUp.length>1))return launcher;
   if(publication&&lookedUp.length===1){
    if(fullPending)overview.gameid=f.proof.gameid64;
    else if(variant!=='publication-getter-only')overview.local_per_client_data.display_status=4;
    if(variant==='publication-expired')f.advance(3001);
    if(variant==='publication-account-replaced')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
   }
   if(variant==='lookup-replaced'||variant==='publication-lookup-replaced')windows.GetInstanceForPID=()=>f.overlay;
   return pid===901&&!['native-no-window','no-window','publication-no-window'].includes(variant)?f.overlay:null;
  };
  windows.OnOverlayBrowserCreated=()=>{++creates;};
  if(variant==='not-running')overview.local_per_client_data.display_status=11;
  const witness={hostPid:902,browserId:variant==='wrong-browser'?904:903,hostCreated:variant==='equal-birth'||variant==='native-equal'?'4':'3'};
  if(mixed)witness.registeredAppid=variant==='short-mixed-foreign'?730:reverse?card:low;
  const result=await strict(f,undefined,['native-no-proof','no-proof','short-without-proof'].includes(variant)?{}:{menuGameOlderBrowser:witness});
  const accepted=['native-2077','native-witcher','native-stale-active','held-older','older-gone','short-logical','short-low24','short-mixed-proven','short-mixed-reverse','publication-display','short-publication-full-id'].includes(variant);
  check('older-browser-'+variant,result.ok===accepted&&f.keyCalls.length===Number(accepted)&&
   creates===0&&launcherKeys===0&&lookedUp.every(pid=>pid===901)&&f.menu===0&&f.overlayMenu===(accepted?2:0)&&
   (accepted?result.menuTarget?.buttonDispatch==='returned':!result.mutated)&&
   (!(mixed||native)||!accepted||result.menuTarget.routing.olderRegistration==='excluded-proven-older-host'&&f.nativeReads===1)&&
   (!publication||!accepted||result.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed'&&
    result.menuTarget.routing.olderRegistration==='excluded-proven-older-host'&&f.nativeReads===1)&&
   (variant!=='publication-getter-only'||statusReads===1));
 }
},'locked-foreground');
add('locked game QAM cannot dispatch an expired gesture or restore its receiver',async()=>{
 for(const phase of ['queued','early-clock','native-read','before-create','before-alias','alias-install','before-key','clock-backward','monotonic-backward','monotonic-expired','valid-boundary','valid-close','missing-edge','invalid-edge']){
  const missing=['native-read','before-create'].includes(phase);
  const {f,created}=missing?missingReceiver():{f:identityFixture({healthy:phase==='before-key'}),created:[]};
  const ui=f.window.SteamUIStore,overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  const issuedAt=f.now,edge={issuedAt,deadline:issuedAt+40};
  if(phase==='queued')f.advance(41);
  if(phase==='early-clock')f.advance(-5,0);
  if(phase==='native-read')f.onRead=()=>f.advance(41);
  if(phase==='before-create'){
   const cache=f.window.overlayStore.m_mapBrowserInfo,values=cache.values.bind(cache);
   cache.values=()=>{f.advance(41);return values();};
  }
  if(phase==='before-alias'){
   const read=ui.WindowStore.GetInstanceForPID.bind(ui.WindowStore);
   ui.WindowStore.GetInstanceForPID=(...args)=>{f.advance(41);return read(...args);};
  }
  if(phase==='alias-install'){
   const read=f.overlay.MenuStore.GetOpenSideMenu;
   f.overlay.MenuStore.GetOpenSideMenu=()=>{f.advance(41);return read();};
  }
  if(phase==='before-key'){
   const button=f.overlay.OnQuickAccessButtonPressed;
   let reads=0;
   Object.defineProperty(f.overlay,'OnQuickAccessButtonPressed',{get(){if(++reads===3)f.advance(41);return button;}});
  }
  if(phase==='clock-backward')f.onRead=()=>f.advance(-1,0);
  if(phase==='monotonic-backward')f.onRead=()=>f.advance(0,-1);
  if(phase==='monotonic-expired')f.onRead=()=>f.advance(0,41);
  if(phase==='valid-boundary')f.onRead=()=>f.advance(40);
  if(phase==='valid-close'){f.setOverlayMenu(2);f.onRead=()=>f.advance(39);}
  if(phase==='invalid-edge')edge.deadline=issuedAt+3001;
  const r=await strict(f,edge,phase==='missing-edge'?{qamEdge:undefined}:{});
  const valid=['valid-boundary','valid-close'].includes(phase);
  check('dispatch-deadline-'+phase,r.ok===valid&&f.keyCalls.length===Number(valid)&&created.length===0&&f.menu===0);
  if(valid)check('dispatch-valid-menu-'+phase,r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===(phase==='valid-close'?0:2));
  else check('dispatch-expired-no-mutation-'+phase,!r.mutated&&!r.keyDelivered&&f.states.length===0&&
   !f.window.__ymccMenuGameAlias&&f.nativeReads===Number(!['queued','early-clock','missing-edge','invalid-edge'].includes(phase))&&
   r.reason===(['missing-edge','invalid-edge'].includes(phase)?'steam-qam-game-edge-invalid':'steam-qam-game-edge-expired'));
  const timing=r.menuTarget?.gestureClock;
  if(r.reason==='steam-qam-game-edge-expired'){
   const cause=({'early-clock':'before-issue','clock-backward':'wall-regressed','monotonic-backward':'monotonic-regressed',
    'monotonic-expired':'monotonic-expired'})[phase]??'wall-expired';
   check('dispatch-clock-diagnostic-'+phase,timing?.cause===cause&&timing.budgetMs===40&&
    timing.entryOffsetMs===(phase==='early-clock'?-5:phase==='queued'?41:0)&&
    timing.wallOffsetMs===f.now-issuedAt&&
    timing.elapsedMs===(phase==='queued'||phase==='early-clock'||phase==='clock-backward'?0:
      phase==='monotonic-backward'?-1:phase==='monotonic-expired'?41:f.now-issuedAt));
  }else check('dispatch-no-clock-diagnostic-'+phase,timing===undefined);
 }
},'locked-foreground');
add('locked QAM explicitly selects Steam main and never the stale active overlay',async()=>{
 const f=fixture({activeOverlay:true});
 const result=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'steam-main'});
 check('verified-main-single-edge',result.ok&&result.menuTarget.source==='steam-confirmed-main'&&f.keyCalls.length===1&&f.menu===2&&f.overlayMenu===0);
 f.window.SteamUIStore.WindowStore.GamepadUIMainWindowInstance=f.overlay;
 const refused=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'steam-main'});
 check('invalid-main-zero-extra-edges',!refused.ok&&!refused.mutated&&f.keyCalls.length===1);
 for(const qamRoute of ['unknown','game']){
  const unknown=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute});
  check('missing-route-proof-'+qamRoute,!unknown.ok&&!unknown.mutated&&f.keyCalls.length===1);
 }
},'locked-foreground');
add('locked QAM never sends a key or composition to the other running game',async()=>{
 for(const [label,options] of [['open',{}],['close',{close:true}],['stale-cache',{cache:true}],['override',{globalA:true,override:730}]]){
  const f=model(options),r=await strict(f);
  check('foreign-composition-'+label,!r.ok&&!r.mutated&&r.reason==='steam-qam-game-composition-unconfirmed'&&
   f.keyCalls.length===0&&f.menu===0&&f.composition.native.length===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias);
 }
 const f=identityFixture({registration:{logical:4279376404,full:'18379781702487638016',registered:'4279376404',app:1186324}});
 const overview=f.window.appStore.m_mapApps.get(f.proof.appid);
 overview.shortcut_override_appid=f.proof.registeredAppid;f.overlay.MainRunningApp=overview;f.overlay.MainRunningAppID=f.proof.appid;
 f.window.SteamUIStore.m_runningAppIDs.push(f.proof.registeredAppid);
 const collision=await strict(f);
 check('foreign-composition-short-alias-collision',!collision.ok&&!collision.mutated&&
  collision.reason==='steam-qam-game-composition-unconfirmed'&&f.keyCalls.length===0&&f.states.length===0);
},'locked-foreground');
add('locked QAM uses the verified foreground game regardless of the cached native window ID',async()=>{
 const f=model({globalA:true,signed:true}),w=f.composition.windows,a=f.composition.sourceA;
 w.m_mapAppWindows.get(a).focusedWindowID=0;
 for(const expected of [2,0,2]){
  const r=await strict(f);
  check('zero-window-verified-same-game-'+expected,r.ok&&r.keyDelivered&&f.overlayMenu===expected&&f.menu===0);
 }
 check('zero-window-no-foreign-writes',f.keyCalls.length===3&&f.composition.native.every(x=>x.queue.every(id=>id===a||id===769))&&
  f.states.every(([id])=>[f.proof.gameid64,f.proof.registeredGameid64].includes(id)));
},'locked-foreground');
 add('locked QAM does not confirm or focus a retired menu store after delivery',async()=>{
  for(const stage of ['handler','readback','alias-readback','closing','final-diagnostics']){
   const readbacks=[];
   const f=model({globalA:true,single:true,cache:true,close:['closing','final-diagnostics'].includes(stage),afterEnsure:f=>{
    const w=f.overlay,held=w.MenuStore,read=held.GetOpenSideMenu.bind(held);
    const replace=()=>{w.MenuStore={GetOpenSideMenu(){readbacks.push('replacement');return 0;}};};
    if(stage==='handler'||stage==='closing')replace();
    else if(stage==='readback')held.GetOpenSideMenu=()=>{const value=read();replace();return value;};
    else if(stage==='final-diagnostics')f.ui.GetFocusedWindowInstance=()=>{replace();return w;};
    else {
     const cs=f.composition.cs,readState=cs.GetCompositionState.bind(cs);
     cs.GetCompositionState=()=>{const value=readState();replace();return value;};
    }
   }});
   const r=await strict(f);
   check('retired-menu-once-'+stage,r.keyDelivered&&r.menuTarget?.buttonDispatch==='returned'&&
    f.keyCalls.length===1&&f.keyCalls[0][0]==='overlay'&&f.menu===0);
   check('retired-menu-no-false-confirmation-'+stage,r.ok&&r.runtimeAccepted===false&&r.menuTarget.runtimeAccepted===false&&
    r.menu===null&&r.response==='key-delivered-menu-state-unknown'&&r.menuTarget.menuReadback==='store-changed-after-key');
   check('retired-menu-no-new-target-'+stage,readbacks.length===0&&f.forced.length===0&&extra(f).length===0);
  }
 },'locked-foreground');
function nativeShortcutModel(){
 const {tracker,browser,steam}=nativeShortcutField;
 const f=identityFixture({registration:{logical:tracker.appid,full:tracker.gameid64,registered:browser.gameid64,app:browser.appid}});
 const {overlay:w,window,proof}=f,ui=window.SteamUIStore,windows=ui.WindowStore;
 Object.assign(proof,tracker,{hostPid:browser.hostPid,browserId:browser.browserId,steamPid:steam.pid,steamCreated:steam.created,
   hostCreated:String(BigInt(tracker.gameCreated)+1n)});
 Object.assign(w.params.browserInfo,{m_unPID:browser.hostPid,m_nBrowserID:browser.browserId});
 Object.assign(f.rows[0],{unPID:browser.hostPid,nBrowserID:browser.browserId});
 windows.GetInstanceForPID=id=>id===proof.hostPid?w:null;
 w.MainRunningAppID=browser.appid|0;
 w.MainRunningApp={appid:browser.appid,gameid:browser.gameid64,app_type:0x40000000};
 w.OnQuickAccessButtonPressed=f.originalQuickReceiver;
 window.appStore.m_mapApps.clear();ui.m_runningAppIDs=[];
 f.sendSplit=(extra={})=>f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'game',
   qamEdge:{issuedAt:f.now,deadline:f.now+2000},menuGame:f.proof,...extra});
 return f;
}
add('native tracker with exact shortcut host sends only the original locked QAM action',async()=>{
 const f=nativeShortcutModel();
 const open=await f.sendSplit();
 check('split-live-held-overlay-open',open.ok&&open.keyDelivered&&open.runtimeAccepted&&open.before===0&&open.menu===2&&
   open.menuTarget.source==='steam-proven-game-overlay'&&open.menuTarget.routing.identity==='native-tracker-shortcut-host');
 const close=await f.sendSplit();
 check('split-live-held-overlay-close',close.ok&&close.keyDelivered&&close.runtimeAccepted&&close.before===2&&close.menu===0);
 check('split-no-other-receiver-or-state-mirror',f.keyCalls.length===2&&f.keyCalls.every(([receiver])=>receiver==='overlay')&&
   f.nativeReads===2&&f.states.length===0&&!f.window.__ymccMenuGameAlias&&f.window.appStore.m_mapApps.size===0&&
   f.window.SteamUIStore.m_runningAppIDs.length===0);
 for(const name of ['healthy','published','missing','wrong-browser','main','conflict','reader-changed','account-changed','expired','expires-on-read','vanishes']){
   const f=nativeShortcutModel(),ui=f.window.SteamUIStore,windows=ui.WindowStore,w=f.overlay;
   const calls=[],create=()=>calls.push('create');windows.OnOverlayBrowserCreated=create;
   let reads=0,replacementReads=0;
   windows.GetInstanceForPID=function(id){
     calls.push(id);
     if(++reads===1&&name!=='healthy'){
       if(name==='reader-changed')windows.GetInstanceForPID=()=>{++replacementReads;return w;};
       if(name==='account-changed')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
       if(name==='expired')f.advance(2001);
       return null;
     }
     if(reads===2){
       if(name==='wrong-browser')w.params.browserInfo.m_nBrowserID++;
       if(name==='main')windows.GamepadUIMainWindowInstance=w;
       if(name==='conflict')ui.m_runningAppIDs=[f.proof.appid,f.proof.registeredAppid];
       if(name==='expires-on-read')f.advance(2001);
     }
     return id===f.proof.hostPid&&name!=='missing'&&!(name==='vanishes'&&reads>=3)?w:null;
   };
   const result=await f.sendSplit(),accepted=name==='healthy'||name==='published';
   check('split-same-host-late-receiver-'+name,accepted?
     result.ok&&result.keyDelivered&&result.runtimeAccepted&&result.menu===2&&
       result.menuTarget.routing.receiverPublication===(name==='published'?'same-registered-receiver-confirmed':undefined)&&
       f.keyCalls[0]?.[0]==='overlay':
     !result.ok&&!result.mutated&&!result.keyDelivered&&result.reason===({
       missing:'steam-menu-game-window-changed','wrong-browser':'steam-menu-game-window-changed',main:'steam-menu-game-window-changed',
       conflict:'steam-qam-game-composition-unconfirmed','reader-changed':'steam-menu-game-window-changed',
       'account-changed':'steam-menu-game-window-changed',expired:'steam-qam-game-edge-expired',
       'expires-on-read':'steam-qam-game-edge-expired',vanishes:'steam-menu-game-window-changed'})[name]);
   check('split-same-host-late-readonly-'+name,f.nativeReads===1&&f.keyCalls.length===Number(accepted)&&
     f.menu===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias&&f.window.appStore.m_mapApps.size===0&&
     calls.every(id=>id===f.proof.hostPid)&&replacementReads===0&&windows.OnOverlayBrowserCreated===create&&
     (!['reader-changed','account-changed','expired'].includes(name)||reads===1)&&
     (name!=='missing'||reads===2));
 }
},'locked-foreground');
add('native tracker with shortcut host refuses stale or conflicting QAM ownership',async()=>{
 const scenarios=[
   f=>{f.proof.registeredGameid64=String(f.proof.registeredAppid);},
   f=>{f.onRead=()=>{f.rows.push({...f.rows[0],gameID:'730',appID:730});};},
   f=>{f.onRead=()=>{f.overlay.MainRunningAppID=730;};},
   f=>{f.overlay.MainRunningApp.shortcut_override_appid=f.proof.appid;},
   f=>{f.onRead=()=>{f.window.SteamUIStore.m_runningAppIDs=[730];};},
   f=>{f.onRead=()=>{f.window.SteamUIStore.WindowStore.GetInstanceForPID=()=>null;};},
   f=>{f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};};},
   f=>{f.onRead=()=>{f.window.SteamUIStore.WindowStore.GamepadUIMainWindowInstance=f.overlay;};},
   f=>{f.onRead=()=>{f.advance(2100);};}
 ];
 for(const [index,mutate] of scenarios.entries()){
   const f=nativeShortcutModel();mutate(f);const result=await f.sendSplit();
   check('split-conflict-no-key-'+index,!result.ok&&!result.keyDelivered&&f.keyCalls.length===0&&f.states.length===0);
 }
 const f=nativeShortcutModel(),result=await f.sendSplit({qamRoute:undefined,qamEdge:undefined});
 check('split-not-available-to-unlocked-button',!result.ok&&!result.keyDelivered&&f.keyCalls.length===0);
},'locked-foreground');
add('native tracker with exact shortcut host distinguishes another running game from an identity conflict',async()=>{
 const logical=nativeShortcutField.tracker.appid,registered=nativeShortcutField.browser.appid;
 for(const [name,running,accepted] of [
  ['logical',[730,logical],true],['registered-signed',[registered|0,730],true],
  ['both-roles',[logical,registered,730],false],['same-id-twice',[registered,730,registered|0],false],
  ['foreign-duplicate',[registered,730,730],false],['no-target',[730,440],false],
  ['invalid-zero',[registered,0],false],['invalid-u32',[registered,0x100000001],false],
  ['hole',[registered,,730],false],['over-cap',[registered,...Array.from({length:32},(_,i)=>800+i)],false],
  ['late-conflict',[registered,730],false]
 ]){
  const f=nativeShortcutModel(),ui=f.window.SteamUIStore,store=f.overlay.MenuStore;
  ui.m_runningAppIDs=running;
  if(name==='late-conflict'){
   const read=store.GetOpenSideMenu;
   store.GetOpenSideMenu=function(){ui.m_runningAppIDs=[logical,registered,730];return read.call(this);};
  }
  const result=await f.sendSplit();
  check('split-running-list-ownership-'+name,accepted?
   result.ok&&result.keyDelivered&&result.runtimeAccepted&&result.menu===2&&
    result.menuTarget.routing.identity==='native-tracker-shortcut-host'&&f.keyCalls[0]?.[0]==='overlay':
   !result.ok&&!result.keyDelivered&&!result.mutated&&result.reason==='steam-qam-game-composition-unconfirmed');
  check('split-running-list-no-background-or-state-'+name,f.nativeReads===1&&f.keyCalls.length===Number(accepted)&&
   f.menu===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias&&f.window.appStore.m_mapApps.size===0&&
   (name==='late-conflict'||ui.m_runningAppIDs===running));
 }
},'locked-foreground');
add('locked QAM retires only its unused new alias when the key was not invoked',async()=>{
 for(const kind of ['store-replaced','composition-changed','expired','independent-open','already-open','reused','invocation-threw','unknown-state','new-owner']){
  const f=identityFixture(),w=f.overlay,ui=f.window.SteamUIStore,m=w.MenuStore;
  const api=f.client.Overlay,ws=ui.WindowStore;
  const state=api.SetOverlayState,lookup=ws.GetOverlayInstance,list=ws.GetOverlayInstances,destroy=w.Destroy;
  const button=w.OnQuickAccessButtonPressed;
  w.MainRunningAppID=f.proof.appid;w.MainRunningApp=f.window.appStore.m_mapApps.get(f.proof.appid);
  if(kind==='already-open')f.setOverlayMenu(2);
  let reused,held;
  const successor={};
  if(kind==='reused'){
   w.OnQuickAccessButtonPressed=()=>{throw Error('earlier-button-uncertain');};
   const earlier=await strict(f);
   reused=f.window.__ymccMenuGameAlias;
   check('unsent-alias-earlier-uncertain-opening-kept',!earlier.ok&&!earlier.keyDelivered&&
     earlier.reason==='live-api-error'&&earlier.menuTarget?.buttonDispatch==='invoked-unconfirmed'&&
     !!reused&&!reused.activated&&reused.lastState===null);
  }
  let reads=0,invocations=0;
  const call=function(){++invocations;if(kind==='invocation-threw')throw Error('button-uncertain');return button.call(this);};
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{configurable:true,get(){
   if(++reads===3){
    held=f.window.__ymccMenuGameAlias;
    if(['store-replaced','already-open','reused','unknown-state','new-owner'].includes(kind))w.MenuStore={...m};
    if(kind==='unknown-state'||kind==='new-owner'){
     const read=m.GetOpenSideMenu;
     let lateReads=0;
     m.GetOpenSideMenu=function(){
      if(++lateReads===2){
       if(kind==='unknown-state')throw Error('menu-state-unavailable');
       f.window.__ymccMenuGameAlias=successor;
      }
      return read.call(this);
     };
    }
    if(kind==='composition-changed')w.MainRunningAppID=730;
    if(kind==='expired')f.advance(3001);
    if(kind==='independent-open')f.setOverlayMenu(2);
   }
   return call;
  }});
  const result=await strict(f),retired=['store-replaced','composition-changed','expired'].includes(kind);
  const reasons={'store-replaced':'steam-qam-menu-store-changed-before-key','composition-changed':'steam-qam-game-composition-unconfirmed',
   expired:'steam-qam-game-edge-expired','independent-open':'steam-qam-menu-state-changed-before-key',
   'already-open':'steam-qam-menu-store-changed-before-key',reused:'steam-qam-menu-store-changed-before-key','invocation-threw':'live-api-error',
   'unknown-state':'steam-qam-menu-store-changed-before-key','new-owner':'steam-qam-menu-store-changed-before-key'};
  check('unsent-alias-stays-single-and-read-only-'+kind,!!held&&!result.ok&&result.reason===reasons[kind]&&!result.keyDelivered&&
    result.menuTarget?.buttonDispatch===(kind==='invocation-threw'?'invoked-unconfirmed':'not-invoked')&&
    invocations===Number(kind==='invocation-threw')&&f.menu===0&&f.states.length===0);
  check('unsent-alias-retains-only-existing-use-'+kind,retired?
    result.mutated&&held.disposed&&!f.window.__ymccMenuGameAlias&&api.SetOverlayState===state&&ws.GetOverlayInstance===lookup&&ws.GetOverlayInstances===list&&w.Destroy===destroy:
    !held.disposed&&f.window.__ymccMenuGameAlias===(kind==='new-owner'?successor:held)&&(kind!=='reused'||held===reused));
  if(kind==='store-replaced'){
   w.MenuStore=m;
   Object.defineProperty(w,'OnQuickAccessButtonPressed',{value:button});
   const next=await strict(f);
   check('unsent-alias-next-click-opens-once',next.ok&&next.runtimeAccepted&&f.overlayMenu===2&&f.keyCalls.length===1&&
    f.window.__ymccMenuGameAlias!==held&&f.nativeReads===2);
  }
 }
},'locked-foreground');
add('native browser remains on the exact native running and composition checks',async()=>{
 const {nativeBrowserWithShortcutHost:p,steam}=nativeShortcutField;
 for(const published of [true,false]){
   const f=identityFixture({registration:{logical:p.appid,full:p.gameid64,registered:p.gameid64,app:p.appid}});
   Object.assign(f.proof,{gamePid:p.gamePid,gameCreated:p.gameCreated,hostPid:p.hostPid,hostCreated:p.hostCreated,browserId:p.browserId,steamPid:steam.pid,steamCreated:steam.created});
   const w=f.overlay,ui=f.window.SteamUIStore,owner=f.window.appStore.m_mapApps.get(p.appid);
   Object.assign(w.params.browserInfo,{m_unPID:p.hostPid,m_nBrowserID:p.browserId});
   Object.assign(f.rows[0],{unPID:p.hostPid,nBrowserID:p.browserId});
   owner.app_type=0;
   w.MainRunningAppID=p.appid;w.MainRunningApp=owner;
   ui.WindowStore.GetInstanceForPID=id=>id===p.hostPid?w:null;
   if(!published)ui.m_runningAppIDs=[];
   const result=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'game',
     qamEdge:{issuedAt:f.now,deadline:f.now+2000},menuGame:f.proof});
   check('native-ui-exact-running-'+published,published?result.ok&&result.keyDelivered&&result.menu===2&&f.keyCalls.length===1:
     !result.ok&&result.stage==='menu-game-running-app'&&!result.keyDelivered&&f.keyCalls.length===0);
 }
},'locked-foreground');
add('field exact shortcut controls keep one original receiver and no alias work',async()=>{
 const {profiles,steam}=exactShortcutField;
 for(const p of profiles){
   const f=identityFixture({registration:{logical:p.appid,full:p.gameid64,registered:p.gameid64,app:p.appid}});
   const w=f.overlay,ui=f.window.SteamUIStore,owner=f.window.appStore.m_mapApps.get(p.appid);
   Object.assign(f.proof,{gamePid:p.gamePid,gameCreated:p.gameCreated,hostPid:p.hostPid,hostCreated:p.hostCreated,browserId:p.browserId,steamPid:steam.pid,steamCreated:steam.created});
   Object.assign(w.params.browserInfo,{m_unPID:p.hostPid,m_nBrowserID:p.browserId});
   Object.assign(f.rows[0],{unPID:p.hostPid,nBrowserID:p.browserId});
   w.MainRunningAppID=p.appid|0;w.MainRunningApp=owner;
   w.OnQuickAccessButtonPressed=f.originalQuickReceiver;
   ui.WindowStore.GetInstanceForPID=id=>id===p.hostPid?w:null;
   for(const [i,state] of p.states.entries()){
     const result=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'game',
       qamEdge:{issuedAt:f.now,deadline:f.now+2000},menuGame:f.proof});
     check('exact-shortcut-field-'+p.name+'-'+i,result.ok&&result.keyDelivered&&result.runtimeAccepted&&result.menu===state&&
       result.menuTarget.routing.identity==='exact-gameid-confirmed'&&result.menuTarget.source==='steam-proven-game-overlay'&&
       f.nativeReads===i+1&&f.keyCalls.length===i+1&&f.keyCalls.at(-1)[0]==='overlay');
   }
   check('exact-shortcut-no-alias-work-'+p.name,!f.window.__ymccMenuGameAlias&&f.states.length===0&&
     ui.m_runningAppIDs.length===1&&ui.m_runningAppIDs[0]===p.appid);
 }
 for(const variant of ['ready','missing','role-conflict','stopped','alias-held','invalid-mode','wrong-host',
     'ambiguous-running','override','alias-published','store-replaced','expired','short-id',
     'foreign-card-kept','same-card-other-host','same-host-other-card','native-ready','native-wrong-host','native-stopped']){
   const native=variant.startsWith('native-');
   const registration=native?{logical:1245620,full:'1245620',registered:'1245620',app:1245620}:undefined;
   const f=identityFixture({healthy:variant!=='short-id',registration}),w=f.overlay,ui=f.window.SteamUIStore,windows=ui.WindowStore;
   const owner=f.window.appStore.m_mapApps.get(f.proof.appid);
   if(native)owner.app_type=0;
   w.MainRunningApp=owner;w.MainRunningAppID=f.proof.appid|0;
   w.OnQuickAccessButtonPressed=f.originalQuickReceiver;
   let created=0;
   windows.OnOverlayBrowserCreated=()=>{++created;};
   if(variant==='missing')windows.GetInstanceForPID=()=>undefined;
   if(variant==='role-conflict')w.MainRunningApp={...owner};
   if(variant==='stopped'||variant==='native-stopped')owner.local_per_client_data.display_status=11;
   if(variant==='alias-held')f.window.__ymccMenuGameAlias={};
   if(variant==='wrong-host'||variant==='native-wrong-host')++f.rows[0].unPID;
   if(variant==='ambiguous-running')ui.m_runningAppIDs.push(f.proof.appid|0);
   if(variant==='foreign-card-kept'||variant==='same-card-other-host'||variant==='same-host-other-card'){
     const row=f.rows[0],otherId=3109003312,otherGame=((BigInt(otherId)<<32n)|0x02000000n).toString();
     f.rows.push({...row,unPID:row.unPID+Number(variant!=='same-host-other-card'),nBrowserID:row.nBrowserID+1,
       appID:variant==='same-card-other-host'?row.appID:otherId,gameID:variant==='same-card-other-host'?row.gameID:otherGame});
     if(variant==='foreign-card-kept')ui.m_runningAppIDs.push(otherId|0);
   }
   if(variant==='override')owner.shortcut_override_appid=730;
   if(variant==='store-replaced')f.onRead=()=>{f.window.appStore={...f.window.appStore};};
   if(variant==='expired')f.onRead=()=>f.advance(3100);
   const lateAlias=variant==='alias-published'?{}:undefined;
   if(lateAlias)f.onRead=()=>{f.window.__ymccMenuGameAlias=lateAlias;};
   const priorAlias=f.window.__ymccMenuGameAlias;
   const r=await strict(f,undefined,{menuGameExistingReceiverOnly:variant==='invalid-mode'?false:true});
   const ready=variant==='ready'||variant==='foreign-card-kept'||variant==='native-ready';
   const rejection={'same-card-other-host':'steam-menu-game-registration-ambiguous','same-host-other-card':'steam-menu-game-registration-host-conflict'}[variant];
   check('existing-only-button-'+variant,ready?r.ok&&r.keyDelivered&&r.runtimeAccepted&&r.menu===2&&
     r.menuTarget.routing.identity==='existing-exact-host-confirmed':!r.ok&&!r.keyDelivered&&!r.mutated&&(!rejection||r.reason===rejection));
   check('existing-only-no-creation-or-fallback-'+variant,created===0&&f.keyCalls.length===Number(ready)&&
     (!ready||f.keyCalls[0][0]==='overlay')&&f.menu===0&&f.states.length===0&&
     f.window.__ymccMenuGameAlias===(lateAlias??priorAlias)&&ui.m_runningAppIDs.length===(variant==='ambiguous-running'||variant==='foreign-card-kept'?2:1));
 }
 for(const variant of ['ready','not-published','stopped','invalid','getter','different-owner','different-host','no-receiver','no-running','stops-before-dispatch']){
   const f=identityFixture({healthy:true}),w=f.overlay,ui=f.window.SteamUIStore,windows=ui.WindowStore;
   const owner=f.window.appStore.m_mapApps.get(f.proof.appid),local=owner.local_per_client_data;
   w.MainRunningApp=owner;w.MainRunningAppID=f.proof.appid|0;
   w.OnQuickAccessButtonPressed=f.originalQuickReceiver;
   delete local.display_status;
   if(variant==='stopped')local.display_status=11;
   if(variant==='invalid')local.display_status='4';
   let lookups=0,created=0;
   const lookup=windows.GetInstanceForPID;
   windows.OnOverlayBrowserCreated=()=>{++created;};
   windows.GetInstanceForPID=function(pid){
     if(pid!==f.proof.hostPid)return lookup.call(this,pid);
     if(++lookups===1){
       if(variant==='getter')Object.defineProperty(local,'display_status',{get:()=>4});
       else if(variant!=='not-published')local.display_status=4;
       if(variant==='different-owner')f.window.appStore.m_mapApps.set(f.proof.appid,{...owner});
       if(variant==='no-running')ui.m_runningAppIDs=[];
     }else if(variant==='stops-before-dispatch')local.display_status=11;
     return variant==='no-receiver'?null:variant==='different-host'?f.main:lookup.call(this,pid);
   };
   const r=await strict(f,undefined,{menuGameExistingReceiverOnly:true}),ready=variant==='ready';
   check('existing-only-unpublished-status-'+variant,r.ok===ready&&f.nativeReads===1&&
     (lookups>0)===!['stopped','invalid'].includes(variant)&&
     (ready?r.keyDelivered&&r.runtimeAccepted&&r.menu===2&&r.menuTarget.routing.identity==='existing-exact-host-confirmed'&&
       r.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed':!r.keyDelivered&&!r.mutated));
   check('existing-only-unpublished-status-no-mutation-'+variant,created===0&&f.keyCalls.length===Number(ready)&&
     (!ready||f.keyCalls[0][0]==='overlay')&&f.menu===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias);
 }
},'locked-foreground');
add('native launcher game reuses the same exact overlay across repeated foreground QAM edges',async()=>{
 const app=1086940,full=String(app);
 const f=identityFixture({healthy:true,registration:{logical:app,full,registered:full,app}});
 const ui=f.window.SteamUIStore,owner=f.window.appStore.m_mapApps.get(app);
 owner.app_type=0;
 const w=f.overlay;
 w.MainRunningApp=owner;w.MainRunningAppID=app;
 w.OnQuickAccessButtonPressed=f.originalQuickReceiver;
 let created=0;
 ui.WindowStore.OnOverlayBrowserCreated=()=>{++created;};
 Object.freeze(ui.m_runningAppIDs);
 Object.freeze(owner.local_per_client_data);
 Object.freeze(owner);
 for(const [i,state] of [2,0,2].entries()){
   f.advance(1000);
   const r=await strict(f,undefined,{menuGameExistingReceiverOnly:true});
   check('native-launcher-existing-edge-'+i,r.ok&&r.keyDelivered&&r.runtimeAccepted&&r.menu===state&&
     r.menuTarget.routing.identity==='existing-exact-host-confirmed'&&f.nativeReads===i+1&&
     f.keyCalls.length===i+1&&f.keyCalls.at(-1)[0]==='overlay');
 }
 check('native-launcher-no-card-repair',!created&&!f.states.length&&!f.window.__ymccMenuGameAlias&&
   f.window.appStore.m_mapApps.get(app)===owner&&ui.m_runningAppIDs.length===1&&ui.m_runningAppIDs[0]===app);
},'locked-foreground');
add('native launcher QAM resumes after a temporary receiver gap without replay',async()=>{
 const app=1086940,full=String(app);
 const f=identityFixture({healthy:true,registration:{logical:app,full,registered:full,app}});
 const ui=f.window.SteamUIStore,owner=f.window.appStore.m_mapApps.get(app),windows=ui.WindowStore;
 owner.app_type=0;
 f.overlay.MainRunningApp=owner;f.overlay.MainRunningAppID=app;
 f.overlay.OnQuickAccessButtonPressed=f.originalQuickReceiver;
 const lookup=windows.GetInstanceForPID;
 let missing=false,created=0;
 windows.GetInstanceForPID=function(pid){return missing&&pid===f.proof.hostPid?null:lookup.call(this,pid);};
 windows.OnOverlayBrowserCreated=()=>{++created;};
 const press=()=>{f.advance(1000);return strict(f,undefined,{menuGameExistingReceiverOnly:true});};
 const opened=await press(),closed=await press();
 check('native-launcher-gap-before',opened.ok&&opened.menu===2&&closed.ok&&closed.menu===0&&f.keyCalls.length===2);
 missing=true;
 const lost=await press();
 check('native-launcher-gap-denied',!lost.ok&&!lost.keyDelivered&&!lost.mutated&&f.keyCalls.length===2);
 missing=false;
 f.advance(5000);
 check('native-launcher-gap-no-replay',f.keyCalls.length===2);
 const restored=await press();
 check('native-launcher-gap-restored',restored.ok&&restored.keyDelivered&&restored.menu===2&&
   f.keyCalls.length===3&&f.keyCalls.every(call=>call[0]==='overlay')&&f.nativeReads===4&&
   !created&&!f.states.length&&!f.window.__ymccMenuGameAlias);
},'locked-foreground');
add('inspection reads the current card after browser projection',async()=>{
 for(const active of [true,false]){
  const f=identityFixture({healthy:true}),app=f.proof.appid;
  const apps=f.window.appStore.m_mapApps,card=apps.get(app),row=f.rows[0];
  card.local_per_client_data.display_status=active?11:4;
  let reads=0;
  f.rows=[{...row,get nBrowserID(){
   ++reads;
   apps.set(app,{...card,local_per_client_data:{display_status:active?4:11}});
   return row.nBrowserID;
  }}];
  const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
    menuReadEndMs:f.now+150,menuReadBudgetMs:150,menuGamePublicationHint:{appid:app,gameid64:f.proof.gameid64}});
  check('inspect-card-after-browser-'+(active?'running':'stopped'),result.ok&&!result.mutated&&
    result.menuGamePublication?.displayStatus===(active?4:11)&&result.menuGamePublication.pending===!active&&
    reads===1&&f.nativeReads===1&&!f.keyCalls.length);
 }
},'locked-foreground');
add('shortcut publication uses one browser snapshot even for a shared host',async()=>{
 for(const shared of [false,true]){
  const f=identityFixture(),row=f.rows[0],app=f.proof.appid;
  f.window.appStore.m_mapApps.get(app).gameid=row.gameID;
  const counts=[];
  const snapshot=value=>{
   const observed={};
   for(const [key,field] of Object.entries(value)){
    const index=counts.push(0)-1;
    Object.defineProperty(observed,key,{get(){++counts[index];return field;}});
   }
   return observed;
  };
  f.rows=[snapshot(row)];
  if(shared)f.rows.push(snapshot({...row,nBrowserID:902,eBrowserType:1}));
  const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
    menuGamePublicationHint:{appid:app,gameid64:f.proof.gameid64}});
  check('inspect-shortcut-snapshot-'+(shared?'shared':'unique'),result.ok&&!result.mutated&&
    result.menuGameBrowsers.length===f.rows.length&&counts.length===6*f.rows.length&&counts.every(n=>n===1)&&
    (shared?result.menuGamePublication===undefined:result.menuGamePublication?.overviewState==='partial'&&result.menuGamePublication.pending)&&
    f.nativeReads===1&&!f.keyCalls.length);
 }
},'locked-foreground');
add('expired inspection skips Steam account and window reads',async()=>{
 const f=identityFixture({healthy:true});
 let accounts=0,locks=0;
 f.window.settingsStore.m_CMInterface.steamid.GetAccountID=()=>{++accounts;return 42;};
 f.window.SteamUIStore.GetShowingLockScreen=()=>{++locks;return false;};
 const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuReadEndMs:f.now,menuReadBudgetMs:25});
 check('inspect-expired-before-account',result.reason==='live-timeout'&&!result.ok&&!result.mutated&&
   !accounts&&!locks&&!f.nativeReads&&!f.keyCalls.length&&!f.window.__ymccSteamLiveBusy);
},'locked-foreground');
add('inspection drops publication from replaced Steam stores without a second browser read',async()=>{
 for(const edge of ['ui','apps','map','running','unavailable','filled','oversize','stable','copy','other','in-place','final-lock','final-account']){
  const f=identityFixture({healthy:true}),app=f.proof.appid;
  const ui=f.window.SteamUIStore,store=f.window.appStore,card=store.m_mapApps.get(app);
  if(edge==='filled')ui.m_runningAppIDs=[];
  if(edge==='copy'||edge==='other'||edge==='in-place')ui.m_runningAppIDs=[app];
  let reads=0;
  Object.defineProperty(card.local_per_client_data,'display_status',{get(){
   ++reads;
   if(edge==='ui')f.window.SteamUIStore={...ui,m_runningAppIDs:[]};
   if(edge==='apps')f.window.appStore={...store,m_mapApps:new Map()};
   if(edge==='map')store.m_mapApps=new Map();
   if(edge==='running')ui.m_runningAppIDs=[];
   if(edge==='copy'||edge==='other')ui.m_runningAppIDs=[edge==='copy'?app:730];
   if(edge==='in-place')ui.m_runningAppIDs[0]=730;
   if(edge==='final-lock')ui.GetShowingLockScreen=()=>{ui.m_runningAppIDs=[];return false;};
   if(edge==='final-account'){
    const steamid=f.window.settingsStore.m_CMInterface.steamid,account=steamid.GetAccountID();
    steamid.GetAccountID=()=>{store.m_mapApps=new Map();return account;};
   }
   if(edge==='filled'){ui.m_runningAppIDs.push(730);return null;}
   if(edge==='oversize')ui.m_runningAppIDs.length=33;
   if(edge==='unavailable')Object.defineProperty(store,'m_mapApps',{get(){throw Error('retired store');}});
   return 4;
  }});
  const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuReadEndMs:f.now+150,menuReadBudgetMs:150,menuGamePublicationHint:{appid:app,gameid64:f.proof.gameid64}});
  check('inspect-publication-owner-'+edge,result.ok&&!result.mutated&&reads===1&&f.nativeReads===1&&
    result.menuGameBrowsers?.length===1&&!f.keyCalls.length&&!f.window.__ymccSteamLiveBusy&&
    (edge==='stable'||edge==='copy'?result.menuGamePublication?.displayStatus===4&&
      result.menuGamePublication.runningListed===true:result.menuGamePublication===undefined));
 }
},'locked-foreground');
add('shortcut inspection rejects retired cards in the same map',async()=>{
 for(const signed of [false,true])for(const edge of ['stable','replace','conflict','removed']){
  const f=identityFixture({healthy:true}),appid=f.proof.appid,map=f.window.appStore.m_mapApps;
  const key=signed?appid|0:appid,alternate=signed?appid:appid|0,card=map.get(appid);
  map.clear();map.set(key,card);
  let reads=0;
  Object.defineProperty(card.local_per_client_data,'display_status',{get(){
   ++reads;
   if(edge==='removed')map.delete(key);
   if(edge==='replace'||edge==='conflict')map.set(edge==='replace'?key:alternate,
    {...card,local_per_client_data:{display_status:11}});
   return 4;
  }});
  const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuReadEndMs:f.now+150,menuReadBudgetMs:150,menuGamePublicationHint:{appid,gameid64:f.proof.gameid64}});
  check('inspect-shortcut-owner-'+(signed?'signed-':'unsigned-')+edge,
   result.ok&&!result.mutated&&reads===1&&f.nativeReads===1&&result.menuGameBrowsers?.length===1&&
   !f.keyCalls.length&&!f.states.length&&!f.window.__ymccSteamLiveBusy&&
   (edge==='stable'?result.menuGamePublication?.displayStatus===4:result.menuGamePublication===undefined));
 }
},'locked-foreground');
add('expired shortcut inspection skips publication revalidation',async()=>{
 for(const edge of ['status','lock']){
  const f=identityFixture({healthy:true}),appid=f.proof.appid,map=f.window.appStore.m_mapApps;
  const card=map.get(appid),lookup=map.get;
  let lateReads=0,expired=false;
  const expire=()=>{expired=true;f.advance(0,150);};
  map.get=function(id){if(expired)++lateReads;return lookup.call(this,id);};
  Object.defineProperty(card.local_per_client_data,'display_status',{get(){
   if(edge==='status')expire();
   else f.window.SteamUIStore.GetShowingLockScreen=()=>{expire();return false;};
   return 4;
  }});
  const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuReadEndMs:f.now+150,menuReadBudgetMs:150,menuGamePublicationHint:{appid,gameid64:f.proof.gameid64}});
  check('inspect-shortcut-expired-'+edge,expired&&lateReads===0&&result.reason==='live-timeout'&&
    !result.ok&&!result.mutated&&!result.menuGameBrowsers&&!result.menuGamePublication&&
    f.nativeReads===1&&!f.keyCalls.length&&!f.window.__ymccSteamLiveBusy);
 }
},'locked-foreground');
add('inspection discards browser rows after account or lock changes',async()=>{
 for(const edge of ['account','lock']){
  const f=identityFixture({healthy:true});
  f.onRead=()=>{
   if(edge==='account')f.window.settingsStore.m_CMInterface.steamid.GetAccountID=()=>43;
   else f.window.SteamUIStore.GetShowingLockScreen=()=>true;
  };
  const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
    menuReadEndMs:f.now+150,menuReadBudgetMs:150});
  check('inspect-revoked-'+edge,!result.ok&&result.reason==='steam-menu-game-read-unavailable'&&
    !result.menuGameBrowsers&&!result.observedAccount&&!result.mutated&&f.nativeReads===1&&
    !f.window.__ymccSteamLiveBusy&&!f.keyCalls.length);
 }
},'locked-foreground');
add('native launcher QAM follows a rebuilt browser only after fresh proof',async()=>{
 const app=1086940,full=String(app);
 const f=identityFixture({healthy:true,registration:{logical:app,full,registered:full,app}});
 const owner=f.window.appStore.m_mapApps.get(app),old=f.overlay,receivers=[];
 owner.app_type=0;
 old.MainRunningApp=owner;old.MainRunningAppID=app;
 old.OnQuickAccessButtonPressed=function(){
   receivers.push(this);
   return f.originalQuickReceiver.call(this);
 };
 const press=()=>{f.advance(1000);return strict(f,undefined,{menuGameExistingReceiverOnly:true});};
 const first=await press();
 check('native-launcher-rebuild-before',first.ok&&first.menu===2&&receivers.length===1&&receivers[0]===old);
 f.setOverlayMenu(0);
 const read=f.client.Overlay.GetOverlayBrowserInfo;
 const staleRows=f.rows.map(row=>({...row}));
 for(const step of ['card','row','valid']){
   const apps=f.window.appStore.m_mapApps,lookup=apps.get;
   let cardReads=0,rowReads=0;
   apps.get=function(id){
     ++cardReads;
     if(step==='card')f.advance(0,50);
     return lookup.call(this,id);
   };
   f.client.Overlay.GetOverlayBrowserInfo=async()=>[{
     ...staleRows[0],get nBrowserID(){++rowReads;f.advance(step==='row'?50:0,step==='valid'?49:0);return 900;}
   }];
   const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
     menuReadEndMs:f.now+50,menuReadBudgetMs:50,menuGamePublicationHint:{appid:app,gameid64:full}});
   apps.get=lookup;
   check('native-launcher-inspect-final-'+step,cardReads===(step==='row'?0:1)&&rowReads===1&&!result.mutated&&
     (step==='valid'?result.ok&&result.menuGameBrowsers?.[0]?.browserId===900&&result.menuGamePublication?.displayStatus===4:
       !result.ok&&result.reason==='live-timeout'&&!result.menuGameBrowsers&&!result.menuGamePublication)&&
     !f.window.__ymccSteamLiveBusy&&receivers.length===1);
 }
 const inspectWaits=[];
 f.window.fixtureTimeout=(cb,ms)=>{inspectWaits.push(ms);return setTimeout(cb,Math.min(10,ms));};
 f.client.Overlay.GetOverlayBrowserInfo=()=>{f.advance(20);return new Promise(()=>{});};
 const inspect=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,menuReadEndMs:f.now+50});
 const beforeEntry=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuReadEndMs:f.now+5050,menuReadBudgetMs:50});
 const ordinary=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true});
 delete f.window.fixtureTimeout;
 check('native-launcher-inspect-entry-clock',inspectWaits[1]===30&&beforeEntry.reason==='live-timeout'&&
   !beforeEntry.mutated&&!beforeEntry.menuGameBrowsers);
 check('native-launcher-inspect-budget',inspectWaits.length===3&&inspectWaits[0]===30&&inspectWaits[2]===4000&&
   inspect.reason==='live-timeout'&&ordinary.reason==='live-timeout'&&!inspect.mutated&&!ordinary.mutated&&
   !f.window.__ymccSteamLiveBusy&&receivers.length===1);
 for(const edge of ['regressed','elapsed','partial']){
   const waits=[];
   f.window.fixtureTimeout=(cb,ms)=>{waits.push(ms);return setTimeout(cb,Math.min(ms,10));};
   f.client.Overlay.GetOverlayBrowserInfo=()=>{
     f.advance(edge==='regressed'?-5000:0,edge==='elapsed'?51:20);
     return edge==='partial'?new Promise(()=>{}):Promise.resolve(staleRows);
   };
   const result=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,menuReadEndMs:f.now+50});
   delete f.window.fixtureTimeout;
   check('native-launcher-inspect-'+edge,result.reason==='live-timeout'&&!result.mutated&&
     (edge==='partial'?waits.length===1&&waits[0]===30:waits.length===0)&&
     !result.menuGameBrowsers&&!f.window.__ymccSteamLiveBusy&&receivers.length===1);
 }
 for(const clock of ['wall','monotonic']){
   const waits=[];
   f.window.fixtureTimeout=(cb,ms)=>{waits.push(ms);return setTimeout(()=>{f.advance(ms);cb();},ms);};
   f.client.Overlay.GetOverlayBrowserInfo=()=>{
     f.advance(clock==='wall'?30:0,clock==='monotonic'?30:0);
     return new Promise(()=>{});
   };
   const expired=await strict(f,{issuedAt:f.now-2960,deadline:f.now+40},{menuGameExistingReceiverOnly:true});
   delete f.window.fixtureTimeout;
   const timing=expired.menuTarget?.gestureClock;
   check('native-launcher-rebuild-clock-'+clock,waits.length===1&&waits[0]===11&&
     expired.reason==='steam-qam-game-edge-expired'&&timing?.cause===clock+'-expired'&&
     timing.elapsedMs===(clock==='wall'?11:41)&&timing.wallOffsetMs===(clock==='wall'?3001:2971)&&
     !expired.keyDelivered&&!expired.mutated&&receivers.length===1&&!f.window.__ymccSteamLiveBusy);
 }
 const slowDelays=[];
 f.window.fixtureTimeout=(cb,ms)=>{slowDelays.push(ms);return setTimeout(()=>{f.advance(ms);cb();},ms);};
 f.client.Overlay.GetOverlayBrowserInfo=()=>{f.advance(30);return new Promise(()=>{});};
 const slow=await strict(f,{issuedAt:f.now-2960,deadline:f.now+40},{menuGameExistingReceiverOnly:true});
 delete f.window.fixtureTimeout;
 check('native-launcher-rebuild-sync-cost',slowDelays.length===1&&slowDelays[0]===11&&
   slow.reason==='steam-qam-game-edge-expired'&&slow.menuTarget?.gestureClock?.elapsedMs===41&&
   !slow.keyDelivered&&!slow.mutated&&receivers.length===1);
 f.window.fixtureTimeout=(cb,ms)=>{slowDelays.push(ms);return setTimeout(cb,ms);};
 f.client.Overlay.GetOverlayBrowserInfo=()=>{f.advance(45);return new Promise(()=>{});};
 const over=await strict(f,{issuedAt:f.now-2960,deadline:f.now+40},{menuGameExistingReceiverOnly:true});
 delete f.window.fixtureTimeout;
 check('native-launcher-rebuild-sync-expired',slowDelays.length===1&&over.reason==='steam-qam-game-edge-expired'&&
   over.menuTarget?.gestureClock?.elapsedMs===45&&!over.keyDelivered&&!over.mutated&&receivers.length===1);
 f.client.Overlay.GetOverlayBrowserInfo=async()=>{throw Object.assign(new Error('timeout'),{reason:'live-timeout'});};
 const early=await press();
 check('native-launcher-rebuild-transport-timeout',early.reason==='live-timeout'&&!early.menuTarget?.gestureClock&&
   !early.ok&&!early.keyDelivered&&!early.mutated&&receivers.length===1);
 let finishRead;
 f.client.Overlay.GetOverlayBrowserInfo=()=>new Promise(resolve=>{finishRead=()=>resolve(staleRows);});
 const delays=[];
 const started=performance.now();
 f.window.fixtureTimeout=(cb,ms)=>{delays.push(ms);return setTimeout(()=>{f.advance(ms);cb();},ms);};
 const interrupted=strict(f,{issuedAt:f.now-2960,deadline:f.now+40},{menuGameExistingReceiverOnly:true});
 await Promise.resolve();
 check('native-launcher-rebuild-read-pending',typeof finishRead==='function'&&receivers.length===1);
 delete f.window.fixtureTimeout;
 const busy=await strict(f,undefined,{menuGameExistingReceiverOnly:true});
 check('native-launcher-rebuild-busy',busy.reason==='live-busy'&&!busy.keyDelivered&&receivers.length===1);
 const late=await interrupted;
 const elapsed=performance.now()-started;
 check('native-launcher-rebuild-expired',delays.length===1&&delays[0]===41&&elapsed>=35&&
   late.reason==='steam-qam-game-edge-expired'&&late.menuTarget?.gestureClock?.cause==='wall-expired'&&
   late.menuTarget.gestureClock.elapsedMs===41&&!late.ok&&!late.keyDelivered&&!late.mutated);
 f.client.Overlay.GetOverlayBrowserInfo=read;
 const info={...old.params.browserInfo,m_nBrowserID:902};
 const fresh=Object.create(Object.getPrototypeOf(old),Object.getOwnPropertyDescriptors(old));
 fresh.params={...old.params,browserInfo:info};
 f.overlay=fresh;
 f.rows=[{...f.rows[0],nBrowserID:902}];
 f.window.overlayStore.m_mapBrowserInfo.set('host',info);
 const stale=await press();
 check('native-launcher-rebuild-stale',!stale.ok&&!stale.keyDelivered&&!stale.mutated&&receivers.length===1);
 f.proof={...f.proof,browserId:902};
 const restored=await press();
 check('native-launcher-rebuild-current',restored.ok&&restored.keyDelivered&&restored.menu===2&&
   receivers.length===2&&receivers[1]===fresh&&f.keyCalls.length===2&&!f.states.length&&!f.window.__ymccMenuGameAlias);
 finishRead();
 await Promise.resolve();
 check('native-launcher-rebuild-late',!late.ok&&!late.keyDelivered&&!late.mutated&&f.overlayMenu===2&&
   receivers.length===2&&f.keyCalls.length===2&&!f.states.length&&!f.window.__ymccMenuGameAlias);
},'locked-foreground');
add('launcher-only field has no game receiver or main-window fallback',async()=>{
 const p=exactShortcutField.launcherOnly;
 const f=identityFixture({healthy:true}),ui=f.window.SteamUIStore;
 const launcher={appid:p.launcherAppid,gameid:String(p.launcherAppid),app_type:0,local_per_client_data:{display_status:11}};
 f.window.appStore.m_mapApps=new Map([[p.launcherAppid,launcher]]);
 ui.m_runningAppIDs=[];
 f.rows.splice(0,f.rows.length);
 check('launcher-only-field-locked-real-pid-not-launcher',p.association==='ObservedNegative'&&p.gamePid!==p.launcherPid&&p.qualifiedBrowserRows===0);
 const observed=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true});
 check('launcher-only-browser-read-is-diagnostic',observed.ok&&!observed.mutated&&observed.menuGameBrowsers.length===p.qualifiedBrowserRows&&
   observed.menuGamePublication===undefined&&f.nativeReads===1);
 const result=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'game',
   qamEdge:{issuedAt:f.now,deadline:f.now+2000}});
 check('launcher-only-missing-proof-cannot-fall-back-to-main',!result.ok&&!result.mutated&&result.reason==='invalid-steam-qam-route'&&
   f.keyCalls.length===0&&f.menu===0&&f.overlayMenu===0&&f.states.length===0&&f.nativeReads===1);
},'locked-foreground');
add('locked QAM never dispatches to the Steam main window returned as a game overlay',async()=>{
 for(const healthy of [true,false])for(const late of [false,true]){
   const f=identityFixture({healthy}),w=f.overlay,windows=f.window.SteamUIStore.WindowStore;
   const owner=f.window.appStore.m_mapApps.get(f.proof.appid);
   const originalLookup=windows.GetOverlayInstance,originalList=windows.GetOverlayInstances;
   const originalState=f.client.Overlay.SetOverlayState,originalDestroy=w.Destroy;
   w.MainRunningAppID=f.proof.appid;w.MainRunningApp=owner;
   if(late){
     const button=w.OnQuickAccessButtonPressed;let reads=0;
     Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
       if(++reads===3)windows.GamepadUIMainWindowInstance=w;
       return button;
     }});
   }else windows.GamepadUIMainWindowInstance=w;
   const result=await strict(f);
   const tag=healthy+'-'+late;
   check('steam-main-is-not-a-game-receiver-'+tag,!result.ok&&!result.keyDelivered&&result.reason==='steam-menu-game-window-changed'&&
     result.menuTarget?.buttonDispatch==='not-invoked'&&f.nativeReads===1&&f.keyCalls.length===0&&f.states.length===0&&f.menu===0&&f.overlayMenu===0);
   check('steam-main-refusal-restores-original-hooks-'+tag,!f.window.__ymccMenuGameAlias&&
     windows.GetOverlayInstance===originalLookup&&windows.GetOverlayInstances===originalList&&f.client.Overlay.SetOverlayState===originalState&&w.Destroy===originalDestroy);
 }
},'locked-foreground');
add('Win5 wake: exact active shortcut overlay can receive a key while its card stays stopped',async()=>{
 const field=JSON.parse(readFileSync(new URL('./wake-status-field.json',import.meta.url),'utf8'));
 for(const {held:h,powerGeneration} of field.profiles)for(const kind of ['open','close','shared-empty','separate-empty','partial-owner','inactive','wrong-card','not-empty','missing','second-row','locked','vr','alias','account','status','delayed-focus','later-running','late-card','expired','no-handler','wrong-receiver','no-menu','blocked','late-menu','inactive-list-change']){
  const f=identityFixture({registration:{logical:h.appid,full:h.gameid64,registered:h.registeredGameid64,app:h.registeredAppid}});
  Object.assign(f.proof,h);
  const ui=f.window.SteamUIStore,w=f.overlay,windows=ui.WindowStore,card=f.window.appStore.m_mapApps.get(h.appid);
  Object.assign(w.params.browserInfo,{m_unPID:h.hostPid,m_nBrowserID:h.browserId});
  Object.assign(f.rows[0],{unPID:h.hostPid,nBrowserID:h.browserId});
  card.local_per_client_data.display_status=kind==='status'?7:11;
  w.MainRunningAppID=h.appid;w.MainRunningApp=kind==='wrong-card'?{...card}:card;
  ui.m_runningAppIDs=kind==='not-empty'?[730]:[];
  ui.ActiveWindowInstance=kind==='inactive'?f.main:w;
  if(['shared-empty','separate-empty','partial-owner'].includes(kind)){
   w.BUseSeparateOverlayWindows=()=>kind==='separate-empty';
   w.MainRunningApp=undefined;
   if(kind!=='partial-owner')w.MainRunningAppID=undefined;
  }
  if(kind==='close')w.OnQuickAccessButtonPressed();
  const before=f.keyCalls.length;
  if(kind==='locked')ui.GetShowingLockScreen=()=>true;
  if(kind==='vr')w.IsAnyVRWindow=()=>true;
  if(kind==='alias')f.window.__ymccMenuGameAlias={};
  if(kind==='account')f.onRead=()=>f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  if(kind==='expired')f.onRead=()=>f.advance(3001);
  if(kind==='no-handler')w.OnQuickAccessButtonPressed=null;
  if(kind==='no-menu')w.MenuStore=undefined;
  if(kind==='blocked')w.BHasMenus=()=>false;
  if(kind==='inactive-list-change')Object.defineProperty(ui,'ActiveWindowInstance',{get(){ui.m_runningAppIDs.push(730);return w;}});
  if(kind==='second-row')f.rows.push({...f.rows[0],unPID:12345,gameID:'730',appID:730});
  let lookups=0;
  windows.GetInstanceForPID=pid=>{
   if(pid!==h.hostPid||kind==='missing')return null;
   if(++lookups===2){
    if(kind==='delayed-focus')ui.ActiveWindowInstance=f.main;
    if(kind==='later-running')ui.m_runningAppIDs.push(730);
    if(kind==='late-card')w.MainRunningApp={...card};
    if(kind==='late-menu')w.MenuStore={...w.MenuStore};
   }
   return kind==='wrong-receiver'?f.main:w;
  };
  const r=await strict(f),accept=['open','close','shared-empty'].includes(kind),tag='wake-'+powerGeneration+'-'+kind;
  const refusal=({'no-menu':'menu-missing','late-menu':'menu-changed',blocked:'menus-disabled',
   inactive:'not-active','delayed-focus':'not-active','wrong-card':'owner-changed','late-card':'owner-changed',
   'separate-empty':'owner-changed','partial-owner':'owner-changed','not-empty':'running-list-not-empty',
   'later-running':'running-list-changed','inactive-list-change':'running-list-changed',alias:'alias-present',
   'second-row':'ambiguous-browser',missing:'receiver-missing',vr:'vr-or-unknown'})[kind];
  if(refusal||accept)check(tag+'-refusal',r.menuTarget?.routing?.wakeOverlayRefusal===refusal);
  check(tag+'-delivery',r.ok===accept&&f.keyCalls.length===before+Number(accept)&&f.menu===0&&f.nativeReads===1);
  if(accept)check(tag+'-only-original',r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===(kind==='close'?0:2)&&
   r.menuTarget.routing.identity==='active-shortcut-overlay-only'&&r.menuTarget.gameState?.stateWritten===false&&
   !f.window.__ymccMenuGameAlias&&card.local_per_client_data.display_status===11&&ui.m_runningAppIDs.length===0);
  else check(tag+'-no-dispatch',!r.keyDelivered&&!r.mutated&&f.states.length===0);
 }
},'locked-foreground');
add('Stalker 2 split registration rechecks the exact app once before its original QAM edge',async()=>{
 const {first,second}=stalkerStartupProfiles;
 const firstHeld=first.held,secondHeld=second.held;
 const registration={logical:firstHeld.appid,full:firstHeld.gameid64,registered:firstHeld.registeredGameid64,app:firstHeld.registeredAppid};
 const startupReadOnly=profile=>profile.startup.trigger==='startup'&&profile.startup.nativeRunning===true&&
  profile.startup.wakeTested===false&&profile.startup.publisherCalls.length===2&&profile.startup.publisherCalls.every(value=>value===0);
 check('stalker-field-startup-observed-but-no-ui-or-input-proof',startupReadOnly(first)&&startupReadOnly(second)&&
  first.qam.displayStatus===null&&first.qam.outcome==='pre-dispatch-display-status-rejected'&&
  second.qam.outcome==='game-overlay-open'&&second.qam.physicalInput==='FAILED_USER_REPORT_CONTROLLER_AND_TOUCH');
 check('stalker-field-same-full-card-two-instance-generations',
  ['appid','gameid64','registeredGameid64','registeredAppid','steamPid','steamCreated'].every(key=>firstHeld[key]===secondHeld[key])&&
  ['gamePid','gameCreated','hostPid','hostCreated','browserId'].every(key=>firstHeld[key]!==secondHeld[key])&&
  first.startup.nativePrimaryExact===false&&second.startup.nativePrimaryExact===true);
 const applyHeld=(f,held)=>{
  Object.assign(f.proof,held);
  const info=f.overlay.params.browserInfo,w=f.overlay,windows=f.window.SteamUIStore.WindowStore;
  Object.assign(info,{m_unPID:held.hostPid,m_nBrowserID:held.browserId});
  Object.assign(f.rows[0],{unPID:held.hostPid,nBrowserID:held.browserId});
  windows.GetInstanceForPID=id=>id===held.hostPid?w:null;
  windows.GetOverlayInstance=(id,pid)=>id===held.registeredAppid&&(pid===0||pid===held.hostPid)?w:undefined;
 };
 for(const variant of ['same-host-conflicting-registration','other-host-unrelated-registration','first-still-stopped','first-stopped-with-host-collision','first-catches-up','second-already-running','second-stale-first-host','second-two-generations','identity-replaced','registered-host-replaced','running-list-catches-up','running-list-still-missing','running-list-publishes-other-game','overview-publishes','overview-still-missing','overview-wrong-full-id','overview-signed-alias-conflict','overview-session-replaced']){
  const f=identityFixture({registration}),apps=f.window.appStore.m_mapApps,overview=apps.get(registration.logical);
  const secondGesture=variant.startsWith('second-');
  applyHeld(f,secondGesture?secondHeld:firstHeld);
  f.overlay.MainRunningAppID=registration.logical;f.overlay.MainRunningApp=overview;
  overview.local_per_client_data.display_status=secondGesture||variant.startsWith('running-list-')||
   ['same-host-conflicting-registration','other-host-unrelated-registration'].includes(variant)?4:11;
  let displayReads=0;
  if(variant==='first-still-stopped')Object.defineProperty(overview.local_per_client_data,'display_status',{
   get(){return ++displayReads===1?11:4;}
  });
  const ui=f.window.SteamUIStore;
  const unpublished=variant.startsWith('overview-');
  if(variant.startsWith('running-list-')||unpublished)ui.m_runningAppIDs=[];
  if(unpublished){apps.delete(registration.logical);f.overlay.MainRunningApp=undefined;}
  f.onRead=()=>{
   if(variant==='first-catches-up')overview.local_per_client_data.display_status=4;
   if(variant==='identity-replaced')f.overlay.MainRunningApp=Object.assign(overview,{gameid:'1'});
   if(variant==='registered-host-replaced'){overview.local_per_client_data.display_status=4;f.rows[0].unPID++;}
   if(variant==='second-stale-first-host'||variant==='second-two-generations'){
    const retired={...f.rows[0],unPID:firstHeld.hostPid,nBrowserID:firstHeld.browserId};
    if(variant==='second-stale-first-host')f.rows[0]=retired;else f.rows.push(retired);
   }
   if(['same-host-conflicting-registration','other-host-unrelated-registration','first-stopped-with-host-collision'].includes(variant)){
    const r=f.rows[0];f.rows.push({...r,unPID:variant==='other-host-unrelated-registration'?r.unPID+1:r.unPID,
     nBrowserID:r.nBrowserID+1,appID:730,gameID:'730'});
   }
   if(variant==='running-list-catches-up')ui.m_runningAppIDs=[registration.logical];
   if(variant==='running-list-publishes-other-game')ui.m_runningAppIDs=[730];
   if(unpublished&&variant!=='overview-still-missing'){
    overview.local_per_client_data.display_status=4;
    if(variant==='overview-wrong-full-id')overview.gameid='1';
    if(variant==='overview-signed-alias-conflict')apps.set(registration.logical,{...overview});
    apps.set(registration.logical|0,overview);
    ui.m_runningAppIDs=[registration.logical|0];f.overlay.MainRunningApp=overview;
    if(variant==='overview-session-replaced')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>f.proof.account};
   }
  };
  const r=await strict(f),accepted=['other-host-unrelated-registration','first-catches-up','second-already-running','running-list-catches-up','overview-publishes'].includes(variant);
  check('stalker-read-once-'+variant,f.nativeReads===1&&r.ok===accepted&&f.keyCalls.length===Number(accepted)&&f.menu===0);
  if(!accepted)check('stalker-no-write-'+variant,!r.mutated&&f.states.length===0);
  if(variant==='same-host-conflicting-registration')check('stalker-held-host-collision-no-alias',
   r.reason==='steam-menu-game-registration-host-conflict'&&!f.window.__ymccMenuGameAlias);
  if(variant==='first-still-stopped'){
   check('stalker-first-original-rejection',r.stage==='menu-game-display-status');
   check('stalker-rejection-logs-original-display-status-without-reread',displayReads===1&&
    r.menuTarget?.routing?.preflight?.afterNativeBrowserRead===true&&r.menuTarget.routing.preflight.displayStatus===11);
   check('stalker-rejection-still-has-exact-host-registration',r.menuTarget.routing.preflight.browserRegistration==='held-tuple-only');
  }
  if(variant==='first-stopped-with-host-collision')check('stalker-rejection-distinguishes-coincident-host-conflict',
   r.stage==='menu-game-display-status'&&r.menuTarget?.routing?.preflight?.browserRegistration==='steam-menu-game-registration-host-conflict');
  if(variant==='second-stale-first-host'||variant==='second-two-generations')
   check('stalker-no-retarget-'+variant,!f.window.__ymccMenuGameAlias&&f.overlayMenu===0&&
    r.reason===(variant==='second-stale-first-host'?'steam-menu-game-registration-changed':'steam-menu-game-registration-ambiguous'));
  if(variant==='running-list-still-missing'||variant==='running-list-publishes-other-game')
   check('stalker-running-list-rejection-'+variant,r.stage==='menu-game-running-app');
  const overviewFailure={'overview-still-missing':'full-id','overview-wrong-full-id':'full-id','overview-signed-alias-conflict':'overview-alias','overview-session-replaced':'account-binding'}[variant];
  if(overviewFailure)check('stalker-overview-rejection-'+variant,r.stage==='menu-game-'+overviewFailure);
  if(overviewFailure==='full-id'){
   const preflight=r.menuTarget?.routing?.preflight;
   check('stalker-full-id-original-leaf-'+variant,preflight?.afterNativeBrowserRead===true&&
    preflight.overviewFullIdState===(variant==='overview-still-missing'?'overview-unpublished':'other-string')&&
    preflight.browserRegistration==='held-tuple-only'&&r.menuTarget.buttonDispatch==='not-invoked');
  }
  if(accepted)check('stalker-registered-exact-pair-'+variant,f.overlayMenu===2&&f.states.some(([id])=>id===registration.registered));
 }
 for(const variant of ['exact','split','unpublished','remote-only','no-running','account-changed']){
  const f=identityFixture(variant==='exact'?{healthy:true}:{registration});
  const {appid,hostPid}=f.proof,overview=f.window.appStore.m_mapApps.get(appid);
  const ui=f.window.SteamUIStore,windows=ui.WindowStore;
  f.overlay.MainRunningAppID=appid;f.overlay.MainRunningApp=overview;
  ui.m_runningAppIDs=[];
  // The publisher can keep the Overview but replace its per-client list.
  // The host lookup is only a map read; it does not publish app status.
  const initial=[{clientid:'0',display_status:11}];
  overview.per_client_data=initial;
  Object.defineProperty(overview,'local_per_client_data',{
   get(){return this.per_client_data.find(item=>item.clientid==='0');}
  });
  const hosts=new Map([[hostPid,f.overlay]]);let lookups=0;
  windows.GetInstanceForPID=pid=>{++lookups;return hosts.get(pid);};
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const read=f.client.Overlay.GetOverlayBrowserInfo;
  f.client.Overlay.GetOverlayBrowserInfo=async()=>{const rows=await read();await gate;return rows;};
  const pending=strict(f);
  const reading=f.nativeReads===1&&lookups===0&&f.keyCalls.length===0;
  if(variant!=='unpublished')overview.per_client_data=[{clientid:'0',display_status:variant==='remote-only'?11:4},
   {clientid:'remote',display_status:4}];
  if(variant!=='no-running'&&variant!=='unpublished')ui.m_runningAppIDs=[appid];
  if(variant==='account-changed')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  release();
  const r=await pending,accepted=variant==='exact'||variant==='split';
  check('client-data-publication-original-read-'+variant,reading&&initial[0].display_status===11&&
   f.window.appStore.m_mapApps.get(appid)===overview&&f.nativeReads===1);
  check('client-data-publication-original-edge-'+variant,r.ok===accepted&&f.keyCalls.length===Number(accepted)&&
   f.menu===0&&f.overlayMenu===2*Number(accepted));
  if(accepted)check('client-data-publication-verified-overlay-'+variant,f.keyCalls[0]?.[0]==='overlay'&&lookups>0&&
   r.menuTarget?.buttonDispatch==='returned'&&r.keyDelivered&&!r.menuTarget.routing.overlayRepair);
  else check('client-data-publication-no-send-'+variant,r.menuTarget?.buttonDispatch==='not-invoked'&&
   r.stage===({unpublished:'menu-game-display-status','remote-only':'menu-game-display-status',
    'no-running':'menu-game-running-app','account-changed':'menu-game-account-binding'}[variant])&&
   !r.mutated&&!r.keyDelivered&&!f.window.__ymccMenuGameAlias&&f.states.length===0);
 }
 for(const variant of ['new-exact','new-split','old-row','new-stopped','other-game','stale-composition',
  'missing-running','no-receiver','other-receiver','new-account','new-store','replace-lookup','host-conflict','locked','expired']){
  const f=identityFixture(variant==='new-exact'?{healthy:true}:{registration});
  const {appid,hostPid}=f.proof,store=f.window.appStore,map=store.m_mapApps,prior=map.get(appid);
  const ui=f.window.SteamUIStore,windows=ui.WindowStore,w=f.overlay;
  w.MainRunningAppID=appid;w.MainRunningApp=prior;
  let statusReads=0,lookups=0;
  Object.defineProperty(prior.local_per_client_data,'display_status',{get(){return ++statusReads===1?11:4;}});
  const next={...prior,local_per_client_data:{display_status:variant==='new-stopped'?11:4}};
  if(variant==='other-game')next.gameid='730';
  if(variant==='locked')ui.GetShowingLockScreen=()=>true;
  if(variant==='host-conflict')f.onRead=()=>f.rows.push({...f.rows[0],gameID:'730',appID:730});
  const lookup=windows.GetInstanceForPID;
  windows.GetInstanceForPID=function(pid){
   if(pid===hostPid&&++lookups===1){
    if(variant==='new-split')store.m_mapApps=new Map([[appid,next]]);
    else if(variant==='new-store')f.window.appStore={m_mapApps:new Map([[appid,next]])};
    else if(variant!=='old-row')map.set(appid,next);
    if(!['stale-composition','old-row'].includes(variant))w.MainRunningApp=next;
    if(variant==='missing-running')ui.m_runningAppIDs=[];
    if(variant==='new-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(variant==='replace-lookup')windows.GetInstanceForPID=lookup;
    if(variant==='expired')f.advance(3001);
   }
   if(variant==='no-receiver')return null;
   if(variant==='other-receiver')return f.main;
   return lookup.call(this,pid);
  };
  const result=await strict(f),accepted=['new-exact','new-split'].includes(variant);
  check('display-publication-original-edge-'+variant,result.ok===accepted&&f.nativeReads===1&&statusReads===1&&
   f.keyCalls.length===Number(accepted)&&f.menu===0&&f.overlayMenu===2*Number(accepted));
  if(accepted)check('display-publication-verified-held-receiver-'+variant,lookups>=1&&result.keyDelivered&&
   result.menuTarget?.buttonDispatch==='returned'&&result.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed'&&
   !result.menuTarget.routing.preflight&&!result.menuTarget.routing.overlayRepair);
  else check('display-publication-no-key-or-repair-'+variant,!result.mutated&&!result.keyDelivered&&
   !f.window.__ymccMenuGameAlias&&f.states.length===0&&result.menuTarget?.buttonDispatch==='not-invoked'&&
   result.menuTarget.routing.preflight.displayStatus===11&&
   (!['host-conflict','locked','no-receiver','old-row'].includes(variant)||lookups===Number(!['host-conflict','locked'].includes(variant))));
 }
 for(const [field,pending,conflict,leaf,missingLeaf] of [
  ['gameid',undefined,'1','full-id','full-id'],['appid',null,730,'appid','appid-type'],['app_type',undefined,0,'app-kind','app-type']]){
  for(const result of ['published','still-missing','conflict-at-capture','conflict-at-readback']){
   const f=identityFixture({registration}),overview=f.window.appStore.m_mapApps.get(f.proof.appid),value=overview[field];
   f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
   overview[field]=result==='conflict-at-capture'?conflict:pending;
   f.onRead=()=>{if(result==='published')overview[field]=value;
    if(result==='conflict-at-readback')overview[field]=conflict;};
   const r=await strict(f),published=result==='published';
   check(`partial-overview-${field}-${result}`,r.ok===published&&f.keyCalls.length===Number(published)&&
    f.nativeReads===Number(result!=='conflict-at-capture')&&f.menu===0&&f.overlayMenu===2*Number(published));
   if(!published)check(`partial-overview-no-write-${field}-${result}`,!r.mutated&&!f.window.__ymccMenuGameAlias&&
    !f.states.length&&r.stage==='menu-game-'+(result==='still-missing'?missingLeaf:leaf));
  }
 }
},'locked-foreground');
add('locked QAM records the same read-only focus context for exact and split registration',async()=>{
 for(const healthy of [true,false]){
  const f=identityFixture({healthy}),overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  let reads=0;
  f.window.FocusedAppWindowStore={GetFocusedOverlayAppID:()=>{++reads;return f.overlayMenu===2?769:f.proof.appid;},GetFocusedOverlayPID:()=>f.proof.hostPid};
  const r=await strict(f),ctx=r.menuTarget?.inputContext;
  check('comparable-focus-context-'+healthy,r.ok&&r.runtimeAccepted&&reads===2&&ctx?.before?.focusedOverlayAppid===f.proof.appid&&
   ctx?.after?.focusedOverlayAppid===769&&ctx?.after?.steamFocusCache?.inputCapabilityGranted===false);
  check('comparable-focus-original-key-only-'+healthy,f.keyCalls.length===1&&f.nativeReads===1&&f.menu===0);
  if(healthy)check('comparable-focus-exact-has-no-alias',!f.window.__ymccMenuGameAlias&&f.states.length===1);
 }
 const f=identityFixture({healthy:true});let reads=0;
 f.window.FocusedAppWindowStore={GetFocusedOverlayAppID:()=>{++reads;return 769;}};
 const r=await f.send();
 check('comparable-focus-legacy-exact-unchanged',r.ok&&!r.menuTarget.inputContext&&reads===0&&f.keyCalls.length===1);
},'locked-foreground');
add('locked QAM preserves uniqueness of the held host across the original key',async()=>{
 for(const phase of ['before-alias','before-key','after-key','other-host','legacy']){
  const f=identityFixture(),overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  const cache=f.window.overlayStore.m_mapBrowserInfo,params=f.overlay.params.browserInfo;
  const publish=()=>cache.set('foreign',{...params,m_gameID:'730',m_unAppID:730,m_nBrowserID:params.m_nBrowserID+1,
   m_unPID:phase==='other-host'?params.m_unPID+1:params.m_unPID});
  if(['before-alias','other-host','legacy'].includes(phase))publish();
  if(phase==='before-key')f.window.FocusedAppWindowStore={GetFocusedOverlayAppID(){publish();return 0;}};
  if(phase==='after-key'){
   const key=f.overlay.OnQuickAccessButtonPressed;
   f.overlay.OnQuickAccessButtonPressed=function(){const r=key.call(this);publish();return r;};
  }
  const r=phase==='legacy'?await f.send():await strict(f);
  const refused=phase==='before-alias'||phase==='before-key';
  check('cache-host-single-pinned-key-'+phase,r.ok===!refused&&f.nativeReads===1&&
   f.keyCalls.length===Number(!refused)&&f.overlayMenu===2*Number(!refused)&&f.menu===0);
  if(refused)check('cache-host-refusal-has-no-write-'+phase,!f.states.length&&!f.window.__ymccMenuGameAlias&&
   r.reason===(phase==='before-alias'?'steam-menu-game-native-cache-changed':'steam-qam-game-alias-changed-before-key'));
  if(phase==='after-key'){
   const alias=f.window.__ymccMenuGameAlias;
   check('cache-host-post-key-delivery-preserved',r.keyDelivered&&r.runtimeAccepted&&r.menuTarget.gameState.status==='native-registration-owner-ended');
   check('cache-host-post-key-alias-revoked',!alias?.current?.()&&f.states.length===2);
   f.client.Overlay.SetOverlayState(f.proof.gameid64,0);
   check('cache-host-post-key-native-call-forwarded-no-alias-release',!f.window.__ymccMenuGameAlias&&
    f.states.length===3&&f.states[2][0]===f.proof.gameid64&&f.states[2][1]===0);
  }
 }
 // Home can already own the same alias before the first locked QAM.
 for(const phase of ['reuse','before-key','during-close']){
  const f=identityFixture(),overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  const home=await f.fn({operation:'menu.button',menu:'main',menuGame:f.proof}),alias=f.window.__ymccMenuGameAlias;
  check('home-same-host-start-'+phase,home.ok&&home.runtimeAccepted&&f.overlayMenu===1&&alias?.lastState===2);
  const cache=f.window.overlayStore.m_mapBrowserInfo,info=f.overlay.params.browserInfo;
  const publish=()=>cache.set('ambiguous-host',{...info,m_gameID:'730',m_unAppID:730,m_nBrowserID:905});
  const prior=f.states.length;
  if(phase==='before-key')f.window.FocusedAppWindowStore={GetFocusedOverlayAppID(){publish();return 0;}};
  const opened=await strict(f);
  if(phase==='before-key'){
   check('home-same-host-late-conflict-refuses-key',!opened.ok&&!opened.keyDelivered&&
    opened.reason==='steam-qam-game-alias-changed-before-key'&&f.nativeReads===2&&f.keyCalls.length===1&&f.overlayMenu===1&&f.menu===0);
   check('home-same-host-late-conflict-retires-without-write',f.states.length===prior&&alias.disposed&&!f.window.__ymccMenuGameAlias);
   continue;
  }
  check('home-same-host-healthy-reuses-entry-'+phase,opened.ok&&opened.runtimeAccepted&&f.overlayMenu===2&&f.menu===0&&
   f.nativeReads===2&&f.keyCalls.length===2&&f.window.__ymccMenuGameAlias===alias&&!alias.disposed);
  if(phase==='during-close'){
   f.overlay.OnQuickAccessButtonPressed=function(){
    f.originalQuickReceiver.call(this);publish();f.client.Overlay.SetOverlayState(f.proof.gameid64,0);
   };
   const beforeClose=f.states.length,closed=await strict(f);
   check('home-same-host-original-close-delivered',closed.ok&&closed.keyDelivered&&closed.runtimeAccepted&&closed.before===2&&closed.menu===0&&
    f.nativeReads===3&&f.keyCalls.length===3&&f.overlayMenu===0&&f.menu===0);
   check('home-same-host-no-ambiguous-alias-close',f.states.length===beforeClose+1&&f.states[beforeClose][0]===f.proof.gameid64&&
    f.states[beforeClose][1]===0&&alias.disposed&&!f.window.__ymccMenuGameAlias);
  }
 }
 // Steam can close the original menu without another alias state notification.
 for(const variant of ['hidden','hidden-to-split','open','pending-composition','read-failed','store-replaced','not-settled','reopened','target-revoked','override-active',
  'home-hidden','home-hidden-to-split','home-open','home-unsettled','home-cache-conflict']){
  const home=variant.startsWith('home-'),split=variant.endsWith('hidden-to-split');
  const a=identityFixture(),b=identityFixture({registration:{logical:3608389535,full:'15497915044087201792',
   app:split?730:3608389535,registered:split?'730':'15497915044087201792'}});
  const ui=a.window.SteamUIStore,windows=ui.WindowStore,apps=a.window.appStore.m_mapApps;
  const place=(f,overview)=>{f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;};
  place(a,apps.get(a.proof.appid));
  place(b,b.window.appStore.m_mapApps.get(b.proof.appid));apps.set(b.proof.appid,b.overlay.MainRunningApp);
  b.proof.hostPid=902;b.proof.browserId=903;b.proof.gamePid=112;
  const info=b.overlay.params.browserInfo;
  info.m_unPID=b.proof.hostPid;info.m_nBrowserID=b.proof.browserId;
  b.rows[0].unPID=b.proof.hostPid;b.rows[0].nBrowserID=b.proof.browserId;
  a.rows.push(b.rows[0]);a.window.overlayStore.m_mapBrowserInfo.set('other',info);
  ui.m_runningAppIDs=[a.proof.appid,b.proof.appid];
  windows.GetInstanceForPID=pid=>pid===a.proof.hostPid?a.overlay:pid===b.proof.hostPid?b.overlay:null;
  b.overlay.OnQuickAccessButtonPressed=function(){
   b.originalQuickReceiver.call(this);a.client.Overlay.SetOverlayState(b.proof.gameid64,b.overlayMenu?2:0);
  };
  const first=home?await a.fn({operation:'menu.button',menu:'main',menuGame:a.proof}):await strict(a),old=a.window.__ymccMenuGameAlias;
  check('alias-handoff-prior-owner-confirmed-'+variant,first.ok&&first.runtimeAccepted&&old?.lastState===2);
  if(variant!=='open'&&variant!=='home-open')a.setOverlayMenu(0);
  const m=a.overlay.MenuStore,cs=a.overlay.CompositionStateStore,read=cs.GetCompositionState;
  cs.GetCompositionState=function(){
   if(variant==='pending-composition')return 2;
   if(variant==='read-failed')throw Error('composition-unavailable');
   if(variant==='store-replaced')a.overlay.MenuStore={...m};
   const state=read.call(this);
   if(variant==='reopened')a.setOverlayMenu(2);
   if(variant==='target-revoked')windows.GetInstanceForPID=pid=>pid===a.proof.hostPid?a.overlay:null;
   return state;
  };
  if(variant==='not-settled'||variant==='home-unsettled')cs.ComputeOverallMinimumRequestedComposition=()=>2;
  if(variant==='override-active')cs.GetOverridingComposition=()=>2;
  if(variant==='home-cache-conflict')a.window.overlayStore.m_mapBrowserInfo.set('old-host-conflict',
   {...a.overlay.params.browserInfo,m_gameID:'731',m_unAppID:731,m_nBrowserID:905});
  const states=a.states.length,out=await strict(a,undefined,{menuGame:b.proof}),accepted=variant==='hidden'||split||variant==='home-hidden';
  check('alias-handoff-only-current-key-'+variant,out.ok===accepted&&out.keyDelivered===accepted&&a.keyCalls.length===1&&
   b.keyCalls.length===Number(accepted)&&a.nativeReads===2&&a.menu===0&&b.menu===0&&b.overlayMenu===2*Number(accepted));
  check('alias-handoff-retire-without-old-write-'+variant,accepted?
   old.disposed&&a.window.__ymccMenuGameAlias?.window!==(a.overlay)&&a.states.length>states&&
   a.states.slice(states).every(([id])=>id===b.proof.gameid64||id===b.proof.registeredGameid64):
   out.reason===(variant==='target-revoked'?'steam-menu-game-window-changed':'steam-qam-other-alias-active')&&
   !out.mutated&&!old.disposed&&a.states.length===states&&a.window.__ymccMenuGameAlias===old);
 }
},'locked-foreground');
add('locked QAM loses composition after delivery without another key or corrective write',async()=>{
 const f=model({globalA:true,afterEnsure:f=>{f.overlay.MainRunningAppID=f.composition.B;f.overlay.MainRunningApp=f.composition.other;}});
 const r=await strict(f);
 check('late-owner-never-replayed',!r.ok&&r.mutated&&r.keyDelivered&&r.reason==='steam-qam-game-composition-changed-after-key'&&
  f.keyCalls.length===1&&extra(f).length===0&&f.menu===0&&f.states.every(([id])=>id!==String(f.composition.B)));
 for(const kind of ['host-changed','missing-handler','throw','timeout','returned','preflight']){
  const g=identityFixture({healthy:true}),w=g.overlay,ui=g.window.SteamUIStore;
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=g.window.appStore.m_mapApps.get(g.proof.appid);
  const before=w.OnQuickAccessButtonPressed;let reads=0;
  if(kind==='host-changed'||kind==='missing-handler'){
   Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
    if(++reads===3){
     if(kind==='host-changed')ui.WindowStore.GetInstanceForPID=()=>null;
     else return undefined;
    }
    return before;
   }});
  }
  if(kind==='throw'||kind==='timeout')w.OnQuickAccessButtonPressed=function(){
   before.call(this);
   if(kind==='throw')throw Error('receiver-after-open');
   return new Promise(()=>{});
  };
  const out=await strict(g,undefined,kind==='preflight'?{qamEdge:undefined}:{});
  const entered=['throw','timeout','returned'].includes(kind),returned=kind==='returned';
  check('held-dispatch-one-call-'+kind,g.keyCalls.length===Number(entered)&&g.overlayMenu===2*Number(entered)&&g.menu===0);
  check('held-dispatch-receipt-'+kind,out.ok===returned&&out.keyDelivered===returned&&
   out.menuTarget?.buttonDispatch===(returned?'returned':entered?'invoked-unconfirmed':'not-invoked')&&
   (entered||out.mutated===false));
  if(kind==='timeout')check('held-dispatch-original-timeout',out.reason==='live-timeout'&&out.stage==='button');
  if(kind==='throw')check('held-dispatch-original-throw',out.reason==='live-api-error'&&out.stage==='button');
 }
 // The last composition read may retire the held WindowStore registration.
 // Exercise both the exact fast path and the split registration path.
 for(const healthy of [true,false])for(const replace of [false,true]){
  const g=identityFixture({healthy}),w=g.overlay,ui=g.window.SteamUIStore;
  const overview=g.window.appStore.m_mapApps.get(g.proof.appid),original=w.OnQuickAccessButtonPressed;
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=overview;
  let captureReads=0,compositionReads=0;
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
   if(++captureReads===3)Object.defineProperty(w,'MainRunningApp',{get(){
    if(++compositionReads===1&&replace)ui.WindowStore.GetInstanceForPID=()=>null;
    return overview;
   }});
   return original;
  }});
  const out=await strict(g),tag=(healthy?'exact':'split')+'-'+(replace?'retired':'kept');
  check('composition-read-held-host-dispatch-'+tag,compositionReads>=1&&g.keyCalls.length===Number(!replace)&&
   g.overlayMenu===2*Number(!replace)&&g.menu===0&&g.nativeReads===1);
  check('composition-read-held-host-receipt-'+tag,out.keyDelivered===!replace&&
   out.menuTarget?.buttonDispatch===(replace?'not-invoked':'returned')&&
   (replace?!out.ok&&out.mutated===!healthy&&out.reason===(healthy?'steam-menu-game-window-changed':'steam-qam-game-alias-changed-before-key')&&
    g.states.length===0&&!g.window.__ymccMenuGameAlias:
    out.ok&&out.runtimeAccepted));
 }
 // An independent Steam/browser edge can change the same menu while the
 // original handler is being obtained. Do not undo it, adopt a replacement
 // MenuStore, or skip the last host check after the menu-state getter.
 for(const kind of ['opened','closed','switched','store-replaced','host-revoked-by-store-slot','host-revoked-by-read','unknown-at-commit']){
  const g=identityFixture({healthy:true}),w=g.overlay,ui=g.window.SteamUIStore,m=w.MenuStore;
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=g.window.appStore.m_mapApps.get(g.proof.appid);
  g.setOverlayMenu(kind==='closed'?2:0);
  const original=w.OnQuickAccessButtonPressed,read=m.GetOpenSideMenu;let reads=0,readArmed=false,checked=0;
  m.GetOpenSideMenu=function(){
   if(readArmed){readArmed=false;++checked;
    if(kind==='host-revoked-by-read')ui.WindowStore.GetInstanceForPID=()=>null;
    if(kind==='unknown-at-commit')throw Error('late-menu-read-unavailable');
   }
   return read.call(this);
  };
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
   if(++reads===3){
    if(kind==='opened')g.setOverlayMenu(2);
    if(kind==='closed')g.setOverlayMenu(0);
    if(kind==='switched')g.setOverlayMenu(1);
    if(kind==='store-replaced')w.MenuStore={...m};
    if(kind==='host-revoked-by-store-slot')Object.defineProperty(w,'MenuStore',{get(){
     ui.WindowStore.GetInstanceForPID=()=>null;return m;
    }});
    readArmed=true;
   }
   return original;
  }});
  const out=await strict(g),pass=kind==='unknown-at-commit';
  const actual={opened:2,closed:0,switched:1,'store-replaced':0,'host-revoked-by-store-slot':0,'host-revoked-by-read':0,'unknown-at-commit':2}[kind];
  check('held-menu-state-no-unintended-flip-'+kind,g.keyCalls.length===Number(pass)&&g.overlayMenu===actual&&g.menu===0);
  const reason={opened:'steam-qam-menu-state-changed-before-key',closed:'steam-qam-menu-state-changed-before-key',switched:'steam-qam-menu-state-changed-before-key',
   'store-replaced':'steam-qam-menu-store-changed-before-key','host-revoked-by-store-slot':'steam-menu-game-window-changed','host-revoked-by-read':'steam-menu-game-window-changed'}[kind];
  check('held-menu-state-commit-receipt-'+kind,(pass?out.ok&&out.keyDelivered&&out.runtimeAccepted:
   !out.ok&&!out.mutated&&!out.keyDelivered&&out.reason===reason&&g.states.length===0)&&
   out.menuTarget?.buttonDispatch===(pass?'returned':'not-invoked')&&checked===1);
 }
 // A later native owner check can observe a menu already toggled by Steam.
 for(const kind of ['exact-opened','split-opened','exact-closed','mobx-opened','mobx-unchanged','mobx-reader-replaced']){
  const g=identityFixture({healthy:kind!=='split-opened'}),w=g.overlay,m=w.MenuStore;
  const overview=g.window.appStore.m_mapApps.get(g.proof.appid),old=w.OnQuickAccessButtonPressed;
  const start=kind==='exact-closed'?2:0,changed=kind!=='mobx-unchanged',end=start?0:2;
  const read=new Function('return ({GetOpenSideMenu(){return this.m_eOpenSideMenu}}).GetOpenSideMenu')();
  let observed=0,unexpected=0,accesses=0;
  const mobx=kind.startsWith('mobx-');
  const administration=Symbol('mobx administration'),slot={value_:start,dehancer:undefined,reportObserved(){++observed;}};
  const lib=new Function('W','g','return function(){return this[W].getObservablePropValue_(g)}');
  slot.dehanceValue=function(j){return this.dehancer!==void 0?this.dehancer(j):j};
  slot.get=function(){return this.reportObserved(),this.dehanceValue(this.value_)};
  if(mobx){
   const values_=new Map([['m_eOpenSideMenu',slot]]);
   m[administration]={values_,target_:m,getObservablePropValue_:function(m){return this.values_.get(m).get()}};
   Object.defineProperty(m,'m_eOpenSideMenu',{get:lib(administration,'m_eOpenSideMenu')});
  }else m.m_eOpenSideMenu=start;
  m.GetOpenSideMenu=read;
  const changeMenu=state=>{if(mobx)slot.value_=state;else m.m_eOpenSideMenu=state;g.setOverlayMenu(state);};
  changeMenu(start);
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=overview;
  let reads=0,atChange=-1;
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
   if(++reads===3)Object.defineProperty(w,'MainRunningApp',{get(){
    if(++accesses===1&&changed){
     changeMenu(end);atChange=observed;
     if(kind==='mobx-reader-replaced')slot.get=()=>{++unexpected;return start;};
    }
    return overview;
   }});
   return function(){old.call(this);changeMenu(g.overlayMenu);};
  }});
  const out=await strict(g),dispatch=kind==='mobx-unchanged';
  check('commit-backing-toggle-exactly-once-'+kind,accesses>=1&&g.keyCalls.length===Number(dispatch)&&g.overlayMenu===end&&g.menu===0&&g.nativeReads===1);
  check('commit-backing-keeps-independent-state-'+kind,dispatch?out.ok&&out.runtimeAccepted&&out.keyDelivered:
   !out.ok&&!out.keyDelivered&&out.reason==='steam-qam-menu-state-changed-before-key'&&out.menuTarget.buttonDispatch==='not-invoked'&&
   (kind!=='split-opened'||g.window.__ymccMenuGameAlias?.lastState===null)&&g.states.length===0);
  if(mobx&&changed)check('commit-backing-final-is-not-mobx-observation-'+kind,atChange>=0&&observed===atChange&&unexpected===0);
 }
 // In the installed Steam profile MenuStore is a getter, but the original
 // QAM receiver toggles its own m_MenuStore field directly.
 for(const healthy of [true,false])for(const kind of ['same','swap','removed','accessor']){
  const g=identityFixture({healthy}),w=g.overlay,m=w.MenuStore;
  const overview=g.window.appStore.m_mapApps.get(g.proof.appid),original=w.OnQuickAccessButtonPressed;
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=overview;
  w.m_MenuStore=m;
  Object.defineProperty(w,'MenuStore',{get(){return this.m_MenuStore;}});
  m.ToggleSideMenu=()=>original.call(w);
  let capture=0,rechecked=0,buttonInvocations=0,foreignToggles=0,unsafeReads=0;
  const foreign={ToggleSideMenu(){++foreignToggles;}};
  const button=function(){++buttonInvocations;return this.m_MenuStore.ToggleSideMenu();};
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
   if(++capture===3)Object.defineProperty(w,'MainRunningApp',{get(){
    if(++rechecked===1){
     if(kind==='swap')w.m_MenuStore=foreign;
     if(kind==='removed')delete w.m_MenuStore;
     if(kind==='accessor')Object.defineProperty(w,'m_MenuStore',{get(){++unsafeReads;return foreign;}});
    }
    return overview;
   }});
   return button;
  }});
  const out=await strict(g),pass=kind==='same',label=(healthy?'exact':'split')+'-'+kind;
  check('late-owned-menu-slot-original-only-'+label,rechecked>=1&&buttonInvocations===Number(pass)&&
   foreignToggles===0&&unsafeReads===0&&g.keyCalls.length===Number(pass)&&g.overlayMenu===2*Number(pass)&&g.menu===0&&g.nativeReads===1);
  check('late-owned-menu-slot-dispatch-'+label,out.keyDelivered===pass&&out.menuTarget?.buttonDispatch===(pass?'returned':'not-invoked')&&
   (pass?out.ok&&out.runtimeAccepted:!out.ok&&out.reason==='steam-qam-menu-store-changed-before-key'&&g.states.length===0));
 }
 // This is the original key body from the installed Steam profile. The
 // closure uses a synthetic clock and WindowStore, not a live input device.
 for(const variant of ['disabled','keyboard','recent','no-toggle','opened','unrecognized','stamp-accessor']){
  const g=identityFixture({healthy:true}),w=g.overlay,ui=g.window.SteamUIStore;
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=g.window.appStore.m_mapApps.get(g.proof.appid);
  ui.m_bHomeAndQuickAccessButtonsEnabled=variant!=='disabled';
  let attempts=0,keyboardReads=0,toggles=0,accessorReads=0;
  ui.BHomeAndQuickAccessButtonsEnabled=()=>{++attempts;return ui.m_bHomeAndQuickAccessButtonsEnabled;};
  ui.WindowStore.BHasStandaloneKeyboard=()=>{++keyboardReads;return variant==='keyboard'||variant==='stamp-accessor';};
  w.m_flLastQuickAccessPressMS=variant==='recent'?995:500;
  if(variant==='stamp-accessor')Object.defineProperty(w,'m_flLastQuickAccessPressMS',{get(){++accessorReads;return 500;}});
  w.m_VirtualKeyboardManager={IsShowingVirtualKeyboard:{Value:false}};
  w.m_MenuStore=w.MenuStore;
  w.m_MenuStore.ToggleSideMenu=()=>{++toggles;if(variant==='opened')g.setOverlayMenu(2);};
  const original=new Function('l','u','O','performance',
   'return ({OnQuickAccessButtonPressed(){if(!l.oy.BHomeAndQuickAccessButtonsEnabled()||l.oy.WindowStore.BHasStandaloneKeyboard())return;this.m_VirtualKeyboardManager.IsShowingVirtualKeyboard.Value&&this.m_VirtualKeyboardManager.SetVirtualKeyboardHidden();let C=performance.now();C-this.m_flLastQuickAccessPressMS<O||(this.m_flLastQuickAccessPressMS=C,this.m_MenuStore.ToggleSideMenu(u.Ez.QuickAccess))}}).OnQuickAccessButtonPressed;'
  )({oy:ui},{Ez:{QuickAccess:2}},25,{now:()=>1000});
  w.OnQuickAccessButtonPressed=variant==='unrecognized'?function(){return original.call(this);}:original;
  const out=await strict(g),opened=variant==='opened',trace=out.menuTarget?.nativeKeyNoToggle;
  const observed=['disabled','keyboard','recent','no-toggle'].includes(variant);
  check('native-key-unchanged-observation-'+variant,observed?trace?.stamp===(variant==='no-toggle'?'advanced':'unchanged')&&
   trace?.buttonsEnabled===(variant!=='disabled')&&trace?.diagnosticOnly===true:trace===undefined);
  check('native-key-only-one-original-call-'+variant,out.ok&&out.keyDelivered&&out.runtimeAccepted===opened&&
   out.menuTarget?.buttonDispatch==='returned'&&attempts===1&&keyboardReads===Number(variant!=='disabled')&&
   toggles===Number(['no-toggle','opened','unrecognized'].includes(variant))&&accessorReads===0&&g.menu===0&&g.nativeReads===1);
 }
 // The original key returned, but state-sync can retire the composition
 // between observing the menu and writing the registered alias state.
 for(const initiallyOpen of [false,true])for(const change of ['same','foreign','unreadable']){
  const g=identityFixture(),w=g.overlay,cs=w.CompositionStateStore;
  const overview=g.window.appStore.m_mapApps.get(g.proof.appid);
  w.MainRunningAppID=g.proof.appid;w.MainRunningApp=overview;
  if(initiallyOpen)await strict(g);
  const startStates=g.states.length,startKeys=g.keyCalls.length,startReads=g.nativeReads;
  w.OnQuickAccessButtonPressed=g.originalQuickReceiver;
  const read=cs.GetCompositionState;let sampled=0;
  cs.GetCompositionState=function(){
   if(g.keyCalls.length>startKeys&&++sampled===1){
    if(change==='foreign'){w.MainRunningAppID=730;w.MainRunningApp={appid:730,gameid:'730'};}
    if(change==='unreadable')Object.defineProperty(w,'MainRunningApp',{get(){throw Error('composition-unavailable');}});
   }
   return read.call(this);
  };
  const out=await strict(g),write=change==='same',label=(initiallyOpen?'close':'open')+'-'+change;
  const state=out.menuTarget?.gameState;
  check('post-key-state-sync-original-receipt-'+label,sampled===1&&out.ok&&out.keyDelivered&&out.runtimeAccepted&&
   g.nativeReads===startReads+1&&g.keyCalls.length===startKeys+1&&g.menu===0&&g.overlayMenu===(initiallyOpen?0:2));
  check('post-key-state-sync-held-owner-'+label,g.states.length===startStates+Number(write)&&
   (write?state?.stateWritten===true&&g.states.at(-1)[0]===g.proof.registeredGameid64&&g.states.at(-1)[1]===(initiallyOpen?0:2):
    state?.status==='native-registration-composition-owner-ended'&&state.stateWritten===false));
  if(initiallyOpen)check('post-key-state-sync-close-retired-'+change,!g.window.__ymccMenuGameAlias);
 }
},'locked-foreground');
add('first foreground read identifies a pending publication without authorizing a key',async()=>{
 const {held}=stalkerStartupProfiles.first;
 for(const registration of ['base','short'])for(const kind of ['late','persistent','independent-app','independent-same-host','other-app-unconfirmed','foreign-id','contested','duplicate','host-conflict','exact-also-present','wrong-ui','wrong-app','wrong-kind','unbound','list-unpublished-alias',
  'null-list-alias','missing-list-stays-missing','missing-list-late-contested','missing-list-other-row','null-list-same-host-partial','bad-list-alias']){
  const f=registration==='base'?splitRegistrationGame():identityFixture({registration:{logical:held.appid,full:held.gameid64,
   registered:held.registeredGameid64,app:held.registeredAppid}});
  const w=f.overlay,ui=f.window.SteamUIStore,apps=f.window.appStore.m_mapApps;
  const overview=apps.get(f.proof.appid)??apps.get(f.proof.appid|0),row=f.rows[0];
  w.MainRunningAppID=overview.appid;w.MainRunningApp=overview;
  overview.gameid=kind==='foreign-id'?'1':f.proof.registeredGameid64;
  if(kind==='contested')ui.m_runningAppIDs.push(f.proof.registeredAppid);
  if(kind==='duplicate')f.rows.push({...row,unPID:row.unPID+1});
  if(kind==='host-conflict')f.rows.push({...row,gameID:'730',appID:730});
  if(['independent-app','independent-same-host','other-app-unconfirmed'].includes(kind)){
   apps.set(730,{appid:730,gameid:kind==='other-app-unconfirmed'?'731':'730',app_type:0,local_per_client_data:{display_status:4}});
   ui.m_runningAppIDs.push(730);
   f.rows.push({...row,unPID:row.unPID+Number(kind!=='independent-same-host'),nBrowserID:row.nBrowserID+1,appID:730,gameID:'730'});
  }
  if(kind==='exact-also-present')f.rows.push({...row,unPID:row.unPID+1,gameID:f.proof.gameid64,appID:f.proof.appid});
  if(kind==='wrong-ui')row.eUIMode=0;
  if(kind==='wrong-app')overview.appid=f.proof.appid-1;
  if(kind==='wrong-kind')overview.app_type=0;
  if(kind==='unbound')row.gameID='730';
  const listUnpublished=kind==='list-unpublished-alias'||kind.startsWith('missing-list-')||kind.startsWith('null-list-');
  if(listUnpublished){
   if(kind.startsWith('null-list-'))ui.m_runningAppIDs=null;
   else delete ui.m_runningAppIDs;
  }
  if(kind==='missing-list-other-row'){
   apps.set(730,{appid:730,gameid:'730',app_type:0,local_per_client_data:{display_status:4}});
   f.rows.push({...row,unPID:row.unPID+1,nBrowserID:row.nBrowserID+1,appID:730,gameID:'730'});
  }
  if(kind==='null-list-same-host-partial')f.rows.push({unPID:row.unPID});
  if(kind==='bad-list-alias')ui.m_runningAppIDs={0:f.proof.appid,length:1};
  const out=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuGamePublicationHint:{appid:f.proof.appid,gameid64:f.proof.gameid64}});
  const pending=['late','persistent','independent-app','list-unpublished-alias','null-list-alias',
   'missing-list-stays-missing','missing-list-late-contested'].includes(kind),tag=registration+'-'+kind;
  check('registered-partial-overview-only-qualifies-original-pause-'+tag,out.ok&&!out.mutated&&f.nativeReads===1&&
   !f.keyCalls.length&&!f.states.length&&!f.window.__ymccMenuGameAlias&&f.menu===0&&f.overlayMenu===0&&
   (pending?out.menuGamePublication?.overviewState==='partial'&&out.menuGamePublication.displayStatus===null&&
    out.menuGamePublication.runningListed===(listUnpublished?null:true)&&out.menuGamePublication.pending===true:out.menuGamePublication===undefined));
  if(!pending)continue;
  const opened=!['persistent','missing-list-stays-missing','missing-list-late-contested'].includes(kind);
  if(out.menuGamePublication.pending){
   if(kind==='missing-list-late-contested'){
    // The conflict is published during the original final read, not known to the hint.
    f.onRead=()=>{overview.gameid=f.proof.gameid64;ui.m_runningAppIDs=[f.proof.appid,f.proof.registeredAppid];};
   }else if(kind!=='persistent'){
    overview.gameid=f.proof.gameid64;
    if(opened&&listUnpublished)ui.m_runningAppIDs=[f.proof.appid];
   }
  }
  const after=await strict(f);
  check('registered-partial-overview-does-not-authorize-dispatch-'+tag,f.nativeReads===2&&f.keyCalls.length===Number(opened)&&
   f.menu===0&&f.overlayMenu===2*Number(opened)&&(opened?after.ok&&after.keyDelivered&&after.runtimeAccepted:
    !after.ok&&!after.keyDelivered&&!after.mutated&&!f.states.length&&!f.window.__ymccMenuGameAlias&&
    after.stage===({'missing-list-stays-missing':'menu-game-running-list','missing-list-late-contested':'menu-game-registered-app-running'}[kind]??'menu-game-full-id')&&
    (kind==='missing-list-stays-missing'?after.menuTarget?.buttonDispatch!=='returned':after.menuTarget?.buttonDispatch==='not-invoked')));
 }
 const sameCardCases=['published','still-alias','different-host','host-conflict','stopped','foreign-id','foreign-appid','app-kind','alias-contested','late-alias-contested','legacy',
  'missing-list-published','null-list-published','missing-list-persistent','null-list-contested','missing-list-other-game',
  'null-list-different-host','missing-list-still-alias','malformed-initial-list','missing-list-legacy'];
 for(const registration of ['base','short'])for(const kind of sameCardCases){
  const f=registration==='base'?splitRegistrationGame():identityFixture({registration:{logical:held.appid,full:held.gameid64,
   registered:held.registeredGameid64,app:held.registeredAppid}});
  const w=f.overlay,ui=f.window.SteamUIStore,apps=f.window.appStore.m_mapApps;
  const overview=apps.get(f.proof.appid)??apps.get(f.proof.appid|0);
  w.MainRunningAppID=overview.appid;w.MainRunningApp=overview;
  overview.gameid=kind==='foreign-id'?'730':f.proof.registeredGameid64;
  if(kind==='foreign-appid')overview.appid=f.proof.appid+1;
  if(kind==='app-kind')overview.app_type=0;
  if(kind==='alias-contested')ui.m_runningAppIDs.push(f.proof.registeredAppid);
  if(kind.startsWith('missing-list-'))delete ui.m_runningAppIDs;
  if(kind.startsWith('null-list-'))ui.m_runningAppIDs=null;
  if(kind==='malformed-initial-list')ui.m_runningAppIDs={0:f.proof.appid,length:1};
  f.onRead=()=>{
   if(kind!=='still-alias'&&kind!=='missing-list-still-alias')overview.gameid=f.proof.gameid64;
   if(kind==='different-host'||kind==='null-list-different-host')f.rows[0].unPID++;
   if(kind==='host-conflict')f.rows.push({...f.rows[0],gameID:'730'});
   if(kind==='stopped')overview.local_per_client_data.display_status=11;
   if(kind==='late-alias-contested')ui.m_runningAppIDs.push(f.proof.registeredAppid);
   if(kind.endsWith('-list-published')||kind==='null-list-different-host'||kind==='missing-list-still-alias')ui.m_runningAppIDs=[f.proof.appid];
   if(kind==='null-list-contested')ui.m_runningAppIDs=[f.proof.appid,f.proof.registeredAppid];
   if(kind==='missing-list-other-game')ui.m_runningAppIDs=[730];
  };
  const out=kind==='legacy'||kind==='missing-list-legacy'?await f.send():await strict(f);
  const label=registration+'-'+kind,opened=kind==='published'||kind.endsWith('-list-published');
  const read=['published','still-alias','different-host','host-conflict','stopped','late-alias-contested'].includes(kind)||
   (kind.startsWith('missing-list-')||kind.startsWith('null-list-'))&&kind!=='missing-list-legacy';
  check('registered-overview-alias-held-edge-'+label,out.ok===opened&&f.nativeReads===Number(read)&&
   f.keyCalls.length===Number(opened)&&f.overlayMenu===2*Number(opened)&&f.menu===0);
  check('registered-overview-alias-held-receipt-'+label,opened?out.keyDelivered&&out.runtimeAccepted&&
   out.menuTarget.routing.overviewAliasReadback==='full-id-confirmed'&&out.menuTarget.source==='steam-proven-game-overlay':
   !out.mutated&&!out.keyDelivered&&!f.states.length&&!f.window.__ymccMenuGameAlias&&
   out.menuTarget?.routing?.overviewAliasReadback===undefined);
  if(kind==='still-alias')check('registered-overview-alias-not-running-authority-'+label,
   out.stage==='menu-game-full-id'&&out.menuTarget.routing.preflight.overviewFullIdState==='registered-alias'&&
   out.menuTarget.routing.preflight.browserRegistration==='held-tuple-only'&&out.menuTarget.buttonDispatch==='not-invoked');
  if(kind==='late-alias-contested')check('registered-overview-alias-recheck-after-read-'+label,
   out.stage==='menu-game-registered-app-running'&&out.menuTarget.buttonDispatch==='not-invoked');
  const postReadFailure={
   'missing-list-persistent':'menu-game-running-list','null-list-contested':'menu-game-registered-app-running',
   'missing-list-other-game':'menu-game-running-app','missing-list-still-alias':'menu-game-full-id',
  }[kind];
  if(postReadFailure)check('registered-overview-alias-unpublished-list-recheck-'+label,
   out.stage===postReadFailure&&out.menuTarget?.buttonDispatch!=='returned');
  if(kind==='null-list-different-host')check('registered-overview-alias-unpublished-list-same-host-'+label,
   out.reason==='steam-menu-game-registration-changed');
 }
 for(const variant of ['null-neighbor','sparse-neighbor','partial-neighbor','partial-same-host','partial-same-id']){
  const f=splitRegistrationGame(),w=f.overlay,row=f.rows[0];
  const overview=f.window.appStore.m_mapApps.get(f.proof.appid|0);
  w.MainRunningAppID=overview.appid;w.MainRunningApp=overview;
  if(variant==='null-neighbor')f.rows.push(null);
  if(variant==='sparse-neighbor')++f.rows.length;
  if(variant==='partial-neighbor')f.rows.push({unPID:row.unPID+1,appID:730,gameID:'730',eBrowserType:null,eUIMode:'pending'});
  if(variant==='partial-same-host')f.rows.push({unPID:row.unPID,eBrowserType:null});
  if(variant==='partial-same-id')f.rows.push({gameID:row.gameID,eUIMode:null});
  const inspected=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuGamePublicationHint:{appid:f.proof.appid,gameid64:f.proof.gameid64}});
  check('partial-browser-neighbor-read-'+variant,inspected.ok&&!inspected.mutated&&f.nativeReads===1&&
   inspected.menuGameBrowsers?.length===2&&inspected.menuGameBrowsers[0].hostPid===row.unPID&&
   f.keyCalls.length===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias);
  if(variant==='partial-same-host')check('partial-browser-neighbor-keeps-host',inspected.menuGameBrowsers[1].hostPid===row.unPID);
  if(variant==='partial-same-id')check('partial-browser-neighbor-keeps-game',inspected.menuGameBrowsers[1].gameid64===row.gameID);
  const accepted=!variant.startsWith('partial-same-');
  const result=await strict(f);
  check('partial-browser-neighbor-dispatch-'+variant,f.nativeReads===2&&f.keyCalls.length===Number(accepted)&&
   f.overlayMenu===2*Number(accepted)&&f.menu===0&&result.keyDelivered===accepted&&
   (accepted?result.ok&&result.runtimeAccepted:!result.ok&&!result.mutated&&
    result.reason===(variant==='partial-same-host'?'steam-menu-game-registration-host-conflict':'steam-menu-game-registration-ambiguous')));
 }
 // Win5 DS2 observed an ID refusal with the same game and host that opened
 // on the next gesture. The original overview value was not logged.
 for(const [variant,value,expected] of [
  ['base-alias',splitRegistrationProfiles.win5.registeredGameId64,'registered-alias'],
  ['non-string',3280350,'non-string'],['late-unpublished',undefined,'gameid-unpublished']]){
  const f=splitRegistrationGame(),w=f.overlay;
  const overview=f.window.appStore.m_mapApps.get(f.proof.appid|0);
  w.MainRunningAppID=f.proof.appid|0;w.MainRunningApp=overview;
  let reads=0,known=false;
  Object.defineProperty(overview,'gameid',{get(){++reads;
   return known||variant==='late-unpublished'&&f.nativeReads===0?f.proof.gameid64:value;}});
  const out=await strict(f),late=variant!=='non-string',p=out.menuTarget?.routing?.preflight;
  check('split-full-id-refusal-'+variant,!out.ok&&out.stage==='menu-game-full-id'&&!out.mutated&&
   !out.keyDelivered&&out.menuTarget.buttonDispatch==='not-invoked'&&!f.keyCalls.length&&!f.states.length&&
   reads===1+Number(late)&&f.nativeReads===Number(late)&&p?.afterNativeBrowserRead===late&&
   p.overviewFullIdState===expected&&(!late?!('browserRegistration'in p):p.browserRegistration==='held-tuple-only'));
  known=true;
  const next=await strict(f);
  check('split-full-id-next-valid-gesture-'+variant,next.ok&&next.keyDelivered&&f.overlayMenu===2&&
   f.menu===0&&f.keyCalls.length===1&&f.nativeReads===1+Number(late)&&!next.menuTarget.routing.preflight);
 }
 for(const kind of ['late','still-stopped','ready','list-late','wrong-identity','account-changed','legacy']){
  const f=identityFixture(),ui=f.window.SteamUIStore,overview=f.window.appStore.m_mapApps.get(f.proof.appid);
  f.overlay.MainRunningAppID=f.proof.appid;f.overlay.MainRunningApp=overview;
  if(kind==='list-late')ui.m_runningAppIDs=[];
  if(!['ready','list-late'].includes(kind))overview.local_per_client_data.display_status=11;
  if(kind==='wrong-identity')overview.gameid='730';
  if(kind==='account-changed')f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>f.proof.account};};
  const first=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   ...(kind==='legacy'?{}:{menuGamePublicationHint:{appid:f.proof.appid,gameid64:f.proof.gameid64}})});
  check('publication-initial-read-only-'+kind,first.ok&&!first.mutated&&first.menuGameBrowsers?.length===1&&f.nativeReads===1&&
   f.keyCalls.length===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias);
  const publication=first.menuGamePublication,pending=['late','still-stopped','list-late'].includes(kind);
  if(pending||kind==='ready')check('publication-initial-projection-'+kind,publication?.pending===pending&&
   publication.displayStatus===(['ready','list-late'].includes(kind)?4:11)&&publication.runningListed===(kind!=='list-late'));
  else check('publication-no-unqualified-projection-'+kind,publication===undefined);
  if(!pending&&kind!=='ready')continue;
  // Model the single native pause before the existing button call. The actual
  // native wait/admission and budget are independently exercised by a probe.
  if(publication.pending&&kind==='late')overview.local_per_client_data.display_status=4;
  if(publication.pending&&kind==='list-late')ui.m_runningAppIDs=[f.proof.appid];
  const r=await strict(f),accepted=kind!=='still-stopped';
  check('publication-single-dispatch-'+kind,r.ok===accepted&&f.nativeReads===2&&f.keyCalls.length===Number(accepted)&&
   f.menu===0&&f.overlayMenu===2*Number(accepted)&&(!accepted?r.stage==='menu-game-display-status':r.keyDelivered));
 }
 for(const kind of ['missing-ready','partial-ready','missing-still','partial-still','partial-conflict','signed-conflict','list-unavailable','list-missing-ready','list-null-still','list-null-other-game','list-malformed','list-over-capacity','both-unpublished-ready']){
  const f=identityFixture(),{appid}=f.proof,ui=f.window.SteamUIStore,apps=f.window.appStore.m_mapApps,overview=apps.get(appid);
  f.overlay.MainRunningAppID=appid;f.overlay.MainRunningApp=overview;
  if(kind.startsWith('missing-')||kind==='both-unpublished-ready')apps.delete(appid);
  if(kind.startsWith('partial-'))delete overview.gameid;
  if(kind==='partial-conflict')overview.appid=appid+1;
  if(kind==='signed-conflict')apps.set(appid|0,{...overview});
  const listUnknown=['list-unavailable','list-missing-ready','list-null-still','list-null-other-game','both-unpublished-ready'].includes(kind);
  if(listUnknown)delete ui.m_runningAppIDs;
  if(kind.startsWith('list-null-'))ui.m_runningAppIDs=null;
  if(kind==='list-malformed')ui.m_runningAppIDs={0:appid,length:1};
  if(kind==='list-over-capacity')ui.m_runningAppIDs=Array(33).fill(appid);
  const first=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuGamePublicationHint:{appid,gameid64:f.proof.gameid64}});
  check('publication-cold-initial-read-only-'+kind,first.ok&&!first.mutated&&first.menuGameBrowsers?.length===1&&
   f.nativeReads===1&&f.keyCalls.length===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias);
  const state=kind.startsWith('missing-')||kind==='both-unpublished-ready'?'missing':kind.startsWith('partial-')&&kind!=='partial-conflict'?'partial':listUnknown?'complete':null;
  const sample=first.menuGamePublication;
  check('publication-cold-initial-projection-'+kind,state===null?sample===undefined:
   sample?.overviewState===state&&sample.displayStatus===(state==='complete'?4:null)&&
   sample.runningListed===(listUnknown?null:true)&&sample.pending===true);
  if(state===null)continue;
  const ready=kind.endsWith('-ready');
  if(ready){overview.gameid=f.proof.gameid64;apps.set(appid,overview);if(listUnknown)ui.m_runningAppIDs=[appid];}
  if(kind==='list-null-other-game')ui.m_runningAppIDs=[730];
  const r=await strict(f);
  check('publication-cold-final-same-owner-'+kind,r.ok===ready&&f.nativeReads===2&&f.keyCalls.length===Number(ready)&&
   f.menu===0&&f.overlayMenu===2*Number(ready)&&(ready?r.keyDelivered:!r.mutated&&!f.states.length&&!f.window.__ymccMenuGameAlias));
  if(listUnknown&&!ready)check('publication-cold-no-list-authority-'+kind,r.stage===
   (kind==='list-null-other-game'?'menu-game-running-app':'menu-game-running-list'));
 }
 for(const kind of ['same-store-map-published','signed-row-published','stale-composition','other-app-store','wrong-full-id','conflicting-row','stopped','late-replacement','missing-row','other-account']){
  const f=identityFixture({healthy:true}),{appid}=f.proof,store=f.window.appStore,oldMap=store.m_mapApps;
  const initial=oldMap.get(appid);
  initial.local_per_client_data.display_status=11;
  f.overlay.MainRunningAppID=appid;f.overlay.MainRunningApp=initial;
  const next={...initial,local_per_client_data:{display_status:kind==='stopped'?11:4}};
  if(kind==='wrong-full-id')next.gameid='730';
  if(kind==='signed-row-published')next.appid=appid|0;
  const replacement=new Map(kind==='missing-row'?[]:[[next.appid,next]]);
  if(kind==='conflicting-row')replacement.set(appid|0,{...next});
  f.onRead=()=>{
   if(kind==='other-app-store')f.window.appStore={m_mapApps:replacement};
   else store.m_mapApps=replacement;
   if(kind!=='stale-composition')f.overlay.MainRunningApp=next;
   if(kind==='other-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  };
  if(kind==='late-replacement'){
   const read=f.overlay.MenuStore.GetOpenSideMenu;
   f.overlay.MenuStore.GetOpenSideMenu=()=>{store.m_mapApps=new Map(replacement);return read();};
  }
  const r=await strict(f),accepted=kind==='same-store-map-published'||kind==='signed-row-published';
  const failure={
   'stale-composition':'menu-game-composition-owner','other-app-store':'menu-game-app-store','wrong-full-id':'menu-game-full-id',
   'conflicting-row':'menu-game-overview-alias','stopped':'menu-game-display-status','missing-row':'menu-game-full-id','other-account':'menu-game-account-binding'
  }[kind];
  check('publication-map-same-gesture-'+kind,r.ok===accepted&&f.nativeReads===1&&f.keyCalls.length===Number(accepted)&&
   f.menu===0&&f.overlayMenu===2*Number(accepted)&&!f.window.__ymccMenuGameAlias&&
   (accepted?r.keyDelivered&&r.menuTarget.routing.identity==='exact-gameid-confirmed'&&
    r.menuTarget.routing.overviewPublication==='same-store-map-confirmed':!r.mutated&&!r.keyDelivered&&f.states.length===0&&
    (failure?r.stage===failure:r.reason==='steam-menu-game-window-changed')));
 }
 for(const kind of ['ready','no-list','no-map','lost-registration','changed-account','expired','foreign-before','malformed-before','locked-before','existing-only']){
  const f=identityFixture({healthy:true}),{appid}=f.proof,store=f.window.appStore,ui=f.window.SteamUIStore;
  const map=store.m_mapApps,overview=map.get(appid);
  store.m_mapApps=undefined;
  ui.m_runningAppIDs=kind==='foreign-before'?[730]:kind==='malformed-before'?{}:undefined;
  if(kind==='locked-before')ui.GetShowingLockScreen=()=>true;
  f.overlay.MainRunningAppID=appid;f.overlay.MainRunningApp=overview;
  f.onRead=()=>{
   if(kind!=='no-map')store.m_mapApps=map;
   if(kind!=='no-list')ui.m_runningAppIDs=[appid];
   if(kind==='lost-registration')f.rows.length=0;
   if(kind==='changed-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
   if(kind==='expired')f.advance(3001);
  };
  const beforeKeyReads=['foreign-before','malformed-before','locked-before','existing-only'].includes(kind)?0:1;
  const r=await strict(f,undefined,kind==='existing-only'?{menuGameExistingReceiverOnly:true}:{});
  const accepted=kind==='ready';
  check('publication-map-and-list-original-read-'+kind,f.nativeReads===beforeKeyReads);
  check('publication-map-and-list-original-game-'+kind,r.ok===accepted&&f.keyCalls.length===Number(accepted)&&
   f.menu===0&&f.overlayMenu===2*Number(accepted)&&!f.window.__ymccMenuGameAlias&&
   (accepted?r.keyDelivered&&f.keyCalls[0]?.[0]==='overlay'&&r.menuTarget.routing.overviewPublication==='same-store-map-confirmed':
    !r.mutated&&!r.keyDelivered&&f.states.length===0));
 }
},'locked-foreground');
add('same exact game overview republished at button handoff keeps the original overlay only',async()=>{
 for(const kind of ['ready','row-replaced','still-stopped','no-list','foreign-app','duplicate','wrong-host',
  'receiver-row','receiver-map','receiver-stopped','receiver-foreign','receiver-detached','receiver-store',
  'receiver-list','receiver-expired','receiver-alias-conflict','receiver-account',
  'expired','late-expiry','changed-account','lookup-replaced','missing','stopped-again','list-lost',
  'list-replaced','list-edited','account-replaced','main-window','receiver-replaced','lock-screen','wrong-id','mismatched-owner']){
  const f=identityFixture({healthy:true}),{appid,hostPid}=f.proof,ui=f.window.SteamUIStore;
  const windows=ui.WindowStore,lookup=windows.GetInstanceForPID,map=f.window.appStore.m_mapApps;
  const original=map.get(appid);
  original.local_per_client_data.display_status=11;
  ui.m_runningAppIDs=[];
  f.overlay.MainRunningAppID=appid;f.overlay.MainRunningApp=original;
  let lookups=0,creations=0;
  windows.OnOverlayBrowserCreated=()=>{++creations;};
  windows.GetInstanceForPID=function(pid){
   if(pid!==hostPid)return lookup.call(this,pid);
   if(++lookups===1){
    const card=kind==='row-replaced'?{...original,local_per_client_data:{}}:original;
    card.local_per_client_data.display_status=kind==='still-stopped'?11:4;
    map.set(appid,card);f.overlay.MainRunningApp=card;
    ui.m_runningAppIDs=kind==='no-list'?[]:kind==='foreign-app'?[730]:kind==='duplicate'?[appid,appid|0]:[appid];
    if(kind==='expired')f.advance(3001);
    if(kind==='changed-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(kind==='lookup-replaced')windows.GetInstanceForPID=lookup;
    return undefined;
   }
   if(kind==='late-expiry')f.advance(3001);
   if(kind==='missing')return undefined;
   if(lookups===2&&kind.startsWith('receiver-')&&kind!=='receiver-replaced'){
    const next={...original,local_per_client_data:{display_status:kind==='receiver-stopped'?11:4}};
    if(kind==='receiver-foreign')next.gameid='730';
    const newer=new Map([[appid,next]]);
    if(kind==='receiver-store')f.window.appStore={m_mapApps:newer};
    else if(kind==='receiver-map')f.window.appStore.m_mapApps=newer;
    else map.set(appid,next);
    if(kind==='receiver-alias-conflict')map.set(appid|0,{...next,gameid:'730'});
    if(kind==='receiver-list')ui.m_runningAppIDs=[appid];
    if(kind==='receiver-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(kind==='receiver-expired')f.advance(3001);
    if(kind!=='receiver-detached')f.overlay.MainRunningApp=next;
   }
   if(kind==='wrong-host')f.overlay.params.browserInfo.m_unPID++;
   if(kind==='stopped-again')original.local_per_client_data.display_status=11;
   if(kind==='list-lost')ui.m_runningAppIDs=[];
   if(kind==='list-replaced')ui.m_runningAppIDs=[appid];
   if(kind==='list-edited')ui.m_runningAppIDs.push(730);
   if(kind==='account-replaced')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
   if(kind==='main-window')windows.GamepadUIMainWindowInstance=f.overlay;
   if(kind==='receiver-replaced'&&lookups>2)return {...f.overlay};
   if(kind==='lock-screen')ui.GetShowingLockScreen=()=>true;
   if(kind==='wrong-id')original.gameid='730';
   if(kind==='mismatched-owner')f.overlay.MainRunningApp={...original};
   return lookup.call(this,pid);
  };
  const r=await strict(f),accepted=['ready','row-replaced','receiver-row','receiver-map'].includes(kind);
  check('late-registered-receiver-after-running-'+kind,r.ok===accepted&&f.nativeReads===1&&
   !creations&&f.menu===0&&f.overlayMenu===2*Number(accepted)&&f.keyCalls.length===Number(accepted)&&
   (accepted?r.keyDelivered&&r.runtimeAccepted&&r.menuTarget.routing.receiverPublication==='same-registered-receiver-confirmed'&&
    !r.menuTarget.routing.overlayRepair:!r.mutated&&!r.keyDelivered&&!f.states.length));
  if(kind==='missing')check('missing-receiver-stops-after-one-recheck',lookups===2);
  if(['still-stopped','no-list','foreign-app','duplicate','expired','changed-account','lookup-replaced'].includes(kind))
   check('no-recheck-without-current-running-'+kind,lookups===1);
 }
 for(const kind of ['ready','null-ready','still-missing','empty','other-app','malformed','duplicate','accessor','other-account',
  'lookup-changed','no-window','different-host','expired','running-replaced','known-empty','known-other','known-malformed',
  'map-first-ready','map-first-list-still-missing','map-first-wrong-store','map-first-lock-screen',
  'commit-list-other-app-added','commit-list-target-removed','commit-list-duplicate','commit-list-accessor']){
  const f=identityFixture({healthy:true}),{appid,gameid64,hostPid}=f.proof,w=f.overlay,ui=f.window.SteamUIStore;
  const map=f.window.appStore.m_mapApps,overview=map.get(appid),windows=ui.WindowStore,lookup=windows.GetInstanceForPID;
  w.MainRunningAppID=appid;w.MainRunningApp=overview;
  if(kind==='known-empty')ui.m_runningAppIDs=[];
  else if(kind==='known-other')ui.m_runningAppIDs=[730];
  else if(kind==='known-malformed')ui.m_runningAppIDs={0:appid,length:1};
  else if(kind==='null-ready')ui.m_runningAppIDs=null;
  else delete ui.m_runningAppIDs;
  if(kind.startsWith('map-first-')){
   const store=f.window.appStore;
   delete store.m_mapApps;
   f.onRead=()=>{
    store.m_mapApps=map;
    if(kind==='map-first-wrong-store')f.window.appStore={m_mapApps:map};
    if(kind==='map-first-lock-screen')ui.GetShowingLockScreen=()=>true;
   };
  }
  let lookups=0,buttonReads=0,listChanges=0,accessorReads=0;
  const atCommit=kind.startsWith('commit-list-');
  if(atCommit){
   const button=w.OnQuickAccessButtonPressed;
   Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){++buttonReads;return button;}});
  }
  windows.GetInstanceForPID=function(pid){
   if(pid!==hostPid)return lookup.call(this,pid);
   if(++lookups===1){
    if(kind==='accessor')Object.defineProperty(ui,'m_runningAppIDs',{get:()=>[appid],configurable:true});
    else if(kind!=='still-missing'&&kind!=='map-first-list-still-missing')ui.m_runningAppIDs=kind==='empty'?[]:kind==='other-app'?[730]:
     kind==='malformed'?[appid,{}]:kind==='duplicate'?[appid,appid|0]:[appid];
    if(kind==='other-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(kind==='lookup-changed')windows.GetInstanceForPID=lookup;
    if(kind==='expired')f.advance(3001);
   }else if(kind==='running-replaced'&&lookups===2)ui.m_runningAppIDs=[appid];
   else if(atCommit&&buttonReads===3&&listChanges===0){
    // Mutate the actual array during the held-host check after the button getter.
    ++listChanges;
    const runs=ui.m_runningAppIDs;
    if(kind==='commit-list-target-removed')runs[0]=730;
    else if(kind==='commit-list-accessor')Object.defineProperty(runs,1,{get(){++accessorReads;return 730;}});
    else runs.push(kind==='commit-list-duplicate'?appid|0:730);
   }
   return kind==='no-window'?null:kind==='different-host'?f.main:lookup.call(this,pid);
  };
  const r=await strict(f),accepted=['ready','null-ready','map-first-ready','commit-list-other-app-added'].includes(kind);
  const expectedLookup=!kind.startsWith('known-')&&kind!=='map-first-wrong-store'&&kind!=='map-first-lock-screen';
  check('running-list-at-held-lookup-route-'+kind,f.nativeReads===1&&(lookups>0)===expectedLookup&&
   r.ok===accepted&&f.keyCalls.length===Number(accepted)&&f.menu===0&&f.overlayMenu===2*Number(accepted)&&
   (!atCommit||listChanges===1&&accessorReads===0)&&
   f.window.appStore.m_mapApps===map&&map.get(appid)===overview&&!f.window.__ymccMenuGameAlias);
  check('running-list-at-held-lookup-effect-'+kind,accepted?r.keyDelivered&&r.runtimeAccepted&&f.keyCalls[0]?.[0]==='overlay'&&
   r.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed'&&!r.menuTarget.routing.overlayRepair&&
   f.states.length===1&&f.states[0][0]===gameid64&&f.states[0][1]===2:
   !r.mutated&&!r.keyDelivered&&f.states.length===0);
 }
 for(const [pending,kind] of [['display','ready'],['full-id','ready'],['full-id','still-missing'],['full-id','wrong-id'],
  ['full-id','account-changed'],['full-id','lookup-changed'],['full-id','no-receiver'],['full-id','expired']]){
  const f=identityFixture({healthy:true}),{appid}=f.proof,w=f.overlay,store=f.window.appStore;
  const map=store.m_mapApps,overview=map.get(appid),windows=f.window.SteamUIStore.WindowStore;
  w.MainRunningAppID=appid;w.MainRunningApp=overview;
  if(pending==='display')overview.local_per_client_data.display_status=11;
  else delete overview.gameid;
  let lookups=0;
  const lookup=windows.GetInstanceForPID;
  windows.GetInstanceForPID=function(pid){
   if(pid!==f.proof.hostPid)return lookup.call(this,pid);
   if(++lookups===1){
    if(pending==='display')overview.local_per_client_data.display_status=4;
    else if(kind!=='still-missing')overview.gameid=kind==='wrong-id'?'730':f.proof.gameid64;
    if(kind==='account-changed')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(kind==='lookup-changed')windows.GetInstanceForPID=lookup;
    if(kind==='expired')f.advance(3001);
   }
   return kind==='no-receiver'?undefined:lookup.call(this,pid);
  };
  const r=await strict(f),ready=kind==='ready',label=pending+'-'+kind;
  check('in-place-overview-same-edge-'+label,r.ok===ready&&f.nativeReads===1&&lookups>=1&&
   f.keyCalls.length===Number(ready)&&f.overlayMenu===2*Number(ready)&&f.menu===0&&
   store.m_mapApps===map&&map.get(appid)===overview&&!f.window.__ymccMenuGameAlias);
  check('in-place-overview-same-owner-'+label,ready?r.keyDelivered&&r.runtimeAccepted&&
   r.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed'&&!r.menuTarget.routing.overlayRepair:
   !r.mutated&&!r.keyDelivered&&!f.states.length);
 }
 for(const phase of ['handoff','lookup'])for(const kind of ['same-map','new-map','unchanged','stale-composition','other-owner','other-account','other-gameid','duplicate','stopped','other-window','deadline']){
  const f=identityFixture({healthy:true}),{appid}=f.proof,w=f.overlay,store=f.window.appStore;
  const map=store.m_mapApps,prior=map.get(appid),before=w.OnQuickAccessButtonPressed;
  w.MainRunningAppID=appid;w.MainRunningApp=prior;
  const windows=f.window.SteamUIStore.WindowStore;
  let getterReads=0,lookupReads=0,publication=0;
  const publish=()=>{
    ++publication;
    if(kind==='unchanged')return;
    const next={...prior,local_per_client_data:{display_status:kind==='stopped'?11:4}};
    if(kind==='other-gameid')next.gameid='730';
    const replacement=new Map([[appid,next]]);
    if(kind==='duplicate')replacement.set(appid|0,{...next});
    if(kind==='same-map')map.set(appid,next);
    else if(kind==='other-owner')f.window.appStore={m_mapApps:replacement};
    else store.m_mapApps=replacement;
    if(kind!=='stale-composition')w.MainRunningApp=next;
    if(kind==='other-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
    if(kind==='other-window')windows.GetInstanceForPID=()=>f.main;
    if(kind==='deadline')f.advance(3001);
  };
  if(phase==='lookup'){
   const lookup=windows.GetInstanceForPID;
   windows.GetInstanceForPID=function(pid){
    if(pid===f.proof.hostPid&&++lookupReads===1)publish();
    return lookup.call(this,pid);
   };
  }
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
   if(phase==='handoff'&&++getterReads===1)queueMicrotask(publish);
   return before;
  }});
  const r=await strict(f),ok=['same-map','new-map','unchanged'].includes(kind);
  const label=phase==='handoff'?kind:phase+'-'+kind;
  const fresh=r.menuTarget?.routing;
  check('overview-button-handoff-once-'+label,publication===1&&f.nativeReads===1&&r.ok===ok&&
   f.keyCalls.length===Number(ok)&&f.menu===0&&f.overlayMenu===2*Number(ok)&&!f.window.__ymccMenuGameAlias);
  check('overview-button-handoff-receipt-'+label,ok?r.keyDelivered&&r.runtimeAccepted&&r.menuTarget.buttonDispatch==='returned'&&
   (fresh?.overviewHandoff==='same-store-receiver-confirmed')===(phase==='handoff'&&kind!=='unchanged')&&
   (fresh?.overviewReceiverLookup==='same-store-receiver-confirmed')===(phase==='lookup'&&kind!=='unchanged'):
   !r.keyDelivered&&!r.mutated&&f.states.length===0);
 }
 for(const profile of ['native','exact-shortcut','split-shortcut'])for(const field of ['appid','app_type']){
  for(const kind of ['publishes','still-empty','wrong-value','accessor','other-receiver','malformed']){
   const native=profile==='native',split=profile==='split-shortcut';
   const f=split?splitRegistrationGame():identityFixture({healthy:true,
    registration:native?{logical:730,full:'730',registered:'730',app:730}:undefined});
   const {appid}=f.proof,w=f.overlay,windows=f.window.SteamUIStore.WindowStore;
   const overview=f.window.appStore.m_mapApps.get(appid)||f.window.appStore.m_mapApps.get(appid|0);
   if(native)overview.app_type=0;
   const valid=overview[field],wrong=field==='appid'?appid+1:valid^0x40000000;
   w.MainRunningAppID=appid;w.MainRunningApp=overview;
   overview[field]=kind==='malformed'?String(valid):null;
   let lookups=0;
   const lookup=windows.GetInstanceForPID;
   windows.GetInstanceForPID=function(pid){
    if(pid===f.proof.hostPid&&++lookups===1){
     if(kind==='accessor')Object.defineProperty(overview,field,{get:()=>valid});
     else if(kind!=='still-empty')overview[field]=kind==='wrong-value'?wrong:valid;
     if(kind==='other-receiver')return f.main;
    }
    return lookup.call(this,pid);
   };
   const r=await strict(f),accepted=kind==='publishes',label=`${profile}-${field}-${kind}`;
   check('overview-identity-field-held-'+label,r.ok===accepted&&f.nativeReads===Number(kind!=='malformed')&&
    f.keyCalls.length===Number(accepted)&&f.menu===0&&f.overlayMenu===2*Number(accepted));
   check('overview-identity-field-proof-'+label,accepted?lookups>0&&r.keyDelivered&&r.runtimeAccepted&&
    r.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed':
    !r.keyDelivered&&!r.mutated&&!f.states.length&&!f.window.__ymccMenuGameAlias);
  }
 }
},'overview-button-handoff');
add('cold overview store can lag behind an exact running game',async()=>{
 for(const kind of ['missing-map-signed','missing-store','null-map','no-list','other-game','invalid-map','oversize-list','locked',
  'lock-unknown','account-replaced','account-changed','invalid-full-id','native-id','store-present-control',
  'native-no-list','native-other-game','native-conflicting-full-id','native-out-of-range','native-invalid-map','native-account-changed','native-locked',
  'no-list-rows','no-list-other-account','no-list-lock-unknown','no-list-invalid-full-id','missing-store-null-list',
  'native-no-list-type2-rows','no-list-rows-account-replaced','empty-running-rows']){
  const f=identityFixture(),ui=f.window.SteamUIStore,id=f.proof.appid;
  const store=f.window.appStore;
  if(!['no-list-rows','native-no-list-type2-rows','no-list-rows-account-replaced','empty-running-rows'].includes(kind))f.rows.length=0;
  if(kind==='missing-store'||kind==='missing-store-null-list')delete f.window.appStore;
  else if(kind==='null-map')store.m_mapApps=null;
  else if(kind==='invalid-map'||kind==='native-invalid-map')store.m_mapApps={};
  else if(kind==='store-present-control')store.m_mapApps.clear();
  else delete store.m_mapApps;
  if(kind==='missing-map-signed')ui.m_runningAppIDs=[id|0];
  if(kind.startsWith('no-list'))delete ui.m_runningAppIDs;
  if(kind==='empty-running-rows')ui.m_runningAppIDs=[];
  if(kind==='missing-store-null-list')ui.m_runningAppIDs=null;
  if(kind==='other-game')ui.m_runningAppIDs=[id&0xffffff];
  if(kind==='oversize-list')ui.m_runningAppIDs=Array(33).fill(id);
  const locked=kind==='locked'||kind==='native-locked';
  if(locked)ui.GetShowingLockScreen=()=>true;
  if(kind==='lock-unknown'||kind==='no-list-lock-unknown')delete ui.GetShowingLockScreen;
  if(['account-replaced','no-list-other-account','no-list-rows-account-replaced'].includes(kind))
   f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};};
  if(kind==='account-changed'||kind==='native-account-changed')f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid.GetAccountID=()=>43;};
  const native=kind.startsWith('native-');
  const appid=native?(kind==='native-out-of-range'?0x1000000:730):id;
  const gameid64=kind==='native-conflicting-full-id'?'731':native||kind.endsWith('invalid-full-id')?String(appid):f.proof.gameid64;
  if(native&&kind!=='native-no-list'&&kind!=='native-no-list-type2-rows')ui.m_runningAppIDs=[kind==='native-other-game'?731:appid];
  if(kind==='native-no-list'||kind==='native-no-list-type2-rows')delete ui.m_runningAppIDs;
  const out=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuGamePublicationHint:{appid,gameid64}});
  const running=['missing-map-signed','missing-store','null-map','store-present-control','native-id'].includes(kind);
  // This is only a visibility observation. Native still owns row/PID
  // attribution, including rejection of ambiguous or foreign receivers.
  const unpublished=['no-list','native-no-list','missing-store-null-list','no-list-rows','native-no-list-type2-rows'].includes(kind);
  const refused=locked||kind==='account-changed'||kind==='native-account-changed';
  check('running-before-overview-read-only-'+kind,out.ok===!refused&&!out.mutated&&f.nativeReads===Number(!locked)&&
   !f.keyCalls.length&&!f.states.length&&!f.window.__ymccMenuGameAlias&&f.menu===0&&f.overlayMenu===0&&
   (refused?out.reason==='steam-menu-game-read-unavailable'&&out.menuGameBrowsers===undefined&&out.observedAccount===undefined:
     out.menuGameBrowsers?.length===f.rows.length));
  const hint=out.menuGamePublication;
  const emptyWithRows=kind==='empty-running-rows';
  check('running-before-overview-hint-'+kind,running||unpublished||emptyWithRows?hint?.overviewState==='missing'&&hint.displayStatus===null&&
   hint.runningListed===(running?true:emptyWithRows?false:null)&&hint.pending===true&&
   hint.runningListEmpty===undefined&&hint.runningListEmptyWithBrowsers===(emptyWithRows?true:undefined):hint===undefined);
 }
 for(const kind of ['missing','partial','status-unpublished','status-malformed','known-stopped','other-game','browser-present','no-app-store','account-changed']){
  const f=identityFixture(),ui=f.window.SteamUIStore,{appid,gameid64}=f.proof,store=f.window.appStore;
  if(kind==='missing'||kind==='no-app-store')delete store.m_mapApps;
  else if(kind==='status-unpublished')delete store.m_mapApps.get(appid).local_per_client_data.display_status;
  else if(kind==='status-malformed')store.m_mapApps.get(appid).local_per_client_data.display_status='4';
  else if(kind==='known-stopped')store.m_mapApps.get(appid).local_per_client_data.display_status=11;
  else delete store.m_mapApps.get(appid).gameid;
  if(kind==='no-app-store')delete f.window.appStore;
  if(kind!=='browser-present')f.rows.length=0;
  ui.m_runningAppIDs=kind==='other-game'?[730]:[];
  if(kind==='account-changed')f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};};
  const out=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuGamePublicationHint:{appid,gameid64}}),sample=out.menuGamePublication;
  check('cold-empty-list-read-only-'+kind,out.ok&&!out.mutated&&f.nativeReads===1&&out.menuGameBrowsers?.length===f.rows.length&&
   !f.keyCalls.length&&!f.states.length&&!f.window.__ymccMenuGameAlias);
  check('cold-empty-list-timing-hint-'+kind,['missing','partial','status-unpublished'].includes(kind)?
   sample?.overviewState===(kind==='status-unpublished'?'complete':kind)&&sample.displayStatus===null&&sample.runningListed===false&&sample.runningListEmpty===true&&sample.pending===true:
   sample?.runningListEmpty===undefined);
 }
 for(const kind of ['missing','partial','status-unpublished','status-unpublished-no-list','known-stopped','other-running','account-replaced','bad-id']){
  const f=identityFixture(),ui=f.window.SteamUIStore,{appid,gameid64}=f.proof,store=f.window.appStore;
  if(kind==='missing')delete store.m_mapApps;
  else if(kind.startsWith('status-unpublished'))delete store.m_mapApps.get(appid).local_per_client_data;
  else if(kind==='known-stopped')store.m_mapApps.get(appid).local_per_client_data.display_status=11;
  else delete store.m_mapApps.get(appid).gameid;
  ui.m_runningAppIDs=kind==='other-running'?[730]:[];
  if(kind==='status-unpublished-no-list')delete ui.m_runningAppIDs;
  if(kind==='account-replaced')f.onRead=()=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};};
  const out=await f.fn({operation:'menu.inspect',menu:'quick-access',menuGameRead:true,
   menuGamePublicationHint:{appid,gameid64:kind==='bad-id'?String(appid):gameid64}}),sample=out.menuGamePublication;
  check('cold-empty-running-with-browsers-hint-'+kind,out.ok&&!out.mutated&&f.nativeReads===1&&
   f.rows.length>0&&out.menuGameBrowsers?.length===f.rows.length&&!f.keyCalls.length&&!f.states.length&&
   (['missing','partial','status-unpublished'].includes(kind)?sample?.overviewState===(kind==='status-unpublished'?'complete':kind)&&sample.displayStatus===null&&
    sample.runningListed===false&&sample.pending===true&&sample.runningListEmptyWithBrowsers===true&&
    sample.runningListEmpty===undefined:sample?.runningListEmptyWithBrowsers===undefined));
 }
},'overview-button-handoff');
add('same store can publish its missing map during the last held browser read',async()=>{
 for(const native of [true,false])for(const kind of ['ready','null-map-ready','still-missing','other-owner','other-gameid','stopped',
  'other-account','other-browser','no-running','empty-running','other-running','over-capacity','locked','locks-during-read','missing-owner']){
  const registration=native?{logical:730,full:'730',registered:'730',app:730}:undefined;
  const f=identityFixture({healthy:true,registration}),{appid}=f.proof,w=f.overlay,ui=f.window.SteamUIStore;
  const store=f.window.appStore,map=store.m_mapApps,prior=map.get(appid);
  if(native)prior.app_type=0;
  w.MainRunningAppID=appid;w.MainRunningApp=prior;
  if(kind==='null-map-ready')store.m_mapApps=null;
  else delete store.m_mapApps;
  if(kind==='missing-owner')delete f.window.appStore;
  if(kind==='no-running')delete ui.m_runningAppIDs;
  if(kind==='empty-running')ui.m_runningAppIDs=[];
  if(kind==='other-running')ui.m_runningAppIDs=[731];
  if(kind==='over-capacity')ui.m_runningAppIDs=Array(33).fill(appid);
  if(kind==='locked')ui.GetShowingLockScreen=()=>true;
  f.onRead=()=>{
   if(kind==='still-missing')return;
   const next={...prior,local_per_client_data:{display_status:kind==='stopped'?11:4}};
   if(kind==='other-gameid')next.gameid='731';
   const published=new Map([[appid,next]]);
   if(kind==='other-owner')f.window.appStore={m_mapApps:published};
   else store.m_mapApps=published;
   w.MainRunningApp=next;
   if(kind==='other-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
   if(kind==='other-browser')f.rows[0].nBrowserID++;
   if(kind==='locks-during-read')ui.GetShowingLockScreen=()=>true;
  };
  const r=await strict(f),ready=kind==='ready'||kind==='null-map-ready';
  const read=!['empty-running','other-running','over-capacity','locked','missing-owner'].includes(kind);
  check('final-missing-map-'+(native?'native-':'type2-')+kind,r.ok===ready&&f.nativeReads===Number(read)&&
   f.keyCalls.length===Number(ready)&&f.menu===0&&f.overlayMenu===2*Number(ready)&&!f.window.__ymccMenuGameAlias&&
   f.states.length===Number(ready)&&(!ready||f.states[0][0]===f.proof.gameid64&&f.states[0][1]===2)&&
   (ready?r.keyDelivered&&r.runtimeAccepted&&r.menuTarget.routing.overviewPublication==='same-store-map-confirmed':!r.keyDelivered&&!r.mutated));
 }
},'overview-button-handoff');
add('split game overview republished at button handoff keeps the original registered overlay only',async()=>{
 for(const [instance,{held}] of Object.entries(stalkerStartupProfiles)){
  const profile={originalAppId:held.appid,originalGameId64:held.gameid64,
   registeredAppId:held.registeredAppid,registeredGameId64:held.registeredGameid64};
  for(const kind of ['ready','alias-live','not-listed','missing-list','known-empty','missing-row','duplicate-row',
   'other-browser','lookup-changed','expired','map-first-ready','map-first-alias-live','map-first-known-empty',
   'commit-list-duplicate']){
   const f=splitRegistrationGame(profile),w=f.overlay,ui=f.window.SteamUIStore,windows=ui.WindowStore;
   const overview=f.window.appStore.m_mapApps.get(held.appid|0),info=w.params.browserInfo;
   Object.assign(f.proof,held);
   Object.assign(info,{m_unPID:held.hostPid,m_nBrowserID:held.browserId});
   Object.assign(f.rows[0],{unPID:held.hostPid,nBrowserID:held.browserId});
   w.MainRunningAppID=held.appid|0;w.MainRunningApp=overview;
   ui.m_runningAppIDs=kind==='known-empty'?[]:undefined;
   if(kind.startsWith('map-first-')){
    const store=f.window.appStore,map=store.m_mapApps;
    store.m_mapApps=null;
    f.onRead=()=>{
     store.m_mapApps=map;
     if(kind==='map-first-known-empty')ui.m_runningAppIDs=[];
    };
   }
   if(kind==='missing-row')f.rows.length=0;
   if(kind==='duplicate-row')f.rows.push({...f.rows[0],unPID:held.hostPid+1,nBrowserID:held.browserId+1});
   if(kind==='other-browser')f.rows[0].nBrowserID++;
   let lookups=0,aliasDuringLookup=false,buttonReads=0,listChanges=0;
   if(kind==='commit-list-duplicate'){
    const button=w.OnQuickAccessButtonPressed;
    Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){++buttonReads;return button;}});
   }
   const originalLookup=pid=>pid===held.hostPid?w:null;
   windows.GetInstanceForPID=pid=>{
    if(pid===held.hostPid&&++lookups===1){
     aliasDuringLookup=!!f.window.__ymccMenuGameAlias;
     if(kind!=='missing-list')ui.m_runningAppIDs=kind==='alias-live'||kind==='map-first-alias-live'?[held.appid|0,held.registeredAppid]:
      kind==='not-listed'?[730]:[held.appid|0];
     if(kind==='lookup-changed')windows.GetInstanceForPID=originalLookup;
     if(kind==='expired')f.advance(3001);
    }
    if(pid===held.hostPid&&kind==='commit-list-duplicate'&&buttonReads===3&&listChanges===0){
     ++listChanges;
     ui.m_runningAppIDs.push(held.appid);
    }
    return originalLookup(pid);
   };
   const r=await strict(f),ok=kind==='ready'||kind==='map-first-ready',label=instance+'-'+kind;
   const expectedLookup=!['known-empty','missing-row','duplicate-row','other-browser','map-first-known-empty'].includes(kind);
   check('split-running-list-held-lookup-'+label,f.nativeReads===1&&(lookups>0)===expectedLookup&&
    (kind!=='commit-list-duplicate'||listChanges===1)&&
    !aliasDuringLookup&&r.ok===ok&&f.keyCalls.length===Number(ok)&&f.menu===0&&f.overlayMenu===2*Number(ok));
   const alias=f.window.__ymccMenuGameAlias;
   check('split-running-list-held-effect-'+label,ok?r.keyDelivered&&r.runtimeAccepted&&f.keyCalls[0]?.[0]==='overlay'&&
    r.menuTarget.routing.identity==='native-registration-alias'&&r.menuTarget.routing.overviewReceiverLookup==='same-store-receiver-confirmed'&&
    alias?.window===w&&alias?.current(true)&&f.states.length===2&&f.states[0][0]===held.gameid64&&f.states[0][1]===2&&
    f.states[1][0]===held.registeredGameid64&&f.states[1][1]===2:
    (!r.mutated||kind==='commit-list-duplicate')&&!r.keyDelivered&&!alias&&f.states.length===0);
  }
 }
 const held=stalkerStartupProfiles.second.held;
 const profile={originalAppId:held.appid,originalGameId64:held.gameid64,registeredAppId:held.registeredAppid,registeredGameId64:held.registeredGameid64};
 for(const phase of ['handoff','lookup'])for(const kind of ['same-map','new-map','unchanged','stale-composition','other-owner','unchanged-other-account','other-gameid','duplicate','stopped','other-window','other-registration','contested-base','deadline','late-replacement']){
  if(phase==='lookup'&&kind==='late-replacement')continue;
  const f=splitRegistrationGame(profile),{appid,registeredAppid,registeredGameid64}=f.proof,w=f.overlay,store=f.window.appStore;
  const map=store.m_mapApps,prior=map.get(appid|0),handler=w.OnQuickAccessButtonPressed;
  Object.assign(f.proof,held);
  f.rows[0].unPID=held.hostPid;f.rows[0].nBrowserID=held.browserId;
  const info=w.params.browserInfo;info.m_unPID=held.hostPid;info.m_nBrowserID=held.browserId;
  const cached=f.window.overlayStore.m_mapBrowserInfo;
  for(const row of cached.values()){row.m_unPID=held.hostPid;row.m_nBrowserID=held.browserId;}
  const windows=f.window.SteamUIStore.WindowStore;
  windows.GetInstanceForPID=pid=>pid===held.hostPid?w:null;
  w.MainRunningAppID=appid|0;w.MainRunningApp=prior;
  const next={...prior,local_per_client_data:{display_status:kind==='stopped'?11:4}};
  if(kind==='other-gameid')next.gameid=registeredGameid64;
  const replacement=new Map([[appid|0,next]]);
  if(kind==='duplicate')replacement.set(appid,{...next});
  let getterReads=0,lookupReads=0,publications=0,aliasDuringPublication=false;
  const publish=()=>{
    ++publications;aliasDuringPublication=!!f.window.__ymccMenuGameAlias;
    if(kind==='unchanged')return;
    if(kind==='unchanged-other-account'){
     f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};return;
    }
    if(kind==='same-map')map.set(appid|0,next);
    else if(kind==='other-owner')f.window.appStore={m_mapApps:replacement};
    else store.m_mapApps=replacement;
    if(kind!=='stale-composition')w.MainRunningApp=next;
    if(kind==='other-window')windows.GetInstanceForPID=()=>f.main;
    if(kind==='other-registration')info.m_nBrowserID++;
    if(kind==='contested-base')f.window.SteamUIStore.m_runningAppIDs.push(registeredAppid);
    if(kind==='deadline')f.advance(3001);
  };
  if(phase==='lookup'){
   const lookup=windows.GetInstanceForPID;
   windows.GetInstanceForPID=function(pid){
    if(pid===f.proof.hostPid&&++lookupReads===1)publish();
    return lookup.call(this,pid);
   };
  }
  Object.defineProperty(w,'OnQuickAccessButtonPressed',{get(){
   if(++getterReads===1&&phase==='handoff')queueMicrotask(publish);
   if(kind==='late-replacement'&&getterReads===3)store.m_mapApps=new Map(replacement);
   return handler;
  }});
  const r=await strict(f),ok=['same-map','new-map','unchanged'].includes(kind);
  const label=phase==='handoff'?kind:phase+'-'+kind;
  const fresh=r.menuTarget?.routing;
  check('split-overview-handoff-once-'+label,publications===1&&f.nativeReads===1&&r.ok===ok&&
   f.keyCalls.length===Number(ok)&&f.menu===0&&f.overlayMenu===2*Number(ok));
  check('split-overview-handoff-alias-after-publication-'+label,!aliasDuringPublication);
  const alias=f.window.__ymccMenuGameAlias;
  const statePair=(offset,state)=>f.states[offset]?.[0]===held.gameid64&&f.states[offset][1]===state&&
   f.states[offset+1]?.[0]===registeredGameid64&&f.states[offset+1][1]===state;
  check('split-overview-handoff-receipt-'+label,ok?r.keyDelivered&&r.runtimeAccepted&&r.menuTarget.buttonDispatch==='returned'&&
   r.menuTarget.routing.identity==='native-registration-alias'&&alias?.window===w&&alias?.current(true)&&
   f.states.length===2&&statePair(0,2)&&
   (fresh?.overviewHandoff==='same-store-receiver-confirmed')===(phase==='handoff'&&kind!=='unchanged')&&
   (fresh?.overviewReceiverLookup==='same-store-receiver-confirmed')===(phase==='lookup'&&kind!=='unchanged'):
   !r.keyDelivered&&!alias&&f.states.length===0&&(kind==='late-replacement'||!r.mutated));
  if(ok){
   const closed=await strict(f);
   check('split-overview-handoff-close-'+label,closed.ok&&closed.keyDelivered&&closed.runtimeAccepted&&f.nativeReads===2&&
    f.keyCalls.length===2&&f.menu===0&&f.overlayMenu===0&&f.states.length===4&&statePair(2,0)&&!f.window.__ymccMenuGameAlias);
  }
 }
},'overview-button-handoff');
add('Win5 QAM open does not prove native focus; unrelated React state does not block its verified callback',async()=>{
 for(const variant of ['plain','sparse-state','accessor-slot']){
  let reads=0;
  const f=popupActivation({nativeFocusData:true,afterKey:f=>{
   const ye=f.popupNativeData.ye;
   if(variant==='sparse-state')ye.memoizedState={memoizedState:[,'unrelated'],next:ye.memoizedState};
   if(variant==='accessor-slot'){
    const value=['unused','unrelated'];Object.defineProperty(value,'0',{get(){++reads;return 'unused'}});
    ye.memoizedState={memoizedState:value,next:ye.memoizedState};
   }
  }});
  const r=await strict(f);
  const initial=r.menuTarget?.windowFocus?.menuTreeActivation;
  check('win5-held-popup-'+variant,r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.keyCalls.length===1&&initial?.status==='pending-browser-task');
  const follow=await f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:initial.ticket});
  const n=follow.menuPopupActivation.nativeFocusObservation;
  check('win5-focus-evidence-'+variant,follow.ok&&f.keyCalls.length===1&&f.menu===0&&n.physicalInputProven===false&&
    n.nativeFocus.nativeInputAcceptance==='UNKNOWN'&&n.nativeFocus.calls===Number(variant!=='accessor-slot')&&reads===0);
  if(variant==='accessor-slot')check('win5-exact-unconfirmed-stage',n.status==='source-unconfirmed'&&n.proofStage==='current-qam-hook'&&n.readFault==='accessor-slot');
 }
 for(const variant of ['logical-browser-app','legacy','owner-replaced']){
  const f=popupActivation({nativeFocusData:true,model:{logicalBrowserApp:true,signed:true}});
  const r=await (variant==='legacy'?f.send():strict(f));
  const a=r.menuTarget?.windowFocus?.menuTreeActivation,ticket=a?.ticket;
  const expected=variant!=='legacy';
  check('win5-logical-registration-held-popup-'+variant,r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.keyCalls.length===1&&
   f.overlayMenu===2&&f.menu===0&&(typeof ticket==='string')===expected&&f.popupActivation.calls.length===0);
  if(!expected)continue;
  if(variant==='owner-replaced')f.overlay.BrowserWindow={...f.overlay.BrowserWindow};
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const follow=await observe(),p=follow.menuPopupActivation,accepted=variant==='logical-browser-app';
  check('win5-logical-registration-same-popup-only-'+variant,follow.ok&&p.callbackSubmitted===accepted&&
   p.physicalInputProven===false&&f.popupActivation.calls.length===Number(accepted)&&f.keyCalls.length===1);
  if(accepted)check('win5-logical-registration-original-focus',p.nativeFocusObservation.nativeFocus.calls===1&&
   p.nativeFocusObservation.nativeFocus.nativeInputAcceptance==='UNKNOWN');
  const second=await observe();
  check('win5-logical-registration-not-replayed-'+variant,second.menuPopupActivation.reason==='popup-ticket-not-current'&&f.keyCalls.length===1);
 }
},'locked-foreground');
add('proven game QAM rejects reborrowed tickets and changed identities without retry',async()=>{
 for(const variant of ['no-original','no-proof','game-birth','host-birth','steam-birth','browser','new-receiver','recorder-replaced']){
  const {f,send,ticket}=provenFollowup();
  if(variant!=='no-original')assert((await send('menu.button')).ok);
  const rows=f.rows[0],info=f.overlay.params.browserInfo,windows=f.window.SteamUIStore.WindowStore;
  let proof={...f.proof};
  if(variant==='no-proof')proof=undefined;
  if(variant==='game-birth')proof.gameCreated='10';
  if(variant==='host-birth')proof.hostCreated='10';
  if(variant==='steam-birth')proof.steamCreated='10';
  if(variant==='browser')rows.nBrowserID=info.m_nBrowserID=proof.browserId=proof.browserId+1;
  if(variant==='new-receiver'){
   const replacement={...f.overlay};
   windows.GetInstanceForPID=()=>replacement;
  }
  if(variant==='recorder-replaced')f.window.__ymccQamFollowup.dispose();
  f.advance(750);
  const retry=await f.fn({operation:'menu.qam.retry',menu:'quick-access',menuGame:proof,qamFollowup:ticket});
  check('proof-no-replay-'+variant,retry.ok&&!retry.mutated&&retry.qamRecovery?.status==='context-changed'&&
   f.keyCalls.length===(variant==='no-original'?0:1)&&f.menu===0&&f.overlayMenu===0);
 }
},'proven-followup');
add('global B real Ensure sends B then selected A once',async()=>{
 const f=model(),r=await f.send();base(f,r);
 check('real-ensure-original-native-B',originalCalls(f).length===1&&originalCalls(f)[0].queue[0]===730&&originalCalls(f)[0].windowID===0xdef);
 check('before-mirrored-overlay-A-is-insufficient',f.states.some(x=>x[0]===f.proof.registeredGameid64&&x[1]===2));
 supplement(f,r);
},'stale-global');
add('late BrowserWindow real Ensure skips native but commits cache',async()=>{
 const f=model({late:true,globalA:true}),r=await f.send();base(f,r);
 check('late-browser-official-zero-native-cache-two',originalCalls(f).length===0&&f.ensureCache.eCompositionMode===2&&f.ensureCache.appidCompositionQueue[0]===f.composition.A);
 supplement(f,r);
},'late-browser');
add('cached B tuple suppresses original native but selected A is submitted once',async()=>{const f=model({cache:true}),r=await f.send();check('cache-B-original-no-call',originalCalls(f).length===0);supplement(f,r)});
add('healthy A real Ensure native one and no duplicate',async()=>{const f=model({globalA:true}),r=await f.send();base(f,r);check('healthy-A-one-original-zero-extra',r.ok&&originalCalls(f).length===1&&extra(f).length===0)});
add('healthy cached A performs zero native calls',async()=>{const f=model({globalA:true,cache:true}),r=await f.send();base(f,r);check('healthy-cache-A-zero-native',r.ok&&f.composition.native.length===0)});
add('signed running ID uses exact signed focused-window map key',async()=>{const f=model({signed:true}),r=await f.send();supplement(f,r);check('signed-queue-and-lookup-preserved',extra(f)[0].queue[0]<0&&f.composition.sourceA<0)});
add('shortcut override takes precedence over logical and registered IDs',async()=>{const f=model({signed:true,override:480}),r=await f.send();supplement(f,r);check('override-used',extra(f)[0].queue[0]===480)});
add('legacy menu.toggle uses same original receiver and supplement',async()=>{const f=model(),r=await f.send('menu.toggle');supplement(f,r)});
add('foreign browserInfo after original Ensure prevents supplement',async()=>{const f=model({afterEnsure:f=>{f.composition.browser.browserInfo={...f.composition.info}}}),r=await f.send();base(f,r);check('foreign-info-zero-extra',extra(f).length===0)});
add('non-null browser replacement after original Ensure is refused',async()=>{const f=model({afterEnsure:f=>{f.overlay.BrowserWindow={browserInfo:f.composition.info,SteamClient:{Window:f.composition.api}}}}),r=await f.send();base(f,r);check('new-browser-zero-extra',extra(f).length===0)});
add('account owner revoked after original Ensure preserves one key and no supplement',async()=>{const f=model({afterEnsure:f=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43}}}),r=await f.send();base(f,r);check('account-revoked-no-extra',!r.ok&&extra(f).length===0)});
add('alias native API owner replaced after original Ensure is preserved',async()=>{let foreign;const f=model({afterEnsure:f=>{foreign=function(){};f.client.Overlay.SetOverlayState=foreign}}),r=await f.send();base(f,r);check('foreign-api-owner-preserved',extra(f).length===0&&f.client.Overlay.SetOverlayState===foreign)});
add('unqualified focused-window method is rejected',async()=>{const f=model({afterEnsure:f=>{f.windows.GetAppFocusedWindowID=function unknown(){return 0xabc}}}),r=await f.send();base(f,r);check('unknown-profile-zero-extra',extra(f).length===0&&r.menuTarget.composition?.status==='composition-window-lookup-unqualified')});
add('keyboard requested composition is not overlaid',async()=>{const f=model({keyboard:true}),r=await f.send();base(f,r);check('keyboard-zero-extra',extra(f).length===0&&f.ensureCache.eCompositionMode===4)});
add('inspect does not call original key or supplement',async()=>{const f=model(),cache=plain(f.composition.cs.m_eLastPushedToWebHelperCompositionState),r=await f.send('menu.inspect');check('inspect-read-only-native-and-key',r.ok&&f.keyCalls.length===0&&f.composition.native.length===0&&JSON.stringify(cache)===JSON.stringify(f.composition.cs.m_eLastPushedToWebHelperCompositionState))});
add('close keeps original hidden composition without supplement',async()=>{const f=model({close:true}),r=await f.send();base(f,r);check('close-zero-extra',r.ok&&f.overlayMenu===0&&extra(f).length===0)});
add('no-op key does not submit composition',async()=>{const f=model({noop:true}),r=await f.send();base(f,r);check('noop-zero-extra',r.ok&&r.runtimeAccepted===false&&extra(f).length===0)});
add('throwing supplementary native API is uncertain once without cache commit',async()=>{const f=model({throwSupplement:true}),r=await f.send();supplement(f,r);check('throw-once-uncertain',r.menuTarget.composition.status==='per-browser-composition-uncertain'&&extra(f).length===1)});
add('promise native API remains uncertain and is not replayed',async()=>{
 if(promiseVariant==='rejected'){
  const unhandled=[],onUnhandled=reason=>unhandled.push(String(reason));process.on('unhandledRejection',onUnhandled);
  try{
   const f=model({promiseSupplement:true,rejectPromiseSupplement:true}),r=await f.send();supplement(f,r);
   check('promise-uncertain',r.menuTarget.composition.status==='per-browser-composition-uncertain'&&extra(f).length===1);
   await new Promise(resolve=>setImmediate(()=>setImmediate(resolve)));
   check('native-rejection-isolated',unhandled.length===0);
   check('rejected-native-key-not-replayed',f.keyCalls.length===1&&extra(f).length===1);
  }finally{process.removeListener('unhandledRejection',onUnhandled);}
  return;
 }
const f=model({promiseSupplement:true}),r=await f.send();supplement(f,r);check('promise-uncertain',r.menuTarget.composition.status==='per-browser-composition-uncertain'&&extra(f).length===1)});
add('ambiguous signed and unsigned running representations refuse supplement',async()=>{const f=model({afterEnsure:f=>{f.ui.m_runningAppIDs.push(f.composition.A|0)}}),r=await f.send();base(f,r);check('ambiguous-running-zero-extra',extra(f).length===0)});
add('unknown focused window ID refuses supplement',async()=>{const f=model({afterEnsure:f=>{f.windows.m_mapAppWindows.set(f.composition.sourceA,{focusedWindowID:-1})}}),r=await f.send();base(f,r);check('invalid-focused-window-zero-extra',extra(f).length===0)});
add('foreign composition store owner refuses supplement',async()=>{const f=model({afterEnsure:f=>{f.composition.cs.m_Instance={foreign:true}}}),r=await f.send();base(f,r);check('foreign-cs-zero-extra',extra(f).length===0)});
add('new native Window API during original focused-window read is preserved',async()=>{
 let replacement;const f=model({afterEnsure:f=>{const map=f.windows.m_mapAppWindows;map.get=function(id){if(id===f.composition.sourceA){replacement={SetComposition(){throw Error('foreign-api-must-not-run')}};f.composition.browser.SteamClient.Window=replacement;}return Map.prototype.get.call(this,id)};}}),r=await f.send();
 base(f,r);check('new-native-window-api-no-submit',extra(f).length===0&&f.composition.browser.SteamClient.Window===replacement&&r.menuTarget.composition?.nativeRequestSubmitted===false);
},'native-owner');
add('new native SetComposition method during original focused-window read is preserved',async()=>{
 let replacement;const f=model({afterEnsure:f=>{const map=f.windows.m_mapAppWindows;map.get=function(id){if(id===f.composition.sourceA){replacement=function(){throw Error('foreign-set-must-not-run')};f.composition.api.SetComposition=replacement;}return Map.prototype.get.call(this,id)};}}),r=await f.send();
 base(f,r);check('new-native-set-no-submit',extra(f).length===0&&f.composition.api.SetComposition===replacement&&r.menuTarget.composition?.nativeRequestSubmitted===false);
},'native-owner');


// Guide adds only a new control leaf for the original Home receiver. The
// existing QAM model/cases above remain byte-for-byte unchanged.
function guideModel(options={}){
 const f=model(options),w=f.overlay,{cs,api,native}=f.composition;
 const originalHome=w.OnHomeButtonPressed;let phase='outside-key';
 api.SetComposition=function(mode,queue,windowID){native.push({phase,self:this,mode,queue:plain(queue),windowID});};
 w.OnHomeButtonPressed=function(){
  originalHome.call(this);
  f.composition.setDesired(f.overlayMenu?2:0);phase='original-ensure';
  cs.EnsureCorrectComposition();f.ensureCache=plain(cs.m_eLastPushedToWebHelperCompositionState);
  f.ensureCacheObject=cs.m_eLastPushedToWebHelperCompositionState;f.ensureQueueObject=f.ensureCacheObject.appidCompositionQueue;
  phase='after-ensure';
 };
 f.send=()=>f.fn({operation:'menu.button',menu:'main',menuGame:f.proof});
 return f;
}
add('Guide original Home key corrects global B native queue to selected A once',async()=>{
 const f=guideModel(),r=await f.send();base(f,r);
 check('Guide-original-Home-leaf-exactly-once',f.keyCalls.length===1&&f.keyCalls[0][0]==='overlay'&&f.keyCalls[0][1]==='OnHomeButtonPressed');
 check('Guide-real-Ensure-B-first',originalCalls(f).length===1&&originalCalls(f)[0].queue[0]===730&&originalCalls(f)[0].windowID===0xdef);
 const calls=extra(f);check('Guide-selected-A-tuple-once',calls.length===1&&calls[0].mode===2&&JSON.stringify(calls[0].queue)===JSON.stringify([f.composition.overview.appid,769])&&calls[0].windowID===0xabc);
 check('Guide-main-open-not-QAM',r.ok&&r.keyDelivered&&r.runtimeAccepted&&r.menu===1&&f.overlayMenu===1&&r.before===0);
 check('Guide-native-submit-receipt',r.menuTarget.composition?.nativeRequestSubmitted===true);
 check('Guide-registered-short-never-forced',calls[0].queue[0]!==f.proof.registeredAppid);
},'guide');
add('Guide healthy A real Ensure sends once with no supplement',async()=>{
 const f=guideModel({globalA:true}),r=await f.send();base(f,r);
 check('Guide-healthy-original-Home-leaf',f.keyCalls.length===1&&f.keyCalls[0][1]==='OnHomeButtonPressed'&&f.overlayMenu===1&&r.menu===1);
 check('Guide-healthy-real-Ensure-one-A',originalCalls(f).length===1&&originalCalls(f)[0].mode===2&&originalCalls(f)[0].queue[0]===f.composition.overview.appid&&originalCalls(f)[0].windowID===0xabc);
 check('Guide-healthy-zero-supplement',extra(f).length===0&&f.composition.native.length===1&&r.menuTarget.composition?.nativeRequestSubmitted===false);
 check('Guide-healthy-runtime-opened',r.ok&&r.keyDelivered&&r.runtimeAccepted);
},'guide');

add('post-key Window API replacement is not adopted',async()=>{
 let replacement;const f=model({afterEnsure:f=>{
  replacement={SetComposition(mode,queue,windowID){f.composition.native.push({phase:'after-ensure',self:this,mode,queue:plain(queue),windowID});}};
  f.composition.browser.SteamClient.Window=replacement;
 }}),r=await f.send();
 check('post-key-native-owner-replacement-not-submitted',extra(f).length===0&&r.menuTarget.composition?.nativeRequestSubmitted===false);
 base(f,r);check('post-key-Window-owner-preserved',f.composition.browser.SteamClient.Window===replacement&&r.ok&&r.keyDelivered);
},'owner-successor');
add('post-key SetComposition replacement is not adopted',async()=>{
 let replacement;const f=model({afterEnsure:f=>{
  replacement=function(mode,queue,windowID){f.composition.native.push({phase:'after-ensure',self:this,mode,queue:plain(queue),windowID});};
  f.composition.api.SetComposition=replacement;
 }}),r=await f.send();
 check('post-key-native-owner-replacement-not-submitted',extra(f).length===0&&r.menuTarget.composition?.nativeRequestSubmitted===false);
 base(f,r);check('post-key-method-owner-preserved',f.composition.api.SetComposition===replacement&&r.ok&&r.keyDelivered);
},'owner-successor');
add('post-key SteamClient replacement preserving Window API is not adopted',async()=>{
 let replacement;const f=model({afterEnsure:f=>{replacement={Window:f.composition.api};f.composition.browser.SteamClient=replacement;}}),r=await f.send();
 check('post-key-native-owner-replacement-not-submitted',extra(f).length===0&&r.menuTarget.composition?.nativeRequestSubmitted===false);
 base(f,r);check('post-key-client-owner-preserved',f.composition.browser.SteamClient===replacement&&replacement.Window===f.composition.api&&r.ok&&r.keyDelivered);
},'owner-successor');

function changeAtFinalFocus(f,change){
 const map=f.windows.m_mapAppWindows;let reads=0;
 map.get=function(id){const value=Map.prototype.get.call(this,id);if(id===f.composition.sourceA&&++reads===2){change(f);f.reviewMutatedCache=plain(f.composition.cs.m_eLastPushedToWebHelperCompositionState);}return value;};
}
for(const [label,change]of [
 ['queue element',f=>{f.composition.cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue[0]=999;}],
 ['queue length',f=>{f.composition.cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue.push(480);}],
 ['cache windowID',f=>{f.composition.cs.m_eLastPushedToWebHelperCompositionState.windowID=0x123;}],
 ['overview AppID',f=>{f.composition.overview.appid=999;}],
 ['cache mode',f=>{f.composition.cs.m_eLastPushedToWebHelperCompositionState.eCompositionMode=4;}],
])add('final focused-window read changes '+label+' in place',async()=>{
 const f=model({afterEnsure:f=>changeAtFinalFocus(f,change)}),r=await f.send();
 check('final-composition-observation-change-rejects-native-submit',extra(f).length===0&&r.menuTarget?.composition?.nativeRequestSubmitted!==true);
 check('final-change-original-key-once',f.keyCalls.length===1);
 check('final-change-cache-owner-preserved',f.composition.cs.m_eLastPushedToWebHelperCompositionState===f.ensureCacheObject);
 check('final-change-cache-values-not-rewritten',JSON.stringify(f.composition.cs.m_eLastPushedToWebHelperCompositionState)===JSON.stringify(f.reviewMutatedCache));
},'review-final');
add('bounded cachedComposition traces original B cache and action scope',async()=>{
 const f=model(),r=await f.send();supplement(f,r);
 const result=r.menuTarget.composition,cached=result.cachedComposition;
 check('action-record-declares-native-action-scope',result.scope==='same-key-per-browser-composition'&&result.diagnosticOnly===false&&result.nativeRequestSubmitted===true);
 check('action-record-does-not-grant-input',result.inputCapabilityGranted===false&&result.physicalInputProven===false);
 check('cached-diagnostic-reports-original-B-tuple',cached.diagnosticOnly===true&&cached.mode===2&&cached.windowID===0xdef&&JSON.stringify(cached.queue)===JSON.stringify([730,769])&&cached.maxQueueLength===16&&cached.snapshot==='before-supplement');
 cached.queue[0]=123;check('cached-diagnostic-is-independent-copy',f.composition.cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue[0]===730);
},'review-final');
add('unsafe cached queue is not exported or used for native authority',async()=>{
 const f=model({afterEnsure:f=>{f.composition.cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue[0]={unsafeReviewMarker:'must-not-export'};}}),r=await f.send();
 check('unsafe-cached-values-no-submit',extra(f).length===0&&r.menuTarget.composition.nativeRequestSubmitted===false);
 check('unsafe-cached-values-bounded-diagnostic',r.menuTarget.composition.cachedComposition.queue===null&&!JSON.stringify(r.menuTarget.composition).includes('must-not-export'));
 check('unsafe-cached-values-original-key-once',f.keyCalls.length===1);
},'review-final');
add('current menu own-data focus cache records both sides without native work',async()=>{

 const f=model({globalA:true,cache:true,afterEnsure:f=>{f.ui.m_mainInstanceUIMode=2;Object.assign(f.window.FocusedAppWindowStore,{m_unFocusedAppID:769,m_nFocusedWindowID:34})}});

 Object.assign(f.window.FocusedAppWindowStore,{m_unFocusedAppID:f.proof.appid|0,m_nFocusedWindowID:17});

 const r=await f.send();base(f,r);const c=r.menuTarget.inputContext;
 check('focus-cache-required-fields',typeof c.before.steamFocusCache==='object'&&typeof c.after.steamFocusCache==='object');
 check('focus-cache-before-main-mode',c.before.steamFocusCache.mainInstanceUIMode===4);

 check('focus-cache-after-main-mode',c.after.steamFocusCache.mainInstanceUIMode===2);

 check('focus-cache-exact-signed-appid',c.before.steamFocusCache.focusedAppid===(f.proof.appid|0)&&c.before.steamFocusCache.focusedAppidUnsigned===f.proof.appid);

 check('focus-cache-fresh-after-key',c.after.steamFocusCache.focusedAppid===769&&c.before.steamFocusCache.focusedWindowID===17&&c.after.steamFocusCache.focusedWindowID===34);

 check('focus-cache-no-input-authority',c.after.steamFocusCache.diagnosticOnly===true&&c.after.steamFocusCache.cacheFreshnessKnown===false&&c.after.steamFocusCache.activationCallbackDelivery==='UNKNOWN'&&c.after.steamFocusCache.inputCapabilityGranted===false);

 check('focus-cache-healthy-native-zero-key-once',f.composition.native.length===0&&f.keyCalls.length===1&&f.forced.length===0);

},'focus-diagnostic');

add('current menu cache accessors are not invoked or used as authority',async()=>{

 const f=model({globalA:true,cache:true});let getters=0;

 Object.defineProperty(f.ui,'m_mainInstanceUIMode',{get(){++getters;throw Error('diagnostic getter must not run')},configurable:true});

 for(const key of ['m_unFocusedAppID','m_nFocusedWindowID'])Object.defineProperty(f.window.FocusedAppWindowStore,key,{get(){++getters;throw Error('diagnostic getter must not run')},configurable:true});

 const r=await f.send();base(f,r);const c=r.menuTarget.inputContext.after.steamFocusCache;

 check('focus-cache-no-accessor-side-effect',getters===0);

 check('focus-cache-accessors-stay-unknown',c.mainInstanceUIMode===null&&c.focusedAppid===null&&c.focusedAppidUnsigned===null&&c.focusedWindowID===null);

 check('focus-cache-unknown-does-not-gate-key',r.ok&&r.keyDelivered&&f.keyCalls.length===1&&f.composition.native.length===0&&f.forced.length===0);

},'focus-diagnostic');

add('invalid current-menu cache values remain bounded unknown',async()=>{

 const f=model({globalA:true,cache:true});f.ui.m_mainInstanceUIMode={unsafeFocusMarker:'do-not-export'};

 Object.assign(f.window.FocusedAppWindowStore,{m_unFocusedAppID:'413080',m_nFocusedWindowID:-1});

 const r=await f.send();base(f,r);const c=r.menuTarget.inputContext.after.steamFocusCache;

 check('focus-cache-invalid-values-unknown',c.mainInstanceUIMode===null&&c.focusedAppid===null&&c.focusedAppidUnsigned===null&&c.focusedWindowID===null);

 check('focus-cache-no-opaque-value-export',!JSON.stringify(r).includes('unsafeFocusMarker'));

 check('focus-cache-invalid-keeps-original-key',r.ok&&r.keyDelivered&&f.keyCalls.length===1&&f.composition.native.length===0&&f.forced.length===0);

},'focus-diagnostic');

add('qualified original Steam getters observe reactive cache fields without routing input',async()=>{
 let main=4,app=413080,windowID=0;const calls={main:0,app:0,window:0};
 const f=model({globalA:true,cache:true,afterEnsure:()=>{main=2;app=769;windowID=34}}),focus=f.window.FocusedAppWindowStore;
 const mode=Object.getOwnPropertyDescriptors(new Function('return ({'+cacheFocusMethods.mainMode+'});')());
 const proto=Object.create(Object.getPrototypeOf(f.ui));Object.defineProperties(proto,mode);Object.setPrototypeOf(f.ui,proto);
 Object.assign(focus,new Function('return ({'+cacheFocusMethods.appid+','+cacheFocusMethods.windowID+'});')());
 const symbol=Symbol('fixture-mobx');
 const fieldGetter=key=>new Function('W','g','return ('+cacheFocusMethods.observableFieldGetter+');')(symbol,key);
 f.ui[symbol]={getObservablePropValue_(){++calls.main;return main}};
 focus[symbol]={getObservablePropValue_(key){if(key==='m_unFocusedAppID'){++calls.app;return app;}++calls.window;return windowID;}};
 Object.defineProperty(f.ui,'m_mainInstanceUIMode',{get:fieldGetter('m_mainInstanceUIMode'),configurable:true});
 Object.defineProperty(focus,'m_unFocusedAppID',{get:fieldGetter('m_unFocusedAppID'),configurable:true});
 Object.defineProperty(focus,'m_nFocusedWindowID',{get:fieldGetter('m_nFocusedWindowID'),configurable:true});
 const r=await f.send();base(f,r);const c=r.menuTarget.inputContext;
 check('qualified-cache-real-before-values',c.before.steamFocusCache.mainInstanceUIMode===4&&c.before.steamFocusCache.focusedAppid===413080&&c.before.steamFocusCache.focusedWindowID===0);
 check('qualified-cache-real-after-values',c.after.steamFocusCache.mainInstanceUIMode===2&&c.after.steamFocusCache.focusedAppid===769&&c.after.steamFocusCache.focusedWindowID===34);
 check('qualified-cache-only-two-reads-per-field',calls.main===2&&calls.app===2&&calls.window===2);
 check('qualified-cache-no-extra-native-work',r.ok&&f.keyCalls.length===1&&f.composition.native.length===0&&f.forced.length===0);
},'focus-diagnostic');
add('unqualified shadow cache getters stay unknown without invocation',async()=>{
 const f=model({globalA:true,cache:true}),focus=f.window.FocusedAppWindowStore;let calls=0;
 Object.defineProperty(f.ui,'m_mainInstanceUIMode',{get(){++calls;throw Error('unknown')},configurable:true});
 Object.defineProperty(f.ui,'MainInstanceUIMode',{get(){++calls;return 4},configurable:true});
 Object.defineProperty(focus,'m_unFocusedAppID',{get(){++calls;throw Error('unknown')},configurable:true});
 Object.defineProperty(focus,'m_nFocusedWindowID',{get(){++calls;throw Error('unknown')},configurable:true});
 focus.GetFocusedAppID=()=>{++calls;return 413080};focus.GetFocusedWindowID=()=>{++calls;return 0};
 const r=await f.send();base(f,r);const c=r.menuTarget.inputContext.after.steamFocusCache;
 check('unknown-public-readers-not-called',calls===0);
 check('unknown-public-readers-no-proof',c.mainInstanceUIMode===null&&c.focusedAppid===null&&c.focusedWindowID===null&&c.activationCallbackDelivery==='UNKNOWN');
 check('unknown-public-readers-original-key-kept',r.ok&&r.keyDelivered&&f.keyCalls.length===1&&f.composition.native.length===0&&f.forced.length===0);
},'focus-diagnostic');
add('official public readers never invoke unqualified underlying field getters',async()=>{
 const f=model({globalA:true,cache:true}),focus=f.window.FocusedAppWindowStore;let calls=0;
 const proto=Object.create(Object.getPrototypeOf(f.ui));Object.defineProperties(proto,Object.getOwnPropertyDescriptors(new Function('return ({'+cacheFocusMethods.mainMode+'});')()));Object.setPrototypeOf(f.ui,proto);
 Object.assign(focus,new Function('return ({'+cacheFocusMethods.appid+','+cacheFocusMethods.windowID+'});')());
 for(const [object,key] of [[f.ui,'m_mainInstanceUIMode'],[focus,'m_unFocusedAppID'],[focus,'m_nFocusedWindowID']])Object.defineProperty(object,key,{get(){++calls;return 4},configurable:true});
 const r=await f.send();base(f,r);const c=r.menuTarget.inputContext.after.steamFocusCache;
 check('unknown-raw-getters-not-called',calls===0);
 check('unknown-raw-getters-stay-unknown',c.mainInstanceUIMode===null&&c.focusedAppid===null&&c.focusedWindowID===null);
 check('unknown-raw-getters-original-key-once',r.ok&&r.keyDelivered&&f.keyCalls.length===1&&f.composition.native.length===0&&f.forced.length===0);
},'focus-diagnostic');
add('stopped game overview reports first false leaf without later reads',async()=>{
 const f=model({globalA:true,cache:true});let statusReads=0,runningReads=0;
 Object.defineProperty(f.composition.overview.local_per_client_data,'display_status',{get(){++statusReads;return 11;}});
 Object.defineProperty(f.ui,'m_runningAppIDs',{get(){++runningReads;throw Error('later-running-read-must-not-run');},configurable:true});
 const r=await f.send();
 check('preflight-first-false-display-status',r.stage==='menu-game-display-status');
 check('preflight-original-context-reason',r.ok===false&&r.reason==='steam-menu-game-context-changed');
 check('preflight-original-short-circuit',statusReads===1&&runningReads===0);
 check('preflight-no-key-alias-native-or-focus',r.mutated===false&&r.keyDelivered!==true&&f.keyCalls.length===0&&f.nativeReads===0&&!f.window.__ymccMenuGameAlias&&f.composition.native.length===0&&f.forced.length===0);
 check('preflight-busy-owner-returned',!f.window.__ymccSteamLiveBusy);
},'context-diagnostic');
add('qualified game preflight false leaves preserve short circuit and no mutation',async()=>{
 const setups=[
  ['account-object',f=>{f.window.settingsStore=null;}],
  ['account-binding',f=>{const cm=f.window.settingsStore.m_CMInterface,original=cm.steamid;let n=0;Object.defineProperty(cm,'steamid',{get(){return ++n===1?original:{GetAccountID:()=>42};}});}],
  ['account-id',f=>{f.window.settingsStore.m_CMInterface.steamid.GetAccountID=()=>43;}],
  ['app-store',f=>{const store=f.window.appStore,map=store.m_mapApps;let n=0;Object.defineProperty(store,'m_mapApps',{get(){return ++n===1?map:new Map;}});}],
  ['overview-binding',f=>{const map=f.window.appStore.m_mapApps,get=map.get;let n=0;map.get=function(id){if(id===f.proof.appid&&++n===2)return {};return get.call(this,id);};}],
  ['overview-alias',f=>{f.window.appStore.m_mapApps.set(f.proof.appid|0,{...f.composition.overview});}],
  ['full-id',f=>{f.composition.overview.gameid='1';}],
  ['appid-type',f=>{f.composition.overview.appid=String(f.proof.appid);}],
  ['appid',f=>{f.composition.overview.appid=730;}],
  ['app-type',f=>{f.composition.overview.app_type=NaN;}],
  ['app-kind',f=>{f.composition.overview.app_type=0;}],
  ['running-list',f=>{f.ui.m_runningAppIDs={};}],
  ['running-app',f=>{f.ui.m_runningAppIDs=[];}],
  ['original-alias',f=>{const map=f.window.appStore.m_mapApps,get=map.get,foreign={...f.composition.overview};let signed=0;map.get=function(id){if(id===(f.proof.appid|0))return ++signed<=2?foreign:f.composition.overview;return get.call(this,id);};},'overview-alias'],
 ];
 for(const [leaf,setup,stage=leaf]of setups){
  const f=model({globalA:true,cache:true});setup(f);const r=await f.send();
  check('preflight-false-leaf-'+leaf,r.stage==='menu-game-'+stage);
  check('preflight-rejection-kept-'+leaf,r.ok===false&&r.reason==='steam-menu-game-context-changed'&&r.mutated===false);
  check('preflight-zero-actions-'+leaf,f.keyCalls.length===0&&f.nativeReads===0&&f.composition.native.length===0&&f.forced.length===0&&!f.window.__ymccMenuGameAlias);
  check('preflight-no-busy-leak-'+leaf,!f.window.__ymccSteamLiveBusy);
 }
},'context-diagnostic');
add('healthy menu context getters and original input route stay unchanged',async()=>{
 const f=model({globalA:true,cache:true}),o=f.composition.overview,store=f.window.appStore,map=store.m_mapApps,trace=[];
 const field=(obj,key,label)=>{const value=obj[key];Object.defineProperty(obj,key,{get(){trace.push(label);return value;},configurable:true});};
 for(const key of ['gameid','appid','app_type'])field(o,key,'overview.'+key);
 field(o.local_per_client_data,'display_status','overview.display_status');field(f.ui,'m_runningAppIDs','ui.running');field(store,'m_mapApps','store.map');
 const get=map.get;map.get=function(id){trace.push('map.get:'+id);return get.call(this,id);};
 const account=f.window.settingsStore.m_CMInterface.steamid,getAccount=account.GetAccountID;
 account.GetAccountID=function(){trace.push('account.id');return getAccount.call(this);};
 const r=await f.send();const observed=trace.slice();base(f,r);
 check('healthy-context-menu-success',r.ok&&r.keyDelivered&&r.runtimeAccepted);
 check('healthy-context-original-native-call-count',f.nativeReads===1&&f.keyCalls.length===1&&f.composition.native.length===0&&f.forced.length===0);
 check('healthy-context-no-stage-export',!('stage'in r));
 check('healthy-context-getter-observations-real',observed.length>20&&observed.includes('account.id')&&observed.includes('overview.display_status')&&observed.includes('ui.running'));
 contextReads.push({case:'healthy',trace:observed,response:plain(r)});
},'context-diagnostic');
add('throwing preflight getter keeps original exception and unknown stage',async()=>{
 const f=model({globalA:true,cache:true});let calls=0;
 Object.defineProperty(f.composition.overview,'gameid',{get(){++calls;throw Error('private-value-must-not-be-read-again');},configurable:true});
 const r=await f.send();
 check('throwing-context-getter-once',calls===1);
 check('throwing-context-original-error-stage',r.ok===false&&r.reason==='live-api-error'&&r.stage==='preflight'&&r.steamFailure?.exceptionClass==='Error');
 check('throwing-context-zero-actions',r.mutated===false&&f.keyCalls.length===0&&f.nativeReads===0&&!f.window.__ymccMenuGameAlias&&f.forced.length===0);
},'context-diagnostic');

// Same original receiver/lookup fixture; only the new bounded native-route
// diagnostics are selected. No hardware callback is fabricated as evidence.
function routeModel(){
 const f=actualActivation();f.ui.m_runningAppIDs=[f.proof.appid];
 f.routeSend=(operation='menu.button')=>f.fn({operation,menu:'quick-access',menuGame:f.proof});
 f.routeSnapshot=()=>f.window.__ymccMenuGameAlias?.menuInputTrace.snapshot().nativeRoute;
 return f;
}
add('original activation lookup is observed for the exact held Host',async()=>{
 const f=routeModel(),r=await f.routeSend();
 check('route-original-open-succeeded',r.ok&&r.keyDelivered&&f.overlayMenu===2);
 check('route-trace-initialized-before-original-state',r.menuTarget.inputTrace?.nativeRoute?.attempted===true);
 const writes=f.states.length;
 f.ui.OnOverlayActivated(f.proof.hostPid,f.proof.appid,true,false);
 const trace=f.routeSnapshot(),calls=trace.calls;
 check('route-logical-original-empty',calls.some(x=>x.kind==='lookup'&&x.path==='original'&&x.appidRole==='logical'&&x.pidRole==='held-host'&&x.resultKind==='none'));
 check('route-registered-original-held',calls.some(x=>x.kind==='lookup'&&x.path==='registered-fallback'&&x.appidRole==='registered'&&x.pidRole==='held-host'&&x.resultKind==='held-window'));
 check('route-state-original-and-alias',calls.some(x=>x.kind==='state'&&x.path==='original'&&x.gameidRole==='logical'&&x.state===2)&&calls.some(x=>x.kind==='state'&&x.path==='alias-submit'&&x.gameidRole==='registered'&&x.state===2));
 check('route-no-new-write-or-force',f.states.length===writes&&f.forced.length===0);
 check('route-record-order',calls.every((x,i)=>x.ordinal===i+1));
 check('route-not-callback-or-input-proof',trace.callerCallback==='UNKNOWN'&&trace.nativeInputAcceptance==='UNKNOWN'&&trace.finalWrapperSelectionProven===false&&trace.physicalInputProven===false);
},'native-route-trace');
add('PID zero game PID and nonempty lookup results keep original selection',async()=>{
 const f=routeModel(),foreign={foreign:true};const original=f.windows.GetOverlayInstance;
 f.windows.GetOverlayInstance=function(id,pid,...args){if(id===730)return foreign;return original.call(this,id,pid,...args)};
 const r=await f.routeSend();check('route-selection-open',r.ok);
 check('route-PID-zero-stays-empty',f.windows.GetOverlayInstance(f.proof.appid,0)==null);
 check('route-game-PID-stays-empty',f.windows.GetOverlayInstance(f.proof.appid,f.proof.gamePid)==null);
 check('route-nonempty-stays-original',f.windows.GetOverlayInstance(730,f.proof.hostPid)===foreign);
 const calls=f.routeSnapshot().calls;
 check('route-PID-zero-observed',calls.some(x=>x.kind==='lookup'&&x.pidRole==='zero'&&x.path==='original'));
 check('route-game-PID-observed',calls.some(x=>x.kind==='lookup'&&x.pidRole==='game'&&x.path==='original'));
 check('route-nonempty-observed-without-alias',calls.some(x=>x.kind==='lookup'&&x.appid===730&&x.resultKind==='other')&&!calls.some(x=>x.path==='registered-fallback'&&['zero','game'].includes(x.pidRole)));
},'native-route-trace');
add('singular original throw and foreign this preserve exact objects',async()=>{
 const f=routeModel(),error={marker:'original-lookup-throw'},foreignThis={},returnValue={marker:'foreign-this-return'};
 const original=f.windows.GetOverlayInstance;
 f.windows.GetOverlayInstance=function(id,pid,...args){if(this===foreignThis)return returnValue;if(id===730)throw error;return original.call(this,id,pid,...args)};
 await f.routeSend();let caught;
 try{f.windows.GetOverlayInstance(730,f.proof.hostPid)}catch(value){caught=value;}
 check('route-throw-same-object',caught===error);
 check('route-foreign-this-return-same-object',f.windows.GetOverlayInstance.call(foreignThis,f.proof.appid,f.proof.hostPid)===returnValue);
 const calls=f.routeSnapshot().calls;
 check('route-throw-recorded',calls.some(x=>x.kind==='lookup'&&x.outcome==='threw'&&x.appid===730));
 check('route-foreign-this-recorded',calls.some(x=>x.kind==='lookup'&&x.receiverMatches===false&&x.resultKind==='other'));
},'native-route-trace');
add('state promise return and throw remain exact without reading then',async()=>{
 const f=routeModel(),error={marker:'original-state-throw'};let thenReads=0;
 const token=Object.defineProperty({},'then',{get(){++thenReads;throw Error('diagnostic-must-not-read-then')}});
 f.client.Overlay.SetOverlayState=function(id,state){f.states.push([id,state]);if(id==='730')throw error;return token;};
 const r=await f.routeSend();check('route-state-open',r.ok);
 const before=f.states.length;
 check('route-state-return-same-token',f.client.Overlay.SetOverlayState(f.proof.gameid64,2)===token);
 let caught;try{f.client.Overlay.SetOverlayState('730',2)}catch(value){caught=value;}
 check('route-state-throw-same-object',caught===error);
 check('route-state-no-then-read',thenReads===0);
 check('route-state-two-original-calls-only',f.states.length===before+2);
 check('route-state-throw-recorded',f.routeSnapshot().calls.some(x=>x.kind==='state'&&x.gameidRole==='other'&&x.outcome==='threw'));
},'native-route-trace');
add('native route window caps expires and cannot rearm',async()=>{
 const f=routeModel();await f.routeSend();
 for(let n=0;n<24;++n)f.windows.GetOverlayInstance(f.proof.registeredAppid,f.proof.hostPid);
 const owner=f.window.__ymccMenuGameAlias,trace=f.routeSnapshot();
 check('route-cap-exact',trace.eventCount===16&&trace.maxEvents===16&&trace.reason==='event-limit'&&trace.status==='stopped');
 owner.menuInputTrace.armNative();
 check('route-no-cap-refund',f.routeSnapshot().eventCount===16&&f.routeSnapshot().status==='stopped');
 check('route-snapshot-immutable',Object.isFrozen(trace)&&Object.isFrozen(trace.calls)&&trace.calls.every(Object.isFrozen));
 const g=routeModel();await g.routeSend();const count=g.routeSnapshot().eventCount;
 g.advance(10001);const returned=g.windows.GetOverlayInstance(g.proof.registeredAppid,g.proof.hostPid);
 const expired=g.routeSnapshot();
 check('route-expiry-preserves-return',returned===g.overlay);
 check('route-expiry-count-stable',expired.eventCount===count&&expired.reason==='window-expired'&&expired.observedWindowMs===10000);
 g.window.__ymccMenuGameAlias.menuInputTrace.armNative();check('route-expiry-no-rearm',g.routeSnapshot().status==='stopped');
},'native-route-trace');
add('close destroy and newer owner end native observation safely',async()=>{
 const f=routeModel();await f.routeSend();const owner=f.window.__ymccMenuGameAlias,lookup=f.windows.GetOverlayInstance;
 const before=owner.menuInputTrace.snapshot().nativeRoute.eventCount;
 const closed=await f.routeSend();
 check('route-close-original-menu',closed.ok&&f.overlayMenu===0&&!f.window.__ymccMenuGameAlias);
 check('route-close-restores-original-lookup',Object.getOwnPropertyDescriptor(f.windows,'GetOverlayInstance').value===f.originalDescriptors.single.value);
 lookup.call(f.windows,f.proof.registeredAppid,f.proof.hostPid);
 check('route-close-no-late-observation',owner.menuInputTrace.snapshot().nativeRoute.eventCount===before);
 const g=routeModel();await g.routeSend();const old=g.window.__ymccMenuGameAlias;
 g.overlay.Destroy();check('route-destroy-original-and-disposed',g.destroyed===true&&old.disposed===true&&old.menuInputTrace.snapshot().nativeRoute.status==='stopped');
 const h=routeModel();await h.routeSend();const prior=h.window.__ymccMenuGameAlias,next={newOwner:true};
 const count=prior.menuInputTrace.snapshot().nativeRoute.eventCount;h.window.__ymccMenuGameAlias=next;
 check('route-new-owner-return-preserved',h.windows.GetOverlayInstance(h.proof.registeredAppid,h.proof.hostPid)===h.overlay);
 check('route-new-owner-preserved',h.window.__ymccMenuGameAlias===next&&prior.menuInputTrace.snapshot().nativeRoute.eventCount===count&&prior.menuInputTrace.snapshot().nativeRoute.reason==='owner-or-menu-ended');
},'native-route-trace');
add('inspect and exact registrations add no native observation',async()=>{
 const f=routeModel(),r=await f.routeSend('menu.inspect');
 check('route-inspect-not-armed',r.ok&&r.menuTarget.inputTrace.nativeRoute.attempted===false&&r.menuTarget.inputTrace.nativeRoute.eventCount===0);
 check('route-inspect-original-hidden-state-kept',f.keyCalls.length===0&&f.states.length===1&&f.states[0][0]===f.proof.registeredGameid64&&f.states[0][1]===0);
 const g=actualActivation({healthy:true}),result=await g.send();
 check('route-exact-original-success',result.ok&&result.keyDelivered&&result.menuTarget.gameState.status==='exact-identity');
 check('route-exact-no-owner-or-trace',!g.window.__ymccMenuGameAlias&&!('inputTrace'in result.menuTarget)&&g.states.length===1);
},'native-route-trace');
add('plural result accessor is never invoked by native diagnostics',async()=>{
 const f=routeModel();let enabled=false,getterReads=0;
 const array=[];Object.defineProperty(array,'0',{get(){++getterReads;throw Error('diagnostic-result-getter')},configurable:true});
 const original=f.windows.GetOverlayInstances;
 f.windows.GetOverlayInstances=function(id,...args){return enabled&&id===f.proof.appid?array:original.call(this,id,...args)};
 const r=await f.routeSend();check('route-array-open',r.ok);enabled=true;
 check('route-array-return-object-preserved',f.windows.GetOverlayInstances(f.proof.appid)===array);
 check('route-array-getter-not-read',getterReads===0);
 const row=f.routeSnapshot().calls.find(x=>x.kind==='list'&&x.appidRole==='logical'&&x.arrayLength===1);
 check('route-array-unknown-held-kept',row?.resultKind==='array'&&row.heldOccurrences===null);
},'native-route-trace');
// Actual product with a controlled native subscription transport. Invoking
// this transport is never evidence that Windows/Steam delivered physical input.
function activationModel(options={}){
 const f=actualActivation({healthy:options.healthy===true});
 f.ui.m_runningAppIDs=[f.proof.appid];
 f.overlay.BRouteMatch=()=>false;f.overlay.BIsOverlayPath=()=>true;
 const actualMain=f.ui.OnOverlayActivated,mainCalls=[],cleanupCalls=[],registrations=[];
 const settings={...options};const subscribers=new Set();
 const originalMain=function(...args){mainCalls.push({self:this,args});return Reflect.apply(settings.main??actualMain,this,args)};
 subscribers.add(originalMain);
 const nativeApi=f.client.Overlay;
 const register=function(callback){
  check('activation-native-register-this',this===nativeApi);
  registrations.push(callback);
  if(settings.registerThrow)throw settings.registerThrow;
  subscribers.add(callback);
  const token={unregister(){
    cleanupCalls.push({self:this,token});
    if(this!==token)throw Error('OWNED_NATIVE_UNREGISTER_RECEIVER_CHANGED');
    if(settings.cleanupThrow)throw settings.cleanupThrow;
    if(settings.cleanupPromise)return Promise.reject(Error('controlled-async-cleanup'));
    if('cleanupValue'in settings)return settings.cleanupValue;
    subscribers.delete(callback);
  }};
  settings.onRegister?.(callback);
  if(settings.noUnregister)return {};
  return token;
 };
 nativeApi.RegisterForOverlayActivated=register;
 const emit=(...args)=>[...subscribers].map(callback=>{
  try{return {ok:true,value:Reflect.apply(callback,f.ui,args)}}catch(error){return {ok:false,error}}
 });
 const snap=()=>f.window.__ymccMenuGameAlias?.menuInputTrace.snapshot().nativeRoute.activation;
 return Object.assign(f,{nativePort:{settings,subscribers,originalMain,actualMain,mainCalls,registrations,cleanupCalls,register,nativeApi,emit},activationSnapshot:snap,
   activationSend:(operation='menu.button')=>f.fn({operation,menu:'quick-access',menuGame:f.proof})});
}
add('passive activation records exact native primitives without replacing the original action',async()=>{
 const f=activationModel(),port=f.nativePort,original=f.ui.OnOverlayActivated,r=await f.activationSend();
 check('activation-registered-before-key-result',r.ok&&r.keyDelivered&&r.menuTarget.inputTrace.nativeRoute.activation?.attempted===true);
 check('activation-one-added-subscription',port.registrations.length===1&&port.subscribers.size===2&&port.subscribers.has(port.originalMain));
 const states=f.states.length,keys=f.keyCalls.length,args=[f.proof.hostPid,f.proof.registeredAppid,true,false];
 const result=port.emit(...args),a=f.activationSnapshot();
 check('activation-original-action-identity-kept',f.ui.OnOverlayActivated===original&&port.actualMain===original&&port.mainCalls.length===1);
 check('activation-original-action-this-and-four-args',port.mainCalls[0].self===f.ui&&port.mainCalls[0].args.length===4&&port.mainCalls[0].args.every((x,i)=>x===args[i]));
 check('activation-native-four-primitives',a?.events.length===1&&a.events[0].pid===args[0]&&a.events[0].appid===args[1]&&a.events[0].active===true&&a.events[0].fourth===false);
 check('activation-original-result-preserved',result[0].ok&&result[0].value===undefined);
 check('activation-no-new-state-key-or-force',f.states.length===states&&f.keyCalls.length===keys&&f.forced.length===0);
 check('activation-does-not-sign-input-or-original-handler',a.physicalInputProven===false&&a.inputCapabilityGranted===false&&a.originalActionCallbackDelivery==='UNKNOWN'&&a.fourthArgumentProducerMeaning==='UNKNOWN'&&a.callbackStateFreshnessKnown===false);
 check('activation-snapshot-primitive-immutable',Object.isFrozen(a)&&Object.isFrozen(a.events)&&a.events.every(Object.isFrozen));
},'activation-observation');
add('foreign callbacks and malformed flags never gain target or input authority',async()=>{
 const value={returnMarker:1},f=activationModel({main(){return value}}),p=f.nativePort;
 await f.activationSend();
 for(const args of [[0,f.proof.registeredAppid,true,false],[f.proof.gamePid,f.proof.registeredAppid,true,false],[f.proof.hostPid+1,f.proof.registeredAppid,true,false],[f.proof.hostPid,730,true,false]])p.emit(...args);
 let a=f.activationSnapshot();check('activation-foreign-targets-only-counted',a?.ignoredCallbacks===4&&a.events.length===0);
 const signed=f.proof.appid|0,args=[f.proof.hostPid,signed,false,true],result=p.emit(...args);a=f.activationSnapshot();
 check('activation-signed-logical-id-exactly-normalized',a.events[0].appidRaw===signed&&a.events[0].appid===f.proof.appid&&a.events[0].appidRole==='logical');
 check('activation-raw-false-and-fourth-retained',a.events[0].active===false&&a.events[0].fourth===true&&result[0].value===value);
 p.emit(f.proof.hostPid,f.proof.registeredAppid,'true',{mustNotRead:true});a=f.activationSnapshot();
 check('activation-malformed-booleans-not-coerced',a.events[1].active===null&&a.events[1].fourth===null&&a.events[1].activeType==='string'&&a.events[1].fourthType==='other'&&a.invalidMatchingPayloads===1);
 const error={originalThrow:1};p.settings.main=function(){throw error};const thrown=p.emit(f.proof.hostPid,f.proof.registeredAppid,true,false);
 check('activation-original-throw-object-kept',thrown[0].ok===false&&thrown[0].error===error&&thrown[1].ok===true);
 check('activation-fanout-does-not-change-menu',f.overlayMenu===2&&f.forced.length===0);
},'activation-observation');
add('native activation callback and semantic time caps stop only the owned observer',async()=>{
 const f=activationModel(),p=f.nativePort;await f.activationSend();const owner=f.window.__ymccMenuGameAlias;
 for(let n=0;n<20;++n)p.emit(f.proof.hostPid,f.proof.registeredAppid,true,false);
 let a=f.activationSnapshot();
 check('activation-cap-sixteen',a?.callbacksObserved===16&&a.events.length===16&&a.reason==='callback-limit');
 check('activation-cap-owned-returned',a.ownSubscriptionUnregistered&&p.subscribers.size===1&&p.cleanupCalls.length===1);
 owner.menuInputTrace.armNative();check('activation-cap-no-rearm-or-refund',p.registrations.length===1&&f.activationSnapshot().events.length===16);
 const g=activationModel(),q=g.nativePort;await g.activationSend();g.advance(10001);q.emit(g.proof.hostPid,g.proof.registeredAppid,true,false);a=g.activationSnapshot();
 check('activation-semantic-expiry-retired-on-existing-event',a.reason==='window-expired'&&a.eventCount===0&&a.ownSubscriptionUnregistered&&q.subscribers.size===1);
 check('activation-time-not-unconditional-unsubscribe-claim',a.noTimer===true&&a.expiry==='semantic-window-checked-on-callback-or-existing-snapshot');
},'activation-observation');
add('next request close destroy OFF and superseding owner independently return activation token',async()=>{
 for(const mode of ['close','destroy','off','new-owner','account-change']){
  const f=activationModel(),p=f.nativePort;await f.activationSend();const old=f.window.__ymccMenuGameAlias,keys=f.keyCalls.length;
  if(mode==='close')await f.activationSend();
  if(mode==='destroy')f.overlay.Destroy();
  if(mode==='off')await f.fn({operation:'menu.qam.dispose',menuGameDisposeOnly:true});
  const next={newOwner:true};
  if(mode==='new-owner'){f.window.__ymccMenuGameAlias=next;p.emit(f.proof.hostPid,f.proof.registeredAppid,true,false);}
  if(mode==='account-change'){f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};p.emit(f.proof.hostPid,f.proof.registeredAppid,true,false);}
  const a=old.menuInputTrace.snapshot().nativeRoute.activation;
  check('activation-cleanup-'+mode,a?.ownSubscriptionUnregistered===true&&a.cleanupPending===false&&p.subscribers.size===1&&p.subscribers.has(p.originalMain));
  check('activation-original-unregister-receiver-'+mode,p.cleanupCalls.length===1&&p.cleanupCalls[0].self===p.cleanupCalls[0].token);
  if(mode==='new-owner')check('activation-new-owner-not-deleted',f.window.__ymccMenuGameAlias===next);
  if(mode!=='close')check('activation-cleanup-no-key-replay-'+mode,f.keyCalls.length===keys);
  const observed=a.callbacksObserved;p.emit(f.proof.hostPid,f.proof.registeredAppid,true,false);
  check('activation-no-late-old-observation-'+mode,old.menuInputTrace.snapshot().nativeRoute.activation.callbacksObserved===observed);
 }
},'activation-observation');
add('native registration failures quarantine resources without rejecting a functional key',async()=>{
 for(const mode of ['register-throw','missing-unregister']){
  const f=activationModel(mode==='register-throw'?{registerThrow:Error('native-register-uncertain')}:{noUnregister:true}),p=f.nativePort;
  const r=await f.activationSend(),a=f.activationSnapshot();
  check('activation-functional-key-survives-'+mode,r.ok&&r.keyDelivered&&f.overlayMenu===2&&f.keyCalls.length===1);
  check('activation-unknown-resource-retained-'+mode,a?.cleanupPending===true&&!a.ownSubscriptionUnregistered&&!!f.window.__ymccMenuNativeActivationObservation);
  await f.activationSend();const opened=await f.activationSend(),later=f.activationSnapshot();
  check('activation-no-reregister-after-uncertain-'+mode,opened.ok&&p.registrations.length===1&&later.reason==='prior-subscription-or-foreign-slot'&&later.attempted===false);
 }
},'activation-observation');
add('failed activation unregister retains its exact token and independent cleanup can retry it',async()=>{
 const error={nativeCleanup:1},f=activationModel({cleanupThrow:error}),p=f.nativePort;
 await f.activationSend();const old=f.window.__ymccMenuGameAlias,token=f.window.__ymccMenuNativeActivationObservation.resource;
 const closed=await f.activationSend(),a=old.menuInputTrace.snapshot().nativeRoute.activation;
 check('activation-original-close-survives-cleanup-throw',closed.ok&&f.overlayMenu===0&&f.keyCalls.length===2);
 check('activation-failed-unregister-not-reported-returned',a?.cleanupPending&&!a.ownSubscriptionUnregistered&&a.cleanupReason==='unregister-threw');
 check('activation-failed-token-reference-kept',f.window.__ymccMenuNativeActivationObservation.resource===token&&token.handle!==null&&p.subscribers.size===2);
 p.settings.cleanupThrow=null;old.menuInputTrace.stop('alias-dispose');
 const after=old.menuInputTrace.snapshot().nativeRoute.activation;
 check('activation-same-token-eventually-returned',after.ownSubscriptionUnregistered&&!after.cleanupPending&&!f.window.__ymccMenuNativeActivationObservation&&p.subscribers.size===1);
 check('activation-no-new-registration-for-cleanup',p.registrations.length===1&&p.cleanupCalls.every(x=>x.self===x.token));
},'activation-observation');
add('synchronous activation delivery defers disposal until the original token returns',async()=>{
 const f=activationModel(),p=f.nativePort;
 p.settings.onRegister=callback=>{for(let n=0;n<16;++n)callback(f.proof.hostPid,f.proof.registeredAppid,true,false)};
 const r=await f.activationSend(),a=f.activationSnapshot();
 check('activation-synchronous-delivery-key-kept',r.ok&&r.keyDelivered&&f.keyCalls.length===1&&f.states.length===2);
 check('activation-synchronous-cap-retained',a?.eventCount===16&&a.reason==='callback-limit');
 check('activation-synchronous-return-disposed-once',a.ownSubscriptionUnregistered&&p.cleanupCalls.length===1&&p.subscribers.size===1&&!f.window.__ymccMenuNativeActivationObservation);
 const g=activationModel({cleanupPromise:true}),q=g.nativePort;await g.activationSend();const owner=g.window.__ymccMenuGameAlias;await g.activationSend();
 await Promise.resolve();const unknown=owner.menuInputTrace.snapshot().nativeRoute.activation;
 check('activation-async-unregister-is-not-success',unknown.cleanupPending&&!unknown.ownSubscriptionUnregistered&&unknown.cleanupReason==='unregister-contract-unknown');
 const attempts=q.cleanupCalls.length;owner.menuInputTrace.stop('alias-dispose');
 check('activation-async-unregister-not-replayed',q.cleanupCalls.length===attempts&&!!g.window.__ymccMenuNativeActivationObservation);
 for(const value of [false,true,0,null]){
  const h=activationModel({cleanupValue:value}),t=h.nativePort;await h.activationSend();const old=h.window.__ymccMenuGameAlias;await h.activationSend();
  const unknown=old.menuInputTrace.snapshot().nativeRoute.activation;
  check('activation-nonvoid-not-certified-'+String(value),unknown.cleanupPending&&!unknown.ownSubscriptionUnregistered&&unknown.cleanupReason==='unregister-contract-unknown'&&!!h.window.__ymccMenuNativeActivationObservation);
  const count=t.cleanupCalls.length;old.menuInputTrace.stop('alias-dispose');check('activation-nonvoid-not-replayed-'+String(value),t.cleanupCalls.length===count);
 }
},'activation-observation');
add('exact games inspection and unavailable diagnostic API preserve original behavior',async()=>{
 const f=activationModel({healthy:true}),r=await f.activationSend();
 check('activation-exact-game-still-original',r.ok&&r.keyDelivered&&r.menuTarget.gameState.status==='exact-identity'&&f.states.length===1);
 check('activation-exact-zero-registration',f.nativePort.registrations.length===0&&!f.window.__ymccMenuGameAlias&&!f.window.__ymccMenuNativeActivationObservation&&!('inputTrace'in r.menuTarget));
 const g=activationModel(),inspected=await g.activationSend('menu.inspect');
 check('activation-inspect-zero-subscription',inspected.ok&&g.nativePort.registrations.length===0&&!g.window.__ymccMenuNativeActivationObservation&&g.keyCalls.length===0);
 const h=activationModel();delete h.client.Overlay.RegisterForOverlayActivated;const normal=await h.activationSend();
 check('activation-missing-api-does-not-block-menu',normal.ok&&normal.keyDelivered&&h.activationSnapshot().reason==='registration-api-unavailable'&&h.nativePort.registrations.length===0);
},'activation-observation');


function splitRegistrationGame(profile=splitRegistrationProfiles.win5){
 const f=identityFixture({registration:{logical:profile.originalAppId,full:profile.originalGameId64,
  registered:profile.registeredGameId64,app:profile.registeredAppId}});
 const original=f.window.appStore.m_mapApps.get(f.proof.appid);
 f.window.SteamUIStore.m_runningAppIDs=[f.proof.appid|0];
 f.window.appStore.m_mapApps=new Map([[f.proof.appid|0,{...original,appid:f.proof.appid|0}]]);
 return f;
}
add('split shortcut registration opens and closes only the matching browser',async()=>{
 const {win5,local}=splitRegistrationProfiles;
 check('different-original-cards-share-registered-id',win5.originalAppId!==local.originalAppId&&
  win5.originalGameId64!==local.originalGameId64&&win5.registeredGameId64===local.registeredGameId64);
 for(const [name,profile] of Object.entries({win5,local})){
  const f=splitRegistrationGame(profile);
  const expected=profile.replayExpectedMenuStates;
  for(const [i,state] of expected.entries()){
   const r=await f.send();
   check(`split-${name}-overlay-${i+1}`,r.ok&&r.keyDelivered&&r.menuTarget.source==='steam-proven-game-overlay'&&f.overlayMenu===state);
  }
  check(`split-${name}-no-main-fallback`,f.keyCalls.length===expected.length&&f.keyCalls.every(([target])=>target==='overlay')&&f.menu===0);
  const mirrored=f.states.filter(([id])=>id!==profile.originalGameId64);
  check(`split-${name}-only-registered-menu-state`,JSON.stringify(mirrored)===JSON.stringify(expected.map(state=>[profile.registeredGameId64,state])));
 }
 const p=ds2LaunchControl;
 check('split-local-launch-control-is-not-field-qam-acceptance',p.fieldScope==='STARTUP_AND_RETIREMENT_ONLY'&&
  p.physicalInputResult==='NOT_RUN'&&p.originalGameId64===local.originalGameId64&&
  p.registeredGameId64===local.registeredGameId64&&p.hostPid!==local.hostPid&&p.gameCreated!==local.gameCreated);
 for(const variant of ['current-host','previous-host','retired']){
  const f=splitRegistrationGame(p),w=f.overlay,ui=f.window.SteamUIStore,windows=ui.WindowStore;
  const overview=f.window.appStore.m_mapApps.get(p.originalAppId|0);
  const state=variant==='retired'?p.afterTestExit:p.live;
  Object.assign(f.proof,{gamePid:p.gamePid,gameCreated:p.gameCreated,steamPid:p.steamPid,hostPid:p.hostPid,browserId:p.browserId});
  Object.assign(f.rows[0],{unPID:variant==='previous-host'?local.hostPid:p.hostPid,
   nBrowserID:variant==='previous-host'?local.browserId:p.browserId,eBrowserType:p.live.browserType,eUIMode:p.live.mode});
  Object.assign(w.params.browserInfo,{m_unPID:p.hostPid,m_nBrowserID:p.browserId});
  windows.GetInstanceForPID=id=>id===p.hostPid?w:null;
  windows.GetOverlayInstance=(app,pid)=>app===p.registeredAppId&&(pid===0||pid===p.hostPid)?w:undefined;
  ui.MainInstanceUIMode=state.mode;
  w.MainRunningApp=overview;w.MainRunningAppID=p.originalAppId|0;
  overview.local_per_client_data.display_status=state.displayStatus;
  ui.m_runningAppIDs=state.runningListed?[p.originalAppId|0]:[];
  f.rows.length=state.registrationRows;
  const r=await strict(f),expected=variant==='current-host';
  check(`split-local-launch-bound-browser-${variant}`,r.ok===expected&&f.nativeReads===1&&f.menu===0&&
   f.keyCalls.length===Number(expected)&&f.overlayMenu===2*Number(expected));
  check(`split-local-launch-no-retarget-${variant}`,expected?r.keyDelivered&&r.menuTarget.buttonDispatch==='returned'&&
   r.menuTarget.source==='steam-proven-game-overlay':!r.mutated&&!r.keyDelivered&&!f.states.length&&!f.window.__ymccMenuGameAlias);
 }
},'base-registration');
add('split shortcut registration refuses a separately running base app',async()=>{
 for(const when of ['before-lookup','during-lookup']){
  const f=splitRegistrationGame(),addBase=()=>f.window.SteamUIStore.m_runningAppIDs.push(f.proof.registeredAppid);
  if(when==='before-lookup')addBase();else f.onRead=addBase;
  const r=await f.send();
  check('split-base-running-'+when,!r.ok&&!r.mutated&&f.keyCalls.length===0&&f.states.length===0&&!f.window.__ymccMenuGameAlias);
 }
},'base-registration');
add('split shortcut alias cleanup does not close a now independently running base app',async()=>{
 const f=splitRegistrationGame();
 check('split-before-contested-dispose',(await f.send()).ok&&f.window.__ymccMenuGameAlias);
 f.window.SteamUIStore.m_runningAppIDs.push(f.proof.registeredAppid);
 const writes=f.states.length,keys=f.keyCalls.length;
 const r=await f.fn({operation:'menu.qam.dispose',menuGameDisposeOnly:true});
 check('split-contested-dispose-without-write',r.ok&&!f.window.__ymccMenuGameAlias&&f.states.length===writes&&f.keyCalls.length===keys);
},'base-registration');
add('split shortcut registration refuses the wrong or duplicate browser',async()=>{
 for(const change of [f=>++f.rows[0].nBrowserID,f=>f.rows.push({...f.rows[0],unPID:902})]){
  const f=splitRegistrationGame();change(f);
  const r=await f.send();
  check('split-browser-fail-closed',!r.ok&&!r.mutated&&f.keyCalls.length===0&&f.states.length===0);
 }
},'base-registration');

add('short registration reasserts same held tuple after original Ensure',async()=>{
 for(const observableParams of [false,true]){
 const f=model({globalA:true,single:true,observableParams}),r=await f.send();base(f,r);
 check('short-params-field-shape',Object.prototype.hasOwnProperty.call(Object.getOwnPropertyDescriptor(f.overlay.params,'appid'),'get')===observableParams);
 check('short-original-ensure-preserved',originalCalls(f).length===1);
 supplement(f,r);
 check('short-reassert-explicit-receipt',r.menuTarget.composition.sameTupleInputReassert===true&&r.menuTarget.composition.status==='per-browser-composition-reassert-submitted');
 check('short-cache-still-selected',r.menuTarget.composition.sourceTupleMatchesSelected===true&&!r.menuTarget.composition.browserMountedDuringKey);
 }
 for(const revoke of [false,true]){
  let reads=0;
  const f=model({globalA:true,single:true,cache:true,afterEnsure:f=>{
   const {cs}=f.composition,read=cs.GetOverridingComposition;
   cs.GetOverridingComposition=function(){
    if(++reads===2&&revoke)f.overlay.MainRunningAppID=730;
    return read.call(this);
   };
  }}),r=await strict(f);
  base(f,r);
  check('short-composition-read-keeps-original-result-'+revoke,r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===2&&f.menu===0&&reads>=2);
  check('short-composition-read-final-owner-'+revoke,extra(f).length===Number(!revoke)&&
   r.menuTarget.composition.nativeRequestSubmitted===!revoke&&(!revoke||r.menuTarget.composition.status==='composition-owner-changed-before-submit'));
 }
},'short-registration-reassert');
add('short cached signed tuple reasserts once without changing its queue',async()=>{
 const f=model({observableParams:true,globalA:true,single:true,cache:true,signed:true}),r=await f.send();base(f,r);supplement(f,r);
 check('short-cache-original-remains-zero',originalCalls(f).length===0);
 check('short-signed-source-preserved',extra(f)[0].queue[0]===f.composition.sourceA&&extra(f)[0].queue[0]<0);
},'short-registration-reassert');
add('short repeated open close uses one original key and zero close supplement',async()=>{
 const f=model({observableParams:true,globalA:true,single:true,cache:true});
 let r=await f.send();base(f,r);check('short-first-open-one',extra(f).length===1&&f.overlayMenu===2);
 r=await f.send();base(f,r,2);check('short-close-not-reasserted',extra(f).length===1&&f.overlayMenu===0&&!r.menuTarget.composition);
 r=await f.send();base(f,r,3);check('short-next-explicit-open-once',extra(f).length===2&&f.overlayMenu===2);
 check('short-no-extra-state-or-key-replay',f.keyCalls.length===3&&f.forced.length===0);
},'short-registration-reassert');
add('short final ownership change refuses the pending same tuple reassertion',async()=>{
 for(const [label,change]of [
  ['second-running-game',f=>f.composition.ui.m_runningAppIDs.push(730)],
  ['registered-appid',f=>++f.overlay.params.appid],
  ['native-window-api',f=>{f.composition.browser.SteamClient.Window={SetComposition(){throw Error('foreign write')}}}],
  ['same-cache-queue',f=>{f.composition.cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue[0]=730}],
 ]){
  const f=model({observableParams:true,globalA:true,single:true,cache:true,afterEnsure:f=>changeAtFinalFocus(f,change)}),r=await f.send();
  check('short-final-zero-extra-'+label,extra(f).length===0&&f.keyCalls.length===1&&f.forced.length===0);
  check('short-final-never-input-proof-'+label,r.menuTarget?.composition?.physicalInputProven!==true);
 }
},'short-registration-reassert');
add('short uncertain native setter stays once and keeps the original cache',async()=>{
 for(const options of [{throwSupplement:true},{promiseSupplement:true,rejectPromiseSupplement:true}]){
  const f=model({observableParams:true,...options,globalA:true,single:true,cache:true}),r=await f.send();base(f,r);supplement(f,r);
  await Promise.resolve();
  check('short-uncertain-once',extra(f).length===1&&r.menuTarget.composition.status==='per-browser-composition-uncertain');
  check('short-uncertain-not-input-ack',r.menuTarget.composition.inputCapabilityGranted===false&&r.menuTarget.composition.physicalInputProven===false);
 }
},'short-registration-reassert');
add('exact base alias multiple games inspection and no-op preserve original work',async()=>{
 const exact=model({observableParams:true,globalA:true,single:true,healthy:true}),er=await exact.send();base(exact,er);
 check('short-exact-no-supplement',er.ok&&extra(exact).length===0&&!exact.window.__ymccMenuGameAlias);
 const baseAlias=model({observableParams:true,globalA:true,single:true,cache:true}),w=baseAlias.overlay;
 baseAlias.proof.registeredAppid=2054970;baseAlias.proof.registeredGameid64='2054970';
 w.params.appid=2054970;w.params.gameid='2054970';w.params.browserInfo.m_unAppID=2054970;w.params.browserInfo.m_gameID='2054970';
 baseAlias.rows[0].appID=2054970;baseAlias.rows[0].gameID='2054970';
 const br=await baseAlias.send();base(baseAlias,br);check('short-legacy-base-alias-zero',br.ok&&extra(baseAlias).length===0&&br.menuTarget.composition.status==='composition-source-tuple-unchanged');
 const multi=model({observableParams:true,globalA:true,cache:true}),mr=await multi.send();base(multi,mr);check('short-multiple-games-zero',mr.ok&&extra(multi).length===0);
 const inspect=model({observableParams:true,globalA:true,single:true,cache:true}),ir=await inspect.send('menu.inspect');
 check('short-inspect-zero-key-native',ir.ok&&inspect.keyCalls.length===0&&inspect.composition.native.length===0);
 const noop=model({observableParams:true,globalA:true,single:true,cache:true,noop:true}),nr=await noop.send();base(noop,nr);
 check('short-noop-zero-supplement',nr.ok&&nr.runtimeAccepted===false&&extra(noop).length===0);
},'short-registration-reassert');

add('short QAM to MAIN preserves one same tuple reassert and original close',async()=>{
 const f=model({globalA:true,single:true,cache:true,homeComposition:true});
 let result=await f.send();base(f,result);check('short-home-qam-first',f.overlayMenu===2&&extra(f).length===1);
 result=await f.send('menu.button','main');base(f,result,2);
 check('short-home-switch-one-reassert',result.ok&&result.runtimeAccepted&&f.overlayMenu===1&&extra(f).length===2&&result.menuTarget.composition.sameTupleInputReassert===true);
 check('short-home-same-mode-queue-window',extra(f).every(x=>x.mode===2&&x.windowID===0xabc&&JSON.stringify(x.queue)===JSON.stringify([f.composition.overview.appid,769])));
 check('short-home-no-hidden-pulse',f.states.every(x=>x[1]===2));
 result=await f.send('menu.button','main');base(f,result,3);
 check('short-home-close-original-no-supplement',result.ok&&result.runtimeAccepted&&f.overlayMenu===0&&extra(f).length===2&&!result.menuTarget.composition);
 check('short-home-no-force-or-extra-key',f.forced.length===0&&f.keyCalls.length===3);
},'short-registration-home');

// Exact shipped focus coordinator class and ordinary bind decorator. Only the
// native window leaves and callback collection transport are controlled here.
function registeredFocus(options={}){
 const f=model({observableParams:true,globalA:true,single:true,cache:true,...options.model}),c=f.nav,m=f.manager;
 const original=environment.focusCoordinator,library=environment.focusLibrary;
 check('official-focus-library-decorator-pinned',library.decoratorSha256==='1d7b18ec8ec1e77156c06e5ad2e0e984f568215d22f1ec7521931cc16fd1ac75');
 const callbacks=()=>{const entries=[];return {Register(fn){entries.push(fn);return {Unregister:()=>{const i=entries.indexOf(fn);if(i>=0)entries.splice(i,1)}};},Dispatch(...args){for(const fn of [...entries])fn(...args)},get size(){return entries.length}};};
 class Cleanup {constructor(){this.fns=[]}Push(fn){this.fns.push(fn)}GetUnregisterFunc(){return()=>{for(const fn of this.fns.splice(0).reverse())fn()}}}
 const C=new Function('s','n','S','i','g','return (()=>{'+original.j+original.A+original.b+'return '+original.constructor+';})()')(
  {e0:Cleanup},{wT:assert},()=>{},{x9:(array,value)=>array.splice(array.indexOf(value),1)},()=>{});
 const decorate=new Function('return ('+library.decorator+');')();
 for(const key of ['OnTreeActivated','OnTreeDeactivated'])Object.defineProperty(C.prototype,key,decorate(C.prototype,key,Object.getOwnPropertyDescriptor(C.prototype,key)));
 const co=new C,root=c.RootWindow,native=[];
 const makeWindow=label=>({label,document:{activeElement:null},SteamClient:{Window:{
  MarkLastFocused(){native.push({kind:'mark',owner:label,self:this});options.onMark?.(f);if(options.throwMark)throw Error('mark-uncertain')},
  SetKeyFocus(value){native.push({kind:'key',owner:label,self:this,value});if(options.throwKey)throw Error('key-uncertain')}
 }}});
 Object.assign(root.SteamClient.Window,makeWindow('root').SteamClient.Window);
 const owner=root,treeWindow=options.popup?makeWindow('popup'):root,tree={m_Controller:m,m_context:c,m_window:treeWindow,m_valueIsMounted:{Value:false},
  OnActivateCallbacks:callbacks(),OnDeactivateCallbacks:callbacks(),OnChildTreesChangedCallbacks:callbacks(),ChildTrees:[]};
 Object.defineProperties(tree,Object.getOwnPropertyDescriptors(new Function('return ({'+[original.treeActive,original.treeContextActive,original.treeWindowContext,original.treeWindow].join(',')+'});')()));
 m.IsActiveNavTree=t=>c.m_LastActiveNavTree===t;m.IsActiveFocusNavTree=t=>c.m_LastActiveFocusNavTree===t;
 m.BIsInActiveContext=t=>t.WindowContext===m.m_ActiveContext;
 const unregister=co.RegisterNavTree('selected-tree',tree,{ownerWindow:owner});
 const row=co.FindTree(tree);f.window.g_WindowFocusCoordinator=co;
 const key=f.overlay.OnQuickAccessButtonPressed;
 f.overlay.OnQuickAccessButtonPressed=function(...args){
  const reply=key.apply(this,args);
  if(f.overlayMenu){c.m_LastActiveFocusNavTree=tree;c.m_LastActiveNavTree=tree;tree.m_valueIsMounted.Value=true;c.m_activeWindow=treeWindow;}
  options.afterKey?.(f);return reply;
 };
 Object.assign(f,{focus:{co,C,row,tree,owner,root,native,unregister,callbacks},focusOptions:options});
 return f;
}
add('registered original focus callback selects the held root or popup once',async()=>{
 for(const popup of [false,true]){
  const f=registeredFocus({popup}),r=await f.send();base(f,r);supplement(f,r);
  check('registered-focus-original-native-window',f.focus.native.length===2&&f.focus.native[0].kind==='mark'&&f.focus.native[1].kind==='key'&&f.focus.native[1].value===true);
  check('registered-focus-owner-this',f.focus.native.every(x=>x.owner==='root'&&x.self===f.focus.owner.SteamClient.Window));
  check('registered-focus-explicit-receipt',r.menuTarget.windowFocus?.callbackSubmitted===true&&r.menuTarget.windowFocus.status==='original-focus-callback-submitted');
  check('registered-focus-not-input-ack',r.menuTarget.windowFocus.physicalInputProven===false&&r.menuTarget.windowFocus.inputCapabilityGranted===false);
  check('registered-focus-original-registered-row',f.focus.co.FindTree(f.focus.tree)===f.focus.row&&f.focus.co.m_rgTrees.length===1);
 }
 const logical=registeredFocus({popup:true,model:{logicalBrowserApp:true,signed:true}}),logicalResult=await strict(logical);
 check('registered-focus-logical-browser-app-original-owner',logicalResult.ok&&logicalResult.keyDelivered&&logicalResult.runtimeAccepted&&
  logical.menu===0&&logical.overlayMenu===2&&logical.keyCalls.length===1&&logicalResult.menuTarget.windowFocus?.callbackSubmitted===true&&
  logical.focus.native.length===2&&logical.focus.native.every(call=>call.owner==='root')&&
  logicalResult.menuTarget.windowFocus.physicalInputProven===false);
 for(const variant of ['window-only','old-zero-window','foreign-queue','unbound-request','uncertain-composition','owner-changes-after-correction']){
  const f=registeredFocus({model:{promiseSupplement:variant==='uncertain-composition'},afterKey:f=>{
   const {cs,windows,sourceA,api}=f.composition;
   windows.m_mapAppWindows.get(sourceA).focusedWindowID=0xabc+1;
   if(variant==='old-zero-window')cs.m_eLastPushedToWebHelperCompositionState.windowID=0;
   if(variant==='foreign-queue')cs.m_eLastPushedToWebHelperCompositionState.appidCompositionQueue[0]=730;
   if(variant==='owner-changes-after-correction'){
    const set=api.SetComposition;
    // The original API reference is held before the button. Change the browser
    // only when the existing post-key read first reaches the second window.
    const row=windows.m_mapAppWindows.get(sourceA);let reads=0;
    Object.defineProperty(row,'focusedWindowID',{get(){
     if(++reads===3)f.overlay.BrowserWindow={};
     return 0xabc+1;
    }});
    check('corrected-focus-original-api-kept',api.SetComposition===set);
   }
  }});
  const r=await (variant==='unbound-request'?f.send():strict(f)),accepted=['window-only','old-zero-window'].includes(variant);
  check('corrected-focus-exactly-one-key-'+variant,r.ok&&r.runtimeAccepted&&f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
  check('corrected-focus-original-single-composition-'+variant,extra(f).length===1&&extra(f)[0].windowID===0xabc+1);
  check('corrected-focus-held-window-only-'+variant,(r.menuTarget.windowFocus?.callbackSubmitted===true)===accepted&&f.focus.native.length===(accepted?2:0));
  if(accepted)check('corrected-focus-never-physical-ack-'+variant,r.menuTarget.composition.sameGameWindowCorrection===true&&
   r.menuTarget.windowFocus.physicalInputProven===false&&f.focus.native.every(call=>call.owner==='root'));
 }
},'focus-handoff');
add('registered callback close retains the original deactivation lifecycle',async()=>{
 const f=registeredFocus({popup:true}),r=await f.send();check('registered-close-open-once',r.ok&&f.focus.native.length===2);
 const closed=await f.send();check('registered-close-no-extra-focus-write',closed.ok&&f.overlayMenu===0&&f.focus.native.length===2&&!closed.menuTarget.windowFocus);
 const next={...f.focus.tree,ChildTrees:[],BIsActive:()=>false,OnActivateCallbacks:f.focus.callbacks(),OnDeactivateCallbacks:f.focus.callbacks(),OnChildTreesChangedCallbacks:f.focus.callbacks()};const cleanup=f.focus.co.RegisterNavTree('same-window-next',next,{ownerWindow:f.focus.owner});
 f.focus.tree.OnDeactivateCallbacks.Dispatch(f.focus.tree,next);check('registered-internal-transfer-no-false',f.focus.native.length===2);
 f.focus.tree.OnDeactivateCallbacks.Dispatch(f.focus.tree,null);
 check('registered-original-deactivate-returns-focus',f.focus.native.length===3&&f.focus.native[2].kind==='key'&&f.focus.native[2].value===false&&f.focus.native[2].owner==='root');
 cleanup();f.focus.unregister();check('registered-original-unregister-returns-callbacks',f.focus.co.m_rgTrees.length===0&&f.focus.tree.OnActivateCallbacks.size===0&&f.focus.tree.OnDeactivateCallbacks.size===0);
},'focus-handoff');
add('unconfirmed registered context owner view and callback shapes perform no focus writes',async()=>{
 const variants=[
  ['foreign-owner',f=>{f.focus.row.browserContext={ownerWindow:{}}}],
  ['foreign-view',f=>{f.focus.row.browser={SetFocus(){throw Error('foreign browser view')}}}],
  ['accessor-view',f=>Object.defineProperty(f.focus.row,'browser',{get(){throw Error('must not read foreign getter')}})],
  ['foreign-context',f=>{f.focus.tree.m_context={}}],
  ['foreign-active-window',f=>{f.nav.m_activeWindow={}}],
  ['inactive-tree',f=>{f.focus.tree.m_valueIsMounted.Value=false}],
  ['duplicate-tree',f=>{f.focus.co.m_rgTrees.push({...f.focus.row})}],
  ['unknown-constructor',f=>{Object.defineProperty(f.focus.C.prototype,'constructor',{value:function Other(){}})}],
  ['unknown-bound-callback',f=>{const foreign=Object.create(f.focus.C.prototype);foreign.m_rgTrees=f.focus.co.m_rgTrees;Object.defineProperty(foreign,'OnTreeActivated',{value:function replaced(){throw Error('foreign callback')}});f.window.g_WindowFocusCoordinator=foreign}],
  ['unknown-coordinator-getter',f=>Object.defineProperty(f.focus.C.prototype,'OnTreeActivated',{get(){throw Error('foreign getter')}})]
 ];
 for(const [label,change]of variants){const f=registeredFocus({popup:true,afterKey:change}),r=await f.send();check('registered-reject-'+label,r.ok&&f.keyCalls.length===1&&f.focus.native.length===0&&r.menuTarget.windowFocus?.callbackSubmitted===false)}
},'focus-handoff');
add('final registered owner revocation prevents the pending focus action',async()=>{
 for(const [kind,state] of [['open',2],['close',0],['guide',1]]){
  let reads=0;
  const f=registeredFocus({popup:true,afterKey:f=>{
   write(2);
   const cs=f.composition.cs,read=cs.GetOverridingComposition;
   cs.GetOverridingComposition=function(){
    const value=read.call(this);
    if(++reads===2)write(state); // After the final ordinary menu read, before the supplement.
    return value;
   };
  }}),m=f.overlay.MenuStore;
  m.GetOpenSideMenu=({GetOpenSideMenu(){return this.m_eOpenSideMenu}}).GetOpenSideMenu;
  m.m_eOpenSideMenu=0;
  function write(value){m.m_eOpenSideMenu=value;f.setOverlayMenu(value);}
  const r=await strict(f),open=state===2;
  check('composition-final-menu-state-keeps-original-key-'+kind,reads>=2&&r.ok&&r.keyDelivered&&
   f.keyCalls.length===1&&f.menu===0&&f.overlayMenu===state&&r.menu===state&&r.runtimeAccepted===open);
  check('composition-final-menu-state-no-stale-supplement-'+kind,extra(f).length===Number(open)&&
   r.menuTarget.composition?.nativeRequestSubmitted===open&&f.focus.native.length===(open?2:0)&&
   (!open||r.menuTarget.windowFocus?.callbackSubmitted===true));
 }
 for(const [label,change]of [
  ['active-window',f=>{f.nav.m_activeWindow=f.focus.root}],
  ['active-focus-tree',f=>{f.nav.m_LastActiveFocusNavTree={}}],
  ['active-context',f=>{f.manager.m_ActiveContext={}}],
  ['menu-store',f=>{f.overlay.MenuStore={GetOpenSideMenu:()=>0}}]
 ]){
  let reads=0;
  const f=registeredFocus({popup:true,afterKey:f=>{
   const read=f.focus.tree.BIsContextActive;
   f.focus.tree.BIsContextActive=function(){
    const value=read.call(this);
    if(++reads===2)change(f);
    return value;
   };
  }}),r=await strict(f);
  check('registered-keep-one-original-key-after-'+label,f.keyCalls.length===1&&f.menu===0&&f.overlayMenu===2);
  check('registered-no-stale-focus-after-'+label,reads>=2&&f.focus.native.length===0&&
   r.menuTarget.windowFocus?.callbackSubmitted===false&&r.menuTarget.windowFocus.reason==='registered-focus-owner-changed-before-callback');
 }
 for(const [kind,state] of [['data-open',2],['data-close',0],['mobx-switch',1]]){
  let reads=0;
  const f=registeredFocus({popup:true,afterKey:f=>{
   write(2);
   const read=f.focus.tree.BIsContextActive;
   f.focus.tree.BIsContextActive=function(){
    const value=read.call(this);
    if(++reads===2)write(state);
    return value;
   };
  }}),m=f.overlay.MenuStore;
  // Use the method shape shipped by Steam, not a named function declaration.
  m.GetOpenSideMenu=({GetOpenSideMenu(){return this.m_eOpenSideMenu}}).GetOpenSideMenu;
  const key=Symbol('mobx administration');
  const cell={value_:0,dehancer:undefined,reportObserved(){},get:function(){return this.reportObserved(),this.dehanceValue(this.value_)},dehanceValue:function(j){return this.dehancer!==void 0?this.dehancer(j):j}};
  const mobx=kind.startsWith('mobx-');
  if(mobx){
   m[key]={target_:m,values_:new Map([['m_eOpenSideMenu',cell]]),getObservablePropValue_:function(m){return this.values_.get(m).get()}};
   Object.defineProperty(m,'m_eOpenSideMenu',{get:new Function('W','g','return function(){return this[W].getObservablePropValue_(g)}')(key,'m_eOpenSideMenu')});
  }else m.m_eOpenSideMenu=0;
  function write(value){if(mobx)cell.value_=value;else m.m_eOpenSideMenu=value;f.setOverlayMenu(value);}
  const r=await strict(f),open=state===2;
  check('registered-same-store-keeps-one-key-'+kind,r.ok&&r.keyDelivered&&f.keyCalls.length===1&&f.menu===0&&f.overlayMenu===state);
  check('registered-same-store-no-stale-focus-'+kind,reads>=2&&f.focus.native.length===(open?2:0)&&
   r.menuTarget.windowFocus?.callbackSubmitted===open&&r.runtimeAccepted===open&&r.menu===state);
 }
 for(const [label,change]of [
  ['game-account',f=>{f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43}}],
  ['new-game',f=>f.ui.m_runningAppIDs.push(730)],
  ['row-owner',f=>{f.focus.row.browserContext.ownerWindow={}}],
  ['native-owner',f=>{f.focus.owner.SteamClient.Window={MarkLastFocused(){throw Error('foreign')},SetKeyFocus(){throw Error('foreign')}}}]
 ]){
  let reads=0;const f=registeredFocus({popup:true,afterKey:f=>{const read=f.focus.tree.BIsContextActive;f.focus.tree.BIsContextActive=function(){const value=read.call(this);if(++reads===2)change(f);return value}}}),r=await f.send();
  check('registered-final-revoke-'+label,f.focus.native.length===0&&f.keyCalls.length===1&&r.menuTarget.windowFocus?.callbackSubmitted===false);
 }
 for(const kind of ['unchanged','owner-replaced','row-replaced','lookup-replaced']){
  let reads=0,armed=false,observed=false,foreignCalls=0;
  const f=registeredFocus({popup:true,afterKey:f=>{
   const tree=f.focus.tree,test=tree.BIsContextActive;
   tree.BIsContextActive=function(){const active=test.call(this);if(++reads===2)armed=true;return active};
   const id=f.overlay.MainRunningAppID;
   Object.defineProperty(f.overlay,'MainRunningAppID',{configurable:true,get(){
    if(armed&&!observed){
     observed=true;
     const other={SteamClient:{Window:{MarkLastFocused(){++foreignCalls},SetKeyFocus(){++foreignCalls}}}};
     if(kind==='owner-replaced')f.focus.row.browserContext.ownerWindow=other;
     if(kind==='row-replaced')f.focus.co.m_rgTrees[0]={...f.focus.row,browserContext:{ownerWindow:other}};
     if(kind==='lookup-replaced')f.focus.co.FindTree=()=>({...f.focus.row,browserContext:{ownerWindow:other}});
    }
    return id;
   }});
  }}),r=await strict(f),current=kind==='unchanged';
  check('registered-final-registration-original-key-'+kind,observed&&r.ok&&r.keyDelivered&&r.runtimeAccepted&&
   f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
  check('registered-final-registration-native-owner-'+kind,foreignCalls===0&&f.focus.native.length===(current?2:0)&&
   r.menuTarget.windowFocus?.callbackSubmitted===current&&
   (current||r.menuTarget.windowFocus.reason==='registered-focus-owner-changed-before-callback'));
 }
 for(const revoke of [false,true]){
  let reads=0;
  const f=registeredFocus({popup:true,afterKey:f=>{
   const read=f.focus.tree.BIsContextActive;
   f.focus.tree.BIsContextActive=function(){
    const value=read.call(this);
    if(++reads===2&&revoke)f.overlay.MainRunningAppID=730;
    return value;
   };
  }}),r=await strict(f);
  check('registered-focus-read-keeps-original-result-'+revoke,r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===2&&f.menu===0&&f.keyCalls.length===1&&extra(f).length===1&&reads>=2);
  check('registered-focus-read-final-composition-owner-'+revoke,f.focus.native.length===(!revoke?2:0)&&
   r.menuTarget.windowFocus?.callbackSubmitted===!revoke&&(!revoke||r.menuTarget.windowFocus.reason==='registered-focus-owner-changed-before-callback'));
 }
},'focus-handoff');
add('uncertain original focus callback is never retried or converted to key replay',async()=>{
 for(const flags of [{throwMark:true},{throwKey:true}]){
  const f=registeredFocus({popup:true,...flags}),r=await f.send();
  check('registered-focus-uncertain-once',r.ok&&r.menuTarget.windowFocus?.callbackSubmitted===true&&r.menuTarget.windowFocus.status==='original-focus-callback-uncertain');
  check('registered-focus-uncertain-native-count',f.focus.native.length===(flags.throwMark?1:2)&&f.keyCalls.length===1&&f.forced.length===0);
  check('registered-focus-uncertain-original-menu-truth',r.runtimeAccepted===true&&f.overlayMenu===2&&r.menuTarget.windowFocus.inputCapabilityGranted===false);
 }
},'focus-handoff');
add('exact multiple inspect no-op base alias and uncertain composition never enter focus action',async()=>{
 for(const modelOptions of [{healthy:true},{single:false},{noop:true},{throwSupplement:true},{promiseSupplement:true,rejectPromiseSupplement:true}]){
  const f=registeredFocus({model:modelOptions}),r=await f.send();await Promise.resolve();
  check('registered-focus-excluded-model',r.ok&&f.focus.native.length===0&&!r.menuTarget.windowFocus);
 }
 const inspect=registeredFocus(),ir=await inspect.send('menu.inspect');check('registered-focus-inspect-zero',ir.ok&&inspect.keyCalls.length===0&&inspect.focus.native.length===0&&!ir.menuTarget.windowFocus);
 const f=registeredFocus(),w=f.overlay;f.proof.registeredAppid=2054970;f.proof.registeredGameid64='2054970';
 w.params.appid=2054970;w.params.gameid='2054970';w.params.browserInfo.m_unAppID=2054970;w.params.browserInfo.m_gameID='2054970';f.rows[0].appID=2054970;f.rows[0].gameID='2054970';
 const r=await f.send();check('registered-focus-base-alias-zero',r.ok&&f.focus.native.length===0&&!r.menuTarget.windowFocus);
},'focus-handoff');

// Original coordinator is window-local. Model the field's four unrelated
// evaluation-global rows while the selected tree lives in a held root/popup.
function scopedCoordinator(f,placement='root'){
 const {C,co,tree,root,callbacks}=f.focus,other=new C;
 for(let i=0;i<4;++i){
  const t={ChildTrees:[],BIsActive:()=>false,OnActivateCallbacks:callbacks(),OnDeactivateCallbacks:callbacks(),OnChildTreesChangedCallbacks:callbacks()};
  other.RegisterNavTree('unrelated-'+i,t,{ownerWindow:f.window});
 }
 f.window.g_WindowFocusCoordinator=other;
 const target=placement==='root'?root:tree.Window;
 Object.defineProperty(target,'g_WindowFocusCoordinator',{value:co,writable:true,configurable:true});
 return {other,target,selected:co};
}
add('held root or active popup coordinator owns the original registered tree',async()=>{
 for(const placement of ['root','popup']){
  const f=registeredFocus({popup:true}),scoped=scopedCoordinator(f,placement),r=await f.send();
  check('scoped-old-evaluation-has-four-unrelated-rows',scoped.other.m_rgTrees.length===4&&scoped.other.FindTree(f.focus.tree)===undefined);
  check('scoped-held-coordinator-native-once',f.focus.native.length===2&&f.focus.native[0].kind==='mark'&&f.focus.native[1].kind==='key'&&f.focus.native[1].value===true&&f.focus.native.every(x=>x.owner==='root'));
  const receipt=r.menuTarget.windowFocus,selected=receipt.coordinatorSelection;
  check('scoped-original-callback-receipt',r.ok&&receipt.callbackSubmitted===true&&receipt.status==='original-focus-callback-submitted');
  check('scoped-exact-origin-selected',selected.uniqueRegisteredCoordinators===1&&selected.selectedOrigins.includes(placement==='root'?'receiver-root':'active-tree-window'));
  check('scoped-three-or-less-windows',selected.maximumWindows===3&&selected.candidates.length<=3&&selected.candidates.some(x=>x.origins.includes('evaluation-window')&&x.registeredTreeCount===4&&x.findReturnedRow===false));
  check('scoped-original-row-and-own-bound-preserved',f.focus.co.FindTree(f.focus.tree)===f.focus.row&&Object.getOwnPropertyDescriptor(f.focus.co,'OnTreeActivated').configurable===false);
 }
},'focus-coordinator-scope');
add('coordinator identity deduplicates and distinct matching registrations refuse action',async()=>{
 const same=registeredFocus({popup:true});same.focus.root.g_WindowFocusCoordinator=same.focus.co;same.focus.tree.Window.g_WindowFocusCoordinator=same.focus.co;
 const sr=await same.send();check('scoped-same-object-once',sr.ok&&same.focus.native.length===2&&sr.menuTarget.windowFocus.coordinatorSelection.uniqueRegisteredCoordinators===1);
 const f=registeredFocus({popup:true}),second=new f.focus.C;
 second.RegisterNavTree('same-tree-other-coordinator',f.focus.tree,{ownerWindow:f.focus.root});f.focus.root.g_WindowFocusCoordinator=second;
 const r=await f.send();check('scoped-distinct-coordinators-refused',r.ok&&f.focus.native.length===0&&r.menuTarget.windowFocus.callbackSubmitted===false&&r.menuTarget.windowFocus.reason==='registered-tree-coordinator-ambiguous');
 check('scoped-no-extra-key-force',f.keyCalls.length===1&&f.forced.length===0);
},'focus-coordinator-scope');
add('late held coordinator registration and owner replacement revoke pending action',async()=>{
 for(const [label,change]of [
  ['slot',f=>{f.focus.root.g_WindowFocusCoordinator=new f.focus.C}],
  ['second-registration',f=>{f.window.g_WindowFocusCoordinator.m_rgTrees.push({name:'late-foreign-registration',tree:f.focus.tree,browserContext:{ownerWindow:f.focus.root}})}],
  ['selected-row',f=>{f.focus.co.m_rgTrees.splice(0)}],
  ['selected-constructor',f=>{Object.defineProperty(f.focus.C.prototype,'constructor',{value:function Changed(){}})}]
 ]){
  let reads=0;const f=registeredFocus({popup:true,afterKey:f=>{const original=f.focus.tree.BIsContextActive;f.focus.tree.BIsContextActive=function(){const value=original.call(this);if(++reads===2)change(f);return value}}});scopedCoordinator(f,'root');
  const r=await f.send();check('scoped-final-revocation-'+label,f.keyCalls.length===1&&f.focus.native.length===0&&r.menuTarget.windowFocus.callbackSubmitted===false&&r.menuTarget.windowFocus.reason==='registered-focus-owner-changed-before-callback');
 }
},'focus-coordinator-scope');
add('missing and accessor registration rows report the actual refusal without focus writes',async()=>{
 const absent=registeredFocus({popup:true});scopedCoordinator(absent,'root');absent.focus.co.m_rgTrees.splice(0);
 let r=await absent.send();check('scoped-no-registration-zero-action',r.ok&&absent.focus.native.length===0&&r.menuTarget.windowFocus.reason==='registered-tree-unconfirmed'&&r.menuTarget.windowFocus.coordinatorSelection.uniqueRegisteredCoordinators===0);
 const f=registeredFocus({popup:true});scopedCoordinator(f,'root');let readCount=0;
 Object.defineProperty(f.focus.row,'tree',{get(){++readCount;return f.focus.tree},configurable:true});
 r=await f.send();const observation=r.menuTarget.windowFocus.coordinatorSelection.candidates.find(x=>x.origins.includes('receiver-root'));
 check('scoped-accessor-slot-refusal-distinguished',r.ok&&f.focus.native.length===0&&observation.findReturnedRow===null&&observation.unverifiedRowCount===1&&observation.status==='registration-tree-slot-unverified'&&r.menuTarget.windowFocus.reason==='coordinator-scope-incomplete');
 check('scoped-row-only-read-by-original-FindTree',readCount===0&&f.keyCalls.length===1);
},'focus-coordinator-scope');

add('present unverified coordinator cannot be omitted from held-window uniqueness',async()=>{
 for(const kind of ['accessor-slot','null-slot','unknown-profile']){
  const f=registeredFocus({popup:true});const scoped=scopedCoordinator(f,'root');let getterReads=0;
  if(kind==='accessor-slot')Object.defineProperty(f.focus.tree.Window,'g_WindowFocusCoordinator',{get(){++getterReads;return scoped.selected},configurable:true});
  if(kind==='null-slot')f.focus.tree.Window.g_WindowFocusCoordinator=null;
  if(kind==='unknown-profile')f.focus.tree.Window.g_WindowFocusCoordinator={m_rgTrees:[]};
  const r=await f.send();
  check('scope-incomplete-refuses-'+kind,r.ok&&f.focus.native.length===0&&r.menuTarget.windowFocus.callbackSubmitted===false&&r.menuTarget.windowFocus.reason==='coordinator-scope-incomplete');
  check('scope-unknown-getter-not-read-'+kind,getterReads===0&&f.keyCalls.length===1&&f.forced.length===0);
 }
},'focus-scope-r2');
add('final selected own-data row cannot be replaced by accessor and equal match count',async()=>{
 let treeReads=0,contextReads=0;
 const f=registeredFocus({popup:true,afterKey:f=>{const read=f.focus.tree.BIsContextActive;f.focus.tree.BIsContextActive=function(){const active=read.call(this);if(++contextReads===2){Object.defineProperty(f.focus.row,'tree',{get(){++treeReads;return f.focus.tree},configurable:true});f.focus.co.m_rgTrees.push({name:'replacement-data-row',tree:f.focus.tree,browserContext:f.focus.row.browserContext});}return active}}});
 scopedCoordinator(f,'root');const r=await f.send();
 check('final-row-exact-data-required',r.ok&&f.focus.native.length===0&&r.menuTarget.windowFocus.callbackSubmitted===false&&r.menuTarget.windowFocus.reason==='registered-focus-owner-changed-before-callback');
 check('final-row-accessor-never-invoked',treeReads===0&&f.keyCalls.length===1&&f.forced.length===0);
},'focus-scope-r2');

// Actual source tree OnActivate and module91780 hook; React, DOM and native
// BrowserView are controlled transports. No hardware input success is inferred.
function popupActivation(options={}){
 const f=model({observableParams:true,globalA:true,single:true,cache:true,...options.model}),c=f.nav,m=f.manager;
 const Dispatcher=new Function('l','return ('+"class o{m_vecCallbacks=[];Register(s){return this.m_vecCallbacks.push(s),{Unregister:()=>{l.x9(this.m_vecCallbacks,s)}}}Dispatch(...s){for(const c of Array.from(this.m_vecCallbacks))c(...s)}ClearAllCallbacks(){this.m_vecCallbacks=[]}CountRegistered(){return this.m_vecCallbacks.length}static PromiseFromAny(s){return new Promise(c=>{let z=[];const f=()=>{z.forEach(g=>g.Unregister()),c()};for(const g of s)z.push(g.Register(f))})}}"+');')({x9(list,value){const i=list.indexOf(value);if(i>=0)list.splice(i,1)}});
 const callbacks=()=>new Dispatcher;
 const methods=new Function('performance','return ({'+Object.values(environment.popupTree).join(',')+'});')(performance);
 const proto={...methods,get id(){return this.m_ID},get Root(){return this.m_Root},get Window(){return this.m_window},get WindowContext(){return this.m_context}};
 const root=c.RootWindow,popup={document:{}};popup.document.defaultView=popup;
 const NodeClass=class {get isConnected(){return this.nativeConnected}};popup.Node=NodeClass;
 const element=Object.assign(new NodeClass,{ownerDocument:popup.document,nativeConnected:true});
 const tree=Object.assign(Object.create(proto),{m_ID:'QuickAccess-NA',m_Controller:m,m_context:c,m_window:popup,
  m_valueIsMounted:{Value:true},m_bIsEnabled:true,m_Root:{m_Tree:null,m_element:element},
  m_onActivateCallbacks:callbacks(),m_onActiveFocusStateChangedCallbacks:callbacks(),m_lastFocusNode:null});
 tree.m_Root.m_Tree=tree;element.__nav_tree=tree;
 m.IsActiveNavTree=t=>t===c.m_LastActiveNavTree;m.IsActiveFocusNavTree=t=>t===c.m_LastActiveFocusNavTree;
 m.BIsInActiveContext=t=>t.m_context===m.m_ActiveContext;
 c.m_rgGamepadNavigationTrees=[tree];
 const calls=[],view={SetTouchGesturesToCancel(){},SetFocus(value){calls.push({value,self:this});if(options.throwFocus)throw Error('uncertain native view focus')}};
 let popupOwner={GetBrowserView:()=>view,GetViewWindow:()=>popup};
 let container,hookTuples=[];
 if(options.nativeFocusData){
  // Controlled generic DOM/native transports stringify as native via Proxy.
  // These are explicit fixture leaves, not real DOM or Steam input evidence.
  const native=fn=>new Proxy(fn,{});
  Object.defineProperties(NodeClass.prototype,{
   ownerDocument:{get:native(function(){return this.nativeDocument}),configurable:true},
   isConnected:{get:native(function(){return this.nativeConnected}),configurable:true},
   contains:{value:native(function(node){return this.nativeChild===node}),configurable:true}
  });
  delete element.ownerDocument;element.nativeDocument=popup.document;
  container=Object.assign(new NodeClass,{nativeConnected:true,nativeDocument:popup.document,nativeChild:element});
  const originalFocus=view.SetFocus;
  view.SetFocus=native(function(value){const r=Reflect.apply(originalFocus,this,[value]);options.nativeFocusMutation?.(f);if(options.promiseFocus)return Promise.resolve('native-unconfirmed');return r});
  const Owner=new Function('return ('+environment.popupNativeFocus.owner+');')();
  popupOwner=new Owner;Object.assign(popupOwner,{m_viewWindow:popup,m_rootElement:container,m_browserView:view});
 }

 const hook=new Function('e','a','r','o','i','n','s','c','l','u','return ('+environment.popupBrowserViewHook+');')(
  {ch:()=>options.nativeFocusData?Object.assign(f.overlay.MenuStore,{ToggleSideMenu(menu,open){check('original-popup-toggle-same-menu',menu===2&&open===true&&f.overlayMenu===2)}}):({ToggleSideMenu(menu,open){check('original-popup-toggle-same-menu',menu===2&&open===true&&f.overlayMenu===2)}})},
  {$2:()=>({BrowserWindow:root})},{useEffect(fn){fn()},useCallback:(fn,deps)=>{hookTuples.push([fn,deps]);return fn}},
  {XX:{RegisterChildWindow(){return()=>{}}}},{},{nN:()=>c},{},{wy:1},{},
  {Fx:()=>()=>{f.activationTail=(f.activationTail??0)+1}});
 const original=hook(2,popupOwner);
 tree.m_onActivateCallbacks.Register((...args)=>{f.previousTree=args[1]});
 let subscription;
 const commitCaptured=(active,alreadyCommitted)=>{
  subscription?.Unregister();
  const activateCallback=alreadyCommitted??new Function('zt','Tr','return ('+environment.popupOriginalActivatedCallback+');')(active,original.fnOnFocusNavActivated);
  subscription=tree.m_onActivateCallbacks.Register(activateCallback);f.capturedPopupCallback=activateCallback;
 };
 commitCaptured(options.capturedActive!==false);
 const key=f.overlay.OnQuickAccessButtonPressed;
 f.overlay.OnQuickAccessButtonPressed=function(...args){const reply=key.apply(this,args);
  if(f.overlayMenu){c.m_LastActiveFocusNavTree=tree;c.m_LastActiveNavTree=tree;c.m_activeWindow=popup;}
  if(f.overlayMenu===2&&options.commitOnTask)setTimeout(()=>{
   ++f.layoutCommitCount;commitCaptured(true,f.popupNativeData?.currentCallback);options.afterCommit?.(f);
  },0);
  options.afterKey?.(f);return reply;
 };
 f.layoutCommitCount=0;
 Object.assign(f,{popupActivation:{tree,proto,popup,element,calls,view,original,root}});
 if(options.nativeFocusData){
  const profiles=environment.popupNativeFocus;
  const makeType=text=>new Function('return ('+text+');')();
  const fiber=(tag,type,stateNode=null,memoizedProps={})=>({tag,type,stateNode,memoizedProps,memoizedState:null,child:null,sibling:null,return:null,alternate:null});
  const leaf=fiber(5,'div',element),b2=fiber(0,makeType(profiles.b2)),ye=fiber(0,makeType(profiles.ye));
  const portal=fiber(4,null,{containerInfo:container}),parent=fiber(15,makeType(profiles.parent)),rootFiber=fiber(3,null);
  const active=options.currentActive!==false,focus=original.fnOnFocusNavActivated;
  const currentCallback=active===(options.capturedActive!==false)?f.capturedPopupCallback:new Function('zt','Tr','return ('+profiles.subscriber+');')(active,focus);
  ye.memoizedProps={active,onFocusNavActivated:focus};ye.memoizedState={memoizedState:[currentCallback,[active,focus]],next:null};
  b2.memoizedProps={navID:'QuickAccess-NA',onActivated:currentCallback,navTreeRef:{current:tree}};
  const focusTuple=hookTuples.find(row=>row[0]===focus);assert(focusTuple);
  parent.memoizedState={memoizedState:focusTuple,next:null};rootFiber.stateNode={current:rootFiber};
  const path=[leaf,b2,ye,portal,parent,rootFiber];for(let i=0;i<path.length-1;++i){path[i].return=path[i+1];path[i+1].child=path[i];}
  Object.defineProperty(element,'__reactFiber$controlled',{value:leaf,writable:true,configurable:true});
  f.popupNativeData={leaf,b2,ye,portal,parent,rootFiber,container,owner:popupOwner,currentCallback};
 }

 // Controlled second CDP evaluation; native admission is tested by its owner.
 const originalSend=f.send;
 f.send=async(...args)=>{
  const r=await originalSend(...args),a=r.menuTarget?.windowFocus?.menuTreeActivation;
  if(a?.status==='pending-browser-task'&&options.nativeFollowup!==false){
   f.firstStageCalls=calls.length;f.pendingTicket=a.ticket;
   await new Promise(resolve=>setTimeout(resolve,0));
   const next=await f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:a.ticket});
   f.followupResult=next;if(next.menuPopupActivation)r.menuTarget.windowFocus.menuTreeActivation=next.menuPopupActivation;
  }return r;
 };return f;
}
add('original game wake input must not raise over an open verified game QAM',async()=>{
 for(const variant of ['open','followed','replaced-menu-store','closed']){
  const f=popupActivation({nativeFocusData:true}),r=await strict(f);
  const activation=r.menuTarget?.windowFocus?.menuTreeActivation;
  check('wake-qam-open-'+variant,r.ok&&r.keyDelivered&&r.runtimeAccepted&&activation?.status==='pending-browser-task'&&
   f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:activation.ticket});
  if(variant==='followed'){
   check('wake-qam-continuation-consumed',(await observe()).menuPopupActivation.callbackSubmitted===true);
   f.advance(4100); // Protect the live menu after both the edge and ticket expire.
  }
  const focus=f.window.FocusedAppWindowStore;
  Object.assign(f.main,{IsGamepadUIOverlayWindow:()=>false,IsDesktopOverlayWindow:()=>false,IsControllerConfiguratorWindow:()=>false});
  f.ui.GetFocusedWindowInstance=()=>f.main;f.windows.BHasStandaloneKeyboard=()=>false;
  Object.assign(focus,{GetFocusedAppID:()=>413080,GetFocusedOverlayAppID:()=>0});
  f.window.controllerConfiguratorStore={EditingConfigurationAppId:0,EditedConfiguration:null,PreviewedConfiguration:null,
   IsUpdatingEditingConfiguration:false,m_nEditNumber:0,m_nLastSavedEditNumber:0};
  f.window.ControllerStore={GetControllers:()=>[{nControllerIndex:15,eControllerType:2}]};
  let raises=0;f.client.Apps={RaiseWindowForGame(id){assert.equal(id,f.proof.gameid64);++raises;}};
  const wake=()=>f.fn({operation:'sleep.input-resume',account:f.proof.account,appids:[f.proof.appid],originalWindowReturn:true,
   originalTarget:{basis:'current-association',appid:f.proof.appid,pid:f.proof.gamePid,created:f.proof.gameCreated}});
  if(variant==='replaced-menu-store')f.overlay.MenuStore={GetOpenSideMenu:()=>0};
  if(variant==='closed'){
   const close=await strict(f);
   check('wake-qam-close-original',close.ok&&close.keyDelivered&&f.overlayMenu===0&&f.keyCalls.length===2);
  }
  const protectedMenu=variant==='open'||variant==='followed',outcome=await wake();
  check('wake-qam-raise-count-'+variant,raises===Number(!protectedMenu));
  if(protectedMenu)check('wake-qam-defer-original-'+variant,!outcome.ok&&!outcome.mutated&&outcome.stage==='sleep-inspect'&&outcome.reason==='steam-interactive-ui-active'&&f.overlayMenu===2&&f.menu===0&&f.keyCalls.length===1);
  else check('wake-qam-idle-original-'+variant,outcome.mutated&&outcome.actionAcknowledged&&outcome.verificationPending&&outcome.gameInput==='not-tested');
  if(variant==='closed'){
   const expired=await observe();
   check('wake-qam-old-ticket-inert',expired.menuPopupActivation.callbackSubmitted===false&&f.keyCalls.length===2&&f.overlayMenu===0);
   const reopened=await strict(f);
   check('wake-qam-fresh-press-same-game',reopened.ok&&reopened.keyDelivered&&f.overlayMenu===2&&f.menu===0&&f.keyCalls.length===3&&raises===1);
  }
 }
},'wake-qam-handoff');
add('original game wake input leaves an existing exact game QAM open',async()=>{
 for(const variant of ['open','wrapped-open','closed','hidden-composition','different-full-id','wrong-host-key','duplicate','store-replaced','no-cache','focus-changed-on-read']){
  const f=identityFixture({healthy:true}),{appid,gameid64,gamePid,gameCreated,hostPid,account}=f.proof,w=f.overlay;
  const ui=f.window.SteamUIStore,ws=ui.WindowStore,overview=f.window.appStore.m_mapApps.get(appid);
  w.MainRunningAppID=appid;w.MainRunningApp=overview;
  const opened=await strict(f);
  check('wake-exact-open-'+variant,opened.ok&&opened.keyDelivered&&opened.runtimeAccepted&&f.overlayMenu===2&&
   f.menu===0&&f.keyCalls.length===1&&!f.window.__ymccMenuGameAlias);
  Object.assign(f.main,{IsGamepadUIOverlayWindow:()=>false,IsDesktopOverlayWindow:()=>false,IsControllerConfiguratorWindow:()=>false});
  ui.GetFocusedWindowInstance=()=>f.main;ws.BHasStandaloneKeyboard=()=>false;ui.m_WindowStore=ws;
  f.window.FocusedAppWindowStore={GetFocusedAppID:()=>413080,GetFocusedOverlayAppID:()=>0};
  f.window.controllerConfiguratorStore={EditingConfigurationAppId:0,EditedConfiguration:null,PreviewedConfiguration:null,
   IsUpdatingEditingConfiguration:false,m_nEditNumber:0,m_nLastSavedEditNumber:0};
  f.window.ControllerStore={GetControllers:()=>[{nControllerIndex:15,eControllerType:2}]};
  let raises=0,forbiddenReads=0;
  f.client.Apps={RaiseWindowForGame(id){assert.equal(id,gameid64);++raises;}};
  ws.GetOverlayInstances=()=>{++forbiddenReads;throw Error('aggregate getter');};
  const hostMap=new Map([[variant==='wrong-host-key'?hostPid+1:hostPid,w]]);
  if(variant==='duplicate')hostMap.set(hostPid+1,{...w,params:{...w.params,browserInfo:{...w.params.browserInfo,m_unPID:hostPid+1}}});
  if(variant==='wrapped-open')ws.m_mapOverlayPopupByPID={data_:new Map([[hostPid,{value_:w}]])};
  else if(variant!=='no-cache')ws.m_mapOverlayPopupByPID=hostMap;
  if(variant==='closed')f.setOverlayMenu(0);
  if(variant==='hidden-composition')w.CompositionStateStore.GetCompositionState=()=>0;
  if(variant==='different-full-id')w.params.browserInfo.m_gameID='730';
  if(variant==='store-replaced')w.MenuStore.GetOpenSideMenu=()=>{w.MenuStore={GetOpenSideMenu:()=>0};return 2;};
  if(variant==='focus-changed-on-read')w.MenuStore.GetOpenSideMenu=()=>{f.window.FocusedAppWindowStore.GetFocusedAppID=()=>730;return 0;};
  const priorStates=f.states.length,priorReads=f.nativeReads;
  const r=await f.fn({operation:'sleep.input-resume',account,appids:[appid],originalWindowReturn:true,
   originalTarget:{basis:'current-association',appid,pid:gamePid,created:gameCreated}});
  const protect=variant==='open'||variant==='wrapped-open';
  const focusChanged=variant==='focus-changed-on-read';
  check('wake-exact-raise-'+variant,raises===Number(!protect&&!focusChanged)&&forbiddenReads===0&&f.states.length===priorStates&&
   f.nativeReads===priorReads&&f.keyCalls.length===1&&!f.window.__ymccMenuGameAlias);
  check('wake-exact-receipt-'+variant,protect?!r.ok&&!r.mutated&&r.reason==='steam-interactive-ui-active':
   focusChanged?!r.ok&&!r.mutated&&r.reason==='steam-input-state-changed':
    r.mutated&&r.actionAcknowledged&&r.verificationPending&&r.gameInput==='not-tested');
 }
},'wake-qam-handoff');
add('ROG two live instances keep the original foreground receiver for Home and QAM',async()=>{
 const app=3648250230,full='15669115425508032512';
 for(const home of [true,false])for(const first of [true,false])for(const kind of
  ['running','stopped','reverse','missing','wrong-id','wrong-other','wrong-browser','same-pid','third','replaced','expired']){
  const f=identityFixture({registration:{logical:app,full,registered:full,app}});
  const [pid,host,browser,otherPid,otherHost,otherBrowser]=first?
   [14688,19600,3145731,21488,3124,3473418]:[21488,3124,3473418,14688,19600,3145731];
  Object.assign(f.proof,{steamPid:13244,steamCreated:'1',gamePid:pid,gameCreated:'4',hostPid:host,hostCreated:'5',browserId:browser});
  const ui=f.window.SteamUIStore,w=f.overlay,card=f.window.appStore.m_mapApps.get(app);
  Object.assign(w.params.browserInfo,{m_unPID:host,m_nBrowserID:browser});
  Object.assign(f.rows[0],{unPID:host,nBrowserID:browser});
  const other={...f.rows[0],unPID:otherHost,nBrowserID:otherBrowser};
  if(kind==='reverse')f.rows.unshift(other);else f.rows.push(other);
  if(kind==='third')f.rows.push({...other,unPID:999,nBrowserID:998});
  ui.ActiveWindowInstance=w;
  w.MainRunningAppID=app;w.MainRunningApp=card;
  if(kind==='stopped'){
   ui.m_runningAppIDs=[];card.local_per_client_data.display_status=11;
   w.BrowserWindow={browserInfo:w.params.browserInfo,closed:false,document:{visibilityState:'hidden'},
    SteamClient:{Window:{SetComposition(){throw Error('no shared display write')}}}};
  }
  if(kind==='wrong-id')other.appID=730;
  if(kind==='wrong-other')other.unPID=999;
  if(kind==='expired')f.onRead=()=>f.advance(3001);
  let lookups=0;
  ui.WindowStore.GetInstanceForPID=p=>p===host&&!(++lookups>1&&kind==='replaced')?w:null;
  const witness={hostPid:otherHost,browserId:kind==='wrong-browser'?900:otherBrowser};
  const proof=first?{menuGameOtherBrowser:{...witness,gamePid:kind==='same-pid'?pid:otherPid}}:
   {menuGameOlderBrowser:{...witness,hostCreated:kind==='same-pid'?'4':'2'}};
  const extra=kind==='missing'?{}:proof;
  const r=home?await f.fn({operation:'menu.button',menu:'main',menuGame:f.proof,
   homeOverlayEdge:{issuedAt:f.now,deadline:f.now+3000},...extra}):await strict(f,undefined,extra);
  const accept=['running','stopped','reverse'].includes(kind);
  if(kind==='stopped')check('rog-no-shared-display-'+home+'-'+first,r.menuTarget?.stoppedDisplay===undefined);
  check('rog-pair-'+home+'-'+first+'-'+kind,!!r.ok===accept&&f.keyCalls.length===Number(accept)&&
   f.menu===0&&(!accept||r.runtimeAccepted&&r.keyDelivered&&f.nativeReads===1&&f.overlayMenu===(home?1:2)));
 }
},'wake-qam-handoff');
add('ROG Home uses only the existing active receiver during a stopped shortcut edge',async()=>{
 const h={appid:3648250230,gameid64:'15669115425508032512',registeredAppid:3648250230,registeredGameid64:'15669115425508032512',
  gamePid:15172,gameCreated:'134422444497267440',hostPid:12736,hostCreated:'134422444511969040',
  steamPid:13244,steamCreated:'134422409670364260',browserId:1703941};
 for(const kind of ['open','close','shared','inactive','other','missing','late','wrong-id','expired','locked','two','stale']){
  const f=identityFixture({registration:{logical:h.appid,full:h.gameid64,registered:h.registeredGameid64,app:h.registeredAppid}});
  Object.assign(f.proof,h);
  const ui=f.window.SteamUIStore,w=f.overlay,windows=ui.WindowStore,card=f.window.appStore.m_mapApps.get(h.appid);
  Object.assign(w.params.browserInfo,{m_unPID:h.hostPid,m_nBrowserID:h.browserId});
  Object.assign(f.rows[0],{unPID:h.hostPid,nBrowserID:h.browserId});
  card.local_per_client_data.display_status=11;
  w.MainRunningAppID=h.appid;w.MainRunningApp=card;
  if(kind==='wrong-id')card.gameid='730';
  ui.m_runningAppIDs=kind==='other'?[730]:[];
  ui.ActiveWindowInstance=kind==='inactive'?f.main:w;
  if(kind==='shared'){w.MainRunningApp=w.MainRunningAppID=undefined;w.BUseSeparateOverlayWindows=()=>false;}
  if(kind==='close')w.OnHomeButtonPressed();
  if(kind==='locked')ui.GetShowingLockScreen=()=>true;
  if(kind==='two')f.rows.push({...f.rows[0],unPID:12345,gameID:'730',appID:730});
  if(kind==='late')f.onRead=()=>ui.ActiveWindowInstance=f.main;
  if(kind==='expired')f.onRead=()=>f.advance(3001);
  windows.GetInstanceForPID=pid=>pid===h.hostPid&&kind!=='missing'?w:null;
  const before=f.keyCalls.length,accept=['open','close','shared'].includes(kind);
  const r=await f.fn({operation:'menu.button',menu:'main',menuGame:f.proof,
   homeOverlayEdge:{issuedAt:f.now,deadline:f.now+(kind==='stale'?3001:3000)}});
  check('rog-home-'+kind,!!r.ok===accept&&f.keyCalls.length===before+Number(accept)&&f.menu===0&&
    !ui.m_runningAppIDs.includes(h.appid)&&card.local_per_client_data.display_status===11&&!f.window.__ymccMenuGameAlias);
  if(accept)check('rog-home-confirm-'+kind,r.runtimeAccepted&&r.keyDelivered&&f.overlayMenu===(kind==='close'?0:1)&&
    r.menuTarget.routing.identity==='active-shortcut-overlay-only'&&r.menuTarget.gameState?.stateWritten===false);
 }
},'wake-qam-handoff');
add('ROG stopped game menu shows the hidden browser and releases it on close',async()=>{
 for(const kind of ['hidden','visible','opaque','guide','back','switch','still-hidden','expired','host','browser','other','lock','vr',
                    'modal','keyboard','override','unknown','no-close','close-replaced','refreshed','throw','changed-in-set']){
  const app=3648250230,id='15669115425508032512';
  const f=identityFixture({registration:{logical:app,full:id,app,registered:id}});
  const ui=f.window.SteamUIStore,w=f.overlay,windows=ui.WindowStore,card=f.window.appStore.m_mapApps.get(app);
  const m=w.MenuStore,cs=w.CompositionStateStore,info=w.params.browserInfo;
  Object.assign(f.proof,{gamePid:15172,gameCreated:'134422444497267440',hostPid:12736,hostCreated:'134422444511969040',
   steamPid:13244,steamCreated:'134422409670364260',browserId:1703941});
  Object.assign(info,{m_unPID:12736,m_nBrowserID:1703941});Object.assign(f.rows[0],{unPID:12736,nBrowserID:1703941});
  card.local_per_client_data.display_status=11;
  ui.m_runningAppIDs=[];ui.ActiveWindowInstance=w;w.BUseSeparateOverlayWindows=()=>false;
  windows.GetInstanceForPID=pid=>pid===12736?w:null;
  windows.GetAppFocusedWindowID=key=>key===app?47:0;
  w.LocationPathName='/apprunning';w.GetShowingGlobalModal=()=>kind==='modal';
  w.VirtualKeyboardManager={IsShowingVirtualKeyboard:{Value:kind==='keyboard'}};
  cs.m_Instance=w;cs.GetOverridingComposition=()=>kind==='override'?0:null;
  cs.GetCompositionState=cs.ComputeOverallMinimumRequestedComposition=()=>kind==='unknown'?5:kind==='opaque'?3:f.overlayMenu?2:0;
  const document={visibilityState:kind==='visible'?'visible':'hidden'},calls=[],observers=new Set();
  const api={SetComposition(mode,queue,focused){
   calls.push([mode,[...queue],focused]);
   if(kind==='throw')throw Error('uncertain');
   if(kind==='changed-in-set')ui.ActiveWindowInstance=f.main;
  }};
  w.BrowserWindow={browserInfo:info,document,closed:false,SteamClient:{Window:api}};
  f.client.Overlay.SetOverlayState=(game,mode)=>{
   f.states.push([game,mode]);if(kind!=='still-hidden')document.visibilityState=mode?'visible':'hidden';
  };
  const holder={observe_(fn){observers.add(fn);return ()=>observers.delete(fn)}};
  if(kind!=='no-close')m[Symbol('mobx administration')]={target_:m,values_:new Map([['m_eOpenSideMenu',holder]])};
  const notify=()=>{for(const fn of [...observers])fn({newValue:f.overlayMenu});};
  const guide=w.OnHomeButtonPressed;
  const handle=fn=>function(){
   fn.call(w);notify();
   if(kind==='expired')f.advance(3010);
   if(kind==='host')info.m_unPID++;
   if(kind==='browser')w.BrowserWindow={...w.BrowserWindow};
   if(kind==='lock')ui.GetShowingLockScreen=()=>true;
   if(kind==='vr')w.IsAnyVRWindow=()=>true;
   if(kind==='other')ui.m_runningAppIDs.push(730);
  };
  w.OnQuickAccessButtonPressed=handle(f.originalQuickReceiver);w.OnHomeButtonPressed=handle(guide);
  const home=()=>f.fn({operation:'menu.button',menu:'main',menuGame:f.proof,homeOverlayEdge:{issuedAt:f.now,deadline:f.now+3000}});
  const send=kind==='guide'?home:()=>strict(f);
  const r=await send(),receipt=r.menuTarget?.stoppedDisplay,tag='rog-display-'+kind;
  const show=['hidden','opaque','guide','back','switch','still-hidden','close-replaced','refreshed'].includes(kind);
  check(tag+'-key',f.keyCalls.length===1&&f.menu===0&&f.nativeReads===1&&card.local_per_client_data.display_status===11);
  check(tag+'-request',calls.length===Number(show||kind==='throw'||kind==='changed-in-set')&&f.states.length===Number(show));
  if(!show){
   if(kind==='visible')check(tag+'-visible',receipt?.status==='already-visible');
   if(kind!=='throw')check(tag+'-unused',observers.size===0);
   continue;
  }
  check(tag+'-held',r.runtimeAccepted&&r.keyDelivered&&r.menuTarget.gameState.stateWritten===false&&observers.size===1&&
   JSON.stringify(calls[0])===JSON.stringify([2,[app,769],47])&&f.states[0][0]===id&&f.states[0][1]===2&&
   receipt?.overlaySubmitted&&receipt?.documentVisible===(kind!=='still-hidden')&&ui.m_runningAppIDs.length===0);
  if(kind==='switch'){await home();check(tag+'-switch',observers.size===1&&calls.length===1&&f.overlayMenu===1);}
  if(kind==='refreshed'){
   ui.m_runningAppIDs=[];f.window.appStore.m_mapApps.set(app,{...card,local_per_client_data:{display_status:11}});
  }
  if(kind==='close-replaced')w.BrowserWindow={...w.BrowserWindow};
  if(kind==='back'||kind==='close-replaced'){f.setOverlayMenu(0);notify();}
  else await (kind==='switch'?home():send());
  await Promise.resolve();
  check(tag+'-close',observers.size===0&&f.overlayMenu===0&&
   (kind==='close-replaced'?calls.length===1&&f.states.length===1:
    calls.length===2&&calls[1][0]===0&&f.states.length===2&&f.states[1][0]===id&&f.states[1][1]===0));
 }
},'wake-qam-handoff');
// ROG 42492973: one host, no Running row, game still foreground. Model
// Steam's input focus independently of the menu flag and the display request.
function wakeMenuFixture(menu,app=3648250230,id='15669115425508032512',displayApp=app,displayId=id){
 const f=identityFixture({registration:{logical:app,full:id,app:displayApp,registered:displayId}});
 const w=f.overlay,m=w.MenuStore,ui=f.window.SteamUIStore,cs=w.CompositionStateStore;
 const doc={visibilityState:'hidden'},observers=new Set(),timers=[],composition=[];
 const card=f.window.appStore.m_mapApps.get(app);
 card.local_per_client_data.display_status=11;
 ui.m_runningAppIDs=[];ui.ActiveWindowInstance=w;
 w.LocationPathName='/apprunning';w.BUseSeparateOverlayWindows=()=>false;
 w.GetShowingGlobalModal=()=>false;w.VirtualKeyboardManager={IsShowingVirtualKeyboard:{Value:false}};
 cs.m_Instance=w;cs.ComputeOverallMinimumRequestedComposition=()=>3;
 w.BrowserWindow={browserInfo:w.params.browserInfo,document:doc,closed:false,SteamClient:{Window:{
  SetComposition(mode){composition.push(mode);if(!mode)f.onCompositionClose?.();}
 }}};
 let focus=displayApp,closes=0;
 f.window.FocusedAppWindowStore={GetFocusedAppID:()=>focus,GetFocusedOverlayAppID:()=>displayApp,GetFocusedOverlayPID:()=>0};
 f.client.Overlay.SetOverlayState=(game,mode)=>{
  assert.equal(game,displayId);f.states.push(mode);
  if(!mode&&++closes<=(f.drop??1))return;
  doc.visibilityState=mode?'visible':'hidden';focus=mode?769:displayApp;
 };
 const notify=()=>{for(const observer of [...observers])observer({newValue:f.overlayMenu});};
 const holder={observe_(fn){observers.add(fn);return ()=>observers.delete(fn)}};
 m[Symbol('mobx administration')]={target_:m,values_:new Map([['m_eOpenSideMenu',holder]])};
 const toggle=(fn,key,min)=>function(){
  if(f.now-w[key]<min){f.droppedKey=true;return;}
  w[key]=f.now;fn.call(w);notify();
 };
 w.m_flLastHomePressMS=w.m_flLastQuickAccessPressMS=0;
 w.OnHomeButtonPressed=toggle(w.OnHomeButtonPressed,'m_flLastHomePressMS',300);
 w.OnQuickAccessButtonPressed=toggle(f.originalQuickReceiver,'m_flLastQuickAccessPressMS',230);
 f.window.fixtureTimeout=(cb,ms)=>{
  if(ms>=2000)return; // bounded() deadlines on the immediately resolved calls
  if(ms<330){f.advance(ms);f.duringWait?.();cb();}
  else timers.push(()=>{f.advance(ms);cb();});
 };
 const send=()=>menu===2?strict(f):f.fn({operation:'menu.button',menu:'main',menuGame:f.proof,homeOverlayEdge:{issuedAt:f.now,deadline:f.now+3000}});
 return Object.assign(f,{app,card,w,m,ui,cs,doc,observers,timers,composition,send,focus:()=>focus,
  change:n=>{f.setOverlayMenu(n);notify();},
  flush:async()=>{let count=0;while(timers.length){assert.ok(++count<=2);timers.shift()();await Promise.resolve();}}
 });
}
add('ROG wake returns Steam input after a dropped close without replaying either key',async()=>{
 for(const menu of [1,2])for(const kind of ['lost','back','normal','refresh','never','reopen','switch-in-set','other','dual','late-show','async',
   'account','browser','lock','keyboard','modal','override','vr','route','focus','unknown','pid','late','hidden']){
  const f=wakeMenuFixture(menu),tag='rog-return-'+menu+'-'+kind;
  if(kind==='normal')f.drop=0;
  if(kind==='never')f.drop=9;
  if(kind==='late-show')f.onCompositionClose=()=>{f.doc.visibilityState='hidden';f.onCompositionClose=null;};
  const r=await f.send();
  check(tag+'-open',r.runtimeAccepted&&f.overlayMenu===menu&&f.focus()===769&&f.timers.length===0);
  f.advance(8000); // original gesture deadline no longer owns this close
  if(kind==='refresh'){
   f.ui.m_runningAppIDs=[];f.window.appStore.m_mapApps.set(f.app,{...f.card,local_per_client_data:{display_status:11}});
  }
  if(kind==='back'){f.change(0);await Promise.resolve();}
  else{const close=await f.send();check(tag+'-menu',close.runtimeAccepted&&f.overlayMenu===0);}
  check(tag+'-initial',f.states.join()==='2,0'&&f.composition.join()==='2,0');
  const focus=f.window.FocusedAppWindowStore;
  if(kind==='late-show')f.doc.visibilityState='visible';
  if(kind==='other')f.ui.m_runningAppIDs=[730];
  if(kind==='dual')f.window.overlayStore.m_mapBrowserInfo.set('second',{...f.w.params.browserInfo,m_unPID:999});
  if(kind==='account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};
  if(kind==='browser')f.w.BrowserWindow={...f.w.BrowserWindow};
  if(kind==='lock')f.ui.GetShowingLockScreen=()=>true;
  if(kind==='keyboard')f.w.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=true;
  if(kind==='modal')f.w.GetShowingGlobalModal=()=>true;
  if(kind==='override')f.cs.GetOverridingComposition=()=>0;
  if(kind==='vr')f.w.IsAnyVRWindow=()=>true;
  if(kind==='route')f.w.LocationPathName='/library';
  if(kind==='focus')focus.GetFocusedOverlayAppID=()=>730;
  if(kind==='unknown')focus.GetFocusedAppID=()=>undefined;
  if(kind==='pid')focus.GetFocusedOverlayPID=()=>9876;
  if(kind==='late')f.advance(5000);
  if(kind==='hidden')f.doc.visibilityState='hidden';
  if(kind==='async'){
   f.doc.visibilityState='hidden';focus.GetFocusedAppID=()=>f.app;
  }
  if(kind==='reopen')f.change(menu===1?2:1);
  if(kind==='switch-in-set')f.onCompositionClose=()=>{f.onCompositionClose=null;f.change(2);};
  await f.flush();
  const fixed=['lost','back','refresh','late-show'].includes(kind),retry=fixed||kind==='never';
  check(tag+'-no-replay',f.keyCalls.length===(kind==='back'?1:2)&&f.nativeReads===f.keyCalls.length);
  check(tag+'-release',f.states.join()===(retry?'2,0,0':'2,0')&&f.composition.join()===(retry||kind==='switch-in-set'?'2,0,0':'2,0'));
  if(fixed||kind==='normal')check(tag+'-returned',f.doc.visibilityState==='hidden'&&f.focus()===f.app);
  const status=f.window.__ymccStoppedMenuRelease.close.status;
  if(kind==='normal'||kind==='async'||fixed)check(tag+'-verified',status==='returned');
  if(kind==='never')check(tag+'-unknown',status==='unconfirmed');
  if(kind==='reopen'||kind==='switch-in-set'){
   check(tag+'-keep-new',f.overlayMenu!==0&&f.focus()===769);
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-release-new',f.focus()===f.app);
  }
  check(tag+'-retired',!f.observers.size&&!f.timers.length&&f.card.local_per_client_data.display_status===11);
 }
},'wake-qam-handoff');
add('ROG game loses Running between opening and closing the menu',async()=>{
 // Win5 38728408: Running at open, stopped by the first close. B and
 // touch change only the menu observable, without another YMCC edge.
 for(const menu of [1,2])for(const kind of ['back','button','late-visible','late-stop','relogin','normal','reopen',
  'foreign','lock','modal','dual','replaced','changed-route','other-focus','expired','no-signal']){
  const f=wakeMenuFixture(menu,2149811888,'9233371751545569280'),tag='win5-first-close-'+menu+'-'+kind;
  const {w,ui,app,card}=f;
  f.drop=0;
  ui.m_runningAppIDs=[app];card.local_per_client_data.display_status=4;
  w.MainRunningApp=card;w.MainRunningAppID=app;
  if(kind==='no-signal')delete f.m[Object.getOwnPropertySymbols(f.m)[0]];
  // Steam owns the initial display. Nothing may be submitted by YMCC.
  if(kind!=='late-visible')f.client.Overlay.SetOverlayState(f.proof.gameid64,2);
  f.states.length=0;
  const opened=await f.send();
  check(tag+'-open',opened.runtimeAccepted&&opened.menuTarget.routing.identity==='exact-gameid-confirmed'&&
   f.overlayMenu===menu&&f.keyCalls.length===1&&f.timers.length===0&&!f.states.length&&!f.composition.length);
  if(kind==='late-visible'){f.client.Overlay.SetOverlayState(f.proof.gameid64,2);f.states.length=0;}
  const stop=()=>{
   ui.m_runningAppIDs=[];card.local_per_client_data.display_status=11;
   w.MainRunningApp=w.MainRunningAppID=undefined;
  };
  f.advance(1570);
  if(kind!=='late-stop'&&kind!=='normal')stop();
  if(kind==='relogin')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  if(kind==='button'){
   const r=await f.send();check(tag+'-closed',r.runtimeAccepted&&f.overlayMenu===0);
  }else f.change(0);
  await Promise.resolve();
  check(tag+'-quiet',!f.states.length&&!f.composition.length);
  if(kind==='late-stop')stop();
  if(kind==='normal'){f.doc.visibilityState='hidden';f.window.FocusedAppWindowStore.GetFocusedAppID=()=>app;}
  if(kind==='reopen')f.change(3-menu);
  if(kind==='foreign')ui.m_runningAppIDs=[730];
  if(kind==='lock')ui.GetShowingLockScreen=()=>true;
  if(kind==='modal')w.GetShowingGlobalModal=()=>true;
  if(kind==='dual')f.window.overlayStore.m_mapBrowserInfo.set('other',{...w.params.browserInfo,m_unPID:2222});
  if(kind==='replaced')w.BrowserWindow={...w.BrowserWindow};
  if(kind==='changed-route')w.LocationPathName='/library';
  if(kind==='other-focus')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>730;
  if(kind==='expired')f.advance(3100);
  await f.flush();
  const repair=['back','button','late-visible','late-stop','relogin'].includes(kind);
  check(tag+'-release',f.states.length===Number(repair)&&f.composition.length===Number(repair));
  if(repair)check(tag+'-returned',f.states[0]===0&&f.composition[0]===0&&f.focus()===app&&f.doc.visibilityState==='hidden');
  if(kind==='reopen'){
   check(tag+'-not-closed',f.overlayMenu===3-menu&&f.focus()===769);
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-returned',f.focus()===app);
  }
  check(tag+'-retired',f.keyCalls.length===(kind==='button'?2:1)&&f.nativeReads===f.keyCalls.length&&
   !f.observers.size&&!f.timers.length&&card.local_per_client_data.display_status===(kind==='normal'?4:11));
 }

 // ROG 45458393-399: first close got owner-changed with zero submits.
 // Model both fresh login objects and publication gaps. A changed owner
 // must never borrow the original game's release, even on a later timer.
 for(const menu of [1,2])for(const kind of ['relogin','logging-in','published','override','list','modal','osk','still-missing','different-account',
   'different-game','host','browser','reopened','running','lock','other-focus','dual','expired','native-return','rejected']){
  const f=wakeMenuFixture(menu),tag='rog-owner-'+menu+'-'+kind,account=f.window.settingsStore.m_CMInterface;
  const apps=f.window.appStore.m_mapApps;
  f.drop=kind==='rejected'?9:0;
  const opening=await f.send();
  check(tag+'-opening',opening.runtimeAccepted&&f.observers.size===1&&f.timers.length===0);
  f.advance(800);
  if(kind==='relogin')account.steamid={GetAccountID:()=>42};
  else if(kind==='logging-in')account.steamid={GetAccountID:()=>0};
  else if(kind==='osk')f.w.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=true;
  else if(kind==='list')f.ui.m_runningAppIDs=undefined;
  else if(kind==='modal')f.w.GetShowingGlobalModal=()=>true;
  else if(kind==='override')f.cs.GetOverridingComposition=()=>0;
  else apps.delete(f.app);
  f.change(0);await Promise.resolve();
  const close=f.window.__ymccStoppedMenuRelease.close;
  check(tag+'-deferred',close.status==='checking'&&close.attempts===0&&f.timers.length===1&&f.states.join()==='2');
  check(tag+'-evidence',close.initialBlock===({relogin:'account-republished',list:'list-pending',
   modal:'modal',override:'override',osk:'keyboard','logging-in':'account-pending'}[kind]??'overview-pending'));
  if(kind==='logging-in')account.steamid={GetAccountID:()=>42};
  if(kind==='osk')f.w.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=false;
  f.ui.m_runningAppIDs=[];f.w.GetShowingGlobalModal=()=>false;f.cs.GetOverridingComposition=()=>null;
  if(kind!=='still-missing')apps.set(f.app,{...f.card,local_per_client_data:{display_status:11}});
  if(kind==='different-account')account.steamid={GetAccountID:()=>43};
  if(kind==='different-game')apps.get(f.app).gameid='730';
  if(kind==='host')f.w.params.browserInfo.m_unPID++;
  if(kind==='browser')f.w.BrowserWindow={...f.w.BrowserWindow};
  if(kind==='reopened')f.change(menu===1?2:1);
  if(kind==='running')f.ui.m_runningAppIDs=[f.app];
  if(kind==='lock')f.ui.GetShowingLockScreen=()=>true;
  if(kind==='other-focus')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>730;
  if(kind==='dual')f.window.overlayStore.m_mapBrowserInfo.set('second',{...f.w.params.browserInfo,m_unPID:2222});
  if(kind==='expired')f.advance(3400);
  if(kind==='native-return'){f.doc.visibilityState='hidden';f.window.FocusedAppWindowStore.GetFocusedAppID=()=>f.app;}
  await f.flush();
  const fix=['relogin','logging-in','published','override','list','modal','osk'].includes(kind);
  const sent=fix||kind==='rejected';
  check(tag+'-bounded',f.states.join()===(sent?'2,0':'2')&&f.composition.join()===(sent?'2,0':'2')&&
   close.attempts===Number(sent)&&f.nativeReads===1&&f.keyCalls.length===1);
  if(fix)check(tag+'-returned',f.focus()===f.app&&f.doc.visibilityState==='hidden'&&close.status==='returned');
  if(kind==='rejected')check(tag+'-unknown',close.status==='unconfirmed');
  if(kind==='reopened'){
   check(tag+'-keep',f.overlayMenu!==0&&close.status==='superseded');
   f.change(0);await Promise.resolve();await f.flush();
  }
  check(tag+'-cleanup',f.observers.size===0&&f.timers.length===0);
 }
 // Verify that the next key actually carries the asynchronous result.
 for(const menu of [1,2]){
  const f=wakeMenuFixture(menu);f.drop=0;await f.send();f.advance(600);
  f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  const r=await f.send();
  check('rog-owner-key-'+menu,r.runtimeAccepted&&r.menuTarget.stoppedRelease?.status==='checking');
  await f.flush();f.advance(600);
  const next=await f.send(),last=next.menuTarget.stoppedRelease;
  check('rog-owner-next-'+menu,next.runtimeAccepted&&last?.status==='returned'&&last.attempts===1&&
   last.initialBlock==='account-republished'&&f.keyCalls.length===3);
  f.change(0);await Promise.resolve();await f.flush();
 }

 for(const menu of [1,2])for(const kind of ['manual','already','steam-returned','after-timeout','reopen','other']){
  const f=wakeMenuFixture(menu),tag='rog-late-stop-'+menu+'-'+kind;
  f.drop=0;
  if(kind==='after-timeout'){
   f.drop=2;await f.send();f.advance(500);await f.send();await f.flush();
   check(tag+'-unknown',f.window.__ymccStoppedMenuRelease.close.status==='unconfirmed'&&!f.observers.size);
   f.states.length=f.composition.length=0;
  }else{
   // An existing Steam surface was opened while Running was still present.
   f.client.Overlay.SetOverlayState(f.proof.gameid64,2);
   f.states.length=0;
  }
  if(kind==='already'||kind==='after-timeout'){
   const r=await f.send();
   check(tag+'-already',r.runtimeAccepted&&r.menuTarget.stoppedDisplay.status==='already-visible'&&
    !f.composition.length&&!f.states.length&&f.observers.size===1);
   f.change(0);await Promise.resolve(); // Back / touch
  }else{
   f.change(menu);
   const r=await f.send();
   check(tag+'-confirmed',r.runtimeAccepted&&f.overlayMenu===0&&f.keyCalls.length===1);
  }
  check(tag+'-passive',!f.states.length&&!f.composition.length);
  if(kind==='other')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>730;
  if(kind==='steam-returned'){
   f.doc.visibilityState='hidden';f.window.FocusedAppWindowStore.GetFocusedAppID=()=>f.app;
  }
  if(kind==='reopen')f.change(1);
  await f.flush();
  const returned=['manual','already','after-timeout'].includes(kind);
  check(tag+'-guarded',f.states.length===Number(returned)&&f.composition.length===Number(returned));
  if(returned)check(tag+'-input',f.focus()===f.app&&f.doc.visibilityState==='hidden');
  if(kind==='reopen'){f.change(0);await Promise.resolve();await f.flush();}
  check(tag+'-detached',!f.observers.size&&!f.timers.length);
 }
},'wake-qam-handoff');
add('ROG fast repeat waits only before dispatch and cancels on superseding input',async()=>{
 for(const menu of [1,2])for(const kind of ['repeat','switch','back','late','account','browser','replaced','key','modal','lock','same-again']){
  const f=wakeMenuFixture(menu),tag='rog-fast-'+menu+'-'+kind;
  f.drop=0;
  const open=await f.send();
  check(tag+'-immediate',open.runtimeAccepted&&f.now===100000);
  f.advance(100);
  f.duringWait=()=>{
   if(kind==='switch')f.change(menu===2?1:2);
   if(kind==='back')f.change(0);
   if(kind==='same-again'){f.change(0);f.change(menu);}
   if(kind==='late')f.advance(4000);
   if(kind==='account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};
   if(kind==='browser')f.w.BrowserWindow={...f.w.BrowserWindow};
   if(kind==='replaced')f.w.MenuStore={...f.m};
   if(kind==='key')f.w[menu===1?'m_flLastQuickAccessPressMS':'m_flLastHomePressMS']=f.now;
   if(kind==='modal')f.w.GetShowingGlobalModal=()=>true;
   if(kind==='lock')f.ui.GetShowingLockScreen=()=>true;
  };
  const close=await f.send();
  check(tag+'-dispatch',!f.droppedKey&&f.keyCalls.length===(kind==='repeat'?2:1));
  if(kind==='repeat')check(tag+'-closed',close.runtimeAccepted&&close.menuTarget.gameKeyDelayMs>0&&f.now<=100320&&f.overlayMenu===0);
  else check(tag+'-cancel',!close.keyDelivered&&close.menuTarget.buttonDispatch==='not-invoked');
 }
},'wake-qam-handoff');
add('BloodySpell running shortcut reopens after a confirmed close without replaying either button',async()=>{
 // 2026-12-24: request 70/73 (QAM) and 65 (Home). Completion deltas
 // model the timing; the actual handler uses its own monotonic stamp.
 const observed=[];
 for(const [menu,dt] of [[2,182],[2,185],[1,240]]){
  const f=runningMenuFixture(menu),tag='running-reopen-'+menu+'-'+dt;
  const open=await f.send();
  check(tag+'-open',open.runtimeAccepted&&f.overlayMenu===menu&&f.now===100000);
  f.advance(500);
  const close=await f.send();
  check(tag+'-close',close.runtimeAccepted&&f.overlayMenu===0&&f.now===100500);
  f.advance(dt);
  const r=await f.send();
  observed.push([r.runtimeAccepted,f.overlayMenu,r.menuTarget.gameKeyDelayMs??0,!!f.droppedKey]);
  check(tag+'-single-route',f.nativeReads===3&&f.menu===0&&!f.states.length&&!f.composition.length&&
   f.keyCalls.every(([who])=>who==='overlay')&&r.menuTarget.routing.identity==='exact-gameid-confirmed'&&
   f.card.local_per_client_data.display_status===4&&f.ui.m_runningAppIDs.join()===String(f.app));
  check(tag+'-once',f.keyCalls.length+(f.droppedKey?1:0)===3);
 }
 assert.deepEqual(observed,[[true,2,63,false],[true,2,60,false],[true,1,75,false]]);
},'wake-qam-handoff');
function runningMenuFixture(menu){
 const f=wakeMenuFixture(menu,3848767537,'16530330701355024384');
 f.ui.m_runningAppIDs=[f.app];f.card.local_per_client_data.display_status=4;
 f.w.MainRunningApp=f.card;f.w.MainRunningAppID=f.app;
 f.ui.BHomeAndQuickAccessButtonsEnabled=()=>true;
 f.ui.WindowStore.BHasStandaloneKeyboard=()=>false;
 f.m.m_cSuppressRequests=0;
 return f;
}
add('Running reopen waits only for the same close and retires on superseding input',async()=>{
 for(const menu of [2,1])for(const kind of ['active','modal','keyboard','standalone','suppressed','lock','vr','disabled',
    'other-key','new-stamp','new-handler','route','document','store','account','card','pagehide','new-open-close','timeout','overrun']){
  const f=runningMenuFixture(menu),tag='running-revoke-'+menu+'-'+kind;
  f.setOverlayMenu(menu);
  const close=await f.send();
  check(tag+'-close',close.runtimeAccepted&&f.overlayMenu===0);
  let hide,waits=0;
  f.window.addEventListener=(name,fn)=>{if(name==='pagehide')hide=fn;};
  f.window.removeEventListener=(name,fn)=>{if(name==='pagehide'&&hide===fn)hide=null;};
  f.advance(185);
  f.duringWait=()=>{
   ++waits;
   if(kind==='active')f.ui.ActiveWindowInstance=f.main;
   if(kind==='modal')f.w.GetShowingGlobalModal=()=>true;
   if(kind==='keyboard')f.w.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=true;
   if(kind==='standalone')f.ui.WindowStore.BHasStandaloneKeyboard=()=>true;
   if(kind==='suppressed')f.m.m_cSuppressRequests=1;
   if(kind==='lock')f.ui.GetShowingLockScreen=()=>true;
   if(kind==='vr')f.w.IsAnyVRWindow=()=>true;
   if(kind==='disabled')f.ui.BHomeAndQuickAccessButtonsEnabled=()=>false;
   if(kind==='other-key')f.w[menu===1?'m_flLastQuickAccessPressMS':'m_flLastHomePressMS']=f.now;
   if(kind==='new-stamp')f.w[menu===1?'m_flLastHomePressMS':'m_flLastQuickAccessPressMS']=f.now;
   if(kind==='new-handler')f.w[menu===1?'OnHomeButtonPressed':'OnQuickAccessButtonPressed']=()=>assert.fail('new handler');
   if(kind==='route')f.w.LocationPathName='/library';
   if(kind==='document')f.w.BrowserWindow.document={};
   if(kind==='store')f.w.MenuStore={...f.m};
   if(kind==='account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};
   if(kind==='card')f.card.local_per_client_data.display_status=11;
   if(kind==='pagehide')hide();
   if(kind==='new-open-close'){f.change(3-menu);f.change(0);}
   if(kind==='timeout')f.advance(4000);
   if(kind==='overrun')f.advance(300);
  };
  const r=await f.send();
  check(tag+'-cancel',waits===1&&!r.keyDelivered&&!r.mutated&&r.menuTarget.buttonDispatch==='not-invoked'&&
    r.reason===(kind==='timeout'?(menu===2?'steam-qam-game-edge-expired':'steam-qam-main-edge-expired'):'steam-menu-game-window-changed')&&!f.droppedKey);
  check(tag+'-retire',!hide&&!f.observers.size&&!f.window.__ymccSteamLiveBusy&&f.keyCalls.length===1&&
    f.nativeReads===2&&!f.states.length&&!f.composition.length&&!f.menu&&!f.overlayMenu);
 }
},'wake-qam-handoff');
add('No synthetic wait on unrelated or uncertain running game presses',async()=>{
 for(const kind of ['unwitnessed','other-key','no-signal','different-store','new-document','old','short-edge','second-try','rapid-close']){
  const f=runningMenuFixture(2),tag='running-original-'+kind;
  if(kind==='unwitnessed')f.w.m_flLastQuickAccessPressMS=f.now;
  else{
   if(kind!=='rapid-close')f.setOverlayMenu(2);
   const first=await f.send();
   check(tag+'-first',first.runtimeAccepted);
  }
  if(kind==='other-key')f.w.m_flLastHomePressMS=f.now+50;
  if(kind==='no-signal')delete f.m[Object.getOwnPropertySymbols(f.m)[0]];
  if(kind==='different-store')f.w.MenuStore={...f.m};
  if(kind==='new-document')f.w.BrowserWindow.document={};
  // The resolved browser inventory wins its own timeout (budget + 1).
  // Do not advance the fake clock for this cancelled timer.
  const timer=f.window.fixtureTimeout;
  const short=kind==='short-edge'?40:100;
  if(kind==='short-edge'||kind==='second-try')f.window.fixtureTimeout=(cb,ms)=>ms===short+1?undefined:timer(cb,ms);
  if(kind==='second-try'){
   const missed=await strict(f,{issuedAt:f.now,deadline:f.now+short});
   check(tag+'-unconfirmed',missed.keyDelivered&&!missed.runtimeAccepted&&!!f.droppedKey);
   f.droppedKey=false;
  }
  const dt=kind==='old'?230:182;
  f.advance(dt);
  const r=kind==='short-edge'?await strict(f,{issuedAt:f.now,deadline:f.now+short}):await f.send();
  check(tag+'-no-delay',f.now===100000+dt&&r.keyDelivered&&!r.menuTarget.gameKeyDelayMs&&
    r.runtimeAccepted===(kind==='old')&&!!f.droppedKey===(kind!=='old')&&f.menu===0);
 }
},'wake-qam-handoff');
// Win5 20261225 19:48:30: the observed foreground shortcut had one
// gamepad browser and focus PID 0. Missing card/tracker are fault injections,
// not an assertion that this successful field run lost its card.
function heldWakeQam({native=false,missing=false,untracked=true}={}){
 const app=native?4128400:4181988636,id=native?'4128400':'17961504423897202688';
 const f=wakeMenuFixture(2,app,id),{ui,w,card}=f;
 if(native)card.app_type=1;
 const apps=f.window.appStore.m_mapApps;
 if(missing)apps.delete(app);
 const host=native?8000:14864,browser=native?393221:1114117;
 Object.assign(f.proof,{gamePid:native?13980:13132,gameCreated:native?'134426657923508562':'134426714240887949',
   steamPid:12100,steamCreated:'134426657727874913',hostPid:host,hostCreated:native?'134426657992941208':'134426714251386243',browserId:browser});
 Object.assign(f.rows[0],{unPID:host,nBrowserID:browser});
 Object.assign(w.params.browserInfo,{m_unPID:host,m_nBrowserID:browser});
 f.drop=0;
 ui.WindowStore.GetInstanceForPID=pid=>pid===host?w:null;
 ui.WindowStore.OnOverlayBrowserCreated=()=>assert.fail('must not create a new window');
 const more=untracked?{menuGameExistingReceiverOnly:true}:{};
 return Object.assign(f,{apps,press:()=>strict(f,undefined,more)});
}
add('Win5 held foreground QAM survives missing Running and tracking with no card writes',async()=>{
 const results=[];
 for(const native of [false,true])for(const untracked of [true,false])for(const missing of [false,true]){
  const f=heldWakeQam({native,missing,untracked}),tag='held-wake-'+[native,untracked,missing].join('-');
  const {ui,w,app,card,apps}=f;
  if(native)f.window.FocusedAppWindowStore.GetFocusedOverlayPID=()=>f.proof.hostPid;
  else f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>app|0;
  const r=await f.press();
  results.push([native,untracked,missing,r.runtimeAccepted===true]);
  if(!r.runtimeAccepted)continue;
  check(tag+'-open',r.keyDelivered&&r.menuTarget.source==='steam-proven-game-overlay'&&
   r.menuTarget.gameState?.stateWritten===false&&r.menuTarget.qamOutcome==='opened'&&
   r.menuTarget.stoppedDisplay?.documentVisible===true&&f.observers.size===1&&f.focus()===769);
  f.advance(1650);
  const close=await f.press();await Promise.resolve();
  check(tag+'-close',close.runtimeAccepted&&close.menu===0&&f.doc.visibilityState==='hidden'&&
   f.states.join()==='2,0'&&f.composition.join()==='2,0'&&f.focus()===app&&!f.observers.size);
  f.advance(771);
  const next=await f.press();
  check(tag+'-second',next.runtimeAccepted&&f.observers.size===1&&f.keyCalls.length===3&&
   f.nativeReads===3&&f.keyCalls.every(([target])=>target==='overlay'));
  f.change(0);await Promise.resolve();await f.flush();
  check(tag+'-back',!f.observers.size&&!f.timers.length&&f.focus()===app&&f.doc.visibilityState==='hidden'&&
   f.states.join()==='2,0,2,0'&&f.composition.join()==='2,0,2,0');
  check(tag+'-unchanged',apps.size===Number(!missing)&&ui.m_runningAppIDs.length===0&&card.local_per_client_data.display_status===11&&
    w.MainRunningApp===undefined&&!f.menu&&!f.window.__ymccMenuGameAlias&&!f.window.__ymccSteamLiveBusy);
 }
 assert.deepEqual(results.filter(r=>!r[3]),[],'held receiver cases [native,untracked,missing,opened] must all open');
},'wake-qam-handoff');
add('Held overlay fallback rejects wrong or changing owners without replay or a main window key',async()=>{
 for(const missing of [false,true])for(const kind of ['no-window','desktop','inactive','main','partial-owner','separate','wrong-game',
  'pid','unknown-focus','foreign-card','bad-id','wrong-type','alias','known-other','two-hosts','duplicate-cache','wrong-cache','no-cache',
  'account','lock','vr','expired','route','browser','wrong-doc','modal','keyboard','override','conflict','last-focus','last-card','last-host','last-account']){
  const f=heldWakeQam({missing}),{w,ui,apps,app,card}=f,focus=f.window.FocusedAppWindowStore;
  const tag='held-deny-'+missing+'-'+kind;
  const cache=f.window.overlayStore.m_mapBrowserInfo,info=w.params.browserInfo;
  if(kind==='no-window')ui.WindowStore.GetInstanceForPID=()=>undefined;
  if(kind==='desktop')w.IsGamepadUIOverlayWindow=()=>false;
  if(kind==='inactive')ui.ActiveWindowInstance=f.main;
  if(kind==='main')ui.WindowStore.GamepadUIMainWindowInstance=w;
  if(kind==='partial-owner')w.MainRunningAppID=app;
  if(kind==='separate')w.BUseSeparateOverlayWindows=()=>true;
  if(kind==='wrong-game')focus.GetFocusedOverlayAppID=()=>730;
  if(kind==='pid')focus.GetFocusedOverlayPID=()=>123;
  if(kind==='unknown-focus')delete focus.GetFocusedOverlayAppID;
  if(kind==='foreign-card')apps.set(app|0,{...card,gameid:'730'});
  if(kind==='bad-id')apps.set(app,{...card,gameid:null});
  if(kind==='wrong-type')apps.set(app,{...card,app_type:1});
  if(kind==='alias')f.window.__ymccMenuGameAlias={};
  if(kind==='known-other')ui.m_runningAppIDs.push(730);
  if(kind==='two-hosts')f.rows.push({...f.rows[0],unPID:701,gameID:'730',appID:730});
  if(kind==='duplicate-cache')cache.set('second',{...info,m_unPID:1578});
  if(kind==='wrong-cache')cache.set('host',{...info,m_nBrowserID:477});
  if(kind==='no-cache')cache.clear();
  if(kind==='account')f.onRead=()=>f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  if(kind==='lock')ui.GetShowingLockScreen=()=>true;
  if(kind==='vr')w.IsAnyVRWindow=()=>true;
  if(kind==='expired')f.onRead=()=>f.advance(3001);
  if(kind==='route')w.LocationPathName='/library';
  if(kind==='browser')w.BrowserWindow.browserInfo={...info,m_unPID:1098};
  if(kind==='wrong-doc')w.BrowserWindow.closed=true;
  if(kind==='modal')w.GetShowingGlobalModal=()=>true;
  if(kind==='keyboard')w.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=true;
  if(kind==='override')f.cs.GetOverridingComposition=()=>0;
  if(kind==='conflict')w.MainRunningApp={appid:730};
  if(kind.startsWith('last-')){
   let reads=0;
   ui.WindowStore.GetInstanceForPID=pid=>{
    if(++reads===2){
     if(kind==='last-focus')focus.GetFocusedOverlayAppID=()=>730;
     if(kind==='last-host')cache.clear();
     if(kind==='last-card')apps.set(app,{...card,gameid:'730'});
     if(kind==='last-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};
    }
    return pid===f.proof.hostPid?w:null;
   };
  }
  const r=await f.press();
  check(tag,!r.ok&&!r.keyDelivered&&!r.mutated&&!f.keyCalls.length&&!f.states.length&&!f.menu&&!f.observers.size&&!f.composition.length&&
   f.nativeReads<=1&&!f.window.__ymccSteamLiveBusy);
 }
},'wake-qam-handoff');
add('Held QAM keeps a verified close through late card publication and a dropped release',async()=>{
 for(const native of [true,false])for(const kind of ['returned','stranded','pending','missing','hidden','relogin','dropped','foreign',
    'duplicate','new-browser','other-focus','signed-conflict','overrun','unrelated-card','input-switched','no-signal','no-submit','reopen']){
  const f=heldWakeQam({native,missing:kind!=='missing'}),{card,app,apps,ui,w}=f;
  const tag='held-close-'+native+'-'+kind;
  if(kind==='dropped')f.drop=1;
  if(kind==='no-signal')delete f.m[Object.getOwnPropertySymbols(f.m)[0]];
  if(kind==='no-submit')f.cs.ComputeOverallMinimumRequestedComposition=()=>5;
  const r=await f.press();
  check(tag+'-open',r.runtimeAccepted&&f.keyCalls.length===1&&f.nativeReads===1&&
   r.menuTarget.routing.identity==='active-held-overlay-only'&&!r.menuTarget.gameState.stateWritten);
  if(kind==='no-signal'||kind==='no-submit'){
   check(tag+'-passive',!f.observers.size&&!f.states.length&&!f.composition.length);continue;
  }
  check(tag+'-visible',f.focus()===769&&f.observers.size===1&&f.doc.visibilityState==='visible');
  f.advance(5000);
  if(kind==='missing')apps.delete(app);
  if(kind==='pending'){apps.set(app,card);delete card.local_per_client_data.display_status;}
  if(['returned','stranded','hidden','foreign','duplicate','overrun','reopen'].includes(kind)){
   apps.set(app,card);card.local_per_client_data.display_status=4;
   ui.m_runningAppIDs=kind==='foreign'?[730]:kind==='duplicate'?[app,app|0]:[app|0];
   w.MainRunningApp=card;w.MainRunningAppID=app;
  }
  if(kind==='relogin')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  if(kind==='signed-conflict'){
   apps.set(app,card);apps.set(app|0,{...card,gameid:'730'});
  }
  if(kind==='unrelated-card')apps.set(app,{...card,gameid:'730'});
  if(kind==='new-browser')w.BrowserWindow={...w.BrowserWindow};
  if(kind==='other-focus')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>730;
  if(kind==='input-switched')f.window.FocusedAppWindowStore.GetFocusedAppID=()=>730;
  f.change(0);await Promise.resolve();
  if(kind==='stranded'||kind==='returned')check(tag+'-steam-first',f.states.join()==='2'&&f.timers.length===1);
  if(kind==='returned'||kind==='hidden')f.doc.visibilityState='hidden';
  if(kind==='returned')f.window.FocusedAppWindowStore.GetFocusedAppID=()=>app;
  if(kind==='overrun')f.advance(3100);
  if(kind==='reopen')f.change(1);
  await f.flush();
  const repair=['stranded','missing','pending','relogin','dropped'].includes(kind);
  check(tag+'-correction',f.states.join()===(kind==='dropped'?'2,0,0':repair?'2,0':'2')&&
    f.composition.join()===f.states.join()&&f.keyCalls.length===1&&f.nativeReads===1&&!f.menu);
  if(repair)check(tag+'-returned',f.focus()===app&&f.doc.visibilityState==='hidden');
  if(kind==='reopen'){check(tag+'-preserved',f.overlayMenu===1);f.change(0);await Promise.resolve();await f.flush();}
  check(tag+'-retire',!f.observers.size&&!f.timers.length&&!f.window.__ymccStoppedMenuWatch);
 }
},'wake-qam-handoff');
add('An empty Running list with an exact pending card can use only the already active QAM surface',async()=>{
 for(const native of [false,true])for(const untracked of [false,true])for(const kind of ['late-list','partial','transient','invalid','another','expired','stale-override','rejected','changed']){
  const f=heldWakeQam({native,untracked}),{ui,card,app,w}=f,local=card.local_per_client_data;
  const tag='held-empty-'+[native,untracked,kind].join('-');
  local.display_status=kind==='invalid'?7:kind==='transient'?1:4;
  if(kind==='partial')delete local.display_status;
  if(kind==='another')ui.m_runningAppIDs=[730];
  if(kind==='expired')f.onRead=()=>f.advance(3001);
  if(kind==='stale-override')card.shortcut_override_appid=730;
  if(kind==='rejected')w.OnQuickAccessButtonPressed=()=>{f.keyCalls.push(['overlay','declined']);};
  if(kind==='changed'){
   const press=w.OnQuickAccessButtonPressed;
   w.OnQuickAccessButtonPressed=()=>{press();ui.ActiveWindowInstance=f.main;};
  }
  const r=await f.press(),delivered=['late-list','partial','transient','rejected','changed'].includes(kind);
  check(tag+'-dispatch',f.nativeReads===1&&f.keyCalls.length===Number(delivered)&&!f.menu);
  if(!delivered){check(tag+'-declined',!r.keyDelivered&&!r.mutated&&!f.states.length&&!f.composition.length);continue;}
  if(kind==='rejected'||kind==='changed'){
   check(tag+'-no-repeat',r.keyDelivered&&!r.runtimeAccepted&&!f.states.length&&!f.observers.size);continue;
  }
  check(tag+'-active',r.runtimeAccepted&&r.menuTarget.routing.identity==='active-held-overlay-only'&&
   r.menuTarget.routing.overlayFallback.card===(kind==='partial'?'status-pending':'list-pending')&&
   f.states.join()==='2'&&f.focus()===769);
  f.change(0);await Promise.resolve();await f.flush();
  check(tag+'-returned',f.focus()===app&&f.states.join()==='2,0'&&!f.timers.length&&!f.observers.size);
 }
},'wake-qam-handoff');
add('Held QAM accepts one queued WindowStore publication but never a replacement or replay',async()=>{
 for(const untracked of [false,true])for(const kind of ['ready','still-absent','other-window','main','new-doc','new-handler','new-list','new-owner',
   'other-account','other-game','other-browser','not-active','expired','deadline','clock-regressed','lock','alias','duplicate-cache','fresh-menu','other-key','new-menu','after-send']){
  const f=heldWakeQam({untracked,missing:true}),{w,ui,apps,app}=f,store=ui.WindowStore;
  const tag='held-handoff-'+untracked+'-'+kind;
  let published=false,lookups=0,creates=0;
  store.OnOverlayBrowserCreated=()=>{++creates;};
  if(kind==='after-send'){
   const button=w.OnQuickAccessButtonPressed;
   w.OnQuickAccessButtonPressed=()=>{button();throw Error('result unknown');};
  }
  const lookup=pid=>{
   if(pid!==f.proof.hostPid)return null;
   if(++lookups===1){
    Promise.resolve().then(()=>{
     published=kind!=='still-absent';
     if(kind==='fresh-menu')f.change(2);
     if(kind==='other-key')w.m_flLastHomePressMS=f.now;
     if(kind==='new-menu')w.MenuStore={...f.m};
     if(kind==='new-list')ui.m_runningAppIDs=[];
     if(kind==='other-game')apps.set(app,{...f.card,gameid:'730'});
     if(kind==='main')store.GamepadUIMainWindowInstance=w;
     if(kind==='new-doc')w.BrowserWindow.document={...f.doc};
     if(kind==='new-handler')store.GetInstanceForPID=pid=>w;
     if(kind==='new-owner')ui.WindowStore={...store};
     if(kind==='other-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
     if(kind==='other-browser')w.params.browserInfo.m_nBrowserID++;
     if(kind==='not-active')ui.ActiveWindowInstance=f.main;
     if(kind==='expired')f.advance(3001);
     if(kind==='deadline')f.advance(0,3001);
     if(kind==='clock-regressed')f.advance(-1);
     if(kind==='lock')ui.GetShowingLockScreen=()=>true;
     if(kind==='alias')f.window.__ymccMenuGameAlias={};
     if(kind==='duplicate-cache')f.window.overlayStore.m_mapBrowserInfo.set('other',{...w.params.browserInfo,m_unPID:14963});
    });
    return null;
   }
   return !published?null:kind==='other-window'?{...w}:w;
  };
  store.GetInstanceForPID=lookup;
  const r=await f.press(),sent=['ready','after-send'].includes(kind);
  check(tag+'-once',f.keyCalls.length===Number(sent)&&f.nativeReads===1&&!creates&&!f.menu&&!f.window.__ymccSteamLiveBusy);
  if(kind==='ready'){
   check(tag+'-target',r.runtimeAccepted&&r.menuTarget.routing.receiverPublication==='same-registered-receiver-confirmed'&&
     r.menuTarget.routing.overlayFallback.card==='absent'&&f.states.join()==='2'&&f.focus()===769);
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-return',f.focus()===app&&!f.observers.size&&f.states.join()==='2,0');
  }else if(kind==='after-send'){
   check(tag+'-uncertain',!r.ok&&r.mutated&&!r.keyDelivered&&!f.states.length&&!f.observers.size);
  }else check(tag+'-stop',!r.ok&&!r.mutated&&!r.keyDelivered&&lookups<=2&&!f.states.length&&!f.observers.size);
 }
},'wake-qam-handoff');
add('ROG inactive wake receiver must activate itself before a single delayed QAM dispatch',async()=>{
 // Historical not-active refusals do not identify the other window. Cover
 // both a pending activation and a persistent refusal, never focus it here.
 for(const kind of ['main','none','unchanged','game','fresh-menu','other-input','other-account','replaced','info','params','both-info','expired','modal','moved']){
  const f=wakeMenuFixture(2),{w,ui}=f,tag='queued-active-'+kind;
  f.drop=0;
  ui.ActiveWindowInstance=kind==='none'?null:kind==='game'?{IsGamepadUIOverlayWindow:()=>true}:f.main;
  const find=ui.WindowStore.GetInstanceForPID;
  let scheduled=false;
  ui.WindowStore.GetInstanceForPID=pid=>{
   if(!scheduled){
    scheduled=true;
    Promise.resolve().then(()=>{
     if(kind!=='unchanged')ui.ActiveWindowInstance=w;
     if(kind==='fresh-menu')f.change(2);
     if(kind==='other-input')w.m_flLastHomePressMS=f.now;
     if(kind==='other-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
     if(kind==='replaced')w.BrowserWindow.document={...f.doc};
     if(kind==='info')w.BrowserWindow.browserInfo={...w.params.browserInfo};
     if(kind==='params')w.params={...w.params};
     if(kind==='both-info')w.BrowserWindow.browserInfo=w.params.browserInfo={...w.params.browserInfo};
     if(kind==='expired')f.advance(3100);
     if(kind==='modal')w.GetShowingGlobalModal=()=>true;
     if(kind==='moved')w.LocationPathName='/library';
    });
   }
   return find(pid);
  };
  const r=await f.send(),ready=kind==='main'||kind==='none';
  check(tag+'-target',f.nativeReads===1&&f.keyCalls.length===Number(ready)&&f.menu===0&&!f.window.__ymccSteamLiveBusy);
  if(ready){
   check(tag+'-opened',r.runtimeAccepted&&r.menuTarget.routing.wakeActivationHandoff==='same-active-receiver'&&
    !r.menuTarget.routing.wakeOverlayRefusal&&f.focus()===769&&f.states.join()==='2');
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-return',f.states.join()==='2,0'&&f.focus()===f.app&&!f.observers.size);
  }else check(tag+'-no-op',!r.ok&&!r.mutated&&!r.keyDelivered&&!f.states.length&&!f.composition.length&&!f.observers.size);
 }
},'wake-qam-handoff');
add('A confirmed QAM close survives a card and tracker handoff before a fast reopen',async()=>{
 // 12/25 21:37:42: 190ms between close and a missed open. Inject
 // publication between the two gestures; this is not a field claim.
 for(const native of [false,true])for(const untracked of [false,true])for(const kind of ['normal','republished','lost-tracker','other-input','other-document','changed']){
  const f=heldWakeQam({native,untracked,missing:kind==='republished'}),{ui,card,app,w}=f;
  const tag='held-fast-'+[native,untracked,kind].join('-');
  ui.BHomeAndQuickAccessButtonsEnabled=()=>true;
  ui.WindowStore.BHasStandaloneKeyboard=()=>false;
  f.m.m_cSuppressRequests=0;
  const publish=()=>{
   f.apps.set(app,card);card.local_per_client_data.display_status=4;
   ui.m_runningAppIDs=[app];w.MainRunningApp=card;w.MainRunningAppID=app;
  };
  if(kind!=='republished')publish();
  f.setOverlayMenu(2);
  const close=await f.press();
  check(tag+'-close',close.runtimeAccepted&&f.overlayMenu===0&&f.keyCalls.length===1);
  if(kind==='republished')publish();
  if(kind==='other-input')w.m_flLastHomePressMS=f.now+10;
  if(kind==='other-document')w.BrowserWindow.document={...f.doc};
  if(kind==='changed')f.duringWait=()=>{ui.ActiveWindowInstance=f.main;};
  f.advance(190);
  const r=await strict(f,undefined,kind==='lost-tracker'?{menuGameExistingReceiverOnly:true}:{});
  const ready=['normal','republished','lost-tracker'].includes(kind);
  check(tag+'-one',f.nativeReads===2&&f.keyCalls.length===(ready?2:1)&&f.menu===0&&!f.states.length&&!f.composition.length);
  if(ready){
   check(tag+'-open',r.runtimeAccepted&&f.overlayMenu===2&&r.menuTarget.gameKeyDelayMs===55&&!f.droppedKey);
   f.change(0);await Promise.resolve();await f.flush();
  }else if(kind==='changed')check(tag+'-cancel',!r.keyDelivered&&!f.droppedKey&&r.menuTarget.buttonDispatch==='not-invoked');
  else check(tag+'-native',!r.runtimeAccepted&&f.droppedKey&&!r.menuTarget.gameKeyDelayMs);
  check(tag+'-done',!f.timers.length&&!f.observers.size&&f.focus()===app&&!f.window.__YMCC_GAME_MENU_CLOSED__);
 }
},'wake-qam-handoff');
// Same Win5 writer: DD2 requests 34-41 were refused before either key;
// D2R 45-51 had the same status 11 but an exact browser registration.
function splitWakeMenu(menu){
 const f=wakeMenuFixture(menu,2552554602,'10963138536877850624',2054970,'2054970'),{ui,w}=f;
 const host=13928,browser=4718597,app=f.proof.registeredAppid;
 Object.assign(f.proof,{gamePid:13676,gameCreated:'134428643169931797',hostPid:host,hostCreated:'134428643213051736',
  steamPid:9504,steamCreated:'134428396895658930',browserId:browser});
 Object.assign(f.rows[0],{unPID:host,nBrowserID:browser});
 Object.assign(w.params.browserInfo,{m_unPID:host,m_nBrowserID:browser});
 ui.WindowStore.GetInstanceForPID=pid=>pid===host?w:null;
 ui.WindowStore.GetOverlayInstance=(id,pid)=>id===app&&(!pid||pid===host)?w:null;
 ui.WindowStore.OnOverlayBrowserCreated=()=>assert.fail('lost card must never create a window');
 const api=w.BrowserWindow.SteamClient.Window,set=api.SetComposition;
 f.queues=[];api.SetComposition=(mode,queue,focused)=>{f.queues.push([mode,...queue,focused]);set(mode);};
 f.window.__YMCC_DECKY_MIRROR__={runId:'fixture'};
 f.window.__YMCC_DECKY_FRONTEND__={active:true,qamCommitSerial:1,qamCommitAfter:n=>n===1&&f.overlayMenu===2?'committed':null};
 f.m.GetQuickAccessTab=()=>100019;
 f.drop=0;
 return f;
}
add('Win5 DD2 lost shortcut opens and releases only its held base registration',async()=>{
 for(const menu of [2,1])for(const kind of ['registered','steam','override','back','dropped-close','refresh','new-game','replaced','old-alias','no-card']){
  const f=splitWakeMenu(menu),{ui,w,card,app}=f,reg=f.proof.registeredAppid,tag='split-wake-'+menu+'-'+kind;
  const focus=f.window.FocusedAppWindowStore,apps=f.window.appStore.m_mapApps;
  if(kind==='steam')focus.GetFocusedAppID=()=>f.states.length?f.focus():769;
  if(kind==='override')card.shortcut_override_appid=reg;
  if(kind==='no-card')apps.delete(app);
  if(kind==='dropped-close')f.drop=1;
  if(kind==='old-alias'){
   ui.m_runningAppIDs=[app];card.local_per_client_data.display_status=4;w.MainRunningApp=card;w.MainRunningAppID=app;
   const prior=await strict(f);
   check(tag+'-normal',prior.runtimeAccepted&&prior.menuTarget.routing.identity==='native-registration-alias'&&!!f.window.__ymccMenuGameAlias);
   f.change(0);w.MainRunningApp=w.MainRunningAppID=undefined;ui.m_runningAppIDs=[];card.local_per_client_data.display_status=11;
   f.states.length=0;f.keyCalls.length=0;f.nativeReads=0;f.doc.visibilityState='hidden';f.advance(5000);
  }
  const r=await f.send();
  check(tag+'-key',r.keyDelivered&&r.runtimeAccepted&&r.menu===menu&&f.keyCalls.length===1&&f.keyCalls[0][0]==='overlay'&&
    f.nativeReads===1&&f.menu===0&&!r.menuTarget.gameState.stateWritten&&!f.window.__ymccMenuGameAlias);
  check(tag+'-display',r.menuTarget.routing.overlayFallback?.registration==='base'&&r.menuTarget.stoppedDisplay.documentVisible&&
    f.queues[0].join()==='2,2054970,769,0'&&f.states.join()==='2'&&f.focus()===769&&f.observers.size===1);
  check(tag+'-no-card-writes',card.local_per_client_data.display_status===11&&!ui.m_runningAppIDs.length&&
    apps.size===Number(kind!=='no-card')&&(menu===1||r.menuTarget.panelCommit==='committed'));
  if(kind==='refresh'){card.local_per_client_data.display_status=4;ui.m_runningAppIDs=[app];}
  if(kind==='new-game')ui.m_runningAppIDs=[reg];
  if(kind==='replaced')w.params.browserInfo.m_nBrowserID++;
  const button=['registered','steam','override'].includes(kind);
  if(button){
   f.advance(73);const close=await f.send();
   check(tag+'-close-key',close.runtimeAccepted&&close.menu===0&&close.menuTarget.gameKeyDelayMs>0&&f.keyCalls.length===2&&!f.droppedKey);
  }else f.change(0);
  await Promise.resolve();await f.flush();
  const revoke=kind==='new-game'||kind==='replaced';
  check(tag+'-return',!f.observers.size&&!f.timers.length&&!f.menu&&f.keyCalls.length===1+Number(button)&&
    f.states.join()===(revoke?'2':kind==='dropped-close'?'2,0,0':'2,0')&&f.queues.length===f.states.length&&f.queues.every(row=>row.slice(1).join()==='2054970,769,0')&&
    (revoke||f.focus()===reg&&f.doc.visibilityState==='hidden'));
 }
},'wake-qam-handoff');
add('Win5 DD2 split wake refuses a foreign or changed owner without dispatch',async()=>{
 for(const menu of [2,1])for(const kind of ['other-card','registered-running','other-running','two-hosts','other-host','extra-cache','focus','pid','foreign-game',
    'desktop','main','inactive','wrong-override','bad-app','partial','document','alias','locked','modal','keyboard','account','expired','untracked','no-edge']){
  const f=splitWakeMenu(menu),{ui,w,card}=f,tag='split-veto-'+menu+'-'+kind,focus=f.window.FocusedAppWindowStore;
  if(kind==='other-card')card.gameid='730';
  if(kind==='registered-running')ui.m_runningAppIDs=[2054970];
  if(kind==='other-running')ui.m_runningAppIDs=[730];
  if(kind==='two-hosts')f.rows.push({...f.rows[0],unPID:888,nBrowserID:987});
  if(kind==='other-host')f.rows[0].unPID++;
  if(kind==='extra-cache')f.window.overlayStore.m_mapBrowserInfo.set('other',{...w.params.browserInfo,m_unPID:888});
  if(kind==='focus')focus.GetFocusedOverlayAppID=()=>730;
  if(kind==='pid')focus.GetFocusedOverlayPID=()=>888;
  if(kind==='foreign-game')focus.GetFocusedAppID=()=>730;
  if(kind==='desktop')w.IsGamepadUIOverlayWindow=()=>false;
  if(kind==='main')ui.WindowStore.GamepadUIMainWindowInstance=w;
  if(kind==='inactive')ui.ActiveWindowInstance=f.main;
  if(kind==='wrong-override')card.shortcut_override_appid=730;
  if(kind==='bad-app')card.appid=2054970;
  if(kind==='partial')w.MainRunningAppID=2054970;
  if(kind==='document')w.BrowserWindow.closed=true;
  if(kind==='alias')f.window.__ymccMenuGameAlias={};
  if(kind==='locked')ui.GetShowingLockScreen=()=>true;
  if(kind==='modal')w.GetShowingGlobalModal=()=>true;
  if(kind==='keyboard')w.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=true;
  if(kind==='account')f.onRead=()=>f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
  if(kind==='expired')f.onRead=()=>f.advance(3001);
  const r=kind==='untracked'?await strict(f,undefined,{menuGameExistingReceiverOnly:true}):kind==='no-edge'?
   await f.fn({operation:'menu.button',menu:menu===1?'main':'quick-access',menuGame:f.proof}):await f.send();
  check(tag,!r.ok&&!r.keyDelivered&&!f.keyCalls.length&&!f.states.length&&!f.composition.length&&!f.observers.size&&
   !f.overlayMenu&&!f.menu&&!f.window.__ymccSteamLiveBusy);
 }
},'wake-qam-handoff');
// Win5 075209 #4..6 (base registration), #12..13 (exact shortcut),
// and 1224-194717 #26..36 (native Isaac). Preserve the successful keys
// separately from the missed #3. B closes between sequences are modeled.
add('Win5 075209 retains both lost-card menus and native Steam repeated opens',async()=>{
 for(const [app,id,reg,actions] of [
  [2552554602,'10963138536877850624',2054970,[[0,2],[586,2],[1277,2]]],
  [2149811888,'9233371751545569280',2149811888,[[0,2],[1990,1]]],
  [250900,'250900',250900,[[0,2],[467,2],[1012,2],[95047,2,true],[566,2],[1538,2],[48187,2,true],[427,2],[884,2],[444,2],[707,2]]]
 ]){
  const native=app===250900,f=wakeMenuFixture(2,app,id,reg,reg===app?id:String(reg)),{ui,w,card}=f;
  f.drop=0;
  f.window.__YMCC_DECKY_MIRROR__={runId:'fixture'};
  f.window.__YMCC_DECKY_FRONTEND__={active:true,qamCommitSerial:1,qamCommitAfter:n=>n===1&&f.overlayMenu===2?'committed':null};
  f.m.GetQuickAccessTab=()=>100019;
  if(native){
   card.app_type=1;card.local_per_client_data.display_status=4;
   w.MainRunningApp=card;w.MainRunningAppID=app;ui.m_runningAppIDs=[app];
  }
  Object.freeze(card.local_per_client_data);Object.freeze(ui.m_runningAppIDs);
  const original=w.BUseSeparateOverlayWindows;
  for(const [i,[ms,key,closed]] of actions.entries()){
   if(closed){f.change(0);await Promise.resolve();await f.flush();}
   f.advance(ms);
   const before=f.overlayMenu,expected=before===key?0:key,tag='win5-preserve-'+app+'-'+i;
   const r=key===2?await strict(f):await f.fn({operation:'menu.button',menu:'main',menuGame:f.proof,
    homeOverlayEdge:{issuedAt:f.now,deadline:f.now+3000}});
   check(tag+'-one',r.keyDelivered&&r.runtimeAccepted&&r.menu===expected&&f.overlayMenu===expected&&!f.menu&&
    f.nativeReads===i+1&&f.keyCalls.length===i+1&&w.BUseSeparateOverlayWindows===original);
   check(tag+'-route',r.menuTarget.routing.identity===(native?'exact-gameid-confirmed':'active-shortcut-overlay-only')&&
    (expected!==2||r.menuTarget.selectedTab===100019&&r.menuTarget.panelCommit==='committed'));
   await Promise.resolve();await f.flush();
  }
  f.change(0);await Promise.resolve();await f.flush();
  check('win5-preserve-end-'+app,f.focus()===reg&&!f.observers.size&&!f.timers.length&&!f.window.__ymccMenuGameAlias&&
   card.local_per_client_data.display_status===(native?4:11)&&ui.m_runningAppIDs.length===Number(native)&&(!native||!f.states.length));
 }
},'wake-qam-handoff');
function withBackgroundGame(f,menu){
 const {ui,w,app}=f,ws=ui.WindowStore,apps=f.window.appStore.m_mapApps;
 const peer={hostPid:15232,browserId:6160389,appid:4128400,gameid64:'4128400'};
 const row={unPID:peer.hostPid,nBrowserID:peer.browserId,appID:peer.appid,gameID:peer.gameid64,eBrowserType:0,eUIMode:4};
 const cache={m_unPID:row.unPID,m_nBrowserID:row.nBrowserID,m_unAppID:row.appID,m_gameID:row.gameID,m_eBrowserType:0,m_eUIMode:4};
 const background={appid:peer.appid,gameid:peer.gameid64,app_type:1,local_per_client_data:{display_status:4}};
 apps.set(peer.appid,background);ui.m_runningAppIDs=[peer.appid];
 f.rows.unshift(row);f.window.overlayStore.m_mapBrowserInfo.set('background',cache);
 const other={params:{browserInfo:cache,appid:peer.appid,gameid:peer.gameid64},BrowserWindow:{browserInfo:cache,closed:false,document:{}},
   MenuStore:{GetOpenSideMenu:()=>0},IsAnyVRWindow:()=>false,IsGamepadUIOverlayWindow:()=>true,GetShowingGlobalModal:()=>false,
   VirtualKeyboardManager:{IsShowingVirtualKeyboard:{Value:false}},CompositionStateStore:{GetOverridingComposition:()=>null}};
 const original=w.BUseSeparateOverlayWindows;
 ws.GetInstanceForPID=pid=>pid===peer.hostPid?other:pid===f.proof.hostPid?w:null;
 ws.GetOverlayInstance=(id,pid)=>id===peer.appid&&pid===peer.hostPid?other:id===f.proof.registeredAppid&&pid===f.proof.hostPid?w:null;
 Object.defineProperties(w,{
  MainRunningAppID:{get(){return this.BUseSeparateOverlayWindows()?this.params.appid:ui.m_runningAppIDs[0];}},
  MainRunningApp:{get(){return apps.get(this.MainRunningAppID);}}
 });
 f.cs.ComputeOverallMinimumRequestedComposition=()=>w.MainRunningApp?2:3;
 f.drop=0;
 const send=()=>f.fn({operation:'menu.button',menuGame:f.proof,menuGameBackgroundBrowser:peer,...(menu===2?
  {menu:'quick-access',qamRoute:'game',qamEdge:{issuedAt:f.now,deadline:f.now+3000}}:
  {menu:'main',homeOverlayEdge:{issuedAt:f.now,deadline:f.now+3000}})});
 return Object.assign(f,{original,peer,row,cache,other,background,send});
}
add('Win5 background Steam game cannot take the foreground shortcut menu or its release',async()=>{
 for(const menu of [2,1])for(const title of ['dd2','d2r','gbo'])for(const mode of ['normal','key-close','stale','first-running','first-running-relogin',
  'first-running-toggle','first-running-no-notice','changed-focus','changed-account','retired','pagehide','exit-frame','exit-reopen']){
  const f=withBackgroundGame(title==='dd2'?splitWakeMenu(menu):title==='gbo'?wakeMenuFixture(menu,4181988636,'17961504423897202688'):wakeMenuFixture(menu,2711390594,'11645333927945568256'),menu);
  const {ui,w,card,app,peer,other,proof,background}=f,tag='peer-'+title+'-'+menu+'-'+mode;
  const running=mode.startsWith('first-running'),toggle=mode==='key-close'||mode==='first-running-toggle'||mode==='first-running-no-notice';
  const revoked=['changed-focus','changed-account','retired','pagehide'].includes(mode);
  const extended=mode.startsWith('exit-'),animations=new Set();
  const signal=count=>{
   f.m.m_cSideMenuExtendedVisibilityRequests=count;
   for(const observer of [...animations])observer({newValue:count});
  };
  if(extended){
   const admin=Object.getOwnPropertySymbols(f.m).find(k=>k.description==='mobx administration');
   f.m[admin].values_.set('m_cSideMenuExtendedVisibilityRequests',{observe_(fn){animations.add(fn);return ()=>animations.delete(fn);}});
  }
  let hide;
  if(mode==='pagehide'){
   w.BrowserWindow.addEventListener=(name,fn)=>{if(name==='pagehide')hide=fn;};
   w.BrowserWindow.removeEventListener=(name,fn)=>{if(name==='pagehide'&&hide===fn)hide=null;};
  }
  if(running){
   card.local_per_client_data.display_status=4;ui.m_runningAppIDs.unshift(app);
   f.client.Overlay.SetOverlayState(proof.registeredGameid64,2);f.states.length=0;
  }
  let switches=0;
  if(mode==='stale'){
   const old={RootWindow:other.BrowserWindow,ActiveWindow:other.BrowserWindow,BIsVR:()=>false,
    FindNavTreeInFocusedWindow:()=>({Window:other.BrowserWindow}),OnDeactivate(root){assert.equal(root,this.RootWindow);this.ActiveWindow=null;}};
   const target={RootWindow:w.BrowserWindow,BIsVR:()=>false,BIsGamepadInputSuppressed:()=>false,
    OnActivate(root){assert.equal(root,this.RootWindow);active=this;ui.ActiveWindowInstance=w;++switches;}};
   let active=old;
   other.GetFocusNavContext=()=>old;w.GetFocusNavContext=()=>target;ui.ActiveWindowInstance=other;
   ui.NavigationManager={GetActiveContext:()=>active,BCanActivateContext:c=>c===target,m_nSystemKeyAppIDHint:undefined,
    m_fnSystemKeyContextResolver:id=>id===proof.registeredAppid?target:null,BatchedUpdate:fn=>fn(),
    SetSystemKeyAppIDHint(){assert.fail('old tree is focused')},GetEventTarget(){assert.fail('no synthetic button')}};
  }
  const r=await f.send();
  check(tag+'-sent',r.keyDelivered&&r.runtimeAccepted&&f.keyCalls.length===1&&f.overlayMenu===menu&&!f.menu&&switches===Number(mode==='stale'));
  if(running){
   if(mode==='first-running-relogin')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
   ui.m_runningAppIDs.splice(0,1);card.local_per_client_data.display_status=11;
   // Simulate the next original composition computation after the change.
   if(title==='dd2'&&mode!=='first-running-no-notice')f.client.Overlay.SetOverlayState(proof.registeredGameid64,2);
   check(tag+'-not-hidden',!f.states.includes(0));
  }else check(tag+'-display',r.menuTarget.stoppedDisplay?.overlaySubmitted&&f.states.join()==='2');
  check(tag+'-isolated',w.MainRunningAppID===proof.registeredAppid&&ui.m_runningAppIDs.join()==='4128400'&&
   background.local_per_client_data.display_status===4&&card.local_per_client_data.display_status===11);
  if(mode==='changed-focus')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>peer.appid;
  if(mode==='retired')f.cache.m_nBrowserID++;
  if(mode==='changed-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>43};
  if(mode==='pagehide'){hide();w.BrowserWindow.closed=true;check(tag+'-detached',hide===null&&w.BUseSeparateOverlayWindows===f.original);}
  if(revoked)check(tag+'-revoked',w.MainRunningAppID===peer.appid);
  if(extended)signal(1);
  if(toggle){f.advance(running?600:50);const close=await f.send();check(tag+'-toggle',close.runtimeAccepted&&f.overlayMenu===0&&f.keyCalls.length===2);}
  else f.change(0);
  await Promise.resolve();await f.flush();
  if(extended){
   f.advance(menu===2?100:500);
   check(tag+'-exit-frame',w.MainRunningAppID===proof.registeredAppid&&animations.size===1);
   if(mode==='exit-reopen')f.change(menu);
   signal(0);
   check(tag+'-last-compose',w.MainRunningAppID===proof.registeredAppid);
   await Promise.resolve();
   if(mode==='exit-reopen'){
    check(tag+'-reopened-owner',w.MainRunningAppID===proof.registeredAppid);
    f.change(0);await Promise.resolve();
   }
  }
  check(tag+'-clean',w.BUseSeparateOverlayWindows===f.original&&w.MainRunningApp===background&&!f.observers.size&&!animations.size&&
   !f.timers.length&&f.keyCalls.length===(toggle?2:1));
  if(running)check(tag+'-no-stranded-input',f.focus()===proof.registeredAppid&&f.doc.visibilityState==='hidden'&&
    f.states.filter(state=>state===0).length===1);
  else check(tag+'-return',f.states.join()===(revoked?'2':'2,0'));
  if(toggle){
   f.advance(800);
   const next=await f.send();check(tag+'-reopen',next.runtimeAccepted&&f.overlayMenu===menu&&f.keyCalls.length===3);
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-second-return',w.BUseSeparateOverlayWindows===f.original&&!f.observers.size&&!f.timers.length&&
    f.focus()===proof.registeredAppid&&f.doc.visibilityState==='hidden'&&f.keyCalls.length===3);
  }
 }
},'wake-qam-handoff');
add('Win5 two-game exclusion does not authorize ambiguous or other focused browsers',async()=>{
 for(const menu of [1,2])for(const mode of ['collision','same-id','cache','foreign','pid','running','mismatch','lock','third','modal',
  'peer-menu','peer-keyboard','peer-override','expired','unheld','no-receiver','wrong-owner']){
  const f=withBackgroundGame(splitWakeMenu(menu),menu),{ui,w,peer,other}=f;
  if(mode==='collision')f.row.nBrowserID=f.proof.browserId;
  if(mode==='same-id')f.row.gameID=f.proof.registeredGameid64;
  if(mode==='cache')f.cache.m_unPID++;
  if(mode==='foreign')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>peer.appid;
  if(mode==='pid')f.window.FocusedAppWindowStore.GetFocusedOverlayPID=()=>peer.hostPid;
  if(mode==='running')ui.m_runningAppIDs.push(f.proof.registeredAppid);
  if(mode==='mismatch')peer.appid=730;
  if(mode==='lock')ui.GetShowingLockScreen=()=>true;
  if(mode==='third')f.rows.push({...f.row,unPID:3344});
  if(mode==='modal'){other.GetShowingGlobalModal=()=>true;ui.ActiveWindowInstance=other;}
  if(mode==='peer-menu'){other.MenuStore.GetOpenSideMenu=()=>1;ui.ActiveWindowInstance=other;}
  if(mode==='peer-keyboard'){other.VirtualKeyboardManager.IsShowingVirtualKeyboard.Value=true;ui.ActiveWindowInstance=other;}
  if(mode==='peer-override'){other.CompositionStateStore.GetOverridingComposition=()=>3;ui.ActiveWindowInstance=other;}
  if(mode==='expired')f.onRead=()=>f.advance(3100);
  if(mode==='unheld')peer.browserId++;
  if(mode==='no-receiver')ui.WindowStore.GetInstanceForPID=()=>null;
  if(mode==='wrong-owner')f.background.gameid='730';
  const r=await f.send();
  check('peer-block-'+menu+'-'+mode,!r.keyDelivered&&!f.keyCalls.length&&!f.states.length&&!f.menu&&!f.overlayMenu&&
    w.BUseSeparateOverlayWindows===f.original&&!f.observers.size);
 }
},'wake-qam-handoff');
add('Win5 DD2 can ask Steam for its idle game navigation context once before dispatch',async()=>{
 for(const menu of [2,1])for(const kind of ['none','stale-main','queued','tree','focus-other','hint','modal','menu','root','vr','suppressed',
      'resolver','changed','expired','not-activated','throw','other-key','replacement','disabled','suppress','os-keyboard','retired-tree','late-hint']){
  const f=splitWakeMenu(menu),{ui,w,main}=f,tag='split-navigation-'+menu+'-'+kind;
  const nav={RootWindow:w.BrowserWindow,BIsVR:()=>kind==='vr',BIsGamepadInputSuppressed:()=>kind==='suppressed'};
  main.BrowserWindow={};main.GetShowingGlobalModal=()=>kind==='modal';
  ui.BHomeAndQuickAccessButtonsEnabled=()=>kind!=='disabled';
  ui.WindowStore.BHasStandaloneKeyboard=()=>kind==='os-keyboard';
  if(kind==='suppress')f.m.m_cSuppressRequests=1;
  if(kind==='retired-tree')nav.m_LastActiveFocusNavTree={Window:{closed:true},WindowContext:nav};
  if(kind==='root')nav.RootWindow=main.BrowserWindow;
  if(kind==='menu')f.setMenu(1);
  const prior={RootWindow:main.BrowserWindow,FindNavTreeInFocusedWindow:()=>kind==='tree'?{}:null,BIsVR:()=>false};
  let active=kind==='none'?null:prior,targets=0;
  ui.ActiveWindowInstance=kind==='none'?null:kind==='focus-other'?{}:main;
  w.GetFocusNavContext=()=>nav;
  const initial=kind==='hint'?730:undefined;
  const manager=ui.NavigationManager={GetActiveContext:()=>active,BCanActivateContext:c=>c===nav,
    m_nSystemKeyAppIDHint:initial,SetSystemKeyAppIDHint(id){this.m_nSystemKeyAppIDHint=kind==='late-hint'&&id===undefined?730:id;},
    m_fnSystemKeyContextResolver:id=>id===2054970&&kind!=='resolver'?nav:null,
    GetEventTarget(key,source,find){
     ++targets;assert.equal(this.m_nSystemKeyAppIDHint,2054970);
     assert.deepEqual([key,source,find],[menu===2?28:27,2,false]);
     if(kind==='throw')throw Error('uncertain');
     if(kind==='replacement')this.m_nSystemKeyAppIDHint=730;
     if(kind!=='not-activated'){active=nav;ui.ActiveWindowInstance=w;}
     if(kind==='other-key')w.m_flLastHomePressMS=f.now;
     return [undefined,active];
    }};
  const pidLookup=ui.WindowStore.GetInstanceForPID;
  let scheduled=false;
  ui.WindowStore.GetInstanceForPID=id=>{
   if(!scheduled){scheduled=true;Promise.resolve().then(()=>{
    if(kind==='queued'){active=nav;ui.ActiveWindowInstance=w;}
    if(kind==='changed')w.BrowserWindow.document={};
    if(kind==='expired')f.advance(3100);
   });}
   return pidLookup(id);
  };
  const r=await f.send(),accept=['none','stale-main','queued'].includes(kind);
  check(tag+'-actions',targets===Number(['none','stale-main','not-activated','throw','other-key','replacement','late-hint'].includes(kind))&&
    manager.m_nSystemKeyAppIDHint===(kind==='replacement'||kind==='late-hint'?730:initial)&&!f.window.__ymccMenuInputPreparation&&
    f.nativeReads===1&&f.keyCalls.length===Number(accept)&&f.menu===Number(kind==='menu'));
  if(accept){
   check(tag+'-key',r.runtimeAccepted&&r.keyDelivered&&f.overlayMenu===menu&&active===nav&&
    r.menuTarget.routing.wakeActivationHandoff===(kind==='queued'?'same-active-receiver':'registered-system-key-target'));
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-release',!f.observers.size&&!f.timers.length&&f.states.join()==='2,0'&&f.focus()===2054970);
  }else check(tag+'-refused',!r.ok&&!r.keyDelivered&&!f.overlayMenu&&!f.states.length&&!f.observers.size);
 }
 // Win5 075209: request 3 right after the other overlay disappeared:
 // Steam selected the right context but the manager can still be empty.
 for(const menu of [2,1])for(const kind of ['orphan','deactivated','foreign','popup','other-key','expired','unregistered',
   'retired','swapped','modal','wrong-focus','suppressed','unmounted','inactive','no-effect','throws','replaced-hint']){
  const f=splitWakeMenu(menu),{ui,w,main}=f,tag='win5-orphan-'+menu+'-'+kind;
  main.BrowserWindow={};ui.ActiveWindowInstance=main;
  const old={RootWindow:main.BrowserWindow,FindNavTreeInFocusedWindow:()=>null,BIsVR:()=>false,BIsActive:()=>kind==='inactive'};
  let active=old,rejoined=0,resolved=0;
  const nav={RootWindow:w.BrowserWindow,ActiveWindow:w.BrowserWindow,BIsActive:()=>kind!=='deactivated',
   BIsVR:()=>false,BIsGamepadInputSuppressed:()=>false,m_bMounted:true,
   SetActive(enabled,root){
    ++rejoined;assert.equal(enabled,true);assert.equal(root,this.RootWindow);assert.equal(active,null);
    if(kind==='throws')throw Error('uncertain');
    if(kind!=='no-effect')active=this;
   }};
  w.GetFocusNavContext=()=>nav;
  const manager=nav.m_controller=ui.NavigationManager={GetActiveContext:()=>active,BCanActivateContext:c=>c===nav,
   m_nSystemKeyAppIDHint:undefined,SetSystemKeyAppIDHint(id){this.m_nSystemKeyAppIDHint=id;},
   m_fnSystemKeyContextResolver:id=>id===2054970?nav:null,
   GetEventTarget(key,source,find){
    ++resolved;assert.deepEqual([key,source,find],[menu===2?28:27,2,false]);
    active=kind==='foreign'?{}:null;ui.ActiveWindowInstance=w;
    if(kind==='popup')nav.ActiveWindow={};
    if(kind==='other-key')w.m_flLastQuickAccessPressMS=f.now;
    if(kind==='expired')f.advance(3001);
    if(kind==='unregistered')this.m_fnSystemKeyContextResolver=()=>null;
    if(kind==='retired')w.BrowserWindow.closed=true;
    if(kind==='swapped')nav.m_controller={};
    if(kind==='modal')w.GetShowingGlobalModal=()=>true;
    if(kind==='wrong-focus')f.window.FocusedAppWindowStore.GetFocusedOverlayAppID=()=>4128400;
    if(kind==='suppressed')nav.BIsGamepadInputSuppressed=()=>true;
    if(kind==='unmounted')nav.m_bMounted=false;
    if(kind==='replaced-hint')this.m_nSystemKeyAppIDHint=730;
    return [undefined,nav];
   }};
  const r=await f.send(),ok=kind==='orphan';
  check(tag+'-action',resolved===1&&rejoined===Number(ok||kind==='no-effect'||kind==='throws')&&
    f.nativeReads===1&&f.keyCalls.length===Number(ok)&&!f.menu&&manager.m_nSystemKeyAppIDHint===(kind==='replaced-hint'?730:undefined));
  if(ok){
   check(tag+'-accepted',r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===menu&&active===nav&&
    r.menuTarget.routing.wakeActivationHandoff==='registered-context-rejoined');
   f.change(0);await Promise.resolve();await f.flush();
   check(tag+'-released',!f.observers.size&&!f.timers.length&&f.focus()===2054970&&f.states.join()==='2,0');
  }else check(tag+'-refused',!r.keyDelivered&&!f.overlayMenu&&!f.states.length&&!f.observers.size);
 }
},'wake-qam-handoff');
add('Steam Home reports a stopped shortcut before delivery',async()=>{
 for(const reason of ['stopped','unknown','other-id','other-account']){
  const f=identityFixture({healthy:true}),card=f.window.appStore.m_mapApps.get(f.proof.appid);
  card.local_per_client_data.display_status=reason==='unknown'?null:11;
  f.window.SteamUIStore.m_runningAppIDs=[];
  if(reason==='other-id')card.gameid='730';
  if(reason==='other-account')f.proof.account+=1;
  const r=await f.fn({operation:'menu.button',menu:'main',menuGame:f.proof});
  check('home-wake-refusal-'+reason,!r.ok&&!r.mutated&&!f.keyCalls.length&&f.nativeReads===0&&
    (reason==='stopped'?r.reason==='steam-menu-game-running-unpublished'&&r.keyDelivered===false&&
      r.menuTarget?.buttonDispatch==='not-invoked'&&r.menuTarget.routing.preflight.displayStatus===11:
      r.reason!=='steam-menu-game-running-unpublished'));
 }
},'wake-qam-handoff');
add('unregistered held QAM popup invokes its original tree activation once',async()=>{
 const f=popupActivation(),r=await f.send();base(f,r);supplement(f,r);
 const a=r.menuTarget.windowFocus?.menuTreeActivation;
 check('popup-original-tree-activation-submitted',a?.callbackSubmitted===true&&a.status==='original-popup-tree-activation-submitted');
 check('popup-original-browser-view-focus-once',f.popupActivation.calls.length===1&&f.popupActivation.calls[0].value===true&&f.popupActivation.calls[0].self===f.popupActivation.view);
 check('popup-original-activation-tail',f.activationTail===1&&f.nav.ActiveWindow===f.popupActivation.popup);
 check('popup-success-no-current-failure',!Object.prototype.hasOwnProperty.call(a,'currentFailure'));
 check('popup-context-suffix-exact-return-restored',a.contextActivationObservation?.calls===1&&a.contextActivationObservation.returned===1&&a.contextActivationObservation.threw===0&&a.contextActivationObservation.restored===true);
 check('popup-context-method-original-restored',Function.prototype.toString.call(f.nav.OnActivate)===environment.originalContextActivate);
 check('popup-context-phase-is-original-activation-dispatch',a.contextActivationObservation.contextCallPhases['activation-dispatch']===1&&a.contextActivationObservation.contextCallPhases['active-state-dispatch']===0&&a.contextActivationObservation.contextCallPhases['outside-dispatch']===0);
 check('popup-original-dispatch-scopes-restored',Object.values(a.contextActivationObservation.dispatchScopes).every(x=>x.calls===1&&x.returned===1&&x.threw===0&&x.restored===true)&&!Object.hasOwn(f.popupActivation.tree.m_onActivateCallbacks,'Dispatch')&&!Object.hasOwn(f.popupActivation.tree.m_onActiveFocusStateChangedCallbacks,'Dispatch'));

 // Compare the strict class methods against each installed and saved observer.
 // Product VM global sentinels expose null/undefined coercion without live I/O.
 const receiverValues=[null,undefined,17,'receiver',true,Symbol('receiver'),1n];
 const receiverChecks=[];const verifyReceiverChecks=()=>{for(const [name,passed]of receiverChecks.splice(0))check(name,passed)};
 const receiverProbe=(observer,original,label)=>{
  const productGlobal=observer.constructor('return globalThis')();
  const prior=Object.getOwnPropertyDescriptors(productGlobal),seen=[],sentinel=function(...args){seen.push({self:this,args});return true};
  Object.assign(productGlobal,{m_vecCallbacks:[sentinel],BIsActive:()=>true,m_activeWindow:'receiver-window',m_activeBrowserView:undefined});
  const capture=(fn,receiver,args)=>{try{return{kind:'return',value:Reflect.apply(fn,receiver,args)}}catch(error){return{kind:'throw',name:error.name}}};
  try{
   for(const receiver of receiverValues){
    const args=label.includes('context')?['receiver-window']:[];
    const expected=capture(original,receiver,args),before=seen.length,actual=capture(observer,receiver,args);
    receiverChecks.push(['strict-receiver-outcome-'+label+'-'+String(receiver),expected.kind===actual.kind&&(expected.kind==='throw'?expected.name===actual.name:expected.value===actual.value)]);
    receiverChecks.push(['strict-receiver-never-global-'+label+'-'+String(receiver),seen.length===before]);
   }
  }finally{
   for(const key of ['m_vecCallbacks','BIsActive','m_activeWindow','m_activeBrowserView']){if(prior[key])Object.defineProperty(productGlobal,key,prior[key]);else delete productGlobal[key];}
  }
 };
 let savedDispatch,savedContext,originalDispatch,originalContext;
 const strict=popupActivation({afterKey:f=>{
  const tree=f.popupActivation.tree;originalDispatch=Object.getPrototypeOf(tree.m_onActivateCallbacks).Dispatch;originalContext=f.nav.OnActivate;
  const focus=f.popupActivation.view.SetFocus;
  f.popupActivation.view.SetFocus=function(...args){
   savedDispatch=tree.m_onActivateCallbacks.Dispatch;savedContext=f.nav.OnActivate;
   receiverProbe(savedDispatch,originalDispatch,'dispatch-active');receiverProbe(savedContext,originalContext,'context-active');
   return Reflect.apply(focus,this,args);
  };
 }}),strictResult=await strict.send();
 verifyReceiverChecks();
 check('strict-receiver-probes-preserve-original-menu',strictResult.ok&&strict.keyCalls.length===1&&strict.popupActivation.calls.length===1);
 const strictBefore=JSON.stringify(strictResult.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation);
 receiverProbe(savedDispatch,originalDispatch,'dispatch-returned');receiverProbe(savedContext,originalContext,'context-returned');verifyReceiverChecks();
 check('strict-returned-observers-no-late-receipt',JSON.stringify(strictResult.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation)===strictBefore);

 check('popup-profiled-held-original-qam-subscriber',a.contextActivationObservation.subscriptionStatus==='profiled-held-list'&&a.contextActivationObservation.callbackCount===2&&a.contextActivationObservation.originalQamCallbacks===1);
 check('popup-no-registered-callback-or-input-claim',r.menuTarget.windowFocus.callbackSubmitted===false&&a.physicalInputProven===false&&!a.inputCapabilityGranted&&f.forced.length===0);
 const close=await f.send();check('popup-close-no-extra-lifecycle',close.ok&&f.overlayMenu===0&&f.popupActivation.calls.length===1&&!close.menuTarget.windowFocus);
 // Controlled subscription commit uses the original React callback and hook.
 // The host task is a transport for useLayoutEffect, not a full React runtime.
 const late=popupActivation({capturedActive:false,commitOnTask:true}),lr=await late.send();
 check('popup-deferred-layout-commit-before-original-activation',lr.ok&&late.layoutCommitCount===1&&late.popupActivation.calls.length===1);
 check('popup-deferred-original-previous-tree-retained',late.previousTree===late.popupActivation.tree&&lr.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted===true);
 check('popup-one-task-no-input-ack',lr.menuTarget.windowFocus.menuTreeActivation?.activationPhase==='native-followup'&&lr.menuTarget.windowFocus.menuTreeActivation.physicalInputProven===false&&late.keyCalls.length===1&&late.firstStageCalls===0);
 const lc=await late.send();check('popup-deferred-close-preserved',lc.ok&&late.popupActivation.calls.length===1&&late.overlayMenu===0);
 for(const label of ['close','second-game','popup-window','disabled','expired-task','clock-backwards']){
  const revoked=popupActivation({capturedActive:false,commitOnTask:true,afterCommit:f=>{
   if(label==='close')f.setOverlayMenu(0);
   else if(label==='second-game')f.ui.m_runningAppIDs.push(730);
   else if(label==='popup-window')f.popupActivation.tree.m_window={};
   else if(label==='disabled')f.popupActivation.tree.m_bIsEnabled=false;
   else if(label==='expired-task')f.advance(4001);
   else f.advance(-1);
  }}),rr=await revoked.send();
  check('popup-task-final-owner-'+label,rr.ok&&revoked.layoutCommitCount===1&&revoked.popupActivation.calls.length===0&&rr.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted===false);
 }
 const staged=popupActivation({nativeFollowup:false}),sr=await staged.send(),ticket=sr.menuTarget.windowFocus.menuTreeActivation?.ticket;
 check('popup-stage-does-not-activate',sr.ok&&typeof ticket==='string'&&staged.popupActivation.calls.length===0);
 const observe=id=>staged.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:staged.proof,menuGamePopupActivation:id});
 const wrong=await observe('wrong-ticket');check('popup-wrong-ticket-no-consumption',wrong.ok&&wrong.menuPopupActivation?.callbackSubmitted===false&&staged.popupActivation.calls.length===0);
 const first=await observe(ticket),twice=await observe(ticket);
 check('popup-native-ticket-once',first.ok&&first.menuPopupActivation?.callbackSubmitted===true&&twice.ok&&twice.menuPopupActivation?.callbackSubmitted===false&&staged.popupActivation.calls.length===1&&staged.keyCalls.length===1);
 for(const kind of ['no-event','exact-active','exact-inactive','invalid','foreign-host','foreign-app','newer-invalid','replaced-slot','no-observer']){
  const f=popupActivation({nativeFollowup:false,nativeFocusData:true});
  let callback,registrations=0,unregisters=0;
  if(kind!=='no-observer')f.client.Overlay.RegisterForOverlayActivated=fn=>{
   ++registrations;callback=fn;return {unregister(){++unregisters;}};
  };
  const r=await f.send(),a=r.menuTarget.windowFocus.menuTreeActivation;
  const initial=r.menuTarget.inputTrace.nativeRoute.activation;
  f.advance(30);
  const emit=(host,value)=>callback(host,f.proof.registeredAppid,value,false);
  if(kind==='exact-active'||kind==='newer-invalid')emit(f.proof.hostPid,true);
  if(kind==='exact-inactive')emit(f.proof.hostPid,false);
  if(kind==='invalid'||kind==='newer-invalid')emit(f.proof.hostPid,'true');
  if(kind==='foreign-host')emit(f.proof.hostPid+1,true);
  if(kind==='foreign-app')callback(f.proof.hostPid,730,true,false);
  const replacement=Object.freeze({owner:'foreign'});
  if(kind==='replaced-slot'){
   emit(f.proof.hostPid,true);
   f.window.__ymccMenuNativeActivationObservation=replacement;
  }
  f.advance(10);
  const result=await f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:a.ticket});
  const leaf=result.menuPopupActivation,stamp=leaf?.activationBeforeCallback;
  const state={'exact-active':'active','exact-inactive':'inactive',invalid:'invalid','newer-invalid':'invalid'}[kind]??'none';
  check('popup-native-event-timing-'+kind,['no-observer','replaced-slot'].includes(kind)?stamp===undefined:
   stamp?.state===state&&stamp.sampleMs===40&&stamp.eventMs===(state==='none'?null:30));
  check('popup-native-event-timing-original-boundary-'+kind,r.ok&&r.keyDelivered&&result.ok&&leaf.callbackSubmitted===true&&
   !leaf.physicalInputProven&&!leaf.inputCapabilityGranted&&initial.events.length===0&&f.keyCalls.length===1&&
   registrations===Number(kind!=='no-observer')&&unregisters===0&&Object.keys(leaf).length<=16&&Buffer.byteLength(JSON.stringify(leaf))<=4096&&
   (kind!=='replaced-slot'||f.window.__ymccMenuNativeActivationObservation===replacement));
  const replay=await f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:a.ticket});
  check('popup-native-event-timing-no-replay-'+kind,replay.menuPopupActivation?.callbackSubmitted===false&&
   replay.menuPopupActivation?.activationBeforeCallback===undefined&&f.keyCalls.length===1&&f.popupActivation.calls.length===1);
 }
 // A short registration can be visible while the desktop cache is still
 // selected. Only the existing popup continuation may move this write.
 for(const kind of ['open','healthy','no-popup','client-ui','foreign-app','expired','closed','window','cache','api','during-focus','uncertain']){
  const f=popupActivation({nativeFocusData:true,model:{throwSupplement:kind==='uncertain'},
   afterKey:kind==='no-popup'?g=>g.nav.m_LastActiveFocusNavTree.m_ID='not-QAM':undefined,
   nativeFocusMutation:kind==='during-focus'?g=>g.composition.overview.shortcut_override_appid=730:undefined});
  Object.assign(f.window.FocusedAppWindowStore,{m_unFocusedAppID:kind==='healthy'?f.proof.appid:413080,
   m_nFocusedWindowID:0,GetFocusedOverlayAppID:()=>0,GetFocusedOverlayPID:()=>0});
  f.ui.m_mainInstanceUIMode=4;
  const r=await f.fn({operation:'menu.button',menu:'quick-access',qamRoute:'game',menuGame:f.proof,
   qamEdge:{issuedAt:f.now,deadline:f.now+3000}}),a=r.menuTarget.windowFocus?.menuTreeActivation;
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:a.ticket});
  if(kind==='no-popup'){
   check('desktop-no-ticket-keeps-write',r.ok&&r.keyDelivered&&r.runtimeAccepted&&a?.status!=='pending-browser-task'&&
    f.keyCalls.length===1&&extra(f).length===1&&r.menuTarget.composition.nativeRequestSubmitted);
   continue;
  }
  check('desktop-ticket-'+kind,r.ok&&r.keyDelivered&&r.runtimeAccepted&&a?.status==='pending-browser-task');
  check('desktop-order-'+kind,extra(f).length===Number(kind==='healthy'));
  f.advance(kind==='expired'?3010:75);
  if(kind==='client-ui'||kind==='foreign-app')f.window.FocusedAppWindowStore.m_unFocusedAppID=kind==='client-ui'?769:730;
  if(kind==='closed')f.setOverlayMenu(0);
  if(kind==='window')f.windows.m_mapAppWindows.get(f.proof.appid).focusedWindowID++;
  if(kind==='cache')f.ensureQueueObject[0]=730;
  let foreign=0;
  if(kind==='api')f.composition.api.SetComposition=()=>++foreign;
  const next=await observe(),leaf=next.menuPopupActivation;
  const count=Number(['open','healthy','uncertain'].includes(kind));
  check('desktop-write-count-'+kind,extra(f).length===count&&foreign===0&&f.keyCalls.length===1);
  if(kind==='open'||kind==='uncertain'){
   const write=extra(f)[0];
   check('desktop-same-tuple-'+kind,leaf.callbackSubmitted&&write.self===f.composition.api&&write.mode===2&&
    write.windowID===0xabc&&JSON.stringify(write.queue)===JSON.stringify([f.proof.appid,769])&&
    leaf.compositionHandoff===(kind==='open'?'submitted':'uncertain')&&f.popupActivation.calls.length===1);
   check('desktop-no-input-claim-'+kind,!leaf.physicalInputProven&&!leaf.inputCapabilityGranted&&
    Object.keys(leaf).length<=16&&Buffer.byteLength(JSON.stringify(leaf))<=4096);
  }
  const replay=await observe();
  check('desktop-once-'+kind,!replay.menuPopupActivation.callbackSubmitted&&extra(f).length===count&&f.keyCalls.length===1);
 }
 const replaced=popupActivation({nativeFollowup:false}),old=await replaced.send(),oldTicket=old.menuTarget.windowFocus.menuTreeActivation?.ticket;
 await replaced.send();const cancelled=await replaced.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:replaced.proof,menuGamePopupActivation:oldTicket});
 check('popup-close-retires-native-ticket',cancelled.ok&&cancelled.menuPopupActivation?.callbackSubmitted===false&&replaced.popupActivation.calls.length===0&&replaced.overlayMenu===0);
},'popup-activation');
add('popup activation rejects wrong tree mount unknown method and duplicate context row',async()=>{
 for(const [label,change]of [
  ['wrong-id',f=>f.popupActivation.tree.m_ID='other-game-menu'],
  ['wrong-context',f=>f.popupActivation.tree.m_context={}],
  ['different-root',f=>f.popupActivation.tree.m_Root.m_Tree={}],
  ['foreign-document',f=>f.popupActivation.element.ownerDocument={}],
  ['detached-element',f=>f.popupActivation.element.nativeConnected=false],
  ['duplicate-row',f=>f.nav.m_rgGamepadNavigationTrees.push(f.popupActivation.tree)],
  ['unknown-activate',f=>f.popupActivation.tree.OnActivate=()=>{throw Error('foreign')}],
  ['method-accessor',f=>Object.defineProperty(f.popupActivation.tree,'OnActivate',{get(){throw Error('must not invoke')}})]
 ]){const f=popupActivation({afterKey:change}),r=await f.send();check('popup-reject-'+label,r.ok&&f.keyCalls.length===1&&f.popupActivation.calls.length===0&&r.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted!==true)}


 for(const phase of ['active-state-dispatch','outside-dispatch']){
  const f=popupActivation({capturedActive:false,afterKey:f=>{
   const call=()=>f.nav.OnActivate(f.popupActivation.popup);
   if(phase==='active-state-dispatch')f.popupActivation.tree.m_onActiveFocusStateChangedCallbacks.Register(call);
   else f.popupActivation.tree.m_lastFocusNode={Parent:null,SetFocusWithin:call};
  }}),r=await f.send(),o=r.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation;
  check('context-other-phase-no-browser-focus-'+phase,f.popupActivation.calls.length===0&&o.calls===1&&o.returned===1&&o.contextCallPhases[phase]===1&&o.contextCallPhases['activation-dispatch']===0);
  check('context-other-phase-restores-'+phase,o.restored&&Object.values(o.dispatchScopes).every(x=>x.restored));
 }
 for(const label of ['saved-reference','descriptor-change','unknown-method','foreign-this']){
  let captured,slot,changed;const f=popupActivation({afterKey:f=>{
   slot=f.popupActivation.tree.m_onActivateCallbacks;
   if(label==='unknown-method'){const original=slot.Dispatch;slot.Dispatch=function(...args){return Reflect.apply(original,this,args)};}
   const focus=f.popupActivation.view.SetFocus;
   f.popupActivation.view.SetFocus=function(...args){
    captured=slot.Dispatch;
    if(label==='descriptor-change'){Object.defineProperty(slot,'Dispatch',{enumerable:!Object.getOwnPropertyDescriptor(slot,'Dispatch').enumerable});changed=Object.getOwnPropertyDescriptor(slot,'Dispatch');}
    if(label==='foreign-this')Reflect.apply(captured,{m_vecCallbacks:[()=>f.nav.OnActivate(f.popupActivation.popup)]},[true,f.popupActivation.tree]);
    return Reflect.apply(focus,this,args);
   };
  }}),r=await f.send(),o=r.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation,d=o.dispatchScopes['activation-dispatch'];
  check('dispatch-observation-keeps-single-action-'+label,r.ok&&f.keyCalls.length===1&&f.popupActivation.calls.length===1);
  if(label==='unknown-method')check('dispatch-profile-unknown-keeps-context-unclassified',d.status==='method-profile-unknown'&&!d.restored&&o.contextCallPhases.unclassified===1);
  else if(label==='descriptor-change')check('dispatch-descriptor-cas-preserves-new-owner',d.status==='slot-descriptor-changed-during-callback'&&!d.restored&&slot.Dispatch===captured&&Object.getOwnPropertyDescriptor(slot,'Dispatch').enumerable===changed.enumerable);
  else check('dispatch-exact-original-slot-restored-'+label,d.restored&&!Object.hasOwn(slot,'Dispatch'));
  if(label==='foreign-this')check('dispatch-foreign-this-unclassified',d.foreignCalls===1&&o.contextCallPhases.unclassified===1&&o.contextCallPhases['activation-dispatch']===1);
  if(label!=='unknown-method'){
   const before=JSON.stringify(o);Reflect.apply(captured,{m_vecCallbacks:[()=>{}]},[null,null]);
   check('dispatch-saved-reference-no-late-observation-'+label,JSON.stringify(o)===before);
  }
 }

 for(const label of ['inherited','fixed-writable','fixed-readonly','accessor','unknown-method','replacement']){
  let original,own,prototype,reads=0,replacement;
  const f=popupActivation({afterKey:f=>{
   const c=f.nav;own=Object.getOwnPropertyDescriptor(c,'OnActivate');original=own.value;prototype=Object.getPrototypeOf(c);
   if(label==='inherited'){const next=Object.create(prototype);Object.defineProperty(next,'OnActivate',own);Object.setPrototypeOf(c,next);delete c.OnActivate;}
   if(label==='fixed-writable')Object.defineProperty(c,'OnActivate',{...own,configurable:false});
   if(label==='fixed-readonly')Object.defineProperty(c,'OnActivate',{...own,configurable:false,writable:false});
   if(label==='accessor')Object.defineProperty(c,'OnActivate',{get(){++reads;return original},configurable:true});
   if(label==='unknown-method')c.OnActivate=function(...args){return Reflect.apply(original,this,args)};
   if(label==='replacement'){
    const focus=f.popupActivation.view.SetFocus;replacement=function(...args){return Reflect.apply(original,this,args)};
    f.popupActivation.view.SetFocus=function(...args){const value=Reflect.apply(focus,this,args);c.OnActivate=replacement;return value};
   }
  }}),r=await f.send(),a=r.menuTarget.windowFocus.menuTreeActivation,o=a.contextActivationObservation;
  check('suffix-preserves-action-'+label,r.ok&&a.callbackSubmitted===true&&f.popupActivation.calls.length===1&&f.keyCalls.length===1);
  if(label==='inherited')check('suffix-inherited-slot-deleted',o?.calls===1&&o.returned===1&&o.restored===true&&!Object.hasOwn(f.nav,'OnActivate')&&f.nav.OnActivate===original);
  else if(label==='fixed-writable')check('suffix-fixed-writable-restored',o?.restored===true&&Object.getOwnPropertyDescriptor(f.nav,'OnActivate').value===original&&Object.getOwnPropertyDescriptor(f.nav,'OnActivate').configurable===false);
  else if(label==='fixed-readonly')check('suffix-readonly-unknown-keeps-action',o?.status==='slot-not-reversible'&&o.calls===0&&f.nav.OnActivate===original);
  else if(label==='accessor')check('suffix-accessor-no-extra-read',o?.status==='method-profile-unknown'&&reads===1&&typeof Object.getOwnPropertyDescriptor(f.nav,'OnActivate').get==='function');
  else if(label==='unknown-method')check('suffix-unknown-method-keeps-action',o?.status==='method-profile-unknown'&&o.calls===0);
  else check('suffix-does-not-clobber-replacement',o?.status==='slot-replaced-during-callback'&&o.restored===false&&f.nav.OnActivate===replacement);
 }
 for(const label of ['same-value-flags','locked-slot','saved-reference','prototype-change']){
  let captured,descriptorAfter,original,own;
  const f=popupActivation({afterKey:f=>{
   const c=f.nav;own=Object.getOwnPropertyDescriptor(c,'OnActivate');original=own.value;
   if(label==='prototype-change'){const p=Object.create(Object.getPrototypeOf(c));Object.defineProperty(p,'OnActivate',own);Object.setPrototypeOf(c,p);delete c.OnActivate;}
   const focus=f.popupActivation.view.SetFocus;
   f.popupActivation.view.SetFocus=function(...args){
    captured=c.OnActivate;
    if(label==='same-value-flags')Object.defineProperty(c,'OnActivate',{enumerable:!Object.getOwnPropertyDescriptor(c,'OnActivate').enumerable});
    if(label==='locked-slot')Object.defineProperty(c,'OnActivate',{configurable:false,writable:false});
    if(label==='prototype-change')Object.setPrototypeOf(c,{OnActivate:original});
    descriptorAfter=Object.getOwnPropertyDescriptor(c,'OnActivate');
    return Reflect.apply(focus,this,args);
   };
  }}),r=await f.send(),a=r.menuTarget.windowFocus.menuTreeActivation,o=a.contextActivationObservation;
  check('suffix-review-preserves-action-'+label,r.ok&&a.callbackSubmitted===true&&f.popupActivation.calls.length===1&&f.keyCalls.length===1);
  if(label==='same-value-flags'||label==='locked-slot')check('suffix-review-full-descriptor-cas-'+label,o?.status==='slot-descriptor-changed-during-callback'&&!o.restored&&JSON.stringify(Object.getOwnPropertyDescriptor(f.nav,'OnActivate'))===JSON.stringify(descriptorAfter)&&f.nav.OnActivate===captured);
  if(label==='prototype-change')check('suffix-review-prototype-change-unknown',o?.restored===true&&o.status==='prototype-source-changed-after-observation'&&!Object.hasOwn(f.nav,'OnActivate'));
  const before=JSON.stringify(o),returned=Reflect.apply(captured,f.nav,[f.popupActivation.popup]);
  check('suffix-review-saved-reference-no-late-observation-'+label,JSON.stringify(o)===before&&returned===undefined);
 }

 for(const label of ['unknown-dispatch','duplicate-qam','missing-qam','accessor-index','oversize']){
  let reads=0;
  const f=popupActivation({afterKey:f=>{
   const callbacks=f.popupActivation.tree.m_onActivateCallbacks,list=callbacks.m_vecCallbacks;
   if(label==='unknown-dispatch'){const original=callbacks.Dispatch;callbacks.Dispatch=function(...args){return Reflect.apply(original,this,args)};}
   if(label==='duplicate-qam')list.push(list[1]);
   if(label==='missing-qam')list.splice(1,1);
   if(label==='accessor-index'){const fn=list[1];Object.defineProperty(list,'1',{get(){++reads;return fn},configurable:true});}
   if(label==='oversize')while(list.length<65)list.push(()=>{});
  }}),r=await f.send(),o=r.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation;
  check('suffix-subscription-action-preserved-'+label,r.ok&&f.keyCalls.length===1&&f.popupActivation.calls.length===(label==='duplicate-qam'?2:label==='missing-qam'?0:1));
  if(label==='duplicate-qam'||label==='missing-qam')check('suffix-subscription-exact-count-'+label,o?.subscriptionStatus==='profiled-held-list'&&o.originalQamCallbacks===(label==='duplicate-qam'?2:0));
  else check('suffix-subscription-unknown-'+label,o?.subscriptionStatus==='unknown'&&o.callbackCount===null&&o.originalQamCallbacks===null);
  if(label==='accessor-index')check('suffix-subscription-index-getter-only-original-dispatch',reads===1);
 }

},'popup-activation');
add('final popup current source revocation refuses activation',async()=>{
 for(const label of ['window','document','game-list']){
  const f=popupActivation();let reads=0;Object.defineProperty(f.popupActivation.element,'isConnected',{get(){
   if(++reads===1){if(label==='window')f.popupActivation.tree.m_window={};else if(label==='document')f.popupActivation.popup.document={};else f.ui.m_runningAppIDs.push(730)}return true;
  }});const r=await f.send();check('popup-final-revoke-'+label,r.ok&&f.popupActivation.calls.length===0&&r.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted!==true);
 }
},'popup-activation');
add('uncertain popup activation is not retried or converted into key replay',async()=>{
 const f=popupActivation({throwFocus:true}),r=await f.send();
 check('popup-uncertain-once',r.ok&&f.keyCalls.length===1&&f.popupActivation.calls.length===1&&r.menuTarget.windowFocus.menuTreeActivation.callbackSubmitted===true&&r.menuTarget.windowFocus.menuTreeActivation.status==='original-popup-tree-activation-uncertain');
 const observation=r.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation;check('popup-throw-before-suffix-restores',observation?.calls===0&&observation.restored===true);
 check('popup-throw-restores-both-dispatch-slots',Object.values(observation.dispatchScopes).every(x=>x.restored)&&observation.dispatchScopes['activation-dispatch'].threw===1&&observation.dispatchScopes['active-state-dispatch'].calls===0);
},'popup-activation');
add('exact multiple inspect main and registered trees preserve prior routes',async()=>{
 for(const opts of [{healthy:true,single:true},{single:false}]){
  const f=popupActivation({model:opts}),r=await f.send();check('popup-excluded-alias-form',r.ok&&f.popupActivation.calls.length===0&&!r.menuTarget.windowFocus);
 }
 const f=popupActivation(),r=await f.send('menu.inspect');check('popup-inspect-zero',r.ok&&f.keyCalls.length===0&&f.popupActivation.calls.length===0);
 const main=popupActivation(),mr=await main.send('menu.button','main');check('popup-main-zero',mr.ok&&main.popupActivation.calls.length===0&&!mr.menuTarget.windowFocus?.menuTreeActivation);
 const reg=registeredFocus({popup:true}),rr=await reg.send();check('popup-registered-path-preserved',rr.ok&&reg.focus.native.length===2&&rr.menuTarget.windowFocus.callbackSubmitted===true&&!rr.menuTarget.windowFocus.menuTreeActivation);
},'popup-activation');

add('original game edge also bounds synchronous presentation after delivery',async()=>{
 for(const variant of ['inside','handler-returned-late','late-composition-read','late-composition-return']){
  let focusReads=0;
  const f=registeredFocus({popup:true,afterKey:f=>{
   if(variant==='inside')f.advance(40);
   if(variant==='handler-returned-late')f.advance(41);
   if(variant==='late-composition-read'){
    const record=f.windows.m_mapAppWindows.get(f.composition.sourceA);
    Object.defineProperty(record,'focusedWindowID',{get(){if(++focusReads===2)f.advance(41);return 0xabc;}});
   }
  }});
  if(variant==='late-composition-return'){
   const api=f.composition.api,set=api.SetComposition;
   api.SetComposition=function(...args){const reply=set.apply(this,args);if(extra(f).length===1)f.advance(41);return reply;};
  }
  const r=await strict(f,{issuedAt:f.now,deadline:f.now+40}),inside=variant==='inside';
  check('sync-edge-original-result-'+variant,r.ok&&r.runtimeAccepted&&r.keyDelivered&&r.menuTarget.buttonDispatch==='returned'&&
   f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
  const submitted=inside||variant==='late-composition-return';
  check('sync-edge-composition-'+variant,extra(f).length===Number(submitted)&&
   r.menuTarget.composition?.nativeRequestSubmitted===submitted&&
   (submitted||r.menuTarget.composition.status==='composition-origin-edge-expired')&&
   (variant!=='late-composition-read'||focusReads>=2));
  check('sync-edge-coordinator-'+variant,f.focus.native.length===2*Number(inside)&&
   (inside?r.menuTarget.windowFocus?.callbackSubmitted===true:variant==='late-composition-return'?
    r.menuTarget.windowFocus?.reason==='registered-focus-origin-edge-expired':!r.menuTarget.windowFocus));
 }
 const f=popupActivation({nativeFocusData:true,nativeFollowup:false});
 Object.defineProperty(f.popupActivation.element,'isConnected',{get(){f.advance(41);return true;}});
 const r=await strict(f,{issuedAt:f.now,deadline:f.now+40}),a=r.menuTarget.windowFocus?.menuTreeActivation;
 check('sync-edge-popup-init-still-open',r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.overlayMenu===2&&f.menu===0&&f.keyCalls.length===1);
 check('sync-edge-popup-init-no-expired-ticket',a?.reason==='popup-origin-edge-expired'&&a.callbackSubmitted===false&&
   !a.ticket&&f.popupActivation.calls.length===0);
},'popup-late');

add('late original composition observation cannot redirect a held popup activation',async()=>{
 const f=popupActivation();let armed=false;
 Object.defineProperty(f.popupActivation.element,'isConnected',{get(){armed=true;return true}});
 const cs=f.overlay.CompositionStateStore,original=cs.GetCompositionState;
 cs.GetCompositionState=function(){const state=original.call(this);if(armed){armed=false;f.popupActivation.tree.m_window={};}return state};
 const r=await f.send();check('popup-late-owner-revoked',r.ok&&f.keyCalls.length===1&&f.popupActivation.calls.length===0&&r.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted===false);
 check('popup-late-owner-reason-preserved',r.menuTarget.windowFocus.menuTreeActivation?.reason==='popup-tree-owner-changed-before-activation');
 check('popup-late-owner-first-failure-known',r.menuTarget.windowFocus.menuTreeActivation?.currentFailure==='tree-popup');
 for(const variant of ['late-open','first-read-throws','first-read-unknown','first-read-other','not-open','expires','other-menu','store-changed','host-lost','composition-owner-lost',
   'owner-read-throws','menu-changes-before-submit']){
  let reads=0;
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false,afterKey:f=>{
   const w=f.overlay,store=w.MenuStore,read=store.GetOpenSideMenu;
   store.GetOpenSideMenu=function(){
    ++reads;
    if(reads===1){
     if(variant==='first-read-throws')throw Error('first-menu-read-unavailable');
     if(variant==='first-read-unknown')return undefined;
     if(variant==='first-read-other')return 1;
     return 0;
    }
    if(variant==='not-open')return 0;
    if(reads===3){
     if(variant==='expires')f.advance(201);
     if(variant==='store-changed')w.MenuStore={...store};
     if(variant==='host-lost')f.windows.GetInstanceForPID=()=>null;
     if(variant==='composition-owner-lost')w.MainRunningAppID=730;
     if(variant==='owner-read-throws')f.windows.GetInstanceForPID=()=>{throw Error('late-held-host-read-unavailable');};
    }
    if(reads>=5&&variant==='menu-changes-before-submit')return 1;
    return variant==='other-menu'?1:Reflect.apply(read,this,[]);
   };
  }});
  const first=await strict(f,{issuedAt:f.now,deadline:f.now+200});
  const a=first.menuTarget?.windowFocus?.menuTreeActivation,accepted=['late-open','first-read-throws','first-read-unknown'].includes(variant);
  check('popup-final-open-same-button-'+variant,first.ok&&first.keyDelivered&&f.keyCalls.length===1&&f.menu===0&&reads>=3&&
   first.runtimeAccepted===!['not-open','other-menu','menu-changes-before-submit','store-changed'].includes(variant)&&
   (variant!=='store-changed'||first.menu===null&&first.menuTarget.menuReadback==='store-changed-after-key'));
  check('popup-final-open-once-'+variant,(typeof a?.ticket==='string')===accepted&&
   f.popupActivation.calls.length===0&&Boolean(first.menuTarget.composition?.nativeRequestSubmitted)===accepted);
  if(accepted){
   const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:a.ticket});
   const next=await observe(),replay=await observe();
   check('popup-final-open-original-activation-once-'+variant,next.ok&&next.mutated&&next.menuPopupActivation.callbackSubmitted===true&&
    !next.menuPopupActivation.physicalInputProven&&f.popupActivation.calls.length===1&&f.keyCalls.length===1&&
    replay.menuPopupActivation.reason==='popup-ticket-not-current');
  }
 }
 for(const variant of ['sync-menu-read-throws','sync-composition-read-throws','sync-read-never-recovers','sync-read-revokes-host',
   'sync-read-revokes-account','sync-read-revokes-composition']){
  let reads=0,faults=0;
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false,afterKey:f=>{
   const w=f.overlay,store=w.MenuStore,read=store.GetOpenSideMenu,cs=w.CompositionStateStore,composition=cs.GetCompositionState;
   const fault=()=>{
    ++faults;
    if(variant==='sync-read-revokes-host')f.windows.GetInstanceForPID=()=>null;
    if(variant==='sync-read-revokes-account')f.window.settingsStore.m_CMInterface.steamid.GetAccountID=()=>43;
    if(variant==='sync-read-revokes-composition')w.MainRunningAppID=730;
    throw Error('settled-menu-state-read-unavailable');
   };
   store.GetOpenSideMenu=function(){
    if(++reads===1)return 0;
    if(variant==='sync-read-never-recovers'||reads===2&&variant==='sync-menu-read-throws')return fault();
    return Reflect.apply(read,this,[]);
   };
   if(variant!=='sync-menu-read-throws'&&variant!=='sync-read-never-recovers')cs.GetCompositionState=function(){
    if(faults===0)return fault();
    return Reflect.apply(composition,this,[]);
   };
  }});
  const r=await strict(f),a=r.menuTarget?.windowFocus?.menuTreeActivation,lost=variant.startsWith('sync-read-revokes-'),
   accepted=!lost&&variant!=='sync-read-never-recovers';
  check('qam-state-sync-delivered-'+variant,r.keyDelivered===true&&r.menuTarget?.buttonDispatch==='returned'&&
   f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0&&faults>0);
  check('qam-state-sync-receipt-'+variant,lost?!r.ok&&r.reason===(variant==='sync-read-revokes-composition'?
   'steam-qam-game-composition-changed-after-key':'steam-menu-game-window-changed'):
   r.ok&&r.runtimeAccepted===accepted&&r.menuTarget.gameState?.status==='native-registration-observation-unavailable'&&
    r.menuTarget.gameState.stateWritten===false);
  check('qam-state-sync-continuation-'+variant,(typeof a?.ticket==='string')===accepted&&
   Boolean(r.menuTarget.composition?.nativeRequestSubmitted)===accepted&&f.popupActivation.calls.length===0);
  if(accepted){
   const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:a.ticket});
   const next=await observe(),replay=await observe();
   check('qam-state-sync-activate-once-'+variant,next.ok&&next.menuPopupActivation.callbackSubmitted===true&&
    replay.menuPopupActivation.reason==='popup-ticket-not-current'&&f.popupActivation.calls.length===1&&f.keyCalls.length===1);
  }
 }
  for(const variant of ['same-store','replaced-before-followup','replaced-during-composition']){
   const f=popupActivation({nativeFocusData:true,nativeFollowup:false}),w=f.overlay,store=w.MenuStore;
   const first=await strict(f),ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
   check('popup-menu-store-original-edge-'+variant,first.ok&&first.runtimeAccepted&&first.keyDelivered&&
    typeof ticket==='string'&&f.keyCalls.length===1&&f.popupActivation.calls.length===0);
   const replacement={...store};
   if(variant==='replaced-before-followup')w.MenuStore=replacement;
   if(variant==='replaced-during-composition'){
    const cs=w.CompositionStateStore,read=cs.GetCompositionState;
    cs.GetCompositionState=function(){const state=read.call(this);w.MenuStore=replacement;return state;};
   }
   const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
   const next=await observe(),accepted=variant==='same-store',a=next.menuPopupActivation;
   check('popup-menu-store-one-owner-'+variant,next.ok&&a.callbackSubmitted===accepted&&next.mutated===accepted&&
     f.popupActivation.calls.length===Number(accepted)&&f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
   if(!accepted)check('popup-menu-store-revocation-receipt-'+variant,w.MenuStore===replacement&&
    (variant==='replaced-before-followup'?a.reason==='popup-ticket-menu-store-changed':
     a.reason==='popup-tree-owner-changed-before-activation'&&a.currentFailure==='menu-store'));
   const replay=await observe();check('popup-menu-store-ticket-consumed-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
    f.popupActivation.calls.length===Number(accepted)&&f.keyCalls.length===1);
  }
 for(const [variant,state] of [['held-open',2],['held-closed',0],['guide',1]]){
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false,afterKey:f=>{f.overlay.MenuStore.m_eOpenSideMenu=2;}});
  const w=f.overlay,store=w.MenuStore;
  store.m_eOpenSideMenu=0;
  store.GetOpenSideMenu=({GetOpenSideMenu(){return this.m_eOpenSideMenu}}).GetOpenSideMenu;
  const first=await strict(f),ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  check('popup-final-menu-original-opening-'+variant,first.ok&&first.keyDelivered&&first.runtimeAccepted&&
   typeof ticket==='string'&&f.keyCalls.length===1&&f.popupActivation.calls.length===0);
  let reads=0;
  const cs=w.CompositionStateStore,read=cs.GetCompositionState;
  cs.GetCompositionState=function(){
   const original=Reflect.apply(read,this,[]);
   if(++reads===2)store.m_eOpenSideMenu=state;
   return original;
  };
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation,same=state===2;
  check('popup-final-menu-only-current-opening-'+variant,reads>=2&&next.ok&&a.callbackSubmitted===same&&next.mutated===same&&
   f.popupActivation.calls.length===Number(same)&&store.m_eOpenSideMenu===state&&f.menu===0&&f.keyCalls.length===1&&
   (same||a.reason==='popup-tree-owner-changed-before-native-observation'&&a.currentFailure==='menu-opening'));
  const replay=await observe();
  check('popup-final-menu-ticket-consumed-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
   f.keyCalls.length===1&&f.popupActivation.calls.length===Number(same));
 }
 for(const variant of ['held-raw-store','replaced-raw-store','replaced-store-getter','unknown-store-getter',
   'unknown-late-view','unknown-late-registration','unknown-late-window','unknown-late-native-slot','unknown-late-native-descriptor',
   'unknown-late-context','unknown-late-disabled','unknown-late-root',
   'unobserved-stable','unobserved-replaced','unobserved-shadowed']){
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false,afterKey:f=>{f.overlay.MenuStore.m_eOpenSideMenu=2;}});
  const w=f.overlay,store=w.MenuStore,{view}=f.popupActivation,focus=view.SetFocus;
  const unobserved=variant.startsWith('unobserved-'),originalContext=f.nav.OnActivate;
  let methodOwner,nearer;
  if(unobserved){
   methodOwner=Object.create(Object.getPrototypeOf(view),{SetFocus:Object.getOwnPropertyDescriptor(view,'SetFocus')});
   nearer=Object.create(methodOwner);delete view.SetFocus;Object.setPrototypeOf(view,nearer);Object.preventExtensions(view);
  }
  let lateGetterReads=0,reads=0;
  let foreignFocusCalls=0;
  let changedEnumerable;
  const foreignFocus=()=>{++foreignFocusCalls;};
  w.m_MenuStore=store;
  const lateRevocation=variant.startsWith('unknown-late-'),foreign={};
  const proved=variant!=='unknown-store-getter'&&!lateRevocation&&!unobserved;
  const getter=Object.getOwnPropertyDescriptor({get MenuStore(){return this.m_MenuStore}},'MenuStore').get;
  Object.defineProperty(w,'MenuStore',{get:proved?getter:function(){return this.m_MenuStore;},configurable:true});
  f.overlay=new Proxy(w,{get(target,key,receiver){
   if(key==='MenuStore'&&(unobserved?f.nav.OnActivate!==originalContext:view.SetFocus!==focus)){
    ++lateGetterReads;if(proved)throw Error('late-menu-store-getter');
    if(variant==='unknown-late-view')f.nav.m_activeBrowserView=foreign;
    if(variant==='unknown-late-registration')f.popupActivation.tree.m_onActivateCallbacks.m_vecCallbacks.pop();
    if(variant==='unknown-late-window')f.nav.m_activeWindow=foreign;
    if(variant==='unknown-late-context')f.manager.m_ActiveContext=foreign;
    if(variant==='unknown-late-disabled')f.popupActivation.tree.m_bIsEnabled=false;
    if(variant==='unknown-late-root')f.popupActivation.tree.m_Root=foreign;
    if(variant==='unknown-late-native-slot')Object.defineProperty(view,'SetFocus',{value:foreignFocus});
    if(variant==='unknown-late-native-descriptor'){
     changedEnumerable=!Object.getOwnPropertyDescriptor(view,'SetFocus').enumerable;
     Object.defineProperty(view,'SetFocus',{enumerable:changedEnumerable});
    }
    if(variant==='unobserved-replaced')Object.defineProperty(methodOwner,'SetFocus',{value:foreignFocus});
    if(variant==='unobserved-shadowed')Object.defineProperty(nearer,'SetFocus',{value:foreignFocus});
   }
   return Reflect.get(target,key,receiver);
  }});
  f.windows.m_mapOverlayPopupByPID.set(f.proof.hostPid,f.overlay);
  w.CompositionStateStore.m_Instance=f.overlay;
  store.m_eOpenSideMenu=0;
  store.GetOpenSideMenu=({GetOpenSideMenu(){return this.m_eOpenSideMenu}}).GetOpenSideMenu;
  const first=await strict(f),ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  check('popup-final-raw-store-original-opening-'+variant,first.ok&&first.keyDelivered&&first.runtimeAccepted&&typeof ticket==='string');
  const cs=w.CompositionStateStore,read=cs.GetCompositionState;
  cs.GetCompositionState=function(){
   const previous=Reflect.apply(read,this,[]);
   if(++reads===2){
    if(variant==='replaced-raw-store')w.m_MenuStore={...store};
    if(variant==='replaced-store-getter')Object.defineProperty(w,'MenuStore',{get(){return store;},configurable:true});
   }
   return previous;
  };
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation,held=variant==='held-raw-store'||!proved&&!lateRevocation;
  if(unobserved){
   const same=variant==='unobserved-stable';
   check('popup-final-unobserved-original-slot-'+variant,reads>=2&&lateGetterReads===1&&next.ok&&
    a.nativeFocusObservation.nativeFocus.status==='slot-not-reversible'&&a.contextActivationObservation.restored===true&&
    a.callbackSubmitted===same&&next.mutated===same&&f.popupActivation.calls.length===Number(same)&&
    foreignFocusCalls===0&&view.SetFocus===(same?focus:foreignFocus)&&f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0&&
    (same||a.reason==='popup-native-focus-slot-changed'));
   const replay=await observe();
   check('popup-final-unobserved-no-replay-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
    f.keyCalls.length===1&&f.popupActivation.calls.length===Number(same)&&foreignFocusCalls===0);
   continue;
  }
  if(lateRevocation){
   const nativeSlotChanged=variant.startsWith('unknown-late-native-');
   const reason={'unknown-late-view':'popup-active-view-unconfirmed','unknown-late-registration':'popup-registration-owner-changed',
    'unknown-late-window':'popup-tree-owner-changed-before-callback','unknown-late-context':'popup-tree-owner-changed-before-callback',
    'unknown-late-disabled':'popup-tree-owner-changed-before-callback','unknown-late-root':'popup-tree-owner-changed-before-callback'
   }[variant]??'popup-native-focus-slot-changed';
   check('popup-final-read-cannot-revoke-then-submit-'+variant,reads>=2&&lateGetterReads===1&&next.ok&&!next.mutated&&
    a.callbackSubmitted===false&&a.reason===reason&&f.keyCalls.length===1&&f.popupActivation.calls.length===0&&f.menu===0&&
    a.nativeFocusObservation.nativeFocus.restored===!nativeSlotChanged&&a.contextActivationObservation.restored===true);
   if(nativeSlotChanged)check('popup-final-native-focus-preserves-later-slot-'+variant,foreignFocusCalls===0&&
    (variant==='unknown-late-native-slot'?view.SetFocus===foreignFocus:Object.getOwnPropertyDescriptor(view,'SetFocus')?.enumerable===changedEnumerable));
   const replay=await observe();
   check('popup-final-read-no-replay-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
    f.keyCalls.length===1&&f.popupActivation.calls.length===0);
   continue;
  }
  check('popup-final-raw-store-no-late-getter-'+variant,reads>=2&&next.ok&&lateGetterReads===Number(!proved)&&
   a.callbackSubmitted===held&&f.popupActivation.calls.length===Number(held)&&f.keyCalls.length===1&&f.menu===0&&
   (held||a.currentFailure===(variant==='replaced-raw-store'?'menu-store':'menu-opening')));
  const replay=await observe();
  check('popup-final-raw-store-ticket-consumed-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
   f.popupActivation.calls.length===Number(held)&&f.keyCalls.length===1);
 }
 {
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false}),w=f.overlay;
  const first=await strict(f),ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  check('popup-composition-owner-original-open',first.ok&&first.keyDelivered&&first.runtimeAccepted&&typeof ticket==='string');
  const cs=w.CompositionStateStore,read=cs.GetCompositionState;
  let reads=0;
  cs.GetCompositionState=function(){const state=Reflect.apply(read,this,[]);++reads;w.MainRunningApp=f.composition.other;return state;};
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation;
  check('popup-composition-owner-revoked-by-current-read',next.ok&&!next.mutated&&a.callbackSubmitted===false&&
   a.reason==='popup-tree-owner-changed-before-activation'&&a.currentFailure==='composition-owner'&&reads>0&&
   f.popupActivation.calls.length===0&&f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
  const replay=await observe();check('popup-composition-owner-ticket-consumed',replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
   f.popupActivation.calls.length===0&&f.keyCalls.length===1);
 }
 for(const variant of ['inside','at-deadline','queued-too-late','monotonic-expired','wall-regressed','expires-during-final-validation']){
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false}),w=f.overlay;
  const first=await strict(f,{issuedAt:f.now,deadline:f.now+200});
  const ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  check('popup-origin-edge-opened-'+variant,first.ok&&first.runtimeAccepted&&first.keyDelivered&&
   typeof ticket==='string'&&f.keyCalls.length===1&&f.popupActivation.calls.length===0);
  let lateRead=0;
  if(variant==='inside')f.advance(80);
  if(variant==='at-deadline')f.advance(200);
  if(variant==='queued-too-late')f.advance(201);
  if(variant==='monotonic-expired')f.advance(80,201);
  if(variant==='wall-regressed')f.advance(-1,80);
  if(variant==='expires-during-final-validation'){
   const cs=w.CompositionStateStore,read=cs.GetCompositionState;
   cs.GetCompositionState=function(){if(++lateRead===1)f.advance(201);return read.call(this);};
  }
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation,accepted=['inside','at-deadline'].includes(variant);
  check('popup-origin-edge-callback-'+variant,next.ok&&a.callbackSubmitted===accepted&&next.mutated===accepted&&
   f.popupActivation.calls.length===Number(accepted)&&f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0&&
   (accepted||a.reason==='popup-origin-edge-expired')&&
   (variant!=='expires-during-final-validation'||lateRead>0));
  const replay=await observe();check('popup-origin-edge-consumed-'+variant,
   replay.menuPopupActivation.reason==='popup-ticket-not-current'&&f.popupActivation.calls.length===Number(accepted)&&f.keyCalls.length===1);
 }
 for(const variant of ['held-root','foreign-window','foreign-browser-view','suppressed','keyboard','catchall','context-method','stale-hook','foreign-composition','late-window-change','unproven-holder','legacy-request',
   'select-late-held-root','select-late-foreign-window','select-late-suppressed-root']){
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false,capturedActive:variant!=='stale-hook'});
  f.ui.WindowStore.BHasStandaloneKeyboard=()=>variant==='keyboard';
  const first=await (variant==='legacy-request'?f.send():strict(f)),ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  check('popup-root-transition-initial-edge-'+variant,first.ok&&first.keyDelivered&&first.runtimeAccepted&&typeof ticket==='string'&&f.popupActivation.calls.length===0);
  const {root,popup,element,calls,tree}=f.popupActivation;
  tree.GetLastFocusedNode=()=>undefined; // No DOM focus node in the controlled transport.
  const selectLate=variant.startsWith('select-late-');
  f.nav.m_activeWindow=selectLate?popup:variant==='foreign-window'?{}:root;
  let moved=false;
  if(selectLate){
   const manager=f.manager,original=manager.GetActiveContext;
   manager.GetActiveContext=function(){
    const current=Reflect.apply(original,this,[]);
    if(!moved){
     moved=true;f.nav.m_activeWindow=variant==='select-late-foreign-window'?{}:root;
     if(variant==='select-late-suppressed-root')f.nav.m_bIsGamepadInputSuppressed=true;
    }
    return current;
   };
  }
  if(variant==='late-window-change')f.ui.WindowStore.BHasStandaloneKeyboard=()=>{f.nav.m_activeWindow={};return false;};
  if(variant==='foreign-browser-view')f.nav.m_activeBrowserView={};
  if(variant==='suppressed')f.nav.m_bIsGamepadInputSuppressed=true;
  if(variant==='catchall')f.manager.m_rgCatchAllGamepadInput.push(()=>{throw Error('must not execute interceptor')});
  let getterReads=0;
  if(variant==='context-method')Object.defineProperty(f.nav,'SetActive',{get(){++getterReads;throw Error('must not read accessor')}});
  if(variant==='foreign-composition')f.overlay.MainRunningApp=f.composition.other;
  if(variant==='unproven-holder')Object.defineProperty(element,'__reactFiber$controlled',{get(){++getterReads;throw Error('must not read fiber accessor')},configurable:true});
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation,accepted=variant==='held-root'||variant==='select-late-held-root';
  check('popup-root-transition-original-activation-'+variant,next.ok&&a.callbackSubmitted===accepted&&next.mutated===accepted&&
    f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0&&calls.length===Number(accepted)&&getterReads===0&&(!selectLate||moved));
  if(selectLate&&!accepted)check('popup-root-transition-keeps-admission-'+variant,
    variant==='select-late-foreign-window'?a.currentFailure==='active-popup':a.reason==='popup-receiver-root-handoff-unconfirmed');
  if(accepted)check('popup-root-transition-confirmed-without-input-claim',f.nav.m_activeWindow===popup&&f.previousTree===tree&&
    calls[0].value===true&&a.activeWindowRole==='receiver-root'&&a.status==='original-popup-tree-activation-submitted'&&
    a.nativeFocusObservation.nativeFocus.calls===1&&a.nativeFocusObservation.nativeFocus.nativeInputAcceptance==='UNKNOWN'&&a.physicalInputProven===false);
  else if(variant!=='foreign-composition')check('popup-root-transition-keeps-active-window-'+variant,f.nav.m_activeWindow!==popup&&f.previousTree===undefined);
  check('popup-root-transition-native-leaf-fits-'+variant,Object.keys(a).length<=16&&Buffer.byteLength(JSON.stringify(a))<=4096);
  const replay=await observe();check('popup-root-transition-one-ticket-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&f.keyCalls.length===1&&calls.length===Number(accepted));
 }
 for(const variant of ['root-at-open','naturally-restored','revoked-after-ticket','foreign-window','browser-view-active','suppressed','legacy-request','corrected-window','correction-revoked-before-ticket',
   'corrected-window-moved-after-ticket','corrected-window-cache-published','corrected-window-reader-replaced','corrected-window-moved-at-callback',
   'root-stale-caught-up','root-stale-callback','root-stale-view-replaced','root-stale-commit-replaced','root-stale-duplicate-at-open','root-stale-restored',
   'tree-recently-activated','root-current-view-replaced','root-current-commit-replaced',
   'root-unsubscribed-caught-up','root-unsubscribed-still-missing','root-unsubscribed-duplicate',
   'root-unsubscribed-view-replaced','root-unsubscribed-commit-replaced','root-unsubscribed-list-unverified']){
  const stale=variant.startsWith('root-stale-');
  const unsubscribed=variant.startsWith('root-unsubscribed-');
  let accessorReads=0;
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false,capturedActive:!stale,afterKey:f=>{
   if(f.overlayMenu!==2)return;
   const {root,tree}=f.popupActivation;
   tree.GetLastFocusedNode=()=>undefined;
   tree.m_tsLastActivated=100000;
   f.nav.m_activeWindow=variant==='foreign-window'?{}:root;
   if(variant==='browser-view-active')f.nav.m_activeBrowserView={};
   if(variant==='suppressed')f.nav.m_bIsGamepadInputSuppressed=true;
   if(variant==='root-stale-duplicate-at-open')tree.m_onActivateCallbacks.Register(f.popupNativeData.currentCallback);
   if(unsubscribed){
    const list=tree.m_onActivateCallbacks.m_vecCallbacks,index=list.indexOf(f.popupNativeData.currentCallback);
    assert(index>=0,'fixture lost its current registered callback');
    if(variant==='root-unsubscribed-list-unverified')
     Object.defineProperty(list,String(index),{get(){++accessorReads;return f.popupNativeData.currentCallback;},configurable:true});
    else list.splice(index,1);
   }
   if(variant.startsWith('corrected-window')||variant==='correction-revoked-before-ticket'){
    const {windows,sourceA}=f.composition,row=windows.m_mapAppWindows.get(sourceA);
    row.focusedWindowID+=1;
    if(variant==='correction-revoked-before-ticket'){
     // The prior correction succeeds; the displaced window must not inherit a ticket.
     f.ui.WindowStore.BHasStandaloneKeyboard=()=>{row.focusedWindowID+=1;return false;};
    }
   }
  }});
  f.ui.WindowStore.BHasStandaloneKeyboard=()=>false;
  const first=await (variant==='legacy-request'?f.send():strict(f));
  const {root,popup,calls,view}=f.popupActivation,ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  const originalNativeFocus=view.SetFocus;
  const eligible=variant.startsWith('corrected-window')||['root-at-open','naturally-restored','revoked-after-ticket',
    'tree-recently-activated','root-current-view-replaced','root-current-commit-replaced'].includes(variant)||
    stale&&variant!=='root-stale-duplicate-at-open'||unsubscribed&&variant!=='root-unsubscribed-list-unverified';
  check('popup-initial-root-qualified-ticket-'+variant,first.ok&&first.runtimeAccepted&&f.keyCalls.length===1&&
    f.overlayMenu===2&&f.menu===0&&calls.length===0&&accessorReads===0&&(typeof ticket==='string')===eligible);
  if(!eligible)continue;
  if(variant.startsWith('corrected-window'))check('popup-initial-root-proven-window-correction'+(variant==='corrected-window'?'':'-'+variant),first.menuTarget.composition.sameGameWindowCorrection===true);
  const accepted=['root-at-open','corrected-window','corrected-window-cache-published','root-stale-caught-up','root-unsubscribed-caught-up'].includes(variant);
  let replacementWindowReads=0;
  if(variant.startsWith('corrected-window-')){
   const {windows,sourceA,cs}=f.composition,map=windows.m_mapAppWindows,row=map.get(sourceA);
   if(variant==='corrected-window-moved-after-ticket')++row.focusedWindowID;
   if(variant==='corrected-window-cache-published'){
    const cache=cs.m_eLastPushedToWebHelperCompositionState;
    cs.m_eLastPushedToWebHelperCompositionState={...cache,windowID:row.focusedWindowID};
   }
   if(variant==='corrected-window-reader-replaced')windows.GetAppFocusedWindowID=()=>{++replacementWindowReads;return row.focusedWindowID;};
   if(variant==='corrected-window-moved-at-callback'){
    let reads=0;
    map.get=function(id){
     const value=Map.prototype.get.call(this,id);
     if(id===sourceA&&++reads===2)++value.focusedWindowID;
     return value;
    };
   }
  }
  if(variant==='naturally-restored')f.nav.m_activeWindow=popup;
  if(variant==='revoked-after-ticket')f.nav.m_bIsGamepadInputSuppressed=true;
  if(variant==='tree-recently-activated')f.popupActivation.tree.m_tsLastActivated+=1;
  if(stale&&variant!=='root-stale-callback'||variant.startsWith('root-current-')){
   const {owner,currentCallback,ye,b2}=f.popupNativeData;
   const list=f.popupActivation.tree.m_onActivateCallbacks.m_vecCallbacks,index=list.indexOf(stale?f.capturedPopupCallback:currentCallback);
   check('popup-initial-root-subscription-present-'+variant,index>=0);
   list[index]=currentCallback;
   if(variant.endsWith('view-replaced'))owner.m_browserView=new Proxy(f.popupActivation.view,{});
   if(variant.endsWith('commit-replaced')){
    const replacement=new Function('zt','Tr','return ('+environment.popupOriginalActivatedCallback+');')(true,ye.memoizedProps.onFocusNavActivated);
    ye.memoizedState.memoizedState[0]=replacement;b2.memoizedProps.onActivated=replacement;list[index]=replacement;
   }
   if(variant==='root-stale-restored')f.nav.m_activeWindow=popup;
  }
   if(unsubscribed&&variant!=='root-unsubscribed-still-missing'){
    const {owner,currentCallback,ye,b2}=f.popupNativeData;
    const callbacks=f.popupActivation.tree.m_onActivateCallbacks;
    if(variant.endsWith('commit-replaced')){
     const replacement=new Function('zt','Tr','return ('+environment.popupOriginalActivatedCallback+');')(true,ye.memoizedProps.onFocusNavActivated);
     ye.memoizedState.memoizedState[0]=replacement;b2.memoizedProps.onActivated=replacement;callbacks.Register(replacement);
    }else callbacks.Register(currentCallback);
    if(variant.endsWith('view-replaced'))owner.m_browserView=new Proxy(f.popupActivation.view,{});
    if(variant==='root-unsubscribed-duplicate')callbacks.Register(currentCallback);
   }
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation;
  check('popup-initial-root-single-activation-'+variant,next.ok&&a.callbackSubmitted===accepted&&next.mutated===accepted&&
   f.keyCalls.length===1&&calls.length===Number(accepted)&&a.physicalInputProven===false&&
   f.nav.m_activeWindow===(accepted||variant==='naturally-restored'||variant==='root-stale-restored'?popup:root));
  if(accepted)check('popup-initial-root-only-original-focus',calls[0].value===true&&a.nativeFocusObservation.nativeFocus.calls===1);
  if(variant==='naturally-restored'||variant==='root-stale-restored')check('popup-initial-root-no-redundant-focus-'+variant,a.reason==='popup-window-restored-before-followup');
  if(variant==='root-stale-callback')check('popup-initial-root-stale-still-refused',a.reason==='popup-registration-stale');
   if(variant==='root-unsubscribed-still-missing'||variant==='root-unsubscribed-duplicate')
    check('popup-initial-root-unmatched-cardinality-'+variant,a.reason==='popup-registration-not-unique');
  if(variant.endsWith('view-replaced')||variant.endsWith('commit-replaced'))
   check('popup-initial-root-no-adoption-'+variant,a.reason==='popup-ticket-subscription-owner-changed');
  if(variant==='tree-recently-activated')
   check('popup-initial-root-no-stale-gesture-'+variant,a.reason==='popup-ticket-tree-activation-changed');
  if(variant==='corrected-window-moved-after-ticket'||variant==='corrected-window-reader-replaced'||variant==='corrected-window-moved-at-callback')
   check('popup-initial-root-no-stale-window-'+variant,a.reason==='popup-ticket-window-correction-ended'&&replacementWindowReads===0);
  if(variant==='corrected-window-moved-at-callback')
   check('popup-initial-root-window-revocation-restores-observers',view.SetFocus===originalNativeFocus&&
    a.nativeFocusObservation.nativeFocus.restored===true&&a.contextActivationObservation.restored===true);
  check('popup-initial-root-receipt-fits-'+variant,Object.keys(a).length<=16&&Buffer.byteLength(JSON.stringify(a))<=4096);
  const replay=await observe();check('popup-initial-root-ticket-consumed-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&calls.length===Number(accepted));
 }
},'popup-late');
add('last original read cannot activate disabled unmounted or detached popup',async()=>{
 for(const label of ['disabled','unmounted','detached']){
  const f=popupActivation();let armed=false;Object.defineProperty(f.popupActivation.element,'isConnected',{get(){armed=true;return true}});
  const cs=f.overlay.CompositionStateStore,original=cs.GetCompositionState;
  cs.GetCompositionState=function(){const state=original.call(this);if(armed){armed=false;if(label==='disabled')f.popupActivation.tree.m_bIsEnabled=false;else if(label==='unmounted')f.popupActivation.tree.m_valueIsMounted.Value=false;else f.popupActivation.element.nativeConnected=false}return state};
  const r=await f.send();check('popup-final-mount-revoke-'+label,r.ok&&f.popupActivation.calls.length===0&&r.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted===false);
 }
},'popup-mount-final');
add('inactive captured QAM callback preserves original same-tree ancestry filter',async()=>{
 const f=popupActivation({capturedActive:false}),r=await f.send();
 check('popup-original-previous-tree-retained',r.ok&&r.menuTarget.windowFocus.menuTreeActivation?.callbackSubmitted===true&&f.previousTree===f.popupActivation.tree);
 check('popup-inactive-captured-filter-preserved',f.popupActivation.calls.length===0&&f.keyCalls.length===1);
 const observation=r.menuTarget.windowFocus.menuTreeActivation.contextActivationObservation;check('popup-inactive-context-suffix-absent-restored',observation?.calls===0&&observation.returned===0&&observation.restored===true);
},'popup-previous');

add('committed held popup records its actual native focus without adding actions',async()=>{
 const f=popupActivation({nativeFocusData:true}),r=await f.send(),a=r.menuTarget.windowFocus.menuTreeActivation,n=a.nativeFocusObservation;
 check('native-popup-holder-bound',n?.status==='committed-popup-holder-confirmed'&&n.registeredIsCurrent===true);
 check('native-popup-one-actual-focus',n.nativeFocus.calls===1&&n.nativeFocus.trueCalls===1&&n.nativeFocus.falseCalls===0&&n.nativeFocus.returned===1&&n.nativeFocus.threw===0);
 check('native-popup-restored-and-no-ack',n.nativeFocus.restored&&n.nativeFocus.status==='original-native-focus-scope-observed'&&n.nativeFocus.nativeInputAcceptance==='UNKNOWN'&&n.nativeFocus.physicalInputProven===false);
 check('native-popup-original-action-once',r.ok&&f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.previousTree===f.popupActivation.tree&&f.activationTail===1);
 const before=f.popupActivation.calls.length;await f.send();check('native-popup-close-preserved',f.overlayMenu===0&&f.popupActivation.calls.length===before);
},'popup-native-focus-positive');
add('native focus observation refuses foreign holders and preserves original completion',async()=>{
 for(const [label,change]of [
  ['root-current',f=>f.popupNativeData.rootFiber.stateNode.current={}],
  ['current-b2',f=>f.popupNativeData.b2.memoizedProps.onActivated=()=>{}],
  ['tree-ref',f=>f.popupNativeData.b2.memoizedProps.navTreeRef.current={}],
  ['portal',f=>f.popupNativeData.portal.stateNode.containerInfo={}],
  ['holder-window',f=>f.popupNativeData.owner.m_viewWindow={}],
  ['holder-root',f=>f.popupNativeData.owner.m_rootElement={}],
  ['focus-accessor',f=>Object.defineProperty(f.popupActivation.view,'SetFocus',{get(){return f.originalNativeFocus},configurable:true})],
  ['hook-ambiguous',f=>{const h=f.popupNativeData.ye.memoizedState;h.next={memoizedState:h.memoizedState,next:null}}],
  ['parent-source',f=>f.popupNativeData.parent.type=()=>{}],
  ['foreign-document',f=>f.popupNativeData.container.nativeDocument={}],
  ['detached-container',f=>f.popupNativeData.container.nativeConnected=false],
  ['fiber-accessor',f=>Object.defineProperty(f.popupActivation.element,'__reactFiber$controlled',{get(){++f.fiberGetterReads;return f.popupNativeData.leaf},configurable:true})],
  ['ambiguous-fiber',f=>f.popupActivation.element.__reactFiber$other=f.popupNativeData.leaf],
  ['frozen-native-slot',f=>Object.defineProperty(f.popupActivation.view,'SetFocus',{value:f.popupActivation.view.SetFocus,writable:false,configurable:false})]
 ]){
  const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.fiberGetterReads=0;f.originalNativeFocus=f.popupActivation.view.SetFocus;change(f)}}),r=await f.send(),n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
  check('native-popup-no-foreign-observation-'+label,n?.nativeFocus?.calls!==1&&f.popupActivation.calls.length===1&&f.keyCalls.length===1);
  check('native-popup-no-fiber-getter-'+label,f.fiberGetterReads===0);
 }
 const inactive=popupActivation({nativeFocusData:true,capturedActive:false,currentActive:false}),ir=await inactive.send();
 check('native-popup-inactive-unchanged',inactive.popupActivation.calls.length===0&&inactive.keyCalls.length===1&&ir.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation.status==='committed-component-not-active');
 for(const variant of ['stale','missing','duplicate','caught-up','owner-changed','stale-holder-unknown','missing-holder-unknown','duplicate-holder-unknown','current-holder-unknown','late-registration-drop','late-view-replaced','late-view-accessor']){
  const f=popupActivation({nativeFocusData:true,capturedActive:variant==='current-holder-unknown'||variant.startsWith('late-'),commitOnTask:['caught-up','owner-changed'].includes(variant),afterKey:f=>{
   const list=f.popupActivation.tree.m_onActivateCallbacks.m_vecCallbacks;
   if(variant.startsWith('missing'))list.splice(list.indexOf(f.capturedPopupCallback),1);
   if(variant.startsWith('duplicate'))list.push(f.popupNativeData.currentCallback);
   if(variant.endsWith('holder-unknown')){
    // Late BrowserView proof failure must not erase a proven bad subscription.
    Object.defineProperty(f.popupNativeData.owner,'m_browserView',{get(){return f.popupActivation.view}});
   }
   if(variant.startsWith('late-')){
    const view=f.popupActivation.view,original=view.SetFocus,owner=f.popupNativeData.owner;
    f.newViewCalls=0;f.holderGetterReads=0;
    const replacement={SetFocus(){++f.newViewCalls;}};
    owner.m_browserView=new Proxy(view,{defineProperty(target,key,descriptor){
     if(key==='SetFocus'&&descriptor.value!==original){
      if(variant==='late-registration-drop'){list.pop();f.registrationDropped=true;}
      else if(variant==='late-view-replaced')owner.m_browserView=replacement;
      else Object.defineProperty(owner,'m_browserView',{get(){++f.holderGetterReads;return replacement},configurable:true});
      f.observerInstalled=true;
     }
     return Reflect.defineProperty(target,key,descriptor);
    }});
    f.originalNativeFocus=original;
   }
  },afterCommit:f=>{if(variant==='owner-changed')f.nav.m_LastActiveFocusNavTree={};}}),r=await f.send(),a=r.menuTarget.windowFocus.menuTreeActivation;
  const accepted=['caught-up','current-holder-unknown'].includes(variant);
  check('native-popup-current-registration-'+variant,r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.keyCalls.length===1&&f.menu===0&&f.overlayMenu===2&&
   a.callbackSubmitted===accepted&&f.popupActivation.calls.length===Number(accepted)&&a.physicalInputProven===false);
  if(variant==='stale')check('native-popup-no-stale-repair',a.nativeFocusObservation.status==='committed-popup-holder-confirmed'&&
   a.nativeFocusObservation.registeredIsCurrent===false&&a.reason==='popup-registration-stale'&&f.previousTree===undefined);
  if(variant==='missing'||variant==='duplicate')check('native-popup-unconfirmed-list-'+variant,a.reason==='popup-registration-not-unique'&&f.previousTree===undefined);
  if(variant==='caught-up')check('native-popup-natural-commit-once',f.layoutCommitCount===1&&a.nativeFocusObservation.registeredIsCurrent===true&&
   a.nativeFocusObservation.nativeFocus.calls===1&&a.nativeFocusObservation.nativeFocus.nativeInputAcceptance==='UNKNOWN');
  if(variant.endsWith('holder-unknown')){
   const n=a.nativeFocusObservation;
   check('native-popup-partial-holder-projection-'+variant,n.status==='source-unconfirmed'&&n.proofStage==='popup-native-holder'&&n.readFault==='accessor-slot');
   if(!accepted)check('native-popup-partial-holder-refuses-'+variant,a.reason===(variant.startsWith('stale')?'popup-registration-stale':'popup-registration-not-unique')&&f.previousTree===undefined);
   else check('native-popup-partial-holder-no-fabricated-native-proof',n.registeredIsCurrent===true&&n.nativeFocus.calls===0&&n.nativeFocus.nativeInputAcceptance==='UNKNOWN');
  }
  if(variant==='late-registration-drop')check('native-popup-restore-on-final-registration-drop',f.registrationDropped===true&&
   a.reason==='popup-registration-owner-changed'&&a.nativeFocusObservation.nativeFocus.calls===0&&
   a.nativeFocusObservation.nativeFocus.restored===true&&a.contextActivationObservation.restored===true&&
   f.popupActivation.view.SetFocus===f.originalNativeFocus&&f.previousTree===undefined);
  if(variant.startsWith('late-view-'))check('native-popup-restore-without-adopting-stale-holder-'+variant,f.observerInstalled===true&&
   a.reason==='popup-native-holder-changed'&&f.newViewCalls===0&&f.holderGetterReads===0&&f.previousTree===undefined&&
   a.nativeFocusObservation.nativeFocus.restored===true&&a.contextActivationObservation.restored===true&&
   f.popupActivation.view.SetFocus===f.originalNativeFocus);
  if(variant==='owner-changed')check('native-popup-revoked-after-commit',f.layoutCommitCount===1&&a.reason==='popup-ticket-tree-changed');
  const consumed=await f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:f.pendingTicket});
  check('native-popup-ticket-once-'+variant,consumed.menuPopupActivation.reason==='popup-ticket-not-current'&&f.keyCalls.length===1);
 }
 for(const variant of ['unchanged','first-subscription','view-replaced','view-accessor','callback-replaced']){
  const f=popupActivation({nativeFocusData:true,nativeFollowup:false}),n=f.popupNativeData;
  const {view,calls,tree}=f.popupActivation,list=tree.m_onActivateCallbacks.m_vecCallbacks;
  const index=list.indexOf(n.currentCallback);
  assert(index>=0,'fixture lost its committed callback');
  if(variant==='first-subscription')list.splice(index,1);
  const first=await strict(f),ticket=first.menuTarget?.windowFocus?.menuTreeActivation?.ticket;
  check('native-popup-active-holder-ticket-'+variant,first.runtimeAccepted&&typeof ticket==='string'&&
   f.keyCalls.length===1&&calls.length===0&&f.overlayMenu===2&&f.menu===0);
  let getterReads=0;
  if(variant==='first-subscription')tree.m_onActivateCallbacks.Register(n.currentCallback);
  if(variant==='view-replaced')n.owner.m_browserView=new Proxy(view,{});
  if(variant==='view-accessor')Object.defineProperty(n.owner,'m_browserView',{get(){++getterReads;return view},configurable:true});
  if(variant==='callback-replaced'){
   const replacement=new Function('zt','Tr','return ('+environment.popupOriginalActivatedCallback+');')(true,n.ye.memoizedProps.onFocusNavActivated);
   n.ye.memoizedState.memoizedState[0]=replacement;n.b2.memoizedProps.onActivated=replacement;list[index]=replacement;
  }
  const observe=()=>f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:ticket});
  const next=await observe(),a=next.menuPopupActivation,accepted=['unchanged','first-subscription'].includes(variant);
  check('native-popup-active-holder-no-adoption-'+variant,next.ok&&next.mutated===accepted&&a.callbackSubmitted===accepted&&
   calls.length===Number(accepted)&&getterReads===0&&f.keyCalls.length===1&&f.overlayMenu===2&&f.menu===0);
  check('native-popup-active-holder-receipt-'+variant,accepted?
   calls[0].self===view&&a.nativeFocusObservation.nativeFocus.restored===true&&a.physicalInputProven===false:
   a.reason==='popup-ticket-subscription-owner-changed'&&f.previousTree===undefined);
  const replay=await observe();
  check('native-popup-active-holder-ticket-consumed-'+variant,replay.menuPopupActivation.reason==='popup-ticket-not-current'&&
   calls.length===Number(accepted)&&f.keyCalls.length===1);
 }
 for(const variant of ['foreign','unknown-holder','accessor','late-foreign','held-view']){
  const foreign={};let getterReads=0,installed=false;
  const f=popupActivation({nativeFocusData:variant!=='unknown-holder',afterKey:f=>{
   if(variant==='accessor')Object.defineProperty(f.nav,'m_activeBrowserView',{get(){++getterReads;return foreign},configurable:true});
   else if(variant==='late-foreign'){
    const view=f.popupActivation.view,original=view.SetFocus;
    f.popupNativeData.owner.m_browserView=new Proxy(view,{defineProperty(target,key,descriptor){
     if(key==='SetFocus'&&descriptor.value!==original){installed=true;f.nav.m_activeBrowserView=foreign;}
     return Reflect.defineProperty(target,key,descriptor);
    }});
   }else f.nav.m_activeBrowserView=variant==='held-view'?f.popupActivation.view:foreign;
  }}),r=await f.send(),a=r.menuTarget.windowFocus.menuTreeActivation;
  const accepted=variant==='held-view';
  check('native-popup-active-view-'+variant,r.ok&&r.keyDelivered&&r.runtimeAccepted&&f.keyCalls.length===1&&f.overlayMenu===2&&
   a.callbackSubmitted===accepted&&f.popupActivation.calls.length===Number(accepted));
  if(!accepted){
   const slot=Object.getOwnPropertyDescriptor(f.nav,'m_activeBrowserView');
   check('native-popup-active-view-preserved-'+variant,a.reason==='popup-active-view-unconfirmed'&&getterReads===0&&
    (variant==='accessor'?'get'in slot:slot.value===foreign)&&f.previousTree===undefined);
   if(variant==='late-foreign')check('native-popup-active-view-restore-observer',installed&&a.nativeFocusObservation.nativeFocus.restored===true&&a.contextActivationObservation.restored===true);
  }
  const next=await f.fn({operation:'menu.qam.observe',menu:'quick-access',menuGame:f.proof,menuGamePopupActivation:f.pendingTicket});
  check('native-popup-active-view-ticket-consumed-'+variant,next.menuPopupActivation.reason==='popup-ticket-not-current'&&f.keyCalls.length===1);
 }
},'popup-native-focus-negative');
add('native focus scoped observer preserves throws replacements and saved strict receivers',async()=>{
 const thrown=popupActivation({nativeFocusData:true,throwFocus:true}),tr=await thrown.send(),tn=tr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation.nativeFocus;
 check('native-popup-throw-no-replay',tn.calls===1&&tn.threw===1&&tn.returned===0&&tn.restored&&thrown.popupActivation.calls.length===1&&thrown.keyCalls.length===1&&tr.menuTarget.windowFocus.menuTreeActivation.status==='original-popup-tree-activation-uncertain');
 const promise=popupActivation({nativeFocusData:true,promiseFocus:true}),pr=await promise.send(),pn=pr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation.nativeFocus;
 check('native-popup-promise-not-ack-or-replayed',pn.calls===1&&pn.returned===1&&pn.restored&&pn.nativeInputAcceptance==='UNKNOWN'&&promise.popupActivation.calls.length===1);
 for(const label of ['replacement','descriptor','holder']){
  let saved,replacement;const f=popupActivation({nativeFocusData:true,nativeFocusMutation:f=>{
   saved=f.popupActivation.view.SetFocus;
   if(label==='replacement'){replacement=()=>{};f.popupActivation.view.SetFocus=replacement;}
   else if(label==='descriptor'){const d=Object.getOwnPropertyDescriptor(f.popupActivation.view,'SetFocus');Object.defineProperty(f.popupActivation.view,'SetFocus',{...d,enumerable:!d.enumerable});}
   else f.popupNativeData.owner.m_viewWindow={};
  }}),r=await f.send(),n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation.nativeFocus;
  check('native-popup-original-preserved-'+label,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&n.calls===1);
  check('native-popup-restoration-owner-'+label,label==='holder'?n.restored&&n.status==='holder-changed-after-observation':!n.restored&&n.status===(label==='replacement'?'slot-replaced-during-callback':'slot-descriptor-changed-during-callback'));
  if(label==='replacement')check('native-popup-new-method-preserved',f.popupActivation.view.SetFocus===replacement);
  const before=JSON.stringify(n);try{Reflect.apply(saved,null,[true])}catch{}check('native-popup-saved-observer-no-late-note-'+label,JSON.stringify(n)===before);
 }
},'popup-native-focus-lifetime');

 const sharedNativePopup=f=>{
  const n=f.popupNativeData,original=n.parent,root=n.rootFiber;
  const oldRoot={...root,child:null,alternate:root},oldParent={...original,return:oldRoot,alternate:original};
  root.alternate=oldRoot;original.alternate=oldParent;oldRoot.child=oldParent;
  // Both parents share the committed Portal, whose return names oldParent.
  n.portal.return=oldParent;return{oldRoot,oldParent,root,original};
 };
 add('current popup observation follows reciprocal shared children to its current root',async()=>{
  const normal=popupActivation({nativeFocusData:true}),nr=await normal.send();
  check('shared-normal-original-still-bound',nr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation.nativeFocus.calls===1);
  const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.sharedGraph=sharedNativePopup(f)}}),r=await f.send();
  const n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
  check('shared-current-holder-bound',n.status==='committed-popup-holder-confirmed'&&n.registeredIsCurrent===true);
  check('shared-current-unique-path',n.currentPathCount===1&&n.sharedParentTransitions>0&&n.componentMatchCount===1);
  check('shared-original-native-once',n.nativeFocus.calls===1&&n.nativeFocus.trueCalls===1&&n.nativeFocus.returned===1&&n.nativeFocus.restored===true);
  check('shared-no-input-ack',n.nativeFocus.nativeInputAcceptance==='UNKNOWN'&&n.inputCapabilityGranted===false&&n.physicalInputProven===false);
  check('shared-original-actions-once',f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
 },'popup-native-focus-shared-child');
 add('shared child observation rejects unowned ambiguous and accessor parent paths',async()=>{
  for(const [label,change]of[
   ['nonreciprocal',g=>{g.oldParent.alternate=null}],
   ['different-child',g=>{g.original.child=null}],
   ['wrong-current-root',g=>{g.root.stateNode={current:null};g.oldRoot.stateNode=g.root.stateNode}],
   ['two-current-roots',g=>{g.oldRoot.stateNode={current:g.oldRoot}}],
   ['accessor-child',(g,f)=>{Object.defineProperty(g.original,'child',{get(){++f.sharedGetterReads;return f.popupNativeData.portal},configurable:true})}],
   ['sibling-cycle',(g,f)=>{f.popupNativeData.portal.sibling=f.popupNativeData.portal}],
  ]){
   const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.sharedGetterReads=0;change(sharedNativePopup(f),f)}}),r=await f.send();
   const n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
   check('shared-refused-'+label,n.nativeFocus.calls===0&&n.nativeFocus.status==='unavailable');
   check('shared-original-preserved-'+label,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
   check('shared-no-getter-'+label,f.sharedGetterReads===0);
  }
 },'popup-native-focus-shared-child');

 const commonReturnPopup=f=>{
  const n=f.popupNativeData,root=n.rootFiber,parent=n.b2;
  const oldRoot={...root,child:null,alternate:root},oldParent={...parent,return:oldRoot,alternate:parent};
  const alternate={...n.leaf,return:oldParent,alternate:n.leaf};
  root.alternate=oldRoot;parent.alternate=oldParent;oldRoot.child=oldParent;
  oldParent.child=n.leaf;parent.child=alternate;n.leaf.return=oldParent;n.leaf.alternate=alternate;
  return{oldRoot,oldParent,root,parent,alternate};
 };
 add('current popup resolves paired shared return without mixing roots or old ancestors',async()=>{
  const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.commonGraph=commonReturnPopup(f)}}),r=await f.send();
  const n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
  check('common-current-holder-bound',n.status==='committed-popup-holder-confirmed'&&n.registeredIsCurrent===true);
  check('common-unique-child-path',n.currentPathCount===1&&n.sharedReturnTransitions===1&&n.componentMatchCount===1);
  check('common-native-original-once',n.nativeFocus.calls===1&&n.nativeFocus.trueCalls===1&&n.nativeFocus.restored===true&&f.popupActivation.calls.length===1&&f.keyCalls.length===1);
  check('common-observation-not-ack',n.nativeFocus.nativeInputAcceptance==='UNKNOWN'&&n.physicalInputProven===false);
  const sh=popupActivation({nativeFocusData:true,afterKey:f=>{sharedNativePopup(f)}}),shr=await sh.send();
  const sn=shr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
  check('common-shared-head-still-bound',sn.status==='committed-popup-holder-confirmed'&&sn.sharedParentTransitions>0&&sn.nativeFocus.calls===1);
  for(const [label,change]of[
   ['foreign-current-root',g=>{g.root.stateNode={current:g.root}}],
   ['nonreciprocal-child',g=>{g.alternate.alternate=null}],
   ['missing-other-child',g=>{g.oldParent.child=null}],
   ['nonreciprocal-parent',g=>{g.oldParent.alternate=null}],
   ['accessor-peer-child',(g,f)=>{Object.defineProperty(g.parent,'child',{get(){++f.commonGetterReads;return g.alternate},configurable:true})}],
  ]){
   const x=popupActivation({nativeFocusData:true,afterKey:f=>{f.commonGetterReads=0;change(commonReturnPopup(f),f)}}),xr=await x.send();
   const q=xr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
   check('common-refused-'+label,q.nativeFocus.calls===0&&q.nativeFocus.status==='unavailable');
   check('common-original-preserved-'+label,x.popupActivation.calls.length===1&&x.keyCalls.length===1&&x.activationTail===1);
   check('common-no-getter-'+label,x.commonGetterReads===0);
  }
 },'popup-native-focus-shared-return');

 add('paired current popup rejects noncomplementary lists and detached root ownership',async()=>{
  for(const [label,change]of[
   ['old-root-different-state',g=>{g.oldRoot.stateNode={current:null}}],
   ['current-outside-root-pair',g=>{g.root.stateNode.current={tag:3,stateNode:g.root.stateNode}}],
   ['parent-list-both-children',(g,f)=>{g.oldParent.child=f.popupNativeData.leaf;f.popupNativeData.leaf.sibling=g.alternate}],
   ['both-parent-lists-same-member',(g,f)=>{const head={sibling:g.alternate};g.oldParent.child=head}],
  ]){
   const f=popupActivation({nativeFocusData:true,afterKey:f=>{change(commonReturnPopup(f),f)}}),r=await f.send();
   const n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
   check('paired-current-refused-'+label,n.nativeFocus.calls===0&&n.nativeFocus.status==='unavailable');
   check('paired-current-action-preserved-'+label,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
  }
 },'popup-native-focus-pair-guard');
 
  const deepNativePopup=(f,depth)=>{
    const n=f.popupNativeData,nodes=[];let child=n.parent;
    for(let i=0;i<depth-6;++i){
      const parent={tag:0,type:null,stateNode:null,memoizedProps:{},memoizedState:null,
        child,sibling:null,return:null,alternate:null};
      child.return=parent;nodes.push(parent);child=parent;
    }
    child.return=n.rootFiber;n.rootFiber.child=child;
    return{nodes,depth};
  };
  add('committed popup observation bounds deep current paths and explains rejected roots',async()=>{
    for(const depth of [97,160,256]){
      const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.deepGraph=deepNativePopup(f,depth)}}),r=await f.send();
      const n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
      check('deep-holder-bound-'+depth,n.status==='committed-popup-holder-confirmed'&&n.registeredIsCurrent===true);
      check('deep-exact-path-'+depth,n.rootWalkSteps===depth&&n.rootWalkStop==='host-root-confirmed'&&n.rootWalkLimit===256&&n.currentPathCount===1&&n.currentPathDepth===depth);
      check('deep-original-focus-once-'+depth,n.nativeFocus.calls===1&&n.nativeFocus.trueCalls===1&&n.nativeFocus.returned===1&&n.nativeFocus.restored===true);
      check('deep-original-actions-once-'+depth,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
      check('deep-no-input-ack-'+depth,n.nativeFocus.nativeInputAcceptance==='UNKNOWN'&&n.physicalInputProven===false&&n.inputCapabilityGranted===false);
    }
    for(const [label,depth,change,stop]of[
      ['depth-budget',257,()=>{},'depth-budget'],
      ['cycle',160,(f,g)=>{g.nodes[95].return=g.nodes[0]},'cycle'],
      ['wrong-current',160,f=>{f.popupNativeData.rootFiber.stateNode.current={}},'root-current-unconfirmed'],
      ['nonreciprocal-root',160,f=>{const root=f.popupNativeData.rootFiber;root.alternate={tag:3,stateNode:root.stateNode,alternate:null}},'root-pair-unconfirmed'],
      ['holder-window',160,f=>{f.popupNativeData.owner.m_viewWindow={}},'host-root-confirmed'],
      ['return-accessor',160,(f,g)=>{Object.defineProperty(g.nodes[80],'return',{get(){++f.deepGetterReads;return f.popupNativeData.rootFiber},configurable:true})},null],
    ]){
      const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.deepGetterReads=0;const g=deepNativePopup(f,depth);change(f,g)}}),r=await f.send();
      const n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
      check('deep-refused-'+label,n.nativeFocus.calls===0&&n.nativeFocus.status==='unavailable');
      check('deep-original-preserved-'+label,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
      check('deep-no-getter-'+label,f.deepGetterReads===0);
      if(stop)check('deep-reason-'+label,n.rootWalkStop===stop);
      if(label==='depth-budget')check('deep-limit-is-finite',n.rootWalkSteps===256&&n.reads===258);
    }
  },'popup-native-focus-depth');

  add('deep popup uniqueness remains unknown when an alternate path search is incomplete',async()=>{
    const f=popupActivation({nativeFocusData:true,afterKey:f=>{
      const n=f.popupNativeData;deepNativePopup(f,97);
      const alternate={...n.leaf,return:null,alternate:n.leaf};n.leaf.alternate=alternate;
      let child=alternate;
      for(let i=0;i<255;++i){
        const parent={tag:0,type:null,stateNode:null,memoizedProps:{},memoizedState:null,
          child,sibling:null,return:null,alternate:null};child.return=parent;child=parent;
      }
      child.return=n.rootFiber;n.rootFiber.child.sibling=child;
    }}),r=await f.send(),n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
    check('deep-incomplete-never-unique',n.status==='committed-component-unconfirmed'&&n.pathSearchIncomplete===true&&n.currentPathCount===1);
    check('deep-incomplete-no-native-observer',n.nativeFocus.calls===0&&n.nativeFocus.status==='unavailable');
    check('deep-incomplete-original-preserved',f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
    const good=popupActivation({nativeFocusData:true,afterKey:f=>{deepNativePopup(f,160)}}),gr=await good.send();
    const gn=gr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
    check('deep-complete-still-bound',gn.status==='committed-popup-holder-confirmed'&&gn.pathSearchIncomplete===false&&gn.currentPathDepth===160);
    check('deep-complete-original-native-once',gn.nativeFocus.calls===1&&gn.nativeFocus.returned===1&&gn.nativeFocus.restored&&good.popupActivation.calls.length===1&&good.keyCalls.length===1);
  },'popup-native-focus-depth-path');

  add('official Decky own-data wrapper provenance binds only the held current popup observer',async()=>{
    // Exact218-byte FunctionExpression from official v3.3.1 chunk-sIGTtP5a.js SHA9603df1b, byte[2666,2884).
    const deckyAfterWrapper="function (...args) {\n        let ret = patch.original.call(this, ...args);\n        ret = handler.call(this, args, ret);\n        if (options.singleShot) {\n            patch.unpatch();\n        }\n        return ret;\n    }";
    const wrap=(node,f)=>{
      const original=node.type,object={type:original},patch={object,property:'type',original,patchedFunction:null,hasUnpatched:false};
      const handler=(args,ret)=>ret,options={};
      const fn=new Function('patch','handler','options','return ('+deckyAfterWrapper+');')(patch,handler,options);
      object.type=fn;patch.patchedFunction=fn;fn.__deckyPatch=patch;
      Object.defineProperty(fn,'__deckyOrig',{get(){++f.wrapperGetterReads;throw Error('must not invoke original getter')}});
      fn.toString=()=>{++f.wrapperGetterReads;throw Error('must not invoke custom toString')};
      node.type=fn;return patch;
    };
    for(const depth of [1,2,4]){
      const f=popupActivation({nativeFocusData:true,afterKey:f=>{
        f.wrapperGetterReads=0;for(let i=0;i<depth;++i)wrap(f.popupNativeData.ye,f);
        wrap(f.popupNativeData.parent,f);
      }}),r=await f.send(),n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
      check('decky-wrapper-holder-'+depth,n.status==='committed-popup-holder-confirmed'&&n.registeredIsCurrent===true&&n.componentWrapperDepth===depth);
      check('decky-wrapper-original-native-'+depth,n.nativeFocus.calls===1&&n.nativeFocus.trueCalls===1&&n.nativeFocus.returned===1&&n.nativeFocus.restored===true);
      check('decky-wrapper-no-getters-'+depth,f.wrapperGetterReads===0);
      check('decky-wrapper-no-new-actions-'+depth,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1&&n.inputCapabilityGranted===false&&n.physicalInputProven===false);
    }
    for(const [label,change]of[
      ['wrong-original',(f,p)=>{p.original=function foreign(){}}],
      ['wrong-backref',(f,p)=>{p.patchedFunction=function foreign(){}}],
      ['already-unpatched',(f,p)=>{p.hasUnpatched=true}],
      ['wrong-property',(f,p)=>{p.property='render'}],
      ['replaced-slot',(f,p)=>{p.object.type=function foreign(){}}],
      ['cycle',(f,p)=>{p.original=p.patchedFunction}],
      ['depth-five',f=>{for(let i=0;i<4;++i)wrap(f.popupNativeData.ye,f)}],
      ['patch-accessor',(f,p)=>{Object.defineProperty(f.popupNativeData.ye.type,'__deckyPatch',{get(){++f.wrapperGetterReads;return p}})}],
      ['original-accessor',(f,p)=>{const original=p.original;Object.defineProperty(p,'original',{get(){++f.wrapperGetterReads;return original}})}],
      ['foreign-wrapper-source',f=>{const original=f.popupNativeData.ye.type;const foreign=function foreign(){return original()};foreign.__deckyPatch=original.__deckyPatch;f.popupNativeData.ye.type=foreign}],
    ]){
      const f=popupActivation({nativeFocusData:true,afterKey:f=>{f.wrapperGetterReads=0;change(f,wrap(f.popupNativeData.ye,f))}}),r=await f.send(),n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
      check('decky-wrapper-refused-'+label,n.nativeFocus.calls===0&&n.nativeFocus.status==='unavailable');
      check('decky-wrapper-no-getter-'+label,f.wrapperGetterReads===0);
      check('decky-wrapper-preserved-'+label,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1);
    }
  },'popup-native-focus-decky-wrapper');

  add('official Decky observer preserves direct components and rejects changed patch provenance after dispatch',async()=>{
    const direct=popupActivation({nativeFocusData:true}),dr=await direct.send(),dn=dr.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
    check('decky-direct-still-bound',dn.status==='committed-popup-holder-confirmed'&&dn.componentWrapperDepth===0&&dn.nativeFocus.calls===1&&dn.nativeFocus.restored);
    check('decky-direct-actions-unchanged',direct.popupActivation.calls.length===1&&direct.keyCalls.length===1&&direct.activationTail===1);
    for(const key of ['original','hasUnpatched','slot']){
      let patch;const f=popupActivation({nativeFocusData:true,afterKey:f=>{
        const original=f.popupNativeData.ye.type,object={type:original};patch={object,property:'type',original,patchedFunction:null,hasUnpatched:false};
        const fn=new Function('patch','handler','options','return ('+"function (...args) {\n        let ret = patch.original.call(this, ...args);\n        ret = handler.call(this, args, ret);\n        if (options.singleShot) {\n            patch.unpatch();\n        }\n        return ret;\n    }"+');')(patch,(args,ret)=>ret,{});
        object.type=fn;patch.patchedFunction=fn;fn.__deckyPatch=patch;f.popupNativeData.ye.type=fn;
      },nativeFocusMutation:()=>{
        if(key==='original')patch.original=function changed(){};
        else if(key==='slot')patch.object.type=function changed(){};
        else patch.hasUnpatched=true;
      }}),r=await f.send(),n=r.menuTarget.windowFocus.menuTreeActivation.nativeFocusObservation;
      check('decky-late-change-recorded-'+key,n.nativeFocus.calls===1&&n.nativeFocus.returned===1&&n.nativeFocus.restored&&n.nativeFocus.status==='holder-changed-after-observation');
      check('decky-late-change-actions-unchanged-'+key,f.popupActivation.calls.length===1&&f.keyCalls.length===1&&f.activationTail===1&&n.inputCapabilityGranted===false&&n.physicalInputProven===false);
    }
  },'popup-native-focus-decky-lifetime');
return {allCases,execute,contextReads,get activeCase(){return activeCase}};
}
const filters=['popup-native-decky-lifetime','popup-native-decky-wrapper','popup-native-depth-path','popup-native-depth','popup-native-pair-guard','popup-native-shared-return','popup-native-shared-child','popup-native-focus','popup-native-focus-control','popup-previous-control','popup-mount-control','popup-mount-successor','popup-late-control','popup-final','popup-activation-remainder','popup-activation','popup-activation-control','focus-coordinator-scope-r2','focus-scope-incomplete-control','focus-scope-row-control','focus-coordinator-scope','focus-coordinator-control','focus-handoff-final','focus-handoff','focus-handoff-control','short-registration-home','short-registration-reassert','short-registration-control','assemble','affected','stale-global','late-browser','native-owner','guide','owner-successor','owner-window-control','review-final','review-control','promise-final','promise-rejected','throw-sync','focus-diagnostic','focus-shadow-control','context-diagnostic','context-leaf-control','context-health-control','native-route-trace','native-route-control','native-route-remainder','activation-observation','activation-control','activation-cleanup-result'];
export async function runCompositionSelection({fixture,identityFixture,source,filter}){
 assert(filters.includes(filter)||['missing-receiver','proven-followup','base-registration','locked-foreground','popup-native-focus-negative','wake-qam-handoff','overview-button-handoff'].includes(filter),'UNKNOWN_OR_EMPTY_COMPOSITION_SELECTOR');
 const environment=createCompositionEnvironment({fixture,identityFixture,source});
 const registered=registerCompositionCases({...environment,fixture,identityFixture,promiseVariant:['promise-final','promise-rejected'].includes(filter)?'rejected':'fulfilled'});
 const selected=registered.allCases.filter(x=>filter==='popup-native-decky-lifetime'?x.tag==='popup-native-focus-decky-lifetime':filter==='popup-native-decky-wrapper'?x.tag==='popup-native-focus-decky-wrapper':filter==='popup-native-depth-path'?x.tag==='popup-native-focus-depth-path':filter==='popup-native-depth'?x.tag==='popup-native-focus-depth':filter==='popup-native-pair-guard'?x.tag==='popup-native-focus-pair-guard':filter==='popup-native-shared-return'?x.tag==='popup-native-focus-shared-return':filter==='popup-native-shared-child'?x.tag==='popup-native-focus-shared-child':filter==='popup-native-focus'?x.tag.startsWith('popup-native-focus-'):filter==='popup-native-focus-control'?x.tag==='popup-native-focus-lifetime':filter==='popup-previous-control'?x.tag==='popup-previous':filter==='popup-mount-control'?x.tag==='popup-mount-final':filter==='popup-mount-successor'?x.tag==='popup-mount-final'||x.name==='unregistered held QAM popup invokes its original tree activation once'||x.name==='uncertain popup activation is not retried or converted into key replay':filter==='popup-late-control'?x.tag==='popup-late':filter==='popup-final'?x.tag==='popup-late'||x.name==='final popup current source revocation refuses activation'||x.name==='uncertain popup activation is not retried or converted into key replay':filter==='popup-activation-remainder'?x.tag==='popup-activation'&&x.name!=='unregistered held QAM popup invokes its original tree activation once':filter==='popup-activation-control'?x.name==='unregistered held QAM popup invokes its original tree activation once':filter==='focus-coordinator-scope-r2'?['focus-coordinator-scope','focus-scope-r2'].includes(x.tag):filter==='focus-scope-incomplete-control'?x.name==='present unverified coordinator cannot be omitted from held-window uniqueness':filter==='focus-scope-row-control'?x.name==='final selected own-data row cannot be replaced by accessor and equal match count':filter==='focus-coordinator-scope'?['focus-coordinator-scope','focus-handoff'].includes(x.tag):filter==='focus-coordinator-control'?x.name==='held root or active popup coordinator owns the original registered tree':filter==='focus-handoff-final'?['registered original focus callback selects the held root or popup once','final registered owner revocation prevents the pending focus action','uncertain original focus callback is never retried or converted to key replay','exact multiple inspect no-op base alias and uncertain composition never enter focus action'].includes(x.name):filter==='focus-handoff-control'?x.name==='registered original focus callback selects the held root or popup once':filter==='short-registration-home'?(x.tag==='short-registration-home'||x.tag==='guide'):filter==='short-registration-control'?x.name==='short registration reasserts same held tuple after original Ensure':filter==='activation-cleanup-result'?x.name==='synchronous activation delivery defers disposal until the original token returns':filter==='activation-control'?x.name==='passive activation records exact native primitives without replacing the original action':filter==='native-route-remainder'?['inspect and exact registrations add no native observation','plural result accessor is never invoked by native diagnostics'].includes(x.name):filter==='native-route-control'?x.name==='original activation lookup is observed for the exact held Host':filter==='context-leaf-control'?x.name==='stopped game overview reports first false leaf without later reads':filter==='context-health-control'?x.name==='healthy menu context getters and original input route stay unchanged':filter==='focus-shadow-control'?x.name==='official public readers never invoke unqualified underlying field getters':filter==='promise-final'?(x.name==='promise native API remains uncertain and is not replayed'||x.name==='throwing supplementary native API is uncertain once without cache commit'):filter==='promise-rejected'?x.name==='promise native API remains uncertain and is not replayed':filter==='throw-sync'?x.name==='throwing supplementary native API is uncertain once without cache commit':filter==='review-final'?x.tag==='review-final':filter==='review-control'?x.name==='final focused-window read changes queue element in place':filter==='owner-successor'?(x.tag==='owner-successor'||x.tag==='native-owner'||x.tag==='late-browser'||x.name==='healthy A real Ensure native one and no duplicate'):filter==='owner-window-control'?x.name==='post-key Window API replacement is not adopted':(filter==='affected'&&!x.tag.startsWith('popup-native-focus-')&&x.tag!=='popup-previous'&&x.tag!=='popup-mount-final'&&x.tag!=='popup-late'&&x.tag!=='popup-activation'&&x.tag!=='focus-scope-r2'&&x.tag!=='focus-coordinator-scope'&&x.tag!=='focus-handoff'&&x.tag!=='native-owner'&&x.tag!=='guide'&&x.tag!=='owner-successor'&&x.tag!=='review-final'&&x.tag!=='focus-diagnostic'&&x.tag!=='context-diagnostic'&&x.tag!=='native-route-trace'&&x.tag!=='activation-observation')||x.tag===filter);
 assert.equal(new Set(registered.allCases.map(x=>x.name)).size,registered.allCases.length);
 if(filter==='assemble'){
  const f=environment.actualActivation();assert.equal(f.keyCalls.length,0);assert.equal(f.nativeReads,0);
  assert.equal(f.window.SteamUIStore.WindowStore,f.windows);assert.equal(typeof f.send,'function');
  return {selection:'screen-shortcut-same-action',parameter:'per-browser-composition',caseFilter:filter,status:'PASS_ENTRY_ASSEMBLY_ONLY',ok:true,registeredCases:registered.allCases.map(x=>({name:x.name,tag:x.tag})),cases:[],passed:0,businessCasesExecuted:0,actualPassedThisRun:0,officialDataSha256:environment.officialDataSha256,assemblyIdentity:environment.assemblyIdentity,defaultSuiteExecuted:false,physicalInputProven:false};
 }
 assert(selected.length>0,'EMPTY_COMPOSITION_SELECTION');const expected=selected.map(x=>x.name);
 try{for(const item of selected)await registered.execute(item.name,item.fn);assert.deepEqual(environment.cases,expected);
  return {selection:'screen-shortcut-same-action',parameter:'per-browser-composition',caseFilter:filter,status:'PASS_SCOPED_COMPOSITION',ok:true,selectedCases:expected,cases:environment.cases,checks:environment.checks,passed:environment.cases.length,businessCasesExecuted:environment.cases.length,defaultSuiteExecuted:false,physicalInputProven:false,...(filter.startsWith('context-')?{contextReadObservations:registered.contextReads}:{})};
 }catch(error){process.exitCode=2;return {selection:'screen-shortcut-same-action',parameter:'per-browser-composition',caseFilter:filter,status:'FAIL_RETAINED',ok:false,selectedCases:expected,cases:environment.cases,checks:environment.checks,failedCase:error.message,activeCase:registered.activeCase,error:String(error.stack??error),defaultSuiteExecuted:false,physicalInputProven:false};}
}
