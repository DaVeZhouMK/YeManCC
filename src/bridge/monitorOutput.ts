import { admitGamepadStatusPosition, admitHudDragPlacement, matchesHudDragPlacement, sameHudDragCoordinates, type HudDragPlacement } from './monitorHudDrag';
import { deckySidebar } from './deckySidebar';
import { readSettingsSection, saveSettingsSection, updateSettings, updateMonitorEditorWithReceipt, updateMonitorUnderlayWithReceipt, MonitorUnderlayWriteConflict, loadSettings, cachedBootStartupReceiptOwner, type UnifiedSettings } from './settingsRepository';
import { captureBootPreferenceWrite, assertBootPreferenceOwner, bootStartupReceiptOwner, projectBootPreferenceExtensions, type BootStartupReceiptOwner, type BootPreferenceWrite } from './bootModeGlobalPreferences';
import { normalizeBootStartupResult } from './bootModeModel';
import { equalSettingsDocuments } from './settingsBaseline';
import { steamSettings, type SteamMonitorState } from './steamSettings';
import { rtssRunning, toggleRtss, readOverlayLayout, setOverlayLayout, readRtssZoom, readRtssMonitorState } from './yeman';
import { createMonitorOutputCoordinator, type AppliedMonitorOutput, type OutputAck, type MonitorOutputCurrent } from './monitorOutputCoordinator';
import { captureRtssOsdIntent } from './rtssOsdIntent';
import { normalizeMonitorOutput, switchMonitorHudTemplate, type HudTemplateId, selectableMonitorOutput, type RtssMonitorTemplate, type MonitorOutputPreferences } from './monitorHudModel';
import { applyMonitorHudChoice, matchesMonitorHudChoice, monitorEditorContext, monitorHudChoiceContext, MonitorUnderlayChanged, type MonitorHudChoice } from './monitorHudModel';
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
const applyListeners=new Set<(prefs:MonitorOutputPreferences,result:{ok:boolean;applied:AppliedMonitorOutput},intent?:MonitorOutputIntent)=>void>();
export function onMonitorOutputApplied(listener:(prefs:MonitorOutputPreferences,result:{ok:boolean;applied:AppliedMonitorOutput},intent?:MonitorOutputIntent)=>void):()=>void {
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
export async function readMonitorOutputPreferences(readRtss:()=>Promise<UnifiedSettings['rtss']>=()=>readSettingsSection('rtss')): Promise<MonitorOutputPreferences> {
  const section = await readRtss(); return selectableMonitorOutput(section.monitorOutput);
}
function mergeMonitorPreferences(previous:unknown,next:MonitorOutputPreferences){
  const raw=previous&&typeof previous==='object'&&!Array.isArray(previous)?previous as Record<string,unknown>:{};
  const child=raw.ymcc&&typeof raw.ymcc==='object'&&!Array.isArray(raw.ymcc)?raw.ymcc as Record<string,unknown>:{};
  const ymcc={...child,...next.ymcc};
  if(next.ymcc.dragX===undefined||next.ymcc.dragY===undefined){delete ymcc.dragX;delete ymcc.dragY;}
  const merged:Record<string,unknown>={...raw,...next,ymcc};
  delete merged.mouseStatusEnabled;
  return merged;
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
  class Unchanged extends Error { constructor(readonly saved: MonitorOutputPreferences) { super(); } }
  const confirms = (saved: MonitorOutputPreferences) => monitorEditorContext(saved) === context &&
    [...changes.values()].every(change => change.matches(saved));
  let saved: MonitorOutputPreferences;
  try {
    saved = await updateMonitorEditorWithReceipt(settings => {
      const raw = settings.rtss.monitorOutput;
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
    }, settings => selectableMonitorOutput(settings.rtss.monitorOutput), confirms, power);
  } catch (error) {
    if (error instanceof Unchanged) return { saved: error.saved, changed };
    throw error;
  }
  power?.check();
  if (retireRtss && rtssIntent()) outputCoordinator.rememberRtssOutput();
  for (const listener of preferenceListeners) { try { listener(saved, { origin: 'ordinary' }); } catch {} }
  return { saved, changed };
}

export async function saveMonitorOutputPreferences(prefs: MonitorOutputPreferences, options: BootPreferenceWrite = {}): Promise<MonitorOutputPreferences> {
  const rtssIntent = captureRtssOsdIntent();
  const submitted=captureBootPreferenceWrite(options);
  // Existing repository merges this nested display-only section. Frame limits,
  // startup choices, RTSS files and Steam account settings are not overwritten.
  let normalized=normalizeMonitorOutput(prefs);
  let retireRtss=false;
  await updateSettings(settings=>{
    const saved=normalizeMonitorOutput(settings.rtss.monitorOutput);
    retireRtss=saved.output==='rtss'&&saved.enabled&&normalized.output==='ymcc';
    // Save only the edited bank; queued work must not restore an old active
    // template or overwrite edits to the other bank.
    const edited=normalized.ymccTemplate??'A';
    const banks={...saved.ymccTemplates,[edited]:structuredClone(normalized.ymcc)};
    // A reset remains authoritative even after selecting the other bank.
    if((saved.ymccTemplateResets?.[edited]??0)>(normalized.ymccTemplateResets?.[edited]??0))banks[edited]=structuredClone(saved.ymccTemplates![edited]!);
    const resets:Partial<Record<HudTemplateId,number>>={};
    for(const bank of ['A','B'] as const){const value=Math.max(saved.ymccTemplateResets?.[bank]??0,normalized.ymccTemplateResets?.[bank]??0);if(value>0)resets[bank]=value;}
    if(Object.keys(resets).length)normalized={...normalized,ymccTemplateResets:resets};
    if((saved.ymccTemplateRevision??0)>(normalized.ymccTemplateRevision??0)){
      const selected=saved.ymccTemplate??'A';
      normalized={...normalized,ymccTemplate:selected,ymccTemplateRevision:saved.ymccTemplateRevision,ymcc:banks[selected]!,ymccTemplates:banks};
    }else normalized={...normalized,ymcc:banks[edited]!,ymccTemplates:banks};
    // A queued slider edit cannot move the HUD back over a newer native drag.
    if((saved.ymcc.dragRevision??0)>(normalized.ymcc.dragRevision??0)){
      const p=admitHudDragPlacement(saved.ymcc);if(p)normalized={...normalized,ymcc:{...normalized.ymcc,...p}};
    }
    if((saved.gamepadStatusPosition?.revision??0)>(normalized.gamepadStatusPosition?.revision??0))
      normalized={...normalized,gamepadStatusPosition:saved.gamepadStatusPosition};
    normalized=normalizeMonitorOutput(normalized);
    settings.rtss.monitorOutput=mergeMonitorPreferences(settings.rtss.monitorOutput,normalized);
  }, submitted);
  if(submitted.bootContext)assertBootPreferenceOwner(await loadSettings(),submitted);
  if(retireRtss&&rtssIntent())outputCoordinator.rememberRtssOutput();
  for(const listener of preferenceListeners){try{listener(normalized,captureBootPreferenceWrite(submitted));}catch{}}
  return normalized;
}
export async function saveMonitorHudPlacement(raw:HudDragPlacement, prior:HudDragPlacement,
  admit:(saved:MonitorOutputPreferences)=>boolean, power?:MonitorTemplatePower):Promise<void>{
  const p=admitHudDragPlacement(raw);
  if(!p||p.dragLocked||p.dragX===undefined||p.dragRevision<=prior.dragRevision||sameHudDragCoordinates(p,prior))return;
  let context:string|undefined, anchor:number|undefined;
  const select=(settings:UnifiedSettings)=>normalizeMonitorOutput(settings.rtss.monitorOutput);
  const committed=await updateMonitorEditorWithReceipt(settings=>{
    const saved=select(settings);
    if(!saved.enabled||saved.output!=='ymcc'||!admit(saved)||!matchesHudDragPlacement(saved.ymcc,prior))
      throw Error('MONITOR_PLACEMENT_CONTEXT_CHANGED');
    context=monitorEditorContext(saved);anchor=saved.ymcc.position;
    const updated=normalizeMonitorOutput({...saved,ymcc:{...saved.ymcc,...p}});
    settings.rtss.monitorOutput=mergeMonitorPreferences(settings.rtss.monitorOutput,updated);
  },select,saved=>saved.enabled&&monitorEditorContext(saved)===context&&saved.ymcc.position===anchor&&matchesHudDragPlacement(saved.ymcc,p),power);
  power?.check();
  for(const listener of preferenceListeners){try{listener(committed,{origin:'ordinary'});}catch{}}
}
export async function saveMonitorGamepadStatusPlacement(raw:unknown,priorRevision:number,admit:()=>boolean,power:{powerScope:import("./powerLifecycleState").SharedPowerWriteScope;powerPublicationRevision:number}):Promise<void>{
  const position=admitGamepadStatusPosition(raw);
  if(!position||!Number.isSafeInteger(priorRevision)||priorRevision<0||position.revision<=priorRevision)return;
  const select=(settings:UnifiedSettings)=>normalizeMonitorOutput(settings.rtss.monitorOutput);
  const committed=await updateMonitorEditorWithReceipt(settings=>{
    const saved=select(settings);
    if(!admit()||!saved.gamepadStatusEnabled||saved.ymcc.dragLocked||(saved.gamepadStatusPosition?.revision??0)!==priorRevision)
      throw Error('MONITOR_GAMEPAD_PLACEMENT_CONTEXT_CHANGED');
    settings.rtss.monitorOutput=mergeMonitorPreferences(settings.rtss.monitorOutput,{...saved,gamepadStatusPosition:position});
  },select,saved=>{
    const persisted=saved.gamepadStatusPosition;
    return saved.gamepadStatusEnabled&&persisted?.revision===position.revision&&persisted.x===position.x&&persisted.y===position.y;
  },{...power,check:()=>{if(!admit())throw Error('MONITOR_GAMEPAD_PLACEMENT_CONTEXT_CHANGED');}});
  // The write can commit before retirement; do not replay its receipt into another owner.
  if(!admit())return;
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
    const current = settings.rtss.monitorOutput;
    requested = applyMonitorHudChoice(selectableMonitorOutput(current), context, choice);
    settings.rtss.monitorOutput = mergeMonitorPreferences(current, requested);
  };
  const selected = (settings: UnifiedSettings) => selectableMonitorOutput(settings.rtss.monitorOutput);
  const confirms = (preferences: MonitorOutputPreferences) => matchesMonitorHudChoice(preferences, context, choice, requested);
  try {
    committed = choice.key === 'underlayImage' ? await updateMonitorUnderlayWithReceipt(mutate, selected, confirms, power)
      : await updateMonitorEditorWithReceipt(mutate, selected, confirms, power);
  } catch (error) {
    if (error instanceof MonitorUnderlayWriteConflict) {
      const current = selectableMonitorOutput(error.monitorOutput);
      if (monitorHudChoiceContext(current) === context && current.ymcc.underlayPreset === 'custom')
        throw new MonitorUnderlayChanged(current.ymcc.underlayImage ?? '');
    }
    throw error;
  }
  if (!confirms(committed)) throw Error('监控设置保存回读不一致');
  power?.check();
  for (const listener of preferenceListeners) { try { listener(committed, { origin: 'ordinary' }); } catch {} }
  return committed;
}
export type MonitorTemplatePower = NonNullable<Parameters<typeof updateMonitorEditorWithReceipt>[3]>;
export async function saveMonitorHudTemplate(template: HudTemplateId, revision: number,
  admit?: (current: MonitorOutputPreferences) => boolean, power?: MonitorTemplatePower): Promise<MonitorOutputPreferences | undefined> {
  if ((template !== 'A' && template !== 'B') || !Number.isSafeInteger(revision) || revision < 1) return;
  let requested: MonitorOutputPreferences | undefined;
  const select = (settings: UnifiedSettings) => normalizeMonitorOutput(settings.rtss.monitorOutput);
  class Unchanged extends Error {}
  const mutate = (settings: UnifiedSettings) => {
    const saved = normalizeMonitorOutput(settings.rtss.monitorOutput);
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
        (saved) => !!requested && equalSettingsDocuments(saved, requested), power);
    } catch (error) {
      if (error instanceof Unchanged) return;
      throw error;
    }
  } else await updateSettings(mutate);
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
export async function readMonitorOutputRuntime(preferences?: MonitorOutputPreferences): Promise<{ applied: AppliedMonitorOutput; backend: boolean | null; ymccAvailable: boolean; rtssScale: number | null; rtssTemplate: RtssMonitorTemplate | null; steam: SteamMonitorState }> {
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
  const usesSteam=prefs.output!=='rtss';
  const templateFor = (layout: string): RtssMonitorTemplate | null => layout === 'YeManOBS-W-1.ovl' ? 'W' : layout === 'YeManOBS-L-1.ovl' ? 'L' : layout === 'YeManOBS-JJ-1.ovl' ? 'J' : null;
  const processSample = rtssRunning();
  const [steam, {layout, visible: rtssVisible}, backend, zoom, ymccAvailable] = await Promise.all([
    usesSteam?steamSettings.get<SteamMonitorState>('monitor'):Promise.resolve(unavailableSteam('rtss-output-scope')),
    processSample.then(running => readRtssMonitorState(layout => running && templateFor(layout) !== null)),
    processSample, readRtssZoom(), prefs.output==='rtss'?false:owner?.available(prefs) ?? false,
  ]);
  const visibility=usesSteam?await readVisibility():'hidden';
  const visible=visibility==='shown';
  const rtssTemplate = templateFor(layout);
  const outputs: AppliedMonitorOutput[] = [];
  const session=usesSteam?await deckySidebar.get().catch(()=>null):null;
  const steamAbsent=session?.steamKnown===true&&session.steamRunning===false;
  if (usesSteam&&(owner!==adapter||visibility==='unknown'||!steamAbsent&&(!steam.available || !steam.ok || steam.via!=='live' || steam.liveConfirmed!==true))) return { applied: 'unknown', backend, ymccAvailable, rtssScale: zoom * 20, rtssTemplate, steam };
  if (usesSteam&&!steamAbsent&&steam.position !== 0) outputs.push('steam');
  // Recheck even when the layout or visibility cannot establish an output.
  if (!usesSteam && await rtssRunning().catch(() => null) !== backend)
    return { applied: 'unknown', backend: null, ymccAvailable, rtssScale: zoom * 20, rtssTemplate, steam };
  // Empty.ovl is an explicit no-output layout. Missing or foreign config
  // on a running RTSS is not proof that its managed output is off.
  if (prefs.output==='rtss' && backend && !rtssTemplate && layout!=='Empty.ovl')
    return { applied: 'unknown', backend, ymccAvailable, rtssScale: zoom * 20, rtssTemplate, steam };
  if (backend && rtssTemplate) {
    if (rtssVisible === null) return { applied: 'unknown', backend, ymccAvailable, rtssScale: zoom * 20, rtssTemplate, steam };
    if (rtssVisible) outputs.push('rtss');
  }
  if (visible || visibility === 'armed') outputs.push('ymcc');
  return { applied: outputs.length === 1 ? outputs[0] : outputs.length ? 'unknown' : 'off', backend, ymccAvailable, rtssScale: zoom * 20, rtssTemplate, steam };
}
async function requireMonitorCurrent(current?:MonitorOutputCurrent){if(current&&!await current())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');}
const outputCoordinator = createMonitorOutputCoordinator({
  ownsYmcc:()=>adapter!==null,
  reportRtssRetirementFailure(reason){ console.warn('旧 RTSS 监控 OSD 关闭未确认：'+reason); },
  async capabilities(prefs) {
    const owner=adapter;
    if(prefs.output==='rtss')return {steam:false,ymcc:false,ymccOwned:owner!==null};
    if(await usesGlobalDesktop(prefs,owner)){
      const available=prefs.enabled&&owner ? await Promise.resolve().then(()=>owner.available(prefs)).catch(()=>false) : false;
      return {steam:false,ymccGlobal:true,ymccOwned:owner!==null,ymcc:adapter===owner&&available};
    }
    const [state,session]=await Promise.all([steamSettings.get<SteamMonitorState>('monitor').catch(()=>null),deckySidebar.get().catch(()=>null)]);
    const steamAbsent=session?.steamKnown===true&&session.steamRunning===false;
    return { steamAbsent,ymccOwned:!!adapter,steam: state?.ok === true && state.available === true && state.via === 'live' && state.liveConfirmed === true, ymcc: await (adapter?.available(prefs) ?? false) };
  },
  async ensureRtss(current) {
    const running=await rtssRunning();if(current)await requireMonitorCurrent(current);
    if(!running){await toggleRtss(true,current);if(current)await requireMonitorCurrent(current);}
    const confirmed=await rtssRunning();if(current)await requireMonitorCurrent(current);
    if(!confirmed)throw Error('RTSS 后台未运行');
  },
  async setSteam(position,current) {
    if(current)await requireMonitorCurrent(current);
    const state = await steamSettings.applyMonitor<SteamMonitorState>({ position },current?.bootContext?{origin:'boot-mode',bootContext:current.bootContext}:{});
    if(current)await requireMonitorCurrent(current);
    return { confirmed: state.ok === true && state.available === true && !state.pending && state.applicationConfirmed === true && state.via === 'live' && state.liveConfirmed === true && state.position === position,
      reason: state.pending ? 'Steam 设置仍排队，需先确认实时应用；未启用另一路。' : 'Steam 未回执实时目标位置。' };
  },
  async setRtss(show, prefs,current) {
    // setOverlayLayout admits `current` inside the serialized RTSS write.
    // Do not yield before submitting and let a later OSD action overtake it.
    const visibilityOnly=!show&&prefs.output==='ymcc';
    const layout = show ? prefs.rtssTemplate : 'off';
    const state = await setOverlayLayout(layout, show ? Math.round(prefs.rtssScale / 20) : undefined, current, undefined,
      visibilityOnly ? { visibilityOnly: true } : undefined);
    if(current)await requireMonitorCurrent(current);
    if(visibilityOnly)return {confirmed:state.mode==='hidden'||state.mode==='absent',reason:'RTSS 游戏 OSD 关闭未确认。'};
    const target = show ? ({ W: 'YeManOBS-W-1.ovl', L: 'YeManOBS-L-1.ovl', J: 'YeManOBS-JJ-1.ovl' })[prefs.rtssTemplate] : 'Empty.ovl';
    // A stopped RTSS cannot draw; its OFF setting was saved and checked for
    // the next start. Showing an output still requires a live template ACK.
    const loaded = state.mode === 'live' ? await readOverlayLayout() : undefined;
    if(current)await requireMonitorCurrent(current);
    return { confirmed: state.mode === 'live' ? loaded === target : !show, reason: 'RTSS 模板加载/读回未确认；未继续开启目标。' };
  },
  async setYmcc(show, prefs,current) {
    if(current)await requireMonitorCurrent(current);
    const result=adapter ? await adapter.setVisible(show, prefs,current) : { confirmed: false, reason: 'YMCC 常驻输出适配器不可用' };
    if(current)await requireMonitorCurrent(current);return result;
  },
});
async function applyMonitorOutput(prefs:MonitorOutputPreferences,options:BootPreferenceWrite,requestCurrent?:()=>boolean|Promise<boolean>,recovering=false){
  let submitted=captureBootPreferenceWrite(options);
  const originalBoot=submitted.bootContext;
  const startupReceiptOwner=originalBoot?bootStartupReceiptOwner(originalBoot):cachedBootStartupReceiptOwner();
  const value=normalizeMonitorOutput(prefs);
  const bootHudRecovery=!!(originalBoot&&recovering&&requestCurrent&&value.enabled&&value.output==='ymcc');
  const savedMonitorMatches=(settings:UnifiedSettings)=>equalSettingsDocuments(normalizeMonitorOutput(settings.rtss.monitorOutput),value);
  if(originalBoot&&requestCurrent&&bootHudRecovery){
    if(!await requestCurrent())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
    const settings=await loadSettings();
    if(!savedMonitorMatches(settings))throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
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
  const current:MonitorOutputCurrent|undefined=submitted.bootContext||requestCurrent?async()=>{
    if(requestCurrent&&!await requestCurrent())return false;
    if(submitted.bootContext){
      const settings=await loadSettings();
      assertBootPreferenceOwner(settings,submitted);
      if(bootHudRecovery&&!savedMonitorMatches(settings))return false;
    }
    return !requestCurrent||await requestCurrent();
  }:undefined;
  if(current&&submitted.bootContext)Object.defineProperty(current,'bootContext',{value:submitted.bootContext,enumerable:false});
  if(current)await requireMonitorCurrent(current);
  const intent:MonitorOutputIntent={id:++nextIntentId,preferences:structuredClone(value),write:captureBootPreferenceWrite(submitted),...(recovering?{recovery:true}:{}),...(startupReceiptOwner?{startupReceiptOwner}:{})};++outputApplyCount;publishApplying(intent);
  try{
    const result=await outputCoordinator.apply(value,current);
    if(current)await requireMonitorCurrent(current);
    for(const listener of applyListeners){try{listener(value,result,copyMonitorIntent(intent));}catch{}}
    return result;
  }finally{--outputApplyCount;publishApplying();}
}
export const monitorOutputCoordinator={
  apply:(prefs:MonitorOutputPreferences,options:BootPreferenceWrite={},recoveryCurrent?:()=>boolean|Promise<boolean>)=>
    applyMonitorOutput(prefs,options,recoveryCurrent,!!recoveryCurrent),
  applyExplicit:(prefs:MonitorOutputPreferences,current:()=>boolean)=>applyMonitorOutput(prefs,{},current),
};

/** Atomic enabled-only shortcut edit; retain the current output, appearance and unknown fields. */
export async function updateMonitorOutputEnabled(operation: 'toggle' | 'show' | 'hide'): Promise<MonitorOutputPreferences> {
  let selected: MonitorOutputPreferences | null = null;
  await updateSettings(document => {
    const raw = document.rtss.monitorOutput;
    const previous = selectableMonitorOutput(raw);
    const enabled = operation === 'toggle' ? !previous.enabled : operation === 'show';
    const retained = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    document.rtss = { ...document.rtss, monitorOutput: { ...retained, enabled } };
    selected = selectableMonitorOutput(document.rtss.monitorOutput);
  });
  const value = selected as MonitorOutputPreferences | null;
  if (!value) throw new Error('SHORTCUT_SOURCE_CHANGED');
  for (const listener of preferenceListeners) { try { listener(structuredClone(value),{origin:'ordinary'}); } catch { /* observer isolation */ } }
  return value;
}
