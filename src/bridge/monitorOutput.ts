import { admitGamepadStatusPosition, admitHudDragPlacement, matchesHudDragPlacement, sameHudDragCoordinates, type HudDragPlacement } from './monitorHudDrag';
import { deckySidebar } from './deckySidebar';
import { effectiveMonitorOutput, legacySwitchedHudTiming, restoredHudMirror, withMonitorVisibilityFallback, withSharedHudTiming } from './monitorHudVisibility';
import { readSettingsSection, saveSettingsSection, updateSettings, updateSettingsWithReceipt, updateMonitorEditorWithReceipt, updateMonitorUnderlayWithReceipt, MonitorUnderlayWriteConflict, loadSettings, loadScopedSettings, SettingsPowerSuperseded, cachedBootStartupReceiptOwner, type UnifiedSettings } from './settingsRepository';
import { captureBootPreferenceWrite, assertBootPreferenceOwner, bootStartupReceiptOwner, projectBootPreferenceExtensions, type BootStartupReceiptOwner, type BootPreferenceWrite } from './bootModeGlobalPreferences';
import { normalizeBootStartupResult } from './bootModeModel';
import { equalSettingsDocuments } from './settingsBaseline';
import { steamSettings, type SteamMonitorState } from './steamSettings';
import { createMonitorOutputCoordinator, type AppliedMonitorOutput, type OutputAck, type MonitorOutputCurrent } from './monitorOutputCoordinator';
import { captureRtssOsdIntent } from './rtssOsdIntent';
import { monitorMasterOn, rtssOsdBlocked } from './rtssOsdPolicy';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication } from './powerLifecycleState';
import { normalizeMonitorAlerts, normalizeMonitorOutput, switchMonitorHudTemplate, type HudTemplateId, selectableMonitorOutput, type RtssMonitorTemplate, type MonitorOutputPreferences } from './monitorHudModel';
import { applyMonitorHudChoice, matchesMonitorHudChoice, monitorEditorContext, monitorHudChoiceContext, readMonitorHudVisibility, MonitorUnderlayChanged, type MonitorHudChoice } from './monitorHudModel';
export interface YmccHudOutputAdapter {
  readonly global?:boolean;
  globalFor?(preferences:MonitorOutputPreferences):Promise<boolean>;
  available(preferences?: MonitorOutputPreferences): Promise<boolean>;
  visible(): Promise<boolean>;
  state?():Promise<'shown'|'armed'|'hidden'|'unknown'>;
  setVisible(visible: boolean, preferences: MonitorOutputPreferences, current?:MonitorOutputCurrent): Promise<OutputAck>;
}
// Product relay can register ONE adapter after its game-bound carrier is ready.
// The test-only __YMCC_STEAM_HUD_PROBE__ is intentionally never used as a product API.
let adapter: YmccHudOutputAdapter | null = null;
export interface MonitorOutputIntent {readonly id:number;readonly preferences:MonitorOutputPreferences;readonly write:BootPreferenceWrite;readonly recovery?:boolean;readonly startupReceiptOwner?:BootStartupReceiptOwner;}
let nextIntentId=0;
const copyMonitorIntent=(intent:MonitorOutputIntent):MonitorOutputIntent=>({id:intent.id,preferences:structuredClone(intent.preferences),write:captureBootPreferenceWrite(intent.write),...(intent.recovery?{recovery:true}:{}),...(intent.startupReceiptOwner?{startupReceiptOwner:{...intent.startupReceiptOwner}}:{})});
const preferenceListeners=new Set<(prefs:MonitorOutputPreferences,write?:BootPreferenceWrite)=>void>();
const applyingListeners=new Set<(applying:boolean,intent?:MonitorOutputIntent)=>void>();
let outputApplyCount=0;
export function onMonitorOutputApplying(listener:(applying:boolean,intent?:MonitorOutputIntent)=>void):()=>void {
  applyingListeners.add(listener);listener(outputApplyCount>0);return()=>{applyingListeners.delete(listener);};
}
function publishApplying(intent?:MonitorOutputIntent){for(const listener of applyingListeners){try{listener(outputApplyCount>0,intent?copyMonitorIntent(intent):undefined);}catch{}}}
export class MonitorOutputPublicationUnconfirmed extends Error {
  constructor() { super('MONITOR_OUTPUT_REQUEST_EXPIRED'); }
}

type MonitorStartupPower=Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;
type MonitorOutputAppliedListener=(prefs:MonitorOutputPreferences,result:{ok:boolean;applied:AppliedMonitorOutput},intent?:MonitorOutputIntent,
  receiptPower?:MonitorStartupPower|null)=>void;
