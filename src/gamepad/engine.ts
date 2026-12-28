// [AI:UI:GAMEPAD] UI修改须考虑1280×720与1280×800；方向按视觉同行/相邻行自然移动，内容边缘停止，不混入左侧导航。
// 启用控件可到达、可返回，滚动后焦点完整可见；隐藏/禁用项不抢焦点，下拉/滑块/弹窗沿既有确认与返回动作。
// 这里是实际导航实现；用户行为说明只提醒检查目标，不替代寻路算法。相关现有夹具见 tools/ymcc_sim/global/ui-navigation/。
import { performancePanelTarget } from './performanceNavigation';
import { EDIT_REPEAT_BASE_MS, editRepeatInterval, editRepeatRate, heldEditSteps } from './sliderRepeat';
import { emitNativeEvent, isNativeRuntime } from '@/bridge/ipc';
import { acceptKeyFeedbackConfirm, captureKeyFeedbackInputPresentation, captureKeyFeedbackPower, feedbackOnGamepadFocusMove, sendKeyFeedback, withKeyFeedbackInputPower } from '@/bridge/keyFeedback';
import { watchMouseModeState } from '@/bridge/mouseModeState';
import { captureSharedPowerPublicationPermit, gamepadUiActionPowerCurrent, getSharedPowerLifecycle, gyroTelemetryReceiptCurrent, isSharedPowerLifecycleAdmitted, isUiPowerReady, onSharedPowerLifecycle,
  requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from '@/bridge/powerLifecycleState';
// gamepad/engine.ts — 手柄全量导航引擎（对齐 PLAN §五）
//
// Native Raw Input/XInput supplies page actions; this module maps those
// actions to DOM geometry and unified dispatch for the page UI.
// 无手柄时引擎静默，不影响纯鼠标用户。
//
// 按键映射（Xbox 360 / XInput STANDARD GAMEPAD）：
//   LB(4)/RB(5)    → 切换上/下一页
//   A(0)           → 确认/点击/切换
//   B(1)           → 取消/blur
//   Y(3)           → 全局编辑游戏识别名单
//   X(2)           → 不参与 YeManCC 统一页面调度
//   Start(9)       → 仅当前页面明确接管的动作（无全局调试面板绑定）
//   D-pad/左摇杆   → 页面内焦点移动（空间导航）
//   LT(6)/RT(7)/←→ → 滑块微调（仅 A 进入“编辑模式”后；未进入时方向键只移动焦点）
import { ROUTES } from '@/router';
import { isRadialTestingEnabled } from '@/radial/testingState';
import { isNavigationFailure, type Router } from 'vue-router';
import { summonGet, type GamepadSettings } from '@/bridge/yeman';
import { isUiVisible, onUiVisibilityChange, getUiVisibilityState } from '@/bridge/uiLifecycle';
import { focusGamepadElement, setGamepadFocused, recoverGamepadFocus } from '@/gamepad/focus';
import { enqueueGamepadTaskDetached, gamepadSerialPending } from '@/gamepad/serial';
import { reportFrontendTrace, observeGamepadOverlaySessionEntry } from '@/robust/frontendDiagnostics';
import { residentNavigationRoutes } from '@/bridge/residentNavigation';
import { spatialNavigationTarget, createSpatialMeasurements, type SpatialMeasurements } from '@/gamepad/spatial';
import { InputOwnerRuntime, type RuntimeStopReason } from '@/bridge/inputOwnerRuntime';
import { withGamepadActivation } from '@/gamepad/activationEvidence';
import { GAMEPAD_DROPDOWN_MENU, gamepadTargetInCurrentLayer, isGamepadFocusCandidate, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';

export interface GamepadEngineOptions {
  router: Router;
  onAction?: (label: string) => void;
}

// 可聚焦元素选择器（需与各 View 的 tabindex 配合）。
// 带 data-gp-ignore 的元素被排除——用于左侧 NavRail 的页面图标/刷新/退出，避免上下左右误切页/退出。
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]), [tabindex]:not([tabindex="-"]):not([tabindex="-1"]):not([data-gp-ignore]), input:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]), select:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]), details > summary:first-of-type:not([tabindex="-1"]):not([data-gp-ignore])';
const CONFIRMABLE = 'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="switch"], [role="option"], .dd-option, input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"]';

let rafId = 0;
let prevButtons: boolean[] = [];
let prevAxes: number[] = [];
// Per-frame snapshots intentionally follow the legacy engine semantics. This
// keeps edge detection stable across summon, visibility and reconnect resets.
let lastNav = 0;
let lastPageSwitch = -Infinity; // 切页冷却（防止连按卡顿）
const PAGE_SWITCH_COOLDOWN = 100; // ms，原 400ms 过严致连按 LB/RB 丢按；降到 100ms 使快速切页（含切到 TDP）每次都生效
const NAV_REPEAT_BASE = 220; // ms：普通空间导航重复间隔
const FAN_NODE_EDIT_REPEAT = EDIT_REPEAT_BASE_MS; // Armed nodes repeat one edit step, with a linearly shorter interval.
// 滑块线性加速：按住越久步长越大、间隔越短
let sliderAccelStart = 0;  // 本次按住起始时间（用于线性加速）
let sliderRepeatInput: HTMLInputElement | null = null, nativeSliderEditInput: HTMLInputElement | null = null;
let sliderRepeatDirection = 0;
let sliderLastApply = 0;   // 上次应用加速步进的时间
const SLIDER_REPEAT_BASE = 150; // ms：基础重复间隔（原 45，放慢 30%+，短按只调 1 次）
const SLIDER_REPEAT_MIN  = 40;  // ms：最快重复间隔（原 16，放慢）
const SLIDER_ACCEL_DELAY = 500; // ms：起跳后多久才开始加速（原 350）
const SLIDER_ACCEL_STEP  = 400; // ms：每过这么久步长 +1（原 280）
const SLIDER_ACCEL_CAP   = 12;  // 单帧最大步长（原 20）
let gamepadConnected = false; // 追踪手柄连接状态
let lastPadTs = 0;   // 上一帧手柄读数时间戳（用于检测唤醒后冻结快照）
let stuckSince = 0;  // 读数停滞起始时间
let sliderEditMode: HTMLInputElement | null = null; // Only the range armed by A owns directional edits.
let testMode = false;       // 手柄测试模式：仅显示/检测输入，不操作程序 UI
let testBHoldStart = 0;     // 测试模式中 B 按住退出计时
const TEST_B_HOLD_MS = 3000;
let gamepadSettingsEventRevision = 0;
let gpSettings: GamepadSettings = {
  enabled: true,
  bDoubleMinimize: true,
  startDoubleF7: false,
  tdpShortcut: true,
  fpsShortcut: true,
  killGame: true,
  openKeyboard: true,
  returnDesktop: true,
  mouseToggle: true,
  mouseBackend: 'ymcc',
};
// 快捷应用「模拟鼠标」开启时：屏蔽内页按键选择/功能（上下导航、A/X），
// 保留 LR 切页、B 返回和 Y 编辑游戏；只消费统一准入后的鼠标状态。
let mouseModeSuppress = false;
let mouseModePowerKey: string | undefined;
let pendingMouseMode: { on: boolean; scope: SharedPowerWriteScope } | undefined;
function inputPowerScopeFloor(power: SharedPowerLifecycleSnapshot | null): SharedPowerWriteScope {
  return [power?.generation ?? 0, power?.suspendSerial ?? 0, power?.observedNotificationSequence ?? 0];
}
function reconcilePendingMouseMode(power: SharedPowerLifecycleSnapshot | null,
    scope = isUiPowerReady(power) ? sharedPowerWriteScope(power) : null): void {
  if (pendingMouseMode) {
    const pending = pendingMouseMode;
    if (scope?.every((part, index) => part === pending.scope[index])) {
      pendingMouseMode = undefined;
      if (!power?.publicationAdmissionReused) {
        mouseModeSuppress = pending.on;
        mouseModePowerKey = sharedPowerOperationKey(power);
      }
    } else if (inputPowerScopeFloor(power).some((part, index) => part > pending.scope[index])) {
      pendingMouseMode = undefined;
    }
  }
}
export function isMouseModeSuppressed(): boolean {
  if (isNativeRuntime !== true) return mouseModeSuppress;
  const power = getSharedPowerLifecycle();
  const scope = isUiPowerReady(power) ? sharedPowerWriteScope(power) : null;
  reconcilePendingMouseMode(power, scope);
  return mouseModeSuppress && mouseModePowerKey !== undefined && scope !== null &&
    mouseModePowerKey === sharedPowerOperationKey(power);
}
let startUsedAsModifier = false; // Start 键是否在本轮按住中被用作快捷调节修饰键

let inlineEditElement: HTMLElement | null = null;
let inlineEditDirectionKey = '';
let inlineEditStartedAt = 0;
let inlineEditLastRepeatAt = 0;

function resetInlineEditCadence(): void {
  inlineEditElement = null;
  inlineEditDirectionKey = '';
  inlineEditStartedAt = 0;
  inlineEditLastRepeatAt = 0;
}

function keepFanNodeEditorIn(modal?: HTMLElement | null, hasDropdown?: boolean): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  let editor = active?.closest<HTMLElement>(
    '[data-gp-inline-edit-scope="fan-curve-node"].edit-armed, ' +
    '[data-gp-inline-edit-active="true"][data-gp-inline-edit-scope="fan-curve-node"]',
  );
  if (!editor) {
    // WebView2 can briefly report a different focus while Vue renders A's edit marker.
    const candidates = document.querySelectorAll<HTMLElement>(
      '[data-gp-inline-edit-scope="fan-curve-node"][data-gp-inline-edit-active="true"], ' +
      '[data-gp-inline-edit-scope="fan-curve-node"][aria-pressed="true"], ' +
      '[data-gp-inline-edit-scope="fan-curve-node"].edit-armed',
    );
    editor = Array.from(candidates).find(el => isGamepadFocusCandidate(el));
  }
  if (!editor) return null;
  const layer = modal === undefined ? topGamepadModal(document) : modal;
  if ((!layer || layer.contains(editor)) && !(hasDropdown ?? !!openGamepadDropdown(layer)) &&
      isGamepadFocusCandidate(editor)) return editor;
  editor.dispatchEvent(new Event('gp:inline-edit-cancel'));
  resetInlineEditCadence();
  return null;
}

function fanNodeEditRepeatInterval(element: HTMLElement | null, now: number, directionKey: string): number {
  if (!element || directionKey === '') {
    resetInlineEditCadence();
    return FAN_NODE_EDIT_REPEAT;
  }
  if (element !== inlineEditElement || directionKey !== inlineEditDirectionKey) {
    inlineEditElement = element;
    inlineEditDirectionKey = directionKey;
    inlineEditStartedAt = now;
    inlineEditLastRepeatAt = now;
  }
  const configured = Number(element.dataset.gpInlineEditRepeatMs);
  return editRepeatInterval(now - inlineEditStartedAt, configured > 0 ? configured : FAN_NODE_EDIT_REPEAT);
}

// ── LB/RB 切页防误触（LB+RB 呼出组合）──
// 切页由按下边沿触发，而默认呼出是“按住 LB+RB 250 ms”。若按下瞬间直接切页，
// 呼出组合按住期间会把页面切走。因此改为挂起一帧裁决：
// 按下 LB/RB 先不切页，下一帧看另一键是否也已按下（组合）→ 取消；否则执行切页。
let lbNavPending = false; // LB 按下边沿待裁决
let rbNavPending = false; // RB 按下边沿待裁决
let summonSuppress = false; // 呼出后直到 LB/RB 全释放前抑制切页（呼出动作本身不产生页面移动）
let shoulderReleaseLockUntil = 0; // 组合键松开后的防抖窗口，丢弃释放抖动产生的单键边沿
const SUMMON_POST_RELEASE_LOCKOUT_MS = 100;
// Native focus and WebView2 compositor visibility settle independently. Keep
// a short, cancellable focus session so a summon that races a restore/repaint
// cannot leave the DOM without a gamepad focus target.
let summonFocusGeneration = 0;
let summonFocusTimers: number[] = [];

