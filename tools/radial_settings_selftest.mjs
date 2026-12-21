import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createRequire} from 'node:module';
import {singleFixtureFile} from './fixtures/single_fixture_file.mjs';
await singleFixtureFile(async save=>{
const root=path.resolve(import.meta.dirname,'..'),req=createRequire(path.join(root,'package.json')),{build}=req('esbuild'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex');
const state={data:{radialMenu:null,other:{retained:1}},generation:1,hold:false,release:null,publication:11,observed:11,wire:null};globalThis.__radialSettingsFixture=state;globalThis.window=new EventTarget();let events=0;window.addEventListener('ymcc:radial-settings-changed',()=>events++);
const sourceHashes=Object.fromEntries(['src/radial/settings.ts','src/radial/model.ts','tools/radial_settings_selftest.mjs'].map(f=>[f,sha(f)]));
try{
 const bundled=await build({stdin:{contents:"export {reactive} from 'vue';export * from './src/radial/settings';export * from './src/radial/model';",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',alias:{'@':path.join(root,'src')},plugins:[{name:'explicit-settings-boundary',setup(b){
  b.onResolve({filter:/^@\/bridge\/(settingsRepository|api|powerLifecycleState)$/},a=>({path:a.path.split('/').at(-1),namespace:'memory'}));
  b.onLoad({filter:/.*/,namespace:'memory'},a=>({contents:`const s=globalThis.__radialSettingsFixture;`+({
   settingsRepository:`export const getSettingsGeneration=()=>s.generation;export function assertSettingsGeneration(n){if(n!==s.generation)throw Error('settings-generation-changed')};export const loadSettings=async()=>s.data; export async function loadScopedSettings(scope){scope.check();s.lastReadScope=scope;return s.data;}
    export async function updateSettingsWithReceipt(fn,select,scope){if(s.hold)await new Promise(resolve=>s.release=resolve);scope?.check();const next=structuredClone(s.data);fn(next);
     if(scope){await scope.confirm();scope.check();s.wire={powerScope:scope.powerScope,powerPublicationRevision:scope.powerPublicationRevision};}
     s.data=next;if(s.retireAfterCommit)++s.publication;if(s.retireBeforeReceiptCheck)s.observed=++s.publication;if(s.replaceRepositoryBeforeReceiptCheck)++s.generation;scope?.check();return select(next);}`,
   api:`export const powerLifecycle={get:async()=>({known:true,phase:'ready',hardwareWritesAllowed:true,generation:5,suspendSerial:8,observedNotificationSequence:9,publicationRevision:s.publication})};`,
   powerLifecycleState:`export const beginSharedPowerLifecycleReadback=()=>fact=>{s.observed=fact.publicationRevision};export const isSharedPowerLifecycleAdmitted=fact=>fact.phase==='ready'&&fact.hardwareWritesAllowed===true;`,
  })[a.path],loader:'ts'}));
 }}]});
 const module={exports:{}};new Function('module','exports','require',bundled.outputFiles[0].text)(module,module.exports,req);const {reactive,saveRadialSettings,loadRadialSettings,defaultRadialSettings,normalizeRadialSettings}=module.exports;state.data.radialMenu={...defaultRadialSettings(),extension:{retained:2}};const cases=[];
 const test=async(name,fn)=>{await fn();cases.push({name,pass:true});};
 const channels=['enabled','monitorHold','fullScreenHold','feedback'];
 await test('new wheel configuration has all enable channels off',async()=>{for(const key of channels)assert.equal(defaultRadialSettings()[key],false,key);});
 await test('missing partial and malformed configuration never enables a channel',async()=>{for(const raw of [undefined,null,{},[],{revision:2},{holdMs:800},{enabled:'true',monitorHold:1,fullScreenHold:'true',feedback:{}}])for(const key of channels)assert.equal(normalizeRadialSettings(raw)[key],false,key);});
 await test('partial explicit choices do not opt into other channels',async()=>{for(const selected of channels){const settings=normalizeRadialSettings({[selected]:true});for(const key of channels)assert.equal(settings[key],key===selected,key);}});
 await test('explicit saved values remain data without enabling runtime admission',async()=>{const data=Object.fromEntries(channels.map(key=>[key,true]));for(const key of channels)assert.equal(normalizeRadialSettings(data)[key],true,key);});
 await test('loading absent settings stays off without writing a configuration',async()=>{const before=state.data.radialMenu,n=events;delete state.data.radialMenu;try{for(const key of channels)assert.equal((await loadRadialSettings())[key],false,key);assert.ok(!Object.hasOwn(state.data,'radialMenu'));assert.equal(events,n);}finally{state.data.radialMenu=before;}});
 await test('Vue reactive menus save without cloning a proxy',async()=>{const draft=reactive(defaultRadialSettings());draft.pages[0].items[0].label='Saved label';const saved=await saveRadialSettings(0,draft);assert.equal(saved.revision,1);assert.equal(state.data.radialMenu.pages[0].items[0].label,'Saved label');});
 await test('saved trees are detached from subsequent reactive edits',async()=>{const draft=reactive(await loadRadialSettings());const saved=await saveRadialSettings(1,draft);draft.pages[0].items[0].label='Unsaved';assert.equal(saved.pages[0].items[0].label,'Saved label');assert.equal(state.data.radialMenu.pages[0].items[0].label,'Saved label');});
 await test('nested reactive child edits survive reload',async()=>{const draft=reactive(await loadRadialSettings());draft.pages[0].items[1].children[0].label='Saved child';await saveRadialSettings(2,draft);assert.equal((await loadRadialSettings()).pages[0].items[1].children[0].label,'Saved child');});
 await test('page switches and long-hold settings persist together',async()=>{const draft=reactive(await loadRadialSettings());draft.enabled=false;draft.monitorHold=false;draft.fullScreenHold=true;draft.feedback=false;draft.holdMs=900;await saveRadialSettings(3,draft);const saved=await loadRadialSettings();assert.deepEqual([saved.enabled,saved.monitorHold,saved.fullScreenHold,saved.feedback,saved.holdMs],[false,false,true,false,900]);});
 await test('unrelated settings and future radial extension are retained',async()=>{assert.deepEqual(state.data.other,{retained:1});assert.deepEqual(state.data.radialMenu.extension,{retained:2});});
 await test('stale revision rejects without saving or emitting change',async()=>{const before=JSON.stringify(state.data),n=events;await assert.rejects(()=>saveRadialSettings(0,reactive(defaultRadialSettings())),/其他窗口/);assert.equal(JSON.stringify(state.data),before);assert.equal(events,n);});
 await test('mutating draft during queued save cannot alter captured snapshot',async()=>{const draft=reactive(await loadRadialSettings());draft.pages[0].items[0].label='Snapshot';state.hold=true;const pending=saveRadialSettings(4,draft);draft.pages[0].items[0].label='Later';state.hold=false;state.release();await pending;assert.equal(state.data.radialMenu.pages[0].items[0].label,'Snapshot');});
 await test('settings generation changes reject queued save',async()=>{const before=JSON.stringify(state.data),n=events;state.hold=true;const pending=saveRadialSettings(5,reactive(await loadRadialSettings()));++state.generation;state.hold=false;state.release();await assert.rejects(()=>pending,/settings-generation-changed/);assert.equal(JSON.stringify(state.data),before);assert.equal(events,n);});
 await test('load returns detached normalized data',async()=>{const view=await loadRadialSettings();view.pages[0].items[0].label='Local only';assert.equal(state.data.radialMenu.pages[0].items[0].label,'Snapshot');});
 await test('scoped loads pass the full permit and cancel signal to the settings reader',async()=>{
  const controller=new AbortController();
  const scope={powerScope:[5,8,9],powerPublicationRevision:11,signal:controller.signal,
   check:()=>{if(controller.signal.aborted)throw controller.signal.reason;}};
  const loaded=await loadRadialSettings({scope});
  assert.equal(state.lastReadScope,scope);
  loaded.pages[0].items[0].label='Local only';assert.equal(state.data.radialMenu.pages[0].items[0].label,'Snapshot');
  controller.abort();await assert.rejects(loadRadialSettings({scope}),{name:'AbortError'});
 });
 await test('invalid ranges normalize before the transaction' ,async()=>{const draft=reactive(await loadRadialSettings());draft.holdMs=99999;await saveRadialSettings(5,draft);assert.equal(state.data.radialMenu.holdMs,1500);});
 const currentPermit=()=>{const revision=state.observed;return{wire:{powerScope:[5,8,9],powerPublicationRevision:revision},current:()=>state.observed===revision};};
 await test('queued old publication cannot commit or notify',async()=>{const before=state.data,n=events,permit=currentPermit();state.hold=true;
  const pending=saveRadialSettings(6,defaultRadialSettings(),permit);state.observed=++state.publication;state.hold=false;state.release();
  await assert.rejects(pending,/电源状态已变化/);assert.equal(state.data,before);assert.equal(events,n);assert.equal(state.wire,null);});
 await test('readback finds undelivered publication before settings dispatch',async()=>{const before=state.data,n=events,permit=currentPermit();++state.publication;
  await assert.rejects(saveRadialSettings(6,defaultRadialSettings(),permit),/电源状态已变化/);assert.equal(state.observed,state.publication);assert.equal(state.data,before);assert.equal(events,n);assert.equal(state.wire,null);});
 await test('old durable write notifies once but is never confirmed or replayed',async()=>{const n=events,permit=currentPermit();state.retireAfterCommit=true;
  await assert.rejects(saveRadialSettings(6,defaultRadialSettings(),permit),/配置已写入/);state.retireAfterCommit=false;
  assert.deepEqual(state.wire,permit.wire);assert.equal(state.data.radialMenu.revision,7);assert.equal(events,n+1);assert.equal(state.observed,state.publication);
  const next=currentPermit();const saved=await saveRadialSettings(7,defaultRadialSettings(),next);assert.deepEqual(state.wire,next.wire);assert.equal(saved.revision,8);assert.equal(events,n+2);});
 await test('repository drops a retired commit receipt but the host gets one fresh settings hint',async()=>{
  const n=events, permit=currentPermit();
  state.retireBeforeReceiptCheck=true;
  try {
   await assert.rejects(saveRadialSettings(8,{...defaultRadialSettings(),enabled:true},permit),/电源状态已变化/);
   assert.equal(state.data.radialMenu.revision,9);
   assert.equal(state.data.radialMenu.enabled,true);
   assert.equal(events,n+1);
  }finally{state.retireBeforeReceiptCheck=false;}
 });
 await test('a retired commit does not notify a replacement settings repository', async () => {
  const previousEvents = events, permit = currentPermit();
  const draft = await loadRadialSettings();
  state.retireBeforeReceiptCheck = true;
  state.replaceRepositoryBeforeReceiptCheck = true;
  try {
   await assert.rejects(saveRadialSettings(draft.revision, {...draft, enabled:false}, permit), /电源状态已变化/);
   assert.equal(state.data.radialMenu.revision, draft.revision + 1);
   assert.equal(state.data.radialMenu.enabled, false);
   assert.equal(events, previousEvents);
  } finally {
   state.retireBeforeReceiptCheck = false;
   state.replaceRepositoryBeforeReceiptCheck = false;
  }
 });
 const result={pass:true,cases,checks:cases.length,sourceHashes,consumer:'src/radial/settings.ts with actual Vue reactive objects; repository IO is memory-only',hardwareWrites:0,configurationWrites:0,physicalAcceptance:false};save(JSON.stringify(result,null,2));
 console.log(JSON.stringify({pass:true,checks:cases.length}));
}finally{delete globalThis.__radialSettingsFixture;}

});
