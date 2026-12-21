#pragma once
#include "sleep_power_revocation.h"
#include <windows.h>
#include <atomic>
#include <mutex>
#include <utility>
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>
#include <wrl/implements.h>
#include <algorithm>
#include <array>
#include <bit>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string_view>
#include <vector>

namespace ymcc::keyfeedback {
using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;
using namespace std::chrono_literals;
using Time = Clock::time_point;

struct PlaybackScope {
    std::uintptr_t window{};
    std::uint32_t pid{};
    bool (*check)(std::uintptr_t,std::uint32_t,std::uintptr_t) noexcept = nullptr;
    std::uintptr_t epoch{};
    bool current() const noexcept { return !check||check(window,pid,epoch); }
    bool operator==(const PlaybackScope&) const = default;
};

enum class CueIngress { NativeOnly, Page };
struct Cue {
    int priority;
    std::wstring_view name;
    const wchar_t* file;
    CueIngress ingress = CueIngress::NativeOnly;
    bool protectAttack{};
};
constexpr std::array cues{
    Cue{11,L"ShowModal",L"deck_ui_show_modal.wav",CueIngress::Page},
    Cue{12,L"HideModal",L"deck_ui_hide_modal.wav",CueIngress::Page},
    Cue{13,L"IntoGameDetail",L"deck_ui_into_game_detail.wav"},
    Cue{14,L"OutOfGameDetail",L"deck_ui_out_of_game_detail.wav"},
    Cue{15,L"PagedNavigation",L"deck_ui_navigation.wav"},
    Cue{16,L"ToggleOn",L"deck_ui_switch_toggle_on.wav",CueIngress::Page},
    Cue{17,L"ToggleOff",L"deck_ui_switch_toggle_off.wav",CueIngress::Page},
    Cue{18,L"SliderUp",L"deck_ui_slider_up.wav",CueIngress::Page,true},
    Cue{19,L"SliderDown",L"deck_ui_slider_down.wav",CueIngress::Page,true},
    Cue{20,L"ChangeTabs",L"deck_ui_tab_transition_01.wav",CueIngress::Page,true},
    Cue{21,L"DefaultOk",L"deck_ui_default_activation.wav",CueIngress::Page,true},
    Cue{22,L"OpenSideMenu",L"deck_ui_side_menu_fly_in.wav",CueIngress::Page,true},
    Cue{23,L"CloseSideMenu",L"deck_ui_side_menu_fly_out.wav",CueIngress::Page,true},
    Cue{24,L"BasicNav",L"deck_ui_misc_10.wav",CueIngress::Page,true},
    Cue{25,L"FailedNav",L"deck_ui_bumper_end_02.wav",CueIngress::Page},
    Cue{20,L"InnerTabs",L"deck_ui_misc_08.wav",CueIngress::Page,true}
};
constexpr unsigned channels = 2, rate = 44100, frameBytes = 4;
constexpr size_t maxAssetBytes = 384 * 1024;
constexpr size_t maxVoices = 48;
constexpr int maxPlaybackVolume = 130;

constexpr int16_t pcmSample(int32_t sample, int gain = 100) {
    return static_cast<int16_t>(std::clamp(gain == 100 ? sample : sample * gain / 100, -32768, 32767));
}

// Common page IPC is not an authority for presentation edges or wheel paging.
inline std::wstring_view wireCue(std::string_view name) {
    if(name.empty() || name.size()>16) return {};
    for(const auto& cue:cues)
        if(cue.ingress==CueIngress::Page && name.size()==cue.name.size() &&
            std::equal(name.begin(),name.end(),cue.name.begin())) return cue.name;
    return {};
}

struct Receipt {
    unsigned opens{}, starts{}, stops{}, closes{}, peakVoices{};
    uint64_t frames{};
};

// Register only for the lifetime of an active burst. COM callbacks never touch the player.
class DefaultRouteWatch final : public Microsoft::WRL::RuntimeClass<
    Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>, IMMNotificationClient> {
    const HANDLE changed_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
public:
    ~DefaultRouteWatch() { if (changed_) CloseHandle(changed_); }
    HANDLE event() const { return changed_; }
    IFACEMETHODIMP OnDefaultDeviceChanged(EDataFlow flow, ERole role, LPCWSTR) override {
        if (flow == eRender && role == eConsole && changed_) SetEvent(changed_);
        return S_OK;
    }
    IFACEMETHODIMP OnDeviceAdded(LPCWSTR) override { return S_OK; }
    IFACEMETHODIMP OnDeviceRemoved(LPCWSTR) override { return S_OK; }
    IFACEMETHODIMP OnDeviceStateChanged(LPCWSTR, DWORD) override { return S_OK; }
    IFACEMETHODIMP OnPropertyValueChanged(LPCWSTR, const PROPERTYKEY) override { return S_OK; }
};

inline uint32_t u32(const char* src) { uint32_t n; std::memcpy(&n, src, 4); return n; }
inline uint16_t u16(const char* src) { uint16_t n; std::memcpy(&n, src, 2); return n; }

enum class PcmReadFailure { None, Open, SizeQuery, SizeRange, Read, Container, TruncatedChunk, Format, Data, Exception };

constexpr bool canRetryPcmRead(PcmReadFailure failure) {
    return failure == PcmReadFailure::Open || failure == PcmReadFailure::SizeQuery ||
        failure == PcmReadFailure::Read || failure == PcmReadFailure::Exception;
}

constexpr const char* pcmReadFailureName(PcmReadFailure failure) {
    switch (failure) {
    case PcmReadFailure::Open: return "open-failed";
    case PcmReadFailure::SizeQuery: return "size-query-failed";
    case PcmReadFailure::SizeRange: return "file-size-out-of-range";
    case PcmReadFailure::Read: return "read-failed";
    case PcmReadFailure::Container: return "not-riff-wave";
    case PcmReadFailure::TruncatedChunk: return "truncated-chunk";
    case PcmReadFailure::Format: return "missing-or-unsupported-pcm-format";
    case PcmReadFailure::Data: return "missing-or-invalid-pcm-data";
    case PcmReadFailure::Exception: return "exception";
    default: return "unknown";
    }
}

// No identity or checksum check at runtime. Only read the PCM layout needed by the renderer.
inline std::vector<int16_t> readPcm(const std::filesystem::path& path, PcmReadFailure& failure) {
    const auto reject = [&failure](PcmReadFailure reason) { failure = reason; return std::vector<int16_t>{}; };
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file) return reject(PcmReadFailure::Open);
    const auto size = file.tellg();
    if (size < 0) return reject(PcmReadFailure::SizeQuery);
    if (size < 12 || size > static_cast<std::streamoff>(maxAssetBytes)) return reject(PcmReadFailure::SizeRange);
    std::vector<char> bytes(static_cast<size_t>(size));
    file.seekg(0);
    if (!file.read(bytes.data(), static_cast<std::streamsize>(bytes.size()))) return reject(PcmReadFailure::Read);
    if (std::memcmp(bytes.data(), "RIFF", 4) || std::memcmp(bytes.data()+8, "WAVE", 4)) return reject(PcmReadFailure::Container);
    bool pcm = false;
    size_t data = 0, length = 0;
    for (size_t p = 12; p + 8 <= bytes.size();) {
        const size_t n = u32(bytes.data() + p + 4);
        if (n > bytes.size() - p - 8) return reject(PcmReadFailure::TruncatedChunk);
        const char* payload = bytes.data() + p + 8;
        if (!std::memcmp(bytes.data() + p, "fmt ", 4) && n >= 16) {
            pcm = u16(payload) == 1 && u16(payload + 2) == channels && u32(payload + 4) == rate &&
                u16(payload + 12) == frameBytes && u16(payload + 14) == 16;
        } else if (!std::memcmp(bytes.data() + p, "data", 4)) {
            data = p + 8; length = n;
        }
        if (data && pcm) break;
        p += 8 + n + (n & 1);
    }
    if (!pcm) return reject(PcmReadFailure::Format);
    if (!data || !length || length % frameBytes) return reject(PcmReadFailure::Data);
    std::vector<int16_t> samples(length / 2);
    std::memcpy(samples.data(), bytes.data() + data, length);
    failure = PcmReadFailure::None;
    return samples;
}

