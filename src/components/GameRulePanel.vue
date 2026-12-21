<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { dialog, keyboard } from '@/bridge/api';
import AppIcon from '@/components/AppIcon.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { detectedGameName, type DetectedGame } from '@/bridge/gamedetect';
import { editGameRule, gameRuleNameFromPath, getGameRules, type GameRuleList, type GameRulesSnapshot } from '@/bridge/gameRules';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, feedbackOnGamepadReturn, sendKeyFeedback } from '@/bridge/keyFeedback';

const props = defineProps<{ game: DetectedGame | null; open: boolean }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'toggle'): void;
  (e: 'status', value: { message?: string; error?: string }): void;
  (e: 'changed', value: { kind: GameRuleList; value?: string; currentBlacklisted?: boolean }): void;
}>();

type EditorKind = 'blacklist' | 'whitelist';

const editorOpen = ref<EditorKind | null>(null);
const panel = ref<HTMLElement | null>(null);
const rules = ref<GameRulesSnapshot>({ blacklist: [], whitelist: [] });
const draft = ref('');
const busy = ref(false);
const ready = ref(false);
const reading = ref(false);
const pickerBusy = ref(false);
const error = ref('');
const message = ref('');
const editing = computed(() => busy.value || pickerBusy.value);
let ownerEpoch = 0, readEpoch = 0;

const currentRule = computed(() => {
  const raw = props.game?.path || props.game?.name || '';
  return raw ? gameRuleNameFromPath(raw) : '';
});
const currentLabel = computed(() => detectedGameName(props.game) || props.game?.name || '当前游戏');

function displayRuleName(value: string): string {
  if (value.startsWith('@exe:')) return value.slice(5);
  return value.includes('*') ? value : `${value}.exe`;
}

function status(messageText = '', errorText = ''): void {
  message.value = messageText;
  error.value = errorText;
  emit('status', { message: messageText, error: errorText });
}

async function loadRules(): Promise<void> {
  if (!props.open || reading.value) return;
  const read = ++readEpoch;
  const current = () => props.open && readEpoch === read;
  ready.value = false;
  reading.value = true;
  try {
    const snapshot = await getGameRules();
    if (current()) {
      rules.value = snapshot;
      ready.value = true;
      error.value = '';
    }
  } catch (e) {
    if (current()) status('', `读取黑白名单失败：${(e as Error).message}`);
  } finally {
    if (current()) reading.value = false;
  }
}

function canEdit(): boolean {
  if (editing.value) return false;
  if (ready.value) return true;
  void loadRules();
  return false;
}

function visibleOwner(target: HTMLElement): boolean {
  return target.isConnected && isControlAvailable(target) && gamepadTargetInCurrentLayer(target);
}

function captureRuleAction(event: MouseEvent | KeyboardEvent) {
  const button = event.currentTarget;
  if (!(button instanceof HTMLElement) || !visibleOwner(button)) return null;
  const owner = ownerEpoch;
  return { button, power: captureKeyFeedbackActivationPower(event), permit: captureSharedPowerPublicationPermit(),
    current: () => props.open && owner === ownerEpoch };
}
type RuleAction = NonNullable<ReturnType<typeof captureRuleAction>>;

function changePanel(event: MouseEvent, closing = false): void {
  const button = event.currentTarget;
  if (!(button instanceof HTMLElement) || !visibleOwner(button)) return;
  const power = captureKeyFeedbackActivationPower(event), next = !props.open;
  // A closing footer disappears; its surviving header owns this explicit fold.
  const target = closing ? panel.value?.querySelector<HTMLElement>('[data-gp-game-rules-entry]') : button;
  if (closing) emit('close');
  else emit('toggle');
  void nextTick(() => {
    if (power && target && props.open === next && visibleOwner(target)) sendKeyFeedback('DefaultOk', target, power);
  });
}

function openEditor(kind: EditorKind, event: MouseEvent): void {
  const action = captureRuleAction(event);
  if (!action || editing.value) return;
  ++ownerEpoch;
  editorOpen.value = editorOpen.value === kind ? null : kind;
  draft.value = '';
  error.value = '';
  if (action.power) sendKeyFeedback('DefaultOk', action.button, action.power);
  if (!ready.value) void loadRules();
}

