import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { compileScript, parse } from 'vue/compiler-sfc';

const read = file => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const api = read('bridge/api.ts');
const start = api.indexOf('  async controllerEditorWidth('), end = api.indexOf('  startDrag:', start);
assert.ok(start >= 0 && end > start);
const code = transformSync(`export const windowApi = {${api.slice(start, end)}}`, { loader: 'ts', format: 'cjs' }).code;
const messages = [];
const settle = () => new Promise(resolve => setImmediate(resolve));
let publication = 7;
const capture = () => {
  if (!publication) return null;
  const revision = publication;
  return { wire: { powerScope: [3, 2, 5], powerPublicationRevision: revision }, current: () => publication === revision };
};
const module = { exports: {} };
vm.runInNewContext(code, { module, captureSharedPowerPublicationPermit: capture,
  invoke: (cmd, args) => new Promise((resolve, reject) => messages.push({ cmd, args, resolve, reject })) });
const width = module.exports.windowApi.controllerEditorWidth;
const retired = capture(); ++publication;
assert.equal((await width('queued', true, 2, retired)).ok, false);
assert.equal(messages.length, 0, 'queued operation cannot borrow new Ready');
const late = width('editor-a', true);
assert.equal(messages[0].cmd, 'window.controllerEditorWidth');
assert.deepEqual([...messages[0].args.powerScope], [3, 2, 5]);
assert.equal(messages[0].args.powerPublicationRevision, 8);
publication = 0;
messages[0].resolve({ ok: true }); await settle();
assert.equal(messages[1].args.owner, 'editor-a'); assert.equal(messages[1].args.enabled, false);
assert.equal('powerScope' in messages[1].args, false);
messages[1].resolve({ ok: true }); assert.equal((await late).ok, false);
const release = width('editor-a', false);
assert.equal(messages[2].args.enabled, false); messages[2].resolve({ ok: true });
assert.equal((await release).ok, true, 'release is available during suspend');
publication = 9;
const fresh = width('editor-b', true);
messages[3].resolve({ ok: true, width: 1160 }); assert.equal((await fresh).width, 1160);
const missed = width('editor-c', true);
messages[4].reject(Error('fixture timeout')); await settle();
assert.equal(messages[5].args.owner, 'editor-c'); assert.equal(messages[5].args.enabled, false);
messages[5].resolve({ ok: true }); await assert.rejects(missed, /fixture timeout/);

const widthController = transformSync(read('bridge/simulationEditorWidth.ts'), { loader:'ts', format:'cjs' }).code;
const widthModule = { exports:{} };
vm.runInNewContext(widthController,{module:widthModule});
const {createSimulationEditorWidth}=widthModule.exports;
{
  const source = read('components/GyroSimulationWindow.vue');
  const first = source.indexOf('const widen=createSimulationEditorWidth('), last = source.indexOf('onMounted(async', first);
  assert.ok(first >= 0 && last > first);
  const calls = [];
  const c = { alive:true, widthOwner:'simulation', createSimulationEditorWidth, isNativeRuntime:true, location:{hash:''},
    previewPower:undefined, visible:true, isUiVisible:()=>c.visible,
    captureSharedPowerPublicationPermit:()=>c.previewPower && publication ? {...capture(),operationKey:c.previewPower} : null,
    windowApi:{controllerEditorWidth:(...args)=>new Promise(resolve=>calls.push({args,resolve}))},
  };
  vm.runInNewContext(transformSync(source.slice(first,last)+'\nglobalThis.widen=widen;', {loader:'ts'}).code, c);
  void c.widen();
  assert.equal(calls.length,0,'simulation cannot widen before shared Ready');
  c.previewPower='3:2:5:1';
  void c.widen();
  assert.equal(calls.length,1);assert.equal(calls[0].args[3].wire.powerPublicationRevision,9);
  c.visible=false;await c.widen();
  c.previewPower='4:3:6:2';++publication;
  c.visible=true;await c.widen();
  assert.equal(calls.length,1,'new scope cannot race the old layout request or its cleanup');
  calls[0].resolve({ok:true});await settle();
  assert.deepEqual(calls[1].args,['simulation',false]);
  calls[1].resolve({ok:true});await settle();
  assert.equal(calls[2].args[3].wire.powerPublicationRevision,10);
  calls[2].resolve({ok:true});await settle();
  ++publication;await c.widen();assert.equal(calls.length,3,'metadata-only Ready does not reapply width');
  c.location.hash='#/?__ymccChild=1';void c.widen();
  assert.deepEqual(calls[3].args,['simulation',false]);
  c.alive=false;await c.widen();
  calls[3].resolve({ok:true});await settle();
  assert.equal(calls.length,4,'closed simulation cannot reacquire');
}

