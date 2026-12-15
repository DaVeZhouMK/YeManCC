<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import Dropdown from '@/components/Dropdown.vue';
import { getPcieLinkSavings, setPcieLinkSavings, type PcieLinkSavingsLevel } from '@/bridge/pcieLinkSavings';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';

const options = [
  { value: 0, label: '关闭节能' },
  { value: 1, label: '中等电源节省量' },
  { value: 2, label: '最大电源节省量' },
];
const level = ref<PcieLinkSavingsLevel | ''>('');
const busy = ref(true);
const message = ref('');
const detail = (error: unknown) => error instanceof Error ? error.message : String(error);

const operationKey = () => {
  const state = getSharedPowerLifecycle();
  return state?.scopeReadbackPending ? undefined : sharedPowerOperationKey(state);
};
let mounted = false;
let pending = false;
type ViewScope = { key: string; readStarted: boolean; retiredPublication?: number };
type PowerPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let scope: ViewScope | undefined;
let stopPower: (() => void) | undefined;
const isCurrent = (owner: ViewScope) => mounted && scope === owner && operationKey() === owner.key;

function syncPower() {
  if (!mounted) return;
  const next = operationKey();
  if (next !== scope?.key) {
    scope = next === undefined ? undefined : { key: next, readStarted: false };
    level.value = '';
    message.value = '';
  }
  busy.value = pending || !scope?.readStarted;
  if (!pending && scope && !scope.readStarted) {
    const permit = captureSharedPowerPublicationPermit();
    if (permit?.operationKey === scope.key && permit.current() &&
        permit.wire.powerPublicationRevision !== scope.retiredPublication) void readLevel(scope, permit);
  }
}

async function confirmReceipt(owner: ViewScope, permit: PowerPermit): Promise<boolean> {
  if (!isCurrent(owner) || !permit.current()) return false;
  const confirmed = await confirmSharedPowerPublication(permit);
  if (!isCurrent(owner)) return false;
  if (confirmed && permit.current()) return true;
  // The coordinator can discover a newer publication before distributing it.
  owner.retiredPublication = permit.wire.powerPublicationRevision;
  owner.readStarted = false;
  level.value = '';
  return false;
}

async function readLevel(owner: ViewScope, permit: PowerPermit) {
  owner.readStarted = true;
  pending = true;
  try {
    const result = await getPcieLinkSavings(permit);
    if (!await confirmReceipt(owner, permit) || !isCurrent(owner) || !permit.current()) return;
    if (!result.ok) message.value = `未能读取野蛮电源设置（错误 ${result.code}）`;
    else {
      level.value = result.level;
      if (result.ac !== result.level || result.dc !== result.level) message.value = `所选档位尚未写入两侧（AC ${result.ac} / DC ${result.dc}）`;
    }
  } catch (error) {
    if (isCurrent(owner) && permit.current()) message.value = detail(error);
  } finally {
    if (isCurrent(owner) && !permit.current()) owner.readStarted = false;
    pending = false;
    syncPower();
  }
}

onMounted(() => {
  mounted = true;
  stopPower = onSharedPowerLifecycle(syncPower, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  syncPower();
});
onBeforeUnmount(() => {
  mounted = false;
  stopPower?.();
});

async function select(value: string | number, accepted: () => void) {
  const owner = scope;
  if (busy.value || !owner || !isCurrent(owner) || (value !== 0 && value !== 1 && value !== 2)) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit || permit.operationKey !== owner.key) return;
  pending = true;
  busy.value = true;
  message.value = '';
  try {
    const result = await setPcieLinkSavings(value, permit);
    if (!await confirmReceipt(owner, permit) || !isCurrent(owner) || !permit.current()) return;
    if (!result.ok || result.ac !== value || result.dc !== value) {
      message.value = `未能设置 USB 节能（${result.stage}，错误 ${result.code}）` + (result.rollbackOk === false ? '；恢复原值失败' : '');
      return;
    }
    level.value = result.level;
    if (!result.saved) message.value = '电源方案已写入，但无法记住所选档位';
    if (result.applyError) message.value += `${message.value ? '；' : ''}未能重新应用野蛮电源（错误 ${result.applyError}）`;
    if (!message.value) {
      accepted();
      if (result.reactivated === false) message.value = '已保存，切换到野蛮系统电源后生效';
    }
  } catch (error) {
    if (isCurrent(owner) && permit.current()) message.value = detail(error);
  } finally {
    if (isCurrent(owner) && !permit.current()) {
      // The setting may have committed before the publication changed. Read it back once.
      owner.readStarted = false;
      level.value = '';
    }
    pending = false;
    syncPower();
  }
}
</script>

<template>
  <section class="card" aria-label="USB节能">
    <h3 class="card-title">USB节能</h3>
    <div class="pcie-savings-row">
      <span class="muted body">Wi-Fi、蓝牙外设供电控制［推荐最大电源节省量］</span>
      <Dropdown :model-value="level" :options="options" :disabled="busy" :commit="select" retry-current aria-label="USB节能档位" />
    </div>
    <p v-if="message" class="muted body" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.pcie-savings-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(9em, 36%); gap: 8px; align-items: center; }
</style>
