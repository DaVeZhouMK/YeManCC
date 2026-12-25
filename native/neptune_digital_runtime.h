#pragma once
#include "neptune_digital_table.h"
namespace neptuneDigital {
// Lock order is HostMx -> io. Never wait for a feature report under HostMx
// during play: waiting for 82 can starve the BUS longer than maxAgeMs.
// Stop revokes renewals before waiting for the one bounded in-flight owner.
static std::mutex io;
static std::atomic<bool> closing{false};
static std::unique_ptr<ymcc::neptune_source::MotorEndpoint> file;
static Duty duty;
static uint64_t epoch{},power{},intent{},sourceRevision{};
static std::string path;
static bool verified=false;
static bool transact(bool release,bool starting=false) {
    const auto current=[&]{
        if(!file || power!=currentPowerGeneration() || g_powerLifecycle.load()!=PowerLifecycle::Ready ||
           g_inputHostPowerAdmissionRevoked)return false;
        if(release)return epoch==g_inputHostEpoch && inputHostNeptuneJournalLocked() &&
            path==g_hidHideVisibilityJournal.physical.sourcePath;
        if(closing || epoch!=g_inputHostEpochMirror.load() || g_inputHostVirtualIntentWriters ||
           intent!=g_inputHostVirtualIntentRevision.load() || g_exitRequested || g_inputCaptureStop ||
           g_externalPriorityVirtualSuspended || (!starting&&!g_inputHostRequestedPersonaMatchesBound))return false;
        // After a long PREPARE the BUS may not have drained yet. Only an
        // already-owned digital duty may use the still-open, verified handle.
        if(starting&&duty.renewing)return hardwareWriteAllowed() && g_inputReady;
        const auto live=ymcc::neptune_source::selection();
        return live.revision==sourceRevision && live.path==path && !closing;
    };
    const auto send=[](BYTE type){
        BYTE report[65]={0,type};
        return HidD_SetFeature(file->handle,report,65)!=FALSE;
    };
    const auto read=[&]{
        BYTE reply[65]{};
        return send(0x82)&&HidD_GetFeature(file->handle,reply,65)?classify(reply):Table::Unknown;
    };
    return duty.update(release,read,send,current,starting);
}
static void releaseLocked() noexcept {
    closing=true;
    std::lock_guard guard(io);
    if(!file)return;
    try{
        if(duty.renewing){
            const bool restored=transact(true);
            appendNativeLifecycleLog("hidhide.neptune-digital",{{"phase","release"},{"epoch",epoch},{"verified",restored}});
        }
    }catch(...){}
    file.reset();path.clear();duty={};epoch=power=0;verified=false;
}
// Cover the PREPARE gap: on JUPITER the OS exposes Xbox about 9 s
// after cycling. Waiting for the first periodic job left both routes live.
// Called under HostMx before publication, only for the fresh owned handoff.
static void primeLocked(uint64_t expected,bool prepared) {
    namespace ns=ymcc::neptune_source;
    if(!inputHostNeptuneJournalLocked() || !g_hidHideVisibilityJournal.neptuneRefreshAcknowledged ||
       g_hidHideVisibilityJournal.transactionId!=g_inputHostRunId ||
       expected!=g_inputHostVirtualIntentRevision.load() || g_inputHostVirtualIntentWriters ||
       !g_inputHostHello || g_inputHostTransportFault || g_inputHostPowerAdmissionRevoked ||
       !hardwareWriteAllowed() || !g_inputReady || g_inputCaptureStop || g_exitRequested ||
       g_externalPriorityVirtualSuspended || g_inputHostBoundPowerGeneration!=currentPowerGeneration())return;
    std::unique_lock guard(io,std::try_to_lock);
    if(!guard)return;
    if(!file){
        const auto src=ns::selection();
        if(!src.revision || !ns::selectExact(src,g_hidHideVisibilityJournal.physicalSources))return;
        auto endpoint=std::make_unique<ns::MotorEndpoint>();
        endpoint->handle=CreateFileW(U2W(src.path).c_str(),GENERIC_READ|GENERIC_WRITE,
            FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(endpoint->handle==INVALID_HANDLE_VALUE || !neptuneVisibility::matches(endpoint->handle))return;
        closing=false;path=src.path;epoch=g_inputHostEpoch;power=src.power;sourceRevision=src.revision;
        intent=expected;file=std::move(endpoint);
    }
    if(epoch!=g_inputHostEpoch || path!=g_hidHideVisibilityJournal.physical.sourcePath || intent!=expected)return;
    verified=transact(false,true);
    appendNativeLifecycleLog("hidhide.neptune-digital",{{"phase",prepared?"prepared":"prime"},
        {"epoch",epoch},{"verified",verified}});
}
static void service(uint64_t host,uint64_t generation) {
    std::unique_lock lock(g_inputHostMx,std::try_to_lock);
    if(!lock || host!=g_inputHostEpoch || !g_inputHostActive || !g_inputHostPrepared ||
       g_inputHostPowerAdmissionRevoked || generation!=currentPowerGeneration() ||
       generation!=g_inputHostBoundPowerGeneration || g_inputHostVirtualIntentWriters ||
       !g_inputHostRequestedPersonaMatchesBound || !inputHostNeptuneJournalLocked() ||
       !g_hidHideVisibilityJournal.neptuneRefreshAcknowledged ||
       !neptuneVisibility::supportedTarget(inputHostBoundPersonaValue()))return;
    namespace ns=ymcc::neptune_source;
    const auto src=ns::selection();
    if(!src.revision || !ns::selectExact(src,g_hidHideVisibilityJournal.physicalSources))return;
    std::unique_lock guard(io,std::try_to_lock);
    if(!guard)return;
    if(!file){
        HidHideVisibilitySnapshot snapshot;
        if(!hidHideCaptureVisibilitySnapshotViaPipe(snapshot)||!neptuneVisibility::owned(snapshot))return;
        closing=false;
        intent=g_inputHostVirtualIntentRevision.load();sourceRevision=src.revision;
        lock.unlock();
        auto endpoint=std::make_unique<ns::MotorEndpoint>();
        endpoint->handle=CreateFileW(U2W(src.path).c_str(),GENERIC_READ|GENERIC_WRITE,
            FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(endpoint->handle==INVALID_HANDLE_VALUE || !neptuneVisibility::matches(endpoint->handle))return;
        path=src.path;epoch=host;power=generation;file=std::move(endpoint);
    }
    if(lock.owns_lock()){
        if(path!=src.path || epoch!=host || generation!=power || closing)return;
        intent=g_inputHostVirtualIntentRevision.load();sourceRevision=src.revision;
        lock.unlock();
    }
    const bool first=!duty.renewing;
    const bool ok=transact(false);
    if((first&&duty.renewing)||ok!=verified){
        verified=ok;
        appendNativeLifecycleLog("hidhide.neptune-digital",{{"phase","active"},{"epoch",epoch},{"verified",ok}});
    }
}
static void schedule() {
    static uint64_t seen{},due{};
    const auto host=g_inputHostEpochMirror.load();
    if(!host)return;
    const auto now=GetTickCount64();
    if(host==seen && now<due)return;
    seen=host;due=now+3000;
    const auto generation=currentPowerGeneration();
    (void)gamepadSerialSubmitCurrentPower([=]{service(host,generation);});
}
}
