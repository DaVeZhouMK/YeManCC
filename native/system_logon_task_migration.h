#pragma once
#include "system_logon_task_presence.h"
#include <mutex>

namespace ymcc::boottask {
enum class SystemLogonMigration {
    Unavailable, NotLegacy, InvalidBackup, Retired, BackupFailed, Changed, UpdateFailed, CommittedUnconfirmed, Committed
};

// A successful scheduler response is not erased by later power revocation.
// The backup must be durable before submission; restoration is a separate operation.
template<class Current,class Backup,class MatchOriginal,class Update,class Confirm>
SystemLogonMigration commitSystemLogonMigration(Current&& current, Backup&& backup,
        MatchOriginal&& matchOriginal, Update&& update, Confirm&& confirm) {
    using Status=SystemLogonMigration;
    if(!current())return Status::Retired;
    if(!backup())return Status::BackupFailed;
    if(!current())return Status::Retired;
    if(!matchOriginal())return Status::Changed;
    if(!current())return Status::Retired;
    if(!update())return Status::UpdateFailed;
    return confirm()?Status::Committed:Status::CommittedUnconfirmed;
}

namespace systemlogonmigration {
inline constexpr LONG securityInformation=OWNER_SECURITY_INFORMATION|GROUP_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION;
inline constexpr LONG updateFlags=TASK_UPDATE|TASK_DONT_ADD_PRINCIPAL_ACE|TASK_IGNORE_REGISTRATION_TRIGGERS;
inline std::mutex registrationGate;
struct Snapshot {
    Microsoft::WRL::ComPtr<ITaskDefinition> definition;
    RtssSchedulerText xml,security;
    VARIANT_BOOL enabled=VARIANT_FALSE;

