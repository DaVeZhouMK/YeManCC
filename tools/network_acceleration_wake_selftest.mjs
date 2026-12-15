import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = process.argv[2] ?? new URL('../src/bridge/networkAccelerationWake.ts', import.meta.url);
const script = stripTypeScriptTypes(fs.readFileSync(source, 'utf8'));
const { createNetworkAccelerationWakeRecovery: create } = await import(
  `data:text/javascript;base64,${Buffer.from(script).toString('base64')}`);

function fixture(instantiate = create) {
  const timers = new Map(), requests = [], readbacks = [], confirmations = [];
  let id = 0;
  const scheduler = instantiate((generation, suspendSerial, notificationSequence) => new Promise((resolve, reject) => {
    requests.push({ generation, suspendSerial, notificationSequence, resolve, reject });
  }), {
    setTimeout(fn, ms) { assert.equal(ms, 5000); timers.set(++id, fn); return id; },
    clearTimeout(id) { assert(timers.delete(id)); },
  }, () => readbacks.push('public-power'), accept => {
    const record = { accept, stopped: false };
    confirmations.push(record);
    return () => { record.stopped = true; };
  });
  function fire() {
    assert.equal(timers.size, 1);
    const [id, fn] = timers.entries().next().value;
    timers.delete(id); fn();
  }
  const schedule = (generation, suspendSerial = 0, notificationSequence = 0) =>
    scheduler.schedule(generation, suspendSerial, notificationSequence);
  return { scheduler, schedule, requests, timers, fire, readbacks, confirmations };
}
const defer = (generation, suspendSerial = 0, notificationSequence = 0) =>
  ({ generation, suspendSerial, notificationSequence, ok: false, reason: 'power-deferred-before-launch', submitted: false });
const accepted = (generation, suspendSerial = 0, notificationSequence = 0) =>
  ({ generation, suspendSerial, notificationSequence, ok: true, reason: 'launch-request-accepted', submitted: true });

{
  const { schedule, requests, timers, fire, confirmations } = fixture();
  schedule(10, 3, 7); fire();
  const advanced = { ...defer(10, 3, 7), reason: 'publication-advanced-before-launch' };
  requests[0].resolve(advanced); await Promise.resolve();
  assert.equal(confirmations.length, 1, 'a superseded publication needs one fresh shared Ready read');
  schedule(10, 3, 7);
  assert.equal(timers.size, 0, 'cached Ready cannot grant this retry');
  confirmations[0].accept(10, 3, 7); fire();
  assert(confirmations[0].stopped);
  requests[1].resolve(advanced); await Promise.resolve();
  assert.equal(confirmations.length, 1);
  assert.equal(timers.size, 0, 'another publication race cannot refund the bounded attempt');
}

{
  const { schedule, requests, timers, fire, confirmations } = fixture();
  schedule(10, 3, 7); fire();
  requests[0].resolve(defer(10, 3, 7)); await Promise.resolve();
  schedule(10, 3, 7);
  assert.equal(timers.size, 0, 'an unconfirmed cached Ready must not spend the only prelaunch continuation');
  assert.equal(confirmations.length, 1, 'one current shared read follows a Native power deferral');
  confirmations[0].accept(10, 3, 6);
  assert.equal(timers.size, 0, 'a stale read cannot release the continuation');
  confirmations[0].accept(10, 3, 7);
  assert(confirmations[0].stopped, 'matching confirmation releases its shared demand');
  fire();
  assert.deepEqual(requests.map(r => [r.generation, r.suspendSerial, r.notificationSequence]), [[10, 3, 7], [10, 3, 7]]);
  requests[1].resolve(defer(10, 3, 7)); await Promise.resolve();
  assert.equal(confirmations.length, 1);
  assert.equal(timers.size, 0, 'two attempts still exhaust the original cycle budget');
}

{
  const { scheduler, schedule, requests, timers, fire } = fixture();
  schedule(10, 3, 7);
  scheduler.cancel(9, 3, 7);
  scheduler.cancel(10, 2, 7);
  scheduler.cancel(10, 3, 6);
  assert.equal(timers.size, 1, 'older scoped denials must leave the current Ready timer armed');
  fire();
  assert.deepEqual(requests.map(r => r.notificationSequence), [7]);
}