enum class OutputFailure { Open, Prefill, Start, VoiceLimit, Render, DeviceInvalidated, Wait, Stall, Count };
inline constexpr std::array outputFailureNames{
    "endpoint-open", "buffer-prefill", "stream-start", "voice-limit", "render-service", "device-invalidated", "worker-wait", "render-stall"
};
static_assert(outputFailureNames.size() == static_cast<unsigned>(OutputFailure::Count) && outputFailureNames.size() < 32);

class OutputFailureBudget {
    std::atomic<unsigned> seen_{0};
public:
    bool select(OutputFailure stage) noexcept {
        const auto index = static_cast<unsigned>(stage);
        if (index >= outputFailureNames.size()) return false;
        const auto bit = 1u << index;
        return !(seen_.fetch_or(bit, std::memory_order_relaxed) & bit);
    }
};

struct OutputFault { OutputFailure stage; HRESULT code; };

// Only the synchronous submission site can name a cue. Worker faults belong to the stream.
constexpr const wchar_t* outputSubmissionAsset(std::optional<size_t> index) noexcept {
    return index && *index < cues.size() ? cues[*index].file : nullptr;
}

class Endpoint {
#ifdef YMCC_KEY_FEEDBACK_ENDPOINT_TEST
    friend struct EndpointFixture;
#endif
    struct Voice { const std::vector<int16_t>* pcm{}; size_t offset{}; };
    Receipt& r_;
    HANDLE gate_{}, renderEvent_{};
    bool gateOwned_{}, com_{}, opened_{}, started_{};
    ComPtr<IAudioClient> client_;
    ComPtr<IAudioRenderClient> renderer_;
    ComPtr<IMMDeviceEnumerator> routing_;
    ComPtr<DefaultRouteWatch> routeWatch_;
    UINT32 bufferFrames_{}, leadFrames_{};
    int pcmGain_{100};
    std::array<Voice,maxVoices> voices_{};
    size_t count_{};
    Time stalledAt_{};

