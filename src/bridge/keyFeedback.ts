import { nextTick } from 'vue';
import { emitNativeEvent } from './ipc';
import { getSharedPowerLifecycle, sharedPowerWriteScope, type SharedPowerWriteScope } from './powerLifecycleState';
import { isGamepadActivation } from '@/gamepad/activationEvidence';
import { gamepadTargetInCurrentLayer, isControlAvailable, isGamepadFocusCandidate, topGamepadModal } from '@/gamepad/controlScope';

export type KeyFeedbackCue = 'ShowModal' | 'HideModal' | 'ToggleOn' | 'ToggleOff' |
  'SliderUp' | 'SliderDown' | 'ChangeTabs' | 'InnerTabs' | 'DefaultOk' | 'OpenSideMenu' | 'CloseSideMenu' | 'BasicNav' | 'FailedNav';

export type KeyFeedbackSwitchCommit = (value: boolean, accepted: () => void, origin: KeyFeedbackScope | null) => void | Promise<void>;
export type KeyFeedbackTier = 0 | 1 | 2;
export type KeyFeedbackLevel = -1 | KeyFeedbackTier;
export type KeyFeedbackChannel = 'sound' | 'vibration';

export interface KeyFeedbackSettings {
  sound: boolean;
  volume: number;
  soundIntensity?: KeyFeedbackTier;
  vibration: boolean;
  intensity: KeyFeedbackTier;
}

export function readKeyFeedback(value: unknown): KeyFeedbackSettings {
  const data = value && typeof value === 'object' ? value as Partial<KeyFeedbackSettings> : {};
  return {
    sound: data.sound === undefined ? true : data.sound === true,
    volume: typeof data.volume === 'number' && Number.isInteger(data.volume) && data.volume >= 0 && data.volume <= 100
      ? data.volume : data.volume === undefined ? 100 : 0,
    soundIntensity: data.soundIntensity === 0 || data.soundIntensity === 2 ? data.soundIntensity : 1,
    vibration: data.vibration === true,
    intensity: data.intensity === 0 || data.intensity === 2 ? data.intensity : 1,
  };
}

export function keyFeedbackOutputSettings(settings: KeyFeedbackSettings, baseVibration?: number) {
  const scale = 70 + 30 * (settings.soundIntensity ?? 1);
  return { sound: settings.sound, volume: Math.round(settings.volume * scale / 100),
    vibration: settings.vibration, intensity: settings.intensity,
    ...(baseVibration === undefined ? {} : { baseVibration }) };
}

let feedbackDocument = '';
let soundAllowed = false;
let vibrationAllowed = false;
let startupReadbackPending = false;
let unboundPolicy: { settings: KeyFeedbackSettings; edited: boolean; baseVibration?: number } | undefined;
type FeedbackOutputPolicy = ReturnType<typeof keyFeedbackOutputSettings> & { revision: number };
let updateRenderPolicy: ((policy: FeedbackOutputPolicy) => void) | undefined;
let feedbackRevision = 0;
let feedbackBaseVibration: number | undefined;
// Deferred cues also expire when the renderer revokes and restores the same Native scope.
export type KeyFeedbackScope = readonly [...SharedPowerWriteScope,
  overlay: string, presentation: number, windowEpoch: string, admissionRevision: number];
let overlaySession = '';
export function currentOverlaySession(): string { return overlaySession; }
let presentation = 0;
let windowEpoch = '';

