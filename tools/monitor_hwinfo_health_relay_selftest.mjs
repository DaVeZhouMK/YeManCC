// Actual producer branch and Win32 writer, with counters at the real API calls.
// The fixture uses private files, not the running app or HWiNFO configuration.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {displayOwnerDirectory,fixtureScratchParent} from './boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';

const root = process.cwd();
const args = process.argv.slice(2);
const mutation = args.find(arg => arg.startsWith('--without-'));
assert(!mutation || ['--without-fast-skip', '--without-locked-check'].includes(mutation));
const parents = args.filter(arg => !arg.startsWith('--'));
assert(parents.length <= 1 && args.length === parents.length + Number(Boolean(mutation)), 'Unexpected relay arguments');
const parent = parents.length ? displayOwnerDirectory(parents[0]) : null;
if(parent && process.env.YMCC_SIM_MANAGED_RUN){
  const run = fixtureScratchParent();
  assert(!path.relative(run,parent)||parent.toLowerCase().startsWith(run.toLowerCase()+path.sep),'FIXTURE_STORAGE_OUTPUT_ESCAPE');
}
const child=trackChild();
if(parent){
  // Retained evidence is never overwritten. One slot per allowed variant,
  // and no silent restart alongside a legacy random directory.
  const slot=path.join(parent,'ymcc-hw-health-'+(mutation?.slice(2)??'baseline'));
  const legacy=fs.readdirSync(parent).find(n=>/^ymcc-hw-health-[a-z0-9]{6}$/i.test(n));
  if(legacy)throw Error('RELAY_LEGACY_OUTPUT_PRESENT: '+path.join(parent,legacy));
  try{fs.mkdirSync(slot);}
  catch(error){
    if(error.code==='EEXIST')throw Error('RELAY_OUTPUT_ALREADY_PRESENT: '+slot);
    throw error;
  }
  runRelay(displayOwnerDirectory(slot));
}
else await withHwinfoFixtureOutput(null,'health-relay',runRelay,{retainScratch:child.pending});

