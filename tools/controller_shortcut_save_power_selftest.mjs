import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parse } from 'vue/compiler-sfc';
import ts from 'typescript';

const file = new URL('../src/views/ControllerShortcutEditorView.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(file, 'utf8'));
assert.deepEqual(errors, []);
const source = ts.createSourceFile('Editor.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true);
const apply = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'apply');
assert.ok(apply);
const js = ts.transpileModule(apply.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const ref = value => ({ value });
const documentAt = revision => ({ revision, buttonMapping: { rules: { shortcutRules: ['persisted'] } } });
const ok = { ok: true, value: documentAt(8) };
const conflict = { ok: false, reason: 'revision-conflict', value: documentAt(8) };

function fixture(initial = 1) {
  let power = initial;
  const writes = [], syncs = [], events = [];
  const c = {
    props: {}, newDraft: ref(null), pendingCombination: ref(null), busy: ref(false), recording: ref(false), validation: ref([]),
    snapshot: ref(documentAt(7)), rules: ref(['draft']), status: ref(''), dirty: ref(true), oemKeys: ref([]), gamepad: ref(null),
    isNativeRuntime: true, explicitFields: new Map(), cloneRules: structuredClone,
    captureSharedPowerPublicationPermit: () => {
      const origin = power;
      return origin === null ? null : { wire: { powerScope: [origin, 1, 2], powerPublicationRevision: 3 }, current: () => power === origin };
    },
    readControllerShortcutRules: value => value?.shortcutRules ?? [], virtualTargetShortcutError: () => '', currentVirtualTargetPolicy: () => null,
    preserveControllerShortcutRecords: (_base, _before, entries) => entries,
    mergeControllerShortcutDraft: (_base, draft) => ({ ok: true, rules: draft }), validateControllerShortcutRules: () => [], rulesToValidate: value => value,
    compareAndSwapInputSettings: (revision, patch, current, options) => new Promise(resolve => writes.push({revision, patch, current, options, resolve})),
    syncSummonShortcutRules: (_rules, permit) => new Promise(resolve => syncs.push({permit, resolve})),
    loadSettings: async () => ({}), hasModeShortcutOverride: () => false,
    nextTick: async () => {}, window: {dispatchEvent: event => events.push(event.type)}, CustomEvent: class { constructor(type) { this.type=type; } },
  };
  return { run: runInNewContext(js+'\napply;',c), c, writes, syncs, events, power(next) { power=next; } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
{
  const f=fixture(null);
  assert.equal(await f.run(),false);
  assert.equal(f.writes.length,0);
  assert.equal(f.c.dirty.value,true);
}
{
  const f=fixture(), pending=f.run();
  f.power(2);
  assert.equal(f.writes[0].current(),false);
  f.writes[0].resolve(conflict);
  assert.equal(await pending,false);
  assert.equal(f.writes.length,1);
  assert.equal(f.c.dirty.value,true);
}
{
  const f=fixture(), pending=f.run();
  f.power(2);
  f.writes[0].resolve(ok);
  assert.equal(await pending,false);
  assert.equal(f.writes.length,1);
  assert.equal(f.syncs.length,0);
  assert.equal(f.c.dirty.value,false);
  assert.equal(f.c.snapshot.value.revision,8);
  assert.deepEqual(f.events,['ipc:controller-shortcuts.updated']);
  assert.match(f.c.status.value,/规则已保存/);
}
{
  const f=fixture(), pending=f.run();
  f.writes[0].resolve(conflict);await flush();
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[1].revision,8);
  const permit=f.writes[0].options.powerPublication;
  assert.deepEqual(permit.wire,{powerScope:[1,1,2],powerPublicationRevision:3});
  assert.equal(f.writes[1].options.powerPublication,permit);
  f.writes[1].resolve(ok);await flush();
  assert.equal(f.syncs[0].permit,permit);
  f.syncs[0].resolve({});
  assert.equal(await pending,true);
  assert.equal(f.c.dirty.value,false);
}
{
  const f=fixture(), pending=f.run();
  f.writes[0].resolve(ok);await flush();
  f.power(2);
  f.syncs[0].resolve({});
  assert.equal(await pending,false);
  assert.equal(f.c.gamepad.value,null);
  assert.equal(f.c.dirty.value,false);
  assert.deepEqual(f.events,['ipc:controller-shortcuts.updated']);
}
const cardFile = new URL('../src/components/ControllerShortcutsCard.vue', import.meta.url);
const card = parse(readFileSync(cardFile, 'utf8')).descriptor.scriptSetup.content;
const cardSource = ts.createSourceFile('Card.ts', card, ts.ScriptTarget.Latest, true);
const cardCode = ts.transpileModule(['persistRules','toggleRule','retryNativeSync'].map(name => {
  const fn = cardSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(fn, name);
  return fn.getText(cardSource);
}).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function cardFixture(initial = 1) {
  const f = fixture(initial), c = f.c;
  const rule = {id:'rule',actionId:'window.summon',enabled:false};
  let loads = 0, cues = 0;
  Object.assign(c, {
    rules: ref([rule]), nativeSyncPending: ref(false), independentMode: ref(false), shortcutPresentation: 0, shortcutLoadRevision: 0,
    shortcutControlLive: () => true, isControllerShortcutActionVisible: () => true, captureKeyFeedbackAction: () => () => {++cues;},
    clampPage: () => {}, SYNC_EVENT: 'rules-updated', syncNativeSettings: c.syncSummonShortcutRules, load: async () => {++loads;},
  });
  const entry = runInNewContext(cardCode+'\n({toggleRule,retryNativeSync});',c);
  return {...f, start:()=>entry.toggleRule(rule,{}), retry:()=>entry.retryNativeSync({}), loads:()=>loads, cues:()=>cues};
}
const cardSaved = {ok:true,value:{revision:8,buttonMapping:{rules:{shortcutRules:[{id:'rule',enabled:true}]}}}};
{
  const f=cardFixture(null);
  await f.start();
  assert.equal(f.writes.length,0);
  assert.equal(f.c.rules.value[0].enabled,false);
}
{
  const f=cardFixture(), pending=f.start();
  assert.equal(f.c.rules.value[0].enabled,true);
  assert.deepEqual(f.writes[0].options.powerPublication.wire,{powerScope:[1,1,2],powerPublicationRevision:3});
  f.power(2);
  assert.equal(f.writes[0].current(),false);
  f.writes[0].resolve(conflict);await pending;
  assert.equal(f.writes.length,1);
  assert.equal(f.c.rules.value[0].enabled,false);
  assert.equal(f.loads(),0);
  assert.equal(f.cues(),0);
}
{
  const f=cardFixture(), pending=f.start();
  f.power(2);f.writes[0].resolve(cardSaved);await pending;
  assert.equal(f.c.rules.value[0].enabled,true);
  assert.equal(f.c.nativeSyncPending.value,true);
  assert.equal(f.syncs.length,0);
  assert.equal(f.cues(),0);
  assert.deepEqual(f.events,['rules-updated']);
}
{
  const f=cardFixture(), pending=f.start();
  f.writes[0].resolve(cardSaved);await flush();
  assert.equal(f.syncs[0].permit,f.writes[0].options.powerPublication);
  f.syncs[0].resolve({});await pending;
  assert.equal(f.cues(),1);
}
{
  const f=cardFixture(), pending=f.start(), previous=f.c.loadSettings;
  f.power(2);f.writes[0].resolve(cardSaved);await pending;
  let resolve;
  f.c.loadSettings=()=>new Promise(done=>{resolve=done;});
  const retry=f.retry();f.power(3);resolve(await previous());await retry;
  assert.equal(f.syncs.length,0);
  assert.equal(f.c.nativeSyncPending.value,true);
}
console.log('CONTROLLER_SHORTCUT_SAVE_POWER_OK cases=10 ports=memory');
