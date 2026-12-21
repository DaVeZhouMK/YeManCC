<script setup lang="ts">
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isGamepadFocusCandidate } from '@/gamepad/controlScope';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { videoPreviewBackgroundHoldKey } from '@/bridge/backgroundPolicy';
import { dragBackgroundPosition, normalizeBackgroundPosition, type BackgroundPosition } from '@/bridge/backgroundPosition';

import { panAllowed } from '@/bridge/wallpaperModes';
import { powerSourceMode } from '@/bridge/powerSource';
const props = defineProps<{ caption?:string; seconds?:number; pauseVideo?:boolean; opacity: number; theme: string; mediaUrl?: string; mediaKind?: string; position?: BackgroundPosition; savedPosition?: BackgroundPosition; saving?: boolean }>();
const emit = defineEmits<{ 'update:position': [value: BackgroundPosition]; change: [value: BackgroundPosition, accepted?: () => void]; 'cancel-edit': [baseline: BackgroundPosition] }>();
const entry = ref<HTMLButtonElement | null>(null), editing = ref(false), editDraft = ref<BackgroundPosition | null>(null);
const centerButton = ref<HTMLButtonElement | null>(null);
type PositionDraft = { kind: 'pointer' | 'keyboard' | 'controller'; origin: BackgroundPosition; scope: string; power: KeyFeedbackScope | null; touched: boolean; keys?: Set<string> };
let draft: PositionDraft | undefined;
let editRevision = 0;
let stopEditPower: (() => void) | undefined;
const root = ref<HTMLElement | null>(null), video = ref<HTMLVideoElement | null>(null), image = ref<HTMLImageElement | null>(null);
const onScreen = ref(false), active = ref(true), uiVisible = ref(isUiVisible()), mediaError = ref(false), dragging = ref(false);
const reduced = window.matchMedia('(prefers-reduced-motion:reduce)'), reduceMotion = ref(reduced.matches);
const position = computed(() => normalizeBackgroundPosition(editDraft.value || props.position));
const hasMedia = computed(() => Boolean(props.mediaUrl) && !mediaError.value);
const running = computed(() => active.value && onScreen.value && uiVisible.value && !reduceMotion.value &&
  (props.mediaKind !== 'video' || !props.pauseVideo || powerSourceMode.value==='ac'));