function observeWindowEpoch(epoch: unknown): void {
  if (typeof epoch !== 'string' || !/^[1-9]\d{0,19}$/.test(epoch)) return;
  if (epoch.length > windowEpoch.length || (epoch.length === windowEpoch.length && epoch > windowEpoch)) {
    windowEpoch = epoch;
    if (!overlaySession) ++presentation;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('ipc:window.keyFeedbackEpoch', ((event: CustomEvent<{epoch?: string}>) => {
    observeWindowEpoch(event.detail?.epoch);
  }) as EventListener);
  window.addEventListener('ipc:window.overlayPresentation', ((event: CustomEvent<{active?: boolean; session?: string}>) => {
    const session = event.detail?.session;
    const next = event.detail?.active === true && typeof session === 'string' && /^[1-9]\d{0,19}$/.test(session) ? session : '';
    if (overlaySession !== next) { overlaySession = next; ++presentation; }
  }) as EventListener);
  for (const name of ['ipc:window.hidden', 'ipc:window.minimized']) {
    window.addEventListener(name, () => { ++presentation; });
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') ++presentation; });
}

export function recoverKeyFeedbackStartupPolicy(settings: KeyFeedbackSettings, baseVibration?: number): void {
  if (!feedbackDocument) {
    if (!unboundPolicy?.edited) unboundPolicy = { settings, edited: false, baseVibration };
  } else if (startupReadbackPending) {
    publishKeyFeedbackSettings(settings, true, baseVibration);
  }
}

export function bindKeyFeedbackDocument(documentId: string, settings: KeyFeedbackSettings, ordinaryWindowEpoch?: string,
  startup?: { contentReady: boolean; recoverable: boolean; baseVibration?: number;
    updatePolicy: (policy: FeedbackOutputPolicy) => void }): void {
  if (feedbackDocument !== documentId) { ++presentation; feedbackRevision = 0; }
  feedbackDocument = documentId;
  observeWindowEpoch(ordinaryWindowEpoch);
  updateRenderPolicy = startup?.updatePolicy;
  const buffered = startup?.contentReady && (startup.recoverable || unboundPolicy?.edited) ? unboundPolicy : undefined;
  startupReadbackPending = !!startup?.recoverable && !buffered;
  unboundPolicy = undefined;
  const policy = buffered?.settings ?? settings;
  publishKeyFeedbackSettings(policy, false);
  feedbackBaseVibration = startup?.baseVibration ?? buffered?.baseVibration;
  updateRenderPolicy?.({ ...keyFeedbackOutputSettings(policy, feedbackBaseVibration), revision: feedbackRevision });
}

export function publishKeyFeedbackSettings(settings: KeyFeedbackSettings, notifyNative = true, baseVibration?: number): void {
  if (notifyNative) {
    // One verified readback can repair a startup fallback, but never supersede a live edit.
    startupReadbackPending = false;
    if (!feedbackDocument) unboundPolicy = { settings: { ...settings }, edited: true,
      baseVibration: baseVibration ?? unboundPolicy?.baseVibration };
  }
  const allowSound = !!feedbackDocument && settings.sound && settings.volume > 0;
  // A delayed UI acknowledgement must not regain sound after an off/on cycle.
  if (soundAllowed && !allowSound) ++presentation;
  soundAllowed = allowSound;
  vibrationAllowed = !!feedbackDocument && settings.vibration;
  if (notifyNative && feedbackDocument) {
    feedbackBaseVibration = baseVibration ?? feedbackBaseVibration;
    const policy = { ...keyFeedbackOutputSettings(settings, feedbackBaseVibration), revision: ++feedbackRevision };
    updateRenderPolicy?.(policy);
    emitNativeEvent('keyFeedback.settings', { ...policy, document: feedbackDocument });
  }
}

function feedbackPower(): KeyFeedbackScope | null {
  const power = getSharedPowerLifecycle();
  const scope = power?.scopeReadbackPending ? null : sharedPowerWriteScope(power);
  return scope ? [...scope, overlaySession, presentation, overlaySession ? '' : windowEpoch, power?.admissionRevision ?? 0] : null;
}

export function sameKeyFeedbackScope(a: KeyFeedbackScope | null, b: KeyFeedbackScope | null): boolean {
  return !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] &&
    a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6];
}

// Semantic gamepad tasks may run after the Native press that queued them.
// A stale feedback stamp must not stop the business action from navigating.
let inputPower: KeyFeedbackScope | null | undefined;
export function captureKeyFeedbackInputPresentation(): number | null {
  return soundAllowed ? presentation : null;
}

export function withKeyFeedbackInputPower(stamp: unknown, inputOverlay: unknown, action: () => void,
  received = captureKeyFeedbackInputPresentation()): void {
  const previous = inputPower;
  const current = soundAllowed && received === presentation ? feedbackPower() : null;
  inputPower = current && Array.isArray(stamp) && stamp.length === 3 &&
    current[0] === stamp[0] && current[1] === stamp[1] && current[2] === stamp[2] &&
    (current[3] ? current[3] === inputOverlay : inputOverlay === undefined) ? current : null;
  try { action(); } finally { inputPower = previous; }
}

export function captureKeyFeedbackPower(): KeyFeedbackScope | null {
  if (!soundAllowed || document.visibilityState === 'hidden') return null;
  return inputPower === undefined ? feedbackPower() : inputPower;
}

export function captureKeyFeedbackGamepadPower(): KeyFeedbackScope | null {
  return inputPower ?? null;
}

export function captureKeyFeedbackActivationPower(event?: MouseEvent | KeyboardEvent): KeyFeedbackScope | null {
  if (event?.isTrusted) return captureKeyFeedbackPower();
  return event?.type === 'click' && isGamepadActivation(event) ? captureKeyFeedbackGamepadPower() : null;
}

