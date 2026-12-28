<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { feedbackOnChange } from '@/bridge/keyFeedback';
import Dropdown from './Dropdown.vue';
import { CONTROL_POWER_SCHEMES, patchContinuousBank } from '@/bridge/performanceControls';
import { bootPerformanceBanks, bootPowerSchemeIntent } from '@/bridge/bootModePerformance';
import { frameRateSetting } from '@/bridge/frameRateModel';
import Slider from './Slider.vue';
import Toggle from './Toggle.vue';
import ScreenTouchpadsSettings from './ScreenTouchpadsSettings.vue';
import type { ScreenTouchpadConfig } from '@/bridge/screenTouchpads';
import { screenTouchpadDefaults } from '@/bridge/screenTouchpads';
import { bootRefreshRate, cloneBootValue, type BootConfig, type BootModeModule, type BootDeviceCapabilities } from '@/bridge/bootModeModel';
import { STEAM_APPEARANCE_THEMES } from '@/bridge/steamAppearance';
import BootPerformanceSettings from './BootPerformanceSettings.vue';
import BootMonitorSettings from './BootMonitorSettings.vue';
import { screenTouchpadProfile } from '@/bridge/screenTouchpads';
import { gyroMotionParamsForPreset, gyroPresetSwitchPatch, isGyroPresetKey, isSteamControlledGyro } from '@/bridge/gyroPresetModel';
import BootInputSettings from './BootInputSettings.vue';
const props = defineProps<{
    scene: boolean;
    physicalDeck?: boolean;
    module: BootModeModule;
    value: BootConfig;
    storedValue?: BootConfig;
    disabled: boolean;
    persona: string;
    support: BootDeviceCapabilities;
}>();
const emit = defineEmits<{
    (event: 'change', value: BootConfig): void;
    (event: 'rollback', value: BootConfig | undefined): void;
}>();
const data = computed<any>(() => {
    if (props.module === 'performance') return { ...props.value, ...bootPerformanceBanks(props.value) };
    if (props.module !== 'gyro') return props.value;
    const motion = { ...(props.value.motion as Record<string, unknown> || {}) };
    const preset = isGyroPresetKey(motion.activePreset) ? motion.activePreset : motion.preset;
    if (isGyroPresetKey(preset)) Object.assign(motion, { preset, activePreset: preset });
    if (isSteamControlledGyro(motion)) Object.assign(motion, gyroMotionParamsForPreset('steam', { steam: motion }));
    return { ...props.value, motion };
});
const side = computed(() => powerSide.value);
const powerSide = ref<'ac' | 'dc'>('ac');
const performanceManual = computed(() => props.module === 'performance' && data.value.controls?.[side.value]?.mode === 'manual');
const powerScheme = computed(() => data.value.powerSchemes?.[side.value] ?? 'yeman');
const options = (values: readonly (string | number)[]) => values.map(value => ({ value, label: String(value) }));
type Field = {
    path: string;
    label: string;
    type: 'toggle' | 'range' | 'select';
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    disabled?: boolean;
    options?: Array<{
        value: string | number;
        label: string;
    }>;
};
const t = (label: string, path: string): Field => ({ label, path, type: 'toggle' }), r = (label: string, path: string, min: number, max: number, step = 1, unit = ''): Field => ({ label, path, type: 'range', min, max, step, unit }), s = (label: string, path: string, items: Field['options']): Field => ({ label, path, type: 'select', options: items });
function gyroUiMode(motion: any): string { return motion?.motionMode === 'on' && motion?.motionTrigger ? 'suppress' : String(motion?.motionMode || 'on'); }
function gyroParams(motion: any): Record<string, unknown> {
    const params = cloneBootValue(motion);
    for (const key of ['enabled', 'virtualPadLink', 'preset', 'activePreset', 'presets']) delete params[key];
    if (isSteamControlledGyro(motion)) return gyroMotionParamsForPreset('steam', { steam: params });
    params.motionMode = gyroUiMode(motion);
    params.motionTrigger = motion.motionTrigger || '';
    return params;
}
function get(path: string): any {
    if (props.module === 'display' && path === 'hz') return bootRefreshRate(data.value.hz)?.toString() ?? data.value.hz;
    if (props.module === 'wireless') return data.value[path] == null ? 'keep' : data.value[path] ? 'on' : 'off';
    if (props.module === 'output' && path === 'volumeMode') return data.value.volume == null ? 'keep' : 'set';
    if (props.module === 'gyro' && path === 'motion.motionMode') return gyroUiMode(data.value.motion);
    return path.split('.').reduce((value, key) => value?.[key], data.value);
}
function set(path: string, value: unknown) {
    if (props.disabled)
        return;
    if (props.module === 'output' && path === 'volume' && props.value.volume == null) return;
    if (props.module === 'wireless') { emit('change',{...props.value,[path]: value === 'keep' ? null : value === 'on'}); return; }
    if (props.module === 'output' && path === 'volumeMode') { emit('change',{volume: value === 'keep' ? null : props.value.volume ?? 45}); return; }
    if (props.module === 'performance' && performanceManual.value && powerScheme.value !== 'yeman' && /^controls\.(ac|dc)\.(manual|auto|hyperThreadMode)(\.|$)/.test(path)) return;
    if (props.module === 'performance' && path.startsWith('powerSchemes.') && !CONTROL_POWER_SCHEMES.some(option => option.value === value)) return;
    // Validate against the effective bank, but edit the stored layer. The
    // preview also contains inherited controls, frames and schedule metadata.
    const next = JSON.parse(JSON.stringify(props.module === 'performance' ? props.storedValue ?? (props.scene ? {} : props.value) : data.value));
    if (props.module === 'performance') {
        const [section, bank, key, subkey] = path.split('.');
        if (bank !== side.value) return;
        if (section === 'frames' && (key === 'fps'||key==='ceiling')) {
            // Use the same resolved rate as the slider. A partial scene may
            // inherit a larger ceiling than the smallest preset fitting its FPS.
            const previous = frameRateSetting(data.value.frames?.[bank]);
            const rate = key==='ceiling'
                ? frameRateSetting({...previous,ceiling:value,fps:Math.min(Number(value),previous.fps||previous.lastFps)})
                : frameRateSetting({ ...previous, fps: value });
            next.frames = { ...next.frames, [bank]: { ...next.frames?.[bank], ...rate } };
            emit('change', next);
            return;
        }
        if (section === 'controls') {
            const patch = { [key]: subkey ? { [subkey]: value } : value };
            const previous = data.value.controls[bank];
            const edited: Record<string, any> = patchContinuousBank(previous, patch, bank, powerScheme.value);
            next.controls ??= structuredClone(next.schedule?.controls ?? (props.scene ? {} : data.value.controls));
            const target = next.controls[bank] ??= {};
            // Keep explicit OFF in scene patches as well as in the global bank.
            if (key === 'auto' && subkey === 'floatProtection') {
                const enabled = edited.auto.floatProtection === true;
                (target.auto ??= {}).floatProtection = enabled;
                // Global replay respects the schedule gate, unlike an independent scene.
                if (!props.scene && enabled) next.schedule = { ...next.schedule, configured: true, enabled: true };
            }
            else if (subkey) (target[key] ??= {})[subkey] = edited[key][subkey];
            else target[key] = edited[key];
            if (key === 'tdpCeiling') {
                target.tdp = edited.tdpCeiling;
                // patchContinuousBank already limits the split to the new ceiling.
                // Both endpoints are valid: 0 and the ceiling select a single interval.
                // Only rewrite a locally stored split. An inherited split is
                // bounded when resolving the bank and must keep following global.
                if (typeof target.auto?.coreSplit === 'number' && edited.auto.coreSplit !== previous.auto.coreSplit)
                    target.auto.coreSplit = edited.auto.coreSplit;
            }
            if (previous.tdpValid === false && edited.tdpValid !== false) delete target.tdpValid;
            if (previous.cpuValid === false && edited.cpuValid !== false) {
                delete target.cpuValid;
                target.mode = edited.mode;
                if (edited.mode === 'auto') (target.auto ??= {}).bias = edited.auto.bias;
                else if (edited.manual.unlimited) (target.manual ??= {}).unlimited = true;
                else (target.manual ??= {}).frequencyMHz = edited.manual.frequencyMHz;
            }
            emit('change', next);
            return;
        }
        if (section === 'powerSchemes') next.powerSchemes ??= { ...(bootPowerSchemeIntent(next) ?? (props.scene ? {} : data.value.powerSchemes)) };
    }

    let target = next;
    const parts = path.split('.');
    for (const key of parts.slice(0, -1))
        target = target[key] && typeof target[key] === 'object' && !Array.isArray(target[key]) ? target[key] : (target[key] = {});
    target[parts[parts.length - 1]] = value;
    if (props.module === 'gyro') {
        const before = data.value.motion || {}, motion = next.motion;
        if (path === 'motion.preset' && isGyroPresetKey(value)) {
            next.motion = { ...motion, ...gyroPresetSwitchPatch(value, cloneBootValue(before)) };
        } else {
            if (path === 'motion.motionMode') {
                motion.motionMode = value === 'suppress' ? 'on' : value;
                if (value === 'on') motion.motionTrigger = null;
                else if (!motion.motionTrigger) motion.motionTrigger = 'LT';
            }
            if (path !== 'motion.enabled' && path !== 'motion.virtualPadLink' && isGyroPresetKey(motion.preset))
                motion.presets = { ...motion.presets, [motion.preset]: gyroParams(motion) };
        }
        if (isSteamControlledGyro(next.motion)) Object.assign(next.motion, gyroMotionParamsForPreset('steam', { steam: next.motion }));
    }
    if (props.module === 'gyro' && ((path === 'motion.enabled' && value === true) || (path === 'motion.preset' && isGyroPresetKey(value)))) {
        next.motion.enabled = true;
        next.motion.outputMode = 'virtual-stick';
        next.motion.unit = 'deg/s';
    }

    emit('change', next);
}
// An unconfirmed launch choice must not look like a saved OFF switch.
const launchChoices = computed(() => [
    { value: 'unset', label: '未设置（开机跳过）' },
    { value: 'on', label: '启用' },
    { value: 'off', label: '停用' },
]);
function selectLaunch(value: string | number) {
    if (value === 'unset' || value === 'on' || value === 'off')
        set('enabled', value === 'unset' ? null : value === 'on');
}
const fields = computed<Field[]>(() => {
    if (props.module === 'charge')
        return [t('随模式设置充电上限', 'enabled'), s('充电上限', 'limit', options([...new Set([...Array.from({ length: 11 }, (_, i) => 50 + 5 * i), ...(props.support.charge?.choices || [])])]).map(item => ({ ...item, label: item.label + '%' })))];
    if (props.module === 'wireless') {
        const states = [{value:'keep',label:'保持当前'}, {value:'on',label:'开启'}, {value:'off',label:'关闭'}];
        return [s('Wi-Fi','wifi',states), s('蓝牙','bluetooth',states)];
    }
    if (props.module === 'output')
        return [s('开机音量','volumeMode',[{value:'keep',label:'保持当前'},{value:'set',label:'指定音量'}]),
            { ...r('音量','volume',0,100,1,'%'), disabled: data.value.volume == null }];
    if (props.module === 'gyro') {
        const steering = data.value.motion?.motionInput === 'joystick-steering';
        const triggers = [{ value: '', label: '未设置' }, ...options(['LT', 'RT', 'LB', 'RB'])];
        const common = [t('开启陀螺仪', 'motion.enabled'), t('虚拟手柄联动', 'motion.virtualPadLink'),
            s('使用预设', 'motion.preset', [{ value: 'fps', label: 'FPS 射击' }, { value: 'racing', label: '赛车' }, { value: 'custom', label: '自定义' }, { value: 'steam', label: 'Steam' }])];
        if (isSteamControlledGyro(data.value.motion)) return common;
        return [...common,
            s('输入方式', 'motion.motionInput', [{ value: 'local-space', label: '本地空间' }, { value: 'joystick-steering', label: '方向盘倾斜' }, { value: 'player-space', label: '玩家空间' }, { value: 'world-space', label: '世界空间' }]),
            s('触发方式', 'motion.motionMode', [{ value: 'on', label: '常开' }, { value: 'off', label: '按住触发' }, { value: 'suppress', label: '按住抑制' }, { value: 'toggle', label: '切换' }]),
            { ...s('触发键', 'motion.motionTrigger', triggers.filter(item => item.value !== '')), disabled: gyroUiMode(data.value.motion) === 'on' },
            s('输出到', 'motion.outputStick', [{ value: 'left', label: '左摇杆' }, { value: 'right', label: '右摇杆' }]),
            s('输出轴', 'motion.outputAxis', [{ value: 'xy', label: '水平 + 垂直' }, { value: 'x', label: '仅水平' }]),
            ...(steering ? [s('转向轴', 'motion.steeringAxis', [{ value: 'roll', label: '默认 (Z,X)' }, { value: 'yaw', label: '横轴 (-Y,X)' }, { value: 'auto', label: '竖轴（按传感器）' }]),
                r('最大倾角', 'motion.steeringMaxAngle', 10, 80, 1, '°'), r('转向曲线', 'motion.steeringPower', .2, 5, .1), r('倾斜死区', 'motion.steeringDeadzone', 0, 5, .1, '°')]
                : [r('水平灵敏度', 'motion.motionSensitivityX', .1, 3, .1, '×'), r('垂直灵敏度', 'motion.motionSensitivityY', .1, 3, .1, '×'),
                    s('变速触发键', 'motion.aimingSightsTrigger', triggers), r('变速倍率', 'motion.aimingSightsMultiplier', 0, 2, .1, '×'),
                    s('速度模式', 'motion.velocityMode', [{ value: 'default', label: '线性' }, { value: 'velocity', label: '加速度' }]),
                    r('加速度倍率', 'motion.velocityScale', .1, 5, .1, '×'), r('陀螺仪权重', 'motion.gyroWeight', 1, 3, .1, '×')])];
    }
    if (props.module === 'steamAppearance')
        return STEAM_APPEARANCE_THEMES.map(item => t(item.label, 'states.' + item.name));
    if (props.module === 'steamWallpaper')
        return [t('播放动态壁纸', 'enabled'), t('后台下载', 'download'), r('下载 CPU 暂停阈值', 'cpuThreshold', 5, 90, 5, '%')];
    if (props.module === 'steamDecky')
        return [t('启用 Decky', 'enabled')];
    if (props.module === 'display') {
        const hz = bootRefreshRate(data.value.hz);
        const rates = new Set(['60', '90', '120', '144']);
        if (hz != null) rates.add(String(hz));
        return [r(data.value.brightness == null ? '目标亮度（当前未读取）' : '屏幕亮度', 'brightness', 10, 100, 5, '%'),
            s('分辨率', 'resolution', [{ value: 'native', label: '保持当前分辨率' }, ...options([...new Set([data.value.resolution, '1280x720', '1280x800', '1920x1080'].filter(value => value && value !== 'native'))])]),
            s('刷新率', 'hz', [{ value: 'native', label: props.scene ? '沿用全局基准刷新率' : '保持当前刷新率' }, ...options([...rates])])];
    }
    if (props.module === 'background')
        return [s('界面配色', 'ui.theme', [{ value: 'blue-black', label: '蓝黑' }, { value: 'red-black', label: '红黑' }, { value: 'cyberpunk', label: '黄黑' }]), r('面板透明度', 'ui.backgroundOpacity', .2, 1, .01, '×'), t('YMCC 动态壁纸', 'ui.dynamicBackgroundEnabled')];
    return [];
});
const touchPersona = computed(() => screenTouchpadProfile(props.persona));
const touchConfig = computed(() => cloneBootValue((data.value.profiles || {})[touchPersona.value] || screenTouchpadDefaults(touchPersona.value)) as ScreenTouchpadConfig);
function updateTouch(config: ScreenTouchpadConfig) {
    if (props.disabled) return;
    emit('change', { ...data.value, profiles: { ...data.value.profiles, [touchPersona.value]: cloneBootValue(config) } });
}
const fieldsRoot = ref<HTMLElement | null>(null);
// The preview contains inherited values. Absence here means "follow global".
const sliderDrafts = new Map<HTMLInputElement, BootConfig | undefined>();
let activeSlider: HTMLInputElement | null = null;
function beginSliderDraft(event: Event) {
    const input = event.target;
    // Screen touchpad fields own their drafts and commit only a single field.
    if (props.module === 'touch' || props.disabled || !(input instanceof HTMLInputElement) || input.type !== 'range') return;
    if (!sliderDrafts.has(input)) sliderDrafts.set(input, props.storedValue === undefined ? undefined : cloneBootValue(props.storedValue));
    activeSlider = input;
    input.dataset.bootSliderEditing = 'true';
}
function finishSliderDraft(event: Event, cancel = false) {
    const input = event.target instanceof HTMLInputElement ? event.target : activeSlider;
    if (!input || !sliderDrafts.has(input)) return;
    const before = sliderDrafts.get(input);
    sliderDrafts.delete(input);
    delete input.dataset.bootSliderEditing;
    if (input === activeSlider) activeSlider = null;
    // Restore all changes made by this field, including TDP's dependent clamps.
    if (cancel && !props.disabled) emit('rollback', before);
}
onBeforeUnmount(() => {
    if (activeSlider) {
        delete activeSlider.dataset.bootSliderEditing;
        window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel: fieldsRoot.value, input: activeSlider } }));
    }
    sliderDrafts.clear(); activeSlider = null;
});

