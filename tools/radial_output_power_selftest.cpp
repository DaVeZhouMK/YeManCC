#include <atomic>
#include <optional>
#include <functional>
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>
#include "json.hpp"

using Json = nlohmann::json;
static bool SUCCEEDED(long value) { return value >= 0; }
struct View {
    std::vector<Json> posts;
    long PostWebMessageAsJson(const wchar_t* message) {
        const std::wstring wire(message);
        std::string ascii;
        for (const auto c : wire) ascii.push_back(static_cast<char>(c));
        posts.push_back(Json::parse(ascii));
        return 0;
    }
};
struct Fixture {
    struct State {
        bool closed = false, closing = false, ready = false;
        View* view = nullptr;
        int id = 1;
        std::string nonce = "wheel";
        Json payload = Json::object();
    };
    struct { std::function<bool()> powerCurrent; } config;
    std::shared_ptr<State> current = std::make_shared<State>();
    std::function<void()> onConversion;
    unsigned conversions = 0;
    std::wstring wide(const std::string& json) {
        ++conversions;
        if (onConversion) onConversion();
        return std::wstring(json.begin(), json.end());
    }
#include "actual-radial-send.inc"
#include "actual-radial-update.inc"
};
using json = Json;
using ULONGLONG = unsigned long long;
static std::atomic<bool> g_exitRequested{false}, g_inputReady{true};
static std::atomic<int> g_radialReadyDocument{1};
static bool g_radialEnabled = true;
static unsigned powerRevision = 1, levelCalls = 0, leases = 0;
static std::function<void()> afterLevel;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    unsigned revision;
    explicit PowerPolicyWriteScope(const json& args) : revision(args.at("powerPublicationRevision").get<unsigned>()) {
        if (!publicationCurrent()) throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const { return revision == powerRevision; }
};
struct HardwareWriteLease { explicit HardwareWriteLease(const char*) { ++leases; } };
static struct {
    bool admitsSystemLevel(int wheel, const std::string& nonce, bool) const { return wheel == 1 && nonce == "wheel"; }
} g_radialOverlay;
constexpr int YM_GUID_YEMAN_SCHEME = 1, YM_GUID_VIDEO_SUBGROUP = 2, YM_GUID_VIDEO_BRIGHTNESS = 3;
static std::string W2U(const wchar_t*) { return "endpoint"; }
namespace ymcc::desktophud { static ULONGLONG wallNow() { return 10000; } }
namespace ymcc::radial {
static bool userAvailable() { return true; }
static json completeLevel(bool write, bool brightness) {
    ++levelCalls;
    if (afterLevel) afterLevel();
    return {{"ok", true}, {"value", 44}, {"saved", brightness && write}};
}
template<class Current, class Utf8>
json playbackLevel(const json&, bool write, Current current, Utf8 utf8) {
    return current() && !utf8(L"endpoint").empty() ? completeLevel(write, false) : json{{"ok", false}};
}
template<class Current>
json brightnessLevel(const json&, bool write, Current current, int, int, int) {
    return current() ? completeLevel(write, true) : json{{"ok", false}};
}
}
#include "actual-radial-level.inc"

