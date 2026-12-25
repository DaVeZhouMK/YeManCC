#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <powrprof.h>
#include <objbase.h>
#pragma comment(lib,"ole32.lib")
#include <atomic>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include "json.hpp"
#include "sleep_power_state.h"
#include "sleep_power_revocation.h"

using json = nlohmann::json;
using namespace ymcc::sleeppower;
static SharedPowerV1 power;
static std::atomic<unsigned int> g_hardwareWriteInFlight{0};
static std::unordered_map<std::string,std::function<json(const json&)>> handlers;
static int writes, openKeys, acReads, dcReads, badRead, deniedRead, revokeRead;
static bool changeAfterWrite, changeBeforeFallback, wrongAfterLease, failPolicy, enumerateUnlock, revokeDuringUnlock;
static int __cdecl readSharedSystemPower(SharedPowerV1* value, uint32_t) noexcept { *value=power; return 1; }
static void traceLog(const char*,...) {}
static auto currentPowerGeneration() { return power.generation; }
static bool hardwareWriteAllowed() {
    if (wrongAfterLease && g_hardwareWriteInFlight.load()!=0) {
        wrongAfterLease=false;
        ++power.suspendSerial;
    }
    return powerAdmitted(power);
}
#include "capture.inc"
static RevocationMirrors g_sharedPowerRevocations;
#include "observe.inc"
#include "lease.inc"