for(const admitted of [false,true]){
  const source = read('components/PerformanceSimulationWindow.vue');
  const first = source.indexOf('onMounted(async()=>{'), last = source.indexOf('const focusObserver', first);
  const bind = source.indexOf('const reconcileWidth=createSimulationEditorWidth('), bindEnd = source.indexOf('\n',source.indexOf('()=>windowApi.controllerEditorWidth(widthOwner,false));',bind));
  assert.ok(first >= 0 && last > first && bind >= 0 && bindEnd > bind);
  let mount, reads=0, calls=0;
  const c={isNativeRuntime:true,location:{hash:''},widthOwner:'performance',alive:true,mounted:false,sourceTicket:0,
    createSimulationEditorWidth,isUiVisible:()=>true,captureSharedPowerPublicationPermit:()=>admitted?{...capture(),operationKey:'performance-scope'}:null,
    window:{addEventListener(){}},document:{addEventListener(){},documentElement:{}},scaleObserver:{observe(){}},
    resize(){},pageCommand(){},key(){},visibility(){},workbenchFeedback:{show(){}},root:{},props:{},
    error:{},acceptSource(){},nextTick:async()=>{},focusFirstEditor(){},onMounted:fn=>{mount=fn;},
    session:{read:async()=>{++reads;}},windowApi:{controllerEditorWidth:()=>{++calls;return new Promise(()=>{});}}};
  vm.runInNewContext(transformSync(source.slice(bind,bindEnd)+'\n'+source.slice(first,last), {loader:'ts'}).code,c);
  const done=mount();
  assert.equal(calls,Number(admitted),'mount calls the width API only with shared Ready');
  assert.equal(reads,1,'initial source reading must not wait for optional layout');
  await done;
}

{
  const source=read('components/MonitorEditorWindow.vue');
  const first=source.indexOf('let alive=true,widthClosing=false;'), last=source.indexOf('async function close(',first);
  assert.ok(first>=0&&last>first);
  let listener, key, revision=20;
  const calls=[];
  const c={owner:'monitor',isNativeRuntime:true,location:{hash:''},createSimulationEditorWidth,
    captureSharedPowerPublicationPermit:()=>{
      if(!key)return null;
      const original=key, sent=revision;
      return {operationKey:key,wire:{powerScope:[4,3,6],powerPublicationRevision:sent},current:()=>key===original&&revision===sent};
    },
    onSharedPowerLifecycle:(fn,options)=>{
      assert(options.observeSuspendSerial&&options.observeNotificationSequence&&options.observePublicationRevision);
      listener=fn;return()=>{listener=undefined;};
    },
    windowApi:{controllerEditorWidth:(...args)=>new Promise(resolve=>calls.push({args,resolve}))}};
  vm.runInNewContext(transformSync(source.slice(first,last)+'\nglobalThis.watchWidth=watchWidth;globalThis.stopWidth=stopWidth;', {loader:'ts'}).code,c);
  c.location.hash='#/?__ymccChild=12';c.watchWidth();assert.equal(listener,undefined);
  c.location.hash='';c.watchWidth();assert.equal(calls.length,0,'no monitor width before Ready');
  key='ready-a';listener();assert.equal(calls[0].args[3].wire.powerPublicationRevision,20);
  key=undefined;listener();key='ready-b';++revision;listener();
  calls[0].resolve({ok:true});await settle();
  assert.deepEqual(calls[1].args,['monitor',false]);assert.equal(calls.length,2,'new scope waits for exact old cleanup');
  calls[1].resolve({ok:true});await settle();assert.equal(calls[2].args[3].wire.powerPublicationRevision,21);
  calls[2].resolve({ok:true});await settle();
  ++revision;listener();assert.equal(calls.length,3,'published monitor width survives metadata-only Ready');
  key=undefined;listener();assert.deepEqual(calls[3].args,['monitor',false]);
  calls[3].resolve({ok:true});await settle();
  key='ready-c';++revision;listener();
  let stopped=false;
  const stopping=c.stopWidth().then(()=>{stopped=true;});
  assert.equal(listener,undefined);
  await settle();assert.equal(stopped,false,'monitor close waits for pending width acquisition');
  calls[4].resolve({ok:true});await settle();assert.deepEqual(calls[5].args,['monitor',false]);
  assert.equal(stopped,false,'monitor close waits for the old native owner release');
  calls[5].resolve({ok:true});await stopping;assert.equal(calls.length,6,'closed editor does not reacquire');
}

