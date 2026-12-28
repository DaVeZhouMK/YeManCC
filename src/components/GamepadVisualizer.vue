<script setup lang="ts">
import { ref, shallowRef, onMounted, onBeforeUnmount, onActivated, onDeactivated, onBeforeUpdate, onUpdated, computed, watch } from 'vue';
import { on as onIpc } from '@/bridge/ipc';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, sharedPowerWriteScope, type SharedPowerWriteScope } from '@/bridge/powerLifecycleState';
import { isUiPowerReady, isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { createGamepadPresenter, EMPTY_GAMEPAD_PRESENTATION, presentationButtonPressed } from '@/bridge/gamepadPresentation';
import { createPressFeedback } from '@/bridge/controllerPressFeedback';
import { createControllerPreviewTrace } from '@/robust/controllerPreviewTrace';
import ControllerDeviceDiagram from '@/components/ControllerDeviceDiagram.vue';
import { CONTROLLER_DIAGRAMS, controllerDiagramPersona, diagramOemKey, type DiagramPersona } from '@/bridge/controllerDeviceDiagram';
import { controllerOemDisplayCatalog, controllerOemPhysicalKeys, controllerOemPhysicalPressedKeys } from '@/bridge/controllerOemPresentation';
import ControllerOemKeyIcon from './ControllerOemKeyIcon.vue';
import { oemObservationCurrent, oneXOemObservationKeys } from '@/bridge/controllerFeatureStatus';

import Toggle from '@/components/Toggle.vue';
import type { GamepadSettings } from '@/bridge/yeman';
import { OEM_EMPTY_SNAPSHOT, type OemKeysSnapshot, type OemSpecialKey } from '@/bridge/controllerShortcutRules';

const props = withDefaults(
  defineProps<{
    settings: GamepadSettings;
    persona?: string;
    diagramArtwork?: DiagramPersona;
    highlightButtons?: number[];
    oemKeys?: OemKeysSnapshot;
    highlightOemKeys?: string[];
    /** Hide the optional live test-mode switch in compact/editor mirrors. */
    showTestMode?: boolean;
    minimumPressFeedback?: boolean;
    /** Pause only the covered display; the native stream and test safety still run. */
    presentationActive?: boolean;
    /** Use the Steam Deck height in the controller settings card only. */
    matchSteamDeckHeight?: boolean;
  }>(),
  { persona: 'xbox', highlightButtons: () => [], oemKeys: () => OEM_EMPTY_SNAPSHOT, highlightOemKeys: () => [], showTestMode: true, minimumPressFeedback: false, presentationActive: true, matchSteamDeckHeight: false }
);

// Bounded observation only: no input gate or render pacing lives here.
const previewRoot = ref<HTMLElement | null>(null);
let previewTrace: ReturnType<typeof createControllerPreviewTrace> | null = null;
let previewObserver: IntersectionObserver | null = null;
let previewIntersects = false;
function stopPreviewTrace(): void {
  const trace = previewTrace;
  previewTrace = null;
  try { previewObserver?.disconnect(); } catch { /* Observation cannot affect controls. */ }
  previewObserver = null;
  previewIntersects = false;
  try { trace?.dispose(); } catch { /* Original input/presenter lifecycle continues. */ }
}
function observePreview(phase: 'receipt' | 'presented' | 'willPatch' | 'didPatch', payload?: unknown): void {
  try {
    if (!previewTrace) return;
    if (phase === 'receipt') previewTrace.receipt(payload);
    else previewTrace[phase]();
  } catch { stopPreviewTrace(); }
}
function syncPreviewTrace(): void {
  try { previewTrace?.setVisible(viewActive && props.presentationActive && isUiVisible() && previewIntersects); }
  catch { stopPreviewTrace(); }
}

// Independent shallow refs keep axis-only changes out of button/name consumers.
// The presenter preserves normalized array identity and avoids deep proxy churn.
const live = shallowRef(EMPTY_GAMEPAD_PRESENTATION.buttons);
const axes = shallowRef(EMPTY_GAMEPAD_PRESENTATION.axes);
const oemPressedKeys = shallowRef(EMPTY_GAMEPAD_PRESENTATION.oemPressedKeys);
const connected = ref(false);
const padName = ref('');
const testMode = ref(false);
const presenter = createGamepadPresenter((state) => {
  connected.value = state.connected;
  padName.value = state.name;
  live.value = state.buttons;
  axes.value = state.axes;
  oemPressedKeys.value = state.oemPressedKeys;
  observePreview('presented');
});
// Short OneX keyboard edges can begin and end between gamepad.state frames.
// Keep their display pulse separate so a neutral sampled frame cannot erase it.
const oemEdgePulseKeys = shallowRef<readonly string[]>([]);
const oemEdgeFeedback = createPressFeedback(keys => { oemEdgePulseKeys.value = keys; });
const pulseKeys = shallowRef<readonly string[]>([]);
const pressFeedback = createPressFeedback(keys => { pulseKeys.value = keys; });
let feedbackMask: number | undefined;
function resetPressFeedback(): void {
  feedbackMask = undefined;
  pressFeedback.reset();
}
function updatePressFeedback(buttons: readonly boolean[], oem: readonly string[]): void {
  // Axis-only frames do not change press edges. OEM eligibility can change independently.
  if (buttons.length <= 32 && !oem.length) {
    let mask = 0;
    for (let i = 0; i < buttons.length; ++i) if (presentationButtonPressed(buttons[i])) mask |= 1 << i;
    if (mask === feedbackMask) return;
    feedbackMask = mask;
  } else {
    feedbackMask = undefined;
  }
  const pressed: string[] = [];
  for (let i = 0; i < buttons.length; ++i) if (presentationButtonPressed(buttons[i])) pressed.push('button:' + i);
  for (const key of oem) {
    if (props.oemKeys.keys.some(k => k.keyId === key && k.captureImplemented !== false)) pressed.push('oem:' + key);
  }
  pressFeedback.accept(pressed);
}
const diagramButtons = computed(() => props.minimumPressFeedback ? Array.from({length:Math.max(live.value.length,18)},(_,i)=>Boolean(live.value[i])||pulseKeys.value.includes('button:'+i)) : live.value);
const diagramOemKeys = computed(() => controllerOemPhysicalPressedKeys(props.minimumPressFeedback
  ? [...new Set([...oemPressedKeys.value,...oemEdgePulseKeys.value,...pulseKeys.value.filter(key=>key.startsWith('oem:')).map(key=>key.slice(4))])]
  : oemPressedKeys.value, props.oemKeys));
const diagramMappedOemKeys = computed(() => controllerOemPhysicalPressedKeys(props.highlightOemKeys, props.oemKeys));
let viewActive = true;
function presentationVisible(): boolean { return viewActive && props.presentationActive && isUiVisible(); }
let stopState: (() => void) | null = null;
let stopOemObserved: (() => void) | null = null;
let stopVisibility: (() => void) | null = null;
let testBTimer: number | null = null;
let testBHeld = false;
let testPowerReady = false;
let pendingFrame: { scope: SharedPowerWriteScope; publication?: number; payload: unknown } | null = null;
// The native stream remains authoritative. Only display work pauses when hidden.
const baseImageRevision = ref(0);
let baseImageRetryTimer: number | null = null;
let stopPower: (() => void) | null = null;
let artworkPowerPaused = false;
let imageRefreshPending = false;
let imageFailures = 0;
const IMAGE_RETRY_LIMIT = 3;

const baseImageUrl = computed(() => `/gamepad-base.png?wake=${baseImageRevision.value}`);
const artworkVisible = () => !artworkPowerPaused && presentationVisible();

function cancelImageRetry(): void {
  if (baseImageRetryTimer !== null) window.clearTimeout(baseImageRetryTimer);
  baseImageRetryTimer = null;
}

function refreshBaseImage(): void {
  cancelImageRetry();
  imageFailures = 0;
  if (!artworkVisible()) { imageRefreshPending = true; return; }
  imageRefreshPending = false;
  baseImageRevision.value += 1;
  // Preserve the existing bounded second load after the compositor resumes.
  baseImageRetryTimer = window.setTimeout(() => {
    baseImageRetryTimer = null;
    if (!artworkVisible()) { imageRefreshPending = true; return; }
    baseImageRevision.value += 1;
  }, 250);
}

function onBaseImageError(): void {
  cancelImageRetry();
  if (!artworkVisible()) { imageRefreshPending = true; return; }
  // A missing/failed image must not create a permanent 120ms render/network loop.
  if (imageFailures >= IMAGE_RETRY_LIMIT) return;
  const delay = 120 * 2 ** imageFailures++;
  baseImageRetryTimer = window.setTimeout(() => {
    baseImageRetryTimer = null;
    if (!artworkVisible()) { imageRefreshPending = true; return; }
    baseImageRevision.value += 1;
  }, delay);
}

function syncPresentationVisibility(): void {
  const visible = presentationVisible();
  if (!visible) { resetPressFeedback(); oemEdgeFeedback.reset(); }
  presenter.setVisible(visible);
  syncPreviewTrace();
  if (!visible) {
    if (baseImageRetryTimer !== null) imageRefreshPending = true;
    cancelImageRetry();
  } else if (imageRefreshPending) refreshBaseImage();
}

function syncTestBHold(): void {
  if (!testPowerReady || !testMode.value || !testBHeld) {
    if (testBTimer !== null) window.clearTimeout(testBTimer);
    testBTimer = null;
    return;
  }
  if (testBTimer !== null) return;
  testBTimer = window.setTimeout(() => {
    testBTimer = null;
    if (testPowerReady && testMode.value && testBHeld) setTestMode(false);
  }, 3000);
}

function setTestMode(v: boolean): void {
  testMode.value = v;
  syncTestBHold();
  window.dispatchEvent(new CustomEvent('ipc:gamepad.testmode', { detail: v }));
}

function onTestModeEvent(e: Event) {
  testMode.value = Boolean((e as CustomEvent<boolean>).detail);
  syncTestBHold();
}

function clearInputPresentation(): void {
  testBHeld = false;
  syncTestBHold();
  resetPressFeedback();
  oemEdgeFeedback.reset();
  presenter.accept(null);
}

function presentCurrentFrame(payload: unknown): void {
  const raw = payload as { connected?: boolean; buttons?: boolean[]; oemPressedKeys?: string[] };
  // Hidden previews still observe current frames for the existing B hold.
  // The native wire carries booleans. Never arm an exit from a truthy malformed value.
  testBHeld = raw.connected === true && Array.isArray(raw.buttons) && raw.buttons[1] === true;
  if (!raw.connected && testMode.value) setTestMode(false);
  syncTestBHold();
  if (props.minimumPressFeedback && presentationVisible()) {
    if (raw.connected) updatePressFeedback(Array.isArray(raw.buttons) ? raw.buttons : [], Array.isArray(raw.oemPressedKeys) ? raw.oemPressedKeys : []);
    else resetPressFeedback();
  }
  // A disconnect can still carry the last sampled axes, buttons or OEM keys.
  presenter.accept(raw.connected ? payload : null);
}

onBeforeUpdate(() => observePreview('willPatch'));
onUpdated(() => observePreview('didPatch'));
watch(() => props.presentationActive, syncPresentationVisibility);
watch(() => [props.oemKeys.familyId, props.oemKeys.deviceClass], () => oemEdgeFeedback.reset());
watch(() => props.persona, () => {
  try { previewTrace?.personaChanged(); } catch { stopPreviewTrace(); }
});
onMounted(() => {
  try {
    previewTrace = createControllerPreviewTrace({
      displayPersona: () => diagramPersona.value,
      visible: () => viewActive && props.presentationActive && isUiVisible() && previewIntersects,
    });
    if (typeof IntersectionObserver === 'function' && previewRoot.value) {
      previewObserver = new IntersectionObserver(entries => {
        if (!previewTrace) return;
        for (const entry of entries) if (entry.target === previewRoot.value) previewIntersects = entry.isIntersecting;
        syncPreviewTrace();
      });
      previewObserver.observe(previewRoot.value);
    }
  } catch { stopPreviewTrace(); }
  syncPresentationVisibility();
  window.addEventListener('ipc:gamepad.testmode', onTestModeEvent);
  stopVisibility = onUiVisibilityChange(syncPresentationVisibility);
  let lastReadyScope: SharedPowerWriteScope | null = null;
  stopState = onIpc('gamepad.state', (payload) => {
    observePreview('receipt', payload);
    const receipt = payload as { connected?: unknown; inputReceiptPowerScope?: unknown; inputReceiptPowerPublicationRevision?: unknown } | null;
    const wire = receipt?.inputReceiptPowerScope;
    const wirePublication = receipt?.inputReceiptPowerPublicationRevision;
    if (wirePublication !== undefined && (typeof wirePublication !== 'number' || !Number.isSafeInteger(wirePublication) || wirePublication < 0)) return;
    const publication = typeof wirePublication === 'number' ? wirePublication : undefined;
    if (!Array.isArray(wire) || wire.length !== 3 || wire.some((n, i) => !Number.isSafeInteger(n) || n < (i === 0 ? 1 : 0))) return;
    const generation = wire[0], suspendSerial = wire[1], sequence = wire[2];
    const power = getSharedPowerLifecycle();
    const live = isUiPowerReady(power) ? sharedPowerWriteScope(power) : null;
    const sameScope = live && live[0] === generation && live[1] === suspendSerial && live[2] === sequence;
    if (sameScope && !power?.publicationAdmissionReused &&
        (publication === undefined || publication === power?.publicationRevision)) {
      // Only a confirmed disconnect may exit test mode. A damaged current
      // sample cancels held input, but is not proof the controller left.
      if (typeof receipt?.connected !== 'boolean') clearInputPresentation();
      else presentCurrentFrame(payload);
      return;
    }
    // Invalid late/early frames cannot retire or replace another scope's input.
    if (typeof receipt?.connected !== 'boolean') return;
    const livePublication = power?.publicationRevision;
    const futurePublication = sameScope && publication !== undefined && livePublication !== undefined && publication > livePublication;
    if (sameScope && !futurePublication) return;
    // Only deferred frames need their own copy of the receipt scope.
    const scope: SharedPowerWriteScope = [generation, suspendSerial, sequence];
    const floor = [power?.generation ?? 0, power?.suspendSerial ?? 0, power?.observedNotificationSequence ?? 0];
    const atFloor = scope.every((n, i) => n === floor[i]);
    const awaitingReady = power?.phase === 'resuming' ||
      (power?.known === true && power.phase === 'ready' && power.notificationPending === true);
    if (scope.some((n, i) => n < floor[i]) ||
        (atFloor && !futurePublication && (!awaitingReady || lastReadyScope?.every((n, i) => n === scope[i]))) ||
        pendingFrame?.scope.some((n, i) => n > scope[i])) return;
    const alreadyRequested = pendingFrame?.scope.every((n, i) => n === scope[i]);
    if (alreadyRequested && pendingFrame?.publication !== undefined &&
        (publication === undefined || publication < pendingFrame.publication)) return;
    const requestNewPublication = atFloor && futurePublication && pendingFrame?.publication !== publication;
    pendingFrame = { scope, publication, payload: receipt.connected ? payload : null };
    if (!atFloor && !alreadyRequested) requestSharedPowerLifecycleScopedReadback(scope);
    else if (requestNewPublication) requestSharedPowerLifecycleReconcile('gamepad-frame-publication');
  });
  stopOemObserved = onIpc('oem.keys.observed', payload => {
    if (!testPowerReady || !props.minimumPressFeedback || !presentationVisible()) return;
    const power = getSharedPowerLifecycle();
    if (!oemObservationCurrent(payload, power)) return;
    const keys = oneXOemObservationKeys(payload, props.oemKeys);
    if (!keys.length) return;
    oemEdgeFeedback.accept(keys);
    oemEdgeFeedback.accept([]); // Visual receipt only; never synthesize held input.
  });
  let readyGeneration: number | null = null;
  let readySuspendSerial: number | undefined;
  let readyNotificationSequence: number | undefined;
  let readyAdmissionRevision = 0;
  let readyPublicationRevision: number | undefined;
  let observedSleep = false;
  stopPower = onSharedPowerLifecycle(state => {
    artworkPowerPaused = !isUiPowerReady(state);
    const live = artworkPowerPaused ? null : sharedPowerWriteScope(state);
    if (live) lastReadyScope = live;
    testPowerReady = live !== null;
    const pending = pendingFrame;
    const floor = [state.generation, state.suspendSerial ?? 0, state.observedNotificationSequence ?? 0];
    if (pending && (pending.scope.some((n, i) => n < floor[i]) ||
        (state.phase === 'suspended' && pending.scope.every((n, i) => n === floor[i])))) pendingFrame = null;
    if (!testPowerReady) {
      clearInputPresentation();
    }
    if (artworkPowerPaused) {
      if (baseImageRetryTimer !== null) imageRefreshPending = true;
      cancelImageRetry();
      if (state.known !== false && state.phase !== 'ready') observedSleep = true;
      return;
    }
    // Only a current presentation wake needs to reload the artwork. A cold
    // Ready, a duplicate publication, or input readiness alone does not.
    const woke = observedSleep || (readyGeneration !== null &&
      (readyGeneration !== state.generation || readySuspendSerial !== state.suspendSerial));
    const admissionRevision = state.admissionRevision ?? 0;
    const inputScopeChanged = readyGeneration !== null &&
      (readyNotificationSequence !== state.observedNotificationSequence || readyAdmissionRevision !== admissionRevision);
    const publicationChanged = readyGeneration !== null && readyPublicationRevision !== state.publicationRevision;
    readyGeneration = state.generation;
    readyPublicationRevision = state.publicationRevision;
    readySuspendSerial = state.suspendSerial;
    readyNotificationSequence = state.observedNotificationSequence;
    readyAdmissionRevision = admissionRevision;
    observedSleep = false;
    if (woke || inputScopeChanged || publicationChanged) {
      clearInputPresentation();
    }
    if (pendingFrame && live?.every((n, i) => n === pendingFrame?.scope[i])) {
      const { payload, publication } = pendingFrame;
      // A prior subscriber can synchronously advance the owner during delivery.
      const confirmed = getSharedPowerLifecycle();
      const revision = confirmed?.publicationRevision;
      if (isUiPowerReady(confirmed) && sharedPowerWriteScope(confirmed)?.every((n, i) => n === live[i])) {
        if (publication === undefined || revision === undefined || publication <= revision) {
          pendingFrame = null;
          // A buffered sample can draw the preview without starting a held action.
          if (!confirmed?.publicationAdmissionReused && (publication === undefined || publication === revision)) presenter.accept(payload);
        }
      }
    }
    if (woke || (imageRefreshPending && artworkVisible())) refreshBaseImage();
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
});
onActivated(() => { viewActive = true; syncPresentationVisibility(); });
onDeactivated(() => { viewActive = false; syncPresentationVisibility(); });
onBeforeUnmount(() => {
  stopPreviewTrace();
  pendingFrame = null;
  resetPressFeedback();
  oemEdgeFeedback.reset();
  stopOemObserved?.();
  stopOemObserved = null;
  presenter.dispose();
  stopVisibility?.();
  stopVisibility = null;
  cancelImageRetry();
  window.removeEventListener('ipc:gamepad.testmode', onTestModeEvent);
  stopState?.();
  stopState = null;
  stopPower?.();
  stopPower = null;
  if (testBTimer !== null) window.clearTimeout(testBTimer);
  testBTimer = null;
  setTestMode(false);
});
// Native/XInput Y is positive upward; SVG Y is positive downward.
// Invert only the preview coordinate, retaining input precision and real output.
const STICK_L = { x: 116, y: 138 };
const STICK_R = { x: 255, y: 191 };
const STICK_TRAVEL = 10;
const stickL = computed(() => ({
  x: STICK_L.x + (axes.value[0] || 0) * STICK_TRAVEL,
  y: STICK_L.y - (axes.value[1] || 0) * STICK_TRAVEL,
}));
const stickR = computed(() => ({
  x: STICK_R.x + (axes.value[2] || 0) * STICK_TRAVEL,
  y: STICK_R.y - (axes.value[3] || 0) * STICK_TRAVEL,
}));
const stickLPushed = computed(() => Math.hypot(axes.value[0] || 0, axes.value[1] || 0) > 0.45);
const stickRPushed = computed(() => Math.hypot(axes.value[2] || 0, axes.value[3] || 0) > 0.45);

function isMapped(i: number): boolean {
  // 高亮仅跟随「设置页当前选中的快捷键」：平时不亮起；点选即亮起对应按键并持续显示；切换选中项即切换显示
  return props.highlightButtons.includes(i);
}
function isLive(i: number): boolean {
  return !!live.value[i];
}
function cls(i: number): Record<string, boolean> {
  return { live: isLive(i), mapped: isMapped(i) };
}
const displayOemKeys = computed(() => controllerOemDisplayCatalog(props.persona, props.oemKeys));
const catalogKeys = computed(() => displayOemKeys.value.supported ? displayOemKeys.value.keys : []);
// Legion Go's two additional rear switches have no 1..4 slot in the existing
// catalog. Keep their canonical IDs/names in the rear group, never among front keys.
function isAdditionalBackKey(key: OemSpecialKey): boolean {
  return props.oemKeys.familyId === 'lenovo-legion-go' && key.backIndex === null &&
    (key.keyId === 'legionl' || key.keyId === 'legionm2');
}
const specialKeys = computed(() => controllerOemPhysicalKeys(displayOemKeys.value)
  .filter(key => key.backIndex === null && !isAdditionalBackKey(key)));
const diagramPersona = computed(() => props.diagramArtwork ?? controllerDiagramPersona(props.persona));
// Keep every model at the existing Steam Deck height, with its own aspect ratio.
const previewFrameStyle = computed(() => {
  const reference = CONTROLLER_DIAGRAMS.steamdeck;
  const model = CONTROLLER_DIAGRAMS[diagramPersona.value];
  const ratio = reference.width / reference.height;
  return { '--preview-reference-ratio': String(ratio), '--preview-device-scale': String(model.width / model.height / ratio) };
});
const exteriorSpecialKeys = specialKeys;
const additionalBackKeys = computed(() => {
  const model = CONTROLLER_DIAGRAMS[diagramPersona.value];
  return catalogKeys.value.filter(key => isAdditionalBackKey(key) &&
    (!model.nodes || !model.controls.some(control => diagramOemKey(control, displayOemKeys.value)?.keyId === key.keyId)));
});
const backPositions = [
  { x: 92, y: 229, right: false }, { x: 328, y: 229, right: true },
  { x: 81, y: 264, right: false }, { x: 339, y: 264, right: true },
];
const backKeys = computed(() => catalogKeys.value
  .filter(key => key.backIndex !== null && key.backIndex >= 1 && key.backIndex <= 4)
  .map(key => ({ ...key, ...backPositions[key.backIndex! - 1] })));
function oemClass(key: OemSpecialKey): Record<string, boolean> {
  const available = key.captureImplemented !== false;
  return { mapped: available && diagramMappedOemKeys.value.includes(key.keyId), live: available && diagramOemKeys.value.includes(key.keyId) };
}
function oemLabel(key: OemSpecialKey): string {
  const state = oemClass(key);
  if (key.captureImplemented === false) return `${key.label}，此按键的输入暂不可用`;
  return `${key.label}${state.mapped ? '，已选中' : ''}${state.live ? '，已按下' : ''}`;
}
</script>

<template>
  <div ref="previewRoot" class="viz" :class="{ 'vector-device': Boolean(CONTROLLER_DIAGRAMS[diagramPersona].nodes), 'presentation-paused': !props.presentationActive }">
    <div class="pad-wrap">
      <div v-if="exteriorSpecialKeys.length" class="oem-special-exterior" aria-label="专用按键">
        <div class="oem-caption">专用按键</div>
        <div class="oem-capsules" :class="{ 'named-keys': exteriorSpecialKeys.some(key => key.icon) }">
          <span v-for="key in exteriorSpecialKeys" :key="key.keyId" class="oem-capsule" :class="oemClass(key)"
            :data-oem-key="key.keyId" role="img" :aria-label="oemLabel(key)" :aria-disabled="key.captureImplemented === false || undefined" :title="key.captureImplemented === false ? oemLabel(key) : key.label">
            <ControllerOemKeyIcon v-if="key.icon" :icon="key.icon" />
            <span v-else class="oem-indicator" aria-hidden="true"></span>
            <span class="oem-name">{{ key.label }}</span>
          </span>
        </div>
      </div>
      <div v-if="CONTROLLER_DIAGRAMS[diagramPersona].nodes" class="controller-preview-frame" :class="{ 'match-deck-height': matchSteamDeckHeight }" :style="previewFrameStyle">
        <ControllerDeviceDiagram :persona="diagramPersona" :buttons="diagramButtons" :axes="axes" :mapped-buttons="props.highlightButtons" :pressed-oem-keys="diagramOemKeys" :mapped-oem-keys="diagramMappedOemKeys" :oem-keys="displayOemKeys" :interactive="testMode" :revision="baseImageRevision" @image-error="onBaseImageError" />
      </div>
      <svg v-else viewBox="0 48 420 282" class="pad" aria-label="手柄可视化">
        <defs>
          <filter id="glow-green" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="coloredBlur" />
            <feMerge>
              <feMergeNode in="coloredBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <!-- 底图为近黑剪影：按 alpha 强行映射为纯白，形状/位置不变 -->
        </defs>

        <!-- PNG 在上一版基础上向下 5%（约 10.5）并放大 10%，以中心 x=210 放大。 -->
        <image
          :key="baseImageRevision"
          :href="baseImageUrl"
          x="-37.5"
          y="68.5"
          width="495"
          height="232.1"
          preserveAspectRatio="none"
          @error="onBaseImageError"
        />

        <!-- 交互层与 PNG 保持同一 1.1 倍几何映射；图标按中心缩放到 64%，LB/RB 放大到 85%。 -->
        <g transform="translate(-21 4.7) scale(1.1)">
          <!-- LT / RT：以 x=210 镜像，左侧补齐 cls(6)，左右严格对称。 -->
          <g class="pad-trigger" :class="cls(6)" transform="translate(128 74) scale(.64) translate(-124 -68)">
            <path d="M93 93 99 77Q102 67 116 61L136 53Q148 49 151 59L160 78L140 78Q118 80 106 89Z" />
            <text x="124" y="68">LT</text>
          </g>
          <g class="pad-trigger" :class="cls(7)" transform="translate(292 74) scale(.64) translate(-296 -68)">
            <path d="M327 93 321 77Q318 67 304 61L284 53Q272 49 269 59L260 78L280 78Q302 80 314 89Z" />
            <text x="296" y="68">RT</text>
          </g>

          <!-- LB / RB：同一轮廓关于 x=210 镜像。 -->
          <g class="pad-shoulder" :class="cls(4)" transform="translate(124 89) scale(.85) translate(-124 -86)">
            <path d="M140 78Q124 79 114 88L96 94L91 107Q102 99 118 97L154 87Q162 84 160 78Z" />
            <text x="124" y="86">LB</text>
          </g>
          <g class="pad-shoulder" :class="cls(5)" transform="translate(296 89) scale(.85) translate(-296 -86)">
            <path d="M280 78Q296 79 306 88L324 94L329 107Q318 99 302 97L266 87Q258 84 260 78Z" />
            <text x="296" y="86">RB</text>
          </g>

          <!-- 左摇杆 -->
          <g transform="translate(128 147) scale(.64) translate(-116 -138)">
            <g class="stick-range" :class="{ live: stickLPushed || isLive(10) }">
              <circle cx="116" cy="138" r="31" />
              <circle cx="116" cy="138" r="27" />
            </g>
            <g class="stick-dot" :class="{ live: stickLPushed || isLive(10), mapped: isMapped(10) }">
              <circle :cx="stickL.x" :cy="stickL.y" r="21" />
              <circle class="stick-cap-ring" :cx="stickL.x" :cy="stickL.y" r="16" />
            </g>
          </g>

          <!-- 方向键 -->
          <g transform="translate(169.5 195.5) scale(.66528 .7392) translate(-152.5 -200.5)">
            <g class="dpad" :class="{ live: isLive(12), mapped: isMapped(12) }">
              <path d="M139 172Q139 166 145 166H160Q166 166 166 172V194H139Z" />
            </g>
            <g class="dpad" :class="{ live: isLive(13), mapped: isMapped(13) }" transform="rotate(180 152.5 201.5)">
              <path d="M139 172Q139 166 145 166H160Q166 166 166 172V194H139Z" />
            </g>
            <g class="dpad" :class="{ live: isLive(14), mapped: isMapped(14) }" transform="rotate(-90 152.5 201.5) translate(152.5 201.5) scale(1 1.2) translate(-152.5 -201.5)">
              <path d="M139 172Q139 166 145 166H160Q166 166 166 172V194H139Z" />
            </g>
            <g class="dpad" :class="{ live: isLive(15), mapped: isMapped(15) }" transform="rotate(90 152.5 201.5) translate(152.5 201.5) scale(1 1.2) translate(-152.5 -201.5)">
              <path d="M139 172Q139 166 145 166H160Q166 166 166 172V194H139Z" />
            </g>
            <rect class="dpad-center" x="139" y="188" width="27" height="27" rx="2" />
          </g>

          <!-- 右摇杆 -->
          <g transform="translate(249 195) scale(.704) translate(-255 -191)">
            <g class="stick-range" :class="{ live: stickRPushed || isLive(11) }">
              <circle cx="255" cy="191" r="31" />
              <circle cx="255" cy="191" r="27" />
            </g>
            <g class="stick-dot" :class="{ live: stickRPushed || isLive(11), mapped: isMapped(11) }">
              <circle :cx="stickR.x" :cy="stickR.y" r="21" />
              <circle class="stick-cap-ring" :cx="stickR.x" :cy="stickR.y" r="16" />
            </g>
          </g>

          <!-- ABXY -->
          <g class="pad-btn face y" :class="cls(3)" transform="translate(293 130) scale(.6336) translate(-288 -102)">
            <circle cx="288" cy="102" r="17" /><text x="288" y="102">Y</text>
          </g>
          <g class="pad-btn face b" :class="cls(1)" transform="translate(313 148) scale(.6336) translate(-318 -132)">
            <circle cx="318" cy="132" r="17" /><text x="318" y="132">B</text>
          </g>
          <g class="pad-btn face a" :class="cls(0)" transform="translate(293 168) scale(.6336) translate(-288 -162)">
            <circle cx="288" cy="162" r="17" /><text x="288" y="162">A</text>
          </g>
          <g class="pad-btn face x" :class="cls(2)" transform="translate(273 148) scale(.6336) translate(-258 -132)">
            <circle cx="258" cy="132" r="17" /><text x="258" y="132">X</text>
          </g>

          <!-- View / Menu -->
          <g class="pad-btn small" :class="cls(8)" transform="translate(185 147) scale(.768) translate(-185 -132)">
            <circle cx="185" cy="132" r="10" />
            <g class="pad-glyph outline">
              <rect x="180.5" y="128.5" width="7" height="5.5" rx="0.8" />
              <rect x="183" y="130" width="7" height="5.5" rx="0.8" />
            </g>
          </g>
          <g class="pad-btn small" :class="cls(9)" transform="translate(231 147) scale(.768) translate(-235 -132)">
            <circle cx="235" cy="132" r="10" />
            <g class="pad-glyph">
              <line x1="231.5" y1="128.5" x2="238.5" y2="128.5" />
              <line x1="231.5" y1="132" x2="238.5" y2="132" />
              <line x1="231.5" y1="135.5" x2="238.5" y2="135.5" />
            </g>
          </g>
        </g>
        <g v-for="key in backKeys" :key="key.keyId" class="oem-back-key" :class="oemClass(key)"
          :data-oem-key="key.keyId" role="img" :aria-label="oemLabel(key)" :aria-disabled="key.captureImplemented === false || undefined">
          <title>{{ key.captureImplemented === false ? oemLabel(key) : key.label }}</title>
          <path class="oem-back-leader" :d="key.right ? `M${key.x+21} ${key.y+4}h11` : `M${key.x-21} ${key.y+4}h-11`" />
          <text class="oem-back-name" :x="key.right ? 400 : 20" :y="key.y+7" text-anchor="middle">背部 {{ key.backIndex }}</text>
          <g :transform="`translate(${key.x} ${key.y}) rotate(${key.right ? 12 : -12})`">
            <path class="oem-back-paddle" d="M-19-9 Q-20-13-14-13 H13 Q20-13 21-7 L17 9 Q16 13 10 13 H-12 Q-19 13-19 7 Z" />
            <text class="oem-back-code" x="0" y="4">{{ key.label }}</text>
          </g>
        </g>
        <g v-if="backKeys.length" class="oem-back-caption">
          <path d="M140 306h22m96 0h22" /><text x="210" y="310">背部按键 · 透视</text>
        </g>
      </svg>
      <div v-if="additionalBackKeys.length" class="oem-additional-back" aria-label="其他背部按键">
        <div class="oem-caption">其他背部按键</div>
        <div class="oem-capsules">
          <span v-for="key in additionalBackKeys" :key="key.keyId" class="oem-capsule" :class="oemClass(key)"
            :data-oem-key="key.keyId" role="img" :aria-label="oemLabel(key)" :aria-disabled="key.captureImplemented === false || undefined" :title="key.captureImplemented === false ? oemLabel(key) : key.label">
            <span class="oem-indicator" aria-hidden="true"></span><span class="oem-name">{{ key.label }}</span>
          </span>
        </div>
      </div>
    </div>

    <div v-if="props.showTestMode" class="test-toggle">
      <Toggle
        v-model="testMode"
        :label="connected ? '手柄测试模式' : '未检测'"
        :description="connected ? (testMode ? '【B】按住以退出（实际按住 3 秒）' : '开启后可视化显示摇杆方向，但手柄不再控制程序界面') : '未检测到手柄，无法进入测试'"
        :disabled="!connected"
        color="accent"
        @update:model-value="setTestMode"
      />
    </div>
  </div>
</template>

<style scoped>
/* Covered previews keep their nodes and blink phase without repainting. */
.viz.presentation-paused, .viz.presentation-paused :deep(*) { animation-play-state: paused !important; }
.viz {
  margin-top: 6px;
}
.pad-wrap {
  background: rgba(0, 0, 0, 0.22);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 14px;
  padding: 0;
  overflow: hidden;
}
.pad {
  width: 100%;
  max-width: 360px;
  display: block;
  margin: 0 auto;
}

.vector-device .pad-wrap{background:transparent;border:0;border-radius:0;overflow:visible;box-shadow:none}

/* 纯 SVG 手柄：深色机身 + 浅色轮廓，所有输入区均为独立矢量节点 */
.controller-shell path,
.controller-shell circle {
  fill: #0b0f16;
  stroke: #aabbd0;
  stroke-width: 1.8;
  stroke-linejoin: round;
}
.controller-shell .shell-body {
  fill: #101621;
  stroke-width: 2.2;
  filter: drop-shadow(0 8px 10px rgba(0, 0, 0, 0.35));
}
.controller-shell .shell-detail {
  fill: none;
  stroke: #68778d;
  stroke-width: 1.25;
}
.controller-shell .xbox-mark {
  fill: none;
  stroke: #c9d5e5;
  stroke-width: 1.4;
  stroke-linecap: round;
}
.pad-trigger path,
.pad-shoulder path {
  fill: #202a38;
  stroke: #aabbd0;
  stroke-width: 1.5;
  stroke-linejoin: round;
  transition: fill 0.08s, stroke 0.08s;
}
.pad-trigger text,
.pad-shoulder text {
  fill: #ffffff;
  font-size: 9px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
  transition: fill 0.08s;
}
.pad-shoulder path {
  fill: #253142;
}

.dpad path,
.dpad-center {
  fill: #222c3a;
  stroke: #aabbd0;
  stroke-width: 1.5;
  stroke-linejoin: round;
  transition: fill 0.08s, stroke 0.08s;
}
.dpad-center {
  pointer-events: none;
}

.stick-range circle {
  fill: #121925;
  stroke: #7f90a8;
  stroke-width: 1.5;
  transition: fill 0.08s, stroke 0.08s;
}
.stick-range circle + circle {
  fill: none;
  stroke: #c2cfdf;
  stroke-width: 1.15;
}
.stick-dot > circle:not(.stick-cap-ring) {
  fill: #263244;
  stroke: #cdd8e8;
  stroke-width: 1.7;
  transition: fill 0.05s, stroke 0.05s;
}
.stick-cap-ring {
  fill: none;
  stroke: #718198;
  stroke-width: 1.15;
  pointer-events: none;
}

.pad-btn.face circle,
.pad-btn.small circle,
.pad-btn.guide rect {
  fill: #17202c;
  stroke: #aabbd0;
  stroke-width: 1.5;
  transition: fill 0.08s, stroke 0.08s;
}
.pad-btn.face.y circle { stroke: #d9c86a; }
.pad-btn.face.b circle { stroke: #df7d7d; }
.pad-btn.face.a circle { stroke: #70cf91; }
.pad-btn.face.x circle { stroke: #69aeea; }
.pad-btn text {
  fill: #d8e2ef;
  font-size: 14px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
  transition: fill 0.08s;
}
.pad-btn.small text {
  font-size: 7px;
}
.pad-btn .pad-glyph {
  fill: none;
  stroke: #aabbd0;
  stroke-width: 1.3;
  stroke-linecap: round;
  pointer-events: none;
  transition: fill 0.08s, stroke 0.08s;
}
.pad-btn.mapped .pad-glyph { fill: #06203a; stroke: #06203a; }
.pad-btn.live .pad-glyph { fill: #06210f; stroke: #06210f; }

/* 描边型 glyph（小房子 / 电源环）：灰色空心，不实心 */
.pad-btn .pad-glyph.outline { fill: none; stroke: #aabbd0; }
.pad-btn.mapped .pad-glyph.outline { fill: none; stroke: #06203a; }
.pad-btn.live .pad-glyph.outline { fill: none; stroke: #06210f; }

/* 快捷键关联高亮：蓝色 + 闪烁动画（选中态从琥珀改为蓝，与开关/选中一致） */
@keyframes gpBlink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
.pad-shoulder.mapped path,
.pad-trigger.mapped path,
.pad-btn.mapped circle,
.dpad.mapped path,
.dpad.mapped rect {
  fill: var(--accent);
  stroke: #7fb4ff;
  filter: drop-shadow(0 0 5px rgba(80, 150, 255, 0.75));
  animation: gpBlink 0.85s ease-in-out infinite;
}
.stick-dot.mapped circle {
  fill: var(--accent);
  stroke: #7fb4ff;
  animation: gpBlink 0.85s ease-in-out infinite;
}
.pad-shoulder.mapped text,
.pad-trigger.mapped text,
.pad-btn.mapped text {
  fill: #06203a;
}

.pad-shoulder.live path,
.pad-trigger.live path,
.pad-btn.live circle,
.dpad.live path,
.dpad.live rect,
.stick-range.live circle,
.stick-dot.live circle {
  fill: var(--ok);
  stroke: #5fe08a;
  filter: url(#glow-green);
}
.pad-shoulder.live text,
.pad-trigger.live text,
.pad-btn.live text {
  fill: #ffffff;
  filter: drop-shadow(0 0 2px #5fe08a);
}
.pad-shoulder.mapped text,
.pad-trigger.mapped text {
  fill: #ffffff;
}

/* 当某键既是「关联高亮」又是「实时按下」时，仍以蓝色闪烁为主（override 放在最后确保优先级） */
.pad-shoulder.mapped.live path,
.pad-trigger.mapped.live path,
.pad-btn.mapped.live circle,
.dpad.mapped.live path,
.stick-dot.mapped.live circle {
  stroke: #7fb4ff;
}
.pad-shoulder.mapped path,
.pad-trigger.mapped path,
.pad-btn.mapped circle,
.dpad.mapped path,
.dpad.mapped rect,
.stick-dot.mapped circle {
  fill: var(--accent) !important;
  stroke: #7fb4ff !important;
  filter: drop-shadow(0 0 5px rgba(80, 150, 255, 0.75)) !important;
  /* Keep gpBlink from the mapped rules above. An !important shorthand
     also forces running and defeats the hidden-window pause in App.vue. */
}

.test-banner {
  text-align: center;
  font-size: 11px;
  color: var(--accent-2);
  padding: 6px 0 2px;
}
.test-toggle {
  margin-top: 10px;
  padding-top: 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
/* Physical OEM preview: read-only, with no additional focus targets or polling. */
.oem-special-exterior, .oem-additional-back { display: grid; justify-items: center; gap: 8px; padding: 12px 12px 4px; }
.oem-additional-back { padding-bottom: 12px; }
.oem-caption { font-size: 10px; color: var(--text-dim); letter-spacing: 1px; }
.oem-capsules { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; width: 100%; min-width: 0; }
.oem-capsule { display: inline-flex; align-items: center; justify-content: center; gap: 8px; box-sizing: border-box; min-height: 32px; max-width: 100%; padding: 6px 15px; border: 1px solid #526579; border-radius: 999px; background: var(--bg-input); color: var(--text); font-size: 11px; font-weight: 600; line-height: 1.35; }
.oem-name { overflow-wrap: anywhere; min-width: 0; }
.named-keys { gap: 6px; }
.named-keys .oem-capsule { gap: 5px; padding: 5px 10px; font-size: 12px; }
.oem-indicator { width: 5px; height: 5px; flex: 0 0 auto; border: 1px solid #92a6ba; border-radius: 50%; }
.oem-back-paddle { fill: #192634; fill-opacity: .92; stroke: #8d9fb2; stroke-width: 1.5; stroke-dasharray: 3 2; }
.oem-back-code { fill: #d7e1ed; font-size: 11px; font-weight: 750; text-anchor: middle; }
.oem-back-leader { fill: none; stroke: #617186; stroke-width: 1; }
.oem-back-name { fill: #8b9caf; font-size: 8.5px; }
.oem-back-caption path { fill: none; stroke: #344355; stroke-width: 1; }
.oem-back-caption text { fill: var(--text-dim); font-size: 9px; text-anchor: middle; letter-spacing: .5px; }
.oem-back-key.live .oem-back-paddle { fill: #18452c; stroke: #59d889; stroke-dasharray: none; }
.oem-back-key.live .oem-back-name, .oem-back-key.live .oem-back-code { fill: #a7eac1; }
.oem-back-key.mapped .oem-back-paddle { fill: color-mix(in srgb, var(--accent) 30%, var(--bg-input)); stroke: var(--accent); stroke-dasharray: none; }
.oem-back-key.mapped .oem-back-name, .oem-back-key.mapped .oem-back-code { fill: var(--accent); }
.oem-back-key.mapped .oem-back-leader { stroke: var(--accent); }
.oem-capsule.live { border-color: #59d889; color: #a7eac1; background: #163424; }
.oem-capsule.live .oem-indicator { border-color: #59d889; background: #59d889; }
.oem-capsule.mapped { border-color: var(--accent); color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--bg-input)); }
.oem-capsule.mapped .oem-indicator { border-color: var(--accent); background: var(--accent); }
.vector-device .oem-special-exterior{max-height:108px;box-sizing:border-box;overflow-y:auto;padding:0 8px 8px;gap:5px}
.vector-device .oem-caption{font-size:11px;letter-spacing:.5px}
.vector-device .oem-capsule.live{border-color:#8bc4ed;color:#fff;background:#4897d2}
.vector-device .oem-capsule.live .oem-indicator{border-color:#fff;background:#fff}
.controller-preview-frame{width:100%}
.controller-preview-frame.match-deck-height{display:grid;place-items:center;aspect-ratio:var(--preview-reference-ratio)}
.controller-preview-frame.match-deck-height :deep(.device-diagram){width:calc(100% * var(--preview-device-scale));margin:0 auto}
.oem-capsule.mapped:not(.live){animation:oem-mapped-fill .85s ease-in-out infinite}
@keyframes oem-mapped-fill{0%,100%{background-color:color-mix(in srgb,var(--accent) 35%,var(--bg-input))}50%{background-color:color-mix(in srgb,var(--accent) 14%,var(--bg-input))}}
@media(prefers-reduced-motion:reduce){.oem-capsule.mapped:not(.live){animation:none}}
</style>
