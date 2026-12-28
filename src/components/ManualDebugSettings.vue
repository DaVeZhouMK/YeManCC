<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { invoke } from '@/bridge/ipc';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import Toggle from './Toggle.vue';

type Scope = { permanent: boolean; logs: boolean; messages: boolean };
const onlyAc = ref(true);
type Wake = { acOnlySupported?: boolean; acOnly?: boolean; enabled: boolean; planReady: boolean; ready: boolean; armed: boolean; seconds: number; restorePending: boolean };
const wakeErrors: Record<string, string> = {
  'wake-ac-required': '请接通交流电后重试。',
  'wake-window': '唤醒时间超出授权窗口，请重新开启插电测试。',
  'wake-power': '电源状态正在切换，请稍后重试。',
  'wake-plan': '请先切换到野蛮电源计划，并检查唤醒定时器设置。',
  'wake-policy': '系统策略不允许更改唤醒定时器。',
  'wake-read': '无法确认插电和电池供电时的唤醒设置。',
  'wake-backup': '未能备份原电源设置，已停止操作。',
  'wake-write': '未能应用唤醒设置，请检查电源计划。',
  'wake-unsupported': '系统未接受定时唤醒请求，请勿进行睡眠适配。',
  'wake-not-ready': '唤醒条件已变化，请重新安排定时唤醒。',
  'wake-already-armed': '已有唤醒定时器，请先取消。',
  'wake-disabled': '请先手动打开睡眠适配唤醒。',
  'wake-restore': '请先恢复原电源设置。',
};
type State = Partial<Scope> & { wake?: Wake; study?: boolean } & { enabled: boolean; needsRevoke?: boolean; requests?: number;
  message?: string; reply?: string; reason?: string };
