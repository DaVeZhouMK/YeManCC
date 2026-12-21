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
    const auto current = [] {
        return change != Change::PowerDenied && !(change == Change::PowerRevokedDuringImage && queried) &&
            !(change == Change::PowerRevokedDuringClose && closes > 0);
    };
    const char* evidence=nullptr;
    const auto proof=ymcc::simulated_monitorlossless::findOutput(pid,birth,poll,current,&evidence);
    return {proof,opens,closes,queried,evidence};
}

#ifndef YMCC_LOSSLESS_WINDOW_LIBRARY
int main(){
    using namespace monitor_lossless_fixture;
    using ymcc::simulated_monitorlossless::Output;
    struct Row {const char* name;Change during;bool accept;const char* evidence;ULONGLONG birth=gameBirth,poll=3;};
    const Row rows[]={
        {"stable-covering-output",Change::None,true,"confirmed"},
        {"output-moved-during-process-query",Change::OutputMoved,false,"render-window-does-not-cover-game"},
        {"game-moved-during-process-query",Change::GameMoved,false,"render-window-does-not-cover-game"},
        {"output-minimized-during-process-query",Change::OutputMinimized,false,"window-changed-or-invalid"},
        {"game-minimized-during-process-query",Change::GameMinimized,false,"window-changed-or-invalid"},
        {"game-hwnd-reused-during-process-query",Change::GameReused,false,"window-changed-or-invalid"},
        {"output-hwnd-reused-during-process-query",Change::OutputReused,false,"window-changed-or-invalid"},
        {"output-hidden-during-process-query",Change::OutputHidden,false,"window-changed-or-invalid"},
        {"foreground-changed-during-process-query",Change::ForegroundLost,false,"game-lost-foreground"},
        {"empty-game-window",Change::GameEmpty,false,"window-changed-or-invalid"},
        {"ambiguous-render-outputs",Change::SecondOutput,false,"render-window-ambiguous"},
        {"wrong-render-application",Change::OtherImage,false,"render-image-mismatch"},
        {"output-exited",Change::OutputExited,false,"render-process-liveness-unconfirmed"},
        {"game-exited-during-image-query-with-unchanged-reported-window-pid",Change::GameExited,false,"game-process-liveness-unconfirmed"},
        {"game-lifetime-query-failed",Change::GameWaitFailed,false,"game-process-liveness-unconfirmed"},
        {"wrong-game-process-birth",Change::None,false,"game-birth-unconfirmed",gameBirth-1},
        {"missing-poll-still-rejected-for-fps",Change::None,false,"missing-identity-or-poll",gameBirth,0},
        {"poll-not-newer-than-output-instance",Change::None,false,"poll-not-newer-than-render-process",gameBirth,2},
        {"power-denied-before-window-probe",Change::PowerDenied,false,"power-scope-retired"},
        {"power-revoked-during-image-query",Change::PowerRevokedDuringImage,false,"power-scope-retired"},
        {"power-revoked-at-handle-close",Change::PowerRevokedDuringClose,false,"power-scope-retired"},
    };
    unsigned passed=0;
    for(const auto& row:rows){
        const auto [proof,fixtureOpens,fixtureCloses,imageQueried,evidence]=find(gamePid,row.birth,row.poll,row.during);
        const auto expected=row.accept?Output{reinterpret_cast<std::uintptr_t>(ports::output),outputPid,outputBirth}:Output{};
        const bool powerProbeCorrect = row.during == Change::PowerDenied ? fixtureOpens == 0 && !imageQueried :
            (row.during == Change::PowerRevokedDuringImage || row.during == Change::PowerRevokedDuringClose)
                ? fixtureOpens == 2 && imageQueried : true;
        const bool ok=proof==expected&&fixtureOpens==fixtureCloses&&(!row.accept||imageQueried)&&powerProbeCorrect &&
            evidence && std::string_view(evidence)==row.evidence;
        passed+=ok;
        std::cout<<(ok?"PASS ":"FAIL ")<<row.name<<" proof="<<(proof[0]!=0)<<" opens="<<fixtureOpens<<" closes="<<fixtureCloses<<'\n';
    }
    // The foreground game can be below both the HUD and the LS renderer.
    // The same lifetime checks apply to the HUD even without an FPS sample.
    unsigned total=static_cast<unsigned>(std::size(rows));
    auto checkHud=[&](Change during,ULONGLONG birth,DWORD selectedPid,bool above,bool staysAbove,
                      bool expect,bool noOpens,const char* name){
        using namespace ports;
        queried=false;gameHandleOpen=gameCanWait=false;opens=closes=0;change=during;
        unsigned checks=0;
        const auto candidate=ymcc::simulated_monitorlossless::coveringOutput(game,selectedPid,birth,[]{
            return change!=Change::PowerDenied&&!(change==Change::PowerRevokedDuringImage&&queried)&&
                !(change==Change::PowerRevokedDuringClose&&closes>0);
        },[&](HWND w){return w==output&&(++checks==1?above:staysAbove);});
        const bool ok=candidate==(expect?output:nullptr)&&opens==closes&&(!noOpens||!opens)&&
            (!expect||(checks==2&&queried));
        passed+=ok;++total;
        std::cout<<(ok?"PASS ":"FAIL ")<<"HUD "<<name<<" opens="<<opens<<" closes="<<closes<<'\n';
    };
    for(const auto& row:rows)if(row.poll==3)
        checkHud(row.during,row.birth,gamePid,true,true,row.accept,row.during==Change::PowerDenied,row.name);
    checkHud(Change::None,gameBirth,gamePid,false,false,false,true,"already-above-or-on-other-display");
    checkHud(Change::None,gameBirth,gamePid,true,false,false,false,"z-order-changed-during-proof");
    checkHud(Change::None,gameBirth,41,true,true,false,true,"foreground-is-not-selected-game");
    checkHud(Change::None,0,gamePid,true,true,false,true,"no-game-birth");
    std::cout<<"SUMMARY "<<passed<<'/'<<total<<'\n';
    return passed==total?0:1;
}
#endif
