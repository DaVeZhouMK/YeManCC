// Match the production IPC timeout contract at this memory-only boundary.
export class IpcTimeoutError extends Error {
  readonly code = 'IPC_TIMEOUT';
  constructor(readonly command:string) { super(`IPC command timed out: ${command}`); }
}
import {screenTouchpadDefaults,validateScreenTouchpadPatch,screenTouchpadProfile} from '@/bridge/screenTouchpads';
import {customTouchDefaults,validCustomTouch,type CustomTouchState} from '@/bridge/customTouch';
import { calibrationFeedbackCommand } from './calibrationFeedbackFixture';
type CommitCustomTouch=(result?:Pick<CustomTouchState,'ok'|'reason'>,publish?:boolean)=>CustomTouchState;
const customTouchMemory={config:customTouchDefaults(),editing:false,writes:[] as any[],editRequests:[] as any[],failNext:false,failEdit:false,
 nextSet:undefined as ((commit:CommitCustomTouch)=>Promise<CustomTouchState>)|undefined,
 finish(positions:Record<string,Record<string,{x:number;y:number}>>={},save=true){if(save){this.config.positions=structuredClone(positions);this.writes.push(structuredClone(this.config));}this.editing=false;emitNativeEvent('customTouch.updated',customTouchRead());}};
function customTouchRead():CustomTouchState{return {ok:true,scope:'global',config:structuredClone(customTouchMemory.config),editing:customTouchMemory.editing,outputReady:true,settingsSaved:false};}
(window as any).__customTouchMemory=customTouchMemory;
// Opt-in single-owner window-width boundary; all other scenes retain browser mode.
const nativeWidthSeed=new URLSearchParams(location.search).get('nativeWidth')==='1';
export const isNativeRuntime=nativeWidthSeed || new URLSearchParams(location.search).has('controllerPower');
const widthHoldSeed=new URLSearchParams(location.search).get('widthHold');
let heldWidthReply:(()=>void)|undefined;
const editorWidthFixture={owner:'',events:[] as {owner:string;enabled:boolean;ok:boolean}[],waiting:false,holdConsumed:false,releaseReply(){heldWidthReply?.();heldWidthReply=undefined;}};
if(nativeWidthSeed)(window as any).__editorWidthFixture=editorWidthFixture;
const handlers=new Map<string,Set<Function>>(),files=new Map<string,string>();
const gyroTelemetryConsumers=new Set<object>();
export function setGyroTelemetryInterest(consumer:object,interested:boolean):void {
 const before=gyroTelemetryConsumers.size>0;
 if(interested)gyroTelemetryConsumers.add(consumer);
 else gyroTelemetryConsumers.delete(consumer);
 const after=gyroTelemetryConsumers.size>0;
 if(before!==after)emitNativeEvent('gyro.telemetry.interest',{interested:after});
}
const gyroPresetFixture={armed:false,conflictNext:false,conflictSwitch:null as null|'virtualPadLink',holdNext:false,holdAfterCommit:false,pending:false,writes:[] as any[],clears:[] as any[],releases:[] as (()=>void)[],last:null as any,release(){this.releases.shift()?.();}};
(window as any).__gyroPresetFixture=gyroPresetFixture;
const gyroCommandFixture={armed:false,holdNext:false,release:null as null|(()=>void),calls:[] as string[],
  responses:{} as Record<string,any>};
(window as any).__gyroCommandFixture=gyroCommandFixture;
let stamp=1;
const fixture=()=> (window as any).__fixture;
const screenTouchpadProfiles:Record<string,any>={};
const screenTouchpadMemory={profiles:screenTouchpadProfiles,writes:[] as any[],failNext:false,holdNext:false,release:undefined as undefined|(()=>void)};
(window as any).__screenTouchpadMemory=screenTouchpadMemory;
function readScreenTouchpadMemory(persona:string){
 const config=screenTouchpadProfiles[persona]??=(structuredClone(screenTouchpadDefaults(screenTouchpadProfile(persona))));
 return {...config,persona,ok:true,available:true,steamDeckAvailable:persona==='steamdeck',ps5Available:persona==='dualsense-edge',visible:config.masterEnabled!==false&&config.enabled,reason:''};
}

// Explicit, per-document legacy inputs. Ordinary navigation scenes keep their original data.
const shortcutSeed=new URLSearchParams(location.search).get('shortcutSeed');
const shortcutSettingsPath='G:\\YMCC-H5-Memory\\yeman-settings.json';
function shortcutRuntimeFromMemory(){
 const input=JSON.parse(files.get(shortcutSettingsPath)||'null')?.input;
 const target=input?.outputTarget??{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true};
 return {active:false,persona:target.persona??'disabled',virtualEnabled:target.persona!=='disabled'&&(target.buttonMappingEnabled===true||target.gyroEnabled===true),gyroEnabled:target.gyroEnabled===true&&(input?.gyroMotion?.enabled??true)};
}
const steamMouseSeed=new URLSearchParams(location.search).get('steamMouseSeed');
if(steamMouseSeed==='standard'||steamMouseSeed==='legacy-steam')files.set(shortcutSettingsPath,JSON.stringify({input:{outputTarget:{persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false},gyroMotion:{enabled:false}},rtss:{monitorOutput:{enabled:true,output:'ymcc'}}}));
const shortcutNativeState:Record<string,boolean>={enabled:true,bDoubleMinimize:true,tdpShortcut:true,fpsShortcut:true,killGame:true,openKeyboard:true,returnDesktop:true,mouseToggle:true,startDoubleF7:shortcutSeed!=='empty'};
const shortcutFeedback = new URLSearchParams(location.search).get('shortcutFeedback') === '1';
const settingsFeedback = new URLSearchParams(location.search).get('settingsFeedback') === '1'
 ? { placementWrites: [] as string[], themeWrites: undefined as string[]|undefined, themeReply:'match', accelWrites: 0, running: false,
     policyFields: [] as string[][], policyRequests: [] as string[], policyReply: 'match', latePolicyDelta: null as Record<string, unknown> | null,
     placementReply: 'match', accelReply: 'match', hold: false, release: null as (() => void) | null,
     deleteCalls: 0, deleteReply: 'match', exportCalls: 0, exportReply: 'match', logGateReply: 'match' }
 : null;
if(settingsFeedback) (window as any).__settingsFeedback = settingsFeedback;
async function holdSettingsFeedback() {
 if(!settingsFeedback?.hold) return;
 settingsFeedback.hold=false;
 await new Promise<void>(resolve=>{settingsFeedback.release=resolve;});
 settingsFeedback.release=null;
}
if(shortcutSeed){
 if(!['empty','legacy-flag-only','legacy-default','legacy-custom'].includes(shortcutSeed))throw Error('Unknown shortcut memory seed: '+shortcutSeed);
 const retired={id:'native-startDoubleF7',origin:'native-default',defaultKey:'startDoubleF7',enabled:true,actionId:'keyboard.numeric',inputs:[{source:'controller',code:'start'}],trigger:'double',holdMs:500,doubleWindowMs:500,intervalMs:150,params:{key:'F7'}};
 // Retain the old defaultKey even on the custom record: origin decides retirement.
 const rules=shortcutSeed==='legacy-default'?[retired]:shortcutSeed==='legacy-custom'?[retired,{...retired,id:'custom-start-f7',origin:'custom'}]:[];
 const settings={input:{outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true},buttonMapping:{rules:{schemaVersion:2,closure:'UNENCLOSED',shortcutRules:rules}}},rtss:{monitorOutput:{enabled:true,output:'ymcc'}}};
 files.set(shortcutSettingsPath,JSON.stringify(settings));
 (window as any).__shortcutFixture={seed:shortcutSeed,initial:structuredClone(settings),read:()=>JSON.parse(files.get(shortcutSettingsPath)!)};
}
if(shortcutFeedback){
 const settings=JSON.parse(files.get(shortcutSettingsPath)!);
 settings.input.revision=1;
 settings.input.buttonMapping.rules={schemaVersion:2,shortcutRulesInitialized:true,shortcutRules:[{id:'feedback-rule',origin:'custom',enabled:true,actionId:'display.brightnessAdjust',inputs:[{source:'controller',code:'start'}],trigger:'press',holdMs:500,doubleWindowMs:500,intervalMs:150,params:{linearAcceleration:true}}]};
 if(new URLSearchParams(location.search).has('shortcutCardSync')){
  settings.input.buttonMapping.rules.shortcutRules.unshift({id:'native-returnDesktop',origin:'native-default',defaultKey:'returnDesktop',enabled:true,actionId:'os.returnDesktop',inputs:[{source:'controller',code:'back'},{source:'controller',code:'a'}],trigger:'press',holdMs:500,doubleWindowMs:500,intervalMs:150,params:{}});
 }
 const editorPager=new URLSearchParams(location.search).has('shortcutEditorPager');
 if(editorPager||new URLSearchParams(location.search).has('shortcutPager')){
  const rules=settings.input.buttonMapping.rules.shortcutRules;
  for(let i=0;i<(editorPager?10:9);i++)rules.push({id:'pager-rule-'+i,origin:'custom',enabled:true,actionId:'keyboard.numeric',inputs:[{source:'controller',code:'a'}],trigger:'press',holdMs:500,doubleWindowMs:500,intervalMs:150,params:{key:'Digit'+i}});
 }
 files.set(shortcutSettingsPath,JSON.stringify(settings));
}

