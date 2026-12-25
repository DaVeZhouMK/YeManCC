#pragma once
// The Host owns the transaction. The UI/BUS never opens, hides, or cycles a
// device, and the gamepad reader never waits for a visibility RPC.
namespace ymcc::sonydual {
struct Candidate {
    HidHidePhysicalIdentity id;
    uint64_t power{},intent{},after{};
    explicit operator bool() const { return id.dualLink!=Link::none; }
};
// Shared by the BUS hint and the worker. A DSX pre-hidden read-only sample
// can drive the UI, but is never a physical source for a virtual target.
inline bool edgeIdentityLocked() {
    return !last.readOnly && !ds4(last.pid) && identity.resolved &&
        supported(identity.vendorId,identity.productId,identity.usagePage,identity.usage) &&
        !identity.sourcePath.empty() && !identity.deviceInstanceId.empty() && !identity.baseContainerDeviceInstanceId.empty() &&
        last.pid==identity.productId && last.link!=Link::none && last.link==identity.dualLink;
}
inline Candidate candidate(std::string_view persona,bool hasPad,bool priority,bool external,uint64_t intent) {
    Candidate c;
    if(persona!="dualsense-edge" || !admitted(hasPad,priority,external) ||
       !available.load(std::memory_order_acquire) || g_externalPriorityVirtualSuspended.load())return {};
    Frame f;
    {
        std::lock_guard lock(gate);
        if(!edgeIdentityLocked())return {};
        f=last;c.id=identity;
    }
    if(!currentReport(f.revision,f.tick,GetTickCount64()))return {};
    c.power=f.power;c.intent=intent;
    return c;
}
inline bool currentCandidate(const Candidate& c) {
    if(!c || c.power!=currentPowerGeneration() || c.intent!=g_inputHostVirtualIntentRevision.load() ||
       g_externalPriorityVirtualSuspended.load() || g_inputHostVirtualIntentWriters.load())return false;
    Frame f;
    {
        std::lock_guard lock(gate);
        if(last.readOnly || !same(c.id,identity))return false;
        f=last;
    }
    return currentReport(f.revision,f.tick,GetTickCount64());
}
inline thread_local const Candidate* selecting{};
struct Selection {
    const Candidate* previous;
    explicit Selection(const Candidate& c):previous(selecting) { selecting=c?&c:nullptr; }
    ~Selection(){selecting=previous;}
};
// Same device after the hide operation, never a matching product on another port.
inline bool proof(const Candidate& c,const HidHideVisibilityJournal& j,const HidHideVisibilitySnapshot& s,
                  const std::string& run,const std::string& module) {
    return c && !run.empty() && !module.empty() && j.active && j.transactionId==run &&
        j.physicalSources.size()==1 && same(c.id,j.physical) && same(c.id,j.physicalSources.front()) &&
        j.hiddenByUs.size()==2 && hidHideContainsPath(j.hiddenByUs,c.id.deviceInstanceId) &&
        hidHideContainsPath(j.hiddenByUs,c.id.baseContainerDeviceInstanceId) && s.valid && s.cloaking &&
        hidHideInverseApplicationListState(s.inverseRaw)=="off" && hidHideContainsPath(s.applications,module) &&
        hidHideContainsPath(s.hidden,c.id.deviceInstanceId) && hidHideContainsPath(s.hidden,c.id.baseContainerDeviceInstanceId);
}
inline Candidate lease; // gate
inline std::atomic<bool> visibilityVerified{};
inline bool reader::virtualOwner(const Pin& p) {
    return p.epoch && p.epoch==host && visibilityVerified && p.raw && !p.readOnly &&
        p.power==lease.power && p.intent==lease.intent && same(p.id,lease.id) &&
        g_inputHostRequestedPersonaMatchesBound && !g_externalPriorityVirtualSuspended;
}
}

#include "sony_dual_motion.h"

