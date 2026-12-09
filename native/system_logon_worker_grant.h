#pragma once
#include <bcrypt.h>
#include <sddl.h>
#include <algorithm>
#include <atomic>
#include <limits>
#include <string>
#include "sleep_power_remote_provider.h"
#include "system_logon_action_owner.h"
#include "rtss_logon_request.h"
#pragma comment(lib,"bcrypt.lib")
#pragma comment(lib,"advapi32.lib")

namespace ymcc::systemlogon {
// An export of one Native revocation registration, not a power provider. The
// event can be observed by the authenticated action worker. A
// clear event is never sufficient to start work: the bound worker must claim
// the exact grant and check it again immediately before the fixed action.
namespace detail {
// Used only for the interactive network endpoints; the SYSTEM paths keep
// their original fixed DACL. Derive the SID from a held primary token.
inline bool interactiveTokenSid(HANDLE held,std::wstring& sid,DWORD requiredSession) noexcept {
    try {
        MemoryHandle token(nullptr);
        if(!requiredSession||requiredSession==MAXDWORD||!OpenProcessToken(held,TOKEN_QUERY,&token.value))return false;
        DWORD session=MAXDWORD,bytes=0;
        alignas(TOKEN_USER) unsigned char storage[sizeof(TOKEN_USER)+SECURITY_MAX_SID_SIZE]{};
        if(!GetTokenInformation(token.value,TokenSessionId,&session,sizeof session,&bytes)||session!=requiredSession||
           !GetTokenInformation(token.value,TokenUser,storage,sizeof storage,&bytes)||bytes<sizeof(TOKEN_USER))return false;
        const auto user=reinterpret_cast<const TOKEN_USER*>(storage)->User.Sid;
        if(IsWellKnownSid(user,WinLocalSystemSid)||IsWellKnownSid(user,WinLocalServiceSid)||IsWellKnownSid(user,WinNetworkServiceSid))return false;
        LPWSTR raw=nullptr;
        if(!ConvertSidToStringSidW(user,&raw))return false;
        struct SidText {LPWSTR value;~SidText(){LocalFree(value);}} text{raw};
        sid.assign(text.value);
        return !sid.empty();
    }catch(...){return false;}
}
}
inline constexpr std::wstring_view workerCancelPrefix(Action action) noexcept {
    return isNetworkAction(action)?L"Local\\YeManCC.NetworkLogon.Cancel.v1.":L"Global\\YeManCC.SystemLogon.Cancel.v1.";
}
class WorkerGrant final {
    using Clock = ULONGLONG (*)() noexcept;
    using Reader = ymcc::sleeppower::Reader;
    using Snapshot = ymcc::sleeppower::SharedPowerV1;
    using Mirrors = ymcc::sleeppower::RevocationMirrors;
    using ProcessIdentity = ymcc::sleeppower::remote::ProcessIdentityV1;
    enum class Phase : unsigned { Offered, Claimed, Retired };
    static constexpr ULONGLONG deadlineMs_=3000;
    const Action action_;
    const Reader reader_;
    const Snapshot power_;
    const Clock clock_;
    const ULONGLONG deadline_;
    const ProcessIdentity identity_;
    ymcc::sleeppower::remote::ProcessHold peer_;
    Mirrors::Registration revoke_;
    std::shared_ptr<Mirrors::CancellationLink> link_;
    detail::MemoryHandle event_{nullptr};
    std::wstring name_;
    std::atomic<Phase> phase_{Phase::Offered};

