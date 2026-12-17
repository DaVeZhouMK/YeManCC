#pragma once
#include <windows.h>
#include <climits>
#include <cstdint>
#include <string>
#include <string_view>
#include "monitor_hw_text.h"
// HWiNFO already publishes its selected PresentMon process in the sensor's
// user caption. Consume it beside YMCC's existing elected game, without IO,
// process enumeration, display selection, or another recognition source.
namespace ymcc::monitorpresented {
struct CompositorReadings {
    double presented=-1, displayed=-1, presentedLow=-1, displayedLow=-1, frameTime=-1;
};
inline unsigned asciiLower(unsigned c) noexcept {return c>='A'&&c<='Z'?c+('a'-'A'):c;}
enum class TargetMatch { Foreign, Unknown, Exact };
template<class Char>
inline bool binImage(std::basic_string_view<Char> name) noexcept {
    const auto n=name.size();
    return n>4 && name[n-4]=='.' && asciiLower(name[n-3])=='b' && asciiLower(name[n-2])=='i' && asciiLower(name[n-1])=='n';
}
template<class Char>
inline bool exeImage(std::basic_string_view<Char> name) noexcept {
    const auto n=name.size();
    return n>4 && name[n-4]=='.' && asciiLower(name[n-3])=='e' && asciiLower(name[n-2])=='x' && asciiLower(name[n-1])=='e';
}
inline bool validUtf8Caption(std::string_view caption) noexcept {
    constexpr std::string_view prefix="PresentMon [";
    if(caption.size()<=prefix.size()+5||!caption.starts_with(prefix)||caption.back()!=']'||caption.find('?')!=caption.npos)return false;
    const auto name=caption.substr(prefix.size(),caption.size()-prefix.size()-1);
    if(!exeImage(name)&&!binImage(name))return false;
    char scratch[512];
    return !monitorhwtext::display(caption,scratch,CP_UTF8).empty();
}
inline TargetMatch match(std::string_view caption,std::wstring_view game,UINT ansiPage=CP_ACP) noexcept {
    constexpr std::string_view prefix="PresentMon [";
    if(caption.size()<=prefix.size()+1||caption.size()>127||caption.substr(0,prefix.size())!=prefix||caption.back()!=']')return TargetMatch::Unknown;
    auto name=caption.substr(prefix.size(),caption.size()-prefix.size()-1);
    const auto gameSlash=game.find_last_of(L"/\\");if(gameSlash!=std::wstring_view::npos)game.remove_prefix(gameSlash+1);
    // Game identity strips only .exe. Keep .bin on both sides, never alias a launcher.
    if(!binImage(name)){
        if(!exeImage(name))return TargetMatch::Unknown;
        if(binImage(game))return TargetMatch::Foreign;
        name.remove_suffix(4);
        if(exeImage(game))game.remove_suffix(4);
    }
    // '?' is not valid in a Windows filename. ANSI conversion can insert it
    // in place of a character; it cannot prove this sensor belongs to another app.
    if(name.empty()||game.empty()||name.find('?')!=name.npos)return TargetMatch::Unknown;
    bool ascii=true;
    for(unsigned char c:name){if(c<32||c==127)return TargetMatch::Unknown;if(c>127)ascii=false;}
    if(ascii){
        const auto slash=name.find_last_of("/\\");if(slash!=std::string_view::npos)name.remove_prefix(slash+1);
        if(name.empty())return TargetMatch::Unknown;
        if(name.size()!=game.size())return TargetMatch::Foreign;
        for(std::size_t i=0;i<name.size();++i)if(asciiLower(static_cast<unsigned char>(name[i]))!=asciiLower(game[i]))return TargetMatch::Foreign;
        return TargetMatch::Exact;
    }
    // Legacy bytes can prove an exact match under the configured code page,
    // but a legacy mismatch must not be treated as conclusive.
    wchar_t wide[128];
    const int utf8=monitorhwtext::decode(name,wide,CP_UTF8);
    const int size=utf8?utf8:monitorhwtext::decode(name,wide,ansiPage==CP_ACP?GetACP():ansiPage);
    if(!size||game.size()>INT_MAX)return TargetMatch::Unknown;
    auto leaf=std::wstring_view(wide,size);
    const auto slash=leaf.find_last_of(L"/\\");if(slash!=std::wstring_view::npos)leaf.remove_prefix(slash+1);
    if(leaf.empty())return TargetMatch::Unknown;
    const int order=CompareStringOrdinal(leaf.data(),static_cast<int>(leaf.size()),game.data(),static_cast<int>(game.size()),TRUE);
    return order==CSTR_EQUAL?TargetMatch::Exact:order&&utf8?TargetMatch::Foreign:TargetMatch::Unknown;
}
inline bool targetMatches(std::string_view caption, std::wstring_view game) noexcept {
    return match(caption, game) == TargetMatch::Exact;
}
// Steam 646570 runs in its private JRE. A bare javaw caption cannot identify a game.
template<class Game, class Foreground, class Identity>
inline bool bindSpireDisplay(Game& game, std::string_view presented, std::string_view displayed,
                             Foreground foreground, Identity identity, DWORD previousPid=0, ULONGLONG previousBirth=0) {
    if (game.pid) return false;
    const bool diverted=!targetMatches(presented,L"javaw") && !targetMatches(displayed,L"javaw");
    if (diverted && !previousPid) return false;
    const DWORD pid=foreground();
    if (!pid || (diverted && pid!=previousPid)) return false;
    std::wstring path;
    ULONGLONG birth=0;
    constexpr std::wstring_view suffix=LR"(\steamapps\common\SlayTheSpire\jre\bin\javaw.exe)";
    if (!identity(pid,&path,&birth) || !birth || (diverted && birth!=previousBirth) || path.size()<=suffix.size() ||
        CompareStringOrdinal(path.data()+path.size()-suffix.size(),static_cast<int>(suffix.size()),
                             suffix.data(),static_cast<int>(suffix.size()),TRUE)!=CSTR_EQUAL ||
        foreground()!=pid) return false;
    game.pid=pid;
    game.processCreated=birth;
    game.name=L"javaw";
    return true;
}
inline bool losslessPresented(std::uint32_t group,std::string_view caption) noexcept {
    return group==0xF0000FF0u && match(caption,L"LosslessScaling.exe")==TargetMatch::Exact;
}
}
