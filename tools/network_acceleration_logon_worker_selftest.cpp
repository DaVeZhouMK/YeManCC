#include "../native/network_acceleration_logon_runtime.h"
#include "../native/sleep_power_dispatch.h"
#include <cstdio>
#include <thread>

using namespace ymcc;
using namespace ymcc::systemlogon;
using namespace ymcc::sleeppower;
using systemlogon::detail::MemoryHandle;
static std::atomic<std::uint64_t> revision{4};
static int readPower(SharedPowerV1* power,std::uint32_t bytes){
    if(bytes!=sizeof(*power))return 0;
    *power={};power->generation=1;power->suspendSerial=3;
    power->publicationRevision=revision.load();power->flags=kKnown|kHardwareAllowed;
    return 1;
}
struct Pair {
    MemoryHandle owner{nullptr},worker{nullptr};
    static inline unsigned next=0;
    bool ready=false;
    Pair(){
        const auto name=L"\\\\.\\pipe\\YMCC.Test.NetworkLogon."+std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(++next);
        owner.value=CreateNamedPipeW(name.c_str(),PIPE_ACCESS_DUPLEX|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
            PIPE_TYPE_MESSAGE|PIPE_READMODE_MESSAGE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,512,512,0,nullptr);
        if(owner.value==INVALID_HANDLE_VALUE){owner.value=nullptr;return;}
        worker.value=CreateFileW(name.c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED|SECURITY_SQOS_PRESENT|SECURITY_IDENTIFICATION,nullptr);
        if(worker.value==INVALID_HANDLE_VALUE){worker.value=nullptr;return;}
        MemoryHandle event(CreateEventW(nullptr,TRUE,FALSE,nullptr));
        if(!event.value)return;
        OVERLAPPED op{};op.hEvent=event.value;
        if(!ConnectNamedPipe(owner.value,&op)&&GetLastError()!=ERROR_PIPE_CONNECTED){
            CancelIoEx(owner.value,&op);DWORD n=0;(void)GetOverlappedResult(owner.value,&op,&n,TRUE);return;
        }
        DWORD mode=PIPE_READMODE_MESSAGE;
        ready=SetNamedPipeHandleState(worker.value,&mode,nullptr,nullptr)!=FALSE;
    }
};
int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 2;
    unsigned checks=0,failed=0,skipped=0;
    auto check=[&](bool truth,const char* label){++checks;failed+=!truth;std::printf("%s %s\n",truth?"PASS":"FAIL",label);};
    HMODULE module=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_AS_DATAFILE|LOAD_LIBRARY_AS_IMAGE_RESOURCE);
    if(!module)return 3;
    const auto res=FindResourceW(module,MAKEINTRESOURCEW(1),MAKEINTRESOURCEW(24));
    const auto bytes=res?SizeofResource(module,res):0;
    const auto loaded=res?LoadResource(module,res):nullptr;
    const auto data=loaded?LockResource(loaded):nullptr;
    std::string manifest(data?static_cast<const char*>(data):"",data?bytes:0);
    FreeLibrary(module);
    check(manifest.find("level='asInvoker'")!=std::string::npos||manifest.find("level=\"asInvoker\"")!=std::string::npos,
        "worker embeds asInvoker manifest, not the elevated app manifest");
    check((manifest.find("uiAccess='false'")!=std::string::npos||manifest.find("uiAccess=\"false\"")!=std::string::npos)&&
          manifest.find("requireAdministrator")==std::string::npos&&manifest.find("highestAvailable")==std::string::npos,
        "worker manifest does not elevate the scheduled token");
    check(networklogon::cliCommand(0)==L"\"C:\\SOFT\\steamcommunity\\steamcommunity_302.cli.exe\" --start-service"&&
          networklogon::cliCommand(1)==L"\"C:\\SOFT\\steamcommunity\\steamcommunity_302.cli.exe\"","slot-bound final argv and no shell");
    check(wire::actionCode(Action::NetworkV15)!=wire::actionCode(Action::NetworkLegacy)&&
          workerEndpointName(1,Action::NetworkV15)!=workerEndpointName(1,Action::DesktopMode),"different authenticated pipe actions");
    check(!openWorkerGrantCancellation(L"Global\\YeManCC.SystemLogon.Cancel.v1.0123456789abcdef0123456789abcdef",Action::NetworkV15),
        "network action cannot open a SYSTEM cancellation namespace");
    MemoryHandle stop(CreateEventW(nullptr,TRUE,FALSE,nullptr));
    MemoryHandle event(CreateEventW(nullptr,TRUE,FALSE,nullptr));
    if(!stop.value||!event.value)return 4;
    {
        const rtsslogon::Clock submitted{20000,200000000};
        const networklogon::DemandKey empty{}, keyed{1};
        using networklogon::coldReceiptName;
        check(!coldReceiptName(0,keyed)&&!coldReceiptName(1,keyed)&&!coldReceiptName(2,empty),
              "wake and invalid slots cannot publish a login observation");
        check(std::wstring_view(coldReceiptName(0,empty))==LR"(Local\YeManCC.NetworkLogon.Boot.v1.V15)"&&
              std::wstring_view(coldReceiptName(1,empty))==LR"(Local\YeManCC.NetworkLogon.Boot.v1.Legacy)",
              "two session-local cold slots match the BAT reader");
        unsigned attempts=0,waits=0;
        DWORD error=ERROR_FILE_NOT_FOUND;
        bool becameAvailable=false,previouslySignalled=false,poorClock=false,noClockAdvance=false;
        auto now=submitted;
        const auto open=[&]() noexcept -> HANDLE {
            ++attempts;
            if(becameAvailable)return stop.value;
            SetLastError(error);return INVALID_HANDLE_VALUE;
        };
        const auto wait=[&](DWORD delay) noexcept -> DWORD {
            ++waits;
            if(previouslySignalled)return WAIT_OBJECT_0;
            if(poorClock){now.tickMs+=500;becameAvailable=true;return WAIT_TIMEOUT;}
            if(!noClockAdvance){now.tickMs+=delay;now.awake100ns+=delay*10000ull;becameAvailable=true;}
            return WAIT_TIMEOUT;
        };
        const auto sample=[&]() noexcept {return now;};
        auto reset=[&] {attempts=waits=0;error=ERROR_FILE_NOT_FOUND;becameAvailable=previouslySignalled=poorClock=noClockAdvance=false;now=submitted;};
        const auto connect=[&](Action action=Action::NetworkV15,const networklogon::DemandKey& key={}){
            return openWorkerPipeForInvocation(action,key,submitted,open,wait,sample);
        };
        check(connect()==stop.value&&attempts==2&&waits==1,"cold Worker can find the same Native listener after one absent open");
        reset();error=ERROR_PIPE_BUSY;
        check(connect(Action::NetworkLegacy)==stop.value&&attempts==2&&waits==1,"busy listener has the same bounded cold behavior for legacy slot");
        reset();error=ERROR_ACCESS_DENIED;
        check(connect()==INVALID_HANDLE_VALUE&&attempts==1&&waits==0,"access denied never retries or substitutes a peer");
        reset();poorClock=true;
        check(connect()==INVALID_HANDLE_VALUE&&attempts==1&&waits==1,"discontinuous original clock cannot open listener after wake");
        reset();previouslySignalled=true;
        check(connect()==INVALID_HANDLE_VALUE&&attempts==1&&waits==1,"stop during wait prevents the next open");
        reset();now.tickMs+=3000;now.awake100ns+=30000000;becameAvailable=true;
        check(connect()==INVALID_HANDLE_VALUE&&attempts==0&&waits==0,"an already expired original never opens a fresh owner");
        reset();now.tickMs+=2990;now.awake100ns+=29900000;
        check(connect()==INVALID_HANDLE_VALUE&&attempts==1&&waits==1&&now.tickMs==23000,"last wait cannot extend the original Begin deadline");
        reset();noClockAdvance=true;
        const auto absent=connect();
        check(absent==INVALID_HANDLE_VALUE&&attempts>=2&&attempts<=12&&waits+1==attempts,"permanently absent owner terminates even if the observed clock stalls");
        reset();check(connect(Action::NetworkV15,keyed)==INVALID_HANDLE_VALUE&&attempts==1&&waits==0,"keyed demand never waits for a new endpoint");
        reset();check(connect(Action::DesktopMode,empty)==INVALID_HANDLE_VALUE&&attempts==1&&waits==0,"SYSTEM worker keeps its original single open");
    }
    {
        using Receipt=networklogon::ColdLogonReceipt;
        const auto name=L"Local\\YMCC.Test.ColdBoot."+std::to_wstring(GetCurrentProcessId());
        for(bool success:{false,true}){
            MemoryHandle reader(nullptr);
            {
                Receipt writer(name.c_str());
                reader.value=OpenFileMappingW(FILE_MAP_READ,FALSE,name.c_str());
                if(!reader.value||!writer.record)return 8;
                Receipt collision(name.c_str());
                collision.finish(true,0);
                check(!collision.record&&writer.record->state==1&&writer.record->startedMs&&writer.record->awake100ns,
                      "pending login is not overwritten by another publisher");
                writer.finish(success,ERROR_ACCESS_DENIED);
            }
            const auto view=static_cast<const Receipt::Record*>(MapViewOfFile(reader.value,FILE_MAP_READ,0,0,sizeof(Receipt::Record)));
            check(view&&view->state==(success?2:3)&&view->error==(success?ERROR_SUCCESS:ERROR_ACCESS_DENIED),
                  "read-only observer retains actual submission outcome across fast worker exit");
            if(view)UnmapViewOfFile(view);
        }
        MemoryHandle retired(OpenFileMappingW(FILE_MAP_READ,FALSE,name.c_str()));
        check(!retired.value,"no durable launch authority or stale receipt after both sides retire");
    }
    {
        // Unique test pipe only; no product endpoint, Scheduler, or CLI.
        const auto name=L"\\\\.\\pipe\\YMCC.Test.ColdListener."+std::to_wstring(GetCurrentProcessId());
        MemoryHandle listener(nullptr);
        unsigned opens=0,waits=0;
        const auto submitted=rtsslogon::sample();
        const HANDLE connected=openWorkerPipeForInvocation(Action::NetworkV15,{},submitted,[&]() noexcept {
            ++opens;
            return CreateFileW(name.c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_FLAG_OVERLAPPED,nullptr);
        },[&](DWORD) noexcept -> DWORD {
            ++waits;
            listener.value=CreateNamedPipeW(name.c_str(),PIPE_ACCESS_DUPLEX|FILE_FLAG_FIRST_PIPE_INSTANCE,
                PIPE_TYPE_MESSAGE|PIPE_READMODE_MESSAGE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,512,512,0,nullptr);
            if(listener.value==INVALID_HANDLE_VALUE){listener.value=nullptr;return WAIT_FAILED;}
            return WAIT_TIMEOUT;
        },[]() noexcept {return rtsslogon::sample();});
        check(connected!=INVALID_HANDLE_VALUE&&listener.value&&opens==2&&waits==1,"actual missing pipe can be opened after its listener appears within the original window");
        if(connected!=INVALID_HANDLE_VALUE)CloseHandle(connected);
    }
    {
        SharedPowerV1 initial;
        initial.generation=1;initial.flags=kKnown|kHardwareAllowed;
        check(networklogon::earlyListenerEligible(true,true,true,initial),"early network listener needs ready shared snapshot and all ingress paths");
        check(!networklogon::earlyListenerEligible(false,true,true,initial)&&
              !networklogon::earlyListenerEligible(true,false,true,initial)&&
              !networklogon::earlyListenerEligible(true,true,false,initial),"incomplete ingress must not move the listener before ordinary startup");
        auto changed=initial;changed.flags|=kNotificationPending;
        check(!networklogon::earlyListenerEligible(true,true,true,changed),"pending suspend cannot move the listener ahead of ordinary startup");
        changed=initial;changed.phase=3;
        check(!networklogon::earlyListenerEligible(true,true,true,changed),"Resuming is not cold start readiness");
        changed=initial;changed.suspendSerial=1;
        check(!networklogon::earlyListenerEligible(true,true,true,changed),"successor Ready after suspend is not the early listener boundary");
        changed=initial;changed.observedNotificationSequence=1;
        check(!networklogon::earlyListenerEligible(true,true,true,changed),"non-pristine receipt order cannot use the early startup slot");
        check(!networklogon::earlyListenerEligible(true,true,true,SharedPowerV1{}),"unknown readback is not the early startup slot");
    }
    unsigned calls=0,confirmations=0;
    const auto submit=[&]{++calls;return true;};
    const auto clock=rtsslogon::sample();
    BorrowedWorkerAction grant(Action::NetworkV15,event.value,GetCurrentProcess(),clock.tickMs+3000,clock);
    check(!grant.applyNetwork(Action::NetworkLegacy,[&]{++confirmations;return true;},submit)&&calls==0&&confirmations==0,
          "claimed V15 cannot use the legacy final action");
    check(grant.applyNetwork(Action::NetworkV15,[&]{++confirmations;return true;},submit)&&calls==1&&confirmations==1,
          "current original permit crosses final submit exactly once");
    check(!grant.applyNetwork(Action::NetworkV15,[&]{++confirmations;return true;},submit)&&calls==1&&confirmations==1,
          "spent permit cannot execute again");
    BorrowedWorkerAction cancelled(Action::NetworkLegacy,event.value,GetCurrentProcess(),clock.tickMs+3000,clock);
    check(!cancelled.applyNetwork(Action::NetworkLegacy,[&]{SetEvent(event.value);return true;},submit)&&calls==1,
          "local cancellation after Native reply but before final submit denies launch");
    BorrowedWorkerAction stale(Action::NetworkLegacy,event.value,GetCurrentProcess(),clock.tickMs+3000,clock);
    check(!stale.applyNetwork(Action::NetworkLegacy,[]{return true;},submit)&&calls==1,"registered cancellation cannot borrow a later Ready");
    SharedPowerV1 captured;
    if(!capturePower(&readPower,captured))return 5;
    // These cases stop before exportCancellation, so real loopback transport
    // exercises the denial without requiring an elevated watcher or CLI.
    for(unsigned scenario=0;scenario<3;++scenario){
        Pair pipe;if(!pipe.ready)return 7;
        WorkerInvocations invocations;RevocationMirrors mirrors;
        const auto submitted=rtsslogon::sample();
        const auto verify=[](HANDLE h,const remote::ProcessIdentityV1& id) noexcept {
            return id.pid==GetCurrentProcessId()&&GetProcessId(h)==id.pid;
        };
        networklogon::DemandHandoffs offers;
        auto original=mirrors.observe(&readPower,captured);
        const auto issuedAt=scenario==1?submitted.tickMs+1:submitted.tickMs-2;
        const auto ticket=scenario==0?networklogon::DemandKey{1}:
            offers.issue(0,&readPower,mirrors,captured,original,{issuedAt,submitted.awake100ns});
        if(!networklogon::keyed(ticket))return 8;
        if(scenario==1)while(GetTickCount64()<=submitted.tickMs+1)Sleep(1);
        unsigned takes=0,checksOfAction=0,workerRuns=0;
        bool served=true;
        std::thread owner([&]{served=serveWorkerInvocation(pipe.owner.value,stop.value,Action::NetworkV15,invocations,&readPower,mirrors,
            submitted.tickMs-3,[&]() noexcept{return scenario==2?submitted.tickMs-1:0;},verify,[&](Action){++checksOfAction;return true;},
            [&](Action selected,const networklogon::DemandKey& key){
                ++takes;
                auto demand=offers.take(networklogon::actionSlot(selected),key,&readPower,rtsslogon::sample());
                if(scenario==2){
                    const wire::Request begin{wire::version,wire::Command::Begin,wire::actionCode(Action::NetworkV15),0,submitted};
                    const auto now=rtsslogon::sample();
                    check(demand&&workerSubmissionCurrent(begin,GetCurrentProcessId(),submitted.tickMs-3,0,now,demand.get())&&
                          !workerSubmissionCurrent(begin,GetCurrentProcessId(),submitted.tickMs-3,submitted.tickMs-1,now,demand.get())&&
                          !workerSubmissionCurrent(begin,GetCurrentProcessId(),submitted.tickMs-3,issuedAt,now,demand.get()),
                          "original ticket must be strictly newer than the Native boundary even with fresh worker clocks");
                }
                return demand;
            });DisconnectNamedPipe(pipe.owner.value);});
        const auto finished=useWorkerInvocation(pipe.worker.value,stop.value,Action::NetworkV15,submitted,verify,
            [&](BorrowedWorkerAction&,auto&&){++workerRuns;},ticket);
        owner.join();
        check(!finished&&!served&&takes==1&&checksOfAction==0&&workerRuns==0,scenario==0?
            "unknown network key rejected on pipe without fallback to keyless login":
            scenario==1?"authenticated worker submitted before the ticket was issued cannot take a fresh grant":
            "worker born into the new Ready cannot redeem a ticket issued before the Native boundary");
    }
    using networklogon::keylessWorkerInColdStart;
    check(!keylessWorkerInColdStart(99,100,400,0,false,false)&&
          !keylessWorkerInColdStart(100,100,400,0,false,false),"login process must be younger than this Native owner");
    check(!keylessWorkerInColdStart(201,100,400,210,false,false),"qualified kernel entry retires preexisting workers");
    check(!keylessWorkerInColdStart(201,100,400,0,true,false),"actual classic suspend can retire a worker without 506");
    check(!keylessWorkerInColdStart(210,100,400,200,true,true),"worker born no later than resume receipt cannot borrow Ready");
    check(!keylessWorkerInColdStart(220,100,400,0,false,true)&&
          !keylessWorkerInColdStart(220,100,400,0,true,false)&&
          !keylessWorkerInColdStart(401,100,400,0,false,false),"receipts need no valid FILETIME to retire cold eligibility; future birth fails");
    check(keylessWorkerInColdStart(120,100,400,0,false,false),"clean startup control remains eligible");
    remote::ProcessIdentityV1 self;
    MemoryHandle selfProcess(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,GetCurrentProcessId()));
    check(!keylessWorkerInColdStart(220,100,400,0,true,true),
          "the delayed Scheduler start after Ready cannot become a new cold login");
    check(!keylessWorkerInColdStart(220,100,400,210,false,false),
          "a post-506 process with no PBT receipt cannot become a new cold login");
    check(!keylessWorkerInColdStart(220,100,400,0,false,true),
          "a wake-only receipt still retires this Native cold episode");
    check(keylessWorkerInColdStart(120,100,400,99,false,false),
          "an archived kernel entry older than this Native is not this episode's receipt");
    if(!remote::processIdentity(selfProcess.value,self)||self.birth100ns<3)return 9;
    {
        Dispatch dispatch;
        const auto current=[&](std::uint64_t entry=0){
            return keylessWorkerInColdStart(220,100,400,entry,!!dispatch.latestActualSuspend(),!!dispatch.latestResumeBoundary());
        };
        dispatch.complete(dispatch.window(PBT_APMQUERYSUSPEND,101));
        dispatch.complete(dispatch.window(PBT_APMQUERYSUSPENDFAILED,102));
        check(current(),"actual dispatch query and cancellation do not retire cold login");
        check(!dispatch.window(PBT_POWERSETTINGCHANGE,103)&&current(),"power setting/display-only delivery is not a sleep receipt");
        const auto drop=[](const Dispatch::Receipt&){return false;};
        check(!dispatch.callback(PBT_APMSUSPEND,104,drop)&&!current(),"lost suspend post still retires login at ingress without a FILETIME");
        (void)dispatch.callback(PBT_APMRESUMESUSPEND,105,drop);
        check(!current(),"following wake receipt never restores keyless login eligibility");
    }
    for(const auto action:{Action::NetworkV15,Action::NetworkLegacy}) {
        Pair pipe;if(!pipe.ready)return 10;
        WorkerInvocations invocations;RevocationMirrors mirrors;
        const auto submitted=rtsslogon::sample();
        const auto now=rtsslogon::sample();
        check(workerSubmissionCurrent({wire::version,wire::Command::Begin,wire::actionCode(action),0,submitted},
             GetCurrentProcessId(),submitted.tickMs-1,submitted.tickMs-1,now),"fresh post-resume submission clocks would pass the previous tick gate");
        const auto verify=[](HANDLE h,const remote::ProcessIdentityV1& id) noexcept {
            return id.pid==GetCurrentProcessId()&&GetProcessId(h)==id.pid;
        };
        unsigned readsOfBirth=0,checksOfAction=0,workerRuns=0;
        std::uint64_t observedBirth=0;
        bool served=true;
        std::thread owner([&]{served=serveWorkerInvocation(pipe.owner.value,stop.value,action,invocations,&readPower,mirrors,
            submitted.tickMs-1,[&]() noexcept{return submitted.tickMs-1;},verify,[&](Action){++checksOfAction;return true;},
            NoDemandHandoff{},[&](std::uint64_t heldBirth) noexcept {
                ++readsOfBirth;observedBirth=heldBirth;
                return keylessWorkerInColdStart(heldBirth,self.birth100ns-2,self.birth100ns+1,0,false,true);
            });DisconnectNamedPipe(pipe.owner.value);});
        const auto finished=useWorkerInvocation(pipe.worker.value,stop.value,action,submitted,verify,
            [&](BorrowedWorkerAction&,auto&&){++workerRuns;});
        owner.join();
        check(!finished&&!served&&readsOfBirth==1&&observedBirth==self.birth100ns&&checksOfAction==0&&workerRuns==0,
            "real held worker identity vetoes keyless login before creating a grant despite fresh clocks");
    }
    RevocationMirrors admissionProbe;
    const auto valid=WorkerGrant::offerAuthenticated(Action::NetworkV15,GetCurrentProcess(),&readPower,admissionProbe,captured,GetTickCount64());
    if(!valid){
        MemoryHandle token(nullptr);DWORD bytesRead=0;TOKEN_ELEVATION elevation{};
        if(!OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.value)||
           !GetTokenInformation(token.value,TokenElevation,&elevation,sizeof elevation,&bytesRead)||elevation.TokenIsElevated)return 6;
        ++skipped;std::puts("SKIP elevated watcher required for positive grant event on this host");
    }else{
        for(unsigned i=0;i!=4;++i){
            Pair pipe;if(!pipe.ready)return 7;
            WorkerInvocations invocations;RevocationMirrors mirrors;
            const auto submitted=rtsslogon::sample();
            const auto action=i%2?Action::NetworkLegacy:Action::NetworkV15;
            const auto verify=[](HANDLE h,const remote::ProcessIdentityV1& id) noexcept {
                return id.pid==GetCurrentProcessId()&&GetProcessId(h)==id.pid;
            };
            auto checked=0u,launched=0u;
            bool served=false;
            std::thread owner([&]{served=serveWorkerInvocation(pipe.owner.value,stop.value,action,invocations,&readPower,mirrors,
                submitted.tickMs-1,[]() noexcept{return 0ull;},verify,[&](Action selected){
                    if(selected!=action)return false;
                    ++checked;
                    if(i==2)mirrors.revoke();
                    if(i==3)revision.fetch_add(1);
                    return i!=1;
                },NoDemandHandoff{},[](std::uint64_t) noexcept{return true;});DisconnectNamedPipe(pipe.owner.value);});
            const auto finished=useWorkerInvocation(pipe.worker.value,stop.value,action,submitted,verify,
                [&](BorrowedWorkerAction& permit,auto&& confirm){(void)permit.applyNetwork(action,confirm,[&]{++launched;return true;});});
            owner.join();
            check(finished&&served&&checked==1&&launched==(i==0?1u:0u),i==0?"pipe grant and final action":i==1?
                "disabled slot fails final confirmation":i==2?"revocation during Native slot read":"changed publication during slot read");
        }
    }
    std::printf("network logon worker: %u checks, %u failures, %u skipped\n",checks,failed,skipped);
    return failed?1:0;
}
