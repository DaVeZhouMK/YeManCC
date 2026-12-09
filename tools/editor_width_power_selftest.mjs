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

for (const filename of ['views/ControllerShortcutEditorView.vue', 'components/BootModeWorkbench.vue',
  'components/DesktopMouseProfile.vue', 'components/RadialEditorWindow.vue']) {
  const { descriptor, errors } = parse(read(filename), { filename });
  assert.deepEqual(errors, []); compileScript(descriptor, { id: filename, inlineTemplate: true });
}
console.log('PASS: editor width original permit, late and missing receipts, exact release, and four Vue SFCs');
