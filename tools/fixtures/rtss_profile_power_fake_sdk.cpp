#include <windows.h>
#include <cwchar>
#include "rtss/profile_power.h"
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
extern "C" __declspec(dllexport) void LoadProfile(const char*){
    wchar_t mode[40]{};
    GetEnvironmentVariableW(L"YMCC_RTSS_PROFILE_TEST_STAGE",mode,40);
    if(!wcscmp(mode,L"fault-unsupported"))RaiseException(ymcc::rtss::kProfileDispatchedUiNotAttempted,EXCEPTION_NONCONTINUABLE,0,nullptr);
    if(!wcscmp(mode,L"fault-retired"))RaiseException(ymcc::rtss::kProfileDispatchedUiRetired,EXCEPTION_NONCONTINUABLE,0,nullptr);
    if(!wcscmp(mode,L"fault-send-incomplete"))RaiseException(ymcc::rtss::kProfileDispatchedUiSendIncomplete,EXCEPTION_NONCONTINUABLE,0,nullptr);
    block(L"load");
}
extern "C" __declspec(dllexport) void UpdateProfiles(){pulse(L"YMCC_RTSS_PROFILE_TEST_UPDATED");block(L"update");}
