// Original lifecycle queue, Native visibility owner and Xbox FSE reader gate;
// only system observations and their effect on a private list are modeled.
namespace isolationMatrix {
static auto& fse=fixtureMatrixFse;
static auto& clock=fixtureMatrixClock;
using Profile=ymcc::nativeForeground::Profile;
using Census=cold131::duty::pnpAbsence::State;
using coldRepair::need;
struct Row {
 const char* name; YmccFamily family; const char* vendor; const char* model; const char* device;
 unsigned vid,pid; const char* root; const char* game; const char* xusb; Profile profile;
};
static const Row rows[]={
 {"win5",YmccFamily::Gpd,"GPD","G1618-05","HandheldCompanion.Devices.GPDWin5",0x045e,0x028e,
  "USB\\VID_045E&PID_028E\\7&2EA17D0F&0&1","HID\\VID_045E&PID_028E&IG_00\\9&1DD137FF&0&0000",nullptr,Profile::Gpd},
 {"rog-ally-x",YmccFamily::AsusRogAllyX,"ASUSTEK COMPUTER INC.","RC72LA","HandheldCompanion.Devices.ROGAllyX",0x0b05,0x1abe,
  "USB\\VID_0B05&PID_1ABE\\6&A61A827&0&4","HID\\VID_0B05&PID_1ABE&MI_05&IG_00\\8&2BE06C40&0&0000","USB\\VID_0B05&PID_1ABE&MI_05\\6&PHYSICAL&0&0005",Profile::Rog},
 {"xbox-rog-ally-x",YmccFamily::AsusRogAllyX,"ASUSTEK COMPUTER INC.","RC73XA","HandheldCompanion.Devices.XboxROGAllyX",0x0b05,0x1b4c,
  "USB\\VID_0B05&PID_1B4C\\6&A61A827&0&4","HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\8&2BE06C40&0&0000","USB\\VID_0B05&PID_1B4C&MI_05\\6&PHYSICAL&0&0005",Profile::Rog},
 {"onexplayer",YmccFamily::OneXPlayer,"ONE-NETBOOK TECHNOLOGY CO., LTD.","ONEXPLAYER","HandheldCompanion.Devices.OneXPlayer",0x045e,0x028e,
  "USB\\VID_045E&PID_028E\\ONE-X-ROOT","HID\\VID_045E&PID_028E&IG_00\\ONE-X-GAME",nullptr,Profile::Unsupported}
};
static void physicalContext(const HidHidePhysicalIdentity& source){
 g_padConnected=true;g_xinputPrimarySlot=0;g_xinputPhysicalSourceLocked=true;
 g_xinputConnectedMask=1;g_xinputPhysicalSourceMask=1;
 g_xinputSlotUnknownMask=0;g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
 const auto power=currentPowerGeneration();const auto topology=g_xinputTopologyEpoch.load();const auto identity=g_xinputSlotIdentityEpoch.load();
 g_xinputSlotIdentityResolvedEpoch[0]=identity;g_axisCalibrationXinputKeys[0]=std::make_shared<const std::string>(source.sourcePath);
 (void)g_xinputFeedbackIdentity[0].observe({true,true,false,false,U2W(source.sourcePath),ymcc::input::identityRefresh::Kind::Physical,identity,identity,power,power});
 g_inputCaptureGamepadSnapshot.inputSource="xinput";g_inputCaptureGamepadSnapshot.readContextStable=true;
 g_inputCaptureGamepadSnapshot.readPowerGeneration=power;g_inputCaptureGamepadSnapshot.readTopologyGeneration=topology;
 g_inputCaptureGamepadSnapshot.readIdentityGeneration=identity;
}
struct ReportPort {
 bool live=false,reading=false; unsigned binds=0,closes=0,reports=0;
 bool returned()const{return !live;} bool bound()const{return live;} bool pending()const{return reading;}
 bool canBind()const{return !live;} void serviceClosing(){} void close(){closes+=live;live=reading=false;}
 bool bind(const ymcc::isolationhid::Key&,unsigned){live=true;++binds;return true;}
 bool begin(){reading=true;return true;}
 ymcc::isolationhid::ReadResult poll(ymcc::controllerhid::Frame& frame){reading=false;frame.pad.wButtons=reports++==0?XINPUT_GAMEPAD_A:0;return ymcc::isolationhid::ReadResult::Frame;}
 ymcc::isolationhid::DrainResult discardPending(bool){reading=false;return ymcc::isolationhid::DrainResult::Drained;}
};
static void one(const Row& row,bool xbox,const std::string& variant,const std::string& persona="disabled"){
 namespace rr=cold131::runtime;
 const bool returnRetry=variant.starts_with("return-retry-");
 const bool powerDeferred=variant.starts_with("unbound-power-");
 const bool powerSuccessor=variant=="unbound-power-current";
 const bool sourceSettle=variant.starts_with("source-settle-");
 const bool emptyDiscovery=variant.starts_with("empty-discovery-");
 const bool settleSuccessor=variant=="source-settle-current"||variant=="source-settle-xusb";
 const bool successor=variant=="return-retry-current";
 const bool queuedThenRetired=variant=="return-retry-queued-edge-retired"||variant=="return-retry-queued-power-retired";
 const bool history=variant!="ordinary"&&!returnRetry&&!powerDeferred&&!sourceSettle&&!emptyDiscovery;
 const bool leaveDuringHelper=variant=="leave-during-helper";
 const bool expectCold=(variant=="exact-return"||leaveDuringHelper)&&row.profile==Profile::Gpd;
 const bool expectHide=((expectCold&&!leaveDuringHelper)||!history)&&(!returnRetry||successor)&&
     (!powerDeferred||powerSuccessor)&&(!sourceSettle||settleSuccessor)&&!emptyDiscovery&&persona=="disabled"&&row.profile!=Profile::Unsupported;
 fse=xbox;clock+=2000;
 if(history)coldRepair::begin(std::string(row.name)+(xbox?"/xbox-fse/":"/desktop/")+variant+"/"+persona,false,row.root);
 else {seed();cases.push_back({{"name",std::string(row.name)+(xbox?"/xbox-fse/":"/desktop/")+variant+"/"+persona}});}
 g_machineIdentity.resolved=true;g_machineIdentity.family=row.family;g_machineIdentity.manufacturer=row.vendor;
 g_machineIdentity.product=row.model;g_machineIdentity.deviceClass=row.device;
 g_inputReady=true;g_powerLifecycle=PowerLifecycle::Ready;g_inputHostPowerAdmissionRevoked=false;g_hardwareWriteGate=true;
 g_controllerFrontendIsolationEnabled=true;g_msiNativeForegroundDesiredUi=false;g_msiNativeForegroundObserverActive=true;
 g_msiNativeForegroundLease={};g_msiNativeForegroundRetry={};g_msiNativeForegroundSourceSettleDue=0;g_msiNativeForegroundVirtualYieldPending=false;
 g_controllerIsolationHidPermit.store({});g_msiNativeForegroundPowerHold=false;g_msiNativeForegroundCyclePending=false;
 g_msiNativeForegroundWorkPowerDeferred=false;
 g_realStickTest.virtualTargetPersona="disabled";g_realStickTest.virtualTargetEnabled=false;
 g_inputHostVirtualIntentWriters=0;g_msiDinput.enabled=false;g_msiDinputSourceValid=false;
 need(ymccBackgroundUi::fseActive()==xbox&&nativeForegroundProfile()==row.profile,"real FSE detector and family policy see fixture observations");
 HidHidePhysicalIdentity source;source.resolved=true;source.vendorId=row.vid;source.productId=row.pid;source.usagePage=1;source.usage=5;
 source.deviceInstanceId=row.game;source.baseContainerDeviceInstanceId=row.root;source.sourcePath=row.game;
 const std::string xusb=row.xusb?row.xusb:row.root;
 const std::wstring other=L"HID\\EXTERNAL\\PREEXISTING";
 const auto loc=fixtureGpdPostHideLocation();
 std::vector<std::wstring> hidden={other};
 std::vector<std::pair<std::wstring,bool>> writes;
 std::vector<std::string> refresh;
 std::vector<bool> portCycles;
 bool ui=false,available=!history,readOk=true;
 bool interfaceReady=!sourceSettle,otherRoot=false;
 unsigned queues=0,discoveries=0,reads=0;
 g_hidHidePhysicalIdentity=available?source:HidHidePhysicalIdentity{};
 g_msiForegroundTestIo.locations=[&](const std::string& r){return available&&r==row.root?std::vector<std::wstring>{loc}:std::vector<std::wstring>{};};
 auto coldRefresh=g_msiNativeForegroundTestIo.xusbRefresh;
 g_msiNativeForegroundTestIo={};auto& io=g_msiNativeForegroundTestIo;
 io.ui=[&]{return ui;};
 if(!returnRetry&&!powerDeferred&&!sourceSettle)io.queue=[&]{++queues;inputHostQueueLifecycleWork("msi-native-foreground");};
 if(returnRetry||sourceSettle)io.clock=[](){return clock;};
 io.candidates=[&]{++discoveries;if(!available||emptyDiscovery)return std::vector<HidHidePhysicalIdentity>{};
   auto peer=source;peer.baseContainerDeviceInstanceId+="-PEER";peer.deviceInstanceId+="-PEER";
   if(otherRoot)return std::vector<HidHidePhysicalIdentity>{peer};
   return variant=="multiple-physical"?std::vector<HidHidePhysicalIdentity>{source,peer}:std::vector<HidHidePhysicalIdentity>{source};};
 if(emptyDiscovery&&variant!="empty-discovery-unreported")io.sourceDiscovery=[&](std::vector<HidHidePhysicalIdentity>& out){
   out=io.candidates();return variant=="empty-discovery-complete";};
 io.coldForegroundSources=[&](std::vector<HidHidePhysicalIdentity>& out){
   out=io.candidates();
   if(variant=="inventory-retired"){++g_inputHostVirtualIntentRevision;}
   if(variant=="inventory-different-root")for(auto& item:out)item.baseContainerDeviceInstanceId+="-PEER";
   return variant!="inventory-incomplete";
 };
 io.inventory=[&](const HidHidePhysicalIdentity& s){need(s.baseContainerDeviceInstanceId==row.root,"inventory stays on exact selected root");
   auto item=[&](const std::string& id,unsigned usage,const std::string& r){HidHideInterfaceRecord v;v.instanceId=id;v.baseContainerDeviceInstanceId=r;
      v.vendorId=row.vid;v.productId=row.pid;v.usagePage=1;v.usage=usage;return v;};
   return std::vector<HidHideInterfaceRecord>{item(row.game,5,row.root),item("HID\\SAME-ROOT-KEYBOARD",6,row.root),item("HID\\FOREIGN-GAME",5,"USB\\FOREIGN")};};
 if(sourceSettle)io.inventoryComplete=[&]{return variant=="source-settle-xusb"||interfaceReady;};
 io.xusbInventory=[&](const HidHidePhysicalIdentity&){MsiNativeForegroundXusbInventory v;v.complete=available;
   if(available&&(variant!="source-settle-xusb"||interfaceReady)){ymcc::msi::NativeForegroundXusbInterface i;i.activeInterface=i.ancestorMatched=true;i.instanceId=xusb;i.ancestorRoot=row.root;v.interfaces={i};}return v;};
 io.snapshot=[&](HidHideVisibilitySnapshot& s){++reads;if(!readOk)return false;s={};s.valid=true;s.cloaking=true;s.inverseRaw="off";s.hidden=hidden;s.applications={hidHideCurrentModulePath()};return true;};
 io.visibility=[&](const std::wstring& p,bool hide){need(p==U2W(row.game)||p==U2W(xusb),"no visibility writes to keyboard or foreign target");
   writes.emplace_back(p,hide);if(hide)hidden.push_back(p);else std::erase(hidden,p);return true;};
 io.durableHide=[&](const HidHidePhysicalIdentity& s,const std::vector<std::string>& targets,const HidHideVisibilitySnapshot& before){
   need(s.baseContainerDeviceInstanceId==row.root&&targets.size()==2&&before.hidden==std::vector<std::wstring>{other},"original owner receives exact targets and baseline");return true;};
 io.gameRefresh=[&](const HidHidePhysicalIdentity& s,const std::wstring& p){need(s.deviceInstanceId==row.game&&p==loc&&s.baseContainerDeviceInstanceId==row.root,"GPD leaf refresh bound to exact current root and location");refresh.push_back(s.deviceInstanceId);return 0;};
 io.xusbRefresh=[&](const HidHidePhysicalIdentity& s,const std::wstring& p){if(g_msiNativeForegroundLease.coldReturnCycle)return coldRefresh(s,p);
   need(s.deviceInstanceId==xusb&&p==loc&&s.baseContainerDeviceInstanceId==row.root,"GPD XUSB refresh bound to exact current root and location");refresh.push_back(s.deviceInstanceId);return 0;};
 io.cycle=[&](const std::string& r,const std::wstring& p,bool restoring){need(row.profile==Profile::Rog&&r==row.root&&p==loc,"ROG cycle bound to exact root and port");portCycles.push_back(restoring);return 0;};
 io.poll=[](){return coldRepair::terminal.load();};io.postHideRootStarted=[&](const std::string& r){return available&&r==row.root;};
 io.coldReturn=[](const char*){return true;};
 coldRepairVisibility=[&](std::vector<std::string>& out){out.clear();for(const auto& p:hidden)out.push_back(W2U(p));return true;};
 coldRepairCliHook=[&]{std::erase(hidden,U2W(row.root));};
 std::uint64_t first=0;unsigned startupUnhides=0;
 if(history){
   // Rebuild the field ZIP's two historical shapes, without its live identities.
   {
     auto ledger=cold131::duty::Session::open(fixtureTargetReturnRecordPath(),coldBinding());
     need(ledger.ready()&&ledger.record()->obligations.size()==1,"private historical ledger has one seed");
     auto physical=ledger.record()->obligations.front().origin;
     need(ledger.consumeOrigin(ledger.record()->revision,physical),"replace only the test seed");
     need(ledger.reservePath(ledger.record()->revision,physical,row.root,{true,true,true})&&
          ledger.markMayHaveIssued(ledger.record()->revision,physical,row.root)&&
          ledger.reservePath(ledger.record()->revision,physical,row.game,{true,true,true}),"historical issued USB root plus reserved HID child");
     auto target=physical;target.transactionId+="-target";target.physicalRoot.clear();
     need(ledger.reserveTarget(ledger.record()->revision,target,{true,true})&&ledger.record()->obligations.size()==2,
          "independent historical SteamDeck target-only responsibility");
   }
   hidden.push_back(U2W(row.root));cold131::pathCensus=Census::Absent;
   // Other families do not have the Win5 absence/refresh duty. Use an
   // unresolved historical writer to keep their real original return gate closed.
   if(row.profile!=Profile::Gpd)cold131::hostState=cold131::duty::process::State::Unknown;
   inputHostTargetReturnQueueColdStartup();cold131::pump();
   const auto old=g_virtualStartProtection.view(startProtectionClock);first=old.requestId;
   need(first&&cold131::hasOld()&&coldRepair::launches==0&&writes.empty(),"cold startup does not refresh an absent root or drop old duty");
   cold131::advance(old.remainingMs);cold131::maintenance();cold131::inspect();
   need(cold131::finals(first)==1&&g_virtualStartProtection.view(startProtectionClock).phase=="expired","original OFF terminates exactly once");
   startupUnhides=cold131::unhideCalls;
   available=true;cold131::pathCensus=Census::Present;g_hidHidePhysicalIdentity=source;
   cold131::pump();need(coldRepair::launches==0&&writes.empty(),"background source return performs no refresh");
 }
 if(!returnRetry&&!sourceSettle&&persona!="disabled"){
   if(variant=="intent-in-flight")g_inputHostVirtualIntentWriters=1; // write not yet committed; old OFF is still expired
   else if(variant=="new-ticket"){
     const auto selected=g_virtualStartProtection.admit(persona,startProtectionClock);
     need(selected.accepted&&selected.requestId!=first&&g_virtualStartProtection.view(startProtectionClock).persona==persona,
          "actual newer virtual request replaces the expired OFF ticket");
   }else {g_realStickTest.virtualTargetPersona=persona;g_realStickTest.virtualTargetEnabled=true;
     need(inputHostConfiguredPersona()==persona,"actual configured persona remains selected");}
 }
 if(variant=="unknown-root")cold131::pathCensus=Census::Unknown;
 if(variant=="foreign-root")g_hidHidePhysicalIdentity.baseContainerDeviceInstanceId+="-OTHER";
 if(variant=="power-retired")cold131::observationAction=[](){++g_powerGeneration;};
 if(variant=="intent-retired")cold131::observationAction=[](){++g_inputHostVirtualIntentRevision;};
 if(variant=="focus-retired")cold131::observationAction=[&](){ui=false;msiNativeForegroundUiEvent();};
 if(powerDeferred){
   g_inputReady=false;
   if(variant=="unbound-power-observer-off")g_msiNativeForegroundObserverActive=false;
   if(variant=="unbound-power-isolation-off")g_controllerFrontendIsolationEnabled=false;
 }
 const auto admissionEventStart=fixtureEvents.size();
 ui=true;msiNativeForegroundUiEvent(powerDeferred);cold131::pump();
 if(emptyDiscovery){
   json receipts=json::array();
   for(auto index=admissionEventStart;index<fixtureEvents.size();++index){
     const auto& e=fixtureEvents[index];const auto& detail=e["detail"];
     if(e.value("event","")=="native-foreground-isolation"&&detail.value("phase","")=="deferred"&&
        detail.value("admissionBlocker","")=="no-native-game-source")receipts.push_back(detail);
   }
   cases.back()["sourceDiscoveryReceipts"]=receipts;
   need(discoveries==1&&receipts.size()==1&&writes.empty()&&refresh.empty(),"one empty discovery produces one ordinary deferral without hide or refresh");
   if(receipts.size()==1){
     const auto& receipt=receipts.front();
     if(variant=="empty-discovery-unreported")need(!receipt.contains("nativeSourceDiscoveryCompleteV1"),"unreported source completeness stays absent");
     else need(receipt.contains("nativeSourceDiscoveryCompleteV1")&&receipt["nativeSourceDiscoveryCompleteV1"].is_boolean()&&
               receipt["nativeSourceDiscoveryCompleteV1"]==json(variant=="empty-discovery-complete"),
               "ordinary deferral carries exact boolean source completeness");
   }
 }
 if(sourceSettle){
   const bool supported=row.profile!=Profile::Unsupported;
   const auto due=g_msiNativeForegroundSourceSettleDue.load();
   const auto edge=g_msiNativeForegroundEdge.load();
   const auto setVirtual=[&]{
     if(variant!="source-settle-virtual")return;
     g_realStickTest.virtualTargetPersona=persona;g_realStickTest.virtualTargetEnabled=true;
     need(inputHostConfiguredPersona()==persona,"virtual choice changes after the original native attempt");
   };
   need(!g_msiNativeForegroundLease.active&&writes.empty()&&reads==0&&discoveries==unsigned(supported)&&
        (supported?due==clock+kNativeForegroundSourceSettleDelayMs:due==0),"incomplete inventory parks only on a supported original root, before all writes");
   if(supported){
     interfaceReady=true;g_inputReady=false;clock=due;
     msiNativeForegroundMaintenance();cold131::pump();
     const auto duringInputHold=g_msiNativeForegroundSourceSettleDue.load();
     cases.back()["sourceSettleObservation"]={{"originalDue",due},{"dueDuringInputHold",duringInputHold}};
     need(duringInputHold==due&&discoveries==1&&writes.empty(),"transient input loss cannot consume or renew the exact-root recheck");
     if(variant=="source-settle-closed"){ui=false;msiNativeForegroundUiEvent();cold131::pump();}
     if(variant=="source-settle-suspend-retired")++g_sharedPowerSuspendSerial;
     if(variant=="source-settle-other-root")otherRoot=true;
     setVirtual();
     clock=variant=="source-settle-expired"?due+kNativeForegroundSourceRescanWindowMs:due+1;
     if(variant=="source-settle-expired"){
       msiNativeForegroundMaintenance();cold131::pump();
       need(g_msiNativeForegroundSourceSettleDue.load()==0,"expiry retires the original deadline even while input remains unavailable");
     }
     g_inputReady=true;
     msiNativeForegroundMaintenance();cold131::pump();
     msiNativeForegroundMaintenance();cold131::pump();
     const bool rescan=expectHide||otherRoot;
     need(discoveries==1+unsigned(rescan)&&(!expectHide||g_msiNativeForegroundEdge==edge)&&
          g_msiNativeForegroundSourceSettleDue.load()==0,"within-window retry scans once only under the original ownership");
     if(!expectHide)need(reads==0&&writes.empty()&&portCycles.empty(),"expired, foreign or superseded retry never reads or writes visibility");
     cases.back()["sourceSettleObservation"]["discoveriesAfterReady"]=discoveries;
   }else setVirtual();
 }
 if(powerDeferred){
   const bool close=variant=="unbound-power-closed";
   const bool held=close&&persona=="disabled"&&row.profile!=Profile::Unsupported;
   need(g_inputHostLifecycleWorkQueue.empty()&&discoveries==0&&reads==0&&writes.empty()&&
        !g_msiNativeForegroundLease.active,"first unbound turn cannot discover or hide before input readiness");
   msiNativeForegroundMaintenance();
   need(g_inputHostLifecycleWorkQueue.empty(),"pending input does not spin the queue");
   if(close){ui=false;msiNativeForegroundUiEvent(true);cold131::pump();}
   const auto edge=g_msiNativeForegroundEdge.load();
   g_inputReady=true;
   msiNativeForegroundMaintenance();msiNativeForegroundMaintenance();
   const auto offered=g_inputHostLifecycleWorkQueue.size();
   cases.back()["unboundPowerObservation"]={{"offered",offered},{"expected",unsigned(expectHide)},{"edge",edge}};
   need(expectHide?offered==1:offered<=unsigned(held),"unbound power-only refusal must reoffer once; unsupported or unowned scopes stay idle");
   if(offered){
     const auto& work=g_inputHostLifecycleWorkQueue.front().foregroundReady;
     need(work&&work->edge==edge&&msiNativeForegroundReadyWorkCurrent(*work),"continuation uses current edge and shared Ready");
   }
   cold131::pump();msiNativeForegroundMaintenance();cold131::pump();
   need(discoveries==unsigned(expectHide)&&!g_msiNativeForegroundWorkPowerDeferred,
        "recovery discovers only for a still-current native foreground, with no duplicate retry");
 }
 if(returnRetry){
   need(g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.cycleAccepted&&writes.size()==2,
        "fixture starts with a proven native lease");
   const auto oldEdge=g_msiNativeForegroundLease.edge;
   readOk=false;ui=false;msiNativeForegroundUiEvent();cold131::pump();
   ui=true;msiNativeForegroundUiEvent();cold131::pump();
   const auto due=g_nativeForegroundReturnRetryDue.load();
   need(due>clock&&g_msiNativeForegroundEdge.load()!=oldEdge&&g_msiNativeForegroundLease.restorePending&&
        !g_msiNativeForegroundLease.configurationReturned&&writes.size()==2,
        "new foreground waits behind the original config return");
   if(variant=="return-retry-retired"){ui=false;msiNativeForegroundUiEvent();cold131::pump();}
   if(variant=="return-retry-virtual"){
      g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona=persona;
      need(inputHostConfiguredPersona()==persona,"new persona owns the current virtual choice");
   }
   const auto previousReads=reads;
   need(g_inputHostLifecycleWorkQueue.empty(),"original successor turn has already drained");
   readOk=true;clock=due-1;msiNativeForegroundMaintainConfigReturn();
   need(g_inputHostLifecycleWorkQueue.empty()&&reads==previousReads&&writes.size()==2,"no return or successor before the existing retry is due");
   clock=due;msiNativeForegroundMaintainConfigReturn();
   const auto queued=g_inputHostLifecycleWorkQueue.size();
   cases.back()["retryObservation"]={{"queuedSuccessors",queued},{"oldLeaseCleared",!g_msiNativeForegroundLease.active},
        {"writesAtReturn",writes.size()}};
   need(!g_msiNativeForegroundLease.active&&writes.size()==4&&hidden==std::vector<std::wstring>{other},
        "retry finishes only the exact original return and preserves foreign paths");
   need(queued==unsigned(successor||queuedThenRetired),"verified return reoffers only a current new native edge, once");
   if(queued){
      const auto& work=g_inputHostLifecycleWorkQueue.front();
      need(work.reason=="msi-native-foreground"&&work.foregroundReady&&
           work.foregroundReady->edge==g_msiNativeForegroundEdge.load()&&
           work.foregroundReady->power.generation==currentPowerGeneration()&&
           msiNativeForegroundReadyWorkCurrent(*work.foregroundReady),"queued successor is bound to the exact edge and public power");
   }
   msiNativeForegroundMaintainConfigReturn();
   need(g_inputHostLifecycleWorkQueue.size()==queued,"settled return cannot enqueue a second successor");
   if(variant=="return-retry-queued-edge-retired")++g_msiNativeForegroundEdge;
   if(variant=="return-retry-queued-power-retired")++g_sharedPowerSuspendSerial;
   writes.clear();refresh.clear();portCycles.clear();cold131::pump();
   if(queuedThenRetired)need(discoveries==1,"stale queued successor never reaches physical discovery");
 }
 if(expectCold){
   const auto next=g_virtualStartProtection.view(startProtectionClock);
   need(next.requestId!=first&&next.requestId==rr::state.coldOffForegroundSuccessor&&coldRepair::launches==1&&writes.empty(),"one real cold successor; no hide while its helper is live");
   const auto savedQueues=queues;
   if(leaveDuringHelper){ui=false;msiNativeForegroundUiEvent();cold131::pump();
     need(writes.empty()&&coldRepair::launches==1&&g_coldReturnCycleOwned,"UI retreat while helper is live skips hide without abandoning the exact return owner");}
   coldRepair::finishSame(1,next.requestId,startProtectionClock+next.remainingMs);
   msiNativeForegroundMaintenance();cold131::pump();
   const auto durable=cold131::duty::load(fixtureTargetReturnRecordPath(),coldBinding());
   need(durable.record&&durable.record->obligations.empty()&&inputHostTargetReturnHistorySettledLocked(),
        "actual terminal helper and readback settle both historical obligations on disk");
   if(!leaveDuringHelper)need(queues>savedQueues,"actual clean/verification path automatically requeues the still-current foreground");
 }else if(history){
   cases.back()["rejectionObservation"]={{"coldHelpers",coldRepair::launches},{"coldUnhidesBeforeEdge",startupUnhides},
       {"coldUnhidesAfterEdge",cold131::unhideCalls},{"oldDutyRetained",cold131::hasOld()},{"successor",rr::state.coldOffForegroundSuccessor}};
   need(coldRepair::launches==0&&cold131::unhideCalls==startupUnhides&&cold131::hasOld()&&!rr::state.coldOffForegroundSuccessor,
        "rejected cold edge leaves history untouched and launches zero helpers");
 }
 if(expectHide){
   need(g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.cycleAccepted&&writes.size()==2&&
        hidHideContainsPath(hidden,row.game)&&hidHideContainsPath(hidden,xusb)&&reads>=2,"original owner hides both exact inputs, verifies readback and accepts refresh");
 }else need(!g_msiNativeForegroundLease.active&&writes.empty()&&refresh.empty()&&portCycles.empty(),"unsupported/virtual/ambiguous scene issues no native hide or refresh");
 if(row.profile==Profile::Unsupported)need(discoveries==0&&reads==0,"unsupported native mode never probes devices or HidHide");
 physicalContext(source);
 namespace direct=ymccCommonHid::isolationDirect;
 ymcc::isolationhid::Key key;const bool readerAdmitted=direct::current(key);
 const bool expectReader=xbox&&expectHide&&row.profile==Profile::Gpd;
 need(readerAdmitted==expectReader,"live permit/key admits only the exact Win5 FSE physical OFF lane");
 ymcc::isolationhid::Reader<ReportPort> reader;ymcc::controllerhid::Frame frame;std::uint64_t sequence=0,tick=0;
 if(expectReader){
   need(key.root==U2W(row.root)&&key.preferredPath==U2W(source.sourcePath),"reader key binds the same hidden source and USB root");
   need(reader.read(&key,clock,frame,sequence,tick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A&&sequence==1,"real Reader delivers modeled button down");
   need(reader.read(&key,clock+1,frame,sequence,tick)&&frame.pad.wButtons==0&&sequence==2&&reader.port().binds==1,"real Reader delivers neutral/up rather than stale down");
   g_inputHostVirtualIntentWriters=1;need(!direct::current(key),"virtual intent writer immediately defeats FSE reader permit");g_inputHostVirtualIntentWriters=0;
 }else need(!reader.read(nullptr,clock,frame,sequence,tick)&&reader.port().binds==0,"denied scene never opens shared read port");
 const auto enteredWrites=writes.size();msiNativeForegroundUiEvent();cold131::pump();
 need(writes.size()==enteredWrites&&(!history||coldRepair::launches==unsigned(expectCold)),"duplicate foreground produces no repeated writes/helper");
 ui=false;msiNativeForegroundUiEvent();cold131::pump();
 need(!direct::current(key)&&!reader.read(nullptr,clock+2,frame,sequence,tick)&&reader.port().returned(),"leaving UI withdraws reader and closes modeled read port");
 if(expectHide){
   need(!g_msiNativeForegroundLease.active&&hidden==std::vector<std::wstring>{other}&&writes.size()==4&&
        !writes[2].second&&!writes[3].second,"real restore returns only its two owned paths, preserving foreign pre-hide");
   if(row.profile==Profile::Rog)need(portCycles==std::vector<bool>{false,true}&&refresh.empty(),"ROG uses one port cycle per direction; no HID leaf restart");
   else if(expectReader)need(refresh==std::vector<std::string>{xusb,xusb}&&portCycles.empty(),"Win5 FSE refreshes the exact XUSB root once per direction");
   else need(refresh.size()==4&&std::count(refresh.begin(),refresh.end(),row.game)==2&&std::count(refresh.begin(),refresh.end(),xusb)==2&&portCycles.empty(),"Win5 ordinary foreground uses one exact game/XUSB refresh per direction");
 }
 need(!g_inputHostProcess&&(!history||cold131::creates()==0),"new cold/native work never creates a virtual Host");
 cases.back()["modeledNativeWrites"]=writes.size();cases.back()["modeledLeafRefreshes"]=refresh;
 cases.back()["modeledRogPortCycles"]=portCycles;cases.back()["modeledReaderReports"]=reader.port().reports;
 cases.back()["coldHelpers"]=history?coldRepair::launches:0;
 cases.back()["coldUnhides"]=history?cold131::unhideCalls:0;
 g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};coldRepairVisibility={};coldRepairCliHook={};
}
static void run(){
 for(const auto* variant:{"empty-discovery-complete","empty-discovery-incomplete","empty-discovery-unreported"})one(rows[0],true,variant);
 one(rows[0],true,"multiple-physical");
 one(rows[0],true,"leave-during-helper");
 for(bool xbox:{false,true})for(const auto& row:rows){
   one(row,xbox,"ordinary");one(row,xbox,"exact-return");
   for(const auto* persona:runtimePersonaTokens140){one(row,xbox,"virtual-on",persona);one(row,xbox,"intent-in-flight",persona);one(row,xbox,"new-ticket",persona);}
 }
 for(const char* deny:{"unknown-root","foreign-root","power-retired","intent-retired","focus-retired",
      "inventory-incomplete","inventory-retired","inventory-different-root"})one(rows[0],true,deny);
 for(bool xbox:{false,true})for(const auto& row:rows){
   if(row.profile==Profile::Unsupported)continue;
   one(row,xbox,"return-retry-current");one(row,xbox,"return-retry-retired");
   one(row,xbox,"return-retry-queued-edge-retired");one(row,xbox,"return-retry-queued-power-retired");
   for(const char* persona:runtimePersonaTokens140)one(row,xbox,"return-retry-virtual",persona);
 }
 for(bool xbox:{true,false})for(const auto& row:rows){
   for(const auto* variant:{"unbound-power-current","unbound-power-closed","unbound-power-observer-off","unbound-power-isolation-off"})
     one(row,xbox,variant);
   for(const auto* persona:runtimePersonaTokens140)one(row,xbox,"unbound-power-current",persona);
 }
 for(bool xbox:{true,false})for(const auto& row:rows){
   for(const auto* variant:{"source-settle-current","source-settle-xusb","source-settle-closed",
        "source-settle-expired","source-settle-suspend-retired","source-settle-other-root"})one(row,xbox,variant);
   for(const auto* persona:runtimePersonaTokens140)one(row,xbox,"source-settle-virtual",persona);
 }
}
}