let engineOpts: GamepadEngineOptions | null = null; // 供连接/可见/唤醒事件重启循环使用
let noPadStreak = 0;       // 连续无手柄帧计数（Grace 防瞬时断连误杀）
const NO_PAD_GRACE = 30;   // 约 0.5s@60fps：连续这么多帧无手柄才停止循环
let summonActive = false;  // 呼出后置 true：强制视为可见，直到窗口再次隐藏（绕开 WebView2 可见态未及时刷新）
let nativeUiInputActive = false;
let overlayPresentationActive = false;
let overlayPresentationSession = "";
// Native is the sole physical-input reader.  Keep its connection snapshot
// here so visibility/recovery decisions do not fall back to the browser
// Gamepad API (which is intentionally not an acquisition path in WebView2).
let nativePadConnected = false;
type NativePadPresence = { connected: boolean; scope: SharedPowerWriteScope; publication: number };
let nativePadPresence: (NativePadPresence & { admissionRevision: number }) | null = null;
let pendingNativePadPresence: NativePadPresence | null = null;
// This is a native decision mirror, not a second gate. While true the
// renderer only advances its browser snapshot and never dispatches actions;
// YeManCC native has already forwarded the semantic action to the child.
let nativeChildInputOwned = false;
// A queued action belongs to one uninterrupted ownership interval. Comparing
// only the final owner misses a handoff and return while the serial lane waits.
let nativeUiOwnerInterval = {};
// A physical-only summon must tolerate the transient WM_KILLFOCUS generated
// while WebView2/ROG compositor focus is settling. Treat blur as a terminal
// owner boundary only after the canonical InputHost has actually admitted a
// virtual target; ordinary XInput UI navigation must remain usable.
let inputHostTargetActiveScope: string | undefined;
function inputHostTargetActiveCurrent(): boolean {
  if (!inputHostTargetActiveScope) return false;
  if (isNativeRuntime !== true) return inputHostTargetActiveScope === 'browser';
  const power = getSharedPowerLifecycle();
  return isUiPowerReady(power) && inputHostTargetActiveScope === sharedPowerOperationKey(power);
}
const inputOwnerRuntime = new InputOwnerRuntime();
function publishOwnerTrace(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('input:owner-trace', { detail: inputOwnerRuntime.snapshot() }));
}
// ── 手柄准入链取证（2026-09-16 用户批准「先稳固证据」）──
// 目的：定位"开启 YMCC 后手柄卡住（鼠标正常）"的静默丢弃/排队点。只读诊断，
// 不改任何准入/行为：入口门、执行门、切页 push 前后各留一行，走现成
// reportFrontendTrace → native diagnostics.frontendTrace → frontend-trace(.detail).log
// （含 native 侧 time/gpuMode/nativeGeneration）。与 fan-api.log 的阶段时间可直接对拍。
let gamepadTraceSeq = 0;
function gamepadGateSnapshot(): Record<string, unknown> {
  const ui = getUiVisibilityState();
  const owner = inputOwnerRuntime.snapshot();
  return {
    docVis: typeof document === 'undefined' ? 'n/a' : document.visibilityState,
    uiVisible: ui.visible,
    nativeWinVisible: ui.nativeWindowVisible,
    powerReady: ui.powerReady,
    owner: owner.owner,
    epoch: owner.epoch,
    rearm: owner.rearmRequired,
    sourceAdmission: owner.sourceAdmission,
    sourcePresent: owner.sourcePresent,
    childOwned: nativeChildInputOwned,
    summon: summonActive,
    testMode,
    engineReady: engineOpts != null,
    qPending: gamepadSerialPending(),
    qSeq: ++gamepadTraceSeq,
    t: Math.round(performance.now()),
  };
}
function traceGamepadAdmission(stage: string, action: string, detail: Record<string, unknown> = {}): void {
  try {
    reportFrontendTrace('gamepad-admission', { stage, action, ...gamepadGateSnapshot(), ...detail });
  } catch {
    // 诊断绝不能成为新的失败源。
  }
}
type NativeUiActionLink = Readonly<{ schema: 1; session: string; sequence: number }>;
function hasNativeUiActionIdentity(uiSeq: number, session: unknown): session is string {
  return typeof session === 'string' && session.length <= 31 && /^[1-9][0-9]{0,9}:[1-9][0-9]{0,19}$/.test(session) && Number.isSafeInteger(uiSeq) && uiSeq > 0;
}
function nativeUiActionLink(uiSeq: number, prov: Record<string, unknown>): NativeUiActionLink | undefined {
  const session = prov.session;
  if (hasNativeUiActionIdentity(uiSeq, session)) {
    return { schema: 1, session, sequence: uiSeq };
  }
}
function traceNativeGamepadAction(stage: string, action: string, uiSeq: number, prov: Record<string, unknown>, detail: Record<string, unknown>): void {
  const link = nativeUiActionLink(uiSeq, prov);
  traceGamepadAdmission(stage, action, link ? { ...detail, uiActionLink: link } : detail);
}
// Lifecycle calls only; never add this to semanticAction or a frame loop.
// after-call is a returned mirror snapshot, not Native admission or delivery.
function traceGamepadOwnerResult(transition: 'start' | 'stop' | 'summon' | 'source-inserted' | 'source-removed', trigger: string, reason?: RuntimeStopReason): void {
  traceGamepadAdmission('owner-result', '', {
    ownerTransitionSchema: 1, phase: 'after-call', transition, trigger,
    ...(reason ? { reason } : {}),
  });
}
// GP-UIINPUT-2: preserve the operator-confirmed GP-UIINPUT-1 duplicate-event guard.
let lastUiActionKey = '';
// Native assigns a process-session sequence once per action, including repeats.
// Keep a fixed recent window: an intervening move must not make a replayed
// confirm actionable. Do not reject previously unseen out-of-order events.
const recentUiActionKeys = new Array<string>(32);
let recentUiActionCursor = 0;
function isDuplicateUiAction(prov: Record<string, unknown>, uiSeq: number): boolean {
  if (!uiSeq) return false;
  const key = `${String(prov.session ?? '')}:${uiSeq}`;
  if (key === lastUiActionKey) return true;
  if (hasNativeUiActionIdentity(uiSeq, prov.session)) {
    if (recentUiActionKeys.includes(key)) return true;
    recentUiActionKeys[recentUiActionCursor] = key;
    recentUiActionCursor = (recentUiActionCursor + 1) % recentUiActionKeys.length;
  }
  lastUiActionKey = key;
  return false;
}
type NativeUiAction =
  | 'page-prev' | 'page-next' | 'confirm' | 'back' | 'edit-game'
  | 'debug' | 'nav-left' | 'nav-right' | 'nav-up' | 'nav-down'
  | 'slider-decrease' | 'slider-increase';

// 是否有任意已连接手柄
function padPresenceMatchesPower(receipt: NativePadPresence, power: SharedPowerLifecycleSnapshot | null): boolean {
  const scope = isUiPowerReady(power) ? sharedPowerWriteScope(power) : null;
  return !!scope && scope.every((part, index) => part === receipt.scope[index]) &&
    typeof power?.publicationRevision === 'number' && receipt.publication <= power.publicationRevision;
}
function applyPadConnection(connected: boolean): void {
  nativePadConnected = connected;
  if (connected) {
    if (engineOpts && browserLoopAllowed()) ensureLoop(engineOpts);
  } else if (!summonActive) {
    gamepadConnected = false;
    stopGamepadLoop();
  }
}
function reconcileNativePadPresence(power: SharedPowerLifecycleSnapshot | null): void {
  const receipt = pendingNativePadPresence;
  if (!receipt) return;
  if (inputPowerScopeFloor(power).some((part, index) => part > receipt.scope[index])) {
    pendingNativePadPresence = null;
    return;
  }
  applyCurrentPadReceipt(receipt, power);
}
function applyCurrentPadReceipt(receipt: NativePadPresence, power: SharedPowerLifecycleSnapshot | null): void {
  if (!padPresenceMatchesPower(receipt, power)) return;
  pendingNativePadPresence = null;
  if (power?.publicationAdmissionReused) return;
  const admissionRevision = power?.admissionRevision ?? 0;
  if (receipt !== nativePadPresence || nativePadPresence.admissionRevision !== admissionRevision) {
    nativePadPresence = { ...receipt, admissionRevision };
  }
  applyPadConnection(receipt.connected);
}
function hasConnectedPad(): boolean {
  if (!isNativeRuntime) return nativePadConnected;
  const power = getSharedPowerLifecycle();
  return !!nativePadPresence?.connected && !power?.publicationAdmissionReused &&
    nativePadPresence.admissionRevision === (power?.admissionRevision ?? 0) &&
    padPresenceMatchesPower(nativePadPresence, power);
}

// Native owns the controller state in every visibility state. The renderer
// only consumes native actions and never polls a browser controller snapshot.
function browserLoopAllowed(): boolean {
  return summonActive || (
    document.visibilityState === 'visible' && isUiVisible()
  );
}

// 若循环未运行则启动（幂等）：用于连接/可见/唤醒事件拉起
function ensureLoop(_opts: GamepadEngineOptions) {
  // The native-only input path has no browser pad provider (getPad is null).
  // A native snapshot must not restart a 30-frame empty RAF polling burst;
  // frequent snapshots otherwise keep renderer/compositor awake forever.
  // Semantic UI actions stay event-driven through gamepad.ui-input. Separate
  // bounded summon/focus RAF callbacks are not affected by this boundary.
  stopGamepadLoop();
}

