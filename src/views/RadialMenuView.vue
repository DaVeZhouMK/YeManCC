<script setup lang="ts">
import { captureKeyFeedbackControlChange, captureKeyFeedbackPopupActivation, feedbackOnSwitch, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef } from 'vue';
import IntegratedPage from '@/components/IntegratedPage.vue';
import Slider from '@/components/Slider.vue';
import RadialEditorWindow from '@/components/RadialEditorWindow.vue';
import ControllerShortcutEditorView from '@/views/ControllerShortcutEditorView.vue';
import { defaultRadialSettings } from '@/radial/model';
import { loadRadialSettings, saveRadialSettings } from '@/radial/settings';
import { invoke, isNativeRuntime, on as onNative } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable } from '@/gamepad/controlScope';
const settings=ref(defaultRadialSettings()),editorOpen=ref(false),recordOpen=ref(false),busy=ref(false),status=ref(''),holdDraft=ref(650),page=ref<HTMLElement|null>(null);
const editorOrigin=shallowRef<KeyFeedbackScope|null>(null);
let pageActive=true,presentation=0;
let entry:HTMLButtonElement|null=null;
function ownsControl(target:EventTarget|null):target is HTMLButtonElement {
  return pageActive&&isUiVisible()&&target instanceof HTMLButtonElement&&!!page.value?.contains(target)&&
    isControlAvailable(target)&&gamepadTargetInCurrentLayer(target);
}
function open(event:MouseEvent,recorder:boolean){
  const target=event.currentTarget;
  if(editorOpen.value||recordOpen.value||!ownsControl(target))return;
  ++presentation;entry=target;
  editorOrigin.value=captureKeyFeedbackPopupActivation(event);
  if(recorder)recordOpen.value=true;else editorOpen.value=true;
}
let alive=true,previewTicket=0;
let stopTouchStatus:(()=>void)|undefined,stopStatusPower:(()=>void)|undefined,stopStatusVisibility:(()=>void)|undefined;
type PresentationPermit=NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let touchFlight:{permit:PresentationPermit;revision:number;refreshQueued:boolean;transport:AbortController}|undefined;
function statusVisible(){return alive&&pageActive&&isUiVisible();}
function retireTouchStatus(){
  const retired=touchFlight;
  touchFlight=undefined;
  touchStatus.value='';
  retired?.transport.abort();
}
const touchStatus=ref('');
interface TouchSourceStatus {ok?:boolean;reason?:string;fullScreenRequested?:boolean;fullScreenInstalled?:boolean;rawObservedDevices?:number}
function showTouchStatus(source:TouchSourceStatus){
  if(!alive||!settings.value.fullScreenHold)return;
  if(source.fullScreenRequested===false)touchStatus.value='全屏长按正在准备…';
  else if(source.fullScreenInstalled===false)touchStatus.value='全屏长按尚未就绪，可使用监控长按或呼出按键。';
  else if((source.rawObservedDevices??0)>0)touchStatus.value='已检测到触摸屏输入，请长按屏幕验证呼出。';
  else if(source.fullScreenInstalled===true)touchStatus.value='等待触摸验证；长按无响应时可使用监控或呼出按键。';
}
async function readTouchStatus(hint=false){
  if(!isNativeRuntime||!statusVisible()||!settings.value.fullScreenHold)return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit){retireTouchStatus();return;}
  const revision=settings.value.revision;
  if(touchFlight?.permit.current()&&touchFlight.revision===revision){
    touchFlight.refreshQueued ||= hint;
    return;
  }
  const retired=touchFlight;
  const flight={permit,revision,refreshQueued:false,transport:new AbortController()};
  touchFlight=flight;
  retired?.transport.abort();
  const current = () => touchFlight === flight && statusVisible() && permit.current() &&
    revision === settings.value.revision && settings.value.fullScreenHold && !busy.value;
  try{
    const source=await invoke<TouchSourceStatus>('radial.status',permit.wire,
      {timeoutMs:2500,signal:flight.transport.signal});
    if (!current() || !source || (source.ok === false && source.reason !== 'radial-power-transition')) return;
    if (!await confirmSharedPowerPublication({ wire: permit.wire, current }, flight.transport.signal) || !current()) return;
    if (source.ok !== false) showTouchStatus(source);
  }catch{}finally{
    if(touchFlight===flight){
      touchFlight=undefined;
      if(flight.refreshQueued&&permit.current())void readTouchStatus();
    }
  }
}
async function load(){retireTouchStatus();try{settings.value=await loadRadialSettings();holdDraft.value=settings.value.holdMs;void readTouchStatus();}catch(e){status.value=(e as Error).message;}}
async function save(patch:Partial<typeof settings.value>,permit:PresentationPermit|null){
  if(busy.value)return;
  if(isNativeRuntime&&!permit?.current()){status.value='电源尚未就绪，请重新操作。';return;}
  const owner=presentation,current=()=>statusVisible()&&presentation===owner;
  busy.value=true;
  try{
    const result=await saveRadialSettings(settings.value.revision,{...settings.value,...patch},permit??undefined);
    if(!current()||permit&&!permit.current())return;
    settings.value=result;status.value='已保存。';return result;
  }catch(e){if(current()){status.value=(e as Error).message;await load();}}
  finally{busy.value=false;retireTouchStatus();void readTouchStatus();}
}
function toggle(key:'enabled'|'monitorHold'|'feedback'|'fullScreenHold', event: MouseEvent){
  if (busy.value || !ownsControl(event.currentTarget)) return;
  const next = !settings.value[key],owner=presentation,permit=captureSharedPowerPublicationPermit();
  return feedbackOnSwitch(event,next,()=>settings.value[key],async(value,accepted)=>{
    if(!statusVisible()||presentation!==owner)return;
    const saved=await save({[key]:value},permit);
    if(statusVisible()&&presentation===owner&&(!permit||permit.current())&&saved?.[key]===value)accepted();
  });
}
async function applyHold(event:MouseEvent){
  const value=holdDraft.value;
  if(busy.value||settings.value.holdMs===value)return;
  if(!ownsControl(event.currentTarget))return;
  const accepted=captureKeyFeedbackControlChange(event),owner=presentation;
  if(!accepted)return;
  const permit=captureSharedPowerPublicationPermit();
  const saved=await save({holdMs:value},permit);
  if(statusVisible()&&presentation===owner&&(!permit||permit.current())&&saved?.holdMs===value)accepted('DefaultOk');
}
async function preview(event:MouseEvent){
  const target=event.currentTarget;
  if(!ownsControl(target))return;
  const ticket=++previewTicket,owner=presentation;
  if(!isNativeRuntime){status.value='使用端可在主线测试窗口中呼出。';return;}
  const permit=captureSharedPowerPublicationPermit();
  if(!permit||permit.wire.powerPublicationRevision<=0){status.value='当前无法提交轮盘请求，请在唤醒后重试';return;}
  const current = () => ticket === previewTicket && owner === presentation && alive && ownsControl(target) && permit.current();
  try {
    const result = await invoke<{ok:boolean;reason?:string}>('radial.request', {source:'settings', ...permit.wire});
    if (!result.ok) throw new Error(result.reason || '呼出失败');
  } catch (error) {
    if (!current()) return;
    const confirmed = await confirmSharedPowerPublication({wire: permit.wire, current}).catch(() => false);
    if (confirmed && current()) status.value = error instanceof Error ? error.message : String(error);
  }
}
function closed(restoreFocus:boolean){
  const target=entry,owner=presentation;
  editorOpen.value=false;recordOpen.value=false;entry=null;editorOrigin.value=null;
  if(restoreFocus&&target)void nextTick(()=>{
    if(alive&&presentation===owner&&document.activeElement===document.body&&ownsControl(target))focusGamepadElement(target);
  });
  // Refresh settings independently; their reply does not own focus.
  void load();
}
onMounted(()=>{
  // A producer event can request a fresh read, but its payload cannot restore an old observer's presentation.
  stopTouchStatus=onNative('radial.source-status',()=>{void readTouchStatus(true);});
  stopStatusPower=onSharedPowerLifecycle(()=>{
    retireTouchStatus();void readTouchStatus();
  },{observePublicationRevision:true,observeNotificationSequence:true,observeSuspendSerial:true});
  stopStatusVisibility=onUiVisibilityChange(({visible})=>{
    if(!visible){++previewTicket;retireTouchStatus();}else void readTouchStatus();
  });
  void load();
});
onActivated(()=>{pageActive=true;return load();});
onBeforeUnmount(()=>{alive=false;pageActive=false;retireTouchStatus();stopTouchStatus?.();stopStatusPower?.();stopStatusVisibility?.();});
onDeactivated(()=>{pageActive=false;++presentation;retireTouchStatus();editorOpen.value=false;recordOpen.value=false;entry=null;editorOrigin.value=null;});
</script>
<template><IntegratedPage title="触摸轮盘" hide-heading><div ref="page" class="radial-settings-page" :inert="editorOpen||recordOpen||undefined"><header><h2>触摸轮盘</h2><p>长按监控，松手呼出；手柄、触摸与快捷键共用一个菜单</p></header>
  <section class="radial-settings-card"><div class="setting-row"><div><h3>启用一体化轮盘</h3><p>保留监控位置，关闭后返回监控</p></div><button :disabled="busy" :aria-pressed="settings.enabled" data-key-feedback-own-cue @click="toggle('enabled', $event)">{{settings.enabled?'已开启':'已关闭'}}</button></div><div class="setting-row"><div><h3>监控长按呼出</h3><p>按住达到时长后松手呼出；拖动可取消呼出并移动监控</p></div><button :disabled="busy" :aria-pressed="settings.monitorHold" data-key-feedback-own-cue @click="toggle('monitorHold', $event)">{{settings.monitorHold?'已开启':'已关闭'}}</button></div><div data-gp-slider-draft @gp:slider-edit-cancel="holdDraft=settings.holdMs"><Slider v-model="holdDraft" :min="400" :max="1500" :step="50" label="长按时长" aria-label="长按呼出时长" unit="ms" :disabled="busy"/></div><button :disabled="busy||holdDraft===settings.holdMs" data-key-feedback-own-cue @click="applyHold">应用长按时长</button><div class="setting-row"><div><h3>触觉反馈</h3><p>沿用触摸板滑动反馈和强度设置，与游戏反馈协调</p></div><button :disabled="busy" :aria-pressed="settings.feedback" data-key-feedback-own-cue @click="toggle('feedback', $event)">{{settings.feedback?'已开启':'已关闭'}}</button></div></section>
  <section class="radial-settings-card"><h3>菜单与呼出</h3><div class="radial-entry-actions"><button data-radial-edit data-key-feedback-own-cue @click="open($event,false)">编辑菜单 <span>8 个扇区 / 二级滑动</span></button><button data-key-feedback-own-cue @click="open($event,true)">录制呼出按键 <span>键盘 / 手柄 / 单个背键</span></button><button data-radial-preview data-key-feedback-own-cue @click="preview">呼出轮盘 <span>按键呼出位于 YMCC 对侧</span></button></div></section>
  <section class="radial-settings-card"><div class="setting-row"><div><h3>全屏触摸长按</h3><p>全屏长按呼出；轮盘显示在 YMCC 对侧，设备支持需实测</p></div><button :disabled="busy" :aria-pressed="settings.fullScreenHold" data-key-feedback-own-cue @click="toggle('fullScreenHold', $event)">{{settings.fullScreenHold?'已开启':'已关闭'}}</button></div><p v-if="settings.fullScreenHold&&touchStatus" role="status">{{touchStatus}}</p></section><p role="status" class="radial-settings-status">{{status}}</p>
