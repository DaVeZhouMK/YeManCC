import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { parse } from 'vue/compiler-sfc';
import { runInNewContext } from 'node:vm';
const file = new URL('../src/views/SettingsView.vue', import.meta.url);
const ast = ts.createSourceFile('SettingsView.ts', parse(fs.readFileSync(file,'utf8')).descriptor.scriptSetup.content, ts.ScriptTarget.Latest,true);
const selected = new Set(['onFloatingSummonChange','onFxSoundRepairChange','onVideoBatteryPauseChange','changeScopedUiSwitch','reconcileScopedUiSwitches']);
const code = ts.transpile(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&selected.has(n.name?.text)).map(n=>n.getText(ast)).join('\n'), {target:ts.ScriptTarget.ES2022});
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
for(const [handler,key,busyName,valueName] of [
 ['onFloatingSummonChange','floatingSummonEnabled','floatingSummonBusy','floatingSummonEnabled'],
 ['onFxSoundRepairChange','fxSoundAutoRepair','fxSoundRepairBusy','fxSoundAutoRepair'],
 ['onVideoBatteryPauseChange','videoBatteryPause','videoBatteryPauseBusy','videoBatteryPause'],
]) for(const mode of ['denied','success','old-success','old-error','hidden']) {
 let ready=mode!=='denied', rev=1, writes=0, reads=0, cues=0, disk=false, settle;
 const value={value:false},busy={value:false};
 const captureSharedPowerPublicationPermit=()=>{const bound=rev;return ready?{current:()=>ready&&rev===bound}:null;};
 const write=()=>{writes++;return new Promise((resolve,reject)=>settle=()=>{disk=true;if(mode==='old-error')reject(Error('committed before retire'));else resolve(true);});};
 const switches={[key]:{busy,value,needsReadback:false,reading:false,section:key==='fxSoundAutoRepair'?'diagnostics':'appearance'}};
 const context={
  switches, scopedUiSwitches:switches, settingsActive:{value:true},settingsSection:{value:key==='fxSoundAutoRepair'?'diagnostics':'appearance'},isUiVisible:()=>true,
  [busyName]:busy,[valueName]:value,settingsFeedbackEpoch:0,errMsg:{value:''},
  setUiSettings:write,getUiSetting:()=>disk,captureSharedPowerPublicationPermit,
  setUiScopedSwitch:write,refreshUiScopedSwitch:async()=>{reads++;return disk;},
 };
 const parsed=runInNewContext(code+`\n({run:${handler},reconcile:typeof reconcileScopedUiSwitches==='function'?reconcileScopedUiSwitches:()=>{}})`,context);
 const gesture=parsed.run(true,()=>cues++);await flush();
 if(mode==='denied')assert.equal(writes,0,`${key} must not dispatch while denied`);
 if(mode.startsWith('old')){ready=false;rev++;}
 if(mode==='hidden')context.settingsFeedbackEpoch++;
 settle?.();await gesture;
 assert.equal(writes,Number(mode!=='denied'));assert.equal(cues,Number(mode==='success'));assert.equal(context.errMsg.value,'');
 if(mode.startsWith('old')){
   assert.equal(value.value,false);ready=true;rev++;parsed.reconcile();await flush();
   assert.equal(value.value,true);assert.equal(reads,1);assert.equal(writes,1);assert.equal(cues,0);
 }
 console.log('PASS '+key+' '+mode);
}

