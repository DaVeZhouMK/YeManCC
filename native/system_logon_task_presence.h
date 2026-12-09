#pragma once
#include "boot_task_presence.h"

namespace ymcc::boottask {
enum class SystemLogonTask { Desktop, Memory };
enum class SystemTaskDefinition { Unknown, Missing, Foreign, Legacy, Coordinated };
struct SystemTaskObservation {
    SystemTaskDefinition definition=SystemTaskDefinition::Unknown;
    bool taskEnabled=false,triggerEnabled=false;
};
struct SystemTaskIdentity {
    const wchar_t* name;
    const wchar_t* image;
    const wchar_t* delay;
    TASK_INSTANCES_POLICY instances;
    const wchar_t* workerArgument;
    bool systemAccount=true;
};
inline constexpr SystemTaskIdentity desktopLogonTask{L"桌面模式-开机设置为桌面模式",
    LR"(C:\SOFT\YeMan\PowerControl\还原成非平板模式.vbs)",L"PT10S",TASK_INSTANCES_STOP_EXISTING,L"--system-logon-desktop"};
inline constexpr SystemTaskIdentity memoryLogonTask{L"内存-开机自动内存清理并关闭",
    LR"(C:\SOFT\YeMan\PowerControl\MG-AUTO\清理内存.bat)",L"PT12S",TASK_INSTANCES_IGNORE_NEW,L"--system-logon-memory"};
inline constexpr SystemTaskIdentity energyStarLogonTask{L"节能-能源之星",
    LR"(C:\SOFT\energyStar\EnergyStar.vbs)",L"PT8S",TASK_INSTANCES_STOP_EXISTING,nullptr,false};
inline constexpr wchar_t systemLogonWorkerImage[]=LR"(C:\SOFT\YeMan\YeManCC\YeManCC.exe)";
inline constexpr const char* systemTaskDefinitionLabel(SystemTaskDefinition value) noexcept {
    switch(value){
    case SystemTaskDefinition::Missing:return "missing";
    case SystemTaskDefinition::Foreign:return "foreign";
    case SystemTaskDefinition::Legacy:return "legacy";
    case SystemTaskDefinition::Coordinated:return "coordinated";
    default:return "unknown";
    }
}
inline bool systemTaskPrincipalName(std::wstring_view value) noexcept {
    return sameRtssActionText(value,L"S-1-5-18")||sameRtssActionText(value,LR"(NT AUTHORITY\SYSTEM)")||
           sameRtssActionText(value,L"SYSTEM");
}
inline bool localBuiltinUsersGroup(std::wstring_view value) noexcept {
    if(value==L"S-1-5-32-545")return true;
    if(value.empty()||value.size()>255)return false;
    // Task Scheduler may return the localized display name instead of the SID.
    // Look up only the fixed local well-known SID, never an arbitrary principal.
    alignas(DWORD) unsigned char sid[SECURITY_MAX_SID_SIZE]{};
    DWORD sidSize=sizeof sid;
    wchar_t account[256]{},domain[256]{};
    DWORD accountSize=256,domainSize=256;
    SID_NAME_USE use{};
    if(!CreateWellKnownSid(WinBuiltinUsersSid,nullptr,sid,&sidSize)||
       !LookupAccountSidW(nullptr,sid,account,&accountSize,domain,&domainSize,&use)||
       !account[0]||use!=SidTypeAlias)return false;
    const auto slash=value.find(L'\\');
    if(slash==std::wstring_view::npos)return sameRtssActionText(value,account);
    return domain[0]&&sameRtssActionText(value.substr(0,slash),domain)&&sameRtssActionText(value.substr(slash+1),account);
}
inline SystemTaskObservation inspectSystemLogonDefinition(ITaskDefinition& definition,
        const SystemTaskIdentity& expected,VARIANT_BOOL taskEnabled) noexcept {
    using Microsoft::WRL::ComPtr;
    ComPtr<IActionCollection> actions;
    ComPtr<ITriggerCollection> triggers;
    ComPtr<IPrincipal> principal;
    ComPtr<ITaskSettings> settings;
    LONG actionCount=0,triggerCount=0;
    if(FAILED(definition.get_Actions(&actions))||!actions||FAILED(actions->get_Count(&actionCount))||
       FAILED(definition.get_Triggers(&triggers))||!triggers||FAILED(triggers->get_Count(&triggerCount))||
       FAILED(definition.get_Principal(&principal))||!principal||FAILED(definition.get_Settings(&settings))||!settings)return {};
    if(actionCount!=1||triggerCount!=1)return {SystemTaskDefinition::Foreign};
    ComPtr<IAction> action;
    ComPtr<ITrigger> trigger;
    TASK_ACTION_TYPE actionType{};
    TASK_TRIGGER_TYPE2 triggerType{};
    if(FAILED(actions->get_Item(1,&action))||!action||FAILED(action->get_Type(&actionType))||
       FAILED(triggers->get_Item(1,&trigger))||!trigger||FAILED(trigger->get_Type(&triggerType)))return {};
    if(actionType!=TASK_ACTION_EXEC||triggerType!=TASK_TRIGGER_LOGON)return {SystemTaskDefinition::Foreign};
    ComPtr<IExecAction> exec;
    ComPtr<ILogonTrigger> logon;
    ComPtr<IRepetitionPattern> repetition;
    RtssSchedulerText image,args,cwd,context,principalId,user,group,delay,triggerUser,start,end,interval,duration;
    TASK_LOGON_TYPE logonType{};
    TASK_RUNLEVEL_TYPE runLevel{};
    TASK_INSTANCES_POLICY instances{};
    VARIANT_BOOL triggerEnabled{},wake{},startWhenAvailable{},idleOnly{},networkOnly{},repeatStop{};
    if(FAILED(action.As(&exec))||!exec||FAILED(trigger.As(&logon))||!logon||
       FAILED(exec->get_Path(&image.value))||FAILED(exec->get_Arguments(&args.value))||
       FAILED(exec->get_WorkingDirectory(&cwd.value))||FAILED(actions->get_Context(&context.value))||
       FAILED(principal->get_Id(&principalId.value))||FAILED(principal->get_UserId(&user.value))||
       FAILED(principal->get_GroupId(&group.value))||FAILED(principal->get_LogonType(&logonType))||
       FAILED(principal->get_RunLevel(&runLevel))||FAILED(logon->get_UserId(&triggerUser.value))||
       FAILED(logon->get_Delay(&delay.value))||FAILED(trigger->get_Enabled(&triggerEnabled))||
       FAILED(trigger->get_StartBoundary(&start.value))||FAILED(trigger->get_EndBoundary(&end.value))||
       FAILED(trigger->get_Repetition(&repetition))||!repetition||FAILED(repetition->get_Interval(&interval.value))||
       FAILED(repetition->get_Duration(&duration.value))||FAILED(repetition->get_StopAtDurationEnd(&repeatStop))||
       FAILED(settings->get_MultipleInstances(&instances))||FAILED(settings->get_WakeToRun(&wake))||
       FAILED(settings->get_StartWhenAvailable(&startWhenAvailable))||FAILED(settings->get_RunOnlyIfIdle(&idleOnly))||
       FAILED(settings->get_RunOnlyIfNetworkAvailable(&networkOnly)))return {};
    const bool legacy=sameRtssActionText(image.view(),expected.image)&&args.view().empty();
    const bool coordinated=expected.workerArgument&&sameRtssActionText(image.view(),systemLogonWorkerImage)&&
        args.view()==expected.workerArgument;
    const bool exactPrincipal=expected.systemAccount?
        systemTaskPrincipalName(user.view())&&group.view().empty()&&logonType==TASK_LOGON_SERVICE_ACCOUNT:
        user.view().empty()&&localBuiltinUsersGroup(group.view())&&logonType==TASK_LOGON_GROUP;
    if((!legacy&&!coordinated)||!cwd.view().empty()||
       context.view()!=L"Author"||principalId.view()!=context.view()||!exactPrincipal||runLevel!=TASK_RUNLEVEL_HIGHEST||
       !triggerUser.view().empty()||delay.view()!=expected.delay||!start.view().empty()||!end.view().empty()||
       !interval.view().empty()||!duration.view().empty()||repeatStop!=VARIANT_FALSE||instances!=expected.instances||
       wake!=VARIANT_FALSE||startWhenAvailable!=VARIANT_FALSE||idleOnly!=VARIANT_FALSE||networkOnly!=VARIANT_FALSE)
        return {SystemTaskDefinition::Foreign};
    return {coordinated?SystemTaskDefinition::Coordinated:SystemTaskDefinition::Legacy,
        taskEnabled==VARIANT_TRUE,triggerEnabled==VARIANT_TRUE};
}
// Prepare a detached replacement. This never registers, deletes or enables a task.
inline Microsoft::WRL::ComPtr<ITaskDefinition> prepareSystemLogonReplacement(ITaskService& service,
        ITaskDefinition& source,const SystemTaskIdentity& identity,VARIANT_BOOL enabled) noexcept {
    using Microsoft::WRL::ComPtr;
    const auto before=inspectSystemLogonDefinition(source,identity,enabled);
    if(!identity.workerArgument||before.definition!=SystemTaskDefinition::Legacy)return {};
    ComPtr<ITaskDefinition> candidate;
    RtssSchedulerText xml;
    if(FAILED(source.get_XmlText(&xml.value))||xml.view().empty()||
       FAILED(service.NewTask(0,&candidate))||!candidate||FAILED(candidate->put_XmlText(xml.value)))return {};
    ComPtr<IActionCollection> actions;
    ComPtr<IAction> action;
    ComPtr<IExecAction> exec;
    RtssSchedulerText path{SysAllocString(systemLogonWorkerImage)},args{SysAllocString(identity.workerArgument)};
    if(!path.value||!args.value||FAILED(candidate->get_Actions(&actions))||!actions||
       FAILED(actions->get_Item(1,&action))||!action||FAILED(action.As(&exec))||!exec||
       FAILED(exec->put_Path(path.value))||FAILED(exec->put_Arguments(args.value)))return {};
    const auto after=inspectSystemLogonDefinition(*candidate.Get(),identity,enabled);
    if(after.definition!=SystemTaskDefinition::Coordinated||after.triggerEnabled!=before.triggerEnabled)return {};
    return candidate;
}
inline SystemTaskObservation readSystemLogonTaskAt(ITaskService& service,const wchar_t* folderName,
        const SystemTaskIdentity& identity) noexcept {
    using Microsoft::WRL::ComPtr;
    RtssSchedulerText folderPath{SysAllocString(folderName)},taskName{SysAllocString(identity.name)};
    if(!folderPath.value||!taskName.value)return {};
    ComPtr<ITaskFolder> folder;
    const auto folderHr=service.GetFolder(folderPath.value,&folder);
    if(rtssSchedulerMissing(folderHr))return {SystemTaskDefinition::Missing};
    if(FAILED(folderHr)||!folder)return {};
    ComPtr<IRegisteredTask> task;
    const auto taskHr=folder->GetTask(taskName.value,&task);
    if(rtssSchedulerMissing(taskHr))return {SystemTaskDefinition::Missing};
    if(FAILED(taskHr)||!task)return {};
    ComPtr<ITaskDefinition> definition;
    VARIANT_BOOL enabled{};
    if(FAILED(task->get_Definition(&definition))||!definition||FAILED(task->get_Enabled(&enabled)))return {};
    return inspectSystemLogonDefinition(*definition.Get(),identity,enabled);
}
struct SystemTaskPair {SystemTaskObservation canonical,root;};
inline SystemTaskPair readFixedLogonTasks(const SystemTaskIdentity& identity,const auto& current) noexcept {
    if(!current())return {};
    const auto init=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(init)&&init!=RPC_E_CHANGED_MODE)return {};
    struct Apartment {bool owned;~Apartment(){if(owned)CoUninitialize();}} apartment{SUCCEEDED(init)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       !current()||FAILED(service->Connect(empty,empty,empty,empty))||!current())return {};
    const auto canonical=readSystemLogonTaskAt(*service.Get(),kRtssTaskFolder,identity);
    if(!current())return {};
    const auto root=readSystemLogonTaskAt(*service.Get(),L"\\",identity);
    return current()?SystemTaskPair{canonical,root}:SystemTaskPair{};
}
inline SystemTaskPair readSystemLogonTasks(SystemLogonTask task,const auto& current) noexcept {
    return readFixedLogonTasks(task==SystemLogonTask::Desktop?desktopLogonTask:memoryLogonTask,current);
}
} // namespace ymcc::boottask

