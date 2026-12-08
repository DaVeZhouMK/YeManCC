#include <windows.h>
#include <cwchar>
#include <cstring>
extern "C" __declspec(dllexport) DWORD SetFlags(DWORD mask, DWORD toggle);
static HMODULE module;
static wchar_t profile[MAX_PATH]{};
static DWORD shadow=1;
static DWORD flags=0x80000005u;
#ifdef _WIN64
static UINT loadedLimit, loadedOsd;
#else
static DWORD hostOsdSupport;
#endif
extern "C" __declspec(dllexport) DWORD SetFlags(DWORD mask, DWORD toggle) {
    flags = (flags & mask) ^ toggle;
    wchar_t config[MAX_PATH]{}, value[9]{};
    GetModuleFileNameW(module, config, MAX_PATH); *std::wcsrchr(config,L'\\')=0;
    wcscat_s(config, L"\\Profiles\\Config");
    swprintf_s(value, L"%08lX", flags);
    WritePrivateProfileStringW(L"Shared", L"Flags", value, config);
    return flags;
}
extern "C" __declspec(dllexport) void LoadProfile(LPCSTR name) {
    if (GetFileAttributesW(L"mock-fault-sdk") != INVALID_FILE_ATTRIBUTES)
        RaiseException(0xe0234567,0,0,nullptr);
    if (std::strcmp(name,"")) RaiseException(0xe0345678,0,0,nullptr);
    GetModuleFileNameW(module,profile,MAX_PATH); *std::wcsrchr(profile,L'\\')=0;
    wcscat_s(profile,L"\\Profiles\\Global");
    shadow=GetPrivateProfileIntW(L"OSD",L"EnableBgnd",1,profile);
#ifdef _WIN64
    loadedLimit=GetPrivateProfileIntW(L"Framerate",L"Limit",UINT_MAX,profile);
    loadedOsd=GetPrivateProfileIntW(L"OSD",L"EnableOSD",UINT_MAX,profile);
#else
    hostOsdSupport=GetFileAttributesW(L"mock-stale-host-osd")!=INVALID_FILE_ATTRIBUTES
        ? 0 : GetPrivateProfileIntW(L"OSD",L"EnableOSD",0,profile);
#endif
}
extern "C" __declspec(dllexport) BOOL GetProfileProperty(LPCSTR name,LPBYTE value,DWORD size) {
    if (size!=sizeof(DWORD)) return FALSE;
#ifndef _WIN64
    if (!std::strcmp(name,"EnableOSD")) { std::memcpy(value,&hostOsdSupport,size);return TRUE; }
#endif
    if (std::strcmp(name,"EnableBgnd")) return FALSE;
    std::memcpy(value,&shadow,size);return TRUE;
}
extern "C" __declspec(dllexport) BOOL SetProfileProperty(LPCSTR name,LPBYTE value,DWORD size) {
    if (size!=sizeof(DWORD)) return FALSE;
#ifndef _WIN64
    if (!std::strcmp(name,"EnableOSD")) {
        if (GetFileAttributesW(L"mock-reject-host-osd")!=INVALID_FILE_ATTRIBUTES) return FALSE;
        std::memcpy(&hostOsdSupport,value,size);return TRUE;
    }
#endif
    if (std::strcmp(name,"EnableBgnd")) return FALSE;
    std::memcpy(&shadow,value,size);return TRUE;
}
extern "C" __declspec(dllexport) void SaveProfile(LPCSTR) {
    WritePrivateProfileStringW(L"OSD",L"EnableBgnd",shadow?L"1":L"0",profile);
}
extern "C" __declspec(dllexport) void UpdateProfiles() {
#ifdef _WIN64
    // A void SDK call returning is not enough for the test: record the
    // values loaded by this x64 helper, not disk values re-read by the client.
    if (!profile[0]) return;
    wchar_t receipt[MAX_PATH]{}, limit[16]{}, osd[16]{};
    wcscpy_s(receipt,profile);
    *std::wcsrchr(receipt,L'\\')=0;
    wcscat_s(receipt,L"\\mock-reload.ini");
    swprintf_s(limit,L"%u",loadedLimit);
    swprintf_s(osd,L"%u",loadedOsd);
    WritePrivateProfileStringW(L"Applied",L"Limit",limit,receipt);
    WritePrivateProfileStringW(L"Applied",L"EnableOSD",osd,receipt);
#else
    if (!profile[0]) return;
    wchar_t receipt[MAX_PATH]{};
    wcscpy_s(receipt,profile);
    *std::wcsrchr(receipt,L'\\')=0;
    wcscat_s(receipt,L"\\mock-host-osd.ini");
    WritePrivateProfileStringW(L"Applied",L"EnableOSD",hostOsdSupport?L"1":L"0",receipt);
#endif
}
BOOL WINAPI DllMain(HINSTANCE h,DWORD r,LPVOID) {if(r==DLL_PROCESS_ATTACH){module=h;DisableThreadLibraryCalls(h);}return TRUE;}