    static ULONGLONG tick() noexcept {return GetTickCount64();}
    WorkerGrant(Action action,Reader reader,const Snapshot& power,Clock clock,ULONGLONG deadline,
                ProcessIdentity identity,Mirrors::Registration&& revoke) noexcept
        :action_(action),reader_(reader),power_(power),clock_(clock),deadline_(deadline),
         identity_(identity),revoke_(std::move(revoke)){}
    bool exportCancellation(HANDLE authenticatedPeer) {
        using namespace ymcc::sleeppower::remote;
        unsigned char bytes[16]{};
        if(BCryptGenRandom(nullptr,bytes,sizeof bytes,BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0)return false;
        name_=workerCancelPrefix(action_);
        static constexpr wchar_t hex[]=L"0123456789abcdef";
        for(const auto byte:bytes){name_+=hex[byte>>4];name_+=hex[byte&15];}
        // Elevated Native may signal; the worker only asks for SYNCHRONIZE.
        // Owner Rights removes the implicit WRITE_DAC escape for the same
        // user in a filtered token; it receives neither wait nor modify.
        std::wstring descriptor=L"D:P(A;;RC;;;OW)(A;;0x00120002;;;BA)(A;;0x00100000;;;SY)";
        if(isNetworkAction(action_)){
            std::wstring sid;
            if(!detail::interactiveTokenSid(authenticatedPeer,sid,identity_.session))return false;
            descriptor+=L"(A;;0x00100000;;;"+sid+L")";
        }
        PSECURITY_DESCRIPTOR sd=nullptr;
        if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(descriptor.c_str(),SDDL_REVISION_1,&sd,nullptr))return false;
        SECURITY_ATTRIBUTES sa{sizeof sa,sd,FALSE};
        SetLastError(ERROR_SUCCESS);
        event_.value=CreateEventExW(&sa,name_.c_str(),CREATE_EVENT_MANUAL_RESET,
                                    EVENT_MODIFY_STATE|SYNCHRONIZE|READ_CONTROL);
        const auto error=GetLastError();
        LocalFree(sd);
        if(!event_.value||error==ERROR_ALREADY_EXISTS)return false;
        link_=revoke_.linkEvent(event_.value);
        return link_!=nullptr;
    }
    bool samePeer(HANDLE authenticatedPeer) const noexcept {
        using namespace ymcc::sleeppower::remote;
        ProcessIdentity supplied,held;
        return processIdentity(authenticatedPeer,supplied)&&processIdentity(peer_.get(),held)&&
               sameProcess(supplied,identity_)&&sameProcess(held,identity_);
    }
    bool live() noexcept {
        if(phase_.load(std::memory_order_acquire)!=Phase::Retired&&clock_()<deadline_&&!revoke_.cancelled()&&
           WaitForSingleObject(event_.value,0)==WAIT_TIMEOUT&&ymcc::sleeppower::powerPublicationCurrent(reader_,power_)&&
           clock_()<deadline_&&!revoke_.cancelled()&&WaitForSingleObject(event_.value,0)==WAIT_TIMEOUT&&
           phase_.load(std::memory_order_acquire)!=Phase::Retired)return true;
        retire();
        return false;
    }
public:
    WorkerGrant(const WorkerGrant&)=delete;
    WorkerGrant& operator=(const WorkerGrant&)=delete;
    ~WorkerGrant(){retire();}
    // Only after transport authenticates the fixed installed action worker.
    // Process identity here is a binding, not file/token/pipe authentication.
    // Native captures the original snapshot at authenticated ingress; it is never decoded from a worker request.
    static std::unique_ptr<WorkerGrant> offerAuthenticated(Action action,HANDLE authenticatedPeer,
             Reader reader,Mirrors& mirrors,const Snapshot& original,ULONGLONG ingressTick,Clock clock=&tick) noexcept {
        try {
            if((action!=Action::DesktopMode&&action!=Action::MemoryCleanup&&!isNetworkAction(action))||!clock)return {};
            const auto now=clock();
            if(!ingressTick||ingressTick>now||now-ingressTick>=deadlineMs_||
               ingressTick>(std::numeric_limits<ULONGLONG>::max)()-deadlineMs_)return {};
            ProcessIdentity identity;
            if(!ymcc::sleeppower::remote::processIdentity(authenticatedPeer,identity))return {};
            if(!ymcc::sleeppower::powerPublicationCurrent(reader,original))return {};
            auto revoke=mirrors.observe(reader,original);
            if(!revoke||revoke.cancelled())return {};
            std::unique_ptr<WorkerGrant> grant(new(std::nothrow) WorkerGrant(
                action,reader,original,clock,ingressTick+deadlineMs_,identity,std::move(revoke)));
            if(!grant||!grant->peer_.bind(authenticatedPeer)||!grant->exportCancellation(authenticatedPeer)||
               !grant->samePeer(authenticatedPeer)||!grant->live())return {};
            return grant;
        } catch(...) {return {};}
    }
    const std::wstring& cancellationName() const noexcept {return name_;}
    ULONGLONG deadlineTick() const noexcept {return deadline_;}
    // Retained by the exchange, so cancellation of the exact handoff still
    // reaches the worker after an accepted Confirm leaves this process.
    std::shared_ptr<Mirrors::CancellationLink> bindNetworkOriginal(const Mirrors::Registration& source) noexcept {
        if(!isNetworkAction(action_)||!event_.value||source.cancelled())return {};
        return source.linkEvent(event_.value);
    }
    // Native can retain its own wait-only mirror after the grant is retired.
    HANDLE duplicateLocalWait() const noexcept {
        HANDLE copy=nullptr;
        return DuplicateHandle(GetCurrentProcess(),event_.value,GetCurrentProcess(),&copy,
                               SYNCHRONIZE,FALSE,0)?copy:nullptr;
    }
    bool claim(HANDLE authenticatedPeer,Action action) noexcept {
        if(action!=action_||!samePeer(authenticatedPeer)||!live())return false;
        auto expected=Phase::Offered;
        return phase_.compare_exchange_strong(expected,Phase::Claimed,std::memory_order_acq_rel)&&
               current(authenticatedPeer,action);
    }
    bool current(HANDLE authenticatedPeer,Action action) noexcept {
        return action==action_&&samePeer(authenticatedPeer)&&
               phase_.load(std::memory_order_acquire)==Phase::Claimed&&live();
    }
    void retire() noexcept {
        phase_.store(Phase::Retired,std::memory_order_release);
        revoke_.cancel(); // Signal every exported wait before dropping the source registration.
    }
};
// Call only after authenticating the Native server that returned the grant.
// Ownership of the wait-only HANDLE goes to the caller.
inline HANDLE openWorkerGrantCancellation(std::wstring_view name,Action action=Action::DesktopMode) noexcept {
    const auto prefix=workerCancelPrefix(action);
    if(!name.starts_with(prefix)||name.size()!=prefix.size()+32)return nullptr;
    for(const auto c:name.substr(prefix.size()))if(!((c>=L'0'&&c<=L'9')||(c>=L'a'&&c<=L'f')))return nullptr;
    wchar_t terminated[80]{};
    std::copy(name.begin(),name.end(),terminated);
    return OpenEventW(SYNCHRONIZE,FALSE,terminated);
}

// Worker-side, after claiming via the mutually authenticated transport. Both
// handles belong to that one exchange and are retained by the caller. The
// callback revalidates the original grant with Native; it cannot claim again.
class BorrowedWorkerAction final {
    const Action action_;
    HANDLE const cancelled_,ownerProcess_;
    const ULONGLONG networkDeadline_;
    const rtsslogon::Clock networkSubmitted_;
    std::atomic<bool> used_{false};
    bool take(Action required) noexcept {
        return required==action_&&!used_.exchange(true,std::memory_order_acq_rel);
    }
    bool locallyLive() const noexcept {
        return cancelled_&&ownerProcess_&&WaitForSingleObject(cancelled_,0)==WAIT_TIMEOUT&&
            WaitForSingleObject(ownerProcess_,0)==WAIT_TIMEOUT;
    }
public:
    BorrowedWorkerAction(Action action,HANDLE waitOnlyCancellation,HANDLE authenticatedOwnerProcess,
                         ULONGLONG networkDeadline=0,rtsslogon::Clock networkSubmitted={}) noexcept
        :action_(action),cancelled_(waitOnlyCancellation),ownerProcess_(authenticatedOwnerProcess),
         networkDeadline_(networkDeadline),networkSubmitted_(networkSubmitted){}
    BorrowedWorkerAction(const BorrowedWorkerAction&)=delete;
    BorrowedWorkerAction& operator=(const BorrowedWorkerAction&)=delete;
    template<class Registry,class ConfirmOriginal>
    DesktopActionResult applyDesktopWith(Registry& registry,ConfirmOriginal&& confirmOriginal) noexcept {
        if(!take(Action::DesktopMode))return {};
        return detail::applyDesktopWhileCurrent(registry,[&]{return locallyLive()&&confirmOriginal()&&locallyLive();});
    }
    template<class ConfirmOriginal>
    DesktopActionResult applyDesktop(ConfirmOriginal&& confirmOriginal) noexcept {
        detail::DesktopRegistry registry;
        return applyDesktopWith(registry,std::forward<ConfirmOriginal>(confirmOriginal));
    }
    template<class ReadClock,class ConfirmOriginal,class Submit>
    bool applyNetworkWithClock(Action action,ReadClock&& readClock,ConfirmOriginal&& confirmOriginal,Submit&& submit) noexcept {
        static_assert(noexcept(readClock()));
        const auto current=[&]{
            const auto now=readClock();
            return networkDeadline_&&now.tickMs<networkDeadline_&&rtsslogon::continuous(networkSubmitted_,now)&&locallyLive();
        };
        if(!isNetworkAction(action)||!take(action)||!current())return false;
        try{return confirmOriginal()&&current()&&submit();}catch(...){return false;}
    }
    template<class ConfirmOriginal,class Submit>
    bool applyNetwork(Action action,ConfirmOriginal&& confirmOriginal,Submit&& submit) noexcept {
        return applyNetworkWithClock(action,&rtsslogon::sample,std::forward<ConfirmOriginal>(confirmOriginal),std::forward<Submit>(submit));
    }
    template<class ConfirmOriginal>
    MemoryActionResult applyMemory(const std::filesystem::path& trustedInstallRoot,ConfirmOriginal&& confirmOriginal) noexcept {
        if(!take(Action::MemoryCleanup)||!locallyLive())return {MemoryActionStatus::Denied};
        return runOwnedMemoryCleanup(trustedInstallRoot,cancelled_,std::forward<ConfirmOriginal>(confirmOriginal),6000,ownerProcess_);
    }
};
} // namespace ymcc::systemlogon
