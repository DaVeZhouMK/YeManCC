import { normalizeScreenTouchpadSummon } from './screenTouchpadDefaults';
/** Scenes replace the one global configuration; dedicated game profiles keep priority. */
import { loadSettings, loadScopedSettings, SettingsPowerSuperseded, updateSettings, updateSettingsWithReceipt, updateSettingsForInputReceipt, compareAndSwapInputSettings, getSettingsRecoveryState, getSettingsGeneration, assertSettingsGeneration, saveQuickAppList, captureQuickAppListPower, type UnifiedSettings, type InputSettingsSnapshot } from './settingsRepository';
import { inputApplicationRequest, readInputApplicationRequest, inputApplicationFromGamepad, sameInputApplication, type InputApplicationProof, type InputApplicationRequest } from './inputApplicationReceipt';
import { bootRefreshRate, validBootMonitorAlert, sharedMonitorAlerts, hasStoredBootOverview, readBootModeDocumentHeader, cloneBootValue, normalizeBootConfig, normalizeBootModeDocument, normalizeBootStartupResult, previewBootMode, unresolvedBootModeModules, mergeBootConfig, isBootModeId, type BootStartupResult, type BootModuleReceipt, type BootModuleReceipts, resolveBootMode, executeBootModeSteps, BOOT_MODE_MODULES, type BootModeDocument, type BootModeId, type BootModeCategory, type BootModeSnapshot, type BootModeModule, type BootDeviceCapabilities, type BootApplyStep } from './bootModeModel';
import { confirmedSteamStartupFile, EARLY_START_SKIPPED, BOOT_PREPARATION_STEPS, normalizeBootPreparation, retainBootModeDocumentMetadata, sameBootModeEditableContent, startupBootMode, type BootModePreparation, type BootPreparationStep, type BootConfig } from './bootModeModel';
import { snapshotSettingsData } from './settingsSnapshot';
import { useCurrentGyroDevice, isBootFrontendPath, isBuiltinBootApp, COMMON_BOOT_MODULES } from './bootModeModel';
import { defaultContinuousBank, normalizeControlPowerSchemes, performanceConsumptionSignature } from './performanceControls';
import { bootPerformanceBanks } from './bootModePerformance';
import { BootSettingsVersionError, bootLaunchDelay, hasBootScheduleSettings, missingBootFrameSides } from './bootModeModel';
import { continuousControlsFromSchedule, snapshotPerformanceSchedule, loadPerformanceSchedule, applyPerformanceConfiguration, onContinuousPerformanceApplied, type ContinuousPerformanceApplicationContext } from './performanceSchedule';
import { getPolicyGame } from './gamePolicyTarget';
import { isGameStatusCurrent } from './gamedetect';
import { frameRatePair, legacyFrameRatePair, templateFrameRatePair } from './frameRateModel';
import { normalizeMonitorAlerts, normalizeMonitorOutput } from './monitorHudModel';
import { effectiveMonitorOutput, legacySwitchedHudTiming, readMonitorHudVisibility, withSharedHudTiming, type HudVisibility } from './monitorHudVisibility';
import { readMonitorOutputPreferences, saveMonitorOutputPreferences, monitorOutputCoordinator, onMonitorOutputApplied } from './monitorOutput';
import { screenTouchpadsGet, screenTouchpadsSaveProfiles, screenTouchpadDefaults, screenTouchpadWriteKey, type ScreenTouchpadPersona, type ScreenTouchpadConfig } from './screenTouchpads';
import { getMouseModeState, setMouseModeEnabled, setMouseModePolicy, setMouseBackend, type MouseModeState, type MouseBootContext } from './gameproc';
import { batteryCharge } from './batteryCharge';
import { duplicateStartupPaths, startupCollisionKey, reservedStartupId, quickAppPathKey as applicationKey } from './quickAppDefaults';
import { steamUi, type SteamUiState } from './steamUi';
import { steamAppearance } from './steamAppearance';
import { deckySidebar } from './deckySidebar';
import { getUiSettings, loadUiSettings, setBootBackgroundPreferences, setBootSteamWallpaperPreferences, type UiSettings } from './uiSettings';
import { setTrayResident, type TrayPower } from './trayResident';
import { shell, display, proc, fs } from './api';
import { bootDisplayModes } from './bootDisplayModes';
import { normalizeInputStartupPreferences } from './inputStartupPolicy';
import { gyroMotionParamsForPreset, isGyroPresetKey } from './gyroPresetModel';
import { readBootDisplay, applyBootBrightness, readBootSteamStartup } from './bootModePlatform';
import { getLastGamepadState, invoke, on } from './ipc';
import { readVirtualTargetPolicy } from './virtualTargetPolicy';
import { detectGameCorePolicy } from './gameCorePolicy';
import { confirmedVolume, radioRequest, type VolumeReceipt } from './gameMenuTools';
import { onInputShortcutRuntime } from './inputShortcutRuntimeState';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, sharedPowerOperationKey, sharedPowerWriteScope } from './powerLifecycleState';
import {fxSound} from './fxSound';
import { equalSettingsDocuments } from './settingsBaseline';
import { computeInputConfigHash } from './inputConfigHash';
import {bootStartupReceiptOwner, projectBootPreferenceExtensions, rememberOrdinaryPerformancePreferences, retireBootHudBankTiming, startupMarkerKeys, type BootStartupReceiptOwner, type BootPreferenceWrite} from './bootModeGlobalPreferences';
import { readSteamLinkedConfig } from './steamLinkedConfig';
import { readGamingHomeConfiguration, writeGamingHomeStartup, steamMasterSet, STEAM_ADDONS, fxExists, getTdpExecutionCapability, detectPerformanceTemplate, cachedPerformanceTemplate, cachedInitialTdpWatts } from './yeman';
const PERSONAS = ['disabled', 'elite', 'steamdeck', 'dualsense-edge'] as const;
const MODULE_KEY = 'bootModes';
const object = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
/** Canonicalize local Steam parameters without changing IMU power or another preset's bank. */
function bootGyroMotion(value: unknown): Record<string, any> {
    const motion = { ...object(value) };
    const preset = isGyroPresetKey(motion.activePreset) ? motion.activePreset : motion.preset;
    if (preset === 'steam') Object.assign(motion, gyroMotionParamsForPreset('steam', { steam: motion }));
    if (isGyroPresetKey(preset)) Object.assign(motion, { preset, activePreset: preset });
    const presets = object(motion.presets);
    if (presets.steam && typeof presets.steam === 'object' && !Array.isArray(presets.steam)) {
        const steam = gyroMotionParamsForPreset('steam', presets);
        for (const key of ['enabled', 'virtualPadLink', 'preset', 'activePreset', 'presets']) delete steam[key];
        motion.presets = { ...presets, steam };
    }
    return motion;
}
/** Runs only on model-owned copies, through the existing save/restore transactions. */
function normalizeBootGyroSnapshots(document: BootModeDocument): BootModeDocument {
    const normalize = (snapshot: Partial<BootModeSnapshot> | undefined) => {
        if (snapshot?.gyro && Object.prototype.hasOwnProperty.call(snapshot.gyro, 'motion'))
            snapshot.gyro = { ...snapshot.gyro, motion: bootGyroMotion(snapshot.gyro.motion) };
    };
    normalize(document.global); normalize(document.activeSnapshot);
    for (const scene of [...Object.values(document.scenes), ...Object.values(document.presets).flatMap(bank => Object.values(bank ?? {}))]) {
        normalize(scene.overrides); normalize(scene.rememberedOverrides);
    }
    return document;
}
// Native settings writers may reorder object keys on disk. Only a value
// change should trigger a module write or invalidate a matching receipt.
const same = equalSettingsDocuments;
const text = (error: unknown) => error instanceof Error ? error.message : String(error);
const steamConnected = (state: SteamUiState | null | undefined) => state?.known === true && state.running && state.pid > 0 && !!state.birth && state.birth !== '0';
const READ_TIMEOUT_MS = 4000;
const pendingReads = new Map<string, Promise<unknown>>();
let readGeneration = -1;
/** Read-only observations have a deadline. A timed-out request is reused until
 * it settles unless the observation is scoped to a single owner. A scoped
 * caller waits for a new opportunity instead of reusing another owner's read.
 * Writes deliberately never use this helper: a timeout is not cancellation. */
async function readOnce<T>(read: () => Promise<T>, label: string, reusePending = true, scope?: { key: string; signal?: AbortSignal }): Promise<T> {
    scope?.signal?.throwIfAborted();
    const generation = getSettingsGeneration();
    if (readGeneration !== generation) { pendingReads.clear(); readGeneration = generation; }
    const key = scope ? `${label}:${scope.key}` : label;
    let pending = pendingReads.get(key) as Promise<T> | undefined;
    if (pending && !reusePending) throw Error(label + '读取尚未结束，请稍后重试');
    if (!pending) {
        pending = Promise.resolve().then(() => {
            scope?.signal?.throwIfAborted();
            return read();
        });
        pendingReads.set(key, pending);
        const observed = pending;
        const forget = () => { if (pendingReads.get(key) === observed) pendingReads.delete(key); };
        void pending.then(forget, forget);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
        const result = await Promise.race([pending, new Promise<T>((_, reject) => {
            timer = setTimeout(() => reject(Error(label + '读取超时，请稍后重试')), READ_TIMEOUT_MS);
            const signal = scope?.signal;
            if (signal) {
                abort = () => {
                    if (pendingReads.get(key) === pending) pendingReads.delete(key);
                    reject(signal.reason);
                };
                signal.addEventListener('abort', abort, { once: true });
            }
        })]);
        scope?.signal?.throwIfAborted();
        assertSettingsGeneration(generation);
        return result;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (abort) scope?.signal?.removeEventListener('abort', abort);
    }
}
async function readStartupSettings(label: string, power?: StartupPower): Promise<UnifiedSettings> {
    if (!power) return readOnce(loadConfirmedBootSettings, label);
    const check = () => {
        if (!power.current()) throw new SettingsPowerSuperseded('开机配置读取的电源许可已失效');
    };
    check();
    const key = [...power.wire.powerScope, power.wire.powerPublicationRevision].join(':');
    try {
        const settings = await readOnce(() => loadScopedSettings({ ...power.wire, check }), label, true, { key });
        check();
        return settings;
    } catch (error) {
        check();
        throw error;
    }
}
async function optional<T>(read: () => Promise<T>, label: string): Promise<T | null> {
    try { return await readOnce(read, label); }
    catch { return null; }
}
export interface BootModeContext {
    startupResult?: BootStartupResult;
    requiresCapture?: boolean;
    initialSource?: BootModeInitialSource;
    document: BootModeDocument;
    baseline: BootModeSnapshot;
    support: BootDeviceCapabilities;
    apps: Array<{
        id?: string;
        name: string;
        path: string;
    }>;
}
export interface BootModeReceipt {
    mode: BootModeId;
    applied: string[];
    skipped: string[];
    pending: string[];
    modules?: BootModuleReceipts;
}
function recordModule(receipt: BootModeReceipt, id: BootModeModule, state: BootModuleReceipt['state'], detail?: string, requested?: BootModuleReceipt['requested']): void {
    receipt.modules ??= {};
    receipt.modules[id] = { state, ...(detail ? { detail } : {}), ...(requested ? { requested: cloneBootValue(requested) } : {}) };
}
// The persisted switch and the Steam connection are independent. Never
// re-enable an already enabled service just to obtain an application receipt.
function recordDeckyIssue(receipt: BootModeReceipt, state: Awaited<ReturnType<typeof deckySidebar.get>>): boolean {
    if (!state.enabled) return false;
    const failed = state.phase === 'failed';
    const detail = state.recovery?.phase === 'manual-required' ? 'Decky：连接未恢复，请在 Steam 设置页检查连接并手动修复'
        : failed ? 'Decky：启动失败，请在 Steam 设置页检查连接'
        : state.recovery?.phase === 'recovering' ? 'Decky：正在恢复连接'
        : state.phase === 'unavailable' ? 'Decky：连接暂不可用，请在 Steam 设置页检查连接'
        : state.phase !== 'loader-started' || state.mirrorConnected !== true || state.powerReady === false
            ? 'Decky：已启用，等待 Steam 连接' : '';
    if (!detail) return false;
    receipt.pending.push(detail);
    recordModule(receipt, 'steamDecky', failed ? 'failed' : 'waiting', detail);
    return true;
}
let queue: Promise<unknown> = Promise.resolve();
const serialized = <T>(run: () => Promise<T>): Promise<T> => { const result = queue.then(run); queue = result.catch(() => { }); return result; };
const LABELS: Record<BootModeModule, string> = { output: '声音', wireless: '无线连接', performance: '性能调度', charge: '充电限制', input: '模拟鼠标', gyro: '陀螺仪', touch: '屏幕触摸配置', audioOptimization: '掌机音质优化', frameGeneration: '小黄鸭联动', softwareLaunch: '快捷应用联动', steamAppearance: 'Steam 美化', steamWallpaper: 'Steam 动态壁纸', steamDecky: 'Decky', monitor: '监控', display: '画面', background: 'YMCC 背景' };
const INPUT_PROOF_WAITING = '手柄输出：等待本次配置的原生输出回执';
const GYRO_PROOF_WAITING = '陀螺仪：等待本次配置的原生传感器回执';
const inputProofPending = (module: 'input' | 'gyro') => module === 'input' ? INPUT_PROOF_WAITING : GYRO_PROOF_WAITING;
const inputProofLabel = (module: 'input' | 'gyro') => module === 'input' ? '虚拟手柄' : LABELS.gyro;
function recordInputRequest(receipt: BootModeReceipt, input: InputSettingsSnapshot, excluded: ReadonlySet<BootModeModule> = new Set()): void {
    const request = inputApplicationRequest(input);
    for (const module of ['input', 'gyro'] as const) {
        if (excluded.has(module)) continue;
        recordModule(receipt, module, 'saved', '配置已保存；等待本次修订的原生生效回执',
            normalizeBootConfig({ inputApplication: request,
                ...(module === 'input' ? { outputTarget: input.outputTarget } : { motion: input.gyroMotion }) }));
        if (!receipt.pending.includes(inputProofPending(module))) receipt.pending.push(inputProofPending(module));
    }
}
const BACKGROUND_KEYS = ['theme', 'dynamicBackgroundEnabled', 'backgroundOpacity', 'backgroundBlur', 'videoBatteryPause'] as const;
function bootInputOwnership(value: unknown): Record<string, any> {
    const ownership = { ...object(value) };
    delete ownership.externalControllerPriority;
    delete ownership.fseWakeReconnect;
    return ownership;
}
const backgroundSettings = (value: UiSettings) => Object.fromEntries(BACKGROUND_KEYS.map(key => [key, value[key]]));
const TOUCH_KEYS = Object.keys(screenTouchpadDefaults('disabled')) as Array<keyof ScreenTouchpadConfig>;
function touchConfig(value: Partial<ScreenTouchpadConfig>) { const next=normalizeScreenTouchpadSummon(value);return Object.fromEntries(TOUCH_KEYS.filter(key => next[key] !== undefined).map(key => [key, next[key]])); }
interface BootModeSharedReads {
    charge: ReturnType<typeof optional<Awaited<ReturnType<typeof batteryCharge.get>>>>;
}
function sharedBootModeReads(): BootModeSharedReads {
    return { charge: optional(() => batteryCharge.get(undefined, 'boot-capture'), '充电限制状态') };
}
export async function captureBootModeSnapshot(shared?: BootModeSharedReads, observe?: (stage: string) => void, options?: { skipAppearance?: boolean; onMouseRead?: (state: MouseModeState) => void; onDeckyRead?: (state: Awaited<ReturnType<typeof deckySidebar.get>>) => void }): Promise<BootModeSnapshot> {
    const generation = getSettingsGeneration();
    observe?.('settings');
    const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
    observe?.('preferences');
    const [config] = await Promise.all([readOnce(loadPerformanceSchedule, '性能调度设置'), readOnce(loadUiSettings, '界面设置')]);
    observe?.('owners');
    const [mouse, charge, monitor, fx, appearance, decky, screen, profiles] = await Promise.all([
        optional(getMouseModeState, '模拟鼠标状态'), shared?.charge ?? optional(() => batteryCharge.get(undefined, 'boot-capture'), '充电限制状态'), readOnce(readMonitorOutputPreferences, '监控设置'), optional(fxExists, '掌机音质优化'),
        options?.skipAppearance ? null : optional(() => steamAppearance.read(), 'Steam 美化设置'),
        optional(() => deckySidebar.get(), 'Decky 状态'), optional(readBootDisplay, '画面模式'),
        Promise.all(PERSONAS.map(async (persona) => [persona, await optional(() => screenTouchpadsGet(persona), '屏幕触摸配置 ' + persona)] as const)),
    ]);
    assertSettingsGeneration(generation);
    const input = settings.input;
    // Effective Steam ownership may belong to a dedicated game. Capture the base route only.
    const delegated = input.outputTarget.persona === 'steamdeck';
    const masked = mouse?.controlAllowed === false || mouse?.provider === 'steam';
    if (mouse) options?.onMouseRead?.(mouse);
    if (decky) options?.onDeckyRead?.(decky);
    const savedMouse = masked ? savedMousePreference(settings.gamepad) : null;
    const baseBackend = savedMouse ? savedMouse.mouseBackend : String(mouse?.backend) === 'gamebar' ? 'ymcc' : mouse?.backend;
    const basePolicy = savedMouse ? savedMouse.mousePolicy : mouse?.mode;
    const baseMouse = delegated ? 'steamdeck' : savedMouse ? savedMouse.mouse
        : mouse?.stateKnown === false ? null : mouse ? mouse.mode === 'auto' ? 'auto'
            : mouse.mode === 'on' ? baseBackend : 'off' : null;
    // A failed read stays unknown. It must not become a fabricated OFF value later applied to hardware.
    const chargeLimit = charge?.ok === true ? charge.requestedLimit ?? charge.currentLimit ?? null : null;
    const chargeEnabled = charge?.ok !== true ? null : charge.managed === false ? false : typeof chargeLimit === 'number' ? chargeLimit < 100 : null;
    return cloneBootValue({
        performance: { schedule: config, powerSchemes: normalizeControlPowerSchemes(config.powerSchemes), controls: continuousControlsFromSchedule(config), frames: storedBootFrames(settings) },
        output: { volume: null }, wireless: { wifi: null, bluetooth: null },
        charge: { enabled: chargeEnabled, limit: chargeLimit },
        input: { persona: input.outputTarget.persona, outputTarget: input.outputTarget, ownership: bootInputOwnership(input.ownership), mouseBackend: baseBackend ?? null, mousePolicy: basePolicy ?? null, mouse: baseMouse,
            ...(mouse?.desktopMousePreset !== undefined && !masked ? { desktopMousePreset: mouse.desktopMousePreset } : {}) },
        gyro: { motion: bootGyroMotion(input.gyroMotion) },
        touch: { profiles: Object.fromEntries(profiles.filter(([, state]) => state).map(([persona, state]) => [persona, touchConfig(state!)])) },
        audioOptimization: { enabled: fx }, frameGeneration: { enabled: false }, softwareLaunch: { paths: [], timing: 'scene', delay: 0 },
        steamAppearance: { states: appearance ? Object.fromEntries(appearance.themes.map(item => [item.name, item.configured])) : {} },
        steamWallpaper: { enabled: getUiSettings().steamDynamicWallpaperEnabled, download: getUiSettings().steamWallpaperBackgroundDownload, cpuThreshold: getUiSettings().steamWallpaperDownloadCpuThreshold },
        steamDecky: { enabled: decky?.enabled ?? null }, monitor: { preferences: monitor },
        display: screen?.powerCurrent() ? { brightness: screen.brightness, resolution: screen.resolution, hz: screen.hz }
            : { brightness: null, resolution: 'native', hz: 'native' }, background: { ui: backgroundSettings(getUiSettings()) },
    } as unknown as BootModeSnapshot);
}
export async function readBootModeSupport(category?: BootModeCategory, shared?: BootModeSharedReads): Promise<BootDeviceCapabilities> {
    const generation = getSettingsGeneration();
    const performance = !category || category === 'performance';
    const [core, tdp, charge] = await Promise.all([
        performance ? optional(detectGameCorePolicy, 'CPU 核心架构') : null,
        performance ? optional(getTdpExecutionCapability, '性能调度能力') : null,
        !category ? shared?.charge ?? optional(() => batteryCharge.get(undefined, 'boot-capture'), '充电限制状态') : null,
    ]);
    assertSettingsGeneration(generation);
    return {
        ...(performance ? {
            // Efficiency classes and SMT come from separate native reads.
            // Only positive, equal thread/core counts confirm absence of SMT.
            smt: { state: core?.smtAvailable ? 'supported' :
                core && core.smtPhysical > 0 && core.smtLogical === core.smtPhysical ? 'unsupported' : 'unknown',
                reason: '超线程由全局性能调度管理' },
            hybridCores: { state: core?.detected ? (core.heterogeneous ? 'supported' : 'unsupported') : 'unknown', reason: core?.detected ? '按本机 CPU 架构判断' : '尚未确认 CPU 架构' },
            performance: { state: tdp?.ready ? 'supported' : 'unknown', reason: tdp?.error || '实际功耗范围由原性能调度接口校验' },
        } : {}),
        ...(!category ? {
            charge: { state: charge?.supported ? 'supported' : charge?.kind === 'unsupported' ? 'unsupported' : 'unknown', reason: charge?.reason || '充电能力尚未确认', choices: charge?.choices },
        } : {}),
        ...(!category || category === 'input' || category === 'gyro' ? { gyro: { state: 'unknown', reason: '启用时由原输入接口确认设备与体感来源' } } : {}),
    };
}
/** Opaque renderer-local provenance for the first unsaved mode document.
 * Neither its token nor its captured settings are serialized into preferences. */
export interface BootModeInitialSource { readonly generation: number; }
const initialSourceSnapshots = new WeakMap<BootModeInitialSource, Record<string, unknown>>();
const initialDocumentSources = new WeakMap<BootModeDocument, BootModeInitialSource>();
function firstModeSourceValues(settings: UnifiedSettings): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    const paths = ['performanceSchedule', 'rtss/frameRates', 'rtss/templateDefaults', 'rtss/monitorOutput',
        'startupDesired/virtualGamepadPersona', 'startupDesired/gyroPreset',
        'gamepad/mouseMode', 'gamepad/mouseBackend', 'screenTouchpads/profiles',
        'extensions/deckySidebar/enabled', 'extensions/deckySidebar/disabledReason', 'extensions/bootModes', 'ui/theme', 'ui/dynamicBackgroundEnabled',
        'ui/backgroundOpacity', 'ui/backgroundBlur', 'ui/videoBatteryPause', 'ui/steamDynamicWallpaperEnabled',
        'ui/steamWallpaperBackgroundDownload', 'ui/steamWallpaperDownloadCpuThreshold'];
    if (!settings.rtss.frameRates?.ac || !settings.rtss.frameRates?.dc) paths.push('tdp/fpsLimit');
    for (const path of paths) {
        let value: any = settings, present = true;
        for (const key of path.split('/')) {
            if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) { present = false; break; }
            value = value[key];
        }
        values[path] = present ? { present: true, value: cloneBootValue(value) } : { present: false };
    }
    const input = cloneBootValue(object(settings.input));
    for (const key of ['appliedRevision', 'appliedConfigHash', 'pendingConfigHash', 'hostAcknowledgedRevision', 'hostAcknowledgedConfigHash', 'applyStatus']) delete input[key];
    values.input = input;
    return values;
}
function assertInitialModeSource(settings: UnifiedSettings, source?: BootModeInitialSource): void {
    // Report incompatible replacements before an ordinary draft conflict so
    // the overview can suspend edits and selection until a compatible reload.
    const stored = readBootModeDocumentHeader(settings.extensions?.[MODULE_KEY]);
    if (!source && stored) return;
    const expected = source && initialSourceSnapshots.get(source);
    if (!expected || source!.generation !== getSettingsGeneration() || !equalSettingsDocuments(expected, firstModeSourceValues(settings)))
        throw Error('首次开机模式草稿来源已变化或无法确认，请重新读取；原配置与草稿已保留');
}
export function readStoredBootMode(settings: UnifiedSettings, baseline: BootModeSnapshot): BootModeDocument {
    const saved = settings.extensions?.[MODULE_KEY];
    const document = normalizeBootModeDocument(saved, baseline);
    const timing = legacySwitchedHudTiming(settings.rtss.monitorOutput, saved);
    if (timing) document.global.monitor.preferences = withSharedHudTiming(document.global.monitor.preferences, timing);
    retireBootHudBankTiming(document.global.monitor.preferences);
    // Runtime input and the old startupDesired mirror are not boot intent.
    const fresh = object(saved).schema !== 1;
    if (fresh) {
        // Existing durable choices win over temporary native state on every
        // first-document entry, including the full editor and startup restore.
        const durable = savedOverviewSnapshot(settings, baseline.performance.schedule as any);
        for (const module of ['input', 'gyro', 'background', 'steamWallpaper', 'monitor'] as const)
            document.global[module] = cloneBootValue(durable[module]);
        const profiles = object(object(settings.screenTouchpads).profiles);
        const savedProfiles = Object.fromEntries(PERSONAS.filter(persona => profiles[persona] && typeof profiles[persona] === 'object' && !Array.isArray(profiles[persona]))
            .map(persona => [persona, touchConfig(profiles[persona])]));
        document.global.touch = mergeBootConfig(document.global.touch, { profiles: savedProfiles });
        const decky = object(settings.extensions?.deckySidebar);
        // Native safety shutdown records the fault alongside OFF. It carries no user preference.
        if (decky.enabled === false && typeof decky.disabledReason === 'string' && decky.disabledReason.trim())
            document.global.steamDecky.enabled = null;
        else if (typeof decky.enabled === 'boolean') document.global.steamDecky.enabled = decky.enabled;
    }
    const input = document.global.input;
    if (fresh) {
        input.persona = 'disabled';
        input.outputTarget = { ...object(input.outputTarget), persona: 'disabled', buttonMappingEnabled: false, gyroEnabled: false };
    }
    const motion = object(document.global.gyro.motion);
    if (fresh) motion.enabled = false;
    document.global.gyro = { ...document.global.gyro, motion };
    if (fresh) {
        const source = Object.freeze({ generation: getSettingsGeneration() });
        initialSourceSnapshots.set(source, firstModeSourceValues(settings));
        initialDocumentSources.set(document, source);
    }
    Object.assign(document.global.input, savedMousePreference(settings.gamepad));
    return normalizeBootGyroSnapshots(document);
}
function savedMousePreference(gamepad: UnifiedSettings['gamepad']) {
    const backend = ['gamebar', 'ymcc', 'steam'].includes(gamepad.mouseBackend) ? 'ymcc' : 'joyxoff';
    const policy = !['steam'].includes(gamepad.mouseBackend) && (gamepad.mouseMode === 'auto' || gamepad.mouseMode === 'on') ? gamepad.mouseMode : 'off';
    return { mouse: policy === 'on' ? backend : policy, mousePolicy: policy, mouseBackend: backend };
}
function storedBootFrames(settings: UnifiedSettings) {
    const rates = settings.rtss.frameRates;
    return rates?.ac && rates?.dc ? frameRatePair(rates) :
        legacyFrameRatePair(rates, settings.tdp, settings.performanceSchedule);
}
/** Overview reads durable preferences only. Unknown device values remain null;
 * this view must never substitute for the editor's live capture. */
