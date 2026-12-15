#pragma once
#include <array>
#include <mutex>
#include <type_traits>
#include <thread>
#include "system_logon_worker_grant.h"
#include "rtss_logon_request.h"
#include "network_acceleration_wake_handoff.h"

namespace ymcc::systemlogon {
// One established local message pipe per login invocation. Bootstrap selects
// an installed Native owner and authenticates both kernel-derived peers.
namespace wire {
enum class Command : std::uint32_t { Begin=1, Claim, Confirm, Finish };
inline constexpr std::uint32_t version=2;
struct Request {
    std::uint32_t version=wire::version;
    Command command=Command::Begin;
    std::uint32_t action=0;
    std::uint32_t reserved=0;
    ymcc::rtsslogon::Clock submitted{};
};
// Only interactive network endpoints use this larger first message. The
// existing desktop/memory handshake and all later messages keep their ABI.
struct NetworkBegin {Request request; networklogon::DemandKey demand;};
static_assert(sizeof(NetworkBegin)==48&&std::is_trivially_copyable_v<NetworkBegin>);
struct Reply {
    std::uint32_t version=wire::version;
    Command command=Command::Begin;
    std::uint32_t accepted=0;
    wchar_t cancellation[80]{};
};
struct NetworkBeginReply {ULONGLONG deadline;Reply reply;};
static_assert(sizeof(NetworkBeginReply)==184&&std::is_trivially_copyable_v<NetworkBeginReply>);
static_assert(sizeof(Request)==32&&sizeof(Reply)==172);
static_assert(std::is_trivially_copyable_v<Request>&&std::is_trivially_copyable_v<Reply>);
inline std::uint32_t actionCode(Action action) noexcept {
    switch(action){
        case Action::DesktopMode:return 1;
        case Action::MemoryCleanup:return 2;
        case Action::NetworkV15:return 3;
        case Action::NetworkLegacy:return 4;
    }
    return 0;
}
inline bool usesAction(const Request& request,Action action) noexcept {
    return request.version==version&&request.reserved==0&&actionCode(action)!=0&&
        request.action==actionCode(action)&&(request.command==Command::Begin||
        (!request.submitted.tickMs&&!request.submitted.awake100ns));
}
}

inline constexpr ULONGLONG workerBeginBudgetMs=3000;

// Both ticks come from the unique Native owner. Include its startup tick so
// a worker already waiting when Native starts cannot claim in the new instance.
inline bool workerSubmissionCurrent(const wire::Request& request, DWORD workerPid,
        ULONGLONG ownerStarted, ULONGLONG powerBoundary, ymcc::rtsslogon::Clock now,
        const ymcc::networklogon::DemandOriginal* demand=nullptr) noexcept {
    if (!ownerStarted || request.submitted.tickMs > now.tickMs ||
        now.tickMs - request.submitted.tickMs >= workerBeginBudgetMs) return false;
    const auto cutoff=(std::max)(ownerStarted,powerBoundary);
    // A worker may start after Ready while redeeming a ticket issued before it.
    if (demand && (demand->started.tickMs<=cutoff || demand->started.tickMs>request.submitted.tickMs)) return false;
    return ymcc::rtsslogon::current({request.submitted, workerPid}, now, cutoff);
}
// Reserve a held worker process once, including attempts denied by power.
// Slots are returned only after kernel-observed termination of their occupant.
class WorkerInvocations final {
    using Identity=ymcc::sleeppower::remote::ProcessIdentityV1;
    struct Entry { Identity identity;detail::MemoryHandle process{nullptr}; };
    std::array<Entry,32> entries_{};
    std::mutex mutex_;
public:
    bool take(HANDLE authenticatedWorker) noexcept {
        using namespace ymcc::sleeppower::remote;
        Identity identity;
        if(!processIdentity(authenticatedWorker,identity))return false;
        std::lock_guard lock(mutex_);
        Entry* empty=nullptr;
        for(auto& entry:entries_){
            if(entry.process.value&&WaitForSingleObject(entry.process.value,0)==WAIT_OBJECT_0){
                CloseHandle(entry.process.value);
                entry.process.value=nullptr;
            }
            if(!entry.process.value){if(!empty)empty=&entry;continue;}
            if(sameProcess(entry.identity,identity))return false;
        }
        if(!empty||!DuplicateHandle(GetCurrentProcess(),authenticatedWorker,GetCurrentProcess(),
            &empty->process.value,PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,0))return false;
        empty->identity=identity;
        return true;
    }
};

class LogonPipeExchange final {
    HANDLE const pipe_,peer_,stop_;
    bool stillLive(ULONGLONG deadline) const noexcept {
        return GetTickCount64()<deadline&&WaitForSingleObject(stop_,0)==WAIT_TIMEOUT&&
               WaitForSingleObject(peer_,0)==WAIT_TIMEOUT;
    }
public:
    LogonPipeExchange(HANDLE pipe,HANDLE authenticatedPeer,HANDLE stop) noexcept
        :pipe_(pipe),peer_(authenticatedPeer),stop_(stop){}
    template<class Message>
    bool transfer(bool writing,Message& data,ULONGLONG deadline) const noexcept {
        static_assert(std::is_trivially_copyable_v<Message>);
        if(!peer_||!stop_||WaitForSingleObject(stop_,0)!=WAIT_TIMEOUT||
           WaitForSingleObject(peer_,0)!=WAIT_TIMEOUT||GetTickCount64()>=deadline)return false;
        detail::MemoryHandle event(CreateEventW(nullptr,TRUE,FALSE,nullptr));
        if(!event.value)return false;
        OVERLAPPED op{};
        op.hEvent=event.value;
        DWORD bytes=0;
        const auto started=writing?WriteFile(pipe_,&data,sizeof data,&bytes,&op):
            ReadFile(pipe_,&data,sizeof data,&bytes,&op);
        if(started)return bytes==sizeof data&&stillLive(deadline);
        if(GetLastError()!=ERROR_IO_PENDING)return false;
        HANDLE waitFor[]={stop_,peer_,event.value};
        const auto now=GetTickCount64();
        const auto remaining=now<deadline?(std::min)(deadline-now,static_cast<ULONGLONG>(MAXDWORD-1)):0;
        if(WaitForMultipleObjects(3,waitFor,FALSE,static_cast<DWORD>(remaining))==WAIT_OBJECT_0+2)
            return GetOverlappedResult(pipe_,&op,&bytes,FALSE)&&bytes==sizeof data&&stillLive(deadline);
        CancelIoEx(pipe_,&op);
        // OVERLAPPED, event and data must outlive the actual I/O.
        GetOverlappedResult(pipe_,&op,&bytes,TRUE);
        return false;
    }
};

// Verifiers inspect the held process token and the protected install binding.
// The pipe handle must come from an overlapped local message-mode listener or
// a message-mode client opened with SECURITY_SQOS_PRESENT|SECURITY_IDENTIFICATION.
template<class Verify>
HANDLE holdVerifiedPipePeer(HANDLE pipe,bool server,Verify&& verify) noexcept {
    using namespace ymcc::sleeppower::remote;
    DWORD flags=0;
    if(!GetNamedPipeInfo(pipe,&flags,nullptr,nullptr,nullptr)||!(flags&PIPE_TYPE_MESSAGE)||
       ((flags&PIPE_SERVER_END)!=0)!=server)return nullptr;
    auto query=[&](ULONG& pid){return server?GetNamedPipeClientProcessId(pipe,&pid):GetNamedPipeServerProcessId(pipe,&pid);};
    ULONG pid=0;
    if(!query(pid)||!pid)return nullptr;
    detail::MemoryHandle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid));
    ProcessIdentityV1 initial,confirmed;
    ULONG again=0;
    if(!processIdentity(process.value,initial)||initial.pid!=pid)return nullptr;
    try{if(!verify(process.value,initial))return nullptr;}catch(...){return nullptr;}
    if(!query(again)||again!=pid||!processIdentity(process.value,confirmed)||!sameProcess(initial,confirmed))return nullptr;
    HANDLE owned=nullptr;
    return DuplicateHandle(GetCurrentProcess(),process.value,GetCurrentProcess(),&owned,
        PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,0)?owned:nullptr;
}

