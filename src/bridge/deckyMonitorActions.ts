// Global display switch: change only enabled in the original settings repository.
import type { MonitorOutputPreferences } from './monitorHudModel';
import type { MonitorOutputApplyResult } from './monitorOutputCoordinator';
import type { PowerLifecycleState } from './api';
import type { RelayMutationContext } from './deckyMirrorRelay';
import type { captureSharedPowerPublicationPermit, SharedPowerLifecycleSnapshot } from './powerLifecycleState';
type MonitorPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
type MonitorRecoveryPorts = {
  allowed: () => boolean;
  read: (permit?: MonitorPermit) => Promise<MonitorOutputPreferences>;
  capturePower: () => MonitorPermit | null;
  scope: (snapshot?: SharedPowerLifecycleSnapshot) => string | null;
  observePower: (listener: (snapshot: SharedPowerLifecycleSnapshot) => void) => () => void;
  observePreferences: (listener: (preferences: MonitorOutputPreferences) => void) => () => void;
  apply: (preferences: MonitorOutputPreferences, permit: MonitorPermit, current: () => boolean) => Promise<MonitorOutputApplyResult>;
};
let latestMonitorCommit: { stop: () => void } | undefined;
export function createSavedMonitorOutputRecovery(deps: MonitorRecoveryPorts) {
  let ownedCommit: typeof latestMonitorCommit;
  let retire: (() => void) | undefined;
  function continueSaved(preferences: MonitorOutputPreferences, isLatest: () => boolean) {
    const saved = JSON.stringify(preferences);
    let live = true, applying = false;
    let reading: { scope: string; permit: MonitorPermit } | null = null;
    let stopObserving: (() => void) | undefined, stopPreferences: (() => void) | undefined;
    const stop = () => {
      live = false;
      stopObserving?.();
      stopPreferences?.();
      if (retire === stop) retire = undefined;
    };
    retire = stop;
    const resume = async () => {
      const scope = deps.scope();
      if (!live || !isLatest() || applying || !scope || (reading?.scope === scope && reading.permit.current()) || !deps.allowed()) return;
      const permit = deps.capturePower();
      if (!permit) return;
      const attempt = { scope, permit };
      reading = attempt;
      const current = () => live && isLatest() && reading === attempt && deps.allowed() && deps.scope() === scope && permit.current();
      try {
        const latest = await deps.read(permit);
        if (!current()) return;
        if (JSON.stringify(latest) !== saved) { stop(); return; }
        applying = true;
        await deps.apply(latest, permit, current);
      } catch { /* A failed display operation is settled by its original owner. */ }
      finally {
        if (reading === attempt) {
          const settled = current();
          applying = false;
          reading = null;
          if (settled) stop();
          else if (live && deps.scope()) void resume();
        }
      }
    };
    stopPreferences = deps.observePreferences(latest => { if (JSON.stringify(latest) !== saved) stop(); });
    stopObserving = deps.observePower(snapshot => {
      if (!deps.scope(snapshot) && !applying) reading = null;
      else void resume();
    });
    if (!live) { stopObserving(); stopPreferences(); }
    else void resume(); // Ready may have arrived before the old request settled.
  }
  function acceptCommit() {
    latestMonitorCommit?.stop();
    const commit = { stop: () => {
      if (ownedCommit !== commit) return;
      ownedCommit = undefined;
      retire?.();
    } };
    ownedCommit = latestMonitorCommit = commit;
    const current = () => ownedCommit === commit && latestMonitorCommit === commit && deps.allowed();
    let scheduled = false;
    return { current, continueSaved(preferences: MonitorOutputPreferences) {
      if (scheduled || !current()) return;
      scheduled = true;
      continueSaved(preferences, current);
    } };
  }
  return { stop: () => {
    if (latestMonitorCommit === ownedCommit) latestMonitorCommit = undefined;
    ownedCommit?.stop();
  }, acceptCommit };
}

