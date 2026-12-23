// Global intents use the original schedule queue and input CAS owner. No new
// policy, hardware writer, configuration file or background worker lives here.
import type { PerformanceScheduleConfig } from './performanceSchedule';
import type { InputSettingsSnapshot } from './settingsRepository';
import type { PowerLifecycleState } from './api';
import type { captureSharedPowerPublicationPermit } from './powerLifecycleState';
import type { RelayMutationContext } from './deckyMirrorRelay';
import type { MirrorActionResult } from './deckyFanActions';
import type { MirrorField } from '../../decky-plugin/src/mirrorClient';
import { currentVirtualTargetPolicy } from './virtualTargetPolicyState';
import { virtualTargetOptions, virtualTargetSelectionError, requireVirtualTargetAllowed, type VirtualTargetPolicy } from './virtualTargetPolicy';
import { DECKY_PAD_CHOICES, DECKY_GYRO_CHOICES, DECKY_GYRO_CONTROLS, gyroControlEnabled } from './deckyInputOptions';
import { type GyroPresetKey, gyroMotionForEnable, gyroMotionParamsForPreset, gyroPresetSwitchPatch, isGyroPresetKey } from './gyroPresetModel';

// GyroMotionView remembers UI mode in presets but native 'on' with a key
// means hold-to-suppress. Preserve the remembered key while always-on.
function tuningValues(motion: InputSettingsSnapshot['gyroMotion'], preset: GyroPresetKey) {
 const stored = motion.presets?.[preset];
 const values:Record<string,string> = {};
 for (const [key, control] of Object.entries(DECKY_GYRO_CONTROLS)) {
  const remembered = stored?.[key];
  let raw = remembered ?? motion[key];
  if (key==='motionMode' && remembered==null && raw==='on' &&
      /^(RT|LT|RB|LB)$/i.test(String(motion.motionTrigger))) raw='suppress';
  if ('choices' in control) {
   if (key==='motionTrigger'||key==='aimingSightsTrigger') raw=String(raw??'').toUpperCase();
   values[key]=control.choices.some(c=>c.data===raw)?raw:control.initial;
  } else {
   const {min,max,scale,initial}=control;
   values[key]=String(typeof raw==='number'&&Number.isFinite(raw)
    ? Math.round(Math.min(max,Math.max(min,raw))*scale)/scale : initial);
  }
 }
 return values;
}

