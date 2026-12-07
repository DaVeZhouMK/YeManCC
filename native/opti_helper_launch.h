#pragma once

#include "process_efficiency.h"

namespace ymcc::optishell {

inline bool createSuspendedHelper(const wchar_t* image, wchar_t* command,
                                  STARTUPINFOEXW& startup, HANDLE childEvent,
                                  PROCESS_INFORMATION& process) {
    SIZE_T bytes = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
    if (!bytes) return false;
    auto* attributes = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(HeapAlloc(GetProcessHeap(), 0, bytes));
    if (!attributes) return false;
    const bool initialized = InitializeProcThreadAttributeList(attributes, 1, 0, &bytes) != FALSE;
    HANDLE inherited[] = {startup.StartupInfo.hStdInput, startup.StartupInfo.hStdOutput,
                          startup.StartupInfo.hStdError, childEvent};
    startup.lpAttributeList = attributes;
    const bool created = initialized && UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
        inherited, sizeof(inherited), nullptr, nullptr) && processEfficiency::createProcess(image, command,
        nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT,
        nullptr, nullptr, &startup.StartupInfo, &process);
    if (initialized) DeleteProcThreadAttributeList(attributes);
    HeapFree(GetProcessHeap(), 0, attributes);
    startup.lpAttributeList = nullptr;
    return created;
}

} // namespace ymcc::optishell
