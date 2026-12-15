import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('yeman.ts', source, ts.ScriptTarget.Latest, true);
const names = ['captureTaskBatchPower', 'rtssOutputPower', 'rtssOverlayCurrent', 'rtssOverlayOptions', 'rtssPowerPublication',
  'requireRtssOutputCurrent', 'toggleRtss', 'setOverlayLayout'];
const definitions = names.map(name => {
  const matches = parsed.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(matches.length, 1, name);
  return matches[0].getText(parsed).replace(/^export /, '');
});
let publication = 7, observed = 7, lifecycleReads = 0, probes = 0, confirms = 0;
const scope = [2, 1, 3];
const ready = revision => ({known: true, generation: 2, suspendSerial: 1, observedNotificationSequence: 3, publicationRevision: revision});
class MissingRtss extends Error {}
const context = {
  getSharedPowerLifecycle: () => { ++lifecycleReads; return ready(publication); },
  sharedPowerWriteScope: snapshot => snapshot ? scope : null,
  sharedPowerOperationKey: snapshot => snapshot ? 'ready:2:1:3' : undefined,
  isSharedPowerLifecycleAdmitted: snapshot => snapshot.known,
  beginSharedPowerLifecycleReadback: () => () => {},
  invoke: async command => { assert.equal(command, 'power.lifecycle'); ++confirms; return ready(observed); },
  rtssOutputOptions: () => ({}),
  rtssConfigWriteQueue: Promise.resolve(),
  resolveRtssDir: async () => { ++probes; throw new MissingRtss(); },
  RtssNotInstalledError: MissingRtss,
  rtssRunning: async () => false,
};
const js = ts.transpile(definitions.join('\n') + '\n({rtssOutputPower,rtssOverlayCurrent,rtssOverlayOptions,toggleRtss,setOverlayLayout});');
const api = runInNewContext(js, context);
const owner = Object.assign(async () => true, {startupPower: {wire: {powerScope: scope, powerPublicationRevision: 7}, current: () => publication === 7}});
const power = api.rtssOutputPower(owner);
assert.equal(lifecycleReads, 0, 'startup permit must not recapture the live publication');
const wire = api.rtssOverlayOptions(api.rtssOverlayCurrent(power, owner));
assert.equal(wire.powerScope, scope);
assert.equal(wire.powerPublicationRevision, 7);
await power.confirm();
observed = 8;
await assert.rejects(power.confirm(), /RTSS_OVERLAY_POWER_EXPIRED/);
assert.equal(confirms, 2);

let release;
context.rtssConfigWriteQueue = new Promise(resolve => { release = resolve; });
const queued = api.setOverlayLayout('off', undefined, owner);
publication = 8;
release();
await assert.rejects(queued, /RTSS_OVERLAY_POWER_EXPIRED/);
await assert.rejects(api.toggleRtss(true, owner), /RTSS_OVERLAY_POWER_EXPIRED/);
assert.equal(probes, 0, 'a retired request must not reach RTSS discovery');
assert.equal(api.rtssOutputPower().publicationRevision, 8, 'ordinary operation uses its own fresh permit');
assert.equal((await api.setOverlayLayout('off')).mode, 'absent');
assert.equal(probes, 1);
console.log('PASS: RTSS startup wire, readback, queued-layout revocation, stale start, and ordinary path');