// Check the held process's primary token. Pipe DACL admission alone does
// not establish the session or identity of the process that will run the task.
inline bool isSessionZeroSystemWorker(HANDLE process) noexcept {
    DWORD session = MAXDWORD;
    const DWORD pid = GetProcessId(process);
    if (!pid || !ProcessIdToSessionId(pid, &session) || session != 0) return false;

    detail::MemoryHandle token(nullptr);
    if (!OpenProcessToken(process, TOKEN_QUERY, &token.value)) return false;
    DWORD tokenSession = MAXDWORD;
    DWORD bytes = 0;
    if (!GetTokenInformation(token.value, TokenSessionId, &tokenSession, sizeof tokenSession, &bytes) ||
        tokenSession != session) return false;

    alignas(TOKEN_USER) unsigned char user[sizeof(TOKEN_USER) + SECURITY_MAX_SID_SIZE]{};
    if (!GetTokenInformation(token.value, TokenUser, user, sizeof user, &bytes) || bytes < sizeof(TOKEN_USER))
        return false;
    return IsWellKnownSid(reinterpret_cast<const TOKEN_USER*>(user)->User.Sid, WinLocalSystemSid) != FALSE;
}

// Native calls this when accepting a connected pipe. It holds this grant until
// Finish or transport termination. Neither wire command offers a new grant.
struct NoAdditionalActionCheck {bool operator()(Action action) const noexcept {return !isNetworkAction(action);}};
struct NoDemandHandoff {
    std::shared_ptr<const networklogon::DemandOriginal> operator()(Action,const networklogon::DemandKey&) const noexcept {return {};}
};
struct NoNetworkLoginBirth {bool operator()(std::uint64_t) const noexcept{return false;}};
template<class VerifyWorker,class ReadPowerBoundary,class CheckAction=NoAdditionalActionCheck,class TakeDemand=NoDemandHandoff,
    class CheckLoginBirth=NoNetworkLoginBirth>
