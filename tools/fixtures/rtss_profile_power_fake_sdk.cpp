#include <windows.h>
#include <cwchar>
static void pulse(const wchar_t* env){
    wchar_t name[200]{};
    const auto n=GetEnvironmentVariableW(env,name,200);
    if(!n||n>=200)return;
    if(const auto event=OpenEventW(EVENT_MODIFY_STATE,FALSE,name)){SetEvent(event);CloseHandle(event);}
}
static void block(const wchar_t* stage){
    wchar_t mode[40]{},name[200]{};
    const auto n=GetEnvironmentVariableW(L"YMCC_RTSS_PROFILE_TEST_STAGE",mode,40);
    if(!n||n>=40||wcscmp(mode,stage))return;
    pulse(L"YMCC_RTSS_PROFILE_TEST_ENTERED");
    const auto length=GetEnvironmentVariableW(L"YMCC_RTSS_PROFILE_TEST_RELEASE",name,200);
    if(!length||length>=200)return;
    if(const auto event=OpenEventW(SYNCHRONIZE,FALSE,name)){WaitForSingleObject(event,2500);CloseHandle(event);}
}
extern "C" __declspec(dllexport) void LoadProfile(const char*){block(L"load");}
extern "C" __declspec(dllexport) void UpdateProfiles(){pulse(L"YMCC_RTSS_PROFILE_TEST_UPDATED");block(L"update");}