const expanded=ref(false);
const expandButton = ref<HTMLButtonElement | null>(null);
function exitExpanded(event:Event) {
  if (!expanded.value || (event instanceof KeyboardEvent && event.key!=='Escape'))return;
  event.preventDefault();event.stopImmediatePropagation();expanded.value=false;
}
watch(expanded, (value,_,cleanup)=>{
  // Moving the preview between Teleport hosts blurs its buttons in Chromium.
  const from = document.activeElement;
  if (from instanceof HTMLElement && root.value?.contains(from) && from.classList.contains('focused')) {
    void nextTick(() => {
      const target = expandButton.value;
      if (target && active.value && uiVisible.value && expanded.value === value &&
          (document.activeElement === document.body || document.activeElement === from) &&
          isGamepadFocusCandidate(target) && gamepadTargetInCurrentLayer(target)) focusGamepadElement(target);
    });
  }
  if (!value)return;
  window.addEventListener('keydown',exitExpanded,true);
  window.addEventListener('ipc:gamepad-back',exitExpanded,true);
  cleanup(()=>{window.removeEventListener('keydown',exitExpanded,true);window.removeEventListener('ipc:gamepad-back',exitExpanded,true)});
});
const mediaStyle = computed(() => ({
  opacity: String(Number.isFinite(props.opacity) ? Math.min(1, Math.max(.2, props.opacity)) : 1),
  animationDuration: props.seconds ? props.seconds+'s' : undefined,
  animationTimingFunction: props.seconds ? 'steps('+props.seconds*16+',end)' : undefined,
  animationPlayState: running.value && panAllowed.value && !editing.value && !dragging.value ? 'running' : 'paused',
  objectPosition: `${position.value.x}% ${position.value.y}%`,
}));
const centered = computed(() => position.value.x === 50 && position.value.y === 50);
let intersection: IntersectionObserver | undefined, stopVisibility: (() => void) | undefined;
let drag: { id: number; x: number; y: number; origin: BackgroundPosition; viewport: { width: number; height: number }; media: { width: number; height: number } } | null = null;
const deltaFrom = (origin: BackgroundPosition, value: BackgroundPosition) => value.x - origin.x || value.y - origin.y;
const holdBackground = inject(videoPreviewBackgroundHoldKey, null);
let releaseBackground: (() => void) | undefined;
function previewPlaying(event: Event) {
  const element = video.value;
  if (element && event.target === element && running.value && hasMedia.value && !element.paused && !releaseBackground) {
    releaseBackground = holdBackground?.();
  }
}
function releasePreviewHold() {
  releaseBackground?.();
  releaseBackground = undefined;
}
function previewStopped(event: Event) {
  const element = video.value;
  if (element && event.target === element && (element.paused || element.ended)) releasePreviewHold();
}
function previewError(event: Event) {
  if (event.target !== video.value) return;
  releasePreviewHold();
  mediaError.value = true;
}
function playback() {
  const element = video.value;
  if (!element) return;
  if (running.value && hasMedia.value) void element.play().catch(() => {});
  else element.pause();
}
function motionChanged() { reduceMotion.value = reduced.matches; }
function update(value: BackgroundPosition) { emit('update:position', normalizeBackgroundPosition(value)); }
function ownsPosition(target: HTMLElement | null): target is HTMLElement {
  return !!target && active.value && uiVisible.value && onScreen.value && hasMedia.value &&
    isGamepadFocusCandidate(target) && gamepadTargetInCurrentLayer(target);
}
function beginDraft(kind: PositionDraft['kind'], target: HTMLElement | null, power: KeyFeedbackScope | null): boolean {
  const scope = sharedPowerOperationKey(getSharedPowerLifecycle());
  if (draft || props.saving || !scope || !ownsPosition(target)) return false;
  const owner = draft = { kind, origin: { ...(props.savedPosition ?? position.value) }, scope, power, touched: false };
  ++editRevision;
  editDraft.value = { ...owner.origin };
  editing.value = kind === 'controller';
  const stop = onSharedPowerLifecycle(state => {
    if (sharedPowerOperationKey(state) !== scope) finishDraft();
  }, { observeNotificationSequence: true, observeSuspendSerial: true });
  if (draft === owner) stopEditPower = stop;
  else stop();
  return draft === owner;
}
function draftIsCurrent(target: HTMLElement | null): boolean {
  return !!draft && draft.scope === sharedPowerOperationKey(getSharedPowerLifecycle()) && !props.saving &&
    (!props.savedPosition || !deltaFrom(draft.origin, props.savedPosition)) && ownsPosition(target);
}
function preview(value: BackgroundPosition) {
  if (!draft || !deltaFrom(position.value, value)) return;
  draft.touched = true;
  editDraft.value = value;
  update(value);
}
function finishDraft(target?: HTMLElement | null, cue?: 'DefaultOk' | 'slider', power = draft?.power) {
  const owner = draft;
  if (!owner) return;
  const value = position.value, delta = deltaFrom(owner.origin, value);
  const commit = !!(target && cue && delta && draftIsCurrent(target));
  const accepted = commit ? positionConfirmation(target ?? null, power ?? null, cue === 'DefaultOk' ? cue : delta > 0 ? 'SliderUp' : 'SliderDown') : undefined;
  const pointer = drag;
  draft = undefined;
  drag = null; dragging.value = false; editing.value = false; editDraft.value = null;
  stopEditPower?.(); stopEditPower = undefined;
  if (pointer && root.value?.hasPointerCapture(pointer.id)) root.value.releasePointerCapture(pointer.id);
  if (commit) emit('change', value, accepted);
  else if (owner.touched) emit('cancel-edit', owner.origin);
}
function startDrag(event: PointerEvent) {
  if (drag || props.saving || !event.isPrimary || !hasMedia.value || event.button !== 0 || !root.value || (event.target as HTMLElement).closest('button')) return;
  const rect = root.value.getBoundingClientRect();
  const media = video.value ? { width: video.value.videoWidth, height: video.value.videoHeight }
    : { width: image.value?.naturalWidth || 0, height: image.value?.naturalHeight || 0 };
  if (!media.width || !media.height) return;
  finishDraft();
  if (!beginDraft('pointer', root.value, captureKeyFeedbackActivationPower(event))) return;
  event.preventDefault();
  root.value.focus({ preventScroll: true });
  if (!draftIsCurrent(root.value)) { finishDraft(); return; }
  root.value.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: { ...position.value }, viewport: rect, media };
  dragging.value = true;
}
function moveDrag(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return;
  preview(dragBackgroundPosition(drag.origin, event.clientX - drag.x, event.clientY - drag.y, drag.viewport, drag.media));
}
function endDrag(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return;
  moveDrag(event);
  finishDraft(root.value, 'slider', event.isTrusted ? draft?.power : null);
}
function cancelDrag(event: PointerEvent) { if (drag?.id === event.pointerId) finishDraft(); }
const positionKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'];
function keydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  if (event.key === 'Escape' && draft) { event.preventDefault(); event.stopPropagation(); finishDraft(); return; }
  if (!hasMedia.value || drag || !positionKeys.includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  const power = captureKeyFeedbackActivationPower(event);
  if (!draft && (event.repeat || !beginDraft('keyboard', root.value, power))) return;
  if (!draftIsCurrent(root.value)) { finishDraft(); return; }
  if (draft?.kind === 'keyboard') {
    const keys = draft.keys ??= new Set();
    if (event.repeat && !keys.has(event.key)) return;
    keys.add(event.key);
  }
  const step = event.shiftKey ? 10 : 2;
  const next = normalizeBackgroundPosition(event.key === 'Home' ? { x: 50, y: 50 } : {
    x: position.value.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
    y: position.value.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0),
  });
  const delta = deltaFrom(position.value, next);
  preview(next);
  if (delta && editing.value) sendKeyFeedback(delta > 0 ? 'SliderUp' : 'SliderDown', entry.value, power);
}
function commitKeyboard(event: KeyboardEvent) {
  if (draft?.kind !== 'keyboard' || !draft.keys?.delete(event.key) || draft.keys.size) return;
  finishDraft(root.value, 'slider', event.isTrusted ? draft.power : null);
}
function positionConfirmation(target: HTMLElement | null, power: KeyFeedbackScope | null, cue: 'DefaultOk' | 'SliderUp' | 'SliderDown' = 'DefaultOk') {
  if (!target || !power || !gamepadTargetInCurrentLayer(target)) return;
  const revision = editRevision;
  let pending = true;
  return () => {
    if (!pending) return;
    pending = false;
    if (revision !== editRevision || !active.value || !uiVisible.value || !hasMedia.value ||
        !gamepadTargetInCurrentLayer(target) || !target.getClientRects().length || getComputedStyle(target).visibility !== 'visible') return;
    sendKeyFeedback(cue, target, power);
  };
}
function center(event: MouseEvent) {
  const target = event.currentTarget as HTMLElement;
  if (props.saving || !sharedPowerOperationKey(getSharedPowerLifecycle()) || !ownsPosition(target)) return;
  const origin = props.savedPosition ?? draft?.origin ?? position.value;
  finishDraft();
  const value = { x: 50, y: 50 };
  if (!deltaFrom(origin, value)) return;
  ++editRevision;
  const accepted = positionConfirmation(target, captureKeyFeedbackPopupActivation(event));
  update(value); emit('change', value, accepted);
}
function toggleEdit(event?: MouseEvent) {
  const target = entry.value;
  if (!ownsPosition(target)) { finishDraft(); return; }
  const power = event ? captureKeyFeedbackActivationPower(event) : captureKeyFeedbackGamepadPower();
  if (editing.value) { finishDraft(target, 'DefaultOk', power); return; }
  finishDraft();
  if (!beginDraft('controller', target, power)) return;
  focusGamepadElement(target);
  if (!draftIsCurrent(target)) { finishDraft(); return; }
  sendKeyFeedback('DefaultOk', target, power);
}
function pageCommand(event: Event) {
  const command = event as CustomEvent<{ action: string }>, action = command.detail?.action;
  if (command.defaultPrevented || !active.value || !uiVisible.value || !hasMedia.value || !root.value) return;
  const focused = document.activeElement;
  if (!editing.value && focused !== entry.value && focused !== centerButton.value) return;
  if (!entry.value || !gamepadTargetInCurrentLayer(entry.value)) { finishDraft(); return; }
  if (!editing.value) {
    if (action === 'confirm' && focused === entry.value) { command.preventDefault(); toggleEdit(); return; }
    const target = action === 'nav-down' && focused === entry.value ? centerButton.value :
      action === 'nav-up' && focused === centerButton.value ? entry.value : null;
    if (target && isGamepadFocusCandidate(target) && focusGamepadElement(target)) command.preventDefault();
    return;
  }
  if (!root.value.contains(document.activeElement) || !draftIsCurrent(entry.value)) { finishDraft(); return; }
  command.preventDefault();
  if (action === 'confirm') toggleEdit();
  else if (action === 'back') finishDraft();
  else if (['nav-left', 'nav-right', 'nav-up', 'nav-down'].includes(action)) {
    const previous = position.value;
    const next = normalizeBackgroundPosition({
      x: previous.x + (action === 'nav-left' ? -2 : action === 'nav-right' ? 2 : 0),
      y: previous.y + (action === 'nav-up' ? -2 : action === 'nav-down' ? 2 : 0),
    });
    const delta = next.x - previous.x || next.y - previous.y;
    if (!delta) return;
    preview(next);
    sendKeyFeedback(delta > 0 ? 'SliderUp' : 'SliderDown', entry.value, captureKeyFeedbackGamepadPower());
  }
}
function focusout(event: FocusEvent) { if (!root.value?.contains(event.relatedTarget as Node | null)) finishDraft(); }
function suspend() { finishDraft(); video.value?.pause(); releasePreviewHold(); }
watch(() => props.savedPosition, saved => { if (saved && draft && deltaFrom(draft.origin, saved)) finishDraft(); });
watch(hasMedia, value => { if (!value) suspend(); });
watch([onScreen, uiVisible], ([visible, presented]) => { if (!visible || !presented) finishDraft(); }, { flush: 'sync' });
watch(running, () => { if (!running.value) releasePreviewHold(); playback(); });
watch(() => [props.mediaUrl, props.mediaKind], async () => { ++editRevision; releasePreviewHold(); finishDraft(); mediaError.value = false; await nextTick(); playback(); });
onMounted(() => {
  intersection = new IntersectionObserver(entries => { onScreen.value = entries.some(entry => entry.isIntersecting); });
  if (root.value) intersection.observe(root.value);
  stopVisibility = onUiVisibilityChange(state => { uiVisible.value = state.visible; });
  reduced.addEventListener('change', motionChanged);
  window.addEventListener('gp:page-command', pageCommand);
});
onActivated(() => { active.value = true; playback(); });
onDeactivated(() => { active.value = false; suspend(); });
onBeforeUnmount(() => { active.value = false; suspend(); intersection?.disconnect(); stopVisibility?.(); reduced.removeEventListener('change', motionChanged); window.removeEventListener('gp:page-command', pageCommand); });
</script>

