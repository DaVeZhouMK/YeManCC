import rules from './rules.json';
import { fields, MODELS, ROUTES, type Rule } from './classify';

export const HOURS = [1, 2, 4, 8, 12, 24, 48] as const;
export const HOUR = 3_600_000;
export const BATCH = 4;
const UNSUPPORTED_RETRY = 48 * HOUR;
const MAX_PENDING = 48;
const MAX_ACK = 96;
const TTL = 14 * 24 * HOUR;
export const STORAGE_KEY = 'ymcc.bug-report.v1';
export interface Report { build: string; rule: Rule; route?: string; model?: string }
export interface ReportState {
  enabled: boolean; hours: number; anchor: number; retryAt: number;
  pending: { report: Report; first: number; deferUntil?: number }[]; ack: { key: string; at: number }[];
}
export function reportKey(report: Report): string { return [report.build, report.rule, report.route ?? '', report.model ?? ''].join('|'); }

export function makeReport(build: unknown, rule: unknown, route?: unknown, model?: unknown): Report | undefined {
  if (typeof build !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(build) ||
      typeof rule !== 'string' || !Object.prototype.hasOwnProperty.call(rules, rule)) return;
  const id = rule as Rule;
  const policy = rules[id] as { context?: 'model' | 'route' };
  return { build, rule: id, ...(policy.context === 'route' && typeof route === 'string' && ROUTES.includes(route) ? { route } : {}),
    ...(policy.context === 'model' && typeof model === 'string' && MODELS.includes(model) ? { model } : {}) };
}
export function readState(raw: string | null, now: number): { data: ReportState; rebased: boolean } {
  let v: Record<string, unknown> = {};
  try { v = raw && raw.length < 40_000 ? fields(JSON.parse(raw)) : {}; } catch { /* invalid profile copy */ }
  const validTime = (t: unknown): t is number => typeof t === 'number' && Number.isSafeInteger(t) && t > 0;
  const queued = (Array.isArray(v.pending) ? v.pending : []).slice(0, MAX_PENDING);
  const confirmed = (Array.isArray(v.ack) ? v.ack : []).slice(-MAX_ACK);
  // Older profiles have no save time; only their past-event fields can anchor a rollback.
  const stamps = validTime(v.savedAt) ? [v.savedAt] : [v.anchor, ...queued.map(row => fields(row).first), ...confirmed.map(row => fields(row).at)];
  const reference = Math.max(now, ...stamps.filter(validTime));
  const shift = (time: number) => Math.max(1, time - (reference - now));
  const isTime = (t: unknown): t is number => validTime(t) && t <= reference;
  const recent = (t: unknown): t is number => isTime(t) && t >= reference - TTL;
  const future = (t: unknown, bound: number): t is number => validTime(t) && t > reference && t - reference <= bound;
  const seen = new Set<string>();
  const pending = queued.flatMap(row => {
    const { report, first, deferUntil } = fields(row), r = fields(report);
    const allowed = makeReport(r.build, r.rule, r.route, r.model);
    if (!allowed || !recent(first)) return [];
    const key = reportKey(allowed);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ report: allowed, first: shift(first), ...(future(deferUntil, UNSUPPORTED_RETRY) ? { deferUntil: shift(deferUntil) } : {}) }];
  });
  const ack = confirmed.flatMap(row => {
    const { key, at } = fields(row);
    return typeof key === 'string' && key.length <= 120 && recent(at) ? [{ key, at: shift(at) }] : [];
  });
  return { rebased: reference !== now, data: { enabled: v.enabled !== false, hours: HOURS.includes(v.hours as never) ? Number(v.hours) : 24,
    anchor: isTime(v.anchor) ? shift(v.anchor) : now, retryAt: future(v.retryAt, HOUR) ? shift(v.retryAt) : 0, pending, ack } };
}
export function enqueue(state: ReportState, report: Report, now: number): boolean {
  const key = reportKey(report);
  if (state.pending.length >= MAX_PENDING || state.ack.some(r => r.key === key) || state.pending.some(r => reportKey(r.report) === key)) return false;
  state.pending.push({ report, first: now });
  return true;
}
export function acknowledge(state: ReportState, reports: Report[], now: number): void {
  const keys = new Set(reports.map(reportKey));
  state.pending = state.pending.filter(row => !keys.has(reportKey(row.report)));
  state.ack = [...state.ack.filter(row => !keys.has(row.key)), ...[...keys].map(key => ({ key, at: now }))].slice(-MAX_ACK);
}
export function dueAt(state: ReportState): number {
  return state.enabled && state.pending.length
    ? Math.max(state.anchor + state.hours * HOUR, state.retryAt, Math.min(...state.pending.map(row => row.deferUntil ?? 0))) : Infinity;
}

export function selectBatch(state: ReportState, build: string, now: number): Report[] {
  const ready = state.pending.filter(row => (row.deferUntil ?? 0) <= now);
  return [...ready.filter(row => row.report.build === build), ...ready.filter(row => row.report.build !== build)].slice(0, BATCH).map(row => row.report);
}

export function applyReceipt(state: ReportState, batch: Report[], value: unknown, now: number): { confirmed: number; issue?: number; deferred: number } | undefined {
  const reply = fields(value);
  if (reply.schema !== 1 || !Array.isArray(reply.results) || reply.results.length !== batch.length) return;
  const accepted: Report[] = [];
  const deferred = new Set<string>();
  let firstIssue: number | undefined;
  for (const [i, item] of reply.results.entries()) {
    const row = fields(item), key = reportKey(batch[i]);
    if (row.key !== key || Object.keys(row).length !== 2) return;
    if (row.status === 'unsupported-build') deferred.add(key);
    else if (typeof row.issue === 'number' && Number.isSafeInteger(row.issue) && row.issue > 0) {
      accepted.push(batch[i]);
      firstIssue ??= row.issue;
    } else return;
  }
  acknowledge(state, accepted, now);
  for (const row of state.pending) if (deferred.has(reportKey(row.report))) row.deferUntil = now + UNSUPPORTED_RETRY;
  state.anchor = now;
  state.retryAt = 0;
  return { confirmed: accepted.length, issue: firstIssue, deferred: deferred.size };
}