const applyListeners=new Set<MonitorOutputAppliedListener>();
export function onMonitorOutputApplied(listener:MonitorOutputAppliedListener):()=>void {
  applyListeners.add(listener);return()=>{applyListeners.delete(listener);};
}
let hudAvailable=false;
const availabilityListeners=new Set<(available:boolean)=>void>();
export function publishMonitorHudAvailability(available:boolean):void {
  if(available===hudAvailable)return;hudAvailable=available;
  for(const listener of availabilityListeners){try{listener(available);}catch{}}
}
export function onMonitorHudAvailability(listener:(available:boolean)=>void):()=>void {
  availabilityListeners.add(listener);listener(hudAvailable);return()=>{availabilityListeners.delete(listener);};
}
export function onMonitorOutputPreferencesChanged(listener:(prefs:MonitorOutputPreferences,write?:BootPreferenceWrite)=>void):()=>void {
  preferenceListeners.add(listener);return()=>{preferenceListeners.delete(listener);};
}
export function registerYmccHudOutputAdapter(next: YmccHudOutputAdapter): () => void {
  if (adapter) throw Error('YMCC HUD output already has an owner');
  adapter = next; return () => { if (adapter === next) adapter = null; };
}
// Only the caller's current display transaction may share this read. Actions
// omit it and obtain their original fresh preferences before applying.
export async function readMonitorOutputPreferences(readRtss:()=>Promise<UnifiedSettings['rtss']>=()=>readSettingsSection('rtss'),
  observeOsd?: (blocked:boolean)=>void): Promise<MonitorOutputPreferences> {
  const section = await readRtss();
  observeOsd?.(rtssOsdBlocked(section));
  return selectableMonitorOutput(section.monitorOutput);
}
// This write does not select an output, reapply a HUD, or start RTSS. Only a
// successful armed edge lets Native reuse its existing OSD-off operation.
export async function saveRtssOsdBlock(blocked:boolean, current:()=>boolean, power?:MonitorTemplatePower) {
  const check=()=>{power?.check();if(!current())throw Error('监控配置已更改，请重新操作');};
  const actual=await updateSettingsWithReceipt(settings=>{
    check();
    if(monitorMasterOn(settings.rtss))throw Error('监控配置已更改，请重新操作');
    settings.rtss.osdBlocked=blocked;
  },settings=>({enabled:monitorMasterOn(settings.rtss),blocked:rtssOsdBlocked(settings.rtss)}),
  power?{...power,check,confirm:()=>confirmMonitorSettingsPublication(power)}:undefined);
  if(power)await confirmMonitorSettingsPublication(power);
  check();
  if(actual.enabled || actual.blocked!==blocked)throw Error('监控设置保存回读不一致');
  return actual.blocked;
}
function mergeMonitorPreferences(previous:unknown,next:MonitorOutputPreferences){
  const raw=previous&&typeof previous==='object'&&!Array.isArray(previous)?previous as Record<string,unknown>:{};
  const child=raw.ymcc&&typeof raw.ymcc==='object'&&!Array.isArray(raw.ymcc)?raw.ymcc as Record<string,unknown>:{};
  const ymcc={...child,...next.ymcc};
  if(next.ymcc.dragX===undefined||next.ymcc.dragY===undefined){delete ymcc.dragX;delete ymcc.dragY;}
  if(!next.ymcc.alternateStyle)delete ymcc.alternateStyle;
  if(!next.ymcc.thirdStyle)delete ymcc.thirdStyle;
  const merged:Record<string,unknown>={...raw,...next,ymcc};
  delete merged.mouseStatusEnabled;
  return merged;
}
// The editor materializes both banks on every write. Compare equivalent views
// so missing legacy fields do not turn into global edits.
function monitorBootEdit(before: unknown, next: unknown, global: unknown, modes: unknown): readonly [object, object] {
  const recovered = legacySwitchedHudTiming(before, modes);
  // Expand a legacy timing-only mirror before a sparse appearance edit
  // adds a field to it. Never seed the global bank from the active scene.
  const target = global as Partial<MonitorOutputPreferences> | undefined;
  const restored = restoredHudMirror(target);
  if (target && restored) Object.assign(target, { ymcc: structuredClone(restored) });
  const [prior, saved] = monitorBootDelta(before, next, global);
  // The projector receives the transaction's private global copy. A missing
  // B means the minimal preset, whereas a sparse B is a legacy appearance.
  // Seed from global, not the running scene, before a first edit or switch.
  const banks = target?.ymccTemplates;
  if (target && typeof target === 'object' && !Array.isArray(target) &&
      (target.ymccTemplate === 'A' || !target.ymcc) &&
      (banks === undefined || (banks && typeof banks === 'object' && !Array.isArray(banks) && banks.B === undefined))) {
    const beforeB = (prior as Partial<MonitorOutputPreferences>).ymccTemplates?.B;
    const afterB = (saved as Partial<MonitorOutputPreferences>).ymccTemplates?.B;
    if (beforeB && afterB && !equalSettingsDocuments(beforeB, afterB)) {
      target.ymccTemplates = { ...banks, B: normalizeMonitorOutput(target).ymccTemplates!.B! };
    }
  }
  if (!recovered) return [prior, saved];
  // Even an explicit return to "always" looks unchanged in the old flat mirror.
  const timing = readMonitorHudVisibility(next) ?? recovered;
  return [{ ...prior, ymccVisibility: undefined }, withSharedHudTiming(saved, timing)];
}
function monitorBootDelta(before: unknown, next: unknown, global: unknown): readonly [object, object] {
  const prior = normalizeMonitorOutput(withMonitorVisibilityFallback(before, global)), saved = normalizeMonitorOutput(next);
  const target = global as Partial<MonitorOutputPreferences> | undefined;
  const bank = saved.ymccTemplate!;
  if (prior.ymccTemplate !== bank) {
    const timingChanged = prior.ymccVisibility !== saved.ymccVisibility;
    // A selection is not a copy of the running scene's appearance.
    if (!target?.ymcc) {
      const selection = (p: MonitorOutputPreferences) => ({ ymccTemplate: p.ymccTemplate, ymccTemplateRevision: p.ymccTemplateRevision });
      const timing = timingChanged ? saved.ymccVisibility : readMonitorHudVisibility(target);
      return [selection(prior), { ...selection(saved), ...(timing ? { ymccVisibility: timing } : {}) }];
    }
    const base = normalizeMonitorOutput(target);
    const switched = switchMonitorHudTemplate(base, bank, saved.ymccTemplateRevision);
    // A batched timing edit belongs to the shared HUD, not the selected bank.
    return [base, timingChanged && saved.ymccVisibility ? withSharedHudTiming(switched, saved.ymccVisibility) : switched];
  }
  // The running scene and the global preset may have different origins.
  // Project both axes of a moved float, even when only one changed on screen.
  // These are private normalized comparison copies, not the stored snapshots.
  if (saved.gamepadStatusPosition && !equalSettingsDocuments(prior.gamepadStatusPosition, saved.gamepadStatusPosition))
    delete prior.gamepadStatusPosition;
  if (saved.ymcc.dragX !== undefined && saved.ymcc.dragY !== undefined &&
      (prior.ymcc.dragX !== saved.ymcc.dragX || prior.ymcc.dragY !== saved.ymcc.dragY)) {
    for (const appearance of [prior.ymcc, prior.ymccTemplates?.[bank]]) {
      if (appearance) { delete appearance.dragX; delete appearance.dragY; }
    }
  }
  // The global selector belongs to the saved HUD, never to the live scene.
  // Match normalizeActiveMonitorOutput for pre-selector configurations.
  const globalBank = target?.ymccTemplate === 'A' ? 'A' : 'B';
  const view = (p: MonitorOutputPreferences) => {
    const {ymcc,...rest} = p;
    // Creating a partial flat mirror would hide an existing legacy bank.
    if (target && target.ymcc === undefined && (globalBank === 'B' || target.ymccTemplates?.[globalBank])) return rest;
    if (bank !== globalBank) return { ...rest, ymcc: { visibility: ymcc.visibility, language: ymcc.language, dragLocked: ymcc.dragLocked } };
    return p;
  };
  return [view(prior), view(saved)];
}
export interface MonitorEditorChange {
  readonly context: string;
  update(value: MonitorOutputPreferences): void;
  matches(value: MonitorOutputPreferences): boolean;
  admit?(value: MonitorOutputPreferences): boolean;
}
/** Apply only the controls that were edited, after acquiring the settings queue. */
export async function saveMonitorEditorChanges(submitted: ReadonlyMap<string, MonitorEditorChange>, power?: MonitorTemplatePower) {
  const rtssIntent = captureRtssOsdIntent();
  // The same submitted controls must govern the queued write and the receipt.
  const changes = new Map([...submitted].map(([key, change]) => [key, { ...change }] as const));
  let context: string | undefined;
  let retireRtss = false;
  const changed = new Set<string>();
  // An alert selection owns the complete choice even when part of it
  // already matched the live scene (e.g. unmuting an enabled child).
  const project: typeof monitorBootEdit = (before, next, global, modes) => {
    let [prior, saved] = monitorBootEdit(before, next, global, modes);
    // Enabling from the visibility dropdown selects a timing too, even if
    // the disabled scene already held it. A master toggle owns only enabled.
    if (changed.has('visibility') && (next as MonitorOutputPreferences)?.enabled === true) {
      const timing = readMonitorHudVisibility(next);
      if (timing) {
        const old = prior as Partial<MonitorOutputPreferences>;
        prior = { ...old, ymccVisibility: undefined,
          ...(old.ymcc ? { ymcc: { ...old.ymcc, visibility: undefined } } : {}) };
        saved = (saved as Partial<MonitorOutputPreferences>).ymcc
          ? withSharedHudTiming(saved, timing) : { ...saved, ymccVisibility: timing };
      }
    }
    const throttle = changed.has('cpuThrottleAlert') || changed.has('throttle');
    const heat = changed.has('cpuTemperatureAlert') || changed.has('temperature');
    if (!throttle && !heat) return [prior, saved];
    const alerts = normalizeMonitorAlerts(next);
    const explicit: Partial<MonitorOutputPreferences> = {};
    if (throttle) explicit.cpuThrottleAlert = alerts.cpuThrottleAlert;
    if (heat) {
      explicit.cpuTemperatureAlert = alerts.cpuTemperatureAlert;
      if (alerts.cpuTemperatureAlert) explicit.cpuTemperatureLimit = alerts.cpuTemperatureLimit;
    }
    if (explicit.cpuThrottleAlert || explicit.cpuTemperatureAlert) explicit.popupEnabled = alerts.popupEnabled;
    const comparison = { ...prior } as Record<string, unknown>;
    for (const key of Object.keys(explicit)) delete comparison[key];
    return [comparison, { ...saved, ...explicit }];
  };
  class Unchanged extends Error { constructor(readonly saved: MonitorOutputPreferences) { super(); } }
  const confirms = (saved: MonitorOutputPreferences) => monitorEditorContext(saved) === context &&
    [...changes.values()].every(change => change.matches(saved));
  let saved: MonitorOutputPreferences;
  try {
    saved = await updateMonitorEditorWithReceipt(settings => {
      const raw = effectiveMonitorOutput(settings);
      const current = selectableMonitorOutput(raw);
      const wasRtss = current.output === 'rtss' && current.enabled;
      const initial = monitorEditorContext(current);
      // Check every intent against the same preimage before editing any field.
      for (const change of changes.values()) {
        if (change.context !== initial || (change.admit && !change.admit(current))) {
          throw Error('监控配置已更改，请重新操作');
        }
      }
      for (const [key, change] of changes) {
        if (!change.matches(current)) { change.update(current); changed.add(key); }
      }
      if (!changed.size) throw new Unchanged(current);
      const requested = normalizeMonitorOutput(current);
      retireRtss = wasRtss && requested.output === 'ymcc';
      context = monitorEditorContext(requested);
      settings.rtss.monitorOutput = mergeMonitorPreferences(raw, requested);
    }, settings => selectableMonitorOutput(settings.rtss.monitorOutput), confirms, power, project);
  } catch (error) {
    if (error instanceof Unchanged) {
      if (power) await confirmMonitorSettingsPublication(power);
      power?.check();
      return { saved: error.saved, changed };
    }
    throw error;
  }
  if (power) await confirmMonitorSettingsPublication(power);
  power?.check();
  if (retireRtss && rtssIntent()) outputCoordinator.rememberRtssOutput();
  for (const listener of preferenceListeners) { try { listener(saved, { origin: 'ordinary' }); } catch {} }
  return { saved, changed };
}

