#pragma once
// Sony-only desktop authorization. No native XUSB request, loan, fake slot
// or port cycle. Only the policy owner requests; the existing Sony lifecycle
// worker verifies and returns the HID. No device I/O on the mapper or BUS.
namespace ymcc::sonydual::foreground {
inline bool source(uint64_t,HidHidePhysicalIdentity*);
inline bool exact(const HidHidePhysicalIdentity&);
}
namespace ymcc::sonydual::desktop {
struct Context {
    uint64_t safety,boundary,focus;
};
inline Context context() noexcept;
struct Ticket {
    const uint64_t revision,power=currentPowerGeneration(),policy=g_externalPriorityRevision.load(),
        intent=g_inputHostVirtualIntentRevision.load(),suspend=g_sharedPowerSuspendSerial.load(),started=GetTickCount64();
    const unsigned topology=g_xinputTopologyEpoch.load(),identity=g_xinputSlotIdentityEpoch.load();
    const int mode=g_mousePolicyMode.load();
    const Context stamp=context();
    std::atomic<uint64_t> after{},expires{},claimed{};
    std::atomic<bool> failed{};
    bool claimObserved{}; // lifecycle worker only
    explicit Ticket(uint64_t rev):revision(rev){}
};
using Request=std::shared_ptr<Ticket>;
inline std::atomic<Request> pending;
inline std::atomic<bool> owing{};
inline bool eligible(uint64_t revision) {
    return revision && revision==publishedRevision && g_externalPriorityPolicyEnabled &&
        !externalPriorityOwnsNativeInput() && g_desktopMouseBackendSelected && g_mousePolicyMode &&
        !host && !g_desktopMouseTakeover.view().owned() && !g_realStickTest.virtualTargetEnabled &&
        !g_inputHostVirtualIntentWriters && !g_inputHostPowerAdmissionRevoked && g_inputReady &&
        !g_inputCaptureStop && !g_exitRequested && !g_sleepPowerDispatch.pendingSuspend() &&
        g_powerLifecycle.load()==PowerLifecycle::Ready && nativeDesktopMouseSupported();
}
inline bool sameSession(const Ticket& t) {
    const auto live=context();
    return eligible(t.revision) && t.power==currentPowerGeneration() && t.policy==g_externalPriorityRevision &&
        t.intent==g_inputHostVirtualIntentRevision && t.suspend==g_sharedPowerSuspendSerial && t.mode==g_mousePolicyMode &&
        t.topology==g_xinputTopologyEpoch && t.identity==g_xinputSlotIdentityEpoch &&
        t.stamp.safety==live.safety && t.stamp.boundary==live.boundary &&
        (t.claimed || t.stamp.focus==live.focus);
}
inline bool independent() {
    return !g_nativeDesktopMouseRequest.load() && !g_nativeDesktopMouseRefreshed.load() &&
        !(g_nativeDesktopMouseVisibilityEpoch.load()&1);
}
inline bool current(const Request& t) {
    return t && !t->failed && t==pending.load() && sameSession(*t) && independent();
}
inline uint64_t preferred() {
    const auto rev=publishedRevision.load();
    if(!eligible(rev))return 0;
    const auto t=pending.load();
    if(t && sameSession(*t))return !t->failed && foreground::source(rev,nullptr)?rev:0;
    HidHidePhysicalIdentity id;
    return foreground::source(rev,&id) && foreground::exact(id)?rev:0;
}
inline void withdraw() {pending.store({});}
inline bool begin(uint64_t revision) {
    if(!revision || preferred()!=revision || g_nativeDesktopMouseRequest.load())return false;
    auto t=pending.load();
    if(!t || !sameSession(*t))pending.store(std::make_shared<Ticket>(revision));
    return true;
}
inline void revoke(const Request& t,bool failed=false) {
    if(!t)return;
    t->expires=0;t->claimed=0;
    if(failed)t->failed=true;
    else if(!t->failed) {auto expected=t;pending.compare_exchange_strong(expected,{});}
    nativeDesktopMouseInputChanged();
}
inline bool ready(const Request& t) {
    if(!owing || !current(t))return false;
    const auto after=t->after.load();
    if(!after)return false;
    std::lock_guard lock(gate);
    const auto now=GetTickCount64();
    return now<t->expires.load() && last.device && !last.readOnly && last.revision==t->revision && last.tick>after &&
        last.tick<=now && now-last.tick<=100 && fresh(last,now,g_hidResolveCacheGeneration.load(),t->power) &&
        sleeppower::powerObservationCurrent(&readSharedSystemPower,last.publication);
}
inline int state() {
    if(!owing && (!publishedRevision.load() || !g_externalPriorityPolicyEnabled))return 0;
    const auto t=pending.load();
    if(t && ready(t))return 2;
    return owing || preferred()?1:0;
}
inline bool claim() {
    const auto t=pending.load();
    if(!ready(t))return false;
    t->claimed=GetTickCount64();
    return ready(t);
}
inline bool allows(bool sony,uint64_t revision) {
    if(!owing.load())return !sony;
    const auto t=pending.load();
    if(!t || !t->claimed)return false;
    return sony && revision==t->revision && current(t) && GetTickCount64()<t->expires.load();
}
}