// 监听手柄连接/断开事件（某些 WebView2 版本需要此触发轮询）
if (typeof window !== 'undefined') {
  window.addEventListener('gp:slider-edit-start', syncNativeSliderEdit);
  window.addEventListener('gp:slider-edit-end', endNativeSliderEdit);
  window.addEventListener('gp:slider-edit-cancel', endNativeSliderEdit);
  window.addEventListener('gp:slider-edit-invalidated', invalidateSliderEdit);
  // Native publishes one coherent XInput/ROG snapshot.  This is only a
  // renderer-side readiness mirror; it does not read the device or create a
  // second input loop.  It also provides the missing restart/stop signal for
  // the semantic UI loop after show/hide, reconnect and resume.
  window.addEventListener('ipc:gamepad.state', ((e: CustomEvent<{
    connected?: boolean; inputReceiptPowerScope?: unknown; inputReceiptPowerPublicationRevision?: unknown;
  }>) => {
    const connected = e.detail?.connected === true;
    if (!isNativeRuntime) { applyPadConnection(connected); return; }
    const wire = e.detail?.inputReceiptPowerScope;
    const publication = e.detail?.inputReceiptPowerPublicationRevision;
    if (!Array.isArray(wire) || wire.length !== 3 || wire[0] <= 0 ||
        wire.some(part => !Number.isSafeInteger(part) || part < 0) ||
        typeof publication !== 'number' || !Number.isSafeInteger(publication) || publication < 0) return;
    const power = getSharedPowerLifecycle();
    const floor = inputPowerScopeFloor(power);
    const newest = pendingNativePadPresence ?? nativePadPresence;
    const scope: SharedPowerWriteScope = newest && newest.scope.every((part, index) => part === wire[index])
      ? newest.scope : [wire[0], wire[1], wire[2]];
    if (scope.some((part, index) => part < floor[index] || (newest && part < newest.scope[index])) ||
        (newest && publication < newest.publication)) return;
    // Native coalesces unchanged snapshots. Hold one ahead-of-Ready receipt
    // so a later power publication can settle it without a second pad event.
    const newScope = scope.some((part, index) => part > floor[index]);
    const requestReadback = newScope && !pendingNativePadPresence?.scope.every((part, index) => part === scope[index]);
    pendingNativePadPresence = newest && newest.scope === scope && newest.connected === connected && newest.publication === publication
      ? newest : { connected, scope, publication };
    applyCurrentPadReceipt(pendingNativePadPresence, power);
    if (requestReadback) requestSharedPowerLifecycleScopedReadback(scope);
  }) as EventListener);
  // 插入/切换手柄 → 立即重启循环
  window.addEventListener('native-pad-added', () => {
    // HC source insert is only a fresh candidate; it must not silently
    // rearm the prior owner/epoch.
    inputOwnerRuntime.sourceInserted();
    traceGamepadOwnerResult('source-inserted', 'native-pad-added');
    publishOwnerTrace();
    gamepadConnected = true;
    if (engineOpts && browserLoopAllowed()) ensureLoop(engineOpts);
  });
  // 断开 → 若已无任何手柄仍连着，停止循环（省 CPU）；仍有其他手柄则保留
  window.addEventListener('native-pad-removed', () => {
    // HC physical-source removal is not a virtual-target/backend release:
    // suppress only source publication and wait for an explicit rearm.
    inputOwnerRuntime.sourceRemoved();
    traceGamepadOwnerResult('source-removed', 'native-pad-removed');
    publishOwnerTrace();
    if (!hasConnectedPad()) {
      gamepadConnected = false;
      stopGamepadLoop();
    }
  });
  window.addEventListener('ipc:gamepad.ui-input', ((e: CustomEvent<{
    action?: string; uiSeq?: number; repeat?: boolean; heldMs?: number; provenance?: Record<string, unknown>;
  }>) => {
    const action = e.detail?.action as NativeUiAction | undefined;
    const uiSeq = typeof e.detail?.uiSeq === 'number' ? e.detail.uiSeq : 0;
    const prov = e.detail?.provenance ?? {};
    const ownerAtEntry = nativeUiOwnerInterval;
    const overlayAtEntry=overlayPresentationSession;
    const overlayActiveAtEntry=overlayPresentationActive;
    const overlayEntryRejected=overlayActiveAtEntry ? prov.overlaySession!==overlayAtEntry : typeof prov.overlaySession==='string';
    observeGamepadOverlaySessionEntry(overlayActiveAtEntry,overlayEntryRejected);
    if(overlayEntryRejected)return;
    // 取证（2026-09-16 用户批准）：page-prev/page-next 是"卡住"症状的本体，
    // 对其入口/执行逐条留痕；其余动作只在被丢弃时留痕，避免刷屏。
    const traceable = action === 'page-prev' || action === 'page-next';
    if (!engineOpts || !action || testMode) {
      // 原先此处为静默 return（无任何日志），是排查盲点：入口门丢弃必须留痕。
      if (action) traceNativeGamepadAction('entry-drop', action, uiSeq, prov, { entryGate: !engineOpts ? 'engine-not-ready' : 'test-mode' });
      return;
    }
    // The native event can already be queued when blur/hidden/close advances
    // the renderer epoch. Capture the admission tuple at enqueue time and
    // re-check it at execution time so a stale semantic action cannot run
    // after ownership has been revoked.
    const entryPower = getSharedPowerLifecycle();
    if (isNativeRuntime === true && !gamepadUiActionPowerCurrent(prov, entryPower)) {
      traceNativeGamepadAction('entry-drop', action, uiSeq, prov, { entryGate: 'power-scope-changed' });
      return;
    }
    // Native A/B are press edges. A held replay must not reach a newly
    // exposed layer, even if it carries a fresh sequence number.
    if (e.detail.repeat === true && (action === 'back' || action === 'confirm')) return;
    nativeUiInputActive = true;
    const admission = inputOwnerRuntime.semanticAction();
    const feedbackPresentation = captureKeyFeedbackInputPresentation();
    publishOwnerTrace();
    if (traceable) traceNativeGamepadAction('entry-pass', action, uiSeq, prov, { admissionEpoch: admission.epoch });
    enqueueGamepadTaskDetached(() => {
      const current = inputOwnerRuntime.snapshot();
      // `InputOwnerRuntime` is an observability mirror, not the native
      // admission authority. A normal visible YMCC window starts in the
      // mirror's game-consumer state, yet native UI semantic actions are
      // still valid; only a lifecycle epoch change, hidden UI, or child-owner
      // handoff must cancel this queued action.
      // Capture only operands reached by the original short-circuit decision.
      const executionOverlayMismatch=overlayPresentationSession!==overlayAtEntry;
      let executionEpochMismatch: boolean | null=null;
      let executionLoopAllowed: boolean | null=null;
      let executionChildOwned: boolean | null=null;
      if (executionOverlayMismatch || (executionEpochMismatch=current.epoch !== admission.epoch) ||
          !(executionLoopAllowed=browserLoopAllowed()) || (executionChildOwned=nativeChildInputOwned)) {
        // 执行门丢弃：区分 epoch 漂移 / 可见性门 / 子窗口接管，逐项留痕。
        traceNativeGamepadAction('exec-drop', action, uiSeq, prov, {
          execGuard: { schema: 1, scope: 'original-short-circuit-at-execution;null=not-evaluated',
            overlaySessionMatch: !executionOverlayMismatch, epochMatch: executionEpochMismatch===null?null:!executionEpochMismatch,
            loopAllowed: executionLoopAllowed, childOwned: executionChildOwned },
          admissionEpoch: admission.epoch,
          epochMatch: current.epoch === admission.epoch,
          loopAllowed: browserLoopAllowed(),
          childOwned: nativeChildInputOwned,
        });
        return;
      }
      if (!engineOpts || testMode) {
        traceNativeGamepadAction('exec-drop', action, uiSeq, prov, { entryGate: 'engine-gone-at-exec' });
        return;
      }
      if (ownerAtEntry !== nativeUiOwnerInterval) {
        traceNativeGamepadAction('exec-drop', action, uiSeq, prov, { entryGate: 'input-owner-changed' });
        return;
      }
      const livePower = getSharedPowerLifecycle();
      if (isNativeRuntime === true && (!gamepadUiActionPowerCurrent(prov, livePower) ||
          (entryPower?.admissionRevision ?? 0) !== (livePower?.admissionRevision ?? 0))) {
        traceNativeGamepadAction('exec-drop', action, uiSeq, prov, { entryGate: 'power-scope-changed' });
        return;
      }
      if (isDuplicateUiAction(prov, uiSeq)) {
        traceNativeGamepadAction('exec-dedup', action, uiSeq, prov, { uiSeq, session: prov.session });
        return;
      }
      if (traceable) traceNativeGamepadAction('exec-run', action, uiSeq, prov, { admissionEpoch: admission.epoch });
      const options = engineOpts;
      withKeyFeedbackInputPower(prov.keyFeedbackPower, prov.overlaySession, () => dispatchNativeUiAction(options, action, typeof e.detail.repeat==='boolean'
        ? {repeat:e.detail.repeat,heldMs:typeof e.detail.heldMs==='number'?e.detail.heldMs:0} : undefined,
        action === 'page-prev' || action === 'page-next' ? nativeUiActionLink(uiSeq, prov) : undefined,
        action === 'confirm' && e.detail.repeat === false && prov.keyFeedbackConfirm === true
          ? () => acceptKeyFeedbackConfirm(uiSeq, prov) : undefined), feedbackPresentation);
    });
  }) as EventListener);
  window.addEventListener('ipc:gamepad.input-owner', ((e: CustomEvent<{ owner?: string }>) => {
    const childOwned = e.detail?.owner === 'custom-steam-library';
    if (nativeChildInputOwned !== childOwned) nativeUiOwnerInterval = {};
    nativeChildInputOwned = childOwned;
    traceGamepadAdmission('child-owner-change', '', { owner: e.detail?.owner ?? '' });
    if (nativeChildInputOwned) {
      prevButtons = [];
      prevAxes = [];
    }
  }) as EventListener);
  const onInputHostCrash = () => {
    traceGamepadAdmission('owner-stop', '', { ownerTransitionSchema: 1, phase: 'before-call', transition: 'stop', trigger: 'input-host-crash' });
    inputHostTargetActiveScope = undefined;
    inputOwnerRuntime.stop('crash');
    traceGamepadOwnerResult('stop', 'input-host-crash', 'crash');
    publishOwnerTrace();
  };
  window.addEventListener('ipc:input-host.crash', onInputHostCrash);
  window.addEventListener('input-host:crash', onInputHostCrash);
  const observeHostFrame = ((e: CustomEvent<{ hostFrame?: { hostActive?: boolean; firstFrame?: boolean }; inputReceiptPowerScope?: unknown }>) => {
    const hostFrame = e.detail?.hostFrame;
    const active = hostFrame?.hostActive === true && hostFrame?.firstFrame === true;
    if (isNativeRuntime === true) {
      const power = getSharedPowerLifecycle();
      if (!gyroTelemetryReceiptCurrent(e.detail, power)) return;
      inputHostTargetActiveScope = active ? sharedPowerOperationKey(power) : undefined;
    } else inputHostTargetActiveScope = active ? 'browser' : undefined;
  }) as EventListener;
  window.addEventListener('input:motion-telemetry', observeHostFrame);
  // The compact event has no sensor data. Keep it away from gyro and mapping views.
  window.addEventListener('ipc:input.hostFrameState', observeHostFrame);
  onUiVisibilityChange(({ visible }, visibilitySource) => {
    // 取证：uiVisible 是执行门 browserLoopAllowed() 的一半；翻转必须留痕。
    traceGamepadAdmission('ui-visible-change', '', {
      visible, visibilitySource,
      ...(visible ? {
        documentHasFocus: document.hasFocus(),
        activeElementFocusedClass: document.activeElement?.classList.contains('focused') ?? null,
      } : {}),
    });
    if (visible && engineOpts && hasConnectedPad()) {
      ensureLoop(engineOpts);
    } else if (!visible && !summonActive) {
      // Raw Input remains registered in native for summon/global shortcuts;
      // there is no renderer work to do while the window is hidden.
      stopGamepadLoop();
    }
  });
  // R1L1 呼出（native 后台线程 bringToFront 后发出）：强制接管手柄导航。
  // ① 置 summonActive 让循环即便 WebView2 可见态未刷新也照常处理输入；
  // ② 置 summonSuppress：呼出后到 LB/RB 全部松开前抑制切页，避免呼出动作误切页；
  // ③ 重置边沿基线，避免呼出瞬间把“仍按住的 R1L1”误判成新的按下边沿（误切页）；
  // ④ 重启循环（若此前因无手柄被停 / 隐藏态未运行，现在必定拉起）。
  window.addEventListener('ipc:window.overlayPresentation', ((e: CustomEvent<{active?: boolean;session?: string}>) => {
    const session=e.detail?.session;
    overlayPresentationActive=e.detail?.active===true&&typeof session==='string'&&/^[1-9]\d{0,19}$/.test(session);
    const nextSession = overlayPresentationActive ? session! : '';
    if (overlayPresentationSession !== nextSession) nativeUiOwnerInterval = {};
    overlayPresentationSession = nextSession;
  }) as EventListener);
  window.addEventListener('ipc:gamepad.summon', () => {
    inputOwnerRuntime.summon();
    traceGamepadOwnerResult('summon', 'gamepad-summon');
    publishOwnerTrace();
    summonActive = true;
    summonSuppress = true;
    // The native event is delivered immediately after the window is focused.
    // Do not impose the wake-up neutral-frame gate here: the summon combo is
    // already known to be held, and waiting for two empty frames made the
    // first L/R press after releasing the combo disappear. The shoulder
    // suppression below still prevents the held summon combo from navigating.
    restartGamepadState();
    if (engineOpts) ensureLoop(engineOpts);
    scheduleSummonFocus();
  });
  // A native tray hide ends the summon session even when Chromium does not
  // emit a matching document.visibilitychange event.
  const clearSummonState = (reason: RuntimeStopReason = document.visibilityState === 'hidden' ? 'blur' : 'close') => {
    // 取证：本函数是 epoch 递增点（stop → epoch+1），会使执行门 epoch 对拍失败。
    traceGamepadAdmission('owner-stop', '', { ownerTransitionSchema: 1, phase: 'before-call', transition: 'stop', trigger: 'clear-summon-state', reason });
    inputOwnerRuntime.stop(reason);
    traceGamepadOwnerResult('stop', 'clear-summon-state', reason);
    publishOwnerTrace();
    overlayPresentationActive = false;
    overlayPresentationSession = '';
    summonActive = false;
    summonSuppress = false;
    shoulderReleaseLockUntil = 0;
    lbNavPending = false;
    rbNavPending = false;
    // Rebuild the input baseline as part of the same lifecycle boundary;
    // otherwise a post-blur edge could be compared against a pre-blur pad
    // snapshot or leave modifier/edit state latched into the next epoch.
    restartGamepadState();
    stopNativeSliderEdit();
    resetSliderCadence();
    sliderEditMode = null;
    startUsedAsModifier = false;
    testBHoldStart = 0;
    resetInlineEditCadence();
    cancelSummonFocus();
    if (!browserLoopAllowed()) stopGamepadLoop();
  };
  window.addEventListener('ipc:window.hidden', () => clearSummonState());
  window.addEventListener('ipc:window.minimized', () => clearSummonState());
  // Native emits this for WM_KILLFOCUS even while WebView2 stays document-
  // visible. It is a strict owner boundary for an admitted virtual target;
  // physical-only summon keeps the session through the transient focus race.
  window.addEventListener('ipc:window.blur', () => {
    if(overlayPresentationActive)return; // Native owns this nonactivating session; hidden still revokes it.
    // WM_KILLFOCUS is transient during a physical-only summon on ROG. Keep
    // the YMCC session alive until the native window is actually hidden or a
    // virtual target has been admitted and therefore requires strict release.
    if (!summonActive || inputHostTargetActiveCurrent() || document.visibilityState === 'hidden') {
      clearSummonState('blur');
    }
  });
  // WM_SETFOCUS is the explicit recovery boundary for a prior blur. Restore
  // game-consumer only when no summon session owns the frontend; summon itself
  // commits ymcc-frontend in its own event and must not be overwritten here.
  window.addEventListener('ipc:window.focus', () => {
    if (!engineOpts || summonActive || document.visibilityState === 'hidden') return;
    if (inputOwnerRuntime.snapshot().owner === 'none') {
      traceGamepadAdmission('owner-start', '', { ownerTransitionSchema: 1, phase: 'before-call', transition: 'start', trigger: 'window-focus' });
      inputOwnerRuntime.start();
      traceGamepadOwnerResult('start', 'window-focus');
      restartGamepadState();
      publishOwnerTrace();
    }
    if (hasConnectedPad() && browserLoopAllowed()) ensureLoop(engineOpts);
  });
  // 回到可见（含系统唤醒窗口恢复可见）：兜底探测手柄并启动循环
  document.addEventListener('visibilitychange', () => {
    traceGamepadAdmission('doc-visibility', '', { docVis: document.visibilityState });
    if (document.visibilityState === 'visible') {
      if (!summonActive && inputOwnerRuntime.snapshot().owner === 'none') {
        traceGamepadAdmission('owner-start', '', { ownerTransitionSchema: 1, phase: 'before-call', transition: 'start', trigger: 'doc-visible' });
        inputOwnerRuntime.start();
        traceGamepadOwnerResult('start', 'doc-visible');
        restartGamepadState();
        publishOwnerTrace();
      }
      if (engineOpts && hasConnectedPad() && browserLoopAllowed()) ensureLoop(engineOpts);
    } else if (!summonActive && !overlayPresentationActive) {
      // 窗口再次隐藏：清除呼出强制态并停止 RAF；native Raw Input 仍负责
      // 后台唤醒，不需要浏览器在托盘中持续采样。
      clearSummonState('blur');
    }
  });
  // 设置页实时同步手柄快捷开关
  window.addEventListener('ipc:gamepad.settings', ((e: CustomEvent<GamepadSettings>) => {
    if (e.detail) {
      ++gamepadSettingsEventRevision;
      gpSettings = { ...gpSettings, ...e.detail };
    }
  }) as EventListener);
  // 手柄测试模式：仅检测输入，不操作 UI
  window.addEventListener('ipc:gamepad.testmode', ((e: CustomEvent<boolean>) => {
    testMode = !!e.detail;
  }) as EventListener);
}
// 重置手柄引擎边沿状态（唤醒后由 native 触发，也用于解冻卡死快照）
function restartGamepadState() {
  prevButtons = [];
  prevAxes = [];
  gamepadConnected = false;
  lastPadTs = 0;
  stuckSince = 0;
  lastPageSwitch = -Infinity;
  lbNavPending = false; // 丢弃未裁决的切页挂起，避免基线重建后误切页
  rbNavPending = false;
  shoulderReleaseLockUntil = 0;
}

function log(opts: GamepadEngineOptions, msg: string) {
  opts.onAction?.(msg);
}

function getPad(): Gamepad | null {
  try {
    return null;
  } catch {
    /* 某些 WebView2 版本 getGamepads() 可能抛异常 */
  }
  return null;
}

// One pure route policy for pointer navigation and controller LB/RB.
const controllerRoutes = residentNavigationRoutes(ROUTES, false);
const controllerTestingRoutes = residentNavigationRoutes(ROUTES, false, true);

// ── 页面切换 ──
/** A mounted full-window page may consume admitted controller commands. */
function offerPageCommand(action: string): boolean {
  const event = new CustomEvent('gp:page-command', { cancelable: true, detail: { action } });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
// Start is page-scoped; it must never fall back to opening global diagnostics.
function handleGamepadStart(_opts: GamepadEngineOptions): void {
  if (offerPageCommand('debug')) {
    cancelPerformanceSliderEdit();
    resetInlineEditCadence();
    return;
  }
}
function handleBrowserStartRelease(opts: GamepadEngineOptions, held: boolean, previouslyHeld: boolean, usedAsModifier: boolean): void {
  if (!held && previouslyHeld && !usedAsModifier) handleGamepadStart(opts);
}
function navigationModalOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[data-gp-modal]')].some(el => {
    const r=el.getBoundingClientRect(),style=getComputedStyle(el);
    return r.width>0 && r.height>0 && style.display!=='none' && style.visibility!=='hidden';
  });
}
function tracePageNavigation(stage: string, dir: -1 | 1, link: NativeUiActionLink | undefined, detail: Record<string, unknown>): void {
  traceGamepadAdmission(stage, dir < 0 ? 'page-prev' : 'page-next', link ? { ...detail, uiActionLink: link } : detail);
}
function navigate(opts: GamepadEngineOptions, dir: -1 | 1, link?: NativeUiActionLink): boolean {
  const powerScope = sharedPowerOperationKey(getSharedPowerLifecycle());
  if (offerPageCommand(dir < 0 ? 'page-prev' : 'page-next')) {
    if (link) tracePageNavigation('nav-not-started', dir, link, { gate: 'before-queue', reason: 'page-command-handled' });
    return false;
  }
  const modalOpen = navigationModalOpen();
  if (modalOpen || document.querySelector('[data-gp-page-lock]')) {
    if (link) tracePageNavigation('nav-not-started', dir, link, { gate: 'before-queue', reason: modalOpen ? 'modal-open' : 'page-lock' });
    return false;
  }
  const power = captureKeyFeedbackPower();
  enqueueGamepadTaskDetached(() => navigateNow(opts, dir, link, power, powerScope));
  return true;
}

