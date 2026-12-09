#pragma once
#include <windows.h>
#include <sddl.h>
#include <algorithm>
#include <string>
#include <vector>
#include "network_acceleration_logon_runtime.h"

namespace ymcc::homenetwork {
// One child-local rendezvous for the already authenticated HomeStart. Neither
// event is a grant: the Native permit and original caller still gate dispatch.
class Rendezvous final {
    using Handle=systemlogon::detail::MemoryHandle;
    Handle request_{nullptr}, done_{nullptr};
    std::wstring key_;
public:
    static constexpr wchar_t variable[]=L"YEMAN_HOME_NETWORK_V1=";
    void prepare() noexcept {
        try {
            networklogon::DemandKey raw{};
            if(BCryptGenRandom(nullptr,raw.data(),static_cast<ULONG>(raw.size()),BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0||
                !networklogon::keyed(raw))return;
            auto key=networklogon::encodeDemandKey(raw);
            const auto name=L"Local\\YeManCC.HomeNetwork.v1."+key;
            PSECURITY_DESCRIPTOR descriptor=nullptr;
            if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"D:P(A;;GA;;;SY)(A;;GA;;;BA)S:(ML;;NW;;;HI)",
                SDDL_REVISION_1,&descriptor,nullptr))return;
            struct Free {PSECURITY_DESCRIPTOR p;~Free(){LocalFree(p);}} free{descriptor};
            SECURITY_ATTRIBUTES security{sizeof(security),descriptor,FALSE};
            const auto create=[&](const std::wstring& eventName) {
                const auto event=CreateEventW(&security,TRUE,FALSE,eventName.c_str());
                if(event&&GetLastError()==ERROR_ALREADY_EXISTS){CloseHandle(event);return static_cast<HANDLE>(nullptr);}
                return event;
            };
            request_.value=create(name+L".Request");
            if(request_.value)done_.value=create(name+L".Done");
            if(done_.value)key_=std::move(key);
        }catch(...){}
    }
    ~Rendezvous(){if(done_.value)SetEvent(done_.value);}
    std::vector<wchar_t> environment() const {
        auto* inherited=GetEnvironmentStringsW();
        if(!inherited)return {};
        struct Free {LPWCH p;~Free(){FreeEnvironmentStringsW(p);}} free{inherited};
        std::vector<std::wstring> entries;
        for(const auto* item=inherited;*item;item+=wcslen(item)+1)
            if(_wcsnicmp(item,variable,std::size(variable)-1)!=0)entries.emplace_back(item);
        entries.emplace_back(std::wstring(variable)+(key_.empty()?L"blocked":key_));
        std::sort(entries.begin(),entries.end(),[](const auto& a,const auto& b){return _wcsicmp(a.c_str(),b.c_str())<0;});
        std::vector<wchar_t> block;
        for(const auto& entry:entries){block.insert(block.end(),entry.begin(),entry.end());block.push_back(0);}
        block.push_back(0);
        return block;
    }
    // No waiting past the original request. Cancellation and child exit wake
    // the caller immediately. A signaled Request is only an instruction to
    // recheck, never authorization to use a later Ready publication.
    bool requested(HANDLE cancellation,HANDLE child,ULONGLONG deadline) const noexcept {
        if(key_.empty()||!cancellation||!child)return false;
        const auto now=GetTickCount64();
        if(now>=deadline)return false;
        const HANDLE handles[]{cancellation,child,request_.value};
        return WaitForMultipleObjects(static_cast<DWORD>(std::size(handles)),handles,FALSE,
            static_cast<DWORD>((std::min)(deadline-now,3000ull)))==WAIT_OBJECT_0+2&&GetTickCount64()<deadline;
    }
};
// No shell interpolation of executable path, BAT path, key or user text. The
// fixed BAT filename is resolved in the explicit current directory; cmd and
// its environment are private to this child.
template<class Current>
inline HANDLE startBootBat(const std::wstring& directory,Rendezvous& open,Current&& current) {
    wchar_t system[MAX_PATH]{};
    const auto size=GetSystemDirectoryW(system,static_cast<UINT>(std::size(system)));
    if(!size||size>=std::size(system))return nullptr;
    if(directory.empty())return nullptr;
    const auto bat=directory+L"\\YeManSteam.bat";
    const auto attributes=GetFileAttributesW(bat.c_str());
    if(attributes==INVALID_FILE_ATTRIBUTES||(attributes&FILE_ATTRIBUTE_DIRECTORY))return nullptr;
    auto environment=open.environment();
    if(environment.empty()||!current())return nullptr;
    const std::wstring cmd=std::wstring(system,size)+L"\\cmd.exe";
    wchar_t command[]=L"cmd.exe /D /S /C .\\YeManSteam.bat";
    STARTUPINFOW startup{sizeof(startup)};
    PROCESS_INFORMATION child{};
    if(!current()||!CreateProcessW(cmd.c_str(),command,nullptr,nullptr,FALSE,CREATE_NO_WINDOW|CREATE_UNICODE_ENVIRONMENT,
        environment.data(),directory.c_str(),&startup,&child))return nullptr;
    CloseHandle(child.hThread);
    return child.hProcess;
}
}
