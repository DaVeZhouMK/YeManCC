<script setup lang="ts">
// 专属只记忆性能与锁帧；输入设置由全局及四模式统一拥有。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import GameProfileRemoveDialog from './GameProfileRemoveDialog.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { captureGameCustomProfileTarget } from '@/bridge/gameCustomProfileTarget';
import { detectedGameName, type DetectedGame } from '@/bridge/gamedetect';
import { gamePolicyKey } from '@/bridge/gamePolicyHysteresis';
import { getSettingsGeneration } from '@/bridge/settingsRepository';
import { captureKeyFeedbackPopupActivation, feedbackOnSwitch, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import {
  allowsGameCustomAutoMemory, createGameCustomProfile, isGameCustomAutoMemoryExcluded, loadGameCustomConfig, onGameCustomConfigChanged,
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
const loadedGeneration = ref<number>();
const configReady = computed(() => loadedGeneration.value !== undefined);
const busy = ref(false), removalError = ref('');
const removal = ref<{ target: GameCustomProfileTarget; gameName: string; revision: string; exclude: boolean; feedbackOrigin: KeyFeedbackScope | null; power: ReturnType<typeof captureSharedPowerPublicationPermit> } | null>(null);
const panel = ref<HTMLElement | null>(null);
const key = computed(() => props.game ? gamePolicyKey(props.game) : '');
const entry = computed(() => config.value.entries[key.value]);
const dedicated = computed(() => !!entry.value && entry.value.enabled !== false);
const gameAvailable = computed(() => !!props.game && !!key.value);
const gameName = computed(() => detectedGameName(props.game) || key.value || '未识别游戏');
const autoMemory = computed(() => config.value.autoMemory === true);
const excluded = computed(() => isGameCustomAutoMemoryExcluded(config.value, key.value));
const unknownExclusionFormat = computed(() => config.value.autoMemoryExcluded !== undefined && !Array.isArray(config.value.autoMemoryExcluded));
const autoMemoryNotice = computed(() => autoMemory.value && unknownExclusionFormat.value
  ? '拒绝名单格式不受此版本支持，自动添加已暂停；仍可手动添加或删除专属' : undefined);
let alive = false, loadRevision = 0, presentationRevision = 0, stopConfigListener: (() => void) | undefined;
let stopProfilePower: (() => void) | undefined;
let profileRead: AbortController | undefined;
let observedProfilePublication: string | undefined;

function announce(message = '', error = '') { if (alive) emit('status', { message, error }); }
const activePresentation = (revision: number) => alive && props.open && presentationRevision === revision;
function focusGlobalMode(revision: number, current?: () => boolean) {
  void nextTick(() => {
    if (!activePresentation(revision) || current?.() === false || removal.value || document.activeElement !== document.body) return;
    const element = panel.value?.querySelector<HTMLElement>('[data-gp-custom-remove]:not(:disabled)');
    if (element && isControlAvailable(element) && gamepadTargetInCurrentLayer(element)) focusGamepadElement(element);
  });
}
function retireProfileRead() {
  ++loadRevision;
  const previous = profileRead;
  profileRead = undefined;
  previous?.abort();
}
async function reload(access: 'ensure' | 'read-only' = 'ensure') {
  retireProfileRead();
  if (!alive || !props.open) return;
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return;
  const revision = loadRevision;
  const generation = getSettingsGeneration();
  const read = profileRead = new AbortController();
  const current = () => alive && props.open && revision === loadRevision && permit?.current() !== false;
  try {
    const loaded = await loadGameCustomConfig(permit ? 'read-only' : access, { displayCurrent: current, signal: read.signal, requireReady: true });
    if (current()) {
      if (generation !== getSettingsGeneration()) {
        loadedGeneration.value = undefined;
        void reload('read-only');
        return;
      }
      config.value = loaded;
      loadedGeneration.value = generation;
    }
  } catch (error) {
    if (current()) announce('', `读取专属配置失败：${(error as Error).message}`);
  } finally {
    if (profileRead === read) profileRead = undefined;
  }
}
function reconcileProfilePower() {
  if (removal.value?.power?.current() === false) removal.value = null;
  const permit = captureSharedPowerPublicationPermit();
  const publication = permit ? `${permit.operationKey}:${permit.wire.powerPublicationRevision}` : undefined;
  if (permit && observedProfilePublication === publication) return;
  observedProfilePublication = publication;
  loadedGeneration.value = undefined;
  entryPress = spacePress = undefined;
  if (!permit) {
    retireProfileRead();
    return;
  }
  if (props.open) void reload();
}
// A display read must not prevent reconciliation of an already committed profile.
async function readProfileAfterWrite(current: () => boolean) {
  for (let attempt = 0; attempt < 2 && current(); attempt++) {
    try {
      return await loadGameCustomConfig('read-only', { displayCurrent: current, requireReady: true });
    } catch {
      // Retry only the read, never the mutation or its hardware effects.
    }
  }
  // A newer publication owns its own readiness. Only retire this stale view.
  if (current()) loadedGeneration.value = undefined;
}
async function addProfile(event: MouseEvent) {
  if (busy.value || !props.open || !props.game || !key.value || dedicated.value) return;
  const restoreRevision = removalRevision.value;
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
  const ownsRead = () => current() && permit?.current() !== false;
  const confirmPower = async () => {
    if (permit && !await confirmSharedPowerPublication(permit))
      throw new Error('电源状态已变化，等待唤醒调度');
  };
  busy.value = true;
  let saved = false;
  try {
    saved = await createGameCustomProfile(target, name, {power:permit, admit:current, restoreRevision});
    if (ownsRead()) retireProfileRead();
    const revisionAtRead = loadRevision;
    const loaded = await readProfileAfterWrite(() => ownsRead() && revisionAtRead === loadRevision);
    await confirmPower();
    if (ownsRead() && revisionAtRead === loadRevision) {
      if (loaded) config.value = loaded;
      if (loaded && dedicated.value && saved && power && visible()) sendKeyFeedback('DefaultOk', button, power);
    }
    if (!saved) {
      if (ownsRead() && revisionAtRead === loadRevision) {
        if (loaded && dedicated.value) announce('当前游戏已有专属配置');
        else announce('', '专属配置状态未确认，请重新打开菜单');
      }
      return;
    }
    if (permit?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    const ownsRestore = () => getSettingsGeneration() === target.generation && permit?.current() !== false;
    if (!ownsRestore()) return;
    const owner = await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest:ownsRestore});
    await confirmPower();
    if (permit?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    if (ownsRead()) {
      if (revisionAtRead === loadRevision) {
        if (loaded && dedicated.value) announce(`${restoreRevision ? '已恢复' : '已添加'} ${name} 专属配置${owner === 'none' ? '，等待性能调度应用' : ''}`);
        else announce('', '专属配置已保存，界面状态未确认，请重新打开菜单');
      }
      emit('changed');
    }
  } catch (error) {
    if (!permit && current()) await reload('read-only');
    if (current()) announce('', `${saved ? '专属配置已保存，应用尚未完成' : '添加专属失败'}：${(error as Error).message}`);
  } finally {
    busy.value = false;
    release();
    if (hadFocus) void nextTick(() => {
      if (ownsRead() && visible() && isControlAvailable(button) && document.activeElement === document.body) focusGamepadElement(button);
    });
  }
}
function toggleAutoMemory(event: MouseEvent) {
  if (!acceptPress(event, 'auto')) return;
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return;
  return feedbackOnSwitch(event, !autoMemory.value, () => autoMemory.value,
    (enabled, accepted) => setAutoMemory(enabled, accepted, permit));
}
async function setAutoMemory(enabled: boolean, accepted: () => void, permit: ReturnType<typeof captureSharedPowerPublicationPermit>) {
  if (busy.value || permit?.current() === false) return;
  const button = panel.value?.querySelector<HTMLElement>('[data-gp-custom-auto-memory]');
  const hadFocus = button && document.activeElement === button;
  const generation = getSettingsGeneration();
  const presentation = presentationRevision;
  const current = () => activePresentation(presentation) && getSettingsGeneration() === generation;
  const ownsRead = () => current() && permit?.current() !== false;
  busy.value = true;
  let saved = false;
  try {
    await setGameCustomAutoMemory(enabled, generation, permit);
    saved = true;
    if (!current()) return;
    if (permit?.current() === false) throw new Error('电源状态已变化');
    retireProfileRead();
    const revisionAtRead = loadRevision;
    const loaded = await readProfileAfterWrite(() => ownsRead() && revisionAtRead === loadRevision);
    if (!current()) return;
    if (permit && !await confirmSharedPowerPublication({wire: permit.wire, current: ownsRead}))
      throw new Error('电源状态已变化');
    if (!ownsRead() || revisionAtRead !== loadRevision) return;
    if (!loaded) {
      announce('', '添加方式已保存，界面状态未确认，请重新打开菜单');
      return;
    }
    config.value = loaded;
    if (autoMemory.value === enabled) {
      accepted();
      announce(enabled ? (autoMemoryNotice.value || '已切换为自动添加，拒绝名单内的游戏除外') : '已切换为手动添加，由你手动添加专属');
    }
    emit('changed');
  } catch (error) {
    if (!permit && current()) await reload('read-only');
    if (current()) announce('', `${saved ? '添加方式已保存，界面状态未确认' : '保存添加方式未确认'}：${(error as Error).message}`);
  } finally {
    busy.value = false;
    if (hadFocus) void nextTick(() => {
      if (ownsRead() && !removal.value && document.activeElement === document.body &&
          isControlAvailable(button) && gamepadTargetInCurrentLayer(button)) focusGamepadElement(button);
    });
  }
}
// The same DOM button stays mounted across game and profile changes.
const removalRevision = computed(() => entry.value
  ? JSON.stringify([entry.value, config.value.rtss[key.value]]) : undefined);
const modes = ['profile', 'global'] as const;
type ProfileAction = typeof modes[number] | 'auto';
function captureEntryPress(action: ProfileAction) {
  return { action, presentation: presentationRevision, generation: getSettingsGeneration(), key: key.value,
    exclude: action === 'global' && allowsGameCustomAutoMemory(config.value, key.value),
    revision: action === 'auto' ? autoMemory.value : removalRevision.value };
}
type EntryPress = ReturnType<typeof captureEntryPress>;
let entryPress: EntryPress | undefined, spacePress: EntryPress | undefined;
function matchesEntryPress(press: EntryPress | undefined, action: ProfileAction) {
  return !!press && press.action === action && activePresentation(press.presentation) &&
    press.generation === getSettingsGeneration() && press.key === key.value &&
    (action !== 'global' || press.exclude === allowsGameCustomAutoMemory(config.value, key.value)) &&
    press.revision === (action === 'auto' ? autoMemory.value : removalRevision.value);
}
function entryKeyDown(event: KeyboardEvent, action: ProfileAction) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
  if (event.key === ' ' && !event.repeat) spacePress = captureEntryPress(action);
}
function releaseSpace(event: KeyboardEvent, action: ProfileAction) {
  if (!matchesEntryPress(spacePress, action)) event.preventDefault();
  spacePress = undefined;
}
function acceptPress(event: MouseEvent, action: ProfileAction) {
  if (!configReady.value || !alive || !props.open || busy.value) return false;
  if (loadedGeneration.value !== getSettingsGeneration()) {
    loadedGeneration.value = undefined;
    void reload('read-only');
    return false;
  }
  if (event.detail === 0) return true;
  const press = entryPress;
  entryPress = undefined;
  return matchesEntryPress(press, action);
}
function activateEntry(event: MouseEvent, mode: typeof modes[number]) {
  if (!acceptPress(event, mode) || !gameAvailable.value || removal.value) return;
  if (mode === 'global') {
    if (dedicated.value) requestRemoval(event);
  } else if (!dedicated.value) void addProfile(event);
}
function requestRemoval(event: MouseEvent) {
  const opener = event.currentTarget as HTMLElement;
  const revision = removalRevision.value;
  if (!alive || !props.open || busy.value || removal.value || !revision || !props.game ||
      !isControlAvailable(opener) || !gamepadTargetInCurrentLayer(opener)) return;
  const power = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !power) return;
  removalError.value = '';
  removal.value = {
    power,
    target: captureGameCustomProfileTarget(props.game, getSettingsGeneration()), gameName: gameName.value,
    revision,
    exclude: allowsGameCustomAutoMemory(config.value, key.value),
    feedbackOrigin: captureKeyFeedbackPopupActivation(event),
  };
}
function cancelRemoval() {
  if (busy.value || !removal.value) return;
  const request = removal.value;
  removal.value = null;
  focusGlobalMode(presentationRevision, request.power?.current);
}
async function confirmRemoval(accepted: () => boolean) {
  const request = removal.value;
  const presentation = presentationRevision;
  if (!request || busy.value || !activePresentation(presentation)) return;
  if (request.target.generation !== getSettingsGeneration()) {
    removal.value = null;
    loadedGeneration.value = undefined;
    void reload('read-only');
    return;
  }
  if (isNativeRuntime && !request.power?.current()) { cancelRemoval(); return; }
  const release = tryAcquireQuickAction('top-custom-profile-remove');
  if (!release) { removalError.value = '已有其它快捷操作正在执行，请稍候'; return; }
  busy.value = true; removalError.value = '';
  const sameSettings = () => getSettingsGeneration() === request.target.generation;
  const ownsRestore = () => sameSettings() && request.power?.current() !== false;
  const ownsDialog = () => sameSettings() && activePresentation(presentation) && removal.value === request;
  const ownsRead = () => ownsDialog() && request.power?.current() !== false;
  const confirmPower = async () => {
    if (request.power && !await confirmSharedPowerPublication(request.power))
      throw new Error('电源状态已变化，等待唤醒调度');
  };
  let deleted = false, returnFocus = false, restoreConfirmed = false;
  try {
    await removeGameCustomProfile(request.target, request.revision, request.power, request.exclude);
    deleted = true;
    // Keep the dialog available for its confirmation cue until the original power scope is verified.
    if (ownsRead()) retireProfileRead();
    const revisionAtRead = loadRevision;
    const loaded = await readProfileAfterWrite(() => ownsRead() && revisionAtRead === loadRevision);
    await confirmPower();
    if (ownsRead()) {
      if (loaded && revisionAtRead === loadRevision) {
        config.value = loaded;
        if (!entry.value) returnFocus = accepted();
      }
      removal.value = null;
    }
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    if (!sameSettings()) return;
    const owner = await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest: ownsRestore});
    await confirmPower();
    if (!sameSettings()) return;
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    restoreConfirmed = true;
    if (activePresentation(presentation)) {
      if (revisionAtRead === loadRevision) {
        if (loaded && !entry.value) announce(`已删除 ${request.gameName} 专属配置${owner === 'none' ? '，等待全局性能调度应用' : '，恢复全局性能设置'}`);
        else announce('', '专属配置已删除，界面状态未确认，请重新打开菜单');
      }
      emit('changed');
    }
  } catch (error) {
    if (sameSettings() && activePresentation(presentation)) {
      if (deleted) announce('', `专属配置已删除，恢复全局性能调度未完成：${(error as Error).message}`);
      else if (ownsDialog()) removalError.value = `删除专属失败：${(error as Error).message}`;
    }
  } finally {
    if (deleted && removal.value === request) removal.value = null;
    busy.value = false;
    release();
    if (returnFocus && restoreConfirmed) focusGlobalMode(presentation, ownsRestore);
  }
}
watch([() => props.open, key, () => props.game?.pid, () => props.game?.processCreated,
  () => props.game?.identityGeneration, () => props.game?.path], () => {
  ++presentationRevision;
  removal.value = null;
  if (props.open) void reload();
  else { loadedGeneration.value = undefined; retireProfileRead(); }
});
onMounted(() => {
  alive = true;
  stopConfigListener = onGameCustomConfigChanged(next => {
    if (!alive || !props.open) return;
    if (isNativeRuntime) void reload();
    else { retireProfileRead(); config.value = next; loadedGeneration.value = getSettingsGeneration(); }
  });
  if (isNativeRuntime) {
    stopProfilePower = onSharedPowerLifecycle(reconcileProfilePower, {
      observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true,
    });
    reconcileProfilePower();
  } else if (props.open) void reload();
});
onBeforeUnmount(() => { alive = false; retireProfileRead(); stopConfigListener?.(); stopProfilePower?.(); });
</script>

