import { normalizeContinuousControls } from '@/bridge/performanceControls';
import { patchContinuousBank } from '@/bridge/performanceControls';
import { frameRateSetting } from '@/bridge/frameRateModel';
const copy = value => JSON.parse(JSON.stringify(value));
export function isGameCustomAutoMemoryExcluded(config, exe) {
  return !!exe && Array.isArray(config.autoMemoryExcluded) &&
    config.autoMemoryExcluded.some(key => typeof key === 'string' && key.toLowerCase() === exe);
}
export function allowsGameCustomAutoMemory(config, exe) {
  return config.autoMemory === true &&
    (config.autoMemoryExcluded === undefined || Array.isArray(config.autoMemoryExcluded)) &&
    !isGameCustomAutoMemoryExcluded(config, exe);
}
const fixture = () => window.__fixture;
export function gameProfileInputRevision(profile) { return JSON.stringify([profile?.padPersona,profile?.gyroOverride,profile?.gyroPreset,profile?.inputOverrides]); }
const configListeners = new Set();
export const onGameCustomConfigChanged = cb => {configListeners.add(cb);return()=>configListeners.delete(cb)};
async function publish() { const config=await loadGameCustomConfig();for(const cb of [...configListeners])cb(config);for(const cb of fixture().listeners)cb(); }
window.__profileChanged = publish;
// Memory-only display inputs. No resident monitor or power commands in the UI fixture.
export function subscribeFloatProtection(listener) {
 const replay=()=>listener(fixture().floatProtectionStatus);
 fixture().listeners.add(replay);replay();return()=>fixture().listeners.delete(replay);
}
import {tdpRuntimeStore} from '@/bridge/tdpRuntimeState';
window.__previewTdpReceipt = (side, watts, ok=true) => {
 tdpRuntimeStore.powerMode(side);
 tdpRuntimeStore.finish(tdpRuntimeStore.begin(side,watts),ok,watts);
};
const key=game=>(game?.path||game?.name||'').split(/[\\/]/).pop().toLowerCase();
const profile=()=>fixture().profileDeleted?undefined:{...copy(fixture().profileInput),displayName:fixture().profileInput.displayName||'Cyberpunk 2077',controls:copy(fixture().dedicatedControls),ac:{},dc:{}};
export async function getContinuousPerformanceSnapshot(scope='global', editSide) {
 const f=fixture(),side=editSide||f.side,entry=profile(),owner=scope==='effective'?(entry&&entry.enabled!==false?'dedicated':'global'):scope;
 const controls=owner==='dedicated'?f.dedicatedControls:f.controls,frames=owner==='dedicated'?f.dedicatedFrames:f.frames,bank=copy(controls[side]);
 const powerScheme=f.powerSchemes?.[side]??'yeman';
 return {side,actualSide:f.side,gameName:entry?.displayName,bank,powerScheme,controls:copy(controls),frameRates:copy(frames),coreGroups:f.hybrid?[{label:'大核',physical:3,logical:6},{label:'小核',physical:5,logical:10}]:[],hybrid:f.hybrid,smtAvailable:true,hyperThreadMode:f.smt,configured:true,hardwareMinimum:2,hardwareMaximum:150,identity:{scope:owner,followEffective:scope==='effective',side,actualSide:f.side,exe:key(f.game),pid:f.game?.pid||0,processCreated:f.game?.processCreated||'',generation:f.performanceGeneration??1,revision:JSON.stringify([bank,frames[side],f.smt,owner==='dedicated'?entry?.enabled:true,powerScheme])}};
}
export async function updateContinuousPerformanceControls(identity,patch,admit) {
 if(fixture().holdPerformanceWrite)await new Promise<void>(resolve=>{fixture().resumePerformanceWrite=resolve;});
 const f=fixture(),current=await getContinuousPerformanceSnapshot(identity.followEffective?'effective':identity.scope,identity.side);
 if((admit&&!admit())||JSON.stringify(identity)!==JSON.stringify(current.identity))throw Error('当前编辑对象已变化');
 if(f.performanceWriteReply==='reject')throw Error('性能设置写入失败');
 if(f.performanceWriteReply==='mismatch')return current;
 const controls=identity.scope==='dedicated'?f.dedicatedControls:f.controls,frames=identity.scope==='dedicated'?f.dedicatedFrames:f.frames;
 controls[identity.side]=patchContinuousBank(controls[identity.side],patch,identity.side,current.powerScheme);
 if(patch.powerScheme)(f.powerSchemes??={})[identity.side]=patch.powerScheme;
 if(patch.frameRate)frames[identity.side]=frameRateSetting(patch.frameRate);if(patch.hyperThreadMode)f.smt=patch.hyperThreadMode;
 f.writes.push(copy({scope:identity.scope,side:identity.side,patch}));
 if(identity.scope==='dedicated')await publish();else for(const cb of f.listeners)cb();
 const receipt=await getContinuousPerformanceSnapshot(identity.followEffective?'effective':identity.scope,identity.side);
 if(f.holdPerformanceReceipt)await new Promise<void>(resolve=>{f.resumePerformanceReceipt=resolve;});
 return receipt;
}
export const onPerformanceScheduleChanged=cb=>{fixture().listeners.add(cb);return()=>fixture().listeners.delete(cb)};
export const getGameCustomConfig=()=>({version:1,autoMemory:fixture().customAutoMemory===true,entries:profile()?{[key(fixture().game)]:profile()}:{},rtss:fixture().profileDeleted?{}:{[key(fixture().game)]:copy(fixture().customRtss||{})}});
// Current profile-panel ports remain explicit in-memory settings operations.
export async function setGameCustomAutoMemory(enabled:boolean,generation=1){if(typeof enabled!=='boolean'||generation!==1)throw Error('专属自动记忆状态或配置代次无效');fixture().customAutoMemory=enabled;fixture().writes.push({scope:'custom-auto-memory',enabled});await publish();}
export async function createGameCustomProfile(expected,displayName,options={}){
 verify(expected);const f=fixture(), test=f.profileCreateFeedback;
 if(!f.profileDeleted)return false;
 if(options.automatic&&f.customAutoMemory!==true||options.admit?.()===false)throw new SkipApplyError();
 if(test){
  test.calls++;
  const result=await new Promise(resolve=>{test.release=(value:string)=>{delete test.release;resolve(value);};});
  if(result==='reject')throw Error('配置拒绝写入');
  if(result==='exists'){f.profileDeleted=false;return false;}
  verify(expected);
 }
 f.profileDeleted=false;f.profileInput={displayName,enabled:true,padPersona:'follow',gyroOverride:'follow'};f.dedicatedControls=copy(f.controls);f.dedicatedFrames=copy(f.frames);f.writes.push({scope:'create-profile',exe:expected.exe});await publish();return true;
}
export const loadGameCustomConfig=async()=>{
 const f=fixture(),snapshot=getGameCustomConfig();
 if(f.holdNextProfileRead){f.holdNextProfileRead=false;await new Promise<void>(resolve=>{f.resumeProfileRead=resolve;});delete f.resumeProfileRead;}
 return snapshot;
};
// Full document reads/writes remain fixture-owned memory, matching the newer
// radial consumer contract without touching product configuration files.
export async function saveGameCustomConfig(config){
 const f=fixture(),exe=key(f.game),next=config.entries?.[exe];
 if(!config||config.version!==1||!config.entries)throw Error('Invalid fixture game configuration');
 f.profileDeleted=!next;
 if(next){f.profileInput=copy(next);if(next.controls)f.dedicatedControls=copy(next.controls);}
 f.customRtss=copy(config.rtss?.[exe]||{});
 f.writes.push(copy({scope:'dedicated-document',config}));await publish();
}
export const loadPerformanceSchedule=async()=>copy(fixture().schedule||{configured:true,controls:fixture().controls,profiles:{ac:{performance:{}},dc:{performance:{}}},active:{ac:'performance',dc:'performance'}});
// Explicit memory scheduling storage for the real BootModes consumer. Hardware is outside this UI fixture.
export async function savePerformanceSchedule(config) {
 const f=fixture();f.schedule=copy(config);
 if(config.controls)f.controls=normalizeContinuousControls(config.controls);
 f.writes.push(copy({scope:'global-schedule-document',config}));
 for(const cb of f.listeners)cb();
}
export async function restorePerformanceScheduleIfConfigured(){
 const test=fixture().profileCreateFeedback;
 if(test){
  test.applyCalls++;
  const ok=await new Promise(resolve=>{test.releaseApply=(value:boolean)=>{delete test.releaseApply;resolve(value);};});
  if(!ok)throw Error('调度应用失败');
 }
 return profile()?.enabled!==false&&!fixture().profileDeleted?'dedicated':'global';
}
function verify(expected){const f=fixture();if(expected.exe!==key(f.game)||expected.pid!==f.game?.pid||expected.processCreated!==f.game?.processCreated)throw Error('当前游戏已变化');}
export async function patchGameCustomProfile(expected,patch,seed,options={}){
 verify(expected);const f=fixture(),current=profile();if(!current&&!seed)throw Error('请先创建专属配置');
 if(options.expectedAbsent&&current)throw Error('专属配置已变化');
 if(options.expectedEnabled!==undefined&&current?.enabled!==options.expectedEnabled)throw Error('专属状态已变化');
 if(options.expectedInputRevision!==undefined&&gameProfileInputRevision(current)!==options.expectedInputRevision)throw Error('专属参数已变化');
 f.profileDeleted=false;Object.assign(f.profileInput,copy(patch));if(seed&&!current){f.dedicatedControls=copy(seed.controls);Object.assign(f.profileInput,seed,patch)}
 f.writes.push(copy({scope:'dedicated-input',patch}));await publish();
}
export async function removeGameCustomProfile(expected,revision){
 verify(expected);const f=fixture();
 if(f.holdProfileRemoval)await new Promise<void>(resolve=>{f.resumeProfileRemoval=resolve;});
 verify(expected);const config=await loadGameCustomConfig();
 if(JSON.stringify([config.entries[expected.exe],config.rtss[expected.exe]])!==revision)throw Error('专属配置已变化，请重新确认');
 f.profileDeleted=true;f.writes.push({scope:'remove-profile',exe:expected.exe});await publish();
}
export const clearGameInputRestoreSnapshot=async()=>{};

