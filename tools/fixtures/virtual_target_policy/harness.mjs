import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript'),vue=require('vue');
const clean=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
export function dependency(file,id){
  if(!id.startsWith('.')&&!id.startsWith('@/'))return null;
  const resolved=path.posix.normalize(id.startsWith('@/')?'src/'+id.slice(2):path.posix.join(path.posix.dirname(file),id));
  assert(!resolved.startsWith('../')&&!path.isAbsolute(resolved)&&!/[\\:]/.test(resolved),'Invalid test import '+id);
  return /\.(json|mjs)$/.test(resolved)?resolved:resolved+'.ts';
}
export function environment(repo,overrides={}) {
  const cache=new Map(),listeners=new Map(),nativeListeners=new Map(),posts=[];
  const window={chrome:{webview:{postMessage:m=>posts.push(m),addEventListener:(n,f)=>nativeListeners.set(n,f)}},addEventListener:(n,f)=>{if(!listeners.has(n))listeners.set(n,new Set());listeners.get(n).add(f);},removeEventListener:(n,f)=>listeners.get(n)?.delete(f),dispatchEvent:e=>{for(const f of listeners.get(e.type)||[])f(e);}};
  class CustomEvent {constructor(type,options){this.type=type;this.detail=options?.detail;}}
  const document=Object.assign(new EventTarget(),{hidden:false,visibilityState:'visible'});
  const globals={console,structuredClone,queueMicrotask,setTimeout,clearTimeout,window,document,CustomEvent,AbortController,AbortSignal,performance};
  const source=p=>overrides[p]??fs.readFileSync(path.join(repo,p),'utf8');
  function load(file){file=file.replaceAll('\\','/');if(cache.has(file))return cache.get(file).exports;const module={exports:{}};cache.set(file,module);const text=file==='src/bug-report/client.ts'
    ? source(file).replace(/import\.meta\.env\?\.(?:VITE_YMCC_BUG_RELAY|DEV)\b/g,'undefined')
    : source(file),js=ts.transpileModule(text,{fileName:file.replace(/\.mjs$/,".js"),compilerOptions:{esModuleInterop:true,target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText;
    const scope={...globals,module,exports:module.exports,require:id=>{if(id==='vue')return vue;const resolved=dependency(file,id);if(!resolved)throw Error('Unexpected test import '+id);return resolved.endsWith('.json')?JSON.parse(source(resolved)):load(resolved);}};vm.createContext(scope);vm.runInContext(js,scope,{filename:file,timeout:1000});return module.exports;
  }
  const ipc=load('src/bridge/ipc.ts'),policy=load('src/bridge/virtualTargetPolicy.ts'),state=load('src/bridge/virtualTargetPolicyState.ts');
  const emit=data=>nativeListeners.get('message')({data:{event:'gamepad.state',data}});
  return {load,source,globals,policy,state,ipc,emit,posts,listenerCount:()=>[...listeners.values()].reduce((n,s)=>n+s.size,0)};
}
export function actualFunctions(env,file,names,scope,exports=names){
  const full=env.source(file),script=file.endsWith('.vue')?full.slice(full.indexOf('<script setup lang="ts">')+24,full.indexOf('</script>')):full;
  const ast=ts.createSourceFile(file,script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);const fragments=names.map(name=>{const all=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert.equal(all.length,1,name);return all[0].getText(ast).replace(/^export\s+/,'');});
  const text=fragments.join('\n')+'\nglobalThis.actual = {'+exports.join(',')+'};';const js=ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.None}}).outputText;
  const context={...env.globals,...vue,...env.policy,...env.state,...scope};vm.createContext(context);vm.runInContext(js,context,{filename:file+'.extracted.js',timeout:1000});return context.actual;
}
export async function suite(repo,overrides={},options={}) {
  const cases=options.cases?new Set(options.cases):null;
  const names=[...fs.readFileSync(new URL(import.meta.url),'utf8').matchAll(/await test\('([^']+)'/g)].map(m=>m[1]);
  if(cases){assert.equal(cases.size,options.cases.length,'Duplicate original case');for(const name of cases)assert(names.includes(name),'Unknown original case '+name);}
  const repeated=options.expectedRepeatedNotifications??0,observations={};
  let checks=0;const results=[];const eq=(a,b,m)=>{++checks;assert.deepEqual(clean(a),clean(b),m);},ok=(v,m)=>{++checks;assert(v,m);};
  const blocked={steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'},allowed={steamDeckSelfOutputBlocked:false,reason:''};
  const test=async(name,run)=>{if(cases&&!cases.has(name))return;const before=checks;try{await run();results.push({name,checks:checks-before,failures:0});}catch(e){if(e.code!=='ERR_ASSERTION')throw e;results.push({name,checks:checks-before,failures:1,message:e.message});}};
  const make=()=>environment(repo,overrides),snapshot=(persona='steamdeck')=>({revision:4,outputTarget:{persona,buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true,virtualPadLink:true},ownership:{},buttonMapping:{rules:{}}});
  await test('native-policy-only-no-model-inference',async()=>{const e=make();for(const raw of [null,{},[],{machineFamily:'SteamDeck'},{virtualTargetPolicy:null},{virtualTargetPolicy:{steamDeckSelfOutputBlocked:'true'}},{virtualTargetPolicy:{steamDeckSelfOutputBlocked:1}}])eq(e.policy.readVirtualTargetPolicy(raw),null);eq(e.state.currentVirtualTargetPolicy(),null);e.emit({virtualTargetPolicy:blocked});eq(e.state.currentVirtualTargetPolicy(),blocked);e.emit({virtualTargetPolicy:allowed});eq(e.state.currentVirtualTargetPolicy(),allowed);e.emit({});eq(e.state.currentVirtualTargetPolicy(),null);eq(e.posts.length,0);});
  await test('all-personas-and-disabled-escape',async()=>{const e=make();for(const p of [null,allowed,blocked])for(const persona of ['disabled','steamdeck','dualsense','dualsense-edge','xbox360','elite','dualshock4'])for(const enabled of [false,true])eq(!!e.policy.virtualTargetSelectionError(persona,p,enabled),p===blocked&&persona==='steamdeck'&&enabled);const options=['disabled','steamdeck','dualsense-edge','elite'].map(value=>({value,label:value})),before=clean(options);const filtered=e.policy.virtualTargetOptions(options,blocked);eq(options,before);eq(filtered.map(o=>o.disabled===true),[false,true,false,false]);ok(filtered[1].label.includes('不可用'));eq(e.policy.virtualTargetOptions(options,null),options);eq(e.policy.virtualTargetOptions(options,allowed),options);});
  await test('cached-replay-and-live-subscription',async()=>{
    const e=make();e.emit({virtualTargetPolicy:blocked});
    const baseline=e.listenerCount(),scope=vue.effectScope(),counts={policyWatch:0,computedEvaluations:0,computedWatch:0};let state,options;
    const sample=()=>({...counts}),delta=before=>Object.fromEntries(Object.keys(counts).map(k=>[k,counts[k]-before[k]]));
    scope.run(()=>{
      state=e.state.useVirtualTargetPolicy();
      vue.watch(state,()=>{++counts.policyWatch;},{flush:'sync'});
      options=vue.computed(()=>{++counts.computedEvaluations;return e.policy.virtualTargetOptions([{value:'steamdeck',label:'SteamDeck'},{value:'elite',label:'Elite'}],state.value);});
      vue.watch(options,()=>{++counts.computedWatch;},{flush:'sync'});
    });
    try{
      eq(state.value,blocked);eq(options.value[0].disabled,true);
      let before=sample();await Promise.resolve();
      observations.cachedReplay=delta(before);eq(delta(before),{policyWatch:repeated?1:0,computedEvaluations:repeated?1:0,computedWatch:repeated?1:0},'Cached replay only notifies if policy changes');
      before=sample();
      for(let packet=0;packet<1000;++packet)e.emit({packet,virtualGamepad:{state:packet%2?'active':'disabled'},virtualTargetPolicy:{...blocked,ignored:packet}});
      observations.unchangedPackets={packets:1000,...delta(before)};
      eq(delta(before),{policyWatch:repeated,computedEvaluations:repeated,computedWatch:repeated},'1000 unchanged policies must not notify Vue');eq(state.value,blocked);
      const change=(raw,expected,label)=>{const before=sample();e.emit(raw);eq(state.value,expected,label);eq(delta(before),{policyWatch:1,computedEvaluations:1,computedWatch:1},label+' notifies synchronously');};
      const reasonChanged={...blocked,reason:'changed-native-reason'};
      change({virtualTargetPolicy:reasonChanged},reasonChanged,'Reason-only policy change');
      const flagChanged={...reasonChanged,steamDeckSelfOutputBlocked:false};
      change({virtualTargetPolicy:flagChanged},flagChanged,'Block flag-only policy change');eq(options.value[0].disabled===true,false);
      change({virtualTargetPolicy:blocked},blocked,'Live prohibition');eq(options.value[0].disabled,true);ok(!!e.policy.virtualTargetSelectionError('steamdeck',e.state.currentVirtualTargetPolicy()));
      change({virtualTargetPolicy:allowed},allowed,'Live allowed policy');await Promise.resolve();eq(state.value,allowed);
      e.emit({});eq(state.value,null);
      before=sample();for(const raw of [{},{virtualTargetPolicy:null},{virtualTargetPolicy:{steamDeckSelfOutputBlocked:'true'}},null])e.emit(raw);
      observations.unchangedMissingPolicy=delta(before);eq(delta(before),{policyWatch:0,computedEvaluations:0,computedWatch:0},'Missing/invalid policies remain null');
      change({virtualTargetPolicy:{steamDeckSelfOutputBlocked:false}},allowed,'Null to normalized allowed policy');
      before=sample();e.emit({virtualTargetPolicy:{steamDeckSelfOutputBlocked:false,reason:42}});
      eq(delta(before),{policyWatch:repeated?1:0,computedEvaluations:repeated?1:0,computedWatch:repeated?1:0},'Equivalent normalized reason');
      change({virtualTargetPolicy:{steamDeckSelfOutputBlocked:1}},null,'Invalid policy clears known policy');
      scope.stop();eq(e.listenerCount(),baseline);
      before=sample();e.emit({virtualTargetPolicy:blocked});await Promise.resolve();
      eq(state.value,null,'Stopped scope stays stopped');eq(delta(before),{policyWatch:0,computedEvaluations:0,computedWatch:0});eq(e.state.currentVirtualTargetPolicy(),blocked,'Admission read remains fresh after subscription stops');eq(e.posts.length,0);
    }finally{scope.stop();}
    const live=make();live.emit({virtualTargetPolicy:blocked});const liveBaseline=live.listenerCount(),liveScope=vue.effectScope();let liveState;
    liveScope.run(()=>{liveState=live.state.useVirtualTargetPolicy();});
    try{live.emit({virtualTargetPolicy:allowed});await Promise.resolve();eq(liveState.value,allowed,'Live packet supersedes queued cached replay');}finally{liveScope.stop();}
    eq(live.listenerCount(),liveBaseline);
    const stoppedScope=vue.effectScope();let stopped;
    stoppedScope.run(()=>{stopped=live.state.useVirtualTargetPolicy();});stoppedScope.stop();stoppedScope.stop();
    live.emit({virtualTargetPolicy:blocked});await Promise.resolve();eq(stopped.value,allowed,'Stop before queued replay prevents revival');eq(live.listenerCount(),liveBaseline);eq(live.posts.length,0);
  });
  await test('blocked-runtime-after-current-selection', () => {
    const { virtualOutputPresentation: present } = make().load('src/bridge/virtualOutputStatus.ts');
    for (const state of ['disabled', 'active', 'starting']) {
      const runtime = { state, reason: blocked.reason, requestedPersona: 'steamdeck', switchPending: true, steamRunning: false };
      const blockedView = present(runtime, true, 'steamdeck');
      eq(blockedView.tone, 'warning');
      ok(blockedView.text.includes('不可用'));
      eq(present(runtime, true, 'steamdeck', true).text, '虚拟手柄-正在切换');
      eq(present(runtime, true, 'elite').text, '虚拟手柄-正在切换');
      eq(present(runtime, false, 'steamdeck').tone, 'off');
    }
    eq(present(null, true, 'steamdeck').tone, 'pending');
    eq(present(null, false, 'disabled').tone, 'off');
  });
  function button(e, initial = 'steamdeck', beforeCas = () => {}) {
    const initialInput = snapshot(initial);
    let savedInput = initialInput;
    const editor = () => ({ ownerEpoch: 1, target: { generation: 1 }, input: savedInput });
    const refs = {
      snapshot: vue.ref(initialInput), inputEditor: vue.ref(editor()), gameLocked: vue.ref(false),
      targetBusy: vue.ref(false), externalPriorityBusy: vue.ref(false), externalControllerPriority: vue.ref(false),
      frontendIsolationBusy: vue.ref(false), frontendIsolationEnabled: vue.ref(true), profileRemovalBusy: vue.ref(false),
      targetEnabled: vue.ref(true), gyroEnabled: vue.ref(true), persona: vue.ref(initial), shortcutRuntime: vue.ref(null),
    };
    const effects = { cas: [], close: 0, invoke: [], commits: [] };
    const { isControllerPersona, migrateControllerPersona } = e.load('src/bridge/controllerPersona.ts');
    const scope = vue.effectScope();
    const virtualTargetPolicy = scope.run(e.state.useVirtualTargetPolicy);
    const control = new (class FixtureButton {})();
    const context = {
      ...refs, performance, isControllerPersona, migrateControllerPersona, virtualTargetPolicy,
      setupSnapshot: vue.ref({}), startProtectionLocked: vue.ref(false), targetProtectionNotice: vue.ref(''),
      startProtectionView: { read: () => ({ requestId: 0 }) }, VIRTUAL_START_MAX_WAIT_MS: 30000,
      targetSaveEpoch: 0, targetOperationEpoch: 0, targetOperationDeadline: null, targetOperationPersona: null,
      targetOperationInitialRequestId: 0, refreshTargetWait: () => {},
      captureSharedPowerPublicationPermit: () => ({ current: () => true, wire: {} }), isNativeRuntime: true, confirmSharedPowerPublication: async ({current}) => current(),
      controllerActive: true, controllerPage: vue.ref('controller'), editorOpen: vue.ref(false),
      profileRemoval: vue.ref(false), HTMLButtonElement: control.constructor, controllerRoot: vue.ref({ contains: node => node === control }),
      isControlAvailable: () => true, gamepadTargetInCurrentLayer: () => true,
      displayPersona: refs.persona, displayTargetEnabled: refs.targetEnabled, personaPresentation: 0,
      captureKeyFeedbackPopupActivation: () => null,
      loadTarget: async () => {}, readGameInputEditor: async () => editor(),
      closeJoyxoffIfRunning: async () => { ++effects.close; return true; },
      invoke: async (name, args) => { effects.invoke.push({ name, args }); return { ok: true }; },
    };
    const { gyroMotionForEnable } = e.load('src/bridge/gyroPresetModel.ts');
    const { saveGameInputEditor } = actualFunctions(e, 'src/bridge/gameInputEditor.ts', [
      'currentEditor', 'saveGameInputEditor',
    ], {
      gyroMotionForEnable,
      getSettingsGeneration: () => 1,
      compareAndSwapInputSettings: async (revision, patch, isCurrent, { powerPublication }) => {
        effects.cas.push(clean({ revision, patch }));
        await beforeCas();
        if (!powerPublication.current() || !isCurrent()) return { ok: false, reason: 'cancelled', value: savedInput };
        savedInput = {
          ...savedInput, revision: savedInput.revision + 1, gameOverride: patch.gameOverride,
          outputTarget: { ...savedInput.outputTarget, ...patch.outputTarget },
        };
        effects.commits.push(savedInput);
        return { ok: true, value: savedInput };
      },
    }, ['saveGameInputEditor']);
    context.saveGameInputEditor = saveGameInputEditor;
    const api = actualFunctions(e, 'src/views/ButtonMappingView.vue', [
      'applyInputSnapshot', 'publishInputEditor', 'controllerTargetSelectionError', 'targetRequestCurrent',
      'finishTargetWait', 'saveTarget', 'onPersona',
    ], context);
    return { api, refs, effects, control, dispose: () => scope.stop() };
  }
  await test('button-mapping-real-selection-and-hydration', async () => {
    for (const native of [null, allowed, blocked]) {
      const e = make();
      if (native) e.emit({ virtualTargetPolicy: native });
      const b = button(e);
      try {
        b.api.applyInputSnapshot(snapshot());
        eq(b.refs.persona.value, 'steamdeck');
        eq(b.effects.cas.length, 0);
        b.api.onPersona('steamdeck', { currentTarget: b.control });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        eq(b.effects.close, native === blocked ? 0 : 1);
        eq(b.effects.cas.length, native === blocked ? 0 : 1);
      } finally { b.dispose(); }
    }
    for (const [stored, displayed] of [['dualsense', 'dualsense-edge'], ['xbox360', 'elite']]) {
      const b = button(make());
      try {
        b.api.applyInputSnapshot(snapshot(stored));
        eq(b.refs.persona.value, displayed);
        eq(b.effects.cas.length, 0);
      } finally { b.dispose(); }
    }
    for (const requested of ['dualsense-edge', 'elite', 'disabled']) {
      const e = make();
      e.emit({ virtualTargetPolicy: blocked });
      const b = button(e);
      try {
        await b.api.saveTarget(requested !== 'disabled', requested);
        eq(b.effects.commits.length, 1);
        eq(b.effects.commits[0].outputTarget.persona, requested);
        eq(b.effects.cas[0].patch.gameOverride, null);
        eq(b.refs.persona.value, requested);
      } finally { b.dispose(); }
    }
  });
  await test('button-queued-policy-change-cancels', async () => {
    const e = make();
    e.emit({ virtualTargetPolicy: allowed });
    const b = button(e, 'disabled', async () => { e.emit({ virtualTargetPolicy: blocked }); });
    try {
      await b.api.saveTarget(true, 'steamdeck');
      eq(b.effects.cas.length, 1);
      eq(b.effects.commits.length, 0);
      eq(b.refs.persona.value, 'disabled');
      eq(b.refs.targetBusy.value, false);
    } finally { b.dispose(); }
  });
  await test('startup-preserved-through-boot-mode-selection', () => {
    const e = make();
    e.emit({ virtualTargetPolicy: blocked });
    const { resolveBootMode, startupBootMode } = e.load('src/bridge/bootModeModel.ts');
    const { normalizeInputStartupPreferences } = e.load('src/bridge/inputStartupPolicy.ts');
    const { gyroMotionParamsForPreset, isGyroPresetKey } = e.load('src/bridge/gyroPresetModel.ts');
    const { syncStartupInput } = actualFunctions(e, 'src/bridge/bootModes.ts', ['bootGyroMotion', 'syncStartupInput'], {
      resolveBootMode, startupBootMode, normalizeInputStartupPreferences, gyroMotionParamsForPreset, isGyroPresetKey,
      object: value => value && typeof value === 'object' && !Array.isArray(value) ? value : {},
    }, ['syncStartupInput']);
    const document = {
      global: { performance: {}, input: { persona: 'steamdeck' }, gyro: { motion: { enabled: true, activePreset: 'fps' } } },
      scenes: {
        xbox: { overrides: { input: { persona: 'elite' } } },
        steam: { overrides: { input: { persona: 'dualsense-edge' } } },
        'xbox-steam': { overrides: { input: { persona: 'disabled' } } },
      },
    };
    const settings = { input: snapshot('elite'), startupDesired: { futureField: true } };
    const initialization = clean(e.posts);
    eq(initialization, [{cmd:'power.lifecycle',args:{},id:0}]);
    const liveInput = clean(settings.input);
    for (const [selected, enabled, persona, preset] of [
      ['global', true, 'steamdeck', 'fps'], ['xbox', true, 'elite', 'fps'],
      ['steam', true, 'dualsense-edge', 'fps'], ['xbox-steam', true, 'disabled', 'off'],
      ['xbox-steam', false, 'steamdeck', 'fps'],
    ]) {
      const selectedDocument = { ...document, boot: selected, bootEnabled: enabled };
      const before = clean(selectedDocument);
      syncStartupInput(settings, selectedDocument);
      eq(settings.startupDesired, { futureField: true, virtualGamepadPersona: persona, gyroPreset: preset });
      eq(settings.input, liveInput);
      eq(selectedDocument, before);
    }
    ok(e.policy.virtualTargetSelectionError(settings.startupDesired.virtualGamepadPersona, e.state.currentVirtualTargetPolicy()));
    eq(e.posts, initialization);
  });
  // The dedicated profile panel no longer owns controller settings. The live
  // selector and queued write checks above exercise the global input editor.
  await test('game-panel-profile-ownership', () => {
    const source = make().source('src/components/GameCustomProfilePanel.vue');
    const script = source.slice(source.indexOf('<script setup lang="ts">') + 24, source.indexOf('</script>'));
    const ast = ts.createSourceFile('GameCustomProfilePanel.ts', script, ts.ScriptTarget.Latest, true);
    const functions = new Set(ast.statements.filter(ts.isFunctionDeclaration).map(node => node.name?.text));
    ok(functions.has('addProfile') && functions.has('confirmRemoval'));
    for (const name of ['selectPadPersona', 'selectSteamDeckPad', 'saveInputPatch']) eq(functions.has(name), false);
    ok(!/\b(?:padPersona|outputTarget|saveGameInputEditor|compareAndSwapInputSettings)\b/.test(source));
  });
  await test('shortcut-old-rule-preserved-new-rule-denied', () => {
    const e = make();
    const rule = (preset = 'steamdeck', enabled = true) => ({ id: 'a', actionId: 'input.virtualGamepadToggle', enabled, params: { preset } });
    const old = [rule()], copy = clean(old);
    eq(e.policy.virtualTargetShortcutError(old, old, blocked), '');
    eq(old, copy);
    ok(e.policy.virtualTargetShortcutError([], old, blocked));
    ok(e.policy.virtualTargetShortcutError([rule('steamdeck', false)], old, blocked));
    eq(e.policy.virtualTargetShortcutError([], [rule('elite')], blocked), '');
    eq(e.policy.virtualTargetShortcutError([], old, null), '');

    const catalog = e.load('src/bridge/controllerShortcutRules.ts');
    const activeRule = vue.ref(rule());
    const status = vue.ref('');
    const updates = [];
    e.emit({ virtualTargetPolicy: blocked });
    const api = actualFunctions(e, 'src/views/ControllerShortcutEditorView.vue', ['needsExplicitRepair','updateParameter', 'chooseAction'], {
      props:{presetDraft:false},newDraft:vue.ref(null),explicitFields:new Map(),
      storedShortcutRecords:vue.ref(new Map([['a',copy[0]]])),
      activeRule, status, creating: vue.ref(false),
      actionById: catalog.actionById,
      defaultParameters: catalog.defaultParameters,
      isControllerShortcutActionVisible: catalog.isControllerShortcutActionVisible,
      actionParameters: vue.computed(() => catalog.actionById(activeRule.value.actionId)?.parameters ?? []),
      updateRule: patch => { updates.push(patch); activeRule.value = { ...activeRule.value, ...patch }; },
    });
    eq(api.updateParameter('preset', 'steamdeck'), false);
    eq(activeRule.value.params.preset, 'steamdeck');
    eq(updates.length, 0);
    eq(api.updateParameter('preset', 'elite'), true);
    eq(activeRule.value.params.preset, 'elite');
    eq(api.updateParameter('preset', 'steamdeck'), false);
    ok(status.value.includes('真实 Steam Deck'));
    eq(activeRule.value.params.preset, 'elite');
    api.chooseAction('input.virtualGamepadToggle');
    eq(activeRule.value.params.preset, 'elite');
    api.chooseAction('input.gyroPower');
    api.chooseAction('input.virtualGamepadToggle');
    eq(activeRule.value.params.preset, 'dualsense-edge');
  });
  function globalFixture(e,initial='disabled',flip=()=>{}){
    const global=e.load('src/bridge/deckyGlobalActions.ts'),schedule={},input=snapshot(initial);let reads=global.globalMirrorRead(schedule,input),saves=[],closes=0;const context={gameIdentity:'',generation:1,controlAdmission:{global:reads.source},checkpoint:()=>{}};
    const actions=global.createGlobalMirrorActions({targetPolicy:e.state.currentVirtualTargetPolicy,allowed:()=>true,game:()=>null,locked:()=>false,side:()=> 'ac',read:async()=>reads,power:async()=>({generation:1,phase:'ready',hardwareWritesAllowed:true}),acquire:()=>()=>{},cas:async(revision,patch,isCurrent)=>{await flip();if(isCurrent&&!isCurrent())return {ok:false,value:input};saves.push(patch);return {ok:true,value:{...input,outputTarget:{...input.outputTarget,...patch.outputTarget}}};},closeJoyxoff:async()=>{++closes;return true;},clearShortcut:async()=>{}});
    return {global,input,reads,actions,context,saves,get closes(){return closes;}};
  }
  await test('decky-global-choices-and-actual-guard',async()=>{for(const p of [null,allowed,blocked]){const e=make();if(p)e.emit({virtualTargetPolicy:p});const f=globalFixture(e);eq(f.reads.fields.padPersona.choices.find(o=>o.data==='steamdeck').disabled===true,p===blocked);const before=clean(f.input);let denied=false;try{await f.actions.execute({field:'padPersona',value:'steamdeck'},f.context);}catch(x){denied=true;ok(x.message.includes('真实 Steam Deck'));}eq(denied,p===blocked);eq(f.closes,p===blocked?0:1);eq(f.saves.length,p===blocked?0:1);eq(f.input,before);}const e=make();e.emit({virtualTargetPolicy:blocked});for(const persona of ['dualsense-edge','elite','disabled']){const f=globalFixture(e);await f.actions.execute({field:'padPersona',value:persona},f.context);eq(f.saves.length,1);}const f=globalFixture(e,'steamdeck');await f.actions.execute({field:'gyroEnabled',value:'off'},f.context);eq(f.saves.length,1);});
  await test('decky-global-queued-policy-change',async()=>{const e=make();e.emit({virtualTargetPolicy:allowed});const f=globalFixture(e,'disabled',async()=>e.emit({virtualTargetPolicy:blocked}));let denied=false;try{await f.actions.execute({field:'padPersona',value:'steamdeck'},f.context);}catch{denied=true;}ok(denied);eq(f.saves.length,0);});
  await test('decky-game-input-routes-to-global-owner', async () => {
    const e = make();
    const game = e.load('src/bridge/deckyGameActions.ts');
    const entry = { enabled: true, padPersona: 'steamdeck', gyroOverride: 'off', gyroPreset: 'fps', ac: { tdp: 19 } };
    const before = clean(entry);
    const schedule = { profiles: { ac: { performance: {} }, dc: { performance: {} } } };
    const performanceEntry = game.makeGameMirrorEntry(entry, schedule, 'A');
    eq(performanceEntry.ac, before.ac);
    for (const field of ['padPersona', 'gyroOverride', 'gyroPreset', 'inputOverrides']) eq(Object.hasOwn(performanceEntry, field), false);
    eq(entry, before);

    const calls = [];
    const actions = game.createGameMirrorActions({
      targetPolicy: () => { calls.push('policy'); return e.state.currentVirtualTargetPolicy(); },
      save: async () => { calls.push('save'); },
      closeJoyxoff: async () => { calls.push('close'); },
    });
    for (const policy of [allowed, blocked]) {
      e.emit({ virtualTargetPolicy: policy });
      for (const [field, value] of [['padPersona', 'steamdeck'], ['padPersona', 'elite'], ['gyroEnabled', 'on'], ['gyroPreset', 'fps']]) {
        ++checks;
        await assert.rejects(actions.execute('game.setField', { field, value }, {}), { message: 'GAME_MIRROR_INPUT_GLOBAL' });
      }
    }
    eq(calls, []);
  });
  return {scenarios:results.length,checks,failures:results.reduce((n,r)=>n+r.failures,0),results,observations,selectedCases:cases?[...cases]:null,unselectedScenarios:names.length-results.length};
}
