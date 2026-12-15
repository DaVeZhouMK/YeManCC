#pragma once
#include <cstdlib>
#include <cstring>
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
static std::pair<unsigned,unsigned> nativeStartupRefreshChecks(){
    namespace nw=ymcc::nativeRefreshWriter;
    namespace rt=ymcc::inputHost::targetReturnRuntime;
    unsigned checks=0,failures=0,issued=0,inventories=0;
    auto check=[&](const char* name,bool ok){++checks;if(!ok)++failures;
        std::cout<<(ok?"PASS ":"FAIL ")<<"native-startup-refresh: "<<name<<"\n";};
    auto& lease=g_msiNativeForegroundLease;
    const std::string root=R"(USB\VID_045E&PID_028E\PRIVATE-BOOT-ROOT)";
    const std::string hid=R"(HID\VID_045E&PID_028E&IG_00\PRIVATE-BOOT-LEAF)";
    const std::wstring location=L"PCIROOT(0)#USBROOT(0)#USB(1)";
    auto directory=fspath::path(app_data_dir())/L"startup-refresh-fixture";
    fspath::create_directories(directory);
    nw::Visibility duty;duty.physicalRoot=root;duty.locationPaths={W2U(location)};
    auto session=std::shared_ptr<nw::Session>(new nw::Session(nw::Session::open(
        (directory/L"writer.json").wstring(),"windows-machine-guid:private-startup-refresh")));
    check("private writer session ready",session->ready());
    if(!session->ready())return {checks,failures};
    ULONGLONG now=100;
    auto reset=[&](const char* board,const char* device){
        lease=MsiNativeForegroundLease{};g_msiNativeForegroundCyclePending=false;
        g_nativeForegroundReturnRetryDue=0;g_msiNativeForegroundDesiredUi=false;g_nativeDesktopMouseRequest.store({});
        g_machineIdentity.resolved=true;g_machineIdentity.family=YmccFamily::Gpd;
        g_machineIdentity.manufacturer="GPD";g_machineIdentity.product=board;g_machineIdentity.deviceClass=device;
        g_inputHostProcess=nullptr;g_inputHostPrepareMayHaveReachedHost=false;g_inputHostReleaseQuarantined=false;
        g_hidHideVisibilityJournal={};g_psEndpointOwnership.clear();
        g_inputHostExitFence=g_exitRequested=g_inputCaptureStop=g_inputHostPowerAdmissionRevoked=false;
        g_inputReady=true;g_hardwareWriteGate=true;g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;
        g_msiNativeForegroundPowerHold=false;g_inputHostVirtualIntentWriters=0;
        g_externalPriorityVirtualSuspended=g_externalPriorityPolicyEnabled=g_shortcutRecordingActive=false;
        g_physicalReleaseWindowNeutral=false;g_physicalReleaseWindowStage=0;g_physicalReleaseWindowTransition=0;
        g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        rt::state.coldHistoryPending=false;ymcc::inputHost::nativeVisibilityReturn::pending=false;
        issued=inventories=0;now=100;
        g_msiForegroundTestIo={};g_msiNativeForegroundTestIo={};
        g_msiForegroundTestIo.locations=[&](const auto& id){return id==root?std::vector<std::wstring>{location}:std::vector<std::wstring>{};};
        g_msiNativeForegroundTestIo.clock=[&](){return now;};
        g_msiNativeForegroundTestIo.inventory=[&](const auto&){++inventories;
            HidHideInterfaceRecord i;i.instanceId=hid;i.baseContainerDeviceInstanceId=root;
            i.vendorId=0x045e;i.productId=0x028e;i.usagePage=1;i.usage=5;
            return std::vector<HidHideInterfaceRecord>{i};};
        g_msiNativeForegroundTestIo.xusbInventory=[&](const auto&){MsiNativeForegroundXusbInventory result;result.complete=true;
            ymcc::msi::NativeForegroundXusbInterface i;i.activeInterface=i.ancestorMatched=true;i.instanceId=i.ancestorRoot=root;
            result.interfaces={i};return result;};
        g_msiNativeForegroundTestIo.postHideRootStarted=[&](const auto& id){return id==root;};
        g_msiNativeForegroundTestIo.snapshot=[](auto& s){s.valid=s.cloaking=true;s.inverseRaw="--inv-off";return true;};
        g_msiNativeForegroundTestIo.xusbRefresh=[&](const auto& source,const auto& port){++issued;
            check("exact root and existing exclusive writer only",source.deviceInstanceId==root&&port==location&&lease.nativeVisibilitySession==session);
            return 1;};
        g_msiNativeForegroundTestIo.poll=[](){return -1;};
        g_msiNativeForegroundTestIo.queue=[](){};
    };
    const auto adopt=[&](){std::lock_guard host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
        msiNativeForegroundAdoptStartupReturnLocked(duty,session,currentPowerGeneration(),g_inputHostVirtualIntentRevision);};
    reset("G1617-01","HandheldCompanion.Devices.GPDWin4");adopt();
    check("non-Win5 same evidence reaches existing XUSB helper",issued==1&&lease.active&&g_msiNativeForegroundCyclePending);
    msiNativeForegroundHandleWork();
    check("live helper retained and never replayed",issued==1&&lease.active);
    g_inputHostVirtualIntentRevision.fetch_add(1);
    g_msiNativeForegroundTestIo.poll=[](){return 2;};msiNativeForegroundHandleWork();
    check("failed terminal helper releases only its own lease",issued==1&&!lease.active&&!g_msiNativeForegroundCyclePending);
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiNativeForegroundTestIo.inventoryComplete=[&](){return inventories>1;};adopt();
    check("incomplete inventory queues the first short retry",issued==0&&inventories==1&&g_nativeForegroundReturnRetryDue==350);
    now=349;msiNativeForegroundMaintainConfigReturn();
    check("retry is not spent early",issued==0&&inventories==1);
    now=350;msiNativeForegroundMaintainConfigReturn();
    check("settled inventory sends a single helper",issued==1&&inventories==2&&g_nativeForegroundReturnRetryDue==0);
    g_msiNativeForegroundTestIo.poll=[](){return 0;};msiNativeForegroundHandleWork();
    check("successful terminal helper releases lease",issued==1&&!lease.active);
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiNativeForegroundTestIo.inventoryComplete=[](){return false;};adopt();
    for(const ULONGLONG due:{350ULL,850ULL,1850ULL,2850ULL,3850ULL}){now=due;msiNativeForegroundMaintainConfigReturn();}
    check("unavailable inventory exhausts finite read-only retries without cycling",issued==0&&inventories==6&&!lease.active&&g_nativeForegroundReturnRetryDue==0);
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiNativeForegroundTestIo.inventoryComplete=[&](){return now>=1850;};adopt();
    for(const ULONGLONG due:{350ULL,850ULL}){now=due;msiNativeForegroundMaintainConfigReturn();}
    check("second late inventory check keeps the original deadline",issued==0&&inventories==3&&lease.startupReturnDeadline==4100&&g_nativeForegroundReturnRetryDue==1850);
    now=1850;msiNativeForegroundMaintainConfigReturn();
    check("late ready root still dispatches exactly once",issued==1&&inventories==4&&g_nativeForegroundReturnRetryDue==0);
    g_msiNativeForegroundTestIo.poll=[](){return 0;};msiNativeForegroundHandleWork();
    reset("G1617-01","HandheldCompanion.Devices.GPDWin4");
    g_msiNativeForegroundTestIo.inventoryComplete=[&](){return now>=350;};adopt();
    now=4100;msiNativeForegroundMaintainConfigReturn();
    check("expired original window refuses a now-ready device",issued==0&&inventories==1&&!lease.active&&g_nativeForegroundReturnRetryDue==0);
    reset("G1617-01","HandheldCompanion.Devices.GPDWin4");
    unsigned snapshotReads=0;
    g_msiNativeForegroundTestIo.snapshot=[&](auto& s){s.valid=s.cloaking=true;s.inverseRaw="--inv-off";return ++snapshotReads>1;};adopt();
    check("temporary visibility IO failure is only a read-only defer",issued==0&&snapshotReads==1&&g_nativeForegroundReturnRetryDue==350);
    now=350;msiNativeForegroundMaintainConfigReturn();
    check("fresh unhidden readback allows the one refresh",issued==1&&snapshotReads==2);
    g_msiNativeForegroundTestIo.poll=[](){return 0;};msiNativeForegroundHandleWork();
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiNativeForegroundTestIo.snapshot=[&](auto& s){s.valid=s.cloaking=true;s.inverseRaw="--inv-off";s.hidden={U2W(hid)};return true;};adopt();
    check("same-root foreign hidden HID blocks device refresh",issued==0&&!lease.active);
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiNativeForegroundTestIo.beforeCycleDispatch=[](){g_inputHostVirtualIntentRevision.fetch_add(1);};adopt();
    check("new virtual intent at dispatch blocks refresh",issued==0&&!lease.active);
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiNativeForegroundTestIo.beforeCycleDispatch=[](){g_powerLifecycle=PowerLifecycle::Suspended;};adopt();
    check("power change at dispatch blocks refresh",issued==0&&!lease.active);
    reset("G1618-05","HandheldCompanion.Devices.GPDWin5");
    g_msiForegroundTestIo.locations=[](const auto&){return std::vector<std::wstring>{L"PCIROOT(0)#USBROOT(0)#USB(2)"};};adopt();
    check("changed physical location blocks before enumeration",issued==0&&inventories==0&&!lease.active);
    reset("G1617-01","HandheldCompanion.Devices.GPDWin4");
    duty.transactionId="nv-private-startup-root";
    duty.parent=*ymcc::targetReturn::process::capture(GetCurrentProcess());
    duty.paths={{root,nw::VisibilityPathPhase::Reserved}};
    check("exact root evidence persisted in private store before handoff",
        session->reserveVisibility(session->record()->revision,duty) &&
        session->markVisibilityMayHaveIssued(session->record()->revision,duty.transactionId,root) &&
        session->markStartupRootObservedHidden(session->record()->revision,duty.transactionId) &&
        session->settleVisibilityPath(session->record()->revision,duty.transactionId,root));
    g_inputReady=false;adopt();
    check("hardware wait retains marked record without touching device",issued==0&&inventories==0&&lease.active&&
        session->record()->nativeVisibility&&session->record()->nativeVisibility->startupRootObservedHidden);
    now=350;g_inputReady=true;msiNativeForegroundMaintainConfigReturn();
    check("existing helper retains the marked record until terminal",issued==1&&session->record()->nativeVisibility);
    g_msiNativeForegroundTestIo.poll=[](){return 0;};msiNativeForegroundHandleWork();
    check("terminal helper clears the marked record and does not replay",issued==1&&!lease.active&&!session->record()->nativeVisibility);
    reset("G1617-01","HandheldCompanion.Devices.GPDWin4");
    g_inputHostVirtualIntentWriters=1;adopt();
    check("in-flight virtual work defers briefly without dispatch",issued==0&&g_nativeForegroundReturnRetryDue==350);
    ++g_inputHostVirtualIntentRevision;g_inputHostVirtualIntentWriters=0;now=350;msiNativeForegroundMaintainConfigReturn();
    check("a new intent retires the original deferred startup repair",issued==0&&!lease.active);
    const auto writer=nativeRefreshWriterRecordPath();
    const auto machine=inputHostTargetReturnMachineBinding();
    // The expiry case leaves a new unresolved configuration reservation in this private store.
    for(const unsigned scenario:{0,1,2,4,5,3}){
        reset("G1617-01","HandheldCompanion.Devices.GPDWin4");
        bool rootReady=false,wrongPort=false,xusbReady=false;
        unsigned rootProbes=0;
        g_msiForegroundTestIo.locations=[&](const auto& id){++rootProbes;
            if(id!=root || !rootReady)return std::vector<std::wstring>{};
            return std::vector<std::wstring>{wrongPort?L"PCIROOT(0)#USBROOT(0)#USB(2)":location};};
        g_msiNativeForegroundTestIo.xusbInventory=[&](const auto&){MsiNativeForegroundXusbInventory result;result.complete=true;
            if(xusbReady){ymcc::msi::NativeForegroundXusbInterface i;i.activeInterface=i.ancestorMatched=true;i.instanceId=i.ancestorRoot=root;
                result.interfaces={i};}
            return result;};
        g_msiNativeForegroundTestIo.xusbRefresh=[&](const auto& source,const auto& port){++issued;
            check("late refresh uses recorded root, port and reacquired writer",
                source.deviceInstanceId==root&&port==location&&lease.nativeVisibilitySession&&
                lease.nativeVisibilitySession->record()->nativeVisibility->transactionId==duty.transactionId);
            return 1;};
        {
            auto store=std::shared_ptr<nw::Session>(new nw::Session(nw::Session::open(writer,machine)));
            duty.transactionId="nv-parked-startup-root-"+std::to_string(scenario);
            const bool seeded=store->ready() &&
                store->reserveVisibility(store->record()->revision,duty) &&
                store->markVisibilityMayHaveIssued(store->record()->revision,duty.transactionId,root) &&
                store->markStartupRootObservedHidden(store->record()->revision,duty.transactionId) &&
                store->settleVisibilityPath(store->record()->revision,duty.transactionId,root);
            check("real local ledger seeded for late PnP",seeded);
            if(!seeded)return {checks,failures};
            std::lock_guard host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
            (void)msiNativeForegroundAdoptStartupReturnLocked(duty,store,currentPowerGeneration(),g_inputHostVirtualIntentRevision);
        }
        for(const ULONGLONG due:{350ULL,850ULL,1850ULL,2850ULL,3850ULL}){now=due;msiNativeForegroundMaintainConfigReturn();}
        {
            auto unlocked=nw::Session::open(writer,machine);
            check("short readiness window parks without owning the writer, with the observed-root debt intact",
                !issued&&!lease.active&&!lease.nativeVisibilitySession&&g_nativeStartupReturnUntil==30100&&
                unlocked.ready()&&unlocked.record()->nativeVisibility&&unlocked.record()->nativeVisibility->startupRootObservedHidden);
        }
        now=4700;const auto probesBefore=rootProbes;
        msiNativeForegroundMaintainParkedStartupReturn();
        check("parked repair does not query before the quiet probe is due",rootProbes==probesBefore&&!issued);
        now=5000;
        if(scenario==0){
            rootReady=wrongPort=true;g_hidResolveCacheGeneration.fetch_add(1);
            msiNativeForegroundMaintainParkedStartupReturn();
            check("unrelated or wrong-port readiness does not spend the late refresh",!issued&&!lease.active&&g_nativeStartupReturnUntil==30100);
            now=5250;wrongPort=false;g_hidResolveCacheGeneration.fetch_add(1);
            msiNativeForegroundMaintainParkedStartupReturn();
            check("matching root with late XUSB only observes readiness",!issued&&lease.active);
            for(const ULONGLONG due:{5500ULL,6000ULL,7000ULL,8000ULL,9000ULL}){now=due;msiNativeForegroundMaintainConfigReturn();}
            check("late XUSB absence releases the writer again within the original deadline",!issued&&!lease.active&&g_nativeStartupReturnUntil==30100);
            now=10000;xusbReady=true;g_hidResolveCacheGeneration.fetch_add(1);
            msiNativeForegroundMaintainParkedStartupReturn();
            check("late matching root resumes without UI or a new virtual request",issued==1&&lease.active&&
                !g_nativeStartupReturnUntil&&!g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId);
            g_msiNativeForegroundTestIo.poll=[](){return 0;};msiNativeForegroundHandleWork();
            g_hidResolveCacheGeneration.fetch_add(1);msiNativeForegroundMaintainParkedStartupReturn();
            const auto disk=nw::load(writer,machine);
            check("same late helper is not reissued; terminal helper settles its record",issued==1&&!lease.active&&disk.record&&!disk.record->nativeVisibility);
        }else if(scenario==4 || scenario==5){
            rootReady=xusbReady=true;
            if(scenario==5){
                {
                    auto otherReader=nw::Session::open(writer,machine);
                    g_hidResolveCacheGeneration.fetch_add(1);
                    msiNativeForegroundMaintainParkedStartupReturn();
                    check("an actual busy writer leaves the same parked request after consuming the notice",
                        otherReader.ready() && !issued && !lease.active && rootProbes>probesBefore && g_nativeStartupReturnUntil==30100);
                }
                const auto busyProbes=rootProbes;
                now=5999;msiNativeForegroundMaintainParkedStartupReturn();
                check("released writer does not trigger unbounded probes",rootProbes==busyProbes&&!issued);
                now=6000;
            }
            const auto topology=g_hidResolveCacheGeneration.load();
            msiNativeForegroundMaintainParkedStartupReturn();
            check(scenario==4?"late exact root can start with no topology notification":
                "same exact root can start after the busy writer releases without a second notice",
                issued==1 && lease.active && lease.startupReturnLateUntil==30100 && !g_nativeStartupReturnUntil &&
                topology==g_hidResolveCacheGeneration.load() && !g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId);
            g_msiNativeForegroundTestIo.poll=[](){return 0;};msiNativeForegroundHandleWork();
            now=17000;msiNativeForegroundMaintainParkedStartupReturn();
            const auto disk=nw::load(writer,machine);
            check("quiet-probe helper retires once and disarms late work",issued==1&&!lease.active&&disk.record&&!disk.record->nativeVisibility);
            if(!issued){
                now=30100;msiNativeForegroundMaintainParkedStartupReturn();
                auto retained=nw::Session::open(writer,machine);
                if(retained.ready()&&nw::startupRefreshOnly(*retained.record())&&
                   retained.record()->nativeVisibility->transactionId==duty.transactionId)
                    (void)retained.completeVisibility(retained.record()->revision,duty.transactionId); // private fixture only
            }
        }else{
            rootReady=true;
            if(scenario==1)++g_inputHostVirtualIntentRevision;
            if(scenario==2)++g_powerGeneration;
            if(scenario==3)now=30100;
            g_hidResolveCacheGeneration.fetch_add(1);msiNativeForegroundMaintainParkedStartupReturn();
            {
                auto retained=nw::Session::open(writer,machine);
                check("changed intent, power or expired late observation neither refreshes nor erases the record",!issued&&!lease.active&&
                    !g_nativeStartupReturnUntil&&retained.ready()&&nw::startupRefreshOnly(*retained.record()));
                if(scenario!=3 && retained.ready()&&retained.record()->nativeVisibility)
                    (void)retained.completeVisibility(retained.record()->revision,duty.transactionId); // private fixture cleanup
            }
            if(scenario==3){
                g_msiNativeForegroundTestIo.nativeVisibilityPersistence=true;
                std::lock_guard host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
                const auto original=nw::load(writer,machine);
                check("refresh-only tail passes the actual next native cold configuration gate without path writes",
                    inputHostNativeVisibilityColdReturnOrQueueLocked("native-ui-before-hide") && !inputHostNativeVisibilityHistoryPending());
                const auto retained=nw::load(writer,machine);
                check("passing the configuration gate does not erase refresh evidence",
                    original.record&&retained.record&&retained.record->revision==original.record->revision&&nw::startupRefreshOnly(*retained.record));
                g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
                check("new virtual ON intent does not inherit startup refresh or configuration debt",
                    inputHostNativeVisibilityColdReturnOrQueueLocked("start-before-writer-fence") &&
                    !inputHostNativeVisibilityHistoryPending() && !issued && !lease.active);
                g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
                lease.root=root;lease.locations={location};lease.profile=ymcc::nativeForeground::Profile::Gpd;
                HidHidePhysicalIdentity source;source.baseContainerDeviceInstanceId=root;
                HidHideVisibilitySnapshot before;before.valid=true;
                const bool reserved=msiNativeForegroundDurableHide(source,{root},before);
                check("normal isolation atomically replaces the refresh-only tail with its own reservation",
                    reserved&&retained.record&&lease.nativeVisibilitySession&&
                    lease.nativeVisibilitySession->record()->revision==retained.record->revision+1&&
                    lease.nativeVisibilityTransaction!=duty.transactionId&&
                    lease.nativeVisibilitySession->record()->nativeVisibility->paths.size()==1&&
                    !nw::startupRefreshOnly(*lease.nativeVisibilitySession->record()));
                if(reserved){
                    auto replacement=duty;replacement.transactionId="nv-cannot-replace-live-config";
                    auto& owner=*lease.nativeVisibilitySession;
                    check("new reservation cannot replace unsettled configuration",
                        !owner.reserveVisibility(owner.record()->revision,replacement));
                }
                msiNativeForegroundClearLeaseLocked();
            }
        }
    }
    g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
    return {checks,failures};
}

