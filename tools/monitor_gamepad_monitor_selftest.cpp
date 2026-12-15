// Two real HWND carriers on an isolated desktop. Replay the renderer's COM
// message args through Carrier::receive without running WebView or a game.
#define wmain gamepadWindowFixtureMain
#include "monitor_gamepad_status_window_selftest.cpp"
#undef wmain
#define YMCC_MONITOR_NOTICE_NATIVE_TEST
static HWND overtakeMonitorShow=nullptr;
static bool monitorShowOvertaken=false;
static HWND revokeDuringMonitorShow=nullptr;
static void (*revokeMonitorPower)() noexcept=nullptr;
static BOOL monitorSetWindowPos(HWND window,HWND after,int x,int y,int w,int h,UINT flags){
    const auto moved=testSetWindowPos(window,after,x,y,w,h,flags);
    if(moved&&window==revokeDuringMonitorShow&&after==HWND_TOPMOST&&(flags&SWP_SHOWWINDOW)){
        revokeDuringMonitorShow=nullptr;
        revokeMonitorPower();
    }
    if(moved&&window==overtakeMonitorShow&&after==HWND_TOPMOST&&(flags&SWP_SHOWWINDOW)){
        overtakeMonitorShow=nullptr;
        if(simulatedForeground&&SetWindowPos(simulatedForeground,HWND_TOPMOST,x,y,w,h,SWP_NOACTIVATE|SWP_SHOWWINDOW))
            monitorShowOvertaken=GetWindow(window,GW_HWNDPREV)==simulatedForeground;
    }
    return moved;
}
#define GetForegroundWindow testForeground
#define SetWindowPos monitorSetWindowPos
#include "monitor_desktop_hud.h"
#undef SetWindowPos
#undef GetForegroundWindow

namespace {
unsigned committed=0;
bool monitorPower=true;
bool revokeOnFramePlaced=false;
int readMonitorPower(ymcc::sleeppower::SharedPowerV1* power,std::uint32_t bytes){
    if(bytes!=sizeof(*power)||!monitorPower)return 0;
    *power={};
    power->generation=admitted[0];
    power->suspendSerial=admitted[1];
    power->observedNotificationSequence=admitted[2];
    power->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    return 1;
}
void monitorFrame(HWND monitor) noexcept {
    ++committed;
    if(std::exchange(revokeOnFramePlaced,false))monitorPower=false;
    if(active&&active->enabled())active->checkDesktopStack(monitor);
}
}

