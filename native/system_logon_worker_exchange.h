#pragma once
#include <array>
#include <mutex>
#include <type_traits>
#include <thread>
#include "system_logon_worker_grant.h"
#include "rtss_logon_request.h"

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
struct Reply {
    std::uint32_t version=wire::version;
    Command command=Command::Begin;
    std::uint32_t accepted=0;
    wchar_t cancellation[80]{};
};
static_assert(sizeof(Request)==32&&sizeof(Reply)==172);
static_assert(std::is_trivially_copyable_v<Request>&&std::is_trivially_copyable_v<Reply>);
inline std::uint32_t actionCode(Action action) noexcept {
    switch(action){
        case Action::DesktopMode:return 1;
        case Action::MemoryCleanup:return 2;
    }
    return 0;
}
inline bool usesAction(const Request& request,Action action) noexcept {
    return request.version==version&&request.reserved==0&&actionCode(action)!=0&&
        request.action==actionCode(action)&&(request.command==Command::Begin||
        (!request.submitted.tickMs&&!request.submitted.awake100ns));
}
}

// Both ticks come from the unique Native owner. Include its startup tick so
// a worker already waiting when Native starts cannot claim in the new instance.
inline bool workerSubmissionCurrent(const wire::Request& request, DWORD workerPid,
        ULONGLONG ownerStarted, ULONGLONG powerBoundary, ymcc::rtsslogon::Clock now) noexcept {
    if (!ownerStarted || request.submitted.tickMs > now.tickMs ||
        now.tickMs - request.submitted.tickMs >= 3000) return false;
    return ymcc::rtsslogon::current({request.submitted, workerPid}, now,
        (std::max)(ownerStarted, powerBoundary));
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
template<class VerifyWorker,class ReadPowerBoundary>
bool serveWorkerInvocation(HANDLE pipe,HANDLE stop,Action action,WorkerInvocations& invocations,
    ymcc::sleeppower::Reader reader,ymcc::sleeppower::RevocationMirrors& mirrors,
    ULONGLONG ownerStarted,ReadPowerBoundary&& readPowerBoundary,VerifyWorker&& verifyWorker) noexcept {
    using namespace wire;
    const auto ingress=GetTickCount64();
    ymcc::sleeppower::SharedPowerV1 original;
    const auto ready=ymcc::sleeppower::capturePower(reader,original);
    detail::MemoryHandle peer(holdVerifiedPipePeer(pipe,true,std::forward<VerifyWorker>(verifyWorker)));
    if(!peer.value||!invocations.take(peer.value)||!ready)return false;
    const auto ingressDeadline=ingress+3000;
    LogonPipeExchange io(pipe,peer.value,stop);
    Request request;
    if(!io.transfer(false,request,ingressDeadline)||request.command!=Command::Begin)return false;
    static_assert(noexcept(readPowerBoundary()));
    const auto submission=request;
    const auto workerPid=GetProcessId(peer.value);
    const auto submissionCurrent=[&]() noexcept {
        return workerSubmissionCurrent(submission,workerPid,ownerStarted,
            (std::max)(readPowerBoundary(),mirrors.lastRevocationTick()),ymcc::rtsslogon::sample());
    };
    if(!usesAction(request,action)||!submissionCurrent())return false;
    auto grant=WorkerGrant::offerAuthenticated(action,peer.value,reader,mirrors,original,request.submitted.tickMs);
    if(!grant||!submissionCurrent())return false;
    const auto deadline=grant->deadlineTick();
    Reply reply;
    reply.accepted=1;
    const auto& name=grant->cancellationName();
    if(name.size()>=std::size(reply.cancellation))return false;
    std::copy(name.begin(),name.end(),reply.cancellation);
    if(!io.transfer(true,reply,deadline)||!io.transfer(false,request,deadline)||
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
        reply.accepted=submissionCurrent()&&grant->current(peer.value,action)?1u:0u;
        if(!reply.accepted)grant->retire();
        if(!io.transfer(true,reply,actionDeadline))return false;
    }
    return false;
}

// The worker calls this once and returns the action receipt directly from run.
template<class VerifyOwner,class Run>
bool useWorkerInvocation(HANDLE pipe,HANDLE stop,Action action,ymcc::rtsslogon::Clock submitted,VerifyOwner&& verifyOwner,Run&& run) noexcept {
    using namespace wire;
    const auto now=GetTickCount64();
    if(!submitted.tickMs||submitted.tickMs>now||now-submitted.tickMs>=3000)return false;
    const auto deadline=submitted.tickMs+3000;
    detail::MemoryHandle peer(holdVerifiedPipePeer(pipe,false,std::forward<VerifyOwner>(verifyOwner)));
    if(!peer.value||!actionCode(action))return false;
    LogonPipeExchange io(pipe,peer.value,stop);
    auto roundTrip=[&](Command cmd,Reply& reply){
        Request request;
        request.command=cmd;
        request.action=actionCode(action);
        if(cmd==Command::Begin)request.submitted=submitted;
        return io.transfer(true,request,deadline)&&io.transfer(false,reply,deadline)&&
               reply.version==version&&reply.command==cmd&&reply.accepted==1;
    };
    Reply reply;
    if(!roundTrip(Command::Begin,reply))return false;
    const auto end=std::find(std::begin(reply.cancellation),std::end(reply.cancellation),L'\0');
    if(end==std::end(reply.cancellation))return false;
    detail::MemoryHandle cancellation(openWorkerGrantCancellation(
        std::wstring_view(reply.cancellation,static_cast<std::size_t>(end-reply.cancellation))));
    if(!cancellation.value||!roundTrip(Command::Claim,reply))return false;
    auto confirm=[&]{Reply current;return roundTrip(Command::Confirm,current);};
    BorrowedWorkerAction worker(action,cancellation.value,peer.value);
    try{run(worker,confirm);}catch(...){return false;}
    Request finish{version,Command::Finish,actionCode(action)};
    (void)io.transfer(true,finish,GetTickCount64()+250);
    return true;
}
// One local listener per session and fixed action. Only LocalSystem can connect.
// The protected worker and Native owner still authenticate the held pipe peer.
inline std::wstring workerEndpointName(DWORD session,Action action) {
    return L"\\\\.\\pipe\\YeManCC.SystemLogon.v3." + std::to_wstring(session) + L"." +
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
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
                L"D:P(A;;RC;;;OW)(A;;0x00100183;;;SY)", SDDL_REVISION_1, &descriptor, nullptr)) return nullptr;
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
template<class VerifyWorker, class ReadPowerBoundary>
void serveWorkerEndpoint(HANDLE pipe, HANDLE stop, Action action, WorkerInvocations& invocations,
        ymcc::sleeppower::Reader reader, ymcc::sleeppower::RevocationMirrors& mirrors,
        ULONGLONG ownerStarted, ReadPowerBoundary&& readPowerBoundary, VerifyWorker&& verifyWorker) noexcept {
    const auto verifySystemWorker = [&](HANDLE process, const auto& identity) {
        return isSessionZeroSystemWorker(process) && verifyWorker(process, identity);
    };
    while (acceptWorkerEndpoint(pipe, stop)) {
        (void)serveWorkerInvocation(pipe, stop, action, invocations, reader, mirrors,
            ownerStarted, readPowerBoundary, verifySystemWorker);
        if (!DisconnectNamedPipe(pipe) && GetLastError() != ERROR_PIPE_NOT_CONNECTED) return;
    }
}

