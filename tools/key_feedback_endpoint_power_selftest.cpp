#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#define YMCC_KEY_FEEDBACK_ENDPOINT_TEST
#include "key_feedback_audio.h"
#include <iostream>
#include <stdexcept>

namespace ymcc::keyfeedback {
enum class DriverCall { None, Padding, Acquire, Release, Start };

struct DriverState {
    static inline DriverState* active{};
    sleeppower::SharedPowerV1 power;
    sleeppower::RevocationMirrors mirrors;
    DriverCall retireAt{};
    HRESULT result = S_OK;
    unsigned acquired{}, started{}, stopped{};
    std::vector<UINT32> released;
    std::array<int16_t,8> buffer{};

    DriverState() {
        active = this;
        power.generation = 1;
        power.flags = sleeppower::kKnown | sleeppower::kHardwareAllowed;
    }
    static int __cdecl read(sleeppower::SharedPowerV1* output, uint32_t size) {
        if (size != sizeof(*output)) return 0;
        *output = active->power;
        return 1;
    }
    HRESULT at(DriverCall call) {
        if (retireAt != call) return S_OK;
        ++power.generation;
        ++power.suspendSerial;
        mirrors.revoke();
        return result;
    }
};

using Microsoft::WRL::ClassicCom;
using Microsoft::WRL::RuntimeClass;
using Microsoft::WRL::RuntimeClassFlags;

class Client final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IAudioClient> {
    DriverState& state_;
public:
    explicit Client(DriverState& state) : state_(state) {}
    IFACEMETHODIMP Initialize(AUDCLNT_SHAREMODE, DWORD, REFERENCE_TIME, REFERENCE_TIME, const WAVEFORMATEX*, LPCGUID) override { return E_NOTIMPL; }
    IFACEMETHODIMP GetBufferSize(UINT32*) override { return E_NOTIMPL; }
    IFACEMETHODIMP GetStreamLatency(REFERENCE_TIME*) override { return E_NOTIMPL; }
    IFACEMETHODIMP GetCurrentPadding(UINT32* padding) override { *padding = 0; return state_.at(DriverCall::Padding); }
    IFACEMETHODIMP IsFormatSupported(AUDCLNT_SHAREMODE, const WAVEFORMATEX*, WAVEFORMATEX**) override { return E_NOTIMPL; }
    IFACEMETHODIMP GetMixFormat(WAVEFORMATEX**) override { return E_NOTIMPL; }
    IFACEMETHODIMP GetDevicePeriod(REFERENCE_TIME*, REFERENCE_TIME*) override { return E_NOTIMPL; }
    IFACEMETHODIMP Start() override { ++state_.started; return state_.at(DriverCall::Start); }
    IFACEMETHODIMP Stop() override { ++state_.stopped; return S_OK; }
    IFACEMETHODIMP Reset() override { return E_NOTIMPL; }
    IFACEMETHODIMP SetEventHandle(HANDLE) override { return E_NOTIMPL; }
    IFACEMETHODIMP GetService(REFIID, void**) override { return E_NOTIMPL; }
};

class Render final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IAudioRenderClient> {
    DriverState& state_;
public:
    explicit Render(DriverState& state) : state_(state) {}
    IFACEMETHODIMP GetBuffer(UINT32 frames, BYTE** buffer) override {
        if (frames * channels > state_.buffer.size()) return E_FAIL;
        ++state_.acquired;
        *buffer = reinterpret_cast<BYTE*>(state_.buffer.data());
        return state_.at(DriverCall::Acquire);
    }
    IFACEMETHODIMP ReleaseBuffer(UINT32 frames, DWORD flags) override {
        if (flags) return E_FAIL;
        state_.released.push_back(frames);
        return state_.at(DriverCall::Release);
    }
};

struct EndpointFixture {
    DriverState driver;
    Receipt receipt;
    Endpoint endpoint{receipt};
    const std::vector<int16_t> clip{1,2,3,4};

