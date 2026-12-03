import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lockBundledNodeTools, verifyBundledToolScope } from './ymcc_sim/global/bundled-node-tool-authority.mjs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
assert(process.argv[2], 'provide a fresh evidence directory');
const out = path.resolve(process.argv[2]);
fs.mkdirSync(out, { recursive: false });
const tools = lockBundledNodeTools(root);
const { build, stop } = createRequire(import.meta.url)(tools.compilerEntry);
try {
  await build({ stdin: { contents: `export { createMonitorControlFeed } from './src/bridge/monitorControlFeed.ts'`, resolveDir: root },
    bundle: true, platform: 'node', format: 'esm', outfile: path.join(out, 'feed.mjs') });
} finally { await stop(); }
verifyBundledToolScope(tools, root);
const { createMonitorControlFeed } = await import(pathToFileURL(path.join(out, 'feed.mjs')).href);
const calls = [], deliveries = [];
let onDisable;
let now = 20000, nonce = 0, packet, power, recheck, rejectAck = false, refusedSets = 0, refusedAcks = 0;
let state = { known: true, phase: 'ready', hardwareWritesAllowed: true, generation: 1,
  suspendSerial: 2, observedNotificationSequence: 3, admissionRevision: 0 };
const sample = { topActive: true, top: { cpuPowerValid: true, tdpW: 44 } };
const { subscribe, beginReadback } = createMonitorControlFeed({ current: () => state,
  watchPower: (fn, ready) => { power = fn; recheck = ready; fn(state); return () => { power = recheck = undefined; }; },
  watchPacket: fn => { packet = fn; return () => { packet = undefined; }; },
  invoke: async (command, args) => {
    calls.push([command, args]);
    if (command.endsWith('.set') && !args.enabled) onDisable?.();
    if (rejectAck) { rejectAck = false; throw Error('refused'); }
    if (command.endsWith('.set') && args.enabled && refusedSets > 0) { --refusedSets; return false; }
    if (command.endsWith('.ack') && refusedAcks > 0) { --refusedAcks; return false; }
    return true;
  },
  decode: value => value ?? undefined, now: () => now, monotonicNow: () => now, nonce: () => String(++nonce) });
