#pragma once
#include "win5_ps_return_owner_observation.h"
#include <memory>
#include <sddl.h>

namespace ymcc::targetReturn::psReclaimClaim {
struct Names {
    std::wstring identity,index,legacy;
};

namespace claimDetail {
inline Names namesForEndpoint(const std::wstring& token,DWORD index) {
    constexpr auto prefix=L"\\\\.\\pipe\\ProtectedPrefix\\Administrators\\HIDMaestro.";
    const auto slot=std::to_wstring(index);
    return Names{std::wstring(prefix)+L"Identity."+token,std::wstring(prefix)+L"Index."+slot,
        L"\\\\.\\pipe\\HIDMaestroOwner"+slot};
}
}

inline std::optional<Names> names(const Obligation& group) {
    if(!group.targetMayExist || !group.paths.empty() || !group.origin.physicalRoot.empty() ||
       group.origin.persona!="dualsense-edge" || group.origin.cliWriterProtocol!=1 ||
       !group.acceptedPsPin || !detail::pin(*group.acceptedPsPin) || group.acceptedPsPin->hidInstanceIds.size()!=1)return {};
    const auto root=psOwnerEvidence::rootIdentity(group.acceptedPsPin->sdkRootInstanceId);
    // A keyed identity does not encode its transport index. Never guess it.
    if(!root.defaultIndex)return {};
    return claimDetail::namesForEndpoint(root.token,*root.defaultIndex);
}

struct ProductionPort {
    using Handle=HANDLE;
    enum class Slot { Identity, Index };
    static constexpr Handle missing=nullptr;

    Handle claim(const std::wstring& path,Slot) const noexcept {
        Security sd(L"O:BAD:P(A;;0x00100080;;;SY)(A;;0x00100080;;;BA)(A;;0x00100080;;;LS)");
        if(!sd.value)return missing;
        SECURITY_ATTRIBUTES sa{sizeof(sa),sd.value,FALSE};
        const auto h=CreateNamedPipeW(path.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE|PIPE_REJECT_REMOTE_CLIENTS,1,0,0,0,&sa);
        return h==INVALID_HANDLE_VALUE?missing:h;
    }
    void unclaim(Handle h) const noexcept {CloseHandle(h);}

    DWORD legacyProbe(const std::wstring& path) const noexcept {
        return WaitNamedPipeW(path.c_str(),1)?ERROR_SUCCESS:GetLastError();
    }

    bool lockPnp() noexcept {
        if(namespace_ || mutex_)return false;
        Boundary boundary;
        if(!boundary.value)return false;
        BYTE admin[SECURITY_MAX_SID_SIZE]{};DWORD bytes=sizeof(admin);
        if(!CreateWellKnownSid(WinBuiltinAdministratorsSid,nullptr,admin,&bytes) ||
           !AddSIDToBoundaryDescriptor(&boundary.value,admin))return false;
        Security sd(L"O:BAD:P(A;;GA;;;SY)(A;;GA;;;BA)");
        if(!sd.value)return false;
        SECURITY_ATTRIBUTES sa{sizeof(sa),sd.value,FALSE};
        namespace_=CreatePrivateNamespaceW(&sa,boundary.value,L"HIDMaestro.Admin");
        if(!namespace_ && GetLastError()==ERROR_ALREADY_EXISTS)
            namespace_=OpenPrivateNamespaceW(boundary.value,L"HIDMaestro.Admin");
        if(!namespace_)return false;
        mutex_=CreateMutexW(nullptr,FALSE,L"HIDMaestro.Admin\\Pnp");
        if(mutex_){
            const auto wait=WaitForSingleObject(mutex_,0);
            if(wait==WAIT_OBJECT_0){thread_=GetCurrentThreadId();return true;}
            // WAIT_ABANDONED transferred ownership, but cannot validate the former operation.
            if(wait==WAIT_ABANDONED)ReleaseMutex(mutex_);
        }
        closePnp();return false;
    }
    bool pnpCurrent() const noexcept {return thread_ && thread_==GetCurrentThreadId();}
    void unlockPnp() noexcept {
        if(pnpCurrent())ReleaseMutex(mutex_);
        closePnp();
    }
    ProductionPort()=default;
    ProductionPort(const ProductionPort&)=delete;
    ProductionPort& operator=(const ProductionPort&)=delete;
    ~ProductionPort(){unlockPnp();}
private:
    struct Security {
        PSECURITY_DESCRIPTOR value=nullptr;
        explicit Security(const wchar_t* sddl) noexcept {
            if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl,SDDL_REVISION_1,&value,nullptr))value=nullptr;
        }
        ~Security(){if(value)LocalFree(value);}
    };
    struct Boundary {
        HANDLE value=CreateBoundaryDescriptorW(L"HIDMaestro",0);
        ~Boundary(){if(value)DeleteBoundaryDescriptor(value);}
    };
    HANDLE namespace_=nullptr,mutex_=nullptr;
    DWORD thread_=0;
    void closePnp() noexcept {
        if(mutex_)CloseHandle(mutex_);
        // Never pass PRIVATE_NAMESPACE_FLAG_DESTROY: other SDK users may hold it.
        if(namespace_)ClosePrivateNamespace(namespace_,0);
        mutex_=namespace_=nullptr;thread_=0;
    }
};

