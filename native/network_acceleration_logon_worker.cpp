#include "network_acceleration_logon_runtime.h"

// This image must remain asInvoker. Never use the elevated main EXE as the
// Task Scheduler action for the interactive Users group.
int WINAPI wWinMain(HINSTANCE,HINSTANCE,LPWSTR,int) {
    return static_cast<int>(ymcc::networklogon::runScheduledWorker(GetCommandLineW(),ymcc::rtsslogon::sample()));
}
