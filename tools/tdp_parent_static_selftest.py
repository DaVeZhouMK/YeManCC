"""Compile the real parent shell handler/logger against isolated helper fixtures.
The only real helper invocation is NO ARGUMENTS (usage rc=2) or a broken
PyInstaller runtime which cannot enter Python. No TDP/driver command is issued.
"""
from __future__ import annotations
import argparse,hashlib,json,os,pathlib,shutil,subprocess,zipfile
import sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
from log_frequency_selftest import ROOT,extract
from steam_log_export_selftest import PRELUDE as ARCHIVE_PRELUDE
PRELUDE=r"""
#define NOMINMAX
#include <windows.h>
#include <wincrypt.h>
#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <thread>
#include <string>
#include <memory>
#include <unordered_set>
#include <set>
#include <cwctype>
#include "json.hpp"
#include "tdp_static_observation.h"
#include "sleep_fact_log_record.h"
#include "steam_log_export.h"
#include "sleep_export_diagnostics.h"
#include "log_export_evidence.h"
#include "log_ai_index.h"
#include <functional>
#include "buffered_domain_log.h"
#include "process_efficiency.h"
#include "sleep_power_state.h"
#include "sleep_power_revocation.h"
using json=nlohmann::json;namespace fspath=std::filesystem;
static std::wstring g_testRoot,kTdpDaemonExe,POWER_CONTROL_DIR;
static std::wstring yemancc_data_dir(){const auto dir=fspath::path(g_testRoot)/L"data";fspath::create_directories(dir);return dir.wstring();}
static std::atomic<unsigned long long> g_powerGeneration{1};
static std::atomic<int> g_powerLifecycle{0};
static const char* powerLifecycleName(int){return "fixture-ready";}
static unsigned timestampCalls=0;static std::string nativeLifecycleTimestamp(){++timestampCalls;return "2026-10-11T16:00:00.000";}
static std::atomic<bool> g_domainLogEnabled[2]={false,false},g_poolCancel{false},g_exitRequested{false},g_tdpDaemonStopSent{false};
static unsigned long long kLogMaxBytes=5ull*1024*1024;
static std::mutex g_tdpObservationMx;
static ymcc::logging::BufferedDomainLog g_tdpObservationStreams[2];
static std::atomic<unsigned long long> g_tdpObservationFailures{0};
static unsigned hardwareLeaseCalls=0;static bool allowMockHardwareLease=false;
struct MachineIdentity{std::string deviceClass,product,processor;}; static MachineIdentity g_machineIdentity;
struct HardwareWriteLease{explicit HardwareWriteLease(const char*){++hardwareLeaseCalls;if(!allowMockHardwareLease)throw std::runtime_error("fixture forbids ALL hardware writes");}};
static bool fixtureHardwareWriteAllowed=false;
static bool hardwareWriteAllowed(){return fixtureHardwareWriteAllowed;}
// This parent fixture owns no Decky mirror peer. Keep its new shell guard
// fail-closed while compiling the unchanged real shell/daemon consumers.
struct ParentFixtureMirrorBroker {
    bool acceptsRequest(const std::string&,const std::string&,unsigned long long)const{return false;}
};
static ParentFixtureMirrorBroker g_deckyMirrorBroker;
static bool sameFinalPath(const std::wstring& a,const std::wstring& b){return _wcsicmp(a.c_str(),b.c_str())==0;}
static std::string nextTdpRequestId(){return "fixture-request";}
"""
DAEMON_POWER_FIXTURE=r"""
static unsigned pipeCalls=0;static bool pipeThrows=false,pipeStale=false;static json mockPipeResult;
static bool sharedResumeReady=true;
static std::uint64_t sharedSuspendSerial=3,sharedNotificationSequence=20,sharedPublicationRevision=71;
static unsigned powerReadsUntilAdvance=0,powerReadsUntilPublication=0;
static ymcc::sleeppower::RevocationMirrors daemonRevocations;
static unsigned long long currentPowerGeneration(){return g_powerGeneration.load();}
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* value,std::uint32_t bytes) noexcept {
 if(bytes!=sizeof(*value))return 0;
 if(powerReadsUntilAdvance&&!--powerReadsUntilAdvance)++sharedNotificationSequence;
 if(powerReadsUntilPublication&&!--powerReadsUntilPublication)++sharedPublicationRevision;
 *value={};value->generation=g_powerGeneration.load();value->suspendSerial=sharedSuspendSerial;
 value->observedNotificationSequence=sharedNotificationSequence;
 value->publicationRevision=sharedPublicationRevision;
 value->flags=ymcc::sleeppower::kKnown|(sharedResumeReady?ymcc::sleeppower::kHardwareAllowed:ymcc::sleeppower::kNotificationPending);return 1;
}
[[maybe_unused]] static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out) noexcept {return ymcc::sleeppower::capturePower(readSharedSystemPower,out);}
[[maybe_unused]] static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power) noexcept {return ymcc::sleeppower::powerCurrent(readSharedSystemPower,power);}
static auto observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1& power){return daemonRevocations.observe(readSharedSystemPower,power);}
static json lastPipeRequest;
static void settleTdpDaemonBootstrap(bool = false){}
"""
DAEMON_MEMORY_PIPE=r"""
static json tdpDaemonPipeRequest(const json& req,DWORD,ULONGLONG=0,unsigned long long=0,const PowerPolicyWriteScope* = nullptr){
 ++pipeCalls;lastPipeRequest=req;if(pipeThrows)throw std::runtime_error("fixture-pipe-first-error Authorization: Bearer fixture-secret");if(pipeStale)++g_powerGeneration;
 json out=mockPipeResult;out["version"]=1;out["requestId"]=req["requestId"];return out;
}
"""
RESUME_PIPE_FIXTURE=r"""
static const wchar_t* kTdpDaemonPipeName=L"fixture-inert-pipe";
static std::mutex g_tdpPipeSessionMx;
static struct { HANDLE pipe=reinterpret_cast<HANDLE>(1),server=nullptr,event=reinterpret_cast<HANDLE>(2); } g_tdpPipeSession;
static DWORD fixtureTransfer=0;
static unsigned pipeCloses=0;
static void closeTdpPipeSessionLocked(){++pipeCloses;g_tdpPipeSession.pipe=INVALID_HANDLE_VALUE;}
static bool tdpVerifyPipeServer(HANDLE,DWORD*){throw std::runtime_error("unexpected real pipe connection");}
static BOOL fixtureWaitNamedPipe(LPCWSTR,DWORD){throw std::runtime_error("unexpected pipe reconnect");}
static BOOL fixtureWriteFile(HANDLE,const void* data,DWORD size,DWORD*,OVERLAPPED*){
 ++pipeCalls;lastPipeRequest=json::parse(std::string(static_cast<const char*>(data),size));fixtureTransfer=size;return TRUE;
}
static bool revokeOnReset=false,revokeAfterWrite=false;
static BOOL fixtureReadFile(HANDLE,void* data,DWORD size,DWORD*,OVERLAPPED*){
 if(revokeAfterWrite)daemonRevocations.revoke();
 json out=mockPipeResult;out["version"]=1;out["sessionVersion"]=2;out["requestId"]=lastPipeRequest["requestId"];
 const auto text=out.dump();if(text.size()>size)throw std::runtime_error("fixture reply does not fit");
 std::copy(text.begin(),text.end(),static_cast<char*>(data));fixtureTransfer=static_cast<DWORD>(text.size());return TRUE;
}
static BOOL fixtureResetEvent(HANDLE){if(revokeOnReset)daemonRevocations.revoke();return TRUE;}
static DWORD fixtureWait(HANDLE,DWORD){return WAIT_OBJECT_0;}
static BOOL fixtureResult(HANDLE,OVERLAPPED*,DWORD* size,BOOL){*size=fixtureTransfer;return TRUE;}
#define WaitNamedPipeW fixtureWaitNamedPipe
#define WriteFile fixtureWriteFile
#define ReadFile fixtureReadFile
#define ResetEvent fixtureResetEvent
#define WaitForSingleObject fixtureWait
#define GetOverlappedResult fixtureResult
"""
RESUME_ADMISSION_TESTS=r"""
int main(){
 allowMockHardwareLease=true;
 mockPipeResult={{"ok",true},{"rc",0}};
 const auto wakeGeneration=g_powerGeneration.load();
 const auto resume=[](json wakeArgs){return json{{"op","resume"},{"args",std::move(wakeArgs)},{"timeoutMs",500}};};
 const auto rejectedResume=[&](json wakeArgs){const auto before=pipeCalls;try{daemonHandler(resume(std::move(wakeArgs)));}catch(const std::exception&){return pipeCalls==before;}return false;};
 json cases=json::object();
 cases["delayed-resume-cannot-adopt-a-new-generation"]=rejectedResume({{"generation",wakeGeneration-1}});
 cases["resume-without-origin-cannot-adopt-native-generation"]=rejectedResume(json::object());
 cases["invalid-generation-cannot-be-promoted"]=rejectedResume({{"generation",-1}});
 cases["stale-same-generation-suspend-cannot-resume"]=rejectedResume({{"generation",wakeGeneration},{"powerScope",json::array({wakeGeneration,2,20})}});
 cases["stale-same-generation-ingress-cannot-resume"]=rejectedResume({{"generation",wakeGeneration},{"powerScope",json::array({wakeGeneration,3,19})}});
 cases["malformed-request-scope-cannot-resume"]=rejectedResume({{"generation",wakeGeneration},{"powerScope",json::array({wakeGeneration,3})}});
 const auto scope=[&](){return json{{"generation",wakeGeneration},{"powerScope",json::array({wakeGeneration,sharedSuspendSerial,sharedNotificationSequence})},{"powerPublicationRevision",sharedPublicationRevision}};};
 auto oldPublication=scope();++sharedPublicationRevision;
 cases["resume-from-older-publication-in-same-scope-performs-no-write"]=rejectedResume(oldPublication);
 sharedResumeReady=false;
 cases["pending-public-power-does-not-resume"]=rejectedResume(scope());
 sharedResumeReady=true;
 for(const auto [name,read]:std::array<std::pair<const char*,unsigned>,3>{{
    {"ingress-after-handler-admission",8},{"ingress-at-pipe-lock",9},{"ingress-before-transfer",10}}}){
   powerReadsUntilAdvance=read;
   cases[name]=rejectedResume(scope())&&!powerReadsUntilAdvance&&pipeCloses==0;
 }
 const auto before=pipeCalls;
 daemonHandler(resume(scope()));
 cases["current-resume-crosses-pipe-once-with-original-generation"]=pipeCalls==before+1&&lastPipeRequest["args"]["generation"]==wakeGeneration&&
     lastPipeRequest["args"]["suspendSerial"]==sharedSuspendSerial&&!lastPipeRequest["args"].contains("powerScope")&&
     !lastPipeRequest["args"].contains("powerPublicationRevision")&&pipeCloses==0;
 fixtureHardwareWriteAllowed=true;
 const auto set=[](const json& scope){return json{{"op","set"},{"args",{{"watts",31}}},{"powerScope",scope},{"powerPublicationRevision",sharedPublicationRevision},{"timeoutMs",500}};};
 const auto setScope=[&](){return json::array({wakeGeneration,sharedSuspendSerial,sharedNotificationSequence});};
 const auto rejectedSet=[&](json request){const auto count=pipeCalls;try{daemonHandler(std::move(request));}catch(const std::exception& e){
     return pipeCalls==count&&pipeCloses==0&&std::string(e.what()).find("(submitted=false)")!=std::string::npos;}return false;};
 auto unscopedSet=set(nullptr);unscopedSet.erase("powerScope");
 cases["set-without-origin-cannot-use-current-ready"]=rejectedSet(unscopedSet);
 auto missingPublication=set(setScope());missingPublication.erase("powerPublicationRevision");
 cases["set-without-publication-cannot-use-current-ready"]=rejectedSet(missingPublication);
 auto oldSet=set(setScope());++sharedPublicationRevision;
 cases["set-from-older-publication-in-same-scope-performs-no-write"]=rejectedSet(oldSet);
 powerReadsUntilPublication=10;
 cases["set-publication-retired-immediately-before-transfer"]=rejectedSet(set(setScope()))&&!powerReadsUntilPublication;
 powerReadsUntilPublication=0;
 const auto previousSuspend=setScope();++sharedSuspendSerial;
 cases["set-from-older-suspend-within-generation-performs-no-write"]=rejectedSet(set(previousSuspend));
 const auto previousIngress=setScope();++sharedNotificationSequence;
 cases["set-from-older-notification-within-suspend-performs-no-write"]=rejectedSet(set(previousIngress));
 sharedResumeReady=false;
 cases["pending-public-power-does-not-set"]=rejectedSet(set(setScope()));
 sharedResumeReady=true;
 for(const auto [name,read]:std::array<std::pair<const char*,unsigned>,3>{{
    {"set-revoked-after-handler-admission",8},{"set-revoked-at-pipe-lock",9},{"set-revoked-before-transfer",10}}}){
   powerReadsUntilAdvance=read;
   cases[name]=rejectedSet(set(setScope()))&&!powerReadsUntilAdvance;
   powerReadsUntilAdvance=0;
 }
 const auto count=pipeCalls;
 daemonHandler(set(setScope()));
 cases["current-set-crosses-healthy-pipe-once-with-original-operation"]=pipeCalls==count+1&&
     lastPipeRequest["args"]==json{{"watts",31}}&&!lastPipeRequest.contains("powerScope")&&pipeCloses==0;
 for(auto request:{set(setScope()),resume(scope())}){
   const auto op=request["op"].get<std::string>();
   const auto beforeWrite=pipeCalls,beforeLease=hardwareLeaseCalls;
   request["_nativeTdpDeadlineTick"]=0;
   request["_nativeTdpPowerGeneration"]=0;
   const auto permit=bindTdpDaemonPower(false,request);
   cases[op+"-receiver-overwrites-native-fields"]=request["_nativeTdpDeadlineTick"]>GetTickCount64()&&request["_nativeTdpPowerGeneration"]==g_powerGeneration.load();
   daemonRevocations.revoke(); // Same Ready snapshot throughout: only the original registration can catch this.
   try{actualDaemonHandler(request,permit.get());cases[op+"-sticky-queue-revocation"]=false;}
   catch(const std::exception& e){cases[op+"-sticky-queue-revocation"]=pipeCalls==beforeWrite&&hardwareLeaseCalls==beforeLease&&std::string(e.what()).find("submitted=false")!=std::string::npos;}
   revokeOnReset=true;
   try{daemonHandler(request);cases[op+"-sticky-revocation-at-transfer"]=false;}
   catch(const std::exception& e){cases[op+"-sticky-revocation-at-transfer"]=pipeCalls==beforeWrite&&pipeCloses==0&&std::string(e.what()).find("submitted=false")!=std::string::npos;}
   revokeOnReset=false;
   revokeAfterWrite=true;
   cases[op+"-committed-reply-survives-later-revocation"]=daemonHandler(request).value("ok",false)&&pipeCalls==beforeWrite+1;
   revokeAfterWrite=false;
 }
 auto mismatched=scope();mismatched["generation"]=wakeGeneration+1;
 cases["inner-resume-generation-must-match-captured-proof"]=rejectedResume(mismatched);
 sharedResumeReady=false;
 const auto beforeControl=pipeCalls,beforeControlLease=hardwareLeaseCalls;
 cases["ping-and-quit-do-not-require-hardware-admission"]=daemonHandler({{"op","ping"}}).value("ok",false)&&
     tdpDaemonPipeRequest({{"op","quit"},{"requestId","cleanup"}},2000).value("ok",false)&&pipeCalls==beforeControl+2&&hardwareLeaseCalls==beforeControlLease;
 sharedResumeReady=true;
 const bool ok=std::all_of(cases.begin(),cases.end(),[](const json& value){return value==true;});
 std::cout<<json{{"ok",ok},{"cases",cases}}.dump(2)<<'\n';return ok?0:1;
}
"""
START_ADMISSION_FIXTURE=r"""
enum PowerLifecycle{Ready,Suspending,Suspended,Resuming};
static std::mutex g_tdpDaemonLifecycleMx;
static unsigned creates=0,resumes=0,kills=0,closed=0,attaches=0,retained=0;
static bool advanceBeforeCreate=false,advanceAfterCreate=false,advanceAfterAttach=false,reuseExternal=false,advanceOnExternalOpen=false,revokeAfterAttach=false;
static HANDLE fixtureHandle(unsigned id){return reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(id));}
static HANDLE ensureTdpDaemonJob(){return fixtureHandle(1);}
static bool tdpDaemonSessionAlive(){return false;}
static const wchar_t* kTdpDaemonPipeName=L"fixture-inert-start-pipe";
static bool tdpVerifyPipeServer(HANDLE,DWORD* pid){*pid=77;return true;}
static std::wstring quote_windows_arg(const std::wstring& v){return v;}
namespace ymcc::tdpdiag {
struct FixtureDaemonStartupCapture {
 STARTUPINFOW si{sizeof(si)};
 bool prepare(const fspath::path&){if(advanceBeforeCreate)++sharedNotificationSequence;return true;}
 STARTUPINFOW* startup(){return &si;}
 void started(HANDLE,DWORD){}
};
}
static void retainTdpDaemonBootstrap(const std::shared_ptr<ymcc::tdpdiag::FixtureDaemonStartupCapture>&,const json&){++retained;}
namespace fixtureProcess {
static BOOL createProcess(LPCWSTR,LPWSTR,LPSECURITY_ATTRIBUTES,LPSECURITY_ATTRIBUTES,BOOL,DWORD flags,LPVOID,LPCWSTR,LPSTARTUPINFOW, LPPROCESS_INFORMATION pi){
 if(!(flags&CREATE_SUSPENDED))throw std::runtime_error("fixture expected suspended child");
 ++creates;pi->hProcess=fixtureHandle(2);pi->hThread=fixtureHandle(3);pi->dwProcessId=88;
 if(advanceAfterCreate)++sharedNotificationSequence;
 return TRUE;
}
}
static BOOL fixtureWaitNamedPipe(LPCWSTR,DWORD){return reuseExternal;}
static HANDLE fixtureCreateFile(LPCWSTR,DWORD,DWORD,LPSECURITY_ATTRIBUTES,DWORD,DWORD,HANDLE){return fixtureHandle(4);}
static HANDLE fixtureOpenProcess(DWORD,BOOL,DWORD){if(advanceOnExternalOpen)++sharedNotificationSequence;return fixtureHandle(5);}
static BOOL fixtureAssign(HANDLE,HANDLE){++attaches;if(advanceAfterAttach)++sharedNotificationSequence;if(revokeAfterAttach)daemonRevocations.revoke();return TRUE;}
static BOOL fixtureTerminate(HANDLE h,UINT){if(h!=fixtureHandle(2))throw std::runtime_error("fixture refuses external termination");++kills;return TRUE;}
static DWORD fixtureResume(HANDLE){++resumes;return 1;}
static DWORD fixtureWait(HANDLE,DWORD){return WAIT_OBJECT_0;}
static BOOL fixtureClose(HANDLE){++closed;return TRUE;}
#define WaitNamedPipeW fixtureWaitNamedPipe
#define CreateFileW fixtureCreateFile
#define OpenProcess fixtureOpenProcess
#define AssignProcessToJobObject fixtureAssign
#define TerminateProcess fixtureTerminate
#define ResumeThread fixtureResume
#define WaitForSingleObject fixtureWait
#define CloseHandle fixtureClose
"""
START_ADMISSION_TESTS=r"""
int main(){
 g_testRoot=fspath::current_path().wstring();
 const auto scope=[](){return json{{"powerScope",json::array({g_powerGeneration.load(),sharedSuspendSerial,sharedNotificationSequence})},{"powerPublicationRevision",sharedPublicationRevision}};};
 const auto rejected=[](const json& a){try{actualStartHandler(a);}catch(const std::exception&){return true;}return false;};
 json cases=json::object();
 auto stale=scope();++g_powerGeneration;
 cases["previous-generation-cannot-start"]=rejected(stale)&&creates==0;
 stale=scope();++sharedSuspendSerial;
 cases["same-generation-old-suspend-cannot-start"]=rejected(stale)&&creates==0;
 stale=scope();++sharedNotificationSequence;
 cases["same-generation-old-ingress-cannot-start"]=rejected(stale)&&creates==0;
 stale=scope();++sharedPublicationRevision;
 cases["same-scope-old-publication-cannot-start"]=rejected(stale)&&creates==0;
 cases["missing-original-scope-cannot-start"]=rejected(json::object())&&creates==0;
 sharedResumeReady=false;
 cases["pending-public-ready-cannot-start"]=rejected(scope())&&creates==0;
 sharedResumeReady=true;
 auto countCreates=creates,countResumes=resumes,countKills=kills,countAttaches=attaches,countClosed=closed;
 advanceBeforeCreate=true;
 cases["revoked-before-create-never-creates"]=rejected(scope())&&creates==countCreates;
 advanceBeforeCreate=false;
 countCreates=creates;countResumes=resumes;countKills=kills;countAttaches=attaches;countClosed=closed;
 advanceAfterCreate=true;
 cases["revoked-with-suspended-child-retires-it-before-job-attach"]=rejected(scope())&&creates==countCreates+1&&resumes==countResumes&&kills==countKills+1&&attaches==countAttaches&&closed==countClosed+2;
 advanceAfterCreate=false;
 countCreates=creates;countResumes=resumes;countKills=kills;countAttaches=attaches;countClosed=closed;
 advanceAfterAttach=true;
 cases["revoked-after-job-attach-retires-only-suspended-child"]=rejected(scope())&&creates==countCreates+1&&resumes==countResumes&&kills==countKills+1&&attaches==countAttaches+1&&closed==countClosed+2;
 advanceAfterAttach=false;
 auto queued=scope();const auto permit=bindTdpDaemonPower(true,queued);
 daemonRevocations.revoke();
 const auto queuedCreates=creates,queuedResumes=resumes,queuedKills=kills;
 try{actualStartHandler(queued,permit.get());cases["revoked-queued-start-with-same-publication-is-not-rebound"]=false;}
 catch(const std::exception&){cases["revoked-queued-start-with-same-publication-is-not-rebound"]=creates==queuedCreates;}
 revokeAfterAttach=true;
 cases["same-publication-revoked-before-resume-retires-suspended-child"]=rejected(scope())&&creates==queuedCreates+1&&resumes==queuedResumes&&kills==queuedKills+1;
 revokeAfterAttach=false;
 countCreates=creates;countAttaches=attaches;countClosed=closed;
 reuseExternal=true;advanceOnExternalOpen=true;
 cases["revoked-while-opening-existing-helper-never-adopts-it"]=rejected(scope())&&creates==countCreates&&attaches==countAttaches&&closed==countClosed+2;
 advanceOnExternalOpen=false;
 countCreates=creates;countAttaches=attaches;
 cases["current-owner-reuses-existing-helper"]=actualStartHandler(scope()).value("ok",false)&&creates==countCreates&&attaches==countAttaches+1;
 reuseExternal=false;
 countCreates=creates;countResumes=resumes;countKills=kills;const auto countRetained=retained;
 cases["new-current-owner-starts-helper-once"]=actualStartHandler(scope()).value("ok",false)&&creates==countCreates+1&&resumes==countResumes+1&&kills==countKills&&retained==countRetained+1;
 const bool ok=std::all_of(cases.begin(),cases.end(),[](const json& value){return value==true;});
 std::cout<<json{{"ok",ok},{"cases",cases}}.dump(2)<<'\n';return ok?0:1;
}
"""
def daemon_power_source(text):
 types=('struct PowerWriteAdmissionRejected :', 'class PowerPolicyWriteScope {')
 return '\n'.join(extract(text,anchor)+';' for anchor in types)+'\n'+extract(
  text,'static std::shared_ptr<const PowerPolicyWriteScope> bindTdpDaemonPower(')+'\n'