// Explicit memory-boundary leaf facts, never execution of the native class.
// Browser time, authoritative state injection, event delivery and reply delivery
// are independent. Only the opt-in virtual-start seeds use these controls.
const virtualStartSeed=new URLSearchParams(location.search).get('virtualStartSeed');
const holdInitialVirtualFeed=new URLSearchParams(location.search).get('virtualStartInitialFeed')==='hold';
const baseGamepadState={connected:true,virtualConnected:true,deviceName:'Xbox Controller',physicalName:'Handheld Controller',deviceSource:'xinput',battery:82,capabilities:{vibration:true,lighting:true,gyro:true}};
let lastGamepadState:any=baseGamepadState;
type VirtualReplyTrace={id:number;cmd:string;request:any;requestId:number;atMs:number;status:'pending'|'held'|'fulfilled';response?:any;finishedAtMs?:number};
const heldVirtualReplies=new Map<number,()=>void>();
let virtualStartShortcutRuntime:any={active:false};
const virtualStartFixture=virtualStartSeed?{
 armed:false, rejectNextWrite:false, failNextTargetCommit:false, holdNextStart:false, holdNextClear:false, holdNextFeed:false, sameTargetClearSucceeds:false, heldFeeds:[] as any[], accepted:0, rejected:0,
 nextPersonaAfterCommit:null as string|null,
 nativeFailedCommit: null as null | {response:{ok:false;content:string};state:{requestId:number;persona:string;[key:string]:unknown}},
 backendNowMs:0, nextReplyId:1, feeds:[] as {atMs:number;state:any}[], replies:[] as VirtualReplyTrace[],
 facts:[] as {kind:string;atMs:number;state?:any}[],
 state:{locked:virtualStartSeed==='locked',requestId:1,phase:virtualStartSeed==='locked'?'pending':'idle',persona:'steamdeck',remainingMs:virtualStartSeed==='locked'?30000:0,elapsedMs:0,maxMs:30000,settleMs:10000,expiresAtUnixMs:virtualStartSeed==='locked'?Date.now()+30000:0},
 read:()=>JSON.parse(files.get(shortcutSettingsPath)!),
 produceState(patch:any){
  const previous={...this.state};Object.assign(this.state,patch);
  // This opt-in memory producer supplies explicit deadline leaf facts. It is
  // not an implementation or execution test of the native admission class.
  let budget=Math.max(0,30000-Math.max(0,this.state.elapsedMs));
  if(this.state.remainingMs>0)budget=Math.min(budget,this.state.remainingMs);
  if(['success','failure','cancelled'].includes(this.state.phase))budget=Math.min(budget,10000);
  let expiry=Date.now()+budget;
  if(previous.locked&&previous.requestId===this.state.requestId&&previous.expiresAtUnixMs>0)expiry=Math.min(expiry,previous.expiresAtUnixMs);
  this.state.expiresAtUnixMs=this.state.locked?expiry:0;
 },
 capturePayload(){return {...baseGamepadState,virtualOutput:{startProtection:structuredClone(this.state)}};},
 deliverPayload(payload:any){
  // Delivery never mutates authoritative state or restamps an old payload.
  const copy=structuredClone(payload),state=copy.virtualOutput?.startProtection;
  this.feeds.push({atMs:this.backendNowMs,state});emitNativeEvent('gamepad.state',copy);
 },
 releaseFeed(index=0){const [payload]=this.heldFeeds.splice(index,1);if(payload)this.deliverPayload(payload);},
 publish(patch:any){
  this.produceState(patch);const payload=this.capturePayload();
  if(this.holdNextFeed){this.holdNextFeed=false;this.heldFeeds.push(payload);this.facts.push({kind:'producer-payload-held-with-original-deadline',atMs:this.backendNowMs,state:structuredClone(this.state)});}
  else this.deliverPayload(payload);
 },
 injectStopTerminal(outcome:'success'|'failure',requestId=this.state.requestId,elapsedMs=0){
  // Explicit endpoint receipt leaf only: no stop/cleanup/recovery work runs.
  if(!['success','failure'].includes(outcome)||requestId!==this.state.requestId||this.state.persona!=='disabled'||!this.state.locked||this.state.phase!=='pending'||!Number.isFinite(elapsedMs)||elapsedMs<0)
   throw Error('Stop terminal must belong to the current pending OFF request');
  this.publish({locked:true,phase:outcome,remainingMs:Math.min(10000,Math.max(0,30000-elapsedMs)),elapsedMs});
  this.facts.push({kind:'injected-stop-'+outcome,atMs:this.backendNowMs,state:structuredClone(this.state)});
 },
 advanceBackend(ms:number){
  if(!Number.isFinite(ms)||ms<0)throw Error('Invalid explicit backend clock step');
  this.backendNowMs+=ms;this.facts.push({kind:'backend-clock-step',atMs:this.backendNowMs});
 },
 expireWithoutFeed(){
  // Inject an authoritative expiry fact. Do not call publish or claim that the
  // real native timer ran; native class admission/clock tests live elsewhere.
  Object.assign(this.state,{locked:false,phase:this.state.phase==='pending'?'expired':this.state.phase,remainingMs:0,elapsedMs:0,expiresAtUnixMs:0});
  this.facts.push({kind:'injected-authoritative-expiry-without-feed',atMs:this.backendNowMs,state:structuredClone(this.state)});
 },
 beginReply(cmd:string,request:any){
  const row:VirtualReplyTrace={id:this.nextReplyId++,cmd,request:structuredClone(request),requestId:this.state.requestId,atMs:this.backendNowMs,status:'pending'};
  this.replies.push(row);return row;
 },
 finishReply<T>(row:VirtualReplyTrace,response:T):T{
  row.status='fulfilled';row.finishedAtMs=this.backendNowMs;row.response=structuredClone(response);return response;
 },
 holdReply(row:VirtualReplyTrace){
  row.status='held';return new Promise<void>(resolve=>heldVirtualReplies.set(row.id,()=>{row.status='pending';resolve();}));
 },
 releaseReply(id:number){const release=heldVirtualReplies.get(id);heldVirtualReplies.delete(id);release?.();},
 releaseWrite(){const row=this.replies.find(row=>row.cmd==='settings.write'&&row.status==='held');if(row)this.releaseReply(row.id);},
 releaseClear(){const row=this.replies.find(row=>row.cmd==='input.shortcutRuntime.clear'&&row.status==='held');if(row)this.releaseReply(row.id);},
}:null;
if(virtualStartFixture){
 if(!['global','locked','off'].includes(virtualStartSeed!))throw Error('Unknown virtual start seed');
 const enabled=virtualStartSeed!=='off';
 if(!enabled)virtualStartFixture.state.persona='disabled';
 files.set(shortcutSettingsPath,JSON.stringify({input:{revision:10,outputTarget:{persona:enabled?'steamdeck':'disabled',buttonMappingEnabled:enabled,gyroEnabled:enabled},gyroMotion:{enabled}},rtss:{monitorOutput:{enabled:true,output:'ymcc'}}}));
 (window as any).__virtualStartFixture=virtualStartFixture;
 const initialPayload=virtualStartFixture.capturePayload();
 if(holdInitialVirtualFeed){virtualStartFixture.heldFeeds.push(initialPayload);lastGamepadState={...baseGamepadState};}
 else lastGamepadState=initialPayload;
}
export const getLastGamepadState=()=>lastGamepadState;
export const setLogSink=()=>{};
export function on(event:string,cb:Function){
 if(!handlers.has(event))handlers.set(event,new Set());handlers.get(event)!.add(cb);
 let active=true,replay=event==='gamepad.state'&&!!virtualStartFixture;
 if(replay)queueMicrotask(()=>{if(active&&replay)cb(lastGamepadState)});
 const supersede=()=>{replay=false;};
 if(replay){const original=cb;handlers.get(event)!.delete(cb);cb=(data:any)=>{supersede();original(data)};handlers.get(event)!.add(cb);}
 return()=>{active=false;handlers.get(event)?.delete(cb)};
}
let shortcutRecordingSession='';
export function emitNativeEvent(event:string,data:any={}){if(event==='gamepad.state')lastGamepadState=data;if(event==='input.shortcutRuntime'&&virtualStartFixture)virtualStartShortcutRuntime=data;if(event.startsWith('shortcut.recording.'))data={session:shortcutRecordingSession,...data};for(const cb of handlers.get(event)||[])cb(data);}
export class IpcRemoteError extends Error {}
export class IpcPostError extends Error {}
const updateCacheFixture={clears:0,hold:false,release:null as null|(()=>void),next:{ok:true,busy:false,bytesFreed:4096,message:'更新缓存已清理'}};
(window as any).__updateCacheFixture=updateCacheFixture;
// Explicit charging transport port for the real settings route; no hardware or alternate policy.
const batteryChargeFixture={calls:[] as {cmd:string;args:any}[],revision:0,state:{schema:1,ok:true,supported:true,batteryPresent:true,model:'ClawCG3EM',family:'MSI',kind:'firmware-percent',choices:[50,55,60,65,70,75,80,85,90,95,100],currentLimit:100 as number|null,requestedLimit:null as number|null,managed:false,verification:'readback',fence:'a'.repeat(64),reason:''}};
(window as any).__batteryChargeFixture=batteryChargeFixture;
const deviceActions=new URLSearchParams(location.search).get('deviceActions')==='1'?{
 calls:[] as {cmd:string;args:any}[],hold:'',release:null as null|((reply:unknown)=>void),
 gpu:{schema:1,ok:true,available:true,settingRoute:'known-model',reason:'',provider:'rog-apu',
  adapterName:'Fixture ROG',driverVersion:'1.0',pnpId:'PCI\\FIXTURE',luid:'0:1',capacityRead:true,dedicatedBytes:2147483648,
  selected:'mib:2048',options:[{id:'auto',raw:0,capacityMiB:null,removeOverride:false},
   {id:'mib:2048',raw:1,capacityMiB:2048,removeOverride:false},{id:'mib:8192',raw:2,capacityMiB:8192,removeOverride:false}],
  fence:'gpu-fence',verification:'none'},
}:null;
if(deviceActions)(window as any).__deviceActions=deviceActions;
const uvActions=new URLSearchParams(location.search).get('uvActions')==='1'?{
 calls:[] as {cmd:string;args:any}[],hold:'',release:null as null|((mode:string)=>void),
 probe:{supported:true,available:true,vendor:'amd',unit:'co_step',operation:'static_offset',encoding:'signed',command:'fixture',
  identity:{vendor:'amd',family:'fixture'},offset:{min:-60,max:0,step:1},scope:{kind:'amd_all_core',planes:[]}},
 trial:{ok:true,token:0,pending:false,remaining:0,stage:'idle',error:'',candidate:null as any,saved:null as any,excluded:false},
}:null;
if(uvActions)(window as any).__uvActions=uvActions;
// Independent read-only native power observation. Window/event delivery never
// edits this state: missed commit and late-response regressions control both sides.
const uiPowerFixture={state:{phase:'ready',generation:1,hardwareWritesAllowed:true,inputReady:true,resumeReady:false,hibernateAvailable:true},calls:0,holdNext:false,failNext:false,pending:[] as {value:any;resolve:(value:any)=>void}[],release(){const item=this.pending.shift();item?.resolve(item.value);}};
// The monitor editor now submits scoped writes even in the H5 fixture.
if(new URLSearchParams(location.search).get('route')==='/rtss')Object.assign(uiPowerFixture.state,{
 known:true,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1,notificationPending:false,
});
(window as any).__uiPowerFixture=uiPowerFixture;
// Explicit Xbox fullscreen LS boundary. The real quickapp owner, XML parser,
// top switch and gamepad engine execute; OS/file/process actions are memory only.
const losslessSeed=new URLSearchParams(location.search).get('trainerMenu')==='lossless-xbox';
const losslessFile='Q:\\LsMemory\\Lossless Scaling\\Settings.xml';
const losslessExe='C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe';
const losslessMemory={running:false,stamp:'731',writes:[] as string[],launches:0,closes:0,focus:[] as any[],pathReads:0,legacyPathQueries:0,
 writeTicket:0,writeState:'unknown',rejectNextWrite:false,
 nextScalingReply:null as (()=>unknown)|null,
 read:()=>files.get(losslessFile)||''};
if(losslessSeed){
 files.set(losslessFile,'<Settings><Unknown>retained</Unknown>\n  <GameProfiles>\n    <Profile><Title>Other</Title><Path>C:/Games/Other.exe</Path><AutoScale>true</AutoScale></Profile>\n  </GameProfiles>\n</Settings>');
 (window as any).__losslessMemory=losslessMemory;
}
type SteamLinkMemoryRow={enabled:boolean;token:string};
type SteamLinkMemoryCustom=SteamLinkMemoryRow&{id:string;name:string;exe:string};
type SteamLinkMemoryHold='Pick'|'Edit';
function steamLinkMemorySnapshot(custom:SteamLinkMemoryCustom[]=[]){
 return {ok:true,fixed:{steamscale:{enabled:true,token:'scale-0'},steamcheat:{enabled:true,token:'cheat-0'}},custom};
}
type SteamLinkMemory={config:ReturnType<typeof steamLinkMemorySnapshot>;serial:number;reads:unknown[];picks:unknown[];edits:unknown[];
 expired:SteamLinkMemoryHold[];releasePick?:(value:string|null)=>void;releaseEdit?:(value:string|null)=>void};
