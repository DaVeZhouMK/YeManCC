// Win32 seams for the production Lossless output proof. No real windows or processes.
#include <windows.h>
#include <cstdlib>
#include <iostream>
#include <string_view>
#include "fixtures/monitor_lossless_window_seam.h"

namespace monitor_lossless_fixture::ports {
int gameWindow, lsWindow, otherWindow, gameProcess, lsProcess;
const auto game=reinterpret_cast<HWND>(&gameWindow), output=reinterpret_cast<HWND>(&lsWindow), other=reinterpret_cast<HWND>(&otherWindow);
Change change;
bool queried, gameHandleOpen, gameCanWait;
unsigned opens, closes;
HWND WINAPI fakeForeground(){return queried&&change==Change::ForegroundLost?other:game;}
DWORD WINAPI fakeWindowPid(HWND window, LPDWORD pid){
    if(window!=game&&window!=output)std::abort();
    *pid=window==game?(queried&&change==Change::GameReused?53:gamePid):(queried&&change==Change::OutputReused?57:outputPid);
    return 1;
}
BOOL WINAPI fakeIconic(HWND window){return queried&&((window==game&&change==Change::GameMinimized)||(window==output&&change==Change::OutputMinimized));}
BOOL WINAPI fakeVisible(HWND window){return window!=output||!queried||change!=Change::OutputHidden;}
HWND WINAPI fakeFind(HWND parent,HWND after,LPCWSTR cls,LPCWSTR title){
    if(parent||title||std::wstring_view(cls)!=L"LosslessScaling")std::abort();
    if(!after)return output;
    return after==output&&change==Change::SecondOutput?other:nullptr;
}
BOOL WINAPI fakeRect(HWND window,LPRECT rect){
    if(window==game)*rect=queried&&change==Change::GameMoved?RECT{400,400,500,500}:change==Change::GameEmpty?RECT{50,50,50,50}:RECT{20,20,80,80};
    else if(window==output)*rect=queried&&change==Change::OutputMoved?RECT{400,400,500,500}:RECT{0,0,100,100};
    else std::abort();
    return TRUE;
}
HANDLE WINAPI fakeOpen(DWORD rights,BOOL inherit,DWORD pid){
    if(inherit||!(rights&PROCESS_QUERY_LIMITED_INFORMATION)||(pid!=gamePid&&pid!=outputPid))std::abort();
    if(pid==gamePid){gameHandleOpen=true;gameCanWait=(rights&SYNCHRONIZE)!=0;}
    ++opens;
    return pid==gamePid?&gameProcess:&lsProcess;
}
BOOL WINAPI fakeTimes(HANDLE process,LPFILETIME created,LPFILETIME,LPFILETIME,LPFILETIME){
    if(process!=&gameProcess&&process!=&lsProcess)std::abort();
    const auto birth=process==&gameProcess?gameBirth:outputBirth;
    *created={static_cast<DWORD>(birth),static_cast<DWORD>(birth>>32)};
    return TRUE;
}
BOOL WINAPI fakeImage(HANDLE process,DWORD,LPWSTR path,PDWORD count){
    if(process!=&lsProcess)std::abort();
    queried=true;
    const std::wstring_view image=change==Change::OtherImage?L"G:\\fixture\\Other.exe":L"G:\\fixture\\LosslessScaling.exe";
    if(*count<=image.size())std::abort();
    image.copy(path,image.size());*count=static_cast<DWORD>(image.size());path[*count]=L'\0';return TRUE;
}
DWORD WINAPI fakeWait(HANDLE process,DWORD timeout){
    if(timeout)std::abort();
    if(process==&gameProcess){
        if(!gameHandleOpen||!gameCanWait)std::abort();
        if(change==Change::GameWaitFailed)return WAIT_FAILED;
        return queried&&change==Change::GameExited?WAIT_OBJECT_0:WAIT_TIMEOUT;
    }
    if(process!=&lsProcess)std::abort();
    return change==Change::OutputExited?WAIT_OBJECT_0:WAIT_TIMEOUT;
}
BOOL WINAPI fakeClose(HANDLE process){if(process==&gameProcess){if(!gameHandleOpen)std::abort();gameHandleOpen=false;}else if(process!=&lsProcess)std::abort();++closes;return TRUE;}
}
#define GetForegroundWindow monitor_lossless_fixture::ports::fakeForeground
#define GetWindowThreadProcessId monitor_lossless_fixture::ports::fakeWindowPid
#define IsIconic monitor_lossless_fixture::ports::fakeIconic
#define IsWindowVisible monitor_lossless_fixture::ports::fakeVisible
#define FindWindowExW monitor_lossless_fixture::ports::fakeFind
#define GetWindowRect monitor_lossless_fixture::ports::fakeRect
#define OpenProcess monitor_lossless_fixture::ports::fakeOpen
#define GetProcessTimes monitor_lossless_fixture::ports::fakeTimes
#define QueryFullProcessImageNameW monitor_lossless_fixture::ports::fakeImage
#define WaitForSingleObject monitor_lossless_fixture::ports::fakeWait
#define CloseHandle monitor_lossless_fixture::ports::fakeClose
#define monitorlossless simulated_monitorlossless
#include "monitor_lossless_output.h"
#undef monitorlossless