const emit = (id, at, snapshot = sample) => packet({ nonce: String(id), observedAt: at, snapshot });
assert.equal(calls.length, 0);
const release1 = subscribe(value => { deliveries.push(value.top.tdpW); value.top.tdpW = 999; });
const release2 = subscribe(value => deliveries.push(value.top.tdpW));
assert.deepEqual(calls[0][1].scope, [1, 2, 3]);
emit(1, now - 1000); // A pre-subscription sample still releases the native slot.
assert.deepEqual(calls.at(-1), ['monitor.controlFeed.ack', { nonce: '1', observedAt: now - 1000 }]);
assert.equal(deliveries.length, 0);
emit(1, now); emit(1, now);
assert.deepEqual(deliveries, [44, 44]);
const count = calls.length; power(state); assert.equal(calls.length, count);
state = { ...state, admissionRevision: 1 };
power(state); // The intervening denial was coalesced before this listener.
assert.deepEqual(calls.slice(-2).map(([, args]) => [args.nonce, args.enabled]), [['1', false], ['2', true]]);
emit(1, ++now); assert.equal(deliveries.length, 2);
rejectAck = true;
emit(2, now); await Promise.resolve();
assert.deepEqual(calls.slice(-2)[0], calls.at(-1));
assert.deepEqual(deliveries, [44, 44, 44, 44]);
state = { ...state, phase: 'suspended', hardwareWritesAllowed: false, suspendSerial: 3 };
power(state); emit(2, ++now); assert.equal(deliveries.length, 4);
state = { ...state, phase: 'ready', hardwareWritesAllowed: true, generation: 2 };
power(state); emit(3, now); assert.equal(deliveries.length, 6);
release1(); release2(); assert(!packet && !power); assert.equal(calls.at(-1)[1].enabled, false);
const flush = async () => { for (let i = 0; i < 10; ++i) await Promise.resolve(); };
const enables = () => calls.filter(([cmd, args]) => cmd.endsWith('.set') && args.enabled).map(([, args]) => args.nonce);
refusedSets = 1;
const release3 = subscribe(value => deliveries.push(value.top.tdpW));
await flush();
assert.deepEqual(enables().slice(-2), ['4', '4'], 'a refused arm retries the same current nonce');
refusedAcks = 12;
emit(4, ++now); await flush();
const beforePrompt = deliveries.length;
emit(4, now, null); await flush();
assert.deepEqual(enables().slice(-2), ['4', '5'], 'an unacknowledged prompt admits one replacement');
assert.equal(deliveries.length, beforePrompt, 'the prompt is not another observation');
emit(4, ++now); assert.equal(deliveries.length, beforePrompt);
emit(5, now, null); await flush();
assert.equal(enables().at(-1), '5', 'without new confirmed progress the replacement cannot loop');
refusedAcks = 0;
emit(5, ++now); await flush();
assert.equal(deliveries.length, beforePrompt + 1);
refusedAcks = 2;
emit(5, now - 1, null); await flush();
assert.equal(enables().at(-1), '5', 'a stale prompt cannot restart past a newer observation');
refusedAcks = 2;
emit(5, now, null);
state = { ...state, admissionRevision: 2 };
power(state); await flush();
assert.deepEqual(enables().slice(-2), ['5', '6'], 'retired receipt failure cannot rearm past a new admission');
release3();
const release4 = subscribe(value => deliveries.push(value.top.tdpW));
assert.equal(enables().at(-1), '7');
await flush();
now += 11999;
assert.equal(beginReadback(), undefined);
recheck(state); assert.equal(enables().at(-1), '7');
++now;
const freshRead = () => ({ source: 'snapshot', topActive: true, collectedAt: now, top: { cpuPowerValid: false } });
const lateRead = beginReadback();
beginReadback()({ ...freshRead(), source: 'files' });
assert.equal(enables().at(-1), '7', 'file fallback is not Native liveness');
beginReadback()(freshRead());
assert.equal(enables().at(-1), '8', 'an existing Native read recovers two lost pushes');
now += 12000;
lateRead(freshRead()); recheck(state);
assert.equal(beginReadback(), undefined);
assert.equal(enables().at(-1), '8', 'the old read and duplicate Ready cannot repeat recovery');
refusedAcks = 0;
emit(8, now); await flush();
now += 12000;
const retiredRead = beginReadback();
recheck(state);
assert.equal(enables().at(-1), '9', 'a confirmed sample renews the budget for the next silence');
state = { ...state, admissionRevision: 3 };
power(state); now += 12000;
retiredRead(freshRead());
assert.equal(enables().at(-1), '10', 'a read begun before revocation never replaces the new lease');
release4(); assert(!recheck);
refusedSets = 4;
const release5 = subscribe(value => deliveries.push(value.top.tdpW));
const unconfirmed = enables().at(-1);
await flush();
assert.deepEqual(enables().slice(-2), [unconfirmed, unconfirmed]);
now += 11999;
assert.equal(beginReadback(), undefined);
recheck(state);
++now;
beginReadback()(freshRead());
recheck(state);
await flush();
assert.deepEqual(enables().slice(-4), Array(4).fill(unconfirmed), 'unconfirmed registration retries with the same nonce');
now += 23999;
assert.equal(beginReadback(), undefined);
recheck(state);
++now;
const beforeRecovery = deliveries.length;
beginReadback()(freshRead()); await flush();
assert.deepEqual(enables().slice(-5), Array(5).fill(unconfirmed));
emit(unconfirmed, now, { ...sample, top: { cpuPowerValid: false, tdpW: 32 } }); await flush();
assert.deepEqual(deliveries.slice(beforeRecovery), [32]);
now += 12000;
const afterStopReadback = beginReadback();
release5(); const afterStop = calls.length;
afterStopReadback(freshRead());
assert.equal(calls.length, afterStop, 'stopped readback cannot re-register');
const release6 = subscribe(value => deliveries.push(value.top.tdpW));
const initial = enables().at(-1);
await flush();
now += 12000;
beginReadback()(freshRead()); await flush();
const replacement = enables().at(-1);
assert.notEqual(replacement, initial);
now += 23999;
recheck(state);
assert.equal(beginReadback(), undefined, 'a second silent lease is subject to backoff');
++now;
recheck(state);
assert.equal(enables().at(-1), replacement, 'Ready alone is not fresh collector proof');
const recoverAgain = beginReadback();
assert.equal(typeof recoverAgain, 'function', 'a second silent lease must not permanently lock the control feed');
recoverAgain({ ...freshRead(), source: 'files' });
recoverAgain({ ...freshRead(), collectedAt: now - 6000 });
assert.equal(enables().at(-1), replacement, 'file fallback and stale cached samples do not rearm');
recoverAgain(freshRead()); await flush();
const recovered = enables().at(-1);
assert.notEqual(recovered, replacement);
recoverAgain(freshRead());
assert.equal(enables().at(-1), recovered, 'a delayed read cannot repair a newer nonce');
const beforeSecondRepairDelivery = deliveries.length;
emit(replacement, now); emit(recovered, now); await flush();
assert.deepEqual(deliveries.slice(beforeSecondRepairDelivery), [44]);
now += 12000;
recheck(state);
assert.notEqual(enables().at(-1), recovered, 'a current, ACKed sample restores the ordinary repair budget');
release6();
const ordered = [];
let wakeNonce;
const stopFirst = subscribe(view => {
  if (view.top.tdpW === 41) emit(wakeNonce, ++now, { ...sample, top: { cpuPowerValid: true, tdpW: 30 } });
});
const stopSecond = subscribe(view => ordered.push(view.top.tdpW));
const preWakeNonce = enables().at(-1);
const transitionsAt = calls.length;
onDisable = () => {
  onDisable = undefined;
  state = { ...state, observedNotificationSequence: state.observedNotificationSequence + 1 };
  power(state);
};
state = { ...state, suspendSerial: state.suspendSerial + 1, observedNotificationSequence: state.observedNotificationSequence + 1 };
power(state);
await flush();
const transitions = calls.slice(transitionsAt).filter(([cmd]) => cmd.endsWith('.set'));
assert.deepEqual(transitions.map(([, args]) => args.enabled), [false, true], 'older wake callback must not overwrite the newer lease');
assert.deepEqual(transitions[1][1].scope, [state.generation, state.suspendSerial, state.observedNotificationSequence]);
wakeNonce = enables().at(-1);
emit(preWakeNonce, ++now);
assert.deepEqual(ordered, [], 'a retired lease cannot deliver samples');
emit(wakeNonce, ++now);
assert.deepEqual(ordered, [44], 'the current lease must still deliver after the older callback returns');
ordered.length = 0;
emit(wakeNonce, ++now, { ...sample, top: { cpuPowerValid: true, tdpW: 41 } });
assert.deepEqual(ordered, [30], 'later subscribers must not receive the superseded sample');
stopFirst(); stopSecond();
assert.equal(calls.at(-1)[1].nonce, wakeNonce, 'the current lease is released on unsubscribe');
console.log('Control feed renderer: PASS');

