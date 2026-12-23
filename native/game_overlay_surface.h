#pragma once
#include "game_overlay_panel_receiver.h"
#include "game_overlay_display_tree_lease.h"
// The existing UI/browser is presented by one independent noactivate window.
// Production summon and optional local observation share this exact receiver.
static void gameOverlaySurfaceRecord(const char* phase,const json& facts=json::object()) noexcept {
    try{
    auto data=facts;data["phase"]=phase;
    const auto b=g_gameOverlay.snapshot();
    data["presentation"]=controllerIsolationPresentationEvidence();
    data["physical"]=controllerIsolationPhysicalEvidence();
    data["pointerInteractive"]=b&&b->pointerInteractive;
    data["controllerReady"]=g_gameOverlay.inputReady();
    data["screenVisibleVerified"]=false;
    data["displayReceiverSeparated"]=true;
    appendNativeLifecycleLog("game-overlay-surface",data);
    }catch(...){}
}
static void gameOverlaySurfaceDismiss(const char* entrypoint,const char* reason) noexcept {
    const auto binding=g_gameOverlay.snapshot();
    if(!binding)return;
    const auto started=std::chrono::steady_clock::now();
    gameOverlayStop(reason);
    const auto elapsed=std::chrono::duration_cast<std::chrono::microseconds>(
        std::chrono::steady_clock::now()-started).count();
    // Keep the request attributable without sampling DWM or enumerating
    // windows before the user can see the dismissal.
    try{
        appendNativeLifecycleLog("game-overlay-surface",{{"phase","hide-request"},
            {"entrypoint",entrypoint},{"reason",reason},{"dismissUs",elapsed},{"recordedAfterDispatch",true},
            {"pointerInteractive",binding->pointerInteractive},
            {"presentation",{{"overlay",{{"session",binding->session},{"power",binding->power}}}}}});
    }catch(...){}
}
// Independent monitor-style HWND on the existing UI thread. The original main
// HWND stays hidden and its ordinary show/focus callbacks never host this view.
static ymcc::gameoverlayinput::PanelReceiver g_gameOverlayPanel;
static ymcc::gameoverlayinput::DisplayTreeLease g_gameOverlayDisplayTree;
// Peers keep their own visibility/input lifetime. Only repair confirmed overlap
// above this current surface; unrelated windows and notification HUDs are excluded.
static bool gameOverlaySurfacePeerOccluded() noexcept {
    const HWND display=g_gameOverlaySurface;
    if(!display||!IsWindowVisible(display)||!g_gameOverlayPanel.ready())return false;
    struct Check{HWND display;RECT bounds;bool occluded=false;} check{display,{}};
    if(!GetWindowRect(display,&check.bounds))return false;
    EnumWindows([](HWND h,LPARAM value)->BOOL{
        auto& current=*reinterpret_cast<Check*>(value);
        if(h==current.display)return FALSE;
        if(!IsWindowVisible(h)||!gameOverlayOwnPresentationPeer(h))return TRUE;
        RECT peer{},intersection{};
        if(GetWindowRect(h,&peer)&&IntersectRect(&intersection,&current.bounds,&peer)){
            current.occluded=true;return FALSE;
        }
        return TRUE;
    },reinterpret_cast<LPARAM>(&check));
    return check.occluded;
}
static bool gameOverlaySurfaceRestore(){
    const HWND surface=g_gameOverlaySurface;
    if(!surface)return true;
    using Clock=std::chrono::steady_clock;
    const auto started=Clock::now();
    g_gameOverlaySurfaceReturnPending=false;
    g_gameOverlayPanel.close();
    g_mainWebViewComposition.setBackgroundInput(false);
    if(g_ctrl)g_ctrl->put_IsVisible(FALSE);
    if(IsWindowVisible(surface))ShowWindow(surface,SW_HIDE);
    const bool treeRestored=g_gameOverlayDisplayTree.restore();
    const auto retargetStarted=Clock::now();
    if(!treeRestored)gameOverlaySurfaceRecord("display-child-restore-incomplete");
    const HRESULT restored=g_mainWebViewComposition.retarget(g_hwnd);
    const auto retargetFinished=Clock::now();
    gameOverlaySurfaceRecord("surface-return",{{"originalParentRestored",SUCCEEDED(restored)},{"hresult",static_cast<std::int64_t>(restored)},
        {"prepareReturnUs",std::chrono::duration_cast<std::chrono::microseconds>(retargetStarted-started).count()},
        {"retargetUs",std::chrono::duration_cast<std::chrono::microseconds>(retargetFinished-retargetStarted).count()}});
    if(FAILED(restored)||!treeRestored||(!DestroyWindow(surface)&&IsWindow(surface))){
        g_gameOverlaySurfaceReturnPending=true;
        return false;
    }
    g_gameOverlaySurfaceAttached=false;g_gameOverlaySurface=nullptr;
    // Returning the same WebView does not close its editor or change its scale.
    if(g_controllerEditorWidth.active())applyControllerEditorWidth();
    RECT bounds{};
    if(g_ctrl&&!IsIconic(g_hwnd)&&GetClientRect(g_hwnd,&bounds)&&bounds.right>0&&bounds.bottom>0)g_ctrl->put_Bounds(bounds);
    return true;
}
// A user action can retry a failed return once. Never borrow or expose the
// main window during an in-flight move, and never retry from background events.
static bool gameOverlaySurfacePrepareMainShow(){
    if(!g_gameOverlaySurface)return true;
    return !g_gameOverlay.active()&&g_gameOverlaySurfaceReturnPending&&gameOverlaySurfaceRestore();
}
static LRESULT CALLBACK gameOverlaySurfaceProc(HWND h,UINT m,WPARAM w,LPARAM l){
    LRESULT result=0;
    if(g_gameOverlay.protectInput(h,m,w,l,result))return result;
    if(g_gameOverlay.handle(h,m,w,l))return 0;
    // The monitor display and every browser helper stay inert. Input arrives
    // only on the independent per-pixel panel, never through this root.
    if(m==WM_PARENTNOTIFY&&LOWORD(w)==WM_CREATE){if(!g_gameOverlayDisplayTree.protect()&&g_gameOverlay.active())gameOverlayStop("display-child-policy-unavailable");return 0;}
    if(m==WM_NCHITTEST)return HTTRANSPARENT;
    if(m==WM_POINTERACTIVATE)return PA_NOACTIVATE;
    if(m==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
    if(m==WM_SETFOCUS||m==WM_KILLFOCUS)return 0;
    if(m==WM_ACTIVATE){if(LOWORD(w)!=WA_INACTIVE&&g_gameOverlay.active())gameOverlayStop("independent-surface-unexpected-activation");return 0;}
    if(m==WM_WINDOWPOSCHANGED){if(g_gameOverlay.active()&&!(GetWindowLongPtrW(h,GWL_EXSTYLE)&WS_EX_TOPMOST))g_gameOverlay.requestCheck();}
    if(m==WM_DISPLAYCHANGE||m==WM_DPICHANGED||m==WM_SETTINGCHANGE){g_gameOverlay.displayChanged();return 0;}
    if(m==WM_CLOSE){gameOverlayStop("independent-surface-close");return 0;}
    if(m==WM_SIZE&&g_gameOverlaySurfaceAttached&&h==g_gameOverlaySurface&&g_ctrl){RECT r{};GetClientRect(h,&r);g_ctrl->put_Bounds(r);g_gameOverlayPanel.synchronize();ipc_emit("window.resized",{{"w",r.right},{"h",r.bottom}});return 0;}
    if(m==WM_ERASEBKGND)return 1;
    return DefWindowProcW(h,m,w,l);
}
static bool gameOverlayMainPresented(HWND window){return IsWindowVisible(window)&&!IsIconic(window);}
static HWND g_keyFeedbackPresentedOverlay=nullptr; // UI thread only.

static bool gameOverlaySurfaceShow(const FocusTargetSnapshot& target,ymcc::gameoverlay::Binding binding,bool observation,std::function<void()> ended={},bool maximize=false,
    const std::function<bool()>* presentationCurrent=nullptr){
  try{
    const HWND foregroundAtEntry=GetAncestor(GetForegroundWindow(),GA_ROOT);
    if(g_gameOverlay.active()||(g_focusSession.active&&!binding.originalUiInput)||gameOverlayMainPresented(g_hwnd)||!g_webviewReady||!g_ctrl||!g_view||!g_mainWebViewComposition.active())return false;
    if(radialHasInputOwner()||customSteamLibraryInputSuppressed()||g_shortcutRecordingActive.load())return false;
    if(!ymcc::presentationpower::capture(&readSharedSystemPower,binding.sharedPower)||
       binding.power!=binding.sharedPower.generation)return false;
    const std::function<bool()> setupCurrent=[&]{return (!presentationCurrent||(*presentationCurrent)())&&
        ymcc::presentationpower::current(&readSharedSystemPower,binding.sharedPower);};
    if(!setupCurrent())return false;
    // A failed return retains its hidden HWND. One new explicit summon may
    // retry that return before borrowing the same controller again; never poll.
    if(!gameOverlaySurfacePrepareMainShow()||!setupCurrent())return false;
    binding.detachedPointer=true;
    const auto returnBinding=std::make_shared<const ymcc::gameoverlay::Binding>(binding);
    WNDCLASSEXW cls{sizeof(cls)};cls.lpfnWndProc=gameOverlaySurfaceProc;cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=L"YMCC_IndependentOverlaySurface";
    if(!RegisterClassExW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)return false;
    RECT base{};
    if(g_controllerEditorWidth.active()&&g_controllerEditorWidth.normalDpi){
        base=g_controllerEditorWidth.normalBounds;
    }else if(IsIconic(g_hwnd)){
        WINDOWPLACEMENT saved{sizeof(saved)};
        if(!GetWindowPlacement(g_hwnd,&saved))return false;
        base=saved.rcNormalPosition; // GetWindowRect on an iconic HWND is not its restore size.
    }else if(!GetWindowRect(g_hwnd,&base))return false;
    if(base.right<=base.left||base.bottom<=base.top||!setupCurrent())return false;
    HWND display=CreateWindowExW(static_cast<DWORD>(ymcc::hudinput::requiredExStyle)|WS_EX_TOPMOST|WS_EX_NOREDIRECTIONBITMAP,cls.lpszClassName,L"YeManCC Overlay",WS_POPUP|WS_DISABLED,base.left,base.top,base.right-base.left,base.bottom-base.top,nullptr,nullptr,cls.hInstance,nullptr);
    if(!display)return false;
    if(!ymcc::hudinput::ensure(display)||!ymcc::hudinput::registerTouchPassthrough(display)||!setupCurrent()){DestroyWindow(display);return false;}
    g_gameOverlaySurface=display;
    g_gameOverlayDisplayTree.begin(display);
    const HRESULT moved=g_mainWebViewComposition.retarget(display);
    if(FAILED(moved)){g_gameOverlayDisplayTree.restore();DestroyWindow(display);g_gameOverlaySurface=nullptr;gameOverlaySurfaceRecord("surface-move-failed",{{"hresult",static_cast<std::int64_t>(moved)}});return false;}
    g_gameOverlaySurfaceAttached=true;
    if(!setupCurrent()){gameOverlaySurfaceRestore();return false;}
    g_mainWebViewComposition.setBackgroundInput(true);
    if(!setupCurrent()||!g_gameOverlayDisplayTree.protect()||!setupCurrent()||
       !g_gameOverlayPanel.attach(display,g_mainWebViewComposition)||!setupCurrent()){gameOverlaySurfaceRestore();return false;}
    g_gameOverlayReturn.invalidate();g_gameOverlayReturning.store({});
    const bool begun=g_gameOverlay.begin(display,binding,{
        [target,display](const auto& current){
            // A hidden monitor is not a return target. Require positive identity
            // on every carrier recheck; never use the protected-game fallback.
            if(current.hiddenMonitorAnchor){
                DWORD pid=0;
                ULONGLONG birth=0;
                if(IsWindowVisible(current.target)||!GetWindow(current.target,GW_OWNER)||
                   !GetWindowThreadProcessId(current.target,&pid)||pid!=current.pid||
                   !focusQueryProcessIdentity(pid,nullptr,&birth)||birth!=current.birth)return false;
            }
            return current.power==currentPowerGeneration()&&
            !g_exitRequested.load()&&g_webviewReady&&g_ctrl&&g_view&&g_gameOverlaySurfaceAttached&&g_gameOverlaySurface==display&&
            !radialHasInputOwner()&&!customSteamLibraryInputSuppressed()&&(current.originalUiInput||!g_shortcutRecordingActive.load())&&
            !gameOverlayMainPresented(g_hwnd)&&(current.visualProbe?
                ymcc::presentationpower::current(&readSharedSystemPower,current.sharedPower):gameOverlayBindingCurrent(current))&&
            (current.globalProbe||current.hiddenMonitorAnchor||focusTargetIdentityMatches(target,target.pid));},
        [target,display,base,maximize]{
            const HMONITOR monitor=MonitorFromWindow(target.hwnd?target.hwnd:display,MONITOR_DEFAULTTONEAREST);
            if(g_fullHeight)return applyFullHeightLayout(monitor);
            RECT area{};
            if(maximize){
                if(!ymcc::windowlayout::safeMonitorArea(monitor,area))return false;
            }else{
                MONITORINFO info{sizeof(info)};
                if(!GetMonitorInfoW(monitor,&info))return false;
                area=info.rcWork;
            }
            const int width=maximize?area.right-area.left:controllerEditorScaledWidth(std::min<int>(base.right-base.left,area.right-area.left),area.right-area.left);
            const int height=maximize?area.bottom-area.top:std::min<int>(base.bottom-base.top,area.bottom-area.top);
            return SetWindowPos(display,nullptr,maximize||windowPlacementIsLeft()?area.left:area.right-width,area.top,width,height,SWP_NOZORDER|SWP_NOACTIVATE)!=FALSE;
        },
        [display]{
            RECT bounds{};
            if(!g_ctrl||!GetClientRect(display,&bounds)||bounds.right<=0||bounds.bottom<=0)return false;
            if(FAILED(g_ctrl->put_Bounds(bounds))||FAILED(g_ctrl->put_IsVisible(TRUE)))return false;
            g_ctrl->NotifyParentWindowPositionChanged();InvalidateRect(display,nullptr,FALSE);
            return g_gameOverlayDisplayTree.protect()&&g_gameOverlayPanel.synchronize();
        },
        [display,returnBinding,observation,ended=std::move(ended)](bool active,const char* reason){
            if(active){
                g_deferFirstShow=false;closeSplash();
                if(observation&&g_view)g_view->ExecuteScript(returnBinding->visualProbe?
                    LR"((()=>{document.getElementById('ymcc-visibility-probe')?.remove();const b=document.createElement('div');b.id='ymcc-visibility-probe';b.textContent='鼠标 / 触摸验证 · 手柄隔离未就绪 · Ctrl+Alt+F10 收回';b.style.cssText='position:fixed;bottom:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#102433;color:#bce2ff;border:1px solid #64b3ee;padding:6px 10px;font-size:12px;white-space:nowrap;pointer-events:none';document.body.appendChild(b)})())":
                    LR"((()=>{document.getElementById('ymcc-visibility-probe')?.remove();const b=document.createElement('div');b.id='ymcc-visibility-probe';b.textContent='鼠标 / 触摸 / 手柄交互验证 · Ctrl+Alt+F10 收回';b.style.cssText='position:fixed;bottom:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#102433;color:#bce2ff;border:1px solid #64b3ee;padding:6px 10px;font-size:12px;white-space:nowrap;pointer-events:none';document.body.appendChild(b)})())",nullptr);
            }else{
                // Carrier already hid the display; withdraw the separate hit
                // surface before focus, isolation or renderer cleanup.
                g_gameOverlayPanel.hide();
                const auto cause = std::string_view(reason ? reason : "");
                const bool presented = g_keyFeedbackPresentedOverlay == display;
                if(presented) g_keyFeedbackPresentedOverlay=nullptr;
                const bool dismissed =
                    (cause == "summon-toggle" || cause == "original-hide-action" ||
                     cause == "original-close-action" || cause == "independent-surface-close" ||
                     cause == "quick-game-dismiss");
                // A fresh dismissal belongs to the current notification scope, not the original summon.
                ymcc::sleeppower::SharedPowerV1 closePower;
                const bool closeAdmitted = presented && dismissed && captureSharedPowerLifecycle(closePower) &&
                    ymcc::presentationpower::sameReadyEpisode(returnBinding->sharedPower,closePower);
                if(!returnBinding->originalUiInput&&!returnBinding->visualProbe){g_gameOverlayReturning.store(returnBinding);g_gameOverlayReturn.begin(returnBinding->power,GetTickCount64());g_gameOverlayReturn.end(returnBinding->power,GetTickCount64());}
                try{if(ended)ended();}catch(...){gameOverlaySurfaceRecord("end-callback-failed");}
                try{if(observation&&g_view)g_view->ExecuteScript(L"document.getElementById('ymcc-visibility-probe')?.remove()",nullptr);}catch(...){}
                try{gameOverlaySurfaceRestore();}catch(...){gameOverlaySurfaceRecord("surface-return-exception");}
                // Carrier::end has already hidden the HWND before this callback.
                if (presented && !IsWindowVisible(display))
                    keyFeedbackPresentation(false,closePower,closeAdmitted && sharedPowerLifecycleCurrent(closePower));
            }
            // Publish semantic ownership without an ordinary main-window focus/show.
            if(returnBinding->originalUiInput&&!active)desktopMousePresentationChanged();
            const auto session=g_gameOverlay.snapshot();
            ipc_emit("window.overlayPresentation",{{"active",active},{"session",active&&session?std::to_string(session->session):std::string()},{"candidate",true},{"reason",reason}});
            ipc_emit(active?"window.shown":"window.hidden",json::object());
            gameOverlaySurfaceRecord(active?"preparing":"hidden",{{"reason",reason},{"independentSurface",true},{"originalMainVisible",gameOverlayMainPresented(g_hwnd)},{"carrierVisible",IsWindow(display)&&IsWindowVisible(display)!=FALSE},{"screenVisibleVerified",false}});
        },
        []{return g_gameOverlayDisplayTree.protect();},
        []{return g_gameOverlayPanel.synchronize();},
        []{return gameOverlaySurfacePeerOccluded();},
        true // The independent surface never becomes an ordinary window.
    },&setupCurrent);
    if(begun && !observation && IsWindowVisible(display)) {
        if(returnBinding->originalUiInput)desktopMousePresentationChanged();
        g_keyFeedbackPresentedOverlay=display;
        keyFeedbackPresentation(true,returnBinding->sharedPower);
    }
    if(!begun&&g_gameOverlaySurface&&!g_gameOverlaySurfaceReturnPending)gameOverlaySurfaceRestore();
    const HWND foregroundAfter=GetAncestor(GetForegroundWindow(),GA_ROOT);
    gameOverlaySurfaceRecord(begun?"presented":"begin-rejected",{{"foregroundAtEntry",reinterpret_cast<std::uintptr_t>(foregroundAtEntry)},
        {"foregroundAfter",reinterpret_cast<std::uintptr_t>(foregroundAfter)},{"target",reinterpret_cast<std::uintptr_t>(target.hwnd)},
        {"sameForeground",foregroundAtEntry==foregroundAfter},{"displayInert",begun&&ymcc::hudinput::inert(display)},
        {"panelReady",g_gameOverlayPanel.ready()},{"panelRetired",g_gameOverlayPanel.retired()}});
    if(begun){
        controllerIsolationOverlayRendererProbe();
    }
    return begun;
  }catch(...){
    if(g_gameOverlay.active())gameOverlayStop("independent-surface-setup-failed");
    else if(g_gameOverlaySurface&&!g_gameOverlaySurfaceReturnPending){try{gameOverlaySurfaceRestore();}catch(...){}}
    return false;
  }
}

// A failed parent restore retains its hidden HWND. Release it only after the
// original controller-close path has removed the controller and visual.
static void gameOverlaySurfaceControllerClosed(){
    if(g_gameOverlay.active()||g_mainWebViewComposition.active()||g_ctrl)return;
    g_gameOverlayPanel.close();
    g_gameOverlayDisplayTree.restore();
    const auto surface=g_gameOverlaySurface;
    g_gameOverlaySurface=nullptr;g_gameOverlaySurfaceAttached=false;g_gameOverlaySurfaceReturnPending=false;
    if(surface&&IsWindow(surface))DestroyWindow(surface);
}
