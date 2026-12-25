// Exercise real setting controls with fake OS ports.
// The sink records actual feedback IPC; it is not an audio-device test.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { preparePerformanceEvidence } from './fixtures/performance_entry_evidence.mjs';
import { launchBootBrowser } from './boot_modes_fixture/harness.mjs';

const root = process.cwd();
const require = createRequire(path.join(root, 'package.json'));
const { build } = require('esbuild');
const { parse, compileScript, compileStyle } = require('vue/compiler-sfc');
const ts = require('typescript');
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(runtime, '_feedback-switch.cjs'))('playwright');
const destination = process.argv[2];
assert(destination && (destination === '--stdout-only' || !destination.startsWith('--')), 'Supply a fresh evidence path or --stdout-only');
const writeEvidence = preparePerformanceEvidence(destination === '--stdout-only' ? undefined : destination, 'results.json');
const staticWakeFeedbackOnly = process.argv.includes('--static-wake-feedback-only');
const sleepProtectionOnly = process.argv.includes('--sleep-protection-only');
const sleepButtonS4Only = process.argv.includes('--sleep-button-s4-only');
const sleepCapabilitiesOnly = process.argv.includes('--sleep-capabilities-only');
const sleepPlanChoicesOnly = process.argv.includes('--sleep-plan-choices-only');
const sleepTimeoutReconcileOnly = process.argv.includes('--sleep-timeout-reconcile-only');
const sleepButtonReconcileOnly = process.argv.includes('--sleep-button-reconcile-only');
const hibernateReconcileOnly = process.argv.includes('--hibernate-reconcile-only');
const fanFeedbackOnly = process.argv.includes('--fan-feedback-only');
const commonStartupOnly = process.argv.includes('--common-startup-only');
const startupToolsOnly = process.argv.includes('--startup-tools-only');
const outputFeedbackOnly = process.argv.includes('--output-feedback-only');
const receiptLayerOnly = process.argv.includes('--receipt-layer-only');
const feedbackTiersOnly = process.argv.includes('--feedback-tiers-only');
const rtssFeedbackOnly = process.argv.includes('--rtss-feedback-only');
const wallpaperPositionOnly = process.argv.includes('--wallpaper-position-only');
const dropdownOwnerCase = process.argv.find(arg => arg.startsWith('--dropdown-owner='))?.slice('--dropdown-owner='.length);
const hibernateBoundary = process.argv.find(arg => arg.startsWith('--hibernate-boundary='))?.slice('--hibernate-boundary='.length);
const hibernateBoundaryModes = ['synthetic','covered','late','scope-changed'];
if (hibernateBoundary !== undefined) assert(hibernateBoundary === 'all' || hibernateBoundaryModes.includes(hibernateBoundary));
const hibernateSizeCase = process.argv.find(arg => arg.startsWith('--hibernate-size='))?.slice('--hibernate-size='.length);
const hibernateSizeModes = ['cancel','unchanged','save','failed','touch','stale','refresh','refresh-overtaken','reduced','read-retired','write-retired'];
if (hibernateSizeCase !== undefined) assert(hibernateSizeCase === 'all' || hibernateSizeModes.includes(hibernateSizeCase));
function verifyHibernateSizeCases(selection, cases) {
  if (selection === undefined) return;
  const modes = selection === 'all' ? hibernateSizeModes : [selection];
  const expected = [720,800].flatMap(height => modes.map(mode => `Hibernate size ${mode} at 1280x${height}`));
  assert.deepEqual(cases, expected, 'Hibernate size fixture must complete every selected case in order');
}

const settingsSource = parse(fs.readFileSync(path.join(root, 'src/views/SettingsView.vue'), 'utf8')).descriptor;
const settingsScript = ts.createSourceFile('settings.ts', settingsSource.scriptSetup.content, ts.ScriptTarget.Latest, true);
const names = new Set(['onUpdatePredownloadChange', 'onFloatingSummonChange', 'changeScopedUiSwitch', 'reconcileScopedUiSwitches', 'onVideoBatteryPauseChange']);
const handlers = settingsScript.statements.filter(n => ts.isFunctionDeclaration(n) && names.has(n.name?.text));
assert.equal(handlers.length, names.size);
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children || []) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
}
const attr = (node, name, value) => node.type === 1 && node.props.some(p => p.type === 6 && p.name === name && (value === undefined || p.value?.content === value));
const settingsTemplate = settingsSource.template.ast;
const update = find(settingsTemplate, n => attr(n, 'class', 'update-background-option')).loc.source;
const floating = find(settingsTemplate, n => n.tag === 'Toggle' && attr(n, 'data-floating-summon-toggle')).loc.source;
const personalVideo = find(settingsTemplate, n => n.tag === 'SwitchControl' && attr(n, 'label', '离电暂停视频')).loc.source;
const steamSource = parse(fs.readFileSync(path.join(root, 'src/views/SteamView.vue'), 'utf8')).descriptor;
const startupAppsSource = parse(fs.readFileSync(path.join(root, 'src/components/CommonStartupApps.vue'), 'utf8')).descriptor;
const steamScript = ts.createSourceFile('steam.ts', steamSource.scriptSetup.content+'\n'+startupAppsSource.scriptSetup.content, ts.ScriptTarget.Latest, true);
const steamNames = new Set(['changeWallpaper','changeWallpaperDownloads','changeWallpaperPauseOnBattery','canUseWallpaperDownloadPreferences','reconcileWallpaperDownloadPreferences',
  'changeControllerCursorHide','changeMenuGameIdRepair','changeOptiClientLink','changeSteamIntegrationPreference','reconcileSteamIntegrationPreferences','setDeckyEnabled','recoverAddonConfig','runAddonEdit','onAddon','onCustomAddon']);
const steamHandlers = steamScript.statements.filter(n => ts.isFunctionDeclaration(n) && steamNames.has(n.name?.text));
assert.equal(steamHandlers.length,steamNames.size);
const steamRows = [n=>n.tag==='SteamWallpaperPlaybackToggle', ...['pause-on-battery','download'].map(key=>n=>attr(n,'data-steam-wallpaper-setting',key)),
  ...['controller-cursor-hide','menu-game-id-repair','opti-client-link'].map(key=>n=>attr(n,'data-steam-setting',key)),
  n=>n.tag==='Toggle'&&attr(n,'label','Steam 插件商店'), n=>n.tag==='Toggle'&&n.props.some(p=>p.exp?.content==='addonConfig?.fixed[l.key].enabled ?? false'),
  n=>n.tag==='Toggle'&&n.props.some(p=>p.exp?.content==='addon.enabled')].map((test,i)=>find((i<7?steamSource:startupAppsSource).template.ast,test).loc.source);
