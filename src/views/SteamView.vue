<script setup lang="ts">
// [AI:USER:STEAM] 点击启动/切换→请求所选Steam界面；等待确认、运行中、模式未知与失败分别呈现，不把请求成功当模式已切换。
// 联动项按用户选择生效，切页不代表关闭Steam；后台下载/动态壁纸与Steam模式分别设置。
// 修改先查 STEAM-UPGRADE.md 的现行入口；用户动作不能推导为自动重启Steam/游戏，具体执行读现有桥接和原生实现。
import IntegratedPage from '@/components/IntegratedPage.vue';
import SettingsSections from '@/components/SettingsSections.vue';
import SectionIcon from '@/components/SettingsSectionIcon.vue';
import SteamQuickMenuDemo from '@/components/SteamQuickMenuDemo.vue';
import {steamGrid,resolveSteamGrid} from '@/bridge/wallpaperModes';
onMounted(resolveSteamGrid);
import { powerSourceMode } from '@/bridge/powerSource';
const galleryVisible = ref(false);
const galleryReady = ref(isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle()));
const steamSections = [
  {id:'library', title:'大屏游戏', description:'', icon:'gamepad'},
  {id:'theme', title:'主题', description:'', icon:'grid'},
  {id:'integration', title:'插件商店', description:'', icon:'storefront'},
];
let steamSectionFeedbackEpoch=0;
function retireSteamSectionFeedback(){++steamSectionFeedbackEpoch;}
import { computed, ref, nextTick, onMounted, onBeforeUnmount, onActivated, onDeactivated, inject, watch, type Ref } from 'vue';
import Toggle from '@/components/Toggle.vue';
import SteamWallpaperPlaybackToggle from '@/components/SteamWallpaperPlaybackToggle.vue';
import Dropdown from '@/components/Dropdown.vue';
import { captureKeyFeedbackAction, captureKeyFeedbackPopupActivation, sendKeyFeedback } from '@/bridge/keyFeedback';
import { topGamepadModal } from '@/gamepad/controlScope';
import {getUiSetting,setUiScopedSwitch,refreshUiScopedSwitch,setUiWallpaperDownloadCpuThreshold,refreshUiWallpaperDownloadCpuThreshold} from '@/bridge/uiSettings';
import {setWallpaperBatteryPreference} from '@/bridge/wallpaperPowerPolicy';
import {sharedGameMedia,steamWallpaperEnabled,setSteamWallpaperEnabled} from '@/bridge/sharedGameMedia';
import {gameMediaDownloads,backgroundDownloadEnabled,downloadDescription,accelerationWaitCount} from '@/bridge/gameMediaDownloads';
const downloadCpuThreshold=ref(getUiSetting('steamWallpaperDownloadCpuThreshold'));
const downloadCpuBusy=ref(false),downloadCpuError=ref(false);
const controllerCursorHide=ref(getUiSetting('steamControllerCursorHide'));
const controllerCursorBusy=ref(false),controllerCursorError=ref('');
const menuGameIdRepair=ref(getUiSetting('steamMenuGameIdRepair'));
const menuGameIdBusy=ref(false),menuGameIdError=ref('');
const optiClientLink = ref(getUiSetting('steamOptiClientLink'));
const optiLinkBusy = ref(false), optiLinkError = ref('');
const steamIntegrationPreferences = {
  steamOptiClientLink: { value: optiClientLink, busy: optiLinkBusy, error: optiLinkError, pending: false },
  steamMenuGameIdRepair: { value: menuGameIdRepair, busy: menuGameIdBusy, error: menuGameIdError, pending: false },
  steamControllerCursorHide: { value: controllerCursorHide, busy: controllerCursorBusy, error: controllerCursorError, pending: false },
};
let steamSettingsSection = '';
function selectSteamSettingsSection(section: string) {
  steamSettingsSection = section;
  retireSteamSectionFeedback();
  reconcileSteamIntegrationPreferences();
  reconcileWallpaperDownloadPreferences();
}
function reconcileSteamIntegrationPreferences() {
  if (!steamActive || !isUiVisible() || steamSettingsSection !== 'library') return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = steamSectionFeedbackEpoch;
  for (const key of Object.keys(steamIntegrationPreferences) as (keyof typeof steamIntegrationPreferences)[]) {
    const target = steamIntegrationPreferences[key];
    if (!target.pending || target.busy.value) continue;
    target.busy.value = true;
    void refreshUiScopedSwitch(key, permit).then(saved => {
      if (!permit.current() || epoch !== steamSectionFeedbackEpoch || !steamActive || !isUiVisible()) return;
      target.value.value = saved;
      target.pending = false;
    }).catch(() => { /* Keep the pending read for the next Ready or activation. */ }).finally(() => {
      target.busy.value = false;
      if (!permit.current() || epoch !== steamSectionFeedbackEpoch) reconcileSteamIntegrationPreferences();
    });
  }
}
async function changeSteamIntegrationPreference(key: keyof typeof steamIntegrationPreferences, enabled: boolean, accepted: () => void) {
  const target = steamIntegrationPreferences[key];
  if (target.busy.value || !steamActive || !isUiVisible() || steamSettingsSection !== 'library') return;
  if (target.pending) { reconcileSteamIntegrationPreferences(); return; }
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = steamSectionFeedbackEpoch;
  const current = () => permit.current() && epoch === steamSectionFeedbackEpoch && steamActive && isUiVisible();
  target.busy.value = target.pending = true;
  target.error.value = '';
  try {
    const saved = await setUiScopedSwitch(key, enabled, permit);
    if (!permit.current()) return;
    target.value.value = saved;
    target.pending = false;
    if (!current()) return;
    if (saved === enabled) accepted();
    else target.error.value = '设置保存回读不一致';
  } catch (error) {
    if (current()) target.error.value = String(error instanceof Error ? error.message : error);
  } finally {
    target.busy.value = false;
    reconcileSteamIntegrationPreferences();
  }
}
async function changeOptiClientLink(enabled:boolean, accepted:()=>void){
  await changeSteamIntegrationPreference('steamOptiClientLink', enabled, accepted);
}
async function changeMenuGameIdRepair(enabled:boolean, accepted:()=>void){
  await changeSteamIntegrationPreference('steamMenuGameIdRepair', enabled, accepted);
}
async function changeControllerCursorHide(enabled:boolean, accepted:()=>void){
  await changeSteamIntegrationPreference('steamControllerCursorHide', enabled, accepted);
}
// This menu issues a single Steam action, never a synced YMCC preference.
import { steamSettings } from '@/bridge/steamSettings';
const controllerToastBusy=ref(false);
const controllerToastOptions=[
  {value:'hide',label:'隐藏弹窗'},
  {value:'show',label:'显示弹窗'},
];
async function changeControllerToast(value:string|number,accepted:()=>void){
  if(controllerToastBusy.value||!steamActive||!isUiVisible()||steamSettingsSection!=='library'||
     (value!=='hide'&&value!=='show'))return;
  const state=steamUiState.value;
  if(steamStateStale.value||!state?.known||!state.running||!state.pid||state.birth==='0'||!state.observedAccount){
    showNotice('请先登录 Steam，待账号确认后重试。');return;
  }
  const permit=captureSharedPowerPublicationPermit();
  if(!permit){showNotice('电源状态尚未就绪，请稍后重试。');return;}
  const epoch=steamSectionFeedbackEpoch;
  const current=()=>permit.current()&&epoch===steamSectionFeedbackEpoch&&steamActive&&isUiVisible()&&
    steamUiState.value?.pid===state.pid&&steamUiState.value.birth===state.birth&&
    steamUiState.value.observedAccount===state.observedAccount&&!steamStateStale.value;
  controllerToastBusy.value=true;
  try{
    const enabled=value==='show';
    const reply=await steamSettings.setControllerToast({enabled,pid:state.pid,birth:state.birth,account:state.observedAccount},permit.wire);
    if(!current())return;
    if(reply?.ok!==true||reply.via!=='live'||reply.enabled!==enabled)throw Error('unconfirmed');
    accepted();
    showNotice(enabled?'Steam 已确认显示控制器连接和断开弹窗。':'Steam 已确认隐藏控制器连接和断开弹窗。');
  }catch{
    if(current())showNotice('未确认更改，请在 Steam 通知设置中核对。');
  }finally{controllerToastBusy.value=false;}
}
const downloadCpuOptions=[10,15,20,30,50].map(value=>({value,label:value+'%'}));
async function changeDownloadCpuThreshold(value:string|number, accepted:()=>void){
  if(downloadCpuBusy.value||!canUseWallpaperDownloadPreferences())return;
  if(wallpaperDownloadReadback.has('cpu')){reconcileWallpaperDownloadPreferences();return;}
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  const threshold=Number(value);
  const sectionEpoch=steamSectionFeedbackEpoch;
  const current=()=>permit.current()&&sectionEpoch===steamSectionFeedbackEpoch&&canUseWallpaperDownloadPreferences();
  downloadCpuBusy.value=true;downloadCpuError.value=false;
  let confirmed=false;
  try{
    const saved=await setUiWallpaperDownloadCpuThreshold(threshold,permit);
    if(!permit.current())return;
    downloadCpuThreshold.value=saved;
    confirmed=saved===threshold;
    if(current())downloadCpuError.value=!confirmed;
  }catch{if(current())downloadCpuError.value=true;}
  finally{
    if(!permit.current())wallpaperDownloadReadback.add('cpu');
    downloadCpuBusy.value=false;
    if(!permit.current())reconcileWallpaperDownloadPreferences();
  }
  if(confirmed){
    // Dropdown checks its rendered disabled state before playing the cue.
    await nextTick();
    if(current()&&!downloadCpuBusy.value&&downloadCpuThreshold.value===threshold)accepted();
  }
}
const wallpaperDownloadEnabled=ref(backgroundDownloadEnabled());
const wallpaperDownloadSettingBusy=ref(false),wallpaperDownloadSettingError=ref('');
const wallpaperDownloads=ref(gameMediaDownloads.state);const wallpaperDownloadBusy=ref(false),wallpaperDownloadError=ref('');
const wallpaperManualActive=computed(()=>Number(wallpaperDownloads.value.manualUntil||0)>Date.now());
const queueCount = computed(() => {
  const state = wallpaperDownloads.value;
  if (state.checkpointReadable === false || wallpaperInventoryPending.value) return '';
  if (wallpaperManualActive.value && state.manualTotal) return (state.manualCompleted || 0) + ' / ' + state.manualTotal;
  return state.total ? (state.completed || 0) + ' / ' + state.total : '';
});
const queueDetail = computed(() => {
  const detail = downloadDescription(wallpaperDownloads.value);
  if (!queueCount.value) return detail;
  return detail.split(' · ').filter(part => part !== queueCount.value).join(' · ');
});
const wallpaperInventoryPending=computed(()=>Number(wallpaperDownloads.value.manualUntil||0)>Date.now()&&Number(wallpaperDownloads.value.inventoryAwaitUntil||0)>Date.now()&&wallpaperDownloads.value.inventoryReadyId!==wallpaperDownloads.value.inventoryRequestId);
async function requestWallpaperDownloads(event:MouseEvent){
  if(wallpaperDownloadBusy.value)return;
  const cancel=wallpaperManualActive.value, prior=wallpaperDownloads.value.manualRequestId;
  const acknowledge=captureKeyFeedbackAction(event), target=event.currentTarget as HTMLElement;
  const sectionEpoch=steamSectionFeedbackEpoch;
  const permit = cancel ? null : captureSharedPowerPublicationPermit();
  if (!cancel && !permit) {
    wallpaperDownloadError.value = '电源状态未确认，暂时无法开始补齐';
    return;
  }
  const current = () => sectionEpoch === steamSectionFeedbackEpoch && steamActive && isUiVisible() &&
    target.isConnected && (cancel || permit?.current() === true);
  wallpaperDownloadBusy.value=true;wallpaperDownloadError.value='';
  try{
    if(cancel&&!prior){wallpaperDownloadError.value='未确认当前补齐批次';return;}
    const result=cancel?await gameMediaDownloads.cancelManual(prior!):await gameMediaDownloads.requestNow();
    if(!current()||!result)return;
    const receipt=result?.manualReceipt;
    const accepted=receipt?.action===(cancel?'cancel':'start')&&typeof receipt.requestId==='string'&&receipt.requestId!==''&&
      (cancel?receipt.requestId===prior:receipt.requestId!==prior);
    if(!accepted){wallpaperDownloadError.value=cancel?'未确认停止本轮补齐':'未确认开始补齐';return;}
    const state=gameMediaDownloads.state;
    // Even the snapshot packaged with this reply can already belong to a successor.
    if((result.manualRequestId&&result.manualRequestId!==receipt.requestId)||
       (Number(state.statusRevision||0)>Number(result.statusRevision||0)&&state.manualRequestId!==receipt.requestId))return;
    acknowledge?.();
  }catch(error){if(current())wallpaperDownloadError.value=String(error instanceof Error?error.message:error);}
  finally{wallpaperDownloadBusy.value=false;}
}
let stopWallpaperDownloads:(()=>void)|null=null;
const wallpaperDownloadReadback=new Set<'download'|'cpu'>();
function canUseWallpaperDownloadPreferences(){
  return steamActive&&isUiVisible()&&steamSettingsSection==='integration';
}
function reconcileWallpaperDownloadPreferences(){
  if(!wallpaperDownloadReadback.size||!canUseWallpaperDownloadPreferences())return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  for(const key of wallpaperDownloadReadback){
    const busy=key==='cpu'?downloadCpuBusy:wallpaperDownloadSettingBusy;
    if(busy.value)continue;
    busy.value=true;
    const read=key==='cpu'?refreshUiWallpaperDownloadCpuThreshold(permit):refreshUiScopedSwitch('steamWallpaperBackgroundDownload',permit);
    void read.then(saved=>{
      if(!permit.current())return;
      if(typeof saved==='number')downloadCpuThreshold.value=saved;
      else wallpaperDownloadEnabled.value=saved;
      wallpaperDownloadReadback.delete(key);
    }).catch(()=>{}).finally(()=>{
      busy.value=false;
      if(!permit.current())reconcileWallpaperDownloadPreferences();
    });
  }
}
async function changeWallpaperDownloads(enabled:boolean, accepted:()=>void){
  if(wallpaperDownloadSettingBusy.value||!canUseWallpaperDownloadPreferences())return;
  if(wallpaperDownloadReadback.has('download')){reconcileWallpaperDownloadPreferences();return;}
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  const sectionEpoch=steamSectionFeedbackEpoch;
  const current=()=>permit.current()&&sectionEpoch===steamSectionFeedbackEpoch&&canUseWallpaperDownloadPreferences();
  wallpaperDownloadSettingBusy.value=true;wallpaperDownloadSettingError.value='';
  try{
    const saved=await setUiScopedSwitch('steamWallpaperBackgroundDownload',enabled,permit);
    if(!permit.current())return;
    wallpaperDownloadEnabled.value=saved;
    if(!current())return;
    if(saved===enabled)accepted();
    else wallpaperDownloadSettingError.value='设置保存回读不一致';
  }catch(error){if(current())wallpaperDownloadSettingError.value=String(error instanceof Error?error.message:error);}
  finally{
    if(!permit.current())wallpaperDownloadReadback.add('download');
    wallpaperDownloadSettingBusy.value=false;
    if(!permit.current())reconcileWallpaperDownloadPreferences();
  }
}
const wallpaperEnabled=ref(steamWallpaperEnabled());
const wallpaperBusy=ref(false),wallpaperError=ref('');
const wallpaperPauseOnBattery=ref(getUiSetting('steamWallpaperPauseOnBattery')===true);
const wallpaperBatteryBusy=ref(false),wallpaperBatteryError=ref('');
async function changeWallpaperPauseOnBattery(enabled:boolean, accepted:()=>void){
  if(wallpaperBatteryBusy.value||!steamActive||!isUiVisible()||steamSettingsSection!=='integration')return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  const epoch=steamSectionFeedbackEpoch;
  const current=()=>permit.current()&&steamActive&&isUiVisible()&&epoch===steamSectionFeedbackEpoch;
  wallpaperBatteryBusy.value=true;wallpaperBatteryError.value='';
  try{
    const saved=await setWallpaperBatteryPreference(enabled,permit);
    if(!current()||saved===undefined)return;
    wallpaperPauseOnBattery.value=saved;
    if(saved===enabled)accepted();
    else wallpaperBatteryError.value='设置保存回读不一致';
  }catch(error){if(current())wallpaperBatteryError.value=String(error instanceof Error?error.message:error);}
  finally{wallpaperBatteryBusy.value=false;}
}
const wallpaperPreparation=ref(sharedGameMedia.preparationDescription());
let stopWallpaperPreparation:(()=>void)|null=null;
async function changeWallpaper(enabled:boolean, accepted:()=>void){
  if(wallpaperBusy.value||!canUseWallpaperDownloadPreferences())return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  const epoch=steamSectionFeedbackEpoch;
  const current=()=>permit.current()&&epoch===steamSectionFeedbackEpoch&&canUseWallpaperDownloadPreferences();
  wallpaperBusy.value=true;wallpaperError.value='';
  try{
    const saved=await setSteamWallpaperEnabled(enabled,permit);
    if(!current()||saved===undefined)return;
    wallpaperEnabled.value=saved;
    if(saved===enabled)accepted();
    else wallpaperError.value='设置保存回读不一致';
  }catch(error){if(current())wallpaperError.value=String(error instanceof Error?error.message:error);}
  finally{wallpaperBusy.value=false;}
}
const syncWallpaper=()=>{optiClientLink.value=getUiSetting('steamOptiClientLink');menuGameIdRepair.value=getUiSetting('steamMenuGameIdRepair');controllerCursorHide.value=getUiSetting('steamControllerCursorHide');wallpaperEnabled.value=steamWallpaperEnabled();wallpaperPauseOnBattery.value=getUiSetting('steamWallpaperPauseOnBattery')===true;wallpaperDownloadEnabled.value=backgroundDownloadEnabled();downloadCpuThreshold.value=getUiSetting('steamWallpaperDownloadCpuThreshold');};
onMounted(()=>{stopWallpaperDownloads=gameMediaDownloads.subscribe(()=>{wallpaperDownloads.value=gameMediaDownloads.state;});window.addEventListener('ui-settings:changed',syncWallpaper);window.addEventListener('ui-settings:loaded',syncWallpaper);syncWallpaper();stopWallpaperPreparation=sharedGameMedia.subscribe(reason=>{if(reason==='policy')wallpaperPreparation.value=sharedGameMedia.preparationDescription();});});
onBeforeUnmount(()=>{stopWallpaperDownloads?.();stopWallpaperPreparation?.();window.removeEventListener('ui-settings:changed',syncWallpaper);window.removeEventListener('ui-settings:loaded',syncWallpaper);});
import SteamAppearanceCard from '@/components/SteamAppearanceCard.vue';
import SteamQuickAccessMapping from '@/components/SteamQuickAccessMapping.vue';
import { deckySidebar, deckySidebarCanRepair, deckyConnectionSummary, deckySidebarDescription, deckySidebarSetupFailure, type DeckySidebarState } from '@/bridge/deckySidebar';
import InlineIcon from '@/components/InlineIcon.vue';
import { shell } from '@/bridge/api';
import { isUiVisible, onUiVisibilityChange, getUiVisibilityState } from '@/bridge/uiLifecycle';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerOperationKey,
  type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import { steamUi, type SteamUiState } from '@/bridge/steamUi';