static void ipc_on(const char* command, std::function<json(const json&)> fn) { handlers[command]=std::move(fn); }
static std::wstring U2W(const std::string& s) { return std::wstring(s.begin(),s.end()); }
static std::atomic<bool> g_domainLogEnabled[2]{},g_poolCancel{};
static constexpr GUID YM_GUID_YEMAN_SCHEME{0x1cb8b882,0xa900,0x4b9f,{0x9b,0xac,0x99,0xd1,0x51,0xe6,0x44,0x41}};
namespace ymcc::sleepfactlog { static json writerCreation100nsJson(){return "123";} }
// In-memory Windows plan / power APIs. No OS setting or registry access.
struct Sim {
    bool enabled=false, dc=false, denyJournal=false, known=true, failBase=false, revokeAfterWrite=false;
    DWORD build=26100, autonomous=1;
    int denied=-1, failed=-1, mismatch=-1, raced=-1, hintWrites=0, creates=0, journalWrites=0;
    GUID active=YM_GUID_YEMAN_SCHEME;
    std::vector<int> classes{0,1,2};
    DWORD values[2][6]={{99,50,50,100,100,100},{50,30,10,80,70,60}};
    int reads[2][6]{};
    std::vector<BYTE> journal[2];
} sim;
static auto detectCoreArchitecture() {
    struct Topology { bool detected; std::vector<int> classes; };
    return Topology{sim.known,sim.classes};
}
static LONG WINAPI fakeVersion(OSVERSIONINFOW* v) {v->dwBuildNumber=sim.build;return 0;}
static int hintIndex(const GUID* id);
static HRESULT fakeGuid(const wchar_t* text,GUID* result) {
    if(sim.enabled || g_domainLogEnabled[1] || (enumerateUnlock && std::wstring_view(text).size()==38))
        return CLSIDFromString(text,result);
    return S_OK;
}
static LSTATUS fakeOpen(HKEY,LPCWSTR path,DWORD,REGSAM,PHKEY result) {
    if(sim.enabled && !std::wstring_view(path).ends_with(L"1cb8b882-a900-4b9f-9bac-99d151e64441"))
        return ERROR_ACCESS_DENIED;
    *result=reinterpret_cast<HKEY>(1); ++openKeys; return ERROR_SUCCESS;
}
static LSTATUS fakeCreate(HKEY,LPCWSTR,DWORD,LPWSTR,DWORD,REGSAM,LPSECURITY_ATTRIBUTES,PHKEY result,LPDWORD) {
    if(sim.enabled)++sim.creates;
    *result=reinterpret_cast<HKEY>(1); ++openKeys; return ERROR_SUCCESS;
}
static LSTATUS fakeClose(HKEY) { --openKeys; return ERROR_SUCCESS; }
static LSTATUS fakeEnum(HKEY,DWORD index,LPWSTR name,LPDWORD length,LPDWORD,LPWSTR,LPDWORD,PFILETIME) {
    if(!enumerateUnlock||index>6) return ERROR_NO_MORE_ITEMS;
    if(index==0){name[0]=L'x'; name[1]=0; *length=1; return ERROR_SUCCESS;}
    static const wchar_t* hints[]{
        L"619b7505-003b-4e82-b7a6-4dd29c300971",L"619b7505-003b-4e82-b7a6-4dd29c300972",L"619b7505-003b-4e82-b7a6-4dd29c300973",
        L"4b70f900-cdd9-4e66-aa26-ae8417f98173",L"4b70f900-cdd9-4e66-aa26-ae8417f98174",L"4b70f900-cdd9-4e66-aa26-ae8417f98175"
    };
    wcscpy_s(name,*length,hints[index-1]);*length=36;return ERROR_SUCCESS;
}
static LSTATUS fakeQuery(HKEY,LPCWSTR name,LPDWORD,LPDWORD type,LPBYTE data,LPDWORD size) {
    if(sim.enabled && std::wstring_view(name).starts_with(L"YMCC.LatencyHints.")){
        auto& bytes=sim.journal[std::wstring_view(name).ends_with(L"DC")];
        if(bytes.empty())return ERROR_FILE_NOT_FOUND;
        if(bytes.size()>*size)return ERROR_MORE_DATA;
        std::memcpy(data,bytes.data(),bytes.size());*size=DWORD(bytes.size());*type=REG_BINARY;return 0;
    }
    if(revokeDuringUnlock) { revokeDuringUnlock=false; ++power.suspendSerial; }
    *type=REG_DWORD; const DWORD hidden=POWER_ATTRIBUTE_HIDE;
    std::memcpy(data,&hidden,sizeof(hidden)); return ERROR_SUCCESS;
}
template<class... A> static DWORD fakeWrite(A...) {
    ++writes;
    if(changeAfterWrite) { changeAfterWrite=false; ++power.observedNotificationSequence; }
    return ERROR_SUCCESS;
}
static LSTATUS fakeSet(HKEY,LPCWSTR name,DWORD,DWORD type,const BYTE* data,DWORD size){
    if(type!=REG_BINARY)return fakeWrite();
    if(!sim.enabled || sim.denyJournal || !std::wstring_view(name).starts_with(L"YMCC.LatencyHints."))return ERROR_ACCESS_DENIED;
    ++sim.journalWrites;
    sim.journal[std::wstring_view(name).ends_with(L"DC")].assign(data,data+size);return ERROR_SUCCESS;
}
static LSTATUS fakeDelete(HKEY,LPCWSTR name){
    if(!sim.enabled || sim.denyJournal)return ERROR_ACCESS_DENIED;
    ++sim.journalWrites;sim.journal[std::wstring_view(name).ends_with(L"DC")].clear();return ERROR_SUCCESS;
}
static DWORD fakeIndex(bool dc,HKEY,const GUID* scheme,const GUID*,const GUID* id,DWORD value) {
    if(sim.enabled){
        const int i=hintIndex(id);
        if(i>=0){
            if(!IsEqualGUID(*scheme,YM_GUID_YEMAN_SCHEME))throw std::runtime_error("foreign plan write");
            ++sim.hintWrites;
            if(i==sim.failed)return ERROR_ACCESS_DENIED;
            sim.values[dc][i]=i==sim.mismatch?99:value;
            if(sim.revokeAfterWrite)++power.publicationRevision;
            return fakeWrite();
        }
        if(sim.failBase)return ERROR_ACCESS_DENIED;
    }
    if(changeBeforeFallback) { changeBeforeFallback=false; ++power.generation; }
    if(failPolicy) return ERROR_ACCESS_DENIED;
    return fakeWrite();
}
template<class... A> static DWORD fakeReadAttributes(A...) { return 0; }

static DWORD fakeReadIndex(bool dc, DWORD* value) {
    const int read = ++(dc ? dcReads : acReads);
    if(read==revokeRead) ++power.publicationRevision;
    if(read==deniedRead) return ERROR_ACCESS_DENIED;
    *value=static_cast<DWORD>(read==badRead ? 99 : read);
    return ERROR_SUCCESS;
}
static DWORD readValue(bool dc,HKEY,const GUID*,const GUID*,const GUID* id,DWORD* value) {
    if(sim.enabled){
        if(id->Data1==0x8baa4a8a){*value=sim.autonomous;return 0;}
        const int i=hintIndex(id);
        if(i>=0){
            if(++sim.reads[dc][i]==2 && i==sim.raced)sim.values[dc][i]=42;
            if(i==sim.denied)return ERROR_FILE_NOT_FOUND;
            *value=sim.values[dc][i];return ERROR_SUCCESS;
        }
    }
    return fakeReadIndex(dc,value);
}
static DWORD fakeActivate(HKEY,const GUID* id){
    if(sim.enabled)sim.active=*id;
    return fakeWrite();
}

