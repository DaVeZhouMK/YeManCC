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
 static void expire(Overlay& o){o.current->feedbackExpiresAt=o.unixMilliseconds()-1;}
 static void dismiss(Overlay& o){o.current->closing=true;}
};
}

int main(){
 using namespace ymcc::radial;
 Overlay o;Config cfg;int cues=0,checks=0;
 cfg.keyFeedback=[&](std::wstring_view cue){if(cue!=L"DefaultOk")throw std::runtime_error("unexpected cue");++cues;};
 o.initialize(nullptr,std::move(cfg));
 const auto check=[&](bool ok,const char* label){if(!ok)throw std::runtime_error(label);++checks;};
 const auto result=[](std::string id,Json ok=true){return Json{{"requestId",std::move(id)},{"ok",std::move(ok)},{"feedbackProof","windows-accepted"}};};
 try{
  OverlayTestAccess::start(o,1,"first",false);
  OverlayTestAccess::arm(o,"unshown");
  check(o.result(1,"first",result("unshown"))&&cues==0,"Not presented");
  OverlayTestAccess::start(o,1,"first");
  check(o.result(1,"first",result("unrequested"))&&cues==0,"No matching request");
  OverlayTestAccess::arm(o,"current");
  check(!o.result(2,"first",result("current"))&&!o.result(1,"other",result("current"))&&cues==0,"Wrong owner");
  check(o.result(1,"first",result("wrong"))&&cues==0,"Wrong request");
  check(o.result(1,"first",result("current"))&&cues==1,"One accepted cue");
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
  std::cout<<"RADIAL_FEEDBACK_RECEIPT_OK "<<checks<<'\n';
 }catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
