<script setup lang="ts">
import { computed, ref } from 'vue';
import { controllerFeatureStatuses, type OemInputUsage } from '@/bridge/controllerFeatureStatus';
const props = defineProps<{
  status: { text: string; detail: string; tone: 'on' | 'off' | 'warning' | 'pending' };
  gyroSupported: boolean; gyroEnabled: boolean; backButtons: number;
  physicalGyroSupported?: boolean | null;
  deckMotionCurrent?: boolean | null;
  physicalBackButtons?: number | null;
  physicalBackButtonsCaptured?: number | null;
  usage?: OemInputUsage | null; virtualEnabled?: boolean; persona?: string;
  header?: HTMLElement | null;
  linkEnabled?: boolean;
  toggleLink?: (event: MouseEvent) => void;
  observedKeys?: readonly string[];
}>();
const emit = defineEmits<{ 'inspect-keys': [] }>();
const selected = ref<string | null>(null);
function selectFeature(id: string): void {
  selected.value = selected.value === id ? null : id;
  if (selected.value && (id === 'back' || id === 'dedicated')) emit('inspect-keys');
}
const virtualLabel = computed(() => props.status.tone === 'on' ? '已开启' : props.status.text === '虚拟手柄-未开启' ? '已关闭' : props.status.text.replace(/^虚拟手柄[-－·\s]*/, '').replace('状态待确认', '待确认').replace('成功开启', '已开启').replace('Steam未开启实际无效', 'Steam未运行'));
const lights = computed(() => controllerFeatureStatuses({usage: props.usage, virtualEnabled: props.virtualEnabled === true,
  persona: props.persona || 'disabled', gyroSupported: props.gyroSupported, gyroEnabled: props.gyroEnabled,
  deckMotionCurrent: props.deckMotionCurrent, physicalGyroSupported: props.physicalGyroSupported, observedKeys: props.observedKeys}));
const detail = computed(() => lights.value.find(light => light.id === selected.value));
</script>
<template>
  <aside class="controller-feature-status" aria-label="手柄功能状态">
    <slot/>
    <Teleport :to="header || 'body'" :disabled="!header">
    <div class="controller-output-status" :data-tone="status.tone" role="status" :title="status.detail" :aria-label="'虚拟输出：' + virtualLabel">
      <i class="channel-led"/><span>虚拟输出</span><strong>{{ virtualLabel }}</strong>
    </div>
    </Teleport>
    <div class="controller-channel-list" :class="{linked:!!toggleLink}">
      <template v-for="light in lights" :key="light.id">
        <button v-if="light.id==='gyro' && toggleLink" type="button" class="controller-channel" data-feature="gyro"
          data-controller-ownership="virtualPadLink" data-key-feedback-own-cue
          :aria-pressed="linkEnabled" :data-tone="linkEnabled?'on':'off'" @click="toggleLink($event)">
          <i class="channel-led"/><span class="channel-name">{{linkEnabled?'陀螺仪联动开启':'陀螺仪联动关闭'}}</span>
        </button>
      <button v-else type="button" class="controller-channel" :data-feature="light.id" :data-tone="light.tone"
        :title="light.value + ' · ' + light.hint" :aria-label="light.name + '：' + light.value + '，' + light.hint" :aria-expanded="selected === light.id"
        @click="selectFeature(light.id)">
        <i class="channel-led"/><span class="channel-name">{{ light.name }}</span>
        <strong v-if="light.id !== 'gyro'" class="channel-count">{{ light.keyCount ?? '—' }}</strong>
      </button>
      </template>
    </div>
    <div v-if="detail" class="controller-channel-detail" role="status">
      <strong>{{ detail.name }} · {{ detail.value }}</strong>
      <p>{{ detail.hint }} · {{ detail.detail }}</p>
    </div>
  </aside>
</template>
<style scoped>
.controller-feature-status{
  display:grid;grid-template-columns:minmax(0,1fr);align-items:center;
  gap:5px;min-width:0;
}
.controller-channel-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;min-width:0}
.controller-channel,.controller-output-status{
  display:flex;justify-content:center;align-items:center;gap:6px;min-width:0;padding:0 4px;
  font-size:13px;line-height:1.3;color:var(--text-dim);
}
.controller-output-status{min-height:22px}
.controller-output-status strong{font-weight:600;overflow-wrap:anywhere}
.controller-channel{
  min-height:40px;color:var(--text);background:var(--bg-input);white-space:nowrap;
  border:1px solid var(--console-line);border-radius:8px;cursor:pointer;font-family:inherit;
}
.controller-channel:hover,.controller-channel[aria-expanded=true]{border-color:var(--accent)}
.channel-name{min-width:0;overflow:hidden;text-overflow:ellipsis}
.channel-count{flex:none;font-variant-numeric:tabular-nums;font-weight:600;color:var(--text-dim)}
.controller-channel[data-tone=on] .channel-count{color:var(--accent)}
.channel-led{width:8px;height:8px;flex:none;border-radius:50%;background:#677589}
[data-tone=on] .channel-led{background:var(--accent)}
[data-tone=warning] .channel-led{background:#f6bd65}
[data-tone=pending] .channel-led{background:transparent;box-shadow:inset 0 0 0 2px #879cb0}
.controller-output-status[data-tone=on]{color:var(--accent)}
.controller-output-status[data-tone=warning]{color:#f6bd65}
.controller-channel-detail{grid-column:1/-1;border-top:1px solid var(--console-line);padding:8px 2px 0;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.controller-channel-detail p{margin:3px 0 0;color:var(--text-dim)}
.controller-channel-list.linked{grid-template-columns:1fr 1fr 1.3fr}
</style>