namespace ymcc::desktophud {
class LayoutMessage final : public Microsoft::WRL::RuntimeClass<
    Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,ICoreWebView2WebMessageReceivedEventArgs> {
    std::wstring source_,body_;
    static HRESULT copy(const std::wstring& text,LPWSTR* out){
        const auto bytes=(text.size()+1)*sizeof(wchar_t);
        *out=static_cast<LPWSTR>(CoTaskMemAlloc(bytes));
        if(!*out)return E_OUTOFMEMORY;
        memcpy(*out,text.c_str(),bytes);
        return S_OK;
    }
public:
    LayoutMessage(const std::string& source,const Json& body):source_(wide(source)),body_(wide(body.dump())){}
    HRESULT STDMETHODCALLTYPE get_Source(LPWSTR* out) override{return copy(source_,out);}
    HRESULT STDMETHODCALLTYPE get_WebMessageAsJson(LPWSTR* out) override{return copy(body_,out);}
    HRESULT STDMETHODCALLTYPE TryGetWebMessageAsString(LPWSTR* out) override{*out=nullptr;return E_NOTIMPL;}
};
struct CarrierTestAccess {
    inline static std::vector<Json> repairs;
    inline static unsigned viewportRequests=0;
    inline static bool revokeOnPost=false;
    inline static HRESULT postResult=S_OK;
    inline static unsigned framePosts=0;
    static void traceViewport(Carrier& carrier){
        viewportRequests=0;
        carrier.testRendererMessage=[](const Json& message){
            if(message.value("event","")=="desktopHud.viewport")++viewportRequests;
        };
    }
    static void traceStack(Carrier& carrier){
        carrier.config.stackRepair=[](const Json& record){repairs.push_back(record);};
    }
    static HWND prepare(Carrier& carrier,HWND anchor){
        Config config;config.anchor=anchor;config.powerAllowed=[]{return monitorPower;};config.visibleFramePlaced=&monitorFrame;
        carrier.initialize(nullptr,config);
        carrier.testFramePost=[](LPCWSTR message)->HRESULT{
            ++framePosts;
            if(std::exchange(revokeOnPost,false))monitorPower=false;
            return message&&*message?postResult:E_INVALIDARG;
        };
        const auto state=std::make_shared<Carrier::State>();
        state->owner=&carrier;state->id=1;state->nonce="gamepad-monitor-private-receipt";
        state->url="https://app.localhost/hud-output.html?hudId=1&nonce="+state->nonce;
        state->global=true;state->monitor=MonitorFromWindow(anchor,MONITOR_DEFAULTTOPRIMARY);
        state->ready=true;
        WNDCLASSW cls{};cls.lpfnWndProc=Carrier::proc;cls.hInstance=GetModuleHandleW(nullptr);
        cls.lpszClassName=L"YMCC_GamepadTestDesktopMonitor";
        check(RegisterClassW(&cls)!=0,"register monitor test window");
        carrier.current=state;
        state->hwnd=CreateWindowExW(hudinput::requiredExStyle|WS_EX_TOPMOST,cls.lpszClassName,L"",WS_POPUP|WS_DISABLED,
            0,0,1,1,nullptr,nullptr,cls.hInstance,state.get());
        check(state->hwnd!=nullptr,"create real monitor window");
        state->lastViewport=Carrier::readViewport(*state);
        return state->hwnd;
    }
    static void frame(Carrier& carrier,unsigned long long seq,bool show=true){
        const auto state=carrier.current;
        check(carrier.frame(state->id,state->nonce,{{"hudId",state->id},{"nonce",state->nonce},
            {"seq",seq},{"expiresAt",wallNow()+6000},{"show",show},{"data",{{"source","ymcc-uniform"}}}}),
            "monitor data frame must be admitted");
    }
    static void layout(Carrier& carrier,unsigned long long seq,bool foreign=false,bool wrongNonce=false,int width=240){
        const auto state=carrier.current;
        const auto args=Microsoft::WRL::Make<LayoutMessage>(foreign?"https://app.localhost/hud-output.html":state->url,
            Json{{"id",31},{"cmd","desktopHud.layout"},{"args",{{"hudId",state->id},
                {"nonce",wrongNonce?"retired-renderer":state->nonce},{"seq",seq},{"width",width},{"height",48},{"position",1}}}});
        if(!args)throw std::bad_alloc{};
        carrier.receive(state,args.Get());
    }
    static void useScopedPower(Carrier& carrier){carrier.config.readFramePower=readMonitorPower;}
    static Json scopedFrame(Carrier& carrier,unsigned long long seq){
        const auto state=carrier.current;
        return carrier.scopedFrame(state->id,state->nonce,{{"hudId",state->id},{"nonce",state->nonce},
            {"seq",seq},{"expiresAt",wallNow()+6000},{"show",true},{"data",{{"source","ymcc-uniform"}}}},admitted);
    }
    static void expire(Carrier& carrier){carrier.current->expires=wallNow()-1;}
};
}

