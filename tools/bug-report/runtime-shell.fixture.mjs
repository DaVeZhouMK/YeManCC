import { h, onMounted } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import BugReportSettings from '../../src/components/BugReportSettings.vue';

const params = new URLSearchParams(location.search);
const route = params.get('route') || 'fixture-private-route';
export const router = createRouter({ history: createMemoryHistory(), routes: [
  { path: '/', name: route, component: { render: () => null } },
] });

export default {
  setup() {
    onMounted(() => {
      if (!params.has('stall')) window.dispatchEvent(new Event('app-startup-ready'));
    });
    return () => h('div', { class: 'app-content' }, [
      h(BugReportSettings),
      h('button', { id: 'fixture-vue-error', onClick() { throw new Error('fixture private Vue failure'); } }, 'Fixture Vue failure'),
    ]);
  },
};

export const readSettingsSection = async () => ({});
export const readKeyFeedbackConfig = async () => null;
export const getSettingsRecoveryState = () => ({ status: 'ready' });
export const saveSettingsSection = async () => { throw new Error('Unexpected fixture settings write'); };
