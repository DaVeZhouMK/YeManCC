#define YMCC_RADIAL_NATIVE_TEST 1
#include "../native/radial_overlay.h"
#include <iostream>

namespace ymcc::radial {
struct OverlayTestAccess {
 static void start(Overlay& o,int id,std::string nonce,bool presented=true){
  o.current=std::make_shared<Overlay::State>();o.current->id=id;o.current->nonce=std::move(nonce);
  o.current->ready=presented;o.current->feedbackOpened=presented;
 }
 static void arm(Overlay& o,const std::string& id,std::int64_t delta=5000){
  o.rememberFeedbackRequest(*o.current,{{"requestId",id},{"expiresAt",o.unixMilliseconds()+delta}});
 }
 static void armChoice(Overlay& o,const char* id,const char* field,const char* choice){
  Json intent={{"requestId",id},{"expiresAt",o.unixMilliseconds()+5000}};intent[field]=choice;
  o.rememberFeedbackRequest(*o.current,intent);
 }
 static void armMonitor(Overlay& o,const char* request,const char* item="monitor-secondary",int revision=12,bool enabled=true){
  o.current->payload={{"settings",{{"revision",12},{"pages",Json::array({
   {{"items",Json::array({{{"id","other"},{"action","windows.thisPc"},{"enabled",true}}})}},
   {{"items",Json::array({{{"id","monitor-secondary"},{"action","monitor.templates"},{"enabled",enabled}}})}}
  })}}}};
  o.rememberFeedbackRequest(*o.current,{{"requestId",request},{"expiresAt",o.unixMilliseconds()+5000},
   {"itemId",item},{"revision",revision},{"utilityChoice","B"},{"utilityRevision","monitor-source"}});
 }
 static void expire(Overlay& o){o.current->feedbackExpiresAt=o.unixMilliseconds()-1;}
 static void dismiss(Overlay& o){o.current->closing=true;}
 struct PadFixture {
  using State=Overlay::State;
  std::shared_ptr<State> current=std::make_shared<State>();
  std::vector<Json> packets;
  PadFixture(){current->ready=true;}
  bool permitted()const{return true;}
  void send(const std::shared_ptr<State>&,std::string_view event,const Json& data){
   if(event!="radial.gamepad")throw std::runtime_error("unexpected pad event");
   packets.push_back(data);
  }
#include "radial_pad.inc"
 };
};
}