bool serveWorkerInvocation(HANDLE pipe,HANDLE stop,Action action,WorkerInvocations& invocations,
    ymcc::sleeppower::Reader reader,ymcc::sleeppower::RevocationMirrors& mirrors,
    ULONGLONG ownerStarted,ReadPowerBoundary&& readPowerBoundary,VerifyWorker&& verifyWorker,
    CheckAction&& checkAction={},TakeDemand&& takeDemand={},CheckLoginBirth&& checkLoginBirth={}) noexcept {
    using namespace wire;
    if constexpr(std::is_same_v<std::remove_cvref_t<CheckAction>,NoAdditionalActionCheck>)
        if(isNetworkAction(action))return false;
    const auto ingress=GetTickCount64();
    ymcc::sleeppower::SharedPowerV1 original;
    const auto ready=ymcc::sleeppower::capturePower(reader,original);
    detail::MemoryHandle peer(holdVerifiedPipePeer(pipe,true,std::forward<VerifyWorker>(verifyWorker)));
    if(!peer.value||!invocations.take(peer.value)||!ready)return false;
    const auto ingressDeadline=ingress+workerBeginBudgetMs;
    LogonPipeExchange io(pipe,peer.value,stop);
    Request request;
    networklogon::DemandKey key{};
    if(isNetworkAction(action)){
        NetworkBegin begin{};
        if(!io.transfer(false,begin,ingressDeadline))return false;
        request=begin.request;key=begin.demand;
    }else if(!io.transfer(false,request,ingressDeadline))return false;
    if(request.command!=Command::Begin||!usesAction(request,action))return false;
    std::shared_ptr<const networklogon::DemandOriginal> demand;
    if(networklogon::keyed(key)){
        try {demand=takeDemand(action,key);}catch(...){return false;}
        if(!demand||!demand->current(reader,ymcc::rtsslogon::sample()))return false;
        original=demand->power; // Never substitute a fresh ingress snapshot.
    }
    static_assert(noexcept(readPowerBoundary()));
    const auto submission=request;
    const auto workerPid=GetProcessId(peer.value);
    ymcc::sleeppower::remote::ProcessIdentityV1 worker;
    if(isNetworkAction(action)&&!demand&&!ymcc::sleeppower::remote::processIdentity(peer.value,worker))return false;
    static_assert(noexcept(checkLoginBirth(worker.birth100ns)));
    const auto submissionCurrent=[&]() noexcept {
        const auto now=ymcc::rtsslogon::sample();
        // Fresh clocks alone do not prove a keyless worker still belongs to
        // cold logon. The owner checks the held birth and the cold episode;
        // a keyed worker instead redeems its originating Native demand.
        if(isNetworkAction(action)&&!demand&&!checkLoginBirth(worker.birth100ns))return false;
        return (!demand||demand->current(reader,now))&&workerSubmissionCurrent(submission,workerPid,ownerStarted,
            (std::max)(readPowerBoundary(),mirrors.lastRevocationTick()),now,demand.get());
    };
    if(!submissionCurrent())return false;
    auto grant=WorkerGrant::offerAuthenticated(action,peer.value,reader,mirrors,original,request.submitted.tickMs);
    if(!grant||!submissionCurrent())return false;
    const auto originalLink=demand?grant->bindNetworkOriginal(demand->registration):nullptr;
    if(demand&&(!originalLink||!submissionCurrent()))return false;
    const auto deadline=demand?(std::min)(grant->deadlineTick(),demand->expires):grant->deadlineTick();
    Reply reply;
    reply.accepted=1;
    const auto& name=grant->cancellationName();
    if(name.size()>=std::size(reply.cancellation))return false;
    std::copy(name.begin(),name.end(),reply.cancellation);
    NetworkBeginReply networkReply{deadline,reply};
    const bool sent=isNetworkAction(action)?io.transfer(true,networkReply,deadline):io.transfer(true,reply,deadline);
    if(!sent||!io.transfer(false,request,deadline)||
       request.command!=Command::Claim||!usesAction(request,action)||!submissionCurrent()||!grant->claim(peer.value,action))return false;
    reply=Reply{};
    reply.command=Command::Claim;
    reply.accepted=1;
    if(!io.transfer(true,reply,deadline))return false;
    // The only fixed actions make at most three confirmations. The extra
    // time is for returning the already-started memory action's result.
    const auto actionDeadline=deadline+6500;
    for(unsigned confirms=0;confirms<=3;++confirms){
        if(!io.transfer(false,request,actionDeadline)||!usesAction(request,action))return false;
        if(request.command==Command::Finish)return true;
        if(confirms==3||request.command!=Command::Confirm)return false;
        reply=Reply{};
        reply.command=Command::Confirm;
        // The network slot definition and process facts may require reads. The
        // original grant still has to be live when those reads finish.
        bool accepted=false;
        if(submissionCurrent()&&grant->current(peer.value,action))try{
            const bool actionCurrent=[&]{
                if constexpr(std::is_invocable_r_v<bool,CheckAction&,Action,bool>)return checkAction(action,!!demand);
                else return checkAction(action);
            }();
            accepted=actionCurrent&&submissionCurrent()&&grant->current(peer.value,action);
        }catch(...){}
        reply.accepted=accepted?1u:0u;
        if(!reply.accepted)grant->retire();
        if(!io.transfer(true,reply,actionDeadline))return false;
    }
    return false;
}

