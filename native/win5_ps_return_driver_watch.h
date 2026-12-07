#pragma once
#include "virtual_target_return_record.h"
#include <charconv>
#include <windows.h>
#include <cfgmgr32.h>

namespace ymcc::targetReturn::psDriverWatch {
inline constexpr ULONGLONG observationBudgetMs=40;

struct Watch {
    const char* status="registry-unreadable";
    DWORD error=ERROR_SUCCESS;
    DWORD connected=0,pid=0;
    ULONGLONG written=0;
    bool privilegedPipeOwner=false;
    bool complete=false;
};

inline bool vendorRoot(std::string_view id) {
    const auto folded=detail::fold(id);
    constexpr std::string_view prefix="ROOT\\HIDCLASS\\HM_";
    if(!std::string_view(folded).starts_with(prefix))return false;
    const auto suffix=std::string_view(folded).substr(prefix.size());
    if(suffix.size()==16)return std::all_of(suffix.begin(),suffix.end(),[](char c){return (c>='0'&&c<='9')||(c>='A'&&c<='F');});
    return suffix.size()>=4&&suffix.size()<=10&&std::all_of(suffix.begin(),suffix.end(),[](char c){return c>='0'&&c<='9';});
}

struct ProductionReader {
    ULONGLONG now() const noexcept{return GetTickCount64();}
    CONFIGRET locate(std::wstring& id,DEVINST& node) const noexcept{
        return CM_Locate_DevNodeW(&node,id.data(),CM_LOCATE_DEVNODE_NORMAL);
    }
    Watch read(const std::wstring& id) const {
        struct Key { HKEY handle=nullptr; ~Key(){if(handle)RegCloseKey(handle);} } key;
        const auto path=L"SYSTEM\\CurrentControlSet\\Enum\\"+id+L"\\Device Parameters\\HIDMaestro";
        const auto open=RegOpenKeyExW(HKEY_LOCAL_MACHINE,path.c_str(),0,KEY_READ|KEY_WOW64_64KEY,&key.handle);
        if(open!=ERROR_SUCCESS)return {open==ERROR_FILE_NOT_FOUND||open==ERROR_PATH_NOT_FOUND?"watch-key-not-found":"registry-unreadable",DWORD(open)};
        const auto timestamp=[&](ULONGLONG& value){
            FILETIME t{};
            const auto status=RegQueryInfoKeyW(key.handle,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,&t);
            value=(ULONGLONG(t.dwHighDateTime)<<32)|t.dwLowDateTime;
            return status;
        };
        ULONGLONG before=0,after=0;
        auto error=timestamp(before);
        if(error!=ERROR_SUCCESS)return {"registry-unreadable",DWORD(error)};
        Watch watch;
        const auto dword=[&](const wchar_t* name,DWORD& value){
            DWORD bytes=sizeof(value);
            const auto status=RegGetValueW(key.handle,nullptr,name,RRF_RT_REG_DWORD,nullptr,&value,&bytes);
            return status==ERROR_SUCCESS&&bytes!=sizeof(value)?ERROR_INVALID_DATA:status;
        };
        error=dword(L"OwnerConnected",watch.connected);
        if(error==ERROR_SUCCESS)error=dword(L"OwnerProcessId",watch.pid);
        wchar_t sid[128]{};
        DWORD bytes=sizeof(sid);
        if(error==ERROR_SUCCESS)error=RegGetValueW(key.handle,nullptr,L"OwnerPipeOwner",RRF_RT_REG_SZ|RRF_NOEXPAND,nullptr,sid,&bytes);
        if(error!=ERROR_SUCCESS)return {error==ERROR_FILE_NOT_FOUND?"watch-values-missing":"registry-unreadable",DWORD(error)};
        error=timestamp(after);
        if(error!=ERROR_SUCCESS)return {"registry-unreadable",DWORD(error)};
        if(before!=after)return {"watch-changed-during-read"};
        if(!after||watch.connected>1||!watch.pid||bytes<2*sizeof(wchar_t)||bytes>sizeof(sid)||bytes%sizeof(wchar_t))return {"watch-values-invalid"};
        const auto chars=bytes/sizeof(wchar_t);
        if(sid[chars-1]!=0||std::find(sid,sid+chars-1,L'\0')!=sid+chars-1)return {"watch-values-invalid"};
        const std::wstring_view owner(sid,chars-1);
        watch.privilegedPipeOwner=owner==L"S-1-5-18"||owner==L"S-1-5-32-544";
        watch.written=after;
        watch.complete=true;
        return watch;
    }
};

// Export-time observation only. Even a compatible PID and watch time do not
// prove the old birth, subtree ownership, complete absence, or removal right.
template<class Reader> inline nlohmann::json observe(Reader& reader,std::string_view root,const ProcessIdentity& historic) {
    using J=nlohmann::json;
    const auto result=[](const char* status,bool queried){return J{{"status",status},{"deviceQueried",queried},{"birthProven",false}};};
    ULONGLONG birth=0;
    const auto parse=std::from_chars(historic.creationTime.data(),historic.creationTime.data()+historic.creationTime.size(),birth);
    if(!vendorRoot(root)||!historic.pid||!birth||parse.ec!=std::errc{}||parse.ptr!=historic.creationTime.data()+historic.creationTime.size())
        return result("unsupported-pin-or-host",false);
    const auto start=reader.now();
    const auto expired=[&]{return reader.now()-start>=observationBudgetMs;};
    std::wstring id(root.begin(),root.end());
    DEVINST first=0,last=0;
    const auto locate=reader.locate(id,first);
    if(locate!=CR_SUCCESS)return result(locate==CR_NO_SUCH_DEVNODE?"exact-root-not-located":"root-locate-unknown",true);
    if(!first)return result("root-locate-unknown",true);
    if(expired())return result("read-budget-reached",true);
    const auto watch=reader.read(id);
    if(expired())return result("read-budget-reached",true);
    if(reader.locate(id,last)!=CR_SUCCESS||first!=last)return result("root-changed-or-unreadable",true);
    if(expired())return result("read-budget-reached",true);
    if(!watch.complete){auto out=result(watch.status,true);out["win32Error"]=watch.error;return out;}
    auto out=result("driver-watch-observed",true);
    out["connection"]=watch.connected?"connected":"ended";
    out["ownerRelation"]=watch.pid!=historic.pid?"different-pid":watch.written<birth?"same-pid-watch-before-historical-birth":"same-pid-birth-unverified";
    out["privilegedPipeOwner"]=watch.privilegedPipeOwner;
    out["registryLastWrite100ns"]=std::to_string(watch.written);
    return out;
}

inline nlohmann::json observe(std::string_view root,const ProcessIdentity& historic) {
    ProductionReader reader;
    return observe(reader,root,historic);
}
}