const storageKey = 'ymcc.debug.preferences.v1';
function preferences(): Scope {
  try {
    const p = JSON.parse(localStorage.getItem(storageKey) || '{}');
    return { permanent: p.permanent === true, logs: p.logs === true, messages: p.messages === true };
  } catch { return { permanent: false, logs: false, messages: false }; }
}
const scope = ref(preferences());
const expanded = ref(false);
const state = ref<State | null>(null);
const busy = ref(false);
const hint = ref('');
const draft = ref('');
const saveError = ref(false);
watch(scope, ({permanent, logs, messages}) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ permanent, logs, messages }));
    saveError.value = false;
  } catch { saveError.value = true; }
}, { deep: true });
let timer: ReturnType<typeof setTimeout> | undefined;
let serial = 0;
let pausedRefresh = false;
function canPauseRefresh() {
  // Native status also retires expired wake timers. Keep that path running.
  const wake = state.value?.wake;
  return wake?.enabled === false && wake.armed === false && wake.restorePending === false;
}
function scheduleRefresh() {
  if (!isUiVisible() && canPauseRefresh()) {
    pausedRefresh = true;
    return;
  }
  timer = setTimeout(() => {
    timer = undefined;
    if (!isUiVisible() && canPauseRefresh()) pausedRefresh = true;
    else void request('state');
  }, 3000);
}
async function request(action: 'state'|'open'|'close'|'copy'|'reply'|'studyEnable'|'studyDisable'|'wakeEnable'|'wakeDisable'|'armWake'|'cancelWake') {
  clearTimeout(timer);
  timer = undefined;
  pausedRefresh = false;
  const epoch = ++serial;
  if (action !== 'state') { busy.value = true; hint.value = ''; }
  const args = action === 'wakeEnable' && onlyAc.value && state.value?.wake?.acOnlySupported === true ? { acOnly: true } :
    action === 'open' ? { ...scope.value } :
    action === 'reply' ? { message: state.value?.message, text: draft.value.trim() } : {};
  try {
    const result = await invoke<State>('debugSession.' + action, args, {timeoutMs: action === 'open' || action === 'wakeEnable' || action === 'studyEnable' ? 0 : 5000});
    if (epoch !== serial) return;
    if (typeof result?.enabled !== 'boolean') throw new Error();
    if (result.message !== state.value?.message || action === 'reply') draft.value = '';
    if (action === 'close' && !result.enabled) {
      scope.value.permanent = false;
      expanded.value = false;
      hint.value = result.needsRevoke ? '' : '已关闭，配对码已失效。';
    }
    state.value = result;
    if (result.enabled) {
      if (result.reason) hint.value = result.reason === 'cancelled' ? '已取消授权' : wakeErrors[result.reason] || '操作失败，请重试。';
      if (action === 'copy') hint.value = '配对码已复制，请仅交给信任的调试人员。';
      if (action === 'reply') hint.value = '已回复';
      scheduleRefresh();
    } else if (result.reason === 'cancelled') {
      hint.value = '已取消授权';
    }
    else if (result.reason) hint.value = '接口启动失败，请重试。';
  } catch {
    if (epoch !== serial) return;
    state.value = null;
    hint.value = '无法确认接口状态，可重试或立即关闭。';
  } finally { if (epoch === serial) busy.value = false; }
}
const unsubscribe = onUiVisibilityChange(({ visible }) => {
  if (!visible && timer !== undefined && canPauseRefresh()) {
    clearTimeout(timer);
    timer = undefined;
    pausedRefresh = true;
  } else if (visible && pausedRefresh) {
    void request('state');
  }
});
onBeforeUnmount(() => { ++serial; unsubscribe(); clearTimeout(timer); });
void request('state');
</script>
<template>
  <section class="debug-card" aria-label="调试接口">
    <div class="debug-row card-header-row">
      <h3 class="card-title">调试接口</h3>
      <span class="debug-state" :class="{live:state?.enabled}" role="status">
        {{ !state ? '待确认' : state.enabled ? '已开启' : state.needsRevoke ? '待撤销' : '已关闭' }}
      </span>
      <button v-if="state && !state.enabled && !state.needsRevoke" type="button" class="action-btn outline"
        :disabled="busy" :aria-expanded="expanded" @click="expanded=!expanded">{{ expanded ? '收起' : '设置权限' }}</button>
    </div>
    <p v-if="state?.needsRevoke" class="body debug-warning" role="alert">本次接口已停用，但无法确认永久授权已撤销。重启后可能恢复，请重试撤销。</p>
    <div v-if="state?.wake?.restorePending" class="debug-options" role="alert">
      <p class="body debug-warning">睡眠适配已关闭，原电源设置尚未恢复。请在系统就绪后重试。</p>
      <button type="button" class="action-btn outline" :disabled="busy" @click="request('wakeDisable')">重试恢复电源设置</button>
    </div>
    <template v-if="state && !state.enabled && !state.needsRevoke">
      <div v-if="expanded" class="debug-options">
        <p class="muted body">授权后，持有配对码的本机工具可在后台读取 YMCC 运行状态和更新进度。</p>
        <Toggle v-model="scope.logs" label="读取诊断日志" description="允许分段读取指定日志，可能含设备标识和路径。" :disabled="busy"/>
        <Toggle v-model="scope.messages" label="双向文字反馈" description="允许接收调试消息并手动回复。" :disabled="busy"/>
        <Toggle v-model="scope.permanent" label="永久授权" color="danger"
          description="记住此选择。确认授权后重启仍有效，关闭接口即撤销。睡眠设置调试仍需单独授权。" :disabled="busy"/>
        <button class="action-btn outline" type="button" :disabled="busy" @click="request('open')">开启调试接口</button>
      </div>
    </template>
    <template v-else>
      <template v-if="state?.enabled">
        <p class="body"><strong>{{ state.permanent ? '永久授权' : '仅本次运行' }}</strong> · 已处理 {{ state.requests }} 次请求</p>
        <p class="muted body">运行状态和更新进度{{ state.logs ? ' · 诊断日志' : '' }}{{ state.messages ? ' · 文字反馈' : '' }}</p>
        <p class="muted body">{{ state.permanent ? '重启后配对码仍有效，关闭即撤销。' : '退出或关闭后配对码失效。' }}远程软件可能同步剪贴板。</p>
        <Toggle v-if="typeof state.study === 'boolean'" :model-value="state.study" label="临时调试睡眠设置" color="danger" :disabled="busy"
          description="授权 15 分钟，允许调整睡眠模式、蓝牙、游戏暂停和重试。结束后尝试恢复原值，不会直接触发睡眠。"
          @update:model-value="value => request(value ? 'studyEnable' : 'studyDisable')" />
        <div v-if="state.wake && !state.wake.restorePending" class="debug-inbox">
          <Toggle v-if="state.wake.acOnlySupported && !state.wake.enabled" v-model="onlyAc" label="仅允许插电测试" :disabled="busy"
            description="只调整交流唤醒定时器，不改电池设置。拔电时不允许开始测试。" />
          <Toggle :model-value="state.wake.enabled" label="睡眠适配唤醒" color="danger" :disabled="busy"
            :description="(state.wake.enabled ? state.wake.acOnly : state.wake.acOnlySupported && onlyAc) ? '授权 15 分钟，只调整交流唤醒设置。到期后尝试恢复原值。' : '仅本次运行有效。允许野蛮电源计划在插电和电池供电时定时唤醒。'"
            @update:model-value="value => request(value ? 'wakeEnable' : 'wakeDisable')" />
          <template v-if="state.wake.enabled">
            <p v-if="!state.wake.planReady" class="body debug-warning">电源计划或唤醒设置已变化，睡眠适配已阻止。</p>
            <p v-else-if="!state.wake.armed" class="muted body">请先安排定时唤醒。此操作不会让设备进入睡眠。</p>
            <p v-else-if="state.wake.ready" class="body" role="status">睡眠适配检查通过 · 约 {{ state.wake.seconds }} 秒后尝试唤醒</p>
            <p v-else class="body debug-warning">请取消旧定时并重新安排，当前不允许睡眠适配。</p>
            <button type="button" class="action-btn outline" :disabled="busy || (!state.wake.armed && !state.wake.planReady)"
              @click="request(state.wake.armed ? 'cancelWake' : 'armWake')">{{ state.wake.armed ? '取消定时唤醒' : '安排 2 分钟后唤醒' }}</button>
          </template>
        </div>
        <div v-if="state.messages" class="debug-inbox">
          <p>{{ state.message || '等待调试消息' }}</p>
          <p v-if="state.reply">我的回复 · {{ state.reply }}</p>
          <div v-if="state.message" class="debug-row">
            <input v-model="draft" maxlength="180" aria-label="回复调试消息" placeholder="回复调试消息" />
            <button type="button" class="action-btn outline" :disabled="busy || !draft.trim()" @click="request('reply')">回复</button>
          </div>
        </div>
      </template>
      <div class="debug-actions">
        <button type="button" class="action-btn outline" :disabled="busy" @click="request('close')">{{ state?.needsRevoke ? '重试撤销' : state?.permanent ? '关闭并撤销授权' : '立即关闭' }}</button>
        <button v-if="state?.enabled" type="button" class="action-btn outline" :disabled="busy" @click="request('copy')">复制配对码</button>
        <button v-else type="button" class="action-btn outline" :disabled="busy" @click="request('state')">刷新状态</button>
      </div>
    </template>
    <p v-if="saveError" class="muted body">本次偏好未能保存</p>
    <p v-if="hint" class="muted body" role="status">{{ hint }}</p>
  </section>
