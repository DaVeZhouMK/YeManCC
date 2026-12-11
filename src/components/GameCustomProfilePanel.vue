<script setup lang="ts">
// 专属只记忆性能与锁帧；输入设置由全局及四模式统一拥有。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import OverflowGameName from './OverflowGameName.vue';
import GameProfileRemoveDialog from './GameProfileRemoveDialog.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { captureGameCustomProfileTarget } from '@/bridge/gameCustomProfileTarget';
import { detectedGameName, type DetectedGame } from '@/bridge/gamedetect';
import { gamePolicyKey } from '@/bridge/gamePolicyHysteresis';
import { getSettingsGeneration } from '@/bridge/settingsRepository';
import { captureKeyFeedbackPopupActivation, feedbackOnSwitch, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import {
  createGameCustomProfile, isGameCustomAutoMemoryExcluded, loadGameCustomConfig, onGameCustomConfigChanged,
  removeGameCustomProfile, restorePerformanceScheduleIfConfigured, setGameCustomAutoMemory,
  type GameCustomConfig, type GameCustomProfileTarget,
} from '@/bridge/performanceSchedule';

const props = defineProps<{ game: DetectedGame | null; open: boolean }>();
const emit = defineEmits<{
  (e: 'status', value: { message?: string; error?: string }): void;
  (e: 'close'): void;
  (e: 'changed'): void;
}>();
const config = ref<GameCustomConfig>({ version: 1, entries: {}, rtss: {}, autoMemory: false });
const busy = ref(false), removalError = ref('');
const removal = ref<{ target: GameCustomProfileTarget; gameName: string; revision: string; feedbackOrigin: KeyFeedbackScope | null; power: ReturnType<typeof captureSharedPowerPublicationPermit> } | null>(null);
const panel = ref<HTMLElement | null>(null);
const key = computed(() => props.game ? gamePolicyKey(props.game) : '');
const entry = computed(() => config.value.entries[key.value]);
const gameAvailable = computed(() => !!props.game && !!key.value);
const gameName = computed(() => detectedGameName(props.game) || key.value || '未识别游戏');
const autoMemory = computed(() => config.value.autoMemory === true);
const excluded = computed(() => isGameCustomAutoMemoryExcluded(config.value, key.value));
const unknownExclusionFormat = computed(() => config.value.autoMemoryExcluded !== undefined && !Array.isArray(config.value.autoMemoryExcluded));
const autoMemoryNotice = computed(() => autoMemory.value && unknownExclusionFormat.value
  ? '拒绝名单格式不受此版本支持，自动添加已暂停；仍可手动添加或删除专属' : undefined);
const actionLabel = computed(() => entry.value ? '删除专属' : excluded.value ? '专属拒绝' : '添加专属');
const actionDescription = computed(() => entry.value ? '删除当前游戏专属配置' : excluded.value
  ? '当前游戏已拒绝自动添加；按下可手动恢复专属' : '添加当前游戏专属配置');
let alive = false, loadRevision = 0, presentationRevision = 0, stopConfigListener: (() => void) | undefined;

function announce(message = '', error = '') { if (alive) emit('status', { message, error }); }
const activePresentation = (revision: number) => alive && props.open && presentationRevision === revision;
function focusEntry(revision: number) {
  void nextTick(() => {
    if (!activePresentation(revision) || removal.value || document.activeElement !== document.body) return;
    const element = panel.value?.querySelector<HTMLElement>('[data-gp-custom-entry]:not(:disabled)')
      || panel.value?.querySelector<HTMLElement>('[data-gp-custom-auto-memory]:not(:disabled)');
    if (element && isControlAvailable(element) && gamepadTargetInCurrentLayer(element)) focusGamepadElement(element);
  });
}
async function reload(access: 'ensure' | 'read-only' = 'ensure') {
  const revision = ++loadRevision;
  try {
    const loaded = await loadGameCustomConfig(access);
    if (alive && props.open && revision === loadRevision) config.value = loaded;
  } catch (error) { if (revision === loadRevision) announce('', `读取专属配置失败：${(error as Error).message}`); }
}
async function addProfile(event: MouseEvent) {
  if (busy.value || !props.open || !props.game || !key.value || entry.value) return;
  const button = event.currentTarget as HTMLElement;
  const visible = () => {
    const modal = topGamepadModal(document);
    return button.isConnected && !button.closest('[hidden], [inert], [aria-hidden="true"]') &&
      button.getClientRects().length > 0 && getComputedStyle(button).visibility === 'visible' && (!modal || modal.contains(button));
  };
  if (!visible()) return;
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return;
  const power = captureKeyFeedbackPopupActivation(event), revision = presentationRevision;
  const hadFocus = document.activeElement === button;
  const release = tryAcquireQuickAction('top-custom-profile-create');
  if (!release) { announce('', '已有其它快捷操作正在执行，请稍候'); return; }
  const target = captureGameCustomProfileTarget(props.game, getSettingsGeneration()), name = gameName.value;
  const current = () => alive && props.open && revision === presentationRevision && getSettingsGeneration() === target.generation;
  busy.value = true;
  let saved = false;
  try {
    saved = await createGameCustomProfile(target, name, {power:permit, admit:current});
    if (saved && power && permit?.current() !== false && current() && visible()) sendKeyFeedback('DefaultOk', button, power);
    const loaded = await loadGameCustomConfig('read-only');
    if (current()) config.value = loaded;
    if (!saved) {
      if (current()) announce('当前游戏已有专属配置');
      return;
    }
    if (permit?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    const owner = await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest:permit?.current});
    if (permit?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    if (current()) {
      announce(`已添加 ${name} 专属配置${owner === 'none' ? '，等待性能调度应用' : ''}`);
      emit('changed');
    }
  } catch (error) {
    if (current()) await reload('read-only');
    if (current()) announce('', `${saved ? '专属配置已保存，应用尚未完成' : '添加专属失败'}：${(error as Error).message}`);
  } finally {
    busy.value = false;
    release();
    if (hadFocus) void nextTick(() => {
      if (current() && visible() && document.activeElement === document.body) focusGamepadElement(button);
    });
  }
}
function toggleAutoMemory(event: MouseEvent) {
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return;
  return feedbackOnSwitch(event, !autoMemory.value, () => autoMemory.value,
    (enabled, accepted) => setAutoMemory(enabled, accepted, permit));
}
async function setAutoMemory(enabled: boolean, accepted: () => void, permit: ReturnType<typeof captureSharedPowerPublicationPermit>) {
  if (busy.value || permit?.current() === false) return;
  const generation = getSettingsGeneration();
  const presentation = presentationRevision;
  const current = () => activePresentation(presentation) && getSettingsGeneration() === generation;
  busy.value = true;
  try {
    await setGameCustomAutoMemory(enabled, generation, permit);
    const loaded = await loadGameCustomConfig('read-only');
    if (!current()) return;
    config.value = loaded;
    // A new read may show persisted state; it cannot confirm the old gesture.
    if (permit?.current() !== false && autoMemory.value === enabled) {
      accepted();
      announce(enabled ? (autoMemoryNotice.value || '已切换为自动添加，拒绝名单内的游戏除外') : '已切换为手动添加，由你手动添加专属');
    }
    emit('changed');
  } catch (error) {
    if (current()) await reload('read-only');
    if (current()) announce('', `保存添加方式未确认：${(error as Error).message}`);
  } finally { busy.value = false; }
}
function requestRemoval(event: MouseEvent) {
  const opener = event.currentTarget as HTMLElement;
  if (!alive || !props.open || busy.value || removal.value || !entry.value || !props.game ||
      !isControlAvailable(opener) || !gamepadTargetInCurrentLayer(opener)) return;
  const power = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !power) return;
  removalError.value = '';
  removal.value = {
    power,
    target: captureGameCustomProfileTarget(props.game, getSettingsGeneration()), gameName: gameName.value,
    revision: JSON.stringify([entry.value, config.value.rtss[key.value]]),
    feedbackOrigin: captureKeyFeedbackPopupActivation(event),
  };
}
function cancelRemoval() { if (!busy.value && removal.value) { removal.value = null; focusEntry(presentationRevision); } }
async function confirmRemoval(accepted: () => boolean) {
  const request = removal.value;
  const presentation = presentationRevision;
  if (!request || busy.value || !activePresentation(presentation)) return;
  if (isNativeRuntime && !request.power?.current()) { cancelRemoval(); return; }
  const release = tryAcquireQuickAction('top-custom-profile-remove');
  if (!release) { removalError.value = '已有其它快捷操作正在执行，请稍候'; return; }
  busy.value = true; removalError.value = '';
  let deleted = false, returnFocus = false;
  try {
    await removeGameCustomProfile(request.target, request.revision, request.power);
    deleted = true;
    if (activePresentation(presentation) && removal.value === request) {
      returnFocus = request.power?.current() !== false && accepted();
      removal.value = null;
      const loaded = await loadGameCustomConfig('read-only');
      if (activePresentation(presentation)) config.value = loaded;
    }
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    const owner = await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest: request.power?.current});
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    if (activePresentation(presentation)) {
      announce(`已删除 ${request.gameName} 专属配置${owner === 'none' ? '，等待全局性能调度应用' : '，恢复全局性能设置'}`);
      emit('changed');
    }
  } catch (error) {
    if (activePresentation(presentation)) {
      if (deleted) announce('', `专属配置已删除，恢复全局性能调度未完成：${(error as Error).message}`);
      else removalError.value = `删除专属失败：${(error as Error).message}`;
    }
  } finally { busy.value = false; release(); if (returnFocus) focusEntry(presentation); }
}
watch(() => [props.open, props.game?.pid, props.game?.processCreated, props.game?.identityGeneration, props.game?.path], () => {
  ++presentationRevision;
  removal.value = null;
  if (props.open) void reload();
});
onMounted(() => {
  alive = true;
  stopConfigListener = onGameCustomConfigChanged(next => { if (alive) config.value = next; });
  if (props.open) void reload();
});
onBeforeUnmount(() => { alive = false; ++loadRevision; stopConfigListener?.(); });
</script>

