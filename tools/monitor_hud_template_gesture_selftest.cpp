#define NOMINMAX
#define YMCC_MONITOR_NOTICE_NATIVE_TEST 1
#include "../native/monitor_desktop_hud.h"
#include <fstream>
#include <iostream>

using namespace ymcc::desktophud;
namespace screeninput = ymcc::screeninput;
namespace ymcc::desktophud {
struct CarrierTestAccess {
 static TemplateGesture& gesture(Carrier& c) { return c.current->templateGesture; }
 static huddrag::Gesture& drag(Carrier& c) { return c.current->drag; }
 static void finishPlacement(Carrier& c, Json started) {
  c.current->placementPower=std::move(started);c.finishPlacement(c.current);
 }
 static bool samePlacementPower(const Json& started, const Json& released) { return Carrier::samePlacementPower(started,released); }
 static void mouse(Carrier& c, screeninput::Phase phase, DWORD time) {
  auto s=c.current;
  if(!s->inputWindow||!IsWindowVisible(s->inputWindow))throw std::runtime_error("fixture input not visible");
  Carrier::inputEvent(s->inputWindow,{10,1,PT_MOUSE,phase,10.f,10.f,false,time,true},s.get());
 }
 static bool detachedPlacementRollsBack() {
  Carrier c;
  auto state=std::make_shared<Carrier::State>();
  auto& drag=state->drag;
  if(!drag.begin(1,false,15,15,0,0,100)||!drag.move(1,45,55,0,0,100,100).moved||
     !drag.end(1,45,55,110,false).commit)return false;
  c.finishPlacement(state);
  return !drag.position.placed&&!drag.unsettled();
 }
};
}

static void check(bool value, const char* name) {
 if (!value) throw std::runtime_error(name);
 std::cout << "PASS " << name << '\n';
}

static bool waitFor(const std::function<bool()>& condition, DWORD timeout = 5000) {
 const auto end = GetTickCount64() + timeout;
 do {
  MSG msg;
  while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
  if (condition()) return true;
  MsgWaitForMultipleObjects(0, nullptr, FALSE, 10, QS_ALLINPUT);
 } while (GetTickCount64() < end);
 return condition();
}

static void proofCases() {
 const Json down={{"powerScope",{8,3,4}},{"powerPublicationRevision",12}};
 const Json up={{"powerScope",{8,3,4}},{"powerPublicationRevision",13}};
 check(CarrierTestAccess::samePlacementPower(down,up), "new publication in the same power scope may complete the drag");
 for (const auto& scope : {Json{9,3,4},Json{8,4,4},Json{8,3,5},Json{8,3},Json(nullptr)}) {
  check(!CarrierTestAccess::samePlacementPower(down,Json{{"powerScope",scope}}), "different or malformed scope cannot complete the drag");
 }
 check(!CarrierTestAccess::samePlacementPower(Json::object(),up)&&!CarrierTestAccess::samePlacementPower(down,Json()), "missing scope is rejected without throwing");
 check(CarrierTestAccess::detachedPlacementRollsBack(), "refused release immediately rolls back uncommitted placement");
 TemplateGesture g;
 const auto first = g.issue(true, 20, 10, 100);
 g.cue = [] {};
 check(first == 21 && !g.issue(true, 20, 11, 101), "one proposal; no clock rollback or duplicate takeover");
 g.reject(first + 1);
 check(!g.consume(first + 1, first, true, 200) && !g.consume(first, first + 1, true, 200) &&
       !g.consume(first, first, false, 200) && g.pending == first, "receipt requires exact proposal, committed revision and target");
 auto cue = g.consume(first, first, true, 200);
 g.cancel(); // Gesture retirement during intentional redraw does not withdraw the accepted frame.
 check(cue && !g.consume(first, first, true, 201) && g.finish(first, 201) && !g.finish(first, 201), "valid proof is consumed exactly once and survives local redraw");
 const auto second = g.issue(false, first, 11, 300);
 g.cue = [] {};
 cue = g.consume(second, second, false, 310);
 g.withdraw();
 check(cue && !g.finish(second, 320), "genuine withdrawal after consumption suppresses delayed cue");
 const auto third = g.issue(true, second, 12, 400);
 g.cue = [] {};
 check(!g.consume(third, third, true, 6400) && g.issue(true, second, 12, 6400) > third, "expired proof cannot sound or hold the proposal slot");
 g.reject(g.pending);
 check(!g.pending && !g.issue(true, TemplateGesture::maxRevision, 0, 6500), "matching rejection releases the slot; never wrap the wire revision");
}

