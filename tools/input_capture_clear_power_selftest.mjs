import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const { transformSync } = createRequire(import.meta.url)('esbuild');
const source = readFileSync(new URL('../src/bridge/inputDiagnosticsUi.ts', import.meta.url), 'utf8');
const start = source.indexOf('export async function clearInputDiagnosticLogs(');
const end = source.indexOf('/**', start);
assert(start >= 0 && end > start);
const code = transformSync(source.slice(start + 'export '.length, end) + '\nclearInputDiagnosticLogs;', { loader: 'ts' }).code;

for (const name of ['no-permit', 'retired', 'partial', 'sharing-failure', 'unknown', 'committed-late', 'current']) {
  let requests = 0, clears = 0, syncs = 0, live = true;
  const permit = { current: () => live };
  const run = runInNewContext(code, {
    captureSharedPowerPublicationPermit: () => name === 'no-permit' ? null : permit,
    app: { clearInputCaptureLog: async supplied => {
      ++requests;
      assert.equal(supplied, permit);
      if (name === 'retired') return { ok: false, reason: 'power-transition' };
      if (name === 'partial') return { ok: false, reason: 'power-transition', files: [{ state: 'deleted' }] };
      if (name === 'sharing-failure') return { ok: false, files: [{ name: 'fixture', state: 'error', error: 'busy' }] };
      if (name === 'unknown') throw new Error('timeout');
      if (name === 'committed-late') live = false;
      return { ok: true };
    } },
    inputDiagnosticsBus: { clear: () => { ++clears; } },
    syncSnapshot: () => { ++syncs; },
  });
  if (name === 'current' || name === 'committed-late') assert.equal(await run(), name === 'current');
  else await assert.rejects(run(), { partial: /部分文件已删除/, 'sharing-failure': /fixture: busy/, unknown: /timeout/ }[name] ?? /唤醒后/);
  assert.equal(requests, name === 'no-permit' ? 0 : 1);
  assert.equal(clears, name === 'current' ? 1 : 0);
  assert.equal(syncs, clears);
  console.log('PASS', name);
}