function holdSteamLinkReply(port:SteamLinkMemory,kind:SteamLinkMemoryHold){
 const key=`release${kind}` as const;
 if(port[key])throw Error(`Overlapping Steam link ${kind}`);
 return new Promise<string|null>((resolve,reject)=>{
  const timeout=setTimeout(()=>{delete port[key];port.expired.push(kind);reject(Error(`Steam link ${kind} fixture hold expired`));},6000);
  port[key]=value=>{clearTimeout(timeout);delete port[key];resolve(value);};
 });
}
function applySteamLinkMemoryEdit(port:SteamLinkMemory,args:any){
 const {op,key,id,enabled,expected,exe}=args;
 const config=port.config;
 if(op==='add'){
  if(typeof exe!=='string'||!exe)return {status:'unavailable'};
  const pathKey=(path:string)=>path.replaceAll('/','\\').toLowerCase();
  const found=config.custom.find(row=>pathKey(row.exe)===pathKey(exe));
  if(found){
   if(found.enabled)return {status:'unchanged',id:found.id,row:structuredClone(found)};
   found.enabled=true;found.token=`edit-${++port.serial}`;
   return {status:'applied',id:found.id,row:structuredClone(found)};
  }
  const serial=++port.serial;
  const row={id:`fixture-link-${serial}`,name:exe.split(/[\\/]/).at(-1)!,exe,enabled:true,token:`edit-${serial}`};
  config.custom.push(row);
  return {status:'applied',id:row.id,row:structuredClone(row)};
 }
 const isFixed=op==='fixed';
 if(!isFixed&&op!=='toggle'&&op!=='delete')return {status:'unavailable'};
 const row=isFixed?(key==='steamscale'||key==='steamcheat'?config.fixed[key as keyof typeof config.fixed]:undefined):config.custom.find(row=>row.id===id);
 if(!row||row.token!==expected)return {status:'conflict'};
 if(op==='delete'){
  config.custom=config.custom.filter(item=>item.id!==id);
  return {status:'applied',id,row:null};
 }
 if(typeof enabled!=='boolean')return {status:'unavailable'};
 const identity=isFixed?{key}:{id};
 if(row.enabled===enabled)return {status:'unchanged',...identity,row:structuredClone(row)};
 row.enabled=enabled;
 row.token=`edit-${++port.serial}`;
 return {status:'applied',...identity,row:structuredClone(row)};
}
export async function invoke(cmd:string,args:any={}){
 const switches=fixture()?.settingsSwitchReceipts;
 if(switches){
  const msi=()=>({ok:true,supported:true,enabled:switches.msi,pending:true,applied:false,effective:false,reason:'request-queued'});
  const policy=()=>({enabled:switches.predownload,bootId:'fixture',lastNotifiedBoot:'',failureCount:0,nextCheckAt:0});
  if(cmd==='msiControllerShield.get')return msi();
  if(cmd==='app.updatePredownloadRead')return policy();
  if(cmd==='msiControllerShield.set'||cmd==='app.updatePredownloadSet'){
   if(typeof args.enabled!=='boolean'||Object.keys(args).length!==1)throw Error('Invalid toggle request');
   const key=cmd==='msiControllerShield.set'?'msi':'predownload';
   switches.calls.push({key,enabled:args.enabled});
   if(switches.release)throw Error('Duplicate toggle request while awaiting receipt');
   const mode=await new Promise<string>(resolve=>{switches.release=(mode:string)=>{switches.release=null;resolve(mode);};});
   if(mode==='reject'){
    if(key==='msi')return {...msi(),ok:false,reason:'settings-revision-conflict'};
    throw Error('fixture-predownload-save-rejected');
   }
   if(mode==='malformed')return key==='msi'?{ok:true,supported:true,pending:true}:{...policy(),enabled:undefined};
   if(mode==='match')switches[key]=args.enabled;
   return key==='msi'?msi():policy();
  }
 }
 const library=fixture()?.steamLibraryHandoffFeedback;
 if(library){
  if(cmd==='customSteamLibrary.mutationTicket')return ++library.ticket;
  if(cmd==='customSteamLibrary.setIntegrationSession'||cmd==='window.minimize'||cmd==='window.show'){
   library.calls.push({cmd,args:structuredClone(args)});return true;
  }
  if(cmd==='customSteamLibrary.status')return {present:true,compatible:true,inputOwner:'parent',pid:431,foreground:library.foreground===true};
  if(cmd==='shell.hidden'&&String(args.program).endsWith('\\CustomSteamLibrary.exe')){
   library.calls.push({cmd,args:structuredClone(args)});
   return await new Promise(resolve=>{library.release=(ok:boolean)=>{delete library.release;resolve(ok?{ok:true,pid:431}:{ok:false});};});
  }
 }
 const linkedLaunch=fixture()?.steamLinkedLaunchFeedback;
 const links:SteamLinkMemory|undefined=fixture()?.steamLinkedConfigFeedback;
 if(cmd==='steam.links.config.get'){
  if(links){links.reads.push(structuredClone(args));return structuredClone(links.config);}
  return steamLinkMemorySnapshot(linkedLaunch?[{id:'steam',name:'Steam.exe',exe:linkedLaunch.exe,enabled:true,token:'steam-0'}]:[]);
 }
 if(links&&cmd==='dialog.openFile'){
  links.picks.push(structuredClone(args));
  return await holdSteamLinkReply(links,'Pick');
 }
 if(cmd==='steam.links.config.edit'){
  if(!links)return {status:'unavailable'};
  links.edits.push(structuredClone(args));
  const reply=await holdSteamLinkReply(links,'Edit');
  const power=uiPowerFixture.state as typeof uiPowerFixture.state&{suspendSerial?:number;observedNotificationSequence?:number};
  if(!power.hardwareWritesAllowed||JSON.stringify(args.powerScope)!==JSON.stringify([power.generation,power.suspendSerial,power.observedNotificationSequence]))return {status:'unavailable'};
  if(reply==='persist')return applySteamLinkMemoryEdit(links,args);
  if(reply==='conflict'||reply==='unavailable'||reply==='unconfirmed')return {status:reply};
  throw Error(`Unexpected Steam link fixture reply: ${reply}`);
 }
 if(linkedLaunch){
  const p=String(args.path??'');
  if(cmd==='fs.readDir'&&p.endsWith('\\YeManSteam'))return [{name:'custom-steam.txt',isFile:true}];
  if(cmd==='fs.readTextFile'&&p.endsWith('\\YeManSteam\\custom-steam.txt'))return linkedLaunch.exe+'\r\n';
  if(cmd==='shell.execute'||cmd==='steam.ui.launch'){
   linkedLaunch.calls.push({cmd,...structuredClone(args)});
   if(linkedLaunch.release)throw Error('Overlapping link dispatch');
   return new Promise(resolve=>{linkedLaunch.release=(result:any)=>{delete linkedLaunch.release;resolve(result);};});
  }
 }
 if(cmd.startsWith('controller.axisCalibration.') && fixture()?.calibrationFeedback) {
  return calibrationFeedbackCommand(fixture().calibrationFeedback,cmd,args,emitNativeEvent);
 }
 const ccd=fixture()?.ccdFeedback;
 if(ccd&&cmd==='cpu.topology')return {supported:true,available:true,singleGroupRepresentable:true,performanceSupported:true,multiCcdConfirmed:true,coreArchitectureDetected:true,heterogeneous:false,l3Domains:2,logical:8,physicalCores:4,ccdMasks:['0xf','0xf0'],domains:[{index:1,mask:'0xf',logical:4},{index:2,mask:'0xf0',logical:4}],operation:'process_affinity',effectScope:'fixture',mechanism:'SetProcessAffinityMask',topologySource:'fixture',lease:{owner:'fixture',mode:ccd.mode,generation:ccd.writes.length,active:ccd.mode!==0}};
 if(ccd&&cmd==='cpu.setCcdMode'){
  ccd.writes.push(args.mode);
  if(ccd.hold)await new Promise<void>(resolve=>{ccd.release=resolve;});
  const state=ccd.reply;
  if(state==='reject')return {ok:false,error:'fixture CCD rejection'};
  ccd.mode=args.mode;
  return {ok:true,mode:ccd.receiptMode??args.mode,requestId:'fixture-'+ccd.writes.length,generation:ccd.writes.length,operation:'process_affinity',effectScope:'fixture',mechanism:'SetProcessAffinityMask',physicalCcdPowerOff:false,targetMask:['0xff','0xf','0xf0'][args.mode],accepted:true,applicationState:state,applied:state==='applied',affected:{attempted:1,verified:state==='applied'?1:0,openFailed:0,setFailed:0,verifyFailed:0}};
 }
 if(gyroCommandFixture.armed&&Object.hasOwn(gyroCommandFixture.responses,cmd)){
  gyroCommandFixture.calls.push(cmd);
  const response=structuredClone(gyroCommandFixture.responses[cmd]);
  if(gyroCommandFixture.holdNext){
   gyroCommandFixture.holdNext=false;
   await new Promise<void>(resolve=>{gyroCommandFixture.release=()=>{gyroCommandFixture.release=null;resolve();};});
  }
  return response;
 }
 if(cmd==='customTouch.get')return customTouchRead();
 if(cmd==='customTouch.set'){
  if(customTouchMemory.failNext){customTouchMemory.failNext=false;return {...customTouchRead(),ok:false,settingsSaved:false,reason:'settings-write-failed'};}
  if(customTouchMemory.editing||!validCustomTouch(args.config)||JSON.stringify(args.expected)!==JSON.stringify(customTouchMemory.config))return {...customTouchRead(),ok:false,reason:'custom-touch-settings-conflict'};
  const commit:CommitCustomTouch=(result,publish=true)=>{
   customTouchMemory.config=structuredClone(args.config);customTouchMemory.writes.push(structuredClone(args.config));const value={...customTouchRead(),...result,settingsSaved:true};if(publish)emitNativeEvent('customTouch.updated',value);return value;
  };
  const nextSet=customTouchMemory.nextSet;customTouchMemory.nextSet=undefined;
  return nextSet?nextSet(commit):commit();
 }
 if(cmd==='customTouch.edit'){
  customTouchMemory.editRequests.push(structuredClone(args));
  if(customTouchMemory.failEdit)return {...customTouchRead(),ok:false,reason:'custom-touch-editor-unavailable'};
  customTouchMemory.editing=args.action==='begin';const value=customTouchRead();emitNativeEvent('customTouch.updated',value);return value;
 }
 if(cmd==='lossless.watch')return true;
 if(cmd==='lossless.detect')return {known:true,running:losslessSeed&&losslessMemory.running,readable:false,pid:losslessMemory.running?731:0,processCreated:losslessMemory.stamp,path:losslessExe,button:'',status:'',reason:'UIA unavailable',configRevision:0};
 if(losslessSeed){
  if(cmd==='lossless.ensureRunning'){const started=!losslessMemory.running;if(started){losslessMemory.running=true;losslessMemory.launches++;}return {ok:true,pid:731,processCreated:losslessMemory.stamp,path:losslessExe,started,reused:!started,reason:'',win32Error:0};}
  if(cmd==='lossless.ensureScaling'){
   const reply=losslessMemory.nextScalingReply;losslessMemory.nextScalingReply=null;
   return reply?reply():{ok:false,enabled:null,invoked:false,pending:false,cancelled:false,reason:'no-focus-automation-unavailable'};
  }
  if(cmd==='fs.losslessSettingsWriteCurrent')return {ticket:losslessMemory.writeTicket,state:losslessMemory.writeState,remainingMs:0};
  if(cmd==='fs.losslessSettingsWriteTicket'){
   if(losslessMemory.writeState==='reserved'||!Array.isArray(args.powerScope)||args.powerScope.length!==3)return 0;
   losslessMemory.writeState='reserved';return ++losslessMemory.writeTicket;
  }
  if(cmd==='fs.losslessSettingsWriteStatus'){
   const same=args.ticket===losslessMemory.writeTicket;
   if(same&&losslessMemory.writeState==='reserved')losslessMemory.writeState='retired';
   return {ticket:args.ticket,state:same?losslessMemory.writeState:'unknown'};
  }

  if(cmd==='fs.exists'&&(args.path===losslessExe||String(args.path).startsWith('Q:\\LsMemory')))return args.path===losslessExe||files.has(args.path);
  if(cmd==='fs.readTextFile'&&String(args.path).startsWith('Q:\\LsMemory'))return files.get(args.path)||'';
  if(cmd==='fs.readTextRange'&&String(args.path).startsWith('Q:\\LsMemory')){
   const content=files.get(args.path);if(content===undefined)throw Error('LOSSLESS_MEMORY_FILE_NOT_FOUND');
   if(args.offset!==0||!Number.isSafeInteger(args.maxBytes)||args.maxBytes<=0)throw Error('LOSSLESS_MEMORY_INVALID_RANGE');
   const bytes=new TextEncoder().encode(content);return {content:new TextDecoder().decode(bytes.subarray(0,args.maxBytes)),offset:0,size:bytes.byteLength};
  }
  if(cmd==='fs.writeTextFileAtomic'&&String(args.path).startsWith('Q:\\LsMemory')){
   if(args.losslessSettingsWriteTicket!==losslessMemory.writeTicket||losslessMemory.writeState!=='reserved')throw Error('LS_WRITE_NOT_RESERVED');
   if(losslessMemory.rejectNextWrite||args.path===losslessFile&&losslessMemory.running){
    losslessMemory.rejectNextWrite=false;losslessMemory.writeState='failed';throw Error('LS_CONFIG_WRITE_REJECTED');
   }
   losslessMemory.writes.push(args.path);files.set(args.path,args.content);losslessMemory.writeState='committed';return true;
  }
  if(cmd==='proc.findExact'&&args.path===losslessExe)return {found:losslessMemory.running,pid:losslessMemory.running?731:0};
  if(cmd==='process.identity'&&args.pid===731)return {valid:losslessMemory.running,pid:731,processCreated:losslessMemory.stamp,path:losslessExe};
  if(cmd==='shell.execute'&&args.program==='cmd'&&args.args?.includes(losslessExe)){losslessMemory.running=true;losslessMemory.launches++;return true;}
  if(cmd==='game.losslessReturnTarget'){losslessMemory.focus.push(structuredClone(args));return {ok:true};}
  if(cmd==='env.get'&&args.name==='LOCALAPPDATA'){losslessMemory.pathReads++;return 'Q:\\LsMemory';}
  if(cmd==='shell.run'&&args.args?.includes('Write-Output $env:LOCALAPPDATA')){
   losslessMemory.legacyPathQueries++;
   throw Error('UNEXPECTED_LOSSLESS_PATH_POWERSHELL');
  }
  if(cmd==='shell.run'&&args.args?.includes('-EncodedCommand')){
   const script=new TextDecoder('utf-16le').decode(Uint8Array.from(atob(args.args.at(-1)),c=>c.charCodeAt(0)));
   if(script.includes('UIAutomationClient'))return {exitCode:1,stdout:'',stderr:'Xbox fullscreen UIAutomation unavailable'};
   if(script.includes('YMCC_LOSSLESS_CLOSE')){losslessMemory.running=false;losslessMemory.closes++;return {exitCode:0,stdout:'',stderr:''};}
   throw Error('UNEXPECTED_LOSSLESS_TEST_SHELL');
  }
 }

 if(cmd==='power.lifecycle'){
  const port=uiPowerFixture;port.calls++;if(port.failNext){port.failNext=false;throw Error('memory native power read failed');}
  const value=structuredClone(port.state);if(port.holdNext){port.holdNext=false;return await new Promise(resolve=>port.pending.push({value,resolve}));}return value;
 }
 if(uvActions&&cmd==='app.powerControlDir')return 'Q:\\UndervoltFixture\\PowerControl';
 if(uvActions&&(cmd.startsWith('cpu.undervolt.')||(cmd==='shell.run'&&args.args?.[0]==='uv'))){
  const u=uvActions,t=u.trial,key=cmd==='shell.run'?`uv.${args.args[1]}`:cmd.split('.').at(-1)!;
  u.calls.push({cmd:key,args:structuredClone(args)});
  const mode=u.hold===key?await new Promise<string>(resolve=>{u.hold='';u.release=value=>{u.release=null;resolve(value);};}):'';
  if(mode==='transport')throw Error('fixture transport rejected');
  if(mode==='reject')return {ok:false,error:'trial_superseded'};
  if(key==='uv.probe')return {exitCode:0,stdout:JSON.stringify(u.probe),stderr:''};
  if(key==='uv.set')return {exitCode:0,stdout:JSON.stringify({vendor:'amd',unit:'co_step',operation:'static_offset',ok:true,accepted:true,
   requested:{value:Number(args.args[2])+(mode==='wrong'?-1:0),scope:'amd_all_core',planes:[]},applicationState:'unknown',applied:null,readback:false,observed:null}),stderr:''};
  if(key==='state')return structuredClone(t);
  if(key==='begin'){
   if(JSON.stringify(args.powerScope)!==JSON.stringify([uiPowerFixture.state.generation,
    (uiPowerFixture.state as any).suspendSerial,(uiPowerFixture.state as any).observedNotificationSequence]))return {ok:false,error:'trial_superseded'};
   Object.assign(t,{token:t.token+1,stage:'applying',pending:false,remaining:0,candidate:null,error:''});
  }
  else if(args.token!==t.token)return {ok:false,error:'trial_superseded'};
  else if(key==='arm'){
   if(mode==='wrong-token')return {...t,token:t.token+1,stage:'pending',pending:true,remaining:30,candidate:args.preference};
   if(mode==='wrong-candidate')return {...t,stage:'pending',pending:true,remaining:30,candidate:{...args.preference,value:-5}};
   if(mode==='failed')Object.assign(t,{stage:'failed',error:'timer_start_failed'});
   else Object.assign(t,{stage:'pending',pending:true,remaining:30,candidate:structuredClone(args.preference)});
  }else if(key==='cancel'){
   if(mode==='wrong-token')return {...t,stage:'cancelled',pending:false,remaining:0,candidate:null,token:t.token+2};
   Object.assign(t,{token:t.token+1,stage:'cancelled',pending:false,remaining:0,candidate:null});
  }else throw Error('Unscripted undervolt memory operation: '+key);
  if((key==='arm'||key==='cancel')&&mode!=='reply-only')emitNativeEvent('cpu.undervolt.state',structuredClone(t));
  return structuredClone(t);
 }
 if(deviceActions&&(cmd.startsWith('battery.charge.')||cmd.startsWith('gpu.dedicatedMemory.'))){
  deviceActions.calls.push({cmd,args:structuredClone(args)});
  if(deviceActions.hold===cmd){
   deviceActions.hold='';
   return await new Promise((resolve,reject)=>{deviceActions.release=reply=>{
    deviceActions.release=null;
    if(typeof reply==='string')reject(new Error(reply));else resolve(reply);
   };});
  }
  if(cmd==='gpu.dedicatedMemory.get')return structuredClone(deviceActions.gpu);
  if(cmd==='gpu.dedicatedMemory.set'||cmd==='battery.charge.release')throw Error('Unscripted device mutation: '+cmd);
 }
 if(cmd.startsWith('battery.charge.')){
  const b=batteryChargeFixture;b.calls.push({cmd,args:structuredClone(args)});
  if(cmd==='battery.charge.get'||cmd==='battery.charge.refresh')return structuredClone(b.state);
  if(cmd==='battery.charge.set'){
   if(!b.state.supported||args.fence!==b.state.fence||!b.state.choices.includes(args.target))throw Error('Invalid charging memory request');
   Object.assign(b.state,{currentLimit:args.target,requestedLimit:args.target,managed:true,fence:(++b.revision).toString(16).padStart(64,'0')});
   return structuredClone(b.state);
  }
  throw Error('Unexpected charging memory operation '+cmd);
 }
 if(cmd==='app.updateState')return {phase:'idle',downloadActive:false};
 const updateActions=fixture()?.updateActionsFeedback;
 if(updateActions&&cmd==='app.maintenanceAvailable')return true;
 if(updateActions&&['app.checkUpdate','app.clearUpdateCache','app.installUpdate','app.openUninstall','shell.open'].includes(cmd)){
  updateActions.calls.push({cmd,args:structuredClone(args)});
  return await new Promise((resolve,reject)=>{
   if(updateActions.pending[cmd])throw Error('Duplicate updater fixture request');
   updateActions.pending[cmd]=(reply:unknown)=>{
    delete updateActions.pending[cmd];
    if(typeof reply==='string')reject(Error(reply));else resolve(reply);
   };
  });
 }
 if(cmd==='app.retireUpdateDownload')return {retired:true,active:false,activeOperation:'',background:false};
 if(cmd==='app.clearUpdateCache'){
  updateCacheFixture.clears++;
  if(updateCacheFixture.hold)await new Promise<void>(resolve=>updateCacheFixture.release=resolve);
  return {...updateCacheFixture.next};
 }
 (window as any).__previewCalls??=[];(window as any).__previewCalls.push({cmd,args});
 const handoff=fixture()?.shellHandoffFeedback;
 if(handoff&&(cmd==='window.touchTaskViewButton'||cmd==='shell.taskView'||cmd==='window.minimize'||cmd==='shell.returnDesktop')){
  const kind=cmd==='window.touchTaskViewButton'&&args.prepareTouch?'prepare':cmd;
  handoff.calls.push({kind,args:structuredClone(args)});
  if(kind==='prepare')return {touchTicket:handoff.calls.length,requestedAtUnixMs:args.requestedAtUnixMs};
  if(handoff.release)throw Error('Overlapping shell handoff request');
  return new Promise((resolve,reject)=>{handoff.release=(reply:unknown)=>{
   delete handoff.release;
   if(typeof reply==='string')reject(Error(reply));else resolve(reply);
  };});
 }
 if(cmd==='shell.returnDesktop'){
  const f=fixture();f.desktopRequests=(f.desktopRequests??0)+1;
  if(f.desktopHold)await new Promise<void>(resolve=>f.releaseDesktop=resolve);
  if(f.desktopThrow)throw new Error('IPC command timed out: shell.returnDesktop');
  return f.desktopAccepted!==false;
 }
 if(cmd==='screenTouchpads.get')return readScreenTouchpadMemory(args.persona);
 if(cmd==='screenTouchpads.set'){
  if(screenTouchpadMemory.holdNext){screenTouchpadMemory.holdNext=false;await new Promise<void>(resolve=>screenTouchpadMemory.release=resolve);}
  if(screenTouchpadMemory.failNext){screenTouchpadMemory.failNext=false;return {...readScreenTouchpadMemory(args.persona),ok:false,settingsSaved:false,reason:'settings-write-failed'};}
  if(!['disabled','steamdeck','dualsense-edge','elite'].includes(args.persona)||!validateScreenTouchpadPatch(args.config))throw Error('Invalid screen touchpad memory request');
  readScreenTouchpadMemory(args.persona);Object.assign(screenTouchpadProfiles[args.persona],structuredClone(args.config));
  if(args.config.layout!==undefined)screenTouchpadProfiles[args.persona].enabled=args.config.layout!=='off';
  screenTouchpadMemory.writes.push(structuredClone(args));
  const value={...readScreenTouchpadMemory(args.persona),settingsSaved:true};emitNativeEvent('screenTouchpads.updated',value);return value;
 }

 if(cmd==='window.controllerEditorWidth'&&nativeWidthSeed){
  const owner=String(args.owner||''),enabled=args.enabled===true;
  const ok=!!owner&&(enabled?(!editorWidthFixture.owner||editorWidthFixture.owner===owner):editorWidthFixture.owner===owner);
  if(ok)editorWidthFixture.owner=enabled?owner:'';
  editorWidthFixture.events.push({owner,enabled,ok});
  const receipt={ok,active:!!editorWidthFixture.owner,width:editorWidthFixture.owner?1160:580,baseWidth:580,maxWidth:1160};
  if(ok&&enabled&&!editorWidthFixture.holdConsumed&&((widthHoldSeed==='monitor'&&owner.startsWith('monitor-editor-'))||(widthHoldSeed==='parent'&&owner.startsWith('radial-editor-'))||(widthHoldSeed==='recorder'&&owner.startsWith('controller-editor-')))){
   editorWidthFixture.holdConsumed=true;editorWidthFixture.waiting=true;
   await new Promise<void>(resolve=>{heldWidthReply=()=>{editorWidthFixture.waiting=false;resolve();};});
  }
  return receipt;
 }
 // A bounded slow-save fixture exercises real Vue busy/disabled focus loss.
 if(cmd==='settings.write'&&fixture()?.scrollSaveDelay)await new Promise(resolve=>setTimeout(resolve,fixture().scrollSaveDelay));
 if(cmd==='radial.testing.configure'){
  const power=uiPowerFixture.state, cleanup=args.enabled===false&&Object.keys(args).length===1;
  if(typeof args.enabled!=='boolean'||!cleanup&&(Object.keys(args).length!==3||!Array.isArray(args.powerScope)||args.powerScope.length!==3))throw Error('Invalid testing contract');
  if(!cleanup&&(power.known!==true||power.phase!=='ready'||power.hardwareWritesAllowed!==true||power.notificationPending===true||
    args.powerPublicationRevision!==power.publicationRevision||args.powerScope.join(':')!==[power.generation,power.suspendSerial,power.observedNotificationSequence].join(':')))
    return {ok:false,reason:'radial-power-transition'};
  const prefs=fixture()?.diagnosticPreferences;
  if(prefs?.radialReply==='reject')return {ok:false,enabled:false,reason:'fixture-radial-denied'};
  if(prefs?.radialReply==='mismatch')return {ok:true,enabled:!args.enabled,available:true};
  fixture().radialTestingEnabled=args.enabled;return {ok:true,enabled:args.enabled,available:args.enabled};
 }
 if(cmd==='radial.configure')return {ok:!!fixture().radialTestingEnabled,enabled:!!fixture().radialTestingEnabled&&args.enabled};
 if(cmd==='radial.status')return fixture()?.radialSourceStatus||{fullScreenInstalled:true,rawRegistered:true,rawObservedDevices:0,rawState:'registered-awaiting-touch-report'};
 if(cmd==='radial.request')return fixture().radialRequestRefused?{ok:false,reason:'轮盘呼出被拒绝'}:{ok:true};
 if(cmd==='window.gestureSummonStatus')return {enabled:true,available:true};
 if(cmd==='logs.domainGetEnabled')return {gyro:!!fixture().loggingEnabled,virtual:!!fixture().loggingEnabled};
 if(cmd==='logs.domainSetEnabled'){
  await holdSettingsFeedback();
  if(settingsFeedback?.logGateReply==='fail')return {ok:false,reason:'fixture-log-gate-denied'};
  if(settingsFeedback?.logGateReply!=='mismatch')fixture().loggingEnabled=args.enabled;
  const enabled=!!fixture().loggingEnabled;
  return {ok:true,gyro:enabled,virtual:enabled};
 }
 if(cmd==='logs.deleteCurrent'){
  const before=!!fixture().loggingEnabled;fixture().logTrace=['capture','pause','ack'];fixture().loggingEnabled=false;
  if(settingsFeedback){settingsFeedback.deleteCalls++;await holdSettingsFeedback();}
  else await new Promise(resolve=>setTimeout(resolve,160));
  const restored=settingsFeedback?.deleteReply!=='restore-fail';
  fixture().logTrace.push('clear','restore');fixture().loggingEnabled=restored&&before;
  if(settingsFeedback?.deleteReply==='malformed')return {ok:true};
  return {protocol:'ymcc.current-diagnostic-logs.v4',ok:restored,busy:false,captured:true,pauseAcknowledged:true,deleteAttempted:true,restored,originalGates:{gyro:before,virtual:before},restoredGates:{gyro:restored&&before,virtual:restored&&before},files:fixture().currentLogFiles.map(name=>({name,state:'deleted',error:''})),pauseError:'',deleteError:'',restoreError:restored?'':'fixture-restore-unconfirmed'};
 }
 if(cmd==='logs.exportAll'){
  if(settingsFeedback){settingsFeedback.exportCalls++;await holdSettingsFeedback();}
  if(settingsFeedback?.exportReply==='unverified')return {ok:false,reason:'promoted-archive-unreadable',unverifiedPath:'G:/YMCC-H5-Memory/Logs.zip'};
  if(settingsFeedback?.exportReply==='empty')return {ok:false,reason:'fixture-no-data'};
  if(settingsFeedback?.exportReply==='reject')throw new Error('fixture-export-denied');
  return {ok:true,path:settingsFeedback?.exportReply==='no-path'?' ':'G:/YMCC-H5-Memory/Logs.zip',count:16};
 }
 if(settingsFeedback&&cmd==='updateAccel.get')return {exists:true,known:true,running:settingsFeedback.running};
 if(settingsFeedback&&cmd==='updateAccel.set'){
  settingsFeedback.accelWrites++;
  await holdSettingsFeedback();
  const mode=settingsFeedback.accelReply;
  if(mode!=='mismatch')settingsFeedback.running=!settingsFeedback.running;
  return {ok:mode!=='fail',exists:true,known:mode!=='unknown',running:settingsFeedback.running};
 }
 if(cmd==='background.get'){
  const state=fixture().backgroundState||{enabled:false,url:''};
  return args?.withSelector?{...state,selector:state.selector||'memory-background-initial'}:state;
 }
 if(cmd==='dialog.openFile'&&fixture().backgroundSelectionFeedback){
  const memory=fixture().backgroundSelectionFeedback;
  memory.picks++;
  return new Promise(resolve=>{memory.releasePick=(value:string|null)=>{delete memory.releasePick;resolve(value);};});
 }
 if(cmd==='dialog.openFile'&&fixture().monitorUnderlayPicker){
  fixture().monitorUnderlayPicker.opens++;
  return fixture().monitorUnderlayPicker.png?'C:/fixture/monitor.png':null;
 }
 if(cmd==='shell.run'&&fixture().monitorUnderlayPicker?.png&&args.program==='powershell.exe'&&args.args?.includes('-EncodedCommand')){
  const png=fixture().monitorUnderlayPicker.png;
  return {exitCode:0,stdout:`${atob(png).length}|1|${png}`,stderr:''};
 }
 if(cmd==='dialog.openFile'&&fixture()?.gameRulesFeedback?.allowEdits){
  const rules=fixture().gameRulesFeedback;
  rules.picks++;
  return new Promise(resolve=>{rules.releasePick=(value:string|null)=>{delete rules.releasePick;resolve(value);};});
 }
 if(cmd==='dialog.openFile'&&fixture().launchMenuFeedback?.picker){
  const picker=fixture().launchMenuFeedback.picker;
  picker.calls++;
  return new Promise<string|null>(resolve=>{picker.release=(path:string|null)=>{delete picker.release;resolve(path);};});
 }
 if(cmd==='dialog.openFile')return fixture().selectedBackground||null;
 if(cmd==='keyboard.open'&&fixture().mouseKeyboardFeedback){
  const state=fixture().mouseKeyboardFeedback;
  state.calls++;
  return new Promise(resolve=>{state.release=(launched:boolean)=>{delete state.release;resolve(launched);};});
 }
 const transport=fixture().musicTransport;
 if(transport&&cmd==='dialog.openFolder'){
  transport.picks++;
  return new Promise(resolve=>{transport.finishPick=resolve;});
 }
 if(transport&&cmd==='music.setFolder'){
  transport.writes.push(args.folder);
  const reply=await new Promise<string>(resolve=>{transport.finishWrite=resolve;});
  if(reply==='reject')throw Error('fixture music write rejected');
  return {enabled:true,folder:reply==='mismatch'?'C:/fixture/wrong-folder':args.folder,
   baseUrl:'https://music-assets.invalid/',reloadRecommended:false,volume:0.8,mode:'sequential'};
 }
 if(transport&&cmd==='fs.readDir'&&args.path.startsWith('C:/fixture/transport'))
  return transport.tracks.map((name:string)=>({name,isFile:true}));
 if(cmd==='dialog.openFolder'&&fixture().musicFeedback)return fixture().musicFeedback.directory??'C:/fixture/music';
 if(cmd==='music.setFolder'&&fixture().musicFeedback)return {enabled:true,folder:args.folder,baseUrl:'https://music-assets.invalid/',reloadRecommended:false,volume:0.8,mode:'sequential'};
 if(cmd==='music.setVolume'&&fixture().musicFeedback){
  const m=fixture().musicFeedback;
  const reply=m.volumeReply;
  m.volumeWrites?.push(args.volume);
  if(m.holdVolume) await new Promise<void>(resolve=>{m.releaseVolume=resolve;});
  if(reply==='denied')throw Error('Fixture rejected music volume');
  return {volume:reply==='mismatch'?0.8:args.volume};
 }
 if(cmd==='music.setMode'&&fixture().musicFeedback){
  const m=fixture().musicFeedback,reply=m.reply;
  m.calls.push(args.mode);
  await new Promise<void>(resolve=>{m.release=resolve;});
  m.release=null;
  if(reply==='denied')throw Error('Fixture rejected music mode write');
  if(reply==='mismatch')return {mode:m.saved};
  m.saved=args.mode;
  return {mode:m.saved};
 }
 if((cmd==='background.install'||cmd==='background.clear')&&fixture().backgroundSelectionFeedback){
  const f=fixture(), memory=f.backgroundSelectionFeedback;
  memory.writes.push({cmd,...structuredClone(args)});
  const result=await new Promise(resolve=>{memory.releaseWrite=(answer:string)=>{delete memory.releaseWrite;resolve(answer);};});
  if(args.expectedSelector!==f.backgroundState.selector)throw Error('BACKGROUND_SELECTION_CONFLICT');
  if(result==='malformed')return {enabled:cmd==='background.install',url:''};
  const selector='selection-'+memory.writes.length;
  f.backgroundState=cmd==='background.clear'?{enabled:false,url:'',selector}:{enabled:true,kind:'image',file:'verified.png',url:memory.url,selector};
  return structuredClone(f.backgroundState);
 }
 if(cmd==='background.install'||cmd==='background.clear'){
  const f=fixture();
  if(args?.expectedSelector&&args.expectedSelector!==(f.backgroundState?.selector||'memory-background-initial'))throw Error('BACKGROUND_SELECTION_CONFLICT');
  const state=cmd==='background.install'?{enabled:true,kind:'image',file:args.source,url:'',...f.selectedBackgroundState}:{enabled:false,url:''};
  f.backgroundSelectionSerial=(f.backgroundSelectionSerial||0)+1;
  return f.backgroundState={...state,selector:'memory-background-'+f.backgroundSelectionSerial};
 }
 if(cmd==='settings.location')return {directory:'G:\\YMCC-H5-Memory',file:'G:\\YMCC-H5-Memory\\yeman-settings.json',backup:'G:\\YMCC-H5-Memory\\yeman-settings.json.bak'};
 if(cmd==='settings.read'){
  const retry=fixture()?.launchMenuFeedback?.retry;
  if(retry?.armed&&args.path===retry.path){
   retry.armed=false;retry.reads++;
   const valid=await new Promise<boolean>(resolve=>{retry.release=(valid:boolean)=>{delete retry.release;resolve(valid);};});
   if(!valid)throw Error('Quick-app settings read rejected');
  }
  const read=fixture()?.shortcutCard?.read;
  if(shortcutSeed&&args.path===shortcutSettingsPath&&read){
   read.calls++;
   if(read.mode==='fail')throw Error('Settings fixture read failed');
   if(read.mode==='hold'){
    read.mode='normal';await new Promise(resolve=>{read.release=resolve;});delete read.release;
   }
  }
  const f=fixture()?.lightingTuning;
  if(f&&!f.editDisk){
   f.editDisk=(patch:any)=>{
    const document=JSON.parse(files.get(args.path)!);
    const feedback=(document.gamepad??={}).feedback??={};
    Object.assign(feedback.lighting??={},patch);
    files.set(args.path,JSON.stringify(document));stamp++;
   };
  }
  return {stamp:String(stamp),unchanged:false,content:files.get(args.path)||JSON.stringify({input:{buttonMapping:{rules:{schemaVersion:2,shortcutRules:fixture().navigationShortcuts||[]}},outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true}},rtss:{monitorOutput:{enabled:true,output:'ymcc'}}})};
 }
 if(cmd==='settings.fanBoot.write'){
  const test=fixture()?.fanBootPreference;
  if(!test)throw Error('Unexpected fan boot preference write');
  test.requests.push({...args});
  const outcome=test.hold ? await new Promise<string>(resolve=>{
   test.hold=false;test.release=(value:string)=>{delete test.release;resolve(value);};
  }) : 'accept';
  const current=JSON.parse(files.get(shortcutSettingsPath)||'{}');
  const section=current.startupDesired??={};
  if(outcome==='mismatch')return {status:'changed',enabled:!args.enabled};
  if(outcome==='peer'){
   section.fanControl=args.enabled;files.set(shortcutSettingsPath,JSON.stringify(current));stamp++;
  }
  if((section.fanControl??false)!==args.expected)return {status:'conflict',enabled:section.fanControl};
  section.fanControl=args.enabled;
  files.set(shortcutSettingsPath,JSON.stringify(current));stamp++;test.commits++;
  return {status:'changed',enabled:args.enabled};
 }
 if(cmd==='settings.keyFeedback.write'){
  if(!settingsFeedback)throw Error('Unexpected key feedback write');
  settingsFeedback.policyRequests.push(args.channel);
  const document=JSON.parse(files.get(shortcutSettingsPath)||'{}'),ui=document.ui??={};
  const stored=ui.keyFeedback??={};
  if(settingsFeedback.latePolicyDelta){
   Object.assign(stored,settingsFeedback.latePolicyDelta);settingsFeedback.latePolicyDelta=null;
   files.set(shortcutSettingsPath,JSON.stringify(document));stamp++;
  }
  const {sound=true,volume=100,soundIntensity=1,vibration=false,intensity=1}=stored;
  const policy={sound,volume,soundIntensity,vibration,intensity};
  const isSound=args.channel==='sound',channel=isSound?'sound':'vibration',tier=isSound?'soundIntensity':'intensity';
  if(policy[channel]!==args.expected[channel]||policy[tier]!==args.expected[tier]||(isSound&&volume!==args.expected.volume))
   return {status:'conflict',policy};
  if(settingsFeedback.policyReply==='mismatch')return {status:'changed',policy};
  const next={...policy,[channel]:args.level>=0};
  if(args.level>=0){next[tier]=args.level;if(isSound&&volume===0)next.volume=100;}
  const keys=(Object.keys(policy) as (keyof typeof policy)[]).filter(key=>next[key]!==policy[key]).sort();
  if(!keys.length)return {status:'unchanged',policy};
  settingsFeedback.policyFields.push(keys);
  for(const key of keys)stored[key]=next[key];
  files.set(shortcutSettingsPath,JSON.stringify(document));stamp++;
  return {status:'changed',policy:next};
 }
 if(cmd==='settings.wallpaperPosition.write'){
  const test=fixture()?.wallpaperPositionFeedback;
  if(!test)throw Error('Unexpected wallpaper position write');
  const {expected,position}=args,reply=test.reply;
  test.writes.push([position.x,position.y]);
  await holdSettingsFeedback();
  const document=JSON.parse(files.get(shortcutSettingsPath)||'{}'),ui=document.ui??={};
  const save=(value:{x:number;y:number})=>{
   ui.backgroundPositionX=value.x;ui.backgroundPositionY=value.y;
   files.set(shortcutSettingsPath,JSON.stringify(document));stamp++;
  };
  if(reply==='fail')return {status:'write-failed'};
  if(reply==='mismatch')return {status:'changed',position:{x:expected.x,y:position.y}};
  if(reply==='peer')save(position);
  const live={x:ui.backgroundPositionX??50,y:ui.backgroundPositionY??50};
  if(live.x!==expected.x||live.y!==expected.y)return {status:'conflict',position:live};
  save(position);
  return {status:'changed',position};
 }
 if(cmd==='settings.wallpaperTuning.write'){
  const tuning=fixture()?.appearanceTuning;
  if(!tuning)throw Error('Unexpected wallpaper tuning write');
  const opacity=args.channel==='opacity',key=opacity?'backgroundOpacity':'backgroundBlur',factor=opacity?100:1;
  tuning.writes.push(opacity?{opacity:args.value/100}:{blur:args.value});
  if(tuning.hold){
   tuning.hold=false;
   const reply=await new Promise<string>(resolve=>{tuning.release=(reply:string)=>{tuning.release=null;resolve(reply);};});
   if(reply==='reject')return {status:'write-failed'};
   if(reply==='mismatch')return {status:'changed',value:args.expected};
  }
  const document=JSON.parse(files.get(shortcutSettingsPath)||'{}'),ui=document.ui??={};
  const live=Math.round((ui[key]??(opacity?0.64:0))*factor);
  if(live!==args.expected)return {status:'conflict',value:live};
  ui[key]=args.value/factor;
  files.set(shortcutSettingsPath,JSON.stringify(document));stamp++;
  return {status:'changed',value:args.value};
 }
 if(cmd==='settings.write'||cmd==='settings.controllerLighting.write'){
  const ownership=fixture()?.controllerOwnershipFeedback;
  if(ownership&&cmd==='settings.write'&&args.path===shortcutSettingsPath&&args.expectedInputRevision!==undefined){
   const submitted=JSON.parse(args.content), baseline=args.baseline.input.ownership;
   const fields=Object.keys(submitted.input.ownership).filter(key=>submitted.input.ownership[key]!==baseline[key]);
   ownership.attempts.push(fields);
   ownership.permits?.push([args.powerScope, args.powerPublicationRevision]);
   const reply=ownership.hold?await new Promise<any>(resolve=>{
    ownership.hold=false;
    ownership.commitBeforeReceipt=()=>{
     if(JSON.parse(files.get(args.path)!).input.revision!==args.expectedInputRevision)throw new Error('Unexpected fixture conflict');
     files.set(args.path,args.content);stamp++;ownership.commits++;ownership.document=structuredClone(submitted);
     ownership.committedBeforeReceipt=true;
    };
    ownership.release=(result:any)=>{delete ownership.release;delete ownership.commitBeforeReceipt;resolve(result);};
   }):null;
   if(ownership.committedBeforeReceipt)return {ok:true,content:JSON.stringify(ownership.document)};
   const current=JSON.parse(files.get(args.path)!);
   if(reply?.peer){
    Object.assign(current.input.ownership,reply.peer);current.input.revision++;
    files.set(args.path,JSON.stringify(current));stamp++;
   }
   if(reply?.reject)return {ok:false,content:''};
   if(args.expectedInputRevision!==current.input.revision)return {ok:false,reason:'revision-conflict',content:JSON.stringify(current)};
   files.set(args.path,args.content);stamp++;ownership.commits++;ownership.document=structuredClone(submitted);
   return {ok:true,content:args.content};
  }
  const retry=fixture()?.launchMenuFeedback?.retry;
  if(retry&&args.path===retry.path)retry.generalWrites++;
  const lighting=fixture()?.lightingTuning;
  if(lighting){
   const proposed=JSON.parse(args.content).gamepad?.feedback?.lighting;
   const previous=args.baseline?.gamepad?.feedback?.lighting;
   const keys=Object.keys(proposed||{}).filter(key=>proposed[key]!==previous?.[key]);
   if(keys.length){
    const delta=Object.fromEntries(keys.map(key=>[key,proposed[key]]));
    lighting.writes.push(delta);
    const reply=lighting.hold ? await new Promise<string>(resolve=>{lighting.hold=false;lighting.release=(reply:string)=>{delete lighting.release;resolve(reply);};}) : 'accepted';
    if(reply==='reject')return {ok:false,content:''};
    if(cmd==='settings.controllerLighting.write'){
     const content=files.get(args.path)!;
     const current=JSON.parse(content).gamepad.feedback.lighting;
     const field=args.scope;
     if(current[field]!==previous[field]||current.ownership==='oem'||current.enabled!==true||
         (field==='speed'?current.mode!==previous.mode:current.off===true))
      return {ok:false,reason:'controller-lighting-conflict',content};
    }
    if(reply!=='mismatch')lighting.editDisk(delta);
    return {ok:true,content:files.get(args.path)};
   }
  }
  const prefs=fixture()?.diagnosticPreferences??fixture()?.appearancePreferences;
  if(prefs?.key){
   const key=prefs.key,value=JSON.parse(args.content).ui?.[key];
   if(typeof value==='boolean'&&value===prefs.expected&&
       (value!==args.baseline?.ui?.[key]||key==='radialTestingEnabled')){
    const reply=prefs.reply;
    prefs.writes.push({key,value});
    await new Promise<void>(resolve=>{prefs.release=()=>{prefs.release=null;resolve();};});
    if(reply==='reject')return {ok:false,content:''};
    if(reply==='mismatch')return {ok:true,content:files.get(args.path)||JSON.stringify(args.baseline)};
   }
  }
  const trainer=fixture()?.trainerFeedback;
  if(trainer?.writeReply){
   const value=JSON.parse(args.content).ui?.trainerAutoPrepare;
   if(typeof value==='boolean'&&value!==args.baseline?.ui?.trainerAutoPrepare){
    const reply=trainer.writeReply;trainer.writeReply=null;trainer.writes.push(value);
    await new Promise<void>(resolve=>{trainer.release=()=>{trainer.release=null;resolve();};});
    if(reply==='reject')return {ok:false,content:files.get(args.path)||JSON.stringify(args.baseline)};
   }
  }
  if(settingsFeedback){
   const submitted=JSON.parse(args.content);
   const placement=submitted.ui?.windowPlacement;
   const theme=submitted.ui?.theme;
   if(settingsFeedback.themeWrites&&theme!==args.baseline?.ui?.theme){
    settingsFeedback.themeWrites.push(theme);
    await holdSettingsFeedback();
    if(settingsFeedback.themeReply==='fail')return {ok:false,content:''};
    if(settingsFeedback.themeReply==='mismatch')return {ok:true,content:files.get(args.path)||JSON.stringify(args.baseline)};
   }
   if((placement==='left'||placement==='right')&&placement!==args.baseline?.ui?.windowPlacement){
    settingsFeedback.placementWrites.push(placement);
    await holdSettingsFeedback();
    if(settingsFeedback.placementReply==='fail')return {ok:false,content:''};
    if(settingsFeedback.placementReply==='mismatch')return {ok:true,content:files.get(args.path)||JSON.stringify(args.baseline)};
   }
  }
  if(shortcutFeedback&&fixture().shortcutRemoteDelete&&typeof args.expectedInputRevision==='number'){
   fixture().shortcutRemoteDelete=false;
   const current=JSON.parse(files.get(args.path)!);
   current.input.revision++;
   current.input.buttonMapping.rules.shortcutRules=[];
   const content=JSON.stringify(current);files.set(args.path,content);stamp++;
   return {ok:false,reason:'revision-conflict',content};
  }
  if(shortcutSeed&&fixture().shortcutCard?.cas==='conflict'&&typeof args.expectedInputRevision==='number'){
   fixture().shortcutCard.cas=null;
   const current=JSON.parse(files.get(args.path)!);current.input.revision++;
   const content=JSON.stringify(current);files.set(args.path,content);stamp++;
   return {ok:false,reason:'revision-conflict',content};
  }
  if(gyroPresetFixture.armed&&typeof args.expectedInputRevision==='number'){
   const next=JSON.parse(args.content),current=JSON.parse(files.get(args.path)||JSON.stringify(args.baseline));
   if(gyroPresetFixture.conflictNext){
    gyroPresetFixture.conflictNext=false;current.input.revision=args.expectedInputRevision+1;
    if(gyroPresetFixture.conflictSwitch)current.input.gyroMotion[gyroPresetFixture.conflictSwitch]=next.input.gyroMotion[gyroPresetFixture.conflictSwitch];
    files.set(args.path,JSON.stringify(current));stamp++;
    gyroPresetFixture.writes.push({kind:'conflict',expected:args.expectedInputRevision,actual:current.input.revision});
    return {ok:false,reason:'revision-conflict',content:JSON.stringify(current)};
   }
   const hold=async()=>{gyroPresetFixture.pending=true;await new Promise<void>(resolve=>gyroPresetFixture.releases.push(()=>{gyroPresetFixture.pending=false;resolve();}));};
   if(gyroPresetFixture.holdNext){gyroPresetFixture.holdNext=false;await hold();}
   files.set(args.path,args.content);stamp++;gyroPresetFixture.last=structuredClone(next);gyroPresetFixture.writes.push({kind:'committed',revision:next.input.revision,preset:next.input.gyroMotion?.preset,scope:args.powerScope,publication:args.powerPublicationRevision});
   if(gyroPresetFixture.holdAfterCommit){gyroPresetFixture.holdAfterCommit=false;await hold();}
   return {ok:true,content:args.content};
  }
  if(virtualStartFixture?.armed){
   const next=JSON.parse(args.content),current=virtualStartFixture.read();
   const reply=virtualStartFixture.beginReply(cmd,args);
   const target=next.input?.outputTarget,tuple=(value:any)=>JSON.stringify([value?.persona,value?.buttonMappingEnabled,value?.gyroEnabled]);
   const changed=tuple(target)!==tuple(current.input?.outputTarget);
   if(virtualStartFixture.rejectNextWrite||(changed&&virtualStartFixture.state.locked)){
    virtualStartFixture.rejectNextWrite=false;virtualStartFixture.rejected++;
    // An external blocker observed after an unlocked request must have a new
    // identity. Native cannot revive a completed request; keep an active id.
    if(!virtualStartFixture.state.locked)virtualStartFixture.state.requestId++;
    virtualStartFixture.produceState({locked:true,phase:'pending',remainingMs:30000,elapsedMs:0});
    reply.requestId=virtualStartFixture.state.requestId;
    return virtualStartFixture.finishReply(reply,{ok:false,reason:'virtual-start-protection-active',content:JSON.stringify(current),startProtection:{...virtualStartFixture.state}});
   }
   if(changed&&virtualStartFixture.failNextTargetCommit){
    virtualStartFixture.failNextTargetCommit=false;
    virtualStartFixture.accepted++;
    const replay=virtualStartFixture.nativeFailedCommit;
    virtualStartFixture.nativeFailedCommit=null;
    if(replay&&(replay.state.persona!==target.persona||replay.state.requestId!==virtualStartFixture.state.requestId+1))throw Error('Native failed commit does not match this click');
    // Native has an admission, but the settings guard did not commit. The
    // failure candidate is visible in a later feed, not in the write ACK.
    virtualStartFixture.produceState(replay?.state??{locked:true,phase:'verifying',requestId:virtualStartFixture.state.requestId+1,persona:target.persona,
     remainingMs:30000,elapsedMs:0,verificationPending:true,verificationRemainingMs:10000,candidateOutcome:'failure'});
    reply.requestId=virtualStartFixture.state.requestId;
    return virtualStartFixture.finishReply(reply,replay?.response??{ok:false,content:''});
   }
   files.set(args.path,args.content);stamp++;
   if(changed){
    // Every explicit ON/switch/OFF intent gets a new pending admission. A
    // settings commit is not proof that the requested start or stop finished.
    virtualStartFixture.accepted++;
    virtualStartFixture.publish({locked:true,phase:'pending',requestId:virtualStartFixture.state.requestId+1,persona:target.persona,remainingMs:30000,elapsedMs:0});
    reply.requestId=virtualStartFixture.state.requestId;
    if(virtualStartFixture.holdNextStart){virtualStartFixture.holdNextStart=false;await virtualStartFixture.holdReply(reply);}
   }
   // Preserve the original fixture contract: a held write returns the actual
   // current document, including any newer confirmed document.
   const receipt=virtualStartFixture.finishReply(reply,{ok:true,content:files.get(args.path)});
   if(virtualStartFixture.nextPersonaAfterCommit){
    // The first write has a valid ACK; the next read sees a competing writer.
    const competing=virtualStartFixture.read();
    competing.input.revision++;
    competing.input.outputTarget.persona=virtualStartFixture.nextPersonaAfterCommit;
    virtualStartFixture.nextPersonaAfterCommit=null;
    files.set(args.path,JSON.stringify(competing));stamp++;
   }
   return receipt;
  }
  files.set(args.path,args.content);stamp++;
  if(args.path===shortcutSettingsPath)emitNativeEvent('input.shortcutRuntime',shortcutRuntimeFromMemory());
  return {ok:true,content:args.content};
 }
 if(cmd==='input.shortcutRuntime.clear'&&gyroPresetFixture.armed){gyroPresetFixture.clears.push(args);return true;}
 if(cmd==='input.shortcutRuntime.clear'&&virtualStartFixture?.armed){
  const reply=virtualStartFixture.beginReply(cmd,args);
  // Capture this reply before holding it, so a late old protection payload can
  // really arrive after a newer request. The private trace retains both facts.
  // Explicit leaf: native same-target clear can succeed while admission is
  // locked. Legacy callers get true; opt-in callers also observe protection.
  const response=virtualStartFixture.state.locked&&!virtualStartFixture.sameTargetClearSucceeds
   ?{ok:false,reason:'virtual-start-protection-active',startProtection:{...virtualStartFixture.state}}
   :args.observeProtection===true?{ok:true,startProtection:{...virtualStartFixture.state}}:true;
  if(virtualStartFixture.holdNextClear){virtualStartFixture.holdNextClear=false;await virtualStartFixture.holdReply(reply);}
  return virtualStartFixture.finishReply(reply,response);
 }
 if(cmd==='settings.reset'){files.clear();stamp++;return {ok:true,backups:[],protectedDataRecovered:false};}
 if(cmd==='app.dataDir'||cmd==='app.exeDir')return new URLSearchParams(location.search).get('trainerMenu')?'Q:\\TrainerUi':'memory://YMCC';
 if(cmd==='app.pid')return 123;
 if(cmd==='app.version')return '2026.10';
 if(cmd.startsWith('dialog.'))return null;
 if(fixture()?.gameControlsFeedback){
  const controls=fixture().gameControlsFeedback;
  const pauseRecord=/quickapp_suspended\.json$/i.test(String(args.path));
  if(cmd==='game.pauseRecord.active')return controls.pauseRecord!=null;
  if(cmd==='fs.exists'&&pauseRecord)return controls.pauseRecord!=null;
  if(cmd==='fs.exists'&&/[\\/]manual-suspended[\\/]/i.test(String(args.path)))return false;
  if(cmd==='fs.readTextFile'&&pauseRecord)return controls.pauseRecord;
  if(cmd==='game.pauseRecord.settle'){
   if((controls.pauseRecord??null)!==args.expected)return 'mismatch';
   controls.pauseRecord=args.raw;
   return 'committed';
  }
  if(['game.suspend','game.resume','game.close'].includes(cmd)){
   if(controls.release)throw Error('Overlapping game controls');
   controls.calls.push({cmd,...structuredClone(args)});
   return new Promise(resolve=>{controls.release=(reply:{paused?:boolean;pids?:number[];processes?:unknown[]})=>{
    delete controls.release;
    if(cmd==='game.suspend'&&reply.paused)controls.pauseRecord=JSON.stringify({root:args.pid,pids:reply.pids,processes:reply.processes});
    resolve(reply);
   };});
  }
  if(cmd==='game.detect'&&!args.automatic&&controls.rejectNextRecognition){
   controls.rejectNextRecognition=false;
   throw Error('Fixture post-close recognition rejected');
  }
 }
 if(cmd==='fs.readTextFile'){
  if(new URLSearchParams(location.search).get('trainerMenu')?.startsWith('launch-')&&String(args.path).endsWith('\\trainer-cache\\trainers.json')){
   const g=fixture().game;
   return JSON.stringify({cyberpunk2077:{storageVersion:2,state:'ready',gameName:g.title,trainerGameName:g.title,trainerPath:'Q:\\GCM\\Cyberpunk\\Trainer.exe',trainerFolder:'Q:\\GCM\\Cyberpunk',origin:'fling_main',sha256:'b'.repeat(64),identity:{method:'ymcc-game-target',steamAppId:'1091500',gameName:g.title,executablePath:g.path,processId:g.pid,processCreated:g.processCreated,executableSha256:'a'.repeat(64),snapshotPath:'Q:\\TrainerUi\\PowerControl\\game-target.json'}}});
  }
  return files.get(args.path)||'{}';
 }
 if(cmd==='fs.readTextRange'&&new URLSearchParams(location.search).get('trainerMenu')){
  const content=await invoke('fs.readTextFile',args);
  return {content,offset:0,size:new TextEncoder().encode(content).byteLength};
 }

 // Scoped inert CE transport for the original scanner-close UI case.
 // No process or game-memory API is invoked by these fixture receipts.
 const scannerRestart=new URLSearchParams(location.search).get('trainerMenu')==='scanner-restart';
 const scannerPort=scannerRestart?((window as any).__trainerScanUi??={probes:0,launches:[],pending:[],completions:0,stops:0,releases:0,holdStop:false,releaseRequired:false}):null;
 if(scannerRestart&&cmd==='fs.exists'&&String(args.path).includes('\\memory-scan\\'))return files.has(args.path);
 if(cmd==='fs.writeTextFile'||cmd==='fs.writeTextFileAtomic'){
  if(scannerPort&&String(args.path).endsWith('\\stop')){
   scannerPort.stops++;
   if(scannerPort.holdStop){scannerPort.holdStop=false;await new Promise<void>(resolve=>scannerPort.pending.push(()=>{scannerPort.completions++;resolve()}));}
   const root=String(args.path).slice(0,-5),config=JSON.parse(files.get(root+'\\config.json')||'{}');
   files.set(root+'\\closed.json',JSON.stringify({...config,engine:'cheat-engine',stage:'closed',ceExited:!scannerPort.releaseRequired,at:Date.now()}));
  }
  files.set(args.path,args.content);return true;
 }

 // Optional read-only CE capability probe for trainer-popup layout cases.
 const trainerMenuSeed=new URLSearchParams(location.search).get('trainerMenu');
 if(trainerMenuSeed?.startsWith('launch-')){
  if(cmd==='app.powerControlDir')return 'Q:\\TrainerUi\\PowerControl';
  if(cmd==='fs.sha256File')return String(args.path).endsWith('Trainer.exe')?'b'.repeat(64):'a'.repeat(64);
  if(cmd==='shell.hidden'&&args.args?.includes('Q:\\TrainerUi\\PowerControl\\YeManTrainerLaunch.ps1')){
   const sent=args.args as string[],at=(key:string)=>sent[sent.indexOf(key)+1],resultPath=at('-ResultPath');
   const pending=JSON.parse(files.get(resultPath)||'{}');if(!pending.requestToken)throw Error('Trainer UI requires durable pending binding');
   ((window as any).__trainerLaunchUi??={dispatches:[]}).dispatches.push([...sent]);
   const feedback=fixture()?.trainerFeedback;
   if(feedback?.launchReply){
    const reply=feedback.launchReply;feedback.launchReply=null;feedback.dispatches.push(at('-Mode'));
    await new Promise<void>(resolve=>{feedback.release=()=>{feedback.release=null;resolve();};});
    const base={...pending,pending:false,requestClaimed:true};
    const windowReceipt=at('-Mode')==='Trainer'?{launchBackend:'desktop-shell',window:reply==='unconfirmed-window'?'unconfirmed':'foreground'}:{};
    const outcome=reply==='confirm'||reply==='unconfirmed-window'
     ? {ok:true,pid:2468,...windowReceipt,notice:reply==='confirm'?'修改器窗口已打开':'前台窗口尚未确认'}
     : reply==='reject'?{ok:false,error:'系统拒绝启动',code:'launch-denied'}:{ok:true,notice:'启动请求已发送，请确认修改器窗口'};
    files.set(resultPath,JSON.stringify({...base,...outcome}));return {ok:true,pid:9876};
   }
   files.set(resultPath,JSON.stringify({...pending,pending:false,requestClaimed:true,ok:trainerMenuSeed!=='launch-denied',...(trainerMenuSeed==='launch-denied'?{error:'系统拒绝启动，请确认权限窗口',code:'launch-denied'}:{notice:'启动请求已发送，请确认修改器窗口'})}));
   return {ok:true,pid:9876};
  }
 }
 if(trainerMenuSeed && cmd==='app.powerControlDir')return 'Q:\\TrainerUi\\PowerControl';
 if(trainerMenuSeed && cmd==='fs.exists' && /[\\/]MemoryScan[\\/]MemoryScanHost\.exe$/i.test(String(args.path)))return trainerMenuSeed!=='no-scan';
 if(trainerMenuSeed && cmd==='shell.hidden' && /[\\/]MemoryScan[\\/]MemoryScanHost\.exe$/i.test(String(args.program)) && args.args?.[0]==='--probe'){
  if(trainerMenuSeed==='scanner-close'){
   const port=((window as any).__trainerScanUi??={probes:0,launches:[],pending:[],completions:0});
   if(++port.probes>1)await new Promise<void>(resolve=>port.pending.push(()=>{port.completions++;resolve();}));
  }
  if(trainerMenuSeed==='delayed-scan')await new Promise(resolve=>setTimeout(resolve,180));
  files.set(String(args.args[1]),JSON.stringify({engine:'cheat-engine',available:true}));
  return {ok:true,pid:9876};
 }

 if(scannerPort&&cmd==='shell.hidden'&&/[\\/]MemoryScan[\\/]MemoryScanHost\.exe$/i.test(String(args.program))){
  const sent=args.args as string[];
  if(sent[0]==='--release'){
   scannerPort.releases++;scannerPort.releaseRequired=false;const config=JSON.parse(files.get(sent[1]+'\\config.json')||'{}');
   files.set(sent[1]+'\\closed.json',JSON.stringify({...config,engine:'cheat-engine',stage:'closed',ceExited:true,at:Date.now()}));
   files.set(sent[2],JSON.stringify({...config,engine:'cheat-engine',released:true,message:'',at:Date.now()}));return {ok:true,pid:9876};
  }
  const root=sent[0],config=JSON.parse(files.get(root+'\\config.json')||'{}');scannerPort.launches.push(root);
  const state={...config,engine:'cheat-engine',stage:scannerPort.launches.length===1?'failed':'idle',message:'输入当前数字',at:Date.now(),revision:0,dataType:'int32',count:0,offset:0,pageSize:40,rows:[],selected:'',selectedValue:null,frozen:false,frozenValue:null,scannedBytes:0,skippedBlocks:0,bulkLimit:32,scanRound:0,searchValue:'',lastWriteCount:0,lastWriteValue:'',temporarilyPaused:false,pauseRestored:true};
  files.set(root+'\\status.json',JSON.stringify(state));return {ok:true,pid:9876};
 }
 if(trainerMenuSeed==='scanner-close' && cmd==='shell.hidden' && /[\\/]MemoryScan[\\/]MemoryScanHost\.exe$/i.test(String(args.program))){
  (window as any).__trainerScanUi.launches.push([...args.args]);throw Error('UI fixture forbids a scanner process launch');
 }
 const speed=fixture()?.gameSpeedFeedback;
 if(speed&&cmd==='fs.exists'&&String(args.path).endsWith('speedhack-blocklist.txt'))return false;
 if(speed&&cmd==='shell.run'&&args.program==='powershell'){
  const script=String(args.args?.[2]??'');
  if(script.includes('POST_X1_SNAPSHOT:'))return {exitCode:0,stdout:'',stderr:''};
  const factor=script.match(/^\$resp = Send-BridgeCommand 'SETSPEED ([\d.]+)'$/m)?.[1];
  const identity=script.match(/^if \(-not \(Test-TargetIdentity (\d+) \[UInt64\](\d+)\)\) \{$/m);
  if(factor&&identity){
   if(speed.release)throw Error('Overlapping manual speed operations');
   speed.calls.push({pid:Number(identity[1]),processCreated:identity[2],factor:Number(factor)});
   return new Promise(resolve=>{speed.release=(reply:string)=>{
    delete speed.release;
    const result=reply==='ok'?{exitCode:0,stdout:Number(factor)===1?'SAFE_FALLBACK:1\nRESULT:ok':'RESULT:ok'}:
     reply==='conflict'?{exitCode:12,stdout:'SAFE_SKIP:bridge_conflict\nSAFE_FALLBACK:1'}:{exitCode:2,stdout:'RESULT:failed'};
    resolve({...result,stderr:''});
   };});
  }
 }
 if(cmd==='fs.exists')return true;
 if(cmd==='fs.readDir'&&args.path==='C:/fixture/music'&&fixture().explicitReads?.music){
  const control=fixture().explicitReads.music;control.calls++;
  const result=await new Promise(resolve=>{control.release=resolve;});
  delete control.release;
  if(result==='reject')throw Error('Music directory unavailable');
  return result;
 }
 if(cmd==='fs.readDir'&&args.path==='C:/fixture/new-music'&&fixture().explicitReads?.music)return [{name:'current.mp3',isFile:true}];
 if(cmd==='fs.readDir')return [];
 if(cmd==='fs.getFileIcon')return null;
 if(cmd==='fs.stat')return {exists:true,size:1024,isFile:true,isDirectory:false};
 if(cmd==='http.get'||cmd==='http.request')return {status:200,body:'{}'};
 if(cmd==='shell.execute'&&args.program==='DisplaySwitch.exe'&&fixture().displayTopologyFeedback){
  const port=fixture().displayTopologyFeedback;
  port.calls.push(args.args);
  return await new Promise<boolean>(resolve=>{port.release=(result:boolean)=>{delete port.release;resolve(result);};});
 }
 if(cmd==='shell.execute'&&fixture().launchMenuFeedback){
  const feedback=fixture().launchMenuFeedback;
  feedback.calls.push(args.program);
  return new Promise<boolean>(resolve=>{feedback.release=(accepted:boolean)=>{feedback.release=null;resolve(accepted);};});
 }
 if(cmd==='settings.quickApps.write'&&fixture().launchMenuFeedback){
  const feedback=fixture().launchMenuFeedback;
  if(feedback.restore){
   const restore=feedback.restore;
   const next=JSON.parse(args.content).quickApps.apps;
   restore.writes.push(next);
   const reply=await new Promise<string>(resolve=>{restore.release=(value:string)=>{delete restore.release;resolve(value);};});
   const disk=JSON.parse(files.get(args.path)!);
   if(JSON.stringify(disk.quickApps.apps)!==JSON.stringify(args.baseline.quickApps.apps)){
    return {ok:false,reason:'quick-app-list-conflict',content:JSON.stringify(disk)};
   }
   if(reply==='ok'){disk.quickApps.apps=next;files.set(args.path,JSON.stringify(disk));stamp++;}
   else if(reply!=='mismatch')throw Error('Unscripted quick app restore reply');
   return {ok:true,content:JSON.stringify(disk)};
  }
  feedback.conflicts++;
  const retry=feedback.retry;
  if(retry){
   retry.path=args.path;
   retry.baselines.push(args.baseline.quickApps?.apps);
   if(retry.remoteList!==undefined){
    const disk=JSON.parse(files.get(args.path)!);
    disk.quickApps.apps=retry.remoteList;
    files.set(args.path,JSON.stringify(disk));stamp++;
    delete retry.remoteList;
   }
  }
  return {ok:false,reason:'quick-app-list-conflict',content:''};
 }
 if(cmd==='shell.exec'||cmd==='shell.execute'||cmd.startsWith('proc.'))return {exitCode:0,stdout:'',stderr:''};
 // Known in-memory mouse readback; unknown/Steam ownership remains explicitly overridable.
 // The production control requires both stateKnown and controlAllowed before it is focusable.
 if(cmd.startsWith('mouseMode.')){
  const f=fixture();const sd=f?.mousePersona==='steamdeck';
  const base={ok:true,backend:'joyxoff',provider:sd?'steam':'ymcc',mode:'off',scene:'ymcc',on:false,controlAllowed:!sd,stateKnown:!sd,mappingVerified:false,verification:'backend-state',joyxoffOn:false,gamebarOn:false,joyxoffAvailable:true,gamebarAvailable:true,...f?.mouseModeState};
  if(sd)Object.assign(base,{provider:'steam',on:false,controlAllowed:false,stateKnown:false,verification:'unobserved'});
  if(cmd==='mouseMode.rules.get')return {ok:true,...(f.mouseRules??{blacklist:[],whitelist:[]})};
  if(cmd==='mouseMode.rules.set'){
   if(f.mouseRulesFail)return {ok:false,error:'鼠标名单保存失败，原配置已保留'};
   const kind='blacklist' in args?'blacklist':'whitelist',other=kind==='blacklist'?'whitelist':'blacklist';
   if(f.mouseRuleFeedback){
    const reply=f.mouseRuleFeedback;
    (f.mouseRuleCalls??=[]).push(structuredClone(args));
    await new Promise<void>(resolve=>{f.mouseRuleRelease=resolve;});
    f.mouseRuleRelease=null;
    if(reply==='denied')return {ok:false,error:'Fixture rejected mouse rules'};
    if(reply==='mismatch')return {ok:true,...(f.mouseRules??{blacklist:[],whitelist:[]})};
    if(reply==='overlap')return {ok:true,[kind]:args[kind],[other]:args[kind]};
   }
   const before=f.mouseRules??{blacklist:[],whitelist:[]};
   if(!['blacklist','whitelist'].every(key=>JSON.stringify(args.expected?.[key])===JSON.stringify(before[key])))
    return {ok:false,reason:'mouse-rules-conflict',...before};
   const values=[...new Set(args[kind])];
   f.mouseRules={...before,[kind]:values,[other]:before[other].filter((v:string)=>!values.includes(v))};
   return {ok:true,...f.mouseRules};
  }
  if(cmd==='mouseMode.get'){
   if(f.mousePolicyFeedback)f.mousePolicyReads=(f.mousePolicyReads??0)+1;
   return args.includeSavedMode?{...base,savedMode:f.mouseSavedMode??base.mode}:base;
  }
  if(cmd==='mouseMode.history')return [];
  if(cmd==='mouseMode.releaseJoyxoff')return {ok:true,closed:base.on,stateKnown:true};
  if(sd)return {...base,ok:false,reason:'steamdeck_managed',error:'Steam 管理，仅显示状态'};
  if(cmd==='mouseMode.set'||cmd==='mouseMode.toggle'||cmd==='mouseMode.setPolicy'){
   if(base.provider==='steam'){const on=cmd==='mouseMode.set'?args.on:cmd==='mouseMode.setPolicy'?args.mode!=='off':!base.on;const state={...base,on,mode:on?'auto':'off',scene:'steam',verification:'component-readback'};if(f){f.mouseModeState=state;f.mouseWrites=(f.mouseWrites??0)+1;}return state;}
   const mode=cmd==='mouseMode.setPolicy'?args.mode:cmd==='mouseMode.set'?(args.on?'on':'off'):base.mode==='off'?'auto':base.mode==='auto'?'on':'off';
   const state={...base,mode,on:mode!=='off'&&f?.mouseEffectiveOn===true,scene:mode==='off'?'off':f?.mouseForegroundScene??'ymcc',verification:'backend-state'};
   if(cmd==='mouseMode.setPolicy'&&f?.mousePolicyFeedback){
    const reply=f.mousePolicyFeedback;
    f.mousePolicyCalls=(f.mousePolicyCalls??0)+1;
    await new Promise<void>(resolve=>{f.mousePolicyRelease=resolve;});
    f.mousePolicyRelease=null;
    const sequence=(base.sequence??0)+1;
    f.mousePolicyExpectedMode=args.expectedMode;
    if(reply==='save-conflict'){
     f.mouseSavedMode='on';
     return {...base,sequence,ok:false,policyChanged:false,savedMode:'on',error:'Fixture saved mode changed'};
    }
    if(reply==='save-failed-off'){
     f.mouseSavedMode??=base.mode;
     f.mouseModeState={...state,sequence,ok:false,error:'Fixture could not save Off'};
     return {...f.mouseModeState,policyChanged:false};
    }
    if(reply==='no-saved-receipt'){
     f.mouseModeState={...state,sequence,ok:true};
     return {...f.mouseModeState,policyChanged:true};
    }
    if(reply==='denied')return {...base,sequence,ok:false,error:'Fixture refused mouse mode'};
    if(reply==='retained'||reply==='revoked'||reply==='unknown'){
     f.mouseModeState={...base,sequence,ok:false,stateKnown:reply!=='unknown',controlAllowed:reply!=='revoked',error:'Fixture refused mouse mode'};
     return f.mouseModeState;
    }
    if(reply==='steam')return {ok:false,provider:'steam',on:false,controlAllowed:false,stateKnown:false,error:'Fixture Steam owns mouse mode'};
    if(reply==='pending')return {...state,sequence,pending:true,policyChanged:true};
    if(reply==='superseded')return {...state,sequence,superseded:true,policyChanged:true};
    if(reply==='observed')return {...state,sequence,policyChanged:false};
    const previousSaved=f.mouseSavedMode??base.mode;
    f.mouseSavedMode=mode;
    f.mouseModeState={...state,sequence,ok:true};
    return {...f.mouseModeState,savedMode:mode,policyChanged:base.mode!==mode||previousSaved!==mode};
   }
   if(f){f.mouseModeState=state;f.mouseWrites=(f.mouseWrites??0)+1;}return state;
  }
  if(cmd==='mouseMode.setBackend'){
   if(args.backend==='steam')return {...base,ok:false,reason:'steam-desktop-mouse-retired'};
   if(f?.mouseBackendThrow)throw new Error('IPC command timed out: mouseMode.setBackend');
   if(args.backend==='gamebar'&&f?.mouseRogModel)return {...base,ok:false,mutated:false,reason:'gamebar_model_unsupported',error:'ROG 家族机型暂不支持微软鼠标，请使用 JoyXoff。此限制无法通过安装环境组件解除。'};
   if(args.backend==='gamebar'&&f?.mouseComponentMissing)return {...base,ok:false,mutated:false,reason:'gameinput_redist_missing',error:'未找到微软鼠标组件'};
   const state={...base,backend:args.backend,provider:'ymcc',on:false,mode:'off',scene:'ymcc',controlAllowed:true,stateKnown:true};
   if(f){f.mouseModeState=state;f.mouseWrites=(f.mouseWrites??0)+1;}return state;
  }
 }

 if((cmd==='steam.settings.get'||cmd==='steam.settings.set')&&(args.scope==='mouse'||'mousePercent' in args)){const f=fixture();if(cmd==='steam.settings.get'&&f?.steamMouseHoldRead){f.steamMouseReadAttempts=(f.steamMouseReadAttempts??0)+1;await new Promise<void>(resolve=>{f.steamMouseReleaseRead=resolve;});}if('mousePercent' in args&&f){f.steamMousePercent=args.mousePercent;f.mouseSensitivityWrites=(f.mouseSensitivityWrites??0)+1;}return {ok:true,available:true,percent:f?.steamMousePercent??100,pending:false,steamRunning:true,liveAvailable:true,appliedLive:true};}
 if(cmd==='steam.settings.get'||cmd==='steam.settings.set')return {ok:true,available:true,pending:false,position:1,detail:2,scale:100,saturation:100,opacity:80};
 if(cmd==='display.getModes'&&fixture().explicitReads?.display){
  const control=fixture().explicitReads.display;control.calls++;
  const result=await new Promise(resolve=>{control.release=resolve;});
  delete control.release;
  if(result==='reject')throw Error('Display query unavailable');
  return result;
 }
 if(cmd==='display.getModes')return {current:'1280x800',modes:[{width:1280,height:720,refreshRate:60},{width:1280,height:800,refreshRate:60}]};
 if(cmd==='input.shortcutRuntime.get')return virtualStartFixture?virtualStartShortcutRuntime:shortcutRuntimeFromMemory();
 if(cmd==='steam.startup.get')return {known:true,enabled:false,conflict:false};
 if(cmd==='steam.startup.set')return {ok:true,enabled:args.enabled===true};
 if(cmd==='deckySidebar.get')return fixture()?.deckyState||{enabled:false,pid:0,revision:1,phase:'disabled',steamKnown:true,steamRunning:true};
 if(cmd==='deckySidebar.repairConnection'){
  const f=fixture();const receipt=f?.deckyRepairReceipt??{ok:true,requestDispatched:true,mutated:true};
  if(f?.deckyRepairHold)await new Promise<void>(resolve=>{f.releaseDeckyRepair=()=>{f.releaseDeckyRepair=null;resolve();};});
  return receipt;
 }
 const steamSession=fixture()?.steamSessionFeedback;
 if(steamSession?.hold===cmd&&(cmd!=='steam.uiState'||args.force===true)){
  steamSession.hold=null;
  steamSession.calls.push({cmd,...structuredClone(args)});
  return new Promise(resolve=>{steamSession.release=(reply:any,state?:any)=>{
   delete steamSession.release;
   if(state)fixture().steamUiState=state;
   resolve(reply);
  };});
 }
 if(cmd==='steam.ui.launch')return {ok:true,dispatched:true};
 if(fixture()?.wallpaperManualFeedback){
  const port=fixture().wallpaperManualFeedback;
  if(cmd==='gameMedia.downloads')return port.state;
  if(cmd==='gameMedia.background'){
   if(args.manual!==true&&args.cancelManual!==true)return port.state;
   port.calls.push(args);
   return new Promise(resolve=>{port.release=(result:any)=>{port.release=null;resolve(result);};});
  }
 }
 if(cmd==='steam.uiState')return fixture()?.steamUiState||{running:true,mode:'bigpicture',known:true,pid:100,birth:'456',reason:''};
 if(cmd==='steam.ui.showBigPicture')return {ok:true};
 if(cmd==='steamGameLink.get'||cmd==='steam.gameLink'){
  if(fixture()?.steamGameLinkError)throw Error('Memory Steam link read failed');
  const value={schemaVersion:1,phase:'observed',reason:'memory-fixture',readOnly:true,linked:false,contactConnected:false,transportConnected:true,active:true,fresh:true,repairAuthorized:false,gameInputVerified:false,continueButtonVerified:false,steamWrites:0,gameLaunches:0,focusWrites:0,deviceWrites:0,sleepWrites:0,...fixture()?.steamGameLink};
  if(fixture()?.steamGameLinkHold)return new Promise(resolve=>{(window as any).__releaseSteamGameLink=()=>resolve(value);});
  return value;
 }
 if(cmd==='game.detect'||cmd==='gameproc.detect'||cmd==='game.status'||cmd==='gameproc.status'){
  const refresh=fixture()?.gameRefreshFeedback;
  if(cmd==='game.detect'&&refresh){
   if(args.automatic){refresh.background++;}
   else {
    refresh.calls++;
    if(refresh.hold){
     if(refresh.release)throw Error('Overlapping explicit game recognition reads');
     const reply=await new Promise(resolve=>{refresh.release=(reply:string)=>{delete refresh.release;resolve(reply);};});
     if(reply==='failed')throw Error('Fixture game recognition rejected');
    }
   }
  }
  return fixture()?.game||null;
 }
 if(fixture()?.gameRulesFeedback){
  const rules=fixture().gameRulesFeedback;
  if(cmd==='game.rules.get'){
   if(rules.holdRead){
    const successful=await new Promise(resolve=>{rules.releaseRead=(value:boolean)=>{delete rules.releaseRead;resolve(value);};});
    if(!successful)throw Error('Rule read refused');
   }
   return structuredClone(rules.lists);
  }
  if(cmd==='game.rules.set'){
   rules.writes.push(structuredClone(args));
   if(!rules.allowEdits||!args.edit)return {ok:false,error:'Unexpected rule write'};
   const reply=await new Promise(resolve=>{rules.releaseWrite=(value:string)=>{delete rules.releaseWrite;resolve(value);};});
   const {kind,rule,present,expected}=args.edit;
   const other=kind==='blacklist'?'whitelist':'blacklist';
   const snapshot=()=>structuredClone(rules.lists);
   if(reply==='malformed')return {...snapshot(),ok:true,changed:true};
   if(reply==='contradictory')return {...snapshot(),ok:true,changed:true,conflict:true};
   if(rules.lists[kind].includes(rule)!==expected[kind]||rules.lists[other].includes(rule)!==expected[other])return {...snapshot(),ok:false,conflict:true};
   if(reply==='system')return {...snapshot(),ok:true,changed:false};
   rules.lists[kind]=rules.lists[kind].filter((v:string)=>v!==rule);
   if(present){rules.lists[kind].push(rule);rules.lists[other]=rules.lists[other].filter((v:string)=>v!==rule);}
   return {...snapshot(),ok:true,changed:true};
  }
 }
 if(cmd.includes('gamepad.state'))return getLastGamepadState();
 if(cmd==='shortcut.recording.set'){
  const session=typeof args.session==='string'?args.session:'';
  const active=args.active===true;
  if(!session||(active?!!shortcutRecordingSession:session!==shortcutRecordingSession))return {active:false,reason:'recording-session-mismatch'};
  shortcutRecordingSession=active?session:'';
  return {active,session,reason:'simulator'};
 }
 if(cmd==='shortcut.recording.get')return shortcutRecordingSession&&args.session===shortcutRecordingSession
  ?{active:true,session:shortcutRecordingSession,reason:'current'}:{active:false,reason:'recording-session-mismatch'};
 // Explicit read-only status port; ordinary scenes keep unknown capability facts.
 if(cmd==='oem.keys.status')return structuredClone(fixture()?.oemInputUsage??null);
 if(cmd==='oem.keys.get'&&new URLSearchParams(location.search).get('radialRecorder')==='1')return {familyId:'simulator',supported:true,keys:[{keyId:'back1',label:'背键 1',backIndex:1,triggerCapability:'full',captureImplemented:true}]};
 if(cmd==='oem.keys.get')return {keys:[],devices:[],source:'preview',ready:true};
 if(shortcutSeed&&cmd==='summon.get')return {...shortcutNativeState};
 if(shortcutSeed&&cmd==='summon.syncShortcutRules'){
  const expected=structuredClone(args.expectedRules);
  if(shortcutFeedback&&fixture().shortcutSyncFailure)return {ok:false,reason:'write-failed'};
  const port=fixture()?.shortcutCard;
  let response='accept';
  if(port){
   port.calls.push(structuredClone(args));
   response=await new Promise<string>(resolve=>{port.release=resolve;});delete port.release;
  }
  const doc=JSON.parse(files.get(shortcutSettingsPath)!);
  const table=doc.input.buttonMapping.rules.shortcutRules;
  if(response==='conflict'){
   table[0].enabled=!table[0].enabled;
   files.set(shortcutSettingsPath,JSON.stringify(doc));stamp++;
  }
  if(!Array.isArray(table)||JSON.stringify(table)!==JSON.stringify(expected))return {ok:false,reason:'rule-conflict'};
  if(response==='failed')return {ok:false,reason:'write-failed'};
  const keys=['enabled','bDoubleMinimize','tdpShortcut','fpsShortcut','killGame','openKeyboard','returnDesktop','mouseToggle'];
  const flags=Object.fromEntries(keys.map(key=>[key,table.some((r:any)=>r?.origin==='native-default'&&r.defaultKey===key&&typeof r.actionId==='string'&&r.actionId&&r.enabled!==false)]));
  if(response==='missing')return {ok:true,settings:{}};
  if(response==='wrong')return {ok:true,settings:{...flags,enabled:!flags.enabled}};
  Object.assign(shortcutNativeState,flags);
  doc.gamepad={...doc.gamepad,...flags};files.set(shortcutSettingsPath,JSON.stringify(doc));stamp++;
  return {ok:true,settings:{...shortcutNativeState,mouseBackend:'joyxoff'}};
 }
 if(shortcutSeed&&cmd==='summon.set'){
  if(shortcutFeedback&&fixture().shortcutSyncFailure)throw Error('Shortcut native sync rejected');
  Object.assign(shortcutNativeState,args);return {...shortcutNativeState};
 }
 if(steamMouseSeed&&cmd==='summon.get')return {enabled:true,bDoubleMinimize:true,tdpShortcut:true,fpsShortcut:true,killGame:true,openKeyboard:true,returnDesktop:true,mouseToggle:true,mouseBackend:steamMouseSeed==='legacy-steam'?'steam':fixture()?.mouseModeState?.backend??'joyxoff'};
 if(cmd==='summon.get')return {enabled:true,bDoubleMinimize:true,tdpShortcut:true,fpsShortcut:true,killGame:true,openKeyboard:true,returnDesktop:true,mouseToggle:true};
 if(cmd==='gamepad.feedbackCapabilities')return {ledAvailable:true,brightnessAvailable:true,vibrationAvailable:true,familySupportsLighting:true,lightingBackendImplemented:true,physicalPrimarySlot:0,supportsSecondColor:true,ledEffects:['solid','breathing','rainbow'],ledPresets:[],vibrationReason:'ok',ledReason:'ok'};
 if(cmd==='gamepad.setLed'&&fixture()?.lightingTuning){
  fixture().lightingTuning.applies.push(structuredClone(args));
  return {ok:true,physicalEffectVerified:false};
 }
 if(cmd==='gamepad.vibrate'&&fixture()?.manualVibrationFeedback){
  const f=fixture().manualVibrationFeedback;
  f.calls.push(structuredClone(args));
  return await new Promise((resolve,reject)=>{f.release=(receipt:any)=>{
   delete f.release;
   if(receipt==='timeout')reject(new Error('Manual vibration fixture timeout'));
   else resolve(receipt);
  };});
 }
 if(cmd==='sys.info')return {totalMemoryGB:32,memoryGB:32,totalMemoryBytes:34359738368,batteryPresent:true,processor:'AMD Ryzen Z2 Extreme',cpu:'AMD Ryzen Z2 Extreme',systemManufacturer:'LENOVO',systemModel:'Legion Go 2',hasBattery:true};
 if(cmd==='power.activeScheme')return '1cb8b882-a900-4b9f-9bac-99d151e64441';
 if(cmd==='power.hibernateState')return {ok:true,enabled:true,supported:true,known:true,available:true,hibernateEnabled:true,enabledKnown:true,supportedKnown:true,source:'registry'};
 if(cmd==='sleepGuard.get')return {enabled:true,pauseGameOnSleep:true,retryOnEntryFailure:true,retryOnSleepTimeout:false,retryOnNonUserWake:true,autoWakeRecovery:true,wakePasswordEnabled:false};
 if(cmd==='registry.read')return args.name==='DeviceForm'?46:0;
 if(cmd==='shell.run')return {exitCode:0,stdout:'',stderr:''};
 if(cmd==='gamepad.getCapabilities')return {vibration:true,lighting:true,gyro:true};
 if(cmd.includes('power.source'))return {mode:'ac',ac:true,hasBattery:true,percent:82};
 if(cmd==='os.totalMemoryGB')return 32;
 if(cmd.includes('hibernate')&&/state|State|read|get/.test(cmd))return {supported:true,enabled:true,known:true,percent:40};
 if(cmd==='os.activeScheme')return '381b4222-f694-41f0-9685-ff5bb260df2e';
 if(cmd.includes('wakePassword'))return {ok:true,known:true,enabled:!!args.enabled,mixed:false,ac:Number(!!args.enabled),dc:Number(!!args.enabled),win32Error:0};
 if(false)return {ok:true,known:true,enabled:false,mixed:false};
 if(cmd==='display.modes')return [{width:1280,height:720,refreshRate:60},{width:1280,height:800,refreshRate:60}];
 if(cmd==='display.topology')return {displays:[{id:'1',primary:true,width:1280,height:800}],primary:'1'};
 if(/\.readDir$|\.list$|\.devices$/.test(cmd))return [];
 if(/\.exists$|\.set$|\.write$|\.enabled$/.test(cmd))return true;
 if(/\.get$|\.state$|\.status$/.test(cmd))return {ok:true,enabled:false,known:true,supported:true,installed:true};
 return {};
}
