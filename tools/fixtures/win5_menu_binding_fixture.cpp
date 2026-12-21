#define NOMINMAX
#include <windows.h>
#include <cstdint>
#include <mutex>
#include <atomic>
#include <array>
#include <cstdlib>
#include <iostream>
#include <utility>
#include <string>
#include "json.hpp"
#include "win5_menu_shortcut_policy.h"
using json=nlohmann::json;
using namespace ymcc::win5Menu;
static unsigned checks=0;
static void check(bool ok,const char* name){++checks;if(!ok){std::cerr<<"check "<<checks<<" "<<name<<"\n";exit(1);}}
static uint64_t tick=10000;
static int calls=0,captures=0,loads=0,refs=0,stops=0,lookup=0,registered=0;
static bool failClose=false,connected=true,rootMismatch=false,failDirect=false,fixtureFse=false,defer=false;
static uintptr_t fg=77;
static std::atomic<uint64_t> g_oemShortcutEdgeEpoch{8},g_win5MenuSourceRevision{1};
static std::atomic<bool> g_shortcutRecordingActive{},g_inputReleaseRequired{},g_win5MenuRuleDemand{true};
static bool g_shortcutRecordingAwaitNeutral=false;
static int g_shortcutRecordingMask=0,g_curW=0,g_curPad=0;
static std::mutex g_win5MenuProofMx,g_hidHidePhysicalIdentityMx;
static struct Proof {Source source;std::wstring path;int portKind;UsbId usb{0x045e,0x028e};}g_win5MenuUsbProof{{37044315,185,2,22,29,0,2,6},L"xusb",0};
static struct Identity {bool resolved;std::string baseContainerDevicePath,sourcePath;}g_hidHidePhysicalIdentity{true,"xusb","hid"};
namespace ymcc::sleeppower {
struct SharedPowerV1 {uint64_t generation,suspendSerial,observedNotificationSequence;};
static bool powerAdmitted(const SharedPowerV1& v){return v.generation!=0;}
}
#include "sample.inc"
static Win5MenuSample g_win5MenuSample{g_win5MenuUsbProof.source,Reading::Up};
static Source liveSource{};
static bool win5MenuSourceCurrent(const Source& s){return s.valid()&&s==(liveSource.valid()?liveSource:g_win5MenuUsbProof.source);}
static Route route=Route::Gpd;
static Route embeddedGuideRoute(){return route;}
static const char* embeddedGuideCode(){return codeFor(route);}
static bool win5MenuBoard(){return route!=Route::None;}
static bool gamepadUiInputEligible(){return true;}
static bool customSteamLibraryInputSuppressed(){return false;}
static bool radialHasInputOwner(){return false;}
static bool win5MenuActionSourceCurrent(const Source& s,uint64_t rev,uint64_t at,uintptr_t hwnd){return win5MenuSourceCurrent(s)&&rev==g_win5MenuSourceRevision&&at==tick&&hwnd==fg;}
static int gamepadShortcutRecordingMask(int,int){return 0;}
static int nativeOemKeyMask(bool){return 0;}
static void emitShortcutRecordingInput(const json& j){check(j["inputs"][0]["code"]==embeddedGuideCode() && j["released"]==true,"recorder id");++captures;}
static void win5MenuRecordingDiagnostic(const char*,const char*){}
static bool win5MenuDiagnosticEnabled(){return true;}
static unsigned rogClickReceipts=0;
static void appendNativeLifecycleLog(const char* event,const json& data){
 if(std::string_view(event)=="win5-menu-action" && data.value("keyId","")==rogKey){
  check(data.value("accepted",false)&&data.value("windowStage","")=="main-presentable","ROG Guide synchronous outcome");++rogClickReceipts;
 }
}
static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
static bool deviceInterfaceUsbInstance(const wchar_t* p,std::wstring& id){id=rootMismatch&&std::wstring_view(p)==L"hid"?L"bad":L"embedded";return true;}
struct Rule {uint64_t requiredMask=shortcutBit;std::string trigger="press";};
static Rule g_nativeKeyboardShortcuts[2];
struct Tokens {uint64_t requiredMask=0,win5MenuRevision=0,win5MenuTick=0;uintptr_t win5MenuForeground=0;Source win5MenuSource;};
static Tokens oemProducerTokensFor(uint64_t){return {};}
static bool nativeKeyboardShortcutDispatch(const Rule&,uint64_t epoch,int,int,const Tokens& t,int,const char** stage){
 check((stage!=nullptr)==(route==Route::XboxAlly),"only ROG Guide requests a window stage");
 if(stage)*stage="main-presentable";
 check(epoch==g_oemShortcutEdgeEpoch&&t.requiredMask==shortcutBit&&win5MenuActionSourceCurrent(t.win5MenuSource,t.win5MenuRevision,t.win5MenuTick,t.win5MenuForeground),"tokens");
 ++calls;return true;
}
using Job=void(*)();
static Job work=nullptr;
static bool gamepadSerialSubmit(Job job){check(!work,"coalesced");if(defer)return false;work=job;return true;}
static void drain(){if(work)std::exchange(work,nullptr)();}
namespace ymccBackgroundUi {static bool fseActive(){return fixtureFse;}}
using GameInputSystemButtons=unsigned;
using GameInputCallbackToken=uint64_t;
constexpr unsigned GameInputSystemButtonGuide=1,GameInputKindGamepad=4,GameInputDeviceConnected=1;
struct Info {unsigned vendorId=0x045e,productId=0x028e,supportedInput=4;} fixtureInfo;
struct IGameInputDevice {Info* GetDeviceInfo(){return &fixtureInfo;}unsigned GetDeviceStatus(){return connected?1:0;}} pad,foreignPad;
using Callback=void(CALLBACK*)(uint64_t,void*,IGameInputDevice*,uint64_t,unsigned,unsigned);
static Callback callback=nullptr;
static void* cookie=nullptr;
struct IGameInput {
 uint64_t GetCurrentTimestamp(){return tick*1000;}
 HRESULT FindDeviceFromPlatformString(const wchar_t* p,IGameInputDevice** out){
  ++lookup;
  if(failDirect&&std::wstring_view(p)==L"xusb")return E_FAIL;
  *out=&pad;return S_OK;
 }
 HRESULT RegisterSystemButtonCallback(IGameInputDevice* d,unsigned btn,void* c,Callback cb,uint64_t* token){
  check(d==&pad&&btn==1&&!callback,"scoped registration");++registered;cookie=c;callback=cb;*token=77;return S_OK;
 }
 void StopCallback(uint64_t t){check(t==77,"stop token");++stops;}
 bool UnregisterCallback(uint64_t t,uint64_t){check(t==77,"unregister token");if(failClose)return false;callback=nullptr;return true;}
} apiPort;
namespace Microsoft::WRL {template<class T>struct ComPtr {
 T* value=nullptr; T* Get(){return value;} T** GetAddressOf(){return &value;}T** ReleaseAndGetAddressOf(){value=nullptr;return &value;}
 explicit operator bool(){return value!=nullptr;} T* operator->(){return value;}void Reset(){value=nullptr;}
};}
static HRESULT WINAPI GameInputCreate(IGameInput** a){*a=&apiPort;return S_OK;}
#define LoadLibraryExW(a,b,c) (++loads,++refs,reinterpret_cast<HMODULE>(1))
#define GetProcAddress(a,b) (&GameInputCreate)
#define FreeLibrary(a) do { (void)(a); --refs; } while(false)
#define GetTickCount64() tick
#define GetForegroundWindow() reinterpret_cast<HWND>(fg)
#include "gpd_menu_fse.h"
static unsigned observed=0;
static void nativeOneXOemObserve(uint64_t mask,const char* via,const ymcc::sleeppower::SharedPowerV1* scope){
 check(!mask&&route==Route::XboxAlly&&std::string_view(via)=="rog-embedded-guide"&&scope&&
       g_win5MenuSample.source.matchesPower(scope->generation,scope->suspendSerial,scope->observedNotificationSequence),"ROG preview scope");
 ++observed;
}
#include "consume.inc"

