#pragma once
#include "monitor_gamepad_state.h"
#include "monitor_gamepad_artwork.generated.h"
#include "monitor_hud_drag.h"
#include "monitor_hud_panel_input.h"
#include "monitor_hud_input_policy.h"
#include "monitor_hud_display_stack.h"
#include "monitor_gamepad_composition.h"
#include "screen_layered_bitmap.h"
#include "sleep_power_revocation.h"
#include "resource.h"
#include <objidl.h>
#include <gdiplus.h>
#include <shlwapi.h>
#include <windowsx.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <memory>
#include <new>
#include <string_view>
#include <utility>

namespace ymcc::monitorgamepad {
inline constexpr UINT kPaintMessage=WM_APP+983;
inline constexpr int kMinScale=50,kMaxScale=200,kDefaultScale=100;

enum class Appearance { Follow, Xbox, SteamDeck, Ps5, LegionGoS };
enum class DisplayPath { Layered, DesktopComposition };
enum class DisplayReceipt { Admitted, FirstFrame, CompositionFallback, LayoutFailed, SubmitFailed, ShowFailed, DesktopRetry, Withdrawn };
constexpr Appearance personaAppearance(std::string_view persona,bool virtualEnabled) noexcept {
    // Match the controller page only for explicit OFF, not temporarily unavailable output.
    if(!virtualEnabled&&persona=="disabled")return Appearance::LegionGoS;
    if(virtualEnabled){
        if(persona=="steamdeck")return Appearance::SteamDeck;
        if(persona=="dualsense-edge"||persona=="ps5")return Appearance::Ps5;
    }
    return Appearance::Xbox;
}
struct Artwork {
    int resource,width,height;
    double travelX,travelY;
    const artwork::Sprite* sprites;
    const int* extra;
};
constexpr Artwork artworkFor(Appearance appearance) noexcept {
    if(appearance==Appearance::SteamDeck){
        namespace deck=artwork::steamdeck;
        return {IDR_GAMEPAD_STATUS_DECK_ART,deck::width,deck::height,deck::travelX,deck::travelY,deck::sprites,deck::extra};
    }
    if(appearance==Appearance::Ps5){
        namespace ps=artwork::ps5;
        return {IDR_GAMEPAD_STATUS_PS5_ART,ps::width,ps::height,ps::travelX,ps::travelY,ps::sprites,ps::extra};
    }
    if(appearance==Appearance::LegionGoS){
        namespace gos=artwork::legion_go_s;
        return {IDR_GAMEPAD_STATUS_LEGION_GO_S_ART,gos::width,gos::height,gos::travelX,gos::travelY,gos::sprites,gos::extra};
    }
    return {IDR_GAMEPAD_STATUS_ART,artwork::width,artwork::height,artwork::travelX,artwork::travelY,artwork::sprites,artwork::extra};
}

// One alpha-only display. While unlocked only, reuse the existing monitor
// input surface and gesture model on a bounded, separate drag window.
struct DragPowerPermit {
    sleeppower::RevocationMirrors::Registration revocation;
    std::uint64_t publicationRevision=0;
    bool cancelled() const noexcept{return revocation.cancelled();}
    bool currentFor(std::uint64_t revision) const noexcept{return revision==publicationRevision&&!cancelled();}
    std::uint64_t placementOwner=0;
    void reset() noexcept{revocation.reset();publicationRevision=0;placementOwner=0;}
};
class Overlay {
    static constexpr int nominalWidth=260;
    using DragPermit=DragPowerPermit;
    using Commit=bool (*)(const huddrag::Position&,std::uint64_t,const PowerScope&,const DragPermit&);
    using PowerCurrent=bool (*)(const PowerScope&) noexcept;
    using ObserveDragPower=DragPermit (*)(const PowerScope&) noexcept;
    using ReadInputEpoch=InputEpoch (*)() noexcept;
    using DragPowerCurrent=bool (*)(const PowerScope&,const DragPermit&) noexcept;
    using Report=void (*)(DisplayReceipt,const PowerScope&,DisplayPath) noexcept;
    struct StreamRelease {void operator()(IStream* s) const noexcept {s->Release();}};
    std::unique_ptr<IStream,StreamRelease> stream_;
    std::unique_ptr<Gdiplus::Bitmap> atlas_;
    // Static: keep the last composited frame. Dynamic: redraw only changed input;
    // the cached digital layer remains intact on stick-only movement.
    screenpads::OutlineBitmap digital_,frame_;
    struct DigitalKey {
        std::uint16_t buttons=0;
        bool guide=false;
        std::uint8_t slots=0;
        std::uint8_t padClicks=0;
        bool operator==(const DigitalKey&) const noexcept = default;
    } digitalKey_{};
    bool digitalValid_=false,neutralTried_=false,frameSharesDigital_=false;
    Accessories accessories_{},shownAccessories_{};
    std::atomic<std::uint64_t> accessoryDemand_{0}; // Low two bits are the profile.
    struct DotPixel {size_t offset;DWORD previous;};
    std::array<DotPixel,2*9*9> dotPixels_{};
    size_t dotCount_=0;
    int stickSplit_=0;
    std::unique_ptr<DWORD[]> neutralPixels_;
    HWND window_=nullptr,inputWindow_=nullptr;
    HWND owner_=nullptr;
    hudstack::Watch displayWatch_;
    CompositionBitmap composition_;
    const DisplayPath displayPath_;
    const Report report_;
    bool layeredFallback_=false,compositionAttached_=false;
    bool desktopRetryUsed_=false;
    bool useDesktopStack_=false,stackQueued_=false,stackRaise_=false,watchTried_=false;
    HWND stackMonitor_=nullptr,retryMonitor_=nullptr;
    hudinput::PanelInput input_;
    huddrag::Gesture drag_;
    RECT area_{};
    POINT destination_{};
    Frame latest_{},shown_{};
    InputEpoch inputEpoch_{};
    const ReadInputEpoch readInputEpoch_;
    PowerScope power_{},shownPower_{},dragPower_{};
    PowerScope pendingPlacementPower_{};
    DragPermit pendingPlacementPermit_;
    huddrag::Position confirmedPlacement_{};
    ObserveDragPower observeDragPower_=nullptr;
    DragPowerCurrent dragPowerCurrent_=nullptr;
    DragPermit dragPermit_;
    std::uint64_t placementOwner_=0;
    Commit commit_=nullptr;
    PowerCurrent current_=nullptr;
    UINT pointer_=0;
    bool mouse_=false;
    bool enabled_=false,posted_=false,geometry_=true,paintFailed_=false;
    std::uint8_t oemSlots_=0;
    Appearance oemSlotAppearance_=Appearance::Xbox;
    int scalePercent_=kDefaultScale;
    Appearance appearance_=Appearance::Follow,drawnAppearance_=Appearance::Xbox;
    Appearance accessoryAppearance_=Appearance::Follow;
    Artwork art_=artworkFor(drawnAppearance_);

