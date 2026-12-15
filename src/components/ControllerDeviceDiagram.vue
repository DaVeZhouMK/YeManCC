<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type CSSProperties } from 'vue';
import { CONTROLLER_DIAGRAMS, controllerDiagramPersona, diagramAxis, diagramControlState, diagramOemKey, type DiagramControl } from '@/bridge/controllerDeviceDiagram';
import ControllerVectorArtwork from '@/components/ControllerVectorArtwork';
import { controllerOemDisplayCatalog } from '@/bridge/controllerOemPresentation';
import { OEM_EMPTY_SNAPSHOT, type OemKeysSnapshot } from '@/bridge/controllerShortcutRules';

const props = withDefaults(defineProps<{
  persona?: string;
  imageSrc?: string;
  revision?: number;
  buttons?: readonly boolean[];
  axes?: readonly number[];
  mappedButtons?: readonly number[];
  pressedOemKeys?: readonly string[];
  mappedOemKeys?: readonly string[];
  oemKeys?: OemKeysSnapshot;
  interactive?: boolean;
}>(), { persona: 'steamdeck', revision: 0, buttons: () => [], axes: () => [], mappedButtons: () => [], pressedOemKeys: () => [], mappedOemKeys: () => [], oemKeys: () => OEM_EMPTY_SNAPSHOT, interactive: false });
const emit = defineEmits<{
  (event: 'image-error'): void;
  (event: 'simulate', value: { code: string; buttonIndex?: number; pressed: boolean; axes: readonly number[] }): void;
}>();
const persona = computed(() => controllerDiagramPersona(props.persona));
const diagramLabels = { ps5: 'PS5', steamdeck: 'Steam Deck', xbox: 'Xbox', 'legion-go-s': 'Legion Go S' };
const model = computed(() => CONTROLLER_DIAGRAMS[persona.value]);
const displayOemKeys = computed(() => controllerOemDisplayCatalog(persona.value, props.oemKeys));
const held = ref(new Set<string>());
const localAxes = ref([0, 0, 0, 0]);
const dragging = reactive(new Map<number, { control: DiagramControl; element: HTMLElement }>());
const pulseTimers = new Set<ReturnType<typeof setTimeout>>();

// Axis samples must not rewrite every fixed hit target's style and event props.
const controlStyles = computed(() => new Map(model.value.controls.map(control => {
  const [x, y, width, height] = control.box;
  return [control, { left: `${x / model.value.width * 100}%`, top: `${y / model.value.height * 100}%`, width: `${width / model.value.width * 100}%`, height: `${height / model.value.height * 100}%`, clipPath: control.hitClip } as CSSProperties];
})));
const controlStates = computed(() => new Map(model.value.controls.map(control => {
  const real = diagramControlState(control, props.buttons, props.mappedButtons, props.pressedOemKeys, props.mappedOemKeys, displayOemKeys.value);
  const live = real.live || (real.available && held.value.has(control.code));
  const memo = [model.value, displayOemKeys.value, props.interactive, live, real.mapped, real.available];
  return [control, { ...real, live, memo }];
})));
function style(control: DiagramControl): CSSProperties { return controlStyles.value.get(control)!; }
function state(control: DiagramControl) { return controlStates.value.get(control)!; }
function label(control: DiagramControl): string {
  const key = diagramOemKey(control, displayOemKeys.value);
  const name = control.backIndex != null && persona.value === 'steamdeck' ? control.code
    : control.backIndex != null ? `背部按键 ${control.backIndex}${key ? ` · ${key.label}` : ''}` : control.label;
  return !state(control).available ? `${name}，${key ? '输入采集暂不可用' : '未识别'}` : name;
}
function moved(control: DiagramControl): boolean {
  if (control.stick == null) return false;
  const index = control.stick * 2;
  const axes = presentationAxes.value;
  return Math.hypot(axes[index], axes[index + 1]) > .002;
}
function controlMemo(control: DiagramControl) {
  const { memo } = state(control);
  return control.stick == null ? memo : [...memo, moved(control)];
}
const artworkControls = computed(() => {
  const active = new Set<string>(), live = new Set<string>(), available = new Set<string>();
  for (const [control, value] of controlStates.value) {
    if (value.mapped || value.live) active.add(control.code);
    if (value.live) live.add(control.code);
    if (value.available) available.add(control.code);
  }
  return { active, live, available };
});
const draggedSticks = computed(() => {
  let mask = 0;
  for (const { control } of dragging.values()) {
    if (control.stick != null) mask |= 1 << control.stick;
  }
  return mask;
});
const presentationAxes = computed(() => {
  const left = draggedSticks.value & 1 ? localAxes.value : props.axes;
  const right = draggedSticks.value & 2 ? localAxes.value : props.axes;
  return [diagramAxis(left[0]), diagramAxis(left[1]), diagramAxis(right[2]), diagramAxis(right[3])];
});
function setHeld(control: DiagramControl, pressed: boolean) {
  if (pressed && (!props.interactive || !state(control).available)) return;
  const next = new Set(held.value);
  if (pressed) next.add(control.code); else next.delete(control.code);
  held.value = next;
  emit('simulate', { code: control.code, buttonIndex: control.buttonIndex, pressed, axes: [...localAxes.value] });
}
function moveStick(control: DiagramControl, event: PointerEvent, element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  let x = (event.clientX - rect.left - rect.width / 2) / (rect.width / 2);
  let y = -(event.clientY - rect.top - rect.height / 2) / (rect.height / 2);
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  const next = [...localAxes.value]; const start = control.stick! * 2;
  next[start] = diagramAxis(x); next[start + 1] = diagramAxis(y); localAxes.value = next;
  emit('simulate', { code: control.code, buttonIndex: control.buttonIndex, pressed: false, axes: [...next] });
}
function pointerDown(control: DiagramControl, event: PointerEvent) {
  if (!props.interactive || !state(control).available || event.button !== 0) return;
  event.preventDefault();
  const element = event.currentTarget as HTMLElement;
  element.setPointerCapture(event.pointerId);
  dragging.set(event.pointerId, { control, element });
  if (control.stick != null) moveStick(control, event, element); else setHeld(control, true);
}
function pointerMove(event: PointerEvent) {
  const item = dragging.get(event.pointerId);
  if (item?.control.stick != null) moveStick(item.control, event, item.element);
}
function pointerEnd(event: PointerEvent) {
  const item = dragging.get(event.pointerId); if (!item) return;
  dragging.delete(event.pointerId);
  if (item.control.stick != null) {
    const next = [...localAxes.value], start = item.control.stick * 2;
    next[start] = 0; next[start + 1] = 0; localAxes.value = next;
    emit('simulate', { code: item.control.code, buttonIndex: item.control.buttonIndex, pressed: false, axes: [...next] });
  } else setHeld(item.control, false);
}
function pulse(control: DiagramControl) {
  if (!props.interactive || control.stick == null) return;
  setHeld(control, true);
  const timer = setTimeout(() => { setHeld(control, false); pulseTimers.delete(timer); }, 180);
  pulseTimers.add(timer);
}
function resetSimulation() {
  for (const timer of pulseTimers) clearTimeout(timer);
  pulseTimers.clear();
  dragging.clear(); held.value = new Set(); localAxes.value = [0, 0, 0, 0];
}
watch(() => [props.persona, props.interactive, props.oemKeys], resetSimulation);
onMounted(() => window.addEventListener('blur', resetSimulation));
onBeforeUnmount(() => {
  window.removeEventListener('blur', resetSimulation);
  for (const timer of pulseTimers) clearTimeout(timer);
  pulseTimers.clear(); resetSimulation();
});
</script>

