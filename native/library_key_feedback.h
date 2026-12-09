#pragma once
#include <array>
#include <cstdint>
#include <mutex>
#include <string_view>
#include <type_traits>
#include "sleep_power_state.h"

namespace ymcc::libraryfeedback {
inline constexpr wchar_t capability[] = L"YeManCC.LibraryKeyFeedback.V1";
inline constexpr wchar_t playbackCapability[] = L"YeManCC.LibraryPlaybackFeedback.V1";
inline constexpr wchar_t editorSaveCapability[] = L"YeManCC.LibraryEditorSaveFeedback.V1";
inline constexpr wchar_t interactionCapability[] = L"YeManCC.LibraryInteractionFeedback.V1";
inline constexpr std::uint32_t semanticTag=0x594D4665, resultTag=0x594D4652;
inline constexpr std::uint32_t playbackBeginTag=0x594D4650, playbackResultTag=0x594D4653;
inline constexpr std::uint32_t editorSaveBeginTag=0x594D4645, editorSaveResultTag=0x594D4646;
inline constexpr std::uint32_t launchFileBeginTag=0x594D464C, launchFileResultTag=0x594D464D;
inline constexpr std::uint32_t localActionTag=0x594D4656;
inline constexpr std::uint32_t scanRootRemovalBeginTag=0x594D4657, scanRootRemovalResultTag=0x594D4658;
inline constexpr std::uint32_t steamCardCommitBeginTag=0x594D4659, steamCardCommitResultTag=0x594D465A;
inline constexpr std::uint32_t manualScanBeginTag=0x594D465B, manualScanResultTag=0x594D465C;
inline constexpr std::uint32_t pathWriteBeginTag=0x594D465D, pathWriteArmTag=0x594D465E, pathWriteResultTag=0x594D465F;
inline constexpr std::uint32_t gameRemovalBeginTag=0x594D4660, gameRemovalResultTag=0x594D4661;
inline constexpr std::uint32_t launchPickerBeginTag=0x594D4662, launchPickerArmTag=0x594D4663, launchPickerResultTag=0x594D4664;
inline constexpr std::uint64_t lifetimeMs=450;
inline constexpr std::uint64_t playbackLifetimeMs=5000;
enum class Action : std::uint32_t { None, Left, Right, Up, Down, Accept, Back, Previous, Next, Edit, Playback, EditorSave, LaunchFile, ManagementPage, ScanRootRemoval, SteamCardCommit, CardSelection, ManualScan, PathWrite, GameRemoval, LaunchPicker };
inline constexpr bool ownsPicker(Action action) noexcept {
    return action==Action::PathWrite||action==Action::LaunchPicker;
}
inline constexpr std::uint64_t receiptLifetime(Action deferred) noexcept {
    return (deferred==Action::None||deferred==Action::LaunchPicker)?lifetimeMs:(deferred==Action::SteamCardCommit||deferred==Action::PathWrite||deferred==Action::GameRemoval)?30000:playbackLifetimeMs;
}
enum class Result : std::uint32_t { Silent, Move, Section, Open, Close, Confirm };
struct Request { std::uint64_t id{}; Action action{}; std::uint32_t reserved{}; };
// A zero feedback ID mutes the receipt, not the power check.
struct SemanticRequest { Request input; sleeppower::SharedPowerV1 power; std::uint64_t boundary{}; };
struct Receipt { std::uint64_t id{}; Result result{}; std::uint32_t reserved{}; };
static_assert(sizeof(Request)==16&&sizeof(Receipt)==16&&std::is_trivially_copyable_v<Request>&&std::is_trivially_copyable_v<Receipt>);
static_assert(sizeof(SemanticRequest)==72&&std::is_trivially_copyable_v<SemanticRequest>);
inline constexpr std::array<std::wstring_view,10> names{L"",L"navigate-left",L"navigate-right",L"navigate-up",L"navigate-down",
    L"accept",L"back",L"tab-previous",L"tab-next",L"edit"};
inline constexpr std::wstring_view name(Action action) noexcept {
    const auto index=static_cast<std::size_t>(action);
    return index<names.size()?names[index]:std::wstring_view{};
}
inline constexpr Action action(std::wstring_view text) noexcept {
    for(std::size_t i=1;i<names.size();++i)if(text==names[i])return static_cast<Action>(i);
    return Action::None;
}
inline constexpr bool validSemanticRequest(const SemanticRequest& request) noexcept {
    return request.boundary&&!request.input.reserved&&!name(request.input.action).empty()&&sleeppower::powerAdmitted(request.power);
}
inline constexpr std::wstring_view cue(Action a,Result result) noexcept {
    if(a==Action::Playback||a==Action::EditorSave||a==Action::LaunchFile||a==Action::ScanRootRemoval||a==Action::SteamCardCommit||a==Action::ManualScan||ownsPicker(a)||a==Action::GameRemoval)return result==Result::Confirm?L"DefaultOk":L"";
    if(a==Action::ManagementPage)return result==Result::Section?L"InnerTabs":L"";
    if(a==Action::CardSelection)return result==Result::Confirm?L"DefaultOk":L"";
    if(a>=Action::Left&&a<=Action::Down)return result==Result::Move?L"BasicNav":L"";
    if(a==Action::Previous||a==Action::Next)return result==Result::Section?L"InnerTabs":L"";
    if(a==Action::Back){
        if(result==Result::Move)return L"BasicNav";
        if(result==Result::Section)return L"InnerTabs";
        if(result==Result::Close)return L"HideModal";
        if(result==Result::Confirm)return L"DefaultOk";
    }
    if(a==Action::Accept||a==Action::Edit){
        if(result==Result::Move)return L"BasicNav";
        if(result==Result::Section)return L"InnerTabs";
        if(result==Result::Open)return L"ShowModal";
        if(result==Result::Close)return L"HideModal";
        if(a==Action::Accept&&result==Result::Confirm)return L"DefaultOk";
    }
    return {};
}
inline constexpr std::wstring_view localCue(Action action) noexcept {
    if(action==Action::ManagementPage)return cue(action,Result::Section);
    if(action==Action::CardSelection)return cue(action,Result::Confirm);
    return {};
}
struct Scope {
    std::uintptr_t child{};
    std::uint32_t pid{};
    std::uint64_t policy{};
    sleeppower::SharedPowerV1 power;
    std::uintptr_t focusEpoch{};
};
struct Accepted { std::wstring_view cue; sleeppower::SharedPowerV1 power; };

// Bounded receipt window; expiration is checked only on input/result, never by a timer.
class Pending {
    struct Slot { Request request; Scope scope; std::uint64_t issued{}; bool armed{}; };
    std::mutex lock_;
    std::array<Slot,8> slots_{};
    std::uint64_t last_{};
    const Action deferred_;
public:
    explicit Pending(Action deferred=Action::None) : deferred_(deferred) {}
    explicit Pending(bool playback) : Pending(playback?Action::Playback:Action::None) {}
    Request issue(Action value, const Scope& scope, std::uint64_t now) {
        if((deferred_==Action::None?name(value).empty():value!=deferred_)||!scope.child||!scope.pid||!sleeppower::powerAdmitted(scope.power))return {};
        std::lock_guard guard(lock_);
        if(++last_==0)++last_;
        const Request request{last_,value};
        slots_[last_%slots_.size()]={request,scope,now,!ownsPicker(value)};
        return request;
    }
    void discard(std::uint64_t id) {
        std::lock_guard guard(lock_);
        auto& slot=slots_[id%slots_.size()];
        if(slot.request.id==id)slot.request={};
    }
    bool armOwnedPicker(const Request& request,const Scope& live,std::uint64_t now) {
        if(!ownsPicker(deferred_)||request.action!=deferred_||!request.id||request.reserved||!live.focusEpoch)return false;
        std::lock_guard guard(lock_);
        auto& slot=slots_[request.id%slots_.size()];
        if(slot.request.id!=request.id||slot.scope.child!=live.child||slot.scope.pid!=live.pid||slot.armed)return false;
        // The owned dialog changes foreground focus, but cannot renew power or policy.
        if(now<slot.issued||slot.scope.policy!=live.policy||!sleeppower::samePowerRevocation(slot.scope.power,live.power)){
            slot.request={};return false;
        }
        slot.scope.focusEpoch=live.focusEpoch;
        slot.issued=now;
        slot.armed=true;
        return true;
    }
    Accepted take(const Receipt& receipt,const Scope& live,std::uint64_t now) {
        if(!receipt.id||receipt.reserved)return {};
        std::lock_guard guard(lock_);
        auto& slot=slots_[receipt.id%slots_.size()];
        if(slot.request.id!=receipt.id||slot.scope.child!=live.child||slot.scope.pid!=live.pid)return {};
        const auto request=slot.request;
        slot.request={};
        if(!slot.armed||now<slot.issued||now-slot.issued>receiptLifetime(deferred_)||slot.scope.policy!=live.policy||slot.scope.focusEpoch!=live.focusEpoch||
            !sleeppower::samePowerRevocation(slot.scope.power,live.power))return {};
        const auto selected=cue(request.action,receipt.result);
        return selected.empty()?Accepted{}:Accepted{selected,slot.scope.power};
    }
};
}