    static LRESULT CALLBACK displayProc(HWND h,UINT msg,WPARAM w,LPARAM l){
        if(msg==WM_NCHITTEST)return HTTRANSPARENT;
        if(msg==WM_TOUCHHITTESTING)return hudinput::rejectTouchHitTest(l);
        if(msg==WM_POINTERACTIVATE)return PA_NOACTIVATE;
        if(msg==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
        return DefWindowProcW(h,msg,w,l);
    }
    static LRESULT CALLBACK inputProc(HWND h,UINT msg,WPARAM w,LPARAM l){
        if(msg==WM_NCCREATE)SetWindowLongPtrW(h,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
        const auto self=reinterpret_cast<Overlay*>(GetWindowLongPtrW(h,GWLP_USERDATA));
        if(msg==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
        if(msg==WM_POINTERACTIVATE)return PA_NOACTIVATE;
        if(self&&self->inputWindow_==h){
            if(msg==WM_SETFOCUS||(msg==WM_ACTIVATE&&LOWORD(w)!=WA_INACTIVE)){
                self->closeInput();return 0;
            }
            if(msg==WM_TOUCHHITTESTING){
                const auto hit=reinterpret_cast<const TOUCH_HIT_TESTING_INPUT*>(l);
                if(!hit||!self->hitsInput(h,hit->point))return hudinput::rejectTouchHitTest(l);
            }
            if(self->contact(h,msg,w,l))return 0;
        }
        return DefWindowProcW(h,msg,w,l);
    }
    bool composing() const noexcept {return displayPath_==DisplayPath::DesktopComposition&&!layeredFallback_;}
    static HWND createWindow(HWND owner,const wchar_t* name,WNDPROC proc,POINT p,SIZE size,Overlay* self=nullptr,bool composition=false){
        const auto instance=reinterpret_cast<HINSTANCE>(GetWindowLongPtrW(owner,GWLP_HINSTANCE));
        WNDCLASSW cls{};cls.lpfnWndProc=proc;cls.hInstance=instance;cls.lpszClassName=name;
        if(self)cls.hCursor=LoadCursorW(nullptr,IDC_SIZEALL);
        if(!RegisterClassW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)return nullptr;
        return CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_LAYERED|(self?0:WS_EX_TRANSPARENT)|
            (composition?WS_EX_NOREDIRECTIONBITMAP:0),
            name,L"YeManCC Gamepad Status",WS_POPUP|(self?0:WS_DISABLED),p.x,p.y,size.cx,size.cy,nullptr,nullptr,instance,self);
    }
    void place() noexcept {
        const auto& pos=drag_.position;
        const LONG aw=area_.right-area_.left,ah=area_.bottom-area_.top;
        const LONG freeX=(std::max)(0L,aw-frame_.width),freeY=(std::max)(0L,ah-frame_.height);
        destination_={area_.left+(pos.placed?(std::clamp)(LONG(std::lround(pos.x*aw)),0L,freeX):(std::min)(12L,freeX)),
            area_.top+(pos.placed?(std::clamp)(LONG(std::lround(pos.y*ah)),0L,freeY):(std::max)(0L,freeY-12))};
    }
    bool moveWindows() noexcept {
        place();
        constexpr UINT flags=SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOZORDER;
        if(window_&&!SetWindowPos(window_,nullptr,destination_.x,destination_.y,0,0,flags))return false;
        return !inputWindow_||SetWindowPos(inputWindow_,nullptr,destination_.x,destination_.y,0,0,flags);
    }
    bool cancelDrag() noexcept {
        const bool moved=drag_.dragging()||(!drag_.contact()&&drag_.unsettled());
        drag_.cancel();pointer_=0;mouse_=false;dragPower_={};dragPermit_.reset();
        input_.cancel();return !moved||moveWindows();
    }
    void closeInput() noexcept {
        if(!inputWindow_)return;
        const HWND retired=inputWindow_;inputWindow_=nullptr;
        // Roll back only the display, never reposition a retired hit-test window.
        cancelDrag();input_.close();DestroyWindow(retired);
    }
    void cancelContact() noexcept {if(!cancelDrag())closeInput();}
    bool retirePendingPlacement() noexcept {
        if(!pendingPlacementPower_[0])return false;
        // An emitted placement is optimistic until the settings owner echoes it.
        pendingPlacementPower_={};
        pendingPlacementPermit_.reset();
        cancelContact();drag_=huddrag::Gesture{};drag_.adopt(confirmedPlacement_);
        geometry_=true;
        return true;
    }
    void syncInput(HWND owner){
        if(!window_||!IsWindowVisible(window_)||drag_.position.locked){closeInput();return;}
        if(!inputWindow_){
            inputWindow_=createWindow(owner,L"YeManGamepadStatusDrag",inputProc,destination_,{frame_.width,frame_.height},this);
            if(!inputWindow_||!input_.attach(inputWindow_)){closeInput();return;}
            if(!SetWindowPos(inputWindow_,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW))closeInput();
        }else{
            if(!SetWindowPos(inputWindow_,nullptr,destination_.x,destination_.y,frame_.width,frame_.height,SWP_NOZORDER|SWP_NOACTIVATE)||
                !input_.ensureMousePass())closeInput();
        }
    }
    static void displayEvent(void* context,DWORD event,HWND hwnd,HWND foreground,HWND root) noexcept {
        auto& self=*static_cast<Overlay*>(context);
        if(!self.window_||!self.owner_)return;
        const bool own=hwnd==self.owner_||hwnd==self.window_||hwnd==self.inputWindow_;
        if(!hudplacement::relevant(own,event==EVENT_SYSTEM_FOREGROUND,hwnd==foreground||hwnd==root))return;
        if(!hudstack::overlappingForeground(self.window_,foreground))return;
        self.stackQueued_=true;
        self.stackRaise_=self.stackRaise_||hudstack::raiseEvent(event);
        self.request(self.owner_);
    }
    static bool monitorInFront(HWND monitor,HWND focused) noexcept {
        return IsWindowVisible(monitor)&&!hudstack::foregroundOccludes(monitor,focused);
    }
    bool confirmDesktopPlacement(HWND display,const PowerScope& scope,HWND monitor=nullptr) noexcept {
        const auto focusedAfterRaise=GetForegroundWindow();
        const bool placed=IsWindowVisible(display)&&!hudstack::foregroundOccludes(display,focusedAfterRaise);
        if(display!=window_||scope!=power_)return false;
        if(!current_(scope)){revoke();return false;}
        if(placed)return true;
        // A window callback during the raise can withdraw the monitor's placement.
        if(monitor&&!monitorInFront(monitor,focusedAfterRaise))return false;
        if(!IsWindow(display))window_=nullptr;
        failPaint(DisplayReceipt::ShowFailed);
        return false;
    }
    void repairStack(bool independentlyQueued,bool raise,HWND monitor) noexcept {
        const auto scope=shownPower_;
        const HWND display=window_,input=inputWindow_;
        if(!display||!scope[0]||scope!=power_||!current_||!current_(scope)||!IsWindowVisible(display))return;
        const HWND focused=GetForegroundWindow();
        if(!hudplacement::needsRaise(true,raise&&hudstack::overlappingForeground(display,focused),
            !raise&&hudstack::foregroundOccludes(display,focused)))return;
        const bool monitorPlaced=monitor&&monitorInFront(monitor,focused);
        if(!independentlyQueued&&!monitorPlaced)return;
        if(display!=window_||scope!=shownPower_||scope!=power_)return;
        if(!current_(scope)){revoke();return;}
        const bool raised=hudstack::raise(display,false);
        if(display!=window_||scope!=shownPower_||scope!=power_)return;
        if(!current_(scope)){revoke();return;}
        // A successful raise can be overtaken before it returns. The next
        // monitor placement may recover once if this display is still covered.
        if(monitorPlaced&&!confirmDesktopPlacement(display,scope,monitor))return;
        if(!input||input!=inputWindow_)return;
        const bool inputRaised=raised&&input_.ensureMousePass()&&input==inputWindow_&&display==window_&&
            scope==shownPower_&&scope==power_&&current_(scope)&&hudstack::raise(input,false);
        if(display!=window_||scope!=shownPower_||scope!=power_)return;
        if(!current_(scope)){revoke();return;}
        if(!inputRaised&&input==inputWindow_)closeInput();
    }
    bool hitsInput(HWND h,POINT point) const noexcept {
        RECT bounds{};
        return window_&&IsWindowVisible(window_)&&IsWindowVisible(h)&&GetWindowRect(h,&bounds)&&PtInRect(&bounds,point);
    }
    bool contact(HWND h,UINT msg,WPARAM wp,LPARAM lp){
        if(!enabled_||h!=inputWindow_||drag_.position.locked)return false;
        if(msg==WM_CANCELMODE||(msg==WM_SHOWWINDOW&&!wp)||
            (msg==WM_CAPTURECHANGED&&mouse_&&reinterpret_cast<HWND>(lp)!=h)||
            (msg==WM_POINTERCAPTURECHANGED&&!mouse_&&pointer_==GET_POINTERID_WPARAM(wp))){cancelContact();return true;}
        if(msg==WM_MOUSELEAVE){
            // Like the monitor: motion can queue an old LEAVE while the panel moves.
            TRACKMOUSEEVENT tracking{sizeof(tracking),TME_LEAVE,h,0};
            POINT point{};if(mouse_&&(!GetCursorPos(&point)||!hitsInput(h,point)||WindowFromPoint(point)!=h||!TrackMouseEvent(&tracking)))cancelContact();
            return true;
        }
        const bool mouseDown=msg==WM_LBUTTONDOWN||msg==WM_LBUTTONDBLCLK;
        const bool mouse=mouseDown||msg==WM_MOUSEMOVE||msg==WM_LBUTTONUP;
        if(!mouse&&msg!=WM_POINTERDOWN&&msg!=WM_POINTERUPDATE&&msg!=WM_POINTERUP)return false;
        const bool down=mouseDown||msg==WM_POINTERDOWN;
        const UINT id=mouse?1:GET_POINTERID_WPARAM(wp);
        const bool same=drag_.contact()&&id==pointer_&&mouse==mouse_;
        if(!down&&!same)return mouse;
        if(!mouse&&(IS_POINTER_CANCELED_WPARAM(wp)||(msg==WM_POINTERUPDATE&&!IS_POINTER_INCONTACT_WPARAM(wp)))){
            if(same)cancelContact();return true;
        }
        POINT point{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};
        if(mouse){
            if((GetMessageExtraInfo()&0xFFFFFF00)==0xFF515700)return true; // touch/pen already use WM_POINTER
            if((msg==WM_MOUSEMOVE&&!(wp&MK_LBUTTON))||!ClientToScreen(h,&point)){
                if(same)cancelContact();return true;
            }
        }
        if(down&&!mouse){POINTER_INPUT_TYPE type{};if(!GetPointerType(id,&type)||(type!=PT_TOUCH&&type!=PT_PEN))return false;}
        const bool contact=drag_.contact();
        const bool powerCurrent=power_[0]&&current_&&(contact&&dragPowerCurrent_
            ? dragPower_==power_&&dragPowerCurrent_(dragPower_,dragPermit_)
            : current_(power_)&&(!contact||(dragPower_==power_&&!dragPermit_.cancelled())));
        if(!powerCurrent){cancelContact();return true;}
        if(down){
            if(same)cancelContact(); // a fresh matching press retires an UP that never arrived
            if(h!=inputWindow_||!hitsInput(h,point))return true;
            auto permit=observeDragPower_?observeDragPower_(power_):DragPermit{};
            if(permit.cancelled())return true;
            permit.placementOwner=placementOwner_;
            if(pendingPlacementPower_[0]&&(pendingPlacementPower_!=power_||
                !pendingPlacementPermit_.currentFor(permit.publicationRevision))){
                // This press targeted the old hit area. Restore the confirmed
                // placement without turning the press into a new gesture.
                retirePendingPlacement();
                if(!moveWindows())closeInput();
                request(owner_);
                return true;
            }
            if(drag_.begin(id,!mouse,point.x,point.y,destination_.x,destination_.y,GetTickCount64())){
                pointer_=id;mouse_=mouse;dragPower_=power_;dragPermit_=std::move(permit);
                if(mouse){
                    TRACKMOUSEEVENT tracking{sizeof(tracking),TME_LEAVE,h,0};
                    if(!TrackMouseEvent(&tracking))cancelContact();
                }
            }
        }else if(drag_.contact()&&id==pointer_&&mouse==mouse_){
            if(msg==WM_MOUSEMOVE||msg==WM_POINTERUPDATE){
                const auto result=drag_.move(id,point.x,point.y,area_.left,area_.top,
                    (std::max)(0L,area_.right-area_.left-frame_.width),(std::max)(0L,area_.bottom-area_.top-frame_.height),frame_.width,frame_.height);
                if(result.moved&&!moveWindows())closeInput();
            }else{
                const auto prior=drag_.source().revision;
                const auto result=drag_.release(id,point.x,point.y,GetTickCount64(),false,GetDoubleClickTime(),
                    area_.left,area_.top,area_.right-area_.left,area_.bottom-area_.top,frame_.width,frame_.height);
                if(result.commit){
                    // Apply the final UP delta to both windows before publishing it.
                    if(!moveWindows()){closeInput();return true;}
                    if(h!=inputWindow_||!drag_.unsettled())return true;
                    if(dragPermit_.cancelled()){cancelContact();return true;}
                    auto position=drag_.position;
                    const auto now=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
                    position.revision=huddrag::nextRevision(prior,now);
                    if(!commit_||!commit_(position,prior,dragPower_,dragPermit_)){cancelContact();return true;}
                    drag_.adopt(position);
                    pendingPlacementPower_=dragPower_;
                    pendingPlacementPermit_=std::move(dragPermit_);
                }else if(result.ended&&!moveWindows())closeInput();
                pointer_=0;mouse_=false;dragPower_={};dragPermit_.reset();
                if(mouse)input_.cancel();
            }
        }
        return true;
    }
    bool loadAtlas(){
        if(atlas_)return true;
        const auto resource=FindResourceW(nullptr,MAKEINTRESOURCEW(art_.resource),RT_RCDATA);
        if(!resource)return false;
        const auto bytes=SizeofResource(nullptr,resource);
        const auto buffer=static_cast<const BYTE*>(LockResource(LoadResource(nullptr,resource)));
        if(!bytes||!buffer)return false;
        stream_.reset(SHCreateMemStream(buffer,bytes));if(!stream_)return false;
        auto image=std::make_unique<Gdiplus::Bitmap>(stream_.get());
        if(image->GetLastStatus()!=Gdiplus::Ok)return false;
        atlas_=std::move(image);return true;
    }
    bool layout(HWND owner){
        MONITORINFO mi{sizeof(mi),{},{},0};
        const auto monitor=MonitorFromWindow(window_?window_:(useDesktopStack_?owner:GetForegroundWindow()),MONITOR_DEFAULTTOPRIMARY);
        if(!GetMonitorInfoW(monitor,&mi))return false;
        area_=mi.rcWork;
        if(!window_){
            window_=createWindow(owner,L"YeManGamepadStatus",displayProc,{area_.left,area_.top},{1,1},nullptr,composing());
            if(!hudinput::registerTouchPassthrough(window_))return false;
        }
        if(!loadAtlas())return false;
        const int dpi=static_cast<int>(GetDpiForWindow(window_));
        // Every slider setting is half the original DPI-bounded width.
        const int baseWidth=(std::min)(MulDiv(nominalWidth,dpi?dpi:96,96),360);
        const int w=(std::min)({MulDiv(baseWidth,scalePercent_,200),int(area_.right-area_.left),
            MulDiv(area_.bottom-area_.top,art_.width,art_.height)});
        if(w<1)return false;
        const int h=(std::max)(1,MulDiv(w,art_.height,art_.width));
        if(frame_.width!=w||frame_.height!=h||!digital_.dc){
            if(screenpads::allocateOutlineBitmap(digital_,w,h)||screenpads::allocateOutlineBitmap(frame_,w,h))return false;
        }
        // Both forms of each stick must stay in their own half, with room for
        // scaling and pixel rounding at the smallest supported width.
        stickSplit_=0;
        if(w>=65){
            const auto mid=art_.width/2.;
            const auto margin=std::abs(art_.travelX)+16.;
            const auto inside=[&](int left,int right){
                const auto& l=art_.sprites[left];const auto& r=art_.sprites[right];
                return l.x+l.w+margin<mid&&r.x-margin>mid;
            };
            if(inside(LS,RS)&&inside(artwork::neutralStick,artwork::neutralStick+1))stickSplit_=w/2;
        }
        place();return true;
    }
    void scale(Gdiplus::Graphics& g,const screenpads::OutlineBitmap& target){
        g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBilinear);
        g.ScaleTransform(float(target.width)/art_.width,float(target.height)/art_.height);
    }
    void sprite(Gdiplus::Graphics& g,int index,float x=0,float y=0,Gdiplus::ImageAttributes* alpha=nullptr){
        const auto& s=art_.sprites[index];
        g.DrawImage(atlas_.get(),Gdiplus::RectF(s.x+x,s.y+y,float(s.w),float(s.h)),float(s.tx),float(s.ty),float(s.w),float(s.h),Gdiplus::UnitPixel,alpha);
    }
    std::uint16_t artworkButtons(std::uint16_t pressed) const noexcept {
        // Go S has a distinct shape for each direction, bumper and trigger.
        if(drawnAppearance_==Appearance::LegionGoS)return pressed;
        // Use the same shared highlights as the original diagrams.
        if(drawnAppearance_==Appearance::SteamDeck){
            constexpr auto dpad=(1u<<Up)|(1u<<Down)|(1u<<Left)|(1u<<Right);
            return (pressed&dpad)?((pressed&~dpad)|(1u<<Up)):pressed;
        }
        if(pressed&(1u<<LT))pressed|=1u<<LB;
        if(pressed&(1u<<RT))pressed|=1u<<RB;
        return pressed&~((1u<<LT)|(1u<<RT));
    }
    bool artworkGuide(bool guide) const noexcept {
        return guide&&drawnAppearance_!=Appearance::LegionGoS;
    }
    static bool accessoryArtwork(Appearance a) noexcept {return a==Appearance::SteamDeck||a==Appearance::Ps5;}
    void drawTouchDots() noexcept {
        if(!accessoryArtwork(drawnAppearance_))return;
        const bool deck=drawnAppearance_==Appearance::SteamDeck;
        for(int i=0;i<2;++i){
            const auto& mark=accessories_.pads[i];if(!mark.down)continue;
            const auto& box=deck?artwork::steamdeck::touch[i]:artwork::ps5::touch[0];
            const int radius=std::clamp(frame_.width/95,1,4), inset=radius+1;
            const auto pixel=[&](int start,int size,int dot,int extent,int artExtent){
                const int lo=start*extent/artExtent+inset,hi=(start+size)*extent/artExtent-inset;
                return hi>lo?lo+(hi-lo)*dot/63:(lo+hi)/2;
            };
            const int x=pixel(box[1]+(deck?3:12),box[3]-(deck?6:24),mark.x,frame_.width,art_.width);
            const int y=pixel(box[2]+2,box[4]-4,mark.y,frame_.height,art_.height);
            // A small premultiplied stamp; no GDI object or animation per dot.
            for(int dy=-radius;dy<=radius;++dy)for(int dx=-radius;dx<=radius;++dx){
                const int distance=dx*dx+dy*dy;
                if(distance<=radius*radius&&x+dx>=0&&x+dx<frame_.width&&y+dy>=0&&y+dy<frame_.height){
                    const size_t offset=size_t(y+dy)*frame_.width+x+dx;
                    dotPixels_[dotCount_++]={offset,frame_.pixels[offset]};
                    frame_.pixels[offset]=distance>(radius-1)*(radius-1)?0xff164967:0xffe8faff;
                }
            }
        }
    }
    bool changesPaint(const Frame& frame) const noexcept {
        // Compare with the last presentation, not the last offer: a failed
        // post must retry, and an appearance switch reprojects the raw frame.
        if(frame==shown_)return false;
        return frame.sticks!=shown_.sticks||frame.oem!=shown_.oem||
            artworkGuide(frame.guide)!=artworkGuide(shown_.guide)||
            artworkButtons(frame.pressed)!=artworkButtons(shown_.pressed);
    }
    bool drawButtons(const DigitalKey& key){
        Gdiplus::Bitmap bitmap(digital_.width,digital_.height,digital_.width*4,PixelFormat32bppPARGB,reinterpret_cast<BYTE*>(digital_.pixels));
        Gdiplus::Graphics g(&bitmap);g.Clear(Gdiplus::Color(0,0,0,0));scale(g,digital_);
        for(int i=0;i<Count;++i)if(key.buttons&(1u<<i))sprite(g,i);
        if(key.guide)sprite(g,artwork::guide);
        g.DrawImage(atlas_.get(),Gdiplus::Rect(0,0,art_.width,art_.height),0,0,art_.width,art_.height,Gdiplus::UnitPixel);
        for(int i=0;i<4;++i)if(key.slots&(1u<<i))sprite(g,artwork::rear+i);
        for(int i=0;i<4;++i)if(art_.extra[i]>=0&&(key.slots&(1u<<(4+i))))sprite(g,art_.extra[i]);
        if(drawnAppearance_==Appearance::SteamDeck){
            for(int i=0;i<2;++i)if(key.padClicks&(1u<<i))sprite(g,artwork::steamdeck::touch[i][0]);
        }else if(drawnAppearance_==Appearance::Ps5&&key.padClicks&&!(key.slots&(1u<<6)))sprite(g,artwork::ps5::touch[0][0]);
        return bitmap.GetLastStatus()==Gdiplus::Ok&&g.GetLastStatus()==Gdiplus::Ok;
    }
    void resetPaintCache() noexcept {
        digitalValid_=false;neutralTried_=false;frameSharesDigital_=false;dotCount_=0;neutralPixels_.reset();
    }
    void compose(const Frame& frame,const DigitalKey& key,bool neutral){
        // Restore in reverse order in case the two PS touch markers overlap.
        while(dotCount_){const auto& pixel=dotPixels_[--dotCount_];frame_.pixels[pixel.offset]=pixel.previous;}
        const size_t pixels=size_t(frame_.width)*frame_.height,bytes=pixels*sizeof(DWORD);
        if(neutral&&neutralPixels_){
            // Only the output frame changes; keep the actual digital key so a
            // subsequent repeat can reuse its still-resident button layer.
            frameSharesDigital_=false;
            std::memcpy(frame_.pixels,neutralPixels_.get(),bytes);return;
        }
        const bool sameDigital=digitalValid_&&key==digitalKey_;
        if(!sameDigital){digitalValid_=drawButtons(key);digitalKey_=key;}
        unsigned redraw=3;
        if(frameSharesDigital_&&sameDigital&&stickSplit_){
            for(int i=0;i<2;++i){
                if(!((frame.pressed^shown_.pressed)&(1u<<(LS+i)))&&
                   frame.sticks[i*2]==shown_.sticks[i*2]&&frame.sticks[i*2+1]==shown_.sticks[i*2+1])redraw&=~(1u<<i);
            }
        }
        if(!redraw){drawTouchDots();return;}
        if(redraw==3)std::memcpy(frame_.pixels,digital_.pixels,bytes);
        else {
            const int first=redraw==1?0:stickSplit_;
            const size_t count=redraw==1?stickSplit_:frame_.width-stickSplit_;
            for(int y=0;y<frame_.height;++y){
                const size_t offset=size_t(y)*frame_.width+first;
                std::memcpy(frame_.pixels+offset,digital_.pixels+offset,count*sizeof(DWORD));
            }
        }
        bool rendered=false;
        {
            Gdiplus::Bitmap bitmap(frame_.width,frame_.height,frame_.width*4,PixelFormat32bppPARGB,reinterpret_cast<BYTE*>(frame_.pixels));
            Gdiplus::Graphics g(&bitmap);scale(g,frame_);
            for(int i=0;i<2;++i){
                if(!(redraw&(1u<<i)))continue;
                const int tile=(frame.pressed&(1u<<(LS+i)))?LS+i:artwork::neutralStick+i;
                sprite(g,tile,float(frame.sticks[i*2]*art_.travelX/9),float(frame.sticks[i*2+1]*art_.travelY/9));
            }
            rendered=bitmap.GetLastStatus()==Gdiplus::Ok&&g.GetLastStatus()==Gdiplus::Ok;
        }
        frameSharesDigital_=rendered&&digitalValid_;
        drawTouchDots();
        if(neutral&&!neutralTried_&&frameSharesDigital_){
            neutralTried_=true;
            neutralPixels_.reset(new(std::nothrow) DWORD[pixels]);
            if(neutralPixels_)std::memcpy(neutralPixels_.get(),frame_.pixels,bytes);
        }
    }
    void closeSurface() noexcept {
        displayWatch_.reset();stackQueued_=false;stackRaise_=false;watchTried_=false;
        stackMonitor_=retryMonitor_=nullptr;
        closeInput();
        composition_.reset();
        compositionAttached_=false;
        if(window_){DestroyWindow(window_);window_=nullptr;}
        resetPaintCache();
        digital_.reset();frame_.reset();atlas_.reset();stream_.reset();shownPower_={};
    }
    void retireShownFrame() noexcept {
        closeSurface();shown_={};oemSlots_=0;geometry_=true;layeredFallback_=false;
    }
    void request(HWND owner) noexcept {if(!posted_)posted_=PostMessageW(owner,kPaintMessage,0,0)!=FALSE;}
    void report(DisplayReceipt receipt,const PowerScope& scope) const noexcept {
        if(report_&&scope[0])report_(receipt,scope,composing()?DisplayPath::DesktopComposition:DisplayPath::Layered);
    }
    void failPaint(DisplayReceipt receipt) noexcept {
        paintFailed_=true;closeSurface();report(receipt,power_);
    }
    template<class BeforeCommit>
    bool submitComposition(BeforeCommit&& beforeCommit) noexcept {
        if(!compositionAttached_){
            if(!hudinput::ensure(window_)||!composition_.attach(window_))return false;
            compositionAttached_=true;
        }
        if(geometry_&&!SetWindowPos(window_,nullptr,destination_.x,destination_.y,frame_.width,frame_.height,
            SWP_NOZORDER|SWP_NOACTIVATE))return false;
        if(!beforeCommit())return false;
        return composition_.submit(frame_.pixels,static_cast<UINT>(frame_.width),static_cast<UINT>(frame_.height));
    }
public:
    explicit Overlay(ObserveDragPower observe=nullptr,DisplayPath path=DisplayPath::Layered,Report report=nullptr,
                     DragPowerCurrent dragCurrent=nullptr,ReadInputEpoch readInputEpoch=nullptr) noexcept
        :displayPath_(path),report_(report),readInputEpoch_(readInputEpoch),observeDragPower_(observe),dragPowerCurrent_(dragCurrent){}
    void useDesktopStack() noexcept {useDesktopStack_=true;}
    bool ownsPresentationWindow(HWND window) const noexcept {return window&&(window==window_||window==inputWindow_);}
    bool needsDesktopRecovery() const noexcept {return paintFailed_&&!desktopRetryUsed_;}
    void checkDesktopStack(HWND monitor=nullptr) noexcept {
        if(!useDesktopStack_||!power_[0]||!current_||!current_(power_))return;
        // A committed HWND can disappear without an input frame or a foreign WinEvent.
        if(monitor&&!paintFailed_&&window_&&shownPower_==power_&&!IsWindowVisible(window_)){
            if(!monitorInFront(monitor,GetForegroundWindow()))return;
            const auto scope=power_;
            if(!IsWindow(window_))window_=nullptr;
            failPaint(DisplayReceipt::ShowFailed);
            if(scope!=power_||!current_(scope))return;
        }
        if(paintFailed_){
            if(!monitor||!needsDesktopRecovery()||!monitorInFront(monitor,GetForegroundWindow()))return;
            request(owner_);
            if(posted_)retryMonitor_=monitor;
            return;
        }
        if(!window_||shownPower_!=power_){
            if(!monitor||monitorInFront(monitor,GetForegroundWindow()))request(owner_);
            return;
        }
        const auto focused=GetForegroundWindow();
        if(!stackQueued_&&!hudstack::foregroundOccludes(window_,focused))return;
        if(monitor){
            if(!monitorInFront(monitor,focused))return;
            stackMonitor_=monitor;
        }else stackQueued_=true;
        request(owner_);
    }
    bool enabled() const noexcept{return enabled_;}
    Appearance effectiveAppearance(Appearance automatic) const noexcept {return appearance_==Appearance::Follow?automatic:appearance_;}
    std::uint64_t accessoryDemand() const noexcept {return accessoryDemand_.load(std::memory_order_acquire);}
    std::uint64_t setAccessoryDemand(unsigned profile) noexcept {
        const auto old=accessoryDemand_.load(std::memory_order_relaxed);
        if((old&3u)==profile)return old;
        const auto next=((old&~std::uint64_t{3})+4)|profile;
        accessoryDemand_.store(next,std::memory_order_release);return next;
    }
    void offerAccessories(HWND owner,Accessories value,const PowerScope& scope,Appearance appearance) noexcept {
        if(!enabled_||!scope[0]||power_!=scope||!current_||!current_(scope))return;
        if(!accessoryArtwork(appearance))value={};
        const bool changed=value!=accessories_;
        accessories_=value;accessoryAppearance_=appearance;
        if(changed&&!paintFailed_)request(owner);
    }
    bool hasPointerContact() const noexcept{return drag_.contact();}
    bool ownsInputWindow(HWND root) const noexcept{return inputWindow_&&root==inputWindow_;}
    void setEnabled(bool value) noexcept {if(enabled_!=value){enabled_=value;revoke();}}
    void configure(HWND owner,bool enabled,huddrag::Position position,Commit commit,PowerCurrent current,
        std::uint64_t rejectedRevision=0,int scalePercent=kDefaultScale,Appearance appearance=Appearance::Follow,
        std::uint64_t placementOwner=0){
        if(rejectedRevision){
            if(!enabled_||!pendingPlacementPower_[0]||!current_||!current_(pendingPlacementPower_)||
               pendingPlacementPermit_.placementOwner!=placementOwner||
               drag_.source().revision!=rejectedRevision||position.revision>=rejectedRevision)return;
            pendingPlacementPower_={};pendingPlacementPermit_.reset();confirmedPlacement_=position;
            cancelContact();drag_=huddrag::Gesture{};drag_.adopt(position);
            if(window_){if(moveWindows())syncInput(owner);else closeInput();}
            return;
        }
        owner_=owner;commit_=commit;current_=current;
        if(!enabled){setEnabled(false);return;}
        const bool wasEnabled=enabled_;setEnabled(true);
        if(!wasEnabled||position.revision>=confirmedPlacement_.revision)confirmedPlacement_=position;
        else confirmedPlacement_.locked=position.locked;
        if(position.revision>=drag_.source().revision){pendingPlacementPower_={};pendingPlacementPermit_.reset();}
        const bool resized=scalePercent_!=scalePercent;
        const bool ownerChanged=placementOwner_!=placementOwner;
        placementOwner_=placementOwner;
        if(ownerChanged)retirePendingPlacement();
        const bool moved=ownerChanged||!wasEnabled||position.locked!=drag_.position.locked||drag_.changedBy(position);
        if(resized||moved)cancelContact();
        if(moved){
            if(!wasEnabled||position.revision>=drag_.source().revision)drag_=huddrag::Gesture{};
            else {const bool locked=position.locked;position=drag_.position;position.locked=locked;}
            drag_.adopt(position);
            if(window_){if(moveWindows())syncInput(owner);else closeInput();}
        }
        const bool appearanceChanged=appearance_!=appearance;
        appearance_=appearance;
        if(appearanceChanged){accessories_={};setAccessoryDemand(0);}
        if(resized){
            scalePercent_=scalePercent;
            displayChanged(owner); // Queue one resize even when the controller is idle.
        }
        if(appearanceChanged&&power_[0])request(owner);
    }
    void revoke() noexcept {
        const auto prior=power_[0]?power_:shownPower_;
        power_={};accessories_={};shownAccessories_={};setAccessoryDemand(0);
        latest_={};inputEpoch_={};shown_={};oemSlots_=0;geometry_=true;paintFailed_=false;desktopRetryUsed_=false;closeSurface();
        retirePendingPlacement();
        report(DisplayReceipt::Withdrawn,prior);layeredFallback_=false;
    }
    // The reader can deliver Ready after a frame for that same scope has
    // already been painted. Do not discard it (or a current drag) on delivery.
    void sharedPowerChanged(const PowerScope& scope) noexcept {
        if(!enabled_)return;
        if(!scope[0]||!current_){revoke();return;}
        if(!current_(scope)){
            // A late projection must not withdraw an already-current frame.
            if(scope==power_||!power_[0]||!current_(power_))revoke();
            return;
        }
        if(scope!=power_){revoke();return;}
        // offer() can have queued fresh data while the HWND still shows the
        // old scope. Retire only those pixels; the queued current frame stays.
        if(window_&&shownPower_!=scope)retireShownFrame();
        if(drag_.contact()&&dragPermit_.cancelled())cancelContact();
    }
    template<class Seed>
    void reconcilePower(HWND owner,const PowerScope& scope,Seed&& seed,
                        std::uint64_t publicationRevision=0) noexcept {
        sharedPowerChanged(scope);
        if(!enabled_||!scope[0]||!current_||!current_(scope))return;
        const auto retired=[publicationRevision](const DragPermit& permit){
            return permit.cancelled()||publicationRevision>permit.publicationRevision;
        };
        if(drag_.contact()&&retired(dragPermit_))cancelContact();
        if(pendingPlacementPower_[0]&&retired(pendingPlacementPermit_)&&retirePendingPlacement())request(owner);
        if(needsFrame(scope))offer(owner,seed(scope),scope);
        else if(shownPower_!=scope&&!paintFailed_)request(owner);
    }
    // An admitted scope (not a connected controller) owns the visual surface.
    // The first frame can be neutral; real input updates the same HWND later.
    bool needsFrame(const PowerScope& scope) const noexcept {return enabled_&&power_!=scope;}
    void displayChanged(HWND owner) noexcept {
        if(enabled_){geometry_=true;paintFailed_=false;stackQueued_=stackRaise_=useDesktopStack_;if(power_[0])request(owner);}
    }
    void offer(HWND owner,const Frame& frame,const PowerScope& scope,InputEpoch inputEpoch={}) noexcept {
        if(!enabled_)return;
        if(scope[0]&&(!current_||!current_(scope)))return;
        if(pendingPlacementPower_!=scope)retirePendingPlacement();
        const bool newScope=scope!=power_;
        if(newScope){paintFailed_=false;desktopRetryUsed_=false;stackMonitor_=retryMonitor_=nullptr;accessories_={};shownAccessories_={};}
        latest_=frame;inputEpoch_=inputEpoch;power_=scope;
        if(newScope)report(DisplayReceipt::Admitted,scope);
        if(!posted_&&!paintFailed_&&(scope[0] ? geometry_||scope!=shownPower_||changesPaint(frame)||(drag_.contact()&&dragPower_!=scope)
                                   : window_!=nullptr))request(owner);
    }
    template<class OemSlots>
    void present(HWND owner,OemSlots&& slots,Appearance automatic=Appearance::Xbox){
        posted_=false;
        if(!enabled_||!power_[0]||!current_||!current_(power_)){revoke();return;}
        const auto scope=power_;
        if(window_&&shownPower_!=power_)retireShownFrame();
        if(drag_.contact()&&(dragPower_!=power_||dragPermit_.cancelled()))cancelContact();
        const bool refreshStack=std::exchange(stackQueued_,false),raiseStack=std::exchange(stackRaise_,false);
        const auto stackMonitor=std::exchange(stackMonitor_,nullptr);
        const auto retryMonitor=std::exchange(retryMonitor_,nullptr);
        const auto repair=[&]{if(refreshStack||stackMonitor)repairStack(refreshStack,raiseStack,stackMonitor);};
        const auto appearance=effectiveAppearance(automatic);
        if(appearance!=accessoryAppearance_)accessories_={};
        const bool switched=appearance!=drawnAppearance_;
        if(switched){
            cancelContact();
            drawnAppearance_=appearance;art_=artworkFor(appearance);
            atlas_.reset();stream_.reset();geometry_=true;paintFailed_=false;
        }
        if(paintFailed_){
            // A queued monitor placement may have been hidden or covered before dispatch.
            if(!retryMonitor||!needsDesktopRecovery()||!monitorInFront(retryMonitor,GetForegroundWindow()))return;
            desktopRetryUsed_=true;paintFailed_=false;geometry_=true;
            report(DisplayReceipt::DesktopRetry,power_);
        }
        const auto offeredFrame=latest_;
        const auto offeredEpoch=inputEpoch_;
        const bool stamped=readInputEpoch_&&offeredEpoch.topology;
        const bool inputCurrent=!stamped||readInputEpoch_()==offeredEpoch;
        const auto frame=inputCurrent?offeredFrame:Frame{};
        const bool accessoryChanged=accessories_!=shownAccessories_;
        if(!geometry_&&!accessoryChanged&&!changesPaint(frame)){repair();return;}
        const auto deferSupersededInput=[&](bool submitted=false){
            if(!readInputEpoch_)return false;
            const bool expired=stamped&&inputCurrent&&readInputEpoch_()!=offeredEpoch;
            if(!expired&&inputEpoch_==offeredEpoch&&latest_==offeredFrame)return false;
            // The carrier can accept a frame while a window callback retires its source.
            // Withdraw those pixels before yielding to the coalesced follow-up.
            if(submitted&&expired&&window_&&IsWindowVisible(window_)){
                const auto retired=window_;
                ShowWindow(retired,SW_HIDE);
                if(retired!=window_||scope!=power_)return true;
                if(!current_(scope)){revoke();return true;}
                closeInput();
                if(retired!=window_||scope!=power_)return true;
                if(!current_(scope)){revoke();return true;}
            }
            // Keep window work for the coalesced follow-up and invalidate any uncommitted pixels.
            geometry_=true;
            stackQueued_|=refreshStack;stackRaise_|=raiseStack;
            if(!stackMonitor_)stackMonitor_=stackMonitor;
            request(owner);
            return true;
        };
        if(geometry_){
            resetPaintCache();
            const bool laidOut=layout(owner);
            if(scope!=power_)return;
            if(!laidOut){failPaint(DisplayReceipt::LayoutFailed);return;}
        }
        const auto display=window_;
        auto frameSlots=oemSlots_;
        if(appearance!=oemSlotAppearance_||frame.oem!=shown_.oem){
            frameSlots=frame.oem?slots(frame.oem,drawnAppearance_):std::uint8_t{};
            if(display!=window_||scope!=power_)return;
            for(int i=0;i<4;++i)if(art_.extra[i]<0)frameSlots&=std::uint8_t(~(1u<<(4+i)));
        }
        if(deferSupersededInput())return;
        constexpr std::uint16_t stickButtons=(1u<<LS)|(1u<<RS);
        const auto pressed=artworkButtons(frame.pressed),changed=std::uint16_t(pressed^artworkButtons(shown_.pressed));
        const bool guide=artworkGuide(frame.guide);
        if(!geometry_&&!accessoryChanged&&!changed&&guide==artworkGuide(shown_.guide)&&frameSlots==oemSlots_&&frame.sticks==shown_.sticks){
            shown_=frame;repair();return;
        }
        const auto special=drawnAppearance_==Appearance::SteamDeck?1u<<5:drawnAppearance_==Appearance::Ps5?1u<<7:0u;
        const DigitalKey key{std::uint16_t(pressed&~stickButtons),guide||bool(accessories_.keys&1),
            std::uint8_t(frameSlots|((accessories_.keys&2)?special:0u)),
            std::uint8_t((accessories_.pads[0].click?1:0)|(accessories_.pads[1].click?2:0))};
        compose(frame,key,!pressed&&!guide&&!frameSlots&&accessories_==Accessories{}&&frame.sticks==std::array<int,4>{});
        const bool comp=composing();
        bool deferred=false;
        const auto beforeCommit=[&]{
            if(display!=window_||scope!=power_)return false;
            if(!current_(scope)){revoke();return false;}
            deferred=deferSupersededInput();
            return !deferred;
        };
        const bool submitted=[&]{
            if(comp)return submitComposition(beforeCommit);
            if(!beforeCommit())return false;
            POINT source{};SIZE size{frame_.width,frame_.height};BLENDFUNCTION blend{AC_SRC_OVER,0,255,AC_SRC_ALPHA};
            return UpdateLayeredWindow(display,nullptr,&destination_,&size,frame_.dc,&source,0,&blend,ULW_ALPHA)!=FALSE;
        }();
        if(deferred||display!=window_||scope!=power_)return;
        if(!current_(scope)){revoke();return;}
        if(deferSupersededInput(submitted))return;
        if(!submitted){
            if(comp){
                // A constant-alpha HWND cannot be reused for UpdateLayeredWindow.
                // Retire it and retry the same admitted frame once on the old carrier.
                report(DisplayReceipt::CompositionFallback,scope);
                retireShownFrame();layeredFallback_=true;request(owner);
            }else failPaint(DisplayReceipt::SubmitFailed);
            return;
        }
        if(!IsWindowVisible(display)){
            // The foreground game may have raised itself since the hidden HWND was created.
            bool placed=true;
            if(useDesktopStack_)placed=hudstack::raise(display);
            else ShowWindow(display,SW_SHOWNOACTIVATE);
            if(display!=window_||scope!=power_)return;
            if(!current_(scope)){revoke();return;}
            if(!placed||!IsWindowVisible(display)){failPaint(DisplayReceipt::ShowFailed);return;}
        }
        if(geometry_){
            syncInput(owner);
            if(display!=window_||scope!=power_)return;
            if(!current_(scope)){revoke();return;}
        }
        if(geometry_&&deferSupersededInput(true))return;
        const bool first=shownPower_!=scope;
        // The game may have raised itself during the show or drag HWND setup.
        // A covered first frame must use the same monitor-backed recovery as a late raise.
        if(first&&useDesktopStack_&&!confirmDesktopPlacement(display,scope))return;
        if(display!=window_||scope!=power_)return;
        oemSlots_=frameSlots;oemSlotAppearance_=appearance;
        shown_=frame;shownAccessories_=accessories_;shownPower_=power_;geometry_=false;
        if(first)report(DisplayReceipt::FirstFrame,scope);
        if(useDesktopStack_){
            if(!watchTried_){watchTried_=true;displayWatch_.start(this,displayEvent);}
            repair();
        }
    }
};
}