import { createSteamReadBudget, STEAM_AUTOMATIC_READ_GAP_MS } from '@/bridge/steamReadBudget';
import {
  captureTaskBatchPower,
  launchSteam,
} from '@/bridge/yeman';
import {
  type CustomSteamLibrarySummary,
  launchCustomSteamLibrary,
  readCustomSteamLibrarySummary,
} from '@/bridge/customSteamLibrary';

const deckyState = ref<DeckySidebarState | null>(null);
const deckyBusy = ref(false);
let stopDeckyState: (() => void) | null = null;
let deckyViewEpoch = 0;
let deckyRepairFeedbackEpoch = 0;
function retireDeckyRepairFeedback() { ++deckyRepairFeedbackEpoch; }
type DeckyRepairNotice = { text: string; revision: number; connectionRevision: number; pid: number; birth: string };
const deckyRepairMessage = ref<DeckyRepairNotice | null>(null);
function isCurrentDeckyRepairNotice(notice: DeckyRepairNotice): boolean {
  const state=deckyState.value,steam=steamUiState.value;
  // A retained YMCC mirror can be usable while Decky's official backend is down.
  const officialOutage=state?.phase==='frontend-attached'&&state.recovery?.phase==='manual-required'&&
    state.recovery.reason==='official-backend-unavailable';
  return !!state&&deckySidebarCanRepair(state)&&(!state.mirrorConnected||officialOutage)&&state.powerReady!==false&&
    state.revision===notice.revision&&(state.connectionRevision??0)===notice.connectionRevision&&
    !!steam?.known&&steam.running&&steam.mode==='bigpicture'&&steam.pid===notice.pid&&steam.birth===notice.birth;
}
function acceptDeckyState(state: DeckySidebarState) {
  if (deckyState.value && state.revision < deckyState.value.revision) return;
  if(deckyState.value&&state.revision===deckyState.value.revision&&
    (state.connectionRevision??0)<(deckyState.value.connectionRevision??0))return;
  deckyState.value = state;
  if(deckyRepairMessage.value&&!isCurrentDeckyRepairNotice(deckyRepairMessage.value))deckyRepairMessage.value=null;
  if (state.enabled && (state.phase === 'failed' || state.phase === 'unavailable')) showNotice(deckySidebarDescription(state));
}
const deckyConnection = computed(()=>deckyConnectionSummary(deckyState.value));
const deckyRepairDetail = computed(()=>{
  const notice=deckyRepairMessage.value;
  return notice&&isCurrentDeckyRepairNotice(notice)?notice.text:deckyConnection.value.detail;
});
async function repairDeckyConnection(event: MouseEvent) {
  const state=deckyState.value,steam=steamUiState.value;
  if(deckyBusy.value||!state||state.powerReady===false||!deckySidebarCanRepair(state)||!steam?.known||!steam.running||steam.mode!=='bigpicture')return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  const feedback = captureKeyFeedbackPopupActivation(event);
  const feedbackEpoch = deckyRepairFeedbackEpoch;
  const sectionEpoch = steamSectionFeedbackEpoch;
  const surface = feedback && (event.currentTarget as HTMLElement).closest('.decky-connection');
  deckyBusy.value=true;const epoch=deckyViewEpoch;
  deckyRepairMessage.value={text:'正在修复连接…',revision:state.revision,connectionRevision:state.connectionRevision??0,pid:steam.pid,birth:steam.birth};
  const pendingNotice=deckyRepairMessage.value;
  // A command reply describes the requested action, not the current connection.
  // Push/readback can have already replaced this owner before await resumes.
  const settle=(text:string)=>{
    if(epoch!==deckyViewEpoch)return;
    const notice=deckyRepairMessage.value;
    if(!permit.current()){
      if(notice===pendingNotice)deckyRepairMessage.value=null;
      return;
    }
    deckyRepairMessage.value=notice&&isCurrentDeckyRepairNotice(notice)?{...notice,text}:null;
  };
  try {
    const result=await deckySidebar.repairConnection(steam.pid,steam.birth,state.revision,permit);
    const dispatched=result.ok===true&&result.requestDispatched===true&&result.uncertain!==true;
    settle(dispatched?'已请求恢复，等待连接':result.ok||result.mutated||result.uncertain?'正在确认恢复结果，请稍候':result.reason==='decky-repair-power-expired'?'电源状态已变化，本次未发送修复请求':result.reason==='decky-repair-wait'||result.reason==='decky-repair-already-requested'?'已有恢复请求，请稍候':'暂时无法修复，请检查连接状态');
    if (dispatched && permit.current() && feedback && surface?.isConnected && feedbackEpoch === deckyRepairFeedbackEpoch && sectionEpoch === steamSectionFeedbackEpoch &&
        epoch === deckyViewEpoch && steamActive && isUiVisible() && surface.getClientRects().length &&
        getComputedStyle(surface).visibility === 'visible') sendKeyFeedback('DefaultOk', surface, feedback);
  } catch { settle('正在确认恢复结果，请稍候'); }
  finally {if(epoch===deckyViewEpoch)deckyBusy.value=false;}
}
async function setDeckyEnabled(enabled: boolean, accepted: () => void) {
  if (deckyBusy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (enabled && !permit) return;
  deckyBusy.value = true;
  const epoch = deckyViewEpoch;
  const canPublish = () => epoch === deckyViewEpoch && permit?.current() === true;
  try {
    const state = await deckySidebar.setEnabled(enabled, {}, permit ?? undefined);
    if (epoch !== deckyViewEpoch) return;
    // A committed disable can settle during suspend; its old click cannot publish feedback.
    if (!canPublish() && (enabled || state.enabled)) return;
    acceptDeckyState(state);
    if (canPublish() && state.enabled === enabled && deckyState.value?.enabled === enabled) accepted();
  }
  catch (error) {
    if (!canPublish()) return;
    const powerExpired=error instanceof Error&&error.message==='DECKY_ENABLE_POWER_EXPIRED';
    const environment=enabled&&!powerExpired?await deckySidebar.environment(permit ?? undefined).catch(()=>null):null;
    if(canPublish())showNotice(deckySidebarSetupFailure(error,environment));
  }
  finally { if (epoch === deckyViewEpoch) deckyBusy.value = false; }
}
onMounted(() => {
  const epoch = ++deckyViewEpoch;
  stopDeckyState = deckySidebar.subscribe(acceptDeckyState);
  void deckySidebar.get().then(state => { if (epoch === deckyViewEpoch) acceptDeckyState(state); }).catch(() => {});
});
onBeforeUnmount(() => { ++deckyViewEpoch; stopDeckyState?.(); stopDeckyState = null; });

const running = ref(false);
const steamUiState = ref<SteamUiState | null>(null);
// The repair itself may advance the status or peer revision, but not transfer ownership.
watch([() => deckyState.value?.enabled, () => deckyState.value?.pid, () => deckyState.value?.powerReady !== false,
  () => steamUiState.value?.known, () => steamUiState.value?.running, () => steamUiState.value?.mode,
  () => steamUiState.value?.pid, () => steamUiState.value?.birth], retireDeckyRepairFeedback, { flush: 'sync' });
const steamPendingTarget = ref<'running' | 'desktop' | 'bigpicture' | null>(null);
type SteamObservationKind = 'published' | 'passive';
let steamReadEpoch = 0, steamObservationEpoch = 0, steamStateReadBusy = false;
let steamObservationCancellation: AbortController | null = null;
let steamObservationBlocked = false;
let steamStateRefreshQueued: SteamObservationKind | null = null;
let stopSteamUiState: (() => void) | null = null;
let steamEventTimer: ReturnType<typeof setTimeout> | null = null;
const steamReadBudget = createSteamReadBudget();
let steamLastStatusRead = -Infinity;
let steamForceObservation = false;
const busy = ref(false);
const errMsg = ref('');
const steamRunKnown = ref(false);
const steamStateStale = ref(false);
const steamChecking = ref(false);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let steamConfirmation: { notify(published?: SteamUiState): void; drain(): void; cancel(): void } | null = null;
let steamConfirmationHint = false;
let steamActive = false;
let steamPowerIntent = 0, steamPowerPending = false;
let stopUiVisibility: (() => void) | null = null;
let stopSteamPowerObservation: (() => void) | null = null;
let steamWakeObservation: 'idle' | 'queued' | 'reading' | 'confirmed-while-reading' | 'failed' = 'idle';
let steamVisibilitySeedPending = false;
const customLibrarySummary = ref<CustomSteamLibrarySummary | null>(null);
const customLibraryBusy = ref(false);
const customLibraryRunning = ref(false);
let customLibraryLaunchEpoch = 0;

const STEAM_CONFIRM_TIMEOUT_MS = 40000;
const STEAM_LAUNCH_BACKSTOPS_MS = [5000, 9000, 16000, 23000, 30000, 37000] as const;
const STEAM_MODE_BACKSTOPS_MS = [0, 8000, 16000, 24000, 30000, 36000] as const;
const STEAM_CONFIRM_EVENT_GAP_MS = 5000;
function showNotice(message: string) {
  if (noticeTimer) clearTimeout(noticeTimer);
  errMsg.value = message;
  noticeTimer = setTimeout(() => {
    errMsg.value = '';
    noticeTimer = null;
  }, 5000);
}

function steamReadVisible() {
  if (steamObservationBlocked) return false;
  // Process/status reads are independent of fan/input recovery readiness.
  if (typeof getUiVisibilityState !== 'function') return isUiVisible();
  const state = getUiVisibilityState();
  return state.documentVisible && state.nativeWindowVisible;
}

const steamReadonlyEvents = ['ipc:window.shown', 'ipc:window.restored', 'ipc:window.maximized', 'ipc:window.summoned'];
async function detectSteamState(automatic = false, signal?: AbortSignal): Promise<SteamUiState | null> {
  try { return await steamUi.read(automatic ? { automatic: true, shareNotification: true, signal } : signal ? { signal } : undefined); }
  catch { return null; }
}
function acceptSteamState(state: SteamUiState | null) {
  if (!state?.known) {
    // Wake/CEF errors cannot turn a last-confirmed running process into absence.
    steamStateStale.value = true;
    if (!steamRunKnown.value) steamUiState.value = state;
    return;
  }
  steamStateStale.value = false; steamRunKnown.value = true;
  steamUiState.value = state; running.value = state.running;
}
function retainSteamObservation(kind: SteamObservationKind): void {
  if (kind === 'passive' || steamStateRefreshQueued === null) steamStateRefreshQueued = kind;
}
function steamObservationDelay(kind: SteamObservationKind): number | null {
  return kind === 'published' && !steamForceObservation
    ? Math.max(0, steamLastStatusRead + STEAM_AUTOMATIC_READ_GAP_MS - performance.now())
    : steamReadBudget.delay(performance.now());
}
function resumeQueuedSteamObservation(): void {
  if (steamStateRefreshQueued) queueSteamStateRefresh(steamStateRefreshQueued);
}
async function refreshSteamState(options?: { automatic?: true; publishedOnly?: true; wakeObservation?: true; manualCurrent?: () => boolean }): Promise<SteamUiState | null> {
  if (steamObservationBlocked) return null;
  const automatic = options?.automatic === true;
  const kind = options?.publishedOnly ? 'published' : 'passive';
  if (!automatic) {
    steamReadBudget.renew();

  } else {
    if (!steamActive || !steamReadVisible()) return null;
    // Global refreshes also respect the launch/mode confirmation owner.
    if (steamPowerPending || steamChecking.value) { retainSteamObservation(kind); return null; }
    const delay = steamObservationDelay(kind);
    if (delay === null) return null;
    if (delay > 0) { queueSteamStateRefresh(kind); return null; }
  }
  if (steamStateReadBusy) { retainSteamObservation(kind); return null; }
  steamStateReadBusy = true;
  const { signal } = steamObservationCancellation = new AbortController();
  const epoch = steamObservationEpoch;
  const wakeObservation = options?.wakeObservation === true;
  if (wakeObservation) steamWakeObservation = 'reading';
  steamLastStatusRead = performance.now();
  let probing = kind === 'passive';
  const visibilitySeed = steamVisibilitySeedPending && automatic && probing;
  if (visibilitySeed) steamVisibilitySeedPending = false;
  if (probing) steamReadBudget.started(steamLastStatusRead);
  try {
    let state: SteamUiState | null;
    if (kind === 'published') {
      let legacyNative = false;
      try { state = await steamUi.read({ publishedOnly: true, signal }); }
      catch (error) {
        state = null;
        legacyNative = (error as Error)?.message === 'Invalid Steam UI read';
      }
      // Without Decky or CSS demand, no worker will publish the new mode.
      // A pending or retired observation still has no authority to probe.
      const unobserved = state?.known && state.running && state.mode === 'unknown' &&
        state.pid > 0 && state.birth !== '0' && state.reason === 'published-steam-mode-unobserved';
      if ((legacyNative || unobserved) && epoch === steamObservationEpoch &&
          steamActive && steamReadVisible() && !steamPowerPending && !steamChecking.value &&
          steamReadBudget.delay(performance.now()) === 0) {
        probing = true;
        steamLastStatusRead = performance.now();
        steamReadBudget.started(steamLastStatusRead);
        state = await detectSteamState(true, signal);
      }
    } else state = await detectSteamState(automatic, signal);
    if (options?.manualCurrent && !options.manualCurrent()) return null;
    const confirmed = !!state?.known && (!state.running || state.mode !== 'unknown');
    if (probing && epoch === steamObservationEpoch) steamReadBudget.finished(confirmed);
    if (epoch === steamObservationEpoch && steamActive && steamReadVisible()) {
      acceptSteamState(state);
      if (wakeObservation && (steamWakeObservation === 'reading' || steamWakeObservation === 'confirmed-while-reading')) {
        const rechecked = steamWakeObservation === 'confirmed-while-reading';
        steamWakeObservation = confirmed ? 'idle' : 'failed';
        if (rechecked && !confirmed) recheckSteamWakeObservation();
      } else if (confirmed && steamWakeObservation === 'failed') steamWakeObservation = 'idle';
      if (visibilitySeed && !confirmed) queueSteamResumeRefresh();
    }
    return epoch === steamObservationEpoch ? state : null;
  } finally {
    steamObservationCancellation = null;
    steamStateReadBusy = false;
    steamConfirmation?.drain();
    resumeQueuedSteamObservation();
  }
}
function queueSteamStateRefresh(kind: SteamObservationKind = 'published') {
  if (!steamActive || !steamReadVisible()) return;
  retainSteamObservation(kind);
  if (steamStateReadBusy || steamChecking.value || steamPowerPending || steamEventTimer) return;
  const delay = steamObservationDelay(steamStateRefreshQueued!);
  if (delay === null && !steamForceObservation) { steamStateRefreshQueued = null; return; }
  // Actual events create at most one trailing read; event storms cannot exceed
  // one automatic query per five seconds. An idle page has no timer at all.
  steamEventTimer = setTimeout(function runSteamObservation() {
    steamEventTimer = null;
    const queued = steamStateRefreshQueued;
    if (!queued || !steamActive || !steamReadVisible() || steamStateReadBusy || steamChecking.value || steamPowerPending) return;
    // A manual read may have happened while the trailing event timer waited.
    const wait = steamObservationDelay(queued);
    if (wait !== null && wait > 0) { queueSteamStateRefresh(queued); return; }
    steamStateRefreshQueued = null;
    const force = steamForceObservation; steamForceObservation = false;
    void refreshSteamState(force ? (steamWakeObservation === 'queued' ? { wakeObservation: true } : undefined) : queued === 'published'
      ? { automatic: true, publishedOnly: true } : { automatic: true });
  }, Math.max(350, delay ?? 0));
}

function queueSteamResumeRefresh() {
  steamReadBudget.renew(); steamForceObservation = true;
  queueSteamStateRefresh('passive'); // One renewed observation only; never a launch/mode action.
}
function recheckSteamWakeObservation() {
  if (steamObservationBlocked || !steamActive || !steamReadVisible()) return;
  if (steamWakeObservation === 'reading') steamWakeObservation = 'confirmed-while-reading';
  else if (steamWakeObservation === 'failed') {
    steamWakeObservation = 'idle';
    queueSteamResumeRefresh();
  }
}
function stopSteamConfirmation() {
  steamConfirmation?.cancel();
  steamConfirmation = null;
  steamConfirmationHint = false;
  steamChecking.value = false;
}

function onSteamStateChanged(published?: SteamUiState) {
  if (steamConfirmation) steamConfirmation.notify(published);
  else if (steamPowerPending) steamConfirmationHint = true;
  else if (published && steamActive && steamReadVisible() && !steamStateReadBusy &&
      !steamForceObservation && steamStateRefreshQueued !== 'passive') {
    // Keep pending wake and active reads on their original ownership path.
    steamStateRefreshQueued = null;
    if (steamEventTimer) { clearTimeout(steamEventTimer); steamEventTimer = null; }
    acceptSteamState(published);
  } else queueSteamStateRefresh();
}

function finishSteamPower(intent: number) {
  if (intent !== steamPowerIntent) return;
  steamPowerPending = false; busy.value = false; steamPendingTarget.value = null;
  if (steamConfirmationHint) { steamConfirmationHint = false; retainSteamObservation('published'); }
  resumeQueuedSteamObservation();
}
function retireSteamObservation(acrossPowerBoundary = false) {
  ++steamObservationEpoch;
  steamWakeObservation = 'idle';
  steamVisibilitySeedPending = false;
  if (steamEventTimer) { clearTimeout(steamEventTimer); steamEventTimer = null; }
  steamStateRefreshQueued = null; steamForceObservation = false;
  // Release the old renderer wait; this does not cancel a Native operation.
  if (acrossPowerBoundary) steamObservationCancellation?.abort();
}
function cancelSteamPowerWait() {
  ++steamPowerIntent; ++steamReadEpoch;
  const readsVisible = steamActive && steamReadVisible();
  // A late global power gate cancels actions, not an already-queued/read-only
  // wake observation. Truly hiding/leaving the view invalidates both.
  if (!readsVisible) retireSteamObservation();
  steamPendingTarget.value = null;
  stopSteamConfirmation();
  if (steamPowerPending) { steamPowerPending = false; busy.value = false; }
  if (readsVisible) resumeQueuedSteamObservation();
}
function confirmSteamState(
  target: 'running' | 'desktop' | 'bigpicture',
  onTimeout: () => void,
  onMatched: (state: SteamUiState) => void = () => {},
  expectedSession?: SteamUiState,
) {
  const hinted = steamConfirmationHint;
  stopSteamConfirmation();
  const deadline = performance.now() + STEAM_CONFIRM_TIMEOUT_MS;
  let eventTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingRead: { controller: AbortController; forced: boolean } | null = null;
  let nextEventAt = 0, eventPending = false, backstopPending = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const active = (): boolean => steamConfirmation === owner && steamActive && isUiVisible();
  const expire = () => {
    if (steamConfirmation !== owner) return;
    stopSteamConfirmation(); onTimeout();
  };
  const owner = {
    notify(published?: SteamUiState) {
      if (!active()) return;
      if (performance.now() >= deadline) { expire(); return; }
      // Only a notice after the command receipt can settle the bound mode action.
      if (target !== 'running' && expectedSession && published?.mode === target &&
          published.pid === expectedSession.pid && published.birth === expectedSession.birth &&
          published.observedAccount !== undefined && published.observedAccount === expectedSession.observedAccount) {
        acceptSteamState(published);
        stopSteamConfirmation();
        onMatched(published);
        return;
      }
      if (eventTimer !== undefined || eventPending) return;
      eventTimer = setTimeout(() => {
        eventTimer = undefined;
        eventPending = true; owner.drain();
      }, Math.max(350, nextEventAt - performance.now()));
    },
    drain() {
      if (!active() || steamStateReadBusy || (!eventPending && !backstopPending)) return;
      if (performance.now() >= deadline) { expire(); return; }
      const force = backstopPending;
      eventPending = backstopPending = false;
      if (eventTimer !== undefined) { clearTimeout(eventTimer); eventTimer = undefined; }
      if (!force) nextEventAt = performance.now() + STEAM_CONFIRM_EVENT_GAP_MS;
      void check(force);
    },
    cancel() {
      for (const timer of timers) clearTimeout(timer);
      if (eventTimer !== undefined) clearTimeout(eventTimer);
      pendingRead?.controller.abort();
    },
  };
  steamConfirmation = owner;
  steamChecking.value = true;

  async function check(force: boolean) {
    steamStateReadBusy = true;
    const controller = new AbortController();
    const signal = controller.signal;
    pendingRead = { controller, forced: force };
    if (force) {
      // A live confirmation also covers the ordinary observation during this read gap.
      steamLastStatusRead = performance.now();
      steamReadBudget.started(steamLastStatusRead);
    }
    try {
      const live = await steamUi.read(force ? { signal } : { publishedOnly: true, signal }).catch(() => null);
      if (!active() || signal.aborted) return;
      if (performance.now() >= deadline) { expire(); return; }
      acceptSteamState(live);
      if (live?.known && live.running && expectedSession &&
          (live.pid !== expectedSession.pid || live.birth !== expectedSession.birth)) {
        stopSteamConfirmation(); onTimeout();
        showNotice('Steam 会话已改变，已停止本次模式确认；请按当前状态重试。');
        return;
      }
      if (live?.known && live.running && (target === 'running' || live.mode === target)) {
        stopSteamConfirmation();
        onMatched(live);
        return;
      }
      if (live?.known && !live.running && target !== 'running') {
        stopSteamConfirmation();
        onTimeout();
      }
    } finally {
      pendingRead = null;
      steamStateReadBusy = false;
      steamConfirmation?.drain();
      if (!steamConfirmation) resumeQueuedSteamObservation();
    }
  }

  // A notification joins the shared observation. A few forced checks cover
  // missed notifications and sessions without a native mode observer.
  const backstop = (last: boolean) => {
    backstopPending = true;
    // An earlier probe must not consume the final check's time budget.
    if (pendingRead && (last || !pendingRead.forced)) pendingRead.controller.abort();
    owner.drain();
  };
  timers.push(setTimeout(expire, STEAM_CONFIRM_TIMEOUT_MS));
  const checks = target === 'running' ? STEAM_LAUNCH_BACKSTOPS_MS : STEAM_MODE_BACKSTOPS_MS;
  checks.forEach((delay, index) => {
    if (delay === 0) backstop(false);
    else timers.push(setTimeout(() => backstop(index === checks.length - 1), delay));
  });
  if (hinted) owner.notify();
}

function refresh() {
  void refreshSteamState({ automatic: true });
}

function ownsSteamButtonPresentation(target: HTMLElement) {
  if (!steamActive || !isUiVisible() || !target.isConnected || !target.getClientRects().length ||
      getComputedStyle(target).visibility !== 'visible') return false;
  const modal = topGamepadModal(document);
  return !modal || modal.contains(target);
}

function captureSteamButtonFeedback(event: MouseEvent) {
  const acknowledge = captureKeyFeedbackAction(event);
  if (!acknowledge) return;
  const epoch = steamSectionFeedbackEpoch;
  return () => {
    if (epoch === steamSectionFeedbackEpoch && steamActive && isUiVisible()) acknowledge();
  };
}

async function launch(accepted?: () => void) {
  if (busy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) { showNotice('电源状态尚未就绪，请稍后重试。'); return; }
  stopSteamConfirmation();
  const intent = ++steamPowerIntent;
  const isCurrent = () => intent === steamPowerIntent && steamActive && isUiVisible() && permit.current();
  ++steamReadEpoch; ++steamObservationEpoch;
  if (steamEventTimer) { clearTimeout(steamEventTimer); steamEventTimer = null; }
  steamPowerPending = true; busy.value = true; steamPendingTarget.value = 'running';
  let nativeDispatched = false;
  try {
    if (!isCurrent()) return;
    const power = captureTaskBatchPower(undefined, undefined, permit);
    const dispatched = await launchSteam({ userInitiated: true, power, isCurrent,
      onNativeDispatch: () => { nativeDispatched = true; } });
    if (!isCurrent()) return;
    if (dispatched) accepted?.();
    if (!isCurrent()) return;
    // Command return is not proof Steam is running; this is a finite confirmation window.
    // Confirmation only reports the actual mode. Never send another mode command
    // later: the user may already have chosen desktop outside YMCC.
    steamPendingTarget.value = 'running';
    busy.value = false; // Observation does not impose a 40-second button lock.
    confirmSteamState('running',
      () => { finishSteamPower(intent); showNotice('Steam 启动后暂未检测到运行进程，请稍后确认。'); },
      () => finishSteamPower(intent));
  } catch (error) {
    if (isCurrent()) showNotice(nativeDispatched ? 'Steam 启动请求已发出，后续状态未确认。' :
      'Steam 启动未确认：' + (error as Error).message);
  } finally {
    if (intent === steamPowerIntent && !steamChecking.value) finishSteamPower(intent);
  }
}


async function switchSteamMode(accepted?: () => void) {
  if (busy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) { showNotice('电源状态尚未就绪，请稍后重试。'); return; }
  stopSteamConfirmation();
  const original = steamUiState.value;
  const target = original?.mode === 'desktop' ? 'bigpicture' : original?.mode === 'bigpicture' ? 'desktop' : null;
  const intent = ++steamPowerIntent;
  const isCurrent = () => intent === steamPowerIntent && steamActive && isUiVisible() && permit.current();
  ++steamReadEpoch; ++steamObservationEpoch;
  if (steamEventTimer) { clearTimeout(steamEventTimer); steamEventTimer = null; }
  steamPowerPending = true; busy.value = true; steamPendingTarget.value = target;
  try {
    const state = await detectSteamState();
    if (!isCurrent()) return;
    acceptSteamState(state);
    if (!state?.known || !state.running) { showNotice('Steam 运行状态已变化，请按当前状态重试。'); return; }
    if (!target || state.mode === 'unknown') { showNotice(state.reason === 'native-ui-mode-unavailable'
      ? '当前原生程序不支持模式识别，请完整更新 YMCC；Steam 未被关闭。'
      : 'Steam 界面模式暂未确认，请稍后重新检测；Steam 未被关闭。'); return; }
    if (original && (state.pid !== original.pid || state.birth !== original.birth)) {
      showNotice('Steam 会话已改变，请按当前状态重新点击切换。'); return;
    }
    // Preserve the clicked direction even if Steam changed externally while
    // reading. An already-completed target is a no-op, never an inverse toggle.
    if (state.mode === target) return;
    const power = captureTaskBatchPower(undefined, undefined, permit);
    await steamUi.switchMode(state, target, { userInitiated: true, power,
      onSubmitted: () => { if (isCurrent()) accepted?.(); } });
    if (!isCurrent()) return;
    steamPendingTarget.value = target;
    busy.value = false;
    confirmSteamState(target,
      () => { finishSteamPower(intent); showNotice('已提交模式切换，但尚未确认目标界面，请稍后重新检测。'); },
      () => finishSteamPower(intent), state);
  } catch (error) {
    if (isCurrent()) showNotice('Steam 模式切换未确认：' + (error as Error).message);
  } finally {
    if (intent === steamPowerIntent && !steamChecking.value) finishSteamPower(intent);
  }
}
async function onSteamStateClick(event: MouseEvent) {
  if (busy.value || steamChecking.value) return;
  const accepted = captureSteamButtonFeedback(event);
  const original = steamUiState.value;
  // Desktop/stopped/unknown keep their existing read-only status action.
  if (!steamRunKnown.value || !running.value || original?.mode !== 'bigpicture') {
    const intent = steamPowerIntent;
    const state = await refreshSteamState();
    if (state?.known && intent === steamPowerIntent) accepted?.();
    return;
  }
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) { showNotice('电源状态尚未就绪，请稍后重试。'); return; }
  const intent = ++steamPowerIntent;
  const isCurrent = () => intent === steamPowerIntent && steamActive && isUiVisible() && permit.current();
  ++steamReadEpoch; ++steamObservationEpoch;
  if (steamEventTimer) { clearTimeout(steamEventTimer); steamEventTimer = null; }
  steamPowerPending = true; busy.value = true;
  try {
    const state = await refreshSteamState({ manualCurrent: isCurrent });
    if (!isCurrent()) return;
    if (!state?.known || !state.running || state.pid !== original.pid || state.birth !== original.birth) {
      showNotice('Steam 运行状态或会话已改变，请按当前状态重试。'); return;
    }
    if (state.mode !== 'bigpicture') { showNotice('Steam 已不在大屏模式，已更新当前状态。'); return; }
    const power = captureTaskBatchPower(undefined, undefined, permit);
    await steamUi.showBigPicture(state, { userInitiated: true, power,
      onSubmitted: () => { if (isCurrent()) accepted?.(); } });
  } catch (error) {
    if (isCurrent()) showNotice('显示 Steam 大屏未确认：' + (error as Error).message);
  } finally {
    finishSteamPower(intent);
  }
}
function steamStateText() {
  if (!steamRunKnown.value) return '状态未确认';
  if (!running.value) return steamStateStale.value ? '未启动（状态待复核）' : '未启动';
  if (steamUiState.value?.mode === 'desktop') return steamStateStale.value ? '桌面Steam运行中（状态待复核）' : '桌面Steam运行中';
  if (steamUiState.value?.mode === 'bigpicture') return steamStateStale.value ? '大屏Steam运行中（状态待复核）' : '大屏Steam运行中';
  return steamStateStale.value ? 'Steam运行中（状态待复核）' : 'Steam运行中（模式未确认）';
}
function steamActionText() {
  if (steamChecking.value || busy.value && steamPowerPending) {
    if (steamPendingTarget.value === 'running') return busy.value ? '正在启动Steam…' : '再次启动 Steam';
    if (steamPendingTarget.value === 'bigpicture') return '正在切换到Steam大屏…';
    if (steamPendingTarget.value === 'desktop') return '正在切换到Steam桌面…';
    return '正在确认模式…';
  }
  if (!running.value) return '开启 Steam';
  if (steamUiState.value?.mode === 'desktop') return '点击启动为Steam大屏';
  if (steamUiState.value?.mode === 'bigpicture') return '点击启动为Steam桌面';
  return '重新识别Steam模式';
}
// Stopped: explicit native launch. Running: explicit UI mode change only.
async function toggleSteamPower(event: MouseEvent) {
  if (busy.value) return;
  const accepted = captureSteamButtonFeedback(event);
  if (running.value) await switchSteamMode(accepted);
  else await launch(accepted);
}

