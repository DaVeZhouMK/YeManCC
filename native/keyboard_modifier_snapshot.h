#pragma once
#include <windows.h>
#include <array>
#include <cstdint>
#include "json.hpp"

// Diagnostic only. The existing lifecycle owner samples this at most once per
// second with virtual logging enabled. No hook, key injection, or state repair.
namespace ymcc::keyboardEvidence {
inline constexpr std::array<int,8> modifierKeys{
    VK_LCONTROL,VK_RCONTROL,VK_LSHIFT,VK_RSHIFT,VK_LMENU,VK_RMENU,VK_LWIN,VK_RWIN};
inline constexpr std::array<const char*,8> modifierNames{
    "leftCtrl","rightCtrl","leftShift","rightShift","leftAlt","rightAlt","leftWin","rightWin"};
struct Snapshot {
    ULONGLONG beginTick=0,endTick=0;
    DWORD threadId=0,foregroundPidBefore=0,foregroundPidAfter=0,queueError=0;
    HWND foregroundBefore=nullptr,foregroundAfter=nullptr;
    std::uint16_t asyncDownMask=0,callingThreadQueueDownMask=0;
    bool queueReadOk=false;
};
inline Snapshot read() noexcept {
    const DWORD savedError=GetLastError();
    Snapshot s;s.beginTick=GetTickCount64();s.threadId=GetCurrentThreadId();
    s.foregroundBefore=GetForegroundWindow();
    if(s.foregroundBefore)GetWindowThreadProcessId(s.foregroundBefore,&s.foregroundPidBefore);
    for(std::size_t i=0;i<modifierKeys.size();++i){
        // Discard the unreliable "pressed since last query" low bit.
        const auto value=static_cast<unsigned short>(GetAsyncKeyState(modifierKeys[i]));
        if((value&0x8000u)!=0)s.asyncDownMask|=std::uint16_t(1u<<i);
    }
    BYTE keyboard[256]{};
    SetLastError(ERROR_SUCCESS);
    s.queueReadOk=GetKeyboardState(keyboard)!=FALSE;
    if(s.queueReadOk){
        for(std::size_t i=0;i<modifierKeys.size();++i)
            if((keyboard[modifierKeys[i]]&0x80u)!=0)s.callingThreadQueueDownMask|=std::uint16_t(1u<<i);
    }else s.queueError=GetLastError();
    s.foregroundAfter=GetForegroundWindow();
    if(s.foregroundAfter)GetWindowThreadProcessId(s.foregroundAfter,&s.foregroundPidAfter);
    s.endTick=GetTickCount64();
    SetLastError(savedError);
    return s;
}
inline nlohmann::json toPeriodicJson(const Snapshot& s) {
    return {{"schemaVersion",2},{"captureBeginTick",s.beginTick},{"captureEndTick",s.endTick},
        {"callingThreadId",s.threadId},{"foregroundPidBefore",s.foregroundPidBefore},{"foregroundPidAfter",s.foregroundPidAfter},
        {"foregroundStableDuringCapture",s.foregroundBefore==s.foregroundAfter&&s.foregroundPidBefore==s.foregroundPidAfter},
        {"asyncDownMask",s.asyncDownMask},{"callingThreadQueueReadOk",s.queueReadOk},
        {"callingThreadQueueError",s.queueReadOk?nlohmann::json(nullptr):nlohmann::json(s.queueError)},
        {"callingThreadQueueDownMask",s.queueReadOk?nlohmann::json(s.callingThreadQueueDownMask):nlohmann::json(nullptr)}};
}

inline constexpr unsigned CompactPeriodicSchema = 3;

// Apply only to the periodic sink view; selected receipts still expand V2.
template<class Emit> void emitCompactPeriodicModifiers(nlohmann::json& idle, Emit&& emit) {
    using Json = nlohmann::json;
    struct Restore {
        Json original;
        Json* slot = nullptr;
        ~Restore() { if (slot) slot->swap(original); }
    } restore;
    try {
        auto mods = idle.find("keyboardModifiers");
        if (mods != idle.end() && mods->is_object() && mods->size() == 11) {
            const auto uintField = [&](const char* key, std::uint64_t max) {
                const auto it = mods->find(key);
                return it != mods->end() && it->is_number_unsigned() && it->get<std::uint64_t>() <= max;
            };
            const auto same = [&](const char* a, const char* b, std::uint64_t max) {
                return uintField(a, max) && uintField(b, max) && mods->at(a) == mods->at(b);
            };
            if (mods->contains("schemaVersion") && mods->at("schemaVersion").is_number_integer() && mods->at("schemaVersion") == 2 &&
                same("captureBeginTick", "captureEndTick", UINT64_MAX) && same("foregroundPidBefore", "foregroundPidAfter", UINT32_MAX) &&
                mods->contains("foregroundStableDuringCapture") && mods->at("foregroundStableDuringCapture") == true &&
                mods->contains("callingThreadQueueReadOk") && mods->at("callingThreadQueueReadOk") == true &&
                mods->contains("callingThreadQueueError") && mods->at("callingThreadQueueError").is_null() &&
                uintField("callingThreadId", UINT32_MAX) && uintField("asyncDownMask", 255) && uintField("callingThreadQueueDownMask", 255)) {
                restore.original = {{"schemaVersion", CompactPeriodicSchema}, {"captureBeginTick", mods->at("captureBeginTick")},
                    {"foregroundPidBefore", mods->at("foregroundPidBefore")}, {"callingThreadId", mods->at("callingThreadId")},
                    {"asyncDownMask", mods->at("asyncDownMask")}, {"callingThreadQueueDownMask", mods->at("callingThreadQueueDownMask")}};
                mods->swap(restore.original);
                restore.slot = &*mods;
            }
        }
    } catch (...) {} // Preparation failure leaves the original receipt writable.
    emit();
}

inline void addStandaloneFields(nlohmann::json& row,std::uint16_t asyncMask,bool queueReadOk,std::uint16_t queueMask) {
    auto modifiers=nlohmann::json::object();
    for(std::size_t i=0;i<modifierKeys.size();++i){
        modifiers[modifierNames[i]]={
            {"virtualKey",modifierKeys[i]},
            {"asyncDownBit",(asyncMask&(1u<<i))!=0},
            {"callingThreadQueueDown",queueReadOk?nlohmann::json((queueMask&(1u<<i))!=0):nlohmann::json(nullptr)}};
    }
    row.update({{"schemaVersion",1},{"modifiers",std::move(modifiers)},
        {"asyncApi","GetAsyncKeyState-high-bit-only"},{"queueApi","GetKeyboardState-calling-thread-message-queue"},
        {"asyncZeroIsAbsenceProof",false},{"crossKeyAtomicSnapshot",false},{"eventEdgesCaptured",false},
        {"sourceAttribution","unobserved"},{"gameOrSteamKeyboardReceipt","unobserved"},
        {"scope","Sampled modifier state only; async zero may reflect desktop/access restrictions. Queue state belongs to the calling thread, not Steam/game. No physical/injected/device-origin or key-release proof; short edges may be missed."}});
}
inline nlohmann::json toJson(const Snapshot& s) {
    auto row=toPeriodicJson(s);
    addStandaloneFields(row,s.asyncDownMask,s.queueReadOk,s.callingThreadQueueDownMask);
    return row;
}
// Expand only when an idle snapshot is copied into a selected event receipt.
inline nlohmann::json standaloneFromIdleSnapshot(const nlohmann::json& snapshot) {
    auto row=snapshot;
    const auto version=snapshot.find("schemaVersion");
    if(version!=snapshot.end()&&*version==2){
        const bool queueReadOk=snapshot.at("callingThreadQueueReadOk").get<bool>();
        addStandaloneFields(row,snapshot.at("asyncDownMask").get<std::uint16_t>(),queueReadOk,
            queueReadOk?snapshot.at("callingThreadQueueDownMask").get<std::uint16_t>():std::uint16_t{0});
    }
    return row;
}
} // namespace ymcc::keyboardEvidence