const bridgeSource = fs.readFileSync(new URL('../src/bridge/uiSettings.ts',import.meta.url),'utf8');
const bridgeAst=ts.createSourceFile('uiSettings.ts',bridgeSource,ts.ScriptTarget.Latest,true);
const bridgeNames=new Set(['runUiScopedPreference','setUiScopedSwitch','refreshUiScopedSwitch']);
const bridge=ts.transpile(bridgeAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&bridgeNames.has(n.name?.text)).map(n=>n.getText(bridgeAst)).join('\n'), {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const defer=()=>{let release;const task=new Promise(resolve=>{release=resolve;});return {task,release};};
for(const mode of ['queued-across-suspend','native-cas-denied','committed-before-late-reply','readback-retired','current']){
 const blocker=defer(),checkpoint=defer();let sequence=1, writes=0, reads=0, notices=0, disk=false;
 const generation=23,key='floatingSummonEnabled',wire={powerScope:[2,1,1],powerPublicationRevision:4};
 const capture=()=>{const n=sequence;return {wire,current:()=>n===sequence};};
 const original=capture(), origin={captured:true};
 const ctx={writeQueue:blocker.task,settings:{[key]:false,fxSoundAutoRepair:true},exports:{},
  getSettingsGeneration:()=>generation,assertSettingsGeneration:g=>assert.equal(g,generation),captureBootPreferenceWrite:()=>origin,
  CustomEvent:class{},window:{dispatchEvent:()=>notices++},getUiSettings:()=>ctx.settings,
  saveSettingsSection:async(section,patch,g,originAtSubmit,check,scope)=>{
    writes++;assert.equal(section,'ui');assert.deepEqual({...patch},{[key]:true});assert.equal(g,generation);
    assert.equal(originAtSubmit,origin);assert.equal(scope,wire);check();
    if(mode==='native-cas-denied'){await checkpoint.task;check();}
    disk=true;
    if(mode==='committed-before-late-reply')await checkpoint.task;
  },
  readPersistedUiScopedSwitch:async(_key,check)=>{check();reads++;if(mode==='readback-retired'&&reads===1)await checkpoint.task;check();return disk;},
 };
 const api=runInNewContext(bridge+'\n({setUiScopedSwitch,refreshUiScopedSwitch});',ctx);
 const pending=api.setUiScopedSwitch(key,true,original);
 const failed=mode!=='current'?assert.rejects(pending,/SUPERSEDED/):null;
 if(mode==='queued-across-suspend')sequence++;
 blocker.release();await flush();
 if(mode!=='queued-across-suspend'&&mode!=='current')sequence++;
 checkpoint.release();
 if(failed)await failed;else assert.equal(await pending,true);
 assert.equal(writes,Number(mode!=='queued-across-suspend'));
 assert.equal(ctx.settings[key],mode==='current');assert.equal(notices,Number(mode==='current'));
 if(mode==='committed-before-late-reply'||mode==='readback-retired'){
   assert.equal(await api.refreshUiScopedSwitch(key,capture()),true);
   assert.equal(writes,1);assert.equal(notices,1);assert.equal(ctx.settings[key],true);
 }else if(mode!=='current'){assert.equal(reads,0);assert.equal(disk,false);}
 console.log('PASS actual settings bridge '+mode);
}

// Exercise the real repository, UI write queue, API and IPC envelope with a
// memory terminal. The terminal deliberately commits before retirement.
const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
const bw=await compileSettingsConsumer(process.cwd(),{uiSettings:true});
const defaults=JSON.parse(fs.readFileSync(new URL('../PowerControl/settings-defaults-v1.json',import.meta.url),'utf8'));
{
 const f=createSettingsFixture(bw,{...defaults, ui:{...defaults.ui,floatingSummonEnabled:true,fxSoundAutoRepair:true}});
 await f.ui.loadUiSettings();
 assert.equal(f.ui.getUiSetting('floatingSummonEnabled'),true);
 let revision=4;
 const make=()=>{const n=revision;return {operationKey:'2:1:1:0',wire:{powerScope:[2,1,1],powerPublicationRevision:n},current:()=>revision===n};};
 const port=defer(), submitted=defer();
 f.state.beforeWrite=args=>{submitted.release(args);return port.task;};
 const operation=f.ui.setUiScopedSwitch('floatingSummonEnabled',false,make());
 const err=assert.rejects(operation,/SUPERSEDED/);
 const call=await submitted.task;
 assert.equal(call.powerPublicationRevision,4);assert.deepEqual(Array.from(call.powerScope),[2,1,1]);
 revision++;port.release();await err;
 assert.equal(f.document().ui.floatingSummonEnabled,false);
 assert.equal(f.ui.getUiSetting('floatingSummonEnabled'),true);
 assert.equal(await f.ui.refreshUiScopedSwitch('floatingSummonEnabled',make()),false);
 assert.equal(f.ui.getUiSetting('floatingSummonEnabled'),false);
 assert.equal(f.state.writes.length,1);assert.equal(f.document().ui.fxSoundAutoRepair,true);
 assert.equal(await f.ui.setUiScopedSwitch('fxSoundAutoRepair',false,make()),false);
 assert.equal(f.state.writes.length,2);assert.equal(f.document().ui.floatingSummonEnabled,false);
 console.log('PASS production repository + IPC ambiguous commit and fresh scoped readback');
}

{
 const ui={...defaults.ui, floatingSummonEnabled:false};
 delete ui.videoBatteryPause;
 const f=createSettingsFixture(bw,{...defaults,ui});
 await f.ui.loadUiSettings();
 assert.equal(f.ui.getUiSetting('videoBatteryPause'),true);
 const writesBefore=f.state.writes.length;
 let rev=7;
 const permit=()=>{const n=rev;return {operationKey:'2:1:1:0',wire:{powerScope:[2,1,1],powerPublicationRevision:n},current:()=>rev===n};};
 const port=defer(), submitted=defer();
 f.state.beforeWrite=args=>{submitted.release(args);return port.task;};
 const rejected=assert.rejects(f.ui.setUiScopedSwitch('videoBatteryPause',false,permit()),/SUPERSEDED/);
 const call=await submitted.task;
 assert.equal(call.powerPublicationRevision,7);assert.deepEqual(Array.from(call.powerScope),[2,1,1]);
 rev++;port.release();await rejected;
 assert.equal(f.document().ui.videoBatteryPause,false);
 assert.equal(f.ui.getUiSetting('videoBatteryPause'),true);
 assert.equal(await f.ui.refreshUiScopedSwitch('videoBatteryPause',permit()),false);
 assert.equal(f.ui.getUiSetting('videoBatteryPause'),false);
 assert.equal(f.state.writes.length,writesBefore+1);assert.equal(f.document().ui.floatingSummonEnabled,false);
 console.log('PASS video repository default + production IPC retired reply and fresh readback');
}

function extractFunctions(name,source,names){
 const tree=ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true);
 const list=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text));
 assert.equal(list.length,names.length);
 return list.map(n=>n.getText(tree)).join('\n');
}
const app=parse(fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content;
const battery=fs.readFileSync(new URL('../src/bridge/backgroundPolicy.ts',import.meta.url),'utf8').replace('export function nextLowBatteryStatic','function nextLowBatteryStatic');
const appCode=ts.transpile([
 extractFunctions('App.ts',app,['onUiSettingsLoaded','updateLowBatteryStatic','reconcileBackgroundLifecycle','shouldSuspendBackgroundVideo','isVideoPlaybackBlockedByPower']),
 extractFunctions('backgroundPolicy.ts',battery,['nextLowBatteryStatic']),
].join('\n'),{target:ts.ScriptTarget.ES2022});
for(const [label,batteryPercent,current,next,ready,initiallySuspended,finalStatic,wantsReconcile,wantsSuspend,wantsResume] of [
 ['DC above threshold enables pause',60,false,true,true,false,false,1,1,0],
 ['low-battery threshold enters static once',15,false,true,true,false,true,1,1,0],
 ['unrelated settings do not restart media',60,false,false,true,false,false,0,0,0],
 ['denied lifecycle prevents resume',60,true,false,false,true,false,1,0,0],
 ['Ready permits resume on DC after disable',60,true,false,true,true,false,1,0,1],
]){
 const ref=value=>({value});let reconciles=0,suspends=0,resumes=0;
 const ctx={backgroundPosition:ref(''),backgroundOpacity:ref(0),backgroundBlur:ref(0),
  getBackgroundPosition:()=>'',getBackgroundOpacity:()=>0,getBackgroundBlur:()=>0,getUiSetting:()=>next,
  backgroundVideoAutoPause:ref(current),lowBatteryStatic:ref(false),
  topMonitorData:ref({batteryPercent,chargeW:-2,ac:0,hasBattery:true}),
  backgroundKind:ref('video'),documentVisible:ref(true),nativeWindowVisible:ref(true),backgroundVideoSuspended:ref(initiallySuspended),
  getSharedPowerLifecycle:()=>({ready}),isUiPowerReady:power=>power.ready,
  recordReconcile:()=>reconciles++,
  wallpaperPowerPaused:ref(false),videoPowerState:ref('discharging'),
  LOW_BATTERY_STATIC_PERCENT:20,LOW_BATTERY_RESUME_PERCENT:25,
  suspendBackgroundVideo:()=>suspends++,resumeBackgroundVideo:()=>resumes++,
 };
 runInNewContext(appCode+'\nconst originalReconcile = reconcileBackgroundLifecycle; reconcileBackgroundLifecycle = () => { recordReconcile(); originalReconcile(); }; onUiSettingsLoaded();',ctx);
 assert.equal(ctx.lowBatteryStatic.value,finalStatic,label);
 assert.deepEqual([reconciles,suspends,resumes],[wantsReconcile,wantsSuspend,wantsResume],label);
 console.log('PASS App video settings: '+label);
}
