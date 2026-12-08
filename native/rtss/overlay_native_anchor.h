#pragma once
#include "../sleep_power_remote_transport.h"
#include <cwchar>

namespace ymcc::rtss {
inline constexpr wchar_t kNativeAnchorLeaf[]=L"YMCCOverlayBridge.native";
inline constexpr std::size_t kNativeAnchorMaxChars=1024;
// Fixed sibling of the installed plugin, provisioned only by its installer.
// Never accept a file path, identity or trust decision from the incoming wire.
inline bool validOverlayNativeAnchorPath(const std::wstring& path) noexcept {
    return path.size()>3&&path.size()<kNativeAnchorMaxChars&&
        ((path[0]>=L'A'&&path[0]<=L'Z')||(path[0]>=L'a'&&path[0]<=L'z'))&&
        path[1]==L':'&&path[2]==L'\\'&&path.find(L'\0')==std::wstring::npos&&
        path.find_first_of(L"\r\n") == std::wstring::npos;
}
inline bool readOverlayNativeAnchor(const wchar_t* file,std::wstring& path) noexcept {
    using sleeppower::remote::KernelHandle;
    path.clear();
    KernelHandle h(CreateFileW(file,GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    BY_HANDLE_FILE_INFORMATION info{};LARGE_INTEGER bytes{};
    if(!h||!GetFileInformationByHandle(h.get(),&info)||
       (info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))||
       !GetFileSizeEx(h.get(),&bytes)||bytes.QuadPart<=0||bytes.QuadPart%sizeof(wchar_t)||
       bytes.QuadPart>=static_cast<LONGLONG>(kNativeAnchorMaxChars*sizeof(wchar_t)))return false;
    wchar_t value[kNativeAnchorMaxChars]{};DWORD read=0;
    if(!ReadFile(h.get(),value,static_cast<DWORD>(bytes.QuadPart),&read,nullptr)||read!=bytes.QuadPart)return false;
    try{std::wstring s(value,read/sizeof(wchar_t));if(!validOverlayNativeAnchorPath(s))return false;path=std::move(s);return true;}
    catch(...){return false;}
}
inline bool overlaySameUser(HANDLE peer) noexcept {
    using sleeppower::remote::KernelHandle;
    const auto user=[](HANDLE process,std::vector<unsigned char>& data){
        HANDLE token=nullptr;if(!OpenProcessToken(process,TOKEN_QUERY,&token))return false;
        KernelHandle hold(token);DWORD bytes=0;GetTokenInformation(token,TokenUser,nullptr,0,&bytes);
        if(!bytes||bytes>65536)return false;data.resize(bytes);
        return GetTokenInformation(token,TokenUser,data.data(),bytes,&bytes)!=FALSE;
    };
    try{std::vector<unsigned char> a,b;return user(GetCurrentProcess(),a)&&user(peer,b)&&
        EqualSid(reinterpret_cast<TOKEN_USER*>(a.data())->User.Sid,reinterpret_cast<TOKEN_USER*>(b.data())->User.Sid);}
    catch(...){return false;}
}
inline bool overlayNativeImageMatches(HANDLE process,const std::wstring& trustedPath) noexcept {
    using sleeppower::remote::KernelHandle;
    if(!validOverlayNativeAnchorPath(trustedPath)||!overlaySameUser(process))return false;
    wchar_t image[kNativeAnchorMaxChars]{};DWORD n=static_cast<DWORD>(std::size(image));
    if(!QueryFullProcessImageNameW(process,0,image,&n)||!n||n>=std::size(image))return false;
    const auto open=[](const wchar_t* path){return CreateFileW(path,FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,0,nullptr);};
    KernelHandle trusted(open(trustedPath.c_str())),actual(open(image));
    BY_HANDLE_FILE_INFORMATION t{},a{};
    if(!trusted||!actual||!GetFileInformationByHandle(trusted.get(),&t)||!GetFileInformationByHandle(actual.get(),&a)||
       (t.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)||t.dwVolumeSerialNumber!=a.dwVolumeSerialNumber||
       t.nFileIndexHigh!=a.nFileIndexHigh||t.nFileIndexLow!=a.nFileIndexLow||(!t.nFileIndexHigh&&!t.nFileIndexLow))return false;
    wchar_t expected[kNativeAnchorMaxChars]{},observed[kNativeAnchorMaxChars]{};
    const DWORD ne=GetFinalPathNameByHandleW(trusted.get(),expected,static_cast<DWORD>(std::size(expected)),FILE_NAME_NORMALIZED);
    const DWORD no=GetFinalPathNameByHandleW(actual.get(),observed,static_cast<DWORD>(std::size(observed)),FILE_NAME_NORMALIZED);
    return ne&&ne<std::size(expected)&&no==ne&&CompareStringOrdinal(expected,ne,observed,no,TRUE)==CSTR_EQUAL;
}
}
