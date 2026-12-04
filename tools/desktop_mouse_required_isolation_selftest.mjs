import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = path.resolve(import.meta.dirname, '..');
const [output, header = path.join(root, 'native/msi_native_foreground_isolation_runtime.h')] = process.argv.slice(2);
assert.ok(output, 'Expected an output directory');
const dir = path.resolve(output);
fs.mkdirSync(dir, { recursive: true });
const main = fs.readFileSync(path.join(root, 'native/main.cpp'), 'utf8');
const isolation = fs.readFileSync(header, 'utf8');
const supported = extract(isolation, 'nativeDesktopMouseSupported').code;
const state = extract(main, 'nativeDesktopMouseState').code;
const claim = extract(main, 'nativeDesktopMouseClaimOutput').code;
fs.writeFileSync(path.join(dir, 'fixture.cpp'), `
#include <windows.h>
#include "mouse_mode_policy.h"
#include <cstdio>
namespace ymcc::nativeForeground { enum class Profile { Gpd, Unsupported }; }
static auto profile = ymcc::nativeForeground::Profile::Gpd;
[[maybe_unused]] static auto nativeForegroundProfile() { return profile; }
static struct { std::string deviceClass; } g_machineIdentity;
static ymcc::mousePolicy::VirtualTakeover g_desktopMouseTakeover;
struct NativeDesktopMouseRequest {
    static constexpr int kFresh = 1, kOutputClaimed = 2;
    mutable std::atomic<int> input{0};
    bool topologyReady = true;
    bool startupTopologyReady() const noexcept { return topologyReady; }
};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest, g_nativeDesktopMouseRefreshed;
static bool nativeDesktopMouseRequestMatches(const NativeDesktopMouseRequest&) { return true; }
static bool nativeDesktopMouseRequestCurrent(const NativeDesktopMouseRequest&) { return true; }
static void nativeDesktopMouseInputChanged() {}
${supported}
${state}
${claim}
int main() {
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.GPDWin5";
    if (!nativeDesktopMouseSupported() || nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) {
        std::fputs("Win5 permits desktop mouse output without a lease\\n", stderr);
        return 1;
    }
    profile = ymcc::nativeForeground::Profile::Unsupported;
    if (!nativeDesktopMouseSupported() || nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) {
        std::fputs("Win5 falls back to unisolated output without a physical profile\\n", stderr);
        return 8;
    }
    profile = ymcc::nativeForeground::Profile::Gpd;
    const auto request = std::make_shared<NativeDesktopMouseRequest>();
    request->input = NativeDesktopMouseRequest::kFresh;
    g_nativeDesktopMouseRequest = request;
    if (nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) return 2;
    g_nativeDesktopMouseRefreshed = request;
    request->topologyReady = false;
    if (nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) return 3;
    request->topologyReady = true;
    if (nativeDesktopMouseState() != 2 || !nativeDesktopMouseClaimOutput()) return 4;
    g_desktopMouseTakeover.setOwned(true);
    if (nativeDesktopMouseClaimOutput()) return 5;
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.GPDWin4";
    if (nativeDesktopMouseSupported() || nativeDesktopMouseState() != 0) return 6;
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.SteamDeck";
    if (nativeDesktopMouseSupported() || nativeDesktopMouseState() != 0) return 7;
    return 0;
}
`);
const preamble = calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat', { boundInheritedPath: true });
fs.writeFileSync(path.join(dir, 'compile.cmd'), preamble +
  `cl /nologo /std:c++20 /utf-8 /DNOMINMAX /EHsc /W4 /WX /O2 /I"${root}/native" /I"${root}/deps/json" fixture.cpp /Fetest.exe\r\nexit /b %errorlevel%\r\n`);
const options = { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 90000 };
const build = spawnSync('cmd.exe', ['/d', '/c', 'compile.cmd'], options);
fs.writeFileSync(path.join(dir, 'compile.log'), (build.stdout ?? '') + (build.stderr ?? ''));
assert.equal(build.status, 0, build.error?.message ?? (build.stdout + build.stderr));
const key = 'YMCC_DESKTOP_MOUSE_EXCLUSIVE';
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== key));
const runs = [undefined, '0', '1', '', 'invalid'].map(value => {
  const run = spawnSync(path.join(dir, 'test.exe'), [], { ...options, env: value === undefined ? env : { ...env, [key]: value } });
  return { override: value ?? null, exit: run.status, error: run.error?.message ?? run.stderr.trim() };
});
fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(runs, null, 2));
assert.deepEqual(runs.map(run => run.exit), [0, 0, 0, 0, 0], JSON.stringify(runs));
console.log('PASS: Win5 requires the existing isolation claim with or without a legacy override');