namespace ymcc::sonydual {
inline SurfaceGate surfaceGate; // g_inputHostMx, like the lease lifecycle
inline uint64_t padClickHost{}; // exact prepared Host epoch, zero for legacy Hosts

// The UI's trigger threshold must not discard the first 30 steps of a
// confirmed physical L2/R2 press on the virtual Edge. Only fill the raw
// wire fields; canonical navigation, hashes and motion thresholds stay put.
struct TriggerGate {
    uint64_t epoch{},revision{};
    unsigned armed{};
    template<class Content>
    void merge(const InputFrameSubmission& f,const InputCaptureGamepadSnapshot* src,
               std::string_view persona,bool ready,uint64_t now,bool editLeft,bool editRight,Content& out) {
        if(!ready || persona!="dualsense-edge" || !motion::bound(f,now) || !motion::sameRead(f,src) ||
           !src->sonySurface.triggers.known) {*this={};return;}
        if(epoch!=f.ticket.host || revision!=src->sonyRevision) {
            epoch=f.ticket.host;revision=src->sonyRevision;armed=0;
        }
        const auto& t=src->sonySurface.triggers;
        const auto side=[&](unsigned bit,BYTE pressure,bool edited,BYTE& raw,float& analog) {
            if(edited) {armed&=~bit;return;}
            if(!(t.pressed&bit)) {
                if(!pressure)armed|=bit;
                return;
            }
            if((armed&bit) && pressure && pressure<=XINPUT_GAMEPAD_TRIGGER_THRESHOLD && !raw && analog==0.f) {
                raw=pressure;analog=pressure/255.f;
            }
        };
        side(4,t.left,editLeft,out.rawLtByte,out.ltRaw);
        side(8,t.right,editRight,out.rawRtByte,out.rtRaw);
    }
};
inline TriggerGate triggerGate; // same Host transaction as surfaceGate
template<class Pads>
inline void mergeSurface(SurfaceGate& gateState,const Surface& surface,const std::string_view persona,
                         uint64_t target,uint64_t revision,uint64_t tick,uint64_t now,bool admitted,
                         Pads& pads,unsigned& buttons) {
    const bool current=admitted && persona=="dualsense-edge" && target==host.load() &&
        target==g_inputHostEpochMirror.load() && visibilityVerified && virtualCurrent(revision,tick,now);
    gateState.merge(surface,target,revision,current,pads,buttons);
}
inline void retire() {
    if(!host.load())return;
    surfaceGate.reset();
    triggerGate={};
    motion::retire();
    reader::stop();
    std::lock_guard lock(gate);
    refresh::reset();
    host=0;virtualRevision=0;visibilityVerified=false;lease={};
}
inline bool activate(const Candidate& c) {
    HidHideVisibilitySnapshot readback;
    if(!g_inputHostEpoch || !hidHideCaptureVisibilitySnapshotViaPipe(readback) ||
       !proof(c,g_hidHideVisibilityJournal,readback,g_inputHostRunId,W2U(hidHideCurrentModulePath())))return false;
    const auto floor=GetTickCount64();
    bool attempted=false;
    // Bounded only at target construction. A pre-cloak cached report cannot
    // establish continued input; no wait or enumeration in the BUS hot path.
    do {
        if(c.power!=currentPowerGeneration() || c.intent!=g_inputHostVirtualIntentRevision.load() ||
           g_exitRequested.load() || g_inputHostPowerAdmissionRevoked.load())break;
        if(!attempted && reader::stalled(GetTickCount64(),floor)) {
            attempted=true;
            reader::bind(c.id,0,c.power,c.intent,g_inputHostEpoch);
        }
        if(attempted)reader::pump();
        if(currentCandidate(c)) {
            std::lock_guard lock(gate);
            if(last.tick>floor && same(c.id,identity) && last.generation==g_hidResolveCacheGeneration.load()) {
                lease=c;visibilityVerified=true;host=g_inputHostEpoch;
                return true;
            }
        }
        Sleep(4);
    }while(GetTickCount64()-floor<160);
    if(attempted)reader::stop();
    return false;
}
// The virtual PnP arrival can retire the pre-PREPARE raw generation.
// One delayed check per source & generation. Only a proven direct -> Raw
// handback can earn one further readback on a second silence.
// No global discovery, hide, cycle, or write is authorized by this function.
template<class Snapshot>
inline void maintainReaderWith(Snapshot snapshot) {
    const auto epoch=host.load(std::memory_order_acquire);
    if(!epoch || reader::work.load() || !visibilityVerified || !g_inputReady ||
       g_inputHostPowerAdmissionRevoked || g_exitRequested || g_inputCaptureStop)return;
    static uint64_t next{},triedEpoch{},triedGeneration{},triedRevision{};
    const auto now=GetTickCount64();
    if(now<next)return;
    next=now+64;
    const auto generation=g_hidResolveCacheGeneration.load();
    uint64_t revision{};
    {
        std::lock_guard source(gate);
        if(!last.device || last.direct || !reader::stalled(now,last.tick) || !same(identity,lease.id))return;
        revision=last.revision;
    }
    const bool tried=triedEpoch==epoch && triedGeneration==generation && triedRevision==revision;
    if(tried && !reader::yieldedAt)return;
    std::unique_lock owner(g_inputHostMx,std::try_to_lock);
    if(!owner || epoch!=host || epoch!=g_inputHostEpoch || !g_inputHostPrepared || !g_inputHostNeutralized ||
       !g_inputHostProcess || g_inputHostTransportFault || !g_inputHostRequestedPersonaMatchesBound ||
       !visibilityVerified || lease.intent!=g_inputHostVirtualIntentRevision.load() ||
       lease.power!=currentPowerGeneration() || g_inputHostVirtualIntentWriters || g_externalPriorityVirtualSuspended ||
       g_powerLifecycle.load()!=PowerLifecycle::Ready || !hardwareWriteAllowed())return;
    const auto handback=reader::takeHandback(lease.id,revision,lease.power,lease.intent,epoch,now);
    if(tried && !handback)return;
    triedEpoch=epoch;triedGeneration=generation;triedRevision=revision;
    HidHideVisibilitySnapshot s;
    const bool proven=snapshot(s) &&
        proof(lease,g_hidHideVisibilityJournal,s,g_inputHostRunId,W2U(hidHideCurrentModulePath()));
    const bool opened=proven && generation==g_hidResolveCacheGeneration.load() &&
        (!handback || (host==epoch && visibilityVerified && g_inputHostRequestedPersonaMatchesBound &&
         !g_inputHostTransportFault && !g_inputHostReleaseQuarantined && !inputHostExitFenceRaised())) &&
        reader::bind(lease.id,revision,lease.power,lease.intent,epoch,handback);
    try{appendNativeLifecycleLog("sony-dual-reader",{{"phase","late-virtual-stall"},{"readback",proven},
        {"opened",opened},{"afterRaw",bool(handback)},{"revision",revision},{"productId",lease.id.productId},
        {"completedSessions",reader::completedSessions.load()}});}catch(...){}
}
inline void maintainReader() {
    maintainReaderWith(hidHideCaptureVisibilitySnapshotViaPipe);
}
inline bool read(Frame& result) {
    if(!host.load(std::memory_order_acquire))return false;
    std::lock_guard lock(gate);
    const auto epoch=host.load();
    const auto now=GetTickCount64();
    if(last.readOnly || !epoch || !visibilityVerified.load() || epoch!=g_inputHostEpochMirror.load() || !same(identity,lease.id) ||
       lease.intent!=g_inputHostVirtualIntentRevision.load() || lease.power!=currentPowerGeneration() ||
       g_externalPriorityVirtualSuspended.load() || g_inputHostVirtualIntentWriters.load() ||
       !fresh(last,now,g_hidResolveCacheGeneration.load(),lease.power) || now-last.tick>50 ||
       !sleeppower::powerObservationCurrent(&readSharedSystemPower,last.publication))return false;
    if(lease.after && last.tick<=lease.after)return false;
    result=last;
    virtualRevision.store(last.revision,std::memory_order_release);
    return virtualCurrent(last.revision,last.tick,now);
}
}
