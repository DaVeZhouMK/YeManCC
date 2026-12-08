#pragma once
#include <windows.h>
#include <taskschd.h>
#include <string_view>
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
inline RtssTaskPair readRtssTasks() noexcept {
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return {};
    struct Apartment {bool owned;~Apartment(){if(owned)CoUninitialize();}} apartment{SUCCEEDED(initialized)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       FAILED(service->Connect(empty,empty,empty,empty)))return {};
    return {readRtssTaskAt(*service.Get(),kRtssTaskFolder),readRtssTaskAt(*service.Get(),L"\\")};
}

inline bool controlCenterConfirmedPresent() noexcept {
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return false;
    struct Apartment { bool owned; ~Apartment(){if(owned)CoUninitialize();} } apartment{SUCCEEDED(initialized)};
    Microsoft::WRL::ComPtr<ITaskService> service;
    VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||
        FAILED(service->Connect(empty,empty,empty,empty)))return false;
    struct Text { BSTR value; ~Text(){SysFreeString(value);} } root{SysAllocString(L"\\")},
        path{SysAllocString(L"\\野蛮优化整合系统\\野蛮控制中心-开机启动")};
    if(!root.value||!path.value)return false;
    Microsoft::WRL::ComPtr<ITaskFolder> folder;
    Microsoft::WRL::ComPtr<IRegisteredTask> task;
    return SUCCEEDED(service->GetFolder(root.value,&folder))&&folder&&
        SUCCEEDED(folder->GetTask(path.value,&task))&&task;
}
}
