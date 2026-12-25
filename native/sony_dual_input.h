#pragma once
#include <atomic>
#include "sony_dual_surface.h"

namespace ymcc::sonydual {
enum class Link { none, usb, bluetooth };
// Only a coarse stage, no path, address or report. Drained by the worker.
enum class Probe : unsigned { none, parent, product, transport, hub, length, physical, report, attributes, caps, instance, open };
inline std::atomic<unsigned> pendingProbe{};
inline void noteProbe(Probe stage,unsigned pid,unsigned bytes) {
    pendingProbe.store((static_cast<unsigned>(stage)<<28)|((bytes&0xfffu)<<16)|pid,std::memory_order_release);
}
inline bool ds4(unsigned pid) { return pid==0x05c4 || pid==0x09cc; }
inline bool supported(unsigned vid,unsigned pid,unsigned page,unsigned usage) {
    return vid==0x054c && (ds4(pid) || pid==0x0ce6 || pid==0x0df2) && page==1 && usage==5;
}

// Diagnostic hint only, never a source or a visibility target.
inline unsigned pathHint(std::wstring_view path) {
    constexpr std::wstring_view usb=LR"(\\?\HID#VID_054C&PID_)";
    constexpr std::wstring_view bt=LR"(\\?\HID#{00001124-0000-1000-8000-00805F9B34FB}_VID&0002054C_PID&)";
    for(const auto prefix:{usb,bt}) {
        if(path.size()<prefix.size()+5 || _wcsnicmp(path.data(),prefix.data(),prefix.size()))continue;
        const auto tail=path.substr(prefix.size());
        if(tail[4]!=L'#' && tail[4]!=L'&')return 0;
        if(!_wcsnicmp(tail.data(),L"05C4",4))return 0x05c4;
        if(!_wcsnicmp(tail.data(),L"09CC",4))return 0x09cc;
        if(!_wcsnicmp(tail.data(),L"0CE6",4))return 0x0ce6;
        if(!_wcsnicmp(tail.data(),L"0DF2",4))return 0x0df2;
    }
    return 0;
}
inline void failedProbe(Probe reason,const std::wstring& path) {
    if(const auto pid=pathHint(path))noteProbe(reason,pid,0);
}

// PnP proof only on identity resolution, never in the report decoder.
// The emulated USB persona has matching attributes but no physical root hub.
template<class Parent>
Link physical(unsigned pid,unsigned length,Parent parent,Probe* stage=nullptr) {
    const auto reject=[&](Probe reason) {if(stage)*stage=reason;return Link::none;};
    if(stage)*stage=Probe::physical;
    char family[32]{};
    sprintf_s(family,"VID_054C&PID_%04X",pid);
    bool bt=false,device=false,hub=false,radio=false;
    for(int depth=0;depth<16;++depth) {
        const std::string id=parent();
        if(id.empty())return reject(Probe::parent);
        if(hub) {
            if(!id.starts_with("PCI\\"))return reject(Probe::hub);
            if(bt && radio && (length==78 || length==10 || (ds4(pid)&&length==547)))return Link::bluetooth;
            if(!bt && device && length==64)return Link::usb;
            return reject((bt?radio:device)?Probe::length:Probe::transport);
        }
        if(!depth && id.starts_with("BTHENUM\\")) {
            char product[32]{};
            sprintf_s(product,"_VID&0002054C_PID&%04X",pid);
            if(id.find(product)==std::string::npos)return reject(Probe::product);
            bt=true;
            continue;
        }
        if(bt && !radio && (id.starts_with("BTHENUM\\") || id.starts_with("BTH\\")))continue;
        if(!id.starts_with("USB\\"))return reject(Probe::transport);
        if(id.starts_with("USB\\ROOT_HUB"))hub=true;
        else if(bt)radio |= id.starts_with("USB\\VID_");
        else if(!device) {
            const auto prefix=std::string("USB\\")+family;
            if(id.starts_with(prefix+"\\"))device=true;
            else if(!id.starts_with(prefix+"&MI_"))return reject(Probe::product);
        }
    }
    return reject(Probe::parent);
}
inline Link resolve(DEVINST node,unsigned pid,unsigned length,Probe* stage=nullptr) {
    return physical(pid,length,[&]() -> std::string {
        DEVINST next{};
        wchar_t id[MAX_DEVICE_ID_LEN]{};
        if(CM_Get_Parent(&next,node,0)!=CR_SUCCESS ||
           CM_Get_Device_IDW(next,id,MAX_DEVICE_ID_LEN,0)!=CR_SUCCESS)return {};
        node=next;
        return hidHideUpper(W2U(id));
    },stage);
}
inline unsigned reportCrc(const BYTE* data,BYTE seed) {
    unsigned crc=~0u;
    for(int i=-1;i<74;++i) {
        crc^=i<0 ? seed : data[i];
        for(int bit=0;bit<8;++bit)crc=(crc>>1)^((crc&1)?0xedb88320u:0u);
    }
    return ~crc;
}
inline unsigned inputCrc(const BYTE* data) { return reportCrc(data,0xa1); }
inline SHORT axis(int v) {
    return static_cast<SHORT>(v<128 ? (v-127)*32768/127 : (v-128)*32767/127);
}
inline bool decode(unsigned pid,Link link,const BYTE* r,unsigned n,XINPUT_GAMEPAD& pad,Surface* surface=nullptr) {
    if(surface)*surface={};
    if(!supported(0x054c,pid,1,5) || !r || !n)return false;
    const bool old=ds4(pid);
    const bool simple=link==Link::bluetooth && r[0]==1;
    unsigned offset=1;
    if(link==Link::usb) {
        if(n!=64 || r[0]!=1)return false;
    } else if(link==Link::bluetooth) {
        // Windows Raw Input may pad short reports to the collection maximum.
        if(n!=78 && !(simple && n==10) && !(old && n==547))return false;
        if(!simple) {
            if(r[0]!=(old?0x11:0x31))return false;
            unsigned crc{};
            memcpy(&crc,r+74,4);
            if(crc!=inputCrc(r))return false;
            offset=old?3:2;
        }
    } else return false;
    const auto* a=r+offset;
    const auto* b=a+((old||simple)?4:7);
    const auto* trigger=a+((old||simple)?7:4);
    constexpr WORD hat[]={1,9,8,10,2,6,4,5,0};
    const unsigned h=b[0]&15;
    if(h>8)return false;
    XINPUT_GAMEPAD result{};
    result.wButtons=hat[h] | ((b[0]&0x10)?XINPUT_GAMEPAD_X:0) |
        ((b[0]&0x20)?XINPUT_GAMEPAD_A:0) | ((b[0]&0x40)?XINPUT_GAMEPAD_B:0) |
        ((b[0]&0x80)?XINPUT_GAMEPAD_Y:0) | ((b[1]&3)<<8) |
        ((b[1]&0x10)?XINPUT_GAMEPAD_BACK:0) | ((b[1]&0x20)?XINPUT_GAMEPAD_START:0) |
        (b[1]&0xc0) | ((b[2]&1)?0x400:0);
    result.bLeftTrigger=trigger[0]; result.bRightTrigger=trigger[1];
    result.sThumbLX=axis(a[0]); result.sThumbLY=axis(255-a[1]);
    result.sThumbRX=axis(a[2]); result.sThumbRY=axis(255-a[3]);
    if(surface) {
        // DS4 has the same digital L2/R2 flags. They can veto a false
        // release, never supply a DualSense pressure or accessory payload.
        const auto pressed=static_cast<BYTE>(b[1]&0x0c);
        // The touchpad switch is present even without touch coordinates.
        // Only bit 1 is a click; DS4 uses the upper bits for its counter.
        if(old || simple)surface->click=(b[2]&2)!=0;
        if(old)surface->triggers.pressed=pressed;
        else {
            if(!simple)*surface=decodeSurface(pid,a);
            surface->triggers={trigger[0],trigger[1],pressed,true};
        }
    }
    pad=result;
    return true;
}
}
