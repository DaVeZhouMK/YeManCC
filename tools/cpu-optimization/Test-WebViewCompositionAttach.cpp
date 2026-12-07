#include "webview_composition_host.h"
#include "PrivateStartupBoundedJob.h"
#include <WebView2EnvironmentOptions.h>
#include <cstdio>
#include <string>

namespace {
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

template<class Ready> bool pump(Ready ready) {
    const auto deadline=GetTickCount64()+10000;
    while(!ready()&&GetTickCount64()<deadline){
        MSG m{};
        if(PeekMessageW(&m,nullptr,0,0,PM_REMOVE)){
            TranslateMessage(&m);
            DispatchMessageW(&m);
        }else MsgWaitForMultipleObjects(0,nullptr,FALSE,25,QS_ALLINPUT);
    }
    return ready();
}

int attach(HWND window,const wchar_t* profile) {
    ComPtr<ICoreWebView2Environment> environment;
    HRESULT result=E_PENDING;
    bool done=false;
    auto environmentHandler=Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
        [&](HRESULT hr,ICoreWebView2Environment* value)->HRESULT{
            environment=value;result=hr;done=true;return S_OK;
        });
    auto options=Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
    if(!options||FAILED(options->put_ExclusiveUserDataFolderAccess(TRUE)))return 10;
    auto hr=CreateCoreWebView2EnvironmentWithOptions(nullptr,profile,options.Get(),environmentHandler.Get());
    if(FAILED(hr))return 10;
    if(!pump([&]{return done;}))ExitProcess(10); // No callback may outlive its captured stack.
    if(FAILED(result)||!environment)return 10;
    ymcc::webview::CompositionHost host;
    ComPtr<ICoreWebView2Environment3> environment3;
    if(FAILED(environment.As(&environment3))||FAILED(host.prepare(window,environment.Get(),environment3.Get())))return 11;
    done=false;
    auto controllerHandler=Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>(
        [&](HRESULT status,ICoreWebView2CompositionController* composition)->HRESULT{
            ComPtr<ICoreWebView2Controller> base;
            result=FAILED(status)?status:composition?composition->QueryInterface(IID_PPV_ARGS(&base)):E_POINTER;
            if(SUCCEEDED(result)&&base){
                result=host.attach(window,environment.Get(),composition,base.Get());
                if(SUCCEEDED(result)&&!host.active())result=E_FAIL;
                host.reset();
                if(SUCCEEDED(result)&&host.active())result=E_FAIL;
            }else if(SUCCEEDED(result))result=E_POINTER;
            if(base){
                const auto close=base->Close();
                if(SUCCEEDED(result)&&FAILED(close))result=close;
            }
            done=true;return S_OK;
        });
    hr=environment3->CreateCoreWebView2CompositionController(window,controllerHandler.Get());
    if(FAILED(hr))return 12;
    if(!pump([&]{return done;}))ExitProcess(12);
    if(FAILED(result))return 12;
    return 0;
}
}

int wmain(int argc,wchar_t** argv) {
    if(argc==3&&std::wstring(argv[1])==L"--worker"){
        if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)))return 2;
        const auto window=CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP,L"STATIC",L"YMCC composition test",
            WS_OVERLAPPEDWINDOW,0,0,480,320,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
        const auto exitCode=window?attach(window,argv[2]):3;
        if(window)DestroyWindow(window);
        CoUninitialize();
        return exitCode;
    }
    if(argc!=2)return 1;
    wchar_t image[32768];
    const auto count=GetModuleFileNameW(nullptr,image,32768);
    if(!count||count>=32768)return 4;
    const std::wstring exe(image,count),root(argv[1]);
    const auto profile=root+L"/WebViewProfile";
    if(!CreateDirectoryW(profile.c_str(),nullptr))return 5;
    const auto r=ymcc::private_startup::runBounded(exe,exe,L"\""+exe+L"\" --worker \""+profile+L"\"",
        root,nullptr,30000);
    std::printf("error=%lu exit=%lu started=%lu active=%lu assigned=%d resumed=%d terminated=%d\n",
        r.error,r.exitCode,r.started,r.active,r.assigned,r.resumed,r.terminationRequested);
    return r.error||r.exitCode||r.started<2||r.active||!r.assigned||!r.resumed||r.terminationRequested?6:0;
}
