#pragma once
// Bounded gestures shared by mouse, touch and pen. The carrier owns input and
// radial hold timer. Drag/tap gestures never change the explicit input lock.
#include <algorithm>
#include <cmath>
#include <cstdint>
namespace ymcc::huddrag {
inline constexpr std::uint64_t maxSafeRevision=9007199254740991ULL;
// Device event stamps are a separate clock from a persisted wall-time version.
// A future/mismatched 32-bit stamp must not wrap an unsigned boot-time subtraction.
inline std::uint64_t sourceEventTick(std::uint64_t received,std::uint32_t source,bool known){
 const auto age=static_cast<std::uint32_t>(static_cast<std::uint32_t>(received)-source);
 return known&&age<=60000&&age<=received?received-age:received;
}
inline std::uint64_t nextRevision(std::uint64_t previous,std::uint64_t now){
 const auto current=std::min(now,maxSafeRevision);
 return previous<maxSafeRevision?std::max(previous+1,current):current;
}
template<class Json>
inline bool sameGesturePowerPublication(const Json& started,const Json& current){
 const auto scope=started.find("powerScope"),liveScope=current.find("powerScope");
 const auto revision=started.find("powerPublicationRevision"),liveRevision=current.find("powerPublicationRevision");
 return scope!=started.end()&&liveScope!=current.end()&&scope->is_array()&&scope->size()==3&&*scope==*liveScope&&
    revision!=started.end()&&liveRevision!=current.end()&&revision->is_number_integer()&&
    liveRevision->is_number_integer()&&*revision>0&&*revision<=maxSafeRevision&&*revision==*liveRevision;
}
struct Position {double x=0,y=0;bool placed=false,locked=false;std::uint64_t revision=0;};
inline bool samePlacement(const Position& a,const Position& b){
 return a.locked==b.locked&&a.placed==b.placed&&(!a.placed||(a.x==b.x&&a.y==b.y));
}
// Interior coordinates retain the existing work-area fraction. An exact
// far edge stays attached when the template, DPI or orientation changes.
inline double dragAxis(double offset,int travel,int panel){
 if(travel<=0||offset<=0)return 0;
 return offset>=travel?1.0:offset/(travel+panel);
}
inline int placedAxis(double fraction,int extent,int panel){
 return std::clamp((int)std::lround(fraction*extent),0,std::max(0,extent-panel));
}
struct Result {bool moved=false,started=false,ended=false,switchTemplate=false,commit=false;};
class Gesture {
 bool down_=false,moving_=false,touch_=false,tapped_=false,tapTouch_=false,preview_=false;unsigned id_=0;
 Position before_;
 double downX_=0,downY_=0,offsetX_=0,offsetY_=0,tapX_=0,tapY_=0;
 std::uint64_t downAt_=0,tapAt_=0;
public:
 Position position;
 bool dragging()const{return moving_;}bool contact()const{return down_;}
 const Position& source()const{return down_||preview_?before_:position;}
 bool unsettled()const{return down_||preview_;}
 bool changedBy(const Position& p)const{return p.revision<=maxSafeRevision&&p.revision>=source().revision&&
    (p.revision!=source().revision||!samePlacement(p,source()));}
 void cancel(){if(unsettled())position=before_;down_=moving_=tapped_=preview_=false;}
 void forgetTap(){tapped_=false;}
 bool adopt(Position p){if(p.revision>maxSafeRevision||p.revision<source().revision||down_)return false;position=p;preview_=false;return true;}
 bool begin(unsigned id,bool touch,double x,double y,int left,int top,std::uint64_t at){
  if(position.locked||down_||preview_)return false;
  before_=position;
  if(tapped_&&touch!=tapTouch_)tapped_=false;
  down_=true;moving_=false;id_=id;touch_=touch;downX_=x;downY_=y;offsetX_=x-left;offsetY_=y-top;downAt_=at;return true;
 }
 Result move(unsigned id,double x,double y,int left,int top,int freeX,int freeY,int panelWidth=0,int panelHeight=0){
  Result r;if(!down_||id!=id_||position.locked)return r;
  if(!moving_&&std::hypot(x-downX_,y-downY_)<7)return r;
  r.started=!moving_;moving_=true;tapped_=false;
  const double nx=dragAxis(x-offsetX_-left,freeX,panelWidth);
  const double ny=dragAxis(y-offsetY_-top,freeY,panelHeight);
  r.moved=!position.placed||position.x!=nx||position.y!=ny;
  position.x=nx;position.y=ny;position.placed=true;return r;
 }
 Result release(unsigned id,double x,double y,std::uint64_t at,bool cancelled,unsigned doubleMs,
                int left,int top,int width,int height,int panelWidth,int panelHeight){
  // A coalesced UP may carry the last part of an active drag. Never turn
  // a tap, cancelled contact or hold into a new drag on release.
  if(moving_&&!cancelled)move(id,x,y,left,top,width-panelWidth,height-panelHeight,panelWidth,panelHeight);
  return end(id,x,y,at,cancelled,doubleMs);
 }
 Result end(unsigned id,double x,double y,std::uint64_t at,bool cancelled,unsigned doubleMs=500){
  Result r;if(!down_||id!=id_)return r;r.ended=moving_;
  // Long stationary contacts belong to radial summon; release cannot lock.
  const bool tap=!cancelled&&!moving_&&at>=downAt_&&at-downAt_<=350&&std::hypot(x-downX_,y-downY_)<7;
  if(tap&&tapped_&&touch_==tapTouch_&&at>=tapAt_&&at-tapAt_<=std::clamp(doubleMs,200u,900u)&&std::hypot(x-tapX_,y-tapY_)<=24){r.switchTemplate=true;tapped_=false;}
  else {tapped_=tap;tapAt_=at;tapX_=x;tapY_=y;tapTouch_=touch_;}
  r.commit=r.ended&&!cancelled&&!samePlacement(before_,position)&&before_.revision<maxSafeRevision;
  preview_=r.commit;
  down_=moving_=false;
  if(r.ended&&!r.commit)position=before_;
  return r;
 }
};
}
