<script setup lang="ts">
import { computed, nextTick } from 'vue'
import I from './AppIcon.vue'
import Dropdown from './Dropdown.vue'
import { mousePresetNames } from '@/bridge/desktopMouseProfile'

import { feedbackOnChange } from '@/bridge/keyFeedback'
import { normalizeBootInputChoice, type BootConfig } from '@/bridge/bootModeModel'
const props = defineProps<{ settings: BootConfig; scene: boolean; disabled: boolean; physicalDeck: boolean }>()
const emit = defineEmits<{ write: [BootConfig] }>()
const outputs = [
  ['disabled', '关闭', 'controller-native'],
  ['elite', 'Xbox', 'controller-xbox'],
  ['steamdeck', 'SteamDeck', 'controller-sd'],
  ['dualsense-edge', 'PS5', 'controller-ps5']
]
const modes = [['off','关闭'], ['auto','自动'], ['on','开启']]
const providers = [['ymcc','YMCC 鼠标'], ['joyxoff','JoyXoff'], ['steamdeck','SteamDeck']]
const persona = computed(() => String(props.settings.persona ?? 'disabled'))
const deck = computed(() => persona.value === 'steamdeck')
const direct = computed(() => props.physicalDeck && persona.value === 'disabled')
const managed = computed(() => deck.value || direct.value)
const mouse = computed(() => String(props.settings.mouse ?? ''))
const mode = computed(() => managed.value ? '' : ['auto','off',''].includes(mouse.value) ? mouse.value : 'on')
const backend = computed(() => managed.value ? 'steamdeck' :
  (mode.value === 'on' ? mouse.value : props.settings.mouseBackend) === 'joyxoff' ? 'joyxoff' : 'ymcc')
const presets = [{value:-1,label:'跟随全局配置'}, ...mousePresetNames.map((label,value)=>({value,label}))]
function choose(event: MouseEvent, kind: 'persona'|'policy'|'backend', value: string) {
  if (props.disabled || (kind === 'persona' ? props.physicalDeck && value === 'steamdeck' : managed.value || value === 'steamdeck')) return
  const active = kind === 'persona' ? persona : kind === 'policy' ? mode : backend
  if (value === active.value) return
  const next = { ...props.settings }
  if (kind === 'persona') {
    next.persona = value
    next.outputTarget = { ...((next.outputTarget || {}) as BootConfig), persona: value, buttonMappingEnabled: value !== 'disabled' }
  } else {
    const provider = kind === 'backend' ? value : backend.value
    const policy = kind === 'policy' ? value : mode.value
    next.mouseBackend = provider
    if (policy) next.mouse = policy === 'on' ? provider : policy
  }
  normalizeBootInputChoice(next)
  return feedbackOnChange(event, 'InnerTabs', value, () => active.value, async () => {
    emit('write', next)
    await nextTick()
  })
}
function setPreset(value:string|number, done:()=>void) {
  if (props.disabled || !props.scene || backend.value !== 'ymcc' || !mode.value || mode.value === 'off') return
  const next = { ...props.settings }
  if (value === -1) delete next.desktopMousePreset
  else next.desktopMousePreset = value
  emit('write', next)
  done()
}
</script>

<template>
  <div class="input-panel">
    <section class="pad-choice">
      <h4><I name="gamepad"/>虚拟手柄</h4>
      <div class="four" data-field="input.persona" role="group" aria-label="虚拟手柄">
        <button type="button" v-for="[id,label,icon] in outputs" :key="id" :aria-pressed="persona===id"
          :data-persona="id" :disabled="disabled || (physicalDeck && id==='steamdeck')" data-key-feedback-own-cue @click="choose($event,'persona',id)"><I :name="icon"/>{{label}}</button>
      </div>
    </section>
    <section>
      <h4><I name="mouse-solid"/>模拟鼠标</h4>
      <div class="three" data-field="input.mouse" role="group" aria-label="模拟鼠标">
        <button type="button" v-for="[id,label] in modes" :key="id" :aria-pressed="mode===id" :data-policy="id"
          :disabled="disabled || managed" data-key-feedback-own-cue @click="choose($event,'policy',id)">{{label}}</button>
      </div>
      <div class="backend-panel">
        <h5>鼠标模式后端</h5>
        <div class="providers three" role="group" aria-label="鼠标模式后端">
          <button type="button" v-for="[id,label] in providers" :key="id" :aria-pressed="backend===id"
            :data-backend="id" :disabled="disabled || managed || id==='steamdeck'" data-key-feedback-own-cue @click="choose($event,'backend',id)">{{label}}</button>
        </div>
        <small>{{managed?'鼠标由 Steam 管理，请在 Steam 中设置桌面布局。':'SteamDeck 适用于 SD 真机原生模式或 SD 虚拟手柄。'}}</small>
        <div class="profile" data-field="input.desktopMousePreset" v-if="backend==='ymcc' && mode && mode!=='off'">
          <span>配置</span>
          <Dropdown v-if="scene" width="100%" aria-label="模拟鼠标配置" :options="presets"
            :disabled="disabled" :model-value="Number(settings.desktopMousePreset ?? -1)" :commit="setPreset"/>
          <span v-else class="current">沿用全局鼠标配置</span>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.input-panel{display:grid;gap:20px;padding-top:8px;font-size:16px;color:var(--text)}
.input-panel h4,.input-panel h5{margin:0;display:flex;align-items:center;gap:10px;font-weight:650}
.input-panel h4{padding-bottom:12px;border-bottom:1px solid #ffffff20;margin-bottom:15px;font-size:18px}
.input-panel h4 .app-icon{width:21px;height:21px}
.four,.three{display:grid;gap:9px;grid-template-columns:repeat(4,minmax(0,1fr))}
.three{grid-template-columns:repeat(3,minmax(0,1fr))}
button{font:inherit;color:inherit;background:var(--console-surface-alt,#151f2d);border:1px solid var(--console-line,#2d3949);min-width:0;min-height:47px;border-radius:9px;cursor:pointer;white-space:nowrap;display:flex;align-items:center;justify-content:center;gap:9px;padding:4px}
.four button{min-height:61px}
.four .app-icon{width:24px;height:24px}
button:enabled:hover{background:#20394f}
button[aria-pressed=true],button[aria-pressed=true]:hover{background:color-mix(in srgb,var(--accent) 16%,#121c2a);color:var(--accent);border-color:color-mix(in srgb,var(--accent) 70%,#121c2a)}
button:disabled{cursor:default}
button:disabled[aria-pressed=false]{opacity:.48}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.backend-panel{display:grid;gap:12px;margin-top:15px;border-radius:11px;border:1px solid #293644;background:#141e2b;padding:15px}
.backend-panel h5,.backend-panel small{font-size:14px;color:var(--text-dim);line-height:1.4}
.providers{background:#0d141f;border-radius:12px;padding:4px;gap:4px}
.providers button{font-size:15px;font-weight:600;min-height:43px}
.providers button[aria-pressed=false]:not(:enabled:hover){background:transparent;border-color:transparent;color:var(--text-dim)}
.profile{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center}
.profile :deep(.dd-trigger),.current{font-size:16px;min-height:46px}
.current{display:flex;align-items:center;padding:0 14px;background:#101a26;border-radius:8px;color:var(--text-dim)}
@media(max-height:750px){
.input-panel{gap:18px;padding-top:6px}
.input-panel h4{padding-bottom:10px;margin-bottom:13px}
.four button{min-height:54px}
.backend-panel{margin-top:13px;padding:13px;gap:10px}
}
</style>