int main() {
    int count = 0, failed = 0;
    const auto check = [&](bool ok, const char* label) {
        ++count;
        if (!ok) ++failed;
        std::cout << (ok ? "PASS " : "FAIL ") << label << '\n';
    };
    View view;
    Fixture f;
    f.current->view = &view;
    bool ready = true;
    f.config.powerCurrent = [&] { return ready; };
    for (const std::string event : {"radial.frame", "radial.pointer", "radial.gamepad", "radial.result"}) {
        view.posts.clear(); ready = true;
        f.onConversion = [&] { ready = false; };
        f.send(f.current, event, {{"marker", 7}});
        check(view.posts.empty(), event.c_str());
    }
    f.onConversion = {};
    view.posts.clear(); ready = false;
    const auto before = f.conversions;
    f.send(f.current, "radial.frame", {{"marker", 8}});
    check(f.conversions == before && view.posts.empty(), "already retired frame does not serialize");
    view.posts.clear();
    f.current->closing = true;
    f.send(f.current, "radial.closing", {{"marker", 9}});
    check(view.posts.size() == 1 && view.posts.front()["event"] == "radial.closing", "close presentation uses no write grant");
    view.posts.clear(); ready = true;
    f.send(f.current, "radial.result", {{"marker", 10}});
    check(view.posts.empty(), "closing owner never gets operational results");
    view.posts.clear();
    f.current->closing = false;
    const Json expected = {{"event", "radial.frame"}, {"data", {{"marker", 11}}}};
    f.send(f.current, "radial.frame", {{"marker", 11}});
    check(view.posts.size() == 1 && view.posts.front() == expected, "same scope retains the same renderer payload");
    view.posts.clear();
    auto retired = f.current;
    View successor;
    f.onConversion = [&] { f.current = std::make_shared<Fixture::State>(); f.current->view = &successor; };
    f.send(retired, "radial.frame", {{"marker", 12}});
    check(view.posts.empty() && successor.posts.empty(), "replaced owner does not leak old frame to either renderer");
    f.onConversion = {};
    f.current->ready = true;
    f.current->payload = {{"marker", 13}, {"transitionOrigin", {{"x", 5}}}, {"transition", {{"enterMs", 80}}}};
    const auto baseline = f.current->payload;
    bool publicationCurrent = false;
    const auto admit = [&] { return publicationCurrent; };
    check(!f.update(1, "wheel", {{"marker", 14}}, admit) && f.current->payload == baseline && successor.posts.empty(),
          "rejected exact frame changes neither cache nor output");
    publicationCurrent = true;
    check(!f.update(1, "old", {{"marker", 14}}, admit) && f.current->payload == baseline && successor.posts.empty(),
          "exact permit cannot change another owner's cache");
    f.current->ready = false;
    bool waitingRenderer = false;
    check(!f.update(1, "wheel", {{"marker", 14}}, admit, &waitingRenderer) && waitingRenderer &&
          f.current->payload == baseline && successor.posts.empty(), "exact frame is not retained for a later renderer-ready event");
    f.current->ready = true;
    f.onConversion = [&] { publicationCurrent = false; };
    check(!f.update(1, "wheel", {{"marker", 14}}, admit) && f.current->payload == baseline && successor.posts.empty(),
          "publication that changes during serialization cannot publish or replace the cache");
    f.onConversion = {};
    publicationCurrent = true;
    check(f.update(1, "wheel", {{"marker", 15}}, admit) && f.current->payload.at("marker") == 15 &&
          f.current->payload.at("transitionOrigin") == baseline.at("transitionOrigin") &&
          f.current->payload.at("transition") == baseline.at("transition") && successor.posts.size() == 1 &&
          successor.posts.front().at("data") == f.current->payload, "current exact frame keeps wheel metadata and reaches renderer port");
    for (const std::string action : {"system.volume", "display.brightness"}) {
        for (const bool write : {false, true}) {
            Json args{{"action", action}, {"wheelId", 1}, {"nonce", "wheel"}, {"powerScope", Json::array({1, 2, 3})},
                {"powerPublicationRevision", powerRevision}};
            if (write) args.update(Json{{"value", 44}, {"expected", 40}, {"source", "endpoint"}, {"expiresAt", 11000}});
            const auto priorLeases = leases;
            const auto priorCalls = levelCalls;
            check(radialSystemLevelForPower(args).value("value", 0) == 44 && leases == priorLeases + write,
                "current radial level receipt returns the sampled value with write-only lease");
            afterLevel = [] { ++powerRevision; };
            check(radialSystemLevelForPower(args) == Json{{"ok", false}} && levelCalls == priorCalls + 2,
                "radial level receipt is denied when publication changes in the OS operation");
            afterLevel = {};
            check(radialSystemLevelForPower(args) == Json{{"ok", false}} && levelCalls == priorCalls + 2,
                "retired radial level request never invokes the OS adapter again");
        }
    }
    std::cout << "checks=" << count << " failed=" << failed << '\n';
    return failed ? 1 : 0;
}
