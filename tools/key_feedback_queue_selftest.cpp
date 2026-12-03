#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#define YMCC_KEY_FEEDBACK_QUEUE_TEST
#include "key_feedback_audio.h"
#include "key_feedback_wire.h"
#include <iostream>
#include <stdexcept>

namespace ymcc::keyfeedback {
struct QueueFixture {
    static inline QueueFixture* running{};
    sleeppower::SharedPowerV1 power;
    Owner owner;
    std::vector<std::wstring_view> misses;
    void (*onMiss)(QueueFixture&){};
    void (*onSubmit)(QueueFixture&){};

    static int __cdecl readPower(sleeppower::SharedPowerV1* snapshot, uint32_t bytes) {
        if (bytes != sizeof(*snapshot)) return 0;
        *snapshot = running->power;
        return 1;
    }

    static void missing(const wchar_t* name, PcmReadFailure reason) {
        if (reason != PcmReadFailure::Open) throw std::runtime_error("expected absent WAV");
        auto& f = *running;
        f.misses.emplace_back(name);
        if (f.onMiss) f.onMiss(f);
    }

    struct RecordingOutput {
        std::vector<int16_t> clips;
        HANDLE event() const { return nullptr; }
        HANDLE routeEvent() const { return nullptr; }
        bool routeChanged() const { return false; }
        Time deadline() const { return Time::max(); }
        HRESULT service() const { return E_UNEXPECTED; }
        void close() {}

        template<class Current>
        bool submit(const std::vector<int16_t>& clip, int, bool, Current current,
                    std::optional<OutputFault>& fault, bool& began) {
            fault.reset();
            began = current();
            if (began) {
                clips.push_back(clip.at(0));
                auto& f = *running;
                if (f.onSubmit) f.onSubmit(f);
            }
            return true;
        }
    } output;

    explicit QueueFixture(const std::filesystem::path& root) : owner(root, readPower, missing) {
        running = this;
        power.generation = 1;
        power.flags = sleeppower::kKnown | sleeppower::kHardwareAllowed;
        owner.queueTestNow_ = Time{} + 1s;
        owner.configure(true, 100);
        // Keep scheduling under test control while using the actual enqueue and drain paths.
        owner.wake_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (!owner.wake_) throw std::runtime_error("fixture event failed");
    }

    ~QueueFixture() {
        if (owner.wake_) CloseHandle(owner.wake_);
        running = nullptr;
    }

    void advance(std::chrono::milliseconds delta = 1ms) { owner.queueTestNow_ += delta; }
    void cue(std::wstring_view name) { owner.request(name, power); }
    void drain() { advance(); owner.drain(output); }
    bool busy() const { return owner.wake_ != nullptr; }
    void seedDeviceBackoff() {
        owner.throttlePower_ = power;
        owner.retry_ = owner.presentationRetry_ = owner.queueTestNow_ + 2s;
    }
    bool played(std::initializer_list<int16_t> clips) const {
        return output.clips == std::vector<int16_t>(clips) && !owner.wake_;
    }
};

void writeWave(const std::filesystem::path& path, unsigned char tag) {
    char wave[] = "RIFF\x28\0\0\0WAVEfmt \x10\0\0\0\1\0\2\0"
        "\x44\xac\0\0\x10\xb1\2\0\4\0\x10\0data\4\0\0\0\0\0\0\0";
    wave[44] = static_cast<char>(tag);
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    out.write(wave, sizeof(wave) - 1);
    out.close();
    if (!out) throw std::runtime_error("fixture WAV write failed");
}
}