def daemon_body(text, startup=False):
 return extract(text,'ipc_on_queued_power("tdpDaemon.'+('start' if startup else 'request')+'", [](const json& a,').split(' -> json ',1)[1]

def daemon_admission_only(output_dir,startup=False):
 source=ROOT/'native/main.cpp'
 raw=source.read_bytes();text=raw.decode('utf-8-sig')
 handler=daemon_body(text,startup)
 code=PRELUDE+r'''
static json tdpParentContext(const json&,const char*){return json::object();}
static void observeTdpRuntimeIdentity(bool=false){}
static void appendTdpObservation(const char*,json){}
'''+DAEMON_POWER_FIXTURE+daemon_power_source(text)
 if startup:
  body=handler[handler.index('{'):].replace('ymcc::processEfficiency::createProcess','fixtureProcess::createProcess').replace('ymcc::tdpdiag::DaemonStartupCapture','ymcc::tdpdiag::FixtureDaemonStartupCapture')
  code+=START_ADMISSION_FIXTURE+'\nstatic json actualStartHandler(const json& a,const PowerPolicyWriteScope* startPower) '+body+r'''
static json actualStartHandler(json a){const auto permit=bindTdpDaemonPower(true,a);return actualStartHandler(a,permit.get());}
'''+START_ADMISSION_TESTS
 else:
  code+='\n'+extract(text,'static void requireTdpRequestAdmission(')+'\n'+RESUME_PIPE_FIXTURE+'\n'+extract(text,'static json tdpDaemonPipeRequest(')+ '\nstatic json actualDaemonHandler(const json& a,const PowerPolicyWriteScope* admittedPower) '+handler+r'''
static json daemonHandler(json a){
 const auto permit=bindTdpDaemonPower(false,a);
 return actualDaemonHandler(a,permit.get());
}
'''+RESUME_ADMISSION_TESTS
 cpp=output_dir/'harness.cpp';cpp.write_text(code,encoding='utf-8');exe=output_dir/'harness.exe'
 status=compile_harness(output_dir,cpp,exe)
 if status:return status
 tested=subprocess.run([str(exe)],cwd=output_dir,capture_output=True,timeout=30)
 (output_dir/'run.log').write_bytes(tested.stdout+tested.stderr)
 if not tested.stdout:print(tested.stderr.decode(errors='replace'));return tested.returncode or 1
 report=json.loads(tested.stdout);report['sourceSha256']=hashlib.sha256(raw).hexdigest()
 (output_dir/'RESULT.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
 print(json.dumps(report,indent=2));return tested.returncode
FAILURE_WITNESS_TESTS=r"""
static void checkFailureWitnessReoffer(){
 const auto oldRoot=g_testRoot;
 for(auto& stream:g_tdpObservationStreams)stream.close();
 g_testRoot=(fspath::path(oldRoot)/L"failure-witness").wstring();
 const auto data=fspath::path(yemancc_data_dir()),resident=data/L"tdp.log",detail=data/L"tdp-detail.log";
 const auto attempt=[](int i){appendTdpObservation("tdp.failed",{{"source","autofloat"},{"operationId","tdp:2:"+std::to_string(i)},{"error","fixture-witness-write-failure"},{"rc",7}});};
 const auto prior=g_tdpObservationFailures.load();
 fspath::create_directory(resident);
 g_domainLogEnabled[1]=true;
 for(int i=1;i<32;++i)attempt(i);
 check("unconfirmed TDP failures stay resident and do not spill into detail",
       g_tdpObservationFailures.load()-prior==31&&!fspath::exists(detail));
 fspath::remove(resident);
 g_domainLogEnabled[1]=false;
 attempt(32);
 auto rows=readRows();
 check("real TDP sink recovery retains the next original failure despite detail off",
       rows.size()==2&&rows[0].value("event","")=="tdp.failed"&&rows[0].value("operationId","")=="tdp:2:32"&&
       rows[0].value("failureWitness","")=="reoffered-after-unconfirmed-append"&&rows[0].value("repeatCount",0)==32);
 check("TDP summary keeps the first observation and the first written failure separate",
       rows.size()==2&&rows[1].value("event","")=="tdp.failure-summary"&&rows[1].value("rawFirstError","")=="reoffered-base-record"&&
       rows[1].value("firstOperationId","")=="tdp:2:1"&&rows[1].value("firstRetainedOperationId","")=="tdp:2:32"&&
       rows[1].value("firstRetainedObservation",0)==32);
 for(int i=33;i<64;++i)attempt(i);
 check("confirmed TDP repeats are suppressed with detail off",readRows().size()==2&&!fspath::exists(detail));
 g_domainLogEnabled[1]=true;attempt(64);g_domainLogEnabled[1]=false;
 rows=readRows();std::ifstream parts(detail,std::ios::binary);std::string line;const bool got=static_cast<bool>(std::getline(parts,line));
 const auto repeated=got?json::parse(line):json::object();
 check("confirmed TDP repeat uses detail and keeps the 32-observation summary cadence",
       rows.size()==3&&rows[2].value("repeatCount",0)==64&&got&&repeated.value("operationId","")=="tdp:2:64"&&!std::getline(parts,line));
 check("only the detail repeat records the earlier retained observation ordinal",
       rows.size()==3&&!rows[0].contains("failureRepeatAfterRetainedObservation")&&
       !rows[1].contains("failureRepeatAfterRetainedObservation")&&!rows[2].contains("failureRepeatAfterRetainedObservation")&&
       repeated.value("repeatCount",0)==64&&!repeated.contains("failureWitness")&&
       repeated.value("failureRepeatAfterRetainedObservation",0)==32);
 for(auto& stream:g_tdpObservationStreams)stream.close();
 g_testRoot=oldRoot;
}
"""
TESTS=r"""
__declspec(noinline) static void overwriteFixtureStack(){volatile unsigned long long bytes[512];for(size_t i=0;i<512;++i)bytes[i]=0xababababababababULL+i;}
static json checks=json::array();
static void check(const char* name,bool pass){checks.push_back({{"name",name},{"pass",pass}});}
static std::vector<json> readRows(){for(auto& stream:g_tdpObservationStreams)stream.flush();std::ifstream in(fspath::path(yemancc_data_dir())/L"tdp.log");std::vector<json> rows;for(std::string line;std::getline(in,line);)if(!line.empty())rows.push_back(json::parse(line));return rows;}
"""+FAILURE_WITNESS_TESTS+r"""
int wmain(int argc,wchar_t** argv){
 if(argc==2&&wcscmp(argv[1],L"--fixture-timeout")==0){Sleep(60000);return 0;}
 if(argc==2&&wcscmp(argv[1],L"--fixture-stale")==0){Sleep(300);return 0;}
 if(argc==2&&wcscmp(argv[1],L"--fixture-error")==0){const std::string text="fixture-first-error Authorization: Bearer private-token\nC:\\Users\\PrivateUser\\file\n"+std::string(5000,'x')+std::string(1,char(0xff));DWORD wrote=0;WriteFile(GetStdHandle(STD_ERROR_HANDLE),text.data(),static_cast<DWORD>(text.size()),&wrote,nullptr);return 7;}
 if(argc!=2)return 2;g_testRoot=argv[1];POWER_CONTROL_DIR=g_testRoot;
 const auto root=fspath::path(g_testRoot);
 kTdpDaemonExe=(root/L"complete"/L"YeManTdpCtl.exe").wstring();
 auto full=shellHandler({{"program",W2U(kTdpDaemonExe)},{"args",json::array()},{"timeoutMs",10000},{"tdpObservation",{{"operationId","fixture-complete"},{"source","ui"}}}});
 auto rows=readRows();bool normal=false;for(const auto& r:rows)if(r.value("operationId","")=="fixture-complete"&&r.value("event","")=="tdp.helper-result")normal=r["exitCode"]==2&&r["processStarted"]==true&&r["bootstrapFailureKind"]=="not-observed";
 check("complete-helper-no-args-is-usage-2-not-python-bootstrap-failure",full["exitCode"]==2&&normal);
 kTdpDaemonExe=(root/L"missing-base"/L"YeManTdpCtl.exe").wstring();
 auto bad=shellHandler({{"program",W2U(kTdpDaemonExe)},{"args",json::array()},{"timeoutMs",10000},{"tdpObservation",{{"operationId","fixture-bootstrap"},{"source","ui"}}}});
 rows=readRows();bool bootstrap=false,terminal=false,runtimeMissing=false;
 for(const auto& r:rows){
  if(r.value("operationId","")=="fixture-bootstrap"&&r.value("event","")=="tdp.failed"){
   terminal=true;bootstrap=r["bootstrapFailureKind"]=="encodings-import-failed"&&r.value("stderr","").find("encodings")!=std::string::npos;
  }
  if(r.value("event","")=="tdp.runtime-identity")for(const auto& file:r["files"])if(file["name"]=="base_library.zip"&&file["status"]=="missing")runtimeMissing=true;
 }
 check("python-not-started-parent-captures-real-encodings-stderr-and-terminal",bad["exitCode"]!=0&&bootstrap&&terminal);
 check("missing-base-library-parent-static-identity",runtimeMissing);
 check("detail-off-failure-is-still-durable-base-evidence",!g_domainLogEnabled[1]&&!rows.empty());
 check("no-hardware-write-or-driver-lease-entered",hardwareLeaseCalls==0);
 // Final application stop never permits a CLI budget fallback. These calls
 // reject before the fixture's hardware lease, process or driver boundary.
 json cliBudget={{"program",W2U(kTdpDaemonExe)},{"args",{"set","15","--vendor","amd"}}};
 bool unscoped=false;
 try{shellHandler(cliBudget);}catch(const std::exception& e){unscoped=std::string(e.what()).find("TDP CLI requires current original power publication")!=std::string::npos;}
 check("unscoped-cli-budget-blocked-before-lease",unscoped&&hardwareLeaseCalls==0);
 cliBudget["expectedPowerGeneration"]=g_powerGeneration.load();
 cliBudget["expectedPowerSuspendSerial"]=sharedSuspendSerial;
 cliBudget["expectedPowerNotificationSequence"]=sharedNotificationSequence;
 cliBudget["expectedPowerPublicationRevision"]=sharedPublicationRevision;
 bool publicRetired=false;
 try{shellHandler(cliBudget);}catch(const std::exception& e){publicRetired=std::string(e.what())=="shell.run public power admission retired before dispatch";}
 check("public-shell-rejects-injected-power-before-lease",publicRetired&&hardwareLeaseCalls==0);
 g_exitRequested=true;bool cliExit=false;
 try{shellHandler(cliBudget,true);}
 catch(const std::exception& e){cliExit=std::string(e.what()).find("TDP CLI budget request retired")!=std::string::npos;}
 check("actual-cli-budget-after-exit-rejects-before-hardware-lease",cliExit&&hardwareLeaseCalls==0);g_exitRequested=false;
 g_tdpDaemonStopSent=true;bool cliRetired=false;
 try{shellHandler(cliBudget,true);}
 catch(const std::exception& e){cliRetired=std::string(e.what()).find("TDP CLI budget request retired")!=std::string::npos;}
 check("actual-cli-budget-after-final-stop-rejects-before-hardware-lease",cliRetired&&hardwareLeaseCalls==0);g_tdpDaemonStopSent=false;

 check("parent-output-bounded-and-user-directory-redacted",ymcc::tdpdiag::boundedText(std::string(10000,'x')).size()==4096&&ymcc::tdpdiag::boundedText("C:\\Users\\PrivateUser\\secret-file").find("PrivateUser")==std::string::npos);
 check("usage-2-is-not-classified-from-rc-alone",ymcc::tdpdiag::bootstrapKind("usage: set W",true)=="not-observed");
 const auto zipGood=ymcc::tdpdiag::encodingsZip(root/L"zip-good.zip");const auto zipBad=ymcc::tdpdiag::encodingsZip(root/L"zip-bad.zip");
 check("zip-limited-three-encoding-entry-check",zipGood["status"]=="ok"&&zipBad["status"]=="encodings-entry-missing");
 ymcc::tdpdiag::RuntimeIdentityCache cache;unsigned hashes=0;
 auto sha=[&](const std::wstring&){++hashes;return std::string(64,'a');};const auto exe=root/L"complete"/L"YeManTdpCtl.exe";
 cache.snapshot(exe,1,false,sha);const auto first=hashes;
 for(int i=0;i<1000;++i)cache.snapshot(exe,2+i,false,sha);
 check("autofloat-actual-requests-never-trigger-hash-storm",first>0&&hashes==first);
 cache.snapshot(exe,1002,true,sha);const auto retry=hashes;for(int i=0;i<1000;++i)cache.snapshot(exe,1003+i,true,sha);
 check("bootstrap-failure-file-recheck-once-per-identity",retry>first&&hashes==retry);

 // Our executable is a pure fixture child, copied under the production helper name.
 kTdpDaemonExe=(root/L"fake"/L"YeManTdpCtl.exe").wstring();
 auto nonzero=shellHandler({{"program",W2U(kTdpDaemonExe)},{"args",json::array({"--fixture-error"})},{"timeoutMs",1000},{"tdpObservation",{{"operationId","fixture-nonzero"},{"source","ui"}}}});
 rows=readRows();bool nonzeroSaved=false;for(const auto& r:rows)if(r.value("operationId","")=="fixture-nonzero"&&r.value("event","")=="tdp.failed")nonzeroSaved=r["exitCode"]==7&&r.value("stderr","").find("fixture-first-error")!=std::string::npos&&r.value("stderrTruncated",false)&&r.value("stderr","").find("PrivateUser")==std::string::npos&&r.value("stderr","").find("private-token")==std::string::npos;
 check("nonzero-error-bounded-redacted-base-terminal",nonzero["exitCode"]==7&&nonzeroSaved);
 bool timeoutThrown=false;try{auto ignoredTimeout=shellHandler({{"program",W2U(kTdpDaemonExe)},{"args",json::array({"--fixture-timeout"})},{"timeoutMs",100},{"tdpObservation",{{"operationId","fixture-timeout"},{"source","ui"}}}});}catch(const std::exception&){timeoutThrown=true;}
 rows=readRows();bool timeoutSaved=false;for(const auto& r:rows)if(r.value("operationId","")=="fixture-timeout"&&r.value("event","")=="tdp.failed")timeoutSaved=timeoutSaved||(r.value("timeout",false)&&r.value("processStarted",false));
 check("own-fixture-timeout-has-linked-parent-terminal",timeoutThrown&&timeoutSaved);
 std::thread lifecycle([]{Sleep(100);++g_powerGeneration;});
 auto stale=shellHandler({{"program",W2U(kTdpDaemonExe)},{"args",json::array({"--fixture-stale"})},{"timeoutMs",1000},{"tdpObservation",{{"operationId","fixture-stale"},{"source","ui"}}}});lifecycle.join();
 rows=readRows();bool staleSaved=false;for(const auto& r:rows)if(r.value("operationId","")=="fixture-stale"&&r.value("event","")=="tdp.helper-result")staleSaved=r.value("stale",false)&&r.value("ignored",false);
 check("old-generation-result-marked-stale-ignored",staleSaved);
 check("invalid-utf8-evidence-never-loses-whole-json-row",json({{"text",ymcc::tdpdiag::boundedText(std::string("encodings ")+char(0xff))}}).dump().find("encodings")!=std::string::npos);
 // Capture the EXISTING daemon launch options using only a broken pre-Python fixture.
 const auto captureDir=root/L"capture";fspath::create_directories(captureDir);
 auto capture=std::make_unique<ymcc::tdpdiag::DaemonStartupCapture>();const bool prepared=capture->prepare(captureDir);
 std::wstring command=quote_windows_arg((root/L"missing-base"/L"YeManTdpCtl.exe").wstring())+L" daemon --fixture-pre-python-only";
 std::vector<wchar_t> cmd(command.begin(),command.end());cmd.push_back(0);PROCESS_INFORMATION pi{};
 bool created=prepared&&CreateProcessW(nullptr,cmd.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW|EXTENDED_STARTUPINFO_PRESENT,nullptr,nullptr,capture->startup(),&pi);
 const bool firstCreated=created;const DWORD firstLaunchError=created?0:GetLastError();DWORD firstWait=0,firstExit=0;
 json captured=json::object();bool settled=false;
 if(created){capture->started(pi.hProcess,pi.dwProcessId);firstWait=WaitForSingleObject(pi.hProcess,10000);GetExitCodeProcess(pi.hProcess,&firstExit);settled=capture->settle(false,captured);CloseHandle(pi.hThread);CloseHandle(pi.hProcess);}
 const bool firstSettled=settled;
 check("daemon-pre-python-encodings-stderr-captured-without-real-daemon",created&&settled&&captured["bootstrapFailureKind"]=="encodings-import-failed"&&captured["processStarted"]==true);
 capture.reset();check("startup-only-capture-cleans-its-own-temp-files",fspath::is_empty(captureDir));
 bool stableCapture=true;
 for(unsigned i=0;i<10;++i){
  auto probe=std::make_unique<ymcc::tdpdiag::DaemonStartupCapture>();const bool preparedProbe=probe->prepare(captureDir);
  overwriteFixtureStack();std::wstring probeCommand=quote_windows_arg((root/L"missing-base"/L"YeManTdpCtl.exe").wstring())+L" daemon --fixture-pre-python-only";
  std::vector<wchar_t> probeArgs(probeCommand.begin(),probeCommand.end());probeArgs.push_back(0);PROCESS_INFORMATION child{};
  const bool launchedProbe=preparedProbe&&CreateProcessW(nullptr,probeArgs.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW|EXTENDED_STARTUPINFO_PRESENT,nullptr,nullptr,probe->startup(),&child);
  json proof;bool capturedProbe=false;if(launchedProbe){probe->started(child.hProcess,child.dwProcessId);WaitForSingleObject(child.hProcess,10000);capturedProbe=probe->settle(false,proof);CloseHandle(child.hThread);CloseHandle(child.hProcess);}
  stableCapture=stableCapture&&launchedProbe&&capturedProbe&&proof.value("bootstrapFailureKind","")=="encodings-import-failed";
 }
 check("startup-capture-HANDLE-LIST-survives-stack-reuse-ten-isolated-launches",stableCapture&&fspath::is_empty(captureDir));

 auto ready=std::make_unique<ymcc::tdpdiag::DaemonStartupCapture>();bool readyPrepared=ready->prepare(captureDir);command=quote_windows_arg(kTdpDaemonExe)+L" --fixture-error";cmd.assign(command.begin(),command.end());cmd.push_back(0);pi={};
 created=readyPrepared&&CreateProcessW(nullptr,cmd.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW|EXTENDED_STARTUPINFO_PRESENT,nullptr,nullptr,ready->startup(),&pi);json readyRow;
 if(created){ready->started(pi.hProcess,pi.dwProcessId);WaitForSingleObject(pi.hProcess,10000);settled=ready->settle(true,readyRow);CloseHandle(pi.hThread);CloseHandle(pi.hProcess);}
 check("startup-capture-ready-boundary-is-bounded-and-redacted",created&&settled&&readyRow["stderrTruncated"]==true&&readyRow.value("stderr","").find("private-token")==std::string::npos&&readyRow.value("stderr","").find("PrivateUser")==std::string::npos);ready.reset();
 // Version-relative manifests: compare only when the actual helper identity matches.
 auto putManifest=[&](const json& manifest){std::ofstream out(root/L"complete"/L"tdp-runtime-manifest.json");out<<manifest.dump();};
 putManifest({{"helperSha256",std::string(64,'a')},{"files",json::array({{{"name","_internal/base_library.zip"},{"sha256",std::string(64,'a')}}})}});
 ymcc::tdpdiag::RuntimeIdentityCache matched;check("matching-runtime-manifest-uses-actual-helper-hash",matched.snapshot(exe,1,false,sha)["manifestCheck"]["status"]=="matched");
 putManifest({{"helperSha256",std::string(64,'b')},{"files",json::array()}});
 ymcc::tdpdiag::RuntimeIdentityCache old;check("other-version-manifest-not-used-to-condemn-old-runtime",old.snapshot(exe,1,false,sha)["manifestCheck"]["status"]=="not-checked-manifest-for-other-helper-hash");
 putManifest({{"helperSha256",std::string(64,'a')},{"files",json::array({{{"name","_internal/base_library.zip"},{"sha256",std::string(64,'b')}}})}});
 ymcc::tdpdiag::RuntimeIdentityCache differs;check("matching-helper-manifest-reports-library-hash-difference",differs.snapshot(exe,1,false,sha)["manifestCheck"]["status"]=="identity-differs");
 // Fixed slots retain the first original autofloat error in base and summarize repeats.
 const auto beforeRepeat=readRows().size();for(int i=0;i<64;++i)appendTdpObservation("tdp.failed",{{"source","autofloat"},{"operationId","fixture-float-"+std::to_string(i)},{"error","fixture-original-encodings-error"},{"rc",7}});
 rows=readRows();unsigned firstError=0,summaries=0;for(size_t i=beforeRepeat;i<rows.size();++i){if(rows[i].value("event","")=="tdp.failed")++firstError;if(rows[i].value("event","")=="tdp.failure-summary"&&rows[i].value("repeatCount",0)>=32)++summaries;}
 check("autofloat-detail-off-first-original-error-plus-bounded-repeat-summary",firstError==1&&summaries==2);
 checkFailureWitnessReoffer();
 const auto beforeSuccess=rows.size();const auto beforeSuccessTime=timestampCalls;for(int i=0;i<64;++i)appendTdpObservation("tdp.completed",{{"source","autofloat"},{"operationId","fixture-ok-"+std::to_string(i)}});
 rows=readRows();check("autofloat-detail-off-successes-aggregated-not-every-tick",rows.size()-beforeSuccess==2);
 check("suppressed-success-rows-skip-time-enrichment-except-two-original-aggregates",timestampCalls-beforeSuccessTime==2);
 const auto beforeHidden=timestampCalls;
 for(int i=0;i<100;++i)appendTdpObservation("tdp.lifecycle",{{"source","autofloat"},{"reason","ordinary control step"}});
 check("detail-off-intermediate-rows-do-no-timestamp-work",timestampCalls==beforeHidden);
 const auto beforeDisposition=readRows().size();
 const auto observeDisposition=[](const char* event,const char* id,const char* key,json value){
    return observeHandler({{"event",event},{"detail",{{"operationId",id},{"source","autofloat"},{key,std::move(value)}}}});
 };
 observeDisposition("tdp.lifecycle","fixture-stale","stale",true);
 observeDisposition("tdp.completed","fixture-ignored","ignored",true);
 observeDisposition("tdp.lifecycle","fixture-unknown","outcomeUnknown",true);
 observeDisposition("tdp.lifecycle","fixture-error","error","failed without rc");
 observeDisposition("tdp.lifecycle","fixture-malformed","outcomeUnknown",json::array());
 observeDisposition("tdp.lifecycle","fixture-success","stale",false);
 const auto dispositions=readRows();
 check("detail-off-keeps-disposition-and-error-evidence-in-base",dispositions.size()==beforeDisposition+5&&
    dispositions[beforeDisposition]["stale"]==true&&dispositions[beforeDisposition+1]["ignored"]==true&&
    dispositions[beforeDisposition+2]["outcomeUnknown"]==true&&dispositions[beforeDisposition+3]["error"]=="failed without rc"&&
    dispositions[beforeDisposition+4].contains("outcomeUnknown")&&dispositions[beforeDisposition+4]["outcomeUnknown"].is_null());
 for(int i=0;i<31;++i)appendTdpObservation("tdp.completed",{{"source","autofloat"}});
 check("ignored-completion-does-not-advance-the-success-counter",readRows().size()==dispositions.size());
 appendTdpObservation("tdp.completed",{{"source","autofloat"}});
 const auto completionSummary=readRows();
 check("successful-completion-counter-keeps-original-cadence",completionSummary.size()==dispositions.size()+1&&
    completionSummary.back()["event"]=="tdp.autofloat-summary"&&completionSummary.back()["completedCount"]==96);
 observeDisposition("tdp.completed","fixture-failed-rc","rc",7);
 observeDisposition("tdp.lifecycle","fixture-failed-ok","ok",false);
 observeDisposition("tdp.lifecycle","fixture-invalid-rc","rc",0.0);
 observeDisposition("tdp.lifecycle","fixture-invalid-ok","ok",1);
 observeDisposition("tdp.lifecycle","fixture-valid-rc","rc",0);
 observeDisposition("tdp.lifecycle","fixture-valid-ok","ok",true);
 const auto afterResultFields=readRows();
 const auto resultStart=completionSummary.size();
 check("detail-off-preserves-explicit-result-fields-and-unknown-types",afterResultFields.size()==resultStart+4&&
    afterResultFields[resultStart]["rc"]==7&&afterResultFields[resultStart]["failureWitness"]=="first-observation"&&
    afterResultFields[resultStart+1]["ok"]==false&&afterResultFields[resultStart+1]["failureWitness"]=="first-observation"&&
    afterResultFields[resultStart+2].contains("rc")&&afterResultFields[resultStart+2]["rc"].is_null()&&
    afterResultFields[resultStart+3].contains("ok")&&afterResultFields[resultStart+3]["ok"].is_null());


 // Export actual retained base/detail/previous and identity; no live product started.
 const auto data=fspath::path(yemancc_data_dir());std::ofstream(data/L"tdp.log.prev")<<"{\"time\":\"2026-10-11T13:00:00+08:00\",\"event\":\"tdp.request\",\"operationId\":\"fixture-previous\"}\n";
 const auto coverage=tdpExportCoverage(data.wstring());std::ofstream(data/L"tdp-export-coverage.json")<<coverage.dump(2);
 std::ofstream(data/L"manifest.txt")<<"schemaVersion=1\nfixtureOnly=true\ncoverageReceipt=tdp-export-coverage.json\nleafHcEvidence=not-observed-pinned-HC\n";
 bool prevWindow=false,detailGap=false;for(const auto& f:coverage["files"]){if(f["name"]=="tdp.log.prev")prevWindow=f["present"]==true&&f["firstTime"]=="2026-10-11T13:00:00+08:00";if(f["name"]=="tdp-detail.log")detailGap=f["present"]==false;}
 check("coverage-describes-real-retained-previous-time-window-and-detail-gap",prevWindow&&detailGap&&!coverage["detailEnabled"].get<bool>());
 const auto packed=createTarArchiveWithRetry((root/L"tdp-export.zip").wstring(),{(data/L"tdp.log").wstring(),(data/L"tdp.log.prev").wstring(),(data/L"tdp-runtime-identity.json").wstring(),(data/L"tdp-export-coverage.json").wstring()},data.wstring(),L"manifest.txt");
 check("ordinary-export-helper-packs-static-tdp-files-with-manifest",packed.ok);
 g_domainLogEnabled[1]=true;
 const auto beforeVisible=timestampCalls;
 for(int i=0;i<3;++i)appendTdpObservation("tdp.lifecycle",{{"source","autofloat"},{"operationId","fixture-detail-"+std::to_string(i)},{"reason","Authorization: Bearer fixture-private"}});
 g_tdpObservationStreams[1].flush();std::ifstream detailed(fspath::path(yemancc_data_dir())/L"tdp-detail.log");unsigned detailCount=0;bool safe=true;for(std::string line;std::getline(detailed,line);){auto row=json::parse(line);++detailCount;safe=safe&&row.value("reason","").find("fixture-private")==std::string::npos;}
 check("enabled-detail-keeps-every-row-and-original-redaction",timestampCalls-beforeVisible==3&&detailCount==3&&safe);

 g_domainLogEnabled[1]=false;
 // Execute the actual native daemon and frontend observation handlers. The pipe
 // below is memory-only and writes no hardware; all original helper cases above remain.
 allowMockHardwareLease=true;mockPipeResult={{"ok",true},{"rc",0},{"result",{{"vendor","amd"},{"watts",30}}}};
 const json daemonArgs={{"op","set"},{"args",{{"watts",30}}},{"timeoutMs",500},
     {"powerScope",json::array({g_powerGeneration.load(),sharedSuspendSerial,sharedNotificationSequence})},
     {"powerPublicationRevision",sharedPublicationRevision},
     {"tdpObservation",{{"source","autofloat"},{"operationId","native-float-off"}}}};
 auto daemonInput=daemonArgs;auto beforeRows=readRows().size();auto beforePipe=pipeCalls;
 auto daemonOk=daemonHandler(daemonInput);
 check("actual-daemon-default-off-success-keeps-write-receipt-without-detail",daemonOk["ok"]==true&&pipeCalls==beforePipe+1&&readRows().size()==beforeRows);
 daemonInput["tdpObservation"]["source"]="ui";daemonInput["tdpObservation"]["operationId"]="native-ui-request";
 daemonHandler(daemonInput);rows=readRows();bool context=false;for(const auto& row:rows)if(row.value("operationId","")=="native-ui-request"&&row.value("event","")=="tdp.helper-result")context=row["rc"]==0&&row["owner"]=="YMCC-parent"&&row["requestId"]==row["responseRequestId"];
 check("ordinary-daemon-success-retains-original-context-and-request-join",context);
 daemonInput=daemonArgs;daemonInput["tdpObservation"]["operationId"]="native-float-first-error";mockPipeResult={{"ok",false},{"rc",5},{"error","fixture-original-rejection"}};
 beforePipe=pipeCalls;auto daemonBad=daemonHandler(daemonInput);rows=readRows();bool nativeFirstError=false;for(const auto& row:rows)if(row.value("operationId","")=="native-float-first-error"&&(row.value("event","")=="tdp.helper-result"||row.value("event","")=="tdp.failed"))nativeFirstError=row["error"]=="fixture-original-rejection"&&row["rc"]==5&&row["route"]=="daemon";
 check("default-off-daemon-failure-constructs-full-original-first-error-once-no-replay",nativeFirstError&&daemonBad["rc"]==5&&pipeCalls==beforePipe+1);
 pipeThrows=true;daemonInput["tdpObservation"]["operationId"]="native-float-throw";beforePipe=pipeCalls;bool threw=false;try{daemonHandler(daemonInput);}catch(const std::exception& error){threw=std::string(error.what()).find("fixture-pipe-first-error")!=std::string::npos;}pipeThrows=false;
 rows=readRows();bool throwRow=false;for(const auto& row:rows)if(row.value("operationId","")=="native-float-throw"&&row.value("event","")=="tdp.failed")throwRow=row["error"].get<std::string>().find("fixture-secret")==std::string::npos&&row["error"].get<std::string>().find("fixture-pipe-first-error")!=std::string::npos;
 check("default-off-daemon-throw-keeps-redacted-error-without-replay",threw&&throwRow&&pipeCalls==beforePipe+1);
 allowMockHardwareLease=false;daemonInput["tdpObservation"]["operationId"]="native-float-lease-block";beforePipe=pipeCalls;bool leaseBlock=false;try{daemonHandler(daemonInput);}catch(...){leaseBlock=true;}
 check("actual-native-power-lease-still-blocks-before-daemon",leaseBlock&&pipeCalls==beforePipe);allowMockHardwareLease=true;
 mockPipeResult={{"ok",true},{"rc",0}};daemonInput=daemonArgs;daemonInput["tdpObservation"]["operationId"]="native-float-stale";pipeStale=true;g_domainLogEnabled[1]=true;daemonHandler(daemonInput);pipeStale=false;g_domainLogEnabled[1]=false;g_tdpObservationStreams[1].flush();
 // Stale results are excluded from successfulFloatingDetail and retained in the base log.
 bool staleDaemon=false;
 for(const auto& row:readRows()){
  if(row.value("operationId","")=="native-float-stale"&&row.value("event","")=="tdp.helper-result")
   staleDaemon=row.at("stale")==true&&row.at("ignored")==true;
 }
 check("detail-enabled-daemon-result-still-fences-stale-power-generation",staleDaemon);
 auto observeBefore=readRows().size();auto malformed=observeHandler({{"events",json::array({{{"event","tdp.request"},{"detail",{{"source","ui"}}}},{{"event","NOT_ALLOWED"}}})}});
 check("malformed-observation-batch-is-atomic-no-partial-row",malformed["ok"]==false&&readRows().size()==observeBefore);
 observeHandler({{"event","tdp.unverified"},{"detail",{{"source","autofloat"},{"operationId","native-unknown-receipt"},{"outcome","unverified"}}}});rows=readRows();bool unknownSaved=false;for(const auto& row:rows)if(row.value("operationId","")=="native-unknown-receipt"&&row.value("event","")=="tdp.unverified")unknownSaved=row["outcome"]=="unverified";
 check("unknown-floating-receipt-is-base-evidence-not-suppressed-as-success",unknownSaved);
 // Same 3000 operations, actual handlers/logger, memory pipe and original wire schema.
 json frontendRows=json::array();for(const auto* event:{"tdp.request","tdp.target-resolved","tdp.lifecycle","tdp.route-selected","tdp.helper-result","tdp.lifecycle","tdp.completed"})frontendRows.push_back({{"event",event},{"detail",{{"source","autofloat"},{"operationId","native-cost"},{"requestedW",30},{"clampedW",30},{"requestedMode","ac"},{"observedMode","ac"},{"apply",true},{"save",false},{"configSaved",false},{"route","daemon"},{"durationMs",1},{"verificationScope","software-write-receipt-only"}}}});
 const json frontendPacket={{"events",frontendRows}};FILETIME benchCreated{},benchExit{},kernel{},user{};GetProcessTimes(GetCurrentProcess(),&benchCreated,&benchExit,&kernel,&user);const auto ticks=[](FILETIME value){return (static_cast<unsigned long long>(value.dwHighDateTime)<<32)|value.dwLowDateTime;};const auto cpuBefore=ticks(kernel)+ticks(user);LARGE_INTEGER counter{},end{},freq{};QueryPerformanceFrequency(&freq);QueryPerformanceCounter(&counter);beforePipe=pipeCalls;const auto timeBefore=timestampCalls;
 auto currentDaemonArgs=daemonArgs;
 currentDaemonArgs["powerScope"][0]=g_powerGeneration.load();
 for(int i=0;i<3000;++i){daemonHandler(currentDaemonArgs);observeHandler(frontendPacket);}QueryPerformanceCounter(&end);GetProcessTimes(GetCurrentProcess(),&benchCreated,&benchExit,&kernel,&user);
 json cost={{"operations",3000},{"frontendRows",21000},{"pipeRequests",pipeCalls-beforePipe},{"timestampCalls",timestampCalls-timeBefore},{"cpuMs",static_cast<double>(ticks(kernel)+ticks(user)-cpuBefore)/10000.0},{"wallMs",static_cast<double>(end.QuadPart-counter.QuadPart)*1000/freq.QuadPart},{"hardwareExecuted",false},{"scope","actual native daemon plus frontend telemetry handlers and logger; controlled memory pipe; software processing cost only"}};
 check("native-chain-cost-executes-exactly-one-pipe-request-per-operation",cost["pipeRequests"]==3000);
 json report={{"nativeChainCost",cost},{"daemonStartupFixture",{{"prepared",prepared},{"created",firstCreated},{"launchError",firstLaunchError},{"wait",firstWait},{"exitCode",firstExit},{"settled",firstSettled},{"captured",captured}}},{"checks",checks},{"failures",0},{"helperFixturePurpose","no-arguments-only-usage-or-bootstrap-no-Python-body"},{"realHardwareExecuted",false}};for(const auto& c:checks)if(!c["pass"].get<bool>())report["failures"]=report["failures"].get<int>()+1;
 std::cout<<report.dump(2)<<std::endl;return report["failures"].get<int>()?1:0;
}
"""
def disposition_lane_only(run,output):
 native=(ROOT/'native/main.cpp').read_text(encoding='utf-8-sig')
 observer=extract(native,'ipc_on("tdp.observe",[](const json& a)->json {')
 writer=extract(native,'static void appendTdpObservation(const char* event, json detail, bool raw = false) noexcept {')
 cases=TESTS[TESTS.index(' const auto beforeDisposition='):TESTS.index(' // Export actual retained')]
 code=PRELUDE[:PRELUDE.index('static unsigned hardwareLeaseCalls')]+r'''
static void rotateOneLogFile(const std::wstring&, unsigned long long){}
'''+extract(native,'static std::string tdpObservationRunId() {')+'\n'+writer+'\nstatic json observeHandler(const json& a) '+observer[observer.index('{'):]+r'''
static std::vector<json> readRows(const wchar_t* file=L"tdp.log") {
 for(auto& stream:g_tdpObservationStreams)stream.flush();
 std::ifstream in(fspath::path(yemancc_data_dir())/file);std::vector<json> rows;
 for(std::string line;std::getline(in,line);)rows.push_back(json::parse(line));return rows;
}
static json checks=json::array();static unsigned failures=0;
static void check(const char* name,bool pass){checks.push_back({{"name",name},{"pass",pass}});if(!pass)++failures;}
'''+FAILURE_WITNESS_TESTS+r'''
// Win5 023055: five observed LF-inclusive lengths followed by a synthetic sixth
// record. Observe file visibility before flush, without killing a process.
static void checkDetailBlocks(const fspath::path& root) {
 const unsigned lengths[][5]={{682,1089,697,793,780},{673,1084,690,783,769},
    {668,1075,687,779,766},{671,1080,689,782,769},{673,1081,691,784,771},{670,1079,689,781,768}};
 fspath::create_directories(root);
 unsigned index=0;
 for(const auto& sizes:lengths){
    const auto path=root/(std::to_wstring(++index)+L".log");
    ymcc::logging::BufferedDomainLog log;
    auto read=[&](){std::ifstream in(path,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
    std::string expected;
    auto write=[&](unsigned bytes){
       const auto row=json({{"pad",std::string(bytes-11,'x')}}).dump();
       expected+=row+'\n';
       return row.size()+1==bytes && log.append(path.wstring(),row,100,false,1024*1024,rotateOneLogFile,4096);
    };
    bool ok=true;
    for(unsigned size:sizes)ok=write(size)&&ok;
    const auto prefix=expected.size();
    ok=write(800)&&ok;
    const auto visible=read();
    log.close();
    const bool complete=read()==expected;
    const bool aligned=visible.size()>=prefix && visible.back()=='\n' && expected.starts_with(visible);
    checks.push_back({{"name","tdp-detail-live-prefix"},{"case",index},{"prefix",prefix},
        {"visible",visible.size()},{"aligned",aligned},{"completeOnClose",complete},{"pass",ok&&aligned&&complete}});
    if(!ok||!aligned||!complete)++failures;
 }
 const auto path=root/L"bounds.log";
 ymcc::logging::BufferedDomainLog log;
 auto put=[&](unsigned bytes,unsigned tick=100,bool urgent=false){
    return log.append(path.wstring(),std::string(bytes-1,'a'),tick,urgent,1024*1024,rotateOneLogFile,4096);
 };
 check("detail-below-limit-stays-pending",put(4095)&&log.pendingRows()==1&&fspath::file_size(path)==0);
 check("detail-exact-block-with-lf",put(1)&&!log.pendingRows()&&fspath::file_size(path)==4096);
 check("detail-large-single-row",put(64)&&put(6000)&&!log.pendingRows()&&fspath::file_size(path)==10160);
 bool batched=true;for(unsigned i=0;i<16;++i)batched=put(10)&&batched;
 check("detail-sixteen-row-flush",batched&&!log.pendingRows()&&fspath::file_size(path)==10320);
 check("detail-age-and-urgent-flush",put(10)&&put(10,1100)&&!log.pendingRows()&&put(10,1101,true)&&
       !log.pendingRows()&&fspath::file_size(path)==10350);
 log.close();
 const auto other=root/L"plain.log";
 for(unsigned i=0;i<6;++i)check("default-unchanged",log.append(other.wstring(),std::string(799,'b'),1200,false,1024*1024,rotateOneLogFile));
 check("default-still-uses-original-batch",log.pendingRows()==6);
 log.close();
}
int wmain(int argc,wchar_t** argv) {
 if(argc!=2)return 2;g_testRoot=argv[1];
 // Optional stdin replay of resident rows. Only exercise the pure compacting leaf.
 if(g_testRoot==L"--schedule-preparation-stdin"){
    for(std::string line;std::getline(std::cin,line);){
        auto row=json::parse(line);
        const auto event=row.at("event").get<std::string>();
        ymcc::tdpdiag::compactSchedulePreparation(event.c_str(),row);
        std::cout<<row.dump()<<'\n';
    }
    return 0;
 }
 checkDetailBlocks(fspath::path(g_testRoot)/L"detail-blocks");
 for(int i=0;i<64;++i)appendTdpObservation("tdp.completed",{{"source","autofloat"}});
 check("detail-off-normal-success-retains-two-summaries",readRows().size()==2&&timestampCalls==2);
'''+cases+r'''
 g_domainLogEnabled[1]=true;
 observeDisposition("tdp.lifecycle","fixture-detail","ignored",false);
 observeDisposition("tdp.lifecycle","fixture-detail-unknown","outcomeUnknown",true);
 const auto detail=readRows(L"tdp-detail.log"),base=readRows();
 check("detail-on-routes-routine-only-to-detail",detail.size()==1&&detail[0]["operationId"]=="fixture-detail"&&
     base.size()==afterResultFields.size()+1&&base.back()["operationId"]=="fixture-detail-unknown");
 check("only routine detail encodes an observed timestamp offset",detail.size()==1&&
     (detail[0]["utcOffsetMinutes"]=="not-observed" ? !detail[0].contains("timeOffsetV1") :
      detail[0].value("timeOffsetV1",0)==1&&!detail[0].contains("timeWithOffset"))&&
     !base.back().contains("timeOffsetV1")&&
     (base.back()["utcOffsetMinutes"]=="not-observed"||base.back().contains("timeWithOffset")));
 json offset={{"schemaVersion",1},{"time","2026-10-11T16:00:00.000"},{"utcOffsetMinutes",-330},
     {"timeWithOffset","2026-10-11T16:00:00.000-05:30"}};
 auto conflict=offset;conflict["timeWithOffset"]="2026-10-11T16:00:00.000+05:30";
 const auto originalConflict=conflict;
 ymcc::tdpdiag::compactFloatingTimeOffset(offset);ymcc::tdpdiag::compactFloatingTimeOffset(conflict);
 check("same-row offset encoding is exact and preserves conflicts",offset.value("timeOffsetV1",0)==1&&
     !offset.contains("timeWithOffset")&&conflict==originalConflict);
 check("writer-reported-no-append-failure",g_tdpObservationFailures==0);
 g_domainLogEnabled[1]=false;
 for(int i=1;i<=32;++i)appendTdpObservation("tdp.failed",{{"source","autofloat"},
    {"operationId","tdp:1:"+std::to_string(i)},{"error","fixture-normal-append"},{"rc",7}});
 const auto first=readRows();
 check("normal failure yields one resident receipt and one summary",first.size()==base.size()+2&&
     first[base.size()]["failureWitness"]=="first-observation"&&first.back()["firstRetainedObservation"]==1);
 const auto& birth=ymcc::sleepfactlog::writerCreation100nsJson();
 const auto currentWriter=[&](const json& row){
    return row.at("pid")==GetCurrentProcessId() && row.at("writerProcessCreation100ns")==birth;
 };
 check("resident rows and both summary types carry the same cached Native birth",
    birth.is_string() && !first.empty() && std::all_of(first.begin(),first.end(),currentWriter));
 check("enabled detail has the actual Native writer",!detail.empty() && std::all_of(detail.begin(),detail.end(),currentWriter));
 appendTdpObservation("tdp.completed",{{"source","schedule"},{"pid",1},{"writerProcessCreation100ns","1"},
    {"operationId","tdp:1:71"},{"effectiveW",32},{"hardwareCommandReturned",true},{"readbackMatched","not-observed"}});
 const auto scheduled=readRows();
 check("schedule payload cannot supply the writer or turn a missing readback into success",
    scheduled.size()==first.size()+1 && currentWriter(scheduled.back()) && scheduled.back().at("readbackMatched")=="not-observed");
 checkFailureWitnessReoffer();
 for(auto& stream:g_tdpObservationStreams)stream.close();
 g_testRoot=(fspath::path(argv[1])/L"oem-acceptance").wstring();
 const auto oemBase=[](const char* id){return json{{"source","autofloat"},{"operationId",id},{"outcome","applied"}};};
 const auto rendererAcceptance=[&](const char* id,const char* outcome,json matched,json watts){
    auto row=oemBase(id);row.update(json{{"outcome",outcome},{"requestMatched",matched},{"acceptedW",watts}});
    observeHandler({{"events",json::array({{{"event","tdp.accepted"},{"detail",row}}})}});
 };
 const auto nativeAcceptance=[&](const char* id,const char* outcome,bool matched,bool verified){
    auto row=oemBase(id);row.update(json{{"outcome",outcome},{"provider","msi-g3e-wmi"},{"readbackMatched",matched},
        {"acceptedVerified",verified},{"acceptedPL1W",22},{"ok",true},{"rc",0}});
    appendTdpObservation("tdp.msi-result",std::move(row));
 };
 const auto operations=[](const std::vector<json>& rows){
    std::vector<std::string> ids;for(const auto& row:rows)ids.push_back(row.at("operationId").get<std::string>());return ids;
 };
 g_domainLogEnabled[1]=false;
 const auto beforeOem=g_tdpObservationFailures.load();
 rendererAcceptance("tdp:1:1","applied",true,22);
 nativeAcceptance("tdp:1:2","applied",true,true);
 rendererAcceptance("tdp:1:3","oem-adjusted",false,22);
 nativeAcceptance("tdp:1:4","oem-adjusted",false,true);
 rendererAcceptance("tdp:1:5","applied",json::object(),22);
 nativeAcceptance("tdp:1:6","applied",true,false);
 observeHandler({{"event","tdp.operator-marker"},{"detail",{{"source","autofloat"},{"operationId","tdp:1:7"},{"marker","fixture"}}}});
 auto oemRows=readRows();
 check("detail-off retains OEM adjustment, unconfirmed shapes and operator marker but not routine matches",
    operations(oemRows)==std::vector<std::string>{"tdp:1:3","tdp:1:4","tdp:1:5","tdp:1:6","tdp:1:7"}&&
    !fspath::exists(fspath::path(yemancc_data_dir())/L"tdp-detail.log"));
 check("resident adjustment retains typed receipt and reported values",
    oemRows.size()==5&&oemRows[0]["outcome"]=="oem-adjusted"&&oemRows[0]["acceptedW"]==22&&oemRows[0]["requestMatched"]==false&&
    oemRows[1]["outcome"]=="oem-adjusted"&&oemRows[1]["acceptedPL1W"]==22&&oemRows[1]["readbackMatched"]==false);
 g_domainLogEnabled[1]=true;
 rendererAcceptance("tdp:1:8","applied",true,22);
 nativeAcceptance("tdp:1:9","applied",true,true);
 rendererAcceptance("tdp:1:10","oem-adjusted",false,22);
 nativeAcceptance("tdp:1:11","oem-adjusted",false,true);
 rendererAcceptance("tdp:1:12","applied",true,256);
 check("detail-on routes only exact matches to detail, keeping distinct OEM receipts resident",
    operations(readRows(L"tdp-detail.log"))==std::vector<std::string>{"tdp:1:8","tdp:1:9"}&&
    operations(readRows())==std::vector<std::string>{"tdp:1:3","tdp:1:4","tdp:1:5","tdp:1:6","tdp:1:7","tdp:1:10","tdp:1:11","tdp:1:12"}&&
    g_tdpObservationFailures==beforeOem);
 for(auto& stream:g_tdpObservationStreams)stream.close();
 g_testRoot=(fspath::path(argv[1])/L"no-probe").wstring();
 const json noProbe={{"source","autofloat"},{"processStarted",false},
    {"hardwareCommandReturned","not-observed"},{"readbackMatched","not-observed"}};
 for(const auto* event:{"tdp.lifecycle","tdp.request","tdp.target-resolved","tdp.route-selected","tdp.helper-result","tdp.completed"})
    appendTdpObservation(event,noProbe);
 const auto compact=readRows(L"tdp-detail.log");
 check("six routine detail receipts carry only the reversible no-probe marker",compact.size()==6 &&
    std::all_of(compact.begin(),compact.end(),[&](const auto& row){
        return currentWriter(row) && row.value("noProbeV1",0)==1 && !row.contains("processStarted") &&
            !row.contains("hardwareCommandReturned") && !row.contains("readbackMatched");
    }));
 for(const auto& change:json::array({json{{"readbackMatched",true}},json{{"readbackMatched",false}},
    json{{"processStarted",0}},json{{"processStarted",true}},json{{"hardwareCommandReturned",true}},
    json{{"hardwareCommandReturned",nullptr}},json{{"noProbeV1",2}}})){
    auto row=noProbe;row.update(change);
    const auto original=row;
    ymcc::tdpdiag::compactFloatingNoProbe("tdp.completed",row);
    check("inline outcomes, non-booleans and marker collisions stay exact",row==original);
 }
 auto failed=noProbe;failed["error"]="failed";appendTdpObservation("tdp.failed",failed);
 auto ordinary=noProbe;ordinary["source"]="schedule";appendTdpObservation("tdp.completed",ordinary);
 const auto retained=readRows();
 check("resident failures and schedule observations stay explicit",retained.size()==2 &&
    std::all_of(retained.begin(),retained.end(),[](const auto& row){
        return !row.contains("noProbeV1") && row.at("readbackMatched")=="not-observed" &&
            row.at("hardwareCommandReturned")=="not-observed" && row.at("processStarted")==false &&
            !row.contains("schedulePrepV1");
    }));
 g_domainLogEnabled[1]=false;
 ordinary["apply"]=true;
 ordinary["requestedW"]=32;
 ordinary["configSaved"]=false;
 appendTdpObservation("tdp.request",ordinary);
 ordinary["policy"]="existing-target-in-device-range";
 ordinary["rangeLimited"]=false;
 appendTdpObservation("tdp.target-resolved",ordinary);
 appendTdpObservation("tdp.route-selected",ordinary);
 for(const auto* step:{"config-saved","power-write-gate"}){
    ordinary["lifecycleStep"]=step;
    ordinary["configSaved"]=true;
    appendTdpObservation("tdp.lifecycle",ordinary);
 }
 const auto prepared=readRows();
 check("ordinary preparation compacts only known defaults and retains identity, watts and save result",
    prepared.size()==7 && prepared.at(2).at("configSaved")==false && prepared.back().at("configSaved")==true &&
    std::all_of(prepared.begin()+2,prepared.end(),[&](const auto& row){
        return currentWriter(row) && row.value("schedulePrepV1",0)==1 && row.at("requestedW")==32 &&
            !row.contains("policy") && !row.contains("hardwareCommandReturned") &&
            !row.contains("processStarted") && !row.contains("readbackMatched");
    }));
 for(const auto* event:{"tdp.failed","tdp.completed","tdp.helper-result","tdp.skipped","tdp.request"}){
    auto copy=ordinary;
    ymcc::tdpdiag::compactSchedulePreparation(event,copy);
    check("non-preparation or request with existing policy is not compacted",copy==ordinary);
 }
 for(const auto& change:json::array({json{{"error","backoff"}},json{{"stale",true}},json{{"ignored",true}},
    json{{"apply",1}},json{{"source","resume"}},json{{"rangeLimited",true}},json{{"policy","other"}},
    json{{"processStarted",0}},json{{"hardwareCommandReturned",true}},json{{"readbackMatched",false}},
    json{{"readbackMatched",true}},json{{"lifecycleStep","other"}},json{{"schedulePrepV1",2}}})){
    auto row=ordinary;row.update(change);const auto original=row;
    ymcc::tdpdiag::compactSchedulePreparation("tdp.lifecycle",row);
    check("conflicts, actual results and unknown states stay explicit",row==original);
 }
 for(auto& stream:g_tdpObservationStreams)stream.close();
 g_testRoot=(fspath::path(argv[1])/L"writer-block-probe").wstring();
 g_domainLogEnabled[1]=true;
 for(int i=0;i<10;++i)appendTdpObservation("tdp.lifecycle",{{"source","autofloat"},{"reason",std::string(720,'a')}},true);
 const auto probe=fspath::path(yemancc_data_dir())/L"tdp-detail.log";
 std::ifstream before(probe,std::ios::binary);
 const std::string visible(std::istreambuf_iterator<char>(before),{});
 check("actual-detail-writer-batches-whole-lines",!visible.empty()&&visible.back()=='\n'&&g_tdpObservationStreams[1].pendingRows()>0);
 before.close();
 check("actual-detail-writer-all-rows-retained",readRows(L"tdp-detail.log").size()==10);
 g_tdpObservationStreams[1].close();
 std::cout<<json({{"checks",checks},{"failures",failures}}).dump(2)<<'\n';return failures?1:0;
}
'''
 cpp=run/'harness.cpp';cpp.write_text(code,encoding='utf-8');exe=run/'harness.exe'
 status=compile_harness(run,cpp,exe)
 if status:return status
 tested=subprocess.run([str(exe),str(run/'fixtures')],cwd=run,capture_output=True,text=True,encoding='utf-8')
 (run/'result.json').write_text(tested.stdout,encoding='utf-8');(run/'stderr.txt').write_text(tested.stderr,encoding='utf-8')
 print(tested.stdout or tested.stderr)
 if tested.returncode:return tested.returncode
 from log_lane_audit import audit_zip
 fixture=run/'fixtures';archive=run/'failure-summary-fixture.zip'
 with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED) as packed:
  packed.write(fixture/'data/tdp.log','tdp.log.1')
  packed.write(fixture/'failure-witness/data/tdp.log','tdp.log')
  packed.write(fixture/'failure-witness/data/tdp-detail.log','tdp-detail.log')
  packed.write(fixture/'oem-acceptance/data/tdp.log','tdp.log.2')
  packed.write(fixture/'oem-acceptance/data/tdp-detail.log','tdp-detail.log.2')
 readback=audit_zip(archive,{'baseEvents':[]})
 views={f['file']:f['tdpAutofloatLaneEvidence'] for f in readback['files'] if 'tdpAutofloatLaneEvidence' in f}
 summary_counts={name:{state:bucket['rows'] for state,bucket in view['failureSummaryAppendClaims']['byState'].items()}
                 for name,view in views.items() if 'failureSummaryAppendClaims' in view}
 matches=(summary_counts=={'tdp.log.1':{'reported-first-append':1},'tdp.log':{'reported-reoffered-append':2}} and
     views.get('tdp-detail.log',{}).get('failureWitnessRouting',{}).get('counts')=={'detail-repeat':1} and
     views.get('tdp.log.2',{}).get('counts')=={'reported-oem-adjustment':4,'unverified-oem-acceptance':3,'protected-event':1} and
     views.get('tdp-detail.log.2',{}).get('counts')=={'routine-detail':2} and
     not readback['violations'])
 (run/'zip-readback.json').write_text(json.dumps(dict(passed=matches,summaryCounts=summary_counts,audit=readback),indent=2),encoding='utf-8')
 print(json.dumps(dict(runDirectory=str(output),zipReadbackPassed=matches,summaryCounts=summary_counts)))
 return 0 if matches else 1


