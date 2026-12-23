import {
    loadSettings, updateSettings, getSettingsGeneration,
    assertSettingsGeneration, getSettingsRecoveryState,
} from './settingsRepository';
import { createTask, type TaskPower } from './yeman';
import { invoke } from './ipc';
import { beginSharedPowerLifecycleReadback, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted,
    onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope,
    type SharedPowerLifecycleSnapshot } from './powerLifecycleState';

export const NETWORK_ACCELERATION_BOOT_TASK = 'Steamcommunity_302';
export const NETWORK_ACCELERATION_BOOT_CHANGED_EVENT = 'network-acceleration-startup:changed';
type BootTasks = { ok: boolean; present: number; enabled: number; coordinated: number; win32Error?: number; rollbackOk?: boolean; reason?: string };
class BootTaskReceiptUnconfirmed extends Error {}
// Native represents exactly two known task slots. A set bit must refer to a present definition.
const isBootTaskMask = (value: number) => Number.isInteger(value) && value >= 0 && value <= 3;
async function bootTasks(power: BootReadPower, args: Record<string, boolean | number> = {}): Promise<BootTasks> {
    const {powerScope,publicationRevision}=power;
    const check=()=>{
        power.check();
        const live=getSharedPowerLifecycle();
        if (publicationRevision===undefined || live?.known!==true || live.scopeReadbackPending ||
            live.publicationRevision!==publicationRevision || !sharedPowerWriteScope(live)?.every((value,index)=>value===powerScope[index])) throw retired();
    };
    check();
    const state = await invoke<BootTasks>('updateAccel.bootTask', { ...args, powerScope, powerPublicationRevision: publicationRevision });
    if (state?.ok === false) {
        const rollback = state.rollbackOk === false ? '，任务回退未确认' : '';
        const reason = state.reason === 'network-acceleration-power-expired' ? '电源许可已撤销' : state.win32Error ?? '未知错误';
        throw new Error(`网络加速开机任务校验失败（${reason}${rollback}）`);
    }
    check();
    if (state?.ok !== true || !isBootTaskMask(state.present) || !isBootTaskMask(state.enabled) ||
        !isBootTaskMask(state.coordinated) || ((state.enabled | state.coordinated) & ~state.present) !== 0)
        throw new BootTaskReceiptUnconfirmed('网络加速开机任务回执未确认，请先读取任务状态。');
    return state;
}
export async function readNetworkAccelerationStartup(submitted?: BootReadPower): Promise<boolean> {
    const power = submitted ?? captureBootTaskPower(getSharedPowerLifecycle());
    if (!power) throw retired();
    return (await bootTasks(power)).enabled !== 0;
}
let pending: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = pending.then(run);
    pending = next.catch(() => undefined);
    return next;
}
class BootTaskPowerRetired extends Error {}
const retired = () => new BootTaskPowerRetired('电源状态已变化，请重新读取开机任务状态');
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
type BootReadPower = Pick<TaskPower,'powerScope'|'publicationRevision'|'check'>;
export type NetworkMaintenanceSlot = 0 | 1;
export type NetworkMaintenanceOperation = 'migrate' | 'rollback';
// Native PairMigration terminal labels. Unknown or opposite-operation labels
// are unconfirmed transport results, never authority to retry or roll back.
const maintenanceStatuses = {
    common: ['unavailable', 'retired', 'definition-changed', 'login-submission-failed', 'login-unconfirmed', 'complete'],
    migrate: ['backup-failed', 'companion-submission-failed', 'companion-unconfirmed',
        'companion-created-retired', 'companion-created-definition-changed'],
    rollback: ['invalid-backup', 'login-restored-retired', 'login-restored-definition-changed',
        'companion-delete-failed', 'companion-delete-unconfirmed'],
} as const;
type NetworkMaintenanceStatus = (typeof maintenanceStatuses)[keyof typeof maintenanceStatuses][number];
const maintenanceStatusByOperation: Record<NetworkMaintenanceOperation, ReadonlySet<string>> = {
    migrate: new Set([...maintenanceStatuses.common, ...maintenanceStatuses.migrate]),
    rollback: new Set([...maintenanceStatuses.common, ...maintenanceStatuses.rollback]),
};
type NetworkMaintenanceReceipt = {
    ok: boolean; slot: NetworkMaintenanceSlot; operation: NetworkMaintenanceOperation; status: NetworkMaintenanceStatus;
    powerGeneration: number; powerPublication: number;
};