async function writeRule(kind: GameRuleList, rule: string, present: boolean, action: RuleAction): Promise<void> {
  const permit = action.permit;
  if (!permit?.current() || !action.current() || !visibleOwner(action.button) || !canEdit()) return;
  const before = rules.value;
  if (before[kind].includes(rule) === present) return;
  const removedIndex = present ? -1 : before[kind].indexOf(rule);
  const release = tryAcquireQuickAction(`top-game-rule-${kind}`);
  if (!release) {
    status('', '已有其它快捷操作正在执行，请稍候');
    return;
  }
  ++readEpoch;
  busy.value = true;
  try {
    const result = await editGameRule(kind, rule, present, before, permit);
    if (!action.current() || !permit.current()) return;
    rules.value = result.snapshot;
    if (!present && !result.snapshot[kind].includes(rule)) void nextTick(() => restoreRemovedFocus(kind, removedIndex, action));
    if (result.status === 'conflict') {
      status('', '这条规则已被其他入口更改，请核对后重试');
      return;
    }
    if (result.status === 'unchanged') {
      status('名单未变更');
      return;
    }
    if (action.power && visibleOwner(action.button)) sendKeyFeedback('DefaultOk', action.button, action.power);
    if (present) draft.value = '';
    status(`已${present ? '添加' : '移除'}${kind === 'blacklist' ? '黑名单' : '白名单'}：${displayRuleName(rule)}`);
    emit('changed', {
      kind,
      value: rule,
      currentBlacklisted: present && kind === 'blacklist' && rule === currentRule.value,
    });
  } catch (e) {
    if (action.current()) {
      ready.value = false;
      if (permit.current()) status('', `保存名单失败：${(e as Error).message}`);
    }
  } finally {
    busy.value = false;
    release();
  }
}

function restoreRemovedFocus(kind: GameRuleList, removedIndex: number, action: RuleAction): void {
  if (!action.current() || !action.permit?.current() || editorOpen.value !== kind ||
      (document.activeElement !== action.button && document.activeElement !== document.body)) return;
  const editor = panel.value?.querySelector<HTMLElement>(`[data-gp-rule-editor-kind="${kind}"]`);
  if (!editor || !visibleOwner(editor)) return;
  const items = editor.querySelectorAll<HTMLElement>('[data-gp-rule-focus="rule-item"]');
  const next = items[Math.min(removedIndex, items.length - 1)] || editor.querySelector<HTMLElement>('[data-gp-rule-focus="manual-input"]');
  if (next) focusGamepadElement(next);
}

function toggleRule(kind: GameRuleList, rule: string, present: boolean, event: MouseEvent): void {
  const action = captureRuleAction(event);
  if (rule && action) void writeRule(kind, rule, present, action);
}

function saveDraft(kind: GameRuleList, raw: string, action: RuleAction, allowPath = false): void {
  const value = raw.trim();
  if (!value) return;
  if ((!allowPath && /[\\/]/.test(value)) || /[*?]/.test(value)) {
    status('', '请输入有效的进程名');
    return;
  }
  try {
    const rule = gameRuleNameFromPath(value.split(/[\\/]/).pop() || value);
    if (rule) void writeRule(kind, rule, true, action);
  } catch (e) { status('', (e as Error).message); }
}

function confirmDraft(event: MouseEvent | KeyboardEvent): void {
  const action = captureRuleAction(event);
  if (editorOpen.value && action && canEdit()) saveDraft(editorOpen.value, draft.value, action);
}

async function summonTouchKeyboard(event: FocusEvent): Promise<void> {
  if (!(event.currentTarget instanceof HTMLElement) || !visibleOwner(event.currentTarget)) return;
  // 点击/聚焦输入框时调用原生可见启动路径，确保 TabTip 真正出现在
  // WebView2 上层；shell.hidden 会把键盘启动到隐藏窗口，不能用于这里。
  await keyboard.open().catch(() => undefined);
}