function savedOverviewSnapshot(settings: UnifiedSettings, schedule = snapshotPerformanceSchedule(settings.performanceSchedule as any),
    frames = storedBootFrames(settings)): BootModeSnapshot {
    const input = settings.input, gamepad = settings.gamepad;
    const ui = { ...getUiSettings(), ...object(settings.ui) };
    return cloneBootValue({
        performance: { schedule, powerSchemes: normalizeControlPowerSchemes(schedule.powerSchemes), controls: continuousControlsFromSchedule(schedule), frames },
        output: { volume: null }, wireless: { wifi: null, bluetooth: null },
        charge: { enabled: null, limit: null },
        input: { persona: input.outputTarget.persona, outputTarget: input.outputTarget, ownership: bootInputOwnership(input.ownership),
            ...savedMousePreference(gamepad) },
        gyro: { motion: bootGyroMotion(input.gyroMotion) },
        touch: { profiles: object(settings.screenTouchpads).profiles || {} },
        audioOptimization: { enabled: null }, frameGeneration: { enabled: null },
        softwareLaunch: { paths: [], timing: 'scene', delay: 0 }, steamAppearance: { states: {} },
        steamWallpaper: { enabled: ui.steamDynamicWallpaperEnabled, download: ui.steamWallpaperBackgroundDownload, cpuThreshold: ui.steamWallpaperDownloadCpuThreshold },
        steamDecky: { enabled: null }, monitor: { preferences: normalizeMonitorOutput(effectiveMonitorOutput(settings)) },
        display: { brightness: null, resolution: 'native', hz: 'native' }, background: { ui: backgroundSettings(ui) },
    } as unknown as BootModeSnapshot);
}
// All unscoped boot readers share readOnce by label, including snapshot capture
// and final module admission. Never resolve a shared read with display-only data.
async function loadConfirmedBootSettings(): Promise<UnifiedSettings> {
    try {
        const settings = await loadSettings({ requireReady: true });
        assertBootSettingsReady();
        return settings;
    } catch (error) {
        // Preserve the boot editor's unsupported-version diagnostic.
        if (getSettingsRecoveryState().reason === 'unsupported') assertBootSettingsReady();
        throw error;
    }
}
function assertBootSettingsReady(): void {
    const state = getSettingsRecoveryState();
    if (state.reason === 'unsupported') throw new BootSettingsVersionError(state.message || '当前配置版本不受支持，原文件已保留。');
    if (state.status !== 'ready' || !state.persisted)
        throw new Error('开机模式配置尚未安全读取：' + (state.message || '请重新读取后再选择或保存。'));
}
function nextBootRevision(revision: number): number {
    if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(revision + 1))
        throw new Error('开机模式版本号无效或已超出范围，未保存。');
    return revision + 1;
}
/** A new mode document must resolve first-install defaults through the same
 * hardware-aware reader as the performance page. Saved mode intent is never reseeded. */
function initialPerformanceSource(settings: UnifiedSettings) {
    const { frameRates, templateDefaults } = settings.rtss;
    return { schedule: settings.performanceSchedule, frameRates, templateDefaults,
        legacyFps: frameRates?.ac && frameRates?.dc ? undefined : settings.tdp?.fpsLimit };
}
async function initialPerformanceSchedule(settings: UnifiedSettings,
    observation?: { key: string; signal: AbortSignal; current: () => boolean; check: () => void }) {
    if (readBootModeDocumentHeader(settings.extensions?.[MODULE_KEY])) return undefined;
    const schedule = await readOnce(() => loadPerformanceSchedule(undefined, observation), '开机模式初始性能设置', true, observation);
    const rates = settings.rtss.frameRates;
    const frames = settings.rtss.templateDefaults === true && rates?.ac && rates?.dc
        ? templateFrameRatePair(await readOnce(detectPerformanceTemplate, '开机模式初始帧率', true, observation))
        : storedBootFrames(settings);
    const latest = await readOnce(loadConfirmedBootSettings, '开机模式初始配置', true, observation);
    if (!equalSettingsDocuments(initialPerformanceSource(settings), initialPerformanceSource(latest)) ||
        !equalSettingsDocuments(settings.extensions?.[MODULE_KEY], latest.extensions?.[MODULE_KEY]))
        throw Error('性能配置或开机模式已变化，初始配置未保存，请重新读取');
    return { schedule, frames };
}
function storedOverviewBank(settings: UnifiedSettings): BootModeSnapshot | undefined {
    const raw = object(settings.extensions?.[MODULE_KEY]), global = object(raw.global);
    if (!hasStoredBootOverview(raw)) return;
    return Object.fromEntries(BOOT_MODE_MODULES.map(module => [module, normalizeBootConfig(global[module])])) as BootModeSnapshot;
}
export async function loadBootModes(options: { overviewOnly?: boolean; editorOnly?: boolean } = {}): Promise<BootModeContext> {
    const generation = getSettingsGeneration();
    // A saved preset is user intent, not a mirror of current runtime values.
    // Browsing, editor reloads and mode changes never adopt live settings into
    // it. Only a new document is seeded from capture; edits require explicit save.
    // Full capture still serves live capability reads and startup comparison.
    if (options.overviewOnly || options.editorOnly) {
        const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
        assertSettingsGeneration(generation); assertBootSettingsReady();
        const bank = storedOverviewBank(settings);
        const initial = bank ? undefined : await initialPerformanceSchedule(settings);
        const baseline = bank ?? savedOverviewSnapshot(settings, initial?.schedule, initial?.frames);
        assertSettingsGeneration(generation);
        const document = readStoredBootMode(settings, baseline);
        // A complete module list can still predate the independent frame controls.
        if (bank) {
            // A complete bank may predate shared HUD controls. Supply only
            // the missing controls, never the active scene's appearance.
            const hud = object(document.global.monitor.preferences);
            if (readMonitorHudVisibility(hud) === undefined || sharedMonitorAlerts.some(key => !validBootMonitorAlert(key, hud[key]))) {
                const live = effectiveMonitorOutput(settings);
                baseline.monitor = { preferences: {
                    ymccVisibility: readMonitorHudVisibility(live) ?? 'always',
                    ...normalizeMonitorAlerts(live),
                } };
            }
            const stored = document.global.performance;
            if (!hasBootScheduleSettings(stored) || object(stored.schedule).profiles && !object(stored.schedule).controls)
                baseline.performance = savedOverviewSnapshot(settings).performance;
            else baseline.performance.frames = normalizeBootConfig(storedBootFrames(settings));
        }
        return { document, initialSource: initialDocumentSources.get(document), requiresCapture: !bank,
            startupResult: normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, object(settings.input).startupObservedBoot),
            baseline: previewBootMode(document, 'global', baseline), support: {}, apps: Array.isArray(settings.quickApps.apps) ? cloneBootValue(settings.quickApps.apps) : [] };
    }
    return serialized(async () => {
        const shared = sharedBootModeReads();
        const [baseline, support] = await Promise.all([captureBootModeSnapshot(shared), readBootModeSupport(undefined, shared)]);
        const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
        assertSettingsGeneration(generation); assertBootSettingsReady();
        const initialSchedule = await initialPerformanceSchedule(settings);
        assertSettingsGeneration(generation);
        const document = readStoredBootMode(settings, baseline);
        if (initialSchedule) document.global.performance = savedOverviewSnapshot(settings, initialSchedule.schedule, initialSchedule.frames).performance;
        return { document, initialSource: initialDocumentSources.get(document), startupResult: normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, object(settings.input).startupObservedBoot), baseline: previewBootMode(document, 'global', baseline), support, apps: Array.isArray(settings.quickApps.apps) ? cloneBootValue(settings.quickApps.apps) : [] };
    });
}
export async function saveBootModes(document: BootModeDocument, expectedRevision = document.revision, source?: BootModeInitialSource, editorSource?: BootModeDocument, openingHudTiming?: HudVisibility,
    scoped?: Parameters<typeof updateSettingsWithReceipt>[2], openingAlerts?: ReturnType<typeof normalizeMonitorAlerts>): Promise<BootModeDocument> {
    const opening = openingAlerts === undefined ? undefined : normalizeMonitorAlerts(openingAlerts);
    const initialSource = source ?? initialDocumentSources.get(document);
    const editorBaseline = editorSource && cloneBootValue(editorSource);
    const generation = getSettingsGeneration();
    const draft = snapshotSettingsData(document);
    return serialized(async () => {
        assertSettingsGeneration(generation);
        await readOnce(loadConfirmedBootSettings, '开机模式设置'); assertSettingsGeneration(generation); assertBootSettingsReady();
        const boot = await optional(() => invoke<string>('bootMode.startup.identity', {}, { timeoutMs: 3000 }), 'Windows 启动标识');
        assertSettingsGeneration(generation);
        return updateSettingsWithReceipt(settings => {
            assertSettingsGeneration(generation);
            assertInitialModeSource(settings, initialSource);
            const hasStoredDocument = object(settings.extensions?.[MODULE_KEY]).schema === 1;
            const current = readStoredBootMode(settings, draft.activeSnapshot ?? draft.global);
            // Recovery or replacement can reuse a revision from before the editor opened.
            // Before the first save, the source token guards durable preferences;
            // two synthesized documents can legitimately differ in captured runtime fields.
            if (current.revision !== expectedRevision || editorBaseline &&
                (editorBaseline.revision !== expectedRevision || hasStoredDocument && !sameBootModeEditableContent(current, editorBaseline)))
                throw Error('开机模式已被其他窗口修改，请重新读取');
            const saved = normalizeBootGyroSnapshots(normalizeBootModeDocument(draft, draft.global));
            retainBootModeDocumentMetadata(saved, current);
            // A template edit can materialize the preview's inherited timing.
            // The monitor section may have changed without a mode revision.
            const hud = saved.global.monitor.preferences;
            // Rebase only inherited timing. An explicit change from the opening preview belongs to the draft.
            const draftTiming = readMonitorHudVisibility(hud);
            if (editorBaseline && hasStoredDocument && readMonitorHudVisibility(current.global.monitor.preferences) === undefined &&
                draftTiming !== undefined && (openingHudTiming === undefined || draftTiming === openingHudTiming)) {
                const timing = readMonitorHudVisibility(effectiveMonitorOutput(settings));
                if (timing) saved.global.monitor.preferences = withSharedHudTiming(hud, timing);
            }
            // Switching templates normalizes inherited alert fields into the
            // draft. Recheck untouched leaves against the same settings write.
            if (opening && editorBaseline && hasStoredDocument) {
                const finalHud = object(saved.global.monitor.preferences);
                const original = object(current.global.monitor.preferences);
                const inherited = sharedMonitorAlerts.filter(key => !validBootMonitorAlert(key, original[key]) && finalHud[key] === opening[key]);
                if (inherited.length) {
                    const latest = normalizeMonitorAlerts(effectiveMonitorOutput(settings));
                    for (const key of inherited) finalHud[key] = latest[key];
                }
            }
            if (saved.global.input.mouse !== current.global.input.mouse ||
                saved.global.input.mouseBackend !== current.global.input.mouseBackend) {
                const intent = bootMouseIntent(saved.global.input);
                if (intent) {
                    // The retired Steam backend is treated as OFF even when the policy is AUTO.
                    const explicit = saved.global.input.mouseBackend;
                    const backend = intent.policy === 'on' ? intent.backend :
                        explicit === 'ymcc' || explicit === 'joyxoff' ? explicit :
                        intent.policy === 'auto' && settings.gamepad.mouseBackend === 'steam' ? 'ymcc' : null;
                    settings.gamepad = { ...settings.gamepad, mouseMode: intent.policy,
                        ...(backend ? { mouseBackend: backend } : {}) };
                }
            }
            Object.assign(saved.global.input, savedMousePreference(settings.gamepad));
            saved.revision = nextBootRevision(current.revision);
            saved.activeSnapshot = cloneBootValue(current.activeSnapshot);
            saved.current = current.current;
            saved.boot = current.boot;
            saved.bootEnabled = current.bootEnabled;
            saved.bootNotice = current.bootNotice;
            if (current.preparation) saved.preparation = cloneBootValue(current.preparation);
            else delete saved.preparation;
            // An explicit draft save also defers a not-yet-started automatic
            // restore. It must never adopt this newly edited template now.
            settings.extensions = { ...settings.extensions, [MODULE_KEY]: saved,
                ...(typeof boot === 'string' && boot ? { bootModesAppliedBoot: boot, bootModesDeferredBoot: boot } : {}) };
            syncStartupInput(settings, saved);
        }, committed => {
            // Native may retire the active mouse preset. Return the stored document
            // without filling an observed snapshot from the newly edited template.
            const stored = committed.extensions[MODULE_KEY] as BootModeDocument | undefined;
            if (stored?.schema !== 1 || stored.revision !== nextBootRevision(expectedRevision))
                throw Error('配置写入回执未确认请求的更改');
            return stored;
        }, scoped);
    });
}
function syncStartupInput(settings: UnifiedSettings, document: BootModeDocument) {
    const snapshot = resolveBootMode(document, startupBootMode(document));
    const motion = bootGyroMotion(snapshot.gyro.motion);
    const preferences = normalizeInputStartupPreferences({ virtualGamepadPersona: snapshot.input.persona, gyroPreset: motion.enabled ? (motion.activePreset ?? motion.preset ?? 'custom') : 'off' });
    settings.startupDesired = { ...settings.startupDesired, ...preferences };
}
/** Boot preparation repairs stored settings; no live Xbox/Steam connection is a prerequisite. */
function earlyStartAvailable(observed: Awaited<ReturnType<typeof readBootSteamStartup>>) {
    return observed.service.known && observed.service.installed && observed.service.filesPresent === true;
}
export async function bootModeConnections(id: BootModeId): Promise<Array<{ label: string; connected: boolean; detail?: string }>> {
    if (id === 'steam' || id === 'xbox-steam') {
        const power = captureSharedPowerPublicationPermit();
        if (!power) throw Error('电源状态未就绪，请稍后重试');
        if (!earlyStartAvailable(await readBootSteamStartup(power)))
            return [{ label: 'EarlyStart Service', connected: false, detail: '请检查 EarlyStart 服务及其运行文件，以及 PowerControl 下的 YeManSteam.bat。缺少文件时可用完整 EXE 安装包补装。' }];
    }
    return [];
}
/** Setting next boot never applies runtime settings, changes mouse ownership or launches applications. */
export async function chooseBootMode(id: BootModeId, document: BootModeDocument, enabled = true, source?: BootModeInitialSource): Promise<BootModeDocument> {
    return prepareBootSelection(id, document, enabled, source);
}

