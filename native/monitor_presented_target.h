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
// Describe only the selected row, never its process name or reading. Used when
// the normal export has no FPS packet and the detailed stream may be disabled.
inline const char* missingRowStatus(bool game,bool healthy,bool present,TargetMatch match,double value) noexcept {
    if(!game)return "no-game";
    if(!healthy)return "producer-unavailable";
    if(!present)return "no-accepted-row";
    if(match==TargetMatch::Foreign)return "foreign-target";
    if(match!=TargetMatch::Exact)return "target-unconfirmed";
    if(value==0)return "matched-zero";
    return value<1?"below-display-minimum":"matched-positive";
}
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
// Record a small set of known competitors on a focus transition. No paths,
// arbitrary process names or window titles are included in the export.
inline const char* captureKind(std::string_view caption,std::wstring_view game) noexcept {
    if(caption.empty())return "missing";
    if(targetMatches(caption,game))return "game";
    if(targetMatches(caption,L"dwm"))return "desktop";
    if(targetMatches(caption,L"YeManCC"))return "ymcc";
    if(targetMatches(caption,L"msedgewebview2"))return "webview";
    if(targetMatches(caption,L"steamwebhelper")||targetMatches(caption,L"gameoverlayui64"))return "steam-ui";
    if(targetMatches(caption,L"obs64")||targetMatches(caption,L"obs32"))return "recorder";
    if(targetMatches(caption,L"JianyingPro")||targetMatches(caption,L"CapCut"))return "editor";
    if(targetMatches(caption,L"wallpaper32")||targetMatches(caption,L"wallpaper64"))return "wallpaper";
    if(targetMatches(caption,L"LosslessScaling"))return "lossless";
    return "other-or-unknown";
}

// Only used by the display when the usual publication has no qualified FPS.
// A second shared mapping has its own observations, period and deadlines.
struct HudReading {
    static constexpr uint32_t any = UINT32_MAX;
    uint32_t source=any;
    uint64_t poll=0, period=0;
    double fps=-1,low=-1,ms=-1;
    bool displayed=false, displayedLow=false;

    template<class Hw>
    bool select(const Hw& h,std::wstring_view game,uint32_t index) {
        const bool p=h.fpsSensor && h.presentedGroupId==0xF0000FF0u && h.fps>=1 &&
            targetMatches(h.fpsTargetCaption.data(),game);
        const bool d=h.displayedSensorIndex!=UINT32_MAX && h.displayedGroupId==0xF0000FF0u && h.displayedFps>=1 &&
            targetMatches(h.displayedTargetCaption.data(),game);
        if(!p&&!d&&h.hudDisplayedCurrent<1)return false;
        const double pLow=p?(h.fps1Exact?h.fps1:-1):d?h.presentedLowAtDisplayed:-1;
        const double dLow=d?h.displayedFps1:p?h.displayedLowAtPresented:-1;
        displayed=!p||(d&&h.displayedFps>h.fps);
        displayedLow=dLow>pLow;
        fps=!p&&!d?h.hudDisplayedCurrent:displayed?h.displayedFps:h.fps;
        low=displayedLow?dLow:pLow;
        ms=p?h.frametimeMs:-1;
        source=index;poll=h.producerPollTime;period=h.periodKnown?h.producerPeriodMs:0;
        return true;
    }
};

struct Refocus {
    static constexpr uint64_t intervalMs=10000;
    DWORD pid=0;
    uint64_t birth=0,started=0,checked=0,lastPoll=0;
    uint32_t source=HudReading::any;
    const char* lastStatus=nullptr;
    bool searched=false, retryTracked=false;

    // Runs only on missing primary packets. Probe all four names at most once
    // per interval. While recovered, follow just the proved map at HUD cadence.
    template<class Output,class Verify,class Read,class Report>
    void missing(Output& output,DWORD gamePid,uint64_t created,const std::string& name,
                 uint64_t tick,uint64_t now,uint64_t primaryPoll,std::string& text,
                 Verify verify,Read read,Report report) {
        if(pid!=gamePid||birth!=created||tick<checked||now<started||primaryPoll<lastPoll){
            *this={};
            pid=gamePid;birth=created;started=now;checked=tick;lastPoll=primaryPoll;
            output.reset();
            output.bind(pid,birth,now);
            return;
        }
        const bool searching=source==HudReading::any;
        // Binding is not a scan. The first post-bind publication can recover
        // immediately; only an actual all-map search spends the 10 s budget.
        if(searching&&((searched&&tick-checked<intervalMs)||primaryPoll==lastPoll))return;
        if(retryTracked&&primaryPoll==lastPoll)return;
        // A background game cannot spend the scan budget. Keep the due
        // scan pending until foreground ownership is proved on a new poll.
        if(searching)lastPoll=primaryPoll;
        const auto status=[&](const char* reason){
            if(!lastStatus||std::string_view(lastStatus)!=reason){lastStatus=reason;report(reason,source);}
        };
        const auto withdraw=[&](const char* reason){
            if(!searching){
                source=HudReading::any;lastPoll=primaryPoll;
                retryTracked=false;
                output.reset();output.bind(pid,birth,now);
            }
            status(reason);
        };
        if(!verify()){withdraw("foreground-unconfirmed");return;}
        if(searching){checked=tick;searched=true;}
        HudReading match;
        match.source=source;
        if(!read(match)){
            // One lost row does not justify a full rescan or a new cooldown.
            // Keep only the map index, never the old frame or its deadline.
            if(!searching&&!retryTracked&&verify()){
                retryTracked=true;lastPoll=primaryPoll;
                output.reset();output.bind(pid,birth,now);
                status("retry-tracked-map");return;
            }
            withdraw("no-matching-row");return;
        }
        retryTracked=false;
        if(!output.acceptsHardwarePoll(match.poll,now)){withdraw("sample-outside-game");return;}
        if(!verify()){withdraw("foreground-changed");return;}
        // No CPU/GPU readings from this independent mapping are used.
        output.hardware(match.poll,match.fps,match.low,-1,-1,name,now,match.ms,
                        match.period,match.displayed,match.displayedLow);
        output.writePacketText(now,text);
        if(text.empty()){withdraw("sample-expired");return;}
        source=match.source;
        status("recovered");
    }
};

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
