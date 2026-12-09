import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

// Emit a small MSVC fixture for the production lambda, with private paths and a controlled power port.
const out = process.argv[2];
assert(out, 'usage: node fan_log_clear_native_selftest.mjs <new-fixture.cpp>');
const source = readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
const start = source.indexOf('    ipc_on("fanLog.clear", ');
const end = source.indexOf('    ipc_on("fanLog.export", ', start);
assert(start >= 0 && end > start);
const handler = source.slice(start, end).trim();
assert(handler.startsWith('ipc_on("fanLog.clear", ') && handler.endsWith('});'));
const routing = source.slice(source.indexOf('static bool ipc_cmd_async('), source.indexOf('if (g_asyncMode <= 0) return false;'));
assert(routing.includes('if (cmd == "fanLog.clear" || cmd == "fanLog.export") return true;'));
writeFileSync(out, String.raw`
#include <atomic>
#include <cassert>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <optional>
#include "json.hpp"

using nlohmann::json;
namespace fs = std::filesystem;
static std::atomic<bool> g_exitRequested{false};
static std::mutex g_fanLogMtx;
static std::wstring root;
static unsigned probes, revokeAt, revision, pathReads;
static bool live;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args) {
        if (args.at("powerPublicationRevision") != revision) throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const { return live; }
};
static std::wstring yemancc_data_dir() { ++pathReads; return root; }
static std::wstring fan_host_state_dir() { return root + L"\\fan-host"; }
static std::string W2U(const std::wstring&) { return {}; }
namespace fspath {
static bool exists(const fs::path& path, std::error_code& ec) {
    const bool found = fs::exists(path, ec);
    if (++probes == revokeAt) live = false;
    return found;
}
}

int wmain(int argc, wchar_t** argv) {
    assert(argc == 2);
    root = argv[1];
    assert(fs::create_directory(root));
    assert(fs::create_directories(root + L"\\fan-host\\logs"));
    const fs::path paths[] = {root + L"\\fan-api.log", root + L"\\fan-host\\logs\\yeman-fan-host-runtime.log",
                             root + L"\\fan-host\\logs\\fan-host-fault.log", root + L"\\hardware-coordinator.log"};
    const auto clear = ` + handler.slice('ipc_on("fanLog.clear", '.length, -2) + String.raw`;
    const json ready{{"powerScope", {1, 2, 3}}, {"powerPublicationRevision", 4u}};
    const auto run = [&](const char* name, const json& args, unsigned readyRevision, bool initialLive,
                         unsigned revokeOnProbe, bool exit, unsigned expected, bool success, bool readsPaths) {
        for (const auto& path : paths) { std::ofstream file(path); file << "private-fixture"; assert(file.good()); }
        probes = pathReads = 0;
        revokeAt = revokeOnProbe;
        revision = readyRevision;
        live = initialLive;
        g_exitRequested = exit;
        const auto reply = clear(args);
        assert(reply.at("ok") == success && reply.at("cleared") == expected);
        assert((pathReads != 0) == readsPaths);
        if (!success) assert(reply.at("reason") == "power-transition");
        unsigned index = 0;
        for (const auto& path : paths) {
            std::ifstream input(path);
            assert(input.good());
            const std::string contents((std::istreambuf_iterator<char>(input)), {});
            assert(contents == (index++ < expected ? "" : "private-fixture"));
        }
        std::cout << "PASS " << name << '\n';
    };
    run("missing-permit", json::object(), 4, true, 0, false, 0, false, false);
    run("queued-in-old-ready", ready, 5, true, 0, false, 0, false, false);
    run("already-retired", ready, 4, false, 0, false, 0, false, false);
    run("shutdown", ready, 4, true, 0, true, 0, false, false);
    run("revoked-on-first-probe", ready, 4, true, 1, false, 0, false, true);
    run("revoked-after-first-truncate", ready, 4, true, 2, false, 1, false, true);
    run("current-ready", ready, 4, true, 0, false, 4, true, true);
}
`, { flag: 'wx' });