for(const interrupted of [false,true]){
  const source=read('components/RadialEditorWindow.vue');
  const first=source.indexOf('let alive=true,recordingTransition=false'), last=source.indexOf('function canEdit()',first);
  const entry=source.indexOf('let recorderOrigin:'), end=source.indexOf('function ownsModal()',entry);
  assert.ok(first>=0&&last>first&&entry>=0&&end>entry);
  let listener,rev=20,epoch=1,releaseChild,finishTick;
  const calls=[];
  const recordOpen={value:false};
  const c={owner:'radial',recordOpen,closing:{value:false},ref:()=>({value:{
    releaseEditorWindowWidth:()=>new Promise(resolve=>{releaseChild=resolve;})}}),
    isNativeRuntime:true,location:{hash:''},createSimulationEditorWidth,HTMLElement:class {},
    canEdit:()=>!recordOpen.value,ownsModal:()=>!recordOpen.value,isControlAvailable:()=>true,gamepadTargetInCurrentLayer:()=>true,
    captureKeyFeedbackPopupActivation:()=>null,
    nextTick:()=>new Promise(resolve=>{finishTick=resolve;}),
    captureSharedPowerPublicationPermit:()=>{
      if(!rev)return null;
      const original=epoch,sent=rev;
      return {operationKey:String(original),wire:{powerScope:[original,0,0],powerPublicationRevision:sent},
        current:()=>epoch===original&&rev===sent};
    },
    onSharedPowerLifecycle:fn=>{listener=fn;return()=>{listener=undefined;};},
    windowApi:{controllerEditorWidth:(...args)=>new Promise(resolve=>calls.push({args,resolve}))}};
  vm.runInNewContext(transformSync(source.slice(first,last)+'\n'+source.slice(entry,end)+
    '\nObject.assign(globalThis,{watchWidth,recording,recordingClosed});', {loader:'ts'}).code,c);
  c.watchWidth();
  const opening=c.recording({currentTarget:new c.HTMLElement()});
  if(interrupted){rev=0;listener();++epoch;rev=22;listener();}
  calls[0].resolve({ok:true});await settle();
  assert.equal(recordOpen.value,false,'parent must retire the late width before mounting recorder');
  assert.deepEqual(calls[1].args,['radial',false]);
  calls[1].resolve({ok:true});await opening;
  assert.equal(recordOpen.value,!interrupted,'retired click cannot mount the recorder after wake');
  if(!interrupted){
    const closing=c.recordingClosed(false);
    ++epoch;++rev;listener();assert.equal(calls.length,2,'parent stays retired while recorder releases');
    releaseChild();await settle();listener();assert.equal(calls.length,2,'parent waits through the recorder unmount tick');
    finishTick();await settle();assert.equal(calls[2].args[3].wire.powerPublicationRevision,21);
    calls[2].resolve({ok:true});await closing;
  }else{
    assert.equal(calls[2].args[3].wire.powerPublicationRevision,22,'only layout can reconcile in the new scope');
    calls[2].resolve({ok:true});await settle();
  }
  rev=0;listener();assert.deepEqual(calls[3].args,['radial',false]);
  calls[3].resolve({ok:true});await settle();assert.equal(calls.length,4);
}

