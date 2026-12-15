import { ref } from 'vue';
import { app, fs, paths } from './api';
import { InputDiagnosticsBus } from './inputDiagnostics';
import type { InputDiagnosticRecordV1 } from './inputContracts';
import { compareAndSwapInputSettings, loadScopedSettings, loadSettings } from './settingsRepository';
import { gyroVirtualCaptureEnabled } from './gyroVirtualFeature';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, isUiPowerReady, onSharedPowerLifecycle } from './powerLifecycleState';
import { isNativeRuntime } from './ipc';

const inputDiagnosticsBus = new InputDiagnosticsBus();
export const inputDiagnosticsLoggingEnabled = ref(false);
export const inputDiagnosticsLogCount = ref(0);
// native 侧真实日志文件（input-capture.jsonl + 旋转旧档）是否存在（驱动「清空/导出」按钮可用性）
export const inputDiagnosticsLogFiles = ref(false);
function syncSnapshot(): void { inputDiagnosticsLogCount.value = inputDiagnosticsBus.snapshot().length; }
let preferenceRevision = 0;
let preferenceRead = 0;
/** 检查 native 输入捕获日志（当前 + 旋转旧档）是否存在。 */
async function checkInputCaptureFileExists(current: () => boolean, signal: AbortSignal): Promise<boolean | undefined> {
  try {
    const dir = await app.dataDir();
    let unknown = false;
    for (const f of ['input-capture.jsonl', 'input-capture.jsonl.prev']) {
      if (!current()) return;
      const exists = await fs.exists(`${dir}\\${f}`, undefined, signal).catch(() => undefined);
      if (!current()) return;
      if (exists === true) return true;
      if (exists !== false) unknown = true;
    }
    return unknown ? undefined : false;
  } catch { /* ignore */ }
}

export function observeInputDiagnosticsUi() {
  let scope: string | undefined;
  let publicationRevision: number | undefined;
  let request: AbortController | undefined;
  let preference: AbortController | undefined;
  let disposed = false;
  const refresh = async () => {
    if (disposed || (isNativeRuntime === true && scope === undefined)) return;
    request?.abort();
    const controller = request = new AbortController();
    const current = () => request === controller && !controller.signal.aborted;
    try {
      const exists = await checkInputCaptureFileExists(current, controller.signal);
      if (current() && exists !== undefined) inputDiagnosticsLogFiles.value = exists;
    } finally {
      if (request === controller) request = undefined;
    }
  };
  const refreshPreference = () => {
    const controller = preference = new AbortController();
    void initializeInputDiagnosticsUi(() => !controller.signal.aborted, controller.signal).finally(() => {
      if (preference === controller) preference = undefined;
    });
  };
  const stop = isNativeRuntime === true ? onSharedPowerLifecycle(power => {
    const next = isUiPowerReady(power) ? [power.generation, power.suspendSerial,
      power.observedNotificationSequence, power.admissionRevision].join(':') : undefined;
    const nextPublication = next === undefined ? undefined : power.publicationRevision;
    const scopeChanged = next !== scope;
    if (!scopeChanged && nextPublication === publicationRevision) return;
    scope = next;
    publicationRevision = nextPublication;
    if (scopeChanged) {
      request?.abort();
      if (next !== undefined) void refresh();
    }
    preference?.abort();
    if (next !== undefined) refreshPreference();
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true }) : undefined;
  if (!stop) {
    void refresh();
    refreshPreference();
  }
  return { refresh, stop: () => { disposed = true; request?.abort(); preference?.abort(); stop?.(); } };
}