static unsigned g_xinputSemanticSlot=0,g_xinputVirtualEndpointMask=0,g_xinputSlotUnknownMask=0;
static unsigned g_xinputSlotIdentityResolvedEpoch[4]{2};
struct Feedback {
 struct Sample {uint64_t episode;bool valid,legacyFallback;};
 bool valid=true,legacy=false;
 Sample capture(unsigned,uint64_t){return {liveSource.valid()?liveSource.episode:g_win5MenuUsbProof.source.episode,valid,legacy};}
 std::wstring_view physicalPath(unsigned,uint64_t){return L"xusb";}
} g_xinputFeedbackIdentity[4];
static void win5MenuConfirmUsbAsync(const Source&,std::wstring_view){}
#include "publish.inc"
static void readMenu(int dt=20){tick+=dt;win5MenuShortcutConsume();}
static void edge(bool down,IGameInputDevice* p=&pad,uint64_t age=0){tick+=10;check(callback!=nullptr,"no registration");callback(77,cookie,p,tick*1000-age,down?1:0,down?0:1);}
static void tap(){edge(true);readMenu();edge(false);readMenu();}
// Feed the production read-side ownership code separately from the UI sample.
// No USB access, FSE platform call, new worker, or callback from this read.
static std::atomic<uint64_t> g_inputHostVirtualIntentRevision{22};
static bool busGuide(bool stable=true){
 const bool live=true,g_xinputSpecialButton=true,rogRawInputSubstitution=false,publishUi=false;
 const bool usedCommonHid=false,usedPhysicalReader=false;
 const char* inputSource="xinput";
 const unsigned g_xinputPrimarySlot=0;
 const DWORD admittedMask=1;
 struct {unsigned sequence=0;} commonHidRead;
 struct {WORD wButtons=0x1000;} busPad;
 const auto diagnosticReadPower=liveSource.power;
 const unsigned diagnosticReadTopology=static_cast<unsigned>(liveSource.topology),diagnosticReadIdentity=static_cast<unsigned>(liveSource.identity);
 const ymcc::sleeppower::SharedPowerV1 diagnosticReadSharedPower{liveSource.power,liveSource.suspendSerial,liveSource.notificationSequence};
 const uint64_t probeNow=++tick;
 const struct {bool readContextStable;} statusSourceWindow{stable};
 #define pad busPad
 #include "ownership.inc"
 #undef pad
 const auto buttons=physicalButtons(busPad.wButtons,true,false,rogGuideOwned&&stable);
 check((buttons&~0x0400)==0x1000,"A preserved");
 return !(buttons&0x0400);
}
static void testPendingGuide(){
 using Probe=Win5GuideProbe;
 route=Route::XboxAlly;
 g_win5MenuRuleDemand=true;
 liveSource={37044315,185,2,22,29,0,2,6};
 auto sample=[](Probe level){
  std::array<Win5GuideRead,4> reads{};reads[0].status=level;
  win5MenuPublishSample(true,reads,{37044315,2,6},37044315,185,2,22,1);
  readMenu();drain();
 };
 auto prime=[&](unsigned product=0x1b4cu,Probe initial=Probe::Up){
  g_win5MenuUsbProof={};
  sample(initial);
  check(!g_win5MenuSample.source.valid()&&!callback,"no listener or authority before confirmation");
  g_win5MenuUsbProof={liveSource,L"xusb",0,{0x0b05u,product}};
  fixtureInfo.vendorId=0x0b05;fixtureInfo.productId=product;
 };
 for(bool fse:{false,true})for(unsigned product:{0x1b4cu,0x1abeu}){
  fixtureFse=fse;
  for(bool alreadyUp:{false,true}){
   const int before=calls;
   prime(product);
   check(busGuide()&&busGuide()&&before==calls,"only filter, do not dispatch on BUS");
   sample(alreadyUp?Probe::Up:Probe::Down);
   check(calls==before+(alreadyUp?1:0),"use real first DOWN and actual release");
   sample(Probe::Up);sample(Probe::Up);
   check(calls==before+1,"one action after USB confirmation");
   sample(Probe::Down);check(busGuide(),"steady state still filters");sample(Probe::Up);
   check(calls==before+2,"steady state one action");
   sample(Probe::Up);
   const int prior=calls;
   tick+=7;
   check(busGuide()&&busGuide()&&calls==prior,"steady UI gap filters, no BUS dispatch");
   sample(Probe::Up);sample(Probe::Up);
   check(calls==prior+1,"steady BUS-only DOWN plus real UI release fires once");
   check(busGuide(),"BUS down before held UI level");sample(Probe::Down);
   check(calls==prior+1,"held UI level is not release");
   sample(Probe::Up);sample(Probe::Up);
   check(calls==prior+2,"BUS plus UI held becomes one press");
   if(fse){
    check(busGuide(),"BUS before callback");edge(true);edge(false);sample(Probe::Up);sample(Probe::Up);
    check(calls==prior+3,"coalesce callback and BUS down");
    check(busGuide(),"BUS pending delayed callback");sample(Probe::Up);
    edge(true,&pad,26000);edge(false,&pad,22000);sample(Probe::Up);
    check(calls==prior+4,"late callback pair cannot replay BUS click");
   }
   const int guard=calls;
   sample(Probe::Up);check(busGuide(),"physical press before focus loss");++fg;sample(Probe::Up);
   sample(Probe::Up);check(busGuide(),"physical press before rebind");++g_oemShortcutEdgeEpoch;sample(Probe::Up);
   sample(Probe::Up);check(busGuide(),"physical press before missing ordinal");sample(Probe::OrdinalFailed);sample(Probe::Up);
   sample(Probe::Up);check(busGuide(),"physical press before missing device");sample(Probe::CanonicalFailed);sample(Probe::Up);
   sample(Probe::Up);check(!busGuide(false),"inconsistent BUS read");sample(Probe::Up);
   sample(Probe::Up);check(busGuide(),"physical press before long sampling gap");tick+=ShortPress::maximumSampleGapMs;sample(Probe::Up);
   sample(Probe::Up);++fg;check(busGuide(),"Guide while focus is elsewhere");--fg;sample(Probe::Up);
   sample(Probe::Up);g_inputReleaseRequired=true;check(busGuide(),"Guide under release barrier");g_inputReleaseRequired=false;sample(Probe::Up);
   sample(Probe::Up);g_shortcutRecordingActive=true;check(busGuide(),"Guide during recording");g_shortcutRecordingActive=false;sample(Probe::Up);
   check(calls==guard,"no stale, detached, foreground, recording or release-barrier replay");
  }
  const int before=calls;
  prime(product);sample(Probe::Down);sample(Probe::Up);
  check(calls==before+1,"confirmed first UI down uses real pending neutral");
  prime(product,Probe::Down);check(!busGuide(),"held before USB is not a fresh press");
  sample(Probe::Down);sample(Probe::Up);
  check(calls==before+1,"no invented neutral");
 }
 fixtureFse=false;
 const int before=calls;
 auto& usb=g_win5MenuUsbProof;
 prime();usb.portKind=1;check(!busGuide(),"external port");
 prime();usb.portKind=-1;check(!busGuide(),"unknown port");
 prime();usb.path=L"other";check(!busGuide(),"different path");
 prime();usb.usb={0x045e,0x028e};check(!busGuide(),"different family");
 prime();usb.source.episode++;check(!busGuide(),"old episode");
 prime();usb.source.notificationSequence++;check(!busGuide(),"obsolete notification");
 prime();usb.source.suspendSerial++;check(!busGuide(),"obsolete sleep");
 prime();usb.source.identity++;check(!busGuide(),"changed identity");
 prime();usb.source.slot++;check(!busGuide(),"different slot");
 prime();usb.source.power++;check(!busGuide(),"different power");
 prime();usb.source.topology++;check(!busGuide(),"different topology");
 prime();usb.source.intent++;check(!busGuide(),"other virtual intent");
 prime();g_xinputSlotUnknownMask=1;check(!busGuide(),"unknown slot");g_xinputSlotUnknownMask=0;
 prime();g_xinputVirtualEndpointMask=1;check(!busGuide(),"virtual slot");g_xinputVirtualEndpointMask=0;
 prime();g_xinputFeedbackIdentity[0].valid=false;check(!busGuide(),"invalid feedback");g_xinputFeedbackIdentity[0].valid=true;
 prime();g_xinputFeedbackIdentity[0].legacy=true;check(!busGuide(),"pathless provider");g_xinputFeedbackIdentity[0].legacy=false;
 prime();++fg;check(!busGuide(),"foreground changed");
 prime();++g_oemShortcutEdgeEpoch;check(!busGuide(),"rule changed");
 prime();g_win5MenuRuleDemand=false;check(!busGuide(),"no rule");g_win5MenuRuleDemand=true;
 prime();g_shortcutRecordingActive=true;check(!busGuide(),"recorder");g_shortcutRecordingActive=false;
 prime();g_inputReleaseRequired=true;check(!busGuide(),"reset barrier");g_inputReleaseRequired=false;
 prime();tick+=ShortPress::maximumSampleGapMs;check(!busGuide(),"expired");
 prime();check(!busGuide(false),"unstable read");sample(Probe::Up);
 prime();check(busGuide(),"down before losing foreground");++fg;sample(Probe::Up);
 prime();check(busGuide(),"down before rule change");++g_oemShortcutEdgeEpoch;sample(Probe::Up);
 prime();check(busGuide(),"down before FSE change");fixtureFse=true;sample(Probe::Up);fixtureFse=false;
 prime();check(busGuide(),"down before invalid sample");sample(Probe::CanonicalFailed);sample(Probe::Up);
 prime();check(busGuide(),"down before lost ordinal");sample(Probe::OrdinalFailed);sample(Probe::Up);
 prime();check(busGuide(),"down before timeout");tick+=ShortPress::maximumSampleGapMs;sample(Probe::Up);
 check(calls==before,"no action after loss or replacement");
 g_win5MenuRuleDemand=false;readMenu();drain();
}
int main(){
 readMenu();check(!work&&!loads,"desktop zero GameInput");
 g_win5MenuSample.reading=Reading::Down;readMenu();g_win5MenuSample.reading=Reading::Up;readMenu();check(calls==1,"desktop");
 fixtureFse=true;readMenu();readMenu();drain();readMenu();check(callback&&loads==1&&refs==1,"Xbox-mode active");
 tap();check(calls==2,"virtual on Guide");
 edge(true,&foreignPad);readMenu();edge(false,&foreignPad);readMenu();check(calls==2,"foreign pad");
 edge(true,&pad,130000);edge(false);readMenu();check(calls==2,"late down");
 edge(true);readMenu();++fg;edge(false);readMenu();check(calls==2,"focus lost");
 edge(true);readMenu();++g_oemShortcutEdgeEpoch;edge(false);readMenu();check(calls==2,"rule retired");
 edge(true);readMenu();g_win5MenuSample.source.intent=26;g_win5MenuUsbProof.source=g_win5MenuSample.source;readMenu();edge(false);drain();readMenu();check(calls==2,"pre-switch release");
 tap();check(calls==3,"virtual off Guide");
 g_shortcutRecordingActive=true;readMenu();tap();check(calls==3&&captures==1,"only recorder");
 g_shortcutRecordingActive=false;g_win5MenuRuleDemand=false;readMenu();edge(true);drain();check(!callback&&!refs,"rule removal retires listener");
 g_win5MenuRuleDemand=true;g_win5MenuUsbProof.portKind=1;readMenu();drain();check(!callback&&!refs,"external port denied");
 g_win5MenuUsbProof.portKind=0;failDirect=true;rootMismatch=true;readMenu(30001);drain();check(!refs&&!callback,"wrong HID root");
 rootMismatch=false;readMenu(30001);drain();check(refs==1&&callback,"same-root HID");
 readMenu();edge(true);edge(false);readMenu();check(calls==4,"short press between samples");
 edge(true);readMenu();g_inputReleaseRequired=true;readMenu();failClose=true;drain();check(refs==1,"retain if cancellation incomplete");
 failClose=false;readMenu(300);drain();check(!refs&&!callback,"successful retry releases");
 g_inputReleaseRequired=false;readMenu();drain();readMenu();edge(true);readMenu();fixtureFse=false;readMenu();drain();check(!refs&&calls==4,"leaving FSE while held");
 fixtureFse=true;readMenu();drain();readMenu();tap();check(calls==5,"reentry");
 g_win5MenuRuleDemand=false;readMenu();drain();check(!refs&&!callback,"retire old source");
 for(auto family:{Route::Gpd,Route::XboxAlly,Route::OneX2})for(bool virt:{false,true}){
  route=family;
  auto& proof=g_win5MenuUsbProof;
  proof.source.intent+=virt?2:1;
  proof.usb=family==Route::XboxAlly?UsbId{0x0b05,virt?0x1abeu:0x1b4cu}:UsbId{0x045e,0x028e};
  fixtureInfo.vendorId=proof.usb.vid;fixtureInfo.productId=proof.usb.pid;
  std::array<Win5GuideRead,4> reads{};
  using Probe=Win5GuideProbe;
  auto sample=[&](Probe p,bool demand=true,DWORD admitted=1){
   reads[0].status=p;
   win5MenuPublishSample(demand,reads,{37044315,2,6},37044315,185,2,proof.source.intent,admitted);
   readMenu();drain();
  };
  g_win5MenuRuleDemand=true;fixtureFse=false;failDirect=false;
  int previous=calls;
  sample(Probe::Up);sample(Probe::Down);sample(Probe::Up);
  check(calls==previous+1&&!callback,"desktop physical route");
  fixtureFse=true;
  for(auto invalid:{Probe::NotPolled,Probe::CanonicalFailed}){
   sample(invalid);check(!callback&&!g_win5MenuSample.source.valid(),"physical sample required");
  }
  g_xinputVirtualEndpointMask=1;sample(Probe::OrdinalFailed);check(!callback,"reject virtual");
  g_xinputVirtualEndpointMask=0;g_xinputSlotUnknownMask=1;sample(Probe::OrdinalFailed);check(!callback,"reject unknown");
  g_xinputSlotUnknownMask=0;sample(Probe::Up,true,0);check(!callback,"reject unselected");
  ++fixtureInfo.productId;sample(Probe::OrdinalFailed);check(!refs&&!callback,"wrong callback PID");--fixtureInfo.productId;
  sample(Probe::Up,false);check(!callback,"no demand");
  sample(Probe::OrdinalUnavailable);check(callback&&refs==1,"live canonical source still binds");
  tick+=5;tap();check(calls==previous+2,"complete callback without ordinal");
  sample(Probe::OrdinalFailed);tap();check(calls==previous+3,"complete callback after ordinal failure");
  edge(true);sample(Probe::CanonicalFailed);check(!callback&&!refs&&calls==previous+3,"canonical failure cancels");
  sample(Probe::Up);edge(true);sample(Probe::Down);edge(false);sample(Probe::Up);
  check(calls==previous+4,"same tap via two APIs");
  int was=captures;g_shortcutRecordingActive=true;sample(Probe::Up);tap();
  check(captures==was+1&&calls==previous+4,"model code recorded without dispatch");
  g_shortcutRecordingActive=false;g_win5MenuRuleDemand=false;readMenu();drain();
  check(!callback&&!refs,"no listener when disabled");
  const auto beforeObserver=observed;
  sample(Probe::Up);sample(Probe::Down);sample(Probe::Up);sample(Probe::Up);
  check(!callback&&!refs&&calls==previous+4&&captures==was+1,"preview has no callback or dispatch authority");
  check(observed==beforeObserver+(family==Route::XboxAlly?1u:0u),"unbound ROG physical Guide counted once");
  g_xinputVirtualEndpointMask=1;sample(Probe::Down);sample(Probe::Up);g_xinputVirtualEndpointMask=0;
  check(observed==beforeObserver+(family==Route::XboxAlly?1u:0u),"virtual Guide never counted");
 }
 check(rogClickReceipts>0,"Guide actions observed for ROG");
 testPendingGuide();
 gpdMenuFse::shutdown();check(!refs&&!callback,"shutdown");
 std::cout<<checks<<" checks; dispatch="<<calls<<" record="<<captures<<" loads="<<loads<<" registrations="<<registered<<" handles="<<refs<<"\n";
}

