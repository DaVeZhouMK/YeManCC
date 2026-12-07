import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO } from './adapter.mjs';
import { hasStartProtectionNegatives, publishStartProtectionReceipt, startProtectionTimeout } from './run.mjs';
import { startupStageBudget } from './startup-observer.mjs';

test('startup protection requires each named negative for the same configuration', () => {
  const rows = ['premature-fallback', 'no-settle', 'no-maximum', 'stale-completion', 'skip-verification-window', 'opposite-verified-terminal']
    .map(name => ({ name, configuration: 'Checked', expectedNegative: true, passed: true, exitCode: 1, failed: 1 }));
  assert.equal(hasStartProtectionNegatives(rows, 'Checked'), true);
  assert.equal(hasStartProtectionNegatives([...rows.slice(0, 5), rows[0]], 'Checked'), false);
  assert.equal(hasStartProtectionNegatives(rows, 'Release'), false);
  for (const invalid of [{ passed: 'false' }, { expectedNegative: 'true' }, { failed: '1' }, { failed: 0.5 }]) {
    assert.equal(hasStartProtectionNegatives([{ ...rows[0], ...invalid }, ...rows.slice(1)], 'Checked'), false);
  }
});

test('startup protection clips the original child timeout to its inherited deadline', () => {
  assert.equal(startProtectionTimeout(undefined, 1000), 150000);
  assert.equal(startProtectionTimeout('200000', 1000), 150000);
  assert.equal(startProtectionTimeout('1001', 1000), 1);
  assert.throws(() => startProtectionTimeout('bad', 1000), /PARENT_DEADLINE_INVALID/);
  const admitted = String(1000 + startProtectionTimeout('200000', 1000));
  assert.equal(startupStageBudget(45000, admitted, 1000), 45000);
  assert.equal(startupStageBudget(45000, admitted, 148000), 3000);
  assert.equal(startupStageBudget(10000, admitted, 150999), 1);
  assert.throws(() => startupStageBudget(10000, admitted, 151000), /PARENT_DEADLINE_EXHAUSTED/);
});

test('startup protection publishes only a timely, exclusive final receipt', t => {
  const workspace = path.resolve(REPO, '../../../Testing/YMCC/Workspace');
  assert.equal(fs.realpathSync.native(workspace), workspace);
  const root = fs.mkdtempSync(path.join(workspace, 'start-protection-receipt-'));
  const file = path.join(root, 'result.json');
  t.after(() => {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(root);
  });
  const receipt = { status: 'PASS', passed: true, scope: 'synthetic publication control' };
  assert.throws(() => publishStartProtectionReceipt(root, receipt, '1000', 1000), /PARENT_DEADLINE_EXHAUSTED/);
  assert.equal(fs.existsSync(file), false);
  publishStartProtectionReceipt(root, receipt, '1000', 999);
  const raw = fs.readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(raw), receipt);
  assert.throws(() => publishStartProtectionReceipt(root, { status: 'FAIL' }, '1000', 999), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
