import { invoke, IpcRemoteError, isNativeRuntime } from './ipc';
import { subscribeGameStatus } from './gamedetect';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope } from './powerLifecycleState';
import { createGameLogoConsumer, type GameLogoResult } from './gameLogoConsumer';
import { prepareHudUnderlayFile } from './monitorHudUnderlayImport';
import { normalizeHudUnderlayImage } from './monitorHudModel';
const consumer = createGameLogoConsumer({
  subscribeGame: subscribeGameStatus, now: Date.now,
  power: {
    current() {
      const state = getSharedPowerLifecycle();
      if (!isNativeRuntime || state?.known !== true || state.scopeReadbackPending) return null;
      const key = sharedPowerOperationKey(state), powerScope = sharedPowerWriteScope(state);
      const powerPublicationRevision = state.publicationRevision;
      return key && powerScope && powerPublicationRevision !== undefined && Number.isSafeInteger(powerPublicationRevision) && powerPublicationRevision >= 0
        ? { key, powerScope, powerPublicationRevision } : null;
    },
    subscribe(listener) {
      return isNativeRuntime ? onSharedPowerLifecycle(listener, { observeNotificationSequence: true, observeSuspendSerial: true }) : () => {};
    },
  },
  retryReadOnPublicationRetirement: error => error instanceof IpcRemoteError && error.message === 'media-power-transition',
  async read(executable, { powerScope, powerPublicationRevision }) {
    const raw = await invoke<GameLogoResult | null>('customSteamLibrary.gameLogo', { executable, powerScope, powerPublicationRevision }, { timeoutMs: 10000 });
    return raw && typeof raw.image === 'string' && raw.image.length <= 2800000 &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw.image) && typeof raw.revision === 'string' ? raw : null;
  },
  async prepare(image, current) {
    if (!current()) return null;
    const binary = atob(image.slice(image.indexOf(',') + 1)), bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const raster = await prepareHudUnderlayFile(new File([bytes], 'game-logo', { type: 'application/octet-stream' }), current);
    return raster === null || !current() ? null : normalizeHudUnderlayImage(raster);
  },
});
// Returning from the existing editor invalidates both missing and changed assets.
// No file watcher, disk scan, network lookup or extra game-detection schedule.
if (typeof window !== 'undefined') window.addEventListener('customSteamLibrary:closed', () => consumer.invalidate());
export const subscribeMonitorGameLogo = consumer.subscribe;
