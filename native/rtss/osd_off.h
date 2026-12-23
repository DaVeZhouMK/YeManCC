#pragma once
#include <windows.h>
#include <filesystem>
#include <functional>
#include <cwchar>

namespace ymcc::rtss {
// Only the OSD bit is ours. In particular Flags also carries limiter state.
// Called once at startup under g_rtssBridgeMx, never from the frame sampler.
struct OsdSettings { bool visibility=false, support=false; };
inline OsdSettings disableOsdSettings(const std::filesystem::path& root,const std::function<bool()>& current) {
    const auto profiles=root/L"Profiles";
    const auto ordinary=[](const auto& path,bool directory){
        const auto a=GetFileAttributesW(path.c_str());
        return a!=INVALID_FILE_ATTRIBUTES && !(a&FILE_ATTRIBUTE_REPARSE_POINT) &&
               !!(a&FILE_ATTRIBUTE_DIRECTORY)==directory;
    };
    OsdSettings result;
    if(!current()||!root.is_absolute()||!ordinary(root,true)||!ordinary(profiles,true))return result;
    const auto config=profiles/L"Config", global=profiles/L"Global";
    if(ordinary(config,false)){
        wchar_t flags[16]{};
        const auto n=GetPrivateProfileStringW(L"Shared",L"Flags",L"",flags,16,config.c_str());
        if(n==8 && std::wcsspn(flags,L"0123456789abcdefABCDEF")==8){
            const auto bits=std::wcstoul(flags,nullptr,16);
            if(!(bits&1u))result.visibility=true;
            else {
                wchar_t value[9]{},check[16]{};
                swprintf_s(value,L"%08lX",bits&~1ul);
                result.visibility=current() && WritePrivateProfileStringW(L"Shared",L"Flags",value,config.c_str()) &&
                    GetPrivateProfileStringW(L"Shared",L"Flags",L"",check,16,config.c_str())==8 &&
                    !_wcsicmp(value,check);
            }
        }
    }
    if(ordinary(global,false)){
        const auto read=[&]{
            wchar_t value[8]{};
            return GetPrivateProfileStringW(L"OSD",L"EnableOSD",L"",value,8,global.c_str())==1?value[0]:L'?';
        };
        const auto enabled=read();
        result.support=enabled==L'0'||(enabled==L'1'&&current()&&
            WritePrivateProfileStringW(L"OSD",L"EnableOSD",L"0",global.c_str())&&read()==L'0');
    }
    return result;
}
}
