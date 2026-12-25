// Included after the native controller lifecycle implementations.
#include "external_controller_priority_policy.h"
#include "external_controller_priority_ledger.h"
#include <usbioctl.h>
#include <usbiodef.h>

struct ExternalPriorityDevice {
    HidHidePhysicalIdentity source; std::string location; bool internal=false, external=false;
    const char* roleEvidence="unknown";
};
struct ExternalPriorityRuntime {
    bool loaded=false, storeInvalid=false, enabled=false, active=false, returning=false, takingOver=false, releasePending=false;
    ULONGLONG takeoverSince=0, failedSourceAbsentSince=0;
    std::string lastAttemptRoot,lastAttemptLocation;
    bool discoveryReported=false;
    ULONGLONG bleDetailDue=0;
    std::wstring singleExternalRoute;
    bool builtinHidden=false, externalPresent=false;
    std::string state="off", reason="policy-disabled", externalRoot, builtinRoot, builtinLocation;
    ymcc::externalpad::VisibilityDebt debt;
    ymcc::externalpad::Arbitration arbitration;
    ymcc::externalpad::Arbitration uiArbitration;
    alignas(std::atomic_ref<ULONGLONG>::required_alignment) ULONGLONG nextTick=0;
    ULONGLONG retryAt=0, auditAt=0, discoveryAt=0;
    ULONGLONG ledgerReadRetryAt=0;
    DWORD ledgerReadRetryDelayMs=1000;
    unsigned discoveryTopology=0;
    std::vector<ExternalPriorityDevice> discovered;
    ymcc::externalpad::Candidate admittedExternal;
    std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> pausedLoan;
    bool auditReadDeferred=false;
    uint64_t power=0;
    HANDLE cycleProcess=nullptr;
    ULONGLONG cycleStarted=0;
    // Win5: a terminal builtin refresh can race XInput re-enumeration.
    ULONGLONG verifyExternalUntil=0;
    uint64_t cycleSuspend=0;
    unsigned verifyExternalReads=0;
    bool retryAfterTopologyRace=false, topologyRetrySpent=false;
    bool cycleRestoring=false, cycleReturnVerified=false;
    unsigned returnCycleAttempts=0;
    uint64_t lastEnabledRevision=0;
    bool disabledPolicyKnown=false;
    std::string disabledPolicyStamp;
    ULONGLONG disabledPolicyReadAt=0;
    uint64_t disabledPolicyEpoch=0;
};
static void gamepadResetNativeState(bool requireRelease);
static void externalPriorityNativeMouseReoffer();
static std::mutex g_externalPriorityMx;
static ExternalPriorityRuntime g_externalPriority;
struct ExternalPriorityUiInput {
    unsigned slot=4, topology=0;
    uint64_t power=0;
    ULONGLONG deadline=0;
    std::string path;
};
static ExternalPriorityUiInput g_externalPriorityUiInput;
static std::atomic<uint64_t> g_externalPrioritySettingsEpoch{0};
static void externalPrioritySettingsChanged() noexcept {
    g_externalPrioritySettingsEpoch.fetch_add(1,std::memory_order_release);
}
static std::wstring externalPriorityDebtPath(){return app_data_dir()+L"\\external-controller-priority-return-v1.json";}
static bool externalPriorityHasDebt(const ymcc::externalpad::VisibilityDebt& d){return !d.hiddenPaths.empty() || !d.applications.empty() || d.cloakChanged || d.refreshPending;}
static bool externalPriorityDesired(bool quietInactive=false){
    auto& r=g_externalPriority;
    const auto now=GetTickCount64();
    const auto epoch=g_externalPrioritySettingsEpoch.load(std::memory_order_acquire);
    std::string stamp;
    const bool reuseFalse=quietInactive && r.disabledPolicyKnown && r.disabledPolicyEpoch==epoch &&
        now>=r.disabledPolicyReadAt && now-r.disabledPolicyReadAt<30000;
    using ymcc::monitorGameRules::Notice;
    const auto notice=quietInactive?ymSettingsInactiveNotice(now):Notice::Unavailable;
    if(reuseFalse && notice==Notice::Quiet) return false;
    bool unchanged=false;
    const auto ownership=quietInactive
        ? ymSettingsInactiveField("input","ownership",reuseFalse&&notice==Notice::Unavailable?r.disabledPolicyStamp:std::string{},stamp,unchanged)
        : ymSettingsField("input","ownership");
    if(unchanged)return false;
    r.disabledPolicyKnown=false;
    const auto flag=ownership.is_object()?ownership.find("externalControllerPriority"):ownership.end();
    const bool enabled=flag!=ownership.end() && flag->is_boolean() && flag->get<bool>();
    if(!enabled && !stamp.empty()){
        r.disabledPolicyStamp=std::move(stamp);r.disabledPolicyReadAt=now;
        r.disabledPolicyEpoch=epoch;r.disabledPolicyKnown=true;
    }
    return enabled;
}
static void externalPriorityStatus(const char* state,const std::string& reason){
    auto& r=g_externalPriority;
    if(r.state==state && r.reason==reason)return;
    r.state=state;r.reason=reason;g_externalPriorityRevision.fetch_add(1,std::memory_order_release);
    json hidden=json::array();for(const auto& p:r.debt.hiddenPaths)hidden.push_back(W2U(p));
    appendNativeLifecycleLog("external-controller-priority",{{"state",state},{"reason",reason},
        {"enabled",r.enabled},{"externalRoot",r.externalRoot},{"builtinRoot",r.builtinRoot},
        {"builtinLocation",r.builtinLocation},{"ownedHiddenPaths",hidden},
        {"virtualSuspended",g_externalPriorityVirtualSuspended.load()},
        {"externalPresent",r.externalPresent},{"builtinHidden",r.builtinHidden},
        {"powerGeneration",currentPowerGeneration()},{"hostEpoch",inputHostEpochToken()},
        {"requestedPersona",inputHostConfiguredPersona()},{"directExternalPassthrough",true},
        {"steamConsumptionProven",false},{"owner","existing-input-lifecycle-worker"}});
}
static json externalControllerPrioritySnapshot(){
    std::unique_lock<std::mutex> lock(g_externalPriorityMx,std::try_to_lock);
    json snapshot=json::object();
    if(!lock.owns_lock()){
        snapshot.emplace("enabled",g_externalPriorityPolicyEnabled.load(std::memory_order_acquire));
        snapshot.emplace("state","transitioning");
        snapshot.emplace("reason","lifecycle-busy");
        snapshot.emplace("virtualSuspended",g_externalPriorityVirtualSuspended.load());
        snapshot.emplace("externalPresent",false);
        snapshot.emplace("builtinHidden",false);
    }else{
        const auto& r=g_externalPriority;
        snapshot.emplace("enabled",r.enabled);
        snapshot.emplace("state",r.state);
        snapshot.emplace("reason",r.reason);
        snapshot.emplace("externalPresent",r.externalPresent);
        snapshot.emplace("builtinHidden",r.builtinHidden);
        snapshot.emplace("virtualSuspended",g_externalPriorityVirtualSuspended.load());
    }
    return snapshot;
}
// A USB root on a non-user-connectable port is internal. USB bus/VID/slot0
// alone never establish this. Unsupported IOCTL is unknown, not internal.
static int externalPriorityUsbHopKind(const std::string& root,json* evidence=nullptr,DWORD desiredAccess=GENERIC_WRITE){
    json detail;if(evidence)detail={{"node",root},{"desiredAccess",desiredAccess}};
    const auto done=[&](int result,const char* reason){
        if(evidence){detail["portKind"]=result;detail["reason"]=reason;*evidence=std::move(detail);}return result;
    };
    DEVINST node=0,parent=0;auto wide=U2W(root);
    const auto locate=CM_Locate_DevNodeW(&node,wide.data(),CM_LOCATE_DEVNODE_NORMAL);
    if(locate!=CR_SUCCESS){if(evidence)detail["configRet"]=locate;return done(-1,"locate-failed");}
    const auto parentRc=CM_Get_Parent(&parent,node,0);
    if(parentRc!=CR_SUCCESS){if(evidence)detail["configRet"]=parentRc;return done(-1,"parent-failed");}
    ULONG port=0,bytes=sizeof(port),type=0;
    const auto addressRc=CM_Get_DevNode_Registry_PropertyW(node,CM_DRP_ADDRESS,&type,&port,&bytes,0);
    if(evidence){detail["addressConfigRet"]=addressRc;detail["addressType"]=type;detail["addressBytes"]=bytes;detail["port"]=port;}
    if(addressRc!=CR_SUCCESS || !port || bytes!=sizeof(port) || type!=REG_DWORD)return done(-1,"port-address-unproven");
    wchar_t parentId[MAX_DEVICE_ID_LEN]{};
    const auto idRc=CM_Get_Device_IDW(parent,parentId,MAX_DEVICE_ID_LEN,0);
    if(idRc!=CR_SUCCESS){if(evidence)detail["configRet"]=idRc;return done(-1,"parent-id-failed");}
    if(evidence)detail["parent"]=W2U(parentId);
    HDEVINFO set=SetupDiGetClassDevsW(&GUID_DEVINTERFACE_USB_HUB,nullptr,nullptr,DIGCF_PRESENT|DIGCF_DEVICEINTERFACE);
    if(set==INVALID_HANDLE_VALUE){if(evidence)detail["win32Error"]=GetLastError();return done(-1,"hub-enumeration-failed");}
    int result=-1;const char* reason="exact-parent-hub-interface-missing";
    for(DWORD i=0;;++i){
        SP_DEVICE_INTERFACE_DATA iface{};iface.cbSize=sizeof(iface);
        if(!SetupDiEnumDeviceInterfaces(set,nullptr,&GUID_DEVINTERFACE_USB_HUB,i,&iface))break;
        DWORD count=0;SetupDiGetDeviceInterfaceDetailW(set,&iface,nullptr,0,&count,nullptr);
        if(count<sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W) || count>65536)continue;
        std::vector<BYTE> storage(count);auto* detailPath=reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(storage.data());
        detailPath->cbSize=sizeof(*detailPath);SP_DEVINFO_DATA dev{};dev.cbSize=sizeof(dev);
        if(!SetupDiGetDeviceInterfaceDetailW(set,&iface,detailPath,count,nullptr,&dev))continue;
        const auto id=hidHideDeviceInstanceId(set,dev);
        if(hidHideUpper(id)!=hidHideUpper(W2U(parentId)))continue;
        // Connector properties are a query, not a port write. OneX explicitly
        // requests a zero-access query handle; legacy callers keep their access.
        HANDLE hub=CreateFileW(detailPath->DevicePath,desiredAccess,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,0,nullptr);
        if(hub==INVALID_HANDLE_VALUE){if(evidence)detail["openError"]=GetLastError();reason="hub-open-failed";break;}
        const bool readOnlyQuery=desiredAccess==0;
        std::vector<BYTE> info(sizeof(USB_PORT_CONNECTOR_PROPERTIES)+(readOnlyQuery?0:4096));
        auto* props=reinterpret_cast<USB_PORT_CONNECTOR_PROPERTIES*>(info.data());props->ConnectionIndex=port;
        DWORD returned=0;
        bool queried=DeviceIoControl(hub,IOCTL_USB_GET_PORT_CONNECTOR_PROPERTIES,props,(DWORD)info.size(),props,(DWORD)info.size(),&returned,nullptr)!=FALSE;
        const DWORD firstError=queried?ERROR_SUCCESS:GetLastError();
        if(evidence){detail["queryError"]=firstError;detail["returnedBytes"]=returned;detail["queryAttempts"]=1;}
        if(readOnlyQuery && queried && returned>=sizeof(USB_PORT_CONNECTOR_PROPERTIES)){
            const ULONG actual=props->ActualLength;if(evidence)detail["actualLength"]=actual;
            if(actual<sizeof(USB_PORT_CONNECTOR_PROPERTIES) || actual>65536){queried=false;if(evidence)detail["queryError"]=ERROR_INVALID_DATA;}
            else if(actual>info.size()){
                info.assign(actual,0);props=reinterpret_cast<USB_PORT_CONNECTOR_PROPERTIES*>(info.data());props->ConnectionIndex=port;
                queried=DeviceIoControl(hub,IOCTL_USB_GET_PORT_CONNECTOR_PROPERTIES,props,(DWORD)info.size(),props,(DWORD)info.size(),&returned,nullptr)!=FALSE;
                const DWORD secondError=queried?ERROR_SUCCESS:GetLastError();
                if(evidence){detail["queryAttempts"]=2;detail["queryError"]=secondError;detail["returnedBytes"]=returned;}
                if(queried && (returned<sizeof(USB_PORT_CONNECTOR_PROPERTIES) || props->ActualLength>info.size() || props->ActualLength<sizeof(USB_PORT_CONNECTOR_PROPERTIES))){queried=false;if(evidence)detail["queryError"]=ERROR_INVALID_DATA;}
            }
        }
        if(queried && returned>=sizeof(USB_PORT_CONNECTOR_PROPERTIES)){
            result=props->UsbPortProperties.PortIsUserConnectable?1:0;reason=result?"user-connectable":"non-user-connectable";
        }else reason=queried?"connector-reply-incomplete":"connector-query-failed";
        CloseHandle(hub);break;
    }
    SetupDiDestroyDeviceInfoList(set);return done(result,reason);
}
// Internal behind an internal hub must also have an internal upstream port.
// A soldered controller inside a removable USB dock is still external.
static int externalPriorityUsbPortKindWithEvidence(const std::string& root,json* evidence,DWORD desiredAccess){
    std::string current=root;bool observed=false;json hops;if(evidence)hops=json::array();
    const auto done=[&](int result,const char* reason){if(evidence)*evidence={{"portKind",result},{"reason",reason},{"desiredAccess",desiredAccess},{"hops",hops}};return result;};
    for(unsigned depth=0;depth<16;++depth){
        const auto upper=hidHideUpper(current);
        if(upper.rfind("USB\\ROOT_HUB",0)==0)return done(observed?0:-1,observed?"internal-through-root-hub":"no-device-hop");
        if(upper.rfind("USB\\VID_",0)!=0)return done(-1,"non-usb-ancestor");
        json hop;const int kind=externalPriorityUsbHopKind(current,evidence?&hop:nullptr,desiredAccess);
        if(evidence)hops.push_back(std::move(hop));if(kind!=0)return done(kind,kind==1?"user-connectable-hop":"hop-unproven");
        observed=true;DEVINST node=0,parent=0;auto wide=U2W(current);
        if(CM_Locate_DevNodeW(&node,wide.data(),CM_LOCATE_DEVNODE_NORMAL)!=CR_SUCCESS ||
            CM_Get_Parent(&parent,node,0)!=CR_SUCCESS)return done(-1,"ancestor-changed");
        wchar_t id[MAX_DEVICE_ID_LEN]{};if(CM_Get_Device_IDW(parent,id,MAX_DEVICE_ID_LEN,0)!=CR_SUCCESS)return done(-1,"ancestor-id-failed");
        current=W2U(id);
    }
    return done(-1,"ancestor-depth-exhausted");
}
static int externalPriorityUsbPortKind(const std::string& root){
    return externalPriorityUsbPortKindWithEvidence(root,nullptr,GENERIC_WRITE);
}
static bool externalPriorityKnownHandheld(){
    return g_machineIdentity.resolved && g_machineIdentity.family!=YmccFamily::Unknown &&
        !g_machineIdentity.deviceClass.empty() && !g_machineIdentity.inputHidKey.empty();
}
static bool externalPriorityMsiBuiltin(const HidHidePhysicalIdentity& c){
    return msiClawKnownBoardAuthority() && c.vendorId==0x0DB0 && (c.productId==0x1901 || c.productId==0x1902) &&
        hidHideUpper(c.baseContainerDeviceInstanceId).rfind("USB\\VID_0DB0&PID_",0)==0;
}
static bool externalPriorityRogXboxBuiltin(const HidHidePhysicalIdentity& c){
    if(!g_machineIdentity.resolved || !c.resolved || c.vendorId!=0x0B05)return false;
    // The same DMI -> model -> PID binding used by native ROG input discovery.
    // Neither an Xbox-compatible ID, controller activity nor slot zero is authority.
    const bool ally=g_machineIdentity.deviceClass=="HandheldCompanion.Devices.XboxROGAlly" &&
        g_machineIdentity.inputHidKey=="rog-xbox:0x1B4C" && c.productId==0x1B4C;
    const bool allyX=g_machineIdentity.deviceClass=="HandheldCompanion.Devices.XboxROGAllyX" &&
        g_machineIdentity.inputHidKey=="rog-xbox:0x1ABE" && c.productId==0x1ABE;
    if(!ally && !allyX)return false;
    const auto root=hidHideUpper(c.baseContainerDeviceInstanceId);
    return root.rfind(ally?"USB\\VID_0B05&PID_1B4C\\":"USB\\VID_0B05&PID_1ABE\\",0)==0;
}
static bool externalPrioritySlot(const HidHidePhysicalIdentity& c,unsigned& slot,unsigned* topologyOut=nullptr,uint64_t* powerOut=nullptr){
    const auto sampledTopology=g_xinputTopologyEpoch.load(std::memory_order_acquire);
    const auto sampledPower=currentPowerGeneration();
    if(g_powerLifecycle.load()!=PowerLifecycle::Ready)return false;
    slot=4;if(c.baseContainerDevicePath.empty() || !ymccOpenXInputAvailable() || !g_ymccOpenXInputGetUserIndex)return false;
    BYTE index=255;
    if(g_ymccOpenXInputGetUserIndex(U2W(c.baseContainerDevicePath).c_str(),&index)!=0 || index>=4)return false;
    XINPUT_STATE state{};if(ymccXInputGetState14(index,&state)!=ERROR_SUCCESS)return false;
    // Reverse binding after the read guards a topology reorder during sampling.
    wchar_t path[4096]{};DWORD count=4096;
    if(!g_ymccOpenXInputGetDevicePath || g_ymccOpenXInputGetDevicePath(index,path,&count)!=0 || count>=4096 ||
        hidHideUpper(W2U(path))!=hidHideUpper(c.baseContainerDevicePath))return false;
    if(g_powerLifecycle.load()!=PowerLifecycle::Ready || sampledPower!=currentPowerGeneration() ||
        sampledTopology!=g_xinputTopologyEpoch.load(std::memory_order_acquire))return false;
    slot=index;if(topologyOut)*topologyOut=sampledTopology;if(powerOut)*powerOut=sampledPower;return true;
}
// gamepadReadState owns this same mutex while choosing the canonical slot.
// Publish the entire tuple under it; four independent atomics alone can mix
// a new mask with old context during same-generation slot reordering.
static bool externalPriorityCandidateContextCurrent(const ymcc::externalpad::Candidate& candidate){
    return candidate.topology==g_xinputTopologyEpoch.load(std::memory_order_acquire) &&
        candidate.power==currentPowerGeneration() && g_powerLifecycle.load()==PowerLifecycle::Ready;
}
static bool externalPriorityPublishSource(const ymcc::externalpad::Candidate& c,ULONGLONG now,
        std::optional<std::uint64_t> suspend={}){
    std::lock_guard<std::mutex> sampleLock(g_gamepadReadMx);
    if(!externalPriorityCandidateContextCurrent(c) ||
        (suspend && (*suspend!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
                     !g_inputReady.load(std::memory_order_acquire))))return false;
    g_externalPrioritySourceMask=1u<<c.slot;
    g_externalPrioritySourceDeadline=now+1200;
    g_externalPrioritySourceTopology=c.topology;
    g_externalPrioritySourcePower=c.power;
    return true;
}
static bool externalPriorityNativeInputOnly(){
    return inputHostConfiguredPersona()=="disabled";
}
static void externalPriorityRetireReadOnlyNativeSource(){
    const auto& r=g_externalPriority;
    if(!r.loaded || r.storeInvalid || r.active || r.returning || r.takingOver ||
        r.releasePending || r.builtinHidden || r.cycleProcess || externalPriorityHasDebt(r.debt) ||
        g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) ||
        (r.enabled && !externalPriorityNativeInputOnly()))return;
    if(!g_externalPrioritySourceMask.exchange(0,std::memory_order_acq_rel))return;
    g_externalPrioritySourceDeadline.store(0,std::memory_order_release);
    gamepadResetNativeState(true);
    externalPriorityNativeMouseReoffer();
    msiNativeForegroundUiEvent(true);
}
static void externalPriorityRetireStaleReadOnlyNativeSource(){
    if(!g_externalPrioritySourceMask.load(std::memory_order_acquire))return;
    if(GetTickCount64()>g_externalPrioritySourceDeadline.load(std::memory_order_acquire) ||
        g_xinputTopologyEpoch.load(std::memory_order_acquire)!=g_externalPrioritySourceTopology.load(std::memory_order_acquire) ||
        currentPowerGeneration()!=g_externalPrioritySourcePower.load(std::memory_order_acquire)){
        externalPriorityRetireReadOnlyNativeSource();
    }
}
static bool externalPrioritySelectSource(DWORD connectedExternalMask){
    return g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) ||
        (connectedExternalMask && g_externalPriorityPolicyEnabled.load(std::memory_order_acquire) &&
         externalPriorityNativeInputOnly());
}
// BLE XInput exposes its XUSB interface on the HID child. Keep this evidence
// local to external input selection: it never authorizes a builtin write.
static bool externalPriorityBleSource(unsigned slot,HidHidePhysicalIdentity& out,const char** failure=nullptr){
    if(slot>=4 || !ymccOpenXInputAvailable() || !g_ymccOpenXInputGetDevicePath)return false;
    wchar_t buffer[4096]{};DWORD count=4096;
    if(g_ymccOpenXInputGetDevicePath(slot,buffer,&count)!=0 || count>=4096)return false;
    std::string path=hidHideUpper(W2U(buffer));
    const std::string suffix="#{EC87F1E3-C13B-4100-B5F7-8B84D54260CB}";
    if(!path.starts_with("\\\\?\\HID#{00001812-0000-1000-8000-00805F9B34FB}&DEV&"))return false;
    if(failure)*failure="interface-format";
    if(!path.ends_with(suffix))return false;
    auto leaf=path.substr(4,path.size()-4-suffix.size());
    if(std::count(leaf.begin(),leaf.end(),'#')!=2 || leaf.find('\\')!=std::string::npos ||
       leaf.find("&IG_")==std::string::npos || leaf.back()=='#')return false;
    std::replace(leaf.begin(),leaf.end(),'#','\\');
    DEVINST node=0;auto id=U2W(leaf);
    if(failure)*failure="leaf-unavailable";
    if(CM_Locate_DevNodeW(&node,id.data(),CM_LOCATE_DEVNODE_NORMAL)!=CR_SUCCESS)return false;
    for(unsigned depth=0;depth<6;++depth){
        if(failure)*failure="parent-query";
        DEVINST parent=0;wchar_t name[MAX_DEVICE_ID_LEN]{};
        if(CM_Get_Parent(&parent,node,0)!=CR_SUCCESS || parent==node ||
           CM_Get_Device_IDW(parent,name,MAX_DEVICE_ID_LEN,0)!=CR_SUCCESS)return false;
        const auto root=hidHideUpper(W2U(name));
        if(hidHideIsVirtualIdentity(leaf,root)){
            if(failure)*failure="virtual-marker";
            return false;
        }
        if(root.starts_with("BTHLEDEVICE\\")){
            if(failure)*failure=nullptr;
            out={};out.resolved=true;out.deviceInstanceId=leaf;
            out.baseContainerDeviceInstanceId=root;out.baseContainerDevicePath=W2U(buffer);
            return true;
        }
        if(failure)*failure="unexpected-parent";
        if(!root.starts_with("HID\\"))return false;
        node=parent;
    }
    if(failure)*failure="depth-limit";
    return false;
}
static bool externalPriorityFreshCandidate(const ymcc::externalpad::Candidate& c){
    std::vector<HidHidePhysicalIdentity> devices;
    const bool ble=c.root.starts_with("BTHLEDEVICE\\") && c.location.starts_with("HID\\");
    if(ble){
        HidHidePhysicalIdentity source;
        if(!externalPriorityBleSource(c.slot,source) || source.deviceInstanceId!=c.location)return false;
        devices.push_back(std::move(source));
    }else if(!hidHideResolvePhysicalIdentities(devices))return false;
    for(const auto& d:devices)if(hidHideUpper(d.baseContainerDeviceInstanceId)==c.root){
        unsigned slot=4, sampledTopology=0;
        uint64_t sampledPower=0;
        const auto locations=ble?std::vector<std::wstring>{U2W(d.deviceInstanceId)}:
            msiForegroundIsolationLocations(d.baseContainerDeviceInstanceId);
        if(!externalPrioritySlot(d,slot,&sampledTopology,&sampledPower) || slot!=c.slot || locations.empty() ||
            hidHideUpper(W2U(locations.front()))!=c.location)return false;
        HidHideVisibilitySnapshot visibility;
        if(!hidHideCaptureVisibilitySnapshotViaCli(visibility) || !visibility.valid ||
           visibility.inverseRaw.find("--inv-off")==std::string::npos)return false;
        for(const auto& p:hidHidePhysicalTargets(d))if(hidHideContainsPath(visibility.hidden,p))return false;
        // A finished builtin refresh may legitimately advance topology before
        // this read. The visibility result must still match this fresh sample.
        return sampledTopology==g_xinputTopologyEpoch.load(std::memory_order_acquire) &&
            sampledPower==currentPowerGeneration() && g_powerLifecycle.load()==PowerLifecycle::Ready;
    }
    return false;
}
static bool externalPriorityCommit(const ymcc::externalpad::VisibilityDebt& next){
    std::string error;
    if(!ymcc::externalpad::saveDebt(externalPriorityDebtPath(),next,error)){externalPriorityStatus("degraded","ownership-save-failed:"+error);return false;}
    g_externalPriority.debt=next;return true;
}
static bool externalPriorityCommand(const std::wstring& verb,const std::wstring& path={}){
    const bool restoring=verb==L"--dev-unhide" || verb==L"--app-unreg" || verb==L"--cloak-off";
    if(!hardwareWriteAllowed() || (!restoring && (!externalPriorityDesired() || inputHostExitFenceRaised() ||
        g_powerLifecycle.load()!=PowerLifecycle::Ready || g_externalPriority.power!=currentPowerGeneration())))return false;
    if(path.find(L'"')!=std::wstring::npos || path.find(L'\n')!=std::wstring::npos || path.find(L'\r')!=std::wstring::npos)return false;
    DWORD code=1;return hidHideRun(verb+(path.empty()?L"":L" \""+path+L"\""),nullptr,&code) && code==ERROR_SUCCESS;
}
// Starts one existing HC/Nefarius port refresh without creating a virtual Host.
// Polling stays on the existing lifecycle owner; an unresolved child keeps duty.
static bool externalPriorityCycle(const std::string& root,const std::string& location,bool restoring){
    auto& r=g_externalPriority;
    if(r.cycleProcess || root.empty() || location.empty() || root.find('"')!=std::string::npos || location.find('"')!=std::string::npos)return false;
    const auto exe=inputHostExecutablePath();
    auto command=L"\""+exe+L"\" --external-controller-priority-cycle \""+U2W(root)+L"\" --location \""+U2W(location)+
        L"\" --parent-pid "+std::to_wstring(GetCurrentProcessId())+L" --once";
    std::vector<wchar_t> buffer(command.begin(),command.end());buffer.push_back(0);
    STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESHOWWINDOW;si.wShowWindow=SW_HIDE;PROCESS_INFORMATION pi{};
    const auto dir=fspath::path(exe).parent_path().wstring();
    if(!ymcc::processEfficiency::createProcess(exe.c_str(),buffer.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,dir.c_str(),&si,&pi))return false;
    CloseHandle(pi.hThread);r.cycleProcess=pi.hProcess;r.cycleRestoring=restoring;r.cycleStarted=GetTickCount64();return true;
}
static bool externalPriorityReturnPortPresent(const ymcc::externalpad::VisibilityDebt& debt){
    const auto locations=msiForegroundIsolationLocations(debt.builtinRoot);
    return !locations.empty() && hidHideUpper(W2U(locations.front()))==hidHideUpper(debt.locationPath);
}
// Only Win5 supports lending an external XUSB route. The Claw desktop
// provider is restricted to the independently verified internal MI_00.
static bool externalPriorityWin5DesktopMouse(){
    return g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5" && nativeDesktopMouseSupported();
}
static bool externalPriorityRestore(){
    auto& r=g_externalPriority;HidHideVisibilitySnapshot before;
    if(!externalPriorityHasDebt(r.debt))return true;
    // The desktop mouse must finish returning its route before we remove the
    // shared reader or refresh the builtin. This also covers exit cleanup.
    if(msiNativeForegroundDesktopMouseReturnPending())return false;
    if(r.debt.refreshPending && r.debt.hiddenPaths.empty() && r.debt.applications.empty() &&
        !r.debt.cloakChanged && !r.cycleReturnVerified){
        if(r.returnCycleAttempts>=2)return false;
        // Win5 may keep the internal port asleep after the external pad leaves.
        // Avoid two CLI snapshots and an unchanged ledger save on each retry.
        // Discovery is only a hint. Always recheck the port before launching.
        if(externalPriorityWin5DesktopMouse()){
            if(r.cycleProcess)return false;
            const bool cachedPort=std::any_of(r.discovered.begin(),r.discovered.end(),[&](const auto& device){
                return device.source.baseContainerDeviceInstanceId==r.debt.builtinRoot &&
                    device.location==r.debt.locationPath;
            });
            if(!cachedPort && !externalPriorityReturnPortPresent(r.debt))return false;
        }
    }
    if(!hidHideCaptureVisibilitySnapshotViaCli(before))return false;
    bool ok=true;
    for(const auto& p:r.debt.hiddenPaths)if(hidHideContainsPath(before.hidden,W2U(p)))ok=externalPriorityCommand(L"--dev-unhide",p)&&ok;
    for(const auto& p:r.debt.applications)if(hidHideContainsPath(before.applications,W2U(p)))ok=externalPriorityCommand(L"--app-unreg",p)&&ok;
    HidHideVisibilitySnapshot after;if(!hidHideCaptureVisibilitySnapshotViaCli(after))return false;
    for(const auto& p:r.debt.hiddenPaths)ok=!hidHideContainsPath(after.hidden,W2U(p))&&ok;
    for(const auto& p:r.debt.applications)ok=!hidHideContainsPath(after.applications,W2U(p))&&ok;
    if(!ok)return false;
    if(r.debt.cloakChanged && after.hidden.empty()){
        if(!externalPriorityCommand(L"--cloak-off") || !hidHideCaptureVisibilitySnapshotViaCli(after) || after.cloaking)return false;
    } // foreign hides retain the current global cloak; never disable their protection
    r.builtinHidden=false;r.active=false;
    // Configuration returned is separate from stale consumer handles. Keep the
    // durable refresh duty until the exact-root refresh has a terminal receipt.
    auto returned=r.debt;returned.hiddenPaths.clear();returned.applications.clear();returned.cloakChanged=false;
    if(!externalPriorityCommit(returned))return false;
    if(returned.refreshPending && !r.cycleReturnVerified){
        if(r.cycleProcess)return false;
        if(r.returnCycleAttempts>=2)return false;
        if(!externalPriorityReturnPortPresent(returned))return false;
        ++r.returnCycleAttempts;
        externalPriorityCycle(returned.builtinRoot,returned.locationPath,true);return false;
    }
    ymcc::externalpad::VisibilityDebt clean;
    return externalPriorityCommit(clean);
}
static void externalPriorityRevokeDesktopMouseLoan(){
    // The priority worker is the sole publisher. Invalidate retained requests
    // before removing the grant so a same-route renewal cannot reuse them.
    const auto old=g_externalPriorityDesktopMouseLoan.load(std::memory_order_acquire);
    if(!old)return;
    old->revoked.store(true,std::memory_order_release);
    g_externalPriorityDesktopMouseLoan.store({},std::memory_order_release);
    const auto request=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
    if(request && request->externalLoan==old)nativeDesktopMouseInputChanged();
    msiNativeForegroundUiEvent(true);
}
static void externalPriorityPauseDesktopMouseLoan(
        const std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>& loan){
    g_externalPriority.pausedLoan=loan;
    {
        std::lock_guard<std::mutex> sampleLock(g_gamepadReadMx);
        g_externalPrioritySourceMask=0;
        g_externalPrioritySourceDeadline=0;
    }
    externalPriorityRevokeDesktopMouseLoan();
}
static void externalPriorityEnd(const char* reason,bool keepVerifiedSource=false){
    externalPriorityRevokeDesktopMouseLoan();
    auto& r=g_externalPriority;r.returning=true;r.active=false;r.takingOver=false;
    r.pausedLoan.reset();
    r.verifyExternalUntil=0;
    r.auditReadDeferred=false;
    if(!keepVerifiedSource){g_externalPrioritySourceMask=0;g_externalPrioritySourceDeadline=0;}
    externalPriorityStatus("returning",reason);
}
static bool externalPriorityHide(const HidHidePhysicalIdentity& builtin,const ymcc::externalpad::Candidate& external,
        bool requireCurrentNativeSource){
    auto& r=g_externalPriority;HidHideVisibilitySnapshot before;
    if(!hidHideCaptureVisibilitySnapshotViaCli(before) || !before.valid || before.inverseRaw.find("--inv-off")==std::string::npos)return false;
    // A native-only selection must still be current before creating write-ahead debt.
    if(requireCurrentNativeSource && !externalPriorityCandidateContextCurrent(external))return false;
    auto next=r.debt;next.builtinRoot=builtin.baseContainerDeviceInstanceId;
    // Pre-existing hides are not ours and cannot be borrowed across an OFF return.
    for(const auto& path:hidHidePhysicalTargets(builtin))if(hidHideContainsPath(before.hidden,path))return false;
    const auto module=hidHideCurrentModulePath();if(module.empty())return false;
    if(!hidHideContainsPath(before.applications,W2U(module)))next.applications.push_back(module);
    for(const auto& path:hidHidePhysicalTargets(builtin))next.hiddenPaths.push_back(U2W(path));
    next.cloakChanged=!before.cloaking;
    next.refreshPending=true;next.locationPath=r.builtinLocation;
    if(!externalPriorityCommit(next))return false; // write-ahead of every actual mutation
    bool ok=true;
    for(const auto& app:next.applications)ok=externalPriorityCommand(L"--app-reg",app)&&ok;
    if(!before.cloaking)ok=externalPriorityCommand(L"--cloak-on")&&ok;
    for(const auto& path:next.hiddenPaths)ok=externalPriorityCommand(L"--dev-hide",path)&&ok;
    HidHideVisibilitySnapshot after;
    ok=hidHideCaptureVisibilitySnapshotViaCli(after)&&ok;
    for(const auto& p:next.hiddenPaths)ok=hidHideContainsPath(after.hidden,W2U(p))&&ok;
    ok=ok && after.valid && after.cloaking && after.inverseRaw.find("--inv-off")!=std::string::npos &&
        hidHideContainsPath(after.applications,W2U(module));
    if(!ok)return false;
    r.builtinHidden=true;r.builtinRoot=builtin.baseContainerDeviceInstanceId;
    return externalPriorityCycle(r.builtinRoot,r.builtinLocation,false);
}
static void externalPriorityObserveDevices(ExternalPriorityRuntime& r,ULONGLONG now,
        std::vector<HidHidePhysicalIdentity>& builtins,std::vector<ymcc::externalpad::Candidate>& externals){
    std::vector<HidHidePhysicalIdentity> devices;
    const auto topology=g_xinputTopologyEpoch.load(std::memory_order_acquire);
    if(now>=r.discoveryAt || r.discoveryTopology!=topology){
        r.discoveryAt=now+2000;r.discoveryTopology=topology;
        const auto previous=std::move(r.discovered);
        r.discovered.clear();
        const bool reported=r.discoveryReported;
        r.discoveryReported=false;
        r.singleExternalRoute.clear();
        bool complete=false;
        if(hidHideResolvePhysicalIdentities(devices,&complete))for(const auto& c:devices){
            if(!c.resolved || hidHideIsVirtualIdentity(c.deviceInstanceId,c.baseContainerDeviceInstanceId))continue;
            const auto root=hidHideUpper(c.baseContainerDeviceInstanceId);
            const auto locations=msiForegroundIsolationLocations(c.baseContainerDeviceInstanceId);
            if(locations.empty())continue;
            // This owner only reads connector properties. Keep the legacy
            // helper contract intact for its other consumers.
            const int port=root.rfind("USB\\",0)==0?externalPriorityUsbPortKindWithEvidence(c.baseContainerDeviceInstanceId,nullptr,0):-1;
            const bool model=externalPriorityMsiBuiltin(c) || externalPriorityRogXboxBuiltin(c);
            const bool internal=model || port==0;
            const bool bluetooth=root.rfind("BTH",0)==0;
            r.discovered.push_back({c,hidHideUpper(W2U(locations.front())),internal,!internal && (port==1 || bluetooth),
                model?"board-model":port==0?"internal-port-chain":port==1?"external-connector":bluetooth?"bluetooth-base":"unknown"});
        }
        const bool detail=now>=r.bleDetailDue && domainLogEnabled("virtual");
        const char* failures[4]{};
        for(unsigned slot=0;slot<4;++slot){
            HidHidePhysicalIdentity ble;
            if(!externalPriorityBleSource(slot,ble,detail?&failures[slot]:nullptr))continue;
            const auto existing=std::find_if(r.discovered.begin(),r.discovered.end(),[&](const auto& d){
                return hidHideUpper(d.source.baseContainerDeviceInstanceId)==ble.baseContainerDeviceInstanceId;
            });
            if(existing==r.discovered.end())r.discovered.push_back({ble,ble.deviceInstanceId,false,true,"ble-hid-parent"});
            else if(existing->external && existing->source.baseContainerDevicePath.empty())
                *existing={ble,ble.deviceInstanceId,false,true,"ble-hid-parent"};
        }
        // Detail only. No device identifiers, empty slots or successful probes.
        if(detail && (failures[0] || failures[1] || failures[2] || failures[3])){
            r.bleDetailDue=now+30000;
            try{
                json rejected=json::array();
                for(unsigned slot=0;slot<4;++slot)if(failures[slot])
                    rejected.push_back({{"slot",slot},{"stage",failures[slot]}});
                appendNativeLifecycleLog("external-controller-priority-ble-probe",
                    {{"topologyGeneration",topology},{"rejected",rejected}});
            }catch(...){}
        }
        if(complete && devices.size()==1 && r.discovered.size()==1 &&
            r.discovered.front().external && externalPriorityWin5DesktopMouse() &&
            r.discovered.front().source.vendorId==0x045e && r.discovered.front().source.productId==0x028e)
            r.singleExternalRoute=U2W(r.discovered.front().source.baseContainerDevicePath);
        // Compare only the ordered log fields. Always keep fresh routes and
        // sample the live slots below, even when the diagnostic is unchanged.
        const auto sameEntry=[](const ExternalPriorityDevice& a,const ExternalPriorityDevice& b){
            return a.internal==b.internal && a.external==b.external && a.location==b.location &&
                a.source.vendorId==b.source.vendorId && a.source.productId==b.source.productId &&
                a.source.baseContainerDeviceInstanceId==b.source.baseContainerDeviceInstanceId &&
                a.source.deviceInstanceId==b.source.deviceInstanceId;
        };
        if(!reported || !std::equal(previous.begin(),previous.end(),r.discovered.begin(),r.discovered.end(),sameEntry)){
            json observed=json::array();
            for(const auto& d:r.discovered)observed.push_back({{"root",d.source.baseContainerDeviceInstanceId},
                {"instance",d.source.deviceInstanceId},{"location",d.location},{"vid",d.source.vendorId},{"pid",d.source.productId},
                {"role",d.internal?"builtin":(d.external?"external":"unknown")},{"roleEvidence",d.roleEvidence}});
            appendNativeLifecycleLog("external-controller-priority-topology",{{"devices",observed},
                {"physicalDiscoveryComplete",complete},{"topologyGeneration",topology},
                {"deviceClass",g_machineIdentity.deviceClass},{"builtinAuthority","known-board-plus-exact-MSI-or-ROG-Xbox-model-or-entire-internal-USB-port-chain"},
                {"slotAndBrandAloneAccepted",false},{"powerGeneration",currentPowerGeneration()}});
        }
        r.discoveryReported=true;
    }

    for(const auto& d:r.discovered){
        if(d.internal){builtins.push_back(d.source);continue;}
        unsigned slot=4,readTopology=0;uint64_t readPower=0;
        if(d.external && externalPrioritySlot(d.source,slot,&readTopology,&readPower))
            externals.push_back({hidHideUpper(d.source.baseContainerDeviceInstanceId),d.location,slot,true,true,true,readTopology,readPower});
    }
    // OneX detachable pads can report an external USB connector. Prefer a
    // proven wireless route without relabelling or hiding the ambiguous pad.
    if(g_machineIdentity.resolved && g_machineIdentity.family==YmccFamily::OneXPlayer &&
       builtins.empty() && !r.active && !r.takingOver &&
       std::any_of(externals.begin(),externals.end(),[](const auto& c){return c.root.starts_with("BTHLEDEVICE\\");})){
        std::erase_if(externals,[&](const auto& c){
            return std::any_of(r.discovered.begin(),r.discovered.end(),[&](const auto& d){
                return d.source.vendorId==0x045e && d.source.productId==0x028e && c.root.starts_with("USB\\") &&
                    hidHideUpper(d.source.baseContainerDeviceInstanceId)==c.root;
            });
        });
    }
}
static void externalPriorityPublishUi(ExternalPriorityRuntime& r,ULONGLONG now,
        const std::vector<ymcc::externalpad::Candidate>& externals){
    const auto decision=r.uiArbitration.observe(true,true,currentPowerGeneration(),now,externals);
    std::string path;
    if(decision.available)for(const auto& device:r.discovered){
        if(device.external && hidHideUpper(device.source.baseContainerDeviceInstanceId)==decision.selected.root &&
            device.location==decision.selected.location){path=device.source.baseContainerDevicePath;break;}
    }
    std::lock_guard<std::mutex> lock(g_gamepadReadMx);
    auto& input=g_externalPriorityUiInput;
    if(path.empty() || decision.selected.topology!=g_xinputTopologyEpoch.load(std::memory_order_acquire) ||
        decision.selected.power!=currentPowerGeneration() || g_powerLifecycle.load()!=PowerLifecycle::Ready){
        input={};return;
    }
    input={decision.selected.slot,decision.selected.topology,decision.selected.power,now+1200,std::move(path)};
}
static unsigned externalPriorityUiSlot(DWORD physicalMask,ULONGLONG now){
    const auto& input=g_externalPriorityUiInput;
    if(!g_externalPriorityPolicyEnabled.load(std::memory_order_acquire) || !g_inputReady.load(std::memory_order_acquire) ||
        g_powerLifecycle.load()!=PowerLifecycle::Ready || input.slot>=4 || now>input.deadline ||
        input.topology!=g_xinputTopologyEpoch.load(std::memory_order_acquire) || input.power!=currentPowerGeneration() ||
        !(physicalMask & (1u<<input.slot)))return 4;
    const auto& path=g_axisCalibrationXinputKeys[input.slot];
    return path && _stricmp(path->c_str(),input.path.c_str())==0 ? input.slot : 4;
}
static void externalControllerPriorityMaintenanceImpl(){
    // The capture owner wakes much faster than this maintenance lane. Only
    // inspect the deadline outside the mutex; never reuse any device facts.
    std::atomic_ref<ULONGLONG> due(g_externalPriority.nextTick);
    if(GetTickCount64()<due.load(std::memory_order_acquire))return;
    std::unique_lock<std::mutex> lock(g_externalPriorityMx,std::try_to_lock);if(!lock.owns_lock())return;
    auto& r=g_externalPriority;const auto now=GetTickCount64();
    if(now<due.load(std::memory_order_acquire))return;
    due.store(now+500,std::memory_order_release);
    const bool quietInactive=r.loaded && !r.storeInvalid && !r.enabled && !r.active &&
        !r.returning && !r.takingOver && !r.releasePending && !r.builtinHidden &&
        !r.cycleProcess && !externalPriorityHasDebt(r.debt) &&
        !g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) &&
        !g_externalPrioritySourceMask.load(std::memory_order_acquire) &&
        !inputHostExitFenceRaised() && g_inputReady.load(std::memory_order_acquire) &&
        g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready &&
        r.power==currentPowerGeneration();
    const bool enabledNow=externalPriorityDesired(quietInactive);
    g_externalPriorityPolicyEnabled.store(enabledNow,std::memory_order_release);
    if(r.enabled!=enabledNow){r.enabled=enabledNow;r.returnCycleAttempts=0;r.lastAttemptRoot.clear();r.lastAttemptLocation.clear();r.arbitration.reset();r.uiArbitration.reset();
        {std::lock_guard<std::mutex> sampleLock(g_gamepadReadMx);g_externalPriorityUiInput={};}
        g_externalPriorityRevision.fetch_add(1,std::memory_order_release);}
    if(r.power!=currentPowerGeneration()){
        r.power=currentPowerGeneration();r.returnCycleAttempts=0;r.discoveryAt=0;
        if(!r.auditReadDeferred)r.auditAt=0;
        r.lastAttemptRoot.clear();r.lastAttemptLocation.clear();
    }
    if(r.lastAttemptRoot.empty() && (r.topologyRetrySpent || r.retryAfterTopologyRace))
        r.topologyRetrySpent=r.retryAfterTopologyRace=false;
    if(r.storeInvalid)return; // Invalid ownership records are never repaired or cleared here.
    if(!r.loaded){
        if(now<r.ledgerReadRetryAt)return;
        std::string error;
        ymcc::externalpad::VisibilityDebt candidate;
        ymcc::externalpad::DebtLoadFailure failure;
        if(!ymcc::externalpad::loadDebt(externalPriorityDebtPath(),candidate,error,failure)){
            // Unknown debt continues to block publication, including with policy OFF.
            // Only a successful read may establish ownership; never save/restore a guess.
            g_externalPriorityVirtualSuspended=true;
            if(failure==ymcc::externalpad::DebtLoadFailure::RetryableIo){
                r.ledgerReadRetryAt=now+r.ledgerReadRetryDelayMs;
                r.ledgerReadRetryDelayMs=r.ledgerReadRetryDelayMs>=15000?30000:r.ledgerReadRetryDelayMs*2;
                externalPriorityStatus("degraded","ownership-read-retry:"+error);
            }else{
                r.storeInvalid=true;
                externalPriorityStatus("degraded","ownership-read-failed:"+error);
            }
            return;
        }
        const bool readRecovered=r.ledgerReadRetryAt!=0;
        r.debt=std::move(candidate);r.loaded=true;
        r.ledgerReadRetryAt=0;r.ledgerReadRetryDelayMs=1000;
        if(externalPriorityHasDebt(r.debt)){
            g_externalPriorityVirtualSuspended=true;externalPriorityEnd("startup-owned-return");
        }else if(readRecovered){
            // Even an empty recovery passes the existing power/write/return gates
            // before the existing returning branch releases publication.
            externalPriorityEnd("startup-ledger-read-recovered");
        }
    }
    if(inputHostExitFenceRaised()){if(externalPriorityHasDebt(r.debt))externalPriorityEnd("app-exit");else return;}
    if(g_powerLifecycle.load()!=PowerLifecycle::Ready || !g_inputReady.load()){
        // Sleep doesn't destroy the preference or manufacture an unplug.
        if(r.active)externalPriorityStatus("suspended","power-not-ready");return;
    }
    // Policy OFF can retire a read-only selection even when hardware writes are gated.
    // An owned hide or refresh still follows the verified return path below.
    if(!r.enabled && g_externalPrioritySourceMask.load(std::memory_order_acquire))
        externalPriorityRetireReadOnlyNativeSource();
    const bool preferNativeExternal=r.enabled && externalPriorityNativeInputOnly();
    auto loan=g_externalPriorityDesktopMouseLoan.load(std::memory_order_acquire);
    const auto suspend=g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
    if(loan && loan->externalOnly && (!preferNativeExternal || loan->power!=currentPowerGeneration() ||
            loan->suspend!=suspend)){
        externalPriorityRevokeDesktopMouseLoan();
        loan.reset();
        r.discoveryAt=0;
    }
    if((loan || r.pausedLoan) && !preferNativeExternal){
        externalPriorityEnd("desktop-mouse-loan-context-ended");
    }else if(loan && (loan->power!=currentPowerGeneration() || loan->suspend!=suspend)){
        // Retire the input grant, but keep the owned builtin hide until the
        // same external route can be verified in the new power context.
        r.auditAt=0;
        externalPriorityPauseDesktopMouseLoan(loan);
    }
    const bool canWrite=hardwareWriteAllowed();
    std::vector<HidHidePhysicalIdentity> builtins;
    std::vector<ymcc::externalpad::Candidate> externals;
    if(r.enabled && !inputHostExitFenceRaised()){
        externalPriorityObserveDevices(r,now,builtins,externals);
        externalPriorityPublishUi(r,now,externals);
    }
    // Only a complete singleton discovery can lend a route without builtin debt.
    // Keep the same grant across the native worker's bounded self-refresh gap.
    if(loan && loan->externalOnly){
        const bool same=!r.singleExternalRoute.empty() && externals.size()==1 &&
            externals.front().root==loan->root && externals.front().location==loan->location &&
            externalPriorityCandidateContextCurrent(externals.front()) &&
            r.singleExternalRoute==loan->route;
        if(!same || !canWrite){
            if(canWrite && externals.empty() &&
                (r.discovered.empty() || (r.singleExternalRoute==loan->route &&
                 r.discovered.front().location==loan->location &&
                 hidHideUpper(r.discovered.front().source.baseContainerDeviceInstanceId)==loan->root)) &&
                msiNativeForegroundDesktopMouseRefreshing(loan))return;
            externalPriorityRevokeDesktopMouseLoan();
            loan.reset();
        }
    }
    if(!canWrite && (!preferNativeExternal || r.active || r.returning || r.takingOver || r.cycleProcess ||
        g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) || externalPriorityHasDebt(r.debt))){
        externalPriorityStatus("waiting","hardware-write-gate-closed");return;
    }
    if(r.cycleProcess){
        const auto wait=WaitForSingleObject(r.cycleProcess,0);
        if(wait!=WAIT_OBJECT_0){
            const bool overdue=now-r.cycleStarted>=8000;
            if(!r.enabled || inputHostExitFenceRaised() || (!r.cycleRestoring && overdue))
                externalPriorityEnd("pending-port-refresh-owned-return-required");
            // Return our configuration while retaining this exact child and its
            // refresh duty. Restore cannot launch another cycle while it exists.
            if(r.returning && !r.releasePending && now>=r.retryAt){
                r.retryAt=now+3000;externalPriorityRestore();
            }
            if(overdue)externalPriorityStatus("degraded","port-refresh-receipt-pending-duty-retained");
            return;
        }
        DWORD code=1;const bool read=GetExitCodeProcess(r.cycleProcess,&code)!=FALSE;
        CloseHandle(r.cycleProcess);r.cycleProcess=nullptr;
        if(!read){
            if(r.cycleRestoring)externalPriorityStatus("degraded","return-port-refresh-exit-code-unavailable");
            else externalPriorityEnd("builtin-port-refresh-exit-code-unavailable");
        }
        else if(!r.cycleRestoring && code!=0)externalPriorityEnd(("builtin-port-refresh-failed:"+std::to_string(code)).c_str());
        else if(!r.cycleRestoring){
            if(!r.returning && preferNativeExternal && externalPriorityWin5DesktopMouse() &&
               r.admittedExternal.root.starts_with("USB\\") && r.builtinHidden){
                // Never unhide/re-cycle on the first inconclusive read. Keep the
                // original duty, but no input or mouse grant until revalidated.
                r.verifyExternalUntil=GetTickCount64()+2000;
                r.verifyExternalReads=0;
            }else if(r.returning || !r.enabled || !externalPriorityFreshCandidate(r.admittedExternal))externalPriorityEnd("external-unavailable-after-builtin-refresh");
            else {r.active=true;r.auditAt=0;externalPriorityStatus("active","external-ready-builtin-hidden-virtual-removed");}
        }
        else if(code!=0)externalPriorityStatus("degraded","return-port-refresh-failed:"+std::to_string(code));
        else r.cycleReturnVerified=true;
    }
    if(r.verifyExternalUntil){
        const auto& original=r.admittedExternal;
        const auto same=[&](const auto& c){
            return c.root==original.root && c.location==original.location &&
                c.slot==original.slot && c.power==original.power;
        };
        const auto current=[&]{
            return !r.returning && preferNativeExternal && externalPriorityNativeInputOnly() &&
                r.builtinHidden && r.debt.refreshPending && !r.debt.hiddenPaths.empty() &&
                !inputHostExitFenceRaised() && hardwareWriteAllowed() && g_inputReady.load() &&
                original.power==currentPowerGeneration() && r.cycleSuspend==g_sharedPowerSuspendSerial.load() &&
                GetTickCount64()<r.verifyExternalUntil;
        };
        const auto candidate=std::find_if(externals.begin(),externals.end(),same);
        const bool eligible=current() && candidate!=externals.end();
        if(eligible && externalPriorityCandidateContextCurrent(*candidate) &&
           externalPriorityFreshCandidate(*candidate) && externalPriorityCandidateContextCurrent(*candidate) && current()){
            r.verifyExternalUntil=0;
            r.active=true;r.auditAt=0; // normal owned-hide audit still gates the loan
            externalPriorityStatus("active","external-ready-builtin-hidden-virtual-removed");
        }else if(current() && (eligible || externals.empty()) && ++r.verifyExternalReads<3){
            g_externalPrioritySourceMask=0;
            g_externalPrioritySourceDeadline=0;
            externalPriorityStatus("holding","win5-builtin-refresh-rechecking-external");
            return; // existing 500 ms maintenance only; no new refresh or timer
        }else{
            // Only a witnessed generation race (not a missing controller or a
            // stable visibility failure) can re-arm after a proven return.
            r.retryAfterTopologyRace=eligible && !r.topologyRetrySpent && current() &&
                candidate->topology!=g_xinputTopologyEpoch.load(std::memory_order_acquire);
            externalPriorityEnd("external-unavailable-after-builtin-refresh");
        }
    }
    if(r.returning){
        if(r.releasePending){
            if(inputHostHasLocalLifecycleState() || g_inputHostReleaseQuarantined){
                externalPriorityStatus("degraded","virtual-release-still-unverified");return;
            }
            r.releasePending=false;
        }
        if(now<r.retryAt)return;r.retryAt=now+3000;
        if(!externalPriorityRestore()){externalPriorityStatus("degraded","owned-visibility-return-unverified");return;}
        if(r.cycleProcess)return;
        // A return can outlast the read-only source proof. Recheck the cached
        // proof after restore before letting it continue to block mouse admission.
        const bool keepSource = preferNativeExternal &&
            g_externalPrioritySourceMask.load(std::memory_order_acquire) != 0 &&
            GetTickCount64() <= g_externalPrioritySourceDeadline.load(std::memory_order_acquire) &&
            currentPowerGeneration() == g_externalPrioritySourcePower.load(std::memory_order_acquire) &&
            g_xinputTopologyEpoch.load(std::memory_order_acquire) == g_externalPrioritySourceTopology.load(std::memory_order_acquire);
        r.returning=false;r.retryAt=now+3000;
        if (!keepSource) {
            r.arbitration.reset();
            g_externalPrioritySourceMask = 0;
            g_externalPrioritySourceDeadline = 0;
        }
        g_externalPriorityVirtualSuspended=false;
        {std::lock_guard<std::mutex> bus(g_inputCaptureBusTickMx);inputCaptureRefreshRealStickSettings(true);}
        gamepadResetNativeState(true);
        // Original source identity admission resumes; no external identity is installed into it.
        xinputSlotsRequestIdentityReprobe(0xFu,"external-priority-return");
        if(!keepSource){
            externalPriorityNativeMouseReoffer();
            msiNativeForegroundUiEvent(true);
        }
        externalPriorityStatus(r.enabled?"waiting":"off",r.enabled?"waiting-external-controller":"policy-disabled");return;
    }
    if(!r.enabled){
        if(r.active || g_externalPriorityVirtualSuspended.load())externalPriorityEnd("policy-disabled");
        else externalPriorityStatus("off","policy-disabled");
        return;
    }
    const bool builtinAuthorized=externalPriorityKnownHandheld();
    if(!builtinAuthorized && !preferNativeExternal){externalPriorityStatus("waiting","builtin-capability-unavailable");return;}
    if(now<r.retryAt && !preferNativeExternal)return;
    std::vector<HidHidePhysicalIdentity> devices;
    if(r.active && !r.returning && loan){
        const bool loanPresent=std::any_of(externals.begin(),externals.end(),[&](const auto& candidate){
            return candidate.root==loan->root && candidate.location==loan->location;
        });
        if(!loanPresent && msiNativeForegroundDesktopMouseRefreshing(loan)){
            r.externalPresent=false;
            // Preserve the choice, but let its previous source read expire.
            externalPriorityStatus("holding","desktop-mouse-loan-refresh");
            return;
        }
    }
    const bool failedStillPresent=std::any_of(externals.begin(),externals.end(),[&](const auto& c){return c.root==r.lastAttemptRoot && c.location==r.lastAttemptLocation;});
    if(!r.lastAttemptRoot.empty() && !failedStillPresent){
        if(!r.failedSourceAbsentSince)r.failedSourceAbsentSince=now;
        if(now-r.failedSourceAbsentSince>=2000){r.lastAttemptRoot.clear();r.lastAttemptLocation.clear();}
    }else r.failedSourceAbsentSince=0;
    const auto decision=r.arbitration.observe(true,true,currentPowerGeneration(),now,externals);
    r.externalPresent=decision.available;
    if(decision.release){
        if(r.active || g_externalPriorityVirtualSuspended.load())externalPriorityEnd("external-disconnected");
        else if(preferNativeExternal && g_externalPrioritySourceMask.exchange(0,std::memory_order_acq_rel)){
            gamepadResetNativeState(true);
            externalPriorityNativeMouseReoffer();
            msiNativeForegroundUiEvent(true);
        }
        return;
    }
    if(r.takingOver && now-r.takeoverSince>=8000){externalPriorityEnd("builtin-return-source-timeout");return;}
    if(!decision.available){
        if(preferNativeExternal)externalPriorityRetireStaleReadOnlyNativeSource();
        if(r.active)externalPriorityStatus("holding","external-source-grace");
        else if(!r.takingOver)externalPriorityStatus("waiting",externals.empty()?"waiting-verified-external-xinput":"confirming-external-controller");
        return;
    }
    const auto currentLoan=g_externalPriorityDesktopMouseLoan.load(std::memory_order_acquire);
    const auto boundLoan=currentLoan?currentLoan:r.pausedLoan;
    if(boundLoan && (boundLoan->root!=decision.selected.root || boundLoan->location!=decision.selected.location)){
        externalPriorityEnd("desktop-mouse-loan-source-changed");return;
    }
    if(r.pausedLoan && now<r.auditAt){
        externalPriorityStatus("holding",r.auditReadDeferred?"desktop-mouse-audit-read-deferred":"desktop-mouse-wake-audit-pending");
        return;
    }
    if(r.pausedLoan && msiNativeForegroundDesktopMouseReturnPending()){
        externalPriorityStatus("holding","desktop-mouse-wake-return-pending");
        return;
    }
    const bool selectedChanged=r.admittedExternal.root!=decision.selected.root ||
        r.admittedExternal.location!=decision.selected.location ||
        (r.admittedExternal.slot!=decision.selected.slot && !boundLoan);
    if(((!preferNativeExternal && !r.active) || (r.active && selectedChanged)) && !externalPriorityFreshCandidate(decision.selected)){
        if(preferNativeExternal)g_externalPrioritySourceDeadline=0;
        if(r.active)externalPriorityEnd("external-read-or-visibility-unverified");else externalPriorityStatus("waiting","external-read-or-visibility-unverified");return;
    }
    // The sample retains the context observed around its APIs. Never attach a
    // newer context to an old slot after a blocking read or visibility check.
    if(!externalPriorityCandidateContextCurrent(decision.selected))return;
    if(r.externalRoot!=decision.selected.root){gamepadResetNativeState(true);g_externalPriorityRevision.fetch_add(1,std::memory_order_release);}
    if(r.admittedExternal.root!=decision.selected.root || r.admittedExternal.location!=decision.selected.location || r.admittedExternal.slot!=decision.selected.slot){
        appendNativeLifecycleLog("external-controller-priority-source",{{"root",decision.selected.root},
            {"builtinCandidates",builtins.size()},{"externalCandidates",externals.size()},
            {"nativeInputOnly",preferNativeExternal},{"builtinHiddenAtSelection",r.builtinHidden},
            {"location",decision.selected.location},{"slot",decision.selected.slot},{"physicalIdentityVerified",true},
            {"readSucceeded",true},{"sampleMayBeNeutral",true},{"topologyGeneration",g_xinputTopologyEpoch.load()},
            {"powerGeneration",currentPowerGeneration()},{"steamConsumptionProven",false}});
    }
    r.externalRoot=decision.selected.root;r.admittedExternal=decision.selected;
    const bool firstNativePreference=preferNativeExternal && !g_externalPrioritySourceMask.load(std::memory_order_acquire);
    if(!r.pausedLoan){
        if(!externalPriorityPublishSource(decision.selected,now))return;
        if(firstNativePreference)msiNativeForegroundUiEvent(true);
    }
    if(r.active){
        if(now>=r.auditAt){
            constexpr ULONGLONG auditIntervalMs=5000;
            r.auditAt=now+auditIntervalMs;HidHideVisibilitySnapshot snap;
            const auto reader=hidHideCurrentModulePath();
            const bool readable=hidHideCaptureVisibilitySnapshotViaCli(snap) && snap.valid;
            if(!readable && boundLoan){
                // A timed-out list read is not a changed hide. Withdraw input,
                // retain ownership and allow one normal audit after completion.
                if(r.auditReadDeferred){externalPriorityEnd("desktop-mouse-audit-read-failed");return;}
                if(currentLoan)externalPriorityPauseDesktopMouseLoan(currentLoan);
                r.auditReadDeferred=true;
                r.auditAt=GetTickCount64()+auditIntervalMs;
                externalPriorityStatus("holding","desktop-mouse-audit-read-deferred");
                return;
            }
            bool valid=readable && snap.cloaking &&
                snap.inverseRaw.find("--inv-off")!=std::string::npos &&
                !reader.empty() && hidHideContainsPath(snap.applications,W2U(reader));
            for(const auto& p:r.debt.hiddenPaths)valid=hidHideContainsPath(snap.hidden,W2U(p))&&valid;
            const ExternalPriorityDevice* selected=nullptr;
            bool externalVisible=false;
            for(const auto& d:r.discovered){
                if(!d.external || d.location!=decision.selected.location ||
                    hidHideUpper(d.source.baseContainerDeviceInstanceId)!=r.externalRoot)continue;
                selected=&d;
                if(boundLoan && hidHideUpper(d.source.baseContainerDevicePath)!=hidHideUpper(W2U(boundLoan->route)))break;
                const auto paths=hidHidePhysicalTargets(d.source);
                if(currentLoan){
                    const auto visibility=msiNativeForegroundDesktopMouseAuditVisibility(currentLoan,paths,snap);
                    if(!visibility.has_value() && valid)return; // Try again on the existing audit cadence.
                    externalVisible=visibility.value_or(false);
                }else{
                    externalVisible=std::none_of(paths.begin(),paths.end(),[&](const auto& path){
                        return hidHideContainsPath(snap.hidden,path);
                    });
                }
                break;
            }
            if(!externalPriorityCandidateContextCurrent(decision.selected) ||
                suspend!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire))return;
            if(!valid || !externalVisible){externalPriorityEnd(!externalVisible?"external-visibility-readback-changed":"builtin-suppression-readback-changed");return;}
            if(r.pausedLoan){
                // The visibility audit can outlast the source read. Recheck the
                // same route once before granting input in this context.
                const auto readStarted=GetTickCount64();
                unsigned slot=4,topology=0;
                uint64_t power=0;
                if(!selected || !externalPrioritySlot(selected->source,slot,&topology,&power) ||
                    slot!=decision.selected.slot || topology!=decision.selected.topology || power!=decision.selected.power ||
                    !externalPriorityPublishSource(decision.selected,readStarted,suspend))return;
                r.pausedLoan.reset();
                r.auditReadDeferred=false;
            }
            if(!currentLoan && preferNativeExternal && externalPriorityWin5DesktopMouse() && selected &&
                !decision.selected.root.starts_with("BTHLEDEVICE\\") &&
                !selected->source.baseContainerDevicePath.empty()){
                g_externalPriorityDesktopMouseLoan.store(std::make_shared<const ymcc::externalpad::DesktopMouseLoan>(
                    r.externalRoot,selected->location,
                    U2W(selected->source.baseContainerDevicePath),decision.selected.power,suspend),std::memory_order_release);
                externalPriorityNativeMouseReoffer();
            }
        }
        externalPriorityStatus("active","external-ready-builtin-hidden-virtual-removed");return;
    }
    if(!r.takingOver){
        // Win5 with the onboard pad powered down: use the ordinary exclusive
        // mouse transaction. No priority hide, Host suspension or extra scan.
        if(!r.singleExternalRoute.empty() && preferNativeExternal && builtinAuthorized && canWrite &&
            !r.builtinHidden && !r.releasePending && !externalPriorityHasDebt(r.debt) &&
            !g_externalPriorityVirtualSuspended.load(std::memory_order_acquire)){
            if(!currentLoan && !msiNativeForegroundExternalPriorityReturnPending() &&
                externalPriorityCandidateContextCurrent(decision.selected) &&
                suspend==g_sharedPowerSuspendSerial.load(std::memory_order_acquire)){
                g_externalPriorityDesktopMouseLoan.store(std::make_shared<const ymcc::externalpad::DesktopMouseLoan>(
                    decision.selected.root,decision.selected.location,
                    r.singleExternalRoute,decision.selected.power,suspend,true),
                    std::memory_order_release);
                externalPriorityNativeMouseReoffer();
            }
            externalPriorityStatus("waiting",currentLoan || g_externalPriorityDesktopMouseLoan.load()?
                "external-only-mouse-route":"native-isolation-return-pending");
            return;
        }
        if(!builtinAuthorized || !canWrite){
            externalPriorityStatus("waiting",builtinAuthorized?"hardware-write-gate-closed":"builtin-capability-unavailable");return;
        }
        if(preferNativeExternal && msiNativeForegroundExternalPriorityReturnPending()){
            externalPriorityStatus("waiting","native-isolation-return-pending");return;
        }
        if(now<r.retryAt)return;
        const bool sameAttempt=r.lastAttemptRoot==decision.selected.root && r.lastAttemptLocation==decision.selected.location;
        if(sameAttempt && !(r.retryAfterTopologyRace && !r.topologyRetrySpent &&
            preferNativeExternal && externalPriorityWin5DesktopMouse() && g_desktopMouseBackendSelected.load() &&
            g_mousePolicyMode.load()!=0 && r.cycleSuspend==suspend && r.cycleReturnVerified &&
            !r.builtinHidden && !externalPriorityHasDebt(r.debt) && builtins.size()==1 &&
            builtins.front().baseContainerDeviceInstanceId==r.builtinRoot)){
            externalPriorityStatus("degraded","takeover-attempt-held-until-reconnect-policy-toggle-or-power");return;
        }
        if(builtins.size()!=1){
            externalPriorityStatus("waiting",decision.selected.root.starts_with("BTHLEDEVICE\\")?
                "ble-verified-builtin-identity-unknown-or-ambiguous":"builtin-identity-unknown-or-ambiguous");
            return;
        }
        const auto selectedBuiltin=builtins.front();
        const auto locations=msiForegroundIsolationLocations(selectedBuiltin.baseContainerDeviceInstanceId);
        if(locations.empty() || msiForegroundIsolationBorrowBusy()){externalPriorityStatus("waiting","builtin-visibility-owner-busy");return;}
        if(sameAttempt){
            // Spend before any additional visibility query or write. A failed
            // retry retains the ordinary hold until a real policy/source edge.
            r.topologyRetrySpent=true;
            r.retryAfterTopologyRace=false;
            if(W2U(locations.front())!=r.builtinLocation ||
               suspend!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire))return;
            externalPriorityStatus("taking-over","win5-mouse-retry-after-verified-return");
        }
        if(preferNativeExternal){
            const bool visible=externalPriorityFreshCandidate(decision.selected);
            // The visibility check can outlast the slot or power generation.
            if(!visible || !externalPriorityCandidateContextCurrent(decision.selected) ||
               (sameAttempt && (suspend!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
                !externalPriorityNativeInputOnly() || !externalPriorityDesired() || !hardwareWriteAllowed()))){
                externalPriorityRetireStaleReadOnlyNativeSource();
                externalPriorityStatus("waiting",visible?"external-context-changed-no-takeover":
                    "external-visibility-unverified-no-takeover");
                return;
            }
        }
        r.builtinRoot=selectedBuiltin.baseContainerDeviceInstanceId;r.builtinLocation=W2U(locations.front());
        if(!sameAttempt)r.topologyRetrySpent=r.retryAfterTopologyRace=false;
        r.lastAttemptRoot=decision.selected.root;r.lastAttemptLocation=decision.selected.location;
        r.takingOver=true;r.takeoverSince=now;
        g_externalPriorityVirtualSuspended=true;externalPriorityStatus("taking-over","verified-external-takeover");
        // Freeze effective output first, then canonical neutral/release/owned return.
        {std::lock_guard<std::mutex> bus(g_inputCaptureBusTickMx);inputCaptureRefreshRealStickSettings(true);}
        gamepadResetNativeState(true);
        if(inputHostHasLocalLifecycleState())inputHostStop("coordinator-stop");
        r.takeoverSince=GetTickCount64(); // separate endpoint/source arrival budget after stop
        if(inputHostHasLocalLifecycleState() || g_inputHostReleaseQuarantined || inputHostExitFenceRaised()){
            r.releasePending=inputHostHasLocalLifecycleState() || g_inputHostReleaseQuarantined;
            externalPriorityEnd("virtual-release-unverified");return;
        }
    }
    // MSI normal stop can switch PID1902 ->1901. Re-resolve the *same USB port*,
    // never the old mode2 instance, and never apply MSI writes to another family.
    devices.clear();hidHideResolvePhysicalIdentities(devices);builtins.clear();
    for(const auto& c:devices){
        const auto current=msiForegroundIsolationLocations(c.baseContainerDeviceInstanceId);
        if(!c.resolved || current.empty() || hidHideUpper(W2U(current.front()))!=hidHideUpper(r.builtinLocation))continue;
        if(hidHideUpper(c.baseContainerDeviceInstanceId)==hidHideUpper(r.builtinRoot) || externalPriorityMsiBuiltin(c))builtins.push_back(c);
    }
    if(builtins.empty()){
        externalPriorityStatus("taking-over","waiting-same-port-builtin-source-after-release");return;
    }
    r.takingOver=false;r.cycleReturnVerified=false;r.returnCycleAttempts=0;
    if(builtins.size()!=1 || !externalPriorityDesired() || !externalPriorityFreshCandidate(decision.selected) ||
        g_powerLifecycle.load()!=PowerLifecycle::Ready ||
        (preferNativeExternal && !externalPriorityCandidateContextCurrent(decision.selected))){
        externalPriorityEnd("takeover-failed-returning-own-paths");return;
    }
    r.cycleSuspend=suspend;
    if(!externalPriorityHide(builtins.front(),decision.selected,preferNativeExternal)){
        externalPriorityEnd("takeover-failed-returning-own-paths",
            preferNativeExternal && externalPriorityCandidateContextCurrent(decision.selected));return;
    }
    due.store(0,std::memory_order_release);externalPriorityStatus("taking-over","waiting-builtin-port-refresh");
}
static void externalControllerPriorityMaintenance() noexcept {
    try { externalControllerPriorityMaintenanceImpl(); }
    catch (...) {
        // Settings mutex/file/provider failures must never tear down the shared
        // capture worker, especially with the external policy disabled.
        try {
            std::lock_guard<std::mutex> lock(g_externalPriorityMx);
            auto& r=g_externalPriority;
            std::atomic_ref<ULONGLONG>(r.nextTick).store(GetTickCount64()+3000,std::memory_order_release);
            {std::lock_guard<std::mutex> sampleLock(g_gamepadReadMx);g_externalPriorityUiInput={};}
            g_externalPrioritySourceDeadline=0;
            const auto loan=g_externalPriorityDesktopMouseLoan.load(std::memory_order_acquire);
            if(loan && loan->externalOnly)externalPriorityRevokeDesktopMouseLoan();
            if(r.takingOver || (loan && !loan->externalOnly)){
                g_externalPriorityVirtualSuspended=true;
                externalPriorityEnd("maintenance-provider-fault-owned-return-required");
            } else {
                externalPriorityRetireReadOnlyNativeSource();
                externalPriorityStatus("degraded","maintenance-provider-fault-state-retained");
            }
        } catch (...) { /* diagnostic failures cannot terminate common capture */ }
    }
}
static void externalControllerPriorityShutdown(){
    std::lock_guard<std::mutex> lock(g_externalPriorityMx);auto& r=g_externalPriority;
    externalPriorityRevokeDesktopMouseLoan();
    g_externalPrioritySourceMask=0;
    if(r.cycleProcess){
        if(WaitForSingleObject(r.cycleProcess,5000)!=WAIT_OBJECT_0){
            externalPriorityEnd("exit-cycle-pending-duty-retained");
            if(!r.releasePending)externalPriorityRestore();
            externalPriorityStatus("degraded","exit-cycle-pending-duty-retained");return;
        }
        DWORD code=1;const bool read=GetExitCodeProcess(r.cycleProcess,&code)!=FALSE;
        if(r.cycleRestoring && read && code==0)r.cycleReturnVerified=true;
        CloseHandle(r.cycleProcess);r.cycleProcess=nullptr;
    }
    if(externalPriorityHasDebt(r.debt)){
        r.returning=true;if(!externalPriorityRestore())externalPriorityStatus("degraded","exit-return-unverified-duty-retained");
        else externalPriorityStatus("off","exit-owned-configuration-returned");
    }
}
