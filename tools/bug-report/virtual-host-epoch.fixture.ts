import assert from 'node:assert/strict';
import { virtualOutputPresentation, type VirtualOutputRuntimeState } from '../../src/bridge/virtualOutputStatus';
import { virtualRule } from '../../src/bug-report/classify';
import { readPublicReport } from './read-issue.mjs';

const submitted = process.argv[2] === '--issue' ? await readPublicReport(Number(process.argv[3])) : undefined;
const rule = submitted?.rule ?? 'virtual.host-epoch-missing';
assert.equal(rule, 'virtual.host-epoch-missing', 'This fixture only admits the host-epoch issue rule.');

const active: VirtualOutputRuntimeState = { state: 'active', requestedPersona: 'elite', boundPersona: 'elite',
  hostAlive: true, prepared: true, neutralized: true, frameAccepted: true, sourceLive: true, sourceCurrent: true };
for (const hostEpoch of [undefined, 0, -1, NaN, Infinity, 1.5]) {
  const state = { ...active, hostEpoch };
  assert.equal(virtualRule(state), rule);
  assert.notEqual(virtualOutputPresentation(state, true, 'elite').tone, 'on', `invalid hostEpoch ${hostEpoch}`);
  assert.doesNotMatch(virtualOutputPresentation({ ...state, suppressionState: 'degraded' }, true, 'elite').text, /已开启/);
}
assert.equal(virtualOutputPresentation({ ...active, hostEpoch: 1 }, true, 'elite').tone, 'on');
assert.match(virtualOutputPresentation({ ...active, hostEpoch: 1, suppressionState: 'degraded' }, true, 'elite').text, /已开启/);
console.log(`PASS ${rule} ${submitted ? `from public issue #${process.argv[3]}` : '(local fixture)'}`);