// The worker calls this once and returns the action receipt directly from run.
template<class VerifyOwner,class Run>
bool useWorkerInvocation(HANDLE pipe,HANDLE stop,Action action,ymcc::rtsslogon::Clock submitted,
    VerifyOwner&& verifyOwner,Run&& run,const networklogon::DemandKey& demand={}) noexcept {
    using namespace wire;
    const auto now=GetTickCount64();
    if(!submitted.tickMs||submitted.tickMs>now||now-submitted.tickMs>=workerBeginBudgetMs)return false;
    auto deadline=submitted.tickMs+workerBeginBudgetMs;
    detail::MemoryHandle peer(holdVerifiedPipePeer(pipe,false,std::forward<VerifyOwner>(verifyOwner)));
    if(!peer.value||!actionCode(action)||(!isNetworkAction(action)&&networklogon::keyed(demand)))return false;
    LogonPipeExchange io(pipe,peer.value,stop);
    auto roundTrip=[&](Command cmd,Reply& reply){
        Request request;
        request.command=cmd;
        request.action=actionCode(action);
        if(cmd==Command::Begin)request.submitted=submitted;
        if(cmd==Command::Begin&&isNetworkAction(action)){
            NetworkBegin begin{request,demand};NetworkBeginReply bound{};
            if(!io.transfer(true,begin,deadline)||!io.transfer(false,bound,deadline)||
               bound.deadline>deadline||bound.deadline<=GetTickCount64())return false;
            deadline=bound.deadline;reply=bound.reply;
        }else if(!io.transfer(true,request,deadline)||!io.transfer(false,reply,deadline))return false;
        return
               reply.version==version&&reply.command==cmd&&reply.accepted==1;
    };
    Reply reply;
    if(!roundTrip(Command::Begin,reply))return false;
    const auto end=std::find(std::begin(reply.cancellation),std::end(reply.cancellation),L'\0');
    if(end==std::end(reply.cancellation))return false;
    detail::MemoryHandle cancellation(openWorkerGrantCancellation(
        std::wstring_view(reply.cancellation,static_cast<std::size_t>(end-reply.cancellation)),action));
    if(!cancellation.value||!roundTrip(Command::Claim,reply))return false;
    auto confirm=[&]{Reply current;return roundTrip(Command::Confirm,current);};
    BorrowedWorkerAction worker(action,cancellation.value,peer.value,isNetworkAction(action)?deadline:0,submitted);
    try{run(worker,confirm);}catch(...){return false;}
    Request finish{version,Command::Finish,actionCode(action)};
    (void)io.transfer(true,finish,GetTickCount64()+250);
    return true;
}
// One local listener per session and fixed action. SYSTEM and interactive
// endpoints have separate names and DACL policies. Authenticate both peers.
inline std::wstring workerEndpointName(DWORD session,Action action) {
    return (isNetworkAction(action)?L"\\\\.\\pipe\\YeManCC.NetworkLogon.v2.":L"\\\\.\\pipe\\YeManCC.SystemLogon.v3.") +
        std::to_wstring(session) + L"." +
        std::to_wstring(wire::actionCode(action));
}