    static constexpr UINT32 coldLead(bool protectAttack) noexcept {
        return protectAttack ? rate*18/1000 : 0;
    }

    HRESULT open(int volume, bool protectAttack) {
        gate_ = CreateMutexW(nullptr, FALSE, L"Local\\YeManCC.KeyFeedback.NativePlayback");
        if (!gate_) return HRESULT_FROM_WIN32(GetLastError());
        const DWORD taken = WaitForSingleObject(gate_, 0);
        gateOwned_ = taken == WAIT_OBJECT_0 || taken == WAIT_ABANDONED;
        if (!gateOwned_) return HRESULT_FROM_WIN32(ERROR_BUSY);
        auto hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        if (FAILED(hr)) return hr;
        com_ = true;
        ComPtr<IMMDeviceEnumerator> enumerator;
        ComPtr<IMMDevice> device;
        hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&enumerator));
        if (SUCCEEDED(hr)) {
            auto watch = Microsoft::WRL::Make<DefaultRouteWatch>();
            if (watch && watch->event() && SUCCEEDED(enumerator->RegisterEndpointNotificationCallback(watch.Get()))) {
                routing_ = enumerator;
                routeWatch_ = std::move(watch);
            }
        }
        if (SUCCEEDED(hr)) hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
        if (SUCCEEDED(hr)) hr = device->Activate(__uuidof(IAudioClient), CLSCTX_INPROC_SERVER, nullptr,
            reinterpret_cast<void**>(client_.GetAddressOf()));
        if (FAILED(hr)) return hr;
        WAVEFORMATEX format{WAVE_FORMAT_PCM, channels, rate, rate*frameBytes, frameBytes, 16, 0};
        constexpr DWORD flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
            AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | AUDCLNT_STREAMFLAGS_NOPERSIST;
        hr = client_->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 0, 0, &format, nullptr);
        if (SUCCEEDED(hr)) hr = client_->GetBufferSize(&bufferFrames_);
        if (SUCCEEDED(hr)) hr = client_->GetService(IID_PPV_ARGS(&renderer_));
        if (SUCCEEDED(hr)) {
            renderEvent_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
            if (!renderEvent_) return HRESULT_FROM_WIN32(GetLastError());
            hr = client_->SetEventHandle(renderEvent_);
        }
        if (SUCCEEDED(hr) && volume < 100) {
            ComPtr<IAudioStreamVolume> gain;
            hr = client_->GetService(IID_PPV_ARGS(&gain));
            float level = static_cast<float>(volume)/100.0f;
            const float levels[channels]{level, level};
            if (SUCCEEDED(hr)) hr = gain->SetAllVolumes(channels, levels);
        }
        if (SUCCEEDED(hr)) {
            pcmGain_ = (std::max)(100, volume);
            opened_ = true; ++r_.opens;
            // Prime a newly opened stream once. Warm submissions keep their original timing.
            leadFrames_ = coldLead(protectAttack);
        }
        return hr;
    }

    void fill(INT16* dest, size_t frames) {
        const size_t values = frames * channels;
        if (count_ == 1) {
            auto& v = voices_[0];
            const auto* source = v.pcm->data() + v.offset;
            if (pcmGain_ == 100) std::memcpy(dest, source, values * sizeof(int16_t));
            else for (size_t i=0; i<values; ++i) dest[i] = pcmSample(source[i], pcmGain_);
            v.offset += values;
        } else {
            for (size_t i=0; i<values; ++i) {
                int32_t mixed = 0;
                for (size_t v=0; v<count_; ++v) {
                    auto& voice = voices_[v];
                    if (voice.offset < voice.pcm->size()) mixed += (*voice.pcm)[voice.offset++];
                }
                dest[i] = pcmSample(mixed, pcmGain_);
            }
        }
        size_t live = 0;
        for (size_t i=0; i<count_; ++i) if (voices_[i].offset < voices_[i].pcm->size()) voices_[live++] = voices_[i];
        count_ = live;
    }

    template<class Current>
    HRESULT startCurrent(const Current& current) {
        if (!current()) { close(); return S_FALSE; }
        const auto hr = client_->Start();
        if (SUCCEEDED(hr)) { started_ = true; ++r_.starts; }
        if (!current()) { close(); return S_FALSE; }
        return hr;
    }

