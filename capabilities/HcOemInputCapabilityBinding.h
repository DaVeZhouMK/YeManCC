// AI-NAV[oem-input]: Follow native/main.cpp oemUnifiedInputBindingFor; AI-INDEX.json separates OEM and external-controller routes.
// Bind the existing model/profile/catalog; key-up, hook disable and raw-source release stay with the native owner.
// A chassis model binding does not grant vendor extras to an external physical controller.
#pragma once
#include "hc-device-catalog.generated.h"
#include "HcOneXVendorInputContract.h"
#include <array>
#include <string>
#include <string_view>
#include <utility>

namespace ymcc::capabilities::oem {
namespace gpd {
// YMCC-owned chassis; keep this identity paired with PinnedFanSourceCatalog.cs.
// Matching the chassis does not grant any Win5 non-input capability.
inline constexpr Device winMax3{
    "ymcc.device.GPDWinMax3", "YeManCC.SourceDevices.GPDWinMax3",
    "YeManCC.SourceDevices.GPDWinMax3", false, 0, 0};
inline constexpr bool matchesWinMax3(std::string_view manufacturer, std::string_view board) noexcept {
    return manufacturer == "GPD" && board == "G1638-01";
}
inline constexpr bool isWinMax3(std::string_view cls) noexcept {
    return cls == winMax3.consumerClass;
}
inline constexpr bool winMax3HidMatches(unsigned vid, unsigned pid, unsigned page,
                                        unsigned usage, unsigned inputBytes) noexcept {
    return vid == 0x2F24 && pid == 0x0137 && page == 0xFF00 && usage == 0x0001 && inputBytes >= 11;
}
} // namespace gpd

namespace variant {
inline constexpr std::string_view airKeys="YeManCC.Keyboard.Air";
}
namespace onex {
// YMCC-owned chassis; not an alias for the HC AMD Apex or a vendor-HID admission.
inline constexpr Device apexAir{
    "ymcc.device.OneXPlayerApexAir", "YeManCC.SourceDevices.OneXPlayerApexAir",
    "YeManCC.SourceDevices.OneXPlayerApexAir", false, 0, 0};
inline constexpr bool matchesApexAir(std::string_view manufacturer, std::string_view board) noexcept {
    return manufacturer == "ONE-NETBOOK" && board == "ONEXPLAYER APEX AIR";
}
inline constexpr bool isApexAir(std::string_view cls) noexcept {
    return cls == apexAir.consumerClass;
}
// Enroll a chassis only after both the interface and the split keyboard edges
// are qualified; existing OneX HID/keyboard routes are not aliases for this signal.
inline constexpr bool usesCommonKeyboardSignal(std::string_view cls) noexcept {
    return isApexAir(cls) || cls == variant::airKeys;
}
inline constexpr bool commonKeyboardInterfaceMatches(std::wstring_view path) noexcept {
    constexpr std::wstring_view prefix = LR"(\\?\hid#vid_1a86&pid_fe00&mi_00#)";
    constexpr std::wstring_view suffix = L"#{884b96c3-56ef-11d1-bc8c-00a0c91405dd}";
    const auto equal = [](std::wstring_view input, std::wstring_view expected) {
        for (std::size_t i = 0; i < expected.size(); ++i) {
            const auto ch = input[i];
            if ((ch >= L'A' && ch <= L'Z' ? ch + (L'a' - L'A') : ch) != expected[i]) return false;
        }
        return true;
    };
    if (path.size() <= prefix.size() + suffix.size() || !equal(path, prefix) ||
        !equal(path.substr(path.size() - suffix.size()), suffix)) return false;
    return path.substr(prefix.size(), path.size() - prefix.size() - suffix.size()).find(L'#') == std::wstring_view::npos;
}
inline constexpr const char* commonKeyboardCaptureRoute(std::string_view key) noexcept {
    return key == "turbo" ? "onex-common-raw-keyboard" : "keyboard-vk";
}
} // namespace onex

namespace aokzoe {
// AOKZOEA1.cs OEMChords; A1Pro -> A1, A1X/A2 -> A1Pro.
// These six operations describe three controls, not six independent buttons.
// No rear-button protocol, EC unlock, or new model is inferred by this metadata.
inline constexpr bool hasA1KeyboardOperations(std::string_view deviceClass) noexcept {
    return deviceClass == "HandheldCompanion.Devices.AOKZOEA1" ||
        deviceClass == "HandheldCompanion.Devices.AOKZOEA1Pro" ||
        deviceClass == "HandheldCompanion.Devices.AOKZOEA1X" ||
        deviceClass == "HandheldCompanion.Devices.AOKZOEA2";
}
inline constexpr std::array<std::string_view, 2> physicalKeyIds(
        std::string_view deviceClass, std::string_view key) noexcept {
    if (!hasA1KeyboardOperations(deviceClass)) return {};
    if (key == "home" || key == "homelp") return {"home", {}};
    if (key == "keyboard") return {"keyboard", {}};
    if (key == "turbo") return {"turbo", {}};
    if (key == "homekb") return {"home", "keyboard"};
    if (key == "hometb") return {"home", "turbo"};
    return {};
}
} // namespace aokzoe

// Exact ONEX identity input to the existing shared OEM/motion/lighting consumers.
// Fixed HC f2e58468 IDevice factory: two manufacturers, 21 product labels.
// Source SHA256 f608b6f5a165e8b74a48d09d81fa5316c72273c0efd721327b1d2deccf1d5a47.
// Inputs already use the native DMI trim/uppercase normalization. No substring,
// marketing-name, CPU, or systemProduct fallback grants a device class.
inline constexpr bool oneXManufacturerMatches(std::string_view manufacturer) noexcept {
    return manufacturer == "ONE-NETBOOK" || manufacturer == "ONE-NETBOOK TECHNOLOGY CO., LTD.";
}
inline constexpr std::string_view resolveOneXDeviceClass(std::string_view manufacturer,
        std::string_view product, std::string_view version) noexcept {
    if (!oneXManufacturerMatches(manufacturer)) return {};
    if (product == "ONE XPLAYER" || product == "ONEXPLAYER MINI PRO") {
        if (version == "1002-C") return "HandheldCompanion.Devices.OneXPlayerMiniIntel";
        if (version == "V03") return "HandheldCompanion.Devices.OneXPlayerMiniPro";
        return "HandheldCompanion.Devices.OneXPlayerMiniAMD";
    }
    struct Rule { std::string_view product, deviceClass; };
    constexpr Rule rules[] = {
        {"ONEXPLAYER X1 I", "HandheldCompanion.Devices.OneXPlayerX1Intel"},
        {"ONEXPLAYER X1 A", "HandheldCompanion.Devices.OneXPlayerX1AMD"},
        {"ONEXPLAYER X1Z", "HandheldCompanion.Devices.OneXPlayerX1AMD"},
        {"ONEXPLAYER X1 MINI", "HandheldCompanion.Devices.OneXPlayerX1Mini"},
        {"ONEXPLAYER X1PRO", "HandheldCompanion.Devices.OneXPlayerX1Pro"},
        {"ONEXPLAYER APEX", "HandheldCompanion.Devices.OneXPlayerApex"},
        {"ONEXPLAYERAPEX", "HandheldCompanion.Devices.OneXPlayerApex"},
        {"ONEXPLAYER X2", "HandheldCompanion.Devices.OneXPlayerX2"},
        {"ONEXPLAYER X2MINI PRO", "HandheldCompanion.Devices.OneXPlayerX2MiniPro"},
        {"ONEXPLAYER G1 I", "HandheldCompanion.Devices.OneXPlayerG1Intel"},
        {"ONEXPLAYER G1 A", "HandheldCompanion.Devices.OneXPlayerG1AMD"},
        {"ONEXPLAYER F1", "HandheldCompanion.Devices.OneXPlayerOneXFly"},
        {"ONEXPLAYER F1PRO", "HandheldCompanion.Devices.OneXPlayerOneXFlyF1Pro"},
        {"ONEXPLAYER MINI A07", "HandheldCompanion.Devices.OneXPlayerMiniAMD"},
        {"ONEXPLAYER 2 ARP23", "HandheldCompanion.Devices.OneXPlayer2"},
        {"ONEXPLAYER 2 PRO ARP23P", "HandheldCompanion.Devices.OneXPlayer2Pro"},
        {"ONEXPLAYER 2 PRO ARP23P EVA-01", "HandheldCompanion.Devices.OneXPlayer2Pro"},
        {"ONEXPLAYER 3", "HandheldCompanion.Devices.OneXPlayer3"},
        {"ONEXPLAYER-3", "HandheldCompanion.Devices.OneXPlayer3"},
    };
    for (const auto& rule : rules) if (product == rule.product) return rule.deviceClass;
    return {};
}

// Qualified naming variants only select a keyboard profile. They never
// return a factory class, motion matrix, HID initialization or EC address.
namespace variant {
inline constexpr std::string_view flyKeys="YeManCC.Keyboard.Fly";
inline constexpr std::string_view aokKeys="YeManCC.Keyboard.Aok";
inline constexpr bool keyboardOnly(std::string_view cls) noexcept {
    return cls==flyKeys||cls==airKeys||cls==aokKeys;
}
struct Match { std::string_view keyboard, reason; };
inline constexpr std::string_view aokClass(std::string_view board) noexcept {
    if(board=="AOKZOE A1 AR07")return "HandheldCompanion.Devices.AOKZOEA1";
    if(board=="AOKZOE A1 PRO")return "HandheldCompanion.Devices.AOKZOEA1Pro";
    if(board=="AOKZOE A1X")return "HandheldCompanion.Devices.AOKZOEA1X";
    if(board=="AOKZOE A2 PRO")return "HandheldCompanion.Devices.AOKZOEA2";
    return {};
}
inline std::string label(std::string_view text) {
    if(text.empty()||text.size()>96)return {};
    std::string result;
    bool separator=false;
    for(char c:text){
        if(c==' '||c=='-'||c=='_'){separator=!result.empty();continue;}
        if(!((c>='A'&&c<='Z')||(c>='0'&&c<='9')))return {};
        if(separator)result+=' ';
        separator=false;
        result+=c;
    }
    // Strip only a complete engineering suffix. SKU tokens remain significant.
    for(std::string_view suffix:{" ENGINEERING SAMPLE"," ES"," EVT"," DVT"," PVT"}){
        if(result.size()>suffix.size()&&result.compare(result.size()-suffix.size(),suffix.size(),suffix)==0){
            result.resize(result.size()-suffix.size());
            break;
        }
    }
    return result;
}
inline Match match(std::string_view manufacturer,std::string_view board,
                   std::string_view system,std::string_view processor) {
    const bool aok=manufacturer=="AOKZOE";
    if(!aok&&!oneXManufacturerMatches(manufacturer))return {{},"other-manufacturer"};
    const auto key=label(board);
    if(key.empty()||key!=label(system))return {{},"missing-or-conflicting-model"};
    if(aok){
        if(key=="AOKZOE A1 AR07"||key=="AOKZOE A1 PRO"||key=="AOKZOE A1X"||key=="AOKZOE A2 PRO")
            return {aokKeys,"aok-keyboard"};
        return {{},"unreviewed-aok-model"};
    }
    // OneXConsole 0.10.4-fix3 uses the same F1 profile for F1 EVA-01.
    if(key=="ONEXPLAYER F1"||key=="ONEXPLAYER F1 EVA 01"){
        if(processor.find("AMD RYZEN ")!=0||processor.find("INTEL")!=std::string_view::npos)
            return {{},"cpu-conflict"};
        return {flyKeys,"fly-keyboard"};
    }
    if(key=="ONEXPLAYER APEX AIR"){
        if(processor.find("INTEL")!=0||processor.find("AMD")!=std::string_view::npos)
            return {{},"cpu-conflict"};
        return {airKeys,"air-keyboard"};
    }
    return {{},"unreviewed-onex-model"};
}
} // namespace variant

// Only immutable model/profile/catalog selection is retained here. Live hook,
// ownership, interface, generation, key state and release guards stay with the
// existing input lifecycle owner and must be evaluated for every consumption.
template<class Catalog>
struct InputBinding {
    const Device* model = nullptr;
    int profileId = 0;
    Catalog catalog{};
};

// This cache belongs to the existing serialized identity/configuration owner.
// It introduces no process-wide state, hardware operation or authorization.
// Selectors must return the existing immutable profile id and key-table view;
// they must not retain a reference to the temporary canonical identity string.
template<class Family, class Catalog>
class InputBindingCache {
public:
    template<class ProfileSelector, class CatalogSelector>
    const InputBinding<Catalog>& bind(Family family, const std::string& deviceClass,
                                     ProfileSelector&& selectProfile,
                                     CatalogSelector&& selectCatalog) {
        if (initialized_ && family_ == family && deviceClass_ == deviceClass)
            return binding_;
        std::string nextClass(deviceClass);
        const auto* model = gpd::isWinMax3(deviceClass) ? &gpd::winMax3 :
            onex::isApexAir(deviceClass) ? &onex::apexAir : ymcc::capabilities::find(deviceClass);
        InputBinding<Catalog> next;
        next.model = model;
        const auto consume = [&](const std::string& canonical) {
            next.profileId = static_cast<int>(selectProfile(family, canonical));
            next.catalog = selectCatalog(family, canonical);
        };
        // Preserve the original resolver and its explicitly reviewed family or
        // extension fallback. A catalog declaration alone admits no new writer.
        if (model && model->consumerClass != deviceClass)
            consume(std::string(model->consumerClass));
        else
            consume(deviceClass);
        deviceClass_.swap(nextClass);
        family_ = family;
        binding_ = next;
        initialized_ = true;
        return binding_;
    }

    void resetIdentity() noexcept {
        initialized_ = false;
        deviceClass_.clear();
        binding_ = {};
    }

private:
    bool initialized_ = false;
    Family family_{};
    std::string deviceClass_;
    InputBinding<Catalog> binding_{};
};
} // namespace ymcc::capabilities::oem
