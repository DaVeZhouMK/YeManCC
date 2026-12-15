// Inert Win32 updater fixture. Readiness is emitted from the actual message
// pump; no hardware, product settings, driver, network or foreground control.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <string>
#include <fstream>
#include <filesystem>
static std::wstring readyPath,handshakePath,handshakeToken,imagePath;
static bool hangAfterReady=false;
static unsigned long long creationTicks(){FILETIME c{},e{},k{},u{};if(!GetProcessTimes(GetCurrentProcess(),&c,&e,&k,&u))return 0;return (static_cast<unsigned long long>(c.dwHighDateTime)<<32)|c.dwLowDateTime;}
static bool writeMarker(const std::wstring& file,const std::string& text){
    if(file.empty())return true;auto temporary=file+L".fixture-tmp";
    {std::ofstream out{std::filesystem::path(temporary),std::ios::binary};out<<text;out.flush();if(!out.good())return false;}
    return MoveFileExW(temporary.c_str(),file.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)!=FALSE;
}
#ifdef YMCC_HANDSHAKE_TEST
#include <atomic>
#include <json.hpp>
using json=nlohmann::json;
static HWND g_hwnd;
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned long long> g_webviewGeneration{7};
static bool g_webviewReady=true,g_webviewNavigationReady=true,g_webviewRouteReady=true;
static unsigned long long g_webviewNavigationGeneration=7,g_webviewRenderReadyGeneration=7;
static UINT64 g_webviewNavigationId=8,g_webviewCompletedNavigationId=8,g_webviewRenderReadyNavigationId=8;
static std::wstring g_updateHandshakePath,scenario;
static std::string g_updateHandshakeToken;
static unsigned writes;
static void traceLog(const char*){}
static bool sgWriteFileAtomic(const std::wstring& path,const std::string& body){
    ++writes;
    if(scenario==L"retry" && writes<=2)return false;
    if(scenario==L"blocked")return false;
    return writeMarker(path,body);
}
#include "handshake.inc"
#endif
static LRESULT CALLBACK windowProc(HWND hwnd,UINT message,WPARAM w,LPARAM l){
    if(message==WM_APP+1){
        auto identity=std::string("{\"phase\":\"ready\",\"pid\":")+std::to_string(GetCurrentProcessId())+",\"created\":\""+std::to_string(creationTicks())+"\",\"hwnd\":"+std::to_string(reinterpret_cast<unsigned long long>(hwnd))+"}";
        if(!writeMarker(readyPath,identity)){PostQuitMessage(4);return 0;}
#ifdef YMCC_HANDSHAKE_TEST
        g_hwnd=hwnd;g_updateHandshakePath=handshakePath;
        for (const auto ch : handshakeToken) g_updateHandshakeToken.push_back(static_cast<char>(ch));
        signalUpdateHandshake();
        if(writes!=0){PostQuitMessage(6);return 0;}
        if(scenario==L"stale")++g_webviewGeneration;
        if(scenario==L"navigate")++g_webviewNavigationId;
        if(scenario==L"exit")g_exitRequested=true;
        if(scenario==L"slow")Sleep(600);
        const UINT lifetime=scenario==L"cycle-ok"?15000:scenario==L"blocked"?4000:2000;
        if(!SetTimer(hwnd,1,lifetime,nullptr)){PostQuitMessage(7);return 0;}
#else
        if(!handshakePath.empty()&&!std::filesystem::exists(std::filesystem::path(imagePath).parent_path()/L"fail-handshake.flag")){
            const auto text=std::string("{\"phase\":\"started\",\"pid\":")+std::to_string(GetCurrentProcessId())+",\"token\":\""+std::string(handshakeToken.begin(),handshakeToken.end())+"\"}";
            if(!writeMarker(handshakePath,text)){PostQuitMessage(5);return 0;}
        }
#endif
#ifdef YMCC_RECOVERY_PARENT_TEST
        if(hangAfterReady){Sleep(30000);PostQuitMessage(10);}
        else if(!SetTimer(hwnd,2,30000,nullptr))PostQuitMessage(11);
#else
        if(hangAfterReady)Sleep(INFINITE);
#endif
        return 0;
    }
#ifdef YMCC_HANDSHAKE_TEST
    if(message==WM_TIMER&&w==1){
        const unsigned expected=scenario==L"retry"?3:scenario==L"blocked"?8:
            (scenario==L"stale"||scenario==L"navigate"||scenario==L"exit")?0:1;
        PostQuitMessage(writes==expected && g_updateHandshakeWait.attempts==0 ? 0:8);
        return 0;
    }
#endif
#ifdef YMCC_RECOVERY_PARENT_TEST
    if(message==WM_TIMER && w==2){PostQuitMessage(12);return 0;}
#endif
    if(message==WM_CLOSE){DestroyWindow(hwnd);return 0;}
    if(message==WM_DESTROY){PostQuitMessage(0);return 0;}
    return DefWindowProcW(hwnd,message,w,l);
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,LPWSTR,int){
    int argc=0;auto argv=CommandLineToArgvW(GetCommandLineW(),&argc);
    for(int i=1;argv&&i<argc;++i){const std::wstring arg=argv[i];
        if(arg==L"hung")hangAfterReady=true;
#ifdef YMCC_HANDSHAKE_TEST
        else if(arg==L"--scenario"&&i+1<argc)scenario=argv[++i];
#endif
        else if(arg==L"--fixture-ready"&&i+1<argc)readyPath=argv[++i];
        else if(arg==L"--update-handshake"&&i+1<argc)handshakePath=argv[++i];
        else if(arg==L"--update-handshake-token"&&i+1<argc)handshakeToken=argv[++i];
    }
    if(argv)LocalFree(argv);wchar_t image[32768]{};GetModuleFileNameW(nullptr,image,32768);imagePath=image;
#ifdef YMCC_RECOVERY_PARENT_TEST
    if(readyPath.empty())readyPath=imagePath+L".ready.json";
#endif
    WNDCLASSW wc{};wc.lpfnWndProc=windowProc;wc.hInstance=instance;wc.lpszClassName=L"YMCCUpdaterInertFixture";
    if(!RegisterClassW(&wc))return 2;
    HWND hwnd=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,wc.lpszClassName,L"YMCC updater fixture",WS_POPUP,-32000,-32000,1,1,nullptr,nullptr,instance,nullptr);
    if(!hwnd)return 3;
    // An off-screen 1px tool window is discoverable for a real graceful close,
    // without focus or a taskbar item. Start-Process still requests SW_HIDE.
    ShowWindow(hwnd,SW_SHOWNOACTIVATE);PostMessageW(hwnd,WM_APP+1,0,0);
    MSG message{};
    while(GetMessageW(&message,nullptr,0,0)>0){
        TranslateMessage(&message);
        DispatchMessageW(&message);
#ifdef YMCC_HANDSHAKE_TEST
        if(scenario==L"late-hung" && message.message==WM_TIMER && message.wParam==UPDATE_HANDSHAKE_TIMER_ID){
            if(!writeMarker(readyPath+L".tick","1"))return 9;
            Sleep(30000);
            return 13;
        }
#endif
    }
    return static_cast<int>(message.wParam);
}