public:
    explicit Endpoint(Receipt& receipt) : r_(receipt) {}
    ~Endpoint() { close(); }
    HANDLE event() const { return renderEvent_; }
    bool playing() const { return started_; }
    HANDLE routeEvent() const { return routeWatch_ ? routeWatch_->event() : nullptr; }
    bool routeChanged() const { const auto signal=routeEvent(); return signal && WaitForSingleObject(signal,0)==WAIT_OBJECT_0; }
#ifdef YMCC_KEY_FEEDBACK_TEST
    ComPtr<DefaultRouteWatch> testWatcher() const { return routeWatch_; }
#endif
    Time deadline() const { return started_ ? stalledAt_ : Time::max(); }

    void close() {
        if (started_) {
            (void)client_->Stop();
            ++r_.stops;
        }
        started_ = false; count_ = 0; leadFrames_ = 0;
        renderer_.Reset(); client_.Reset();
        if (routing_) {
            (void)routing_->UnregisterEndpointNotificationCallback(routeWatch_.Get());
            routing_.Reset(); routeWatch_.Reset();
        }
        if (opened_) { ++r_.closes; opened_ = false; }
        if (renderEvent_) { CloseHandle(renderEvent_); renderEvent_ = nullptr; }
        if (com_) { CoUninitialize(); com_ = false; }
        if (gateOwned_) { ReleaseMutex(gate_); gateOwned_ = false; }
        if (gate_) { CloseHandle(gate_); gate_ = nullptr; }
    }

    template<class Current>
    HRESULT service(const Current& current) {
        const auto discard = [this] { close(); return S_FALSE; };
        UINT32 padding{};
        auto hr = client_->GetCurrentPadding(&padding);
        if (!current()) return discard();
        if (FAILED(hr)) return hr;
        if (!count_) {
            if (!padding) close();
            return S_OK;
        }
        size_t longest = 0;
        for (size_t i=0; i<count_; ++i) longest = std::max(longest, (voices_[i].pcm->size()-voices_[i].offset)/channels);
        if (padding > bufferFrames_) return E_UNEXPECTED;
        auto frames = static_cast<UINT32>(std::min<size_t>(longest+leadFrames_, bufferFrames_-padding));
        if (!frames) return S_OK;
        BYTE* buffer{};
        hr = renderer_->GetBuffer(frames, &buffer);
        if (FAILED(hr)) return current() ? hr : discard();
        const auto lead = (std::min)(leadFrames_,frames);
        leadFrames_ -= lead;
        if (lead) std::memset(buffer,0,lead*frameBytes);
        if (frames>lead) fill(reinterpret_cast<INT16*>(buffer)+lead*channels,frames-lead);
        if (!current()) {
            // Shared-mode GetBuffer must still be paired; zero commits no samples.
            (void)renderer_->ReleaseBuffer(0, 0);
            return discard();
        }
        hr = renderer_->ReleaseBuffer(frames, 0);
        if (!current()) return discard();
        if (SUCCEEDED(hr)) {
            r_.frames += frames-lead;
            stalledAt_ = Clock::now() + 3s;
        }
        return hr;
    }

    template<class Current>
    bool submit(const std::vector<int16_t>& clip, int volume, bool protectAttack, Current current,
                std::optional<OutputFault>& fault, bool& playbackBegan) {
        fault.reset();
        playbackBegan = false;
        if (!current()) return true;
        const bool cold = !started_;
        const auto opened = cold ? open(volume,protectAttack) : S_OK;
        if (!current()) { close(); return true; }
        if (FAILED(opened)) { fault = OutputFault{OutputFailure::Open, opened}; close(); return false; }
        if (routeChanged()) return true;
        if (count_ == voices_.size()) { fault = OutputFault{OutputFailure::VoiceLimit, S_OK}; return false; }
        voices_[count_++] = {&clip,0};
        r_.peakVoices = std::max(r_.peakVoices, static_cast<unsigned>(count_));
        const auto previousFrames = r_.frames;
        auto hr = service(current);
        if (hr == S_FALSE) return true; // Old output was already retired on this thread.
        auto stage = cold ? OutputFailure::Prefill : OutputFailure::Render;
        if (SUCCEEDED(hr) && cold && !routeChanged()) {
            stage = OutputFailure::Start;
            hr = startCurrent(current);
            if (hr == S_FALSE) return true;
        }
        if (FAILED(hr)) { fault = OutputFault{stage, hr}; close(); return false; }
        // On a warm stream, only a successful write containing this cue counts.
        playbackBegan = started_ && (cold || r_.frames != previousFrames);
        return true;
    }
};

#ifdef YMCC_KEY_FEEDBACK_TEST
struct IdleSample {
    DWORD ms{}, handlesBefore{}, handlesAfter{};
    ULONG64 cycles{}, cpu100ns{};
    bool noAudioState{}, measured{};
};