#define CLSIDFromString fakeGuid
#define RegOpenKeyExW fakeOpen
#define RegCreateKeyExW fakeCreate
#define RegCloseKey fakeClose
#define RegEnumKeyExW fakeEnum
#define RegQueryValueExW fakeQuery
#define RegSetValueExW fakeSet
#define RegDeleteValueW fakeDelete
#define PowerReadSettingAttributes fakeReadAttributes
#define PowerWriteSettingAttributes fakeWrite
#define PowerWriteACValueIndex(...) fakeIndex(false,__VA_ARGS__)
#define PowerWriteDCValueIndex(...) fakeIndex(true,__VA_ARGS__)
#define PowerReadACValueIndex(...) readValue(false,__VA_ARGS__)
#define PowerReadDCValueIndex(...) readValue(true,__VA_ARGS__)
static int schemeReads, foreignSchemeAt, failSchemeAt, republishSchemeAt, allocatedSchemes;
static DWORD fakeActiveScheme(HKEY,GUID** result) {
    const int call=++schemeReads;
    if(call==republishSchemeAt) ++power.publicationRevision;
    if(call==failSchemeAt) return ERROR_ACCESS_DENIED;
    *result=new GUID(sim.enabled?sim.active:g_domainLogEnabled[1]?YM_GUID_YEMAN_SCHEME:GUID{});
    ++allocatedSchemes;
    if(call==foreignSchemeAt) (*result)->Data1=1;
    return ERROR_SUCCESS;
}
static HLOCAL fakeLocalFree(HLOCAL value) {
    delete static_cast<GUID*>(value);
    --allocatedSchemes;
    return nullptr;
}
#define PowerSetActiveScheme fakeActivate
#define PowerGetActiveScheme fakeActiveScheme
#define LocalFree fakeLocalFree
static bool rejectJob=false;
static std::vector<json> diagnostics;
static std::vector<std::function<void()>> queued;
static bool poolTrySubmitExisting(std::function<void()> fn) {
    if(rejectJob)return false;
    queued.push_back(std::move(fn));return true;
}
static void drain(){
    auto jobs=std::move(queued);queued.clear();
    for(auto& job:jobs)job();
}
static void appendTdpObservation(const char* event,json row,bool raw) {
    if(!raw)throw std::runtime_error("not detail");
    row["event"]=event;diagnostics.push_back(std::move(row));
}
static LONG fakeGetValue(HKEY,LPCWSTR path,LPCWSTR key,DWORD,DWORD* type,void* data,DWORD* size){
    if(std::wstring_view(key)==L"DisableUserPresenceQos" && std::wstring_view(path).ends_with(L"PowerThrottling")){
        *type=REG_DWORD; *size=4; *static_cast<DWORD*>(data)=0;return 0;
    }
    return ERROR_FILE_NOT_FOUND;
}
#define RegGetValueW fakeGetValue
#define GetProcAddress(module,name) (sim.enabled && std::string_view(name)=="RtlGetVersion"?reinterpret_cast<FARPROC>(fakeVersion):nullptr)
#define GetForegroundWindow() static_cast<HWND>(nullptr)
#define GetWindowThreadProcessId(a,b) 0
#define GetLastInputInfo(a) FALSE
#define GetProcessInformation(a,b,c,d) FALSE
#define GetPriorityClass(a) 0
#define GetSystemPowerStatus(a) ((a)->ACLineStatus=(sim.dc?0:1),TRUE)
#include "cpu_policy_observation.h"
#include "cpu_latency_policy.h"
static int hintIndex(const GUID* id){
    for(int i=0;i<6;++i)if(IsEqualGUID(*id,ymcc::cpuobs::hintFields[i].guid))return i;
    return -1;
}
static void registerProductionHandlers() {
#include "registry.inc"
#include "active.inc"
}

