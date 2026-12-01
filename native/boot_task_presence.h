#pragma once
#include <windows.h>
#include <taskschd.h>
#include <wrl/client.h>
#pragma comment(lib, "taskschd.lib")

namespace ymcc::boottask {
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