{
  const source=read('views/ControllerShortcutEditorView.vue');
  const start=source.indexOf('let editorDisposed = false;'), end=source.indexOf('defineExpose({ releaseEditorWindowWidth });',start);
  const powerStart=source.indexOf('if (isNativeRuntime) stopRecordingPower = onSharedPowerLifecycle(');
  const powerEnd=source.indexOf('  void nextTick(',powerStart);
  assert.ok(start>=0&&end>start&&powerStart>=0&&powerEnd>powerStart);
  let key='a',revision=30,listener,cancelled=0;
  const calls=[];
  const c={widthOwner:'shortcut',isNativeRuntime:true,window:{location:{hash:''}},closing:{value:false},status:{value:''},
    createSimulationEditorWidth,recordingPermit:true,recordingAdmitted:()=>!!key,cancelRecording:()=>{++cancelled;},
    captureSharedPowerPublicationPermit:()=>{
      if(!key)return null;
      const original=key,sent=revision;
      return {operationKey:key,wire:{powerScope:[4,3,6],powerPublicationRevision:sent},current:()=>key===original&&revision===sent};
    },
    onSharedPowerLifecycle:(fn,options)=>{listener=fn;assert(options.observeNotificationSequence&&options.observePublicationRevision);return()=>{};},
    windowApi:{controllerEditorWidth:(...args)=>new Promise(resolve=>calls.push({args,resolve}))}};
  vm.runInNewContext(transformSync(source.slice(start,end)+'\nlet stopRecordingPower;\n'+source.slice(powerStart,powerEnd)+
    '\nObject.assign(globalThis,{activate:()=>{editorWidthActive=true;return setEditorWindowWidth();},releaseEditorWindowWidth});', {loader:'ts'}).code,c);
  listener();assert.equal(calls.length,0,'an inactive editor cannot own width');
  void c.activate();calls[0].resolve({ok:true});await settle();
  ++revision;listener();assert.equal(calls.length,1,'metadata republish leaves established width alone');
  key=undefined;listener();assert.equal(cancelled,1,'existing recording cancellation still runs');
  assert.deepEqual(calls[1].args,['shortcut',false]);
  key='b';++revision;listener();assert.equal(calls.length,2,'wake cannot overtake release');
  calls[1].resolve({ok:true});await settle();assert.equal(calls[2].args[3].wire.powerPublicationRevision,32);
  let released=false;
  const handedOff=c.releaseEditorWindowWidth().then(()=>{released=true;});
  ++revision;listener();calls[2].resolve({ok:true});await settle();
  assert.equal(released,false,'parent handoff waits for late child width cleanup');
  assert.deepEqual(calls[3].args,['shortcut',false]);calls[3].resolve({ok:true});await handedOff;
  ++revision;listener();await c.activate();assert.equal(calls.length,4,'released recorder never reacquires before unmount');
}

