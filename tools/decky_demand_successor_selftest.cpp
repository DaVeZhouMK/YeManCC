#include "steam_ui_mode_observer.h"
#include <iostream>

namespace {
using namespace ymcc::steamui;
using namespace ymcc::sleeppower;
std::atomic<std::uint64_t> notification;

int __cdecl readPower(SharedPowerV1* out, std::uint32_t bytes) {
    if (bytes != sizeof(*out)) return 0;
    *out = {};
    out->generation = 7;
    out->observedNotificationSequence = notification.load();
    out->flags = kKnown | kHardwareAllowed;
    return 1;
}

struct Event {
    HANDLE handle = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    ~Event() { if (handle) CloseHandle(handle); }
    bool wait(DWORD budget) const { return WaitForSingleObject(handle, budget) == WAIT_OBJECT_0; }
    void set() const { SetEvent(handle); }
};

Event* peerEntered = nullptr;
Event* peerRelease = nullptr;
std::atomic<unsigned> peerCalls;
unsigned long long readPeer() {
    if (++peerCalls == 2) {
        peerEntered->set();
        if (!peerRelease->wait(2000)) return 0;
    }
    return 31;
}

bool lateReady(bool alreadyDispatched) {
    Event entered, release, firstPublished, settled;
    if (!entered.handle || !release.handle || !firstPublished.handle || !settled.handle) return false;
    peerEntered = &entered; peerRelease = &release; peerCalls = 0;
    notification = 20;
    std::atomic<unsigned> reads{0};
    std::atomic<bool> acceptedRead{false}, retiredRead{false};
    ModeObserver observer;
    const ymcc::steamsession::Session session{L"G:\\InertSteam",41,123,57};
    ModeObserverConfig config;
    config.debounceMs = 10;
    config.minimumGapMs = 120;
    config.admissionPowerReader = &readPower;
    if (!alreadyDispatched) config.readDeckyPeerRevision = &readPeer;
    config.readOwned = [&](const auto&, const auto& current) -> ModeJson {
        if (++reads == 2) {
            if (alreadyDispatched) {
                entered.set();
                retiredRead = release.wait(2000) && !current();
            } else acceptedRead = notification == 21 && current();
            settled.set();
        }
        return {{"mode","bigpicture"},{"known",true},{"running",true},{"pid",session.pid},
                {"birth",std::to_string(session.created)}};
    };
    config.changed = [&](const auto&, const auto&) { firstPublished.set(); };
    if (!observer.initialize(std::move(config))) return false;
    observer.setDemand(ModeConsumer::Decky, true);
    observer.observeSteam(session);
    SharedPowerV1 original, latest;
    const bool wasHeld = firstPublished.wait(1500) && capturePower(&readPower, original) &&
        observer.requestDeckyResumeRefresh(session, original) && entered.wait(2000);
    ++notification;
    const bool refreshed = wasHeld && capturePower(&readPower, latest) &&
        observer.refreshQueuedDeckyResume(session, latest);
    release.set();
    const bool finished = refreshed && settled.wait(1000);
    Sleep(250); // At least two ordinary read gaps: no replay/duplicate may enter.
    observer.shutdown();
    return finished && reads == 2 && (alreadyDispatched ? retiredRead.load() : acceptedRead.load());
}

bool latePublication(bool change, bool beforeCss = false) {
    Event first, revoked, fresh;
    std::atomic<unsigned> reads{0}, staleCalls{0}, freshCalls{0};
    std::atomic<unsigned> staleCss{0}, freshCss{0};
    std::atomic<unsigned> stalePage{0}, freshPage{0};
    std::atomic<bool> pending{false};
    notification = 30;
    ModeObserver observer;
    const ymcc::steamsession::Session session{L"G:\\InertSteam",41,123,57};
    ModeObserverConfig config;
    config.debounceMs = 10;
    config.minimumGapMs = 100;
    config.admissionPowerReader = &readPower;
    config.read = [&](const auto&) {
        ++reads;
        if (!change && reads == 2)
            pending = observer.passiveSnapshot(session).value("reason",std::string{}) == "shared-mode-pending";
        if (beforeCss && reads == 2) { ++notification; revoked.set(); }
        return ModeJson{{"mode","bigpicture"},{"known",true},{"running",true},{"pid",session.pid},
            {"birth",std::to_string(session.created)},{"deckyBackendConnected",change && reads == 1},
            {"deckyBackendState",change && reads == 1 ? "socket-open" : "socket-closed"},{"sample",reads.load()}};
    };
    config.changedWithTrigger = [&](const auto&,const ModeJson& result,const char* trigger){
        if (reads == 1) first.set();
        else if (reads == 2) ++staleCalls;
        else if (change && reads == 3 && result.at("sample") == 3 && trigger) { ++freshCalls; fresh.set(); }
    };
    config.cssBigPicturePublished = [&](const auto&,const auto&,const auto&,bool stable) {
        if (beforeCss && reads == 2) ++staleCss;
        if (!beforeCss && stable != change && reads == 2) { ++notification; revoked.set(); }
        if (reads == 3 && stable != change) ++freshCss;
    };
    config.stableBigPicture = [&](const auto&) {
        if (reads == 2) ++staleCalls;
        if (!change && reads == 3) ++freshCalls;
    };
    config.settled = [&](const auto&) {
        if (reads == 2) ++stalePage;
        if (reads == 3) { ++freshPage; fresh.set(); }
    };
    if (!observer.initialize(std::move(config))) return false;
    observer.setDemand(ModeConsumer::Css,true);
    observer.setDemand(ModeConsumer::Decky,true);
    observer.observeSteam(session);
    const auto published = [&] {
        if (!beforeCss) return true;
        const auto limit = GetTickCount64() + 1500;
        do {
            if (observer.snapshot(session).value("sample",0) == 2) return true;
            Sleep(5);
        } while (GetTickCount64() < limit);
        return false;
    };
    const bool completed = first.wait(1500) && observer.requestRefresh(session,!change) && revoked.wait(1500) && published() &&
        observer.requestRefresh(session,false) && fresh.wait(1500);
    observer.shutdown();
    std::cout << (change ? "changed" : "stable") << " reads=" << reads << " stale=" << staleCalls << " fresh=" << freshCalls << '\n';
    if (beforeCss) std::cout << "CSS stale=" << staleCss << " fresh=" << freshCss << '\n';
    if (!change) std::cout << "page pending=" << pending << " stale=" << stalePage << " fresh=" << freshPage << '\n';
    return completed && reads == 3 && staleCalls == 0 && freshCalls == 1 && staleCss == 0 && freshCss == 1 &&
        stalePage == 0 && (change ? freshPage == 0 : pending && freshPage == 1);
}

bool doubleWake(bool reconnect) {
    Event first, revokedOnce, revokedTwice, delivered, settled;
    std::atomic<unsigned> reads{0}, changes{0}, stableCalls{0};
    notification = 40;
    const ymcc::steamsession::Session session{L"G:\\InertSteam",41,123,57};
    ModeObserver observer;
    ModeObserverConfig config;
    config.debounceMs = 10;
    config.minimumGapMs = 100;
    config.admissionPowerReader = &readPower;
    config.read = [&](const auto&) {
        const auto sample = ++reads;
        const bool connected = sample == 1 || (reconnect && sample >= 4);
        return ModeJson{{"mode","bigpicture"},{"known",true},{"running",true},{"pid",session.pid},
            {"birth",std::to_string(session.created)},{"deckyBackendConnected",connected},
            {"deckyBackendState",connected ? "socket-open" : "socket-closed"},{"sample",sample}};
    };
    config.cssBigPicturePublished = [&](const auto&,const ModeJson& value,const auto&,bool) {
        if (value.at("sample") == 2) { ++notification; revokedOnce.set(); }
        if (value.at("sample") == 3) { ++notification; revokedTwice.set(); }
    };
    config.changedWithTrigger = [&](const auto&,const ModeJson& value,const char* trigger) {
        if (value.at("sample") == 1) { first.set(); return; }
        ++changes;
        if (value.at("sample") == 4 && value.at("deckyBackendConnected") == reconnect &&
            trigger && std::string_view(trigger) == (reconnect ? "backend-connection" : "power-recheck"))
            delivered.set();
    };
    config.stableBigPicture = [&](const auto&) {
        ++stableCalls;
        if (reads == 5) settled.set();
    };
    if (!observer.initialize(std::move(config))) return false;
    observer.setDemand(ModeConsumer::Css,true);
    observer.setDemand(ModeConsumer::Decky,true);
    observer.observeSteam(session);
    const auto refresh = [&](Event& event) { return observer.requestRefresh(session,false) && event.wait(1500); };
    const bool completed = first.wait(1500) && refresh(revokedOnce) && refresh(revokedTwice) &&
        refresh(delivered) && refresh(settled);
    observer.shutdown();
    const bool passed = completed && reads == 5 && changes == 1 && stableCalls == 1;
    std::cout << (passed ? "PASS" : "FAIL") << " double wake reconnect=" << reconnect
              << " reads=" << reads << " changes=" << changes << " stable=" << stableCalls << '\n';
    return passed;
}

enum class Boundary { Reopen, CssOnly, Notification, NoDemand, PublicRequest, CurrentJoin };
bool check(Boundary boundary, bool wake) {
    Event entered, release, successor, finished;
    if (!entered.handle || !release.handle || !successor.handle || !finished.handle) return false;
    std::atomic<unsigned> reads{0};
    std::atomic<bool> retired{false}, stalePublished{false};
    notification = 20;
    ModeObserver observer;
    const ymcc::steamsession::Session session{L"G:\\InertSteam",41,123,57};
    ModeObserverConfig config;
    config.debounceMs = 10;
    config.minimumGapMs = 100;
    config.admissionPowerReader = &readPower;
    config.readOwned = [&](const auto&, const auto& current) -> ModeJson {
        auto payload = ModeJson{{"mode","bigpicture"},{"known",true},{"running",true},{"pid",session.pid},
            {"birth",std::to_string(session.created)},{"deckyClientVerified",false}};
        const auto attempt = ++reads;
        if (attempt == 2) {
            entered.set();
            retired = release.wait(2000) && !current();
            payload["deckyClientVerified"] = true;
            finished.set();
        } else if (attempt == 3) {
            if (!current()) return {};
            successor.set();
        }
        return payload;
    };
    config.cssBigPicturePublished = [&](const auto&, const auto& value, const auto&, bool) {
        if (value.value("deckyClientVerified", false)) stalePublished = true;
    };
    if (!observer.initialize(std::move(config))) return false;
    observer.setDemand(ModeConsumer::Css, true);
    observer.setDemand(ModeConsumer::Decky, true);
    observer.observeSteam(session);
    const auto start = GetTickCount64();
    std::uint64_t publication = 0;
    do {
        observer.snapshot(session, nullptr, nullptr, &publication);
        if (!publication) Sleep(5);
    } while (!publication && GetTickCount64() - start < 1500);
    SharedPowerV1 ready;
    if (!publication || reads != 1 || !capturePower(&readPower, ready)) return false;
    const bool requested = wake ? observer.requestDeckyResumeRefresh(session, ready) : observer.requestDeckyHealthRefresh(session, ready);
    if (!requested || !entered.wait(2000)) return false;
    if (boundary != Boundary::CurrentJoin) observer.setDemand(ModeConsumer::Decky, false);
    if (boundary == Boundary::Reopen || boundary == Boundary::Notification || boundary == Boundary::PublicRequest)
        observer.setDemand(ModeConsumer::Decky, true);
    if (boundary == Boundary::NoDemand) observer.setDemand(ModeConsumer::Css, false);
    if (boundary == Boundary::Notification) ++notification;
    if ((boundary == Boundary::PublicRequest || boundary == Boundary::CurrentJoin) &&
        !observer.requestPublicResumeRefresh(session, ready)) return false;
    release.set();
    const bool shouldRead = boundary == Boundary::Reopen || boundary == Boundary::CssOnly || boundary == Boundary::PublicRequest;
    const bool shouldRetire = boundary != Boundary::CurrentJoin;
    if (!finished.wait(1000)) return false;
    const bool didRead = successor.wait(shouldRead ? 1500 : 750);
    observer.shutdown();
    return didRead == shouldRead && retired == shouldRetire && stalePublished != shouldRetire && reads == (shouldRead ? 3u : 2u);
}
}

