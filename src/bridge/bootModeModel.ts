/** Boot scenes are complete global presets. Game-specific records are never stored here. */
import { validBrightness } from './brightnessRestore';
import { admitGamepadStatusPosition } from './monitorHudDrag';
import { retireBootControllerSnapshots } from './bootModeSharedShortcuts';
import { screenTouchpadDefaults, normalizeScreenTouchpadSummon } from './screenTouchpadDefaults';
import { readInputApplicationProof, readInputApplicationRequest, sameInputApplication, type InputApplicationProof } from './inputApplicationReceipt';
import { equalSettingsDocuments } from './settingsBaseline';
import { CPU_ALERT_TEMPERATURES, HUD_POSITIONS, readMonitorHudVisibility } from './monitorHudModel';
import { restoredHudMirror } from './monitorHudVisibility';
import { CONTROL_POWER_SCHEMES, normalizeContinuousBank } from './performanceControls';
import { frameRateSetting, type FrameRateSide } from './frameRateModel';
import { bootPowerSchemeIntent, legacyBootTierControls, selectedLegacyBootTier } from './bootModePerformance';
const BOOT_EDITOR_VERSION = 3;
const XBOX_DEFAULTS_VERSION = 1;
const AUDIO_DEFAULTS_VERSION = 1;
const CONTROLLER_DEFAULTS_VERSION = 2;
export const BOOT_MODE_IDS = ['global', 'xbox', 'steam', 'xbox-steam'] as const;
export type BootModeId = typeof BOOT_MODE_IDS[number];
export const BOOT_MODE_MODULES = ['performance', 'charge', 'input', 'gyro', 'touch', 'audioOptimization', 'frameGeneration', 'softwareLaunch', 'steamAppearance', 'steamWallpaper', 'steamDecky', 'monitor', 'display', 'background', 'output', 'wireless'] as const;
export type BootModeModule = typeof BOOT_MODE_MODULES[number];
export type BootValue = null | boolean | number | string | BootValue[] | {
    [key: string]: BootValue;
};
export type BootConfig = {
    [key: string]: BootValue;
};
export type BootModeSnapshot = Record<BootModeModule, BootConfig>;
export interface BootModeScene {
    name: string;
    overrides: Partial<BootModeSnapshot>;
    /** Inactive own values survive choosing follow-global, without applying. */
    rememberedOverrides?: Partial<BootModeSnapshot>;
}
export interface BootModeDocument {
    schema: 1;
    editorVersion?: number;
    xboxDefaultsVersion?: number;
    controllerDefaultsVersion?: number;
    audioDefaultsVersion?: number;
    revision: number;
    current: BootModeId;
    boot: BootModeId;
    bootEnabled: boolean;
    bootNotice?: string;
    /** Preparation of the selected next boot, distinct from runtime application. */
    preparation?: BootModePreparation;
    /** Legacy global modules whose original intent is absent. Display references
     * are not persisted here; acknowledged ordinary leaves may remain partial. */
    unresolvedGlobal?: BootModeModule[];
    global: BootModeSnapshot;
    activeSnapshot: BootModeSnapshot;
    scenes: Record<Exclude<BootModeId, 'global'>, BootModeScene>;
    presets: Partial<Record<BootModeId, Record<string, BootModeScene>>>;
}
export function sameBootModeEditableContent(left: BootModeDocument, right: BootModeDocument): boolean {
    const content = (doc: BootModeDocument) => [doc.global, doc.scenes, doc.presets, doc.unresolvedGlobal];
    return equalSettingsDocuments(content(left), content(right));
}
export const BOOT_MODULE_STATES = ['unchanged', 'disabled', 'saved', 'requested', 'waiting', 'active', 'failed', 'skipped'] as const;
export interface BootModuleReceipt {
    state: typeof BOOT_MODULE_STATES[number];
    detail?: string;
    /** Immutable intent of this startup, independent of future edited drafts. */
    requested?: BootConfig;
    proof?: InputApplicationProof;
}
export type BootModuleReceipts = Partial<Record<BootModeModule, BootModuleReceipt>>;
export const EARLY_START_SKIPPED = 'EarlyStart Service 未安装或运行文件不可用，已跳过 Steam 高级启动';
export const BOOT_PREPARATION_STEPS = ['legacyMouse', 'windows', 'steam', 'audioStartup', 'frameStartup'] as const;
export type BootPreparationStep = typeof BOOT_PREPARATION_STEPS[number];
export interface BootPreparationStepReceipt {
    state: 'waiting' | 'requested' | 'confirmed' | 'failed' | 'skipped';
    detail?: string;
    observed?: BootConfig;
}
export interface BootModePreparation {
    schema: 1;
    mode: BootModeId;
    enabled: boolean;
    revision: number;
    /** Missing boot identity stays unknown; preparation is never boot execution proof. */
    observedBoot: string | null;
    status: 'preparing' | 'prepared' | 'partial';
    steps: Record<BootPreparationStep, BootPreparationStepReceipt>;
}
// Check before publication as well as on load: a contradictory readback
// must leave a retryable step, not invalidate the whole mode document.
export function confirmedSteamStartupFile(file: unknown, enabled: boolean): boolean {
    if (!object(file) || file.known !== true || file.exists !== enabled || !Number.isSafeInteger(file.bytes)) return false;
    return enabled ? file.canonical === true && Number(file.bytes) > 0 && file.encoding === 'utf-8'
        : file.bytes === 0 && file.canonical === false;
}
export function normalizeBootPreparation(raw: unknown, revision: number): BootModePreparation | undefined {
    if (!object(raw) || raw.schema !== 1 || !isBootModeId(raw.mode) || typeof raw.enabled !== 'boolean' ||
        !Number.isSafeInteger(raw.revision) || Number(raw.revision) < 0 || Number(raw.revision) > revision ||
        !(raw.observedBoot === null || typeof raw.observedBoot === 'string' && raw.observedBoot.length > 0 && raw.observedBoot.length <= 500) ||
        typeof raw.status !== 'string' || !['preparing', 'prepared', 'partial'].includes(raw.status) || !object(raw.steps) ||
        Object.keys(raw.steps).some(key => !(BOOT_PREPARATION_STEPS as readonly string[]).includes(key))) return;
    const steps = {} as BootModePreparation['steps'];
    for (const id of BOOT_PREPARATION_STEPS) {
        const row = raw.steps[id];
        if (!object(row) || typeof row.state !== 'string' || !['waiting', 'requested', 'confirmed', 'failed', 'skipped'].includes(row.state) ||
            row.detail !== undefined && typeof row.detail !== 'string' || row.observed !== undefined && !object(row.observed) ||
            row.state === 'confirmed' && (!object(row.observed) || Object.keys(row.observed).length === 0)) return;
        if (row.state === 'skipped' && !(raw.mode === 'global' && id !== 'steam') &&
            !(id === 'steam' && raw.enabled && (raw.mode === 'steam' || raw.mode === 'xbox-steam') &&
              row.detail === EARLY_START_SKIPPED && row.observed === undefined)) return;
        if (row.state === 'confirmed') {
            const observed = row.observed as Record<string, unknown>;
            if (id === 'legacyMouse' && observed.legacyJoyxoff !== 'removed' && observed.legacyJoyxoff !== 'not-present-or-unrelated-preserved') return;
            if (id === 'windows') {
                const xbox = raw.enabled && (raw.mode === 'xbox' || raw.mode === 'xbox-steam');
                if (raw.mode === 'global' || observed.startupValue !== (xbox ? 1 : 0) ||
                    observed.homeApp !== (xbox ? 'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App' : '') ||
                    !(observed.deviceForm === null || Number.isInteger(observed.deviceForm) && Number(observed.deviceForm) >= 0 && Number(observed.deviceForm) <= 0xffffffff) ||
                    raw.enabled && observed.deviceForm !== 46) return;
            }
            if (id === 'steam') {
                const enabled = raw.enabled && (raw.mode === 'steam' || raw.mode === 'xbox-steam'), service = observed.service, file = observed.file;
                if (observed.known !== true || observed.enabled !== enabled || observed.conflict !== false ||
                    observed.command !== (enabled ? 'recognized' : 'empty-or-absent') || !object(service) ||
                    ['known', 'installed', 'automatic', 'running'].some(key => typeof service[key] !== 'boolean') ||
                    (service.filesPresent !== undefined && (typeof service.filesPresent !== 'boolean' || enabled && !service.filesPresent)) ||
                    enabled && !['known', 'installed', 'automatic', 'running'].every(key => service[key] === true) ||
                    !confirmedSteamStartupFile(file, enabled)) return;
            }
            if (id === 'audioStartup' && (observed.enabled !== false || observed.verification !== 'startup-shortcut-readback')) return;
            if (id === 'frameStartup' && !(observed.verification === 'common-startup-readback' && typeof observed.enabled === 'boolean') &&
                (observed.enabled !== false || observed.verification !== 'startup-file-readback')) return;
        }
        steps[id] = { state: row.state as BootPreparationStepReceipt['state'],
            ...(typeof row.detail === 'string' ? { detail: row.detail.slice(0, 1000) } : {}),
            ...(object(row.observed) ? { observed: normalizeBootConfig(row.observed) } : {}) };
    }
    if (raw.status === 'prepared' && Object.values(steps).some(row => !['confirmed', 'skipped'].includes(row.state))) return;
    return { schema: 1, mode: raw.mode, enabled: raw.enabled, revision: Number(raw.revision),
        observedBoot: raw.observedBoot as string | null, status: raw.status as BootModePreparation['status'], steps };
}
export interface BootStartupResult {
    schema: 1;
    boot: string;
    mode: BootModeId;
    sourceRevision: number;
    revision: number;
    status: 'applied' | 'partial' | 'failed';
    applied: string[];
    skipped: string[];
    pending: string[];
    modules?: BootModuleReceipts;
    error?: string;
}
/** A saved result is evidence only for the boot actually observed by native. */
export function normalizeBootStartupResult(raw: unknown, observedBoot: unknown): BootStartupResult | undefined {
    if (!object(raw) || raw.schema !== 1 || typeof observedBoot !== 'string' || !observedBoot ||
        raw.boot !== observedBoot || !isBootModeId(raw.mode) ||
        (raw.status !== 'applied' && raw.status !== 'partial' && raw.status !== 'failed') ||
        !Number.isSafeInteger(raw.sourceRevision) || Number(raw.sourceRevision) < 0 ||
        !Number.isSafeInteger(raw.revision) || Number(raw.revision) < Number(raw.sourceRevision)) return;
    const lists = ['applied', 'skipped', 'pending'] as const;
    if (lists.some(key => !Array.isArray(raw[key]) || !(raw[key] as unknown[]).every(value => typeof value === 'string'))) return;
    let modules: BootModuleReceipts | undefined;
    const unprovedInput: Array<"input" | "gyro"> = [];
    if (raw.modules !== undefined) {
        if (!object(raw.modules)) return;
        modules = {};
        for (const id of BOOT_MODE_MODULES) {
            const value = raw.modules[id];
            if (value === undefined) continue;
            if (!object(value) || !BOOT_MODULE_STATES.includes(value.state as BootModuleReceipt['state']) ||
                value.detail !== undefined && typeof value.detail !== 'string' ||
                value.requested !== undefined && !object(value.requested)) return;
            const proof = value.proof === undefined ? undefined : readInputApplicationProof(value.proof);
            if (value.proof !== undefined && (!['input', 'gyro'].includes(id) || !proof)) return;
            if (proof) {
                const request = readInputApplicationRequest(object(value.requested) ? value.requested.inputApplication : undefined);
                const expected = (id === 'input' ? request?.target : request?.gyro) ? 'active' : 'disabled';
                if (!request || proof.boot !== raw.boot || !sameInputApplication(request, proof) || value.state !== expected ||
                    (id === 'input' ? proof.inputState : proof.gyroState) !== expected) return;
            }
            const unproved = (id === 'input' || id === 'gyro') && (value.state === 'active' || value.state === 'disabled') && !proof;
            if (unproved) unprovedInput.push(id as 'input' | 'gyro');
            modules[id] = { state: unproved ? 'saved' : value.state as BootModuleReceipt['state'],
                ...(unproved ? { detail: '旧记录缺少本次配置的原生生效回执；仅确认配置已保存' } : typeof value.detail === 'string' ? { detail: value.detail.slice(0, 1000) } : {}),
                ...(value.requested !== undefined ? { requested: normalizeBootConfig(value.requested) } : {}), ...(proof ? { proof } : {}) };
        }
    }
    return {
        schema: 1, boot: observedBoot, mode: raw.mode,
        sourceRevision: Number(raw.sourceRevision), revision: Number(raw.revision),
        status: raw.status === 'failed' ? 'failed' : unprovedInput.length ? 'partial' : raw.status,
        ...(modules ? { modules } : {}),
        ...Object.fromEntries(lists.map(key => {
            const values = (raw[key] as string[]).filter(value => value !== '系统 S4 休眠：本机未确认支持' &&
                !/^睡眠优化(?:$|[：:])/.test(value)).slice(0, 64).map(value => value.slice(0, 500));
            if (key === 'applied') return [key, values.filter(value => !unprovedInput.some(id => value === (id === 'input' ? '虚拟手柄' : '陀螺仪') || value === '全局手柄与陀螺仪'))];
            if (key === 'pending') {
                const waiting = unprovedInput.map(id => id === 'input' ? '手柄输出：等待本次配置的原生输出回执' : '陀螺仪：等待本次配置的原生传感器回执').filter(value => !values.includes(value));
                return [key, [...waiting, ...values].slice(0, 64)];
            }
            return [key, values];
        })) as Pick<BootStartupResult, 'applied' | 'skipped' | 'pending'>,
        ...(typeof raw.error === 'string' ? { error: raw.error.slice(0, 1000) } : {}),
    };
}
export function bootStartupStatus(result: BootStartupResult | undefined): string {
    if (!result) return '';
    const mode = { global: '全局', xbox: 'Xbox', steam: 'Steam', 'xbox-steam': 'Xbox + Steam' }[result.mode];
    if (result.status === 'failed') return '本次 ' + mode + ' 预设未完成：' + (result.error || result.pending[0] || '请检查诊断日志');
    const details = [...result.pending, ...result.skipped];
    const suffix = details.length ? ' · ' + details.slice(0, 2).join('；') + (details.length > 2 ? ' 等' + details.length + '项' : '') : '';
    return '本次 ' + mode + ' 预设' + (result.status === 'partial' ? '部分完成' : '已处理') + suffix;
}
export const BOOT_MODE_CATEGORIES = [
    { id: 'performance', label: '性能调度', icon: 'gauge', modules: ['performance'] },
    { id: 'input', label: '手柄控制', icon: 'gamepad', modules: ['input'] },
    { id: 'gyro', label: '陀螺仪', icon: 'rotate', modules: ['gyro'] },
    { id: 'touch', label: '触控鼠标', icon: 'mouse-solid', modules: ['touch'] },
    { id: 'steam', label: 'Steam大屏', icon: 'steam', modules: ['steamAppearance', 'steamWallpaper', 'steamDecky'] },
    { id: 'monitor', label: '监控', icon: 'rtss', modules: ['monitor'] },
    { id: 'display', label: '显示与外观', icon: 'monitor', modules: ['display', 'background'] },
    { id: 'sound', label: '声音与连接', icon: 'volume', modules: ['output', 'wireless'] },
] as const;
export type BootModeCategory = typeof BOOT_MODE_CATEGORIES[number]['id'];
export const BOOT_MODE_LABELS: Record<BootModeId, string> = { global: '全局', xbox: 'Xbox 全屏模式', steam: 'Windows + Steam 大屏', 'xbox-steam': 'Xbox 全屏模式 + Steam 大屏' };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const cloneBootValue = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export function isBootModeId(value: unknown): value is BootModeId { return BOOT_MODE_IDS.includes(value as BootModeId); }
function clean(value: unknown, depth = 0): BootValue | undefined {
    if (depth > 20)
        return undefined;
    if (value === null || typeof value === 'boolean')
        return value as null | boolean;
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string')
        return value.slice(0, 65536);
    if (Array.isArray(value))
        return value.slice(0, 1024).map(item => clean(item, depth + 1)).filter((v): v is BootValue => v !== undefined);
    if (object(value)) {
        const out: BootConfig = {};
        for (const [key, v] of Object.entries(value).slice(0, 1024)) {
            if (['__proto__', 'prototype', 'constructor'].includes(key))
                continue;
            const next = clean(v, depth + 1);
            if (next !== undefined)
                out[key] = next;
        }
        return out;
    }
    return undefined;
}
export function normalizeBootConfig(value: unknown): BootConfig { return object(value) ? clean(value) as BootConfig : {}; }
function normalizeTouchModule(value: BootConfig, seedMissing=false): BootConfig {
    const profiles = object(value.profiles) ? { ...value.profiles } : {};
    for(const persona of ['disabled','steamdeck','dualsense-edge','elite'] as const) {
        const profile = profiles[persona];
        if (object(profile)) {
            // Migrating a partial profile must not turn a scale/opacity edit
            // into a request to enable and reposition the summon control.
            if (seedMissing || profile.summonPosition !== undefined || profile.summonEnabled !== undefined)
                profiles[persona] = normalizeScreenTouchpadSummon(profile as BootConfig);
        } else if(seedMissing) {
            const defaults=screenTouchpadDefaults(persona);
            profiles[persona]={summonPosition:defaults.summonPosition,summonEnabled:defaults.summonEnabled,
                summonPlacementVersion:1,autoHideSeconds:defaults.autoHideSeconds};
        }
    }
    return { ...value, profiles };
}
function overrides(value: unknown, migrateTouch=true): Partial<BootModeSnapshot> {
    const out: Partial<BootModeSnapshot> = {};
    // Fan and sleep intent is shared outside every mode bank.
    if (object(value))
        for (const id of BOOT_MODE_MODULES)
            if (object(value[id]))
                out[id] = id === 'touch' && migrateTouch ? normalizeTouchModule(normalizeBootConfig(value[id])) : normalizeBootConfig(value[id]);
    return out;
}
// Stored modules are partial intent, so missing fields stay missing. Reject
// malformed known fields before they reach Vue or a startup writer; never turn
// a corrupt object into fabricated OFF/default settings and persist it.
type BootShape = ((value: unknown) => boolean) | { [key: string]: BootShape };
const flag = (v: unknown) => v === null || typeof v === 'boolean';
const numeric = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v);
const string = (v: unknown) => v === null || typeof v === 'string';
const choice = (...values: (string | number)[]) => (v: unknown) => v === null || values.includes(v as string | number);
const strings = (v: unknown) => Array.isArray(v) && v.every(item => typeof item === 'string');
const nullableRecord = (v: unknown) => v === null || object(v);
const core = choice('bigFirst', 'bigOnly', 'littleFirst', 'littleOnly');
const bank = { mode: choice('auto', 'manual'), tdp: numeric, tdpCeiling: numeric,
    auto: { bias: numeric, saving: choice('none', 'small', 'medium', 'large', 'aggressive'), floatProtection: flag, coreSplit: numeric, coreLow: core, coreHigh: core },
    manual: { frequencyMHz: numeric, unlimited: flag, aggressiveness: numeric, turbo: flag, coreMode: core } } satisfies BootShape;
