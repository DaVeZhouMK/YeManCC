import {
    loadSettings, updateSettings, getSettingsGeneration,
    assertSettingsGeneration, getSettingsRecoveryState,
} from './settingsRepository';
import { createTask, type TaskPower } from './yeman';
import { invoke } from './ipc';
import { beginSharedPowerLifecycleReadback, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted,
    onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope,
    type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from './powerLifecycleState';

export const NETWORK_ACCELERATION_BOOT_TASK = 'Steamcommunity_302';
export const NETWORK_ACCELERATION_BOOT_CHANGED_EVENT = 'network-acceleration-startup:changed';
type BootTasks = { ok: boolean; present: number; enabled: number; win32Error?: number; rollbackOk?: boolean; reason?: string };
async function bootTasks(args: Record<string, boolean | number | SharedPowerWriteScope> = {}): Promise<BootTasks> {
    const state = await invoke<BootTasks>('updateAccel.bootTask', args);
    if (!state.ok) {
        const rollback = state.rollbackOk === false ? '，任务回退未确认' : '';
        const reason = state.reason === 'network-acceleration-power-expired' ? '电源许可已撤销' : state.win32Error ?? '未知错误';
        throw new Error(`网络加速开机任务校验失败（${reason}${rollback}）`);
    }
    return state;
}
export async function readNetworkAccelerationStartup(): Promise<boolean> {
    return (await bootTasks()).enabled !== 0;
}
let pending: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = pending.then(run);
    pending = next.catch(() => undefined);
    return next;
}
const retired = () => new Error('电源状态已变化，请重新读取开机任务状态');
function captureBootTaskPower(origin: SharedPowerLifecycleSnapshot | null, signal?: AbortSignal) {
    const powerScope = sharedPowerWriteScope(origin), key = sharedPowerOperationKey(origin);
    const publicationRevision = origin?.publicationRevision;
    if (!powerScope || !key || publicationRevision === undefined || origin?.known !== true || origin.scopeReadbackPending || signal?.aborted) return null;
    const check = () => {
        const current = getSharedPowerLifecycle();
        if (signal?.aborted || current?.known !== true || current.scopeReadbackPending ||
            sharedPowerOperationKey(current) !== key || current.publicationRevision !== publicationRevision) throw retired();
    };
    const confirm = async () => {
        check();
        const accept = beginSharedPowerLifecycleReadback({ confirmReady: true });
        const fact = await invoke<SharedPowerLifecycleSnapshot>('power.lifecycle', {}, { timeoutMs: 3000, signal });
        accept(fact);
        check();
        if (fact?.known !== true || !isSharedPowerLifecycleAdmitted(fact) || fact.generation !== powerScope[0] ||
            fact.suspendSerial !== powerScope[1] || fact.observedNotificationSequence !== powerScope[2] ||
            fact.publicationRevision !== publicationRevision) throw retired();
    };
    return { powerScope, publicationRevision, check, confirm };
}
type BootPower = NonNullable<ReturnType<typeof captureBootTaskPower>>;
async function commit(enabled: boolean, generation: number, power: TaskPower): Promise<void> {
    const { powerScope, publicationRevision } = power;
    if (publicationRevision === undefined) throw retired();
    const admission = { powerScope, powerPublicationRevision: publicationRevision };
    const check = () => {
        assertSettingsGeneration(generation);
        power.check();
        if (getSharedPowerLifecycle()?.publicationRevision !== publicationRevision) throw retired();
    };
    const confirm = async () => { check(); await power.confirm(); check(); };
    check();
    const before = await bootTasks();
    check();
    let applied: BootTasks | undefined;
    let created = false;
    let settingsMayHaveCommitted = false;
    try {
        if (enabled && !before.present) {
            await confirm();
            if (!await createTask(NETWORK_ACCELERATION_BOOT_TASK, powerScope, { check, publicationRevision }))
                throw new Error('创建网络加速开机任务失败。');
            created = true;
            check();
        }
        applied = await bootTasks({ enabled, ...admission });
        check();
        if ((applied.enabled !== 0) !== enabled)
            throw new Error('网络加速开机任务状态未确认，请重试。');
        assertSettingsGeneration(generation);
        await updateSettings(settings => {
            check();
            settings.startupDesired = {
                ...settings.startupDesired,
                networkAccelerationOnBoot: enabled,
                steamCommunity: enabled,
            };
        }, {}, { ...admission, check, confirm: async () => {
            await confirm(); settingsMayHaveCommitted = true;
        } });
        await confirm();
    } catch (error) {
        if (!settingsMayHaveCommitted && (created || (applied && applied.enabled !== before.enabled)) && getSettingsGeneration() === generation) {
            try {
                await confirm();
                if (applied) await bootTasks({ restore: before.enabled, expectedPresent: applied.present, expectedEnabled: applied.enabled, ...admission });
                else await bootTasks({ restore: 0, expectedPresent: 2, expectedEnabled: 2, ...admission });
                check();
            }
            catch { throw new Error('网络加速开机设置未保存，任务回退未确认，请检查开关状态。'); }
        }
        throw error;
    }
    if (typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent(NETWORK_ACCELERATION_BOOT_CHANGED_EVENT, { detail: { enabled } }));
}
/** Prepare next logon once; task execution remains with the existing startup/wake owners. */
export async function ensureNetworkAccelerationStartupDefault(signal: AbortSignal): Promise<void> {
    const generation = getSettingsGeneration();
    let release: (() => void) | undefined;
    const power = await new Promise<BootPower | null>(resolve => {
        let settled = false;
        const finish = (value: BootPower | null) => {
            if (settled) return;
            settled = true; signal.removeEventListener('abort', abort); resolve(value);
        };
        const abort = () => finish(null);
        const observe = (state: SharedPowerLifecycleSnapshot) => {
            const admitted = captureBootTaskPower(state, signal);
            if (admitted) finish(admitted);
        };
        if (signal.aborted) return finish(null);
        signal.addEventListener('abort', abort, { once: true });
        release = onSharedPowerLifecycle(observe, { observeNotificationSequence: true, observeSuspendSerial: true, onReadyRecheck: observe });
    });
    try {
        if (!power) return;
        await serialized(async () => {
            power.check();
            const settings = await loadSettings();
            assertSettingsGeneration(generation);
            power.check();
            // The legacy mirror cannot distinguish an explicit saved choice.
            if (getSettingsRecoveryState().status !== 'ready') return;
            const saved = settings.startupDesired.networkAccelerationOnBoot;
            if (typeof saved === 'boolean') {
                const current = await bootTasks();
                assertSettingsGeneration(generation);
                power.check();
                // An upgrade can register V15 after opt-out or enable both tasks.
                if ((!saved && current.enabled) || (saved && current.enabled === 3))
                    await commit(saved, generation, power);
                return;
            }
            await commit(true, generation, power);
        });
    } finally { release?.(); }
}
export async function setNetworkAccelerationStartup(enabled: boolean, originalPower?: TaskPower): Promise<void> {
    const generation = getSettingsGeneration();
    const power = originalPower ?? captureBootTaskPower(getSharedPowerLifecycle());
    if (!power) throw retired();
    return serialized(() => commit(enabled, generation, power));
}
