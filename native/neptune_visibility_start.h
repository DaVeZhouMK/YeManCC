#pragma once

namespace neptuneVisibility {
// Called only at HELLO, before PREPARE, with HostMx held. No late-hide,
// button, timer or retry path can issue this refresh.
static bool owned(const HidHideVisibilitySnapshot& readback) {
    const auto& j=g_hidHideVisibilityJournal;
    const auto& p=j.physical;
    if(!inputHostNeptuneJournalLocked() || j.transactionId!=g_inputHostRunId ||
       !p.deviceInstanceId.starts_with("HID\\VID_28DE&PID_1205&MI_02\\") ||
       p.sourcePath.empty() || p.sourcePath!=j.physicalSources.front().sourcePath ||
       !hidHideContainsPath(j.hiddenByUs,p.deviceInstanceId) ||
       !hidHideContainsPath(j.hiddenByUs,p.baseContainerDeviceInstanceId))return false;
    return readback.valid && readback.cloaking && hidHideInverseApplicationListState(readback.inverseRaw)=="off" &&
        hidHideContainsPath(readback.applications,W2U(hidHideCurrentModulePath())) &&
        hidHideContainsPath(readback.hidden,p.deviceInstanceId) &&
        hidHideContainsPath(readback.hidden,p.baseContainerDeviceInstanceId);
}
struct Witness {
    HANDLE file=INVALID_HANDLE_VALUE;
    unsigned long long busy{};
    bool releaseFile() {
        watching=nullptr;
        if(file!=INVALID_HANDLE_VALUE && !CloseHandle(file))return false;
        file=INVALID_HANDLE_VALUE;
        return true;
    }
    ~Witness() {
        (void)releaseFile();
        // A slotless Neptune cannot generate an XInput controller-wake.
        if(busy)hidHideCycleClearBusy("neptune-handoff-finished",busy);
    }
    bool arm(const std::string& path) {
        file=CreateFileW(U2W(path).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
            nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(file==INVALID_HANDLE_VALUE || !matches(file) || !HidD_FlushQueue(file))return false;
        std::lock_guard lock(ns::gate);
        if(!ns::source || ns::ambiguous ||
           hidHideUpper(ns::sourcePath)!=hidHideUpper(path))return false;
        watching=ns::source;
        return true;
    }
    bool disconnected() const {
        if(!watching.load())return true;
        if(HidD_FlushQueue(file))return false;
        const auto error=GetLastError();
        return error==ERROR_DEVICE_NOT_CONNECTED || error==ERROR_NO_SUCH_DEVICE ||
               error==ERROR_DEVICE_REMOVED || error==ERROR_INVALID_HANDLE;
    }
};

static bool rediscovered(const HidHidePhysicalIdentity& original) {
    std::vector<HidHidePhysicalIdentity> found;
    if(!hidHideResolvePhysicalIdentities(found))return false;
    bool exact=false;
    for(const auto& p:found) {
        if(!ns::collection(p.vendorId,p.productId,p.usagePage,p.usage))continue;
        if(exact || !p.resolved || p.deviceInstanceId!=original.deviceInstanceId ||
           p.baseContainerDeviceInstanceId!=original.baseContainerDeviceInstanceId ||
           hidHideUpper(p.sourcePath)!=hidHideUpper(original.sourcePath))return false;
        exact=true;
    }
    return exact;
}

static bool supportedTarget(const std::string& persona) noexcept {
    return persona=="elite" || persona=="dualsense-edge";
}
static bool beforeTarget(uint64_t ticket,uint64_t intent,const std::string& persona) {
    if(!supportedTarget(persona))return false;
    const auto start=inputHostStartProtectionNow();
    const auto epoch=g_inputHostEpoch,power=g_inputHostBoundPowerGeneration;
    const auto pad=g_hidHideVisibilityJournal.physical;
    const auto requestPower=t_inputHostRequestPower;
    const auto current=[&]() -> uint64_t {
        const auto now=inputHostStartProtectionNow();
        const auto view=g_virtualStartProtection.view(now);
        if(!requestPower || !requestPower->current() || now<start || !ticket ||
           view.requestId!=ticket || !view.locked || view.persona!=persona ||
           g_inputHostVirtualIntentWriters.load() || g_inputHostVirtualIntentRevision.load()!=intent ||
           inputHostConfiguredPersona()!=persona || !g_realStickTest.virtualTargetEnabled ||
           !g_inputHostHello || g_inputHostPrepared || g_inputHostPrepareMayHaveReachedHost ||
           g_inputHostActive || g_inputHostEpoch!=epoch || currentPowerGeneration()!=power ||
           !g_inputHostProcess || WaitForSingleObject(g_inputHostProcess,0)!=WAIT_TIMEOUT ||
           g_inputHostPowerAdmissionRevoked || !hardwareWriteAllowed() || !g_inputReady ||
           g_inputCaptureStop || g_exitRequested || inputHostExitFenceRaised() ||
           g_externalPriorityVirtualSuspended.load())return 0;
        const auto deadline=g_inputHostSwitchRecoveryStartDeadline;
        return deadline ? (now>=deadline?0:(std::min)(deadline-now,view.remainingMs)) : view.remainingMs;
    };
    Witness witness;
    bool detached=false;
    const auto finish=[&](const char* reason,bool accepted) {
        appendNativeLifecycleLog("hidhide.neptune-refresh",{
            {"requestId",ticket},{"epoch",epoch},{"persona",persona},{"reason",reason},{"admitted",accepted},
            {"cycleAcknowledged",witness.busy!=0},{"oldSourceDetached",detached},
            {"sharedReader",directSource()},{"elapsedMs",inputHostStartProtectionNow()-start},
            {"steamVisibility","unverified"}});
        return accepted;
    };
    // Do not reset the USB composite for a cold launch without Steam or while
    // handing the already isolated physical reader to a successor persona.
    if(g_steamSettingsObserver.steamPresence()!=1)return finish("steam-not-observed",true);
    HidHideVisibilitySnapshot snapshot;
    if(!current()){
        const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
        if(!ticket || view.requestId!=ticket || !view.locked || view.persona!=persona)
            return finish("preflight-ticket-retired",false);
        if(g_inputHostVirtualIntentWriters.load() || g_inputHostVirtualIntentRevision.load()!=intent)
            return finish("preflight-intent-retired",false);
        if(!requestPower || !requestPower->current() || currentPowerGeneration()!=power || g_inputHostPowerAdmissionRevoked)
            return finish("preflight-power-retired",false);
        return finish("preflight-host-or-deadline-retired",false);
    }
    if(!hidHideCaptureVisibilitySnapshotViaPipe(snapshot) || !owned(snapshot))
        return finish("preflight-ownership-unproven",false);
    // The pre-cloak transaction can stall the BUS longer than maxAgeMs.
    // Drain only our existing read, never accept its stale completion or
    // extend the original deadline. pump() flushes an expired queue first.
    const auto resume=inputHostStartProtectionNow();
    for(unsigned attempt=0;attempt<16 && work && directSource() && !ns::online();++attempt) {
        const auto left=current(),now=inputHostStartProtectionNow();
        if(!left || now<resume || now-resume>=80)break;
        pump();
        if(!ns::online() && left>4)Sleep(4);
    }
    if(!current() || !ns::keepRawSourceOnHide(g_hidHideVisibilityJournal.physicalSources))
        return finish("preflight-source-unproven",false);
    if(isolatedSource())return finish("physical-lease-held",current()!=0);
    if(!witness.arm(pad.sourcePath))return finish("preflight-witness-unproven",false);
    // A cold OFF reader can see the same pad as Steam. Retire its pending
    // read before cycling; the independent witness still observes detach.
    if(directSource() && !stop()) {
        for(int i=0;i<12 && work && current();++i){Sleep(5);pump();}
        if(work)return finish("native-reader-retiring",false);
    }
    const char* phase=persona=="elite"?"neptune-elite-hide":"neptune-ps5-hide";
    hidHideCycleClearBusyIfStale(phase);
    const auto remaining=current();
    if(!remaining || !watching.load() || !hidHideCycleInstance(U2W(pad.baseContainerDeviceInstanceId),
       phase,static_cast<DWORD>((std::min)(remaining,uint64_t{5000})),&witness.busy))
        return finish("refresh-not-confirmed",false);
    g_hidHideVisibilityJournal.neptuneRefreshAcknowledged=true;
    const auto issued=inputHostStartProtectionNow();
    bool verified=false;
    uint64_t firstTick=0,firstRevision=0;
    const char* failure="old-handle-still-live";
    while(const auto left=current()) {
        const auto now=inputHostStartProtectionNow();
        if(now<issued || now-issued>=2500)break;
        if(!detached && witness.disconnected()) {
            // Do not hold the removed collection open while waiting for its
            // replacement. The busy token, not this file, owns the transaction.
            if(!witness.releaseFile())return finish("old-handle-close-failed",false);
            detached=true;
            std::lock_guard lock(neptuneIngress::writer);
            neptuneIngress::detachedAt=GetTickCount64();
            ns::invalidate();
            neptuneShortcut::retire();
            hidHideInvalidateRawInputIdentityCache(persona=="elite"?"neptune-elite-handoff":"neptune-ps5-handoff");
            failure="physical-interface-not-returned";
        }
        if(detached && !verified) {
            // Probe the single pinned path, not a discovery scan on each wake.
            HANDLE h=CreateFileW(U2W(pad.sourcePath).c_str(),0,FILE_SHARE_READ|FILE_SHARE_WRITE,
                nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(h!=INVALID_HANDLE_VALUE) {
                CloseHandle(h);
                if(!rediscovered(pad) || !current())return finish("physical-identity-changed",false);
                verified=true;
                failure="fresh-neptune-report-missing";
                if(!ns::online())(void)bind(pad.sourcePath,power);
            }
        }
        if(verified) {
            pump();
            const auto live=ns::read(GetTickCount64(),power,g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load());
            // A single buffered report is not continuity. Require a second
            // capture on a later queue boundary of this same source revision.
            if(live.revision && live.revision!=firstRevision) {
                firstRevision=live.revision;firstTick=live.tick;
            } else if(live.revision && live.tick>firstTick) {
                if(!current() || !hidHideCaptureVisibilitySnapshotViaPipe(snapshot) || !owned(snapshot) || !current())
                    return finish("post-refresh-readback-unproven",false);
                pump();
                const auto selected=ns::selection();
                if(selected.revision==firstRevision &&
                   ns::selectExact(selected,g_hidHideVisibilityJournal.physicalSources) && current()) {
                    confirmIsolated(selected.revision);
                    return finish("fresh-same-collection",true);
                }
            }
        }
        const auto waitBudget=current();
        if(!waitBudget)break;
        Sleep(static_cast<DWORD>((std::min)({waitBudget,left,uint64_t{16}})));
    }
    return finish(current()?failure:"start-retired",false);
}
// 00:36 JUPITER: Steam had opened 15 after an unhide, but the next YMCC
// process registered Raw Input without ever seeing MI_02. A native-mode read
// is not proof of a successful hide. Do not touch HidHide or cycle on OFF.
static bool nativeAvailable() {
    std::lock_guard lock(ns::gate);
    return !ns::ambiguous && !ns::source;
}
static void recoverNative(uint64_t power,uint64_t raw,uint64_t intent) {
    const auto eligible=[&] {
        return !work && !g_inputCaptureStop && !g_exitRequested && !g_externalPriorityVirtualSuspended &&
            !g_inputHostVirtualIntentWriters && g_inputHostVirtualIntentRevision.load()==intent &&
            g_hidResolveCacheGeneration.load()==raw && power && power==currentPowerGeneration() &&
            g_powerLifecycle.load()==PowerLifecycle::Ready && ns::chassis() && nativeAvailable();
    };
    if(!eligible())return;
    // The same resolver enforces local PCI -> USB ancestry, 65 bytes, and
    // excludes virtual USB/IP. Enumeration is cold work on the serial worker.
    std::vector<HidHidePhysicalIdentity> found;
    if(!hidHideResolvePhysicalIdentities(found))return;
    const HidHidePhysicalIdentity* exact=nullptr;
    for(const auto& p:found) {
        if(!ns::collection(p.vendorId,p.productId,p.usagePage,p.usage))continue;
        if(exact || !p.resolved || p.sourcePath.empty() ||
           !p.deviceInstanceId.starts_with("HID\\VID_28DE&PID_1205&MI_02\\") ||
           !p.baseContainerDeviceInstanceId.starts_with("USB\\VID_28DE&PID_1205\\"))return;
        exact=&p;
    }
    if(!exact)return;
    std::unique_lock host(g_inputHostMx,std::try_to_lock);
    if(!host || g_hidHideVisibilityJournal.active || g_inputHostProcess || !eligible())return;
    const bool bound=bind(exact->sourcePath,power);
    appendNativeLifecycleLog("hidhide.neptune-native-reader",{{"bound",bound},{"rawGeneration",raw},
        {"power",power},{"reason","raw-source-missing"},{"visibilityChanged",false}});
}
// A late device can arrive after all three cold probes, on the same power.
// A real arrival or a new output intent grants one coalesced follow-up, not
// three more scans. Invalidating the resolver cache alone is not an arrival.
static std::atomic<uint64_t> nativeArrival{0};
static void arrived() noexcept {nativeArrival.fetch_add(1,std::memory_order_release);}
struct DiscoveryBudget {
    uint64_t power{},lastArrival{},lastIntent{};
    unsigned attempts{};
    bool request(uint64_t next,bool missing,uint64_t arrival,uint64_t intent) {
        if(!next)return false;
        if(power!=next || !missing){power=next;attempts=0;}
        const bool changed=arrival!=lastArrival || intent!=lastIntent;
        lastArrival=arrival;lastIntent=intent;
        if(!missing)return false;
        if(attempts>=3)return changed;
        ++attempts;
        return true;
    }
};
static void checkNative() {
    // Serialized 1s BUS statistics boundary, no new timer or per-key probe.
    static DiscoveryBudget budget;
    static bool retryAdmission=false;
    const auto power=currentPowerGeneration();
    // The serial worker rejects a live Host. Do not spend the OFF edge
    // against a predecessor which has not even released the reader yet.
    if(!power || g_inputHostEpochMirror.load(std::memory_order_acquire))return;
    const uint64_t intent=g_inputHostVirtualIntentRevision.load();
    const bool missing=!work && nativeAvailable();
    const bool due=budget.request(power,missing,nativeArrival.load(std::memory_order_acquire),intent);
    const bool retry=retryAdmission;
    retryAdmission=false;
    if(!due && !(retry && missing))return;
    const uint64_t raw=g_hidResolveCacheGeneration.load();
    // A rejected queue submission is not a scan. Allow one later boundary
    // to submit fresh context; no stored callback or unbounded retry loop.
    if(!gamepadSerialSubmitCurrentPower([=]{recoverNative(power,raw,intent);}))retryAdmission=due;
}
} // namespace neptuneVisibility
