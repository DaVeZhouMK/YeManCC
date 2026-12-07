/// <reference types="vite/client" />
import { computed, shallowRef } from 'vue';
import { APP_VERSION } from '../version';
import { BUG_REPORTING_AVAILABLE } from './availability';
import { fanRule, fields, reportModel, type Rule } from './classify';
import { parseRelayEndpoint } from './endpoint.mjs';
import { applyReceipt, dueAt, enqueue, HOUR, HOURS, makeReport, readState, reportKey, selectBatch, STORAGE_KEY, type ReportState } from './queue';

export type BugReportPreferences = Pick<ReportState, 'enabled' | 'hours'>;
export interface BugReportPreferenceStore {
  read(): Promise<unknown>;
  write(value: BugReportPreferences): Promise<void>;
}

const endpoint = BUG_REPORTING_AVAILABLE ? parseRelayEndpoint(import.meta.env?.VITE_YMCC_BUG_RELAY, import.meta.env?.DEV)?.href : undefined;
const state = shallowRef(readState(null, Date.now()).data);
const info = shallowRef('');
const busy = shallowRef(false);
const available = shallowRef(false);
const preferenceReady = shallowRef(false);
const preferenceSaving = shallowRef(false);
let profile: Storage | undefined;
let preferenceStore: BugReportPreferenceStore | undefined;
let active = false;
let timer: number | undefined;
let inFlight: AbortController | undefined;
let lastRule = '';
let routeName: () => unknown = () => undefined;

function sync(persistRebase = true): ReportState {
  try {
    if (profile) {
      const { data, rebased } = readState(profile.getItem(STORAGE_KEY), Date.now());
      state.value = data;
      if (rebased && persistRebase) save(data);
    }
  }
  catch { available.value = false; profile = undefined; }
  return state.value;
}
function save(value: ReportState): boolean {
  try {
    if (!profile) return false;
    profile.setItem(STORAGE_KEY, JSON.stringify({ ...value, savedAt: Date.now() }));
    state.value = { ...value };
    return true;
  } catch { available.value = false; profile = undefined; return false; }
}
function schedule(): void {
  if (timer !== undefined) window.clearTimeout(timer);
  timer = undefined;
  const at = dueAt(state.value);
  if (!active || !endpoint || !available.value || !preferenceReady.value || preferenceSaving.value || busy.value || !Number.isFinite(at)) return;
  timer = window.setTimeout(() => { void upload(false); }, Math.max(100, Math.min(at - Date.now(), 6 * HOUR)));
}

async function loadPreferences(store: BugReportPreferenceStore): Promise<void> {
  try {
    const raw = await store.read();
    const current = sync();
    if (raw === undefined) {
      if (!current.enabled || current.hours !== 24) await store.write({ enabled: current.enabled, hours: current.hours });
    } else {
      const value = fields(raw);
      if (typeof value.enabled !== 'boolean' || !HOURS.includes(value.hours as never)) throw new Error('invalid-bug-report-preferences');
      if (!current.enabled && value.enabled) {
        await store.write({ enabled: false, hours: Number(value.hours) });
      } else current.enabled = value.enabled;
      current.hours = Number(value.hours);
      const latest = sync();
      if (!save({ ...latest, enabled: current.enabled, hours: current.hours })) return;
    }
    preferenceReady.value = true;
  } catch {
    info.value = '无法确认上传设置，本次不发送报告';
  } finally { schedule(); }
}

export function startBugReports(currentRoute: () => unknown, store?: BugReportPreferenceStore): void {
  if (!BUG_REPORTING_AVAILABLE || active || typeof window === 'undefined') return;
  active = true;
  routeName = currentRoute;
  preferenceStore = store;
  try { profile = window.localStorage; available.value = save(sync(false)); } catch { /* storage unavailable */ }
  if (store) void loadPreferences(store);
  else preferenceReady.value = true;
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    if (!sync(false).enabled) inFlight?.abort();
    schedule();
  });
  window.addEventListener('online', () => { sync(); schedule(); });
  window.addEventListener('pageshow', () => { sync(); schedule(); });
  schedule();
}

