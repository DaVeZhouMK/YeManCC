#include <windows.h>
#include <atomic>
#include <charconv>
#include <iostream>
#include <map>
#include <stdexcept>
#include <vector>
#include "gyro_telemetry_empty_delivery.h"
using ymcc::gyro_telemetry::Record;
using ymcc::gyro_telemetry::json;
using namespace ymcc::sleeppower;
static SharedPowerV1 live;
static int __cdecl readPower(SharedPowerV1* out, std::uint32_t n){if(n!=sizeof(live))return 0;*out=live;return 1;}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& s){return powerCurrent(readPower,s);}
struct UiCostIpcScope { explicit UiCostIpcScope(const char*){} };
static std::vector<std::pair<int,std::wstring>> delivered;
static bool revokeOnMainPost=false,revokeAfterEncoding=false,metadataOnlyOnMainPost=false;
struct View {
    int id=0;
    void* Get() const{return reinterpret_cast<void*>(1);}
    explicit operator bool() const{return true;}
    HRESULT PostWebMessageAsJson(const wchar_t* wire){
        delivered.emplace_back(id,wire);
        if(id==0&&revokeOnMainPost)++live.observedNotificationSequence;
        if(id==0&&metadataOnlyOnMainPost)++live.publicationRevision;
        return S_OK;
    }
};
// Match the optional main-window callback type without creating a COM window.
using ICoreWebView2 = View;
template<class T> using ComPtr = T*;
static View g_view;
struct Child {View* view;};
static std::map<int,Child*> g_children;
static View* ipc_view_for_child(int id){
    if(!id)return &g_view;
    const auto found=g_children.find(id);
    return found==g_children.end()||!found->second?nullptr:found->second->view;
}
static int WINAPI fixtureConvert(UINT cp,DWORD flags,LPCCH src,int len,LPWSTR out,int capacity){
    const int result=::MultiByteToWideChar(cp,flags,src,len,out,capacity);
    if(out&&revokeAfterEncoding)++live.observedNotificationSequence;
    return result;
}
#define MultiByteToWideChar fixtureConvert
#include "actual-broadcaster.inc"
#undef MultiByteToWideChar
static std::atomic<bool> g_gyroTelemetryUnobserved{false},g_emptyTelemetryHiddenHint{false};
static std::atomic<unsigned> g_c17aOwnedEvents{0},g_c17aParityChecks{0},g_c17aParityFailures{0};
static std::atomic<std::uint64_t> g_webviewGeneration{1};
static std::uint64_t g_webviewRenderReadyNavigationId=1,g_gyroTelemetryDeliveryEpoch=1;
static bool g_webviewReady=true, diagnostic=false, revokeDuringDiagnostic=false;
static HWND g_hwnd=nullptr;
static unsigned gateCalls=0;
static bool tickCostEnabled(){if(++gateCalls==3&&revokeDuringDiagnostic)++live.observedNotificationSequence;return diagnostic;}
static void appendNativeLifecycleLog(const char*,const json&){}
static bool g_gamepadStatusOnlyV1=false;
static std::uint64_t g_gamepadStatusOnlyGeneration=1;
static std::atomic<unsigned> g_c17aHostStatusPosts{0};
static bool fakeIconic=true;
static bool fixtureIconic(HWND){return fakeIconic;}
#define IsIconic fixtureIconic
#include "actual-emitter.inc"
#undef IsIconic
static void check(bool ok,const char* what){if(!ok)throw std::runtime_error(what);std::cout<<"PASS "<<what<<'\n';}
int main(){try{
    live.generation=4;live.suspendSerial=2;live.observedNotificationSequence=8;live.publicationRevision=30;live.flags=kKnown|kHardwareAllowed;
    Record before;before.sourcePower=live;before.sequence=1;
    const auto expected=json{{"data",before.tree()},{"event","gyro.telemetry"}};
    check(expected["data"]["inputReceiptPowerScope"]==json::array({4,2,8})&&expected.dump()==before.envelope(),"scoped typed envelope equals full JSON tree bytes");
    ipc_emit_owned_gyro_record(before);check(delivered.size()==1,"current BUS receipt reaches existing broadcast");
    ++live.observedNotificationSequence;ipc_emit_owned_gyro_record(before);check(delivered.size()==1,"late same-generation native frame denied");
    ipc_emit_owned_gyro_record(Record{});check(delivered.size()==1,"missing source observation denied");
    before.sourcePower=live;++live.publicationRevision;ipc_emit_owned_gyro_record(before);
    check(delivered.size()==2,"fresh scope and later diagnostic revision allowed");
    diagnostic=true;gateCalls=0;revokeDuringDiagnostic=true;ipc_emit_owned_gyro_record(before);
    check(delivered.size()==2&&g_c17aParityChecks==1&&g_c17aParityFailures==0,"revocation during diagnostic serialization precedes send");
    diagnostic=false;revokeDuringDiagnostic=false;
    using namespace ymcc::gyro_telemetry;
    EmptyDelivery cache;const EmptyDeliveryContext hidden{1,1,1,true,true,false,false};
    before.hostFrame={{"hostSubmission","publication-suppressed"},{"publicationReason","virtual-target-disabled"},{"hostActive",false},{"firstFrame",false}};
    auto same=before;cache.posted(std::move(before),hidden,true,cache.begin());
    check(!cache.shouldPost(same,hidden),"same-scope quiet frame retains coalescing");
    same.sourcePower=live;check(cache.shouldPost(same,hidden),"first quiet frame of new scope cannot coalesce against retired receipt");
    View first{1},second{2};Child a{&first},b{&second};g_children={{1,&a},{2,&b}};
    delivered.clear();metadataOnlyOnMainPost=true;ipc_emit_owned_gyro_record(same);metadataOnlyOnMainPost=false;
    check(delivered.size()==3&&delivered[0].first==0&&delivered[1].first==1&&delivered[2].first==2&&
          delivered[0].second==delivered[1].second&&delivered[0].second==delivered[2].second,"current metadata-only update preserves ordered identical fanout");
    delivered.clear();revokeAfterEncoding=true;ipc_emit_owned_gyro_record(same);revokeAfterEncoding=false;
    check(delivered.empty(),"revoked after conversion must neither post main nor post children");
    same.sourcePower=live;delivered.clear();revokeOnMainPost=true;ipc_emit_owned_gyro_record(same);revokeOnMainPost=false;
    check(delivered.size()==1&&delivered[0].first==0,"main post revocation forbids later child posts");
    delivered.clear();revokeOnMainPost=true;ipc_broadcast_controller_snapshot_generated([]{return std::string("{}");});revokeOnMainPost=false;
    check(delivered.size()==3,"unscoped broadcaster caller remains unchanged");
    delivered.clear();
    Record slim;slim.sourcePower=live;
    slim.hostFrame={{"hostActive",true},{"firstFrame",true},{"diagnostic","do not send"}};
    diagnostic=true;
    g_children.clear();g_gyroTelemetryUnobserved=true;g_hwnd=reinterpret_cast<HWND>(1);
    const auto full=[&](){delivered.clear();ipc_emit_owned_gyro_record(slim);return delivered.size()==1&&
         json::parse(delivered.front().second)["event"]=="gyro.telemetry";};
    check(full(),"legacy page gets full data");
    g_gamepadStatusOnlyV1=true;
    for(int bits=0;bits<4;++bits){
        slim.hostFrame["hostActive"]=bool(bits&1);slim.hostFrame["firstFrame"]=bool(bits&2);
        delivered.clear();
        const auto checks=g_c17aParityChecks.load();
        ipc_emit_owned_gyro_record(slim);
        check(delivered.size()==1&&g_c17aParityChecks==checks+1&&g_c17aParityFailures==0,"one message and full parity");
        const auto value=json::parse(delivered[0].second);
        check(value["event"]=="input.hostFrameState"&&value["data"]["hostFrame"].size()==2&&
              value["data"]["inputReceiptPowerScope"]==slim.wirePowerScope()&&
              value["data"]["hostFrame"]["firstFrame"]==bool(bits&2)&&
              value["data"]["hostFrame"]["hostActive"]==bool(bits&1),"strict host flags, scope retained");
    }
    check(g_c17aHostStatusPosts==4,"counter requires a successful summary post");
    g_gamepadStatusOnlyGeneration=0;check(full(),"retired renderer generation uses full record");g_gamepadStatusOnlyGeneration=1;
    fakeIconic=false;check(full(),"restore immediately resumes full record");fakeIconic=true;
    g_gyroTelemetryUnobserved=false;check(full(),"gyro and mapping interest retain full wire");
    g_gyroTelemetryUnobserved=true;g_children={{1,&a}};
    delivered.clear();ipc_emit_owned_gyro_record(slim);
    check(delivered.size()==2&&json::parse(delivered[0].second)["event"]=="gyro.telemetry","child retains full wire");
    g_children.clear();
    delivered.clear();revokeAfterEncoding=true;ipc_emit_owned_gyro_record(slim);revokeAfterEncoding=false;
    check(delivered.empty(),"revoke while encoding summary blocks post");
    slim.sourcePower=live;
    diagnostic=false;delivered.clear();ipc_emit_owned_gyro_record(slim);
    check(delivered.empty(),"ordinary uninterested path unchanged");
    diagnostic=true;
}catch(const std::exception& e){std::cerr<<"FAIL "<<e.what()<<'\n';return 1;}}