// Memory-only ports newly imported by the real boot/simulation UI. Windows power writes remain outside this harness.
export const snapshotPerformanceSchedule=config=>copy(config);
export async function stopPerformanceScheduleAndUseWindowsBalanced(){
 const current=await loadPerformanceSchedule();await savePerformanceSchedule({...current,suspended:true,enabled:false});
 fixture().writes.push({scope:'windows-balanced-memory-port'});
}

// These newly imported performance ports are outside the UI navigation fixture's memory contract.
export class SkipApplyError extends Error { constructor() { super('outdated'); } }
export async function applyPerformanceConfiguration() { throw new Error('Performance configuration apply is outside the UI navigation fixture'); }


// Memory receipt subscription used by the real BootModes owner. Applying
// performance configuration remains explicitly unsupported in this UI fixture.
const continuousReceiptPort=((window as any).__uiContinuousReceiptPort??={
 listeners:new Set(), invalidations:new Set(),
 publish(signature:string,context?:unknown){for(const listener of [...this.listeners] as any[])listener(signature,context)},
 invalidate(){for(const listener of [...this.invalidations] as any[])listener()},
});
export function onContinuousPerformanceApplied(listener:(signature:string,context?:unknown)=>void,onInvalidated?:()=>void):()=>void {
 continuousReceiptPort.listeners.add(listener);
 if(onInvalidated)continuousReceiptPort.invalidations.add(onInvalidated);
 return ()=>{continuousReceiptPort.listeners.delete(listener);if(onInvalidated)continuousReceiptPort.invalidations.delete(onInvalidated)};
}