    HRESULT read(ITaskFolder& folder,BSTR name) noexcept {
        Microsoft::WRL::ComPtr<IRegisteredTask> task;
        const auto hr=folder.GetTask(name,&task);
        if(FAILED(hr))return hr;
        if(!task||FAILED(task->get_Definition(&definition))||!definition||
           FAILED(definition->get_XmlText(&xml.value))||xml.view().empty()||
           FAILED(task->get_Enabled(&enabled))||
           FAILED(task->GetSecurityDescriptor(securityInformation,&security.value))||security.view().empty())return E_FAIL;
        return S_OK;
    }
};

inline bool matches(ITaskFolder& folder,BSTR name,std::wstring_view xml,
        std::wstring_view security,VARIANT_BOOL enabled) noexcept {
    Snapshot fresh;
    return SUCCEEDED(fresh.read(folder,name))&&fresh.xml.view()==xml&&
        fresh.enabled==enabled&&fresh.security.view()==security;
}

inline bool updateExisting(ITaskFolder& folder,BSTR name,ITaskDefinition& definition,BSTR security) noexcept {
    RtssSchedulerText system{SysAllocString(L"S-1-5-18")};
    if(!system.value)return false;
    VARIANT user{},password{},sddl{};
    user.vt=VT_BSTR;user.bstrVal=system.value;
    sddl.vt=VT_BSTR;sddl.bstrVal=security;
    Microsoft::WRL::ComPtr<IRegisteredTask> registered;
    return SUCCEEDED(folder.RegisterTaskDefinition(name,&definition,updateFlags,
        user,password,TASK_LOGON_SERVICE_ACCOUNT,sddl,&registered));
}

inline bool setEnabledAndReadXml(ITaskDefinition& definition,VARIANT_BOOL enabled,RtssSchedulerText& xml) noexcept {
    Microsoft::WRL::ComPtr<ITaskSettings> settings;
    return SUCCEEDED(definition.get_Settings(&settings))&&settings&&SUCCEEDED(settings->put_Enabled(enabled))&&
        SUCCEEDED(definition.get_XmlText(&xml.value))&&!xml.view().empty();
}
}

// Only an already-qualified installation owner may call this. `current`
// rechecks its installation qualification and the original sleep publication;
// it must not substitute a later Ready. `backup` persists the exact preimage.
// Task Scheduler has no compare-and-swap operation: the fresh read prevents
// overwriting known changes, not an external edit between read and submission.
template<class Current,class Backup>
SystemLogonMigration migrateSystemLogonTaskAt(ITaskService& service,bool root,SystemLogonTask task,
        Current&& current,Backup&& backup) {
    using Microsoft::WRL::ComPtr;
    using Status=SystemLogonMigration;
    using namespace systemlogonmigration;
    std::lock_guard lock(registrationGate);
    if(!current())return Status::Retired;
    const wchar_t* folderName=root?L"\\":kRtssTaskFolder;
    const auto& identity=task==SystemLogonTask::Desktop?desktopLogonTask:memoryLogonTask;
    RtssSchedulerText path{SysAllocString(folderName)},name{SysAllocString(identity.name)};
    if(!path.value||!name.value)return Status::Unavailable;
    ComPtr<ITaskFolder> folder;
    const auto open=service.GetFolder(path.value,&folder);
    if(rtssSchedulerMissing(open))return Status::NotLegacy;
    if(FAILED(open)||!folder)return Status::Unavailable;
    Snapshot original;
    const auto read=original.read(*folder.Get(),name.value);
    if(rtssSchedulerMissing(read))return Status::NotLegacy;
    if(FAILED(read))return Status::Unavailable;
    const auto before=inspectSystemLogonDefinition(*original.definition.Get(),identity,original.enabled);
    if(before.definition==SystemTaskDefinition::Unknown)return Status::Unavailable;
    if(before.definition!=SystemTaskDefinition::Legacy)return Status::NotLegacy;
    const auto replacement=prepareSystemLogonReplacement(service,*original.definition.Get(),identity,original.enabled);
    RtssSchedulerText replacementXml;
    if(!replacement||!setEnabledAndReadXml(*replacement.Get(),original.enabled,replacementXml))return Status::Unavailable;
    const auto matchOriginal=[&]{return matches(*folder.Get(),name.value,original.xml.view(),original.security.view(),original.enabled);};
    const auto update=[&]{return updateExisting(*folder.Get(),name.value,*replacement.Get(),original.security.value);};
    const auto confirm=[&]{return matches(*folder.Get(),name.value,replacementXml.view(),original.security.view(),original.enabled);};
    return commitSystemLogonMigration(current,[&]{
        return backup(path.view(),name.view(),original.xml.view(),original.security.view(),original.enabled,replacementXml.view());
    },matchOriginal,update,confirm);
}

struct SystemLogonMigrationBackupView {
    std::wstring_view folder,name,originalXml,security,replacementXml;
    VARIANT_BOOL enabled=VARIANT_FALSE;
};

// This checks binding and task definitions, not on-disk backup authenticity.
// Only a protected, local backup reader may supply backup data to restoration.
inline Microsoft::WRL::ComPtr<ITaskDefinition> prepareSystemLogonRollback(ITaskService& service,
        bool root,SystemLogonTask task,const SystemLogonMigrationBackupView& backup) noexcept {
    using namespace systemlogonmigration;
    using Microsoft::WRL::ComPtr;
    const auto& identity=task==SystemLogonTask::Desktop?desktopLogonTask:memoryLogonTask;
    if(backup.folder!=(root?L"\\":kRtssTaskFolder)||backup.name!=identity.name||
       (backup.enabled!=VARIANT_TRUE&&backup.enabled!=VARIANT_FALSE)||backup.originalXml.empty()||
       backup.security.empty()||backup.replacementXml.empty()||backup.originalXml.size()>65536||
       backup.replacementXml.size()>65536||backup.security.size()>65536||
       backup.originalXml.find(L'\0')!=std::wstring_view::npos||backup.security.find(L'\0')!=std::wstring_view::npos)return {};
    RtssSchedulerText xml{SysAllocStringLen(backup.originalXml.data(),static_cast<UINT>(backup.originalXml.size()))};
    ComPtr<ITaskDefinition> original;
    if(!xml.value||FAILED(service.NewTask(0,&original))||!original||FAILED(original->put_XmlText(xml.value)))return {};
    ComPtr<ITaskSettings> settings;
    VARIANT_BOOL storedEnabled=VARIANT_FALSE;
    if(FAILED(original->get_Settings(&settings))||!settings||FAILED(settings->get_Enabled(&storedEnabled))||
       storedEnabled!=backup.enabled)return {};
    const auto replacement=prepareSystemLogonReplacement(service,*original.Get(),identity,backup.enabled);
    RtssSchedulerText rederived,originalXml;
    if(!replacement||!setEnabledAndReadXml(*replacement.Get(),backup.enabled,rederived)||rederived.view()!=backup.replacementXml||
       FAILED(original->get_XmlText(&originalXml.value))||originalXml.view()!=backup.originalXml)return {};
    return original;
}

// Deliberate rollback only, under a newly submitted, still-current permit.
// Do not attach this to an update failure, or use a later Ready to retry it.
template<class Current>
SystemLogonMigration rollbackSystemLogonTaskAt(ITaskService& service,bool root,SystemLogonTask task,
        const SystemLogonMigrationBackupView& backup,Current&& current) {
    using namespace systemlogonmigration;
    using Status=SystemLogonMigration;
    using Microsoft::WRL::ComPtr;
    std::lock_guard lock(registrationGate);
    if(!current())return Status::Retired;
    const auto original=prepareSystemLogonRollback(service,root,task,backup);
    if(!original)return Status::InvalidBackup;
    const auto& identity=task==SystemLogonTask::Desktop?desktopLogonTask:memoryLogonTask;
    RtssSchedulerText path{SysAllocString(root?L"\\":kRtssTaskFolder)},name{SysAllocString(identity.name)},
        security{SysAllocStringLen(backup.security.data(),static_cast<UINT>(backup.security.size()))};
    if(!path.value||!name.value||!security.value)return Status::Unavailable;
    ComPtr<ITaskFolder> folder;
    const auto open=service.GetFolder(path.value,&folder);
    if(rtssSchedulerMissing(open))return Status::Changed;
    if(FAILED(open)||!folder)return Status::Unavailable;
    return commitSystemLogonMigration(current,[]{return true;},[&]{
        return matches(*folder.Get(),name.value,backup.replacementXml,backup.security,backup.enabled);
    },[&]{return updateExisting(*folder.Get(),name.value,*original.Get(),security.value);},[&]{
        return matches(*folder.Get(),name.value,backup.originalXml,backup.security,backup.enabled);
    });
}
}
