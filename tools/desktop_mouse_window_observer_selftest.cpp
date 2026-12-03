#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <string>
#include <string_view>

// Exercise the real ownership API under a private mutex name.
static HANDLE WINAPI fixtureSourceMutex(LPSECURITY_ATTRIBUTES sa,BOOL owner,LPCWSTR name) {
    if(!name||!std::wstring_view(name).starts_with(L"Local\\YeManCC.SteamSource.v1."))return nullptr;
    const std::wstring key=L"Local\\YMCC.DesktopMouseObserverTest."+std::to_wstring(GetCurrentProcessId());
    return CreateMutexW(sa,owner,key.c_str());
}
#define CreateMutexW fixtureSourceMutex
#include "../native/steam_observer_consumer_relay.h"
#undef CreateMutexW
#include <iostream>
#include <stdexcept>

using namespace ymcc::steamsession;
struct Handle {
    HANDLE value=nullptr;
    explicit Handle(HANDLE h=nullptr):value(h){}
    ~Handle(){if(value)CloseHandle(value);}
    Handle(const Handle&)=delete;
    Handle& operator=(const Handle&)=delete;
};

struct TestRegistry {
    std::wstring path;
    ~TestRegistry(){RegDeleteTreeW(HKEY_CURRENT_USER,path.c_str());}
    bool setRoot(const std::wstring& root) const {
        HKEY key=nullptr;
        if(RegCreateKeyExW(HKEY_CURRENT_USER,path.c_str(),0,nullptr,0,KEY_SET_VALUE,nullptr,&key,nullptr)!=ERROR_SUCCESS)return false;
        const auto status=RegSetValueExW(key,L"SteamPath",0,REG_SZ,reinterpret_cast<const BYTE*>(root.c_str()),
            static_cast<DWORD>((root.size()+1)*sizeof(wchar_t)));
        RegCloseKey(key);
        return status==ERROR_SUCCESS;
    }
};

static int windowChild(const std::wstring& key) {
    Handle stop(OpenEventW(SYNCHRONIZE,FALSE,(key+L".stop").c_str()));
    Handle ready(OpenEventW(EVENT_MODIFY_STATE,FALSE,(key+L".ready").c_str()));
    if(!stop.value||!ready.value)return 2;
    const HWND window=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,L"STATIC",L"YMCC desktop mouse test",
        WS_POPUP,-32000,-32000,1,1,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
    if(!window)return 3;
    ShowWindow(window,SW_SHOWNOACTIVATE);
    SetEvent(ready.value);
    const DWORD result=WaitForSingleObject(stop.value,10000);
    DestroyWindow(window);
    return result==WAIT_OBJECT_0?0:4;
}

struct Child {
    Handle stop,ready,process;
    DWORD pid=0;
    Child(const std::wstring& image,const std::wstring& key)
        :stop(CreateEventW(nullptr,TRUE,FALSE,(key+L".stop").c_str())),
         ready(CreateEventW(nullptr,TRUE,FALSE,(key+L".ready").c_str())) {
        STARTUPINFOW startup{sizeof(startup)};PROCESS_INFORMATION info{};
        std::wstring command=L"\""+image+L"\" --child "+key;
        if(!stop.value||!ready.value||!CreateProcessW(image.c_str(),command.data(),nullptr,nullptr,FALSE,
            CREATE_NO_WINDOW,nullptr,nullptr,&startup,&info))throw std::runtime_error("private window child start failed");
        process.value=info.hProcess;pid=info.dwProcessId;CloseHandle(info.hThread);
    }
    ~Child(){if(process.value)finish();}
    bool finish(){
        SetEvent(stop.value);DWORD result=STILL_ACTIVE;
        return WaitForSingleObject(process.value,3000)==WAIT_OBJECT_0&&GetExitCodeProcess(process.value,&result)&&result==0;
    }
};

