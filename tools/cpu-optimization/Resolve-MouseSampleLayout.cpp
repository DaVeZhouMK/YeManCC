#define NOMINMAX
#include <windows.h>
#include <dbghelp.h>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <string_view>
#include <vector>
#include "desktop_mouse_diagnostics.h"

namespace {
using ymcc::desktopMouse::RouteFact;
constexpr DWORD queued = static_cast<DWORD>(RouteFact::ProducerQueuedFrames);
constexpr DWORD count = static_cast<DWORD>(RouteFact::Count);
static_assert(static_cast<DWORD>(RouteFact::ProducerQueuedPointerFrames)==queued+1);
static_assert(sizeof(std::atomic<std::uint32_t>)==4);
static_assert(sizeof(std::atomic<bool>)==1);

void require(bool ok,const char* reason) {
    if(!ok)throw std::runtime_error(reason);
}
struct Globals {
    DWORD64 rva;
    ULONG size,type;
};
Globals symbol(HANDLE process,DWORD64 base,const char* name) {
    alignas(SYMBOL_INFO) char storage[sizeof(SYMBOL_INFO)+1024]{};
    auto* info=reinterpret_cast<SYMBOL_INFO*>(storage);
    info->SizeOfStruct=sizeof(*info);info->MaxNameLen=1024;
    require(SymFromName(process,name,info)&&info->ModBase==base&&info->Address>=base,"Missing exact mouse diagnostic symbol");
    return {info->Address-base,info->Size,info->TypeIndex};
}
DWORD memberOffset(HANDLE process,DWORD64 base,ULONG type) {
    DWORD children=0;
    require(SymGetTypeInfo(process,base,type,TI_GET_CHILDRENCOUNT,&children)&&children&&children<=1024,"Invalid diagnostic symbol type");
    std::vector<ULONG> storage(2ull+children);
    auto* list=reinterpret_cast<TI_FINDCHILDREN_PARAMS*>(storage.data());
    list->Count=children;
    require(SymGetTypeInfo(process,base,type,TI_FINDCHILDREN,list),"Cannot enumerate diagnostic fields");
    for(DWORD i=0;i<children;++i){
        const auto id=list->ChildId[i];
        WCHAR* name=nullptr;
        if(!SymGetTypeInfo(process,base,id,TI_GET_SYMNAME,&name)||!name)continue;
        const bool found=std::wstring_view(name)==L"counts_";
        LocalFree(name);
        if(!found)continue;
        DWORD offset=0,memberType=0;
        ULONG64 bytes=0;
        require(SymGetTypeInfo(process,base,id,TI_GET_OFFSET,&offset)&&
            SymGetTypeInfo(process,base,id,TI_GET_TYPEID,&memberType)&&
            SymGetTypeInfo(process,base,memberType,TI_GET_LENGTH,&bytes)&&bytes==count*4,
            "Diagnostic counter array differs from source");
        return offset;
    }
    throw std::runtime_error("Missing producer counter member");
}
}

int wmain(int argc,wchar_t** argv) try {
    require(argc==2,"Expected one local sealed image with its adjacent PDB");
    const auto image=std::filesystem::absolute(argv[1]);
    auto pdb=image;pdb.replace_extension(L".pdb");
    require(std::filesystem::is_regular_file(pdb),"Adjacent PDB missing");
    const auto process=GetCurrentProcess();
    SymSetOptions(SYMOPT_EXACT_SYMBOLS|SYMOPT_NO_PROMPTS|SYMOPT_FAIL_CRITICAL_ERRORS|SYMOPT_UNDNAME|SYMOPT_IGNORE_NT_SYMPATH);
    require(SymInitializeW(process,image.parent_path().c_str(),FALSE),"Cannot initialize local symbol reader");
    struct Cleanup { HANDLE process; ~Cleanup(){SymCleanup(process);} } cleanup{process};
    const auto base=SymLoadModuleExW(process,nullptr,image.c_str(),L"ymcc",0x180000000,0,nullptr,0);
    require(base!=0,"Cannot open sealed image symbols");
    const auto facts=symbol(process,base,"ymcc!g_desktopMouseRouteFacts");
    const auto detail=symbol(process,base,"ymcc!g_domainLogEnabled");
    IMAGEHLP_MODULEW64 module{};module.SizeOfStruct=sizeof(module);
    require(SymGetModuleInfoW64(process,base,&module)&&module.SymType==SymPdb&&!module.PdbUnmatched&&
        std::filesystem::equivalent(module.LoadedPdbName,pdb),"Symbols did not load from the exact adjacent PDB");
    const auto offset=memberOffset(process,base,facts.type);
    require(facts.size==sizeof(ymcc::desktopMouse::RouteFacts)&&detail.size==2&&
        offset<=facts.size&&count*4<=facts.size-offset&&facts.rva+facts.size<=module.ImageSize&&
        detail.rva+detail.size<=module.ImageSize,"Diagnostic ranges exceed the sealed layout");
    const auto counters=facts.rva+offset+queued*4;
    require(counters%4==0,"Unaligned producer counter layout");
    std::cout<<"{\"detailRva\":"<<detail.rva+1<<",\"countersRva\":"<<counters<<"}\n";
    return 0;
} catch(const std::exception& error) {
    std::cerr<<error.what()<<'\n';
    return 1;
}