const silentFeedbackTarget = '[hidden], [inert], [aria-hidden="true"], [data-key-feedback-silent]';
const silentNavigationTarget = '[hidden], [inert], [aria-hidden="true"], [data-key-feedback-silent]:not([data-key-feedback-silent="navigation-only"])';

// The Native editor takes over presentation, so pass the activation, not a sound event.
export function keyFeedbackNativeActivation(event: MouseEvent) {
  const scope = captureKeyFeedbackActivationPower(event);
  const target = event.currentTarget;
  if (!scope || !(target instanceof Element) || target.closest(silentFeedbackTarget)) return undefined;
  const [generation, suspendSerial, notificationSequence, overlay, , epoch] = scope;
  return { document: feedbackDocument, power: [generation, suspendSerial, notificationSequence],
    ...(overlay ? { overlay } : epoch ? { windowEpoch: epoch } : {}) };
}

export function sendKeyFeedback(cue: KeyFeedbackCue, target?: Element | null, origin?: KeyFeedbackScope | null): void {
  if (!soundAllowed || document.visibilityState === 'hidden' ||
      (target && (!target.isConnected || target.closest(cue === 'BasicNav' ? silentNavigationTarget : silentFeedbackTarget)))) return;
  const scope = origin === undefined ? captureKeyFeedbackPower() : origin;
  if (!scope || ((origin !== undefined || inputPower !== undefined) && !sameKeyFeedbackScope(scope, feedbackPower()))) return;
  const [generation, suspendSerial, notificationSequence, overlay, , epoch] = scope;
  emitNativeEvent('keyFeedback.sound', { cue, document: feedbackDocument,
    power: [generation, suspendSerial, notificationSequence], ...(overlay ? { overlay } : epoch ? { windowEpoch: epoch } : {}) });
}

/** Focus callbacks may synchronously open a new layer or disable the target. */
export function feedbackOnGamepadFocusMove(previous: Element | null, target: HTMLElement,
  power = captureKeyFeedbackPower()): void {
  if (!soundAllowed || !power || target === previous || (target.getRootNode() as Document | ShadowRoot).activeElement !== target ||
      target.closest('[data-gp-disable-nav-sounds]') || !isGamepadFocusCandidate(target) || !gamepadTargetInCurrentLayer(target)) return;
  sendKeyFeedback('BasicNav', target, power);
}

/** An explicit return is handled only when its destination owns the active layer. */
export function feedbackOnGamepadReturn(target: HTMLElement | null, focus: (target: HTMLElement) => boolean,
  power = captureKeyFeedbackGamepadPower()): boolean {
  if (!target || !gamepadTargetInCurrentLayer(target) || !isGamepadFocusCandidate(target)) return false;
  const previous = (target.getRootNode() as Document | ShadowRoot).activeElement;
  if (target === previous) return false;
  if (focus(target)) feedbackOnGamepadFocusMove(previous, target, power);
  return true;
}

export function feedbackOnChange<T>(event: MouseEvent, cue: 'ChangeTabs' | 'InnerTabs' | 'DefaultOk' | 'switch', expected: T,
  read: () => T, apply: () => void | Promise<void>): void | Promise<void> {
  const owner = controlChangeOwner(event);
  if (!owner) return;
  const power = captureKeyFeedbackActivationPower(event);
  if (!power || read() === expected) return apply();
  const finish = () => {
    if (read() === expected && stillOwnsControlChange(owner)) {
      sendKeyFeedback(cue === 'switch' ? expected ? 'ToggleOn' : 'ToggleOff' : cue, owner.target, power);
    }
  };
  const pending = apply();
  if (pending) return pending.then(finish);
  finish();
}

function visibleFeedbackTarget(target: HTMLElement): boolean {
  return target.getClientRects().length > 0 && getComputedStyle(target).visibility === 'visible';
}

function controlChangeOwner(event: MouseEvent) {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement) || !target.isConnected || !isControlAvailable(target)) return;
  const root = target.getRootNode() as Document | ShadowRoot;
  const modal = topGamepadModal(root);
  // Keyboard activation can still reach a covered control with old DOM focus.
  if (gamepadTargetInCurrentLayer(target, modal)) return { target, root, modal };
}

function stillOwnsControlChange({ target, root, modal }: NonNullable<ReturnType<typeof controlChangeOwner>>): boolean {
  return target.getRootNode() === root && visibleFeedbackTarget(target) &&
    topGamepadModal(root) === modal && gamepadTargetInCurrentLayer(target, modal);
}

/** Null rejects the action; a silent receipt still allows a valid action. */
export function captureKeyFeedbackControlChange(event: MouseEvent): ((cue: KeyFeedbackCue) => void) | null {
  const owner = controlChangeOwner(event);
  if (!owner) return null;
  let power = owner.target.closest(silentFeedbackTarget) ? null : captureKeyFeedbackActivationPower(event);
  return cue => {
    const origin = power;
    power = null;
    if (origin && stillOwnsControlChange(owner)) sendKeyFeedback(cue, owner.target, origin);
  };
}