inline HANDLE createWorkerEndpoint(DWORD session,Action action) noexcept {
    DWORD localSession = 0;
    if (!session || session == MAXDWORD || !wire::actionCode(action) ||
        !ProcessIdToSessionId(GetCurrentProcessId(), &localSession) || localSession != session) return nullptr;
    try {
        const auto name = workerEndpointName(session,action);
        PSECURITY_DESCRIPTOR descriptor = nullptr;
        // Specific data rights avoid granting FILE_CREATE_PIPE_INSTANCE (0x4).
        std::wstring acl=L"D:P(A;;RC;;;OW)(A;;0x00100183;;;SY)";
        if(isNetworkAction(action)){
            std::wstring sid;
            if(!detail::interactiveTokenSid(GetCurrentProcess(),sid,session))return nullptr;
            acl+=L"(A;;0x00100183;;;"+sid+L")";
        }
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
                acl.c_str(), SDDL_REVISION_1, &descriptor, nullptr)) return nullptr;
        SECURITY_ATTRIBUTES security{sizeof(security), descriptor, FALSE};
        const HANDLE pipe = CreateNamedPipeW(name.c_str(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED,
            PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1, 512, 512, 0, &security);
        LocalFree(descriptor);
        return pipe == INVALID_HANDLE_VALUE ? nullptr : pipe;
    } catch (...) {
        return nullptr;
    }
}

