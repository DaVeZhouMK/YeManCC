import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const require=createRequire(resolve('package.json'));
const {createRenderer,ref,KeepAlive,h,nextTick,onMounted,onActivated,onDeactivated,onBeforeUnmount}=require('vue');
const {parse,compileScript,compileTemplate}=require('vue/compiler-sfc');
const ts=require('typescript');
// Real Vue lifecycle with isolated bridge ports. No device or power actions.
const mode=process.argv[3]||'current';
const filename=process.argv[2]||'src/views/SettingsView.vue';
const {descriptor,errors}=parse(readFileSync(filename,'utf8'),{filename});
assert.deepEqual(errors,[]);
const compiled=compileScript(descriptor,{id:'settings-entry'});
const template=compileTemplate({id:'settings-entry',filename,source:descriptor.template.content,compilerOptions:{bindingMetadata:compiled.bindings}});
assert.deepEqual(template.errors,[]);
assert.match(template.code,/exportAllLogs/);
assert.match(template.code,/DiagnosticLogPauseClearButton/);
assert.match(template.code,/onDetailLogging/);
assert.doesNotMatch(template.code,/sleepFacts|sleepLogBusy|toggleSleepFactLogging|toggleDomainLog|gyroDomainLogEnabled/);
const source=descriptor.scriptSetup.content.replaceAll('\r\n','\n');
const start=source.indexOf(mode==='before'?'onMounted(async () => {':'let settingsUnmounted = false;');
const end=source.indexOf('const bugReportSettings',start);
assert(start>=0&&end>start);
let hooks=source.slice(start,end);
for(const [a,b] of [['refreshDomainLogStates','toggleDomainLog'],['refreshSleepFacts','toggleSleepFactLogging']]){
 const i=source.indexOf('async function '+a+'(');
 if(i>=0)hooks=source.slice(i,source.indexOf('async function '+b+'(',i))+hooks;
}
const js=ts.transpileModule(hooks,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const detach=n=>{if(n.parent){n.parent.children.splice(n.parent.children.indexOf(n),1);n.parent=null;}};
const node=()=>({children:[]});
const {createApp}=createRenderer({createElement:node,createText:node,createComment:node,insert(n,p){detach(n);n.parent=p;p.children.push(n);},remove:detach,parentNode:n=>n.parent,nextSibling:()=>null,setText(){},setElementText(){},patchProp(){}});
async function exercise(block){
 const events=[],listeners=new Set(),show=ref(true);
 let resume;
 const pending=new Promise(r=>{resume=r});
 const C={setup(){
  const ctx={onMounted,onActivated,onDeactivated,onBeforeUnmount,invoke:async cmd=>events.push(cmd),
   window:{addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)},
   stopMsiShieldPower:null,stopBackgroundPower:null,backgroundReadRevision:0,settingsFeedbackEpoch:0,
   backgroundNeedsReconcile:false,backgroundSelectionReadPending:false,inputCaptureFiles:null,bgPositionEditing:false,
   observeInputDiagnosticsUi:()=>({}),onSharedPowerLifecycle:()=>()=>{},getDynamicBackgroundConfig:()=>({enabled:false}),
   opacityTuning:{sync(){}}, initializeFanFeature:async()=>{if(block==='fan')await pending;return {};},
   loadUiSettings:async()=>{if(block==='ui')await pending;},
   domainLogs:{getEnabled:async()=>{events.push('domain');return {};}},
   sleepFactsGet:async()=>{events.push('facts');return {};}};
  for(const name of ['settingsActive','fanDiagnosticLoggingEnabled','floatingSummonEnabled','fxSoundAutoRepair','videoBatteryPause','windowPlacement','bgPositionSaved','bgPosition','dynamicEnabled','gyroDomainLogEnabled','virtualDomainLogEnabled','sleepFacts'])ctx[name]=ref(null);
  for(const name of ['reconcileBackgroundTuning','reconcileDynamicSetting','reconcileMsiShieldPower','getUiSetting','getBackgroundPosition','load','loadBackgroundState','syncAppearanceSettings','retireMsiShieldPresentation','stopInputCaptureFiles','cancelBackgroundTuning'])ctx[name]=()=>{events.push(name);};
  vm.runInNewContext(js,ctx);
  return ()=>h('div');
 }};
 const Other={render:()=>h('div')};
 const app=createApp({render:()=>h(KeepAlive,null,{default:()=>h(show.value?C:Other)})});
 const flush=async()=>{await nextTick();await new Promise(r=>setImmediate(r));};
 app.mount(node());await flush();
 if(!block){
  assert.equal(listeners.size,1);
  for(let i=0;i<5;i++){show.value=false;await flush();show.value=true;await flush();}
 }
 app.unmount();resume();await flush();
 const count=k=>events.filter(x=>x===k).length;
 if(!block){
  assert.equal(count('app.maintenanceAvailable'),1);
  assert.equal(count('load'),7);assert.equal(count('loadBackgroundState'),7);
  assert.equal(count('facts'),mode==='before'?7:0);assert.equal(count('domain'),mode==='before'?1:0);
 }else if(mode!=='before'){assert.equal(count('load'),1);assert.equal(count('loadBackgroundState'),1);}
 assert.equal(listeners.size,block&&mode==='before'?1:0);
 console.log({mode,block,facts:count('facts'),domain:count('domain'),background:count('loadBackgroundState'),listeners:listeners.size});
}
for(const block of [null,'fan','ui'])await exercise(block);

// The visible diagnostics card must still read the unified setting on demand.
const first=source.indexOf('const detailLoggingEnabled = ref(false);');
const last=source.indexOf('watch([settingsActive, settingsSection]',first);
assert(first>=0 && last>first);
const reads=[];
const context={
 settingsActive:ref(true),settingsSection:ref('appearance'),isUiVisible:()=>true,
 ref,adoptUnifiedDiagnosticGate(){},errMsg:ref(''),settingsFeedbackEpoch:0,
 captureSharedPowerPublicationPermit:()=>({current:()=>true}),
 invoke:async cmd=>{reads.push(cmd);return {virtual:true};}
};
const {loadDetailLogging:run,detailLoggingEnabled,detailLogUnconfirmed}=vm.runInNewContext(ts.transpileModule(source.slice(first,last),{
 compilerOptions:{target:ts.ScriptTarget.ES2022}
}).outputText+'\n({loadDetailLogging,detailLoggingEnabled,detailLogUnconfirmed})',context);
assert.equal(detailLogUnconfirmed(),true);
await run();
assert.equal(reads.length,0);
context.settingsSection.value='diagnostics';
await run();
assert.deepEqual(reads,['logs.domainGetEnabled']);
assert.equal(detailLoggingEnabled.value,true);
assert.equal(detailLogUnconfirmed(),false);
context.settingsActive.value=false;
await run();
assert.equal(reads.length,1);
console.log('diagnostic card: on-demand read retained');