/** Reset only the four banks. Keep the active receipt and ordinary device preferences. */
export async function resetBootModeBanks(state: BootModeContext): Promise<BootModeDocument> {
    const result = await prepareBootSelection('global',state.document,false,state.initialSource,true);
    if(typeof window!=='undefined') window.dispatchEvent(new CustomEvent('boot-mode:reset'));
    return result;
}
async function prepareBootSelection(id: BootModeId, document: BootModeDocument, enabled: boolean, source?: BootModeInitialSource, reset=false): Promise<BootModeDocument> {
    const preparationPower = captureSharedPowerPublicationPermit();
    const requirePreparationPower = () => {
        if (!preparationPower?.current()) throw Error('电源状态已变化，本次开机准备未继续');
        return preparationPower;
    };
    const initialSource = source ?? initialDocumentSources.get(document);
    const generation = getSettingsGeneration();
    const draft = snapshotSettingsData(document);
    return serialized(async () => {
        if (!isBootModeId(id) || typeof enabled !== 'boolean') throw new Error('开机模式选择无效');
        assertSettingsGeneration(generation);
        await readOnce(loadConfirmedBootSettings, '开机模式设置'); assertSettingsGeneration(generation); assertBootSettingsReady();
        const requested = normalizeBootGyroSnapshots(normalizeBootModeDocument(draft, draft.global));
        const boot = await optional(() => invoke<string>('bootMode.startup.identity', {}, { timeoutMs: 3000 }), 'Windows 启动标识');
        const readFrameStartup = async () => {
            const { wire } = requirePreparationPower();
            const reply = await invoke<{ ok: boolean; row?: { enabled: boolean; token: string | null }; powerScope?: readonly [number, number, number] }>(
                'steam.links.config.get', { key: 'steamscale' }, { timeoutMs: 3000 });
            requirePreparationPower();
            // Both observations must belong to this selection. Native omits
            // the scope if the original power snapshot expired while reading.
            const scope = reply?.powerScope, row = reply?.row;
            if (reply?.ok !== true || typeof row?.enabled !== 'boolean' || typeof row.token !== 'string' || !row.token.trim() ||
                !Array.isArray(scope) || scope.length !== wire.powerScope.length ||
                !wire.powerScope.every((value, i) => value === scope[i]))
                throw Error('小黄鸭通用开机设置未确认');
            return { enabled: row.enabled, token: row.token };
        };
        assertSettingsGeneration(generation);
        let copy!: BootModeDocument;
        await updateSettings(settings => {
            assertSettingsGeneration(generation);
            assertInitialModeSource(settings, initialSource);
            const hasStoredDocument = object(settings.extensions?.[MODULE_KEY]).schema === 1;
            const baseline = hasStoredDocument ? storedOverviewBank(settings) ?? savedOverviewSnapshot(settings) : requested.global;
            const latest = readStoredBootMode(settings, baseline);
            // A restored document can reuse a revision with a different next-boot choice.
            if (hasStoredDocument && (latest.boot !== requested.boot || latest.bootEnabled !== requested.bootEnabled))
                throw Error('开机模式配置已变化');
            if (latest.revision !== draft.revision) {
                const startup = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, boot);
                // Compare the two editor snapshots. Normalizing the request
                // projects SteamDeck delegation over the saved mouse policy.
                const sameTemplates = sameBootModeEditableContent(latest, draft);
                if (!startup || startup.status === 'failed' || startup.sourceRevision !== draft.revision ||
                    startup.revision !== latest.revision || latest.current !== startup.mode ||
                    !sameTemplates)
                    throw Error('开机模式配置已变化');
            }
            // Only the first selection may materialize a template from the captured bank.
            // Existing templates and same-revision runtime acknowledgements belong to the stored document.
            if (reset) {
                requirePreparationPower();
                if (latest.revision !== draft.revision || hasStoredDocument && !sameBootModeEditableContent(latest,draft))
                    throw Error('开机配置已变化，请重新确认重置');
                copy = normalizeBootModeDocument(undefined,savedOverviewSnapshot(settings));
                const motion = object(copy.global.gyro.motion);
                motion.enabled = false;
                copy.global.gyro.motion = motion;
                // Reset the four presets without resetting the shared startup list.
                for (const key of COMMON_BOOT_MODULES) copy.global[key] = cloneBootValue(latest.global[key]);
                const unknown = latest.unresolvedGlobal?.filter(key => COMMON_BOOT_MODULES.some(name => name === key));
                if (unknown?.length) copy.unresolvedGlobal = unknown;
                retainBootModeDocumentMetadata(copy,latest);
            } else copy = hasStoredDocument ? latest : requested;
            copy.current = latest.current;
            copy.activeSnapshot = cloneBootValue(latest.activeSnapshot);
            copy.boot = id;
            copy.bootEnabled = enabled;
            copy.revision = nextBootRevision(latest.revision);
            copy.preparation = { schema: 1, mode: id, enabled, revision: copy.revision,
                observedBoot: typeof boot === 'string' && boot ? boot : null, status: 'preparing',
                steps: Object.fromEntries(BOOT_PREPARATION_STEPS.map(step => [step,
                    { state: id === 'global' && step !== 'steam' ? 'skipped' : 'waiting' }])) as BootModePreparation['steps'] };
            copy.bootNotice = '开机准备处理中；尚未确认全部启动配置';
            // Selection only schedules the next Windows boot, including when the
            // page is used before startup restoration has completed.
            settings.extensions = { ...settings.extensions, [MODULE_KEY]: copy,
                ...(typeof boot === 'string' && boot ? { bootModesAppliedBoot: boot, bootModesDeferredBoot: boot } : {}) };
            syncStartupInput(settings, copy);
        });
        const preparation = cloneBootValue(copy.preparation!);
        // Ordinary edits keep this receipt; restoring a file can replace it at
        // the same revision. Never acquire a fresh native context for its replacement.
        let publishedPreparation = normalizeBootPreparation(copy.preparation, copy.revision);
        const ownsPreparation = (latest: BootModeDocument) => getSettingsGeneration() === generation &&
            latest.boot === id && latest.bootEnabled === enabled && !!publishedPreparation &&
            equalSettingsDocuments(latest.preparation, publishedPreparation);
        const currentPreparation = async () => {
            assertSettingsGeneration(generation);
            const settings = await readOnce(loadConfirmedBootSettings, '开机准备所属配置');
            assertSettingsGeneration(generation);
            assertBootSettingsReady();
            const latest = readStoredBootMode(settings, copy.global);
            if (!ownsPreparation(latest)) throw Error('开机准备所属配置已变化，旧操作已停止');
            return settings;
        };
        const writePreparedSteamStartup = async (on: boolean) => {
            const settings = await currentPreparation();
            // Reset clears YMCC's own entry only. Only an explicit selection
            // can authorize the native backup-and-replace operation.
            if (reset && (await readBootSteamStartup(requirePreparationPower())).conflict)
                throw Error('.earlystart 中有其他自定义命令，已保留。');
            await steamMasterSet(on, !reset, { origin: 'boot-mode', bootContext: mouseBootContext(settings) }, preparationPower);
        };
        const frameBaseline = id === 'global' ? null : await optional(readFrameStartup, '小黄鸭通用开机设置');
        const pending: string[] = [];
        const xbox = enabled && (id === 'xbox' || id === 'xbox-steam');
        const steam = enabled && (id === 'steam' || id === 'xbox-steam');
        const verifySteam = async (): Promise<BootConfig> => {
            const observed = await readBootSteamStartup(requirePreparationPower());
            return assertSteamStartup(observed, steam);
        };
        const retireLegacyStartup = async (step: 'legacyMouse' | 'audioStartup') => {
            const bootContext = mouseBootContext(await currentPreparation());
            const { wire } = requirePreparationPower();
            const result = await invoke<BootConfig | null>('bootMode.legacyStartup.retire', {
                step, bootContext, ...wire,
            });
            if (result?.removed !== true && result?.removed !== false) throw Error('旧开机入口清理未确认');
            return result.removed;
        };
        const writes: Array<[
            BootPreparationStep,
            string,
            () => Promise<unknown>,
            (() => Promise<BootConfig>)?
        ]> = id === 'global' ? [
            // Mode 1 still leaves Windows/Xbox and ordinary global preferences
            // alone, but its logon route must not inherit advanced Steam startup.
            ['steam', 'Steam 高级启动', () => writePreparedSteamStartup(false), verifySteam],
        ] : [
            ['legacyMouse', '旧模拟鼠标开机入口', async () => ({
                legacyJoyxoff: await retireLegacyStartup('legacyMouse') ? 'removed' : 'not-present-or-unrelated-preserved',
            })],
            // All fixed non-global modes repair handheld identity. Only 2/4
            // select Xbox AND enable its sign-in flag immediately; 3 clears both now.
            // These are pre-boot OS settings, never deferred to runtime restoration.
            ['windows', 'Windows 开机配置', () => writeGamingHomeStartup(xbox, enabled, xbox ? 'xbox' : 'none',
                async () => mouseBootContext(await currentPreparation()), requirePreparationPower()), async () => {
                const observed = await readOnce(readGamingHomeConfiguration, 'Windows 开机准备');
                if (observed.startupValue !== (xbox ? 1 : 0) ||
                    observed.homeApp !== (xbox ? 'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App' : '') ||
                    enabled && observed.deviceForm !== 46) throw Error('Windows 主应用、登录标志或设备形态回读未确认');
                return { deviceForm: observed.deviceForm, startupValue: observed.startupValue, homeApp: observed.homeApp };
            }],
            ['steam', 'Steam 高级启动', () => writePreparedSteamStartup(steam), verifySteam],
            ['audioStartup', '音质优化开机联动', async () => { await retireLegacyStartup('audioStartup'); }, async () => {
                if (await readOnce(() => fxExists({ strict: true }), '音质优化开机入口')) throw Error('音质优化开机入口仍存在');
                return { enabled: false, verification: 'startup-shortcut-readback' };
            }],
            // Common startup owns the file. Mode changes may observe it but must never delete it.
            ['frameStartup', '小黄鸭通用开机启动', async () => {
                if (!frameBaseline) throw Error('小黄鸭通用开机设置未确认');
            }, async () => {
                const observed = await readOnce(readFrameStartup, '小黄鸭开机入口');
                requirePreparationPower();
                if (observed.token !== frameBaseline?.token || observed.enabled !== frameBaseline.enabled)
                    throw Error('小黄鸭通用开机设置已变化，请重新确认');
                return { enabled: observed.enabled, verification: 'common-startup-readback' };
            }],
        ];
        for (let index = 0; index < writes.length; index++) {
            const [step, label, write, observe] = writes[index];
            await currentPreparation();
            let returned = false;
            try {
                if (step === 'steam' && steam && !earlyStartAvailable(await readBootSteamStartup(requirePreparationPower()))) {
                    preparation.steps.steam = { state: 'skipped', detail: EARLY_START_SKIPPED };
                } else {
                    const result = await write();
                    if (result === false) throw Error('原模块未确认写入');
                    returned = true;
                    await currentPreparation();
                    const observed = observe ? await observe() : object(result);
                    if (!Object.keys(observed).length) throw Error('原模块尚未提供准备回执');
                    preparation.steps[step] = { state: 'confirmed', observed };
                }
            }
            catch (error) {
                const detail = text(error);
                preparation.steps[step] = { state: returned ? 'waiting' : 'failed', detail };
                pending.push(label + '：' + detail);
            }
            // A dispatched old owner may finish. Its completion is not permission
            // to run later owners or replace a newer selection's durable evidence.
            await currentPreparation();
            if (index === writes.length - 1) preparation.status = pending.length ? 'partial' : 'prepared';
            await updateSettings(settings => {
                const latest = readStoredBootMode(settings, copy.global);
                if (!ownsPreparation(latest)) throw Error('开机准备所属配置已变化，旧回执未覆盖新选择');
                copy = cloneBootValue(latest);
                copy.preparation = cloneBootValue(preparation);
                if (pending.length) copy.bootNotice = pending.join('；');
                else if (preparation.status === 'preparing') copy.bootNotice = '开机准备处理中；尚未确认全部启动配置';
                else delete copy.bootNotice;
                settings.extensions = { ...settings.extensions, [MODULE_KEY]: copy };
            });
            publishedPreparation = normalizeBootPreparation(copy.preparation, copy.revision);
        }
        return copy;
    });
}
class BootMouseUnavailable extends Error {
}
// Native can accept a policy while still waiting for desktop input ownership.
// That is a readback obligation, not permission to stop/start the backend again.
class BootMousePending extends BootMouseUnavailable {}
function assertSteamStartup(observed: Awaited<ReturnType<typeof readBootSteamStartup>>, enabled: boolean): BootConfig {
    if (observed.enabled !== enabled || observed.conflict || !confirmedSteamStartupFile(observed.file, enabled) ||
        enabled &&
        !(earlyStartAvailable(observed) && observed.service.automatic && observed.service.running))
        throw Error('Steam 开机命令或服务回读未确认');
    return observed;
}
function assertMouseState(state: MouseModeState, enabled: boolean) {
    if (state.controlAllowed === false)
        throw new BootMouseUnavailable(state.error || state.reason || '鼠标提供程序尚未连接');
    // A selected ON policy can pause injection while YMCC has focus.
    const confirmed = enabled ? state.mode === 'on' : state.mode === 'off' && !state.on;
    if (!state.ok || state.stateKnown === false || !confirmed || state.pending)
        throw Error(state.error || state.reason || '模拟鼠标状态未确认');
}
type MouseOwnerCheck = ((settings?: UnifiedSettings) => boolean | Promise<boolean>) & { bootContext?: () => MouseBootContext; dispatchCurrent?: () => boolean; mousePower?: StartupPower; onAudioDispatch?: () => void };
async function bootMouseReply(owner: MouseOwnerCheck, pending: Promise<MouseModeState>, onApplied?: () => void): Promise<MouseModeState> {
    const state = await pending;
    if (state.ok && state.reason !== 'power-transition') onApplied?.();
    if (owner.mousePower && (state.reason === 'power-transition' || !owner.mousePower.current()))
        throw new SettingsPowerSuperseded('开机模拟鼠标的电源许可已失效');
    if (state.superseded) throw Error('模拟鼠标请求已被替换');
    return state;
}
function mousePolicyPending(state: MouseModeState) {
    return state.pending || state.desktopInputPending || state.reason === 'desktop_exclusive_input_pending' ||
        state.reason === 'desktop_visibility_return_pending';
}
function requireSettledMousePolicy(state: MouseModeState) {
    if (state.ok && mousePolicyPending(state)) throw new BootMousePending('模拟鼠标等待原生确认');
    return state;
}
async function requireBootActionOwner(owner?:MouseOwnerCheck):Promise<void> {
    if(owner&&(!await owner()||owner.dispatchCurrent?.()===false))throw Error('开机模块所属配置已变化，旧操作已停止');
}
async function ownedBootAction<T>(owner:MouseOwnerCheck|undefined,action:()=>Promise<T>):Promise<T> {
    await requireBootActionOwner(owner);
    const result=await action();
    await requireBootActionOwner(owner);
    return result;
}
function bootPreferenceWrite(owner?:MouseOwnerCheck):BootPreferenceWrite {
    const bootContext=owner?.bootContext?.();
    return {origin:'boot-mode',...(bootContext?{bootContext}:{})};
}
function mouseBootContext(settings: UnifiedSettings): MouseBootContext {
    return { input: cloneBootValue(settings.input), extensions: cloneBootValue(projectBootPreferenceExtensions(settings.extensions)) };
}
async function stopMouse(isCurrent: MouseOwnerCheck = () => true, readScope?: { key: string; signal: AbortSignal }) {
    const state = await readOnce(getMouseModeState, '模拟鼠标状态', true, readScope);
    if (state.controlAllowed === false)
        throw new BootMouseUnavailable(state.reason || '模拟鼠标提供程序尚未连接');
    if (state.stateKnown === false)
        throw Error('原鼠标模拟状态未知，请重新检测');
    if (!await isCurrent() || isCurrent.dispatchCurrent?.() === false)
        throw Error('模拟鼠标所属模式已变化');
    if (state.on || state.mode !== 'off' || state.desktopMousePreset !== undefined)
        assertMouseState(await bootMouseReply(isCurrent, setMouseModeEnabled(false, isCurrent.bootContext?.(), isCurrent.mousePower)), false);
}
function bootMouseIntent(value: BootModeSnapshot['input']) {
    const target = value.mouse;
    if (target === 'auto') return { policy: 'auto' as const, backend: value.mouseBackend === 'joyxoff' ? 'joyxoff' as const :
        ['gamebar', 'ymcc'].includes(String(value.mouseBackend)) ? 'ymcc' as const : null };
    if (target === 'off') return { policy: 'off' as const, backend: null };
    if (target === 'ymcc' || target === 'microsoft' || target === 'joyxoff' || target === 'gamebar')
        return { policy: 'on' as const, backend: target === 'joyxoff' ? 'joyxoff' as const : 'ymcc' as const };
    return null;
}
async function applyMouse(value: BootModeSnapshot['input'], isCurrent: MouseOwnerCheck = () => true, readScope?: { key: string; signal: AbortSignal }, onApplied?: () => void) {
    const target = value.mouse;
    if (target === 'steamdeck' && value.persona !== 'steamdeck')
        throw Error('SteamDeck 鼠标需要 SteamDeck 虚拟手柄');
    // Steam owns its desktop layout. YMCC cannot truthfully verify or switch that mapping.
    if (value.persona === 'steamdeck')
        throw new BootMouseUnavailable('由 Steam 管理，桌面鼠标布局状态未确认');
    const intent = bootMouseIntent(value);
    if (!intent) throw Error('目标模拟鼠标配置尚未确认');
    await stopMouse(isCurrent, readScope);
    if (!await isCurrent() || isCurrent.dispatchCurrent?.() === false)
        throw Error('模拟鼠标所属模式已变化');
    if (intent.policy === 'off')
        return;
    if (intent.backend) {
        const backend = await bootMouseReply(isCurrent, setMouseBackend(intent.backend, isCurrent.bootContext?.(), undefined, isCurrent.mousePower));
        if (backend.controlAllowed === false)
            throw new BootMouseUnavailable(backend.error || backend.reason || '鼠标提供程序尚未连接');
        if (!backend.ok || backend.backend !== intent.backend)
            throw Error(backend.error || '模拟鼠标软件切换未确认');
    }
    if (!await isCurrent() || isCurrent.dispatchCurrent?.() === false)
        throw Error('模拟鼠标所属模式已变化');
    const preset = intent.backend === 'ymcc' && typeof value.desktopMousePreset === 'number' ? value.desktopMousePreset : undefined;
    if (preset !== undefined || intent.policy === 'auto') {
        const result = requireSettledMousePolicy(await bootMouseReply(isCurrent, setMouseModePolicy(intent.policy, isCurrent.bootContext?.(), undefined, undefined, preset, isCurrent.mousePower), onApplied));
        if (result.controlAllowed === false)
            throw new BootMouseUnavailable(result.error || result.reason || '鼠标提供程序尚未连接');
        if (!result.ok || result.mode !== intent.policy || result.stateKnown === false ||
            intent.backend !== null && result.backend !== intent.backend ||
            preset !== undefined && result.desktopMousePreset !== preset)
            throw Error(result.error || '模拟鼠标策略、后端或模板未确认');
    } else assertMouseState(requireSettledMousePolicy(await bootMouseReply(isCurrent, setMouseModeEnabled(true, isCurrent.bootContext?.(), isCurrent.mousePower), onApplied)), true);
}
async function restoreMouse(value: any, isCurrent: MouseOwnerCheck = () => true) {
    const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
    if (!await isCurrent(settings) || settings.input.outputTarget.persona !== value.persona)
        throw Error('模拟鼠标所属输入配置已变化，未恢复旧状态');
    if (value.persona === 'steamdeck')
        return;
    await stopMouse(isCurrent);
    if (!await isCurrent()) throw Error('模拟鼠标所属模式已变化，未恢复旧状态');
    const originalBackend = value.mouseBackend === 'joyxoff' ? 'joyxoff' :
        value.mouseBackend === 'gamebar' || value.mouseBackend === 'ymcc' ? 'ymcc' : null;
    if (originalBackend) {
        const backend = await bootMouseReply(isCurrent, setMouseBackend(originalBackend, isCurrent.bootContext?.(), undefined, isCurrent.mousePower));
        if (backend.controlAllowed === false)
            throw new BootMouseUnavailable(backend.error || backend.reason || '原鼠标提供程序尚未连接');
        if (!backend.ok || backend.backend !== originalBackend)
            throw Error('原模拟鼠标软件恢复未确认');
    }
    if (!await isCurrent()) throw Error('模拟鼠标所属模式已变化，未恢复旧状态');
    if (value.mousePolicy === 'auto') {
        const preset = typeof value.desktopMousePreset === 'number' ? value.desktopMousePreset : undefined;
        const result = requireSettledMousePolicy(await bootMouseReply(isCurrent, setMouseModePolicy('auto', isCurrent.bootContext?.(), undefined, undefined, preset, isCurrent.mousePower)));
        if (result.controlAllowed === false)
            throw new BootMouseUnavailable(result.error || result.reason || '原鼠标提供程序尚未连接');
        if (!result.ok || result.mode !== 'auto' || result.stateKnown === false ||
            originalBackend !== null && result.backend !== originalBackend ||
            preset !== undefined && result.desktopMousePreset !== preset)
            throw Error('原自动鼠标策略或后端恢复未确认');
    }
    else
        await applyMouse(value, isCurrent);
}
const MOUSE_WAITING = '模拟鼠标：预设已保存，等待提供程序连接';
const DECK_MOUSE_SKIPPED = '模拟鼠标：Steam Deck 真机不使用 YMCC 鼠标，保留原设置';
function physicalDeckMouseOff(state: MouseModeState) {
    return state.ok === true && state.provider === 'ymcc' && state.backend === 'ymcc' &&
        state.ymccAvailable === false && state.controlAllowed === false && state.stateKnown === true &&
        state.on === false && !state.pending;
}
// A skipped mapping is portable intent, not evidence for the native
// same-boot preset reader. Retire it only from the applied snapshot.
function retireSkippedDeckMouse(input: BootModeSnapshot['input']) {
    input.mouse = null;
    delete input.desktopMousePreset;
}
function skipsDeckMouse(input: BootModeSnapshot['input']) {
    const intent = bootMouseIntent(input);
    return input.persona !== 'steamdeck' && (intent?.backend === 'ymcc' || intent?.policy === 'off');
}
interface DeferredBootMouse {
    generation: number;
    mode: BootModeId;
    input: BootModeSnapshot['input'];
    receipt: BootModeReceipt;
    stop: Array<() => void>;
}
let deferredMouse: DeferredBootMouse | null = null;
let deferredMouseEpoch = 0;
export function cancelBootModeDeferredMouse(): void {
    deferredMouseEpoch++;
    const previous = deferredMouse;
    deferredMouse = null;
    previous?.stop.forEach(stop => stop());
}
function deferBootMouse(input: BootModeSnapshot['input'], receipt: BootModeReceipt, generation: number,
    baseline: BootModeSnapshot, gamepad: UnifiedSettings['gamepad'], onCommitted: (snapshot: BootConfig) => void, awaitingPolicy = false): void {
    cancelBootModeDeferredMouse();
    const preference = savedMousePreference(gamepad);
    const request: DeferredBootMouse = { generation, mode: receipt.mode, input: cloneBootValue(input), receipt, stop: [] };
    const pendingInput = { ...request.input, mouse: null };
    const owner = startupOwners.get(receipt);
    deferredMouse = request;
    const current = () => deferredMouse === request && getSettingsGeneration() === generation;
    const powerAttempt = () => {
        const permit = captureSharedPowerPublicationPermit();
        if (!permit) return undefined;
        const key = `${permit.operationKey}:${permit.wire.powerPublicationRevision}`;
        return { key, permit };
    };
    let attempt: { key: string; controller: AbortController } | undefined;
    let lastPowerKey: string | undefined;
    let rejectedPowerKey: string | undefined;
    // Ready may arrive while an old write is still settling in the shared queue.
    let resumePending = false;
    let readingPolicy = false;
    const wake = (observedPower?: ReturnType<typeof powerAttempt>) => {
        if (!current()) {
            if (deferredMouse === request)
                cancelBootModeDeferredMouse();
            return;
        }
        // Compatibility events can arrive while the same retry is in flight.
        if (attempt) return;
        const power = observedPower ?? powerAttempt();
        if (!power || power.key === rejectedPowerKey) return;
        const { key, permit } = power;
        const controller = new AbortController();
        attempt = { key, controller };
        const scope = { key: `deferred-mouse:${deferredMouseEpoch}:${key}`, signal: controller.signal };
        const admitted = () => current() && !scope.signal.aborted && permit.current();
        const attemptPower = { wire: permit.wire, current: admitted };
        void serialized(async () => {
            let mouseApplied = false;
            // A failed first read must also use the original queue guard.
            const mouseWait: ReceiptWait | undefined = owner ? { kind: 'mouse', message: MOUSE_WAITING,
                before: cloneBootValue({ ...receipt, modules: undefined }) } : undefined;
            const finishReceipt = async () => {
                try { await publishReceipt(receipt, attemptPower, mouseWait); }
                catch (error) { if (!(error instanceof SettingsPowerSuperseded)) throw error; }
                finally { if (current()) cancelBootModeDeferredMouse(); }
            };
            try {
                if (!admitted())
                    return;
                const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置', true, scope);
                if (!admitted()) return;
                // A reconnect must not adopt another claim just because it
                // selected the same persona and still has a null mouse field.
                if (owner && !queuedMouseResult(settings, owner)) {
                    cancelBootModeDeferredMouse();
                    return;
                }
                const document = readStoredBootMode(settings, baseline);
                // Compare the actual pending snapshot, not the next-boot draft or a
                // normalized reference. Native can retire a preset without a revision bump.
                const activeInput = object(settings.extensions?.[MODULE_KEY]).activeSnapshot?.input;
                if (!current() || !same(savedMousePreference(settings.gamepad), preference) || document.current !== request.mode ||
                    settings.input.outputTarget.persona !== input.persona || !same(activeInput, pendingInput)) {
                    if (deferredMouse === request)
                        cancelBootModeDeferredMouse();
                    return;
                }
                readingPolicy = awaitingPolicy;
                const state = await readOnce(getMouseModeState, '模拟鼠标状态', true, scope);
                readingPolicy = false;
                // A newer notification invalidates even a positive sample. Re-read
                // through the existing serialized owner, never resubmit the policy.
                if (awaitingPolicy && resumePending) return;
                // Steam may have masked the physical machine capability during initial capture.
                const skipDeckMouse = physicalDeckMouseOff(state) && skipsDeckMouse(input);
                if (!admitted() || (!skipDeckMouse && state.controlAllowed === false) || state.stateKnown === false || state.pending)
                    return;
                const identity = { revision: settings.input.revision, hash: computeInputConfigHash(settings.input) };
                const expected = mouseBootContext(settings);
                let lost = false, verified = settings;
                const matchesOwner = (value: UnifiedSettings, extensions: MouseBootContext['extensions']) =>
                    same(savedMousePreference(value.gamepad), preference) && value.input.revision === identity.revision &&
                    computeInputConfigHash(value.input) === identity.hash &&
                    equalSettingsDocuments(projectBootPreferenceExtensions(value.extensions), extensions);
                const owns = (value?: UnifiedSettings) => {
                    if (value && !matchesOwner(value, expected.extensions)) lost = true;
                    return admitted() && !lost;
                };
                const guarded: MouseOwnerCheck = async value => {
                    if (!owns()) return false;
                    const latest = value ?? await readOnce(loadConfirmedBootSettings, '待接续鼠标所属配置', true, scope);
                    assertBootSettingsReady();
                    if (!owns(latest)) return false;
                    verified = latest;
                    return true;
                };
                guarded.bootContext = () => mouseBootContext(verified);
                guarded.dispatchCurrent = admitted;
                guarded.mousePower = attemptPower;
                if (!skipDeckMouse && awaitingPolicy) {
                    const intent = bootMouseIntent(input);
                    const preset = intent?.backend === 'ymcc' ? input.desktopMousePreset : undefined;
                    if (!intent || state.ok !== true || state.superseded || mousePolicyPending(state) || state.stateKnown !== true ||
                        // A backend GET can lose the pending reason but retain the
                        // requested state. A deliberate foreground pause requests OFF.
                        (state.requestedOn === true && state.on !== true) ||
                        state.mode !== intent.policy || (intent.backend && state.backend !== intent.backend) ||
                        (state.desktopMousePreset ?? null) !== (preset ?? null)) return;
                } else if (!skipDeckMouse) {
                    await applyMouse(input, guarded, scope, () => { mouseApplied = true; });
                    mouseApplied = true;
                }
                if (!admitted()) {
                    if (current()) cancelBootModeDeferredMouse();
                    return;
                }
                const confirmed = cloneBootValue(input);
                if (skipDeckMouse) retireSkippedDeckMouse(confirmed);
                const markMouse = (result: BootModeReceipt) => {
                    result.pending = result.pending.filter(row => row !== MOUSE_WAITING &&
                        !(row.startsWith('原模拟鼠标：') && (!mouseWait || mouseWait.before.pending.includes(row))));
                    if (skipDeckMouse) {
                        if (!result.skipped.includes(DECK_MOUSE_SKIPPED)) result.skipped.push(DECK_MOUSE_SKIPPED);
                    } else if (!result.applied.includes('模拟鼠标')) result.applied.push('模拟鼠标');
                };
                let settled: BootStartupResult | undefined;
                const committed = await updateSettingsForInputReceipt(identity, value => {
                    if (!owns(value)) return false;
                    // Use normalization for validation only. Replacing the whole
                    // document here would migrate unrelated HUD and launch fields.
                    const latest = readStoredBootMode(value, baseline);
                    const snapshot = object(value.extensions?.[MODULE_KEY]).activeSnapshot;
                    if (latest.current !== request.mode || value.input.outputTarget.persona !== input.persona ||
                        latest.activeSnapshot.input.persona !== input.persona || !same(snapshot?.input, pendingInput))
                        return false;
                    // Commit the snapshot and the exact queued result together.
                    // A lost reply must not leave an already applied mouse waiting.
                    if (owner) {
                        const previous = queuedMouseResult(value, owner);
                        if (!previous) return false;
                        settled = cloneBootValue(previous);
                        markMouse(settled);
                        reconcileStartupResult(value, settled, previous);
                    }
                    snapshot.input = cloneBootValue(confirmed);
                    return true;
                }, owns, { origin: 'boot-mode', power: attemptPower }).catch(async error => {
                    if (!owner || !settled || !owns() || error instanceof SettingsPowerSuperseded) throw error;
                    // A dropped ACK must not invalidate the same boot's Steam
                    // queue. Confirm the exact commit, never repeat mouse I/O.
                    const live = await readStartupSettings('模拟鼠标接续回读', attemptPower);
                    const after = cloneBootValue(expected.extensions);
                    object(after[MODULE_KEY]).activeSnapshot.input = confirmed;
                    after.bootModesStartupResult = settled;
                    if (!owns() || !matchesOwner(live, after)) throw error;
                    return true;
                });
                if (!admitted()) {
                    if (current()) cancelBootModeDeferredMouse();
                    return;
                }
                if (!committed) {
                    if (deferredMouse === request) cancelBootModeDeferredMouse();
                    return;
                }
                if (!current())
                    return;
                onCommitted(confirmed);
                if (owner && settled) {
                    cancelBootModeDeferredMouse();
                    syncStartupReceipt(settled, { boot: owner.boot, writeId: owner.writeId });
                } else {
                    markMouse(receipt);
                    await finishReceipt();
                }
            }
            catch (error) {
                if (error instanceof SettingsPowerSuperseded || !admitted()) {
                    rejectedPowerKey = key;
                    if (mouseApplied && current()) cancelBootModeDeferredMouse();
                    return;
                }
                if (error instanceof BootMousePending) awaitingPolicy = true;
                if (error instanceof BootMouseUnavailable)
                    return;
                receipt.pending = receipt.pending.filter(row => row !== MOUSE_WAITING);
                receipt.pending.push('模拟鼠标：' + text(error));
                await finishReceipt();
            }
            finally {
                readingPolicy = false;
                attempt = undefined;
                if (resumePending) {
                    resumePending = false;
                    wake();
                }
            }
        });
    };
    const wakeFromMouse = () => {
        if (readingPolicy) resumePending = true;
        else wake();
    };
    request.stop.push(on('mouseMode.changed', wakeFromMouse), on('gamepad.mouse-toggle', wakeFromMouse), () => attempt?.controller.abort());
    request.stop.push(onSharedPowerLifecycle(() => {
        const power = powerAttempt();
        const key = power?.key;
        if (attempt && attempt.key !== key) attempt.controller.abort();
        if (key === lastPowerKey) return;
        lastPowerKey = key;
        if (!power) return;
        if (attempt) resumePending = true;
        else wake(power);
    }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true }));
    // Close the gap between the failed apply and subscription without a timer or poller.
    wake();
}
function inputPatch(snapshot: BootModeSnapshot, settings: UnifiedSettings, activate = true): Record<string, any> {
    const input = object(snapshot.input), rawMotion = bootGyroMotion(object(snapshot.gyro).motion);
    const motion: Record<string, any> = { ...rawMotion, ...(activate && rawMotion.enabled === true ? { outputMode: 'virtual-stick', unit: 'deg/s' } : {}) };
    useCurrentGyroDevice(motion, settings.input.gyroMotion);
    const outputTarget = { ...object(input.outputTarget) };
    // Rear assignments belong to the current global controller, including an explicit clear.
    delete outputTarget.oemRearMap;
    const rear = settings.input.outputTarget.oemRearMap;
    if (rear !== undefined) outputTarget.oemRearMap = cloneBootValue(rear);
    if (activate) Object.assign(outputTarget, { persona: input.persona, buttonMappingEnabled: input.persona !== 'disabled', gyroEnabled: rawMotion.enabled === true });
    return { outputTarget, ...(input.ownership === undefined ? {} : { ownership: bootInputOwnership(input.ownership) }), gyroMotion: motion,
        bootModeShortcuts: activate ? null : settings.input.bootModeShortcuts ?? null };
}
async function writeBaseInput(snapshot: BootModeSnapshot, expected: number, isCurrent: (settings?: UnifiedSettings) => boolean, powerPublication?: StartupPower): Promise<InputSettingsSnapshot> {
    const settings = await readStartupSettings('开机输入基线', powerPublication);
    const result = await compareAndSwapInputSettings(expected, inputPatch(snapshot, settings, true), isCurrent, { origin: 'boot-mode', powerPublication });
    if (result.ok === false)
        throw Error('全局输入配置冲突或写入未确认：' + result.reason);
    return result.value;
}
async function applyRuntimeModule(id: BootModeModule, value: any, before: any, receipt: BootModeReceipt, actionOwner?: MouseOwnerCheck, preservePerformanceState = false, preserveFrameSides?: ('ac' | 'dc')[], confirmed?: BootConfig): Promise<void> {
    await requireBootActionOwner(actionOwner);
    const pendingBefore = receipt.pending.length, skippedBefore = receipt.skipped.length;
    recordModule(receipt, id, 'requested');
    if (id === 'output') {
        if (value.volume == null) { recordModule(receipt, id, 'unchanged'); return; }
        const power = captureSharedPowerPublicationPermit();
        if (!power) throw Error('电源状态待确认');
        const level = (edit?: VolumeReceipt) => ownedBootAction(actionOwner, () => {
            if (!power.current()) throw Error('电源状态已变化');
            return invoke<VolumeReceipt>('game.menuLevel', { action: 'system.volume', ...power.wire,
                ...(edit ? { source: edit.source, expected: edit.value, value: value.volume, expiresAt: Date.now() + 2500 } : {}) },
                { timeoutMs: 3000 });
        });
        const read = await level();
        if (!power.current() || !confirmedVolume(read))
            throw Error('当前音量未确认');
        const result = read.value === value.volume ? read : await level(read);
        if (!power.current() || !confirmedVolume(result, read.source, value.volume))
            throw Error('目标音量未确认');
    }
    else if (id === 'wireless') {
        for (const [key, radio, label] of [['wifi','wifi','Wi-Fi'], ['bluetooth','bt','蓝牙']] as const) {
            const enabled = value[key];
            if (typeof enabled !== 'boolean') continue;
            try {
                const result = await radioRequest(radio, 'power', { enabled }, undefined,
                    () => actionOwner?.dispatchCurrent?.() !== false, () => requireBootActionOwner(actionOwner));
                await requireBootActionOwner(actionOwner);
                if (result.ok !== true || result.enabled !== enabled) receipt.pending.push(label + '：开关状态未确认');
                else if (confirmed) confirmed[key] = enabled;
            } catch (error) {
                await requireBootActionOwner(actionOwner);
                receipt.pending.push(label + '：' + text(error));
            }
        }
    }
    else if (id === 'performance') {
        const config = { ...value.schedule, ...bootPerformanceBanks(value),
            // Boot presets do not own the global SMT preference. Resolve it in the settings transaction.
            hyperThreadPolicy: undefined,
            configured: preservePerformanceState ? value.schedule?.configured === true : true,
            enabled: preservePerformanceState ? value.schedule?.configured === true && value.schedule?.enabled !== false : true };
        const requested = { ...value, schedule: { ...value.schedule, configured: config.configured, enabled: config.enabled } };
        recordModule(receipt, id, 'requested', undefined, normalizeBootConfig(requested));
        const owner = startupOwners.get(receipt);
        const startup = owner?.committed ? { boot: owner.boot, generation: owner.generation, mode: owner.mode,
            sourceRevision: owner.sourceRevision, revision: owner.revision, writeId: owner.writeId ?? null } : undefined;
        const result = await ownedBootAction(actionOwner,()=>applyPerformanceConfiguration(config, frameRatePair(value.frames), { withReceipt: true, ...bootPreferenceWrite(actionOwner), ...(startup ? { startup } : {}), preserveFrameSides }));
        if (result.frameRates) value.frames = requested.frames = result.frameRates;
        if (result.hyperThreadPolicy !== undefined) {
            // Match late ACKs against the committed setting, not the captured preset.
            recordModule(receipt, id, 'requested', undefined, normalizeBootConfig({ ...requested, schedule: { ...requested.schedule, hyperThreadPolicy: result.hyperThreadPolicy } }));
        }
        if (result.scope === 'dedicated') {
            recordModule(receipt, id, 'saved', '全局性能配置已保存；当前游戏专属配置优先', receipt.modules?.[id]?.requested);
            return;
        }
        if (!config.configured) {
            recordModule(receipt, id, 'disabled', '沿用全局性能调度的未接管状态', receipt.modules?.[id]?.requested);
            return;
        }
        if (!result.applied || result.ownership === 'none' || result.scope === 'none') {
            const applied = result.application;
            const detail = applied ? `性能调度：${applied.cpu === 'applied' ? 'CPU 已应用' : applied.cpu === 'windows-managed' ? 'CPU 由 Windows 管理' : 'CPU 未确认'}；${applied.tdp.ok ? 'TDP 已确认' : 'TDP 未确认'}，等待完整应用回执` :
                '性能调度：配置已保存，等待原性能 owner 确认应用';
            receipt.pending.push(detail);
            recordModule(receipt, id, 'waiting', detail, receipt.modules?.[id]?.requested);
            return;
        }
    }
    else if (id === 'touch') {
        const patches: Partial<Record<ScreenTouchpadPersona, Partial<ScreenTouchpadConfig>>> = {};
        const expected: Partial<Record<ScreenTouchpadPersona, Partial<ScreenTouchpadConfig>>> = {};
        for (const persona of PERSONAS) {
            const config = value.profiles?.[persona];
            if (config && !same(config, before.profiles?.[persona])) {
                const desired=touchConfig(config),previous=touchConfig(before.profiles?.[persona]||{});
                const patch=Object.fromEntries(Object.entries(desired).filter(([key,value])=>!same(value,previous[key])));
                if(!Object.keys(patch).length)continue;
                patches[persona] = patch;
                expected[persona] = previous;
            }
        }
        if (Object.keys(patches).length) {
            const touchPowerKey = screenTouchpadWriteKey();
            const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
            const mode = object(settings.extensions?.[MODULE_KEY]);
            const owner = startupOwners.get(receipt);
            if (mode.current !== receipt.mode || owner && mode.revision !== owner.revision)
                throw Error('开机模式已变化，未提交触摸预设');
            const boot = object(settings.input).startupObservedBoot;
            if (typeof boot !== 'string' || !boot) throw Error('Windows 启动标识尚未确认，未提交触摸预设');
            const result = await ownedBootAction(actionOwner,()=>screenTouchpadsSaveProfiles(patches, expected,
                { boot, mode: receipt.mode, revision: mode.revision, ...(actionOwner?.bootContext?.() ?? mouseBootContext(settings)) }, touchPowerKey));
            if (screenTouchpadWriteKey() !== touchPowerKey) throw Error('电源状态已变化，旧触摸预设回执未采用');
            if (result.settingsSaved !== true) throw Error((result.persona ? result.persona + '：' : '') + (result.reason || '触摸预设未保存'));
            if (result.ok === true && result.activeApplication === 'applied' && result.applicationConfirmed === true) {
                recordModule(receipt, id, 'active', '原生已确认当前触摸档位的配置，不代表实体输入已验证');
                receipt.applied.push(LABELS[id]);
                return;
            }
            if (!result.ok || result.activeApplication === 'pending' || result.activeApplication === 'applied' || result.applicationConfirmed === true)
                receipt.pending.push('屏幕触摸：整组已保存，当前档位生效待确认（' + result.reason + '）');
        }
    }
    else if (id === 'audioOptimization') {
        if (value.enabled === false) {
            recordModule(receipt, id, 'disabled', '本预设不启动此软件，不代表已关闭现有进程');
            return;
        }
        if (value.enabled !== true) {
            receipt.skipped.push(LABELS[id] + '：预设选择尚未确认');
        }
        if (value.enabled === true) {
            const launchPermit = captureSharedPowerPublicationPermit();
            if (actionOwner && (!await actionOwner() || actionOwner.dispatchCurrent?.() === false)) throw Error('开机软件所属配置已变化，旧请求已停止');
            const bootContext=actionOwner?.bootContext?.();
            if(!bootContext||!launchPermit?.current())throw Error('开机音质优化的配置或电源许可已失效');
            actionOwner?.onAudioDispatch?.();
            const result=await fxSound.setEnabled(true, undefined, bootContext, launchPermit);
            if (actionOwner && !await actionOwner()) throw Error('开机软件所属配置已变化，旧回执未采用');
            if(!launchPermit.current())throw Error('电源状态已变化，旧音质优化回执未采用');
            if (result.ok !== true || result.applicationPending || result.state?.known !== true ||
                result.state.running !== true || result.state.enabled !== true || result.state.selected !== true)
                receipt.pending.push('音质优化：' + (result.reason || '实际音效输出未确认'));
        }
    }
    else if (id === 'steamAppearance') {
        if (!Object.keys(value.states || {}).length) {
            recordModule(receipt, id, 'unchanged', '本预设未指定 Steam 外观修改');
            return;
        }
        const result = await ownedBootAction(actionOwner, () => steamAppearance.applyScene(value.states, bootPreferenceWrite(actionOwner), async read => {
            // A timed-out observation may still be running. Its result belongs
            // to that scene request and must not admit a different write.
            const current = await readOnce(read, 'Steam 美化预设', false);
            await requireBootActionOwner(actionOwner);
            return current;
        }));
        if (!result.ok)
            receipt.pending.push('Steam 美化：' + (result.message || '等待连接'));
    }
    else if (id === 'steamWallpaper') {
        const permit = captureSharedPowerPublicationPermit();
        if (!permit) {
            receipt.pending.push('Steam 动态壁纸：电源状态未就绪，未应用壁纸偏好');
        } else {
            await ownedBootAction(actionOwner, () => setBootSteamWallpaperPreferences({ steamDynamicWallpaperEnabled: value.enabled,
                steamWallpaperBackgroundDownload: value.download, steamWallpaperDownloadCpuThreshold: Number(value.cpuThreshold) },
                bootPreferenceWrite(actionOwner), permit, () => actionOwner?.dispatchCurrent?.() !== false));
        }
    } else if (id === 'background') {
        const patch = Object.fromEntries(BACKGROUND_KEYS.filter(key => value.ui?.[key] !== undefined).map(key => [key, value.ui[key]]));
        const permit = captureSharedPowerPublicationPermit();
        if (!permit) {
            receipt.pending.push('YMCC 背景：电源状态未就绪，未应用背景偏好');
        } else {
            await ownedBootAction(actionOwner, () => setBootBackgroundPreferences(patch, bootPreferenceWrite(actionOwner),
                permit, () => actionOwner?.dispatchCurrent?.() !== false));
        }
    }
    else if (id === 'monitor') {
        const preset = normalizeMonitorOutput(value.preferences);
        const power = startupOwners.get(receipt)?.power;
        const prefs = same(value, before) ? preset :
            await ownedBootAction(actionOwner,()=>saveMonitorOutputPreferences(preset, bootPreferenceWrite(actionOwner), power));
        // The saved selection may retain a newer bank, reset or drag. The
        // output, late ACK and active snapshot must all use that same value.
        value.preferences = prefs;
        recordModule(receipt, id, 'waiting', '监控输出等待原 owner 回执', prefs as unknown as BootModuleReceipt['requested']);
        // The coordinator verifies ownership around its actual output and ACK.
        // Preserve that completed proof; the next module checks ownership again.
        await requireBootActionOwner(actionOwner);
        const options = bootPreferenceWrite(actionOwner);
        const result = await (power ? monitorOutputCoordinator.applyStartup(prefs, options, power) : monitorOutputCoordinator.apply(prefs, options));
        if (power && !power.current()) throw new SettingsPowerSuperseded('开机监控的电源许可已失效');
        if (!result.ok || result.applied !== (prefs.enabled ? prefs.output : 'off'))
            receipt.pending.push('监控：' + result.reason);
    }
    else if (id === 'display') {
        if (typeof value.brightness === 'number' && value.brightness !== before.brightness) {
            // A brightness failure must not veto an independent refresh-rate change.
            // Keep both ownership checks outside the device-specific error handler.
            const brightness = await ownedBootAction(actionOwner, async () => {
                const write = bootPreferenceWrite(actionOwner);
                try { return await applyBootBrightness(value.brightness, write); }
                catch (error) {
                    if (error instanceof SettingsPowerSuperseded) throw error;
                    return { applied: false, reason: text(error) };
                }
            });
            if (brightness?.applied !== true) receipt.pending.push('屏幕亮度：' + (brightness?.reason || '原电源计划生效尚未确认'));
            else if (confirmed) confirmed.brightness = Math.round(value.brightness);
        }
        const resolution = value.resolution === 'native' ? null : value.resolution;
        const refresh = bootRefreshRate(value.hz);
        if (refresh === undefined) {
            receipt.skipped.push('显示模式：刷新率格式无效，已保留当前分辨率和刷新率');
        } else if ((resolution != null && resolution !== before.resolution) || (refresh !== null && refresh !== bootRefreshRate(before.hz))) {
            const available = await readOnce(() => display.getModes(), '可用显示模式');
            if (!available.powerCurrent()) throw Error('电源状态已变化，未确认可用显示模式');
            // Windows can finish changing the panel after the initial capture.
            // Even when the target is unavailable, keep the last confirmed mode
            // in the active snapshot; the user's requested preset stays intact.
            const { modes, active } = bootDisplayModes(available);
            if (active && confirmed) Object.assign(confirmed, { resolution: active.width + 'x' + active.height, hz: String(active.refresh) });
            const size = resolution ?? (active ? active.width + 'x' + active.height : '保持当前分辨率');
            const hz = refresh ?? active?.refresh;
            const candidates = active ? modes.filter(item => item.orientation === active.orientation &&
                item.width + 'x' + item.height === size) : [];
            const mode = candidates.find(item => item.refresh === hz);
            if (!active || !mode) {
                const target = size + (hz == null ? '' : ' ' + hz + ' Hz');
                const rates = [...new Set(candidates.map(item => item.refresh))].sort((a,b) => a-b);
                const detail = active ? '当前 ' + active.width + 'x' + active.height + ' ' + active.refresh + ' Hz，方向 ' +
                    active.orientation + '，目标分辨率可选 ' + (rates.length ? rates.slice(0,12).join('/') + ' Hz' + (rates.length>12?'…':'') : '无')
                    : '当前档位未确认，已跳过切换';
                receipt.skipped.push('显示模式：目标 ' + target + '，' + detail);
            } else if (mode.id !== active.id) {
                const result = await ownedBootAction(actionOwner,()=>{
                    if (!available.powerCurrent()) throw Error('电源状态已变化，未应用旧显示档位');
                    return display.setMode(mode, { ...bootPreferenceWrite(actionOwner), keepResolution: resolution == null,
                        modesPublicationRevision: available.powerPublicationRevision });
                });
                if (!available.powerCurrent() || result.ok !== true || result.id !== mode.id || result.width !== mode.width || result.height !== mode.height || result.refresh !== mode.refresh || result.orientation !== mode.orientation)
                    receipt.pending.push('显示模式：实际回读与预设尚未确认一致');
                else if (confirmed) Object.assign(confirmed, {resolution: mode.width + 'x' + mode.height, hz: String(mode.refresh)});
            }
        } else if (typeof value.brightness !== 'number' || value.brightness === before.brightness) {
            recordModule(receipt, id, 'unchanged');
            return;
        }
    }
    else if (id === 'charge') {
        if (typeof value.enabled !== 'boolean') {
            receipt.skipped.push('充电限制：预设能力尚未确认');
            recordModule(receipt, id, 'skipped', '预设能力尚未确认');
            return;
        }
        const state = await readOnce(() => batteryCharge.get(undefined, 'boot-preflight'), '充电限制状态');
        if (state.ok !== true) {
            const detail = '充电限制：设备状态读取尚未确认';
            receipt.pending.push(detail); recordModule(receipt, id, 'waiting', detail); return;
        }
        const confirmed = (result: Awaited<ReturnType<typeof batteryCharge.set>>, limit: number) => {
            if (result.requestedLimit !== limit) return false;
            if (result.verification === 'readback') return result.managed === true && result.currentLimit === limit;
            if (result.verification === 'acknowledged') return result.managed === true;
            if (result.verification === 'software-active') return result.managed === true && limit < 100;
            return result.verification === 'unmanaged' && result.managed === false && limit === 100;
        };
        if (value.enabled) {
            if (!state.supported || !state.choices.includes(Number(value.limit))) {
                receipt.skipped.push('充电限制：本机或档位不支持');
                recordModule(receipt, id, 'skipped', '本机或档位不支持');
                return;
            }
            const result = await ownedBootAction(actionOwner,()=>batteryCharge.set(state.fence, Number(value.limit), bootPreferenceWrite(actionOwner)));
            if (!result.ok)
                throw Error(result.reason || '充电上限未确认');
            if (!confirmed(result, Number(value.limit))) receipt.pending.push('充电限制：设备回执与所选上限未确认一致');
        }
        else if (state.managed) {
            // Release is only the software-bypass owner operation. Firmware
            // limits use their existing fenced 100% route to remove the cap.
            const software = state.kind === 'software-bypass-threshold';
            if (!software && state.currentLimit === 100 && state.requestedLimit === 100) {
                recordModule(receipt, id, 'disabled', '设备已为100%，本预设不限充');
                return;
            }
            if (!software && (!state.supported || !state.choices.includes(100))) {
                receipt.skipped.push('充电限制：本机未确认解除上限的档位');
                recordModule(receipt, id, 'skipped', '本机未确认解除上限的档位');
                return;
            }
            const result = await ownedBootAction(actionOwner,()=>software ? batteryCharge.release(bootPreferenceWrite(actionOwner))
                : batteryCharge.set(state.fence, 100, bootPreferenceWrite(actionOwner)));
            if (!result.ok)
                throw Error(result.reason || '充电限制释放未确认');
            if (!confirmed(result, 100)) receipt.pending.push('充电限制：解除上限的设备回执尚未确认');
            else { recordModule(receipt, id, 'disabled', '原设备控制入口已确认解除充电上限'); return; }
        }
        else { recordModule(receipt, id, 'disabled', '设备当前没有YMCC限充控制，不改写外部设置'); return; }
    }
    else if (id === 'steamDecky') {
        if (typeof value.enabled !== 'boolean') {
            receipt.skipped.push('Decky：预设选择尚未确认');
            recordModule(receipt, id, 'skipped', '预设选择尚未确认');
            return;
        }
        const state = await ownedBootAction(actionOwner,()=>deckySidebar.setEnabled(value.enabled, bootPreferenceWrite(actionOwner)));
        if (state.enabled !== value.enabled)
            throw Error('Decky 开关未确认');
        // The snapshot owns the confirmed switch, not the later handshake.
        // Keep connection failures in the module receipt without restoring
        // the old switch in the active snapshot.
        if (confirmed) confirmed.enabled = state.enabled;
        if (recordDeckyIssue(receipt, state)) return;
    }
    const pending = receipt.pending.slice(pendingBefore), skipped = receipt.skipped.slice(skippedBefore);
    if (pending.length || skipped.length) {
        recordModule(receipt, id, pending.length ? 'waiting' : 'skipped', [...pending, ...skipped].join('；'), receipt.modules?.[id]?.requested);
    } else if (['background', 'steamWallpaper', 'touch'].includes(id)) {
        recordModule(receipt, id, 'saved', '配置已由原保存入口接收；不以保存回执证明运行效果');
    } else if (id === 'steamAppearance') {
        recordModule(receipt, id, 'requested', '外观应用已提交；视觉效果由原 Steam owner 确认');
    } else {
        const disabled = id === 'steamDecky' && value.enabled === false
            || id === 'monitor' && normalizeMonitorOutput(value.preferences).enabled === false;
        recordModule(receipt, id, disabled ? 'disabled' : 'active',
            disabled ? '原模块关闭操作已返回' : '原模块操作返回成功', receipt.modules?.[id]?.requested);
        if (disabled) receipt.applied = receipt.applied.filter(label => label !== LABELS[id]);
        else receipt.applied.push(LABELS[id]);
    }
}
// Track the dispatch boundary separately from its acknowledgement. An uncertain
// reply must never prompt a second launch through another list.
type LaunchOutcome = 'running' | 'sent' | 'uncertain';
const startupApps = new WeakMap<BootModeReceipt, Map<string, LaunchOutcome>>();

