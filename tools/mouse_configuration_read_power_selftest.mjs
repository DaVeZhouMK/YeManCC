import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const profile = preset => ({version:1,preset,buttons:Array(16).fill(0),alternate:Array(16).fill(0),left:0,right:0,speed:100,deadzone:20,arrowRepeat:0});
const wire = {powerScope:[3,1,4],powerPublicationRevision:5};
for (const [file, action, method, reply] of [
  ['desktopMouseProfile', 'desktopMouseProfile', 'profile', {ok:true,profile:profile(0),presets:[profile(0),profile(1)],custom:[profile(2),profile(3)]}],
  ['mouseAutoRules', 'getMouseAutoRules', 'rules', {ok:true,blacklist:[],whitelist:['example.exe']}],
]) {
  const text = readFileSync(new URL(`../src/bridge/${file}.ts`, import.meta.url), 'utf8');
  const start = text.indexOf(file === 'desktopMouseProfile' ? 'function validProfile' : 'function decode');
  const end = text.indexOf('\nexport async function ', text.indexOf(`export async function ${action}(`));
  assert(start >= 0 && end > start);
  const code = transformSync(text.slice(start, end).replace('export async function', 'async function') + `\n${action};`, {loader:'ts'}).code;
  for (const mode of ['unbroadcast-sleep', 'current', 'revoked', 'no-permit', 'browser']) {
    let sent = 0, confirmed = 0, live = true;
    const read = runInNewContext(code, {
      isNativeRuntime: mode !== 'browser',
      captureSharedPowerPublicationPermit: () => mode === 'no-permit' ? null : {wire,current:()=>live},
      confirmSharedPowerPublication: async permit => {
        assert.equal(permit.wire, wire);
        ++confirmed;
        return mode !== 'unbroadcast-sleep';
      },
      invoke: async (command, args) => {
        ++sent;
        assert.equal(command, `mouseMode.${method}.get`);
        assert.equal(JSON.stringify(args), JSON.stringify(mode === 'browser' ? {} : wire));
        if (mode === 'revoked') live = false;
        return reply;
      },
    });
    if (mode === 'no-permit' || mode === 'revoked' || mode === 'unbroadcast-sleep') await assert.rejects(read(), /读取已取消/);
    else assert.equal(JSON.stringify(await read()), JSON.stringify(method === 'rules' ? {blacklist:[],whitelist:['example.exe']} : reply));
    assert.equal(sent, mode === 'no-permit' ? 0 : 1);
    assert.equal(confirmed, ['current', 'unbroadcast-sleep'].includes(mode) ? 1 : 0);
    console.log('PASS', method, mode);
  }
}

const profileState = { profile: profile(0), presets: [profile(0), profile(1)], custom: [profile(2), profile(3)] };
const rulesState = { blacklist: [], whitelist: [] };
for (const [file, method, action, args, state, conflict] of [
  ['desktopMouseProfile', 'profile', 'writeDesktopMouseProfile', [profile(1), profileState], profileState, 'desktop-mouse-profile-conflict'],
  ['mouseAutoRules', 'rules', 'setMouseAutoRuleList', ['blacklist', ['example.exe'], rulesState], rulesState, 'mouse-rules-conflict'],
]) {
  const text = readFileSync(new URL(`../src/bridge/${file}.ts`, import.meta.url), 'utf8');
  const { code } = transformSync(text, { loader: 'ts', format: 'cjs' });
  for (const mode of ['saved', 'conflict', 'sleep-after-save', 'sleep-after-conflict']) {
    const module = { exports: {} };
    const permit = { wire, current: () => true };
    const sleeps = mode.startsWith('sleep-');
    const conflicts = mode.endsWith('conflict');
    const signal = new AbortController().signal;
    let writes = 0, confirms = 0;
    const ports = {
      './ipc': {
        isNativeRuntime: true,
        invoke: async (command, payload, options) => {
          assert.equal(command, `mouseMode.${method}.set`);
          assert.equal(payload.powerScope, wire.powerScope);
          assert.equal(options.signal, signal);
          ++writes;
          return { ...state, ok: !conflicts, reason: conflicts ? conflict : undefined };
        },
      },
      './powerLifecycleState': {
        captureSharedPowerPublicationPermit: () => permit,
        confirmSharedPowerPublication: async (original, originalSignal) => {
          assert.equal(original, permit);
          assert.equal(originalSignal, signal);
          assert.equal(writes, 1);
          ++confirms;
          return !sleeps;
        },
      },
    };
    runInNewContext(code, { module, require: name => ports[name] });
    const receipt = module.exports[action](...args, signal);
    if (sleeps) await assert.rejects(receipt, /电源状态已变化/);
    else if (conflicts && method === 'profile') await assert.rejects(receipt, module.exports.DesktopMouseProfileConflict);
    else assert.equal((await receipt).ok, !conflicts);
    assert.equal(writes, 1);
    assert.equal(confirms, 1);
    console.log('PASS', method, mode);
  }
}