async function navigateNow(opts: GamepadEngineOptions, dir: -1 | 1, link: NativeUiActionLink | undefined,
  power: ReturnType<typeof captureKeyFeedbackPower>, powerScope: string | undefined) {
  const powerCurrent = () => sharedPowerOperationKey(getSharedPowerLifecycle()) === powerScope;
  if (!powerCurrent()) {
    if (link) tracePageNavigation('nav-not-started', dir, link, { gate: 'after-queue', reason: 'power-scope-changed' });
    return;
  }
  // Fullscreen editors retain controller ownership; LB/RB must not change the underlying page.
  const modalOpen = navigationModalOpen();
  if (modalOpen || document.querySelector('[data-gp-page-lock]')) {
    if (link) tracePageNavigation('nav-not-started', dir, link, { gate: 'after-queue', reason: modalOpen ? 'modal-open' : 'page-lock' });
    return;
  }
  const order = isRadialTestingEnabled() ? controllerTestingRoutes : controllerRoutes;
  const cur = opts.router.currentRoute.value.path;
  let idx = order.findIndex(route => route.path === cur);
  if (idx < 0) idx = 0;
  idx = (idx + dir + order.length) % order.length;
  const { path: target, title } = order[idx];
  const startedAt = performance.now();
  // Distinguish reaching router.push from waiting in the input queue.
  tracePageNavigation('nav-start', dir, link, {
    from: cur, to: String(target), routeCount: order.length,
  });
  let failureAt: 'router-push' | 'after-push' = 'router-push';
  try {
    const result = await opts.router.push(target);
    const arrived = opts.router.currentRoute.value;
    const routerFailure = isNavigationFailure(result) ? result.type : null;
    const ownsArrival = () => powerCurrent() && routerFailure === null && target !== cur && !arrived.redirectedFrom &&
      opts.router.currentRoute.value === arrived && arrived.path === target && browserLoopAllowed() &&
      !navigationModalOpen() && !document.querySelector('[data-gp-page-lock]');
    const focusAtArrival = document.activeElement;
    if (ownsArrival()) sendKeyFeedback('ChangeTabs', null, power);
    failureAt = 'after-push';
    await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
    // Preserve short-circuit order; report only a bounded reason, never DOM data.
    const initialFocusReason = !ownsArrival() ? 'arrival-invalid'
      : document.activeElement !== focusAtArrival ? 'focus-changed'
      : !focusFirst() ? 'focus-not-established' : undefined;
    const initialFocusApplied = initialFocusReason === undefined;
    tracePageNavigation(routerFailure === null ? 'nav-done' : 'nav-rejected', dir, link, {
      from: cur, to: String(target), route: opts.router.currentRoute.value.path,
      ms: Math.round(performance.now() - startedAt),
      initialFocusApplied,
      ...(initialFocusReason ? { initialFocusReason } : {}),
      ...(routerFailure === null ? {} : { routerFailure }),
    });
  } catch (error) {
    tracePageNavigation('nav-fail', dir, link, {
      from: cur, to: String(target), ms: Math.round(performance.now() - startedAt),
      failureAt, error: error instanceof Error ? error.message : String(error),
    });
    throw error; // 保持原行为：由 enqueueGamepadTaskDetached 统一 catch
  }
  log(opts, `切页 → ${title}`);
}

// 自动聚焦页面内首个可见可聚焦元素（手柄初值光标位置）
function focusFirst(): boolean {
  // Page entry only selects a control. A is always required to edit a slider.
  cancelPerformanceSliderEdit();
  const els = focusables();
  if (els.length === 0) return false;
  const el = els.find(el => el.dataset.gpInitialFocus === 'true') ?? els[0];
  try {
    focusGamepadElement(el);
    return document.activeElement === el;
  } catch {
    // A transient WebView2 repaint can invalidate the element between the
    // visibility scan and focus(); retrying on the next summon/frame is safe.
    return false;
  }
}

function cancelSummonFocus(): void {
  summonFocusGeneration += 1;
  for (const timer of summonFocusTimers) window.clearTimeout(timer);
  summonFocusTimers = [];
}

function scheduleSummonFocus(): void {
  cancelSummonFocus();
  const generation = summonFocusGeneration;
  const attempt = () => {
    if (generation !== summonFocusGeneration || !summonActive) return;
    // Do not steal a focus target that the user or a route transition has
    // already established. Only retry when WebView2/Vue still left the page
    // without a usable controller target.
    recoverUnsettledGamepadFocus();
  };
  requestAnimationFrame(attempt);
  // Native show/restore, WebView2 paint, and Vue route rendering can complete
  // in different turns. These bounded checkpoints cover all three without
  // leaving a permanent timer or stealing focus after the session ends.
  for (const delay of [16, 80, 180, 360, 640]) {
    summonFocusTimers.push(window.setTimeout(attempt, delay));
  }
}

// ── 页面内焦点列表 ──
// 若有自绘模态浮层（data-gp-modal，如确认弹窗），导航范围收窄到浮层内部，
// 防止方向键从弹窗按钮跳出到下层页面误触其它按钮；浮层关闭后恢复全页。
// When checking if focus needs repair, a valid current element is sufficient.
// Navigation omits the second argument and still receives the complete list.
function focusables(measurements?: SpatialMeasurements, retainFocus?: HTMLElement | null): HTMLElement[] {
  const modal = topGamepadModal(document, measurements);
  const popup = openGamepadDropdown(modal, measurements)?.menu ?? null;
  const roots: ParentNode[] = [modal || document];
  if (popup && !roots[0].contains(popup)) roots.push(popup);
  const admitted = (el: HTMLElement) => {
    // The document can also contain retired or unrelated Teleports.
    const menu = el.closest(GAMEPAD_DROPDOWN_MENU);
    return (!menu || menu === popup) && isGamepadFocusCandidate(el, measurements);
  };
  if (retainFocus && retainFocus.matches(FOCUSABLE) &&
    roots.some((root) => root !== retainFocus && root.contains(retainFocus)) && admitted(retainFocus)) {
    return [retainFocus];
  }
  const candidates = roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)));
  return Array.from(new Set(candidates)).filter(admitted);
}

function recoverUnsettledGamepadFocus(): void {
  const active = document.activeElement as HTMLElement | null;
  const candidates = focusables(undefined, active);
  if (!active || !candidates.includes(active)) recoverGamepadFocus(candidates);
}

// ── 可见焦点高亮（手柄/键盘）：显式切换 .focused，
//    因为 Chromium 对程序化 .focus() 不触发 :focus-visible，
//    而 tokens.css 的 .focused 提供 accent 发光环 ──
// ── 空间方向导航（对齐 HTA 的方向键焦点切换） ──
function isInsideCustomPanel(el: HTMLElement): boolean {
  return !!el.closest('[data-gp-custom-body]');
}

function firstGameMenuControl(root: ParentNode | null): HTMLElement | null {
  if (!root) return null;
  const selector = 'button:not(:disabled):not([tabindex="-1"]):not([data-gp-ignore]), input:not(:disabled):not([tabindex="-1"]):not([data-gp-ignore]), select:not(:disabled):not([tabindex="-1"]):not([data-gp-ignore]), [tabindex]:not([tabindex="-1"]):not([data-gp-ignore])';
  const direct = root instanceof HTMLElement && root.matches(selector) ? root : null;
  return direct || root.querySelector<HTMLElement>(selector);
}

function gameMenuControlForRow(menu: HTMLElement, rowKey: string): HTMLElement | null {
  if (!rowKey) return null;
  const row = menu.querySelector<HTMLElement>(`[data-gp-game-row="${rowKey}"]`);
  if (!row) return null;
  const target = firstGameMenuControl(row);
  if (!target) return null;
  if (target.hasAttribute('disabled') || target.getAttribute('aria-disabled') === 'true') return null;
  if (target.closest('[hidden], [inert], [aria-hidden="true"]')) return null;
  const body = target.closest<HTMLElement>('[data-gp-game-rules-body], [data-gp-custom-body], [data-gp-timeout-body]');
  const panel = body?.closest<HTMLElement>('[data-gp-expanded]');
  if (body && panel?.dataset.gpExpanded !== 'true') return null;
  const style = getComputedStyle(target);
  const rect = target.getBoundingClientRect();
  return style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0
    ? null
    : target;
}

function moveGameRuleFocus(menu: HTMLElement, base: HTMLElement, dy: number): HTMLElement | null {
  const body = base.closest<HTMLElement>('[data-gp-game-rules-body]');
  if (!body || dy === 0) return null;

  const controls = Array.from(body.querySelectorAll<HTMLElement>('[data-gp-rule-focus]'))
    .filter((el) => {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
      if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });
  const activeIndex = controls.indexOf(base);
  if (activeIndex < 0) return null;

  const marker = base.dataset.gpRuleFocus || '';
  if (body.closest('.dual-tools') && base.closest('.game-rule-actions')) {
    return controls[activeIndex + Math.sign(dy)] || null;
  }
  const editorKind = body.querySelector<HTMLElement>('[data-gp-rule-editor-kind]')?.dataset.gpRuleEditorKind;
  const markerKind = marker.endsWith('blacklist')
    ? 'blacklist'
    : marker.endsWith('whitelist')
      ? 'whitelist'
      : undefined;
  // When the focused action itself names a list, that marker is authoritative.
  // The editor container can still be one render tick behind while Vue is
  // switching from blacklist to whitelist; consulting it first would send
  // “编辑白名单” back to “添加到黑名单”.
  const effectiveKind = markerKind || (
    editorKind === 'blacklist' || editorKind === 'whitelist'
      ? editorKind
      : undefined
  );
  const sameKindTarget = (prefix: 'current' | 'editor'): HTMLElement | null => {
    if (effectiveKind !== 'blacklist' && effectiveKind !== 'whitelist') return null;
    return controls.find((el) => el.dataset.gpRuleFocus === `${prefix}-${effectiveKind}`) || null;
  };
  const lastRuleItem = (): HTMLElement | null => {
    for (let index = controls.length - 1; index >= 0; index -= 1) {
      if (controls[index].dataset.gpRuleFocus === 'rule-item') return controls[index];
    }
    return null;
  };

  const hasCurrentActions = controls.some((el) => {
    const value = el.dataset.gpRuleFocus || '';
    return value === 'current-blacklist' || value === 'current-whitelist';
  });
  const hasEditorDropdown = !!body.querySelector<HTMLElement>('[data-gp-rule-editor-kind]');

  // “编辑黑名单/编辑白名单” is one horizontal row. When neither editor is
  // expanded, Down must stop here instead of using the next DOM control
  // (which is the other button in this same row).
  if (dy > 0 &&
      (marker === 'editor-blacklist' || marker === 'editor-whitelist') &&
      !hasEditorDropdown) {
    return null;
  }

  // Manual process input and its confirmation button are one horizontal row.
  // Down from either control must skip the sibling confirmation button and
  // enter the next row, the file picker.
  if (dy > 0 && (marker === 'manual-input' || marker === 'manual-confirm')) {
    return controls.find((el) => el.dataset.gpRuleFocus === 'file-add') || null;
  }

  // 未识别游戏时不显示“排除当前游戏”这一行。编辑黑/白名单仍然是同一
  // 个水平行；编辑器已展开时，向下仍须进入名单内容，未展开时则不能
  // 把另一列误判成下一层，垂直移动落到“关闭页面”。
  if (!hasCurrentActions &&
      (marker === 'editor-blacklist' || marker === 'editor-whitelist') &&
      (dy < 0 || (!hasEditorDropdown && dy > 0))) {
    return controls.find((el) => el.dataset.gpRuleFocus === 'rules-close') || null;
  }

  // “添加”属于当前编辑器的最后一项；向上只回到同一编辑器的手动输入，
  // 不能跳回外层的“编辑黑名单/编辑白名单”或当前游戏操作行。
  if (dy < 0 && marker === 'file-add') {
    return controls.find((el) => el.dataset.gpRuleFocus === 'manual-input') || null;
  }

  // The input and its confirmation button are the final row of the active
  // editor. Their Up direction must enter the last actual rule item in this
  // same blacklist/whitelist, including when no current game is recognized;
  // otherwise the outer menu fallback can incorrectly jump back to FSR.
  if (dy < 0 && (marker === 'manual-input' || marker === 'manual-confirm')) {
    return lastRuleItem() || sameKindTarget('editor') || null;
  }

  // The list belongs to the matching add action, not to the first button in
  // the two-column action row. This keeps blacklist and whitelist aligned when
  // moving back up from any item, the manual input, or +添加.
  if (dy < 0 && (
    marker === 'rule-item' ||
    marker === 'file-add' ||
    marker === 'editor-blacklist' ||
    marker === 'editor-whitelist'
  )) {
    return sameKindTarget('current');
  }
  // The two "add current" buttons share one visual row. Let the outer menu
  // navigation handle Up from that row so it returns to the rules entry
  // instead of moving sideways to the other list type.
  if (dy < 0 && (marker === 'current-blacklist' || marker === 'current-whitelist')) {
    return null;
  }
  if (dy > 0 && (marker === 'current-blacklist' || marker === 'current-whitelist')) {
    const kind = marker.endsWith('blacklist') ? 'blacklist' : 'whitelist';
    return body.querySelector<HTMLElement>(`[data-gp-rule-focus="editor-${kind}"]`)
      || controls[activeIndex + 1]
      || null;
  }
  if (dy > 0 && (marker === 'editor-blacklist' || marker === 'editor-whitelist')) {
    return controls.find((el) => el.dataset.gpRuleFocus === 'rule-item')
      || body.querySelector<HTMLElement>('[data-gp-rule-focus="manual-input"]')
      || null;
  }

  return controls[activeIndex + (dy > 0 ? 1 : -1)] || null;
}