// Use the production static-wake request and receipt checks with a memory-only IPC port.
const yemanSource=fs.readFileSync(path.join(root,'src/bridge/yeman.ts'),'utf8');
const staticWakeBridge=yemanSource.slice(yemanSource.indexOf('export interface StaticWakeOperation'),yemanSource.indexOf('export interface SleepPowerPlanOptimizationResult'));
assert(staticWakeBridge.includes('checkedStaticWakeStatus'));
const sleepGuardBridge=yemanSource.slice(yemanSource.indexOf('export type SleepGuardMode'),yemanSource.indexOf('export interface SleepFactEvent'));
assert(sleepGuardBridge.includes('sleepGuard.setConfig'));
const components = new Set(['@/components/BootModesPanel.vue', '@/components/SteamMonitorSettings.vue']);
const mocks = {
  '@/bridge/monitorOutput': `const f=()=>window.fixture;
    export const onMonitorOutputPreferencesChanged=()=>()=>{},onMonitorHudAvailability=()=>()=>{};
    export const readMonitorOutputPreferences=async()=>structuredClone(f().monitorSaved);
    export const readMonitorOutputRuntime=async()=>({applied:'ymcc',backend:true,ymccAvailable:true});
    export async function saveRtssOsdBlock(){throw Error('Unexpected RTSS policy write')}export async function saveMonitorEditorChanges(changes){await f().effect('monitor-template');const saved=structuredClone(f().monitorSaved);for(const change of changes.values())change.update(saved);f().monitorSaved=saved;return {saved,changed:new Set(changes.keys())};}
    export async function saveMonitorHudChoice(){throw Error('Unexpected monitor appearance write');}
    export const monitorOutputCoordinator={async apply(){throw Error('Unexpected monitor output write')}};`,
  '@/bridge/monitorData': `export const subscribeMonitorSnapshot=()=>()=>{},subscribeMonitorTdpState=()=>()=>{};`,
  '@/bridge/monitorGameLogo': `export const subscribeMonitorGameLogo=()=>()=>{};`,
  '@/bridge/monitorHardwareMetadata': `export const readMonitorCpuName=async()=>'',subscribeMonitorCpuName=()=>()=>{};`,
  '@/bridge/monitorHudUnderlayPicker': `export async function pickNativeHudUnderlayFile(){throw Error('Unexpected native picker')}`,
  'settings-rows': `<script setup lang="ts">
    import { ref } from 'vue';
    import Toggle from '@/components/Toggle.vue';
    import { updatePredownloadState, setUpdatePredownloadEnabled } from '@/bridge/updatePredownload';
    import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
    const settingsFeedbackEpoch=0; // This slice has no section navigation.
    const updateCacheState={busy:false}, errMsg=ref(''), floatingSummonBusy=ref(false), floatingSummonEnabled=ref(false);
    const settingsActive=ref(true), settingsSection=ref('appearance'), isUiVisible=()=>window.fixture.visible;
    import SwitchControl from '@/components/SwitchControl.vue';
    const wallMode='video';
    const videoBatteryPause=ref(false), videoBatteryPauseBusy=ref(false);
    const scopedUiSwitches={floatingSummonEnabled:{busy:floatingSummonBusy,value:floatingSummonEnabled,needsReadback:false,reading:false,section:'appearance',label:'悬浮呼出'},videoBatteryPause:{busy:videoBatteryPauseBusy,value:videoBatteryPause,needsReadback:false,reading:false,section:'appearance',label:'离电暂停视频'}};
    async function setUiScopedSwitch(key,next){await setUiSettings({[key]:next});return getUiSetting(key);}
    async function refreshUiScopedSwitch(key){return getUiSetting(key);}
    const getUiSetting=key=>key==='videoBatteryPause'?window.fixture.settings.videoBatteryPause===true:window.fixture.floating;
    async function setUiSettings(patch){const f=window.fixture;if('videoBatteryPause' in patch){await f.effect('video');if(!f.mismatch)Object.assign(f.settings,patch);}else{await f.effect('floating');if(!f.mismatch)f.floating=patch.floatingSummonEnabled;}}
    ${handlers.map(n=>n.getText(settingsScript)).join('\n')}
    </script><template><div><p role="status">{{errMsg}}</p>${floating}${update}${personalVideo}</div></template>`,
  'steam-rows': `<script setup lang="ts">
    import { ref,shallowRef,computed } from 'vue';
    import Toggle from '@/components/Toggle.vue';
    import SteamWallpaperPlaybackToggle from '@/components/SteamWallpaperPlaybackToggle.vue';
    const f=window.fixture, errMsg=ref(''), errors=ref([]), busy=ref(false), steamChecking=false;
    const wallpaperEnabled=ref(false), wallpaperPauseOnBattery=ref(false), wallpaperDownloadEnabled=ref(false);
    const wallpaperBusy=ref(false), wallpaperBatteryBusy=ref(false), wallpaperDownloadSettingBusy=ref(false);
    const wallpaperError=ref(''),wallpaperBatteryError=ref(''),wallpaperDownloadSettingError=ref('');
    const controllerCursorHide=ref(false),controllerCursorBusy=ref(false),controllerCursorError=ref('');
    const menuGameIdRepair=ref(false),menuGameIdBusy=ref(false),menuGameIdError=ref('');
    const optiClientLink=ref(false),optiLinkBusy=ref(false),optiLinkError=ref('');
    let steamSettingsSection='library';const steamActive=true,isUiVisible=()=>true;
    const steamIntegrationPreferences={steamOptiClientLink:{value:optiClientLink,busy:optiLinkBusy,error:optiLinkError,pending:false},steamControllerCursorHide:{value:controllerCursorHide,busy:controllerCursorBusy,error:controllerCursorError,pending:false},steamMenuGameIdRepair:{value:menuGameIdRepair,busy:menuGameIdBusy,error:menuGameIdError,pending:false}};
    const captureSharedPowerPublicationPermit=()=>({operationKey:'fixture-power',wire:{powerScope:[1,0,0],powerPublicationRevision:1},current:()=>true});
    async function setWallpaperBatteryPreference(next){await setUiSettings({steamWallpaperPauseOnBattery:next});return getUiSetting('steamWallpaperPauseOnBattery');}
    async function setUiScopedSwitch(key,next){await setUiSettings({[key]:next});return getUiSetting(key);}
    async function refreshUiScopedSwitch(key){return getUiSetting(key);}
    const deckyState=ref({enabled:false,revision:0}),deckyBusy=ref(false);let deckyViewEpoch=1;
    const l={key:'steamscale',name:'联动固定项'},index=0,STEAM_ADDONS=[l];
    const addonConfig=shallowRef({fixed:{steamscale:{enabled:false,token:'fixed-0'}},custom:[{id:'custom',name:'联动自选项',enabled:false,token:'custom-0'}]});
    const customAddons=computed(()=>addonConfig.value.custom),addon=computed(()=>customAddons.value[0]);
    const addonList=ref({}),addonConfirmed=ref(true),addonConfigError=ref(''),addonControlsReady=ref(true),addonLaunchBusy=ref(false),addonEditBusy=ref(false);
    let steamSectionFeedbackEpoch=0,presentationEpoch=0,addonViewEpoch=0,addonRecoveryPending=false,addonSubmitted=null,addonUncertainRequest=null,addonRefreshPending=false;
    const getSharedPowerLifecycle=()=>({}),linkedPowerKey=()=>'fixture-power',sharedPowerWriteScope=()=>[1,0,0];
    const ownsSteamButtonPresentation=()=>true,retireAddonRead=()=>{},flushAddonRefresh=()=>{};
    async function editSteamLinkedConfig(config,edit,powerScope,signal,requestId,publication){
      if(powerScope.join(':')!=='1:0:0'||publication!==1)throw Error('original addon power permit required');
      const next=structuredClone(config),fixed=edit.op==='fixed';
      await f.effect(fixed?'fixed':'custom');
      const row=fixed?next.fixed[edit.key]:next.custom.find(item=>item.id===edit.id);
      if(!row||row.token!==edit.expected)return {status:'conflict'};
      row.enabled=edit.enabled;row.token+='-next';
      return {status:'applied',config:next};
    }
    const showNotice=text=>{errors.value.push(text);},deckySidebarSetupFailure=e=>String(e.message);
    function acceptDeckyState(state){if(state.revision>=deckyState.value.revision)deckyState.value=state;}
    const deckySidebar={environment:async()=>null,async setEnabled(enabled){await f.effect('decky');return {enabled:f.mismatch?!enabled:enabled,revision:deckyState.value.revision+1};}};
    const getUiSetting=key=>f.settings[key]===true;
    async function setUiSettings(patch){await f.effect(Object.keys(patch)[0]);if(!f.mismatch)Object.assign(f.settings,patch);}
    const setSteamWallpaperEnabled=enabled=>setUiScopedSwitch('steamDynamicWallpaperEnabled',enabled);
    const wallpaperDownloadReadback=new Set(),downloadCpuBusy=ref(false),downloadCpuThreshold=ref(15);
    const failure=computed(()=>[errMsg.value, ...errors.value,wallpaperError.value,wallpaperBatteryError.value,wallpaperDownloadSettingError.value,controllerCursorError.value,menuGameIdError.value,optiLinkError.value,addonConfigError.value].filter(Boolean).join(' '));
    ${steamHandlers.map(n=>n.getText(steamScript)).join('\n')}
    </script><template><div @click.capture="steamSettingsSection=$event.target.closest('[data-steam-wallpaper-setting]') ? 'integration' : 'library'"><p role="status">{{failure}}</p>${steamRows.join('')}</div></template>`,
  '@/bridge/ipc': `export const isNativeRuntime=false;export function emitNativeEvent(name,data){if(name==='keyFeedback.sound')window.fixture.sounds.push(data);if(name==='keyFeedback.settings')window.fixture.policies.push(data);}
    export async function invoke(cmd){if(cmd!=='window.gestureSummonStatus')throw Error('Unplanned IPC '+cmd);return {enabled:false,available:true};}
    export const on=()=>()=>{};`,
  'gesture-settings': `export const loadUiSettings=async()=>{};
    export const getUiSetting=key=>key==='windowPlacement'?'left':window.fixture.settings.gestureSummonEnabled===true;
    export async function setUiSettings(patch){await window.fixture.effect('gesture');if(!window.fixture.mismatch)Object.assign(window.fixture.settings,patch);}`,
  '@/bridge/topmon': `export const topMonitorData={value:{tempC:55}};`,
  '@/bridge/monitorSnapshotSignals': `export const monitorCpuTemperature=s=>s.tempC;`,
  '@/bridge/deckyFanDisplay': `export function onFanMirrorDisplay(listener){window.fixture.publishFanMirror=listener;return ()=>{delete window.fixture.publishFanMirror;}} export const registerFanMirrorUiBlocker=()=>()=>{},notifyFanMirrorUiGate=()=>{};`,
  '@/bridge/fanDiagnostics': `export function fanDiagnosticLog(){}`,
  '@/bridge/fanHost': `export const fanHostLifecycle={onWakeAdmitted:()=>()=>{},state:'stopped',phase:'idle',controlReady:false,coordinatorSnapshot:{powerGeneration:7}};export const resolveFanEntryAction=()=> 'idle';`,
  '@/bridge/fanFeature': `const curve=[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:20},{tempC:70,dutyPercent:45},{tempC:100,dutyPercent:90}];
    export const FAN_FORCE_PREVIEW=new URLSearchParams(location.search).has('fanReset'),getFanPresetCurve=()=>structuredClone(curve),getFanFeatureSettings=()=>({configured:true,preset:'balanced',nodes:getFanPresetCurve(),presetCurves:{balanced:getFanPresetCurve()},motionEnabled:false});
    export const recordFanHandshake=async()=>{},saveFanCurve=async()=>window.fixture.effect('curve'),saveFanPresetSelection=async()=>{await window.fixture.effect('preset');return curve.map(n=>({...n,dutyPercent:Math.max(15,n.dutyPercent)}));},setFanDiagnosticLoggingEnabled=()=>{},setFanControlActive=()=>{},setFanNavigationDuty=()=>{},setFanMotionEnabled=async()=>{};`,
  '@/bridge/powerLifecycleState': `export const gyroTelemetryReceiptCurrent=()=>false;
    export const requestSharedPowerLifecycleScopedReadback=()=>{};
    export const gamepadUiActionPowerCurrent=(origin,p)=>p?.ready===true &&
      origin?.inputPowerScope?.join(':')===sharedPowerOperationKey(p) &&
      origin.inputPowerPublicationRevision===p.publicationRevision;
    export function onSharedPowerLifecycle(callback,options){
      if(['wallpaper','rtss','sleep-guard'].includes(new URLSearchParams(location.search).get('page'))){
        const listener=()=>callback(getSharedPowerLifecycle());
        window.addEventListener('fixture:power',listener);
        return ()=>window.removeEventListener('fixture:power',listener);
      }
      if(!options?.onFanSuspending)return ()=>{};
      window.fixture.publishFanPower=callback;return ()=>{delete window.fixture.publishFanPower;};
    }
    export function captureSharedPowerPublicationPermit(){
      const p=getSharedPowerLifecycle();if(!p.ready)return null;
      return {wire:{powerScope:sharedPowerWriteScope(p),powerPublicationRevision:p.publicationRevision},current:()=>{
        const live=getSharedPowerLifecycle();return sharedPowerOperationKey(live)===sharedPowerOperationKey(p)&&live.publicationRevision===p.publicationRevision;}};
    }
    export const isSharedFanSuspendSuperseded=()=>false,isUiPowerReady=p=>p?.ready===true,
    sharedPowerWriteScope=p=>p?.ready?[p.gen,p.serial,p.sequence]:null,
    sharedPowerOperationKey=p=>p?.ready?[p.gen,p.serial,p.sequence].join(':'):undefined,
    getSharedPowerLifecycle=()=>{const p=window.fixture.power;return {...p,generation:p.gen,suspendSerial:p.serial,observedNotificationSequence:p.sequence};},isSharedPowerLifecycleAdmitted=p=>p?.ready===true,requestSharedPowerLifecycleReconcile=()=>{};`,
  'sleep-power': `export const getSharedPowerLifecycle=()=>window.fixture.power;
    export const sharedPowerOperationKey=p=>p?.ready?[p.gen,p.serial,p.sequence].join(':'):undefined;
    export function onSharedPowerLifecycle(fn){fn(getSharedPowerLifecycle());return window.fixture.listen('fixture:power',()=>fn(getSharedPowerLifecycle()));}
    export const requestSharedPowerLifecycleReadyConfirmation=()=>()=>{};`,
  'sleep-settings': `import {invoke} from 'sleep-ipc';
    import {captureBootPreferenceWrite} from '@/bridge/bootModeGlobalPreferences';
    import {sharedPowerWriteScope} from '@/bridge/powerLifecycleState';
    const f=()=>window.fixture;
    const getSharedPowerLifecycle=()=>({...f().power,generation:f().power.gen,observedNotificationSequence:f().power.sequence});
    const isSharedPowerLifecycleAdmitted=state=>state.ready;
    ${staticWakeBridge}
    export const PW={YEMAN:'fixture'},captureSleepPowerWrite=(options={},bindPublication=false)=>({...options,powerAdmission:captureStaticWakeAdmission(),publicationBinding:bindPublication?{revision:f().power.publicationRevision}:undefined});
    export const assertPowerButtonPolicy=async()=>{},assertPowerButtonBattery=async()=>{},readSleepTimeoutPolicyConflict=async()=>null;
    ${sleepGuardBridge}
    export const getPowerBtnIdx=async ac=>{f().buttonReads.push([ac,f().power.sequence]);const value=f().sleepButtons[ac?'ac':'dc'];if(f().buttonReadHold)await new Promise(resolve=>f().buttonReadReady.push(resolve));return value;};
    export async function setPowerBtnIdx(ac,value){await f().effect('power-button');if(f().mismatch)throw Error('fixture button write rejected');f().sleepButtons[ac?'ac':'dc']=value;if(f().lostButtonAck)throw Error('fixture timeout after commit');return {saved:true,applied:false};}
    export const getActiveScheme=async()=>f().activeSleepScheme??PW.YEMAN,reactivateCurrentScheme=async()=>{
      const fail=f().failActivation;
      f().schemeActivations++;
      if(f().holdActivation)await new Promise(resolve=>f().releaseActivation=resolve);
      if(fail)throw Error('fixture activation failed');
    };
    export const readHibernateState=async()=>{
      f().hibernateReads.push(f().power.sequence);
      const state={enabledKnown:!f().hibernateUnknown,enabled:f().hibernateEnabled,supportedKnown:!f().hibernateCapabilityUnknown,supported:!f().hibernateUnsupported,fullS4Available:f().hibernateFileUnknown?null:f().hibernateEnabled&&!f().hibernateReduced};
      const caps=f().sleepCapabilityOverride??new URLSearchParams(location.search).get('sleepCapabilities')??'s0';
      if(caps&&caps!=='legacy')Object.assign(state,{
        modernStandbySupported:['unknown','s3-only','no-s3-only'].includes(caps)?null:['s0','both','s0-only'].includes(caps),
        traditionalS3Supported:['unknown','s0-only','no-s0-only'].includes(caps)?null:['s3','both','s3-only'].includes(caps),
      });
      if(f().holdNextHibernateRead){
        f().holdNextHibernateRead=false;
        await new Promise(resolve=>f().releaseHibernateRead=resolve);
      }
      return state;
    };
    export async function setHibernate(on){await f().effect('hibernate');if(!f().hibernateNoEffect)f().hibernateEnabled=on;if(f().lostHibernateAck)throw Error('fixture timeout after commit');return {exitCode:0};}
    export const readHibernateSize=async()=>{
      const value=f().hibernateSize;
      f().hibernateSizeReads++;
      if(f().holdNextHibernateSizeRead){
        f().holdNextHibernateSizeRead=false;
        await new Promise(resolve=>f().releaseHibernateSizeRead=resolve);
      }
      return value;
    };
    export async function setHibernateSize(value,options=captureSleepPowerWrite()){
      const current=captureStaticWakeAdmission();
      if(!current||current.expectedPowerGeneration!==options.powerAdmission?.expectedPowerGeneration||
          current.expectedPowerNotificationSequence!==options.powerAdmission?.expectedPowerNotificationSequence) throw Error('retired sleep power write');
      f().hibernateSizeWrites.push(value);
      await f().effect('hibernate-size');
      f().hibernateSize=value;
      await readHibernateSize();
      return {saved:true,applied:true};
    }
    export const readTotalMemoryGB=async()=>16;
    export const readSleepTimeouts=async()=>{f().sleepTimeoutReads.push(f().power.sequence);const values={...f().sleepTimeouts};if(f().holdNextTimeoutRead){f().holdNextTimeoutRead=false;await new Promise(resolve=>f().releaseTimeoutRead=resolve);}return values;};
    export async function setSleepTimeout(field,ac,value){await f().effect('sleep-timeout');if(f().mismatch)return {saved:false};const key=(ac?'ac':'dc')+field[0].toUpperCase()+field.slice(1);f().sleepTimeouts[key]=value;if(f().lostTimeoutAck)throw Error('fixture timeout after commit');return {saved:true,applied:!f().inactiveSave};}
    const readPreference=key=>{const fixture=f();fixture.preferenceReads.push(key);if(fixture.unreadablePreferences)throw Error('fixture unknown preference');return fixture[key];};
    const savePreference=async(port,key,value)=>{const fixture=f();await fixture.effect(port);fixture[key]=value;if(fixture.lostPreferenceAck===port)throw Error('fixture timeout after commit');};
    export const getSleepPowerPlanOptimizationEnabled=async()=>readPreference('sleepPlan');
    export const setSleepPowerPlanOptimizationEnabled=enabled=>savePreference('sleep-plan','sleepPlan',enabled);
    export const getStaticWakeAutoScanEnabled=async()=>readPreference('staticWakeAutoScan');
    export const setStaticWakeAutoScanEnabled=enabled=>savePreference('scan-preference','staticWakeAutoScan',enabled);`,
  'sleep-api': `export const wakePassword={async set(enabled,options){window.fixture.wakePasswordWrites.push({enabled,...options?.powerAdmission});await window.fixture.effect('wake-password');return {ok:true,known:true,enabled,mixed:false,ac:Number(enabled),dc:Number(enabled),win32Error:0};}};`,
  'sleep-ipc': `export const isNativeRuntime=true;
    export const on=(event,fn)=>window.fixture.listen('ipc:'+event,e=>fn(e.detail));
    export async function invoke(cmd,args){const f=window.fixture;
      if(cmd==='sleepGuard.get'){
        f.guardReads++;
        const state=f.invalidGuardRead?{ok:false}:{...f.guardState};
        if(f.holdGuardRead){f.holdGuardRead=false;await new Promise(resolve=>f.releaseGuardRead=resolve);}
        return state;
      }
      if(cmd==='sleepGuard.setConfig'){
        f.sleepChanges.push(args);
        await f.effect('sleep-guard');
        if(f.guardReply==='denied')return false;
        if(f.guardReply==='malformed')return {ok:false};
        Object.assign(f.guardState,args);
        if(f.guardReply==='superseded-ack') f.guardState.retryOnNonUserWake=false;
        if(f.guardReply==='committed-timeout')throw Error('fixture timeout after commit');
        return true;
      }
      if(cmd==='sleep.staticWake.get'){
        const {requestId}=args;
        if(!requestId)return {...f.staticWakeStatus};
        f.staticWakeReadId=requestId;
        const operation=f.staticWakeOperation?.requestId===requestId?f.staticWakeOperation:{requestId,action:'',state:'unknown'};
        const snapshot={...f.staticWakeStatus,operation};
        if(f.holdStaticWakeRead) await new Promise(resolve=>f.releaseStaticWakeRead=resolve);
        return snapshot;
      }
      if(cmd==='sleep.staticWake.restore'){
        f.staticWakeWrites.push(args);
        f.staticWakeOperation={requestId:args.requestId,action:'restore',state:'running'};
        await f.effect('scan-restore');
        if(f.staticWakeOutcome==='timeout')throw Error('fixture local timeout; operation still running');
        if(f.staticWakeOutcome==='wrong-request')return {ok:true,status:{...f.staticWakeRestored,
          operation:{requestId:'unrelated-request',action:'restore',state:'completed',ok:true}}};
        return f.completeStaticWake(f.staticWakeOutcome);
      }
      const status=ok=>({ok,enabled:f.sleepAuto,phase:f.sleepAuto?'idle':'off',generation:f.power.gen,healthVerified:false});
      if(cmd==='sleepRecovery.autoGet')return status(true);
      if(cmd!=='sleepRecovery.autoSet')throw Error('Unplanned sleep IPC '+cmd);
      f.sleepWrites.push(args);
      await f.effect(cmd);
      if(f.sleepRejected)return status(false);
      if(!f.mismatch)f.sleepAuto=args.enabled;
      window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:status(true)}));
      return status(true);
    }`,
  '@/bridge/mouseModeState': `export const watchMouseModeState=()=>()=>{};`,
  '@/robust/frontendDiagnostics': `export const reportFrontendTrace=()=>{},observeGamepadOverlaySessionEntry=()=>{};`,
  '@/router': `export const ROUTES=['/fan'];`,
  '@/bridge/residentNavigation': `export const residentNavigationRoutes=()=>['/fan'];`,
  'feedback-power': `export const getSharedPowerLifecycle=()=>window.fixture.power;
    export const sharedPowerWriteScope=p=>p?.ready?[p.gen,p.serial,p.sequence]:null;`,
  '@/bridge/uiLifecycle': `export const isUiVisible=()=>window.fixture.visible;
    export const getUiVisibilityState=()=>({visible:isUiVisible()});
    export function onUiVisibilityChange(fn){const cb=()=>fn(getUiVisibilityState());window.addEventListener('fixture:visibility',cb);return()=>window.removeEventListener('fixture:visibility',cb);}`,
  '@/bridge/gamedetect': `export const detectGame=async()=>window.fixture.game;export const getCurrentGame=()=>window.fixture.game;
    export const isGameStatusCurrent=()=>true;export const subscribeGameStatus=()=>()=>{};export const subscribeGameTargetReadiness=()=>()=>{};`,
  '@/bridge/settingsRepository': `export const readPersistedSteamOverlayBoot=async()=>null;export const readSettingsSection=async()=>({...window.fixture.settings});
    export const readKeyFeedbackConfig=async()=>({policy:window.fixture.settings.keyFeedback,baseVibration:70});
    export const getSettingsRecoveryState=()=>({status:'ready'});
    export async function updateSettings(update){await window.fixture.effect('settings');update({ui:window.fixture.settings});}
    export async function updateSettingsWithReceipt(update,select){await updateSettings(update);return structuredClone(select({ui:window.fixture.settings}));}
    export async function saveKeyFeedbackLevel(channel,expected,level){
      const f=window.fixture;
      await f.effect('settings');
      const stored=f.settings.keyFeedback||={};
      const {sound=true,volume=100,soundIntensity=1,vibration=false,intensity=1}=stored;
      const live={sound,volume,soundIntensity,vibration,intensity};
      const tier=channel==='sound'?'soundIntensity':'intensity';
      if(live[channel]!==expected[channel]||live[tier]!==expected[tier]||(channel==='sound'&&volume!==expected.volume))
        return {conflict:true,policy:live};
      const policy={...live,[channel]:level>=0};
      if(level>=0){policy[tier]=level;if(channel==='sound'&&volume===0)policy.volume=100;}
      for(const key of Object.keys(live))if(live[key]!==policy[key])stored[key]=policy[key];
      return {conflict:false,policy};
    }
    export async function saveSettingsSection(_name,patch){await window.fixture.effect('settings');Object.assign(window.fixture.settings,patch)}
    export async function saveFanBootPreference(expected,enabled){
      if(expected===enabled)return {changed:false,enabled};
      const f=window.fixture;
      await f.effect('settings');
      const current=f.settings.fanControl===true;
      if(current!==expected)return {changed:false,enabled:current};
      f.settings.fanControl=enabled;
      return {changed:true,enabled};
    }`,
  '@/bridge/api': `export const shell={hidden:async()=>{throw Error('unexpected shell')}};`,
  '@/bridge/desktopModeStartup': `export const DESKTOP_MODE_BOOT_TASK='desktop',DESKTOP_MODE_BOOT_CHANGED_EVENT='fixture:desktop';export const setDesktopModeStartup=async()=>{};`,
  '@/bridge/networkAccelerationStartup': `export const NETWORK_ACCELERATION_BOOT_CHANGED_EVENT='fixture:network';export const readNetworkAccelerationStartup=async()=>false;export const setNetworkAccelerationStartup=async()=>{};export const maintainNetworkAccelerationStartup=async()=>{throw Error('unexpected network maintenance')};`,
  '@/bridge/gameBarControllerStartup': `export const GAME_BAR_CONTROLLER_CHANGED_EVENT='fixture:gamebar';export const readGameBarControllerEnabled=async()=>false;export const setGameBarControllerEnabled=async()=>{};`,
  '@/bridge/yeman': `const f=()=>window.fixture;
    export const summonGet=async()=>({});
    export function captureRtssOverlayPower(signal){
      const {ready,gen,serial,sequence}=f().power, epoch=f().rtssPowerEpoch??0;
      const check=()=>{const now=f().power;if(signal?.aborted||!ready||!now.ready||now.gen!==gen||now.serial!==serial||now.sequence!==sequence||(f().rtssPowerEpoch??0)!==epoch)throw Error('RTSS_OVERLAY_POWER_EXPIRED');};
      check();return {powerScope:[gen,serial,sequence],publicationRevision:epoch+1,check,async confirm(){check();}};
    }
    export const BOOT_RTSS_TASK='rtss',BOOT_MIRROR_CHANGED_EVENT='fixture:boot',RTSS_ZOOM_MIN=1,RTSS_ZOOM_MAX=12;
    export const captureTaskBatchPower=()=>({}),bindScheduledTaskPower=power=>power;
    export async function taskExists(name){if(name==='节能-能源之星'){++f().taskReads;if(f().taskReadFail)throw Error('fixture task read failed');return f().task}return false;}
    export async function toggleTask(name,on){await f().effect('task');if(!f().mismatch)f().task=on;return on;}
    export const searchState=async()=>'full',readBootMirrorState=async()=>false,setBootMirrorPreference=async v=>v;
    export async function openSearchFolder(){await f().effect('open-search-folder');return f().toolAccepted!==false;}
    export async function openStartupTaskTool(){f().startupLaunch={program:'C:\\\\SOFT\\\\开机启动-计划任务.exe',args:[]};await f().effect('open-startup-tool');return f().toolAccepted!==false;}
    export const readHardwareGpuSchedule=async()=>false,writeHardwareGpuSchedule=async()=>{},readBootRtssState=async()=>false;
    export async function toggleBootRtss(v){if(f().rtssResetFixture)await f().effect('rtss-boot');return f().bootMismatch?!v:v;}
    export async function deleteAllYemanTasks(){await f().effect('delete-startup-tasks');return f().deletedTasks??2;}
    export async function restoreAllYemanTasks(){await f().effect('restore-startup-tasks');return f().restoredTasks??{imported:2,failed:[]};}
    export const rtssRunning=async()=>f().rtss,monitorOn=async()=>f().monitor,readOverlayLayout=async()=>'YeManOBS-W-1.ovl';
    export const readRtssMonitorState=async()=>({layout:await readOverlayLayout(),visible:await monitorOn()});
    export async function toggleRtss(on,current){if(current&&!await current())throw Error('stale fixture RTSS request');await f().effect('rtss');if(!on&&f().rtssPartialStop)throw Error('已停止 1，待确认 1');f().rtss=on;}
    export async function setOverlayLayout(v,zoom,current){if(current&&!await current())throw Error('stale fixture monitor request');await f().effect('monitor');f().monitor=v!=='off';return {mode:'live'};}
    export async function setRtssLimit(){await f().effect('rtss-limit');return !f().limitMismatch;}
    export async function saveFps(side){await f().effect('rtss-'+side);}
    export const setRtssZoom=async()=>({mode:f().rtss?'live':'saved'}),readRtssZoom=async()=>5;`,
};
const entry = `
import {createApp,h,ref,nextTick,KeepAlive} from 'vue';
import Power from './src/views/PowerView.vue';
import Rtss from './src/views/RtssView.vue';
import Settings from 'settings-rows';
import Steam from 'steam-rows';
import Feedback from './src/components/KeyFeedbackSettings.vue';
import Fan from './src/views/FanView.vue';
import Gesture from './src/components/GestureSummonSettings.vue';
import Keyboard from './src/components/ControllerOutputKeyboard.vue';
import OutputAction from './src/components/ControllerOutputAction.vue';
import {newControllerShortcutRule} from '@/bridge/controllerShortcutRules';
import BackgroundPreview from './src/components/BackgroundEffectPreview.vue';
import OverflowGameName from './src/components/OverflowGameName.vue';
import Dropdown from './src/components/Dropdown.vue';
import Toggle from './src/components/Toggle.vue';
import Monitor from './src/components/MonitorOutputSettings.vue';
import SleepRecovery from './src/components/SleepRecoveryPanel.vue';
import SleepGuard from './src/views/SleepGuardView.vue';
import {normalizeMonitorOutput} from '@/bridge/monitorHudModel';
import {bindKeyFeedbackDocument,captureKeyFeedbackAction,feedbackOnChange,publishKeyFeedbackSettings,readKeyFeedback,withKeyFeedbackInputPower} from '@/bridge/keyFeedback';
import {withGamepadActivation} from '@/gamepad/activationEvidence';
import {startGamepad} from '@/gamepad/engine';
import {enqueueGamepadTaskDetached,gamepadSerialPending} from '@/gamepad/serial';
import {registerUpdatePredownloadProvider,setUpdatePredownloadEnabled} from '@/bridge/updatePredownload';
const query=new URLSearchParams(location.search);
const f=window.fixture={sounds:[],policies:[],calls:[],settings:{},task:false,taskReads:0,rtss:true,monitor:true,floating:false,visible:true,game:null,power:{ready:true,gen:7,serial:2,sequence:10,publicationRevision:11},wakePasswordWrites:[]};
f.sleepAuto=false; f.sleepWrites=[];
const staticWakeSeed=query.get('staticWake');
const staticWakeIdle={enabled:false,phase:'idle',lastScanEpoch:0,devices:0,software:0,timers:0,protectedDevices:0,failed:0,restorePending:0,diagnosticSourceReady:true,lastError:''};
f.staticWakeAutoScan=staticWakeSeed!=='off';
f.sleepPlan=true; f.preferenceReads=[];
f.invalidGuardRead=f.unreadablePreferences=query.has('unknownProtection');
f.staticWakeStatus=staticWakeSeed==='off'?{...staticWakeIdle,phase:'restore-pending',lastScanEpoch:1,devices:1,restorePending:1}:
  staticWakeSeed==='on-pending'?{...staticWakeIdle,phase:'restore-pending',lastScanEpoch:1,devices:1,software:1581,timers:2,failed:2,restorePending:1585,lastError:'restore-pending: retry OFF before new scan'}:
  staticWakeSeed==='on'?{...staticWakeIdle,enabled:true,phase:'applied',lastScanEpoch:1,devices:1}:staticWakeIdle;
f.staticWakeWrites=[];
f.staticWakeRestored={...staticWakeIdle,lastScanEpoch:1};
f.completeStaticWake=(outcome='accepted')=>{
  const ok=outcome==='accepted';
  f.staticWakeStatus=ok?f.staticWakeRestored:{...f.staticWakeStatus,failed:Number(outcome==='partial'),
    lastError:outcome==='partial'?'fixture restore item still pending':'power-admission-retired'};
  f.staticWakeOperation={...f.staticWakeOperation,state:'completed',ok};
  return {ok,status:{...f.staticWakeStatus,operation:f.staticWakeOperation}};
};
f.hibernateEnabled=!query.has('hibernateInitiallyOff');f.hibernateReads=[]; f.sleepChanges=[];
const s4Display=query.get('s4Display');
if(s4Display){
 f.hibernateEnabled=!['off','unsupported'].includes(s4Display);
 f.hibernateReduced=s4Display==='reduced';
 f.hibernateFileUnknown=['unknown-file','unknown-support'].includes(s4Display);
 f.hibernateCapabilityUnknown=s4Display==='unknown-support';
 f.hibernateUnsupported=s4Display==='unsupported';
 f.hibernateUnknown=s4Display==='unknown-enabled';
}
f.guardReads=0;f.guardState={enabled:true,mode:'custom',pauseGameOnSleep:true,retryOnEntryFailure:!query.has('entryRetryOff'),
  retryOnSleepTimeout:true,retryOnNonUserWake:query.has('storedNonUserWake'),wakePasswordEnabled:false};
f.hibernateSize=50;f.hibernateSizeReads=0;f.hibernateSizeWrites=[];
f.sleepButtons={ac:2,dc:2};f.buttonReadReady=[];f.buttonReads=[];f.schemeActivations=0;
f.sleepTimeouts={acScreen:0,dcScreen:0,acSleep:0,dcSleep:0,acHibernate:0,dcHibernate:0};
if(query.has('clearUnavailableS4')){
  Object.assign(f.sleepTimeouts,{acHibernate:5,dcHibernate:10});
  f.hibernateReduced=query.get('clearUnavailableS4')==='ac';
  f.hibernateFileUnknown=query.get('clearUnavailableS4')==='dc';
}
f.sleepTimeoutReads=[];
f.listen=(event,fn)=>{window.addEventListener(event,fn);return()=>window.removeEventListener(event,fn);};
f.sleepPower=(ready,gen,sequence)=>{f.power={ready,gen,serial:2,sequence,publicationRevision:(f.power.publicationRevision??0)+1};window.dispatchEvent(new Event('fixture:power'));};
f.rtssPower=ready=>{if(f.power.ready&&!ready)f.rtssPowerEpoch=(f.rtssPowerEpoch??0)+1;f.power={...f.power,ready};window.dispatchEvent(new Event('fixture:power'));};
f.monitorSaved=normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:'A'});
if(query.has('base')) f.settings.keyFeedback={sound:true,volume:Number(query.get('base')),vibration:query.has('both'),intensity:1,futureField:{keep:42}};
f.effect=async port=>{f.calls.push(port);if(f.hold===port)await new Promise(resolve=>f.release=resolve);if(f.fail===port)throw Error('fixture rejected '+port);};
const status=enabled=>({enabled,phase:'idle'});
let stop;
f.provider=(initial=false)=>{stop?.();let listener;
 stop=registerUpdatePredownloadProvider({read:async()=>status(initial),subscribe(fn){listener=fn},async setEnabled(on){await f.effect('predownload');const snapshot=status(f.mismatch?!on:on);listener?.(snapshot);return snapshot;}});};
f.setUpdate=setUpdatePredownloadEnabled;
f.setSound=enabled=>publishKeyFeedbackSettings(readKeyFeedback({sound:enabled}));
f.hide=()=>{f.visible=false;window.dispatchEvent(new Event('ipc:window.hidden'));window.dispatchEvent(new Event('fixture:visibility'));};
f.overlay=session=>window.dispatchEvent(new CustomEvent('ipc:window.overlayPresentation',{detail:{active:!!session,session}}));
f.selectedKeys=[];f.actions=[];
const Nav=()=>h('div',{'data-gp-scope':'feedback-test'},[
  h('div', {style:'display:flex;gap:8px'},[
    h('button',{id:'first',onClick:()=>f.actions.push('first')},'First'),
    h('button',{id:'invalid',disabled:true},'Disabled'),
    h('fieldset',{disabled:true},[h('button',{id:'fieldset-disabled'},'In disabled fieldset')]),
    h('button',{id:'aria-disabled','aria-disabled':'true',onClick:()=>f.actions.push('invalid')},'ARIA disabled'),
    h('span',{id:'tab',role:'tab',tabindex:0,onClick:()=>f.actions.push('tab')},'Tab'),
    h('button',{id:'silent','data-key-feedback-silent':'',onClick:()=>f.actions.push('silent')},'Silent'),
  ]),h('details',[h('summary',{id:'disclosure'},'Disclosure'),h('p','Details')]),
]);
const KeyboardPage=()=>h(Keyboard,{actionId:'keyboard.letter',code:'KeyA',onSelect:(_id,code)=>f.selectedKeys.push(code)});
const outputMounted=ref(true);
f.leaveOutput=async()=>{outputMounted.value=false;await nextTick();};
const outputRule=ref(newControllerShortcutRule('fixture',query.has('chooser')?'window.summon':'keyboard.letter'));
if(!query.has('chooser')) outputRule.value.params={key:'KeyA'};
const outputUnselected=ref(query.has('unselected'));
const outputDisabled=ref(false);
f.disableOutput=disabled=>outputDisabled.value=disabled;
const OutputPage=()=>outputMounted.value?h(OutputAction,{rule:outputRule.value,variant:query.has('steps')?'steps':'tiles',disabled:outputDisabled.value,unselected:outputUnselected.value,
  onAction:(id,accepted)=>{
    if(f.rejectOutput) return;
    f.actions.push(id);outputRule.value={...outputRule.value,actionId:id};outputUnselected.value=false;accepted?.();
  },
  onKeyboard:(_id,keys,_kind,accept)=>{f.selectedKeys.push(...keys.map(key=>key.code));accept(true);},onSequence:(_id,value,accept)=>{f.actions.push(JSON.parse(value));accept(true);},onOpen:open=>{if(!open)f.claimOutputReturn?.();}}):null;
const wallpaperPosition=ref({x:98,y:50});
const Wallpaper=()=>h('div',{style:'width:200px'},[h(BackgroundPreview,{opacity:.6,blur:0,theme:'dark',position:wallpaperPosition.value,
  mediaUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="blue"/></svg>'),
  'onUpdate:position':value=>wallpaperPosition.value=value,onCancelEdit:baseline=>wallpaperPosition.value=baseline,onChange:(value,accepted)=>{
    f.actions.push(value);accepted?.();
  }})]);
const LongName=()=>h('div',{style:'width:140px'},[h(OverflowGameName,{name:'A very long game name '.repeat(9)})]);
const Form=()=>h('div',[
  h('input',{id:'range',type:'range',min:0,max:1,value:0}),
  h('select',{id:'select',onChange:event=>f.actions.push(event.target.value)},[
    h('option',{value:'one'},'One'),h('option',{value:'disabled',disabled:true},'Disabled'),
    h('optgroup',{label:'Hidden',hidden:true},[h('option',{value:'hidden'},'Hidden')]),h('option',{value:'two'},'Two')]),
  h('select',{id:'single',onChange:()=>f.actions.push('invalid')},[h('option','Only one'),h('option',{disabled:true},'Disabled')]),
]);
const Dropdowns=()=>h('div', ['missing','blocked','none'].map(kind=>h(Dropdown,{
  ariaLabel:kind,modelValue:kind==='missing'?'missing':'blocked',
  options:[{value:'blocked',label:'Unavailable',disabled:true},...(kind==='none'?[]:[{value:'one',label:'One'},{value:'two',label:'Two'}])],
  'onUpdate:modelValue':value=>f.actions.push(value),
})));
const dropdownCover=ref(false);
f.coverDropdown=async()=>{dropdownCover.value=true;await nextTick();};
const DropdownOwner=()=>h('div',[
  h('section',{'data-gp-modal':'dropdown-owner',style:'width:360px;min-height:140px'},[h(Dropdown,{
    ariaLabel:'Owned dropdown',modelValue:'one',options:[{value:'one',label:'One'},{value:'two',label:'Two'}],
    'onUpdate:modelValue':value=>f.actions.push(value),
  })]),
  dropdownCover.value?h('section',{'data-gp-modal':'cover',style:'width:360px;min-height:140px'},[h('button',{id:'cover-button'},'Cover action')]):null,
]);
const receiptValues=ref({toggle:false,choice:'one',title:'one',action:false});
f.receiptValues=()=>({...receiptValues.value});
async function receiptCommit(kind,value,accepted){
  await f.effect(kind);
  receiptValues.value[kind]=value;
  accepted?.();
}
const receiptOptions=[{value:'one',label:'One'},{value:'two',label:'Two'}];
const ReceiptLayer=()=>h('section',{'data-gp-modal':'receipt-layer',style:'width:400px;min-height:160px'},[
  h(Toggle,{label:'Receipt toggle',modelValue:receiptValues.value.toggle,commit:(value,accepted)=>receiptCommit('toggle',value,accepted)}),
  h(Dropdown,{ariaLabel:'Receipt choice',modelValue:receiptValues.value.choice,options:receiptOptions,
    commit:(value,accepted)=>receiptCommit('choice',value,accepted)}),
  h('button',{'data-key-feedback-own-cue':'',onClick:event=>feedbackOnChange(event,'InnerTabs','two',
    ()=>receiptValues.value.title,()=>receiptCommit('title','two'))},'Receipt title'),
  h('button',{'data-key-feedback-own-cue':'',onClick:event=>receiptCommit('action',true,captureKeyFeedbackAction(event))},'Receipt action'),
  h(Dropdown,{ariaLabel:'Cover choice',modelValue:'one',options:receiptOptions}),
]);
const MonitorPage=()=>h(Monitor,{previewOnly:true,overviewOnly:query.has('overview')});
const sleepMounted=ref(true);
f.leaveSleep=async()=>{sleepMounted.value=false;await nextTick();};
const feedbackMounted=ref(true);
f.remountFeedback=async()=>{feedbackMounted.value=false;await nextTick();feedbackMounted.value=true;await nextTick();};
const FeedbackPage=()=>feedbackMounted.value?h(Feedback):null;
const SleepPage=()=>h('div',{style:'width:480px'},[h('button',{id:'above-sleep'},'Previous'),sleepMounted.value?h(SleepRecovery):null]);
const SleepGuardPage=()=>sleepMounted.value?h(SleepGuard):null;
const Page={power:Power,rtss:Rtss,settings:Settings,feedback:FeedbackPage,fan:Fan,steam:Steam,gesture:Gesture,nav:Nav,keyboard:KeyboardPage,output:OutputPage,wallpaper:Wallpaper,name:LongName,form:Form,dropdown:Dropdowns,'dropdown-owner':DropdownOwner,'receipt-layer':ReceiptLayer,monitor:MonitorPage,sleep:SleepPage,'sleep-guard':SleepGuardPage}[query.get('page')];
f.fanPress=(el,overlay)=>withKeyFeedbackInputPower([f.power.gen,f.power.serial,f.power.sequence],overlay,()=>withGamepadActivation(el,()=>el.click()));
f.gamepadEvent=(el,kind,detail,overlay)=>withKeyFeedbackInputPower([f.power.gen,f.power.serial,f.power.sequence],overlay,()=>el.dispatchEvent(new CustomEvent(kind,{detail,bubbles:true,cancelable:true})));
let uiSeq=0;
f.startGamepad=()=>startGamepad({router:{currentRoute:{value:{path:Page===SleepGuardPage?'/sleep':Page===Power?'/power':Page===Rtss?'/rtss':'/fan'}},push:f.routePush}});
f.nativeAction=async(action,overlay,power=[f.power.gen,f.power.serial,f.power.sequence])=>{
  window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq:++uiSeq,repeat:false,
    provenance:{session:'fan-engine-fixture',keyFeedbackPower:power,inputPowerScope:power,inputPowerPublicationRevision:f.power.publicationRevision,...(overlay?{overlaySession:overlay}:{})}}}));
  while(gamepadSerialPending()) await new Promise(requestAnimationFrame);
};
f.holdGamepad=async()=>{let signal; const started=new Promise(resolve=>signal=resolve);enqueueGamepadTaskDetached(()=>new Promise(resolve=>{f.releaseGamepad=resolve;signal();}));await started;};
const hidden=ref(false);f.hidePanel=async()=>{hidden.value=true;await nextTick();};
const cssHidden=ref(false);f.hidePanelCss=async()=>{cssHidden.value=true;await nextTick();};
f.provider();bindKeyFeedbackDocument('switch-commit-fixture',readKeyFeedback(query.has('mute')?{sound:false}:f.settings.keyFeedback));
const globalRefreshKey=ref(0);
f.refreshPage=()=>{globalRefreshKey.value++;};
createApp({setup:()=>()=>h('section',{hidden:hidden.value,style:{display:cssHidden.value?'none':undefined}},[Page===Power?h(KeepAlive,null,{default:()=>h(Power)}):h(Page,query.has('compact')?{compact:true}:undefined)])}).provide('globalRefreshKey',globalRefreshKey).mount('#app');`;
const styles = [];
function compile(source, file) {
  const { descriptor, errors } = parse(source, { filename: file });
  assert.deepEqual(errors, []);
  const id = 'data-v-feedback-' + path.basename(file, '.vue');
  for (const style of descriptor.styles) {
    const css = compileStyle({ source: style.content, filename: file, id, scoped: style.scoped });
    assert.deepEqual(css.errors, []);
    styles.push(css.code);
  }
  return { contents: compileScript(descriptor, { id, inlineTemplate: true }).content.replace('export default', 'const view =') + `\nview.__scopeId=${JSON.stringify(id)};export default view;`, loader: 'ts', resolveDir: path.dirname(file) };
}
const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, write: false, bundle: true,
  alias: { '@': path.join(root, 'src') }, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl' },
  plugins: [{ name: 'feedback-switch-boundaries', setup(b) {
    b.onResolve({ filter: /.*/ }, a => {
      if (commonStartupOnly && a.importer === '<stdin>' && /^\.\/src\/(views|components)\/.*\.vue$/.test(a.path))
        return { path: 'unused-page', namespace:'fixture' };
      if (a.importer.endsWith('GestureSummonSettings.vue') && a.path==='@/bridge/uiSettings') return { path: 'gesture-settings', namespace:'fixture' };
      if (a.importer.endsWith('SleepGuardView.vue') && a.path==='@/bridge/yeman') return { path:'sleep-settings',namespace:'fixture' };
      if (a.importer.endsWith('SleepGuardView.vue') && a.path==='@/bridge/api') return { path:'sleep-api',namespace:'fixture' };
      if (a.importer.endsWith('SleepRecoveryPanel.vue') && a.path==='@/bridge/powerLifecycleState') return { path:'sleep-power',namespace:'fixture' };
      if ((a.importer.endsWith('SleepRecoveryPanel.vue') && a.path==='@/bridge/ipc') ||
          (a.importer.endsWith('sleepRecovery.ts') && a.path==='./ipc')) return { path:'sleep-ipc',namespace:'fixture' };
      if (a.importer.endsWith('keyFeedback.ts') && a.path === './ipc') return { path: '@/bridge/ipc', namespace: 'fixture' };
      if (a.importer.endsWith('keyFeedback.ts') && a.path === './powerLifecycleState') return { path: 'feedback-power', namespace: 'fixture' };
      if (a.path in mocks || components.has(a.path)) return { path: a.path, namespace: 'fixture' };
    });
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => a.path.endsWith('-rows') ? compile(mocks[a.path], path.join(root, a.path+'.vue')) :
      { contents: mocks[a.path] ?? 'export default {};', resolveDir: root, loader: 'ts' });
    b.onLoad({ filter: /\.vue$/ }, a => compile(fs.readFileSync(a.path, 'utf8'), a.path));
  } }],
});
const js = bundle.outputFiles[0].text;
const server = createServer((request, response) => {
  const script = request.url === '/fixture.js';
  response.setHeader('Content-Type', script ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
  response.end(script ? js : `<!doctype html><style>${styles.join('\n')}</style><div id="app"></div><script src="/fixture.js"></script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const cases = [], errors = [];
let activeCase = null, failure = null;
let browserRun;
try {
  browserRun = await launchBootBrowser(() => chromium, { executablePath:process.env.YMCC_UI_BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  const page = await browserRun.browser.newPage({ hasTouch: true });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('switch', { name, exact:true });
  const sounds = () => page.evaluate(() => window.fixture.sounds);
  async function check(name, pageName, run) {
    if (commonStartupOnly && !/^联动(固定|自选)项/.test(name)) return;
    if (startupToolsOnly && !name.startsWith('Startup tools direction and receipt feedback')) return;
    if (sleepProtectionOnly && !pageName.startsWith('sleep-guard&protectionFeedback=1')) return;
    if (sleepButtonS4Only && !pageName.startsWith('sleep-guard&s4Button=')) return;
    if (sleepCapabilitiesOnly && !/^sleep-guard&(sleepCapabilities|s4Display)=/.test(pageName)) return;

    if (sleepPlanChoicesOnly && !name.startsWith('Eight sleep plan choices ')) return;
    if (sleepTimeoutReconcileOnly && !pageName.startsWith('sleep-guard&timeoutReconcile=')) return;
    if (sleepButtonReconcileOnly && !pageName.startsWith('sleep-guard&buttonReconcile=')) return;
    if (process.argv.includes('--sleep-button-activation-retirement-only') && !/^sleep-guard&buttonReconcile=activation-(success|scope-before-dispatch|scope-before-receipt)$/.test(pageName)) return;
    if (hibernateReconcileOnly && !pageName.startsWith('sleep-guard&hibernateReconcile=')) return;
    if (staticWakeFeedbackOnly && !pageName.startsWith('sleep-guard&staticWake=')) return;
    if (fanFeedbackOnly && !/^fan(?:&|$)/.test(pageName)) return;
    if (outputFeedbackOnly && !/^output(?:&|$)/.test(pageName)) return;
    if (receiptLayerOnly && pageName !== 'receipt-layer') return;
    if (feedbackTiersOnly && !/^feedback(?:&|$)/.test(pageName)) return;
    if (rtssFeedbackOnly && pageName !== 'rtss') return;
    if (wallpaperPositionOnly && pageName !== 'wallpaper') return;
    if (dropdownOwnerCase && pageName !== 'dropdown-owner&case='+dropdownOwnerCase) return;
    if (hibernateBoundary === 'all' && !pageName.startsWith('sleep-guard&hibernateBoundary=')) return;
    if (hibernateBoundary && hibernateBoundary !== 'all' && pageName !== 'sleep-guard&hibernateBoundary='+hibernateBoundary) return;
    if (hibernateSizeCase === 'all' && !pageName.startsWith('sleep-guard&hibernateSize=')) return;
    if (hibernateSizeCase && hibernateSizeCase !== 'all' && pageName !== 'sleep-guard&hibernateSize='+hibernateSizeCase) return;
    activeCase = name;
    await page.goto(`http://127.0.0.1:${server.address().port}/?page=${pageName}`);
    await run();
    assert.deepEqual(errors, []);
    cases.push(name);
    activeCase = null;
    // Keep stdout machine-readable in the no-report-file mode.
    if (writeEvidence) console.log('PASS ' + name);
    else console.error('PASS ' + name);
  }
  async function set(fields) { await page.evaluate(v => Object.assign(window.fixture, v), fields); }
  for (const [mode,label] of [['s0','S0 现代待机'],['s3','S3 传统睡眠'],['both','S0 现代待机、S3 传统睡眠'],
    ['none','未报告支持 S0 或 S3'],['unknown','未知'],['legacy','未知'],
    ['s0-only','S0 现代待机；S3 支持情况未知'],['s3-only','S3 传统睡眠；S0 支持情况未知'],
    ['no-s0-only','未报告支持 S0；S3 支持情况未知'],['no-s3-only','未报告支持 S3；S0 支持情况未知']]) {
    await check('Sleep capability display: '+mode,'sleep-guard&sleepCapabilities='+mode,async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const status=page.getByRole('status',{name:'系统报告的睡眠能力'});
      await status.filter({hasText:'系统报告的睡眠能力：'+label}).waitFor();
      assert.equal(await status.textContent(),'系统报告的睡眠能力：'+label);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  }
  for (const [mode,text] of [
    ['s0','系统报告支持 S0 现代待机，未报告支持 S3。'],
    ['s3','系统报告支持 S3 传统睡眠，未报告支持 S0。'],
    ['both','系统报告支持 S0 和 S3；仅凭按键设置不能确定使用哪一种。'],
    ['s0-only','系统报告支持 S0 现代待机，S3 支持情况未知。'],
    ['s3-only','系统报告支持 S3 传统睡眠，S0 支持情况未知。'],
    ['unknown','系统未确认 S0 或 S3 支持，不能判断按键将使用哪种睡眠。'],
    ['none','系统未报告支持 S0 或 S3，不能将此设置视为可用的睡眠。'],
  ]) {
    await check('Power button sleep mode is a capability hint: '+mode,'sleep-guard&sleepCapabilities='+mode,async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const hint=page.getByRole('status',{name:'电源键睡眠说明'});
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.equal(await hint.count(),0); // neither setting requests Sleep
      await page.evaluate(()=>{const f=window.fixture;f.sleepPower(false,8,11);f.sleepButtons={ac:0,dc:1};f.sleepPower(true,9,12);});
      await hint.waitFor({timeout:2500});
      assert.equal(await hint.textContent(),`插电（AC）配置为「睡眠」，由 Windows 决定。${text}这不是本次已入睡的证明。`);
      await page.evaluate(()=>window.fixture.sleepPower(false,10,13));
      await hint.waitFor({state:'detached',timeout:2500});
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  }
  for (const [mode,capability] of [
    ['available','完整 S4 休眠可用'],['reduced','当前没有可用的完整休眠文件'],
    ['off','系统休眠已关闭'],['unsupported','此设备不支持 S4 休眠'],
    ['unknown-file','完整休眠文件状态未知'],['unknown-support','S4 支持情况未知'],
  ]) {
    await check('Power button hibernate is scoped to its configured supply: '+mode,
      'sleep-guard&s4Display='+mode+'&sleepCapabilities=s3',async()=>{
        await page.locator('[data-settings-section="power"]').click();
        const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
        const sleep=page.getByRole('status',{name:'电源键睡眠说明'});
        const hibernate=page.getByRole('status',{name:'电源键休眠说明'});
        await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
        assert.equal(await hibernate.count(),0);
        await page.getByRole('status',{name:'完整 S4 休眠状态'}).filter({hasText:capability}).waitFor();
        for (const supply of [ac, page.getByRole('button',{name:'电池时电源按钮操作',exact:true})]) {
          await supply.click();
          const option = page.getByRole('option',{name:'休眠',exact:true});
          await option.waitFor();
          assert.equal(await option.isDisabled(), mode==='unsupported');
          assert.equal(await page.getByRole('option',{name:'睡眠',exact:true}).isEnabled(),true);
          await supply.press('Escape');
          await option.waitFor({state:'hidden'});
        }
        await page.evaluate(()=>{const f=window.fixture;f.sleepPower(false,8,11);f.sleepButtons={ac:1,dc:0};f.sleepPower(true,9,12);});
        await hibernate.waitFor({timeout:2500});
        assert.equal(await hibernate.textContent(),`插电（AC）配置为「休眠」。${capability}；这不是本次已进入 S4 的证明。`);
        await sleep.waitFor({timeout:2500});
        assert.match(await sleep.textContent(),/^电池（DC）配置为「睡眠」.*系统报告支持 S3/);
        await page.evaluate(()=>window.fixture.sleepPower(false,10,13));
        await hibernate.waitFor({state:'detached',timeout:2500});
        assert.equal(await sleep.count(),0);
        await page.evaluate(()=>{const f=window.fixture;f.sleepButtons={ac:1,dc:1};f.sleepPower(true,11,14);});
        await hibernate.filter({hasText:'插电（AC）和电池（DC）配置为「休眠」'}).waitFor({timeout:2500});
        assert.equal(await sleep.count(),0);
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      });
  }
  for (const [mode,acAction,dcAction,screenOff,noAction] of [
    ['s0',3,0,'插电（AC）',''],
    ['s3',1,3,'电池（DC）',''],
    ['unknown',3,3,'插电（AC）和电池（DC）',''],
    ['both',2,3,'电池（DC）','插电（AC）'],
    ['none',2,2,'','插电（AC）和电池（DC）'],
  ]) {
    await check(`Power button screen-off and no-op are not sleep: ${mode}/${acAction}/${dcAction}`,
      'sleep-guard&sleepCapabilities='+mode,async()=>{
        await page.locator('[data-settings-section="power"]').click();
        const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
        const screen=page.getByRole('status',{name:'电源键关屏说明'});
        const none=page.getByRole('status',{name:'电源键不操作说明'});
        await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
        await page.evaluate(([ac,dc])=>{const f=window.fixture;f.sleepPower(false,8,11);f.sleepButtons={ac,dc};f.sleepPower(true,9,12);},[acAction,dcAction]);
        if(screenOff){
          await screen.waitFor({timeout:2500});
          assert.equal(await screen.textContent(),`${screenOff}配置为「关闭屏幕」。这不是睡眠或休眠设置；实际表现以系统为准。`);
        }else assert.equal(await screen.count(),0);
        if(noAction){
          await none.waitFor({timeout:2500});
          assert.equal(await none.textContent(),`${noAction}配置为「不操作」。此项不配置按键发起睡眠或休眠。`);
        }else assert.equal(await none.count(),0);
        const sleep=page.getByRole('status',{name:'电源键睡眠说明'});
        const s4=page.getByRole('status',{name:'电源键休眠说明'});
        if(dcAction===0) await sleep.filter({hasText:'电池（DC）配置为「睡眠」'}).waitFor();
        else assert.equal(await sleep.count(),0);
        if(acAction===1) await s4.filter({hasText:'插电（AC）配置为「休眠」'}).waitFor();
        else assert.equal(await s4.count(),0);
        await page.evaluate(()=>window.fixture.sleepPower(false,10,13));
        await screen.waitFor({state:'detached',timeout:2500});
        await none.waitFor({state:'detached',timeout:2500});
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      });
  }
  await check('S0 repair plan eligibility separates AC/DC and retires stale plan readback',
    'sleep-guard&sleepCapabilities=s0',async()=>{
      const note=page.getByRole('status',{name:'S0 自动补救的电源键条件',exact:true});
      const apply=async(ac,dc,scheme,gen,seq)=>page.evaluate(([ac,dc,scheme,gen,seq])=>{
        const f=window.fixture;
        f.sleepPower(false,gen,seq);if(scheme)f.activeSleepScheme=scheme;
        f.sleepButtons={ac,dc};f.sleepPower(true,gen+1,seq+1);
      },[ac,dc,scheme,gen,seq]);
      await note.filter({hasText:'插电（AC）：不操作，不触发补救。'}).waitFor();
      await apply(0,1,null,8,11);
      await note.filter({hasText:'插电（AC）：睡眠，满足按键设置条件。'}).waitFor();
      assert.match(await note.textContent(),/电池（DC）：休眠，不触发补救。/);
      assert.match(await note.textContent(),/仍以 Windows 本轮证据为准/);
      for(const label of ['入睡失败重试','睡眠超时','非手动唤醒重睡'])
        assert.match(await button(label).getAttribute('aria-describedby'),/\bsleep-repair-button-scope\b/);
      await page.evaluate(()=>window.fixture.sleepPower(false,10,13));
      await note.waitFor({state:'detached'}); // S0 capability itself is unconfirmed during suspend.
      await page.evaluate(()=>{
        const f=window.fixture;f.buttonReadHold=true;f.sleepButtons={ac:3,dc:null};
        f.sleepPower(true,11,14);
      });
      await page.waitForFunction(()=>window.fixture.buttonReadReady.length===2);
      await note.filter({hasText:'电源键设置待确认'}).waitFor();
      assert.doesNotMatch(await note.textContent(),/满足按键设置条件/);
      await page.evaluate(()=>{
        const f=window.fixture;f.buttonReadHold=false;f.buttonReadReady.splice(0).forEach(release=>release());
      });
      await note.filter({hasText:'插电（AC）：关闭屏幕，不触发补救。'}).waitFor();
      assert.match(await note.textContent(),/电池（DC）：动作待确认/);
      await apply(0,0,'external-plan',12,15);
      await note.filter({hasText:'不能用野蛮电源计划的保存值判断当前电源键'}).waitFor();
      assert.doesNotMatch(await note.textContent(),/满足按键设置条件/);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  for (const [mode,initiallyOn,canEnable] of [['s0',false,true],['s0-only',false,true],
    ['s3',false,false],['unknown',false,false],['legacy',false,false],['s3',true,false],['unknown',true,false]]) {
    await check(`Non-user re-sleep: ${mode} / ${initiallyOn?'stored-on':'off'}`,
      'sleep-guard&sleepCapabilities='+mode+(initiallyOn?'&storedNonUserWake=1':''),async()=>{
        const control=button('非手动唤醒重睡'), classicControl=button('睡眠暂停游戏');
        await enabled(classicControl);
        const note=page.getByRole('status',{name:'非手动唤醒重睡适用性'});
        if (canEnable) await enabled(control);
        else await note.waitFor();
        assert.equal(await control.isEnabled(),canEnable||initiallyOn);
        assert.equal(await control.getAttribute('aria-checked'),String(initiallyOn));
        assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
        if (canEnable||initiallyOn) {
          await control.click();
          await page.waitForFunction(initial=>document.querySelector('[role="switch"][aria-label="非手动唤醒重睡"]')?.getAttribute('aria-checked')===String(!initial),initiallyOn);
          assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',retryOnNonUserWake:!initiallyOn}]);
          if (initiallyOn) assert.equal(await control.isDisabled(),true);
        }
      });
  }
  for (const [mode,initiallyOn,canEnable] of [['s0',false,true],['both',false,true],
    ['s3',false,false],['unknown',false,false],['s3',true,false],['unknown',true,false]]) {
    await check(`Entry-failure repair: ${mode} / ${initiallyOn?'stored-on':'off'}`,
      'sleep-guard&sleepCapabilities='+mode+(initiallyOn?'':'&entryRetryOff=1'),async()=>{
        const control=button('入睡失败重试');
        await enabled(button('睡眠暂停游戏'));
        await enabled(button('睡眠超时'));
        if (canEnable) await enabled(control);
        else await page.getByRole('status',{name:'入睡失败重试适用性'}).waitFor();
        assert.equal(await control.getAttribute('aria-checked'),String(initiallyOn));
        assert.equal(await control.isEnabled(),canEnable||initiallyOn);
        assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
        if (canEnable||initiallyOn) {
          await control.click();
          await page.waitForFunction(initial=>document.querySelector('[role="switch"][aria-label="入睡失败重试"]')?.getAttribute('aria-checked')===String(!initial),initiallyOn);
          assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',retryOnEntryFailure:!initiallyOn}]);
          if (initiallyOn) assert.equal(await control.isDisabled(),true);
        } else {
          await control.evaluate(el=>el.click());
          assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
        }
      });
  }
  await check('Entry-failure capability refresh never writes a preference', 'sleep-guard&sleepCapabilities=unknown&entryRetryOff=1',async()=>{
    const control=button('入睡失败重试');
    await page.getByRole('status',{name:'入睡失败重试适用性'}).waitFor();
    assert.equal(await control.isDisabled(),true);
    await page.evaluate(()=>{const f=window.fixture;f.sleepCapabilityOverride='s0';f.refreshPage();});
    await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'false');
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
    await control.click();
    await page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="入睡失败重试"]')?.getAttribute('aria-checked')==='true');
    await page.evaluate(()=>{const f=window.fixture;f.sleepCapabilityOverride='s3';f.refreshPage();});
    await page.getByRole('status',{name:'入睡失败重试适用性'}).waitFor();
    await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'true');
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',retryOnEntryFailure:true}]);
  });
  for (const [mode,scope] of [['s0','S0 现代待机'],['s3','不适用于 S3 睡眠或 S4 休眠'],
    ['unknown','尚未确认 S0 现代待机支持'],['legacy','尚未确认 S0 现代待机支持']]) {
    await check('Sleep timeout reports original-evidence scope: '+mode,'sleep-guard&sleepCapabilities='+mode,async()=>{
      const control=button('睡眠超时');
      const note=page.getByRole('status',{name:'睡眠超时适用性'});
      await enabled(control);
      await note.filter({hasText:scope}).waitFor();
      assert.equal(await control.getAttribute('aria-describedby'),
                   mode==='s0'?'sleep-timeout-capability sleep-repair-button-scope':'sleep-timeout-capability');
      assert.match(await note.textContent(),/电源键操作须为「睡眠」.*物理电源键/);
      assert.match(await note.textContent(),/仅暗屏不触发/);
      assert.equal(await control.getAttribute('aria-checked'),'true');
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
      if(mode==='s3'){
        await page.evaluate(()=>{const f=window.fixture;f.sleepCapabilityOverride='s0';f.refreshPage();});
        await note.filter({hasText:'适用于 S0 现代待机'}).waitFor();
        assert.equal(await control.getAttribute('aria-checked'),'true');
        assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
      }
      await control.click();
      await page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="睡眠超时"]')?.getAttribute('aria-checked')==='false');
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',retryOnSleepTimeout:false}]);
    });
  }
  await check('Sleep capabilities discard a response across the shared suspend boundary',
    'sleep-guard&sleepCapabilities=s3&entryRetryOff=1&hibernateInitiallyOff=1',async()=>{
      const entry=button('入睡失败重试');
      const hint=page.getByRole('status',{name:'入睡失败重试适用性'});
      const timeoutHint=page.getByRole('status',{name:'睡眠超时适用性'});
      await hint.filter({hasText:'未报告支持 S0'}).waitFor();
      assert.equal(await entry.isDisabled(),true);
      await page.evaluate(()=>{
        const f=window.fixture;
        f.sleepCapabilityOverride='s0';f.hibernateEnabled=true;f.holdNextHibernateRead=true;f.refreshPage();
      });
      await page.waitForFunction(()=>!!window.fixture.releaseHibernateRead);
      await page.evaluate(()=>{const f=window.fixture;f.sleepPower(false,21,26);f.releaseHibernateRead();});
      await hint.filter({hasText:'待确认'}).waitFor({timeout:2000});
      assert.match(await timeoutHint.textContent(),/待确认/);
      assert.equal(await entry.isDisabled(),true);
      await page.locator('[data-settings-section="power"]').click();
      const s4=page.getByRole('status',{name:'完整 S4 休眠状态'});
      await s4.filter({hasText:'待确认'}).waitFor();
      assert.equal(await button('系统休眠开关').isDisabled(),true);
      const reads=await page.evaluate(()=>window.fixture.hibernateReads.length);
      await page.evaluate(()=>{
        const f=window.fixture;
        f.sleepCapabilityOverride='s3';f.hibernateEnabled=false;f.sleepPower(true,22,27);
      });
      await s4.filter({hasText:'系统休眠已关闭'}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.hibernateReads.length),reads+1);
      await page.locator('[data-settings-section="protection"]').click();
      await hint.filter({hasText:'未报告支持 S0'}).waitFor();
      assert.equal(await entry.isDisabled(),true);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
    });
  for (const [mode,label] of [['full','完整 S4 休眠可用'],['off','系统休眠已关闭'],
    ['unsupported','此设备不支持 S4 休眠'],['reduced','当前没有可用的完整休眠文件'],
    ['unknown-file','完整休眠文件状态未知'],['unknown-support','S4 支持情况未知'],
    ['unknown-enabled','待确认']]) {
    await check('S4 availability display: '+mode,'sleep-guard&s4Display='+mode,async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const status=page.getByRole('status',{name:'完整 S4 休眠状态'});
      await status.filter({hasText:label}).waitFor();
      assert.equal(await status.textContent(),'完整 S4 休眠状态：'+label);
      const state=await page.evaluate(()=>({calls:window.fixture.calls,reads:window.fixture.hibernateReads}));
      assert.deepEqual(state.calls,[]);
      assert.equal(state.reads.length,1);
      // A completed read with an unknown switch does not settle scoped recovery.
      if (mode==='unknown-enabled') {
        assert.equal(await page.getByRole('switch',{name:'系统休眠开关'}).isDisabled(),true);
      }
    });
  }
  async function waitHeld() { await page.waitForFunction(() => typeof window.fixture.release === 'function'); }
  async function release() { await page.evaluate(() => window.fixture.release()); }
  async function enabled(control) { await page.waitForFunction(name => [...document.querySelectorAll('[role=switch]')].some(e => e.getAttribute('aria-label') === name && !e.disabled), await control.getAttribute('aria-label')); }
  async function expected(cue, overlay, power=[7,2,10]) {
    await page.waitForFunction(() => window.fixture.sounds.length > 0);
    assert.deepEqual(await sounds(), [{cue,document:'switch-commit-fixture',power,...(overlay ? {overlay} : {})}]);
  }
  const sleepPort='sleepRecovery.autoSet';
  const sleepSwitch=()=>button('睡眠唤醒 Steam 自动修复');
  const sleepWrites=()=>page.evaluate(()=>window.fixture.sleepWrites);
  const clearCues=()=>page.evaluate(()=>{window.fixture.sounds=[];});
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const pad=async (action, power)=>{
    await clearCues();
    await page.evaluate(([action,power])=>window.fixture.nativeAction(action,undefined,power),[action,power]);
  };
  const keyboard=()=>page.locator('.keyboard-output-dialog');
  const outputSummary=()=>page.locator('.output-summary');
  for (const height of [720,800]) for (const [kind,label,value,cue] of [
    ['toggle','Receipt toggle',true,'ToggleOn'], ['choice','Receipt choice','two','DefaultOk'],
    ['title','Receipt title','two','InnerTabs'], ['action','Receipt action',true,'DefaultOk'],
  ]) {
    for (const covered of [false,true]) await check(`Receipt ${kind} ${covered?'covered':'visible'} at 1280×${height}`, 'receipt-layer', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const control=page.getByRole(kind==='toggle'?'switch':'button',{name:label,exact:true});
      const cover=page.getByRole('button',{name:'Cover choice',exact:true});
      await control.focus();
      if(kind==='choice'){
        await pad('confirm');await expected('DefaultOk');
        await pad('nav-down');await expected('BasicNav');
      }
      await set({hold:kind});
      await pad('confirm');await waitHeld();
      assert.deepEqual(await sounds(),[]);
      if(covered){
        await cover.focus();await pad('confirm');await expected('DefaultOk');
        assert.equal(await cover.getAttribute('aria-expanded'),'true');
        await clearCues();
      }
      await release();
      await page.waitForFunction(([kind,value])=>window.fixture.receiptValues()[kind]===value,[kind,value]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[kind]);
      if(covered){
        assert.equal(await cover.getAttribute('aria-expanded'),'true');
        assert.deepEqual(await sounds(),[],'Successful writes cannot add an underlay acknowledgement');
        await pad('back');await expected('DefaultOk');
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[kind]);
      }else await expected(cue);
    });
  }
  for (const height of [720,800]) {
    await check('Keyboard symbol switch owns one cue in both input paths at 1280x'+height, 'output', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      await outputSummary().focus(); await pad('confirm'); await expected('ShowModal');
      const symbols=keyboard().getByRole('button',{name:/^符号层/});
      const close=keyboard().getByRole('button',{name:/返回/});
      await close.focus(); await pad('nav-left');
      assert.equal(await active(symbols),true); await expected('BasicNav');
      assert.equal(await symbols.textContent(),'符号层 关');
      await pad('confirm');
      assert.equal(await symbols.textContent(),'符号层 开');
      assert.deepEqual((await sounds()).map(record=>record.cue),['ToggleOn']);
      await clearCues(); await symbols.tap(); await expected('ToggleOff');
      assert.equal(await symbols.textContent(),'符号层 关');
      await symbols.focus(); await pad('confirm',[6,2,9]);
      assert.equal(await symbols.textContent(),'符号层 开');
      assert.deepEqual(await sounds(),[],'A stale stamp cannot play the switch cue');
      await symbols.evaluate(el=>el.click());
      assert.equal(await symbols.textContent(),'符号层 关');
      assert.deepEqual(await sounds(),[],'A programmatic click cannot play the switch cue');
      await clearCues(); await symbols.tap(); await expected('ToggleOn');
      await symbols.focus(); await pad('confirm'); await expected('ToggleOff');
      assert.equal(await active(symbols),true);
      await pad('nav-right'); assert.equal(await active(close),true); await expected('BasicNav');
      await pad('back'); await expected('HideModal'); await keyboard().waitFor({state:'detached'});
      assert.deepEqual(await page.evaluate(()=>[window.fixture.selectedKeys,window.fixture.actions]),[[],[]]);
    });
  }
  await check('Shortcut output keyboard owns open and cancellation but selection sounds once', 'output', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    const opener=outputSummary(); await opener.focus();
    await pad('confirm'); await expected('ShowModal'); await keyboard().waitFor();
    await pad('back'); await expected('HideModal'); await keyboard().waitFor({state:'detached'});
    await page.waitForFunction(()=>document.activeElement?.matches('.output-summary'));
    assert.deepEqual(await page.evaluate(()=>window.fixture.selectedKeys),[]);
    await clearCues(); await opener.click(); await expected('ShowModal');
    await keyboard().getByRole('button',{name:'选择 KeyF',exact:true}).focus();
    await pad('confirm'); await expected('DefaultOk'); await keyboard().waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.fixture.selectedKeys),['KeyF']);
  });
  for(const variant of ['tiles','steps']) {
    await check('Choosing keyboard output from '+variant+' picker launches the same acknowledged modal', 'output&chooser=1'+(variant==='steps'?'&steps=1':''), async () => {
      await page.evaluate(()=>window.fixture.startGamepad());
      await outputSummary().focus(); await pad('confirm'); await expected('DefaultOk');
      const type=page.getByRole('button',{name:/^键盘按键/}); await type.focus();
      await pad('confirm'); await expected('ShowModal'); await keyboard().waitFor();
      await pad('back'); await expected('HideModal'); await keyboard().waitFor({state:'detached'});
      assert.equal(await type.isVisible(),true);
      assert.deepEqual(await page.evaluate(()=>window.fixture.selectedKeys),[]);
    });
  }
  for (const height of [720,800]) {
    await check('Output picker B returns to the correct focus once at 1280x'+height, 'output&chooser=1&steps=1', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const opener=outputSummary();
      const picker=page.locator('.output-picker');
      const system=picker.getByRole('button',{name:/^系统动作/});
      const input=picker.getByRole('button',{name:/^输入功能/});
      for (const stamp of [undefined,[6,2,9]]) {
        await opener.focus(); await pad('confirm'); await expected('DefaultOk');
        assert.equal(await active(system),true);
        await pad('nav-down'); assert.equal(await active(picker.getByRole('button',{name:/^键盘按键/})),true); await expected('BasicNav');
        await pad('nav-down'); assert.equal(await active(input),true); await expected('BasicNav');
        await pad('confirm'); await expected('DefaultOk');
        const firstAction=picker.locator('.output-choice').first();
        assert.equal(await active(firstAction),true,'Entering the input action list lands focus without a second cue');
        await pad('back',stamp);
        await picker.locator('.output-types').waitFor();
        assert.deepEqual((await sounds()).map(record=>record.cue),stamp?[]:['BasicNav'],'B from the action list owns one navigation cue');
        assert.equal(await active(input),true,'B returns to the category that opened the list');
        await pad('back',stamp); await picker.waitFor({state:'detached'});
        await page.waitForFunction(()=>document.activeElement?.matches('.output-summary'));
        assert.deepEqual((await sounds()).map(record=>record.cue),stamp?[]:['BasicNav'],'B from the type list owns one navigation cue');
      }
      await pad('back'); assert.deepEqual(await sounds(),[],'B on an already closed picker cannot replay a cue');
      await clearCues();await opener.tap();await expected('DefaultOk');
      await clearCues();await input.tap();await expected('DefaultOk');
      const typeBack=picker.getByRole('button',{name:'‹ 类型',exact:true});
      await picker.locator('.output-categories button[aria-pressed=true]').focus();
      await pad('nav-left');assert.ok(await active(typeBack));await expected('BasicNav');
      await pad('confirm');await expected('DefaultOk');assert.ok(await active(input));
      await clearCues();await input.tap();await expected('DefaultOk');
      await clearCues();await typeBack.tap();await expected('DefaultOk');assert.ok(await active(input));
      assert.deepEqual(await page.evaluate(()=>[window.fixture.selectedKeys,window.fixture.actions]),[[],[]]);
    });
    await check('Keyboard output can change its type without opening the keyboard at 1280x'+height, 'output', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const opener=outputSummary(), picker=page.locator('.output-picker'), typeChange=page.locator('.output-type-change');
      await opener.focus();await pad('nav-up');assert.ok(await active(typeChange));await expected('BasicNav');
      await pad('confirm');await expected('DefaultOk');await picker.waitFor();
      assert.equal(await keyboard().count(),0);
      await pad('back');await expected('BasicNav');await picker.waitFor({state:'detached'});
      await clearCues();await typeChange.tap();await expected('DefaultOk');await picker.waitFor();
      assert.equal(await keyboard().count(),0);
      assert.deepEqual(await page.evaluate(()=>[window.fixture.selectedKeys,window.fixture.actions]),[[],[]]);
    });
  }
  await check('Flat output picker B and pointer cancel have separate cue ownership', 'output&chooser=1', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    const opener=outputSummary(), picker=page.locator('.output-picker');
    for (const kind of ['back','silent-back','pointer-cancel']) {
      await opener.focus(); await pad('confirm'); await expected('DefaultOk');
      assert.equal(await picker.evaluate(el=>el.contains(document.activeElement)),true);
      if(kind==='silent-back')await opener.evaluate(el=>el.setAttribute('data-gp-disable-nav-sounds',''));
      if(kind==='pointer-cancel'){await clearCues();await picker.getByRole('button',{name:'取消',exact:true}).tap();}
      else await pad('back');
      await picker.waitFor({state:'detached'});
      assert.equal(await active(opener),true);
      assert.deepEqual((await sounds()).map(record=>record.cue),kind==='back'?['BasicNav']:kind==='pointer-cancel'?['DefaultOk']:[]);
      if(kind==='silent-back')await opener.evaluate(el=>el.removeAttribute('data-gp-disable-nav-sounds'));
    }
    await opener.focus(); await pad('confirm'); await expected('DefaultOk');
    await page.evaluate(()=>{
      const replacement=document.createElement('button');
      replacement.id='replacement-focus'; document.body.append(replacement);
      window.fixture.claimOutputReturn=()=>replacement.focus();
    });
    await pad('back'); await picker.waitFor({state:'detached'});
    assert.equal(await active(page.locator('#replacement-focus')),true,'A newer focus owner wins over delayed return');
    assert.deepEqual(await sounds(),[]);
  });
  for (const height of [720,800]) {
    await check('Ordinary output actions confirm actual draft changes at 1280x'+height, 'output&chooser=1', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const picker=page.locator('.output-picker'), opener=outputSummary();
      const group=name=>picker.locator('.output-categories').getByRole('button',{name,exact:true});
      const cancel=picker.getByRole('button',{name:'取消',exact:true});
      const first=picker.locator('.output-choice').first();
      const action=name=>picker.locator('.output-choice').filter({hasText:name});
      const expectNone=async()=>assert.deepEqual(await sounds(),[]);
      const tapCue=async (target,cue='DefaultOk')=>{await clearCues();await target.tap();if(cue)await expected(cue);else await expectNone();};
      const changes=()=>page.evaluate(()=>window.fixture.actions);
      await tapCue(opener);await picker.waitFor();
      await tapCue(group('系统动作'),null);
      await group('键盘按键').focus();await pad('nav-right');await expected('BasicNav');
      assert.ok(await active(group('输入功能')));
      await pad('confirm');await expected('DefaultOk');
      assert.equal(await group('输入功能').getAttribute('aria-pressed'),'true');
      await tapCue(group('系统动作'));
      await group('系统动作').focus();await pad('nav-down');await expected('BasicNav');
      assert.ok(await active(first),'A direction, not a click, reaches the first action');
      const hideAction=action('隐藏 YMCC');
      await pad('nav-right');await expected('BasicNav');assert.ok(await active(hideAction));
      await set({rejectOutput:true});await pad('confirm');await expectNone();
      await picker.waitFor();assert.deepEqual(await changes(),[]);
      await set({rejectOutput:false});
      const initial=picker.locator('.output-choice[aria-pressed=true]');
      await tapCue(initial,null);await picker.waitFor({state:'detached'});
      assert.deepEqual(await changes(),[],'Reselecting the current action must not emit a draft write');
      await tapCue(opener);
      await first.focus();await pad('nav-right');await expected('BasicNav');assert.ok(await active(hideAction));
      await pad('confirm');await expected('DefaultOk');await picker.waitFor({state:'detached'});
      assert.deepEqual(await changes(),['window.hideToTray']);
      await tapCue(opener);
      const target=action('调节 TDP');
      await page.evaluate(()=>{
        const cover=document.createElement('button');cover.id='output-cover';cover.dataset.gpModal='';
        cover.style.cssText='position:absolute;top:0;left:0';cover.textContent='Cover';document.body.append(cover);cover.focus();
      });
      await pad('back');await expectNone();await picker.waitFor();
      await target.evaluate(el=>el.click());assert.deepEqual(await changes(),['window.hideToTray']);await expectNone();
      await page.locator('#output-cover').evaluate(el=>el.remove());
      await page.evaluate(()=>window.fixture.disableOutput(true));
      assert.ok(await cancel.isDisabled());await pad('back');await expectNone();await picker.waitFor();
      await page.evaluate(()=>window.fixture.disableOutput(false));
      await target.focus();await pad('confirm',[6,2,9]);await expectNone();await picker.waitFor({state:'detached'});
      assert.deepEqual(await changes(),['window.hideToTray','power.tdpAdjust']);
      await tapCue(opener);
      await tapCue(action('锁帧控制'));
      await picker.waitFor({state:'detached'});
      assert.deepEqual(await changes(),['window.hideToTray','power.tdpAdjust','display.frameRateControl']);
      await tapCue(opener);
      await picker.locator('.output-categories').getByRole('button',{name:'输入功能',exact:true}).focus();
      await pad('nav-up');await expected('BasicNav');assert.ok(await active(cancel));
      await pad('confirm');await expected('DefaultOk');await picker.waitFor({state:'detached'});
      await tapCue(opener);await tapCue(cancel);await picker.waitFor({state:'detached'});
      await page.evaluate(()=>window.fixture.setSound(false));await tapCue(opener,null);await tapCue(cancel,null);
    });
  }
  await check('The suggested action still needs explicit confirmation on a new draft', 'output&chooser=1&unselected=1', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    const opener=outputSummary(), picker=page.locator('.output-picker');
    await opener.focus();await pad('confirm');await expected('DefaultOk');
    const suggested=picker.getByRole('button',{name:'呼出 YMCC',exact:true});
    assert.equal(await suggested.getAttribute('aria-pressed'),'false');
    await clearCues();await suggested.tap();await expected('DefaultOk');await picker.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['window.summon']);
  });
  await check('A four-key chord rejects a fifth without a cue and applies one confirmed step', 'output', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    await page.locator('.sequence-add-key').focus(); await pad('confirm'); await expected('ShowModal');
    for (const code of ['KeyQ','KeyW','KeyE','KeyR','KeyT']) {
      await keyboard().getByRole('button',{name:'选择 '+code,exact:true}).focus(); await pad('confirm');
      if(code==='KeyT')assert.deepEqual(await sounds(),[]);
      else await expected('DefaultOk');
    }
    await keyboard().locator('.keyboard-combo-confirm').focus(); await pad('confirm'); await expected('DefaultOk');
    await keyboard().waitFor({state:'detached'});
    const changes=await page.evaluate(()=>window.fixture.actions);
    assert.equal(changes.length,1); assert.deepEqual(changes[0].steps.at(-1).keys.map(key=>key.code),['KeyQ','KeyW','KeyE','KeyR']);
  });
  for (const reason of ['programmatic','silent','window-epoch','unmount']) {
    await check('Keyboard modal keeps feedback scoped: '+reason, 'output', async () => {
      await page.evaluate(()=>window.fixture.startGamepad());
      const open=outputSummary();
      if(reason==='programmatic') await open.evaluate(el=>el.click());
      else if(reason==='silent') {await open.evaluate(el=>el.setAttribute('data-key-feedback-silent',''));await open.click();}
      else {await open.focus();await pad('confirm');await expected('ShowModal');}
      await keyboard().waitFor();
      if(reason==='window-epoch') await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.keyFeedbackEpoch',{detail:{epoch:'8'}})));
      if(reason==='unmount') {await clearCues();await page.evaluate(()=>window.fixture.leaveOutput());}
      else await pad('back');
      await keyboard().waitFor({state:'detached'});assert.deepEqual(await sounds(),[]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[]);
    });
  }
  await check('B returns from a real sleep setting to the selected header with one cue', 'sleep-guard', async () => {
    const heading=page.locator('[data-settings-section="protection"]'), control=button('睡眠暂停游戏');
    await page.setViewportSize({width:1280,height:720});
    await page.evaluate(()=>window.fixture.startGamepad());
    await heading.focus();
    await pad('nav-down'); assert.equal(await active(control),true); await expected('BasicNav');
    await pad('back'); assert.equal(await active(heading),true);
    assert.deepEqual((await sounds()).map(s=>s.cue),['BasicNav'],'an actual B focus transfer is user navigation, not silent programmatic restoration');
    await expected('BasicNav');
    await pad('back'); assert.deepEqual(await sounds(),[]);
    await control.focus(); await pad('back',[6,2,9]);
    assert.equal(await active(heading),true); assert.deepEqual(await sounds(),[]);
    await control.focus();
    await heading.evaluate(el=>el.setAttribute('data-gp-disable-nav-sounds',''));
    await pad('back'); assert.equal(await active(heading),true); assert.deepEqual(await sounds(),[]);
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
  });
  for (const height of [720,800]) {
    await check('Sleep tabs, dropdown and hibernate confirmation own separate cues at 1280×'+height, 'sleep-guard', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const protection=page.locator('[data-settings-section="protection"]');
      const power=page.locator('[data-settings-section="power"]');
      await protection.focus();
      await pad('nav-right'); assert.equal(await active(power),true); await expected('BasicNav');
      await pad('confirm'); assert.equal(await power.getAttribute('aria-pressed'),'true'); await expected('InnerTabs');
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      await ac.focus();
      await pad('confirm'); await expected('DefaultOk'); assert.equal(await ac.getAttribute('aria-expanded'),'true');
      await pad('back'); await expected('DefaultOk'); assert.equal(await ac.getAttribute('aria-expanded'),'false'); assert.equal(await active(ac),true);
      await pad('back'); await expected('BasicNav'); assert.equal(await active(power),true);
      const hibernate=button('系统休眠开关');
      await hibernate.focus(); await pad('confirm'); await expected('ShowModal');
      const cancel=page.getByRole('button',{name:'取消',exact:true});
      await cancel.waitFor(); assert.equal(await active(cancel),true);
      await pad('back'); await expected('HideModal'); assert.equal(await active(hibernate),true);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      await pad('confirm'); await expected('ShowModal');
      assert.equal(await active(cancel),true);
      await pad('confirm'); await expected('HideModal');
      assert.equal(await active(hibernate),true,'A on Cancel returns to the same switch as B');
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      await pad('confirm'); await expected('ShowModal');
      const confirm=page.getByRole('button',{name:'确认关闭',exact:true});
      await pad('nav-left'); assert.equal(await active(confirm),true); await expected('BasicNav');
      await set({hold:'hibernate'}); await pad('confirm'); await waitHeld();
      assert.deepEqual(await sounds(),[]);
      await release(); await expected('ToggleOff');
      assert.equal(await hibernate.getAttribute('aria-checked'),'false');
      assert.equal(await active(hibernate),true,'A after an accepted close also returns to the originating switch');
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['hibernate']);
    });
  }
  for (const mode of ['not-ready', 'scope-pending']) {
    await check('Hibernate enable requires current power scope: '+mode,'sleep-guard&hibernateReconcile='+mode+'&hibernateInitiallyOff=1',async()=>{
      await page.locator('[data-settings-section="power"]').tap();
      const toggle=button('系统休眠开关');await enabled(toggle);
      await page.evaluate(mode=>{
        const f=window.fixture;
        if(mode==='not-ready') f.sleepPower(false,8,11);
        else {
          f.power={...f.power,scopeReadbackPending:true};
          window.dispatchEvent(new Event('fixture:power'));
        }
      },mode);
      await clearCues();
      assert.equal(await toggle.isDisabled(),true);
      await toggle.evaluate(el=>el.click());
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),[10]);
      assert.equal(await toggle.getAttribute('aria-checked'),'false');
      assert.deepEqual(await sounds(),[]);
      await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
      await enabled(toggle);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.equal(await toggle.getAttribute('aria-checked'),'false');
      assert.deepEqual(await sounds(),[]);
      await toggle.tap();
      await page.waitForFunction(()=>document.querySelector('[aria-label="系统休眠开关"]')?.getAttribute('aria-checked')==='true');
      assert.equal((await page.evaluate(()=>window.fixture.calls)).filter(call=>call==='hibernate').length,1);
    });
  }
  await check('Hibernate enable does not restore size from an old power scope',
    'sleep-guard&hibernateReconcile=stale-size&hibernateInitiallyOff=1',async()=>{
      await page.locator('[data-settings-section="power"]').tap();
      const toggle=button('系统休眠开关');await enabled(toggle);
      await page.waitForFunction(()=>window.fixture.hibernateSizeReads===1);
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,8,11);f.hibernateSize=65;f.sleepPower(true,8,12);
      });
      await enabled(toggle);
      await clearCues();await toggle.tap();
      await page.waitForFunction(()=>document.querySelector('[aria-label="系统休眠开关"]')?.getAttribute('aria-checked')==='true');
      assert.deepEqual(await page.evaluate(()=>[window.fixture.calls,window.fixture.hibernateSize,
        window.fixture.hibernateSizeReads,window.fixture.hibernateSizeWrites]),[['hibernate'],65,2,[]]);
      await expected('ToggleOn',undefined,[8,2,12]);
    });
  for(const mode of ['enable-lost','disable-late','disable-no-effect']) {
    const enabling=mode==='enable-lost';
    await check('Retired hibernate receipt: '+mode,'sleep-guard&hibernateReconcile='+mode+(enabling?'&hibernateInitiallyOff=1':''),async()=>{
      await page.evaluate(()=>window.fixture.startGamepad());
      await page.locator('[data-settings-section="power"]').tap();
      await expected('InnerTabs');
      await clearCues();
      const toggle=button('系统休眠开关');await enabled(toggle);
      const power=(ready,seq)=>page.evaluate(args=>window.fixture.sleepPower(...args),[ready,8,seq]);
      await set({hold:'hibernate',lostHibernateAck:enabling,hibernateNoEffect:mode==='disable-no-effect'});
      if(enabling) {await clearCues();await toggle.tap();}
      else {
        await toggle.tap();await expected('ShowModal');await clearCues();
        await page.getByRole('button',{name:'确认关闭',exact:true}).tap();
      }
      await waitHeld();await power(false,11);
      if(mode==='disable-late')await power(true,12);
      await release();
      if(mode!=='disable-late'){
        await page.evaluate(()=>new Promise(requestAnimationFrame));
        assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),[10]);
        assert.equal(await toggle.isDisabled(),true);
        await page.evaluate(()=>{window.fixture.power={...window.fixture.power,ready:true,sequence:12,scopeReadbackPending:true};window.dispatchEvent(new Event('fixture:power'));});
        assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),[10]);
        await power(true,12);
      }
      await page.waitForFunction(()=>window.fixture.hibernateReads.length===2);
      await enabled(toggle);
      assert.equal(await toggle.getAttribute('aria-checked'),String(mode!=='disable-late'));
      await power(true,12);
      const actual=await page.evaluate(()=>({calls:window.fixture.calls,reads:window.fixture.hibernateReads}));
      assert.deepEqual(actual,{calls:['hibernate'],reads:[10,12]});
      assert.deepEqual(await sounds(),[]);
    });
  }
  for (const height of [720,800]) for (const kind of hibernateBoundaryModes) {
    await check(`Hibernate confirmation rejects ${kind} feedback at 1280x${height}`, 'sleep-guard&hibernateBoundary='+kind, async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      await page.locator('[data-settings-section="power"]').tap();
      const toggle=button('系统休眠开关');await enabled(toggle);
      const dialog=page.getByRole('alertdialog',{name:'关闭系统休眠确认'});
      const confirm=dialog.getByRole('button',{name:'确认关闭'}), cancel=dialog.getByRole('button',{name:'取消'});
      const calls=()=>page.evaluate(()=>window.fixture.calls);
      const cover=()=>page.evaluate(()=>{
        const el=document.createElement('section');el.id='hibernate-test-cover';el.dataset.gpModal='';
        el.style.cssText='position:fixed;inset:0';document.body.append(el);
        const action=document.createElement('button');action.textContent='Cover owner';el.append(action);action.focus();
      });
      const removeCover=()=>page.locator('#hibernate-test-cover').evaluate(el=>el.remove());
      await clearCues();
      if(kind==='scope-changed'){
        await toggle.tap();await expected('ShowModal');
        await clearCues();
        await page.evaluate(()=>{
          const f=window.fixture;
          f.sleepPower(false,8,11);
        });
        await dialog.waitFor({state:'detached',timeout:3000});
        assert.deepEqual(await sounds(),[],'Retiring the old confirmation is silent');
        await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
        await enabled(toggle);
        assert.deepEqual(await calls(),[],'An old confirmation must not borrow the new power scope');
        assert.equal(await toggle.getAttribute('aria-checked'),'true');
        assert.deepEqual(await sounds(),[]);
        await toggle.tap();await dialog.waitFor();
        await confirm.tap();await dialog.waitFor({state:'detached'});
        assert.deepEqual(await calls(),['hibernate']);
        assert.equal(await toggle.getAttribute('aria-checked'),'false');
      }else if(kind==='synthetic'){
        await clearCues();await toggle.evaluate(el=>el.click());await dialog.waitFor();
        assert.deepEqual(await sounds(),[],'A programmatic opener cannot present a cue');
        await pad('back');await dialog.waitFor({state:'detached'});assert.deepEqual(await sounds(),[]);
        await toggle.focus();await pad('confirm',[6,2,9]);await dialog.waitFor();assert.deepEqual(await sounds(),[]);
        await pad('back');assert.deepEqual(await sounds(),[]);
        await clearCues();await toggle.tap();await expected('ShowModal');
        await clearCues();await cancel.evaluate(el=>el.click());await dialog.waitFor({state:'detached'});
        assert.deepEqual(await sounds(),[],'A programmatic cancel cannot emit HideModal');
        await clearCues();await toggle.tap();await expected('ShowModal');
        await clearCues();await cancel.tap();await expected('HideModal');
        assert.deepEqual(await calls(),[]);
      }else{
        await toggle.focus();await pad('confirm');await expected('ShowModal');
        await set({hold:'hibernate'});
        if(kind==='covered'){
          await cover();await clearCues();await confirm.evaluate(el=>el.click());
          assert.deepEqual(await calls(),[],'A covered modal must not submit a hibernate write');
          await cancel.evaluate(el=>el.click());assert(await dialog.isVisible());
          await pad('back');assert(await dialog.isVisible());assert.deepEqual(await sounds(),[]);
          await removeCover();await pad('back');await expected('HideModal');
        }else{
          await confirm.focus();await pad('confirm');await waitHeld();assert.deepEqual(await sounds(),[]);
          await cover();await release();await dialog.waitFor({state:'detached'});
          assert.equal(await toggle.getAttribute('aria-checked'),'false');
          assert.deepEqual(await sounds(),[],'A completed write cannot emit behind another modal');
          assert.equal(await active(page.getByRole('button',{name:'Cover owner'})),true);
          assert.deepEqual(await calls(),['hibernate']);await removeCover();
        }
      }
    });
  }
  for (const height of [720,800]) for (const kind of hibernateSizeModes) {
    await check(`Hibernate size ${kind} at 1280x${height}`, 'sleep-guard&hibernateSize='+kind, async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const section=page.locator('[data-settings-section="power"]');
      await section.tap();
      const range=page.getByRole('slider',{name:'休眠文件大小'});
      const state=()=>page.evaluate(()=>({value:window.fixture.hibernateSize,reads:window.fixture.hibernateSizeReads,writes:window.fixture.hibernateSizeWrites}));
      if(kind==='cancel'){
        const toggle=button('系统休眠开关');
        await enabled(toggle);await toggle.focus();
        await pad('nav-down');await expected('BasicNav');assert.equal(await active(range),true);
        await pad('nav-up');await expected('BasicNav');assert.equal(await active(toggle),true);
        await pad('nav-down');await expected('BasicNav');assert.equal(await active(range),true);
      }else await range.focus();
      await page.waitForFunction(()=>window.fixture.hibernateSizeReads===1);
      const initial={value:50,reads:1,writes:[]};
      if(kind==='refresh-overtaken'){
        await expected('InnerTabs');await clearCues();
        await page.evaluate(()=>{const f=window.fixture;f.holdNextHibernateSizeRead=true;f.refreshPage();});
        await page.waitForFunction(()=>typeof window.fixture.releaseHibernateSizeRead==='function');
        await page.evaluate(()=>{
          const f=window.fixture;f.sleepPower(false,8,11);f.hibernateSize=65;f.sleepPower(true,8,12);
          f.releaseHibernateSizeRead();
        });
        await page.waitForFunction(()=>!document.querySelector('.sleep-hibernate-size input').disabled);
        assert.equal(await range.inputValue(),'65');
        assert.deepEqual(await state(),{value:65,reads:3,writes:[]});
        assert.deepEqual(await sounds(),[]);
        return;
      }
      if(kind==='touch'){
        await clearCues();
        const bounds=await range.boundingBox();
        await range.tap({position:{x:Math.round(bounds.width*0.78),y:Math.round(bounds.height/2)}});
        await expected('SliderUp');
        const value=Number(await range.inputValue());assert(value>50);
        assert.deepEqual(await state(),{value,reads:2,writes:[value]});
        return;
      }
      await pad('confirm');await expected('DefaultOk');
      if(kind!=='unchanged'){
        await pad('nav-right');await expected('SliderUp');assert.equal(await range.inputValue(),'55');
        assert.deepEqual(await state(),initial,'Moving in edit mode only changes the draft');
      }
      if(kind==='cancel'){
        await pad('back');assert.deepEqual(await sounds(),[]);
        assert.equal(await range.inputValue(),'50');assert.equal(await active(range),true);
        assert.deepEqual(await state(),initial);
        await pad('back');await expected('BasicNav');assert.equal(await active(section),true);
      }else if(kind==='unchanged'){
        await pad('confirm');await expected('DefaultOk');assert.deepEqual(await state(),initial);
      }else if(kind==='stale'){
        await clearCues();
        await page.evaluate(()=>window.fixture.sleepPower(true,8,11));
        await page.waitForFunction(()=>!document.querySelector('.sleep-hibernate-size input').disabled);
        assert.equal(await range.inputValue(),'50');
        const current=await state();assert.equal(current.value,50);assert.deepEqual(current.writes,[]);
        assert.deepEqual(await sounds(),[]);
        await range.focus();await pad('confirm');await expected('DefaultOk',undefined,[8,2,11]);
        await pad('nav-right');await expected('SliderUp',undefined,[8,2,11]);assert.equal(await range.inputValue(),'55');
        await pad('back');assert.equal(await range.inputValue(),'50');
        assert.deepEqual(await state(),initial);
      }else if(kind==='reduced'||kind==='read-retired'){
        await set({hibernateReduced:kind==='reduced',holdNextHibernateRead:kind==='read-retired'});
        await pad('confirm');
        if(kind==='read-retired'){
          await page.waitForFunction(()=>typeof window.fixture.releaseHibernateRead==='function');
          await page.evaluate(()=>{
            const f=window.fixture;
            f.sleepPower(false,8,11);
            f.sleepPower(true,8,12);
            f.releaseHibernateRead();
          });
          await page.waitForFunction(()=>!document.querySelector('.sleep-hibernate-size input').disabled);
        }else{
          await page.getByText('完整 S4 休眠未确认，未修改休眠文件大小。',{exact:true}).waitFor();
          assert.equal(await range.isDisabled(),true);
        }
        assert.equal(await range.inputValue(),'50');
        assert.deepEqual(await state(),initial);
        assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),kind==='read-retired'?[10,10,12]:[10,10]);
      }else{
        await set({hold:'hibernate-size',...(kind==='failed'?{fail:'hibernate-size'}:{})});
        await pad('confirm');await waitHeld();await expected('DefaultOk');
        assert.deepEqual(await state(),{...initial,writes:[55]});
        assert.equal(await range.inputValue(),'55','Keep the submitted value visible until its receipt');
        if(kind==='write-retired')await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
        if(kind==='refresh'){
          await page.evaluate(()=>{window.fixture.holdNextHibernateSizeRead=true;window.fixture.refreshPage();});
          await page.waitForFunction(()=>typeof window.fixture.releaseHibernateSizeRead==='function');
        }
        await clearCues();await release();
        if(kind==='write-retired'){
          await page.waitForFunction(()=>window.fixture.hibernateSizeReads===2 && document.querySelector('.sleep-hibernate-size input').value==='50');
          await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
        }
        await page.waitForFunction(()=>!document.querySelector('.sleep-hibernate-size input').disabled);
        if(kind==='refresh')await page.evaluate(async()=>{window.fixture.releaseHibernateSizeRead();await new Promise(requestAnimationFrame);});
        const value=kind==='failed'?50:55;
        assert.equal(await range.inputValue(),String(value));
        assert.deepEqual(await state(),{value,reads:['refresh','write-retired'].includes(kind)?3:2,writes:[55]});
        assert.deepEqual(await sounds(),[],'A receipt does not repeat the slider edit cue');
      }
    });
  }
  await check('Sleep protection changes confirm once and never replay the setting', 'sleep-guard&protectionFeedback=1', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    let from=page.locator('[data-settings-section="protection"]');
    for(const [label,port,cue] of [['睡眠暂停游戏','sleep-guard','ToggleOff'],['唤醒需要密码','wake-password','ToggleOn'],
      ['睡眠电源修复','sleep-plan','ToggleOff'],['自动扫描并屏蔽','scan-preference','ToggleOff'],
      ['入睡失败重试','sleep-guard','ToggleOff'],['睡眠超时','sleep-guard','ToggleOff'],['非手动唤醒重睡','sleep-guard','ToggleOn']]) {
      const control=button(label); await enabled(control); await from.focus();
      await pad('nav-down'); assert.equal(await active(control),true,`${label} is directionally reachable`); await expected('BasicNav');
      await page.evaluate(port=>{const f=window.fixture;f.hold=port;delete f.release;},port);
      await pad('confirm'); await waitHeld(); assert.deepEqual(await sounds(),[]);
      await release(); await enabled(control); await expected(cue);
      from=control;
    }
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-guard','wake-password','sleep-plan','scan-preference','scan-restore','sleep-guard','sleep-guard','sleep-guard']);
    assert.deepEqual(await page.evaluate(()=>window.fixture.wakePasswordWrites),[
      {enabled:true,expectedPowerGeneration:7,expectedPowerSuspendSerial:2,expectedPowerNotificationSequence:10,powerPublicationRevision:11},
    ]);
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[
      {mode:'custom',pauseGameOnSleep:false},{mode:'custom',retryOnEntryFailure:false},
      {mode:'custom',retryOnSleepTimeout:false},{mode:'custom',retryOnNonUserWake:true},
    ]);
  });
  for (const height of [720,800]) {
    await check('Unknown protection preferences are disabled and silent at 1280×'+height,'sleep-guard&protectionFeedback=1&unknownProtection=1',async()=>{
      await page.setViewportSize({width:1280,height});
      await page.waitForFunction(()=>window.fixture.preferenceReads.length>=2 && window.fixture.guardReads>0);
      await page.evaluate(()=>window.fixture.startGamepad());
      for(const label of ['唤醒需要密码','睡眠电源修复','自动扫描并屏蔽']){
        const control=button(label);
        assert.equal(await control.isDisabled(),true,label);
        await control.evaluate(el=>el.click());
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      await set({invalidGuardRead:false,unreadablePreferences:false,sleepPlan:false});
      await page.evaluate(()=>window.fixture.refreshPage());
      for(const [label,value] of [['唤醒需要密码','false'],['睡眠电源修复','false'],['自动扫描并屏蔽','true']]){
        const control=button(label);await enabled(control);
        assert.equal(await control.getAttribute('aria-checked'),value);
      }
      assert.deepEqual(await sounds(),[]);
    });
    await check('Lost preference receipts read back only their own setting and do not replay effects at 1280×'+height,'sleep-guard&protectionFeedback=1',async()=>{
      await page.setViewportSize({width:1280,height});
      const plan=button('睡眠电源修复'),auto=button('自动扫描并屏蔽');
      await enabled(plan);await enabled(auto);
      const reads=await page.evaluate(()=>window.fixture.preferenceReads);
      for(const [control,sibling,port,key] of [[plan,auto,'sleep-plan','sleepPlan'],[auto,plan,'scan-preference','staticWakeAutoScan']]){
        const before=await sibling.getAttribute('aria-checked');
        await set({lostPreferenceAck:port,hold:port,release:null});
        await control.tap();await waitHeld();
        assert.equal(await control.getAttribute('aria-checked'),'true');
        await release();await enabled(control);
        assert.equal(await control.getAttribute('aria-checked'),'false');
        assert.equal(await sibling.getAttribute('aria-checked'),before);
        reads.push(key);
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.preferenceReads),reads);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-plan','scan-preference']);
      assert.deepEqual(await sounds(),[]);
    });
    await check('Sleep guard ignores an unsuccessful receipt and reconciles only its own state at 1280×'+height, 'sleep-guard&protectionFeedback=1', async () => {
      await page.setViewportSize({width:1280,height});
      const control=button('睡眠暂停游戏');
      await enabled(control);
      const before=await page.evaluate(()=>window.fixture.guardReads);
      for(const [reply,value] of [['denied','true'],['malformed','true'],['committed-timeout','false']]){
        await set({guardReply:reply,hold:'sleep-guard',release:null});
        await clearCues();await control.tap();await waitHeld();
        assert.deepEqual(await sounds(),[]);
        await release();await enabled(control);
        assert.equal(await control.getAttribute('aria-checked'),value,reply);
        assert.deepEqual(await sounds(),[],'Rejected or lost receipts do not confirm');
      }
      assert.equal(await page.evaluate(()=>window.fixture.guardReads),before+3);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-guard','sleep-guard','sleep-guard']);
    });
    await check('A stale sleep guard read cannot undo an acknowledged switch at 1280×'+height, 'sleep-guard&protectionFeedback=1', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const control=button('睡眠暂停游戏');
      await enabled(control);
      await page.evaluate(()=>{const f=window.fixture;f.holdGuardRead=true;f.refreshPage();});
      await page.waitForFunction(()=>typeof window.fixture.releaseGuardRead==='function');
      await control.focus();await pad('confirm');await expected('ToggleOff');
      await page.evaluate(async()=>{window.fixture.releaseGuardRead();await new Promise(requestAnimationFrame);});
      assert.equal(await control.getAttribute('aria-checked'),'false');
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',pauseGameOnSleep:false}]);
      assert.equal(await page.evaluate(()=>window.fixture.guardReads),2,'The successful save needs no extra read');
    });
    await check('Old sleep protection controls cannot borrow a new section or power scope at 1280×'+height, 'sleep-guard&protectionFeedback=1', async () => {
      await page.setViewportSize({width:1280,height});
      const toggle=button('睡眠暂停游戏');
      const plan=button('睡眠电源修复');
      const tab=id=>page.locator(`[data-settings-section="${id}"]`);
      await enabled(toggle);
      for(const [control,port] of [[toggle,'sleep-guard'],[plan,'sleep-plan']]){
        await set({hold:port,release:null});
        await clearCues();await control.tap();await waitHeld();
        await tab('power').tap();await tab('protection').tap();
        await clearCues();await release();await enabled(control);
        assert.equal(await control.getAttribute('aria-checked'),'false');
        assert.deepEqual(await sounds(),[],'The same visible switch does not reacquire a retired action');
      }
      await set({hold:'sleep-guard',release:null});await toggle.tap();await waitHeld();
      await page.evaluate(()=>window.fixture.sleepPower(true,8,11));
      await clearCues();await release();await enabled(toggle);
      assert.equal(await toggle.getAttribute('aria-checked'),'true');
      assert.deepEqual(await sounds(),[]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-guard','sleep-plan','sleep-guard']);
    });
  }
  await check('Sleep protection refuses a write when the shared power scope is pending', 'sleep-guard&protectionFeedback=1', async () => {
    const control=button('睡眠超时');
    await enabled(control);
    const before=await control.getAttribute('aria-checked');
    const reads=await page.evaluate(()=>window.fixture.guardReads);
    await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
    await clearCues();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await control.isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.fixture.guardReads),reads);
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
    assert.deepEqual(await sounds(),[]);
    await page.evaluate(()=>window.fixture.sleepPower(true,9,12));
    await enabled(control);
    assert.equal(await page.evaluate(()=>window.fixture.guardReads),reads+1);
    await control.tap();
    await page.waitForFunction(()=>window.fixture.sounds.length>0);
    assert.deepEqual(await sounds(),[{cue:before==='true'?'ToggleOff':'ToggleOn',document:'switch-commit-fixture',power:[9,2,12]}]);
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',retryOnSleepTimeout:before!=='true'}]);
  });
  await check('Sleep protection cannot write from a prior Ready receipt', 'sleep-guard&protectionFeedback=1', async () => {
    const control=button('睡眠超时');
    await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'true');
    await page.evaluate(()=>{
      const f=window.fixture;
      f.guardState.retryOnSleepTimeout=false;
      f.holdGuardRead=true;
      f.sleepPower(true,9,12);
    });
    await clearCues();
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
    await page.waitForFunction(()=>typeof window.fixture.releaseGuardRead==='function');
    assert.equal(await control.isDisabled(),true);
    await page.evaluate(()=>window.fixture.releaseGuardRead());
    await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'false');
    assert.deepEqual(await sounds(),[]);
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[]);
  });
  await check('Late automatic re-sleep setting acknowledgement only reads the new power scope', 'sleep-guard&protectionFeedback=1', async () => {
    const toggle=button('非手动唤醒重睡');await enabled(toggle);
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    const before=await page.evaluate(()=>window.fixture.guardReads);
    await set({guardReply:'superseded-ack',hold:'sleep-guard',release:null});
    await clearCues();await toggle.tap();await waitHeld();
    await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
    await release();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await toggle.isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.fixture.guardReads),before);
    await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
    await enabled(toggle);
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    assert.equal(await page.evaluate(()=>window.fixture.guardReads),before+1);
    assert.deepEqual(await page.evaluate(()=>window.fixture.sleepChanges),[{mode:'custom',retryOnNonUserWake:true}]);
    assert.deepEqual(await sounds(),[]);
  });
  for (const boundary of ['before-dispatch','before-reply']) {
    await check('Wake password cannot borrow a pending Ready receipt: '+boundary, 'sleep-guard&protectionFeedback=1', async () => {
      const control=button('唤醒需要密码');
      await enabled(control);
      const pending=()=>page.evaluate(()=>{
        const f=window.fixture;
        f.power={...f.power,scopeReadbackPending:true};
        window.dispatchEvent(new Event('fixture:power'));
      });
      if(boundary==='before-reply') {
        await set({hold:'wake-password',release:null});
        await control.tap();
        await waitHeld();
        await pending();
        await release();
      } else {
        await pending();
        await control.tap();
      }
      await enabled(control);
      assert.equal(await control.getAttribute('aria-checked'),'false');
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),boundary==='before-reply'?['wake-password']:[]);
      assert.deepEqual(await sounds(),[]);
    });
  }
  await check('A malformed recovery snapshot does not enable guard toggles with guessed defaults', 'sleep-guard&protectionFeedback=1', async () => {
    const control=button('睡眠暂停游戏');await enabled(control);
    await set({guardReply:'committed-timeout',invalidGuardRead:true});
    await clearCues();await control.tap();
    await page.getByText('睡眠保护设置结果未确认',{exact:true}).waitFor();
    assert.equal(await control.isEnabled(),false);
    assert.deepEqual(await sounds(),[]);
    await page.evaluate(()=>{window.fixture.invalidGuardRead=false;window.fixture.refreshPage();});
    await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'false');
    assert.deepEqual(await sounds(),[]);
  });
  for (const height of [720,800]) {
    await check('Eight sleep plan choices use direction and one confirmed write cue at 1280×'+height, 'sleep-guard', async () => {
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const tab=id=>page.locator(`[data-settings-section="${id}"]`);
      const control=name=>page.getByRole('button',{name,exact:true});
      const openTab=async id=>{await tab(id).focus();await pad('confirm');await expected('InnerTabs');};
      const open=async opener=>{
        await page.getByRole('listbox').waitFor({state:'detached'});
        await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
        await opener.focus();await pad('confirm');await expected('DefaultOk');
      };
      const select=async (opener,name,port,opts={})=>{
        await open(opener);
        const option=page.getByRole('option',{name,exact:true});
        await set({hold:port,release:null,mismatch:!!opts.mismatch,fail:opts.fail?port:null,inactiveSave:!!opts.inactiveSave});
        if(opts.direction){
          await pad(opts.direction);await expected('BasicNav');assert.equal(await active(option),true);
          await pad('confirm',opts.old?[6,2,9]:undefined);
        }else{await clearCues();await option.tap();}
        await waitHeld();assert.deepEqual(await sounds(),[]);
        await release();
        await opener.evaluate(el=>{if(!el.isConnected)throw Error('Sleep dropdown detached during same-section save');});
        await page.waitForFunction(label=>[...document.querySelectorAll('.dd-trigger')].some(el=>el.getAttribute('aria-label')===label&&!el.disabled),await opener.getAttribute('aria-label'));
        if(opts.mismatch||opts.fail||opts.old)assert.deepEqual(await sounds(),[]);
        else await expected('DefaultOk');
      };
      await openTab('power');
      const ac=control('插电时电源按钮操作'),dc=control('电池时电源按钮操作');
      await ac.focus();await pad('nav-right');await expected('BasicNav');assert.equal(await active(dc),true);
      await page.evaluate(()=>{const f=window.fixture;f.buttonReadHold=true;f.refreshPage();});
      await page.waitForFunction(()=>window.fixture.buttonReadReady.length===2);
      for(const opener of [ac,dc]){
        assert.equal(await opener.isDisabled(),true);
        await opener.getByText('待确认',{exact:true}).waitFor();
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      await page.evaluate(()=>{const f=window.fixture;f.buttonReadHold=false;f.buttonReadReady.splice(0).forEach(resolve=>resolve());});
      await select(ac,'关闭屏幕','power-button',{direction:'nav-down'});
      assert.match(await ac.textContent(),/关闭屏幕/);
      await select(dc,'关闭屏幕','power-button');
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepButtons),{ac:3,dc:3});
      await select(ac,'睡眠','power-button',{mismatch:true});
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepButtons),{ac:3,dc:3});
      await openTab('timeouts');
      const rows=['关闭屏幕','进入睡眠','进入休眠'];
      const names=rows.flatMap(row=>['已接通电源：','使用电池：'].map(side=>control(side+row+'超时')));
      const fields=['acScreen','dcScreen','acSleep','dcSleep','acHibernate','dcHibernate'];
      const values=Object.fromEntries(fields.map(field=>[field,0]));
      for(let i=0;i<names.length;i++){
        const opener=names[i];
        if(i%2){await names[i-1].focus();await pad('nav-right');await expected('BasicNav');assert.equal(await active(opener),true);}
        await select(opener,'1 分钟','sleep-timeout',{direction:i%2?null:'nav-down',old:i===4,inactiveSave:i===5});
        values[fields[i]]=1;
        assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeouts),values);
      }
      await select(names[0],'2 分钟','sleep-timeout',{direction:'nav-down',fail:true});
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeouts),values);
      const count=await page.evaluate(()=>window.fixture.calls.length);
      await open(names[0]);await pad('confirm');assert.deepEqual(await sounds(),[]);
      assert.equal(await page.evaluate(()=>window.fixture.calls.length),count);
    });
  }
  await check('Initial power-button readback cannot cross a coordinator boundary',
    'sleep-guard&buttonReconcile=initial-read-crosses-suspend',async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const dc=page.getByRole('button',{name:'电池时电源按钮操作',exact:true});
      await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
      await page.evaluate(()=>{const f=window.fixture;f.buttonReadHold=true;f.refreshPage();});
      await page.waitForFunction(()=>window.fixture.buttonReadReady.length===2);
      await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
      await ac.getByText('待确认',{exact:true}).waitFor({timeout:2000});
      assert.equal(await ac.isDisabled(),true);
      assert.equal(await dc.isDisabled(),true);
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepButtons={ac:0,dc:3};f.sleepPower(true,9,12);
        f.buttonReadHold=false;f.buttonReadReady.splice(0).forEach(release=>release());
      });
      await ac.getByText('睡眠',{exact:true}).waitFor();
      await dc.getByText('关闭屏幕',{exact:true}).waitFor();
      assert.equal(await ac.isDisabled(),false);
      assert.deepEqual(await page.evaluate(()=>window.fixture.buttonReads),
                       [[true,10],[false,10],[true,10],[false,10],[true,12],[false,12]]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  await check('In-flight button read cannot publish after active scheme changes in the same power scope',
    'sleep-guard&buttonReconcile=scheme-switch-during-read&sleepCapabilities=s0',async()=>{
      const powerTab=page.locator('[data-settings-section="power"]');
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const hint=page.getByRole('status',{name:'电源键睡眠说明'});
      await powerTab.click();
      await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepButtons={ac:0,dc:1};f.buttonReadHold=true;f.refreshPage();
      });
      await page.waitForFunction(()=>window.fixture.buttonReadReady.length===2);
      await page.evaluate(async()=>{
        const f=window.fixture;f.activeSleepScheme='external-plan';f.buttonReadHold=false;
        f.buttonReadReady.splice(0).forEach(release=>release());await new Promise(requestAnimationFrame);
      });
      assert.equal(await ac.isDisabled(),true);
      assert.equal(await hint.count(),0);
      assert.doesNotMatch(await ac.textContent(),/睡眠/);
      // Only a subsequent existing refresh may publish the new scheme.
      await page.evaluate(()=>window.fixture.refreshPage());
      await page.getByText('使用野蛮电源计划后可修改按键',{exact:true}).waitFor();
      assert.equal(await ac.isDisabled(),true);
      assert.equal(await hint.count(),0);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  await check('Power buttons never reuse the previous active scheme after resume',
    'sleep-guard&buttonReconcile=read-new-plan',async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const dc=page.getByRole('button',{name:'电池时电源按钮操作',exact:true});
      await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,8,11);f.activeSleepScheme='external-plan';
        f.sleepButtons={ac:1,dc:3};f.sleepPower(true,9,12);
      });
      await ac.getByText('不可用',{exact:true}).waitFor();
      await dc.getByText('不可用',{exact:true}).waitFor();
      await page.getByText('使用野蛮电源计划后可修改按键',{exact:true}).waitFor();
      assert.equal(await ac.isDisabled(),true);
      assert.equal(await dc.isDisabled(),true);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  for(const lostAck of [false,true]) {
    await check('Retire button write feedback when the active plan changes: '+(lostAck?'lost-ack':'saved'),
      'sleep-guard&buttonReconcile=plan-switched-in-write',async()=>{
        await page.locator('[data-settings-section="power"]').click();
        const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
        await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
        await ac.click();
        await clearCues();
        await set({hold:'power-button',lostButtonAck:lostAck});
        await page.getByRole('option',{name:'睡眠',exact:true}).click();
        await waitHeld();
        await set({activeSleepScheme:'external-plan'});
        await release();
        await page.waitForFunction(()=>window.fixture.schemeActivations>0||
          document.body.textContent.includes('使用野蛮电源计划后可修改按键'));
        assert.equal(await ac.isDisabled(),true);
        assert.deepEqual(await sounds(),[]);
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
        assert.equal(await page.evaluate(()=>window.fixture.sleepButtons.ac),0);
        assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),0);
      });
  }
  await check('Failed button activation re-reads the active plan without reapplying it',
    'sleep-guard&buttonReconcile=scheme-switched-in-activation',async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const retry=page.getByRole('button',{name:'重新应用电源键设置',exact:true});
      await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
      await set({holdActivation:true,failActivation:true});
      await ac.click();
      await page.getByRole('option',{name:'睡眠',exact:true}).click();
      await page.waitForFunction(()=>typeof window.fixture.releaseActivation==='function');
      await page.evaluate(()=>{const f=window.fixture;f.activeSleepScheme='external-plan';f.releaseActivation();});
      await page.waitForFunction(()=>document.body.textContent.includes('使用野蛮电源计划后可修改按键')||
        [...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='重新应用电源键设置'&&!b.disabled));
      assert.equal(await ac.isDisabled(),true);
      assert.equal(await retry.isDisabled(),true);
      assert.doesNotMatch(await ac.textContent(),/睡眠/);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),1);
      assert.equal(await page.evaluate(()=>window.fixture.sleepButtons.ac),0);
    });
  for(const mode of ['lost-ack','ready-first','not-saved','read-overtaken']) {
    await check('Retired power button receipt: '+mode,'sleep-guard&buttonReconcile='+mode,async()=>{
      const tab=page.locator('[data-settings-section="power"]');
      await page.evaluate(()=>window.fixture.startGamepad());
      await tab.focus();await pad('confirm');await expected('InnerTabs');
      const ac=mode!=='ready-first';
      const opener=page.getByRole('button',{name:ac?'插电时电源按钮操作':'电池时电源按钮操作',exact:true});
      const reads=()=>page.evaluate(()=>window.fixture.buttonReads);
      const power=(ready,gen,seq)=>page.evaluate(args=>window.fixture.sleepPower(...args),[ready,gen,seq]);
      const pair=seq=>[[true,seq],[false,seq]];
      await page.waitForFunction(()=>window.fixture.buttonReads.length===2);
      await opener.focus();await pad('confirm');await expected('DefaultOk');await clearCues();
      await set({hold:'power-button',lostButtonAck:mode==='lost-ack',mismatch:mode==='not-saved',buttonReadHold:mode==='read-overtaken'});
      await page.getByRole('option',{name:'关闭屏幕',exact:true}).tap();await waitHeld();
      await power(false,8,11);
      if(mode==='ready-first')await power(true,8,12);
      await release();
      if(mode!=='ready-first'){
        await page.evaluate(()=>new Promise(requestAnimationFrame));
        assert.deepEqual(await reads(),pair(10));
        await page.evaluate(()=>{window.fixture.power={...window.fixture.power,ready:true,sequence:12,scopeReadbackPending:true};window.dispatchEvent(new Event('fixture:power'));});
        assert.deepEqual(await reads(),pair(10));
        await power(true,8,12);
      }
      if(mode==='read-overtaken'){
        await page.waitForFunction(()=>window.fixture.buttonReadReady.length===2);
        await power(false,9,13);
        await page.evaluate(()=>{window.fixture.sleepButtons.ac=0;});
        await power(true,9,14);
        await page.evaluate(()=>{const f=window.fixture;f.buttonReadHold=false;f.buttonReadReady.splice(0).forEach(release=>release());});
      }
      const seq=mode==='read-overtaken'?14:12;
      const expectedReads=[...pair(10),...pair(12),...(seq===14?pair(14):[])];
      await page.waitForFunction(count=>window.fixture.buttonReads.length===count,expectedReads.length);
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.match(await opener.textContent(),mode==='not-saved'?/不操作/:seq===14?/睡眠/:/关闭屏幕/);
      // Redelivery retains the original publication. A new publication with
      // the same generation and sequence still requires a fresh AC/DC receipt.
      await page.evaluate(()=>window.dispatchEvent(new Event('fixture:power')));
      if(mode==='ready-first') await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,2100)));
      else await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.deepEqual(await reads(),expectedReads);
      await power(true,seq===14?9:8,seq);
      await page.waitForFunction(count=>window.fixture.buttonReads.length===count,expectedReads.length+2);
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.deepEqual(await reads(),[...expectedReads,...pair(seq)]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
      assert.deepEqual(await sounds(),[]);
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),0);
      const retry=page.getByRole('button',{name:'重新应用电源键设置',exact:true});
      if(mode==='not-saved'||mode==='read-overtaken') {
        assert.equal(await retry.count(),0);
      } else {
        await retry.and(page.locator('button:enabled')).waitFor();
        if(mode==='lost-ack') {
          await retry.click();
          await retry.waitFor({state:'detached'});
          assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),1);
          assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
        }
      }
    });
  }
  for (const [ac, label, expectedIndex] of [[true, '睡眠', 0], [false, '关闭屏幕', 3]]) {
    await check('Power button selection while power scope is pending: '+label,'sleep-guard&buttonReconcile=scope-pending',async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const opener=page.getByRole('button',{name:ac?'插电时电源按钮操作':'电池时电源按钮操作',exact:true});
      await page.waitForFunction(()=>window.fixture.buttonReads.length===2);
      const original=await page.evaluate(()=>window.fixture.sleepButtons);
      await opener.click();
      await page.evaluate(()=>{
        const f=window.fixture;
        f.power={...f.power,scopeReadbackPending:true};
        window.dispatchEvent(new Event('fixture:power'));
      });
      await clearCues();
      await opener.getByText('待确认',{exact:true}).waitFor();
      assert.equal(await opener.isDisabled(),true);
      await page.getByRole('option',{name:label,exact:true}).waitFor({state:'detached'});
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepButtons),original);
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),0);
      assert.deepEqual(await sounds(),[]);
      await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      await opener.click();
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),0);
      await page.getByRole('option',{name:label,exact:true}).click();
      await opener.getByText(label,{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepButtons),{...original,[ac?'ac':'dc']:expectedIndex});
    });
  }
  await check('Sleep and hibernate hints wait for scheme activation across suspend',
    'sleep-guard&buttonReconcile=activation-supply-hints&sleepCapabilities=s0&s4Display=full',async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const sleep=page.getByRole('status',{name:'电源键睡眠说明'});
      const hibernate=page.getByRole('status',{name:'电源键休眠说明'});
      const retry=page.getByRole('button',{name:'重新应用电源键设置',exact:true});
      const usb4=page.getByText('S0 现代待机：USB4 电源变动可能触发唤醒',{exact:true});
      await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
      await page.evaluate(()=>{const f=window.fixture;f.sleepPower(false,8,11);f.sleepButtons={ac:2,dc:1};f.sleepPower(true,9,12);});
      await hibernate.filter({hasText:'电池（DC）配置为「休眠」'}).waitFor({timeout:2500});
      await set({failActivation:true});
      await ac.click();
      await page.getByRole('option',{name:'睡眠',exact:true}).click();
      await retry.and(page.locator('button:enabled')).waitFor({timeout:4000});
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),1);
      assert.equal(await sleep.count(),0);
      assert.equal(await hibernate.count(),0);
      assert.equal(await usb4.count(),0);
      await page.evaluate(()=>window.fixture.sleepPower(false,10,13));
      await ac.getByText('待确认',{exact:true}).waitFor();
      await page.evaluate(()=>window.fixture.sleepPower(true,11,14));
      await retry.and(page.locator('button:enabled')).waitFor({timeout:2500});
      assert.equal(await sleep.count(),0);
      assert.equal(await hibernate.count(),0);
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),1);
      await set({failActivation:false});
      await retry.click();
      await retry.waitFor({state:'detached',timeout:2500});
      await sleep.filter({hasText:'插电（AC）配置为「睡眠」'}).waitFor();
      await hibernate.filter({hasText:'电池（DC）配置为「休眠」'}).waitFor();
      await usb4.waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),2);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
    });
  for(const mode of ['success','failure','scope-before-dispatch','scope-before-receipt']) {
    await check('Power button scheme activation: '+mode,'sleep-guard&buttonReconcile=activation-'+mode,async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const opener=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const warning=page.getByText('尚未确认电源键设置已应用到当前方案。',{exact:true});
      const power=(ready,seq)=>page.evaluate(args=>window.fixture.sleepPower(...args),[ready,8,seq]);
      await set({failActivation:mode!=='success',holdActivation:mode==='scope-before-receipt'});
      await opener.click();
      await page.getByRole('option',{name:'关闭屏幕',exact:true}).click();
      await opener.getByText('关闭屏幕',{exact:true}).waitFor();
      if(mode==='scope-before-dispatch'){await power(false,11);await power(true,12);}
      if(mode==='scope-before-receipt'){
        await page.waitForFunction(()=>typeof window.fixture.releaseActivation==='function');
        await power(false,11);await power(true,12);
        const retry=page.getByRole('button',{name:'重新应用电源键设置',exact:true});
        await retry.and(page.locator(':enabled')).waitFor({timeout:2000});
        assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),1);
        await page.evaluate(()=>window.fixture.releaseActivation());
      }
      if(mode==='failure'||mode==='success')await page.waitForFunction(()=>window.fixture.schemeActivations===1);
      else if(mode==='scope-before-dispatch')await page.waitForTimeout(2100);
      await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.equal(await warning.count(),mode==='success'?0:1);
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),mode==='scope-before-dispatch'?0:1);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button']);
      assert.equal(await page.evaluate(()=>window.fixture.sleepButtons.ac),3);
    });
  }
  for (const oldInFlight of [false,true]) {
    const mode=oldInFlight?'superseded-in-flight':'superseded-before-dispatch';
    await check('Power button scheme activation: '+mode,'sleep-guard&buttonReconcile=activation-'+mode,async()=>{
      await page.locator('[data-settings-section="power"]').click();
      const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const dc=page.getByRole('button',{name:'电池时电源按钮操作',exact:true});
      const warning=page.getByText('尚未确认电源键设置已应用到当前方案。',{exact:true});
      const save=async(opener,label)=>{
        await opener.click();
        const menu=await opener.getAttribute('aria-controls');
        assert(menu,'Opened power button dropdown must identify its menu');
        await page.locator(`[id="${menu}"]`).getByRole('option',{name:label,exact:true}).click();
        await opener.getByText(label,{exact:true}).waitFor();
      };
      await set({failActivation:true,holdActivation:oldInFlight});
      await save(ac,'关闭屏幕');
      if(oldInFlight) await page.waitForFunction(()=>typeof window.fixture.releaseActivation==='function');
      await save(dc,'睡眠');
      assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),oldInFlight?1:0);
      await set({failActivation:false,holdActivation:false});
      if(oldInFlight) await page.evaluate(()=>window.fixture.releaseActivation());
      await page.waitForFunction(count=>window.fixture.schemeActivations===count,oldInFlight?2:1);
      await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.equal(await warning.count(),0);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['power-button','power-button']);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepButtons),{ac:3,dc:0});
    });
  }
  for(const mode of ['ready-after','ready-before','not-saved','read-overtaken']) {
    await check('Retired sleep timeout receipt: '+mode,'sleep-guard&timeoutReconcile='+mode,async()=>{
      const tab=page.locator('[data-settings-section="timeouts"]');
      await page.evaluate(()=>window.fixture.startGamepad());
      await tab.focus();await pad('confirm');await expected('InnerTabs');
      const opener=page.getByRole('button',{name:'已接通电源：进入睡眠超时',exact:true});
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      await opener.focus();await pad('confirm');await expected('DefaultOk');await clearCues();
      await set({hold:'sleep-timeout',lostTimeoutAck:mode==='ready-after',mismatch:mode==='not-saved',holdNextTimeoutRead:mode==='read-overtaken'});
      await page.getByRole('option',{name:'1 分钟',exact:true}).tap();await waitHeld();
      const power=(ready,gen,seq)=>page.evaluate(args=>window.fixture.sleepPower(...args),[ready,gen,seq]);
      await power(false,8,11);
      if(mode==='ready-before')await power(true,8,12);
      await release();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      if(mode!=='ready-before'){
        assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),[10]);
        await page.evaluate(()=>{window.fixture.power={...window.fixture.power,ready:true,sequence:12,scopeReadbackPending:true};window.dispatchEvent(new Event('fixture:power'));});
        assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),[10]);
        await power(true,8,12);
      }
      if(mode==='read-overtaken'){
        await page.waitForFunction(()=>typeof window.fixture.releaseTimeoutRead==='function');
        await power(false,9,13);
        await page.evaluate(()=>{window.fixture.sleepTimeouts.acSleep=2;});
        await power(true,9,14);
        await page.evaluate(()=>window.fixture.releaseTimeoutRead());
      }
      const expectedReads=mode==='read-overtaken'?[10,12,14]:[10,12];
      await page.waitForFunction(count=>window.fixture.sleepTimeoutReads.length===count,expectedReads.length);
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.match(await opener.textContent(),mode==='not-saved'?/从不/:mode==='read-overtaken'?/2 分钟/:/1 分钟/);
      await power(true,mode==='read-overtaken'?9:8,expectedReads.at(-1));
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),expectedReads);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-timeout']);
      assert.deepEqual(await sounds(),[]);
    });
  }
  await check('Ordinary timeout refresh cannot publish across a coordinator boundary',
    'sleep-guard&timeoutReconcile=refresh-overtaken',async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      await expected('InnerTabs');await clearCues();
      const opener=page.getByRole('button',{name:'已接通电源：进入睡眠超时',exact:true});
      await opener.getByText('从不',{exact:true}).waitFor();
      await page.evaluate(()=>{
        const f=window.fixture;f.holdNextTimeoutRead=true;f.refreshPage();
      });
      await page.waitForFunction(()=>typeof window.fixture.releaseTimeoutRead==='function');
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,8,11);f.sleepTimeouts.acSleep=2;f.sleepPower(true,8,12);
        f.releaseTimeoutRead();
      });
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.match(await opener.textContent(),/2 分钟/);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),[10,10,12]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.deepEqual(await sounds(),[]);
    });
  await check('A page refresh waiting on protection settings cannot retire the current timeout scope',
    'sleep-guard&timeoutReconcile=protection-refresh-overtaken',async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      const opener=page.getByRole('button',{name:'已接通电源：进入睡眠超时',exact:true});
      const ready=opener.and(page.locator('.dd-trigger:enabled'));
      await ready.getByText('从不',{exact:true}).waitFor();
      await page.evaluate(()=>{const f=window.fixture;f.holdGuardRead=true;f.refreshPage();});
      await page.waitForFunction(()=>typeof window.fixture.releaseGuardRead==='function');
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,8,11);f.sleepTimeouts.acSleep=2;f.sleepPower(true,9,12);
      });
      await ready.getByText('2 分钟',{exact:true}).waitFor();
      await page.evaluate(async()=>{
        window.fixture.releaseGuardRead();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      await ready.getByText('2 分钟',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),[10,12,12]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      await opener.click();
      await page.getByRole('option',{name:'1 分钟',exact:true}).click();
      await ready.getByText('1 分钟',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-timeout']);
    });
  await check('Settled idle timeouts are read again on the next Ready receipt',
    'sleep-guard&timeoutReconcile=settled-before-suspend',async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      const opener=page.getByRole('button',{name:'已接通电源：进入睡眠超时',exact:true});
      await opener.and(page.locator('.dd-trigger:enabled')).getByText('从不',{exact:true}).waitFor();
      await page.evaluate(()=>{
        const f=window.fixture;
        f.sleepPower(false,8,11);
        f.sleepTimeouts.acSleep=2;
        f.holdNextTimeoutRead=true;
        f.sleepPower(true,8,12);
      });
      await page.waitForFunction(()=>typeof window.fixture.releaseTimeoutRead==='function',undefined,{timeout:3000});
      assert.equal(await opener.isDisabled(),true);
      assert.doesNotMatch(await opener.textContent(),/从不/);
      await page.evaluate(()=>window.fixture.releaseTimeoutRead());
      await opener.and(page.locator('.dd-trigger:enabled')).getByText('2 分钟',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),[10,12]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  await check('Idle timeout values belong only to the confirmed YMCC power plan',
    'sleep-guard&timeoutReconcile=external-plan',async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      const controls=page.getByRole('group',{name:'插电与电池空闲超时'}).locator('.dd-trigger');
      const labels=controls.locator('.dd-selected-label');
      await controls.last().getByText('从不',{exact:true}).waitFor();
      assert.deepEqual(await labels.allTextContents(),Array(6).fill('从不'));
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,8,11);f.activeSleepScheme='external-plan';f.sleepPower(true,8,12);
      });
      await page.getByText('使用野蛮电源计划后可修改超时',{exact:true}).waitFor();
      assert.equal(await controls.and(page.locator(':disabled')).count(),6);
      assert.deepEqual(await labels.allTextContents(),Array(6).fill('不可用'));
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,9,13);f.activeSleepScheme='';f.sleepPower(true,9,14);
      });
      await page.getByText('当前电源计划待确认，暂不能修改超时。',{exact:true}).waitFor();
      assert.equal(await controls.and(page.locator(':disabled')).count(),6);
      assert.deepEqual(await labels.allTextContents(),Array(6).fill('待确认'));
      await page.evaluate(()=>{
        const f=window.fixture;f.sleepPower(false,10,15);delete f.activeSleepScheme;f.sleepPower(true,10,16);
      });
      await controls.and(page.locator(':enabled')).last().waitFor();
      assert.deepEqual(await labels.allTextContents(),Array(6).fill('从不'));
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  for (const phase of ['menu','s4-read','write-receipt']) {
    await check('Retire idle timeout when the active plan changes: '+phase,
      'sleep-guard&timeoutReconcile=plan-change-'+phase,async()=>{
        await page.locator('[data-settings-section="timeouts"]').click();
        const s4=phase==='s4-read';
        const opener=page.getByRole('button',{name:`已接通电源：进入${s4?'休眠':'睡眠'}超时`,exact:true});
        await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
        await opener.click();
        await clearCues();
        if (phase==='menu') await set({activeSleepScheme:'external-plan'});
        if (s4) await set({holdNextHibernateRead:true});
        if (phase==='write-receipt') await set({hold:'sleep-timeout'});
        await page.getByRole('option',{name:'1 分钟',exact:true}).click();
        if (s4) {
          await page.waitForFunction(()=>typeof window.fixture.releaseHibernateRead==='function');
          await page.evaluate(()=>{
            const f=window.fixture;f.activeSleepScheme='external-plan';f.releaseHibernateRead();
          });
        }
        if (phase==='write-receipt') {
          await waitHeld();
          await set({activeSleepScheme:'external-plan'});
          await release();
        }
        await page.waitForFunction(()=>document.body.textContent.includes('使用野蛮电源计划后可修改超时')||
          [...document.querySelectorAll('.dd-trigger')].some(el=>el.textContent.includes('1 分钟')));
        const persisted=phase==='write-receipt';
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),persisted?['sleep-timeout']:[]);
        assert.equal(await page.evaluate(key=>window.fixture.sleepTimeouts[key],s4?'acHibernate':'acSleep'),persisted?1:0);
        assert.equal(await opener.isDisabled(),true);
        assert.match(await opener.textContent(),/不可用/);
        assert.deepEqual(await sounds(),[]);
        assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),0);
      });
  }
  const timeoutFields = [['关闭屏幕','Screen'], ['进入睡眠','Sleep'], ['进入休眠','Hibernate']];
  for (const [supply,prefix] of [['已接通电源','ac'], ['使用电池','dc']]) for (const [label,field] of timeoutFields) {
    const caseLabel = prefix === 'ac' ? label : supply+'：'+label;
    await check('Timeout selection while power scope is pending: '+caseLabel,'sleep-guard&timeoutReconcile=scope-pending',async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      const opener=page.getByRole('button',{name:supply+'：'+label+'超时',exact:true});
      const original=await page.evaluate(()=>window.fixture.sleepTimeouts);
      await opener.and(page.locator('.dd-trigger:enabled')).click();
      const oldOption=await page.getByRole('option',{name:'1 分钟',exact:true}).elementHandle();
      assert.ok(oldOption);
      await clearCues();
      await page.evaluate(()=>{
        const f=window.fixture;
        f.power={...f.power,scopeReadbackPending:true};
        window.dispatchEvent(new Event('fixture:power'));
      });
      await page.getByRole('listbox').waitFor({state:'detached',timeout:3000});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),[10]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeouts),original);
      assert.deepEqual(await sounds(),[]);
      await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
      if(field==='Hibernate') await page.getByText('完整 S4 休眠未确认，休眠超时仅可关闭',{exact:true}).waitFor({state:'detached'});
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.equal(await opener.getAttribute('aria-expanded'),'false');
      await oldOption.evaluate(el=>el.click());
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      await opener.click();
      await page.getByRole('option',{name:'1 分钟',exact:true}).click();
      await opener.getByText('1 分钟',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-timeout']);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeouts),{...original,[prefix+field]:1});
    });
  }
  for (const [side,label] of [['ac','已接通电源'],['dc','使用电池']]) {
    await check('Clear unavailable S4 timeout: '+side,'sleep-guard&timeoutReconcile=clear-s4&clearUnavailableS4='+side,async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      const opener=page.getByRole('button',{name:label+'：进入休眠超时',exact:true});
      await opener.and(page.locator('.dd-trigger:enabled')).click();
      assert.equal(await page.getByRole('option',{name:'1 分钟',exact:true}).isDisabled(),true);
      await page.getByRole('option',{name:'从不',exact:true}).click();
      await opener.getByText('从不',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['sleep-timeout']);
      assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),[10]);
      assert.deepEqual(await page.evaluate(()=>[window.fixture.sleepTimeouts.acHibernate,window.fixture.sleepTimeouts.dcHibernate]),side==='ac'?[0,10]:[5,0]);
      assert.equal(await opener.isDisabled(),true);
    });
  }
  for(const mode of ['full','reduced','unknown','unsupported-with-file','unknown-support-with-file','scope-retired']) {
    await check('Fresh S4 timeout admission: '+mode,'sleep-guard&timeoutReconcile=s4-'+mode,async()=>{
      await page.locator('[data-settings-section="timeouts"]').click();
      const opener=page.getByRole('button',{name:'已接通电源：进入休眠超时',exact:true});
      await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      await set({hibernateReduced:mode==='reduced',hibernateFileUnknown:mode==='unknown',
        hibernateUnsupported:mode==='unsupported-with-file',hibernateCapabilityUnknown:mode==='unknown-support-with-file',
        holdNextHibernateRead:mode==='scope-retired'});
      await opener.click();
      await page.getByRole('option',{name:'1 分钟',exact:true}).click();
      if(mode==='scope-retired'){
        await page.waitForFunction(()=>typeof window.fixture.releaseHibernateRead==='function');
        await page.evaluate(()=>{
          const f=window.fixture;
          f.sleepPower(false,8,11);
          f.sleepPower(true,8,12);
          f.releaseHibernateRead();
        });
      }
      if(mode==='full')await opener.getByText('1 分钟',{exact:true}).waitFor();
      else if(mode.endsWith('-with-file')){
        await page.waitForFunction(()=>window.fixture.hibernateReads.length===2);
        await page.getByRole('listbox').waitFor({state:'detached'});
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
        await page.getByText('完整 S4 休眠未确认，未修改休眠超时。',{exact:true}).waitFor();
      }
      else if(mode!=='scope-retired')await page.getByText('完整 S4 休眠未确认，未修改休眠超时。',{exact:true}).waitFor();
      else await opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.hibernateReads),mode==='scope-retired'?[10,10,12]:[10,10]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),mode==='full'?['sleep-timeout']:[]);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sleepTimeoutReads),mode==='scope-retired'?[10,12]:[10]);
      assert.equal(await page.evaluate(()=>window.fixture.sleepTimeouts.acHibernate),mode==='full'?1:0);
    });
  }
  for(const kind of ['sleep','s4']) {
    await check('Power button commit rechecks active scheme: '+kind,
      'sleep-guard&s4Button=scheme-switched-'+kind+'&hibernateInitiallyOff',async()=>{
        await page.locator('[data-settings-section="power"]').click();
        const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
        await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
        await ac.click();
        if(kind==='s4') await set({holdNextHibernateRead:true});
        else await set({activeSleepScheme:'external-plan'});
        await page.getByRole('option',{name:kind==='s4'?'休眠':'睡眠',exact:true}).click();
        if(kind==='s4'){
          await page.waitForFunction(()=>!!window.fixture.releaseHibernateRead);
          await page.evaluate(()=>{
            const f=window.fixture;f.activeSleepScheme='external-plan';f.releaseHibernateRead();
          });
        }
        await page.waitForFunction(()=>window.fixture.calls.length>0||
          document.body.textContent.includes('使用野蛮电源计划后可修改按键'));
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
        assert.equal(await page.evaluate(()=>window.fixture.hibernateEnabled),false);
        assert.equal(await ac.isDisabled(),true);
      });
  }
  for(const step of ['hibernate','hibernate-size']) {
    await check('S4 button commit stops after active scheme changes during '+step,
      'sleep-guard&s4Button=scheme-switched-during-'+step+'&hibernateInitiallyOff',async()=>{
        await page.locator('[data-settings-section="power"]').click();
        const ac=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
        await ac.and(page.locator('.dd-trigger:enabled')).waitFor();
        await set({hold:step});
        await ac.click();
        await page.getByRole('option',{name:'休眠',exact:true}).click();
        await waitHeld();
        await set({activeSleepScheme:'external-plan'});
        await release();
        const calls=step==='hibernate'?['hibernate']:['hibernate','hibernate-size'];
        await page.waitForFunction(expected=>window.fixture.calls.length>expected||
          document.body.textContent.includes('使用野蛮电源计划后可修改按键'),calls.length);
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),calls);
        assert.equal(await page.evaluate(()=>window.fixture.sleepButtons.ac),2);
        assert.equal(await ac.isDisabled(),true);
      });
  }
  for(const mode of ['reduced','file-unknown','enable-fails','readback-off','unknown','capability-unknown','unsupported','retired','enabled','enable-first','enable-after-scope-change','reduced-during-resize','scope-retired-during-resize','unknown-during-resize']) {
    await check('S4 power button: '+mode,'sleep-guard&s4Button='+mode,async()=>{
      const tab=page.locator('[data-settings-section="power"]');
      await page.evaluate(()=>window.fixture.startGamepad());
      await tab.focus();await pad('confirm');await expected('InnerTabs');
      const opener=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
      const ready=()=>opener.and(page.locator('.dd-trigger:enabled')).waitFor();
      await ready();
      if(mode==='enable-after-scope-change'){
        await page.waitForFunction(()=>window.fixture.hibernateSizeReads===1);
        await page.evaluate(()=>{
          const f=window.fixture;f.sleepPower(false,8,11);f.hibernateSize=65;f.sleepPower(true,8,12);
        });
        await ready();
      }
      const resizeHeld=mode.endsWith('-during-resize');
      await set({hibernateEnabled:['enabled','capability-unknown','reduced','file-unknown'].includes(mode),hibernateUnknown:mode==='unknown',
        hibernateReduced:mode==='reduced',hibernateFileUnknown:mode==='file-unknown',
        hibernateCapabilityUnknown:mode==='capability-unknown',hibernateUnsupported:mode==='unsupported',
        hibernateNoEffect:mode==='readback-off',fail:mode==='enable-fails'?'hibernate':null,hold:mode==='retired'?'hibernate':resizeHeld?'hibernate-size':null});
      const cuePower=mode==='enable-after-scope-change'?[8,2,12]:undefined;
      await opener.focus();await pad('confirm');await expected('DefaultOk',undefined,cuePower);
      await clearCues();
      await page.getByRole('option',{name:'休眠',exact:true}).tap();
      if(mode==='retired'){
        await waitHeld();
        await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
        await release();
      }
      if(resizeHeld){
        await waitHeld();
        if(mode==='reduced-during-resize')await set({hibernateReduced:true});
        else if(mode==='unknown-during-resize')await set({hibernateFileUnknown:true});
        else await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
        await release();
      }
      await page.getByRole('listbox').waitFor({state:'detached'});
      if(mode==='retired'||mode==='scope-retired-during-resize'){
        await opener.getByText('待确认',{exact:true}).waitFor();
        assert.equal(await opener.isDisabled(),true);
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),
                         mode==='retired'?['hibernate']:['hibernate','hibernate-size']);
        await page.evaluate(()=>window.fixture.sleepPower(true,9,12));
      }
      await ready();
      const {calls,ac,dc}=await page.evaluate(()=>({calls:window.fixture.calls,...window.fixture.sleepButtons}));
      const good=['enabled','enable-first','enable-after-scope-change'].includes(mode);
      assert.deepEqual([ac,dc],[good?1:2,2],'Do not save an unavailable S4 action');
      assert.deepEqual(calls,mode==='enabled'?['power-button']:mode==='enable-first'?['hibernate','hibernate-size','power-button']:
        mode==='enable-after-scope-change'?['hibernate','power-button']:
        resizeHeld?['hibernate','hibernate-size']:['unknown','capability-unknown','unsupported','reduced','file-unknown'].includes(mode)?[]:['hibernate']);
      if(mode==='enable-after-scope-change')
        assert.deepEqual(await page.evaluate(()=>[window.fixture.hibernateSize,window.fixture.hibernateSizeReads,window.fixture.hibernateSizeWrites]),[65,2,[]]);
      if(good)await expected('DefaultOk',undefined,cuePower);
      else assert.deepEqual(await sounds(),[]);
      if(resizeHeld){
        const warning=page.getByText(/完整 S4 休眠文件未确认，未修改电源按钮/);
        const stillCurrent=mode!=='scope-retired-during-resize';
        if(stillCurrent)await warning.waitFor();
        await page.waitForTimeout(2100);
        assert.equal(await warning.count(),stillCurrent?1:0);
        assert.equal(await page.evaluate(()=>window.fixture.schemeActivations),0);
        assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['hibernate','hibernate-size']);
        assert.deepEqual(await sounds(),[]);
      }
      if(mode==='reduced'||mode==='file-unknown'){
        const toggle=button('系统休眠开关');
        assert.equal(await toggle.getAttribute('aria-checked'),'true');
        assert.equal(await toggle.isEnabled(),true);
        const size=page.getByRole('slider',{name:'休眠文件大小',exact:true});
        assert.equal(await size.isDisabled(),true);
        await page.locator('[data-settings-section="timeouts"]').tap();
        for(const supply of ['已接通电源','使用电池']){
          assert.equal(await page.getByRole('button',{name:supply+'：进入休眠超时',exact:true}).isDisabled(),true);
          assert.equal(await page.getByRole('button',{name:supply+'：进入睡眠超时',exact:true}).isEnabled(),true);
        }
      }
    });
  }
  const autoScan=()=>button('自动扫描并屏蔽');
  const retryRestore=()=>page.getByRole('button',{name:'重试恢复',exact:true});
  const staticWakeSummary=()=>page.getByRole('status',{name:'静态唤醒屏蔽状态'});
  const staticRestorePort='scan-restore';
  async function assertOneStaticRestore(expectedCalls=[staticRestorePort]) {
    const {writes,calls}=await page.evaluate(()=>({writes:window.fixture.staticWakeWrites,calls:window.fixture.calls}));
    assert.deepEqual(calls,expectedCalls);
    assert.equal(writes.length,1);
    const {requestId}=writes[0];
    assert.match(requestId,/^[A-Za-z0-9_-]{1,96}$/);
    assert.deepEqual(writes[0],{requestId,expectedPowerGeneration:7,expectedPowerSuspendSerial:2,expectedPowerNotificationSequence:10});
    return requestId;
  }
  async function beginManualRestore(input='gamepad', outcome='accepted', autoEnabled=false) {
    const auto=autoScan(), retry=retryRestore();
    await enabled(auto); await retry.waitFor();
    assert.equal(await auto.getAttribute('aria-checked'),String(autoEnabled));
    assert.equal(await retry.isEnabled(),true);
    assert.ok(await retry.getAttribute('data-key-feedback-own-cue')!==null);
    await page.evaluate(()=>window.fixture.startGamepad());
    await auto.focus(); await pad('nav-down');
    assert.equal(await active(retry),true,'direction reaches retry from the autoscan switch');
    await expected('BasicNav');
    await set({hold:staticRestorePort,staticWakeOutcome:outcome});
    if(input==='touch'){
      await clearCues();
      await retry.evaluate(el=>el.addEventListener('pointerup',e=>{
        window.fixture.staticWakeTrustedTouch=e.isTrusted&&e.pointerType==='touch';
      },{once:true}));
      await retry.tap();
      assert.equal(await page.evaluate(()=>window.fixture.staticWakeTrustedTouch),true);
    } else await pad('confirm');
    await waitHeld();
    assert.equal(await auto.isDisabled(),true);
    assert.deepEqual(await sounds(),[],'no generic A or early restore acknowledgement');
    return assertOneStaticRestore();
  }
  async function waitStaticRestored() {
    await staticWakeSummary().filter({hasText:'本功能修改项已恢复'}).waitFor();
    await retryRestore().waitFor({state:'detached'});
    await enabled(autoScan());
  }
  async function settledStaticSounds() {
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    return sounds();
  }
  await check('Restore pending while autoscan is ON without changing preference or replaying a scan','sleep-guard&staticWake=on-pending',async()=>{
    await staticWakeSummary().filter({hasText:'恢复待完成'}).waitFor();
    await beginManualRestore('gamepad','accepted',true);
    await release(); await enabled(autoScan());
    await retryRestore().waitFor({state:'detached'});
    await staticWakeSummary().filter({hasText:'本功能修改项已恢复'}).waitFor();
    assert.equal(await autoScan().getAttribute('aria-checked'),'true');
    assert.equal(await page.evaluate(()=>window.fixture.staticWakeAutoScan),true);
    await expected('DefaultOk');
    await assertOneStaticRestore();
  });
  await check('Static-wake partial scan is distinct from a blocked restore','sleep-guard&staticWake=on-pending',async()=>{
    await staticWakeSummary().filter({hasText:'恢复待完成'}).waitFor();
    await retryRestore().waitFor();
    await page.evaluate(()=>{
      const f=window.fixture;
      f.staticWakeStatus={...f.staticWakeStatus,enabled:true,phase:'partial',restorePending:1};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await retryRestore().waitFor({state:'detached'});
    const status=await staticWakeSummary().textContent();
    assert.match(status,/^部分完成.*未确认 1/);
    assert.doesNotMatch(status,/恢复待完成|待恢复/);
    assert.equal(await autoScan().getAttribute('aria-checked'),'true');
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
  });
  await check('Confirmed static-wake restore remains available with an unreadable scan preference',
    'sleep-guard&staticWake=on-pending&unknownProtection',async()=>{
      await staticWakeSummary().filter({hasText:'恢复待完成'}).waitFor();
      await page.waitForFunction(()=>window.fixture.preferenceReads.includes('staticWakeAutoScan'));
      assert.equal(await autoScan().isDisabled(),true);
      const retry=retryRestore().and(page.locator('button:enabled'));
      await retry.waitFor();
      await retry.click();
      await staticWakeSummary().filter({hasText:'自动扫描设置未知'}).waitFor();
      await retryRestore().waitFor({state:'detached'});
      assert.equal(await autoScan().isDisabled(),true);
      assert.equal(await page.evaluate(()=>window.fixture.staticWakeAutoScan),true);
      await assertOneStaticRestore();
    });
  for (const input of ['gamepad','touch']) {
    await check('Manual static-wake '+input+' confirms only after the exact direct restore reply','sleep-guard&staticWake=off',async()=>{
      await beginManualRestore(input);
      await release(); await waitStaticRestored(); await expected('DefaultOk');
      assert.deepEqual(await settledStaticSounds(),[{cue:'DefaultOk',document:'switch-commit-fixture',power:[7,2,10]}]);
      await assertOneStaticRestore();
    });
  }
  for (const outcome of ['rejected','partial','wrong-request','timeout']) {
    await check('Manual static-wake '+outcome+' stays silent without replay','sleep-guard&staticWake=off',async()=>{
      const requestId=await beginManualRestore('gamepad',outcome);
      await release();
      if(outcome==='timeout'||outcome==='wrong-request'){
        await staticWakeSummary().filter({hasText:'恢复结果未确认'}).waitFor();
        await page.waitForFunction(id=>window.fixture.staticWakeReadId===id,requestId);
        assert.equal(await autoScan().isDisabled(),true);
        assert.deepEqual(await sounds(),[]);
        // A later journal read can settle the UI but cannot confirm the original click.
        await page.evaluate(()=>{
          window.fixture.completeStaticWake();
          window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
        });
        await waitStaticRestored();
      } else {
        await enabled(autoScan());
        assert.equal(await retryRestore().isEnabled(),true);
        assert.match(await staticWakeSummary().innerText(),outcome==='rejected'?/电源状态已变化/:/恢复未完成/);
      }
      assert.deepEqual(await settledStaticSounds(),[]);
      await assertOneStaticRestore();
    });
  }
  for (const boundary of ['power','presentation','section','page']) {
    await check('Exact manual static-wake restore after leaving '+boundary+' scope stays silent','sleep-guard&staticWake=off',async()=>{
      const requestId=await beginManualRestore();
      if(boundary==='power') await page.evaluate(()=>window.fixture.sleepPower(false,8,11));
      if(boundary==='presentation') await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.keyFeedbackEpoch',{detail:{epoch:'8'}})));
      if(boundary==='section'){
        const tab=page.locator('[data-settings-section="power"]');
        await tab.focus(); await pad('confirm'); await expected('InnerTabs');
        assert.equal(await tab.getAttribute('aria-pressed'),'true');
        await clearCues();
      }
      if(boundary==='page'){
        await page.evaluate(()=>window.fixture.leaveSleep());
        await page.locator('.sleep-console').waitFor({state:'detached'});
      }
      await release();
      if(boundary==='power'){
        await page.waitForFunction(()=>window.fixture.staticWakeOperation?.state==='completed');
        await settledStaticSounds();
        assert.equal(await autoScan().isDisabled(),true,'old direct receipt must not clear pending restore before Ready');
        assert.equal(await page.evaluate(()=>window.fixture.staticWakeReadId),undefined,'do not read the journal before Ready');
        await page.evaluate(()=>window.fixture.sleepPower(true,8,12));
        await page.waitForFunction(id=>window.fixture.staticWakeReadId===id,requestId);
      }
      if(boundary==='section') await page.locator('#sleep-static-wake-status').filter({hasText:'本功能修改项已恢复'}).waitFor({state:'attached'});
      else if(boundary!=='page') await waitStaticRestored();
      assert.deepEqual(await page.evaluate(()=>window.fixture.staticWakeOperation),{requestId,action:'restore',state:'completed',ok:true});
      assert.deepEqual(await settledStaticSounds(),[]);
      await assertOneStaticRestore();
    });
  }
  await check('A restore journal reply cannot settle across a second suspend','sleep-guard&staticWake=off',async()=>{
    const requestId=await beginManualRestore();
    await page.evaluate(()=>{
      window.fixture.holdStaticWakeRead=true;
      window.fixture.sleepPower(true,8,11);
    });
    await release();
    await page.waitForFunction(id=>window.fixture.staticWakeReadId===id && !!window.fixture.releaseStaticWakeRead,requestId);
    await page.evaluate(()=>{
      window.fixture.sleepPower(false,9,12);
      window.fixture.holdStaticWakeRead=false;
      window.fixture.releaseStaticWakeRead();
    });
    await settledStaticSounds();
    assert.equal(await autoScan().isDisabled(),true,'old journal reply must not release the restore');
    await page.evaluate(()=>window.fixture.sleepPower(true,9,13));
    await waitStaticRestored();
    assert.deepEqual(await settledStaticSounds(),[]);
    await assertOneStaticRestore();
  });
  await check('Autoscan OFF emits only ToggleOff even when its restore succeeds','sleep-guard&staticWake=on',async()=>{
    const auto=autoScan();
    await enabled(auto);
    await staticWakeSummary().filter({hasText:'已应用支持项'}).waitFor();
    assert.equal(await auto.getAttribute('aria-checked'),'true');
    assert.equal(await retryRestore().count(),0);
    await page.evaluate(()=>window.fixture.startGamepad());
    await set({hold:staticRestorePort});
    await auto.focus(); await pad('confirm'); await waitHeld();
    await expected('ToggleOff');
    assert.equal(await auto.getAttribute('aria-checked'),'false');
    await release(); await waitStaticRestored();
    assert.deepEqual(await settledStaticSounds(),[{cue:'ToggleOff',document:'switch-commit-fixture',power:[7,2,10]}]);
    await assertOneStaticRestore(['scan-preference',staticRestorePort]);
  });
  const sleepReady=()=>page.waitForFunction(()=>{
    const control=document.querySelector('.sleep-recovery-auto [role="switch"]');
    return control&&!control.disabled&&control.getAttribute('aria-checked')==='false';
  });
  await check('Sleep recovery direction and A use one acknowledged ON cue; touch uses one OFF cue', 'sleep', async () => {
    await sleepReady();
    const control=sleepSwitch();
    await page.evaluate(()=>window.fixture.startGamepad());
    await page.locator('#above-sleep').focus();
    await clearCues();
    await page.evaluate(()=>window.fixture.nativeAction('nav-down'));
    assert.equal(await control.evaluate(el=>el===document.activeElement),true);
    await expected('BasicNav');
    await clearCues();
    await set({hold:sleepPort});
    await page.evaluate(()=>window.fixture.nativeAction('confirm'));
    await waitHeld();
    assert.equal(await control.isDisabled(),true);
    await control.evaluate(el=>el.click());
    assert.deepEqual(await sleepWrites(),[{enabled:true}]);
    assert.deepEqual(await sounds(),[]);
    await release(); await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'true');
    assert.deepEqual((await sounds()).map(s=>s.cue),['ToggleOn'],'successful async save must acknowledge the original activation');
    await expected('ToggleOn');
    await set({hold:null}); await clearCues();
    const label=await page.locator('.sleep-recovery-auto .toggle-label').boundingBox();
    assert.ok(label);
    await page.evaluate(()=>document.querySelector('.sleep-recovery-auto .toggle-label').addEventListener('pointerup',event=>{
      window.fixture.sleepTouch=event.isTrusted&&event.pointerType==='touch';
    },{once:true}));
    const cdp=await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:label.x+label.width/2,y:label.y+label.height/2}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } finally { await cdp.detach(); }
    await expected('ToggleOff');
    assert.equal(await page.evaluate(()=>window.fixture.sleepTouch),true);
    assert.equal(await control.getAttribute('aria-checked'),'false');
    assert.deepEqual(await sleepWrites(),[{enabled:true},{enabled:false}]);
    await clearCues(); await control.focus();
    await page.evaluate(()=>window.fixture.nativeAction('nav-up'));
    assert.equal(await page.locator('#above-sleep').evaluate(el=>el===document.activeElement),true);
    await expected('BasicNav');
  });
  for (const reason of ['sleepRejected','mismatch','fail']) {
    await check('Sleep recovery '+reason+' produces no confirmation and no write replay', 'sleep', async () => {
      await sleepReady();
      await set({hold:sleepPort,[reason]:reason==='fail'?sleepPort:true});
      const control=sleepSwitch(); await control.click(); await waitHeld(); await release(); await enabled(control);
      assert.equal(await control.getAttribute('aria-checked'),'false');
      assert.deepEqual(await sleepWrites(),[{enabled:true}]);
      assert.deepEqual(await sounds(),[]);
    });
  }
  for (const boundary of ['mute','leave','wake']) {
    await check('Sleep recovery acknowledged after '+boundary+' remains silent without losing the setting', 'sleep'+(boundary==='mute'?'&mute=1':''), async () => {
      await sleepReady();
      await set({hold:sleepPort});
      const control=sleepSwitch(); await control.click(); await waitHeld();
      if(boundary==='leave') await page.evaluate(()=>window.fixture.leaveSleep());
      if(boundary==='wake') await page.evaluate(()=>{window.fixture.sleepPower(false,8,11);window.fixture.sleepPower(true,8,12);});
      await release();
      if(boundary==='leave') await page.waitForFunction(()=>!document.querySelector('.sleep-recovery-auto')&&window.fixture.sleepAuto);
      else await page.waitForFunction(()=>document.querySelector('.sleep-recovery-auto [role="switch"]')?.getAttribute('aria-checked')==='true');
      assert.deepEqual(await sleepWrites(),[{enabled:true}]);
      assert.deepEqual(await sounds(),[]);
    });
  }
  const steamControls = [['动态壁纸播放','steamDynamicWallpaperEnabled'],['离电暂停','steamWallpaperPauseOnBattery'],
    ['后台下载','steamWallpaperBackgroundDownload'],['手柄模式隐藏鼠标','steamControllerCursorHide'],
    ['自动补全游戏 ID','steamMenuGameIdRepair'],['OPT 客户端联动','steamOptiClientLink'],['Steam 插件商店','decky'],['联动固定项','fixed'],['联动自选项','custom']];
  for (const [label,port] of steamControls) {
    await check(label+' waits for acknowledged ON and confirms OFF with gamepad in overlay','steam',async()=>{
      const control=button(label); await set({hold:port}); await control.click(); await waitHeld();
      assert.deepEqual(await sounds(),[]); await release();
      await page.waitForFunction(name=>document.querySelector('[role=switch][aria-label="'+name+'"]')?.getAttribute('aria-checked')==='true',label);
      await expected('ToggleOn');
      await page.evaluate(()=>{window.fixture.sounds=[];window.fixture.hold='';window.fixture.overlay('42');});
      await control.evaluate(el=>window.fixture.fanPress(el,'42')); await expected('ToggleOff','42');
      assert.equal(await control.getAttribute('aria-checked'),'false');
    });
    await check(label+' rejects failed write silently','steam',async()=>{
      const control=button(label); await set({fail:port}); await control.click();
      await page.waitForFunction(linked=>document.querySelector('[role=status]')?.textContent.includes(linked?'开机启动配置修改未确认':'fixture rejected'),port==='fixed'||port==='custom');
      assert.equal(await control.getAttribute('aria-checked'),'false'); assert.deepEqual(await sounds(),[]);
    });
  }
  await check('A successful Steam reply from the previous overlay does not play','steam',async()=>{
    const control=button('动态壁纸播放'); await page.evaluate(()=>window.fixture.overlay('44'));
    await set({hold:'steamDynamicWallpaperEnabled'}); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.overlay('45')); await release();
    await page.waitForFunction(()=>document.querySelector('[aria-label="动态壁纸播放"]')?.getAttribute('aria-checked')==='true');
    assert.deepEqual(await sounds(),[]);
  });
  await check('Fan startup uses acknowledged sound and rolls back without another cue','fan',async()=>{
    const control=button('开机/休眠唤醒启动风扇'); await set({hold:'settings'}); await control.click(); await waitHeld();
    assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOn');
    await set({hold:'',fail:'settings'}); await control.click();
    await page.locator('.fan-status-banner[title="开机/休眠唤醒启动风扇设置保存失败"]').waitFor();
    assert.equal(await control.getAttribute('aria-checked'),'true'); await expected('ToggleOn');
  });
  await check('Personal video power preference sounds only after confirmed save','settings',async()=>{
    const control=button('离电暂停视频'); await set({hold:'video'}); await control.click(); await waitHeld();
    assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOn');
    await set({hold:'',fail:'video'}); await control.click();
    await page.getByText(/离电暂停视频设置保存失败/).waitFor();
    assert.equal(await control.getAttribute('aria-checked'),'true'); await expected('ToggleOn');
  });
  for (const compact of [false,true]) {
    await check('Gesture summon '+(compact?'compact':'toggle')+' confirms save and rejects failure silently',compact?'gesture&compact=1':'gesture',async()=>{
      const control=compact?page.locator('.gesture-compact-button'):button('手势呼出');
      const checked=compact?'aria-pressed':'aria-checked';
      await set({hold:'gesture'});await control.click();await waitHeld();
      assert.deepEqual(await sounds(),[]);assert.equal(await control.getAttribute(checked),'false');
      await release();await expected('ToggleOn');assert.equal(await control.getAttribute(checked),'true');
      await set({hold:'',fail:'gesture'});await control.click();
      await page.getByRole('alert').waitFor();assert.equal(await control.getAttribute(checked),'true');await expected('ToggleOn');
    });
  }
  await check('Power optimistic value is silent until one successful save', 'power', async () => {
    const control = button('风扇控制'); await set({hold:'settings'}); await control.click(); await waitHeld();
    assert.equal(await control.getAttribute('aria-checked'), 'true'); assert.deepEqual(await sounds(), []);
    await release(); await expected('ToggleOn');
  });
  for(const height of [720,800]){
    await check('Startup tools direction and receipt feedback at 1280×'+height,'power',async()=>{
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      const control=name=>page.getByRole('button',{name,exact:true});
      const open=control('打开启动管理'),close=control('关闭全部任务'),restore=control('恢复全部任务'),search=control('精简搜索');
      const calls=()=>page.evaluate(()=>window.fixture.calls.slice());
      const ready=()=>page.waitForFunction(()=>!document.querySelector('.task-tool-btn').disabled);
      async function action(target,port,{touch=false,cue='DefaultOk',fields={},stamp,during}={}){
        await set({hold:port,release:null,fail:null,toolAccepted:true,deletedTasks:2,restoredTasks:{imported:2,failed:[]},...fields});
        if(touch){await clearCues();await target.tap();}
        else {await target.focus();await pad('confirm',stamp);}
        await waitHeld();assert.deepEqual(await sounds(),[]);
        assert.equal(await button('能源之星').isEnabled(),false);
        await button('能源之星').evaluate(el=>el.click());
        if(during)await during();
        await release();await ready();
        if(cue)await expected(cue);else assert.deepEqual(await sounds(),[]);
      }
      await search.focus();
      for(const [direction,target] of [['nav-down',restore],['nav-left',close],['nav-left',open],
        ['nav-right',close],['nav-right',restore],['nav-up',search]]){
        await pad(direction);
        assert.equal(await active(target),true,`${direction} should reach ${await target.textContent()}`);
        await expected('BasicNav');
      }
      const cover=()=>page.evaluate(()=>{
        const layer=document.createElement('section');layer.id='startup-tool-cover';layer.dataset.gpModal='startup-tool-cover';
        layer.style.cssText='position:fixed;inset:0;z-index:99999';
        const button=layer.appendChild(document.createElement('button'));button.textContent='Cover';
        document.body.append(layer);button.focus();
      });
      const uncover=()=>page.locator('#startup-tool-cover').evaluate(el=>el.remove());
      await clearCues();await cover();
      for(const target of [open,search,close,restore])await target.evaluate(el=>el.click());
      assert.deepEqual(await calls(),[],'Covered startup controls may not launch a tool or mutate tasks');
      assert.deepEqual(await sounds(),[]);
      await uncover();
      await action(open,'open-startup-tool');
      assert.deepEqual(await page.evaluate(()=>window.fixture.startupLaunch),{program:'C:\\SOFT\\开机启动-计划任务.exe',args:[]});
      await action(search,'open-search-folder',{touch:true});
      await action(close,'delete-startup-tasks');
      await action(restore,'restore-startup-tasks',{touch:true});
      await action(open,'open-startup-tool',{fields:{toolAccepted:false},cue:null});
      await action(search,'open-search-folder',{fields:{toolAccepted:false},cue:null});
      await action(close,'delete-startup-tasks',{fields:{deletedTasks:0},cue:null});
      await action(close,'delete-startup-tasks',{fields:{fail:'delete-startup-tasks'},cue:null});
      await action(restore,'restore-startup-tasks',{fields:{restoredTasks:{imported:1,failed:['fixture']}},cue:null});
      await action(restore,'restore-startup-tasks',{fields:{restoredTasks:{imported:0,failed:[]}},cue:null});
      await action(restore,'restore-startup-tasks',{stamp:[6,2,9],cue:null});
      await action(close,'delete-startup-tasks',{touch:true,during:cover,cue:null});
      assert.deepEqual(await sounds(),[],'A covered task deletion settles without confirming');
      await uncover();assert.deepEqual(await sounds(),[],'A late confirmation is never replayed');
      await action(open,'open-startup-tool',{during:()=>set({power:{ready:true,gen:8,serial:3,sequence:15}}),cue:null});
      await set({hold:'open-startup-tool',release:null});await clearCues();await open.tap();await waitHeld();
      await page.evaluate(()=>window.fixture.hidePanelCss());await release();await ready();assert.deepEqual(await sounds(),[]);
      assert.deepEqual(await calls(),['open-startup-tool','open-search-folder','delete-startup-tasks','restore-startup-tasks',
        'open-startup-tool','open-search-folder','delete-startup-tasks','delete-startup-tasks','restore-startup-tasks','restore-startup-tasks',
        'restore-startup-tasks','delete-startup-tasks','open-startup-tool','open-startup-tool']);
    });
  }
  await check('Power rejected save restores state and remains silent in overlay', 'power', async () => {
    const control = button('风扇控制'); await page.evaluate(()=>window.fixture.overlay('23')); await set({fail:'settings'}); await control.click();
    await page.getByText(/风扇控制开机启动设置失败/).waitFor(); assert.equal(await control.getAttribute('aria-checked'), 'false'); assert.deepEqual(await sounds(), []);
  });
  await check('Power task write confirmation uses the real readback and overlay stamp', 'power', async () => {
    await page.evaluate(()=>window.fixture.overlay('23')); await button('能源之星').click(); await expected('ToggleOn','23');
  });
  await check('Power mismatched readback and unreadable OFF never emit a cue', 'power', async () => {
    const control=button('能源之星'); await set({hold:'task',mismatch:true}); await control.click(); await waitHeld(); await release(); await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'false'); assert.deepEqual(await sounds(),[]);
    await set({hold:null,mismatch:false}); await control.click(); await expected('ToggleOn');
    const reads=await page.evaluate(()=>{const f=window.fixture;f.taskReadFail=true;f.sounds=[];return f.taskReads;});
    await control.click(); await page.getByText(/任务计划状态读取失败/).waitFor();
    assert.equal(await control.getAttribute('aria-checked'),'true'); assert.equal(await page.evaluate(()=>window.fixture.taskReads),reads+1); assert.deepEqual(await sounds(),[]);
  });
  await check('RTSS and monitor play only after their explicit effect returns', 'rtss', async () => {
    const control=button('RTSS'); await page.waitForFunction(()=>document.querySelector('[aria-label=RTSS]')?.getAttribute('aria-checked')==='true');
    await set({hold:'rtss'}); await control.click(); await waitHeld(); assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOff');
    await page.evaluate(()=>{const f=window.fixture; f.sounds=[]; f.overlay('23'); f.hold='monitor'; f.release=null;});
    await button('监控数据').click(); await waitHeld(); assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOff','23');
  });
  await check('RTSS waiting for a running game is silent until the existing retry succeeds', 'rtss', async () => {
    const control=button('RTSS'); await page.waitForFunction(()=>document.querySelector('[aria-label=RTSS]')?.getAttribute('aria-checked')==='true');
    await set({game:{name:'Fixture game',pid:77}}); await control.click(); await page.getByText('Fixture game',{exact:true}).waitFor();
    assert.deepEqual(await sounds(),[]); assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    await set({game:null}); await expected('ToggleOff'); assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['rtss']);
  });
  await check('RTSS failure and native hide suppress feedback', 'rtss', async () => {
    const control=button('监控数据'); await set({fail:'monitor'}); await control.click(); await page.getByText(/监控切换失败/).waitFor(); assert.deepEqual(await sounds(),[]);
    await set({fail:null,hold:'monitor'}); await control.click(); await waitHeld(); await page.evaluate(()=>window.fixture.hide()); await release();
    await enabled(control); assert.equal(await control.getAttribute('aria-checked'),'false'); assert.deepEqual(await sounds(),[]);
  });
  const rtssReset=()=>page.getByRole('button',{name:'复位 RTSS 全部设置',exact:true});
  const rtssLayer=()=>page.getByRole('alertdialog',{name:'复位 RTSS 确认'});
  const rtssCancel=()=>rtssLayer().getByRole('button',{name:'取消',exact:true});
  const rtssConfirm=()=>rtssLayer().getByRole('button',{name:'确认复位',exact:true});
  const rtssCalls=()=>page.evaluate(()=>window.fixture.calls);
  const resetPorts=['rtss','rtss-limit','rtss-ac','rtss-dc','rtss-boot','monitor'];
  const coverRtss=async()=>{
    await page.evaluate(()=>{
      const panel=document.createElement('section');panel.id='rtss-cover';panel.dataset.gpModal='';
      const target=document.createElement('button');target.textContent='Upper dialog';
      panel.append(target);document.body.append(panel);target.focus();
    });
    return page.locator('#rtss-cover button');
  };
  for(const height of [720,800]){
    await check('RTSS template direction and one accepted selection at 1280×'+height,'rtss',async()=>{
      await page.setViewportSize({width:1280,height});
      await page.evaluate(()=>window.fixture.startGamepad());
      await page.waitForFunction(()=>document.querySelector('[aria-label="监控数据"]').getAttribute('aria-checked')==='true');
      const wide=page.getByRole('button',{name:'横版监控',exact:true}),vertical=page.getByRole('button',{name:'竖版监控',exact:true});
      await wide.focus();await pad('confirm');assert.deepEqual(await sounds(),[]);assert.deepEqual(await rtssCalls(),[]);
      await pad('nav-right');assert.equal(await active(vertical),true);await expected('BasicNav');
      await set({hold:'monitor'});await pad('confirm');await waitHeld();assert.deepEqual(await sounds(),[]);
      await release();await expected('DefaultOk');assert.deepEqual(await rtssCalls(),['monitor']);
      await set({hold:null,fail:'monitor'});await clearCues();await wide.tap();
      await page.getByText(/布局切换失败/).waitFor();assert.equal(await vertical.evaluate(el=>el.classList.contains('active')),true);
      assert.deepEqual(await sounds(),[]);
    });
    await check('RTSS template receipt cannot sound through a new dialog at 1280×'+height,'rtss',async()=>{
      await page.setViewportSize({width:1280,height});await page.evaluate(()=>window.fixture.startGamepad());
      await page.waitForFunction(()=>document.querySelector('[aria-label="监控数据"]').getAttribute('aria-checked')==='true');
      const wide=page.getByRole('button',{name:'横版监控',exact:true}),vertical=page.getByRole('button',{name:'竖版监控',exact:true});
      await wide.focus();await pad('nav-right');assert.equal(await active(vertical),true);await expected('BasicNav');
      await set({hold:'monitor'});
      if(height===720)await pad('confirm');else{await clearCues();await vertical.tap();}
      await waitHeld();assert.deepEqual(await sounds(),[]);
      const upper=await coverRtss();
      await release();await page.getByText(/监控样式已完整切换/).waitFor();
      assert.equal(await vertical.getAttribute('aria-pressed'),'true');assert.equal(await active(upper),true);
      assert.deepEqual(await rtssCalls(),['monitor']);
      assert.deepEqual(await sounds(),[],'A successful template selection updates state without acknowledging the covered control');
      await page.locator('#rtss-cover').evaluate(el=>el.remove());
      assert.deepEqual(await sounds(),[]);
    });
    await check('RTSS reset receipt cannot sound or take focus through a new dialog at 1280×'+height,'rtss',async()=>{
      await page.setViewportSize({width:1280,height});await page.evaluate(()=>window.fixture.startGamepad());
      await set({rtssResetFixture:true,hold:'monitor'});
      await rtssReset().focus();await pad('confirm');await rtssLayer().waitFor();await expected('ShowModal');
      await pad('nav-left');assert.equal(await active(rtssConfirm()),true);await expected('BasicNav');
      if(height===720)await pad('confirm');else{await clearCues();await rtssConfirm().tap();}
      await waitHeld();assert.deepEqual(await sounds(),[]);
      const upper=await coverRtss();
      await release();await rtssLayer().waitFor({state:'detached'});
      assert.equal(await button('监控数据').getAttribute('aria-checked'),'false');
      assert.deepEqual(await rtssCalls(),resetPorts);
      assert.deepEqual({sound:await sounds(),focus:await active(upper)},{sound:[],focus:true},
        'Finishing the original reset must not acknowledge or refocus its covered controls');
      await page.locator('#rtss-cover').evaluate(el=>el.remove());
      assert.deepEqual(await sounds(),[]);
    });
  }
  await check('RTSS wait for a game only opens reset confirmation; B cancels without effects','rtss',async()=>{
    await page.evaluate(()=>window.fixture.startGamepad());
    await set({rtssResetFixture:true,game:{name:'Fixture game',pid:77}});
    await rtssReset().focus();await pad('confirm');await page.getByText('Fixture game',{exact:true}).waitFor();
    assert.deepEqual(await sounds(),[]);assert.deepEqual(await rtssCalls(),[]);assert.equal(await rtssLayer().count(),0);
    await set({game:null});await rtssLayer().waitFor();await expected('ShowModal');
    assert.deepEqual(await rtssCalls(),[]);assert.equal(await active(rtssCancel()),true);
    await pad('back');await expected('HideModal');await rtssLayer().waitFor({state:'detached'});
    assert.equal(await active(rtssReset()),true);assert.deepEqual(await rtssCalls(),[]);
  });
  await check('RTSS reset direction, busy B ownership and one complete receipt','rtss',async()=>{
    await page.evaluate(()=>window.fixture.startGamepad());await set({rtssResetFixture:true,hold:'monitor'});
    await rtssReset().focus();await pad('confirm');await rtssLayer().waitFor();await expected('ShowModal');
    assert.equal(await active(rtssCancel()),true);
    await pad('nav-left');assert.equal(await active(rtssConfirm()),true);await expected('BasicNav');
    await pad('confirm');await waitHeld();assert.deepEqual(await sounds(),[]);
    await pad('back');assert.equal(await rtssLayer().isVisible(),true);assert.deepEqual(await sounds(),[]);
    assert.deepEqual(await rtssCalls(),resetPorts);
    await release();await expected('DefaultOk');await rtssLayer().waitFor({state:'detached'});
    assert.equal(await active(rtssReset()),true);assert.deepEqual(await rtssCalls(),resetPorts);
  });
  await check('RTSS resumes only the already confirmed reset after a game exits','rtss',async()=>{
    await set({rtssResetFixture:true});await rtssReset().tap();await expected('ShowModal');await clearCues();
    await set({game:{name:'Fixture game',pid:77}});await rtssConfirm().tap();
    await page.getByText('Fixture game',{exact:true}).waitFor();await rtssLayer().waitFor({state:'detached'});
    assert.deepEqual(await sounds(),[]);assert.deepEqual(await rtssCalls(),[]);
    await set({game:null});await expected('DefaultOk');
    assert.deepEqual(await rtssCalls(),resetPorts);assert.equal(await rtssLayer().count(),0);
  });
  await check('RTSS power revocation retires a close waiting for game exit','rtss',async()=>{
    await set({game:{name:'Fixture game',pid:77}});
    await button('RTSS').click();
    await page.getByText('Fixture game',{exact:true}).waitFor();
    await page.evaluate(()=>{const f=window.fixture;f.rtssPower(false);f.rtssPower(true);f.game=null;});
    await page.getByText(/已取消等待中的 RTSS 操作/).waitFor();
    await page.getByText('Fixture game',{exact:true}).waitFor({state:'detached'});
    await page.waitForTimeout(2200); // Cross the actual game-watch cadence.
    assert.deepEqual(await rtssCalls(),[]);assert.deepEqual(await sounds(),[]);
  });
  await check('RTSS same-scope Ready cannot revive the old reset confirmation','rtss',async()=>{
    await set({rtssResetFixture:true});await rtssReset().tap();await expected('ShowModal');await clearCues();
    await page.evaluate(()=>{
      const f=window.fixture;
      const old=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='确认复位');
      if(!old)throw Error('missing confirmation button');
      f.rtssPower(false);f.rtssPower(true);old.click();
    });
    await rtssLayer().waitFor({state:'detached'});
    assert.deepEqual(await rtssCalls(),[]);assert.deepEqual(await sounds(),[]);
    await rtssReset().tap();await rtssLayer().waitFor();await rtssConfirm().tap();
    await rtssLayer().waitFor({state:'detached'});assert.deepEqual(await rtssCalls(),resetPorts);
  });
  await check('RTSS reset stops after a partial close receipt','rtss',async()=>{
    await set({rtssResetFixture:true,rtssPartialStop:true});await rtssReset().tap();await expected('ShowModal');await clearCues();
    await rtssConfirm().tap();await page.getByText(/已停止 1，待确认 1/).waitFor();
    await rtssLayer().waitFor({state:'detached'});
    assert.deepEqual(await rtssCalls(),['rtss']);assert.deepEqual(await sounds(),[]);
  });
  for(const [mode,settings,count] of [['limit-refused',{limitMismatch:true},2],['boot-mismatch',{bootMismatch:true},5],['layout-failed',{fail:'monitor'},6]]){
    await check('RTSS reset remains silent when '+mode,'rtss',async()=>{
      await set({rtssResetFixture:true,...settings});
      await rtssReset().tap();await expected('ShowModal');await clearCues();
      await rtssConfirm().tap();await page.getByText(/复位失败/).waitFor();
      await rtssLayer().waitFor({state:'detached'});assert.deepEqual(await sounds(),[]);
      assert.deepEqual(await rtssCalls(),resetPorts.slice(0,count));
    });
  }
  await check('Retired RTSS reset cannot announce or dispatch later steps','rtss',async()=>{
    await set({rtssResetFixture:true,hold:'rtss'});await rtssReset().tap();await expected('ShowModal');await clearCues();
    await rtssConfirm().tap();await waitHeld();assert.deepEqual(await sounds(),[]);
    await page.evaluate(()=>window.fixture.hide());await release();await rtssLayer().waitFor({state:'detached'});await enabled(button('RTSS'));
    assert.deepEqual(await sounds(),[]);assert.deepEqual(await rtssCalls(),['rtss']);
  });
  await check('Settings predownload accepts published success but not an overlapping call', 'settings', async () => {
    await set({hold:'predownload'}); await button('自动后台预下载').click(); await waitHeld(); assert.deepEqual(await sounds(),[]);
    assert.equal(await page.evaluate(()=>window.fixture.setUpdate(true)),false);
    await release(); await expected('ToggleOn');
  });
  await check('Settings ignores a replaced provider even when replacement already has the requested value', 'settings', async () => {
    await set({hold:'predownload'}); const control=button('自动后台预下载'); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.provider(true)); await enabled(control); await release(); await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.equal(await control.getAttribute('aria-checked'),'true'); assert.deepEqual(await sounds(),[]);
  });
  await check('Settings connected but hidden row can finish saving without playing', 'settings', async () => {
    await set({hold:'floating'}); const control=button('悬浮呼出'); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.hidePanel()); await release();
    await page.waitForFunction(()=>document.querySelector('[aria-label="悬浮呼出"]')?.getAttribute('aria-checked')==='true');
    assert.deepEqual(await sounds(),[]);
  });
  await check('Settings old power receipt remains silent after the next generation', 'settings', async () => {
    await set({hold:'floating'}); const control=button('悬浮呼出'); await control.click(); await waitHeld();
    await set({power:{ready:true,gen:8,serial:3,sequence:15}}); await release(); await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'true'); assert.deepEqual(await sounds(),[]);
  });
  const level = name => page.getByRole('button', { name, exact:true });
  const readyLevel=name=>page.locator('.key-feedback-settings .dd-trigger:enabled').and(level(name)).waitFor();
  async function choose(name, option) {
    await page.getByRole('listbox').waitFor({state:'detached'});
    const control=level(name); await control.click();
    assert.deepEqual(await page.getByRole('option').allTextContents().then(items=>items.map(v=>v.trim())), ['关闭','轻','普通','重']);
    await page.getByRole('option',{name:option,exact:true}).click();
  }
  async function policy(num) { await page.waitForFunction(n=>window.fixture.policies.length===n,num); return page.evaluate(()=>window.fixture.policies.at(-1)); }
  for (const first of ['sound','vibration']) {
    const firstLabel=first==='sound'?'声音强度':'震动强度';
    const otherLabel=first==='sound'?'震动强度':'声音强度';
    await check('Failed '+first+' off stays restricted across remount and sibling save', 'feedback&base=40&both', async () => {
      await set({hold:'settings',fail:'settings'});
      await choose(firstLabel,'关闭');await waitHeld();
      assert.equal((await policy(1))[first],false);
      await page.evaluate(()=>window.fixture.remountFeedback());
      assert.equal(await level(otherLabel).isDisabled(),true);
      await release();await readyLevel(otherLabel);
      assert.match(await level(firstLabel).textContent(),/关闭/);
      assert.equal(await page.evaluate(key=>window.fixture.settings.keyFeedback[key],first),true);
      await page.evaluate(()=>window.fixture.remountFeedback());await readyLevel(firstLabel);
      assert.match(await level(firstLabel).textContent(),/关闭/);
      await set({hold:null,fail:null});
      await choose(otherLabel,'重');assert.equal((await policy(2))[first],false);
      assert.deepEqual(await page.evaluate(()=>window.fixture.settings.keyFeedback.futureField),{keep:42});
      assert.match(await level(firstLabel).textContent(),/关闭/);
      await choose(firstLabel,'普通');assert.equal((await policy(3))[first],true);
      assert.deepEqual(await sounds(),[]);
    });
  }
  await check('Two menus offer the same three tiers and off, without preview sounds', 'feedback', async () => {
    await level('声音强度').waitFor();
    assert.equal(await page.locator('.key-feedback-settings .dd-trigger').count(),2);
    assert.equal(await page.locator('input[type=range],[role=switch]').count(),0);
    assert.match(await level('声音强度').textContent(),/普通/);
    assert.match(await level('震动强度').textContent(),/关闭/);
    await choose('声音强度','轻'); assert.equal((await policy(1)).volume,70);
    await choose('声音强度','重'); assert.equal((await policy(2)).volume,130);
    await choose('震动强度','重'); assert.deepEqual(await policy(3),{sound:true,volume:130,vibration:true,intensity:2,document:'switch-commit-fixture',revision:3});
    // Disabling is published immediately, then persisted; neither message is a playback request.
    await choose('震动强度','关闭'); assert.equal((await policy(5)).vibration,false);
    await choose('声音强度','关闭'); assert.equal((await policy(7)).sound,false);
    assert.deepEqual(await sounds(),[]);
  });
  await check('Legacy custom gain is preserved as normal and zero migrates as off', 'feedback&base=40', async () => {
    assert.match(await level('声音强度').textContent(),/普通/);
    await choose('声音强度','重'); assert.equal((await policy(1)).volume,52);
    await choose('声音强度','普通'); assert.equal((await policy(2)).volume,40);
    await page.goto(`http://127.0.0.1:${server.address().port}/?page=feedback&base=0`);
    assert.match(await level('声音强度').textContent(),/关闭/);
    await choose('声音强度','普通'); assert.equal((await policy(1)).volume,100);
  });
  async function moveCurve(dy, beforeRelease=async()=>{}) {
    const dot=page.locator('.chart-node-hit').nth(1); await dot.scrollIntoViewIfNeeded();
    const r=await dot.boundingBox(); const x=r.x+r.width/2,y=r.y+r.height/2;
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x,y+dy,{steps:5});
    await beforeRelease(); await page.mouse.up();
  }
  await check('Fan drag emits once on release, with the same slider direction and overlay scope', 'fan', async () => {
    await page.evaluate(()=>window.fixture.overlay('23'));
    await moveCurve(-30,async()=>assert.deepEqual(await sounds(),[])); await expected('SliderUp','23');
    await page.evaluate(()=>window.fixture.sounds=[]);
    await moveCurve(18,async()=>assert.deepEqual(await sounds(),[])); await expected('SliderDown','23');
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['curve','curve']);
  });
  await check('Fan tap and a drag crossing a power epoch stay silent', 'fan', async () => {
    await moveCurve(0); assert.deepEqual(await sounds(),[]);
    await moveCurve(-25,()=>set({power:{ready:true,gen:8,serial:3,sequence:15}}));
    assert.deepEqual(await sounds(),[]);
  });
  await check('Fan gamepad plays the slider edit cue on A and up/down only on a value change', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1);
    const before=await dot.getAttribute('aria-label');
    await dot.evaluate(el=>window.fixture.fanPress(el));
    await expected('DefaultOk');
    await page.evaluate(()=>window.fixture.sounds=[]);
    const move=dy=>dot.evaluate((el,direction)=>window.fixture.gamepadEvent(el,'gp:spatial-edit',{dx:0,dy:direction}),dy);
    await move(-1); await expected('SliderUp');
    await page.evaluate(()=>window.fixture.sounds=[]);
    await move(1); await expected('SliderDown');
    await page.evaluate(()=>window.fixture.sounds=[]);
    await dot.evaluate(el=>window.fixture.fanPress(el));
    await expected('DefaultOk');
    assert.equal(await dot.getAttribute('aria-label'),before);
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[],'Confirming an unchanged curve must not rewrite it');
  });
  await check('Fan mouse release at the starting point still cues a changed successor', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1), successor=page.locator('.chart-node-hit').nth(2);
    await dot.scrollIntoViewIfNeeded();
    const r=await dot.boundingBox(), x=r.x+r.width/2, y=r.y+r.height/2;
    const before=await dot.getAttribute('aria-label'), later=await successor.getAttribute('aria-label');
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x,y-150,{steps:5});
    await page.mouse.move(x,y,{steps:5});
    assert.deepEqual(await sounds(),[]);
    await page.mouse.up();
    assert.equal(await dot.getAttribute('aria-label'),before);
    assert.notEqual(await successor.getAttribute('aria-label'),later);
    await expected('SliderUp');
  });
  await check('Fan off-center tap neither edits the curve nor cues', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1);
    const before=await dot.getAttribute('aria-label');
    await dot.click({position:{x:16,y:6}});
    assert.equal(await dot.getAttribute('aria-label'),before);
    assert.deepEqual(await sounds(),[]);
  });
  for (const overlay of [undefined,'23']) {
    await check('Fan real gamepad engine adjusts before confirm in '+(overlay?'overlay':'ordinary window'), 'fan', async () => {
      await page.evaluate(scope=>{window.fixture.startGamepad();if(scope)window.fixture.overlay(scope);},overlay);
      const action=(name,power)=>page.evaluate(([n,s,p])=>window.fixture.nativeAction(n,s,p),[name,overlay,power]);
      const dot=page.locator('.chart-node-hit').nth(1);
      await dot.focus();
      await action('confirm');
      assert.equal(await dot.getAttribute('aria-pressed'),'true');
      await expected('DefaultOk',overlay);await clearCues();
      await action('nav-up',[6,1,9]); // stale stamp must not borrow the live edit's power scope
      assert.deepEqual(await sounds(),[]);
      await action('nav-up'); await expected('SliderUp',overlay);
      await page.evaluate(()=>window.fixture.sounds=[]);
      await action('confirm');
      assert.equal(await dot.getAttribute('aria-pressed'),'false');
      await expected('DefaultOk',overlay);
    });
  }
  await check('Fan directions navigate before editing, and B rolls back without saving', 'fan', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    const first=page.locator('.chart-node-hit').nth(0), dot=page.locator('.chart-node-hit').nth(1);
    const initial=await page.locator('.chart-node-hit').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
    const action=name=>page.evaluate(name=>window.fixture.nativeAction(name),name);
    await first.focus();
    await action('nav-right');await expected('BasicNav');assert.equal(await active(dot),true);
    await clearCues();await action('confirm');await expected('DefaultOk');
    await clearCues();await action('nav-up');await expected('SliderUp');
    assert.notEqual(await dot.getAttribute('aria-label'),initial[1]);
    await clearCues();await action('back');
    assert.equal(await dot.getAttribute('aria-pressed'),'false');assert.equal(await active(dot),true);
    assert.deepEqual(await page.locator('.chart-node-hit').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),initial);
    assert.deepEqual(await sounds(),[]);assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    await action('nav-left');await expected('BasicNav');assert.equal(await active(first),true);
  });
  for(const mode of ['confirm','fail','old-power','touch','covered']){
    await check('Fan reset acknowledges only a live successful save: '+mode, 'fan&fanReset=1', async () => {
      await page.evaluate(()=>window.fixture.startGamepad());
      const reset=page.getByRole('button',{name:'重置转速',exact:true});
      const preset=page.getByRole('button',{name:'转速预设',exact:true});
      await preset.focus();await page.evaluate(()=>window.fixture.nativeAction('nav-right'));await expected('BasicNav');
      assert.equal(await active(reset),true);
      await clearCues();await set({hold:'curve',fail:mode==='fail'?'curve':null});
      if(mode==='touch'||mode==='covered')await reset.tap();
      else await page.evaluate(()=>window.fixture.nativeAction('confirm'));
      await waitHeld();
      assert.deepEqual(await sounds(),[]);
      if(mode==='old-power')await set({power:{ready:true,gen:8,serial:3,sequence:15}});
      if(mode==='covered')await page.evaluate(()=>{
        const cover=document.createElement('section');cover.dataset.gpModal='fan-reset-cover';
        cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
      });
      await release();
      if(mode==='confirm'||mode==='touch'){
        await expected('DefaultOk');await clearCues();
        await page.evaluate(()=>window.fixture.nativeAction('confirm'));
        assert.deepEqual(await sounds(),[]);
      } else {
        await page.evaluate(()=>new Promise(requestAnimationFrame));
        assert.deepEqual(await sounds(),[]);
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['curve']);
      if(mode==='covered'){
        await page.locator('[data-gp-modal="fan-reset-cover"]').evaluate(el=>el.remove());
        assert.deepEqual(await sounds(),[],'Removing a cover does not replay the cue');
      }
    });
  }
  for (const mode of ['gamepad', 'touch', 'conflict', 'old-power']) {
    await check('Fan preset confirms only the acknowledged selection: '+mode, 'fan&fanReset=1', async () => {
      await page.evaluate(()=>window.fixture.startGamepad());
      const trigger=page.getByRole('button',{name:'转速预设',exact:true});
      const action=name=>page.evaluate(name=>window.fixture.nativeAction(name),name);
      const firstNode=page.locator('.chart-node-hit').first();
      const original=await firstNode.getAttribute('aria-label');
      await trigger.focus();await action('confirm');await expected('DefaultOk');await clearCues();
      await action('nav-up');await expected('BasicNav');await clearCues();
      await set({hold:'preset',fail:mode==='conflict'?'preset':null});
      if(mode==='touch')await page.locator('[data-hl="true"]').tap();else await action('confirm');
      await waitHeld();assert.deepEqual(await sounds(),[]);assert.equal(await firstNode.getAttribute('aria-label'),original);
      if(mode==='old-power')await set({power:{ready:true,gen:8,serial:3,sequence:15}});
      await release();
      if(mode==='gamepad'||mode==='touch'){
        await expected('DefaultOk');assert.notEqual(await firstNode.getAttribute('aria-label'),original);
      } else {
        await page.evaluate(()=>new Promise(requestAnimationFrame));assert.deepEqual(await sounds(),[]);
        if(mode==='conflict')assert.equal(await firstNode.getAttribute('aria-label'),original);
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['preset']);
    });
  }
  await check('Fan mirror preset supersedes a held pointer without borrowing its write or cue', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1);
    const before=await dot.getAttribute('aria-label');
    await moveCurve(-30,async()=>{
      assert.notEqual(await dot.getAttribute('aria-label'),before);
      await page.evaluate(()=>window.fixture.publishFanMirror({preset:'soft',active:false,pending:false,notice:'fixture'}));
      assert.equal(await dot.getAttribute('aria-label'),before);
    });
    assert.equal(await dot.getAttribute('aria-label'),before);
    assert.deepEqual(await sounds(),[]);assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
  });
  await check('Feedback dropdowns commit independently via gamepad menu events in overlay', 'feedback&base=40', async () => {
    await page.evaluate(()=>window.fixture.overlay('23'));
    for (const [name, choice, count, selected] of [['声音强度','重',1,52],['震动强度','轻',2,0]]) {
      const control=level(name);
      await control.evaluate(el=>window.fixture.gamepadEvent(el,'gp:dropdown-open',null,'23'));
      const list=page.getByRole('listbox');
      await list.waitFor();
      assert.deepEqual(await sounds(),[]);
      assert.deepEqual(await list.getByRole('option').allTextContents().then(v=>v.map(s=>s.trim())),['关闭','轻','普通','重']);
      await control.evaluate(el=>window.fixture.gamepadEvent(el,'gp:dropdown-nav',{dir:1},'23'));
      const option=list.getByRole('option',{name:choice,exact:true});
      assert.equal(await option.evaluate(el=>document.activeElement===el),true);
      await expected('BasicNav','23');
      await clearCues();
      await option.evaluate(el=>window.fixture.fanPress(el,'23'));
      const current=await policy(count);
      assert.equal(current.volume,52);
      if (count===1) assert.equal(current.vibration,false);
      else { assert.equal(current.vibration,true); assert.equal(current.intensity,selected); }
      assert.match(await control.textContent(),new RegExp(choice));
      await list.waitFor({state:'detached'});
    }
    assert.deepEqual(await sounds(),[]);
  });
  async function touchCurve(type, shift, beforeRelease=async()=>{}) {
    const dot=page.locator('.chart-node-hit').nth(1);
    await dot.scrollIntoViewIfNeeded();
    const rect=await dot.boundingBox();
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    await page.evaluate(()=>{
      window.fixture.touch=[];
      for (const type of ['pointerdown','pointermove','pointerup','pointercancel']) document.addEventListener(type,e=>{
        window.fixture.touch.push([e.type,e.pointerType,e.isTrusted]);
      },{capture:true});
    });
    const cdp=await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+shift,id:1}]});
      assert.deepEqual(await sounds(),[]);
      await beforeRelease();
      await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:[]});
    } finally { await cdp.detach(); }
    const events=await page.evaluate(()=>window.fixture.touch);
    assert.ok(events.some(([t,p,v])=>t==='pointermove'&&p==='touch'&&v));
    assert.deepEqual(events.at(-1),[type==='touchEnd'?'pointerup':'pointercancel','touch',true]);
  }
  await check('Fan trusted touch emits a single slider cue with the overlay stamp at release', 'fan', async () => {
    await page.evaluate(()=>window.fixture.overlay('23'));
    await touchCurve('touchEnd',-38);
    await expected('SliderUp','23');
  });
  await check('Fan trusted touch cancellation restores the full curve without save or sound', 'fan', async () => {
    const graph=page.locator('.chart-node-hit');
    const labels=()=>graph.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
    const before=await labels();
    await touchCurve('touchCancel',-38);
    assert.deepEqual(await labels(),before);
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    assert.deepEqual(await sounds(),[]);
  });
  await check('Fan gamepad B cancels a held touch draft before its late release', 'fan', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    const graph=page.locator('.chart-node-hit');
    const labels=()=>graph.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
    const before=await labels();
    await graph.nth(1).focus();
    let cancelled;
    await touchCurve('touchEnd',-38,async()=>{
      assert.notDeepEqual(await labels(),before);
      await pad('back');
      cancelled=await labels();
    });
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[],'Late touch release cannot save a B-cancelled curve');
    assert.deepEqual(cancelled,before);
    assert.deepEqual(await labels(),before);
    assert.deepEqual(await sounds(),[]);
    assert.equal(await active(graph.nth(1)),true,'B belongs to the active edit');
    await touchCurve('touchEnd',-38); await expected('SliderUp');
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['curve']);
  });
  for(const [boundary,mode] of [['suspending','touch'],['ready','touch'],['ready','gamepad']]){
    await check(`Fan ${mode} edit cannot commit after the ${boundary} power boundary`, 'fan', async () => {
      const graph=page.locator('.chart-node-hit');
      const labels=()=>graph.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
      const before=await labels();
      const transition=(phase,generation,suspendSerial)=>page.evaluate(state=>{
        window.fixture.power={gen:state.generation,serial:state.suspendSerial,sequence:state.generation===7?10:15,ready:state.phase==='ready'};
        window.fixture.publishFanPower(state);
      },{phase,generation,suspendSerial,known:true,notificationPending:false,scopeReadbackPending:false});
      await transition('ready',7,2);
      if(mode==='touch'){
        await touchCurve('touchEnd',-38,async()=>{
          assert.notDeepEqual(await labels(),before);
          await transition(boundary,8,3);
          if(boundary==='suspending')await transition('ready',8,3);
        });
      }else{
        await page.evaluate(()=>window.fixture.startGamepad());
        await graph.nth(1).focus();
        await pad('confirm'); await expected('DefaultOk');
        await pad('nav-up'); await expected('SliderUp');
        assert.notDeepEqual(await labels(),before);
        await transition(boundary,8,3);
        await pad('confirm',[7,2,10]);
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
      assert.deepEqual(await labels(),before);
      assert.deepEqual(await sounds(),[]);
    });
  }
  for (const transition of ['power','overlay']) {
    await check('Fan edit from old '+transition+' stays silent, next gamepad edit plays once', 'fan', async () => {
      const dot=page.locator('.chart-node-hit').nth(1);
      await page.evaluate(()=>window.fixture.overlay('23'));
      const press=session=>dot.evaluate((el,scope)=>window.fixture.fanPress(el,scope),session);
      const move=session=>dot.evaluate((el,scope)=>window.fixture.gamepadEvent(el,'gp:spatial-edit',{dx:0,dy:-1},scope),session);
      await press('23'); await expected('DefaultOk','23');await clearCues();
      await move('23');
      await expected('SliderUp','23');
      await page.evaluate(()=>window.fixture.sounds=[]);
      const session=transition==='overlay'?'42':'23';
      const power=transition==='power'?{ready:true,gen:8,serial:3,sequence:15}:{ready:true,gen:7,serial:2,sequence:10};
      if (transition==='power') {
        await set({power:{...power,ready:false}});
        await set({power});
      } else await page.evaluate(s=>window.fixture.overlay(s),session);
      await move(session); await press(session);
      assert.deepEqual(await sounds(),[]);
      await press(session); await move(session); await press(session);
      assert.deepEqual(await sounds(),['DefaultOk','SliderUp','DefaultOk'].map(cue=>({cue,document:'switch-commit-fixture',power:[power.gen,power.serial,power.sequence],overlay:session})));
    });
  }
  for (const height of [720,800]) {
    await check('Reachable controls have one cue per direction or A at 1280×'+height, 'nav', async () => {
      await page.setViewportSize({width:1280,height});
      await page.locator('#first').focus();
      await page.evaluate(()=>{window.fixture.startGamepad();window.fixture.sounds=[];});
      await page.evaluate(()=>window.fixture.nativeAction('nav-right'));
      assert.equal(await page.evaluate(()=>document.activeElement.id),'tab');
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[]);
      await expected('BasicNav');
      await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('nav-left');});
      assert.equal(await page.evaluate(()=>document.activeElement.id),'first');
      await expected('BasicNav');
      await page.locator('#tab').focus();
      await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('confirm');});
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['tab']);
      await expected('DefaultOk');
      await page.locator('#disclosure').focus();
      await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('confirm');});
      assert.equal(await page.locator('details').evaluate(el=>el.open),true);
      await expected('DefaultOk');
    });
    await check('Keyboard spatial routing confirms focus and action once at 1280×'+height, 'keyboard', async () => {
      await page.setViewportSize({width:1280,height});
      await page.locator('button[data-key-code="KeyA"]').focus();
      await page.evaluate(()=>{window.fixture.startGamepad();window.fixture.overlay('23');window.fixture.sounds=[];});
      await page.locator('button[data-key-code="KeyA"]').focus();
      await page.evaluate(()=>window.fixture.nativeAction('nav-right','23'));
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.keyCode),'KeyS');
      assert.deepEqual(await page.evaluate(()=>window.fixture.selectedKeys),[]);
      await expected('BasicNav','23');
      await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('confirm','23');});
      assert.deepEqual(await page.evaluate(()=>window.fixture.selectedKeys),['KeyS']);
      await expected('DefaultOk','23');
    });
  }
  await check('A custom page direction plays only after a real focus transfer', 'nav', async () => {
    await page.locator('#first').focus();
    await page.evaluate(()=>{
      window.fixture.startGamepad();
      window.addEventListener('gp:page-command',ev=>{
        if(ev.detail.action!=='nav-down')return;
        ev.preventDefault();
        if(document.activeElement.id==='first') document.querySelector('#disclosure').focus();
      });
    });
    await page.evaluate(()=>window.fixture.nativeAction('nav-down'));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'disclosure');
    await expected('BasicNav');
    await page.evaluate(()=>window.fixture.nativeAction('nav-down'));
    await expected('BasicNav');
  });
  await check('Silenced controls, programmatic focus and old power never emit confirmation or navigation', 'nav', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    await page.locator('#tab').focus();
    assert.deepEqual(await sounds(),[]);
    await page.evaluate(()=>window.fixture.nativeAction('nav-right'));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'silent');
    await page.evaluate(()=>window.fixture.nativeAction('confirm'));
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['silent']);
    await page.locator('#first').focus();
    await page.evaluate(()=>window.fixture.nativeAction('nav-right',undefined,[6,2,9]));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'tab');
    assert.deepEqual(await sounds(),[]);
  });
  await check('Setting sound off preserves the same directional and confirm behavior', 'nav&mute=1', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    await page.locator('#first').focus();
    await page.evaluate(()=>window.fixture.nativeAction('nav-right'));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'tab');
    await page.evaluate(()=>window.fixture.nativeAction('confirm'));
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['tab']);
    assert.deepEqual(await sounds(),[]);
  });
  for (const [loaded, latest] of [[0,40],[40,0]]) {
    await check('Sound tier rejects a concurrent gain edit '+loaded+' → '+latest, 'feedback&base='+loaded, async () => {
      await set({hold:'settings'});
      await choose('声音强度','重'); await waitHeld();
      await page.evaluate(volume=>{window.fixture.settings.keyFeedback.volume=volume;},latest);
      await release();
      assert.equal((await policy(1)).volume,latest);
      assert.equal(await page.evaluate(()=>window.fixture.settings.keyFeedback.volume),latest);
      assert.match(await page.locator('.key-feedback-error').textContent(),/已在别处更改/);
      assert.deepEqual(await sounds(),[]);
    });
  }
  await check('Wallpaper edit owns confirm and slider cues; bounds and B are silent', 'wallpaper', async () => {
    const preview=page.getByRole('button',{name:/动态预览/});
    await page.locator('.wallpaper-preview-frame.is-running').waitFor();
    await page.evaluate(()=>window.fixture.startGamepad());
    await preview.focus();
    const action=(name,power)=>page.evaluate(([n,p])=>{window.fixture.sounds=[];return window.fixture.nativeAction(n,undefined,p);},[name,power]);
    await action('confirm'); await expected('DefaultOk');
    assert.equal(await preview.getAttribute('aria-pressed'),'true');
    await action('nav-right'); await expected('SliderUp');
    assert.match(await page.locator('.wallpaper-preview-position').innerText(),/100%/);
    await action('nav-right'); assert.deepEqual(await sounds(),[]);
    await action('nav-left',[6,2,9]); assert.deepEqual(await sounds(),[]);
    await action('nav-left'); await expected('SliderDown');
    await action('back'); assert.deepEqual(await sounds(),[]);
    assert.equal(await preview.getAttribute('aria-pressed'),'false');
    assert.match(await page.locator('.wallpaper-preview-position').innerText(),/98%/);
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[]);
    await action('confirm'); await expected('DefaultOk');
    await action('nav-left'); await expected('SliderDown');
    await action('confirm'); await expected('DefaultOk');
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[{x:96,y:50}]);
  });
  for (const explicitSuspend of [true, false]) {
    await check('Wallpaper retires an old draft on '+(explicitSuspend?'Suspend then Ready':'merged Ready'), 'wallpaper', async () => {
      const preview=page.getByRole('button',{name:/动态预览/});
      const position=page.locator('.wallpaper-preview-position');
      const action=(name,power)=>page.evaluate(([name,power])=>window.fixture.nativeAction(name,undefined,power),[name,power]);
      const publish=ready=>page.evaluate(ready=>{
        window.fixture.power={ready,gen:8,serial:3,sequence:15};
        window.dispatchEvent(new Event('fixture:power'));
      },ready);
      await page.locator('.wallpaper-preview-frame.is-running').waitFor();
      await page.evaluate(()=>window.fixture.startGamepad());
      await preview.focus();
      await action('confirm');
      await action('nav-left');
      assert.match(await position.innerText(),/96%/);
      await page.evaluate(async () => {
        const fixture=window.fixture;
        await fixture.holdGamepad();
        fixture.queuedWallpaperConfirm=fixture.nativeAction('confirm');
      });
      await publish(!explicitSuspend);
      assert.equal(await preview.getAttribute('aria-pressed'),'false');
      assert.match(await position.innerText(),/98%/);
      if(explicitSuspend) await publish(true);
      await page.evaluate(async () => {
        window.fixture.releaseGamepad();
        await window.fixture.queuedWallpaperConfirm;
      });
      assert.equal(await preview.getAttribute('aria-pressed'),'false');
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[]);
      await preview.focus();
      await action('confirm');
      await action('nav-left');
      await action('confirm');
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[{x:96,y:50}]);
    });
  }
  await check('Queued wallpaper page switch cannot cross merged Ready', 'wallpaper', async () => {
    const result=await page.evaluate(async () => {
      const f=window.fixture;
      const pushes=[];
      f.routePush=async target=>{pushes.push(target);};
      f.startGamepad();
      let held;
      window.addEventListener('gp:page-command',()=>{held=f.holdGamepad();},{once:true});
      const old=f.nativeAction('page-next');
      while(!held) await new Promise(requestAnimationFrame);
      await held;
      f.power={ready:true,gen:8,serial:3,sequence:15};
      window.dispatchEvent(new Event('fixture:power'));
      f.releaseGamepad();
      await old;
      const obsolete=pushes.length;
      await f.nativeAction('page-next');
      return {obsolete,current:pushes.length-obsolete};
    });
    assert.deepEqual(result,{obsolete:0,current:1});
  });
  await check('Old wallpaper route reply cannot move focus after merged Ready', 'wallpaper', async () => {
    await page.locator('.wallpaper-preview-frame.is-running').waitFor();
    const result=await page.evaluate(async () => {
      const f=window.fixture;
      let arrived,reply;
      const held=new Promise(resolve=>{arrived=resolve;});
      let pushes=0;
      f.routePush=async()=>{
        if(++pushes===1) await new Promise(resolve=>{reply=resolve;arrived();});
      };
      f.startGamepad();
      const old=f.nativeAction('page-next');
      await Promise.race([held,old.then(()=>{throw new Error('Old route did not reach router.push');})]);
      f.power={ready:true,gen:8,serial:3,sequence:15};
      window.dispatchEvent(new Event('fixture:power'));
      const sentinel=document.createElement('button');
      sentinel.tabIndex=-1;
      document.body.append(sentinel);
      sentinel.focus();
      reply();
      await old;
      const oldPreservedFocus=document.activeElement===sentinel;
      await f.nativeAction('page-next');
      return {oldPreservedFocus,currentMovedFocus:document.activeElement!==sentinel && document.activeElement?.tagName==='BUTTON',pushes};
    });
    assert.deepEqual(result,{oldPreservedFocus:true,currentMovedFocus:true,pushes:2});
  });
  await check('Overflow scroll sounds only for a real change and cannot also play navigation', 'name', async () => {
    const name=page.getByRole('region');
    await page.evaluate(()=>window.fixture.startGamepad());
    await name.focus();
    await page.evaluate(()=>window.fixture.nativeAction('nav-right'));
    await expected('SliderUp');
    assert.equal(await name.evaluate(el=>el.scrollLeft),70);
    await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('nav-left');});
    await expected('SliderDown');
    await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('nav-left');});
    assert.equal(await name.evaluate(el=>el.scrollLeft),0);
    assert.deepEqual(await sounds(),[]);
  });
  await check('Range confirms edit start and end once, with one cue per effective adjustment', 'form', async () => {
    const range=page.locator('#range');
    await page.evaluate(()=>window.fixture.startGamepad()); await range.focus();
    const action=name=>page.evaluate(n=>{window.fixture.sounds=[];return window.fixture.nativeAction(n);},name);
    await action('confirm'); await expected('DefaultOk');
    await action('nav-right'); await expected('SliderUp');
    assert.equal(await range.inputValue(),'1');
    await action('nav-right'); await expected('FailedNav');
    await action('confirm'); await expected('DefaultOk');
  });
  await check('Native select confirms one eligible change and ignores a single eligible option', 'form', async () => {
    await page.evaluate(()=>window.fixture.startGamepad());
    await page.locator('#select').focus();
    await page.evaluate(()=>window.fixture.nativeAction('confirm'));
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['two']);
    await expected('DefaultOk');
    await page.locator('#single').focus();
    await page.evaluate(()=>{window.fixture.sounds=[];return window.fixture.nativeAction('confirm');});
    assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['two']);
    assert.deepEqual(await sounds(),[]);
  });
  for (const kind of ['missing','blocked','none']) {
    await check('Dropdown opens on an eligible option or retains its trigger: '+kind, 'dropdown', async () => {
      const trigger=page.getByRole('button',{name:kind,exact:true});
      await page.evaluate(()=>window.fixture.startGamepad()); await trigger.focus();
      const action=name=>page.evaluate(n=>{window.fixture.sounds=[];return window.fixture.nativeAction(n);},name);
      await action('confirm'); await expected('DefaultOk');
      assert.equal(await trigger.getAttribute('aria-expanded'),'true');
      if (kind==='none') {
        await action('nav-down'); assert.deepEqual(await sounds(),[]);
        await action('confirm'); assert.deepEqual(await sounds(),[]);
        assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
        await action('back'); await expected('DefaultOk');
        assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[]);
      } else {
        const focusedOption=()=>page.evaluate(()=>document.activeElement.textContent.trim());
        assert.equal(await focusedOption(),'One');
        await action('nav-up'); await expected('BasicNav'); assert.equal(await focusedOption(),'Two');
        await action('nav-down'); await expected('BasicNav'); assert.equal(await focusedOption(),'One');
        await action('confirm'); await expected('DefaultOk');
        assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['one']);
      }
      assert.equal(await trigger.getAttribute('aria-expanded'),'false');
      assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
    });
  }
  for (const height of [720,800]) {
    for (const mode of ['back','covered','retired']) {
      await check(`Dropdown owns ${mode} at 1280x${height}`, 'dropdown-owner&case='+mode, async () => {
        await page.setViewportSize({width:1280,height});
        const trigger=page.getByRole('button',{name:'Owned dropdown',exact:true});
        const list=page.locator('.dd-menu');
        const two=list.locator('.dd-option').filter({hasText:'Two'});
        await page.addStyleTag({content:'.dd-pop-leave-active {transition-duration: 4s !important}'});
        await page.evaluate(()=>window.fixture.startGamepad());
        await trigger.focus(); await pad('confirm'); await expected('DefaultOk');
        assert.equal(await trigger.getAttribute('aria-controls'),await list.getAttribute('id'));
        await pad('nav-down'); await expected('BasicNav'); assert.equal(await active(two),true);
        await pad('nav-right'); assert.deepEqual(await sounds(),[]); assert.equal(await active(two),true);
        await pad('nav-up'); await expected('BasicNav');
        await pad('nav-down'); await expected('BasicNav'); assert.equal(await active(two),true);
        await page.evaluate(()=>{
          window.fixture.parentConfirm=0;
          window.addEventListener('gp:page-command',event=>{
            if(event.detail.action==='confirm') {event.preventDefault();window.fixture.parentConfirm++;}
          });
        });
        if (mode==='back') {
          await page.evaluate(()=>{
            window.fixture.parentBack=0;
            window.addEventListener('gp:page-command',event=>{
              if(event.detail.action==='back') {event.preventDefault();window.fixture.parentBack++;}
            });
          });
          await pad('back');
          assert.equal(await page.evaluate(()=>window.fixture.parentBack),0,'B belongs to the open dropdown before the page command');
          await expected('DefaultOk'); assert.equal(await active(trigger),true);
          await pad('back'); assert.deepEqual(await sounds(),[]);
          assert.equal(await page.evaluate(()=>window.fixture.parentBack),1);
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[]);
        } else if (mode==='covered') {
          await page.evaluate(()=>window.fixture.coverDropdown());
          assert.equal(await active(two),true,'Focus was still on the covered list');
          await clearCues(); await two.evaluate(el=>el.click());
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[],'A direct stale click cannot write behind the modal');
          assert.deepEqual(await sounds(),[]);
          await pad('confirm');
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[],'A cannot write a value from a covered list');
          assert.deepEqual(await sounds(),[]);
          assert.equal(await active(page.locator('#cover-button')),true);
          await pad('back'); assert.deepEqual(await sounds(),[],'B cannot play the covered dropdown cue');
          assert.equal(await trigger.getAttribute('aria-expanded'),'true','B is not consumed by the covered list');
          assert.equal(await page.evaluate(()=>window.fixture.parentConfirm),0,'Stale A cannot execute a different action');
          await pad('confirm'); assert.equal(await page.evaluate(()=>window.fixture.parentConfirm),1,'The new modal still receives its own command');
        } else {
          await two.evaluate(el=>{window.fixture.outgoingOption=el;});
          await pad('confirm'); await expected('DefaultOk');
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['two']);
          assert.equal(await page.evaluate(()=>window.fixture.parentConfirm),0,'A on a live option belongs to its dropdown');
          assert.equal(await trigger.getAttribute('aria-expanded'),'false');
          assert.equal(await list.count(),1,'Vue leaves the outgoing option in the DOM during the transition');
          await clearCues();
          await two.evaluate(el=>el.click());
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['two'],'The outgoing option cannot write again');
          assert.deepEqual(await sounds(),[]);
          await two.evaluate(el=>el.focus());
          assert.equal(await active(two),false,'The outgoing option cannot take focus');
          await pad('back'); assert.deepEqual(await sounds(),[]);
          await trigger.click(); await expected('DefaultOk');
          await clearCues(); await page.evaluate(()=>window.fixture.outgoingOption.click());
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['two'],'A newly open list does not revive an old option');
          assert.deepEqual(await sounds(),[]);
          await pad('nav-down'); await expected('BasicNav'); assert.equal(await active(two),true);
          await pad('confirm'); await expected('DefaultOk');
          assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['two','two']);
        }
      });
    }
  }
  for (const boundary of ['mute-cycle','was-muted','ordinary-epoch']) {
    await check('A queued input cannot acquire feedback from a later presentation: '+boundary, 'nav', async () => {
      await page.evaluate(()=>window.fixture.startGamepad());
      await page.locator('#first').focus();
      await page.evaluate(async boundary=>{
        const f=window.fixture;
        if(boundary==='was-muted') f.setSound(false);
        await f.holdGamepad();
        const queued=f.nativeAction('confirm');
        if(boundary==='mute-cycle') { f.setSound(false); f.setSound(true); }
        if(boundary==='was-muted') f.setSound(true);
        if(boundary==='ordinary-epoch') window.dispatchEvent(new CustomEvent('ipc:window.keyFeedbackEpoch',{detail:{epoch:'8'}}));
        f.releaseGamepad(); await queued;
      },boundary);
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['first']);
      assert.deepEqual(await sounds(),[]);
      await page.evaluate(()=>window.fixture.nativeAction('confirm'));
      assert.deepEqual(await sounds(),[{cue:'DefaultOk',document:'switch-commit-fixture',power:[7,2,10],...(boundary==='ordinary-epoch'?{windowEpoch:'8'}:{})}]);
    });
  }
  await check('A switch acknowledgement cannot play for a CSS-hidden control', 'power', async () => {
    const control=button('风扇控制');
    await set({hold:'settings'}); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.hidePanelCss());
    await release();
    await page.waitForFunction(()=>document.querySelector('[aria-label="风扇控制"]')?.getAttribute('aria-checked')==='true');
    assert.deepEqual(await sounds(),[]);
  });
  for (const height of [720,800]) {
    await check('Monitor template and image background connect in both directions at 1280×'+height, 'monitor', async () => {
      await page.setViewportSize({width:1280,height});
      const template=page.locator('[data-monitor-template="A"]'), picture=page.getByRole('button',{name:'图片背景',exact:true});
      await template.waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-monitor-template="A"]').disabled);
      await page.evaluate(()=>window.fixture.startGamepad());
      await template.focus();
      const action=name=>page.evaluate(n=>{window.fixture.sounds=[];return window.fixture.nativeAction(n);},name);
      const active=control=>control.evaluate(el=>document.activeElement===el);
      await action('nav-down'); await expected('BasicNav'); assert.equal(await active(picture),true);
      await action('nav-up'); await expected('BasicNav'); assert.equal(await active(template),true);
      await action('confirm'); assert.deepEqual(await sounds(),[]);
      await action('nav-down'); await expected('BasicNav');
      await action('confirm'); await expected('DefaultOk');
      await action('back'); await expected('DefaultOk'); assert.equal(await active(picture),true);
      assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    });
  }
  for (const overview of [false,true]) {
    await check('Monitor template '+(overview?'overview':'editor')+' plays one InnerTabs after save', 'monitor'+(overview?'&overview=1':''), async () => {
      const next=page.locator(overview?'[data-monitor-overview-template="B"]':'[data-monitor-template="B"]');
      await next.waitFor(); await page.waitForFunction(sel=>!document.querySelector(sel).disabled,overview?'[data-monitor-overview-template="B"]':'[data-monitor-template="B"]');
      await page.evaluate(()=>window.fixture.startGamepad());
      await set({hold:'monitor-template'}); await next.focus(); await page.evaluate(()=>window.fixture.nativeAction('confirm'));
      await waitHeld(); assert.deepEqual(await sounds(),[]);
      assert.equal(await page.evaluate(()=>window.fixture.monitorSaved.ymccTemplate),'A');
      await release(); await expected('InnerTabs');
      assert.equal(await page.evaluate(()=>window.fixture.monitorSaved.ymccTemplate),'B');
    });
  }
  await check('Rejected monitor template save never announces success', 'monitor&overview=1', async () => {
    const next=page.locator('[data-monitor-overview-template="B"]');
    await set({fail:'monitor-template'}); await next.click();
    await page.getByRole('alert').filter({hasText:'保存失败'}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.monitorSaved.ymccTemplate),'A');
    assert.deepEqual(await sounds(),[]);
  });
  await check('Muting then unmuting does not revive an outstanding switch acknowledgement', 'power', async () => {
    const control=button('风扇控制');
    await set({hold:'settings'}); await control.click(); await waitHeld();
    await page.evaluate(()=>{window.fixture.setSound(false);window.fixture.setSound(true);});
    await release(); await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'true');
    assert.deepEqual(await sounds(),[]);
    await set({hold:null}); await control.click();
    await expected('ToggleOff');
  });
  assert(cases.length > 0, 'No browser fixture cases matched the selection');
  verifyHibernateSizeCases(hibernateSizeCase, cases);
} catch (error) {
  failure = { case:activeCase, message:String(error.stack ?? error) };
  process.exitCode = 1;
} finally {
  const cleanupErrors = [];
  try {
    if (browserRun) await browserRun.close();
  } catch (error) {
    cleanupErrors.push({ stage:'browser', message:String(error.stack ?? error) });
  }
  try {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } catch (error) {
    cleanupErrors.push({ stage:'server', message:String(error.stack ?? error) });
  }
  if (cleanupErrors.length) {
    process.exitCode = 1;
    failure ??= { case:null, message:'Browser fixture cleanup failed; see cleanupErrors.' };
  }
  const report = { cases, errors, failure, ...(cleanupErrors.length ? { cleanupErrors } : {}), scope:'Real Vue controls, memory-only service ports, distinct simulated presentation/power epochs; no audio output or hardware writes.' };
  writeEvidence?.(report);
  if (!writeEvidence || failure) console.log(JSON.stringify(report));
}