def compile_harness(run,cpp,exe):
 node=ROOT.parents[2]/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
 setup="import {monitorWorkspaceMsvc} from './tools/fixtures/monitor_workspace_msvc.mjs'; console.log(JSON.stringify(monitorWorkspaceMsvc(process.argv[1])))"
 tool=json.loads(subprocess.check_output([node,'--input-type=module','-e',setup,str(run)],cwd=ROOT))
 command=[tool['vc'],'/nologo','/std:c++20','/utf-8','/EHsc','/bigobj','/MT','/O2',str(cpp),
          '/I'+str(ROOT/'deps/json'),'/I'+str(ROOT/'native'),'/Fo'+str(run/'harness.obj'),
          '/Fe'+str(exe),'/link','advapi32.lib','user32.lib','ole32.lib']
 compiled=subprocess.run(command,cwd=run,env=tool['env'],timeout=180,capture_output=True,text=True,errors='replace')
 (run/'compile.log').write_text((compiled.stdout+compiled.stderr)[-65536:],encoding='utf-8')
 if compiled.returncode:print((compiled.stdout+compiled.stderr)[-4096:])
 return compiled.returncode


def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--helper-root',type=pathlib.Path);parser.add_argument('--output-dir',help='fresh report directory, omitted for temporary output');selection=parser.add_mutually_exclusive_group();selection.add_argument('--resume-admission-only',action='store_true');selection.add_argument('--start-admission-only',action='store_true');selection.add_argument('--disposition-lane-only',action='store_true');args=parser.parse_args()
 admission=args.resume_admission_only or args.start_admission_only
 complete=not (admission or args.disposition_lane_only)
 if complete and args.helper_root is None:parser.error('--helper-root is required for the complete fixture')
 import runpy
 scope=runpy.run_path(str(ROOT/'tools/fixtures/sleep_residency/output_scope.py'))
 workspace=ROOT.parents[2]
 if args.output_dir is None:
  if complete:
   source=scope['checked_output'](parser,workspace,args.helper_root)
   parent=scope['scratch_parent'](parser,workspace)
   if parent==source or source in parent.parents:parser.error('helper contains managed scratch')
   helper_inventory(source)
  scope['private_output'](workspace,pathlib.Path(__file__),sys.argv[1:])
  return scope['run_ephemeral'](parser,workspace,args,pathlib.Path(__file__),'tdp-parent-')
 out=scope['simulator_output'](parser,workspace,args.output_dir)
 if complete:
  source=scope['checked_output'](parser,workspace,args.helper_root)
  if source==out or source in out.parents or out in source.parents:
   parser.error('helper and output must be separate')
  files=helper_inventory(source)
 if shutil.disk_usage(workspace).free<22*1024**3:
  parser.error('insufficient scratch space')
 if not scope['standalone_output'](parser,workspace,out,pathlib.Path(__file__)):
  scope['reserve_output'](parser,workspace,out,parents=True)
 with scope['_FixtureTemporaryDirectory'](parser,workspace,out,'tdp-') as temp:
  run=pathlib.Path(temp)
  scope['bind_output_environment'](run)
  try:
   if admission:return daemon_admission_only(run,startup=args.start_admission_only)
   if args.disposition_lane_only:return disposition_lane_only(run,out)
   fixture=run/'fixtures'
   fixture.mkdir()
   stage_helpers(source,fixture,files,lambda path:scope['checked_output'](parser,workspace,path,allow_leaf=True))
   return complete_fixture(out,run,fixture)
  finally:
   if not complete:
    names=('RESULT.json',) if admission else ('result.json','zip-readback.json','failure-summary-fixture.zip')
    for name in names:
     result=run/name
     if result.exists():
      if result.stat().st_size>1024**2:raise ValueError('oversized fixture receipt')
      result.rename(out/name)
   for name in ('compile.log','stderr.txt','run.log'):
    log=run/name
    if log.is_file():
     with log.open('rb') as stream:
      stream.seek(max(0,log.stat().st_size-65536))
      with (out/name).open('xb') as receipt:receipt.write(stream.read(65536))


