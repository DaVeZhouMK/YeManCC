<script setup lang="ts">
import BootModesPanel from '@/components/BootModesPanel.vue';
import SettingsSections from '@/components/SettingsSections.vue';
import IntegratedPage from '@/components/IntegratedPage.vue';
import Toggle from '@/components/Toggle.vue';
import InlineIcon from '@/components/InlineIcon.vue';
import {computed,ref,reactive,onMounted,onUnmounted,onActivated,onDeactivated,inject,watch,type Ref} from 'vue';
import {bindScheduledTaskPower,captureTaskBatchPower,taskExists,toggleTask,searchState,openSearchFolder,openStartupTaskTool,readBootMirrorState,setBootMirrorPreference,BOOT_MIRROR_CHANGED_EVENT,readHardwareGpuSchedule,writeHardwareGpuSchedule,readBootRtssState,toggleBootRtss,deleteAllYemanTasks,restoreAllYemanTasks} from '@/bridge/yeman';
import {isUiVisible,onUiVisibilityChange} from '@/bridge/uiLifecycle';
import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,onSharedPowerLifecycle,sharedPowerOperationKey} from '@/bridge/powerLifecycleState';
import {DESKTOP_MODE_BOOT_TASK,DESKTOP_MODE_BOOT_CHANGED_EVENT,setDesktopModeStartup} from '@/bridge/desktopModeStartup';
import {NETWORK_ACCELERATION_BOOT_CHANGED_EVENT,readNetworkAccelerationStartup,setNetworkAccelerationStartup,maintainNetworkAccelerationStartup,type NetworkMaintenanceOperation,type NetworkMaintenanceSlot} from '@/bridge/networkAccelerationStartup';
import {readSettingsSection,saveSettingsSection,saveFanBootPreference,readPersistedSteamOverlayBoot} from '@/bridge/settingsRepository';
import {readGameBarControllerEnabled,setGameBarControllerEnabled,GAME_BAR_CONTROLLER_CHANGED_EVENT} from '@/bridge/gameBarControllerStartup';
import {captureKeyFeedbackControlChange,type KeyFeedbackSwitchCommit} from '@/bridge/keyFeedback';
const desktopBootOn=ref(false),bootOn=ref(false),fanControlOnBoot=ref(false),rtssBootOn=ref(false),steamCommunityBoot=ref(false);
const desktopBootKnown=ref(false),networkBootKnown=ref(false),rtssBootKnown=ref(false),bootMirrorKnown=ref(false);
const logonTaskKnown=reactive({energyStar:false,cleanMem:false});
const steamOverlayOnBoot=ref(true);
let steamOverlayReadbackPending=false,steamOverlayReading=false;
const gameBarControllerOn=ref(false),gameBarControllerKnown=ref(false);
const hardwareGpuSchedule=ref(false),gpuScheduleKnown=ref(false),gpuScheduleReadFailed=ref(false);

const gpuScheduleDescription=computed(()=>{
 const state=gpuScheduleReadFailed.value?'状态读取失败，请重新进入页面重试；':!gpuScheduleKnown.value?'正在读取系统状态；':`当前设置：${hardwareGpuSchedule.value?'开启':'关闭'}；`;
 return state+'通常建议开启，AMD Ryzen AI Max 385 / Max+ 388、395 建议关闭';
});
const tasks=reactive({energyStar:false,cleanMem:false});type TaskKey=keyof typeof tasks;
type TaskSwitchKey=TaskKey|'boot'|'desktop'|'network'|'rtss'|'gpu';
type TaskPresentationPower=NonNullable<ReturnType<typeof scheduledTaskPresentationPower>>;
const taskSwitchOrigin:Partial<Record<TaskSwitchKey,TaskPresentationPower>>={};
function taskSwitchState(key:TaskSwitchKey,known:boolean,origin?:TaskPresentationPower){
 taskSwitchOrigin[key]=known?origin:undefined;
 if(key==='boot')bootMirrorKnown.value=known;
 else if(key==='desktop')desktopBootKnown.value=known;
 else if(key==='network')networkBootKnown.value=known;
 else if(key==='rtss')rtssBootKnown.value=known;
 else if(key==='gpu')gpuScheduleKnown.value=known;
 else logonTaskKnown[key]=known;
}
function beginTaskSwitch(key:TaskSwitchKey){
 const origin=taskSwitchOrigin[key];
 if(busy.value||!canRefresh()||!origin)return;
 if(origin.current()){
  try{return {origin,permit:bindScheduledTaskPower(captureTaskBatchPower(),origin.publicationRevision)};}
  catch{/* The displayed state can only be renewed by a new read. */}
 }
 taskSwitchState(key,false);void refresh();
}
const searchSt=ref<'hidden'|'trimmed'|'full'|null>(null);
let searchPresentationCurrent:(()=>boolean)|undefined;
const busy=ref(false),errMsg=ref(''),taskToolsMsg=ref('');
const refreshReadFailed=ref(false);
const startupError=computed(()=>errMsg.value||(refreshReadFailed.value?'部分通用启动状态未能读取，可收回后重新打开。':''));
const bootRetry = ref<boolean | null>(null);
let bootRetryCurrent:(()=>boolean)|undefined;
const networkMaintenanceSlot=ref<NetworkMaintenanceSlot>(0);
const networkMaintenancePending=ref<{operation:NetworkMaintenanceOperation;slot:NetworkMaintenanceSlot;
  power:NonNullable<ReturnType<typeof scheduledTaskPresentationPower>>}|null>(null);