const controls: BootShape = { ac: bank, dc: bank };
const motion: BootShape = { enabled: flag, virtualPadLink: flag, preset: choice('fps', 'racing', 'custom', 'steam'),
    motionMode: choice('on', 'off', 'toggle', 'suppress'), motionTrigger: string, outputStick: choice('left', 'right'), outputAxis: choice('xy', 'x', 'y'),
    presets: { '*': nullableRecord }, calibration: nullableRecord };
const touchProfile: BootShape = { masterEnabled: flag, enabled: flag, specialEnabled: flag, rearEnabled: flag, summonEnabled: flag,
    summonPosition: choice('off','same','opposite','left','right'), summonPlacementVersion: numeric,
    specialMask: numeric, rearMask: numeric, layout: choice('off', 'single', 'dual'), standaloneSpecialMode: choice('off', 'steamdeck', 'ps5'),
    transparency: numeric, mouseSensitivity: numeric, scale: numeric, autoHideSeconds: numeric };
const monitorPanel: BootShape = { position: numeric, scale: numeric };
const moduleShapes: Record<BootModeModule, BootShape> = {
    performance: { powerSchemes: { ac: choice('yeman', 'besteff', 'bal', 'bestperf'), dc: choice('yeman', 'besteff', 'bal', 'bestperf') }, controls, schedule: { configured: flag, enabled: flag, controls }, frames: { ac: { fps: numeric, lastFps: numeric, ceiling: numeric }, dc: { fps: numeric, lastFps: numeric, ceiling: numeric } } },
    charge: { enabled: flag, limit: numeric },
    output: { volume: v => v === null || typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100 },
    wireless: { wifi: flag, bluetooth: flag },
    input: { desktopMousePreset: v => v === null || typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3,
        persona: v => typeof v === 'string' && ['disabled', 'elite', 'steamdeck', 'dualsense-edge'].includes(v), mouse: choice('off', 'auto', 'ymcc', 'microsoft', 'joyxoff', 'steamdeck'),
        outputTarget: { persona: choice('disabled', 'elite', 'steamdeck', 'dualsense-edge'), buttonMappingEnabled: flag, gyroEnabled: flag } },
    gyro: { motion }, touch: { profiles: { '*': touchProfile } },
    audioOptimization: { enabled: flag, removed: flag }, frameGeneration: { enabled: flag, removed: flag },
    softwareLaunch: { paths: strings, listed: strings, hidden: strings, timing: choice('scene', 'steam', 'manual'), delay: numeric },
    steamAppearance: { states: { '*': flag } }, steamWallpaper: { enabled: flag, download: flag, cpuThreshold: numeric }, steamDecky: { enabled: flag },
    monitor: { preferences: { enabled: flag, ymccEnabled: flag, rtssEnabled: flag, ymccTemplate: choice('A', 'B'), ymcc: monitorPanel, templates: { '*': monitorPanel } } },
    display: { brightness: numeric, resolution: string, hz: v => string(v) || numeric(v) }, background: { ui: { theme: string, backgroundOpacity: numeric, backgroundBlur: numeric, dynamicBackgroundEnabled: flag } },
};
function assertBootShape(value: unknown, shape: BootShape, path: string): void {
    if (typeof shape === 'function') { if (shape(value)) return; }
    else if (object(value)) {
        for (const [key, child] of Object.entries(value)) {
            if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
            const rule = Object.prototype.hasOwnProperty.call(shape, key) ? shape[key] : shape['*'];
            if (rule) assertBootShape(child, rule, path + '.' + key);
        }
        return;
    }
    throw new Error('开机模式数据格式异常：' + path + '。原配置已保留，请修复该字段或恢复备份后重新读取。');
}
function assertBootSnapshot(value: unknown, path: string, legacy = false): void {
    if (!object(value)) throw new Error('开机模式数据格式异常：' + path + '。原配置已保留。');
    for (const module of BOOT_MODE_MODULES) {
        // Before v3 these fields lived in individual scenes. The common owner
        // discards them below, so their obsolete shapes cannot veto migration.
        if (legacy && (path === 'global' ? module === 'frameGeneration' : isCommonBootModule(module))) continue;
        if (Object.prototype.hasOwnProperty.call(value, module)) assertBootShape(value[module], moduleShapes[module], path + '.' + module);
    }
}
function assertStoredBootDocument(raw: Record<string, unknown>): void {
    const legacy = raw.editorVersion === undefined || Number(raw.editorVersion) < 3;
    if (raw.unresolvedGlobal !== undefined) {
        const retained = Array.isArray(raw.unresolvedGlobal) ? raw.unresolvedGlobal.filter(value => !isRetiredBootModeModule(value)) : null;
        if (!retained || retained.some(value => !BOOT_MODE_MODULES.includes(value as BootModeModule)) ||
            new Set(retained).size !== retained.length)
            throw new Error('开机模式全局数据来源标记无效，原配置已保留');
    }
    for (const key of ['current', 'boot']) if (raw[key] !== undefined && !isBootModeId(raw[key])) throw new Error('开机模式标识无效：' + key);
    if (raw.bootEnabled !== undefined && typeof raw.bootEnabled !== 'boolean') throw new Error('开机模式开关格式无效');
    if (raw.revision !== undefined && (!Number.isSafeInteger(raw.revision) || Number(raw.revision) < 0)) throw new Error('开机模式版本号无效');
    if (raw.preparation !== undefined) {
        const preparation = normalizeBootPreparation(raw.preparation, Number(raw.revision ?? 0));
        if (!preparation || preparation.mode !== raw.boot || preparation.enabled !== (raw.bootEnabled !== false))
            throw new Error('开机准备回执无效，原配置已保留');
    }
    for (const key of ['global', 'activeSnapshot']) if (raw[key] !== undefined) assertBootSnapshot(raw[key], key, legacy && key === 'global');
    if (raw.scenes !== undefined) {
        assertBootShape(raw.scenes, {}, 'scenes');
        for (const id of ['xbox', 'steam', 'xbox-steam']) {
            const scene = (raw.scenes as Record<string, unknown>)[id];
            if (scene === undefined) continue;
            assertBootShape(scene, {}, 'scenes.' + id);
            for (const key of ['overrides', 'rememberedOverrides']) if ((scene as Record<string, unknown>)[key] !== undefined)
                assertBootSnapshot((scene as Record<string, unknown>)[key], 'scenes.' + id + '.' + key, legacy);
        }
    }
    if (raw.presets !== undefined) {
        assertBootShape(raw.presets, {}, 'presets');
        for (const id of BOOT_MODE_IDS) {
            const presets = (raw.presets as Record<string, unknown>)[id];
            if (presets === undefined) continue;
            assertBootShape(presets, {}, 'presets.' + id);
            for (const [name, entry] of Object.entries(presets as Record<string, unknown>).slice(0, 30)) {
                if (['__proto__', 'prototype', 'constructor'].includes(name)) continue;
                assertBootShape(entry, {}, 'presets.' + id + '.' + name);
                for (const key of ['overrides', 'rememberedOverrides']) if ((entry as Record<string, unknown>)[key] !== undefined)
                    assertBootSnapshot((entry as Record<string, unknown>)[key], 'presets.' + id + '.' + name + '.' + key, legacy);
            }
        }
    }
}
function sameFactoryValue(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (Array.isArray(a) || Array.isArray(b))
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameFactoryValue(v, b[i]));
    if (!object(a) || !object(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameFactoryValue(a[key], b[key]));
}
function steamRecommendedScene(): BootModeScene {
    return { name: '推荐预设', overrides: {
        touch: { profiles: { disabled: normalizeBootConfig({ ...screenTouchpadDefaults('disabled'), standaloneSpecialMode: 'steamdeck' }) } },
    } };
}
export function createBootModeDocument(baseline: BootModeSnapshot): BootModeDocument {
    assertBootSnapshot(baseline, 'baseline');
    const global = cloneBootValue(baseline), activeSnapshot = cloneBootValue(baseline);
    // Missing optional startup actions always mean "keep current". Never adopt a live device value.
    global.output ??= { volume: null };
    global.wireless ??= { wifi: null, bluetooth: null };
    activeSnapshot.output ??= { volume: null };
    activeSnapshot.wireless ??= { wifi: null, bluetooth: null };
    global.display = { ...global.display, resolution: 'native' };
    // A legacy document can itself be supplied as the normalization baseline.
    // Retire shared-only modules there too, before merging saved mode fields.
    Reflect.deleteProperty(global, 'fan');
    Reflect.deleteProperty(activeSnapshot, 'fan');
    Reflect.deleteProperty(global, 'sleep');
    Reflect.deleteProperty(activeSnapshot, 'sleep');
    retireBootControllerSnapshots({ global, activeSnapshot });
    global.touch=normalizeTouchModule(global.touch,true);
    global.input = { ...global.input, persona: 'disabled',
        outputTarget: { ...normalizeBootConfig(global.input.outputTarget), persona: 'disabled', buttonMappingEnabled: false },
        ...(global.input.mouse === 'steamdeck' ? { mouse: 'off' } : {}) };
    // The global profile lives in gamepad. A running scene's temporary preset
    // is not the default for a newly independent scene.
    delete global.input.desktopMousePreset;
    global.audioOptimization = { ...global.audioOptimization, enabled: false };
    global.frameGeneration = { enabled: false };
    const xbox: BootModeScene = { name: '推荐预设', overrides: {} }, steam = steamRecommendedScene(), combined = steamRecommendedScene();
    return { schema: 1, editorVersion: BOOT_EDITOR_VERSION, xboxDefaultsVersion: XBOX_DEFAULTS_VERSION, controllerDefaultsVersion: CONTROLLER_DEFAULTS_VERSION, audioDefaultsVersion: AUDIO_DEFAULTS_VERSION, revision: 0, current: 'global', boot: 'global', bootEnabled: false, global, activeSnapshot, scenes: { xbox, steam, 'xbox-steam': combined }, presets: {} };
}
// Older lists omitted the delay. A damaged explicit value is not permission
// to launch immediately or to start earlier than the stored delay.
export function bootLaunchDelay(value: unknown): number | null {
    if (value === undefined) return 0;
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 30 ? value : null;
}