</script>
<template>
 <div ref="fieldsRoot" class="boot-mode-fields" data-gp-slider-draft @gp:slider-edit-start="beginSliderDraft" @gp:slider-edit-end="finishSliderDraft($event)" @gp:slider-edit-cancel="finishSliderDraft($event,true)">
 <div v-if="module==='performance'" class="boot-power-side"><button v-for="item in ['ac','dc'] as const" :key="item" :aria-pressed="powerSide===item" :disabled="disabled" data-key-feedback-own-cue @click="feedbackOnChange($event, 'InnerTabs', item, () => powerSide, () => { powerSide = item; })">{{item==='ac'?'交流电 AC':'电池 DC'}}</button></div>
 <BootPerformanceSettings v-if="module==='performance'" :data="data" :disabled="disabled" :support="support" :bank="side" @set="set"/>
 <BootMonitorSettings v-else-if="module==='monitor'" :value="value" :disabled="disabled" :scene="scene" @change="emit('change',$event)"/>
 <BootInputSettings v-else-if="module==='input'" :settings="value" :disabled="disabled" :scene="scene" :physical-deck="!!physicalDeck" @write="emit('change', $event)"/>
 <ScreenTouchpadsSettings v-else-if="module==='touch'" :key="touchPersona" :persona="touchPersona" :preset-config="touchConfig" :disabled="disabled" :steam-deck-enabled="persona==='steamdeck'" :ps5-enabled="persona==='dualsense-edge'" @preset-update="updateTouch"/>
 <div v-else class="boot-fields" :class="{'theme-fields':module==='steamAppearance','motion-fields':module==='gyro'}">
  <template v-for="field in fields" :key="field.path">
  <div class="boot-field" :data-field="module+'.'+field.path">
   <label v-if="field.path==='enabled' && module==='steamDecky'">
    <span>Decky 开机操作</span>
    <Dropdown aria-label="Decky 开机操作" :options="launchChoices"
      :model-value="data.enabled===true?'on':data.enabled===false?'off':'unset'"
      :disabled="disabled||field.disabled" @update:model-value="selectLaunch"/>
   </label>
   <Toggle v-else-if="field.type==='toggle'" :model-value="get(field.path)===true" :label="field.label" :disabled="disabled||field.disabled" @update:model-value="set(field.path,$event)"/>
   <Slider v-else-if="field.type==='range'" :model-value="typeof get(field.path)==='number'?get(field.path):field.min" :value-text="module==='output' && data.volume==null?'—':undefined" :label="field.label" :min="field.min" :max="field.max" :step="field.step" :unit="field.unit" :disabled="disabled||field.disabled" @update:model-value="set(field.path,$event)"/>
   <label v-else><span>{{field.label}}</span><Dropdown :model-value="get(field.path)??''" :placeholder="field.path==='hz' && bootRefreshRate(data.hz)===undefined ? '刷新率无效，请重选' : undefined" :options="field.options||[]" :aria-label="field.label" :disabled="disabled||field.disabled" @update:model-value="set(field.path,$event)"/></label>
  </div>
  </template>
 </div>
 <p v-if="module==='gyro'&&isSteamControlledGyro(data.motion)" class="boot-field-note">触发与输出交由 Steam 设置，本地映射已关闭。</p>
 <p v-if="module==='display'&&data.brightness==null" class="boot-field-note">当前亮度尚未读取；调整目标值后才会写入草稿。</p>
 </div>
