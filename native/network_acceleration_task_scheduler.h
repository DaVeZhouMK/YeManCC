#pragma once
#include "network_acceleration_task_backup.h"
#include "sleep_power_revocation.h"

namespace ymcc::networklogon {
// Submitted by a qualified Native maintenance caller. This worker never
// captures a later snapshot or creates a second power observation source.
class NetworkPairPermit final {
    sleeppower::Reader reader_;
    const sleeppower::SharedPowerV1 original_;
    const sleeppower::RevocationMirrors::Registration& registration_;
    bool (*ownerCurrent_)() noexcept;
    mutable std::atomic<bool> retired_{false};
public:
    NetworkPairPermit(sleeppower::Reader reader,const sleeppower::SharedPowerV1& original,
        const sleeppower::RevocationMirrors::Registration& registration,bool (*ownerCurrent)() noexcept=nullptr) noexcept
        :reader_(reader),original_(original),registration_(registration),ownerCurrent_(ownerCurrent){}
    NetworkPairPermit(const NetworkPairPermit&)=delete;
    NetworkPairPermit& operator=(const NetworkPairPermit&)=delete;
    bool current()const noexcept{
        if(retired_.load(std::memory_order_acquire))return false;
        if((ownerCurrent_&&!ownerCurrent_())||!registration_||registration_.cancelled()||
           !sleeppower::powerPublicationCurrent(reader_,original_)||registration_.cancelled()||
           (ownerCurrent_&&!ownerCurrent_()))retired_.store(true,std::memory_order_release);
        return !retired_.load(std::memory_order_acquire);
    }
};

namespace pairadapter {
using boottask::systemlogonmigration::Snapshot;
using boottask::systemlogonmigration::matches;
inline constexpr LONG quietRegistration=TASK_DONT_ADD_PRINCIPAL_ACE|TASK_IGNORE_REGISTRATION_TRIGGERS;
inline constexpr wchar_t companionSecurity[]=L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)";
inline bool companionSecurityMatches(std::wstring_view text) {
    if(text.empty()||text.size()>65536||text.find(L'\0')!=text.npos)return false;
    const std::wstring terminated(text);
    PSECURITY_DESCRIPTOR sd=nullptr;
    if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(terminated.c_str(),SDDL_REVISION_1,&sd,nullptr))return false;
    struct Free {PSECURITY_DESCRIPTOR sd;~Free(){LocalFree(sd);}} free{sd};
    PSID owner=nullptr,group=nullptr;
    PACL acl=nullptr;BOOL present=FALSE,defaulted=FALSE;
    SECURITY_DESCRIPTOR_CONTROL control{};DWORD revision=0;
    if(!GetSecurityDescriptorOwner(sd,&owner,&defaulted)||!updaterecovery::sidIs(owner,WinBuiltinAdministratorsSid)||
       !GetSecurityDescriptorGroup(sd,&group,&defaulted)||!updaterecovery::sidIs(group,WinBuiltinAdministratorsSid)||
       !GetSecurityDescriptorControl(sd,&control,&revision)||!(control&SE_DACL_PROTECTED)||
       !GetSecurityDescriptorDacl(sd,&present,&acl,&defaulted)||!present||!acl||acl->AceCount!=2)return false;
    unsigned roles=0;
    for(unsigned i=0;i<acl->AceCount;++i){
        void* raw=nullptr;
        if(!GetAce(acl,i,&raw))return false;
        const auto& ace=*static_cast<const ACCESS_ALLOWED_ACE*>(raw);
        if(ace.Header.AceType!=ACCESS_ALLOWED_ACE_TYPE||ace.Header.AceFlags||ace.Mask!=FILE_ALL_ACCESS)return false;
        auto sid=reinterpret_cast<PSID>(const_cast<DWORD*>(&ace.SidStart));
        if(updaterecovery::sidIs(sid,WinLocalSystemSid))roles|=1;
        else if(updaterecovery::sidIs(sid,WinBuiltinAdministratorsSid))roles|=2;
        else return false;
    }
    return roles==3; // ACE ordering is immaterial: both allow only privileged principals.
}
inline HRESULT taskSecurityCurrent(IRegisteredTask& task,bool companion) noexcept {
    try{
        Text security;
        const auto hr=task.GetSecurityDescriptor(boottask::systemlogonmigration::securityInformation,&security.value);
        if(FAILED(hr))return hr;
        return (companion?companionSecurityMatches(security.view()):pairbackup::protectedTaskSecurity(security.view()))?
            S_OK:HRESULT_FROM_WIN32(ERROR_ACCESS_DENIED);
    }catch(...){return HRESULT_FROM_WIN32(ERROR_ACCESS_DENIED);}
}

