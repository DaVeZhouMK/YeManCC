import { loadSettings, updateSettings, getSettingsGeneration, assertSettingsGeneration, getSettingsRecoveryState } from './settingsRepository';
import { bindScheduledTaskPower, captureTaskBatchPower, DESKTOP_MODE_BOOT_TASK, taskExists, toggleTask, type TaskPower } from './yeman';

import { withStartupTaskPower } from './startupTaskPower';

export { DESKTOP_MODE_BOOT_TASK };
export const DESKTOP_MODE_BOOT_CHANGED_EVENT = 'desktop-mode-startup:changed';
let pending: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = pending.then(run);
    pending = next.catch(() => undefined);
    return next;
}
async function readConfirmedSettings(generation: number, power: TaskPower) {
    assertSettingsGeneration(generation);
    power.check();
    const settings = await loadSettings();
    assertSettingsGeneration(generation);
    power.check();
    const recovery = getSettingsRecoveryState();
    if (recovery.status !== 'ready' || !recovery.persisted)
        throw new Error('配置尚未确认，未修改桌面模式开机任务。');
    return settings;
}
async function commit(enabled: boolean, generation: number, power: TaskPower, beforeWrite?: () => void): Promise<void> {
    const check = () => { assertSettingsGeneration(generation); power.check(); };
    check();
    const before = await taskExists(DESKTOP_MODE_BOOT_TASK, power);
    check();
    const changed = before !== enabled;
    let confirmedTaskChange = false;
    let settingsMayHaveCommitted = false;
    try {
        if (changed) {
            beforeWrite?.();
            confirmedTaskChange = await toggleTask(DESKTOP_MODE_BOOT_TASK, enabled, power) === enabled;
            if (!confirmedTaskChange) throw new Error('未确认桌面模式开机任务状态');
        }
        check();
        beforeWrite?.();
        await updateSettings(settings => {
            check();
            settings.startupDesired = { ...settings.startupDesired, desktopModeOnBoot: enabled };
        }, {}, { powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision, check, confirm: async () => {
            await power.confirm(); check(); settingsMayHaveCommitted = true;
        } });
        await power.confirm(); check();
    } catch (error) {
        if (confirmedTaskChange && !settingsMayHaveCommitted && getSettingsGeneration() === generation) {
            try {
                await power.confirm(); check();
                if (await taskExists(DESKTOP_MODE_BOOT_TASK, power) !== enabled || await toggleTask(DESKTOP_MODE_BOOT_TASK, before, power) !== before)
                    throw new Error('任务状态已变化');
            }
            catch { throw new Error('桌面模式开机设置未保存，任务回退未确认，请检查开关状态。'); }
        }
        throw error;
    }
    if (typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent(DESKTOP_MODE_BOOT_CHANGED_EVENT, { detail: { enabled } }));
}
/** First app startup only: prepare the next-logon task; never run its script now. */
export function ensureDesktopModeStartupDefault(signal: AbortSignal): Promise<void> {
    const generation = getSettingsGeneration();
    return withStartupTaskPower(signal, (power, beforeWrite) => serialized(async () => {
        const settings = await readConfirmedSettings(generation, power);
        // An explicit ON or OFF is also the migration receipt. Page reads and
        // later renderer/app restarts never silently replace the user's choice.
        if (typeof settings.startupDesired.desktopModeOnBoot === 'boolean') return;
        await commit(true, generation, power, beforeWrite);
    }));
}
export async function setDesktopModeStartup(enabled: boolean, submitted = captureTaskBatchPower(),
    generation = getSettingsGeneration()): Promise<void> {
    const power = bindScheduledTaskPower(submitted);
    return serialized(async () => {
        await readConfirmedSettings(generation, power);
        await commit(enabled, generation, power);
    });
}
