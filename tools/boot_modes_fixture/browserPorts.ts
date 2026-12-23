import {BootSettingsVersionError,cloneBootValue,createBootModeDocument,resolveBootMode,sameBootModeEditableContent,BOOT_PREPARATION_STEPS,type BootModeDocument,type BootModePreparation} from '@/bridge/bootModeModel';
import {screenTouchpadDefaults,screenTouchpadProfile} from '@/bridge/screenTouchpads';
import seed from 'boot-seed';
import {calls,state,settings} from './runtimePorts';
import {ccdState} from '@/bridge/ccdRuntime';
import {getSharedPowerLifecycle,requestSharedPowerLifecycleReconcile} from '@/bridge/powerLifecycleState';
const copy=cloneBootValue;
for(const persona of ['disabled','elite','steamdeck','dualsense-edge']) seed.touch.profiles[persona]=screenTouchpadDefaults(screenTouchpadProfile(persona));
// Dedicated negative replay only: remembered presets may contain pre-activation native defaults.
// The ordinary preview retains the complete DEFAULTS-like seed from runtimePorts.
if((window as any).__bootSeedDisabledGyroPresets===true)seed.gyro.motion.presets=Object.fromEntries(['fps','racing','custom','steam'].map(key=>[key,{...copy(seed.gyro.motion),enabled:false,outputMode:'disabled',unit:null}]));
let document=createBootModeDocument(seed);
let startupResult:any;
document.bootEnabled=false;
const apps=[{name:'Fixture application',path:'C:/fixture/app.exe'}];
const support=Object.fromEntries(['hybridCores','performance','fan','charge','gyro','hibernate'].map(key=>[key,{state:'supported',reason:'Isolated fixture',choices:[60,80,100]}]));
support.gyro={state:'unknown',reason:'Fixture gyro capability remains unknown'};
export const memory={supportReads:[] as string[],holdSupportCategory:'',releaseSupportRead:null as null|(()=>void),applyAttempts:[] as Array<{id:string;startup:unknown}>,connections:[] as Array<{label:string;connected:boolean}>,connectionQueries:0,nextBootNotice:'',overviewReads:0,editorReads:0,snapshotNextOverviewRead:false,holdNextOverviewRead:false,releaseOverviewRead:null as null|(()=>void),requiresCapture:false,holdNextEditorRead:false,releaseEditorRead:null as null|(()=>void),failNextEditorRead:false,holdNextSave:false,releaseSave:null as null|(()=>void),calls:[] as any[],nativeCalls:calls,get document(){return copy(document);},get startupResult(){return startupResult?copy(startupResult):undefined;},completeStartup(mode:any,pending:string[]=[],failed=false,skipped:string[]=[]){const sourceRevision=document.revision;if(!failed)document={...document,current:mode,activeSnapshot:resolveBootMode(document,mode),revision:document.revision+1};startupResult={schema:1,boot:'fixture-windows-boot-1',mode,sourceRevision,revision:document.revision,status:failed?'failed':pending.length||skipped.length?'partial':'applied',applied:[],skipped:copy(skipped),pending:copy(pending),...(failed?{error:pending[0]||'fixture startup failed'}:{})};window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode,applied:[],skipped:copy(skipped),pending:copy(pending)}}));},failNextSave:false,apps,support};
const connectionFixture={useMockRows:false,hold:false,release:null as null|(()=>void)};
(window as any).__bootMemory=Object.assign(memory,{
 connectionFixture,
 seedCcdRetry(){
  support.hybridCores.state='unsupported';
  state.ccdTopology={supported:true,available:true,performanceSupported:true,multiCcdConfirmed:true,
   coreArchitectureDetected:true,heterogeneous:false,operation:'process_affinity',mechanism:'fixture',effectScope:'fixture',
   physicalCcdPowerOff:false,topologySource:'fixture',logical:16,physical:8,l3Domains:2,ccdMasks:['ff','ff00'],
   domains:[{index:1,mask:'ff',logical:8},{index:2,mask:'ff00',logical:8}],
   lease:{owner:'fixture',active:true,mode:2,generation:7}};
  settings.cpu={...settings.cpu,ccdMode:1};
  Object.assign(ccdState,{capability:copy(state.ccdTopology),mode:2,savedMode:1,saveUnconfirmed:true,
   receipt:{mode:2,generation:7,applicationState:'applied'}});
 },
 setCcdBusy(value:boolean){ccdState.busy=value;},
 setCcdFailure(reason:string){
  ccdState.capability={...ccdState.capability!,supported:false,available:false,performanceSupported:false,reason,performanceReason:reason};
 },
 setCcdProbeAvailable(available:boolean){state.ccdTopology.available=available;},
 ccdSaved(){return settings.cpu?.ccdMode;},
 setCommonApps(value:unknown){state.commonApps=copy(value);},
 commonPower:getSharedPowerLifecycle,
 switchCommonPower(ready:boolean){
  state.powerLifecycle={known:true,generation:3,suspendSerial:1,observedNotificationSequence:ready?2:1,
   publicationRevision:ready?3:2,phase:ready?'ready':'suspended',hardwareWritesAllowed:ready,notificationPending:false};
  requestSharedPowerLifecycleReconcile('fixture-common-startup');
 },
 failPreparationWrite:false,
 replaceBootChoice(){document={...document,boot:'steam',bootEnabled:true,revision:document.revision+1};},
 replaceInputAtSameRevision(){document.global.input={...document.global.input,mouse:document.global.input.mouse==='off'?'joyxoff':'off'};},
 setWallpaper(enabled:boolean){document.global.steamWallpaper.enabled=enabled;},
 setGyroFixture(motion:Record<string,unknown>){
  document.global.gyro.motion=copy(motion);
 },
 setIncompleteCommon(){
  document.unresolvedGlobal=['softwareLaunch','audioOptimization','display'];
  document.global.softwareLaunch={paths:[],delay:7};
  document.global.audioOptimization={};
 },
 setSmtFixture(value:string,silent=false){
  Object.assign(support,{smt:{state:'supported',reason:'fixture'}});
  settings.performanceSchedule.hyperThreadPolicy=value;
  if(silent)return;
  window.dispatchEvent(new CustomEvent('performance-schedule:changed',{detail:{hyperThreadPolicy:value}}));
 },
 setGlobalAudio(enabled:boolean){document.global.audioOptimization.enabled=enabled;},
 setGlobalMonitor(preferences:BootModeDocument['global']['monitor']['preferences']){document.global.monitor.preferences=copy(preferences);},
 setGlobalPerformance(value:BootModeDocument['global']['performance']){document.global.performance=copy(value);},
 setScenePerformance(mode:keyof BootModeDocument['scenes'],value:BootModeDocument['global']['performance']){document.scenes[mode].overrides.performance=copy(value);},
 markUnresolvedPerformance(){document.unresolvedGlobal=['performance'];},
});
export async function loadBootModes(options:any={}){if((window as any).__bootUnsupportedVersion)throw new BootSettingsVersionError('fixture incompatible version');const captured=options.overviewOnly&&memory.snapshotNextOverviewRead?copy(document):null;if(options.overviewOnly)memory.snapshotNextOverviewRead=false;if(options.overviewOnly){memory.overviewReads++;if(memory.holdNextOverviewRead||(window as any).__bootHoldInitialOverview){memory.holdNextOverviewRead=false;(window as any).__bootHoldInitialOverview=false;await new Promise<void>(resolve=>memory.releaseOverviewRead=resolve);memory.releaseOverviewRead=null;}if((window as any).__bootFailNextOverviewRead){(window as any).__bootFailNextOverviewRead=false;throw Error('fixture overview read failure');}}else {memory.editorReads++;if(memory.holdNextEditorRead){memory.holdNextEditorRead=false;await new Promise<void>(resolve=>memory.releaseEditorRead=resolve);memory.releaseEditorRead=null;}if(memory.failNextEditorRead){memory.failNextEditorRead=false;throw Error('fixture editor refresh failure');}}return {document:copy(captured??document),startupResult:startupResult?copy(startupResult):undefined,apps:copy(apps),requiresCapture:options.overviewOnly&&memory.requiresCapture,support:options.overviewOnly||options.editorOnly?{}:copy(support)};}
export async function saveBootModes(draft:any,expected=draft.revision,_initialSource?:unknown,origin?:BootModeDocument,openingHudTiming?:string){if((window as any).__bootUnsupportedVersion)throw new BootSettingsVersionError('fixture incompatible version');memory.calls.push({op:'save',expected,revision:document.revision,openingHudTiming});if(memory.holdNextSave){memory.holdNextSave=false;await new Promise<void>(resolve=>memory.releaseSave=resolve);memory.releaseSave=null;}if(memory.failNextSave){memory.failNextSave=false;throw new Error('fixture save failure');}if(!origin||origin.revision!==expected||expected!==document.revision||!sameBootModeEditableContent(origin,document))throw new Error('fixture revision conflict');document={...copy(draft),current:document.current,boot:document.boot,bootEnabled:document.bootEnabled,activeSnapshot:copy(document.activeSnapshot),revision:document.revision+1};return copy(document);}
export async function chooseBootMode(id:any,draft:any,enabled=true){
 if(draft.revision!==document.revision)throw new Error('fixture revision conflict');
 memory.calls.push({op:'choose',id,enabled});
 document={...copy(draft),current:document.current,activeSnapshot:copy(document.activeSnapshot),boot:id,bootEnabled:enabled,revision:document.revision+1};
 if((window as any).__bootMemory.failPreparationWrite){
  (window as any).__bootMemory.failPreparationWrite=false;
  document.bootNotice='开机准备处理中；尚未确认全部启动配置';
  throw Error('fixture preparation write failure');
 }
 delete document.bootNotice;
 const notice=memory.nextBootNotice;
 memory.nextBootNotice='';
 if(notice)document.bootNotice=notice;
 const steps=Object.fromEntries(BOOT_PREPARATION_STEPS.map(step=>[step,
  id==='global'&&step!=='steam'?{state:'skipped'}:notice&&step==='steam'?{state:'failed',detail:notice}:{state:'confirmed',observed:{fixture:true}},
 ])) as BootModePreparation['steps'];
 document.preparation={schema:1,mode:id,enabled,revision:document.revision,observedBoot:null,status:notice?'partial':'prepared',steps};
 return copy(document);
}
export async function applyBootMode(id:any,draft:any,options:any={}){memory.applyAttempts.push({id,startup:options?.startup});if(options?.startup!==true)throw new Error('模式仅在重启后的下次开机应用');if(draft.revision!==document.revision)throw new Error('fixture revision conflict');memory.calls.push({op:'apply',id});document={...copy(draft),current:id,revision:document.revision+1};return {document:copy(document),receipt:{mode:id,applied:[],skipped:[],pending:[]}};}
// Preparing next boot never probes the live Steam/Xbox connection.
export async function bootModeConnections(_id:string){
 memory.connectionQueries++;
 const rows=connectionFixture.useMockRows?copy(memory.connections):[];
 if(connectionFixture.hold){
  connectionFixture.hold=false;
  await new Promise<void>(resolve=>connectionFixture.release=resolve);
  connectionFixture.release=null;
 }
 return rows;
}
export async function addBootSharedApplication(name:string,path:string,expected:typeof apps,isCurrent?:()=>boolean){
 const key=(value:string)=>value.trim().replace(/\//g,'\\').toLowerCase();
 if(expected.some(app=>key(app.path)===key(path)))throw Error('该应用已在全局快捷应用库中，请直接选择联动。');
 if(isCurrent&&!isCurrent())return;
 if(JSON.stringify(expected)!==JSON.stringify(apps))throw Error('应用列表已在别处更新，请重新读取后再修改');
 apps.push({name,path});
 const saved=copy(apps);
 const controls=memory as typeof memory & {holdNextAppReceipt?:boolean;releaseAppReceipt?:()=>void};
 if(controls.holdNextAppReceipt){controls.holdNextAppReceipt=false;await new Promise<void>(resolve=>controls.releaseAppReceipt=resolve);delete controls.releaseAppReceipt;}
 return saved;
}

export async function readBootModeSupport(category?:string){
 memory.supportReads.push(category||'all');
 if(memory.holdSupportCategory===category){memory.holdSupportCategory='';await new Promise<void>(resolve=>memory.releaseSupportRead=resolve);memory.releaseSupportRead=null;}
 const keys=category==='performance'?['hybridCores','performance','smt','charge','fan']:category==='input'?['gyro']:category?[]:Object.keys(support);
 return Object.fromEntries(keys.filter(key=>key in support).map(key=>[key,copy(support[key])]));
}
