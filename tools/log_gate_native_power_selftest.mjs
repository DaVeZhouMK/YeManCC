import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
function handler(name) {
  const marker = `    ipc_on("${name}", `;
  const start = source.indexOf(marker);
  const end = source.indexOf('\n    });', start);
  assert(start >= 0 && end > start);
  return source.slice(start + marker.length, end) + '\n}';
}
assert(process.argv[2], 'Provide a new fixture.cpp path');
writeFileSync(process.argv[2], String.raw`
#include <atomic>
#include <cassert>
#include <iostream>
#include <mutex>
#include <optional>
#include "json.hpp"
using nlohmann::json;
static std::mutex g_domainLogGateWriteMx;
static std::atomic<bool> g_exitRequested, g_domainLogEnabled[2], g_fanLogEnabled, g_sensorDetailLogging;
static const std::wstring g_fanLogFile;
static unsigned revision, saves, effects;
static bool live;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args) {
        if (args.at("powerPublicationRevision") != revision) throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const { return live; }
};
static struct { void setGate(std::atomic<bool>& gate, bool value) { gate = value; ++effects; } } g_oemShortcutTrace;
static void domainLogsSaveConfig() { ++saves; }
static void domainLogGateRecord(const char*, bool) { ++effects; }
static bool sensorDetailLoggingGate() { return g_domainLogEnabled[1].load(); }
static void fanDiagnosticsApplyEnabled(bool value) { g_fanLogEnabled = value; ++effects; }
static void inputHostCostFlagSync() { ++effects; }
static std::string W2U(const std::wstring&) { return {}; }
int main() {
    const auto domain = ${handler('logs.domainSetEnabled')};
    const auto fan = ${handler('fanLog.setEnabled')};
    const json request{{"domain","virtual"},{"enabled",true},{"powerScope",{1,2,3}},{"powerPublicationRevision",4u}};
    const auto check = [&](const char* name, auto write) {
        revision = 4; live = true; g_exitRequested = false; saves = effects = 0;
        g_fanLogEnabled = g_sensorDetailLogging = false;
        g_domainLogEnabled[0] = g_domainLogEnabled[1] = false;
        const auto rejected = [&](const json& args) {
            const auto reply = write(args);
            assert(reply["ok"] == false && reply["reason"] == "power-transition");
            assert(saves == 0 && effects == 0 && !g_fanLogEnabled && !g_domainLogEnabled[0] && !g_domainLogEnabled[1]);
        };
        auto missing = request;
        missing.erase("powerPublicationRevision");
        rejected(missing);
        revision = 5; rejected(request); revision = 4;
        live = false; rejected(request); live = true;
        g_exitRequested = true; rejected(request); g_exitRequested = false;
        write(request);
        assert(saves == 1 && effects == 4 && g_fanLogEnabled && g_domainLogEnabled[0] && g_domainLogEnabled[1]);
        assert(g_sensorDetailLogging);
        std::cout << "PASS " << name << " (missing, old, retired, exit, current)\n";
    };
    check("domain", domain);
    check("fan", fan);
    live = false;
    assert(fan(json::object()).at("enabled") == true && saves == 1 && effects == 4);
    std::cout << "PASS read-only fan during retired publication\n";
}
`, { flag: 'wx' });
