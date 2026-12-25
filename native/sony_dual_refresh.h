#pragma once
// A settings publication is a hard frame fence, not necessarily a new
// virtual target. Only the successful, contiguous Edge -> Edge path can
// propose another intent. No device operation or Host lock on that path.
namespace ymcc::sonydual::refresh {
struct Request {
    uint64_t epoch{},from{},to{},power{},generation{};
    HANDLE device{};
    unsigned attempts{};
};
inline Request pending; // gate
inline std::atomic<bool> requested{};
inline void reset() {pending={};requested=false;} // gate held
inline bool origin(const Request& t) {
    return t.epoch && t.epoch==host && t.epoch==g_inputHostEpochMirror &&
        t.power==lease.power && t.power==currentPowerGeneration() && lease.intent==t.from &&
        t.generation && t.generation==g_hidResolveCacheGeneration &&
        (!last.generation || last.generation==t.generation) && !g_externalPrioritySourceMask &&
        t.device && t.device==last.device && !last.readOnly && last.power==t.power &&
        same(identity,lease.id) && !ds4(last.pid) && last.pid==lease.id.productId &&
        last.link==lease.id.dualLink && !g_externalPriorityVirtualSuspended &&
        g_inputHostRequestedPersonaMatchesBound && !g_inputHostPowerAdmissionRevoked &&
        g_inputReady && !g_inputCaptureStop && !g_exitRequested;
}
inline void propose(uint64_t previous) {
    if(!host.load() || previous>UINT64_MAX-2)return;
    std::lock_guard lock(gate);
    if(g_inputHostVirtualIntentWriters!=1 || previous+1!=g_inputHostVirtualIntentRevision)return;
    Request t=pending;
    if(!t.epoch || t.epoch!=host || t.from!=lease.intent)
        t={host.load(),lease.intent,lease.intent,lease.power,g_hidResolveCacheGeneration.load(),last.device};
    if(t.to!=previous || !origin(t))return;
    t.to=previous+2;t.attempts=0;
    pending=t;
    virtualRevision=0;
    requested=true;
}
// Serialized Host owner. The old intent remains unusable throughout. No
// re-hide, re-creation, power change, replacement controller or old ACK.
template<class Current,class Snapshot>
inline bool renewLocked(Current current,Snapshot snapshot) {
    Request t;
    {
        std::lock_guard lock(gate);
        t=pending;
        if(!origin(t) || g_inputHostVirtualIntentWriters || t.to!=g_inputHostVirtualIntentRevision)return false;
    }
    if(!current(t))return false;
    {
        std::lock_guard lock(gate);
        if(pending.to!=t.to || !origin(t) || pending.attempts>=2)return false;
        ++pending.attempts;
    }
    HidHideVisibilitySnapshot view;
    const bool valid=snapshot(view) && proof(lease,g_hidHideVisibilityJournal,view,
        g_inputHostRunId,W2U(hidHideCurrentModulePath()));
    if(!current(t))return false;
    if(!valid) {
        // The old intent is gone, so a cleanly released writer may only
        // remember the exact origin. No ACK or write grant crosses the edit.
        if(feedback::suspendLocked(t.epoch)) {
            std::lock_guard lock(gate);
            if(origin(t) && pending.to==t.to && !g_inputHostVirtualIntentWriters &&
               t.to==g_inputHostVirtualIntentRevision)
                feedback::returnTicket={t.epoch,t.generation,t.power,t.to,0,0,t.device};
        }
        return false;
    }
    // A pending OVERLAPPED may still contain a report from before the edit.
    // Cancel through the original owner; never stamp those bytes as new.
    if(!reader::stop(t.epoch) || !current(t))return false;
    {
        std::lock_guard lock(gate);
        if(!origin(t) || pending.to!=t.to || t.to!=g_inputHostVirtualIntentRevision ||
           g_inputHostVirtualIntentWriters || last.revision>=UINT64_MAX-2)return false;
        lease.intent=t.to;
        lease.after=GetTickCount64();
        auto& resume=feedback::returnTicket;
        if(resume.sameContext(t.epoch) && resume.raw==t.device) {
            resume.after=lease.after;resume.ackRevision=0;
        } else resume={};
        virtualRevision=0;
        // The next real WM_INPUT or exact reader completion must be newer
        // than this floor. The old incarnation cannot satisfy frame/ACK gates.
        ++last.revision;
        last.generation=0;last.pad={};last.surface={};
        publishedRevision=0;
        visibilityVerified=true;
        reset();
    }
    surfaceGate.reset();
    triggerGate={};
    motion::session.clock={};
    return true;
}
inline void maintain() {
    if(!requested.load() || g_inputHostVirtualIntentWriters)return;
    static uint64_t next{};
    const auto now=GetTickCount64();
    if(now<next)return;
    std::unique_lock owner(g_inputHostMx,std::try_to_lock);
    if(!owner || !requested)return;
    next=now+500; // coalesce rapid profile changes on the lifecycle lane
    const auto current=[](const Request& t) {
        return feedback::hostCurrentLocked(t.epoch,t.power,t.to);
    };
    const bool renewed=renewLocked(current,[](auto& view){return hidHideCaptureVisibilitySnapshotViaPipe(view);});
    bool refused=false;
    if(!renewed) {
        std::lock_guard lock(gate);
        if(!g_inputHostVirtualIntentWriters && (!origin(pending) ||
           pending.to!=g_inputHostVirtualIntentRevision || pending.attempts>=2)) {
            requested=false;
            refused=true;
        }
    }
    static uint64_t logAt{};
    if((renewed || refused) && now>=logAt) {
        logAt=now+5000;
        feedback::transition(renewed?"settings-reverified":"settings-refused",host.load());
    }
}
}
