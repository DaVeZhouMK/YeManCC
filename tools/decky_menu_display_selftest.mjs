import {build} from 'esbuild'
import assert from 'node:assert/strict'
import * as vue from 'vue'
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './src/bridge/menuDisplay'
 export {createDefaultQuickApps} from './src/bridge/quickAppDefaults'
 export {normalizeMonitorOutput,applyMonitorHudChoice} from './src/bridge/monitorHudModel'
 export {ySettings,saveYSettings} from './src/components/yLosslessOptions'
 export * from './src/bridge/deckyMenuControls'`},bundle:true,write:false,format:'cjs',plugins:[{name:'ports',setup(b){
 b.onResolve({filter:/^(vue|\.\/(quickapp|music|bootModes|bootModeModel|fxSound|ipc|powerLifecycleState|settingsRepository|menuBrightness|api|steamLinkedConfig|gameproc|deckyGameActions|yeman|monitorOutput|deckyMirrorExtensions|performanceSchedule|gamePolicyTarget))$/},a=>({path:a.path,external:true}))
 b.onResolve({filter:/^@\/bridge\/(steamLinkedConfig|losslessProfiles)$/},a=>({path:a.path,external:true}))
}}]})
let game=null,enabled=true,notify,config,extension,ready
let volumeReply
const replies=[],writes=[],levels=[],wireless=[],topologies=[]
let multi=false,acceptTopology=true,topologyGate
let apps=[],appGate,appLaunches=[],appReads=0,appVerifyGate,refuseApp=false
let lightEpoch=1
const light=vue.ref({value:52,dedicated:true}), lightWrites=[]
let mode='A',power=1,holdRead
const options=[['1920×1080',60],['1280×720',60],['1280×720',120]].map(([size,hz],i)=>({size,hz,id:'ABC'[i]}))
const powerListeners=new Set(),actions=[]
let prefs,pauseReads=0,auto=false,monitorWatch,refuseSteam=false,hwReads=0
let foreground=false,rejectFocus=false,showGate,acceptSwitch=true,acceptHide=true
const switchCalls=[],landings=[]
let lastSwitch
let linkedReads=0,bootGate,duckBoot={enabled:false,token:'private-token'}
let bootDoc={revision:7,global:{audioOptimization:{enabled:false,removed:true},softwareLaunch:{timing:'manual',paths:['private.exe']}},unresolvedGlobal:['audioOptimization','softwareLaunch']}
let bass={known:true,installed:true,enabled:false},bootReads=0,failFx=false,trainerBoot=false
const playing=vue.ref(false),musicCalls=[]
let feedbackAvailable=true,feedbackStrength=70,feedbackReads=0,feedbackWrites=0
let fileSelection='auto'
const ports={
 losslessVersionLabel:async()=> '启动版本 · 3.3.0.0',
 lsFileChoices:['auto','ymcc','steam'].map((value,i)=>({value,label:['自动','YMCC','Steam'][i]})),
 captureLsFileChoice:()=>{const value=fileSelection;return {value,current:()=>fileSelection===value,save:v=>fileSelection=v}},
 display:{async setTopology(value){
  topologies.push(value)
  if(topologyGate)await topologyGate
  if(acceptTopology)multi=value==='extend'
  return acceptTopology
 }},
 gamepadFeedback:{capabilities:async permit=>{assert.ok(permit.current());feedbackReads++;return {vibrationAvailable:feedbackAvailable}}},
 getSettingsRecoveryState:()=>({status:'ready'}),
 readSettingsSection:async key=>{assert.equal(key,'quickApps');appReads++;if(appGate)await appGate;return {apps:structuredClone(apps)}},
 loadScopedSettings:async ({check,signal})=>{
  check();assert.equal(signal.aborted,false)
  if(appVerifyGate)await appVerifyGate
  return {gamepad:{feedback:{vibrationStrength:feedbackStrength}},quickApps:{apps:structuredClone(apps)}}
 },
 launchSteamAddon:async (target,opts)=>{
  assert.ok(opts.userInitiated&&opts.isCurrent()&&opts.power)
  appLaunches.push(target)
  if(refuseApp)return false
  opts.onNativeDispatch()
  return true
 },
 saveSettingsSection:async(section,patch,generation,options,check,wire)=>{
  assert.equal(section,'gamepad');assert.equal(generation,1);assert.equal(wire.powerScope[0],power)
  assert.deepEqual(Object.keys(patch),['feedback']);assert.deepEqual(Object.keys(patch.feedback),['vibrationStrength'])
  check();check({gamepad:{feedback:{vibrationStrength:feedbackStrength}}})
  feedbackWrites++;feedbackStrength=patch.feedback.vibrationStrength
 },
 playing,tracks:vue.ref(['sample.mp3']),index:vue.ref(0),currentName:vue.ref('C:/private/sample.mp3'),
 mode:vue.ref('sequential'),modeSaving:vue.ref(false),error:vue.ref(null),hasFolder:vue.ref(true),
 volume:vue.ref(.8),muted:vue.ref(false),
 initMusic:async()=>{},togglePlay:()=>{musicCalls.push('play');playing.value=!playing.value},
 playNext:()=>musicCalls.push('next'),playPrev:()=>musicCalls.push('prev'),
 setMode:async m=>{musicCalls.push(m);ports.mode.value=m;return true},
 toggleMute:()=>{ports.muted.value=!ports.muted.value;musicCalls.push('mute')},
 captureMusicWritePower:()=>({current:()=>true}),
 persistVolume:async v=>{musicCalls.push(['volume',v]);return true},setVolume:v=>{ports.volume.value=v},
 scanFolder:async()=>{musicCalls.push('scan');return true},
 fxSound:{read:async()=>bass,observationCurrent:v=>v===bass,
  setEnabled:async(enabled,generation)=>{assert.equal(generation,power);musicCalls.push(['fx',enabled])
   if(failFx)return {ok:false};bass={...bass,enabled};return {ok:true,state:bass}}},
 loadBootModes:async()=>{bootReads++;return bootGate??{document:structuredClone(bootDoc)}},
 cloneBootValue:structuredClone,
 adoptBootGlobalModule:(doc,key,value)=>{doc.global[key]=value;doc.unresolvedGlobal=doc.unresolvedGlobal.filter(k=>k!==key)},
 saveBootModes:async(next,rev,initial,source,timing,permit)=>{
  await permit.confirm();assert.equal(rev,bootDoc.revision);assert.deepEqual(source,bootDoc)
  musicCalls.push(['saveBass',next.global.audioOptimization.enabled]);bootDoc={...next,revision:rev+1};return bootDoc
 },
 gameMirrorIdentity:g=>g?g.pid+':'+g.processCreated:'',
 onSharedPowerLifecycle:cb=>{powerListeners.add(cb);return ()=>powerListeners.delete(cb)},
 confirmSharedPowerPublication:async p=>p.current(),
 normalizeLsPath:p=>p.toLowerCase(),readSteamLinkedConfig:async()=> (++linkedReads,{fixed:{steamscale:{...duckBoot},steamcheat:{enabled:trainerBoot,token:'secret'}}}),
 editSteamLinkedConfig:async(base,patch)=>{
  if(patch.key==='steamcheat'){assert.equal(patch.expected,'secret');trainerBoot=patch.enabled;actions.push(['trainerBoot',trainerBoot])}
  else actions.push(['boot',patch.enabled])
  return {config:{fixed:{[patch.key]:{enabled:patch.enabled}}}}
 },
 setGameCustomAutoMemory:async v=>{auto=v;actions.push(['auto',v])},hasSuspendedState:async()=>{pauseReads++;return {suspended:false}},
 suspendGame:async pid=>{actions.push(['pause',pid]);return {ok:true}},
 resumeGame:async()=>{actions.push(['resume']);return {ok:true}},
 closeGame:async(pid,name,birth,target,power,returnTo)=>{landings.push(returnTo);actions.push(['close',pid]);return {ok:true}},refreshPolicyGameStrict:async()=>{},
 shell:{taskViewWithEvidence:async(e,signal)=>{
  assert.equal(signal.aborted,false);assert.equal(foreground,true)
  assert.match(e.diagnosticActionId,/^decky-switch:/);assert.notEqual(lastSwitch?.diagnosticActionId,e.diagnosticActionId)
  lastSwitch=e;switchCalls.push('switch');actions.push('task');return acceptSwitch
 },returnDesktop:async()=>{actions.push('desktop');return true}},
 windowApi:{
  getState:async()=>{switchCalls.push('read');return {visible:foreground||rejectFocus,minimized:false,foreground}},
  show:async args=>{
   assert.deepEqual(args.deckySwitch,peer)
   assert.ok(Number.isSafeInteger(args.requestedAtUnixMs))
   switchCalls.push('show');if(showGate)await showGate;foreground=!rejectFocus;return true
  },
  minimize:async()=>{switchCalls.push('undo');return true},
  minimizeWithEvidence:async(e,signal)=>{assert.equal(signal.aborted,false);assert.equal(e,lastSwitch);switchCalls.push('hide');return acceptHide}
 },
 captureTaskBatchPower:()=>({}),captureRtssOverlayPower:()=>({check(){}}),
 readMonitorOutputPreferences:async()=>structuredClone(prefs),
 onMonitorOutputPreferencesChanged:fn=>{monitorWatch=fn;return ()=>monitorWatch=null},
 saveMonitorEditorChanges:async changes=>{
  const v=structuredClone(prefs)
  for(const c of changes.values()){assert.ok(c.admit(v));c.update(v);assert.ok(c.matches(v))}
  prefs=api.normalizeMonitorOutput(v);actions.push('save');monitorWatch?.()
  return {saved:prefs}
 },
 saveMonitorHudChoice:async (ctx,choice)=>{prefs=api.applyMonitorHudChoice(prefs,ctx,choice);actions.push(choice.key);return prefs},
 applySteamMonitorPosition:async pos=>{actions.push(['steam',pos]);return {confirmed:!refuseSteam}},
 monitorOutputCoordinator:{applyScoped:async s=>{actions.push(['ymcc',s.enabled]);return {ok:true}}},
 getSettingsGeneration:()=>1,subscribePolicyGameReadiness:fn=>{ready=fn;return ()=>{}},
 subscribePolicyGameStatus:fn=>notify=fn,onGameCustomConfigChanged:fn=>{config=fn;return ()=>{}},
 getPolicyGame:()=>game,isPolicyGameCurrent:()=>true,gamePolicyKey:g=>g.name,
 loadGameCustomConfig:async()=>({autoMemory:auto,entries:{demo:{enabled}}}),
 registerDeckyMirrorExtension:e=>{extension=e;return ()=>{extension=null}},
 captureSharedPowerPublicationPermit(){const n=power;return {current:()=>n===power,operationKey:String(n),wire:{powerScope:[n,0,0],powerPublicationRevision:n}}},
 showBrightness:()=>()=>{},refreshBrightness:async()=>{},brightnessView:light,brightnessBusy:vue.ref(false),brightnessEditScope:()=>String(lightEpoch),
 commitBrightness:async(value)=>{lightWrites.push(value);lightEpoch++;light.value={...light.value,value:value===63?64:value};return value!==62},
 invoke:async(name,args)=>{
  if(name==='deckySidebar.mirrorReply'){replies.push(structuredClone(args.message));return true}
  if(name==='game.menuLevel'){levels.push(args);return volumeReply?volumeReply(args):{ok:true,value:35,source:'device'}}
  if(name==='game.menuTools'){wireless.push(args);return {ok:true,recording:false,enabled:true,items:[]}}
  if(name==='monitor.hwinfo.manage'){hwReads++;return {linked:true,preset:'medium',sensorSaving:false,sensorSavingAvailable:true,globalMs:1000,runtimePeriodMs:1000}}
  assert.equal(name,'game.menuDisplay')
  if(multi)throw Error('DISPLAY_CONTEXT_CHANGED')
  if(!args.target&&holdRead)await holdRead
  if(!args.target)return {current:mode,key:'screen',angle:0,options}
  assert.equal(args.expected,mode);mode=args.target;writes.push(mode);return {ok:true}
 }
}
const storage={getItem:k=>storage[k],setItem:(k,v)=>storage[k]=v,removeItem:k=>delete storage[k]}
const out={}
new Function('module','require','localStorage','window',outputFiles[0].text)(out,key=>key==='vue'?vue:ports,storage,new EventTarget())
const api=out.exports,stop=api.startDisplay(),dispose=api.startDeckyMenuControls(()=>true)
const peer={connection:'a',runId:'run',connectionRevision:11}
extension.connected(peer)
let seq=0
const tick=()=>new Promise(resolve=>setImmediate(resolve))
async function request(op,data={},source=peer){
 extension.request({...source,request:{command:'controls.request',runId:'run',clientId:'Y',seq:++seq,kind:'display',op,at:Date.now(),...data}})
 await tick()
 return replies.at(-1)
}
let v=await request('open')
assert.equal(v.dedicated,false)
assert.deepEqual(v.sizes.map(o=>o.value),['','1920×1080','1280×720'])
assert.deepEqual(v.rates.map(o=>o.value),[0,60])
const choose=(field,value,revision=v.revision)=>request('choose',{field,value,revision})
v=await choose('hz',120);assert.deepEqual(writes,[])
mode='B'
v=await choose('size','1920×1080')
assert.equal(mode,'B','unchanged panel identity cannot authorize a stale choice')
assert.deepEqual(writes,[])
assert.match(v.notice,/已变化/)
assert.deepEqual(v.rates.map(o=>o.value),[0,60,120])
mode='A';notify();await tick()
v=replies.at(-1)
const old=v
game={pid:20,processCreated:'33',name:'demo'};notify();await tick()
assert.equal(replies.at(-1).dedicated,true)
v=await choose('size','1280×720',old.revision);assert.deepEqual(writes,[])
v=await choose('size','1280×720')
assert.equal(mode,'B');assert.deepEqual(v.rates.map(o=>o.value),[0,60,120])
v=await choose('hz',120)
assert.equal(mode,'C');assert.deepEqual(v.sizes.map(o=>o.value),['','1280×720'])
assert.equal(api.menuChoice.value.hz,120)
const openNative=api.showDisplay();await tick()
const gear={clientId:'gear',kind:undefined,lightUpdates:true}
for(const edge of ['read-device','read-volume','write-device','bad-ok','valid']){
 let written=false
 volumeReply=a=>{
  if('value' in a){
   assert.deepEqual([a.expected,a.source,a.value],[35,'device',0])
   written=true
   return {ok:edge==='bad-ok'?'false':true,source:edge==='write-device'?'headphones':'device',value:0}
  }
  return {ok:true,source:written&&edge==='read-device'?'headphones':'device',value:written?(edge==='read-volume'?60:0):35}
 }
 await request('open',gear)
 const result=await request('level',{...gear,kind:'volume',expected:35,value:0})
 assert.equal(written,true)
 assert.equal(result.ok,edge==='valid',edge)
 if(result.ok)assert.equal(result.volume,0)
}
for(const bad of [{ok:'false'},{source:' '},{source:1},{value:105},{value:2.5}]){
 volumeReply=()=>({ok:true,source:'device',value:35,...bad})
 const info=await request('open',gear)
 assert.equal(info.brightness,52)
 assert.equal(info.volume,null,'malformed volume must not arm an edit')
 const count=levels.length
 const refused=await request('level',{...gear,kind:'volume',expected:35,value:0})
 assert.equal(refused.ok,false)
 assert.equal(levels.length,count)
}
volumeReply=undefined
console.log('PASS volume endpoints, readback conflicts, invalid receipts and zero level')
const info=await request('open',gear)
assert.deepEqual([info.volume,info.brightness],[35,52])
for(const kind of ['bt','wifi'])await request('list',{...gear,kind})
assert.deepEqual(wireless.map(x=>x.kind),['bt','wifi'])
assert.ok(wireless.every(v=>v.op==='list'&&v.peer.connectionRevision===11))
const beforeUpdate=replies.length
lightEpoch++;light.value={value:52,dedicated:false};await tick()
assert.equal(replies.length,beforeUpdate+1,'active gear receives the changed brightness profile')
assert.deepEqual([replies.at(-1).brightness,replies.at(-1).dedicated,replies.at(-1).lightScope],[52,false,'2'])
const staleLight=await request('level',{...gear,kind:'brightness',expected:52,value:68,lightScope:'1'})
assert.deepEqual(lightWrites,[]);assert.equal(staleLight.ok,false)
await request('open',gear)
const edited=await request('level',{...gear,kind:'brightness',expected:52,value:61,lightScope:'2'})
assert.deepEqual(lightWrites,[61]);assert.equal(edited.brightness,61)
const unconfirmed=await request('level',{...gear,kind:'brightness',expected:61,value:62,lightScope:edited.lightScope})
assert.equal(unconfirmed.ok,false,'plan changed but global preference save failed')
const reread=await request('read',gear)
const replaced=await request('level',{...gear,kind:'brightness',expected:62,value:63,lightScope:reread.lightScope})
assert.equal(replaced.ok,false,'another level replaced the requested value before refresh')
await request('close',gear)
const afterClose=replies.length
lightEpoch++;light.value={value:78,dedicated:false};await tick()
assert.equal(replies.length,afterClose,'closed gear stops watching brightness')
enabled=false;config({entries:{demo:{enabled}}});await tick()
v=replies.at(-1);assert.equal(v.dedicated,false);assert.equal(mode,'A')
enabled=true;config({entries:{demo:{enabled}}});await tick()
v=replies.at(-1);assert.equal(v.dedicated,true);assert.equal(mode,'C')
openNative();openNative()
power++
v=await choose('hz',60)
assert.equal(mode,'C')
ready(true);await tick();v=replies.at(-1)
const previous=replies.length
await request('choose',{revision:v.revision,field:'hz',value:60},{...peer,connectionRevision:10})
assert.equal(replies.length,previous)
v=await choose('hz',60)
assert.equal(mode,'B')
game=null;notify();await tick()
assert.equal(replies.at(-1).dedicated,false);assert.equal(mode,'A')
// A connection or lease can retire during the async display read. Never
// apply an unsubmitted edit to the successor, even if it owns the same screen.
for(const edge of ['closed','replaced','new-peer']){
 v=await request('open')
 const before=writes.slice()
 let resume
 holdRead=new Promise(r=>{resume=r})
 await choose('size','1280×720')
 if(edge==='closed')await request('close')
 if(edge==='replaced')await request('open',{clientId:'next'})
 if(edge==='new-peer'){
  extension.connected({...peer,connected:false})
  ++peer.connectionRevision
  extension.connected(peer)
 }
 resume();holdRead=null;await tick()
 assert.deepEqual(writes,before,edge+' during read must not dispatch a write')
 assert.equal(mode,'A')
 if(edge==='replaced')await request('close',{clientId:'next'})
}
v=await request('open')
assert.equal(v.dedicated,false)
await request('close')
const count=replies.length
notify();await tick();assert.equal(count,replies.length)
// Exercise the actual controls extension, row allowlist, UI-only preset
// persistence and the real monitor model with inert device IO.
game={name:'demo',pid:2077,processCreated:'one',path:'game.exe'}
const q={kind:'quick',clientId:'gear',identity:'2077:one'}
const qa=(field,value)=>request('choose',{...q,revision:replies.at(-1).revision,field,value})
const pane=name=>request('pane',{...q,revision:replies.at(-1).revision,pane:name})
const rows=msg=>msg.rows.map(row=>row.id)
const initialQuick=await request('open',q)
assert.deepEqual(rows(initialQuick),['switch','desktop','download','close','topology','auto','appsStatus'])
assert.equal(initialQuick.rows.at(-1).label,'暂无快捷应用')
assert.equal(appReads,1)
const topology=initialQuick.rows.find(r=>r.id==='topology')
assert.equal(topology.value,undefined,'no assumed current topology')
assert.deepEqual(topology.options.map(o=>[o.value,o.label]),[
 ['internal','仅显示本机'],['external','仅显示外接'],['clone','同时显示'],['extend','扩展模式']])
for(const value of ['',null,true,1,'dual','external ',{value:'clone'}])await qa('topology',value)
await request('choose',{...q,field:'topology',value:'internal',revision:initialQuick.revision})
assert.deepEqual(topologies,[])
for(const {value,label} of topology.options){
 const r=await qa('topology',value)
 assert.equal(r.notice,'已请求切换：'+label)
}
assert.deepEqual(topologies.splice(0),['internal','external','clone','extend'])
const single=api.showDisplay();await tick()
assert.equal(api.menuScreen.value,undefined,'extended desktop does not have a single-screen mode list')
const beforeModes=writes.slice()
acceptTopology=false
assert.match((await qa('topology','internal')).notice,/未确认/)
assert.equal(api.menuScreen.value,undefined)
acceptTopology=true
await qa('topology','internal');await tick()
assert.ok(api.menuScreen.value,'returning to the handheld refreshes the visible mode list')
assert.deepEqual(writes,beforeModes,'changing topology does not write resolution preferences')
single()
assert.deepEqual(topologies.splice(0),['internal','internal'])
let releaseTopology
topologyGate=new Promise(r=>releaseTopology=r)
await qa('topology','clone')
await qa('topology','external')
await request('close',q)
const ended=replies.length
releaseTopology();await tick();topologyGate=null
assert.equal(replies.length,ended,'a late topology receipt must not reopen a closed gear')
await request('open',q)
assert.deepEqual(topologies.splice(0),['clone'],'in-flight and re-open do not repeat or redirect a switch')
console.log('PASS four handheld display topology actions, multi-screen return, refused, stale, late and duplicate gestures')
assert.equal(actions.length,0)
assert.equal(linkedReads,0,'gear no longer reads trainer startup')
await qa('trainerBoot',true);assert.deepEqual(actions,[]);assert.equal(trainerBoot,false)
assert.ok(!JSON.stringify(replies.at(-1)).includes('secret'))
await qa('auto','auto');assert.deepEqual(actions.pop(),['auto',true])
await qa('auto','other');assert.equal(actions.length,0)
game={...game,processCreated:'two'}
await qa('close');assert.equal(actions.length,0,'old game cannot close the replacement')
game={...game,processCreated:'one'}
await request('open',q)
for(const key of ['pause','resume']){
 const stale=await qa(key)
 assert.match(stale.notice,/选项无效/)
 assert.equal(actions.length,0,'old pause intent cannot trigger another control')
}
assert.equal(pauseReads,0,'gear does not read pause records')
await request('open',q)
const defaults=api.createDefaultQuickApps().apps
apps=[...defaults,{name:'Demo.exe',path:'C:/private/game.exe'}]
const appView=await request('open',q)
const entries=appView.rows.filter(r=>r.id.startsWith('app:'))
assert.deepEqual(entries.map(r=>r.label),[...defaults.map(a=>a.name),'Demo'])
assert.deepEqual(entries.map(r=>r.appIcon),['computer-b','browser-b','task-a','download-a','keyboard-a','generic-a'])
assert.ok(!JSON.stringify(appView).includes('private')&&!entries.some(r=>'path' in r))
const readsBefore=appReads
for(const invalid of ['addApp','deleteApp','app:99','app:-1','app:__proto__'])await qa(invalid)
await qa('app:0','C:/other.exe')
await request('choose',{...q,field:'app:0',revision:appView.revision})
assert.deepEqual(appLaunches,[])
assert.equal(appReads,readsBefore,'no repeated list reads on the same page')
apps.reverse()
assert.ok((await qa('app:0')).close)
assert.deepEqual(appLaunches.splice(0),[defaults[0].path],'reordering can never redirect a launch')
await qa('app:0');assert.deepEqual(appLaunches,[])
await request('open',q)
apps[0]={...apps[0],path:'C:/changed/new.exe'}
assert.match((await qa('app:0')).notice,/已变化/)
assert.deepEqual(appLaunches,[])
refuseApp=true
assert.ok(!(await qa('app:0')).close)
assert.deepEqual(appLaunches.splice(0),['C:/changed/new.exe'])
refuseApp=false
let releaseVerify
appVerifyGate=new Promise(r=>releaseVerify=r)
await qa('app:1');await request('close',q)
releaseVerify();await tick();appVerifyGate=null
assert.deepEqual(appLaunches,[],'closing during verification never launches')
let releaseApps
appGate=new Promise(r=>releaseApps=r)
assert.equal((await request('open',q)).rows.at(-1).label,'正在读取快捷应用…')
await request('close',q);const closedApps=replies.length
releaseApps();await tick();appGate=null
assert.equal(replies.length,closedApps)
apps={apps:Array.from({length:51},(_,i)=>({name:'Tool '+i,path:'C:/private/tool'+i+'.exe'}))}
const beginning=await request('open',q)
assert.equal(beginning.rows.find(r=>r.id==='appsPrev').disabled,true)
assert.ok(!rows(beginning).includes('app:50'))
await qa('app:50');assert.deepEqual(appLaunches,[])
await qa('appsNext');await qa('appsPrev');await qa('appsNext')
const tail=await qa('appsNext')
assert.equal(tail.rows.find(r=>r.id==='appsNext').disabled,true)
assert.equal((await qa('app:50')).close,true)
assert.deepEqual(appLaunches.splice(0),['C:/private/tool50.exe'])
apps=[];await request('open',q)
console.log('PASS quick apps from host settings only, local icons, read-only list, stale, changed and interrupted activation')
const ls=await pane('lossless')
assert.equal(JSON.stringify(ls).includes('private-token'),false)
assert.deepEqual(rows(ls),['frame','multiplier','flow','scaling','hdr','captureApi','boot','fileChoice','launchVersion','saveLossless'])
await qa('saveLossless',{...ls.defaults,flow:0})
assert.equal(api.ySettings(game.path),undefined)
assert.equal(ls.rows.find(r=>r.id==='fileChoice').value,'auto')
assert.equal(ls.rows.find(r=>r.id==='fileChoice').label,'文件选择')
assert.equal(ls.rows.find(r=>r.id==='fileChoice').options.map(o=>o.label).join(','),'自动,YMCC,Steam')
assert.equal(ls.rows.find(r=>r.id==='launchVersion').label,'启动版本 · 3.3.0.0')
await qa('saveLossless',{...ls.defaults,boot:true,multiplier:3,fileChoice:'steam'})
assert.equal(fileSelection,'steam')
assert.equal(api.ySettings(game.path).multiplier,3);assert.deepEqual(actions.pop(),['boot',true])
const common=api.ySettings(game.path)
api.saveYSettings('',common)
api.saveYSettings(game.path,null)
for(const enabled of [false,true]){
 duckBoot={enabled,token:'boot-only-token'}
 const opening=await pane('lossless')
 await qa('saveLossless',{...opening.defaults,...common,boot:!enabled,fileChoice:fileSelection})
 assert.deepEqual(actions.pop(),['boot',!enabled])
 api.saveYSettings('',{...common,multiplier:2})
 assert.equal(api.ySettings(game.path).multiplier,2,'changing only startup must not pin the inherited game preset')
 api.saveYSettings('',common)
}
duckBoot={enabled:false,token:'private-token'}
console.log('PASS Decky boot-only ON and OFF preserve inherited Lossless presets')
const inherited=await pane('lossless')
assert.equal(inherited.rows.find(r=>r.id==='fileChoice').value,'steam')
api.saveYSettings(game.path,common)
const beforeEdit=actions.length
await qa('saveLossless',{...inherited.defaults,boot:true,multiplier:4})
assert.equal(api.ySettings(game.path).multiplier,3,'an explicit Y preset replaced the inherited one')
assert.equal(actions.length,beforeEdit,'a stale Decky dialog cannot change the common boot switch')
const independent=await pane('lossless')
api.saveYSettings('',{...common,multiplier:2})
await qa('saveLossless',{...independent.defaults,boot:false,multiplier:4})
assert.equal(api.ySettings(game.path).multiplier,4)
assert.equal(api.ySettings('').multiplier,2)
assert.equal(actions.length,beforeEdit)
console.log('PASS Decky lossless preset verifies inherited vs independent source before editing boot')
for(const enabled of [false,true]){
 duckBoot={enabled,token:'opening-token'}
 const opening=await pane('lossless')
 duckBoot={enabled:!enabled,token:'replacement-token'}
 const outcome=await qa('saveLossless',{...opening.defaults,boot:enabled,multiplier:3})
 assert.equal(api.ySettings(game.path).multiplier,4,'stale unchanged boot option must reject the old draft')
 assert.equal(actions.length,beforeEdit,'rechecking a boot choice must not write it')
 assert(!JSON.stringify(outcome).includes('replacement-token'))
}
console.log('PASS Decky refuses unchanged lossless boot choice after a four-mode edit')
const verifiedGame=game
for(const path of ['', '   ', undefined]){
 game={...verifiedGame,path}
 const prior=api.ySettings(''),reads=linkedReads,count=actions.length
 const unavailable=await pane('lossless')
 assert.equal(linkedReads,reads,'missing executable must not select the common boot editor')
 assert(!rows(unavailable).includes('saveLossless'))
 assert.match(unavailable.notice,/游戏路径/)
 await qa('saveLossless',{...ls.defaults,boot:true,multiplier:3})
 assert.deepEqual(api.ySettings(''),prior)
 assert.equal(actions.length,count)
}
game=null
const noGame={...q,identity:''}
await request('open',noGame)
const globalPane=await request('pane',{...noGame,revision:replies.at(-1).revision,pane:'lossless'})
assert(rows(globalPane).includes('saveLossless'))
await request('choose',{...noGame,revision:globalPane.revision,field:'saveLossless',
 value:{...globalPane.defaults,boot:duckBoot.enabled,multiplier:3}})
assert.equal(api.ySettings('').multiplier,3,'confirmed no-game session can edit the common preset')
assert.equal(api.ySettings(verifiedGame.path).multiplier,4,'game preset remains independent')
game=verifiedGame
await request('open',q)
console.log('PASS Decky missing path never writes the common preset or changes boot')
await pane('capture');assert.equal(wireless.at(-1).op,'recordState')
assert.equal((await qa('record')).close,true)
assert.equal(wireless.at(-1).expectedRecording,false);assert.equal(wireless.at(-1).pid,2077)
assert.equal(wireless.at(-1).peer.connectionRevision,peer.connectionRevision)
const sent=wireless.length;await qa('record');assert.equal(wireless.length,sent)
await request('open',q)
assert.equal((await qa('download')).close,true)
assert.deepEqual(appLaunches.splice(0),[String.raw`C:\SOFT\YeMan\PowerControl\关闭屏幕切为节能.vbs`])
for(const [key,expected] of [['switch','task'],['desktop','desktop'],['close',['close',2077]]]){
 await request('open',q);assert.equal((await qa(key)).close,true);assert.deepEqual(actions.pop(),expected)
}
assert.deepEqual(landings.splice(0),[undefined],'ordinary close has no Steam handoff')
await request('open',q);assert.equal((await qa('close','steam-overlay')).close,true)
assert.deepEqual(actions.splice(0),[['close',2077]])
assert.deepEqual(landings.splice(0),[peer])
assert.deepEqual(switchCalls.splice(0),['read','show','read','switch','hide'])
await request('open',q);assert.equal((await qa('switch')).close,true)
assert.deepEqual(switchCalls.splice(0),['read','switch','hide']);assert.equal(actions.pop(),'task')
foreground=false;rejectFocus=true
await request('open',q);assert.match((await qa('switch')).notice,/未能取得前台/)
assert.deepEqual(switchCalls.splice(0),['read','show','read']);assert.equal(actions.length,0)
rejectFocus=false
let releaseShow
showGate=new Promise(resolve=>releaseShow=resolve)
await request('open',q);await qa('switch');await request('close',q);releaseShow();await tick()
assert.deepEqual(switchCalls.splice(0),['read','show']);assert.equal(actions.length,0,'no dispatch from a retired page')
showGate=null;acceptSwitch=false
await request('open',q);assert.match((await qa('switch')).notice,/操作未确认/)
assert.deepEqual(switchCalls.splice(0),['read','switch']);assert.equal(actions.pop(),'task')
foreground=false
await request('open',q);assert.match((await qa('switch')).notice,/操作未确认/)
assert.deepEqual(switchCalls.splice(0),['read','show','read','switch','undo']);assert.equal(actions.pop(),'task')
acceptSwitch=true;acceptHide=false
assert.match((await qa('switch')).notice,/未能收起/)
assert.deepEqual(switchCalls.splice(0),['read','switch','hide']);assert.equal(actions.pop(),'task')
acceptHide=true
prefs=api.normalizeMonitorOutput({output:'ymcc',enabled:false})
const m={kind:'monitorMenu',clientId:'bolt'}
const ma=(field,value,revision=replies.at(-1).revision)=>request('choose',{...m,revision,field,value})
const first=await request('open',m)
assert.equal(first.steam,true);assert.deepEqual(rows(first),['master','provider']);assert.equal(hwReads,0)
refuseSteam=true;await ma('provider','ymcc');assert.deepEqual(actions.splice(0),[['steam',0]])
refuseSteam=false;const menu=await ma('provider','ymcc')
assert.deepEqual(actions.splice(0),[['steam',0],'save',['ymcc',true]])
assert.equal(menu.steam,false);assert.equal(menu.rows.at(-1).id,'provider')
assert.deepEqual(menu.rows[0],{id:'master',label:'监控总开关',value:true})
assert.ok(!rows(menu).includes('edit')&&!rows(menu).includes('data'))
assert.ok(!rows(menu).includes('sensors')&&rows(menu).includes('link')&&rows(menu).includes('period'))
assert.match((await ma('sensors')).notice,/选项无效/)
assert.equal(actions.length,0,'retired sensor action has no hardware effect')
assert.equal(hwReads,1)
assert.ok(rows(await ma('mapping',true)).includes('appearance'))
await ma('mappingScale',120);assert.equal(prefs.gamepadStatusScale,120)
await ma('mappingScale',171);assert.equal(prefs.gamepadStatusScale,120)
await ma('style','retro');assert.equal(prefs.ymcc.layout,'rtssClassic')
await ma('scale',75);assert.equal(prefs.ymcc.scale,.75)
const steamBar=await ma('style','steamOs')
assert.equal(prefs.ymcc.layout,'steamOs')
assert.equal(prefs.output,'ymcc')
assert.equal(prefs.ymcc.position,5)
assert.equal(prefs.ymcc.scale,1)
assert.ok(!steamBar.rows.find(r=>r.id==='drag').disabled)
assert.equal(steamBar.rows.find(r=>r.id==='drag').value,true)
await ma('drag',false);assert.equal(prefs.ymcc.dragLocked,false)
await ma('scale',85);assert.equal(prefs.ymcc.scale,.85)
await ma('style','desktop');assert.equal(prefs.ymcc.dragLocked,false)
await ma('style','steamOs');assert.equal(prefs.ymcc.scale,.85);assert.equal(prefs.ymcc.dragLocked,false)
await ma('drag',true);assert.equal(prefs.ymcc.dragLocked,true)
await ma('style','retro');assert.equal(prefs.ymcc.scale,.75)
await ma('visibility','game-focused');assert.equal(prefs.ymccVisibility,'game-focused')
for(const delayed of ['always','off']){
 const before=actions.length
 // A second window saves a new timing without changing template or sending a local event.
 prefs=api.normalizeMonitorOutput({...prefs,ymccVisibility:'game-running'})
 await ma('visibility',delayed)
 assert.equal(actions.length,before,'stale timing must not save or switch output')
 assert.equal(prefs.ymccVisibility,'game-running')
 assert.equal(prefs.enabled,true)
 monitorWatch();await tick()
 await ma('visibility','game-focused')
 assert.equal(prefs.ymccVisibility,'game-focused')
}
console.log('PASS Decky stale timing and OFF cannot replace a newer shared visibility')
await ma('popup',false);await ma('temperature',90)
assert.ok(prefs.popupEnabled&&prefs.cpuTemperatureAlert&&prefs.cpuTemperatureLimit===90)
const beforeStale=actions.length
await ma('provider','steam',first.revision);assert.equal(actions.length,beforeStale)
assert.equal(hwReads,1,'no extra sensor reads for display choices')
actions.length=0
const preserved=structuredClone(prefs)
await ma('master','false');assert.equal(actions.length,0)
await ma('master',true);assert.equal(actions.length,0)
const disabled=await ma('master',false)
assert.equal(disabled.rows[0].value,false)
assert.deepEqual(actions.splice(0),['save',['ymcc',false]],'master off must not enable Steam')
assert.deepEqual(prefs,{...preserved,enabled:false},'toggle must not reset display timing or template')
refuseSteam=true
const enabledAgain=await ma('master',true)
assert.equal(enabledAgain.rows[0].value,true)
assert.deepEqual(actions.splice(0),['save',['ymcc',true]],'master has no Steam dependency')
refuseSteam=false
assert.deepEqual(prefs,preserved)
prefs.enabled=false;monitorWatch();await tick()
assert.equal(replies.at(-1).rows[0].value,false,'external master-off repaints')
prefs.enabled=true;monitorWatch();await tick()
assert.equal(replies.at(-1).rows[0].value,true,'external master-on repaints')
assert.equal(actions.length,0,'observing a shortcut does not trigger another toggle')
assert.equal(hwReads,1)
assert.equal((await ma('provider','steam')).steam,true)
assert.deepEqual(actions.splice(0),['save',['ymcc',false],['steam',1]])
power++;for(const listener of powerListeners)listener()
await ma('provider','ymcc');assert.equal(actions.length,0)
assert.equal(powerListeners.size,0)
await request('open',m);extension.connected({...peer,connected:false})
assert.equal(powerListeners.size,0);assert.equal(monitorWatch,null)
extension.connected(peer)
const rumble={kind:'rumbleMenu',clientId:'feedback'}
const strength=(value,revision=replies.at(-1).revision)=>request('choose',{...rumble,revision,field:'strength',value})
assert.equal(feedbackReads,0)
const rumbleStart=await request('open',rumble)
assert.equal(rumbleStart.rows[0].value,70);assert.equal(feedbackReads,1)
for(const raw of [-1,101,0.5,'50'])await strength(raw)
assert.equal(feedbackWrites,0)
await strength(0);assert.equal(feedbackStrength,0);assert.equal(feedbackWrites,1)
await strength(100,rumbleStart.revision);assert.equal(feedbackWrites,1)
feedbackStrength=35
await strength(92);assert.equal(feedbackStrength,35);assert.equal(feedbackWrites,1)
assert.equal(replies.at(-1).rows[0].value,35)
await strength(100);assert.equal(feedbackStrength,100);assert.equal(feedbackWrites,2)
feedbackAvailable=false
assert.equal((await request('open',rumble)).rows[0].disabled,true)
await strength(52);assert.equal(feedbackWrites,2)
await request('close',rumble);await strength(54);assert.equal(feedbackWrites,2)
console.log('PASS controller feedback bounds, current capability, source conflicts, stale revision and retired view')
const music={kind:'musicMenu',clientId:'song'}
const mc=(field,value,revision=replies.at(-1).revision)=>request('choose',{...music,revision,field,value})
const song=await request('open',music)
assert.equal(song.track,'sample.mp3');assert.ok(!JSON.stringify(song).includes('private'))
assert.deepEqual(musicCalls,[]);assert.equal(bootReads,1)
await mc('play');assert.equal(playing.value,true)
await mc('play',undefined,song.revision);assert.equal(playing.value,true)
await mc('prev');await mc('next');await mc('mute',true);await mc('mode','random')
await mc('volume',130);await mc('volume',55);await mc('rescan')
assert.deepEqual(musicCalls.splice(0),['play','prev','next','mute','random',['volume',.55],'scan'])
assert.equal(bootReads,1,'no startup reads during playback controls')
const before=bootDoc
await mc('bass',true)
assert.deepEqual(musicCalls.splice(0),[['fx',true],['saveBass',true]])
assert.deepEqual(bootDoc.global.audioOptimization,{enabled:true,removed:false})
assert.deepEqual(bootDoc.unresolvedGlobal,['softwareLaunch'])
assert.deepEqual(bootDoc.global.softwareLaunch,before.global.softwareLaunch)
failFx=true;await mc('bass',false);assert.equal(bootDoc.global.audioOptimization.enabled,true)
assert.deepEqual(musicCalls.splice(0),[['fx',false]])
failFx=false;await mc('bass',false);assert.deepEqual(musicCalls.splice(0),[['fx',false],['saveBass',false]])
assert.equal(bootDoc.global.audioOptimization.enabled,false)
playing.value=false;await tick()
assert.equal(replies.at(-1).rows.find(row=>row.id==='play').label,'播放')
await request('close',music)
const end=replies.length;playing.value=true;await tick();await mc('next')
assert.equal(replies.length,end);assert.deepEqual(musicCalls,[])
let releaseStartup
bootGate=new Promise(resolve=>releaseStartup=resolve)
const readsBeforeGear=linkedReads
const loading=await request('open',music)
assert.ok(loading.rows.find(row=>row.id==='bass').disabled)
await mc('play');assert.deepEqual(musicCalls.splice(0),['play'],'no boot dependency for transport')
const quickLoading=await request('open',q)
assert.ok(!rows(quickLoading).includes('trainerBoot'));assert.equal(linkedReads,readsBeforeGear)
assert.equal((await qa('switch')).close,true);assert.equal(actions.pop(),'task','gear remains usable without launch settings')
await request('close',music)
const final=replies.length
releaseStartup({document:bootDoc});await tick()
assert.equal(replies.length,final,'late boot reads cannot reopen a retired panel')
console.log('PASS passive YMCC music, closing, stale clicks, preset restore and shared audio boot intent')
dispose();stop()
console.log('PASS quick menu, target change, removed pause rejected, auto, linked settings, capture direction, Steam handoff, HUD edits, stale owners')
console.log('PASS display fields, invalid combination, game change, shared owner, profile changes, independent gear, stale power/peer, both closing orders',writes)

