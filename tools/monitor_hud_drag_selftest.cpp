#include "monitor_hud_drag.h"
#include "json.hpp"
#include <iostream>
using namespace ymcc::huddrag;
int main(){nlohmann::json cases=nlohmann::json::array();bool ok=true;auto check=[&](const char* n,bool b){cases.push_back({{"name",n},{"ok",b}});ok&=b;};
const nlohmann::json originalPower={{"powerScope",{1,2,3}},{"powerPublicationRevision",7}};
check("gesture retains its original power publication",sameGesturePowerPublication(originalPower,originalPower));
auto laterPower=originalPower;laterPower["powerPublicationRevision"]=8;
check("same sleep scope cannot reauthorize an earlier gesture",!sameGesturePowerPublication(originalPower,laterPower));
laterPower=originalPower;laterPower["powerScope"][2]=4;
check("new sleep notification denies an earlier gesture",!sameGesturePowerPublication(originalPower,laterPower));
laterPower=originalPower;laterPower.erase("powerPublicationRevision");
check("missing publication cannot authorize a gesture",!sameGesturePowerPublication(laterPower,originalPower)&&!sameGesturePowerPublication(laterPower,laterPower));
laterPower=originalPower;laterPower["powerPublicationRevision"]=7.0;
check("malformed publication does not compare equal",!sameGesturePowerPublication(originalPower,laterPower));
for(bool touch:{false,true}){
 for(int width:{720,800,1080,1280,1920,2560}){
   const int height=width<1280?1280:672,left=-width,top=36,w=width*7/8,h=97;
   Gesture edge;
   edge.begin(7,touch,left+31,top+14,left,top,1);
   edge.move(7,left+51,top+34,left,top,width-w,height-h,w,h);
   auto up=edge.release(7,left+width-w+31,top+height-h+14,80,false,500,left,top,width,height,w,h);
   check("last UP reaches both edges",up.commit&&placedAxis(edge.position.x,width,w)==width-w&&placedAxis(edge.position.y,height,h)==height-h);
   check("edge follows rotation and smaller template",placedAxis(edge.position.x,height,208)==height-208&&placedAxis(edge.position.y,width,48)==width-48);
   edge.adopt(edge.position);
   edge.begin(8,touch,left+width-w+31,top+height-h+14,left+width-w,top+height-h,90);
   edge.move(8,left+width-w+21,top+height-h+4,left,top,width-w,height-h,w,h);
   check("reverse drag leaves edge immediately",placedAxis(edge.position.x,width,w)==width-w-10&&placedAxis(edge.position.y,height,h)==height-h-10);
   edge.release(8,left,top,130,true,500,left,top,width,height,w,h);
   check("cancel restores both edges",edge.position.x==1&&edge.position.y==1);
 }
 Gesture g;check("mouse/touch are draggable by default",!g.position.locked&&g.begin(1,touch,25,30,12,12,100));
 check("jitter does not move",!g.move(1,28,33,0,0,500,300).moved&&!g.dragging());
 auto move=g.move(1,125,130,0,0,500,300);check("drag retains offset",move.started&&move.moved&&std::abs(g.position.x-.224)<.0001&&std::abs(g.position.y-112./300)<.0001);
 check("another contact cannot end a drag",!g.end(2,125,130,200,false).ended&&g.dragging());
 check("outside clamps to viewport",g.move(1,9999,-9999,-1000,-500,500,300).moved&&g.position.x==1&&g.position.y==0);
 const auto end=g.end(1,9999,-9999,300,false);check("release proposes the preview from the original revision",end.ended&&end.commit&&!g.contact()&&g.position.revision==0&&!g.source().placed);
 check("preview cannot become the source of another drag",!g.begin(2,touch,1,1,0,0,400));
 check("next authoritative frame can discard an uncommitted preview",g.adopt(Position{})&&!g.position.placed);
 g.begin(1,touch,20,20,12,12,1000);g.end(1,20,20,1050,false);g.begin(1,touch,21,21,12,12,1200);auto twice=g.end(1,21,21,1250,false);
 check("double click/tap switches template without locking",twice.switchTemplate&&!g.position.locked);
 for(const auto duration:{350ULL,649ULL,650ULL,800ULL,5000ULL}){
  g.cancel();const auto before=g.position;g.begin(1,touch,20,20,12,12,2000);const auto release=g.end(1,20,20,2000+duration,false);
  check("stationary hold release never locks or commits placement",!g.position.locked&&g.position.revision==before.revision&&!release.ended);
  check("stationary hold release never switches template",!release.switchTemplate);
 }
 g.cancel();auto p=g.position;p.locked=true;++p.revision;check("settings explicitly locks",g.adopt(p)&&g.position.locked);
 check("explicitly locked input cannot begin",!g.begin(1,touch,20,20,12,12,3000));
 p.locked=false;++p.revision;check("settings explicitly unlocks",g.adopt(p)&&g.begin(1,touch,20,20,12,12,4000));
 g.end(1,20,20,4800,false);check("delayed physical release cannot lock",!g.position.locked);g.cancel();
 g.begin(1,touch,20,20,12,12,5000);g.move(1,99,99,0,0,500,300);const auto longDrag=g.end(1,99,99,6100,false);check("long drag commits without locking",longDrag.commit&&!g.position.locked);
 auto saved=g.position;++saved.revision;
 check("accepted placement converges to the saved position",g.adopt(saved)&&samePlacement(saved,g.position)&&g.position.revision==saved.revision);
 g.begin(1,touch,20,20,12,12,6200);g.move(1,99,99,0,0,500,300);
 check("interrupted drag neither advances revision nor holds preview",!g.end(1,99,99,6300,true).commit&&samePlacement(g.position,saved)&&g.position.revision==saved.revision);
 g.begin(1,touch,20,20,12,12,6400);g.move(1,0,0,0,0,500,300);g.cancel();
 check("capture withdrawal restores the originating position",samePlacement(g.position,saved)&&!g.unsettled());
 g.cancel();g.begin(1,touch,20,20,12,12,7000);g.end(1,20,20,7800,false);g.begin(1,touch,20,20,12,12,7900);check("hold release cannot arm a double tap",!g.end(1,20,20,7950,false).switchTemplate);
 g.cancel();g.begin(1,touch,20,20,12,12,7000);g.end(1,20,20,7050,true);g.begin(1,touch,20,20,12,12,7200);check("cancel cannot arm double tap",!g.end(1,20,20,7250,false).switchTemplate);
 g.cancel();g.begin(1,touch,20,20,12,12,8000);g.move(1,100,100,0,0,0,0);check("full viewport remains finite",g.position.x==0&&g.position.y==0);g.cancel();
 g.begin(1,touch,20,20,12,12,9000);check("active gesture refuses config adoption",!g.adopt(Position{1,1,true,true,99999}));g.cancel();
 g.begin(1,touch,20,20,12,12,10000);g.end(1,20,20,10050,false);g.begin(1,!touch,20,20,12,12,10200);check("mouse and touch taps cannot combine",!g.end(1,20,20,10250,false).switchTemplate);
}
check("future event stamp falls back without unsigned underflow",sourceEventTick(10000,11000,true)==10000);
check("foreign event clock falls back without unsigned underflow",sourceEventTick(10000,4000000000u,true)==10000);
check("valid delayed contact preserves the physical duration",sourceEventTick(10000,9100,true)==9100);
check("valid 32-bit rollover is preserved",sourceEventTick(0x100000020ULL,0xfffffff0u,true)==0xfffffff0ULL);
check("unknown and stale clocks cannot create a huge timestamp",sourceEventTick(10000,0,false)==10000&&sourceEventTick(100000,1,true)==100000);
check("unsafe old native revision is repaired into JavaScript range",nextRevision(18446744069588658048ULL,1792479739888ULL)==1792479739888ULL);
check("safe saved wall-clock revision remains monotonic",nextRevision(1792479739888ULL,10000)==1792479739889ULL);
check("safe revision cap never overflows",nextRevision(maxSafeRevision,1792479739888ULL)<=maxSafeRevision);
{Gesture g;check("unsafe persisted revisions cannot be adopted",!g.adopt(Position{0,0,false,false,18446744069588658048ULL}));}
std::cout<<nlohmann::json{{"ok",ok},{"cases",cases}}.dump(2)<<std::endl;return ok?0:1;}
