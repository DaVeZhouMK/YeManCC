import { watch } from 'vue';
import type { Router } from 'vue-router';
import { getUiSetting, setUiSettings, uiSettingsLoaded } from '@/bridge/uiSettings';
import { invoke, isNativeRuntime } from '@/bridge/ipc';
import { RADIAL_USER_AVAILABLE } from './availability';
import { radialTestingEnabled } from './testingState';
import type { startRadialHost } from './host';

let pending: Promise<void> = Promise.resolve();
let startHost: typeof startRadialHost | undefined;
let lifetime = 0;
let nativeDisableConfirmed = false;
/** Serialize native admission with preference changes; stale enables never open UI. */
export function syncRadialTestingPreference(): Promise<void> {
  if (!getUiSetting('radialTestingEnabled')) radialTestingEnabled.value = false;
  const owner = lifetime;
  const next = pending.catch(() => {}).then(async () => {
    if (owner !== lifetime) return;
    const enabled = RADIAL_USER_AVAILABLE && getUiSetting('radialTestingEnabled');
    // Load the host before admitting native summons. Off never needs the host.
    if (enabled && !startHost) {
      startHost = (await import('./host')).startRadialHost;
      if (owner !== lifetime || !getUiSetting('radialTestingEnabled')) return;
    }
    if (isNativeRuntime) {
      // The first disable also retires native resources left by an older renderer.
      if (!enabled && nativeDisableConfirmed) return;
      nativeDisableConfirmed = false;
      const receipt = await invoke<{ok: boolean; enabled: boolean; reason?: string}>(
        'radial.testing.configure', {enabled}, {timeoutMs: 3000});
      if (owner !== lifetime) return;
      if (!receipt?.ok || receipt.enabled !== enabled) {
        radialTestingEnabled.value = false;
        throw new Error(receipt?.reason || '轮盘测试通道未确认，请重试。');
      }
      nativeDisableConfirmed = !enabled;
    }
    radialTestingEnabled.value = enabled && getUiSetting('radialTestingEnabled');
  });
  pending = next;
  return next;
}
export async function setRadialTestingPreference(enabled: boolean): Promise<void> {
  await setUiSettings({radialTestingEnabled: enabled});
  await syncRadialTestingPreference();
}
export function startRadialTestingHost(router: Router): {stop(): void} {
  let host: ReturnType<typeof startRadialHost> | null = null;
  const stopWatch = watch(radialTestingEnabled, enabled => {
    if (enabled && startHost) host ??= startHost(router);
    else {
      host?.stop(); host = null;
      if (router.currentRoute.value.path === '/radial') void router.replace('/settings');
    }
  }, {flush: 'sync', immediate: true});
  const changed = () => { void syncRadialTestingPreference().catch(error => console.warn('[radial-testing]', error)); };
  window.addEventListener('ui-settings:loaded', changed);
  window.addEventListener('ui-settings:changed', changed);
  if (uiSettingsLoaded()) changed();
  return {stop() {
    ++lifetime;
    nativeDisableConfirmed = false;
    stopWatch(); host?.stop(); host = null;
    radialTestingEnabled.value = false;
    window.removeEventListener('ui-settings:loaded', changed);
    window.removeEventListener('ui-settings:changed', changed);
    if (isNativeRuntime) void invoke('radial.testing.configure', {enabled:false}, {timeoutMs:3000}).catch(() => {});
  }};
}
