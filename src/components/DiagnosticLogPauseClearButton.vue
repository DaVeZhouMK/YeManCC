<script setup lang="ts">
import { getCurrentInstance, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import { gamepadTargetInCurrentLayer, isControlAvailable, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { focusGamepadElement } from '@/gamepad/focus';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import {
  captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation,
  createPopupKeyFeedback, sendKeyFeedback, type KeyFeedbackScope,
} from '@/bridge/keyFeedback';
import {
  deleteCurrentDiagnosticLogs, isDiagnosticLogMaintenanceBusy,
  DIAGNOSTIC_LOG_DELETE_SCOPE, DIAGNOSTIC_LOG_PRESERVED_SCOPE,
} from '@/bridge/diagnosticLogMaintenance';

const props = defineProps<{ active: boolean; disabled?: boolean }>();
const emit = defineEmits<{
  (event: 'busy-change', busy: boolean): void;
  (event: 'changed'): void;
  (event: 'status', status: string): void;
  (event: 'error', error: string): void;
}>();
const showConfirmation = ref(false);
const powerReady = ref(false);
const busy = ref(false);
const trigger = ref<HTMLButtonElement | null>(null);
const cancelButton = ref<HTMLButtonElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const feedback = createPopupKeyFeedback();
const descriptionId = 'diagnostic-log-delete-description-' + getCurrentInstance()!.uid;
let mounted = true;
let confirmationPermit: ReturnType<typeof captureSharedPowerPublicationPermit> = null;
let stopPower: (() => void) | undefined;

function unlisten(): void {
  window.removeEventListener('gp:page-command', pageCommand);
  window.removeEventListener('keydown', keydown, true);
}
function ownsDialog(): boolean {
  const target = panel.value;
  return props.active && showConfirmation.value && !!target?.isConnected &&
    topGamepadModal(document) === target && !openGamepadDropdown(target);
}
async function open(event: MouseEvent): Promise<void> {
  const opener = trigger.value;
  if (!props.active || props.disabled || showConfirmation.value || busy.value || isDiagnosticLogMaintenanceBusy() ||
      !opener || event.currentTarget !== opener || !isControlAvailable(opener) || !gamepadTargetInCurrentLayer(opener)) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const focused = document.activeElement;
  confirmationPermit = permit;
  showConfirmation.value = true;
  window.addEventListener('gp:page-command', pageCommand);
  window.addEventListener('keydown', keydown, true);
  await nextTick();
  if (confirmationPermit !== permit || !permit.current() || !ownsDialog()) return;
  feedback.show(panel.value, origin);
  if (document.activeElement === focused || document.activeElement === document.body) focusGamepadElement(cancelButton.value);
}
async function close(dismissed: boolean, origin: KeyFeedbackScope | null = null): Promise<void> {
  const owned = ownsDialog();
  const focused = document.activeElement;
  const restoreFocus = owned && (focused === document.body || !!panel.value?.contains(focused));
  feedback.close(dismissed && owned, origin);
  confirmationPermit = null;
  showConfirmation.value = false;
  unlisten();
  await nextTick();
  const opener = trigger.value;
  if (restoreFocus && props.active && mounted && !showConfirmation.value && document.activeElement === document.body &&
      opener && isControlAvailable(opener) && gamepadTargetInCurrentLayer(opener)) focusGamepadElement(opener);
}
function dismiss(event: MouseEvent): void {
  if (!busy.value && ownsDialog()) void close(true, captureKeyFeedbackPopupActivation(event));
}
function pageCommand(event: Event): void {
  if ((event as CustomEvent<{ action: string }>).detail?.action !== 'back' || event.defaultPrevented || !ownsDialog()) return;
  event.preventDefault();
  if (!busy.value) void close(true, captureKeyFeedbackGamepadPower());
}
function keydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || !ownsDialog()) return;
  event.preventDefault();
  event.stopPropagation();
  if (!busy.value) void close(true, captureKeyFeedbackActivationPower(event));
}
async function confirm(event: MouseEvent): Promise<void> {
  if (!ownsDialog() || props.disabled || busy.value || isDiagnosticLogMaintenanceBusy()) return;
  const permit = confirmationPermit;
  if (!permit?.current()) { await close(false); return; }
  const origin = captureKeyFeedbackPopupActivation(event);
  busy.value = true;
  emit('busy-change', true);
  emit('error', '');
  emit('status', '正在临时停写、删除当前日志并恢复原日志开关…');
  try {
    const result = await deleteCurrentDiagnosticLogs(permit);
    if (result.ok && confirmationPermit === permit && permit.current() && ownsDialog()) sendKeyFeedback('DefaultOk', panel.value, origin);
    emit('status', result.status);
    emit('error', result.error);
    if (result.changed) emit('changed');
  } finally {
    busy.value = false;
    emit('busy-change', false);
    if (mounted && showConfirmation.value) await close(false);
  }
}
watch(() => props.active, active => {
  if (!active) {
    stopPower?.(); stopPower = undefined; powerReady.value = false;
    if (showConfirmation.value) void close(false);
    return;
  }
  stopPower = onSharedPowerLifecycle(() => {
    powerReady.value = captureSharedPowerPublicationPermit() !== null;
    if (confirmationPermit && !confirmationPermit.current()) void close(false);
  }, {observeSuspendSerial:true, observeNotificationSequence:true, observePublicationRevision:true});
}, {immediate:true, flush:'sync'});
onBeforeUnmount(() => { mounted = false; stopPower?.(); confirmationPermit = null; feedback.close(false); unlisten(); });
</script>

