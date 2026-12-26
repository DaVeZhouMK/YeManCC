import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import { lockBundledNodeTools, verifyBundledToolScope } from './ymcc_sim/global/bundled-node-tool-authority.mjs';
import { createRequire } from 'node:module';
const root = process.cwd(), workspace = path.resolve('G:/YeManCC-Work');
assert(process.argv.length <= 3, 'Usage: node monitor_control_feed_selftest.mjs [fresh report directory]');
const requested = process.argv[2] === undefined ? null : path.resolve(process.argv[2]);
import {bootFixtureChildEnvironment} from './boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
function plain(target, directory) {
  const rel = path.relative(workspace, target);
  assert(!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep), 'Path must stay inside G:/YeManCC-Work');
  for (let current = target; ; current = path.dirname(current)) {
    const stat = fs.lstatSync(current);
    assert((directory ? stat.isDirectory() : stat.isFile()) && !stat.isSymbolicLink() &&
      !path.relative(current, fs.realpathSync.native(current)), 'Redirected path or unexpected file type');
    if (!path.relative(workspace, current)) break;
    directory = true;
  }
}
function verifyReportDir() {
  if (!requested) return;
  plain(path.dirname(requested), true);
  assert(!fs.lstatSync(requested, {throwIfNoEntry:false}), 'Report directory must be new');
}
plain(root, true);
verifyReportDir();
const tracker=trackChild();
let bundling=false, publish;
await withHwinfoFixtureOutput(null,'control-feed',async work=>{
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const previous=keys.map(key=>process.env[key]);
  try {
    for(const key of keys)process.env[key]=work;
    publish=await runFeed(work);
  } finally {
    keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});
  }
},{retainScratch:()=>bundling||tracker.pending()});
if(requested)publish();

