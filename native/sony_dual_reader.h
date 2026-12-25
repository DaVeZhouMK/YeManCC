#pragma once
// Only a verified Sony hide may request this lane. One exact interface,
// no write access. An existing third-party hide never creates return duty.
namespace ymcc::sonydual::refresh { inline void reset(); }
// An already confirmed ordinary hide may outlive explicit OFF -> OFF
// publications. Never use this stamp to acquire a hide, open a reader,
// authorize virtual output, or continue a desktop/third-party grant.
namespace ymcc::sonydual::foreground {
enum class Continuation { retire, wait, resume };
struct OffStamp {
    uint64_t revision{},intent{},commits{},transition{},policy{},suspend{};
    Continuation check(uint64_t source,uint64_t next,uint64_t now) const;
};
}
namespace ymcc::sonydual::reader {
inline constexpr uint64_t silence=40, maxAge=50;
inline constexpr const char* name="sony-dual-hidden-read";
struct Pin {
    HidHidePhysicalIdentity id;
    HANDLE raw{};
    uint64_t revision{},sequence{},generation{},power{},intent{},epoch{};
    uint64_t readOnly{},priorityEpoch{};
    uint64_t gap{},waitingSince{};
    unsigned bad{};
    foreground::OffStamp ordinary{};
    bool discardUntilPending{},afterRaw{},needNeutral{};
    sleeppower::SharedPowerV1 publication{};
    bool current() const {
        return (!readOnly || (!epoch && !raw && readOnlyCurrent(readOnly,priorityEpoch,intent))) &&
            generation && generation==g_hidResolveCacheGeneration.load() && power==currentPowerGeneration() &&
            intent==g_inputHostVirtualIntentRevision.load() && !g_inputHostVirtualIntentWriters &&
            (!epoch || epoch==g_inputHostEpochMirror.load()) && !g_inputHostPowerAdmissionRevoked &&
            !g_inputCaptureStop && !g_exitRequested && g_inputReady &&
            sleeppower::powerObservationCurrent(&readSharedSystemPower,publication);
    }
    // gate held. Keep the original WM_INPUT token for continuity, never
    // substitute a handle of an unrelated controller or synthesize a slot.
    bool owner() const {
        if(readOnly)return sequence==rawSequence && (!revision ||
            (last.readOnly==readOnly && revision==last.revision && same(id,identity) && last.power==power));
        return raw && raw==last.device && revision && revision==last.revision &&
            sequence==rawSequence && same(id,identity) && last.power==power;
    }
};
struct Reader {
    Pin pin;
    OemHidReadSession io;
    uint64_t floor{},opened{},reports{};
};
inline Reader& state=*new Reader;
inline std::mutex writer;
inline std::atomic<bool> work{};
// A direct reader that actually delivered input may yield to one short
// WM_INPUT burst. This timestamp is not a device grant or an open request.
inline std::atomic<uint64_t> yieldedAt{};
inline std::atomic<uint64_t> completedSessions{};
inline void removed(HANDLE device) {
    if(!device || !available.load(std::memory_order_acquire))return;
    std::lock_guard lock(gate);
    if(last.device!=device)return;
    // A reused raw handle must not satisfy a pending or a later reader.
    refresh::reset();
    ++rawSequence;last.device=nullptr;last.tick=0;last.direct=false;
    publishedRevision=0;virtualRevision=0;available=false;
}
inline bool stalled(uint64_t now,uint64_t lastTick) {
    return lastTick && now>=lastTick && now-lastTick>=silence;
}
// Only the same already-publishing virtual session or the exact read-only
// DSX pin may drain a short BUS interruption. The ordinary desktop/UI lease
// still returns its pad on timeout. No open, hide or visibility query here.
inline bool virtualOwner(const Pin&); // gate held; defined beside the virtual lease
inline constexpr uint64_t drainLimit=150; // from the ORIGINAL pending-read floor
inline std::atomic<uint64_t> discarded{},gaps{},resumed{},aborted{};
inline void drainDiagnostics() {
    // One lifecycle worker. Publish aggregate changes only, not BUS records.
    static std::array<uint64_t,4> previous{};
    static uint64_t next{};
    const std::array<uint64_t,4> counts{discarded.load(),gaps.load(),resumed.load(),aborted.load()};
    if(previous==counts)return;
    const auto now=GetTickCount64();
    if(now<next)return;
    previous=counts;next=now+5000;
    try {appendNativeLifecycleLog("sony-dual-reader",{{"phase","stream-summary"},
        {"badReports",counts[0]},{"expiredQueues",counts[1]},
        {"neutralRearms",counts[2]},{"abandonedQueues",counts[3]}});} catch(...) {}
}
inline bool waitingCurrent(const Pin& p,uint64_t now) {
    // The 150 ms bound ends at the first verified new sample. A player
    // can hold a trigger for longer: only continuously valid reports keep
    // that wait alive. Neither stage admits a held input to the consumer.
    const auto since=p.waitingSince?p.waitingSince:p.gap;
    return p.gap && since<=now && now-since<=(p.waitingSince?maxAge:drainLimit) &&
        p.current() && p.owner() && (p.readOnly || virtualOwner(p));
}
inline bool admitTime(Reader& r,uint64_t now) {
    auto& p=r.pin;
    if(!r.floor || now<r.floor)return false;
    if(!p.gap && now-r.floor<=maxAge)return true;
    std::lock_guard lock(gate);
    if(p.gap)return waitingCurrent(p,now) && (r.floor==p.gap || now-r.floor<=maxAge);
    if(!r.reports || now-r.floor>drainLimit || !last.direct || !p.revision ||
       p.revision==UINT64_MAX || last.generation!=p.generation || !p.current() || !p.owner() ||
       (!p.readOnly && !virtualOwner(p)))return false;
    // Keep only the pinned origin. Do not refresh a button, forward an
    // effect, reuse a queued gesture or make a retired report current again.
    p.gap=r.floor;
    last.generation=0;last.pad={};last.surface={};
    publishedRevision=0;virtualRevision=0;
    ++gaps;
    return true;
}
inline bool neutral(const XINPUT_GAMEPAD& pad,const Surface& surface) {
    const auto centered=[](SHORT x,SHORT y,int deadzone) {
        return int64_t{x}*x+int64_t{y}*y<=int64_t{deadzone}*deadzone;
    };
    // A partial press can straddle the analog deadzone during a gap.
    // Both rearm paths need a release, not just a small pressure sample.
    return !pad.wButtons && surface.controlsReleased() && pad.bLeftTrigger<XINPUT_GAMEPAD_TRIGGER_THRESHOLD &&
        pad.bRightTrigger<XINPUT_GAMEPAD_TRIGGER_THRESHOLD &&
        centered(pad.sThumbLX,pad.sThumbLY,XINPUT_GAMEPAD_LEFT_THUMB_DEADZONE) &&
        centered(pad.sThumbRX,pad.sThumbRY,XINPUT_GAMEPAD_RIGHT_THUMB_DEADZONE);
}
enum class Delivery { retired, skipped, published };
inline Delivery deliver(Pin& p,const BYTE* bytes,unsigned n,uint64_t floor,uint64_t now) {
    XINPUT_GAMEPAD pad{};
    if(!floor || now<floor || now-floor>maxAge)return Delivery::retired;
    Surface surface{};
    if(!decode(p.id.productId,p.id.dualLink,bytes,n,pad,&surface)) {
        noteProbe(Probe::report,p.id.productId,n);
        // Match RawInput's treatment of a malformed report, but keep this
        // direct reader only for a bounded burst on an established source.
        ++discarded;
        std::lock_guard lock(gate);
        if(taps::pending.revision==p.revision)taps::pending.revision=0;
        return last.direct && p.current() && p.owner() && ++p.bad<=2 ?
            Delivery::skipped:Delivery::retired;
    }
    std::lock_guard lock(gate);
    if(!p.current() || !p.owner() || floor<last.tick)return Delivery::retired;
    p.bad=0;
    if(p.needNeutral) {
        if(p.priorityEpoch!=g_externalPriorityRevision || g_externalPrioritySourceMask ||
           g_externalPriorityVirtualSuspended || inputHostExitFenceRaised())return Delivery::retired;
        if(!neutral(pad,surface))return Delivery::skipped;
        p.needNeutral=false;
    }
    if(p.gap) {
        if(floor<=p.gap || last.generation || !waitingCurrent(p,now))return Delivery::retired;
        if(!neutral(pad,surface)) {
            p.waitingSince=floor;
            return Delivery::skipped;
        }
        // Only a genuinely fresh neutral completion can begin this new
        // incarnation. Read-only pins never publish a write/visibility token.
        last.generation=p.generation;p.revision=++last.revision;
        if(!p.readOnly)publishedRevision.store(last.revision,std::memory_order_release);
        p.gap=p.waitingSince=0;++resumed;
    }
    if(p.readOnly && !p.revision) {
        // Never seed a frame from a path, the previous pad, or an open handle.
        // This first successful read has no RawInput token and no virtual grant.
        if(last.revision==UINT64_MAX)return Delivery::retired;
        p.revision=last.revision+1;
        last={};last.revision=p.revision;last.generation=p.generation;last.power=p.power;
        last.pid=p.id.productId;last.link=p.id.dualLink;last.readOnly=p.readOnly;
        last.priorityEpoch=p.priorityEpoch;last.intent=p.intent;
        identity=p.id;
        publishedRevision=0;
        available.store(true,std::memory_order_release);
    }
    if(last.generation!=p.generation) {
        if(!p.epoch || last.revision==UINT64_MAX)return Delivery::retired; // virtual PnP retired Raw
        last.generation=p.generation;
        p.revision=++last.revision;
        publishedRevision.store(last.revision,std::memory_order_release);
    }
    // Check overlapping gestures even on a pre-hidden source, but never
    // publish its surface or motion as an owned accessory.
    last.readOnlyModified=p.readOnly && !surface.controlsReleased();
    last.pad=pad;last.surface=p.readOnly?Surface{}:surface;last.tick=floor;last.direct=true;last.publication=p.publication;
    taps::pending.observe(last,pad,surface);
    return Delivery::published;
}
inline bool publish(Pin& p,const BYTE* bytes,unsigned n,uint64_t floor,uint64_t now) {
    return deliver(p,bytes,n,floor,now)==Delivery::published;
}
inline bool closeLocked(uint64_t suspendedEpoch=0,bool rawWon=false) {
    auto& r=state;
    if(r.io.closing)oemHidReadServiceClosing(r.io,name);
    else {
        {
            std::lock_guard lock(gate);
            const auto& p=r.pin;
            if(rawWon && r.reports && !p.afterRaw && !p.readOnly && !p.gap && !p.bad &&
               !last.direct && p.raw && p.raw==last.device && p.revision==last.revision &&
               p.sequence!=rawSequence && p.generation==last.generation && p.power==last.power &&
               same(p.id,identity) && p.current())
                yieldedAt=last.tick;
            if(last.direct && r.pin.owner()) {
                // When an unrelated arrival retires the cache, retain only
                // the origin token. Freshness remains false; the lifecycle
                // worker must obtain new PnP and hide proof before rebinding.
                const bool editing=virtualOwner(r.pin) && !r.pin.gap &&
                    r.pin.generation==g_hidResolveCacheGeneration && r.pin.power==currentPowerGeneration() &&
                    (g_inputHostVirtualIntentWriters || r.pin.intent!=g_inputHostVirtualIntentRevision);
                if((editing || (suspendedEpoch && suspendedEpoch==r.pin.epoch && suspendedEpoch==host)) &&
                   !r.pin.readOnly && last.revision<UINT64_MAX-1) {
                    // Settings or visibility loss revokes the report, not the raw
                    // origin token. Only a reverified lease and fresh read can
                    // publish again. A real removal still clears last.device.
                    ++last.revision;last.generation=0;last.pad={};last.surface={};
                } else if(!r.pin.epoch || last.generation==g_hidResolveCacheGeneration.load() ||
                          (r.pin.gap && r.pin.generation==g_hidResolveCacheGeneration.load())) {
                    last.device=nullptr;last.tick=0;
                }
                last.direct=false;last.readOnly=0;
                publishedRevision=0;virtualRevision=0;available=last.device!=nullptr;
            }
        }
        if(r.pin.gap){++aborted;r.pin.gap=r.pin.waitingSince=0;}
        oemHidReadRequestClose(r.io,name);
    }
    work.store(r.io.closing,std::memory_order_release);
    return !r.io.closing;
}
inline bool stop(uint64_t suspendedEpoch=0) {
    if(!work.load() && !yieldedAt.load())return true;
    std::lock_guard lock(writer);
    yieldedAt=0;
    return !work || closeLocked(suspendedEpoch);
}
inline bool resolvePath(const std::wstring& path,HidHidePhysicalIdentity& actual) {
    auto set=SetupDiCreateDeviceInfoList(nullptr,nullptr);
    if(set==INVALID_HANDLE_VALUE)return false;
    struct Owner {HDEVINFO value;~Owner(){SetupDiDestroyDeviceInfoList(value);}} owner{set};
    SP_DEVICE_INTERFACE_DATA iface{};iface.cbSize=sizeof(iface);
    if(!SetupDiOpenDeviceInterfaceW(set,path.c_str(),0,&iface) || !(iface.Flags&SPINT_ACTIVE))return false;
    DWORD bytes{};
    SetupDiGetDeviceInterfaceDetailW(set,&iface,nullptr,0,&bytes,nullptr);
    if(bytes<sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W) || bytes>65536)return false;
    std::vector<BYTE> storage(bytes);
    auto* detail=reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(storage.data());
    detail->cbSize=sizeof(*detail);
    SP_DEVINFO_DATA node{};node.cbSize=sizeof(node);
    return SetupDiGetDeviceInterfaceDetailW(set,&iface,detail,bytes,nullptr,&node) &&
        !_wcsicmp(path.c_str(),detail->DevicePath) &&
        hidHideResolveInterfaceIdentity(detail->DevicePath,&node,set,actual,nullptr,nullptr,nullptr,
            nullptr,nullptr,nullptr,false,true);
}
inline bool resolveExact(const HidHidePhysicalIdentity& id) {
    HidHidePhysicalIdentity actual;
    return resolvePath(U2W(id.sourcePath),actual) && same(id,actual);
}
inline unsigned reportSize(HANDLE device,const HidHidePhysicalIdentity& id) {
    HIDD_ATTRIBUTES a{};a.Size=sizeof(a);
    PHIDP_PREPARSED_DATA pp=nullptr;
    if(!HidD_GetAttributes(device,&a) || a.VendorID!=id.vendorId || a.ProductID!=id.productId ||
       !HidD_GetPreparsedData(device,&pp))return 0;
    HIDP_CAPS caps{};
    const bool ok=HidP_GetCaps(pp,&caps)==HIDP_STATUS_SUCCESS;
    HidD_FreePreparsedData(pp);
    const auto n=caps.InputReportByteLength;
    if(!ok || caps.UsagePage!=1 || caps.Usage!=5)return 0;
    return (id.dualLink==Link::usb ? n==64 :
        id.dualLink==Link::bluetooth && (n==10 || n==78 || (ds4(id.productId) && n==547))) ? n : 0;
}
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
inline std::function<bool(Pin)> testPipe;
#endif
struct Handback {
    uint64_t at{},generation{},policy{},sequence{};
    explicit operator bool() const {return at!=0;}
    bool current(uint64_t now) const {
        return at && at<=now && now-at<=250 && generation==g_hidResolveCacheGeneration &&
            policy==g_externalPriorityRevision && !g_externalPriorityVirtualSuspended && !g_externalPrioritySourceMask;
    }
};
// Lifecycle only. Never borrow another handle, a read-only DSX pin, an
// unresolved cancellation, or the previous lease after an explicit stop.
inline Handback takeHandback(const HidHidePhysicalIdentity& id,uint64_t revision,uint64_t power,
                             uint64_t intent,uint64_t epoch,uint64_t now) {
    if(!yieldedAt || work)return {};
    std::lock_guard io(writer);
    if(work || !yieldedAt || state.io.closing || state.io.readPending)return {};
    std::lock_guard source(gate);
    const auto& p=state.pin;
    const Handback h{yieldedAt.load(),p.generation,p.priorityEpoch,rawSequence};
    if(!h.current(now) || !p.current() || p.epoch!=epoch || p.power!=power || p.intent!=intent ||
       p.revision!=revision || revision!=last.revision || revision!=publishedRevision ||
       p.raw!=last.device || !last.device || last.direct || last.readOnly || last.generation!=h.generation ||
       !same(p.id,id) || !same(id,identity) || last.tick<h.at ||
       !sleeppower::powerObservationCurrent(&readSharedSystemPower,last.publication)) {
        yieldedAt=0;
        return {};
    }
    if(!stalled(now,last.tick))return {};
    yieldedAt=0; // consume before the readback; failed proof must not loop
    return h;
}
inline bool openLocked(Pin p) {
    yieldedAt=0;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    return testPipe && testPipe(std::move(p)); // local pipe only, never a real HID
#else
    auto& r=state;
    if(work || !oemHidReadCanBind(r.io,name) || !p.current() || !resolveExact(p.id))return false;
    if(p.afterRaw && (!p.current() || p.priorityEpoch!=g_externalPriorityRevision ||
       g_externalPrioritySourceMask || g_externalPriorityVirtualSuspended || inputHostExitFenceRaised()))return false;
    {std::lock_guard source(gate);if(!p.owner())return false;}
    auto& s=r.io;
    s.buf.resize(547);
    r.pin=std::move(p);
    const auto& id=r.pin.id;
    s.device=CreateFileW(U2W(id.sourcePath).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
        nullptr,OPEN_EXISTING,FILE_FLAG_OVERLAPPED,nullptr);
    if(s.device==INVALID_HANDLE_VALUE)return false;
    work=true;
    s.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    const auto n=reportSize(s.device,id);
    r.opened=r.floor=GetTickCount64();r.reports=0;
    if(!s.ovEvent || !n || !HidD_FlushQueue(s.device) || !r.pin.current()) {
        closeLocked();return false;
    }
    s.buf.resize(n);s.bound=true;
    return true;
#endif
}
inline bool bind(const HidHidePhysicalIdentity& id,uint64_t revision,uint64_t power,uint64_t intent,uint64_t epoch,
                 Handback handback={}) {
    std::lock_guard lock(writer);
    if(work)return false;
    Pin p;
    p.id=id;p.power=power;p.intent=intent;p.epoch=epoch;
    p.priorityEpoch=g_externalPriorityRevision.load();
    p.generation=g_hidResolveCacheGeneration.load();
    {
        std::lock_guard source(gate);
        if(handback) {
            if(!handback.current(GetTickCount64()) || handback.sequence!=rawSequence ||
               handback.generation!=last.generation || handback.generation!=p.generation)return false;
            // Neither a backlog nor a held key may restart a gesture.
            p.afterRaw=p.needNeutral=p.discardUntilPending=true;
        }
        p.raw=last.device;p.sequence=rawSequence;p.revision=last.revision;
        if(!p.owner() || last.direct || !stalled(GetTickCount64(),last.tick) ||
           (revision && revision!=p.revision) || (!epoch && p.generation!=last.generation))return false;
        p.publication=last.publication;
    }
    return openLocked(std::move(p));
}
// Called by the Host owner only after acquisition or an audited handoff
// from desktop mouse to ordinary UI. Never changes an unbound pin.
inline void confirmUi(const foreground::OffStamp& stamp,const HidHidePhysicalIdentity& id) {
    if(!work.load())return;
    std::lock_guard lock(writer);
    const auto& io=state.io;
    auto& p=state.pin;
    if(work && io.bound && !io.closing && !p.epoch && !p.readOnly && p.raw &&
       p.revision==stamp.revision && p.intent==stamp.intent && same(p.id,id) && p.current())
        p.ordinary=stamp;
}
// A settings writer cannot deliver a report. Keep the exact pending read
// only inside its original 50 ms age budget. On completion discard everything
// up to the first proven empty queue, including a pre-edit held button.
inline bool retainUi(Reader& r,uint64_t now) {
    auto& p=r.pin;
    if(p.epoch || p.readOnly || !p.raw || !p.ordinary.revision || p.gap || p.bad>2 ||
       !r.io.bound || r.io.closing || !r.floor || now<r.floor || now-r.floor>maxAge ||
       p.power!=currentPowerGeneration() || p.generation!=g_hidResolveCacheGeneration ||
       !sleeppower::powerObservationCurrent(&readSharedSystemPower,p.publication))return false;
    const auto intent=g_inputHostVirtualIntentRevision.load();
    const auto state=p.ordinary.check(p.revision,intent,now);
    if(state==foreground::Continuation::retire)return false;
    if(state==foreground::Continuation::resume)p.intent=intent;
    p.discardUntilPending=true;
    return true;
}
inline void pump() {
    if(!work.load(std::memory_order_acquire))return;
    std::unique_lock lock(writer,std::try_to_lock);
    if(!lock || !work)return;
    auto& r=state;auto& s=r.io;
    bool owns=false;
    {std::lock_guard source(gate);owns=r.pin.owner();}
    if(!owns || s.closing){closeLocked(0,!owns);return;}
    if(!r.pin.current()){
        if(!retainUi(r,GetTickCount64()))closeLocked();
        return;
    }
    for(unsigned i=0;i<16;++i) {
        const auto now=GetTickCount64();
        if(!admitTime(r,now)){closeLocked();return;}
        DWORD bytes{};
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
            if(!ReadFile(s.device,s.buf.data(),static_cast<DWORD>(s.buf.size()),&bytes,&s.ov)) {
                if(GetLastError()!=ERROR_IO_PENDING){closeLocked();return;}
                s.readPending=true;s.readActionGeneration=r.pin.generation;
                // Only a genuinely empty queue advances the freshness floor.
                if(!HasOverlappedIoCompleted(&s.ov)){
                    r.floor=now;r.pin.discardUntilPending=false;return;
                }
                continue;
            }
        }
        if(bytes!=s.buf.size()) {
            noteProbe(Probe::length,r.pin.id.productId,bytes);
            closeLocked();return;
        }
        // Nothing already queued before a proven empty read may re-arm input.
        const auto observed=GetTickCount64();
        if(observed!=now && !admitTime(r,observed)){closeLocked();return;}
        if(r.pin.gap==r.floor || r.pin.discardUntilPending)continue;
        const auto result=deliver(r.pin,s.buf.data(),bytes,r.floor,observed);
        if(result==Delivery::retired){
            if(r.pin.ordinary.revision && !r.pin.current()) {
                std::unique_lock source(gate);
                if(r.pin.owner() && retainUi(r,observed))return;
            }
            closeLocked(0,true);return;
        }
        if(result==Delivery::published && ++r.reports==1)completedSessions.fetch_add(1,std::memory_order_relaxed);
    }
}
}
