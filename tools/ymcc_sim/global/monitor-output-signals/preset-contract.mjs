import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import vm from'node:vm';import{createRequire}from'node:module';
import{root,hash}from'./common.mjs';
import {assertHudPresets} from '../../../fixtures/monitor_hud_presets.mjs';
export const PRESET_ORDER=[{value:'minimal',label:'精简'},{value:'simple',label:'简约'},{value:'standard',label:'标准'},{value:'detailed',label:'详细'}];
export const OLD_LABEL_ASSERT="assert.deepEqual(m.HUD_DATA_PRESETS.map(p=>p.label),['简约','精简','标准','详细'])";
export const NEW_LABEL_ASSERT="assert.deepEqual(m.HUD_DATA_PRESETS.map(p=>p.label),['精简','简约','标准','详细'])";
const snapshot = value => JSON.parse(JSON.stringify(value));
const bankData = bank => snapshot({
  dataPreset: bank.dataPreset, fields: bank.fields, dataPresetFields: bank.dataPresetFields,
});
const titles = {
  A: '恢复A模板默认配置：简约、单行横版监控、整体大小70%',
  B: '恢复B模板默认配置：精简、轻量胶囊、整体大小50%',
};

async function compileEditor(text) {
  const req = createRequire(path.join(root, 'package.json'));
  const {parse} = req('vue/compiler-sfc'), ts = req('typescript'), vue = req('vue');
  const {descriptor, errors} = parse(text);
  assert.deepEqual(errors, []);
  const buttons = [];
  function visit(node) {
    if (node.tag === 'button' && node.props.some(prop => prop.arg?.content === 'data-data-preset')) {
      buttons.push(node.loc.source);
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(descriptor.template.ast);
  assert.equal(buttons.length, 1, 'expected one preset button loop');
  const render = vue.compile(buttons[0]);
  const tree = ts.createSourceFile('editor.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  assert.equal(tree.parseDiagnostics.length, 0);
  const wanted = new Set(['fieldsPresentation', 'presetPower', 'retireFieldsPresentation', 'chooseDataPreset',
    'commitHudChoice', 'editingTemplate', 'resetPresetTitle', 'templateControlsDisabled', 'commitTemplate', 'resetTemplate']);
  const fragments = [];
  for (const node of tree.statements) {
    const names = ts.isVariableStatement(node) ? node.declarationList.declarations.map(d => d.name.getText(tree))
      : ts.isFunctionDeclaration(node) ? [node.name?.text] : [];
    if (names.some(name => wanted.delete(name))) fragments.push(node.getText(tree));
  }
  assert.deepEqual([...wanted], [], 'missing editor declarations');
  const expose = 'globalThis.editor = {chooseDataPreset, resetTemplate, retireFieldsPresentation, resetPresetTitle, templateControlsDisabled}';
  const {code} = await req('esbuild').transform([...fragments, expose].join('\n'), {loader:'ts',format:'iife'});
  return {render, vue, code, fragments, button:buttons[0]};
}

// The component owns admission, async commit and feedback. Keep settings and
// lifecycle ports in memory and use the production model for choice and reset.
function mount(m, editor, normalized) {
  const {reactive, ref, computed, nextTick} = editor.vue;
  const prefs = reactive(normalized), saved = [], cues = [];
  const ctx = {
    prefs, computed, nextTick, active:true, loading:ref(false), busy:ref(false), failed:ref(false),
    outputChoiceBusy:ref(false), templateSwitching:ref(false), status:ref(''), feedbackEpoch:0,
    readEpoch:0, hudChoiceWork:undefined, templateWork:undefined,
    HUD_DEFAULT_TEMPLATE_SCALES:m.HUD_DEFAULT_TEMPLATE_SCALES,
    monitorHudChoiceContext:m.monitorHudChoiceContext, matchesMonitorHudChoice:m.matchesMonitorHudChoice,
    resetMonitorHudTemplate:m.resetMonitorHudTemplate, monitorEditorContext:m.monitorEditorContext,
    MonitorUnderlayChanged:m.MonitorUnderlayChanged, normalizeMonitorOutput:m.normalizeMonitorOutput,
    captureKeyFeedbackControlChange:() => cue => cues.push(cue),
    isNativeRuntime:false, getSharedPowerLifecycle:() => undefined,
    captureEditorOwner:() => ({current:() => true}),
    liveEdits:{flush:async () => {}},
    async saveMonitorHudChoice(context, choice, current) {
      assert(current());
      const next = m.applyMonitorHudChoice(snapshot(prefs), context, choice);
      saved.push(snapshot(choice));
      return next;
    },
    async saveSelection(key, context, change) {
      assert.equal(key, 'resetTemplate');
      assert.equal(context, m.monitorEditorContext(prefs));
      const copy = snapshot(prefs);
      change.update(copy);
      assert(change.matches(copy));
      saved.push({key});
      return {saved:copy, changed:new Set([key])};
    },
    adoptSaved:value => Object.assign(prefs, value),
  };
  vm.runInNewContext(editor.code, ctx, {timeout:1000});
  function buttons() {
    const nodes = editor.render({HUD_DATA_PRESETS:m.HUD_DATA_PRESETS, prefs,
      templateControlsDisabled:ctx.editor.templateControlsDisabled.value,
      chooseDataPreset:ctx.editor.chooseDataPreset}, []).children;
    assert.deepEqual(nodes.map(n => n.props['data-data-preset']), PRESET_ORDER.map(p => p.value));
    assert.deepEqual(nodes.map(n => n.children[0].children), ['1','2','3','4']);
    assert.deepEqual(nodes.map(n => n.children[1].children), PRESET_ORDER.map(p => p.label));
    assert.deepEqual(nodes.map(n => n.props['aria-pressed']), PRESET_ORDER.map(p => p.value === prefs.ymcc.dataPreset));
    return nodes;
  }
  function selection() {
    const index = buttons().findIndex(n => n.props['aria-pressed']);
    assert(index >= 0);
    const reset = ctx.editor.resetPresetTitle.value;
    assert.equal(reset, titles[prefs.ymccTemplate]);
    return {index, id:prefs.ymcc.dataPreset, label:PRESET_ORDER[index].label, reset};
  }
  const click = i => buttons()[i].props.onClick({});
  async function choose(i) {
    const from = prefs.ymcc.dataPreset, value = PRESET_ORDER[i].value;
    const count = saved.length;
    assert.equal(await click(i), true, ctx.status.value);
    await nextTick();
    assert.deepEqual(saved.slice(count), [{key:'dataPreset', from, value}]);
    assert.equal(cues.at(-1), 'InnerTabs');
    assert.equal(cues.length, count + 1);
    assert.equal(selection().index, i);
  }
  return {prefs, saved, cues, click, choose, selection, editor:ctx.editor};
}

export async function verifyPresetContract(m, out) {
  assert.deepEqual(m.HUD_DATA_PRESETS.map(({value,label}) => ({value,label})), PRESET_ORDER, 'preset ID, label or order');
  assert.equal(m.HUD_DEFAULT_DATA_PRESET, 'simple', 'default preset ID');
  assertHudPresets(m);
  const counts = Object.fromEntries(PRESET_ORDER.map(({value}) =>
    [value, Object.values(m.hudDataPresetFields(value)).filter(Boolean).length]));
  assert.equal(counts.detailed, m.HUD_METRICS.filter(x => x.ready && x.id !== 'clock').length);
  const file = 'src/components/MonitorOutputSettings.vue';
  const text = fs.readFileSync(path.join(root,file),'utf8');
  const editor = await compileEditor(text);
  const open = normalized => mount(m,editor,normalized);
  const a = open(m.normalizeMonitorOutput({ymccTemplate:'A'}));
  assert.equal(a.selection().index, 1);
  const steps = [];
  for (let i=0; i<PRESET_ORDER.length; i++) {
    await a.choose(i);
    const selected = a.selection();
    assert.deepEqual(snapshot(a.prefs.ymcc.fields), m.hudDataPresetFields(selected.id));
    steps.push({...selected, fieldCount:counts[selected.id]});
  }
  assert.equal(a.click(3), undefined);
  assert.equal(a.saved.length,4, 'same selection must not save again');
  const retired = a.click(0);
  a.editor.retireFieldsPresentation();
  assert.equal(await retired,false);
  assert.equal(a.saved.length,4);
  assert.equal(a.cues.length,4);
  assert.equal(a.selection().index,3);

  const explicit = [];
  for (const [template,preset] of [['A','standard'],['B','detailed']]) {
    const saved = m.normalizeMonitorOutput({ymccTemplate:template, ymcc:{dataPreset:preset,fields:m.hudDataPresetFields(preset)}});
    const loaded = open(m.normalizeMonitorOutput(snapshot(saved)));
    assert.equal(loaded.prefs.ymccTemplate,template);
    assert.equal(loaded.selection().id,preset);
    explicit.push({template,preset,...loaded.selection()});
  }
  const freshB = open(m.normalizeMonitorOutput());
  assert.equal(freshB.prefs.ymccTemplate,'B');
  assert.equal(freshB.selection().index,0);
  assert.equal(freshB.saved.length,0);

  const bankA = open(m.normalizeMonitorOutput({ymccTemplate:'A'}));
  const initialB = bankData(bankA.prefs.ymccTemplates.B);
  bankA.prefs.ymcc.fields.fps = false;
  await bankA.choose(2);
  await bankA.choose(1);
  assert.equal(bankA.prefs.ymcc.fields.fps,false);
  const savedA = m.normalizeMonitorOutput(snapshot(bankA.prefs)), expectedA = bankData(savedA.ymcc);
  assert.deepEqual(bankData(savedA.ymccTemplates.B),initialB);
  const bankB = open(m.switchMonitorHudTemplate(savedA,'B',10001));
  assert.deepEqual(bankData(bankB.prefs.ymcc),initialB);
  assert.equal(bankB.selection().index,0);
  bankB.prefs.ymcc.fields.cpuPower = false;
  await bankB.choose(1);
  await bankB.choose(0);
  assert.equal(bankB.prefs.ymcc.fields.cpuPower,false);
  const savedB = m.normalizeMonitorOutput(snapshot(bankB.prefs)), expectedB = bankData(savedB.ymcc);
  assert.deepEqual(bankData(savedB.ymccTemplates.A),expectedA);
  const restoredA = open(m.switchMonitorHudTemplate(savedB,'A',10002));
  const restoredB = open(m.switchMonitorHudTemplate(m.normalizeMonitorOutput(snapshot(restoredA.prefs)),'B',10003));
  const roundTripA = bankData(restoredA.prefs.ymcc), roundTripB = bankData(restoredB.prefs.ymcc);
  assert.deepEqual(roundTripA,expectedA);
  assert.deepEqual(roundTripB,expectedB);
  assert.equal(restoredA.selection().index,1);
  assert.equal(restoredB.selection().index,0);

  for (const [current,bank,other,expected] of [[restoredA,'A','B',expectedB],[restoredB,'B','A',expectedA]]) {
    await current.editor.resetTemplate({});
    assert.deepEqual(current.saved,[{key:'resetTemplate'}]);
    assert.deepEqual(current.cues,['DefaultOk']);
    assert.deepEqual(bankData(current.prefs.ymccTemplates[other]),expected);
    const defaults = m.normalizeMonitorOutput({ymccTemplate:bank}).ymcc;
    assert.deepEqual(bankData(current.prefs.ymcc),bankData(defaults));
    assert.equal(current.prefs.ymcc.layout,bank === 'A' ? 'singleRow' : 'capsule');
    assert.equal(current.prefs.ymcc.scale,bank === 'A' ? .7 : .5);
  }
  const templateContract = {
    explicitA:{template:'A',initialIndex:1,initialLabel:'简约',initialReset:titles.A,originalChooseSaves:a.saved.length},
    freshB:{template:'B',preset:'minimal',...freshB.selection()},savedExplicit:explicit,
    bankIsolation:{A:expectedA,B:expectedB,roundTripA,roundTripB,onlyPresetMemoryCompared:true},
    resetBanks:['A','B'], retiredBeforeSave:true,
  };
  const doc = 'docs/monitor-simple-default-preset-20261014.md';
  const report = {
    schema:'ymcc.monitor-preset-metadata.v1',status:'PASS',reviewed:PRESET_ORDER,
    defaultPreset:'simple',defaultPresetTemplate:'A',counts,templateContract,
    actualConsumer:{path:file,sourceSha256:hash(text),fragments:editor.fragments,button:editor.button,
      steps,initialIndex:1,initialLabel:'简约',fullComponentMounted:false},
    docs:{path:doc,sha256:hash(fs.readFileSync(path.join(root,doc))),meaning:'Historical selection, not the current field list'},
    originalAssertion:OLD_LABEL_ASSERT,migratedAssertion:NEW_LABEL_ASSERT,
    scope:'Compiled Vue preset buttons, component commit handlers and model with memory settings and feedback. No browser or native I/O.',
  };
  fs.writeFileSync(path.join(out,'preset-contract.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return report;
}
