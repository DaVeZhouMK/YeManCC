#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "deps/json/json.hpp"
#include <charconv>
#include <functional>
#include <optional>
#include <set>
#include "native/sleep_power_revocation.h"
[[maybe_unused]] static auto realEventWait=&::WaitForSingleObject;
[[maybe_unused]] static auto realEventClose=&::CloseHandle;
#include "tools/fixtures/process_inventory_ports.h"
namespace affinityfacts {
inline std::set<UINT_PTR> writable;
inline std::map<DWORD,std::pair<DWORD_PTR,DWORD_PTR>> masks;
inline bool readFail=false,setFail=false,readbackFail=false,mismatch=false;
inline unsigned opens=0,reads=0,sets=0,applied=0;
inline std::function<void()> afterOpen,afterRead,afterSet;
inline HANDLE WINAPI open(DWORD access,BOOL inherit,DWORD pid){
 const DWORD read=PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE;
 if(access&PROCESS_SET_INFORMATION)++opens;
 if(access!=read&&access!=(read|PROCESS_SET_INFORMATION)){++osfacts::s.violations;return nullptr;}
 auto handle=osfacts::open(read,inherit,pid);if(handle&&(access&PROCESS_SET_INFORMATION))writable.insert(reinterpret_cast<UINT_PTR>(handle));if(afterOpen)afterOpen();return handle;
}
inline BOOL WINAPI close(HANDLE handle){writable.erase(reinterpret_cast<UINT_PTR>(handle));return osfacts::close(handle);}
inline BOOL WINAPI get(HANDLE handle,PDWORD_PTR current,PDWORD_PTR system){
 ++reads;auto* value=osfacts::lookup(handle);if(!value)return FALSE;
 if(readFail||(readbackFail&&applied)){osfacts::s.error=ERROR_ACCESS_DENIED;return FALSE;}
 auto at=masks.find(value->row.pid);const auto pair=at==masks.end()?std::pair<DWORD_PTR,DWORD_PTR>{0xFF,0xFF}:at->second;
 *current=mismatch&&applied?0x1:pair.first;*system=pair.second;
 if(afterRead)afterRead();return TRUE;
}
inline BOOL WINAPI set(HANDLE handle,DWORD_PTR mask){
 ++sets;auto* value=osfacts::lookup(handle);if(!value)return FALSE;
 if(!writable.contains(reinterpret_cast<UINT_PTR>(handle))||mask!=0xA0){++osfacts::s.violations;return FALSE;}
 if(setFail){osfacts::s.error=ERROR_ACCESS_DENIED;return FALSE;}
 const auto old=masks.find(value->row.pid);const auto system=old==masks.end()?DWORD_PTR{0xFF}:old->second.second;masks[value->row.pid]={mask,system};++applied;
 if(afterSet)afterSet();return TRUE;
}
inline void clear(){writable.clear();masks.clear();readFail=setFail=readbackFail=mismatch=false;opens=reads=sets=applied=0;afterOpen={};afterRead={};afterSet={};}
}
#undef OpenProcess
#undef CloseHandle
#define OpenProcess affinityfacts::open
#define CloseHandle affinityfacts::close
#define GetProcessAffinityMask affinityfacts::get
#define SetProcessAffinityMask affinityfacts::set
#ifndef GetProcessAffinityMask
#error No real affinity queries allowed
#endif
#ifndef SetProcessAffinityMask
#error No real affinity writes allowed
#endif
#include "native/rtss_process_runtime.h"
using json=nlohmann::json;
static std::mutex g_gameCorePolicyMutex;
static std::atomic<DWORD> g_gameCorePolicyPid{0};
static std::atomic<bool> g_exitRequested{false};
static unsigned long long testPowerGeneration=7;
static unsigned long long testPublication=23;
static bool testHardwareAllowed=true;
static unsigned long long currentPowerGeneration(){return testPowerGeneration;}
static bool hardwareWriteAllowed(){return testHardwareAllowed;}
static std::map<std::string,std::function<json(const json&)>> handlers;
static void ipc_on(const char* name,std::function<json(const json&)> fn){handlers.emplace(name,std::move(fn));}
using IpcFn=std::function<json(const json&)>;
using namespace ymcc::sleeppower;
static RevocationMirrors testMirrors;
static unsigned registrations=0,registryReads=0;
static std::function<void()> duringRegistry;
[[maybe_unused]] static int __cdecl readPower(SharedPowerV1* out,std::uint32_t bytes){
 if(bytes!=sizeof(*out))return 0;
 *out=SharedPowerV1{};out->generation=currentPowerGeneration();out->publicationRevision=testPublication;
 out->flags=kKnown|(testHardwareAllowed?kHardwareAllowed:0);return 1;
}
[[maybe_unused]] static bool captureSharedPowerLifecycle(SharedPowerV1& out) noexcept{return capturePower(&readPower,out);}
[[maybe_unused]] static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power) noexcept{return powerCurrent(&readPower,power);}
[[maybe_unused]] static RevocationMirrors::Registration observeSharedPowerRevocation(const SharedPowerV1& power) noexcept{
 ++registrations;return testMirrors.observe(&readPower,power);
}
[[maybe_unused]] static IpcFn ipc_withIsolationGuard(const std::string&,IpcFn fn){return fn;}
[[maybe_unused]] static json nativeRtssStopRequestResult(const json&,std::nullptr_t){throw std::logic_error("unrelated stop port");}
namespace ymcc::rtssinstall {
struct Result {std::wstring directory;bool known=false;};
template<class Current> Result read(const Current& current){
 if(!current())return {};
 ++registryReads;if(duringRegistry)duringRegistry();
 return {L"G:\\FixtureOnly\\RTSS",true};
}
}
#include "handlers.inc"
static const std::wstring rtssPath=L"Q:\\FixtureOnly\\RTSS\\RTSS.exe";
static unsigned checks=0;
static void require(bool ok,const char* message){++checks;if(!ok)throw std::runtime_error(message);}
static void returned(){require(osfacts::s.handles.empty(),"fake process HANDLE leak");require(affinityfacts::writable.empty(),"writable fake HANDLE leak");require(osfacts::s.violations==0,"fake API contract violated");}
static void reset(std::vector<osfacts::Row> rows={{100,L"RTSS.exe"}}){returned();osfacts::s=osfacts::State{};osfacts::s.rows=std::move(rows);for(auto& row:osfacts::s.rows)if(row.path==osfacts::expectedPath)row.path=rtssPath;affinityfacts::clear();ymcc::processInventory::invalidate();testPowerGeneration=7;testPublication=23;testHardwareAllowed=true;g_gameCorePolicyPid=0;g_exitRequested=false;registrations=registryReads=0;duringRegistry={};}
static json args(DWORD pid=100,ULONGLONG birth=100,const std::wstring& path=rtssPath){return {{"pid",pid},{"processCreated",std::to_string(birth)},{"path",W2U(path)},{"_nativeRtssPowerGeneration",7},{"_nativeRtssDeadlineTick",2000}};}
static json write(const json& value){
#ifdef YMCC_RTSS_QUEUE_FIXTURE
 auto fn=receiveRtss("rtss.setAffinityExact",value);
 if(testPowerGeneration!=7)testPowerGeneration=7; // Exercise an ingress-to-worker generation change.
 if(osfacts::s.tick==2000)osfacts::s.tick=7000;
 return fn(value);
#else
 return handlers.at("rtss.setAffinityExact")(value);
#endif
}
#ifdef YMCC_RTSS_QUEUE_FIXTURE
static void queueTests(){
 const json scopedShell={{"program","fixture-only"},{"expectedPowerGeneration",7}};
 static unsigned shellEntered=0,shellDispatched=0;
 static bool revokeBeforeDispatch=false;
 g_scopedShellRun=[](const json&,bool opti,const std::function<bool()>& current,const ShellPowerRegistration*)->json {
  require(!opti&&current&&current(),"scoped request enters only the ordinary shell with a live admission");
  ++shellEntered;
  if(revokeBeforeDispatch)testMirrors.revoke();
  if(!current())throw std::runtime_error("shell.run user intent expired before dispatch");
  ++shellDispatched;return true;
 };
 const auto shellRefused=[](const auto& invokeWithPermit,const char* expected){
  try{invokeWithPermit();return false;}catch(const std::runtime_error& error){return std::string_view(error.what())==expected;}
 };
 reset();auto shell=receiveRtss("shell.run",scopedShell);testMirrors.revoke();
 require(shellRefused([&]{shell(scopedShell);},"shell.run public power admission retired before dispatch")&&
  registrations==1&&shellEntered==0&&shellDispatched==0,"queued shell never enters dispatch after same-publication revocation");
 require(receiveRtss("shell.run",scopedShell)(scopedShell)==true&&shellEntered==1&&shellDispatched==1,"new scoped shell request can dispatch");
 reset();testHardwareAllowed=false;shell=receiveRtss("shell.run",scopedShell);testHardwareAllowed=true;
 require(shellRefused([&]{shell(scopedShell);},"shell.run public power admission retired before dispatch")&&
  registrations==0&&shellEntered==1,"scoped shell cannot borrow later Ready");
 revokeBeforeDispatch=true;
 require(shellRefused([&]{receiveRtss("shell.run",scopedShell)(scopedShell);},"shell.run user intent expired before dispatch")&&
  shellEntered==2&&shellDispatched==1,"same sticky admission reaches the shell dispatch port");
 reset();require(!receiveRtss("shell.run",json{{"program","fixture-only"}})&&registrations==0,"unscoped shell retains original route");
 const auto optiArgs=json{{"expectedPowerPublicationRevision",23u}};
 g_scopedShellRun=[](const json&,bool opti,const std::function<bool()>& current,const ShellPowerRegistration* registration)->json {
  require(opti&&registration&&current()&&registrations==1,"Opti worker receives original registration");
  auto event=::CreateEventW(nullptr,TRUE,FALSE,nullptr);
  require(event!=nullptr,"Opti fixture event created");
  auto link=registration->linkEvent(event);
  testMirrors.revoke();
  const bool signaled=realEventWait(event,0)==WAIT_OBJECT_0;
  realEventClose(event);
  require(link&&signaled&&!current(),"ingress revocation signals the linked Opti child event");
  return true;
 };
 auto opti=receiveRtss("optiClient.mutate",optiArgs);testMirrors.revoke();
 require(shellRefused([&]{opti(optiArgs);},"OPT_POWER_RETIRED")&&registrations==1,"queued Opti cannot enter worker after same-publication revoke");
 reset();require(receiveRtss("optiClient.mutate",optiArgs)(optiArgs)==true,"fresh Opti reaches its dedicated route");
 reset();require(shellRefused([&]{receiveRtss("optiClient.mutate",json{{"expectedPowerPublicationRevision",22u}});},"shell.run original power publication expired")&&registrations==0,"stale Opti publication cannot register at ingress");
 g_scopedShellRun=nullptr;
 const json exit={{"pid",100},{"exitOf","100"}};
 const auto retiredExit=[](const json& result){return result["pid"]==100&&result["exitOf"]=="100"&&result["exitConfirmed"]==false&&result.value("powerRetired",false);};
 reset();auto exitRead=receiveRtss("process.identity",exit);testMirrors.revoke();
 require(retiredExit(exitRead(exit))&&registrations==1&&osfacts::s.opens==0,"revoked queued exact exit read never opens a process");
 reset();testHardwareAllowed=false;exitRead=receiveRtss("process.identity",exit);testHardwareAllowed=true;
 require(retiredExit(exitRead(exit))&&registrations==0&&osfacts::s.opens==0,"exit read cannot borrow a later Ready");
 reset();require(!receiveRtss("process.identity",json{{"pid",100}})&&registrations==0,"plain identity is not routed into the sleep-read binder");
 require(retiredExit(processExitIdentityResult(exit,{}))&&osfacts::s.opens==0,"unbound exact exit read refuses inspection");
 reset();osfacts::s.rows[0].birth=101;
 require(receiveRtss("process.identity",exit)(exit)["exitConfirmed"]==true&&osfacts::s.opens==1,"different birth proves exact prior exit");returned();
 reset();osfacts::s.rows[0].birth=101;affinityfacts::afterOpen=[]{testMirrors.revoke();};
 require(retiredExit(receiveRtss("process.identity",exit)(exit))&&osfacts::s.opens==1,"revocation during exact exit read drops otherwise conclusive evidence");returned();
 reset();osfacts::s.rows[0].birthFail=true;
 const auto unknownExit=receiveRtss("process.identity",exit)(exit);
 require(unknownExit["exitConfirmed"]==false&&!unknownExit.contains("powerRetired"),"unknown process evidence is distinct from power retirement");returned();
 const json names={{"names",{"RTSS"}}};
 const auto powerRetired=[](const json& reply){return reply.value("powerRetired",false)&&reply["known"]==false&&reply["processes"].empty();};
 reset();auto census=receiveRtss("proc.identities",names);testMirrors.revoke();
 require(powerRetired(census(names))&&osfacts::s.queryCalls==0&&registrations==1,"queued census cannot scan after same-publication revocation");
 require(receiveRtss("proc.identities",names)(names)["known"]==true&&registrations==2&&osfacts::s.queryCalls>0,"a fresh admitted census can scan");
 reset();testHardwareAllowed=false;census=receiveRtss("proc.identities",names);testHardwareAllowed=true;
 require(powerRetired(census(names))&&osfacts::s.queryCalls==0&&registrations==0,"census received before Ready cannot borrow later admission");
 reset();require(powerRetired(handlers.at("proc.identities")(names))&&osfacts::s.queryCalls==0,"unbound census cannot scan");
 reset({{100,L"RTSS.exe"},{101,L"RTSS.exe"}});
 const auto interrupted=ymcc::rtssprocess::observe({L"RTSS"},[]{return osfacts::s.opens==0;});
 require(!interrupted.known&&interrupted.error==ERROR_CANCELLED&&interrupted.processes.empty()&&osfacts::s.opens==1,"retired read drops partial identities and does not open second process");returned();
 const auto retired=[](const auto& fn){try{fn();return false;}catch(const std::runtime_error& error){return std::string_view(error.what()).find("RTSS discovery")!=std::string_view::npos;}};
 reset();auto affinity=receiveRtss("rtss.setAffinityExact",args());
 testMirrors.revoke();auto result=affinity(args());
 require(result["reason"]=="context-changed"&&affinityfacts::opens==0&&affinityfacts::sets==0,"queued affinity cannot requalify after revocation of unchanged publication");
 require(registrations==1,"affinity registers exactly once at ingress");
 result=write(args());require(result["applied"]==true&&affinityfacts::sets==1,"new affinity request works after revocation");
 reset();affinityfacts::afterRead=[]{testMirrors.revoke();};result=write(args());
 require(result["reason"]=="context-changed"&&result["matched"]==true&&affinityfacts::sets==0,"mask read revocation blocks held-process commit");
 reset();affinityfacts::afterSet=[]{testMirrors.revoke();};result=write(args());
 require(result["ok"]==true&&result["applied"]==true&&affinityfacts::sets==1,"revocation after real commit keeps readback receipt");
 reset();result=handlers.at("rtss.setAffinityExact")(args());
 require(result["reason"]=="context-changed"&&affinityfacts::opens==0&&registrations==0,"forged private affinity fields do not authorize unbound entry");
 reset();affinity=receiveRtss("rtss.setAffinityExact",args());osfacts::s.tick+=5000;
 require(affinity(args())["reason"]=="context-changed"&&affinityfacts::opens==0,"exact five-second ingress expiry refuses before opening process");
 const json query={{"powerScope",{7,0,0}},{"powerPublicationRevision",23u}};
 reset();auto discovery=receiveRtss("rtss.findRegisteredInstall",query);testMirrors.revoke();
 require(retired([&]{discovery(query);})&&registryReads==0,"queued discovery cannot requalify after revocation of unchanged publication");
 require(registrations==1,"discovery registers exactly once at ingress");
 discovery=receiveRtss("rtss.findRegisteredInstall",query);
 require(discovery(query)==json{{"known",true},{"directory","G:\\FixtureOnly\\RTSS"}}&&registrations==2&&registryReads==1,"new discovery returns original receipt after revocation");
 reset();discovery=receiveRtss("rtss.findRegisteredInstall",query);++testPublication;
 require(retired([&]{discovery(query);})&&registryReads==0,"publication change cancels queued discovery before query");
 reset();discovery=receiveRtss("rtss.findRegisteredInstall",query);duringRegistry=[]{testMirrors.revoke();};
 require(retired([&]{discovery(query);})&&registryReads==1,"retired registry result is not returned");
 reset();require(retired([&]{handlers.at("rtss.findRegisteredInstall")(query);})&&registryReads==0&&registrations==0,"unbound discovery cannot query registry");
 require(retired([&]{receiveRtss("rtss.findRegisteredInstall",json::object());})&&registrations==0,"missing explicit publication is rejected before enqueue");
}
#endif
static json readIdentities(const json& args){
#ifdef YMCC_RTSS_QUEUE_FIXTURE
 return receiveRtss("proc.identities",args)(args);
#else
 return handlers.at("proc.identities")(args);
#endif
}
static void tests(){
 reset();auto seen=readIdentities({{"names",{"RTSS"}}});require(seen.at("known")==true&&seen.at("processes").size()==1,"real identity RPC returns one live matching process");
 require(seen["processes"][0]["pid"]==100&&seen["processes"][0]["processCreated"]=="100","identity PID/birth serialized exactly");returned();
 osfacts::s.rows[0].birth=134380833279081855ULL;seen=readIdentities({{"names",{"RTSS.exe"}}});require(seen["processes"][0]["processCreated"]=="134380833279081855","birth above JS integer limit stays decimal string");
 reset();seen=readIdentities({{"names",json::array()}});require(seen.at("known")==true&&seen["processes"].empty()&&osfacts::s.queryCalls==0,"empty list needs no topology query");
 reset({{100,L"unrelated.exe"}});seen=readIdentities({{"names",{"RTSS"}}});require(seen.at("known")==true&&seen["processes"].empty(),"complete unmatched census is known empty");
 reset();osfacts::s.rows[0].session=8;seen=readIdentities({{"names",{"RTSS"}}});require(seen.at("known")==true&&seen["processes"].empty(),"foreign session is not a current-session identity");
 for(int guard=0;guard<8;++guard){reset();auto& row=osfacts::s.rows[0];if(guard==0)row.sessionFail=true;if(guard==1)row.openFail=true;if(guard==2)row.alive=false;if(guard==3)row.pathFail=true;if(guard==4)row.birthFail=true;if(guard==5)row.heldPid=777;if(guard==6)row.heldSession=8;if(guard==7)row.birth=0;seen=readIdentities({{"names",{"RTSS"}}});require(seen["known"]==false&&seen["processes"].empty(),"unverifiable identity must not become absence/partial authority");returned();}
 reset();osfacts::s.rows[0].path=LR"(Q:\Other\other.exe)";seen=readIdentities({{"names",{"RTSS"}}});require(seen["known"]==true&&seen["processes"].empty(),"reused PID image mismatches stale name hint");
 reset();osfacts::s.mode=osfacts::QueryMode::failed;seen=readIdentities({{"names",{"RTSS"}}});require(seen["known"]==false&&seen["processes"].empty(),"failed owner census is unknown");
 reset({{100,L"RTSS.exe"},{101,L"RTSS.exe"}});osfacts::s.mode=osfacts::QueryMode::unsupported;osfacts::s.partial=true;seen=readIdentities({{"names",{"RTSS"}}});require(seen["known"]==false&&seen["processes"].empty(),"partial old-system table cannot export an early identity");returned();
 reset();auto result=write(args());require(result["ok"]==true&&result["matched"]==true&&result["applied"]==true&&affinityfacts::applied==1&&affinityfacts::sets==1,"exact identity receives original fixed0xA0 once with readback");returned();
 for(int guard=0;guard<10;++guard){reset();auto& row=osfacts::s.rows[0];if(guard==0)row.birth=101;if(guard==1)row.path=LR"(Q:\Different\RTSS.exe)";if(guard==2)row.heldPid=777;if(guard==3)row.heldSession=8;if(guard==4)row.alive=false;if(guard==5)row.openFail=true;if(guard==6)row.pathFail=true;if(guard==7)row.birthFail=true;if(guard==8)row.heldSessionFail=true;if(guard==9)osfacts::s.ownSessionFail=true;result=write(args());require(result["ok"]==false&&result["applied"]==false&&affinityfacts::sets==0,"held PID/birth/path/session/liveness must gate write");returned();}
 reset();result=write(args(100,100,LR"(Q:\Foo\game.exe)"));require(result["ok"]==false&&affinityfacts::sets==0,"unrelated image never receives RTSS fixed affinity");
 for(int gate=0;gate<4;++gate){reset();if(gate==0)testHardwareAllowed=false;if(gate==1)testPowerGeneration=8;if(gate==2)g_gameCorePolicyPid=100;if(gate==3)g_exitRequested=true;result=write(args());require(result["ok"]==false&&affinityfacts::sets==0,"hardware/power/lease/exit gate refuses writes");returned();}
 reset();affinityfacts::afterRead=[]{testHardwareAllowed=false;};result=write(args());require(result["ok"]==false&&affinityfacts::sets==0,"revocation during mask read rechecked before commit");returned();
 reset();osfacts::s.tick=2000;result=write(args());require(result["ok"]==false&&affinityfacts::sets==0,"expired queued request cannot apply to a still-live process");returned();
 reset();affinityfacts::afterRead=[]{osfacts::s.tick=6000;};result=write(args());require(result["ok"]==false&&affinityfacts::sets==0,"queue budget exhausted during read is rechecked before write");returned();
 reset();affinityfacts::masks[100]={0x1F,0x1F};result=write(args());require(result["ok"]==false&&affinityfacts::sets==0,"unsupported CPU bits do not authorize requested mask");
 reset();affinityfacts::readFail=true;result=write(args());require(result["ok"]==false&&affinityfacts::sets==0,"mask query failure performs no write");
 reset();affinityfacts::setFail=true;result=write(args());require(result["ok"]==false&&result["applied"]==false&&affinityfacts::sets==1&&affinityfacts::applied==0,"denied set is not falsely confirmed");
 reset();affinityfacts::readbackFail=true;result=write(args());require(result["ok"]==false&&result["applied"]==true&&affinityfacts::sets==1,"missing receipt reports applied-but-unconfirmed without rollback");
 reset();affinityfacts::mismatch=true;result=write(args());require(result["ok"]==false&&result["applied"]==true&&affinityfacts::sets==1,"external readback mismatch never triggers second write");
 reset();affinityfacts::afterSet=[]{testHardwareAllowed=false;};result=write(args());require(result["ok"]==true&&result["applied"]==true&&affinityfacts::sets==1,"allowed committed write finishes receipt after revocation");returned();
 for(const auto& leaf:{L"EncoderServer64.exe",L"RTSSHooksLoader64.exe"}){reset();const std::wstring path=LR"(Q:\FixtureOnly\)"+std::wstring(leaf);osfacts::s.rows[0].path=path;result=write(args(100,100,path));require(result["ok"]==true&&affinityfacts::sets==1,"original selected family leaf remains supported");returned();}
 reset();const auto beforeQueries=osfacts::s.queryCalls;result=write(args());require(result["ok"]==true&&osfacts::s.queryCalls==beforeQueries,"exact write revalidates held identity without another global census");returned();
#ifdef YMCC_RTSS_QUEUE_FIXTURE
 queueTests();
#endif
 std::cout<<json{{"passed",true},{"checks",checks},{"actualRuntimeHeader",true},{"actualRpcHandlers",true},{"realProcessOrAffinityOperations",false}}.dump()<<"\n";
}
int main(){try{registerHandlers();tests();return 0;}catch(const std::exception& error){std::cerr<<"FAIL "<<error.what()<<"\n";return 1;}}