async function initializeInputDiagnosticsUi(scopeCurrent: () => boolean, signal?: AbortSignal): Promise<void> {
  // 输入日志默认关闭：native 输入采集是否写 input-capture.jsonl 由 feature-assets
  // sidecar 独立门控（诊断管道），UI 开关只反映并控制用户可见的输入诊断总线。
  // 仅在用户显式开启（持久化 inputLoggingEnabled=true）时打开，首次启动不强制开启。
  const read = ++preferenceRead, revision = preferenceRevision;
  const permit = isNativeRuntime === true ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime === true && !permit) return;
  const current = () => scopeCurrent() && read === preferenceRead && revision === preferenceRevision && (permit?.current() ?? true);
  const check = () => {
    if (!current()) throw Error('输入诊断偏好读取已失效');
  };
  try {
    const capture = await gyroVirtualCaptureEnabled({ current, signal });
    if (!current()) return;
    if (!capture) {
      inputDiagnosticsLoggingEnabled.value = false;
      return;
    }
    const settings = await (permit
      ? loadScopedSettings({ ...permit.wire, check, signal })
      : loadSettings());
    if (current()) inputDiagnosticsLoggingEnabled.value = settings.input.diagnostics?.inputLoggingEnabled === true;
  } catch { /* Preserve the last confirmed preference. */ }
}
async function saveLoggingEnabled(enabled: boolean, permit: ReturnType<typeof captureSharedPowerPublicationPermit>): Promise<void> {
  const expired = () => new Error('电源状态已变化，请在唤醒后重新设置输入诊断');
  const current = () => isNativeRuntime !== true || permit?.current() === true;
  const check = () => { if (!current()) throw expired(); };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    check();
    const settings = await (isNativeRuntime === true && permit
      ? loadScopedSettings({ ...permit.wire, check })
      : loadSettings());
    check();
    const result = await compareAndSwapInputSettings(settings.input.revision, { diagnostics: { inputLoggingEnabled: enabled } },
      current, { powerPublication: isNativeRuntime === true ? permit ?? undefined : undefined });
    if (result.ok === true) return;
    if (!current() || result.reason === 'cancelled') throw expired();
    if (result.reason !== 'revision-conflict') throw new Error('未收到输入日志设置保存确认');
  }
  throw new Error('输入日志设置被并发修改，请重试');
}
export async function setInputDiagnosticsLoggingEnabled(enabled: boolean): Promise<void> {
  const permit = captureSharedPowerPublicationPermit();
  ++preferenceRevision;
  await saveLoggingEnabled(enabled, permit);
  if (isNativeRuntime === true && (!permit || !permit.current() ||
      !await confirmSharedPowerPublication(permit).catch(() => false) || !permit.current())) {
    throw new Error('设置已保存，电源状态尚未确认，请在唤醒后查看当前设置');
  }
  ++preferenceRevision;
  inputDiagnosticsLoggingEnabled.value = enabled;
  if (enabled) writeInputDiagnostic(makeUiInputDiagnostic('input-diagnostic-logging-changed', 'set-enabled', 'ok'), permit);
}
export async function clearInputDiagnosticLogs(): Promise<boolean> {
  const permit = captureSharedPowerPublicationPermit();
  const expired = '电源状态已变化，请在唤醒后重新清理输入诊断';
  if (!permit) throw new Error(expired);
  const result = await app.clearInputCaptureLog(permit);
  if (!result.ok) {
    if (result.reason === 'power-transition') {
      const partial = result.files?.some(file => file.state === 'deleted');
      throw new Error(partial ? `部分文件已删除；${expired}` : expired);
    }
    const detail = result.files?.filter(file => file.state === 'error').map(file => `${file.name}: ${file.error}`).join('; ');
    throw new Error(detail || result.reason || '未收到清理确认');
  }
  // A confirmed disk cleanup must not clear the UI records of the next publication.
  if (!permit.current()) return false;
  const confirmed = await confirmSharedPowerPublication(permit).catch(() => false);
  if (!confirmed || !permit.current()) return false;
  inputDiagnosticsBus.clear();
  syncSnapshot();
  return true;
}
/** 导出 native 真实捕获文件（存在时）；否则退回内存总线快照。 */
export async function exportInputDiagnosticLogs(): Promise<string> {
  const permit = captureSharedPowerPublicationPermit();
  const expired = () => new Error('电源状态已变化，请在唤醒后重新导出输入诊断');
  if (!permit) throw expired();
  const result = await app.exportInputCaptureLog(permit);
  if (result.ok && result.path) return result.path;
  if (!permit.current() || result.reason === 'power-transition') throw expired();
  if (result.reason !== 'empty-or-missing') throw new Error('输入捕获文件导出未获确认');
  const root = await paths.desktop();
  if (!permit.current()) throw expired();
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const path = `${root}\\input-diagnostics-${stamp}.json`;
  await fs.writeTextFileAtomic(path, JSON.stringify(inputDiagnosticsBus.exportSnapshot(), null, 2), undefined,
    { ...permit.wire, requireExactPowerPublication: true });
  return path;
}
function writeInputDiagnostic(record: InputDiagnosticRecordV1, permit: ReturnType<typeof captureSharedPowerPublicationPermit>): boolean {
  // No background producer: check the shared permit at the actual append.
  if (!inputDiagnosticsLoggingEnabled.value || (isNativeRuntime === true && !permit?.current())) return false;
  inputDiagnosticsBus.setEnabled(true);
  try {
    const accepted = inputDiagnosticsBus.append(record);
    syncSnapshot();
    return accepted;
  } finally {
    inputDiagnosticsBus.setEnabled(false);
  }
}
export function makeUiInputDiagnostic(
  eventName: string,
  operation: string,
  result: 'ok' | 'rejected' | 'unknown',
  error: string | null = null,
): InputDiagnosticRecordV1 {
  const now = new Date();
  return {
    schemaVersion: 1, revision: 1, closure: 'UNENCLOSED',
    timestampUtc: now.toISOString(), timestampLocal: now.toString(),
    source: 'settings-ui', eventName, operation,
    runId: null, hostInstanceId: null, processId: null,
    nativeGeneration: null, inputEpoch: null, configRevision: null,
    configHash: null, targetId: null, persona: null, lifecyclePhase: 'disabled',
    transportResult: result, callbackResult: result, readback: 'not-observed',
    physicalObservation: 'not-applicable', error, releaseProofId: null,
  };
}