async function chooseRuleExecutable(event: MouseEvent): Promise<void> {
  const action = captureRuleAction(event);
  const permit = action?.permit;
  if (!editorOpen.value || !action || !permit?.current() || !canEdit()) return;
  const kind = editorOpen.value;
  let picked: string | null;
  pickerBusy.value = true;
  try {
    picked = await dialog.openFile([
      { name: '可执行程序', extensions: ['exe'] },
    ], undefined, permit.wire);
  } catch (e) {
    if (action.current() && permit.current()) status('', `打开程序选择器失败：${(e as Error).message}`);
    return;
  } finally {
    pickerBusy.value = false;
  }
  if (picked && action.current() && permit.current() && visibleOwner(action.button)) saveDraft(kind, picked, action, true);
}

function focusOpenedBody(): void {
  const from = document.activeElement, owner = ownerEpoch;
  nextTick(() => {
    if (owner !== ownerEpoch || (document.activeElement !== from && document.activeElement !== document.body)) return;
    const first = panel.value?.querySelector<HTMLElement>(
      '[data-gp-game-rules-body] button:not(:disabled), [data-gp-game-rules-body] select:not(:disabled), [data-gp-game-rules-body] input:not(:disabled), [data-gp-game-rules-body] [tabindex]:not([tabindex="-1"])',
    );
    if (first && visibleOwner(first)) focusGamepadElement(first);
  });
}

function backOrigin() {
  return { from: document.activeElement, power: captureKeyFeedbackGamepadPower() };
}

type BackOrigin = ReturnType<typeof backOrigin>;
let rulesBack: BackOrigin | null = null;

function focusBack(target: HTMLElement | null, origin: BackOrigin): void {
  if (document.activeElement !== origin.from && document.activeElement !== document.body) return;
  feedbackOnGamepadReturn(target, focusGamepadElement, origin.power);
}

function restoreRulesEntry(origin: BackOrigin | null): void {
  const from = document.activeElement;
  const restore = from === document.body || panel.value?.contains(from);
  nextTick(() => {
    if (props.open) return;
    const entry = panel.value?.querySelector<HTMLElement>('[data-gp-game-rules-entry]') ?? null;
    if (origin) focusBack(entry, origin);
    else if (restore && entry && visibleOwner(entry) && (document.activeElement === from || document.activeElement === document.body))
      focusGamepadElement(entry);
  });
}

function outsidePanel(event:PointerEvent){
  if(props.open && !editing.value && !panel.value?.contains(event.target as Node)) emit('close')
}
onMounted(()=>document.addEventListener('pointerdown',outsidePanel,true))
onBeforeUnmount(()=>document.removeEventListener('pointerdown',outsidePanel,true))
function disableLeavingBody(el: Element): void {
  if (!(el instanceof HTMLElement)) return;
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
}

function onBack(): void {
  if (!props.open || !panel.value || topGamepadModal(document) !== panel.value) return;
  const origin = backOrigin();
  if (editorOpen.value) {
    ++ownerEpoch;
    const closingKind = editorOpen.value;
    const pid = props.game?.pid, processCreated = props.game?.processCreated;
    editorOpen.value = null;
    draft.value = '';
    error.value = '';
    message.value = '';
    if (!ready.value && !busy.value) void loadRules();
    nextTick(() => {
      if (!props.open || editorOpen.value || pid !== props.game?.pid || processCreated !== props.game?.processCreated) return;
      const editorButton = panel.value?.querySelector<HTMLElement>(
        `[data-gp-rule-focus="editor-${closingKind}"]`,
      ) ?? null;
      focusBack(editorButton, origin);
    });
    return;
  }
  rulesBack = origin;
  emit('close');
}

