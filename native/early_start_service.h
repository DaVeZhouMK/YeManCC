#pragma once
// Existing EarlyStartService only. Reads never mutate, repair never installs or
// changes an executable, and no desktop/Xbox-only selection calls this consumer.
#include <windows.h>
#include <winsvc.h>
#include <functional>
#include <string>
#include <vector>
#include "json.hpp"
namespace ymcc::earlystart {
struct State {
    bool known=false, installed=false; DWORD startType=0, status=0, error=0;
    DWORD serviceType=0;
    std::wstring binaryPath;
};
struct Result {
    State state; bool ok=false, changed=false; std::string reason;
};
inline bool ready(const State& state) {
    return state.known && state.installed && state.startType==SERVICE_AUTO_START && state.status==SERVICE_RUNNING;
}
template<class Ports> Result ensure(Ports& ports,const std::function<bool()>& current={}) {
    Result result;
    const auto expired=[&]{return current&&!current();};
    const auto interrupted=[&]{result.ok=false;result.reason="service-power-expired";return result;};
    if(expired())return interrupted();
    result.state=ports.read();
    if(expired())return interrupted();
    if(!result.state.known){result.reason="service-query-failed";return result;}
    if(!result.state.installed){result.reason="service-missing";return result;}
    if(result.state.startType!=SERVICE_AUTO_START){
        if(!ports.enableAutomatic()){if(expired())return interrupted();result.state=ports.read();result.reason="service-enable-failed";return result;}
        result.changed=true;result.state=ports.read();
        if(expired())return interrupted();
        if(!result.state.known||result.state.startType!=SERVICE_AUTO_START){result.reason="service-enable-unconfirmed";return result;}
    }
    if(result.state.status==SERVICE_STOPPED){
        if(!ports.start()){if(expired())return interrupted();result.state=ports.read();if(expired())return interrupted();result.ok=ready(result.state);result.reason=result.ok?"ready":"service-start-failed";return result;}
        result.changed=true;
    } else if(result.state.status!=SERVICE_RUNNING&&result.state.status!=SERVICE_START_PENDING){
        result.reason="service-transition-pending";return result;
    }
    // One bounded observation of an accepted request, never a retry/restart loop.
    const auto begin=ports.now();
    for(unsigned count=0;count<51;++count){
        if(expired())return interrupted();
        result.state=ports.read();
        if(expired())return interrupted();
        if(ready(result.state)){result.ok=true;result.reason="ready";return result;}
        if(!result.state.known||!result.state.installed||result.state.status!=SERVICE_START_PENDING||ports.now()-begin>=2500)break;
        ports.pause();
    }
    result.reason=result.state.status==SERVICE_START_PENDING?"service-start-pending":"service-not-ready";
    return result;
}
struct ServiceHandle {
    SC_HANDLE value=nullptr;
    explicit ServiceHandle(SC_HANDLE h):value(h){}
    ~ServiceHandle(){if(value)CloseServiceHandle(value);}
    ServiceHandle(const ServiceHandle&)=delete;
};
class WindowsPorts {
    DWORD lastError_=0;
public:
    State read() {
        State state;ServiceHandle manager(OpenSCManagerW(nullptr,nullptr,SC_MANAGER_CONNECT));
        if(!manager.value){state.error=GetLastError();return state;}
        ServiceHandle service(OpenServiceW(manager.value,L"EarlyStartService",SERVICE_QUERY_STATUS|SERVICE_QUERY_CONFIG));
        if(!service.value){state.error=GetLastError();state.known=state.error==ERROR_SERVICE_DOES_NOT_EXIST;return state;}
        state.installed=true;SERVICE_STATUS_PROCESS status{};DWORD bytes=0;
        if(!QueryServiceStatusEx(service.value,SC_STATUS_PROCESS_INFO,reinterpret_cast<BYTE*>(&status),sizeof(status),&bytes)){state.error=GetLastError();return state;}
        DWORD needed=0;QueryServiceConfigW(service.value,nullptr,0,&needed);
        if(!needed||needed>65536){state.error=GetLastError();return state;}
        std::vector<BYTE> storage(needed);auto config=reinterpret_cast<QUERY_SERVICE_CONFIGW*>(storage.data());
        if(!QueryServiceConfigW(service.value,config,needed,&needed)){state.error=GetLastError();return state;}
        state.known=true;state.startType=config->dwStartType;state.status=status.dwCurrentState;state.error=lastError_;
        state.serviceType=config->dwServiceType;
        if(config->lpBinaryPathName)state.binaryPath=config->lpBinaryPathName;
        return state;
    }
    bool enableAutomatic(const std::function<bool()>& current={}) {
        ServiceHandle manager(OpenSCManagerW(nullptr,nullptr,SC_MANAGER_CONNECT));
        if(!manager.value){lastError_=GetLastError();return false;}
        ServiceHandle service(OpenServiceW(manager.value,L"EarlyStartService",SERVICE_CHANGE_CONFIG));
        if(!service.value){lastError_=GetLastError();return false;}
        if(current&&!current())return false;
        const bool ok=ChangeServiceConfigW(service.value,SERVICE_NO_CHANGE,SERVICE_AUTO_START,SERVICE_NO_CHANGE,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr)!=FALSE;
        lastError_=ok?0:GetLastError();return ok;
    }
    bool start(const std::function<bool()>& current={}) {
        ServiceHandle manager(OpenSCManagerW(nullptr,nullptr,SC_MANAGER_CONNECT));
        if(!manager.value){lastError_=GetLastError();return false;}
        ServiceHandle service(OpenServiceW(manager.value,L"EarlyStartService",SERVICE_START));
        if(!service.value){lastError_=GetLastError();return false;}
        if(current&&!current())return false;
        const bool ok=StartServiceW(service.value,0,nullptr)!=FALSE;lastError_=ok?0:GetLastError();
        return ok||lastError_==ERROR_SERVICE_ALREADY_RUNNING;
    }
    ULONGLONG now()const{return GetTickCount64();}
    void pause()const{Sleep(50);}
};
inline nlohmann::json asJson(const State& state) {
    return {{"known",state.known},{"installed",state.installed},{"automatic",state.known&&state.startType==SERVICE_AUTO_START},{"running",state.known&&state.status==SERVICE_RUNNING},{"startType",state.startType},{"state",state.status},{"win32Error",state.error}};
}
template<class Probe> inline bool filesPresentWith(const State& state,Probe probe) {
    if(!state.known||!state.installed)return false;
    const auto& path=state.binaryPath;
    if(_wcsicmp(path.c_str(),L"C:\\EarlyStart\\EarlyStart.exe") &&
       _wcsicmp(path.c_str(),L"\"C:\\EarlyStart\\EarlyStart.exe\""))return false;
    return probe(L"C:\\EarlyStart",true) && probe(L"C:\\EarlyStart\\EarlyStart.exe",false) &&
           probe(L"C:\\EarlyStart\\Cassia.dll",false);
}
inline bool filesPresent(const State& state) {
    return filesPresentWith(state,[](const wchar_t* file,bool directory){
        WIN32_FILE_ATTRIBUTE_DATA data{};
        if(!GetFileAttributesExW(file,GetFileExInfoStandard,&data) ||
           (data.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT))return false;
        if(directory)return (data.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0;
        return !(data.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY) && (data.nFileSizeHigh||data.nFileSizeLow);
    });
}
inline bool launchFilePresent(const std::wstring& powerControl) {
    if(powerControl.empty())return false;
    const auto bat=powerControl+L"\\YeManSteam.bat";
    WIN32_FILE_ATTRIBUTE_DATA data{};
    return GetFileAttributesExW(bat.c_str(),GetFileExInfoStandard,&data) &&
        !(data.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)) &&
        (data.nFileSizeHigh||data.nFileSizeLow);
}
inline bool available() {
    WindowsPorts ports;return filesPresent(ports.read());
}
inline nlohmann::json read(){
    WindowsPorts ports;const auto state=ports.read();auto result=asJson(state);
    result["filesPresent"]=filesPresent(state);return result;
}
template<class Ports> nlohmann::json repairWith(Ports& ports,const std::function<bool()>& current={}){const auto result=ensure(ports,current);auto json=asJson(result.state);json["ok"]=result.ok;json["changed"]=result.changed;json["reason"]=result.reason;return json;}
inline nlohmann::json repair(){WindowsPorts ports;return repairWith(ports);}
}
