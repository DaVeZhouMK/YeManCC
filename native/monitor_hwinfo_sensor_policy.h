#pragma once
#include "monitor_hwinfo_sensor_journal.h"

namespace ymcc::hwinfo {
inline constexpr auto nuvotonB850mGroup=L"F7067010_0";
inline constexpr std::wstring_view b850mTemperaturePreference=L"F7067010_0\\Temp7";
inline constexpr std::wstring_view b850mVoltagePreference=L"F7067010_0\\Volt0";
// These preferences were verified against the current HWiNFO image on this board.
inline constexpr std::wstring_view b850mSuppressedPreferences[]={
    L"F7067010_0\\Temp0",L"F7067010_0\\Temp8",L"F7067010_0\\Temp9",
    L"F7067010_0\\Volt1",L"F7067010_0\\Volt2",L"F7067010_0\\Volt3",L"F7067010_0\\Volt4",
    L"F7067010_0\\Volt5",L"F7067010_0\\Volt6",L"F7067010_0\\Volt7",L"F7067010_0\\Volt8",
    L"F7067010_0\\Volt9",L"F7067010_0\\Volt10",L"F7067010_0\\Volt11",L"F7067010_0\\Volt12",
    L"F7067010_0\\Volt13",L"F7067010_0\\Volt14",L"F7067010_0\\Volt15",L"F7067010_0\\Volt16",
    L"F7067010_0\\Volt17",L"F7067010_0\\Volt18",L"F7067010_0\\Volt19",L"F7067010_0\\Volt20",
    L"F7067010_0\\Volt21",L"F7067010_0\\Fan0",L"F7067010_0\\Fan1",L"F7067010_0\\Fan2",
    L"F7067010_0\\Fan3",L"F7067010_0\\Fan4",L"F7067010_0\\Fan5",L"F7067010_0\\Fan6"
};
inline bool b850mRetainedPreference(std::wstring_view item){
    return item==nuvotonB850mGroup||item==b850mTemperaturePreference||item==b850mVoltagePreference;
}
inline constexpr auto sensorPolicyKey="policy-v2";
inline constexpr auto sensorApplyInterrupted="unconfirmed-sensor-apply-interrupted";
inline const std::vector<std::wstring>& policySensorGroups(bool b850m){
    if(!b850m)return sensorGroups();
    static const auto boardGroups=[]{
        auto groups=sensorGroups();
        groups.emplace_back(nuvotonB850mGroup);
        return groups;
    }();
    return boardGroups;
}
inline bool policySatisfied(SensorState state,bool saving){return (state.exists&&state.value==0)==saving;}
inline bool policyItemAllowed(std::wstring_view path,bool b850m,bool saving,bool retainB850mFallbacks=false){
    const auto split=path.find(L'\\');
    const auto group=std::wstring(path.substr(0,split));
    if(!sensorGroupAllowed(group)&&!(b850m&&group==nuvotonB850mGroup))return false;
    if(split==path.npos)return true;
    const auto item=path.substr(split+1);
    if(saving)return retainB850mFallbacks&&b850m&&group==nuvotonB850mGroup&&
        (b850mRetainedPreference(path)||std::find(std::begin(b850mSuppressedPreferences),
            std::end(b850mSuppressedPreferences),path)!=std::end(b850mSuppressedPreferences));
    return !item.empty()&&item.size()<=255&&item!=L"."&&item!=L".."&&
        item.find(L'\\')==item.npos&&std::none_of(item.begin(),item.end(),[](wchar_t c){return c<32;});
}
inline constexpr std::size_t sensorPolicyItemLimit=1024,sensorPolicyByteLimit=262144;

template<class Ops,class Accept>
bool checkSensorPolicyChildren(Ops& ops,const std::vector<std::wstring>& groups,bool b850m,Accept accept){
    auto inspected=groups.size();
    for(const auto& group:groups)for(const auto& item:ops.configuredItems(group)){
        require(++inspected<=sensorPolicyItemLimit&&policyItemAllowed(item,b850m,false),"HWiNFO sensor preferences exceed their scope");
        if(!accept(item))return false;
    }
    return true;
}

// Enumerate a fixed set on saving ON; OFF also checks configured child items.
template<class Accept> bool checkB850mFallbackPreferences(Accept accept){
    if(!accept(std::wstring(b850mTemperaturePreference))||!accept(std::wstring(b850mVoltagePreference)))return false;
    for(const auto item:b850mSuppressedPreferences)if(!accept(std::wstring(item)))return false;
    return true;
}
inline bool policyDisables(std::wstring_view item,bool saving,bool retainB850mFallbacks){
    return saving&&!(retainB850mFallbacks&&b850mRetainedPreference(item));
}
template<class Ops> std::optional<bool> observeSensorSaving(Ops& ops,bool b850m,std::optional<bool> expected={},bool retainB850mFallbacks=false){
    const auto& groups=policySensorGroups(b850m);
    auto observed=expected;
    for(const auto& group:groups){
        const bool disabled=policySatisfied(ops.state(group),true);
        // A selective receipt describes an enabled B850M parent and exact children.
        const bool matchesSaving=retainB850mFallbacks&&group==nuvotonB850mGroup ? !disabled : disabled;
        if(observed&&*observed!=matchesSaving)return {};
        observed=matchesSaving;
    }
    if(observed==true){
        if(retainB850mFallbacks&&(!b850m||!checkB850mFallbackPreferences([&](const auto& item){
            return policySatisfied(ops.state(item),policyDisables(item,true,true));
        })))return {};
        return true;
    }
    if(!checkSensorPolicyChildren(ops,groups,b850m,[&](const auto& item){return policySatisfied(ops.state(item),false);}))return {};
    return false;
}

template<class Ops,class BoardReader> std::string confirmCommittedSensorPolicy(Ops& ops,bool b850m,const std::string& health,BoardReader currentBoard,bool retainB850mFallbacks=false){
    if(health!="budget-on"&&health!="budget-off")return health;
    try{
        const auto observedBoard=currentBoard();
        const auto expected=health=="budget-on";
        if(observedBoard!=b850m||observeSensorSaving(ops,observedBoard,expected,retainB850mFallbacks)!=std::optional{expected})
            return "unconfirmed-sensor-preference-drift";
        return health;
    }catch(...){return "unconfirmed-sensor-preferences";}
}

struct SensorPolicy {

