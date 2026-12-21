import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import * as Vue from 'vue';
import { parse, compileScript } from 'vue/compiler-sfc';

import {singleFixtureFile} from './fixtures/single_fixture_file.mjs';
await singleFixtureFile(async save=>{
const read = relative => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
const deferred = () => Promise.withResolvers();
const ready = (generation = 4, publicationRevision = 11) => ({ known:true, phase:'ready', hardwareWritesAllowed:true,
  generation, suspendSerial:3, observedNotificationSequence:2, publicationRevision });
function evaluate(source, imports, bindings = {}) {
  const { outputText } = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const exports = {};
  new Function('require','exports',...Object.keys(bindings),outputText)(name=>{
    assert(Object.hasOwn(imports,name),`Unbound fixture import: ${name}`);return imports[name];
  },exports,...Object.values(bindings));
  return exports;
}
const file = 'src/views/RadialMenuView.vue', descriptor = parse(read(file),{filename:file}).descriptor;
compileScript(descriptor,{id:'radial-power-template',inlineTemplate:true});
const setup = compileScript(descriptor,{id:'radial-power-setup'}).content;
const powerFile = 'src/bridge/powerLifecycleState.ts';
const ast = ts.createSourceFile(powerFile,read(powerFile),ts.ScriptTarget.Latest,true);
const names = new Set(['isSharedPowerLifecycleAdmitted','sharedPowerWriteScope','formatPowerOperationKey','sharedPowerOperationKey','captureSharedPowerPublicationPermit','confirmSharedPowerPublication']);
const nodes = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text));
assert.equal(nodes.length,names.size);
const permitSource = nodes.map(node => node.getText(ast)).join('\n');
const statusGood = {fullScreenRequested:true,fullScreenInstalled:true,rawObservedDevices:1};
const flush = async () => {for (let i=0;i<8;i++) await Promise.resolve();};
function fixture() {
  const mounted=[],activated=[],deactivated=[],unmounted=[],posted=[],saves=[],cues=[];
  let shown=true,visibleChanged,sourceChanged,powerChanged,snapshot=ready(),nativeFact=snapshot,readback;
  const target=new class Button {}();
  const getSharedPowerLifecycle=()=>snapshot;
  const publish=s=>{snapshot=nativeFact=s;powerChanged?.(s);};
  const power=evaluate(permitSource,{}, {getSharedPowerLifecycle,
    invoke:async (command,args,options)=>{assert.equal(command,'power.lifecycle');return readback?readback(options):nativeFact;},
    beginSharedPowerLifecycleReadback:()=>fact=>{if(fact!==snapshot)publish(fact);}});
  const preferences={enabled:true,fullScreenHold:true,holdMs:650,revision:1};
  const imports={vue:{...Vue,onMounted:f=>mounted.push(f),onActivated:f=>activated.push(f),onDeactivated:f=>deactivated.push(f),onBeforeUnmount:f=>unmounted.push(f)},
    '@/bridge/keyFeedback':{captureKeyFeedbackControlChange:()=>cue=>cues.push(cue)},'@/bridge/uiLifecycle':{isUiVisible:()=>shown,onUiVisibilityChange:f=>{visibleChanged=f;return ()=>{visibleChanged=undefined;};}},
    '@/radial/model':{defaultRadialSettings:()=>({...preferences})},'@/radial/settings':{loadRadialSettings:async()=>({...preferences}),
      saveRadialSettings:(revision,draft,permit)=>{const save={...deferred(),revision,draft,permit};saves.push(save);return save.promise;}},
    '@/bridge/ipc':{isNativeRuntime:true,on:(name,f)=>{assert.equal(name,'radial.source-status');sourceChanged=f;return ()=>{sourceChanged=undefined;};},
      invoke:(command,args,options)=>{const call={...deferred(),command,args,options};posted.push(call);return call.promise;}},
    '@/bridge/powerLifecycleState':{...power,getSharedPowerLifecycle,onSharedPowerLifecycle:f=>{powerChanged=f;return ()=>{powerChanged=undefined;};}},
    '@/gamepad/focus':{},'@/gamepad/controlScope':{gamepadTargetInCurrentLayer:()=>true,isControlAvailable:()=>true}};
  for (const c of ['components/IntegratedPage','components/Slider','components/RadialEditorWindow','views/ControllerShortcutEditorView']) imports['@/'+c+'.vue']={};
  const page=evaluate(setup,imports,{HTMLButtonElement:target.constructor}).default.setup({}, {expose(){}});
  page.page.value={contains:x=>x===target};mounted.forEach(f=>f());
  return {page,posted,saves,cues,event:{currentTarget:target},publish,setNativeFact:s=>{nativeFact=s;},setReadback:read=>{readback=read;},emit:s=>sourceChanged?.(s),
    hide:()=>{shown=false;visibleChanged?.({visible:false});},show:()=>{shown=true;visibleChanged?.({visible:true});},
    deactivate:()=>deactivated.forEach(f=>f()),activate:()=>activated.forEach(f=>f()),stop:()=>unmounted.forEach(f=>f()),
    statusCalls:()=>posted.filter(x=>x.command==='radial.status')};
}
const cases=[];
async function test(name,fn){const f=fixture();try{await flush();await fn(f);cases.push(name);}finally{f.stop();}}
await test('late touch status from an older Ready publication cannot be displayed',async f=>{
  const first=f.statusCalls().at(-1);assert(first);
  f.publish(ready(4,12));first.resolve(statusGood);await flush();
  assert.doesNotMatch(f.page.touchStatus.value,/已检测到触摸屏输入/,'old status adopted by newer publication');
  assert.deepEqual(first.args,{powerScope:[4,3,2],powerPublicationRevision:11});
  const fresh=f.statusCalls().at(-1);assert.notEqual(first,fresh);assert.equal(fresh.args.powerPublicationRevision,12);
  fresh.resolve(statusGood);await flush();assert.match(f.page.touchStatus.value,/已检测到触摸屏输入/);
});
for(const response of [statusGood,{ok:false,reason:'radial-power-transition'}]) {
  await test(`missed Ready reconciles after a late ${response.ok===false?'refusal':'success'}`,async f=>{
    const first=f.statusCalls().at(-1);
    f.setNativeFact({...ready(5,12),suspendSerial:4,observedNotificationSequence:3});
    first.resolve(response);await flush();
    assert.equal(f.page.touchStatus.value,'');
    assert.equal(f.statusCalls().length,2);
    const fresh=f.statusCalls().at(-1);
    assert.deepEqual(fresh.args,{powerScope:[5,4,3],powerPublicationRevision:12});
    fresh.resolve({...statusGood,rawObservedDevices:0});await flush();
    assert.match(f.page.touchStatus.value,/等待触摸验证/);
  });
}
await test('power refusal with unchanged Ready does not resend touch status', async f => {
  let confirmations = 0;
  const original = ready();
  f.publish(original);
  f.setReadback(async () => {
    ++confirmations;
    return original;
  });
  const before = f.statusCalls().length;
  f.statusCalls().at(-1).resolve({...statusGood, ok:false, reason:'radial-power-transition'});
  await flush();
  assert.equal(confirmations, 1);
  assert.equal(f.statusCalls().length, before);
  assert.equal(f.page.touchStatus.value, '');
});
await test('hiding the page cancels a pending Ready confirmation',async f=>{
  const proof=deferred();
  let signal;
  f.setReadback(options=>{signal=options.signal;return proof.promise;});
  f.statusCalls().at(-1).resolve(statusGood);await flush();
  assert.equal(signal?.aborted,false);
  f.hide();assert.equal(signal.aborted,true);
  proof.resolve(ready());await flush();
  assert.equal(f.page.touchStatus.value,'');
  assert.equal(f.statusCalls().length,1);
});
await test('native event is a read hint; not a later presentation grant',async f=>{
  f.statusCalls().at(-1).resolve({...statusGood,rawObservedDevices:0});await flush();
  assert.match(f.page.touchStatus.value,/等待触摸验证/);
  f.emit(statusGood);assert.doesNotMatch(f.page.touchStatus.value,/已检测到触摸屏输入/);
  f.emit(statusGood);const before=f.statusCalls().length;assert.equal(before,2,'burst uses one active read');
  const inflight=f.statusCalls().at(-1);f.publish({...ready(5,12),phase:'suspended',hardwareWritesAllowed:false});
  inflight.resolve(statusGood);await flush();assert.equal(f.page.touchStatus.value,'');
  f.emit(statusGood);assert.equal(f.statusCalls().length,before);
  f.publish(ready(5,13));f.statusCalls().at(-1).resolve({ok:false,fullScreenInstalled:true,rawObservedDevices:1});
  await flush();assert.equal(f.page.touchStatus.value,'');
});
await test('hints during a status read get one follow-up, not a poll',async f=>{
  const first=f.statusCalls().at(-1);
  for(let i=0;i<4;i++)f.emit(statusGood);
  assert.equal(f.statusCalls().length,1);
  first.resolve({...statusGood,rawObservedDevices:0});await flush();
  assert.equal(f.statusCalls().length,2);
  f.statusCalls().at(-1).resolve(statusGood);await flush();
  assert.equal(f.statusCalls().length,2);
  assert.match(f.page.touchStatus.value,/已检测到触摸屏输入/);
});
await test('hidden or deactivated view retires status receipt and reads again when shown',async f=>{
  const old=f.statusCalls().at(-1);f.hide();old.resolve(statusGood);await flush();assert.equal(f.page.touchStatus.value,'');
  f.show();const fresh=f.statusCalls().at(-1);assert.notEqual(old,fresh);f.deactivate();fresh.resolve(statusGood);await flush();
  assert.equal(f.page.touchStatus.value,'');f.activate();await flush();f.statusCalls().at(-1).resolve(statusGood);await flush();
  assert.match(f.page.touchStatus.value,/已检测到触摸屏输入/);
});
await test('sleep and view retirement cancel status transport and a fresh Ready gets one bounded read',async f=>{
  const original=f.statusCalls().at(-1);
  assert.equal(original.options?.timeoutMs,2500);
  assert.equal(original.options.signal.aborted,false);
  f.emit(statusGood);
  f.publish({...ready(5,12),phase:'suspended',hardwareWritesAllowed:false});
  assert.equal(original.options.signal.aborted,true);
  f.publish(ready(5,13));
  const replacement=f.statusCalls().at(-1);
  assert.equal(f.statusCalls().length,2);
  assert.equal(replacement.options.signal.aborted,false);
  original.resolve(statusGood);
  await flush();
  assert.equal(f.statusCalls().length,2);
  assert.equal(f.page.touchStatus.value,'');
  f.hide();
  assert.equal(replacement.options.signal.aborted,true);
  f.show();
  const visible=f.statusCalls().at(-1);
  f.deactivate();
  assert.equal(visible.options.signal.aborted,true);
  f.activate();
  await flush();
  const activated=f.statusCalls().at(-1);
  assert.notEqual(activated,visible);
  f.stop();
  assert.equal(activated.options.signal.aborted,true);
});
await test('a timed-out status read releases its slot without starting a poll',async f=>{
  const original=f.statusCalls().at(-1);
  original.reject(new Error('radial.status timeout'));
  await flush();
  assert.equal(f.statusCalls().length,1);
  f.emit(statusGood);
  assert.equal(f.statusCalls().length,2);
  const fresh=f.statusCalls().at(-1);
  assert.deepEqual(fresh.args,original.args);
  fresh.resolve(statusGood);
  await flush();
  assert.match(f.page.touchStatus.value,/已检测到触摸屏输入/);
});
await test('late preview error cannot cross Ready while current error remains visible',async f=>{
  const old=f.page.preview(f.event), call=f.posted.at(-1);assert.equal(call.command,'radial.request');
  f.publish(ready(4,12));call.resolve({ok:false,reason:'old reason'});await old;assert.equal(f.page.status.value,'');
  const current=f.page.preview(f.event), next=f.posted.at(-1);assert.equal(next.args.powerPublicationRevision,12);
  next.resolve({ok:false,reason:'current reason'});await current;assert.equal(f.page.status.value,'current reason');
});
for (const transportError of [false, true]) {
  await test(`preview discards a retired ${transportError ? 'transport error' : 'refusal'} when the Ready notice is missing`, async f => {
    const preview = f.page.preview(f.event);
    const request = f.posted.at(-1);
    assert.equal(request.command, 'radial.request');
    f.setNativeFact({...ready(5,12),suspendSerial:4,observedNotificationSequence:3});
    if (transportError) request.reject(new Error('retired transport error'));
    else request.resolve({ok:false,reason:'retired refusal'});
    await preview;
    assert.equal(f.page.status.value,'');
    assert.equal(f.posted.filter(call=>call.command==='radial.request').length,1);
    assert.equal(f.statusCalls().at(-1).args.powerPublicationRevision,12);
  });
}
await test('settings action does not dispatch without Ready or adopt an old save receipt',async f=>{
  f.page.holdDraft.value=850;
  f.publish({...ready(4,12),phase:'suspended',hardwareWritesAllowed:false});
  await f.page.applyHold(f.event);assert.equal(f.saves.length,0);
  f.publish(ready(4,13));const old=f.page.applyHold(f.event),first=f.saves.at(-1);
  assert.deepEqual(first.permit.wire,{powerScope:[4,3,2],powerPublicationRevision:13});
  f.publish(ready(4,14));first.resolve({...first.draft,revision:2});await old;
  assert.equal(f.page.settings.value.holdMs,650);assert.deepEqual(f.cues,[]);
  const current=f.page.applyHold(f.event),next=f.saves.at(-1);
  assert.equal(next.permit.wire.powerPublicationRevision,14);next.resolve({...next.draft,revision:2});await current;
  assert.equal(f.page.settings.value.holdMs,850);assert.deepEqual(f.cues,['DefaultOk']);
});
const editorFile = 'src/components/RadialEditorWindow.vue';
const editorDescriptor = parse(read(editorFile), {filename:editorFile}).descriptor;
compileScript(editorDescriptor, {id:'radial-editor-power-template',inlineTemplate:true});
const editorSetup = compileScript(editorDescriptor, {id:'radial-editor-power-setup'}).content;
function editorFixture(initial) {
  const mounted=[],unmounted=[],listeners=new Set(),reads=[],cues=[];
  const body={}, document={body,activeElement:body}, noop=()=>{};
  let snapshot=initial,nativeFact=initial;
  const publish=s=>{snapshot=nativeFact=s;for(const f of [...listeners])f(s);};
  const settings=revision=>({revision,pages:[{items:[{id:'ymcc',label:'YMCC'}]}]});
  const power=evaluate(permitSource,{}, {getSharedPowerLifecycle:()=>snapshot,
    beginSharedPowerLifecycleReadback:()=>fact=>{if(fact!==snapshot)publish(fact);},
    invoke:async command=>{assert.equal(command,'power.lifecycle');return nativeFact;},
  });
  const imports={
    vue:{...Vue,onMounted:f=>mounted.push(f),onBeforeUnmount:f=>unmounted.push(f)},
    '@/bridge/powerLifecycleState':{...power,
      onSharedPowerLifecycle:f=>{listeners.add(f);f(snapshot);return ()=>listeners.delete(f);}},
    '@/bridge/ipc':{isNativeRuntime:true},'@/bridge/api':{windowApi:{}},
    '@/bridge/simulationEditorWidth':{createSimulationEditorWidth:()=>Object.assign(noop,{drain:async()=>{}})},
    '@/bridge/uiLifecycle':{isUiVisible:()=>true},'@/gamepad/focus':{},
    '@/gamepad/controlScope':{topGamepadModal:()=>editor.modal.value,openGamepadDropdown:()=>null},
    '@/bridge/keyFeedback':{createPopupKeyFeedback:()=>({show:noop,close:noop}),captureKeyFeedbackControlChange:()=>cue=>cues.push(cue)},
    '@/radial/levels':{},'@/radial/model':{ACTIONS:[],defaultRadialSettings:()=>settings(0),findRadialItem:(s,id)=>s.pages[0].items.find(i=>i.id===id)},
    '@/radial/settings':{loadRadialSettings:options=>{const call={...deferred(),options};reads.push(call);return call.promise;}},
  };
  for(const name of ['ControllerEditorGlobalActions','RadialWheel','RadialLevelPreview','Dropdown']) imports[`@/components/${name}.vue`]={};
  imports['@/views/ControllerShortcutEditorView.vue']={};
  const editor=evaluate(editorSetup,imports,{document,location:{hash:''},window:{addEventListener:noop,removeEventListener:noop}})
    .default.setup({},{expose:noop,emit:noop});
  editor.modal.value={querySelector:()=>null};
  mounted.forEach(f=>f());
  return {editor,reads,settings,cues,publish,setNativeFact(s){nativeFact=s;},stop:()=>unmounted.splice(0).forEach(f=>f())};
}
const editorFailures=[];
async function testEditor(name,initial,fn){
  const f=editorFixture(initial);
  try{await flush();await fn(f);cases.push(name);}catch(error){editorFailures.push(name);console.error('FAIL',name,error);}
  finally{f.stop();}
}
const suspended={...ready(),phase:'suspended',hardwareWritesAllowed:false};
await testEditor('editor waits for Ready at mount',suspended,async f=>{
  assert.equal(f.reads.length,0);
  f.publish(ready(5,12));await flush();assert.equal(f.reads.length,1);
  f.reads[0].resolve(f.settings(7));await flush();assert.equal(f.editor.revision.value,7);
});
await testEditor('new Ready replaces a held editor read and rejects the old receipt',ready(),async f=>{
  const first=f.reads[0];assert(first);
  f.publish(ready(4,12));await flush();assert.equal(f.reads.length,2);
  assert.equal(first.options.scope.signal.aborted,true);
  f.reads[1].resolve(f.settings(7));await flush();
  first.resolve(f.settings(5));await flush();assert.equal(f.editor.revision.value,7);
  f.publish(ready(5,13));await flush();assert.equal(f.reads.length,2);
});
await testEditor('suspend retires Discard without replacing the draft or replaying the action',ready(),async f=>{
  f.reads[0].resolve(f.settings(7));await flush();
  f.editor.draft.value.pages[0].items[0].label='draft';
  const discard=f.editor.discard({});await flush();assert.equal(f.reads.length,2);
  f.publish({...suspended,publicationRevision:12});f.publish(ready(5,13));await flush();
  f.reads[1].resolve(f.settings(8));await discard;
  assert.equal(f.editor.draft.value.pages[0].items[0].label,'draft');assert.deepEqual(f.cues,[]);
  assert.equal(f.reads.length,2);
});
await testEditor('editor confirms a read against Native when notification has not reached the renderer',ready(),async f=>{
  f.setNativeFact({...suspended,publicationRevision:12});
  f.reads[0].resolve(f.settings(7));await flush();
  assert.equal(f.editor.revision.value,0);
  f.publish(ready(5,13));await flush();assert.equal(f.reads.length,2);
  f.reads[1].resolve(f.settings(8));await flush();assert.equal(f.editor.revision.value,8);
});
await testEditor('editor unmount cancels the read and ignores the receipt and later Ready',ready(),async f=>{
  const first=f.reads[0];f.stop();assert.equal(first.options.scope.signal.aborted,true);
  first.resolve(f.settings(7));await flush();f.publish(ready(5,13));await flush();
  assert.equal(f.editor.revision.value,0);assert.equal(f.reads.length,1);
});
assert.deepEqual(editorFailures,[]);
const result=JSON.stringify({ok:true,cases,nativeCalls:0,browserRun:false,templateCompiled:true},null,2);
save(result);
console.log(result);

});
