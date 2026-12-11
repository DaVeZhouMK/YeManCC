// Global CCD preference, independent of legacy CPU autostart and undervolt.
import { computed, reactive } from 'vue';
import { reportFrontendTrace } from '@/robust/frontendDiagnostics';
import { captureSharedPowerPublicationPermit } from './powerLifecycleState';
import { probeCcd, setCcdMode, type CcdProbe, type CcdSetReceipt } from './cpuctl';
import { assertSettingsGeneration, getSettingsGeneration, loadSettings, updateSettings } from './settingsRepository';

export const ccdState = reactive({
  capability: null as CcdProbe | null,
  mode: 0,
  savedMode: null as number | null,
  saveUnconfirmed: false,
  busy: false,
  receipt: null as CcdSetReceipt | null,
  notice: '',
  noticeError: false,
});
export const ccdControlAvailable = computed(() => ccdState.capability?.supported === true && ccdState.capability.available === true);
export const ccdAvailable = computed(() => ccdControlAvailable.value && ccdState.capability?.performanceSupported === true);
export const retryCurrentCcd = computed(() => ccdState.saveUnconfirmed ||
  (ccdState.savedMode !== null && ccdState.savedMode !== ccdState.mode) ||
  (ccdState.receipt?.mode === ccdState.mode && ccdState.receipt.applicationState !== 'applied'));
export const ccdOptions = computed(() => [
  { value: 0, label: 'CCD · 全部' },
  ...(ccdState.capability?.domains ?? []).map(d => ({
    value: d.index, label: `CCD · ${d.index}`, sub: `${d.logical} 个逻辑处理器`,
  })),
]);
// Only state changes produced by the existing page read are reported.
// No timer, new topology read, device write or saved-setting change.
let lastVisibility = '';
export function recordCcdVisibility(context: {scope:string;hybrid:boolean;visible:boolean}): void {
  const c = ccdState.capability;
  if (!c) return;
  const reason = context.visible ? 'visible' : context.hybrid ? 'page_hybrid' :
    context.scope === 'dedicated' ? 'dedicated_scope' :
    c.performanceReason || c.reason || (!c.supported || !c.available ? 'native_unavailable' : 'performance_unconfirmed');
  const trace = {schema:1,scope:context.scope,hybrid:context.hybrid,visible:context.visible,reason,
    readerRevision:c.readerRevision || '',multiCcdSource:c.multiCcdSource || '',
    supported:c.supported,available:c.available,performanceSupported:c.performanceSupported,
    logical:c.logical,l3Domains:c.l3Domains,masks:c.ccdMasks};
  const message = JSON.stringify(trace);
  if (lastVisibility === message) return;
  lastVisibility = message;
  reportFrontendTrace('cpu-ccd-visibility',trace);
}
let probe: Promise<void> | null = null;
let manualIntent = false;
let startupSettled = false;
let startupRestore: { current: () => boolean; done: Promise<void> } | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
function notify(text: string, error = false) {
  if (noticeTimer) clearTimeout(noticeTimer);
  ccdState.notice = text;
  ccdState.noticeError = error;
  noticeTimer = setTimeout(() => { ccdState.notice = ''; noticeTimer = undefined; }, 4000);
}
export async function refreshCcdRuntime(): Promise<void> {
  if (ccdState.busy) return;
  if (probe) return probe;
  const pending = probeCcd().then(capability => {
    ccdState.capability = capability;
    const mode = capability.lease?.active ? capability.lease.mode : 0;
    ccdState.mode = ccdOptions.value.some(o => o.value === mode) ? mode : 0;
    if (capability.available && ccdState.receipt?.mode !== ccdState.mode) ccdState.receipt = null;
  });
  probe = pending;
  try { await pending; } finally { if (probe === pending) probe = null; }
}
function validMode(mode: unknown): mode is number {
  return typeof mode === 'number' && Number.isInteger(mode) && mode >= 0 && mode <= 64;
}