export async function saveMonitorOutputPreferences(prefs: MonitorOutputPreferences, options: BootPreferenceWrite = {}, power?: MonitorStartupPower): Promise<MonitorOutputPreferences> {
  const rtssIntent = captureRtssOsdIntent();
  const submitted=captureBootPreferenceWrite(options);
  const check=()=>{if(power&&!power.current())throw new SettingsPowerSuperseded('开机监控的电源许可已失效');};
  // Existing repository merges this nested display-only section. Frame limits,
  // startup choices, RTSS files and Steam account settings are not overwritten.
  let normalized=normalizeMonitorOutput(prefs);
  let retireRtss=false;
  await updateSettings(settings=>{
    const saved=normalizeMonitorOutput(effectiveMonitorOutput(settings));
    retireRtss=saved.output==='rtss'&&saved.enabled&&normalized.output==='ymcc';
    // Save only the edited bank; queued work must not restore an old active
    // template or overwrite edits to the other bank.
    const edited=normalized.ymccTemplate??'A';
    const banks={...saved.ymccTemplates,[edited]:structuredClone(normalized.ymcc)};
    // A queued style write may now target the inactive bank. Compare against
    // that bank's revision before selecting the visible template.
    const last=saved.ymccTemplates?.[edited];
    if(last&&(last.dragRevision??0)>(normalized.ymcc.dragRevision??0)){
      const placement=admitHudDragPlacement(last);
      if(placement)banks[edited]={...normalized.ymcc,dragX:last.dragX,dragY:last.dragY,...placement};
    }
    // A reset remains authoritative even after selecting the other bank.
    if((saved.ymccTemplateResets?.[edited]??0)>(normalized.ymccTemplateResets?.[edited]??0))banks[edited]=structuredClone(saved.ymccTemplates![edited]!);
    const resets:Partial<Record<HudTemplateId,number>>={};
    for(const bank of ['A','B'] as const){const value=Math.max(saved.ymccTemplateResets?.[bank]??0,normalized.ymccTemplateResets?.[bank]??0);if(value>0)resets[bank]=value;}
    if(Object.keys(resets).length)normalized={...normalized,ymccTemplateResets:resets};
    if((saved.ymccTemplateRevision??0)>(normalized.ymccTemplateRevision??0)){
      const selected=saved.ymccTemplate??'A';
      normalized={...normalized,ymccTemplate:selected,ymccTemplateRevision:saved.ymccTemplateRevision,ymcc:banks[selected]!,ymccTemplates:banks};
    }else normalized={...normalized,ymcc:banks[edited]!,ymccTemplates:banks};
    if((saved.gamepadStatusPosition?.revision??0)>(normalized.gamepadStatusPosition?.revision??0))
      normalized={...normalized,gamepadStatusPosition:saved.gamepadStatusPosition};
    normalized=normalizeMonitorOutput(normalized);
    settings.rtss.monitorOutput=mergeMonitorPreferences(settings.rtss.monitorOutput,normalized);
  }, submitted, power?{...power.wire,check,confirm:async()=>check()}:undefined);
  check();
  if (submitted.bootContext) {
    const settings = await (power ? loadScopedSettings({ ...power.wire, check }) : loadSettings({ requireReady: true }));
    check();
    assertBootPreferenceOwner(settings, submitted);
    if (!equalSettingsDocuments(normalizeMonitorOutput(effectiveMonitorOutput(settings)), normalized))
      throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
  }
  check();
  if(retireRtss&&rtssIntent())outputCoordinator.rememberRtssOutput();
  for(const listener of preferenceListeners){try{listener(normalized,captureBootPreferenceWrite(submitted));}catch{}}
  return normalized;
}
async function confirmMonitorSettingsPublication(power: MonitorTemplatePower) {
  const current = () => { power.check(); return true; };
  if (!await confirmSharedPowerPublication({ wire: power, current })) {
    throw new SettingsPowerSuperseded('电源状态已变化，监控设置回执已失效');
  }
}

