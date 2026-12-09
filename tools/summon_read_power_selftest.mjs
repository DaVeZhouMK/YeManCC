import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
function slice(text, first, last) {
  const start = text.indexOf(first);
  const end = text.indexOf(last, start + first.length);
  assert(start >= 0 && end > start, first);
  return text.slice(start, end);
}
const bridge = slice(read('src/bridge/yeman.ts'), 'const DEFAULT_GAMEPAD_SETTINGS', 'export async function syncSummonShortcutRules')
  .replace('export async function', 'async function');
const engine = read('src/gamepad/engine.ts');
const state = slice(engine, 'let gamepadSettingsEventRevision', '// 快捷应用');
const listener = slice(engine, "  window.addEventListener('ipc:gamepad.settings'", '  // 手柄测试模式');
const owner = slice(engine, 'function watchGamepadSettings()', 'function watchGamepadWake');
const source = transformSync(`${bridge}\n${state}\n${listener}\n${owner}\n({watchGamepadSettings,summonGet,state:()=>gpSettings});`, {loader:'ts'}).code;
const flags = ['enabled','bDoubleMinimize','tdpShortcut','fpsShortcut','killGame','openKeyboard','returnDesktop','mouseToggle'];
const reply = enabled => ({...Object.fromEntries(flags.map(k => [k,enabled])), startDoubleF7:false, mouseBackend:'ymcc'});
const drain = async () => { await new Promise(resolve => setImmediate(resolve)); };
function fixture(native = true) {
  let power = null, onPower, onSettings;
  const calls = [];
  const api = runInNewContext(source, {
    isNativeRuntime: native,
    window: {addEventListener(name, fn) { assert.equal(name,'ipc:gamepad.settings'); onSettings = fn; }},
    NATIVE_DEFAULT_SHORTCUTS: flags.map(defaultKey => ({defaultKey})),
    getSharedPowerLifecycle: () => power,
    sharedPowerOperationKey: p => p?.key,
    captureSharedPowerPublicationPermit() {
      const old = power;
      return old && {wire:{powerPublicationRevision:old.revision}, current:() => power === old};
    },
    onSharedPowerLifecycle(fn) { onPower = fn; return () => { onPower = undefined; }; },
    invoke(name, args) {
      assert.equal(name,'summon.get');
      assert.equal(Object.keys(args).length,0);
      return new Promise((resolve,reject) => calls.push({resolve,reject}));
    },
  });
  return {...api, calls, change(p) { power = p; onPower?.(); }, event(detail) { onSettings({detail}); }};
}
const p1 = {key:'1:2:3:4', revision:5}, p2 = {key:'2:3:4:5', revision:6};
{
  const f = fixture();
  const stop = f.watchGamepadSettings();
  await assert.rejects(f.summonGet(), /读取已取消/);
  assert.equal(f.calls.length,0);
  f.change(p1);
  f.change(p1);
  assert.equal(f.calls.length,1);
  f.event(reply(false));
  f.calls[0].resolve(reply(true));
  await drain();
  assert.equal(f.state().enabled,false);
  stop();
  console.log('PASS unknown startup, duplicate Ready, and newer settings event');
}
{
  const f = fixture();
  f.event(reply(false));
  f.watchGamepadSettings();
  f.change(p1);
  f.change(null);
  f.change(p2);
  assert.equal(f.calls.length,2);
  f.calls[0].resolve(reply(true));
  await drain();
  assert.equal(f.state().enabled,false);
  f.calls[1].resolve(reply(true));
  await drain();
  assert.equal(f.state().enabled,true);
  console.log('PASS retired read is ignored and fresh Ready refetch is applied');
}
{
  const f = fixture();
  f.change(p1);
  f.event(reply(false));
  const stop = f.watchGamepadSettings();
  stop();
  f.calls[0].resolve(reply(true));
  await drain();
  f.change(p2);
  assert.equal(f.calls.length,1);
  assert.equal(f.state().enabled,false);
  console.log('PASS stopped owner cannot publish or refetch');
}
{
  const f = fixture();
  f.change(p1);
  const failed = f.summonGet();
  f.calls[0].reject(new Error('transport'));
  await assert.rejects(failed,/transport/);
  const broken = f.summonGet();
  f.calls[1].resolve({enabled:false});
  await assert.rejects(broken,/回执无效/);
  const old = f.summonGet();
  f.change(p2);
  f.calls[2].resolve(reply(false));
  await assert.rejects(old,/读取已取消/);
  console.log('PASS IPC failure, partial result, and obsolete result are not default settings');
}
{
  const f = fixture(false);
  const pending = f.summonGet();
  f.calls[0].reject(new Error('preview has no mock'));
  assert.equal((await pending).enabled,true);
  console.log('PASS browser preview fallback remains available');
}