<template>
  <figure class="device-diagram" :style="{ '--device-ratio': String(model.width / model.height) }" :data-diagram-persona="persona" :aria-label="`${diagramLabels[persona]} 按键与摇杆输入镜像`">
    <ControllerVectorArtwork :key="`${persona}-${revision}`" :model="model" :active="artworkControls.active" :live="artworkControls.live" :available="artworkControls.available" :axes="presentationAxes" />
    <button v-for="control in model.controls" :key="`${persona}-${control.code}`" v-memo="controlMemo(control)" class="device-key" :class="{ live: state(control).live, mapped: state(control).mapped, unavailable: !state(control).available, stick: control.stick != null, displaced: moved(control) }"
      type="button" data-gp-ignore :data-control="control.code" :data-back-index="control.backIndex" :data-oem-key="diagramOemKey(control, displayOemKeys)?.keyId" :data-button-index="control.buttonIndex" :data-axis-index="control.stick != null ? control.stick * 2 : undefined" :style="style(control)" :disabled="!interactive || !state(control).available" :aria-label="control.stick != null ? `${label(control)}；拖动方向，双击按下` : label(control)" :aria-pressed="state(control).live" :data-tooltip="label(control)"
      @pointerdown="pointerDown(control, $event)" @pointermove="pointerMove" @pointerup="pointerEnd" @pointercancel="pointerEnd" @lostpointercapture="pointerEnd" @dblclick="pulse(control)"
      @keydown.space.prevent="setHeld(control, true)" @keyup.space.prevent="setHeld(control, false)" @keydown.enter.prevent="setHeld(control, true)" @keyup.enter.prevent="setHeld(control, false)">
    </button>
  </figure>
</template>

<style scoped>
.device-diagram{position:relative;display:block;width:100%;margin:0;color:#d1d6dc;overflow:visible;user-select:none}
.device-diagram :deep(.device-base){position:relative;display:block;width:100%;height:auto;max-width:100%;overflow:visible;pointer-events:none;filter:none}
.device-key{position:absolute;margin:0;padding:0;min-width:0;min-height:0;border:0;border-radius:0;background:transparent;opacity:1;touch-action:none;cursor:var(--cursor-interaction,pointer);appearance:none;-webkit-appearance:none}
.device-key:disabled{opacity:1;cursor:default}
.device-key.stick{cursor:grab}.device-key.stick:active{cursor:grabbing}
/* Opacity on a separate SVG root can be composited without repainting all paths. */
.device-diagram :deep(.device-blink-layer){position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;opacity:.25}
.device-diagram :deep(.device-blink-layer.blinking){animation:controller-mapped-fill .85s ease-in-out infinite;will-change:opacity}
@keyframes controller-mapped-fill{0%,100%{opacity:1}50%{opacity:.25}}
@media(prefers-reduced-motion:reduce){.device-diagram :deep(.device-blink-layer.blinking){animation:none}}
</style>
