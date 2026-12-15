<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import Toggle from '@/components/Toggle.vue';
import { on } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReadyConfirmation, sharedPowerPublicationKey } from '@/bridge/powerLifecycleState';
import { getAutomaticSleepRecovery, getPendingAutomaticSleepRecoverySave, setAutomaticSleepRecovery, type AutomaticSleepRecoveryStatus } from '@/bridge/sleepRecovery';

const props = defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ (event: 'saving', value: boolean): void }>();
const enabled = ref(true); // default on; native stored user choice remains authoritative
const saving = ref(false);
const error = ref('');
const status = ref<AutomaticSleepRecoveryStatus | null>(null);
const description = computed(() => {
  if (error.value) return error.value;
  if (enabled.value && status.value?.phase === 'wake-proof-wait') return '尚未确认本轮唤醒，Steam 恢复暂未继续。';
  if (enabled.value && status.value?.reason === 'log-write-failed') return '本轮 Steam 恢复未确认，且诊断保存失败；请检查日志目录权限。';
  if (enabled.value && status.value?.phase === 'blocked' && status.value.reason === 'steam-overlay-focus-active-or-unknown') return 'Steam 浮层焦点活跃或状态不明，本轮输入恢复已停止。';
  if (enabled.value && status.value?.phase === 'blocked') return status.value.steamRecovery?.associationVerified ? 'Steam 游戏关联保留，但输入恢复未确认；诊断已留在后台日志。' : '本轮 Steam 恢复未确认，诊断已留在后台日志；不会重复启动游戏。';
  if (enabled.value && status.value?.phase === 'game-wait') return '正在等待原游戏睡眠暂停释放，再恢复 Steam 输入归属；不会解除手动暂停。';
  if (enabled.value && status.value?.phase === 'command-wait') return '正在等待 Steam 当前操作结束，随后继续核对原游戏状态。';
  if (enabled.value && status.value?.phase === 'session-wait') return '正在等待同一 Steam 会话重新就绪；原游戏未被替换，不会重开游戏或绕过账户校验。';
  if (enabled.value && status.value?.phase === 'settle-wait') return '正在等待 Steam 手柄重连并复查原游戏状态；短暂焦点匹配不会提前结束检查。';
  if (enabled.value && ['waiting', 'game-wait', 'session-wait', 'settle-wait', 'inspecting', 'confirm-wait', 'verifying'].includes(status.value?.phase || '')) return '正在后台核对原游戏与 Steam 输入归属，必要时返回原游戏并刷新大屏列表。';
  if (enabled.value && status.value?.steamInputRecovery?.contextMatched) return '本轮 Steam 原游戏输入归属已核对；实际游戏内手柄操作仍待实测确认。';
  if (enabled.value && status.value?.steamRecovery?.associationVerified) return '本轮 Steam 原游戏关联已核对，但手柄输入尚未确认；原因已保存在后台日志。';
  return '唤醒后核对原游戏与 Steam 输入归属';
});
let active = false;
const powerScope = ref<string>();
let read: { controller: AbortController; acceptRecheck: boolean; rechecked: boolean } | undefined;
let cancelConfirmation: (() => void) | undefined;
let statusReadPending = false;
let pendingSaveReadback: boolean | undefined;
let save: object | undefined;
let unsubscribe: (() => void) | undefined;
let stopPower: (() => void) | undefined;
let lastStatusRevision = 0;
const statusScopeKey = sharedPowerPublicationKey;
const currentScope = () => statusScopeKey(getSharedPowerLifecycle());
function statusIsFresh(value: AutomaticSleepRecoveryStatus): boolean {
  const revision = value.statusRevision;
  return revision === undefined ? lastStatusRevision === 0
    : Number.isSafeInteger(revision) && revision > lastStatusRevision;
}
function adoptDirectStatus(value: AutomaticSleepRecoveryStatus): void {
  lastStatusRevision = value.statusRevision ?? lastStatusRevision;
  // The preference is global, but the result belongs to one power generation.
  enabled.value = value.enabled;
  status.value = value.generation === getSharedPowerLifecycle()?.generation ? value : null;
}
function retireRead(): void {
  cancelConfirmation?.();
  cancelConfirmation = undefined;
  const owner = read;
  read = undefined;
  statusReadPending = false;
  pendingSaveReadback = undefined;
  owner?.controller.abort();
}
async function refresh(confirmOnFailure = false, fromConfirmation = false): Promise<void> {
  const scope = currentScope();
  if (!active || !scope || scope !== powerScope.value || saving.value || read) return;
  if (confirmOnFailure) statusReadPending = true;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const expectedAfterSave = pendingSaveReadback;
  const owner = read = { controller: new AbortController(), acceptRecheck: !fromConfirmation, rechecked: false };
  // The confirmation that launched the read also fans out to this subscriber.
  if (fromConfirmation) queueMicrotask(() => { owner.acceptRecheck = true; });
  let retry = false;
  try {
    const value = await getAutomaticSleepRecovery(permit, owner.controller.signal);
    if (read !== owner || currentScope() !== scope) return;
    if (!value.ok) throw new Error('自动修复状态暂未确认');
    if (!statusIsFresh(value)) return;
    adoptDirectStatus(value);
    statusReadPending = false;
    if (expectedAfterSave === undefined || value.enabled === expectedAfterSave) {
      pendingSaveReadback = undefined;
      error.value = '';
    }
  } catch (e) {
    if (read !== owner || currentScope() !== scope) return;
    if (expectedAfterSave === undefined) error.value = (e as Error).message;
    if (owner.rechecked) retry = true;
    else if (confirmOnFailure) {
      cancelConfirmation = requestSharedPowerLifecycleReadyConfirmation(confirmed => {
        cancelConfirmation = undefined;
        if (statusReadPending && statusScopeKey(confirmed) === scope && currentScope() === scope) void refresh(false, true);
      });
    }
  }
  finally {
    if (read === owner) {
      read = undefined;
      if (retry) void refresh();
    }
  }
}
async function change(value: boolean, accepted: () => void): Promise<void> {
  const scope = currentScope();
  if (!active || !scope || scope !== powerScope.value || saving.value || props.disabled || value === enabled.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  retireRead();
  const owner = save = {};
  let awaitingReceipt = true;
  saving.value = true; emit('saving', true); error.value = '';
  try {
    const result = await setAutomaticSleepRecovery(value, {}, permit);
    awaitingReceipt = false;
    if (save !== owner || currentScope() !== scope) return;
    if (!result.ok) throw new Error('自动修复开关保存失败，请重试。');
    if (!statusIsFresh(result)) return;
    adoptDirectStatus(result);
    if (result.enabled === value) accepted();
  } catch (e) { if (save === owner && currentScope() === scope) error.value = `${(e as Error).message}；请刷新确认开关状态。`; }
  finally {
    if (save === owner) {
      save = undefined;
      saving.value = false; emit('saving', false);
      if (currentScope() !== scope) void refresh(true);
      else if (awaitingReceipt) {
        pendingSaveReadback = value;
        void refresh(true);
      }
    }
  }
}
function activate(): void {
  if (active) return; active = true;
  const pending = getPendingAutomaticSleepRecoverySave();
  if (pending) {
    const owner = save = {};
    saving.value = true; emit('saving', true);
    const settled = () => {
      if (!active || save !== owner) return;
      save = undefined;
      saving.value = false; emit('saving', false);
      void refresh(true);
    };
    void pending.then(settled, settled);
  }
  unsubscribe = on<AutomaticSleepRecoveryStatus>('sleep.recovery-auto', value => {
    const power = getSharedPowerLifecycle();
    if (!active || saving.value || !power || !powerScope.value || statusScopeKey(power) !== powerScope.value) return;
    if (!statusIsFresh(value)) return;
    // The status identifies a recovery task, so a genuine settings update can
    // still carry an earlier task generation. Re-read it without retiring a current read.
    if (value.generation !== power.generation) {
      // A future task cannot advance the shared power scope. Ready will read it back.
      if (value.generation < power.generation) void refresh();
      return;
    }
    const expectedAfterSave = pendingSaveReadback;
    retireRead();
    adoptDirectStatus(value);
    if (expectedAfterSave !== undefined && value.enabled !== expectedAfterSave) {
      pendingSaveReadback = expectedAfterSave;
    } else {
      error.value = '';
    }
  });
  stopPower = onSharedPowerLifecycle(power => {
    const scope = statusScopeKey(power);
    if (scope === powerScope.value) return;
    powerScope.value = scope;
    retireRead(); status.value = null; error.value = '';
    if (scope) void refresh(true);
  }, {
    observeSuspendSerial: true,
    observeNotificationSequence: true,
    observePublicationRevision: true,
    onReadyRecheck(confirmed) {
      const scope = statusScopeKey(confirmed);
      if (!active || !statusReadPending || cancelConfirmation || !scope || scope !== powerScope.value || currentScope() !== scope) return;
      if (read) {
        if (read.acceptRecheck) read.rechecked = true;
      } else void refresh(false, true);
    },
  });
}
function deactivate(): void {
  active = false;
  retireRead(); save = undefined; powerScope.value = undefined;
  status.value = null;
  error.value = '';
  unsubscribe?.(); unsubscribe = undefined;
  stopPower?.(); stopPower = undefined;
  if (saving.value) emit('saving', false);
  saving.value = false;
}
onMounted(activate); onActivated(activate); onDeactivated(deactivate); onBeforeUnmount(deactivate);
</script>

<template>
  <div class="sleep-recovery-auto">
    <Toggle
      :model-value="enabled"
      label="睡眠唤醒 Steam 自动修复"
      :description="description"
      :disabled="disabled || saving || !powerScope"
      :commit="change"
    />
  </div>
</template>