inline bool acceptWorkerEndpoint(HANDLE pipe, HANDLE stop) noexcept {
    if (!pipe || WaitForSingleObject(stop, 0) != WAIT_TIMEOUT) return false;
    detail::MemoryHandle event(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (!event.value) return false;
    OVERLAPPED operation{};
    operation.hEvent = event.value;
    const BOOL connected = ConnectNamedPipe(pipe, &operation);
    const DWORD error = connected ? ERROR_SUCCESS : GetLastError();
    if (connected || error == ERROR_PIPE_CONNECTED) return WaitForSingleObject(stop, 0) == WAIT_TIMEOUT;
    if (error != ERROR_IO_PENDING) return false;

    const HANDLE waits[] = {stop, event.value};
    DWORD transferred = 0;
    if (WaitForMultipleObjects(2, waits, FALSE, INFINITE) == WAIT_OBJECT_0 + 1) {
        if (GetOverlappedResult(pipe, &operation, &transferred, FALSE))
            return WaitForSingleObject(stop, 0) == WAIT_TIMEOUT;
    }
    CancelIoEx(pipe, &operation);
    GetOverlappedResult(pipe, &operation, &transferred, TRUE);
    return false;
}

// The caller owns the listener, stop event and replay table for its lifetime.
// Only the existing Native Reader and mirrors can authorize the exchange.
template<class VerifyWorker, class ReadPowerBoundary,class CheckAction=NoAdditionalActionCheck,class TakeDemand=NoDemandHandoff,
    class CheckLoginBirth=NoNetworkLoginBirth>
void serveWorkerEndpoint(HANDLE pipe, HANDLE stop, Action action, WorkerInvocations& invocations,
        ymcc::sleeppower::Reader reader, ymcc::sleeppower::RevocationMirrors& mirrors,
        ULONGLONG ownerStarted, ReadPowerBoundary&& readPowerBoundary, VerifyWorker&& verifyWorker,
        CheckAction&& checkAction={},TakeDemand&& takeDemand={},CheckLoginBirth&& checkLoginBirth={}) noexcept {
    const auto verifyActionWorker = [&](HANDLE process, const auto& identity) {
        return (isNetworkAction(action)||isSessionZeroSystemWorker(process)) && verifyWorker(process, identity);
    };
    while (acceptWorkerEndpoint(pipe, stop)) {
        (void)serveWorkerInvocation(pipe, stop, action, invocations, reader, mirrors,
            ownerStarted, readPowerBoundary, verifyActionWorker,checkAction,takeDemand,checkLoginBirth);
        if (!DisconnectNamedPipe(pipe) && GetLastError() != ERROR_PIPE_NOT_CONNECTED) return;
    }
}

// Native owns each pair of action endpoints and one replay table for its lifetime. Shutdown
// signals both listeners; joins are reserved for the exit cleanup worker.
class WorkerEndpointRuntime final {
    std::mutex lock_;
    bool closed_ = false;
    detail::MemoryHandle stop_{nullptr};
    WorkerInvocations invocations_;
    std::array<std::thread,2> listeners_;
    std::once_flag finished_;
public:
    ~WorkerEndpointRuntime() { finishStop(); }

    template<class VerifyWorker, class ReadPowerBoundary, class VerifyOwner,class CheckAction=NoAdditionalActionCheck,class TakeDemand=NoDemandHandoff,
        class CheckLoginBirth=NoNetworkLoginBirth>
    bool start(DWORD session, ymcc::sleeppower::Reader reader,
            ymcc::sleeppower::RevocationMirrors& mirrors, ULONGLONG ownerStarted,
            ReadPowerBoundary readPowerBoundary, VerifyWorker verifyWorker, VerifyOwner verifyOwner,
            bool interactiveNetwork=false,CheckAction checkAction={},TakeDemand takeDemand={},CheckLoginBirth checkLoginBirth={}) noexcept {
        std::lock_guard lock(lock_);
        if (closed_ || listeners_.front().joinable() || !reader || !ownerStarted) return false;
        try {
            if (!stop_.value) stop_.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
            if (!stop_.value) return false;
            const auto listen = [this, session, reader, &mirrors, ownerStarted, readPowerBoundary, verifyWorker,
                    verifyOwner, checkAction, takeDemand, checkLoginBirth, stop = stop_.value](Action action) {
                if (WaitForSingleObject(stop, 0) != WAIT_TIMEOUT || !verifyOwner() ||
                    WaitForSingleObject(stop, 0) != WAIT_TIMEOUT) return;
                detail::MemoryHandle pipe(createWorkerEndpoint(session,action));
                if (!pipe.value) return;
                serveWorkerEndpoint(pipe.value, stop, action, invocations_, reader, mirrors,
                    ownerStarted, readPowerBoundary, verifyWorker,checkAction,takeDemand,checkLoginBirth);
            };
            listeners_[0] = std::thread(listen, interactiveNetwork?Action::NetworkV15:Action::DesktopMode);
            listeners_[1] = std::thread(listen, interactiveNetwork?Action::NetworkLegacy:Action::MemoryCleanup);
            return true;
        } catch (...) {
            closed_ = true;
            if (stop_.value) SetEvent(stop_.value);
            return false;
        }
    }

    void requestStop() noexcept {
        std::lock_guard lock(lock_);
        closed_ = true;
        if (stop_.value) SetEvent(stop_.value);
    }

    void finishStop() noexcept {
        requestStop();
        std::call_once(finished_, [this] {
            for (auto& listener : listeners_) if (listener.joinable()) listener.join();
        });
    }
};

// Only a cold-login network Worker can encounter a listener that this Native
// is still starting. Reopen only its fixed endpoint before authentication;
// never replay Begin or renew the submission, and never wait for a keyed or
// SYSTEM invocation. Native still decides peer, birth, episode and power.
template<class Open, class Wait, class Sample>
HANDLE openWorkerPipeForInvocation(Action action, const networklogon::DemandKey& demand,
        ymcc::rtsslogon::Clock submitted, Open&& open, Wait&& wait, Sample&& sample) noexcept {
    if(!isNetworkAction(action)||networklogon::keyed(demand))return open();
    constexpr unsigned attempts=12;
    constexpr ULONGLONG intervalMs=200;
    const auto elapsed=[&](ymcc::rtsslogon::Clock now) noexcept {
        return ymcc::rtsslogon::continuous(submitted,now)?now.tickMs-submitted.tickMs:workerBeginBudgetMs;
    };
    for(unsigned i=0;i<attempts;++i){
        if(elapsed(sample())>=workerBeginBudgetMs)break;
        const HANDLE pipe=open();
        if(pipe!=INVALID_HANDLE_VALUE)return pipe;
        const DWORD error=GetLastError();
        if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PIPE_BUSY)break;
        if(i+1==attempts)break;
        const auto age=elapsed(sample());
        if(age>=workerBeginBudgetMs||
           wait(static_cast<DWORD>((std::min)(intervalMs,workerBeginBudgetMs-age)))!=WAIT_TIMEOUT)break;
    }
    return INVALID_HANDLE_VALUE;
}

