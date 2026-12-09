#pragma once
#include "monitor_hud_composition.h"
#include <d3d11.h>
#pragma comment(lib,"d3d11.lib")

namespace ymcc::monitorgamepad {
// Own one native composition target per displayed HWND. The caller keeps the
// premultiplied CPU bitmap and submits only when its rendered pixels change.
class CompositionBitmap {
    Microsoft::WRL::ComPtr<ID3D11Device> d3d_;
    Microsoft::WRL::ComPtr<ID3D11DeviceContext> context_;
    Microsoft::WRL::ComPtr<IDCompositionDevice> device_;
    Microsoft::WRL::ComPtr<IDCompositionTarget> target_;
    Microsoft::WRL::ComPtr<IDCompositionVisual> visual_;
    Microsoft::WRL::ComPtr<IDCompositionSurface> surface_;
    UINT width_=0,height_=0;
public:
    bool attach(HWND window) noexcept {
        Microsoft::WRL::ComPtr<IDXGIDevice> dxgi;
        return SUCCEEDED(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT|D3D11_CREATE_DEVICE_SINGLETHREADED,nullptr,0,D3D11_SDK_VERSION,&d3d_,nullptr,&context_))&&
            SUCCEEDED(d3d_.As(&dxgi))&&SUCCEEDED(DCompositionCreateDevice(dxgi.Get(),IID_PPV_ARGS(&device_)))&&
            SUCCEEDED(hudcomposition::attachRoot(device_.Get(),window,target_,visual_));
    }
    bool submit(const DWORD* pixels,UINT width,UINT height) noexcept {
        if(!device_||!visual_||!pixels||!width||!height)return false;
        const bool resized=!surface_||width!=width_||height!=height_;
        auto candidate=surface_;
        if(resized&&FAILED(device_->CreateSurface(width,height,DXGI_FORMAT_B8G8R8A8_UNORM,
            DXGI_ALPHA_MODE_PREMULTIPLIED,&candidate)))return false;
        POINT offset{};
        Microsoft::WRL::ComPtr<IDXGISurface> draw;
        if(FAILED(candidate->BeginDraw(nullptr,IID_PPV_ARGS(&draw),&offset)))return false;
        Microsoft::WRL::ComPtr<ID3D11Texture2D> texture;
        bool copied=false;
        if(offset.x>=0&&offset.y>=0&&SUCCEEDED(draw.As(&texture))){
            D3D11_TEXTURE2D_DESC desc{};texture->GetDesc(&desc);
            const auto x=static_cast<UINT>(offset.x),y=static_cast<UINT>(offset.y);
            // BeginDraw can lease a subrectangle of a larger atlas.
            if(x<=desc.Width&&y<=desc.Height&&width<=desc.Width-x&&height<=desc.Height-y){
                const D3D11_BOX bounds{x,y,0,x+width,y+height,1};
                context_->UpdateSubresource(texture.Get(),0,&bounds,pixels,width*4u,0);
                copied=true;
            }
        }
        texture.Reset();draw.Reset();
        if(FAILED(candidate->EndDraw())||!copied||FAILED(d3d_->GetDeviceRemovedReason()))return false;
        if(resized){
            if(FAILED(visual_->SetContent(candidate.Get())))return false;
            surface_=candidate;width_=width;height_=height;
        }
        return SUCCEEDED(device_->Commit());
    }
    void reset() noexcept {
        if(target_){target_->SetRoot(nullptr);device_->Commit();}
        surface_.Reset();visual_.Reset();target_.Reset();device_.Reset();context_.Reset();d3d_.Reset();width_=height_=0;
    }
};
}
