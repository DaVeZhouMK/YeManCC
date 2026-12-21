// Global CCD preference, independent of legacy CPU autostart and undervolt.
import { computed, reactive, watch } from 'vue';
import { reportFrontendTrace } from '@/robust/frontendDiagnostics';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from './powerLifecycleState';
import { probeCcd, setCcdMode, type CcdProbe, type CcdSetReceipt } from './cpuctl';
import { assertSettingsGeneration, getSettingsGeneration, loadScopedSettings, onSettingsCacheCleared, updateSettings } from './settingsRepository';

export const ccdState = reactive({
  capability: null as CcdProbe | null,
  mode: 0,
  // Undefined until read; null means a confirmed implicit all-cores default.
  savedMode: undefined as number | null | undefined,
  saveUnconfirmed: false,
  busy: false,
  receipt: null as CcdSetReceipt | null,
  notice: '',
  noticeError: false,
});
export const ccdControlAvailable = computed(() => ccdState.capability?.supported === true && ccdState.capability.available === true);
export const ccdAvailable = computed(() => ccdControlAvailable.value && ccdState.capability?.performanceSupported === true);
function matchesSavedMode(mode: number) {
  return ccdState.savedMode !== undefined && (ccdState.savedMode ?? 0) === mode;
}
export const retryCurrentCcd = computed(() => ccdState.saveUnconfirmed ||
  !matchesSavedMode(ccdState.mode) ||
  (ccdState.receipt?.mode === ccdState.mode && ccdState.receipt.applicationState !== 'applied'));
