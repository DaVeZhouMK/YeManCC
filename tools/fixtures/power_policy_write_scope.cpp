#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <powrprof.h>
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
static HRESULT fakeGuid(const wchar_t*,GUID*) { return S_OK; }
static LSTATUS fakeOpen(HKEY,LPCWSTR,DWORD,REGSAM,PHKEY result) {
    *result=reinterpret_cast<HKEY>(1); ++openKeys; return ERROR_SUCCESS;
}
static LSTATUS fakeCreate(HKEY,LPCWSTR,DWORD,LPWSTR,DWORD,REGSAM,LPSECURITY_ATTRIBUTES,PHKEY result,LPDWORD) {
    *result=reinterpret_cast<HKEY>(1); ++openKeys; return ERROR_SUCCESS;
}
static LSTATUS fakeClose(HKEY) { --openKeys; return ERROR_SUCCESS; }
static LSTATUS fakeEnum(HKEY,DWORD index,LPWSTR name,LPDWORD length,LPDWORD,LPWSTR,LPDWORD,PFILETIME) {
    if(!enumerateUnlock||index!=0) return ERROR_NO_MORE_ITEMS;
    name[0]=L'x'; name[1]=0; *length=1; return ERROR_SUCCESS;
}
static LSTATUS fakeQuery(HKEY,LPCWSTR,LPDWORD,LPDWORD type,LPBYTE data,LPDWORD) {
    if(revokeDuringUnlock) { revokeDuringUnlock=false; ++power.suspendSerial; }
    *type=REG_DWORD; const DWORD hidden=POWER_ATTRIBUTE_HIDE;
    std::memcpy(data,&hidden,sizeof(hidden)); return ERROR_SUCCESS;
}
template<class... A> static DWORD fakeWrite(A...) {
    ++writes;
    if(changeAfterWrite) { changeAfterWrite=false; ++power.observedNotificationSequence; }
    return ERROR_SUCCESS;
}
template<class... A> static DWORD fakeIndex(A... args) {
    if(changeBeforeFallback) { changeBeforeFallback=false; ++power.generation; }
    if(failPolicy) return ERROR_ACCESS_DENIED;
    return fakeWrite(args...);
}
template<class... A> static DWORD fakeReadAttributes(A...) { return 0; }

static DWORD fakeReadIndex(bool dc, DWORD* value) {
    const int read = ++(dc ? dcReads : acReads);
    if(read==revokeRead) ++power.publicationRevision;
    if(read==deniedRead) return ERROR_ACCESS_DENIED;
    *value=static_cast<DWORD>(read==badRead ? 99 : read);
    return ERROR_SUCCESS;
}
static DWORD fakeReadAc(HKEY,const GUID*,const GUID*,const GUID*,DWORD* value) { return fakeReadIndex(false,value); }
static DWORD fakeReadDc(HKEY,const GUID*,const GUID*,const GUID*,DWORD* value) { return fakeReadIndex(true,value); }

#define CLSIDFromString fakeGuid
#define RegOpenKeyExW fakeOpen
#define RegCreateKeyExW fakeCreate
#define RegCloseKey fakeClose
#define RegEnumKeyExW fakeEnum
#define RegQueryValueExW fakeQuery
#define RegSetValueExW fakeWrite
#define PowerReadSettingAttributes fakeReadAttributes
#define PowerWriteSettingAttributes fakeWrite
#define PowerWriteACValueIndex fakeIndex
#define PowerWriteDCValueIndex fakeIndex
#define PowerReadACValueIndex fakeReadAc
#define PowerReadDCValueIndex fakeReadDc
static int schemeReads, foreignSchemeAt, failSchemeAt, republishSchemeAt, allocatedSchemes;
static DWORD fakeActiveScheme(HKEY,GUID** result) {
    const int call=++schemeReads;
    if(call==republishSchemeAt) ++power.publicationRevision;
    if(call==failSchemeAt) return ERROR_ACCESS_DENIED;
    *result=new GUID{};
    ++allocatedSchemes;
    if(call==foreignSchemeAt) (*result)->Data1=1;
    return ERROR_SUCCESS;
}
static HLOCAL fakeLocalFree(HLOCAL value) {
    delete static_cast<GUID*>(value);
    --allocatedSchemes;
    return nullptr;
}
#define PowerSetActiveScheme fakeWrite
#define PowerGetActiveScheme fakeActiveScheme
#define LocalFree fakeLocalFree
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
    return failures?1:0;
}
