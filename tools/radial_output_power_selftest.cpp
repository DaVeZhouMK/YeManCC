#include <functional>
#include <iostream>
#include <memory>
#include <string>
#include <vector>
#include "json.hpp"

using Json = nlohmann::json;
struct View {
    std::vector<Json> posts;
    void PostWebMessageAsJson(const wchar_t* message) {
        const std::wstring wire(message);
        std::string ascii;
        for (const auto c : wire) ascii.push_back(static_cast<char>(c));
        posts.push_back(Json::parse(ascii));
    }
};
struct Fixture {
    struct State { bool closed = false, closing = false; View* view = nullptr; };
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
};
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
    std::cout << "checks=" << count << " failed=" << failed << '\n';
    return failed ? 1 : 0;
}
