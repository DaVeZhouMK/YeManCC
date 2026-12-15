#pragma once
#include "sleep_steam_tracking.h"
#include <utility>
#include <array>
#include <optional>
#include <iterator>
#include <type_traits>
namespace ymcc::sleepsteam {
// Bounded discovery ONLY. A row never proves a process is alive, is a game,
// belongs to our session, or is the original. Native birth/path/window guards
// must prove those separately before a PRE-sleep target can be pinned.
struct TrackedProcessRow {
    std::uint32_t appid=0,pid=0;std::string path,at;
    // Exact log spelling, not a synthesized shortcut or an action proof.
    // Keep the original first four aggregate fields and normalized map key.
    std::string gameIdRaw{};
    std::uint64_t fullGameId=0;
    bool fullGameIdKnown=false;
    unsigned sourceLine=0;
    // A normalized-key collision cannot be repaired by a later add row.
    // This metadata follows the original drop/remove/client-reset lifetime.
    bool identityConflict=false;
};
struct TrackedProcessInventory {bool complete=true;std::string reason;std::vector<TrackedProcessRow> rows;};
inline TrackedProcessInventory trackedProcessInventory(const std::vector<std::string>& lines,
    TrackingScope scope=TrackingScope::RunningListAndProcess) {
    TrackedProcessInventory result;std::map<std::pair<std::uint32_t,std::uint32_t>,TrackedProcessRow> live;
    if(!trackerLinesWithinBudget(lines)){result.complete=false;result.reason="steam-tracker-byte-limit";return result;}
    unsigned scanned=0;
    for(const auto& line:lines){
        ++scanned;std::string at;if(!timestamp(line,at))continue;const auto text=line.substr(22);
        if(text.rfind("Client version:",0)==0){live.clear();continue;}
        if(text.rfind("Remove ",0)==0){
            const auto end=text.find(" from running list",7);std::uint32_t app=0;
            if(scope==TrackingScope::RunningListAndProcess&&end!=std::string::npos&&appId(text.substr(7,end-7),app))
                for(auto i=live.begin();i!=live.end();)if(i->first.first==app)i=live.erase(i);else ++i;
            continue;
        }
        if(text.rfind("AppID ",0)!=0)continue;
        const auto sep=text.find(' ',6);std::uint32_t app=0;
        if(sep==std::string::npos||!appId(text.substr(6,sep-6),app))continue;
        const auto action=text.substr(sep);const std::string adding=" adding PID ",dropping=" no longer tracking PID ";
        const bool add=action.rfind(adding,0)==0,drop=action.rfind(dropping,0)==0;if(!add&&!drop)continue;
        const auto begin=add?adding.size():dropping.size(),end=action.find_first_of(" ,",begin);std::uint64_t pid=0;
        if(end==std::string::npos||!unsignedDecimal(action.substr(begin,end-begin),pid)||!pid||pid>0xffffffffULL)continue;
        const auto key=std::make_pair(app,static_cast<std::uint32_t>(pid));
        if(drop){live.erase(key);continue;}
        const std::string marker=" as a tracked process ";if(action.compare(end,marker.size(),marker)!=0)continue;
        const auto path=commandExe(action.substr(end+marker.size()));if(path.empty())continue;
        TrackedProcessRow row{app,static_cast<std::uint32_t>(pid),path,at};
        row.gameIdRaw=text.substr(6,sep-6);row.sourceLine=scanned;
        std::uint64_t full=0;
        // Native AppID and complete type-2 GameID are distinct known shapes.
        // Negative aliases and shortcut short IDs stay unknown; never expand.
        row.fullGameIdKnown=unsignedDecimal(row.gameIdRaw,full)&&
            ((app<=0xffffffU&&full==app)||
             ((full>>32)==app&&(full&0xffffffffULL)==0x02000000ULL));
        if(row.fullGameIdKnown)row.fullGameId=full;
        const auto previous=live.find(key);
        if(previous!=live.end()){
            const auto& old=previous->second;
            row.identityConflict=old.identityConflict||
                old.fullGameIdKnown!=row.fullGameIdKnown||
                (old.fullGameIdKnown&&old.fullGameId!=row.fullGameId)||
                (!old.fullGameIdKnown&&old.gameIdRaw!=row.gameIdRaw)||
                pathKey(old.path)!=pathKey(row.path);
        }
        live[key]=std::move(row);
        if(live.size()>32){result.complete=false;result.reason="steam-tracker-live-process-limit";return result;}
    }
    for(const auto& item:live)result.rows.push_back(item.second);
    return result;
}

class TrackerTextLines {
    std::string_view bytes_;
public:
    explicit TrackerTextLines(std::string_view bytes):bytes_(bytes){}
    struct Iterator {
        std::string_view remaining;
        std::size_t end;
        std::string_view operator*() const {return remaining.substr(0,end);}
        bool operator!=(std::default_sentinel_t) const {return !remaining.empty();}
        void operator++(){
            remaining.remove_prefix(end==std::string_view::npos?remaining.size():end+1);
            end=remaining.find('\n');
        }
    };
    Iterator begin() const {return {bytes_,bytes_.find('\n')};}
    std::default_sentinel_t end() const {return {};}
    bool empty() const {return bytes_.empty();}
    bool withinBudget() const {return bytes_.size()-bytes_.ends_with('\n')<=trackerMaximumBytes;}
    std::size_t offsetOf(std::string_view part) const {return static_cast<std::size_t>(part.data()-bytes_.data());}
    std::string_view slice(std::size_t offset,std::size_t length) const {return bytes_.substr(offset,length);}
};
struct TrackedSourceScopes {
    // Index 0 is RunningListAndProcess; index 1 is ProcessLifetime.
    std::array<Binding,2> bindings;
    std::array<TrackedProcessInventory,2> inventories;
    // Byte offsets, not references to source storage.
    struct RawId {std::size_t offset=0,length=0;std::uint64_t decimal=0;};
    std::array<RawId,2> rawIds;
};
// Project both inventories and, when requested, the selected binding in each.
template <typename Lines>
inline TrackedSourceScopes trackedSourceScopesImpl(const Lines& lines,
    std::uint32_t selectedPid,const std::string& selectedPath,const std::string& earliest,const std::string& latest) {
    TrackedSourceScopes result;
    const bool bind=selectedPid&&!selectedPath.empty()&&!earliest.empty()&&!latest.empty()&&earliest<=latest;
    if(lines.empty())return result;
    constexpr bool byteLines=std::is_same_v<Lines,TrackerTextLines>;
    const bool withinBudget=[&]{if constexpr(byteLines)return lines.withinBudget();else return trackerLinesWithinBudgetImpl(lines);}();
    if(!withinBudget){
        for(auto& view:result.inventories){view.complete=false;view.reason="steam-tracker-byte-limit";}
        if(bind)for(auto& view:result.bindings)view.status="incomplete";
        return result;
    }
    struct ByteBinding {Binding value;TrackedSourceScopes::RawId raw;};
    std::array<std::map<std::uint32_t,std::conditional_t<byteLines,ByteBinding,Binding>>,2> bindings;
    std::array<bool,2> removed{};
    std::array<std::map<std::pair<std::uint32_t,std::uint32_t>,TrackedProcessRow>,2> live;
    // Until a running-list removal separates the inventories, live[1] owns both.
    bool sharedInventory=true;
    std::optional<std::string> selectedPathKey;
    unsigned scanned=0;
    for(const auto& line:lines){
        ++scanned;
        if(line.size()<22)continue;
        const std::string_view text(line.data()+22,line.size()-22);
        const bool reset=text.starts_with("Client version:");
        const bool remove=text.starts_with("Remove ");
        if(!reset&&!remove&&!text.starts_with("AppID "))continue;
        std::string_view at;if(!timestampView(line,at))continue;
        if(reset){
            for(std::size_t i=0;i<2;++i){
                if(result.inventories[i].complete)live[i].clear();
                if(bind)bindings[i].clear();
            }
            sharedInventory=result.inventories[0].complete&&result.inventories[1].complete;
            removed.fill(false);continue;
        }
        if(remove){
            const auto end=text.find(" from running list",7);std::uint32_t app=0;
            if(end!=std::string_view::npos&&appId(text.substr(7,end-7),app)){
                if(sharedInventory){
                    const auto first=live[1].lower_bound({app,0});
                    if(first!=live[1].end()&&first->first.first==app){
                        for(const auto& entry:live[1])
                            if(entry.first.first!=app)live[0].insert(live[0].end(),entry);
                        sharedInventory=false;
                    }
                }else if(result.inventories[0].complete){
                    for(auto i=live[0].begin();i!=live[0].end();)if(i->first.first==app)i=live[0].erase(i);else ++i;
                }
                if(bind&&bindings[0].erase(app))removed[0]=true;
            }
            continue;
        }
        const auto sep=text.find(' ',6);std::uint32_t app=0;std::uint64_t full=0;
        if(sep==std::string_view::npos)continue;
        const auto rawId=text.substr(6,sep-6);
        if(!appId(rawId,app,&full))continue;
        const auto action=text.substr(sep);
        constexpr std::string_view adding=" adding PID ",dropping=" no longer tracking PID ";
        const bool add=action.starts_with(adding),drop=action.starts_with(dropping);if(!add&&!drop)continue;
        const auto begin=add?adding.size():dropping.size(),end=action.find_first_of(" ,",begin);std::uint64_t pid=0;
        if(end==std::string_view::npos||!unsignedDecimal(action.substr(begin,end-begin),pid)||!pid||pid>0xffffffffULL)continue;
        const auto key=std::make_pair(app,static_cast<std::uint32_t>(pid));
        if(drop){
            for(std::size_t i=0;i<2;++i){
                if((i||!sharedInventory)&&result.inventories[i].complete)live[i].erase(key);
                if(bind&&pid==selectedPid&&bindings[i].erase(app))removed[i]=true;
            }
            if(live[1].empty()&&result.inventories[1].complete&&result.inventories[0].complete)sharedInventory=true;
            continue;
        }
        constexpr std::string_view marker=" as a tracked process ";if(action.compare(end,marker.size(),marker)!=0)continue;
        const bool needsInventory=result.inventories[0].complete||result.inventories[1].complete;
        const bool needsBinding=bind&&pid==selectedPid&&at>=earliest&&at<=latest;
        if(!needsInventory&&!needsBinding)continue;
        auto path=commandExe(action.substr(end+marker.size()));
        std::optional<std::string> decodedPathKey;
        const auto normalizedPath=[&](const std::string& image) -> const std::string& {
            if(!decodedPathKey)decodedPathKey.emplace(pathKey(image));
            return *decodedPathKey;
        };
        if(needsBinding&&!selectedPathKey)selectedPathKey.emplace(pathKey(selectedPath));
        if(needsBinding&&normalizedPath(path)==*selectedPathKey){
            Binding row;row.status="tracked";row.at=at;row.appid=app;row.line=scanned;row.exactPath=true;
            if constexpr(byteLines){
                for(auto& state:bindings)state[app]={row,{lines.offsetOf(rawId),rawId.size(),full}};
            }else for(auto& state:bindings)state[app]=row;
        }
        // Empty commands cannot create an inventory member. Binding keeps its
        // own original pathKey equality above (including unusual caller paths).
        if(!needsInventory||path.empty())continue;
        TrackedProcessRow decoded{app,static_cast<std::uint32_t>(pid),std::move(path),std::string(at)};
        decoded.gameIdRaw=rawId;decoded.sourceLine=scanned;
        decoded.fullGameIdKnown=full&&
            ((app<=0xffffffU&&full==app)||((full>>32)==app&&(full&0xffffffffULL)==0x02000000ULL));
        if(decoded.fullGameIdKnown)decoded.fullGameId=full;
        // Each scope computes its own conflict before the final consumer takes the row.
        const std::size_t lastScope=result.inventories[1].complete?1:0;
        for(std::size_t i=sharedInventory?1:0;i<=lastScope;++i){
            if(!result.inventories[i].complete)continue;
            auto& entries=live[i];
            const auto previous=entries.lower_bound(key);
            const bool replace=previous!=entries.end()&&previous->first==key;
            bool conflict=false;
            if(replace){
                const auto& old=previous->second;
                conflict=old.identityConflict||old.fullGameIdKnown!=decoded.fullGameIdKnown||
                    (old.fullGameIdKnown&&old.fullGameId!=decoded.fullGameId)||
                    (!old.fullGameIdKnown&&old.gameIdRaw!=decoded.gameIdRaw)||
                    (old.path!=decoded.path&&pathKey(old.path)!=normalizedPath(decoded.path));
            }
            auto row=i==lastScope?std::move(decoded):decoded;
            row.identityConflict=conflict;
            if(replace)previous->second=std::move(row);
            else entries.emplace_hint(previous,key,std::move(row));
            if(entries.size()>32){result.inventories[i].complete=false;
                result.inventories[i].reason="steam-tracker-live-process-limit";entries.clear();}
        }
        if(sharedInventory&&!result.inventories[1].complete){
            result.inventories[0]=result.inventories[1];
            sharedInventory=false;
        }
        if(!bind&&!result.inventories[0].complete&&!result.inventories[1].complete)return result;
    }
    for(std::size_t i=0;i<2;++i){
        if(bind){
            if(bindings[i].size()==1){
                auto& row=bindings[i].begin()->second;
                if constexpr(byteLines){result.rawIds[i]=row.raw;result.bindings[i]=std::move(row.value);}
                else result.bindings[i]=std::move(row);
            }
            else result.bindings[i].status=bindings[i].empty()?(removed[i]?"removed":"unknown"):"ambiguous";
        }
        if(result.inventories[i].complete){
            auto& rows=result.inventories[i].rows;
            rows.reserve(live[i].size());
            for(auto& item:live[i])rows.push_back(std::move(item.second));
        }
    }
    if(sharedInventory)result.inventories[0]=result.inventories[1];
    return result;
}
inline TrackedSourceScopes trackedSourceScopes(const std::vector<std::string>& lines,
    std::uint32_t selectedPid,const std::string& selectedPath,const std::string& earliest,const std::string& latest) {
    return trackedSourceScopesImpl(lines,selectedPid,selectedPath,earliest,latest);
}
inline std::array<TrackedProcessInventory,2> trackedProcessInventories(const std::vector<std::string>& lines) {
    return trackedSourceScopesImpl(lines,0,{},{},{}).inventories;
}
}
