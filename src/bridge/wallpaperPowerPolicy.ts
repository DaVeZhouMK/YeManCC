import {ref,watch} from 'vue';
import {powerSourceMode, type PowerSourceMode} from './powerSource';
import {getUiSetting,refreshUiScopedSwitch,setUiScopedSwitch} from './uiSettings';
import {captureSharedPowerPublicationPermit,onSharedPowerLifecycle} from './powerLifecycleState';

// This is the physical source published by the App's existing native binding,
// never the AC/DC profile being edited. No polling or extra native reader.
export class WallpaperPowerPolicy {
  private preference=false;
  private source:PowerSourceMode|null=null;
  private revision=0;
  update(preference:boolean, source:PowerSourceMode|null){
    const before=this.blocked;
    this.preference=preference;this.source=source;
    if(before!==this.blocked)++this.revision;
  }
  get blocked(){return this.preference&&this.source!=='ac';}
  get reason(){return !this.blocked?'':this.source==='dc'?'wallpaper-on-battery':'wallpaper-power-unknown';}
  capture(){return this.revision;}
  current(revision:number){return !this.blocked&&revision===this.revision;}
}
const policy=new WallpaperPowerPolicy();
const key='steamWallpaperPauseOnBattery';
const pending=ref(false);
let saving=false,reading=false;
let reconcilePreference: (()=>void)|undefined;

export async function setWallpaperBatteryPreference(enabled:boolean,permit:NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>):Promise<boolean|undefined> {
  if(!permit.current()||saving||reading)return;
  if(pending.value){reconcilePreference?.();return;}
  saving=true;
  pending.value=true;
  try {
    const saved=await setUiScopedSwitch(key,enabled,permit);
    if(!permit.current())return;
    pending.value=false;
    return saved;
  } finally {
    saving=false;
    reconcilePreference?.();
  }
}

// The App owns recovery even if its Steam settings page has already been evicted.
export function startWallpaperBatteryPreferenceRecovery():()=>void {
  const reconcile=()=>{
    if(reconcilePreference!==reconcile||!pending.value||saving||reading)return;
    const permit=captureSharedPowerPublicationPermit();
    if(!permit)return;
    reading=true;
    void refreshUiScopedSwitch(key,permit).then(()=>{
      if(reconcilePreference===reconcile&&permit.current())pending.value=false;
    }).catch(()=>{ /* Keep uncertain DC work blocked until another Ready observation. */ }).finally(()=>{
      reading=false;
      if(reconcilePreference!==reconcile||!permit.current())reconcilePreference?.();
    });
  };
  reconcilePreference=reconcile;
  const stop=onSharedPowerLifecycle(reconcile,{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true,onReadyRecheck:reconcile});
  return()=>{if(reconcilePreference===reconcile)reconcilePreference=undefined;stop();};
}

function currentPolicy(){policy.update(pending.value||getUiSetting(key),powerSourceMode.value);return policy;}
export const wallpaperPowerBlocked=()=>currentPolicy().blocked;
export const wallpaperPowerReason=()=>currentPolicy().reason;
export const captureWallpaperPower=()=>currentPolicy().capture();
export const wallpaperPowerCurrent=(revision:number)=>currentPolicy().current(revision);
export function subscribeWallpaperPowerChanged(listener:(blocked:boolean)=>void):()=>void {
  let blocked=currentPolicy().blocked;
  const changed=()=>{const next=currentPolicy().blocked;if(next===blocked)return;blocked=next;listener(next);};
  const stop=watch([powerSourceMode,pending],changed,{flush:'sync'});
  window.addEventListener('ui-settings:changed',changed);
  window.addEventListener('ui-settings:loaded',changed);
  return()=>{stop();window.removeEventListener('ui-settings:changed',changed);window.removeEventListener('ui-settings:loaded',changed);};
}