function ccdModeLabel(mode: number) {
  const receipt = ccdState.receipt;
  const name = mode === 0 ? '全部' : String(mode);
  if (mode !== ccdState.mode && !ccdState.saveUnconfirmed && ccdState.savedMode === mode)
    return `CCD · ${name}（已保存）`;
  if (mode !== ccdState.mode || receipt?.mode !== mode || receipt.applicationState === 'applied')
    return `CCD · ${name}`;
  const status = receipt.applicationState === 'pending' ? '待确认' :
    receipt.applicationState === 'failed' ? '失败' : '未知';
  return `CCD${name} ${status}`;
}
export const ccdOptions = computed(() => [
  { value: 0, label: ccdModeLabel(0) },
  ...(ccdState.capability?.domains ?? []).map(d => ({
    value: d.index, label: ccdModeLabel(d.index), sub: `${d.logical} 个逻辑处理器`,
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
let probe: { current: () => boolean; controller: AbortController; done: Promise<void> } | null = null;
let manualIntent = false;
let manualSelection: Promise<void> | null = null;
let manualRevision = 0;
let startupSettled = false;
let failedSettingsGeneration: number | undefined;
let startupRestore: { current: () => boolean; settingsRead: AbortController; done: Promise<void> } | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let stopSavedModeWatch: (() => void) | undefined;
function trackSavedModeSource() {
  stopSavedModeWatch ??= onSettingsCacheCleared(() => {
    stopSavedModeWatch?.();
    stopSavedModeWatch = undefined;
    // Only the save acknowledgement belongs to the retired settings directory.
    ccdState.savedMode = undefined;
    ccdState.saveUnconfirmed = false;
    ccdState.notice = '';
  });
}
function notify(text: string, error = false) {
  if (noticeTimer) clearTimeout(noticeTimer);
  ccdState.notice = text;
  ccdState.noticeError = error;
  noticeTimer = setTimeout(() => { ccdState.notice = ''; noticeTimer = undefined; }, 4000);
}
function retireStaleProbe(): void {
  const pending = probe;
  if (pending && !pending.current()) {
    probe = null;
    pending.controller.abort();
  }
}
function readCcdTopology(): Promise<void> {
  retireStaleProbe();
  if (probe) return probe.done;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return Promise.resolve();
  const controller = new AbortController();
  const generation = getSettingsGeneration();
  const current = () => !controller.signal.aborted && permit.current() && generation === getSettingsGeneration();
  const done = probeCcd(controller.signal).then(capability => {
    if (!current() || probe?.controller !== controller) return;
    ccdState.capability = capability;
    // An unavailable probe disables the control but cannot confirm an all-core lease.
    if (!capability.available || !capability.lease) return;
    const mode = capability.lease.active ? capability.lease.mode : 0;
    ccdState.mode = ccdOptions.value.some(o => o.value === mode) ? mode : 0;
    const receipt = ccdState.receipt;
    if (receipt && (receipt.mode !== ccdState.mode || receipt.generation !== capability.lease.generation)) {
      ccdState.receipt = null;
      if (!ccdState.saveUnconfirmed) ccdState.notice = '';
    }
  }).finally(() => {
    if (probe?.controller === controller) probe = null;
  });
  probe = { current, controller, done };
  return done;
}
export async function refreshCcdRuntime(): Promise<void> {
  if (!ccdState.busy) await readCcdTopology();
}
/** Read topology for each Ready publication while the Settings card is active. */
export function watchCcdSettingsTopology(): () => void {
  let observed: ReturnType<typeof captureSharedPowerPublicationPermit> = null;
  let pending = false;
  const readIfReady = () => {
    if (!pending || ccdState.busy || !observed?.current()) return;
    pending = false;
    void refreshCcdRuntime().catch(() => {});
  };
  const stopPower = onSharedPowerLifecycle(() => {
    retireStaleProbe();
    if (observed?.current()) return;
    observed = captureSharedPowerPublicationPermit();
    pending = observed !== null;
    readIfReady();
  }, { observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true });
  const stopBusy = watch(() => ccdState.busy, readIfReady);
  return () => { stopPower(); stopBusy(); };
}

function validMode(mode: unknown): mode is number {
  return typeof mode === 'number' && Number.isInteger(mode) && mode >= 0 && mode <= 64;
}

export function transientTopologyFailure(capability: CcdProbe | null) {
  return capability?.reason === 'power-transition' || capability?.reason === 'probe_failed' ||
    capability?.reason === 'invalid_lease' ||
    capability?.performanceReason === 'cache_size_query_failed' || capability?.performanceReason === 'cache_read_failed';
}

export function watchRememberedCcdStartup(current: () => boolean): () => void {
  let active = true;
  const restore = () => {
    void restoreRememberedCcdMode(() => active && current()).catch(() => {});
  };
  const stop = onSharedPowerLifecycle(restore, { observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true });
  // An existing page probe may recover before another Ready publication.
  // Re-enter the startup owner so it rechecks settings, power and the native lease.
  const stopRecovery = watch(() => ccdState.capability, (next, prior) => {
    if (startupSettled || manualIntent || ccdState.busy || !ccdControlAvailable.value || transientTopologyFailure(next)) return;
    if (failedSettingsGeneration === getSettingsGeneration() ||
        (ccdState.savedMode && transientTopologyFailure(prior))) restore();
  });
  return () => { active = false; stopRecovery(); stop(); };
}

/** Restore once per renderer, without replacing a live native lease. */
export async function restoreRememberedCcdMode(current: () => boolean): Promise<void> {
  retireStaleProbe();
  if (startupRestore && !startupRestore.current()) startupRestore.settingsRead.abort();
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
  const settingsRead = new AbortController();
  const attempt = { current: currentScope, settingsRead, done: restoreCcdForStartup(currentScope, permit, settingsRead.signal) };
  startupRestore = attempt;
  try { await attempt.done; }
  finally { if (startupRestore === attempt) startupRestore = null; }
}

async function restoreCcdForStartup(currentScope: () => boolean, permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, signal: AbortSignal) {
  const owns = () => !startupSettled && !manualIntent && !ccdState.busy && currentScope();
  let mode: number;
  for (;;) {
    if (!currentScope() || startupSettled || manualIntent) return;
    if (manualSelection) { await manualSelection; continue; }
    const revision = manualRevision;
    const check = () => {
      if (signal.aborted || !currentScope()) throw new Error('CCD startup settings read retired');
    };
    let settings;
    try { settings = await loadScopedSettings({ ...permit.wire, check, signal }); }
    catch (error) {
      if (currentScope()) {
        failedSettingsGeneration = getSettingsGeneration();
        throw error;
      }
      return;
    }
    if (revision !== manualRevision) continue;
    if (!owns()) return;
    failedSettingsGeneration = undefined;
    const saved = settings.cpu.ccdMode;
    trackSavedModeSource();
    ccdState.savedMode = validMode(saved) ? saved : null;
    if (!validMode(saved) || saved === 0) { startupSettled = true; return; }
    await refreshCcdRuntime();
    // A rejected or lost manual reply can leave a live lease. Read it again.
    if (revision !== manualRevision) continue;
    if (!owns()) return;
    mode = saved;
    break;
  }
  const capability = ccdState.capability;
  // Native's general reason can report fewer domains when its Windows cache
  // query failed. The detailed reason keeps that startup attempt retryable.
  if (transientTopologyFailure(capability)) return;
  if (!ccdControlAvailable.value || !ccdOptions.value.some(o => o.value === mode) || capability?.lease?.active) {
    startupSettled = true;
    return;
  }
  ccdState.busy = true;
  try {
    const result = await setCcdMode(mode, permit, 'startup-restore');
    if (!currentScope()) return;
    if (result.ok && result.receipt) {
      // Acceptance alone does not establish that the saved mode took effect.
      const state = result.receipt.applicationState;
      startupSettled = state === 'applied' || state === 'pending';
      ccdState.mode = mode;
      ccdState.receipt = result.receipt;
    }
    // On the next Ready, recheck the live lease before retrying an unconfirmed request.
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
  let finishManual!: () => void;
  manualSelection = new Promise<void>(resolve => { finishManual = resolve; });
  ++manualRevision;
  ccdState.busy = true;
  try {
    // Wait for an older read before writing, and keep startup from racing this choice.
    if (probe) await readCcdTopology();
    if (!currentScope() || !admit() || !ccdControlAvailable.value || !ccdOptions.value.some(o => o.value === value)) return false;
    const sameApplied = value === ccdState.mode && (!ccdState.receipt || ccdState.receipt.applicationState === 'applied');
    if (sameApplied && !ccdState.saveUnconfirmed && matchesSavedMode(value)) return false;
    ccdState.notice = '';
    let receipt: CcdSetReceipt | null = null;
    let saveOnly = false;
    let leaseGeneration: number | undefined;
    const previous = ccdState.receipt;
    const retryingAcceptedLease = ccdState.saveUnconfirmed && value === ccdState.mode && previous?.mode === value &&
      (previous.applicationState === 'pending' || previous.applicationState === 'applied');
    if ((sameApplied && !ccdState.saveUnconfirmed) || retryingAcceptedLease) {
      // The page may still show a lease replaced by another renderer. Saving
      // without a native write requires fresh evidence of the selected mode.
      const live = await probeCcd();
      if (!currentScope() || !admit()) return false;
      if (!live.available || !live.lease || (value !== 0 && !live.domains.some(d => d.index === value))) {
        notify('CCD 当前档位未确认，未保存，请重试', true);
        return false;
      }
      saveOnly = live.lease.active
        ? live.lease.mode === value && (!retryingAcceptedLease || live.lease.generation === previous.generation)
        : value === 0 && !retryingAcceptedLease;
      if (saveOnly) leaseGeneration = live.lease.generation;
    }
    if (!saveOnly) {
      const result = await setCcdMode(value, permit);
      if (!currentScope()) return false;
      if (!result.ok || !result.receipt) {
        notify(result.msg || 'CCD 调度未应用', true);
        return false;
      }
      receipt = result.receipt;
      leaseGeneration = receipt.generation;
      ccdState.mode = value;
      ccdState.receipt = receipt;
      if (receipt.applicationState !== 'applied' && receipt.applicationState !== 'pending') {
        notify('CCD 请求已接受，但未确认应用，未保存', true);
        return false;
      }
    }
    // Busy excludes concurrent restore while this request is in flight. A
    // rejected request must not prevent the saved mode from restoring later.
    if (leaseGeneration === undefined || !Number.isSafeInteger(leaseGeneration)) return false;
    manualIntent = true;
    trackSavedModeSource();
    const check = () => {
      assertSettingsGeneration(generation);
      if (!permit.current()) throw new Error('CCD power scope changed');
    };
    try {
      await updateSettings(settings => { settings.cpu.ccdMode = value; }, {}, {
        ...permit.wire, check, confirm: async () => check(), expectedCcdGeneration: leaseGeneration,
      });
      if (generation !== getSettingsGeneration()) return false;
      if (!permit.current()) {
        ccdState.saveUnconfirmed = true;
        return false;
      }
      ccdState.savedMode = value;
      ccdState.saveUnconfirmed = false;
    } catch {
      if (generation !== getSettingsGeneration()) return false;
      ccdState.saveUnconfirmed = true;
      if (permit.current()) notify('CCD 全局设置未确认保存，请重试', true);
      return false;
    }
    notify((receipt ?? (retryingAcceptedLease ? previous : null))?.applicationState === 'pending' ? 'CCD 已保存，部分目标尚未确认' :
      receipt ? 'CCD 已保存，首轮目标亲和性已回读' : 'CCD 全局设置已保存');
    return receipt?.applicationState === 'applied' && currentScope() && admit();
  } catch {
    if (currentScope()) notify('CCD 调度请求失败，请重试', true);
    return false;
  } finally {
    ccdState.busy = false;
    manualSelection = null;
    finishManual();
  }
}