monitor_lossless_fixture::Readback monitor_lossless_fixture::find(unsigned long pid,std::uint64_t birth,std::uint64_t poll,Change during){
    using namespace ports;
    queried=false;gameHandleOpen=gameCanWait=false;opens=closes=0;change=during;
    const auto proof=ymcc::simulated_monitorlossless::findOutput(pid,birth,poll);
    return {proof,opens,closes,queried};
}

#ifndef YMCC_LOSSLESS_WINDOW_LIBRARY
int main(){
    using namespace monitor_lossless_fixture;
    using ymcc::simulated_monitorlossless::Output;
    struct Row {const char* name;Change during;bool accept;ULONGLONG birth=gameBirth,poll=3;};
    const Row rows[]={
        {"stable-covering-output",Change::None,true},
        {"output-moved-during-process-query",Change::OutputMoved,false},
        {"game-moved-during-process-query",Change::GameMoved,false},
        {"output-minimized-during-process-query",Change::OutputMinimized,false},
        {"game-minimized-during-process-query",Change::GameMinimized,false},
        {"game-hwnd-reused-during-process-query",Change::GameReused,false},
        {"output-hwnd-reused-during-process-query",Change::OutputReused,false},
        {"output-hidden-during-process-query",Change::OutputHidden,false},
        {"foreground-changed-during-process-query",Change::ForegroundLost,false},
        {"empty-game-window",Change::GameEmpty,false},
        {"ambiguous-render-outputs",Change::SecondOutput,false},
        {"wrong-render-application",Change::OtherImage,false},
        {"output-exited",Change::OutputExited,false},
        {"game-exited-during-image-query-with-unchanged-reported-window-pid",Change::GameExited,false},
        {"game-lifetime-query-failed",Change::GameWaitFailed,false},
        {"wrong-game-process-birth",Change::None,false,gameBirth-1},
        {"poll-not-newer-than-output-instance",Change::None,false,gameBirth,2},
    };
    unsigned passed=0;
    for(const auto& row:rows){
        const auto [proof,fixtureOpens,fixtureCloses,imageQueried]=find(gamePid,row.birth,row.poll,row.during);
        const auto expected=row.accept?Output{reinterpret_cast<std::uintptr_t>(ports::output),outputPid,outputBirth}:Output{};
        const bool ok=proof==expected&&fixtureOpens==fixtureCloses&&(!row.accept||imageQueried);
        passed+=ok;
        std::cout<<(ok?"PASS ":"FAIL ")<<row.name<<" proof="<<(proof[0]!=0)<<" opens="<<fixtureOpens<<" closes="<<fixtureCloses<<'\n';
    }
    std::cout<<"SUMMARY "<<passed<<'/'<<std::size(rows)<<'\n';
    return passed==std::size(rows)?0:1;
}
#endif
