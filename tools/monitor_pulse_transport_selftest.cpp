// Compare the current HUD pulse sender with its original main-view-only envelope.
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <cwchar>
#include <fstream>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
#include <memory>
#include <new>
#include <string>
#include <vector>
#include <utility>
#include "__ROOT__/deps/json/json.hpp"
using json=nlohmann::json;
static bool tracking=false,recordMessages=true;
static std::size_t allocations=0,allocationBytes=0,checks=0,comparisons=0,dumpCalls=0,conversionCalls=0,scopeCalls=0,postCalls=0;
void* operator new(std::size_t n){if(tracking){++allocations;allocationBytes+=n;}if(auto p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void*p)noexcept{std::free(p);}void operator delete[](void*p)noexcept{std::free(p);}
void operator delete(void*p,std::size_t)noexcept{std::free(p);}void operator delete[](void*p,std::size_t)noexcept{std::free(p);}
static void check(bool ok,const char*label){++checks;if(!ok){std::cerr<<"FAIL "<<label<<'\n';std::exit(1);}}
struct Message {int id=0;std::wstring text;bool operator==(const Message&)const=default;};
static std::vector<Message> messages;
static std::function<void(int)> postHook;
static std::function<void()> conversionHook;
static std::uint64_t checksum=0;
struct View {
 int id=0;HRESULT result=S_OK;
 HRESULT PostWebMessageAsJson(const wchar_t* text){++postCalls;if(recordMessages)messages.push_back({id,text});else checksum+=std::wcslen(text);if(postHook)postHook(id);return result;}
};
struct Child {std::shared_ptr<View> view;};
struct UiCostIpcScope {explicit UiCostIpcScope(const char*name){++scopeCalls;if(std::string_view(name)!="monitor.hudPulse"){std::cerr<<"unexpected diagnostic scope\n";std::exit(1);}}};
static std::string countedDump(const json&value){++dumpCalls;return value.dump();}
__UTF8__
#define SIDE_GLOBALS \
 static std::shared_ptr<View> g_view; \
 static std::map<int,std::shared_ptr<Child>> g_children; \
 static std::size_t lookupCalls=0; \
 static std::shared_ptr<View> ipc_view_for_child(int childId){++lookupCalls;if(!childId)return g_view;auto i=g_children.find(childId);return i==g_children.end()||!i->second?nullptr:i->second->view;}
namespace before {SIDE_GLOBALS
// Main-view-only sender before replacing the temporary JSON envelope.
static void emit(json data){
 UiCostIpcScope ipcCost("monitor.hudPulse");
 if(!g_view)return;
 if(!data.is_object())data=json::object();
 json message=json::object();
 message["event"]="monitor.hudPulse";
 message["data"]=std::move(data);
 const auto target=ipc_view_for_child(0);
 if(!target)return;
 const auto wire=U2W(countedDump(message));
 target->PostWebMessageAsJson(wire.c_str());
}
}
namespace after {SIDE_GLOBALS
__AFTER__
struct PowerPolicyWriteScope { bool permitted=true; bool current() const { return permitted; } };
static ULONGLONG fakeTick=0;
static HWND g_hwnd=nullptr;
static constexpr UINT_PTR MONITOR_HUD_PULSE_TIMER_ID=10;
static BOOL fakeKillTimer(HWND,UINT_PTR){return TRUE;}
static ULONGLONG fakeGetTickCount64(){return fakeTick;}
static json monitorSnapshotServeFn(bool compactIdle){
    if(!compactIdle) throw std::runtime_error("HUD pulse did not request compact idle snapshots");
    return {{"available",true},{"seq",7}};
}
#define KillTimer fakeKillTimer
#define GetTickCount64 fakeGetTickCount64
__PULSE__
#undef GetTickCount64
#undef KillTimer

static void emit(json value){ipc_emit_monitor_hud_pulse(std::move(value));}
}
#undef SIDE_GLOBALS
struct Topology {bool main=false;unsigned children=0;bool deadEntries=false;bool failPost=false;};
static void configure(const Topology&t){
 before::g_view=after::g_view={};before::g_children.clear();after::g_children.clear();postHook={};
 if(t.main){before::g_view=std::make_shared<View>(View{0,t.failPost?E_FAIL:S_OK});after::g_view=std::make_shared<View>(View{0,t.failPost?E_FAIL:S_OK});}
 for(unsigned k=0;k<t.children;++k){const int id=int(k+1)*3;before::g_children[id]=std::make_shared<Child>(Child{std::make_shared<View>(View{id,t.failPost?E_FAIL:S_OK})});after::g_children[id]=std::make_shared<Child>(Child{std::make_shared<View>(View{id,t.failPost?E_FAIL:S_OK})});}
 if(t.deadEntries){before::g_children[1]=after::g_children[1]=nullptr;before::g_children[2]=std::make_shared<Child>();after::g_children[2]=std::make_shared<Child>();}
}
struct Effects {std::vector<Message> messages;bool threw=false;std::size_t dumps=0,conversions=0,scopes=0,posts=0,lookups=0;};
static Effects observe(bool modern,json value){
 messages.clear();dumpCalls=conversionCalls=scopeCalls=postCalls=0;before::lookupCalls=after::lookupCalls=0;
 Effects out;
 try{if(modern)after::emit(std::move(value));else before::emit(std::move(value));}catch(const json::exception&){out.threw=true;}
 out.messages=messages;out.dumps=dumpCalls;out.conversions=conversionCalls;out.scopes=scopeCalls;out.posts=postCalls;out.lookups=modern?after::lookupCalls:before::lookupCalls;
 return out;
}
static std::string payload(std::size_t n){const std::string head="{\"note\":\"",tail="\"}";return n<head.size()+tail.size()?std::string(n,'x'):head+std::string(n-head.size()-tail.size(),'T')+tail;}
static json event(std::size_t bytes=0){
 json s=json::object();s["schema"]=1;s["available"]=true;s["generation"]=7ULL;s["seq"]=19ULL;s["session"]=123ULL;s["relayEpoch"]=2ULL;s["topActive"]=true;s["fpsActive"]=true;s["collectedAt"]=1700000000100LL;s["heartbeatAt"]=1700000000100LL;s["hwinfoOkAt"]=1700000000000LL;s["hwDown"]=false;
 s["top"]=bytes?payload(bytes):"{\"cpu\":30,\"note\":\"\xe4\xb8\xad\xe6\x96\x87 / \xf0\x9f\x90\x88 / \\\" / \\\\ / \\n\"}";
 s["fps"]="{\"fps\":120,\"frameTimeSource\":\"rtss-current-frame\",\"frameTimes\":[8,9]}";
 json e=json::object();e["nonce"]="monitor-pulse-local-lease";e["snapshot"]=std::move(s);return e;
}
static void compare(const json& value,const Topology&t){
 configure(t);auto baseline=observe(false,value);auto current=observe(true,value);
 check(baseline.threw==current.threw,"strict serialization failure behavior matches");
 check(baseline.messages==current.messages,"all renderer IDs, order and UTF-16 message bytes match");
 check(baseline.scopes==current.scopes&&baseline.scopes==1,"cost scope retained for all topology paths");
 check(baseline.posts==current.posts&&baseline.lookups==current.lookups,"recipient lookups and delivery attempts unchanged");
 const auto recipients=t.main?1u:0u;
 if(!baseline.threw){check(baseline.posts==recipients,"live renderer count matches topology");check(baseline.dumps==recipients&&current.dumps==recipients,"one serialization for the main recipient");check(baseline.conversions==recipients&&current.conversions==recipients,"one UTF8 to UTF16 conversion for the main recipient");}
 else check(baseline.posts==0&&current.posts==0&&baseline.conversions==0&&current.conversions==0,"invalid document never delivers partial output");
 for(const auto&m:current.messages){const auto exact=(json{{"data",value.is_object()?value:json::object()},{"event","monitor.hudPulse"}}).dump();const auto wire=U2W(exact);check(wire==m.text,"emitted message matches independently formed canonical envelope");}
 ++comparisons;
}
static json measure(bool modern,const json&value,const Topology&t){
 configure(t);recordMessages=false;
 for(unsigned k=0;k<20;++k){auto owned=value;if(modern)after::emit(std::move(owned));else before::emit(std::move(owned));}
 std::size_t totalAlloc=0,totalBytes=0,totalDumps=0,totalConversions=0,totalPosts=0;
 for(unsigned k=0;k<2500;++k){auto owned=value;allocations=allocationBytes=dumpCalls=conversionCalls=postCalls=0;tracking=true;
  if(modern)after::emit(std::move(owned));else before::emit(std::move(owned));
  tracking=false;totalAlloc+=allocations;totalBytes+=allocationBytes;totalDumps+=dumpCalls;totalConversions+=conversionCalls;totalPosts+=postCalls;
 }
 recordMessages=true;return {{"calls",2500},{"allocations",totalAlloc},{"bytes",totalBytes},{"dumps",totalDumps},{"conversions",totalConversions},{"posts",totalPosts}};
}
int main(int argc,char**argv){
 check(argc==2,"result path provided");
 std::vector<json> inputs={nullptr,true,17,"not-object",json::array({1,2}),json::object(),event(),event(16384),event(24576),event(66000)};
 auto absent=event();absent["snapshot"]={{"schema",1},{"available",false},{"hwDown",true}};inputs.push_back(absent);
 auto controls=event();controls["nonce"]=std::string("null\0byte",9);inputs.push_back(controls);
 auto invalid=event();invalid["nonce"]=std::string(1,char(0xff));inputs.push_back(invalid);
 auto numbers=event();numbers["values"]=json::array({std::numeric_limits<std::uint64_t>::max(),std::numeric_limits<double>::max(),std::numeric_limits<double>::infinity(),-0.0});inputs.push_back(numbers);
 for(const auto&v:inputs)for(bool main:{false,true})for(unsigned children:{0U,1U,2U,5U})for(bool dead:{false,true})for(bool fail:{false,true})compare(v,{main,children,dead,fail});
 // A main-view callback can close a child while the pulse is posted.
 configure({true,2,false,false});postHook=[](int id){if(id==0)before::g_children[3]->view.reset();};auto a=observe(false,event());
 postHook=[](int id){if(id==0)after::g_children[3]->view.reset();};auto b=observe(true,event());
 check(a.messages==b.messages&&a.posts==1&&b.posts==1,"the pulse only posts to the main view during child closure");postHook={};
 // Compile and call the actual producer, including timeout receipts.
 {
  const auto run=[&](auto hook,auto afterPost,bool expired){
   configure({true,2,false,false});messages.clear();
   auto permit=std::make_shared<after::PowerPolicyWriteScope>();
   after::g_monitorHudPulsePower=permit;after::g_monitorHudPulseNonce="clock-A";
   after::g_monitorHudPulseDeadline=100;after::fakeTick=expired?100:50;
   postHook=[&](int id){afterPost(permit,id);};
   conversionHook=[&]{hook(permit);};
   after::monitorHudPulseTick();conversionHook={};postHook={};
   return messages;
  };
  const auto noConversion=[](const auto&){};
  const auto noPost=[](const auto&,int){};
  const auto revoke=[](const auto& permit){permit->permitted=false;};
  check(run(revoke,noPost,false).empty(),"HUD source revoked after UTF16 conversion cannot post to any target");
  const auto delivered=run(noConversion,[](const auto& permit,int id){if(id==0)permit->permitted=false;},false);
  check(delivered.size()==1&&delivered.front().id==0,"revocation in the main post leaves a single main-view delivery");
  check(run([](const auto&){after::g_monitorHudPulsePower=std::make_shared<after::PowerPolicyWriteScope>();after::g_monitorHudPulseNonce="replacement";},noPost,false).empty(),"New lease with equal scope does not inherit old HUD event");
  check(run(revoke,noPost,true).empty(),"Power retirement during timeout receipt must not masquerade as lease failure");
  const auto expired=run(noConversion,noPost,true);
  check(expired.size()==1&&expired.front().id==0&&expired.front().text.find(L"\"expired\":true")!=std::wstring::npos,"current-scope expiry reports to the main view");
 }
 // Ensure the caller's source cache did not move into a returned event or get modified.
 auto original=event(),keep=original;configure({true,2,false,false});after::emit(json(original));check(original==keep,"independent publisher/cache data is untouched by owned local event transfer");
 json work=json::array();
 for(std::size_t bytes:{0U,16000U})for(unsigned views:{0U,1U,2U,4U}){
  const Topology t{views>0,views>0?views-1:0,false,false};const auto value=event(bytes);
  const auto old=measure(false,value,t),next=measure(true,value,t);
  check(old["posts"]==next["posts"],"measured delivery count unchanged");
  if(t.main){check(next["allocations"]<old["allocations"]&&next["bytes"]<old["bytes"],"fixed envelope allocates less");check(old["dumps"]==2500&&next["dumps"]==2500,"both arms serialize once per pulse");}
  else check(next["allocations"]<=old["allocations"]&&next["bytes"]<=old["bytes"]&&old["dumps"]==0&&next["dumps"]==0,"empty broadcast creates no extra work");
  work.push_back({{"payloadTopBytes",bytes},{"views",views},{"recipients",t.main?1u:0u},{"before",old},{"after",next}});
 }
 json result={{"ok",true},{"checks",checks},{"eventComparisons",comparisons},{"work",work},{"scope","Main-view-only baseline and production HUD pulse sender; real UTF8 conversion and JSON serializer with inert WebView targets. Output UTF16 bytes, recipients and errors checked. Allocation counts exclude input preparation, real COM/renderer work and whole-process CPU timing."}};
 std::ofstream(argv[1])<<result.dump(2);std::cout<<"PASS "<<checks<<" checks / "<<comparisons<<" broadcasts\n";
}