// Only a new document gets the factory timing. A stored list without a
// timing must not borrow "scene" from the live preview and auto-start apps.
function hasStoredLaunchTiming(global: Record<string, unknown>): boolean {
    const launch = global.softwareLaunch;
    return object(launch) && (launch.timing === 'scene' || launch.timing === 'steam' || launch.timing === 'manual');
}
// A confirmed save must have the same capture requirement as reopening it.
export function hasStoredBootOverview(value: unknown): boolean {
    if (!object(value) || value.schema !== 1 || !object(value.global)) return false;
    if (Array.isArray(value.unresolvedGlobal) && value.unresolvedGlobal.some(module => !isRetiredBootModeModule(module))) return false;
    const global = value.global;
    return hasStoredLaunchTiming(global) && BOOT_MODE_MODULES.every(module => object(global[module]));
}
export function isRetiredBootModeModule(value: unknown): boolean {
    return value === 'fan' || value === 'sleep';
}

export class BootSettingsVersionError extends Error {}

export function readBootModeDocumentHeader(raw: unknown): Record<string, unknown> | undefined {
    if (raw == null) return undefined;
    if (!object(raw)) throw Error('开机模式配置格式无效，原配置已保留');
    if (raw.schema === 1 && (raw.editorVersion === undefined ||
        Number.isSafeInteger(raw.editorVersion) && Number(raw.editorVersion) >= 1 && Number(raw.editorVersion) <= BOOT_EDITOR_VERSION)) return raw;
    if (Object.keys(raw).length !== 0)
        throw new BootSettingsVersionError('开机模式配置版本不受支持，原配置已保留，请使用兼容版本。');
    return undefined;
}

