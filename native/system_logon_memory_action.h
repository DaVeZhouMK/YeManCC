#pragma once
#include <windows.h>
#include <filesystem>
#include <string>

namespace ymcc::systemlogon {
// Worker mechanics only. The caller must hold the exact coordinator grant and
// supply its sticky cancellation event (held until this call returns). The
// install root must come from the SYSTEM owner's trusted installation binding,
// never from the remote offer or a task argument.
enum class MemoryActionStatus { Denied, Failed, Completed, Cancelled, Deadline };
struct MemoryActionResult {
    MemoryActionStatus status=MemoryActionStatus::Failed;
    DWORD childExit=0;
};
namespace detail {
struct MemoryHandle {
    HANDLE value;
    explicit MemoryHandle(HANDLE handle) noexcept : value(handle) {}
    ~MemoryHandle(){if(value)CloseHandle(value);}
    MemoryHandle(const MemoryHandle&)=delete;
    MemoryHandle& operator=(const MemoryHandle&)=delete;
};
inline MemoryActionResult waitOwnedMemoryCleanup(HANDLE process, HANDLE cancelled,
        HANDLE authenticatedOwner, DWORD budgetMs) noexcept {
    using Status = MemoryActionStatus;
    // The lowest signaled index wins. Keep a terminal root's exit receipt and
    // let the caller's Job close end any surviving descendants on every return.
    const HANDLE waitFor[] = {process, cancelled, authenticatedOwner};
    const DWORD count = authenticatedOwner ? 3 : 2;
    const auto result = WaitForMultipleObjects(count, waitFor, FALSE, budgetMs);
    if (result == WAIT_OBJECT_0) {
        DWORD code = 0;
        if (GetExitCodeProcess(process, &code)) return {Status::Completed, code};
        return {Status::Failed};
    }
    if (result == WAIT_OBJECT_0 + 1 || (authenticatedOwner && result == WAIT_OBJECT_0 + 2))
        return {Status::Cancelled};
    if (result == WAIT_TIMEOUT) return {Status::Deadline};
    return {Status::Failed};
}
}

template<class Current>
MemoryActionResult runOwnedMemoryCleanup(const std::filesystem::path& installRoot,
        HANDLE cancelled,Current&& current,DWORD budgetMs=6000,HANDLE authenticatedOwner=nullptr) noexcept {
    using Status=MemoryActionStatus;
    try {
        if(!installRoot.is_absolute()||!cancelled||!budgetMs||budgetMs>6000)
            return {Status::Denied};
        auto locallyLive=[&]{return WaitForSingleObject(cancelled,0)==WAIT_TIMEOUT&&
            (!authenticatedOwner||WaitForSingleObject(authenticatedOwner,0)==WAIT_TIMEOUT);};
        auto admitted=[&]{return locallyLive()&&current()&&locallyLive();};
        if(!admitted())return {Status::Denied};
        const auto dir=installRoot/L"PowerControl"/L"MG-AUTO";
        const auto image=dir/L"memreduct.exe";
        std::wstring command=L"\""+image.native()+L"\" /clear /hide";
        detail::MemoryHandle job(CreateJobObjectW(nullptr,nullptr));
        if(!job.value)return {Status::Failed};
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if(!SetInformationJobObject(job.value,JobObjectExtendedLimitInformation,&limits,sizeof limits))
            return {Status::Failed};
        STARTUPINFOW startup{}; startup.cb=sizeof startup;
        startup.dwFlags=STARTF_USESHOWWINDOW; startup.wShowWindow=SW_HIDE;
        PROCESS_INFORMATION child{};
        if(!admitted())return {Status::Denied};
        if(!CreateProcessW(image.c_str(),command.data(),nullptr,nullptr,FALSE,
                CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,dir.c_str(),&startup,&child))return {Status::Failed};
        detail::MemoryHandle process(child.hProcess),thread(child.hThread);
        if(!AssignProcessToJobObject(job.value,process.value)){
            // Still suspended, never ran and can only be the process we created.
            TerminateProcess(process.value,ERROR_CANCELLED);
            return {Status::Failed};
        }
        if(!admitted())return {Status::Cancelled};
        if(ResumeThread(thread.value)!=1)return {Status::Failed};
        // With a remote owner, observe its kernel process handle alongside
        // cancellation. Hard exit cannot run the Native grant destructor.
        return detail::waitOwnedMemoryCleanup(process.value, cancelled, authenticatedOwner, budgetMs);
    } catch(...) {return {Status::Failed};}
}
} // namespace ymcc::systemlogon