// No demand launch, enable toggle or recurrence is exposed by this adapter.
class SchedulerPorts final {
    ITaskFolder& folder_;
    const unsigned slot_;
    const NetworkPairPermit& permit_;
    const std::filesystem::path& backupRoot_;
    const NetworkPairBackupView backup_;
    ITaskDefinition& original_;
    const PairDefinitions& pair_;
    Text login_,companion_,originalSecurity_,companionSecurity_,group_;

    bool registerDefinition(BSTR name,ITaskDefinition& d,BSTR security,LONG flags) noexcept {
        if(!current()||!ready())return false;
        VARIANT group{},password{},sddl{};
        group.vt=VT_BSTR;group.bstrVal=group_.value;
        sddl.vt=VT_BSTR;sddl.bstrVal=security;
        ComPtr<IRegisteredTask> receipt;
        return SUCCEEDED(folder_.RegisterTaskDefinition(name,&d,flags|quietRegistration,
            group,password,TASK_LOGON_GROUP,sddl,&receipt));
    }
public:
    SchedulerPorts(ITaskFolder& folder,unsigned slot,const NetworkPairPermit& permit,
        const std::filesystem::path& root,const NetworkPairBackupView& backup,
        ITaskDefinition& original,const PairDefinitions& pair) noexcept
        :folder_(folder),slot_(slot),permit_(permit),backupRoot_(root),backup_(backup),original_(original),pair_(pair),
        login_{slot<slots.size()?SysAllocString(slots[slot].name):nullptr},companion_{slot<slots.size()?SysAllocString(slots[slot].demandName):nullptr},
        originalSecurity_{SysAllocStringLen(backup.originalSecurity.data(),static_cast<UINT>(backup.originalSecurity.size()))},
        companionSecurity_{SysAllocString(companionSecurity)} {
        ComPtr<IPrincipal> principal;
        if(SUCCEEDED(original_.get_Principal(&principal))&&principal&&FAILED(principal->get_GroupId(&group_.value))){
            SysFreeString(group_.value);group_.value=nullptr;
        }
    }
    bool ready()const noexcept{
        return login_.value&&companion_.value&&originalSecurity_.value&&companionSecurity_.value&&
            !group_.view().empty()&&pair_.login&&pair_.companion;
    }
    bool current()const noexcept{return permit_.current();}
    bool originalLogin()const noexcept{return matches(folder_,login_.value,backup_.originalXml,backup_.originalSecurity,backup_.originalEnabled);}
    bool candidateLogin()const noexcept{return matches(folder_,login_.value,backup_.loginXml,backup_.originalSecurity,backup_.originalEnabled);}
    bool candidateCompanion()const noexcept{
        try{
            Snapshot fresh;
            return SUCCEEDED(fresh.read(folder_,companion_.value))&&fresh.enabled==VARIANT_TRUE&&
                fresh.xml.view()==backup_.companionXml&&companionSecurityMatches(fresh.security.view());
        }catch(...){return false;}
    }
    bool companionMissing()const noexcept{
        ComPtr<IRegisteredTask> probe;
        return boottask::rtssSchedulerMissing(folder_.GetTask(companion_.value,&probe));
    }
    bool backup()const noexcept{return current()&&pairbackup::save(backupRoot_,slot_,backup_);}
    bool createCompanion()noexcept{return registerDefinition(companion_.value,*pair_.companion.Get(),companionSecurity_.value,TASK_CREATE);}
    bool replaceLogin()noexcept{return registerDefinition(login_.value,*pair_.login.Get(),originalSecurity_.value,TASK_UPDATE);}
    bool restoreLogin()noexcept{return registerDefinition(login_.value,original_,originalSecurity_.value,TASK_UPDATE);}
    bool deleteCompanion()noexcept{
        return current()&&originalLogin()&&candidateCompanion()&&current()&&SUCCEEDED(folder_.DeleteTask(companion_.value,0));
    }
};
inline bool openRoot(ITaskService& service,ComPtr<ITaskFolder>& folder) noexcept {
    Text root{SysAllocString(L"\\")};
    return root.value&&SUCCEEDED(service.GetFolder(root.value,&folder))&&folder;
}
}