{
  const { scheduler, schedule, requests, timers, fire } = fixture();
  schedule(10, 3, 7);
  scheduler.cancel(10, 3, 8);
  assert.equal(timers.size, 0);
  schedule(10, 3, 7);
  assert.equal(timers.size, 0, 'Ready older than the latest denial must not rearm the wake check');
  schedule(10, 3, 8);
  fire();
  assert.deepEqual(requests.map(r => r.notificationSequence), [8]);
}

for (const retire of ['new-suspend', 'unmount']) {
  const { scheduler, schedule, requests, timers, fire, confirmations } = fixture();
  schedule(10, 3, 7); fire();
  requests[0].resolve(defer(10, 3, 7)); await Promise.resolve();
  if (retire === 'new-suspend') scheduler.cancel(10, 4);
  else scheduler.dispose();
  assert(confirmations[0].stopped, 'retired wake releases its shared read immediately');
  confirmations[0].accept(10, 3, 7);
  assert.equal(timers.size, 0, 'a retired confirmation cannot schedule work');
  schedule(10, 4, 8);
  if (retire === 'new-suspend') {
    fire();
    assert.deepEqual(requests.map(r => r.suspendSerial), [3, 4]);
    requests[1].resolve(accepted(10, 4, 8)); await Promise.resolve();
  } else assert.equal(requests.length, 1);
  assert.equal(timers.size, 0);
}

