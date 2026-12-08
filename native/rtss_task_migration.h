#pragma once
#include "boot_task_presence.h"
#include <functional>
#include <mutex>

namespace ymcc::boottask {
inline constexpr wchar_t kRtssLegacyGroup[]=L"S-1-5-32-545";
enum class RtssMigration { Unavailable, Retired, NotLegacy, Changed, UpdateFailed, CommittedUnconfirmed, Committed };
inline constexpr const char* rtssMigrationLabel(RtssMigration result) noexcept {
    switch(result){
    case RtssMigration::Retired:return "retired";
    case RtssMigration::NotLegacy:return "not-legacy";
    case RtssMigration::Changed:return "definition-changed";
    case RtssMigration::UpdateFailed:return "update-failed";
    case RtssMigration::CommittedUnconfirmed:return "committed-unconfirmed";
    case RtssMigration::Committed:return "committed";
    default:return "unavailable";
    }
}
inline constexpr bool rtssLegacyMigrationShape(RtssDefinition definition,TASK_LOGON_TYPE logon,
    TASK_RUNLEVEL_TYPE runLevel,std::wstring_view group,std::wstring_view delay,std::wstring_view triggerUser,
    VARIANT_BOOL wake,VARIANT_BOOL startWhenAvailable) noexcept {
    return definition==RtssDefinition::Legacy&&logon==TASK_LOGON_GROUP&&runLevel==TASK_RUNLEVEL_HIGHEST&&
        group==kRtssLegacyGroup&&delay==L"PT12S"&&triggerUser.empty()&&wake==VARIANT_FALSE&&startWhenAvailable==VARIANT_FALSE;
}
template<class Current,class StillOriginal,class Update,class Confirm>
RtssMigration commitRtssMigration(Current&& current,StillOriginal&& stillOriginal,Update&& update,Confirm&& confirm) {
    if(!current())return RtssMigration::Retired;
    if(!stillOriginal())return RtssMigration::Changed;
    if(!current())return RtssMigration::Retired;
    if(!update())return RtssMigration::UpdateFailed;
    // A revoked permit does not erase a successful scheduler commit. Readback
    // is observation only. Never re-register or roll back on uncertain return.
    return confirm()?RtssMigration::Committed:RtssMigration::CommittedUnconfirmed;
}
inline RtssMigration migrateRtssTaskAt(ITaskService& service,const wchar_t* folderName,const std::function<bool()>& current) {
    using Microsoft::WRL::ComPtr;
    if(!current())return RtssMigration::Retired;
    RtssSchedulerText folderPath{SysAllocString(folderName)},taskName{SysAllocString(kRtssTaskName)};
    if(!folderPath.value||!taskName.value)return RtssMigration::Unavailable;
    ComPtr<ITaskFolder> folder;
    HRESULT result=service.GetFolder(folderPath.value,&folder);
    if(rtssSchedulerMissing(result))return RtssMigration::NotLegacy;
    if(FAILED(result)||!folder)return RtssMigration::Unavailable;
    ComPtr<IRegisteredTask> task;
    result=folder->GetTask(taskName.value,&task);
    if(rtssSchedulerMissing(result))return RtssMigration::NotLegacy;
    if(FAILED(result)||!task)return RtssMigration::Unavailable;
    RtssTaskDetails details;
    const auto found=inspectRtssTask(*task.Get(),details);
    if(found.definition==RtssDefinition::Unknown)return RtssMigration::Unavailable;
    if(found.definition!=RtssDefinition::Legacy)return RtssMigration::NotLegacy;
    ComPtr<IPrincipal> principal;
    ComPtr<ITaskSettings> settings;
    TASK_LOGON_TYPE logon{};
    TASK_RUNLEVEL_TYPE runLevel{};
    VARIANT_BOOL wake=VARIANT_TRUE,available=VARIANT_TRUE;
    RtssSchedulerText group,delay,triggerUser,originalXml,security;
    constexpr LONG securityInformation=OWNER_SECURITY_INFORMATION|GROUP_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION;
    if(FAILED(details.definition->get_Principal(&principal))||!principal||FAILED(principal->get_LogonType(&logon))||
       FAILED(principal->get_RunLevel(&runLevel))||FAILED(principal->get_GroupId(&group.value))||
       FAILED(details.definition->get_Settings(&settings))||!settings||FAILED(settings->get_WakeToRun(&wake))||
       FAILED(settings->get_StartWhenAvailable(&available))||FAILED(details.logon->get_Delay(&delay.value))||
       FAILED(details.logon->get_UserId(&triggerUser.value)))return RtssMigration::Unavailable;
    if(!rtssLegacyMigrationShape(found.definition,logon,runLevel,group.view(),delay.view(),triggerUser.view(),wake,available))
        return RtssMigration::NotLegacy;
    if(FAILED(details.definition->get_XmlText(&originalXml.value))||originalXml.view().empty()||
       FAILED(task->GetSecurityDescriptor(securityInformation,&security.value))||security.view().empty())return RtssMigration::Unavailable;
    // Use the detached original task definition: preserve principal, trigger,
    // disabled flags and other settings instead of re-importing a template.
    RtssSchedulerText image{SysAllocString(kRtssOwnerImage)},args{SysAllocString(kRtssOwnerArguments)};
    if(!image.value||!args.value||FAILED(details.exec->put_Path(image.value))||FAILED(details.exec->put_Arguments(args.value))||
       FAILED(settings->put_MultipleInstances(TASK_INSTANCES_IGNORE_NEW))||FAILED(settings->put_AllowHardTerminate(VARIANT_FALSE))||
       FAILED(settings->put_Enabled(details.taskEnabled)))return RtssMigration::Unavailable;
    const auto stillOriginal=[&]{
        ComPtr<IRegisteredTask> fresh;
        ComPtr<ITaskDefinition> freshDefinition;
        RtssSchedulerText xml,acl;
        VARIANT_BOOL enabled=VARIANT_FALSE;
        return SUCCEEDED(folder->GetTask(taskName.value,&fresh))&&fresh&&SUCCEEDED(fresh->get_Definition(&freshDefinition))&&
            freshDefinition&&SUCCEEDED(freshDefinition->get_XmlText(&xml.value))&&
            xml.view()==originalXml.view()&&SUCCEEDED(fresh->get_Enabled(&enabled))&&enabled==details.taskEnabled&&
            SUCCEEDED(fresh->GetSecurityDescriptor(securityInformation,&acl.value))&&acl.view()==security.view();
    };
    const auto update=[&]{
        VARIANT user{},password{},sddl{};
        user.vt=VT_BSTR;user.bstrVal=group.value;
        sddl.vt=VT_BSTR;sddl.bstrVal=security.value;
        ComPtr<IRegisteredTask> registered;
        return SUCCEEDED(folder->RegisterTaskDefinition(taskName.value,details.definition.Get(),
            TASK_UPDATE|TASK_DONT_ADD_PRINCIPAL_ACE|TASK_IGNORE_REGISTRATION_TRIGGERS,
            user,password,TASK_LOGON_GROUP,sddl,&registered));
    };
    const auto confirm=[&]{
        ComPtr<IRegisteredTask> fresh;
        if(FAILED(folder->GetTask(taskName.value,&fresh))||!fresh)return false;
        RtssTaskDetails actual;
        RtssSchedulerText acl;
        return inspectRtssTask(*fresh.Get(),actual).definition==RtssDefinition::Coordinated&&
            actual.taskEnabled==details.taskEnabled&&actual.triggerEnabled==details.triggerEnabled&&
            SUCCEEDED(fresh->GetSecurityDescriptor(securityInformation,&acl.value))&&acl.view()==security.view();
    };
    return commitRtssMigration(current,stillOriginal,update,confirm);
}
struct RtssMigrationPair {RtssMigration canonical=RtssMigration::Unavailable,root=RtssMigration::Unavailable;};
inline std::mutex rtssTaskRegistrationGate;
inline RtssMigrationPair migrateRtssTasks(const std::function<bool()>& current) {
    std::lock_guard lock(rtssTaskRegistrationGate);
    if(!current())return {RtssMigration::Retired,RtssMigration::Retired};
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return {};
    struct Apartment {bool owned;~Apartment(){if(owned)CoUninitialize();}} apartment{SUCCEEDED(initialized)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       FAILED(service->Connect(empty,empty,empty,empty)))return {};
    return {migrateRtssTaskAt(*service.Get(),kRtssTaskFolder,current),migrateRtssTaskAt(*service.Get(),L"\\",current)};
}
// Build a fixed, detached task definition. Do not let the scheduler reopen a
// bundled XML that could still be the pre-update direct-RTSS action.
inline bool createRtssTask(const std::function<bool()>& current) {
    using Microsoft::WRL::ComPtr;
    std::lock_guard lock(rtssTaskRegistrationGate);
    if(!current())return false;
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return false;
    struct Apartment {bool owned;~Apartment(){if(owned)CoUninitialize();}} apartment{SUCCEEDED(initialized)};
    ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       FAILED(service->Connect(empty,empty,empty,empty)))return false;
    ComPtr<ITaskDefinition> definition;
    ComPtr<IPrincipal> principal;
    ComPtr<ITaskSettings> settings;
    ComPtr<ITriggerCollection> triggers;
    ComPtr<ITrigger> trigger;
    ComPtr<ILogonTrigger> logon;
    ComPtr<IActionCollection> actions;
    ComPtr<IAction> action;
    ComPtr<IExecAction> exec;
    RtssSchedulerText group{SysAllocString(kRtssLegacyGroup)},delay{SysAllocString(L"PT12S")},
        noLimit{SysAllocString(L"PT0S")},image{SysAllocString(kRtssOwnerImage)},arguments{SysAllocString(kRtssOwnerArguments)},
        folderName{SysAllocString(kRtssTaskFolder)},taskName{SysAllocString(kRtssTaskName)},rootName{SysAllocString(L"\\")};
    if(!group.value||!delay.value||!noLimit.value||!image.value||!arguments.value||!folderName.value||!taskName.value||!rootName.value||
       FAILED(service->NewTask(0,&definition))||!definition||FAILED(definition->get_Principal(&principal))||!principal||
       FAILED(principal->put_GroupId(group.value))||FAILED(principal->put_LogonType(TASK_LOGON_GROUP))||
       FAILED(principal->put_RunLevel(TASK_RUNLEVEL_HIGHEST))||FAILED(definition->get_Settings(&settings))||!settings||
       FAILED(settings->put_MultipleInstances(TASK_INSTANCES_IGNORE_NEW))||FAILED(settings->put_AllowHardTerminate(VARIANT_FALSE))||
       FAILED(settings->put_WakeToRun(VARIANT_FALSE))||FAILED(settings->put_StartWhenAvailable(VARIANT_FALSE))||
       FAILED(settings->put_DisallowStartIfOnBatteries(VARIANT_FALSE))||FAILED(settings->put_StopIfGoingOnBatteries(VARIANT_FALSE))||
       FAILED(settings->put_AllowDemandStart(VARIANT_TRUE))||FAILED(settings->put_Hidden(VARIANT_TRUE))||
       FAILED(settings->put_Enabled(VARIANT_TRUE))||FAILED(settings->put_ExecutionTimeLimit(noLimit.value))||
       FAILED(settings->put_Priority(5))||FAILED(definition->get_Triggers(&triggers))||!triggers||
       FAILED(triggers->Create(TASK_TRIGGER_LOGON,&trigger))||!trigger||FAILED(trigger.As(&logon))||!logon||
       FAILED(logon->put_Delay(delay.value))||FAILED(logon->put_Enabled(VARIANT_TRUE))||
       FAILED(definition->get_Actions(&actions))||!actions||FAILED(actions->Create(TASK_ACTION_EXEC,&action))||!action||
       FAILED(action.As(&exec))||!exec||FAILED(exec->put_Path(image.value))||FAILED(exec->put_Arguments(arguments.value)))return false;
    ComPtr<ITaskFolder> folder;
    const HRESULT folderResult=service->GetFolder(folderName.value,&folder);
    if(rtssSchedulerMissing(folderResult)){
        ComPtr<ITaskFolder> root;
        if(FAILED(service->GetFolder(rootName.value,&root))||!root||!current())return false;
        // The folder is a separate, empty container, never a launch. No write
        // under it is attempted after the original publication retires.
        RtssSchedulerText leaf{SysAllocString(kRtssTaskFolder+1)};
        if(!leaf.value||!current()||FAILED(root->CreateFolder(leaf.value,empty,&folder)))return false;
    }else if(FAILED(folderResult))return false;
    if(!folder||!current())return false;
    VARIANT user{};user.vt=VT_BSTR;user.bstrVal=group.value;
    ComPtr<IRegisteredTask> registered;
    // TASK_CREATE refuses a concurrently created foreign definition.
    return SUCCEEDED(folder->RegisterTaskDefinition(taskName.value,definition.Get(),
        TASK_CREATE|TASK_IGNORE_REGISTRATION_TRIGGERS,user,empty,TASK_LOGON_GROUP,empty,&registered));
}
}
