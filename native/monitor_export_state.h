#pragma once
// Export metadata only. Raw periodic snapshots live exclusively in the detailed log.
#include "../deps/json/json.hpp"
#include <cmath>
#include <initializer_list>
#include <string>
namespace ymcc::monitorexport {
using json=nlohmann::json;
inline constexpr std::size_t maxSummaryBytes=32*1024;
inline json selectedScalars(const json& raw,std::initializer_list<const char*> keys,std::size_t maxString=128) {
    json out=json::object();if(!raw.is_object())return out;
    for(const auto* key:keys){const auto it=raw.find(key);if(it==raw.end())continue;
        if(it->is_boolean()||it->is_number_integer()||it->is_number_unsigned())out[key]=*it;
        else if(it->is_number_float()&&std::isfinite(it->get<double>()))out[key]=*it;
        else if(it->is_string()){const auto& text=it->get_ref<const std::string&>();out[key]=text.substr(0,maxString);}}
    return out;
}
inline json cpuTemperatureEvidence(const json& cache,long long nowMs) {
    constexpr std::size_t maxTopBytes=64*1024;
    const auto it=cache.find("top");
    if(it==cache.end()||!it->is_string()||it->get_ref<const std::string&>().empty())
        return {{"topState","not-present"}};
    const auto& text=it->get_ref<const std::string&>();
    if(text.size()>maxTopBytes)return {{"topState","byte-limit"}};
    const auto top=json::parse(text,nullptr,false);
    if(!top.is_object())return {{"topState","not-a-json-object"}};
    const auto valid=top.find("cpuTempValid"), value=top.find("tempC"), down=top.find("hwDown");
    const char* valueState="missing";
    if(value!=top.end()){
        if(value->is_null())valueState="null";
        else if(!value->is_number())valueState="non-numeric";
        else {const auto temp=value->get<double>();
            valueState=std::isfinite(temp)&&temp>=0&&temp<=150?"in-display-range":"out-of-display-range";}
    }
    json evidence={{"topState","parsed"},{"validity",valid==top.end()?"missing":!valid->is_boolean()?"non-boolean":
        valid->get<bool>()?"reported-valid":"reported-invalid"},{"valueState",valueState},
        {"topHwDown",down!=top.end()&&down->is_boolean()?*down:json(nullptr)}};
    const auto stamp=top.find("ts");
    constexpr double maxSafeJsTimestamp=9007199254740991.0;
    const double at=stamp!=top.end()&&stamp->is_number()?stamp->get<double>():0;
    if(stamp==top.end())evidence["topTimestampState"]="missing";
    else if(!(at>0&&at<=maxSafeJsTimestamp&&std::floor(at)==at))evidence["topTimestampState"]="invalid";
    else if(at>nowMs)evidence["topTimestampState"]="future";
    else {evidence["topTimestampState"]="observed";evidence["topSampleAgeMs"]=nowMs-static_cast<long long>(at);}
    return evidence;
}
inline json frameEvidence(const json& cache,long long nowMs) {
    const auto it=cache.find("fps");
    if(it==cache.end()||!it->is_string()||it->get_ref<const std::string&>().empty()){
        json missing={{"packet","not-present"}};
        const auto gap=cache.find("fpsGap");
        if(gap!=cache.end()&&gap->is_object()&&cache.contains("available")&&cache["available"]==true&&
           cache.contains("fpsActive")&&cache["fpsActive"]==true){
            for(const auto* key:{"presented","displayed"}){
                const auto tag=gap->find(key);
                if(tag==gap->end()||!tag->is_string())continue;
                for(const auto* status:{"no-game","producer-unavailable","no-accepted-row","foreign-target",
                                        "target-unconfirmed","matched-zero","below-display-minimum","matched-positive"})
                    if(*tag==status){missing[key]=status;break;}
            }
        }
        return missing;
    }
    const auto& text=it->get_ref<const std::string&>();
    if(text.size()>64*1024)return {{"packet","byte-limit"}};
    const auto packet=json::parse(text,nullptr,false);
    if(!packet.is_object())return {{"packet","not-a-json-object"}};
    // Only report recognized source tags and time windows, never identity or samples.
    const auto field=[&](const char* key,std::initializer_list<const char*> allowed){
        const std::string name=key;
        const auto source=packet.find(name+"Source");
        const char* tag="unknown";
        if(source!=packet.end())for(const auto candidate:allowed)if(*source==candidate)tag=candidate;
        const auto time=[&](const char* suffix)->long long {
            const auto t=packet.find(name+suffix);
            if(t==packet.end()||!t->is_number_integer()||*t<=0||*t>9007199254740991LL)return 0;
            return t->get<long long>();
        };
        const auto at=time("ObservedAt"),end=time("ValidUntil");
        const auto value=packet.find(key);
        return json{{"source",tag},{"hasValue",value!=packet.end()&&value->is_number()&&*value>=0&&*value<=1000000},
            {"window",!at||end<=at?"unknown":at>nowMs?"future":nowMs>=end?"expired":"within"}};
    };
    return {{"packet","parsed"},
        {"avg",field("fps",{"hwinfo-presented","hwinfo-displayed","hwinfo-lossless-presented","hwinfo-lossless-displayed","pm-displayed","pm-game-presented","pm-lossless-displayed","pm-lossless-presented","pm-kernel-submit"})},
        {"low",field("fps1",{"hwinfo-presented-1percent-low","hwinfo-displayed-1percent-low","pm-display-low","pm-game-low","pm-lossless-low"})}};
}
inline json snapshot(const json& cache,const json& machine,const json& settings,long long nowMs,const char* settingsStatus) {
    const bool hasRtss=settings.is_object()&&settings.contains("rtss")&&settings["rtss"].is_object();
    const bool hasPrefs=hasRtss&&settings["rtss"].contains("monitorOutput")&&settings["rtss"]["monitorOutput"].is_object();
    json prefs=nullptr;
    if(hasPrefs){const auto& raw=settings["rtss"]["monitorOutput"];
        prefs=selectedScalars(raw,{"version","enabled","output","ymccCarrier","rtssScale","rtssTemplate","steamPosition"});
        // Preserve saved intent without inferring live admission or filling in defaults.
        // Keep both timing keys so a stale mirror is visible in diagnostics.
        const auto validTiming=[](const json& v){
            return v.is_string()&&(v=="always"||v=="game-running"||v=="game-focused");
        };
        const auto timing=raw.find("ymccVisibility"),preset=raw.find("ymccTemplate");
        if(timing!=raw.end()&&validTiming(*timing))prefs["ymccVisibility"]=*timing;
        if(preset!=raw.end()&&preset->is_string()&&(*preset=="A"||*preset=="B"))prefs["ymccTemplate"]=*preset;
        for(const char* key:{"popupEnabled","cpuThrottleAlert","cpuTemperatureAlert"}){
            const auto value=raw.find(key);
            if(value!=raw.end()&&value->is_boolean())prefs[key]=*value;
        }
        const auto limit=raw.find("cpuTemperatureLimit");
        if(limit!=raw.end()&&limit->is_number()&&(*limit==80||*limit==85||*limit==90||*limit==95||*limit==100))
            prefs["cpuTemperatureLimit"]=*limit;
        const auto enabled=raw.find("gamepadStatusEnabled"),appearance=raw.find("gamepadStatusAppearance"),scale=raw.find("gamepadStatusScale");
        if(enabled!=raw.end()&&enabled->is_boolean())prefs["gamepadStatusEnabled"]=*enabled;
        if(appearance!=raw.end()&&appearance->is_string()){
            const auto& id=appearance->get_ref<const std::string&>();
            if(id=="follow"||id=="xbox"||id=="steamdeck"||id=="ps5"||id=="legion-go-s")prefs["gamepadStatusAppearance"]=*appearance;
        }
        if(scale!=raw.end()&&scale->is_number()){
            const double value=scale->get<double>();
            if(value>=50&&value<=200&&std::floor(value)==value)prefs["gamepadStatusScale"]=*scale;
        }
        const auto position=raw.find("gamepadStatusPosition");
        if(position!=raw.end()&&position->is_object()){
            const auto numeric=[&](const char* key,double fallback){
                const auto value=position->find(key);
                return value!=position->end()&&value->is_number()?value->get<double>():fallback;
            };
            const double x=numeric("x",-1),y=numeric("y",-1),revision=numeric("revision",0);
            if(x>=0&&x<=1&&y>=0&&y<=1&&revision>0&&revision<=9007199254740991.0&&std::floor(revision)==revision)
                prefs["gamepadStatusPosition"]={{"x",x},{"y",y},{"revision",static_cast<unsigned long long>(revision)}};
        }
        if(raw.contains("ymcc")&&raw["ymcc"].is_object()){const auto& y=raw["ymcc"];
            auto style=selectedScalars(y,{"position","scale","saturation","opacity","layout","radius","gap","hideUnavailable","fpsEmphasis","crosshair","dataPreset","fieldGroup","underlay","underlayPreset","underlayOpacity"});
            const auto mirror=y.find("visibility");
            if(mirror!=y.end()&&validTiming(*mirror))style["visibility"]=*mirror;
            const auto lock=y.find("dragLocked");if(lock!=y.end()&&lock->is_boolean())style["dragLocked"]=*lock;
            if(y.contains("fields")&&y["fields"].is_object()){json fields=json::object();std::size_t count=0,scanned=0;
                for(auto it=y["fields"].begin();it!=y["fields"].end()&&count<64&&scanned<128;++it,++scanned){const auto& key=it.key();if(key.empty()||key.size()>48)continue;bool ascii=true;
                    for(unsigned char ch:key)if(!((ch>='a'&&ch<='z')||(ch>='A'&&ch<='Z')||(ch>='0'&&ch<='9')||ch=='_'))ascii=false;
                    if(ascii&&it.value().is_boolean()){fields[key]=it.value();++count;}}
                style["fields"]=std::move(fields);}
            const auto image=y.find("underlayImage");const auto imageBytes=image!=y.end()&&image->is_string()?image->get_ref<const std::string&>().size():0;
            style["underlayImageBytes"]=imageBytes;style["underlayImageOmitted"]=imageBytes>0;
            style["savedPresetDefinitionsIncluded"]=false;prefs["ymcc"]=std::move(style);}}
    auto meta=selectedScalars(cache,{"schema","available","session","generation","relayEpoch","seq","collectedAt","heartbeatAt","hwinfoOkAt","topActive","fpsActive","hwDown"});
    // Native scalar keys above are numeric/bool. Never accept a caller string as
    // a way of smuggling a raw snapshot into the small export summary.
    for(auto it=meta.begin();it!=meta.end();)if(it.value().is_string())it=meta.erase(it);else ++it;
    for(const auto* key:{"top","fps"}){const auto it=cache.find(key);const bool present=it!=cache.end()&&it->is_string()&&!it->get_ref<const std::string&>().empty();meta[std::string(key)+"Present"]=present;meta[std::string(key)+"Bytes"]=present?it->get_ref<const std::string&>().size():0;}
    meta["cpuTemperatureEvidenceV1"]=cpuTemperatureEvidence(cache,nowMs);
    meta["frameEvidenceV1"]=frameEvidence(cache,nowMs);
    json age=nullptr;
    if(cache.is_object()&&cache.contains("collectedAt")&&cache["collectedAt"].is_number_integer()){const auto at=cache["collectedAt"].get<long long>();if(at>0&&at<=nowMs)age=nowMs-at;}
    return {{"schemaVersion",2},{"observedAtMs",nowMs},{"evidenceScope","bounded-export-metadata-only-raw-snapshots-in-detailed-log"},
        {"hardwareProbes",false},{"newCollectionDemand",false},{"historicalSamplesIncluded",false},{"cacheAndSettingsAtomic",false},
        {"cacheAgeMs",age},{"machineIdentitySource","existing-native-startup-cache"},
        {"machine",selectedScalars(machine,{"manufacturer","board","systemProduct","processor","deviceClass","resolved"},256)},
        {"snapshot",std::move(meta)},{"settingsStatus",std::string(settingsStatus?settingsStatus:"unknown").substr(0,64)},
        {"savedMonitorPreferencesPresent",hasPrefs},{"savedMonitorPreferences",std::move(prefs)},
        {"detailedSnapshotFile","monitor-detail.log"},{"rawSnapshotIncluded",false},{"summaryMaxBytes",maxSummaryBytes},
        {"tdpProofScope","backend-acknowledgement-not-continuous-register-read"}};
}
inline std::string encode(json state){
    auto text=state.dump(2,' ',false,json::error_handler_t::replace);
    if(text.size()+1<=maxSummaryBytes)return text;
    // Complete JSON fallback, never cut the serialized byte stream mid-record.
    return json({{"schemaVersion",2},{"summaryOmitted",true},{"reason","summary-byte-limit"},
        {"detailedSnapshotFile","monitor-detail.log"},{"summaryMaxBytes",maxSummaryBytes}}).dump();
}
}
