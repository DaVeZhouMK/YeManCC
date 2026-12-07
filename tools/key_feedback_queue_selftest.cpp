#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#define YMCC_KEY_FEEDBACK_QUEUE_TEST
#include "key_feedback_audio.h"
#include "key_feedback_wire.h"
#include "library_key_feedback.h"
#include <iostream>
#include <stdexcept>

namespace ymcc::keyfeedback {
struct QueueFixture {
    static inline QueueFixture* running{};
    sleeppower::SharedPowerV1 power;
    Owner owner;
    std::vector<std::wstring_view> misses;
    std::vector<PcmReadFailure> missReasons;
    std::vector<Time> submittedAt;
    void (*onMiss)(QueueFixture&){};
    void (*onSubmit)(QueueFixture&){};
    void (*beforeSubmit)(QueueFixture&){};
    void (*beforeService)(QueueFixture&){};
    void (*onWait)(QueueFixture&){};
    std::optional<DWORD> completedWait;
    DWORD injectedWait{};
    bool playbackWindowCurrent=true;
    std::uintptr_t focusEpoch=1;

    static bool windowCurrent(std::uintptr_t window,std::uint32_t pid,std::uintptr_t epoch) noexcept {
        return window==1&&pid==235&&running->playbackWindowCurrent&&running->focusEpoch==epoch;
    }
    PlaybackScope scope() const { return {1,235,windowCurrent,focusEpoch}; }
    void reenter() { playbackWindowCurrent=false; ++focusEpoch; playbackWindowCurrent=true; ++focusEpoch; }

    static int __cdecl readPower(sleeppower::SharedPowerV1* snapshot, uint32_t bytes) {
        if (bytes != sizeof(*snapshot)) return 0;
        *snapshot = running->power;
        return 1;
    }

    static void missing(const wchar_t* name, PcmReadFailure reason) {
        auto& f = *running;
        f.misses.emplace_back(name);
        f.missReasons.push_back(reason);
        if (f.onMiss) f.onMiss(f);
    }

    struct RecordingOutput {
        std::vector<int16_t> clips;
        HANDLE render{};
        bool active{};
        unsigned services{}, retiredServices{}, stopped{};
        HANDLE event() const { return active ? render : nullptr; }
        HANDLE routeEvent() const { return nullptr; }
        bool routeChanged() const { return false; }
        Time deadline_ = Time::max();
        Time deadline() const { return active ? deadline_ : Time::max(); }
        template<class Current>
        HRESULT service(const Current& current) {
            auto& f=*running;
            if (f.beforeService) f.beforeService(f);
            if (!current()) { ++retiredServices; return S_FALSE; }
            ++services;
            close();
            return S_OK;
        }
        void close() { if (std::exchange(active,false)) ++stopped; }

