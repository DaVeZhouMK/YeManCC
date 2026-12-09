#include "../deps/json/json.hpp"
#include "../native/sleep_power_state.h"
#include <atomic>
#include <cwchar>
#include <iostream>

using json=nlohmann::json;
using DWORD=unsigned long;
using ULONGLONG=unsigned long long;
using HANDLE=void*;
using namespace ymcc::sleeppower;
constexpr DWORD WAIT_OBJECT_0=0,WAIT_TIMEOUT=258,ERROR_SUCCESS=0,ERROR_CANCELLED=1223,ERROR_INVALID_PARAMETER=87;
constexpr DWORD PROCESS_QUERY_LIMITED_INFORMATION=0x1000,PROCESS_TERMINATE=1,SYNCHRONIZE=0x100000;
constexpr int FALSE=0;
static SharedPowerV1 latest;
static std::atomic<bool> g_exitRequested=false;
static int opens,terminations,stage,revokeEpoch,closes;
static int processToken,eventToken;
static void CloseHandle(HANDLE) {++closes;}
static DWORD GetCurrentProcessId(){return 9;}
static ULONGLONG nativeJsonProcessCreated(const json&){return 77;}
static ULONGLONG nativeProcessCreatedFromHandle(HANDLE){return 77;}
static DWORD WaitForSingleObject(HANDLE,DWORD){return WAIT_TIMEOUT;}
static DWORD WaitForMultipleObjects(DWORD,const HANDLE*,int,DWORD){
    if(stage==2)++latest.publicationRevision;
    if(stage==3)++revokeEpoch;
    return stage==4?WAIT_TIMEOUT:WAIT_OBJECT_0;
}
static bool QueryFullProcessImageNameW(HANDLE,DWORD,wchar_t* path,DWORD* count){path[0]=L'x';*count=1;return true;}
static std::wstring U2W(const std::string& path){return {path.begin(),path.end()};}
static HANDLE OpenProcess(DWORD,int,DWORD){++opens;return &processToken;}
static DWORD GetLastError(){return 0;}
static bool ProcessIdToSessionId(DWORD,DWORD* id){*id=1;return true;}
static bool TerminateProcess(HANDLE,DWORD){++terminations;return stage!=5;}
static int __cdecl readSharedSystemPower(SharedPowerV1* p,std::uint32_t){*p=latest;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& p){return capturePower(&readSharedSystemPower,p);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& p){return powerCurrent(&readSharedSystemPower,p);}
struct Cancellation{int observed=-1;HANDLE event()const{return observed>=0?&eventToken:nullptr;}bool cancelled()const{return observed!=revokeEpoch;}};
static Cancellation observeSharedPowerRevocation(const SharedPowerV1&){return {revokeEpoch};}
struct NativeGameSelectionReceipt {
    struct Target {struct Game{DWORD pid=10;ULONGLONG processCreated=77;std::wstring path=L"x";}game;
        unsigned long long identityGeneration=11;}target;
};
static bool nativeValveReadCachedSelection(NativeGameSelectionReceipt*){return true;}
static bool nativeValveWithCurrentSelection(const NativeGameSelectionReceipt&,auto fn){if(stage==1)++latest.publicationRevision;return fn();}
static void focusSingleResumedGame(const std::vector<DWORD>&,ULONGLONG,const SharedPowerV1&){}
#include "../native/game_process_control.h"

int main(){
    latest.generation=3;
    latest.suspendSerial=8;
    latest.observedNotificationSequence=10;
    latest.flags=kKnown|kHardwareAllowed;
    const auto bound=[](unsigned long long revision){return json{{"pid",10},{"processCreated","77"},{"path","x"},
        {"identityGeneration",11ull},{"powerScope",json::array({3ull,8ull,10ull})},{"powerPublicationRevision",revision}};};
    unsigned passed=0;
    const auto check=[&](const char* name,json request,unsigned long long pub,int race,int expectedOpen,int expectedTerminate,bool ok){
        latest.publicationRevision=pub;opens=terminations=closes=0;stage=race;
        const GameProcessControl::ActionPower power(request);
        if(race==6)++revokeEpoch;
        const auto result=GameProcessControl::close(request,&power);
        const bool good=opens==expectedOpen&&terminations==expectedTerminate&&result.value("ok",false)==ok&&
            closes==opens&&result.value("attempted",false)==(expectedTerminate!=0)&&result.value("exited",false)==ok&&
            result.value("submitted",true)==(expectedTerminate!=0&&race!=5);
        std::cout<<(good?"PASS ":"FAIL ")<<name<<' '<<result.dump()<<'\n';
        passed+=good;
    };
    auto invalid=bound(20);invalid.erase("powerPublicationRevision");
    check("missing publication",invalid,20,0,0,0,false);
    invalid=bound(20);invalid["powerScope"][2]=9ull;
    check("wrong notification sequence",invalid,20,0,0,0,false);
    check("queued old IPC after same-scope readmission",bound(20),22,0,0,0,false);
    check("revoked before terminate",bound(22),22,1,1,0,false);
    check("submitted then retired",bound(22),22,2,1,1,false);
    check("fresh valid close",bound(23),23,0,1,1,true);
    check("sticky queued close does not rebind identical publication",bound(23),23,6,0,0,false);
    check("sticky revocation after submit retains submission",bound(23),23,3,1,1,false);
    check("timeout retains submission without exit",bound(23),23,4,1,1,false);
    check("OS rejected attempt is not a submission",bound(23),23,5,1,1,false);
    const auto wait=[&](const char* name,json request,int race,int expectedOpen,bool known){
        latest.publicationRevision=23;opens=terminations=closes=0;stage=race;
        const GameProcessControl::ActionPower power(request);
        if(race==6)++revokeEpoch;
        const auto result=GameProcessControl::waitExit(request,&power);
        const bool good=opens==expectedOpen&&terminations==0&&result.value("known",!known)==known&&
            result.value("exited",!known)==known&&closes==opens;
        std::cout<<(good?"PASS ":"FAIL ")<<name<<' '<<result.dump()<<'\n';
        passed+=good;
    };
    wait("old queued wait cannot open process",bound(22),0,0,false);
    invalid=bound(23);invalid.erase("powerScope");
    wait("unscoped wait is unknown",invalid,0,0,false);
    wait("retired wait suppresses a signaled process result",bound(23),2,1,false);
    wait("fresh wait confirms original process exit",bound(23),0,1,true);
    wait("sticky queued observation does not rebind identical publication",bound(23),6,0,false);
    wait("sticky in-flight revocation invalidates exit observation",bound(23),3,1,false);
    return passed==16?0:1;
}