<template>
  <button ref="trigger" type="button" class="diagnostic-log-delete-button" :disabled="disabled || busy || !powerReady"
    :aria-busy="busy" aria-haspopup="dialog" :aria-expanded="showConfirmation" data-key-feedback-own-cue @click="open">删除日志</button>
  <Teleport to="body">
    <div v-if="showConfirmation" class="diagnostic-log-delete-shade" @click.self="dismiss">
      <section ref="panel" class="diagnostic-log-delete-dialog" role="dialog" aria-modal="true" aria-label="删除当前诊断日志"
        :aria-describedby="descriptionId" :aria-busy="busy" data-gp-modal data-gp-page-lock>
        <h2><AppIcon name="warning" />删除当前诊断日志</h2>
        <div :id="descriptionId" class="diagnostic-log-delete-description">
          <p>临时停止写入并确认后，删除当前文件，再恢复原来的日志开关。原本关闭的开关会保持关闭。</p>
          <p><strong>{{ DIAGNOSTIC_LOG_DELETE_SCOPE }}</strong>。</p>
          <p>{{ DIAGNOSTIC_LOG_PRESERVED_SCOPE }}。</p>
          <p>删除不可撤销；暂停确认失败时不会删除，删除失败也会尝试恢复原开关。</p>
        </div>
        <p v-if="busy" role="status" aria-live="polite">正在处理，请稍候…</p>
        <div class="diagnostic-log-delete-actions">
          <button ref="cancelButton" type="button" :disabled="busy" data-gp-row="0" data-gp-col="0" data-key-feedback-own-cue @click="dismiss"><span class="controller-key" data-controller-key="B">B</span> 取消</button>
          <button type="button" class="diagnostic-log-delete-confirm" :disabled="disabled || busy"
            data-gp-row="0" data-gp-col="1" data-key-feedback-own-cue @click="confirm">确认删除</button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.diagnostic-log-delete-button{width:100%;height:34px;min-width:0;box-sizing:border-box;padding:0 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-input);color:var(--danger);font:inherit;font-size:14px;font-weight:600;white-space:nowrap;cursor:pointer}
.diagnostic-log-delete-button:hover:not(:disabled),.diagnostic-log-delete-confirm:hover:not(:disabled){border-color:var(--danger);background:color-mix(in srgb,var(--danger) 10%,var(--bg-input))}
.diagnostic-log-delete-button:disabled,.diagnostic-log-delete-actions button:disabled{opacity:.55;cursor:default}
.diagnostic-log-delete-shade{position:fixed;inset:0;z-index:1500;display:grid;place-items:center;padding:20px;box-sizing:border-box;background:rgba(0,0,0,.45)}
.diagnostic-log-delete-dialog{width:min(480px,100%);max-height:calc(100dvh - 40px);overflow:hidden;box-sizing:border-box;border:1px solid var(--border);border-radius:12px;padding:18px 20px;background:var(--bg-panel);box-shadow:0 16px 40px #0008;display:flex;flex-direction:column;gap:12px;color:var(--text)}
.diagnostic-log-delete-dialog h2{flex-shrink:0;margin:0;display:flex;align-items:center;gap:9px;font-size:17px}.diagnostic-log-delete-dialog h2 :deep(svg){width:20px;height:20px;color:var(--danger)}
.diagnostic-log-delete-description{display:grid;gap:8px;min-height:0;overflow-y:auto}.diagnostic-log-delete-dialog p{margin:0;font-size:14px;line-height:1.65;color:var(--text-dim)}.diagnostic-log-delete-dialog strong{color:var(--text)}
.diagnostic-log-delete-actions{flex-shrink:0;display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:3px}.diagnostic-log-delete-actions button{min-height:44px;border:1px solid var(--border);border-radius:9px;background:var(--bg-input);color:var(--text);font:inherit;font-size:14px;font-weight:600;cursor:pointer}.diagnostic-log-delete-actions .diagnostic-log-delete-confirm{color:var(--danger);border-color:color-mix(in srgb,var(--danger) 45%,transparent);background:color-mix(in srgb,var(--danger) 12%,var(--bg-input))}.diagnostic-log-delete-actions b{margin-right:5px}
</style>
