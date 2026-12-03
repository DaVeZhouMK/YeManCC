<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import Toggle from '@/components/Toggle.vue';
import { on } from '@/bridge/ipc';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReadyConfirmation, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';
import { getAutomaticSleepRecovery, getPendingAutomaticSleepRecoverySave, setAutomaticSleepRecovery, type AutomaticSleepRecoveryStatus } from '@/bridge/sleepRecovery';

const props = defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ (event: 'saving', value: boolean): void }>();
const enabled = ref(true); // default on; native stored user choice remains authoritative
const saving = ref(false);
const error = ref('');
const status = ref<AutomaticSleepRecoveryStatus | null>(null);
const description = computed(() => {
  if (error.value) return error.value;
  if (enabled.value && status.value?.reason === 'log-write-failed') return '本轮 Steam 恢复未确认，且诊断保存失败；请检查日志目录权限。';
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
let read: AbortController | undefined;
let cancelConfirmation: (() => void) | undefined;
let save: object | undefined;
let unsubscribe: (() => void) | undefined;
let stopPower: (() => void) | undefined;
const currentScope = () => sharedPowerOperationKey(getSharedPowerLifecycle());
function retireRead(): void {
  cancelConfirmation?.();
  cancelConfirmation = undefined;
  const owner = read;
  read = undefined;
  owner?.abort();
}
async function refresh(confirmOnFailure = false): Promise<void> {
  const scope = currentScope();
  if (!active || !scope || scope !== powerScope.value || saving.value || read) return;
  const owner = read = new AbortController();
  try {
    const value = await getAutomaticSleepRecovery(owner.signal);
    if (read !== owner || currentScope() !== scope) return;
    enabled.value = value.enabled; status.value = value; error.value = '';
  } catch (e) {
    if (read !== owner || currentScope() !== scope) return;
    error.value = (e as Error).message;
    if (confirmOnFailure) {
      cancelConfirmation = requestSharedPowerLifecycleReadyConfirmation(confirmed => {
        cancelConfirmation = undefined;
        if (sharedPowerOperationKey(confirmed) === scope && currentScope() === scope) void refresh();
      });
    }
  }
  finally { if (read === owner) read = undefined; }
}
async function change(value: boolean, accepted: () => void): Promise<void> {
  const scope = currentScope();
  if (!active || !scope || scope !== powerScope.value || saving.value || props.disabled || value === enabled.value) return;
  retireRead();
  const owner = save = {};
  saving.value = true; emit('saving', true); error.value = '';
  try {
    const result = await setAutomaticSleepRecovery(value);
    if (save !== owner || currentScope() !== scope) return;
    if (!result.ok) throw new Error('自动修复开关保存失败，请重试。');
    enabled.value = result.enabled; status.value = result;
    if (result.enabled === value) accepted();
  } catch (e) { if (save === owner && currentScope() === scope) error.value = `${(e as Error).message}；请刷新确认开关状态。`; }
  finally {
    if (save === owner) {
      save = undefined;
      saving.value = false; emit('saving', false);
      if (currentScope() !== scope) void refresh(true);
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
    if (!active || saving.value || !power || !powerScope.value || sharedPowerOperationKey(power) !== powerScope.value) return;
    // The status identifies a recovery task, so a genuine settings update can
    // still carry an earlier task generation. Re-read it without retiring a current read.
    if (value.generation < power.generation) { void refresh(); return; }
    retireRead(); status.value = value; enabled.value = value.enabled; error.value = '';
  });
  stopPower = onSharedPowerLifecycle(power => {
    const scope = sharedPowerOperationKey(power);
    if (scope === powerScope.value) return;
    powerScope.value = scope;
    retireRead(); status.value = null; error.value = '';
    if (scope) void refresh(true);
  }, { observeSuspendSerial: true, observeNotificationSequence: true });
}
function deactivate(): void {
  active = false;
  retireRead(); save = undefined; powerScope.value = undefined;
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