<template>
  <div class="background-effect-preview" :data-theme="theme">
    <Teleport to="body" :disabled="!expanded">
    <div ref="root" class="wallpaper-preview-frame" :data-gp-modal="expanded?true:undefined" :data-expanded="expanded" :class="{ 'is-running': running, 'is-draggable': hasMedia, 'is-dragging': dragging, 'is-editing': editing }"
      role="group" tabindex="-1" :aria-busy="saving || undefined" aria-label="动态预览，拖动调整壁纸位置" @focusout="focusout"
      @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag"
      @keydown="keydown" @keyup="commitKeyboard">
      <video v-if="hasMedia && mediaKind === 'video'" ref="video" class="wallpaper-preview-media" :src="mediaUrl" :style="mediaStyle"
        muted loop playsinline preload="metadata" disablepictureinpicture tabindex="-1" aria-hidden="true"
        @canplay="playback" @playing="previewPlaying" @pause="previewStopped" @ended="previewStopped" @error="previewError" />
      <img v-else-if="hasMedia" ref="image" class="wallpaper-preview-media" :class="{drift:seconds}" :src="mediaUrl" :style="mediaStyle" alt="" draggable="false" @error="mediaError = true" />
      <div v-else class="wallpaper-preview-ambient" :style="{ opacity: mediaStyle.opacity }" aria-hidden="true"><span /></div>
      <button ref="entry" type="button" class="wallpaper-preview-label" :disabled="!hasMedia" :aria-pressed="editing" aria-label="动态预览，按 A 调整壁纸位置" data-key-feedback-own-cue @click="toggleEdit">{{editing?'保存位置':caption||'动态预览'}}</button>
      <button ref="expandButton" type="button" class="expand-wall" :aria-label="expanded?'返回设置':'放大预览'" @pointerdown.stop @click="expanded=!expanded">
        <svg viewBox="0 0 24 24"><path :d="expanded?'M5 5L19 19M19 5L5 19':'M4 10V4H10 M14 4H20V10 M20 14V20H14 M10 20H4V14'"/></svg>
      </button>
      <span v-if="editing||mediaError" class="wallpaper-preview-hint">{{ editing ? '方向键 / 摇杆移动 · A 保存 · B 取消' : hasMedia ? '拖动调整位置 · A 手柄调整' : mediaError ? '壁纸暂不可用 · 动态效果' : '默认动态效果' }}</span>
    </div>
    </Teleport>
    <div v-if="editing" class="wallpaper-preview-position"><span>{{ hasMedia ? `位置 ${Math.round(position.x)}% · ${Math.round(position.y)}%` : '选择壁纸后可拖动调整位置' }}</span><button ref="centerButton" type="button" :disabled="!hasMedia || centered" data-key-feedback-own-cue @click="center">居中</button></div>
  </div>
