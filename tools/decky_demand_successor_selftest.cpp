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
    return failures ? 1 : 0;
}