const bootDocumentFields: Record<keyof BootModeDocument, true> = {
    schema: true, editorVersion: true, xboxDefaultsVersion: true, controllerDefaultsVersion: true, audioDefaultsVersion: true,
    revision: true, current: true, boot: true, bootEnabled: true, bootNotice: true, preparation: true,
    unresolvedGlobal: true, global: true, activeSnapshot: true, scenes: true, presets: true,
};

/** Only the stored document owns opaque top-level metadata; an editor draft cannot change it. */
export function retainBootModeDocumentMetadata(document: BootModeDocument, stored: object): void {
    const isKnown = (key: string) => Object.prototype.hasOwnProperty.call(bootDocumentFields, key);
    for (const key of Object.keys(document)) if (!isKnown(key)) Reflect.deleteProperty(document, key);
    for (const [key, value] of Object.entries(stored)) {
        if (isKnown(key) || key === '__proto__' || key === 'constructor' || key === 'prototype' || value === undefined) continue;
        Object.defineProperty(document, key, { value: cloneBootValue(value), enumerable: true, writable: true, configurable: true });
    }
}

/** v2 keeps the native schema/boot receipts intact. Only reconcile conflicting
 * editable intent, including the inactive copy restored by "单独设置". */
export function normalizeBootInputChoice(input: BootConfig): void {
    if (input.persona === 'steamdeck' && input.mouse && input.mouse !== 'off') input.mouse = 'steamdeck';
    else if (input.persona && input.persona !== 'steamdeck' && input.mouse === 'steamdeck') input.mouse = 'off';
    if (input.mouse === 'microsoft') input.mouse = 'ymcc';
    if (input.mouse === 'ymcc' || input.mouse === 'joyxoff') {
        input.mouseBackend = input.mouse;
        input.mousePolicy = 'on';
    } else if (input.mouse === 'auto' || input.mouse === 'off') input.mousePolicy = input.mouse;
}
// Windows shortcut names can retain the executable extension (e.g. Steam.exe.lnk).
export const isBootFrontendPath = (path: string) => /^(?:steam|steamwebhelper)(?:\.exe)?(?:\.lnk)?$/i.test(path.trim().split(/[\\/]/).pop() || '');
export const COMMON_BOOT_MODULES = ['softwareLaunch', 'audioOptimization', 'frameGeneration'] as const;
export function isCommonBootModule(module: BootModeModule) {
    return COMMON_BOOT_MODULES.some(key => key === module);
}
// Preferences for these executables already have a dedicated owner. A quick
// library entry must never become a second way to grant automatic launch.
export const isBuiltinBootApp = (path: string) =>
    /^(?:FxSound|LosslessScaling|Game Cheats Manager)(?:\.exe)?(?:\.lnk)?$/i.test(path.trim().split(/[\\/]/).pop() || '');
