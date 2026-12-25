#pragma once
#include "sony_dual_desktop.h"
// Only the existing capture lifecycle worker (or final cleanup) owns the
// lease under HostMx. UI publishes a revision, never a device path or I/O.
namespace ymcc::sonydual::foreground {
inline std::atomic<uint64_t> demand{},heartbeat{};
inline std::atomic<bool> outstanding{};
inline void withdraw() noexcept { demand.store(0,std::memory_order_release); }
inline void observe(uint64_t revision,bool ordinary,uint64_t now) noexcept {
    if(!ordinary || !revision){withdraw();return;}
    heartbeat.store(now,std::memory_order_release);
    demand.store(revision,std::memory_order_release);
}
inline bool recent(uint64_t revision,uint64_t now) {
    if(!revision || demand.load()!=revision || publishedRevision.load()!=revision)return false;
    const auto at=heartbeat.load();
    return at && at<=now && now-at<=350;
}
inline std::atomic<uint64_t> disabledCommits{};
inline void disabledPublished() noexcept {
    // Only at successful return of an explicit disabled publication. Count
    // separately from both intent edges; an aborted or overlapping update
    // cannot account for the intervening revisions.
    if(outstanding && !host && g_inputHostVirtualIntentWriters==1 &&
       !InputHostVirtualIntentMutation::lightWriters)
        disabledCommits.fetch_add(1,std::memory_order_release);
}
inline OffStamp stamp(uint64_t revision,uint64_t intent) {
    return {revision,intent,disabledCommits.load(),InputHostVirtualIntentMutation::lightRevision.load(),
            g_externalPriorityRevision.load(),g_sharedPowerSuspendSerial.load()};
}
inline Continuation OffStamp::check(uint64_t source,uint64_t next,uint64_t now) const {
    using Mutation=InputHostVirtualIntentMutation;
    if(!revision || source!=revision || !outstanding || host || !recent(revision,now) ||
       !g_controllerFrontendIsolationEnabled || policy!=g_externalPriorityRevision ||
       suspend!=g_sharedPowerSuspendSerial || g_externalPrioritySourceMask ||
       g_externalPriorityVirtualSuspended || g_inputHostPowerAdmissionRevoked ||
       g_inputCaptureStop || g_exitRequested || !g_inputReady || inputHostExitFenceRaised() ||
       g_powerLifecycle.load()!=PowerLifecycle::Ready || g_sleepPowerDispatch.pendingSuspend() ||
       Mutation::lightWriters || transition!=Mutation::lightRevision || next<intent)
        return Continuation::retire;
    if(g_inputHostVirtualIntentWriters)return Continuation::wait;
    const auto done=disabledCommits.load();
    const auto edges=next-intent;
    return edges && !(edges&1) && done>=commits && done-commits==edges/2 &&
        next==g_inputHostVirtualIntentRevision && !g_inputHostVirtualIntentWriters &&
        transition==Mutation::lightRevision && !Mutation::lightWriters ?
        Continuation::resume:Continuation::retire;
}
inline bool exact(const HidHidePhysicalIdentity& id) {
    char family[48]{};
    sprintf_s(family,id.dualLink==Link::bluetooth?"_VID&0002054C_PID&%04X":"VID_054C&PID_%04X",
        static_cast<unsigned>(id.productId));
    const auto instance=hidHideUpper(id.deviceInstanceId);
    const auto root=hidHideUpper(id.baseContainerDeviceInstanceId);
    const auto model=[&](const std::string& path) {
        const auto first=path.find('\\');
        if(first==std::string::npos)return false;
        const auto hardware=path.substr(first+1,path.find('\\',first+1)-first-1);
        const auto index=hardware.find(family);
        if(index==std::string::npos)return false;
        const auto after=index+strlen(family);
        return (after==hardware.size() || hardware[after]=='&') &&
            (id.dualLink==Link::usb ? index==0 : hardware.starts_with("{00001124-0000-1000-8000-00805F9B34FB}"));
    };
    return id.resolved && supported(id.vendorId,id.productId,id.usagePage,id.usage) && model(instance) && model(root) &&
        (id.dualLink==Link::usb || id.dualLink==Link::bluetooth) &&
        !id.sourcePath.empty() && !hidHideIsVirtualIdentity(id.deviceInstanceId,id.baseContainerDeviceInstanceId) &&
        targetReturn::detail::instance(id.deviceInstanceId) && targetReturn::detail::instance(id.baseContainerDeviceInstanceId) &&
        instance.starts_with("HID\\") &&
        root.starts_with(id.dualLink==Link::usb?"USB\\":"BTHENUM\\");
}
inline bool configured(const HidHideVisibilitySnapshot& s,const std::string& app) {
    return s.valid && s.cloaking && !app.empty() && hidHideInverseApplicationListState(s.inverseRaw)=="off" &&
        hidHideContainsPath(s.applications,app);
}
inline bool clearBefore(const HidHideVisibilitySnapshot& s,const HidHidePhysicalIdentity& id,const std::string& app) {
    return exact(id) && configured(s,app) && !hidHideContainsPath(s.hidden,id.deviceInstanceId) &&
        !hidHideContainsPath(s.hidden,id.baseContainerDeviceInstanceId);
}

// A separate exclusive file, never a GPD/MSI/virtual-target duty. The path
// to unhide comes ONLY from a resolved Sony report, never from file content.
struct Marker {
    HANDLE file=INVALID_HANDLE_VALUE;
    ~Marker(){drop();}
    void drop() {
        if(file!=INVALID_HANDLE_VALUE)CloseHandle(file);
        file=INVALID_HANDLE_VALUE;
    }
    bool erase() {
        FILE_DISPOSITION_INFO info{TRUE};
        if(file==INVALID_HANDLE_VALUE || !SetFileInformationByHandle(file,FileDispositionInfo,&info,sizeof(info)))return false;
        drop();return true;
    }
    static std::wstring path() {
        return (fspath::path(yemancc_data_dir())/L"controller-return"/L"sony-dual-foreground.json").wstring();
    }
    bool open(bool create,const std::wstring& raw) {
        if(file!=INVALID_HANDLE_VALUE)return false;
        std::wstring p;
        if(!targetReturn::fileDetail::normalize(raw,p))return false;
        if(create) {
            std::error_code ec;
            fspath::create_directories(fspath::path(p).parent_path(),ec);
            if(ec)return false;
        }
        DWORD error{};bool invalid=false;
        if(!targetReturn::fileDetail::parents(p,error,invalid))return false;
        file=CreateFileW(p.c_str(),GENERIC_READ|GENERIC_WRITE|DELETE,0,nullptr,create?CREATE_NEW:OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        return file!=INVALID_HANDLE_VALUE;
    }
    static std::string record(const HidHidePhysicalIdentity& id,const std::string& machine,
                              const targetReturn::ProcessIdentity& owner) {
        return json{{"schema",1},{"machine",machine},{"pid",owner.pid},{"birth",owner.creationTime},
            {"product",id.productId},{"path",id.sourcePath},{"instance",id.deviceInstanceId},
            {"root",id.baseContainerDeviceInstanceId},{"beforeHidden",false}}.dump();
    }
    bool reserve(const HidHidePhysicalIdentity& id,const std::wstring& raw) {
        const auto machine=inputHostTargetReturnMachineBinding();
        const auto owner=targetReturn::process::capture(GetCurrentProcess());
        if(!owner || !machine.starts_with("windows-machine-guid:") || !exact(id))return false;
        const auto body=record(id,machine,*owner);
        if(body.size()>8192 || !open(true,raw))return false;
        DWORD count{};
        if(WriteFile(file,body.data(),static_cast<DWORD>(body.size()),&count,nullptr) &&
           count==body.size() && FlushFileBuffers(file))return true;
        erase();drop();return false;
    }
    bool recover(const HidHidePhysicalIdentity& id,const std::wstring& raw) {
        if(!exact(id) || !open(false,raw))return false;
        try {
            BY_HANDLE_FILE_INFORMATION metadata{};DWORD error{},count{};
            char data[8192];
            if(targetReturn::fileDetail::info(file,metadata,error) && !metadata.nFileSizeHigh &&
               metadata.nFileSizeLow && metadata.nFileSizeLow<=sizeof(data) &&
               ReadFile(file,data,metadata.nFileSizeLow,&count,nullptr) && count==metadata.nFileSizeLow) {
                auto j=json::parse(data,data+count);
                const auto machine=inputHostTargetReturnMachineBinding();
                targetReturn::ProcessIdentity owner{j.at("pid").get<uint32_t>(),j.at("birth").get<std::string>()};
                if(machine.starts_with("windows-machine-guid:") && targetReturn::detail::process(owner) &&
                   record(id,machine,owner)==std::string_view(data,count) &&
                   targetReturn::process::probeRecordedOwner(owner).state==targetReturn::process::State::Dead)return true;
            }
        }catch(...){}
        drop();return false;
    }
};
struct Lease {
    HidHidePhysicalIdentity id;
    uint64_t revision{},retryAt{},checkAt{},lastAttempt{},attemptedRevision{},power{},intent{};
    bool owed{},confirmed{},readerTried{};
    OffStamp ordinary{};
    uint64_t pausedAt{},settingsKept{};
    // Only an unreadable initial inventory can leave this opportunity.
    // It carries no ownership or permission to replay a visibility write.
    uint64_t unreadableAt{},probeGeneration{};
    bool rechecking{};
    desktop::Request mouse; // null for the original UI lease
};
inline Lease lease;
inline Marker marker;
struct Port {
    bool snapshot(HidHideVisibilitySnapshot& s) const {return msiNativeForegroundSnapshot(s) && s.valid;}
    bool write(const HidHidePhysicalIdentity& id,bool hide) const {
        return exact(id) && msiNativeForegroundVisibility(U2W(id.deviceInstanceId),hide);
    }
    bool reserve(const HidHidePhysicalIdentity& id) const {return marker.reserve(id,Marker::path());}
    bool erase() const {return marker.erase();}
    void note(const char* phase,const Lease& l) const noexcept {
        try{appendNativeLifecycleLog("sony-dual-foreground",{{"phase",phase},{"productId",l.id.productId},
            {"bluetooth",l.id.dualLink==Link::bluetooth},{"revision",l.revision},{"owned",l.owed},
            {"desktopMouse",bool(l.mouse)},{"configurationVerified",l.confirmed},{"readerSessions",reader::completedSessions.load()},
            {"settingsKept",l.settingsKept},{"initialReadRecheck",l.rechecking},{"gameBlockedProven",false},{"cycle",false}});}catch(...){}
    }
};
template<class IO>
inline bool release(Lease& l,IO& io,uint64_t now) {
    if(!l.owed)return true;
    const bool first=l.retryAt==0;
    l.retryAt=now+1000;l.confirmed=false;
    HidHideVisibilitySnapshot s;
    if(!io.snapshot(s) || !s.valid)return false;
    if(hidHideContainsPath(s.hidden,l.id.deviceInstanceId)) {
        // A command exit code is not a receipt. Keep the original owner on
        // timeout, failure, or a still-hidden path, including after unplug.
        io.write(l.id,false);
        s={};
        if(!io.snapshot(s) || !s.valid || hidHideContainsPath(s.hidden,l.id.deviceInstanceId)) {
            if(first)io.note("return-pending",l);
            return false;
        }
    }
    if(!io.erase())return false;
    l.owed=false;l.retryAt=0;l.checkAt=0;
    io.note("returned",l);
    return true;
}
template<class IO,class Current>
inline bool acquire(Lease& l,IO& io,const HidHidePhysicalIdentity& id,uint64_t revision,
                    const std::string& app,uint64_t now,Current current) {
    if(l.owed || !revision || !exact(id) || !current())return false;
    l.id=id;l.revision=revision;l.lastAttempt=now;l.attemptedRevision=revision;l.readerTried=false;
    l.unreadableAt=0;
    HidHideVisibilitySnapshot before;
    const bool obtained=io.snapshot(before);
    if(!obtained || !configured(before,app)) {
        if(!obtained && !before.valid && !l.mouse && !l.rechecking && current())
            l.unreadableAt=GetTickCount64();
        io.note("configuration-unproven",l);return false;
    }
    if(!clearBefore(before,id,app)) {
        io.note("already-hidden-unowned",l);return false;
    }
    if(!current() || !io.reserve(id)) {
        io.note("not-admitted",l);return false;
    }
    l.owed=true;
    HidHideVisibilitySnapshot after;
    if(!current()) {
        // No command issued. In particular, do not reclaim a simultaneous
        // third-party hide when the original UI has already retired.
        l.owed=false;io.erase();io.note("cancelled",l);return false;
    }
    if(!io.write(id,true) || !io.snapshot(after) || !configured(after,app) ||
       !hidHideContainsPath(after.hidden,id.deviceInstanceId) ||
       (l.mouse && hidHideContainsPath(after.hidden,id.baseContainerDeviceInstanceId)) || !current()) {
        io.note("rollback",l);release(l,io,now);return false;
    }
    l.confirmed=true;l.checkAt=now+2000;
    io.note("configured",l);return true;
}
// UI runs after the ordinary source arbitration, before shortcut barriers.
// An acknowledged or pending light Steam lease keeps first choice.
inline void ui(uint64_t revision) {
    if(!revision || host.load() || g_realStickTest.virtualTargetEnabled || g_exitRequested ||
       !g_controllerFrontendIsolationEnabled.load()) {withdraw();return;}
    const auto now=GetTickCount64();
    static uint64_t probedRevision{},probedAt{};
    if(probedRevision==revision && now>=probedAt && now-probedAt<32)return;
    probedRevision=revision;probedAt=now;
    observe(revision,msiNativeForegroundUiEligible(),now);
}
inline bool source(uint64_t revision,HidHidePhysicalIdentity* selected=nullptr) {
    Frame f;
    {
        std::lock_guard lock(gate);
        if(!revision || revision!=last.revision || !last.device || last.link!=identity.dualLink ||
           last.pid!=identity.productId || !fresh(last,GetTickCount64(),g_hidResolveCacheGeneration.load(),currentPowerGeneration()))return false;
        f=last;
        if(selected)*selected=identity;
    }
    return sleeppower::powerObservationCurrent(&readSharedSystemPower,f.publication);
}
inline bool canEnter(uint64_t revision,const desktop::Request& mouse={}) {
    const bool requested=mouse ? (!demand && mouse->revision==revision && desktop::current(mouse)) :
        (recent(revision,GetTickCount64()) && g_controllerFrontendIsolationEnabled.load());
    return requested && source(revision) && !host.load() && !g_inputHostProcess &&
        !g_inputHostHello && !g_inputHostPrepared && !g_inputHostActive && !g_inputHostNeutralized &&
        !g_inputHostPrepareMayHaveReachedHost && !g_inputHostReleaseQuarantined && !g_hidHideVisibilityJournal.active &&
        !g_msiSteamDeckReleaseDebt.required() && !g_psEndpointOwnership.retirementRequired() &&
        !g_inputHostPowerAdmissionRevoked && !g_inputHostVirtualIntentWriters && !g_realStickTest.virtualTargetEnabled &&
        !g_exitRequested && !g_inputCaptureStop && g_inputReady &&
        !inputHostExitFenceRaised() && hardwareWriteAllowed() && !g_sleepPowerDispatch.pendingSuspend() &&
        g_powerLifecycle.load()==PowerLifecycle::Ready && inputHostConfiguredPersona()=="disabled";
}
inline bool returnLocked() {
    if(lease.mouse && !lease.retryAt)desktop::revoke(lease.mouse);
    if(lease.readerTried)reader::stop();
    Port io;
    if(lease.owed && !release(lease,io,GetTickCount64()))return false;
    if(lease.mouse) {
        lease.mouse.reset();desktop::owing=false;
        lease.attemptedRevision=0; // UI may immediately need its own proof on the same pad
        nativeDesktopMouseRetryAvailable();
    }
    outstanding=false;return true;
}
inline void shutdown() {
    desktop::withdraw();
    withdraw();
    if(!outstanding.load())return;
    std::lock_guard lock(g_inputHostMx);
    if(!returnLocked())returnLocked();
}
inline void maintain() {
    static uint64_t examined{},next{};
    static bool hadRequest=false;
    const auto rev=publishedRevision.load(std::memory_order_acquire);
    const auto uiRevision=demand.load(std::memory_order_acquire);
    auto mouse=!uiRevision && rev ? desktop::pending.load() : desktop::Request{};
    if(mouse && mouse->failed)mouse.reset();
    const auto requested=mouse?mouse->revision:uiRevision;
    if(!outstanding && !requested && !hadRequest && (!rev || rev==examined))return;
    const auto now=GetTickCount64();
    if(now<next && !hadRequest && !requested)return;
    if(now<next && requested)return;
    next=now+64;
    std::unique_lock lock(g_inputHostMx,std::try_to_lock);
    if(!lock || g_powerLifecycle.load()!=PowerLifecycle::Ready || g_sleepPowerDispatch.pendingSuspend() ||
       g_inputHostPowerAdmissionRevoked || !hardwareWriteAllowed())return;
    Port io;
    auto& l=lease;
    hadRequest=requested!=0;
    if(!requested){l.attemptedRevision=0;l.unreadableAt=0;}
    if(l.owed) {
        if(now<l.retryAt)return;
        // Ordinary UI may supersede this exact owned desktop hide. Never
        // expose the pad just to hide it again. New proof is required; a
        // light Steam decision, a changed pad or a stale UI must not inherit.
        if(l.mouse && uiRevision && l.confirmed && !l.retryAt && uiRevision==l.revision) {
            desktop::revoke(l.mouse);
            const auto uiCurrent=[&] {
                HidHidePhysicalIdentity id;
                return l.power==currentPowerGeneration() && l.intent==g_inputHostVirtualIntentRevision &&
                    l.mouse->suspend==g_sharedPowerSuspendSerial && canEnter(l.revision) &&
                    source(l.revision,&id) && same(l.id,id);
            };
            HidHideVisibilitySnapshot s;
            if(!uiCurrent() || !io.snapshot(s) || !configured(s,W2U(hidHideCurrentModulePath())) ||
               !hidHideContainsPath(s.hidden,l.id.deviceInstanceId) ||
               hidHideContainsPath(s.hidden,l.id.baseContainerDeviceInstanceId) || !uiCurrent()) {
                returnLocked();return;
            }
            l.mouse.reset();desktop::owing=false;
            l.ordinary=stamp(l.revision,l.intent);
            if(l.readerTried)reader::confirmUi(l.ordinary,l.id);
            l.checkAt=now+2000;
            io.note("desktop-to-ui",l);
        }
        // Never return a confirmed ordinary collection merely because an
        // unchanged, disabled target was saved. Keep both the UI heartbeat
        // and the original readback deadline. No new hide during a write.
        const auto intent=g_inputHostVirtualIntentRevision.load();
        if(!l.mouse && l.confirmed && !l.retryAt && l.power==currentPowerGeneration() &&
           (l.intent!=intent || g_inputHostVirtualIntentWriters)) {
            const auto action=l.ordinary.check(l.revision,intent,now);
            if(action==Continuation::wait && now<l.checkAt && source(l.revision)) {
                if(!l.pausedAt)l.pausedAt=now;
                if(now>=l.pausedAt && now-l.pausedAt<=100)return;
            }
            if(action==Continuation::resume) {
                l.intent=intent;
                ++l.settingsKept;
            }
        }
        l.pausedAt=0;
        const auto claim=l.mouse?l.mouse->claimed.load():0;
        const bool expired=l.mouse && (claim ?
            (!g_desktopMouseFeeding && now>claim && now-claim>250) :
            (now>l.mouse->started && now-l.mouse->started>4000));
        if(expired && !claim)l.mouse->failed=true;
        if(!l.confirmed || expired || !canEnter(l.revision,l.mouse) || l.power!=currentPowerGeneration() ||
           l.intent!=g_inputHostVirtualIntentRevision.load()) {
            returnLocked();return;
        }
        if(claim && !l.mouse->claimObserved && g_desktopMouseFeeding) {
            l.mouse->claimObserved=true;
            io.note("desktop-claimed",l);
        }
        const auto handback=l.readerTried ? reader::takeHandback(l.id,l.revision,l.power,l.intent,0,now) :
            reader::Handback{};
        if(!l.readerTried) {
            bool silent=false;
            {
                std::lock_guard sourceLock(gate);
                silent=last.revision==l.revision && !last.direct && reader::stalled(now,last.tick);
            }
            if(silent) {
                l.readerTried=true;
                const bool opened=reader::bind(l.id,l.revision,l.power,l.intent,0);
                if(opened && !l.mouse)reader::confirmUi(stamp(l.revision,l.intent),l.id);
                io.note(opened?"raw-silent-reader-opened":"raw-silent-reader-unavailable",l);
            }
        }
        if(handback || now>=l.checkAt) {
            const bool due=now>=l.checkAt;
            if(due)l.checkAt=now+2000;
            HidHideVisibilitySnapshot s;
            if(!io.snapshot(s) || !configured(s,W2U(hidHideCurrentModulePath())) ||
               !hidHideContainsPath(s.hidden,l.id.deviceInstanceId) ||
               (l.mouse && hidHideContainsPath(s.hidden,l.id.baseContainerDeviceInstanceId))) {
                if(l.mouse)l.mouse->failed=true;
                io.note("readback-lost",l);returnLocked();return;
            }
            if(due && l.mouse && l.mouse->expires)l.mouse->expires=now+3000;
            if(handback) {
                // Do not reacquire, extend or modify a hide on reader return.
                const bool opened=l.owed && l.confirmed && !l.retryAt && canEnter(l.revision,l.mouse) &&
                    l.power==currentPowerGeneration() && l.intent==g_inputHostVirtualIntentRevision &&
                    reader::bind(l.id,l.revision,l.power,l.intent,0,handback);
                if(opened && !l.mouse)reader::confirmUi(stamp(l.revision,l.intent),l.id);
                io.note(opened?"reader-after-raw":"reader-after-raw-refused",l);
            }
        }
        // A hide receipt alone cannot start the mapper. Wait for a new
        // report, including the exact read-only fallback when Raw went quiet.
        if(l.mouse && !l.mouse->expires) {
            bool resumed=false;
            {
                std::lock_guard sourceLock(gate);
                resumed=last.revision==l.revision && last.tick>l.mouse->after && last.device && !last.readOnly;
            }
            if(resumed && desktop::current(l.mouse)) {
                l.mouse->expires=now+3000;
                io.note("desktop-source-ready",l);
                nativeDesktopMouseInputChanged();
            }
        }
        return;
    }
    outstanding=false;
    if(!rev || host.load() || g_inputHostProcess || g_hidHideVisibilityJournal.active ||
       g_inputHostReleaseQuarantined || g_psEndpointOwnership.retirementRequired())return;
    if(examined!=rev) {
        HidHidePhysicalIdentity observed;
        if(!source(rev,&observed))return;
        examined=rev;
        if(marker.recover(observed,Marker::path())) {
            l.id=std::move(observed);l.revision=rev;l.owed=true;l.confirmed=false;
            outstanding=true;io.note("recover-owned",l);returnLocked();return;
        }
    }
    if(mouse) {
        const bool expired=now>mouse->started && now-mouse->started>4000;
        if(!desktop::sameSession(*mouse) || expired) {
            desktop::revoke(mouse,expired);return;
        }
        // Wait for any previous native visibility duty. Do not keep the
        // other owner's mutex over a Sony query or a visibility change.
        std::unique_lock prior(g_msiNativeForegroundMx,std::try_to_lock);
        if(!prior || g_msiNativeForegroundLease.active || !desktop::independent())return;
    }
    if(requested!=rev || !canEnter(rev,mouse) || (l.lastAttempt && now-l.lastAttempt<1000))return;
    const bool recheck=!mouse && l.attemptedRevision==rev;
    if(recheck && (!l.unreadableAt || now<l.unreadableAt || now-l.unreadableAt<1000))return;
    const auto missed=std::exchange(l.unreadableAt,0);
    HidHidePhysicalIdentity id;
    if(!source(rev,&id) || !exact(id))return;
    // Keep the failed attempt's facts across the second query. A new UI
    // heartbeat and a new report must both postdate the failure.
    const auto prior=l.ordinary;
    const auto stillCurrent=[&] {
        const auto tick=GetTickCount64();
        if(tick<missed || tick-missed>2500 || heartbeat.load()<=missed ||
           prior.revision!=rev || prior.intent!=g_inputHostVirtualIntentRevision ||
           prior.policy!=g_externalPriorityRevision || prior.suspend!=g_sharedPowerSuspendSerial ||
           prior.transition!=InputHostVirtualIntentMutation::lightRevision ||
           l.probeGeneration!=g_hidResolveCacheGeneration || g_externalPrioritySourceMask ||
           g_externalPriorityVirtualSuspended)return false;
        std::lock_guard sourceLock(gate);
        return last.revision==rev && last.tick>missed && same(id,identity);
    };
    if(recheck && (l.power!=currentPowerGeneration() || !same(l.id,id) || !stillCurrent()))return;
    l.rechecking=recheck;
    if(!recheck)l.probeGeneration=g_hidResolveCacheGeneration.load();
    l.power=currentPowerGeneration();l.intent=g_inputHostVirtualIntentRevision.load();
    l.ordinary=mouse?OffStamp{}:stamp(rev,l.intent);
    l.pausedAt=l.settingsKept=0;
    l.mouse=mouse;
    const auto current=[&]{return canEnter(rev,mouse) && l.power==currentPowerGeneration() &&
        l.intent==g_inputHostVirtualIntentRevision.load() && (!recheck || stillCurrent());};
    outstanding=true;
    if(mouse) {
        desktop::owing=true;
        l.attemptedRevision=0;
    }
    const bool acquired=acquire(l,io,id,rev,W2U(hidHideCurrentModulePath()),now,current);
    if(mouse) {
        if(acquired)mouse->after=GetTickCount64();
        else {
            l.attemptedRevision=0;
            if(!l.owed){l.mouse.reset();desktop::owing=false;}
            desktop::revoke(mouse,true);
        }
    }
    outstanding=l.owed;
}
}