export function createMonitorMirrorActions(deps: MonitorRecoveryPorts & {
  power: (context: RelayMutationContext) => Promise<PowerLifecycleState>;
  save: (enabled: boolean, permit: MonitorPermit, onCommitted: (preferences: MonitorOutputPreferences) => void) => Promise<void>;
}) {
  const { stop, acceptCommit } = createSavedMonitorOutputRecovery(deps);
  return { stop, async execute(args: Record<string, unknown>, context: RelayMutationContext) {
    if (Object.keys(args).length !== 1 || typeof args.enabled !== 'boolean') throw Error('MONITOR_MIRROR_INVALID_REQUEST');
    const checkpoint = () => { context.checkpoint(); if (!deps.allowed()) throw Error('MONITOR_MIRROR_NOT_READY'); };
    checkpoint();
    const permit = context.globalControlPowerPermit ?? deps.capturePower();
    if (!permit) throw Error('MONITOR_MIRROR_POWER_NOT_READY');
    const [generation, suspendSerial, notificationSequence] = permit.wire.powerScope;
    const gate = async () => {
      checkpoint(); const power = await deps.power(context); checkpoint();
      if (!permit.current() || power.phase !== 'ready' || !power.hardwareWritesAllowed || power.generation !== context.generation ||
        power.generation !== generation || power.suspendSerial !== suspendSerial || power.observedNotificationSequence !== notificationSequence ||
        power.publicationRevision !== permit.wire.powerPublicationRevision) throw Error('MONITOR_MIRROR_POWER_NOT_READY');
    };
    await gate(); const current = await deps.read(); checkpoint();
    if (typeof context.controlAdmission?.monitor !== 'string' || JSON.stringify(current) !== context.controlAdmission.monitor) throw Error('MONITOR_MIRROR_SOURCE_CHANGED');
    if (current.enabled === args.enabled) return { saved: false, applied: false, notice: '监控总开关未改变' };
    // The repository merges this one field at its serialized commit boundary.
    // Concurrent appearance/output edits must never be replaced by an old snapshot.
    await gate();
    const scope = deps.scope();
    // Do not tie a committed setting to the sidebar's visibility or connection.
    if (!scope) throw Error('MONITOR_MIRROR_POWER_NOT_READY');
    const receipt: { preferences?: MonitorOutputPreferences; commit?: ReturnType<typeof acceptCommit> } = {};
    try {
      await deps.save(args.enabled, permit, preferences => {
        receipt.preferences = preferences;
        if (deps.allowed()) receipt.commit = acceptCommit();
      });
      const committed = receipt.preferences;
      const commit = receipt.commit;
      if (!committed) throw Error('MONITOR_MIRROR_SAVE_UNCONFIRMED');
      const latest = await deps.read();
      if (JSON.stringify(latest) !== JSON.stringify(committed))
        return { saved: true, applied: false, pending: true, notice: '监控总开关已保存；较新的监控选择由 YMCC 处理' };
      if (!deps.allowed()) throw Error('YMCC 监控入口已结束');
      const current = () => !!commit?.current() && deps.scope() === scope && permit.current();
      if (!current()) {
        commit?.continueSaved(committed);
        return { saved: true, applied: false, pending: true, notice: '监控总开关已保存；等待当前电源状态确认后应用' };
      }
      const result = await deps.apply(committed, permit, current);
      if (result.ok) await gate();
      if (!current()) {
        if (deps.allowed()) commit?.continueSaved(committed);
        return { saved: true, applied: false, pending: true, notice: '监控总开关已保存，显示状态待确认' };
      }
      return { saved: true, applied: result.ok, pending: !result.ok,
        notice: result.ok ? args.enabled ? '监控总开关已开启' : '监控总开关已关闭' : '监控总开关已保存；显示状态待确认：' + result.reason };
    } catch (error) {
      if (!receipt.preferences) throw error;
      if (!permit.current() || deps.scope() !== scope) receipt.commit?.continueSaved(receipt.preferences);
      return { saved: true, applied: false, pending: true, notice: '监控总开关已保存；显示状态待确认：' + (error instanceof Error ? error.message : String(error)) };
    }
  } };
}
