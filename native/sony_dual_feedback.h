#pragma once
#include "sony_dual_effects.h"

namespace ymcc::sonydual::feedback {
struct Pending {
    uint64_t source{},revision{},binding{};
    Effects next{};
    BYTE owned{};
    bool motor{};
    bool dirty() const { return next.mask || next.rumble; }
    bool wantsActuation() const {
        return (next.rumble && (next.left || next.right)) ||
            ((next.mask&4) && next.data[0]!=5) || ((next.mask&8) && next.data[11]!=5);
    }
    void clearOutput() {
        next={};
        if(owned) { next=releaseEffects();next.mask=owned; }
        next.rumble=motor;
    }
    void merge(const Effects& effect) {
        for(unsigned i:{0u,11u}) {
            const BYTE side=i?8:4;
            if(!(effect.mask&side))continue;
            auto* dst=next.data.data()+i;
            const auto mode=effect.data[i];
            // Unknown/reserved modes must not be forwarded to real motors.
            if(mode==0x01 || mode==0x02 || mode==0x21 || mode==0x22 || mode==0x23 ||
               mode==0x25 || mode==0x26 || mode==0x27)
                memcpy(dst,effect.data.data()+i,11);
            else { memset(dst,0,11);dst[0]=5; }
            next.mask|=side;
        }
        if(effect.rumble) {
            next.rumble=true;next.left=effect.left;next.right=effect.right;
        }
    }
    void issued() {
        for(unsigned i:{0u,11u}) {
            const BYTE side=i?8:4;
            if(next.mask&side) {
                if(next.data[i]==5)owned&=~side;
                else owned|=side;
            }
        }
        if(next.rumble)motor=next.left || next.right;
        next={};
    }
};

// Bluetooth simple mode does not carry the full DualSense state. Its
// first output can switch the transport instead of applying the effect.
// Keep this per open writer; it is never a timer, retry loop or input grant.
struct BluetoothStart {
    static constexpr uint64_t settleMs=16, deadlineMs=100;
    uint64_t sentAt{};
    bool requested{},observed{},expired{};
    bool waiting() const {return requested && !observed && !expired;}
    bool update(bool full,uint64_t sampled,uint64_t now) {
        if(waiting() && (now<sentAt || now-sentAt>deadlineMs))expired=true;
        if(!full || !sampled || sampled>now)return false;
        if(requested && (sampled<=sentAt || now-sentAt<settleMs))return false;
        observed=true;
        return true;
    }
    bool canPrime() const {return !requested && !observed;}
    void issued(uint64_t tick) {requested=true;sentAt=tick;}
};

// One stable OVERLAPPED slot. Reuse the OEM terminal/cancellation machinery;
// a timeout is not completion and cannot free the backing storage.
struct Writer {
    OemHidReadSession io;
    Pending state;
    BluetoothStart bluetooth;
    uint64_t epoch{},power{},intent{},started{},lastLive{},completed{},reports{},stops{};
    bool expired(uint64_t now) const {
        return !lastLive || now<lastLive || now-lastLive>100;
    }
    bool needsRelease(uint64_t now) const {
        return (state.owned || state.motor || state.dirty()) &&
            (expired(now) || !visibilityVerified ||
             state.source!=publishedRevision.load() || state.source!=virtualRevision.load() ||
             state.binding!=g_inputHostGameMotorBindingGeneration.load() ||
             g_inputHostVirtualIntentWriters || intent!=g_inputHostVirtualIntentRevision.load() ||
             g_externalPriorityVirtualSuspended || !g_inputReady || !g_inputHostRequestedPersonaMatchesBound);
    }
    unsigned length{},pid{},sequence{};
    Link link{};
    bool failed{};
};
inline Writer& writer=*new Writer;
inline std::mutex ioGate;
inline std::atomic<bool> attached{},draining{};
inline constexpr const char* name="sony-dual-output";

inline bool endpoint(HANDLE file,const Candidate& c,unsigned& length) {
    HIDD_ATTRIBUTES attr{};attr.Size=sizeof(attr);
    PHIDP_PREPARSED_DATA pp=nullptr;
    HIDP_CAPS caps{};
    if(!HidD_GetAttributes(file,&attr) || !HidD_GetPreparsedData(file,&pp))return false;
    const auto ok=HidP_GetCaps(pp,&caps)==HIDP_STATUS_SUCCESS;
    HidD_FreePreparsedData(pp);
    length=caps.OutputReportByteLength;
    return ok && attr.ProductID==c.id.productId && supported(attr.VendorID,attr.ProductID,caps.UsagePage,caps.Usage) &&
        (c.id.dualLink!=Link::bluetooth || caps.InputReportByteLength==78) &&
        encodeEffects(attr.ProductID,c.id.dualLink,length,0,releaseEffects()).size!=0;
}
inline bool bind(const Candidate& c) {
    std::lock_guard lock(ioGate);
    auto& w=writer;
    auto& io=w.io;
    if(attached || !oemHidReadCanBind(io,name) || !currentCandidate(c) ||
       !hardwareWriteAllowed() || !host || host!=g_inputHostEpochMirror.load())return false;
    io.buf.resize(78);
    io.device=CreateFileW(U2W(c.id.sourcePath).c_str(),GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,
        nullptr,OPEN_EXISTING,FILE_FLAG_OVERLAPPED,nullptr);
    if(io.device==INVALID_HANDLE_VALUE)return false;
    io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    if(!io.ovEvent || !endpoint(io.device,c,w.length) || !currentCandidate(c)) {
        oemHidReadRequestClose(io,name);return false;
    }
    w.epoch=host.load();w.pid=c.id.productId;w.power=c.power;w.intent=c.intent;w.link=c.id.dualLink;
    w.state={};w.bluetooth={};w.failed=false;w.sequence=0;w.lastLive=w.completed=w.reports=w.stops=0;
    draining=false;
    io.bound=true;
    attached=true;
    return true;
}
inline bool finish(Writer& w,DWORD timeout) {
    auto& io=w.io;
    if(!io.readPending)return true;
    if(timeout)WaitForSingleObject(io.ovEvent,timeout);
    const auto result=oemHidReadTakeCompletion(io);
    if(!result.terminal)return false;
    if(!result.success || result.bytes!=w.length)w.failed=true;
    else ++w.completed;
    return true;
}
inline bool issue(Writer& w,bool stop,bool prime=false) {
    // Both user-enabled motion routes require full reports.
    // It can request the no-actuator packet, never a real effect or a retry.
    if(prime && (stop || w.link!=Link::bluetooth || !w.bluetooth.canPrime() ||
       w.state.owned || w.state.motor || (!w.state.wantsActuation() && !motion::needsFullReport())))return false;
    auto& io=w.io;
    if((!prime && !w.state.dirty()) || !oemHidReadCanBegin(io) || w.epoch!=host.load() ||
       w.epoch!=g_inputHostEpochMirror.load() || w.power!=currentPowerGeneration() ||
       g_inputHostPowerAdmissionRevoked || !hardwareWriteAllowed())return false;
    const auto packet=prime ? bluetoothRequest(w.pid,w.length,w.sequence) :
        encodeEffects(w.pid,w.link,w.length,w.sequence,w.state.next);
    if(!packet.size || packet.size>io.buf.size())return false;
    memcpy(io.buf.data(),packet.bytes.data(),packet.size);
    io.ov={};io.ov.hEvent=io.ovEvent;
    if(!ResetEvent(io.ovEvent))return false;
    if(!stop && (!visibilityVerified || w.intent!=g_inputHostVirtualIntentRevision.load() ||
       g_inputHostVirtualIntentWriters || g_externalPriorityVirtualSuspended || !g_inputReady ||
       !g_inputHostRequestedPersonaMatchesBound || g_exitRequested || g_inputCaptureStop ||
       w.state.binding!=g_inputHostGameMotorBindingGeneration.load() ||
       w.state.source!=publishedRevision.load() || w.state.source!=virtualRevision.load()))return false;
    DWORD written{};
    if(!WriteFile(io.device,io.buf.data(),packet.size,&written,&io.ov)) {
        if(GetLastError()!=ERROR_IO_PENDING){w.failed=true;return false;}
        io.readPending=true;w.started=GetTickCount64();
    } else if(written!=packet.size){w.failed=true;return false;}
    if(!io.readPending)++w.completed;
    ++w.reports;
    if(stop)++w.stops;
    ++w.sequence;
    if(prime)w.bluetooth.issued(GetTickCount64()); // preserve the pending game effect
    else w.state.issued();
    return true;
}
inline void closeLocked() {
    auto& w=writer;
    const bool active=attached.exchange(false);
    if(active && finish(w,20)) {
        w.state.clearOutput();
        if(issue(w,true))finish(w,20);
    }
    if(w.io.closing)oemHidReadServiceClosing(w.io,name);
    else if(w.io.device!=INVALID_HANDLE_VALUE)oemHidReadRequestClose(w.io,name);
    draining=w.io.closing;
    if(active)try {
        appendNativeLifecycleLog("sony-dual-output-summary",{{"productId",w.pid},{"submitted",w.reports},
            {"completed",w.completed},{"cleanupWrites",w.stops},{"ioFailed",w.failed},
            {"btModeRequestSent",w.bluetooth.requested},{"btFullInputObserved",w.bluetooth.observed},
            {"btFirstEffectExpired",w.bluetooth.expired},
            {"pendingClose",w.io.closing},{"releaseUnconfirmed",bool(w.state.owned || w.state.motor || w.failed || w.io.closing || w.completed!=w.reports)},
            {"physicalEffectProven",false}});
    }catch(...){}
}
// An absent source can suppress SUBMIT_FRAME entirely. Retire effects from
// the existing capture tick even when there is no new accepted Host ACK.
inline void pump() {
    if(!attached.load(std::memory_order_acquire) && !draining.load(std::memory_order_acquire))return;
    std::unique_lock lock(ioGate,std::try_to_lock);
    if(!lock)return;
    auto& w=writer;
    if(!attached) {
        oemHidReadServiceClosing(w.io,name);
        draining=w.io.closing;
        return;
    }
    const auto now=GetTickCount64();
    if(!finish(w,0)) {
        if(now-w.started>100)closeLocked();
        return;
    }
    if(w.failed){closeLocked();return;}
    if(w.needsRelease(now)) {
        w.state.clearOutput();
        if(w.state.dirty())issue(w,true);
    }
}
inline bool close() {
    std::lock_guard lock(ioGate);
    closeLocked();
    return !writer.io.closing;
}
inline bool currentFrame(const InputFrameSubmission& f) {
    return attached && visibilityVerified && g_inputReady && !g_inputHostPowerAdmissionRevoked &&
        !g_inputHostVirtualIntentWriters && !g_externalPriorityVirtualSuspended &&
        g_inputHostRequestedPersonaMatchesBound && !g_exitRequested && !g_inputCaptureStop &&
        f.sample.live && f.sample.routeKnown && !f.sample.msi && !f.sample.neptuneRevision &&
        f.physicalSourceAdmitted && !f.rejected && !f.sourceNeutralized && !f.ticket.neutral &&
        f.ticket.host==host && f.ticket.power==currentPowerGeneration() &&
        f.ticket.intent==g_inputHostVirtualIntentRevision.load() &&
        virtualCurrent(f.sample.sonyRevision,f.sample.window.readStartedTick,GetTickCount64());
}
// Intent writes are serialized by HostMx + ioGate. The first clean frame
// after a settings change must disarm the Host effects mailbox, not drain it.
inline bool eligible(const InputFrameSubmission& f) {
    return currentFrame(f) && writer.intent==f.ticket.intent;
}
inline void accepted(const InputFrameSubmission& f,bool ok,const json& receipt,const InputCaptureGamepadSnapshot* sample) {
    if(!attached)return;
    std::lock_guard lock(ioGate);
    auto& w=writer;
    auto& s=w.state;
    if(!attached || f.ticket.host!=w.epoch)return;
    const bool free=finish(w,0);
    if(w.failed || (!free && GetTickCount64()-w.started>100)) {closeLocked();return;}
    const auto binding=g_inputHostGameMotorBindingGeneration.load();
    const auto now=GetTickCount64();
    const bool bt=w.link==Link::bluetooth;
    // A missing snapshot is not evidence of a short Bluetooth report.
    // The only two BT layouts published for this writer are validated ID 1
    // and CRC-checked 0x31. Never infer mode from the result of WriteFile.
    const bool sameSample=!bt || (sample && sample->live && sample->inputSource=="sony-dual-hid" &&
        sample->readContextStable && !sample->connectedMask && sample->primarySlot==4 &&
        !sample->physicalReaderPid && !sample->neptuneRevision && sample->readPowerGeneration==f.ticket.power &&
        sample->sonyRevision==f.sample.sonyRevision && sample->readStartedTick==f.sample.window.readStartedTick &&
        sample->readAttemptSequence==f.sample.window.readAttemptSequence);
    const bool live=ok && binding && sameSample && w.power==f.ticket.power && w.intent==f.ticket.intent &&
        w.epoch==g_inputHostEpochMirror.load() && eligible(f);
    if(!live || s.binding!=binding || s.source!=f.sample.sonyRevision) {
        s.clearOutput();
        s.revision=0;s.binding=binding;s.source=live?f.sample.sonyRevision:0;
    }
    if(live) {
        w.lastLive=now;
        const bool full=bt && sample->sonySurface.full;
        const bool wasWaiting=bt && w.bluetooth.waiting();
        const bool ready=!bt || w.bluetooth.update(full,sample->readStartedTick,now);
        if(wasWaiting && w.bluetooth.expired)s.clearOutput(); // do not replay a delayed first effect
        Effects delta{};
        if(readEffects(receipt,binding,s.source,s.revision,delta))s.revision=delta.revision;
        if(f.gameMotorReply.valid && f.gameMotorBinding==binding &&
           (f.gameMotorReply.compatibility==1 || f.gameMotorReply.compatibility==2)) {
            delta.rumble=true;delta.left=f.gameMotorReply.left;delta.right=f.gameMotorReply.right;
        }
        s.merge(delta);
        if(!ready) {
            if(s.owned || s.motor) {
                // A transport downgrade cannot keep a previously driven side active.
                s.clearOutput();
                if(free)issue(w,true);
            } else {
                const bool actuate=s.wantsActuation() && !w.bluetooth.expired && !w.bluetooth.observed;
                if(!actuate)s.next={};
                if(!full && free && w.bluetooth.canPrime() && (actuate ||
                   (motion::needsFullReport() && motion::sameRead(f,sample) && motion::bound(f,now))))
                    issue(w,false,true);
            }
            return;
        }
    }
    if(free && s.dirty())issue(w,!live);
    if(w.intent!=f.ticket.intent && ok && free && !w.io.readPending && !w.failed &&
       !s.dirty() && !s.owned && !s.motor && w.completed==w.reports && binding &&
       !receipt.contains("sonyDualEffects") && lease.after && f.sample.window.readStartedTick>lease.after &&
       f.ticket.intent==lease.intent && w.power==lease.power && w.epoch==g_inputHostEpochMirror &&
       w.pid==lease.id.productId && w.link==lease.id.dualLink &&
       currentFrame(f) && motion::sameRead(f,sample)) {
        s={};w.lastLive=0;w.intent=f.ticket.intent;
    }
}

// Only the existing Host lifecycle writer and a serialized accepted frame
// access this state (HostMx). A failed visibility poll suspends the lease;
// a slim positive poll is NOT sufficient to re-enable it or open a writer.
struct ReturnTicket {
    uint64_t epoch{},generation{},power{},intent{},after{},ackRevision{};
    HANDLE raw{};
    bool sameContext(uint64_t current) const {
        return raw && epoch && epoch==current && epoch==host && epoch==g_inputHostEpochMirror &&
            generation==g_hidResolveCacheGeneration && power==currentPowerGeneration() &&
            intent==g_inputHostVirtualIntentRevision && !g_inputHostVirtualIntentWriters;
    }
    bool matchesFrame(const Frame& frame,const HidHidePhysicalIdentity& id) const {
        return raw && frame.device==raw && !frame.readOnly && frame.power==power &&
            frame.generation==generation && frame.tick>after && same(id,lease.id);
    }
    // A successful SUBMIT_FRAME without sonyDualRevision disarms the Host
    // mailbox. No queued pre-loss trigger may become the first recovery write.
    void acknowledge(const InputFrameSubmission& f) {
        if(!sameContext(f.ticket.host) || attached || !visibilityVerified || !after ||
           f.ticket.neutral || !f.physicalSourceAdmitted || f.sourceNeutralized || f.rejected ||
           !f.sample.live || !f.sample.routeKnown || f.ticket.power!=power || f.ticket.intent!=intent ||
           f.sample.window.readStartedTick<=after ||
           !virtualCurrent(f.sample.sonyRevision,f.sample.window.readStartedTick,GetTickCount64()))return;
        ackRevision=f.sample.sonyRevision;
    }
};
inline ReturnTicket returnTicket;
inline bool rememberOrigin(ReturnTicket& ticket,uint64_t epoch) {
    ticket={};
    std::lock_guard source(gate);
    if(!epoch || host!=epoch || !last.device || last.readOnly || !same(identity,lease.id) ||
       last.generation!=g_hidResolveCacheGeneration || last.power!=lease.power)return false;
    ticket={epoch,last.generation,lease.power,lease.intent,0,0,last.device};
    return ticket.sameContext(epoch);
}
inline bool currentReturn(const ReturnTicket& ticket,uint64_t epoch) {
    if(!ticket.sameContext(epoch) || !ticket.ackRevision || !visibilityVerified || attached ||
       draining || !currentCandidate(lease))return false;
    std::lock_guard source(gate);
    return ticket.matchesFrame(last,identity) && last.revision==ticket.ackRevision &&
        virtualCurrent(last.revision,last.tick,GetTickCount64());
}
inline void transition(const char* phase,uint64_t epoch) noexcept {
    try{appendNativeLifecycleLog("sony-dual-virtual",{{"phase",phase},{"epoch",epoch},
        {"feedbackBound",attached.load()},{"configurationVerified",visibilityVerified.load()},
        {"cycle",false},{"physicalEffectProven",false}});}catch(...){}
}
inline bool suspendLocked(uint64_t epoch) {
    if(!epoch || host!=epoch || !visibilityVerified.exchange(false))return false;
    virtualRevision=0;
    surfaceGate.reset();
    triggerGate={};
    motion::session.clock={};
    const bool origin=rememberOrigin(returnTicket,epoch);
    bool closed=false;
    {
        std::lock_guard output(ioGate);
        const bool wasAttached=attached && writer.epoch==epoch;
        closeLocked();
        closed=wasAttached && !writer.failed && !writer.io.closing && !writer.state.owned &&
            !writer.state.motor && writer.completed==writer.reports;
        if(!origin || !closed)returnTicket={};
        closed=closed && writer.intent==lease.intent && writer.power==lease.power &&
            writer.pid==lease.id.productId && writer.link==lease.id.dualLink;
    }
    reader::stop(epoch);
    transition("visibility-suspended",epoch);
    return closed;
}
template<class Current,class Snapshot,class Reopen>
inline void reconcile(uint64_t epoch,bool intact,Current current,Snapshot snapshot,Reopen reopen) {
    if(!epoch || epoch!=host)return;
    if(!intact){suspendLocked(epoch);return;}
    auto& t=returnTicket;
    if(t.epoch && !t.sameContext(epoch))t={};
    const bool resuming=!visibilityVerified;
    if(!resuming && !currentReturn(t,epoch))return;
    if(!current())return;
    HidHideVisibilitySnapshot view;
    if(!snapshot(view) || !current() ||
       !proof(lease,g_hidHideVisibilityJournal,view,g_inputHostRunId,W2U(hidHideCurrentModulePath()))) {
        suspendLocked(epoch);return;
    }
    if(resuming) {
        if(t.epoch){t.after=GetTickCount64();t.ackRevision=0;}
        visibilityVerified=true;
        transition("visibility-reverified",epoch);
        return;
    }
    // One attempt only, on the original handle and topology. Never allow
    // another pad, an earlier partial write or a new Host to inherit it.
    if(!currentReturn(t,epoch))return;
    const auto held=std::exchange(t,ReturnTicket{});
    const bool rebound=reopen(held);
    transition(rebound?"feedback-restored":"feedback-restore-refused",epoch);
}
inline bool hostCurrentLocked(uint64_t epoch,uint64_t power,uint64_t intent) {
    return epoch==host && epoch==g_inputHostEpoch && epoch==g_inputHostEpochMirror &&
        g_inputHostProcess && g_inputHostPrepared && g_inputHostNeutralized && !g_inputHostTransportFault &&
        g_inputHostRequestedPersonaMatchesBound && !g_inputHostPowerAdmissionRevoked &&
        g_realStickTest.virtualTargetEnabled && !g_externalPriorityVirtualSuspended &&
        !g_inputHostVirtualIntentWriters && intent==g_inputHostVirtualIntentRevision &&
        power==currentPowerGeneration() && !inputHostExitFenceRaised() && !physicalReleaseWindowActive() &&
        g_inputReady && !g_inputCaptureStop && !g_exitRequested && hardwareWriteAllowed() &&
        g_powerLifecycle.load()==PowerLifecycle::Ready && !g_sleepPowerDispatch.pendingSuspend() &&
        std::string_view(inputHostBoundOrCurrentPersona())=="dualsense-edge";
}
inline void reconcileLocked(uint64_t epoch,bool intact) {
    const auto current=[&] { return hostCurrentLocked(epoch,lease.power,lease.intent); };
    reconcile(epoch,intact,current,[](auto& view){return hidHideCaptureVisibilitySnapshotViaPipe(view);},
        [&](const ReturnTicket& held){
            return reader::resolveExact(lease.id) && current() && currentReturn(held,epoch) && bind(lease);
        });
}
}
