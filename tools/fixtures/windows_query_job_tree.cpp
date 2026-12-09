#define NOMINMAX
#include <windows.h>
#include <functional>
#include <iostream>
#include <string>
#include <vector>
#include "sleep_export_diagnostics.h"
#include "process_efficiency.h"
using json=nlohmann::json;
struct RunOut {
    std::string out; DWORD exitCode=0; bool ran=false;
    const char* completion="not-started"; DWORD win32Error=0;
    ymcc::sleepexport::CaptureFinalization captureFinalization;
};
static bool refuseTermination;
static HANDLE releaseRoot, exactChild;
static volatile LONG* leafIdentity;
static DWORD childAtPost;
static unsigned accountCalls;

static BOOL observeAccounting(HANDLE job,JOBOBJECTINFOCLASS kind,void* data,DWORD size,DWORD* bytes) {
    if(++accountCalls==1) {
        const DWORD knownLeaf=static_cast<DWORD>(InterlockedCompareExchange(leafIdentity,0,0));
        if(knownLeaf) {
            HANDLE candidate=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,knownLeaf);
            BOOL member=FALSE;
            if(candidate&&IsProcessInJob(candidate,job,&member)&&member&&WaitForSingleObject(candidate,0)==WAIT_TIMEOUT)
                exactChild=candidate;
            else if(candidate) CloseHandle(candidate);
        }
    } else if(accountCalls==2&&exactChild) childAtPost=::WaitForSingleObject(exactChild,0);
    return ::QueryInformationJobObject(job,kind,data,size,bytes);
}
static BOOL observeTerminate(HANDLE job,UINT exitCode) {
    if(!refuseTermination) return ::TerminateJobObject(job,exitCode);
    HANDLE restricted=nullptr;
    if(!DuplicateHandle(GetCurrentProcess(),job,GetCurrentProcess(),&restricted,JOB_OBJECT_QUERY,FALSE,0)) return FALSE;
    const BOOL accepted=::TerminateJobObject(restricted,exitCode);
    const auto error=accepted?ERROR_SUCCESS:GetLastError();
    CloseHandle(restricted);
    SetEvent(releaseRoot);
    SetLastError(error);
    return accepted;
}
#define QueryInformationJobObject observeAccounting
#define TerminateJobObject observeTerminate
#include "capture.h"
#undef QueryInformationJobObject
#undef TerminateJobObject