// Capture linked grants once, before waiting for Steam or a delay. Revalidate
// each original grant before dispatch. A later edit must never grant a launch.
async function commonStartupRows(signal = new AbortController().signal) {
    const config = await readSteamLinkedConfig(signal);
    if (!config || config === 'pending') throw Error('通用开机启动列表未确认');
    const custom = config.custom.filter(app => !isBootFrontendPath(app.exe) && !isBuiltinBootApp(app.exe));
    return {
        // Native resolves fixed IDs before custom files. Keep a colliding
        // path reserved against the quick library, but never treat its token
        // as a grant (or a receipt) for a built-in application.
        conflictingPaths: new Set(custom.filter(app => reservedStartupId(config.fixed, app.id))
            .map(app => startupCollisionKey(app.exe))),
        duplicates: duplicateStartupPaths(custom),
        unreadable: config.unreadableCustom,
        rows: [
            ...STEAM_ADDONS.map(app => ({ id: app.key, exe: app.exe, ...config.fixed[app.key] })),
            ...custom,
        ],
    };
}
// Read alongside the claim submission, not after its possibly lost reply.
// Settle errors here even if a retired claim never reaches dispatch.
function captureCommonStartup(signal?: AbortSignal) {
    return commonStartupRows(signal).then(common => ({ common }), error => ({ error }));
}
interface StartupCapture {
    settings: UnifiedSettings;
    library: unknown;
    linked?: ReturnType<typeof captureCommonStartup>;
}
async function launchCommonApps(rows: Awaited<ReturnType<typeof commonStartupRows>>['rows'],
    receipt: BootModeReceipt, current: MouseOwnerCheck, power: StartupPower) {
    for (const app of rows) {
        if (!app.enabled || !app.token) continue;
        if (!power.current() || !await current()) return;
        const pending = receipt.pending.length, skipped = receipt.skipped.length;
        try {
            await launchOne(app.exe, receipt, current, async () => {
                const latest = await commonStartupRows();
                if (latest.duplicates.has(startupCollisionKey(app.exe))) throw Error('自选启动项重复，已取消启动');
                const fresh = latest.rows.find(item => item.id === app.id);
                if (!fresh?.enabled || fresh.token !== app.token || fresh.exe !== app.exe)
                    throw Error('启动项已变化，已取消启动');
            }, power, { id: app.id, token: app.token });
        } catch (error) { receipt.pending.push('通用开机启动 ' + app.id + '：' + text(error)); }
        if (app.id === 'steamscale')
            recordModule(receipt, 'frameGeneration', receipt.pending.length > pending ? 'waiting' :
                receipt.skipped.length > skipped ? 'skipped' :
                startupApps.get(receipt)?.get(startupCollisionKey(app.exe)) === 'running' ? 'active' : 'requested');
    }
}