function moveGameMenuFocus(menu: HTMLElement, base: HTMLElement, dy: number,
    candidates = focusables(), measurements?: SpatialMeasurements): HTMLElement | null {
  const currentRow = base.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow || '';
  const rows = [
    'controls',
    'custom-entry',
    'actions-1',
    'actions-2',
    'actions-3',
    'resolution',
    'rules-entry',
    'brightness',
    'volume',
    'footer',
  ];
  const rulesPanel = menu.querySelector<HTMLElement>('[data-gp-game-rules][data-gp-expanded="true"]');
  if (rulesPanel) {
    const entryIndex = rows.indexOf('rules-entry') + 1;
    rows.splice(entryIndex, 0, 'rules-current', 'rules-editor');
    if (rulesPanel.querySelector('[data-gp-game-row="rules-dropdown"]')) rows.splice(entryIndex + 2, 0, 'rules-dropdown');
    rows.splice(entryIndex + (rows.includes('rules-dropdown') ? 3 : 2), 0, 'rules-footer');
  }
  const index = rows.indexOf(currentRow);
  if (index < 0) return null;

  const bx = measurements?.rect(base) ?? base.getBoundingClientRect();
  const x = bx.left + bx.width / 2;
  const byRow = new Map<string, HTMLElement[]>();
  for (const el of candidates) {
    if (!menu.contains(el)) continue;
    const key = el.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow;
    if (!key) continue;
    const row = byRow.get(key);
    if (row) row.push(el);
    else byRow.set(key, [el]);
  }

  // Follow the visible order, including the new profile/rules rows above FSR.
  for (let i = index + (dy > 0 ? 1 : -1); i >= 0 && i < rows.length; i += dy > 0 ? 1 : -1) {

    // FSR spans one row, then LS toggle/unbind and trainer/speed each form
    // a pair. Preserve the visible column across enabled action rows.
    const actionPair = currentRow.startsWith('actions-') && rows[i].startsWith('actions-');
    let nearest: HTMLElement | null = null;
    let distance = Infinity;
    for (const el of byRow.get(rows[i]) ?? []) {
      if (actionPair && el.dataset.gpCol === base.dataset.gpCol) {
        nearest = el;
        break;
      }
      const rect = measurements?.rect(el) ?? el.getBoundingClientRect();
      const delta = Math.abs(rect.left + rect.width / 2 - x);
      if (delta < distance) { nearest = el; distance = delta; }
    }
    const target = nearest || gameMenuControlForRow(menu, rows[i]);
    if (target && target !== base) return target;
  }
  return null;
}

function playDirectionalFocusChange(previous: Element | null): void {
  const target = document.activeElement;
  if (target instanceof HTMLElement && target.matches(FOCUSABLE)) feedbackOnGamepadFocusMove(previous, target);
}

function moveFocus(dx: number, dy: number, modal = topGamepadModal(document), fanEditor = keepFanNodeEditorIn(modal), fanEditHeldMs = 0) {
  const before = document.activeElement;
  if ((!modal || modal.contains(before)) &&
      offerPageCommand(dx < 0 ? 'nav-left' : dx > 0 ? 'nav-right' : dy < 0 ? 'nav-up' : 'nav-down')) {
    playDirectionalFocusChange(before);
    return;
  }
  const measurements = createSpatialMeasurements();
  const els = focusables(measurements);
  if (els.length === 0) return;
  const activeGameMenu = document.querySelector<HTMLElement>('[data-gp-game-quick-menu]');
  // The expanded header, performance rows and trailing input/action rows remain real focus targets.
  // 可见的入口和可见的独立气泡内容都是真实焦点目标；只有 v-if 已移除、
  // inert/aria-hidden 或不可见的内容才由 focusables() 排除。
  const navEls = els;
  const cur = fanEditor || document.activeElement as HTMLElement | null;
  // 当前焦点元素必须在列表中，否则从第一个开始
  const baseIdx = cur ? navEls.indexOf(cur) : -1;
  if (baseIdx < 0) {
    cancelPerformanceSliderEdit();
    // An async save can blur the button for a render. A direction should still
    // move from that same visible button. Never advance past a new entry point.
    if (before === document.body && recoverGamepadFocus(navEls, true)) {
      moveFocus(dx, dy, modal, fanEditor, fanEditHeldMs);
      return;
    }
    if (recoverGamepadFocus(navEls)) playDirectionalFocusChange(before);
    return;
  }
  const base = navEls[baseIdx];
  const moveTo = (target: HTMLElement) => {
    if (focusGamepadElement(target)) playDirectionalFocusChange(before);
  };

  // A flyout inherits the brightness/volume row from its anchor. Navigate
  // its own list before the Y menu's semantic rows can swallow Up/Down.
  if (modal?.matches('[data-gp-menu-list]') && modal.contains(base) && !openGamepadDropdown(modal)) {
    const next = navEls[baseIdx + Math.sign(dy)];
    if (dy && next && modal.contains(next)) moveTo(next);
    return;
  }

  // Performance editors share a scoped row map even inside the top game menu.
  const performanceTarget = performancePanelTarget(navEls, base, {
    dx: dx < 0 ? -1 : dx > 0 ? 1 : 0, dy: dy < 0 ? -1 : dy > 0 ? 1 : 0,
  });
  if (performanceTarget !== undefined) {
    if (performanceTarget) moveTo(performanceTarget);
    else sendKeyFeedback('FailedNav', base);
    return;
  }

  // The dedicated row has two real buttons; stay on this row at either edge.
  if (activeGameMenu && dx !== 0 && base.closest('[data-gp-game-row="custom-entry"]')) {
    const row = navEls.filter(el => activeGameMenu.contains(el) &&
      el.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow === 'custom-entry');
    const index = row.indexOf(base), target = row[index + (dx > 0 ? 1 : -1)];
    if (target) moveTo(target);
    else sendKeyFeedback('FailedNav', base);
    return;
  }

  // A graph point may opt into in-place editing while focused (for example,
  // Fan temperature with left/right and duty with up/down). The page handles
  // the cancellable event; when it does not consume it, normal row/column
  // focus navigation continues unchanged.
  const inlineEditor = base.closest<HTMLElement>('[data-gp-inline-edit]');
  if (inlineEditor && (dx !== 0 || dy !== 0)) {
    const editEvent = new CustomEvent('gp:spatial-edit', {
      bubbles: true,
      cancelable: true,
      detail: { dx: dx > 0 ? 1 : dx < 0 ? -1 : 0, dy: dy > 0 ? 1 : dy < 0 ? -1 : 0,
        ...(inlineEditor === fanEditor ? { heldMs: fanEditHeldMs } : {}) },
    });
    if (!inlineEditor.dispatchEvent(editEvent)) {
      playDirectionalFocusChange(before);
      return;
    }
    // A custom handler may synchronously change layout even without consuming.
    measurements.clear();
  }

  // Feature pages may declare an exact row/column map. This is intentionally
  // checked before the geometry heuristic so Fan's four node columns cannot
  // jump into a neighbouring row or wrap from node 4 back to node 1. Pages
  // without data-gp-row/data-gp-col retain the existing shared geometry path.
  // The Y menu has a semantic vertical order. Do not let its optional
  // coordinate annotations compete with that order when disabled actions or
  // Vue transitions temporarily remove a row from the focus list. Core
  // policy and rule-editor navigation are handled by their dedicated paths
  // below/above this branch.
  // Profile frame rows reuse local 0/1 coordinates. Vertical movement must
  // follow the whole menu's semantic order, including expanded submenus;
  // horizontal movement must never match another region's reused coordinates.
  const menuRowKey = activeGameMenu?.contains(base)
    ? base.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow || ''
    : '';
  const useGameMenuSemanticVertical = !!activeGameMenu &&
    activeGameMenu.contains(base) && dy !== 0;
  // Coordinates are page-local, never global across nested components or
  // resident pages. Scoped pages declare every enabled stop in one row map.
  const pageScope = base.closest<HTMLElement>('[data-gp-scope]');
  const pageCandidates = pageScope
    ? navEls.filter((el) => el.closest('[data-gp-scope]') === pageScope)
    : navEls;
  // AC/DC controls are parallel vertical lanes. Keep the same control type
  // and column between power groups, then resume the page map at lane edges.
  const verticalLane = pageScope && dy !== 0
    ? base.closest<HTMLElement>('[data-gp-vertical-lane]')?.dataset.gpVerticalLane
    : undefined;
  const laneCandidates = verticalLane ? pageCandidates.filter((el) =>
    el !== base && el.closest<HTMLElement>('[data-gp-vertical-lane]')?.dataset.gpVerticalLane === verticalLane &&
    (Number(el.dataset.gpRow) - Number(base.dataset.gpRow)) * dy > 0,
  ) : [];
  // The results table and its editor sit side by side. At the last
  // checkpoint only Right should enter the editor, even if it extends lower.
  if (verticalLane === 'ts-results' && dy > 0 && !laneCandidates.length) {
    sendKeyFeedback('FailedNav', base);
    return;
  }
  const explicitCandidates = menuRowKey && dx !== 0
    ? navEls.filter(el => el.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow === menuRowKey)
    : laneCandidates.length > 0 ? [base, ...laneCandidates] : pageCandidates;
  const explicitTarget = useGameMenuSemanticVertical
    ? undefined
    : spatialNavigationTarget(explicitCandidates, base, {
        dx: dx === 0 ? 0 : dx > 0 ? 1 : -1,
        dy: dy === 0 ? 0 : dy > 0 ? 1 : -1,
      }, measurements);
  if (explicitTarget !== undefined) {
    if (explicitTarget) {
      try {
        moveTo(explicitTarget);
      } catch {
        // Ignore transient DOM changes during route transitions.
      }
    }
    // Game quick actions use explicit row/column coordinates, but a row can
    // disappear from the focus list when its action is disabled (for example
    // the trainer and speed controls before a game is recognized). Let the
    // semantic game-menu navigator bridge that gap to the next enabled row.
    if (explicitTarget || !activeGameMenu || !activeGameMenu.contains(base)) {
      if (!explicitTarget) sendKeyFeedback('FailedNav', base);
      return;
    }
  }
  if (activeGameMenu && dy !== 0 && activeGameMenu.contains(base)) {
    const ruleTarget = moveGameRuleFocus(activeGameMenu, base, dy);
    if (ruleTarget) {
      try {
        moveTo(ruleTarget);
      } catch {
        // Ignore transient DOM changes during Vue transitions.
      }
      return;
    }
    // All controls in the rules body use the explicit list above. Do not let
    // the generic row heuristic collapse them back to the first list button.
    const ruleMarker = base.dataset.gpRuleFocus || '';
    if (base.closest('[data-gp-game-rules-body]') &&
      ruleMarker !== 'current-blacklist' && ruleMarker !== 'current-whitelist') return;
    const currentGameRow = base.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow || '';
    // A non-consuming inline edit can still change which buttons are enabled.
    const menuCandidates = inlineEditor ? focusables(measurements) : navEls;
    const target = moveGameMenuFocus(activeGameMenu, base, dy, menuCandidates, measurements);
    if (target) {
      try {
        moveTo(target);
      } catch {
        // Ignore transient DOM changes during Vue transitions.
      }
      return;
    }
    // 顶部游戏菜单任何已声明行都由上面的专用导航负责；没有目标时
    // 停在当前行，禁止旧的全页空间算法把焦点穿到其它控件。
    if (currentGameRow) return;
  }
  const br = measurements.rect(base);
  const bx = br.left + br.width / 2;
  const by = br.top + br.height / 2;
  let best: HTMLElement | null = null;
  type FocusBox = { el: HTMLElement; r: DOMRect; x: number; y: number };
  const boxes: FocusBox[] = navEls
    .filter((el) => el !== base)
    .map((el) => {
      const r = measurements.rect(el);
      return { el, r, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });

  if (dy !== 0) {
    const rulesEntry = activeGameMenu?.querySelector<HTMLElement>('[data-gp-game-rules-entry]');
    const customEntry = activeGameMenu?.querySelector<HTMLElement>('[data-gp-custom-entry]');
    const customBody = activeGameMenu?.querySelector<HTMLElement>('[data-gp-custom-body]');
    const customExpanded = !!customBody;
    const gameRowKey = (el: HTMLElement | null): string => {
      if (!activeGameMenu || !el || !activeGameMenu.contains(el)) return '';
      return el.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow || '';
    };
    const nearestGameRow = (rowKey: string): HTMLElement | null => {
      if (!rowKey) return null;
      const candidates = boxes.filter(({ el }) => gameRowKey(el) === rowKey);
      candidates.sort((a, b) => Math.abs(a.x - bx) - Math.abs(b.x - bx));
      return candidates[0]?.el ?? null;
    };
    // 一级入口必须是“可直接聚焦”的目标。不要只依赖空间导航的候选数组：
    // Vue 在切换气泡/动画的中间帧可能会让入口暂时不在 navEls 中，导致
    // 手柄上下时把它跳过，但鼠标仍然可以点击。这里按菜单行语义直接
    // 抓取入口，作为顶部游戏菜单的硬兜底。
    const directGameMenuTarget = (rowKey: string): HTMLElement | null => {
      if (!activeGameMenu || !rowKey) return null;
      const row = activeGameMenu.querySelector<HTMLElement>(
        `[data-gp-game-row="${rowKey}"]`,
      );
      if (!row) return null;
      const target = row.matches(FOCUSABLE)
        ? row
        : row.querySelector<HTMLElement>(FOCUSABLE);
      if (!target || target === base) return null;
      if (target.hasAttribute('disabled') || target.getAttribute('aria-disabled') === 'true') return null;
      if (target.closest('[data-gp-ignore]')) return null;
      const style = getComputedStyle(target);
      const rect = target.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) return null;
      return target;
    };
    // Fallback for content without a declared row: use a visible input or the dedicated entry.
    const customBodyTarget = customBody?.querySelector<HTMLElement>(
      // Dropdown 的外层只是事件容器，不能接收 DOM focus；必须命中真正
      // 可聚焦的 trigger button。此前命中外层 div 后 focus 失败，因此
      // 手柄看起来会“穿过”专属配置。
      'button:not(:disabled):not([tabindex="-1"]):not([data-gp-ignore]), [tabindex]:not([tabindex="-"]):not([tabindex="-1"]):not([data-gp-ignore]), select:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"])',
    ) || null;
    const customTarget = customExpanded ? customBodyTarget : customEntry;
    const customTargetAvailable = !!customTarget &&
      !customTarget.matches('[data-gp-ignore]') &&
      customTarget.getAttribute('aria-disabled') !== 'true';
    const insideRules = !!base.closest('[data-gp-game-rules-body]');
    // The rules entry follows the last action. An expanded editor returns to its entry.
    if (dy < 0 && customTarget && customTargetAvailable &&
      (base === rulesEntry || insideRules)) {
      best = insideRules ? rulesEntry : (nearestGameRow('volume') || nearestGameRow('brightness') || nearestGameRow('resolution') || nearestGameRow('actions-2') || customTarget);
    }
    // 专属配置现在位于控制行下方；跨区域向上返回顶部控制行。
    if (dy < 0 && (isInsideCustomPanel(base) || base === customEntry)) {
      best = directGameMenuTarget('controls');
    }

    // 顶部游戏菜单是固定的菜单序列，不让浮动布局/动画参与“下一个气泡”
    // 的判断。黑白名单紧靠页脚。
    if (!best && activeGameMenu) {
      const currentRow = gameRowKey(base);
      const targetRow = dy > 0
        ? ({
            controls: 'custom-entry',
            'custom-entry': 'actions-1',
            'rules-entry': 'brightness',
            'actions-1': 'actions-2',
            'actions-2': 'resolution',
            resolution: 'rules-entry',
            brightness: 'volume',
            volume: 'footer',
          } as Record<string, string>)[currentRow]
        : ({
            footer: 'volume',
            'actions-2': 'actions-1',
            'actions-1': 'custom-entry',
            'rules-entry': 'resolution',
            volume: 'brightness',
            brightness: 'rules-entry',
            resolution: 'actions-2',
            'custom-entry': 'controls',
          } as Record<string, string>)[currentRow];
      best = directGameMenuTarget(targetRow) || nearestGameRow(targetRow);
    }
    // ── 上下导航：行优先 ──
    // 用户希望方向键按“内容行”移动。例如从“帧数目标 30”按上，应跳到
    // 同一卡片内上一行的“使用电池”下拉，而不是跳到更靠左的“野蛮系统电源”。
    const ROW_BAND = 28; // 同一行内 center-y 容差（px）
    type Cand = { el: HTMLElement; y: number; x: number; dyAbs: number };
    const cands: Cand[] = [];
    for (const { el, x, y: ey } of boxes) {
      const ddy = ey - by;
      if (dy > 0 && ddy <= 0) continue;
      if (dy < 0 && ddy >= 0) continue;
      cands.push({ el, y: ey, x, dyAbs: Math.abs(ddy) });
    }
    if (cands.length === 0) {
      if (!best) return;
    }
    if (best) {
      // 已命中顶部菜单的固定行序，不再让空间导航覆盖它。
    } else {
    // 先找垂直最近的元素，再用它的 y 定义“目标行”
    cands.sort((a, b) => a.dyAbs - b.dyAbs);
    const targetY = cands[0].y;
    const rowCands = cands.filter((c) => Math.abs(c.y - targetY) <= ROW_BAND);
    // 在目标行里选 x 最近的，保持水平落点一致
    let bestXDist = Infinity;
    for (const c of rowCands) {
      const xDist = Math.abs(c.x - bx);
      if (xDist < bestXDist) {
        bestXDist = xDist;
        best = c.el;
      }
    }
    }
  } else {
    // 左右导航严格锁定当前视觉行。游戏菜单的控件高度、过渡动画和
    // 2x2 快捷功能网格不能再交给全页空间算法猜测，否则会从左右串到
    // 上下行。data-gp-game-row 是页面声明的视觉行边界；其它页面继续
    // 使用下面的矩形重叠兜底规则。
    const gameMenu = activeGameMenu;
    const baseGameRow = gameMenu?.contains(base)
      ? base.closest<HTMLElement>('[data-gp-game-row]')
      : null;
    const baseGameRowKey = baseGameRow?.dataset.gpGameRow || '';
    const sameRow = baseGameRowKey
      ? boxes
        // Some rows mark the individual button (FSR), while others mark the
        // wrapping container (游戏加速). Compare row keys, never DOM identity.
        .filter(({ el }) => el.closest<HTMLElement>('[data-gp-game-row]')?.dataset.gpGameRow === baseGameRowKey)
        .filter((box) => dx > 0 ? box.x > bx : box.x < bx)
      : boxes.filter((box) => {
        const distance = box.x - bx;
        const inDirection = dx > 0 ? distance > 0 : distance < 0;
        const overlapsVertically = Math.min(br.bottom, box.r.bottom) > Math.max(br.top, box.r.top);
        return inDirection && overlapsVertically;
      });
    if (sameRow.length === 0) return;

    // 同一行内只按横向距离选择，垂直误差仅用于稳定相同距离时的结果。
    sameRow.sort((a, b) => {
      const xDistance = Math.abs(a.x - bx) - Math.abs(b.x - bx);
      if (xDistance !== 0) return xDistance;
      return Math.abs(a.y - by) - Math.abs(b.y - by);
    });
    best = sameRow[0].el;
  }

  if (best) {
    try {
      moveTo(best);
    } catch {
      // Ignore transient DOM changes during route transitions.
    }
  } else sendKeyFeedback('FailedNav', base);
}