function runRelay(out) {
const source = fs.readFileSync(path.join(root, 'native/main.cpp'), 'utf8').replaceAll('\r\n', '\n');
function section(first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start);
  assert(start >= 0 && end > start, first);
  return source.slice(start, end);
}
function definition(signature) {
  return section(signature, '\n}\n') + '\n}';
}
// Bind the current producer branches, not the lifetime of the reused string
// buffers. The FPS heartbeat now follows the frame-output calculations.
const publication = section('        monitorFpsText.clear();', '        monitorSnapshotPublish(iterGeneration,');
const healthyStart = publication.indexOf('        if (hwHealthy) {');
const healthyEnd = publication.indexOf('\n        }',publication.indexOf('monitorDeleteSnapshotGuarded(MONITOR_HWINFO_OK,'));
assert(healthyStart >= 0 && healthyEnd > healthyStart && healthyEnd < publication.indexOf('const long long topTs ='));
const health = publication.slice(healthyStart,healthyEnd) + '\n        }';
assert(health.includes('monitorDeleteSnapshotGuarded(MONITOR_HWINFO_OK, collectionPowerCurrent);'));
const heartbeat = 'monitorWriteSnapshotGuarded(MONITOR_FPS_HB, /*durable=*/true,';
assert.equal(publication.split(heartbeat).length,2);
const fpsStart = publication.lastIndexOf('        if (fps) {',publication.indexOf(heartbeat));
const stampStart = publication.lastIndexOf('            if (!g_monitorFileRelayOff.load(',publication.indexOf(heartbeat));
const stampEnd = publication.indexOf('collectionPowerCurrent);',publication.indexOf(heartbeat));
assert(fpsStart >= 0 && stampStart > fpsStart && stampEnd > stampStart);
const fpsHeartbeat = '        if (fps) {\n'+publication.slice(stampStart,stampEnd+'collectionPowerCurrent);'.length)+'\n        }';
assert.match(health, /monitorWriteSnapshotGuarded\(MONITOR_HWINFO_OK, \/\*durable=\*\/false,/);
for (const name of ['MONITOR_FPS_HB', 'MONITOR_FPS_JSON']) {
  assert(source.includes(`monitorWriteSnapshotGuarded(${name}, /*durable=*/true,`), name);
}
assert(source.includes('sgWriteMonitorSnapshotDurable(MONITOR_GAME_TARGET_JSON, body)'));
function observeRelay(signature) {
  let body = definition(signature);
  const lock = 'std::lock_guard<std::mutex> lock(g_monitorRelayMx);';
  assert.equal(body.split(lock).length, 2);
  const guard = '    if (g_monitorFileRelayOff.load(std::memory_order_acquire)) return;\n';
  if (mutation && !signature.includes('monitorRelayOnSessionChange')) {
    const [before, after] = body.split(lock);
    assert(before.includes(guard) && after.includes(guard));
    body = mutation === '--without-fast-skip' ? before.replace(guard, '') + lock + after :
      before + lock + after.replace(guard, '');
  }
  return body.replace(lock, 'std::lock_guard<ObservedRelayMutex> lock(g_monitorRelayMx);');
}
const observeStamp = body => {
  const format = 'std::to_string(static_cast<long long>(nowEpochMs))';
  const guard = '            if (!g_monitorFileRelayOff.load(std::memory_order_acquire))\n';
  assert.equal(body.split(format).length, 2);
  assert.equal(body.split(guard).length, 2);
  if (mutation === '--without-fast-skip') body = body.replace(guard, '');
  return body.replace(format, 'observedStamp(static_cast<long long>(nowEpochMs))');
};

const code = String.raw`
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <cwctype>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include "monitor_snapshot_contract.h"
namespace fs = std::filesystem;
struct Io { int create = 0, writeThrough = 0, flush = 0, moves = 0, moveThrough = 0, replaces = 0; };
static Io io;
static unsigned occupied = 0;
static std::wstring stale[16];
static unsigned staleCount = 0;
static std::wstring candidate;
static HANDLE trackedCreate(LPCWSTR p, DWORD a, DWORD s, LPSECURITY_ATTRIBUTES sa, DWORD d, DWORD f, HANDLE t) {
    ++io.create; io.writeThrough += (f & FILE_FLAG_WRITE_THROUGH) != 0;
    if (d == CREATE_NEW) candidate = p;
    if (d == CREATE_NEW && occupied && staleCount < 16) {
        --occupied;
        if (fs::exists(p)) std::abort();
        stale[staleCount++] = p;
        std::ofstream(fs::path(p), std::ios::binary) << "prior session";
    }
    return CreateFileW(p, a, s, sa, d, f, t);
}
static BOOL trackedFlush(HANDLE f) { ++io.flush; return FlushFileBuffers(f); }
static BOOL trackedMove(LPCWSTR src, LPCWSTR dst, DWORD f) {
    ++io.moves; io.moveThrough += (f & MOVEFILE_WRITE_THROUGH) != 0;
    return MoveFileExW(src, dst, f);
}
static BOOL trackedReplace(LPCWSTR dst, LPCWSTR src, LPCWSTR bak, DWORD f, LPVOID ex, LPVOID reserved) {
    ++io.replaces; return ReplaceFileW(dst, src, bak, f, ex, reserved);
}
#define CreateFileW trackedCreate
#define FlushFileBuffers trackedFlush
#define MoveFileExW trackedMove
#define ReplaceFileW trackedReplace
${definition('bool sgWriteFileAtomicFlags(')}
${definition('static bool sgWriteFileAtomic(')}
${definition('static bool sgWriteFileAtomicTransient(')}
#undef CreateFileW
#undef FlushFileBuffers
#undef MoveFileExW
#undef ReplaceFileW
static const std::wstring MONITOR_TOP_JSON = L"topmon.json", MONITOR_FPS_JSON = L"fps-status.json",
    MONITOR_HWINFO_OK = L"hwinfo-ok", MONITOR_FPS_HB = L"fps-monitor.hb";
class ObservedRelayMutex {
    std::mutex mutex;
public:
    std::atomic<unsigned> attempts{0};
    void lock() { attempts.fetch_add(1); mutex.lock(); }
    void unlock() { mutex.unlock(); }
};
static ObservedRelayMutex g_monitorRelayMx;
static std::atomic<bool> g_monitorFileRelayOff{false};
static std::atomic<unsigned long long> g_monitorRelayCommits{0}, g_monitorWritesDurable{0}, g_monitorWritesTransient{0};
static std::atomic<unsigned long long> g_monitorRelayEpoch{0}, g_monitorRelaySession{0}, g_monitorDocumentRevision{0};
static unsigned stampFormats = 0;
static std::string observedStamp(long long stamp) { ++stampFormats; return std::to_string(stamp); }
static bool tickCostEnabled() { return true; }
static void monitorTestBarrierPause(int) {}
${definition('static bool sgWriteMonitorSnapshotDurable(')}
${definition('static bool sgWriteMonitorSnapshotTransient(')}
${observeRelay('static void monitorWriteSnapshotGuarded(')}
${observeRelay('static void monitorDeleteSnapshotGuarded(')}
${definition('static void monitorRelayOffLocked(')}
${observeRelay('static void monitorRelayOnSessionChange(')}
static bool generationCurrent = true;
static const std::function<bool()> collectionPowerCurrent = [] { return generationCurrent; };
static void publish(bool hwHealthy, unsigned long long nowEpochMs) {
${observeStamp(health)}
}
static void publishFpsHeartbeat(bool fps, unsigned long long nowEpochMs) {
${observeStamp(fpsHeartbeat)}
}
static void previous(bool hwHealthy, unsigned long long nowEpochMs) {
${health.replace('/*durable=*/false', '/*durable=*/true')}
}
static std::string read(const std::wstring& p) {
    std::ifstream f(fs::path(p), std::ios::binary);
    return {std::istreambuf_iterator<char>(f), {}};
}
int main() {
    unsigned failures = 0;
    const auto check = [&](const char* name, bool ok) {
        std::cout << (ok ? "PASS " : "FAIL ") << name << '\n';
        if (!ok) ++failures;
    };
    std::error_code ec;
    if (!fs::create_directory("files", ec)) return 2;
    fs::current_path("files");
    previous(true, 1796991357123);
    check("before: one durable create, flush and move", read(MONITOR_HWINFO_OK) == "1796991357123" &&
        io.create == 1 && io.writeThrough == 1 && io.flush == 1 && io.moves == 1 && io.moveThrough == 1);
    io = {};
    publish(true, 1796991357623);
    const auto first = read(MONITOR_HWINFO_OK);
    publish(true, 1796991358123);
    check("after: advance the complete health timestamp each time, without explicit flush or write-through",
        first == "1796991357623" && read(MONITOR_HWINFO_OK) == "1796991358123" && io.create == 2 && io.moves == 2 &&
        !io.writeThrough && !io.flush && !io.moveThrough && !io.replaces && g_monitorWritesTransient == 2);
    io = {};
    HANDLE hold = CreateFileW(MONITOR_HWINFO_OK.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (hold == INVALID_HANDLE_VALUE) return 2;
    publish(true, 1796991358623);
    CloseHandle(hold);
    const auto noTemp = std::distance(fs::directory_iterator("."), fs::directory_iterator()) == 1;
    check("locked replacement preserves old timestamp and removes temporary",
        read(MONITOR_HWINFO_OK) == "1796991358123" && noTemp && io.moves == 6 && io.replaces == 1 && !io.flush);
    io = {};
    const auto commits = g_monitorRelayCommits.load();
    generationCurrent = false;
    publish(true, 1796991359001);
    publish(false, 1796991359002);
    publishFpsHeartbeat(true, 1796991359003);
    check("retired generation cannot write or delete either marker", !io.create && !io.moves &&
        g_monitorRelayCommits == commits && read(MONITOR_HWINFO_OK) == "1796991358123" && !fs::exists(MONITOR_FPS_HB));
    generationCurrent = true;
    g_monitorFileRelayOff = true;
    publish(true, 1796991359123);
    publish(false, 1796991359623);
    check("takeover blocks writes and deletes", read(MONITOR_HWINFO_OK) == "1796991358123" &&
        !io.create && !io.moves && g_monitorRelayCommits == commits);
    g_monitorRelayMx.attempts = 0;
    stampFormats = 0;
    publish(true, 1796991359123);
    publishFpsHeartbeat(true, 1796991359123);
    monitorWriteSnapshotGuarded(MONITOR_TOP_JSON, false, "{}");
    monitorDeleteSnapshotGuarded(MONITOR_FPS_JSON);
    publish(false, 1796991359623);
    std::cout << "Memory-only lock attempts: " << g_monitorRelayMx.attempts.load()
        << "; heartbeat formats: " << stampFormats << '\n';
    check("memory-only relay never takes the file lock or formats either heartbeat", !g_monitorRelayMx.attempts &&
        !stampFormats && !io.create && !io.moves && g_monitorRelayCommits == commits &&
        read(MONITOR_HWINFO_OK) == "1796991358123" && !fs::exists(MONITOR_FPS_HB));
    const auto races = [&](bool writing) {
        g_monitorFileRelayOff = false;
        monitorWriteSnapshotGuarded(MONITOR_HWINFO_OK, false, "1796991358123");
        const auto priorCommits = g_monitorRelayCommits.load();
        io = {};
        std::unique_lock owner(g_monitorRelayMx);
        const unsigned before = g_monitorRelayMx.attempts;
        std::thread pending([&] {
            if(writing) monitorWriteSnapshotGuarded(MONITOR_HWINFO_OK, false, "must-not-write");
            else monitorDeleteSnapshotGuarded(MONITOR_HWINFO_OK);
        });
        const auto deadline=GetTickCount64()+3000;
        while(g_monitorRelayMx.attempts==before && GetTickCount64()<deadline) Sleep(1);
        const bool queued = g_monitorRelayMx.attempts==before+1;
        g_monitorFileRelayOff = true;
        owner.unlock();
        pending.join();
        return queued && read(MONITOR_HWINFO_OK) == "1796991358123" &&
            !io.create && !io.moves && g_monitorRelayCommits == priorCommits;
    };
    check("late takeover suppresses a writer already waiting for the lock", races(true));
    check("late takeover suppresses a delete already waiting for the lock", races(false));
    g_monitorRelaySession = 17;
    const auto epoch = g_monitorRelayEpoch.load(), revision = g_monitorDocumentRevision.load();
    monitorRelayOnSessionChange();
    io = {};
    publish(true, 1796991360000);
    publishFpsHeartbeat(true, 1796991360000);
    check("session change resumes both heartbeats on the next publication", !g_monitorFileRelayOff &&
        g_monitorRelayEpoch == epoch + 1 && g_monitorDocumentRevision == revision + 1 && !g_monitorRelaySession &&
        read(MONITOR_HWINFO_OK) == "1796991360000" && read(MONITOR_FPS_HB) == "{\"ts\":1796991360000}" &&
        io.create == 2 && io.moves == 2 && io.flush == 1);
    io = {};
    publish(false, 1796991360123);
    check("unhealthy removes the marker", !fs::exists(MONITOR_HWINFO_OK) && !io.create);
    publish(true, 1796991360623);
    check("next healthy publication recreates the marker", read(MONITOR_HWINFO_OK) == "1796991360623");
    io = {};
    publishFpsHeartbeat(true, 1796991360623);
    check("FPS heartbeat stays durable", read(MONITOR_FPS_HB) == "{\"ts\":1796991360623}" &&
        io.create == 1 && io.writeThrough == 1 && io.flush == 1 && io.moves == 1 && io.moveThrough == 1);
    // The same writer commits settings. Simulate an interrupted session
    // leaving its PID/sequence filename behind before Windows reuses the PID.
    const std::wstring settings = L"yeman-settings.json";
    std::ofstream("yeman-settings.json", std::ios::binary) << "old";
    io = {}; occupied = 2;
    unsigned prepared = 0;
    const bool saved = sgWriteFileAtomicFlags(settings, "new", true, [&] { ++prepared; });
    check("settings collision retries only the exclusive create", saved && prepared == 1 &&
        io.create == 3 && io.flush == 1 && io.moves == 1 && io.moveThrough == 1 && read(settings) == "new");
    io = {}; occupied = 1;
    const bool transient = sgWriteFileAtomicTransient(L"collision-marker", "next");
    check("transient collision preserves the no-flush path", transient && io.create == 2 &&
        !io.flush && !io.writeThrough && io.moves == 1 && read(L"collision-marker") == "next");
    io = {}; occupied = 8;
    const bool blocked = sgWriteFileAtomic(settings, "blocked");
    check("bounded collisions keep the committed settings", !blocked && io.create == 8 &&
        !io.flush && !io.moves && read(settings) == "new");
    io = {}; occupied = 1;
    const bool expired = sgWriteFileAtomicFlags(settings, "expired", true, nullptr, [] { return io.create == 0; });
    check("revocation after collision prevents another create", !expired && io.create == 1 && !io.moves);
    io = {}; occupied = 0;
    check("missing parent is not a collision", !sgWriteFileAtomic(L"absent/settings.json", "no") && io.create == 1);
    check("all collision slots were exercised", staleCount == 12);
    bool preserved = staleCount > 0;
    for (unsigned i = 0; i < staleCount; ++i) preserved = preserved && read(stale[i]) == "prior session";
    check("foreign temp files are never changed or removed", preserved);
    io = {}; occupied = 1;
    BY_HANDLE_FILE_INFORMATION installed{}, live{};
    unsigned validated = 0;
    const bool committed = sgWriteFileAtomicFlags(settings, "latest", true, nullptr, [] { return true; },
        &installed, [&] { ++validated; });
    HANDLE current = CreateFileW(settings.c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ, nullptr,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    const bool observed = current != INVALID_HANDLE_VALUE && GetFileInformationByHandle(current, &live);
    if (current != INVALID_HANDLE_VALUE) CloseHandle(current);
    check("collision receipt belongs to the replacement file", committed && observed && validated == 1 &&
        installed.dwVolumeSerialNumber == live.dwVolumeSerialNumber &&
        installed.nFileIndexHigh == live.nFileIndexHigh && installed.nFileIndexLow == live.nFileIndexLow &&
        read(settings) == "latest" && staleCount == 13 && read(stale[12]) == "prior session");
    // A lost authority may either return false or throw while rechecking
    // the commit. Neither path may leave this transaction's payload behind.
    enum class Stop { revoked, beforeValidation, inValidation, afterValidation, retry };
    for (bool durable : {false,true}) for (auto stop : {Stop::revoked, Stop::beforeValidation,
            Stop::inValidation, Stop::afterValidation, Stop::retry}) {
        io = {}; candidate.clear(); validated = 0;
        bool rejected = false, propagated = false;
        HANDLE held = INVALID_HANDLE_VALUE;
        if (stop == Stop::retry) {
            held = CreateFileW(settings.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
            if (held == INVALID_HANDLE_VALUE) return 2;
        }
        try {
            rejected = !sgWriteFileAtomicFlags(settings, "uncommitted", durable, nullptr, [&] {
                if (candidate.empty()) return true;
                if (stop == Stop::revoked) return false;
                if (stop == Stop::beforeValidation || (stop == Stop::afterValidation && validated) ||
                    (stop == Stop::retry && io.moves)) throw stop;
                return true;
            }, durable ? &installed : nullptr, [&] {
                ++validated;
                if (stop == Stop::inValidation) throw stop;
            });
        } catch (Stop reason) { propagated = reason == stop; }
        if (held != INVALID_HANDLE_VALUE) CloseHandle(held);
        const char* stage = stop == Stop::revoked ? "revoked" : stop == Stop::beforeValidation ? "before validation" :
            stop == Stop::inValidation ? "in validation" : stop == Stop::afterValidation ? "after validation" : "replacement retry";
        const auto label = std::string(durable ? "durable" : "transient") + " cleanup: " + stage;
        check(label.c_str(), (stop == Stop::revoked ? rejected && !propagated : !rejected && propagated) &&
            !candidate.empty() && !fs::exists(candidate) && io.moves == (stop == Stop::retry ? 1 : 0) &&
            io.flush == (durable ? 1 : 0) && !io.replaces && read(settings) == "latest" &&
            read(stale[12]) == "prior session");
    }
    return failures ? 1 : 0;
}
`;
const {vc,env}=monitorWorkspaceMsvc(out);
fs.writeFileSync(path.join(out, 'relay.cpp'), code, {flag:'wx'});
fs.writeFileSync(path.join(out, 'run.cmd'), [
  '@echo off',
  'setlocal DisableDelayedExpansion',
  'cd /d "%~dp0" || exit /b 2',
  `"${vc}" /nologo /std:c++20 /utf-8 /EHsc /W4 /I"${path.join(root, 'native')}" relay.cpp`,
  'if errorlevel 1 exit /b 2',
  '.\\relay.exe',
  'exit /b %errorlevel%',
].join('\r\n'), {flag:'wx'});
const result = child.run('cmd.exe', ['/d', '/c', 'run.cmd'], { cwd: out, env, windowsHide: true, encoding: 'utf8', timeout: 45000 });
const log = (result.stdout ?? '') + (result.stderr ?? '');
fs.writeFileSync(path.join(out, 'RESULT.log'), log, {flag:'wx'});
console.log(`${out}\n${log}`);
assert.ifError(result.error);
if (mutation) {
  assert.equal(result.status, 1);
  if (mutation === '--without-fast-skip') assert.match(log, /Memory-only lock attempts: 5; heartbeat formats: 2/);
  const failures = log.split(/\r?\n/).filter(line => line.startsWith('FAIL '));
  assert.deepEqual(failures, mutation === '--without-fast-skip' ? [
    'FAIL memory-only relay never takes the file lock or formats either heartbeat',
  ] : [
    'FAIL late takeover suppresses a writer already waiting for the lock',
    'FAIL late takeover suppresses a delete already waiting for the lock',
  ]);
} else assert.equal(result.status, 0);
}