let customLibrarySummaryRead: { key: string; controller: AbortController } | undefined;

function retireCustomLibrarySummaryRead() {
  const read = customLibrarySummaryRead;
  customLibrarySummaryRead = undefined;
  read?.controller.abort();
}

function customLibrarySummaryPowerKey() {
  const power = getSharedPowerLifecycle();
  return power?.known === true && !power.scopeReadbackPending ? sharedPowerOperationKey(power) : undefined;
}

async function refreshCustomLibrarySummary(force = false) {
  const key = steamActive ? customLibrarySummaryPowerKey() : undefined;
  if (key && !force && key === customLibrarySummaryRead?.key) return;
  retireCustomLibrarySummaryRead();
  if (!key) return;
  const read = { key, controller: new AbortController() };
  customLibrarySummaryRead = read;
  try {
    const summary = await readCustomSteamLibrarySummary(read.controller.signal);
    if (steamActive && customLibrarySummaryRead === read && customLibrarySummaryPowerKey() === key)
      customLibrarySummary.value = summary;
  } catch {
    if (customLibrarySummaryRead === read) retireCustomLibrarySummaryRead();
  }
}

async function openCustomLibrary() {
  if (customLibraryBusy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const launchEpoch = ++customLibraryLaunchEpoch;
  const sectionEpoch = steamSectionFeedbackEpoch;
  const mayPublish = () => launchEpoch === customLibraryLaunchEpoch &&
    sectionEpoch === steamSectionFeedbackEpoch && steamActive && permit.current();
  customLibraryBusy.value = true;
  errMsg.value = '';
  try {
    const result = await launchCustomSteamLibrary(permit);
    if (!mayPublish()) return;
    if (!result.ok) throw new Error(result.reason || '自定义游戏库启动失败');
    customLibraryRunning.value = true;
  } catch (error) {
    if (mayPublish() && isUiVisible()) showNotice(error instanceof Error ? error.message : String(error));
  } finally {
    if (launchEpoch === customLibraryLaunchEpoch) customLibraryBusy.value = false;
  }
}

function onCustomLibraryClosed(event: Event) {
  ++customLibraryLaunchEpoch;
  customLibraryRunning.value = false;
  customLibraryBusy.value = false;
  const startupError = (event as CustomEvent<{ startupError?: string }>).detail?.startupError;
  if (startupError) showNotice(startupError);
  void refreshCustomLibrarySummary(true);
}

function onCustomLibraryConflict(event: Event) {
  ++customLibraryLaunchEpoch;
  const detail = (event as CustomEvent<{ inputOwner?: string }>).detail;
  customLibraryRunning.value = false;
  customLibraryBusy.value = false;
  showNotice(`自定义游戏库未接管输入（${detail?.inputOwner || 'unknown'}），已阻止主程序重复响应。`);
}

// ── 全局刷新监听（App 预加载 / 支持页刷新按钮）──
const globalRefreshKey = inject<Ref<number>>('globalRefreshKey');
if (globalRefreshKey) {
  // watch 已在顶部静态导入；动态 import('vue') 会造成异步微任务延迟注册，
  // 刷新事件可能在注册前触发而丢失（2026-08-05 修复）。
  watch(globalRefreshKey, () => {
    if (steamActive) { steamReadBudget.renew(); void refresh(); }
  });
}

onMounted(() => {
  steamActive = true;
  reconcileSteamIntegrationPreferences();
  if (!stopSteamUiState) stopSteamUiState = steamUi.subscribe(onSteamStateChanged, { publishedMediaState: true });
  let sawPower = false, wakeGeneration = 0, wakeSuspendSerial = 0, wakeStage = 0;
  let wakeNotificationSequence: number | undefined, wakeAdmissionRevision = 0;
  stopSteamPowerObservation = onSharedPowerLifecycle(power => {
    galleryReady.value = isSharedPowerLifecycleAdmitted(power);
    void refreshCustomLibrarySummary();
    reconcileSteamIntegrationPreferences();
    reconcileWallpaperDownloadPreferences();
    const first = !sawPower;
    sawPower = true;
    if (power.generation <= 0 || power.generation < wakeGeneration) return;
    const wasBlocked = steamObservationBlocked;
    // A confirmed F5 permits observation before input or hardware writes are ready.
    const stage = isSharedPowerLifecycleAdmitted(power) ? 2 :
      (power.phase === 'resuming' || power.phase === 'ready') && power.resumeReady === true ? 1 : 0;
    steamObservationBlocked = stage === 0 || power.scopeReadbackPending === true ||
      power.known !== true || power.notificationPending === true;
    const suspendSerial = power.suspendSerial ?? wakeSuspendSerial;
    const admissionRevision = power.admissionRevision ?? 0;
    const boundaryChanged = power.generation !== wakeGeneration || suspendSerial !== wakeSuspendSerial ||
      admissionRevision !== wakeAdmissionRevision;
    wakeAdmissionRevision = admissionRevision;
    const sequence = power.observedNotificationSequence;
    // A direct Ready can replace an active observation without a separate hint.
    const replaceObservation = sequence !== undefined && sequence !== wakeNotificationSequence &&
      (steamObservationCancellation !== null || steamStateRefreshQueued !== null);
    wakeNotificationSequence = sequence ?? wakeNotificationSequence;
    if (boundaryChanged || replaceObservation || (steamObservationBlocked && !wasBlocked)) {
      if (wakeGeneration > 0 && !wasBlocked) retireSteamObservation(true);
      wakeGeneration = power.generation;
      wakeSuspendSerial = suspendSerial;
      wakeStage = 0;
    }
    if (steamObservationBlocked) return;
    if (stage <= wakeStage) return;
    wakeStage = stage;
    if (!first && steamActive && steamReadVisible()) {
      steamWakeObservation = 'queued';
      queueSteamResumeRefresh();
    }
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true, onReadyRecheck: power => {
    reconcileSteamIntegrationPreferences();
    reconcileWallpaperDownloadPreferences();
    recheckSteamWakeObservation();
    void refreshCustomLibrarySummary();
  } });
  for (const event of steamReadonlyEvents) window.addEventListener(event, queueSteamResumeRefresh);
  // document visibility can return after resume-ready while powerReady is still false.
  // The aggregate lifecycle suppresses that unchanged false state; read-only Steam
  // detection must not miss the document's own visibility edge.
  document.addEventListener('visibilitychange', queueSteamResumeRefresh);
  window.addEventListener('customSteamLibrary:closed', onCustomLibraryClosed);
  window.addEventListener('customSteamLibrary:conflict', onCustomLibraryConflict);
  let subscribing = true;
  stopUiVisibility = onUiVisibilityChange(({ visible }) => {
    galleryVisible.value = steamActive && visible;
    if (!visible) {
      retireSteamSectionFeedback();
      cancelSteamPowerWait();
    }
    else if (steamActive) {
      reconcileSteamIntegrationPreferences();
      reconcileWallpaperDownloadPreferences();
      // The subscription's synchronous first value is not a visibility edge.
      if (subscribing) steamVisibilitySeedPending = true;
      else queueSteamResumeRefresh();
    }
  });
  subscribing = false;
  void refresh();
});
onActivated(() => {
  galleryVisible.value = isUiVisible();
  if (steamActive) return; // The initial mount already started the page reads.
  steamActive = true;
  reconcileSteamIntegrationPreferences();
  reconcileWallpaperDownloadPreferences();
  void refresh();

  void refreshCustomLibrarySummary();
});
onDeactivated(() => {
  galleryVisible.value = false;
  retireCustomLibrarySummaryRead();
  steamActive = false;
  retireSteamSectionFeedback();
  cancelSteamPowerWait();
});
onBeforeUnmount(() => {
  retireCustomLibrarySummaryRead();
  stopSteamUiState?.(); stopSteamUiState = null;
  stopSteamPowerObservation?.(); stopSteamPowerObservation = null;
  for (const event of steamReadonlyEvents) window.removeEventListener(event, queueSteamResumeRefresh);
  document.removeEventListener('visibilitychange', queueSteamResumeRefresh);
  window.removeEventListener('customSteamLibrary:closed', onCustomLibraryClosed);
  window.removeEventListener('customSteamLibrary:conflict', onCustomLibraryConflict);
  steamActive = false;
  cancelSteamPowerWait();
  if (noticeTimer) clearTimeout(noticeTimer);
  stopUiVisibility?.();
  stopUiVisibility = null;
});
</script>

<template>
 <IntegratedPage title="Steam 大屏">
  <div class="page steam-console" data-gp-scope="steam-page" data-gp-spatial="nearest">
   <div v-if="errMsg" class="err-bar" role="alert">{{errMsg}}</div>
   <SettingsSections :sections="steamSections" label="Steam 大屏" @section-change="selectSteamSettingsSection">
    <template #top>
     <div class="steam-session-bar" aria-label="Steam 运行与大屏操作">
      <div class="states-row steam-session-actions" data-gp-row="0">
        <button
          type="button"
          class="state-card steam-state-card"
          data-key-feedback-own-cue
          data-gp-row="0"
          data-gp-col="0"
          :class="{ clickable: !busy && !steamChecking }"
          :disabled="busy || steamChecking"
          :title="steamUiState?.mode === 'bigpicture' ? '点击切换到 Steam 大屏窗口' : '检测 Steam 运行状态'"
          @click="onSteamStateClick"
        >
          <span class="dot" :class="{ on: running }"></span>
          <span class="sc-body">
            <span class="sc-title">Steam</span>
            <span class="sc-detail">
              <span class="sc-text" :title="steamStateText()">{{ steamStateText() }}</span>
              <span v-if="running && steamUiState?.mode === 'bigpicture'" class="sc-action">点击显示大屏</span>
            </span>
          </span>
        </button>
        <button
          type="button"
          class="steam-power-button"
          data-key-feedback-own-cue
          data-gp-row="0"
          data-gp-col="1"
          :disabled="busy"
          :title="steamActionText()"
          @click="toggleSteamPower"
        >
          <InlineIcon name="play" />
          {{ steamActionText() }}
        </button>
      </div>

     </div>
    </template>
    <template #library="{ active: libraryVisible }">
    <div class="card custom-library-entry-card pair" :class="{moving:libraryVisible && galleryVisible && galleryReady && powerSourceMode==='ac'}">
      <span v-if="libraryVisible" class="art-clip" :style="{'--grid-image':'url('+steamGrid+')'}" aria-hidden="true"></span>
      <SteamQuickMenuDemo v-if="libraryVisible && galleryVisible" :class="{still:!galleryReady}" />
      <section class="library-bubble" aria-label="Steam 自定义游戏库">
      <h2>Steam 自定义游戏库</h2>
      <p class="custom-library-subtitle">扫描非 Steam 游戏，添加到大屏</p>
      <div v-if="customLibrarySummary" class="custom-library-summary" aria-label="游戏库分类统计">
        <div><strong>{{ customLibrarySummary.waiting }}</strong><span>等待加入</span></div>
        <div><strong>{{ customLibrarySummary.joined }}</strong><span>已加入</span></div>
        <div><strong>{{ customLibrarySummary.needs }}</strong><span>需处理</span></div>
        <div><strong>{{ customLibrarySummary.excluded }}</strong><span>不加入</span></div>
      </div>
      <div v-else class="custom-library-summary custom-library-summary-empty" aria-label="游戏库分类统计读取中">
        <div><strong>—</strong><span>等待加入</span></div>
        <div><strong>—</strong><span>已加入</span></div>
        <div><strong>—</strong><span>需处理</span></div>
        <div><strong>—</strong><span>不加入</span></div>
      </div>
      <button class="custom-library-open-button" type="button" data-gp-row="3" data-gp-col="0" data-key-feedback-own-cue :disabled="customLibraryBusy" @click="openCustomLibrary">
        <InlineIcon name="play" />
        {{ customLibraryRunning ? '重新打开自定义游戏库' : '打开自定义游戏库' }}
      </button>
      </section>
    </div>
    <section class="link-options" aria-label="游戏联动">
      <Toggle data-steam-setting="opti-client-link" :model-value="optiClientLink" :disabled="optiLinkBusy"
        label="OPT 客户端联动" description="应用插帧时同步游戏"
        gp-row="4" gp-col="0" :commit="changeOptiClientLink" />
      <p v-if="optiLinkError" class="steam-section-note" role="alert">{{optiLinkError}}</p>
      <Toggle data-steam-setting="menu-game-id-repair" :model-value="menuGameIdRepair" :disabled="menuGameIdBusy"
        label="自动补全游戏 ID" description="修正三点菜单位置"
        gp-row="5" gp-col="0" :commit="changeMenuGameIdRepair" />
      <p v-if="menuGameIdError" class="steam-section-note" role="alert">{{menuGameIdError}}</p>
      <Toggle data-steam-setting="controller-cursor-hide" :model-value="controllerCursorHide" :disabled="controllerCursorBusy"
        label="手柄模式隐藏鼠标" gp-row="6" gp-col="0" :commit="changeControllerCursorHide" />
      <p v-if="controllerCursorError" class="steam-section-note" role="alert">{{controllerCursorError}}</p>
      <div class="controller-toast-row" data-steam-setting="controller-toast">
        <div><strong>控制器连接通知</strong><small>连接与断开弹窗 · 仅本次设置，不改音效</small></div>
        <Dropdown model-value="" placeholder="不接管" :options="controllerToastOptions" :disabled="controllerToastBusy"
          gp-row="7" gp-col="0" width="118px" aria-label="控制器连接通知" :commit="changeControllerToast" />
      </div>
    </section>
    </template>
    <template #theme="{ active: themeVisible }">
     <SteamAppearanceCard :steam-state="steamUiState" :steam-state-stale="steamStateStale" :section-visible="themeVisible" />
    </template>
    <template #integration="{ active }">
      <div class="plugin-stack">
        <section class="plugin-bubble steam-plugin-settings" aria-label="大屏快捷入口">
          <div class="plugin-heading decky-connection" :data-tone="deckyConnection.tone">
            <span class="store-icon"><SectionIcon name="storefront" /></span>
            <div class="plugin-copy" role="status" aria-live="polite">
              <strong>Steam 插件商店</strong>
              <small class="decky-connection-label" :title="deckyRepairDetail"><i aria-hidden="true"></i>{{deckyConnection.tone==='connected' ? '已连接' : deckyConnection.label}}</small>
            </div>
            <button type="button" class="decky-repair-button micro reconnect" data-gp-id="steam-decky-repair"
              data-gp-row="3" data-gp-col="0" data-key-feedback-own-cue
              :disabled="deckyBusy || busy || steamChecking || !deckySidebarCanRepair(deckyState) || deckyState?.powerReady === false || !steamUiState?.known || !steamUiState.running || steamUiState.mode!=='bigpicture'"
              @click="repairDeckyConnection"><InlineIcon name="refresh" />{{deckyBusy?'修复中…':'修复连接'}}</button>
            <Toggle class="store-switch" label="Steam 插件商店" :model-value="deckyState?.enabled ?? true"
              :disabled="deckyBusy || !deckyState || busy || steamChecking" gp-row="3" gp-col="1" :commit="setDeckyEnabled" />
          </div>
          <p v-if="deckyConnection.tone==='warning' || deckyRepairMessage || (!deckyState?.enabled && deckyState?.reason)"
            class="decky-connection-detail" role="status">{{deckyRepairDetail}}</p>
          <template v-if="active"><SteamQuickAccessMapping :enabled="deckyState?.enabled ?? true" /></template>
        </section>
        <section class="plugin-bubble wall-plugin wallpaper-settings" aria-label="YeMan 动态壁纸">
          <SteamWallpaperPlaybackToggle :model-value="wallpaperEnabled" :disabled="wallpaperBusy" :commit="changeWallpaper">
            <template #icon><span class="plugin-cover" :style="{backgroundImage:'linear-gradient(120deg,#0a2949a6,#1678a861),url('+steamGrid+')'}"><InlineIcon name="yeman" size="34px"/></span></template>
          </SteamWallpaperPlaybackToggle>
          <Toggle class="steam-option-row" data-steam-wallpaper-setting="pause-on-battery" :model-value="wallpaperPauseOnBattery" :disabled="wallpaperBatteryBusy" :aria-busy="wallpaperBatteryBusy || undefined" label="离电暂停" title="拔电后暂停播放、缓存和下载" :commit="changeWallpaperPauseOnBattery" />
          <p v-if="wallpaperBatteryError" class="steam-section-note" data-steam-wallpaper-error="pause-on-battery" role="alert">离电暂停设置失败：{{wallpaperBatteryError}}</p>
          <p v-if="wallpaperError" class="steam-section-note" role="alert">动态壁纸设置失败：{{wallpaperError}}</p>
          <Toggle class="steam-option-row" data-steam-wallpaper-setting="download" :model-value="wallpaperDownloadEnabled" :aria-busy="wallpaperDownloadSettingBusy || undefined" label="后台下载" title="电池模式暂停，接通电源后继续" :commit="changeWallpaperDownloads" />
          <p v-if="wallpaperDownloadSettingError" class="steam-section-note" role="alert">后台下载设置失败：{{wallpaperDownloadSettingError}}</p>
          <div class="plugin-line" data-steam-wallpaper-setting="cpu" :aria-busy="downloadCpuBusy || undefined">
           <div><label id="steam-download-cpu-label">CPU 暂停阈值</label><span hidden id="steam-download-cpu-help">占用超过此值时暂停后台下载</span></div>
           <Dropdown :model-value="downloadCpuThreshold" :options="downloadCpuOptions" :disabled="downloadCpuBusy" width="108px" aria-label="自动下载 CPU 暂停阈值" aria-describedby="steam-download-cpu-help" :commit="changeDownloadCpuThreshold" />
          </div>
          <p v-if="downloadCpuError" class="steam-section-note" data-steam-wallpaper-error="cpu" role="alert">CPU 暂停阈值保存未确认，请重试。</p>
          <div class="download-box" role="status" aria-live="polite">
            <div class="plugin-copy">
              <strong>壁纸下载</strong>
              <small v-if="queueCount">{{queueCount}}</small>
              <small v-if="queueDetail">{{queueDetail}}</small>
              <progress v-if="(wallpaperDownloadEnabled || wallpaperManualActive) && (queueCount || wallpaperDownloads.workerPid || wallpaperInventoryPending)" :value="wallpaperInventoryPending ? undefined : wallpaperManualActive && wallpaperDownloads.manualTotal ? wallpaperDownloads.manualCompleted || 0 : wallpaperDownloads.totalBytes ? wallpaperDownloads.bytes : wallpaperDownloads.current?.appId ? undefined : Math.max(0,(wallpaperDownloads.completed ?? 0) - accelerationWaitCount(wallpaperDownloads))"
                :max="wallpaperManualActive && wallpaperDownloads.manualTotal ? wallpaperDownloads.manualTotal : wallpaperDownloads.totalBytes || wallpaperDownloads.total || 1" aria-label="动态壁纸下载进度"></progress>
            </div>
            <button type="button" class="micro steam-wallpaper-download-now" data-gp-id="steam-wallpaper-download-now"
              data-key-feedback-own-cue :disabled="wallpaperDownloadBusy" @click="requestWallpaperDownloads">{{wallpaperDownloadBusy?'正在提交…':wallpaperManualActive?'停止下载':'立即补齐'}}</button>
          </div>
          <p v-if="wallpaperDownloadError" role="alert">{{wallpaperDownloadError}}</p>
          <p v-if="wallpaperEnabled && wallpaperPreparation" class="steam-preparation-state">{{wallpaperPreparation}}</p>
        </section>
      </div>
    </template>
   </SettingsSections>
  </div>
 </IntegratedPage>
</template>

<style scoped>
.decky-connection { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 0 2px; }
.decky-connection-copy { display:grid; gap:5px; min-width:0; }
.decky-connection-label { display:flex; align-items:center; gap:7px; color:var(--text); font-size:13px; line-height:1.4; }
.decky-connection-label i { width:6px; height:6px; flex:0 0 6px; border-radius:50%; background:var(--text-dim); }
.decky-connection[data-tone="connected"] i { background:#65bb8a; }
.decky-connection[data-tone="pending"] i { background:var(--accent); }
.decky-connection[data-tone="warning"] i { background:#cead6f; }
.decky-connection-detail { color:var(--text-dim); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
.decky-repair-button { display:inline-flex; flex:0 0 auto; align-items:center; justify-content:center; min-height:34px; padding:6px 12px; border:1px solid var(--console-line); border-radius:7px; color:var(--text); background:var(--console-surface-alt); font:inherit; font-size:12px; cursor:pointer; }
.decky-repair-button:hover { border-color:var(--accent); }
.decky-repair-button:disabled { opacity:.55; cursor:wait; }

.page {
  padding-bottom: 20px;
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
.states-row {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.states-row > * {
  flex: 1 1 0;
  min-width: 0;
}
.steam-state-card {
  width: 100%;
  min-height: 54px;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 2px solid color-mix(in srgb, var(--accent) 60%, var(--bg-input));
  background: var(--bg-input);
  border-radius: var(--radius-ctrl);
  padding: 10px 12px;
  color: var(--text);
  text-align: left;
}
.steam-state-card .sc-detail { display: flex; flex-direction: column; align-items: flex-end; min-width: 0; }
.steam-state-card .sc-action {
  color: var(--accent);
  font-size: 11px;
  line-height: 1.4;
}
.steam-state-card.clickable {
  cursor: pointer;
}
.steam-state-card.clickable:hover {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--bg-input) 86%, var(--accent));
}
.steam-state-card:disabled {
  cursor: default;
}
.steam-power-button {
  min-height: 54px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 2px solid var(--accent);
  border-radius: var(--radius-ctrl);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-input));
  color: var(--accent);
  padding: 10px 12px;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.steam-power-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent) 80%, var(--text));
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-input));
}
.steam-state-card:focus-visible,
.steam-power-button:focus-visible {
  box-shadow: var(--focus-ring);
}
.steam-power-button:disabled {
  cursor: default;
}
.dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: #46506280;
  box-shadow: 0 0 6px currentColor;
}
.dot.on {
  background: var(--ok);
  color: var(--ok);
}
.sc-body {
  flex: 1 1 auto;
  min-width: 0;
}
.sc-title,
.sc-text {
  display: block;
}
.sc-title {
  font-size: 12px;
  font-weight: 600;
}
.sc-text {
  font-size: 13px;
  font-weight: 700;
  margin-top: 2px;
}
.steam-state-card:disabled,
.steam-power-button:disabled {
  opacity: 0.58;
}
.custom-library-entry-card {
  padding: 12px 14px;
}
.custom-library-entry-card h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.25;
}
.custom-library-subtitle {
  margin: 4px 0 10px;
  color: var(--text-dim);
  font-size: 11px;
}
.custom-library-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 10px;
}
.custom-library-summary > div {
  min-width: 0;
  min-height: 46px;
  padding: 8px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  background: var(--bg-input);
}
.custom-library-summary strong {
  display: block;
  color: var(--accent);
  font-size: 18px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.custom-library-summary span {
  display: block;
  margin-top: 4px;
  color: var(--text-dim);
  font-size: 10px;
}
.custom-library-summary-empty {
  opacity: 0.72;
}
.custom-library-open-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  min-height: 40px;
  border: 2px solid var(--accent);
  border-radius: var(--radius-ctrl);
  background: linear-gradient(180deg, #2997cd, #187ca9);
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}
.custom-library-open-button:hover:not(:disabled) {
  filter: brightness(1.08);
}
.custom-library-open-button:focus-visible {
  box-shadow: var(--focus-ring);
}
.custom-library-open-button:disabled {
  opacity: 0.55;
  cursor: default;
}
.custom-library-path {
  margin: 9px 0 0;
  overflow: hidden;
  color: var(--text-dim);
  font-family: Consolas, monospace;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 560px) {
  .custom-library-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>

<style scoped>
.wallpaper-download-cpu{display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:13px;margin:6px 0 10px;}
.wallpaper-download-progress{display:grid;gap:8px;color:var(--text-muted,#9eafbf);font-size:12px;margin:0 0 8px;}
.wallpaper-download-progress progress{width:100%;height:5px;accent-color:#5cafe8;}
</style>

<style scoped>

/* Steam console: shared rows and action columns, without changing the shell zoom. */
.steam-console{min-width:0}
.steam-console :deep(.settings-section-tabs){gap:6px;margin-bottom:12px}
.steam-console :deep(.settings-section-tabs button){min-height:40px;font-size:14px;padding:8px 5px}
.steam-console :deep(.settings-section-heading){display:none}
.steam-console :deep(.settings-section-panel){padding:14px;border-color:var(--console-line);background:var(--console-surface);backdrop-filter:blur(12px)}
.steam-console :deep(.settings-section-panel>.card){margin:0;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;backdrop-filter:none}
.steam-console :deep(.settings-section-panel>.card+.card),.steam-console .steam-group+.card{padding-top:16px!important;margin-top:16px!important;border-top:1px solid var(--console-line)!important}
.steam-console .steam-session-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0}
.steam-console .steam-session-actions>button{height:52px;min-width:0;padding:8px 12px;border-radius:9px;border:1px solid var(--console-line);background:var(--console-surface);font-size:14px;line-height:1.4;color:var(--text);box-sizing:border-box;justify-content:center}
.steam-console .steam-session-actions>.steam-state-card{display:flex;align-items:center;justify-content:flex-start;gap:9px}
.steam-console .steam-session-actions .sc-body{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:1;min-width:0}
.steam-console .steam-session-actions .sc-title{font-size:14px;font-weight:650}.steam-console .steam-session-actions .sc-text{font-size:12px;margin:0;white-space:nowrap;color:var(--text-dim);max-width:100%;overflow:hidden;text-overflow:ellipsis}
.steam-console .steam-session-actions>.steam-power-button{display:flex;align-items:center;gap:7px;color:var(--accent);background:var(--accent-surface);border-color:var(--accent-border)}
.steam-group-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 5px;min-height:28px}
.steam-group-head h3{display:flex;align-items:center;gap:7px;margin:0!important;font-size:16px!important;font-weight:650}
.steam-group-head h3 :deep(svg){color:var(--accent)}.steam-group-head>span{color:var(--text-dim);font-size:12px}
.steam-console .wallpaper-settings .steam-option-row{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:68px;padding:12px 0;border-radius:0;border-bottom:1px solid var(--console-line);box-sizing:border-box}
.steam-console .wallpaper-settings :deep(.toggle-row+.toggle-row){border-top:0}
.steam-console .wallpaper-settings :deep(.toggle-label){font-size:15px;line-height:1.4;font-weight:550}
.steam-console .wallpaper-settings :deep(.toggle-desc){font-size:12px;line-height:1.5;margin-top:4px}
.steam-option-copy{display:grid;gap:4px;min-width:0}.steam-option-copy label{font-size:15px;line-height:1.4;font-weight:550;color:var(--text)}.steam-option-copy>span{font-size:12px;line-height:1.5;color:var(--text-dim)}
.steam-option-choice :deep(.dd){flex:0 0 112px;width:112px!important}.steam-option-choice :deep(.dd-trigger){height:36px;min-width:0;padding:7px 10px;font-size:14px}
.steam-wallpaper-status{display:grid;gap:9px;padding:12px;margin-top:14px;border:1px solid var(--console-line);border-radius:9px;background:var(--console-surface-alt);min-width:0}
.steam-download-status-head{display:flex;align-items:center;justify-content:space-between;gap:10px;color:var(--text-dim);font-size:12px}.steam-download-status-head>span:first-child{display:flex;align-items:center;gap:6px;color:var(--text);font-size:13px;font-weight:600}
.steam-wallpaper-status p{font-size:13px!important;line-height:1.55!important;margin:0;overflow-wrap:anywhere;color:var(--text-dim)}
.steam-wallpaper-download-now{justify-self:start;min-height:34px;padding:6px 14px;border:1px solid var(--console-line);border-radius:8px;color:var(--text);background:var(--console-surface);font:inherit;cursor:pointer}.steam-wallpaper-download-now:disabled{opacity:.55;cursor:wait}
.steam-wallpaper-status progress{display:block;width:100%;height:5px;accent-color:var(--accent)}.steam-wallpaper-status p.steam-preparation-state{padding-top:8px;border-top:1px solid var(--console-line);font-size:12px!important}
.steam-section-note{margin:10px 0 0;font-size:12px!important;color:var(--text-dim);line-height:1.5}
.steam-console .custom-library-entry-card h2{display:flex;align-items:center;margin:0;font-size:16px;line-height:1.4;font-weight:650}
.steam-console .custom-library-subtitle{font-size:12px!important;line-height:1.5;margin:6px 0 12px}
.steam-console .custom-library-summary{grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin:0 0 12px}
.steam-console .custom-library-summary>div{padding:10px 3px;gap:5px}.steam-console .custom-library-summary strong{font-size:21px}.steam-console .custom-library-summary span{font-size:12px}
.steam-console .custom-library-open-button{height:40px;min-height:40px;gap:7px;border-radius:8px;font-size:14px;padding:8px 12px}
.steam-console :deep(.appearance-card-head h3){font-size:16px;margin:0!important}.steam-console :deep(.appearance-card-head p){font-size:12px!important;margin-top:6px}
.steam-console :deep(.appearance-card-controls){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:12px}
.steam-console :deep(.appearance-card-controls>button){height:40px;min-width:0;font-size:14px;justify-content:center;padding:8px 10px}
.steam-console :deep(.appearance-status-line){font-size:12px;line-height:1.5;margin-top:10px;overflow-wrap:anywhere}
.steam-console .steam-plugin-settings>:deep(.toggle-row){min-height:54px}
.steam-console :deep(.steam-quick-mapping){margin-top:10px;padding:12px;border-radius:9px;border:1px solid var(--console-line);background:var(--console-surface-alt)}
.steam-console :deep(.mapping-row){display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 10px}.steam-console :deep(.mapping-label){font-size:13px}.steam-console :deep(.mapping-value){grid-column:1;grid-row:2;font-size:12px}.steam-console :deep(.mapping-button){grid-column:2;grid-row:1 / span 2;height:36px;font-size:13px}
.steam-console :deep(.mapping-row:has(.mapping-button+.mapping-button)){grid-template-columns:minmax(0,1fr) auto auto}
.steam-console :deep(.mapping-button+.mapping-button){grid-column:3}
.steam-console :deep(.mapping-hint){font-size:12px;line-height:1.5;margin-top:10px}

.steam-console :deep(.settings-section-panel:has(.custom-library-entry-card)){padding:0;overflow:hidden;backdrop-filter:none;background:#0c1420}
.steam-console :deep(.settings-section-panel>.card.custom-library-entry-card){padding:18px;min-height:336px;display:flex;flex-direction:column;justify-content:flex-end;position:relative;isolation:isolate;overflow:hidden;background:#101925}
.art-clip,.custom-library-entry-card::after{content:"";position:absolute;pointer-events:none;inset:0;z-index:-1}
.art-clip{overflow:clip}.art-clip::before{content:"";position:absolute;top:0;left:0;width:160%;height:160%;background:var(--grid-image) center/cover no-repeat;animation:library-pan 60s steps(480,end) alternate infinite;animation-play-state:paused}
.custom-library-entry-card.moving .art-clip::before{animation-play-state:running}
.custom-library-entry-card::after{background:linear-gradient(180deg,transparent 8%,rgba(9,17,29,.1) 25%,#0b1522ed 70%,#0b1522)}
@keyframes library-pan{from{transform:translate3d(0,-37.5%,0)}to{transform:translate3d(-37.5%,0,0)}}
@media(prefers-reduced-motion:reduce){.art-clip::before{animation:none;transform:translate(-18.75%,-18.75%)}}
.steam-console .custom-library-entry-card h2{font-size:20px;text-shadow:0 1px 5px #000}
.steam-console .custom-library-entry-card .custom-library-subtitle{color:#d1deea;margin:4px 0 14px}
.steam-console .custom-library-summary>div{display:flex;flex-direction:column;align-items:center;background:#162336dc;border-color:#324154}
.steam-console .custom-library-summary span{color:#c1cedd}
.steam-console .wallpaper-settings .steam-option-row{min-height:52px;padding:8px 0}
.steam-console .steam-plugin-settings :deep(.toggle-row){min-height:52px;padding:7px 0}

.steam-console .wallpaper-settings :deep(.steam-wallpaper-playback-state){display:none}
.steam-console :deep(.settings-section-tabs button){gap:4px;white-space:nowrap}
.steam-console :deep(.settings-section-tabs .settings-section-icon){width:16px}

.steam-wallpaper-status{margin:0 0 6px;background:linear-gradient(115deg,#153651,#142334);border-color:#285478;padding:14px;gap:12px}
.steam-download-status-head strong{font-size:17px;color:var(--text)}
.steam-download-status-head>span{color:#60c5ff;font-size:14px}
.steam-wallpaper-status progress{height:8px}
.download-action{display:flex;align-items:center;justify-content:space-between;gap:12px}
.download-action p{color:#bed6e7}
.download-action button{flex:none;font-size:14px;min-height:38px;background:linear-gradient(#208fc6,#1477a9);border-color:#39b5f4;color:white}
.steam-console :deep(.settings-section-panel:not([hidden]):has(.custom-library-entry-card)){background:none;border:none;display:grid;gap:10px}
.link-options{background:var(--console-surface,#0c1520e8);padding:0 16px;border-radius:13px;border:1px solid #28384b}
.link-options :deep(.toggle-row){min-height:49px}
.controller-toast-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid #233143;font-size:14px}
.controller-toast-row small{display:block;font-size:12px;line-height:1.35;margin-top:2px;color:var(--console-muted,#98a9bf)}
.link-options :deep(.toggle-row+.toggle-row){border-top:1px solid #233143}
.link-options :deep(.toggle-desc){font-size:12px;line-height:1.35;margin-top:2px}
.link-options :deep(.toggle-label){font-size:14px}


.steam-console :deep(.settings-section-panel:has(.plugin-stack)){background:transparent;border:0;padding:0;backdrop-filter:none}
.plugin-stack{display:grid;gap:12px}
.plugin-bubble{padding:0 16px 12px;background:var(--console-surface,#0c1520ed);border-radius:13px;border:1px solid #2b3847}
.plugin-heading,.plugin-line,.download-box{display:flex;align-items:center;gap:13px;justify-content:space-between}
.plugin-heading{min-height:84px}
.plugin-copy{display:grid;gap:4px;flex:1}
.plugin-copy strong{font-size:17px;font-weight:600}
.plugin-copy small{display:flex;align-items:center;gap:6px;color:#acbdce;font-size:13px}
.plugin-copy small i{height:7px;width:7px;background:currentColor;border-radius:50%}
.store-icon,.plugin-cover{width:48px;height:48px;display:grid;place-items:center;background:#143550;color:var(--accent);border-radius:11px;border:1px solid var(--accent-border,#356184)}
.plugin-cover{background-size:cover;color:white}
.plugin-bubble :deep(.steam-quick-mapping){margin:0;border-top:1px solid #233345;padding:12px 14px}
.plugin-bubble :deep(.mapping-hint){display:none}
.plugin-bubble :deep(.mapping-row){align-items:center}
.plugin-bubble :deep(.mapping-label){font-size:14px}
.plugin-bubble :deep(.mapping-button),.micro{background:#152c41;color:#62bdff;border:1px solid #315779;border-radius:9px;min-height:36px;font:inherit;font-size:14px;padding:5px 12px}
.wall-plugin>:deep(.toggle-row),.plugin-line{border-top:1px solid #233345;min-height:56px}
.plugin-line,.wall-plugin :deep(.toggle-label){font-size:15px;font-weight:400}
.download-box{background:#132539;border-radius:10px;padding:13px 14px;margin-top:9px}
.download-box strong{font-size:15px}.download-box .micro{background:#166b9f;color:white;border-color:#3a9edc}
.micro:disabled{opacity:.6}
.plugin-heading .reconnect{display:flex;align-items:center;justify-content:center;gap:6px;min-width:106px;white-space:nowrap}
.plugin-heading .reconnect:enabled:hover{background:#174c77}

.steam-console :deep(.settings-section-panel>.card.custom-library-entry-card.pair){
 --trim:clamp(0px,calc((var(--text-factor,1) - 1)*30px),3px);--hero:calc(144px - var(--trim) * 2);--split:10px;
 position:relative;min-height:0;display:grid;grid-template-columns:minmax(0,1fr);
 grid-template-rows:var(--hero) auto;gap:var(--split);padding:0;border:0;
 background:none;box-shadow:none;border-radius:0;overflow:visible;
}
.custom-library-entry-card.pair:after{content:none}
.pair .art-clip{
 --rounded:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100%25' height='100%25'%3E%3Crect width='100%25' height='100%25' rx='14' fill='white'/%3E%3C/svg%3E");
 mask:var(--rounded) top / 100% var(--hero) no-repeat,var(--rounded) bottom / 100% calc(100% - var(--hero) - var(--split)) no-repeat;
}
.pair .art-clip::before{animation-delay:-17s}
.pair .library-bubble{
 min-width:0;margin:0;position:relative;overflow:hidden;border-radius:14px;border:1px solid #3a495b;
}
.pair .library-bubble{display:grid;align-content:center;padding:calc(13px - var(--trim)) 16px calc(14px - var(--trim));gap:0;
 background:linear-gradient(111deg,#0b1522f5 0%,#0d192abc 51%,#16233561),linear-gradient(transparent,#0b1522c9);
 border-color:#304258;}
.steam-console .pair .library-bubble h2{font-size:19px;line-height:1.35;text-shadow:none}
.steam-console .pair .library-bubble .custom-library-subtitle{margin:3px 0 calc(11px - var(--trim));line-height:1.35;font-size:14px;color:#c0cfde}
.steam-console .pair .custom-library-summary{gap:8px;margin:0 0 calc(11px - var(--trim))}
.steam-console .pair .custom-library-summary>div{gap:4px;padding:calc(7px - var(--trim)) 4px;min-height:60px;background:#17283de3;border-color:#32465c;justify-content:center}
.steam-console .pair .custom-library-summary strong{font-size:21px;line-height:1.15}
.steam-console .pair .custom-library-summary span{line-height:1.35;font-size:13px;white-space:nowrap}
.steam-console .pair .custom-library-open-button{margin:0}
.pair .library-bubble{grid-row:2}
.plugin-heading.decky-connection{padding:0}
.store-icon :deep(.settings-section-icon){width:26px;height:26px}
.store-switch :deep(.toggle-text){display:none}
.plugin-heading .plugin-copy{min-width:0;overflow-wrap:anywhere}
.plugin-heading .decky-connection-label{font-size:13px}
.plugin-heading[data-tone="connected"] .decky-connection-label{color:#66dda2}
.plugin-heading[data-tone="warning"] .decky-connection-label{color:#f5bc61}
.plugin-bubble .decky-connection-detail{margin:0 0 10px}
.plugin-bubble .micro{cursor:pointer;flex:none}
.plugin-bubble .micro:disabled{cursor:default}
.plugin-bubble .micro:is(:focus-visible,.focused){outline:2px solid var(--accent);outline-offset:2px}
.steam-console .wall-plugin.wallpaper-settings>.steam-wallpaper-playback.steam-option-row{padding:0;border:0;min-height:84px}
.steam-console .wall-plugin>.steam-option-row{border-bottom:none;padding:0;min-height:56px}
.steam-console .wall-plugin .plugin-line{padding:4px 0}
.download-box progress{width:100%;height:6px;accent-color:var(--accent)}
.download-box .plugin-copy{min-width:0;overflow-wrap:anywhere}
</style>
