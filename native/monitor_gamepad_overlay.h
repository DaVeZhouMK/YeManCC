#pragma once
#include "monitor_gamepad_state.h"
#include "monitor_gamepad_artwork.generated.h"
#include "monitor_hud_drag.h"
#include "monitor_hud_panel_input.h"
#include "monitor_hud_input_policy.h"
#include "screen_layered_bitmap.h"
#include "resource.h"
#include <objidl.h>
#include <gdiplus.h>
#include <shlwapi.h>
#include <windowsx.h>
#include <algorithm>
#include <chrono>
#include <cstring>
#include <memory>
#include <string_view>

namespace ymcc::monitorgamepad {
inline constexpr UINT kPaintMessage=WM_APP+983;
inline constexpr int kMinScale=50,kMaxScale=200,kDefaultScale=100;
using PowerScope=std::array<std::uint64_t,3>;

enum class Appearance { Follow, Xbox, SteamDeck, Ps5 };
constexpr Appearance personaAppearance(std::string_view persona,bool virtualEnabled) noexcept {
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
    return {IDR_GAMEPAD_STATUS_ART,artwork::width,artwork::height,artwork::travelX,artwork::travelY,artwork::sprites,artwork::extra};
}

// One alpha-only display. While unlocked only, reuse the existing monitor
// input surface and gesture model on a bounded, separate drag window.
class Overlay {
    static constexpr int nominalWidth=260;
    using Commit=void (*)(const huddrag::Position&,std::uint64_t,const PowerScope&);
    using PowerCurrent=bool (*)(const PowerScope&) noexcept;
    struct StreamRelease {void operator()(IStream* s) const noexcept {s->Release();}};
    std::unique_ptr<IStream,StreamRelease> stream_;
    std::unique_ptr<Gdiplus::Bitmap> atlas_;
    // Static: keep the last composited frame. Dynamic: redraw only changed input;
    // the cached digital layer remains intact on stick-only movement.
    screenpads::OutlineBitmap digital_,frame_;
    HWND window_=nullptr,inputWindow_=nullptr;
    hudinput::PanelInput input_;
    huddrag::Gesture drag_;
    RECT area_{};
    POINT destination_{};
    Frame latest_{},shown_{};
    PowerScope power_{},dragPower_{};
    Commit commit_=nullptr;
    PowerCurrent current_=nullptr;
    UINT pointer_=0;
    bool mouse_=false;
    bool enabled_=false,posted_=false,geometry_=true,paintFailed_=false;
    std::uint8_t oemSlots_=0;
    int scalePercent_=kDefaultScale;
    Appearance appearance_=Appearance::Follow,drawnAppearance_=Appearance::Xbox;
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
    static HWND createWindow(HWND owner,const wchar_t* name,WNDPROC proc,POINT p,SIZE size,Overlay* self=nullptr){
        const auto instance=reinterpret_cast<HINSTANCE>(GetWindowLongPtrW(owner,GWLP_HINSTANCE));
        WNDCLASSW cls{};cls.lpfnWndProc=proc;cls.hInstance=instance;cls.lpszClassName=name;
        if(self)cls.hCursor=LoadCursorW(nullptr,IDC_SIZEALL);
        if(!RegisterClassW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)return nullptr;
        return CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_LAYERED|(self?0:WS_EX_TRANSPARENT),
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
        const bool moved=drag_.dragging();drag_.cancel();pointer_=0;mouse_=false;dragPower_={};
        input_.cancel();return !moved||moveWindows();
    }
    void closeInput() noexcept {
        if(!inputWindow_)return;
        const HWND retired=inputWindow_;inputWindow_=nullptr;
        // Roll back only the display, never reposition a retired hit-test window.
        cancelDrag();input_.close();DestroyWindow(retired);
    }
    void cancelContact() noexcept {if(!cancelDrag())closeInput();}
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
            POINT point{};if(mouse_&&(!GetCursorPos(&point)||!hitsInput(h,point)))cancelContact();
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
        if(!power_[0]||!current_||!current_(power_)||(drag_.contact()&&dragPower_!=power_)){cancelContact();return true;}
        if(down){
            if(same)cancelContact(); // a fresh matching press retires an UP that never arrived
            if(h!=inputWindow_||!hitsInput(h,point))return true;
            if(drag_.begin(id,!mouse,point.x,point.y,destination_.x,destination_.y,GetTickCount64())){
                pointer_=id;mouse_=mouse;dragPower_=power_;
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
                const auto result=drag_.end(id,point.x,point.y,GetTickCount64(),false);
                if(result.commit){
                    auto position=drag_.position;
                    const auto now=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
                    position.revision=huddrag::nextRevision(prior,now);drag_.adopt(position);
                    if(commit_)commit_(position,prior,dragPower_);
                }else if(result.ended&&!moveWindows())closeInput();
                pointer_=0;mouse_=false;dragPower_={};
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
        const auto monitor=MonitorFromWindow(window_?window_:GetForegroundWindow(),MONITOR_DEFAULTTOPRIMARY);
        if(!GetMonitorInfoW(monitor,&mi))return false;
        area_=mi.rcWork;
        if(!window_){
            window_=createWindow(owner,L"YeManGamepadStatus",displayProc,{area_.left,area_.top},{1,1});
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
        // Use the same shared highlights as the original diagrams.
        if(drawnAppearance_==Appearance::SteamDeck){
            constexpr auto dpad=(1u<<Up)|(1u<<Down)|(1u<<Left)|(1u<<Right);
            return (pressed&dpad)?((pressed&~dpad)|(1u<<Up)):pressed;
        }
        if(pressed&(1u<<LT))pressed|=1u<<LB;
        if(pressed&(1u<<RT))pressed|=1u<<RB;
        return pressed&~((1u<<LT)|(1u<<RT));
    }
    void drawButtons(std::uint16_t pressed,bool guide){
        Gdiplus::Bitmap bitmap(digital_.width,digital_.height,digital_.width*4,PixelFormat32bppPARGB,reinterpret_cast<BYTE*>(digital_.pixels));
        Gdiplus::Graphics g(&bitmap);g.Clear(Gdiplus::Color(0,0,0,0));scale(g,digital_);
        for(int i=0;i<Count;++i)if(i!=LS&&i!=RS&&(pressed&(1u<<i)))sprite(g,i);
        if(guide)sprite(g,artwork::guide);
        g.DrawImage(atlas_.get(),Gdiplus::Rect(0,0,art_.width,art_.height),0,0,art_.width,art_.height,Gdiplus::UnitPixel);
        for(int i=0;i<4;++i)if(oemSlots_&(1u<<i))sprite(g,artwork::rear+i);
        for(int i=0;i<4;++i)if(art_.extra[i]>=0&&(oemSlots_&(1u<<(4+i))))sprite(g,art_.extra[i]);
    }
    void closeSurface() noexcept {
        closeInput();if(window_){DestroyWindow(window_);window_=nullptr;}
        digital_.reset();frame_.reset();atlas_.reset();stream_.reset();
    }
    void request(HWND owner) noexcept {if(!posted_)posted_=PostMessageW(owner,kPaintMessage,0,0)!=FALSE;}
public:
    bool enabled() const noexcept{return enabled_;}
    bool hasPointerContact() const noexcept{return drag_.contact();}
    bool ownsInputWindow(HWND root) const noexcept{return inputWindow_&&root==inputWindow_;}
    void setEnabled(bool value) noexcept {if(enabled_!=value){enabled_=value;revoke();}}
    void configure(HWND owner,bool enabled,huddrag::Position position,Commit commit,PowerCurrent current,
        std::uint64_t rejectedRevision=0,int scalePercent=kDefaultScale,Appearance appearance=Appearance::Follow){
        if(rejectedRevision){
            if(!enabled_||drag_.source().revision!=rejectedRevision||position.revision>=rejectedRevision)return;
            cancelContact();drag_=huddrag::Gesture{};drag_.adopt(position);
            if(window_){if(moveWindows())syncInput(owner);else closeInput();}
            return;
        }
        commit_=commit;current_=current;
        if(!enabled){setEnabled(false);return;}
        const bool wasEnabled=enabled_;setEnabled(true);
        const bool resized=scalePercent_!=scalePercent;
        const bool moved=!wasEnabled||position.locked!=drag_.position.locked||drag_.changedBy(position);
        if(resized||moved)cancelContact();
        if(moved){
            if(!wasEnabled||position.revision>=drag_.source().revision)drag_=huddrag::Gesture{};
            else {const bool locked=position.locked;position=drag_.position;position.locked=locked;}
            drag_.adopt(position);
            if(window_){if(moveWindows())syncInput(owner);else closeInput();}
        }
        const bool appearanceChanged=appearance_!=appearance;
        appearance_=appearance;
        if(resized){
            scalePercent_=scalePercent;
            displayChanged(owner); // Queue one resize even when the controller is idle.
        }
        if(appearanceChanged&&power_[0])request(owner);
    }
    void revoke() noexcept {
        latest_={};shown_={};power_={};oemSlots_=0;geometry_=true;paintFailed_=false;closeSurface();
    }
    // An admitted scope (not a connected controller) owns the visual surface.
    // The first frame can be neutral; real input updates the same HWND later.
    bool needsFrame(const PowerScope& scope) const noexcept {return enabled_&&power_!=scope;}
    void displayChanged(HWND owner) noexcept {
        if(enabled_){geometry_=true;paintFailed_=false;if(power_[0])request(owner);}
    }
    void offer(HWND owner,const Frame& frame,const PowerScope& scope) noexcept {
        if(!enabled_)return;
        latest_=frame;power_=scope;
        if(!paintFailed_&&(scope[0] ? geometry_||!(frame==shown_)||(drag_.contact()&&dragPower_!=scope)
                                   : window_!=nullptr))request(owner);
    }
    template<class OemSlots>
    void present(HWND owner,OemSlots&& slots,Appearance automatic=Appearance::Xbox){
        posted_=false;
        if(!enabled_||!power_[0]||!current_||!current_(power_)){revoke();return;}
        if(drag_.contact()&&dragPower_!=power_)cancelContact();
        const auto appearance=appearance_==Appearance::Follow?automatic:appearance_;
        const bool switched=appearance!=drawnAppearance_;
        if(switched){
            cancelContact();
            drawnAppearance_=appearance;art_=artworkFor(appearance);
            atlas_.reset();stream_.reset();geometry_=true;paintFailed_=false;
        }
        if(!geometry_&&latest_==shown_)return;
        const auto frame=latest_;
        if(geometry_&&!layout(owner)){paintFailed_=true;closeSurface();return;}
        const auto oldSlots=oemSlots_;
        if(switched||frame.oem!=shown_.oem){
            oemSlots_=frame.oem?slots(frame.oem,drawnAppearance_):0;
            for(int i=0;i<4;++i)if(art_.extra[i]<0)oemSlots_&=std::uint8_t(~(1u<<(4+i)));
        }
        constexpr std::uint16_t stickButtons=(1u<<LS)|(1u<<RS);
        const auto pressed=artworkButtons(frame.pressed),changed=std::uint16_t(pressed^artworkButtons(shown_.pressed));
        const bool redrawBase=geometry_||(changed&~stickButtons)||frame.guide!=shown_.guide||oemSlots_!=oldSlots;
        if(!redrawBase&&!changed&&frame.sticks==shown_.sticks){shown_=frame;return;}
        if(redrawBase)drawButtons(pressed,frame.guide);
        std::memcpy(frame_.pixels,digital_.pixels,size_t(frame_.width)*frame_.height*sizeof(DWORD));
        {
            Gdiplus::Bitmap bitmap(frame_.width,frame_.height,frame_.width*4,PixelFormat32bppPARGB,reinterpret_cast<BYTE*>(frame_.pixels));
            Gdiplus::Graphics g(&bitmap);scale(g,frame_);
            for(int i=0;i<2;++i){
                const int tile=(frame.pressed&(1u<<(LS+i)))?LS+i:artwork::neutralStick+i;
                sprite(g,tile,float(frame.sticks[i*2]*art_.travelX/9),float(frame.sticks[i*2+1]*art_.travelY/9));
            }
        }
        if(!current_(power_)){revoke();return;}
        POINT source{};SIZE size{frame_.width,frame_.height};BLENDFUNCTION blend{AC_SRC_OVER,0,255,AC_SRC_ALPHA};
        if(!UpdateLayeredWindow(window_,nullptr,&destination_,&size,frame_.dc,&source,0,&blend,ULW_ALPHA)){
            paintFailed_=true;closeSurface();return;
        }
        if(!IsWindowVisible(window_))ShowWindow(window_,SW_SHOWNOACTIVATE);
        if(geometry_)syncInput(owner);
        shown_=frame;geometry_=false;
    }
};
}