const networkMaintenanceOutcome=ref<{ok:boolean;text:string}|null>(null);
let networkMaintenanceFlight:AbortController|undefined;
const networkMaintenanceNames=['Steamcommunity302 V15','Steamcommunity_302'] as const;
let startupFeedbackEpoch=0;
let fanBootSettingRevision=0,desktopBootSettingRevision=0,networkBootSettingRevision=0,steamOverlayBootRevision=0,gameBarControllerRevision=0,refreshRevision=0;
let gameBarPresentationCurrent:(()=>boolean)|undefined;
let gameBarSubmission: { current: () => boolean } | undefined;
function scheduledTaskPresentationPower(){
 const origin=getSharedPowerLifecycle();
 const permit=captureSharedPowerPublicationPermit();
 if(!origin||!permit)return;
 const {current,wire:{powerScope,powerPublicationRevision:publicationRevision}}=permit;
 return {origin,powerScope,publicationRevision,current,check(){if(!current())throw Error('开机任务状态未确认');}};
}
function invalidateScheduledTaskPresentation(){
 refreshReadFailed.value=false;
 searchPresentationCurrent=undefined;
 searchSt.value=null;
 gameBarPresentationCurrent=undefined;
 gameBarControllerKnown.value=false;
 gpuScheduleReadFailed.value=false;
 for(const key of ['boot','desktop','rtss','network','gpu','energyStar','cleanMem'] as const)taskSwitchState(key,false);
 if(bootRetryCurrent?.()===false){bootRetry.value=null;bootRetryCurrent=undefined;}
}
// Read-only presentation demand. Writes and their readbacks remain independent.
let refreshActive=false,refreshStopped=false,refreshDirty=false;
let refreshFlight:Promise<void>|null=null;
let refreshVisible=isUiVisible();
let stopRefreshVisibility:(()=>void)|undefined,stopScheduledTaskPower:(()=>void)|undefined;
function canRefresh(){return !refreshStopped&&refreshActive&&isUiVisible();}
function ownsStartupFeedback(epoch:number){return epoch===startupFeedbackEpoch&&canRefresh();}
function ownStartupSwitch(commit:KeyFeedbackSwitchCommit):KeyFeedbackSwitchCommit{
 return (value,accepted,power)=>{
  if(busy.value)return;
  const epoch=startupFeedbackEpoch;
  return commit(value,()=>{if(ownsStartupFeedback(epoch))accepted();},power);
 };
}
function drainRefresh():Promise<void>{
 if(refreshFlight)return refreshFlight;
 if(!refreshDirty||!canRefresh()||busy.value)return Promise.resolve();
 refreshFlight=Promise.resolve().then(async()=>{
  try{
   while(refreshDirty&&canRefresh()&&!busy.value){
    refreshDirty=false;
    await readRefresh();
   }
  }finally{
   refreshFlight=null;
   if(refreshDirty&&canRefresh()&&!busy.value)void drainRefresh();
  }
 });
 return refreshFlight;
}
function refresh():Promise<void>{
 if(refreshStopped)return Promise.resolve();
 ++refreshRevision;
 refreshDirty=true;
 return drainRefresh();
}
watch(busy,value=>{
 if(value){
  ++refreshRevision;
  if(refreshFlight)refreshDirty=true;
 }else void drainRefresh();
},{flush:'sync'});
async function readRefresh(){
 const revision=++refreshRevision,fanRevision=fanBootSettingRevision,desktopRevision=desktopBootSettingRevision,networkRevision=networkBootSettingRevision,overlayRevision=steamOverlayBootRevision,gameBarRevision=gameBarControllerRevision;
 const power=scheduledTaskPresentationPower();
 const taskRead=<T,>(read:(origin:NonNullable<typeof power>)=>Promise<T>)=>power?read(power):Promise.reject(Error('开机任务状态未确认'));
 const results=await Promise.allSettled([taskRead(p=>taskExists('节能-能源之星',p)),taskRead(p=>taskExists('内存-开机自动内存清理并关闭',p)),taskRead(readNetworkAccelerationStartup),taskRead(searchState),taskRead(readBootMirrorState),taskRead(readBootRtssState),readSettingsSection<{fanControl?:boolean;steamOverlayOnBoot?:boolean}>('startupDesired'),taskRead(readHardwareGpuSchedule),taskRead(p=>taskExists(DESKTOP_MODE_BOOT_TASK,p)),taskRead(readGameBarControllerEnabled)]);
 if(revision!==refreshRevision||!canRefresh()||busy.value)return;
 const [energy,memory,community,search,boot,rtss,fan,gpu,desktop,gameBar]=results;
 const taskCurrent=power?.current()===true;
 taskSwitchState('energyStar',taskCurrent&&energy.status==='fulfilled',power);
 taskSwitchState('cleanMem',taskCurrent&&memory.status==='fulfilled',power);
 if(taskCurrent&&energy.status==='fulfilled')tasks.energyStar=energy.value;
 if(taskCurrent&&memory.status==='fulfilled')tasks.cleanMem=memory.value;
 if(networkRevision===networkBootSettingRevision){
  taskSwitchState('network',taskCurrent&&community.status==='fulfilled',power);
  if(taskCurrent&&community.status==='fulfilled')steamCommunityBoot.value=community.value;
 }
 searchSt.value=taskCurrent&&search.status==='fulfilled'?search.value:null;
 searchPresentationCurrent=searchSt.value===null?undefined:power?.current;
 taskSwitchState('boot',taskCurrent&&boot.status==='fulfilled',power);if(taskCurrent&&boot.status==='fulfilled')bootOn.value=boot.value;
 taskSwitchState('rtss',taskCurrent&&rtss.status==='fulfilled',power);if(taskCurrent&&rtss.status==='fulfilled')rtssBootOn.value=rtss.value;
 if(fanRevision===fanBootSettingRevision&&fan.status==='fulfilled')fanControlOnBoot.value=fan.value.fanControl===true;
 if(taskCurrent&&!steamOverlayReadbackPending&&overlayRevision===steamOverlayBootRevision&&fan.status==='fulfilled')steamOverlayOnBoot.value=fan.value.steamOverlayOnBoot===undefined||fan.value.steamOverlayOnBoot===true;
 taskSwitchState('gpu',taskCurrent&&gpu.status==='fulfilled',power);
 gpuScheduleReadFailed.value=taskCurrent&&gpu.status==='rejected';
 if(taskCurrent&&gpu.status==='fulfilled')hardwareGpuSchedule.value=gpu.value;
 if(desktopRevision===desktopBootSettingRevision){taskSwitchState('desktop',taskCurrent&&desktop.status==='fulfilled',power);if(taskCurrent&&desktop.status==='fulfilled')desktopBootOn.value=desktop.value;}
 if(gameBarRevision===gameBarControllerRevision){
  gameBarControllerKnown.value=taskCurrent&&gameBar.status==='fulfilled';
  gameBarPresentationCurrent=gameBarControllerKnown.value?power?.current:undefined;
  if(taskCurrent&&gameBar.status==='fulfilled')gameBarControllerOn.value=gameBar.value;
 }
 refreshReadFailed.value=fan.status==='rejected'||(taskCurrent&&results.some(result=>result.status==='rejected'));
}
async function onDesktopBootToggle(v:boolean,accepted:()=>void) {
 if(!desktopBootKnown.value)return;
 return commitTaskSwitch('desktop', '桌面模式开机设置失败', v, async permit=>{
  ++desktopBootSettingRevision;
  await setDesktopModeStartup(v,permit);return v;
 },value=>{desktopBootOn.value=value;},accepted);
}
async function onBootToggle(v: boolean, accepted: () => void) {
  if (!bootMirrorKnown.value) return;
  const operation = beginTaskSwitch('boot');
  if (!operation) return;
  const {origin,permit} = operation;
  bootRetry.value = null;bootRetryCurrent = undefined;
  errMsg.value = '';
  busy.value = true;
  try {
    const observed = await setBootMirrorPreference(v,permit);
    if (!origin.current() || !canRefresh()) { taskSwitchState('boot',false);void refresh();return; }
    bootOn.value = observed;
    taskSwitchState('boot',true,origin);
    if (observed === v) accepted();
  } catch (e) {
    if (origin.current()) { bootRetry.value = v;bootRetryCurrent = origin.current; }
    errMsg.value = '设置控制中心开机启动失败：' + (e as Error).message;
    // A read can show a partial commit, but may not renew the original retry.
    taskSwitchState('boot',false);
    void refresh();
  } finally {
    busy.value = false;
  }
}

