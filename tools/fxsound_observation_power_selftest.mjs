import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from './fixtures/decky_game_memory_store.mjs';

let nativeReady = true, ready = true, publication = 1, serial = 1, timerId = 0;
const observers = new Set(), timers = new Map(), pending = [], writes = [], mutations = [];
const capture = () => {
  const rev = publication, s = serial;
  return ready ? { operationKey: `1:${s}:${s}`, wire: { powerScope: [1,s,s], powerPublicationRevision: rev },
    current: () => ready && publication === rev && serial === s } : null;
};
const { fxSound } = load(fs.readFileSync(new URL('../src/bridge/fxSound.ts', import.meta.url), 'utf8'), {
  './ipc': { invoke(command, args) {
    if (command === 'fxsound.setEnabled') { writes.push(command); return new Promise(resolve => mutations.push(resolve)); }
    if (command !== 'fxsound.getState') { writes.push(command); throw Error('Read test attempted a write'); }
    return new Promise(resolve => pending.push({ args, resolve }));
  } },
  './powerLifecycleState': {
    captureSharedPowerPublicationPermit: capture,
    confirmSharedPowerPublication: async permit => nativeReady && permit.current(),
    onSharedPowerLifecycle(callback) { observers.add(callback); callback(); return () => observers.delete(callback); },
  },
}, { setTimeout: (fn, ms) => { timers.set(++timerId, {fn,ms}); return timerId; }, clearTimeout: id => timers.delete(id) });
const flush = async () => { for (let i=0;i<30;i++) await Promise.resolve(); };
const signal = (allow, s = serial) => { ready = allow; serial = s; publication++; for (const fn of [...observers]) fn(); };
const value = preset => ({ known:true, installed:true, running:true, enabled:true, selected:true, preset, output:'fixture', reason:'' });
let deliveries = 0;
const old = fxSound.read();
const stop = fxSound.retain(() => deliveries++);
assert.equal(pending.length,1);
signal(false,2);
assert.equal(timers.size,0);
const denied = fxSound.read();
// Do not wait for the obsolete Native flight to settle to retire this demand.
await flush();
assert.notEqual(denied,old,'denied read must not reuse the outstanding pre-suspend promise');
assert.equal((await denied).known,false);
assert.equal(pending.length,1);
signal(true,2);
const successor = fxSound.read();
assert.equal(pending.length,1,'do not overlap even with new Ready');
pending[0].resolve(value('old'));
await flush();
assert.equal(deliveries,0);
assert.equal((await old).known,false);
assert.equal(pending.length,2);
assert.equal(pending[1].args.powerPublicationRevision,publication);
pending[1].resolve(value('fresh'));
const fresh = await successor;
assert.equal(fresh.preset,'fresh');
assert.equal(fxSound.observationCurrent(fresh),true);
await flush();
assert.equal(deliveries,1);
assert.equal(timers.size,1);
assert.equal([...timers.values()][0].ms,1500);
signal(true,2); // Same operation, publication-only replacement.
assert.equal(fxSound.observationCurrent(fresh),false);
assert.equal(timers.size,1);
assert.equal(pending.length,2);
const replacement = fxSound.read();
pending[2].resolve(value('fresh')); // Identical data must not renew the old receipt.
assert.equal(fxSound.observationCurrent(await replacement),true);
assert.equal(fxSound.observationCurrent(fresh),false);
assert.equal(deliveries,1);
signal(false,3);
assert.equal(timers.size,0);
stop();
signal(true,3);
assert.equal(observers.size,0);
assert.equal(pending.length,3);
assert.deepEqual(writes,[]);
const unseen = fxSound.read();
nativeReady = false;
pending[3].resolve(value('unseen sleep'));
assert.equal((await unseen).known,false,'sleep before broadcast must hide the old read');
nativeReady = true;
const setting = fxSound.setEnabled(true,1,undefined,capture());
nativeReady = false;
mutations[0]({ok:true,copied:false,reused:false,repaired:false,reason:'ACK',state:value('old setting')});
const settled = await setting;
assert.equal(settled.ok,true,'keep the native owner result');
assert.equal(settled.applicationPending,true);
assert.equal(settled.state.known,false);
assert.equal(fxSound.observationCurrent(settled.state),false);
console.log('PASS FxSound observation, retained cadence and terminal Native read/set fences');
