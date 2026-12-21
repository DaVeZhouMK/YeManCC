<script setup lang="ts">
import { onMounted, onActivated, onDeactivated, onUnmounted, shallowRef, ref } from 'vue';
import Dropdown from './Dropdown.vue';
import Toggle from './Toggle.vue';
import { CPU_ALERT_TEMPERATURES, monitorEditorContext, setCpuAlert, type MonitorOutputPreferences } from '@/bridge/monitorHudModel';
import { readMonitorOutputPreferences, onMonitorOutputPreferencesChanged, saveMonitorEditorChanges, type MonitorEditorChange } from '@/bridge/monitorOutput';
import { isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
import { captureRtssOverlayPower } from '@/bridge/yeman';

const limits = [{value:0,label:'关闭'}, ...CPU_ALERT_TEMPERATURES.map(value=>({value,label:value+' °C'}))];
const prefs = shallowRef<MonitorOutputPreferences>();
const saving = ref(false);
const failed = ref(false);
let revision = 0;
let stop: (()=>void) | undefined;

function adopt(value: MonitorOutputPreferences) {
  ++revision;
  prefs.value = value;
  failed.value = false;
}
async function refresh() {
  const ticket = ++revision;
  try {
    const next = await readMonitorOutputPreferences();
    if (ticket === revision) adopt(next);
  } catch {
    if (ticket === revision) failed.value = true;
  }
}
function activate() {
  if (stop) return;
  stop = onMonitorOutputPreferencesChanged(adopt);
  void refresh();
}
function retire() {
  ++revision;
  stop?.();
  stop = undefined;
  prefs.value = undefined;
}
onMounted(activate);
onActivated(activate);
onDeactivated(retire);
onUnmounted(retire);

// Use the monitor's queued edit and publication. Only the global host samples CPU data.
async function commit(key: 'cpuThrottleAlert'|'cpuTemperatureAlert', enabled: boolean, accepted:()=>void, limit?:number) {
  const current = prefs.value;
  const owner = stop;
  if (!owner || !current || saving.value) return;
  saving.value = true;
  failed.value = false;
  try {
    const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
    if (isNativeRuntime && !permit) throw Error('Power transition');
    const receipt = permit ? {...permit.wire, check:captureRtssOverlayPower(undefined, permit).check} : undefined;
    const change: MonitorEditorChange = {
      context: monitorEditorContext(current),
      update: p => setCpuAlert(p,key,enabled,limit),
      matches: p => p[key] === enabled && (!enabled || (p.popupEnabled && (!limit || p.cpuTemperatureLimit === limit))),
    };
    const {saved} = await saveMonitorEditorChanges(new Map([[key,change]]),receipt);
    if (owner === stop && change.matches(saved)) {
      if (prefs.value === current) adopt(saved);
      if (prefs.value && change.matches(prefs.value)) accepted();
    }
  } catch {
    if (owner === stop) {
      await refresh();
      if (owner === stop) failed.value = true;
    }
  } finally {
    saving.value = false;
  }
}
function choose(value:string|number, accepted:()=>void) {
  const item = limits.find(option=>option.value===value);
  if (item) return commit('cpuTemperatureAlert',item.value!==0,accepted,item.value);
}
</script>
<template>
  <section class="fan-card alerts">
    <strong><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zm5 11h4"/></svg>CPU 过热通知</strong>
    <div class="pair">
      <Toggle compact label="过热降频" :model-value="!!(prefs?.popupEnabled && prefs.cpuThrottleAlert)"
        :disabled="saving || !prefs" gp-row="6" gp-col="0" :commit="(v,ok)=>commit('cpuThrottleAlert',v,ok)"/>
      <div class="hot"><span class="toggle-label">温度过高</span><Dropdown aria-label="CPU 温度过高通知" gp-row="6" gp-col="1"
        :model-value="prefs?.popupEnabled && prefs.cpuTemperatureAlert ? prefs.cpuTemperatureLimit : 0"
        :disabled="saving || !prefs" :options="limits" :commit="choose"/></div>
    </div>
    <button v-if="failed" type="button" @click="refresh" data-gp-row="7" data-gp-col="0">通知设置未确认，重新读取</button>
  </section>
</template>
<style scoped>
strong,.hot,.pair{display:flex;align-items:center;gap:6px}
strong{font-size:16px}
svg{height:17px;width:17px;stroke:var(--accent);fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.pair{display:grid;grid-template-columns:1fr 1.22fr;gap:15px;margin-top:8px}
.hot{border-left:1px solid var(--console-line);padding-left:14px;justify-content:space-between;white-space:nowrap}
.hot .toggle-label{font-size:14px;line-height:1.4;font-weight:400}.hot .dd{width:94px}
button{color:var(--accent);background:none;border:0}
</style>
