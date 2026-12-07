#pragma once
#include "process_efficiency.h"
#include <WebView2.h>
#include <wrl.h>
#include <string_view>
namespace ymcc::processEfficiency {
struct WebViewProcessHandle {HANDLE value=nullptr;~WebViewProcessHandle(){if(value)CloseHandle(value);}};
inline bool isWebViewProcessImage(std::wstring_view path)noexcept{
    constexpr std::wstring_view expected=L"msedgewebview2.exe";
    if(path.size()<expected.size())return false;
    const auto start=path.size()-expected.size();
    if(start&&path[start-1]!=L'\\'&&path[start-1]!=L'/')return false;
    for(size_t i=0;i<expected.size();++i)if(towlower(path[start+i])!=expected[i])return false;
    return true;
}
inline void applyWebViewProcessInventory(ICoreWebView2Environment8* environment)noexcept{
    const DWORD saved=GetLastError();
    try{
        if(environment){
            Microsoft::WRL::ComPtr<ICoreWebView2ProcessInfoCollection> collection;
            if(SUCCEEDED(environment->GetProcessInfos(&collection))&&collection){
                UINT count=0;
                if(SUCCEEDED(collection->get_Count(&count)))for(UINT index=0;index<count;++index){
                    Microsoft::WRL::ComPtr<ICoreWebView2ProcessInfo> info;INT32 pid=0;
                    if(FAILED(collection->GetValueAtIndex(index,&info))||!info||FAILED(info->get_ProcessId(&pid))||pid<=0)continue;
                    WebViewProcessHandle owner{OpenProcess(PROCESS_SET_INFORMATION|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,static_cast<DWORD>(pid))};
                    const auto process=owner.value;
                    if(!process)continue;
                    // The image query writes the only range we read on success.
                    std::array<wchar_t,32768> path;DWORD length=static_cast<DWORD>(path.size());
                    if(QueryFullProcessImageNameW(process,0,path.data(),&length)&&length<path.size()&&
                        isWebViewProcessImage(std::wstring_view(path.data(),length)))apply(process);
                }
            }
        }
    }catch(...){/* Scheduling policy cannot break WebView creation/recovery. */}
    SetLastError(saved);
}
inline void applyWebViewProcesses(ICoreWebView2Environment* environment)noexcept{
    const DWORD saved=GetLastError();
    try{
        Microsoft::WRL::ComPtr<ICoreWebView2Environment8> newer;
        if(environment&&SUCCEEDED(environment->QueryInterface(IID_PPV_ARGS(&newer))))
            applyWebViewProcessInventory(newer.Get());
    }catch(...){/* Scheduling policy cannot break WebView creation/recovery. */}
    SetLastError(saved);
}
inline void attachWebViewEfficiency(ICoreWebView2Environment* environment)noexcept{
    try{
        Microsoft::WRL::ComPtr<ICoreWebView2Environment8> newer;
        if(environment&&SUCCEEDED(environment->QueryInterface(IID_PPV_ARGS(&newer)))){
            EventRegistrationToken token{};
            // Handler uses sender, never captures the environment and creates a
            // COM reference cycle. Environment destruction owns unregistration.
            newer->add_ProcessInfosChanged(Microsoft::WRL::Callback<ICoreWebView2ProcessInfosChangedEventHandler>(
                [](ICoreWebView2Environment* sender,IUnknown*)->HRESULT{applyWebViewProcesses(sender);return S_OK;}).Get(),&token);
            applyWebViewProcessInventory(newer.Get());
        }
    }catch(...){/* No retry timer, process scan or creation failure. */}
}
} // namespace ymcc::processEfficiency
