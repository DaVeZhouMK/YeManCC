#pragma once
// Stable YeMan CPU policy only. The caller holds the hardware lease and the
// original power publication. Never install a setting or use a registry fallback.
#include <algorithm>
#include <array>
#include <mutex>
#include <optional>
#include <string_view>

namespace ymcc::cpuhints {
using cpuobs::hintFields;
inline std::mutex transaction;

inline bool isHint(const GUID& id) noexcept {
    for(const auto& item:hintFields)if(IsEqualGUID(id,item.guid))return true;
    return false;
}

// Only the existing complete CPU packet can opt in. A fallback registry ACK
// on a primary setting is not proof of Power API support. Missing secondary
// classes (or throttling) keep the ordinary batch's optional-error semantics.
struct Intent {
    static constexpr std::string_view settings[]{
        "epp0","maxMHz0","minState0","boost",
        "epp1","epp2","maxMHz1","maxMHz2","minState1","minState2","throttle"
    };
    std::array<bool,std::size(settings)> seen{};
    DWORD epp=0;
    bool valid=true;
    void observe(const GUID& key,DWORD value,LONG api,LONG result) noexcept {
        for(const auto& field:cpuobs::fields){
            if(!IsEqualGUID(key,field.guid))continue;
            for(size_t i=0;i<seen.size();++i){
                if(settings[i]!=field.name)continue;
                if(seen[i])valid=false;
                seen[i]=true;
                if(i==0)epp=value;
                const bool optionalMissing=result==ERROR_FILE_NOT_FOUND || result==ERROR_NOT_SUPPORTED || result==ERROR_NOT_FOUND;
                if(i<4 ? api!=ERROR_SUCCESS : result!=ERROR_SUCCESS && !optionalMissing)valid=false;
                return;
            }
            break;
        }
        valid=false;
    }
    bool ready() const noexcept {
        return valid && epp<=100 && std::all_of(seen.begin(),seen.end(),[](bool v){return v;});
    }
};

// EPP runs in the opposite direction to the UI. Interpolate the response
// curve without changing the steady EPP, frequency, boost or minimum state.
inline constexpr DWORD responseEpp(DWORD intensity) noexcept {
    constexpr DWORD anchors[]{100,80,55,30,5,0};
    if(intensity>=100)return 0;
    const auto step=intensity/20, remainder=intensity%20;
    return (anchors[step]*(20-remainder)+anchors[step+1]*remainder+10)/20;
}

inline DWORD read(bool dc,const GUID& key,DWORD& value) {
    return dc ? PowerReadDCValueIndex(nullptr,&YM_GUID_YEMAN_SCHEME,&cpuobs::processors,&key,&value)
              : PowerReadACValueIndex(nullptr,&YM_GUID_YEMAN_SCHEME,&cpuobs::processors,&key,&value);
}
inline void check(const PowerPolicyWriteScope& power) {
    power.check();
    if(!power.publicationCurrent())throw PowerWriteAdmissionRejected("latency policy publication expired");
}
inline bool current(const PowerPolicyWriteScope& power,const GUID& expected,bool dc,bool restoring) {
    check(power);
    SYSTEM_POWER_STATUS supply{};
    if(!restoring && (!GetSystemPowerStatus(&supply) || supply.ACLineStatus!=(dc?0:1)))return false;
    const auto active=cpuobs::activePlan();
    check(power);
    return active.code==ERROR_SUCCESS && IsEqualGUID(active.guid,expected);
}

// Private, fixed-size ownership metadata on the *existing* YeMan scheme.
// Scheme deletion also drops its baselines. Stage before PowerWrite, so a
// restart between the write and its receipt cannot ratchet a boosted index.
// Recheck for drift before each write, including on Windows handoff. Windows
// does not provide a compare-and-swap operation on these power indices.
struct Slot {
    BYTE baseline=0, prior=0, target=0, phase=0; // empty / confirmed / pending
    bool valid() const noexcept {
        return phase<=2 && baseline<=100 && prior<=100 && target<=100 &&
               (phase!=1 || prior==target) && (phase || !(baseline||prior||target));
    }
    bool owns(DWORD v) const noexcept {
        return phase && (v==target || (phase==2 && v==prior));
    }
    bool operator==(const Slot&) const = default;
};
using Journal=std::array<Slot,std::size(hintFields)>;
static_assert(sizeof(Journal)==24);
inline bool load(HKEY key,const wchar_t* name,Journal& state) {
    DWORD type=0,size=sizeof(state);
    const auto rc=RegQueryValueExW(key,name,nullptr,&type,reinterpret_cast<BYTE*>(&state),&size);
    if(rc==ERROR_FILE_NOT_FOUND){state={};return true;}
    return rc==ERROR_SUCCESS && type==REG_BINARY && size==sizeof(state) &&
           std::all_of(state.begin(),state.end(),[](const Slot& s){return s.valid();});
}
inline bool store(HKEY key,const wchar_t* name,const Journal& previous,const Journal& next,
                  const PowerPolicyWriteScope& power,const GUID& expected,bool dc,bool restoring) {
    if(next==previous)return true;
    Journal observed{};
    if(!load(key,name,observed) || observed!=previous || !current(power,expected,dc,restoring))return false;
    if(next==Journal{})return RegDeleteValueW(key,name)==ERROR_SUCCESS;
    return RegSetValueExW(key,name,0,REG_BINARY,reinterpret_cast<const BYTE*>(&next),sizeof(next))==ERROR_SUCCESS;
}

inline const char* update(bool dc,std::optional<DWORD> intensity,const GUID& expected,
                          const PowerPolicyWriteScope& power,cpuobs::Batch* trace=nullptr) {
    std::lock_guard lock(transaction);
    const bool restoring=!intensity.has_value();
    if(!current(power,expected,dc,restoring))return "plan-or-supply-changed";
    constexpr auto path=LR"(SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes\1cb8b882-a900-4b9f-9bac-99d151e64441)";
    const auto name=dc?L"YMCC.LatencyHints.v1.DC":L"YMCC.LatencyHints.v1.AC";
    HKEY raw=nullptr;
    if(RegOpenKeyExW(HKEY_LOCAL_MACHINE,path,0,KEY_QUERY_VALUE|KEY_SET_VALUE,&raw)!=ERROR_SUCCESS)
        return "journal-unavailable";
    const std::unique_ptr<std::remove_pointer_t<HKEY>,decltype(&RegCloseKey)> key(raw,RegCloseKey);
    Journal before{};
    if(!load(raw,name,before))return "journal-invalid";
    if(restoring && before==Journal{})return "not-owned";

    const auto topology=detectCoreArchitecture();
    if(!topology.detected)return "topology-unknown";
    DWORD autonomous=0;
    const auto build=cpuobs::windowsBuild();
    const bool canEpp=build>=26100 && !read(dc,cpuobs::autonomous.guid,autonomous) && autonomous==1;
    const DWORD level=intensity.value_or(0);
    if(level>100)return "invalid-intensity";
    if(trace)trace->latency={{"intensity",level},{"eppTarget",responseEpp(level)},{"build",build},{"eppEligible",canEpp}};

    struct Change { bool apply=false; DWORD from=0, to=0; };
    std::array<Change,std::size(hintFields)> changes{};
    auto after=before;
    bool limited=false, conflict=false, supported=false, changed=false;
    for(size_t c=0;c<3;++c){
        if(c && std::find(topology.classes.begin(),topology.classes.end(),static_cast<int>(c))==topology.classes.end())continue;
        // Zero Perf means hints disabled, unlike zero EPP (most responsive).
        // Never implicitly opt such a class in, even through its EPP.
        for(const size_t i:{c,c+3}){
            const bool epp=i>=3;
            const auto& slot=before[i];
            if(restoring && !slot.phase)continue;
            const auto& field=hintFields[i];
            auto note=[&](const char* reason){
                if(trace)trace->latency[field.name]["status"]=reason;
            };
            if(epp && !canEpp){limited=true;note("epp-unavailable");continue;}
            DWORD live=0;
            const DWORD code=read(dc,field.guid,live);
            if(code!=ERROR_SUCCESS || live>100){
                limited=true;note("unreadable");
                if(trace)trace->latency[field.name]["readCode"]=code;
                if(!restoring)break;
                continue;
            }
            if(slot.phase && !slot.owns(live)){
                conflict=true;note("foreign-value");
                if(restoring)after[i]={};
                if(!restoring)break;
                continue;
            }
            const DWORD base=slot.phase?slot.baseline:live;
            if(!restoring && !epp && base==0){note("disabled");break;}
            const DWORD target=restoring ? base : epp ? (std::min)(base,responseEpp(level)) : (std::max)(base,level);
            supported=true;
            if(trace)trace->latency[field.name]={{"baseline",base},{"before",live},{"requested",target}};
            if(live==target){
                note("unchanged");
                if(slot.phase)after[i]=target==base ? Slot{} : Slot{slot.baseline,BYTE(live),BYTE(live),1};
                continue;
            }
            note("pending");
            changes[i]={true,live,target};
        }
    }
    // Stage one change at a time. An interruption must never claim a later
    // setting just because another tool happened to choose our future target.
    Journal staged=before;
    for(size_t i=0;i<changes.size();++i){
        const auto& change=changes[i];
        if(!change.apply)continue;
        const auto& field=hintFields[i];
        const auto base=before[i].phase?before[i].baseline:BYTE(change.from);
        after[i]={base,BYTE(change.from),BYTE(change.to),2};
        if(!store(raw,name,staged,after,power,expected,dc,restoring))return "journal-not-staged";
        staged=after;
        DWORD live=0;
        check(power);
        // An autonomous-mode or class disable between planning and dispatch
        // must not result in a new EPP override.
        const bool respond=i<3 || restoring ||
            (!read(dc,cpuobs::autonomous.guid,live) && live==1 &&
             !read(dc,hintFields[i-3].guid,live) && live>0 && live<=100);
        if(!respond || read(dc,field.guid,live)!=ERROR_SUCCESS || live!=change.from){
            conflict=true;
            after[i]=before[i];
            if(trace)trace->latency[field.name]["status"]="changed-before-write";
            continue;
        }
        if(!current(power,expected,dc,restoring))return "plan-or-supply-changed";
        const auto rc=dc ? PowerWriteDCValueIndex(nullptr,&YM_GUID_YEMAN_SCHEME,&cpuobs::processors,&field.guid,change.to)
                         : PowerWriteACValueIndex(nullptr,&YM_GUID_YEMAN_SCHEME,&cpuobs::processors,&field.guid,change.to);
        check(power);
        DWORD observed=0;
        const auto readCode=read(dc,field.guid,observed);
        check(power);
        const bool matches=readCode==ERROR_SUCCESS && observed==change.to;
        const auto result=rc ? rc : readCode ? readCode : matches ? ERROR_SUCCESS : ERROR_INVALID_DATA;
        if(trace){
            trace->addHint(i,change.to,rc,result);
            auto& item=trace->latency[field.name];
            item["status"]=result?"unconfirmed":"verified-index";
            item["readbackCode"]=readCode;
            if(!readCode)item["readback"]=observed;
        }
        if(!result){
            changed=true;
            after[i]=change.to==staged[i].baseline ? Slot{} : Slot{staged[i].baseline,BYTE(change.to),BYTE(change.to),1};
        }else{
            limited=true;
            // Keep the pending marker if the write succeeded but readback was lost.
            if(rc || !readCode)after[i]=before[i];
        }
    }
    if(!store(raw,name,staged,after,power,expected,dc,restoring))return "journal-unconfirmed";
    if(!current(power,expected,dc,restoring))return "plan-or-supply-changed";
    if(conflict)return "external-change";
    if(!supported)return limited?"unsupported":"disabled";
    if(limited)return "partial";
    return changed?"verified-index":"unchanged";
}

// Optional Windows settings cannot reject the existing CPU batch. Power
// cancellation is different: never finish or retry a revoked publication.
inline const char* tryUpdate(bool dc,std::optional<DWORD> intensity,const GUID& expected,
                             const PowerPolicyWriteScope& power,cpuobs::Batch* trace=nullptr) {
    try {return update(dc,intensity,expected,power,trace);}
    catch(const PowerWriteAdmissionRejected&){throw;}
    catch(...){return "unavailable";}
}
} // namespace ymcc::cpuhints
