import {applyMonitorHudChoice,monitorEditorContext,normalizeMonitorOutput,switchMonitorHudTemplate,type MonitorHudChoice} from '@/bridge/monitorHudModel';
import type {MonitorEditorChange} from '@/bridge/monitorOutput';
import {createMonitorOutputCoordinator} from '@/bridge/monitorOutputCoordinator';
let preferences=normalizeMonitorOutput({enabled:true,output:'ymcc'});let applied='ymcc';const listeners=new Set<(p:any)=>void>();
let osdBlocked=true;
export const readMonitorOutputPreferences=async(_?:unknown,observeOsd?:(blocked:boolean)=>void)=>{
 observeOsd?.(osdBlocked);
 return structuredClone(preferences);
};
export async function saveRtssOsdBlock(blocked:boolean,current:()=>boolean){
 if(preferences.enabled||!current())throw Error('monitor edit retired');
 return osdBlocked=blocked;
}
const writeFixture:{nextSave?:()=>Promise<void>;nextApply?:()=>Promise<void>;mismatch?:boolean;writes:string[];applies:string[]}={writes:[],applies:[]};
async function save(resolve:()=>any,record=preferences){
 writeFixture.writes.push(record.output+':'+record.rtssTemplate);
 const next=writeFixture.nextSave;
 if(next){delete writeFixture.nextSave;await next();}
 if(writeFixture.mismatch){writeFixture.mismatch=false;return structuredClone(preferences);}
 const saved=normalizeMonitorOutput(resolve());
 if(saved.enabled!==preferences.enabled)osdBlocked=true;
 preferences=saved;for(const fn of listeners)fn(structuredClone(preferences));(window as any).__monitorPreview={preferences:structuredClone(preferences),applied};return structuredClone(preferences);
}
export const saveMonitorOutputPreferences=(raw:any)=>save(()=>raw,raw);
export async function saveMonitorEditorChanges(changes: ReadonlyMap<string,MonitorEditorChange>) {
 const draft=structuredClone(preferences);
 const initial=monitorEditorContext(draft), changed=new Set<string>();
 for(const change of changes.values()){
  if(change.context!==initial || (change.admit && !change.admit(draft)))throw Error('monitor edit retired');
 }
 for(const [key,change] of changes){if(!change.matches(draft)){change.update(draft);changed.add(key);}}
 if(!changed.size)return {saved:structuredClone(preferences),changed};
 const saved=await save(()=>draft,draft);
 if(monitorEditorContext(saved)!==monitorEditorContext(draft) || [...changes.values()].some(change=>!change.matches(saved)))throw Error('monitor receipt mismatch');
 return {saved,changed};
}
export const saveMonitorHudChoice=(context:string,choice:MonitorHudChoice,admit?:()=>boolean)=>save(()=>{
 if(admit&&!admit())throw Error('monitor edit retired');
 return applyMonitorHudChoice(preferences,context,choice);
});
export const onMonitorOutputPreferencesChanged=(fn:(p:any)=>void)=>{listeners.add(fn);return()=>listeners.delete(fn);};
export const readMonitorOutputRuntime=async()=>({applied,backend:true,ymccAvailable:true,rtssScale:preferences.rtssScale,rtssTemplate:preferences.rtssTemplate,steam:{ok:true,available:true,position:0}});
export const onMonitorHudAvailability=(fn:(v:boolean)=>void)=>{fn(true);return()=>{};};
export const publishMonitorHudAvailability=()=>{};
export const onMonitorOutputApplying=(fn:(v:boolean)=>void)=>{fn(false);return()=>{};};
export const onMonitorOutputApplied=()=>()=>{};
const memoryCoordinator=createMonitorOutputCoordinator({capabilities:async()=>({steam:true,ymcc:true,ymccGlobal:true,ymccOwned:true}),ensureRtss:async()=>{},setSteam:async()=>({confirmed:true}),setRtss:async()=>({confirmed:true}),setYmcc:async()=>({confirmed:true})});
export const monitorOutputCoordinator={async apply(raw:any){
 writeFixture.applies.push(raw.output+':'+raw.rtssTemplate);
 const next=writeFixture.nextApply;
 if(next){delete writeFixture.nextApply;await next();}
 const result=await memoryCoordinator.apply(raw);applied=result.applied;(window as any).__monitorPreview={preferences:structuredClone(preferences),applied};return result;
}};
export const registerYmccHudOutputAdapter=()=>()=>{};
export const updateMonitorOutputEnabled=async(enabled:boolean)=>{await saveMonitorOutputPreferences({...preferences,enabled});return monitorOutputCoordinator.apply(preferences);};

(window as any).__monitorPreview={preferences:structuredClone(preferences),applied};
(window as any).__monitorSetPreferences=saveMonitorOutputPreferences;
if(new URLSearchParams(location.search).has('sectionFeedback'))(window as any).__monitorWriteFixture=writeFixture;

// Keep the explicit memory boundary in sync with the production radial host.
export async function saveMonitorHudTemplate(template,revision,admit){
 if((template!=='A'&&template!=='B')||!Number.isSafeInteger(revision)||revision<1)return;
 if(admit&&!admit(preferences))throw Error('MONITOR_TEMPLATE_CONTEXT_CHANGED');
 if(revision<=(preferences.ymccTemplateRevision??0))return;
 await saveMonitorOutputPreferences(switchMonitorHudTemplate(preferences,template,revision));
}