int wmain(){
    using ymcc::desktophud::Carrier;
    using Access=ymcc::desktophud::CarrierTestAccess;
    try{
        Desktop desktop;desktop.open();
        {
            App app(DisplayPath::DesktopComposition,false);app.open();
            app.overlay.useDesktopStack();
            Carrier monitor;
            const auto display=Access::prepare(monitor,app.owner);
            const auto failMapping=[&]{
                rejectLayeredSubmissions=1;
                projectOverlayPower(app.overlay,app.owner,admitted);pump();
                check(app.overlay.needsDesktopRecovery()&&!visual(),"two submissions must fail before monitor layout");
            };
            app.overlay.configure(app.owner,true,{.18,.22,true,true,40},commit,current);
            failMapping();
            constexpr unsigned long long seq=2;
            Access::frame(monitor,seq);pump();
            check(!IsWindowVisible(display)&&!committed&&!visual(),"hidden monitor must not issue a placement receipt");
            const auto before=posts;
            const auto noRecovery=[&](const char* why){pump();check(!IsWindowVisible(display)&&!committed&&!visual()&&posts==before,why);};
            Access::layout(monitor,seq-1);noRecovery("stale layout must not trigger mapping recovery");
            Access::layout(monitor,seq+1);noRecovery("future layout must not trigger mapping recovery");
            Access::layout(monitor,seq,true);noRecovery("foreign source must not trigger mapping recovery");
            Access::layout(monitor,seq,false,true);noRecovery("foreign nonce must not trigger mapping recovery");
            Access::layout(monitor,seq,false,false,0);noRecovery("invalid dimensions must not trigger mapping recovery");
            Access::layout(monitor,seq);pump();
            check(IsWindowVisible(display)&&committed==1&&visual()&&posts==before+1,
                "late monitor layout must restore mapping without another data IPC or input");
            Access::layout(monitor,seq);pump();
            check(committed==2&&posts==before+1,"unchanged monitor layout must not restart or republish mapping");

            ++admitted[1];failMapping();
            Access::expire(monitor);Access::layout(monitor,seq);pump();
            check(!IsWindowVisible(display)&&!visual()&&committed==2,"expired monitor must not trigger mapping recovery");
            monitorPower=false;monitor.sharedPowerChanged();Access::layout(monitor,seq);pump();
            check(!IsWindowVisible(display)&&!visual()&&committed==2,"held shared power must not trigger mapping recovery");
            monitorPower=true;monitor.sharedPowerChanged();++admitted[1];
            Access::layout(monitor,seq);pump();
            check(!IsWindowVisible(display)&&!visual()&&committed==2,"Ready with only the old layout cannot re-arm the monitor");
            const auto retired=posts;
            Access::frame(monitor,seq+1);Access::layout(monitor,seq+1);pump();
            check(IsWindowVisible(display)&&!visual()&&posts==retired,"fresh monitor must not revive an old mapping scope");
            failMapping();
            Access::frame(monitor,seq+2,false);pump();
            app.overlay.setEnabled(false);
            Access::frame(monitor,seq+3);Access::layout(monitor,seq+3);pump();
            check(IsWindowVisible(display)&&!visual(),"explicit mapping OFF must survive a new visible monitor");

            ++admitted[1];
            app.overlay.configure(app.owner,true,{.18,.22,true,true,40},commit,current);
            projectOverlayPower(app.overlay,app.owner,admitted);pump();
            const auto first=visual();
            check(first&&IsWindowVisible(first),"neutral mapping must be visible before induced visibility loss");
            ShowWindow(first,SW_HIDE);
            check(IsWindow(first)&&!IsWindowVisible(first),"test shell hide must leave a valid but hidden mapping HWND");
            const auto lostPosts=posts;
            const auto lostReceipt=receiptCount;
            app.overlay.checkDesktopStack();pump();
            check(posts==lostPosts&&!IsWindowVisible(first),"hidden mapping must not consume monitor recovery without a visible monitor receipt");
            Access::layout(monitor,seq+3);pump();
            const auto restored=visual();
            check(IsWindowVisible(display)&&restored&&IsWindowVisible(restored)&&posts==lostPosts+1,
                "visible monitor must recover a previously shown mapping that became hidden without new input");
            check(receiptCount==lostReceipt+3&&receipts[lostReceipt].stage==DisplayReceipt::ShowFailed&&
                receipts[lostReceipt+1].stage==DisplayReceipt::DesktopRetry&&receipts[lostReceipt+2].stage==DisplayReceipt::FirstFrame&&
                receipts[lostReceipt+2].path==DisplayPath::Layered,
                "visibility loss must use the existing bounded display failure and recovery receipts");
            ShowWindow(restored,SW_HIDE);
            const auto backedOff=posts;
            for(int i=0;i<3;++i){Access::layout(monitor,seq+3);pump();}
            check(IsWindowVisible(display)&&!visual()&&posts==backedOff,
                "repeated visibility loss must exhaust one recovery per shared power scope");
            ++admitted[1];projectOverlayPower(app.overlay,app.owner,admitted);pump();
            const auto rearmed=visual();
            check(rearmed&&IsWindowVisible(rearmed),"new Ready must seed mapping after bounded visibility loss");
            check(DestroyWindow(rearmed)&&!IsWindow(rearmed),"test shell destruction must retire the owned display HWND");
            Access::layout(monitor,seq+3);pump();
            check(IsWindowVisible(display)&&visual()&&IsWindowVisible(visual()),
                "visible monitor must also recover a destroyed mapping in the new scope");

            ++admitted[1];projectOverlayPower(app.overlay,app.owner,admitted);pump();
            LateGame game;
            const auto standalone=visual();
            check(standalone&&!input(),"standalone stack check starts with a locked mapping");
            game.promote(rectangle(standalone));simulatedForeground=game.window;
            rejectStackRaise=standalone;
            app.overlay.checkDesktopStack();pump();
            check(!rejectStackRaise&&visual()==standalone&&IsWindowVisible(standalone)&&
                !app.overlay.needsDesktopRecovery(),"without a monitor receipt the existing visible mapping must be retained");
            Access::layout(monitor,seq+3);pump();
            check(visual()==standalone&&!ymcc::hudstack::foregroundOccludes(standalone,game.window),
                "a successful monitor-backed raise should preserve the existing mapping window");
            game.promote(rectangle(standalone));
            overtakeStackRaise=standalone;stackRaiseOvertaken=false;
            app.overlay.checkDesktopStack();pump();
            check(stackRaiseOvertaken&&visual()==standalone&&ymcc::hudstack::foregroundOccludes(standalone,game.window)&&
                !app.overlay.needsDesktopRecovery(),"standalone overtaken raise must not spend the monitor-backed recovery");
            const auto beforeWithdrawnRaise=receiptCount;
            overtakeStackRaise=standalone;stackRaiseOvertaken=false;hideMonitorDuringStackRaise=display;
            Access::layout(monitor,seq+3);pump();
            check(stackRaiseOvertaken&&!hideMonitorDuringStackRaise&&!IsWindowVisible(display)&&visual()==standalone&&
                !app.overlay.needsDesktopRecovery()&&receiptCount==beforeWithdrawnRaise,
                "monitor withdrawn during an overtaken raise must preserve the existing mapping without charging recovery");
            Access::layout(monitor,seq+3);pump();
            check(IsWindowVisible(display)&&visual()==standalone&&!ymcc::hudstack::foregroundOccludes(standalone,game.window),
                "a new visible monitor placement must raise the preserved mapping");
            const auto verifyFailedRaise=[&]{
                const auto mapped=visual();
                check(mapped&&input(),"raise failure test needs both visible mapping surfaces");
                game.promote(rectangle(mapped));simulatedForeground=game.window;
                check(ymcc::hudstack::foregroundOccludes(mapped,game.window),"foreground must actually cover mapping");
                rejectStackRaise=mapped;
                const auto before=posts;
                const auto beforeReceipt=receiptCount;
                app.overlay.checkDesktopStack();
                Access::layout(monitor,seq+3);pump();
                check(!rejectStackRaise&&!visual()&&!input()&&IsWindowVisible(display)&&posts==before+1,
                    "failed foreground raise must retire both mapping HWNDs, not leave a false visible mapping");
                check(receiptCount==beforeReceipt+1&&receipts[beforeReceipt].stage==DisplayReceipt::ShowFailed&&
                    receipts[beforeReceipt].scope==admitted,"foreground raise failure must use the admitted show-failure receipt");
            };
            app.overlay.configure(app.owner,true,{.18,.22,true,false,41},commit,current);pump();
            verifyFailedRaise();
            const auto failedRaisePosts=posts;
            Access::layout(monitor,seq+3);pump();
            check(visual()&&input()&&!ymcc::hudstack::foregroundOccludes(visual(),game.window)&&posts==failedRaisePosts+1,
                "a current visible monitor must restore mapping above the game without controller input");
            verifyFailedRaise();
            const auto exhausted=posts;
            Access::layout(monitor,seq+3);pump();
            check(!visual()&&!input()&&posts==exhausted,"repeated stack failure may not spin on visible monitor callbacks");

            ++admitted[1];projectOverlayPower(app.overlay,app.owner,admitted);pump();
            verifyFailedRaise();
            const auto heldPosts=posts;
            ++admitted[1];monitorPower=false;monitor.sharedPowerChanged();
            app.overlay.reconcilePower(app.owner,{},[](const PowerScope&){return Frame{};});
            Access::layout(monitor,seq+3);pump();
            check(!visual()&&!input()&&!IsWindowVisible(display)&&posts==heldPosts,
                "sleep must retire stack recovery, not revive old gamepad pixels");
            monitorPower=true;monitor.sharedPowerChanged();
            projectOverlayPower(app.overlay,app.owner,admitted);pump();
            Access::frame(monitor,seq+4);Access::layout(monitor,seq+4);pump();
            check(visual()&&IsWindowVisible(display)&&!ymcc::hudstack::foregroundOccludes(visual(),game.window),
                "the new Ready must restore both windows without controller activity");
            const auto verifyOvertakenRaise=[&]{
                const auto covered=visual();
                check(covered&&input(),"overtaken raise starts with both mapping surfaces");
                game.promote(rectangle(covered));
                overtakeStackRaise=covered;stackRaiseOvertaken=false;
                const auto start=receiptCount;
                Access::layout(monitor,seq+4);pump();
                check(stackRaiseOvertaken&&!overtakeStackRaise,"real successful raise must be overtaken on the private desktop");
                check(IsWindowVisible(display)&&!visual()&&!input(),
                    "monitor-backed raise still covered after success must retire both mapping surfaces");
                check(receiptCount==start+1&&receipts[start].stage==DisplayReceipt::ShowFailed&&receipts[start].scope==admitted,
                    "overtaken raise must record exactly one failure for the admitted scope");
            };
            verifyOvertakenRaise();
            const auto retry=receiptCount;
            Access::layout(monitor,seq+4);pump();
            check(visual()&&IsWindowVisible(visual())&&input()&&!ymcc::hudstack::foregroundOccludes(visual(),game.window)&&
                receiptCount==retry+2&&receipts[retry].stage==DisplayReceipt::DesktopRetry&&
                receipts[retry+1].stage==DisplayReceipt::FirstFrame,
                "the next real monitor placement restores mapping once without a controller report");
            verifyOvertakenRaise();
            const auto noReplay=posts;
            Access::layout(monitor,seq+4);pump();
            Access::layout(monitor,seq+4);pump();
            check(!visual()&&!input()&&posts==noReplay&&IsWindowVisible(display),
                "an overtaken raise must not spend a second recovery in the same sleep scope");
            // A successful first ShowWindow placement can lose the same race.
            // Do not rely on a WinEvent: this is an already-foreground game.
            ++admitted[1];
            overtakeFirstShow=true;firstShowOvertaken=false;
            const auto lateFirst=receiptCount;
            projectOverlayPower(app.overlay,app.owner,admitted);pump();
            check(firstShowOvertaken&&!overtakeFirstShow,"real first show was overtaken despite SetWindowPos success");
            check(!visual()&&!input()&&app.overlay.needsDesktopRecovery()&&IsWindowVisible(display),
                "overtaken first show must not retain a covered mapping or drag HWND");
            std::vector<DisplayReceipt> firstScopeReceipts;
            for(auto i=lateFirst;i<receiptCount;++i)
                if(receipts[i].scope==admitted)firstScopeReceipts.push_back(receipts[i].stage);
            if(firstScopeReceipts!=std::vector{DisplayReceipt::Admitted,DisplayReceipt::ShowFailed}&&
               firstScopeReceipts!=std::vector{DisplayReceipt::Admitted,DisplayReceipt::CompositionFallback,DisplayReceipt::ShowFailed}){
                for(auto i=lateFirst;i<receiptCount;++i)std::cerr<<"first-show receipt "<<int(receipts[i].stage)
                    <<" scope "<<receipts[i].scope[0]<<'/'<<receipts[i].scope[1]<<'/'<<receipts[i].scope[2]<<'\n';
                check(false,"overtaken first show must not advertise a committed FirstFrame");
            }
            check(!firstScopeReceipts.empty(),
                "overtaken first show must not advertise a committed FirstFrame");
            const auto coveredReceipts=receiptCount;
            const auto coveredPosts=posts;
            overtakeMonitorShow=display;
            Access::layout(monitor,seq+4,false,false,246);pump();
            check(monitorShowOvertaken&&!overtakeMonitorShow&&IsWindowVisible(display)&&
                ymcc::hudstack::foregroundOccludes(display,game.window),"monitor was shown but immediately covered by the game");
            check(!visual()&&!input()&&app.overlay.needsDesktopRecovery()&&receiptCount==coveredReceipts&&posts==coveredPosts,
                "covered monitor must not consume the mapping recovery");
            const auto firstRecovery=receiptCount;
            Access::layout(monitor,seq+4,false,false,246);pump();
            check(visual()&&input()&&IsWindowVisible(display)&&!ymcc::hudstack::foregroundOccludes(visual(),game.window)&&
                receiptCount>=firstRecovery+2&&receipts[firstRecovery].stage==DisplayReceipt::DesktopRetry&&
                receipts[receiptCount-1].stage==DisplayReceipt::FirstFrame&&receipts[receiptCount-1].scope==admitted,
                "fresh confirmed monitor placement repairs the failed first show without input");

            ++admitted[1];failMapping();
            const auto beforeWithdrawal=receiptCount;
            Access::layout(monitor,seq+4,false,false,246);
            check(IsWindowVisible(display)&&!visual(),"visible monitor queued recovery before the mapping message runs");
            Access::frame(monitor,seq+5,false);pump();
            check(!IsWindowVisible(display)&&!visual()&&!input()&&app.overlay.needsDesktopRecovery()&&
                receiptCount==beforeWithdrawal,"monitor withdrawn before dispatch must not spend the mapping retry");
            Access::frame(monitor,seq+6);Access::layout(monitor,seq+6);pump();
            check(IsWindowVisible(display)&&visual()&&input()&&receiptCount==beforeWithdrawal+2&&
                receipts[beforeWithdrawal].stage==DisplayReceipt::DesktopRetry&&
                receipts[beforeWithdrawal+1].stage==DisplayReceipt::FirstFrame,
                "fresh monitor placement still owns the retry after withdrawn placement");

            const auto beforeReorder=receiptCount;
            const auto mapped=visual();
            game.promote(rectangle(mapped));
            check(ymcc::hudstack::foregroundOccludes(mapped,game.window),"game covers mapping before monitor-only repair");
            Access::layout(monitor,seq+6);
            check(IsWindowVisible(display)&&!ymcc::hudstack::foregroundOccludes(display,game.window),"monitor is in front at queue time");
            rejectStackRaise=mapped;
            Access::frame(monitor,seq+7,false);pump();
            check(rejectStackRaise==mapped&&!IsWindowVisible(display)&&visual()==mapped&&input()&&receiptCount==beforeReorder,
                "withdrawn monitor-only stack repair must not raise or retire the mapping");
            rejectStackRaise=nullptr;
            Access::frame(monitor,seq+8);Access::layout(monitor,seq+8);pump();
            check(IsWindowVisible(display)&&visual()==mapped&&!ymcc::hudstack::foregroundOccludes(mapped,game.window),
                "new monitor placement restores the existing mapping stack after withdrawal");
            simulatedForeground=nullptr;
            const auto beforeRevokedShow=committed;
            Access::frame(monitor,seq+9,false);
            revokeMonitorPower=[]() noexcept {monitorPower=false;};
            revokeDuringMonitorShow=display;
            Access::frame(monitor,seq+10);
            Access::layout(monitor,seq+10);pump();
            check(!revokeDuringMonitorShow&&!monitorPower,"power is revoked during real monitor placement");
            check(!IsWindowVisible(display)&&committed==beforeRevokedShow,
                "revoked monitor placement must hide and withhold the visible-frame receipt");
            monitorPower=true;
            Access::frame(monitor,seq+11);Access::layout(monitor,seq+11);pump();
            check(IsWindowVisible(display)&&committed>beforeRevokedShow,"fresh monitor data may present after Ready");
            Access::useScopedPower(monitor);
            check(Access::scopedFrame(monitor,seq+12)==true,"a current scoped frame is admitted");
            Access::layout(monitor,seq+12);pump();
            check(IsWindowVisible(display),"a current scoped frame and layout show the monitor");
            revokeOnFramePlaced=true;
            const auto revokedFrame=Access::scopedFrame(monitor,seq+13);
            check(!revokeOnFramePlaced&&!monitorPower&&!IsWindowVisible(display),
                "scoped power was revoked during the visible-frame callback and hid the monitor");
            check(revokedFrame=="power-changed","revoked scoped submission must not return success");
            ++admitted[1];monitorPower=true;
            check(Access::scopedFrame(monitor,seq+14)==true,"fresh scope can submit a new frame");
            Access::layout(monitor,seq+14);pump();
            check(IsWindowVisible(display),"fresh scoped frame and layout can recover the monitor");
            {
                LateGame ordinary;
                const auto bounds=rectangle(display);
                const auto focused=GetFocus(),activeWindow=GetActiveWindow();
                const auto topmost=[](HWND h){return (GetWindowLongPtrW(h,GWL_EXSTYLE)&WS_EX_TOPMOST)!=0;};
                const auto covered=[&]{
                    for(auto h=GetWindow(display,GW_HWNDPREV);h;h=GetWindow(h,GW_HWNDPREV))
                        if(h==ordinary.window)return true;
                    return false;
                };
                check(topmost(display)&&SetWindowPos(display,HWND_NOTOPMOST,0,0,0,0,
                    SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOSIZE),"demote only the private monitor after Ready");
                check(SetWindowPos(ordinary.window,HWND_TOP,bounds.left,bounds.bottom+1,16,16,
                    SWP_SHOWWINDOW|SWP_NOACTIVATE)&&covered()&&
                    !ymcc::hudstack::foregroundOccludes(display,ordinary.window),
                    "a non-overlapping peer above the demoted monitor is not occlusion");
                check(SetWindowPos(ordinary.window,HWND_BOTTOM,bounds.left,bounds.top,bounds.right-bounds.left,
                    bounds.bottom-bounds.top,SWP_NOACTIVATE)&&!covered()&&
                    !ymcc::hudstack::foregroundOccludes(display,ordinary.window),
                    "an overlapping peer below the demoted monitor is not occlusion");
                check(SetWindowPos(ordinary.window,HWND_TOP,bounds.left,bounds.top,bounds.right-bounds.left,
                    bounds.bottom-bounds.top,SWP_SHOWWINDOW|SWP_NOACTIVATE),"overlap a normal foreground peer");
                simulatedForeground=ordinary.window;
                check(IsWindowVisible(display)&&!topmost(display)&&!topmost(ordinary.window)&&covered(),
                    "visible monitor really is behind the normal foreground peer");
                Access::traceStack(monitor);
                check(Access::scopedFrame(monitor,seq+15)==true,"ordinary scoped frame after loss of topmost");
                pump();
                check(topmost(display)&&!covered(),"ordinary frame must restore a covered demoted monitor");
                const auto& reports=Access::repairs;
                check(reports.size()==1&&reports.back().at("result")=="no-longer-detected"&&
                    reports.back().at("wasTopmost")==false&&reports.back().at("seq")==seq+15,
                    "repair records a confirmed overlap after loss of topmost");
                check(Access::scopedFrame(monitor,seq+16)==true&&reports.size()==1,"healthy frames leave diagnostics quiet");
                ordinary.promote(bounds);
                for(unsigned i=17;i<=18;++i){
                    rejectStackRaise=display;
                    check(Access::scopedFrame(monitor,seq+i)==true&&!rejectStackRaise&&covered(),
                        "rejected raise remains covered and permits a subsequent retry");
                    check(reports.size()==2&&reports.back().at("result")=="raise-failed"&&
                        reports.back().at("win32Error")==ERROR_ACCESS_DENIED&&reports.back().at("wasTopmost")==true,
                        "repeat rejection is recorded once with the system error");
                }
                overtakeStackRaise=display;stackRaiseOvertaken=false;
                check(Access::scopedFrame(monitor,seq+19)==true&&stackRaiseOvertaken&&covered()&&
                    reports.size()==3&&reports.back().at("result")=="still-covered",
                    "successful call immediately overtaken is not a confirmed repair");
                check(Access::scopedFrame(monitor,seq+20)==true&&!covered()&&reports.size()==4&&
                    reports.back().at("result")=="no-longer-detected",
                    "a later ordinary frame repairs and records the transition");
                monitorPower=false;monitor.sharedPowerChanged();
                check(!IsWindowVisible(display)&&reports.size()==4,"power withdrawal is not a stack repair");
                ++admitted[1];monitorPower=true;
                check(Access::scopedFrame(monitor,seq+21)==true,"readmit monitor in a new power scope");
                Access::layout(monitor,seq+21);pump();ordinary.promote(bounds);
                check(Access::scopedFrame(monitor,seq+22)==true&&!covered()&&reports.size()==5&&
                    reports.back().at("result")=="no-longer-detected","new wake can record the same outcome again");
                const auto after=rectangle(display);
                check(EqualRect(&bounds,&after)&&GetFocus()==focused&&GetActiveWindow()==activeWindow,
                    "restore without moving the monitor or taking focus");
                Access::traceViewport(monitor);
                monitorPower=false;monitor.sharedPowerChanged();++admitted[1];
                monitorPower=true;monitor.sharedPowerChanged();
                check(Access::scopedFrame(monitor,seq+23)==true,"admit first frame after wake");
                pump();
                check(!IsWindowVisible(display)&&Access::viewportRequests==1,
                    "wake requests a fresh layout before exposing the old surface");
                monitor.sharedPowerChanged();pump();
                check(Access::viewportRequests==1,"same-sequence refresh cannot spin layout requests");
                check(Access::scopedFrame(monitor,seq+24)==true,"admit next frame without geometry changes");
                pump();
                check(!IsWindowVisible(display)&&Access::viewportRequests==2,
                    "a lost wake viewport must be requested again on the next frame");
                Access::layout(monitor,seq+23);pump();
                check(!IsWindowVisible(display),"late layout from dropped wake frame cannot show the window");
                Access::layout(monitor,seq+24);pump();
                check(IsWindowVisible(display)&&Access::viewportRequests==2,
                    "current layout restores visibility without manual toggle");
                check(Access::scopedFrame(monitor,seq+25)==true&&Access::viewportRequests==2,
                    "confirmed layout stops wake retransmission");
                ++admitted[1];monitor.sharedPowerChanged();
                check(Access::scopedFrame(monitor,seq+26)==true&&Access::viewportRequests==3,
                    "another power scope gets its own layout request");
                check(Access::scopedFrame(monitor,seq+27)==true&&Access::viewportRequests==4,
                    "another scope gets one new retry");
                for(unsigned i=28;i<32;++i)
                    check(Access::scopedFrame(monitor,seq+i)==true&&Access::viewportRequests==4&&
                        !IsWindowVisible(display),"missing all receipts cannot cause a request per frame");
                monitorPower=false;monitor.sharedPowerChanged();
                Access::layout(monitor,seq+31);pump();
                check(!IsWindowVisible(display)&&Access::viewportRequests==4,
                    "revocation blocks late layout and prevents retransmission");
                ++admitted[1];monitorPower=true;monitor.sharedPowerChanged();
                check(Access::scopedFrame(monitor,seq+32)==true&&Access::viewportRequests==5,
                    "fresh wake restores the layout request after revocation");
                Access::layout(monitor,seq+32);pump();
                check(IsWindowVisible(display)&&Access::scopedFrame(monitor,seq+33)==true&&Access::viewportRequests==5,
                    "a prompt receipt does not need a second viewport");
                Access::postResult=E_FAIL;
                Access::revokeOnPost=true;
                check(Access::scopedFrame(monitor,seq+34)=="power-changed"&&!IsWindowVisible(display)&&
                    monitor.status().at("rendererFailures")==0,"a revoked delivery cannot spend a renderer failure");
                Access::postResult=S_OK;
                ++admitted[1];monitorPower=true;monitor.sharedPowerChanged();
                check(Access::scopedFrame(monitor,seq+35)==true,"readmit after interrupted delivery");
                Access::layout(monitor,seq+35);pump();
                check(IsWindowVisible(display),"current renderer is visible before post rejection");
                const auto beforeFailure=committed,beforePost=Access::framePosts;
                Access::postResult=E_FAIL;
                const auto refused=Access::scopedFrame(monitor,seq+36);
                check(refused==false&&Access::framePosts==beforePost+1,
                    "a failed renderer post must not acknowledge the new data frame");
                check(!IsWindowVisible(display)&&committed==beforeFailure&&monitor.status().at("rendererFailures")==1,
                    "a failed post hides the old surface and spends exactly one failure");
                Access::layout(monitor,seq+36);
                check(!IsWindowVisible(display)&&Access::scopedFrame(monitor,seq+37)==false&&
                    Access::framePosts==beforePost+1,"late layout or data cannot restore the failed renderer");
                pump();
                check(!IsWindow(display)&&monitor.status().at("id")==0&&monitor.status().at("rendererFailures")==1,
                    "failed delivery retires only the failed window through its deferred close");
            }
            monitor.shutdown();
        }
        check(desktop.retire(),"retire private desktop");
        std::cout<<"PASS "<<checks<<" checks: native monitor layout IPC and mapping on a private desktop\n";
    }catch(const std::exception& error){std::cerr<<"FAIL: "<<error.what()<<'\n';return 1;}
}