// Native owns both action endpoints and one replay table for its lifetime. Shutdown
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

    template<class VerifyWorker, class ReadPowerBoundary, class VerifyOwner>
    bool start(DWORD session, ymcc::sleeppower::Reader reader,
            ymcc::sleeppower::RevocationMirrors& mirrors, ULONGLONG ownerStarted,
            ReadPowerBoundary readPowerBoundary, VerifyWorker verifyWorker, VerifyOwner verifyOwner) noexcept {
        std::lock_guard lock(lock_);
        if (closed_ || listeners_.front().joinable() || !reader || !ownerStarted) return false;
        try {
            if (!stop_.value) stop_.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
            if (!stop_.value) return false;
            const auto listen = [this, session, reader, &mirrors, ownerStarted, readPowerBoundary, verifyWorker,
                    verifyOwner, stop = stop_.value](Action action) {
                if (WaitForSingleObject(stop, 0) != WAIT_TIMEOUT || !verifyOwner() ||
                    WaitForSingleObject(stop, 0) != WAIT_TIMEOUT) return;
                detail::MemoryHandle pipe(createWorkerEndpoint(session,action));
                if (!pipe.value) return;
                serveWorkerEndpoint(pipe.value, stop, action, invocations_, reader, mirrors,
                    ownerStarted, readPowerBoundary, verifyWorker);
            };
            listeners_[0] = std::thread(listen, Action::DesktopMode);
            listeners_[1] = std::thread(listen, Action::MemoryCleanup);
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

// The worker selects the sole interactive session before making this one attempt.
template<class VerifyOwner, class Run>
bool useWorkerEndpoint(DWORD session, HANDLE stop, Action action,
        ymcc::rtsslogon::Clock submitted, VerifyOwner&& verifyOwner, Run&& run) noexcept {
    if (!session || session == MAXDWORD || !wire::actionCode(action) ||
        WaitForSingleObject(stop, 0) != WAIT_TIMEOUT) return false;
    try {
        const auto name = workerEndpointName(session,action);
        const HANDLE endpoint = CreateFileW(name.c_str(), FILE_READ_DATA | FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | FILE_WRITE_ATTRIBUTES | SYNCHRONIZE,
            0, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
        if (endpoint == INVALID_HANDLE_VALUE) return false;
        detail::MemoryHandle pipe(endpoint);
        DWORD mode = PIPE_READMODE_MESSAGE;
        if (!SetNamedPipeHandleState(pipe.value, &mode, nullptr, nullptr)) return false;
        const auto verifySessionOwner = [&](HANDLE process, const auto& identity) {
            return identity.session == session && verifyOwner(process, identity);
        };
        return useWorkerInvocation(pipe.value, stop, action, submitted,
            verifySessionOwner, std::forward<Run>(run));
    } catch (...) {
        return false;
    }
}
} // namespace ymcc::systemlogon
