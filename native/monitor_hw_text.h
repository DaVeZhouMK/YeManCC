#pragma once
#include <windows.h>
#include <string_view>
#include "monitor_text_fold.h"

namespace ymcc::monitorhwtext {
// Keep SM2 identity bytes unchanged. Decode only at the presentation edge.
inline int decode(std::string_view raw, wchar_t (&wide)[128], UINT ansiPage) {
    if(raw.empty()||raw.size()>128)return 0;
    const int bytes=static_cast<int>(raw.size());
    int count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,raw.data(),bytes,wide,128);
    if(!count&&(ansiPage==950||ansiPage==936||ansiPage==932||ansiPage==949))
        count=MultiByteToWideChar(ansiPage,MB_ERR_INVALID_CHARS,raw.data(),bytes,wide,128);
    return count;
}

inline std::string_view display(std::string_view raw,char (&utf8)[512],UINT ansiPage=CP_ACP) {
    bool ascii=true;
    for(unsigned char c:raw){if(c<32||c==127)return {};if(c>127)ascii=false;}
    if(ascii)return raw;
    wchar_t wide[128];
    const int count=decode(raw,wide,ansiPage==CP_ACP?GetACP():ansiPage);
    if(!count)return {};
    for(int i=0;i<count;++i)if(wide[i]<32||(wide[i]>=127&&wide[i]<=159)||wide[i]==0xfffd)return {};
    const int bytes=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,wide,count,utf8,sizeof(utf8),nullptr,nullptr);
    return bytes?std::string_view(utf8,bytes):std::string_view{};
}

inline std::string_view temperatureLabel(std::string_view raw,UINT ansiPage=CP_ACP) {
    raw=monitorTrimUnit(raw);
    bool nonAscii=false;
    for(unsigned char c:raw)if(c>=128){nonAscii=true;break;}
    if(!nonAscii)return raw;
    using namespace std::literals;
    // Restrict cross-code-page recovery to exact known original labels. A
    // producer can leave legacy Big5/GBK bytes even when the host ACP differs;
    // do not guess a code page for arbitrary names or process captions.
    if(raw=="CPU \xab\xca\xb8\xcb"sv||raw=="CPU \xab\xca\xb8\xcb\xb7\xc5\xab\xd7"sv||
       raw=="CPU \xb7\xe2\xd7\xb0"sv||raw=="CPU \xb7\xe2\xd7\xb0\xce\xc2\xb6\xc8"sv||
       raw=="CPU \xb7\xe2\xd1\x62"sv||raw=="CPU \xb7\xe2\xd1\x62\x9c\xd8\xb6\xc8"sv)
        return "CPU Package";
    if(raw=="GPU \xb7\xc5\xab\xd7"sv||raw=="GPU \xce\xc2\xb6\xc8"sv||raw=="GPU \x9c\xd8\xb6\xc8"sv)
        return "GPU Temperature";
    if(raw=="GPU \xae\xd6\xa4\xdf\xb7\xc5\xab\xd7"sv||raw=="GPU \xba\xcb\xd0\xc4\xce\xc2\xb6\xc8"sv||
       raw=="GPU \xba\xcb\xd0\xc4\x9c\xd8\xb6\xc8"sv)return "GPU Core Temperature";
    char utf8[512];
    const auto label=display(raw,utf8,ansiPage);
    // Exact original labels only; never reinterpret hotspot, core, or VRAM
    // temperature as package/edge temperature.
    if(label=="CPU \xe5\xb0\x81\xe8\xa3\x9d"sv||label=="CPU \xe5\xb0\x81\xe8\xa3\x85"sv||
       label=="CPU \xe5\xb0\x81\xe8\xa3\x9d\xe6\xba\xab\xe5\xba\xa6"sv||label=="CPU \xe5\xb0\x81\xe8\xa3\x85\xe6\xb8\xa9\xe5\xba\xa6"sv)
        return "CPU Package";
    if(label=="GPU \xe6\xba\xab\xe5\xba\xa6"sv||label=="GPU \xe6\xb8\xa9\xe5\xba\xa6"sv)return "GPU Temperature";
    if(label=="GPU \xe6\xa0\xb8\xe5\xbf\x83\xe6\xba\xab\xe5\xba\xa6"sv||
       label=="GPU \xe6\xa0\xb8\xe5\xbf\x83\xe6\xb8\xa9\xe5\xba\xa6"sv)return "GPU Core Temperature";
    return raw;
}
}
