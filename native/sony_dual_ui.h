#pragma once
namespace ymcc::sonydual {
struct Frame {
    XINPUT_GAMEPAD pad{};
    Surface surface{};
    sleeppower::SharedPowerV1 publication{};
    uint64_t tick{},power{},generation{},revision{};
    HANDLE device{};
    unsigned pid{};
    Link link{};
    bool direct{},readOnlyModified{}; // keep only a veto when the accessory payload is withheld
    uint64_t readOnly{},priorityEpoch{},intent{}; // DSX pre-hidden; no raw handle, no write authority
};
inline std::mutex gate;
inline Frame last;
inline uint64_t rawSequence{}; // gate; any accepted WM_INPUT supersedes the fallback
inline HidHidePhysicalIdentity identity;
inline bool same(const HidHidePhysicalIdentity& a,const HidHidePhysicalIdentity& b) {
    return a.resolved && b.resolved && a.dualLink!=Link::none && a.dualLink==b.dualLink &&
        supported(a.vendorId,a.productId,a.usagePage,a.usage) &&
        a.vendorId==b.vendorId && a.productId==b.productId && b.usagePage==1 && b.usage==5 &&
        !a.sourcePath.empty() && a.sourcePath==b.sourcePath &&
        !a.deviceInstanceId.empty() && a.deviceInstanceId==b.deviceInstanceId &&
        !a.baseContainerDeviceInstanceId.empty() && a.baseContainerDeviceInstanceId==b.baseContainerDeviceInstanceId;
}
inline std::atomic<bool> available{};
inline bool readOnlyCurrent(uint64_t ticket,uint64_t policy,uint64_t intent) {
    return ticket && prehidden::currentOffer() && policy==prehidden::policy && ticket==prehidden::ticket &&
        g_externalPriorityPolicyEnabled && !g_externalPrioritySourceMask && !g_externalPriorityVirtualSuspended &&
        !host && !g_inputHostVirtualIntentWriters && intent==g_inputHostVirtualIntentRevision &&
        g_inputReady && !g_inputHostPowerAdmissionRevoked && !g_inputCaptureStop && !g_exitRequested;
}
inline bool fresh(const Frame& f,uint64_t now,uint64_t generation,uint64_t power) {
    if(f.tick>now || f.generation!=generation || f.power!=power)return false;
    if(f.readOnly)return f.direct && !f.device && now-f.tick<=50 && readOnlyCurrent(f.readOnly,f.priorityEpoch,f.intent);
    return f.device && now-f.tick<=250;
}
#include "sony_dual_ui_taps.h"
inline bool capture(HANDLE device,const HidHidePhysicalIdentity& id,const RAWINPUT* raw,UINT bytes,
                    uint64_t generation,DWORD messageTime) {
    constexpr auto start=offsetof(RAWINPUT,data.hid.bRawData);
    if(!device || !raw || bytes<start || raw->header.dwSize!=bytes || raw->header.dwType!=RIM_TYPEHID || raw->header.hDevice!=device)return false;
    const auto& hid=raw->data.hid;
    if(!hid.dwSizeHid || !hid.dwCount || hid.dwCount>(bytes-start)/hid.dwSizeHid)return false;
    const auto now=GetTickCount64();
    const auto tick=legion_motion_clock::messageReceiptTick(now,messageTime,250);
    if(!tick || !legion_motion_clock::belongsToEpoch(*tick,g_lastPowerResumeCommitTick.load()))return false;
    Frame next{};
    next.pid=id.productId; next.link=id.dualLink;
    next.generation=generation; next.device=device; next.tick=*tick;
    next.power=currentPowerGeneration();
    if(!decode(next.pid,next.link,hid.bRawData+(hid.dwCount-1)*hid.dwSizeHid,hid.dwSizeHid,next.pad,&next.surface)) {
        noteProbe(Probe::report,next.pid,hid.dwSizeHid);
        std::lock_guard lock(gate);
        if(taps::pending.device==device)taps::pending.revision=0;
        return false;
    }
    if(!sleeppower::capturePowerObservation(&readSharedSystemPower,next.publication))return false;
    std::lock_guard lock(gate);
    if(generation!=g_hidResolveCacheGeneration.load() ||
       (!last.readOnly && fresh(last,now,generation,next.power) && last.device!=device))return false;
    if(last.direct && last.device==device && next.generation==last.generation &&
       same(id,identity) && next.tick<last.tick)return false;
    next.revision=fresh(last,now,generation,next.power) && last.device==device
        ? last.revision : last.revision+1;
    if(next.revision!=last.revision || identity.sourcePath!=id.sourcePath) {
        if(next.revision==last.revision)++next.revision;
        identity=id;
        publishedRevision.store(next.revision,std::memory_order_release);
    }
    taps::raw(next,hid.bRawData,hid.dwCount,hid.dwSizeHid);
    ++rawSequence;
    last=next;
    available.store(true,std::memory_order_release);
    return true;
}

// Windows can combine several fixed-size reports in one RAWHID. Even two
// padded DS4 Bluetooth reports exceed the ordinary 1 KiB dispatcher buffer.
// Keep the overflow lane separate: it is never an OEM or generic HID reader.
template<class Info,class Resolve,class Read>
__declspec(noinline) bool captureBatch(const RAWINPUTHEADER& head,UINT bytes,DWORD messageTime,
                                      Info getInfo,Resolve resolveIdentity,Read readPacket) {
    constexpr UINT offset=offsetof(RAWINPUT,data.hid.bRawData);
    constexpr UINT limit=offset+8*547;
    if(!head.hDevice || head.dwType!=RIM_TYPEHID || bytes!=head.dwSize ||
       bytes<=1024 || bytes>limit)return false;
    const UINT payloadBytes=bytes-offset;
    const auto fits=[&](UINT width){return payloadBytes%width==0 && payloadBytes/width<=64;};
    if(!fits(547) && !fits(78) && !fits(64))return false;
    RID_DEVICE_INFO info{};info.cbSize=sizeof(info);
    const auto& attrs=info.hid;
    if(!getInfo(head.hDevice,info) || info.dwType!=RIM_TYPEHID ||
       !supported(attrs.dwVendorId,attrs.dwProductId,attrs.usUsagePage,attrs.usUsage))return false;
    HidHidePhysicalIdentity id;
    uint64_t generation{};
    if(!resolveIdentity(head.hDevice,id,generation) || !id.resolved || !generation ||
       generation!=g_hidResolveCacheGeneration.load() || id.vendorId!=attrs.dwVendorId ||
       id.productId!=attrs.dwProductId || id.usagePage!=attrs.usUsagePage || id.usage!=attrs.usUsage)return false;
    const UINT width=id.dualLink==Link::usb && fits(64)?64:
        id.dualLink==Link::bluetooth && ds4(id.productId) && fits(547)?547:
        id.dualLink==Link::bluetooth && fits(78)?78:0;
    if(!width)return false;
    const auto lostPacket=[&] {
        // A missed chord or release breaks the proof for a short UI tap.
        // Do not retire the physical state, another device or the direct reader.
        std::lock_guard lock(gate);
        auto& pending=taps::pending;
        if(!pending.direct && pending.device==head.hDevice && pending.rawGeneration==generation)
            pending.revision=0;
        return false;
    };
    alignas(RAWINPUT) BYTE storage[limit];
    if(!readPacket(storage,bytes))return lostPacket();
    const auto* packet=reinterpret_cast<const RAWINPUT*>(storage);
    if(packet->header.dwSize!=bytes || packet->header.dwType!=RIM_TYPEHID ||
       packet->header.hDevice!=head.hDevice || packet->header.wParam!=head.wParam ||
       packet->data.hid.dwSizeHid!=width || packet->data.hid.dwCount!=payloadBytes/width)return lostPacket();
    return capture(head.hDevice,id,packet,bytes,generation,messageTime);
}
inline bool currentReport(uint64_t revision,uint64_t tick,uint64_t now) {
    Frame f;
    {
        std::lock_guard lock(gate);
        f=last;
    }
    return revision && revision==f.revision && tick<=f.tick && tick<=now && now-tick<=100 &&
        fresh(f,now,g_hidResolveCacheGeneration.load(),currentPowerGeneration()) &&
        sleeppower::powerObservationCurrent(&readSharedSystemPower,f.publication);
}
inline const char* model(unsigned pid) {
    if(ds4(pid))return "DualShock 4";
    if(pid==0x0ce6)return "DualSense";
    if(pid==0x0df2)return "DualSense Edge";
    return "";
}
inline uint64_t summonContinuity(const Frame* dual,uint64_t original) {
    // Never borrow the disconnected XInput counter: it advances on each read.
    return dual ? dual->revision : original;
}
inline bool admitted(bool connected,bool priority,bool external) {
    return !external && (!connected || priority);
}
inline bool select(bool connected,bool priority,bool external,Frame& out) {
    if(!admitted(connected,priority,external) || !available.load(std::memory_order_acquire))return false;
    {
        std::lock_guard lock(gate);
        out=last;
    }
    return fresh(out,GetTickCount64(),g_hidResolveCacheGeneration.load(),currentPowerGeneration()) &&
           sleeppower::powerObservationCurrent(&readSharedSystemPower,out.publication);
}
}
