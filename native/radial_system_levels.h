#pragma once
#include <windows.h>
#include <powrprof.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <wrl/client.h>
#include <algorithm>
#include <cmath>
#include <memory>
#include "json.hpp"
#include "power_source_state.h"

namespace ymcc::radial {
// The WebView and gamepad serial owners both initialize COM. Only the
// default multimedia playback endpoint is eligible; microphone and mute are
// not written. The source identity is checked again on every Apply.
template<class Current, class Utf8>
nlohmann::json playbackLevel(const nlohmann::json& args, bool write, Current current, Utf8 utf8, int delta = 0) {
    using Microsoft::WRL::ComPtr;
    using Json = nlohmann::json;
    ComPtr<IMMDeviceEnumerator> enumerator;
    ComPtr<IMMDevice> device;
    ComPtr<IAudioEndpointVolume> volume;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&enumerator))) ||
        FAILED(enumerator->GetDefaultAudioEndpoint(eRender, eMultimedia, &device))) return {{"ok", false}};
    const auto deviceId = [&](IMMDevice* endpoint) {
        LPWSTR rawId = nullptr;
        const auto hr = endpoint->GetId(&rawId);
        const std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> id(rawId, CoTaskMemFree);
        return SUCCEEDED(hr) && id ? utf8(id.get()) : std::string{};
    };
    const auto source = deviceId(device.Get());
    if (source.empty() || FAILED(device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_INPROC_SERVER, nullptr,
        reinterpret_cast<void**>(volume.GetAddressOf())))) return {{"ok", false}};
    auto read = [&]() -> int {
        float scalar = -1;
        if (FAILED(volume->GetMasterVolumeLevelScalar(&scalar)) || !std::isfinite(scalar) || scalar < 0 || scalar > 1) return -1;
        return static_cast<int>(std::lround(scalar * 100));
    };
    int observed = read();
    if (observed < 0 || !current()) return {{"ok", false}};
    auto frame = [&](bool ok) -> Json {
        BOOL muted = FALSE;
        const bool silence = SUCCEEDED(volume->GetMute(&muted)) && muted != FALSE;
        return {{"ok", ok}, {"value", observed}, {"source", source}, {"muted", silence}};
    };
    if (!write) return frame(true);
    const int expected = observed;
    if (!delta && (args.at("source") != source || args.at("expected") != expected)) return frame(false);
    const int target = delta ? (std::max)(0, (std::min)(100, expected + delta)) : args.at("value").get<int>();
    if (target == observed) return frame(true);
    ComPtr<IMMDevice> stillDefault;
    if (FAILED(enumerator->GetDefaultAudioEndpoint(eRender, eMultimedia, &stillDefault)) || deviceId(stillDefault.Get()) != source)
        return {{"ok", false}};
    observed = read();
    if (observed < 0 || !current()) return {{"ok", false}};
    if (expected != observed || FAILED(volume->SetMasterVolumeLevelScalar(static_cast<float>(target) / 100.f, nullptr))) return frame(false);
    observed = read();
    if (observed < 0 || !current()) return {{"ok", false}};
    auto result = frame(true);
    if (delta) {
        // A device change during the write retires the old endpoint's receipt.
        ComPtr<IMMDevice> confirmed;
        if (FAILED(enumerator->GetDefaultAudioEndpoint(eRender, eMultimedia, &confirmed)) ||
            deviceId(confirmed.Get()) != source || !current()) return {{"ok", false}};
        result["previous"] = expected;
    }
    return result;
}

// Reuse the same fixed power scheme, video setting and AC/DC side as the
// controller brightness shortcut. The percentage is a plan read-back, not
// a claim that the panel itself returned a brightness measurement.
template<class Current>
nlohmann::json brightnessLevel(const nlohmann::json& args, bool write, Current current,
                                const GUID& scheme, const GUID& group, const GUID& setting) {
    using Json = nlohmann::json;
    const auto side = [&]() -> int {
        GUID* active = nullptr;
        const bool matching = PowerGetActiveScheme(nullptr, &active) == ERROR_SUCCESS && active && IsEqualGUID(*active, scheme);
        if (active) LocalFree(active);
        SYSTEM_POWER_STATUS status{};
        return matching && ymcc::powerSource::read(status) && status.ACLineStatus <= 1 ? status.ACLineStatus : -1;
    };
    const int initialSide = side();
    if (initialSide < 0 || !current()) return {{"ok", false}};
    const bool dc = initialSide == 0;
    const auto read = dc ? PowerReadDCValueIndex : PowerReadACValueIndex;
    const auto set = dc ? PowerWriteDCValueIndex : PowerWriteACValueIndex;
    const auto source = dc ? "dc" : "ac";
    ULONG observed = 0;
    if (read(nullptr, &scheme, &group, &setting, &observed) != ERROR_SUCCESS || observed > 100) return {{"ok", false}};
    const auto frame = [&](bool ok, bool saved = false) -> Json {
        return {{"ok", ok}, {"value", observed}, {"source", source}, {"saved", saved}};
    };
    const auto stillCurrent = [&] { return current() && side() == initialSide && current(); };
    if (!write) return stillCurrent() ? frame(true) : Json{{"ok", false}};
    if (args.at("source") != source || args.at("expected") != observed) return frame(false);
    const auto target = args.at("value").get<ULONG>();
    if (!stillCurrent()) return {{"ok", false}};
    // Also re-apply an unchanged target: an earlier plan write may have
    // succeeded while the corresponding PowerSetActiveScheme failed.
    if (target != observed && set(nullptr, &scheme, &group, &setting, target) != ERROR_SUCCESS) return frame(false);
    if (read(nullptr, &scheme, &group, &setting, &observed) != ERROR_SUCCESS || observed > 100) return {{"ok", false}};
    if (observed != target) return frame(false);
    if (!stillCurrent()) return {{"ok", false}, {"saved", true}};
    const bool applied = PowerSetActiveScheme(nullptr, &scheme) == ERROR_SUCCESS;
    if (!stillCurrent()) return {{"ok", false}, {"saved", true}};
    if (!applied) return frame(false, true);
    // Activation can race another writer. The Y menu retires its global
    // restore journal on success, so never acknowledge a pre-activation value.
    if (read(nullptr, &scheme, &group, &setting, &observed) != ERROR_SUCCESS || !stillCurrent())
        return {{"ok", false}, {"saved", true}};
    if (observed > 100) return {{"ok", false}};
    return observed == target ? frame(true, true) : frame(false);
}
}
