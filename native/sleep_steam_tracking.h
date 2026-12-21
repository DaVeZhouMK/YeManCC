#pragma once
// Pure Steam evidence parser. Logs are observations, not commands. No process,
// registry, Steam UI, controller or fan mutations exist in this header.
#include <string>
#include <array>
#include <vector>
#include <map>
#include <cstdint>
#include <limits>
#include <algorithm>
#include <sstream>
#include <string_view>
#include "json.hpp"
namespace ymcc::sleepsteam {
using Json=nlohmann::json;
inline bool unsignedDecimal(std::string_view s,std::uint64_t& value) {
    if(s.empty())return false;value=0;
    for(const auto c:s){if(c<'0'||c>'9')return false;const auto digit=static_cast<unsigned>(c-'0');
        if(value>(std::numeric_limits<std::uint64_t>::max()-digit)/10)return false;value=value*10+digit;}
    return true;
}
inline bool appId(std::string_view raw,std::uint32_t& id,std::uint64_t* unsignedRaw=nullptr) {
    if(raw.empty())return false;std::uint64_t n=0;
    if(raw[0]=='-') {
        if(!unsignedDecimal(raw.substr(1),n)||!n||n>0x80000000ULL)return false;
        id=static_cast<std::uint32_t>(0x100000000ULL-n);
        if(unsignedRaw)*unsignedRaw=0; // Signed legacy spelling is not a full GameID.
        return true;
    }
    if(!unsignedDecimal(raw,n)||!n)return false;
    if(n<=0xffffffffULL){id=static_cast<std::uint32_t>(n);if(unsignedRaw)*unsignedRaw=n;return true;}
    // Steam shortcut GameID encodes the AppID in the upper32, type=2 in lower32.
    // Never round this 64-bit decimal through JS Number or truncate an arbitrary ID.
    if((n&0xffffffffULL)!=0x02000000ULL||!(n>>32))return false;
    id=static_cast<std::uint32_t>(n>>32);if(unsignedRaw)*unsignedRaw=n;return true;
}
inline std::string pathKey(std::string s) {
    std::replace(s.begin(),s.end(),'/','\\');
    for(auto& c:s)if(c>='A'&&c<='Z')c=static_cast<char>(c-'A'+'a');
    if(s.rfind("\\\\?\\unc\\",0)==0)s="\\\\"+s.substr(8);
    else if(s.rfind("\\\\?\\",0)==0)s=s.substr(4);
    return s;
}
inline std::string commandExe(std::string_view raw) {
    size_t start=raw.find_first_not_of(" \t");if(start==std::string::npos)return {};
    if(raw[start]=='"') {
        while(start<raw.size()&&raw[start]=='"')++start;
        const auto end=raw.find('"',start);return end==std::string_view::npos?std::string():std::string(raw.substr(start,end-start));
    }
    const auto end=raw.find_first_of(" \t",start);return std::string(raw.substr(start,end==std::string_view::npos?raw.size()-start:end-start));
}
inline bool timestampView(std::string_view line,std::string_view& at) {
    if(line.size()<22||line[0]!='['||line[20]!=']'||line[21]!=' ')return false;
    at=line.substr(1,19);
    if(at[4]!='-'||at[7]!='-'||at[10]!=' '||at[13]!=':'||at[16]!=':')return false;
    const auto digit=[](char c){return static_cast<unsigned>(c-'0');};
    const auto inRange=[&](size_t pos,unsigned low,unsigned high){
        const unsigned tens=digit(at[pos]),ones=digit(at[pos+1]);
        if(tens>9||ones>9)return false;
        const unsigned value=tens*10+ones;
        return value>=low&&value<=high;
    };
    return digit(at[0])<=9&&digit(at[1])<=9&&digit(at[2])<=9&&digit(at[3])<=9&&
        inRange(5,1,12)&&inRange(8,1,31)&&inRange(11,0,23)&&inRange(14,0,59)&&inRange(17,0,59);
}
inline bool timestamp(std::string_view line,std::string& at) {
    std::string_view view;
    const bool valid=timestampView(line,view);
    if(!view.empty())at=view;
    return valid;
}
// Match readTail's existing 2 MiB complete-snapshot budget. A row-count cap
// can reject dense but complete logs before their final drop/client-reset row.
inline constexpr std::size_t trackerMaximumBytes=2*1024*1024;
template <typename Line>
inline bool trackerLinesWithinBudgetImpl(const std::vector<Line>& lines) {
    std::size_t bytes=0;
    for(std::size_t i=0;i<lines.size();++i){
        const std::size_t separator=i?1:0;
        if(separator>trackerMaximumBytes-bytes||lines[i].size()>trackerMaximumBytes-bytes-separator)return false;
        bytes+=separator+lines[i].size();
    }
    return true;
}
inline bool trackerLinesWithinBudget(const std::vector<std::string>& lines) {
    return trackerLinesWithinBudgetImpl(lines);
}
// UI running-list changes and explicit process lifetime changes are different
// observations. Recovery still requires the native original record/primary;
// its log join keeps an exact live-PID launch row across a UI list removal.
enum class TrackingScope { RunningListAndProcess, ProcessLifetime };
struct Binding {
    std::string status="unknown",at;
    std::uint32_t appid=0;
    unsigned line=0;
    bool exactPath=false;
};
template<typename Line>
inline Binding trackImpl(const std::vector<Line>& lines,std::uint32_t pid,const std::string& exe,
    const std::string& earliest,const std::string& latest,
    TrackingScope scope=TrackingScope::RunningListAndProcess) {
    Binding result;if(!pid||exe.empty()||earliest.empty()||latest.empty()||earliest>latest)return result;
    if(!trackerLinesWithinBudgetImpl(lines)){result.status="incomplete";return result;}
    std::map<std::uint32_t,Binding> live;bool removed=false;unsigned scanned=0;
    for(const auto& row:lines) {
        ++scanned;
        // Classify the original three message kinds once; unrelated rows retain
        // their byte budget and line number without timestamp/body copies.
        if(row.size()<22)continue;
        const unsigned kind=row.compare(22,6,"AppID ")==0?1:row.compare(22,7,"Remove ")==0?2:
            row.compare(22,15,"Client version:")==0?3:0;
        if(!kind)continue;
        std::string at;if(!timestamp(row,at))continue;const auto text=row.substr(22);
        if(kind==3){live.clear();removed=false;continue;}
        if(kind==2) {
            const auto end=text.find(" from running list",7);std::uint32_t id=0;
            if(scope==TrackingScope::RunningListAndProcess&&end!=std::string::npos&&
                appId(text.substr(7,end-7),id)&&live.erase(id))removed=true;
            continue;
        }
        const auto sep=text.find(' ',6);if(sep==std::string::npos)continue;std::uint32_t id=0;
        if(!appId(text.substr(6,sep-6),id))continue;
        const auto action=text.substr(sep);const std::string adding=" adding PID ",dropping=" no longer tracking PID ";
        const bool add=action.rfind(adding,0)==0,drop=action.rfind(dropping,0)==0;if(!add&&!drop)continue;
        const auto begin=add?adding.size():dropping.size();const auto end=action.find_first_of(" ,",begin);std::uint64_t candidate=0;
        if(end==std::string::npos||!unsignedDecimal(action.substr(begin,end-begin),candidate)||candidate!=pid)continue;
        if(drop){if(live.erase(id))removed=true;continue;}
        const std::string marker=" as a tracked process ";if(action.compare(end,marker.size(),marker)!=0)continue;
        if(at<earliest||at>latest||pathKey(commandExe(action.substr(end+marker.size())))!=pathKey(exe))continue;
        Binding b;b.status="tracked";b.at=at;b.appid=id;b.line=scanned;b.exactPath=true;live[id]=b;
    }
    if(live.size()==1)return live.begin()->second;
    result.status=live.empty()?(removed?"removed":"unknown"):"ambiguous";return result;
}
inline Binding track(const std::vector<std::string>& lines,std::uint32_t pid,const std::string& exe,
    const std::string& earliest,const std::string& latest,
    TrackingScope scope=TrackingScope::RunningListAndProcess) {
    return trackImpl(lines,pid,exe,earliest,latest,scope);
}
// Parse the two requested views together. Each owns its independent lifetime state;
// the original single-view parser above remains the unchanged standalone path.
inline std::array<Binding,2> trackScopes(const std::vector<std::string>& lines,std::uint32_t pid,const std::string& exe,
    const std::string& earliest,const std::string& latest) {
    std::array<Binding,2> results{};if(!pid||exe.empty()||earliest.empty()||latest.empty()||earliest>latest)return results;
    if(lines.empty())return results;
    if(!trackerLinesWithinBudget(lines)){for(auto& item:results)item.status="incomplete";return results;}
    std::array<std::map<std::uint32_t,Binding>,2> live;
    std::string selectedPath;
    bool selectedPathReady=false;
    std::array<bool,2> removed{};unsigned scanned=0;
    for(const std::string_view row:lines) {
        ++scanned;
        // Classify the original three message kinds once; unrelated rows retain
        // their byte budget and line number without timestamp/body copies.
        if(row.size()<22)continue;
        const unsigned kind=row.compare(22,6,"AppID ")==0?1:row.compare(22,7,"Remove ")==0?2:
            row.compare(22,15,"Client version:")==0?3:0;
        if(!kind)continue;
        std::string_view at;if(!timestampView(row,at))continue;const auto text=row.substr(22);
        if(kind==3){for(auto& state:live)state.clear();removed.fill(false);continue;}
        if(kind==2) {
            const auto end=text.find(" from running list",7);std::uint32_t id=0;
            if(end!=std::string::npos&&
                appId(text.substr(7,end-7),id)&&live[0].erase(id))removed[0]=true;
            continue;
        }
        const auto sep=text.find(' ',6);if(sep==std::string::npos)continue;std::uint32_t id=0;
        if(!appId(text.substr(6,sep-6),id))continue;
        const auto action=text.substr(sep);constexpr std::string_view adding=" adding PID ",dropping=" no longer tracking PID ";
        const bool add=action.rfind(adding,0)==0,drop=action.rfind(dropping,0)==0;if(!add&&!drop)continue;
        const auto begin=add?adding.size():dropping.size();const auto end=action.find_first_of(" ,",begin);std::uint64_t candidate=0;
        if(end==std::string::npos||!unsignedDecimal(action.substr(begin,end-begin),candidate)||candidate!=pid)continue;
        if(drop){for(std::size_t i=0;i<live.size();++i)if(live[i].erase(id))removed[i]=true;continue;}
        constexpr std::string_view marker=" as a tracked process ";if(action.compare(end,marker.size(),marker)!=0)continue;
        if(at<earliest||at>latest)continue;
        if(!selectedPathReady){selectedPath=pathKey(exe);selectedPathReady=true;}
        if(pathKey(commandExe(action.substr(end+marker.size())))!=selectedPath)continue;
        Binding b;b.status="tracked";b.at=at;b.appid=id;b.line=scanned;b.exactPath=true;for(auto& state:live)state[id]=b;
    }
    for(std::size_t i=0;i<live.size();++i){
        if(live[i].size()==1)results[i]=live[i].begin()->second;
        else results[i].status=live[i].empty()?(removed[i]?"removed":"unknown"):"ambiguous";
    }
    return results;
}
// Native ProcID observations identify the local game-record primary, not every
// member of its tracked PID vector. Labels are metadata, never OS path authority.
struct NativePrimaryProcessRow {std::uint32_t appid=0,pid=0;std::string at,label;bool local=false,removed=false;unsigned line=0;};
struct NativePrimaryProcessInventory {bool complete=true;std::string reason;std::map<std::uint32_t,NativePrimaryProcessRow> rows;};
// Console has its own bounded complete-source budget. Inspect every byte,
// including later primary updates/removals; a truncated tail never supplies
// primary identity. GameProcess keeps its independent original 2 MiB budget.
inline constexpr std::size_t nativePrimaryMaximumBytes=8U*1024U*1024U;
inline NativePrimaryProcessInventory nativePrimaryProcessInventoryText(const std::string& bytes,const std::string& earliest,const std::string& latest) {
    NativePrimaryProcessInventory result;unsigned scanned=0;
    if(earliest.empty()||latest.empty()||earliest>latest){result.complete=false;result.reason="steam-native-primary-boundary-invalid";return result;}
    if(bytes.size()>nativePrimaryMaximumBytes){result.complete=false;result.reason="steam-native-primary-byte-limit";return result;}
    // Search the complete source for the marker. Count skipped line breaks
    // only when a candidate needs its physical line number.
    std::size_t offset=0,countedThrough=0;
    constexpr std::string_view prefix="Game process ";
    // Skip long spans without a capital G. If false hits cluster, switch
    // to substring search for the rest of this observation.
    bool dense=false;
    const auto findMarker=[&](std::size_t from){
        if(dense)return bytes.find(prefix,from);
        auto pos=from;
        for(unsigned misses=0;misses<8;++misses){
            pos=bytes.find(prefix.front(),pos);
            if(pos==std::string::npos||bytes.compare(pos,prefix.size(),prefix)==0)return pos;
            ++pos;
        }
        dense=pos-from<256;
        return bytes.find(prefix,pos);
    };
    for(auto marker=findMarker(0);marker!=std::string::npos;marker=findMarker(offset)){
        const auto previous=bytes.rfind('\n',marker);
        const auto lineBegin=previous==std::string::npos?0:previous+1;
        const auto end=bytes.find('\n',marker);
        const std::string_view line(bytes.data()+lineBegin,(end==std::string::npos?bytes.size():end)-lineBegin);
        offset=end==std::string::npos?bytes.size():end+1;
        std::string_view at;if(!timestampView(line,at)){
            if(line.find("Game process added : AppID ")!=std::string::npos||line.find("Game process updated : AppID ")!=std::string::npos||line.find("Game process removed: AppID ")!=std::string::npos){result.complete=false;result.reason="steam-native-primary-diagnostic-malformed";return result;}
            continue;
        }
        if(at<earliest||at>latest)continue;
        auto text=line.substr(22);if(!text.empty()&&text.back()=='\r')text.remove_suffix(1);size_t begin=0;bool removed=false;
        constexpr std::string_view added="Game process added : AppID ",updated="Game process updated : AppID ",drop="Game process removed: AppID ";
        if(text.rfind(added,0)==0)begin=added.size();else if(text.rfind(updated,0)==0)begin=updated.size();else if(text.rfind(drop,0)==0){begin=drop.size();removed=true;}else continue;
        const auto sep=text.find(' ',begin),proc=text.rfind(", ProcID ");std::uint32_t app=0;std::uint64_t pid=0;
        if(sep==std::string::npos||proc==std::string::npos||proc<=sep||!appId(text.substr(begin,sep-begin),app)){
            result.complete=false;result.reason="steam-native-primary-diagnostic-malformed";return result;}
        const auto pidBegin=proc+9,pidEnd=text.find_first_not_of("0123456789",pidBegin);
        if(pidBegin==pidEnd||!unsignedDecimal(text.substr(pidBegin,pidEnd==std::string::npos?std::string::npos:pidEnd-pidBegin),pid)||!pid||pid>0xffffffffULL){
            result.complete=false;result.reason="steam-native-primary-diagnostic-malformed";return result;}
        bool local=false;
        if(!removed){if(pidEnd==std::string::npos||text.compare(pidEnd,5,", IP ")!=0){result.complete=false;result.reason="steam-native-primary-diagnostic-malformed";return result;}local=text.substr(pidEnd+5)=="0.0.0.0:0";}
        else if(pidEnd!=std::string::npos&&text.find_first_not_of(" \t\r",pidEnd)!=std::string::npos){result.complete=false;result.reason="steam-native-primary-diagnostic-malformed";return result;}
        scanned+=1+static_cast<unsigned>(std::count(bytes.data()+countedThrough,bytes.data()+lineBegin,'\n'));
        countedThrough=offset;
        result.rows[app]={app,static_cast<std::uint32_t>(pid),std::string(at),std::string(text.substr(sep+1,proc-sep-1)),local,removed,scanned};
        if(result.rows.size()>32){result.complete=false;result.reason="steam-native-primary-record-limit";return result;}
    }
    return result;
}

// Pure fixture adapter; production parses the bounded text directly and does
// not allocate a vector for every console line. Preserve true line numbers.
inline NativePrimaryProcessInventory nativePrimaryProcessInventory(const std::vector<std::string>& lines,const std::string& earliest,const std::string& latest) {
    std::size_t count=0;
    for(std::size_t i=0;i<lines.size();++i){
        const std::size_t separator=i?1:0;
        if(separator>nativePrimaryMaximumBytes-count||lines[i].size()>nativePrimaryMaximumBytes-count-separator){
            NativePrimaryProcessInventory result;result.complete=false;result.reason="steam-native-primary-byte-limit";return result;}
        count+=separator+lines[i].size();
    }
    std::string bytes;bytes.reserve(count);
    for(std::size_t i=0;i<lines.size();++i){if(i)bytes.push_back('\n');bytes+=lines[i];}
    return nativePrimaryProcessInventoryText(bytes,earliest,latest);
}

inline std::uint64_t number(const Json& j,const char* key) {
    const auto i=j.find(key);if(i==j.end())return 0;
    if(i->is_number_unsigned())return i->get<std::uint64_t>();
    if(i->is_number_integer()&&i->get<std::int64_t>()>=0)return static_cast<std::uint64_t>(i->get<std::int64_t>());return 0;
}
inline bool flag(const Json& j,const char* key) {const auto i=j.find(key);return i!=j.end()&&i->is_boolean()&&i->get<bool>();}
inline bool exactOverviewGameId(const Json& overview,std::uint32_t appid) {
    const auto i=overview.find("gameidString");if(i==overview.end()||!i->is_string())return false;
    std::uint32_t normalized=0;return appId(i->get<std::string>(),normalized)&&normalized==appid;
}
// A transport acknowledgement, a restored overlay and a Launching card
// can all precede the real Running overview. Use the very same response
// for the automatic and manual recovery paths, without a second RPC.
inline bool confirmedContact(const Json& reply,std::uint32_t appid) {
    const auto contact=reply.find("contactRecovery"),after=reply.find("after");
    if(!appid||contact==reply.end()||!flag(*contact,"requested")||!flag(*contact,"proofAccepted")||
       !flag(*contact,"accepted")||after==reply.end())return false;
    const auto rows=after->find("overviews");
    if(rows==after->end()||!rows->is_array()||rows->size()!=1)return false;
    const auto& card=rows->front();
    if(number(card,"appid")!=appid||!flag(card,"overviewAvailable")||number(card,"localDisplayStatus")!=4||
       !flag(card,"localRunning")||!flag(card,"inRunningList")||flag(card,"runningAliasMismatch"))return false;
    const auto type=number(card,"appType");
    const auto id=card.find("gameidString");
    const bool shortcut=(type&0x40000000u)!=0;
    return type<=0xffffffffu&&(shortcut||appid<=0xffffffu)&&id!=card.end()&&id->is_string()&&
        id->get_ref<const std::string&>()==std::to_string(shortcut?((std::uint64_t(appid)<<32)|0x02000000u):appid);
}
inline Json verdict(const Json& steam,const Binding& binding,bool sameProcess,bool contactProof=false) {
    Json v={{"scope","steam"},{"status","unknown"},{"reason","steam-target-not-bound"},{"repairable",false},
        {"contactConnected",false},{"contactRepairable",false},{"associationVerified",false},
        {"continueButtonVerified",false},{"healthVerified",false},{"gameInput","not-tested"}};
    if(!sameProcess){v["reason"]="original-game-identity-unavailable";return v;}
    if(binding.status!="tracked"){v["reason"]="steam-tracker-"+binding.status;return v;}
    v["appid"]=binding.appid;
    if(!flag(steam,"ok")){v["reason"]="steam-read-unavailable";return v;}
    const auto list=steam.find("overviews");if(list==steam.end()||!list->is_array())return v;
    for(const auto& overview:*list)if(number(overview,"appid")==binding.appid) {
        if(!flag(overview,"overviewAvailable")){v["reason"]="steam-target-overview-unavailable";return v;}
        const bool exactContact=contactProof&&exactOverviewGameId(overview,binding.appid);
        v["contactConnected"]=exactContact;
        if(!flag(overview,"localRunning")) {
            // Steam may retain the original non-Steam tracker while its local
            // UI consumer drops RunningApps. Only exact original-instance
            // contact proof may spend one Valve scope call.
            if(exactContact&&overview.contains("localDisplayStatus")&&overview["localDisplayStatus"].is_number_integer()&&overview["localDisplayStatus"].get<int>()==11) {
                v["status"]="contact-degraded";v["reason"]="steam-running-consumer-missing";v["contactRepairable"]=true;return v;
            }
            v["status"]="blocked";v["reason"]=overview.contains("localDisplayStatus")&&overview["localDisplayStatus"].is_number()?"steam-backend-not-running":"steam-local-state-unavailable";return v;
        }
        if(flag(overview,"inRunningList")&&number(overview,"localDisplayStatus")!=4){
            v["reason"]="steam-local-running-not-confirmed";return v;
        }
        if(flag(overview,"inRunningList")){v["status"]="current";v["reason"]="steam-association-current";v["associationVerified"]=true;return v;}
        v["status"]="stale-ui";v["reason"]="steam-running-overview-missing-from-ui";v["repairable"]=true;return v;
    }
    v["reason"]="steam-target-overview-unavailable";return v;
}
}
