import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { calibrationFixtureChildEnvironment, calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const root = process.cwd().replaceAll('\\', '/');
const owningHeader = `${root}/native/monitor_hwinfo_manager.h`;
const header = fs.readFileSync(owningHeader, 'utf8');
const begin = header.indexOf('inline Json monitorSettingsStatusReadback(');
const end = header.indexOf('inline Json monitorSettingsStatus(', begin);
assert(begin >= 0 && end > begin);
const wrapperEnd = header.indexOf('\n}', end);
assert(wrapperEnd > end);
const statusBody = header.slice(begin, wrapperEnd + 2);
// Use the production status builder and INI/policy parsers with deterministic IO ports.
const fixture = String.raw`
#include <fstream>
#include <iostream>
#include "monitor_hwinfo_manager.h"
namespace fixture {
using namespace ymcc::hwinfo;
struct State {
    std::optional<std::string> first, later;
    bool saving = true, readFails = false, havePolicy = true;
    unsigned reads = 0;
    std::uint64_t closingTime = 1700000001000ULL;
    enum class ReceiptEdit { None, Replaced, Removed, Created, Unreadable };
    ReceiptEdit lateReceiptEdit = ReceiptEdit::None;
    unsigned receiptReads = 0;
    bool lateReceiptObserved = false;
    bool haveProof = true, closingProducerCurrent = true;
    unsigned producerChecks = 0;
    std::optional<bool> openedStatusOnly;
    unsigned resolved = 0, verifiedImages = 0;
} state;
static std::uint64_t statusClockMs() { return state.closingTime; }
struct SettingsProducer {
    explicit SettingsProducer(const std::wstring& path,bool statusOnly=false) {
        if(!path.empty())state.openedStatusOnly=statusOnly;
    }
    bool current() const {
        ++state.producerChecks;
        return state.closingProducerCurrent;
    }
    bool live() const { return true; }
    const std::uint64_t birth100ns = 116444736000000000ULL + 1699999990ULL * 10000000ULL;
};
struct SensorJournalOperations {
    std::wstring destination, executable;
    bool verifiedLegacy = false;
    static constexpr auto supportsFallbacks = ymcc::hwinfo::SensorJournalOperations::supportsFallbacks;
    explicit SensorJournalOperations(std::wstring path) : destination(std::move(path)) {}
    bool verified() const { ++fixture::state.verifiedImages; return true; }
    static bool preferencesEnabled(const std::vector<Entry>& validated) {
        return ymcc::hwinfo::SensorJournalOperations::preferencesEnabled(validated);
    }
    std::optional<std::string> read(const std::string& kind) {
        if (kind != sensorPolicyKey) return {};
        auto& scenario = fixture::state;
        ++scenario.receiptReads;
        const auto stable = [&] { return encodeSensorPolicy(SensorPolicy{scenario.saving,false,false}, destination); };
        if (scenario.reads >= 2 && scenario.lateReceiptEdit != State::ReceiptEdit::None) {
            scenario.lateReceiptObserved = true;
            switch (scenario.lateReceiptEdit) {
            case State::ReceiptEdit::Replaced: return stable() + " ";
            case State::ReceiptEdit::Removed: return {};
            case State::ReceiptEdit::Created: return encodeSensorPolicy(SensorPolicy{scenario.saving,false,true}, destination);
            case State::ReceiptEdit::Unreadable: throw Error(8, "fixture receipt could not be read");
            case State::ReceiptEdit::None: break;
            }
        }
        return scenario.havePolicy ? std::optional{stable()} : std::nullopt;
    }
    SensorState stateForSensor() const { return {true, fixture::state.saving ? 0u : 1u}; }
    SensorState state(const std::wstring&) const { return stateForSensor(); }
    std::vector<std::wstring> configuredItems(const std::wstring&) const { return {}; }
};
static std::wstring settingsPath(const std::wstring& path = {}) {
    return path.empty() ? L"C:\\Fixture\\HWiNFO64.exe" : path;
}
static std::wstring resolve(const std::wstring& path) {
    ++state.resolved;
    return settingsPath(path);
}
static bool policyB850m() { return false; }
static bool sensorCandidate(const std::wstring&) { return true; }
static std::optional<std::string> readBytes(const std::wstring&, unsigned, bool) {
    if (++state.reads == 1) return state.first;
    if (state.readFails) throw Error(8, "fixture read failure");
    return state.later;
}
static std::optional<Proof> sharedProof(unsigned, SensorRuntimeCheck* runtime, bool*, ProducerPublicationCutoff* cutoff) {
    if (!cutoff || cutoff->birth100ns != SettingsProducer(L"").birth100ns)
        throw Error(8, "Status did not bind the producer to the map lookup");
    if (!state.haveProof) return {};
    if (runtime) runtime->result = SensorRuntime::Suppressed;
    Proof proof;
    proof.poll = 1700000000ULL;
    proof.layout.back() = 3000;
    return proof;
}
${statusBody.replace('proof=sharedProof(', 'proof=fixture::sharedProof(').replace('clockMs()', 'statusClockMs()')}

int run(const char* output) {
    const std::string inputs = "SensorsSM=1\r\nPresentMon=1\r\nSensorAveragingInterval=0\r\n";
    const std::string settings = "[Settings]\r\nSensorInterval=3000\r\nSmartScanRate=5000\r\nEcScanRate=5000\r\n";
    const std::string initial = settings + inputs + "RememberPreferences=1\r\n";
    const std::string disabledPrefs = settings + inputs + "RememberPreferences=0\r\n";
    const std::string equivalent = "[sEtTiNgS]\n presentmon = 1\n sensoraveraginginterval=0\n"
        "ecscanrate=5000\n rememberpreferences = 1\n sensorssm=1\n smartscanrate=5000\n sensorinterval=3000\n";
    const std::string changedInterval = "[Settings]\r\nSensorInterval=1000\r\nSmartScanRate=1000\r\nEcScanRate=1000\r\n" + inputs;
    const std::string changedEc = "[Settings]\r\nSensorInterval=3000\r\nSmartScanRate=5000\r\nEcScanRate=3000\r\n" + inputs;
    Json cases = Json::array();
    bool all = true;
    const auto runCase = [&](const char* name, State scenario, Json saving, bool inputsCurrent,
                             const char* policy, unsigned reads, bool probe = false, unsigned runtimePeriod = 3000,
                             unsigned expectedReceiptReads = 0, unsigned expectedProducerChecks = 1) {
        state = std::move(scenario);
        const auto result = monitorSettingsStatusReadback(L"C:\\Fixture\\HWiNFO64.exe", probe, nullptr, !probe);
        const bool ok = result.at("sensorSaving") == saving && result.at("monitorInputsConfirmed") == inputsCurrent &&
            result.at("sensorCheckNeeded") == saving.is_null() && result.at("runtimePeriodMs") == runtimePeriod &&
            result.at("sensorPolicy") == policy && state.reads == reads && state.receiptReads <= 2 &&
            (expectedReceiptReads == 0 || state.receiptReads == expectedReceiptReads) &&
            state.producerChecks == expectedProducerChecks && state.openedStatusOnly == !probe &&
            (state.lateReceiptEdit == State::ReceiptEdit::None || state.lateReceiptObserved);
        all = all && ok;
        cases.push_back({{"name",name},{"ok",ok},{"reads",state.reads},{"receiptReads",state.receiptReads},
            {"lateReceiptObserved",state.lateReceiptObserved},{"producerChecks",state.producerChecks},{"status",result}});
    };
    runCase("stable ON", {initial,initial}, true, true, "budget-on", 2);
    runCase("stable OFF", {initial,initial,false}, false, true, "budget-off", 2);
    runCase("unrelated INI edit", {initial,initial+"WindowPosition=42\r\n"}, true, true, "budget-on", 2);
    runCase("case order and whitespace changes preserve verified settings", {initial,equivalent},
        true, true, "budget-on", 2);
    runCase("case-insensitive duplicate preference invalidates closing INI", {initial,initial+"rEmEmBeRpReFeReNcEs=1\r\n"},
        nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("repeated settings section invalidates closing INI", {initial,initial+"[settings]\r\nWindowPosition=42\r\n"},
        nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("input-only drift", {initial,settings}, true, false, "budget-on", 2);
    runCase("policy drift during ON readback", {initial,disabledPrefs}, nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("global period drift during OFF readback", {initial,changedInterval,false}, nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("EC-only period drift while global proof still matches", {initial,changedEc}, nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("explicit probe with input drift and disabled preferences", {settings,disabledPrefs}, nullptr, false, "unconfirmed-sensor-config-drift", 2, true);
    runCase("file removed during status", {initial,{}}, nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("file malformed during status", {initial,"[Settings]\r\ninvalid\r\n"}, nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("file unreadable during status", {initial,initial,true,true}, nullptr, false, "unconfirmed-sensor-config-drift", 2);
    runCase("unconfigured status with unqualified monitor inputs", {settings,settings,true,false,false},
        nullptr, false, "budget-unconfigured", 1);
    runCase("ON just before publication expiry", {initial,initial,true,false,true,0,1700000005999ULL},
        true, true, "budget-on", 2);
    runCase("ON expires at the closing read", {initial,initial,true,false,true,0,1700000006000ULL},
        nullptr, false, "unconfirmed-sensor-runtime", 2, false, 0);
    runCase("OFF expires at the closing read", {initial,initial,false,false,true,0,1700000006000ULL},
        nullptr, false, "unconfirmed-sensor-runtime", 2, false, 0);
    runCase("explicit probe expires at the closing read", {initial,initial,true,false,true,0,1700000006000ULL},
        nullptr, false, "unconfirmed-sensor-runtime", 2, true, 0);
    runCase("unmanaged configuration cannot confirm inputs from expired proof", {initial,initial,true,false,false,0,1700000006000ULL},
        nullptr, false, "budget-unconfigured", 2, false, 0);
    runCase("clock rollback within the future tolerance", {initial,initial,true,false,true,0,1699999999000ULL},
        true, true, "budget-on", 2);
    runCase("clock rollback exceeds the future tolerance", {initial,initial,true,false,true,0,1699999998999ULL},
        nullptr, false, "unconfirmed-sensor-runtime", 2, false, 0);
    runCase("fresh publication confirms ON again", {initial,initial}, true, true, "budget-on", 2);
    using ReceiptEdit = State::ReceiptEdit;
    runCase("ON receipt replaced during final INI read", {initial,initial,true,false,true,0,1700000001000ULL,ReceiptEdit::Replaced},
        nullptr, true, "unconfirmed-sensor-preference-drift", 2, false, 3000, 2);
    runCase("OFF receipt removed during final INI read", {initial,initial,false,false,true,0,1700000001000ULL,ReceiptEdit::Removed},
        nullptr, true, "unconfirmed-sensor-preference-drift", 2, false, 3000, 2);
    runCase("a probe observes a new prepared receipt after final INI read", {initial,initial,true,false,false,0,1700000001000ULL,ReceiptEdit::Created},
        nullptr, true, "unconfirmed-sensor-preference-drift", 2, true, 3000, 2);
    runCase("late receipt read failure leaves the producer publication available", {initial,initial,true,false,true,0,1700000001000ULL,ReceiptEdit::Unreadable},
        nullptr, true, "unconfirmed-sensor-preferences", 2, false, 3000, 2);
    runCase("stable readback confirms ON after a receipt conflict", {initial,initial}, true, true, "budget-on", 2, false, 3000, 2);
    State noProofUnconfigured{initial,initial,true,false,false};
    noProofUnconfigured.haveProof = false;
    runCase("no publication or saving receipt needs no closing producer scan", noProofUnconfigured,
        nullptr, false, "budget-unconfigured", 1, false, 0, 1, 0);
    State noProofUnsupported{disabledPrefs,disabledPrefs};
    noProofUnsupported.haveProof = false;
    runCase("disabled preferences and no publication need no closing producer scan", noProofUnsupported,
        nullptr, false, "budget-on", 1, false, 0, 1, 0);
    State noProofSaving{initial,initial};
    noProofSaving.haveProof = false;
    runCase("pending saving readback still verifies the producer without a map", noProofSaving,
        nullptr, false, "unconfirmed-sensor-runtime", 1, false, 0, 1);
    noProofSaving.closingProducerCurrent = false;
    runCase("retired producer still clears an attempted saving readback without a map", noProofSaving,
        nullptr, false, "unconfirmed-sensor-producer", 1, false, 0, 1);
    State unconfiguredWithProof{initial,initial,true,false,false};
    unconfiguredWithProof.closingProducerCurrent = false;
    runCase("unconfigured status cannot keep a retired producer's period", unconfiguredWithProof,
        nullptr, false, "budget-unconfigured", 2, false, 0, 1);
    for (bool probe : {false,true}) for (bool explicitImage : {false,true}) {
        state = State{initial,initial};
        const auto path = explicitImage ? settingsPath() : std::wstring{};
        const auto result = fixture::monitorSettingsStatus(path,probe);
        const bool ok = state.openedStatusOnly == !explicitImage && state.producerChecks == 1 &&
            state.resolved == unsigned(probe) && state.verifiedImages == unsigned(probe) &&
            state.reads == 2 && result.at("sensorSaving") == true && result.at("monitorInputsConfirmed") == true;
        all = all && ok;
        const auto name = std::string(probe ? "probe" : "status") + (explicitImage ? " explicit image" : " default image");
        cases.push_back({{"name",name},{"ok",ok},{"status",result}});
    }
    std::ofstream(output) << Json{{"ok",all},{"cases",cases}}.dump(2);
    return all ? 0 : 1;
}
}
int main(int argc, char** argv) { return argc == 2 ? fixture::run(argv[1]) : 2; }
`;

const explicit = process.env.YMCC_HWINFO_INI_DRIFT_OUT;
const runFixture = receiptDir => withHwinfoFixtureOutput(undefined, 'saving-ini-drift', (out, inherited) => {
    const env = calibrationFixtureChildEnvironment(out, inherited);
    for (const key of Object.keys(env)) {
        if (/^(CL|_CL_|LINK|_LINK_|VSCMD_DEBUG|NODE_OPTIONS|NODE_V8_COVERAGE|NODE_COMPILE_CACHE)$/i.test(key)) delete env[key];
    }
    const file = name => `${out}/${name}`;
    fs.writeFileSync(file('status.cpp'), fixture, { flag: 'wx' });
    const bat = file('build.cmd');
    fs.writeFileSync(bat, calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat') +
        `cl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE /I"${root}/native" status.cpp /Fe:status.exe /link advapi32.lib shell32.lib ole32.lib\r\nexit /b %ERRORLEVEL%\r\n`);
    const save = (name, content) => {
        if (receiptDir) fs.writeFileSync(`${receiptDir}/${name}`, content, { flag: 'wx' });
    };
    const execute = (exe, args) => spawnSync(exe, args, { cwd: out, env, windowsHide: true, encoding: 'utf8', timeout: 60000 });
    const build = execute('cmd.exe', ['/d', '/c', 'build.cmd']);
    save('build.log', (build.stdout ?? '') + (build.stderr ?? ''));
    assert.ifError(build.error);
    assert.equal(build.status, 0, (build.stdout ?? '') + (build.stderr ?? ''));
    const run = execute(file('status.exe'), [file('RAW.json')]);
    save('run.log', (run.stdout ?? '') + (run.stderr ?? ''));
    assert.ifError(run.error);
    assert(fs.existsSync(file('RAW.json')), `Native replay exited ${run.status} before reporting its cases`);
    const raw = fs.readFileSync(file('RAW.json'));
    save('RAW.json', raw);
    const result = JSON.parse(raw);
    const sha = input => createHash('sha256').update(input).digest('hex');
    const receipt = { ok: result.ok, checks: result.cases.length, failed: result.cases.filter(row => !row.ok),
        managerSha256: sha(header), statusBodySha256: sha(statusBody), nativeExit: run.status };
    save('RESULT.json', JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ checks: receipt.checks, failed: receipt.failed.map(row => row.name), nativeExit: run.status }));
    assert.equal(run.status, 0);
    assert.equal(result.cases.length, 37);
    assert.equal(new Set(result.cases.map(row => row.name)).size, result.cases.length);
    assert.equal(result.cases.filter(row => row.lateReceiptObserved).length, 4);
    assert(result.ok && result.cases.every(row => row.ok));
    assert.equal(fs.readFileSync(owningHeader, 'utf8'), header, 'Production status source changed during the fixture');
});

if (explicit) {
    withHwinfoFixtureOutput(explicit, 'saving-ini-drift-receipt', receiptDir => {
        assert.equal(fs.readdirSync(receiptDir).length, 0, 'Saving INI fixture receipt directory must be empty');
        runFixture(receiptDir);
    });
} else {
    runFixture(null);
}
