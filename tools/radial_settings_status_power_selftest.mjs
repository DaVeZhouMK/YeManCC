import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import * as Vue from 'vue';
import { parse, compileScript } from 'vue/compiler-sfc';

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
const names = new Set(['isSharedPowerLifecycleAdmitted','sharedPowerWriteScope','formatPowerOperationKey','sharedPowerOperationKey','captureSharedPowerPublicationPermit']);
const nodes = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text));
assert.equal(nodes.length,names.size);
const permitSource = nodes.map(node => node.getText(ast)).join('\n');
const statusGood = {fullScreenRequested:true,fullScreenInstalled:true,rawObservedDevices:1};
const flush = async () => {for (let i=0;i<8;i++) await Promise.resolve();};
function fixture() {
  const mounted=[],activated=[],deactivated=[],unmounted=[],posted=[];
  let shown=true,visibleChanged,sourceChanged,powerChanged,snapshot=ready();
  const target=new class Button {}();
  const getSharedPowerLifecycle=()=>snapshot;
  const power=evaluate(permitSource,{}, {getSharedPowerLifecycle});
  const preferences={enabled:true,fullScreenHold:true,holdMs:650,revision:1};
  const imports={vue:{...Vue,onMounted:f=>mounted.push(f),onActivated:f=>activated.push(f),onDeactivated:f=>deactivated.push(f),onBeforeUnmount:f=>unmounted.push(f)},
    '@/bridge/keyFeedback':{},'@/bridge/uiLifecycle':{isUiVisible:()=>shown,onUiVisibilityChange:f=>{visibleChanged=f;return ()=>{visibleChanged=undefined;};}},
    '@/radial/model':{defaultRadialSettings:()=>({...preferences})},'@/radial/settings':{loadRadialSettings:async()=>({...preferences})},
    '@/bridge/ipc':{isNativeRuntime:true,on:(name,f)=>{assert.equal(name,'radial.source-status');sourceChanged=f;return ()=>{sourceChanged=undefined;};},
      invoke:(command,args)=>{const call={...deferred(),command,args};posted.push(call);return call.promise;}},
    '@/bridge/powerLifecycleState':{...power,getSharedPowerLifecycle,onSharedPowerLifecycle:f=>{powerChanged=f;return ()=>{powerChanged=undefined;};}},
    '@/gamepad/focus':{},'@/gamepad/controlScope':{gamepadTargetInCurrentLayer:()=>true,isControlAvailable:()=>true}};
  for (const c of ['components/IntegratedPage','components/Slider','components/RadialEditorWindow','views/ControllerShortcutEditorView']) imports['@/'+c+'.vue']={};
  const page=evaluate(setup,imports,{HTMLButtonElement:target.constructor}).default.setup({}, {expose(){}});
  page.page.value={contains:x=>x===target};mounted.forEach(f=>f());
  return {page,posted,event:{currentTarget:target},publish:s=>{snapshot=s;powerChanged?.(s);},emit:s=>sourceChanged?.(s),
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
await test('late preview error cannot cross Ready while current error remains visible',async f=>{
  const old=f.page.preview(f.event), call=f.posted.at(-1);assert.equal(call.command,'radial.request');
  f.publish(ready(4,12));call.resolve({ok:false,reason:'old reason'});await old;assert.equal(f.page.status.value,'');
  const current=f.page.preview(f.event), next=f.posted.at(-1);assert.equal(next.args.powerPublicationRevision,12);
  next.resolve({ok:false,reason:'current reason'});await current;assert.equal(f.page.status.value,'current reason');
});
console.log(JSON.stringify({ok:true,cases,nativeCalls:0,browserRun:false,templateCompiled:true},null,2));