uint64_t ticks(FILETIME time) {
    return (static_cast<uint64_t>(time.dwHighDateTime) << 32) | time.dwLowDateTime;
}

IdleSample sampleIdle(DWORD ms, bool noAudioState) {
    IdleSample sample{ms,0,0,0,0,noAudioState,false};
    auto proc = GetCurrentProcess();
    FILETIME creation{}, exit{}, k0{}, u0{}, k1{}, u1{};
    ULONG64 c0{}, c1{};
    const bool before = GetProcessHandleCount(proc,&sample.handlesBefore) &&
        GetProcessTimes(proc,&creation,&exit,&k0,&u0) && QueryProcessCycleTime(proc,&c0);
    Sleep(ms); // CLI instrumentation only; the playback owner has no active work here.
    const bool after = QueryProcessCycleTime(proc,&c1) &&
        GetProcessTimes(proc,&creation,&exit,&k1,&u1) && GetProcessHandleCount(proc,&sample.handlesAfter);
    sample.measured = before && after;
    if (sample.measured) {
        sample.cpu100ns = ticks(k1)+ticks(u1)-ticks(k0)-ticks(u0);
        sample.cycles = c1-c0;
    }
    return sample;
}
#endif

class Owner {
#ifdef YMCC_KEY_FEEDBACK_QUEUE_TEST
    friend struct QueueFixture;
    Time queueTestNow_{};
#endif

    Time now() const {
#ifdef YMCC_KEY_FEEDBACK_QUEUE_TEST
        return queueTestNow_;
#else
        return Clock::now();
#endif
    }

    struct Asset { bool tried{}; std::vector<int16_t> pcm; };
    struct CueRequest {
        size_t index;
        sleeppower::SharedPowerV1 power;
        bool presentation;
        unsigned alternatives = 0;
        PlaybackScope scope{};
    };
    static_assert(cues.size() <= 32);

    static bool nextAlternative(CueRequest& request) {
        auto remaining = request.alternatives;
        if (!remaining) return false;
        auto best = static_cast<size_t>(std::countr_zero(remaining));
        for (remaining &= remaining - 1; remaining; remaining &= remaining - 1) {
            const auto index = static_cast<size_t>(std::countr_zero(remaining));
            if (cues[index].priority < cues[best].priority) best = index;
        }
        request.index = best;
        request.alternatives &= ~(1u << best);
        return true;
    }
    std::mutex mutex_;
    std::array<Asset, cues.size()> cache_{};
    std::filesystem::path root_;
    HANDLE wake_{};
    const sleeppower::Reader readPower_;
    void (*const missing_)(const wchar_t*, PcmReadFailure);
    sleeppower::RevocationMirrors* const revocations_;
    void (*const outputFault_)(OutputFault, std::optional<size_t>);
    OutputFailureBudget outputFailures_;
    std::optional<CueRequest> pendingEdge_, pending_;
    sleeppower::SharedPowerV1 throttlePower_;
    Time edgeDue_{}, due_{}, edgeLeadUntil_{}, blocked_{}, retry_{}, presentationRetry_{};
    PlaybackScope blockedScope_;
    std::atomic<unsigned> epoch_{1};
    std::array<Time, cues.size()> assetRetryAfter_{}; // Under mutex_; max() means no further reads.
    bool permitted_{}, retired_{};
    int volume_{100};
#ifdef YMCC_KEY_FEEDBACK_TEST
    ComPtr<DefaultRouteWatch> testWatch_;
#endif

    void reportOutputFault(OutputFault fault, std::optional<size_t> submittedCue = std::nullopt) noexcept {
        if (outputFault_ && outputFailures_.select(fault.stage)) {
            try { outputFault_(fault, submittedCue); } catch (...) {}
        }
    }

    const std::vector<int16_t>& pcm(size_t index) {
        auto& asset = cache_[index];
        const bool first = !asset.tried;
        if (!first) {
            if (!asset.pcm.empty()) return asset.pcm;
            std::lock_guard lock(mutex_);
            if (now() < assetRetryAfter_[index]) return asset.pcm;
        }
#ifdef YMCC_KEY_FEEDBACK_TEST
        ++testReads;
#endif
        auto failure = PcmReadFailure::None;
        try { asset.pcm = readPcm(root_ / cues[index].file, failure); }
        catch (...) { failure = PcmReadFailure::Exception; }
        asset.tried = true;
        if (asset.pcm.empty()) {
            {
                std::lock_guard lock(mutex_);
                assetRetryAfter_[index] = first && canRetryPcmRead(failure) ? now() + 2s : Time::max();
            }
#ifdef YMCC_KEY_FEEDBACK_TEST
            ++testMisses;
#endif
            if (!first) return asset.pcm;
            if (missing_) {
                try { missing_(cues[index].file, failure); } catch (...) {}
            } else {
                OutputDebugStringW(L"YMCC key feedback unavailable: ");
                OutputDebugStringW(cues[index].file);
                OutputDebugStringW(L"\n");
            }
        }
        return asset.pcm;
    }

