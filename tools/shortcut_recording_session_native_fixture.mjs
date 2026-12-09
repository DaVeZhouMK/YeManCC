// Project the Native recorder with in-memory power, input and IPC leaves.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const out = process.argv[2];
assert.ok(out, 'Specify a new fixture source path');
const main = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const section = (first, last, from = 0) => {
  const start = main.indexOf(first, from);
  const end = main.indexOf(last, start + first.length);
  assert.ok(start >= from && end > start, first);
  return main.slice(start, end);
};
const session = section('struct ShortcutRecordingSession {', '\n\n');
const producer = section('static void emitShortcutRecordingInput(json data) {', 'static void gamepadRecordShortcutClick(');
const lifecycle = section('static json nativeShortcutRecordingSnapshot() {', '#ifndef YMCC_SHORTCUT_FIXTURE');
const receiver = section('    ipc_on("shortcut.recording.set",', '    // 模拟鼠标方案与统一开关。');
const sharedDelivery = section('    case kSharedPowerStateMessage: {', '    case kSleepPowerForwardMessage:');
const win5Branch = section('    if (recording) {', '    for (const auto& rule', main.indexOf('static void win5MenuShortcutConsume() {'));
assert.match(main, /if \(cmd == "shortcut\.recording\.set" \|\| cmd == "shortcut\.recording\.get"\) return false;/);