int main() {
    unsigned failures = 0;
    if (!latePublication(false)) ++failures;
    if (!latePublication(true)) ++failures;
    if (!latePublication(false,true)) ++failures;
    if (!latePublication(true,true)) ++failures;
    if (!doubleWake(false)) ++failures;
    if (!doubleWake(true)) ++failures;
    const auto run = [&](Boundary boundary, const char* label, bool wake = false) {
        const bool passed = check(boundary, wake);
        std::cout << (passed ? "PASS " : "FAIL ") << label << '\n';
        if (!passed) ++failures;
    };
    run(Boundary::Reopen, "Decky OFF/ON preserves same-Ready successor");
    run(Boundary::CssOnly, "Decky OFF preserves only remaining CSS demand");
    run(Boundary::Notification, "same-generation notification revokes automatic successor");
    run(Boundary::NoDemand, "Decky and CSS both OFF leave no successor");
    run(Boundary::Reopen, "Decky resume read retires across OFF/ON", true);
    run(Boundary::CssOnly, "Decky resume read retires with CSS still enabled", true);
    run(Boundary::PublicRequest, "public Ready does not join a retired Decky resume read", true);
    run(Boundary::CurrentJoin, "public Ready still joins a current Decky resume read", true);
    for (const bool dispatched : {false, true}) {
        const bool passed = lateReady(dispatched);
        std::cout << (passed ? "PASS " : "FAIL ") << (dispatched ?
            "late Ready never replays an already dispatched Decky read" :
            "late Ready reaches the Decky read reserved before peer capture") << '\n';
        if (!passed) ++failures;
    }
    return failures ? 1 : 0;
}