// The worker selects one session and action before opening its fixed endpoint.
template<class VerifyOwner, class Run>
bool useWorkerEndpoint(DWORD session, HANDLE stop, Action action,
        ymcc::rtsslogon::Clock submitted, VerifyOwner&& verifyOwner, Run&& run,const networklogon::DemandKey& demand={}) noexcept {
    if (!session || session == MAXDWORD || !wire::actionCode(action) ||
        WaitForSingleObject(stop, 0) != WAIT_TIMEOUT) return false;
    try {
        const auto name = workerEndpointName(session,action);
        const HANDLE endpoint = openWorkerPipeForInvocation(action,demand,submitted,[&]() noexcept {
            return CreateFileW(name.c_str(), FILE_READ_DATA | FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | FILE_WRITE_ATTRIBUTES | SYNCHRONIZE,
                0, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
        },[stop](DWORD delay) noexcept {return WaitForSingleObject(stop,delay);},[]() noexcept {return ymcc::rtsslogon::sample();});
        if (endpoint == INVALID_HANDLE_VALUE) return false;
        detail::MemoryHandle pipe(endpoint);
        DWORD mode = PIPE_READMODE_MESSAGE;
        if (!SetNamedPipeHandleState(pipe.value, &mode, nullptr, nullptr)) return false;
        const auto verifySessionOwner = [&](HANDLE process, const auto& identity) {
            return identity.session == session && verifyOwner(process, identity);
        };
        return useWorkerInvocation(pipe.value, stop, action, submitted,
            verifySessionOwner, std::forward<Run>(run),demand);
    } catch (...) {
        return false;
    }
}
} // namespace ymcc::systemlogon
