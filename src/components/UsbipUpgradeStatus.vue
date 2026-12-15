<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, shallowRef } from 'vue';
import { invoke, on } from '@/bridge/ipc';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope } from '@/bridge/powerLifecycleState';
import { createUsbipUpgradeStatusController, unverifiedUsbipUpgradeStatus, usbipUpgradePresentation, usbipUpgradeHasError,
  USBIP_UPGRADE_READ_TIMEOUT_MS } from '@/bridge/usbipUpgradeStatus';

const props = defineProps<{ errorsOnly?: boolean }>();
const status = shallowRef(unverifiedUsbipUpgradeStatus());
const presentation = computed(() => usbipUpgradePresentation(status.value));
function observationPower() {
  const current = getSharedPowerLifecycle();
  const key = sharedPowerOperationKey(current), powerScope = sharedPowerWriteScope(current);
  const revision = current?.publicationRevision;
  if (current?.known !== true || current.scopeReadbackPending || !key || !powerScope ||
      revision === undefined || !Number.isSafeInteger(revision) || revision < 0) return null;
  return { key, requiresFreshReceipt: current.publicationAdmissionReused === true, wire:{powerScope, powerPublicationRevision:revision} };
}
const retiredObservation = Symbol('retired USBIP observation');
function currentObservation(value: unknown): boolean {
  if (value === retiredObservation) return false;
  const upgrade = (value as {usbipUpgrade?: {observationOnly?: unknown; observationPower?: {powerScope?: unknown; powerPublicationRevision?: unknown}}}|null)?.usbipUpgrade;
  if (upgrade?.observationOnly !== true) return true;
  const current = observationPower(), proof = upgrade.observationPower, scope = proof?.powerScope;
  return !!current && (!current.requiresFreshReceipt || (value as {usbipObservationFresh?: unknown}).usbipObservationFresh === true) &&
    proof?.powerPublicationRevision === current.wire.powerPublicationRevision &&
    Array.isArray(scope) && scope.length === 3 && current.wire.powerScope.every((part,index) => scope[index] === part);
}
const controller = createUsbipUpgradeStatusController({
  async read(signal) {
    const power = isUiVisible() ? observationPower() : null;
    const options = {signal,timeoutMs:USBIP_UPGRADE_READ_TIMEOUT_MS};
    if (!power) return invoke('gamepad.driverSetup.get', {cachedUsbip:true}, options);
    const result = await invoke('gamepad.driverSetup.get', {refreshUsbip:true,...power.wire}, options);
    const live = observationPower();
    return live?.key === power.key && live.wire.powerPublicationRevision === power.wire.powerPublicationRevision
      ? result : retiredObservation;
  },
  acceptObservation: currentObservation,
  subscribe: handler => on('gamepad.driverSetup', handler),
  isVisible: isUiVisible,
  watchVisibility: handler => onUiVisibilityChange(state => handler(state.visible)),
  watchRefresh: handler => {
    const stops = ['window.restored', 'window.maximized', 'window.summoned', 'window.focus'].map(event => on(event, handler));
    window.addEventListener('focus', handler);
    let prior = observationPower();
    stops.push(onSharedPowerLifecycle(() => {
      const next = observationPower();
      const newScope = next?.key !== prior?.key;
      if (!newScope && next?.wire.powerPublicationRevision === prior?.wire.powerPublicationRevision) return;
      prior = next;
      controller.powerObservationChanged(newScope, !!next);
    },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true}));
    return () => { for (const stop of stops) stop(); window.removeEventListener('focus', handler); };
  },
  changed: next => { status.value = next; },
});
onMounted(controller.start);
onActivated(controller.start);
onDeactivated(controller.stop);
onBeforeUnmount(controller.stop);
</script>

<template>
  <div v-if="!props.errorsOnly || usbipUpgradeHasError(status)" class="usbip-upgrade-status" :data-usbip-phase="status.phase" :data-usbip-tone="presentation.tone"
    role="status" aria-live="polite" aria-atomic="true">
    <strong>{{ presentation.title }}</strong>
    <p>{{ props.errorsOnly ? status.detail || presentation.description : presentation.description }}</p>
    <p v-if="!props.errorsOnly && (status.installedVersion || status.targetVersion)" class="usbip-upgrade-versions">
      <span v-if="status.installedVersion">已安装：{{ status.installedVersion }}</span>
      <span v-if="status.targetVersion">配套目标：{{ status.targetVersion }}</span>
    </p>
    <p v-if="!props.errorsOnly && status.detail" class="usbip-upgrade-detail">{{ status.detail }}</p>
  </div>
</template>

<style scoped>
.usbip-upgrade-status{display:grid;gap:4px;min-width:0;margin-top:10px;padding:8px 10px;border:1px solid transparent;border-radius:var(--radius-ctrl,8px);color:var(--text-dim,#aaa);font-size:11px;line-height:1.5;overflow-wrap:anywhere}
.usbip-upgrade-status strong{font-size:12px;font-weight:650;color:var(--text,#eee)}
.usbip-upgrade-status p{margin:0}
.usbip-upgrade-versions{display:flex;flex-wrap:wrap;gap:4px 16px}
.usbip-upgrade-detail{white-space:pre-wrap}
.usbip-upgrade-status[data-usbip-tone="progress"] strong,.usbip-upgrade-status[data-usbip-tone="success"] strong{color:var(--accent,#79baff)}
.usbip-upgrade-status[data-usbip-tone="warning"]{border-color:color-mix(in srgb,#f4a33d 35%,transparent);background:color-mix(in srgb,#f4a33d 7%,transparent)}
.usbip-upgrade-status[data-usbip-tone="warning"] strong{color:#ffc46b}
</style>