function reconcileBootChoices(document: BootModeDocument) {
    const visit = (layer?: Partial<BootModeSnapshot>) => {
        if (!layer) return;
        if (layer.input) normalizeBootInputChoice(layer.input);
        if (layer !== document.global) {
            for (const key of COMMON_BOOT_MODULES) delete layer[key];
            return;
        }
        // Preserve listing preferences only. The Y menu owns the actual switch.
        const apps = layer.softwareLaunch;
        if (apps && layer.frameGeneration?.removed === true)
            apps.hidden = [...new Set([...(Array.isArray(apps.hidden) ? apps.hidden : []), 'steamscale'])];
        layer.frameGeneration = { enabled: false };
        if (layer.audioOptimization?.removed === true) layer.audioOptimization.enabled = false;
        if (Array.isArray(apps?.listed)) apps.listed = apps.listed.filter(path => typeof path === 'string' && !isBootFrontendPath(path) && !isBuiltinBootApp(path));
        if (Array.isArray(apps?.paths)) {
            apps.paths = apps.paths.filter(path => typeof path === 'string' && !isBootFrontendPath(path) && !isBuiltinBootApp(path));
        }
    };
    visit(document.global); // Only global intent survives the v3 migration.
    for (const scene of Object.values(document.scenes)) {
        visit(scene.overrides);
        visit(scene.rememberedOverrides);
    }
    for (const bank of Object.values(document.presets)) for (const preset of Object.values(bank)) {
        visit(preset.overrides);
        visit(preset.rememberedOverrides);
    }
}

