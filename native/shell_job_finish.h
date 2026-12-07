#pragma once

#include <windows.h>

namespace ymcc::shelljob {

inline void finish(HANDLE job, HANDLE process, HANDLE rollbackEvent, bool observedNaturalExit,
                   bool timedOut, bool cancelled, bool outputOverflow) noexcept {
    if (rollbackEvent && !observedNaturalExit && (timedOut || cancelled || outputOverflow)) {
        SetEvent(rollbackEvent);
        (void)WaitForSingleObject(process, 3000);
    }
    // Descendants may still own pipe writers after the root exits.
    const DWORD exitCode = timedOut ? ERROR_TIMEOUT : cancelled ? ERROR_CANCELLED :
        outputOverflow ? ERROR_BUFFER_OVERFLOW : ERROR_SUCCESS;
    TerminateJobObject(job, exitCode);
    WaitForSingleObject(process, 1000);
}

} // namespace ymcc::shelljob