// The installation owner supplies its fixed protected backup root and the
// *same* mutex as settings/wake promotion. COM must already be initialized.
// Do not automatically call this from startup, or retry partial results.
inline PairMigration migrateNetworkPairAt(ITaskService& service,unsigned slot,const NetworkPairPermit& permit,
        const std::filesystem::path& protectedBackupRoot,std::mutex& ownerTaskMutex) {
    using namespace pairadapter;
    if(slot>=slots.size()||!protectedBackupRoot.is_absolute())return PairMigration::Unavailable;
    std::lock_guard hold(ownerTaskMutex);
    if(!permit.current())return PairMigration::Retired;
    ComPtr<ITaskFolder> folder;
    Text name{SysAllocString(slots[slot].name)};
    Snapshot original;
    PairDefinitions pair;
    if(!name.value||!openRoot(service,folder)||FAILED(original.read(*folder.Get(),name.value))||
       !pairbackup::protectedTaskSecurity(original.security.view())||
       !prepareNetworkPairDefinitions(service,*original.definition.Get(),slot,original.enabled,pair))return PairMigration::Unavailable;
    NetworkPairBackupView backup{slots[slot].name,slots[slot].demandName,original.xml.view(),original.security.view(),
        pair.loginXml.view(),pair.companionXml.view(),original.enabled};
    SchedulerPorts ports(*folder.Get(),slot,permit,protectedBackupRoot,backup,*original.definition.Get(),pair);
    return ports.ready()?commitNetworkPair(ports):PairMigration::Unavailable;
}

inline PairMigration rollbackNetworkPairAt(ITaskService& service,unsigned slot,const NetworkPairPermit& permit,
        const std::filesystem::path& protectedBackupRoot,std::mutex& ownerTaskMutex) {
    using namespace pairadapter;
    if(slot>=slots.size()||!protectedBackupRoot.is_absolute())return PairMigration::Unavailable;
    std::lock_guard hold(ownerTaskMutex);
    if(!permit.current())return PairMigration::Retired;
    const auto stored=pairbackup::load(protectedBackupRoot,slot);
    if(!stored)return PairMigration::InvalidBackup;
    const auto backup=stored->view();
    const auto original=rederiveNetworkPairBackup(service,slot,backup);
    PairDefinitions pair;
    if(!original||!prepareNetworkPairDefinitions(service,*original.Get(),slot,backup.originalEnabled,pair))return PairMigration::InvalidBackup;
    ComPtr<ITaskFolder> folder;
    if(!openRoot(service,folder))return PairMigration::Unavailable;
    SchedulerPorts ports(*folder.Get(),slot,permit,protectedBackupRoot,backup,*original.Get(),pair);
    return ports.ready()?rollbackNetworkPair(ports):PairMigration::Unavailable;
}
}