        template<class Current>
        bool submit(const std::vector<int16_t>& clip, int, bool, Current current,
                    std::optional<OutputFault>& fault, bool& began) {
            fault.reset();
            auto& f = *running;
            if (f.beforeSubmit) f.beforeSubmit(f);
            began = current();
            if (began) {
                clips.push_back(clip.at(0));
                f.submittedAt.push_back(f.owner.queueTestNow_);
                if (render) { active=true; SetEvent(render); }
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
    }

    ~QueueFixture() {
        if (owner.wake_) CloseHandle(owner.wake_);
        if (output.render) CloseHandle(output.render);
        running = nullptr;
    }

    void advance(std::chrono::milliseconds delta = 1ms) { owner.queueTestNow_ += delta; }
    void arm() {
        owner.wake_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (!owner.wake_) throw std::runtime_error("fixture event failed");
    }
    template<class Request>
    void admit(Request request) {
        // A re-entry after drain must not launch the real system worker.
        const bool temporary = !owner.wake_;
        if (temporary) arm();
        request();
        if (temporary && !owner.pendingEdge_ && !owner.pending_) CloseHandle(std::exchange(owner.wake_, nullptr));
    }
    void cue(std::wstring_view name) { admit([&] { owner.request(name, power); }); }
    void scopedCue(std::wstring_view name) { admit([&] { owner.request(name, power, scope()); }); }
    void enableRender() {
        output.render=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if (!output.render) throw std::runtime_error("fixture render event failed");
    }
    void present(bool visible, const sleeppower::SharedPowerV1& scope) {
        admit([&] { owner.presentation(visible, scope); });
    }
    void drain() {
        if (!owner.wake_) arm();
        advance();
        owner.drain(output, [this](DWORD count, HANDLE* events, BOOL, DWORD delay) -> DWORD {
            if (onWait) onWait(*this);
            if (const auto result = std::exchange(completedWait, std::nullopt)) {
                SetLastError(ERROR_INVALID_HANDLE);
                return *result;
            }
            const DWORD signalled = WaitForMultipleObjects(count, events, FALSE, 0);
            if (signalled != WAIT_TIMEOUT) return signalled;
            if (!delay || delay > 50) throw std::runtime_error("unexpected queue wait");
            advance(std::chrono::milliseconds(delay));
            return WAIT_TIMEOUT;
        });
    }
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
    writeWave(root / L"deck_ui_navigation.wav", 15);
    unsigned checks{}, failures{};
    const auto test = [&](const char* name, auto exercise) {
        QueueFixture f(root);
        ++checks;
        if (!exercise(f)) { ++failures; std::cerr << "FAIL " << name << '\n'; }
        else std::cout << "PASS " << name << '\n';
    };

    test("normal navigation submits one clip", [](auto& f) {
        f.cue(wireCue("BasicNav")); f.drain();
        return f.played({10}) && f.misses.empty();
    });
    test("a library navigation receipt uses the same queue exactly once", [](auto& f) {
        using namespace ymcc::libraryfeedback;
        Pending grants;
        Scope scope{1,235,9,f.power,f.focusEpoch};
        const auto grant=grants.issue(Action::Right,scope,10);
        if(!grant.id)return false;
        auto wrong=scope;++wrong.pid;
        if(!grants.take({grant.id,Result::Move},wrong,11).cue.empty())return false;
        const auto result=grants.take({grant.id,Result::Move},scope,12);
        f.admit([&]{f.owner.request(result.cue,result.power,f.scope());});
        if(!grants.take({grant.id,Result::Move},scope,13).cue.empty())return false;
        f.drain();
        return f.played({10})&&f.misses.empty();
    });
    test("library refuses mismatched, retired or expired results without a playback request", [](auto& f) {
        using namespace ymcc::libraryfeedback;
        Pending grants;
        const Scope origin{1,235,9,f.power,f.focusEpoch};
        const auto issue=[&](Action a=Action::Right){return grants.issue(a,origin,10).id;};
        auto stale=origin;++stale.power.suspendSerial;
        if(!grants.take({issue(),Result::Move},stale,11).cue.empty())return false;
        stale=origin;++stale.policy;
        if(!grants.take({issue(),Result::Move},stale,11).cue.empty())return false;
        stale=origin;++stale.focusEpoch;
        if(!grants.take({issue(),Result::Move},stale,11).cue.empty())return false;
        stale=origin;stale.power.flags|=ymcc::sleeppower::kNotificationPending;
        if(!grants.take({issue(),Result::Move},stale,11).cue.empty())return false;
        if(!grants.take({issue(),Result::Move},origin,11+lifetimeMs).cue.empty())return false;
        if(!grants.take({issue(),Result::Open},origin,11).cue.empty())return false;
        if(!grants.take({issue(),Result::Move,1},origin,11).cue.empty())return false;
        if(!grants.take({issue(),static_cast<Result>(6)},origin,11).cue.empty())return false;
        const auto discarded=issue();grants.discard(discarded);
        if(!grants.take({discarded,Result::Move},origin,11).cue.empty())return false;
        const auto displaced=issue();for(int i=0;i<8;++i)(void)issue();
        return grants.take({displaced,Result::Move},origin,11).cue.empty()&&!f.busy();
    });
    test("library parent maps results only to their own action family", [](auto&) {
        using namespace ymcc::libraryfeedback;
        return cue(Action::Next,Result::Section)==L"InnerTabs"&&cue(Action::Back,Result::Close)==L"HideModal"&&
            cue(Action::Accept,Result::Confirm)==L"DefaultOk"&&cue(Action::Edit,Result::Open)==L"ShowModal"&&
            cue(Action::Next,Result::Move).empty()&&cue(Action::Edit,Result::Confirm).empty()&&
            cue(Action::Back,Result::Open).empty()&&cue(Action::None,Result::Confirm).empty();
    });
    test("accepted library playback save submits one confirmation through the existing owner", [](auto& f) {
        using namespace ymcc::libraryfeedback;
        Pending saves(true), navigation;
        const Scope origin{1,235,9,f.power};
        if(navigation.issue(Action::Playback,origin,10).id||saves.issue(Action::Accept,origin,10).id)return false;
        const auto ticket=saves.issue(Action::Playback,origin,10);
        if(!ticket.id)return false;
        const auto accepted=saves.take({ticket.id,Result::Confirm},origin,1500);
        if(accepted.cue!=L"DefaultOk"||!saves.take({ticket.id,Result::Confirm},origin,1501).cue.empty())return false;
        f.admit([&]{f.owner.request(accepted.cue,accepted.power,f.scope());});
        f.drain();
        return f.played({21})&&f.misses.empty();
    });
    test("playback save receipts do not cross owner, sound, sleep or expiry", [](auto& f) {
        using namespace ymcc::libraryfeedback;
        Pending saves(true);
        const Scope origin{1,235,9,f.power};
        const auto issued=[&]{return saves.issue(Action::Playback,origin,10).id;};
        auto stale=origin;++stale.policy;
        if(!saves.take({issued(),Result::Confirm},stale,15).cue.empty())return false;
        stale=origin;++stale.power.suspendSerial;
        if(!saves.take({issued(),Result::Confirm},stale,15).cue.empty())return false;
        stale=origin;++stale.child;
        if(!saves.take({issued(),Result::Confirm},stale,15).cue.empty())return false;
        return saves.take({issued(),Result::Confirm},origin,11+playbackLifetimeMs).cue.empty()&&
            saves.take({issued(),Result::Open},origin,20).cue.empty()&&!f.busy();
    });
    test("a queued library cue does not submit after its window loses focus", [](auto& f) {
        f.scopedCue(L"BasicNav");
        f.playbackWindowCurrent=false;
        f.drain();
        return f.played({})&&f.misses.empty();
    });
    test("loss of library focus during a cold read does not revive a fallback", [](auto& f) {
        f.onMiss=[](QueueFixture& g){g.playbackWindowCurrent=false;};
        f.admit([&]{
            const auto scope=f.scope();
            f.owner.request(L"ShowModal",f.power,scope);
            f.owner.request(L"BasicNav",f.power,scope);
        });
        f.drain();
        return f.played({})&&f.misses.size()==1;
    });
    test("a scoped library request cannot inherit a fallback from the parent", [](auto& f) {
        f.cue(L"BasicNav");
        f.scopedCue(L"ShowModal");
        f.drain();
        return f.played({})&&f.misses.size()==1;
    });
    test("an older valid publication cannot displace a higher-priority current cue", [](auto& f) {
        const auto delayed = f.power;
        ++f.power.publicationRevision;
        f.scopedCue(L"SliderUp");
        f.admit([&] { f.owner.request(L"BasicNav", delayed, f.scope()); });
        f.drain();
        return f.played({18});
    });
    test("an older valid publication cannot discard an already queued window edge", [](auto& f) {
        const auto delayed = f.power;
        ++f.power.publicationRevision;
        f.present(false, f.power);
        f.admit([&] { f.owner.request(L"BasicNav", delayed, f.scope()); });
        f.drain();
        return f.played({14, 10});
    });
    test("an old sleep scope stays rejected and the first current cue keeps its edge", [](auto& f) {
        const auto delayed = f.power;
        // A revocation need not change generation if the sleep notifications coalesce.
        ++f.power.suspendSerial;
        ++f.power.observedNotificationSequence;
        ++f.power.publicationRevision;
        f.present(false, f.power);
        f.admit([&] { f.owner.request(L"SliderUp", delayed, f.scope()); });
        f.scopedCue(L"DefaultOk");
        f.drain();
        return f.played({14, 21});
    });
    test("same window reentry retires work before dequeue and accepts new input", [](auto& f) {
        f.scopedCue(L"BasicNav"); f.reenter(); f.drain();
        if (!f.played({}) || !f.misses.empty()) return false;
        f.scopedCue(L"DefaultOk"); f.drain();
        return f.played({21});
    });
    test("same window reentry during a cold miss keeps only fresh input", [](auto& f) {
        f.onMiss=[](QueueFixture& g){g.reenter();g.scopedCue(L"DefaultOk");};
        f.scopedCue(L"ShowModal"); f.scopedCue(L"BasicNav"); f.drain();
        return f.played({21}) && f.misses.size()==1;
    });
    test("same window reentry at submit cannot consume fresh debounce", [](auto& f) {
        f.beforeSubmit=[](QueueFixture& g){g.beforeSubmit=nullptr;g.reenter();g.scopedCue(L"DefaultOk");};
        f.scopedCue(L"BasicNav"); f.drain();
        return f.played({21});
    });
    test("render wake retires the previous epoch even after same window reentry", [](auto& f) {
        f.enableRender();
        f.onWait=[](QueueFixture& g){g.onWait=nullptr;g.reenter();g.scopedCue(L"DefaultOk");};
        f.scopedCue(L"BasicNav"); f.drain();
        return f.played({10,21}) && f.output.services==1 && f.output.stopped==2;
    });
    test("in-service reentry is checked by the active playback callback", [](auto& f) {
        f.enableRender();
        f.beforeService=[](QueueFixture& g){g.beforeService=nullptr;g.reenter();};
        f.scopedCue(L"BasicNav"); f.drain();
        return f.played({10}) && f.output.services==0 && f.output.retiredServices==1 && f.output.stopped==1;
    });
    test("presentation is independent of ordinary focus and invalidates old page work", [](auto& f) {
        f.scopedCue(L"BasicNav"); f.reenter(); f.present(false,f.power); f.playbackWindowCurrent=false;
        f.drain();
        return f.played({14});
    });
    test("all thirteen page cues are admitted by their exact names", [](auto&) {
        constexpr std::array names{"ShowModal","HideModal","ToggleOn","ToggleOff","SliderUp","SliderDown",
            "ChangeTabs","InnerTabs","DefaultOk","OpenSideMenu","CloseSideMenu","BasicNav","FailedNav"};
        for (const std::string_view name : names) {
            const auto accepted=wireCue(name);
            if (accepted.size()!=name.size() || !std::equal(name.begin(),name.end(),accepted.begin())) return false;
        }
        return std::count_if(cues.begin(),cues.end(),[](const Cue& cue){return cue.ingress==CueIngress::Page;})==std::ssize(names);
    });
    test("page ingress rejects dedicated and malformed cues before admission", [](auto& f) {
        for (const std::string_view name : {"IntoGameDetail","OutOfGameDetail","PagedNavigation","basicnav","BasicNav ",""}) {
            if (!wireCue(name).empty()) return false;
            f.cue(wireCue(name));
        }
        return !f.busy() && f.played({}) && f.misses.empty();
    });
    test("wheel only submits actual index changes in the current frame", [](auto& f) {
        using Json=nlohmann::json;
        auto frame=Json::parse(R"({"settings":{"pages":[{},{}]}})");
        std::size_t page=0;
        const auto send=[&](std::string_view text){f.cue(radialPageCue(Json::parse(text),frame,page));};
        for (const auto* invalid : {R"({"page":0})",R"({"page":2,"cue":"BasicNav"})",R"({"page":-1})",
                R"({"page":1.5})",R"({"page":1.0})",R"({"page":"1"})",R"({"page":4294967297})",R"({})"}) {
            send(invalid);
            if (page!=0 || f.busy()) return false;
        }
        send(R"({"page":1})"); f.drain();
        if (page!=1 || !f.played({15})) return false;
        send(R"({"page":1,"cue":"BasicNav"})");
        if (f.busy()) return false;
        f.advance(100ms); send(R"({"page":0})"); f.drain();
        if (page!=0 || !f.played({15,15})) return false;
        frame=Json::parse(R"({"settings":{"pages":[{}]}})");
        send(R"({"page":1})");
        return page==0 && f.played({15,15}) && f.misses.empty();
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
        f.onMiss = [](QueueFixture& g) { g.present(false, g.power); g.advance(); };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({14}) && f.misses.size() == 1;
    });
    test("a missing presentation cannot revive a pre-edge action", [](auto& f) {
        f.cue(L"BasicNav"); f.present(true, f.power); f.drain();
        return f.played({}) && f.misses == std::vector<std::wstring_view>{L"deck_ui_into_game_detail.wav"};
    });
    test("a missing presentation does not silence a new post-edge action", [](auto& f) {
        f.onMiss = [](QueueFixture& g) { g.advance(); g.cue(L"BasicNav"); g.advance(); };
        f.present(true, f.power); f.drain();
        return f.played({10}) && f.misses == std::vector<std::wstring_view>{L"deck_ui_into_game_detail.wav"};
    });
    test("a cached missing edge retires the previous window's pending action", [](auto& f) {
        f.present(true, f.power); f.drain();
        f.advance(70ms); f.cue(L"DefaultOk");
        f.present(true, f.power); f.drain();
        return f.played({}) && f.misses.size() == 1;
    });
    test("a cached missing edge retires the previous window's in-flight fallback", [](auto& f) {
        f.present(true, f.power); f.drain();
        f.onMiss = [](QueueFixture& g) {
            g.present(true, g.power);
            g.cue(L"DefaultOk"); g.advance();
        };
        f.cue(L"BasicNav"); f.cue(L"ShowModal"); f.drain();
        return f.played({21}) && f.misses.size() == 2;
    });
    for (const bool cached : {false, true}) {
        test(cached ? "a cached missing edge clears only the old navigation cooldown" :
                      "a cold missing edge clears only the old navigation cooldown", [=](auto& f) {
            if (cached) { f.present(true, f.power); f.drain(); }
            f.cue(L"BasicNav"); f.drain();
            f.present(true, f.power);
            f.cue(L"DefaultOk");
            if (f.busy()) f.drain();
            return f.played({10, 21}) && f.misses.size() == 1;
        });
    }
    test("a valid edge preserves an independent post-edge action batch", [](auto& f) {
        f.cue(L"DefaultOk");
        f.present(false, f.power);
        f.cue(L"BasicNav"); f.cue(L"SliderUp"); f.cue(L"DefaultOk"); f.drain();
        return f.played({14, 18}) && f.misses.empty() && f.submittedAt[1] - f.submittedAt[0] == 50ms;
    });
    test("an independent first action during edge submission is retained", [](auto& f) {
        f.onSubmit = [](QueueFixture& g) {
            g.onSubmit = nullptr;
            g.cue(L"DefaultOk"); g.advance();
        };
        f.present(false, f.power); f.drain();
        return f.played({14, 21}) && f.misses.empty();
    });
    test("an edge without an action never waits just to clear its lead", [](auto& f) {
        f.onWait = [](QueueFixture&) { throw std::runtime_error("idle edge wait"); };
        f.present(false, f.power); f.drain();
        return f.played({14}) && f.misses.empty();
    });
    test("sleep during edge submission retires the separate action batch", [](auto& f) {
        f.onSubmit = [](QueueFixture& g) { ++g.power.generation; ++g.power.suspendSerial; };
        f.present(false, f.power); f.cue(L"SliderUp"); f.drain();
        return f.played({14}) && f.misses.empty();
    });
    test("muting during edge submission retires the separate action batch", [](auto& f) {
        f.onSubmit = [](QueueFixture& g) { g.owner.configure(false, 100); g.owner.configure(true, 100); };
        f.present(false, f.power); f.cue(L"SliderUp"); f.drain();
        return f.played({14}) && f.misses.empty();
    });
    test("sleep during the edge lead retires old work without delaying a fresh action", [](auto& f) {
        f.onWait = [](QueueFixture& g) {
            g.onWait = nullptr;
            ++g.power.generation; ++g.power.suspendSerial;
            g.cue(L"BasicNav");
        };
        f.present(false, f.power); f.cue(L"SliderUp"); f.drain();
        return f.played({14, 10}) && f.misses.empty() && !f.onWait && f.submittedAt[1] - f.submittedAt[0] == 1ms;
    });
    test("a new edge during submission replaces the previous window's action batch", [](auto& f) {
        f.onSubmit = [](QueueFixture& g) {
            g.onSubmit = nullptr;
            g.present(true, g.power); g.cue(L"BasicNav"); g.advance();
        };
        f.present(false, f.power); f.cue(L"SliderUp"); f.drain();
        return f.played({14, 10}) && f.misses.size() == 1;
    });
    test("a missing edge selects only post-edge actions from its pending batch", [](auto& f) {
        f.cue(L"SliderUp");
        f.present(true, f.power);
        f.cue(L"BasicNav"); f.cue(L"DefaultOk"); f.drain();
        return f.played({21}) && f.misses.size() == 1 && f.submittedAt[0] == Time{} + 1001ms;
    });
    test("a second edge does not inherit actions from the first window", [](auto& f) {
        f.present(false, f.power);
        f.cue(L"DefaultOk");
        f.present(true, f.power);
        f.cue(L"BasicNav"); f.drain();
        return f.played({10}) && f.misses.size() == 1;
    });
    test("a stale edge cannot retire an action from the current window", [](auto& f) {
        auto stale = f.power;
        ++f.power.generation;
        f.cue(L"DefaultOk"); f.present(false, stale); f.drain();
        return f.played({21}) && f.misses.empty();
    });
    test("a cached missing edge at rest starts no new worker", [](auto& f) {
        f.present(true, f.power); f.drain();
        f.present(true, f.power);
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
    test("exit retires an active stream and rejects late cues", [](auto& f) {
        f.enableRender();
        f.onSubmit=[](QueueFixture& g){
            g.cue(L"SliderUp");
            g.owner.cancel(true);
            g.owner.configure(true, 50);
            g.cue(L"DefaultOk");
            g.present(false, g.power);
        };
        f.cue(L"BasicNav"); f.drain();
        f.advance(2s); f.cue(L"DefaultOk");
        return f.played({10}) && f.output.stopped==1 && !f.output.active && f.output.services==0;
    });
    test("a current window edge does not bypass audio device backoff", [](auto& f) {
        f.seedDeviceBackoff();
        f.present(false, f.power);
        f.drain();
        if (!f.played({})) return false;
        f.owner.cancel();
        f.cue(L"DefaultOk");
        if (f.busy()) f.drain();
        if (!f.played({})) return false;
        f.advance(2s); f.cue(L"DefaultOk"); f.drain();
        return f.played({21}) && f.misses.empty();
    });
    for (const DWORD outcome : std::array<DWORD,2>{WAIT_FAILED, WAIT_TIMEOUT}) {
        test(outcome == WAIT_FAILED ? "retired wait failure preserves new focus work" :
                                      "retired stall preserves new focus work", [=](auto& f) {
            f.enableRender();
            f.injectedWait = outcome;
            f.onWait = [](QueueFixture& g) {
                g.onWait = nullptr;
                // The old wait has returned, but focus can change before its result is handled.
                if (g.injectedWait == WAIT_TIMEOUT) g.output.deadline_ = Clock::now() - 1ms;
                g.completedWait = g.injectedWait;
                g.reenter(); g.scopedCue(L"DefaultOk");
            };
            f.scopedCue(L"BasicNav"); f.drain();
            return f.played({10, 21}) && f.misses.empty() && f.output.stopped == 2;
        });
        test(outcome == WAIT_FAILED ? "current wait failure still backs off" :
                                      "current stall still backs off", [=](auto& f) {
            f.enableRender();
            f.injectedWait = outcome;
            f.onWait = [](QueueFixture& g) {
                g.onWait = nullptr;
                if (g.injectedWait == WAIT_TIMEOUT) g.output.deadline_ = Clock::now() - 1ms;
                g.completedWait = g.injectedWait;
            };
            f.scopedCue(L"BasicNav"); f.drain();
            f.advance(100ms); f.scopedCue(L"DefaultOk");
            return f.played({10}) && f.misses.empty() && f.output.stopped == 1;
        });
    }
    test("a temporarily missing edge needs a fresh request and recovers after cooldown", [&](auto& f) {
        f.present(true, f.power); f.drain();
        if (!f.played({}) || f.misses.size() != 1) return false;
        writeWave(root / L"deck_ui_into_game_detail.wav", 13);
        f.advance(1999ms);
        f.present(true, f.power);
        if (f.busy() || !f.played({})) return false;
        f.advance();
        if (f.busy() || !f.played({})) return false;
        auto stale = f.power;
        ++f.power.generation; ++f.power.suspendSerial;
        f.present(true, stale);
        if (f.busy()) return false;
        f.present(true, f.power);
        if (!f.busy()) return false;
        f.drain();
        return f.played({13}) && f.misses.size() == 1;
    });
    test("a persistent miss makes only one later retry and does not relog", [&](auto& f) {
        f.cue(L"OpenSideMenu"); f.drain();
        if (!f.played({}) || f.misses.size() != 1) return false;
        f.advance(2s); f.cue(L"OpenSideMenu");
        if (!f.busy()) return false;
        f.drain();
        if (!f.played({}) || f.misses.size() != 1) return false;
        writeWave(root / L"deck_ui_side_menu_fly_in.wav", 22);
        f.advance(60s); f.cue(L"OpenSideMenu");
        return f.played({}) && f.misses.size() == 1;
    });
    test("an eligible retry can still be the ordinary fallback of its own batch", [&](auto& f) {
        f.cue(L"CloseSideMenu"); f.drain();
        if (!f.played({}) || f.misses.size() != 1) return false;
        writeWave(root / L"deck_ui_side_menu_fly_out.wav", 23);
        f.advance(2s); f.cue(L"ShowModal"); f.cue(L"CloseSideMenu"); f.drain();
        return f.played({23}) && f.misses.size() == 2;
    });
    test("a rejected format is not rechecked on later input", [&](auto& f) {
        const auto path = root / L"deck_ui_bumper_end_02.wav";
        {
            std::ofstream out(path, std::ios::binary | std::ios::trunc);
            out << "invalid WAV data";
            out.close();
            if (!out) throw std::runtime_error("invalid fixture write failed");
        }
        f.cue(L"FailedNav"); f.drain();
        if (!f.played({}) || f.missReasons != std::vector{PcmReadFailure::Container}) return false;
        writeWave(path, 25);
        f.advance(60s); f.cue(L"FailedNav");
        return f.played({}) && f.misses.size() == 1;
    });
    std::cout << checks << " checks, " << failures << " failures\n";
    return failures ? 1 : 0;
}
