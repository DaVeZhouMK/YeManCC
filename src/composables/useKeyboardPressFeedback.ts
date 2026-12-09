import { onMounted, onBeforeUnmount, shallowRef, type Ref } from 'vue';
import { keyboardCodePattern } from '@/bridge/controllerShortcutRules';
import { createPressFeedback } from '@/bridge/controllerPressFeedback';
import { isNativeRuntime } from '@/bridge/ipc';
import { getSharedPowerLifecycle, isUiPowerReady, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';

export function useKeyboardPressFeedback(root: Ref<HTMLElement | null>) {
  const liveCodes = shallowRef<readonly string[]>([]), held = new Set<string>();
  const feedback = createPressFeedback(keys => { liveCodes.value = keys; });
  let scope: string | undefined;
  let stopPower: (() => void) | undefined, stopVisibility: (() => void) | undefined;
  function syncPower() {
    const state = getSharedPowerLifecycle();
    const next = !isNativeRuntime ? 'standalone' : state?.known === true && isUiPowerReady(state)
      ? [state.generation, state.suspendSerial, state.observedNotificationSequence, state.admissionRevision].join(':') : undefined;
    if (next !== scope) { scope = next; reset(); }
    return !!scope;
  }
  function down(event: KeyboardEvent) {
    if (!syncPower() || !isUiVisible() || !root.value?.getClientRects().length ||
        event.repeat || event.isComposing || !keyboardCodePattern.test(event.code)) return;
    held.add(event.code); feedback.accept([...held]);
  }
  function up(event: KeyboardEvent) {
    if (syncPower() && isUiVisible() && held.delete(event.code)) feedback.accept([...held]);
  }
  function reset() { held.clear(); feedback.reset(); }
  onMounted(() => {
    if (isNativeRuntime) stopPower = onSharedPowerLifecycle(syncPower, { observeSuspendSerial: true, observeNotificationSequence: true });
    stopVisibility = onUiVisibilityChange(state => { if (!state.visible) reset(); });
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', reset);
  });
  onBeforeUnmount(() => {
    stopPower?.(); stopVisibility?.();
    window.removeEventListener('keydown', down, true);
    window.removeEventListener('keyup', up, true);
    window.removeEventListener('blur', reset);
    reset();
  });
  return liveCodes;
}
