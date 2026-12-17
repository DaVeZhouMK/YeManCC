// Historical in-process callback regression; not the owned binding production acceptance.
#define YMCC_DECKY_RUNTIME_LEGACY_FIXTURE 1
// Production runtime header, preflight permanently blocks any external process.
#include "../native/decky_sidebar_runtime.h"
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <iostream>
#include <stdexcept>
using ymcc::deckysidebar::Runtime;
static int checks = 0;
static void check(bool value, const char* label) { if (!value) throw std::runtime_error(label); ++checks; }
int main() {
    using ymcc::deckysidebar::officialLoaderSearchPath;
    {
        using ymcc::deckysidebar::boundLoaderEnvironment;
        std::map<std::wstring,std::wstring> vars{{L"INCLUDE",std::wstring(32758,L'x')}};
        const auto exact=vars;
        check(boundLoaderEnvironment(vars)==32768&&vars==exact,"environment exact capacity preserves inherited entries");
        vars[L"SERVER_PORT"]=L"1337";
        vars[L"USER_CUSTOM"]=L"keep";
        check(boundLoaderEnvironment(vars)>32768&&!vars.contains(L"INCLUDE")&&vars.at(L"USER_CUSTOM")==L"keep","oversized build environment trimmed first");
        vars[L"USER_CUSTOM"]=std::wstring(32768,L'y');
        vars[L"PATH"]=L"C:\\Windows";
        check(boundLoaderEnvironment(vars)>32768&&vars.size()==2&&vars.at(L"SERVER_PORT")==L"1337"&&vars.at(L"PATH")==L"C:\\Windows","oversized unknown variable retains child paths and server");
        vars[L"PATH"]=std::wstring(32768,L'p');
        bool refused=false;
        try{boundLoaderEnvironment(vars);}catch(const std::runtime_error&){refused=true;}
        check(refused&&vars.at(L"PATH").size()==32768,"never truncate a protected value");
        vars[L"PATH"]=L"C:\\One;C:\\Two";
        bool compact=true;
        auto normal=vars;
        boundLoaderEnvironment(vars,&compact);
        check(!compact&&vars==normal,"ordinary search list unchanged");
        vars[L"PATH"]=L"C:\\One;"+std::wstring(32760,L'p');
        const auto original=boundLoaderEnvironment(vars,&compact);
        wchar_t system[MAX_PATH]{},windows[MAX_PATH]{};
        check(GetSystemDirectoryW(system,MAX_PATH)&&GetWindowsDirectoryW(windows,MAX_PATH)&&
            original>32768&&compact&&vars.at(L"PATH")==std::wstring(system)+L";"+windows&&vars.at(L"SERVER_PORT")==L"1337",
            "oversize inherited list uses whole system directories only");
        vars[L"PATH"]=L"C:\\One;"+std::wstring(32760,L'p');
        vars[L"DECKY_REPO"]=std::wstring(32760,L'd');
        refused=false;
        try{boundLoaderEnvironment(vars,&compact);}catch(const std::runtime_error&){refused=true;}
        check(refused&&!compact,"unrepresentable essential variables still refused");
    }
    check(officialLoaderSearchPath(L"C:\\Windows;C:\\Users\\X\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Python") == L"C:\\Windows;C:\\Python", "Store aliases removed only from child search path");
    check(officialLoaderSearchPath(L"C:/Users/X/Microsoft/WindowsApps/").empty(), "normalized slash aliases removed");
    check(officialLoaderSearchPath(L"\"C:\\Users\\X\\Microsoft\\WINDOWSAPPS\"").empty(), "quoted mixed-case alias removed");
    check(officialLoaderSearchPath(L"C:\\RealPython;C:\\Windows\\System32") == L"C:\\RealPython;C:\\Windows\\System32", "genuine interpreter and system paths preserved");
    check(officialLoaderSearchPath(L"C:\\Apps\\WindowsAppsHelper") == L"C:\\Apps\\WindowsAppsHelper", "similar unrelated path preserved");
    check(officialLoaderSearchPath(L"").empty(), "empty child path stays empty");
    check(officialLoaderSearchPath(L"C:\\Microsoft\\WindowsApps;C:\\Microsoft\\WindowsApps").empty(), "duplicate Store aliases removed");
    check(officialLoaderSearchPath(L";C:\\Python;") == L";C:\\Python;", "other PATH separators preserved");
    Runtime runtime;
    std::mutex mutex; std::condition_variable changed;
    std::atomic<int> attempts{0};
    runtime.initialize({L"NEVER-LAUNCH.exe", L"NEVER-CREATE-DIRECTORY", [&] { ++attempts; return std::string("test-no-launch"); },
        [&](const auto&) { changed.notify_all(); }});
    auto awaitPhase = [&](const char* phase) {
        std::unique_lock lock(mutex);
        return changed.wait_for(lock, std::chrono::seconds(2), [&] { return runtime.snapshot().phase == phase; });
    };
    check(!runtime.snapshot().enabled, "default must be disabled");    check(!runtime.isEnabled(), "default Ready gate closed");

    runtime.observeSteam(1); check(attempts == 0, "Steam cannot start disabled loader");
    runtime.observeSteam(0); check(runtime.setEnabled(true), "enable worker");    check(runtime.isEnabled(), "Ready gate follows enabled worker");

    check(awaitPhase("waiting-steam"), "wait for Steam, no polling"); check(attempts == 0, "no preflight when Steam absent");
    runtime.observeSteam(1); check(awaitPhase("unavailable"), "explicit source preflight blocks startup");
    check(attempts == 1, "one startup attempt"); check(runtime.snapshot().pid == 0, "no external process started");
    runtime.observeSteam(1); check(attempts == 1, "duplicate Steam state no retry");
    runtime.observeSteam(0); check(awaitPhase("waiting-steam"), "Steam exit releases linked runtime");
    runtime.observeSteam(1); check(awaitPhase("unavailable"), "genuine next session retries once"); check(attempts == 2, "bounded session retry");
    runtime.setEnabled(false); check(runtime.snapshot().phase == "disabled", "disable stops native worker synchronously");    check(!runtime.isEnabled(), "Ready gate closes on disable");

    runtime.setEnabled(false,"decky-render-failed");
    check(runtime.snapshot().reason=="decky-render-failed","safety reason survives synchronous normal close");
    runtime.observeSteam(0);runtime.observeSteam(1,true);
    check(!runtime.snapshot().enabled&&runtime.snapshot().reason=="decky-render-failed","session changes cannot reopen a safety-disabled loader");
    const int before = attempts; runtime.observeSteam(1, true); check(attempts == before, "new Steam session while off does not preflight");
    runtime.setEnabled(true); check(awaitPhase("unavailable"), "explicit re-enable works"); check(runtime.snapshot().reason!="decky-render-failed","manual enable clears saved runtime fault"); runtime.shutdown();
    check(runtime.snapshot().pid == 0, "shutdown no owned PID remains");
    HANDLE entered=CreateEventW(nullptr,TRUE,FALSE,nullptr),cancel=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    {
        Runtime waiting;
        std::atomic<int> beginnings{0},cancellations{0};
        waiting.initialize({.executable=L"NEVER-LAUNCH.exe",.home=L"NO-WRITE",

            .preflight=[&]{SetEvent(entered);const auto canceled=WaitForSingleObject(cancel,2500);return canceled==WAIT_OBJECT_0?std::string("mirror-bootstrap-canceled"):std::string("test-no-launch");},

            .changed=[](const auto&){},.refreshBinding=[]{return std::string("NO-REBIND");},

            .beginPending=[&]{++beginnings;ResetEvent(cancel);},.cancelPending=[&]{++cancellations;SetEvent(cancel);}});

        waiting.observeSteam(1);waiting.setEnabled(true);
        check(WaitForSingleObject(entered,1000)==WAIT_OBJECT_0,"preflight actually entered its cancellation wait");
        const auto started=GetTickCount64();waiting.setEnabled(false);
        check(GetTickCount64()-started<1000,"off cancels pending bootstrap before joining worker");
        check(beginnings==1&&cancellations>=1,"one bootstrap operation token and explicit cancel callback");
        check(waiting.snapshot().phase=="disabled"&&waiting.snapshot().pid==0,"canceled preflight cannot launch external process");
        ResetEvent(entered);waiting.setEnabled(true);
        check(WaitForSingleObject(entered,1000)==WAIT_OBJECT_0,"explicit enable gets fresh cancellation operation");
        waiting.observeSteam(0);
        const auto until=GetTickCount64()+1000;while(waiting.snapshot().phase!="waiting-steam"&&GetTickCount64()<until)Sleep(5);
        check(waiting.snapshot().phase=="waiting-steam","Steam exit cancels pending binding and returns to wait state");
        waiting.shutdown();
    }
    // Hold cancellation while the previous operation finishes. A replacement intent
    // must not renew its token until its predecessor's cancellation has completed.
    HANDLE oldEntered=CreateEventW(nullptr,TRUE,FALSE,nullptr),oldRelease=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    HANDLE cancelEntered=CreateEventW(nullptr,TRUE,FALSE,nullptr),cancelRelease=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    HANDLE newBeginning=CreateEventW(nullptr,TRUE,FALSE,nullptr),newPreflight=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    {
        Runtime handoff;
        std::atomic<int> starts{0},reads{0};
        std::atomic<bool> gate{false},tokenCanceled{false},freshToken{false};
        handoff.initialize({.executable=L"NEVER-LAUNCH.exe",.home=L"NO-WRITE",

            .preflight=[&]{if(++reads==1){SetEvent(oldEntered);WaitForSingleObject(oldRelease,2000);}else{freshToken=!tokenCanceled.load();SetEvent(newPreflight);}return std::string("test-no-launch");},

            .changed=[](const auto&){},.refreshBinding=[]{return std::string("NO-REBIND");},

            .beginPending=[&]{tokenCanceled=false;if(++starts==2)SetEvent(newBeginning);},

            .cancelPending=[&]{if(gate){SetEvent(cancelEntered);WaitForSingleObject(cancelRelease,2000);}tokenCanceled=true;}});

        handoff.observeSteam(1);handoff.setEnabled(true);
        check(WaitForSingleObject(oldEntered,1000)==WAIT_OBJECT_0,"handoff fixture entered predecessor operation");
        gate=true;
        std::thread observer([&]{handoff.observeSteam(1,true);});
        const bool cancellationEntered=WaitForSingleObject(cancelEntered,1000)==WAIT_OBJECT_0;
        SetEvent(oldRelease);
        const bool serialized=WaitForSingleObject(newBeginning,200)==WAIT_TIMEOUT;
        SetEvent(cancelRelease);observer.join();gate=false;
        const bool replacementRan=WaitForSingleObject(newPreflight,1000)==WAIT_OBJECT_0;
        handoff.shutdown();
        check(cancellationEntered,"handoff cancellation actually gated");
        check(serialized,"replacement token cannot renew during predecessor cancellation");
        check(replacementRan&&freshToken,"replacement operation has a fresh uncanceled token");
        check(starts==2&&handoff.snapshot().pid==0,"serialized handoff performs no extra attempts or external launch");
    }
    for(HANDLE event:{oldEntered,oldRelease,cancelEntered,cancelRelease,newBeginning,newPreflight})CloseHandle(event);
    CloseHandle(entered);CloseHandle(cancel);
    // The final-cleanup policy borrows this real worker's wait. It must run
    // without further window events and release the finite wait after its cap.
    {
        Runtime deferred;ymcc::deckysidebar::Config config;
        std::atomic<unsigned> observed{0},cancelled{0};HANDLE finished=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        config.executable=L"NEVER-LAUNCH.exe";config.home=L"NO-WRITE";
        config.launchAdmission=[] {return ymcc::deckysidebar::LaunchAdmission{false,"decky-context-already-loaded",false};};
        config.preflight=[] {return std::string("test-no-launch");};
        config.connectionRecovery=[&] {if(++observed==3)SetEvent(finished);};
        config.connectionRecoveryTimeout=[&] {return observed<3?20ul:INFINITE;};
        config.cancelConnectionRecovery=[&]{++cancelled;};
        deferred.initialize(std::move(config));deferred.observeSteam(1);deferred.setEnabled(true);
        const bool completed=WaitForSingleObject(finished,1000)==WAIT_OBJECT_0;
        const auto capped=observed.load();Sleep(80);const auto idle=observed.load();
        deferred.shutdown();CloseHandle(finished);
        check(completed&&capped==3&&idle==3,"existing worker delivers deferred cleanup waits then becomes idle without process launch");
        check(deferred.snapshot().pid==0,"deferred recovery never launches a fixture Loader");
        check(cancelled>0,"OFF/exit synchronously latches final-cleanup cancellation before worker join");
    }
    std::cout << "YMCC Decky sidebar native no-launch tests passed: " << checks << "\n";
}