// Parameter of the existing production-TU consumer; physical effects remain inert.
static std::pair<unsigned,unsigned> nativeColdReturnWriteChecks(bool simultaneousStartup=false,bool hostedStartup=false){
    namespace rt=ymcc::inputHost::targetReturnRuntime;
    namespace duty=ymcc::targetReturn;
    namespace continuation=ymcc::inputHost::switchExecutionReturnRuntime;
    unsigned checks=0,failures=0,cycles=0,unhides=0,sequence=0;
    auto check=[&](const char* name,bool ok){++checks;if(!ok)++failures;
        std::cout<<(ok?"PASS ":"FAIL ")<<"native-cold-return: "<<name<<"\n";return ok;};
    const auto directory=fspath::path(app_data_dir())/L"cold-return-canonical-r2";
    if(!check("fresh private fixture directory",directory.is_absolute()&&!fspath::exists(directory)))return {checks,failures};
    fspath::create_directories(directory);
    const std::string root="USB\\VID_045E&PID_028E\\PRIVATE-COLD-R2";
    const std::string hid="HID\\VID_045E&PID_028E&IG_00\\PRIVATE-COLD-R2";
    const std::string tail="HID\\VID_045E&PID_028E&IG_01\\PRIVATE-COLD-R2";
    const std::string other="USB\\VID_045E&PID_028E\\OTHER-CURRENT-ROOT";
    const std::wstring location=L"PCIROOT(0)#PCI(0100)#USBROOT(0)#USB(1)";
    std::vector<std::string> hidden;
    bool rootPresent=true,censusKnown=true,effectsProfileValid=true;
    int poll=-1;
    duty::Origin first,second;
    auto oldIo=g_msiNativeForegroundTestIo;auto oldForegroundIo=g_msiForegroundTestIo;
    auto savedTargetState=std::move(rt::state);
    auto seed=[&](bool reservedOnly=false,bool writeAhead=false){
        rt::state=rt::State{};cycles=unhides=0;poll=-1;hidden={root,hid,tail};rootPresent=censusKnown=true;
        if(reservedOnly)hidden.erase(std::remove(hidden.begin(),hidden.end(),root),hidden.end()); // tail remains
        g_msiNativeForegroundLease=MsiNativeForegroundLease{};
        {std::lock_guard identity(g_hidHidePhysicalIdentityMx);g_hidHidePhysicalIdentity=HidHidePhysicalIdentity{};}
        g_msiNativeForegroundCyclePending=false;g_postHideCycleOwned=false;g_coldReturnCycleOwned=false;
        g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.manufacturer="GPD";
        g_machineIdentity.product="G1618-05";g_machineIdentity.resolved=true;
        g_inputHostProcess=nullptr;g_inputHostHello=g_inputHostPrepared=g_inputHostPrepareMayHaveReachedHost=false;
        g_inputHostNeutralized=g_inputHostActive=false;g_inputHostEpoch=0;g_hidHideVisibilityJournal={};
        g_inputHostTransportFault=g_inputHostPipeRetired=g_inputHostReleaseQuarantined=false;
        g_inputHostExitFence=g_inputCaptureStop=g_exitRequested=false;g_inputHostPowerAdmissionRevoked=false;
        g_inputReady=true;g_hardwareWriteGate=true;g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;
        g_msiNativeForegroundPowerHold=false;g_inputHostVirtualIntentWriters=0;
        g_externalPriorityVirtualSuspended=g_shortcutRecordingActive=false;
        g_physicalReleaseWindowNeutral=false;g_physicalReleaseWindowStage=0;g_physicalReleaseWindowTransition=0;
        g_msiSteamDeckReleaseDebt.clear();g_psEndpointOwnership.clear();
        g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        const auto ticket=g_virtualStartProtection.admit("disabled",inputHostStartProtectionNow()).requestId;
        g_inputHostStartProtectionBoundTicket=ticket;
        g_inputHostSwitchRecoveryStartDeadline=inputHostStartProtectionNow()+30000;
        g_inputHostSwitchRecoveryStartRequestId=ticket;g_inputHostSwitchRecoveryStartPower=3;
        continuation::state={};g_inputHostSwitchExecutionReturnPending=false;
        ymcc::inputHost::nativeVisibilityReturn::pending=false;
        g_msiNativeForegroundTestIo={};
        g_msiNativeForegroundTestIo.coldWriterDead=[](const auto&){return true;};
        g_msiNativeForegroundTestIo.coldWritersQuiet=[](){return true;};
        g_msiNativeForegroundTestIo.coldCensus=[&](const std::vector<std::string>& ids){
            if(!censusKnown)return 2;return !ids.empty()&&rootPresent?1:0;};
        g_msiNativeForegroundTestIo.coldHidden=[&](auto& out){out=hidden;return true;};
        g_msiNativeForegroundTestIo.coldUnhide=[&](const auto& id){++unhides;
            hidden.erase(std::remove(hidden.begin(),hidden.end(),id),hidden.end());return true;};
        g_msiNativeForegroundTestIo.coldPathProven=[&](const auto& r,const auto&){return r==root;};
        g_msiForegroundTestIo.locations=[&](const auto& r){return rootPresent&&r==root?std::vector<std::wstring>{location}:std::vector<std::wstring>{};};
        g_msiNativeForegroundTestIo.xusbInventory=[&](const auto&){MsiNativeForegroundXusbInventory x;x.complete=true;
            ymcc::msi::NativeForegroundXusbInterface i;i.activeInterface=i.ancestorMatched=true;
            i.instanceId=i.ancestorRoot=rootPresent?root:other;x.interfaces={i};return x;};
        g_msiNativeForegroundTestIo.postHideRootStarted=[&](const auto& r){return rootPresent&&r==root;};
        g_msiNativeForegroundTestIo.xusbRefresh=[&](const auto& source,const auto& port){++cycles;
            effectsProfileValid=effectsProfileValid &&
                g_msiNativeForegroundLease.profile==ymcc::nativeForeground::Profile::Gpd &&
                g_msiNativeForegroundLease.coldReturnCycle && !g_msiNativeForegroundLease.nativeRootPortCycle &&
                !g_msiNativeForegroundLease.postHideCycle && g_msiNativeForegroundLease.owned.empty() &&
                source.deviceInstanceId==root && port==location && hidden.empty();return 1;};
        g_msiNativeForegroundTestIo.poll=[&](){return poll;};g_msiNativeForegroundTestIo.queue=[](){};
        g_msiNativeForegroundTestIo.virtualQueue=[](const auto&){};
        const auto data=directory/std::to_wstring(++sequence);fspath::create_directories(data);
        rt::state.session.reset(new duty::Session(duty::Session::open((data/L"target.json").wstring(),"windows-machine-guid:private-canonical-r2")));
        if(!check("real private Session ready",rt::state.session->ready()))return uint64_t(0);
        first={};first.transactionId="cold-root";first.parent={710131,"132000000000000131"};first.host={710132,"132000000000000132"};
        first.hostInstanceId="old-host";first.runId="old-run";first.targetId="old-target";first.persona="steamdeck";
        first.epoch=1;first.cliWriterProtocol=1;first.physicalRoot=root;second=first;second.transactionId="reserved-tail";
        auto& session=*rt::state.session;
        bool saved=writeAhead?(session.reservePath(session.record()->revision,first,root,{true,true,true,true})&&
            session.reservePath(session.record()->revision,first,hid,{true,true,true})):reservedOnly?
            session.reservePath(session.record()->revision,first,root,{true,true,true}):
            session.reserveNativeOwnedSet(session.record()->revision,first,{root,hid},{true,true,true});
        saved=session.reservePath(session.record()->revision,second,tail,{true,true,true})&&saved;
        check(writeAhead?"real write-ahead root and reserved siblings":"real two-origin Reserved record from actual reservation API",
            saved&&session.record()->obligations.size()==2 &&
            std::all_of(session.record()->obligations.begin(),session.record()->obligations.end(),[&](const auto& group){
                return std::all_of(group.paths.begin(),group.paths.end(),[&](const auto& path){return path.stage==
                    (writeAhead&&path.instanceId==root?duty::DispatchStage::HideMayHaveIssued:duty::DispatchStage::Reserved);});}));
        rt::state.coldHistoryPending=true;return ticket;
    };
    auto run=[&](uint64_t ticket){std::lock_guard host(g_inputHostMx);
        return inputHostTargetReturnColdPassLocked(ticket,currentPowerGeneration(),"disabled");};
    if(hostedStartup){
        const std::string foreign=R"(HID\VID_1234&PID_5678\UNOWNED)";
        auto setupBoot=[&](bool issued,bool writeAhead=false){
            if(!seed(false,writeAhead))return false;
            g_machineIdentity.product="G1617-01";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin4";
            g_msiNativeForegroundDesiredUi=false;
            hidden.push_back(foreign);
            g_msiNativeForegroundTestIo.coldPathProven=[&](const auto& r,const auto& id){return r==root && id!=root;};
            g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
            g_inputHostSwitchRecoveryStartDeadline=g_inputHostSwitchRecoveryStartRequestId=g_inputHostSwitchRecoveryStartPower=0;
            auto& session=*rt::state.session;
            return !issued || session.markMayHaveIssued(session.record()->revision,first,root);
        };
        if(!check("startup fixture records only write-ahead before cold startup",setupBoot(false,true)))return {checks,failures};
        rootPresent=false;
        bool xusbReady=false;
        g_msiNativeForegroundTestIo.xusbInventory=[&](const auto&){
            MsiNativeForegroundXusbInventory x;x.complete=true;
            if(xusbReady){ymcc::msi::NativeForegroundXusbInterface i;i.activeInterface=i.ancestorMatched=true;
                i.instanceId=i.ancestorRoot=root;x.interfaces={i};}return x;};
        g_msiNativeForegroundTestIo.xusbRefresh=[&](const auto& source,const auto& port){++cycles;
            check("original startup refresh uses only the same exact root and port",
                source.deviceInstanceId==root && port==location && hidden==std::vector<std::string>{foreign});return 1;};
        const bool started=inputHostPerformColdStartupReturn(true);
        const auto ticket=continuation::state.requestId,deadline=continuation::state.deadline;
        check("startup records actual hidden root before unhide and settles provable sibling configuration",
            started && ticket && rt::state.coldStartupOffTicket==ticket && hidden==std::vector<std::string>{foreign} &&
            unhides==3 && !cycles && !g_msiNativeForegroundLease.active &&
            rt::state.session->record()->obligations.size()==2 &&
            rt::state.session->record()->obligations.front().paths.front().stage==duty::DispatchStage::MayHaveIssued);
        const auto step=[&](){
            // Advance the existing observation scheduler without sleeping.
            // No test-side phase, request or effect result is substituted.
            {std::lock_guard host(g_inputHostMx);continuation::state.nextObservation=0;
                inputHostSwitchExecutionReturnMaintenanceLocked();}
            inputHostPerformSwitchExecutionReturn(ticket);
        };
        rootPresent=true;
        for(int i=0;i<4;++i)step();
        check("four read-only misses do not spend a dispatch, fail the request or extend its deadline",
            !cycles && unhides==3 && continuation::state.pending && !continuation::state.coldPasses &&
            continuation::state.requestId==ticket && continuation::state.deadline==deadline && !g_msiNativeForegroundLease.active);
        xusbReady=true;step();
        check("late XUSB readiness needs neither foreground nor a new request",
            cycles==1 && !g_msiNativeForegroundDesiredUi && g_msiNativeForegroundLease.active &&
            continuation::state.deadline==deadline && g_msiNativeForegroundLease.coldReturnReceipt.ticket==ticket);
        step();poll=0;step();
        check("same helper completes once; original disk obligations settle",cycles==1 && unhides==3 &&
            !g_msiNativeForegroundLease.active && !continuation::state.pending && !rt::state.coldHistoryPending &&
            rt::state.session->record()->obligations.empty());

        const auto verifyRefused=[&](const char* label,bool issued,bool initialStartup,bool absent,bool wrongRoot){
            if(!check("private control seeded",setupBoot(issued)))return;
            censusKnown=absent;
            if(wrongRoot){std::lock_guard identity(g_hidHidePhysicalIdentityMx);g_hidHidePhysicalIdentity.resolved=true;
                g_hidHidePhysicalIdentity.baseContainerDeviceInstanceId=other;}
            (void)inputHostPerformColdStartupReturn(initialStartup);
            const bool rootStillHidden=std::find(hidden.begin(),hidden.end(),root)!=hidden.end();
            check(label,!cycles && rt::state.coldHistoryPending && rootStillHidden!=wrongRoot &&
                std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end());
        };
        verifyRefused("a merely reserved key with no fresh ancestry is not adopted",false,true,true,false);
        verifyRefused("unknown target census still blocks physical configuration writes",true,true,false,false);
        verifyRefused("ordinary OFF does not inherit startup record authority",true,false,true,false);
        verifyRefused("a different selected root blocks refresh without stranding recorded configuration",true,true,true,true);
        if(check("private pre-driver interruption seeded",setupBoot(false,true))){
            hidden.erase(std::remove(hidden.begin(),hidden.end(),root),hidden.end());
            check("write-ahead whose root was never seen hidden emits no refresh despite current exact root",
                inputHostPerformColdStartupReturn(true) && !cycles && unhides==2 &&
                hidden==std::vector<std::string>{foreign} && rt::state.session->record()->obligations.empty());
        }
        for(const auto test:{0,1,2,3,4,5,6,7,8}){
            if(!check("pre-warmup private ledger seeded",setupBoot(false,test!=6)))break;
            if(test==0)g_machineIdentity.family=YmccFamily::LenovoLegionGo;
            if(test==2)g_realStickTest.virtualTargetEnabled=true;
            if(test==3)g_powerLifecycle=PowerLifecycle::Suspending;
            if(test==4)g_inputCaptureStop=true;
            if(test==5)g_msiNativeForegroundLease.active=true;
            if(test==8)g_msiNativeForegroundTestIo.coldWriterDead=[](const auto&){return false;};
            g_inputReady=false; // configuration must not depend on device readiness
            unsigned censuses=0,hiddenReads=0;
            g_msiNativeForegroundTestIo.coldCensus=[&](const auto&){++censuses;return 2;};
            g_msiNativeForegroundTestIo.coldHidden=[&](auto& out){
                out=hidden;
                if(++hiddenReads==1 && test==7)g_exitRequested=true;
                return true;
            };
            g_msiNativeForegroundTestIo.visibility=[&](const auto& id,bool hide){
                if(hide)return false;
                ++unhides;
                hidden.erase(std::remove(hidden.begin(),hidden.end(),W2U(id)),hidden.end());return true;
            };
            const auto intent=g_inputHostVirtualIntentRevision.load();
            inputHostReturnBootConfiguration(test==1?intent+1:intent);
            const auto& ledger=*rt::state.session->record();
            const bool returned=test==0;
            check("boot pass is configuration-only and creates no virtual ticket",!cycles&&!censuses &&
                !g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId && ledger.obligations.size()==2);
            check(returned?"non-GPD exact recorded key returns without a device census or capture readiness":
                "retired intent, ON, power, stop, active owner, reservation, mid-pass exit or live writer cannot write",
                unhides==unsigned(returned) &&
                (std::find(hidden.begin(),hidden.end(),root)==hidden.end())==returned &&
                std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end() &&
                std::find(hidden.begin(),hidden.end(),hid)!=hidden.end() &&
                (!returned || ledger.obligations.front().paths.front().stage==duty::DispatchStage::HideMayHaveIssued));
        }
        for(const auto test:{0,1,2,3,4}){
            if(!check("startup retry private ledger seeded",setupBoot(false,true)))break;
            g_machineIdentity.family=YmccFamily::LenovoLegionGo;
            g_inputReady=false;
            unsigned reads=0,censuses=0;
            g_msiNativeForegroundTestIo.coldCensus=[&](const auto&){++censuses;return 2;};
            g_msiNativeForegroundTestIo.coldHidden=[&](auto& out){out=hidden;return ++reads>1 && test!=4;};
            g_msiNativeForegroundTestIo.visibility=[&](const auto& id,bool hide){
                if(hide)return false;
                ++unhides;hidden.erase(std::remove(hidden.begin(),hidden.end(),W2U(id)),hidden.end());return true;
            };
            const auto intent=g_inputHostVirtualIntentRevision.load();
            inputHostReturnBootConfiguration(intent);
            check("first temporary visibility failure retains exact deferred scope without writing",g_inputHostBootConfigRetry &&
                reads==1 && !unhides && !cycles && !censuses);
            if(test==1)++g_inputHostVirtualIntentRevision;
            if(test==2)++g_sharedPowerSuspendSerial;
            if(test==3 && g_inputHostBootConfigRetry)g_inputHostBootConfigRetry->until=inputHostStartProtectionNow();
            if(test==0)(void)inputHostPerformColdStartupReturn(true); // actual startup dispatch, not manual OFF
            else inputHostRetryBootConfiguration();
            const auto readsAfter=reads;
            inputHostRetryBootConfiguration();
            check(test==0?"original startup dispatch returns the recorded key after a temporary failure":
                "changed intent, suspend, expiry or failed retry does not write or rearm",
                !g_inputHostBootConfigRetry && reads==readsAfter && reads==unsigned(test==0?3:test==4?2:1) &&
                unhides==unsigned(test==0) && !censuses && !cycles &&
                (std::find(hidden.begin(),hidden.end(),root)==hidden.end())==(test==0) &&
                std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end() &&
                std::find(hidden.begin(),hidden.end(),hid)!=hidden.end());
        }
        for(const auto row:{0,1,2}){
            if(!check("warmup retry private ledger seeded",setupBoot(false,true)))break;
            g_machineIdentity.family=YmccFamily::LenovoLegionGo;
            g_inputReady=false;
            unsigned reads=0,censuses=0;
            g_msiNativeForegroundTestIo.coldCensus=[&](const auto&){++censuses;return 2;};
            g_msiNativeForegroundTestIo.coldHidden=[&](auto& out){out=hidden;return ++reads>(row==1?2u:1u);};
            g_msiNativeForegroundTestIo.visibility=[&](const auto& id,bool hide){
                if(hide)return false;
                ++unhides;hidden.erase(std::remove(hidden.begin(),hidden.end(),W2U(id)),hidden.end());return true;
            };
            inputHostReturnBootConfiguration(g_inputHostVirtualIntentRevision.load());
            const auto original=g_inputHostBootConfigRetry;
            if(row==2)inputCaptureRequestStop();
            inputCaptureAwaitStartupDelay();
            check("warmup observes cancellation and never needs ready capture, a census or a refresh",original &&
                reads==unsigned(row==0?3:row==1?2:1) && unhides==unsigned(row==0) && !cycles && !censuses &&
                !g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId);
            if(row==1){
                inputHostRetryBootConfiguration(true);
                check("failed warmup retry is spent without extending the original scope",reads==2 &&
                    g_inputHostBootConfigRetry && g_inputHostBootConfigRetry->warmupTried &&
                    g_inputHostBootConfigRetry->until==original->until);
                (void)inputHostPerformColdStartupReturn(true);
                check("normal startup dispatch can still return the exact key once",reads==4 && unhides==1 &&
                    !g_inputHostBootConfigRetry && !cycles && !censuses);
            }
            check("warmup preserves unrelated and merely reserved keys",std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end() &&
                std::find(hidden.begin(),hidden.end(),hid)!=hidden.end() &&
                (std::find(hidden.begin(),hidden.end(),root)==hidden.end())==(row!=2));
            g_inputHostBootConfigRetry.reset();
            (void)inputCaptureResetStartupStop();
        }
        namespace nw=ymcc::nativeRefreshWriter;
        const auto writer=nativeRefreshWriterRecordPath();
        const auto machine=inputHostTargetReturnMachineBinding();
        for(const bool suspendDuringList:{false,true}){
            if(!check("boot device-list fixture uses the existing OFF boot context",setupBoot(false)))break;
            g_inputReady=false;rootPresent=false;
            const std::string tx=suspendDuringList?"nv-private-suspend-read":"nv-private-device-list";
            {
                auto native=nw::Session::open(writer,machine);
                nw::Visibility record;
                record.transactionId=tx;record.physicalRoot=root;record.locationPaths={W2U(location)};
                record.parent={GetCurrentProcessId(),"132000000000000131"};
                record.paths={{root,nw::VisibilityPathPhase::Reserved},{hid,nw::VisibilityPathPhase::Reserved},
                    {tail,nw::VisibilityPathPhase::Reserved}};
                if(!check("native boot device-list uses issued keys from the real private ledger",native.ready() &&
                    native.reserveVisibility(native.record()->revision,record) &&
                    native.markVisibilityMayHaveIssued(native.record()->revision,tx,root) &&
                    native.markVisibilityMayHaveIssued(native.record()->revision,tx,hid)))break;
            }
            unsigned reads=0,broad=0,censuses=0,locations=0;
            g_msiNativeForegroundTestIo.nativeVisibilityPersistence=true;
            g_msiNativeForegroundTestIo.snapshot=[&](auto&){++broad;return false;};
            g_msiNativeForegroundTestIo.coldCensus=[&](const auto&){++censuses;return 2;};
            g_msiForegroundTestIo.locations=[&](const auto&){++locations;return std::vector<std::wstring>{};};
            g_msiNativeForegroundTestIo.coldHidden=[&](auto& out){
                ++reads;out=hidden;
                if(suspendDuringList)++g_sharedPowerSuspendSerial;
                return reads!=2; // first unhide's ACK/readback is not available
            };
            g_msiNativeForegroundTestIo.visibility=[&](const auto& id,bool hide){
                if(hide)return false;
                ++unhides;hidden.erase(std::remove(hidden.begin(),hidden.end(),W2U(id)),hidden.end());
                return false; // effect is established by the device list, never the ACK
            };
            inputHostReturnBootConfiguration(g_inputHostVirtualIntentRevision.load());
            auto stored=nw::load(writer,machine);
            check("failed or stale boot readback never erases the native ownership ledger",stored.record &&
                stored.record->nativeVisibility && stored.record->nativeVisibility->paths.size()==3 &&
                stored.record->nativeVisibility->startupRootObservedHidden==!suspendDuringList &&
                reads==unsigned(suspendDuringList?1:2) && unhides==unsigned(!suspendDuringList));
            inputHostRetryBootConfiguration(true);
            stored=nw::load(writer,machine);
            check(suspendDuringList?"a changed suspend serial cannot reuse the successful device-list read":
                "narrow retry confirms returned root and does not send its unhide again",
                stored.record && (suspendDuringList?stored.record->nativeVisibility && stored.record->nativeVisibility->paths.size()==3:
                    nw::startupRefreshOnly(*stored.record)) && reads==unsigned(suspendDuringList?1:4) &&
                unhides==unsigned(suspendDuringList?0:2) && !broad && !censuses && !locations && !cycles &&
                std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end() &&
                std::find(hidden.begin(),hidden.end(),tail)!=hidden.end() &&
                (std::find(hidden.begin(),hidden.end(),root)!=hidden.end())==suspendDuringList &&
                (std::find(hidden.begin(),hidden.end(),hid)!=hidden.end())==suspendDuringList);
            if(!suspendDuringList){
                auto native=nw::Session::open(writer,machine);
                if(!check("private refresh-only test record relinquished",native.ready() &&
                    native.completeVisibility(native.record()->revision,tx)))break;
            }
        }
        g_inputReady=true;g_msiNativeForegroundLease={};
        g_msiNativeForegroundTestIo=oldIo;g_msiForegroundTestIo=oldForegroundIo;
        rt::state=std::move(savedTargetState);
        return {checks,failures};
    }
    if(simultaneousStartup){
        namespace nw=ymcc::nativeRefreshWriter;
        namespace nv=ymcc::inputHost::nativeVisibilityReturn;
        const auto foreign=R"(HID\VID_1234&PID_5678\UNOWNED)";
        const auto writer=nativeRefreshWriterRecordPath();
        const auto machine=inputHostTargetReturnMachineBinding();
        const auto readWriter=[&]{return nw::load(writer,machine);};
        auto& owner=g_msiNativeForegroundLease;
        for(const auto which:{0,1,2}){
            const auto ticket=seed();
            if(!ticket)return {checks,failures};
            nv::startupContext.reset();nv::startupUntil=0;nv::startupRefreshDeferred=false;
            const auto tx="nv-private-overlap-"+std::to_string(which);
            {
                auto native=nw::Session::open(writer,machine);
                nw::Visibility visibility;
                visibility.transactionId=tx;visibility.physicalRoot=root;visibility.locationPaths={W2U(location)};
                // Use our own queryable PID with an intentionally different birth.
                visibility.parent={GetCurrentProcessId(),"132000000000000131"};
                visibility.paths={{root,nw::VisibilityPathPhase::Reserved}};
                if(!check("durable native write-ahead and issued root seeded",native.ready() &&
                    native.reserveVisibility(native.record()->revision,visibility) &&
                    native.markVisibilityMayHaveIssued(native.record()->revision,tx,root)))return {checks,failures};
            }
            if(which==1){
                auto& target=*rt::state.session;
                if(!check("same-root target refresh already owed",target.markMayHaveIssued(target.record()->revision,first,root)))
                    return {checks,failures};
            }
            hidden.push_back(foreign);
            g_machineIdentity.product="G1617-01";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin4";
            g_msiNativeForegroundTestIo.nativeVisibilityPersistence=true;
            ULONGLONG now=100;
            unsigned nativeRefreshes=0,targetRefreshes=0;
            g_msiNativeForegroundTestIo.clock=[&]{return now;};
            g_msiNativeForegroundTestIo.snapshot=[&](auto& snapshot){
                snapshot.valid=snapshot.cloaking=true;snapshot.inverseRaw="--inv-off";snapshot.hidden.clear();
                for(const auto& id:hidden)snapshot.hidden.push_back(U2W(id));return true;};
            g_msiNativeForegroundTestIo.visibility=[&](const auto& id,bool hide){
                if(hide || W2U(id)!=root)return false;
                hidden.erase(std::remove(hidden.begin(),hidden.end(),root),hidden.end());return true;};
            g_msiNativeForegroundTestIo.inventory=[&](const auto&){
                HidHideInterfaceRecord i;i.instanceId=hid;i.baseContainerDeviceInstanceId=root;
                i.vendorId=0x045e;i.productId=0x028e;i.usagePage=1;i.usage=5;
                return std::vector<HidHideInterfaceRecord>{i};};
            g_msiNativeForegroundTestIo.xusbRefresh=[&](const auto& source,const auto& port){
                check("refresh is on the exact root and port",source.deviceInstanceId==root&&port==location);
                if(owner.coldReturnCycle){
                    ++targetRefreshes;
                    auto writerAvailable=nw::Session::open(writer,machine);
                    check("target helper can claim the writer store",writerAvailable.ready());
                    return 1;
                }
                ++nativeRefreshes;
                const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
                check("only the same settled OFF ticket may bypass its lingering verification lock",view.locked &&
                    view.requestId==ticket && owner.startupReturnedOffTicket==ticket);
                return 0;
            };
            if(which==0){
                const auto deadline=g_inputHostSwitchRecoveryStartDeadline;
                g_inputHostSwitchRecoveryStartDeadline=0;
                inputHostReturnBootConfiguration(g_inputHostVirtualIntentRevision.load());
                g_inputHostSwitchRecoveryStartDeadline=deadline;
                const auto disk=readWriter();
                check("pre-warmup Native return leaves the durable observed root for normal refresh",disk.record &&
                    disk.record->nativeVisibility && disk.record->nativeVisibility->paths.empty() &&
                    disk.record->nativeVisibility->startupRootObservedHidden && !owner.active &&
                    std::find(hidden.begin(),hidden.end(),root)==hidden.end() && !nativeRefreshes && !targetRefreshes &&
                    !inputHostNativeVisibilityHistoryPending());
            }
            {
                std::lock_guard host(g_inputHostMx);std::lock_guard lease(g_msiNativeForegroundMx);
                const bool returned=inputHostNativeVisibilityColdReturnLocked("fixture-startup",true);
                const auto disk=readWriter();
                check("native config returned without consuming the durable mark or claiming a lease",returned &&
                    nv::startupRefreshDeferred && !nv::pending && !owner.active && !owner.nativeVisibilitySession &&
                    disk.record && disk.record->nativeVisibility && disk.record->nativeVisibility->paths.empty() &&
                    disk.record->nativeVisibility->startupRootObservedHidden &&
                    std::find(hidden.begin(),hidden.end(),root)==hidden.end() && !nativeRefreshes && !targetRefreshes);
            }
            if(which==2)nv::startupUntil=0; // Original startup admission expired, not the target's OFF ticket.
            auto result=run(ticket);
            if(which==1){
                const auto disk=readWriter();
                check("live same-root target helper retains the native disk tail",!result.clean() && targetRefreshes==1 &&
                    nativeRefreshes==0 && disk.record && disk.record->nativeVisibility);
                poll=0;result=run(ticket);
            }
            check("target consumer settles independently",result.clean() && !rt::state.coldHistoryPending &&
                rt::state.session->record()->obligations.empty() && hidden==std::vector<std::string>{foreign});
            const auto disk=readWriter();
            check(which==0?"native refresh resumes exactly once after target settlement":which==1?
                "accepted same-root target refresh covers native tail without replay":
                "expired startup preserves refresh-only evidence without refreshing after target settlement",
                nativeRefreshes==unsigned(which==0) && targetRefreshes==unsigned(which==1) && !owner.active &&
                disk.record && !nv::startupRefreshDeferred && !nv::pending &&
                (which==2?(nw::startupRefreshOnly(*disk.record) && disk.record->nativeVisibility->transactionId==tx):
                    !disk.record->nativeVisibility));
        }
        g_msiNativeForegroundTestIo=oldIo;g_msiForegroundTestIo=oldForegroundIo;
        rt::state=std::move(savedTargetState);
        return {checks,failures};
    }
    auto ticket=seed();
    auto result=run(ticket);
    check("same-root Reserved multiOrigin observed hidden root refreshes once; Reserved tail retained",
        !result.clean()&&cycles==1&&hidden.empty()&&rt::state.session->record()->obligations.size()==2);
    {
        std::lock_guard host(g_inputHostMx);
        rt::ColdEnvironment env{ticket,currentPowerGeneration(),"disabled"};
        check("ownPending current and poll do not block themselves",env.current()&&env.pollOwnColdRefresh()==1);
        check("same ticket pending arms existing continuation",inputHostSwitchExecutionBeginColdLocked(ticket,duty::coldExecution::Reason::ContextRetired));
        continuation::state.queued=true;
    }
    const auto passes=continuation::state.coldPasses;
    inputHostPerformSwitchExecutionReturn(ticket);
    check("ownPending observation charges no failure pass",continuation::state.coldPasses==passes&&cycles==1);
    poll=0;result=run(ticket);
    check("terminal original helper allows original full batch settlement",result.clean()&&cycles==1&&rt::state.session->record()->obligations.empty());
    ticket=seed(true);result=run(ticket);
    check("onlyReserved with root never hidden returns locally without a helper",result.clean()&&cycles==0);
    ticket=seed();rootPresent=false;result=run(ticket);
    check("complete census noPresentRoot clears old exact keys with zero cycle",result.clean()&&hidden.empty()&&cycles==0);
    ticket=seed();
    {std::lock_guard identity(g_hidHidePhysicalIdentityMx);g_hidHidePhysicalIdentity.resolved=true;
        g_hidHidePhysicalIdentity.baseContainerDeviceInstanceId=other;}
    result=run(ticket);
    check("currentDifferentRoot preserves old local return without refreshing either root",result.clean()&&cycles==0);
    ticket=seed();censusKnown=false;result=run(ticket);
    check("unknown census preserves duty and issues no helper",!result.clean()&&cycles==0&&!rt::state.session->record()->obligations.empty());
    ticket=seed();auto& owner=g_msiNativeForegroundLease;owner.active=true;owner.profile=ymcc::nativeForeground::Profile::Msi;owner.root="FOREIGN-OWNER";
    result=run(ticket);check("foreign-owner is not bypassed or replaced",!result.clean()&&cycles==0&&owner.active&&owner.root=="FOREIGN-OWNER");owner.active=false;
    ticket=seed();result=run(ticket);const auto oldIntent=g_inputHostVirtualIntentRevision.fetch_add(1);
    {
        std::lock_guard host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
        check("cancel retains original pending helper",!msiColdReturnCleanupLocked("fixture-intent-changed")&&owner.active&&owner.syntheticCycle);
        poll=0;check("cancel terminal clears lease retaining spent receipt",msiColdReturnCleanupLocked("fixture-terminal")&&!owner.active&&owner.coldReturnReceipt.spent);
        const auto refreshed=msiColdReturnCycleStepLocked(ticket,currentPowerGeneration(),oldIntent+1,g_inputHostSwitchRecoveryStartDeadline,root);
        check("same ticket changed intent cannot refund/re-dispatch",refreshed==2&&cycles==1);
    }
    // Aggregate the same original predicate across every actual effect entry;
    // the exact group stays 34 checks even when fixed reachability enters twice.
    check("fresh lease is GPD before effect and has no old native state",effectsProfileValid);
    // Real LaunchScope reservation with deliberately missing creation-return.
    // No helper process is started. It cannot be retired/cleared as Job-complete.
    ticket=seed();
    {
        std::lock_guard host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
        owner.active=true;owner.profile=ymcc::nativeForeground::Profile::Gpd;owner.coldReturnCycle=true;
        owner.coldReturnTicket=ticket;owner.power=3;owner.coldReturnIntent=g_inputHostVirtualIntentRevision;
        owner.coldReturnDeadline=g_inputHostSwitchRecoveryStartDeadline;owner.root=root;owner.locations={location};g_coldReturnCycleOwned=true;
        const auto writer=directory/L"job-not-retired.json";
        owner.nativeRefreshWriter=std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(writer.wstring(),"windows-machine-guid:private-canonical-r2",root,root,std::vector<std::string>{W2U(location)});
        STARTUPINFOW startup{};startup.cb=sizeof(startup);
        auto& scope=*owner.nativeRefreshWriter;
        const bool tracked=scope.ready() && scope.job().prepareTracked(startup,scope.jobName(),{scope.inheritedLease()});
        check("real LaunchScope reserve",tracked && scope.job().idle() &&
            scope.job().tracksExactLease(scope.jobName(),scope.inheritedLease()) && scope.reserve());
        g_msiNativeForegroundCyclePending=true;
        check("JobNotRetired missing creation receipt retains exact writer",!msiColdReturnCleanupLocked("fixture-job-unresolved")&&owner.active&&owner.nativeRefreshWriter);
        // This test owns the known no-create attempt; acknowledge that exact fact.
        owner.nativeRefreshWriter->creationReturned(nullptr);
        // Successful cleanup destroys the original LaunchScope; its original
        // JobGuard destructor/reset closes attribute lists and Job. Never reset
        // a still-unretired writer merely to make the test pass.
        check("known no-create retirement permits cleanup",msiColdReturnCleanupLocked("fixture-no-create-confirmed")&&
            !owner.active&&!owner.nativeRefreshWriter);
    }
    rt::state=rt::State{};rt::state=std::move(savedTargetState);g_msiNativeForegroundLease=MsiNativeForegroundLease{};
    g_msiNativeForegroundCyclePending=false;g_coldReturnCycleOwned=false;g_postHideCycleOwned=false;
    g_msiNativeForegroundTestIo=oldIo;g_msiForegroundTestIo=oldForegroundIo;
    return {checks,failures};
}
#endif

