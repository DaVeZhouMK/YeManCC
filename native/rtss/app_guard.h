#pragma once
#include <windows.h>
#include <tlhelp32.h>

namespace ymcc::rtssguard {
inline bool loaded() noexcept {return GetModuleHandleW(L"RTSSHooks64.dll")!=nullptr;}
inline bool enabled() noexcept {
    PROCESS_MITIGATION_EXTENSION_POINT_DISABLE_POLICY policy{};
    return GetProcessMitigationPolicy(GetCurrentProcess(),ProcessExtensionPointDisablePolicy,&policy,sizeof policy)
        &&policy.DisableExtensionPoints;
}
inline bool hostPresent() noexcept {
    DWORD session=0;
    if(!ProcessIdToSessionId(GetCurrentProcessId(),&session))return false;
    HANDLE snap=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);
    if(snap==INVALID_HANDLE_VALUE)return false;
    PROCESSENTRY32W entry{sizeof entry};
    bool found=false;
    for(BOOL more=Process32FirstW(snap,&entry);more;more=Process32NextW(snap,&entry)){
        if(_wcsicmp(entry.szExeFile,L"RTSSHooksLoader64.exe")&&_wcsicmp(entry.szExeFile,L"RTSS.exe"))continue;
        DWORD peer=0;
        if(ProcessIdToSessionId(entry.th32ProcessID,&peer)&&peer==session){found=true;break;}
    }
    CloseHandle(snap);
    return found;
}
// This policy is process-wide and sticky. Keep legacy input extensions available
// on machines without RTSS. Never change an OS policy outside our own process.
struct Result {bool requested=false,preloaded=false;DWORD error=0;};
inline Result protect(bool startingHost=false) noexcept {
    Result r;
    r.preloaded=loaded();
    if(!startingHost&&!r.preloaded&&!hostPresent())return r;
    wchar_t optOut[3]{};
    if(GetEnvironmentVariableW(L"YMCC_RTSS_LEGACY_EXTENSIONS",optOut,3)==1&&optOut[0]==L'1')return r;
    r.requested=true;
    if(!enabled()){
        PROCESS_MITIGATION_EXTENSION_POINT_DISABLE_POLICY policy{};
        policy.DisableExtensionPoints=1;
        if(!SetProcessMitigationPolicy(ProcessExtensionPointDisablePolicy,&policy,sizeof policy))r.error=GetLastError();
        else if(!enabled())r.error=ERROR_INVALID_STATE;
    }
    return r;
}
inline Result startup;
// Only inspect a browser PID supplied by our own WebView. Never infer
// absence from an incomplete snapshot, process exit or stale PID.
inline const char* browserHook(DWORD pid) noexcept {
    if(!pid)return "unknown";
    HANDLE process=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
    if(!process)return "unknown";
    const char* status="unknown";
    HANDLE snapshot=CreateToolhelp32Snapshot(TH32CS_SNAPMODULE,pid);
    if(snapshot!=INVALID_HANDLE_VALUE){
        MODULEENTRY32W entry{sizeof entry};
        if(Module32FirstW(snapshot,&entry)&&!_wcsicmp(entry.szModule,L"msedgewebview2.exe")){
            for(;;){
                if(!Module32NextW(snapshot,&entry)){
                    if(GetLastError()==ERROR_NO_MORE_FILES)status="not-observed";
                    break;
                }
                if(!_wcsicmp(entry.szModule,L"RTSSHooks64.dll")){status="loaded";break;}
            }
        }
        CloseHandle(snapshot);
    }
    if(WaitForSingleObject(process,0)!=WAIT_TIMEOUT)status="unknown";
    CloseHandle(process);
    return status;
}
}