    void clearPending() { // Under mutex_.
        pendingEdge_.reset();
        pending_.reset();
        edgeLeadUntil_ = blocked_ = {};
        blockedScope_ = {};
    }

    void worker() {
#ifdef YMCC_KEY_FEEDBACK_TEST
        auto& receipt = testReceipt;
#else
        Receipt receipt;
#endif
        Endpoint output(receipt);
        drain(output);
    }

    template<class Output, class Wait = decltype(&WaitForMultipleObjects)>
    void drain(Output& output, Wait wait = &WaitForMultipleObjects) {
        unsigned activeEpoch = 0;
        sleeppower::SharedPowerV1 activePower;
        bool activePresentation = false;
        PlaybackScope activeScope;
        sleeppower::RevocationMirrors::Registration observed;
        sleeppower::SharedPowerV1 observedPower;
        const auto current = [this, &observed](const auto& power, unsigned generation) {
            return epoch_.load(std::memory_order_acquire) == generation &&
                (!observed || !observed.cancelled()) &&
                sleeppower::powerCurrent(readPower_, power);
        };
        const auto activeCurrent = [&] { return current(activePower, activeEpoch) && activeScope.current(); };
        for (;;) {
            if (observed && observed.cancelled()) {
                output.close();
                {
                    std::lock_guard lock(mutex_);
                    const auto retire = [&](auto& pending) {
                        if (pending && (sleeppower::samePowerRevocation(observedPower,pending->power) ||
                            !sleeppower::powerCurrent(readPower_,pending->power))) pending.reset();
                    };
                    retire(pendingEdge_);
                    retire(pending_);
                }
                observed.reset();
            }
            auto next = Time::max();
            std::optional<CueRequest> cue;
            Time dequeuedAt;
            int volume = 0;
            unsigned generation = 0;
            {
                std::unique_lock lock(mutex_);
                generation = epoch_.load(std::memory_order_relaxed);
                if (output.event() && !activeCurrent()) {
                    lock.unlock();
                    output.close();
                    continue;
                }
                dequeuedAt = now();
                if (pendingEdge_) {
                    if (edgeDue_ <= dequeuedAt) cue = std::exchange(pendingEdge_, std::nullopt);
                    else next = edgeDue_;
                } else {
                    if (pending_ && dequeuedAt < retry_) pending_.reset();
                    if (pending_) {
                        next = (std::max)(due_, edgeLeadUntil_);
                        if (next <= dequeuedAt) cue = std::exchange(pending_, std::nullopt);
                    }
                }
                if (cue) volume = volume_;
                else if (next == Time::max() && !output.event()) {
#ifdef YMCC_KEY_FEEDBACK_TEST
                    testWatch_.Reset();
#endif
                    CloseHandle(std::exchange(wake_, nullptr));
                    return;
                }
            }
            if (cue) {
                if (!cue->scope.current()) continue;
                if (revocations_ && (!observed || !sleeppower::samePowerRevocation(observedPower,cue->power))) {
                    output.close();
                    observed = revocations_->observe(readPower_,cue->power);
                    if (!observed) continue;
                    observedPower = cue->power;
                }
                if (!current(cue->power, generation)) continue;
                auto clip = &pcm(cue->index);
                while (clip->empty() && nextAlternative(*cue) &&
                       cue->scope.current() && current(cue->power, generation)) clip = &pcm(cue->index);
                if (!clip->empty() && cue->scope.current() && current(cue->power, generation)) {
                    if (!cue->presentation) {
                        std::lock_guard lock(mutex_);
                        if (epoch_.load(std::memory_order_relaxed) != generation || !cue->scope.current() ||
                            !sleeppower::samePowerRevocation(throttlePower_, cue->power)) continue;
                        // Only a playable clip consumes the debounce; ordinary work admitted
                        // during this cold read still belongs to the same burst.
                        blocked_ = dequeuedAt + 50ms;
                        blockedScope_ = cue->scope;
                        if (pending_ && pending_->scope == cue->scope && due_ - 1ms < blocked_) pending_.reset();
                    }
                    // Let the presentation attack lead into the same visible page.
                    // Otherwise, a new owner must not inherit voices from the old one.
                    if (output.event() && (!sleeppower::samePowerRevocation(activePower, cue->power) || !activeScope.current() ||
                        (!activePresentation && activeScope != cue->scope))) output.close();
                    activeEpoch = generation;
                    activePower = cue->power;
                    activePresentation = cue->presentation;
                    activeScope = cue->scope;
                    std::optional<OutputFault> fault;
                    bool playbackBegan = false;
                    const auto submit = [&]{
                        return output.submit(*clip, volume, cues[cue->index].protectAttack, activeCurrent, fault, playbackBegan);
                    };
                    bool submitted = submit();
                    bool routeChanged = output.routeChanged();
                    const bool invalidated = !submitted && fault && fault->code == AUDCLNT_E_DEVICE_INVALIDATED;
                    if (!playbackBegan && (routeChanged || invalidated)) {
                        // WASAPI can invalidate the client before the route callback arrives.
                        // Retry once after retiring the old stream, with the same power and epoch checks.
                        output.close();
                        submitted = submit();
                        routeChanged = output.routeChanged();
                    }
                    if (routeChanged) output.close();
                    else if (!submitted) {
                        backoff(activePower, activeEpoch, activePresentation, activeScope);
                        if (fault) reportOutputFault(*fault, cue->index);
                    }
                    else if (activePresentation && playbackBegan) {
                        std::lock_guard lock(mutex_);
                        // Both cue classes share this endpoint; a started presentation proves it recovered.
                        if (epoch_.load(std::memory_order_relaxed) == activeEpoch) {
                            retry_ = presentationRetry_ = {};
                            // Keep the window cue's attack ahead of the next ordinary batch.
                            // The same event-driven endpoint can already mix later current cues.
                            edgeLeadUntil_ = now() + 50ms;
                        }
                    }
#ifdef YMCC_KEY_FEEDBACK_TEST
                    { std::lock_guard lock(mutex_); testWatch_ = output.testWatcher(); }
#endif
                }
                continue;
            }
            next = (std::min)(next, output.deadline());
            const auto remaining = std::chrono::ceil<std::chrono::milliseconds>(next - now()).count();
            const auto routeChange=output.routeEvent();
            const auto render=output.event();
            HANDLE events[4]{wake_};
            DWORD count=1, powerIndex=MAXDWORD, routeIndex=MAXDWORD, renderIndex=MAXDWORD;
            if(observed){powerIndex=count;events[count++]=observed.event();}
            if(routeChange){routeIndex=count;events[count++]=routeChange;}
            if(render){renderIndex=count;events[count++]=render;}
            const DWORD ready = wait(count, events, FALSE,
                static_cast<DWORD>((std::max)(int64_t{0},remaining)));
            if (observed && ready == WAIT_OBJECT_0 + powerIndex) continue; // Retire only the revoked burst above.
            // Retire only this endpoint. The worker rechecks each pending cue against current power.
            if (routeChange && ready == WAIT_OBJECT_0 + routeIndex) output.close();
            else if (render && ready == WAIT_OBJECT_0 + renderIndex) {
                if (!activeCurrent()) { output.close(); continue; }
                const auto hr=output.service(activeCurrent);
                if (hr==AUDCLNT_E_DEVICE_INVALIDATED) { output.close(); reportOutputFault({OutputFailure::DeviceInvalidated, hr}); }
                else if (FAILED(hr)) {
                    output.close(); backoff(activePower, activeEpoch, activePresentation, activeScope);
                    reportOutputFault({OutputFailure::Render, hr});
                }
            } else if (ready == WAIT_FAILED || (ready == WAIT_TIMEOUT && Clock::now() >= output.deadline())) {
                const auto code = ready == WAIT_FAILED ? HRESULT_FROM_WIN32(GetLastError()) : S_OK;
                output.close();
                backoff(activePower, activeEpoch, activePresentation, activeScope);
                reportOutputFault({ready == WAIT_FAILED ? OutputFailure::Wait : OutputFailure::Stall, code});
            }
        }
    }