def helper_inventory(source):
 import stat
 files=[]
 size=0
 def visit(folder):
  nonlocal size
  for path in folder.iterdir():
   info=path.lstat()
   if info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
    raise ValueError('linked helper entry')
   directory=stat.S_ISDIR(info.st_mode)
   if not directory and not stat.S_ISREG(info.st_mode):
    raise ValueError('unsupported helper entry')
   size+=info.st_size
   if size>512*1024**2 or len(files)>=1900:
    raise ValueError('helper exceeds dual-copy budget')
   files.append((path.relative_to(source),info,directory))
   if directory:visit(path)
 visit(source)
 if not (source/'YeManTdpCtl.exe').is_file() or not any(
     rel.name=='base_library.zip' and not directory for rel,_,directory in files):
  raise ValueError('missing helper or base library')
 return files


def stage_helpers(source,fixture,files,validate):
 complete=fixture/'complete'
 broken=fixture/'missing-base'
 complete.mkdir()
 broken.mkdir()
 for rel,info,directory in files:
  path=validate(source/rel)
  if directory:
   (complete/rel).mkdir()
   (broken/rel).mkdir()
   continue
  with path.open('rb') as src,(complete/rel).open('xb') as dst:
   if not os.path.samestat(info,os.fstat(src.fileno())):
    raise ValueError('helper replaced')
   left=info.st_size
   while left:
    block=src.read(min(left,1024**2))
    if not block:raise ValueError('helper shrank')
    dst.write(block)
    left-=len(block)
   if src.read(1):raise ValueError('helper grew')
  if rel.name!='base_library.zip':
   shutil.copyfile(complete/rel,broken/rel)