export function normalizeBootModeDocument(saved: unknown, baseline: BootModeSnapshot): BootModeDocument {
    const raw = readBootModeDocumentHeader(saved);
    if (raw) assertStoredBootDocument(raw);
    const out = createBootModeDocument(baseline);
    if (!raw) return out;
    retainBootModeDocumentMetadata(out, raw);
    const storedGlobal = object(raw.global) ? raw.global : {};
    const unresolved = BOOT_MODE_MODULES.filter(module => (module !== 'output' && module !== 'wireless' &&
        !Object.prototype.hasOwnProperty.call(storedGlobal, module)) ||
        (module === 'softwareLaunch' && !hasStoredLaunchTiming(storedGlobal)) ||
        (raw.unresolvedGlobal as BootModeModule[] | undefined)?.includes(module));
    if (unresolved.length) out.unresolvedGlobal = unresolved;
    // A missing legacy global module cannot inherit an applied scene or an
    // editor's reference capture. Keep only its explicitly saved leaves.
    for (const module of unresolved) out.global[module] = {};
    // Fill inherited legacy Xbox modules once. Explicit edited modules stay
    // authoritative; the version also preserves a later choice to follow global.
    const legacyXboxDefaults = !Number.isSafeInteger(raw.xboxDefaultsVersion) || Number(raw.xboxDefaultsVersion) < XBOX_DEFAULTS_VERSION;
    out.xboxDefaultsVersion = legacyXboxDefaults ? XBOX_DEFAULTS_VERSION : Number(raw.xboxDefaultsVersion);
    const legacyControllerDefaults = !Number.isSafeInteger(raw.controllerDefaultsVersion) || Number(raw.controllerDefaultsVersion) < CONTROLLER_DEFAULTS_VERSION;
    out.controllerDefaultsVersion = legacyControllerDefaults ? CONTROLLER_DEFAULTS_VERSION : Number(raw.controllerDefaultsVersion);
    const legacyAudioDefaults = !Number.isSafeInteger(raw.audioDefaultsVersion) || Number(raw.audioDefaultsVersion) < AUDIO_DEFAULTS_VERSION;
    out.audioDefaultsVersion = legacyAudioDefaults ? AUDIO_DEFAULTS_VERSION : Number(raw.audioDefaultsVersion);
    out.bootEnabled = raw.bootEnabled !== false;
    if (typeof raw.bootNotice === 'string')
        out.bootNotice = raw.bootNotice.slice(0, 1000);
    out.revision = Number.isSafeInteger(raw.revision) && Number(raw.revision) >= 0 ? Number(raw.revision) : 0;
    if (raw.preparation !== undefined) out.preparation = normalizeBootPreparation(raw.preparation, out.revision);
    if (isBootModeId(raw.current))
        out.current = raw.current;
    if (isBootModeId(raw.boot))
        out.boot = raw.boot;
    // Existing modules are saved intent, including deliberately absent fields.
    // A live capture may describe another running mode; never merge its fields
    // into stored templates during reads, saves or startup restoration.
    for (const [module, value] of Object.entries(overrides(raw.global)))
        out.global[module as BootModeModule] = cloneBootValue(value);
    for (const id of ['xbox', 'steam', 'xbox-steam'] as const) {
        const scene = object(raw.scenes) ? raw.scenes[id] : undefined;
        if (object(scene))
            out.scenes[id] = { name: typeof scene.name === 'string' ? scene.name.slice(0, 60) : '推荐预设',
                overrides: { ...(legacyXboxDefaults ? out.scenes[id].overrides : {}), ...overrides(scene.overrides) },
                ...(object(scene.rememberedOverrides) ? { rememberedOverrides: overrides(scene.rememberedOverrides) } : {}) };
    }
    // Retire only the exact old SteamDeck factory recipe. Saved custom modules
    // and explicit follow-global choices must never become forced defaults.
    if (legacyControllerDefaults) {
        const oldInput = { persona: 'steamdeck', mouse: 'steamdeck', outputTarget: { persona: 'steamdeck', buttonMappingEnabled: true } };
        // Match the historical factory recipe, independent of evolving defaults.
        // Exact matching keeps every player-edited profile authoritative.
        const oldTouch = normalizeTouchModule({ profiles: { steamdeck: {
            masterEnabled: true, summonPosition: 'off', standaloneSpecialMode: 'off', specialMask: 3, rearMask: 0,
            summonEnabled: false, specialEnabled: true, rearEnabled: false, enabled: true, layout: 'dual',
            singleMode: 'mouse', leftMode: 'steamdeck', rightMode: 'steamdeck', transparency: 80,
            mouseSensitivity: 100, scale: 100, touchFeedback: 'medium', autoHideSeconds: 60,
        } } });
        const unversioned = !Number.isSafeInteger(raw.controllerDefaultsVersion) || Number(raw.controllerDefaultsVersion) < 1;
        for (const id of ['xbox', 'steam', 'xbox-steam'] as const) {
            const own = out.scenes[id].overrides;
            if (sameFactoryValue(own.input, oldInput)) delete own.input;
            if (id === 'xbox') {
                if (sameFactoryValue(own.touch, oldTouch)) delete own.touch;
            } else if (sameFactoryValue(own.touch, oldTouch) || (unversioned && !own.touch)) {
                own.touch = cloneBootValue(steamRecommendedScene().overrides.touch!);
            }
        }
    }
    // Legacy documents can lack a global switch. Scene choices already saved
    // above stay authoritative, and scenes without a choice inherit global.
    if (legacyAudioDefaults && !unresolved.includes('audioOptimization') &&
        typeof out.global.audioOptimization.enabled !== 'boolean') {
        out.global.audioOptimization.enabled = false;
    }
    if (object(raw.presets))
        for (const id of BOOT_MODE_IDS) {
            const entries = raw.presets[id];
            if (!object(entries))
                continue;
            const presets: Record<string, BootModeScene> = {};
            for (const [name, entry] of Object.entries(entries).slice(0, 30)) {
                if (!name.trim() || !object(entry) || ['__proto__', 'constructor', 'prototype'].includes(name))
                    continue;
                presets[name.slice(0, 60)] = { name: name.slice(0, 60), overrides: overrides(entry.overrides),
                    ...(object(entry.rememberedOverrides) ? { rememberedOverrides: overrides(entry.rememberedOverrides) } : {}) };
            }
            out.presets[id] = presets;
        }
    const active = overrides(raw.activeSnapshot,false);
    // Requested mode defaults are not proof of an applied runtime. Missing
    // legacy receipt fields fall back to the observed baseline, so saving or
    // reopening an editor cannot reclassify a pending default as already run.
    out.activeSnapshot = cloneBootValue(baseline);
    out.activeSnapshot.output ??= { volume: null };
    out.activeSnapshot.wireless ??= { wifi: null, bluetooth: null };
    Reflect.deleteProperty(out.activeSnapshot, 'fan');
    Reflect.deleteProperty(out.activeSnapshot, 'sleep');
    for (const [module, value] of Object.entries(active))
        out.activeSnapshot[module as BootModeModule] = mergeBootModule(module as BootModeModule, out.activeSnapshot[module as BootModeModule], value);
    // Native retires the same-boot preset by removing it, without bumping
    // the editable mode revision. Neither a stale draft nor a live capture
    // can supply evidence for a missing preset in the durable snapshot.
    if (active.input?.desktopMousePreset === undefined) delete out.activeSnapshot.input.desktopMousePreset;
    delete out.global.input.desktopMousePreset;
    retireBootControllerSnapshots(out);
    reconcileBootChoices(out);
    out.global.touch=normalizeTouchModule(out.global.touch,!unresolved.includes('touch'));
    return out;
}
/** Fill missing fields from the global baseline; arrays remain complete snapshots. */
export function mergeBootConfig(baseline: BootConfig, override: BootConfig): BootConfig {
    const result = cloneBootValue(baseline);
    for (const [key, value] of Object.entries(override)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key))
            continue;
        result[key] = object(value) && object(result[key])
            ? mergeBootConfig(result[key] as BootConfig, value as BootConfig) : cloneBootValue(value);
    }
    return result;
}
/** Disabling a scene falls back to the saved global preferences. */
export function startupBootMode(document: BootModeDocument): BootModeId {
    return document.bootEnabled ? document.boot : 'global';
}
// Selecting a fixed position intentionally omits both drag coordinates.
// A scale-only patch, however, must keep the inherited placement.
function reconcileHudCoordinates(merged: unknown, patch: unknown, prior: unknown) {
    if (!object(merged) || !object(patch)) return;
    const fixed = HUD_POSITIONS.some(item => item.value === patch.position);
    if (typeof patch.dragX === 'number' && typeof patch.dragY === 'number') return;
    if (!fixed && patch.dragX === undefined && patch.dragY === undefined) return;
    // A damaged single coordinate cannot be paired with a different placement.
    delete merged.dragX;
    delete merged.dragY;
    if (!fixed && object(prior) && typeof prior.dragX === 'number' && typeof prior.dragY === 'number') {
        merged.dragX = prior.dragX;
        merged.dragY = prior.dragY;
    }
}

function reconcileHudPlacement(merged: unknown, patch: unknown, prior: unknown) {
    if (!object(merged) || !object(patch)) return;
    reconcileHudCoordinates(merged, patch, prior);
    // Inactive styles can trade slots when the user switches layouts.
    // Never merge the coordinates or lock from a different style.
    for (const key of ['alternateStyle', 'thirdStyle'] as const) {
        const edit = patch[key];
        if (!object(edit)) continue;
        let base = object(prior) ? prior[key] : undefined;
        if (typeof edit.layout === 'string' && object(base) && base.layout !== edit.layout) {
            const other = object(prior) ? prior[key === 'alternateStyle' ? 'thirdStyle' : 'alternateStyle'] : undefined;
            base = object(other) && other.layout === edit.layout ? other : undefined;
            merged[key] = mergeBootConfig((base ?? {}) as BootConfig, edit as BootConfig);
        }
        reconcileHudCoordinates(merged[key], edit, base);
    }
}