const source = fs.readFileSync('native/main.cpp', 'utf8');
const extract = (first, last) => {
  const start = source.indexOf(first), end = source.indexOf(last, start + first.length);
  assert(start >= 0 && end > start);
  return source.slice(start, end);
};
const cpp = path.join(out, 'feed.cpp');
fs.writeFileSync(cpp, String.raw`
#include <algorithm>
#include <atomic>
#include <cassert>
#include <mutex>
#include <iostream>
#include "json.hpp"
#include "sleep_power_state.h"
using json = nlohmann::json;
using ymcc::sleeppower::SharedPowerV1;
static SharedPowerV1 active;
static bool captureSharedPowerLifecycle(SharedPowerV1& out) { out=active;return ymcc::sleeppower::powerAdmitted(out); }
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& captured) { return ymcc::sleeppower::samePowerRevocation(captured,active); }
static bool monitorProducerTimeRepresentable(unsigned long long t){return t>0&&t<9007199254740ULL;}
static int g_hwnd=1, g_view=1, posts=0, deliveries=0;
static bool acceptWindow=true,acceptBrowser=true;
static std::atomic<unsigned long long> g_webviewGeneration{1};
static unsigned long long g_webviewNavigationId=1;
static constexpr unsigned kMonitorControlFeedMessage=1;
static bool PostMessageW(int,unsigned,int,int){++posts;return acceptWindow;}
static double sgNowEpoch(){return 23;}
using ULONGLONG = unsigned long long;
static ULONGLONG monotonicNow=0;
static ULONGLONG GetTickCount64(){return monotonicNow;}
static json cached,lastDelivery;
static json monitorSnapshotServeFn(){return cached;}
static bool ipc_post_json(int id,const json& msg){assert(id==0);++deliveries;lastDelivery=msg;return acceptBrowser;}
namespace ymcc::desktophud { static bool tokenValid(const std::string& s){return s.size()>=16;} }
` + extract('struct MonitorControlWitness {', 'static std::string nativeMonitorTopPayloadText(') +
  extract('struct MonitorControlLease {', 'static std::string g_monitorHudPulseNonce;') + String.raw`
int main(){
  const std::string old="1234567890123456", next="2345678901234567";
  active.generation=1;active.suspendSerial=2;active.observedNotificationSequence=3;
  active.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
  auto arm=[&](const std::string& nonce){return monitorControlSet({{"nonce",nonce},{"enabled",true},
    {"scope",json::array({active.generation,active.suspendSerial,active.observedNotificationSequence})}});};
  auto collect=[&](unsigned long long at){cached={{"available",true},{"topActive",true},{"top","{}"},
    {"generation",5ULL},{"hwinfoOkAt",static_cast<long long>(at*1000)}};monitorControlCollected(active,5,at*1000,at);};
  auto ack=[&](const std::string& nonce,unsigned long long at){return monitorControlAck({{"nonce",nonce},{"observedAt",at*1000}});};
  collect(19);assert(posts==0);assert(arm(old));
  acceptWindow=false;collect(19);assert(!g_monitorControlQueued);acceptWindow=true;
  collect(19);collect(20);assert(posts==2); // One queued window message; latest sample wins.
  acceptBrowser=false;monitorControlDeliver();assert(!g_monitorControlLease.pending);acceptBrowser=true;
  collect(20);monitorControlDeliver();assert(deliveries==2&&lastDelivery["data"]["observedAt"]==20000);
  collect(21);monitorControlDeliver();assert(deliveries==2);
  monotonicNow=6000;collect(21);monitorControlDeliver();assert(deliveries==3&&lastDelivery["data"]["snapshot"].is_null());
  monotonicNow=18000;collect(20);monitorControlDeliver();assert(deliveries==3);
  assert(!ack(next,20)&&!ack(old,21)&&ack(old,20));
  assert(ack(old,20)); // ACK reached Native but its original IPC response was lost.
  collect(20);monitorControlDeliver();assert(deliveries==3);
  collect(21);++active.observedNotificationSequence;monitorControlDeliver();assert(deliveries==3&&!g_monitorControlWanted);
  assert(arm(next));assert(!monitorControlSet({{"nonce",old},{"enabled",false}}));
  monitorControlDeliver();assert(deliveries==3); // Captured sample belongs to prior power scope.
  collect(22);cached["generation"]=6;monitorControlDeliver();assert(deliveries==3);
  collect(22);monitorControlDeliver();assert(deliveries==4&&ack(next,22));
  collect(23);++g_webviewNavigationId;monitorControlDeliver();assert(deliveries==4&&!g_monitorControlWanted);
  assert(arm(next)); // New document, with no reply to either sample or prompt.
  collect(20);monitorControlDeliver();assert(deliveries==5);
  monotonicNow+=6000;acceptBrowser=false;collect(21);monitorControlDeliver();
  assert(deliveries==6&&lastDelivery["data"]["snapshot"].is_null());acceptBrowser=true;
  monotonicNow+=5999;collect(22);monitorControlDeliver();assert(deliveries==6);
  ++monotonicNow;collect(22);monitorControlDeliver();
  assert(deliveries==7&&lastDelivery["data"]["observedAt"]==22000); // New witness takes the expired slot.
  assert(!ack(next,20)&&g_monitorControlLease.pending==22000);
  monotonicNow+=12000;collect(23);monitorControlDeliver();
  assert(deliveries==8&&lastDelivery["data"]["snapshot"].is_null()); // No unlimited unacknowledged samples.
  collect(23);monitorControlDeliver();assert(deliveries==8);
  assert(ack(next,22));collect(23);monitorControlDeliver();assert(deliveries==9&&ack(next,23));
  std::cout<<"Control feed native: PASS\n";
}
`);
const vcvars = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat';
const script = path.join(out, 'build.cmd');
fs.writeFileSync(script, `@echo off\r\ncall "${vcvars}" >nul\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 "${cpp}" /I"${root}/deps/json" /I"${root}/native" /Fe:"${out}/feed.exe"\r\nif errorlevel 1 exit /b 1\r\n"${out}/feed.exe"\r\nexit /b %errorlevel%\r\n`);
const result = spawnSync('cmd.exe', ['/d', '/c', script], { cwd: out, encoding: 'utf8', timeout: 45000, windowsHide: true });
fs.writeFileSync(path.join(out, 'NATIVE.log'), (result.stdout ?? '') + (result.stderr ?? ''));
assert.equal(result.status, 0, result.error?.message ?? result.stdout);
console.log(result.stdout.trim());