    void prime(bool started, unsigned leadFrames = 0) {
        endpoint.client_ = Microsoft::WRL::Make<Client>(driver);
        endpoint.renderer_ = Microsoft::WRL::Make<Render>(driver);
        if (!endpoint.client_ || !endpoint.renderer_) throw std::runtime_error("fixture adapter construction failed");
        endpoint.opened_ = true;
        endpoint.started_ = started;
        endpoint.bufferFrames_ = 4;
        endpoint.leadFrames_ = leadFrames;
        endpoint.voices_[0] = {&clip,0};
        endpoint.count_ = 1;
    }
    bool menuBurst(const Cue& cue) {
        const auto lead = Endpoint::coldLead(cue.protectAttack);
        if (lead != rate*18/1000) return false;
        prime(false,lead);
        std::vector<int16_t> rendered;
        for (unsigned i=0; i<=lead/4+1; ++i) {
            driver.buffer.fill(-1);
            if (service()!=S_OK) return false;
            rendered.insert(rendered.end(), driver.buffer.begin(), driver.buffer.begin()+driver.released.back()*channels);
            if (!i && start()!=S_OK) return false;
            if (!endpoint.count_) break;
        }
        std::vector<int16_t> expected(lead*channels,0);
        expected.insert(expected.end(),clip.begin(),clip.end());
        if (rendered!=expected || receipt.frames!=2 || driver.started!=1) return false;
        std::optional<OutputFault> fault;
        bool began=false;
        if (!endpoint.submit(clip,100,cue.protectAttack,[]{return true;},fault,began)) return false;
        return began && !fault && driver.started==1 && driver.released.back()==2 &&
            receipt.frames==4 && std::equal(clip.begin(),clip.end(),driver.buffer.begin());
    }
    using Registration = sleeppower::RevocationMirrors::Registration;
    auto current(const Registration& registered, sleeppower::SharedPowerV1 submitted) {
        return [this, &registered, submitted] {
            return !registered.cancelled() && sleeppower::powerCurrent(DriverState::read,submitted);
        };
    }
    HRESULT service() {
        const auto submitted = driver.power;
        const auto registered = driver.mirrors.observe(DriverState::read,submitted);
        if (!registered) throw std::runtime_error("fixture power registration failed");
        return endpoint.service(current(registered,submitted));
    }
    HRESULT start() {
        const auto submitted = driver.power;
        const auto registered = driver.mirrors.observe(DriverState::read,submitted);
        if (!registered) throw std::runtime_error("fixture power registration failed");
        return endpoint.startCurrent(current(registered,submitted));
    }
    bool revokedOnInput() {
        const auto submitted = driver.power;
        const auto registered = driver.mirrors.observe(DriverState::read,submitted);
        if (!registered) throw std::runtime_error("fixture power registration failed");
        driver.retireAt = DriverCall::Acquire;
        bool began = true;
        std::optional<OutputFault> fault;
        return endpoint.submit(clip,100,false,current(registered,submitted),fault,began) && !fault && !began;
    }
    bool stopped(unsigned stops = 1) const {
        return !endpoint.playing() && !endpoint.client_ && !endpoint.renderer_ && !endpoint.count_ && driver.stopped == stops;
    }
};
}

int main() {
    using namespace ymcc::keyfeedback;
    unsigned checks = 0, failures = 0;
    const auto test = [&](const char* name, auto run) {
        ++checks;
        EndpointFixture f;
        if (!run(f)) { ++failures; std::cerr << "FAIL " << name << '\n'; }
        else std::cout << "PASS " << name << '\n';
    };
    test("menu cold start primes once across packets and warm click plays immediately", [](auto&) {
        for (const auto name : {L"ChangeTabs",L"InnerTabs",L"DefaultOk",L"BasicNav",L"OpenSideMenu",L"CloseSideMenu"}) {
            const auto cue=std::find_if(cues.begin(),cues.end(),[&](const Cue& c){return c.name==name;});
            EndpointFixture burst;
            if (cue==cues.end() || !burst.menuBurst(*cue)) return false;
        }
        return true;
    });
    test("current power renders the expected PCM and leaves the stream live", [](auto& f) {
        f.prime(true,1);
        return f.service() == S_OK && f.endpoint.playing() && f.driver.released == std::vector<UINT32>{3} &&
            f.driver.buffer == std::array<int16_t,8>{0,0,1,2,3,4,0,0} && f.receipt.frames == 2;
    });
    test("sleep while reading padding never acquires an old packet", [](auto& f) {
        f.prime(true); f.driver.retireAt = DriverCall::Padding;
        return f.service() == S_FALSE && !f.driver.acquired && f.driver.released.empty() && f.stopped();
    });
    test("sleep while acquiring a packet returns zero frames and closes the old stream", [](auto& f) {
        f.prime(true); f.driver.retireAt = DriverCall::Acquire;
        return f.service() == S_FALSE && f.driver.acquired == 1 && f.driver.released == std::vector<UINT32>{0} &&
            !f.receipt.frames && f.stopped();
    });
    test("a failing acquire after revocation is not reported as an output failure", [](auto& f) {
        f.prime(true); f.driver.retireAt = DriverCall::Acquire; f.driver.result = E_FAIL;
        return f.service() == S_FALSE && f.driver.acquired == 1 && f.driver.released.empty() && f.stopped();
    });
    test("an in-flight release cannot be recalled but never continues the old stream", [](auto& f) {
        f.prime(true); f.driver.retireAt = DriverCall::Release;
        return f.service() == S_FALSE && f.driver.released == std::vector<UINT32>{2} && !f.receipt.frames && f.stopped();
    });
    test("an in-flight start stops exactly once if its power was revoked", [](auto& f) {
        f.prime(false); f.driver.retireAt = DriverCall::Start;
        return f.start() == S_FALSE && f.driver.started == 1 && f.receipt.starts == 1 && f.stopped();
    });
    test("a failed start after revocation retires without issuing Stop on an unstarted stream", [](auto& f) {
        f.prime(false); f.driver.retireAt = DriverCall::Start; f.driver.result = E_FAIL;
        return f.start() == S_FALSE && f.driver.started == 1 && !f.receipt.starts && f.stopped(0);
    });
    test("warm cue admission never reports revoked output as a device fault", [](auto& f) {
        f.prime(true);
        return f.revokedOnInput() && f.driver.released == std::vector<UINT32>{0} && f.stopped();
    });
    test("fresh power may submit from a new stream after an old packet was retired", [](auto& f) {
        f.prime(true); f.driver.retireAt = DriverCall::Acquire;
        if (f.service() != S_FALSE || !f.stopped()) return false;
        f.driver.retireAt = DriverCall::None;
        f.prime(true);
        return f.service() == S_OK && f.endpoint.playing() && f.driver.released == std::vector<UINT32>{0,2} &&
            f.receipt.frames == 2 && f.driver.stopped == 1;
    });
    std::cout << checks << " checks, " << failures << " failures\n";
    return failures ? 1 : 0;
}
