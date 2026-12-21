// Real editor HWND and Win32 message dispatch on a private desktop. The save,
// power and existing audio output ports are observed without device access.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "screen_touchpad_owner.h"
#include <fstream>
#include <thread>

namespace ct = ymcc::customtouch;
namespace pads = ymcc::screenpads;
using ct::Json;
using Power = ymcc::sleeppower::SharedPowerV1;
static Power power;
static Json cases=Json::array(), durable;
static std::vector<std::wstring> cues;
static std::vector<bool> ownerShows;
static int writes=0;
static bool passed=true, conflict=false, retireBeforeCommit=false, retireAfterCommit=false;

static void check(const char* name,bool ok){cases.push_back({{"name",name},{"ok",ok}});passed&=ok;}
static bool heard(std::initializer_list<std::wstring> expected){
    const bool matches=cues==std::vector<std::wstring>(expected);cues.clear();return matches;
}
static void pump(){MSG m;while(PeekMessageW(&m,nullptr,0,0,PM_REMOVE))DispatchMessageW(&m);}
static HWND sample(int x,int y){return CreateWindowExW(0,L"STATIC",L"",WS_POPUP|WS_VISIBLE,x,y,60,60,nullptr,nullptr,pads::instance,nullptr);}
static void key(WPARAM value){SendMessageW(ct::toolbar,WM_KEYDOWN,value,0);}
static void pulse(WORD buttons,ULONGLONG now){ct::editorButtons(buttons,0,0,now);pump();ct::editorButtons(0,0,0,now+1);}
static std::wstring inputDesktop(){
    const HDESK h=OpenInputDesktop(0,FALSE,DESKTOP_READOBJECTS);wchar_t name[256]{};DWORD size=0;
    if(h){GetUserObjectInformationW(h,UOI_NAME,name,sizeof(name),&size);CloseDesktop(h);}return name;
}
static void run(HDESK desktop){
    if(!SetThreadDesktop(desktop)){check("private-desktop-assigned",false);return;}
    pads::instance=GetModuleHandleW(nullptr);
    const HWND owner=sample(60,60), summon=sample(200,200), rear=sample(300,220);
    check("fixture-windows",owner&&summon&&rear);
    if(!owner||!summon||!rear){if(owner)DestroyWindow(owner);if(summon)DestroyWindow(summon);if(rear)DestroyWindow(rear);return;}
    pads::owner=owner;pads::buttonWindows[0]=summon;pads::buttonWindows[3]=rear;
    ct::monitor={0,0,1280,800};ct::live=true;ct::config=durable=ct::defaults();
    power.generation=7;power.suspendSerial=2;power.observedNotificationSequence=11;power.publicationRevision=12;
    power.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    ct::capturePower=[](Power& value){value=power;return ymcc::sleeppower::powerAdmitted(value);};
    ct::powerCurrent=[](const Power& value){return ymcc::sleeppower::samePowerRevocation(value,power);};
    ct::editorFeedback=[](std::wstring_view cue,const Power& value){
        if(ymcc::sleeppower::samePowerRevocation(value,power))cues.emplace_back(cue);
    };
    ct::showOwner=[](bool show){ownerShows.push_back(show);};
    ct::save=[](const Json& requested,const Json& expected,const std::function<bool()>& current){
        if(retireBeforeCommit)++power.publicationRevision;
        if(!current())return false;
        ++writes;if(conflict||expected!=durable)return false;durable=requested;
        if(retireAfterCommit)++power.publicationRevision;
        return true;
    };
    {
        // Preserve an old input window through a deferred display rebuild.
        auto item=std::make_shared<ct::Item>();item->window=sample(30,30);
        auto other=std::make_shared<ct::Item>();other->kind=0;other->window=sample(50,50);
        ct::items={item,other};ct::config["enabled"]=true;ct::config["gamepad"]=true;
        pads::initialized=true;pads::autoHide.visibleMask=32u;pads::autoHide.hidden=true;
        pads::displayTransitionFence.pending=true;
        auto off=durable;off["enabled"]=false;off["keys"]=Json::array();off["gamepad"]=true;
        check("disable-during-deferred-refresh",ct::configure(off));
        pads::displayTransitionFence.pending=false;
        check("disabled-item-ineligible-after-refresh",!ct::itemWanted(*item));
        check("disable-does-not-reveal-idle-group",pads::autoHide.hidden);
        check("disabled-hit-target-hidden",!IsWindowVisible(item->window)&&IsWindowVisible(other->window));
        pads::displayTransitionFence.pending=true;
        off["enabled"]=true;
        check("reenable-reveals",ct::configure(off)&&!pads::autoHide.hidden);
        pads::displayTransitionFence.pending=false;
        check("old-binding-not-reused-before-rebuild",!ct::itemWanted(*item));
        ct::input(*item,WM_POINTERDOWN,17,20,20);
        ct::input(*item,WM_POINTERUP,17,20,20);
        check("old-input-ignored",!item->contact&&!item->pressed&&!ct::heldKeys());
        pads::displayTransitionFence.pending=true;
        item->bindingStale=false; // Model the replacement key for the reverse direction.
        ShowWindow(item->window,SW_SHOWNOACTIVATE);pads::autoHide.hidden=true;
        off["gamepad"]=false;
        check("gamepad-off-preserves-idle-keys",ct::configure(off)&&pads::autoHide.hidden&&
            !IsWindowVisible(other->window)&&IsWindowVisible(item->window));
        pads::displayTransitionFence.pending=false;
        check("gamepad-disabled-unavailable",!ct::itemWanted(*other));
        pads::displayTransitionFence.pending=true;
        check("repeated-off-stays-hidden",ct::configure(off)&&pads::autoHide.hidden);
        pads::displayTransitionFence.pending=false;
        DestroyWindow(other->window);other->window=nullptr;
        DestroyWindow(item->window);item->window=nullptr;ct::items.clear();
        pads::autoHideStop();pads::initialized=false;ct::config=durable;
    }
    {
        WNDCLASSW outline{};outline.lpfnWndProc=DefWindowProcW;outline.hInstance=pads::instance;
        outline.lpszClassName=L"YeManScreenTouchpadOutline";
        check("register-test-outline",RegisterClassW(&outline)!=0);
        ct::resolveKey=[](const std::string&,const std::string&,WORD& vk,bool& shift){vk=VK_INSERT;shift=false;return true;};
        pads::initialized=true;ct::initialize(durable);
        const auto shown=[](){return ct::items.size()==1&&IsWindowVisible(ct::items.front()->window)&&IsWindowVisible(ct::items.front()->outline);};
        check("real-key-created",shown());
        auto off=durable;off["enabled"]=false;
        bool roundTrips=true,retired=true,rebound=true;
        for(int n=0;n<12;++n){
            ShowWindow(owner,SW_HIDE);ShowWindow(owner,SW_SHOWNOACTIVATE);pump();
            roundTrips&=shown()&&ct::config==durable;
            const auto oldTimer=pads::autoHide.timer;
            pads::displayTransitionFence.pending=true;
            retired&=ct::configure(off)&&!ct::visible()&&!IsWindowVisible(ct::items.front()->outline);
            pads::displayTransitionFence.pending=false;
            ct::syncVisibility(false);
            retired&=!ct::visible()&&!IsWindowVisible(ct::items.front()->outline);
            ct::refresh();
            retired&=ct::items.empty();
            rebound&=ct::configure(durable)&&shown();
            rebound&=oldTimer!=0&&pads::autoHide.timer!=oldTimer;
            if(oldTimer)pads::autoHideTimerProc(owner,WM_TIMER,oldTimer,0);
            rebound&=shown();
        }
        check("owner-show-hide-retains-key",roundTrips);
        check("late-reveal-cannot-restore-disabled-window",retired);
        check("fresh-window-survives-retired-timer",rebound);
        if(!ct::items.empty()){
            const auto previous=ct::items.front();
            auto changed=durable;
            changed["keys"][0]["keys"][0]["code"]="Delete";
            ct::resolveKey=[](const std::string&,const std::string&,WORD& vk,bool& shift){vk=VK_DELETE;shift=false;return true;};
            const bool saved=ct::configure(changed);
            ct::input(*previous,WM_POINTERDOWN,19,20,20);
            check("same-id-rebind-rejects-old-down",saved&&shown()&&ct::items.front()!=previous&&
                previous->retiring&&!previous->contact&&!ct::items.front()->contact&&ct::items.front()->keys==std::vector<WORD>{VK_DELETE});
        }else check("missing-key-before-rebind",false);
        ct::configure(off);pads::autoHideStop();pads::initialized=false;
        ct::config=durable;ct::resolveKey=nullptr;ct::monitor={0,0,1280,800};
    }
    Power stale=power;--stale.observedNotificationSequence;
    check("stale-open-admits-business-without-sound",ct::begin(&stale)&&heard({}));
    const auto retired=ct::editorTicket;
    check("programmatic-cancel-silent",ct::finish(false)&&heard({})&&writes==0);
    check("open-exactly-once-after-visible",ct::begin(&power)&&IsWindowVisible(ct::toolbar)&&heard({L"ShowModal"}));
    SendMessageW(ct::toolbar,ct::kEditorMessage,7,static_cast<LPARAM>(retired));
    check("old-editor-ticket-no-action",heard({})&&ct::config==durable);
    pulse(0x1000,20);
    check("opening-held-A-cannot-save",ct::editing.load()&&heard({})&&writes==0);
    pulse(0x0100,30);
    check("LB-finds-visible-target",ct::selected=="summon-y"&&heard({L"BasicNav"}));
    pulse(0x0200,40);
    check("RB-includes-visible-rear-button",ct::selected=="native-rear-1"&&heard({L"BasicNav"}));
    key(VK_RIGHT);
    RECT r{};GetWindowRect(rear,&r);
    check("key-right-moves-and-sounds-once",r.left==303&&heard({L"BasicNav"})&&writes==0);
    SetWindowPos(rear,nullptr,1220,220,0,0,SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE);
    const auto moved=ct::config;
    key(VK_RIGHT);
    check("clamped-direction-does-not-write-draft-or-sound",ct::config==moved&&heard({}));
    SendMessageW(ct::toolbar,WM_COMMAND,MAKEWPARAM(3,BN_CLICKED),reinterpret_cast<LPARAM>(GetDlgItem(ct::toolbar,1)));
    check("foreign-control-cannot-reset",ct::config==moved&&heard({}));
    SendMessageW(GetDlgItem(ct::toolbar,3),BM_CLICK,0,0);
    check("real-reset-button-only-changes-draft",ct::config["positions"].empty()&&heard({L"DefaultOk"})&&writes==0);
    SendMessageW(GetDlgItem(ct::toolbar,3),BM_CLICK,0,0);
    check("repeated-reset-silent",heard({})&&writes==0);
    ct::layoutPointer(summon,"summon-y",WM_POINTERDOWN,1,4,4,false);
    ct::layoutPointer(summon,"summon-y",WM_POINTERUPDATE,1,20,20,false);
    check("touch-drag-sounds-only-at-release",heard({}));
    const auto dragging=ct::config;
    pulse(0x8,65);
    check("handheld-direction-does-not-steal-drag",ct::config==dragging&&heard({}));
    key(VK_RETURN);key('R');
    check("save-and-reset-do-not-steal-drag",ct::editing.load()&&ct::config==dragging&&writes==0&&heard({}));
    ct::layoutPointer(summon,"summon-y",WM_POINTERUP,1,4,4,false);
    check("touch-release-sounds-once",heard({L"BasicNav"})&&writes==0);
    ct::layoutPointer(rear,"native-rear-1",WM_POINTERDOWN,2,4,4,false);
    ct::layoutPointer(rear,"native-rear-1",WM_POINTERUP,2,4,4,true);
    check("touch-cancel-no-cue",heard({}));
    conflict=true;
    key(VK_RETURN);
    check("save-conflict-keeps-editor-and-stays-silent",ct::editing.load()&&heard({})&&writes==1&&durable["positions"].empty());
    conflict=false;
    pulse(0x1000,90);
    check("confirmed-save-exits-on-one-sound",!ct::editing.load()&&heard({L"DefaultOk"})&&writes==2&&durable==ct::config);
    check("fresh-open",ct::begin(&power)&&heard({L"ShowModal"}));
    SendMessageW(GetDlgItem(ct::toolbar,1),BM_CLICK,0,0);
    check("unchanged-save-closes-without-writing",!ct::editing.load()&&heard({L"HideModal"})&&writes==2);
    check("fresh-open-for-cancel",ct::begin(&power)&&heard({L"ShowModal"}));
    key('R');
    check("reset-before-cancel",heard({L"DefaultOk"}));
    pulse(0,100);pulse(0x2000,101);
    check("gamepad-B-restores-original-draft",!ct::editing.load()&&ct::config==durable&&heard({L"HideModal"})&&writes==2);
    check("fresh-open-for-revocation",ct::begin(&power)&&heard({L"ShowModal"}));
    key('R');check("reset-before-revocation",heard({L"DefaultOk"}));
    ct::editorButtons(0,0,0,120);ct::editorButtons(0x1000,0,0,121);
    ++power.observedNotificationSequence;++power.publicationRevision;
    pump();key(VK_RETURN);
    check("queued-gamepad-and-keyboard-after-revocation-cannot-save",ct::editing.load()&&heard({})&&writes==2);
    pads::ownerOnSuspend();
    check("power-retirement-discards-draft-without-restoring-window",!ct::editing.load()&&!ct::toolbar&&ct::config==durable&&heard({})&&writes==2&&!ownerShows.back());
    check("fresh-scope-can-begin-and-close",ct::begin(&power)&&heard({L"ShowModal"}));
    SendMessageW(ct::toolbar,WM_CLOSE,0,0);
    check("explicit-native-close-only-dismisses",!ct::editing.load()&&heard({L"HideModal"})&&writes==2);
    const auto permit=[] {
        const auto revision=power.publicationRevision;
        return [revision]{return power.publicationRevision==revision;};
    };
    const auto stalePermit=permit();++power.publicationRevision;
    check("stale-business-admission-does-not-open",!ct::begin(&power,stalePermit)&&heard({})&&!ct::toolbar);
    check("begin-with-current-publication",ct::begin(&power,permit())&&heard({L"ShowModal"}));
    key('R');check("publication-test-changes-draft",heard({L"DefaultOk"})&&ct::config!=durable);
    ++power.publicationRevision;key(VK_RETURN);
    check("new-ready-publication-does-not-authorize-old-save",ct::editing.load()&&heard({})&&writes==2);
    key(VK_ESCAPE);
    check("superseded-editor-cancels-and-returns-owner-silently",!ct::editing.load()&&!ct::toolbar&&ct::config==durable&&heard({})&&ownerShows.back());
    check("begin-for-commit-boundary",ct::begin(&power,permit())&&heard({L"ShowModal"}));
    key('R');check("commit-boundary-draft",heard({L"DefaultOk"}));
    retireBeforeCommit=true;key(VK_RETURN);retireBeforeCommit=false;
    check("superseded-at-replace-does-not-write",ct::editing.load()&&heard({})&&writes==2&&ct::config!=durable);
    key(VK_ESCAPE);
    check("cancels-after-denied-commit",!ct::editing.load()&&ct::config==durable&&heard({}));
    check("begin-for-late-revocation",ct::begin(&power,permit())&&heard({L"ShowModal"}));
    key('R');check("late-revocation-draft",heard({L"DefaultOk"}));
    retireAfterCommit=true;key(VK_RETURN);retireAfterCommit=false;
    check("committed-once-without-late-success-cue",!ct::editing.load()&&!ct::toolbar&&ct::config==durable&&heard({})&&writes==3);
    check("new-publication-does-not-replay-committed-save",ct::begin(&power,permit())&&heard({L"ShowModal"}));
    key(VK_RETURN);
    check("unchanged-saved-draft-remains-durable",!ct::editing.load()&&ct::config==durable&&heard({L"HideModal"})&&writes==3);
    ct::finish(false,false);ct::live=false;
    pads::owner=nullptr;pads::buttonWindows[0]=pads::buttonWindows[3]=nullptr;
    DestroyWindow(rear);DestroyWindow(summon);DestroyWindow(owner);
}

