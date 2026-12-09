#pragma once
#include <windows.h>
#include <dcomp.h>
#include <wrl.h>
#pragma comment(lib,"dcomp.lib")

namespace ymcc::hudcomposition {
inline HRESULT attachRoot(IDCompositionDevice* device,HWND window,
    Microsoft::WRL::ComPtr<IDCompositionTarget>& target,Microsoft::WRL::ComPtr<IDCompositionVisual>& visual) noexcept {
    HRESULT result=device->CreateTargetForHwnd(window,TRUE,&target);
    if(SUCCEEDED(result))result=device->CreateVisual(&visual);
    return SUCCEEDED(result)?target->SetRoot(visual.Get()):result;
}
}