<template>
  <div ref="panel" class="custom-top-panel" data-gp-custom-panel>
    <div class="custom-top-entry-row">
      <div class="custom-top-label">
        <AppIcon name="settings" aria-hidden="true" />
        <strong>专属配置</strong>
        <OverflowGameName class="custom-entry-game-name" :name="gameName" :interactive="false" />
      </div>
      <div class="custom-profile-actions" role="group" aria-label="专属配置操作和添加方式">
        <button type="button" class="custom-profile-action" :class="{ danger: !!entry || excluded }"
          :disabled="busy || !gameAvailable" data-gp-custom-entry data-gp-custom-remove data-gp-game-row="custom-entry"
          :aria-label="actionDescription" :title="excluded && !entry ? actionDescription : undefined"
          data-key-feedback-own-cue
          @click.stop="entry ? requestRemoval($event) : addProfile($event)">{{ actionLabel }}</button>
        <button type="button" class="custom-auto-memory" :class="{ active: autoMemory }"
          :disabled="busy" :aria-pressed="autoMemory" data-gp-custom-auto-memory data-gp-game-row="custom-entry" data-key-feedback-own-cue
          :title="autoMemoryNotice" :aria-description="autoMemoryNotice"
          @click.stop="toggleAutoMemory">{{ autoMemory ? '自动添加' : '手动添加' }}</button>
      </div>
    </div>
    <GameProfileRemoveDialog v-if="removal" :game-name="removal.gameName" :auto-memory="autoMemory && !unknownExclusionFormat" :busy="busy" :error="removalError" :feedback-origin="removal.feedbackOrigin"
      @cancel="cancelRemoval" @confirm="confirmRemoval" />
  </div>
