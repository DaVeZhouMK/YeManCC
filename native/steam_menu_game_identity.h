#pragma once
#include "steam_game_process_facts.h"
#include <string_view>

// PRIVATE UNBUILT CONSUMER. Process identity and held host facts come only
// from the public Steam owner. This header produces no OS or tracker facts.
namespace ymcc::menugame {
using Process = ymcc::steamgamefacts::ProcessWitness;
using ymcc::steamgamefacts::exactGameId;
using ymcc::steamgamefacts::samePath;

// Launch evidence is not a game target, even when explicitly selected.
inline bool scriptMenuTarget(std::wstring_view image) noexcept {
    const auto separator=image.find_last_of(L"\\/");
    if(separator!=std::wstring_view::npos)image.remove_prefix(separator+1);
    const auto equal=[](std::wstring_view a,std::wstring_view b) noexcept {
        if(a.size()!=b.size())return false;
        for(std::size_t i=0;i<a.size();++i){
            const auto c=a[i];
            if((c>=L'A'&&c<=L'Z'?c+(L'a'-L'A'):c)!=b[i])return false;
        }
        return true;
    };
    const auto dot=image.find_last_of(L'.');
    if(dot==std::wstring_view::npos)return false;
    const auto extension=image.substr(dot);
    if(equal(extension,L".vbs")||equal(extension,L".vbe")||equal(extension,L".wsf")||
        equal(extension,L".js")||equal(extension,L".jse")||equal(extension,L".ps1")||
        equal(extension,L".bat")||equal(extension,L".cmd"))return true;
    if(!equal(extension,L".exe"))return false;
    const auto name=image.substr(0,dot);
    return equal(name,L"wscript")||equal(name,L"cscript")||equal(name,L"cmd")||equal(name,L"powershell")||
        equal(name,L"pwsh")||equal(name,L"powershell_ise")||equal(name,L"conhost")||equal(name,L"openconsole");
}

struct MenuGestureWire {
    std::uint64_t issuedAt,deadline;
};
inline std::optional<MenuGestureWire> menuGestureWire(std::uint64_t edgeFileTime,std::uint64_t edgeTick,
    std::uint64_t nowFileTime,std::uint64_t nowTick,std::uint64_t limitMs) noexcept {
    constexpr std::uint64_t unixEpoch=116444736000000000ull,ticksPerMs=10000;
    if(edgeFileTime<=unixEpoch||nowFileTime<edgeFileTime||nowTick<edgeTick||nowTick-edgeTick>limitMs)return {};
    const auto edge=(edgeFileTime-unixEpoch)/ticksPerMs,issuedAt=(nowFileTime-unixEpoch)/ticksPerMs;
    const auto wallAge=issuedAt-edge;
    if(!issuedAt||wallAge>limitMs)return {};
    const auto tickAge=nowTick-edgeTick;
    const auto remaining=limitMs-(wallAge>tickAge?wallAge:tickAge);
    constexpr std::uint64_t maxSafeJsInteger=9007199254740991ull;
    if(remaining>maxSafeJsInteger-issuedAt)return {};
    return MenuGestureWire{issuedAt,issuedAt+remaining};
}

// The existing action worker can yield once before its only dispatch. Leave
// time for the original transport and recheck the same scope after the pause.
template<class Current,class Pause>
inline bool awaitMenuPublication(bool pending,std::uint64_t now,std::uint64_t edge,
    std::uint64_t gestureLimit,Current&& current,Pause&& pause) {
    if(!current())return false;
    constexpr std::uint32_t delayMs=100,dispatchReserveMs=350;
    if(!pending||now<edge||gestureLimit<delayMs+dispatchReserveMs||
       now-edge>gestureLimit-delayMs-dispatchReserveMs)return true;
    pause(delayMs);
    return current();
}
}
