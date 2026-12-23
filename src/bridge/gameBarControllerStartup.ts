import { registry } from './api';
import { loadSettings, updateSettings, getSettingsGeneration, assertSettingsGeneration, getSettingsRecoveryState } from './settingsRepository';
import { bindScheduledTaskPower, captureTaskBatchPower, type TaskPower } from './yeman';

import { withStartupTaskPower } from './startupTaskPower';

// Only the current user's controller launch shortcut. Game Bar/Win+G remain available.
export const GAME_BAR_CONTROLLER_PATH = 'Software\\Microsoft\\GameBar';
export const GAME_BAR_CONTROLLER_VALUE = 'UseNexusForGameBarEnabled';
export const GAME_BAR_CONTROLLER_CHANGED_EVENT = 'game-bar-controller-startup:changed';
let pending: Promise<unknown> = Promise.resolve();
let startupGeneration = -1;
let startupFlight: Promise<void> | undefined;
let startupLifetime: AbortController | undefined;
let manualRevision = 0;
function serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = pending.then(run);
    pending = next.catch(() => undefined);
    return next;
}
function notify(enabled: boolean): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(GAME_BAR_CONTROLLER_CHANGED_EVENT, { detail: { enabled } }));
}
type ReadPower = Pick<TaskPower, 'powerScope' | 'publicationRevision' | 'check'>;
function flag(value: unknown): 0 | 1 | null {
    if (value === 0 || value === 1) return value;
    if (value === null) return null;
    throw new Error('Game Bar 手柄入口的 Windows 设置无效。');
}
async function rawState(power: ReadPower) {
    power.check();
    const value: unknown = await registry.readGameBarController(power.powerScope, publication(power));
    power.check();
    if (typeof value === 'object' && value !== null && 'desktop' in value && 'legacyGuide' in value)
        return { desktop: flag(value.desktop), legacy: flag(value.legacyGuide) };
    return { desktop: flag(value), legacy: undefined };
}
/** Read only. An absent value uses Windows' controller-shortcut default. */
export async function readGameBarControllerEnabled(origin?: ReadPower): Promise<boolean> {
    const power = origin ?? bindScheduledTaskPower(captureTaskBatchPower());
    const state = await rawState(power);
    return state.desktop !== 0 || (state.legacy !== undefined && state.legacy !== 1);
}
function publication(power: ReadPower): number {
    if (power.publicationRevision === undefined) throw new Error('电源状态未确认，未提交 Game Bar 手柄入口设置。');
    return power.publicationRevision;
}
async function apply(enabled: boolean, power: TaskPower, current: () => void, beforeWrite?: () => void): Promise<void> {
    current();
    const desired = enabled ? 1 : 0;
    const before = await rawState(power);
    current();
    await power.confirm();
    current();
    const matches = (state: typeof before) => state.desktop === desired &&
        (before.legacy === undefined ? state.legacy === undefined : state.legacy === 1 - desired);
    if (matches(before)) return;
    beforeWrite?.();
    const written = await registry.writeGameBarController(enabled, power.powerScope, publication(power));
    current();
    if (written !== true) throw new Error('Windows 未确认 Game Bar 手柄入口设置写入。');
    const after = await rawState(power);
    await power.confirm();
    current();
    if (!matches(after)) throw new Error('Game Bar 手柄入口设置回读不一致，请检查 Windows 设置。');
}
/** Wait outside the write queue before each pre-write startup attempt. */
export function ensureGameBarControllerStartup(signal?: AbortSignal): Promise<void> {
    const generation = getSettingsGeneration();
    if (startupGeneration === generation && startupFlight) return startupFlight;
    startupGeneration = generation;
    const revision = manualRevision;
    startupLifetime?.abort();
    const lifetime = new AbortController();
    startupLifetime = lifetime;
    const abort = () => lifetime.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    startupFlight = withStartupTaskPower(lifetime.signal, (power, beforeWrite) => serialized(async () => {
        const current = () => {
            assertSettingsGeneration(generation);
            if (revision !== manualRevision) throw new Error('Game Bar 启动设置已由用户操作接管。');
            power.check();
        };
        current();
        publication(power);
        const settings = await loadSettings();
        current();
        // A failed read can return the previous persisted choice as a display cache.
        const recovery = getSettingsRecoveryState();
        if (recovery.status !== 'ready' || !recovery.persisted) throw new Error('配置尚未确认，暂不修改 Game Bar 手柄入口。');
        const choice = settings.startupDesired.gameBarControllerOnBoot;
        if (choice !== undefined && typeof choice !== 'boolean') throw new Error('Game Bar 开机偏好无效。');
        await apply(choice === true, power, current, beforeWrite); // Missing preference defaults OFF, including existing installs.
        current();
        notify(choice === true);
    })).finally(() => {
        signal?.removeEventListener('abort', abort);
        if (startupLifetime === lifetime) startupLifetime = undefined;
    });
    return startupFlight;
}
export async function setGameBarControllerEnabled(enabled: boolean): Promise<void> {
    if (typeof enabled !== 'boolean') throw new Error('Game Bar 手柄入口必须为开启或关闭。');
    const generation = getSettingsGeneration();
    const power = bindScheduledTaskPower(captureTaskBatchPower());
    const powerPublicationRevision = publication(power);
    ++manualRevision; // Revoke an older startup read before the explicit operation is queued.
    startupLifetime?.abort();
    return serialized(async () => {
        const current = () => { assertSettingsGeneration(generation); power.check(); };
        current();
        await loadSettings();
        current();
        const recovery = getSettingsRecoveryState();
        if (recovery.status !== 'ready' || !recovery.persisted) throw new Error('配置尚未确认，无法保存 Game Bar 手柄入口。');
        // Durable intent first. A Windows failure is reported and receives no background retry.
        await updateSettings(settings => {
            settings.startupDesired.gameBarControllerOnBoot = enabled;
        }, {}, { ...power, powerPublicationRevision, check: current });
        try {
            current();
            await apply(enabled, power, current);
            current();
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`开机偏好已保存，Windows 当前状态未确认：${reason}`);
        }
        notify(enabled);
    });
}