</template>
<style scoped>
.boot-power-schemes{grid-column:1/-1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}.boot-power-schemes button{white-space:nowrap;min-width:0;min-height:35px;padding:7px 4px;border:1px solid var(--border);border-radius:6px;background:var(--bg-input);color:var(--text);font:inherit;font-size:14px;cursor:pointer}.boot-power-schemes button[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 28%,var(--bg-input));border-color:var(--accent)}.boot-power-schemes button:disabled{opacity:.5;cursor:default}
.boot-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 18px;align-items:start}.boot-field{min-width:0}.boot-field>label{display:grid;gap:6px;color:var(--text-dim);font-size:14px}.boot-field :deep(.slider-label){font-size:14px}.boot-power-side{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:14px}.boot-power-side button,.boot-action{min-height:35px;padding:7px 11px;border:1px solid var(--border);border-radius:6px;background:var(--bg-input);color:var(--text);font:inherit;font-size:14px;cursor:pointer}.boot-power-side button[aria-pressed=true],.primary{background:color-mix(in srgb,var(--accent) 28%,var(--bg-input));border-color:var(--accent)}.boot-app-list{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0}.boot-action:disabled,.boot-power-side button:disabled{opacity:.5;cursor:default}
.boot-field :deep(.dd-trigger),.boot-field :deep(.toggle-label),.boot-field :deep(.slider-label),.boot-field :deep(.slider-val){font-size:14px}.boot-field-note{font-size:14px;line-height:1.5;color:var(--text-dim)}:deep(.screen-touchpads-bubble){font-size:14px}:deep(.screen-touchpads-bubble label),:deep(.screen-touchpads-bubble .slider-label),:deep(.screen-touchpads-bubble .dd-trigger){font-size:14px}
:deep(.touchpad-master-copy span),:deep(.screen-touchpad-status),:deep(.screen-touchpad-sliders .slider-val){font-size:14px}
.boot-fields.theme-fields{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 13px}
.theme-fields :deep(.toggle-row){min-height:35px;padding:3px 0}
.motion-fields{gap:9px 22px;align-items:center}
.motion-fields .boot-field>label{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:9px}
.motion-fields .boot-field :deep(.dd){min-width:0;width:100%}
.motion-fields :deep(.toggle-row){padding-block:5px}
@media(max-height:750px){.motion-fields{row-gap:7px}.theme-fields :deep(.toggle-label){font-size:13px}}
</style>