function isRangeInput(el: HTMLElement | null): el is HTMLInputElement {
  return el !== null && el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range';
}

// ── 激活当前焦点 ──
function activate(opts: GamepadEngineOptions, acceptPhysicalConfirm?: () => void) {
  const el = document.activeElement as HTMLElement | null;
  const modal = topGamepadModal(document);
  const dropdown = openGamepadDropdown(modal);
  // A synchronous callback can hand off focus or open a different layer.
  // The new target must wait for a fresh press.
  const stillOwnsPress = () => {
    if (document.activeElement !== el || topGamepadModal(document) !== modal) return false;
    const current = openGamepadDropdown(modal);
    return current?.trigger === dropdown?.trigger && current?.menu === dropdown?.menu;
  };
  keepFanNodeEditorIn(modal, !!dropdown);
  keepSliderEditIn(modal, !!dropdown);
  if (!stillOwnsPress()) return;
  if (!dropdown && (!modal || modal.contains(el)) && !el?.closest(GAMEPAD_DROPDOWN_MENU)) {
    if (offerPageCommand('confirm') || !stillOwnsPress()) return;
  }
  if (dropdown && (!el || !dropdown.menu.contains(el) || !el.matches(FOCUSABLE) || !isGamepadFocusCandidate(el))) {
    // The press cannot activate either the underlay or the recovered option.
    if (el !== dropdown.trigger) {
      const highlighted = dropdown.menu.querySelector<HTMLElement>('[role="option"][data-hl="true"]');
      const target = highlighted && isGamepadFocusCandidate(highlighted) ? highlighted :
        Array.from(dropdown.menu.querySelectorAll<HTMLElement>('[role="option"]')).find(option => isGamepadFocusCandidate(option));
      focusGamepadElement(target ?? dropdown.trigger);
    }
    return;
  }
  if (!el) return;
  if (!dropdown) {
    // Keep A out of nodes left behind by a closing submenu or layer.
    const candidates = focusables(undefined, el);
    if (!candidates.includes(el)) {
      const gameMenu = document.querySelector<HTMLElement>('[data-gp-game-quick-menu]');
      const recovery = el.closest('[data-gp-timeout-body]')
        ? document.querySelector<HTMLElement>('[data-gp-timeout-entry]')
        : el.closest('[data-gp-custom-body]')
        ? gameMenu?.querySelector<HTMLElement>('[data-gp-custom-entry]')
        : el.closest('[data-gp-game-rules-body]')
          ? gameMenu?.querySelector<HTMLElement>('[data-gp-game-rules-entry]')
          : null;
      if (!recovery || !candidates.includes(recovery) || !focusGamepadElement(recovery)) recoverGamepadFocus(candidates);
      return;
    }
  }
  // 滑块：A 进入/退出编辑模式
  if (isRangeInput(el)) {
    sendKeyFeedback('DefaultOk', el);
    if (sliderEditMode === el) {
      sliderEditMode = null;
      commitSlider(el);
      if (nativeSliderEditInput === el) stopNativeSliderEdit();
      resetSliderCadence();
      log(opts, 'A · 应用并退出滑块编辑');
    } else {
      cancelPerformanceSliderEdit();
      sliderEditMode = el;
      resetSliderCadence();
      el.dispatchEvent(new CustomEvent('gp:slider-edit-start',{bubbles:true}));
      log(opts, 'A · 进入滑块编辑模式');
    }
    return;
  }
  // 自定义下拉 → 打开菜单（与鼠标点击一致；不再顺序轮转档位）
  if (el.dataset && el.dataset.gpDropdown !== undefined) {
    const accepted = !el.dispatchEvent(new CustomEvent('gp:dropdown-open', { bubbles: true, cancelable: true }));
    if (accepted && !el.closest('[data-key-feedback-silent]')) acceptPhysicalConfirm?.();
    return;
  }
  // Fan node selectors opt into the native WebView picker. A on these
  // controls must open the same dropdown the mouse opens, rather than silently
  // cycling a value with no visible menu.
  if (el.dataset && el.dataset.gpNativeDropdown !== undefined) {
    (el as HTMLSelectElement).click();
    return;
  }
  // 原生下拉框 → 循环 option
  if (el.tagName === 'SELECT') {
    const sel = el as HTMLSelectElement;
    for (let step = 1; step <= sel.options.length; ++step) {
      const next = (sel.selectedIndex + step) % sel.options.length;
      if (next === sel.selectedIndex) break;
      if (sel.options[next].matches(':disabled, [hidden]') || sel.options[next].closest('optgroup[hidden]')) continue;
      sel.selectedIndex = next;
      sendKeyFeedback('DefaultOk', sel);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      break;
    }
    return;
  }
  // 其他可点击元素 → click
  if (typeof (el as any).click === 'function') {
    const feedbackControl = el.matches(CONFIRMABLE);
    const feedbackAccepted = feedbackControl && !el.closest('[aria-disabled="true"], [data-key-feedback-silent], [data-settings-section][aria-pressed="true"]');
    if (feedbackAccepted && !el.closest('[data-key-feedback-own-cue], [role="switch"], [role="option"], .dd-option')) {
      sendKeyFeedback('DefaultOk', el);
    }
    if (feedbackAccepted || el.dataset.gpGameControl === 'switch-program') {
      withGamepadActivation(el, () => (el as any).click());
    } else {
      (el as any).click();
    }
    if (feedbackAccepted && acceptPhysicalConfirm && !el.closest('[data-key-feedback-own-vibration]')) acceptPhysicalConfirm();
  }
}

// ── 滑块微调 ──
function adjustSlider(delta: number) {
  const el = document.activeElement as HTMLElement | null;
  if (el && el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range') {
    const inp = el as HTMLInputElement;
    // Opted-in Slider controls use step="any" to preserve off-grid Steam
    // values. Their actual user-input grid must also apply to gamepad edits.
    const step = Number(inp.dataset.gpStep) || Number(inp.step) || 1;
    const max = Number(inp.max);
    const min = Number(inp.min);
    const original = Number(inp.value);
    let v = original + delta * step;
    if (inp.dataset.gpStepBase !== undefined) {
      const base = Number(inp.dataset.gpStepBase);
      const index = (Number(inp.value) - base) / step;
      v = base + (delta > 0 ? Math.floor(index) + delta : Math.ceil(index) + delta) * step;
    }
    v = Math.max(min, Math.min(max, v));
    const power = captureKeyFeedbackPower();
    inp.value = String(v);
    const proposed = inp.valueAsNumber;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    // A synchronous input handler can retire the draft or hand focus to a new layer.
    const stillEditing = sliderEditMode === inp;
    if (!stillEditing || document.activeElement !== inp || !isGamepadFocusCandidate(inp) || !gamepadTargetInCurrentLayer(inp)) {
      // Vue can batch the step and cancel into an unchanged model prop.
      if ((stillEditing || !sliderEditMode) && inp.isConnected && inp.valueAsNumber === proposed) inp.value = String(original);
      if (stillEditing) cancelPerformanceSliderEdit();
      return;
    }
    const accepted = inp.valueAsNumber;
    if (accepted !== original) sendKeyFeedback(accepted > original ? 'SliderUp' : 'SliderDown', inp, power);
    else if (proposed === original) sendKeyFeedback('FailedNav', inp, power);
    // 不立即 dispatch change；按 A 应用并退出滑块编辑模式。
  }
}

function commitSlider(input: HTMLInputElement) {
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function resetSliderCadence(): void {
  sliderRepeatInput = null; sliderRepeatDirection = 0;
  sliderAccelStart = 0; sliderLastApply = 0;
}
function stopNativeSliderEdit(): void {
  if (!nativeSliderEditInput) return;
  nativeSliderEditInput = null;
  emitNativeEvent('gamepad.slider-edit', { active: false });
}
/** Change cadence at edit boundaries; never send an IPC message for each step. */
function syncNativeSliderEdit(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.type !== 'range' ||
      !(Number(input.dataset.gpRepeatIntervalMs) > 0) || nativeSliderEditInput === input) return;
  stopNativeSliderEdit(); resetSliderCadence();
  nativeSliderEditInput = input;
  emitNativeEvent('gamepad.slider-edit', { active: true, repeatRatePercent: editRepeatRate(Number(input.dataset.gpRepeatRatePercent)) });
}
function endNativeSliderEdit(event: Event): void {
  const ownsEdit = event.target === sliderEditMode;
  const ownsRepeat = event.target === nativeSliderEditInput;
  if (ownsEdit) sliderEditMode = null;
  if (ownsRepeat) stopNativeSliderEdit();
  if (ownsEdit || ownsRepeat) resetSliderCadence();
}

/** A panel context change cancels its edit without confirming the old value. */
function invalidateSliderEdit(event: Event): void {
  const detail = (event as CustomEvent<{panel?: HTMLElement; input?: HTMLInputElement}>).detail;
  const panel = detail?.panel ?? event.target;
  if (!(panel instanceof HTMLElement)) return;
  const invalidates = (input: HTMLInputElement | null) => !!input && (input === detail?.input || panel.contains(input));
  const ownsEdit = invalidates(sliderEditMode);
  const ownsRepeat = invalidates(nativeSliderEditInput);
  if (ownsEdit) sliderEditMode = null;
  if (ownsRepeat) stopNativeSliderEdit();
  if (ownsEdit || ownsRepeat) resetSliderCadence();
  for (const input of panel.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
    input.dispatchEvent(new CustomEvent('gp:slider-edit-reset'));
  }
}

/** Retire the armed range; only scoped editors restore a draft. */
function cancelPerformanceSliderEdit(): boolean {
  const input = sliderEditMode;
  if (!input) return false;
  sliderEditMode = null;
  if (nativeSliderEditInput === input) stopNativeSliderEdit();
  resetSliderCadence();
  input.dispatchEvent(new CustomEvent('gp:slider-edit-reset'));
  const panel = input.closest<HTMLElement>('[data-gp-performance-panel],[data-gp-slider-draft]');
  if (!panel) return false;
  if (panel.matches('[data-gp-slider-draft]')) input.dispatchEvent(new CustomEvent('gp:slider-edit-cancel', { bubbles: true }));
  else panel.dispatchEvent(new CustomEvent('gp:performance-edit-cancel'));
  return true;
}

