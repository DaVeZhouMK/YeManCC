#pragma once

// A pre-existing Steam handle can survive a HidHide list write. After an owned
// refresh Windows may not reopen Raw Input on the cloaked collection. Use one
// shared, read-only endpoint then, never a synthetic XInput slot or a new timer.
// This is a physical lease: a held persona switch keeps the same physical HID;
// unhide, power revocation and capture retirement close it.
namespace neptuneVisibility {
namespace ns = ymcc::neptune_source;
static constexpr const char* readerName="neptune-cloaked";
static std::atomic<HANDLE> watching{};
static void removed(HANDLE device) {
    if(device) watching.compare_exchange_strong(device,nullptr);
}

static bool matches(HANDLE h) {
    HIDD_ATTRIBUTES a{}; a.Size=sizeof(a);
    PHIDP_PREPARSED_DATA data=nullptr;
    if(!HidD_GetAttributes(h,&a) || !HidD_GetPreparsedData(h,&data))return false;
    HIDP_CAPS caps{};
    const bool ok=HidP_GetCaps(data,&caps)==HIDP_STATUS_SUCCESS;
    HidD_FreePreparsedData(data);
    return ok && ns::collection(a.VendorID,a.ProductID,caps.UsagePage,caps.Usage) && caps.InputReportByteLength==65;
}

struct Reader {
    OemHidReadSession io;
    std::string path;
    uint64_t power{},floor{},raw{},intent{};
    unsigned topology{},identity{};
    ymcc::sleeppower::SharedPowerV1 publication{};
    // Only the existing BUS services pending reads after pre-target handoff.
    // The writer also serializes WM_INPUT and cancel, including OEM edge state.
    bool current() const {
        return power==currentPowerGeneration() && !g_exitRequested && !g_inputCaptureStop &&
            g_powerLifecycle.load()==PowerLifecycle::Ready && !g_externalPriorityVirtualSuspended &&
            ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,publication);
    }
    bool sameQueue() const {
        return raw==g_hidResolveCacheGeneration.load() && topology==g_xinputTopologyEpoch.load() &&
            identity==g_xinputSlotIdentityEpoch.load() && intent==g_inputHostVirtualIntentRevision.load();
    }
    bool flush() {
        floor=GetTickCount64();
        raw=g_hidResolveCacheGeneration.load();topology=g_xinputTopologyEpoch.load();
        identity=g_xinputSlotIdentityEpoch.load();intent=g_inputHostVirtualIntentRevision.load();
        return HidD_FlushQueue(io.device)!=FALSE;
    }
};
static Reader reader;
static std::atomic<bool> work{false};
static bool isolated=false; // only set after current post-cycle frames and owned readback
static bool isolatedSource() {
    std::lock_guard lock(neptuneIngress::writer);
    std::lock_guard sourceLock(ns::gate);
    return isolated && ns::source==&neptuneIngress::readerToken;
}
static void confirmIsolated(uint64_t selected) {
    std::lock_guard lock(neptuneIngress::writer);
    std::lock_guard sourceLock(ns::gate);
    if(ns::source==&neptuneIngress::readerToken && ns::latest.revision==selected)isolated=true;
}

static bool directSource() {
    std::lock_guard lock(ns::gate);
    return ns::source==&neptuneIngress::readerToken;
}
static bool closeLocked() {
    isolated=false;
    if(directSource()) {
        ns::invalidate();
        neptuneShortcut::retire();
    }
    if(reader.io.closing)oemHidReadServiceClosing(reader.io,readerName);
    else oemHidReadRequestClose(reader.io,readerName);
    work.store(reader.io.closing);
    return !reader.io.closing;
}
static bool stop() {
    if(!work.load())return true;
    std::lock_guard lock(neptuneIngress::writer);
    return closeLocked();
}
static bool bind(const std::string& path,uint64_t power) {
    std::lock_guard lock(neptuneIngress::writer);
    auto& s=reader.io;
    if(work || !oemHidReadCanBind(s,readerName))return false;
    reader.power=power;reader.path=path;
    if(!ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,reader.publication) ||
       !reader.current())return false;
    s.buf.resize(65);
    s.device=CreateFileW(U2W(path).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
        nullptr,OPEN_EXISTING,FILE_FLAG_OVERLAPPED,nullptr);
    if(s.device==INVALID_HANDLE_VALUE)return false;
    work=true;
    s.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    if(!s.ovEvent || !matches(s.device) || !reader.flush() || !reader.current()) {
        closeLocked();return false;
    }
    s.bound=true;
    return true;
}
static void pump() {
    if(!work.load())return;
    std::unique_lock lock(neptuneIngress::writer,std::try_to_lock);
    if(!lock || !work)return;
    auto& s=reader.io;
    bool yielded=false;
    {
        std::lock_guard sourceLock(ns::gate);
        yielded=ns::ambiguous || (ns::source && ns::source!=&neptuneIngress::readerToken);
    }
    if(yielded || s.closing || !reader.current()) {closeLocked();return;}
    // Drain a bounded backlog (Deck rate can exceed BUS rate). A queued report
    // is at least as new as the last empty queue, NOT its eventual dequeue time.
    for(unsigned i=0;i<8;++i) {
        DWORD bytes=0;
        if(s.readPending) {
            const auto done=oemHidReadTakeCompletion(s);
            if(!done.terminal) {
                if(done.observationFailed)closeLocked();
                return;
            }
            if(!done.success){closeLocked();return;}
            bytes=done.bytes;
        } else {
            if(!oemHidReadCanBegin(s) || !ResetEvent(s.ovEvent)){closeLocked();return;}
            s.ov={};s.ov.hEvent=s.ovEvent;
            const auto issued=GetTickCount64();
            if(!ReadFile(s.device,s.buf.data(),65,&bytes,&s.ov)) {
                if(GetLastError()!=ERROR_IO_PENDING){closeLocked();return;}
                s.readPending=true;s.readActionGeneration=reader.raw;
                // An overlapped request may already be terminal on return.
                // Only a genuinely empty queue moves the freshness floor.
                if(!HasOverlappedIoCompleted(&s.ov)) {reader.floor=issued;return;}
                continue;
            }
        }
        const auto now=GetTickCount64();
        if(!reader.current()){closeLocked();return;}
        if(!reader.sameQueue() || now<reader.floor || now-reader.floor>ns::maxAgeMs) {
            if(!reader.flush())closeLocked();
            return;
        }
        if(bytes==65)
            neptuneIngress::publish(&neptuneIngress::readerToken,reader.path,s.buf.data(),1,
                reader.raw,static_cast<DWORD>(reader.floor),&reader.publication,reader.intent,reader.topology,reader.identity);
    }
}
} // namespace neptuneVisibility