function tuningPatch(current:GlobalMirrorRead,key:string,value:string) {
 const tuning=current.tuning;
 if(!tuning || !Object.prototype.hasOwnProperty.call(DECKY_GYRO_CONTROLS,key) ||
    !gyroControlEnabled(key,tuning.values))throw Error('GLOBAL_MIRROR_VALUE_DENIED');
 const control=DECKY_GYRO_CONTROLS[key];
 let chosen:string|number=value;
 if('choices' in control){
  if(!control.choices.some(c=>c.data===value))throw Error('GLOBAL_MIRROR_VALUE_DENIED');
 }else{
  chosen=Number(value);
  if(String(chosen)!==value || !Number.isSafeInteger(chosen*control.scale) ||
    chosen<control.min || chosen>control.max)throw Error('GLOBAL_MIRROR_VALUE_DENIED');
 }
 if(tuning.values[key]===value)return null;
 const preset=tuning.preset;
 const motion=(current.sidebar?.repair??current.input.gyroMotion) as InputSettingsSnapshot['gyroMotion'];
 const stored=motion.presets?.[preset];
 const params:Record<string,unknown>={};
 // Only the preset owns these advanced settings; keep them across a first
 // edit of legacy top-level input without copying device/calibration fields.
 for(const field of ['outputAxis','steeringAxis','gyroMultiplier','motionSensitivityX','motionSensitivityY',
    'accelerometerMultiplier','innerDeadzone','outerDeadzone','antiDeadzone','outputShape','invertHorizontal',
    'invertVertical','motionSensitivityArray','responseCurvePoints','autoCalibrate']){
  if(stored?.[field]===undefined&&motion[field]!==undefined)params[field]=motion[field];
 }
 // Only seed missing preset entries. Never round or replace unrelated
 // fine-grained values when a user changes one field in Decky.
 for(const [field,raw] of Object.entries(tuning.values)){
  if(stored?.[field]!==undefined)continue;
  params[field]='choices' in DECKY_GYRO_CONTROLS[field]?raw:
    typeof motion[field]==='number'?motion[field]:Number(raw);
 }
 params[key]=chosen;
 const native:Record<string,unknown>={};
 if(key==='motionMode'||key==='motionTrigger'){
  const trigger={motionMode:tuning.values.motionMode,motionTrigger:tuning.values.motionTrigger,[key]:chosen};
  Object.assign(params,trigger);
  Object.assign(native,gyroMotionParamsForPreset(preset,{[preset]:trigger}));
 }else{
  native[key]=key==='aimingSightsTrigger'&&!chosen?null:chosen;
 }
 // Input CAS deep-merges this preset only, preserving all sibling banks.
 return {gyroMotion:{...native,preset,activePreset:preset,presets:{[preset]:params}}};
}
export interface GlobalMirrorRead {sidebar?:{physical:boolean;direct:boolean;repair?:Record<string,unknown>};tuning?:{revision:number;preset:GyroPresetKey;values:Record<string,string>};schedule:PerformanceScheduleConfig;input:InputSettingsSnapshot;source:string;fields:Record<string,MirrorField>;}
export type ReadGlobalInputSettings = <T>(load: () => Promise<T>) => Promise<T>;
export type GlobalInputPower = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
export function globalMirrorRead(schedule:PerformanceScheduleConfig,input:InputSettingsSnapshot,policy:VirtualTargetPolicy|null=currentVirtualTargetPolicy(),sidebar=false):GlobalMirrorRead {
 const target=input.outputTarget||{},blocked=!!virtualTargetSelectionError(target.persona,policy);
 const field=(value:string,choices:MirrorField['choices'],supported=true):MirrorField=>({value,choices:structuredClone(choices),supported});
 const raw=input.gyroMotion||{};
 const physical=sidebar&&policy?.steamDeckSelfOutputBlocked===true;
 const direct=physical&&target.persona==='disabled'&&raw.activePreset==='steam';
 const xbox=sidebar&&target.persona==='elite';
 const selected=isGyroPresetKey(raw.activePreset)?raw.activePreset:isGyroPresetKey(raw.preset)?raw.preset:'fps';
 const repair=xbox&&selected==='steam'?gyroPresetSwitchPatch('fps',raw):undefined;
 // Project old incompatible settings without changing the raw admission stamp.
 const motion=repair?{...raw,...repair} as typeof raw:raw;
 const preset=repair?'fps':selected;
 const gyroSupported=direct||(target.persona!=='disabled'&&DECKY_PAD_CHOICES.some(o=>o.data===target.persona));
 const pads:MirrorField['choices']=virtualTargetOptions(DECKY_PAD_CHOICES,policy);
 if(physical){
  const index=pads.findIndex(o=>o.data==='steamdeck');
  // Keep a saved but blocked legacy selection visible until the user changes it.
  if(index>=0)pads.splice(index,blocked?0:1,{data:'steamdeck-direct',label:'SteamDeck · 直连'});
 }
 const presets=DECKY_GYRO_CHOICES.filter(o=>direct?o.data==='steam':!xbox||o.data!=='steam');
 const tuning=Number.isSafeInteger(input.revision)&&input.revision>=0&&gyroSupported&&!blocked&&motion.enabled===true&&target.gyroEnabled===true&&preset!=='steam'
  ? {revision:input.revision,preset,values:tuningValues(motion,preset)}:undefined;
 return {sidebar:sidebar?{physical,direct,repair}:undefined,tuning,schedule:structuredClone(schedule),input:structuredClone(input),source:JSON.stringify({schedule,input,...(policy?{virtualTargetPolicy:policy}:{})}),fields:{padPersona:field(direct?'steamdeck-direct':String(target.persona||'disabled'),pads),gyroEnabled:field(target.gyroEnabled===true&&motion.enabled===true&&gyroSupported?'on':'off',[{data:'off',label:'关闭'},{data:'on',label:'开启',...(blocked?{disabled:true}:{})}],gyroSupported),gyroPreset:field(preset,presets,gyroSupported&&!blocked&&!direct)}};
}
export function createGlobalMirrorActions(deps:{allowed:()=>boolean;game:()=>unknown;locked:()=>boolean;contextCurrent?:(context:RelayMutationContext)=>boolean;targetPolicy?:()=>VirtualTargetPolicy|null;side:()=> 'ac'|'dc'|null;read:()=>Promise<GlobalMirrorRead>;power:(context:RelayMutationContext)=>Promise<PowerLifecycleState>;acquire:(owner:string)=>(()=>void)|null;
cas:(revision:number,patch:Record<string,unknown>,isCurrent?:()=>boolean,options?:{powerPublication:GlobalInputPower})=>Promise<{ok:boolean;value:InputSettingsSnapshot}>;closeJoyxoff:(power?:GlobalInputPower)=>Promise<boolean>;finishInput?:(saved:boolean,context:RelayMutationContext,power?:GlobalInputPower)=>Promise<MirrorActionResult>;clearShortcut:(power?:GlobalInputPower)=>Promise<unknown>}) {
 return {async execute(args:Record<string,unknown>,context:RelayMutationContext&{readSettings?:ReadGlobalInputSettings;inputPower?:GlobalInputPower},onCommit?:(value:InputSettingsSnapshot,shortcutCleared:boolean)=>void):Promise<MirrorActionResult>{
  const tuning=typeof args.field==='string'&&args.field.startsWith('gyro.');
  if(Object.keys(args).length!==2||(!tuning&&!['padPersona','gyroEnabled','gyroPreset'].includes(String(args.field)))||typeof args.value!=='string')throw Error('GLOBAL_MIRROR_INVALID_REQUEST');
  // Default remains the no-game contract. YMCC may explicitly admit the same
  // confirmed game in global scope, fenced by its original profile receipt.
  const contextCurrent=()=>deps.contextCurrent?deps.contextCurrent(context):!deps.game()&&context.gameIdentity==='';
  if(!deps.allowed()||!contextCurrent()||deps.locked())throw Error('GLOBAL_MIRROR_CONTEXT_CHANGED');
  const release=deps.acquire('decky-global-mirror');if(!release)throw Error('GLOBAL_MIRROR_BUSY');
  const checkpoint=()=>{context.checkpoint();if(!deps.allowed()||!contextCurrent()||deps.locked())throw Error('GLOBAL_MIRROR_CONTEXT_CHANGED');};
  const verifyPower = async (check: () => void) => {
   check();
   const permit = context.inputPower;
   if (permit && !permit.current()) throw Error('GLOBAL_MIRROR_POWER_NOT_READY');
   const power = await deps.power(context);
   check();
   if (power.generation !== context.generation || power.phase !== 'ready' || !power.hardwareWritesAllowed ||
       permit && (!permit.current() || power.publicationRevision !== permit.wire.powerPublicationRevision ||
        power.suspendSerial !== permit.wire.powerScope[1] || power.observedNotificationSequence !== permit.wire.powerScope[2])) {
    throw Error('GLOBAL_MIRROR_POWER_NOT_READY');
   }
  };
  const gate = () => verifyPower(checkpoint);
  const committed=async(value:InputSettingsSnapshot)=>{
   if(deps.finishInput){const outcome=await deps.finishInput(true,context,context.inputPower);onCommit?.(value,false);return outcome;}
   // Standalone consumers retain their original native owner; never infer a
   // fresh runtime ACK from the saved input's previous applyStatus.
   let acknowledged=false;
   try {
    const checkDispatch = () => {
     context.checkpoint();
     if (!deps.allowed() || !contextCurrent()) throw Error('GLOBAL_MIRROR_CONTEXT_CHANGED');
    };
    const permit = context.inputPower;
    if (permit) await verifyPower(checkDispatch);
    checkDispatch();
    if (permit && !permit.current()) throw Error('GLOBAL_MIRROR_POWER_NOT_READY');
    const result = await deps.clearShortcut(permit);
    const accepted = result === true || !!result && typeof result === 'object' && (result as {ok?: boolean}).ok === true;
    if (accepted && permit) await verifyPower(checkDispatch);
    checkDispatch();
    acknowledged = accepted && (!permit || permit.current());
   } catch {/* The durable input remains saved; no automatic retry. */}
   onCommit?.(value,acknowledged);
   return {saved:true,applied:false,pending:true,notice:acknowledged?'输入设置已保存；等待 YMCC 输入服务确认':'输入设置已保存；运行确认未完成，不自动重试'};
  };
  try{
   await gate();const current=await (context.readSettings?context.readSettings(deps.read):deps.read());checkpoint();if(!context.controlAdmission?.global||current.source!==context.controlAdmission.global)throw Error('GAME_MIRROR_SOURCE_CHANGED');
   const checkTarget=()=>{
    const policy=deps.targetPolicy?deps.targetPolicy():currentVirtualTargetPolicy();
    if(current.sidebar&&current.sidebar.physical!==(policy?.steamDeckSelfOutputBlocked===true))throw Error('GAME_MIRROR_SOURCE_CHANGED');
    requireVirtualTargetAllowed(args.field==='padPersona'?args.value:current.input.outputTarget?.persona,
    policy,args.field==='padPersona'?args.value!=='disabled':tuning||args.field==='gyroPreset'||args.value==='on');
   };
   checkTarget();
   const save=async(patch:Record<string,unknown>)=>{
    if(current.sidebar?.repair&&args.field!=='padPersona'&&args.field!=='gyroPreset'){
     const next=patch.gyroMotion as Record<string,unknown>;
     const repair=current.sidebar.repair;
     const banks=repair.presets as Record<string,object>;
     const edit=next.presets as Record<string,object>|undefined;
     patch.gyroMotion={...repair,...next,presets:{...banks,fps:{...banks.fps,...edit?.fps}}};
    }
    await gate();checkTarget();
    const result=await deps.cas(current.input.revision,{...patch,gameOverride:null},()=>{try{checkpoint();checkTarget();return true;}catch{return false;}},
     context.inputPower?{powerPublication:context.inputPower}:undefined);
    if(!result.ok)throw Error('GAME_MIRROR_SOURCE_CHANGED');
    return committed(result.value);
   };
   if(tuning){
    const patch=tuningPatch(current,String(args.field).slice(5),args.value);
    if(!patch)return {saved:false,applied:false,notice:'陀螺仪参数未改变'};
    return await save(patch);
   }
   const data=current.fields[String(args.field)];if(!data?.supported||!data.choices.some(o=>o.data===args.value&&!o.disabled))throw Error('GLOBAL_MIRROR_VALUE_DENIED');
   if(args.field==='gyroEnabled'||args.field==='gyroPreset'){
    if(args.field==='gyroPreset'&&current.fields.gyroEnabled.value!=='on')throw Error('GLOBAL_MIRROR_GYRO_DISABLED');
    if(data.value===args.value)return {saved:false,applied:false,notice:'全局陀螺仪设置未改变'};
    const motion=current.input.gyroMotion||{};
    const patch:Record<string,unknown>=args.field==='gyroEnabled'
      ? {outputTarget:{gyroEnabled:args.value==='on'},gyroMotion:{enabled:args.value==='on',...(args.value==='on'?(current.sidebar?.repair?{outputMode:'virtual-stick'}:gyroMotionForEnable(motion)):{})}}
      : {outputTarget:{gyroEnabled:true},gyroMotion:{...gyroPresetSwitchPatch(args.value as GyroPresetKey,motion),enabled:true,outputMode:'virtual-stick'}};
    return await save(patch);
   }
   const target=current.input.outputTarget||{},motion=current.input.gyroMotion||{};
   const direct=args.value==='steamdeck-direct'&&current.sidebar?.physical;
   const persona=direct?'disabled':args.value;
   const patch:Record<string,any>={outputTarget:{persona,buttonMappingEnabled:persona!=='disabled'}};
   if(direct||current.sidebar?.direct||(current.sidebar&&persona==='elite'&&(current.fields.gyroPreset.value==='steam'||current.sidebar.repair))){
    const linked=motion.virtualPadLink!==false&&target.buttonMappingEnabled!==true;
    const power=direct===true||(persona!=='disabled'&&(target.gyroEnabled===true||linked));
    patch.outputTarget.gyroEnabled=power;
    patch.gyroMotion={...gyroPresetSwitchPatch(direct?'steam':'fps',motion),enabled:power,outputMode:'virtual-stick'};
   }else if(persona==='disabled'){patch.outputTarget.gyroEnabled=false;patch.gyroMotion={enabled:false};}
   else if(motion.virtualPadLink!==false&&!(target.buttonMappingEnabled===true&&target.persona!=='disabled')){patch.outputTarget.gyroEnabled=true;patch.gyroMotion=gyroMotionForEnable(motion);}
   if(persona==='steamdeck'){if(context.inputPower)await gate();checkTarget();await deps.closeJoyxoff(context.inputPower);checkpoint();}
   return await save(patch);
  }finally{release();}
 }};
}