int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 2;
    {
        struct Frame {unsigned screenButtons=2,buttons=0;short lxShort=0,lyShort=0,rxShort=0,ryShort=0;
            int rawLtByte=0,rawRtByte=0;float ltRaw=0,rtRaw=0,lt=0,rt=0;};
        auto guide=std::make_shared<ct::Item>();
        guide->kind=ct::guideKind;guide->contact=1;guide->generation=ct::inputGeneration;guide->pressed=true;
        ct::items={guide};
        auto frame=[](){ct::rebuildPadLocked();Frame f;ct::merge(f,ct::pad);return f;};
        check("guide-held",frame().screenButtons==3&&ct::hasPadInput.load()&&frame().screenButtons==3);
        guide->contact=0;
        check("guide-up",frame().screenButtons==2&&!ct::hasPadInput.load());
        guide->contact=2;guide->feedbackOnly=true;
        check("guide-feedback-only",frame().screenButtons==2);
        guide->feedbackOnly=false;guide->generation++;
        check("guide-stale",frame().screenButtons==2);
        guide->generation=ct::inputGeneration;guide->kind=9;
        const auto menu=frame();
        check("menu-independent",menu.buttons==0x10&&menu.screenButtons==2);
        ct::items.clear();ct::rebuildPadLocked();
    }
    const auto before=inputDesktop();
    const auto name=L"YMCC_CustomTouchFeedback_"+std::to_wstring(GetCurrentProcessId());
    HDESK desktop=CreateDesktopW(name.c_str(),nullptr,nullptr,0,GENERIC_ALL,nullptr);
    if(!desktop)return 3;
    std::thread worker(run,desktop);worker.join();
    check("private-desktop-closed",CloseDesktop(desktop)!=FALSE);
    check("active-input-desktop-unchanged",!before.empty()&&before==inputDesktop());
    std::ofstream report(std::filesystem::path(argv[1]),std::ios::binary);
    report<<Json{{"ok",passed},{"cases",cases},{"checks",cases.size()},{"realWin32Windows",true},
        {"physicalInputs",false},{"realAudio",false},{"realSleep",false},{"realSettingsWrites",false}}.dump(2);
    return passed?0:1;
}
