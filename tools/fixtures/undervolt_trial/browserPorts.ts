const listeners=new Map<string,Set<(value:any)=>void>>();
export const isNativeRuntime=true;
export const on=(event:string,fn:(v:any)=>void)=>{let set=listeners.get(event);if(!set)listeners.set(event,set=new Set());set.add(fn);return()=>set!.delete(fn);};
export const emitNativeEvent=async()=>{};
const params=new URLSearchParams(location.search);
const state={ok:true,token:0,pending:false,remaining:0,stage:'idle',error:'',saved:null as any,candidate:null as any,excluded:params.has('rog')};
let power={phase:'ready',known:true,generation:1,suspendSerial:0,observedNotificationSequence:1,publicationRevision:1,hardwareWritesAllowed:true,notificationPending:false};
if(params.has('interrupted'))Object.assign(state,{token:1,stage:'interrupted'});
const seeded=params.get('saved');
if(seeded)state.saved={schema:1,enabled:seeded!=='off',value:-4,vendor:'amd',unit:'co_step',identity:{family:'fixture',vendor:'amd'}};
if(params.has('pending'))Object.assign(state,{pending:true,remaining:18,stage:'pending',candidate:{schema:1,enabled:true,value:-5,vendor:'amd',unit:'co_step',identity:{family:'fixture',vendor:'amd'}}});
let timer:ReturnType<typeof setInterval>|undefined;
let releaseFirstTrialRead: (()=>void)|undefined;
let releaseInitialPowerRead: (()=>void)|undefined;
let releaseRecoveryTrialRead: (()=>void)|undefined;
let releasePresentationRead: (()=>void)|undefined;
let releaseFirstBegin: (()=>void)|undefined;
let beginnings=0;
export const stats={probe:0,reads:0,hardware:[] as number[],saves:0,failNext:false,failTrialRead:params.has('failStartupTrialRead')};
function emit(){
 if(!power.hardwareWritesAllowed)return;
 const powerScope=[power.generation,power.suspendSerial,power.observedNotificationSequence];
 for(const fn of listeners.get('cpu.undervolt.state')??[])fn({...state,powerScope});
}
export async function invoke(command:string,args:any={},options?:{signal?:AbortSignal}){
 if(command==='power.lifecycle'){
  const snapshot={...power};
  if(params.has('holdInitialPowerRead')&&!releaseInitialPowerRead)
   await new Promise<void>(resolve=>{releaseInitialPowerRead=resolve;});
  return snapshot;
 }
 if(!command.startsWith('cpu.undervolt.'))return null;
 if(command.endsWith('.state')){
  stats.reads++;if(stats.failTrialRead){
   stats.failTrialRead=false;
   if(params.has('holdFirstTrialRead')&&stats.reads===1)await new Promise<void>(resolve=>{releaseFirstTrialRead=resolve;});
   throw Error('trial state temporarily unavailable');
  }
  if(params.has('invalidRecoveryTrialRead')&&stats.reads===2)return {ok:false};
  if(params.has('holdFailedTrialRetry')&&stats.reads===3){
   await new Promise<void>(resolve=>{releaseRecoveryTrialRead=resolve;});
   throw Error('held trial retry failed');
  }
  if(params.has('failRecoveryTrialReads')&&stats.reads>1&&stats.reads<=1+Number(params.get('failRecoveryTrialReads')))
   throw Error('trial recovery temporarily unavailable');
  const snapshot={...state};
  if(params.has('holdPresentationRead')&&stats.reads===2)
   await new Promise<void>(resolve=>{releasePresentationRead=resolve;});
  if(params.has('holdFirstTrialRead')&&stats.reads===1)await new Promise<void>(resolve=>{releaseFirstTrialRead=resolve;});
  if(params.has('reenterRecoveryTrialRead')&&stats.reads===2){
   options?.signal?.addEventListener('abort',settleSleepWithoutTrialNotice,{once:true});
   await new Promise<void>(resolve=>{releaseRecoveryTrialRead=resolve;});
  }
  return snapshot;
 }
 if(command.endsWith('.begin')||command.endsWith('.cancel')){
  if(command.endsWith('.cancel')&&(args.token!==state.token||!state.pending))return {ok:false,error:'trial_superseded'};
  if(command.endsWith('.begin')&&(JSON.stringify(args.powerScope)!==JSON.stringify([power.generation,power.suspendSerial,power.observedNotificationSequence])||
     args.powerPublicationRevision!==power.publicationRevision))
   throw Error('trial begin did not carry the current Ready publication');
  if(timer)clearInterval(timer);state.token++;state.pending=false;state.remaining=0;state.candidate=null;state.stage=command.endsWith('.cancel')?'cancelled':'applying';
  const snapshot={...state};
  if(command.endsWith('.begin')&&++beginnings===1&&params.has('holdFirstBegin'))await new Promise<void>(resolve=>{releaseFirstBegin=resolve;});
  return snapshot;
 }
 if(command.endsWith('.arm')){
  if(args.token!==state.token)return {ok:false,error:'stale'};
  state.pending=true;state.remaining=30;state.stage='pending';const candidate=state.candidate=structuredClone(args.preference);
  timer=setInterval(()=>{state.remaining--;if(state.remaining<=0){clearInterval(timer);state.pending=false;state.stage='saved';state.saved=candidate;stats.saves++;}emit();},1000);emit();return {...state};
 }
 throw Error('Unexpected IPC '+command);
}
export const capability:any={supported:true,available:true,vendor:'amd',unit:'co_step',offset:{min:-60,max:0,step:1},scope:{kind:'amd_all_core',planes:[]},identity:{vendor:'amd',family:'fixture'},readbackCapability:false};
let releaseFirstProbe: (()=>void)|undefined;
export async function probeUndervolt(){
 if(++stats.probe===1&&params.has('holdFirstProbe')){
  await new Promise<void>(resolve=>{releaseFirstProbe=resolve;});
  return {...capability,available:false,reason:'probe_failed'};
 }
 if(stats.probe===2&&params.has('failFirstWakeProbe'))return {...capability,available:false,reason:'probe_failed'};
 if(stats.probe>=2&&params.has('failEveryWakeProbe'))throw Error('fixture wake probe unavailable');
 return capability;
}
export async function setUndervolt(value:number){stats.hardware.push(value);if(stats.failNext){stats.failNext=false;return {ok:false,accepted:false,applicationState:'unknown',applied:null,msg:'fixture failure'};}return {ok:true,accepted:true,applicationState:'unknown',applied:null,msg:'',receipt:{accepted:true,vendor:'amd',unit:'co_step',requested:{value,scope:'amd_all_core',planes:[]}}};}
function settleSleepWithoutTrialNotice(blocked?:boolean);
function settleSleepWithoutTrialNotice(event?:Event);
function settleSleepWithoutTrialNotice(blocked?:boolean|Event){
 if(timer)clearInterval(timer);
 Object.assign(state,{token:state.token+1,pending:false,remaining:0,stage:'suspended',candidate:null});
 power={...power,phase:blocked===true?'suspended':'ready',hardwareWritesAllowed:blocked!==true,suspendSerial:power.suspendSerial+1,observedNotificationSequence:power.observedNotificationSequence+2,publicationRevision:power.publicationRevision+2};
 for(const fn of listeners.get('power.lifecycleChanged')??[])fn({...power});
}
(window as any).__uvPorts={stats,state,settleSleepWithoutTrialNotice,releaseFirstTrialRead:()=>releaseFirstTrialRead?.(),
 reconcilePower:()=>{for(const fn of listeners.get('window.shown')??[])fn({});},
 releaseInitialPowerRead:()=>releaseInitialPowerRead?.(),
 publishReady:()=>{power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:power.publicationRevision+1};
  for(const fn of listeners.get('power.lifecycleChanged')??[])fn({...power});},
 releaseRecoveryTrialRead:()=>releaseRecoveryTrialRead?.(),
 presentationReadHeld:()=>!!releasePresentationRead,releasePresentationRead:()=>releasePresentationRead?.(),
 beginHeld:()=>!!releaseFirstBegin,releaseFirstBegin:()=>releaseFirstBegin?.(),releaseFirstProbe:()=>releaseFirstProbe?.()};
