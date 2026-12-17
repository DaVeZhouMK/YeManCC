// Offline cross-consumer test. Build with native/ and deps/json/ on the include path.
#define YMCC_LOCATION_SHARE_TEST
#include "fixtures/screen_touchpads_visibility_cases.inc"
static unsigned checks=0;
static void need(bool b){++checks;if(!b){std::cerr<<"failed "<<checks<<std::endl;exit(2);}}
static unsigned hudCalls=0;
static void notifyHud(void*,DWORD,HWND,HWND,HWND) noexcept {++hudCalls;}
int main(){
 namespace vf=visibilityfixture;
 using namespace ymcc::hudstack;
 attachOwnerLocation=&LocationWatch::attach;detachOwnerLocation=&LocationWatch::detach;
 int obj=0;
 for(int first=0;first<2;first++)for(int last=0;last<2;last++){
  resetVisibilityFixture();vf::now=100;
  Watch w,b;const auto before=vf::created;
  if(first)need(w.start(&obj,notifyHud));else syncOwnerVisibility();
  need(vf::current&&vf::created==before+1);
  vf::now=150;
  if(first)syncOwnerVisibility();else need(w.start(&obj,notifyHud));
  need(ownerVisibilityActive()&&vf::created==before+1);
  consumeVisibility();
  auto fire=[&](DWORD time,LONG obj,HWINEVENTHOOK h){vf::deliver(h,EVENT_OBJECT_LOCATIONCHANGE,vf::foreground,obj,CHILDID_SELF,0,time);};
  auto old=vf::current;hudCalls=0;auto pads=ownerVisibilityEvents;
  fire(123,OBJID_WINDOW,old);
  need(hudCalls==unsigned(first)&&ownerVisibilityEvents==pads+!first);
  hudCalls=0;pads=ownerVisibilityEvents;
  for(unsigned i=0;i<1000;i++)fire(150,OBJID_CURSOR,old);
  need(!hudCalls&&ownerVisibilityEvents==pads);
  fire(151,OBJID_WINDOW,old);
  need(hudCalls==1&&ownerVisibilityEvents==pads+1);
  need(b.start(&obj,notifyHud));fire(152,OBJID_WINDOW,old);
  need(hudCalls==3&&ownerVisibilityEvents==pads+2);b.reset();
  if(last)stopOwnerVisibility();else w.reset();
  need(vf::current==old);fire(153,OBJID_WINDOW,old);
  need(hudCalls==3+last&&ownerVisibilityEvents==pads+2+!last);
  w.reset();stopOwnerVisibility();
  need(!vf::current&&vf::created==vf::freed);
  need(w.start(&obj,notifyHud));hudCalls=0;fire(155,OBJID_WINDOW,old);
  need(!hudCalls);w.reset();
 }
 for(unsigned failAt=1;failAt<=6;failAt++){
  resetVisibilityFixture();Watch w;vf::fail=vf::hookCalls+failAt;
  need(!w.start(&obj,notifyHud));need(!vf::current);vf::fail=0;
  need(w.start(&obj,notifyHud));w.reset();need(!vf::current);
 }
 for(unsigned failAt=1;failAt<=5;failAt++){
  resetVisibilityFixture();vf::fail=vf::hookCalls+failAt;syncOwnerVisibility();
  need(!ownerVisibilityActive()&&!vf::current);vf::fail=0;syncOwnerVisibility();
  need(ownerVisibilityActive());stopOwnerVisibility();need(!vf::current);
 }
 for(auto delay:{100ull,0x80000000ull,0x100000000ull,0x180000000ull}){
  resetVisibilityFixture();Watch w;vf::now=0xfffffff0ull;
  syncOwnerVisibility();need(w.start(&obj,notifyHud));hudCalls=0;
  vf::deliver(vf::current,EVENT_OBJECT_LOCATIONCHANGE,vf::foreground,OBJID_WINDOW,0,0,0xffffff00u);
  need(hudCalls==0);vf::now+=delay;
  vf::deliver(vf::current,EVENT_OBJECT_LOCATIONCHANGE,vf::foreground,OBJID_WINDOW,0,0,DWORD(vf::now));
  need(hudCalls==1);stopOwnerVisibility();w.reset();need(!vf::current);
 }
 need(vf::created==vf::freed);
 std::cout<<checks<<" checks, registrations "<<vf::created<<" releases "<<vf::freed<<std::endl;
}