// Resolve legacy aliases within each layer first. Otherwise an inherited
// top-level control masks a scene's explicit schedule.controls at startup.
function mergeBootModule(module: BootModeModule, base: BootConfig, override: BootConfig): BootConfig {
    if (module === 'monitor' && object(base.preferences) && object(override.preferences)) {
        // Merge shared settings and banks first. The flat mirror belongs to
        // one bank only and must never overlay a different selection.
        const { ymcc: mirror, ...shared } = base.preferences;
        const restored = restoredHudMirror(base.preferences);
        const previous = restored ?? mirror;
        const { ymcc: flat, ...changes } = override.preferences;
        const merged = mergeBootConfig({ ...base, preferences: shared }, { ...override, preferences: changes });
        const prefs = merged.preferences as BootConfig;
        // A controller placement is one observation, never a patch of the
        // global x, y or revision. Keep a damaged scene out of the live view.
        if (changes.gamepadStatusPosition !== undefined && !admitGamepadStatusPosition(changes.gamepadStatusPosition)) {
            if (admitGamepadStatusPosition(shared.gamepadStatusPosition))
                prefs.gamepadStatusPosition = cloneBootValue(shared.gamepadStatusPosition);
            else delete prefs.gamepadStatusPosition;
        }
        const banks = object(prefs.ymccTemplates) ? prefs.ymccTemplates : {};
        const patches = object(changes.ymccTemplates) ? changes.ymccTemplates : {};
        const original = object(shared.ymccTemplates) ? shared.ymccTemplates : {};
        for (const id of ['A','B']) reconcileHudPlacement(banks[id], patches[id], original[id]);

        const from = shared.ymccTemplate === 'A' ? 'A' : 'B';
        const to = prefs.ymccTemplate === 'A' ? 'A' : 'B';
        let selected = banks[to];
        if (object(previous) && (from === to || restored || !object(original[from]))) {
            // On a switch, only rebuild a missing bank or a controls-only
            // mirror. Never replace a saved bank with a partial appearance.
            const patch = patches[from];
            const old = object(patch) ? mergeBootConfig(previous as BootConfig, patch as BootConfig)
                : cloneBootValue(previous) as BootConfig;
            reconcileHudPlacement(old, patch, previous);
            if (from === to) selected = old;
            else {
                delete old.visibility;
                prefs.ymccTemplates = { ...banks, [from]: old };
            }
        }
        if (object(flat)) {
            prefs.ymcc = mergeBootConfig(object(selected) ? selected as BootConfig : {}, flat as BootConfig);
            reconcileHudPlacement(prefs.ymcc, flat, selected);
        } else if (object(selected)) prefs.ymcc = cloneBootValue(selected) as BootConfig;
        return merged;
    }
    if (module !== 'performance') return mergeBootConfig(base, override);
    const layer = (value: BootConfig): BootConfig => {
        const schedule = value.schedule;
        if (!object(schedule)) return value;
        const result = { ...value };
        if (result.controls == null && object(schedule.controls)) result.controls = schedule.controls;
        const schemes = bootPowerSchemeIntent(value);
        if (object(schemes)) result.powerSchemes = schemes;
        return result;
    };
    const own = layer(override), merged = mergeBootConfig(layer(base), own);
    // Invalid markers belong to the target they describe. Only an explicit,
    // valid replacement can clear one; a partial core edit clears neither.
    if (object(own.controls) && object(merged.controls)) {
        for (const side of ['ac', 'dc'] as const) {
            const source = own.controls[side], target = merged.controls[side];
            if (!object(source) || !object(target) || (target.tdpValid !== false && target.cpuValid !== false)) continue;
            const checked = normalizeContinuousBank(source, side);
            if (checked.tdpValid !== false) delete target.tdpValid;
            if ((source.mode === 'auto' || source.mode === 'manual') && checked.cpuValid !== false) delete target.cpuValid;
        }
    }
    return merged;
}
function projectBootScheduleTiers(value: BootConfig): BootConfig {
    const tiers = legacyBootTierControls(value);
    return tiers ? mergeBootModule('performance', { controls: normalizeBootConfig(tiers) }, value) : value;
}
// Native display frequencies are whole Hz. Keep a malformed target distinct
// from "native": it must not authorize a resolution change at another rate.
export function bootRefreshRate(value: unknown): number | null | undefined {
    if (value == null || value === 'native') return null;
    const hz = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return typeof hz === 'number' && Number.isSafeInteger(hz) && hz > 1 ? hz : undefined;
}

// A saved monitor appearance may contain an old copy of these global controls.
export const sharedMonitorAlerts = ['popupEnabled','cpuThrottleAlert','cpuTemperatureAlert','cpuTemperatureLimit'] as const;

export function validBootMonitorAlert(key: typeof sharedMonitorAlerts[number], value: unknown): boolean {
    return key === 'cpuTemperatureLimit' ? CPU_ALERT_TEMPERATURES.some(limit => limit === value) : typeof value === 'boolean';
}

export function resolveBootMode(document: BootModeDocument, id: BootModeId): BootModeSnapshot {
    if (!isBootModeId(id)) throw new Error('开机模式标识无效');
    const snapshot = cloneBootValue(document.global);
    snapshot.performance = projectBootScheduleTiers(snapshot.performance);
    Reflect.deleteProperty(snapshot, 'fan');
    Reflect.deleteProperty(snapshot, 'sleep');
    if (id !== 'global')
        for (const module of BOOT_MODE_MODULES) {
            if (isCommonBootModule(module)) continue;
            const value = document.scenes[id].overrides[module];
            if (value)
                snapshot[module] = mergeBootModule(module, snapshot[module], module === 'performance' ? projectBootScheduleTiers(schedulingLayer(value)) : value);
        }
    // A corrupt numeric scene target is not an instruction to round to 0%.
    // Keep null as the explicit "do not change" choice and preserve the scene's mode.
    if (id !== 'global' && typeof snapshot.display?.brightness === 'number' &&
        !validBrightness(snapshot.display.brightness) && validBrightness(document.global.display?.brightness))
        snapshot.display.brightness = document.global.display.brightness;
    if (snapshot.input) normalizeBootInputChoice(snapshot.input);
    const prefs = snapshot.monitor?.preferences;
    if (object(prefs)) {
        const globalHud = document.global.monitor?.preferences;
        for (const key of sharedMonitorAlerts) {
            if (object(globalHud) && Object.prototype.hasOwnProperty.call(globalHud, key) && validBootMonitorAlert(key, globalHud[key])) prefs[key] = globalHud[key];
            else delete prefs[key];
        }
        // A scene owns its appearance, not when the HUD is shown. A partial
        // legacy global must leave timing absent for the reference merge.
        const visibility = readMonitorHudVisibility(document.global.monitor?.preferences);
        if (visibility === undefined && bootGlobalModuleUnresolved(document, 'monitor')) {
            delete prefs.ymccVisibility;
            if (object(prefs.ymcc)) delete prefs.ymcc.visibility;
        } else {
            prefs.ymccVisibility = visibility ?? 'always';
            if (object(prefs.ymcc)) prefs.ymcc.visibility = prefs.ymccVisibility;
        }
    }
    retireBootControllerSnapshots({ global: snapshot });
    return snapshot;
}
export function bootGlobalModuleUnresolved(document: BootModeDocument, module: BootModeModule): boolean {
    return document.unresolvedGlobal?.includes(module) === true;
}
// A live mouse template belongs to the running scene. Its absence in a new
// scene means use the ordinary YMCC profile, not an incomplete input choice.
function globalModuleReference(module: BootModeModule, value: BootConfig): BootConfig {
    if (module !== 'input' || value.desktopMousePreset === undefined) return value;
    const shared = { ...value };
    delete shared.desktopMousePreset;
    return shared;
}
function hasScheduleValue(value: unknown, shape: BootShape): boolean {
    if (value == null) return false;
    if (typeof shape === 'function') return shape(value);
    return object(value) && Object.entries(shape).some(([key, rule]) => hasScheduleValue(value[key], rule));
}
/** A frame cap alone does not opt the user into CPU or TDP scheduling. */
export function hasBootScheduleSettings(performance: BootConfig | undefined): boolean {
    if (!performance) return false;
    const schedule = object(performance.schedule) ? performance.schedule : {};
    const controls = performance.controls ?? schedule.controls;
    const schemes = bootPowerSchemeIntent(performance);
    return (['ac', 'dc'] as const).some(side => {
        const control = object(controls) ? controls[side] : undefined;
        return hasScheduleValue(control, bank) ||
            (object(schemes) && CONTROL_POWER_SCHEMES.some(option => option.value === schemes[side])) ||
            selectedLegacyBootTier(performance, side) !== undefined;
    });
}
// Keep opaque fields in the saved document, but do not feed null targets or
// legacy FPS-only profiles to the CPU/TDP normalizer as a schedule.
function schedulingLayer(value: BootConfig): BootConfig {
    if (hasBootScheduleSettings(value)) return value;
    const { controls, schedule, powerSchemes, ...other } = value;
    return other;
}
/** Missing FPS is not a request to reset that side to a factory default. */
export function missingBootFrameSides(document: BootModeDocument, id: BootModeId): FrameRateSide[] {
    const global = document.global.performance.frames;
    const scene = id === 'global' ? undefined : document.scenes[id].overrides.performance?.frames;
    return (['ac', 'dc'] as const).filter(side => {
        const base = object(global) ? global[side] : undefined;
        const own = object(scene) ? scene[side] : undefined;
        return typeof (object(own) && 'fps' in own ? own.fps : object(base) ? base.fps : undefined) !== 'number';
    });
}
/** Current values are references for an explicit edit, never recovered intent. */
/** A mode can select a motion preset, but the calibration belongs to the current physical device. */
export function useCurrentGyroDevice(motion: Record<string, any>, device: Record<string, any>): void {
    for (const key of ['provider', 'calibrationId', 'calibration', 'controllerSensorIndex', 'closure', 'revision']) {
        if (device[key] === undefined) delete motion[key];
        else motion[key] = cloneBootValue(device[key]);
    }
}
export function previewBootMode(document: BootModeDocument, id: BootModeId, reference: BootModeSnapshot): BootModeSnapshot {
    const snapshot = resolveBootMode(document, id);
    for (const module of document.unresolvedGlobal ?? [])
        snapshot[module] = mergeBootModule(module, globalModuleReference(module, reference[module] ?? {}), snapshot[module]);
    if (object(snapshot.gyro?.motion) && object(reference.gyro?.motion))
        useCurrentGyroDevice(snapshot.gyro.motion, reference.gyro.motion);
    // An appearance-only legacy preset must not reset the shared HUD timing.
    const hud = snapshot.monitor?.preferences;
    // For a partial legacy document the current global notification settings
    // are the only fallback. Do not copy the active scene's appearance.
    const liveHud = reference.monitor?.preferences;
    if (object(hud) && object(liveHud)) for (const key of sharedMonitorAlerts) {
        if (!validBootMonitorAlert(key, hud[key]) && validBootMonitorAlert(key, liveHud[key])) hud[key] = liveHud[key];
    }
    if (object(hud) && readMonitorHudVisibility(document.global.monitor?.preferences) === undefined) {
        const timing = readMonitorHudVisibility(reference.monitor?.preferences);
        if (timing !== undefined) {
            hud.ymccVisibility = timing;
            if (object(hud.ymcc)) hud.ymcc.visibility = timing;
        }
    }
    // A legacy global module may contain only frames. Keep its saved fields
    // separate while filling the missing schedule from the current owner.
    if (!bootGlobalModuleUnresolved(document, 'performance') && !hasBootScheduleSettings(document.global.performance))
        snapshot.performance = mergeBootModule('performance', reference.performance ?? {}, schedulingLayer(snapshot.performance));
    const schedule = document.global.performance.schedule;
    if (object(schedule) && schedule.profiles && !schedule.controls && object(reference.performance?.controls))
        snapshot.performance = mergeBootModule('performance', { controls: reference.performance.controls }, snapshot.performance);
    const prior = reference.performance?.frames;
    if (object(prior)) {
        const frames = object(snapshot.performance.frames) ? snapshot.performance.frames : {};
        for (const side of ['ac', 'dc'] as const) {
            const saved = frames[side], current = prior[side];
            if (!object(current)) continue;
            if (!object(saved) || typeof saved.fps !== 'number') frames[side] = cloneBootValue(current);
            else frames[side] = { ...saved, ...frameRateSetting(saved, current) };
        }
        snapshot.performance.frames = frames;
    }
    return snapshot;
}
function coversReference(reference: BootValue | BootConfig, intent: BootValue | undefined): boolean {
    if (Array.isArray(reference)) return Array.isArray(intent);
    if (object(reference)) return object(intent) && Object.keys(reference).every(key => coversReference(reference[key] as BootValue, intent[key] as BootValue));
    return intent !== undefined && intent !== null;
}
/** Complete independent intent remains usable. Missing inherited fields stay
 * unconfirmed, even when a runtime reference can preserve them unchanged. */