export function captureBug(rule: Rule | undefined, options: { model?: unknown; runtimeRoute?: boolean } = {}): void {
  if (!rule || !active || !available.value) return;
  try {
    const report = makeReport(APP_VERSION, rule, options.runtimeRoute ? routeName() : undefined, reportModel(options.model));
    if (!report) return;
    const key = reportKey(report);
    if (key === lastRule) return;
    const data = sync();
    if (enqueue(data, report, Date.now()) && save(data)) schedule();
    lastRule = data.pending.some(row => reportKey(row.report) === key) || data.ack.some(row => row.key === key) ? key : '';
  } catch { /* a reporter must not change product behavior */ }
}

export function observeFanFault(code: unknown, model?: unknown): void {
  if (active) captureBug(fanRule(code), { model });
}

export function observeTdpCapability(value: unknown): void {
  if (!active) return;
  const v = fields(value), catalog = fields(v.capabilityCatalog);
  if (catalog.modelRegistered === true && v.ready === false) captureBug('capability.tdp-adapter-unavailable', { model: catalog.modelId });
}

export async function setBugReportPreference(patch: { enabled?: boolean; hours?: number }): Promise<boolean> {
  if (!available.value || !preferenceReady.value || preferenceSaving.value) return false;
  const data = sync();
  const next = { enabled: patch.enabled ?? data.enabled, hours: HOURS.includes(patch.hours as never) ? patch.hours! : data.hours };
  if (next.enabled === data.enabled && next.hours === data.hours) return false;
  preferenceSaving.value = true;
  if (!next.enabled) {
    inFlight?.abort();
    // Other windows must see the opt-out before the native settings write completes.
    if (data.enabled) save({ ...data, enabled: false });
  }
  schedule();
  try {
    if (preferenceStore) await preferenceStore.write(next);
    const latest = sync();
    if (!latest.enabled && next.enabled) { latest.anchor = Date.now(); latest.retryAt = 0; }
    Object.assign(latest, next);
    if (!save(latest)) throw new Error('bug-report-profile-write-failed');
    info.value = '';
    return true;
  } catch {
    // Never keep sending after an opt-out that could not be saved.
    if (!next.enabled) { const latest = sync(); latest.enabled = false; save(latest); }
    info.value = '无法保存上传设置';
    return false;
  } finally {
    preferenceSaving.value = false;
    schedule();
  }
}

async function send(manual: boolean): Promise<void> {
  const data = sync();
  if (!available.value || !preferenceReady.value || preferenceSaving.value || (!manual && dueAt(data) > Date.now())) return;
  if (!endpoint) { if (manual) info.value = '尚未配置上报服务'; return; }
  if (!data.pending.length) { if (manual) info.value = '没有待上传的问题'; return; }
  const batch = selectBatch(data, APP_VERSION, Date.now());
  if (!batch.length) { if (manual) info.value = '接收服务暂未开放待传版本，报告仍保留在本机'; return; }
  const controller = new AbortController();
  inFlight = manual ? undefined : controller;
  const deadline = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(endpoint, { method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ schema: 1, reports: batch }), signal: controller.signal });
    if (!response.ok) throw new Error('receiver-rejected');
    const reply = await response.json();
    const next = sync();
    const result = applyReceipt(next, batch, reply, Date.now());
    if (!result) throw new Error('invalid-receipt');
    info.value = !save(next) ? '已收到接收服务回执，但无法保存本地状态'
      : !result.confirmed ? '接收服务暂未开放待传版本，报告仍保留在本机'
      : `已确认 ${result.confirmed} 条 · GitHub #${result.issue}${result.deferred ? `，${result.deferred} 条延后重试` : ''}`;
  } catch {
    const next = sync();
    if (next.enabled) { next.retryAt = Date.now() + HOUR; save(next); }
    info.value = '未收到上传确认，问题保留在本机';
  } finally {
    inFlight = undefined;
    window.clearTimeout(deadline);
  }
}

export async function upload(manual = true): Promise<void> {
  if (!active || busy.value) return;
  busy.value = true;
  try {
    if (navigator.locks) await navigator.locks.request(STORAGE_KEY, () => send(manual));
    else await send(manual);
  } catch { info.value = '暂时无法启动上传'; }
  finally { busy.value = false; schedule(); }
}

export const bugReportView = computed(() => ({ enabled: state.value.enabled, hours: state.value.hours, count: state.value.pending.length,
  busy: busy.value, available: available.value && preferenceReady.value && !preferenceSaving.value, configured: Boolean(endpoint), info: info.value }));