async function launchOne(path: string, receipt: BootModeReceipt, isCurrent: MouseOwnerCheck,
    beforeExecute: () => Promise<void>, permit: StartupPower | null,
    grant: {id:string; token:string} | {id:unknown; libraryCurrent: () => boolean}) {
    const checkPower = () => {
        if (!permit?.current()) throw Error('电源状态已变化，旧应用启动请求已停止');
        return permit;
    };
    checkPower();
    if (!await isCurrent())
        return;
    const key = startupCollisionKey(path);
    if (startupApps.get(receipt)?.has(key)) return;
    const exists = await readOnce(() => fs.exists(path), '应用文件 ' + path);
    checkPower();
    if (typeof exists !== 'boolean') throw Error('应用文件查询结果无效，未启动应用');
    if (!exists) {
        receipt.skipped.push('未安装：' + path.replace(/^.*[\\/]/, ''));
        return;
    }
    if (!await isCurrent()) return;
    checkPower();
    let process = await readOnce(() => proc.findExact(path), '应用进程 ' + path);
    checkPower();
    if (typeof process?.found !== 'boolean') throw Error('应用进程查询结果无效，未启动应用');
    // A running process confirms only the path, not the grant that selected it.
    await beforeExecute();
    if (!await isCurrent() || isCurrent.dispatchCurrent?.() === false)
        return;
    if ('libraryCurrent' in grant && !grant.libraryCurrent()) {
        receipt.skipped.push('应用已从全局快捷库删除或替换');
        return;
    }
    checkPower();
    if (!process.found && /[\\/]LosslessScaling\.exe$/i.test(path)) {
        // Keep the existing launch grant bound to the exact configured path.
        const {prepareLosslessLaunch} = await import('./quickapp');
        const check = () => {
            checkPower();
            if (isCurrent.dispatchCurrent?.() === false || ('libraryCurrent' in grant && !grant.libraryCurrent()))
                throw Error('开机启动项已变化，未启动小黄鸭');
        };
        check();
        await prepareLosslessLaunch(path, check);
        // Steam or the user may have launched it while we checked Settings.xml.
        check();
        process = await readOnce(() => proc.findExact(path), '应用进程 ' + path, false);
        check();
        if (typeof process?.found !== 'boolean') throw Error('应用进程查询结果无效，未启动应用');
        await beforeExecute();
        if (!await isCurrent()) return;
        check();
    }
    if (process.found) {
        const seen = startupApps.get(receipt) ?? new Map<string, LaunchOutcome>();
        if (!seen.has(key)) seen.set(key, 'running');
        startupApps.set(receipt, seen);
        return;
    }
    const bootContext = isCurrent.bootContext?.();
    if (!bootContext) throw Error('开机软件所属配置不可用，未启动应用');
    const requested = startupApps.get(receipt) ?? new Map<string, LaunchOutcome>();
    startupApps.set(receipt, requested);
    if (requested.has(key)) return;
    requested.set(key, 'uncertain');
    const startup = 'token' in grant ? grant : { quickAppGrant: grant.id === undefined ? {} : { id: grant.id } };
    const launched = await shell.execute(path, [], bootContext, checkPower(), startup);
    checkPower();
    if (launched === true) requested.set(key, 'sent');
    else
        receipt.pending.push('应用启动待确认：' + path.replace(/^.*[\\/]/, ''));
}
let launchEpoch = 0, launchTimer: ReturnType<typeof setTimeout> | null = null, stopLaunchSteam: (() => void) | null = null;
let stopLaunchPower: (() => void) | null = null;
function releaseLaunchPower() {
    stopLaunchPower?.();
    stopLaunchPower = null;
}
export function cancelBootModeLaunches() {
    launchEpoch++;
    if (launchTimer !== null) {
        clearTimeout(launchTimer);
        launchTimer = null;
    }
    stopLaunchSteam?.();
    stopLaunchSteam = null;
    releaseLaunchPower();
}
type ReceiptIdentity = Pick<StartupContext, 'boot' | 'mode' | 'revision' | 'sourceRevision' | 'generation' | 'markers' | 'writeId'>;
function ownsQueuedReceipt(settings: UnifiedSettings, owner: ReceiptIdentity): boolean {
    const claim = bootStartupReceiptOwner(settings);
    const doc = object(settings.extensions?.bootModes);
    return claim?.boot === owner.boot && claim.writeId === owner.writeId &&
        settings.extensions?.bootModesActiveBoot === owner.boot && doc.current === owner.mode &&
        doc.schema === 1 && doc.revision === owner.revision && same(startupMarkers(settings), owner.markers);
}
function queuedMouseResult(settings: UnifiedSettings, owner: StartupContext) {
    if (!ownsQueuedReceipt(settings, owner)) return;
    const result = normalizeBootStartupResult(settings.extensions.bootModesStartupResult, owner.boot);
    if (result?.status === 'partial' && result.mode === owner.mode &&
        result.sourceRevision === owner.sourceRevision && result.revision === owner.revision &&
        result.pending.includes(MOUSE_WAITING)) return result;
}
// A matching boot ID alone does not authorize a delayed launch: the exact
// wait may already have been completed or cancelled by another renderer.
function queuedLaunchResult(settings: UnifiedSettings, owner: StartupContext, ...waits: string[]) {
    if (!ownsQueuedReceipt(settings, owner)) return;
    const result = normalizeBootStartupResult(settings.extensions.bootModesStartupResult, owner.boot);
    if (result?.status === 'partial' && result.mode === owner.mode &&
        result.sourceRevision === owner.sourceRevision && result.revision === owner.revision &&
        result.modules?.softwareLaunch?.state === 'waiting' &&
        waits.some(waiting => result.modules?.softwareLaunch?.detail === waiting && result.pending.includes(waiting))) return result;
}
// Only retire a still-queued launch. Never carry an executable or its grant
// across sleep, and never replace a newer renderer's result with a local copy.
function retireSleepingLaunch(owner: StartupContext, epoch: number, waits: readonly string[],
    modules: BootModuleReceipts | undefined, interrupted: ReadonlySet<BootModeModule>, unconfirmedSerial?: number) {
    // Only queued add-ons have a bare wait. An unresolved setting (e.g.
    // legacy FxSound consent) or a read failure has its own detail.
    const queuedAddon = (row?: BootModuleReceipt) =>
        row?.state === 'waiting' && row.detail === undefined && row.requested === undefined;
    const addons = (['frameGeneration', 'audioOptimization'] as const).filter(key => queuedAddon(modules?.[key]));
    const owns = () => epoch === launchEpoch && owner.generation === getSettingsGeneration();
    let queued = false;
    const checkReady = () => {
        if (queued || epoch !== launchEpoch) return;
        if (!owns()) { releaseLaunchPower(); return; }
        const power = captureSharedPowerPublicationPermit();
        if (!power) return;
        // The first pending notification can revoke admission before Native
        // confirms sleep. A Ready with no intervening suspend is not a wake.
        if (unconfirmedSerial !== undefined && power.wire.powerScope[1] <= unconfirmedSerial) {
            releaseLaunchPower();
            return;
        }
        queued = true;
        const current = () => owns() && power.current();
        void serialized(async () => {
            if (!current()) return;
            const settings = await readStartupSettings('唤醒后开机应用回执', power);
            if (!current()) return;
            let confirmed: BootStartupResult | undefined;
            const accepted = await updateSettingsForInputReceipt(inputApplicationRequest(settings.input), latest => {
                const result = queuedLaunchResult(latest, owner, ...waits);
                if (!result?.modules) return false;
                const waiting = result.modules.softwareLaunch?.detail;
                const detail = '睡眠已取消本次排队的启动请求';
                const uncertain = '睡眠中断了启动结果确认，实际状态未确认，本次不再重试';
                result.pending = result.pending.filter(row => row !== waiting);
                if (interrupted.has('softwareLaunch')) {
                    result.pending.push('快捷应用：' + uncertain);
                    result.modules.softwareLaunch = { state: 'waiting', detail: uncertain };
                } else {
                    result.skipped.push('快捷应用：' + detail);
                    result.modules.softwareLaunch = { state: 'skipped', detail };
                }
                for (const key of addons) {
                    if (!queuedAddon(result.modules[key])) continue;
                    if (interrupted.has(key)) {
                        result.modules[key] = { state: 'waiting', detail: uncertain };
                        result.pending.push(LABELS[key] + '：' + uncertain);
                    } else result.modules[key] = { state: 'skipped', detail };
                }
                latest.extensions.bootModesStartupResult = result;
                confirmed = result;
                return true;
            }, current, { origin: 'boot-mode', power });
            if (accepted && confirmed && current()) syncStartupReceipt(confirmed, { boot: owner.boot, writeId: owner.writeId });
        }).catch(error => { if (current()) console.warn('开机应用取消回执未确认：', text(error)); })
        .finally(() => {
            if (epoch !== launchEpoch) return;
            if (!owns() || power.current()) { releaseLaunchPower(); return; }
            // A newer Ready may have arrived while this receipt was queued.
            // Re-read the exact wait under fresh power; never replay a launch.
            queued = false;
            checkReady();
        });
    };
    // Subscriptions can immediately deliver the current snapshot.
    stopLaunchPower = onSharedPowerLifecycle(state => {
        if (state.phase === 'suspended') unconfirmedSerial = undefined;
        queueMicrotask(checkReady);
    }, { observeNotificationSequence:true, observeSuspendSerial:true, observePublicationRevision:true });
}
// The boot capture grants paths, not permission to adopt a later library row.
// Older libraries have no IDs; keep their path-only identity, including renames.
function startupLibraryEntry(apps: unknown, key: string): {path: string; id?: unknown} | undefined {
    return Array.isArray(apps) ? apps.find(row => typeof row?.path === 'string' && applicationKey(row.path) === key) : undefined;
}
async function scheduleLaunches(snapshot: BootModeSnapshot, receipt: BootModeReceipt, generation: number, actionOwner: MouseOwnerCheck,
    library: { captured: unknown; verified: () => UnifiedSettings; unavailable?: string; commonSkip?: string },
    linked: Awaited<ReturnType<typeof commonStartupRows>>['rows'],
    applyAudio?: (owner: MouseOwnerCheck) => Promise<void>) {
    cancelBootModeLaunches();
    const epoch = launchEpoch, launch = object(snapshot.softwareLaunch);
    const selected = !!linked.length || !!launch.paths?.length;
    if (launch.timing === 'manual' || (!selected && !applyAudio)) {
        if (library.unavailable) recordModule(receipt, 'softwareLaunch', 'waiting', library.unavailable);
        else if (selected) recordModule(receipt, 'softwareLaunch', 'saved', '仅保存手动启动清单，本次开机不执行');
        else if (library.commonSkip) recordModule(receipt, 'softwareLaunch', 'skipped', library.commonSkip);
        else recordModule(receipt, 'softwareLaunch', 'disabled', '没有选择开机联动应用');
        return;
    }
    const grants = new Map<string, unknown>();
    let missingAtCapture = false;
    for (const path of Array.isArray(launch.paths) ? launch.paths : []) {
        const key = applicationKey(String(path));
        const row = startupLibraryEntry(library.captured, key);
        if (row) grants.set(key, row.id);
        else missingAtCapture = true;
    }
    if (missingAtCapture) receipt.skipped.push('启动时未在全局快捷库中找到应用，已跳过');
    if (!applyAudio && !linked.length && !grants.size) {
        recordModule(receipt, 'softwareLaunch', 'skipped', '所选应用不在启动时的全局快捷库中');
        return;
    }
    const launchOwner = startupOwners.get(receipt);
    const startupPower = launchOwner?.power;
    let expectedWait: ReceiptWait | undefined;
    const permit = startupPower ?? captureSharedPowerPublicationPermit();
    if (!permit?.current()) {
        recordModule(receipt, 'softwareLaunch', 'skipped', '电源状态未就绪，本次未启动快捷应用');
        return;
    }
    const isCurrent = () => epoch === launchEpoch && generation === getSettingsGeneration() && permit.current();
    const launchPower: StartupPower = { wire: permit.wire, current: isCurrent };
    const publishLaunchReceipt = async () => {
        try { await publishReceipt(receipt, launchPower, expectedWait); }
        catch (error) { if (!(error instanceof SettingsPowerSuperseded)) throw error; }
    };
    const currentLaunchOwner: MouseOwnerCheck = async () => {
        if (!isCurrent()) return false;
        const owned = await actionOwner();
        if (!isCurrent()) return false;
        if (!owned || (expectedWait && launchOwner && !queuedLaunchResult(library.verified(), launchOwner, expectedWait.message))) {
            cancelBootModeLaunches();
            return false;
        }
        return true;
    };
    currentLaunchOwner.bootContext = actionOwner.bootContext;
    currentLaunchOwner.dispatchCurrent = () => isCurrent() && actionOwner.dispatchCurrent?.() !== false;
    let audioSubmitted = false;
    currentLaunchOwner.onAudioDispatch = () => { audioSubmitted = true; };
    const run = async () => {
        if (!await currentLaunchOwner())
            return;
        // FxSound shares the launch timing, but has its own receipt. Count
        // only list failures when deciding whether app dispatch was confirmed.
        if (applyAudio) await applyAudio(currentLaunchOwner);
        if (!isCurrent()) return;
        const pendingBefore = receipt.pending.length, skippedBefore = receipt.skipped.length;
        if (linked.length && await currentLaunchOwner()) await launchCommonApps(linked, receipt, currentLaunchOwner, launchPower);
        if (!isCurrent()) return;
        if (library.unavailable) {
            recordModule(receipt, 'softwareLaunch', 'waiting', library.unavailable);
            return;
        }
        // A library entry and a linked app share the same dispatch ledger.
        // An exact process match is not a request to start another instance.
        const finishList = () => {
            const statuses = [...(startupApps.get(receipt)?.values() ?? [])];
            const state = receipt.pending.length > pendingBefore || statuses.includes('uncertain') ? 'waiting' :
                library.commonSkip || missingAtCapture || receipt.skipped.length > skippedBefore ? 'skipped' :
                statuses.includes('sent') ? 'requested' : statuses.includes('running') ? 'active' : 'disabled';
            recordModule(receipt, 'softwareLaunch', state, state === 'requested'
                ? '已处理所选应用启动请求；启动命令返回不代表应用业务已就绪' : state === 'skipped' ? library.commonSkip : undefined);
        };
        if (!grants.size) return finishList();
        const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
        for (const [key, id] of grants) {
            if (!isCurrent()) return;
            const app = startupLibraryEntry(settings.quickApps.apps, key);
            if (!app || app.id !== id) {
                receipt.skipped.push('应用已从全局快捷库删除或替换');
                continue;
            }
            try {
                await launchOne(String(app.path), receipt, currentLaunchOwner, async () => {
                    // A new custom record takes precedence over a queued library grant,
                    // even when the new record is disabled. Never adopt it mid-boot.
                    const linked = await commonStartupRows();
                    if (linked.rows.some(row => startupCollisionKey(row.exe) === startupCollisionKey(key)))
                        throw Error('此应用已改由自选启动项管理，已取消旧启动请求');
                }, launchPower, { id, libraryCurrent: () => {
                    // launchOne just refreshed the owner. Check the same settings
                    // without another asynchronous gap before dispatch.
                    const latest = startupLibraryEntry(library.verified().quickApps.apps, key);
                    return !!latest && latest.id === id;
                } });
            }
            catch (error) {
                if (isCurrent()) receipt.pending.push('应用启动：' + text(error));
            }
        }
        if (isCurrent()) finishList();
    };
    const clearPending = (message: string) => { receipt.pending = receipt.pending.filter(row => row !== message); };
    const steamPending = '快捷应用：等待 Steam 连接';
    // Inline launches are included in the caller's initial receipt.
    let initializing = !!startupPower;
    let delayPending: string | null = null;
    let publishingDelay = false;
    const releasePower = () => { if (epoch === launchEpoch) releaseLaunchPower(); };
    const dispatch = async () => {
        stopLaunchSteam?.();
        stopLaunchSteam = null;
        clearPending(steamPending);
        const delay = bootLaunchDelay(launch.delay);
        if (delay === null) return;
        if (delay) {
            if (expectedWait && !await currentLaunchOwner()) return;
            const waiting = '快捷应用：将在 ' + delay + ' 秒后启动';
            delayPending = waiting;
            receipt.pending.push(waiting);
            recordModule(receipt, 'softwareLaunch', 'waiting', waiting);
            launchTimer = setTimeout(() => {
                launchTimer = null;
                // Finish behind the initial receipt or the Steam-to-delay update.
                // A slow write must not replace a completed launch with "waiting".
                void serialized(async () => {
                    if (!isCurrent()) return;
                    expectedWait = { kind: 'launch', message: waiting, before: cloneBootValue(receipt) };
                    try { await run(); }
                    catch (error) {
                        if (!isCurrent()) return;
                        receipt.pending.push('快捷应用：' + text(error));
                        recordModule(receipt, 'softwareLaunch', 'failed', text(error));
                    }
                    if (!isCurrent()) return;
                    clearPending(waiting);
                    await publishLaunchReceipt();
                }).finally(releasePower);
            }, delay * 1000);
            // The caller publishes inline startup; later Steam events own their transition.
            if (!initializing && isCurrent()) {
                // Sleep can interrupt the handoff on either side of the commit.
                // Only that transition owns both possible persisted wait labels.
                publishingDelay = expectedWait?.message === steamPending;
                try { await publishLaunchReceipt(); }
                finally { if (isCurrent()) publishingDelay = false; }
            }
        }
        else {
            try {
                await run();
                if (!initializing && isCurrent()) await publishLaunchReceipt();
            } finally { releasePower(); }
        }
    };
    stopLaunchPower = onSharedPowerLifecycle(state => {
        if (epoch !== launchEpoch || permit.current()) return;
        queueMicrotask(() => {
            if (epoch !== launchEpoch || permit.current()) return;
            const owner = startupOwners.get(receipt);
            const sleeping = state.phase === 'suspended' || (state.suspendSerial ?? 0) > permit.wire.powerScope[1];
            cancelBootModeLaunches();
            const ledger = startupApps.get(receipt);
            if ((sleeping || state.phase === 'suspending' || state.notificationPending) &&
                owner?.activeBootMarked && generation === getSettingsGeneration()) {
                // Entering the runner is not dispatch: file/process checks may
                // still be in flight. Retain only module names, never grants.
                const interrupted = new Set<BootModeModule>();
                if (audioSubmitted) interrupted.add('audioOptimization');
                if (ledger?.size) {
                    interrupted.add('softwareLaunch');
                    const scale = STEAM_ADDONS.find(app => app.key === 'steamscale');
                    if (scale && ledger.has(startupCollisionKey(scale.exe))) interrupted.add('frameGeneration');
                }
                retireSleepingLaunch(owner, launchEpoch, delayPending && publishingDelay
                    ? [delayPending, steamPending] : [delayPending ?? steamPending],
                    expectedWait?.before.modules ?? receipt.modules, interrupted,
                    sleeping ? undefined : permit.wire.powerScope[1]);
            }
            clearPending(steamPending);
            if (delayPending) clearPending(delayPending);
            if (ledger?.size) recordModule(receipt, 'softwareLaunch', 'waiting', '电源状态已变化，启动结果未确认');
            else recordModule(receipt, 'softwareLaunch', 'skipped', '电源状态已变化，旧应用启动请求已停止');
        });
    }, { observeNotificationSequence:true, observeSuspendSerial:true, observePublicationRevision:true });
    if (launch.timing === 'steam') {
        receipt.pending.push(steamPending);
        recordModule(receipt, 'softwareLaunch', 'waiting', steamPending);
        let reading = false, dirty = false, queued = false, dispatched = false;
        // Subscribe before the first snapshot. An event received during a read
        // latches one later observation; it must not be discarded as "busy".
        // Follow-ups share the startup queue and are never awaited from its own
        // transaction, so input/result commits cannot race the app handoff.
        const enqueue = () => {
            if (!isCurrent() || dispatched) return;
            if (reading) { dirty = true; return; }
            if (queued) return;
            queued = true;
            void serialized(async () => {
                queued = false;
                await observe(true);
            }).catch(async error => {
                if (!isCurrent()) return;
                stopLaunchSteam?.(); stopLaunchSteam = null;
                releasePower();
                expectedWait ??= { kind: 'launch', message: steamPending, before: cloneBootValue(receipt) };
                clearPending(steamPending);
                receipt.pending.push('快捷应用：' + text(error));
                recordModule(receipt, 'softwareLaunch', 'failed', text(error));
                await publishLaunchReceipt();
            });
        };
        const observe = async (queuedRead = false) => {
            if (!isCurrent() || dispatched) return;
            reading = true; dirty = false;
            try {
                const state = await optional(() => steamUi.read({ automatic: true }), 'Steam 连接状态');
                // A newer notification revokes this reply, even when it says running.
                if (isCurrent() && !dirty && steamConnected(state)) {
                    dispatched = true;
                    // Do not snapshot the receipt on every disconnected notification.
                    if (queuedRead) expectedWait = { kind: 'launch', message: steamPending, before: cloneBootValue(receipt) };
                    await dispatch();
                }
            } finally {
                reading = false;
                if (dirty && isCurrent() && !dispatched) enqueue();
            }
        };
        stopLaunchSteam = steamUi.subscribe(enqueue);
        await observe();
    }
    else
        await dispatch();
    initializing = false;
}
type StartupOutcome = 'running' | 'active-marked' | 'power-retired' | 'refused-before-write' |
    'already-claimed' | 'deferred' | 'failed' | 'stopped';
interface StartupObservation {
    attempt: number;
    publication: number | null;
    mode: BootModeId | null;
    sourceRevision: number | null;
    claim: 'none' | 'submitted' | 'confirmed';
    outcome: StartupOutcome;
}
let startupAttempt = 0;
let latestStartupTiming: ReturnType<typeof bootStartupTiming> | undefined;
/** Export only the current renderer's last observation, never authorization to replay. */
export function getBootModeStartupEvidence() {
    try { return latestStartupTiming?.snapshot() ?? null; }
    catch { return null; }
}
/** Observations of the original awaits, with constant retained space.
 * This clock never controls admission, retries or business deadlines. */
function bootStartupTiming(publication: number | null) {
    const now = () => typeof performance === 'undefined' ? Date.now() : performance.now();
    const started = now();
    let finished: number | undefined;
    const observation: StartupObservation = { attempt: ++startupAttempt, publication, mode: null,
        sourceRevision: null, claim: 'none', outcome: 'running' };
    let stage = 'queue', since = started;
    const slow: Array<[string, number]> = [];
    const elapsed = (end: number, begin: number) => Math.min(86400000, Math.max(0, Math.round(end - begin)));
    const retain = (name: string, ms: number) => {
        slow.push([name, ms]); slow.sort((a, b) => b[1] - a[1]); slow.length = Math.min(slow.length, 3);
    };
    return {
        observation,
        finish(outcome: StartupOutcome) {
            observation.outcome = outcome;
            try { finished = now(); } catch { finished = since; }
        },
        snapshot() {
            const end = finished ?? now();
            return { schema: 1, ...observation, stage, elapsedMs: elapsed(end, started), stageMs: elapsed(end, since) };
        },
        mark(next: string) {
            // Delayed Steam/scene work may settle after the boot observation.
            // It can update module receipts, not the finished attempt's clock.
            if (finished !== undefined) return;
            try { const time = now(); retain(stage, elapsed(time, since)); stage = next; since = time; }
            catch { /* Observation cannot change the original await. */ }
        },
        failure() {
            try {
                const time = now();
                const rows = [...slow, [stage, elapsed(time, since)] as [string, number]].sort((a, b) => b[1] - a[1]).slice(0, 3);
                return ' · boot-stages:' + JSON.stringify({ at: stage, elapsedMs: elapsed(time, started), slow: rows });
            } catch { return ''; }
        },
    };
}
function startupMarkers(settings: UnifiedSettings): unknown[] {
    return startupMarkerKeys.map(key => settings.extensions?.[key]);
}
type StartupPower = Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;
interface StartupContext {
    boot: string; generation: number; mode: BootModeId;
    pendingMonitor?: BootModuleReceipt['requested'];
    markers: unknown[];
    power?: StartupPower;
    sourceRevision: number; revision: number; writeId: string; committed: boolean; savedResult?: string; activeBootMarked?: boolean; markActive?: () => Promise<boolean>; timing?: ReturnType<typeof bootStartupTiming>;
}
const startupOwners = new WeakMap<BootModeReceipt, StartupContext>();
let startupReceipt: BootModeReceipt | null = null;
// During the final parallel snapshot the Decky read may already be stale
// before the other modules return and the startup receipt can be created.
let capturingStartupOwner: StartupContext | undefined;
// A renderer reload may observe a completed boot, never resume its actions.
let resumeDeckyObservation: ((settings: UnifiedSettings, boot: string) => void) | undefined;
const inputModules = ['input', 'gyro'] as const;
function inputModuleConfirmed(module: 'input' | 'gyro', request: InputApplicationRequest, proof: InputApplicationProof): boolean {
    return (module === 'input' ? proof.inputState : proof.gyroState) ===
        ((module === 'input' ? request.target : request.gyro) ? 'active' : 'disabled');
}
function bootPerformanceIntent(value: any) {
    return { schedule: snapshotPerformanceSchedule({ ...value.schedule,
        ...bootPerformanceBanks(value),
        configured: value.schedule?.configured !== false, enabled: value.schedule?.enabled !== false }), frames: frameRatePair(value.frames) };
}
function bootPerformanceIntentMatches(settings: UnifiedSettings, requested: any): boolean {
    if (!requested) return false;
    const { schedule, frames } = bootPerformanceIntent(requested);
    const current = snapshotPerformanceSchedule(settings.performanceSchedule as any);
    // SMT is global and does not participate in the boot bank's application receipt.
    return same({ schedule: { ...schedule, hyperThreadPolicy: undefined }, frames }, {
        schedule: { ...current, hyperThreadPolicy: undefined }, frames: frameRatePair(settings.rtss.frameRates) });
}
function syncStartupReceipt(confirmed: BootStartupResult, claim: BootStartupReceiptOwner): void {
    const receipt = startupReceipt, owner = receipt && startupOwners.get(receipt);
    if (receipt && owner && owner.boot === confirmed.boot && owner.mode === confirmed.mode &&
        owner.sourceRevision === confirmed.sourceRevision && owner.revision === confirmed.revision && owner.writeId === claim.writeId) {
        receipt.modules = cloneBootValue(confirmed.modules);
        receipt.pending = [...confirmed.pending]; receipt.applied = [...confirmed.applied];
        receipt.skipped = [...confirmed.skipped];
        owner.savedResult = JSON.stringify(confirmed);
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('boot-mode:changed', { detail: cloneBootValue(confirmed) }));
}
/** Observe the original owner's ACKs. Never replay a scene or probe on a timer. */
export function observeBootModeRuntimeReceipts(): () => void {
    let active = true;
    let performanceVersion = 0;
    let performanceProof: { signature: string; gameIdentity: string; context: ContinuousPerformanceApplicationContext; side: 'ac' | 'dc'; version: number; permit: StartupPower } | undefined;
    let performanceQueued = false, performanceDirty = false;
    const generation = getSettingsGeneration();
    let proofKey: { publication: number; value: InputApplicationProof } | undefined;
    let proof: InputApplicationProof | undefined, temporary: boolean | undefined,
        shortcutKey = '', queued = false, dirty = false;
    let proofPermit: ReturnType<typeof captureSharedPowerPublicationPermit> = null;
    let inputPowerKey: string | undefined, temporaryPowerKey: string | undefined;
    let inputPublication: number | undefined;
    let lastInputScope: readonly number[] | null = null;
    let pendingInput: { scope: [number, number, number]; publication: number; proof: InputApplicationProof | undefined } | undefined;
    const current = () => active && generation === getSettingsGeneration();
    const performanceGameIdentity = () => {
        const game = getPolicyGame();
        return game ? JSON.stringify([game.pid, game.processCreated, game.path.toLowerCase(), game.identityGeneration ?? 0]) : '';
    };
    const observePerformance = async (observed: NonNullable<typeof performanceProof>) => {
        const { signature, context, side, version, permit } = observed;
        // A game handoff can precede the next performance event. Keep the
        // original identity bound through the settings queue and final publication.
        const power = { wire: permit.wire, current: () => permit.current() && current() &&
            performanceProof === observed && version === performanceVersion && isGameStatusCurrent() &&
            performanceGameIdentity() === observed.gameIdentity };
        const accepts = (settings: UnifiedSettings): BootStartupResult | undefined => {
            if (!power.current()) return;
            const writeId = settings.extensions?.bootModesClaimWriteId;
            if (context.writeId === null ? writeId !== undefined : writeId !== context.writeId) return;
            const result = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, settings.input.startupObservedBoot);
            const mode = object(settings.extensions?.[MODULE_KEY]), row = result?.modules?.performance;
            if (!result || result.status === 'failed' || result.boot !== context.boot || result.mode !== context.mode ||
                result.sourceRevision !== context.sourceRevision || result.revision !== context.revision ||
                settings.extensions?.bootModesAppliedBoot !== result.boot || settings.extensions?.bootModesActiveBoot !== result.boot ||
                mode.schema !== 1 || mode.current !== result.mode || !Number.isSafeInteger(mode.revision) || mode.revision < result.revision ||
                !row?.requested || !['saved', 'waiting', 'requested', 'failed'].includes(row.state) ||
                !bootPerformanceIntentMatches(settings, row.requested)) return;
            const { schedule, frames } = bootPerformanceIntent(row.requested);
            if (schedule.suspended || !schedule.configured) return;
            const expected = performanceConsumptionSignature(['global', schedule.configured, schedule.enabled], performanceGameIdentity(),
                side, frames[side].fps, continuousControlsFromSchedule(schedule)[side], normalizeControlPowerSchemes(schedule.powerSchemes)[side]);
            return expected === signature ? result : undefined;
        };
        if (!power.current()) return;
        const settings = await readStartupSettings('开机性能回执', power);
        const before = accepts(settings);
        if (!before) return;
        let confirmed: BootStartupResult | undefined;
        const accepted = await updateSettingsForInputReceipt(inputApplicationRequest(settings.input), settings => {
            const result = accepts(settings);
            if (!result) return false;
            result.modules!.performance = { ...result.modules!.performance!, state: 'active', detail: '原性能 owner 已确认本次启动的全局配置应用' };
            result.pending = result.pending.filter(row => !row.startsWith('性能调度：'));
            if (!result.applied.includes(LABELS.performance)) result.applied.push(LABELS.performance);
            result.status = result.pending.length || result.skipped.length ? 'partial' : 'applied';
            settings.extensions = { ...settings.extensions, bootModesStartupResult: result };
            confirmed = result;
            return true;
        }, power.current, { origin: 'boot-mode', power });
        if (accepted && confirmed && power.current()) {
            performanceProof = undefined;
            syncStartupReceipt(confirmed, context);
        }
    };
    const enqueuePerformance = () => {
        if (!current() || !performanceProof) return;
        performanceDirty = true;
        if (performanceQueued) return;
        performanceQueued = true;
        void serialized(async () => {
            try {
                while (performanceDirty && current()) {
                    performanceDirty = false;
                    const observed = performanceProof;
                    if (observed) {
                        try { await observePerformance(observed); }
                        catch (error) {
                            if (!(error instanceof SettingsPowerSuperseded)) console.warn('性能开机回执保存未确认：', text(error));
                        }
                    }
                }
            } finally { performanceQueued = false; }
        });
    };
    const retirePerformanceProof = () => {
        ++performanceVersion;
        performanceProof = undefined;
        performanceDirty = false;
    };
    const claimReads = new Map<string, { version: number; context: ContinuousPerformanceApplicationContext }>();
    const olderRevision = (incoming: ContinuousPerformanceApplicationContext, pending: ContinuousPerformanceApplicationContext) =>
        incoming.revision < pending.revision || incoming.sourceRevision < pending.sourceRevision;
    const stopPerformance = onContinuousPerformanceApplied(async (signature, context, permit) => {
        if (!permit?.current()) return;
        if (!current() || (context && (context.generation !== generation ||
            context.writeId !== null && (typeof context.writeId !== 'string' || !context.writeId)))) return;
        try {
            const parsed = JSON.parse(signature);
            if (!Array.isArray(parsed) || !['ac', 'dc'].includes(parsed[2])) return;
            // A late receipt from a retired game cannot cancel the current write.
            if (!isGameStatusCurrent() || parsed[1] !== performanceGameIdentity()) return;
            const pending = performanceProof?.context;
            if (pending && context && (pending.boot !== context.boot || pending.writeId !== context.writeId)) {
                // Claim IDs are opaque. Only the persisted owner can settle a collision.
                const observedVersion = performanceVersion;
                const key = JSON.stringify([context.boot, context.writeId]);
                const reading = claimReads.get(key);
                if (reading?.version === observedVersion && olderRevision(context, reading.context)) return;
                const token = { version: observedVersion, context: { ...context } };
                claimReads.set(key, token);
                try {
                    const power = { wire: permit.wire, current: () => current() && permit.current() &&
                        performanceVersion === observedVersion && claimReads.get(key) === token &&
                        isGameStatusCurrent() && parsed[1] === performanceGameIdentity() };
                    const owner = bootStartupReceiptOwner(await readStartupSettings('开机性能回执归属', power));
                    if (!power.current() || !owner || owner.boot !== context.boot || owner.writeId !== context.writeId) return;
                } finally {
                    if (claimReads.get(key) === token) claimReads.delete(key);
                }
            }
            if (pending && context && pending.boot === context.boot && pending.writeId === context.writeId &&
                olderRevision(context, pending)) return;
            if (parsed[0]?.[0] === 'dedicated' && parsed[1]) {
                retirePerformanceProof();
                return;
            }
            // A live dedicated takeover can retire a proof without a startup claim,
            // but only a global receipt bound to a claim can confirm startup.
            if (!context || parsed[0]?.[0] !== 'global') return;
            const version = ++performanceVersion;
            performanceProof = { signature, gameIdentity: parsed[1], context: Object.freeze({ ...context }), side: parsed[2], version, permit };
        } catch { return; }
        enqueuePerformance();
    }, retirePerformanceProof);
    const eligible = () => current() && !!inputPowerKey && temporaryPowerKey === inputPowerKey &&
        sharedPowerOperationKey(getSharedPowerLifecycle()) === inputPowerKey && temporary === false;
    const acceptsInput = (settings: UnifiedSettings, observed: InputApplicationProof): BootStartupResult | undefined => {
        if (!eligible()) return;
        const result = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, settings.input.startupObservedBoot);
        const mode = object(settings.extensions?.[MODULE_KEY]);
        if (!result || result.status === 'failed' || result.boot !== observed.boot ||
            settings.extensions?.bootModesAppliedBoot !== result.boot || mode.schema !== 1 || mode.current !== result.mode ||
            !Number.isSafeInteger(mode.revision) || mode.revision < result.revision ||
            !sameInputApplication(inputApplicationRequest(settings.input), observed)) return;
        return result;
    };
    const observeInput = async () => {
        const observed = proof;
        if (!observed || !eligible()) return;
        const permit = proofPermit;
        if (!permit?.current() || permit.operationKey !== inputPowerKey) return;
        const power = { wire: permit.wire, current: () => permit.current() && eligible() && proof === observed };
        const settings = await readStartupSettings('开机输入回执', power);
        const claim = bootStartupReceiptOwner(settings), before = acceptsInput(settings, observed);
        if (!claim || !before || !power.current() || !inputModules.some(module => {
            const row = before.modules?.[module], request = readInputApplicationRequest(row?.requested?.inputApplication);
            const enabled = module === 'input' ? request?.target : request?.gyro;
            return request && sameInputApplication(request, observed) && inputModuleConfirmed(module, request, observed) &&
                !(row?.state === (enabled ? 'active' : 'disabled') && row.proof && sameInputApplication(request, row.proof));
        })) return;
        let confirmed: BootStartupResult | undefined;
        const accepted = await updateSettingsForInputReceipt({ revision: observed.inputRevision, hash: observed.inputConfigHash }, settings => {
            const result = acceptsInput(settings, observed);
            if (!result || proof !== observed || result.boot !== before.boot || result.mode !== before.mode ||
                result.sourceRevision !== before.sourceRevision || result.revision !== before.revision) return false;
            let changed = false;
            for (const module of inputModules) {
                const row = result.modules?.[module], request = readInputApplicationRequest(row?.requested?.inputApplication);
                if (!row || !request || !sameInputApplication(request, observed) || !inputModuleConfirmed(module, request, observed)) continue;
                const enabled = module === 'input' ? request.target : request.gyro;
                if (row.state === (enabled ? 'active' : 'disabled') && row.proof && sameInputApplication(request, row.proof)) continue;
                result.modules![module] = { ...row, state: enabled ? 'active' : 'disabled', proof: observed,
                    detail: enabled ? '原生已确认本次配置的本地输出；不代表游戏消费' : '原生已确认本次配置关闭' };
                result.pending = result.pending.filter(value => value !== inputProofPending(module));
                if (enabled && !result.applied.includes(inputProofLabel(module))) result.applied.push(inputProofLabel(module));
                changed = true;
            }
            if (!changed) return false;
            const input = settings.input;
            input.pendingConfigHash = observed.inputConfigHash;
            if (observed.inputState === 'active') {
                input.hostAcknowledgedRevision = observed.inputRevision; input.hostAcknowledgedConfigHash = observed.inputConfigHash;
                const request = inputApplicationRequest(input);
                if (inputModules.every(module => inputModuleConfirmed(module, request, observed))) {
                    input.appliedRevision = observed.inputRevision; input.appliedConfigHash = observed.inputConfigHash; input.applyStatus = 'active';
                } else input.applyStatus = 'host-acknowledged';
            } else if (observed.inputState === 'disabled') {
                input.hostAcknowledgedRevision = null; input.hostAcknowledgedConfigHash = null; input.applyStatus = 'safe-stop';
            }
            result.status = result.pending.length || result.skipped.length ? 'partial' : 'applied';
            settings.extensions = { ...settings.extensions, bootModesStartupResult: result };
            confirmed = result;
            return true;
        }, settings => {
            if (!eligible() || proof !== observed) return false;
            if (!settings) return true;
            const owner = bootStartupReceiptOwner(settings);
            return owner?.boot === claim.boot && owner.writeId === claim.writeId;
        }, { origin: 'boot-mode', power });
        if (accepted && confirmed && power.current()) syncStartupReceipt(confirmed, claim);
    };
    const enqueueInput = () => {
        if (!current()) return;
        dirty = true;
        if (queued) return;
        queued = true;
        void serialized(async () => {
            try {
                while (dirty && current()) {
                    dirty = false;
                    try { await observeInput(); }
                    catch (error) {
                        if (!(error instanceof SettingsPowerSuperseded)) console.warn('输入开机回执保存未确认：', text(error));
                    }
                }
            }
            finally { queued = false; }
        });
    };
    const setProof = (next: InputApplicationProof | undefined) => {
        const permit = next ? captureSharedPowerPublicationPermit() : null;
        if (next && permit) {
            const publication = permit.wire.powerPublicationRevision;
            const previous = proofKey;
            // The reader returns a fixed set of validated primitives. Keep a
            // separate copy because the settings write can retain the proof.
            if (previous?.publication === publication &&
                (Object.keys(next) as (keyof InputApplicationProof)[]).every(key => previous.value[key] === next[key])) return;
            proofKey = { publication, value: { ...next } };
        } else {
            if (!proofKey) return;
            proofKey = undefined;
        }
        proof = permit ? next : undefined; proofPermit = permit;
        enqueueInput();
    };
    const stopPower = onSharedPowerLifecycle(power => {
        if (!current()) return;
        const floor = [power.generation, power.suspendSerial ?? 0, power.observedNotificationSequence ?? 0];
        if (pendingInput && (floor.some((value, i) => value > pendingInput!.scope[i]) ||
            (power.known && power.phase === 'suspended' && floor.every((value, i) => value === pendingInput!.scope[i])))) {
            pendingInput = undefined;
        }
        const key = power.scopeReadbackPending ? undefined : sharedPowerOperationKey(power);
        const publication = key ? power.publicationRevision : undefined;
        if (key === inputPowerKey && publication === inputPublication) return;
        if (key !== inputPowerKey) shortcutKey = '';
        inputPowerKey = key;
        inputPublication = publication;
        proof = undefined; proofPermit = null; proofKey = undefined;
        const scope = key ? sharedPowerWriteScope(power) : null;
        if (scope) lastInputScope = scope;
        if (scope && pendingInput && publication !== undefined &&
            scope.every((value, i) => value === pendingInput!.scope[i]) && publication >= pendingInput.publication) {
            const observed = pendingInput;
            pendingInput = undefined;
            const live = getSharedPowerLifecycle();
            if (publication === observed.publication && !live?.publicationAdmissionReused &&
                live?.publicationRevision === publication && sharedPowerOperationKey(live) === key) setProof(observed.proof);
        }
    }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
    const stopShortcut = onInputShortcutRuntime(value => {
        if (!current()) return;
        const key = value ? JSON.stringify(value) : '';
        if (shortcutKey && key && shortcutKey !== key) setProof(undefined);
        if (key) shortcutKey = key;
        temporary = value?.active;
        temporaryPowerKey = value ? sharedPowerOperationKey(getSharedPowerLifecycle()) : undefined;
        enqueueInput();
    });
    const stopInput = on('gamepad.state', raw => {
        if (!current()) return;
        const receipt = object(raw);
        const wire = receipt.inputReceiptPowerScope;
        const publication = receipt.inputReceiptPowerPublicationRevision;
        if (typeof publication !== 'number' || !Number.isSafeInteger(publication) || publication < 0) return;
        if (!Array.isArray(wire) || wire.length !== 3 || wire.some((value, i) => !Number.isSafeInteger(value) || value < (i === 0 ? 1 : 0))) return;
        const scope: [number, number, number] = [wire[0], wire[1], wire[2]];
        const next = inputApplicationFromGamepad(raw);
        if (next?.inputState === 'active' && next.powerGeneration !== String(scope[0])) return;
        const power = getSharedPowerLifecycle();
        const live = sharedPowerWriteScope(power);
        const sameScope = live?.every((value, i) => value === scope[i]);
        if (sameScope && !power?.scopeReadbackPending && sharedPowerOperationKey(power) === inputPowerKey &&
            publication === power?.publicationRevision && publication === inputPublication) {
            if (!power.publicationAdmissionReused) setProof(next);
            return;
        }
        const newerPublication = sameScope && power?.publicationRevision !== undefined && publication > power.publicationRevision;
        if (power?.publicationRevision !== undefined && publication < power.publicationRevision) return;
        // The controller snapshot can precede the matching public Ready publication.
        const known = [power?.generation ?? 0, power?.suspendSerial ?? 0, power?.observedNotificationSequence ?? 0];
        if (scope.some((value, i) => value < known[i]) ||
            (!newerPublication && lastInputScope?.every((value, i) => value === scope[i]))) return;
        if (power?.known && power.phase === 'suspended' && scope.every((value, i) => value === known[i])) return;
        const previous = pendingInput;
        if (previous && (publication < previous.publication || scope.some((value, i) => value < previous.scope[i]))) return;
        pendingInput = {scope, publication, proof: next};
        if (previous?.publication === publication && scope.every((value, i) => value === previous.scope[i])) return;
        if (newerPublication) requestSharedPowerLifecycleReconcile('boot-input-receipt-publication');
        else requestSharedPowerLifecycleScopedReadback(scope);
    });
    // Decky can finish its handshake after the startup result is saved.
    // The notification only triggers a read: never replay setEnabled or
    // acknowledge a prior loader, a different boot claim, or a stale scope.
    let deckyVersion = 0;
    type DeckyState = Awaited<ReturnType<typeof deckySidebar.get>>;
    const connected = (state: DeckyState) => state?.enabled === true && state.phase === 'loader-started' &&
        state.powerReady === true && state.mirrorConnected === true && Number.isSafeInteger(state.pid) && state.pid > 0 &&
        Number.isSafeInteger(state.revision) && state.revision >= 0 &&
        Number.isSafeInteger(state.connectionRevision) && state.connectionRevision! > 0 &&
        (!state.recovery || state.recovery.phase === 'idle');
    let resumed: (ReceiptIdentity & { waiting: string }) | undefined;
    const observeDecky = (event?: DeckyState) => {
        const version = ++deckyVersion;
        const local = capturingStartupOwner ?? (startupReceipt && startupOwners.get(startupReceipt));
        const owner = local ?? resumed;
        if (!current() || !owner || (event && !connected(event)) || owner.generation !== generation ||
            (local?.activeBootMarked && startupReceipt?.modules?.steamDecky?.state !== 'waiting')) return;
        const permit = captureSharedPowerPublicationPermit();
        if (!permit) return;
        return serialized(async () => {
            const receipt = startupReceipt;
            if (local && (!receipt || startupOwners.get(receipt) !== local || !local.activeBootMarked ||
                receipt.modules?.steamDecky?.state !== 'waiting')) return;
            const waiting = local ? receipt?.modules?.steamDecky?.detail : resumed?.waiting;
            if (!waiting || (!local && (owner !== resumed || receipt))) return;
            const power = { wire: permit.wire, current: () => current() && version === deckyVersion &&
                receipt === startupReceipt && permit.current() };
            if (!power.current()) return;
            const matches = (settings: UnifiedSettings) => {
                if (!power.current() || !ownsQueuedReceipt(settings, owner)) return;
                if (!local && (getSettingsRecoveryState().source !== 'main' ||
                    object(settings.extensions.bootModes).activeSnapshot?.steamDecky?.enabled !== true)) return;
                const result = normalizeBootStartupResult(settings.extensions.bootModesStartupResult, owner.boot);
                const row = result?.modules?.steamDecky;
                if (result?.status !== 'partial' || result.error || result.mode !== owner.mode ||
                    result.sourceRevision !== owner.sourceRevision || result.revision !== owner.revision ||
                    row?.state !== 'waiting' || !row.detail || row.detail !== waiting ||
                    !result.pending.includes(row.detail)) return;
                return result;
            };
            const settings = await readStartupSettings('Decky 开机回执', power);
            if (!matches(settings)) return;
            const live = await deckySidebar.get();
            if (!power.current() || !connected(live) || (event && (live.pid !== event.pid ||
                live.revision !== event.revision || live.connectionRevision !== event.connectionRevision))) return;
            let confirmed: BootStartupResult | undefined;
            const accepted = await updateSettingsForInputReceipt(inputApplicationRequest(settings.input), draft => {
                const result = matches(draft);
                if (!result) return false;
                const row = result.modules!.steamDecky!;
                result.pending = result.pending.filter(value => value !== row.detail);
                result.modules!.steamDecky = { ...row, state: 'active', detail: 'Decky：启动后已确认连接' };
                if (!result.applied.includes(LABELS.steamDecky)) result.applied.push(LABELS.steamDecky);
                result.status = result.pending.length || result.skipped.length ? 'partial' : 'applied';
                draft.extensions = { ...draft.extensions, bootModesStartupResult: result };
                confirmed = result;
                return true;
            }, power.current, { origin: 'boot-mode', power });
            if (accepted && confirmed && power.current()) {
                resumed = undefined;
                syncStartupReceipt(confirmed, owner);
            }
        }).catch(error => {
            if (current() && version === deckyVersion && permit.current())
                console.warn('Decky 开机回执保存未确认：', text(error));
        });
    };
    const stopDecky = on<DeckyState>('deckySidebar.updated', event => {
        if (!event) { ++deckyVersion; return; }
        return observeDecky(event);
    });
    const resume = (settings: UnifiedSettings, boot: string) => {
        if (!current() || startupReceipt || getSettingsRecoveryState().source !== 'main') return;
        const claim = bootStartupReceiptOwner(settings);
        const result = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, boot);
        const row = result?.modules?.steamDecky;
        if (!claim?.writeId || claim.boot !== boot || result?.status !== 'partial' || result.error ||
            row?.state !== 'waiting' || !row.detail || !result.pending.includes(row.detail) ||
            object(settings.extensions.bootModes).activeSnapshot?.steamDecky?.enabled !== true) return;
        const identity = { boot, generation, writeId: claim.writeId, mode: result.mode,
            revision: result.revision, sourceRevision: result.sourceRevision, markers: startupMarkers(settings) };
        if (!ownsQueuedReceipt(settings, identity)) return;
        resumed = { ...identity, waiting: row.detail };
        void observeDecky();
    };
    resumeDeckyObservation = resume;
    const startupChanged = () => { enqueueInput(); enqueuePerformance(); };
    if (typeof window !== 'undefined') window.addEventListener('boot-mode:changed', startupChanged);
    const stop = onMonitorOutputApplied((preferences, ack, intent, receiptPower) => {
        const claim = intent?.startupReceiptOwner;
        if (!receiptPower?.current() || !current() || !claim || !ack.ok || ack.applied !== (preferences.enabled ? preferences.output : 'off')) return;
        const power = { wire: receiptPower.wire, current: () => current() && receiptPower.current() };
        const target = normalizeMonitorOutput(preferences);
        const accepts = (settings: UnifiedSettings): BootStartupResult | undefined => {
            const owner = bootStartupReceiptOwner(settings);
            if (!power.current() || !owner || owner.boot !== claim.boot || owner.writeId !== claim.writeId) return;
            const result = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, object(settings.input).startupObservedBoot);
            const mode = object(settings.extensions?.[MODULE_KEY]);
            const monitor = result?.modules?.monitor;
            if (!result || result.status === 'failed' || settings.extensions?.bootModesAppliedBoot !== result.boot ||
                mode.schema !== 1 || mode.current !== result.mode || !Number.isSafeInteger(mode.revision) || mode.revision < result.revision ||
                !monitor?.requested || !['waiting', 'requested', 'failed'].includes(monitor.state) ||
                !same(normalizeMonitorOutput(monitor.requested), target) ||
                !same(normalizeMonitorOutput(effectiveMonitorOutput(settings)), target)) return;
            return result;
        };
        return serialized(async () => {
            if (!power.current()) return;
            const settings = await readStartupSettings('开机监控回执', power);
            const before = accepts(settings);
            if (!before) return;
            let confirmed: BootStartupResult | undefined;
            const accepted = await updateSettingsForInputReceipt(inputApplicationRequest(settings.input), settings => {
                const result = accepts(settings);
                if (!result || result.boot !== before.boot || result.mode !== before.mode ||
                    result.sourceRevision !== before.sourceRevision || result.revision !== before.revision) return false;
                // A delayed ACK has the same snapshot semantics as an immediate
                // success, but cannot rewrite a newer draft or erase the prior
                // template evidence still needed to recover legacy HUD timing.
                const mode = object(settings.extensions[MODULE_KEY]);
                const snapshot = object(object(mode.activeSnapshot).monitor);
                if (claim.writeId && settings.extensions.bootModesActiveBoot === result.boot &&
                    mode.revision === result.revision && snapshot.preferences &&
                    !legacySwitchedHudTiming(settings.rtss.monitorOutput, mode))
                    snapshot.preferences = cloneBootValue(result.modules!.monitor!.requested);
                result.modules!.monitor = { ...result.modules!.monitor!, state: target.enabled ? 'active' : 'disabled',
                    detail: target.enabled ? '原监控 owner 已确认本次启动的目标输出' : '原监控 owner 已确认本次启动关闭输出' };
                result.pending = result.pending.filter(row => !row.startsWith('监控：'));
                if (!target.enabled) result.applied = result.applied.filter(label => label !== LABELS.monitor);
                else if (!result.applied.includes(LABELS.monitor)) result.applied.push(LABELS.monitor);
                result.status = result.pending.length || result.skipped.length ? 'partial' : 'applied';
                settings.extensions = { ...settings.extensions, bootModesStartupResult: result };
                confirmed = result;
                return true;
            }, power.current, { origin: 'boot-mode', power });
            if (!accepted || !confirmed || !power.current()) return;
            syncStartupReceipt(confirmed, claim);
        }).catch(error => { if (!(error instanceof SettingsPowerSuperseded)) console.warn('监控开机回执保存未确认：', text(error)); });
    });
    return () => {
        active = false; ++performanceVersion; performanceProof = undefined; performanceDirty = false; proof = undefined; pendingInput = undefined; dirty = false; stop(); stopInput(); stopShortcut(); stopPower(); stopPerformance(); stopDecky();
        if (resumeDeckyObservation === resume) resumeDeckyObservation = undefined;
        if (typeof window !== 'undefined') window.removeEventListener('boot-mode:changed', startupChanged);
    };
}
interface ReceiptWait { kind: 'mouse' | 'launch'; message: string; before: BootModeReceipt }