    bool saving=false,b850m=false,pending=false;
    std::map<std::wstring,SensorState> before;
    bool conflict=false,rollingBack=false,applying=false;
    bool retainB850mFallbacks=false;
};
inline SensorPolicy parseSensorPolicy(const std::string& bytes,const std::wstring& destination){
    require(bytes.size()<=sensorPolicyByteLimit,"Sensor saving cache exceeds its byte budget");
    std::vector<std::set<std::wstring>> keys;
    const auto callback=[&](int depth,SensorJson::parse_event_t event,SensorJson& value){
        require(depth<=5,"Sensor saving cache nesting exceeds its budget");
        if(event==SensorJson::parse_event_t::object_start)keys.emplace_back();
        if(event==SensorJson::parse_event_t::key)
            require(!keys.empty()&&keys.back().insert(lower(sensorWide(value.get<std::string>()))).second,"Duplicate sensor saving cache key");
        if(event==SensorJson::parse_event_t::object_end)keys.pop_back();
        return true;
    };
    auto j=SensorJson::parse(bytes,callback);
    require(j.is_object()&&j.size()==6&&(j.at("schema")==2||j.at("schema")==3)&&j.at("iniPath").is_string()&&
        std::filesystem::path(sensorWide(j.at("iniPath"))).is_absolute()&&
        sensorPath(sensorWide(j.at("iniPath")))==sensorPath(destination),"Sensor saving cache identity changed");
    const auto phase=j.at("phase").get<std::string>();
    require(phase=="prepared"||phase=="applying"||phase=="committed"||phase=="conflict"||phase=="rolling-back","Sensor saving cache phase invalid");
    SensorPolicy policy{j.at("saving").get<bool>(),j.at("b850m").get<bool>(),phase!="committed",{},phase=="conflict",phase=="rolling-back",phase=="applying"};
    policy.retainB850mFallbacks=j.at("schema")==3;
    require(!policy.retainB850mFallbacks||(policy.b850m&&policy.saving),"Invalid B850M fallback policy");
    const auto& values=j.at("before");
    require(values.is_object(),"Sensor saving cache inventory invalid");
    if(!policy.pending){require(values.empty(),"Committed sensor saving cache has pending changes");return policy;}
    require(values.size()<=sensorPolicyItemLimit,"Sensor saving cache inventory exceeds its scope");
    if(policy.rollingBack)require(!values.empty(),"Sensor rollback has no owned values");
    for(auto it=values.begin();it!=values.end();++it){
        const auto item=sensorWide(it.key());
        require(policyItemAllowed(item,policy.b850m,policy.saving,policy.retainB850mFallbacks),"Foreign sensor saving item");
        const auto state=sensorState(*it);
        require(!policySatisfied(state,policyDisables(item,policy.saving,policy.retainB850mFallbacks)),"Sensor saving cache includes a redundant change");
        policy.before.emplace(item,state);
    }
    return policy;
}
inline std::string encodeSensorPolicy(const SensorPolicy& policy,const std::wstring& destination){
    auto before=SensorJson::object();
    if(policy.pending)for(const auto& [item,state]:policy.before)
        before[sensorUtf8(item)]={{"Exists",state.exists},{"Value",state.value}};
    auto bytes=SensorJson{{"schema",policy.retainB850mFallbacks?3:2},{"iniPath",sensorUtf8(destination)},
        {"phase",policy.rollingBack?"rolling-back":policy.conflict?"conflict":policy.applying?"applying":policy.pending?"prepared":"committed"},{"saving",policy.saving},
        {"b850m",policy.b850m},{"before",std::move(before)}}.dump();
    require(bytes.size()<=sensorPolicyByteLimit,"Sensor saving cache exceeds its byte budget");
    return bytes;
}

template<class Ops> std::string finishSensorRollback(Ops& ops,SensorPolicy rollback,const std::string& receipt){
    try{
        for(auto it=rollback.before.rbegin();it!=rollback.before.rend();++it){
            ops.stopped();
            require(ops.read(sensorPolicyKey)==std::optional{receipt},"Sensor rollback receipt changed");
            // Restore only the exact value set by this transaction. A manual
            // edit or a prior successful restoration is not ours to overwrite.
            const SensorState target{true,policyDisables(it->first,rollback.saving,rollback.retainB850mFallbacks)?0u:1u};
            if(ops.state(it->first)!=target)continue;
            ops.set(it->first,it->second);
            require(ops.state(it->first)==it->second,"Sensor rollback was not confirmed");
        }
        ops.stopped();
        rollback.before.clear();rollback.rollingBack=false;rollback.conflict=true;
        ops.write(sensorPolicyKey,encodeSensorPolicy(rollback,ops.destination),receipt);
    }catch(...){return sensorRollbackPending;}
    return "unconfirmed-sensor-conflict";
}

// A legacy prepared receipt can be resumed once. An applying receipt cannot
// distinguish a cut power grant from an unrecorded rollback; never replay it.
template<class Ops> std::string commitSensorPolicy(Ops& ops,bool b850m,std::optional<bool> desired,bool verifiedFallbackSupport=false){
    auto prepared=ops.read(sensorPolicyKey);
    SensorPolicy policy;
    if(prepared){
        try{policy=parseSensorPolicy(*prepared,ops.destination);}
        catch(...){if(!desired)throw;}
        if(policy.pending&&policy.retainB850mFallbacks&&!verifiedFallbackSupport)return sensorRollbackPending;
        if(policy.rollingBack){
            if(policy.b850m!=b850m)return sensorRollbackPending;
            const auto restored=finishSensorRollback(ops,std::move(policy),*prepared);
            if(!desired||restored==sensorRollbackPending)return restored;
            prepared=ops.read(sensorPolicyKey);
        }
    }
    if(desired){
        ops.stopped();
        policy={*desired,b850m,true,{},false,false,true,b850m&&*desired&&verifiedFallbackSupport};
        std::size_t inspected=0;
        const auto consider=[&](const std::wstring& item){
            require(++inspected<=sensorPolicyItemLimit&&policyItemAllowed(item,b850m,*desired,policy.retainB850mFallbacks),"Sensor saving configuration exceeds its scope");
            const auto current=ops.state(item);
            if(!policySatisfied(current,policyDisables(item,*desired,policy.retainB850mFallbacks)))policy.before.emplace(item,current);
        };
        for(const auto& group:policySensorGroups(b850m)){
            consider(group);
            if(!*desired)for(const auto& item:ops.configuredItems(group))consider(item);
        }
        if(policy.retainB850mFallbacks)checkB850mFallbackPreferences([&](const auto& item){consider(item);return true;});
        const auto next=encodeSensorPolicy(policy,ops.destination);
        ops.write(sensorPolicyKey,next,prepared);
        prepared=next;
    }else{
        if(!prepared)return "budget-unmanaged";
        if(policy.conflict)return "unconfirmed-sensor-conflict";
        if(policy.applying)return sensorApplyInterrupted;
        if(!policy.pending)return policy.saving?"budget-on":"budget-off";
        require(policy.b850m==b850m,"Sensor saving hardware identity changed");
        ops.stopped();
        policy.applying=true;
        const auto next=encodeSensorPolicy(policy,ops.destination);
        ops.write(sensorPolicyKey,next,prepared);
        prepared=next;
    }
    ops.stopped();
    std::vector<decltype(policy.before.cbegin())> touched;
    touched.reserve(policy.before.size());
    const auto undoTouched=[&]() -> std::string {
        try{
            SensorPolicy rollback{policy.saving,policy.b850m,true,{},false,true,false,policy.retainB850mFallbacks};
            for(const auto it:touched)rollback.before.emplace(it->first,it->second);
            const auto receipt=encodeSensorPolicy(rollback,ops.destination);
            ops.stopped();
            try{ops.write(sensorPolicyKey,receipt,prepared);}
            catch(const Error& e){if(e.code==15)return sensorRollbackPending;}
            catch(...){ }
            // A failed write may have replaced the receipt already. Without
            // durable ownership of the subset, only this call can undo it.
            const auto current=ops.read(sensorPolicyKey);
            if(current!=prepared&&current!=std::optional{receipt})return sensorRollbackPending;
            return finishSensorRollback(ops,std::move(rollback),*current);
        }catch(...){return sensorRollbackPending;}
    };
    const auto conflict=[&]{
        if(!touched.empty())return undoTouched();
        policy.applying=false;
        policy.conflict=true;
        ops.write(sensorPolicyKey,encodeSensorPolicy(policy,ops.destination),prepared);
        return std::string("unconfirmed-sensor-conflict");
    };
    try{
        if(!policy.before.empty()){
            // Check even items omitted from the delta because they already matched.
            const auto unchangedOrSatisfied=[&](const auto& item){
                const auto current=ops.state(item);
                if(policySatisfied(current,policyDisables(item,policy.saving,policy.retainB850mFallbacks)))return true;
                const auto previous=policy.before.find(item);
                return previous!=policy.before.end()&&current==previous->second;
            };
            const auto& groups=policySensorGroups(b850m);
            if(!std::all_of(groups.begin(),groups.end(),unchangedOrSatisfied)||
                (!policy.saving&&!checkSensorPolicyChildren(ops,groups,b850m,unchangedOrSatisfied))||
                (policy.retainB850mFallbacks&&!checkB850mFallbackPreferences(unchangedOrSatisfied)))return conflict();
            for(auto it=policy.before.cbegin();it!=policy.before.cend();++it){
                const auto& [group,previous]=*it;
                // A producer or another receipt owner can appear after the
                // batch preflight. Check both before the final preference read
                // so a concurrent edit during either check is still visible.
                ops.stopped();
                require(ops.read(sensorPolicyKey)==prepared,"Sensor saving receipt changed before mutation");
                const auto current=ops.state(group);
                const bool disable=policyDisables(group,policy.saving,policy.retainB850mFallbacks);
                if(policySatisfied(current,disable))continue;
                const SensorState target{true,disable?0u:1u};
                if(current!=previous)return conflict();
                ops.set(group,target);
                touched.push_back(it);
                require(ops.state(group)==target,"Sensor Enabled verification failed");
            }
        }
        // Verify the whole scope, including newly configured children for off.
        if(observeSensorSaving(ops,b850m,policy.saving,policy.retainB850mFallbacks)!=policy.saving)return conflict();
    }catch(const Error& e){
        if(e.code==15||touched.empty())throw;
        return undoTouched();
    }catch(...){
        if(touched.empty())throw;
        return undoTouched();
    }
    // Do not compensate an ambiguous final receipt write: all preferences
    // already matched, and the committed record may have reached disk.
    ops.stopped();
    policy.pending=false;policy.applying=false;
    ops.write(sensorPolicyKey,encodeSensorPolicy(policy,ops.destination),prepared);
    return policy.saving?"budget-on":"budget-off";
}
}
