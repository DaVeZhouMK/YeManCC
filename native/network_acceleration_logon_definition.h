#pragma once
#include "system_logon_task_presence.h"
#include <array>

namespace ymcc::networklogon {
struct Slot {
    const wchar_t* name;
    const wchar_t* cliArguments;
    const wchar_t* ownerArguments;
    const wchar_t* demandName;
    const wchar_t* demandUri;
    const wchar_t* demandMode;
    const wchar_t* demandArguments;
};
// Keep preferred V15 first; none of the arguments or paths come from a caller.
inline constexpr std::array<Slot,2> slots{{
    {L"Steamcommunity302 V15",L"--start-service",L"--network-logon-v15",L"YeManCC-NetworkWake-V15",LR"(\YeManCC-NetworkWake-V15)",L"--network-wake-v15",L"--network-wake-v15 --network-wake-ticket=$(Arg0)"},
    {L"Steamcommunity_302",L"",L"--network-logon-legacy",L"YeManCC-NetworkWake-Legacy",LR"(\YeManCC-NetworkWake-Legacy)",L"--network-wake-legacy",L"--network-wake-legacy --network-wake-ticket=$(Arg0)"},
}};
inline constexpr wchar_t cliImage[]=LR"(C:\SOFT\steamcommunity\steamcommunity_302.cli.exe)";
inline constexpr wchar_t cliDirectory[]=LR"(C:\SOFT\steamcommunity)";
inline constexpr wchar_t ownerDirectory[]=LR"(C:\SOFT\YeMan\YeManCC)";
// The main YMCC manifest requires elevation. A Users-group task must instead
// retain the scheduler's original primary token in an asInvoker image.
inline constexpr wchar_t workerImage[]=LR"(C:\SOFT\YeMan\YeManCC\YMCCNetworkLogonWorker.exe)";
using Text=boottask::RtssSchedulerText;
using Microsoft::WRL::ComPtr;
enum class Action { Legacy, Coordinated, Demand };

inline constexpr std::wstring_view trim(std::wstring_view value) noexcept {
    const auto first=value.find_first_not_of(L" \t\r\n");
    if(first==value.npos)return {};
    return value.substr(first,value.find_last_not_of(L" \t\r\n")-first+1);
}
inline constexpr std::wstring_view imageText(std::wstring_view value) noexcept {
    value=trim(value);
    if(value.size()>=2&&value.front()==L'"'&&value.back()==L'"')return value.substr(1,value.size()-2);
    return value;
}

struct TaskAction {
    ComPtr<IExecAction> exec;
    ComPtr<ITaskSettings> settings;
    ComPtr<IActionCollection> actions;
};
inline HRESULT validate(ITaskDefinition& definition,unsigned slot,Action expected,TaskAction* details=nullptr) noexcept {
    if(slot>=slots.size())return E_INVALIDARG;
    constexpr HRESULT foreign=HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
    TaskAction candidate;
    HRESULT hr=definition.get_Settings(&candidate.settings);
    if(FAILED(hr)||!candidate.settings)return FAILED(hr)?hr:E_UNEXPECTED;
    TASK_INSTANCES_POLICY instances{};
    if(FAILED(hr=candidate.settings->get_MultipleInstances(&instances)))return hr;
    VARIANT_BOOL demand{};
    if(FAILED(hr=candidate.settings->get_AllowDemandStart(&demand)))return hr;
    const bool demandOnly=expected==Action::Demand;
    if(demandOnly){
        ComPtr<IRegistrationInfo> info;
        Text uri;
        if(FAILED(hr=definition.get_RegistrationInfo(&info))||!info)return FAILED(hr)?hr:E_UNEXPECTED;
        if(FAILED(hr=info->get_URI(&uri.value)))return hr;
        if(uri.view()!=slots[slot].demandUri)return foreign;
    }
    // A coordinated login task must not accept a keyless Scheduler Run.
    if(instances!=TASK_INSTANCES_IGNORE_NEW||demand!=(expected==Action::Coordinated?VARIANT_FALSE:VARIANT_TRUE))return foreign;
    ComPtr<ITriggerCollection> triggers;
    LONG count=0;
    if(FAILED(hr=definition.get_Triggers(&triggers))||!triggers)return FAILED(hr)?hr:E_UNEXPECTED;
    if(FAILED(hr=triggers->get_Count(&count)))return hr;
    if(count!=(demandOnly?0:1))return foreign;
    if(!demandOnly){
        ComPtr<ITrigger> trigger;
        if(FAILED(hr=triggers->get_Item(1,&trigger))||!trigger)return FAILED(hr)?hr:E_UNEXPECTED;
        TASK_TRIGGER_TYPE2 triggerType{};
        VARIANT_BOOL triggerEnabled{};
        if(FAILED(hr=trigger->get_Type(&triggerType))||FAILED(hr=trigger->get_Enabled(&triggerEnabled)))return hr;
        if(triggerType!=TASK_TRIGGER_LOGON||triggerEnabled!=VARIANT_TRUE)return foreign;
    }
    if(FAILED(hr=definition.get_Actions(&candidate.actions))||!candidate.actions)return FAILED(hr)?hr:E_UNEXPECTED;
    if(FAILED(hr=candidate.actions->get_Count(&count)))return hr;
    if(count!=1)return foreign;
    ComPtr<IAction> action;
    if(FAILED(hr=candidate.actions->get_Item(1,&action))||!action)return FAILED(hr)?hr:E_UNEXPECTED;
    TASK_ACTION_TYPE type{};
    if(FAILED(hr=action->get_Type(&type)))return hr;
    if(type!=TASK_ACTION_EXEC)return foreign;
    if(FAILED(hr=action.As(&candidate.exec))||!candidate.exec)return FAILED(hr)?hr:E_UNEXPECTED;
    Text image,args,cwd;
    if(FAILED(hr=candidate.exec->get_Path(&image.value))||FAILED(hr=candidate.exec->get_Arguments(&args.value))||
       FAILED(hr=candidate.exec->get_WorkingDirectory(&cwd.value)))return hr;
    const auto& identity=slots[slot];
    using boottask::sameRtssActionText;
    const bool legacy=expected==Action::Legacy;
    if(!sameRtssActionText(imageText(image.view()),legacy?cliImage:workerImage)||
       trim(args.view())!=(legacy?identity.cliArguments:demandOnly?identity.demandArguments:identity.ownerArguments)||
       !sameRtssActionText(trim(cwd.view()),legacy?cliDirectory:ownerDirectory))return foreign;
    if(details)*details=std::move(candidate);
    return S_OK;
}

// Narrower than ordinary task discovery: never convert a different principal,
// wake-capable task, or delayed catch-up configuration just because its image matches.
inline bool migrationShape(ITaskDefinition& definition,const TaskAction& action) noexcept {
    ComPtr<IPrincipal> principal;
    Text context,id,group,user;
    TASK_LOGON_TYPE logon{};
    TASK_RUNLEVEL_TYPE runLevel{};
    VARIANT_BOOL wake=VARIANT_TRUE,catchup=VARIANT_TRUE;
    return SUCCEEDED(definition.get_Principal(&principal))&&principal&&
        SUCCEEDED(action.actions->get_Context(&context.value))&&SUCCEEDED(principal->get_Id(&id.value))&&
        !id.view().empty()&&context.view()==id.view()&&SUCCEEDED(principal->get_GroupId(&group.value))&&
        SUCCEEDED(principal->get_UserId(&user.value))&&user.view().empty()&&boottask::localBuiltinUsersGroup(group.view())&&
        SUCCEEDED(principal->get_LogonType(&logon))&&logon==TASK_LOGON_GROUP&&
        SUCCEEDED(principal->get_RunLevel(&runLevel))&&runLevel==TASK_RUNLEVEL_HIGHEST&&
        SUCCEEDED(action.settings->get_WakeToRun(&wake))&&wake==VARIANT_FALSE&&
        SUCCEEDED(action.settings->get_StartWhenAvailable(&catchup))&&catchup==VARIANT_FALSE;
}

// Runtime discovery accepts both exact, slot-bound forms. Broader migration
// checks are required for the coordinated worker even when only reading it.
inline HRESULT classify(ITaskDefinition& definition,unsigned slot,Action& kind) noexcept {
    const auto legacy=validate(definition,slot,Action::Legacy);
    if(SUCCEEDED(legacy)){kind=Action::Legacy;return S_OK;}
    if(legacy!=HRESULT_FROM_WIN32(ERROR_INVALID_DATA))return legacy;
    TaskAction qualified;
    const auto worker=validate(definition,slot,Action::Coordinated,&qualified);
    if(FAILED(worker))return worker;
    if(!migrationShape(definition,qualified))return HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
    kind=Action::Coordinated;
    return S_OK;
}

// Do not skip an enabled preferred slot when its action cannot consume the
// original request. The no-slot result must never be used as an array index.
inline constexpr unsigned preferredEnabledSlot(unsigned enabled) noexcept {
    return enabled&1u?0u:enabled&2u?1u:static_cast<unsigned>(slots.size());
}

// The classifying caller must match the registered name against this slot's demandName.
inline bool ownedDemandDefinition(ITaskDefinition& definition,unsigned slot) noexcept {
    TaskAction verified;
    return SUCCEEDED(validate(definition,slot,Action::Demand,&verified))&&migrationShape(definition,verified);
}

// Detached COM only: no registration, ACL mutation or task execution.
inline ComPtr<ITaskDefinition> prepareNetworkDefinition(ITaskService& service,ITaskDefinition& source,
    unsigned slot,Action target) noexcept {
    if(target!=Action::Coordinated&&target!=Action::Demand)return {};
    const bool demandOnly=target==Action::Demand;
    TaskAction before;
    if(FAILED(validate(source,slot,Action::Legacy,&before))||!migrationShape(source,before))return {};
    Text sourceXml;
    ComPtr<ITaskDefinition> candidate;
    if(FAILED(source.get_XmlText(&sourceXml.value))||sourceXml.view().empty()||sourceXml.view().size()>65536||
       FAILED(service.NewTask(0,&candidate))||!candidate||FAILED(candidate->put_XmlText(sourceXml.value)))return {};
    TaskAction change;
    if(FAILED(validate(*candidate.Get(),slot,Action::Legacy,&change)))return {};
    if(demandOnly){
        ComPtr<ITriggerCollection> triggers;
        ComPtr<IRegistrationInfo> info;
        Text uri{SysAllocString(slots[slot].demandUri)};
        if(!uri.value||FAILED(candidate->get_Triggers(&triggers))||!triggers||FAILED(triggers->Clear())||
           FAILED(candidate->get_RegistrationInfo(&info))||!info||FAILED(info->put_URI(uri.value))||
           FAILED(change.settings->put_Enabled(VARIANT_TRUE)))return {};
        // The triggerless companion is not a user preference. Native checks
        // the enabled login slot before issuing the key and again at Confirm.
    }else if(FAILED(change.settings->put_AllowDemandStart(VARIANT_FALSE)))return {};
    Text image{SysAllocString(workerImage)},args{SysAllocString(demandOnly?slots[slot].demandArguments:slots[slot].ownerArguments)},
        cwd{SysAllocString(ownerDirectory)};
    if(!image.value||!args.value||!cwd.value||FAILED(change.exec->put_Path(image.value))||
       FAILED(change.exec->put_Arguments(args.value))||FAILED(change.exec->put_WorkingDirectory(cwd.value)))return {};
    TaskAction after;
    if(FAILED(validate(*candidate.Get(),slot,target,&after))||!migrationShape(*candidate.Get(),after))return {};
    return candidate;
}
inline ComPtr<ITaskDefinition> prepareReplacement(ITaskService& service,ITaskDefinition& source,unsigned slot) noexcept {
    return prepareNetworkDefinition(service,source,slot,Action::Coordinated);
}
}
