#pragma once
// Native-only CPU policy diagnostics. No power or registry setters, subscriptions,
// new workers, or hardware leases. Included after the existing TDP writer.
#include <array>
#include <atomic>
#include <memory>
#include <mutex>

namespace ymcc::cpuobs {
using Stamp = ymcc::sleeppower::SharedPowerV1;
inline constexpr GUID processors{0x54533251,0x82be,0x4824,{0x96,0xc1,0x47,0xb6,0x0b,0x74,0x0d,0x00}};
struct Field { const char* name; GUID guid; };
inline constexpr Field fields[]{
    {"maxMHz0",{0x75b0ae3f,0xbce0,0x45a7,{0x8c,0x89,0xc9,0x61,0x1c,0x25,0xe1,0x00}}},
    {"maxMHz1",{0x75b0ae3f,0xbce0,0x45a7,{0x8c,0x89,0xc9,0x61,0x1c,0x25,0xe1,0x01}}},
    {"maxMHz2",{0x75b0ae3f,0xbce0,0x45a7,{0x8c,0x89,0xc9,0x61,0x1c,0x25,0xe1,0x02}}},
    {"epp0",{0x36687f9e,0xe3a5,0x4dbf,{0xb1,0xdc,0x15,0xeb,0x38,0x1c,0x68,0x63}}},
    {"epp1",{0x36687f9e,0xe3a5,0x4dbf,{0xb1,0xdc,0x15,0xeb,0x38,0x1c,0x68,0x64}}},
    {"epp2",{0x36687f9e,0xe3a5,0x4dbf,{0xb1,0xdc,0x15,0xeb,0x38,0x1c,0x68,0x65}}},
    {"minState0",{0x893dee8e,0x2bef,0x41e0,{0x89,0xc6,0xb5,0x5d,0x09,0x29,0x96,0x4c}}},
    {"minState1",{0x893dee8e,0x2bef,0x41e0,{0x89,0xc6,0xb5,0x5d,0x09,0x29,0x96,0x4d}}},
    {"minState2",{0x893dee8e,0x2bef,0x41e0,{0x89,0xc6,0xb5,0x5d,0x09,0x29,0x96,0x4e}}},
    {"maxState",{0xbc5038f7,0x23e0,0x4960,{0x96,0xda,0x33,0xab,0xaf,0x59,0x35,0xec}}},
    {"boost",{0xbe337238,0x0d82,0x4146,{0xa9,0x60,0x4f,0x37,0x49,0xd4,0x70,0xc7}}},
    {"throttle",{0x3b04d4fd,0x1cc7,0x4f23,{0xab,0x1c,0xd1,0x33,0x78,0x19,0xc4,0xbb}}},
    {"heterogeneousPolicy",{0x7f2f5cfa,0xf10c,0x4823,{0xb5,0xe1,0xe9,0x3a,0xe8,0x5f,0x46,0xb5}}},
    {"longThreads",{0x93b8b6dc,0x0698,0x4d1c,{0x9e,0xe4,0x06,0x44,0xe9,0x00,0xc8,0x5d}}},
    {"shortThreads",{0xbae08b81,0x2d5e,0x4688,{0xad,0x6a,0x13,0x24,0x33,0x56,0x65,0x4b}}},
};
// Preserve the exported scenario schema; stable CPU batches can also carry
// these six optional Power API settings. Never set the deprecated latencyHint.
inline constexpr Field autonomous{"autonomous",{0x8baa4a8a,0x14c6,0x4451,{0x8e,0x8b,0x14,0xbd,0xbd,0x19,0x75,0x37}}};
inline constexpr Field hintFields[]{
    {"hintPerf0",{0x619b7505,0x003b,0x4e82,{0xb7,0xa6,0x4d,0xd2,0x9c,0x30,0x09,0x71}}},
    {"hintPerf1",{0x619b7505,0x003b,0x4e82,{0xb7,0xa6,0x4d,0xd2,0x9c,0x30,0x09,0x72}}},
    {"hintPerf2",{0x619b7505,0x003b,0x4e82,{0xb7,0xa6,0x4d,0xd2,0x9c,0x30,0x09,0x73}}},
    {"hintEpp0",{0x4b70f900,0xcdd9,0x4e66,{0xaa,0x26,0xae,0x84,0x17,0xf9,0x81,0x73}}},
    {"hintEpp1",{0x4b70f900,0xcdd9,0x4e66,{0xaa,0x26,0xae,0x84,0x17,0xf9,0x81,0x74}}},
    {"hintEpp2",{0x4b70f900,0xcdd9,0x4e66,{0xaa,0x26,0xae,0x84,0x17,0xf9,0x81,0x75}}},
};
inline constexpr Field scenarioFields[]{
    autonomous,
    {"shortThreadThreshold",{0xd92998c2,0x6a48,0x49ca,{0x85,0xd4,0x8c,0xce,0xec,0x29,0x45,0x70}}},
    {"latencyHint",{0x0822df31,0x9c83,0x441c,{0xa0,0x79,0x0d,0xe4,0xcf,0x00,0x9c,0x7b}}},
    hintFields[0],hintFields[1],hintFields[2],hintFields[3],hintFields[4],hintFields[5],
};
inline bool enabled() noexcept { return g_domainLogEnabled[1].load(std::memory_order_acquire); }
inline std::atomic<uint64_t> serial{}, dropped{};
inline std::atomic<unsigned> outstanding{};
struct Slot {
    Slot() noexcept { ++outstanding; }
    ~Slot(){--outstanding;}
};
inline bool same(const Stamp& a,const Stamp& b) noexcept {
    return ymcc::sleeppower::samePowerRevocation(a,b) && a.publicationRevision==b.publicationRevision;
}
struct Batch {
    struct Item { const char* name; DWORD value; LONG api,finalCode,createCode; bool apiOnly=false; };
    std::array<Item,std::size(fields)+std::size(hintFields)> items{};
    json latency;
    void addHint(size_t index,DWORD target,LONG api,LONG result) noexcept {
        if(index>=std::size(hintFields) || count>=items.size())return;
        items[count++]={hintFields[index].name,target,api,result,0,true};
        ++total;
    }
    size_t count=0,total=0;
    bool dc=false,verifiedByCaller=false;
    uint64_t id=0,writeTick=0;
    Stamp stamp{};
    void add(const GUID& key,DWORD value,LONG api,LONG result,LONG createCode) noexcept {
        if(count>=items.size()) return;
        for(const auto& field:fields)if(IsEqualGUID(key,field.guid)){
            items[count++]={field.name,value,api,result,createCode};return;
        }
    }
    json base() const {
        return {{"cpuPolicyBatchId",id},{"requestedMode",dc?"dc":"ac"},{"writeTick",writeTick},
            {"generation",stamp.generation},{"suspendSerial",stamp.suspendSerial},
            {"notificationSequence",stamp.observedNotificationSequence},{"publication",stamp.publicationRevision}};
    }
};
// Four short-lived handoff slots. Only the batch ID travels in existing IPC.
// Never pair a later arbitrary activation using proximity or a matching PID.
inline std::mutex handoff;
inline std::array<std::shared_ptr<const Batch>,4> pending;
inline std::shared_ptr<Batch> begin(const GUID& scheme,const GUID& subgroup,bool dc,
        const PowerPolicyWriteScope& power,size_t count) noexcept {
    if(!enabled() || !power.captured() || !IsEqualGUID(scheme,YM_GUID_YEMAN_SCHEME) ||
       !IsEqualGUID(subgroup,processors) || !count || count>std::size(fields))return {};
    try {
        auto batch=std::make_shared<Batch>();
        batch->dc=dc;batch->stamp=*power.captured();batch->total=count;
        batch->id=++serial;batch->writeTick=GetTickCount64();
        return batch;
    }catch(...){++dropped;return {};}
}
template<class Job> inline void post(Job job) noexcept {
    try {
        auto slot=std::make_shared<Slot>();
        if(outstanding.load()>4){++dropped;return;}
        if(poolTrySubmitExisting([job=std::move(job),slot=std::move(slot)]{
            if(!enabled() || g_poolCancel.load()){++dropped;return;}
            try { job(); } catch(...) {++dropped;}
        }))return;
    }catch(...){}
    ++dropped;
}
inline void finish(std::shared_ptr<Batch> batch,json& receipt) noexcept {
    if(!batch || !enabled() || !batch->count)return;
    try {
        batch->verifiedByCaller=receipt.value("verified",false);
        {
            std::unique_lock lock(handoff,std::try_to_lock);
            if(lock) {
                pending[batch->id%pending.size()]=batch;
                receipt["cpuPolicyBatchId"]=batch->id;
            }else ++dropped;
        }
        post([batch]{
            auto row=batch->base();
            row["requestedEntries"]=batch->total;
            if(!batch->latency.is_null())row["latencyHints"]=batch->latency;
            row["coreBatchVerified"]=batch->verifiedByCaller;
            row["columns"]={"setting","requested","powerApiCode","registryFallbackAttempted","finalCode","fallbackCreateCode"};
            auto& writes=row["writes"]=json::array();
            for(size_t i=0;i<batch->count;++i){
                const auto& v=batch->items[i];
                const bool fallback=!v.apiOnly && v.api!=ERROR_SUCCESS;
                writes.push_back({v.name,v.value,v.api,fallback,v.finalCode,fallback?json(v.createCode):json(nullptr)});
            }
            appendTdpObservation("performance.cpu-write",std::move(row),true);
        });
    }catch(...){++dropped;}
}
inline std::string guidText(const GUID& guid){
    wchar_t text[40]{};
    const int size=StringFromGUID2(guid,text,40);
    std::string out;
    for(int i=0;i<size-1;++i)out.push_back(static_cast<char>(text[i]));
    return out;
}
struct Plan {
    GUID guid{};
    DWORD code=ERROR_INVALID_DATA;
    json record() const {
        return {{"code",code},{"guid",code?json(nullptr):json(guidText(guid))}};
    }
};
inline Plan activePlan(){
    GUID* raw=nullptr;
    Plan plan;
    plan.code=PowerGetActiveScheme(nullptr,&raw);
    const auto owner=std::unique_ptr<GUID,decltype(&LocalFree)>(raw,LocalFree);
    if(!plan.code && !raw)plan.code=ERROR_INVALID_DATA;
    if(!plan.code)plan.guid=*raw;
    return plan;
}
inline json mode(const char* api){
    using Query=DWORD(WINAPI*)(GUID*);
    const auto module=GetModuleHandleW(L"powrprof.dll");
    const auto fn=module?reinterpret_cast<Query>(GetProcAddress(module,api)):nullptr;
    Plan value; value.code=fn?fn(&value.guid):ERROR_PROC_NOT_FOUND;
    return value.record();
}
inline json dwordResult(LONG code,DWORD type,DWORD bytes,DWORD value){
    const bool valid=code==ERROR_SUCCESS && type==REG_DWORD && bytes==sizeof(DWORD);
    return {{"code",code},{"state",valid?"dword":code==ERROR_FILE_NOT_FOUND||code==ERROR_PATH_NOT_FOUND?"absent":
        code==ERROR_SUCCESS||code==ERROR_MORE_DATA?"wrong-type-or-size":"unreadable"},{"value",valid?json(value):json(nullptr)}};
}
inline json readDword(const wchar_t* path,const wchar_t* key){
    DWORD type=0,bytes=sizeof(DWORD),value=0;
    const auto code=RegGetValueW(HKEY_LOCAL_MACHINE,path,key,RRF_RT_ANY|RRF_NOEXPAND,&type,&value,&bytes);
    return dwordResult(code,type,bytes,value);
}
inline json scene(){
    SYSTEM_POWER_STATUS status{};
    const bool source=GetSystemPowerStatus(&status)!=FALSE;
    LASTINPUTINFO input{sizeof(LASTINPUTINFO)};
    const bool idle=GetLastInputInfo(&input)!=FALSE;
    DWORD foreground=0; const auto window=GetForegroundWindow();
    if(window)GetWindowThreadProcessId(window,&foreground);
    const auto self=GetCurrentProcess();
    PROCESS_POWER_THROTTLING_STATE state{PROCESS_POWER_THROTTLING_CURRENT_VERSION};
    const bool known=GetProcessInformation(self,ProcessPowerThrottling,&state,sizeof(state))!=FALSE;
    const auto code=known?ERROR_SUCCESS:GetLastError();
    const auto priority=GetPriorityClass(self);
    return {{"observedMode",!source||status.ACLineStatus>1?"unknown":status.ACLineStatus?"ac":"dc"},
        {"batterySaverFlag",source?json(status.SystemStatusFlag):json(nullptr)},
        {"foregroundPid",foreground?json(foreground):json(nullptr)},
        {"sessionInputAgeMs32",idle?json(static_cast<DWORD>(GetTickCount()-input.dwTime)):json(nullptr)},
        {"selfProcessOnly",{{"queryCode",code},{"controlMask",known?json(state.ControlMask):json(nullptr)},
            {"stateMask",known?json(state.StateMask):json(nullptr)},{"priorityClass",priority?json(priority):json(nullptr)}}},
        {"effectiveOverlay",mode("PowerGetEffectiveOverlayScheme")}};
}
template<class Current,size_t N=std::size(fields)>
inline json indices(const GUID& scheme,bool dc,Current current,const Field (&list)[N]=fields){
    json data=json::object();
    for(const auto& field:list){
        if(!current())break;
        DWORD value=0;
        const DWORD code=dc?PowerReadDCValueIndex(nullptr,&scheme,&processors,&field.guid,&value)
                           :PowerReadACValueIndex(nullptr,&scheme,&processors,&field.guid,&value);
        data[field.name]=code==ERROR_SUCCESS?json(value):json{{"error",code}};
    }
    return data;
}
inline void activated(const json& args,const GUID& scheme,const PowerPolicyWriteScope& power,DWORD rc) noexcept {
    if(!enabled() || !power.captured() || !IsEqualGUID(scheme,YM_GUID_YEMAN_SCHEME))return;
    try {
        const auto ref=args.find("cpuPolicyBatchId");
        if(ref==args.end() || !ref->is_number_unsigned())return;
        const auto id=ref->get<uint64_t>();
        std::shared_ptr<const Batch> batch;
        const auto tick=GetTickCount64();
        {
            std::unique_lock lock(handoff,std::try_to_lock);
            if(!lock){++dropped;return;}
            auto& slot=pending[id%pending.size()];
            if(!slot || slot->id!=id || tick-slot->writeTick>10000 || !same(slot->stamp,*power.captured())){
                ++dropped;return;
            }
            batch=std::move(slot);
        }
        post([batch,rc,tick]{
            auto row=batch->base();
            row["activationTick"]=tick;row["activationCode"]=rc;
            row["verificationScope"]="configured-indices-not-frequency-or-thread-QoS";
            const auto current=[&]{
                Stamp live;
                return enabled() && !g_poolCancel.load() && GetTickCount64()-tick<=2000 &&
                       captureSharedPowerLifecycle(live) && same(batch->stamp,live);
            };
            if(rc!=ERROR_SUCCESS)row["status"]="activation-failed";
            else if(!current())row["status"]="stale-or-expired";
            else {
                row["readTick"]=GetTickCount64();
                row["latestBatchBefore"]=serial.load();
                const auto before=activePlan();
                row["activeBefore"]=before.record();
                row["scene"]=scene();
                auto values=indices(YM_GUID_YEMAN_SCHEME,batch->dc,current);
                size_t expected=std::size(fields);
                if(!batch->latency.is_null()){
                    values.update(indices(YM_GUID_YEMAN_SCHEME,batch->dc,current,hintFields));
                    expected+=std::size(hintFields);
                }
                const auto after=activePlan();
                row["activeAfter"]=after.record();
                row["latestBatchAfter"]=serial.load();
                row["endTick"]=GetTickCount64();
                if(!current() || values.size()!=expected)row["status"]="stale-or-expired";
                else {
                    auto& conflicts=row["different"]=json::array();
                    auto& unknown=row["unreadable"]=json::array();
                    for(size_t i=0;i<batch->count;++i){
                        const auto& v=batch->items[i];
                        const auto& observed=values.at(v.name);
                        if(!observed.is_number_unsigned())unknown.push_back(v.name);
                        else if(observed!=v.value)conflicts.push_back(v.name);
                    }
                    row["indices"]=std::move(values);
                    row["status"]=before.code||after.code?"active-unknown":
                        !IsEqualGUID(before.guid,after.guid)?"active-changed":
                        !IsEqualGUID(before.guid,YM_GUID_YEMAN_SCHEME)?"different-active-plan":
                        row["latestBatchBefore"]!=batch->id || row["latestBatchAfter"]!=batch->id?"newer-batch-seen":
                        row["scene"]["observedMode"]=="unknown"?"supply-unknown":
                        row["scene"]["observedMode"]!=row["requestedMode"]?"supply-changed":"observed";
                }
            }
            appendTdpObservation("performance.cpu-readback",std::move(row),true);
        });
    }catch(...){++dropped;}
}
inline DWORD windowsBuild() noexcept {
    OSVERSIONINFOW version{sizeof(OSVERSIONINFOW)};
    using VersionFn=LONG(WINAPI*)(OSVERSIONINFOW*);
    const auto fn=reinterpret_cast<VersionFn>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"),"RtlGetVersion"));
    return fn && fn(&version)==0 ? version.dwBuildNumber : 0;
}
inline json exportContext(){
    json out={{"schemaVersion",1},{"pid",GetCurrentProcessId()},{"writerProcessCreation100ns",ymcc::sleepfactlog::writerCreation100nsJson()},
        {"outstanding",outstanding.load()},{"dropped",dropped.load()},{"scope","export-only-not-historical-or-thread-QoS"}};
    if(!enabled()){out["status"]="detail-off";return out;}
    out["tick"]=GetTickCount64();
    constexpr auto path=L"SYSTEM\\CurrentControlSet\\Control\\Power";
    out["IdleProcessorsRequireQosManagement"]=readDword(path,L"IdleProcessorsRequireQosManagement");
    out["DisableUserPresenceQos"]=readDword(L"SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling",L"DisableUserPresenceQos");
    out["PowerThrottlingOff"]=readDword(L"SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling",L"PowerThrottlingOff");
    out["UBR"]=readDword(L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",L"UBR");
    const auto build=windowsBuild();
    out["windowsBuild"]=build?json(build):json(nullptr);
    out["userConfiguredAC"]=mode("PowerGetUserConfiguredACPowerMode");
    out["userConfiguredDC"]=mode("PowerGetUserConfiguredDCPowerMode");
    out["scene"]=scene();
    const auto before=activePlan();
    out["activeBefore"]=before.record();
    Stamp start;
    if(!before.code && captureSharedPowerLifecycle(start) && ymcc::sleeppower::powerAdmitted(start)){
        const auto current=[&]{Stamp live;return enabled() && captureSharedPowerLifecycle(live) && same(start,live);};
        auto ac=indices(before.guid,false,current),dc=indices(before.guid,true,current);
        auto scenarioAC=indices(before.guid,false,current,scenarioFields),scenarioDC=indices(before.guid,true,current,scenarioFields);
        const auto after=activePlan();
        out["activeAfter"]=after.record();
        if(current() && !after.code && IsEqualGUID(before.guid,after.guid) &&
           ac.size()==std::size(fields) && dc.size()==std::size(fields)){
            out["activeAC"]=std::move(ac);out["activeDC"]=std::move(dc);
            out["scenarioAC"]=std::move(scenarioAC);out["scenarioDC"]=std::move(scenarioDC);
            out["generation"]=start.generation;out["publication"]=start.publicationRevision;
            out["status"]="observed";
        }else out["status"]="active-or-power-uncertain";
    }else out["status"]="active-or-power-unavailable";
    out["endTick"]=GetTickCount64();
    return out;
}
} // namespace ymcc::cpuobs
