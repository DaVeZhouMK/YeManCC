#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <iostream>
#include <stdexcept>
static HOOKPROC callback=nullptr;
static TIMERPROC timerCallback=nullptr;
static UINT_PTR timerId=0;
static HWND target=reinterpret_cast<HWND>(1);
static ULONGLONG tick=1000;
static unsigned installs=0,removes=0,kills=0,admissions=0,summons=0;
static HHOOK WINAPI attach(int,HOOKPROC proc,HINSTANCE,DWORD){callback=proc;++installs;return reinterpret_cast<HHOOK>(1);}
static BOOL WINAPI detach(HHOOK){callback=nullptr;++removes;return TRUE;}
static HWND WINAPI fixtureForeground(){return target;}
static ULONGLONG WINAPI clockNow(){return tick;}
static UINT_PTR WINAPI arm(HWND,UINT_PTR id,UINT,TIMERPROC proc){timerCallback=proc;timerId=id;return id;}
static BOOL WINAPI disarm(HWND,UINT_PTR){++kills;return TRUE;}
static LRESULT WINAPI next(HHOOK,int,WPARAM,LPARAM){return 0;}
#define SetWindowsHookExW attach
#define UnhookWindowsHookEx detach
#define GetForegroundWindow fixtureForeground
#define GetTickCount64 clockNow
#define SetTimer arm
#define KillTimer disarm
#define CallNextHookEx next
#include "../native/radial_touch_hold.h"
static unsigned checks=0;
static void check(bool pass,const char* why){++checks;if(!pass)throw std::runtime_error(why);}
int main(){try{
    ymcc::radial::PromotedTouchObserver observer;
    bool admitted=true;
    const auto permits=[&](POINT){++admissions;return admitted;};
    const auto fire=[](int,int){++summons;};
    check(!observer.configure(target,true,650,fire,permits,[]{return false;})&&installs==0,"Denied admission installed hook");
    check(!observer.configure(target,true,650,fire,permits,[]{return installs==0;})&&installs==1&&removes==1&&!observer.installed(),"Mid-install revocation did not unhook");
    check(observer.configure(target,true,650,fire,permits,[]{return true;})&&installs==2,"Current admission could not install");
    MSLLHOOKSTRUCT packet{};packet.pt={20,30};
    callback(0,WM_MOUSEMOVE,reinterpret_cast<LPARAM>(&packet));
    check(admissions==0,"Ordinary mouse motion queried power admission");
    packet.dwExtraInfo=0xff515780;
    callback(0,WM_LBUTTONDOWN,reinterpret_cast<LPARAM>(&packet));
    const auto before=kills;
    tick=1100;timerCallback(target,WM_TIMER,timerId,0);
    check(kills==before&&summons==0,"Early queued timer disarmed or fired the new contact");
    tick=1700;timerCallback(reinterpret_cast<HWND>(9),WM_TIMER,timerId,0);
    check(kills==before&&summons==0,"Foreign timer reached the new window owner");
    admitted=false;timerCallback(target,WM_TIMER,timerId,0);
    check(summons==0,"Revoked hold still summoned");
    admitted=true;callback(0,WM_LBUTTONDOWN,reinterpret_cast<LPARAM>(&packet));
    tick=2400;timerCallback(target,WM_TIMER,timerId,0);
    check(summons==1,"Fresh admitted hold no longer summons");
    observer.shutdown();
    check(removes==2&&!observer.installed(),"Retirement leaked installed hook");
    std::cout<<"PASS "<<checks<<" checks\n";return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
