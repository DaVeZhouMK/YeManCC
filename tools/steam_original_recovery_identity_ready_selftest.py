"""Compiled consumers for the ordinary private-identity-ready forwarding edge.
Exact production predicates, callback, queue, and caller block; no live APIs.
"""
from pathlib import Path
import argparse,hashlib,importlib.util,json,os,subprocess
CPP=r'''
#include <algorithm>
#include <optional>
#include <atomic>
#include <climits>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>
#include "json.hpp"
#include "steam_game_link_state.h"
#include "steam_original_recovery_policy.h"
#include "steam_native_record_identity.h"
using json=nlohmann::json;using DWORD=std::uint32_t;using ULONGLONG=unsigned long long;
// Ready-only dependency port: no issuer, friend, factory or constructible proof.
// The public proof stays owned by its real issuer; old cases use a local null.
namespace ymcc::steamgamefacts {
using StartupRemovalWatch=std::shared_ptr<void>; // No log-removal producer in the ready fixture.
class RunningLinkNativeRoleObservation final {
 RunningLinkNativeRoleObservation()=delete;
public:
 RunningLinkNativeRoleObservation(const RunningLinkNativeRoleObservation&)=delete;
 RunningLinkNativeRoleObservation(RunningLinkNativeRoleObservation&&)=delete;
 RunningLinkNativeRoleObservation& operator=(const RunningLinkNativeRoleObservation&)=delete;
 bool current()const noexcept{return false;}
 std::uint64_t account64()const noexcept{return 0;}
 std::uint32_t appid()const noexcept{return 0;}
 std::uint64_t fullGameId()const noexcept{return 0;}
};
}
enum class PowerLifecycle{Ready,Resuming,Suspending,Suspended};
std::atomic<bool> g_exitRequested{false},g_sleepRecoveryAutoEnabled{true};
std::atomic<ULONGLONG> g_sleepRecoveryAutoConfigEpoch{5},g_gameRulesEpoch{9};
std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
ULONGLONG power=7;
bool classified=true;
ULONGLONG currentPowerGeneration(){return power;}
bool sharedSleepWakeClassified(ULONGLONG g){return g==power&&classified&&g!=0;}
unsigned eventSignals=0;bool SetEvent(void*){++eventSignals;return true;}
ULONGLONG GetTickCount64(){return 1;} // Deterministic fixture clock; no Windows API.
namespace SteamOriginalRecovery{
using Trigger=ymcc::steamOriginal::Trigger;using Identity=ymcc::steamOriginal::Identity;using Scope=ymcc::steamOriginal::Scope;
// Explicit data DTO for the Ready-only consumer. This is not production Control.
// Loss notices/selection receipts, native scopes and continuation owners are outside
// this fixture: the actual Ready predicate/callback/queue/caller remain extracted.
struct StartupFreshWait;
struct StartupCommandWait;
@@PENDING@@
@@FIRST_BINDING@@
struct Control {
 std::mutex mx;std::condition_variable cv;
 bool stop=false;std::atomic<bool> startupPending{true};std::deque<Pending> pending;
 std::shared_ptr<void> observationEvent;
 unsigned long long sequence=0,observationSequence=0;std::uint64_t latestPower=0,deferredWake=0,capacityDeferredWake=0,lastQamWakeEdge=0,runningLossWakeRelay=0;
 FirstBindingHint firstBindingHint{};
 std::shared_ptr<void> boundSleepRequest;
 Identity observedTarget{},observedSteam{};unsigned long long observedRules=0;
 bool targetObserved=false,steamObserved=false,bindingQualified=false;
 unsigned long long bindingSerial=0;Identity boundGame{},boundSteam{};
 std::string boundGameId;std::uint32_t boundAppId=0;
 std::atomic<bool> active{false},ownsRunning{false},enabled{false};
 ymcc::steamOriginal::Admission admission,legacyAdmission;
 bool fixtureStartupContinuation=false; // External lifecycle port, absent in old cases.
};
struct CommandRetirement {};
static bool currentStartupContinuation(const std::shared_ptr<Control>& c) noexcept {
 return c&&c->fixtureStartupContinuation;
}
static void cancelStartupFreshLocked(const std::shared_ptr<Control>& c,CommandRetirement&) noexcept {
 c->fixtureStartupContinuation=false;
}
std::mutex lifecycleMx;std::shared_ptr<Control> control;
@@CURRENT@@
@@ENQUEUE@@
}
@@POWER_READY@@
@@OWNER_READY@@
namespace SteamGameLink{using namespace ymcc::steamlink;
@@GROUP_ROLE_READY@@
@@READY_PREDICATE@@
}
using namespace ymcc::steamlink;using namespace SteamOriginalRecovery;
constexpr DWORD originalApp=2388972698u;const std::string originalId="10260559608980439040";
struct Round{
 Evidence e;ymcc::steamrecordidentity::Read privateRecordIdentity;
 struct Client{DWORD pid=200,account=17;ULONGLONG created=2234;}client;
 struct Game{DWORD pid=100;ULONGLONG created=1234;}game;
 State state;std::uint32_t appid=originalApp;std::string gameId=originalId;std::uint64_t currentRecordRulesEpoch=9;
 ULONGLONG nativeRecordReadGeneration=7,capturePower=7;
 json detail=json::object();
 Round(){state.begin(1,5,1);e.enabled=e.transportAvailable=true;e.configEpoch=5;e.game=e.steam=IdentityStatus::Same;e.account=AccountStatus::Same;e.tracker=TrackerStatus::Exact;e.primary=PrimaryStatus::Exact;e.validator=ValidatorStatus::Accepted;e.ui=UiStatus::RunningAndListed;privateRecordIdentity={76561197960265745ULL,10260559608980439040ULL,originalApp,true,"observed"};}
 void forward(){using SteamGameLink::originalRecoveryIdentityReady;
 const std::shared_ptr<const ymcc::steamgamefacts::RunningLinkNativeRoleObservation> nativeGroupRole; // Same round, always null.
 @@READY_FORWARD@@
 }
};
unsigned checks=0;void check(bool value,const char*message){++checks;if(!value)throw std::runtime_error(message);}
Scope scope(){return{{300,1,3234,L"d:\\ymcc\\yemancc.exe"},{100,1,1234,L"d:\\game\\game.exe"},{200,1,2234,L"d:\\steam\\steam.exe"},9};}
void reset(){control=std::make_shared<Control>();auto c=control;g_exitRequested=false;g_sleepRecoveryAutoEnabled=true;g_sleepRecoveryAutoConfigEpoch=5;g_gameRulesEpoch=9;g_powerLifecycle=PowerLifecycle::Ready;eventSignals=0;c->enabled=true;c->ownsRunning=false;c->active=false;c->bindingQualified=true;c->bindingSerial=11;c->boundGame=scope().game;c->boundSteam=scope().steam;c->boundGameId=originalId;c->boundAppId=originalApp;c->observedTarget=c->boundGame;c->observedSteam=c->boundSteam;c->targetObserved=c->steamObserved=true;c->observedRules=9;}
void direct(DWORD gamePid=100,ULONGLONG born=1234,DWORD steamPid=200,ULONGLONG steamBorn=2234,const std::string&id=originalId,std::uint32_t appid=originalApp,ULONGLONG epoch=5,ULONGLONG rules=9){steamOriginalRecoveryIdentityReady(gamePid,born,steamPid,steamBorn,id,appid,epoch,rules);}
int main(){try{
 reset();Round round;round.privateRecordIdentity.available=false;round.forward();check(control->pending.empty(),"early unavailable identity queues nothing");round.privateRecordIdentity.available=true;round.forward();check(control->pending.size()==1,"ready ordinary read queues qualification");check(control->pending.front().kind==Trigger::TargetChanged&&control->pending.front().generation==0,"ready hint is TargetChanged observation only");check(control->bindingSerial==11&&control->boundGame==scope().game&&control->boundSteam==scope().steam,"ready hint does not replace binding");check(control->startupPending,"ready hint never clears startup pending");for(int i=0;i<20;i++)round.forward();check(control->pending.size()==1&&control->sequence==1&&control->observationSequence==1,"existing queue coalesces repeated ready reads");
 // ROG 195227: the first tracker read lost its owner before binding.
 auto unbound=[]{
   reset();power=7;classified=true;
   auto c=control;c->bindingQualified=false;c->bindingSerial=0;c->boundGame={};c->boundSteam={};
   c->boundGameId.clear();c->boundAppId=0;c->latestPower=7;
 };
 unbound();Round{}.forward();
 check(control->pending.size()==1,"ROG exact linked read must wake first binding");
 check(control->pending.front().kind==Trigger::TargetChanged&&!control->pending.front().generation&&
       !control->bindingQualified&&!control->boundGame.pid&&!control->boundSteam.pid&&control->boundGameId.empty(),
       "ROG hint has no target election or wake authority");
 control->pending.clear();
 for(int i=0;i<100;++i)Round{}.forward();
 check(control->pending.empty()&&control->sequence==1,"no repeated failed startup work for one pair");
 unbound();control->startupPending=false;Round{}.forward();check(control->pending.empty(),"spent startup");
 unbound();++control->observedTarget.birth;Round{}.forward();check(control->pending.empty(),"reused game PID");
 unbound();++control->observedSteam.birth;Round{}.forward();check(control->pending.empty(),"reused Steam PID");
 unbound();control->boundSleepRequest=std::make_shared<int>(1);Round{}.forward();check(control->pending.empty(),"sleep target retained");
 unbound();classified=false;Round{}.forward();check(control->pending.empty(),"classification pending");
 classified=true;Round{}.forward();check(control->pending.size()==1,"read after classification");
 // ROG: exact linked at tick 22132500, classification completed at
 // 22133265. The deferred Wake lacks a capture, and no second UI read
 // arrives before Steam logs back in. Preserve order and the two budgets.
 auto early=[&]{unbound();control->deferredWake=7;classified=false;Round{}.forward();};
 early();steamOriginalRecoveryPowerReady(7);check(control->pending.empty(),"no work before classification");
 classified=true;steamOriginalRecoveryPowerReady(7);
 check(control->pending.size()==2&&control->pending[0].kind==Trigger::Wake&&control->pending[0].generation==7&&
       control->pending[1].kind==Trigger::TargetChanged&&!control->pending[1].generation,
       "ROG classification must relay the early read behind the deferred wake");
 control->pending.clear();steamOriginalRecoveryPowerReady(7);Round{}.forward();
 check(control->pending.size()==1&&control->pending.front().kind==Trigger::Wake,
       "repeated ready never replays the first binding hint");
 for(unsigned change=0;change<8;++change){
   early();
   switch(change){
     case 0:++control->observedTarget.birth;break;
     case 1:++control->observedSteam.birth;break;
     case 2:++g_gameRulesEpoch;break;
     case 3:++g_sleepRecoveryAutoConfigEpoch;break;
     case 4:control->boundSleepRequest=std::make_shared<int>(1);break;
     case 5:control->startupPending=false;break;
     case 6:control->bindingQualified=true;break;
     case 7:control->enabled=false;break;
   }
   classified=true;steamOriginalRecoveryPowerReady(7);
   check(control->pending.size()==1&&control->pending.front().kind==Trigger::Wake,"stale first binding must stay inert");
 }
 unbound();power=8;Round{}.forward();check(control->pending.empty(),"stale generation");
 unbound();Round crossed;crossed.capturePower=6;crossed.forward();check(control->pending.empty(),"crossed read");
 unbound();control->fixtureStartupContinuation=true;Round{}.forward();check(control->pending.empty(),"do not disturb continuation");
 unbound();control->fixtureStartupContinuation=false;Round stopped;stopped.e.ui=UiStatus::NotRunning;stopped.forward();
 check(control->pending.empty(),"stopped overview cannot elect a target");
 // Win5 201544: after both ordinary routes finish, later healthy
 // samples must not repeatedly wake the worker just to rediscover that.
 reset();
 auto mark=[](auto& ledger,Trigger what){
   check(ledger.admit(scope(),{what,0,1},true).accepted,"setup available receipt");
 };
 mark(control->admission,Trigger::Startup);mark(control->legacyAdmission,Trigger::Startup);
 mark(control->admission,Trigger::TargetChanged);Round{}.forward();
 check(control->pending.size()==1,"second route still has a target check");
 control->pending.clear();mark(control->legacyAdmission,Trigger::TargetChanged);
 for(int i=0;i<196;++i){Round{}.forward();control->pending.clear();}
 check(control->sequence==1,"Win5 replayed exhausted ordinary observations");
 for(const auto* ledger:{&control->admission,&control->legacyAdmission}){
   check(ledger->preview(scope(),{Trigger::Wake,8,99},true).accepted,"wake still available");
   check(ledger->preview(scope(),{Trigger::RunningLost,0,99},true).accepted,"loss still available");
 }
 reset();mark(control->admission,Trigger::TargetChanged);mark(control->legacyAdmission,Trigger::TargetChanged);
 Round{}.forward();check(control->pending.size()==1,"startup not consumed");
 reset();control->active=true;Round{}.forward();check(control->pending.size()==1,"ready signal during finishing qualification is queued not lost");
 reset();control->ownsRunning=true;Round{}.forward();check(control->pending.empty(),"healthy owned instance queues nothing");
 using Bad=std::pair<const char*,std::function<void(Round&)>>;const std::vector<Bad> bad={
 {"missing private",[](auto&r){r.privateRecordIdentity.available=false;}},{"wrong full native id",[](auto&r){++r.privateRecordIdentity.gameId64;}},{"wrong full tracker id",[](auto&r){r.gameId="10260559608980439041";control->boundGameId=r.gameId;}},{"wrong app",[](auto&r){++r.privateRecordIdentity.appid;}},{"account mismatch",[](auto&r){++r.privateRecordIdentity.account64;}},{"zero account",[](auto&r){r.client.account=0;}},{"not enabled",[](auto&r){r.e.enabled=false;}},{"no transport",[](auto&r){r.e.transportAvailable=false;}},{"old read epoch",[](auto&r){r.e.configEpoch=4;}},{"game unknown",[](auto&r){r.e.game=IdentityStatus::Unknown;}},{"steam changed",[](auto&r){r.e.steam=IdentityStatus::Changed;}},{"account changed",[](auto&r){r.e.account=AccountStatus::Changed;}},{"tracker unknown",[](auto&r){r.e.tracker=TrackerStatus::Unknown;}},{"primary differs",[](auto&r){r.e.primary=PrimaryStatus::Different;}},{"validator rejected",[](auto&r){r.e.validator=ValidatorStatus::Rejected;}},{"UI not running",[](auto&r){r.e.ui=UiStatus::NotRunning;}},{"UI missing list",[](auto&r){r.e.ui=UiStatus::RunningMissingList;}},{"global OFF",[](auto&){g_sleepRecoveryAutoEnabled=false;}},{"epoch moved",[](auto&){g_sleepRecoveryAutoConfigEpoch=6;}},{"rules moved",[](auto&){g_gameRulesEpoch=10;}},{"power not ready",[](auto&){g_powerLifecycle=PowerLifecycle::Resuming;}},{"exit pending",[](auto&){g_exitRequested=true;}}
 };for(const auto&b:bad){reset();Round r;b.second(r);r.forward();check(control->pending.empty(),b.first);}
 using OwnerBad=std::pair<const char*,std::function<void()>>;const std::vector<OwnerBad> ownerBad={
 {"owner stopped",[]{control->stop=true;}},{"owner disabled",[]{control->enabled=false;}},{"owner healthy",[]{control->ownsRunning=true;}},{"owner global OFF",[]{g_sleepRecoveryAutoEnabled=false;}},{"owner epoch current",[]{g_sleepRecoveryAutoConfigEpoch=6;}},{"owner rules current",[]{g_gameRulesEpoch=10;}},{"owner power ready",[]{g_powerLifecycle=PowerLifecycle::Suspending;}},{"owner exit",[]{g_exitRequested=true;}},{"owner other game",[]{++control->boundGame.pid;}},{"owner game reuse",[]{++control->boundGame.birth;}},{"owner other steam",[]{++control->boundSteam.pid;}},{"owner steam reuse",[]{++control->boundSteam.birth;}},{"owner full id",[]{control->boundGameId="10260559608980439041";}},{"owner app id",[]{++control->boundAppId;}},{"owner changed observed target",[]{++control->observedTarget.pid;}},{"owner changed observed steam",[]{++control->observedSteam.birth;}},{"owner observed rules",[]{++control->observedRules;}}
 };for(const auto&b:ownerBad){reset();b.second();direct();check(control->pending.empty(),b.first);}
 reset();direct(0);check(control->pending.empty(),"zero game cannot match original");reset();direct(100,1234,200,2234,originalId,originalApp,0,9);check(control->pending.empty(),"zero epoch rejected");reset();direct(100,1234,200,2234,originalId,originalApp,5,0);check(control->pending.empty(),"zero rules rejected");reset();control.reset();direct();check(!control,"missing owner never recreated");
 reset();control->startupPending=false;auto admitted=control->admission.admit(scope(),{Trigger::Wake,7,1},true);check(admitted.accepted&&admitted.recoveryAllowed,"wake admitted before ready hint");Round{}.forward();check(control->pending.size()==1,"ready hint can only queue observation after consumed wake");check(!control->admission.preview(scope(),{Trigger::Wake,7,99},true).accepted,"ready hint never refunds consumed wake");check(!control->startupPending,"ready hint never revives startup");auto observation=control->admission.admit(scope(),{Trigger::TargetChanged,0,control->pending.front().sequence},true);check(observation.accepted&&!observation.recoveryAllowed,"requeued ordinary event cannot mutate");
 std::cout<<json({{"passed",true},{"checks",checks},{"exactProductionConsumers",true},{"liveProcessCalls",0},{"sleepActions",0},{"steamMutations",0}}).dump()<<"\n";return 0;
 }catch(const std::exception&e){std::cerr<<e.what()<<"\n";return 1;}}
'''
def run(output):
 repo=Path(__file__).resolve().parents[1];out=Path(output).resolve()
 if out==repo or repo in out.parents or out in repo.parents:raise RuntimeError('fresh external output required')
 if out.exists() and any(out.iterdir()):raise RuntimeError('fresh output required')
 out.mkdir(parents=True,exist_ok=True)
 spec=importlib.util.spec_from_file_location('ready_source_extractor',repo/'tools/steam_original_recovery_authority_selftest.py');ex=importlib.util.module_from_spec(spec);spec.loader.exec_module(ex)
 paths=['native/steam_original_recovery_runtime.h','native/steam_game_link_runtime.h','native/steam_original_recovery_policy.h','native/steam_game_link_state.h','native/steam_native_record_identity.h','deps/json/json.hpp']
 sources={n:(repo/n).read_bytes() for n in paths};runtime=sources[paths[0]].decode('utf-8-sig');link=sources[paths[1]].decode('utf-8-sig')
 extracted={'FIRST_BINDING':ex.extract(runtime,r'\bstruct\s+FirstBindingHint\s*\{',True),'PENDING':ex.extract(runtime,r'\bstruct\s+Pending\s*\{',True),'CURRENT':ex.function(runtime,'current'),'ENQUEUE':ex.function(runtime,'enqueue'),'POWER_READY':ex.function(runtime,'steamOriginalRecoveryPowerReady'),'OWNER_READY':ex.function(runtime,'steamOriginalRecoveryIdentityReady'),'GROUP_ROLE_READY':ex.function(link,'originalGroupRoleReady'),'READY_PREDICATE':ex.function(link,'originalRecoveryIdentityReady')}
 body=ex.function(link,'run');extracted['READY_FORWARD']=ex.extract(body,r'\bif\s*\(originalRecoveryIdentityReady\s*\([^;{}]*\)\)\s*\{\s*steamOriginalRecoveryIdentityReady\s*\(')
 location=body.index(extracted['READY_FORWARD']);bracket=body.index('const bool originalIdentityBracketMatched=')
 wiring={'afterFinalIdentityBracket':location>bracket,'afterExistingReadIdentityChecks':body.rfind('finishReadIdentity();',0,location)>0,'beforePublishingEvidence':body.index('publish(c,std::move(detail)')>location}
 cpp=CPP
 for k,v in extracted.items():
  token='@@'+k+'@@'
  if cpp.count(token)!=1:raise RuntimeError('missing production token:'+k)
  cpp=cpp.replace(token,v)
 for name,data in sources.items():
  if name not in paths[:2]:(out/Path(name).name).write_bytes(data)
 env={k:v for k,v in os.environ.items() if k.upper() not in ('CL','_CL_','LINK','_LINK_')}
 locked=r'''@echo off
setlocal
set "VCTOOLS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207"
set "SDK=C:\Program Files (x86)\Windows Kits\10"
set "SDKVERSION=10.0.26100.0"
set "INCLUDE=%VCTOOLS%\include;%SDK%\Include\%SDKVERSION%\um;%SDK%\Include\%SDKVERSION%\shared;%SDK%\Include\%SDKVERSION%\ucrt"
set "LIB=%VCTOOLS%\lib\x64;%SDK%\Lib\%SDKVERSION%\um\x64;%SDK%\Lib\%SDKVERSION%\ucrt\x64"
set "PATH=%SystemRoot%\System32;%VCTOOLS%\bin\Hostx64\x64;%PATH%"
'''
 # Use the exact extracted callback statement, including its original EOL bytes.
 ready_forward=extracted['READY_FORWARD'];ready_call_start=ready_forward.index('steamOriginalRecoveryIdentityReady(')
 ready_call=ready_forward[ready_call_start:ready_forward.index(';',ready_call_start)+1]
 variants=[('positive',None),('old-missing-forward',(ready_call,'(void)game;')),('ignore-account',('&&std::uint32_t(privateIdentity.account64)==account','')),('ignore-full-id',('&&gameId==std::to_string(fullId)','')),('owner-ignore-epoch',('g_sleepRecoveryAutoConfigEpoch.load()!=configEpoch','false')),('owner-ignore-owned',('||c->ownsRunning.load()','')),('refund-consumed',('    // consumer re-reads the unique valve, Steam session and private identity.','    c->admission=ymcc::steamOriginal::Admission{};'))]
 results=[]
 for name,mutation in variants:
  code=cpp
  if mutation:
   if code.count(mutation[0])!=1:raise RuntimeError('negative mutation not unique:'+name)
   code=code.replace(*mutation)
  case=out/name;case.mkdir();(case/'fixture.cpp').write_text(code,encoding='utf-8');script=case/'Build.cmd';script.write_text(locked+f'cd /d "{case}"\ncl /nologo /std:c++20 /O2 /EHsc /MT /utf-8 fixture.cpp /I"{out}" /Fe:fixture.exe\nexit /b %errorlevel%\n',encoding='ascii')
  built=subprocess.run(['cmd.exe','/d','/c',str(script)],capture_output=True,env=env);(case/'compile.stdout').write_bytes(built.stdout);(case/'compile.stderr').write_bytes(built.stderr)
  item={'name':name,'compileReturnCode':built.returncode,'sourceSha256':hashlib.sha256(code.encode()).hexdigest()}
  if built.returncode==0:
   ran=subprocess.run([str(case/'fixture.exe')],capture_output=True,env=env);(case/'run.stdout').write_bytes(ran.stdout);(case/'run.stderr').write_bytes(ran.stderr);item['returnCode']=ran.returncode;item['passed']=ran.returncode==(0 if name=='positive' else 1)
   if name=='positive' and ran.returncode==0:item['result']=json.loads(ran.stdout)
  else:item['passed']=False
  results.append(item)
 drift=[n for n,b in sources.items() if (repo/n).read_bytes()!=b]
 result={'schema':'ymcc.exact-production-identity-ready-consumer.v1','passed':all(x['passed'] for x in results) and all(wiring.values()) and not drift,'variants':results,'callerWiring':wiring,'productionExtracts':{k:hashlib.sha256(v.encode()).hexdigest() for k,v in extracted.items()},'sourceDrift':drift,'liveProcessCalls':0,'steamMutations':0,'sleepActions':0,'actualPassivePushCoverageProven':False,'fixtureDtos':{'Control':'explicit-ready-only-data','continuationPorts':'explicit-inert-old-cases','productionControlExtracted':False,'runningLossCoverageProven':False,'nativeSelectionReceiptSynthesized':False,'groupRoleProof':'unconstructible-false-zero-only-port','nativeGroupRole':'const-same-round-local-null','groupRolePositiveCoverageProven':False}}
 (out/'result.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8');return result
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',type=Path,required=True);a=p.parse_args();r=run(a.output);print(json.dumps(r));raise SystemExit(0 if r['passed'] else 1)
