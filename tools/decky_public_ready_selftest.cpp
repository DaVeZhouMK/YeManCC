#include <winsock2.h>
#include "decky_sidebar_runtime.h"
#include "decky_sidebar_diagnostics.h"
#include "steam_ui_mode_observer.h"
#include <iostream>
#include <deque>

namespace eventQueue {
using json=nlohmann::json;
std::mutex g_deckyEventMutex;
std::deque<json> g_deckyEvents;
bool g_deckyEventPosted=false;
unsigned posts=0, evictions=0;
constexpr int g_hwnd=1, WM_DECKY_MIRROR_EVENT=2;
bool PostMessageW(int,int,int,int) { ++posts; return true; }
void deckySidebarMirrorIngressFailure(const json&,const char*) { ++evictions; }
#include <post_event.inc>
bool test() {
    const auto update=[] { return deckySidebarPost("deckySidebar.updated",json::object()); };
    const json wallpaper={{"request",{{"command","wallpaper.context"}}}};
    if(!deckySidebarPost("deckySidebar.mirrorRequest",wallpaper))return false;
    for(int i=0;i<64;++i)if(!update())return false;
    std::cout<<"Decky update burst: queued="<<g_deckyEvents.size()<<" evicted="<<evictions<<" posts="<<posts<<"\n";
    if(evictions||posts!=1||g_deckyEvents.size()!=2||g_deckyEvents.front().at("data")!=wallpaper)return false;
    if(!deckySidebarPost("deckySidebar.updated",{{"enabled",false}})||!update()||
       !deckySidebarPost("steam.uiStateChanged",json::object())||!update()||
       !deckySidebarPost("deckySidebar.updated",json::object(),"metadata")||!update())return false;
    if(g_deckyEvents.size()!=8||g_deckyEvents[2].at("data").at("enabled")!=false||
       g_deckyEvents[6].at("data").at("bindingPacketKind")!="metadata")return false;
    g_deckyEvents.clear();g_deckyEventPosted=false;
    if(!update()||posts!=2||g_deckyEvents.size()!=1)return false;
    if(!deckySidebarPost("deckySidebar.mirrorRequest",wallpaper)||
       !deckySidebarPost("deckySidebar.safetyStop",{{"reason","fixture"}}))return false;
    for(int i=0;i<28;++i)
        if(!deckySidebarPost("deckySidebar.updated",{{"revision",i}}))return false;
    if(!update()||g_deckyEvents.size()!=32)return false;
    const auto full=g_deckyEvents;
    if(!update()||g_deckyEvents!=full||evictions||posts!=2)return false;
    // A true transition still follows the original full-queue priority.
    return deckySidebarPost("deckySidebar.updated",{{"enabled",false}})&&evictions==1&&
        g_deckyEvents.size()==32&&g_deckyEvents[1].at("event")=="deckySidebar.safetyStop"&&
        g_deckyEvents.back().at("data").at("enabled")==false;
}
}

namespace {
using Power = ymcc::sleeppower::SharedPowerV1;
using Session = ymcc::steamsession::Session;
std::atomic<bool> g_exitRequested{false};
struct { bool isolated = false; } g_aiFanMockSession;
bool current = true, acceptRequest = false;
Power live;
int __cdecl readReadyPower(Power* out, std::uint32_t bytes) {
    if (!current || bytes != sizeof(live)) return 0;
    *out = live;
    return 1;
}
unsigned waves = 0, queued = 0, reads = 0, checks = 0;
bool sharedPowerLifecycleCurrent(const Power&) { return current; }
bool deckySidebarResumeAfterIntent(const Power&, const char*) { ++waves; return acceptRequest; }
ymcc::steamui::ModeJson report;
void deckySidebarDiagnostic(const char* event, const ymcc::steamui::ModeJson& data, bool) {
    report = ymcc::deckydiag::record(event, data);
}
struct {
    bool enabled = true;
    bool exitFenced() const { return false; }
    bool isEnabled() const { return enabled; }
    struct State { bool enabled; };
    State snapshot() const { return {enabled}; }
    bool requestPreparationRefresh(uint64_t, const Power*) { return true; }
    bool requestBindingRefresh(uint64_t, const Power*) { return true; }
    bool requestLaunchAdmissionRefresh(bool, const void*, const Power*) { return true; }
    bool revokeAtCheck = false, refuse = false;
    ymcc::deckysidebar::ConnectionCheckNudge pending;
    bool requestConnectionCheck(bool, const Power* power) {
        ++checks;
        if (revokeAtCheck) current = false;
        return !refuse && pending.request(1, &readReadyPower, power);
    }
} g_deckySidebarRuntime;
struct {
    Session sessionSnapshot() const { return {L"InertSteam",41,123,57}; }
} g_steamSettingsObserver;
struct {
    bool reuse = false, revoke = false;
    bool refreshQueuedDeckyResume(const Session&, const Power&) { ++queued; return current; }
    bool requestDeckyResumeRefresh(const Session&, const Power&, std::string* epoch) {
        ++reads;
        if (revoke) current = false;
        if (reuse) *epoch = "cached";
        return acceptRequest;
    }
} g_steamModeObserver;
namespace first {
#include <first_ready.inc>
}
#include <public_ready.inc>
}