namespace windowShowFixture {
using json=ymcc::radial::Json;
static HWND g_hwnd=nullptr,g_gameOverlaySurface=nullptr;
static bool g_ctrl=true,g_webviewReady=true,g_deferFirstShow=false,g_webviewRecoveryInProgress=false;
static std::uint64_t g_keyFeedbackWindowEpoch=30;
static struct {bool activeFlag=false;bool active()const{return activeFlag;}} g_gameOverlay;
static bool presented=false,mayShow=true,remainsPresented=true,epochChanges=false;
static int reads=0,shows=0,focuses=0;
static bool powerCurrent=true,revokeOnShow=false;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
 explicit PowerPolicyWriteScope(const json& args){
  if(args.at("powerScope")!=json::array({1,0,0})||args.at("powerPublicationRevision")!=1)
   throw PowerWriteAdmissionRejected{};
 }
 bool publicationCurrent()const{return powerCurrent;}
};
static bool gameOverlayMainPresented(HWND){++reads;return presented;}
static bool gameOverlaySurfacePrepareMainShow(){return mayShow;}
static BOOL modelIsIconic(HWND){return !presented;}
static void showWindowAnimated(HWND,int){++shows;presented=remainsPresented;if(epochChanges)++g_keyFeedbackWindowEpoch;if(revokeOnShow)powerCurrent=false;}
static bool refocusWebView(bool,void*,const std::function<bool()>* eligible=nullptr){
 if(eligible&&!(*eligible)())return false;
 ++focuses;return true;
}
static std::function<json(const json&)> handler;
static void ipc_on(std::string_view name,std::function<json(const json&)> callback){
 if(name!="window.show")throw std::runtime_error("unexpected command");
 handler=std::move(callback);
}
static void bind(){
#define IsIconic modelIsIconic
#include "window_show.inc"
#undef IsIconic
}
template<class Check> void test(Check check){
 bind();g_hwnd=reinterpret_cast<HWND>(1);presented=true;
 const json request={{"reportOrdinaryPresentation",true},{"powerScope",json::array({1,0,0})},{"powerPublicationRevision",1}};
 const json noStable={{"accepted",true},{"stableOrdinaryEpoch",nullptr}};
 check(handler(json::object())==true&&reads==0&&shows==1&&focuses==1,"Legacy show remains boolean, with no new reads");
 check(handler({{"reportOrdinaryPresentation",1}})==true&&reads==0,"Report flag must be boolean true");
 check(handler({{"reportOrdinaryPresentation",true}})==false&&reads==0,"Scoped presentation cannot synthesize a current permit");
 check(handler(request)==json{{"accepted",true},{"stableOrdinaryEpoch","30"}}&&reads==2,"Same ordinary window has a stable epoch");
 revokeOnShow=true;
 const auto beforeFocus=focuses;
 check(handler(request)==false&&focuses==beforeFocus,"Revoked presentation must not focus or publish success");
 powerCurrent=true;revokeOnShow=false;
 presented=false;
 check(handler(request)==noStable&&presented,"Restoring an ordinary window does not prove stable presentation");
 epochChanges=true;
 check(handler(request)==noStable&&g_keyFeedbackWindowEpoch==31,"An intervening window edge retires the epoch");
 epochChanges=false;remainsPresented=false;
 check(handler(request)==noStable&&!presented,"Window must still be presented at return");
 presented=remainsPresented=true;g_webviewRecoveryInProgress=true;
 check(handler(request)==noStable,"An ordinary window in recovery cannot prove stable presentation");
 g_webviewRecoveryInProgress=false;g_gameOverlay.activeFlag=true;
 check(handler(request)==noStable,"Game overlay cannot claim the ordinary window epoch");
 g_gameOverlay.activeFlag=false;g_gameOverlaySurface=g_hwnd;
 check(handler(request)==noStable,"Attached carrier cannot claim the ordinary window epoch");
 g_gameOverlaySurface=nullptr;mayShow=false;const int beforeShow=shows;
 check(handler(request)==false&&shows==beforeShow,"Refusal does not focus or show the window");
}
}

