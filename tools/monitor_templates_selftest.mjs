// Exercise production normalization, atomic settings mutators, wire projection,
// and notice admission. All IO outside those modules is held in memory.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd();
await withMonitorModelOutput(process.env.YMCC_MONITOR_TEMPLATES_OUT,'monitor-templates',async out=>{
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const mocks={
 './settingsRepository':`export const loadSettings=async()=>structuredClone(globalThis.__templateSettings);export const readSettingsSection=async()=>structuredClone(globalThis.__templateSettings.rtss);export const saveSettingsSection=async()=>{};export const updateSettings=async fn=>fn(globalThis.__templateSettings);
 export class SettingsPowerSuperseded extends Error {}
 export class MonitorUnderlayWriteConflict extends Error {}
 export const loadScopedSettings=loadSettings,cachedBootStartupReceiptOwner=()=>undefined;
 export const updateMonitorEditorWithReceipt=async(fn,select,verify)=>{
   const next=await loadSettings();fn(next);const result=select(next);
   if(!verify(result))throw Error('fixture rejected settings receipt');
   globalThis.__templateSettings=next;return result;
 };
 export const updateSettingsWithReceipt=async(fn,select)=>{
   const next=await loadSettings();fn(next);globalThis.__templateSettings=next;return select(next);
 };
 export const updateMonitorUnderlayWithReceipt=updateMonitorEditorWithReceipt;`,
 './deckySidebar':`export const deckySidebar={get:async()=>null};`,
 './steamSettings':`export const steamSettings={get:async()=>({}),applyMonitor:async()=>({})};`,
 './yeman':`export async function readRtssMonitorState(){return {layout:await readOverlayLayout(),visible:false}};export const rtssRunning=async()=>false,toggleRtss=async()=>{},readOverlayLayout=async()=>'',setOverlayLayout=async()=>({}),readRtssZoom=async()=>5;`,
 './ipc':`export const on=()=>()=>{};`
};
const bundle=await build({stdin:{loader:'ts',resolveDir:root,contents:`export * from './src/bridge/monitorHudModel';export * from './src/bridge/rtssOsdPolicy';export * from './src/bridge/monitorOutput';export * from './src/bridge/monitorHudWire';export * from './src/bridge/shortcutActionFeedback';export * from './src/bridge/desktopHudOwner';`},bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'memory-io',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]&&(a.importer.endsWith('monitorOutput.ts')||a.importer.endsWith('shortcutActionFeedback.ts'))?{path:a.path,namespace:'memory'}:null);b.onLoad({filter:/.*/,namespace:'memory'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});
const m=await importMonitorBundle(bundle,'monitor-templates');const cases=[];const check=(name,fn)=>{fn();cases.push(name);};
{
 const current=()=>true, settings={rtss:{monitorOutput:{enabled:false},frameRates:{ac:{fps:120}}}};
 globalThis.__templateSettings=structuredClone(settings);
 const read=async()=>{let blocked;await m.readMonitorOutputPreferences(undefined,b=>blocked=b);return blocked;};
 assert.equal(await read(),true);
 await m.saveRtssOsdBlock(false,current);assert.equal(await read(),false);
 const released=globalThis.__templateSettings.rtss;
 assert.deepEqual(released,{...settings.rtss,osdBlocked:false});
 const other=structuredClone(released);other.monitorOutput.ymccTemplate='B';
 m.rearmRtssOnMasterChange(released,other);assert.equal(other.osdBlocked,false);
 const on=structuredClone(other);on.monitorOutput.enabled=true;
 m.rearmRtssOnMasterChange(other,on);assert.equal(on.osdBlocked,true);
 globalThis.__templateSettings.rtss=on;
 await assert.rejects(m.saveRtssOsdBlock(false,current));assert.equal(await read(),true);
 const off=structuredClone(other);m.rearmRtssOnMasterChange(on,off);assert.equal(off.osdBlocked,true);
 globalThis.__templateSettings.rtss=off;
 await assert.rejects(m.saveRtssOsdBlock(false,()=>false));assert.equal(await read(),true);
 await m.saveRtssOsdBlock(false,current);assert.equal(await read(),false);
 await m.saveRtssOsdBlock(true,current);assert.equal(await read(),true);
 cases.push('Independent RTSS mute: readback, user release, bank edit, both master edges, locked and retired requests');
}
check('English default, explicit follow and shared HUD language across styles, banks, reset and wire',()=>{
 assert.deepEqual(m.HUD_LANGUAGES.map(x=>x.value),['follow','ja','zh-CN','en']);
 assert.equal(m.normalizeMonitorOutput().ymcc.language,'en');
 assert.equal(m.normalizeMonitorOutput({ymccLanguage:'unknown'}).ymcc.language,'en');
 const initial=m.normalizeMonitorOutput({ymccTemplate:'A',ymcc:{crosshair:'dot',layout:'evaTall'}});
 for(const {value} of m.HUD_LANGUAGES){
  const choice={key:'language',value},context=m.monitorHudChoiceContext(initial);
  const p=m.applyMonitorHudChoice(initial,context,choice);
  assert(m.matchesMonitorHudChoice(p,context,choice));assert.equal(p.ymcc.crosshair,'dot');
  assert.equal(m.sameHudLayoutAppearance(initial.ymcc,p.ymcc),value==='en');
  assert.equal(m.sameHudAppearance(initial.ymcc,p.ymcc),value==='en');
  assert.deepEqual(p.ymcc.fields,initial.ymcc.fields);
  for(const style of ['retro','steamOs','desktop']){
   m.selectMonitorStyle(p,style);
   const wire=m.hudDisplayWirePreferences(p);
   assert.equal(m.normalizeHudDisplayPreferences(wire).ymcc.language,value);
  }
  const switched=m.switchMonitorHudTemplate(p,'B');
  assert.equal(switched.ymcc.language,value);assert.equal(m.resetMonitorHudTemplate(switched).ymcc.language,value);
 }
});
check('factory presets hide the FPS cap while explicitly saved choices survive',()=>{
 for(const preset of ['simple','minimal','standard'])assert.equal(m.hudDataPresetFields(preset).fpsLimit,false);
 const p=m.normalizeMonitorOutput();assert.equal(p.ymccTemplates.A.fields.fpsLimit,false);assert.equal(p.ymccTemplates.B.fields.fpsLimit,false);
 const saved=m.normalizeMonitorOutput({ymccTemplate:'A',ymcc:{dataPreset:'custom',fields:{fps:true,fpsLimit:true}}});
 assert.equal(saved.ymcc.fields.fpsLimit,true);assert.equal(m.normalizeMonitorOutput(JSON.parse(JSON.stringify(saved))).ymcc.fields.fpsLimit,true);
});
{
 const classic=m.normalizeMonitorOutput({ymcc:{layout:'rtssClassic',dataPreset:'minimal',fields:m.hudDataPresetFields('minimal')}});
 const before=structuredClone(classic);
 const active=m.hudDisplayWirePreferences(classic);
 check('classic horizontal slots use HW demand without changing saved presets',()=>{
   assert.equal(active.ymcc.layout,'rtssClassic');
   for(const id of ['fps','fps1','frametimeGraph','cpuCores','gpuUsage','diskRead','clock'])assert.equal(active.ymcc.fields[id],true);
   assert.deepEqual(m.hudNativeDemand(active.ymcc.fields),{top:true,fps:true,fileSystem:true});
   assert.deepEqual(classic,before);
   classic.ymcc.layout='singleRow';
   assert.deepEqual(m.hudDisplayWirePreferences(classic).ymcc.fields,before.ymcc.fields);
 });
}
const legacy={ymccTemplate:'A',ymcc:{layout:'verticalLedger',scale:1.3,opacity:.65,fields:{fps:true,gpuUsage:true,cpuTemp:false},underlay:'none'}};
check('new preferences and wire default B to 50 percent and retain A at 70 percent',()=>{const p=m.normalizeMonitorOutput();assert.equal(p.ymccTemplate,'B');assert.equal(p.ymcc.scale,.5);assert.equal(p.ymccTemplates.A.scale,.7);assert.equal(p.ymccTemplates.B.scale,.5);assert.equal(m.normalizeMonitorOutput(p,false).ymcc.scale,.5);assert.equal(p.ymcc.dataPreset,'minimal');assert.equal(p.ymcc.layout,'capsule');assert.equal(p.ymccTemplates.A.dataPreset,'simple');assert.equal(m.normalizeMonitorOutput(p,false).ymccTemplate,'B');assert.equal(m.normalizeMonitorOutput({...p,ymccTemplate:'A',ymcc:p.ymccTemplates.A}).ymccTemplate,'A');});
check('partial B preferences get 50 percent while an explicit saved size survives',()=>{assert.equal(m.normalizeMonitorOutput({ymccTemplate:'B',ymcc:{fields:{fps:true}}}).ymcc.scale,.5);assert.equal(m.normalizeMonitorOutput({ymccTemplate:'B',ymcc:{scale:.83}}).ymcc.scale,.83);assert.equal(m.normalizeMonitorOutput({ymccTemplate:'B',ymccTemplates:{B:{dataPreset:'minimal'}}}).ymcc.scale,.5);});
let a=m.normalizeMonitorOutput(legacy);
check('legacy configuration migrates to editable A; B starts minimal and unlocked',()=>{assert.equal(a.ymccTemplate,'A');assert.equal(a.ymcc.layout,'verticalLedger');assert.equal(a.ymcc.scale,1.3);assert.equal(a.ymcc.fields.cpuTemp,false);assert.equal(a.ymccTemplates.B.dataPreset,'minimal');assert.equal(a.ymccTemplates.B.fields.cpuPower,true);assert.equal(a.ymccTemplates.B.fields.gpuUsage,false);assert.equal(a.ymcc.dragLocked,false);});
let b=m.switchMonitorHudTemplate(a,'B',10);b.ymcc.scale=.7;b.ymcc.fields.gpuUsage=true;b.ymcc.underlay='none';b=m.normalizeMonitorOutput(b);
a=m.switchMonitorHudTemplate(b,'A',20);const restoredB=m.switchMonitorHudTemplate(a,'B',30);
check('both templates retain independent edits across round trips and reload',()=>{assert.equal(a.ymcc.scale,1.3);assert.equal(a.ymcc.fields.cpuTemp,false);assert.equal(restoredB.ymcc.scale,.7);assert.equal(restoredB.ymcc.fields.gpuUsage,true);assert.equal(m.normalizeMonitorOutput(JSON.parse(JSON.stringify(restoredB))).ymcc.scale,.7);});
restoredB.ymcc.dragLocked=true;const lockedA=m.switchMonitorHudTemplate(restoredB,'A',40);
check('drag lock and appearance survive independent bank switches',()=>{assert.equal(lockedA.ymcc.dragLocked,false);const back=m.switchMonitorHudTemplate(lockedA,'B',50);assert.equal(back.ymcc.dragLocked,true);assert.equal(back.ymcc.scale,.7);assert.equal(lockedA.ymcc.scale,1.3);assert(lockedA.ymcc.dragRevision>restoredB.ymcc.dragRevision);});
const wire=m.hudWirePreferences(restoredB);
check('HUD frames exclude inactive template banks and their saved images',()=>{assert.equal(wire.ymccTemplates,undefined);assert.equal(wire.ymccTemplate,'B');assert.equal(restoredB.ymccTemplates.A.scale,1.3);});
for(const bank of ['A','B']){
 const expectedScale=bank==='B'?.5:.7;
 const original=m.normalizeMonitorOutput({ymccTemplate:bank,enabled:false,popupEnabled:false,rtssScale:140,ymcc:{layout:'honeycomb',scale:.5,textScale:2,font:'mono',fpsFont:'arial',underlay:'custom',underlayPreset:'custom',underlayImage:'data:image/png;base64,CUSTOM',valueScales:{cpuPower:3},dataPreset:'detailed',fields:{fps:false,cpuPower:false,gpuUsage:true},dragLocked:true,dragX:.4,dragY:.3,dragRevision:5}});
 const other=bank==='A'?'B':'A';original.ymccTemplates[other].scale=1.7;const untouched=structuredClone(original.ymccTemplates[other]);
 const reset=m.resetMonitorHudTemplate(original,100);
 check(bank+' reset restores factory appearance, bank-specific default scale, original data preset and clears custom image/placement',()=>{
  const defaults=m.normalizeMonitorOutput({ymccTemplate:bank}).ymcc;
  assert.equal(reset.ymccTemplate,bank);assert.equal(reset.ymcc.scale,expectedScale);assert.equal(reset.ymcc.dataPreset,bank==='A'?'simple':'minimal');assert.equal(reset.ymcc.layout,bank==='A'?'singleRow':'capsule');assert.equal(reset.ymcc.textScale,1.2);assert.equal(reset.ymcc.font,'system');assert.equal(reset.ymcc.fpsFont,'inherit');assert.equal(reset.ymcc.underlayPreset,'ac8-pink');assert.equal(reset.ymcc.underlayImage,'');assert.deepEqual(reset.ymcc.valueScales,{});assert.equal(reset.ymcc.dragX,undefined);assert.equal(reset.ymcc.dragY,undefined);assert.deepEqual(reset.ymcc.fields,defaults.fields);assert.deepEqual(reset.ymcc.dataPresetFields,defaults.dataPresetFields);assert.deepEqual(reset.ymccTemplates[other],untouched);assert.equal(m.hudWirePreferences(reset).ymccTemplateResets,undefined);assert.equal(m.normalizeMonitorOutput(reset,false).ymccTemplateResets,undefined);assert.equal(reset.enabled,false);assert.equal(reset.popupEnabled,false);assert.equal(reset.rtssScale,140);assert.equal(reset.ymcc.dragLocked,true);assert.equal(original.ymcc.scale,.5);
 });
 globalThis.__templateSettings={rtss:{monitorOutput:original,otherRtss:'kept'},otherModule:{kept:true}};
 await m.saveMonitorOutputPreferences(reset);const savedReset=await m.readMonitorOutputPreferences();
 check(bank+' reset persists across reload and template switching without restoring custom data',()=>{assert.equal(savedReset.ymcc.scale,expectedScale);assert.equal(savedReset.ymcc.underlayImage,'');assert.deepEqual(savedReset.ymccTemplates[other],untouched);const back=m.switchMonitorHudTemplate(m.switchMonitorHudTemplate(savedReset,other,101),bank,102);assert.deepEqual(back.ymcc.fields,reset.ymcc.fields);assert.equal(back.ymcc.scale,expectedScale);});
 const stale=structuredClone(original);stale.ymcc.scale=.65;await m.saveMonitorOutputPreferences(stale);
 check(bank+' pre-reset queued edit cannot overwrite the newer reset',()=>{const p=globalThis.__templateSettings.rtss.monitorOutput;assert.equal(p.ymcc.scale,expectedScale);assert.equal(p.ymcc.dataPreset,bank==='A'?'simple':'minimal');assert.equal(p.ymccTemplateRevision,100);assert.equal(p.ymcc.underlayImage,'');assert.deepEqual(p.ymccTemplates[other],untouched);});
 await m.saveMonitorOutputPreferences(m.switchMonitorHudTemplate(await m.readMonitorOutputPreferences(),other,200));await m.saveMonitorOutputPreferences(stale);
 check(bank+' reset survives a delayed old edit after switching to the other bank',()=>{const p=globalThis.__templateSettings.rtss.monitorOutput;assert.equal(p.ymccTemplate,other);assert.equal(p.ymccTemplates[bank].scale,expectedScale);assert.equal(p.ymccTemplates[bank].dataPreset,bank==='A'?'simple':'minimal');});
 const subsequent=m.switchMonitorHudTemplate(await m.readMonitorOutputPreferences(),bank,300);subsequent.ymcc.scale=.9;await m.saveMonitorOutputPreferences(subsequent);
 check(bank+' valid edits after reset still save normally',()=>{assert.equal(globalThis.__templateSettings.rtss.monitorOutput.ymcc.scale,.9);assert.equal(globalThis.__templateSettings.rtss.monitorOutput.ymccTemplateResets[bank],100);});
}
globalThis.__templateSettings={rtss:{monitorOutput:legacy,otherRtss:'kept'},otherModule:{kept:true}};
const staleA=await m.readMonitorOutputPreferences();await m.saveMonitorHudTemplate('B',1000);staleA.ymcc.scale=1.6;await m.saveMonitorOutputPreferences(staleA);
let current=await m.readMonitorOutputPreferences();
check('a queued A edit cannot undo native double-click switching to B',()=>{assert.equal(current.ymccTemplate,'B');assert.equal(current.ymccTemplateRevision,1000);assert.equal(current.ymcc.dataPreset,'minimal');assert.equal(current.ymccTemplates.A.scale,1.6);});
const staleB=structuredClone(current);const freshA=m.switchMonitorHudTemplate(current,'A',2000);freshA.ymcc.opacity=.33;await m.saveMonitorOutputPreferences(freshA);staleB.ymcc.scale=.8;await m.saveMonitorOutputPreferences(staleB);current=await m.readMonitorOutputPreferences();
check('a queued B edit is saved into B without overwriting the newer A selection or edits',()=>{assert.equal(current.ymccTemplate,'A');assert.equal(current.ymcc.opacity,.33);assert.equal(current.ymccTemplates.B.scale,.8);});
current.ymcc.dragX=.2;current.ymcc.dragY=.4;current.ymcc.dragRevision=3000;await m.saveMonitorOutputPreferences(current);await m.saveMonitorHudTemplate('B',4000);current=await m.readMonitorOutputPreferences();
check('switching to a template without a dragged placement restores its own anchor',()=>{assert.equal(current.ymcc.dragX,undefined);assert.equal(current.ymcc.dragY,undefined);});
const stale=structuredClone(current);
Object.assign(current.ymcc,{dragLocked:true,dragRevision:5000,dragX:.1,dragY:.2});
await m.saveMonitorOutputPreferences(current);
stale.ymcc.opacity=.5;await m.saveMonitorOutputPreferences(stale);current=await m.readMonitorOutputPreferences();
check('queued appearance saves cannot undo a newer lock or move',()=>{assert.equal(current.ymcc.dragLocked,true);assert.equal(current.ymcc.dragRevision,5000);assert.equal(current.ymcc.dragX,.1);assert.equal(current.ymcc.opacity,.5);assert.equal(globalThis.__templateSettings.rtss.otherRtss,'kept');assert.equal(globalThis.__templateSettings.otherModule.kept,true);});
for(const bank of ['A','B']){
 const other=bank==='A'?'B':'A';
 const queued=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:bank,ymcc:{dragLocked:false,dragRevision:20,dragX:.2,dragY:.3}});
 globalThis.__templateSettings={rtss:{monitorOutput:structuredClone(queued)}};
 await m.saveMonitorHudPlacement({dragLocked:false,dragRevision:21,dragX:1,dragY:1},queued.ymcc,()=>true);
 await m.saveMonitorHudTemplate(other,22);
 queued.ymcc.opacity=.42;
 await m.saveMonitorOutputPreferences(queued);
 await m.saveMonitorHudTemplate(bank,23);
 const restored=await m.readMonitorOutputPreferences();
 check(bank+' delayed style edit preserves the last drag while inactive',()=>{
   assert.equal(restored.ymcc.opacity,.42);
   assert.equal(restored.ymcc.dragX,1);
   assert.equal(restored.ymcc.dragY,1);
 });
}
const now=Date.now(),notice={schemaVersion:1,id:'monitor-notice-1',origin:'monitor',actionId:'monitor.dragLock',state:'applied',title:'监控拖动已锁定',message:'请在 YMCC 监控中解锁',occurredAtUnixMs:now,expiresAtUnixMs:now+4000,powerGeneration:0,presentation:{fullscreen:true,leftMonitor:true}};
check('monitor lock/template notices enter the real notification contract with bounded action ids',()=>{assert(m.normalizeShortcutActionFeedback(notice,now));assert(m.normalizeShortcutActionFeedback({...notice,actionId:'monitor.template'},now));assert.equal(m.normalizeShortcutActionFeedback({...notice,actionId:'os.shutdown'},now),null);});
let listener;const frames=[],changes=[],nonce='monitor-template-owner-01';let users=0,clock=10000;
const owner=m.createDesktopHudOwner({scope:'global',target:()=>null,nonce:()=>nonce,now:()=>clock,sample:()=>m.hudFromUniformSnapshot(null,clock),acquire:()=>{users++;return()=>users--;},externalClock:true,setTimer:()=>1,clearTimer:()=>{},observe:fn=>{listener=fn;return()=>{};},templateChanged:async(template,revision)=>{changes.push({template,revision});return m.switchMonitorHudTemplate(m.normalizeMonitorOutput({ymccTemplate:'A'}),template,revision)},invoke:async(cmd,args)=>{if(cmd==='desktopHud.status')return {available:true,id:0};if(cmd==='desktopHud.create'){queueMicrotask(()=>listener('desktopHud.ready',{id:1,nonce}));return {id:1,nonce};}if(cmd==='desktopHud.frame'){frames.push(args.frame);queueMicrotask(()=>listener('desktopHud.painted',{id:1,nonce,seq:args.frame.seq}));return true;}if(cmd==='desktopHud.close')return true;throw Error(cmd);}});
assert(await owner.available());assert((await owner.setVisible(true,m.normalizeMonitorOutput({ymccTemplate:'A'}))).confirmed);
const event={id:1,nonce,sourceTemplate:'A',sourceRevision:0,seq:frames.at(-1).seq,template:'B',revision:12000};
for(const invalid of [{...event,nonce:'wrong-token'},{...event,id:9},{...event,seq:event.seq+1},{...event,template:'C'},{...event,revision:-1}])listener('desktopHud.template',invalid);
check('wrong owner, future frame, invalid template and invalid revision cannot switch the HUD',()=>assert.equal(changes.length,0));
listener('desktopHud.template',event);await new Promise(resolve=>setImmediate(resolve));clock+=1000;owner.advance();for(let i=0;i<20;i++)await Promise.resolve();
check('authenticated native double tap changes the next actual HUD frame to B and requests durable save',()=>{assert.deepEqual(changes,[{template:'B',revision:12000}]);assert.equal(frames.at(-1).preferences.ymccTemplate,'B');assert.equal(frames.at(-1).preferences.ymcc.dataPreset,'minimal');assert.equal(frames.at(-1).preferences.ymccTemplates,undefined);assert.equal(users,1);});
listener('desktopHud.template',event);owner.updateAppearance(m.normalizeMonitorOutput({ymccTemplate:'A'}));clock+=1000;owner.advance();for(let i=0;i<20;i++)await Promise.resolve();
check('duplicate native event and old page snapshot cannot undo B',()=>{assert.equal(changes.length,1);assert.equal(frames.at(-1).preferences.ymccTemplate,'B');});
await owner.dispose();check('template switching retains one lease and cleanup releases it',()=>assert.equal(users,0));
const report={ok:true,cases,physicalInput:false,settingsIO:'in-memory; actual production settings mutators'};if(out)fs.writeFileSync(path.join(out,'RESULT.json'),monitorReportJson(report),{flag:'wx'});console.log(JSON.stringify(report,null,2));

});