</template>

<style scoped>
.background-effect-preview{width:100%;min-width:0}
.wallpaper-preview-frame{position:relative;isolation:isolate;overflow:hidden;width:100%;aspect-ratio:580/780;border:1px solid var(--console-line);border-radius:9px;background:#070d15;contain:paint;box-sizing:border-box;outline-offset:3px}
.wallpaper-preview-media,.wallpaper-preview-ambient{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;user-select:none}
.is-draggable{cursor:grab;touch-action:none}.is-dragging{cursor:grabbing}
.wallpaper-preview-label,.wallpaper-preview-hint{position:absolute;z-index:1;left:8px;right:8px;pointer-events:none;color:#f4f8ff;text-shadow:0 1px 3px #000;background:#08121bcc;border-radius:5px;padding:5px 7px;font-size:11px;line-height:1.5}
.wallpaper-preview-label{top:8px;right:auto;font-weight:600;border:1px solid #ffffff35;pointer-events:auto;cursor:pointer}.wallpaper-preview-label:disabled{cursor:default}.wallpaper-preview-label:focus-visible,.wallpaper-preview-label.focused{outline:2px solid var(--accent);outline-offset:2px}.is-editing{outline:2px solid var(--accent);outline-offset:2px}.wallpaper-preview-hint{bottom:8px;text-align:center}
.wallpaper-preview-position{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:7px;font-size:11px;line-height:1.5;color:var(--text-dim)}
.wallpaper-preview-position button{flex:none;min-height:28px;padding:3px 8px;border:1px solid var(--console-line);border-radius:6px;background:var(--console-surface);color:var(--text);font-size:12px}
.wallpaper-preview-position button:disabled{opacity:.45}
.wallpaper-preview-ambient{background:linear-gradient(145deg,#09182b,#142e43 50%,#18172f)}
.wallpaper-preview-ambient span{position:absolute;inset:-20%;background:radial-gradient(ellipse at 28% 32%,#4189a58c,transparent 52%),radial-gradient(ellipse at 72% 68%,#926cbc80,transparent 50%);animation:wallpaper-preview-drift 12s ease-in-out infinite alternate;animation-play-state:paused;will-change:transform}
.is-running .wallpaper-preview-ambient span{animation-play-state:running}
@keyframes wallpaper-preview-drift{from{transform:translate(-4%,-3%) rotate(-6deg)}to{transform:translate(4%,3%) rotate(6deg)}}
@media(prefers-reduced-motion:reduce){.wallpaper-preview-ambient span{animation:none;will-change:auto}}
 .background-effect-preview .wallpaper-preview-frame{aspect-ratio:1.19;height:auto;max-height:none}
.wallpaper-preview-frame[data-expanded=true]{position:fixed;inset:0;width:100%;height:100%;aspect-ratio:auto;z-index:50000}
.wallpaper-preview-frame .wallpaper-preview-label{top:auto;bottom:9px;max-width:80%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#081625b0;color:white;font-size:15px}
.wallpaper-preview-frame.is-editing .wallpaper-preview-label{bottom:44px}
.expand-wall{position:absolute;right:10px;top:10px;width:34px;height:34px;background:#0b172883;border:0;border-radius:8px;cursor:pointer;color:white}
.expand-wall svg{width:22px;fill:none;stroke:currentColor;stroke-width:1.8}
@media(prefers-reduced-motion:no-preference){
.wallpaper-preview-frame img.drift{width:160%;height:160%;max-width:none;animation-name:wall-glide;animation-direction:alternate;animation-iteration-count:infinite}
}
@keyframes wall-glide{from{transform:translate3d(0,-37.5%,0)}to{transform:translate3d(-37.5%,0,0)}}
</style>