watch(() => [props.open, props.game?.pid, props.game?.processCreated, props.game?.path, props.game?.identityGeneration], (_next, previous) => {
  ++ownerEpoch;
  ++readEpoch;
  ready.value = false;
  reading.value = false;
  if (props.open) {
    rulesBack = null;
    editorOpen.value = null;
    draft.value = '';
    void loadRules();
    // The head is removed from the focus list while open. Move focus into the
    // body immediately so the next D-pad press cannot restart from page[0].
    focusOpenedBody();
  } else if (previous?.[0] === true) {
    const origin = rulesBack;
    rulesBack = null;
    restoreRulesEntry(origin);
  }
});

onMounted(() => {
  window.addEventListener('game-quick-rules-back', onBack);
});

onBeforeUnmount(() => {
  ++ownerEpoch;
  ++readEpoch;
  window.removeEventListener('game-quick-rules-back', onBack);
});
</script>

<template>
  <div
    ref="panel"
    class="game-rules-panel game-submenu-bubble"
    :class="{ expanded: open }"
    data-gp-game-rules
    :data-gp-modal="open ? 'game-rules' : undefined"
    :data-gp-menu-list="open && !editorOpen ? '' : undefined"
    :data-gp-expanded="open"
  >
    <button
      type="button"
      class="game-rules-head game-menu-steam-row"
      :class="{ active: open }"
      data-gp-game-rules-entry
      data-gp-game-row="rules-entry"
      :tabindex="open ? -1 : 0"
      :aria-expanded="open"
      data-key-feedback-own-cue
      @click.stop="changePanel($event)"
    >
      <div>
        <AppIcon name="list" class="game-rules-head-icon" />
        <strong>游戏黑 / 白名单</strong>
        <small>{{ open ? '正在编辑识别名单' : (currentRule ? currentLabel : '编辑识别游戏') }}</small>
      </div>
      <span class="game-rules-chevron" aria-hidden="true">{{ open ? '⌃' : '⌄' }}</span>
    </button>

    <!-- 与专属配置使用同一套二级气泡展开动画，避免打开时突然跳出。 -->
    <Transition name="custom-submenu-pop" @before-leave="disableLeavingBody">
      <div v-if="open" class="game-rules-body" data-gp-game-rules-body :aria-busy="reading || editing">
      <div v-if="currentRule" class="game-rule-actions game-rule-current-actions" data-gp-group="game-rule-current-actions">
        <button type="button" class="danger" data-gp-game-row="rules-current" data-gp-rule-focus="current-blacklist" data-key-feedback-own-cue @click="toggleRule('blacklist', currentRule, true, $event)">
          <AppIcon name="close" />加入黑名单<small>当前游戏</small>
        </button>
        <button type="button" class="allow" data-gp-game-row="rules-current" data-gp-rule-focus="current-whitelist" data-key-feedback-own-cue @click="toggleRule('whitelist', currentRule, true, $event)">
          <AppIcon name="check" />加入白名单<small>当前游戏</small>
        </button>
      </div>

      <div class="game-rule-actions game-rule-editor-actions" data-gp-group="game-rule-editor-actions">
        <button type="button" data-gp-game-row="rules-editor" data-gp-rule-focus="editor-blacklist" data-key-feedback-own-cue :class="{ active: editorOpen === 'blacklist' }" @click="openEditor('blacklist', $event)">
          <AppIcon name="list" />编辑黑名单<small>{{ rules.blacklist.length }} 项</small>
        </button>
        <button type="button" data-gp-game-row="rules-editor" data-gp-rule-focus="editor-whitelist" data-key-feedback-own-cue :class="{ active: editorOpen === 'whitelist' }" @click="openEditor('whitelist', $event)">
          <AppIcon name="list" />编辑白名单<small>{{ rules.whitelist.length }} 项</small>
        </button>
      </div>

      <div v-if="editorOpen" class="game-rule-dropdown" data-gp-group="game-rule-dropdown" data-gp-game-row="rules-dropdown" :data-gp-rule-editor-kind="editorOpen">
        <div class="game-rule-dropdown-head">
          <strong>编辑名单</strong>
          <small>{{ rules[editorOpen].length }} 项</small>
        </div>
        <div v-if="rules[editorOpen].length" class="game-rule-list">
          <button v-for="item in rules[editorOpen]" :key="`${editorOpen}-${item}`" type="button" class="game-rule-item" data-gp-game-row="rules-dropdown" data-gp-rule-focus="rule-item" data-key-feedback-own-cue :aria-label="`移除${editorOpen === 'blacklist' ? '黑名单' : '白名单'}规则 ${displayRuleName(item)}`" @click="toggleRule(editorOpen!, item, false, $event)">
            <span>{{ displayRuleName(item) }}</span>
            <AppIcon name="trash" />
          </button>
        </div>
        <div v-else class="game-rule-empty">暂无{{ editorOpen === 'blacklist' ? '用户黑名单' : '白名单' }}规则</div>
        <div class="game-rule-add-row">
          <input
            v-model="draft"
            data-gp-rule-focus="manual-input"
            data-gp-row="4"
            data-gp-col="0"
            type="text"
            placeholder="手动输入进程名按回车确认"
            @focus="void summonTouchKeyboard($event)"
            @keydown.enter.prevent="confirmDraft"
          />
          <button type="button" class="game-rule-confirm" data-gp-rule-focus="manual-confirm" data-gp-row="4" data-gp-col="1" data-key-feedback-own-cue @click="confirmDraft">确认</button>
        </div>
        <button type="button" class="game-rule-pick" data-gp-rule-focus="file-add" data-gp-row="5" data-gp-col="0" data-key-feedback-own-cue @click="chooseRuleExecutable"><AppIcon name="plus" />添加</button>
      </div>

      <div v-if="message || error" class="game-rules-message" :class="{ error: !!error }">{{ error || message }}</div>

      <div class="game-rules-bottom-actions" data-gp-group="game-rules-bottom-actions" data-gp-game-row="rules-footer">
        <button type="button" class="rules-close-bottom" data-gp-rule-focus="rules-close" data-key-feedback-own-cue @click="changePanel($event, true)"><span class="controller-key" data-controller-key="B">B</span>关闭页面</button>
      </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.game-submenu-bubble {
  display: block;
}
.game-rules-panel {
  display: block;
}
.game-rules-panel.expanded {
  display: block;
}
.game-rules-head {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 7px 9px;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: var(--radius-ctrl);
  background: var(--bg-input);
  box-shadow: 0 12px 30px rgba(0,0,0,.28);
  cursor: pointer;
}
.game-rules-head.game-menu-steam-row {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 54px;
  gap: 10px;
  padding: 10px 12px;
  border: 0;
  border-radius: var(--radius-ctrl);
  background: var(--bg-input);
}
.game-rules-head.active {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-input));
}
/* 手柄焦点：父气泡 overflow:hidden 会裁掉全局 .focused 的外发光，
 * 这里改用内描边，保证入口按钮选中态始终可见。 */