static int failures;
static void run(const char* id,const char* endpoint,json args,int expectedWrites,bool denied,
    int expectedAcReads=0,int expectedDcReads=0,std::optional<bool> verified={},int readbackCode=0) {
    bool threw=false;
    json receipt;
    try { receipt=handlers.at(endpoint)(args); } catch(const std::runtime_error&) { threw=true; }
    const bool verifiedOk=verified ? (receipt.is_object() && receipt.value("verified", !*verified)==*verified &&
        receipt.value("ok", !*verified)==*verified && receipt.value("written",0)==3 &&
        (readbackCode ? receipt["failed"]==json::array({{{"setting","two"},{"code",readbackCode},{"stage","readback"}}})
                      : receipt["failed"].empty())) : !receipt.contains("verified");
    const bool ok=writes==expectedWrites&&threw==denied&&g_hardwareWriteInFlight==0&&openKeys==0&&
        acReads==expectedAcReads&&dcReads==expectedDcReads&&verifiedOk;
    std::cout<<id<<' '<<(ok?"PASS":"FAIL")<<' '<<writes<<' '<<g_hardwareWriteInFlight<<'\n';
    failures+=!ok;
    power={}; power.generation=4; power.suspendSerial=2; power.observedNotificationSequence=8;
    power.publicationRevision=20; power.flags=kKnown|kHardwareAllowed;
    writes=acReads=dcReads=badRead=deniedRead=revokeRead=0; changeAfterWrite=changeBeforeFallback=wrongAfterLease=failPolicy=enumerateUnlock=revokeDuringUnlock=false;
}
int main() {
    registerProductionHandlers();
    const char* registry="registry.writePowerBatch", *active="power.setActiveScheme";
    const char* scheme="1cb8b882-a900-4b9f-9bac-99d151e64441";
    const json stamp={4,2,8};
    json batch={{"scheme",scheme},{"subGroup","fixture"},{"valueName","ACSettingIndex"},
        {"entries",json::array({{{"setting","one"},{"value",1}},{{"setting","two"},{"value",2}}})},{"powerScope",stamp}};
    json activation={{"scheme",scheme},{"powerScope",stamp}};
    power.generation=5; power.suspendSerial=3; power.observedNotificationSequence=9; power.flags=kKnown|kHardwareAllowed;
    run("queued-registry-after-wake",registry,batch,0,true);
    ++power.generation;
    run("queued-activation-after-wake",active,activation,0,true);
    ++power.suspendSerial;
    run("same-generation-new-suspend",active,activation,0,true);
    ++power.observedNotificationSequence;
    run("same-suspend-new-notification",registry,batch,0,true);
    changeAfterWrite=true;
    run("revoke-between-entries",registry,batch,1,true);
    changeBeforeFallback=true; failPolicy=true;
    run("revoke-before-registry-fallback",registry,batch,0,true);
    wrongAfterLease=true;
    run("revoke-while-taking-lease",active,activation,0,true);
    auto invalid=activation; invalid["powerScope"]={4,-1,8};
    run("invalid-scope",active,invalid,0,true);
    power.flags|=kNotificationPending;
    run("pending-denied",registry,batch,0,true);
    ++power.publicationRevision;
    run("current-scope-registry",registry,batch,2,false);
    run("current-scope-activation",active,activation,1,false);
    failPolicy=true;
    run("current-scope-fallback",registry,batch,2,false);
    auto processor=batch; processor["subGroup"]="54533251-82be-4824-96c1-47b60b740d00";
    enumerateUnlock=revokeDuringUnlock=true;
    run("revoke-during-attribute-unlock",registry,processor,0,true);
    enumerateUnlock=true;
    // Enumerates one legacy hidden setting and all six hints. Only one legacy
    // attribute plus the two original entries may be written (not 6+1+2).
    run("current-scope-retries-unlock",registry,processor,3,false);
    auto verifiedBatch=batch;
    verifiedBatch["verifyPowerReadback"]=true;
    verifiedBatch["powerPublicationRevision"]=20ULL;
    verifiedBatch["entries"].push_back({{"setting","three"},{"value",3}});
    run("verified-core-ac",registry,verifiedBatch,3,false,3,0,true);
    verifiedBatch["valueName"]="DCSettingIndex";
    run("verified-core-dc",registry,verifiedBatch,3,false,0,3,true);
    badRead=2;
    run("rejected-core-dc-mismatch",registry,verifiedBatch,3,false,0,3,false,ERROR_INVALID_DATA);
    failPolicy=true; deniedRead=2;
    run("rejected-core-fallback-not-readable",registry,verifiedBatch,3,false,0,3,false,ERROR_ACCESS_DENIED);
    failPolicy=true;
    run("verified-core-fallback-readable",registry,verifiedBatch,3,false,0,3,true);
    revokeRead=3;
    run("revoked-during-final-core-readback",registry,verifiedBatch,3,true,0,3);
    activation.erase("powerScope"); batch.erase("powerScope");
    run("legacy-activation",active,activation,1,false);
    run("legacy-registry",registry,batch,2,false);
    activation["powerScope"]=stamp;
    activation["powerPublicationRevision"]=20ULL;
    activation["refreshCurrentOnly"]=true;
    auto refresh=[&](const char* id,int before,int after,int publication,int reads,int expectedWrites,DWORD code,bool denied=false) {
        schemeReads=0; foreignSchemeAt=before; failSchemeAt=after; republishSchemeAt=publication;
        json receipt; bool threw=false;
        try { receipt=handlers.at(active)(activation); } catch(const std::runtime_error&) { threw=true; }
        const bool receiptOk=denied ? receipt.is_null() : receipt.is_object()&&receipt["verified"]==(code==0)&&
            receipt["ok"]==(code==0)&&receipt["code"]==code;
        const bool ok=receiptOk&&threw==denied&&schemeReads==reads&&writes==expectedWrites&&
            g_hardwareWriteInFlight==0&&allocatedSchemes==0;
        std::cout<<id<<' '<<(ok?"PASS":"FAIL")<<' '<<writes<<' '<<g_hardwareWriteInFlight<<'\n';
        failures+=!ok;
        writes=0; power.publicationRevision=20;
    };
    refresh("refresh-same-active-plan",0,0,0,2,1,ERROR_SUCCESS);
    refresh("refresh-does-not-reselect-foreign-plan",1,0,0,1,0,ERROR_RETRY);
    refresh("refresh-detects-foreign-plan-after-activation",2,0,0,2,1,ERROR_RETRY);
    refresh("refresh-fails-closed-without-initial-read",0,1,0,1,0,ERROR_ACCESS_DENIED);
    refresh("refresh-fails-closed-without-final-read",0,2,0,2,1,ERROR_ACCESS_DENIED);
    refresh("refresh-publication-replaced-before-write",0,0,1,1,0,0,true);
    refresh("refresh-publication-replaced-during-final-read",0,0,2,2,1,0,true);
    activation.erase("powerPublicationRevision");
    refresh("refresh-requires-exact-publication",0,0,0,0,0,0,true);
    const auto evidenceCheck=[&](const char* name,bool ok) {
        ok=ok && g_hardwareWriteInFlight==0 && openKeys==0 && allocatedSchemes==0 && ymcc::cpuobs::outstanding==0;
        std::cout<<name<<' '<<(ok?"PASS":"FAIL")<<' '<<writes<<' '<<g_hardwareWriteInFlight<<'\n';
        failures+=!ok;
    };
    activation.erase("refreshCurrentOnly");
    activation["powerPublicationRevision"]=20ULL;
    processor["powerPublicationRevision"]=20ULL;
    processor["entries"]=json::array({{{"setting","75b0ae3f-bce0-45a7-8c89-c9611c25e100"},{"value",4000}}});
    schemeReads=foreignSchemeAt=failSchemeAt=republishSchemeAt=0;
    evidenceCheck("diagnostics-off-no-work",!handlers.at(registry)(processor).contains("cpuPolicyBatchId")&&queued.empty());
    writes=0;g_domainLogEnabled[1]=true;failPolicy=true;
    auto receipt=handlers.at(registry)(processor);
    activation["cpuPolicyBatchId"]=receipt.at("cpuPolicyBatchId");
    const auto scheduled=handlers.at(active)(activation);
    const bool async=acReads==0 && schemeReads==0 && queued.size()==2;
    deniedRead=2;drain();
    evidenceCheck("fallback-write-ack-is-not-policy-proof",async && writes==2 && receipt["ok"]==true && scheduled["ok"]==true &&
        diagnostics.size()==2 && diagnostics[0]["writes"][0]==json::array({"maxMHz0",4000,5,true,0,0}) &&
        diagnostics[1]["cpuPolicyBatchId"]==receipt.at("cpuPolicyBatchId") &&
        diagnostics[1]["indices"]["maxMHz0"]==1 && diagnostics[1]["indices"]["maxMHz1"]["error"]==5 &&
        diagnostics[1]["status"]=="observed" && diagnostics[1]["different"]==json::array({"maxMHz0"}) && acReads==15 && dcReads==0);
    failPolicy=false;deniedRead=0;
    handlers.at(active)(activation);
    evidenceCheck("activation-reference-single-use",queued.empty()&&writes==3);
    const auto trial=[&](bool revoke,bool foreign,bool off){
        writes=schemeReads=acReads=dcReads=0;diagnostics.clear();
        foreignSchemeAt=foreign?2:0;revokeRead=revoke?2:0;
        processor["valueName"]="DCSettingIndex";
        auto result=handlers.at(registry)(processor);
        activation["cpuPolicyBatchId"]=result.at("cpuPolicyBatchId");
        handlers.at(active)(activation);
        if(off)g_domainLogEnabled[1]=false;
        drain();
        g_domainLogEnabled[1]=true;power.publicationRevision=20;
        foreignSchemeAt=revokeRead=0;
    };
    trial(true,false,false);
    evidenceCheck("stale-publication-discards-partial-observation",dcReads==2&&acReads==0&&writes==2&&
        diagnostics.back()["status"]=="stale-or-expired"&&!diagnostics.back().contains("indices"));
    trial(false,false,false);
    evidenceCheck("different-supply-preserves-dc-with-warning",dcReads==15 && !acReads && diagnostics.back()["status"]=="supply-changed");
    trial(false,true,false);
    evidenceCheck("changed-active-plan-is-not-success",dcReads==15&&acReads==0&&writes==2&&diagnostics.back()["status"]=="active-changed");
    trial(false,false,true);
    evidenceCheck("closing-detail-before-worker-drops-data",diagnostics.empty()&&dcReads==0&&schemeReads==0&&writes==2);
    rejectJob=true;const auto drops=ymcc::cpuobs::dropped.load();
    trial(false,false,false);
    evidenceCheck("busy-pool-never-replays-or-fails-policy",diagnostics.empty()&&writes==2&&ymcc::cpuobs::dropped.load()==drops+2);
    const auto ex=ymcc::cpuobs::exportContext();
    evidenceCheck("export-both-sides-unknown-vs-zero",ex["status"]=="observed"&&ex["activeAC"].size()==15&&
        ex["activeDC"].size()==15&&ex["scenarioAC"].size()==9&&ex["scenarioDC"].size()==9&&
        ex["IdleProcessorsRequireQosManagement"]["state"]=="absent"&&ex["IdleProcessorsRequireQosManagement"]["value"].is_null()&&
        ex["DisableUserPresenceQos"]["state"]=="dword"&&ex["DisableUserPresenceQos"]["value"]==0&&
        ymcc::cpuobs::dwordResult(5,0,0,0)["state"]=="unreadable"&&
        ymcc::cpuobs::dwordResult(0,REG_BINARY,4,1)["state"]=="wrong-type-or-size");
    const auto fresh=[&]{
        drain();sim=Sim{};sim.enabled=true;diagnostics.clear();schemeReads=0;
        writes=acReads=dcReads=0;power.publicationRevision=20;rejectJob=false;g_domainLogEnabled[1]=false;
    };
    const auto stablePacket=[&](int level,bool dc=false){
        json request=processor;
        request["valueName"]=dc?"DCSettingIndex":"ACSettingIndex";
        request["cpuLatencyHints"]=true;
        request["entries"]=json::array();
        for(const int n:{3,4,5,10,0,1,2,11,6,7,8}){
            const int value=n<3?4000:n<6?100-level:n<9?80:2;
            request["entries"].push_back({{"setting",ymcc::cpuobs::guidText(ymcc::cpuobs::fields[n].guid)},{"value",value}});
        }
        return request;
    };
    auto submit=[&](int level,bool dc=false){return handlers.at(registry)(stablePacket(level,dc));};
    const auto release=[&]{
        auto arm=activation;
        arm.erase("cpuPolicyBatchId");arm["scheme"]="381b4222-f694-41f0-9685-ff5bb260df2e";
        return handlers.at(active)(arm);
    };
    fresh();bool curve=true;
    constexpr DWORD anchors[]{100,80,55,30,5,0};
    for(DWORD n=0;n<=100;++n){
        const DWORD e=ymcc::cpuhints::responseEpp(n);
        curve=curve && e<=100-n && (n%20 || e==anchors[n/20]) && (!n || e<=ymcc::cpuhints::responseEpp(n-1));
    }
    evidenceCheck("hint-epp-curve-all-101-levels",curve);
    auto first=submit(60);
    evidenceCheck("hints-on-without-detail-ordinary-receipt-unchanged",first["written"]==11 && first["ok"]==true &&
        first["latencyStatus"]=="verified-index" && !first.contains("cpuPolicyBatchId") && queued.empty() &&
        sim.values[0][0]==99 && sim.values[0][1]==60 && sim.values[0][2]==60 &&
        sim.values[0][3]==30 && sim.values[0][4]==30 && sim.values[0][5]==30 &&
        sim.hintWrites==5 && sim.journalWrites==6 && sim.journal[1].empty() && sim.values[1][3]==80);
    auto unchanged=submit(60);
    evidenceCheck("same-policy-no-hint-or-journal-rewrite",unchanged["latencyStatus"]=="unchanged" &&
        sim.journalWrites==6 && sim.hintWrites==5);
    auto floatPacket=stablePacket(40);floatPacket.erase("cpuLatencyHints");
    auto floated=handlers.at(registry)(floatPacket);
    evidenceCheck("float-does-not-move-response",!floated.contains("latencyStatus") && sim.hintWrites==5 && sim.journalWrites==6);
    auto lower=submit(20);
    evidenceCheck("recomputed-from-original-not-previous-boost",lower["latencyStatus"]=="verified-index" &&
        sim.values[0][1]==50 && sim.values[0][3]==80 && sim.values[0][0]==99);
    sim.dc=true;auto onBattery=submit(80,true);
    evidenceCheck("dc-independent",onBattery["latencyStatus"]=="verified-index" && sim.values[1][0]==80 &&
        sim.values[1][3]==5 && sim.values[0][3]==80 && sim.values[0][1]==50);
    sim.values[0][3]=16;
    auto handoff=release();
    evidenceCheck("handoff-only-owned-original-indices-no-windows-write",handoff["ok"]==true &&
        handoff["latencyRestoreAC"]=="external-change" && handoff["latencyRestoreDC"]=="verified-index" &&
        sim.values[0][3]==16 && sim.values[0][4]==100 && sim.values[1][0]==50 && sim.values[1][3]==80 &&
        sim.journal[0].empty() && sim.journal[1].empty());
    fresh();g_domainLogEnabled[1]=true;
    auto complete=submit(100);activation["cpuPolicyBatchId"]=complete.at("cpuPolicyBatchId");
    handlers.at(active)(activation);drain();
    evidenceCheck("all-six-optional-writes-and-activation-visible",complete["written"]==11 && sim.hintWrites==6 &&
        diagnostics.size()==2 && diagnostics[0]["requestedEntries"]==17 && diagnostics[0]["writes"].size()==17 &&
        diagnostics[0]["latencyHints"]["hintPerf0"]["baseline"]==99 &&
        diagnostics[1]["indices"].size()==21 && diagnostics[1]["indices"]["hintEpp2"]==0 &&
        diagnostics[1]["indices"]["hintPerf0"]==100 && diagnostics[1]["cpuPolicyBatchId"]==complete["cpuPolicyBatchId"]);
    fresh();sim.classes={0};sim.values[0][0]=0;
    auto disabled=submit(100);
    evidenceCheck("zero-perf-not-opted-in-no-phantom-class",disabled["latencyStatus"]=="disabled" &&
        sim.hintWrites==0 && sim.journalWrites==0 && !sim.reads[0][3] && !sim.reads[0][1]);
    fresh();sim.classes={0,1};sim.values[0][3]=0;sim.values[0][4]=6;
    auto strong=submit(60);
    evidenceCheck("zero-epp-is-performance-and-stronger-oem-preserved",strong["latencyStatus"]=="verified-index" &&
        sim.hintWrites==1 && sim.values[0][1]==60 && sim.values[0][3]==0 && sim.values[0][4]==6 && !sim.reads[0][2]);
    for(int n=0;n<2;++n){
        fresh();if(n)sim.autonomous=0;else sim.build=22631;
        auto limited=submit(100);
        evidenceCheck(n?"nonautonomous-perf-only":"pre-24h2-perf-only",limited["latencyStatus"]=="partial" &&
            sim.hintWrites==3 && !sim.reads[0][3] && sim.values[0][1]==100 && sim.values[0][3]==100);
    }
    fresh();sim.denied=0;sim.failed=4;sim.mismatch=5;g_domainLogEnabled[1]=true;
    auto partial=submit(60);drain();
    evidenceCheck("optional-unreadable-denied-and-mismatch-no-reg-fallback",partial["ok"]==true && partial["written"]==11 &&
        partial["latencyStatus"]=="partial" && !sim.creates && !sim.reads[0][3] && sim.hintWrites==4 &&
        diagnostics.at(0)["writes"][13]==json::array({"hintEpp1",30,5,false,5,nullptr}) &&
        diagnostics.at(0)["latencyHints"]["hintEpp2"]["readback"]==99);
    fresh();sim.raced=3;
    auto race=submit(60);
    evidenceCheck("external-change-before-hint-write",race["latencyStatus"]=="external-change" &&
        sim.values[0][3]==42 && sim.hintWrites==4);
    fresh();sim.denyJournal=true;
    evidenceCheck("no-persistent-original-no-enhancement",submit(60)["latencyStatus"]=="journal-not-staged" && !sim.hintWrites);
    fresh();sim.journal[0]={1,2,3};
    evidenceCheck("malformed-journal-not-repaired",submit(60)["latencyStatus"]=="journal-invalid" && !sim.hintWrites);
    fresh();sim.known=false;
    evidenceCheck("unknown-topology-no-hints",submit(100)["latencyStatus"]=="topology-unknown" && !sim.hintWrites);
    fresh();sim.dc=true;
    evidenceCheck("wrong-side-no-hints",submit(100)["latencyStatus"]=="plan-or-supply-changed" && !sim.hintWrites);
    fresh();sim.active.Data1=1;
    evidenceCheck("foreign-plan-no-hints",submit(100)["latencyStatus"]=="plan-or-supply-changed" && !sim.hintWrites);
    fresh();auto noBinding=stablePacket(100);noBinding.erase("powerPublicationRevision");
    auto noHints=handlers.at(registry)(noBinding);
    evidenceCheck("no-publication-no-hints",!noHints.contains("latencyStatus") && !sim.hintWrites);
    fresh();auto duplicate=stablePacket(100);duplicate["entries"][0]=duplicate["entries"][1];
    evidenceCheck("malformed-cpu-packet-no-hints",handlers.at(registry)(duplicate)["latencyStatus"]=="base-unconfirmed" && !sim.hintWrites);
    fresh();sim.failBase=true;
    evidenceCheck("base-api-failure-registry-ack-not-eligibility",submit(100)["latencyStatus"]=="base-unconfirmed" && !sim.hintWrites);
    fresh();auto raw=processor;
    raw["entries"][0]["setting"]=ymcc::cpuobs::guidText(ymcc::cpuobs::hintFields[0].guid);
    evidenceCheck("raw-hint-entry-cannot-use-legacy-writer",handlers.at(registry)(raw)["ok"]==false && !writes && !sim.creates);
    fresh();bool protectedWindows=true;
    for(const auto* foreign:{"381b4222-f694-41f0-9685-ff5bb260df2e","8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c",
                             "a1841308-3541-4fab-bc81-f71556f20b4a","SCHEME_CURRENT","c2c5fd9e-68b3-4460-a2ef-daa81d332e04"}){
        auto invalidPlan=stablePacket(80);
        invalidPlan["scheme"]=foreign;
        try{handlers.at(registry)(invalidPlan);protectedWindows=false;}catch(const std::runtime_error&){}
        auto plain=raw;
        plain["scheme"]=foreign;
        for(const auto& field:ymcc::cpuobs::hintFields){
            plain["entries"][0]["setting"]=ymcc::cpuobs::guidText(field.guid);
            protectedWindows=protectedWindows && handlers.at(registry)(plain)["ok"]==false;
        }
    }
    evidenceCheck("windows-oem-and-current-plan-never-targets",protectedWindows && !sim.hintWrites &&
        !sim.journalWrites && !sim.creates && !writes);
    fresh();sim.revokeAfterWrite=true;bool cancelled=false;
    try{submit(100);}catch(const PowerWriteAdmissionRejected&){cancelled=true;}
    evidenceCheck("revocation-after-first-hint-stops-all-later-writes",cancelled && sim.hintWrites==1 && sim.journalWrites==1);
    power.publicationRevision=21;sim.revokeAfterWrite=false;
    // Another tool chose 100 on a later, never dispatched class during sleep.
    sim.values[0][1]=100;
    auto resume=stablePacket(20);resume["powerPublicationRevision"]=21ULL;
    auto freshResult=handlers.at(registry)(resume);
    evidenceCheck("new-publication-can-recover-staged-baseline",freshResult["latencyStatus"]=="verified-index" && sim.values[0][0]==99);
    evidenceCheck("unsubmitted-later-hint-not-owned",sim.values[0][1]==100);
    fresh();auto enabledAC=submit(80);
    sim.values[0][3]=13;sim.values[0][1]=65;int previous=sim.hintWrites;
    auto edited=submit(20);
    evidenceCheck("reapply-skips-external-changes",enabledAC["ok"]==true && edited["latencyStatus"]=="external-change" &&
        sim.values[0][1]==65 && sim.values[0][3]==13 && sim.hintWrites>previous);
    auto returned=release();
    evidenceCheck("handoff-keeps-both-foreign-indices",returned["latencyRestoreAC"]=="external-change" &&
        sim.values[0][1]==65 && sim.values[0][3]==13 && sim.journal[0].empty());
    fresh();auto activePolicy=submit(100);
    sim.active.Data1=1;
    auto outside=submit(20);
    evidenceCheck("active-plan-loss-no-late-writes",activePolicy["ok"]==true && outside["latencyStatus"]=="plan-or-supply-changed" &&
        sim.hintWrites==6 && sim.values[0][0]==100 && sim.values[0][3]==0);
    fresh();sim.raced=0; // race to an unrelated value before the class perf write
    auto conflict=submit(100);
    evidenceCheck("foreign-performance-not-overwritten",conflict["latencyStatus"]=="external-change" && sim.values[0][0]==42);
    return failures?1:0;
}
