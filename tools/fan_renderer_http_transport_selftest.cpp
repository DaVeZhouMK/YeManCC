#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winhttp.h>
#include <atomic>
#include <functional>
#include <iostream>
#include <mutex>
#include <map>
#include <thread>
#include "sleep_power_remote_transport.h"
#include "log_snapshot_state.h"
#include "http_request_deadline.h"
#include "sleep_power_revocation.h"
#include "fan_response_contract.h"
#if __has_include("fan_http_body_contract.h")
#include "fan_http_body_contract.h"
#endif
#pragma comment(lib,"winhttp.lib")
#pragma comment(lib,"bcrypt.lib")
#pragma comment(lib,"advapi32.lib")
using json=nlohmann::json;
INTERNET_PORT fixturePort=0;
int displayObserved=0,activityAccepted=0,armed=0,disarmed=0,authRejected=0,headerConversions=0;
std::atomic<bool> g_poolCancel{false};
std::atomic<bool> g_exitRequested{false};
std::atomic<bool> sharedPowerKnown{true},sharedPowerPending{false};
std::atomic<std::uint64_t> sharedSerial{1},sharedSequence{1},sharedPublication{1};
ymcc::sleeppower::RevocationMirrors g_sharedPowerRevocations;
[[maybe_unused]] static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t bytes)noexcept{
 if(!sharedPowerKnown.load()||bytes<sizeof(*out))return 0;*out={};out->generation=1;
 out->suspendSerial=sharedSerial.load();out->observedNotificationSequence=sharedSequence.load();out->publicationRevision=sharedPublication.load();
 out->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed|(sharedPowerPending.load()?ymcc::sleeppower::kNotificationPending:0u);return 1;
}
[[maybe_unused]] static bool fanHostPowerMayWrite(){return sharedPowerKnown.load()&&!sharedPowerPending.load();}
[[maybe_unused]] static bool fanHostPowerMayResume(){return fanHostPowerMayWrite();}
std::function<json(const json&)> fixtureHandler;
void ipc_on(const std::string&,std::function<json(const json&)> handler){fixtureHandler=std::move(handler);}
std::wstring U2W(const std::string& s){if(s.empty())return {};const int n=MultiByteToWideChar(CP_UTF8,0,s.data(),static_cast<int>(s.size()),nullptr,0);std::wstring r(static_cast<size_t>(n),0);MultiByteToWideChar(CP_UTF8,0,s.data(),static_cast<int>(s.size()),r.data(),n);return r;}
std::string W2U(const std::wstring& s){if(s.rfind(L"HTTP/",0)==0)headerConversions++;if(s.empty())return {};const int n=WideCharToMultiByte(CP_UTF8,0,s.data(),static_cast<int>(s.size()),nullptr,0,nullptr,nullptr);std::string r(static_cast<size_t>(n),0);WideCharToMultiByte(CP_UTF8,0,s.data(),static_cast<int>(s.size()),r.data(),n,nullptr,nullptr);return r;}
std::string ascii_lower(std::string s){for(char& c:s)if(c>='A'&&c<='Z')c=static_cast<char>(c+'a'-'A');return s;}
bool isSteamHostName(const wchar_t*){return false;}
bool isLoopbackHost(const wchar_t* host){return host&&(wcscmp(host,L"127.0.0.1")==0||wcscmp(host,L"localhost")==0);}
bool is_http_token(const std::string& s){return !s.empty()&&s.find_first_of(" \r\n\t")==std::string::npos;}
bool has_header_injection_chars(const std::string& s){return s.find_first_of("\r\n")!=std::string::npos;}
void setHttpTimeouts(HINTERNET h,DWORD n){WinHttpSetTimeouts(h,static_cast<int>(n),static_cast<int>(n),static_cast<int>(n),static_cast<int>(n));}
struct AiMock{bool enabled=false;}g_aiFanMockSession;
struct MockHost{DWORD livePid(){return 0;}}g_aiFanMockHost;
bool fanHostOwnsLoopbackPort(DWORD,int){return false;}
namespace ymcc::monitorfan {inline bool isMutation(const std::string& p){return p!="/api/state"&&p!="/api/handshake";}}
struct Monitor {ULONGLONG invalidate(){return 1;}ULONGLONG epoch(){return 1;}void observe(ULONGLONG,DWORD,const json&,long long){displayObserved++;}}g_monitorFanDisplay;
double sgNowEpoch(){return 1700000000.;}
std::string fanHeaderRequestIdFromRawHeaders(const std::string&){return "fixture-request";}
std::string fanErrorCodeFromBody(const std::string& s){const auto j=json::parse(s,nullptr,false);return j.is_object()&&j.contains("error")&&j["error"].is_object()?j["error"].value("code",std::string{}):std::string{};}
std::string fanRequestId(const char*){return "fixture-request";}
template<class...Args>void fanHostNoteAuthRejected(Args&&...){authRejected++;}
static std::string parseFanLeaseIdText(const std::string& s){const auto j=json::parse(s,nullptr,false);return j.is_object()?j.value("leaseId",std::string{}):std::string{};}
bool isFanLeaseIdValid(const std::string& s){return ymcc::fan_response::leaseIdValid(s);}
void fanLeaseKeepaliveArm(const std::string&,const char*,ULONGLONG,const std::function<bool()>& commit){if(commit())armed++;}
void fanLeaseKeepaliveDisarm(const char*){disarmed++;}
void fanActivityObserve(const std::string& path,const std::string&,DWORD status,const std::string& body,const json* supplied,ULONGLONG){json fallback;const json* value=supplied;if(!value){fallback=json::parse(body,nullptr,false);value=&fallback;}if(ymcc::fan_response::accepted(path,status,*value))activityAccepted++;}
static std::string fanApiPathFromObject(const std::wstring& p){auto s=W2U(p);const auto q=s.find('?');if(q!=std::string::npos)s.resize(q);return s;}
struct FanWritePowerOffer;
static void fanLeaseKeepaliveObserveHttp(const std::string&,const wchar_t*,unsigned short,const std::wstring&,const std::string&,DWORD,const std::string&,bool,const std::string&,const std::string&,const json*,ULONGLONG,const std::shared_ptr<FanWritePowerOffer>&);
using namespace ymcc::sleeppower::remote;
static NativeRemoteTransport* fixtureTransport=nullptr;
static NativeRemoteTransport* sharedNativeRemotePowerTransport() noexcept {return fixtureTransport;}
static bool fanHostExactProcessCurrent(HANDLE peer,const ProcessIdentityV1& identity) noexcept {ProcessIdentityV1 actual;return processIdentity(peer,actual)&&sameProcess(identity,actual);}
static bool fanHostRetainExactProcess(ProcessHold& peer,ProcessIdentityV1& identity) noexcept {return peer.bind(GetCurrentProcess())&&processIdentity(peer.get(),identity);}
static bool fanManualActivityRevision(std::uint64_t&) noexcept {return false;}
static bool fanResumeActivityRevision(std::uint64_t&) noexcept {return false;}
std::atomic<unsigned long long> g_fanMsiModeRevision{0},g_fanMsiModePowerGeneration{1};
std::atomic<bool> g_fanLeaseKeepaliveArmed{false};
std::mutex g_fanLeaseKeepaliveMx;std::string g_fanLeaseId="fixture-lease-0001";
bool fanLeaseKeepaliveMayRun(){return true;}
unsigned long long currentFanPowerGeneration(){return 1;}
int headerAliasReads=0,responseBodyMoves=0,responseHeaderMoves=0;
void fixtureObserveHeaderStorage(const json& headers,const json& args){const auto it=args.find("headers");if(it!=args.end()&&&headers==&*it)++headerAliasReads;}
void fixtureObserveResponseStorage(const json& result,const char* body,const char* headers){if(result.at("body").get_ref<const std::string&>().data()==body)++responseBodyMoves;if(result.at("headers").get_ref<const std::string&>().data()==headers)++responseHeaderMoves;}
std::string fixtureKind;
void fixtureAfterBody(){if(fixtureKind=="shared-revoke-after-body")g_sharedPowerRevocations.revoke();}
using IpcFn=std::function<json(const json&)>;
std::map<std::string,IpcFn> fixtureHandlers;std::function<void()> fixtureQueued;json fixtureReceiverReply;
bool fixtureAsync=true;int g_ipcResultMailbox=0;std::atomic<bool> g_traceOn{false};
bool ipc_cmd_async(const std::string&){return fixtureAsync;}
bool poolSubmit(std::function<void()> fn){fixtureQueued=std::move(fn);return true;}
void ipc_complete_async(int,unsigned long long,int,json reply,std::string={}){fixtureReceiverReply=std::move(reply);}
void ipc_post_json(int,const json& reply){fixtureReceiverReply=reply;}
void appendNativeLifecycleLog(const char*,const json&){}
template<class...Args>void traceLog(Args&&...){}
void captureUpdateManifestAdmission(json&){}
void captureUpdateDownloadAdmission(json&){}
std::optional<int> customLibraryMutationKind(const std::string&,const json&){return {};}
int customLibraryMutationDocument(){return 0;}
std::uint64_t customLibraryMutationTicket(const json&){return 0;}
struct {void* Get(){return nullptr;}} g_view;
struct {bool queue(int,int,std::uint64_t,ULONGLONG){return false;}bool start(std::uint64_t,ULONGLONG){return false;}bool finish(std::uint64_t,const json&,bool=false){return false;}} g_customLibraryMutation;
void sgQueueQuickGameHandoff(const json&,const json&,bool){}
struct {std::uint64_t begin(const std::string&,ULONGLONG,ULONGLONG){return 0;}bool start(std::uint64_t,ULONGLONG){return false;}bool finish(std::uint64_t,const json&,bool=false){return false;}} g_manualResumeReceipts;
constexpr ULONGLONG kManualResumeQueueMs=1;
void sgFinishManualResumeFeedback(const json&,const json&,ULONGLONG,ULONGLONG){}
std::uint64_t taskViewNewFocusToken=0;
std::atomic<std::uint64_t> g_taskViewFocusToken{0};
void taskViewInvalidateHandover(){}
#include "HttpExtract.inc"
int main(int argc,char** argv){
 if(argc!=4)return 9;
 const auto actualPort=static_cast<INTERNET_PORT>(std::stoi(argv[1]));const std::string kind=argv[2],mode=argv[3];
 fixturePort=mode=="nonfan"?1:actualPort;fixtureKind=kind;reg_http();std::thread stop;
 NativeProvider provider(&readSharedSystemPower,g_sharedPowerRevocations);NativeRemoteTransport transport(provider);fixtureTransport=&transport;
 (void)&fanWritePowerTrackResume; // This entry does not queue a resume producer.
 // Positive writes have the same lease prerequisite as the real transport.
 g_fanWritePowerLease="fixture-lease-0001";
 if(mode=="heartbeat"||mode=="repeat"||kind=="shared-lease-replacement") { FanHttpPowerAdmission seed; if(!seed.captureCurrent()||!fanWritePowerPrepare(seed,"/api/acquire-control",{}))return 8; }
 if(kind=="cancel-body")stop=std::thread([]{Sleep(80);g_poolCancel=true;});
 if(kind=="shared-revoke-body")stop=std::thread([]{Sleep(80);g_sharedPowerRevocations.revoke();});
 const std::string endpoint=mode=="close"?"close":mode=="get"?"state":mode=="acquire"?"acquire-control":(mode=="heartbeat"||mode=="repeat")?"heartbeat":"enable";
 json args{{"url","http://127.0.0.1:"+std::to_string(actualPort)+"/api/"+endpoint+"?kind="+kind},{"method",mode=="head"?"HEAD":mode=="get"?"GET":"POST"},{"headers",{{"X-YeMan-Fan-Session","fixture-session"}}},{"body",R"({"leaseId":"fixture-lease-0001","nodes":[{"tempC":0,"dutyPercent":100},{"tempC":100,"dutyPercent":100}]})"},{"timeoutMs",600}};
 if(kind=="missing-headers")args.erase("headers");
 if(kind=="null-headers")args["headers"]=nullptr;
 if(kind=="empty-headers")args["headers"]=json::object();
 if(kind=="invalid-header")args["headers"]["bad\r\nname"]="value";
 if(kind.rfind("shared-unknown",0)==0||kind.find("receiver-unknown")!=std::string::npos)sharedPowerKnown=false;
 const bool receiver=kind.rfind("receiver-",0)==0;
 if(receiver){args["_nativeFanPowerAdmission"]={{"known",true},{"fanGeneration",1u},{"generation",1u},{"publicationRevision",1u},{"suspendSerial",1u},{"observedNotificationSequence",1u},{"phase",0u},{"flags",ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed}};fixtureAsync=kind.find("sync-")!=std::string::npos&&kind.find("async-")==std::string::npos?false:true;fixtureHandlers["http.request"]=fixtureHandler;}
 if(kind=="shared-pending-post")sharedPowerPending=true;
#ifdef YMCC_FAN_SHARED_HTTP_CAPTURE
 if(!receiver)fanHttpCapturePowerAdmission(args);
#endif
 if(kind=="shared-queue-serial")++sharedSerial;
 if(kind=="shared-queue-sequence")++sharedSequence;
 if(kind=="shared-publication-post")++sharedPublication;
 if(kind=="shared-missing-receipt")args.erase("_nativeFanPowerAdmission");
 const auto before=args;const auto begin=GetTickCount64();json result;int calls=0;
 try{
#ifdef YMCC_FAN_RECEIVER_FRAGMENT
 if(receiver){fixtureReceive(args);if(fixtureQueued){if(kind=="receiver-async-queue"||kind.starts_with("receiver-async-write-retired")){g_sharedPowerRevocations.revoke();++sharedSerial;}fixtureQueued();}result=fixtureReceiverReply.contains("result")?fixtureReceiverReply["result"]:fixtureReceiverReply;}
 else
#endif
 {const int count=mode=="repeat"?3:1;for(int i=0;i<count;++i){result=fixtureHandler(args);++calls;}}
 if(kind=="shared-lease-replacement") {
  json next=args;
  next["url"]="http://127.0.0.1:"+std::to_string(actualPort)+"/api/heartbeat?kind="+kind;
  next["body"]=R"({"leaseId":"fixture-lease-0002"})";
  fanHttpCapturePowerAdmission(next);
  try {result["nextStatus"]=fixtureHandler(next).at("status");}
  catch(const std::exception& e){result["nextError"]=e.what();}
 }
 if(kind.starts_with("shared-returned-lease")) {
  auto old=g_fanWritePower;
  if(!old||!old->current())return 10;
  const auto& b=old->scope->binding();
  SettlementV1 returned;
  returned.scope=b.scope;returned.request=b.request;
  returned.provider=b.provider;returned.consumer=b.consumer;
  returned.outcome=SettlementOutcome::Returned;returned.flags=AllReturned;
  result["settled"]=provider.settle(old->heldHost->get(),returned);
  result["oldCurrent"]=old->current();
  json fresh=args;
  fanHttpCapturePowerAdmission(fresh);
  if(kind=="shared-returned-lease-new-suspend"){g_sharedPowerRevocations.revoke();++sharedSerial;}
  try {result["nextStatus"]=fixtureHandler(fresh).at("status");}
  catch(const std::exception& e){result["nextError"]=e.what();}
  result["newScope"]=g_fanWritePower&&!sameKey(b.scope,g_fanWritePower->scope->binding().scope);
  if(result.value("nextStatus",0)==200) {
   json heartbeat=args;
   heartbeat["url"]="http://127.0.0.1:"+std::to_string(actualPort)+"/api/heartbeat?kind="+kind;
   fanHttpCapturePowerAdmission(heartbeat);
   try {result["oldHeartbeatStatus"]=fixtureHandler(heartbeat).at("status");}
   catch(const std::exception& e){result["oldHeartbeatError"]=e.what();}
  }
 }
 if(kind.starts_with("shared-sealed-lease")) {
  auto old=g_fanWritePower;
  if(!old)return 11;
  result["oldCurrent"]=old->current();
  auto second=args;
  fanHttpCapturePowerAdmission(second);
  try {result["nextStatus"]=fixtureHandler(second).at("status");}
  catch(const std::exception& e){result["nextError"]=e.what();}
  result["settlementUnconfirmed"]=old->scope->lastSettlement()==SettlementOutcome::Unknown;
 }
 }
 catch(const std::exception& e){result={{"threw",true},{"error",e.what()}};}
 if(stop.joinable())stop.join();
 result["elapsed"]=GetTickCount64()-begin;result["headerConversions"]=headerConversions;result["displayObserved"]=displayObserved;result["activityAccepted"]=activityAccepted;result["armed"]=armed;result["disarmed"]=disarmed;result["authRejected"]=authRejected;
 result["headerAliasReads"]=headerAliasReads;result["responseBodyMoves"]=responseBodyMoves;result["responseHeaderMoves"]=responseHeaderMoves;result["calls"]=calls;result["inputUnchanged"]=args==before;
 fanWritePowerCancel();transport.stop();provider.close();fixtureTransport=nullptr;
 std::cout<<result.dump()<<'\n';
}
