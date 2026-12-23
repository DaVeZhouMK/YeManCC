import { invoke } from './ipc';
import { bootDisplayModes } from './bootDisplayModes';
import { serializeBrightness, restoreBrightness, saveRestoreBrightness, validBrightness } from './brightnessRestore';
import { display, registry, shell, type ShellIntentAdmission } from './api';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication } from './powerLifecycleState';
import { PW, detectPowerModeReliable, getActiveScheme, setAcValueIndex, setDcValueIndex } from './yeman';
import {loadSettings, SettingsPowerSuperseded} from './settingsRepository';
import {captureBootPreferenceWrite,assertBootPreferenceOwner,type BootPreferenceWrite} from './bootModeGlobalPreferences';
export interface BootPlatformState {
    known: boolean;
    supported: boolean;
    active: boolean;
    activeKnown?: boolean;
    reason?: string;
    win32Error?: number;
}
export const bootPlatform = {
    read: () => invoke<BootPlatformState>('bootMode.platform.read', {}, { timeoutMs: 3000 }),
    set: (state: BootPlatformState, active: boolean) => invoke<BootPlatformState & {
        ok: boolean;
        dispatched?: boolean;
        reason?: string;
    }>('bootMode.platform.set', { active, expectedActive: state.active, userInitiated: true }, { timeoutMs: 3000 }),
};
/** Read the existing native command/service owner; no repair or launch on read. */
export async function readBootSteamStartup(power: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'> | undefined) {
    const expired = () => Error('电源状态已变化，Steam 开机状态未确认');
    if (!power?.current()) throw expired();
    const value = await invoke<{ known: boolean; enabled: boolean; conflict: boolean; launchFilePresent?: boolean;
        file?: { known: boolean; exists: boolean | null; bytes: number | null; canonical: boolean; encoding: string };
        service?: { known: boolean; installed: boolean; automatic: boolean; running: boolean; filesPresent?: boolean } }>('steam.startup.get', {}, { timeoutMs: 3000 });
    if (!await confirmSharedPowerPublication(power).catch(() => false)) throw expired();
    if (value?.known !== true || typeof value.enabled !== 'boolean' || typeof value.conflict !== 'boolean')
        throw Error('Steam 开机命令读取未确认');
    const service = value.service;
    const file = value.file, fileKnown = file?.known === true && typeof file.exists === 'boolean' &&
        Number.isSafeInteger(file.bytes) && Number(file.bytes) >= 0 && typeof file.canonical === 'boolean' &&
        ['unknown', 'utf-8', 'utf-16le'].includes(file.encoding) && (file.exists || file.bytes === 0);
    return { known: true, enabled: value.enabled, conflict: value.conflict,
        command: value.enabled ? 'recognized' : value.conflict ? 'conflict' : 'empty-or-absent',
        file: { known: fileKnown, exists: fileKnown ? file!.exists : null, bytes: fileKnown ? file!.bytes : null,
            canonical: fileKnown && file!.canonical, encoding: fileKnown ? file!.encoding : 'unknown' },
        service: { known: service?.known === true, installed: service?.installed === true,
            filesPresent: service?.filesPresent === true && value.launchFilePresent === true,
            automatic: service?.automatic === true, running: service?.running === true } };
}
const VIDEO = '7516b95f-f776-4464-8c53-06167f40cc99', BRIGHTNESS = 'aded5e82-b909-4619-9949-f5d71dac0bcb';
const brightnessPath = `SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${PW.YEMAN}\\${VIDEO}\\${BRIGHTNESS}`;
function brightnessValue(raw: unknown): number | null {
    if (validBrightness(raw)) return raw;
    if (typeof raw !== 'string') return null;
    // Keep legacy decimal and hex values, but never round malformed text
    // into a valid target (e.g. Number('1e-400') is zero).
    const text = raw.trim();
    if (!/^(?:[0-9]+|0x[0-9a-f]+)$/i.test(text)) return null;
    const value = Number(text);
    return validBrightness(value) ? value : null;
}
export async function readBootDisplay() {
    const [modes, power] = await Promise.all([display.getModes(), detectPowerModeReliable()]);
    const { active: current } = bootDisplayModes(modes);
    let brightness: number | null = null;
    if (power) {
        brightness = await serializeBrightness(async () => {
            // Queued game edits can outlive the active plan. A failed plan
            // probe invalidates brightness only, not the display mode.
            if (!modes.powerCurrent() || (await getActiveScheme()).toLowerCase() !== PW.YEMAN ||
                await detectPowerModeReliable() !== power) return null;
            const saved = restoreBrightness(power);
            if (saved !== undefined) return saved;
            const value = brightnessValue(await registry.read('HKLM', brightnessPath, power === 'ac' ? 'ACSettingIndex' : 'DCSettingIndex'));
            if ((await getActiveScheme()).toLowerCase() !== PW.YEMAN || await detectPowerModeReliable() !== power) return null;
            // A different window may have entered a game during the plan read.
            return restoreBrightness(power) ?? value;
        }).catch(() => null);
    }
    if (!modes.powerCurrent()) throw Error('电源状态已变化，未确认开机画面模式');
    return { brightness, resolution: current ? `${current.width}x${current.height}` : 'native', hz: current ? String(current.refresh) : 'native', powerCurrent: modes.powerCurrent };
}
export async function applyBootBrightness(percent: number,options:BootPreferenceWrite={}): Promise<{ saved: boolean; applied: boolean; reason?: string }> {
    if (!validBrightness(percent))
        throw Error('亮度范围无效');
    const submitted=captureBootPreferenceWrite(options);
    const permit = captureSharedPowerPublicationPermit();
    const expired = () => new SettingsPowerSuperseded('电源状态已变化，未确认开机亮度操作');
    if (!permit) throw expired();
    const [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence] = permit.wire.powerScope;
    const admission: ShellIntentAdmission = { expectedPowerGeneration, expectedPowerSuspendSerial,
        expectedPowerNotificationSequence, expectedPowerPublicationRevision: permit.wire.powerPublicationRevision };
    const current = async () => {
        if (submitted.bootContext) assertBootPreferenceOwner(await loadSettings({ requireReady: true }), submitted);
        if (!permit.current()) throw expired();
    };
    const power = await detectPowerModeReliable();
    if (!power)
        throw Error('当前供电状态未确认');
    const confirm = async () => {
        await current();
        if (!await confirmSharedPowerPublication(permit).catch(() => false)) throw expired();
        await current();
        // AC/DC can change without a suspend or a new publication generation.
        if (await detectPowerModeReliable() !== power || !permit.current()) throw expired();
        await current();
    };
    const checkRestore = (expectedRestore?: number) => {
        // The queue serializes only this window. Do not revive a cleared
        // baseline or activate our plan after another window entered a game.
        if (restoreBrightness(power) !== expectedRestore)
            throw Error('全局亮度恢复记录已变化，请重新确认');
    };
    return serializeBrightness(async () => {
        await current();
        if (await detectPowerModeReliable() !== power) throw expired();
        await current();
        const saved = restoreBrightness(power);
        if (saved !== undefined) {
            await confirm();
            checkRestore(saved);
            saveRestoreBrightness(power, percent);
            return { saved: true, applied: false, reason: '已保存模式亮度，退出游戏专属后恢复' };
        }
        // Same fixed power plan as YMCC's physical brightness shortcut; no arbitrary plan target.
        const result = await (power === 'ac' ? setAcValueIndex : setDcValueIndex)(VIDEO, BRIGHTNESS, String(percent), undefined, submitted, admission);
        await confirm();
        checkRestore();
        if (result.exitCode !== 0)
            throw Error('亮度写入失败');
        const readback = await registry.read('HKLM', brightnessPath, power === 'ac' ? 'ACSettingIndex' : 'DCSettingIndex');
        await current();
        if (brightnessValue(readback) !== percent)
            throw Error('亮度回读不一致');
        const scheme = await getActiveScheme();
        await confirm();
        checkRestore();
        if (scheme.toLowerCase() !== PW.YEMAN)
            return { saved: true, applied: false, reason: '亮度已保存到野蛮系统电源，等待该电源计划启用' };
        const active = await shell.run('powercfg', ['/setactive', PW.YEMAN], 5000, undefined, admission, submitted.bootContext);
        await confirm();
        checkRestore();
        if (active.exitCode !== 0)
            return { saved: true, applied: false, reason: '亮度已保存，电源计划重新应用未确认' };
        // /setactive success alone cannot confirm the final plan or level.
        // Observe a concurrent change without issuing a second activation.
        const finalLevel = await registry.read('HKLM', brightnessPath, power === 'ac' ? 'ACSettingIndex' : 'DCSettingIndex');
        await current();
        const finalScheme = await getActiveScheme();
        await confirm();
        checkRestore();
        if (brightnessValue(finalLevel) !== percent)
            return { saved: false, applied: false, reason: '电源计划重新应用后亮度已变化或无法确认' };
        if (finalScheme.toLowerCase() !== PW.YEMAN)
            return { saved: true, applied: false, reason: '亮度已保存，但当前电源计划已变化' };
        return { saved: true, applied: true };
    });
}