    void backoff(const sleeppower::SharedPowerV1& power, unsigned generation, bool presentation, const PlaybackScope& scope) {
        std::lock_guard lock(mutex_);
        const bool sameEpoch = epoch_.load(std::memory_order_relaxed) == generation;
        // Ordinary focus can change without advancing the audio epoch.
        if (!scope.current()) return;
        // A newer window edge already admitted during this open is still eligible.
        if ((!sameEpoch && !(presentation && pendingEdge_ &&
                sleeppower::samePowerRevocation(pendingEdge_->power, power))) ||
            !sleeppower::powerCurrent(readPower_, power)) return;
        if (sameEpoch) clearPending();
        retry_ = Clock::now() + 2s;
        if (presentation) presentationRetry_ = retry_;
    }

    static DWORD WINAPI work(void* state) noexcept {
        auto& owner = *static_cast<Owner*>(state);
        try { owner.worker(); }
        catch (...) {
            std::lock_guard lock(owner.mutex_);
            owner.clearPending();
            owner.presentationRetry_ = owner.retry_ = Clock::now() + 2s;
            if (owner.wake_) CloseHandle(std::exchange(owner.wake_, nullptr));
        }
        return 0;
    }

public:
    explicit Owner(std::filesystem::path root, sleeppower::Reader readPower,
                   void (*missing)(const wchar_t*, PcmReadFailure) = nullptr, sleeppower::RevocationMirrors* revocations = nullptr,
                   void (*outputFault)(OutputFault, std::optional<size_t>) = nullptr)
        : root_(std::move(root)), readPower_(readPower), missing_(missing), revocations_(revocations), outputFault_(outputFault) {}

#ifdef YMCC_KEY_FEEDBACK_TEST
    bool testBusy() {
        std::lock_guard lock(mutex_);
        return wake_ != nullptr;
    }
    bool testNotifyRoute(EDataFlow flow, ERole role) {
        ComPtr<DefaultRouteWatch> watch;
        { std::lock_guard lock(mutex_); watch=testWatch_; }
        return watch && SUCCEEDED(watch->OnDefaultDeviceChanged(flow,role,nullptr));
    }
    Receipt testReceipt{};
    unsigned testReads{}, testMisses{}, testWorkStarts{};
#endif