// Additional parameters of the existing native foreground consumer. Real
// private Session/store and actual reserve/issue/return/clear functions execute.
static std::pair<unsigned,unsigned> expiredPreTargetReturnChecks(){
    unsigned checks=0,failures=0;
    const auto check=[&](const char* label,bool ok){++checks;if(!ok)++failures;
        std::cout<<(ok?"PASS ":"FAIL ")<<"expired-pre-target-return: "<<label<<"\n";};
    check("expired start receipt is retained in basic logs",nativeLifecycleEventIsBase("input-host-expired-start-config-return"));
    const std::wstring owned=L"USB\\VID_045E&PID_028E\\PRIVATE-OWNED",foreign=L"HID\\VID_1234&PID_5678\\FOREIGN";
    g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.resolved=true;
    g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;g_hardwareWriteGate=true;
    g_inputReady=true;g_inputCaptureStop=g_exitRequested=false;
    g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;
    const std::lock_guard<InputHostMutex> owner(g_inputHostMx);
    for(int row=0;row!=6;++row){
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        const auto now=inputHostStartProtectionNow();
        const auto request=g_virtualStartProtection.admit("steamdeck",now-ymcc::VirtualStartProtection::maxMs).requestId;
        g_inputHostSwitchRecoveryStartRequestId=request;g_inputHostSwitchRecoveryStartPower=3;
        const auto originalDeadline=row==4?now+25000:now;
        g_inputHostSwitchRecoveryStartDeadline=originalDeadline;
        g_inputHostPrepareMayHaveReachedHost=row==3;
        g_hidHideVisibilityJournal={};hidHideCarriedClear("fixture-reset");
        g_hidHideVisibilityJournal.active=true;g_hidHideVisibilityJournal.transactionId="owned-expired-start";
        g_hidHideVisibilityJournal.hiddenByUs={owned};
        g_hidHideVisibilityJournal.cloakChanged=row==5;
        if(row==0) {
            check("old persona transfers the exact owned key",hidHideHoldPhysicalTransaction("persona-changed") &&
                !g_hidHideVisibilityJournal.active && hidHideCarriedSnapshot().ownedTargets==std::vector<std::wstring>{owned});
        }
        std::vector<std::wstring> hidden={owned,foreign};
        unsigned writes=0,reads=0;bool scoped=false;
        g_msiNativeForegroundTestIo.visibility=[&](const auto& key,bool hide){++writes;
            scoped=!hide && key==owned && g_inputHostSwitchRecoveryStartDeadline>inputHostStartProtectionNow() &&
                !g_virtualStartProtection.canContinueExecution(request,"steamdeck",inputHostStartProtectionNow());
            hidden.erase(std::remove(hidden.begin(),hidden.end(),key),hidden.end());return true;};
        g_msiNativeForegroundTestIo.snapshot=[&](auto& snapshot){++reads;snapshot.valid=true;snapshot.hidden=hidden;return row!=1;};
        const auto intent=g_inputHostVirtualIntentRevision.load();const InputHostRuntimeReturnPower power;
        const bool success=inputHostReturnExpiredPreTargetVisibilityLocked("gpd-pre-hide-source-unproven",power,intent+(row==2));
        const bool attempted=row==0 || row==1 || row==5;
        check("one exact unhide and one readback only for a current spent request",writes==unsigned(attempted) && reads==writes &&
            scoped==attempted && std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end());
        check("unverified or separate obligations stay recorded; caller clock restored",success==(row==0) &&
            g_hidHideVisibilityJournal.active==(row!=0) && (row!=5 || g_hidHideVisibilityJournal.cloakChanged) &&
            g_inputHostSwitchRecoveryStartDeadline==originalDeadline && g_inputHostSwitchRecoveryStartRequestId==request);
    }
    g_inputHostPrepareMayHaveReachedHost=false;
    for(const std::string mode:{"carried","elite","steamdeck","dualsense-edge","failed-readback"}){
      for(const bool exited:{true,false}){
        const bool post=mode!="carried";
        const bool badRead=mode=="failed-readback";
        if(badRead&&!exited)continue;
        const std::string persona=post&&!badRead?mode:"steamdeck";
        g_realStickTest.virtualTargetPersona=persona;
        g_inputHostReleaseQuarantined=false;g_inputHostStartBlocked=false;
        g_inputHostFaultHoldsStart=false;
        wchar_t self[MAX_PATH]{};
        const DWORD selfSize=GetModuleFileNameW(nullptr,self,MAX_PATH);
        if(!selfSize || selfSize>=MAX_PATH){check("inert child executable path",false);break;}
        std::wstring command=L"\""+std::wstring(self)+L"\" --gpd-terminal-inert-leaf";
        STARTUPINFOW startup{};startup.cb=sizeof(startup);
        PROCESS_INFORMATION child{};
        const bool created=CreateProcessW(self,command.data(),nullptr,nullptr,FALSE,
                CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,nullptr,&startup,&child)!=FALSE;
        check("actual inert process created",created);
        if(!created)break;
        const auto finishChild=[&]{DWORD code=0;return ResumeThread(child.hThread)!=DWORD(-1) &&
            WaitForSingleObject(child.hProcess,4000)==WAIT_OBJECT_0 && GetExitCodeProcess(child.hProcess,&code) && code==6;};
        if(exited)check("inert process exited before actual Stop",finishChild());
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        const auto now=inputHostStartProtectionNow();
        const auto request=g_virtualStartProtection.admit(persona,now-ymcc::VirtualStartProtection::maxMs).requestId;
        g_inputHostSwitchRecoveryStartRequestId=request;g_inputHostSwitchRecoveryStartPower=3;
        g_inputHostSwitchRecoveryStartDeadline=now;
        g_inputHostProcess=child.hProcess;g_inputHostHello=true;g_inputHostTransportFault=true;
        g_inputHostEpoch=1;g_inputHostRunId="private-retired-hello";
        g_hidHideVisibilityJournal={};hidHideCarriedClear("fixture-stop-reset");
        g_hidHideVisibilityJournal.active=true;g_hidHideVisibilityJournal.transactionId="owned-expired-stop";
        const std::wstring game=L"HID\\VID_045E&PID_028E&IG_00\\PRIVATE-OWNED";
        g_hidHideVisibilityJournal.hiddenByUs={owned};
        if(post){
            g_hidHideVisibilityJournal.transactionId=g_inputHostRunId;
            g_hidHideVisibilityJournal.hiddenByUs.push_back(game);
        }else check("actual Stop starts with only the old persona's carried key",hidHideHoldPhysicalTransaction("persona-changed"));
        std::vector<std::wstring> hidden={owned,foreign};
        if(post)hidden.push_back(game);
        unsigned writes=0,reads=0;bool afterExit=false;
        g_msiNativeForegroundTestIo.visibility=[&](const auto& key,bool hide){
            ++writes;afterExit=!g_inputHostProcess && g_inputHostSwitchRecoveryStartDeadline>inputHostStartProtectionNow();
            if(hide || (key!=owned&&(!post||key!=game)))return false;
            hidden.erase(std::remove(hidden.begin(),hidden.end(),key),hidden.end());return true;
        };
        g_msiNativeForegroundTestIo.snapshot=[&](auto& snapshot){++reads;snapshot.valid=!badRead;snapshot.hidden=hidden;return !badRead;};
        inputHostStopLocked(post?"gpd-post-hide-cycle-unproven":"gpd-pre-hide-source-unproven");
        if(post){
            std::cout<<"POST_HIDE_EXPIRED persona="<<mode<<" exited="<<exited<<" writes="<<writes
                <<" reads="<<reads<<" retained="<<g_hidHideVisibilityJournal.active
                <<" quarantine="<<g_inputHostReleaseQuarantined<<" hidden="<<hidden.size()<<"\n";
            check("post-hide Stop returns only current journal keys after confirmed exit",
                writes==(exited?2u:0u)&&reads==unsigned(exited)&&afterExit==exited&&
                hidden.size()==(exited?1u:3u)&&std::find(hidden.begin(),hidden.end(),foreign)!=hidden.end());
            check("post-hide Stop requires readback and preserves failed ownership",
                g_hidHideVisibilityJournal.active==(!exited||badRead)&&
                g_inputHostReleaseQuarantined==(!exited||badRead)&&(g_inputHostProcess==nullptr)==exited);
            check("post-hide return never reopens the original player budget",
                g_inputHostSwitchRecoveryStartDeadline==now && g_inputHostSwitchRecoveryStartRequestId==request &&
                !g_virtualStartProtection.canContinueExecution(request,persona,inputHostStartProtectionNow()));
        }else
        check(exited?"actual Stop returns the carried key only after exact Host exit":
            "actual Stop retains carried ownership while Host exit is unconfirmed",
            writes==unsigned(exited) && reads==writes && afterExit==exited && !g_hidHideVisibilityJournal.active &&
            (hidHideCarriedSnapshot().ownedTargets.empty()==exited) &&
            (g_inputHostProcess==nullptr)==exited && hidden.size()==(exited?1u:2u) && hidden.back()==foreign &&
            g_inputHostSwitchRecoveryStartDeadline==now && g_inputHostSwitchRecoveryStartRequestId==request);
        if(!exited){
            check("previously suspended inert process subsequently exits naturally",finishChild());
            if(g_inputHostProcess==child.hProcess){CloseHandle(child.hProcess);g_inputHostProcess=nullptr;}
        }
        CloseHandle(child.hThread);
      }
    }
    g_hidHideVisibilityJournal={};g_msiNativeForegroundTestIo={};
    hidHideCarriedClear("fixture-complete");
    g_inputHostSwitchRecoveryStartRequestId=g_inputHostSwitchRecoveryStartPower=g_inputHostSwitchRecoveryStartDeadline=0;
    return {checks,failures};
}