/** A retained DOM focus cannot keep editing after a higher layer takes over. */
function keepSliderEditIn(modal: HTMLElement | null, hasDropdown: boolean): HTMLInputElement | null {
  const input = sliderEditMode;
  if (!input) return null;
  if (!hasDropdown && document.activeElement === input && isRangeInput(input) &&
      (!modal || modal.contains(input)) && isGamepadFocusCandidate(input)) return input;
  cancelPerformanceSliderEdit();
  return null;
}

// Opted-in sliders repeat on their own cadence; only explicit large-step controls change step size.
// 仅当焦点在滑块（engine 调用前已判定）时由调用方传入左右/LT/RT 状态。
function microAdjustSlider(now: number, heldL: boolean, heldR: boolean, lt: boolean, rt: boolean) {
  if (!(heldL || heldR || lt || rt)) { resetSliderCadence(); return; }
  const dir = heldR || rt ? 1 : -1;
  const input = document.activeElement as HTMLInputElement | null;
  const configured = Number(input?.dataset.gpRepeatIntervalMs);
  const accelerated = input?.dataset.gpAccelerate !== 'false';
  if (input && configured > 0) {
    if (sliderRepeatInput !== input || sliderRepeatDirection !== dir) {
      sliderRepeatInput = input; sliderRepeatDirection = dir;
      sliderAccelStart = sliderLastApply = now;
      adjustSlider(dir); // first/reversed press is immediate and exactly one step
    } else {
      const heldMs = now - sliderAccelStart;
      if (now - sliderLastApply >= editRepeatInterval(heldMs, configured, accelerated, Number(input.dataset.gpRepeatRatePercent))) {
        adjustSlider(dir * heldEditSteps(heldMs, Number(input.dataset.gpRepeatLargeStep)));
        sliderLastApply = now; // no catch-up burst after a stalled frame
      }
    }
    return;
  }
  // Other pages retain their existing repeat policy.
  if (sliderAccelStart === 0) sliderAccelStart = now;
  const held = now - sliderAccelStart;
  let step = 1, interval = SLIDER_REPEAT_BASE;
  if (accelerated && held > SLIDER_ACCEL_DELAY) {
    step = Math.min(1 + Math.floor((held - SLIDER_ACCEL_DELAY) / SLIDER_ACCEL_STEP), SLIDER_ACCEL_CAP);
    interval = Math.max(SLIDER_REPEAT_MIN, SLIDER_REPEAT_BASE - Math.floor(held / 400) * 15);
  }
  if (now - sliderLastApply >= interval) {
    adjustSlider(dir * step);
    sliderLastApply = now;
  }
}

// These two actions are global controller commands. They must remain usable
// even while simulated-mouse mode intentionally suppresses page controls.
function handleGamepadBack(opts: GamepadEngineOptions): void {
  const modal = topGamepadModal(document);
  const trigger = openGamepadDropdown(modal)?.trigger;
  // The first B exits an active slider before its enclosing modal handles B.
  // Otherwise a simulation/settings modal could close while leaving edit mode armed.
  if (keepSliderEditIn(modal, !!trigger)) {
    log(opts, cancelPerformanceSliderEdit() ? 'B · 取消性能参数编辑' : 'B · 退出滑块编辑');
    return;
  }
  keepFanNodeEditorIn(modal, !!trigger);
  if (trigger && !trigger.dispatchEvent(new CustomEvent('gp:dropdown-back', { bubbles: true, cancelable: true }))) return;
  if (offerPageCommand('back')) return;
  const backEvent = new CustomEvent('ipc:gamepad-back', { cancelable: true });
  window.dispatchEvent(backEvent);
  if (backEvent.defaultPrevented) {
    log(opts, 'B · 当前页面处理');
  } else if (sliderEditMode) {
    cancelPerformanceSliderEdit();
    log(opts, 'B · 退出滑块编辑');
  } else {
    setGamepadFocused(null);
    const active = document.activeElement as HTMLElement | null;
    active?.blur?.();
    log(opts, 'B · 返回');
  }
}

function handleGamepadEditGame(opts: GamepadEngineOptions): void {
  if (offerPageCommand('edit-game')) return;
  const modal = [...document.querySelectorAll<HTMLElement>('[data-gp-modal]')].filter(el=>el.getBoundingClientRect().height>0).pop();
  if ((modal && !modal.matches('[data-gp-game-quick-menu]') && !modal.querySelector('[data-gp-game-quick-menu]')) || document.querySelector('[data-gp-page-lock]')) return;
  const editGameEvent = new CustomEvent('ipc:gamepad-edit-game', { cancelable: true });
  window.dispatchEvent(editGameEvent);
  if (editGameEvent.defaultPrevented) {
    log(opts, 'Y · 编辑游戏识别名单');
  } else {
    log(opts, 'Y · 游戏识别菜单不可用');
  }
}

function dispatchNativeUiAction(opts: GamepadEngineOptions, action: NativeUiAction, repeat?: {repeat:boolean;heldMs:number}, navigationLink?: NativeUiActionLink, acceptPhysicalConfirm?: () => void): void {
  if (action === 'page-prev') {
    if (navigate(opts, -1, navigationLink)) setGamepadFocused(null);
    return;
  }
  if (action === 'page-next') {
    if (navigate(opts, 1, navigationLink)) setGamepadFocused(null);
    return;
  }
  if (action === 'back') {
    handleGamepadBack(opts);
    return;
  }
  if (action === 'edit-game') {
    handleGamepadEditGame(opts);
    return;
  }
  const gameMenuOpen = !!document.querySelector('[data-gp-game-quick-menu]');
  if (isMouseModeSuppressed() && !gameMenuOpen) return;
  if (action === 'debug') {
    handleGamepadStart(opts);
    return;
  }
  if (action === 'confirm') {
    activate(opts, acceptPhysicalConfirm);
    log(opts, 'A -> confirm');
    return;
  }
  if (action === 'slider-decrease' || action === 'slider-increase') {
    const modal = topGamepadModal(document);
    const hasDropdown = !!openGamepadDropdown(modal);
    const editing = keepSliderEditIn(modal, hasDropdown);
    if (hasDropdown || (modal && !modal.contains(document.activeElement))) return;
    if (offerPageCommand(action)) return;
    if (editing && editing === sliderEditMode && editing === document.activeElement) {
      const dir = action === 'slider-increase' ? 1 : -1;
      adjustSlider(dir * heldEditSteps(repeat?.repeat ? repeat.heldMs : 0, Number(editing.dataset.gpRepeatLargeStep)));
    }
    return;
  }

  const heldMs = repeat?.repeat ? repeat.heldMs : 0;
  const dx = action === 'nav-right' ? 1 : action === 'nav-left' ? -1 : 0;
  const dy = action === 'nav-down' ? 1 : action === 'nav-up' ? -1 : 0;
  if (dx === 0 && dy === 0) return;
  const modal = topGamepadModal(document);
  const ddTrigger = openGamepadDropdown(modal)?.trigger;
  // Native Raw Input is the authoritative controller path. When a fan node
  // is armed, forward the direction to the node's existing spatial-edit
  // handler instead of dropping the action and waiting for the disabled
  // browser Gamepad API loop.
  const fanNodeEditor = keepFanNodeEditorIn(modal, !!ddTrigger);
  if (fanNodeEditor) {
    fanNodeEditor.dispatchEvent(new CustomEvent('gp:spatial-edit', {
      bubbles: true,
      cancelable: true,
      detail: { dx, dy, heldMs },
    }));
    return;
  }
  const editing = keepSliderEditIn(modal, !!ddTrigger);
  if (editing) {
    if (dx !== 0) adjustSlider(dx * heldEditSteps(heldMs, Number(editing.dataset.gpRepeatLargeStep)));
    else if (dy !== 0) cancelPerformanceSliderEdit();
    return;
  }
  if (ddTrigger) {
    if (dy !== 0) {
      ddTrigger.dispatchEvent(new CustomEvent('gp:dropdown-nav', { bubbles: true, detail: { dir: dy } }));
    }
    return;
  }
  if (dx !== 0) moveFocus(dx, 0, modal, null);
  else if (dy !== 0) moveFocus(0, dy, modal, null);
}

// ── 主循环 ──
function tick(opts: GamepadEngineOptions) {
  const now = performance.now();
  const pad = getPad();
  // 窗口隐藏（在托盘）时不处理手柄输入：避免后台空转，也避免“非活动窗口仍监听”
  // 呼出期间 (summonActive) 强制视为可见，绕开 WebView2 可见态未及时刷新的窗口
  if (!summonActive && !browserLoopAllowed()) {
    // A visibility event normally cancels the frame first. Keep this guard as
    // a race-safe backstop so a callback already queued before hiding cannot
    // recreate a permanent background RAF loop.
    stopGamepadLoop();
    return;
  }
  if (pad) {
    noPadStreak = 0;
    if (!gamepadConnected) {
      gamepadConnected = true;
      log(opts, `手柄已连接: ${pad.id || 'unknown'}`);
    }
    // 唤醒后读数为冻结快照：若 timestamp 长时间停滞，重置边沿状态，
    // 待浏览器恢复轮询后下一次真实输入即被识别为新边沿（避免卡死在"无任何输入"状态）
    if (pad.timestamp !== lastPadTs) {
      lastPadTs = pad.timestamp;
      stuckSince = 0;
    } else if (stuckSince === 0) {
      stuckSince = now;
    } else if (now - stuckSince > 2000) {
      prevButtons = [];
      prevAxes = [];
      stuckSince = now;
    }
    // Use a fresh snapshot per frame, matching the stable legacy engine.
    const b = Array.from(pad.buttons, (button) => button.pressed);
    const a = Array.from(pad.axes);

    // 测试模式：B 按住 3 秒退出；期间不向程序页面派发任何其它手柄操作。
    if (testMode) {
      if (b[1]) {
        if (testBHoldStart === 0) testBHoldStart = now;
        if (now - testBHoldStart >= TEST_B_HOLD_MS) {
          testBHoldStart = 0;
          testMode = false;
          window.dispatchEvent(new CustomEvent('ipc:gamepad.testmode', { detail: false }));
          log(opts, 'B · 按住 3 秒退出手柄检测');
        }
      } else {
        testBHoldStart = 0;
      }
      prevButtons = b;
      prevAxes = a;
      rafId = requestAnimationFrame(() => tick(opts));
      return;
    }

    // 边沿检测：本次按下且上次未按下
    const pressed = (i: number) => b[i] && !prevButtons[i];
    // 方向输入（D-pad 数字键 + 左摇杆模拟）
    const heldLeft = b[14] || a[0] < -0.5;
    const heldRight = b[15] || a[0] > 0.5;
    const heldUp = b[12] || a[1] < -0.5;
    const heldDown = b[13] || a[1] > 0.5;

    // Native Raw Input is the authoritative path after it has delivered UI
    // actions. Browser Gamepad API input is intentionally not mixed with it,
    // otherwise one direction can edit the node twice.
    if (nativeChildInputOwned || nativeUiInputActive) {
      prevButtons = b;
      prevAxes = a;
      rafId = requestAnimationFrame(() => tick(opts));
      return;
    }

    // ── LB/RB (L1/R1) 切页（挂起一帧裁决，防 LB+RB 呼出组合误切页）──
    // 呼出后两键未全释放前，抑制 LB/RB 切页：呼出动作本身不产生页面移动。
    const lbDown = b[4];
    const rbDown = b[5];
    // After the summon combo is released, controllers can report a brief
    // shoulder bounce as a fresh one-button edge. Suppress that burst before
    // allowing ordinary L1/R1 page navigation again.
    if (summonSuppress && !lbDown && !rbDown) {
      summonSuppress = false;
      shoulderReleaseLockUntil = now + SUMMON_POST_RELEASE_LOCKOUT_MS;
      lbNavPending = false;
      rbNavPending = false;
    }
    const suppressPage = summonSuppress || now < shoulderReleaseLockUntil;
    if (suppressPage) {
      lbNavPending = false;
      rbNavPending = false;
    }
    // 裁决上一帧挂起的切页：另一键也已按下（呼出组合）→ 取消；否则执行切页。
    if (lbNavPending) {
      if (rbDown || suppressPage) lbNavPending = false; // 组合/呼出中：丢弃
      else if (now - lastPageSwitch > PAGE_SWITCH_COOLDOWN) { if(navigate(opts, -1)) { lastPageSwitch = now; setGamepadFocused(null); } lbNavPending = false; } // LB → 上一页
      else lbNavPending = false; // 冷却中：丢弃
    }
    if (rbNavPending) {
      if (lbDown || suppressPage) rbNavPending = false; // 组合/呼出中：丢弃
      else if (now - lastPageSwitch > PAGE_SWITCH_COOLDOWN) { if(navigate(opts, 1)) { lastPageSwitch = now; setGamepadFocused(null); } rbNavPending = false; } // RB → 下一页
      else rbNavPending = false; // 冷却中：丢弃
    }
    // 新按下边沿：先挂起待裁决（若另一键已按下则视为组合，直接不切页）
    if (pressed(4) && !rbDown && !lbNavPending && !suppressPage) lbNavPending = true;
    if (pressed(5) && !lbDown && !rbNavPending && !suppressPage) rbNavPending = true;

    // ── 模拟鼠标开启：屏蔽内页按键选择/功能 ──
    // LR、B、Y are deliberately handled outside this suppression boundary:
    // LR changes pages, B exits/backs out, and Y edits the current game rule.
    if (isMouseModeSuppressed()) {
      const gameMenuOpen = !!document.querySelector('[data-gp-game-quick-menu]');
      if (gameMenuOpen) {
        if (pressed(0)) enqueueGamepadTaskDetached(() => activate(opts));
      }
      if (pressed(1)) enqueueGamepadTaskDetached(() => handleGamepadBack(opts));
      if (pressed(3)) enqueueGamepadTaskDetached(() => handleGamepadEditGame(opts));
      prevButtons = b;
      prevAxes = a;
      rafId = requestAnimationFrame(() => tick(opts));
      return;
    }

    // ── Start → 页面局部动作（释放时触发；修饰键组合不重复触发）──
    if (pressed(9)) {
      startUsedAsModifier = false;
    }
    handleBrowserStartRelease(opts, b[9], prevButtons[9], startUsedAsModifier);

    // ── 面包按钮 ──
    if (pressed(0)) {
      enqueueGamepadTaskDetached(() => {
        activate(opts);
        log(opts, 'A · 确认');
      });
    }
    if (pressed(1)) enqueueGamepadTaskDetached(() => handleGamepadBack(opts));
    if (pressed(3)) enqueueGamepadTaskDetached(() => handleGamepadEditGame(opts));
    // ── Start 键作为修饰键：Start + 方向键快捷调节 ──
    // ⚠️ 实际调节逻辑已移到 native Raw Input 回调（仅在有输入时被唤醒），
    //    这样在游戏内全屏、窗口未聚焦时也能生效且零延迟。前端只负责：
    //    ① 按住期间屏蔽方向键的焦点移动/滑块微调；② 抑制页面局部 Start 动作（startUsedAsModifier）。
    const startHeld = b[9];
    if (startHeld) {
      startUsedAsModifier = gpSettings.tdpShortcut || gpSettings.fpsShortcut;
      lastNav = now;
    } else if (sliderEditMode && sliderEditMode === document.activeElement) {
      // 滑块编辑模式：左右调整数值（线性加速），上下/B退出（B 在上方处理）
      microAdjustSlider(now, heldLeft, heldRight, b[6], b[7]);
      if (pressed(12) || pressed(13)) {
        cancelPerformanceSliderEdit();
        log(opts, '方向键 · 退出滑块编辑');
      }
      lastNav = now;
      } else {
        // 非编辑模式：方向键一律用于页面内焦点移动——即使焦点停在滑块上，也只移动焦点，
        // 不再微调数值。滑块只有按 A（确认/点击）进入“编辑模式”后，方向键/LT/RT 才调整数值
        // （见上方 sliderEditMode 分支）。这修复了“焦点一上滑块、左右就被吃掉、无法选后续元素”。
        const dirX = heldRight ? 1 : heldLeft ? -1 : 0;
        const dirY = heldDown ? 1 : heldUp ? -1 : 0;
        const inlineEditActive = (dirX !== 0 || dirY !== 0) ? keepFanNodeEditorIn() : null;
        // A diagonal input is dispatched as one horizontal move by moveFocus;
        // use the same effective direction for the graph editor's acceleration
        // clock so changing axes never inherits the previous hold speed.
        const editDirectionKey = inlineEditActive
          ? (dirX !== 0 ? `x:${dirX}` : dirY !== 0 ? `y:${dirY}` : '')
          : '';
        const editDirectionChanged = inlineEditActive &&
          (inlineEditActive !== inlineEditElement || editDirectionKey !== inlineEditDirectionKey);
        const repeatInterval = inlineEditActive
          ? fanNodeEditRepeatInterval(inlineEditActive, now, editDirectionKey)
          : NAV_REPEAT_BASE;
        const repeatClock = inlineEditActive ? inlineEditLastRepeatAt : lastNav;
        if ((dirX !== 0 || dirY !== 0) &&
          (editDirectionChanged || now - repeatClock > repeatInterval)) {
          // ── 下拉菜单打开（teleport 到 body）时：只上下在菜单项内移动高亮，
          //    焦点严格限制在菜单内，不穿透到下层页面（修复手柄上下选出菜单外内容）；
          //    左右方向键不做事（与鼠标菜单一致，不再循环档位）──
          const ddTrigger = openGamepadDropdown(topGamepadModal(document))?.trigger;
          if (ddTrigger) {
            if (dirY !== 0) {
              // 上下：驱动 Dropdown 自己的 highlight（视觉与焦点一致），不跳出菜单
              ddTrigger.dispatchEvent(
                new CustomEvent('gp:dropdown-nav', { bubbles: true, detail: { dir: dirY } })
              );
            }
            // dirX：菜单打开时忽略左右（保持与鼠标点击菜单一致的选择体验）
          } else if (inlineEditActive) {
            const heldMs = now - inlineEditStartedAt;
            enqueueGamepadTaskDetached(() => {
              const modal = topGamepadModal(document);
              if (keepFanNodeEditorIn(modal) === inlineEditActive) {
                moveFocus(dirX, dirX !== 0 ? 0 : dirY, modal, inlineEditActive, heldMs);
              }
            });
          } else if (dirX !== 0 && dirY === 0) enqueueGamepadTaskDetached(() => moveFocus(dirX, 0));
          else if (dirY !== 0 && dirX === 0) enqueueGamepadTaskDetached(() => moveFocus(0, dirY));
          else if (dirX !== 0 && dirY !== 0) {
            // 对角线优先水平
            enqueueGamepadTaskDetached(() => moveFocus(dirX, 0));
          }
          if (inlineEditActive) inlineEditLastRepeatAt = now;
          else lastNav = now;
        }
        if (!inlineEditActive || (dirX === 0 && dirY === 0)) resetInlineEditCadence();
      }

    prevButtons = b;
    prevAxes = a;
  } else {
    // 无手柄：连续若干帧后停止循环（Grace 防瞬时断连误杀），省 CPU
    noPadStreak++;
    if (noPadStreak >= NO_PAD_GRACE) {
      rafId = 0; // 标记停止；本帧不再重排，待连接/可见/唤醒事件重启
      return;
    }
  }
  rafId = requestAnimationFrame(() => tick(opts));
}