async function runFeed(work){
const {vc,env:compilerEnv}=monitorWorkspaceMsvc(work,{
  compiler:process.env.YMCC_CONTROL_TEST_CL,include:process.env.INCLUDE,lib:process.env.LIB
});
const tools = lockBundledNodeTools(root);
const { build, stop } = createRequire(import.meta.url)(tools.compilerEntry);
let bundle;
try {
  bundling=true;
  bundle = await build({ stdin: { contents: `export { createMonitorControlFeed } from './src/bridge/monitorControlFeed.ts'`, resolveDir: root },
    bundle: true, platform: 'node', format: 'esm', write: false });
} finally { await stop(); bundling=false; }
verifyBundledToolScope(tools, root);
const { createMonitorControlFeed } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const calls = [], deliveries = [];
let onDisable;
let now = 20000, nonce = 0, packet, power, recheck, rejectAck = false, refusedSets = 0, refusedAcks = 0;
let state = { known: true, phase: 'ready', hardwareWritesAllowed: true, generation: 1,
  suspendSerial: 2, observedNotificationSequence: 3, admissionRevision: 0, publicationRevision: 17 };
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
assert.equal(calls[0][1].powerPublicationRevision, 17);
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
{
  let live = { ...state, publicationRevision: 100 };
  const registrations = [];
  const feed = createMonitorControlFeed({
    current: () => live,
    watchPower: listener => { listener(live); return () => {}; },
    watchPacket: () => () => {},
    invoke: async (_command, args) => {
      if (!args.enabled) return true;
      registrations.push(args);
      if (registrations.length === 1) live = { ...live, publicationRevision: 101 };
      return args.powerPublicationRevision === live.publicationRevision;
    },
    decode: () => undefined, now: () => now, monotonicNow: () => now,
    nonce: () => 'same-registration',
  });
  const release = feed.subscribe(() => {});
  await flush();
  assert.deepEqual(registrations.map(args => [args.nonce, args.powerPublicationRevision]),
    [['same-registration', 100], ['same-registration', 101]],
    'same-scope registration retry must use the newly published stamp');
  release();
}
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
const fixture = String.raw`
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <algorithm>
#include <atomic>
#include <cassert>
#include <mutex>
#include <iostream>
#include <functional>
#include <optional>
#include <utility>
#include "json.hpp"
#include "sleep_power_revocation.h"
using json = nlohmann::json;
using ymcc::sleeppower::SharedPowerV1;
static SharedPowerV1 active;
static ymcc::sleeppower::RevocationMirrors mirrors;
static int __cdecl readPower(SharedPowerV1* out,std::uint32_t size){if(size!=sizeof(active))return 0;*out=active;return 1;}
static auto observeSharedPowerRevocation(const SharedPowerV1& old){return mirrors.observe(readPower,old);}
static bool captureSharedPowerLifecycle(SharedPowerV1& out) { out=active;return ymcc::sleeppower::powerAdmitted(out); }
static bool republishDuringLifecycleRead=false;
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& captured) {
    if(std::exchange(republishDuringLifecycleRead,false))++active.publicationRevision;
    return ymcc::sleeppower::samePowerRevocation(captured,active);
}
static bool monitorProducerTimeRepresentable(unsigned long long t){return t>0&&t<9007199254740ULL;}
static int g_hwnd=1, g_view=1, posts=0, deliveries=0;
static bool acceptWindow=true,acceptBrowser=true;
static std::atomic<unsigned long long> g_webviewGeneration{1};
static unsigned long long g_webviewNavigationId=1;
static constexpr unsigned kMonitorControlFeedMessage=1;
static bool fixturePost(int,unsigned,int,int){++posts;return acceptWindow;}
#define PostMessageW fixturePost
static double sgNowEpoch(){return 23;}
static ULONGLONG monotonicNow=0;
static ULONGLONG fixtureTick(){return monotonicNow;}
#define GetTickCount64 fixtureTick
static json cached,lastDelivery;
static bool revokeDuringRead=false;
static std::function<void()> onRead,onConvert,onPost;
static json monitorSnapshotServeFn(){if(auto hook=std::exchange(onRead,{}))hook();if(revokeDuringRead){++active.publicationRevision;mirrors.revoke();}return cached;}

static unsigned failureLogs=0;
static void appendNativeLifecycleLog(const char*,const json&){++failureLogs;}
static int gamepadUiSessionKey(){return 0;}
static void logGamepadMainTargetUnavailable(const json&){}
namespace ymcc::logging { static void addGamepadIpcFailureAction(json&,const json&,int){} }
static int conversions=0,fallbacks=0;
static bool failConversion=false;
static int fixtureConvert(UINT cp,DWORD flags,LPCCH src,int bytes,LPWSTR dst,int units){
    ++conversions;
    if(auto hook=std::exchange(onConvert,{}))hook();
    if(failConversion)return 0;
    return MultiByteToWideChar(cp,flags,src,bytes,dst,units);
}
#define MultiByteToWideChar fixtureConvert
static std::wstring U2W(const std::string& utf8){
    ++fallbacks;
    if(auto hook=std::exchange(onConvert,{}))hook();
    return {utf8.begin(),utf8.end()};
}
struct Browser {
    HRESULT PostWebMessageAsJson(const wchar_t* wire){
        ++deliveries;
        std::wstring text(wire);
        lastDelivery=json::parse(std::string(text.begin(),text.end()));
        if(auto hook=std::exchange(onPost,{}))hook();
        return acceptBrowser ? S_OK : E_FAIL;
    }
};
static Browser browser;
static Browser* ipc_view_for_child(int id){assert(id==0);return g_view?&browser:nullptr;}
namespace ymcc::desktophud { static bool tokenValid(const std::string& s){return s.size()>=16;} }
` + extract('struct PowerWriteAdmissionRejected :', 'struct HardwareWriteLease {') +
  extract('class PowerPolicyWriteScope {', 'static bool isPowerRegistryPath(') +
  extract('struct MonitorControlWitness {', 'static std::string nativeMonitorTopPayloadText(') +
  extract('static bool ipc_post_json(int childId,', 'static void advanceKeyFeedbackOrdinaryWindowEpoch(') +
  extract('struct MonitorControlLease {', 'static std::string g_monitorHudPulseNonce;') + String.raw`
int main(){
  const std::string old="1234567890123456", next="2345678901234567";
  active.generation=1;active.suspendSerial=2;active.observedNotificationSequence=3;active.publicationRevision=17;
  active.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
  auto arm=[&](const std::string& nonce){return monitorControlSet({{"nonce",nonce},{"enabled",true},
    {"scope",json::array({active.generation,active.suspendSerial,active.observedNotificationSequence})},{"powerPublicationRevision",active.publicationRevision}});};
  auto collect=[&](unsigned long long at){cached={{"available",true},{"topActive",true},{"top","{}"},
    {"generation",5ULL},{"hwinfoOkAt",static_cast<long long>(at*1000)}};monitorControlCollected(active,5,at*1000,at);};
  auto ack=[&](const std::string& nonce,unsigned long long at){return monitorControlAck({{"nonce",nonce},{"observedAt",at*1000}});};
  collect(19);assert(posts==0);
  republishDuringLifecycleRead=true;
  assert(!arm(old)&&!republishDuringLifecycleRead&&!g_monitorControlWanted.load()&&g_monitorControlLease.nonce.empty());
  assert(arm(old));
  acceptWindow=false;collect(19);assert(!g_monitorControlQueued);acceptWindow=true;
  collect(19);collect(20);assert(posts==2); // One queued window message; latest sample wins.
  acceptBrowser=false;monitorControlDeliver();assert(!g_monitorControlLease.pending);acceptBrowser=true;
  collect(20);monitorControlDeliver();assert(deliveries==2&&lastDelivery["data"]["observedAt"]==20000);
  assert(lastDelivery["event"]=="monitor.controlFeed.sample"&&lastDelivery["data"]["nonce"]==old&&
      lastDelivery["data"]["snapshot"]==cached);
  collect(21);monitorControlDeliver();assert(deliveries==2);
  monotonicNow=6000;collect(21);monitorControlDeliver();assert(deliveries==3&&lastDelivery["data"]["snapshot"].is_null());
  monotonicNow=18000;collect(20);monitorControlDeliver();assert(deliveries==3);
  assert(!ack(next,20)&&!ack(old,21)&&ack(old,20));
  assert(ack(old,20)); // ACK reached Native but its original IPC response was lost.
  collect(20);monitorControlDeliver();assert(deliveries==3);
  collect(21);++active.observedNotificationSequence;monitorControlDeliver();assert(deliveries==3&&!g_monitorControlWanted.load());
  assert(arm(next));assert(!monitorControlSet({{"nonce",old},{"enabled",false}}));
  monitorControlDeliver();assert(deliveries==3); // Captured sample belongs to prior power scope.
  collect(22);cached["generation"]=6;monitorControlDeliver();assert(deliveries==3);
  collect(22);monitorControlDeliver();assert(deliveries==4&&ack(next,22));
  collect(23);++g_webviewNavigationId;monitorControlDeliver();assert(deliveries==4&&!g_monitorControlWanted.load());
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
  const auto oldPosts=posts;
  ++active.publicationRevision;mirrors.revoke(); // Real sticky loss even if the public scope counters coalesce.
  collect(23);assert(posts==oldPosts);
  assert(!monitorControlSet({{"nonce",old},{"enabled",true},{"scope",json::array({1,2,4})},{"powerPublicationRevision",17}}));
  assert(!arm(next)); // A repeat registration cannot rebind a retired nonce.
  assert(!ack(next,23)&&!g_monitorControlWanted.load());
  assert(arm(old));monitorControlDeliver();assert(deliveries==9); // Prior witness cannot leak into a different lease.
  ++active.publicationRevision; // Metadata-only change keeps healthy current owner admitted.
  assert(arm(old));collect(23);monitorControlDeliver();assert(deliveries==10&&ack(old,23));
  ++active.observedNotificationSequence;mirrors.revoke();
  assert(monitorControlSet({{"nonce",old},{"enabled",false}})&&!g_monitorControlWanted.load());
  assert(arm(next));collect(23);revokeDuringRead=true;monitorControlDeliver();revokeDuringRead=false;
  assert(deliveries==10&&!g_monitorControlLease.pending);
  assert(!ack(next,23)&&!g_monitorControlWanted.load());
  unsigned lateFailures=0;
  auto check=[&](bool ok,const char* label){if(!ok){++lateFailures;std::cerr<<"FAIL: "<<label<<'\n';}};
  auto fresh=[&]{monitorControlClose();assert(arm(next));collect(23);};
  const auto logBase=failureLogs;
  auto revoke=[&]{++active.publicationRevision;mirrors.revoke();};
  fresh();auto before=deliveries;onConvert=revoke;monitorControlDeliver();
  check(deliveries==before&&!g_monitorControlLease.pending,"sample revoked during wire conversion must not post or keep pending");
  fresh();monitorControlDeliver();before=deliveries;monotonicNow+=6000;
  onConvert=revoke;monitorControlDeliver();
  check(deliveries==before,"ACK prompt revoked during wire conversion must not post");
  check(failureLogs==logBase,"power revocation is not a transport failure");
  fresh();before=deliveries;acceptBrowser=false;
  onConvert=[&]{monitorControlClose();assert(arm(next));collect(23);acceptBrowser=true;
    monitorControlDeliver();acceptBrowser=false;};
  monitorControlDeliver();acceptBrowser=true;
  check(deliveries==before+1&&g_monitorControlLease.pending==23000,
    "retired delivery cannot post or roll back same-nonce successor's pending sample");
  fresh();before=deliveries;onConvert=[&]{++g_webviewNavigationId;};monitorControlDeliver();
  check(deliveries==before&&!g_monitorControlLease.pending,"old document cannot receive a sample after navigation");
  fresh();before=deliveries;onConvert=[&]{++active.publicationRevision;};monitorControlDeliver();
  check(deliveries==before+1&&g_monitorControlLease.pending==23000,"diagnostic-only revision must not suppress sample");
  fresh();before=deliveries;acceptBrowser=false;
  onPost=[&]{assert(ack(next,23));};monitorControlDeliver();acceptBrowser=true;
  check(deliveries==before+1&&!g_monitorControlLease.pending&&g_monitorControlLease.acknowledged==23000,
    "COM failure cannot roll back a synchronous ACK");
  fresh();monitorControlDeliver();before=deliveries;monotonicNow+=6000;
  onConvert=[&]{assert(ack(next,23));};monitorControlDeliver();
  check(deliveries==before&&!g_monitorControlLease.pending,"prompt suppressed when the original ACK is processed during conversion");
  fresh();before=deliveries;onRead=[&]{monitorControlClose();assert(arm(next));};monitorControlDeliver();
  check(deliveries==before&&!g_monitorControlLease.pending,"sample read under the previous same-nonce lease cannot enqueue on successor");
  fresh();collect(20);monitorControlDeliver();monotonicNow+=6000;monitorControlDeliver();
  monotonicNow+=6000;collect(23);before=deliveries;acceptBrowser=false;const auto failedBefore=failureLogs;
  monitorControlDeliver();acceptBrowser=true;
  check(deliveries==before+1&&failureLogs==failedBefore+1&&g_monitorControlLease.pending==20000&&
    g_monitorControlLease.ackPrompted&&!g_monitorControlLease.replacedUnacknowledged,
    "failed COM replacement logs and restores the older pending slot and consumed prompt");
  before=deliveries;check(ipc_post_json(0,{{"event","ordinary.unguarded"}})&&deliveries==before+1,
    "ordinary event still uses the default unguarded path");
  assert(lateFailures==0);
  for(int bytes:{511,512,65536,65537}){
    const json msg=std::string(bytes-2,'x');
    conversions=fallbacks=0;
    check(ipc_post_json(0,msg,{},nullptr,[]{return true;})&&lastDelivery==msg&&
          conversions==(bytes<=65536)&&fallbacks==(bytes>65536),"guarded conversion threshold");
  }
  failConversion=true;conversions=fallbacks=0;
  check(ipc_post_json(0,"fallback",{},nullptr,[]{return true;})&&lastDelivery=="fallback"&&
        conversions==1&&fallbacks==1,"guarded conversion failure uses original fallback");
  failConversion=false;
  const json outer=std::string(1024,'o');
  check(ipc_post_json(0,outer,{},nullptr,[]{return ipc_post_json(0,"nested");})&&lastDelivery==outer,
        "reentrant lease check preserves prepared message");
  std::cout<<"Control feed native: PASS (17 focused checks)\n";
}
`;
let buildLog, nativeLog;
try {
  const cpp = path.join(work, 'feed.cpp'), exe = path.join(work, 'feed.exe');
  fs.writeFileSync(cpp, fixture, {flag:'wx'});
  const env=bootFixtureChildEnvironment(work,compilerEnv);
  const opts = { cwd:work, env, encoding:'utf8', windowsHide:true };
  const result = tracker.run(vc, ['/nologo','/std:c++20','/utf-8','/EHsc','/MT',cpp,`/I${root}/deps/json`,`/I${root}/native`,
    `/Fo:${path.join(work,'feed.obj')}`,`/Fe:${exe}`], {...opts,timeout:45000});
  buildLog = (result.stdout ?? '') + (result.stderr ?? '');
  assert.equal(result.status, 0, result.error?.message ?? buildLog);
  const run = tracker.run(exe, [], {...opts,timeout:10000});
  nativeLog = (run.stdout ?? '') + (run.stderr ?? '');
  assert.equal(run.status, 0, run.error?.message ?? nativeLog);
  console.log(nativeLog.trim());
} finally {
  plain(work, true);
  let count=0, bytes=0;
  for (const name of fs.readdirSync(work)) {
    const file=path.join(work,name);
    assert(/^feed\.(?:cpp|obj|exe|pdb|ilk)$/i.test(name),'Unexpected scratch entry: '+name);
    plain(file,false);
    bytes+=fs.statSync(file).size;++count;
  }

  console.log(`Control feed scratch: ${count} files / ${bytes} bytes`);
}
return ()=>{
  verifyReportDir();
  fs.mkdirSync(requested);
  plain(requested,true);
  fs.writeFileSync(path.join(requested,'BUILD.log'),buildLog,{flag:'wx'});
  fs.writeFileSync(path.join(requested,'NATIVE.log'),nativeLog,{flag:'wx'});
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(path.join(requested,'SOURCE-PINS.json'),JSON.stringify({
    mainReadSha256:sha256(source), fixtureSha256:sha256(fixture),
    ipcPostJsonSha256:sha256(extract('static bool ipc_post_json(int childId,','static void advanceKeyFeedbackOrdinaryWindowEpoch(')),
    monitorLeaseSha256:sha256(extract('struct MonitorControlLease {','static std::string g_monitorHudPulseNonce;')),
  },null,2)+'\n',{flag:'wx'});
};
}