int main(){
 using namespace ymcc::radial;
 Overlay o;Config cfg;int cues=0,checks=0;
 std::wstring lastCue;
 cfg.keyFeedback=[&](std::wstring_view cue){lastCue=cue;++cues;};
 o.initialize(nullptr,std::move(cfg));
 const auto check=[&](bool ok,const char* label){if(!ok)throw std::runtime_error(label);++checks;};
 const auto result=[](std::string id,Json ok=true){return Json{{"requestId",std::move(id)},{"ok",std::move(ok)},{"feedbackProof","windows-accepted"}};};
 try{
  using Pad=OverlayTestAccess::PadFixture;
  constexpr WORD right=XINPUT_GAMEPAD_DPAD_RIGHT,left=XINPUT_GAMEPAD_DPAD_LEFT,up=XINPUT_GAMEPAD_DPAD_UP;
  constexpr WORD a=XINPUT_GAMEPAD_A,b=XINPUT_GAMEPAD_B;
  const auto direction=[](int x,int y,bool confirm){return Json{{"action","direction"},{"phase","down"},{"x",x},{"y",y},{"heldMs",0},{"confirm",confirm}};};
  {
   Pad pad;pad.pad(0,0,0,0,0,100);pad.pad(0,0,right|a,0,0,110);
   check(pad.packets==std::vector<Json>{direction(1,0,true)},"Fresh D-pad plus A must send the choice and confirm together");
   pad.pad(0,0,right,0,0,270);pad.pad(0,0,0,0,0,280);
   check(pad.packets.size()==1,"Holding and releasing a confirmed direction cannot execute again");
  }
  {
   Pad pad;pad.pad(0,0,0,0,0,100);pad.pad(0,0,right,0,0,110);
   pad.pad(0,0,up|a,0,0,120);
   check(pad.packets.size()==3&&pad.packets[1]==Json{{"action","direction-cancel"}}&&pad.packets[2]==direction(0,-1,true),"New direction retires the prior release candidate before A");
  }
  {
   Pad pad;pad.pad(0,0,0,0,0,100);pad.pad(0,0,right,0,0,110);pad.pad(0,0,a,0,0,120);
   check(pad.packets.size()==3&&pad.packets[1]==Json{{"action","direction-cancel"}}&&pad.packets[2]==Json{{"action","accept"}},"A on a simultaneous release confirms the selected item only once");
  }
  {
   Pad pad;pad.pad(0,0,0,0,0,100);pad.pad(0,0,right|left|a,0,0,110);
   check(pad.packets.empty(),"Opposing D-pad keys plus A have no target and cannot confirm the old selection");
   pad.pad(0,0,0,0,0,120);pad.pad(0,0,right|a|b,0,0,130);
   check(pad.packets==std::vector<Json>{Json{{"action","back"}}},"B still wins over a same-frame direction and A");
  }
  OverlayTestAccess::start(o,1,"first",false);
  OverlayTestAccess::arm(o,"unshown");
  check(o.result(1,"first",result("unshown"))&&cues==0,"Not presented");
  OverlayTestAccess::start(o,1,"first");
  check(o.result(1,"first",result("unrequested"))&&cues==0,"No matching request");
  OverlayTestAccess::arm(o,"current");
  check(!o.result(2,"first",result("current"))&&!o.result(1,"other",result("current"))&&cues==0,"Wrong owner");
  check(o.result(1,"first",result("wrong"))&&cues==0,"Wrong request");
  check(o.result(1,"first",result("current"))&&cues==1&&lastCue==L"DefaultOk","One accepted cue");
  check(o.result(1,"first",result("current"))&&cues==1,"Duplicate receipt");
  OverlayTestAccess::arm(o,"refused");
  check(o.result(1,"first",result("refused",false))&&o.result(1,"first",result("refused"))&&cues==1,"Refusal consumes request");
  OverlayTestAccess::arm(o,"saved");
  check(o.result(1,"first",{{"requestId","saved"},{"ok",true},{"saved",true}})&&o.result(1,"first",result("saved"))&&cues==1,"Saved-only result consumes request");
  OverlayTestAccess::arm(o,"nonBoolean");
  check(o.result(1,"first",result("nonBoolean",1))&&cues==1,"Positive receipt requires boolean true");
  OverlayTestAccess::arm(o,"expired");OverlayTestAccess::expire(o);
  check(o.result(1,"first",result("expired"))&&cues==1,"Late receipt");
  OverlayTestAccess::arm(o,"tooFar",6000);
  check(o.result(1,"first",result("tooFar"))&&cues==1,"Invalid expiry");
  OverlayTestAccess::arm(o,"closing");OverlayTestAccess::dismiss(o);
  check(!o.result(1,"first",result("closing"))&&cues==1,"Closing owner");
  o.shutdown();OverlayTestAccess::start(o,2,"second");
  check(!o.result(1,"first",result("closing"))&&o.result(2,"second",result("closing"))&&cues==1,"New owner cannot inherit a request");
  check(ymcc::keyfeedback::radialActionCue({{"cue","DefaultOk"}}).empty(),"Renderer cannot send confirmation");
  check(ymcc::keyfeedback::radialActionCue({{"cue","InnerTabs"}}).empty()&&ymcc::keyfeedback::radialActionCue({{"cue","ToggleOn"}}).empty(),"Renderer cannot send performance confirmation");
  const auto verify=[&](const char* id,const char* marker,bool saved,bool applied,const char* proof,std::wstring_view wanted){
   const int before=cues;
   OverlayTestAccess::arm(o,id);
   const Json data={{"requestId",id},{"ok",true},{"feedbackProof",marker},{"saved",saved},{"applied",applied},{"proof",proof}};
   check(o.result(2,"second",data)&&o.result(2,"second",data)&&cues==before+(wanted.empty()?0:1)&&(wanted.empty()||lastCue==wanted),id);
  };
  verify("mode","performance-mode-saved",true,false,"settings-commit",L"InnerTabs");
  verify("notSaved","performance-mode-saved",false,false,"unconfirmed",L"");
  verify("on","performance-switch-on-saved",true,false,"settings-commit",L"ToggleOn");
  verify("off","performance-switch-off-saved",true,false,"settings-commit",L"ToggleOff");
  verify("tdp","tdp-write-ack",true,true,"write-ack",L"DefaultOk");
  verify("notApplied","tdp-write-ack",true,false,"write-ack",L"");
  verify("wrongProof","tdp-write-ack",true,true,"settings-commit",L"");
  verify("fanPreset","fan-preset-saved",true,false,"settings-commit",L"DefaultOk");
  verify("fanPendingWithoutSave","fan-preset-saved",false,false,"settings-commit",L"");
  verify("inputChoice","input-choice-saved",true,false,"settings-commit",L"DefaultOk");
  verify("gyroOn","input-gyro-on-saved",true,false,"settings-commit",L"ToggleOn");
  verify("gyroOff","input-gyro-off-saved",true,false,"settings-commit",L"ToggleOff");
  verify("wrongInputProof","input-gyro-off-saved",true,false,"write-ack",L"");
  const auto monitorSaved=[](const char* id){return Json{{"requestId",id},{"ok",true},{"saved",true},
   {"proof","settings-commit"},{"feedbackProof","monitor-template-saved"},{"itemId","monitor-secondary"},
   {"utilityChoice","B"},{"utilityRevision","monitor-source"}};};
  const int priorMonitor=cues;
  OverlayTestAccess::arm(o,"unrelatedMonitor");
  check(o.result(2,"second",monitorSaved("unrelatedMonitor"))&&cues==priorMonitor,"A monitor proof cannot borrow an unrelated pending request");
  for(const auto* key:{"itemId","utilityChoice","utilityRevision"}){
   for(const bool omit:{true,false}){
    OverlayTestAccess::armMonitor(o,key);
    auto mismatched=monitorSaved(key);
    if(omit)mismatched.erase(key);else mismatched[key]="different";
    check(o.result(2,"second",mismatched)&&o.result(2,"second",monitorSaved(key))&&cues==priorMonitor,key);
   }
  }
  OverlayTestAccess::armMonitor(o,"wrongChoiceB");
  auto wrongChoice=monitorSaved("wrongChoiceB");wrongChoice["utilityChoice"]="A";
  check(o.result(2,"second",wrongChoice)&&cues==priorMonitor,"A different valid target is not the requested target");
  OverlayTestAccess::armMonitor(o,"wrongAction","other");
  auto wrongAction=monitorSaved("wrongAction");wrongAction["itemId"]="other";
  check(o.result(2,"second",wrongAction)&&cues==priorMonitor,"An A/B shaped intent on a different action has no monitor authority");
  OverlayTestAccess::armMonitor(o,"monitorDisabled","monitor-secondary",12,false);
  check(o.result(2,"second",monitorSaved("monitorDisabled"))&&cues==priorMonitor,"Disabled monitor item is silent");
  OverlayTestAccess::armMonitor(o,"oldMonitorModel","monitor-secondary",11);
  check(o.result(2,"second",monitorSaved("oldMonitorModel"))&&cues==priorMonitor,"Old wheel settings revision cannot authorize a monitor cue");
  OverlayTestAccess::armMonitor(o,"monitorReplaced");
  auto replaced=monitorSaved("monitorReplaced");replaced["proof"]="superseded";
  check(o.result(2,"second",replaced)&&cues==priorMonitor,"A superseded monitor commit stays silent");
  OverlayTestAccess::armMonitor(o,"wrongMonitorCue");
  check(o.result(2,"second",result("wrongMonitorCue"))&&cues==priorMonitor,"A monitor intent cannot produce a Windows confirmation");
  OverlayTestAccess::armMonitor(o,"monitorTemplate");
  check(o.result(2,"second",monitorSaved("monitorTemplate"))&&o.result(2,"second",monitorSaved("monitorTemplate"))&&
   cues==priorMonitor+1&&lastCue==L"InnerTabs","Exactly one genuine monitor receipt on a customized wheel page");
  const auto steam=[](const char* id,const char* choice){return Json{{"requestId",id},{"ok",true},{"feedbackOnly",true},{"proof","steam-shell-dispatch"},{"feedbackProof","steam-command-dispatched"},{"utilityChoice",choice}};};
  for(const auto* choice:{"start","bigpicture","stop"}){
   const int before=cues;OverlayTestAccess::armChoice(o,choice,"utilityChoice",choice);
   check(o.result(2,"second",steam(choice,choice))&&!o.result(2,"second",steam(choice,choice))&&cues==before+1&&lastCue==L"DefaultOk",choice);
   check(o.result(2,"second",{{"requestId",choice},{"ok",true},{"pending",true}})&&cues==before+1,"Steam UI result does not replay acceptance");
  }
  int before=cues;OverlayTestAccess::armChoice(o,"wrongChoice","utilityChoice","stop");
  check(!o.result(2,"second",steam("wrongChoice","start"))&&cues==before,"Steam choice must match the armed action");
  check(o.result(2,"second",{{"requestId","wrongChoice"},{"ok",false}})&&!o.result(2,"second",steam("wrongChoice","stop"))&&cues==before,"A terminal refusal consumes the Steam request");
  const auto progress=[](const char* id){return Json{{"requestId",id},{"ok",true},{"proof","fan-off-awaiting-release"},{"pending",true},{"saved",false},{"applied",false}};};
  const auto off=[](const char* id){return Json{{"requestId",id},{"ok",true},{"feedbackOnly",true},{"proof","fan-release-ack"},{"feedbackProof","fan-off-released"}};};
  OverlayTestAccess::armChoice(o,"fanOff","fanChoice","off");
  check(!o.result(2,"second",off("fanOff"))&&o.result(2,"second",progress("fanOff"))&&cues==before,"Fan OFF progress is silent and must arrive before release");
  check(o.result(2,"second",off("fanOff"))&&!o.result(2,"second",off("fanOff"))&&cues==++before&&lastCue==L"ToggleOff","Only one confirmed release plays OFF");
  OverlayTestAccess::armChoice(o,"fanLate","fanChoice","off");o.result(2,"second",progress("fanLate"));OverlayTestAccess::expire(o);
  check(!o.result(2,"second",off("fanLate"))&&cues==before,"Expired fan release is silent");
  OverlayTestAccess::armChoice(o,"fanPrior","fanChoice","off");o.result(2,"second",progress("fanPrior"));OverlayTestAccess::arm(o,"successor");
  check(!o.result(2,"second",off("fanPrior"))&&cues==before,"New intent retires the prior fan release");
  OverlayTestAccess::armChoice(o,"closedFan","fanChoice","off");o.result(2,"second",progress("closedFan"));OverlayTestAccess::dismiss(o);
  check(!o.result(2,"second",off("closedFan"))&&cues==before,"Closed or suspended wheel drops release");
  check(ymcc::keyfeedback::radialActionCue({{"cue","ToggleOff"}}).empty(),"Renderer cannot send gyro confirmation");
  windowShowFixture::test(check);
  std::cout<<"RADIAL_FEEDBACK_RECEIPT_OK "<<checks<<'\n';
 }catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
