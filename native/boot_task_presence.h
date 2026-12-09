#pragma once
#include <windows.h>
#include <taskschd.h>
#include <string>
#include <string_view>
#include <optional>
#include <wrl/client.h>
#pragma comment(lib, "taskschd.lib")

namespace ymcc::boottask {
// Keep missing (safe to create), foreign (do not touch) and unreadable
// distinct. A disabled owned definition is not a boot preference grant.
inline constexpr wchar_t kRtssTaskFolder[]=L"\\野蛮优化整合系统";
inline constexpr wchar_t kRtssTaskName[]=L"监控-开机启动监控锁帧软件RTSS";
inline constexpr wchar_t kLegacyRtssImage[]=L"C:\\Program Files (x86)\\RivaTuner Statistics Server\\RTSS.exe";
inline constexpr wchar_t kRtssOwnerImage[]=L"C:\\SOFT\\YeMan\\YeManCC\\YeManCC.exe";
inline constexpr wchar_t kRtssOwnerArguments[]=L"--rtss-logon";
enum class RtssDefinition { Unknown, Missing, Foreign, Legacy, Coordinated };
inline constexpr const char* rtssDefinitionLabel(RtssDefinition definition) noexcept {
    switch(definition){
    case RtssDefinition::Missing:return "missing";
    case RtssDefinition::Foreign:return "foreign";
    case RtssDefinition::Legacy:return "legacy";
    case RtssDefinition::Coordinated:return "coordinated";
    default:return "unknown";
    }
}
struct RtssTaskObservation {
    RtssDefinition definition=RtssDefinition::Unknown;
    bool enabled=false;
    constexpr bool owned() const noexcept {
        return definition==RtssDefinition::Legacy||definition==RtssDefinition::Coordinated;
    }
    constexpr bool wanted() const noexcept {return owned()&&enabled;}
};
inline bool sameRtssActionText(std::wstring_view a,std::wstring_view b) noexcept {
    return a.size()==b.size()&&(a.empty()||CompareStringOrdinal(a.data(),static_cast<int>(a.size()),b.data(),static_cast<int>(b.size()),TRUE)==CSTR_EQUAL);
}
inline RtssDefinition classifyRtssDefinition(LONG actions,LONG triggers,TASK_ACTION_TYPE action,
    TASK_TRIGGER_TYPE2 trigger,std::wstring_view image,std::wstring_view arguments,std::wstring_view cwd) noexcept {
    if(actions!=1||triggers!=1||action!=TASK_ACTION_EXEC||trigger!=TASK_TRIGGER_LOGON||!cwd.empty())return RtssDefinition::Foreign;
    if(arguments.empty()&&sameRtssActionText(image,kLegacyRtssImage))return RtssDefinition::Legacy;
    if(arguments==kRtssOwnerArguments&&sameRtssActionText(image,kRtssOwnerImage))return RtssDefinition::Coordinated;
    return RtssDefinition::Foreign;
}
struct RtssSchedulerText {
    BSTR value=nullptr;
    ~RtssSchedulerText(){SysFreeString(value);}
    std::wstring_view view() const noexcept {
        return value?std::wstring_view(value,SysStringLen(value)):std::wstring_view{};
    }
};
inline constexpr bool rtssSchedulerMissing(HRESULT hr) noexcept {
    return hr==HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)||hr==HRESULT_FROM_WIN32(ERROR_PATH_NOT_FOUND);
}
struct RtssTaskDetails {
    Microsoft::WRL::ComPtr<ITaskDefinition> definition;
    Microsoft::WRL::ComPtr<IExecAction> exec;
    Microsoft::WRL::ComPtr<ILogonTrigger> logon;
    VARIANT_BOOL taskEnabled=VARIANT_FALSE,triggerEnabled=VARIANT_FALSE;
};
inline RtssTaskObservation inspectRtssTask(IRegisteredTask& task,RtssTaskDetails& details) noexcept {
    using Microsoft::WRL::ComPtr;
    ComPtr<IActionCollection> actions;
    ComPtr<ITriggerCollection> triggers;
    LONG actionCount=0,triggerCount=0;
    if(FAILED(task.get_Definition(&details.definition))||!details.definition||FAILED(task.get_Enabled(&details.taskEnabled))||
       FAILED(details.definition->get_Actions(&actions))||!actions||FAILED(actions->get_Count(&actionCount))||
       FAILED(details.definition->get_Triggers(&triggers))||!triggers||FAILED(triggers->get_Count(&triggerCount)))return {};
    if(actionCount!=1||triggerCount!=1)return {RtssDefinition::Foreign};
    ComPtr<IAction> action;
    ComPtr<ITrigger> trigger;
    TASK_ACTION_TYPE actionType{};
    TASK_TRIGGER_TYPE2 triggerType{};
    if(FAILED(actions->get_Item(1,&action))||!action||FAILED(action->get_Type(&actionType))||
       FAILED(triggers->get_Item(1,&trigger))||!trigger||FAILED(trigger->get_Type(&triggerType)))return {};
    if(actionType!=TASK_ACTION_EXEC||triggerType!=TASK_TRIGGER_LOGON)return {RtssDefinition::Foreign};
    RtssSchedulerText image,arguments,cwd;
    if(FAILED(action.As(&details.exec))||!details.exec||FAILED(trigger.As(&details.logon))||!details.logon||
       FAILED(details.exec->get_Path(&image.value))||FAILED(details.exec->get_Arguments(&arguments.value))||
       FAILED(details.exec->get_WorkingDirectory(&cwd.value))||FAILED(trigger->get_Enabled(&details.triggerEnabled)))return {};
    return {classifyRtssDefinition(actionCount,triggerCount,actionType,triggerType,image.view(),arguments.view(),cwd.view()),
        details.taskEnabled==VARIANT_TRUE&&details.triggerEnabled==VARIANT_TRUE};
}
inline RtssTaskObservation readRtssTaskAt(ITaskService& service,const wchar_t* folderName) noexcept {
    using Microsoft::WRL::ComPtr;
    RtssSchedulerText folderPath{SysAllocString(folderName)},taskName{SysAllocString(kRtssTaskName)};
    if(!folderPath.value||!taskName.value)return {};
    ComPtr<ITaskFolder> folder;
    const HRESULT folderResult=service.GetFolder(folderPath.value,&folder);
    if(rtssSchedulerMissing(folderResult))return {RtssDefinition::Missing};
    if(FAILED(folderResult)||!folder)return {};
    ComPtr<IRegisteredTask> task;
    const HRESULT taskResult=folder->GetTask(taskName.value,&task);
    if(rtssSchedulerMissing(taskResult))return {RtssDefinition::Missing};
    if(FAILED(taskResult)||!task)return {};
    RtssTaskDetails details;
    return inspectRtssTask(*task.Get(),details);
}
struct RtssTaskPair {RtssTaskObservation canonical,root;};
inline RtssTaskPair readRtssTasks(const auto& current) noexcept {
    if(!current())return {};
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return {};
    struct Apartment {bool owned;~Apartment(){if(owned)CoUninitialize();}} apartment{SUCCEEDED(initialized)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       !current()||FAILED(service->Connect(empty,empty,empty,empty))||!current())return {};
    const auto canonical=readRtssTaskAt(*service.Get(),kRtssTaskFolder);
    if(!current())return {};
    const auto root=readRtssTaskAt(*service.Get(),L"\\");
    return current()?RtssTaskPair{canonical,root}:RtssTaskPair{};
}
enum class ControlCenterPresence { Unknown, Missing, Present };
struct ControlCenterTaskObservation {
    ControlCenterPresence presence=ControlCenterPresence::Unknown;
    std::optional<bool> logonEnabled;
};
struct ControlCenterTaskPair {
    ControlCenterTaskObservation canonical,root;
};
inline std::optional<bool> controlCenterLogonEnabled(IRegisteredTask& task) noexcept {
    using Microsoft::WRL::ComPtr;
    VARIANT_BOOL enabled=VARIANT_FALSE;
    if(FAILED(task.get_Enabled(&enabled)))return std::nullopt;
    if(enabled!=VARIANT_TRUE)return false;
    ComPtr<ITaskDefinition> definition;
    ComPtr<ITriggerCollection> triggers;
    LONG count=0;
    if(FAILED(task.get_Definition(&definition))||!definition||FAILED(definition->get_Triggers(&triggers))||
        !triggers||FAILED(triggers->get_Count(&count)))return std::nullopt;
    bool unknown=false;
    for(LONG i=0;i<count;++i){
        ComPtr<ITrigger> trigger;
        TASK_TRIGGER_TYPE2 type{};
        if(FAILED(triggers->get_Item(i+1,&trigger))||!trigger||FAILED(trigger->get_Type(&type))){unknown=true;continue;}
        if(type!=TASK_TRIGGER_LOGON)continue;
        if(FAILED(trigger->get_Enabled(&enabled))){unknown=true;continue;}
        if(enabled==VARIANT_TRUE)return true;
    }
    return unknown?std::nullopt:std::optional<bool>{false};
}
inline ControlCenterTaskPair readControlCenterTasks(const auto& current) noexcept {
    if(!current())return {};
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return {};
    struct Apartment { bool owned; ~Apartment(){if(owned)CoUninitialize();} } apartment{SUCCEEDED(initialized)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
        !current()||FAILED(service->Connect(empty,empty,empty,empty))||!current())return {};
    RtssSchedulerText rootPath{SysAllocString(L"\\")};
    if(!rootPath.value)return {};
    Microsoft::WRL::ComPtr<ITaskFolder> folder;
    const auto opened=service->GetFolder(rootPath.value,&folder);
    if(!current()||FAILED(opened)||!folder)return {};
    const auto observe=[&](const wchar_t* path) noexcept -> ControlCenterTaskObservation {
        RtssSchedulerText name{SysAllocString(path)};
        if(!name.value||!current())return {};
        Microsoft::WRL::ComPtr<IRegisteredTask> task;
        const auto found=folder->GetTask(name.value,&task);
        if(!current())return {};
        if(rtssSchedulerMissing(found))return {ControlCenterPresence::Missing,false};
        if(FAILED(found)||!task)return {};
        return {ControlCenterPresence::Present,controlCenterLogonEnabled(*task.Get())};
    };
    const auto canonical=observe(L"\\野蛮优化整合系统\\野蛮控制中心-开机启动");
    if(!current())return {};
    const auto root=observe(L"\\野蛮控制中心-开机启动");
    return current()?ControlCenterTaskPair{canonical,root}:ControlCenterTaskPair{};
}
// Fixed legacy Xbox task only. Reading a missing slot is distinct from a failed query.
// Successful deletes still need the caller's subsequent two-slot readback.
struct LegacyXboxTaskResult { bool known=false,present=false; std::wstring xml; bool deleteSubmitted=false; };
inline constexpr size_t kLegacyXboxXmlLimit=1u<<20;
inline LegacyXboxTaskResult inspectLegacyXboxTask(bool legacyRoot,bool includeXml,const std::wstring* expected,
    const auto& current) {
    if(!current())return {};
    const auto initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return {};
    struct Apartment { bool owned; ~Apartment(){if(owned)CoUninitialize();} } apartment{SUCCEEDED(initialized)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
        !current()||FAILED(service->Connect(empty,empty,empty,empty))||!current())return {};
    RtssSchedulerText folderPath{SysAllocString(legacyRoot?L"\\":kRtssTaskFolder)},name{SysAllocString(L"Xbox大屏游戏模式")};
    if(!folderPath.value||!name.value||!current())return {};
    Microsoft::WRL::ComPtr<ITaskFolder> folder;
    const auto opened=service->GetFolder(folderPath.value,&folder);
    if(!current())return {};
    if(rtssSchedulerMissing(opened))return {true,false,{}};
    if(FAILED(opened)||!folder)return {};
    Microsoft::WRL::ComPtr<IRegisteredTask> task;
    const auto found=folder->GetTask(name.value,&task);
    if(!current())return {};
    if(rtssSchedulerMissing(found))return {true,false,{}};
    if(FAILED(found)||!task)return {};
    if(!includeXml&&!expected)return {true,true,{}};
    RtssSchedulerText text;
    if(FAILED(task->get_Xml(&text.value))||!current()||!text.value)return {};
    const auto definition=text.view();
    if(definition.empty()||definition.size()>kLegacyXboxXmlLimit||definition.find(L'\0')!=definition.npos)return {};
    if(!expected)return {true,true,std::wstring(definition)};
    if(definition!=*expected||!current())return {true,true,{}};
    // The scheduler has no compare-and-delete primitive; this is its final check before dispatch.
    const auto removed=folder->DeleteTask(name.value,0);
    return {SUCCEEDED(removed),false,{},true};
}
}