// A deferred mouse only owns its list entries. Launches may also update
// the add-ons they processed. Keep other windows' module ACKs intact.
function mergeQueuedReceipt(result: BootStartupResult, stored: BootStartupResult, wait: ReceiptWait) {
    const modules = cloneBootValue(stored.modules ?? {});
    if (wait.kind === 'launch') {
        for (const id of ['softwareLaunch', 'frameGeneration', 'audioOptimization'] as const) {
            const row = result.modules?.[id];
            if (row && (id === 'softwareLaunch' || !same(row, wait.before.modules?.[id]))) modules[id] = row;
        }
    }
    result.modules = modules;
    for (const key of ['applied', 'pending', 'skipped'] as const) {
        const rows = stored[key].filter(value => key !== 'pending' || (value !== wait.message &&
            !(wait.kind === 'mouse' && value.startsWith('原模拟鼠标：') &&
                wait.before.pending.includes(value) && !result.pending.includes(value))));
        for (const value of result[key])
            if (!wait.before[key].includes(value) && !rows.includes(value)) rows.push(value);
        result[key] = rows;
    }
}

function reconcileStartupResult(settings: UnifiedSettings, result: BootStartupResult, previous?: BootStartupResult) {
    const storedPerformance = previous?.modules?.performance, incomingPerformance = result.modules?.performance;
    if (previous?.sourceRevision === result.sourceRevision && previous.revision === result.revision && previous.mode === result.mode &&
        storedPerformance?.state === 'active' && storedPerformance.requested && incomingPerformance?.requested &&
        same(storedPerformance.requested, incomingPerformance.requested) && bootPerformanceIntentMatches(settings, storedPerformance.requested)) {
        result.modules!.performance = cloneBootValue(storedPerformance);
        result.pending = result.pending.filter(row => !row.startsWith('性能调度：'));
        if (!result.applied.includes(LABELS.performance)) result.applied.push(LABELS.performance);
    }
    // Another renderer may have consumed the monitor ACK while this owner
    // still awaited mouse/apps. A later publication cannot undo that proof.
    const monitor = previous?.modules?.monitor, incoming = result.modules?.monitor;
    if (previous?.sourceRevision === result.sourceRevision && previous.revision === result.revision && previous.mode === result.mode &&
        monitor?.requested && monitor.state === (normalizeMonitorOutput(monitor.requested).enabled ? 'active' : 'disabled') && incoming?.requested &&
        same(normalizeMonitorOutput(monitor.requested), normalizeMonitorOutput(incoming.requested)) &&
        same(normalizeMonitorOutput(monitor.requested), normalizeMonitorOutput(effectiveMonitorOutput(settings)))) {
        result.modules!.monitor = cloneBootValue(monitor);
        result.pending = result.pending.filter(row => !row.startsWith('监控：'));
        if (monitor.state === 'disabled') result.applied = result.applied.filter(label => label !== LABELS.monitor);
        else if (!result.applied.includes(LABELS.monitor)) result.applied.push(LABELS.monitor);
        if (result.status !== 'failed') result.status = result.pending.length || result.skipped.length ? 'partial' : 'applied';
    }
    const currentInput = inputApplicationRequest(settings.input);
    for (const module of inputModules) {
        const incoming = result.modules?.[module], stored = previous?.modules?.[module];
        const request = readInputApplicationRequest(incoming?.requested?.inputApplication);
        if (!incoming || !request) continue;
        if (incoming.proof && (incoming.proof.boot !== result.boot || !sameInputApplication(currentInput, incoming.proof) ||
            !sameInputApplication(request, incoming.proof) || !inputModuleConfirmed(module, request, incoming.proof))) {
            delete incoming.proof; incoming.state = 'saved'; incoming.detail = '配置已保存；等待本次修订的原生生效回执';
            if (!result.pending.includes(inputProofPending(module))) result.pending.push(inputProofPending(module));
            result.applied = result.applied.filter(label => label !== inputProofLabel(module));
        }
        if (previous?.sourceRevision === result.sourceRevision && previous.revision === result.revision && previous.mode === result.mode &&
            stored?.proof?.boot === result.boot && same(stored.requested, incoming.requested) &&
            sameInputApplication(currentInput, stored.proof) && sameInputApplication(request, stored.proof) &&
            inputModuleConfirmed(module, request, stored.proof) &&
            stored.state === ((module === 'input' ? request.target : request.gyro) ? 'active' : 'disabled')) {
            result.modules![module] = cloneBootValue(stored);
            result.pending = result.pending.filter(value => value !== inputProofPending(module));
            if (stored.state === 'active' && !result.applied.includes(inputProofLabel(module))) result.applied.push(inputProofLabel(module));
        }
    }
    if (result.status !== 'failed') result.status = result.pending.length || result.skipped.length ? 'partial' : 'applied';
    settings.extensions = { ...settings.extensions, bootModesStartupResult: cloneBootValue(result) };
}