/** Explicit maintenance only. Never called from startup defaults, readback or Ready. */
export async function maintainNetworkAccelerationStartup(operation: NetworkMaintenanceOperation, slot: NetworkMaintenanceSlot, signal?: AbortSignal,
    origin = getSharedPowerLifecycle()): Promise<NetworkMaintenanceReceipt> {
    if ((operation !== 'migrate' && operation !== 'rollback') || (slot !== 0 && slot !== 1))
        throw new Error('网络加速维护操作或任务无效');
    const power = captureBootTaskPower(origin, signal);
    if (!power) throw retired();
    return serialized(async () => {
        try {
            await power.confirm();
        } catch (error) {
            // The read-only preflight cannot have submitted the maintenance IPC.
            power.check(); // Prefer revocation when abort wins the readback race.
            if (error instanceof BootTaskPowerRetired) throw error;
            throw new Error('无法确认电源状态，未提交任务维护。请重新读取开机任务状态。');
        }
        power.check();
        const cmd = operation === 'migrate' ? 'bootTask.networkAccelerationMigrate' : 'bootTask.networkAccelerationRollback';
        try {
            const receipt = await invoke<NetworkMaintenanceReceipt>(cmd, {
                slot, powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision,
            });
            // Once submitted, the exact Native receipt is terminal information,
            // even when power changed or Native stopped after a partial write.
            if (!receipt || receipt.slot !== slot || receipt.operation !== operation ||
                receipt.powerGeneration !== power.powerScope[0] || receipt.powerPublication !== power.publicationRevision ||
                !maintenanceStatusByOperation[operation].has(receipt.status) || receipt.ok !== (receipt.status === 'complete'))
                throw new Error('本机维护回执未确认');
            return receipt;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            if (reason === 'NETWORK_ACCELERATION_MAINTENANCE_POWER_EXPIRED') throw retired();
            throw new Error(`本机维护结果未确认（${reason}）。请先检查任务状态，不会自动重试。`);
        }
    });
}
// Same validated slot order as Native. An absent V15 task permits the legacy
// fallback. A read failure is not absence and never authorizes a switch.
function preferredTask(present: number): number {
    return (present & 1) || (present & 2);
}
async function commit(enabled: boolean, generation: number, power: TaskPower,
    startup?: { preference: boolean | undefined; beforeMutation: () => void; observed?: BootTasks }): Promise<void> {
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
    const before = startup?.observed ?? await bootTasks(power);
    check();
    let applied: BootTasks | undefined;
    let created = false;
    let settingsMayHaveCommitted = false;
    try {
        if (enabled && !before.present) {
            await confirm();
            startup?.beforeMutation();
            if (!await createTask(NETWORK_ACCELERATION_BOOT_TASK, powerScope, { check, publicationRevision }))
                throw new Error('创建网络加速开机任务失败。');
            created = true;
            check();
        }
        startup?.beforeMutation();
        applied = await bootTasks(power, { enabled });
        check();
        if (enabled ? !applied.enabled || applied.enabled !== preferredTask(applied.present) : applied.enabled !== 0)
            throw new Error('网络加速开机任务状态未确认，请重试。');
        assertSettingsGeneration(generation);
        await updateSettings(settings => {
            check();
            // The task operation crosses IPC. Do not replace a newer choice when
            // the settings queue reads the document again after that operation.
            const latest = settings.startupDesired.networkAccelerationOnBoot;
            if (startup && latest !== startup.preference && latest !== enabled)
                throw new Error('网络加速开机偏好已变化，已停止旧启动操作。');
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
        // A malformed success reply does not prove what was written, even after creating a task.
        if (error instanceof BootTaskReceiptUnconfirmed) throw error;
        if (!settingsMayHaveCommitted && (created || (applied && applied.enabled !== before.enabled)) && getSettingsGeneration() === generation) {
            try {
                await confirm();
                if (applied) await bootTasks(power, { restore: before.enabled, expectedPresent: applied.present, expectedEnabled: applied.enabled, expectedCoordinated: applied.coordinated });
                else await bootTasks(power, { restore: 0, expectedPresent: 2, expectedEnabled: 2, expectedCoordinated: 0 });
                check();
            }
            catch { throw new Error('网络加速开机设置未保存，任务回退未确认，请检查开关状态。'); }
        }
        throw error;
    }
    if (typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent(NETWORK_ACCELERATION_BOOT_CHANGED_EVENT, { detail: { enabled } }));
}
async function waitForBootTaskPower(signal: AbortSignal): Promise<BootPower | null> {
    let release: (() => void) | undefined;
    try {
        return await new Promise<BootPower | null>(resolve => {
            let settled = false;
            const finish = (value: BootPower | null) => {
                if (settled) return;
                settled = true;
                signal.removeEventListener('abort', abort);
                resolve(value);
            };
            const abort = () => finish(null);
            const observe = (state: SharedPowerLifecycleSnapshot) => {
                const admitted = captureBootTaskPower(state, signal);
                if (admitted) finish(admitted);
            };
            if (signal.aborted) return finish(null);
            signal.addEventListener('abort', abort, { once: true });
            release = onSharedPowerLifecycle(observe, {
                observeNotificationSequence: true,
                observeSuspendSerial: true,
                observePublicationRevision: true,
                onReadyRecheck: observe,
            });
        });
    } finally { release?.(); }
}

/** Prepare next logon once; task execution remains with the existing startup/wake owners. */
export async function ensureNetworkAccelerationStartupDefault(signal: AbortSignal): Promise<void> {
    const generation = getSettingsGeneration();
    while (!signal.aborted) {
        const power = await waitForBootTaskPower(signal);
        if (!power) return;
        let mutationStarted = false;
        const beforeMutation = () => { mutationStarted = true; };
        try {
            await serialized(async () => {
                assertSettingsGeneration(generation);
                power.check();
                const settings = await loadSettings();
                assertSettingsGeneration(generation);
                power.check();
                // The legacy mirror cannot distinguish an explicit saved choice.
                const recovery = getSettingsRecoveryState();
                if (recovery.status !== 'ready' || !recovery.persisted) return;
                const saved = settings.startupDesired.networkAccelerationOnBoot;
                // Only an absent preference is a first run. Malformed data must not
                // register a task or overwrite the user's selection with the default.
                if (saved !== undefined && typeof saved !== 'boolean')
                    throw new Error('网络加速开机偏好无效，请在通用开机启动中重新设置。');
                if (typeof saved === 'boolean') {
                    const current = await bootTasks(power);
                    assertSettingsGeneration(generation);
                    power.check();
                    const desired = saved ? preferredTask(current.present) : 0;
                    if ((saved && !current.present) || current.enabled !== desired)
                        await commit(saved, generation, power, { preference: saved, beforeMutation, observed: current });
                    return;
                }
                await commit(true, generation, power, { preference: undefined, beforeMutation });
            });
            return;
        } catch (error) {
            if (mutationStarted) throw error;
            if (signal.aborted) return;
            assertSettingsGeneration(generation);
            if (!(error instanceof BootTaskPowerRetired)) throw error;
            // An unchanged publication can still fail Native confirmation.
            // Wait for a successor only when the shared owner retired this one.
            try { power.check(); }
            catch (retirement) {
                if (retirement instanceof BootTaskPowerRetired) continue;
                throw retirement;
            }
            throw error;
        }
    }
}
export async function setNetworkAccelerationStartup(enabled: boolean, originalPower?: TaskPower): Promise<void> {
    const generation = getSettingsGeneration();
    const power = originalPower ?? captureBootTaskPower(getSharedPowerLifecycle());
    if (!power) throw retired();
    return serialized(() => commit(enabled, generation, power));
}
