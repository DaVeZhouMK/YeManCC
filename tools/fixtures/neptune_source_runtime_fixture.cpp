// No OS device APIs. Native code between @@ markers comes from the pinned main.cpp.
#include <iostream>
#include <memory>
#include <vector>
#include <atomic>
#include <cstring>
#include <cwchar>
#include <utility>
#include <functional>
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
#include "sleep_power_observation.h"
#include "legion_motion_message_clock.h"
static std::atomic<ULONGLONG> g_lastPowerResumeCommitTick{0};
static std::optional<DWORD> messageTime;
static uint64_t suspendSerial=1,notification=1;
static bool readerKnown=true;
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,uint32_t bytes){
    if(!readerKnown||!out||bytes!=sizeof(*out))return 0;
    *out={};out->generation=powerId;out->publicationRevision=publicationId;
    out->suspendSerial=suspendSerial;out->observedNotificationSequence=notification;
    out->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    return 1;
}
static struct {std::uint64_t pendingFor(int)const{return 0;}} g_xinputDeferredFeedbackStop;
static bool gamepadSerialScheduleFeedbackStop(std::uint64_t,int){return true;}
struct HIDD_ATTRIBUTES{unsigned Size=0,VendorID=0x28DE,ProductID=0x1205;};
struct HIDP_CAPS{unsigned UsagePage=0xffff,Usage=1,InputReportByteLength=65,FeatureReportByteLength=65;};
static HIDP_CAPS deviceCaps;
static HIDD_ATTRIBUTES deviceAttributes;
static unsigned opens,closes;
static bool denyOpen=false,denyQueue=false;
static DWORD lastError;
static DWORD GetLastError(){return lastError;}
static std::vector<std::pair<HANDLE,std::array<BYTE,65>>> writes;
static std::function<void()> afterOpen,afterWrite;
static HANDLE CreateFileW(const wchar_t* path,int,int,void*,int,int,void*){
    if(denyOpen){lastError=5;return INVALID_HANDLE_VALUE;}
    ++opens;
    if(afterOpen)afterOpen();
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
    if(afterWrite)afterWrite();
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
static bool admit(bool allowLegionMotionCollection=false,bool xinputInstance=false){
    constexpr bool gamepadUsage=false,legionMotionCollection=false;
    enum class HidResolveReject {NotGamepad};
    HidResolveReject* reject=nullptr;
    const auto& attributes=deviceAttributes;
    const auto& caps=deviceCaps;
    struct {DEVINST DevInst=0;} data;
@@ADMIT@@
    return true;
}
struct RAWINPUT{struct{struct{unsigned dwSizeHid=65,dwCount=1;BYTE bRawData[130]{};} hid;}data;};
struct Identity{unsigned vendorId=0x28DE,productId=0x1205,usagePage=0xffff,usage=1;std::string sourcePath="first";};
static void queueNeptunePadFeedback(ns::PadFeedback event);
static std::mutex g_hidResolveCacheMx;
static std::atomic<unsigned> g_hidResolveCacheGeneration{3};
static std::atomic<bool> g_exitRequested{false};
enum class PowerLifecycle { Ready, Suspended };
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<unsigned> g_inputHostVirtualIntentWriters{0},g_inputHostVirtualIntentRevision{1};
enum class OemProducerId { Neptune };
constexpr uint64_t kOemBitSpecial=1ull<<39,kOemBitSpecial2=1ull<<41;
static uint64_t sequence,active;
static bool queueBlocked;
static std::vector<uint64_t> edges;
static uint64_t oemProducerBegin(OemProducerId){return active=++sequence;}
static bool oemProducerCancel(OemProducerId,uint64_t gen){check(gen==active,"retire exact owner");active=0;return true;}
static bool oemProducerPublish(OemProducerId,uint64_t gen,uint64_t mask,uint64_t observed,const ymcc::sleeppower::SharedPowerV1* power){
    check(gen==active && gen && observed==UINT64_MAX &&
          ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,*power),"scoped Neptune edge");
    if(queueBlocked)return false;
    edges.push_back(mask);return true;
}
#include "neptune_shortcut_source.h"
static void receive(HANDLE rawDevice,Identity resolved,const RAWINPUT* packet,UINT receivedBytes,unsigned resolvedGeneration=3){
    [[maybe_unused]] const DWORD deckMessageTime=messageTime.value_or(static_cast<DWORD>(tickMs));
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

static std::atomic<bool> g_inputReady{true};
static std::mutex g_feedbackPulseMx;
static bool hardwareWriteAllowed(){return true;}
static std::vector<std::function<void()>> jobs;
static bool gamepadSerialSubmit(std::function<void()> task){if(denyQueue)return false;jobs.push_back(std::move(task));return true;}
static void drain(){for(auto& job:jobs)job();jobs.clear();}
@@PADS@@
static bool activeSourceMatches(const SourceToken& key){return g_feedbackPulseTarget.sourceGeneration==key.generation;}
static bool settleFormerOwner(){return false;}
static bool nativeGameFeedbackCommandCurrent(bool valid){return valid;}
static Receipt motor(const SourceToken* expected,const std::array<BYTE,2>* gameMotors,bool game,bool valid=true,bool manualPower=false,bool touch=false){
    const bool touchPower=touch,keyConfirm=false;
    const auto deckTouchCurrent=[&]{return valid&&!g_externalPriorityVirtualSuspended.load();};
    const auto deckManualCurrent=[&]{return valid;};
    const bool* gameCommand=&valid;
    Target target;
    const bool source=false;
    Receipt receipt;
    receipt.strength=50;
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
    // HC NeptuneController.SetHaptic swaps the motor indices. Check all
    // report bytes, including the report ID, alignment holes and unused tail.
    using PadEvent=ymcc::neptune_input::PadCue;
    for(const bool right:{false,true}){
        const auto verify=[&](PadEvent cue,BYTE style,BYTE intensity){
            for(const std::uint32_t tick:{0x78563412u,0xffffffffu,0u}){
                std::array<BYTE,65> expected{0,0xea,13,BYTE(right),style,0,intensity,4};
                const std::array<BYTE,4> stamp=tick==0x78563412u ? std::array<BYTE,4>{0x12,0x34,0x56,0x78} :
                    tick ? std::array<BYTE,4>{255,255,255,255} : std::array<BYTE,4>{};
                std::copy(stamp.begin(),stamp.end(),expected.begin()+9);
                std::copy(stamp.begin(),stamp.end(),expected.begin()+13);
                check(ymcc::neptune_input::padHaptic(right,cue,tick)==expected,"full pad haptic packet");
            }
        };
        verify(PadEvent::Contact,1,0xf9);
        verify(PadEvent::Press,2,0xff);
        verify(PadEvent::Release,2,0xfc);
        check(ymcc::neptune_input::padHaptic(right,PadEvent::None,1)==std::array<BYTE,65>{},"no edge has no report");
    }
    check(admit(),"native chassis and USB chain accepted");
    check(admit(false,true),"valid Deck with XInput marker still accepted");
    deviceCaps.InputReportByteLength=64;
    check(!admit(false,true),"XInput marker cannot override report length");
    deviceCaps={};
    check(!admit(true),"not a motion collection");
    parents[4]=L"ROOT\\VIRTUAL";
    check(!admit(),"same VID on virtual root rejected");
    check(!admit(false,true),"XInput marker cannot authorize Neptune on virtual root");
    parents[4]=L"PCI\\D";
    deviceCaps.UsagePage=1;
    check(!admit(),"usage must be vendor collection");
    check(admit(false,true),"ordinary XInput identity remains eligible");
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
    {
        ns::MotionEvidence before{},after{};
        const auto snapshot=[](auto& e){return ns::read(tickMs,powerId,g_xinputTopologyEpoch,g_xinputSlotIdentityEpoch,&e);};
        snapshot(before);
        p[31]=6; p[5]=41; p[65+5]=42;
        receive(&first,{},&packet,size+65);
        auto live=snapshot(after);
        check(after.batch.batches==before.batch.batches+1 && after.batch.earlierValid==before.batch.earlierValid+1 &&
              after.batch.earlierMotion==before.batch.earlierMotion+1 && after.batch.motionBeforeZeroTail==before.batch.motionBeforeZeroTail+1,"earlier IMU visible in evidence");
        check(!live.pad.buttons && !live.motion.observed && live.motion.sequence==42,"zero tail retains release and motion sequence");
        before=after;p[0]=1;
        receive(&first,{},&packet,size+65);
        snapshot(after);
        check(after.batch.earlierInvalid==before.batch.earlierInvalid+1 && after.batch.earlierMotion==before.batch.earlierMotion,"malformed prefix cannot add motion");
        p[0]=0;p[31]=0;p[5]=0;p[65+5]=0;
    }
    hid.dwCount=1;
    receive(&first,{},&packet,size);
    check(read().pad.buttons==0x1000,"A press");
    check(!read().motion.observed,"empty IMU does not assert motion");
    ns::MotionEvidence atZero{};
    const auto zeroSample=ns::read(tickMs,powerId,g_xinputTopologyEpoch,g_xinputSlotIdentityEpoch,&atZero);
    check(zeroSample.revision && atZero.zero && atZero.zeroRun,"fresh raw with all six axes zero");
    p[5]=42;p[25]=1;p[27]=2;p[29]=3;p[31]=4;p[33]=5;p[35]=6;
    receive(&first,{},&packet,size);
    const auto motion=read().motion;
    ++g_xinputTopologyEpoch;
    ++g_xinputSlotIdentityEpoch;
    const auto preview=ns::readMotionPreview(tickMs,powerId);
    check(!read().tick && preview.tick && preview.motion.observed && preview.motion.gyro==motion.gyro,
          "independent onboard preview while virtual slots change; no input admission");
    check(!ns::readMotionPreview(tickMs+ns::maxAgeMs+1,powerId).tick &&
          !ns::readMotionPreview(tickMs,powerId+1).tick,"preview rejects stale and changed power");
    --g_xinputTopologyEpoch;
    --g_xinputSlotIdentityEpoch;
    ns::MotionEvidence afterMotion{};
    const auto moving=ns::read(tickMs,powerId,g_xinputTopologyEpoch,g_xinputSlotIdentityEpoch,&afterMotion);
    check(afterMotion.nonzero==atZero.nonzero+1 && !afterMotion.zeroRun &&
          afterMotion.lastNonzeroTick==moving.tick && afterMotion.lastNonzeroRevision==moving.revision,"raw motion recovery");
    ns::MotionEvidence staleEvidence{};
    const auto staleSample=ns::read(tickMs+ns::maxAgeMs+1,powerId,g_xinputTopologyEpoch,g_xinputSlotIdentityEpoch,&staleEvidence);
    check(!staleSample.revision && staleEvidence.nonzero==afterMotion.nonzero,"expired raw preserves history only");
    auto still=moving;
    still.motion={};
    afterMotion.note(moving,still);
    afterMotion.note(still,still);
    check(afterMotion.zeroRun==2 && afterMotion.zero==atZero.zero+2,"consecutive zero tails");
    auto rebound=still;
    ++rebound.revision;
    afterMotion.note(still,rebound);
    check(afterMotion.zeroRun==1 && afterMotion.lastNonzeroRevision!=rebound.revision,"source reset isolates zero streak");
    check(motion.observed&&motion.sequence==42&&read().rawGeneration==3&&read().pad.buttons==0x1000,"same physical report");
    check(motion.accel==std::array<float,3>{1.f/32767*2,3.f/32767*2,-2.f/32767*2},"HC accel body axes");
    check(motion.gyro==std::array<float,3>{4.f/32767*2000,6.f/32767*2000,-5.f/32767*2000},"HC gyro body axes");
    p[33]=0;p[34]=128;
    receive(&first,{},&packet,size);
    check(read().motion.gyro[2]>2000.f,"signed yaw inversion without int16 overflow");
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
    std::vector<Candidate> owned{real};
    check(!ns::keepRawSourceOnHide(owned),"non Deck root follows original cycle policy");
    owned[0].baseContainerDeviceInstanceId="USB\\VID_28DE&PID_1205\\ONBOARD";
    check(ns::keepRawSourceOnHide(owned),"verified onboard source retains Raw Input across hide");
    owned.push_back(real);
    check(!ns::keepRawSourceOnHide(owned),"multiple hide sources cannot skip cycle");
    owned.pop_back();
    owned[0].sourcePath="other";
    check(!ns::keepRawSourceOnHide(owned),"different interface cannot skip cycle");
    owned[0].sourcePath=real.sourcePath;
    devices[1].sourcePath="replacement";
    check(!ns::selectExact(selected,devices),"same VID and wrong path refused");
    devices[1]=real;
    devices.push_back(real);
    check(!ns::selectExact(selected,devices),"ambiguous physical set refused");
    devices.pop_back();
    ++g_xinputTopologyEpoch;
    check(!ns::selectExact(selected,devices)&&!inputHostAdmitSelectedPhysicalSource(),"retired topology refused");
    check(!ns::keepRawSourceOnHide(owned),"retired source cannot skip cycle");
    receive(&first,{},&packet,size);
    check(!ns::selectExact(selected,devices),"fresh report cannot revive a previous discovery");
    p[9]=0;
    p[11]=0;
    receive(&first,{},&packet,size);drain();
    {
        const auto initial=writes.size();
        hid.dwCount=2;
        std::memcpy(p+65,p,65);
        p[11]=8;
        receive(&first,{},&packet,size+65);
        check(!read().pads.left.touch && jobs.size()==1,"batched tap survives neutral tail");
        drain();
        check(writes.size()==initial+1 && writes.back().second[3]==0,"batched left cue once");
        p[11]=24;p[76]=30;
        receive(&first,{},&packet,size+65);
        check(read().pads.right.press && jobs.size()==1,"two sides coalesce into one job");
        drain();
        check(writes.size()==initial+3 && writes.back().second[4]==2,"click supersedes contact");
        p[11]=0;p[76]=0;
        receive(&first,{},&packet,size+65);drain();
        p[11]=8;p[66]=0;
        receive(&first,{},&packet,size+65);
        check(jobs.empty()&&!read().pads.left.touch,"bad final report denies whole batch");
        p[66]=1;p[11]=0;hid.dwCount=1;
    }
    {
        auto& counts=ns::padCounts[0];
        auto tap=[&](){p[11]=8;receive(&first,{},&packet,size);p[11]=0;receive(&first,{},&packet,size);};
        const auto oldWrites=writes.size();
        const auto oldOpens=opens;
        tap();
        check(!jobs.empty(),"pending Deck cue before the sleep boundary");
        ++suspendSerial;
        receive(&first,{},&packet,size);
        drain();
        check(writes.size()==oldWrites&&opens==oldOpens,"same generation fresh HID report cannot revive a pre-suspend pad cue");
        ++notification;
        p[11]=8;receive(&first,{},&packet,size);
        check(jobs.empty(),"first held contact on the new notification is a baseline");
        p[11]=0;receive(&first,{},&packet,size);drain();
        const auto renewed=writes.size();
        tap();++publicationId;drain();
        check(writes.size()==renewed+1,"same-authority republish permits the new cue");
        const auto revokeAndRefresh=[&](){++notification;receive(&first,{},&packet,size);};
        const auto preOpen=opens;
        afterOpen=revokeAndRefresh;
        tap();drain();afterOpen={};
        check(opens==preOpen+1&&opens==closes&&writes.size()==renewed+1,
              "new source data during open cannot authorize the previous cue");
        p[11]=24;receive(&first,{},&packet,size);
        p[11]=0;receive(&first,{},&packet,size);
        afterWrite=revokeAndRefresh;
        drain();afterWrite={};
        check(writes.size()==renewed+2&&writes.back().second[3]==0&&opens==closes,
              "revocation between sides blocks the second pad cue despite fresh data");
        const auto initial=writes.size();
        unsigned prior=counts.openFailed;
        denyOpen=true;tap();drain();denyOpen=false;lastError=0;
        check(counts.openFailed==prior+1 && counts.lastOpenError==5,"open failure diagnostic");
        prior=counts.queueRejected;
        denyQueue=true;tap();drain();denyQueue=false;
        check(counts.queueRejected==prior+1,"rejected queue diagnostic");
        prior=counts.busy;
        g_feedbackPulseActive=true;tap();drain();g_feedbackPulseActive=false;
        check(counts.busy==prior+1,"game rumble retains priority");
        prior=counts.unavailable;
        tap();++g_xinputTopologyEpoch;drain();
        check(counts.unavailable==prior+1 && writes.size()==initial,"queued tap cannot cross topology");
        receive(&first,{},&packet,size);
        prior=counts.failed;
        lastError=31;tap();drain();lastError=0;
        check(counts.failed==prior+1 && counts.lastError==31 && writes.size()==initial+1,"failed write diagnostic");
    }
    const auto baseline=writes.size();
    p[11]=8;p[17]=9;p[20]=0xFF;p[57]=23;
    receive(&first,{},&packet,size);
    receive(&first,{},&packet,size);
    check(jobs.size()==1&&writes.size()==baseline,"held left touch queues once and never writes inline");
    drain();
    check(writes.size()==baseline+1,"one accepted contact");
    auto h=writes.back().second;
    check(h[0]==0&&h[1]==0xea&&h[2]==13&&h[3]==0&&h[4]==1&&h[6]==249&&h[7]==4&&h[9]==(BYTE)tickMs&&h[13]==h[9],"left contact Haptic2");
    struct Contact {bool down=false,click=false;short x=0,y=0;unsigned short pressure=0;};
    struct Output {bool present=false;Contact left{},right{};} output;
    ymcc::neptune_input::mergePads(output,read().pads);
    check(output.present&&output.left.down&&!output.left.click&&output.left.x==9&&output.left.y==-256&&output.left.pressure==23&&!output.right.down,"physical pad coordinates");
    p[11]=30;p[17]=33;
    receive(&first,{},&packet,size);drain();
    ymcc::neptune_input::mergePads(output,read().pads);
    check(output.left.x==9&&output.right.click,"screen contact preserved on same side");
    check(writes.size()==baseline+3&&writes.back().second[3]==1&&writes.back().second[4]==2&&writes.back().second[6]==255,"both clicks, right actuator");
    p[11]=0;receive(&first,{},&packet,size);drain();
    check(writes.size()==baseline+5&&writes.back().second[6]==252&&!read().pads.left.x,"click release clears contact");
    p[11]=16;receive(&first,{},&packet,size);tickMs+=51;drain();
    check(writes.size()==baseline+5,"stale touch never writes");
    p[11]=0;receive(&first,{},&packet,size);
    p[11]=16;receive(&first,{},&packet,size);g_exitRequested=true;drain();g_exitRequested=false;
    check(writes.size()==baseline+5,"late touch during exit suppressed");
    p[11]=0;receive(&first,{},&packet,size);
    p[17]=p[20]=0;

    const auto live=read();
    const SourceToken direct{Backend::Neptune,live.revision,live.identity,live.power,4,live.topology};
    check(!motor(&direct,nullptr,false,false,true).attempted,"manual power retired");
    check(ns::feedbackToken()==direct,"screen feedback exact source");
    check(!motor(&direct,nullptr,false,false,false,true).attempted,"touch stale power rejected");
    g_externalPriorityVirtualSuspended=true;
    check(!motor(&direct,nullptr,false,true,false,true).attempted,"touch external priority");
    g_externalPriorityVirtualSuspended=false;
    const auto screen=motor(&direct,nullptr,false,true,false,true);
    check(screen.ok && screen.motor==128 && screen.backend==Backend::Neptune,"touch motor accepted");
    ymcc::touchhaptic::Summary screenSummary;
    screenSummary.record(screen);
    const auto screenCounts=screenSummary.take();
    check(screenCounts.neptune==1 && screenCounts.xinput==0 && screenCounts.msi==0 && screenCounts.sent==1,"Neptune attribution");
    check(screenSummary.empty() && !screenSummary.neptune,"Neptune summary reset");
    check(g_feedbackPulseTarget.deckMotor && g_feedbackPulseTarget.deckMotor->send(0,0),"touch stop");
    g_feedbackPulseTarget={};g_feedbackPulseActive=false;
    const auto beforeManual=writes.size();
    denyOpen=true;
    const auto deniedManual=motor(&direct,nullptr,false,true,true);
    denyOpen=false;lastError=0;
    check(!deniedManual.attempted && !deniedManual.ok && deniedManual.backend==Backend::Neptune &&
          deniedManual.reason==ymcc::touchhaptic::Reason::OpenFailed && deniedManual.error==5 &&
          writes.size()==beforeManual,"Deck manual open denied preserves backend and OS error without output");
    lastError=31;
    const auto failedManual=motor(&direct,nullptr,false,true,true);
    lastError=0;
    check(failedManual.attempted && !failedManual.ok && failedManual.backend==Backend::Neptune &&
          failedManual.reason==ymcc::touchhaptic::Reason::WriteFailed && failedManual.error==31 &&
          writes.size()==beforeManual+1,"Deck manual submit failed preserves backend and OS error");
    const auto manual=motor(&direct,nullptr,false,true,true);
    check(manual.ok && manual.backend==Backend::Neptune && writes.back().second[6]==128 && writes.back().second[8]==128,"manual 50 percent both motors without XInput");
    check(g_feedbackPulseTarget.deckMotor && g_feedbackPulseTarget.deckMotor->send(0,0),"manual stop");
    g_feedbackPulseTarget={};g_feedbackPulseActive=false;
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
    check(before==writes.size(),"no synchronous touch writes");jobs.clear();
    const auto s=read();
    const SourceToken token{Backend::Neptune,s.revision,s.identity,s.power,4,s.topology};
    const std::array<BYTE,2> motors{0x12,0x34};
    check(ns::current(token),"reader current");
    tickMs+=51;
    check(!inputHostAdmitSelectedPhysicalSource()&&!inputHostWakePhysicalHandshakeReady(),"stale reader cannot start or wake");
    check(!ns::current(token)&&!read().tick,"expired report retired");
    receive(&first,{},&packet,size);
    ++publicationId;
    check(ns::current(token)&&read().tick,"same power republish preserves the source");
    ++suspendSerial;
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
    drain();check(writes.size()==before+1,"touch during rumble adds no motor report");
    g_exitRequested=true;
    const auto late=motor(&token,&motors,true);
    check(!late.attempted&&late.reason==ymcc::touchhaptic::Reason::Cancelled&&writes.size()==before+1,"exit suppresses late Neptune feedback");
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
    g_exitRequested=false;
    for(auto i=before+1;i<writes.size();++i)
        check(writes[i].first==&first&&writes[i].second==expected,"stop stays on original endpoint");
    g_feedbackPulseActive=false;
    g_feedbackPulseTarget={};
    check(opens==closes,"all owned handles closed");
    ns::invalidate();
}
static void dedicated(const char* board){
    g_machineIdentity.product=board;
    ns::invalidate();neptuneShortcut::retire();edges.clear();
    RAWINPUT packet{};
    auto& h=packet.data.hid;
    constexpr auto size=static_cast<UINT>(offsetof(RAWINPUT,data.hid.bRawData)+65);
    auto send=[&](unsigned keys,bool batch=false,bool invalid=false){
        ++tickMs;
        h.dwCount=batch?2:1;
        for(unsigned i=0;i<h.dwCount;i++){
            auto p=h.bRawData+i*65;
            p[1]=1;p[3]=9;p[4]=64;p[0]=(invalid && !i)?1:0;
            p[10]=(!i && (keys&1))?0x20:0;p[15]=(!i && (keys&2))?4:0;
        }
        receive(&first,{},&packet,size+(batch?65:0));
    };
    send(3);check(edges.empty()&&!neptuneOemCurrent(),"initial held disarmed");
    send(0);check(neptuneOemCurrent()&&edges==std::vector<uint64_t>{0},"arm after observed neutral");
    for(unsigned keys:{1u,2u,3u}){
        const auto expected=(keys&1?kOemBitSpecial:0)|(keys&2?kOemBitSpecial2:0);
        edges.clear();send(keys);send(keys);send(0);
        check(edges==std::vector<uint64_t>{expected,0},"no repeated held edges");
        edges.clear();send(keys,true);
        check(edges==std::vector<uint64_t>{expected,0},"retain tap in a single batch");
    }
    for(unsigned test=0;test<12;test++){
        send(1);auto old=active;edges.clear();
        switch(test){
        case 0:tickMs+=51;break;
        case 1:++g_xinputTopologyEpoch;break;
        case 2:++g_xinputSlotIdentityEpoch;break;
        case 3:++g_inputHostVirtualIntentRevision;break;
        case 4:g_inputHostVirtualIntentWriters=1;break;
        case 5:g_externalPriorityVirtualSuspended=true;break;
        case 6:++powerId;break;
        case 7:g_powerLifecycle=PowerLifecycle::Suspended;break;
        case 8:ns::invalidate();break;
        case 9:g_exitRequested=true;break;
        case 10:send(0,false,true);break;
        case 11:++g_hidResolveCacheGeneration;break;
        }
        check(!neptuneOemCurrent()&&edges.empty(),"revocation never synthesizes UP");
        if(test!=11)send(1);
        else {ns::invalidate();--g_hidResolveCacheGeneration;}
        g_exitRequested=false;g_inputHostVirtualIntentWriters=0;g_externalPriorityVirtualSuspended=false;
        g_powerLifecycle=PowerLifecycle::Ready;
        send(1);check(edges.empty(),"old held cannot rearm");
        send(0);check(active&&active!=old&&edges==std::vector<uint64_t>{0},"new neutral belongs to fresh generation");
        send(2,true);check(edges.size()==3&&edges[1]==kOemBitSpecial2&&edges.back()==0,"valid recovery tap");
    }
    send(1);edges.clear();++publicationId;send(1);
    check(edges.empty()&&neptuneOemCurrent(),"same power republish keeps the existing hold");
    ++suspendSerial;send(1);
    check(edges.empty()&&!neptuneOemCurrent(),"power serial change invalidates old hold");
    for(unsigned round=0;round<2;++round){
        send(0);send(1);edges.clear();
        const auto oldToken=ns::feedbackToken();
        ++notification;
        check(!ns::current(oldToken)&&!ns::online(),"notification retires old report before the next generation");
        readerKnown=false;send(1);
        check(!neptuneOemCurrent()&&edges.empty(),"unknown publication cannot release held input");
        ++powerId;++suspendSerial;readerKnown=true;ns::invalidate();
        check(!inputHostWakePhysicalHandshakeReady(),"no HID handshake from registration alone");
        if(round==1)tickMs=(1ull<<32)+0xfffffffeull;
        g_lastPowerResumeCommitTick=tickMs;
        messageTime=static_cast<DWORD>(tickMs-1);
        send(0);
        check(!ns::online()&&!neptuneOemCurrent()&&edges.empty(),"queued pre-sleep neutral cannot arm a resumed shortcut");
        ++*messageTime;
        send(1);
        check(!ns::online()&&edges.empty(),"same tick as Ready is unordered");
        tickMs+=ns::maxAgeMs+1;
        messageTime=static_cast<DWORD>(tickMs-ns::maxAgeMs);
        send(0);
        check(!ns::online()&&edges.empty(),"processing cannot refresh an expired post-Ready neutral");
        messageTime=static_cast<DWORD>(tickMs+2);
        send(0);
        check(!ns::online()&&edges.empty(),"future queue tick cannot arm the shortcut");
        messageTime=static_cast<DWORD>(tickMs+1-ns::maxAgeMs);
        send(1);
        check(ns::online()&&!neptuneOemCurrent()&&edges.empty(),"exact age limit retains held source only");
        ++tickMs;
        check(!ns::online(),"queue age does not restart at dispatch");
        messageTime.reset();
        send(1);
        check(!ns::current(oldToken)&&ns::online()&&edges.empty()&&!neptuneOemCurrent(),
              "fresh Deck report restores source without reviving held shortcut");
    }
    send(0);auto previous=active;edges.clear();send(1,true,true);
    check(previous!=active&&edges==std::vector<uint64_t>{0},"invalid earlier report breaks continuity");
    queueBlocked=true;edges.clear();send(1);queueBlocked=false;send(1);
    check(edges.empty()&&!neptuneOemCurrent(),"refused queue cannot inherit held key");
    send(0);edges.clear();receive(&second,{},&packet,size);
    check(!neptuneOemCurrent()&&edges.empty(),"ambiguous device cannot release");
    neptuneShortcut::retire();ns::invalidate();
}
int main(){
    g_machineIdentity.systemProduct="GALILEO";
    check(!admit(),"conflicting DMI refused");
    check(!admit(false,true),"XInput marker cannot override DMI");
    check(fixtureSlots(true,false,7,0)==7&&inputHostCanCreateTargetWithoutPhysicalSource(),"non-Deck target path unchanged");
    g_machineIdentity.systemProduct.clear();
    runModel("JUPITER");
    runModel("GALILEO");
    dedicated("JUPITER");dedicated("GALILEO");
    std::cout<<"{\"passed\":true,\"checks\":"<<checks<<",\"opens\":"<<opens<<",\"closes\":"<<closes<<",\"reports\":"<<writes.size()<<"}\n";
}