function gamepadWakeScope(state: SharedPowerLifecycleSnapshot | null): string | null {
  return state?.known === true && state.gamepadUiRestart === true && state.suspendSerial !== undefined &&
    isSharedPowerLifecycleAdmitted(state) ? `${state.generation}:${state.suspendSerial}` : null;
}

let gamepadWakeCleanup: (() => void) | null = null;
let gamepadSettingsCleanup: (() => void) | null = null;
function watchGamepadSettings(): () => void {
  let active = true;
  let requested: string | undefined;
  const refresh = () => {
    const native = isNativeRuntime === true;
    const permit = captureSharedPowerPublicationPermit();
    const key = native ? (permit && `${sharedPowerOperationKey(getSharedPowerLifecycle())}:${permit.wire.powerPublicationRevision}`) : 'browser';
    if (!active || !key || key === requested) return;
    requested = key;
    const revision = gamepadSettingsEventRevision;
    void summonGet(permit).then(settings => {
      if (active && requested === key && revision === gamepadSettingsEventRevision && (!native || permit?.current())) {
        gpSettings = { ...gpSettings, ...settings };
      }
    }).catch(() => undefined);
  };
  const stop = isNativeRuntime === true ? onSharedPowerLifecycle(refresh, {
    observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true, onReadyRecheck: refresh,
  }) : undefined;
  refresh();
  return () => { active = false; stop?.(); };
}
function watchGamepadWake(opts: GamepadEngineOptions): () => void {
  let focusTimer: { id: number; admissionRevision: number } | null = null;
  let pendingFocus: string | null = null;
  let applied = gamepadWakeScope(getSharedPowerLifecycle());
  let restarting: string | null = null;
  const cancelTimer = () => {
    const timer = focusTimer;
    focusTimer = null;
    if (timer) window.clearTimeout(timer.id);
  };
  const armFocus = (scope: string, current: () => boolean) => {
    if (pendingFocus !== scope || !current()) return;
    // A nested Ready can hide the denial from this subscriber. Keep the
    // completed input restart, but retire the timer from the old admission.
    const admissionRevision = getSharedPowerLifecycle()?.admissionRevision ?? 0;
    if (focusTimer?.admissionRevision === admissionRevision) return;
    cancelTimer();
    const timer = { admissionRevision, id: window.setTimeout(() => {
      if (focusTimer !== timer) return;
      focusTimer = null;
      if (!current() || (getSharedPowerLifecycle()?.admissionRevision ?? 0) !== admissionRevision) return;
      pendingFocus = null;
      if (browserLoopAllowed()) recoverUnsettledGamepadFocus();
    }, 120) };
    focusTimer = timer;
  };
  const stop = onSharedPowerLifecycle(state => {
    if (engineOpts === opts) {
      const power = getSharedPowerLifecycle();
      reconcilePendingMouseMode(power);
      if (isNativeRuntime) reconcileNativePadPresence(power);
    }
    const scope = gamepadWakeScope(state);
    if (!scope || engineOpts !== opts) { cancelTimer(); return; }
    const current = () => engineOpts === opts && gamepadWakeScope(getSharedPowerLifecycle()) === scope;
    if (scope === applied) { armFocus(scope, current); return; }
    if (scope === restarting) return;
    if (!current()) return;
    const previous = restarting;
    restarting = scope;
    cancelTimer();
    pendingFocus = null;
    try {
      traceGamepadAdmission('owner-restart', '', { ownerTransitionSchema: 1, phase: 'before-call', transition: 'restart', trigger: 'gamepad-restart' });
      inputOwnerRuntime.stop('suspend');
      traceGamepadOwnerResult('stop', 'gamepad-restart', 'suspend');
      publishOwnerTrace();
      // Publishing the stopped owner can synchronously retire this Ready.
      if (!current()) return;
      restartGamepadState();
      if (summonActive) inputOwnerRuntime.summon();
      else inputOwnerRuntime.start();
      applied = scope;
      // A pending notification can interrupt focus recovery after the owner is restored.
      pendingFocus = scope;
      traceGamepadOwnerResult(summonActive ? 'summon' : 'start', 'gamepad-restart');
      publishOwnerTrace();
      if (!current()) return;
      if (hasConnectedPad() && browserLoopAllowed()) ensureLoop(opts);
      armFocus(scope, current);
    } finally {
      restarting = previous;
    }
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
  // This compatibility event can ask for a read; it cannot reset input itself.
  const hint = (event: Event) => {
    const generation = (event as CustomEvent<{ generation?: number }>).detail?.generation;
    const current = getSharedPowerLifecycle();
    if (generation !== undefined && current && generation < current.generation) return;
    if (generation !== current?.generation || !gamepadWakeScope(current))
      requestSharedPowerLifecycleReconcile('gamepad.restart');
  };
  window.addEventListener('ipc:gamepad.restart', hint);
  return () => { window.removeEventListener('ipc:gamepad.restart', hint); stop(); cancelTimer(); pendingFocus = null; };
}

export function startGamepad(opts: GamepadEngineOptions): () => void {
  engineOpts = opts;
  inputOwnerRuntime.start();
  traceGamepadAdmission('engine-start', '', { ownerTransitionSchema: 1, phase: 'after-call', transition: 'start', trigger: 'app-mount' });
  publishOwnerTrace();
  gamepadWakeCleanup?.();
  gamepadWakeCleanup = watchGamepadWake(opts);
  gamepadSettingsCleanup?.();
  gamepadSettingsCleanup = watchGamepadSettings();
  if (rafId) return () => stopGamepad();
  prevButtons = [];
  prevAxes = [];
  mouseModeCleanup?.();
  mouseModeCleanup = watchMouseModeState((state, readbackPermit) => {
    if (isNativeRuntime !== true || state === null) {
      mouseModeSuppress = state?.on === true;
      mouseModePowerKey = undefined;
      pendingMouseMode = undefined;
      return;
    }
    if (readbackPermit) {
      const power = getSharedPowerLifecycle();
      if (state.stateKnown === true && !state.pending && isUiPowerReady(power) &&
          readbackPermit.current() && readbackPermit.operationKey === sharedPowerOperationKey(power)) {
        pendingMouseMode = undefined;
        mouseModeSuppress = state.on;
        mouseModePowerKey = readbackPermit.operationKey;
      }
      return;
    }
    const original = state.noticePowerScope;
    if (!original) return;
    const power = getSharedPowerLifecycle();
    const floor = inputPowerScopeFloor(power);
    if (original.some((part, index) => part < floor[index]) ||
        pendingMouseMode?.scope.some((part, index) => part > original[index])) return;
    const atFloor = original.every((part, index) => part === floor[index]);
    if (atFloor && isUiPowerReady(power) && sharedPowerWriteScope(power)) {
      pendingMouseMode = undefined;
      if (power?.publicationAdmissionReused) return;
      mouseModeSuppress = state.on;
      mouseModePowerKey = sharedPowerOperationKey(power);
      return;
    }
    // An early receipt can request readback. Only a matching Ready can use it.
    if (atFloor && mouseModePowerKey?.startsWith(original.join(':') + ':')) return;
    const alreadyPending = pendingMouseMode?.scope.every((part, index) => part === original[index]);
    pendingMouseMode = { on: state.on, scope: original };
    if (!atFloor && !alreadyPending) requestSharedPowerLifecycleScopedReadback(original);
  });
  // 仅检测到手柄时才启动 60fps 循环；无手柄保持停止，由连接/可见/唤醒事件拉起（省 CPU）
  if (hasConnectedPad() && browserLoopAllowed()) {
    log(opts, '手柄引擎已启动（检测到手柄）');
    ensureLoop(opts);
  } else {
    log(opts, '手柄引擎就绪（无手柄，待连接）');
  }
  return () => stopGamepad();
}
let mouseModeCleanup: (() => void) | null = null;
function stopGamepadLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}
export function stopGamepad() {
  traceGamepadAdmission('engine-stop', '', { ownerTransitionSchema: 1, phase: 'before-call', transition: 'stop', trigger: 'engine-stop' });
  if (mouseModeCleanup) { mouseModeCleanup(); mouseModeCleanup = null; }
  mouseModeSuppress = false;
  mouseModePowerKey = undefined;
  pendingMouseMode = undefined;
  gamepadWakeCleanup?.();
  gamepadWakeCleanup = null;
  gamepadSettingsCleanup?.();
  gamepadSettingsCleanup = null;
  cancelSummonFocus();
  stopGamepadLoop();
  inputOwnerRuntime.stop('close');
  traceGamepadOwnerResult('stop', 'engine-stop', 'close');
  publishOwnerTrace();
  restartGamepadState();
  sliderEditMode = null;
  stopNativeSliderEdit(); resetSliderCadence();
  summonActive = false;
  summonSuppress = false;
  overlayPresentationActive = false;
  overlayPresentationSession = '';
  nativeUiInputActive = false;
  nativeUiOwnerInterval = {};
  nativeChildInputOwned = false;
  inputHostTargetActiveScope = undefined;
  engineOpts = null;
}
