#pragma once
#include <windows.h>

namespace ymcc::screenpads {
struct OutlineBitmap {
    HDC dc=nullptr;HBITMAP bitmap=nullptr;HGDIOBJ previous=nullptr;
    DWORD* pixels=nullptr;int width=0,height=0;
    OutlineBitmap()=default;OutlineBitmap(const OutlineBitmap&)=delete;OutlineBitmap& operator=(const OutlineBitmap&)=delete;
    void reset() noexcept {
        if(dc&&previous)SelectObject(dc,previous);
        if(bitmap)DeleteObject(bitmap);if(dc)DeleteDC(dc);
        dc=nullptr;bitmap=nullptr;previous=nullptr;pixels=nullptr;width=height=0;
    }
    ~OutlineBitmap(){reset();}
};
// Shared bitmap allocation for passive, premultiplied layered surfaces.
inline DWORD allocateOutlineBitmap(OutlineBitmap& image,int width,int height) noexcept {
    image.reset();image.dc=CreateCompatibleDC(nullptr);
    BITMAPINFO info{};info.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);info.bmiHeader.biWidth=width;
    info.bmiHeader.biHeight=-height;info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;info.bmiHeader.biCompression=BI_RGB;
    void* bits=nullptr;
    if(image.dc)image.bitmap=CreateDIBSection(image.dc,&info,DIB_RGB_COLORS,&bits,nullptr,0);
    if(!image.dc||!image.bitmap||!bits){
        const DWORD error=GetLastError();image.reset();return error?error:ERROR_NOT_ENOUGH_MEMORY;
    }
    const auto previous=SelectObject(image.dc,image.bitmap);
    if(!previous||previous==HGDI_ERROR){
        const DWORD error=GetLastError();image.reset();return error?error:ERROR_INVALID_HANDLE;
    }
    image.previous=previous;image.pixels=static_cast<DWORD*>(bits);image.width=width;image.height=height;
    return ERROR_SUCCESS;
}
}
