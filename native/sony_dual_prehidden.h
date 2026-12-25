#pragma once

// A DSX-visible Bluetooth pad can be hidden before YMCC starts. It then
// never produces the WM_INPUT that normally seeds reader::bind. Use only
// a singleton from the existing priority scan and verify everything again.
// No ownership transfer, virtual submission, unhide, output or USB cycle.
namespace ymcc::sonydual::prehidden {
inline bool proof(const HidHideVisibilitySnapshot& view,const HidHidePhysicalIdentity& id,
                  const std::string& module) {
    if(id.dualLink!=Link::bluetooth || !foreground::exact(id) ||
       !foreground::configured(view,module) ||
       !hidHideContainsPath(view.hidden,id.deviceInstanceId) ||
       !hidHideContainsPath(view.hidden,id.baseContainerDeviceInstanceId))return false;
    return std::any_of(view.applications.begin(),view.applications.end(),[](const auto& app) {
        const auto slash=app.find_last_of(L"\\/");
        return slash!=std::wstring::npos &&
            !_wcsicmp(app.c_str()+slash+1,L"DSX.Engine.Tray.Windows.exe");
    });
}
inline void report(const char* phase,unsigned pid) noexcept {
    // One lifecycle writer. No addresses, payloads or high-rate event stream.
    static std::string_view previous;
    static uint64_t next{};
    const auto now=GetTickCount64();
    if(previous==phase || now<next)return;
    previous=phase;next=now+1500;
    try{appendNativeLifecycleLog("sony-dual-prehidden",{{"phase",phase},{"productId",pid},
        {"readOnly",true},{"gameBlockedProven",false},{"readerSessions",reader::completedSessions.load()}});}catch(...){}
}
inline void drainProbe() {
    if(!pendingProbe.load(std::memory_order_acquire))return;
    static unsigned previous{},previousScan{};
    static uint64_t next{};
    const auto now=GetTickCount64();
    if(now<next)return;
    const unsigned code=pendingProbe.exchange(0);
    const auto scan=discoveryState.load();
    if(!code || (code==previous && scan==previousScan))return;
    previous=code;previousScan=scan;next=now+3000;
    constexpr const char* stages[]={"none","parent-unavailable","family-mismatch","transport-unproven",
        "hub-unproven","length-rejected","physical-chain","report-rejected",
        "attributes-unavailable","caps-unavailable","instance-unavailable","open-unavailable"};
    constexpr const char* scans[]={"unknown","absent","singleton","ambiguous","incomplete"};
    const unsigned stage=code>>28;
    if(stage>=std::size(stages))return;
    try{appendNativeLifecycleLog("sony-dual-probe",{{"stage",stages[stage]},
        {"productId",code&0xffffu},{"reportBytes",(code>>16)&0xfffu},
        {"bluetoothScan",scans[scan<std::size(scans)?scan:0]}});}catch(...){}
}
inline bool eligible() {
    return currentOffer() && g_externalPriorityPolicyEnabled && !g_externalPriorityVirtualSuspended &&
        !g_externalPrioritySourceMask && !host && !foreground::outstanding && !reader::work &&
        !g_inputHostVirtualIntentWriters && !g_inputHostPowerAdmissionRevoked &&
        g_inputReady && !g_inputCaptureStop && !g_exitRequested && !inputHostExitFenceRaised() &&
        g_powerLifecycle.load()==PowerLifecycle::Ready && !g_sleepPowerDispatch.pendingSuspend();
}
template<class Resolve,class Snapshot,class Open>
inline const char* start(reader::Pin& p,const std::wstring& path,const std::string& module,
                         Resolve resolve,Snapshot snapshot,Open open) {
    if(!looksLikeDual(path.c_str()) || !p.readOnly || !p.current() || !eligible())return "retired";
    if(!resolve(path,p.id) || p.id.dualLink!=Link::bluetooth || !foreground::exact(p.id) ||
       _wcsicmp(U2W(p.id.sourcePath).c_str(),path.c_str()))return "physical-unproven";
    HidHideVisibilitySnapshot view;
    if(!p.current() || !eligible())return "retired";
    if(!snapshot(view) || !proof(view,p.id,module))return "visibility-unproven";
    if(!p.current() || !eligible())return "retired";
    {
        std::lock_guard source(gate);
        if(!p.owner() || fresh(last,GetTickCount64(),p.generation,p.power))return "raw-won";
    }
    return open(p)?"opened":"open-failed";
}
inline void maintain() {
    drainProbe();
    reader::drainDiagnostics();
    if(!offered.load(std::memory_order_acquire) || !eligible())return;
    static uint64_t next{},retry{},previousTicket{},previousPolicy{},previousPower{},previousIntent{};
    const auto now=GetTickCount64();
    if(now<next)return;
    next=now+500;
    reader::Pin p;
    p.power=currentPowerGeneration();p.intent=g_inputHostVirtualIntentRevision.load();
    p.priorityEpoch=g_externalPriorityRevision.load();p.generation=g_hidResolveCacheGeneration.load();
    p.readOnly=ticket.load();
    if(p.readOnly==previousTicket && p.priorityEpoch==previousPolicy && p.power==previousPower &&
       p.intent==previousIntent && now<retry)return;
    {
        std::lock_guard source(gate);
        if(fresh(last,now,p.generation,p.power))return;
        p.sequence=rawSequence;
    }
    std::wstring path;
    {
        std::lock_guard lock(hintLock);
        if(!currentOffer() || p.generation!=observedGeneration || p.priorityEpoch!=policy || p.readOnly!=ticket)return;
        path=hint;
    }
    if(!sleeppower::capturePowerObservation(&readSharedSystemPower,p.publication))return;
    previousTicket=p.readOnly;previousPolicy=p.priorityEpoch;previousPower=p.power;previousIntent=p.intent;
    retry=now+30000; // do not launch a visibility query on every discovery tick
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    return; // Tests supply the OS leaves to start() and use a local pipe.
#else
    const auto result=start(p,path,W2U(hidHideCurrentModulePath()),reader::resolvePath,
        [](HidHideVisibilitySnapshot& view) {return msiNativeForegroundSnapshot(view);},
        [](const reader::Pin& pin) {
            std::lock_guard lock(reader::writer);
            return reader::openLocked(pin);
        });
    if(std::string_view(result)=="opened")retry=now+2000;
    report(result,p.id.productId);
#endif
}
}
