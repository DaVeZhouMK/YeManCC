<script setup lang="ts">
import { reactive, ref, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import Dropdown from './Dropdown.vue';
import Slider from './Slider.vue';
import InlineIcon from './InlineIcon.vue';
import { on } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { steamSettings, steamMonitorMessage, STEAM_MONITOR_POSITIONS, STEAM_MONITOR_DETAILS, type SteamMonitorValues, type SteamMonitorState } from '@/bridge/steamSettings';
// Standalone component defaults to local coordinates; the monitor page supplies its row offset.
const props=withDefaults(defineProps<{gpRowStart?:number}>(),{gpRowStart:0});
const values=reactive<SteamMonitorValues>({position:0,detail:1,scale:1,saturation:1,opacity:1});
const available=ref(false), status=ref('读取 Steam 监控设置…');
let active = false;
let readNeeded = false;
let version = 0;
let scope: string | undefined;
let off: (() => void) | undefined;
let stopPower: (() => void) | undefined;
type Permit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let reading: { controller: AbortController; permit: Permit } | undefined;
let edit: { permit: Permit; queued: Partial<SteamMonitorValues> } | undefined;

function currentPermit() {
  return active ? captureSharedPowerPublicationPermit() : null;
}

function retireRead() {
  const retired = reading;
  reading = undefined;
  retired?.controller.abort();
}

function syncPower() {
  const permit = currentPermit();
  const next = permit?.operationKey;
  const changed = next !== scope;
  const retiredEdit = edit && (!permit || !edit.permit.current());
  if (changed || retiredEdit) {
    edit = undefined;
  }
  const retiredRead = reading && !reading.permit.current();
  if (!changed && !retiredEdit && !retiredRead) return;
  scope = next;
  ++version;
  retireRead();
  readNeeded = false;
  available.value = false;
  status.value = scope ? '读取 Steam 监控设置…' : '电源状态未就绪';
  if (scope) void refresh();
}

function accept(state: SteamMonitorState) {
  if (typeof state.available === 'boolean') available.value = state.available;
  for (const key of ['position','detail','scale','saturation','opacity'] as const)
    if (typeof state[key] === 'number') values[key] = state[key];
  status.value = steamMonitorMessage(state);
}

async function refresh() {
  const permit = currentPermit();
  if (!permit || permit.operationKey !== scope) return;
  if (edit || reading) { readNeeded = true; return; }
  const read = { controller: new AbortController(), permit };
  reading = read;
  readNeeded = false;
  const { signal } = read.controller;
  const current = () => active && reading === read && permit.current();
  const confirm = async () => {
    if (!current()) return false;
    const confirmed = await confirmSharedPowerPublication(permit, signal).catch(() => false);
    if (!current()) return false;
    if (!confirmed) {
      available.value = false;
      status.value = '暂无法确认 Steam 监控设置的电源状态';
    }
    return confirmed;
  };
  try {
    const state = await steamSettings.get<SteamMonitorState>('monitor', signal, permit.wire);
    if (await confirm() && current()) accept(state);
  } catch (cause) {
    if (await confirm() && current()) {
      available.value = false;
      status.value = 'Steam 设置读取失败：' + (cause as Error).message;
    }
  } finally {
    if (reading === read) {
      reading = undefined;
      if (readNeeded) void refresh();
    }
  }
}

async function change(patch: Partial<SteamMonitorValues>) {
  const permit = currentPermit();
  if (!available.value || !permit || permit.operationKey !== scope || (edit && !edit.permit.current())) return;
  if (reading) {
    retireRead();
    readNeeded = true;
  }
  Object.assign(values, patch);
  ++version;
  if (edit) {
    Object.assign(edit.queued, patch);
    return;
  }
  const request = { permit, queued: patch };
  const current = () => active && edit === request && request.permit.current();
  edit = request;
  try {
    while (current() && Object.keys(request.queued).length) {
      const update = request.queued;
      request.queued = {};
      const submittedVersion = version;
      const state = await steamSettings.set<SteamMonitorState>({ monitor: update }, request.permit.wire);
      if (current() && submittedVersion === version) accept(state);
    }
  } catch (cause) {
    if (current()) status.value = 'Steam 设置保存失败：' + (cause as Error).message;
  } finally {
    const retired = !current();
    if (edit === request) {
      edit = undefined;
    }
    // Native may have applied the patch before the old publication retired.
    if (retired || readNeeded) void refresh();
  }
}
function percent(key:'scale'|'saturation'|'opacity',value:number){void change({[key]:Math.round(value)/100});}
onMounted(()=>{
  active=true;
  stopPower=onSharedPowerLifecycle(syncPower,{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true});
  syncPower();
  off=on<{monitor?:SteamMonitorState}>('steam.settings.updated',state=>{if(state.monitor)void refresh();});
});
onActivated(()=>{active=true;syncPower();});
onDeactivated(()=>{active=false;syncPower();});
onUnmounted(()=>{active=false;syncPower();off?.();stopPower?.();});
</script>
<template>
  <section class="card steam-monitor" data-gp-group="steam-monitor">
    <h3 class="card-title"><InlineIcon name="steam" /> Steam监控</h3>
    <div class="steam-monitor-selects">
      <label><span>Steam监控位置</span><Dropdown :model-value="values.position" :options="STEAM_MONITOR_POSITIONS" :disabled="!available" width="100%" color="accent" aria-label="Steam监控位置" :gp-row="props.gpRowStart" :gp-col="0" @update:model-value="v=>change({position:Number(v)})" /></label>
      <label><span>性能详情等级</span><Dropdown :model-value="values.detail" :options="STEAM_MONITOR_DETAILS" :disabled="!available" width="100%" color="accent" aria-label="性能详情等级" :gp-row="props.gpRowStart" :gp-col="1" @update:model-value="v=>change({detail:Number(v)})" /></label>
    </div>
    <div class="steam-monitor-sliders">
      <Slider :model-value="values.scale*100" :min="20" :max="140" :step="10" :accelerate="false" label="文字大小缩放" unit="%" :value-text="Math.round(values.scale*100)+'%'" :disabled="!available" color="accent" :gp-row="props.gpRowStart+1" :gp-col="0" @update:model-value="v=>values.scale=v/100" @commit="v=>percent('scale',v)" />
      <Slider :model-value="values.saturation*100" :min="0" :max="100" :step="10" :accelerate="false" label="文字对比度/饱和度" unit="%" :value-text="Math.round(values.saturation*100)+'%'" :disabled="!available" color="accent" :gp-row="props.gpRowStart+2" :gp-col="0" @update:model-value="v=>values.saturation=v/100" @commit="v=>percent('saturation',v)" />
      <Slider :model-value="values.opacity*100" :min="0" :max="100" :step="10" :accelerate="false" label="背景不透明度" unit="%" :value-text="Math.round(values.opacity*100)+'%'" :disabled="!available" color="accent" :gp-row="props.gpRowStart+3" :gp-col="0" @update:model-value="v=>values.opacity=v/100" @commit="v=>percent('opacity',v)" />
    </div>
    <p class="steam-monitor-status" role="status">{{status}}</p>
  </section>
</template>
<style scoped>
.steam-monitor { padding:12px 14px;margin-bottom:10px; }
.card-title { display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;margin:0 0 12px; }
.steam-monitor-selects { display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;align-items:start; }
.steam-monitor-selects label { display:flex;flex-direction:column;gap:8px;min-width:0; }
.steam-monitor-selects label>span { font-size:12px;line-height:18px; }
.steam-monitor-sliders { display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:16px; }
.steam-monitor-status { color:var(--text-dim);font-size:11px;line-height:1.6;margin:12px 0 0; }
</style>
