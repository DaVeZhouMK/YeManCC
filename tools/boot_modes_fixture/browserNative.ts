// Browser IO is a closed memory boundary. Actual Vue controls and gamepad engine stay intact.
export * from './runtimePorts';
import {calls,record,copy,settings,state,invoke as invokeRuntimePort,updateSettings as updateRuntimeSettings} from './runtimePorts';
import type {UiScopedSwitch} from '@/bridge/uiSettings';
import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,sharedPowerWriteScope} from '@/bridge/powerLifecycleState';
export function captureTaskBatchPower(signal?:AbortSignal){
 const permit=captureSharedPowerPublicationPermit();
 if(!permit)throw Error('No fixture power permit');
 const check=()=>{if(signal?.aborted||!permit.current())throw Error('Fixture power permit retired');};
 check();
 return {powerScope:permit.wire.powerScope,publicationRevision:permit.wire.powerPublicationRevision,check,async confirm(){check();}};
}
export function bindScheduledTaskPower(power:ReturnType<typeof captureTaskBatchPower>,revision=power.publicationRevision){
 const check=()=>{power.check();if(power.publicationRevision!==revision)throw Error('Wrong fixture power publication');};
 return {...power,check,async confirm(){check();await power.confirm();check();}};
}
// The page begins after the separately exercised startup pass has disabled the shortcut.
state.gameBarControllerWindows=0;
export const registry={
 async read(root:string,path:string,name:string){record('common.read.registry',{root,path,name});if(root!=='HKCU'||path!=='Software\\Microsoft\\GameBar'||name!=='UseNexusForGameBarEnabled')throw Error('Unexpected browser registry target');return state.gameBarControllerWindows;},
 async write(root:string,path:string,name:string,value:number){record('common.write.registry',{root,path,name,value});if(root!=='HKCU'||path!=='Software\\Microsoft\\GameBar'||name!=='UseNexusForGameBarEnabled'||![0,1].includes(value))throw Error('Unexpected browser registry write');state.gameBarControllerWindows=value;return true;},
 async readGameBarController(scope:readonly number[],revision:number){if(!['1:0:0','2:0:0'].includes(scope.join(':'))||revision!==1)throw Error('Missing Game Bar read scope');return registry.read('HKCU','Software\\Microsoft\\GameBar','UseNexusForGameBarEnabled');},
 async writeGameBarController(enabled:boolean,scope:readonly number[],revision:number){if(scope.join(':')!=='1:0:0'||revision!==1)throw Error('Missing Game Bar power scope');return registry.write('HKCU','Software\\Microsoft\\GameBar','UseNexusForGameBarEnabled',Number(enabled));}
};
export const isNativeRuntime=true;
export const on=(event:string,fn:any)=>{const cb=(e:any)=>fn(e.detail);window.addEventListener('ipc:'+event,cb);return()=>window.removeEventListener('ipc:'+event,cb);};
export const emitNativeEvent=(event:string,value:any)=>record('event.'+event,value);
export const windowApi={async controllerEditorWidth(owner:string,enabled:boolean,factor:number){record('window.editorWidth',{owner,enabled,factor,collapsedWidth:window.__bootShellGeometry().stageWidth*window.__bootShellGeometry().scale,expandedWidth:Math.min(innerWidth,window.__bootShellGeometry().stageWidth*window.__bootShellGeometry().scale*factor)});return {ok:true};},async minimize(){record('window.minimize');},async setPerformanceEditorWidth(...args:any[]){record('window.width',args);return {ok:true};}};
export const app={exit:async()=>record('app.exit')};
export const oemKeysGet=async()=>({ok:true,available:false,keys:[],buttons:[],definitions:[],observed:[]});
export const setShortcutRecording=async()=>({ok:true});
export const summonGet=async()=>({enabled:false,button:'guide',holdMs:500});
export const summonSet=async()=>({ok:true});
export const isUiVisible=()=>true;
export const getUiVisibilityState=()=>({visible:true,phase:'active',generation:1});
export const onUiVisibilityChange=()=>()=>{};
export const residentNavigationRoutes=(routes:any)=>routes;
export const useVirtualTargetPolicy=()=>({value:(window as any).__bootDeck===true?{steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'}:null});
export const currentVirtualTargetPolicy=()=>null;
export const virtualTargetOptions=(items:any)=>items;
export const virtualTargetSelectionError=()=>null;
export const virtualTargetShortcutError=()=>null;
export const requireVirtualTargetAllowed=()=>{};
export const STEAM_DECK_SELF_OUTPUT_MESSAGE='真实 Steam Deck 不可选择 SteamDeck 虚拟输出';
export const subscribePolicyGameStatus=()=>()=>{};
export const ROUTES=[{path:'/boot',title:'开机模式'}];
export const getSettingsSnapshot=async()=>copy(settings);
export const getCachedSettings=()=>copy(settings);
export const subscribeSettings=()=>()=>{};
export const fs=new Proxy({}, {get:(_target,key)=>async()=>{throw new Error('Unexpected memory filesystem call: '+String(key));}});
export const settingsStore=new Proxy({}, {get:(_target,key)=>async()=>{throw new Error('Unexpected settings store call: '+String(key));}});
import {ref} from 'vue';
export const fanNavigationLevel=null;
export const topMonitorData=ref({tdpW:15,freqMhz:2800,tempC:55,hasBattery:true,chargeW:-8,batteryPercent:75});
export const startTopMonitor=async()=>{};
export const stopTopMonitor=async()=>{};
export const readTopMonitor=async()=>topMonitorData.value;
export const setTopMonitorData=(value:any)=>topMonitorData.value=value;
export const registerScheduledTask=(_name:any,_interval:any,run:any)=>{void run();return()=>{};};
export const currentName=ref('Fixture music');
export const hasFolder=ref(false);
export const playing=ref(false);
export const initMusic=async()=>{};
export const chooseFolder=async()=>{};
export const togglePlay=async()=>{};
export const refreshGameStatus=async()=>null;
export const refreshGameStatusStrict=async()=>null;
export const refreshSummonedGameStatus=async()=>null;
export const subscribeGameStatus=()=>()=>{};
export const detectedGameName=(game:any)=>game?.name||'';
export const detectGame=async()=>null;
export const getCurrentGame=()=>null;
export const isCurrentGameTarget=()=>false;
export const validateGameTarget=async()=>null;
// Actual PowerView's common-startup ports: every read/write is isolated and journalled.
export const BOOT_MIRROR_CHANGED_EVENT='boot-mirror-changed-fixture';
let networkTaskPresent=1,networkTaskEnabled=1;
export async function createTask(name:string){
 if(name!=='Steamcommunity_302'||networkTaskPresent)throw Error('Unexpected network task creation');
 record('common.write.networkTask.create',name);networkTaskPresent=networkTaskEnabled=2;return true;
}
// Browser-only ports. Never open an OS picker or execute a selected path.
export const STEAM_ADDONS=[
 {key:'steamscale',name:'小黄鸭缩放插帧（Lossless Scaling）',exe:'C:/fixture/LosslessScaling.exe'},
 {key:'steamcheat',name:'游戏修改器合集（Game-Cheats-Manager）',exe:'C:/fixture/Game Cheats Manager.exe'}
];
export const dialog={async openFile(){record('fixture.picker');return null;}};
export async function launchSteamAddon(exe:string,options:any){
 if(!options?.userInitiated||!options.isCurrent())return false;
 record('fixture.launch',exe);options.onNativeDispatch?.();options.onDispatched?.();return true;
}
export async function invoke(command:string,args:any){
 if(command==='cpu.topology'&&state.ccdTopology){record('fixture.ccdProbe',args);return copy(state.ccdTopology);}
 if(command==='steam.links.config.get' && !args?.key && (window as any).__holdCommonRead){
  (window as any).__holdCommonRead=false;
  await new Promise<void>(resolve=>{(window as any).__releaseCommonRead=resolve;});
 }
 if(command==='steam.links.config.edit'){
  record('fixture.linkedEdit',args);
  const config=await invokeRuntimePort('steam.links.config.get',{});
  const row=args.op==='fixed'?config.fixed[args.key]:config.custom.find((item:any)=>item.id===args.id);
  if(!row?.token||row.token!==args.expected)return {status:'conflict'};
  if(args.op==='delete')config.custom=config.custom.filter((item:any)=>item.id!==args.id);
  else {row.enabled=args.enabled;row.token='fixture:'+args.requestId;}
  state.commonApps=config;
  if(args.key==='steamscale'){state.addon=args.enabled;state.linkedToken=row.token;}
  return {status:'applied',key:args.key,id:args.id,row:args.op==='delete'?null:row};
 }
 if(command!=='updateAccel.bootTask')return invokeRuntimePort(command,args);
 if('enabled' in args){record('common.write.networkTask',args);networkTaskEnabled=args.enabled?(networkTaskPresent&1||networkTaskPresent&2):0;}
 else if('restore' in args){if(args.expectedPresent!==networkTaskPresent||args.expectedEnabled!==networkTaskEnabled||args.expectedCoordinated!==0)return {ok:false};record('common.write.networkTask',args);networkTaskEnabled=args.restore;}
 else record('common.read.networkTask');
 return {ok:true,present:networkTaskPresent,enabled:networkTaskEnabled,coordinated:0};
}
export const DESKTOP_MODE_BOOT_TASK='桌面模式-开机设置为桌面模式';
export async function taskExists(name:string){
 record('common.read.taskExists',name);
 if(name!==DESKTOP_MODE_BOOT_TASK)return false;
 if((window as any).__bootCommonFixture?.desktopReadFailure)throw Error('fixture scheduler read failed');
 return state.legacyDesktop===true;
}
export async function searchState(){record('common.read.searchState');return 'full';}
export async function readBootMirrorState(){record('common.read.bootMirror');return (window as any).__bootCommonFixture?.taskOn === true;}
export async function readBootRtssState(){record('common.read.rtss');return false;}
export async function readHardwareGpuSchedule(){record('common.read.gpuSchedule');return false;}
export {getSettingsRecoveryState} from './runtimePorts';
export async function readSettingsSection(section:string){
 record('common.read.settings',section);
 if(section==='performanceSchedule'&&(window as any).__bootMemory?.holdSmtRead){
  const m=(window as any).__bootMemory,prior=copy(settings[section]);
  m.holdSmtRead=false;
  await new Promise<void>(resolve=>m.releaseSmtRead=resolve);
  delete m.releaseSmtRead;
  return prior;
 }
 if(section==='startupDesired')Object.assign(calls[calls.length-1],{readyAtRead:!!captureSharedPowerPublicationPermit()});
 return copy(settings[section]||{});
}
export async function readPersistedDynamicBackgroundEnabled(){return (await readSettingsSection('ui')).dynamicBackgroundEnabled===true;}
async function readScopedUiPreferences(check:()=>void){
 check();
 const ui=await readSettingsSection('ui');
 check();
 return ui;
}
export async function readPersistedWindowPlacement(check:()=>void){
 return (await readScopedUiPreferences(check)).windowPlacement==='left'?'left':'right';
}
export async function readPersistedBootBackground(_check:()=>void,_owner:unknown):Promise<never>{
 throw Error('Boot background owner read is outside this browser fixture scope');
}
export async function readPersistedWallpaperDownloadCpuThreshold(check:()=>void){
 return (await readScopedUiPreferences(check)).steamWallpaperDownloadCpuThreshold;
}
export async function readPersistedWallpaperDownloadSwitches(check:()=>void){
 const ui=await readScopedUiPreferences(check);
 return {steamWallpaperBackgroundDownload:ui.steamWallpaperBackgroundDownload!==false,steamWallpaperPauseOnBattery:ui.steamWallpaperPauseOnBattery===true};
}
export async function readPersistedBootSteamWallpaper(check:()=>void){
 const ui=await readScopedUiPreferences(check);
 return {steamDynamicWallpaperEnabled:ui.steamDynamicWallpaperEnabled!==false,steamWallpaperBackgroundDownload:ui.steamWallpaperBackgroundDownload!==false,
  steamWallpaperDownloadCpuThreshold:ui.steamWallpaperDownloadCpuThreshold};
}
export async function readPersistedSteamOverlayBoot(check:()=>void){
 check();
 const {steamOverlayOnBoot}=await readSettingsSection('startupDesired');
 check();
 return steamOverlayOnBoot===undefined||steamOverlayOnBoot===true;
}
export async function readPersistedUiScopedSwitch(key:UiScopedSwitch,check:()=>void){
 const value=(await readScopedUiPreferences(check))[key];
 if(key==='radialTestingEnabled')return value===true;
 return key==='floatingSummonEnabled'||key==='videoBatteryPause'||key==='trainerAutoPrepare'
  ?value!==false:value===undefined||value===true;
}
export async function saveWallpaperPosition(){throw Error('Wallpaper position is outside this fixture scope');}
export async function saveWallpaperTuning(){throw Error('Wallpaper tuning is outside this fixture scope');}
export async function saveSettingsSection(section:string,value:any,_generation?:number,_origin?:unknown,check?:()=>void){
 check?.();
 record('common.write.settings',{section,value});
 const fixture=(window as any).__bootCommonFixture;
 if(fixture)await fixture.save(section,value);
 settings[section]={...settings[section],...copy(value)};
}
export async function updateSettings(...args:Parameters<typeof updateRuntimeSettings>){
 const [mutator,options,scope]=args;
 const draft=copy(settings);
 if(scope){
  scope.check();await mutator(draft);await scope.confirm();scope.check();
  if(draft.startupDesired?.gameBarControllerOnBoot!==settings.startupDesired?.gameBarControllerOnBoot){
   await saveSettingsSection('startupDesired',{gameBarControllerOnBoot:draft.startupDesired.gameBarControllerOnBoot});return copy(settings);
  }
 }
 return updateRuntimeSettings(mutator,options,scope);
}
export async function saveFanBootPreference(expected:boolean,enabled:boolean){
 record('common.write.fanBoot',{expected,enabled});
 const fixture=(window as any).__bootCommonFixture;
 const changed=fixture ? await fixture.save('startupDesired',{fanControl:enabled},expected) : true;
 settings.startupDesired={...settings.startupDesired,fanControl:enabled};
 return {changed,enabled};
}
export async function toggleTask(name:string,enabled:boolean){record('common.write.task',{name,enabled});if(name==='桌面模式-开机设置为桌面模式')state.legacyDesktop=enabled;return enabled;}
export async function toggleBootMirror(enabled:boolean){
 record('common.write.bootMirror',enabled);
 const fixture=(window as any).__bootCommonFixture;
 return fixture ? await fixture.applyTask(enabled) : enabled;
}
export async function setBootMirrorPreference(enabled:boolean){
 const observed=await toggleBootMirror(enabled);
 if(observed!==enabled)throw Error('Task state did not match');
 await saveSettingsSection('startupDesired',{bootControlCenter:observed});
 return observed;
}
export async function toggleBootRtss(enabled:boolean){record('common.write.rtss',enabled);return enabled;}
export async function writeHardwareGpuSchedule(enabled:boolean){record('common.write.gpuSchedule',enabled);return true;}
export async function openSearchFolder(){record('common.write.searchFolder');return true;}
export async function openStartupTaskTool(){record('common.write.startupTaskTool');return true;}
export async function deleteAllYemanTasks(){record('common.write.deleteTasks');return 1;}
export async function restoreAllYemanTasks(){record('common.write.restoreTasks');return {imported:1,failed:[]};}

// Same inert error shape as the production IPC module; browser IO remains isolated.
export class IpcTimeoutError extends Error {
  readonly code = 'IPC_TIMEOUT';
  constructor(readonly command:string) { super(`IPC command timed out: ${command}`); }
}

export const onSettingsCacheCleared=()=>()=>{};
export async function getContinuousPerformanceSnapshot(scope:string,_side:unknown,_game:unknown,access:string){
 const fixture=(window as any).__bootMemory?.smtPort;
 if(!fixture||scope!=='global'||access!=='read-only')throw Error('Browser fixture has no live CPU');
 const hyperThreadMode=settings.performanceSchedule.hyperThreadPolicy;
 if(fixture.holdRead)await new Promise<void>(resolve=>fixture.releaseRead=resolve);
 return {smtAvailable:true,hyperThreadMode,identity:{scope,hyperThreadMode}};
}
export async function updateContinuousPerformanceControls(identity:any,patch:any,current:()=>boolean){
 const fixture=(window as any).__bootMemory?.smtPort;
 if(!fixture||identity.scope!=='global'||!current()||identity.hyperThreadMode!==settings.performanceSchedule.hyperThreadPolicy||
    Object.keys(patch).join()!=='hyperThreadMode'||!['default','off'].includes(patch.hyperThreadMode))
  throw Error('Browser fixture forbids live CPU changes');
 fixture.writes.push(patch.hyperThreadMode);
 (window as any).__bootMemory.setSmtFixture(patch.hyperThreadMode);
 if(fixture.holdResult)await new Promise<void>(resolve=>fixture.releaseResult=resolve);
 return {hyperThreadMode:patch.hyperThreadMode};
}