</div></IntegratedPage><RadialEditorWindow v-if="editorOpen" :feedback-origin="editorOrigin" @close="closed"/><ControllerShortcutEditorView v-if="recordOpen" initial-action-id="radial.summon" :feedback-origin="editorOrigin" @close="closed"/></template>
<style scoped>
.radial-settings-page{padding:16px;display:flex;flex-direction:column;gap:14px;color:var(--text);font-size:13px}.radial-settings-page header h2{font-size:20px;font-weight:600;margin:0 0 8px}.radial-settings-page p{font-size:12px;color:var(--text-dim);line-height:1.6;margin:5px 0 0}.radial-settings-card{padding:16px;background:var(--bg-card);border:1px solid var(--border);border-radius:10px}.radial-settings-card h3{font-size:13px;margin:0;font-weight:600}.setting-row{display:flex;gap:14px;align-items:center;justify-content:space-between;padding:9px 0}.setting-row+ .setting-row{border-top:1px solid var(--border);margin-top:8px;padding-top:15px}.radial-settings-page button{min-height:40px;padding:8px 16px;background:var(--bg-input);color:var(--text);border:1px solid var(--border);border-radius:7px;white-space:nowrap;font:600 12px inherit}.radial-settings-page button[aria-pressed=true]{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 45%,transparent)}.radial-entry-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:14px}.radial-entry-actions button{min-height:60px;white-space:normal;text-align:left}.radial-entry-actions span{display:block;font-size:10px;font-weight:400;color:var(--text-dim);margin-top:6px}.radial-settings-page button.focused{box-shadow:var(--focus-ring)}.radial-settings-page button:disabled{opacity:.45}.radial-settings-status{min-height:20px}@media(max-width:560px){.radial-entry-actions{grid-template-columns:1fr}.radial-settings-page{padding:10px}.radial-settings-card{padding:12px}}
</style>