int wmain(int argc, wchar_t** argv) {
    using namespace ymcc::keyfeedback;
    if (argc != 2 || !std::filesystem::create_directory(argv[1])) return 2;
    const std::filesystem::path root(argv[1]);
    writeWave(root / L"deck_ui_misc_10.wav", 10);
    writeWave(root / L"deck_ui_slider_up.wav", 18);
    writeWave(root / L"deck_ui_slider_down.wav", 19);
    writeWave(root / L"deck_ui_default_activation.wav", 21);
    writeWave(root / L"deck_ui_out_of_game_detail.wav", 14);
    unsigned checks{}, failures{};
    const auto test = [&](const char* name, auto exercise) {
        QueueFixture f(root);
        ++checks;
        if (!exercise(f)) { ++failures; std::cerr << "FAIL " << name << '\n'; }
        else std::cout << "PASS " << name << '\n';
    };

    test("normal navigation submits one clip", [](auto& f) {
        f.cue(L"BasicNav"); f.drain();
        return f.played({10}) && f.misses.empty();
    });
    test("wheel cues use the same queue as page actions", [](auto& f) {
        f.cue(radialActionCue({{"cue","SliderDown"}}));
        f.cue(radialActionCue({{"cue","SliderUp"}}));
        f.cue(radialActionCue({{"cue","BasicNav"}}));
        f.drain();
        return f.played({18}) && f.misses.empty();
    });
    test("wheel action ingress cannot claim a page or window cue", [](auto& f) {
        for (const auto* name : {"IntoGameDetail","OutOfGameDetail","ChangeTabs","InnerTabs","PagedNavigation","ToggleOn"}) {
            const auto rejected=radialActionCue({{"cue",name}});
            if (!rejected.empty()) return false;
            f.cue(rejected);
        }
        f.drain();
        return radialActionCue({{"cue",42}}).empty() && radialActionCue(nlohmann::json::object()).empty() &&
            f.played({}) && f.misses.empty();
    });
    test("a cold miss does not block a later valid cue", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { g.advance(); g.cue(L"BasicNav"); g.advance(); };
        f.cue(L"ShowModal"); f.drain();
        return f.played({10}) && f.misses.size() == 1;
    });
    test("a late action is not discarded after slow fallback loading", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { g.advance(60ms); g.cue(L"DefaultOk"); g.advance(); };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({10, 21}) && f.misses.size() == 1;
    });
    test("valid earlier cue survives replacement by a missing winner", [](auto& f) {
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({10}) && f.misses.size() == 1;
    });
    test("lower priority later cues fall back once in priority order", [](auto& f) {
        f.cue(L"ShowModal"); f.cue(L"BasicNav"); f.cue(L"HideModal");
        f.cue(L"DefaultOk"); f.cue(L"BasicNav"); f.drain();
        return f.played({21}) && f.misses == std::vector<std::wstring_view>{
            L"deck_ui_show_modal.wav", L"deck_ui_hide_modal.wav"};
    });
    test("valid winner suppresses lower priority audio and reads", [](auto& f) {
        f.cue(L"BasicNav"); f.cue(L"DefaultOk"); f.cue(L"FailedNav"); f.drain();
        return f.played({21}) && f.misses.empty();
    });
    test("valid playback retains debounce and allows a new navigation after it", [](auto& f) {
        f.onSubmit = [](QueueFixture& g) {
            g.onSubmit = nullptr;
            g.advance(); g.cue(L"DefaultOk");
            g.advance(50ms); g.cue(L"BasicNav"); g.advance();
        };
        f.cue(L"BasicNav"); f.drain();
        return f.played({10, 10});
    });
    test("sleep and resume during WAV load do not replay an old fallback", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { ++g.power.generation; ++g.power.suspendSerial; };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({}) && f.misses.size() == 1;
    });
    test("disable then enable during WAV load revokes the old fallback", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { g.owner.configure(false, 100); g.owner.configure(true, 100); };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({}) && f.misses.size() == 1;
    });
    test("presentation supersedes ordinary fallback under the same power", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { g.owner.presentation(false, g.power); g.advance(); };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({14}) && f.misses.size() == 1;
    });
    test("a missing presentation cannot revive a pre-edge action", [](auto& f) {
        f.cue(L"BasicNav"); f.owner.presentation(true, f.power); f.drain();
        return f.played({}) && f.misses == std::vector<std::wstring_view>{L"deck_ui_into_game_detail.wav"};
    });
    test("a missing presentation does not silence a new post-edge action", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { g.advance(); g.cue(L"BasicNav"); g.advance(); };
        f.owner.presentation(true, f.power); f.drain();
        return f.played({10}) && f.misses == std::vector<std::wstring_view>{L"deck_ui_into_game_detail.wav"};
    });
    test("a cached missing edge retires the previous window's pending action", [](auto& f) {
        f.owner.presentation(true, f.power); f.drain();
        f.advance(70ms); f.cue(L"DefaultOk");
        f.owner.presentation(true, f.power); f.drain();
        return f.played({}) && f.misses.size() == 1;
    });
    test("a cached missing edge retires the previous window's in-flight fallback", [](auto& f) {
        f.owner.presentation(true, f.power); f.drain();
        f.onMiss = [](QueueFixture& g) {
            g.owner.presentation(true, g.power);
            g.cue(L"DefaultOk"); g.advance();
        };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({21}) && f.misses.size() == 2;
    });
    for (const bool cached : {false, true}) {
        test(cached ? "a cached missing edge clears only the old navigation cooldown" :
                      "a cold missing edge clears only the old navigation cooldown", [=](auto& f) {
            if (cached) { f.owner.presentation(true, f.power); f.drain(); }
            f.cue(L"BasicNav"); f.drain();
            f.owner.presentation(true, f.power);
            f.cue(L"DefaultOk");
            if (f.busy()) f.drain();
            return f.played({10, 21}) && f.misses.size() == 1;
        });
    }
    test("a valid edge coalesces post-edge actions without reading them", [](auto& f) {
        f.cue(L"DefaultOk");
        f.owner.presentation(false, f.power);
        f.cue(L"ShowModal"); f.cue(L"BasicNav"); f.drain();
        return f.played({14}) && f.misses.empty();
    });
    test("a missing edge selects only post-edge actions from its pending batch", [](auto& f) {
        f.cue(L"SliderUp");
        f.owner.presentation(true, f.power);
        f.cue(L"BasicNav"); f.cue(L"DefaultOk"); f.drain();
        return f.played({21}) && f.misses.size() == 1;
    });
    test("a second edge does not inherit actions from the first window", [](auto& f) {
        f.owner.presentation(false, f.power);
        f.cue(L"DefaultOk");
        f.owner.presentation(true, f.power);
        f.cue(L"BasicNav"); f.drain();
        return f.played({10}) && f.misses.size() == 1;
    });
    test("a stale edge cannot retire an action from the current window", [](auto& f) {
        auto stale = f.power;
        ++f.power.generation;
        f.cue(L"DefaultOk"); f.owner.presentation(false, stale); f.drain();
        return f.played({21}) && f.misses.empty();
    });
    test("a cached missing edge at rest starts no new worker", [](auto& f) {
        f.owner.presentation(true, f.power); f.drain();
        f.owner.presentation(true, f.power);
        return f.played({}) && f.misses.size() == 1;
    });
    test("a silent window change clears an idle old cooldown without starting work", [](auto& f) {
        f.cue(L"BasicNav"); f.drain();
        f.owner.cancel();
        if (!f.played({10})) return false;
        f.cue(L"DefaultOk");
        if (f.busy()) f.drain();
        return f.played({10, 21}) && f.misses.empty();
    });
    test("a current window edge does not bypass audio device backoff", [](auto& f) {
        f.seedDeviceBackoff();
        f.owner.presentation(false, f.power);
        f.drain();
        if (!f.played({})) return false;
        f.owner.cancel();
        f.cue(L"DefaultOk");
        if (f.busy()) f.drain();
        if (!f.played({})) return false;
        f.advance(2s); f.cue(L"DefaultOk"); f.drain();
        return f.played({21}) && f.misses.empty();
    });
    std::cout << checks << " checks, " << failures << " failures\n";
    return failures ? 1 : 0;
}