</template>
<style scoped>
.debug-card{display:grid;min-width:0;gap:12px;margin-top:12px;padding:12px;background:var(--console-surface);border:1px solid var(--console-line);border-radius:11px;color:var(--text);font-size:14px}
.debug-card :is(h3,p){margin:0;overflow-wrap:anywhere;line-height:1.5}
.debug-row,.debug-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.debug-row h3{flex:1}
.debug-card .debug-row.card-header-row{margin-bottom:0}
.debug-card .card-header-row:only-child{border-bottom:0;padding-bottom:0}
.debug-options{display:grid;gap:8px}
.debug-warning{color:var(--danger,var(--text))}
.debug-state{font:inherit;color:var(--text-dim);border-radius:9px;border:1px solid var(--console-line);padding:7px 12px;background:var(--console-surface-alt)}
.debug-state.live{color:var(--accent);border-color:var(--accent);background:var(--accent-surface)}
.debug-card button:focus-visible,.debug-card button.focused{outline:2px solid var(--accent);outline-offset:2px}
.debug-inbox{display:grid;gap:8px;border-top:1px solid var(--console-line);padding-top:12px}
.debug-inbox input{flex:1;min-width:0;font:inherit;color:inherit;border-radius:8px;background:var(--console-surface-alt);border:1px solid var(--console-line);padding:9px}
</style>
