import rules from './rules.json';
import wire from './wire-values.json';
import { hasVirtualHostEpoch } from '../bridge/virtualOutputStatus';

export type Rule = keyof typeof rules;
export const ROUTES = wire.routes;
export const MODELS = wire.models;
const modelNames = new Map(MODELS.map(value => [value.replace(/-/g, ''), value]));
for (const [name, model] of Object.entries({ gpdwin4: 'gpd-win4', win4: 'gpd-win4', win5: 'gpd-win5', rogallyrc71l: 'rog-ally', rogallyxrc72la: 'rog-ally-x', jupiter: 'steam-deck', galileo: 'steam-deck-oled' } as const)) modelNames.set(name, model);
export function reportModel(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 64) return;
  const knownShape = raw.trim().replace(/^(?:HandheldCompanion\.Devices\.|YeManCC\.SourceDevices\.|ymcc\.device\.)/i, '');
  if (/^[a-z0-9 -]+$/i.test(knownShape)) return modelNames.get(knownShape.toLowerCase().replace(/[ -]/g, ''));
}

export function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function virtualRule(input: unknown): Rule | undefined {
  const v = fields(input);
  if (v.physicalReturnFailed === true) return 'virtual.return-unconfirmed';
  if (typeof v.requestedPersona !== 'string' || !v.requestedPersona || v.requestedPersona === 'disabled') return;
  if (v.state === 'external-priority' || v.state === 'recovering' || v.switchPending === true) return;
  if (v.state === 'suspected-failed' && v.reason === 'transport-fault') return 'virtual.transport-fault';
  if (fields(v.startProtection).phase === 'failure' || (v.state === 'suspected-failed' && (v.reason === 'backend-fault-hold' || v.reason === 'physical-fallback'))) return 'virtual.start-failed';
  if (v.state === 'active' && v.hostAlive === true && v.prepared === true && v.neutralized === true &&
      v.frameAccepted === true && v.sourceLive === true && v.sourceCurrent !== false && v.boundPersona === v.requestedPersona &&
      !hasVirtualHostEpoch(v.hostEpoch)) return 'virtual.host-epoch-missing';
  if (v.suppressionState === 'degraded' || v.reason === 'suppression-degraded') return 'virtual.isolation-degraded';
}

export function fanRule(code: unknown): Rule | undefined {
  switch (code) {
    case 'FAN_UNSUPPORTED': return 'fan.adapter-unsupported';
    case 'FAN_DEVICE_GATE_DENIED': case 'FAN_MSI_WMI_PREREQUISITE_FAILED': return 'fan.adapter-admission-failed';
    case 'FAN_PROTOCOL_INCOMPATIBLE': case 'FAN_API_RESPONSE_INVALID': return 'fan.protocol-invalid';
    case 'FAN_CURVE_WRITE_FAILED': return 'fan.curve-write-failed';
  }
}

export function runtimeRule(where: string): Rule | undefined {
  if (where.startsWith('vue.')) return 'runtime.vue-error';
  if (where === 'unhandledrejection') return 'runtime.unhandled-rejection';
  if (where === 'startup.readiness') return 'runtime.startup-failed';
}

export function webViewRecoveryRule(input: unknown): Rule | undefined {
  const context = fields(input);
  if (context.bugReportWebViewFailure === true && typeof context.generation === 'string' &&
      /^[1-9]\d{0,19}$/.test(context.generation) && typeof context.navigationId === 'string' &&
      /^[1-9]\d{0,19}$/.test(context.navigationId)) return 'runtime.webview-recovering';
}