/** Restore once per renderer, without replacing a live native lease. */
export async function restoreRememberedCcdMode(current: () => boolean): Promise<void> {
  if (startupSettled || manualIntent || !current()) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const generation = getSettingsGeneration();
  const currentScope = () => current() && permit.current() && generation === getSettingsGeneration();
  if (startupRestore) {
    const previous = startupRestore;
    if (previous.current()) return previous.done;
    await previous.done.catch(() => {});
    if (currentScope()) return restoreRememberedCcdMode(current);
    return;
  }
  const attempt = { current: currentScope, done: restoreCcdForStartup(currentScope, permit) };
  startupRestore = attempt;
  try { await attempt.done; }
  finally { if (startupRestore === attempt) startupRestore = null; }
}

async function restoreCcdForStartup(currentScope: () => boolean, permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) {
  const owns = () => !startupSettled && !manualIntent && !ccdState.busy && currentScope();
  const settings = await loadSettings({ requireReady: true });
  if (!owns()) return;
  const mode = settings.cpu.ccdMode;
  ccdState.savedMode = validMode(mode) ? mode : null;
  if (!validMode(mode) || mode === 0) { startupSettled = true; return; }
  await refreshCcdRuntime();
  if (!owns()) return;
  const capability = ccdState.capability;
  if (capability?.reason === 'power-transition' || capability?.reason === 'probe_failed') return;
  if (!ccdControlAvailable.value || !ccdOptions.value.some(o => o.value === mode) || capability?.lease?.active) {
    startupSettled = true;
    return;
  }
  ccdState.busy = true;
  try {
    const result = await setCcdMode(mode, permit);
    if (!currentScope()) return;
    startupSettled = true;
    if (result.ok && result.receipt) {
      ccdState.mode = mode;
      ccdState.receipt = result.receipt;
    }
  } finally {
    ccdState.busy = false;
  }
}

export async function selectCcdMode(value: number | string, admit = () => true): Promise<boolean> {
  if (ccdState.busy || !validMode(value) || !admit()) return false;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return false;
  const generation = getSettingsGeneration();
  const currentScope = () => permit.current() && generation === getSettingsGeneration();
  ccdState.busy = true;
  try {
    // Wait for an older read before writing, and keep startup from racing this choice.
    if (probe) await probe;
    if (!currentScope() || !admit() || !ccdControlAvailable.value || !ccdOptions.value.some(o => o.value === value)) return false;
    const sameApplied = value === ccdState.mode && (!ccdState.receipt || ccdState.receipt.applicationState === 'applied');
    if (sameApplied && !ccdState.saveUnconfirmed && (ccdState.savedMode === value || ccdState.savedMode === null)) return false;
    manualIntent = true;
    ccdState.notice = '';
    let receipt: CcdSetReceipt | null = null;
    if (!sameApplied) {
      const result = await setCcdMode(value, permit);
      if (!currentScope()) return false;
      if (!result.ok || !result.receipt) {
        notify(result.msg || 'CCD 调度未应用', true);
        return false;
      }
      receipt = result.receipt;
      ccdState.mode = value;
      ccdState.receipt = receipt;
      if (receipt.applicationState !== 'applied' && receipt.applicationState !== 'pending') {
        notify('CCD 请求已接受，但未确认应用，未保存', true);
        return false;
      }
    }
    const check = () => {
      assertSettingsGeneration(generation);
      if (!permit.current()) throw new Error('CCD power scope changed');
    };
    try {
      await updateSettings(settings => { settings.cpu.ccdMode = value; }, {}, {
        ...permit.wire, check, confirm: async () => check(),
      });
      if (generation !== getSettingsGeneration()) return false;
      ccdState.savedMode = value;
      ccdState.saveUnconfirmed = false;
    } catch {
      ccdState.saveUnconfirmed = true;
      notify('CCD 全局设置未确认保存，请重试', true);
      return false;
    }
    notify(receipt?.applicationState === 'pending' ? 'CCD 已保存，部分目标尚未确认' :
      receipt ? 'CCD 已保存，首轮目标亲和性已回读' : 'CCD 全局设置已保存');
    return receipt?.applicationState === 'applied' && currentScope() && admit();
  } catch {
    notify('CCD 调度请求失败，请重试', true);
    return false;
  } finally {
    ccdState.busy = false;
  }
}
