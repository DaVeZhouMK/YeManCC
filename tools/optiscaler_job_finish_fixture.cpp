#include "../native/shell_job_finish.h"

extern "C" __declspec(dllexport) void finish_owned_job(HANDLE job, HANDLE child, HANDLE event) {
    ymcc::shelljob::finish(job, child, event, false, false, true, false);
}
