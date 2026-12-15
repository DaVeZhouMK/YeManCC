import { watch } from 'vue';
import type { Router } from 'vue-router';
import { getUiSetting, refreshUiScopedSwitch, setUiScopedSwitch, setUiSettings, uiSettingsLoaded } from '@/bridge/uiSettings';
import { invoke, isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { RADIAL_USER_AVAILABLE } from './availability';
import { radialTestingEnabled } from './testingState';
import type { startRadialHost } from './host';

type Permit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
const retired = () => Error('电源状态已变化，轮盘测试开关未确认');
let pending: Promise<void> = Promise.resolve();
let startHost: typeof startRadialHost | undefined;
let lifetime = 0;
let nativeEnabledAt: string | undefined;
let nativeDisableConfirmed = false;
let writing = false, readbackOwed = false;
let preferenceRead: { current: () => boolean; controller: AbortController } | undefined;

/** Serialize runtime admission; captured work cannot inherit the next Ready. */
export function syncRadialTestingPreference(original?: Permit): Promise<void> {
  const owner = lifetime;
  const permit = original ?? (isNativeRuntime ? captureSharedPowerPublicationPermit() : undefined);
  const current = () => owner === lifetime && (!isNativeRuntime || permit?.current() === true);
  if (!current()) return Promise.resolve();
  const next = pending.catch(() => {}).then(async () => {
    if (!current() || writing) return;
    if (readbackOwed && permit) {
      const read = { current, controller: new AbortController() };
      preferenceRead = read;
      try {
        await refreshUiScopedSwitch('radialTestingEnabled', permit, read.controller.signal);
      } catch (error) {
        if (read.controller.signal.aborted || !current()) return;
        throw error;
      } finally {
        if (preferenceRead === read) preferenceRead = undefined;
      }
      if (!current() || writing) return;
      readbackOwed = false;
    }
    const enabled = RADIAL_USER_AVAILABLE && getUiSetting('radialTestingEnabled');
    if (!enabled) radialTestingEnabled.value = false;
    if (enabled && !startHost) {
      startHost = (await import('./host')).startRadialHost;
      if (!current() || writing || !getUiSetting('radialTestingEnabled')) return;
    }
    if (isNativeRuntime && permit) {
      if (!enabled && nativeDisableConfirmed) return;
      if (enabled && nativeEnabledAt === permit.operationKey) {
        radialTestingEnabled.value = true;
        return;
      }
      nativeEnabledAt = undefined;
      nativeDisableConfirmed = false;
      const receipt = await invoke<{ok: boolean; enabled: boolean; reason?: string}>(
        'radial.testing.configure', { enabled, ...permit.wire }, { timeoutMs: 3000 });
      if (!current()) return;
      if (!receipt?.ok || receipt.enabled !== enabled) {
        radialTestingEnabled.value = false;
        throw Error(receipt?.reason || '轮盘测试通道未确认，请重试。');
      }
      nativeEnabledAt = enabled ? permit.operationKey : undefined;
      nativeDisableConfirmed = !enabled;
    }
    if (current() && !writing) radialTestingEnabled.value = enabled && getUiSetting('radialTestingEnabled');
  });
  pending = next;
  return next;
}
export async function setRadialTestingPreference(enabled: boolean, original?: Permit): Promise<void> {
  const owner = lifetime;
  const permit = original ?? (isNativeRuntime ? captureSharedPowerPublicationPermit() : undefined);
  if (writing) throw Error('轮盘测试开关保存中');
  if (isNativeRuntime && !permit?.current()) throw retired();
  writing = true;
  try {
    if (permit) {
      readbackOwed = true;
      const saved = await setUiScopedSwitch('radialTestingEnabled', enabled, { ...permit, current: () => owner === lifetime && permit.current() });
      if (!permit.current() || owner !== lifetime) throw retired();
      readbackOwed = false;
      if (saved !== enabled) throw Error('轮盘测试开关保存回读不一致');
    } else await setUiSettings({ radialTestingEnabled: enabled });
  } finally {
    writing = false;
    // If the successor was already published while the write was pending, it
    // may read back that durable state now, but never submit this gesture again.
    if (permit && !permit.current() && owner === lifetime) refreshRadialTesting();
  }
  if (owner !== lifetime || permit?.current() === false) throw retired();
  await syncRadialTestingPreference(permit);
  if (owner !== lifetime || permit?.current() === false) throw retired();
}
function refreshRadialTesting() {
  if (preferenceRead && !preferenceRead.current()) preferenceRead.controller.abort();
  if (!writing && uiSettingsLoaded()) void syncRadialTestingPreference().catch(error => console.warn('[radial-testing]', error));
}
export function startRadialTestingHost(router: Router): {stop(): void} {
  ++lifetime;
  let host: ReturnType<typeof startRadialHost> | null = null;
  const stopWatch = watch(radialTestingEnabled, enabled => {
    if (enabled && startHost) host ??= startHost(router);
    else {
      host?.stop(); host = null;
      if (router.currentRoute.value.path === '/radial') void router.replace('/settings');
    }
  }, {flush: 'sync', immediate: true});
  window.addEventListener('ui-settings:loaded', refreshRadialTesting);
  window.addEventListener('ui-settings:changed', refreshRadialTesting);
  const stopPower = isNativeRuntime ? onSharedPowerLifecycle(refreshRadialTesting, {
    observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true,
    onReadyRecheck: refreshRadialTesting,
  }) : undefined;
  refreshRadialTesting();
  return {stop() {
    const owner = ++lifetime;
    preferenceRead?.controller.abort();
    nativeDisableConfirmed = false;
    nativeEnabledAt = undefined;
    stopPower?.();
    stopWatch(); host?.stop(); host = null;
    radialTestingEnabled.value = false;
    window.removeEventListener('ui-settings:loaded', refreshRadialTesting);
    window.removeEventListener('ui-settings:changed', refreshRadialTesting);
    // Bare OFF is the original fail-safe cleanup, not an enable/replay grant.
    if (isNativeRuntime) pending = pending.catch(() => {}).then(async () => {
      if (owner === lifetime) await invoke('radial.testing.configure', {enabled:false}, {timeoutMs:3000}).catch(() => {});
    });
  }};
}