int main() {
    if(!eventQueue::test())return 24;
    std::cout << "PASS Decky event queue: adjacent empty updates preserve wallpaper, payloads and batch boundaries\n";
    Power& p = live;
    p.flags = ymcc::sleeppower::kKnown | ymcc::sleeppower::kHardwareAllowed;
    p.generation = 7;
    p.suspendSerial = 1;
    p.observedNotificationSequence = 10;
    const auto deliver = [&] { return deckySidebarRecheckPublicReady(p); };
    if (deliver() || waves != 1) return 1;
    acceptRequest = true;
    if (!deliver() || waves != 2) return 2;
    for (int i = 0; i < 32; ++i) if (!deliver()) return 3;
    if (queued != 32 || reads || checks || waves != 2) return 4;
    g_deckySidebarRuntime.enabled = false;
    if (!deliver() || queued != 32 || reads || checks || waves != 2) return 12;
    g_deckySidebarRuntime.enabled = true;
    ++p.suspendSerial;
    if (!deliver() || reads != 1 || checks || waves != 2) return 5;
    ++p.observedNotificationSequence;
    if (!deliver() || queued != 33) return 6;
    --p.observedNotificationSequence;
    if (!deliver() || queued != 33) return 7;
    ++p.suspendSerial;
    g_steamModeObserver.reuse = true;
    if (!deliver() || reads != 2 || checks != 1) return 8;
    Power taken;
    ++p.observedNotificationSequence;
    if (!deliver() || g_deckySidebarRuntime.pending.take(1, &readReadyPower, taken)) return 18;
    ++p.suspendSerial;
    g_steamModeObserver.reuse = false;
    g_steamModeObserver.revoke = true;
    acceptRequest = false;
    if (deliver() || reads != 3 || checks != 1) return 9;
    current = true;
    g_steamModeObserver.revoke = false;
    if (!deliver() || reads != 4 || checks != 2 || waves != 2) return 10;
    ++p.generation;
    acceptRequest = true;
    if (!deliver() || waves != 3 || reads != 4 || checks != 2) return 11;
    for (bool cached : {false, true}) {
        ++p.suspendSerial;
        const auto initialChecks = checks;
        const auto initialReads = reads;
        acceptRequest = g_steamModeObserver.reuse = cached;
        g_deckySidebarRuntime.revokeAtCheck = true;
        if (deliver() || checks != initialChecks + 1) return cached ? 14 : 13;
        g_deckySidebarRuntime.revokeAtCheck = false;
        current = true;
        ++p.observedNotificationSequence;
        if (!deliver() || checks != initialChecks + 2) return 15;
        if (!deliver() || checks != initialChecks + 2 || reads != initialReads + 2 || waves != 3) return 16;
        if (!g_deckySidebarRuntime.pending.take(1, &readReadyPower, taken) ||
            !ymcc::sleeppower::samePowerRevocation(taken, live) ||
            g_deckySidebarRuntime.pending.take(1, &readReadyPower, taken)) return 19;
    }
    ++p.suspendSerial;
    g_deckySidebarRuntime.refuse = true;
    if (!deliver() || !deliver() || checks != 7 || waves != 3) return 17;
    g_deckySidebarRuntime.refuse = false;
    for (int scenario : {0, 1, 2}) {
        ++p.generation;
        ++p.suspendSerial;
        acceptRequest = scenario != 0;
        g_steamModeObserver.reuse = scenario == 2;
        const bool fallback = scenario != 1;
        const auto initialChecks = checks;
        report = nullptr;
        if (!first::deckySidebarResumeAfterIntent(p, "public-ready") ||
            !report.contains("suspendSerial") || !report.contains("sharedReadAccepted") ||
            !report.contains("sharedReadReused") ||
            report.at("suspendSerial") != p.suspendSerial ||
            report.at("sharedReadAccepted") != acceptRequest ||
            report.at("sharedReadReused") != g_steamModeObserver.reuse ||
            report.at("connectionRequested") != fallback ||
            checks != initialChecks + unsigned(fallback) ||
            g_deckySidebarRuntime.pending.take(1, &readReadyPower, taken) != fallback) return 20 + scenario;
    }
    const auto invalid = ymcc::deckydiag::record("wake-connection-check",
        {{"suspendSerial",-1},{"sharedReadAccepted","yes"},{"sharedReadReused",1}});
    if (invalid.contains("suspendSerial") || invalid.contains("sharedReadAccepted") ||
        invalid.contains("sharedReadReused")) return 23;
    std::cout << "PASS Decky first Ready: refused, queued and reused read receipts match pending checks\n";
    std::cout << "PASS Decky public Ready: duplicate storm, second suspend, reuse, revocation and retry\n";
}
