import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function extract(path, start, end) {
  const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const a = source.indexOf(start), b = end ? source.indexOf(end, a + 1) : source.length;
  assert(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const program = ts.transpileModule([
  extract('src/bridge/powerLifecycleState.ts', 'export function isSharedPowerLifecycleAdmitted', 'type Listener='),
  extract('src/bridge/pcieLinkSavings.ts', 'export function pcieWriteAdmission'),
  extract('src/App.vue', '  let pcieStartup', '  stopSharedPowerWatch = onSharedPowerLifecycle'),
  'globalThis.fixture = {ensureStartupPcie, allow: () => { pcieStartupAllowed = true; }};',
].join('\n').replaceAll('export ', ''), {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const ready = (n, extra) => ({phase:'ready', known:true, hardwareWritesAllowed:true, generation:n, suspendSerial:n, observedNotificationSequence:n, publicationRevision:n, ...extra});
const beforeWrite = {ok:false, stage:'power-admission-before-write'};
const applied = {ok:true, level:2, ac:2, dc:2};
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  let state = ready(1);
  const requests = [], warnings = [];
  const ctx = vm.createContext({resumeLifecycleActive:true, getSharedPowerLifecycle:() => state,
    console:{warn:(...args) => warnings.push(args)},
    invoke:(command, args) => new Promise((resolve, reject) => {
      assert.equal(command, 'power.pcieSavings');
      assert.equal(args.operation, 'ensure');
      requests.push({scope:Array.from(args.powerScope), revision:args.powerPublicationRevision, resolve, reject});
    })});
  vm.runInContext(program, ctx);
  return {requests, warnings, allow:ctx.fixture.allow, dispose:() => {ctx.resumeLifecycleActive = false;},
    publish(next = state) { state = next; ctx.fixture.ensureStartupPcie(next); }};
}

{
  const f = fixture();
  f.publish();
  assert.equal(f.requests.length, 0, 'isolation decision still gates startup');
  f.allow();
  f.publish();
  f.publish(ready(2));
  assert.deepEqual(f.requests.map(r => r.scope), [[1,1,1]], 'new Ready cannot overlap the old request');
  f.requests[0].resolve(beforeWrite);
  await flush();
  assert.deepEqual(f.requests.map(r => r.scope), [[1,1,1],[2,2,2]], 'old refusal resumes at already published Ready');
  f.requests[1].resolve(applied);
  await flush();
  f.publish(ready(3));
  assert.equal(f.requests.length, 2, 'a successful startup is terminal');
}
{
  const f = fixture();
  f.allow();
  f.publish();
  f.requests[0].resolve(beforeWrite);
  await flush();
  f.publish(ready(1));
  f.publish(ready(2, {scopeReadbackPending:true}));
  assert.equal(f.requests.length, 1, 'same key and pending readback cannot replay');
  f.publish(ready(2));
  assert.deepEqual(f.requests.map(r => r.scope), [[1,1,1],[2,2,2]], 'a later admitted publication resumes startup');
  f.dispose();
  f.requests[1].resolve(beforeWrite);
  await flush();
  f.publish(ready(3));
  assert.equal(f.requests.length, 2, 'retired renderer cannot restart');
}
for (const finish of [r => r.reject(new Error('lost response')), r => r.resolve({ok:false,stage:'write-dc'})]) {
  const f = fixture();
  f.allow();
  f.publish();
  f.publish(ready(2));
  finish(f.requests[0]);
  await flush();
  f.publish(ready(3));
  assert.equal(f.requests.length, 1, 'unknown outcome or write failure must not replay');
  assert.equal(f.warnings.length, 1);
}
{
  const f = fixture();
  f.allow();
  f.publish(ready(1, {publicationRevision:undefined}));
  assert.equal(f.requests.length, 0, 'a scope without a publication cannot write');
  f.publish(ready(1));
  f.publish(ready(1, {publicationRevision:2}));
  f.requests[0].resolve(beforeWrite);
  await flush();
  assert.deepEqual(f.requests.map(r => r.revision), [1,2], 'only a proven pre-write rejection can use the later publication');
  f.requests[1].resolve(applied);
  await flush();
}
console.log('PCIe startup power: 5 scenarios passed');

const viewProgram = ts.transpileModule([
  extract('src/bridge/powerLifecycleState.ts', 'export function isSharedPowerLifecycleAdmitted', 'type Listener='),
  extract('src/bridge/pcieLinkSavings.ts', 'export async function getPcieLinkSavings', 'export async function ensurePcieLinkSavings'),
  extract('src/components/PcieLinkSavingsSettings.vue', 'const options', '</script>'),
  extract('src/bridge/powerLifecycleState.ts', 'export async function confirmSharedPowerPublication('),
  'globalThis.view = { level, busy, message, select };',
].join('\n').replaceAll('export ', ''), {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;

function viewFixture(initial = null) {
  let state = initial, native = initial, mount, unmount, listener, accepts = 0;
  const requests = [];
  const ctx = vm.createContext({ref:value => ({value}), onMounted:fn => {mount = fn;},
    onBeforeUnmount:fn => {unmount = fn;}, getSharedPowerLifecycle:() => state,
    beginSharedPowerLifecycleReadback:() => () => {},
    onSharedPowerLifecycle(fn, options) {
      assert.equal(options.observeNotificationSequence, true);
      assert.equal(options.observeSuspendSerial, true);
      assert.equal(options.observePublicationRevision, true);
      listener = fn;
      if (state) fn(state);
      return () => {listener = undefined;};
    },
    invoke:(command, args) => {
      if (command === 'power.lifecycle') return Promise.resolve(native);
      assert.equal(command, 'power.pcieSavings');
      return new Promise((resolve, reject) => requests.push({args, resolve, reject}));
    }});
  vm.runInContext(viewProgram, ctx);
  mount();
  return {requests, ...ctx.view, unmount, get accepts() {return accepts;},
    publish(next) {state = native = next; listener?.(next);},
    advanceNative(next) {native = next;},
    hint(old) {listener?.(old);},
    select(value) {return ctx.view.select(value, () => ++accepts);},
    operations:() => requests.map(r => r.args.operation)};
}

{
  const f = viewFixture();
  assert.equal(f.busy.value, true);
  await f.select(2);
  assert.deepEqual(f.operations(), []);
  f.publish(ready(1));
  f.publish(ready(1, {scopeReadbackPending:true}));
  f.publish(ready(1));
  f.hint(ready(1, {notificationPending:true}));
  assert.deepEqual(f.operations(), ['get'], 'wait for the retired request even if the key returns');
  f.requests[0].resolve(applied);
  await flush();
  assert.equal(f.level.value, '', 'late read cannot restore the old view');
  assert.deepEqual(f.operations(), ['get','get']);
  f.requests[1].resolve({...applied,level:1,ac:1,dc:1});
  await flush();
  f.publish(ready(1, {publicationRevision:12}));
  assert.equal(f.level.value, 1);
  assert.equal(f.busy.value, false);
  assert.deepEqual(f.operations(), ['get','get'], 'metadata-only publication cannot cause a read');
}
{
  const f = viewFixture(ready(1));
  f.requests[0].resolve({...applied,level:1,ac:1,dc:1});
  await flush();
  const action = f.select(2);
  assert.deepEqual(Array.from(f.requests[1].args.powerScope), [1,1,1]);
  assert.equal(f.requests[1].args.powerPublicationRevision, 1);
  f.publish(ready(1, {observedNotificationSequence:2,notificationPending:true}));
  f.publish(ready(2));
  await f.select(0);
  assert.deepEqual(f.operations(), ['get','set']);
  f.requests[1].resolve({...applied,saved:true});
  await action;
  assert.equal(f.accepts, 0, 'retired write cannot confirm the dropdown');
  assert.equal(f.level.value, '');
  assert.deepEqual(f.operations(), ['get','set','get'], 're-read, never replay the manual write');
  f.requests[2].resolve(applied);
  await flush();
  const live = f.select(1);
  f.requests[3].resolve({...applied,level:1,ac:1,dc:1,saved:true});
  await live;
  assert.equal(f.accepts, 1);
  const retired = f.select(2);
  f.unmount();
  f.requests[4].reject(new Error('retired failure'));
  await retired;
  f.publish(ready(3));
  assert.equal(f.message.value, '');
  assert.equal(f.accepts, 1);
  assert.deepEqual(f.operations(), ['get','set','get','set','set']);
}
{
  const f = viewFixture(ready(1));
  f.requests[0].resolve({...applied,level:1,ac:1,dc:1});
  await flush();
  const action = f.select(2);
  f.publish(ready(1, {publicationRevision:2}));
  f.requests[1].resolve({...applied,saved:true});
  await action;
  assert.equal(f.accepts, 0, 'a same-scope new publication retires the old write acknowledgement');
  assert.equal(f.level.value, '');
  assert.deepEqual(f.operations(), ['get','set','get']);
  f.requests[2].resolve(applied);
  await flush();
  assert.equal(f.level.value, 2, 'current readback shows the actual committed value');
  assert.equal(f.accepts, 0, 'readback never accepts the retired gesture');
}
{
  const f = viewFixture(ready(1, {publicationRevision:undefined}));
  assert.deepEqual(f.operations(), [], 'an incomplete Ready cannot start a settings read');
  f.publish(ready(1));
  assert.deepEqual(Array.from(f.requests[0].args.powerScope), [1,1,1]);
  assert.equal(f.requests[0].args.powerPublicationRevision, 1);
  f.publish(ready(1, {publicationRevision:2}));
  f.requests[0].resolve(applied);
  await flush();
  assert.equal(f.level.value, '', 'an old read cannot update the current view during publication turnover');
  assert.deepEqual(f.operations(), ['get','get']);
  assert.deepEqual(Array.from(f.requests[1].args.powerScope), [1,1,1]);
  assert.equal(f.requests[1].args.powerPublicationRevision, 2);
  f.requests[1].resolve({...applied,level:1,ac:1,dc:1});
  await flush();
  assert.equal(f.level.value, 1);
  assert.equal(f.busy.value, false);
}
for (const operation of ['get', 'set']) {
  const f = viewFixture(ready(1));
  if (operation === 'set') {
    f.requests[0].resolve({...applied,level:1,ac:1,dc:1});
    await flush();
  }
  const action = operation === 'set' ? f.select(2) : undefined;
  const successor = ready(1, {publicationRevision:2});
  f.advanceNative(successor);
  f.requests.at(-1).resolve({...applied,saved:true});
  await action;
  await flush();
  assert.equal(f.level.value, '', `late ${operation} receipt must not update the view`);
  assert.equal(f.accepts, 0);
  assert.equal(f.busy.value, true);
  assert.deepEqual(f.operations(), operation === 'set' ? ['get','set'] : ['get']);
  f.publish(successor);
  assert.equal(f.requests.at(-1).args.operation, 'get');
  assert.equal(f.requests.at(-1).args.powerPublicationRevision, 2);
  f.requests.at(-1).resolve(applied);
  await flush();
  assert.equal(f.level.value, 2);
  assert.equal(f.accepts, 0);
  assert.equal(f.busy.value, false);
}
console.log('PCIe settings power: 6 race scenarios passed');