export async function saveMonitorHudPlacement(raw:HudDragPlacement, prior:HudDragPlacement,
  admit:(saved:MonitorOutputPreferences)=>boolean, power?:MonitorTemplatePower):Promise<void>{
  const p=admitHudDragPlacement(raw);
  if(!p||p.dragLocked||p.dragX===undefined||p.dragRevision<=prior.dragRevision||sameHudDragCoordinates(p,prior))return;
  let context:string|undefined, anchor:number|undefined;
  const select=(settings:UnifiedSettings)=>normalizeMonitorOutput(effectiveMonitorOutput(settings));
  const committed=await updateMonitorEditorWithReceipt(settings=>{
    const saved=select(settings);
    if(!saved.enabled||saved.output!=='ymcc'||!admit(saved)||!matchesHudDragPlacement(saved.ymcc,prior))
      throw Error('MONITOR_PLACEMENT_CONTEXT_CHANGED');
    context=monitorEditorContext(saved);anchor=saved.ymcc.position;
    const updated=normalizeMonitorOutput({...saved,ymcc:{...saved.ymcc,...p}});
    settings.rtss.monitorOutput=mergeMonitorPreferences(settings.rtss.monitorOutput,updated);
  },select,saved=>saved.enabled&&monitorEditorContext(saved)===context&&saved.ymcc.position===anchor&&matchesHudDragPlacement(saved.ymcc,p),power,monitorBootEdit);
  if (power) await confirmMonitorSettingsPublication(power);
  power?.check();
  for(const listener of preferenceListeners){try{listener(committed,{origin:'ordinary'});}catch{}}
}
export async function saveMonitorGamepadStatusPlacement(raw:unknown,priorRevision:number,admit:()=>boolean,power:{powerScope:import("./powerLifecycleState").SharedPowerWriteScope;powerPublicationRevision:number}):Promise<void>{
  const position=admitGamepadStatusPosition(raw);
  if(!position||!Number.isSafeInteger(priorRevision)||priorRevision<0||position.revision<=priorRevision)return;
  const select=(settings:UnifiedSettings)=>normalizeMonitorOutput(effectiveMonitorOutput(settings));
  const committed=await updateMonitorEditorWithReceipt(settings=>{
    const saved=select(settings);
    if(!admit()||!saved.gamepadStatusEnabled||saved.ymcc.dragLocked||(saved.gamepadStatusPosition?.revision??0)!==priorRevision)
      throw Error('MONITOR_GAMEPAD_PLACEMENT_CONTEXT_CHANGED');
    settings.rtss.monitorOutput=mergeMonitorPreferences(settings.rtss.monitorOutput,{...saved,gamepadStatusPosition:position});
  },select,saved=>{
    const persisted=saved.gamepadStatusPosition;
    return saved.gamepadStatusEnabled&&persisted?.revision===position.revision&&persisted.x===position.x&&persisted.y===position.y;
  },{...power,check:()=>{if(!admit())throw Error('MONITOR_GAMEPAD_PLACEMENT_CONTEXT_CHANGED');}},monitorBootEdit);
  // The write can commit before a suspend notification reaches the renderer.
  if (!await confirmSharedPowerPublication({ wire: power, current: admit }) || !admit()) {
    throw Error('MONITOR_GAMEPAD_PLACEMENT_CONTEXT_CHANGED');
  }
  for(const listener of preferenceListeners){try{listener(committed,{origin:'ordinary'});}catch{}}
}
// A discrete edit may only update its own fields in the current template.
export async function saveMonitorHudChoice(context: string, submitted: MonitorHudChoice,
  admit?: () => boolean, power?: MonitorTemplatePower): Promise<MonitorOutputPreferences> {
  const choice = { ...submitted };
  let requested: MonitorOutputPreferences | undefined;
  let committed: MonitorOutputPreferences;
  const mutate = (settings: UnifiedSettings) => {
    if (admit && !admit()) throw Error('监控编辑已失效，请重新选择');
    const current = effectiveMonitorOutput(settings);
    requested = applyMonitorHudChoice(selectableMonitorOutput(current), context, choice);
    settings.rtss.monitorOutput = mergeMonitorPreferences(current, requested);
  };
  const selected = (settings: UnifiedSettings) => selectableMonitorOutput(settings.rtss.monitorOutput);
  const confirms = (preferences: MonitorOutputPreferences) => matchesMonitorHudChoice(preferences, context, choice, requested);
  try {
    committed = choice.key === 'underlayImage' ? await updateMonitorUnderlayWithReceipt(mutate, selected, confirms, power)
      : await updateMonitorEditorWithReceipt(mutate, selected, confirms, power,
          choice.key === 'visibility' ? (_before, _next, global) => {
            // Reconfirming the live choice also repairs a stale startup snapshot.
            const prior = global as Partial<MonitorOutputPreferences> | undefined;
            const timing = choice.value;
            return prior?.ymcc
              ? [prior, withSharedHudTiming(prior, timing)]
              : [{ ymccVisibility: prior?.ymccVisibility }, { ymccVisibility: timing }];
          } : monitorBootEdit);
  } catch (error) {
    if (error instanceof MonitorUnderlayWriteConflict) {
      if (power) await confirmMonitorSettingsPublication(power);
      power?.check();
      const current = selectableMonitorOutput(error.monitorOutput);
      if (monitorHudChoiceContext(current) === context && current.ymcc.underlayPreset === 'custom')
        throw new MonitorUnderlayChanged(current.ymcc.underlayImage ?? '');
    }
    throw error;
  }
  if (!confirms(committed)) throw Error('监控设置保存回读不一致');
  if (power) await confirmMonitorSettingsPublication(power);
  power?.check();
  for (const listener of preferenceListeners) { try { listener(committed, { origin: 'ordinary' }); } catch {} }
  return committed;
}
export type MonitorTemplatePower = NonNullable<Parameters<typeof updateMonitorEditorWithReceipt>[3]>;
export async function saveMonitorHudTemplate(template: HudTemplateId, revision: number,
  admit?: (current: MonitorOutputPreferences) => boolean, power?: MonitorTemplatePower): Promise<MonitorOutputPreferences | undefined> {
  if ((template !== 'A' && template !== 'B') || !Number.isSafeInteger(revision) || revision < 1) return;
  let requested: MonitorOutputPreferences | undefined;
  const select = (settings: UnifiedSettings) => normalizeMonitorOutput(effectiveMonitorOutput(settings));
  class Unchanged extends Error {}
  const mutate = (settings: UnifiedSettings) => {
    const saved = select(settings);
    if (admit && !admit(saved)) throw Error('MONITOR_TEMPLATE_CONTEXT_CHANGED');
    if (revision <= (saved.ymccTemplateRevision ?? 0) || (admit && template === saved.ymccTemplate)) {
      if (admit) throw new Unchanged();
      return;
    }
    requested = switchMonitorHudTemplate(saved, template, revision);
    settings.rtss.monitorOutput = mergeMonitorPreferences(settings.rtss.monitorOutput, requested);
  };
  // Production gestures supply the originating input owner and use the locked editor write.
  let receipt: MonitorOutputPreferences | undefined;
  if (admit) {
    try {
      receipt = await updateMonitorEditorWithReceipt(mutate, select,
        (saved) => !!requested && equalSettingsDocuments(saved, requested), power, monitorBootEdit);
    } catch (error) {
      if (error instanceof Unchanged) return;
      throw error;
    }
  } else await updateSettings(mutate);
  if (power) await confirmMonitorSettingsPublication(power);
  power?.check();
  const published = receipt ?? requested;
  if (published) for (const listener of preferenceListeners) { try { listener(published, { origin: 'ordinary' }); } catch {} }
  return receipt ? selectableMonitorOutput(receipt) : undefined;
}
async function usesGlobalDesktop(prefs:MonitorOutputPreferences,owner:YmccHudOutputAdapter|null):Promise<boolean>{
  if(prefs.output!=='ymcc')return false;
  // The explicit desktop choice stays local even if its window is unavailable.
  if(prefs.ymccCarrier==='desktop')return true;
  return owner?.globalFor?await owner.globalFor(prefs):owner?.global===true;
}
export async function readMonitorOutputRuntime(preferences?: MonitorOutputPreferences, power: MonitorStartupPower | null = captureSharedPowerPublicationPermit()): Promise<{ applied: AppliedMonitorOutput; backend: boolean | null; ymccAvailable: boolean; rtssScale: number | null; rtssTemplate: RtssMonitorTemplate | null; steam: SteamMonitorState }> {
  const prefs=preferences ? normalizeMonitorOutput(preferences) : await readMonitorOutputPreferences();
  const owner=adapter;
  const readVisibility=async()=>owner?.state?await owner.state():owner&&await owner.visible()?'shown':'hidden';
  const unavailableSteam=(reason:string):SteamMonitorState=>({ok:false,available:false,pending:false,liveConfirmed:false,reason,position:0,detail:1,scale:1,saturation:1,opacity:1});
  if(prefs.output==='ymcc'){
    // Read the actual carrier, not a fresh routing decision or another OSD.
    const [available,visibility]=await Promise.all([
      Promise.resolve().then(()=>owner?.available(prefs)??false).catch(()=>false),
      readVisibility().catch(()=>'unknown' as const),
    ]);
    const current=owner!==null&&owner===adapter;
    return {applied:!current||visibility==='unknown'?'unknown':visibility==='shown'||visibility==='armed'?'ymcc':'off',
      backend:null,ymccAvailable:current&&available,rtssScale:null,rtssTemplate:null,steam:unavailableSteam('ymcc-output-scope')};
  }
  if (!power?.current()) throw new MonitorOutputPublicationUnconfirmed();
  const [steam, visibility, ymccAvailable, session]=await Promise.all([
    steamSettings.get<SteamMonitorState>('monitor',undefined,power.wire),readVisibility(),
    owner?.available(prefs)??false,deckySidebar.get().catch(()=>null)
  ]);
  if(!power.current()||!await confirmSharedPowerPublication(power)||!power.current()||steam.reason==='steam-monitor-power-expired')
    throw new MonitorOutputPublicationUnconfirmed();
  const absent=session?.steamKnown===true&&session.steamRunning===false;
  const unknown=owner!==adapter||visibility==='unknown'||!absent&&(!steam.available||!steam.ok||steam.via!=='live'||steam.liveConfirmed!==true);
  const shown=visibility==='shown'||visibility==='armed',steamShown=!absent&&steam.position!==0;
  const applied:AppliedMonitorOutput=unknown||shown&&steamShown?'unknown':shown?'ymcc':steamShown?'steam':'off';
  return {applied,backend:null,ymccAvailable,rtssScale:null,rtssTemplate:null,steam};
}
async function requireMonitorCurrent(current?:MonitorOutputCurrent){if(current&&!await current())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');}
export async function applySteamMonitorPosition(position:number,current?:MonitorOutputCurrent) {
  if(current)await requireMonitorCurrent(current);
  const state = await steamSettings.applyMonitor<SteamMonitorState>({ position },
    current?.bootContext?{origin:'boot-mode',bootContext:current.bootContext}:{},current?.startupPower?.wire);
  if(current)await requireMonitorCurrent(current);
  return { confirmed: state.ok === true && state.available === true && !state.pending && state.applicationConfirmed === true && state.via === 'live' && state.liveConfirmed === true && state.position === position,
    reason: state.pending ? 'Steam 设置仍排队，需先确认实时应用；未启用另一路。' : 'Steam 未回执实时目标位置。' };
}
const outputCoordinator = createMonitorOutputCoordinator({
  ownsYmcc:()=>adapter!==null,
  reportRtssRetirementFailure(reason){ console.warn('旧 RTSS 监控 OSD 关闭未确认：'+reason); },
  async capabilities(prefs, current) {
    const owner=adapter;
    const power = current?.startupPower ?? captureSharedPowerPublicationPermit();
    if(prefs.output==='rtss')return {steam:false,ymcc:false,ymccOwned:owner!==null};
    if(await usesGlobalDesktop(prefs,owner)){
      const available=prefs.enabled&&owner ? await Promise.resolve().then(()=>owner.available(prefs)).catch(()=>false) : false;
      return {steam:false,ymccGlobal:true,ymccOwned:owner!==null,ymcc:adapter===owner&&available};
    }
    if (!power?.current()) throw new MonitorOutputPublicationUnconfirmed();
    const [state, session] = await Promise.all([
      steamSettings.get<SteamMonitorState>('monitor', undefined, power.wire).catch(() => null),
      deckySidebar.get().catch(() => null),
    ]);
    const ymcc = await (adapter?.available(prefs) ?? false);
    if (!power.current() || !await confirmSharedPowerPublication(power) || !power.current() || state?.reason === 'steam-monitor-power-expired')
      throw new MonitorOutputPublicationUnconfirmed();
    const steamAbsent=session?.steamKnown===true&&session.steamRunning===false;
    return { steamAbsent,ymccOwned:!!adapter,steam: state?.ok === true && state.available === true && state.via === 'live' && state.liveConfirmed === true, ymcc };
  },
  // Old monitor selections are normalized to the built-in classic HUD.
  // No external OSD process, profile, or lifecycle action belongs to this adapter.
  async ensureRtss(){throw Error('RTSS 监控已迁移');},
  setSteam: applySteamMonitorPosition,
  async setRtss(show){
    return {confirmed:!show,reason:show?'RTSS 监控已迁移':'外部监控未接入'};
  },
  async setYmcc(show, prefs,current) {
    if(current)await requireMonitorCurrent(current);
    const result=adapter ? await adapter.setVisible(show, prefs,current) : { confirmed: false, reason: 'YMCC 常驻输出适配器不可用' };
    if(current)await requireMonitorCurrent(current);return result;
  },
});
async function applyMonitorOutput(prefs:MonitorOutputPreferences,options:BootPreferenceWrite,requestCurrent?:()=>boolean|Promise<boolean>,recovering=false,startupPower?:MonitorStartupPower){
  let submitted=captureBootPreferenceWrite(options);
  const originalBoot=submitted.bootContext;
  const startupReceiptOwner=originalBoot?bootStartupReceiptOwner(originalBoot):cachedBootStartupReceiptOwner();
  const receiptPower=startupReceiptOwner?(startupPower??captureSharedPowerPublicationPermit()):null;
  const value=normalizeMonitorOutput(prefs);
  const bootHudRecovery=!!(originalBoot&&recovering&&requestCurrent&&value.enabled&&value.output==='ymcc');
  const savedMonitorMatches=(settings:UnifiedSettings)=>equalSettingsDocuments(normalizeMonitorOutput(effectiveMonitorOutput(settings)),value);
  const checkPower = () => {
    if (startupPower && !startupPower.current()) throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
  };
  const readBootSettings = () => startupPower
    ? loadScopedSettings({ ...startupPower.wire, check: checkPower })
    : loadSettings({ requireReady: true });
  if(originalBoot&&requestCurrent&&bootHudRecovery){
    if(!await requestCurrent() || (startupPower && !startupPower.current()))throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
    const settings = await readBootSettings();
    if (!await requestCurrent() || !savedMonitorMatches(settings)) throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
    checkPower();
    try{assertBootPreferenceOwner(settings,submitted);}
    catch(error){
      // The same startup publishes its completed snapshot and provisional
      // receipt after the first attempt. Rebind only to that durable claim.
      const boot=startupReceiptOwner?.boot,owner=bootStartupReceiptOwner(settings);
      const prior=normalizeBootStartupResult(originalBoot.extensions.bootModesStartupResult,boot);
      const receipt=normalizeBootStartupResult(settings.extensions?.bootModesStartupResult,boot);
      const mode=settings.extensions?.bootModes as {schema?:number;revision?:number;current?:string}|undefined;
      const monitor=receipt?.modules?.monitor;
      if(!startupReceiptOwner?.writeId||!owner||owner.boot!==boot||owner.writeId!==startupReceiptOwner.writeId||
         settings.extensions?.bootModesActiveBoot!==boot||!prior||prior.status==='failed'||!receipt||receipt.status==='failed'||
         receipt.mode!==prior.mode||receipt.sourceRevision!==prior.sourceRevision||receipt.revision<prior.revision||
         mode?.schema!==1||mode.current!==receipt.mode||!Number.isSafeInteger(mode.revision)||Number(mode.revision)<receipt.revision||
         !monitor?.requested||!['waiting','requested','failed','active'].includes(monitor.state)||
         !equalSettingsDocuments(normalizeMonitorOutput(monitor.requested),value))throw error;
      submitted=captureBootPreferenceWrite({origin:'boot-mode',bootContext:{input:settings.input,extensions:projectBootPreferenceExtensions(settings.extensions)}});
    }
  }
  const current:MonitorOutputCurrent|undefined=submitted.bootContext||requestCurrent||startupPower?async()=>{
    if(startupPower&&!startupPower.current())return false;
    if(requestCurrent&&!await requestCurrent())return false;
    if(submitted.bootContext){
      const settings = await readBootSettings();
      if (startupPower && !startupPower.current()) return false;
      assertBootPreferenceOwner(settings,submitted);
      // A peer can change the effective output without editing the boot bank.
      if ((!recovering || bootHudRecovery) && !savedMonitorMatches(settings)) return false;
    }
    if(requestCurrent&&!await requestCurrent())return false;
    return !startupPower||startupPower.current();
  }:undefined;
  if(current&&submitted.bootContext)Object.defineProperty(current,'bootContext',{value:submitted.bootContext,enumerable:false});
  if(current&&startupPower)Object.defineProperty(current,'startupPower',{value:startupPower,enumerable:false});
  if(current)await requireMonitorCurrent(current);
  checkPower();
  const intent:MonitorOutputIntent={id:++nextIntentId,preferences:structuredClone(value),write:captureBootPreferenceWrite(submitted),...(recovering?{recovery:true}:{}),...(startupReceiptOwner?{startupReceiptOwner}:{})};++outputApplyCount;publishApplying(intent);
  try{
    const result=await outputCoordinator.apply(value,current);
    if(current)await requireMonitorCurrent(current);
    // A carrier can acknowledge before the Native suspend notification reaches this view.
    if (startupPower && !await confirmSharedPowerPublication(startupPower)) throw new MonitorOutputPublicationUnconfirmed();
    checkPower();
    for(const listener of applyListeners){try{listener(value,result,copyMonitorIntent(intent),receiptPower);}catch{}}
    return result;
  }finally{--outputApplyCount;publishApplying();}
}
export const monitorOutputCoordinator={
  resumeRtssRetirement(prefs: MonitorOutputPreferences, options: BootPreferenceWrite, power: MonitorStartupPower, isCurrent: () => boolean, readyAfterBoundary: boolean) {
    const submitted = captureBootPreferenceWrite(options);
    const check = () => {
      if (!power.current() || !isCurrent()) throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
    };
    const current: MonitorOutputCurrent = Object.assign(async () => {
      check();
      if (submitted.bootContext) {
        const settings = await loadScopedSettings({ ...power.wire, check });
        check();
        assertBootPreferenceOwner(settings, submitted);
      }
      return true;
    }, { bootContext: submitted.bootContext, startupPower: power });
    outputCoordinator.resumeRtssRetirement(prefs, current, readyAfterBoundary);
  },
  apply:(prefs:MonitorOutputPreferences,options:BootPreferenceWrite={},recoveryCurrent?:()=>boolean|Promise<boolean>,power?:MonitorStartupPower)=>
    applyMonitorOutput(prefs,options,recoveryCurrent,!!recoveryCurrent,power),
  applyExplicit:(prefs:MonitorOutputPreferences,current:()=>boolean)=>applyMonitorOutput(prefs,{},current),
  applyScoped:(prefs:MonitorOutputPreferences,power:MonitorStartupPower,current:()=>boolean)=>
    applyMonitorOutput(prefs,{},current,false,power),
  applyStartup:(prefs:MonitorOutputPreferences,options:BootPreferenceWrite,power:MonitorStartupPower)=>
    applyMonitorOutput(prefs,options,undefined,false,power),
};

/** Atomic enabled-only shortcut edit; retain the current output, appearance and unknown fields. */
export async function updateMonitorOutputEnabled(operation: 'toggle' | 'show' | 'hide',
  power?: NonNullable<Parameters<typeof updateSettingsWithReceipt>[2]>,
  acceptedCommit?: (preferences: MonitorOutputPreferences) => void): Promise<MonitorOutputPreferences> {
  const value = await updateSettingsWithReceipt(document => {
    const raw = effectiveMonitorOutput(document);
    const previous = selectableMonitorOutput(raw);
    const enabled = operation === 'toggle' ? !previous.enabled : operation === 'show';
    const retained = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    document.rtss = { ...document.rtss, monitorOutput: { ...retained, enabled } };
  }, committed => selectableMonitorOutput(committed.rtss.monitorOutput), power && acceptedCommit ? {
    ...power, onCommitted: document => acceptedCommit(selectableMonitorOutput(document.rtss.monitorOutput)),
  } : power);
  if (!power) acceptedCommit?.(structuredClone(value));
  // A committed preference survives sleep, but its old request must not
  // publish a new output intent after the receipt arrives.
  if (power) { await power.confirm(); power.check(); }
  for (const listener of preferenceListeners) { try { listener(structuredClone(value),{origin:'ordinary'}); } catch { /* observer isolation */ } }
  return value;
}