// A teleported popup cannot inherit the opener's DOM feedback exclusions.
export function captureKeyFeedbackPopupActivation(event: MouseEvent): KeyFeedbackScope | null {
  const power = captureKeyFeedbackActivationPower(event);
  const target = event.currentTarget;
  return power && target instanceof HTMLElement && visibleFeedbackTarget(target) &&
    !target.closest('[hidden], [inert], [aria-hidden="true"], [data-key-feedback-silent], [aria-disabled="true"], :disabled') ? power : null;
}

/** A delayed action owns its cue only while the originating control still owns the presentation. */
export function captureKeyFeedbackAction(event: MouseEvent, cue: 'DefaultOk' | 'InnerTabs' | 'ToggleOn' | 'ToggleOff' = 'DefaultOk'): (() => void) | undefined {
  const scope = captureKeyFeedbackPopupActivation(event);
  if (!scope) return;
  const target = event.currentTarget as HTMLElement;
  const root = target.getRootNode() as Document | ShadowRoot;
  const modal = topGamepadModal(root);
  if (!gamepadTargetInCurrentLayer(target, modal)) return;
  let pending = true;
  return () => {
    if (!pending) return;
    pending = false;
    if (target.getRootNode() === root && visibleFeedbackTarget(target) && topGamepadModal(root) === modal &&
        gamepadTargetInCurrentLayer(target, modal)) {
      sendKeyFeedback(cue, target, scope);
    }
  };
}

export function feedbackOnSwitch(event: MouseEvent, expected: boolean, read: () => boolean,
  commit: KeyFeedbackSwitchCommit): void | Promise<void> {
  const owner = controlChangeOwner(event);
  if (!owner) return;
  const { target } = owner;
  const power = target.closest(silentFeedbackTarget) ? null : captureKeyFeedbackActivationPower(event);
  let pending = !!power && read() !== expected;
  return commit(expected, () => {
    if (!pending) return;
    pending = false;
    void nextTick(() => {
      if (read() === expected && stillOwnsControlChange(owner)) {
        sendKeyFeedback(expected ? 'ToggleOn' : 'ToggleOff', target, power);
      }
    });
  }, power);
}

// Popup owners call these at presentation and at the decision to dismiss.
// No observer, timer, or teardown event can manufacture a cue.
export function createPopupKeyFeedback(kind: 'modal' | 'menu' = 'modal') {
  let presented: { panel: HTMLElement; power: KeyFeedbackScope } | null = null;
  function ownsLayer(panel: HTMLElement): boolean {
    return topGamepadModal(panel.getRootNode() as Document | ShadowRoot) === panel;
  }
  function visible(panel: HTMLElement): boolean {
    if (!soundAllowed || document.visibilityState === 'hidden' || !panel.isConnected ||
        panel.closest('[inert], [aria-hidden="true"], [data-key-feedback-silent]')) return false;
    const rect = panel.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(panel).visibility === 'visible';
  }
  return {
    show(panel: HTMLElement | null, power = captureKeyFeedbackPower()) {
      if (!panel || !power || !sameKeyFeedbackScope(power, feedbackPower()) || presented?.panel === panel || !visible(panel)) return;
      presented = { panel, power };
      // A covered opening never replays. A later explicit dismissal can still own its own cue.
      if (ownsLayer(panel)) sendKeyFeedback(kind === 'modal' ? 'ShowModal' : 'OpenSideMenu', panel, power);
    },
    close(userDismissed: boolean, power?: KeyFeedbackScope | null) {
      const entry = presented;
      presented = null;
      if (userDismissed && entry &&
          sameKeyFeedbackScope(entry.power, power === undefined ? captureKeyFeedbackPower() : power) &&
          visible(entry.panel) && ownsLayer(entry.panel)) {
        sendKeyFeedback(kind === 'modal' ? 'HideModal' : 'CloseSideMenu', entry.panel, entry.power);
      }
    },
  };
}

export function acceptKeyFeedbackConfirm(uiSeq: number, provenance: Record<string, unknown>): void {
  if (!vibrationAllowed || provenance.keyFeedbackConfirm !== true || typeof provenance.session !== 'string' ||
      !Number.isSafeInteger(uiSeq) || uiSeq < 1 || document.visibilityState === 'hidden') return;
  if (!feedbackPower()) return;
  emitNativeEvent('keyFeedback.confirm', { uiSeq, session: provenance.session, document: feedbackDocument });
}
