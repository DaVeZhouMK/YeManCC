// Actual Native session-end dispatch and cleanup with in-memory side effects.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';

assert.equal(process.argv.length,2);
const tracker=trackChild();
await withHwinfoFixtureOutput(null,'session-cleanup',out=>{
  const mainPath='native/main.cpp',fixturePath='tools/fixtures/virtual_target_return_cold_execution/fixture.cpp';
  const main=fs.readFileSync(mainPath,'utf8'),fixture=fs.readFileSync(fixturePath,'utf8');
  for(const flag of ['g_sgCleanupDone','g_sgInSuspend']){
    assert(main.includes('static std::atomic<bool> '+flag+'{false}'),flag);
  }
  const cases=[...main.matchAll(/^    case WM_QUERYENDSESSION:\r?\n[\s\S]*?^    case WM_ENDSESSION:\r?\n[\s\S]*?(?=^    case WM_NCDESTROY:)/gm)];
  assert.equal(cases.length,1);
  function slice(start,end){
    const a=fixture.indexOf(start),b=fixture.indexOf(end,a);
    assert(a>=0&&b>a&&a===fixture.lastIndexOf(start),start);
    return fixture.slice(a,b);
  }
  const write=(name,text)=>fs.writeFileSync(path.join(out,name),text,{flag:'wx'});
  write('session-end.inc',cases[0][0]);
  write('actual-marker.inc',extract(main,'sessionMarkerMarkClean').code+'\n');
  write('nonfinal-cleanup.inc',extract(main,'sgCleanupBeforeExit').code+'\n');
  write('control.cpp',`
#define NOMINMAX
#include <windows.h>
#include <mutex>
#include <atomic>
#include <functional>
#include <vector>
#include <string>
#include <thread>
#include <barrier>
#include <iostream>
#include "json.hpp"
using J=nlohmann::json;
void need(bool value,const char* message){if(!value){std::cerr<<message;std::exit(1);}}
${slice('std::vector<std::string> sessionCalls;', 'namespace sessionPower=')}
${slice('struct { void requestExitFence(){sessionCalls', '#ifdef YMCC_FIXTURE_SESSION_CLAIMED_OFFER')}
namespace markerCheck {
    namespace ymcc::logging {
        struct SessionMarkerDiagnosticExceptionEvidence {
            enum Kind { failedMarker,cleanMarker };
            int failed=0,clean=0;
            void record(Kind kind){++(kind==failedMarker?failed:clean);}
        };
        SessionMarkerDiagnosticExceptionEvidence& sessionMarkerDiagnosticExceptionEvidence(){
            static SessionMarkerDiagnosticExceptionEvidence state;
            return state;
        }
    }
    static int writes=0,events=0;
    static bool allow=false,failLog=false;
    static bool sessionMarkerWrite(bool clean){need(clean,"expected clean marker");++writes;return allow;}
    static void appendNativeLifecycleLog(const char* event,const J& row){
        ++events;
        need(std::string(event)==(allow?"session-clean-exit":"session-clean-exit-failed"),"marker label");
        need(row.at("sessionMarkerWriteSucceeded")==allow&&row.at("nativeProcessExitProven")==false&&
            row.at("inputHostRetirementProven")==false&&row.at("deviceReturnProven")==false,"marker evidence scope");
        if(!allow)need(row.at("reason")=="session-marker-write-failed","write failure reason");
        if(failLog)throw std::runtime_error("injected log failure");
    }
#include "actual-marker.inc"
    static void verify(){
        need(!sessionMarkerMarkClean(),"failed marker must stay retryable");
        failLog=true;
        need(!sessionMarkerMarkClean(),"failed marker with failed diagnostics");
        allow=true;
        need(sessionMarkerMarkClean()&&sessionMarkerMarkClean(),"retry and duplicate");
        const auto& state=ymcc::logging::sessionMarkerDiagnosticExceptionEvidence();
        need(writes==3&&events==3&&state.failed==1&&state.clean==1,"diagnostic exceptions and idempotence");
    }
}
int main(){
    markerCheck::verify();
    const std::vector<std::string> query{"debug-retire","pads-release","cancel-game-recovery","resume-owned","sg-query"};
    const std::vector<std::string> end{"decky-fence","input-exit-seal","pads-close","existing-exit-worker","flush"};
    for(int variant=0;variant<4;variant++){
        sessionCalls.clear();g_sgCleanupDone=false;
        fixtureMarkerWritable=true;fixturePendingLease=false;
        need(sessionMessage(nullptr,WM_QUERYENDSESSION,0)==TRUE&&sessionCalls==query&&!g_sgCleanupDone,"preliminary cleanup");
        sessionCalls.clear();
        need(sessionMessage(nullptr,WM_ENDSESSION,FALSE)==0&&sessionCalls.empty()&&!g_sgCleanupDone,"cancel leaves marker open");
        need(sessionMessage(nullptr,WM_QUERYENDSESSION,0)==TRUE&&sessionCalls==query&&!g_sgCleanupDone,"repeated preliminary cleanup");
        sessionCalls.clear();
        fixtureMarkerWritable=variant!=1;
        fixturePendingLease=variant==2;
        auto expected=end;
        if(variant==3){
            std::lock_guard<std::mutex> busy(g_sgOpMtx);
            std::thread caller([]{sessionMessage(nullptr,WM_ENDSESSION,TRUE);});
            caller.join();
            expected.emplace_back("sg-deferred");
        }else{
            need(sessionMessage(nullptr,WM_ENDSESSION,TRUE)==0,"dispatch");
            expected.emplace_back("cancel-game-recovery");
            expected.emplace_back("resume-owned");
            if(!fixturePendingLease)expected.emplace_back("persist-session-clean");
            expected.emplace_back(variant==0?"sg-final":"sg-unfinished");
        }
        need(sessionCalls==expected&&g_sgCleanupDone==(variant==0),"confirmed end and marker result");
        sessionCalls.clear();fixtureMarkerWritable=true;fixturePendingLease=false;
        need(sgCleanupBeforeExit(true)&&g_sgCleanupDone,"independent retry");
        const std::vector<std::string> recovered{"cancel-game-recovery","resume-owned","persist-session-clean","sg-final"};
        need(variant==0?sessionCalls.empty():sessionCalls==recovered,"retry only unfinished cleanup");
        sessionCalls.clear();
        need(sgCleanupBeforeExit(true)&&sessionCalls.empty(),"successful finalization is idempotent");
    }
    // A blocking second caller must re-check completion after acquiring the mutex.
    // The two threads touch the mock record only inside the actual cleanup lock.
    for(int round=0;round<32;round++){
        sessionCalls.clear();g_sgCleanupDone=false;
        std::barrier start(3);
        bool first=false,second=false;
        auto attempt=[&](bool& complete){
            start.arrive_and_wait();
            complete=sgCleanupBeforeExit(false);
        };
        std::thread worker(attempt,std::ref(first));
        std::thread window(attempt,std::ref(second));
        start.arrive_and_wait();
        worker.join();window.join();
        need(first&&second&&g_sgCleanupDone,"both callers observe success");
        need(sessionCalls==std::vector<std::string>{"cancel-game-recovery","resume-owned","persist-session-clean","sg-final"},
            "exactly one final marker and one resume per successful session");
    }
    std::cout<<"PASS session end, 32 concurrent pairs: success, marker write failure, pending lease, busy worker, cancellation, explicit retry and actual marker diagnostics";
}
`);
  const {vc,env}=monitorWorkspaceMsvc(out);
  const run=(command,args,timeout)=>{
    const child=tracker.run(command,args,{cwd:out,env,windowsHide:true,encoding:'utf8',timeout,maxBuffer:2e6});
    assert.ifError(child.error);
    if(child.status!==0)throw Error((child.stdout+child.stderr).slice(-2500));
    return child.stdout;
  };
  run(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/W4','/I'+path.resolve('deps/json'),'control.cpp','/Focontrol.obj','/Fecontrol.exe'],45000);
  const linked=pinMonitorBuild(out,'control');
  linked.releaseObject();
  const result=run(path.join(out,'control.exe'),[],10000);
  linked.retire(false);
  assert(result.startsWith('PASS session end, 32 concurrent pairs:'));
  assert(fs.readFileSync(mainPath,'utf8')===main&&fs.readFileSync(fixturePath,'utf8')===fixture,'Source changed');
  console.log(result);
},{retainScratch:tracker.pending});