function retryBootToggle(event: MouseEvent) {
  const requested = bootRetry.value;
  if (requested === null || busy.value || !bootMirrorKnown.value || !canRefresh()) return;
  if (!bootRetryCurrent?.()) { bootRetry.value=null;bootRetryCurrent=undefined;return; }
  const confirm = captureKeyFeedbackControlChange(event);
  if (!confirm) return;
  const epoch = startupFeedbackEpoch;
  return onBootToggle(requested, () => {
    if (ownsStartupFeedback(epoch)) confirm('DefaultOk');
  });
}

function reconcileSteamOverlayBoot(){
 if(!steamOverlayReadbackPending||steamOverlayReading||busy.value||!canRefresh())return;
 const permit=captureSharedPowerPublicationPermit();
 if(!permit)return;
 const epoch=startupFeedbackEpoch;
 const check=()=>{if(!permit.current())throw Error('STEAM_OVERLAY_BOOT_POWER_SUPERSEDED');};
 steamOverlayReading=true;
 void readPersistedSteamOverlayBoot(check, permit.wire).then(saved=>{
  if(!permit.current()||!ownsStartupFeedback(epoch))return;
  ++steamOverlayBootRevision;
  steamOverlayOnBoot.value=saved;
  steamOverlayReadbackPending=false;
 }).catch(()=>{/* Wait for another Ready or presentation edge; never replay a write. */}).finally(()=>{
  steamOverlayReading=false;
  if(!permit.current()||epoch!==startupFeedbackEpoch)reconcileSteamOverlayBoot();
 });
}
async function onSteamOverlayBootToggle(v:boolean,accepted:()=>void):Promise<void>{
 if(busy.value||!canRefresh())return;
 if(steamOverlayReadbackPending){reconcileSteamOverlayBoot();return;}
 const permit=captureSharedPowerPublicationPermit();
 if(!permit)return;
 const epoch=startupFeedbackEpoch;
 const ownsFeedback=()=>permit.current()&&ownsStartupFeedback(epoch);
 const check=()=>{if(!permit.current())throw Error('STEAM_OVERLAY_BOOT_POWER_SUPERSEDED');};
 ++steamOverlayBootRevision;errMsg.value='';busy.value=true;
 steamOverlayReadbackPending=true;
 try{
  await saveSettingsSection('startupDesired',{steamOverlayOnBoot:v},undefined,undefined,check,permit.wire);
  check();
  const saved=await readPersistedSteamOverlayBoot(check, permit.wire);
  if(!ownsFeedback())return;
  steamOverlayOnBoot.value=saved;
  steamOverlayReadbackPending=false;
  if(saved===v)accepted();
  else errMsg.value='Steam 游戏中界面开机设置回读不一致';
 }catch(error){if(ownsFeedback())errMsg.value='Steam 游戏中界面开机设置失败：'+(error as Error).message;}
 finally{busy.value=false;reconcileSteamOverlayBoot();}
}
async function onGameBarControllerToggle(v:boolean,accepted:()=>void):Promise<void>{
 if(busy.value||!gameBarControllerKnown.value)return;
 const current=gameBarPresentationCurrent;
 if(current?.()!==true){gameBarControllerKnown.value=false;void refresh();return;}
 const submission={current};
 gameBarSubmission=submission;
 ++gameBarControllerRevision;
 errMsg.value='';
 busy.value=true;
 try{
  await setGameBarControllerEnabled(v); // The owner already verified the Windows value using the original publication.
  if(gameBarSubmission!==submission)return;
  if(!current()){gameBarControllerKnown.value=false;void refresh();return;}
  gameBarControllerOn.value=v;
  gameBarControllerKnown.value=true;
  gameBarPresentationCurrent=current;
  accepted();
 }
 catch(error){
  if(gameBarSubmission!==submission)return;
  if(!current()){gameBarControllerKnown.value=false;void refresh();return;}
  errMsg.value='Game Bar 手柄入口：'+(error as Error).message;
  gameBarControllerKnown.value=false;
  void refresh(); // Independent presentation read, never completion of this attempt.
 }finally{
  if(gameBarSubmission===submission)retireGameBarSubmission();
 }
}
function retireGameBarSubmission(){
 if(!gameBarSubmission)return;
 gameBarSubmission=undefined;
 busy.value=false;
}
function onGameBarControllerChanged(event:Event):void{
 const enabled=(event as CustomEvent<{enabled?:unknown}>).detail?.enabled;
 if(typeof enabled!=='boolean')return;
 if(gameBarSubmission)return;
 ++gameBarControllerRevision;
 gameBarPresentationCurrent=undefined;
 gameBarControllerKnown.value=false;
 void refresh();
}
async function onFanControlBootToggle(v: boolean, accepted: () => void): Promise<void> {
  if (busy.value) return;
  fanBootSettingRevision += 1;
  errMsg.value = '';
  const prev = fanControlOnBoot.value;
  fanControlOnBoot.value = v;
  busy.value = true;
  try {
    const receipt = await saveFanBootPreference(prev, v);
    fanControlOnBoot.value = receipt.enabled;
    if (receipt.changed) accepted();
  } catch (e) {
    fanControlOnBoot.value = prev;
    errMsg.value = '风扇控制开机启动设置失败：' + (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function commitTaskSwitch(key:TaskSwitchKey, failure:string, requested:boolean,
 mutate:(permit:ReturnType<typeof captureTaskBatchPower>)=>Promise<boolean>, show:(value:boolean)=>void, accepted:()=>void){
 const operation=beginTaskSwitch(key);
 if(!operation)return;
 const {origin,permit}=operation;
 errMsg.value='';busy.value=true;
 try{
  const result=await mutate(permit);
  if(!origin.current()||!canRefresh()){taskSwitchState(key,false);void refresh();return;}
  show(result);taskSwitchState(key,true,origin);
  if(result===requested)accepted();
 }catch(error){
  errMsg.value=failure+'：'+(error as Error).message;
  taskSwitchState(key,false);void refresh(); // Independent read, never feedback for this write.
 }finally{busy.value=false;}
}
async function toggleTaskSafe(name: string, on: boolean, key: TaskKey, accepted: () => void) {
 if(!logonTaskKnown[key])return;
 return commitTaskSwitch(key,'任务计划操作失败（需管理员权限）',on,async permit=>{
  const applied=await toggleTask(name,on,permit);
  const readback=await taskExists(name,permit);
  if(applied!==on||readback!==on)throw Error('任务状态未确认');
  return readback;
 },value=>{tasks[key]=value;},accepted);
}

type StartupToolResult = { accepted: boolean; message?: string };
async function runStartupTool(event: MouseEvent, failure: string,
  perform: (permit: ReturnType<typeof captureTaskBatchPower>) => Promise<StartupToolResult>, refreshTasks = false) {
  if (busy.value || !canRefresh()) return;
  const origin = scheduledTaskPresentationPower();
  if (!origin) return;
  let permit: ReturnType<typeof captureTaskBatchPower>;
  try { permit = bindScheduledTaskPower(captureTaskBatchPower(), origin.publicationRevision); }
  catch { return; }
  const confirm = captureKeyFeedbackControlChange(event);
  if (!confirm) return;
  const epoch = startupFeedbackEpoch;
  busy.value = true;
  errMsg.value = '';
  if (refreshTasks) taskToolsMsg.value = '';
  const ownsResult = () => origin.current() && ownsStartupFeedback(epoch);
  try {
    const result = await perform(permit);
    if (!ownsResult()) return;
    if (result.message !== undefined) taskToolsMsg.value = result.message;
    if (result.accepted) confirm('DefaultOk');
  } catch (e) {
    if (ownsResult()) errMsg.value = failure + '：' + (e as Error).message;
  } finally {
    if (refreshTasks) void refresh();
    busy.value = false;
    if (refreshTasks) window.dispatchEvent(new CustomEvent('ipc:gamepad.refresh'));
  }
}

function openBootTaskTool(event: MouseEvent) {
  return runStartupTool(event, '打开开机启动调节程序失败', async permit => {
    if (await openStartupTaskTool(permit) !== true) throw new Error('系统未接受启动请求');
    return { accepted: true };
  });
}

function closeAllYemanTasks(event: MouseEvent) {
  return runStartupTool(event, '关闭全部任务失败', async permit => {
    bootRetry.value = null;
    const count = await deleteAllYemanTasks(permit);
    return { accepted: count > 0, message: count > 0 ? `已删除「野蛮优化整合系统」目录中的 ${count} 个任务。` : '当前没有任务可关闭。' };
  }, true);
}

function restoreAllTasks(event: MouseEvent) {
  return runStartupTool(event, '恢复全部任务失败', async permit => {
    bootRetry.value = null;
    const result = await restoreAllYemanTasks(permit);
    const message = result.failed.length
      ? `已恢复 ${result.imported} 个任务，${result.failed.length} 个任务失败：${result.failed.join('、')}`
      : `已从 PowerControl 恢复 ${result.imported} 个任务。`;
    return { accepted: result.failed.length === 0 && result.imported > 0, message };
  }, true);
}

async function onHardwareGpuSchedule(v: boolean, accepted: () => void) {
 if(!gpuScheduleKnown.value)return;
 return commitTaskSwitch('gpu','硬件加速GPU计划设置失败',v,async permit=>{
  if(await writeHardwareGpuSchedule(v,permit)!==true)throw Error('注册表写入或回读验证失败');
  return v;
 },value=>{
  hardwareGpuSchedule.value=value;
  errMsg.value='硬件加速GPU计划已更新，重启电脑后生效';
 },accepted);
}

async function onSteamCommunityBoot(v: boolean, accepted: () => void) {
 if(!networkBootKnown.value)return;
 return commitTaskSwitch('network','Steamcommunity_302 开机启动设置失败',v,async permit=>{
  ++networkBootSettingRevision;
  await setNetworkAccelerationStartup(v,permit);return v;
 },value=>{steamCommunityBoot.value=value;},accepted);
}

function requestNetworkMaintenance(operation:NetworkMaintenanceOperation){
  if(busy.value||!canRefresh())return;
  const power=scheduledTaskPresentationPower();
  networkMaintenancePending.value=power?{operation,slot:networkMaintenanceSlot.value,power}:null;
}
function retireNetworkMaintenanceIntent(){
  networkMaintenancePending.value=null;
  networkMaintenanceFlight?.abort(); // Before IPC submission only; never suppress its terminal receipt.
}
function onNetworkMaintenanceToggle(event:Event){
  if(!(event.currentTarget as HTMLDetailsElement).open)retireNetworkMaintenanceIntent();
}
async function confirmNetworkMaintenance(){
  const request=networkMaintenancePending.value;
  if(!request||busy.value||!canRefresh())return;
  networkMaintenancePending.value=null;
  // A confirmation visible before sleep cannot authorize work after wake.
  if(!request.power.current())return;
  const controller=new AbortController();networkMaintenanceFlight=controller;
  ++networkBootSettingRevision;
  taskSwitchState('network',false);
  networkMaintenanceOutcome.value=null;busy.value=true;
  try{
    const result=await maintainNetworkAccelerationStartup(request.operation,request.slot,controller.signal,request.power.origin);
    const name=networkMaintenanceNames[request.slot];
    networkMaintenanceOutcome.value={ok:result.ok,text:result.ok
      ? `${name} 的任务定义已${request.operation==='migrate'?'迁移':'回滚'}。未启动任务。`
      : `${name} 的任务维护未完成（${result.status}）。可能已有部分变更，请先检查任务状态；不会自动重试。`};
  }catch(error){
    networkMaintenanceOutcome.value={ok:false,text:(error as Error).message};
  }finally{
    networkMaintenanceFlight=undefined;
    // Read-only refresh, including partial outcomes; never submit another write.
    busy.value=false;
    void refresh();
  }
}
async function onBootRtssToggle(v: boolean, accepted: () => void) {
 if(!rtssBootKnown.value)return;
 return commitTaskSwitch('rtss','开机启动 RTSS 监控设置失败',v,permit=>toggleBootRtss(v,permit),
  value=>{rtssBootOn.value=value;},accepted);
}

function onSearch(event: MouseEvent) {
  if (searchSt.value === null || searchSt.value === 'hidden') return;
  const current = searchPresentationCurrent;
  if (current?.() !== true) {
    searchSt.value = null;
    void refresh();
    return;
  }
  return runStartupTool(event, '打开搜索维护目录失败', async permit => {
    if (await openSearchFolder(current, permit) !== true) throw new Error('系统未接受启动请求');
    return { accepted: true };
  });
}
const startupSwitch = {
 boot:ownStartupSwitch(onBootToggle),desktop:ownStartupSwitch(onDesktopBootToggle),
 steam:ownStartupSwitch(onSteamOverlayBootToggle),gameBar:ownStartupSwitch(onGameBarControllerToggle),
 fan:ownStartupSwitch(onFanControlBootToggle),rtss:ownStartupSwitch(onBootRtssToggle),
 energy:ownStartupSwitch((v,accepted)=>toggleTaskSafe('节能-能源之星',v,'energyStar',accepted)),
 memory:ownStartupSwitch((v,accepted)=>toggleTaskSafe('内存-开机自动内存清理并关闭',v,'cleanMem',accepted)),
 network:ownStartupSwitch(onSteamCommunityBoot),gpu:ownStartupSwitch(onHardwareGpuSchedule),
};
const globalRefreshKey=inject<Ref<number>>('globalRefreshKey');if(globalRefreshKey)watch(globalRefreshKey,()=>{void refresh();});
function onBootMirrorChanged(){taskSwitchState('boot',false);void refresh();}
function onDesktopModeBootChanged(event:Event){const value=(event as CustomEvent<{enabled:boolean}>).detail?.enabled;if(typeof value==='boolean'){++desktopBootSettingRevision;taskSwitchState('desktop',false);void refresh();}}
function onNetworkAccelerationBootChanged(event:Event){const value=(event as CustomEvent<{enabled:boolean}>).detail?.enabled;if(typeof value==='boolean'){++networkBootSettingRevision;taskSwitchState('network',false);void refresh();}}
onMounted(()=>{
 let observedScope: string | undefined, observedPublication: number | undefined;
 stopScheduledTaskPower=onSharedPowerLifecycle(state=>{
  const intent=networkMaintenancePending.value;
  if(intent&&!intent.power.current())networkMaintenancePending.value=null;
  const next=state.known===true&&!state.scopeReadbackPending?sharedPowerOperationKey(state):undefined;
  const publication=next?state.publicationRevision:undefined;
  if(next===observedScope&&publication===observedPublication)return;
  observedScope=next;observedPublication=publication;
  invalidateScheduledTaskPresentation();
  if(gameBarSubmission?.current()===false)retireGameBarSubmission();
  if(next){reconcileSteamOverlayBoot();void refresh();}
 },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:reconcileSteamOverlayBoot});
 stopRefreshVisibility=onUiVisibilityChange(state=>{
  if(refreshVisible===state.visible)return;
  refreshVisible=state.visible;
  if(!state.visible){startupFeedbackEpoch++;retireNetworkMaintenanceIntent();retireGameBarSubmission();}
  else reconcileSteamOverlayBoot();
  void refresh();
 });
 window.addEventListener(BOOT_MIRROR_CHANGED_EVENT,onBootMirrorChanged);window.addEventListener(DESKTOP_MODE_BOOT_CHANGED_EVENT,onDesktopModeBootChanged);window.addEventListener(NETWORK_ACCELERATION_BOOT_CHANGED_EVENT,onNetworkAccelerationBootChanged);window.addEventListener(GAME_BAR_CONTROLLER_CHANGED_EVENT,onGameBarControllerChanged);});
onUnmounted(()=>{retireNetworkMaintenanceIntent();retireGameBarSubmission();refreshStopped=true;refreshActive=false;refreshDirty=false;refreshRevision++;stopRefreshVisibility?.();stopScheduledTaskPower?.();window.removeEventListener(BOOT_MIRROR_CHANGED_EVENT,onBootMirrorChanged);window.removeEventListener(DESKTOP_MODE_BOOT_CHANGED_EVENT,onDesktopModeBootChanged);window.removeEventListener(NETWORK_ACCELERATION_BOOT_CHANGED_EVENT,onNetworkAccelerationBootChanged);window.removeEventListener(GAME_BAR_CONTROLLER_CHANGED_EVENT,onGameBarControllerChanged);});
onActivated(()=>{if(refreshStopped||refreshActive)return;refreshActive=true;reconcileSteamOverlayBoot();void refresh();});
onDeactivated(()=>{retireNetworkMaintenanceIntent();retireGameBarSubmission();startupFeedbackEpoch++;refreshActive=false;refreshRevision++;refreshDirty=true;});
</script>

<template>
<IntegratedPage class="boot-startup-page" title="开机模式" hide-heading><div class="page startup-sections" data-gp-scope="power-startup"><BootModesPanel/><section class="boot-common-startup"><header class="boot-common-heading"><h2>通用开机启动</h2></header><div v-if="startupError" class="err-bar">{{startupError}}</div><div v-if="taskToolsMsg" class="info-bar">{{taskToolsMsg}}</div>
 <section class="settings-section-panel" aria-label="启动服务" data-boot-startup-group="services"><div class="startup-setting-list"><Toggle :model-value="bootOn" label="YeManCC野蛮系统控制中心" :description="bootMirrorKnown ? '开机启动此程序，推荐开启' : '开机任务状态未确认'" :disabled="busy || !bootMirrorKnown" :commit="startupSwitch.boot"/>
  <button v-if="bootRetry !== null && bootMirrorKnown" type="button" class="mini-btn boot-retry-btn" :disabled="busy"
    data-key-feedback-own-cue @click="retryBootToggle">{{ bootRetry ? '重试启用控制中心开机启动' : '重试停用控制中心开机启动' }}</button><Toggle :model-value="desktopBootOn" label="全局桌面模式" :description="desktopBootKnown ? '开启后解决桌面模式显示异常，推荐开启' : '任务状态未确认'" :disabled="busy || !desktopBootKnown" :commit="startupSwitch.desktop"/><Toggle :model-value="steamOverlayOnBoot" label="游戏中启用 Steam 界面" description="三点菜单呼出必备；关闭后不显示 SteamOS 界面，推荐开启" :disabled="busy" :commit="startupSwitch.steam"/><Toggle :model-value="gameBarControllerOn" label="允许手柄打开 Game Bar" description="开启后可能导致 Steam 右下角弹出 Xbox 控制器错误提示，推荐关闭" :disabled="busy || !gameBarControllerKnown" :commit="startupSwitch.gameBar"/><Toggle
        :model-value="fanControlOnBoot"
        label="风扇控制"
        description="开机应用风扇挡位并启动"
        color="accent"
        :disabled="busy"
        :commit="startupSwitch.fan"
      />
<Toggle
        :model-value="rtssBootOn"
        label="RTSS 监控"
        :description="rtssBootKnown ? '帧率锁定需要，推荐开启' : '开机任务状态未确认'"
        color="accent"
        :disabled="busy || !rtssBootKnown"
        :commit="startupSwitch.rtss"
      />
<Toggle :model-value="tasks.energyStar" label="能源之星" :description="logonTaskKnown.energyStar ? '开机为软件启用节能标识，推荐开启' : '开机任务状态未确认'" color="accent" :disabled="busy || !logonTaskKnown.energyStar" :commit="startupSwitch.energy" />
<Toggle :model-value="tasks.cleanMem" label="清理一次内存" :description="logonTaskKnown.cleanMem ? '开机执行一次内存清理，推荐开启' : '开机任务状态未确认'" color="accent" :disabled="busy || !logonTaskKnown.cleanMem" :commit="startupSwitch.memory" />

<Toggle :model-value="steamCommunityBoot" label="网络加速" :description="networkBootKnown ? '后台运行 Steam 网络加速，可能影响其他网络加速软件' : '开机任务状态未确认'" color="accent" :disabled="busy || !networkBootKnown" :commit="startupSwitch.network" />
<details class="network-task-maintenance" @toggle="onNetworkMaintenanceToggle">
  <summary>网络加速任务维护</summary>
  <p v-if="networkMaintenanceOutcome" role="status" :class="networkMaintenanceOutcome.ok ? 'info-bar' : 'err-bar'">{{networkMaintenanceOutcome.text}}</p>
  <p>唤醒后和 GamingHome 自动启动网络加速时，只使用已迁移的启用任务。若仍在使用旧任务，请先迁移当前启用的任务。</p>
  <p>仅修改所选开机任务及其配套任务定义，不会启动程序。回滚需要该任务原有的受保护备份。</p>
  <template v-if="networkMaintenancePending">
    <p role="status">确认{{networkMaintenancePending.operation==='migrate'?'迁移':'回滚'}} {{networkMaintenanceNames[networkMaintenancePending.slot]}}？</p>
    <button class="task-tool-btn" type="button" :disabled="busy" @click="confirmNetworkMaintenance">确认维护</button>
    <button class="task-tool-btn" type="button" :disabled="busy" @click="networkMaintenancePending=null">取消</button>
  </template>
  <template v-else>
    <label>目标任务 <select v-model="networkMaintenanceSlot" :disabled="busy">
      <option :value="0">Steamcommunity302 V15</option>
      <option :value="1">Steamcommunity_302</option>
    </select></label>
    <button class="task-tool-btn" type="button" :disabled="busy" @click="requestNetworkMaintenance('migrate')">迁移任务定义</button>
    <button class="task-tool-btn" type="button" :disabled="busy" @click="requestNetworkMaintenance('rollback')">回滚任务定义</button>
  </template>
</details>
<Toggle class="gpu-schedule-setting" :model-value="hardwareGpuSchedule" label="硬件加速GPU计划" :description="gpuScheduleDescription" color="accent" :disabled="busy || !gpuScheduleKnown" :commit="startupSwitch.gpu" /></div></section>
 <section class="settings-section-panel" aria-label="系统工具" data-boot-startup-group="tools"><header class="settings-section-heading"><h3><InlineIcon name="tools"/>系统工具</h3></header><div class="startup-setting-list"><div class="row">
        <span><InlineIcon name="search" /> Windows 任务栏搜索</span>
        <button class="mini-btn" :disabled="busy || searchSt===null || searchSt==='hidden'" data-key-feedback-own-cue @click="onSearch">{{searchSt===null?'状态未确认':searchSt==='hidden'?'不可用':searchSt==='trimmed'?'恢复搜索':'精简搜索'}}</button>
      </div></div><h4 class="startup-tools-title">任务计划维护</h4><div class="task-tools" aria-label="任务计划批量管理">
        <button class="task-tool-btn" :disabled="busy" data-key-feedback-own-cue @click="openBootTaskTool">打开启动管理</button>
        <button class="task-tool-btn danger" :disabled="busy" data-key-feedback-own-cue @click="closeAllYemanTasks">关闭全部任务</button>
        <button class="task-tool-btn" :disabled="busy" data-key-feedback-own-cue @click="restoreAllTasks">恢复全部任务</button>
      </div></section>
 </section></div></IntegratedPage>
</template>

<style scoped>
.network-task-maintenance{padding:9px 0;font-size:12px;color:var(--text-dim)}
.network-task-maintenance summary{cursor:pointer}
.network-task-maintenance .task-tool-btn{margin:4px 8px 0 0}
/* Async read receipts must not anchor the shared scrollport to lower startup controls. */
.boot-startup-page{overflow-anchor:none}

.boot-common-heading{display:flex;align-items:center;margin:6px 0 11px}.boot-common-heading h2{font-size:17px;margin:0}
.boot-common-startup{margin-top:14px!important;padding-top:12px!important}.settings-section-panel{min-width:0;margin:0 0 10px;padding:10px;border:1px solid var(--border);border-radius:9px;background:var(--console-surface,var(--bg-panel))}.settings-section-heading{padding-bottom:8px;margin-bottom:4px;border-bottom:1px solid var(--border)}.settings-section-heading h3{display:flex;align-items:center;gap:7px;font-size:16px;margin:0;color:var(--text)}.settings-section-heading :deep(.inline-icon){color:var(--accent)}
.boot-common-startup :deep(.toggle-desc){display:block;font-size:12px;line-height:1.5;margin-top:3px;color:var(--text-dim)}
.boot-common-startup :deep(.startup-setting-list>.toggle-row){padding:9px 0;min-width:0;gap:8px}.boot-common-startup .task-tools{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.boot-common-startup .task-tool-btn{text-align:center;font-size:14px;padding:7px 5px}.boot-common-startup .startup-tools-title{font-size:14px;margin:10px 0 6px}.boot-common-startup .row{display:flex;justify-content:space-between;gap:12px}.boot-common-startup .mini-btn{font-size:14px;white-space:nowrap;min-width:110px;text-align:center}

.boot-common-startup{margin-top:8px;border-top:1px solid var(--border);padding-top:10px}.boot-common-startup>summary{cursor:pointer;font-size:13px;color:var(--text-dim);padding:8px 0}

.startup-input-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 0}
.startup-input-row>span{flex:0 0 auto;font-size:12px}
.startup-input-row :deep(.dd){width:180px;max-width:55%;flex:0 1 180px}
.startup-input-row.disabled>span{opacity:.45}

.steam-xbox-title {
  font-size: 16px;
  font-weight: 700;
}
.steam-xbox-subtitle {
  margin: 0 0 8px;
  color: var(--text-dim);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
}
.page {
  padding-bottom: 20px;
}
.info-bar {
  background: rgba(46, 166, 255, 0.12);
  border: 1px solid rgba(46, 166, 255, 0.4);
  color: #7dd3fc;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.4;
}
.err-bar {
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.4;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.small {
  font-size: 11px;
  margin: 0 0 8px;
}
.task-tools {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin: 10px 0;
}
.task-tool-btn {
  min-width: 0;
  min-height: var(--btn-min-h);
  padding: 6px 5px;
  border: 1px solid rgba(46, 166, 255, 0.45);
  border-radius: var(--radius-ctrl);
  background: rgba(46, 166, 255, 0.08);
  color: var(--accent);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.25;
  cursor: pointer;
}
.task-tool-btn.danger {
  border-color: rgba(229, 72, 77, 0.45);
  background: rgba(229, 72, 77, 0.08);
  color: #ff9ea1;
}
.task-tool-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.task-tool-btn:focus-visible {
  box-shadow: var(--focus-ring);
}
.mini-btn {
  background: var(--bg-input);
  color: var(--text);
  border: 1px solid #2a3342;
  border-radius: 6px;
  padding: 5px 8px;
  font-size: 11px;
  cursor: pointer;
  max-width: 200px;
  text-align: right;
}
.boot-retry-btn{margin:4px 0 8px}
.mini-btn:focus-visible {
  box-shadow: var(--focus-ring);
}
</style>

<style>
.startup-sections .startup-setting-list>.toggle-row{padding:11px 0!important;margin:0!important;border-bottom:1px solid rgba(146,169,198,.11);border-radius:0!important;background:transparent!important}.startup-sections .startup-setting-list>.toggle-row:last-child{border-bottom:0}.startup-sections .toggle-row .toggle-label{font-size:14px!important}.startup-sections .toggle-row .toggle-desc{font-size:12px!important;line-height:1.5!important}
.startup-sections .startup-input-row{padding:14px 0;border-bottom:1px solid rgba(146,169,198,.12)}.startup-sections .startup-input-row>span{font-size:14px}.startup-sections .startup-input-row .dd{max-width:62%;width:190px;flex-basis:190px}.startup-sections .startup-input-row .dd-trigger{min-height:40px!important}
.startup-input-banner{display:flex;align-items:center;gap:12px;padding:18px 0 12px;color:var(--accent)}.startup-input-banner>svg{width:34px;height:34px}.startup-input-banner b{font-size:14px}.startup-input-banner p{font-size:12px;color:var(--text-dim);margin:4px 0 0;line-height:1.6}
.startup-tools-title{font-size:14px;margin:18px 0 10px;color:var(--text)}.startup-sections .task-tools{grid-template-columns:1fr;gap:8px}.startup-sections .task-tool-btn{font-size:13px;min-height:39px;text-align:left;padding:8px 12px}.startup-sections .row{padding:12px 0;margin:0;font-size:14px}.startup-sections .mini-btn{font-size:13px;min-height:36px}

</style>
