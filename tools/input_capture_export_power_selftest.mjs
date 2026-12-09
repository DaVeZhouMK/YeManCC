import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const { transformSync } = createRequire(import.meta.url)('esbuild');
const source = readFileSync(new URL('../src/bridge/inputDiagnosticsUi.ts', import.meta.url), 'utf8');
const start = source.indexOf('export async function exportInputDiagnosticLogs(');
const end = source.indexOf('function writeInputDiagnostic(', start);
assert(start >= 0 && end > start);
const code = transformSync(source.slice(start + 'export '.length, end) + '\nexportInputDiagnosticLogs;', { loader: 'ts' }).code;
const wire = { powerScope: [2, 3, 4], powerPublicationRevision: 9 };
const empty = { ok: false, reason: 'empty-or-missing' };

for (const name of ['no-permit', 'native-retired', 'unknown-receipt', 'read-failed', 'retired-at-desktop', 'current-fallback', 'committed-after-retirement']) {
  let current = true, requests = 0, desktopReads = 0, writes = 0;
  const permit = { wire, current: () => current };
  const run = runInNewContext(code, {
    captureSharedPowerPublicationPermit: () => name === 'no-permit' ? null : permit,
    app: { exportInputCaptureLog: async supplied => {
      ++requests;
      assert.equal(supplied, permit);
      if (name === 'unknown-receipt') throw Error('timeout');
      if (name === 'read-failed') return { ok: false, reason: 'capture-read-failed' };
      if (name === 'native-retired') return { ok: false, reason: 'power-transition' };
      if (name === 'committed-after-retirement') {
        current = false;
        return { ok: true, path: 'G:\\capture.jsonl' };
      }
      return empty;
    } },
    paths: { desktop: async () => {
      ++desktopReads;
      if (name === 'retired-at-desktop') current = false;
      return 'G:\\isolated';
    } },
    inputDiagnosticsBus: { exportSnapshot: () => ['sample'] },
    fs: { writeTextFileAtomic: async (path, content, _timeout, submitted) => {
      ++writes;
      assert.match(path, /input-diagnostics-\d+\.json$/);
      assert.deepEqual(JSON.parse(content), ['sample']);
      assert.deepEqual({ ...submitted }, { ...wire, requireExactPowerPublication: true });
    } },
  });
  if (name === 'current-fallback') assert.match(await run(), /input-diagnostics-\d+\.json$/);
  else if (name === 'committed-after-retirement') assert.equal(await run(), 'G:\\capture.jsonl');
  else await assert.rejects(run(), name === 'unknown-receipt' ? /timeout/ : name === 'read-failed' ? /未获确认/ : /唤醒后/);
  assert.equal(requests, name === 'no-permit' ? 0 : 1);
  assert.equal(desktopReads, ['current-fallback', 'retired-at-desktop'].includes(name) ? 1 : 0);
  assert.equal(writes, name === 'current-fallback' ? 1 : 0);
  console.log('PASS', name);
}