</template>

<style scoped>
.custom-top-panel{min-width:0}
/* Keep both action slots fixed; only the game-name viewport may shrink and scroll. */
.custom-top-entry-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;min-width:0;padding:8px 10px;border-radius:var(--radius-ctrl);background:var(--bg-input)}
.custom-top-label{display:flex;align-items:center;gap:7px;min-width:0}
.custom-top-label :deep(svg){width:15px;height:15px;flex:none;color:var(--accent)}
.custom-top-label strong{flex:none;font-size:13px;white-space:nowrap}
.custom-entry-game-name{min-width:0;flex:1;color:var(--text-dim);font-size:12px}
.custom-profile-actions{display:grid;grid-template-columns:repeat(2,71px);border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:7px;overflow:hidden;background:color-mix(in srgb,var(--accent) 6%,var(--bg-input))}
.custom-profile-action,.custom-auto-memory{min-width:0;min-height:34px;padding:0 6px;border:0;border-radius:0;background:transparent;color:var(--text);font:inherit;font-size:13px;font-weight:700;white-space:nowrap;cursor:pointer}
.custom-profile-action{color:var(--accent)}
.custom-profile-action.danger{color:var(--danger);background:color-mix(in srgb,var(--danger) 8%,var(--bg-input))}
.custom-auto-memory{border-left:1px solid color-mix(in srgb,var(--accent) 35%,transparent);background:color-mix(in srgb,var(--accent) 12%,transparent)}
.custom-auto-memory.active{color:var(--accent)}
.custom-profile-actions button:is(:focus-visible,.focused){outline:2px solid var(--accent);outline-offset:-3px;box-shadow:none}
button:disabled{opacity:.45;cursor:default}
</style>