int wmain(int argc,wchar_t** argv) {
    if(argc==3&&std::wstring_view(argv[1])==L"--child")return windowChild(argv[2]);
    if(argc!=1)return 1;
    try {
        unsigned checks=0;
        const auto check=[&](bool ok,const char* message){if(!ok)throw std::runtime_error(message);++checks;};
        wchar_t ownImage[32768];const DWORD size=GetModuleFileNameW(nullptr,ownImage,static_cast<DWORD>(std::size(ownImage)));
        check(size&&size<std::size(ownImage),"fixture executable identity");
        const std::wstring image(ownImage,size), suffix=std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
        const TestRegistry registry{L"Software\\YeManCC-DesktopMouseObserverTest\\"+suffix};
        const std::wstring signal=L"Local\\YMCC.DesktopMouseObserverTest."+suffix;
        Handle startup(CreateEventW(nullptr,TRUE,FALSE,nullptr)),received(CreateEventW(nullptr,TRUE,FALSE,nullptr));
        Handle rootPublished(CreateEventW(nullptr,TRUE,FALSE,nullptr));
        check(startup.value&&received.value&&rootPublished.value,"fixture synchronization");
        std::atomic<bool> demand{false},forwardedWithoutSteam{false};
        std::atomic<unsigned> demandReads{0};std::atomic<DWORD> forwardedPid{0};
        std::atomic<ULONGLONG> forwardedBirth{0};
        std::atomic<bool> duplicateOffer{false};
        Observer observer(registry.path);ConsumerRelay relay;
        check(relay.attach([](bool){},[]{return false;},[]{},[&](std::shared_ptr<const IdentitySnapshot> identity){
            if(identity)SetEvent(identity->session.root.empty()?startup.value:rootPublished.value);
        }),"production relay attachment");
        check(relay.start(observer,[&](WindowProcessCache& cache,DWORD pid,DWORD event,const std::wstring& observed,
                                      std::shared_ptr<const IdentitySnapshot> identity){
            if(event==EVENT_OBJECT_CREATE&&_wcsicmp(observed.c_str(),image.c_str())==0){
                const auto now=GetTickCount64();
                if(cache.offerDesktopGameCreate(pid,now,[&](ULONGLONG birth,const std::wstring& proven){
                    if(proven!=observed)return false;
                    forwardedBirth=birth;return true;
                }))duplicateOffer=cache.offerDesktopGameCreate(pid,now,[](auto,const auto&){return true;});
                forwardedPid.store(pid);forwardedWithoutSteam.store(!identity);SetEvent(received.value);
            }
        },[&]{++demandReads;return demand.load();}),"observer starts on a unique missing Steam key");
        check(WaitForSingleObject(startup.value,3000)==WAIT_OBJECT_0,"missing root is published before window creation");
        {
            const auto before=demandReads.load();
            Child disabled(image,signal+L".disabled");
            check(WaitForSingleObject(disabled.ready.value,3000)==WAIT_OBJECT_0,"disabled test window created");
            check(WaitForSingleObject(received.value,250)==WAIT_TIMEOUT&&demandReads>before,
                "real CREATE reaches demand check but cannot forward while disabled");
            check(disabled.finish(),"disabled child exited naturally");
        }
        demand=true;
        {
            Child enabled(image,signal+L".enabled");
            check(WaitForSingleObject(enabled.ready.value,3000)==WAIT_OBJECT_0&&WaitForSingleObject(received.value,3000)==WAIT_OBJECT_0&&
                forwardedPid==enabled.pid&&forwardedWithoutSteam,"real CREATE forwards exact child identity without granting Steam authority");
            FILETIME birth{},exit{},kernel{},user{};
            check(GetProcessTimes(enabled.process.value,&birth,&exit,&kernel,&user)&&
                forwardedBirth==((static_cast<ULONGLONG>(birth.dwHighDateTime)<<32)|birth.dwLowDateTime)&&!duplicateOffer,
                "an automatic hint borrows the exact child's birth and suppresses duplicate work");
            check(enabled.finish(),"enabled child exited naturally");
        }
        demand=false;
        ResetEvent(received.value);
        check(registry.setRoot(image.substr(0,image.find_last_of(L"\\/"))),"private Steam root set");
        check(WaitForSingleObject(rootPublished.value,3000)==WAIT_OBJECT_0,"observer publishes private root after registry event");
        {
            Child legacy(image,signal+L".legacy");
            check(WaitForSingleObject(legacy.ready.value,3000)==WAIT_OBJECT_0&&WaitForSingleObject(received.value,3000)==WAIT_OBJECT_0&&
                forwardedPid==legacy.pid&&!forwardedWithoutSteam,"legacy CREATE still forwards its normal identity when standalone demand is false");
            check(legacy.finish(),"legacy child exited naturally");
        }
        observer.stop();
        const auto before=demandReads.load();
        {
            Child retired(image,signal+L".retired");
            check(WaitForSingleObject(retired.ready.value,3000)==WAIT_OBJECT_0,"post-stop test window created");
            check(WaitForSingleObject(retired.process.value,250)==WAIT_TIMEOUT&&demandReads==before,"stopped observer has no remaining callbacks");
            check(retired.finish(),"post-stop child exited naturally");
        }
        std::cout<<"DESKTOP_MOUSE_WINDOW_OBSERVER_CHECKS="<<checks<<" actualSteamOperations=0\n";
    }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
}