.game-rules-head.focused {
  box-shadow: inset 0 0 0 2px var(--accent), inset 0 0 10px color-mix(in srgb, var(--accent) 35%, transparent);
}
.game-rules-head > div { display: flex; align-items: center; gap: 7px; min-width: 0; }
.game-rules-head-icon { width: 15px; height: 15px; color: var(--accent); flex: 0 0 auto; }
.game-rules-chevron { width: 22px; color: var(--accent); font-size: 16px; line-height: 1; text-align: center; }
.custom-submenu-pop-enter-active, .custom-submenu-pop-leave-active {
  transition: opacity .16s ease, transform .16s ease;
  transform-origin: top center;
}
.custom-submenu-pop-enter-from, .custom-submenu-pop-leave-to {
  opacity: 0;
  transform: translateY(-5px) scale(.985);
}
.game-rules-body {
  display: grid;
  gap: 8px;
  margin: 8px 0 0;
  padding: 8px;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: var(--radius-ctrl);
  background: var(--bg-input);
  box-shadow: 0 16px 40px rgba(0,0,0,.4);
}
.game-rules-head strong { font-size: 13px; }
.game-rules-head small, .game-rule-dropdown-head small, .game-rule-empty { color: var(--text-dim); font-size: 10px; }
.game-rules-bottom-actions { display: flex; justify-content: flex-end; margin-top: 1px; }
.rules-close-bottom { min-height: 30px; padding: 5px 9px; border: 1px solid rgba(255,255,255,.08); border-radius: 7px; background: var(--bg-input); color: var(--text); font-size: 10px; cursor: pointer; }
.rules-close-bottom strong { margin-right: 4px; color: var(--danger); font-weight: 800; }
.rules-close, .game-rule-actions button, .game-rule-add-row button { min-height: 30px; padding: 5px 8px; border: 1px solid rgba(255,255,255,.08); border-radius: 7px; background: var(--bg-input); color: var(--text); font-size: 10px; cursor: pointer; }
.rules-close { flex: 0 0 auto; }
.game-rule-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  align-items: stretch;
}
.game-rule-actions button { width: 100%; min-width: 0; box-sizing: border-box; }
.game-rule-current-actions button,
.game-rule-editor-actions button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 10px;
  font-size: 11px;
  white-space: nowrap;
}
.game-rule-actions button.danger { color: var(--danger); }
.game-rule-actions button.allow { color: var(--ok); }
.game-rule-actions button.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.game-rule-actions button :deep(svg) { width: 14px; height: 14px; flex: 0 0 auto; margin: 0; vertical-align: initial; }
.game-rule-dropdown { display: grid; gap: 9px; padding: 13px; border: 1px solid rgba(255,255,255,.10); border-radius: 13px; background: color-mix(in srgb, var(--bg-solid) 34%, var(--bg-input)); box-shadow: inset 0 1px 0 rgba(255,255,255,.035); }
.game-rule-dropdown-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.game-rule-dropdown-head strong { font-size: 14px; font-weight: 800; letter-spacing: .01em; }
.game-rule-list { display: grid; gap: 3px; max-height: 170px; overflow-y: auto; padding: 2px 0; }
.game-rule-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 37px; padding: 6px 11px; border: 1px solid transparent; border-radius: 8px; background: color-mix(in srgb, var(--bg-input) 72%, transparent); color: var(--text); font: inherit; font-size: 11px; text-align: left; cursor: pointer; }
.game-rule-item span { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.game-rule-item :deep(svg) { width: 14px; height: 14px; color: var(--danger); flex: 0 0 auto; }
.game-rule-add-row { display: grid; grid-template-columns: minmax(0, 1fr) 66px; gap: 6px; align-items: stretch; }
.game-rule-add-row input { min-width: 0; width: 100%; height: 38px; min-height: 38px; box-sizing: border-box; padding: 7px 11px; border: 1px solid #2a3342; border-radius: 9px; background: var(--bg-input); color: var(--text); font-size: 11px; }
.game-rule-add-row button { display: inline-flex; align-items: center; justify-content: center; gap: 4px; box-sizing: border-box; height: 38px; min-height: 38px; }
.game-rule-confirm { width: 66px; min-width: 66px; height: 38px; min-height: 38px; border-radius: 9px; font-size: 11px; font-weight: 700; }
.game-rule-pick { display: inline-flex; align-items: center; justify-content: center; gap: 7px; width: 100%; min-height: 38px; padding: 7px 11px; border: 1px solid color-mix(in srgb, var(--accent) 48%, rgba(255,255,255,.10)); border-radius: 9px; background: color-mix(in srgb, var(--accent) 16%, var(--bg-input)); color: var(--accent); font: inherit; font-size: 12px; font-weight: 800; cursor: pointer; }
.game-rule-pick :deep(svg) { width: 15px; height: 15px; }
.game-rule-item.focused { border-color: color-mix(in srgb, var(--accent) 78%, transparent); background: color-mix(in srgb, var(--accent) 12%, var(--bg-input)); box-shadow: inset 0 2px 0 var(--accent), inset 0 -2px 0 var(--accent); }
.game-rule-item:focus-visible, .game-rule-pick:focus-visible, .game-rule-confirm:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.game-rules-message { color: var(--ok); font-size: 10px; line-height: 1.35; white-space: pre-line; }
.game-rules-message.error { color: var(--danger); }
button:disabled { opacity: .45; cursor: default; }
</style>
