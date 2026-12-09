#pragma once
#include "network_acceleration_logon_definition.h"
#include "system_logon_task_migration.h"

namespace ymcc::networklogon {
// Readback has no CAS semantics. After a Scheduler submission the status is
// terminal for this permit, including failures and ambiguous acknowledgements.
enum class PairMigration {
    Unavailable, InvalidBackup, Retired, Changed, BackupFailed, CompanionSubmissionFailed, CompanionUnconfirmed,
    CompanionCreatedRetired, CompanionCreatedChanged, LoginRestoredRetired, LoginRestoredChanged,
    LoginSubmissionFailed, LoginUnconfirmed, CompanionDeleteFailed, CompanionDeleteUnconfirmed, Complete
};

inline constexpr const char* pairMigrationLabel(PairMigration status) noexcept {
    using S=PairMigration;
    switch(status){
        case S::Unavailable:return "unavailable";
        case S::InvalidBackup:return "invalid-backup";
        case S::Retired:return "retired";
        case S::Changed:return "definition-changed";
        case S::BackupFailed:return "backup-failed";
        case S::CompanionSubmissionFailed:return "companion-submission-failed";
        case S::CompanionUnconfirmed:return "companion-unconfirmed";
        case S::CompanionCreatedRetired:return "companion-created-retired";
        case S::CompanionCreatedChanged:return "companion-created-definition-changed";
        case S::LoginRestoredRetired:return "login-restored-retired";
        case S::LoginRestoredChanged:return "login-restored-definition-changed";
        case S::LoginSubmissionFailed:return "login-submission-failed";
        case S::LoginUnconfirmed:return "login-unconfirmed";
        case S::CompanionDeleteFailed:return "companion-delete-failed";
        case S::CompanionDeleteUnconfirmed:return "companion-delete-unconfirmed";
        case S::Complete:return "complete";
    }
    return "unavailable";
}

// Publish the companion first. While the original login definition is still
// legacy, Native cannot issue keys for the companion. An interrupted migration
// must stay visible for explicit rollback, not clean up under a later Ready.
template<class Ports> PairMigration commitNetworkPair(Ports& p) {
    using Status=PairMigration;
    if(!p.current())return Status::Retired;
    if(!p.originalLogin()||!p.companionMissing())return Status::Changed;
    if(!p.current())return Status::Retired;
    if(!p.backup())return Status::BackupFailed;
    if(!p.current())return Status::Retired;
    if(!p.originalLogin()||!p.companionMissing())return Status::Changed;
    if(!p.current())return Status::Retired;
    if(!p.createCompanion())return Status::CompanionSubmissionFailed;
    if(!p.candidateCompanion())return Status::CompanionUnconfirmed;
    if(!p.current())return Status::CompanionCreatedRetired;
    if(!p.originalLogin()||!p.candidateCompanion())return Status::CompanionCreatedChanged;
    if(!p.current())return Status::CompanionCreatedRetired;
    if(!p.replaceLogin())return Status::LoginSubmissionFailed;
    return p.candidateLogin()&&p.candidateCompanion()?Status::Complete:Status::LoginUnconfirmed;
}

// Called only with an explicitly rederived, protected backup and a new
// permit. Restore the login first so deleting a companion cannot leave a
// coordinated login with no way to serve an admitted wake. Never delete a
// name alone: exact candidate XML/ACL and enabled state must still match.
template<class Ports> PairMigration rollbackNetworkPair(Ports& p) {
    using Status=PairMigration;
    if(!p.current())return Status::Retired;
    const bool hadOriginal=p.originalLogin();
    if(!p.candidateCompanion()&&!p.companionMissing())return Status::Changed;
    bool restored=false;
    if(!hadOriginal){
        if(!p.candidateLogin())return Status::Changed;
        if(!p.current())return Status::Retired;
        if(!p.restoreLogin())return Status::LoginSubmissionFailed;
        if(!p.originalLogin())return Status::LoginUnconfirmed;
        restored=true;
    }
    const auto retired=restored?Status::LoginRestoredRetired:Status::Retired;
    const auto changed=restored?Status::LoginRestoredChanged:Status::Changed;
    if(!p.originalLogin())return changed;
    if(p.companionMissing())return Status::Complete;
    if(!p.current())return retired;
    if(!p.candidateCompanion())return changed;
    if(!p.current())return retired;
    if(!p.deleteCompanion())return Status::CompanionDeleteFailed;
    return p.originalLogin()&&p.companionMissing()?Status::Complete:Status::CompanionDeleteUnconfirmed;
}

// Offline, bounded plan retained alongside the caller's captured original
// SharedPower permit. These adapters can validate a due migration without
// registering tasks. Actual persistence, registration and protected reading
// must be supplied by the owning maintenance entry, not by a worker or BAT.
struct PairDefinitions {
    ComPtr<ITaskDefinition> login,companion;
    Text loginXml,companionXml;
};
inline bool prepareNetworkPairDefinitions(ITaskService& service,ITaskDefinition& original,
        unsigned slot,VARIANT_BOOL enabled,PairDefinitions& output) noexcept {
    using boottask::systemlogonmigration::setEnabledAndReadXml;
    if(enabled!=VARIANT_FALSE&&enabled!=VARIANT_TRUE)return false;
    PairDefinitions local;
    local.login=prepareNetworkDefinition(service,original,slot,Action::Coordinated);
    local.companion=prepareNetworkDefinition(service,original,slot,Action::Demand);
    if(!local.login||!local.companion||!setEnabledAndReadXml(*local.login.Get(),enabled,local.loginXml)||
       !setEnabledAndReadXml(*local.companion.Get(),VARIANT_TRUE,local.companionXml)||
       local.loginXml.view().size()>65536||local.companionXml.view().size()>65536)return false;
    // RtssSchedulerText owns its BSTR and is not assignable by value.
    output.login.Swap(local.login);output.companion.Swap(local.companion);
    std::swap(output.loginXml.value,local.loginXml.value);std::swap(output.companionXml.value,local.companionXml.value);
    return true;
}

// Use only TASK_VALIDATE_ONLY. The caller can pass the exact target names to
// probe syntax without registering, updating, deleting or starting either task.
inline HRESULT validateNetworkPairXml(ITaskFolder& folder,const PairDefinitions& pair,
        BSTR loginName,BSTR companionName) noexcept {
    if(!pair.login||!pair.companion||!loginName||!*loginName||!companionName||!*companionName)return E_INVALIDARG;
    const VARIANT empty{};
    Text group{SysAllocString(L"S-1-5-32-545")};
    if(!group.value)return E_OUTOFMEMORY;
    VARIANT principal{};principal.vt=VT_BSTR;principal.bstrVal=group.value;
    const auto validateOne=[&](BSTR name,ITaskDefinition* definition){
        ComPtr<IRegisteredTask> instance;
        const HRESULT hr=folder.RegisterTaskDefinition(name,definition,TASK_VALIDATE_ONLY,
            principal,empty,TASK_LOGON_GROUP,empty,&instance);
        return hr==S_OK&&!instance?S_OK:FAILED(hr)?hr:E_UNEXPECTED;
    };
    const auto login=validateOne(loginName,pair.login.Get());
    return FAILED(login)?login:validateOne(companionName,pair.companion.Get());
}

struct NetworkPairBackupView {
    std::wstring_view loginName,companionName,originalXml,originalSecurity,loginXml,companionXml;
    VARIANT_BOOL originalEnabled=VARIANT_FALSE;
};
inline ComPtr<ITaskDefinition> rederiveNetworkPairBackup(ITaskService& service,unsigned slot,
        const NetworkPairBackupView& backup) noexcept {
    using boottask::systemlogonmigration::setEnabledAndReadXml;
    const auto bounded=[](std::wstring_view v){return !v.empty()&&v.size()<=65536&&v.find(L'\0')==v.npos;};
    if(slot>=slots.size()||backup.loginName!=slots[slot].name||backup.companionName!=slots[slot].demandName||
       !bounded(backup.originalXml)||!bounded(backup.originalSecurity)||!bounded(backup.loginXml)||!bounded(backup.companionXml))return {};
    Text xml{SysAllocStringLen(backup.originalXml.data(),static_cast<UINT>(backup.originalXml.size()))};
    ComPtr<ITaskDefinition> original;
    Text actual;
    ComPtr<ITaskSettings> settings;
    VARIANT_BOOL enabled{};
    if(!xml.value||FAILED(service.NewTask(0,&original))||!original||FAILED(original->put_XmlText(xml.value))||
       FAILED(original->get_XmlText(&actual.value))||actual.view()!=backup.originalXml||
       FAILED(original->get_Settings(&settings))||!settings||FAILED(settings->get_Enabled(&enabled))||enabled!=backup.originalEnabled)return {};
    PairDefinitions candidates;
    if(!prepareNetworkPairDefinitions(service,*original.Get(),slot,enabled,candidates)||
       candidates.loginXml.view()!=backup.loginXml||candidates.companionXml.view()!=backup.companionXml)return {};
    return original;
}
}
