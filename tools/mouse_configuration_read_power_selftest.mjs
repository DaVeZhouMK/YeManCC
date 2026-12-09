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
  for (const mode of ['current', 'revoked', 'no-permit', 'browser']) {
    let sent = 0, live = true;
    const read = runInNewContext(code, {
      isNativeRuntime: mode !== 'browser',
      captureSharedPowerPublicationPermit: () => mode === 'no-permit' ? null : {wire,current:()=>live},
      invoke: async (command, args) => {
        ++sent;
        assert.equal(command, `mouseMode.${method}.get`);
        assert.equal(JSON.stringify(args), JSON.stringify(mode === 'browser' ? {} : wire));
        if (mode === 'revoked') live = false;
        return reply;
      },
    });
    if (mode === 'no-permit' || mode === 'revoked') await assert.rejects(read(), /读取已取消/);
    else assert.equal(JSON.stringify(await read()), JSON.stringify(method === 'rules' ? {blacklist:[],whitelist:['example.exe']} : reply));
    assert.equal(sent, mode === 'no-permit' ? 0 : 1);
    console.log('PASS', method, mode);
  }
}
