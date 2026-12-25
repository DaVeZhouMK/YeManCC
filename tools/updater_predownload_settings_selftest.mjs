import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { parse } from 'vue/compiler-sfc';

const vue = readFileSync(new URL('../src/views/SettingsView.vue', import.meta.url), 'utf8');
const script = parse(vue).descriptor.scriptSetup.content;
const ast = ts.createSourceFile('SettingsView.ts', script, ts.ScriptTarget.Latest, true);
const source = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'onUpdatePredownloadChange');
assert.ok(source);
const handler = ts.transpile(source.getText(ast), { target: ts.ScriptTarget.ES2022 });

for (const mode of ['denied', 'valid', 'receipt-retired', 'error-retired', 'hidden', 'error-current']) {
  let publication = 1, calls = 0, accepted = 0, finish;
  const original = { current: () => publication === 1 };
  const errMsg = { value: '' };
  const context = {
    captureSharedPowerPublicationPermit: () => mode === 'denied' ? null : original,
    setUpdatePredownloadEnabled(enabled, permit) {
      assert.equal(enabled, true);
      assert.equal(permit, original);
      calls++;
      return new Promise((resolve, reject) => {
        finish = () => mode.startsWith('error') ? reject(Error('fixture error')) : resolve(true);
      });
    },
    settingsFeedbackEpoch: 0, errMsg,
  };
  const run = runInNewContext(handler + '\nonUpdatePredownloadChange;', context);
  const gesture = run(true, () => accepted++);
  if (mode.endsWith('-retired')) publication++;
  if (mode === 'hidden') context.settingsFeedbackEpoch++;
  finish?.();
  await gesture;
  assert.equal(calls, Number(mode !== 'denied'));
  assert.equal(accepted, Number(mode === 'valid'));
  assert.equal(errMsg.value, mode === 'error-current' ? 'fixture error' : '');
  console.log('PASS Settings predownload: ' + mode);
}

// Invoke the real click handlers, not a model of the Settings decision.
const actions = ast.statements.filter(n => ts.isFunctionDeclaration(n) &&
  ['onCheckUpdate','onInstallUpdate','showUpdateGameNotice'].includes(n.name?.text));
assert.equal(actions.length, 3);
const sourceActions = ts.transpile(actions.map(n => n.getText(ast)).join('\n'), {target:ts.ScriptTarget.ES2022});
for (const action of ['check','install']) for (const playing of [true,false]) {
  const sent = [], toast = {value:''};
  let expire, release;
  const start = kind => { sent.push(kind); return new Promise(resolve => { release = resolve; }); };
  const context = {
    appVersion:'1.0.0', updateGameToast:toast, gameToastTimer:undefined,
    clearTimeout(){}, setTimeout(fn){expire=fn;return 1;},
    updateActionFeedback:()=>()=>{}, updateGameNotice:kind=>{
      assert.deepEqual(sent,[kind]); // The action has already started. Nothing to confirm.
      return playing ? '游戏正在运行' : '';
    },
    checkFromUpdatePage:()=>start('check'), downloadAndInstall:()=>start('install'),
  };
  const click=runInNewContext(sourceActions+'\n'+(action==='check'?'onCheckUpdate':'onInstallUpdate'), context);
  const pending=click({currentTarget:{closest:()=>null}});
  assert.deepEqual(sent,[action]);assert.equal(Boolean(toast.value),playing);
  assert.equal(Boolean(expire),playing);expire?.();assert.equal(toast.value,'');
  release(true);await pending;
  console.log('PASS Settings nonblocking manual '+action+' playing='+playing);
}