// Serialized on the original cold-return worker; never transfer the lease to
// another thread. The legacy pipe check is only a veto signal, not a lock or
// evidence that an unsupported SDK cannot start later.
template<class Port> class Lease final {
public:
    template<class Current> static std::unique_ptr<Lease> acquire(Port& port,const Obligation& group,Current&& current) {
        return acquireNames(port,names(group),current);
    }
    // The creation witness can select an exact lock triple, not authorize a device write.
    template<class Current> static std::unique_ptr<Lease> acquireElite(Port& port,const Record& ledger,
            const Origin& oldOwner,const Record& sidecar,std::string_view currentBoot,Current&& current) {
        if(!current()||!detail::psBootIdentity(currentBoot))return {};
        const auto* proof=matchingEliteWitness(ledger,oldOwner,sidecar);
        if(!proof||detail::fold(proof->boot)!=detail::fold(currentBoot))return {};
        return acquireEliteEndpoint(port,proof->fingerprint.endpoint,current);
    }
    template<class Current> static std::unique_ptr<Lease> acquireEliteEndpoint(Port& port,
            const eliteWitness::Scope& endpoint,Current&& current) {
        const auto canonical=eliteWitness::scope(endpoint.root,endpoint.token,endpoint.index);
        if(!canonical||*canonical!=endpoint)return {};
        return acquireNames(port,claimDetail::namesForEndpoint(
            std::wstring(endpoint.token.begin(),endpoint.token.end()),endpoint.index),current);
    }
    ~Lease(){
        if(pnp_)port_.unlockPnp();
        if(index_!=Port::missing)port_.unclaim(index_);
        if(identity_!=Port::missing)port_.unclaim(identity_);
    }
    Lease(const Lease&)=delete;
    Lease& operator=(const Lease&)=delete;
    bool active() const noexcept {return pnp_&&port_.pnpCurrent();}
    bool legacyPipeAbsent() const noexcept {
        return active()&&port_.legacyProbe(names_.legacy)==ERROR_FILE_NOT_FOUND;
    }
private:
    template<class Current> static std::unique_ptr<Lease> acquireNames(Port& port,std::optional<Names> scope,Current& current) {
        if(!scope || !current())return {};
        auto lease=std::unique_ptr<Lease>(new Lease(port,std::move(*scope)));
        lease->identity_=port.claim(lease->names_.identity,Port::Slot::Identity);
        if(lease->identity_==Port::missing || !current())return {};
        lease->index_=port.claim(lease->names_.index,Port::Slot::Index);
        if(lease->index_==Port::missing || !current())return {};
        lease->pnp_=port.lockPnp();
        if(!lease->pnp_ || !current() || !lease->legacyPipeAbsent() || !current())return {};
        return lease;
    }
    Lease(Port& port,Names scope):port_(port),names_(std::move(scope)){}
    Port& port_;
    Names names_;
    typename Port::Handle identity_=Port::missing,index_=Port::missing;
    bool pnp_=false;
};
}
