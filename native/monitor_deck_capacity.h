#pragma once
#include <dxgi1_2.h>
#include <wrl/client.h>
#include "monitor_gpu_selection.h"

namespace ymcc::deckcapacity {
inline bool integrated(const monitorgpu::Device& device){
    return monitorgpu::prefersD3DUsage(device)&&
        MonitorFoldedText(monitorTextFieldView(device.key.name.data(),device.key.name.size())).startsWith("igpu [#0]");
}
inline bool apply(monitormemory::Memory& memory,double capacity){
    if(!monitormemory::amount(capacity)||capacity<=0||!monitormemory::amount(memory.used)||memory.used>capacity)return false;
    memory=monitormemory::normalize({memory.used,-1,capacity,-1});
    return true;
}
template<class Capacity> inline void select(const monitorgpu::Device& gpu,double& load,
        monitormemory::Memory& memory,const char*& source,Capacity capacity){
    if(!integrated(gpu))return;
    if(monitormemory::percent(gpu.d3dLoad))load=gpu.d3dLoad;
    if(monitormemory::amount(gpu.memoryUsageMb)){
        memory=monitormemory::normalize({gpu.memoryUsageMb,-1,gpu.memory.total,gpu.memory.load});
        if(memory.used<0)memory={gpu.memoryUsageMb,-1,-1,-1};
        source="hwinfo";
        if(memory.total<=0&&memory.load<0&&apply(memory,capacity()))source="hwinfo-deck-usage";
    }else if(std::string_view(source)=="hwinfo-d3d-dedicated"&&apply(memory,capacity())){
        source="hwinfo-d3d-deck";
    }
}
// Only the built-in Deck APU, with no second hardware adapter. Never count
// dynamically borrowed system memory as dedicated capacity.
inline double readOnce(){
    struct Module { HMODULE dll=LoadLibraryExW(L"dxgi.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
        ~Module(){if(dll)FreeLibrary(dll);} } module;
    if(!module.dll)return -1;
    const auto create=reinterpret_cast<decltype(&CreateDXGIFactory1)>(GetProcAddress(module.dll,"CreateDXGIFactory1"));
    Microsoft::WRL::ComPtr<IDXGIFactory1> factory;
    if(!create||FAILED(create(IID_PPV_ARGS(&factory))))return -1;
    double mb=-1;
    for(UINT i=0;i<16;++i){
        Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
        const HRESULT hr=factory->EnumAdapters1(i,&adapter);
        if(hr==DXGI_ERROR_NOT_FOUND)return factory->IsCurrent()?mb:-1;
        DXGI_ADAPTER_DESC1 desc{};
        if(FAILED(hr)||!adapter||FAILED(adapter->GetDesc1(&desc)))return -1;
        if(desc.Flags&DXGI_ADAPTER_FLAG_SOFTWARE)continue;
        if(mb>=0||desc.VendorId!=0x1002||!desc.DedicatedVideoMemory)return -1;
        mb=static_cast<double>(desc.DedicatedVideoMemory)/1048576.0;
    }
    return -1;
}
}
