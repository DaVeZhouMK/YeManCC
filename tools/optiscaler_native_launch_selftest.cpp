#include "../native/opti_helper_launch.h"
#include "../native/shell_job_finish.h"

struct Handle {
    HANDLE value = nullptr;
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};

int wmain(int argc, wchar_t** argv) {
    if (argc != 4) return 201;
    const std::wstring_view mode = argv[1];
    const bool inflight = mode.starts_with(L"Local\\YmccOptiFixture-");
    if (!inflight && mode != L"0" && mode != L"1") return 201;
    Handle event{inflight ? OpenEventW(SYNCHRONIZE | EVENT_MODIFY_STATE, FALSE, argv[1]) :
        CreateEventW(nullptr, TRUE, mode == L"1", nullptr)}, childEvent;
    if (!event.value || !DuplicateHandle(GetCurrentProcess(), event.value, GetCurrentProcess(),
        &childEvent.value, SYNCHRONIZE, TRUE, 0)) return 202;
    SECURITY_ATTRIBUTES inherit{sizeof(inherit), nullptr, TRUE};
    Handle input{CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                            &inherit, OPEN_EXISTING, 0, nullptr)};
    if (input.value == INVALID_HANDLE_VALUE) return 203;
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input.value;
    startup.StartupInfo.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    startup.StartupInfo.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    Handle job{CreateJobObjectW(nullptr, nullptr)};
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job.value || !SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) return 204;

    std::wstring command = argv[3];
    command += L" --ymcc-power-event=" + std::to_wstring(reinterpret_cast<ULONG_PTR>(childEvent.value));
    PROCESS_INFORMATION info{};
    if (!ymcc::optishell::createSuspendedHelper(argv[2], command.data(), startup, childEvent.value, info)) return 205;
    Handle process{info.hProcess}, thread{info.hThread};
    if (!AssignProcessToJobObject(job.value, process.value)) {
        TerminateProcess(process.value, ERROR_ACCESS_DENIED);
        WaitForSingleObject(process.value, 1000);
        return 206;
    }
    if (ResumeThread(thread.value) == DWORD(-1)) return 207;
    if (inflight) {
        const HANDLE wait[] = {event.value, process.value};
        if (WaitForMultipleObjects(2, wait, FALSE, 20000) != WAIT_OBJECT_0) return 209;
        const bool exited = WaitForSingleObject(process.value, 0) == WAIT_OBJECT_0;
        ymcc::shelljob::finish(job.value, process.value, event.value, exited, false, true, false);
    } else if (WaitForSingleObject(process.value, 20000) != WAIT_OBJECT_0) return 207;
    DWORD exit = 0;
    return GetExitCodeProcess(process.value, &exit) ? static_cast<int>(exit) : 208;
}