    void configure(bool enabled, int volume) {
        std::lock_guard lock(mutex_);
        if (retired_ || (permitted_ == enabled && volume_ == volume)) return;
        permitted_ = enabled;
        volume_ = volume;
        clearPending();
        epoch_.fetch_add(1, std::memory_order_release);
        if (wake_) SetEvent(wake_);
    }

    void cancel(bool retire = false) {
        std::lock_guard lock(mutex_);
        retired_ |= retire;
        clearPending();
        if (!wake_) return;
        epoch_.fetch_add(1, std::memory_order_release);
        SetEvent(wake_);
    }

    void request(std::wstring_view name, const sleeppower::SharedPowerV1& power, PlaybackScope scope = {}) {
        enqueue(name,power,false,scope);
    }

    void presentation(bool visible, const sleeppower::SharedPowerV1& power) {
        enqueue(visible ? L"IntoGameDetail" : L"OutOfGameDetail",power,true);
    }

private:
    void enqueue(std::wstring_view name, const sleeppower::SharedPowerV1& power, bool presentation, PlaybackScope scope = {}) {
        const auto cue = std::find_if(cues.begin(), cues.end(), [&](const Cue& entry) { return entry.name == name; });
        if (cue == cues.end()) return;
        const auto index = static_cast<size_t>(cue - cues.begin());
        std::lock_guard lock(mutex_);
        if (retired_ || !permitted_ || volume_ <= 0 || volume_ > maxPlaybackVolume) return;
        const auto tick = now();
        const bool unavailable = tick < assetRetryAfter_[index];
        if (!presentation && unavailable) return;
        sleeppower::SharedPowerV1 admittedPower;
        if (!scope.current() || !sleeppower::powerAdmitted(power) || !sleeppower::capturePower(readPower_, admittedPower) ||
            !sleeppower::samePowerRevocation(power, admittedPower)) return;
        // A receipt can carry an earlier publication of the same live scope.
        // Queue ordering and debounce use the checked live snapshot, not receipt age.
        if (!sleeppower::samePowerRevocation(throttlePower_, admittedPower)) {
            throttlePower_ = admittedPower;
            clearPending();
            retry_ = presentationRetry_ = {};
        }
        unsigned alternatives = 0;
        if (presentation) {
            const bool duringBackoff = tick < presentationRetry_ && !pendingEdge_;
            // The window changed even if there is no clip to play. Retire the
            // previous burst and its debounce without starting an idle worker.
            epoch_.fetch_add(1, std::memory_order_release);
            clearPending();
            if (unavailable || duringBackoff) {
                if (wake_) SetEvent(wake_);
                return;
            }
        } else {
            if (tick < retry_ || (tick < blocked_ && blockedScope_.current())) return;
            // A fallback clip must never inherit another window's admission.
            if (pending_ && pending_->scope == scope) {
                if (pending_->index == index) return;
                if (cues[pending_->index].priority <= cue->priority) {
                    pending_->alternatives |= 1u << index;
                    return;
                }
                alternatives = pending_->alternatives | (1u << pending_->index);
            }
        }
        if (!wake_) {
            wake_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
            if (!wake_) return;
            if (!QueueUserWorkItem(work, this, WT_EXECUTELONGFUNCTION)) {
                CloseHandle(std::exchange(wake_, nullptr));
                return;
            }
#ifdef YMCC_KEY_FEEDBACK_TEST
            ++testWorkStarts;
#endif
        } else if (presentation || !pending_) SetEvent(wake_);
        if (presentation) {
            pendingEdge_ = CueRequest{index, admittedPower, true};
            edgeDue_ = tick + 1ms;
        } else {
            // A higher priority only moves the deadline later; the worker is already armed.
            pending_ = CueRequest{index, admittedPower, false, alternatives, scope};
            due_ = tick + 1ms;
        }
    }
};
}