def complete_fixture(out,run,fixture):
 for name,entries in [('zip-good.zip',['encodings/__init__.pyc','encodings/aliases.pyc','encodings/utf_8.pyc']),('zip-bad.zip',['encodings/aliases.pyc'])]:
  with zipfile.ZipFile(fixture/name,'w') as z:
   for entry in entries:z.writestr(entry,b'fixture-no-execution')
 text=(ROOT/'native/main.cpp').read_text(encoding='utf-8-sig')
 signatures=['static std::string W2U(const wchar_t* w, int len = -1) {','static std::string W2U(const std::wstring& w) {','static std::wstring U2W(const std::string& s) {','static std::string oemToUtf8(const std::string& bytes) {','static std::string ascii_lower(std::string s) {','static std::wstring quote_windows_arg(const std::wstring& arg) {','static std::string sha256FileCancellable(const std::wstring& path, const std::function<bool()>& cancelled) {','static std::string sha256File(const std::wstring& path) {','static void rotateOneLogFile(const std::wstring& path, unsigned long long maxBytes) {','static std::string tdpObservationRunId() {','static void appendTdpObservation(const char* event, json detail, bool raw = false) noexcept {','static void observeTdpRuntimeIdentity(bool failure=false) noexcept {','static json tdpParentContext(const json& args,const char* route) {','static json tdpCapturedObservation(const std::string& output) noexcept {','static std::string exportReadTail(const std::wstring& path, unsigned long long maxBytes) {','static json tdpExportCoverage(const std::wstring& directory) noexcept {']
 storage=[]
 if 'static bool publishTdpRuntimeIdentitySnapshot(' in text:
  flags=text.index('bool sgWriteFileAtomicFlags(')
  opening=text.index('bool replaceExisting = true) {',flags)
  storage=[text[flags:opening]+extract(text[opening:],'bool replaceExisting = true) {')]
  storage+=[extract(text,s) for s in ['static bool sgWriteFileAtomic(', 'static bool startupParseJson(', 'static bool startupReadJsonFile(', 'static bool tdpRuntimeIdentityDocumentValid(', 'static bool publishTdpRuntimeIdentitySnapshot(']]
 storage.extend(['static ymcc::logging::BufferedDomainLog g_domainLogStreams[5];',extract(text,'static int domainLogStreamIndex(')])
 funcs=storage+[extract(text,s) for s in signatures];daemon=daemon_body(text);observe=extract(text,'ipc_on("tdp.observe",[](const json& a)->json {');start=text.index('const auto runShell = [](')
 stop=text.index('g_scopedShellRun=runShell;',start)
 public=extract(text,'ipc_on("shell.run", [runShell](const json& a){')
 body='{\n'+text[start:stop]+'\nif(testInternalBudget)return runShell(a,false);\nreturn '+public.split(', ',1)[1]+'(a);\n}'
 archive_prelude_prefix=DAEMON_POWER_FIXTURE+daemon_power_source(text)+'''
#include "shell_cleanup_completion.h"
#include "opti_shell_route.h"
#include "opti_helper_launch.h"
#include "shell_job_finish.h"
#include "process_handle_inheritance.h"
#include "settings_baseline.h"
#include "sleep_power_dispatch.h"
static std::atomic<uint64_t> g_sharedPowerSuspendSerial{0};
static ymcc::sleeppower::Dispatch g_sleepPowerDispatch{[](void*)noexcept{daemonRevocations.revoke();},nullptr};
static ymcc::shellcleanup::Completions settledShellCleanups;
static ymcc::shellcleanup::Receipt parseShellCleanupReceipt(const json&){throw std::logic_error("unexpected cleanup receipt request");}
static bool observeShellCleanupTarget(const ymcc::shellcleanup::Receipt&){return false;}
static bool gamepadSerialTryPostEvent(const std::string&,const json&,unsigned long long,unsigned long long){return false;}
static const std::wstring YM_SETTINGS_FILE;
static std::string ymSettingsReadRaw(const std::wstring&){throw std::logic_error("no settings");}
static json ymSettingsSectionReadCachedUnlocked(const char*,const char*,const std::initializer_list<const char*>*,bool*){throw std::logic_error("no settings");}
static bool ymSettingsBootWriteMatches(const json&,const json*,const json&,bool,bool){return false;}
static std::function<bool()> mouseModeBootOwnerCheck(const json& a){
 if(a.contains("bootContext"))throw std::logic_error("no boot owner");
 return {};
}
static DWORD fixtureNoScheme(HKEY,GUID**){return ERROR_NOT_SUPPORTED;}
#define PowerGetActiveScheme fixtureNoScheme
struct SettingsFileGuard {SettingsFileGuard(){throw std::runtime_error("fixture has no settings owner");}};
using ShellPowerRegistration=ymcc::sleeppower::RevocationMirrors::Registration;
'''
 lower=extract((ROOT/'native/steam_launch_path.h').read_text(encoding='utf-8-sig'),'inline std::wstring lower(')
 archive_prelude_prefix+='namespace ymcc::steamlaunch { '+lower+' }'
 archive=text[text.index('static constexpr unsigned int LOG_ARCHIVE_MAX_ATTEMPTS'):text.index('// 进程内实时检测 SMT',text.index('static constexpr unsigned int LOG_ARCHIVE_MAX_ATTEMPTS'))]; archive=archive.replace('#include "sleep_export_diagnostics_native.inc"','// Unrelated sleep IPC is outside this archive consumer.'); archive_prelude=ARCHIVE_PRELUDE[ARCHIVE_PRELUDE.index('struct RunOut'):ARCHIVE_PRELUDE.index('static json checks=')]; code=PRELUDE+'\n'+archive_prelude+'\n'+'\n'.join(funcs)+'\n'+archive+'\n'+archive_prelude_prefix+'\nstatic json shellHandler(const json& a,bool testInternalBudget=false) '+body+'\n'+DAEMON_MEMORY_PIPE+'\n'+extract(text,'static void requireTdpRequestAdmission(')+'\nstatic json actualDaemonHandler(const json& a,const PowerPolicyWriteScope* admittedPower) '+daemon+'''\nstatic json daemonHandler(json a){const auto permit=bindTdpDaemonPower(false,a);return actualDaemonHandler(a,permit.get());}\n'''+'\nstatic json observeHandler(const json& a) '+observe[observe.index('{'):]+'\n'+TESTS
 cpp=run/'harness.cpp';cpp.write_text(code,encoding='utf-8');exe=run/'harness.exe'
 status=compile_harness(run,cpp,exe)
 if status:return status
 (fixture/'fake').mkdir();shutil.copy2(exe,fixture/'fake'/'YeManTdpCtl.exe')
 import os
 env=dict(os.environ);temp=fixture/'isolated-temp';temp.mkdir();env.update(TEMP=str(temp),TMP=str(temp),TMPDIR=str(temp))
 tested=subprocess.run([str(exe),str(fixture)],cwd=run,env=env,capture_output=True,encoding='utf-8',errors='replace');(run/'result.json').write_text(tested.stdout,encoding='utf-8');(run/'stderr.txt').write_text(tested.stderr,encoding='utf-8')
 if not tested.stdout:print(tested.stderr);return tested.returncode or 1
 return save_complete_report(out,fixture,tested,text)