int wmain(int argc,wchar_t** argv) {
    if(argc==2&&std::wstring(argv[1])==L"--leaf") {Sleep(6000);return 0;}
    const std::wstring self=L"\""+std::wstring(argv[0])+L"\"";
    if(argc==3&&std::wstring(argv[1])==L"--root") {
        HANDLE release=OpenEventW(SYNCHRONIZE,FALSE,argv[2]);
        if(!release) return 11;
        HANDLE mapping=OpenFileMappingW(FILE_MAP_WRITE,FALSE,(std::wstring(argv[2])+L"-identity").c_str());
        if(!mapping) {CloseHandle(release);return 16;}
        auto* identity=static_cast<volatile LONG*>(MapViewOfFile(mapping,FILE_MAP_WRITE,0,0,sizeof(LONG)));
        if(!identity) {CloseHandle(mapping);CloseHandle(release);return 17;}
        std::wstring command=self+L" --leaf";
        STARTUPINFOW si{sizeof(si)};PROCESS_INFORMATION pi{};
        if(!CreateProcessW(nullptr,command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi)) {
            UnmapViewOfFile(const_cast<LONG*>(identity));CloseHandle(mapping);
            CloseHandle(release);return 12;
        }
        InterlockedExchange(identity,static_cast<LONG>(pi.dwProcessId));
        UnmapViewOfFile(const_cast<LONG*>(identity));CloseHandle(mapping);
        CloseHandle(pi.hThread);CloseHandle(pi.hProcess);
        const auto waited=WaitForSingleObject(release,6000);
        CloseHandle(release);
        return waited==WAIT_OBJECT_0?0:13;
    }
    if(argc!=1) return 14;
    bool pass=true;json cases=json::array();
    for(int mode:{0,1,2}) {
        const bool refused=mode==1,cancel=mode==2;
        refuseTermination=refused; accountCalls=0; exactChild=nullptr; childAtPost=WAIT_FAILED;
        const auto eventName=L"Local\\YmccDiagnosticFixture-"+std::to_wstring(GetCurrentProcessId())+L"-"+
            std::to_wstring(GetTickCount64());
        releaseRoot=CreateEventW(nullptr,TRUE,FALSE,eventName.c_str());
        if(!releaseRoot||GetLastError()==ERROR_ALREADY_EXISTS) return 15;
        HANDLE mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(LONG),(eventName+L"-identity").c_str());
        if(!mapping||GetLastError()==ERROR_ALREADY_EXISTS) return 18;
        leafIdentity=static_cast<volatile LONG*>(MapViewOfFile(mapping,FILE_MAP_WRITE,0,0,sizeof(LONG)));
        if(!leafIdentity) return 19;
        ymcc::sleepexport::CaptureLoopTiming timing;
        const auto revoke=[&] {
            if(!cancel) return false;
            if(exactChild) return true;
            const auto pid=static_cast<DWORD>(InterlockedCompareExchange(leafIdentity,0,0));
            if(pid) exactChild=OpenProcess(SYNCHRONIZE,FALSE,pid);
            return exactChild&&WaitForSingleObject(exactChild,0)==WAIT_TIMEOUT;
        };
        const auto r=runCapture(self+L" --root "+eventName,cancel?5000:1000,revoke,nullptr,nullptr,nullptr,&timing);
        UnmapViewOfFile(const_cast<LONG*>(leafIdentity));CloseHandle(mapping);
        CloseHandle(releaseRoot);
        const auto returnedChild=exactChild?WaitForSingleObject(exactChild,2000):WAIT_FAILED;
        if(exactChild) CloseHandle(exactChild);
        const auto& pre=timing.deadlineJob;
        const auto& post=timing.postWaitJob;
        const auto& final=r.captureFinalization;
        // Termination acceptance is asynchronous; the clean control does not require post.active == 0.
        const bool timeoutOk=r.ran&&r.exitCode==ERROR_TIMEOUT&&std::string(r.completion)=="deadline"&&
            accountCalls==2&&pre.available&&pre.totalProcesses>=2&&pre.activeProcesses>=2&&
            post.available&&post.totalProcesses>=pre.totalProcesses&&post.activeProcesses<=post.totalProcesses&&
            final.rootWaitResult==WAIT_OBJECT_0&&final.jobTerminationAccepted==!refused&&
            (!refused||(final.jobTerminationError==ERROR_ACCESS_DENIED&&childAtPost==WAIT_TIMEOUT&&post.activeProcesses>0))&&
            returnedChild==WAIT_OBJECT_0;
        const bool cancelOk=r.ran&&r.exitCode==ERROR_CANCELLED&&std::string(r.completion)=="canceled"&&
            accountCalls==0&&final.jobTerminationAccepted&&final.rootWaitResult==WAIT_OBJECT_0&&returnedChild==WAIT_OBJECT_0;
        const bool ok=cancel?cancelOk:timeoutOk;
        cases.push_back({{"refused",refused},{"cancel",cancel},{"pass",ok},{"completion",r.completion},{"exitCode",r.exitCode},
            {"win32Error",r.win32Error},{"calls",accountCalls},{"beforeTotal",pre.totalProcesses},
            {"beforeActive",pre.activeProcesses},{"afterTotal",post.totalProcesses},{"afterActive",post.activeProcesses},
            {"childWaitAtPost",childAtPost},{"childWaitAfterCapture",returnedChild},
            {"rootWait",final.rootWaitResult},{"terminationAccepted",final.jobTerminationAccepted},
            {"terminationError",final.jobTerminationError}});
        pass&=ok;
    }
    std::cout<<json{{"passed",pass},{"cases",cases},{"realPowercfgCalls",0}}.dump(2)<<'\n';
    return pass?0:2;
}