static void frameCases(const std::filesystem::path& fixture) {
 std::filesystem::create_directories(fixture / "html");
 std::ofstream(fixture / "html" / "hud-output.html") << R"HTML(<!doctype html><meta charset="utf-8"><script>
 const {hudId,nonce} = Object.fromEntries(new URLSearchParams(location.search));
 const post = (cmd,args) => chrome.webview.postMessage({id:1,cmd,args:{hudId:Number(hudId),nonce,...args}});
 chrome.webview.addEventListener('message', ({data:m}) => {
   if (m.event==='desktopHud.frame' && m.data.show) post('desktopHud.layout',{seq:m.data.seq,width:64,height:32,position:1});
 });
 post('desktopHud.ready',{});
 </script>)HTML";
 ComPtr<ICoreWebView2Environment> env;
 HRESULT ready = E_PENDING;
 check(SUCCEEDED(CreateCoreWebView2EnvironmentWithOptions(nullptr, (fixture / "profile").c_str(), nullptr,
  Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([&](HRESULT hr, ICoreWebView2Environment* value) -> HRESULT {
   ready = hr;env = value;return S_OK;
  }).Get())), "request private WebView2 environment");
 check(waitFor([&]{return ready != E_PENDING;}, 12000) && SUCCEEDED(ready) && env, "private WebView2 environment available");
 Carrier c;
 bool rendererReady = false;
 std::vector<Json> placements, templates;
 unsigned summons=0;
 screeninput::Runtime inputRuntime;
 Config config{};
 config.inputRuntime=&inputRuntime;
 const Json dragDown={{"powerScope",{8,3,4}},{"powerPublicationRevision",12}};
 Json dragUp={{"powerScope",{8,3,5}},{"powerPublicationRevision",13}};
 config.captureInteractionPower=[&]{return dragUp;};
 config.radialSummon=[&](int,int){++summons;};
 config.radialHoldEnabled=[] {return true;};
 config.radialHoldDuration=[] {return 500u;};
 const auto content = fixture / "html";
 config.serve = [&](ICoreWebView2* v) {
  ComPtr<ICoreWebView2_3> mappings;
  return SUCCEEDED(v->QueryInterface(IID_PPV_ARGS(&mappings))) && SUCCEEDED(mappings->SetVirtualHostNameToFolderMapping(L"app.localhost", content.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS));
 };
 config.notify = [&](const std::string& name, const Json& value) {
  if(name == "desktopHud.ready") rendererReady = true;
  if(name == "desktopHud.placement") placements.push_back(value);
  if(name == "desktopHud.template") templates.push_back(value);
 };
 c.initialize(env.Get(), std::move(config));
 const std::string nonce = "kf-template-native-fixture";
 const auto id = c.create(0, 0, nonce, true).at("id").get<int>();
 check(waitFor([&]{return rendererReady;}), "real carrier admits fixture renderer");
 unsigned long long seq = 0;
 auto frame = [&](bool toB, unsigned long long revision) {
  return Json{{"hudId",id},{"nonce",nonce},{"seq",++seq},{"expiresAt",wallNow()+6000},{"show",true},
   {"preferences",{{"ymccTemplate",toB?"B":"A"},{"ymccTemplateRevision",revision},{"ymcc",{{"layout",toB?"verticalLedger":"capsule"}}}}},
   {"data",{{"source","ymcc-uniform"}}}};
 };
 auto visible = [&]{return c.status().value("visible",false);};
 check(c.frame(id,nonce,frame(false,0)) && waitFor(visible), "original frame lays out and shows in real native carrier");
 auto& g = CarrierTestAccess::gesture(c);
 unsigned heard = 0;
 auto proposal = [&](bool toB, unsigned long long source) {
  const auto token = g.issue(toB, source, wallNow(), GetTickCount64());
  g.cue = [&]{++heard;};
  auto packet = frame(toB,token);packet["templateReceipt"] = token;
  return std::pair{token,packet};
 };
 auto [first, accepted] = proposal(true,0);
 check(first && c.frame(id,nonce,accepted) && heard == 1 && waitFor(visible), "exact committed frame confirms once despite real HWND relayout");
 check(!c.frame(id,nonce,accepted) && heard == 1, "old frame cannot replay success");
 auto [second, raced] = proposal(false,first);
 bool withdrawn = false;
 check(second && c.frame(id,nonce,raced,[&]{
  if(g.confirming && !withdrawn) { withdrawn = true;c.suspendForRadial(true);c.suspendForRadial(false); }
  return true;
 }) && withdrawn && heard == 1 && waitFor(visible), "real frame suppresses confirmation even if reentrant radial withdrawal resumes before output");
 auto [third, wrong] = proposal(true,second);
 wrong["templateReceipt"] = third+1;
 check(third && c.frame(id,nonce,wrong) && heard == 1, "wrong proof cannot confirm a valid data frame");
 check(waitFor(visible), "surface ready for placement tests");
 auto& drag=CarrierTestAccess::drag(c);
 auto move=[&]{return drag.begin(1,false,15,15,0,0,100)&&drag.move(1,45,55,0,0,100,100).moved;};
 check(move()&&drag.end(1,45,55,110,false).commit,"release prepares a placement preview on the real carrier");
 CarrierTestAccess::finishPlacement(c,dragDown);
 check(placements.empty()&&!drag.position.placed&&!drag.unsettled(), "late sleep notice withdraws the real carrier preview before the next frame");
 dragUp["powerScope"]=dragDown["powerScope"];
 check(move()&&drag.end(1,45,55,110,false).commit,"new release prepares a placement preview");
 CarrierTestAccess::finishPlacement(c,dragDown);
 check(placements.size()==1&&placements.back()["sourceTemplate"]=="B"&&placements.back()["sourceRevision"]==third&&
   placements.back()["sourcePlacement"]["dragRevision"]==0&&placements.back()["placement"]["dragX"]==.3&&
   placements.back()["powerScope"]==dragDown["powerScope"]&&placements.back()["powerPublicationRevision"]==13,
   "only the released placement carries the originating template and preimage");
 check(c.frame(id,nonce,frame(true,third))&&!drag.position.placed&&!drag.unsettled(),"no placement receipt rolls back the preview on the next original frame");
 check(move(),"a fresh placement can begin after rejection");
 auto competing=frame(true,third);competing["preferences"]["ymcc"].update(Json{{"dragRevision",0},{"dragLocked",true},{"dragX",.6},{"dragY",.7}});
 check(c.frame(id,nonce,competing)&&!drag.end(1,45,55,120,false).commit&&drag.position.locked&&drag.position.x==.6&&placements.size()==1,
   "same-revision authoritative change cancels in-flight drag without write");
 auto unlocked=frame(true,third);
 unlocked["preferences"]["ymcc"]["dragLocked"]=false;
 check(c.frame(id,nonce,unlocked)&&waitFor(visible),"real carrier reopens the drag input");
 g.reject(g.pending);
 const auto base=static_cast<DWORD>(GetTickCount64()-1500);
 const auto input=[&](screeninput::Phase phase,DWORD offset){CarrierTestAccess::mouse(c,phase,base+offset);};
 const auto tap=[&](DWORD offset){input(screeninput::Phase::Down,offset);input(screeninput::Phase::Up,offset+20);};
 const auto dragFrame=seq;
 input(screeninput::Phase::Down,10);
 check(drag.contact()&&drag.move(1,300,300,0,0,800,600).moved,"native pointer-down owns the drag");
 auto unchanged=frame(true,third);
 check(c.frame(id,nonce,unchanged)&&waitFor(visible)&&drag.contact(),"same placement preserves an active drag across a frame");
 input(screeninput::Phase::Up,40);
 check(placements.size()==2&&placements.back()["seq"]==dragFrame,"placement carries pointer-down frame after a newer frame is accepted");
 unchanged["seq"]=++seq;
 check(c.frame(id,nonce,unchanged)&&waitFor(visible),"original placement clears the drag preview");
 tap(100);
 dragUp["powerScope"]={8,3,6};
 tap(200);
 check(templates.empty(),"taps from different power scopes cannot switch template");
 const auto firstTapFrame=seq;
 ++dragUp["powerPublicationRevision"].get_ref<Json::number_integer_t&>();
 check(c.frame(id,nonce,frame(true,third))&&waitFor(visible),"a normal frame can advance between taps");
 tap(300);
 check(templates.size()==1&&templates.back()["powerScope"]==dragUp["powerScope"],"fresh taps in the same scope can switch template");
 check(templates.back()["seq"]==firstTapFrame,"the second tap cannot retag the first tap with a newer frame");
 input(screeninput::Phase::Down,400);
 dragUp["powerScope"]={8,3,7};
 input(screeninput::Phase::Up,950);
 check(summons==0,"late release cannot summon radial under a new power scope");
 input(screeninput::Phase::Down,960);input(screeninput::Phase::Up,1490);
 check(summons==1,"current long press can still summon radial");
 check(c.close(id,nonce), "exact fixture carrier closes");
}

int wmain(int argc, wchar_t** argv) {
 try {
  proofCases();
  if (argc == 2) {
   if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) throw std::runtime_error("fixture STA");
   struct Apartment { ~Apartment(){CoUninitialize();} } apartment;
   frameCases(std::filesystem::absolute(argv[1]));
  }
  return 0;
 } catch (const std::exception& e) { std::cerr << "FAIL " << e.what() << '\n';return 1; }
}
