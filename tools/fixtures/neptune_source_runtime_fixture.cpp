// No OS device APIs. Native code between @@ markers comes from the pinned main.cpp.
#include <iostream>
#include <memory>
#include <vector>
#include <atomic>
#include <cstring>
#include <cwchar>
#include <utility>
#include "SteamDeckCapability.h"
#include "touch_haptic_dispatch.h"
#include "HcControllerFeedbackCapabilityCatalog.h"
using BYTE=std::uint8_t;
using DWORD=std::uint32_t;
using HANDLE=void*;
using ULONGLONG=std::uint64_t;
using DEVINST=unsigned;
using ULONG=unsigned;
using UINT=unsigned;
using PHIDP_PREPARSED_DATA=void*;
constexpr auto FALSE=0, CR_SUCCESS=0, HIDP_STATUS_SUCCESS=0, MAX_DEVICE_ID_LEN=200;
constexpr auto GENERIC_READ=1,GENERIC_WRITE=2,FILE_SHARE_READ=4,FILE_SHARE_WRITE=8,OPEN_EXISTING=3,FILE_ATTRIBUTE_NORMAL=0;
constexpr DWORD ERROR_SUCCESS=0,ERROR_INVALID_HANDLE=6,ERROR_DEVICE_NOT_CONNECTED=1167;
static int bad,first,second;
const auto INVALID_HANDLE_VALUE=&bad;
static unsigned checks;
static void check(bool ok,const char* name){
    if(!ok){std::cerr<<"FAIL: "<<name<<'\n';std::exit(1);}
    ++checks;
}
enum class YmccFamily { ValveSteamDeck, Other };
struct Machine {bool resolved;YmccFamily family;std::string manufacturer,product,systemProduct;};
static Machine g_machineIdentity{true,YmccFamily::ValveSteamDeck,"VALVE","JUPITER",""};
static std::string ymccDmiNormalize(std::string s){return s;}
static std::string hidHideUpper(std::string s){return s;}
static std::string W2U(const std::wstring& s){
    std::string ascii;
    for(auto c:s){if(c>127)std::abort();ascii.push_back(static_cast<char>(c));}
    return ascii;
}
static std::wstring U2W(std::string s){return {s.begin(),s.end()};}
static std::vector<std::wstring> parents{L"",L"USB\\VID_28DE&PID_1205&MI_02\\A",L"USB\\VID_28DE&PID_1205\\B",L"USB\\ROOT_HUB30\\C",L"PCI\\D"};
static int CM_Get_Parent(DEVINST* out,DEVINST node,int){*out=node+1;return (*out>=parents.size());}
static int CM_Get_Device_IDW(DEVINST n,wchar_t* id,int,int){return wcscpy_s(id,MAX_DEVICE_ID_LEN,parents.at(n).c_str());}
static std::uint64_t tickMs=100,powerId=3,publicationId=1;
static auto GetTickCount64(){return tickMs;}
static auto currentPowerGeneration(){return powerId;}
static std::atomic<unsigned> g_xinputTopologyEpoch{4},g_xinputSlotIdentityEpoch{5};
static auto readSharedSystemPower(){return publicationId;}
namespace ymcc::sleeppower {
struct SharedPowerV1{std::uint64_t id;};
static bool capturePowerObservation(auto get,SharedPowerV1& p){p.id=get();return p.id!=0;}
static bool powerObservationCurrent(auto get,const SharedPowerV1& p){return p.id==get();}
}
static struct {std::uint64_t pendingFor(int)const{return 0;}} g_xinputDeferredFeedbackStop;
static bool gamepadSerialScheduleFeedbackStop(std::uint64_t,int){return true;}
struct HIDD_ATTRIBUTES{unsigned Size=0,VendorID=0x28DE,ProductID=0x1205;};
struct HIDP_CAPS{unsigned UsagePage=0xffff,Usage=1,InputReportByteLength=65,FeatureReportByteLength=65;};
static HIDP_CAPS deviceCaps;
static HIDD_ATTRIBUTES deviceAttributes;
static unsigned opens,closes;
static DWORD lastError;
static DWORD GetLastError(){return lastError;}
static std::vector<std::pair<HANDLE,std::array<BYTE,65>>> writes;
static HANDLE CreateFileW(const wchar_t* path,int,int,void*,int,int,void*){
    ++opens;
    return std::wstring(path)==L"first"?&first:&second;
}
static void CloseHandle(HANDLE){++closes;}
static bool HidD_GetAttributes(HANDLE,HIDD_ATTRIBUTES* p){*p=deviceAttributes;return true;}
static bool HidD_GetPreparsedData(HANDLE h,void** p){*p=h;return true;}
static int HidP_GetCaps(void*,HIDP_CAPS* p){*p=deviceCaps;return 0;}
static void HidD_FreePreparsedData(void*){}
static bool HidD_SetFeature(HANDLE h,const BYTE* data,ULONG len){
    if(len!=65)std::abort();
    std::array<BYTE,65> bytes{};
    std::memcpy(bytes.data(),data,65);
    writes.emplace_back(h,bytes);
    return lastError==0;
}
#include "neptune_source_runtime.h"
namespace ns=ymcc::neptune_source;
using namespace ymcc::touchhaptic;
static std::atomic<bool> g_externalPriorityVirtualSuspended{false};
// The non-Deck continuation is a sentinel, never a simulated successful start.
@@START@@
    return false;
}
@@WAKE@@
    return false;
}
@@EMPTY@@
    return true;
}
static DWORD fixtureSlots(bool enabled,bool externalPriority,DWORD physicalMask,DWORD externalMask){
    const struct {bool virtualTargetEnabled;} g_realStickTest{enabled};
    constexpr bool g_xinputPhysicalSourceLocked=false;
    constexpr DWORD g_xinputPhysicalSourceMask=0;
@@SLOT@@
    return admittedMask;
}
struct Candidate {
    std::string sourcePath;
    bool resolved=true;
    std::string deviceInstanceId="hid",baseContainerDeviceInstanceId="usb";
    unsigned vendorId=0x28DE,productId=0x1205,usagePage=0xffff,usage=1;
};
static bool admit(bool allowLegionMotionCollection=false){
    const auto& attributes=deviceAttributes;
    const auto& caps=deviceCaps;
    struct {DEVINST DevInst=0;} data;
@@ADMIT@@
    return neptuneCollection;
}
struct RAWINPUT{struct{struct{unsigned dwSizeHid=65,dwCount=1;BYTE bRawData[130]{};} hid;}data;};
struct Identity{unsigned vendorId=0x28DE,productId=0x1205,usagePage=0xffff,usage=1;std::string sourcePath="first";};
static std::mutex g_hidResolveCacheMx;
static unsigned g_hidResolveCacheGeneration=3;
static void receive(HANDLE rawDevice,Identity resolved,const RAWINPUT* packet,UINT receivedBytes,unsigned resolvedGeneration=3){
@@RAW@@
}
struct Target {
    std::shared_ptr<ns::MotorEndpoint> deckMotor;
    ymcc::capabilities::controller::PhysicalFeedbackBinding unifiedBinding;
    unsigned identityEpoch{},sourceTopology{};
    std::uint64_t sourceGeneration{};
};
static Target g_feedbackPulseTarget;
static bool g_feedbackPulseActive=false;
static bool activeSourceMatches(const SourceToken& key){return g_feedbackPulseTarget.sourceGeneration==key.generation;}
static bool settleFormerOwner(){return false;}
static bool nativeGameFeedbackCommandCurrent(bool valid){return valid;}
static Receipt motor(const SourceToken* expected,const std::array<BYTE,2>* gameMotors,bool game,bool valid=true){
    const bool* gameCommand=&valid;
    Target target;
    const bool source=false;
    Receipt receipt;
@@MOTOR@@
    if(receipt.ok){g_feedbackPulseTarget=target;g_feedbackPulseActive=true;}
    return receipt;
}
static void stop(const Target& target,bool* zeroAttempted,bool* zeroAccepted,DWORD* stopError,bool* unresolved){
    bool observedAttempted=false,observedPending=false,observedAccepted=false;
@@STOP@@
    check(!observedAttempted,"no absent endpoint stop");
}
static void runModel(std::string model){
    g_machineIdentity.product=model;
    check(admit(),"native chassis and USB chain accepted");
    check(!admit(true),"not a motion collection");
    parents[4]=L"ROOT\\VIRTUAL";
    check(!admit(),"same VID on virtual root rejected");
    parents[4]=L"PCI\\D";
    deviceCaps.UsagePage=1;
    check(!admit(),"usage must be vendor collection");
    deviceCaps={};
    ns::invalidate();
    check(!inputHostAdmitSelectedPhysicalSource()&&!inputHostWakePhysicalHandshakeReady(),"identity alone cannot start or wake");
    check(!inputHostCanCreateTargetWithoutPhysicalSource(),"pending Deck cannot skip physical isolation");
    check(fixtureSlots(true,false,15,0)==0,"synthetic XInput must not feed a Deck target");
    check(fixtureSlots(false,false,15,0)==15,"ordinary physical mode unchanged");
    check(fixtureSlots(true,true,15,4)==4,"external priority keeps only confirmed external slot");
    RAWINPUT packet{};
    constexpr auto size=static_cast<UINT>(offsetof(RAWINPUT,data.hid.bRawData)+65);
    auto& hid=packet.data.hid;
    auto& p=hid.bRawData;
    p[1]=1;p[3]=9;p[4]=64;
    const auto read=[](){return ns::read(tickMs,powerId,g_xinputTopologyEpoch,g_xinputSlotIdentityEpoch);};
    receive(&first,{},&packet,size-1);
    check(!read().tick,"short input");
    receive(&first,{},&packet,size,2);
    check(!read().tick,"cache generation changed");
    p[0]=1;
    receive(&first,{},&packet,size);
    check(!read().tick,"unknown report prefix");
    p[0]=0;
    hid.dwCount=2;
    receive(&first,{},&packet,size);
    check(!read().tick,"truncated batch");
    std::memcpy(p+65,p,65);
    p[9]=0x80;
    receive(&first,{},&packet,size+65);
    check(read().tick==tickMs&&!read().pad.buttons,"latest release wins");
    hid.dwCount=1;
    receive(&first,{},&packet,size);
    check(read().pad.buttons==0x1000,"A press");
    for(int i:{1,3,2,0}){
        p[15]=(i&1)?4:0;p[10]=(i&2)?0x20:0;
        receive(&first,{},&packet,size);
        const auto state=read().pad;
        check(state.quickAccess==bool(i&1)&&state.guide==bool(i&2)&&state.buttons==0x1000&&!state.rear,"independent Quick Access and Guide");
    }
    for(int i=0;i<=16;++i){
        const int mask=i%16;
        p[10]=(mask&1)?0x80:0;
        p[11]=(mask&2)?1:0;
        p[14]=(mask>>1)&6;
        receive(&first,{},&packet,size);
        const auto sample=read();
        check(sample.tick&&sample.pad.buttons==0x1000&&!sample.pad.guide&&sample.pad.rear==mask,
              "Neptune rear buttons preserve all four independent bits alongside A");
    }
    check(inputHostAdmitSelectedPhysicalSource()&&inputHostWakePhysicalHandshakeReady(),"fresh slotless reader starts and wakes");
    g_externalPriorityVirtualSuspended=true;
    check(!inputHostAdmitSelectedPhysicalSource()&&!inputHostWakePhysicalHandshakeReady(),"external priority suspension wins");
    g_externalPriorityVirtualSuspended=false;
    const auto selected=ns::selection();
    const Candidate real{"first"};
    Candidate external{"second"};external.vendorId=0x045e;
    std::vector<Candidate> devices{external,real};
    check(ns::selectExact(selected,devices)==&devices[1],"other last raw device cannot redirect isolation");
    devices[1].sourcePath="replacement";
    check(!ns::selectExact(selected,devices),"same VID and wrong path refused");
    devices[1]=real;
    devices.push_back(real);
    check(!ns::selectExact(selected,devices),"ambiguous physical set refused");
    devices.pop_back();
    ++g_xinputTopologyEpoch;
    check(!ns::selectExact(selected,devices)&&!inputHostAdmitSelectedPhysicalSource(),"retired topology refused");
    receive(&first,{},&packet,size);
    check(!ns::selectExact(selected,devices),"fresh report cannot revive a previous discovery");
    p[9]=0;
    const auto before=writes.size();
    const auto touch=[&](){
        for(BYTE mask:std::array<BYTE,6>{8,10,16,20,30,0}){
            p[11]=mask;p[57]=p[59]=mask;
            receive(&first,{},&packet,size);
            const auto s=read();
            check(s.tick&&!s.pad.buttons&&!s.pad.guide&&!s.pad.lt&&!s.pad.rt&&!s.pad.lx&&!s.pad.ly&&!s.pad.rx&&!s.pad.ry,"touch isolated");
        }
    };
    touch();
    check(before==writes.size(),"no touch feedback writes");
    const auto s=read();
    const SourceToken token{Backend::Neptune,s.revision,s.identity,s.power,4,s.topology};
    const std::array<BYTE,2> motors{0x12,0x34};
    check(ns::current(token),"reader current");
    tickMs+=51;
    check(!inputHostAdmitSelectedPhysicalSource()&&!inputHostWakePhysicalHandshakeReady(),"stale reader cannot start or wake");
    check(!ns::current(token)&&!read().tick,"expired report retired");
    receive(&first,{},&packet,size);
    ++publicationId;
    check(!ns::current(token)&&!read().tick,"sleep publication retired");
    receive(&first,{},&packet,size);
    check(!motor(&token,&motors,false).attempted,"touch or manual not admitted");
    deviceCaps.FeatureReportByteLength=64;
    check(!motor(&token,&motors,true).attempted&&opens==closes,"changed descriptor closes unused endpoint");
    deviceCaps={};
    check(!motor(&token,&motors,true,false).attempted&&opens==closes,"retired frame cannot write");
    const auto r=motor(&token,&motors,true);
    check(r.ok&&r.attempted&&r.backend==Backend::Neptune&&r.capabilityToken==3,"game feedback binding");
    std::array<BYTE,65> expected{0,0xEB,9,0,0,0,0x12,0x12,0x34,0x34,2};
    check(writes.size()==before+1&&writes.back().first==&first&&writes.back().second==expected,"classic rumble only");
    touch();
    check(writes.size()==before+1,"touch during rumble adds no motor report");
    Identity other;other.sourcePath="second";
    const auto preDisconnect=ns::selection();
    receive(&second,other,&packet,size);
    check(!ns::current(token)&&!read().tick,"two candidates rejected");
    ns::invalidate();
    receive(&second,other,&packet,size);
    check(read().revision!=s.revision&&!motor(&token,&motors,true).attempted,"old token cannot borrow new endpoint");
    check(!ns::selectExact(preDisconnect,devices),"identity changed during device enumeration");
    bool attempted=false,accepted=false,pending=false;DWORD error{};
    lastError=31;
    stop(g_feedbackPulseTarget,&attempted,&accepted,&error,&pending);
    check(attempted&&!accepted&&pending&&error==31,"transient zero failure retains debt");
    lastError=0;
    stop(g_feedbackPulseTarget,&attempted,&accepted,&error,&pending);
    expected[6]=expected[7]=expected[8]=expected[9]=0;
    check(attempted&&accepted&&!pending&&writes.size()==before+3,"retry accepted");
    for(auto i=before+1;i<writes.size();++i)
        check(writes[i].first==&first&&writes[i].second==expected,"stop stays on original endpoint");
    g_feedbackPulseActive=false;
    g_feedbackPulseTarget={};
    check(opens==closes,"all owned handles closed");
    ns::invalidate();
}
int main(){
    g_machineIdentity.systemProduct="GALILEO";
    check(!admit(),"conflicting DMI refused");
    check(fixtureSlots(true,false,7,0)==7&&inputHostCanCreateTargetWithoutPhysicalSource(),"non-Deck target path unchanged");
    g_machineIdentity.systemProduct.clear();
    runModel("JUPITER");
    runModel("GALILEO");
    std::cout<<"{\"passed\":true,\"checks\":"<<checks<<",\"opens\":"<<opens<<",\"closes\":"<<closes<<",\"reports\":"<<writes.size()<<"}\n";
}
