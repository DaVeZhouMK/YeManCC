// Run one scenario per process. Use the production lease owner with a fake
// UI clock and an explicitly drained worker, without live Steam or devices.
#ifdef NDEBUG
#error This test requires assertions
#endif
#include <atomic>
#include <memory>
#include <cassert>
#include <iostream>
#include <json.hpp>
using json=nlohmann::json; using ULONGLONG=unsigned long long;using DWORD=unsigned;
ULONGLONG tick=10000,g_focusSessionSequence=1;
auto GetTickCount64(){return tick;}
int currentPowerGeneration(){return 1;}
enum class PowerLifecycle{Ready};
std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
std::atomic<int> g_inputHostVirtualIntentRevision{1};
std::atomic<bool> g_focusIsolationGameOpen{},g_exitRequested{},g_controllerFrontendIsolationEnabled{true},g_focusIsolationPrepared{true};
struct FocusLightIsolationTicket{int intent=1,power=1,sharedPower=1,logSerial=1;};
std::atomic<std::shared_ptr<const FocusLightIsolationTicket>> g_focusLightIsolationTicket;
bool focusLightNoGameQualified(ULONGLONG,const int*){return !g_focusIsolationGameOpen;}
bool focusLightIsolationCurrent(){return !g_focusIsolationGameOpen;}
bool radialHasInputOwner(){return false;}bool customSteamLibraryInputSuppressed(){return false;}
bool demand=true; std::string mode; bool gamepadUiOutputIsolationEligible(){return demand;}bool steamLightGamepadUiProbeCanIdle(){return true;}
std::string inputHostConfiguredPersona(){return "disabled";}
int g_hwnd=0,WM_LIGHT_ISOLATION_RECHECK=0;
json lastReceipt;
void PostMessageW(int,int,int,int){}
void appendNativeLifecycleLog(const char* name,json row){
 if(std::string_view(name)=="summon-light-gamepad")lastReceipt=std::move(row);
}
double sgNowEpoch(){return 0;}
namespace ymcc::deckymirror{std::string randomHex(int){return "test";}}
bool available=false,deck=true;int calls=0;
struct Session{int pid=0,created=1,account=1;std::wstring root=L"x";bool operator==(const Session&)const=default;};
struct Observer{Session sessionSnapshot(){return {available};}}g_steamSettingsObserver;
bool deckLightSteamSessionReady(){return deck&&available;}
std::string W2U(std::wstring){return "x";}
bool sleepSteamLiveProcessMatches(json,std::wstring){return available;}
std::function<void()> job;
bool poolSubmit(std::function<void()> f){assert(!job);job=f;return true;}
void run(){assert(job);std::exchange(job,{})(); }
json steamLiveRequest(int,json j,std::function<bool()> current){
 assert(current());
 ++calls;
 if(mode=="a8-replay"&&calls==3)return {{"ok",false},{"reason","live-action-cancelled"}};
 if(mode=="superseded")g_focusLightIsolationTicket.store(std::make_shared<FocusLightIsolationTicket>());
 if(mode=="bad-on")j["serial"]=999;
 if(!j.at("enabled").get<bool>())return {{"ok",true},{"enabled",false},{"releasing",mode=="drain"},
   {"pendingReleaseCount",mode=="pending"||mode=="drain"?1:0},
   {"scope",mode=="scope"?"other":"steam-gamepad-navigation"},{"serial",mode=="wrong"?999ULL:j.at("serial").get<unsigned long long>()}};
 return {{"ok",true},{"enabled",j.at("enabled")},{"scope","steam-gamepad-navigation"},{"remainingMs",2500},{"serial",j.at("serial")}};
}
#include "steam_light_gamepad_runtime.h"
int main(int argc,char** argv){
 if(argc!=2)return 2;
 mode=argv[1];deck=mode!="other";
 g_focusLightIsolationTicket.store(std::make_shared<FocusLightIsolationTicket>());
 auto ui=steamLightGamepadUiChanged;
 if(mode=="a8-replay"){
   deck=false;available=true;ui();run();
   tick+=1322;g_focusLightIsolationTicket.store({});ui();run();
   tick+=1006;g_focusLightIsolationTicket.store(std::make_shared<FocusLightIsolationTicket>());ui();run();
   tick+=132;g_focusLightIsolationTicket.store({});ui();run();
   tick+=684;
   const bool fallback=steamLightGamepadFallbackRequired();
   tick+=15;g_focusLightIsolationTicket.store(std::make_shared<FocusLightIsolationTicket>());ui();
   if(job)run();
   const bool accepted=g_steamLightGamepadLeaseState.load()->acknowledgedDeadline.load()>tick;
   std::cout<<mode<<" at +816ms fallback="<<fallback<<" subsequent ACK="<<accepted<<'\n';
   return fallback||!accepted?25:0;
 }
 if(mode=="superseded"||mode=="bad-on"){
   available=true;ui();run();
   if(lastReceipt.at("reason")=="navigation-released"||lastReceipt.at("enabled")==true||
      lastReceipt.at("acknowledged")==true||
      g_steamLightGamepadLeaseState.load()->acknowledgedDeadline.load())return 20;
   std::cout<<mode<<" PASS\n";return 0;
 }
 if(mode=="a8"||mode=="no-ack"||mode=="pending-off"||mode=="churn"||mode=="failed-retry"){
   // A8, 22:50:07.893 ON, 09.215 OFF, 10.221 new proof, 11.037 fallback.
   deck=false;available=mode!="no-ack";ui();run();
   const auto original=g_steamLightGamepadLeaseState.load()->initialDeadline;
   tick+=1322;
   if(mode!="churn"){
     g_focusLightIsolationTicket.store({});ui();
     if(mode!="pending-off")run();
   }
   tick+=1006;g_focusLightIsolationTicket.store(std::make_shared<FocusLightIsolationTicket>());ui();
   const auto renewed=g_steamLightGamepadLeaseState.load()->initialDeadline;
   const bool fresh=mode=="a8"||mode=="failed-retry";
   if(renewed!=(fresh?tick+3000:original))return 21;
   available=false;run();
   tick+=132;g_focusLightIsolationTicket.store({});ui();run();
   tick+=684;available=true;g_focusLightIsolationTicket.store(std::make_shared<FocusLightIsolationTicket>());ui();
   if(steamLightGamepadFallbackRequired()==fresh)return 22;
   if(fresh){
     available=mode=="a8";run();
     if(available&&!g_steamLightGamepadLeaseState.load()->acknowledgedDeadline.load())return 23;
     if(!available){tick=renewed;ui();if(!steamLightGamepadFallbackRequired())return 24;}
   }
   std::cout<<mode<<" PASS\n";return 0;
 }
 if(mode=="park"||mode=="spent"){
   ui();run();
   if(mode=="spent"){
     tick+=3000;ui();run();available=true;tick+=800;ui();available=false;run();
   }
   demand=false;ui();run();tick+=3100;available=true;demand=true;ui();
   if(job)run();
   ui();if(job)run();
   if((calls==1)!=(mode=="park"))return 11;
   std::cout<<mode<<" PASS\n";return 0;
 }
 if(mode=="wrong"||mode=="pending"||mode=="release"||mode=="scope"||mode=="drain"){
   available=true;ui();run();demand=false;ui();run();
   const bool settled=g_steamLightGamepadSettledSerial.load()==g_steamLightGamepadIntent.load()->serial;
   if(settled!=(mode=="release"))return 12;
   if(!settled){
     mode="release";
     tick+=750;ui();run();
     if(calls!=3||g_steamLightGamepadSettledSerial.load()!=g_steamLightGamepadIntent.load()->serial)return 13;
     mode=argv[1];
   }
   std::cout<<mode<<" PASS\n";return 0;
 }
 ui();run();tick+=3000;ui();assert(steamLightGamepadFallbackRequired());
 available=true;ui();assert(!g_steamLightGamepadIntent.load()->enabled);
 run();available=false;ui();assert(!job);
 tick+=750;available=true;
 if(mode=="refresh"||mode=="newIntent"){
   auto proof=std::make_shared<FocusLightIsolationTicket>();
   if(mode=="newIntent")++proof->intent;
   g_focusLightIsolationTicket.store(proof);
 }
 if(mode=="game")g_focusIsolationGameOpen=true;
 if(mode=="exit")g_exitRequested=true;
 if(mode=="changed")++g_focusSessionSequence;
 ui();
 if(mode=="late"||mode=="lost"||mode=="refresh"){
   assert(job&&g_steamLightGamepadIntent.load()->enabled);
   if(mode=="lost")available=false;
   run();
   if(mode!="lost")assert(calls==1&&g_steamLightGamepadLeaseState.load()->acknowledgedDeadline>tick);
   else{tick+=3000;ui();run();available=true;tick+=750;ui();assert(!job&&calls==0);}
 }else assert(!g_steamLightGamepadIntent.load()->enabled&&calls==0);
 std::cout<<mode<<" PASS\n";
}