def save_complete_report(out,fixture,tested,text):
 import runpy
 scope=runpy.run_path(str(ROOT/'tools/fixtures/sleep_residency/output_scope.py'))
 workspace=ROOT.parents[2]
 class Boundary:
  @staticmethod
  def error(message):raise ValueError(message)
 target=out/'report.json'
 identity=out.lstat()
 def validate():
  scope['checked_output'](Boundary,workspace,target,new_file=True)
  if not os.path.samestat(identity,out.lstat()):raise ValueError('report directory changed')
 validate()
 report=json.loads(tested.stdout)
 checks=report['checks']
 if (not isinstance(checks,list) or not checks or any(type(c.get('pass')) is not bool for c in checks)
     or type(report['failures']) is not int or report['failures']!=sum(not c['pass'] for c in checks)):
  raise ValueError('inconsistent native checks')
 report.update(runDirectory=str(out),sourceSha256=hashlib.sha256(text.encode()).hexdigest(),
               scope='REAL_NATIVE_PARENT_HANDLER_AND_WRITER_REAL_PYINSTALLER_BOOTSTRAP_FIXTURES_NO_HARDWARE',
               exitCode=tested.returncode)
 with (fixture/'complete/YeManTdpCtl.exe').open('rb') as exe:
  report['helperSha256']=hashlib.file_digest(exe,'sha256').hexdigest()
 sample=fixture/'tdp-export.zip'
 if sample.stat().st_size>8*1024**2:raise ValueError('oversize export sample')
 with zipfile.ZipFile(sample) as packed:
  names=set(packed.namelist())
  expected={'tdp.log','tdp.log.prev','tdp-runtime-identity.json','tdp-export-coverage.json','manifest.txt'}
  if len(names)!=len(packed.infolist()) or sum(item.file_size for item in packed.infolist())>32*1024**2:
   raise ValueError('unexpected export layout')
  valid=expected.issubset(names) and b'fixture-previous' in packed.read('tdp.log.prev') and json.loads(packed.read('tdp-export-coverage.json'))['schemaVersion']==1
  checks.append({'name':'actual-export-zip-content-identity-previous-coverage','pass':valid})
  report['failures']+=not valid
 report['exportSample']=str(out/sample.name)
 contents=json.dumps(report,indent=2)+'\n'
 if len(contents)>1024**2:raise ValueError('oversize report')
 validate()
 sample.rename(out/sample.name)
 scope['publish_new_text'](target,contents,validate)
 print(contents,end='')
 return tested.returncode or int(bool(report['failures']))
if __name__=='__main__':raise SystemExit(main())