for (const confirmationArrived of [false, true]) {
  for (const nextReply of [accepted(10, 3, 7), defer(10, 3, 7)]) {
    const { scheduler, schedule, requests, timers, fire, confirmations } = fixture();
    schedule(10, 3, 7); fire();
    requests[0].resolve(defer(10, 3, 7)); await Promise.resolve();
    if (confirmationArrived) confirmations[0].accept(10, 3, 7);
    scheduler.cancel(10, 3, 7);
    assert(confirmations[0].stopped, 'same-scope denial retires the prior Ready confirmation');
    confirmations[0].accept(10, 3, 7);
    schedule(10, 3, 7);
    assert.equal(timers.size, 0, 'the prior confirmation cannot authorize work after denial');
    assert.equal(confirmations.length, 2);
    confirmations[1].accept(10, 3, 7); fire();
    requests[1].resolve(nextReply); await Promise.resolve();
    assert.equal(requests.length, 2);
    assert.equal(timers.size, 0);
    if (!nextReply.ok) {
      scheduler.cancel(10, 3, 7);
      schedule(10, 3, 8);
      assert.equal(confirmations.length, 2, 'same-scope revocation cannot renew the confirmation budget');
      assert.equal(timers.size, 0, 'same-scope revocation cannot refund a wake attempt');
    }
  }
}
for (const readyFirst of [false, true]) {
  const { scheduler, schedule, requests, timers, fire, confirmations } = fixture();
  schedule(10); fire();
  scheduler.cancel();
  if (readyFirst) schedule(10);
  assert.equal(timers.size, 0);
  requests[0].resolve(defer(10));
  await Promise.resolve();
  assert.equal(timers.size, 0, 'the reopened cached gate still needs a shared confirmation');
  confirmations[0].accept(10, 0, 0);
  assert.equal(timers.size, readyFirst ? 1 : 0);
  if (!readyFirst) schedule(10);
  schedule(10); fire();
  assert.deepEqual(requests.map(r => r.generation), [10, 10]);
  requests[1].resolve(defer(10));
  await Promise.resolve();
  scheduler.cancel(); schedule(10);
  assert.equal(timers.size, 0);
}
for (const reply of [accepted(10), defer(9), { ...defer(10), submitted: true },
  { ...defer(10), reason: 'launch-request-failed' },
  { ...defer(10), reason: 'power-changed-after-launch', submitted: true },
  { ...defer(10), reason: 'startup-migration-required' },
  { ...defer(9), reason: 'startup-state-unavailable' },
  { ...defer(10), reason: 'process-state-unavailable', submitted: true }, undefined]) {
  const { scheduler, schedule, requests, timers, fire } = fixture();
  schedule(10); fire(); scheduler.cancel(); schedule(10);
  requests[0].resolve(reply); await Promise.resolve();
  assert.equal(timers.size, 0);
}
{
  const { scheduler, schedule, requests, timers, fire, readbacks, confirmations } = fixture();
  schedule(10, 3, 7); fire();
  scheduler.cancel(10, 3);
  schedule(10, 3, 8);
  requests[0].resolve({ ...defer(10, 3, 7), reason: 'launch-request-failed', submitted: true });
  await Promise.resolve();
  scheduler.observe(10, 3, 9);
  assert.equal(timers.size, 0, 'Run failed after submission; late Ready cannot replay it');
  assert.equal(requests.length, 1);
  assert.equal(readbacks.length + confirmations.length, 0);
}
for (const reason of ['startup-state-unavailable', 'process-state-unavailable']) {
  for (const crossedDenial of [false, true]) {
    const { scheduler, schedule, requests, timers, fire, confirmations } = fixture();
    schedule(10, 2); fire();
    if (crossedDenial) scheduler.cancel(10, 2, 0);
    const unavailable = { ...defer(10, 2), reason };
    requests[0].resolve(unavailable); await Promise.resolve();
    if (crossedDenial) {
      assert.equal(timers.size, 0, 'unavailable state cannot reopen a closed power gate');
      schedule(10, 2); schedule(10, 2);
      assert.equal(timers.size, 0, 'a retired prerequisite reply must await a fresh Ready read');
      assert.equal(confirmations.length, 1);
      confirmations[0].accept(10, 2, 0);
      assert(confirmations[0].stopped);
    } else assert.equal(confirmations.length, 0);
    assert.equal(timers.size, 1, reason + ' before launch retains one continuation');
    fire();
    requests[1].resolve(unavailable); await Promise.resolve();
    schedule(10, 2);
    assert.equal(timers.size, 0, 'same generation still has a two-attempt budget');
  }
}
{
  const { scheduler, schedule, requests, timers, fire } = fixture();
  schedule(10); fire(); requests[0].reject(new Error('IPC reply lost')); await Promise.resolve();
  scheduler.cancel(); schedule(10);
  assert.equal(timers.size, 0);
}
{
  const { scheduler, schedule, requests, timers, fire } = fixture();
  schedule(10); const stale = timers.values().next().value;
  scheduler.cancel(); stale(); assert.deepEqual(requests, []);
  schedule(10); fire(); schedule(11); fire();
  requests[0].resolve(defer(10)); await Promise.resolve();
  assert.equal(timers.size, 0);
  schedule(10); scheduler.dispose();
  requests[1].resolve(defer(11)); await Promise.resolve();
  assert.equal(timers.size, 0);
  assert.deepEqual(requests.map(r => r.generation), [10, 11]);
}
{
  const { schedule, requests, timers, fire } = fixture();
  schedule(10, 4); fire(); requests[0].resolve(accepted(10, 4)); await Promise.resolve();
  schedule(10, 4); assert.equal(timers.size, 0);
  schedule(10, 5);
  assert.equal(timers.size, 1, 'coalesced Ready in the same generation gets a new check');
  schedule(10, 4); fire();
  assert.deepEqual(requests.map(r => [r.generation, r.suspendSerial]), [[10, 4], [10, 5]]);
  requests[1].resolve(defer(10, 4)); await Promise.resolve();
  assert.equal(timers.size, 0, 'mismatched serial is not proof for a continuation');
}
for (const rejects of [false, true]) {
  const { schedule, requests, timers, fire, confirmations } = fixture();
  schedule(10, 4); fire();
  schedule(10, 5); fire();
  if (rejects) requests[0].reject(new Error('late lost receipt'));
  else requests[0].resolve(defer(10, 4));
  await Promise.resolve();
  schedule(10, 5);
  assert.equal(timers.size, 0, 'retired receipt cannot release the new in-flight check');
  requests[1].resolve(defer(10, 5)); await Promise.resolve();
  confirmations[0].accept(10, 4, 0);
  assert.equal(timers.size, 0, 'a read for the previous suspend cannot unblock the current continuation');
  confirmations[0].accept(10, 5, 0);
  schedule(10, 4); fire();
  assert.deepEqual(requests.map(r => r.suspendSerial), [4, 5, 5]);
  requests[2].resolve(defer(10, 5)); await Promise.resolve();
  schedule(10, 5); assert.equal(timers.size, 0, 'two attempts are the limit for one scope');
}
{
  const { scheduler, schedule, requests, timers, fire } = fixture();
  scheduler.schedule(10, undefined, 0); schedule(10, -1); schedule(10, 1.5); scheduler.schedule(10, 0, undefined);
  assert.equal(timers.size, 0);
  schedule(10, 0); fire();
  assert.equal(requests[0].suspendSerial, 0);
}
for (const change of ['before-reply', 'after-reply', 'after-denial', 'next-suspend', 'wrong-receipt']) {
  const { scheduler, schedule, requests, timers, fire, readbacks } = fixture();
  scheduler.observe(10, 3, 7);
  assert.equal(timers.size, 0, 'an observation alone cannot start a check');
  schedule(10, 3, 7); fire();
  assert.equal(requests[0].notificationSequence, 7);
  if (change === 'before-reply') scheduler.observe(10, 3, 8);
  if (change === 'after-denial') scheduler.cancel();
  if (change === 'next-suspend') schedule(10, 4, 8);
  requests[0].resolve({ ...defer(10, 3, change === 'wrong-receipt' ? 6 : 7), reason: 'notification-advanced-before-launch' });
  await Promise.resolve();
  assert.equal(readbacks.length, ['after-reply','after-denial'].includes(change) ? 1 : 0);
  if (change === 'after-reply' || change === 'after-denial') {
    assert.equal(timers.size, 0, 'stale receipt cannot grant or send a speculative retry');
    scheduler.observe(10, 3, 7);
    assert.equal(timers.size, 0);
    scheduler.observe(10, 3, 8);
    if (change === 'after-denial') {
      assert.equal(timers.size, 0, 'closed gate cannot be reopened by a sequence observation');
      schedule(10, 3, 8);
    }
  }
  if (change === 'wrong-receipt') {
    schedule(10, 3, 8);
    assert.equal(timers.size, 0, 'a mismatched reply cannot grant a retry');
    continue;
  }
  fire();
  assert.deepEqual(requests.map(r => [r.suspendSerial,r.notificationSequence]), [[3,7],[change === 'next-suspend' ? 4 : 3,8]]);
  requests[1].resolve(accepted(10, requests[1].suspendSerial, 8)); await Promise.resolve();
  schedule(10, requests[1].suspendSerial, 9);
  assert.equal(timers.size, 0, 'a later sequence must not refund an accepted launch');
}
for (const scenario of ['same-scope-confirmation', 'advanced-publication-confirmation', 'new-scope-confirmation', 'reentrant-readmission', 'late-submitted', 'late-deferred', 'late-prerequisite', 'queued-stale-publication']) {
  const newerScopeWhileConfirming = scenario === 'new-scope-confirmation';
  const reentrantReadmission = scenario === 'reentrant-readmission';
  const sourceBytes = fs.readFileSync(new URL('../src/bridge/powerLifecycleState.ts', import.meta.url), 'utf8');
  const importLine = "import {invoke,on} from './ipc';", singleton = 'const shared=createSharedPowerLifecycleSource({';
  assert(sourceBytes.startsWith(importLine));
  assert.equal(sourceBytes.split(singleton).length, 2);
  const powerFactoryBytes = stripTypeScriptTypes(sourceBytes.slice(importLine.length, sourceBytes.indexOf(singleton)));
  const { createSharedPowerLifecycleSource, isSharedPowerLifecycleAdmitted } = await import(
    `data:text/javascript;base64,${Buffer.from(powerFactoryBytes).toString('base64')}`);
  const listeners = new Map(), reads = [];
  const power = createSharedPowerLifecycleSource({
    listen(name, receive) { assert(!listeners.has(name)); listeners.set(name, receive); return () => listeners.delete(name); },
    read(signal) { return new Promise(resolve => reads.push({ signal, resolve })); },
  });
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
  const begin = 'const networkAccelerationWake = ', end = 'import { startUndervoltRuntime';
  assert.equal(app.split(begin).length, 2);
  const constructor = app.slice(app.indexOf(begin) + begin.length, app.indexOf(end));
  const build = new Function('createNetworkAccelerationWakeRecovery', 'invoke', 'requestSharedPowerLifecycleReconcile',
    'requestSharedPowerLifecycleReadyConfirmation', 'getSharedPowerLifecycle', 'isSharedPowerLifecycleAdmitted', 'return ' + constructor);
  const routeStart = 'const key = `${state.generation}:${state.phase}:${state.known}:${state.notificationPending}`;';
  const routeEnd = '    // The local revision exposes revocation';
  assert.equal(app.split(routeStart).length, 2);
  assert(app.indexOf(routeEnd) > app.indexOf(routeStart));
  const route = app.slice(app.indexOf(routeStart), app.indexOf(routeEnd));
  const dispatch = new Function('networkAccelerationWake', `
    let sharedPowerSeen = false, sharedPowerKey = '', networkWakeAdmissionRevision = 0;
    return (state, admitted, confirmedF5, admissionRestored, f5Restored, suspendScopeChanged) => {
      ${route}
      sharedPowerSeen = true; sharedPowerKey = key;
    };`);
  const { scheduler, requests, timers, fire } = fixture((recheck, clock) => build(
    (send, _clock, reconcile, confirm) => create(send, clock, reconcile, confirm),
    (name, scope, opts) => {
      assert.equal(name, 'updateAccel.resume'); assert.equal(opts.timeoutMs, 8000);
      assert.equal(scope.publicationRevision, power.getSharedPowerLifecycle().publicationRevision);
      return recheck(scope.generation, scope.suspendSerial, scope.notificationSequence);
    },
    power.requestSharedPowerLifecycleReconcile, power.requestSharedPowerLifecycleReadyConfirmation,
    power.getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted,
  ));
  const routePower = dispatch(scheduler);
  const confirmedF5 = s => s && !s.scopeReadbackPending && s.known === true && s.notificationPending !== true && s.resumeReady === true;
  const publish = state => listeners.get('power.lifecycleChanged')(state);
  let restored;
  const stopEarly = reentrantReadmission ? power.onSharedPowerLifecycle(state => {
    if (restored && state.notificationPending) publish(restored);
  }) : () => {};
  const delivered = [];
  let prior;
  const stop = power.onSharedPowerLifecycle(state => {
    delivered.push(state);
    const admitted = isSharedPowerLifecycleAdmitted(state);
    routePower(state, admitted, confirmedF5(state), admitted && !isSharedPowerLifecycleAdmitted(prior),
      confirmedF5(state) && !confirmedF5(prior), !!prior &&
        (prior.generation !== state.generation || prior.suspendSerial !== state.suspendSerial));
    prior = state;
  }, { observeNotificationSequence: true, observeSuspendSerial: true });
  const settle = async () => { for (let i = 0; i < 20; ++i) await Promise.resolve(); };
  const ready = { phase: 'ready', known: true, hardwareWritesAllowed: true, notificationPending: false, resumeReady: !reentrantReadmission,
    generation: 10, suspendSerial: 3, observedNotificationSequence: 7, publicationRevision: 1 };
  try {
    await settle(); assert.equal(reads.length, 1);
    reads[0].resolve(ready); await settle();
    if (reentrantReadmission) {
      assert.equal(timers.size, 0, 'cold Ready is idle');
      publish({ ...ready, publicationRevision: 2 });
      assert.equal(timers.size, 0, 'plain republication is idle');
      restored = { ...ready, publicationRevision: 4 };
      publish({ ...ready, publicationRevision: 3, notificationPending: true, hardwareWritesAllowed: false });
      assert.deepEqual(delivered.map(state => [state.notificationPending, state.admissionRevision]), [[false, 0], [false, 1]]);
      assert.equal(timers.size, 1, 'same-scope Ready after a hidden denial must schedule the original check');
      const expiredTimer = timers.values().next().value;
      restored = { ...ready, publicationRevision: 6 };
      publish({ ...ready, publicationRevision: 5, notificationPending: true, hardwareWritesAllowed: false });
      assert.equal(timers.size, 1, 'only the successor Ready may own a wake timer');
      expiredTimer();
      assert.equal(requests.length, 0, 'a timer due under the retired local admission cannot submit');
      fire();
      assert.deepEqual(requests.map(r => [r.generation, r.suspendSerial, r.notificationSequence]), [[10, 3, 7]]);
      requests[0].resolve(accepted(10, 3, 7)); await settle();
      restored = { ...ready, publicationRevision: 8 };
      publish({ ...ready, publicationRevision: 7, notificationPending: true, hardwareWritesAllowed: false });
      publish(restored);
      assert.equal(timers.size, 0, 'readmission must not replay an accepted request in the same scope');
      continue;
    }
    if (scenario === 'queued-stale-publication') {
      publish({ ...ready, publicationRevision: 2 });
      assert.equal(timers.size, 1, 'metadata-only republication retains the original five-second timer');
      fire(); // IPC carries the getter's revision even without a scheduler callback.
      publish({ ...ready, publicationRevision: 3, notificationPending: true, hardwareWritesAllowed: false });
      publish({ ...ready, publicationRevision: 4 });
      requests[0].resolve({ ...defer(10, 3, 7), publicationRevision: 2, reason: 'stale-power-publication' });
      await settle();
      assert.equal(requests.length, 1);
      assert.equal(timers.size, 0, 'a rejected stale IPC cannot borrow readmission for a retry');
      assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations, 0);
      continue;
    }
    fire();
    if (['late-submitted', 'late-deferred', 'late-prerequisite'].includes(scenario)) {
      publish({ ...ready, publicationRevision: 2, notificationPending: true, hardwareWritesAllowed: false });
      assert.equal(isSharedPowerLifecycleAdmitted(power.getSharedPowerLifecycle()), false);
      const reply = scenario === 'late-submitted' ? accepted(10, 3, 7) : defer(10, 3, 7);
      requests[0].resolve(scenario === 'late-prerequisite' ? { ...reply, reason: 'process-state-unavailable' } : reply);
      await settle();
      assert.equal(timers.size, 0, 'the old reply cannot reopen the revoked gate');
      const reopened = { ...ready, publicationRevision: 3 };
      publish(reopened); await settle();
      assert.equal(timers.size, 0, 'same-cycle readmission alone cannot repeat the request');
      if (scenario !== 'late-submitted') {
        assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations, 1);
        assert.equal(reads.length, 2);
        reads[1].resolve(reopened); await settle();
        fire();
        requests[1].resolve(accepted(10, 3, 7)); await settle();
      }
      assert.deepEqual(requests.map(({generation, suspendSerial, notificationSequence}) => [generation, suspendSerial, notificationSequence]),
        scenario === 'late-submitted' ? [[10, 3, 7]] : [[10, 3, 7], [10, 3, 7]]);
      assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations, 0);
      assert.equal(timers.size, 0);
      continue;
    }
    power.requestSharedPowerLifecycleReconcile('older-read'); await settle(); assert.equal(reads.length, 2);
    const publicationAdvanced = scenario === 'advanced-publication-confirmation';
    requests[0].resolve(publicationAdvanced
      ? { ...defer(10, 3, 7), reason: 'publication-advanced-before-launch' }
      : defer(10, 3, 7)); await settle();
    assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations, 1);
    reads[1].resolve(ready); await settle();
    assert.equal(reads.length, 3, 'the old read never satisfies the post-denial confirmation');
    assert.equal(timers.size, 0);
    if (newerScopeWhileConfirming) {
      const next = { ...ready, suspendSerial: 4, observedNotificationSequence: 8, publicationRevision: 2 };
      listeners.get('power.ready')({ generation: 10, readbackScope: { suspendSerial: 4, notificationSequence: 8 } });
      assert.equal(reads[2].signal.aborted, true);
      reads[2].resolve(ready); await settle();
      assert.equal(timers.size, 0, 'an old confirmation cannot restart work behind a new suspend fence');
      assert.equal(reads.length, 4);
      reads[3].resolve(next); await settle();
      listeners.get('power.lifecycleChanged')({ ...ready, phase: 'suspended', hardwareWritesAllowed: false });
      fire();
      assert.deepEqual(requests.map(r => [r.generation, r.suspendSerial, r.notificationSequence]), [[10, 3, 7], [10, 4, 8]]);
      requests[1].resolve(accepted(10, 4, 8)); await settle();
    } else {
      reads[2].resolve(publicationAdvanced ? { ...ready, publicationRevision: 2 } : ready); await settle(); fire();
      requests[1].resolve(accepted(10, 3, 7)); await settle();
    }
    assert.equal(requests.length, 2); assert.equal(timers.size, 0);
    assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations, 0);
  } finally {
    scheduler.dispose(); stop(); stopEarly(); assert.equal(listeners.size, 0);
  }
}
console.log('network acceleration wake scheduler and shared-power integration: passed');
