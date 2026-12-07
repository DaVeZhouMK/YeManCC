import { isUiPowerReady, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';
export { isUiPowerReady } from './powerLifecycleState';

// Presentation only. Native remains the sole power/device/output authority.
// Hiding a view pauses its display; it never disables a user's background feature.
export interface UiVisibilityState {
  visible: boolean;
  documentVisible: boolean;
  nativeWindowVisible: boolean;
  powerReady: boolean;
  powerGeneration: number;
}
const UI_VISIBILITY_EVENT = 'ui:visibility';
type UiVisibilitySource = 'initial' | 'document' | 'window' | 'power';
let nativeWindowVisible = true;
let powerReady = true;
let powerGeneration = 0;
let requestPowerRead: (() => void) | null = null;
let stopPowerRead: (() => void) | null = null;

export interface UiCommittedPowerSnapshot {
  phase: 'ready' | 'suspending' | 'suspended' | 'resuming';
  generation: number;
  inputReady: boolean;
  hardwareWritesAllowed: boolean;
}
let lastVisible: boolean | null = null;
let activeVisibilityEvent: Event | null = null;
let initialized = false;
let lastDocumentVisible = true;
let documentPowerReadNeeded = false;
function documentVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}
export function getUiVisibilityState(): UiVisibilityState {
  const doc = documentVisible();
  return { visible: doc && nativeWindowVisible && powerReady, documentVisible: doc,
    nativeWindowVisible, powerReady, powerGeneration };
}
export function isUiVisible(): boolean { return documentVisible() && nativeWindowVisible && powerReady; }
function emitIfChanged(source: UiVisibilitySource, force = false): void {
  if (typeof window === 'undefined') return;
  const state = getUiVisibilityState();
  if (!force && lastVisible === state.visible) return;
  lastVisible = state.visible;
  const event = new CustomEvent(UI_VISIBILITY_EVENT, { detail: { ...state, source } });
  activeVisibilityEvent = event;
  try { window.dispatchEvent(event); }
  finally { if (activeVisibilityEvent === event) activeVisibilityEvent = null; }
}
// A hidden/recreated WebView can miss the one-shot resumed event. Reconcile
// only on existing lifecycle/show/focus edges, using the native read-only state.
// No polling, wake/commit call, input restart, or hardware write is added here.
function requestNativePowerSnapshot(): void {
  requestPowerRead?.();
}
function initialize(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  lastDocumentVisible = documentVisible();
  documentPowerReadNeeded = !lastDocumentVisible;
  document.addEventListener('visibilitychange', () => {
    const visible = documentVisible();
    const changed = visible !== lastDocumentVisible;
    lastDocumentVisible = visible;
    if (changed && !visible) documentPowerReadNeeded = true;
    emitIfChanged('document');
    // Cached Ready may predate a sleep whose notices never reached this document.
    if (changed && visible && lastDocumentVisible && (!powerReady || documentPowerReadNeeded)) {
      documentPowerReadNeeded = false;
      requestNativePowerSnapshot();
    }
  });
  for (const name of ['ipc:window.hidden', 'ipc:window.minimized']) {
    window.addEventListener(name, () => { nativeWindowVisible = false; emitIfChanged('window'); });
  }
  for (const name of ['ipc:window.shown', 'ipc:window.restored', 'ipc:window.maximized', 'ipc:window.summoned']) {
    window.addEventListener(name, () => {
      nativeWindowVisible = true;
      emitIfChanged('window');
      if (!powerReady) requestNativePowerSnapshot();
    });
  }
  window.addEventListener('ipc:window.focus', () => { if (!powerReady) requestNativePowerSnapshot(); });
  emitIfChanged('initial', true);
  requestNativePowerSnapshot();
}
initialize();
export function setNativeWindowVisible(visible: boolean): void {
  initialize();
  const shown = visible && !nativeWindowVisible;
  nativeWindowVisible = visible;
  emitIfChanged('window');
  // App can synchronize visibility without delivering a window event to the shared source.
  if (nativeWindowVisible && (shown || !powerReady)) requestNativePowerSnapshot();
}
export function onUiVisibilityChange(handler: (state: UiVisibilityState, source: UiVisibilitySource) => void): () => void {
  initialize();
  if (typeof window === 'undefined') return () => {};
  const listener = ((event: CustomEvent<UiVisibilityState & { source: UiVisibilitySource }>) => {
    // A preceding listener can synchronously publish a newer visibility edge.
    if (activeVisibilityEvent === event) handler(event.detail, event.detail.source);
  }) as EventListener;
  window.addEventListener(UI_VISIBILITY_EVENT, listener);
  handler(getUiVisibilityState(), 'initial');
  return () => window.removeEventListener(UI_VISIBILITY_EVENT, listener);
}

/** Presentation subscribes to the one native power source. Legacy reader
 * arguments remain signature-compatible but never create another power reader.
 */
export function startUiPowerReconciliation(
  _readSnapshot?: () => Promise<UiCommittedPowerSnapshot | null>,
  _initialSnapshot?: Promise<UiCommittedPowerSnapshot | null>,
): { reconcile: () => void; stop: () => void } {
  initialize();
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { reconcile: () => {}, stop: () => {} };
  }
  stopPowerRead?.();
  let stopped = false;
  let subscribing = true;
  let release: (() => void) | undefined;
  function reconcile(): void {
    if (!stopped) requestSharedPowerLifecycleReconcile('ui-lifecycle');
  }
  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (requestPowerRead === reconcile) requestPowerRead = null;
    if (stopPowerRead === stop) stopPowerRead = null;
    release?.();
  }
  // Cached replay can synchronously replace this owner via a visibility listener.
  requestPowerRead = reconcile; stopPowerRead = stop;
  try {
    release = onSharedPowerLifecycle(state => {
      if (stopped) return;
      powerGeneration = state.generation;
      // Presentation follows system Ready; device input readiness is not a UI gate.
      powerReady = isUiPowerReady(state);
      // The synchronous subscription replay can predate the hidden interval.
      if (!subscribing && powerReady && !documentVisible()) documentPowerReadNeeded = false;
      emitIfChanged('power');
    });
  } catch (error) {
    stop();
    throw error;
  }
  subscribing = false;
  if (stopped) release();
  else reconcile();
  return { reconcile, stop };
}