{
  const source=read('components/BootModeWorkbench.vue');
  const start=source.indexOf('const widthOwner ='), end=source.indexOf('const focusable =',start);
  assert.ok(start>=0&&end>start);
  let key,revision=40,listener,subscriptions=0;
  const calls=[];
  const c={isNativeRuntime:true,window:{location:{hash:''}},props:{active:false},notice:{value:''},disposed:false,
    createSimulationEditorWidth,
    captureSharedPowerPublicationPermit:()=>{
      if(!key)return null;
      const original=key,sent=revision;
      return {operationKey:key,wire:{powerScope:[4,3,6],powerPublicationRevision:sent},current:()=>key===original&&revision===sent};
    },
    onSharedPowerLifecycle:(fn,options)=>{
      assert(options.observeSuspendSerial&&options.observeNotificationSequence&&options.observePublicationRevision&&options.onReadyRecheck);
      ++subscriptions;listener=fn;fn();return()=>{listener=undefined;};
    },
    windowApi:{controllerEditorWidth:(...args)=>new Promise(resolve=>calls.push({args,resolve}))}};
  vm.runInNewContext(transformSync(source.slice(start,end)+'\nObject.assign(globalThis,{syncWidth,widthOwner});', {loader:'ts'}).code,c);
  c.syncWidth();assert.equal(subscriptions,0);
  c.props.active=true;c.syncWidth();assert.equal(subscriptions,1);assert.equal(calls.length,0);
  key='ready-a';listener();assert.equal(calls[0].args[3].wire.powerPublicationRevision,40);
  calls[0].resolve({ok:true});await settle();
  ++revision;listener();assert.equal(calls.length,1,'metadata publication does not churn active workbench width');
  key=undefined;listener();assert.deepEqual(calls[1].args,[c.widthOwner,false]);
  key='ready-b';++revision;listener();assert.equal(calls.length,2,'wake waits for old width release');
  calls[1].resolve({ok:true});await settle();assert.equal(calls[2].args[3].wire.powerPublicationRevision,42);
  c.props.active=false;c.syncWidth();assert.equal(listener,undefined);
  calls[2].resolve({ok:true});await settle();assert.deepEqual(calls[3].args,[c.widthOwner,false]);
  calls[3].resolve({ok:true});await settle();assert.equal(calls.length,4,'closed workbench does not reacquire');
  c.disposed=true;c.props.active=true;c.syncWidth();assert.equal(subscriptions,1);
}

{
  const source=read('components/DesktopMouseProfile.vue');
  const start=source.indexOf('const reconcileWidth ='), end=source.indexOf('async function refresh(',start);
  assert.ok(start>=0&&end>start);
  let key='before-sleep',revision=50;
  const calls=[];
  const c={widthOwner:'mouse',ownsMainWindow:true,draft:{value:{}},scopeCurrent:()=>!!key,createSimulationEditorWidth,
    captureSharedPowerPublicationPermit:()=>{
      const original=key,sent=revision;
      return {operationKey:key,wire:{powerScope:[4,3,6],powerPublicationRevision:sent},current:()=>key===original&&revision===sent};
    },
    windowApi:{controllerEditorWidth:(...args)=>new Promise(resolve=>calls.push({args,resolve}))}};
  vm.runInNewContext(transformSync(source.slice(start,end)+'\nglobalThis.reconcileWidth=reconcileWidth;', {loader:'ts'}).code,c);
  void c.reconcileWidth();assert.equal(calls[0].args[3].wire.powerPublicationRevision,50);
  key=undefined;await c.reconcileWidth();assert.equal(calls.length,1,'denied power cannot admit even an existing draft');
  c.draft.value=undefined;await c.reconcileWidth();
  key='after-sleep';++revision;await c.reconcileWidth();assert.equal(calls.length,1,'wake cannot open an editor draft');
  c.draft.value={};await c.reconcileWidth();
  calls[0].resolve({ok:true});await settle();assert.deepEqual(calls[1].args,['mouse',false]);
  assert.equal(calls.length,2,'new draft waits for retirement of the late receipt');
  calls[1].resolve({ok:true});await settle();assert.equal(calls[2].args[3].wire.powerPublicationRevision,51);
  calls[2].resolve({ok:true});await settle();
  c.draft.value=undefined;void c.reconcileWidth();assert.deepEqual(calls[3].args,['mouse',false]);
  calls[3].resolve({ok:true});await settle();assert.equal(calls.length,4);
}

for (const filename of ['views/ControllerShortcutEditorView.vue', 'components/BootModeWorkbench.vue',
  'components/DesktopMouseProfile.vue', 'components/RadialEditorWindow.vue', 'components/GyroSimulationWindow.vue', 'components/PerformanceSimulationWindow.vue',
  'components/MonitorEditorWindow.vue']) {
  const { descriptor, errors } = parse(read(filename), { filename });
  assert.deepEqual(errors, []); compileScript(descriptor, { id: filename, inlineTemplate: true });
}
console.log('PASS: original permit, late and missing receipts, simulation, monitor, boot workbench and desktop mouse rollover, radial and shortcut recorder handoff, independent performance read, and seven Vue SFCs');