async function rememberStartupResult(result: BootStartupResult, owner: StartupContext, power?: StartupPower, expectedWait?: ReceiptWait): Promise<boolean> {
    const current = () => getSettingsGeneration() === owner.generation && (!power || power.current());
    if (!current()) return false;
    const ownsResult = (settings: UnifiedSettings): boolean => {
        if (expectedWait?.kind === 'mouse') return !!queuedMouseResult(settings, owner);
        if (expectedWait) return !!queuedLaunchResult(settings, owner, expectedWait.message);
        if (settings.extensions?.bootModesAppliedBoot !== owner.boot || settings.input.startupObservedBoot !== owner.boot ||
            settings.extensions.bootModesClaimWriteId !== owner.writeId ||
            !equalSettingsDocuments(startupMarkers(settings), owner.markers)) return false;
        const active = object(settings.extensions?.[MODULE_KEY]);
        // A late v1 publisher cannot replace evidence owned by a newer format.
        if (active.schema !== 1 || object(settings.extensions?.bootModesStartupResult).schema > 1) return false;
        if (result.status !== 'failed' && active.current !== owner.mode) return false;
        const previous = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, owner.boot);
        return !previous || previous.sourceRevision < owner.sourceRevision || previous.sourceRevision === owner.sourceRevision && previous.revision <= result.revision;
    };
    const settings = await readStartupSettings('开机处理结果所属配置', power);
    assertSettingsGeneration(owner.generation);
    if (!current() || !ownsResult(settings)) return false;
    const encoded = JSON.stringify(result);
    if (owner.savedResult === encoded && !['waiting', 'requested', 'failed'].includes(result.modules?.monitor?.state ?? '') &&
        !['saved', 'waiting', 'requested', 'failed'].includes(result.modules?.performance?.state ?? '') &&
        !inputModules.some(module => ['saved', 'waiting', 'requested', 'failed'].includes(result.modules?.[module]?.state ?? ''))) {
        // A local memo cannot acknowledge a record another renderer replaced.
        return JSON.stringify(settings.extensions?.bootModesStartupResult) === encoded;
    }
    let accepted = false;
    const remember = (settings: UnifiedSettings): boolean => {
        assertSettingsGeneration(owner.generation);
        if (!ownsResult(settings)) return false;
        // A later startup operation (or independent newer result) owns its own
        // evidence; an old asynchronous completion cannot replace that record.
        const previous = normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, owner.boot);
        if (expectedWait && previous) mergeQueuedReceipt(result, previous, expectedWait);
        reconcileStartupResult(settings, result, previous);
        return true;
    };
    if (power || inputModules.some(module => readInputApplicationRequest(result.modules?.[module]?.requested?.inputApplication))) {
        const identity = inputApplicationRequest(settings.input);
        const commit = (mutate: typeof remember) => updateSettingsForInputReceipt(identity, mutate,
            current, power ? { origin: 'boot-mode', power } : undefined);
        if (!expectedWait || !power) accepted = await commit(remember);
        else {
            // The timer requires the persisted Steam -> delay transition. Retry
            // only the receipt, never dispatch, and only against the exact wait
            // we tried to replace. A lost reply may already have committed it.
            let prior: BootStartupResult | undefined;
            try {
                accepted = await commit(draft => {
                    const previous = draft.extensions.bootModesStartupResult;
                    if (!remember(draft)) return false;
                    prior = cloneBootValue(previous);
                    return true;
                });
            } catch (error) {
                if (!prior || error instanceof SettingsPowerSuperseded || !current()) throw error;
                let confirmed = false;
                accepted = await commit(draft => {
                    const stored = draft.extensions.bootModesStartupResult;
                    // A fresh scoped read can confirm a lost ACK for the panel
                    // without rewriting an already completed launch.
                    if (same(stored, result)) {
                        confirmed = ownsQueuedReceipt(draft, owner);
                        return false;
                    }
                    return same(stored, prior) && remember(draft);
                });
                if (confirmed && current()) accepted = true;
            }
        }
    } else await updateSettings(settings => { accepted = remember(settings); });
    if (power && !current()) return false;
    if (accepted) owner.savedResult = JSON.stringify(result);
    return accepted;
}
async function publishReceipt(receipt: BootModeReceipt, power?: StartupPower, expectedWait?: ReceiptWait): Promise<void> {
    if (power && !power.current()) return;
    const owner = startupOwners.get(receipt);
    if (owner) {
        const result: BootStartupResult = { schema: 1, boot: owner.boot, mode: owner.mode,
            sourceRevision: owner.sourceRevision, revision: owner.revision,
            status: receipt.pending.length || receipt.skipped.length ? 'partial' : 'applied',
            ...(receipt.modules ? { modules: cloneBootValue(receipt.modules) } : {}),
            applied: [...receipt.applied], skipped: [...receipt.skipped], pending: [...receipt.pending] };
        try {
            if (!await rememberStartupResult(result, owner, power, expectedWait) || (power && !power.current())) return;
            receipt.modules = cloneBootValue(result.modules);
            receipt.pending = [...result.pending]; receipt.applied = [...result.applied];
            receipt.skipped = [...result.skipped];
        }
        catch (error) {
            if (power && error instanceof SettingsPowerSuperseded) throw error;
            if (power && !power.current()) return;
            if (getSettingsGeneration() !== owner.generation) return;
            const message = '开机处理结果：保存未确认 · ' + text(error);
            if (!receipt.pending.includes(message)) receipt.pending.push(message);
            console.warn('开机处理结果保存未确认：', text(error));
        }
    }
    if ((!power || power.current()) && typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent('boot-mode:changed', { detail: cloneBootValue(receipt) }));
}
/** Startup restoration only. Immediate switching is deferred; see the preserved candidate record. */
export function applyBootMode(id: BootModeId, document: BootModeDocument, options: {
    startup?: boolean;
} = {}): Promise<{
    document: BootModeDocument;
    receipt: BootModeReceipt;
}> {
    if (options.startup !== true)
        return Promise.reject(Error('开机模式需重启后生效，不支持即时切换'));
    // A new startup restore cancels any older pending mouse handoff.
    cancelBootModeDeferredMouse();
    const mouseEpoch = deferredMouseEpoch;
    return serialized(() => applyBootModeInQueue(id, document, mouseEpoch));
}
async function applyBootModeInQueue(id: BootModeId, document: BootModeDocument, mouseEpoch: number, owner?: StartupContext, startupPending: string[] = [], startupSkipped: string[] = [], capture?: StartupCapture): Promise<{document: BootModeDocument; receipt: BootModeReceipt}> {
    const captureOwner = capture?.settings;
    const power = owner?.power;
    let powerRejected = false;
    const startupPowerCurrent = () => !powerRejected && (!power || power.current());
    const requireStartupPower = () => {
        if (!startupPowerCurrent()) throw new SettingsPowerSuperseded('开机场景的电源许可已失效');
    };
    cancelBootModeLaunches();
    document = normalizeBootGyroSnapshots(normalizeBootModeDocument(document, document.global));
    owner?.timing?.mark('apply:settings');
    // Both captures belong to the same verified selection. Taking a new
    // baseline between them would hide the first capture's performance delta.
    const generation = owner?.generation ?? getSettingsGeneration();
    const intermediate = await readOnce(loadConfirmedBootSettings, '开机模式设置');
    assertSettingsGeneration(generation);
    const beforeSettings = captureOwner ?? intermediate;
    const originalMode = object(beforeSettings.extensions?.[MODULE_KEY]);
    const matchesPerformanceEdit = (latest: UnifiedSettings) => {
        const candidate = object(latest.extensions?.[MODULE_KEY]);
        if (originalMode.schema !== 1 || originalMode.revision !== document.revision ||
            candidate.revision !== originalMode.revision + 1 || !Number.isSafeInteger(candidate.revision) ||
            !candidate.global?.performance || equalSettingsDocuments(candidate.global.performance, originalMode.global?.performance) ||
            equalSettingsDocuments(initialPerformanceSource(latest), initialPerformanceSource(beforeSettings))) return false;
        // Reconstruct the ordinary writer's exact leaf delta. Preset-only edits
        // and inconsistent live values cannot establish this ownership.
        // Match performancePreferenceSnapshot even before the first edit of
        // a named tier. The writer compares derived controls on both sides;
        // treating the newly materialized schedule.controls as a whole edit
        // would incorrectly claim every unedited value from the live scene.
        const comparison = (settings: UnifiedSettings): BootConfig => {
            const value = savedOverviewSnapshot(settings).performance;
            return { ...value, schedule: { ...object(value.schedule), controls: value.controls } };
        };
        const previous = comparison(beforeSettings), next = comparison(latest);
        // A fresh schedule has no saved banks. The ordinary editor starts
        // from device defaults, not from synthesized legacy tier profiles.
        // Both mirrors must describe that same pre-edit pair.
        if (object(previous.schedule).templateDefaults === true && latest.performanceSchedule.controls !== undefined) {
            const template = cachedPerformanceTemplate();
            const initialWatts = cachedInitialTdpWatts();
            const controls = normalizeBootConfig({ version: 1, ac: defaultContinuousBank('ac', template, initialWatts), dc: defaultContinuousBank('dc', template, initialWatts) });
            const stored = object(latest.performanceSchedule.controls);
            if (!stored.ac || !stored.dc || (!equalSettingsDocuments(controls.ac, stored.ac) &&
                !equalSettingsDocuments(controls.dc, stored.dc))) return false;
            previous.controls = controls;
            previous.schedule = { ...object(previous.schedule), controls };
            // The editor compares before repository normalization clears
            // template provenance. That cleanup is not a preset deletion.
            next.schedule = { ...object(next.schedule), templateDefaults: true };
        }
        // The first FPS edit materializes both template banks. Compare against
        // the writer's effective pair, not the portable placeholders on disk.
        // Do not probe hardware or yield between this read and the owner check.
        if (beforeSettings.rtss.templateDefaults === true && latest.rtss.templateDefaults === false &&
            beforeSettings.rtss.frameRates?.ac && beforeSettings.rtss.frameRates?.dc) {
            if (!latest.rtss.frameRates?.ac || !latest.rtss.frameRates?.dc) return false;
            const template = normalizeBootConfig(templateFrameRatePair(cachedPerformanceTemplate()));
            const frames = object(next.frames);
            if (!equalSettingsDocuments(template.ac, frames.ac) &&
                !equalSettingsDocuments(template.dc, frames.dc)) return false;
            previous.frames = template;
        }
        // A dropdown or a CPU repair can explicitly confirm a value already
        // displayed in the scene. Require the entire transaction to match.
        const matches = (tdpChoice?: 'ac' | 'dc', cpuTarget?: 'ac' | 'dc') => {
            const projected = { extensions: { bootModes: originalMode } };
            return rememberOrdinaryPerformancePreferences(projected, previous, next, {tdpChoice, cpuTarget}) &&
                equalSettingsDocuments(projected.extensions.bootModes, candidate);
        };
        if (matches()) return true;
        for (const side of ['ac', 'dc'] as const) {
            const prior = object(object(previous.controls)[side]), bank = object(object(next.controls)[side]);
            const paired = bank.tdp === bank.tdpCeiling && (prior.tdp !== bank.tdp ||
                prior.tdpCeiling !== bank.tdpCeiling || prior.tdpValid === false);
            if (paired && matches(side)) return true;
            if (prior.cpuValid === false && bank.cpuValid !== false &&
                (matches(undefined, side) || paired && matches(side, side))) return true;
        }
        return false;
    };
    if (captureOwner && !equalSettingsDocuments(originalMode, intermediate.extensions?.[MODULE_KEY]) &&
        !matchesPerformanceEdit(intermediate)) throw Error('开机模式已变化，请重新读取');
    Object.assign(document.global.input, savedMousePreference(beforeSettings.gamepad));
    delete document.global.input.desktopMousePreset;
    // Machine capability is local to this read. Never persist it in a portable preset.
    let deckMouseOff = false;
    let observedDecky: Awaited<ReturnType<typeof deckySidebar.get>> | undefined;
    let before: BootModeSnapshot;
    capturingStartupOwner = owner;
    try {
        before = await captureBootModeSnapshot(undefined, owner?.timing ? stage => owner.timing!.mark('apply-capture:' + stage) : undefined, {
            onDeckyRead(state) { observedDecky = state; },
            onMouseRead(state) { deckMouseOff = physicalDeckMouseOff(state); },
        });
    } finally { capturingStartupOwner = undefined; }
    const next = previewBootMode(document, id, before);
    // A previous process can exit after native input startup but before the
    // renderer claims this boot. Finish other modules without replaying input
    // or overwriting a controller the user has already selected in this process.
    const keepRuntimeInput = !!owner && object(beforeSettings.input).startupRuntimeOff === true;
    if (keepRuntimeInput) {
        next.input = cloneBootValue(before.input);
        next.gyro = cloneBootValue(before.gyro);
    }
    // Apply hardware constraints to this launch only. Keep each bank portable.
    const physicalDeck = readVirtualTargetPolicy(getLastGamepadState())?.steamDeckSelfOutputBlocked === true;
    const restrictions: string[] = [];
    if (physicalDeck && next.input.persona === 'steamdeck') {
        next.input.persona = 'disabled';
        next.input.mouse = null;
        restrictions.push('真实 Steam Deck 已跳过同型号虚拟输出');
    }
    const motion = object(next.gyro.motion);
    const steamMotion = (motion.activePreset ?? motion.preset) === 'steam';
    const noPad = next.input.persona === 'disabled';
    if (motion.enabled === true && (noPad || steamMotion && next.input.persona === 'elite')) {
        // Steam reads the onboard sensor directly. Never claim a virtual sensor on a disabled output.
        next.gyro.motion = { ...motion, enabled: false, outputMode: 'disabled' };
        if (!(physicalDeck && noPad && steamMotion))
            restrictions.push(steamMotion ? 'Steam 体感需要支持体感的手柄' : '虚拟手柄未开启，已跳过体感映射');
    }
    if (noPad && physicalDeck) next.input.mouse = null;
    if (restrictions.length || noPad) {
        next.input.outputTarget = { ...object(next.input.outputTarget), persona: next.input.persona,
            buttonMappingEnabled: !noPad, gyroEnabled: object(next.gyro.motion).enabled === true };
    }
    // Classify the same effective rate the dispatch loop compares. If the
    // inherited rate already matches, no later write will settle a waiting row.
    if (next.display.hz === 'native')
        next.display.hz = document.global.display.hz ?? before.display.hz;
    const receipt: BootModeReceipt = { mode: id, applied: [], skipped: [...startupSkipped,...restrictions], pending: [...startupPending],
        modules: Object.fromEntries(BOOT_MODE_MODULES.map(module => [module, same(before[module], next[module]) ? { state: 'unchanged' as const } : { state: 'waiting' as const, detail: '尚未处理本次启动配置' }])) };
    if (owner) { startupOwners.set(receipt, owner); startupReceipt = receipt; }
    const current = readStoredBootMode(beforeSettings, document.global);
    if (current.revision !== document.revision)
        throw Error('开机模式已变化，请重新读取');
    const unresolved = new Set(unresolvedBootModeModules(document, id, before));
    // Block this launch only; leave the timing and application list editable.
    const invalidDelay = !unresolved.has('softwareLaunch') && next.softwareLaunch.timing !== 'manual' &&
        bootLaunchDelay(next.softwareLaunch.delay) === null;
    if (invalidDelay) unresolved.add('softwareLaunch');
    // These legacy banks no longer drive startup. Settings owns charging and
    // the native shared switch supplies the actual Lossless Scaling receipt.
    unresolved.delete('charge');
    if (owner) unresolved.delete('frameGeneration');
    // readMonitorOutputPreferences reads disk, not a display ACK. A previous
    // unconfirmed save needs output only, not a second preference write.
    const retryMonitor = !unresolved.has('monitor') && same(before.monitor, next.monitor) &&
        (owner ? !!owner.pendingMonitor && same(normalizeMonitorOutput(owner.pendingMonitor), normalizeMonitorOutput(next.monitor.preferences))
            : !same(current.activeSnapshot.monitor, next.monitor));
    if (retryMonitor) recordModule(receipt, 'monitor', 'waiting', '监控输出待重新确认', next.monitor.preferences as BootModuleReceipt['requested']);
    const markUnresolved = (module: BootModeModule) => {
        const label = LABELS[module];
        const message = module === 'softwareLaunch' && invalidDelay ? '通用启动延迟无效，请重新设置 0–30 秒；本次未自动启动应用。'
            : module === 'softwareLaunch' ? '请在通用启动项中选择启动时机，确认前不会自动启动应用。'
            : module === 'audioOptimization' ? '请在通用启动项中确认是否启动 FxSound。'
            : module === 'frameGeneration' ? '小黄鸭启动状态待开机时从通用启动项确认。'
            : label + '：旧配置缺少全局数据，请在全局中确认；未指定字段保持当前值';
        if (!receipt.pending.includes(message)) receipt.pending.push(message);
        receipt.applied = receipt.applied.filter(value => value !== label);
        if (receipt.modules?.[module]?.state !== 'failed') recordModule(receipt, module, 'waiting', message);
    };
    unresolved.forEach(markUnresolved);
    const inputClaim = (settings: UnifiedSettings) =>
        [settings.extensions?.bootModes, settings.extensions?.bootModesAppliedBoot, settings.extensions?.bootModesActiveBoot,
            settings.extensions?.bootModesStartupResult, settings.input.startupObservedBoot, settings.extensions?.bootModesClaimWriteId,
            ...startupMarkers(settings)];
    const claimedInputOwner = inputClaim(beforeSettings);
    if (owner && (claimedInputOwner[5] !== owner.writeId || !equalSettingsDocuments(claimedInputOwner.slice(6), owner.markers)))
        throw Error('开机预设领取归属已变化');
    let inputOwnerLost = false;
    let inputStage = 'initial', inputOwnerDiagnostic = '';
    let verifiedOwnerSettings = beforeSettings;
    const ownerError = (message: string) => Error(message + (inputOwnerDiagnostic ? ' · ' + inputOwnerDiagnostic : ''));
    const isCurrent = (settings?: UnifiedSettings, allowPublishedMarker = false) => {
        const actualGeneration = getSettingsGeneration();
        const actual = settings ? inputClaim(settings) : undefined;
        if (actual && allowPublishedMarker && owner && actual[2] === owner.boot) actual[2] = claimedInputOwner[2];
        const matches = !settings || equalSettingsDocuments(actual, claimedInputOwner) &&
            settings.input.revision === inputRevision && computeInputConfigHash(settings.input) === inputHash;
        if (!inputOwnerLost && (!matches || actualGeneration !== generation)) {
            inputOwnerLost = true;
            // Capture the first failed comparison from this existing read only.
            // No fresh probe, retry, raw settings payload or owner relaxation.
            try {
                const names = ['mode', 'appliedBoot', 'activeBoot', 'startupResult', 'observedBoot', 'claimWriteId', ...startupMarkerKeys];
                const expectedMode = object(claimedInputOwner[0]), actualMode = object(actual?.[0]);
                const fields = actual ? names.filter((_, index) => !equalSettingsDocuments(actual[index], claimedInputOwner[index])) : [];
                if (settings && settings.input.revision !== inputRevision) fields.push('inputRevision');
                if (settings && computeInputConfigHash(settings.input) !== inputHash) fields.push('inputHash');
                if (actualGeneration !== generation) fields.push('generation');
                const modeParts = ['schema', 'revision', 'current', 'boot', 'bootEnabled', 'preparation', 'global', 'scenes', 'presets', 'activeSnapshot']
                    .filter(key => !equalSettingsDocuments(expectedMode[key], actualMode[key]));
                inputOwnerDiagnostic = 'boot-owner-diff:' + JSON.stringify({ stage: inputStage, fields,
                    modeParts: fields.includes('mode') ? modeParts : [],
                    globalModules: fields.includes('mode') ? BOOT_MODE_MODULES.filter(module => !equalSettingsDocuments(object(expectedMode.global)[module], object(actualMode.global)[module])) : [],
                    modeRevision: [expectedMode.revision ?? null, actualMode.revision ?? null],
                    inputRevision: [inputRevision, settings?.input.revision ?? null], generation: [generation, actualGeneration] });
            } catch { /* Diagnostics cannot change the original rejection. */ }
        }
        return !inputOwnerLost && actualGeneration === generation;
    };
    // A performance edit can finish while the hardware snapshot is pending.
    // Adopt it only on the very first pre-write read. Every later check,
    // including the transaction and rollback, still compares the whole owner.
    let firstInputRead = true;
    let rollbackMode = beforeSettings.extensions?.[MODULE_KEY];
    const refreshCapturedPerformance = (latest: UnifiedSettings) => {
        if (!owner || owner.committed || owner.generation !== getSettingsGeneration() ||
            owner.sourceRevision !== document.revision || !startupPowerCurrent() ||
            latest.input.revision !== inputRevision || computeInputConfigHash(latest.input) !== inputHash ||
            !same(savedMousePreference(latest.gamepad), savedMousePreference(beforeSettings.gamepad))) return;
        const candidate = object(latest.extensions?.[MODULE_KEY]);
        if (!matchesPerformanceEdit(latest) ||
            !equalSettingsDocuments(inputClaim(latest).slice(1), claimedInputOwner.slice(1))) return;
        const updated = readStoredBootMode(latest, document.global);
        if (startupBootMode(updated) !== id || updated.revision !== candidate.revision ||
            unresolvedBootModeModules(updated, id, before).includes('performance') || unresolved.has('performance')) return;
        const performance = previewBootMode(updated, id, before).performance;
        const revision = nextBootRevision(updated.revision);
        document.revision = updated.revision;
        document.global.performance = cloneBootValue(updated.global.performance);
        saved.global.performance = cloneBootValue(updated.global.performance);
        saved.revision = revision;
        next.performance = performance;
        claimedInputOwner[0] = rollbackMode = cloneBootValue(candidate);
    };
    const currentInputOwner: MouseOwnerCheck = async settings => {
        if (!startupPowerCurrent() || !isCurrent()) return false;
        try {
            const current = settings ?? await readOnce(loadConfirmedBootSettings, '开机输入所属配置');
            assertBootSettingsReady();
            if (firstInputRead) {
                firstInputRead = false;
                if (!settings && inputStage.endsWith(':before')) refreshCapturedPerformance(current);
            }
            if (!startupPowerCurrent() || !isCurrent(current)) return false;
            if (!same(savedMousePreference(current.gamepad), savedMousePreference(beforeSettings.gamepad))) return false;
            verifiedOwnerSettings = current;
            return true;
        } catch (error) { inputOwnerLost = true; throw error; }
    };
    currentInputOwner.bootContext = () => mouseBootContext(verifiedOwnerSettings);
    currentInputOwner.dispatchCurrent = () => startupPowerCurrent() && isCurrent();
    currentInputOwner.mousePower = power;
    const softwareSettingsCurrent = (settings?: UnifiedSettings, allowPublishedMarker = false) => {
        if (!isCurrent()) return false;
        if (!settings) return true;
        // Same-request ACKs may advance while the original startup is awaiting
        // completion; retain its exact mode, input and Windows boot ownership.
        const result = owner && normalizeBootStartupResult(settings.extensions?.bootModesStartupResult, owner.boot);
        if (owner && result && result.mode === owner.mode && result.sourceRevision === owner.sourceRevision && result.revision === owner.revision) {
            // A monitor ACK may commit while an app is waiting for Steam or
            // its timer. Admit only the exact snapshot delta we requested;
            // isCurrent still compares the entire mode, input and claim.
            const monitor = result.modules?.monitor;
            const requested = receipt.modules?.monitor?.requested;
            if (owner.activeBootMarked && requested && monitor?.requested &&
                monitor.state === (normalizeMonitorOutput(requested).enabled ? 'active' : 'disabled') &&
                equalSettingsDocuments(requested, monitor.requested) &&
                equalSettingsDocuments(object(settings.extensions[MODULE_KEY]).activeSnapshot?.monitor?.preferences, requested) &&
                same(normalizeMonitorOutput(effectiveMonitorOutput(settings)), normalizeMonitorOutput(requested))) {
                const expected = object(claimedInputOwner[0]);
                if (expected.activeSnapshot?.monitor?.preferences)
                    expected.activeSnapshot.monitor.preferences = cloneBootValue(requested);
            }
            claimedInputOwner[3] = cloneBootValue(settings.extensions?.bootModesStartupResult);
        }
        if (owner?.activeBootMarked) claimedInputOwner[2] = owner.boot;
        return isCurrent(settings, allowPublishedMarker);
    };
    const currentSoftwareOwner: MouseOwnerCheck = async () => {
        if (!startupPowerCurrent() || !isCurrent()) return false;
        try {
            const settings = await readOnce(loadConfirmedBootSettings, '开机软件所属配置');
            if (!startupPowerCurrent() || !softwareSettingsCurrent(settings)) return false;
            return await currentInputOwner(settings) && startupPowerCurrent();
        } catch (error) { inputOwnerLost = true; throw error; }
    };
    currentSoftwareOwner.bootContext = currentInputOwner.bootContext;
    currentSoftwareOwner.dispatchCurrent = () => startupPowerCurrent() && isCurrent();
    const requireInputOwner = async () => {
        requireStartupPower();
        if (!await currentInputOwner()) throw ownerError('开机输入所属模式已变化，旧操作已停止');
        requireStartupPower();
    };
    // Native-only metadata is not input intent. No dedicated game profile is written here.
    const inputChanged = !keepRuntimeInput && !same(inputPatch(before, beforeSettings, false), inputPatch(next, beforeSettings, true));
    const beforeMouse = bootMouseIntent(before.input), nextMouse = bootMouseIntent(next.input);
    const mouseRequested = !keepRuntimeInput && !(physicalDeck && noPad) && (before.input.persona !== next.input.persona || (next.input.mouse != null &&
        (nextMouse ? beforeMouse?.policy !== nextMouse.policy || !!nextMouse.backend && beforeMouse.backend !== nextMouse.backend ||
            (before.input.desktopMousePreset ?? null) !== (nextMouse.backend === 'ymcc' ? next.input.desktopMousePreset ?? null : null)
            : before.input.mouse !== next.input.mouse)));
    const skipDeckMouse = mouseRequested && deckMouseOff && skipsDeckMouse(next.input);
    if (skipDeckMouse) receipt.skipped.push(DECK_MOUSE_SKIPPED);
    const mouseChanged = mouseRequested && !skipDeckMouse;
    const steps: BootApplyStep[] = [];
    let inputRevision = beforeSettings.input.revision;
    let inputHash = computeInputConfigHash(beforeSettings.input);
    recordInputRequest(receipt, beforeSettings.input, unresolved);
    let deferMouse = false, awaitingPolicy = false;
    if (mouseChanged)
        steps.push({ id: 'mouse-stop', apply: async () => {
                try {
                    await stopMouse(currentInputOwner);
                }
                catch (error) {
                    if (!(error instanceof BootMouseUnavailable))
                        throw error;
                    receipt.pending.push('原模拟鼠标：' + text(error));
                }
            }, rollback: () => restoreMouse(before.input, currentInputOwner) });
    if (inputChanged)
        steps.push({ id: 'global-input', apply: async () => {
                const savedInput = await writeBaseInput(next, inputRevision, isCurrent, power);
                inputRevision = savedInput.revision;
                inputHash = computeInputConfigHash(savedInput);
                recordInputRequest(receipt, savedInput, unresolved);
            }, rollback: async () => {
                const result = await compareAndSwapInputSettings(inputRevision, { outputTarget: beforeSettings.input.outputTarget, ownership: bootInputOwnership(beforeSettings.input.ownership), gyroMotion: beforeSettings.input.gyroMotion, bootModeShortcuts: null }, isCurrent, { origin: 'boot-mode', powerPublication: power });
                if (result.ok === false)
                    throw Error('旧输入配置恢复遇到新版本：' + result.reason);
                inputRevision = result.value.revision;
                inputHash = computeInputConfigHash(result.value);
            } });
    if (mouseChanged && next.input.mouse != null)
        steps.push({ id: 'mouse-start', apply: async () => {
                try {
                    await applyMouse(next.input, currentInputOwner);
                    receipt.applied.push('模拟鼠标');
                }
                catch (error) {
                    if (!(error instanceof BootMouseUnavailable))
                        throw error;
                    if (next.input.persona === 'steamdeck')
                        receipt.pending.push('模拟鼠标：由 Steam 管理，桌面鼠标布局状态未确认');
                    else {
                        deferMouse = true;
                        awaitingPolicy = error instanceof BootMousePending;
                        receipt.pending.push(MOUSE_WAITING);
                    }
                }
            }, rollback: () => stopMouse(currentInputOwner) });
    else if (mouseChanged)
        receipt.pending.push('模拟鼠标：目标配置未知，已关闭旧模拟鼠标');
    const saved = cloneBootValue(document);
    saved.current = id;
    saved.revision = nextBootRevision(saved.revision);
    saved.activeSnapshot = cloneBootValue(before);
    if (retryMonitor) saved.activeSnapshot.monitor = cloneBootValue(current.activeSnapshot.monitor);
    for (const module of ['input', 'gyro'] as const)
        saved.activeSnapshot[module] = cloneBootValue(next[module]);
    if (skipDeckMouse || (physicalDeck && noPad && !keepRuntimeInput))
        retireSkippedDeckMouse(saved.activeSnapshot.input);
    // The preview can inherit "scene" from the live reference. Never publish
    // that fallback as an active launch grant before the user confirms timing.
    saved.activeSnapshot.softwareLaunch = unresolved.has('softwareLaunch')
        ? { timing: null, paths: [] } : cloneBootValue(next.softwareLaunch);
    steps.push({ id: 'save-current-mode', apply: async () => {
        const committed = await updateSettingsForInputReceipt({ revision: inputRevision, hash: inputHash }, settings => {
            if (!isCurrent(settings)) throw ownerError('开机输入所属模式已变化，未保存旧模式');
            const latest = readStoredBootMode(settings, document.global);
            if (latest.revision !== document.revision)
                throw Error('模式切换期间配置已变化');
            if (deferMouse)
                saved.activeSnapshot.input.mouse = null;
            settings.extensions = { ...settings.extensions, [MODULE_KEY]: saved };
            return true;
        }, isCurrent, { origin: 'boot-mode', power });
        if (!committed) throw ownerError('开机输入所属配置已变化，未提交旧模式');
        claimedInputOwner[0] = cloneBootValue(saved);
        }, rollback: async () => {
            const restored = await updateSettingsForInputReceipt({ revision: inputRevision, hash: inputHash }, settings => {
                if (!isCurrent(settings)) throw ownerError('开机输入所属模式已变化，未恢复旧模式');
                const latest = readStoredBootMode(settings, document.global);
                if (latest.revision !== saved.revision || latest.current !== id)
                    return false;
                settings.extensions = { ...settings.extensions, [MODULE_KEY]: rollbackMode };
                return true;
            }, isCurrent, { origin: 'boot-mode', power });
            if (restored) claimedInputOwner[0] = rollbackMode;
        } });
    owner?.timing?.mark('apply:input-mode');
    const runInputStep = async (id: string, run: () => Promise<void>) => {
        try {
            inputStage = id + ':before'; await requireInputOwner();
            inputStage = id + ':write'; await run();
            inputStage = id + ':after'; await requireInputOwner();
        } catch (error) {
            if (error instanceof SettingsPowerSuperseded) powerRejected = true;
            throw error;
        }
    };
    try {
        await executeBootModeSteps(steps.map(step => ({ id: step.id,
            apply: () => runInputStep(step.id, step.apply),
            rollback: () => runInputStep(step.id + ':rollback', step.rollback),
        })), () => startupPowerCurrent() && isCurrent());
    } catch (error) {
        requireStartupPower();
        throw error;
    }
    if (owner) { owner.revision = saved.revision; owner.committed = true; }
    // Commit input/mouse and selected mode first. Optional hardware/software failures have explicit
    // receipts and cannot cause a later input error to replay an old hardware snapshot.
    for (const module of BOOT_MODE_MODULES) {
        // Saved CPU/TDP values are not proof that the original runtime owner
        // restored them in this Windows boot (notably a manual global bank).
        if (module === 'charge') {
            // Charging is now controlled solely from Settings, including for pre-v2 scenes.
            recordModule(receipt, module, 'unchanged');
            continue;
        }
        if (module === 'output' && next.output.volume == null ||
            module === 'wireless' && next.wireless.wifi == null && next.wireless.bluetooth == null) continue;
        if (module === 'steamDecky' && !unresolved.has(module) && next.steamDecky.enabled === true &&
            observedDecky?.enabled === true && same(before.steamDecky, next.steamDecky)) {
            recordDeckyIssue(receipt, observedDecky);
            continue;
        }
        const activatePerformance = !!owner && module === 'performance' && !unresolved.has(module);
        if (['input', 'gyro', 'softwareLaunch', 'audioOptimization', 'frameGeneration'].includes(module) ||
            same(before[module], next[module]) && !activatePerformance && !(module === 'monitor' && retryMonitor) &&
            !(owner && (module === 'output' || module === 'wireless')))
            continue;
        requireStartupPower();
        assertSettingsGeneration(generation);
        owner?.timing?.mark('module:' + module + ':read');
        const latestSettings = await readOnce(loadConfirmedBootSettings, '开机模式设置');
        requireStartupPower();
        const latest = readStoredBootMode(latestSettings, document.global);
        if (latest.revision !== saved.revision || latest.current !== id) {
            inputStage = 'module:' + module + ':read';
            isCurrent(latestSettings); // Describe this already rejected read; do not change the gate.
            throw ownerError('当前模式已被其他窗口切换，后续操作已停止');
        }
        owner?.timing?.mark('module:' + module + ':apply');
        const pendingCount = receipt.pending.length, skippedCount = receipt.skipped.length;
        try {
            // Only an independent scheduling choice can activate scheduling.
            const preservePerformanceState = module === 'performance' && (unresolved.has(module) ||
                id === 'global' || !hasBootScheduleSettings(document.scenes[id].overrides.performance));
            await applyRuntimeModule(module, next[module], before[module], receipt, currentSoftwareOwner, preservePerformanceState,
                module === 'performance' ? missingBootFrameSides(document, id) : undefined,
                // Retain confirmed fields even when connection or sibling work is pending.
                module === 'display' || module === 'wireless' || module === 'steamDecky'
                    ? saved.activeSnapshot[module] : undefined);
            // The display snapshot already holds the observed mode and confirmed
            // changes. 'native' and null are instructions to keep those values.
            if (module !== 'display' && receipt.pending.length === pendingCount && receipt.skipped.length === skippedCount && receipt.modules?.[module]?.state !== 'unchanged')
                saved.activeSnapshot[module] = cloneBootValue(next[module]);
        }
        catch (error) {
            receipt.pending.push(LABELS[module] + '：' + text(error));
            recordModule(receipt, module, 'failed', text(error), receipt.modules?.[module]?.requested);
        }
        // A successful partial patch cannot confirm the entire legacy module,
        // even when a later step fails before the final receipt is published.
        if (unresolved.has(module)) markUnresolved(module);
    }
    owner?.timing?.mark('apply:snapshot');
    requireStartupPower();
    const snapshotCommitted = await updateSettingsForInputReceipt({ revision: inputRevision, hash: inputHash }, settings => {
        if (!isCurrent(settings)) throw ownerError('当前输入所属模式已变化，未保存旧快照');
        const latest = readStoredBootMode(settings, document.global);
        if (latest.revision !== saved.revision || latest.current !== id)
            throw Error('当前模式已变化');
        settings.extensions = { ...settings.extensions, [MODULE_KEY]: saved };
        return true;
    }, isCurrent, { origin: 'boot-mode', power });
    requireStartupPower();
    if (!snapshotCommitted) throw ownerError('当前输入所属配置已变化，未提交旧快照');
    claimedInputOwner[0] = cloneBootValue(saved);
    cancelBootModeLaunches();
    assertSettingsGeneration(generation);
    const manual = next.softwareLaunch.timing === 'manual';
    const audio = !unresolved.has('audioOptimization') && next.audioOptimization.enabled === true;
    const plan = cloneBootValue(next);
    let linked: Awaited<ReturnType<typeof commonStartupRows>>['rows'] = [];
    let unavailable: string | undefined;
    let commonSkip: string | undefined;
    // A scene override never authorizes startup. Only the Windows boot
    // claim can consume the shared native switches, including the Y menu.
    recordModule(receipt, 'frameGeneration', 'disabled');
    if (owner) {
        requireStartupPower();
        try {
            if (!capture?.linked) throw Error('本次开机未取得启动清单');
            const captured = await capture.linked;
            if ('error' in captured) throw captured.error;
            const common = captured.common;
            const firstSkip = receipt.skipped.length;
            if (common.unreadable) receipt.skipped.push('通用开机启动：' + common.unreadable + ' 个自选启动文件无法读取，已保留原文件');
            const reserved = new Set(common.rows.map(row => startupCollisionKey(row.exe)));
            if (Array.isArray(plan.softwareLaunch.paths))
                plan.softwareLaunch.paths = plan.softwareLaunch.paths.filter(path => !reserved.has(startupCollisionKey(String(path))));
            if (common.duplicates.size) receipt.skipped.push('通用开机启动：已跳过 ' + common.duplicates.size + ' 个重复路径，请移除多余的自选启动项');
            if (common.conflictingPaths.size) receipt.skipped.push('通用开机启动：自选项与内置项编号冲突，已跳过冲突项并保留原文件');
            for (const row of common.rows) {
                const key = startupCollisionKey(row.exe);
                if (common.conflictingPaths.has(key) || common.duplicates.has(key)) continue;
                if (!row.token) receipt.skipped.push('开机启动项配置异常，已跳过：' + row.id);
                else if (row.enabled) linked.push(row);
                if (row.id === 'steamscale') recordModule(receipt,'frameGeneration',
                    !row.token ? 'skipped' : !row.enabled ? 'disabled' : manual ? 'saved' : 'waiting');
            }
            // Keep only this list's first omission. The later dispatch may
            // start after Steam connects, with unrelated skips in the receipt.
            commonSkip = receipt.skipped[firstSkip];
        } catch (error) {
            unavailable = '通用开机启动：' + text(error);
            receipt.pending.push(unavailable);
            recordModule(receipt,'frameGeneration','waiting', unavailable);
            plan.softwareLaunch.paths = [];
        }
    }
    if (!unresolved.has('audioOptimization')) recordModule(receipt, 'audioOptimization',
        !audio ? 'disabled' : manual ? 'saved' : 'waiting');
    owner?.timing?.mark('apply:publish');
    requireStartupPower();
    if (!unresolved.has('softwareLaunch')) await scheduleLaunches(plan, receipt, generation, currentSoftwareOwner,
        { captured: capture ? capture.library : beforeSettings.quickApps.apps, verified: () => verifiedOwnerSettings, unavailable, commonSkip },
        linked, audio ? async check => {
            if (await check()) {
                owner?.timing?.mark('module:audioOptimization:apply');
                try { await applyRuntimeModule('audioOptimization', next.audioOptimization, before.audioOptimization, receipt, check); }
                catch (error) {
                    receipt.pending.push(LABELS.audioOptimization + '：' + text(error));
                    recordModule(receipt, 'audioOptimization', 'failed', text(error));
                }
            }
        } : undefined);
    requireStartupPower();
    unresolved.forEach(markUnresolved);
    if (deferMouse && mouseEpoch === deferredMouseEpoch)
        deferBootMouse(next.input, receipt, generation, saved.global, beforeSettings.gamepad, confirmed => {
            // A Steam-delayed launch still owns the same request. Advance
            // only our confirmed input snapshot, never the surrounding mode.
            const expected = object(claimedInputOwner[0]).activeSnapshot;
            if (owner && expected && same(expected.input, { ...next.input, mouse: null }))
                expected.input = confirmed;
        }, awaitingPolicy);
    await publishReceipt(receipt, owner?.power);
    if (owner) owner.markActive = async () => {
        const power = owner.power;
        let mayHavePublished = false;
        const readPublication = async () => {
            let value: UnifiedSettings;
            try { value = await readStartupSettings('开机完成标记回读', power); }
            catch (error) {
                if (power && !power.current()) return 'stale';
                throw error;
            }
            if (power && !power.current()) return 'stale';
            assertSettingsGeneration(generation); assertBootSettingsReady();
            if (getSettingsRecoveryState().source !== 'main' || value.input.startupObservedBoot !== owner.boot ||
                value.extensions?.bootModesClaimWriteId !== owner.writeId || !softwareSettingsCurrent(value, true)) return 'stale';
            return value.extensions.bootModesActiveBoot === owner.boot ? 'published' : 'pending';
        };
        for (let attempt = 0; attempt < 2; attempt++) {
            if (power && !power.current()) return false;
            let submitted = false;
            let accepted: boolean;
            try {
                accepted = await updateSettingsForInputReceipt({ revision: inputRevision, hash: inputHash }, settings => {
                    if (settings.extensions?.bootModesActiveBoot === owner.boot) return false;
                    submitted = true;
                    settings.extensions = { ...settings.extensions, bootModesActiveBoot: owner.boot };
                    return true;
                }, settings => softwareSettingsCurrent(settings, mayHavePublished), { origin: 'boot-mode', power });
            } catch (error) {
                if (error instanceof SettingsPowerSuperseded) throw error;
                if (power && !power.current()) return false;
                if (!submitted && !mayHavePublished) throw error;
                mayHavePublished = true;
                const observed = await readPublication();
                if (observed === 'published') return true;
                if (observed !== 'pending' || attempt === 1) throw error;
                continue;
            }
            if (accepted) return !power || power.current();
            return mayHavePublished && await readPublication() === 'published';
        }
        return false;
    };
    return { document: saved, receipt };
}
type StartupRestoreResult = void | 'retry-before-claim' | 'retry-rejected-claim';
let startupRestore: Promise<StartupRestoreResult> | null = null;
function unconfirmedStartupClaim(boot: string, mode: BootModeId, revision: number): BootStartupResult {
    return { schema: 1, boot, mode, sourceRevision: revision, revision, status: 'partial',
        applied: [], skipped: [], pending: ['本次开机预设已领取，应用结果尚未确认'] };
}
export function restoreSelectedBootMode(power?: StartupPower, readSignal?: AbortSignal): Promise<StartupRestoreResult> {
    if (startupRestore) return startupRestore;
    const generation = getSettingsGeneration();
    const timing = bootStartupTiming(power?.wire.powerPublicationRevision ?? null);
    latestStartupTiming = timing;
    const evidence = timing.observation;
    let retired = false;
    const powerCurrent = () => {
        const allowed = !power || power.current();
        if (!allowed) retired = true;
        return allowed;
    };
    const observation = power && readSignal ? {
        key: [...power.wire.powerScope, power.wire.powerPublicationRevision].join(':'),
        signal: readSignal,
        current: powerCurrent,
        check: () => {
            readSignal.throwIfAborted();
            if (!powerCurrent()) throw new SettingsPowerSuperseded('开机配置读取的电源许可已失效');
        },
    } : undefined;
    let claimSubmitted = false;
    let claimRefusedBeforeWrite = false;
    const run = serialized(async () => {
        if (!powerCurrent()) return;
        assertSettingsGeneration(generation);
        timing.mark('identity');
        const readIdentity = () => invoke<string>('bootMode.startup.identity', {}, { timeoutMs: 3000, signal: observation?.signal });
        const boot = observation ? await readOnce(readIdentity, 'Windows 启动标识', true, observation) : await readIdentity();
        if (!powerCurrent()) return;
        assertSettingsGeneration(generation);
        if (!boot || typeof boot !== 'string') throw Error('Windows 启动标识尚未确认，开机模式暂不自动应用');
        timing.mark('settings');
        const settings = await readOnce(loadConfirmedBootSettings, '开机模式设置', true, observation);
        if (!powerCurrent()) return;
        assertSettingsGeneration(generation); assertBootSettingsReady();
        readStoredBootMode(settings, savedOverviewSnapshot(settings));
        timing.mark('initial-performance');
        const initialSchedule = await initialPerformanceSchedule(settings, observation), initialSource = structuredClone(initialPerformanceSource(settings));
        timing.mark('claim');
        type StartupClaim = Pick<StartupCapture, 'library' | 'linked'> & {
            owner: StartupContext; document: BootModeDocument; writeId: string; result: unknown;
            input: { revision: number; hash: string } };
        let claimed: StartupClaim | undefined;
        const belongsToBoot = (value: UnifiedSettings) => !value.input.startupObservedBoot || value.input.startupObservedBoot === boot;
        const prepareClaim = (settings: UnifiedSettings, attempt: { value?: StartupClaim }): boolean => {
            assertSettingsGeneration(generation);
            const raw = object(settings.extensions?.[MODULE_KEY]);
            // Old builds claimed an unconfigured boot without applying global.
            // Materialize that missing document once; a real same-boot selection
            // or an already applied document still must not be replayed.
            const preparation = normalizeBootPreparation(raw.preparation, Number(raw.revision));
            // A previous native build may already have migrated v1 without a deferral marker.
            const migration = object(settings.extensions?.bootModesIdentityMigration);
            const legacyLoader = typeof migration.from === 'string'
                ? /^windows-loader-v1\|\{[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\}\|([0-9]{1,10})$/.exec(migration.from)
                : null;
            const migratedThisBoot = boot.startsWith('windows-volatile-v2|') && migration.to === boot &&
                settings.extensions?.bootModesAppliedBoot === boot && migration.policy === 'preserve-current-until-next-boot' &&
                legacyLoader !== null && Number(legacyLoader[1]) <= 0xffffffff;
            // Saving updates the document revision without replacing valid preparation.
            const deferredThisBoot = settings.extensions?.bootModesDeferredBoot === boot || migratedThisBoot ||
                preparation?.observedBoot === boot && preparation.mode === raw.boot && preparation.enabled === (raw.bootEnabled !== false);
            const storedResult = settings.extensions?.bootModesStartupResult;
            const currentResult = normalizeBootStartupResult(storedResult, boot);
            const oldDisabledClaim = raw.schema === 1 && raw.bootEnabled === false &&
                settings.extensions?.bootModesGlobalClaimBoot !== boot && settings.extensions?.bootModesActiveBoot !== boot &&
                !deferredThisBoot && !currentResult;
            if (raw.schema === 1 && settings.extensions?.bootModesAppliedBoot === boot && !oldDisabledClaim) {
                evidence.outcome = deferredThisBoot ? 'deferred' : 'already-claimed';
                evidence.mode = currentResult?.mode ?? null;
                evidence.sourceRevision = currentResult?.sourceRevision ?? null;
                // A completed ownership marker is not a module receipt. Identify
                // this exact legacy placeholder without re-claiming or replaying.
                if (!deferredThisBoot && evidence.claim === 'none' && settings.extensions.bootModesActiveBoot === boot &&
                    currentResult && equalSettingsDocuments(storedResult,
                        unconfirmedStartupClaim(boot, currentResult.mode, currentResult.sourceRevision)))
                    timing.mark('claim:active-unconfirmed');
                // An older global claimant can leave neither a result nor an active marker.
                // Record the uncertainty for this boot without replaying any side effects.
                if (!deferredThisBoot && raw.bootEnabled === false && settings.extensions.bootModesGlobalClaimBoot === boot &&
                    settings.extensions.bootModesActiveBoot !== boot && settings.input.startupObservedBoot === boot && storedResult === undefined) {
                    const document = readStoredBootMode(settings, savedOverviewSnapshot(settings));
                    settings.extensions.bootModesStartupResult = unconfirmedStartupClaim(boot, 'global', document.revision);
                    return true;
                }
                return false;
            }
            // Recheck at the original transaction boundary: an edit made while
            // detection was pending must not be replaced by an older default bank.
            if (raw.schema !== 1 && (!initialSchedule || !equalSettingsDocuments(initialPerformanceSource(settings), initialSource)))
                throw Error('性能配置已变化，初始开机配置未保存，请重新读取');
            const initial = raw.schema === 1 ? undefined : initialSchedule;
            const document = readStoredBootMode(settings, savedOverviewSnapshot(settings, initial?.schedule, initial?.frames));
            if (raw.schema !== 1) {
                if (currentResult) document.revision = nextBootRevision(Math.max(document.revision, currentResult.revision, currentResult.sourceRevision));
            }
            const mode = startupBootMode(document);
            evidence.mode = mode;
            evidence.sourceRevision = document.revision;
            const previousBoot = settings.extensions?.bootModesAppliedBoot;
            const previous = previousBoot !== boot && raw.schema === 1
                ? normalizeBootStartupResult(storedResult, previousBoot) : undefined;
            const priorMonitor = previous?.modules?.monitor;
            const pendingMonitor = previous && previous.mode === document.current && previous.revision <= document.revision &&
                priorMonitor && ['waiting', 'requested', 'failed'].includes(priorMonitor.state) ? priorMonitor.requested : undefined;
            const writeId = crypto.randomUUID();
            const result = !currentResult && (storedResult === undefined || object(storedResult).schema === 1)
                ? unconfirmedStartupClaim(boot, mode, document.revision) : storedResult;
            // Persist the claim and its diagnostic receipt together, before any scene writes.
            // Keep existing same-boot evidence and records owned by a newer schema.
            settings.extensions = { ...settings.extensions, bootModesAppliedBoot: boot, bootModesClaimWriteId: writeId,
                ...(mode === 'global' ? { bootModesGlobalClaimBoot: boot } : {}),
                ...(result !== undefined ? { bootModesStartupResult: result } : {}),
                ...(raw.schema !== 1 ? { [MODULE_KEY]: cloneBootValue(document) } : {}) };
            // Keep the original library even when this exact claim is recovered
            // after a lost reply. Subsequent reads can revoke but not add grants.
            attempt.value = { document: cloneBootValue(document), writeId, result: cloneBootValue(result),
                library: Array.isArray(settings.quickApps?.apps)
                    ? settings.quickApps.apps.filter(row => typeof row?.path === 'string').map(row => ({ path: row.path, id: row.id }))
                    : [],
                input: { revision: settings.input.revision, hash: computeInputConfigHash(settings.input) },
                owner: { boot, generation, mode, power, pendingMonitor, sourceRevision: document.revision, writeId,
                    revision: document.revision, markers: structuredClone(startupMarkers(settings)), committed: false, timing } };
            return true;
        };
        const claimStillCurrent = (value: UnifiedSettings, claim: StartupClaim): boolean =>
            belongsToBoot(value) && value.extensions?.bootModesAppliedBoot === boot &&
            value.extensions.bootModesClaimWriteId === claim.writeId &&
            equalSettingsDocuments(startupMarkers(value), claim.owner.markers) &&
            value.input.revision === claim.input.revision && computeInputConfigHash(value.input) === claim.input.hash &&
            equalSettingsDocuments(readStoredBootMode(value, savedOverviewSnapshot(value)), claim.document);
        const readClaimSettings = async (label: string) => {
            const value = await readStartupSettings(label, power);
            assertSettingsGeneration(generation); assertBootSettingsReady();
            return value;
        };
        let unacknowledged: StartupClaim | undefined;
        const recoverClaim = (value: UnifiedSettings, candidate?: StartupClaim): StartupClaim | undefined => {
            if (getSettingsRecoveryState().source !== 'main') return;
            const writeId = value.extensions?.bootModesClaimWriteId;
            if (!writeId) return;
            const recorded = candidate?.writeId === writeId ? candidate : unacknowledged?.writeId === writeId ? unacknowledged : undefined;
            if (!recorded) return;
            if (!claimStillCurrent(value, recorded) || value.extensions.bootModesActiveBoot === boot ||
                !equalSettingsDocuments(value.extensions.bootModesStartupResult, recorded.result))
                throw Error('开机领取后的配置已变化，本次未重放预设');
            return recorded;
        };
        // A conflict is still pre-apply; re-evaluate once on fresh settings.
        let snapshot = settings;
        for (let attempt = 0; attempt < 2; attempt++) {
            if (!powerCurrent()) return;
            assertSettingsGeneration(generation); assertBootSettingsReady();
            if (!belongsToBoot(snapshot)) return;
            const candidate: { value?: StartupClaim } = {};
            let noChange = false;
            let accepted: boolean;
            try {
                accepted = await updateSettingsForInputReceipt({ revision: snapshot.input.revision, hash: computeInputConfigHash(snapshot.input) }, value => {
                    noChange = !prepareClaim(value, candidate);
                    return !noChange;
                }, value => {
                    assertSettingsGeneration(generation);
                    return !value || belongsToBoot(value);
                }, { origin: 'boot-mode', power, preSubmitSignal: readSignal, beforeSubmit: () => {
                    if (candidate.value) candidate.value.linked ??= captureCommonStartup(readSignal);
                    claimSubmitted = true;
                    evidence.claim = 'submitted';
                } });
            } catch (error) {
                // A later refusal cannot disprove an earlier unacknowledged commit.
                if (power && claimSubmitted && !unacknowledged && error instanceof SettingsPowerSuperseded && error.nativeWriteNotStarted) {
                    claimRefusedBeforeWrite = true;
                    return;
                }
                if (!powerCurrent() || error instanceof SettingsPowerSuperseded) { retired = true; return; }
                if (!candidate.value) throw error;
                // A lost acknowledgement is not proof of a failed write. Only
                // this request's durable write id can authorize continuation.
                const value = await readClaimSettings('开机领取回执回读');
                if (!powerCurrent()) return;
                if (getSettingsRecoveryState().source !== 'main') throw error;
                if (!belongsToBoot(value)) return;
                claimed = recoverClaim(value, candidate.value);
                if (claimed) break;
                if (attempt === 1) throw error;
                unacknowledged = candidate.value;
                snapshot = value;
                continue;
            }
            if (!powerCurrent()) return;
            if (accepted) { claimed = candidate.value; break; }
            // The first native write may finish during the retry. The retry's
            // no-op or CAS conflict cannot authorize a different claimant.
            if (unacknowledged) {
                const value = await readClaimSettings('开机领取回执回读');
                if (!powerCurrent()) return;
                if (!belongsToBoot(value)) return;
                claimed = recoverClaim(value);
                if (claimed) break;
            }
            if (noChange) {
                if (evidence.outcome === 'already-claimed') resumeDeckyObservation?.(snapshot, boot);
                return;
            }
            if (attempt === 1) throw Error('开机配置持续变化，本次未领取预设');
            snapshot = await readClaimSettings('开机领取冲突回读');
        }
        if (!claimed || !powerCurrent()) return;
        const claim = claimed, { owner, document: claimedRaw } = claim;
        evidence.claim = 'confirmed';
        evidence.mode = owner.mode;
        evidence.sourceRevision = owner.sourceRevision;
        evidence.outcome = 'running';
        const startupPending: string[] = [];
        const startupSkipped: string[] = [];
        // Only the Steam entry is independently verified and repaired below.
        const preparation = normalizeBootPreparation(claimedRaw.preparation, claimedRaw.revision);
        if (preparation?.mode === owner.mode && preparation.enabled && claimedRaw.bootEnabled) {
            const labels = { legacyMouse: '旧模拟鼠标开机入口', windows: 'Windows 开机配置',
                audioStartup: '音质优化开机联动', frameStartup: '小黄鸭开机联动' };
            for (const step of BOOT_PREPARATION_STEPS) {
                if (step === 'steam') continue;
                const state = preparation.steps[step].state;
                if (state !== 'confirmed' && state !== 'skipped')
                    startupPending.push('开机准备未确认：' + labels[step]);
            }
        }
        timing.mark('steam-startup');
        try {
            const requireClaim = async () => {
                if (!powerCurrent()) throw new SettingsPowerSuperseded('开机领取的电源许可已失效');
                const value = await readClaimSettings('开机启动路径所属配置');
                if (!powerCurrent()) throw new SettingsPowerSuperseded('开机领取的电源许可已失效');
                if (!claimStillCurrent(value, claim))
                    throw Error('开机模式已变化，旧启动路径处理已停止');
                return value;
            };
            // Repair retained logon commands as well as next-boot preparation.
            // The BAT checks the same intent before it can launch Steam.
            try {
                await requireClaim();
                const enabled = owner.mode === 'steam' || owner.mode === 'xbox-steam';
                const observed = await readBootSteamStartup(power);
                const settings = await requireClaim();
                let confirmed = false;
                try { assertSteamStartup(observed, enabled); confirmed = true; } catch { /* Repair the original entry below. */ }
                if (enabled && !earlyStartAvailable(observed)) {
                    startupSkipped.push(EARLY_START_SKIPPED);
                } else if (!confirmed) {
                    // Logon is not a fresh request to replace another program's
                    // command. Keep the native conflict check even after a clean
                    // read: the file may change before the queued write runs.
                    if (observed.conflict) throw Error('.earlystart 中有其他自定义命令，已保留。请在开机模式中重新确认。');
                    await steamMasterSet(enabled, false, { origin: 'boot-mode', bootContext: mouseBootContext(settings) }, power);
                    await requireClaim();
                    assertSteamStartup(await readBootSteamStartup(power), enabled);
                }
            } catch (error) { startupPending.push('Steam 开机路径：' + text(error)); }
            const captureOwner = await requireClaim();
            // The claimed appearance is already saved intent. The apply
            // capture replaces the intermediate active snapshot before commit.
            const baseline = await captureBootModeSnapshot(undefined, stage => timing.mark('capture:' + stage), { skipAppearance: true }), document = normalizeBootGyroSnapshots(normalizeBootModeDocument(claimedRaw, baseline));
            if (!powerCurrent()) return;
            owner.revision = document.revision + 1;
            cancelBootModeDeferredMouse();
            await applyBootModeInQueue(owner.mode, document, deferredMouseEpoch, owner, startupPending, startupSkipped,
                { settings: captureOwner, library: claim.library, linked: claim.linked });
            timing.mark('active-boot');
            const markActive = owner.markActive;
            delete owner.markActive;
            const activeBootMarked = await markActive?.();
            if (!powerCurrent()) return;
            if (!activeBootMarked) throw Error('开机模式归属已变化，未确认本次启动状态');
            owner.activeBootMarked = true;
            evidence.outcome = 'active-marked';
        } catch (error) {
            if (!powerCurrent() || error instanceof SettingsPowerSuperseded) { retired = true; return; }
            if (owner) {
                const completed = startupReceipt && startupOwners.get(startupReceipt) === owner ? startupReceipt : null;
                const failure = text(error) + timing.failure();
                const result: BootStartupResult = { schema: 1, boot, mode: owner.mode, sourceRevision: owner.sourceRevision,
                    revision: owner.committed ? owner.revision : owner.sourceRevision,
                    status: owner.committed ? 'partial' : 'failed', applied: [...completed?.applied ?? []], skipped: [...completed?.skipped ?? []],
                    pending: [...new Set([...startupPending, ...completed?.pending ?? [], failure])], error: failure,
                    ...(completed?.modules ? { modules: cloneBootValue(completed.modules) } : {}) };
                try {
                    if (await rememberStartupResult(result, owner, owner.power) && powerCurrent() && typeof window !== 'undefined')
                        window.dispatchEvent(new CustomEvent('boot-mode:changed', { detail: cloneBootValue(result) }));
                } catch (recordError) { console.warn('开机失败结果保存未确认：', text(recordError)); }
            }
            throw error;
        }
    });
    const retryRetiredClaim = () => {
        if (claimRefusedBeforeWrite && getSettingsGeneration() === generation) {
            startupRestore = null;
            return 'retry-rejected-claim' as const;
        }
        if (claimSubmitted || powerCurrent() || getSettingsGeneration() !== generation) return;
        startupRestore = null;
        return 'retry-before-claim' as const;
    };
    return startupRestore = run.then(() => {
        const retry = retryRetiredClaim();
        timing.finish(claimRefusedBeforeWrite ? 'refused-before-write' : retired ? 'power-retired' :
            evidence.outcome === 'running' ? 'stopped' : evidence.outcome);
        return retry;
    }, error => {
        const retry = retryRetiredClaim();
        timing.finish(retired ? 'power-retired' : 'failed');
        if (retry) return retry;
        throw error;
    });
}
/** Retired mode hook. Fan startup and wake use the common startupDesired preference. */
export async function readBootModeFanIntent(_scope: 'startup' | 'current'): Promise<null> {
    return null;
}
export async function migrateBootTrayPreference(power: TrayPower, beforeWrite?: () => void): Promise<void> {
    const generation = getSettingsGeneration();
    const check = () => {
        assertSettingsGeneration(generation);
        if (!power.current()) throw Error('电源状态已变化，任务栏偏好迁移已停止');
    };
    check();
    const settings = await readOnce(() => loadScopedSettings({ ...power.wire, check }), '开机任务栏迁移标记', true, {
        key: [...power.wire.powerScope, power.wire.powerPublicationRevision].join(':'),
    });
    check();
    if (settings.extensions?.bootTrayMigration === 1)
        return;
    await setTrayResident(false, power, beforeWrite);
    check();
    await updateSettings(value => { value.extensions = { ...value.extensions, bootTrayMigration: 1 }; }, {}, {
        ...power.wire, check, confirm: async () => check(),
    });
}
export async function addBootSharedApplication(name: string, path: string,
    expected: readonly { name: string; path: string }[], isCurrent?: () => boolean) {
    const cleanName = name.trim(), cleanPath = path.trim();
    if (isBuiltinBootApp(cleanPath)) throw Error('请在通用启动项中选择内置应用');
    if (isBootFrontendPath(cleanPath)) throw Error('请在顶部选择 Steam 大屏模式');
    if (!cleanName || !cleanPath)
        throw Error('请输入应用名称和路径');
    if (cleanName.length > 120 || cleanPath.length > 2048 || !(/^(?:[a-z]:[\\/]|\\\\)/i.test(cleanPath)) || /[\r\n\0]/.test(cleanPath))
        throw Error('请选择有效的本地应用路径');
    if (expected.some(item => applicationKey(String(item?.path ?? '')) === applicationKey(cleanPath)))
        throw Error('该应用已在全局快捷应用库中，请直接选择联动。');
    const power = captureQuickAppListPower();
    if (!power) return undefined;
    const apps = [...expected, { id: crypto.randomUUID(), name: cleanName, path: cleanPath }];
    return await saveQuickAppList(expected, apps, power, isCurrent) && power.current() && (!isCurrent || isCurrent()) ? apps : undefined;
}