export function unresolvedBootModeModules(document: BootModeDocument, id: BootModeId, reference: BootModeSnapshot): BootModeModule[] {
    const intent = resolveBootMode(document, id);
    return (document.unresolvedGlobal ?? []).filter(module => id === 'global' ||
        !document.scenes[id].overrides[module] || !coversReference(globalModuleReference(module, reference[module] ?? {}), intent[module]));
}
export function adoptBootGlobalModule(document: BootModeDocument, module: BootModeModule, value: BootConfig): void {
    if (!BOOT_MODE_MODULES.includes(module)) throw new Error('全局栏目无效');
    assertBootShape(value, moduleShapes[module], 'global.' + module);
    const shared = globalModuleReference(module, value);
    if (!Object.keys(shared).length) throw new Error('此栏目尚无可确认的数据');
    document.global[module] = cloneBootValue(shared);
    const remaining = (document.unresolvedGlobal ?? []).filter(id => id !== module);
    if (remaining.length) document.unresolvedGlobal = remaining;
    else delete document.unresolvedGlobal;
}
export function setBootModeModuleScope(document: BootModeDocument, id: BootModeId, module: BootModeModule, own: boolean, reference?: BootModeSnapshot): void {
    if (id === 'global' || isCommonBootModule(module) || !BOOT_MODE_MODULES.includes(module))
        return;
    if (own) {
        if (!document.scenes[id].overrides[module])
            document.scenes[id].overrides[module] = cloneBootValue(document.scenes[id].rememberedOverrides?.[module] ??
                (module === 'performance' ? {} : reference && bootGlobalModuleUnresolved(document, module)
                    ? previewBootMode(document, id, reference)[module] : document.global[module]));
    }
    else {
        const previous = document.scenes[id].overrides[module];
        if (previous) (document.scenes[id].rememberedOverrides ??= {})[module] = cloneBootValue(previous);
        delete document.scenes[id].overrides[module];
    }
}
export function mutableBootModeModule(document: BootModeDocument, id: BootModeId, module: BootModeModule): BootConfig {
    if (id === 'global')
        return document.global[module];
    if (isCommonBootModule(module)) return document.global[module];
    const own = document.scenes[id].overrides[module];
    if (!own) throw new Error('此项跟随全局，请在全局页面修改，或选择模式单独设置');
    return own;
}
export type BootSupportState = 'unknown' | 'supported' | 'unsupported';
export interface BootDeviceSupport {
    state: BootSupportState;
    reason: string;
    choices?: number[];
    enabled?: boolean;
}
export type BootDeviceCapabilities = Partial<Record<'smt' | 'hybridCores' | 'performance' | 'charge' | 'gyro', BootDeviceSupport>>;
export interface BootApplyStep {
    id: string;
    apply(): Promise<void>;
    rollback(): Promise<void>;
}
export interface BootRollbackResult {
    step: string;
    ok: boolean;
    error?: string;
}
export class BootModeApplyError extends Error {
    constructor(message: string, readonly failedStep: string, readonly rollback: BootRollbackResult[]) { super(message); this.name = 'BootModeApplyError'; }
}
/** Serial caller owns the transaction. A failing partially applied step is rolled back too. */
export async function executeBootModeSteps(steps: readonly BootApplyStep[], isCurrent: () => boolean = () => true): Promise<void> {
    const entered: BootApplyStep[] = [];
    let current = '';
    try {
        for (const step of steps) {
            if (!isCurrent())
                throw new Error('配置或设备状态已改变');
            current = step.id;
            entered.push(step);
            await step.apply();
            if (!isCurrent())
                throw new Error('配置或设备状态已改变');
        }
    }
    catch (error) {
        const receipts: BootRollbackResult[] = [];
        for (const step of entered.reverse()) {
            if (!isCurrent()) {
                receipts.push({ step: step.id, ok: false, error: "配置代次已改变，未向新位置写入旧配置" });
                continue;
            }
            try {
                await step.rollback();
                receipts.push({ step: step.id, ok: true });
            }
            catch (rollback) {
                receipts.push({ step: step.id, ok: false, error: String(rollback) });
            }
        }
        const failed = receipts.filter(receipt => !receipt.ok);
        const message = String(error instanceof Error ? error.message : error);
        throw new BootModeApplyError(message + (failed.length ? '；部分状态恢复待确认：' + failed.map(row => row.step).join('、') : ''), current, receipts);
    }
}
