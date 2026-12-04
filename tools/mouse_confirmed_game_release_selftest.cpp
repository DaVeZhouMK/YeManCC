#include "mouse_mode_policy.h"
#include <iostream>
#include <stdexcept>

using namespace ymcc::mousePolicy;
using namespace std::chrono_literals;

static void check(bool condition,const char* reason){
 if(!condition)throw std::runtime_error(reason);
}

static void releaseDuringForegroundChurn(Mode mode,bool ymcc,bool exclusive){
 std::atomic<bool> game{false},active{false},failClose{true},retireDuringClose{false};
 std::atomic<unsigned> closes{0},refused{0},window{100};
 std::atomic<std::uint64_t> tick{0};
 const std::string backend=ymcc?"ymcc":"joyxoff";
 const auto observe=[&]{
  Context c;
  c.desktopOnly=ymcc;c.exclusiveDesktop=exclusive;c.exclusiveInput=exclusive?2:0;
  c.desktopBoundary=8;c.desktopSafety=9;c.desktopDeckToken=10;c.desktopInventory=11;
  c.gameRunning=game.load();
  c.window=c.gameRunning?++window:100u;
  c.desktopFocusEpoch=c.window;
  c.foregroundPending=c.gameRunning&&(c.window%2!=0);
  c.identityKnown=c.classificationKnown=!c.foregroundPending;
  c.desktop=!c.gameRunning;
  return c;
 };
 const auto apply=[&](bool on,const std::function<bool()>& current){
  if(!on&&game.load()&&retireDuringClose.exchange(false))game=false;
  const bool valid=current();
  if(!valid)++refused;
  const bool ok=valid&&(on||!failClose.load()||!game.load());
  if(valid&&!on)++closes;
  if(ok)active=on;
  return Json{{"ok",ok},{"on",active.load()},{"stateKnown",true},{"controlAllowed",true},{"backend",backend}};
 };
 Runtime policy;
 policy.start({observe,apply,{},[](const Json&){},[](const Json&){return true;},
  [&]{return std::chrono::steady_clock::time_point(std::chrono::milliseconds(tick.load()));}},Mode::Off);
 check(policy.set(mode).value("on",false),"enable-on-confirmed-desktop");
 const auto await=[&](const auto& pred,const char* reason){
  const auto deadline=std::chrono::steady_clock::now()+2s;
  while(!pred()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(2ms);
  check(pred(),reason);
 };
 const auto initial=closes.load();
 game=true;policy.wake();
 await([&]{const auto s=policy.state();return s.value("scene",std::string{})=="game"&&!s.value("ok",true);},
  "confirmed-game-release-starved-by-foreground-churn");
 check(closes==initial+1&&active,"first-close-attempt-while-game-confirmed");
 tick=999;
 const auto observed=window.load();policy.wake();
 await([&]{return window>observed;},"foreground-change-observed");
 // Let the worker finish that observation without advancing the retry clock.
 std::this_thread::sleep_for(20ms);
 check(closes==initial+1,"foreground-churn-must-not-refund-release-backoff");
 failClose=false;tick=1000;policy.wake();
 await([&]{const auto s=policy.state();return s.value("scene",std::string{})=="game"&&s.value("ok",false)&&!s.value("on",true);},
  "retry-confirms-release-through-unresolved-focus");
 check(closes==initial+2&&!active&&!refused,"same-game-release-owns-current-provider");
 game=false;policy.wake();
 await([&]{return active.load();},"desktop-restores-after-game");
 const auto beforeRetire=closes.load();
 retireDuringClose=true;game=true;policy.wake();
 await([&]{return refused.load()>0;},"lost-game-proof-cancels-unsubmitted-stop");
 check(active&&closes==beforeRetire,"stale-stop-cannot-close-current-provider");
 policy.stop();
}

int main(){
 try{
  for(const auto mode:{Mode::Auto,Mode::On}){
   releaseDuringForegroundChurn(mode,false,false);
   releaseDuringForegroundChurn(mode,false,true);
   releaseDuringForegroundChurn(mode,true,true);
  }
  std::cout<<"MOUSE_CONFIRMED_GAME_RELEASE PASS (6 cases)\n";
  return 0;
 }catch(const std::exception& e){
  std::cerr<<"MOUSE_CONFIRMED_GAME_RELEASE FAIL: "<<e.what()<<'\n';
  return 1;
 }
}