fs.writeFileSync(out, String.raw`
#include <Windows.h>
#include <Xinput.h>
#include <atomic>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <vector>
#include <json.hpp>
using json = nlohmann::json;
static unsigned publication=1, configWrites=0;
static bool eligible=true, vendor=false, revokeOnArm=false;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    unsigned revision;
    explicit PowerPolicyWriteScope(const json& args):revision(args.at("powerPublicationRevision").get<unsigned>()) {
        if (!publicationCurrent()) throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const { return revision==publication; }
};
struct GamepadSerialEvent { struct ConfigurationWrite { explicit ConfigurationWrite(bool) { ++configWrites; } }; };
static std::atomic<bool> g_exitRequested{false}, g_shortcutRecordingActive{false}, g_oemKeyHooksActive{true};
static std::atomic<unsigned> g_oemShortcutEdgeEpoch{0};
static constexpr uint64_t oemBit=1ull<<30;
static std::atomic<uint64_t> g_shortcutRecordingOemMask{0};
static uint64_t g_shortcutRecordingMask=0, displayed=0;
static bool g_shortcutRecordingAwaitNeutral=false;
static WORD g_curW=0;
static XINPUT_GAMEPAD g_curPad{};
static json events=json::array();
static uint64_t nativeOemKeyMask(bool) { return displayed; }
static uint64_t gamepadShortcutRecordingMask(WORD w, const XINPUT_GAMEPAD&) { return w; }
static auto gamepadOemPressedKeys(uint64_t mask) { return mask&oemBit?std::vector<std::string>{"m1"}:std::vector<std::string>{}; }
static void ipc_emit(const char* name, json data) { events.push_back({{"name",name},{"data",std::move(data)}}); }
static bool gamepadUiInputEligible() { return eligible; }
static bool customSteamLibraryInputSuppressed() { return false; }
static uint64_t nativeShortcutRecordingCatalogMask() { return oemBit; }
static void win5MenuRecordingDiagnostic(const char*, const char*) {}
static void nativeOemKeyboardConsumePublish() {}
static void oemVendorStackRecordingRequest(bool active) { vendor=active; if (active && revokeOnArm) ++publication; }
static json oemVendorStackRecordingSnapshot() { return {{"requested",vendor}}; }
${session}
${producer}
${lifecycle}
static std::map<std::string,std::function<json(const json&)>> ipc;
static void ipc_on(const char* cmd, std::function<json(const json&)> fn) { ipc[cmd]=std::move(fn); }
static void registerRecording() {
${receiver}
}
namespace ymcc::win5Menu { static constexpr auto keyId="win5-menu-fixture"; }
static void qualifiedWin5RecordingBranch(bool recording) {
${win5Branch}
}
static const HWND g_hwnd=reinterpret_cast<HWND>(1);
static constexpr int kSharedPowerStateMessage=1;
static void sleepPowerProjectionPostConsumed(WPARAM) {}
static void retireRevokedRuntimePresentation(HWND) {}
static void retireShowingFileDialog(HWND) {}
static void projectSharedPowerLifecycle(HWND) {}
static void inputCaptureSensorThreadRecoverReturned(HWND) {}
static void reconcileTaskbarLayoutPower() {}
static void reconcileWebViewPostShowPower() {}
static void reconcileWebViewRecoveryActionPower() {}
static bool reconcileWebViewRecoveryWatchdog(bool) { return true; }
static void reconcileBrowserProfileRecovery() {}
static void reconcileRuntimeWebViewRecovery() {}
static void reconcileRuntimeWebViewDocument() {}
static void reconcileRuntimeWebViewReveal() {}
static void reconcileWebViewProcessFailure() {}
static int sharedPowerMessage(HWND h, WPARAM w) {
    switch (kSharedPowerStateMessage) {
${sharedDelivery}
    }
    return -1;
}
static json start(const char* id,unsigned revision) {
    return ipc.at("shortcut.recording.set")({{"active",true},{"session",id},{"powerScope",{1,0,1}},{"powerPublicationRevision",revision}});
}
static json stop(const char* id) { return ipc.at("shortcut.recording.set")({{"active",false},{"session",id}}); }
static json status(const char* id) { return ipc.at("shortcut.recording.get")({{"session",id}}); }
static void check(bool ok, const char* name) {
    std::cout << (ok?"PASS ":"FAIL ") << name << std::endl;
    if (!ok) std::exit(1);
}
int main() {
    registerRecording();
    check(start("old",0)["reason"]=="power-transition"&&!vendor,"stale proof cannot arm");
    eligible=false;
    check(start("old",publication)["reason"]=="ymcc-foreground-owner-required"&&!vendor,"foreground ownership required");
    eligible=true;
    check(start("old",publication)["session"]=="old"&&vendor&&g_shortcutRecordingAwaitNeutral,"arm binds session and waits for neutral");
    gamepadRecordShortcutChord(0);
    gamepadRecordShortcutChord(XINPUT_GAMEPAD_A);
    check(events.size()==1&&events[0]["data"]["session"]=="old","ordinary producer tags receipt");
    gamepadRecordShortcutChord(0);
    qualifiedWin5RecordingBranch(true);
    check(events.size()==3&&events.back()["data"]["session"]=="old","qualified Win5 branch tags receipt");
    ++publication;
    events.clear();
    displayed=oemBit;
    gamepadRecordShortcutChord(oemBit);
    gamepadRecordShortcutChord(0);
    displayed=0;
    qualifiedWin5RecordingBranch(true);
    check(events.empty(),"expired permit blocks both input producers before notice");
    displayed=oemBit;
    sharedPowerMessage(nullptr,0);
    check(g_shortcutRecordingActive&&events.empty(),"non-owner window cannot retire recorder");
    sharedPowerMessage(g_hwnd,0);
    check(!g_shortcutRecordingActive&&!vendor&&g_shortcutRecordingOemMask==0&&events.size()==1&&
        events[0]["name"]=="shortcut.recording.stopped"&&events[0]["data"]==json{{"session","old"},{"reason","power-transition"}},
        "shared Native publication retires only original session and does not flush OEM");
    sharedPowerMessage(g_hwnd,0);
    check(events.size()==1,"duplicate shared message cannot stop retired session again");
    displayed=0;
    check(start("fresh",publication)["session"]=="fresh","fresh proof can start a new session");
    sharedPowerMessage(g_hwnd,0);
    const auto revision=configWrites;
    check(stop("old")["reason"]=="recording-session-mismatch"&&status("old")["active"]==false&&
        status("fresh")["session"]=="fresh"&&vendor&&revision==configWrites,"late shared wake, old stop and old query preserve fresh session");
    gamepadRecordShortcutChord(0);
    displayed=oemBit;
    events.clear();
    nativeShortcutRecordingStop(true,"focus-lost");
    check(events.size()==3&&events[1]["data"]["session"]=="fresh"&&events[1]["data"]["released"]==true&&
        events[2]["data"]==json{{"session","fresh"},{"reason","focus-lost"}},"ordinary focus loss flushes OEM before matching stopped");
    displayed=0;
    check(start("explicit",publication)["active"]==true&&stop("explicit")["reason"]=="stopped"&&!vendor,"matching explicit stop needs no Ready proof");
    revokeOnArm=true;
    check(start("raced",publication)["reason"]=="power-transition"&&!vendor&&!g_shortcutRecordingActive,
        "revocation during arming unwinds the partial recording");
}
`, { flag: 'wx' });
