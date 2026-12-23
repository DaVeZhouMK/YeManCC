#include "../native/rtss/osd_off.h"
#define wmain profileMain
#include "../native/rtss/profile_helper.cpp"
#undef wmain
#include <fstream>
#include <cassert>
#include <cstdio>

namespace fs=std::filesystem;
static DWORD state=0, writes=0;
static bool refuse=false,fail=false;
extern "C" __declspec(dllexport) DWORD SetFlags(DWORD mask,DWORD toggle) {
    if(fail)RaiseException(EXCEPTION_ACCESS_VIOLATION,0,0,nullptr);
    if(mask!=MAXDWORD||toggle){
        ++writes;
        assert(mask==~DWORD(1)&&toggle==0);
        if(!refuse)state=(state&mask)^toggle;
    }
    return state;
}
int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 1;
    const auto root=fs::absolute(argv[1]),profiles=root/L"Profiles";
    if(!fs::create_directory(root)||!fs::create_directory(profiles))return 2;
    const auto config=profiles/L"Config",global=profiles/L"Global";
    const auto yes=[]{return true;};
    using ymcc::rtss::disableOsdSettings;
    auto missing=disableOsdSettings(root,yes);
    assert(!missing.visibility&&!missing.support&&fs::is_empty(profiles));
    std::ofstream(config)<<"[Shared]\nFlags=0000000D\n[Plugins]\nOverlayEditor.dll=1\n";
    std::ofstream(global)<<"[OSD]\nEnableOSD=1\n[Framerate]\nLimit=120\n[Hooking]\nEnableHooking=1\n";
    const auto readFlags=[&]{
        wchar_t s[16]{};
        GetPrivateProfileStringW(L"Shared",L"Flags",L"",s,16,config.c_str());
        return std::wstring(s);
    };
    auto revoked=disableOsdSettings(root,[]{return false;});
    assert(!revoked.visibility&&!revoked.support&&readFlags()==L"0000000D");
    assert(GetPrivateProfileIntW(L"OSD",L"EnableOSD",2,global.c_str())==1);
    auto result=disableOsdSettings(root,yes);
    assert(result.visibility&&result.support&&readFlags()==L"0000000C");
    assert(GetPrivateProfileIntW(L"OSD",L"EnableOSD",2,global.c_str())==0);
    assert(GetPrivateProfileIntW(L"Framerate",L"Limit",0,global.c_str())==120);
    assert(GetPrivateProfileIntW(L"Hooking",L"EnableHooking",0,global.c_str())==1);
    assert(GetPrivateProfileIntW(L"Plugins",L"OverlayEditor.dll",0,config.c_str())==1);
    const auto t=fs::last_write_time(config),u=fs::last_write_time(global);
    result=disableOsdSettings(root,yes);
    assert(result.visibility&&result.support&&fs::last_write_time(config)==t&&fs::last_write_time(global)==u);
    WritePrivateProfileStringW(L"Shared",L"Flags",L"malformed",config.c_str());
    assert(!disableOsdSettings(root,yes).visibility&&readFlags()==L"malformed");
    ymcc::rtss::ProfilePower power;
    const auto mock=GetModuleHandleW(nullptr);
    state=0x8000000D;
    assert(!hideOsd(mock,power)&&state==0x8000000C&&writes==1);
    assert(!hideOsd(mock,power)&&writes==1);
    state=1;refuse=true;
    assert(hideOsd(mock,power)==ERROR_WRITE_FAULT);
    fail=true;
    assert(hideOsd(mock,power)==ERROR_UNHANDLED_EXCEPTION);
    assert(hideOsd(GetModuleHandleW(L"kernel32.dll"),power)==ERROR_PROC_NOT_FOUND);
    std::puts("PASS startup OSD settings, limiter preservation, idempotence, live mute, failure and cancellation");
}