<template>
  <div ref="panel" class="custom-top-panel" data-gp-custom-panel>
    <div class="custom-top-entry-row">
      <div class="custom-profile-actions" role="group" :aria-label="gameName + ' 配置模式'">
        <button v-for="mode in modes" :key="mode" type="button"
          :disabled="busy || !configReady || !gameAvailable" data-gp-game-row="custom-entry"
          :data-gp-custom-entry="mode === 'profile' ? '' : undefined" :data-gp-custom-remove="mode === 'global' ? '' : undefined"
          :aria-pressed="configReady && gameAvailable ? (mode === 'profile') === dedicated : undefined"
          :title="mode === 'global' && dedicated ? '删除当前游戏专属配置并恢复全局'
            : mode === 'profile' && !dedicated && excluded ? '当前游戏已排除自动添加，点击恢复专属'
            : mode === 'profile' && entry && !dedicated ? '恢复已停用的专属配置' : undefined"
          data-key-feedback-own-cue
          @pointerdown="entryPress = captureEntryPress(mode)" @pointercancel="entryPress = undefined"
          @keydown="entryKeyDown($event, mode)" @keyup.space="releaseSpace($event, mode)" @blur="spacePress = undefined"
          @click.stop="activateEntry($event, mode)">{{ mode === 'profile' ? '专属模式' : '全局模式' }}<small
            v-if="mode === 'global' && !dedicated && excluded && autoMemory"> · 已排除</small></button>
      </div>
      <button type="button" class="custom-auto-memory"
          :disabled="busy || !configReady" :aria-pressed="configReady ? autoMemory : undefined" data-gp-custom-auto-memory data-gp-game-row="custom-entry" data-key-feedback-own-cue
          :title="autoMemoryNotice" :aria-description="autoMemoryNotice"
          @pointerdown="entryPress = captureEntryPress('auto')" @pointercancel="entryPress = undefined"
          @keydown="entryKeyDown($event, 'auto')" @keyup.space="releaseSpace($event, 'auto')" @blur="spacePress = undefined"
        @click.stop="toggleAutoMemory">{{ autoMemory ? '自动添加专属' : '手动添加专属' }}</button>
    </div>
    <GameProfileRemoveDialog v-if="removal" :game-name="removal.gameName" :auto-memory="removal.exclude" :busy="busy" :error="removalError" :feedback-origin="removal.feedbackOrigin"
      @cancel="cancelRemoval" @confirm="confirmRemoval" />
  </div>
</template>

<style scoped>
.custom-top-panel{min-width:0}
.custom-top-entry-row{display:grid;grid-template-columns:minmax(0,2fr) minmax(96px,1fr);gap:9px;min-width:0}
.custom-profile-actions,.custom-auto-memory{border:1px solid var(--border);border-radius:12px;background:var(--bg-input)}
.custom-profile-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;padding:4px}
button{min-width:0;min-height:37px;padding:0 3px;border:1px solid transparent;border-radius:9px;background:transparent;color:var(--text-dim);font:inherit;font-size:14px;font-weight:700;cursor:pointer}
button[aria-pressed="true"]{color:var(--text);border-color:var(--accent);background:color-mix(in srgb,var(--accent) 20%,var(--bg-input))}
button:is(:focus-visible,.focused){outline:2px solid var(--accent);outline-offset:-3px;box-shadow:none}
small{display:inline-block;font-size:11px}
button:disabled{opacity:.45;cursor:default}
</style>