static std::pair<unsigned,unsigned> nativeVisibilityWriteChecks(const char* selector=std::getenv("YMCC_NATIVE_VISIBILITY_CASE")){
    if(selector){
        if(std::strcmp(selector,"startup-refresh")==0)return nativeStartupRefreshChecks();
        if(std::strcmp(selector,"cold-return")==0)return nativeColdReturnWriteChecks();
        if(std::strcmp(selector,"startup-overlap")==0)return nativeColdReturnWriteChecks(true);
        if(std::strcmp(selector,"startup-hosted")==0)return nativeColdReturnWriteChecks(false,true);
        if(std::strcmp(selector,"expired-pre-target")==0)return expiredPreTargetReturnChecks();
        std::cout<<"FAIL native-write-ahead: unknown exact selector\n";return {0,1};
    }
    unsigned checks=0,failures=0;
    auto check=[&](const char* name,bool ok){++checks;if(!ok)++failures;std::cout<<(ok?"PASS ":"FAIL ")<<"native-write-ahead: "<<name<<"\n";};
    using namespace ymcc::nativeRefreshWriter;
    const std::string root="USB\\VID_045E&PID_028E\\PRIVATE-OWNED-ROOT";
    const std::string hid="HID\\VID_045E&PID_028E&IG_01\\PRIVATE-OWNED-HID";
    g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.manufacturer="GPD";g_machineIdentity.product="G1617-01";g_machineIdentity.resolved=true;
    g_msiNativeForegroundLease=MsiNativeForegroundLease{};g_msiNativeForegroundCyclePending=false;
    g_msiNativeForegroundTestIo={};g_msiNativeForegroundTestIo.nativeVisibilityPersistence=true;
    auto& lease=g_msiNativeForegroundLease;lease.profile=ymcc::nativeForeground::Profile::Gpd;lease.root=root;
    lease.locations={L"PCIROOT(0)#PCI(0100)#USBROOT(0)#USB(1)"};
    HidHidePhysicalIdentity source;source.resolved=true;source.deviceInstanceId=hid;source.baseContainerDeviceInstanceId=root;
    HidHideVisibilitySnapshot before;before.valid=true;before.cloaking=true;
    check("real production reserve commits both future paths",msiNativeForegroundDurableHide(source,{root,hid},before));
    auto session=lease.nativeVisibilitySession;
    check("native lease retains exact same durable owner",session&&session->ready()&&session->record()->nativeVisibility&&lease.active);
    if(!session||!session->record()->nativeVisibility)return {checks,failures+1};
    check("reserve commits no issued path",std::all_of(session->record()->nativeVisibility->paths.begin(),session->record()->nativeVisibility->paths.end(),[](const auto& p){return p.phase==VisibilityPathPhase::Reserved;}));
    check("actual issue throat commits root mark",msiNativeForegroundBeforeHideDispatch(root));
    check("unknown path cannot get an issue mark",!msiNativeForegroundBeforeHideDispatch("HID\\VID_045E&PID_028E\\UNRESERVED"));
    msiNativeForegroundClearLeaseLocked();check("clear cannot discard unresolved visibility",lease.active&&lease.nativeVisibilitySession==session);
    HidHideVisibilitySnapshot stillHidden=before;stillHidden.hidden={U2W(root),U2W(hid)};
    check("actual readback still hidden cannot settle issued duty",!msiNativeForegroundDurableReturn(stillHidden)&&session->record()->nativeVisibility->paths.size()==2);
    HidHideVisibilitySnapshot returned=before;returned.hidden={U2W(hid)};
    check("issued root returned; unissued reserved leaf never authorizes unhide",msiNativeForegroundDurableReturn(returned)&&!session->record()->nativeVisibility);
    check("schema2 retained to prevent old-log remigration",session->record()->schemaVersion==kVisibilitySchemaVersion);
    session.reset();msiNativeForegroundClearLeaseLocked();check("settled owner clears without a competing Session",!lease.active&&!lease.nativeVisibilitySession);
    for(const bool mayHaveIssued:{false,true}){
        lease.profile=ymcc::nativeForeground::Profile::Gpd;lease.root=root;
        lease.locations={L"PCIROOT(0)#PCI(0100)#USBROOT(0)#USB(1)"};
        if(!msiNativeForegroundDurableHide(source,{root,hid},before))return {checks,failures+1};
        if(mayHaveIssued && !msiNativeForegroundBeforeHideDispatch(root))return {checks,failures+1};
        auto owner=lease.nativeVisibilitySession;
        unsigned reads=0,writes=0,refreshes=0;
        g_msiNativeForegroundTestIo.snapshot=[&](auto&){++reads;return false;};
        g_msiNativeForegroundTestIo.visibility=[&](const auto&,bool){++writes;return false;};
        g_msiNativeForegroundTestIo.cloak=[&](bool){++writes;return false;};
        g_msiForegroundTestIo.locations=[&](const auto&){++refreshes;return std::vector<std::wstring>{};};
        const bool retired=msiNativeForegroundRestoreLocked("fixture-owner-retired-before-hide");
        if(mayHaveIssued){
            check("an issued mark without a local owned entry still requires readback",!retired && reads==1 && writes==0 && refreshes==0 &&
                lease.active && owner->record()->nativeVisibility && owner->record()->nativeVisibility->paths.size()==2);
        }else{
            check("retiring only reserved paths needs no visibility query write or device refresh",retired && reads==0 && writes==0 && refreshes==0 &&
                !lease.active && !owner->record()->nativeVisibility && !owner->record()->active);
        }
        if(lease.active){
            if(!msiNativeForegroundDurableReturn(before))return {checks,failures+1};
            msiNativeForegroundClearLeaseLocked();
        }
        g_msiNativeForegroundTestIo.snapshot={};g_msiNativeForegroundTestIo.visibility={};g_msiNativeForegroundTestIo.cloak={};
        g_msiForegroundTestIo.locations={};
    }
    lease.profile=ymcc::nativeForeground::Profile::Gpd;lease.root=root;lease.locations={L"PCIROOT(0)#PCI(0100)#USBROOT(0)#USB(1)"};
    check("next native period reserves on the same durable file",msiNativeForegroundDurableHide(source,{root},before));
    session=lease.nativeVisibilitySession;if(!session)return {checks,failures+1};
    check("next actual dispatch mark",msiNativeForegroundBeforeHideDispatch(root));
    const auto parent=ymcc::targetReturn::process::capture(GetCurrentProcess());
    Attempt attempt;attempt.attemptId="fixture-helper-not-created";attempt.parent=*parent;
    attempt.jobName=std::string(jobPrefix)+attempt.attemptId;attempt.physicalRoot=root;attempt.deviceInstanceId=root;
    attempt.locationPaths={"PCIROOT(0)#PCI(0100)#USBROOT(0)#USB(1)"};
    check("same Session records helper reservation without reopening owner",session->reserve(session->record()->revision,attempt));
    check("configuration return succeeds before helper retirement",msiNativeForegroundDurableReturn(before)&&session->record()->nativeVisibility&&session->record()->nativeVisibility->paths.empty());
    msiNativeForegroundClearLeaseLocked();check("clear retains empty visibility envelope while helper duty lives",lease.active&&session->record()->active.has_value());
    // This fixture itself performed no CreateProcess, and still owns the exact
    // pre-create reservation; no unknown/dead external producer is settled here.
    check("actual known pre-create reservation settles",session->settle(session->record()->revision,attempt.attemptId));
    session.reset();msiNativeForegroundClearLeaseLocked();check("helper retirement permits final durable clear",!lease.active&&!lease.nativeVisibilitySession);
    // Actual R3 bridge and common cold dispatcher; only physical IO is inert.
    g_inputHostProcess=nullptr;g_inputHostEpoch=0;g_inputHostHello=false;g_inputHostPrepared=false;
    g_inputHostNeutralized=false;g_inputHostActive=false;g_inputHostReleaseQuarantined=false;
    g_hidHideVisibilityJournal=HidHideVisibilityJournal{};g_inputHostTransportFault=false;
    g_inputCaptureStop=false;g_exitRequested=false;g_inputHostExitFence=false;
    g_inputReady=true;g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;
    g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
    g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
    ymcc::inputHost::switchExecutionReturnRuntime::state={};g_inputHostSwitchExecutionReturnPending=false;
    ymcc::inputHost::nativeVisibilityReturn::pending=false;
    auto ticket=g_virtualStartProtection.admit("steamdeck",inputHostStartProtectionNow()).requestId;
    unsigned deferredCalls=0;
    g_msiNativeForegroundTestIo.coldReturn=[&](const char*){++deferredCalls;ymcc::inputHost::nativeVisibilityReturn::pending=true;return false;};
    {
        std::lock_guard<InputHostMutex> host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
        check("failed native return arms original cold R3",!inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-return-pending") &&
            ymcc::inputHost::switchExecutionReturnRuntime::state.pending && ymcc::inputHost::switchExecutionReturnRuntime::state.requestId==ticket);
        const auto deadline=ymcc::inputHost::switchExecutionReturnRuntime::state.deadline;
        const auto passes=ymcc::inputHost::switchExecutionReturnRuntime::state.coldPasses;
        for(unsigned n=0;n<1000;++n)(void)inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-same-return");
        check("same-owner source storm performs no additional cold IO",deferredCalls==1);
        check("repeat native defer renews neither deadline nor passes",deadline==ymcc::inputHost::switchExecutionReturnRuntime::state.deadline &&
            passes==ymcc::inputHost::switchExecutionReturnRuntime::state.coldPasses);
        check("native debt is visible to original history gate",!inputHostTargetReturnHistorySettledLocked());
    }
    for(unsigned n=0;n<10;++n)(void)inputHostPerformColdStartupReturn();
    check("startup storm defers to the same cold owner",deferredCalls==1);
    unsigned continued=0;
    g_msiNativeForegroundTestIo.coldReturn=[&](const char*){++continued;ymcc::inputHost::nativeVisibilityReturn::pending=false;return true;};
    {
        std::lock_guard<InputHostMutex> host(g_inputHostMx);
        const auto result=inputHostTargetReturnColdPassLocked(ticket,currentPowerGeneration(),"steamdeck");
        check("actual common cold pass consumes native responsibility first",result.clean()&&continued==1&&inputHostTargetReturnHistorySettledLocked());
        check("cold configuration return creates no Host",!g_inputHostProcess&&!g_inputHostHello&&!g_hidHideVisibilityJournal.active);
        g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";g_virtualStartProtection.cancel(inputHostStartProtectionNow());
        check("OFF retires the old continuation instead of reopening ON",!inputHostSwitchExecutionAwaitingLocked(ticket)&&
            !ymcc::inputHost::switchExecutionReturnRuntime::state.pending&&!g_inputHostProcess);
    }
    {
        using namespace ymcc::inputHost::switchExecutionReturnRuntime;
        std::lock_guard<InputHostMutex> host(g_inputHostMx);std::lock_guard native(g_msiNativeForegroundMx);
        const auto savedTick=g_gpdPreHostFixtureTick;
        g_gpdPreHostFixtureTick=10000;
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        state={};
        const auto off=g_virtualStartProtection.admit("disabled",inputHostStartProtectionNow()).requestId;
        check("OFF opens its original cold continuation",inputHostSwitchExecutionBeginColdLocked(off,
            ymcc::targetReturn::coldExecution::Reason::ContextRetired));
        const auto deadline=state.deadline;
        unsigned observations=0;
        bool proved=true;
        g_msiNativeForegroundTestIo.coldReturn=[&](const char*){++observations;return proved;};
        check("current pending OFF return excludes a competing native observation",
            !inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-off-pending") && observations==0 && state.pending);
        // Recreate the completion receipt written by the cold worker: same
        // ticket and deadline, successful return proven, no work left queued.
        state.returned=true;
        retireLocked("fixture-off-return-proven");
        check("OFF success leaves the same cold ticket visible",
            g_virtualStartProtection.finish(off,"success",inputHostStartProtectionNow()) &&
            g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId==off && state.cold && !state.pending);
        check("settled OFF return passes the original observation before deadline",
            inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-before-deadline") && observations==1);
        g_gpdPreHostFixtureTick=deadline;
        const auto beforeExpired=observations;
        check("settled OFF return passes the original observation at its old deadline",
            inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-at-deadline") && observations==beforeExpired+1);
        proved=false;
        ++g_gpdPreHostFixtureTick;
        const auto beforeDecline=observations;
        check("the original observation can still decline after a historical success",
            !inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-current-decline") && observations==beforeDecline+1 &&
            !state.pending && state.requestId==off && state.deadline==deadline);
        proved=true;
        state.returned=false;
        const auto beforeUnproved=observations;
        check("unproven expired return still blocks without another observation",
            !inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-expired-unproven") && observations==beforeUnproved);
        g_gpdPreHostFixtureTick=deadline-1;
        state.coldPasses=3;
        check("unproven exhausted return still blocks before deadline",
            !inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-exhausted-unproven") && observations==beforeUnproved);
        g_gpdPreHostFixtureTick=deadline+1;
        const auto next=g_virtualStartProtection.admit("disabled",inputHostStartProtectionNow()).requestId;
        check("an old expired return does not block a different admission",next!=off &&
            inputHostNativeVisibilityColdReturnOrQueueLocked("fixture-different-ticket") && observations==beforeUnproved+1);
        state={};
        g_gpdPreHostFixtureTick=savedTick;
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        g_msiNativeForegroundTestIo.coldReturn={};
    }
    // Real HandleWork + real cold entry, with device effect leaves inert.
    // This is not actual SDK creation or external game-input acceptance.
    unsigned liveReads=0,liveWrites=0,liveDiscoveries=0;
    g_msiNativeForegroundLease=MsiNativeForegroundLease{};
    g_msiNativeForegroundRetry=MsiNativeForegroundRetry{};
    g_msiNativeForegroundCyclePending=false;g_postHideCycleOwned=false;
    g_msiNativeForegroundObserverActive=true;g_controllerFrontendIsolationEnabled=true;
    g_msiNativeForegroundPowerHold=false;g_msiNativeForegroundEdge=23;
    g_inputHostPowerAdmissionRevoked=false;g_inputHostVirtualIntentWriters=0;
    g_msiNativeForegroundTestIo={};g_msiNativeForegroundTestIo.nativeVisibilityPersistence=true;
    g_msiNativeForegroundTestIo.ui=[](){return true;};
    g_msiNativeForegroundTestIo.snapshot=[&](auto&){++liveReads;return false;};
    g_msiNativeForegroundTestIo.visibility=[&](const auto&,bool){++liveWrites;return false;};
    g_msiNativeForegroundTestIo.cloak=[&](bool){++liveWrites;return false;};
    g_msiNativeForegroundTestIo.candidates=[&](){++liveDiscoveries;return std::vector<HidHidePhysicalIdentity>{};};
    g_msiNativeForegroundTestIo.queue=[](){};
    g_inputHostProcess=reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
    g_inputHostEpoch=4;g_inputHostHello=g_inputHostPrepared=g_inputHostActive=g_inputHostNeutralized=true;
    g_hidHideVisibilityJournal.active=true;
    for(const auto* persona:{"steamdeck","dualsense-edge","elite"}){
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona=persona;
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        (void)g_virtualStartProtection.admit(persona,inputHostStartProtectionNow());
        ymcc::inputHost::switchExecutionReturnRuntime::state={};g_inputHostSwitchExecutionReturnPending=false;
        ymcc::inputHost::nativeVisibilityReturn::pending=false;
        for(unsigned n=0;n<1000;++n)msiNativeForegroundHandleWork();
        const std::string label=std::string("live ")+persona+" UI storm creates no native debt or cold ticket";
        check(label.c_str(),!inputHostNativeVisibilityHistoryPending() &&
            !ymcc::inputHost::switchExecutionReturnRuntime::state.pending && !g_inputHostSwitchExecutionReturnPending &&
            g_inputHostProcess && g_inputHostEpoch==4 && g_inputHostActive && g_hidHideVisibilityJournal.active);
    }
    check("live persona UI never reads or writes visibility nor discovers sources",liveReads==0&&liveWrites==0&&liveDiscoveries==0);
    // Drop the inert handle before any cleanup/OS handle consumer can run.
    g_inputHostProcess=nullptr;g_inputHostEpoch=0;
    g_inputHostHello=g_inputHostPrepared=g_inputHostActive=g_inputHostNeutralized=false;
    g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
    g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
    g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
    ymcc::inputHost::switchExecutionReturnRuntime::state={};g_inputHostSwitchExecutionReturnPending=false;
    ymcc::inputHost::nativeVisibilityReturn::pending=true;
    unsigned debtCalls=0;
    g_msiNativeForegroundTestIo.coldReturn=[&](const char*){
        ++debtCalls;ymcc::inputHost::nativeVisibilityReturn::pending=false;return true;};
    msiNativeForegroundHandleWork();
    check("native OFF can enter cold observer despite its own known history",debtCalls==1&&!inputHostNativeVisibilityHistoryPending());
    check("native OFF rechecks facts after return before original source admission",liveDiscoveries==1&&liveWrites==0);
    // Exercise the actual ordinary-isolation UI-edge publisher, early target
    // history gate, worker logger and resident lane. No carrier, real Host,
    // input dispatch, HID I/O or game runs here. The caller supplies inert UI
    // correlation tokens rather than claiming a presented overlay.
    const auto beforeGate=g_domainLogEnabled[1].load();
    const auto beforeDiscoveries=liveDiscoveries;
    auto& targetState=ymcc::inputHost::targetReturnRuntime::state;
    const auto beforeTargetHistory=targetState.coldHistoryPending;
    unsigned admissionQueues=0;
    g_msiNativeForegroundTestIo.queue=[&](){++admissionQueues;};
    for(const bool detail:{false,true}){
        g_domainLogEnabled[1].store(detail);
        const uint64_t token=detail?640012:640011;
        targetState.coldHistoryPending=true;
        const auto before=liveDiscoveries;
        const auto beforeEdge=g_msiNativeForegroundEdge.load();
        msiNativeForegroundUiEvent(true,false,nullptr,token,3);
        check(detail?"admission on queues same published edge":"admission off queues same published edge",
              g_msiNativeForegroundEdge.load()==beforeEdge+1 && admissionQueues==(detail?2U:1U));
        for(unsigned n=0;n<64;++n)msiNativeForegroundHandleWork();
        check(detail?"admission on retains cold target gate":"admission off retains cold target gate",
              targetState.coldHistoryPending && liveDiscoveries==before && liveReads==0 && liveWrites==0);
        // Model completion of the previous owner, not a bypass of its gate.
        targetState.coldHistoryPending=false;
        msiNativeForegroundHandleWork();
        check(detail?"admission on forwards after cold target settlement":"admission off forwards after cold target settlement",
              liveDiscoveries==before+1 && liveWrites==0);
    }
    targetState.coldHistoryPending=beforeTargetHistory;
    g_domainLogEnabled[1].store(beforeGate);
    flushNativeLifecycleLogs();
    const auto receipts=[&](const wchar_t* file){
        std::vector<json> records;
        std::ifstream input(fspath::path(g_appDataDir)/file,std::ios::binary);
        for(std::string line;std::getline(input,line);){
            auto row=json::parse(line,nullptr,false);
            if(row.is_object()&&row.value("event",std::string{})=="native-foreground-admission")
                records.push_back(std::move(row));
        }
        return records;
    };
    const auto resident=receipts(L"native-lifecycle.log");
    for(const uint64_t token:{640011ULL,640012ULL}){
        const auto it=std::find_if(resident.begin(),resident.end(),[&](const json& r){
            return r.value("phase",std::string{})=="overlay-edge" && r.value("summonGeneration",uint64_t{})==token;
        });
        unsigned reject=0,pass=0,total=0;
        if(it!=resident.end())for(const auto& r:resident){
            if(r.value("phase",std::string{})!="worker-decision" || r.value("isolationPower",uint64_t{})!=3 ||
                r.value("edge",uint64_t{})!=it->value("edge",uint64_t{}))continue;
            ++total;
            if(r.value("reason",std::string{})=="cold-target-return-pending" && r.value("coldTargetReturnPending",false))++reject;
            if(r.value("reason",std::string{})=="initial-predicate-passed" && !r.value("coldTargetReturnPending",true))++pass;
        }
        check(token==640011?"admission off retains one rejection and one pass on exact edge":
                            "admission on retains one rejection and one pass on exact edge",total==2&&reject==1&&pass==1);
    }
    check("admission diagnostics stay resident with no device mutation",receipts(L"native-detail.log").empty()&&
          liveDiscoveries==beforeDiscoveries+2&&liveReads==0&&liveWrites==0);
    g_msiNativeForegroundObserverActive=false;
    g_msiNativeForegroundLease=MsiNativeForegroundLease{};
    g_msiNativeForegroundTestIo={};
    return {checks,failures};
}
