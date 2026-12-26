#define NOMINMAX
#include "native_refresh_writer_runtime.h"
#include "native_foreground_source_policy.h"
#include "virtual_target_return_physical_path.h"
#include "virtual_target_return_cold_execution.h"
#include <filesystem>
#include <fstream>
#include <iostream>
#include <functional>
namespace fspath=std::filesystem;
using json=nlohmann::json;
namespace nw=ymcc::nativeRefreshWriter;
static std::wstring U2W(const std::string& s){return std::wstring(s.begin(),s.end());}
static std::string W2U(const std::wstring& s){return std::string(s.begin(),s.end());}
struct HidHideVisibilitySnapshot {
 bool valid=true,cloaking=true;
 std::string inverseRaw="off";
 std::vector<std::wstring> hidden,applications{L"fixture-reader"};
};
static bool inputHostLegacyAllyConfirmLocked(const nw::Visibility&,bool* observedClear=nullptr);
static std::string hidHideInverseApplicationListState(const std::string& value){return value;}
static std::wstring hidHideCurrentModulePath(){return L"fixture-reader";}
static bool legacyExternalPort=false,legacyInverse=false;
static int externalPriorityUsbPortKind(const std::string&){return legacyExternalPort?1:0;}
static std::atomic<std::uint64_t> g_inputHostEpochCounter{0},g_nativeDesktopMouseVisibilityEpoch{0};
static bool g_wakeHoldPhysicalUnhide=false,g_inputHostSwitchVerificationPending=false;
static struct {bool virtualTargetEnabled=false;} g_realStickTest;
static struct {bool pendingSuspend()const{return false;}} g_sleepPowerDispatch;
static bool hidHideContainsPath(const std::vector<std::wstring>& a,const std::string& b){return std::find(a.begin(),a.end(),U2W(b))!=a.end();}
static void hidHideAppendTarget(std::vector<std::string>& a,const std::string& b){if(std::find(a.begin(),a.end(),b)==a.end())a.push_back(b);}
struct FakeMutex {bool held=true;bool ownedByCurrentThread()const{return held;}} g_inputHostMx;
enum class PowerLifecycle{Ready,Suspended};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<bool> g_inputReady{true},g_msiNativeForegroundPowerHold{false},g_exitRequested{false},g_inputCaptureStop{false},g_inputHostPowerAdmissionRevoked{false},g_msiNativeForegroundCyclePending{false},g_postHideCycleOwned{false};
static std::uint64_t g_inputHostSwitchRecoveryStartDeadline=0,powerGeneration=1;
static std::atomic<std::uint64_t> g_inputHostVirtualIntentRevision{1};
static std::atomic<std::uint64_t> g_inputHostVirtualIntentWriters{0},g_sharedPowerSuspendSerial{0};
static bool sgVirtualWriterAllowedNow();
static bool inputHostTargetReturnColdHidden(std::vector<std::string>&);
static std::atomic<bool> g_externalPriorityVirtualSuspended{false},g_shortcutRecordingActive{false};
static std::uint64_t requestId=1;
static std::string configuredPersona="disabled";
static const std::string& inputHostConfiguredPersona(){return configuredPersona;}
static struct {struct View {std::uint64_t requestId;};View view(std::uint64_t)const{return {requestId};}} g_virtualStartProtection;
static HANDLE g_inputHostProcess=nullptr;
static bool g_inputHostHello=false,g_inputHostPrepared=false,g_inputHostPrepareMayHaveReachedHost=false,g_inputHostActive=false,g_inputHostNeutralized=false,g_inputHostReleaseQuarantined=false;
static struct {bool active=false;} g_hidHideVisibilityJournal;
static struct {bool required()const{return false;}} g_msiSteamDeckReleaseDebt;
static struct {bool retirementRequired()const{return false;}} g_psEndpointOwnership;
static struct {bool active=false,restorePending=false;HANDLE cycleProcess=nullptr;std::shared_ptr<nw::Session> nativeVisibilitySession;} g_msiNativeForegroundLease;
static bool inputHostExitFenceRaised(){return false;}
static bool msiForegroundIsolationBorrowBusy(){return false;}
static uint64_t currentPowerGeneration(){return powerGeneration;}
static uint64_t inputHostStartProtectionNow(){return 100;}
static auto profile=ymcc::nativeForeground::Profile::Gpd;
static auto nativeForegroundProfile(){return profile;}
static bool classicAllyX=false;
static bool xboxAllyX=false;
static std::string_view nativeAllyXVisibilityProfile(){
 if(profile!=ymcc::nativeForeground::Profile::Rog)return {};
 if(xboxAllyX)return "rog-rc73xa-mi05";
 return classicAllyX?"rog-rc72la-mi05":"";
}
static bool targetSettled=true;
static bool inputHostTargetReturnHistorySettledLocked(){return targetSettled;}
static bool inputHostTargetReturnStartupRootRefreshedLocked(const std::string&,uint64_t,uint64_t,uint64_t){return false;}
static bool inputHostNativeVisibilityColdReturnLocked(const char*,bool,bool,uint64_t=0);
static unsigned startupRefreshOffers=0;
static bool msiNativeForegroundAdoptStartupReturnLocked(const nw::Visibility& duty,
        const std::shared_ptr<nw::Session>& session,uint64_t power,uint64_t intent,uint64_t){
 if(!session || !session->ready() || !session->record()->nativeVisibility ||
    !session->record()->nativeVisibility->startupRootObservedHidden || !session->record()->nativeVisibility->paths.empty() || duty.physicalRoot.empty() ||
    power!=currentPowerGeneration() || intent!=g_inputHostVirtualIntentRevision.load())throw std::runtime_error("invalid-startup-offer");
 ++startupRefreshOffers;
 if(!session->completeVisibility(session->record()->revision,duty.transactionId))throw std::runtime_error("test-terminal-not-persisted");
 return true;
}
static std::wstring recordPath,logDirectory;
static std::string rootId="USB\\VID_045E&PID_028E\\7&ABC&0&1";
static std::vector<std::string> locations={"PCIROOT(0)#USBROOT(0)#USB(1)"};
static std::vector<std::wstring> hidden;
static std::vector<json> events;
static int snapshotCalls=0,unhideCalls=0,ancestryCalls=0,absenceCalls=0;
static int failUnhideAt=0,failSnapshotAt=0;
static bool absence=true,ancestry=true,writersQuiet=true;
static std::function<void(int)> onSnapshot,onUnhide;
static bool sgVirtualWriterAllowedNow(){
 if(!classicAllyX && !xboxAllyX)throw std::logic_error("boot configuration not selected");
 return true;
}
static bool inputHostTargetReturnColdHidden(std::vector<std::string>& out){
 if(!classicAllyX && !xboxAllyX)throw std::logic_error("boot visibility reader not selected");
 ++snapshotCalls;if(onSnapshot)onSnapshot(snapshotCalls);
 if(snapshotCalls==failSnapshotAt)return false;
 out.clear();for(const auto& path:hidden)out.push_back(W2U(path));return true;
}
static std::wstring nativeRefreshWriterRecordPath(){return recordPath;}
static std::wstring app_data_dir(){return logDirectory;}
static std::string inputHostTargetReturnMachineBinding(){return "windows-machine-guid:private-cold-fixture";}
static std::vector<std::wstring> msiForegroundIsolationLocations(const std::string& root){std::vector<std::wstring> v;if(root==rootId)for(const auto& s:locations)v.push_back(U2W(s));return v;}
namespace ymcc::msi {inline bool samePhysicalLocation(const std::vector<std::wstring>& a,const std::vector<std::wstring>& b){return a==b;}}
static void appendNativeLifecycleLog(const char*,const json& j){events.push_back(j);}
static bool msiNativeForegroundSnapshot(HidHideVisibilitySnapshot& s){++snapshotCalls;if(onSnapshot)onSnapshot(snapshotCalls);s.valid=snapshotCalls!=failSnapshotAt;s.hidden=hidden;s.inverseRaw=legacyInverse?"on":"off";return s.valid;}
static bool msiNativeForegroundVisibility(const std::wstring& p,bool hide){if(hide)throw std::runtime_error("unexpected-hide");++unhideCalls;if(onUnhide)onUnhide(unhideCalls);if(unhideCalls==failUnhideAt)return false;hidden.erase(std::remove(hidden.begin(),hidden.end(),p),hidden.end());return true;}
namespace ymcc::inputHost::targetReturnRuntime {static bool physicalWritersQuiescent(){return writersQuiet;}}
struct AbsenceLeaf {bool value;bool absent()const{return value;}};
static AbsenceLeaf inputHostTargetReturnColdAbsence(const std::vector<std::string>&){++absenceCalls;return {absence};}
struct AncestryLeaf {bool value;ymcc::targetReturn::physicalPath::Reason reason=ymcc::targetReturn::physicalPath::Reason::RootMatched;CONFIGRET configurationReturn=CR_SUCCESS;bool proven()const{return value;}};
static AncestryLeaf inputHostTargetReturnVerifyPhysicalPath(const std::string&,const std::string&){++ancestryCalls;return {ancestry};}

#ifdef YMCC_NATIVE_VISIBILITY_EMPTY_TAIL_TEST
namespace ymcc::targetReturn::process {
static bool coldProbeUnknown=false;
static int coldProbeCalls=0;
static std::function<void()> coldProbeAction;
static Probe fixtureColdProbe(const ProcessIdentity& identity){
    ++coldProbeCalls;
    auto result=probeRecordedOwner(identity); // default is the original Win32 prober
    if(coldProbeAction)coldProbeAction();
    if(coldProbeUnknown)return {State::Unknown,Reason::OpenFailed,ERROR_ACCESS_DENIED};
    return result;
}
}
#define probeRecordedOwner fixtureColdProbe
#endif
#include "candidate_cold.h"
#define nativeVisibilityReturn baselineNativeVisibilityReturn
#define inputHostNativeVisibilityColdReturnLocked baselineInputHostNativeVisibilityColdReturnLocked
#define inputHostNativeVisibilityHistoryPending baselineInputHostNativeVisibilityHistoryPending
#include "baseline_cold.h"
#undef inputHostNativeVisibilityHistoryPending
#undef inputHostNativeVisibilityColdReturnLocked
#undef nativeVisibilityReturn


#ifdef YMCC_NATIVE_VISIBILITY_EMPTY_TAIL_TEST
#define nativeVisibilityReturn beforeEmptyTailReturn
#define inputHostNativeVisibilityColdReturnLocked beforeEmptyTailColdReturn
#define inputHostNativeVisibilityHistoryPending beforeEmptyTailPending
#include "before_empty_tail_cold.h"
#undef inputHostNativeVisibilityHistoryPending
#undef inputHostNativeVisibilityColdReturnLocked
#undef nativeVisibilityReturn
#define nativeVisibilityReturn currentRemovedEmptyTailReturn
#define inputHostNativeVisibilityColdReturnLocked currentRemovedEmptyTailColdReturn
#define inputHostNativeVisibilityHistoryPending currentRemovedEmptyTailPending
#include "current_removed_empty_tail_cold.h"
#undef inputHostNativeVisibilityHistoryPending
#undef inputHostNativeVisibilityColdReturnLocked
#undef nativeVisibilityReturn
#undef probeRecordedOwner
#endif

#include "virtual_target_return_session.h"
#include "hidhide_cli_writer_store.h"
namespace ymcc::inputHost::targetReturnRuntime {
 static struct {
  std::unique_ptr<ymcc::targetReturn::Session> session;
  std::wstring path;
  std::vector<int> targets,physicals,proven;
  bool coldHistoryPending=false;
 } state;
}
static std::wstring hidHideCliWriterRecordPath(){return (fspath::path(logDirectory)/"cli.json").wstring();}
#include "rog_legacy_visibility_runtime.h"

static int checks=0,cases=0;
static void check(bool v,const char* name){++checks;if(!v){std::cout<<"FAIL "<<name<<"\n";throw std::runtime_error(name);}std::cout<<"PASS "<<name<<"\n";}
static std::string bytes(const fspath::path& p){std::ifstream f(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(f),{});}
static nw::LoadResult disk(){return nw::load(recordPath,inputHostTargetReturnMachineBinding());}
static void reset(const fspath::path& base,const char* name){
 ++cases;auto d=base/name;fspath::create_directories(d);recordPath=(d/"writer.json").wstring();logDirectory=d.wstring();
 rootId="USB\\VID_045E&PID_028E\\7&ABC&0&1";locations={"PCIROOT(0)#USBROOT(0)#USB(1)"};hidden.clear();events.clear();
 snapshotCalls=unhideCalls=ancestryCalls=absenceCalls=0;failUnhideAt=failSnapshotAt=0;onSnapshot={};onUnhide={};absence=ancestry=writersQuiet=true;
 startupRefreshOffers=0;
 g_inputHostVirtualIntentRevision=1;g_externalPriorityVirtualSuspended=false;g_shortcutRecordingActive=false;requestId=1;configuredPersona="disabled";powerGeneration=1;g_powerLifecycle=PowerLifecycle::Ready;g_inputReady=true;g_inputHostProcess=nullptr;profile=ymcc::nativeForeground::Profile::Gpd;
 ymcc::inputHost::nativeVisibilityReturn::startupContext.reset();
 ymcc::inputHost::nativeVisibilityReturn::legacyExamined=false;ymcc::inputHost::nativeVisibilityReturn::legacyRejected=false;ymcc::inputHost::nativeVisibilityReturn::legacyCandidate.reset();
 std::cout<<"CASE "<<name<<"\n";
}
static nw::Visibility seed(bool issued,bool alive=false){
 nw::Visibility v;v.transactionId="nv-private-visibility-1";v.parent={GetCurrentProcessId(),"1"};if(alive)v.parent=*ymcc::targetReturn::process::capture(GetCurrentProcess());
 v.physicalRoot=rootId;v.locationPaths=locations;v.paths={{"HID\\VID_045E&PID_028E&IG_01\\9&DEF&0&0000",nw::VisibilityPathPhase::Reserved},{rootId,nw::VisibilityPathPhase::Reserved}};
 {auto s=nw::Session::open(recordPath,inputHostTargetReturnMachineBinding());if(!s.ready()||!s.reserveVisibility(s.record()->revision,v))throw std::runtime_error("seed-reserve");if(issued)for(auto& p:v.paths){if(!s.markVisibilityMayHaveIssued(s.record()->revision,v.transactionId,p.instanceId))throw std::runtime_error("seed-issued");p.phase=nw::VisibilityPathPhase::MayHaveIssued;}}
 for(const auto& p:v.paths)hidden.push_back(U2W(p.instanceId));return v;
}
static void noWrites(const std::string& before,const char* label){check(unhideCalls==0&&bytes(recordPath)==before,label);}

static bool callCold(bool baseline,const char* reason){return baseline?baselineInputHostNativeVisibilityColdReturnLocked(reason,false,false,0):inputHostNativeVisibilityColdReturnLocked(reason,false,false);}
static bool isPending(bool baseline){return baseline?baselineInputHostNativeVisibilityHistoryPending():inputHostNativeVisibilityHistoryPending();}
static void clearPending(){ymcc::inputHost::nativeVisibilityReturn::pending=false;ymcc::inputHost::baselineNativeVisibilityReturn::pending=false;}
static void emptySchema2(){nw::Record r;r.schemaVersion=nw::kVisibilitySchemaVersion;r.machineBinding=inputHostTargetReturnMachineBinding();if(!nw::store(recordPath,r).committed())throw std::runtime_error("empty-schema2-store");}

// Explicit directed family boundary only; default8 cases remain below intact.
static int familyScope(const fspath::path& work,bool negative){
 struct Family {const char* name;const char* vendor;const char* model;ymcc::nativeForeground::Profile expected;};
 using P=ymcc::nativeForeground::Profile;
 const Family families[]={
  {"msi","MICRO-STAR INTERNATIONAL CO., LTD.","MS-1T91",P::Msi},
  {"rog","ASUSTEK COMPUTER INC.","ROG Ally X RC73XA",P::Rog},
  {"onex","ONE-NETBOOK TECHNOLOGY CO., LTD.","ONEXPLAYER 3",P::Unsupported},
  {"aya","AYANEO","AYANEO 3",P::Unsupported},
  {"lenovo","LENOVO","83E1",P::Unsupported},
  {"aokzoe","AOKZOE","A1 Pro",P::Unsupported},
  {"pc","ASUSTEK COMPUTER INC.","ROG CROSSHAIR X870E HERO",P::Unsupported}
 };
 for(const auto& family:families)for(const auto* shape:{"live-gpd-history","dead-gpd-history","corrupt-history","locked-gpd-history"}){
  const std::string name=std::string(family.name)+"/"+shape;
  reset(work,name.c_str());clearPending();
  if(std::string(shape)=="corrupt-history"){
   std::ofstream out(recordPath,std::ios::binary);out<<"{invalid-gpd-history";out.close();
  }else seed(true,std::string(shape)!="dead-gpd-history");
  // Unrelated hidden entries must survive even an accidentally copied ledger.
  hidden.push_back(L"HID\\VID_F00D&PID_0001\\FOREIGN_UNRELATED");
  const auto original=bytes(recordPath);const auto priorHidden=hidden;
  HANDLE lock=INVALID_HANDLE_VALUE;
  if(std::string(shape)=="locked-gpd-history"){
   const auto owner=recordPath+L".owner";
   lock=CreateFileW(owner.c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
   check(lock!=INVALID_HANDLE_VALUE,"exact-owned-record-lock-held");
  }
  profile=ymcc::nativeForeground::machineProfile(family.vendor,family.model);
  check(profile==family.expected,"actual-family-profile-matches-declared-route");
  check(callCold(negative,name.c_str())&&!isPending(negative),"non-gpd-old-history-cannot-block-or-create-gpd-debt");
  check(snapshotCalls==0&&unhideCalls==0&&ancestryCalls==0&&absenceCalls==0&&hidden==priorHidden&&bytes(recordPath)==original,
    "non-gpd-old-history-does-not-read-device-or-change-hidden-or-ledger");
  if(lock!=INVALID_HANDLE_VALUE)check(CloseHandle(lock)!=FALSE,"exact-owned-record-lock-returned");
 }
 reset(work,"gpd/control-live-owner");clearPending();seed(true,true);
 const auto liveBefore=bytes(recordPath);
 check(!callCold(false,"gpd/control-live-owner")&&isPending(false),"gpd-live-owned-history-still-blocks-unsafe-unhide");
 noWrites(liveBefore,"gpd-live-owned-history-and-hidden-responsibility-retained");
 reset(work,"gpd/control-dead-owner");clearPending();seed(true);
 check(callCold(false,"gpd/control-dead-owner")&&!isPending(false),"gpd-dead-owner-exact-return-still-completes");
 check(hidden.empty()&&!disk().record->nativeVisibility&&unhideCalls==2,"gpd-positive-uses-actual-store-and-readback");
 std::cout<<"RESULT familyScopeCases="<<cases<<" checks="<<checks<<" failed=0\n";
 return 0;
}


#ifdef YMCC_NATIVE_VISIBILITY_EMPTY_TAIL_TEST
static const std::vector<std::string> emptyTailCases={
 "empty-tail-off-no-location","empty-tail-steamdeck-changed-location",
 "empty-tail-live-parent","empty-tail-unknown-parent","empty-tail-writers-busy",
 "empty-tail-owner-lock-held","empty-tail-machine-mismatch",
 "empty-tail-probe-power-change","empty-tail-probe-intent-change",
 "issued-tail-changed-location","issued-tail-same-location","family-msi-excluded"};
static bool selectEmptyTail(const std::string& selection,std::vector<std::string>& selected,int& version){
 version=0;
 if(selection=="empty-tail"){selected=emptyTailCases;return true;}
 if(selection=="baseline-empty-tail"){version=1;selected={emptyTailCases.front()};return true;}
 if(selection=="mutation-current-empty-tail"){version=2;selected={"empty-tail-probe-power-change"};return true;}
 const std::string prefix="empty-tail:";
 if(selection.rfind(prefix,0)!=0)return false;
 const auto name=selection.substr(prefix.size());
 if(std::find(emptyTailCases.begin(),emptyTailCases.end(),name)==emptyTailCases.end())return false;
 selected={name};return true;
}
static bool emptyTailCall(int version,const char* reason){
 return version==1?beforeEmptyTailColdReturn(reason,false,false,0):version==2?currentRemovedEmptyTailColdReturn(reason,false,false,0):inputHostNativeVisibilityColdReturnLocked(reason,false,false);
}
static nw::Visibility seedEmptyTail(bool alive){
 auto v=seed(false,alive);
 {auto s=nw::Session::open(recordPath,inputHostTargetReturnMachineBinding());
  if(!s.ready())throw std::runtime_error("empty-tail-seed-session");
  for(const auto& path:v.paths)if(!s.settleVisibilityPath(s.record()->revision,v.transactionId,path.instanceId))throw std::runtime_error("empty-tail-seed-settle");}
 v.paths.clear();return v;
}
static int runEmptyTail(const fspath::path& work,const std::vector<std::string>& selected,int version){
 using namespace ymcc::targetReturn::process;
 const std::wstring foreign=L"HID\\VID_9999&PID_9999\\FOREIGN";
 for(const auto& name:selected){
  reset(work,name.c_str());clearPending();
  ymcc::inputHost::beforeEmptyTailReturn::pending=false;
  ymcc::inputHost::currentRemovedEmptyTailReturn::pending=false;
  coldProbeUnknown=false;coldProbeCalls=0;coldProbeAction={};
  if(name=="family-msi-excluded"){
   emptySchema2();const auto original=bytes(recordPath);profile=ymcc::nativeForeground::machineProfile("MICRO-STAR","MS-1T91");
   check(emptyTailCall(version,name.c_str())&&!isPending(false),"other-family-has-no-gpd-cold-debt");
   check(snapshotCalls==0&&unhideCalls==0&&ancestryCalls==0&&absenceCalls==0&&bytes(recordPath)==original,"other-family-keeps-original-visibility-authority");continue;
  }
  const bool issued=name.rfind("issued-tail-",0)==0;
  if(issued)seed(true);else seedEmptyTail(name=="empty-tail-live-parent");
  if(issued)hidden.push_back(foreign);else hidden={foreign};
  if(name=="empty-tail-steamdeck-changed-location")configuredPersona="steamdeck";
  if(name=="empty-tail-off-no-location")locations.clear();
  if(name=="empty-tail-steamdeck-changed-location"||name=="issued-tail-changed-location")locations={"PCIROOT(0)#USBROOT(0)#USB(9)"};
  if(name=="empty-tail-unknown-parent")coldProbeUnknown=true;
  if(name=="empty-tail-writers-busy")writersQuiet=false;
  if(name=="empty-tail-probe-power-change")coldProbeAction=[](){++powerGeneration;};
  if(name=="empty-tail-probe-intent-change")coldProbeAction=[](){g_inputHostVirtualIntentRevision.fetch_add(1);};
  if(name=="empty-tail-machine-mismatch"){
   auto r=*disk().record;r.machineBinding="windows-machine-guid:other-private-machine";
   if(!nw::store(recordPath,r).committed())throw std::runtime_error("machine-mismatch-seed");
  }
  const auto original=bytes(recordPath);const auto originalHidden=hidden;
  const bool success=name=="empty-tail-off-no-location"||name=="empty-tail-steamdeck-changed-location"||name=="issued-tail-same-location";
  bool returned=false;
  if(name=="empty-tail-owner-lock-held"){
   auto held=nw::Session::open(recordPath,inputHostTargetReturnMachineBinding());check(held.ready(),"real-owner-session-held");
   returned=emptyTailCall(version,name.c_str());
  }else returned=emptyTailCall(version,name.c_str());
  check(returned==success,success?"current-empty-or-issued-tail-must-complete":"unsafe-empty-or-issued-tail-must-refuse");
  if(success){
   const auto result=disk();check(result.state==nw::LoadState::Valid&&result.record&&!result.record->nativeVisibility,"real-store-metadata-cleared");
   check(hidden==std::vector<std::wstring>{foreign},"foreign-hidden-entry-preserved");
   if(!issued)check(snapshotCalls==0&&unhideCalls==0&&ancestryCalls==0&&absenceCalls==0,"empty-tail-zero-snapshot-unhide-ancestry-absence");
   else check(snapshotCalls==4&&unhideCalls==2&&ancestryCalls==4&&absenceCalls==1,"issued-same-location-original-return-path");
  }else{
   check(bytes(recordPath)==original,"rejected-tail-disk-bytes-unchanged");
   check(hidden==originalHidden,"rejected-tail-hidden-entries-unchanged");
   check(snapshotCalls==0&&unhideCalls==0&&ancestryCalls==0&&absenceCalls==0,"rejected-tail-zero-device-effects");
  }
  if(name=="empty-tail-unknown-parent"||name=="empty-tail-probe-power-change"||name=="empty-tail-probe-intent-change")check(coldProbeCalls==1,"actual-owner-probe-wrapper-reached-once");
 }
 std::cout<<"RESULT selectedCases="<<cases<<" checks="<<checks<<" failed=0\n";return 0;
}
#endif

// 2026-12-25 155552: a real RC72LA native hide followed by end-session,
// then the same MI05 appeared unowned. No log file grants recovery rights.
static int allyXScope(const fspath::path& work,bool xbox){
 namespace cold=ymcc::inputHost::nativeVisibilityReturn;
 const std::string game="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\8&FIXTURE&0&0000";
 const std::wstring other=L"HID\\VID_F00D&PID_0001\\OTHER";
 const auto make=[&](const std::string& shape){
  reset(work,shape.c_str());clearPending();classicAllyX=!xbox;xboxAllyX=xbox;
  profile=ymcc::nativeForeground::machineProfile("ASUSTEK COMPUTER INC.",xbox?"RC73XA":"RC72LA");
  rootId="USB\\VID_0B05&PID_1B4C\\6&FIXTURE&0&2";
  nw::Visibility v;v.profile=xbox?"rog-rc73xa-mi05":"rog-rc72la-mi05";
  v.transactionId=xbox?"nv-rc73xa-offline-1":"nv-rc72la-offline-1";
  v.parent={GetCurrentProcessId(),"1"};v.physicalRoot=rootId;v.locationPaths=locations;v.beforeCloaking=true;
  v.paths={{game,nw::VisibilityPathPhase::Reserved}};
  if(shape=="live")v.parent=*ymcc::targetReturn::process::capture(GetCurrentProcess());
  return v;
 };
 for(const std::string shape:{"wrong-root","root-key","other-key","second-key","legacy","refresh","gpd-key"}){
  auto v=make(shape);
  if(shape=="wrong-root")v.physicalRoot="USB\\VID_045E&PID_028E\\OTHER";
  if(shape=="root-key")v.paths[0].instanceId=rootId;
  if(shape=="other-key")v.paths[0].instanceId="HID\\VID_0B05&PID_1B4C&MI_04&IG_00\\BAD";
  if(shape=="second-key")v.paths.push_back({game+"2",nw::VisibilityPathPhase::Reserved});
  if(shape=="legacy")v.transactionId="legacy-1";
  if(shape=="refresh")v.startupRootObservedHidden=true;
  if(shape=="gpd-key")v.profile="gpd";
  nw::Record r;r.machineBinding=inputHostTargetReturnMachineBinding();r.schemaVersion=nw::kVisibilitySchemaVersion;
  r.nativeVisibility=v;check(!nw::validRecord(r),"ally-only-exact-single-game-grammar");
 }
 for(const std::string shape:{"prehidden","reserved","issued","already-clear","live","writer-busy","fail-unhide",
       "fail-readback","intent-changed","power-changed","wrong-board","gpd-board","sd-start","mismatch","wrong-history","record-locked","session-locked","boot-hold"}){
  auto v=make(shape);hidden={other,U2W(rootId),U2W(game)};
  if(shape=="already-clear")hidden.pop_back();
  if(shape=="wrong-history"){
   rootId="USB\\VID_045E&PID_028E\\7&ABC&0&1";seed(true);rootId=v.physicalRoot;
  }
  else if(shape!="prehidden"){
   auto s=nw::Session::open(recordPath,inputHostTargetReturnMachineBinding());
   check(s.ready() && s.reserveVisibility(s.record()->revision,v),"ally-real-reservation");
   if(shape!="reserved")check(s.markVisibilityMayHaveIssued(s.record()->revision,v.transactionId,game),"ally-real-issued");
  }
  if(shape=="writer-busy")writersQuiet=false;
  if(shape=="intent-changed")onSnapshot=[](int){++g_inputHostVirtualIntentRevision;};
  if(shape=="power-changed")onSnapshot=[](int){++powerGeneration;};
  if(shape=="fail-unhide")failUnhideAt=1;
  if(shape=="fail-readback")failSnapshotAt=2;
  if(shape=="wrong-board"){classicAllyX=xbox;xboxAllyX=!xbox;}
  if(shape=="gpd-board")profile=ymcc::nativeForeground::Profile::Gpd;
  const auto prior=hidden;const auto before=bytes(recordPath);
  const auto run=[&]{
   if(shape=="sd-start" || shape=="mismatch"){
    configuredPersona="steamdeck";ancestry=shape!="mismatch";return callCold(false,"start-before-writer-fence");
   }
   if(shape=="wrong-board" || shape=="gpd-board")return callCold(false,"foreign-profile");
   const cold::Context boot{powerGeneration,g_inputHostVirtualIntentRevision.load(),requestId,"disabled",0};
   g_inputReady=false;
   return cold::returnColdLocked("boot-config-before-warmup",false,false,0,&boot);
  };
  if(shape=="record-locked"){
   // An unreadable hint is not absence. No driver writes and no invented debt.
   const HANDLE held=CreateFileW(recordPath.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
   check(held!=INVALID_HANDLE_VALUE,"ally-contention-fixture-open");
   const bool first=run();CloseHandle(held);
   check(!first && !cold::pending && !snapshotCalls && !unhideCalls && before==bytes(recordPath),
      "ally-unreadable-record-keeps-boot-retry-without-manufacturing-debt");
  }
  if(shape=="session-locked"){
   auto held=nw::Session::open(recordPath,inputHostTargetReturnMachineBinding());
   check(held.ready(),"ally-owner-fixture-open");
   check(!run() && cold::pending && !unhideCalls && !snapshotCalls && before==bytes(recordPath),
      "ally-valid-duty-remains-pending-during-owner-contention");
  }
  if(shape=="boot-hold"){
   g_msiNativeForegroundPowerHold=true;
   check(!run() && cold::pending && !unhideCalls && !snapshotCalls && before==bytes(recordPath),
      "ally-valid-duty-survives-power-hold");
   g_msiNativeForegroundPowerHold=false;
  }
  const bool ok=run();
  if(shape=="record-locked" || shape=="session-locked" || shape=="boot-hold"){
   check(ok && !cold::pending && !disk().record->nativeVisibility && unhideCalls==1 &&
       hidden==std::vector<std::wstring>{other,U2W(rootId)} && snapshotCalls==2 && !ancestryCalls && !absenceCalls,
       "ally-contention-release-one-owned-return");
   check(run() && !cold::pending && unhideCalls==1 && snapshotCalls==2,"ally-settled-retry-inert");
  }else if(shape=="issued" || shape=="sd-start" || shape=="already-clear" || shape=="reserved"){
   check(ok && !cold::pending && disk().record && !disk().record->nativeVisibility,"ally-only-retire-confirmed-return");
   check(unhideCalls==int(shape=="issued"||shape=="sd-start") &&
       hidden==(shape=="reserved"?prior:std::vector<std::wstring>{other,U2W(rootId)}),"ally-only-remove-owned-leaf");
   if(shape=="issued")check(snapshotCalls==2 && !ancestryCalls && !absenceCalls,"ally-boot-uses-record-before-enumeration");
   if(shape=="reserved")check(!snapshotCalls,"ally-no-issued-mark-no-driver-access");
   if(shape=="sd-start")check(ancestryCalls && absenceCalls,"ally-normal-start-requires-path-and-target-checks");
  }else if(shape=="prehidden" || shape=="wrong-board" || shape=="gpd-board" || shape=="wrong-history"){
   check(ok && !cold::pending && hidden==prior && !snapshotCalls,"ally-no-adoption-no-new-gate");
   noWrites(before,"ally-no-foreign-return");
  }else{
   check(!ok && cold::pending && bytes(recordPath)==before,"ally-unverified-preserves-disk-duty");
   if(shape=="fail-unhide" || shape=="fail-readback"){
    check(unhideCalls==1,"ally-first-attempt-only");
    check(run() && unhideCalls==(shape=="fail-readback"?1:2) && !disk().record->nativeVisibility,
       "ally-retry-readback-without-repeating-an-already-clear-write");
   }else check(!unhideCalls && hidden==prior,"ally-no-effect-when-retired-or-uncertain");
  }
  check(!startupRefreshOffers,"ally-no-composite-reset");
 }
 // 232805: staged under the existing cold fixture, with real local
 // Sessions and records. Only hardware and app-global leaves are simulated.
 namespace legacy=ymcc::rogLegacyVisibility;
 namespace target=ymcc::targetReturn;
 const auto initialChecks=checks,initialCases=cases;
 for(const std::string shape:{"end-session","abnormal","no-cli","old-returned","wrong-birth","no-issued","foreign-ledger",
       "revision-changed","unrelated-leaf","already-modern","no-end","live-owner","dirty-tail","wrong-port","inverse",
       "unknown-ancestry","foreign-root-hide","target-present","held-writer","late-leaf","retry-unhide","lost-ack","sleep-gap","visible-again","retry-budget"}){
  auto v=make(shape);legacy::startup={};legacyExternalPort=legacyInverse=false;
  hidden={other,U2W(game)};
  auto& owner=legacy::hosted::state;owner.session.reset();
  owner.path=(fspath::path(logDirectory)/"target.json").wstring();
  target::Record record;record.machineBinding=inputHostTargetReturnMachineBinding();record.revision=414;
  if(!target::store(owner.path,record).committed())throw std::runtime_error("target store");
  owner.session.reset(new target::Session(target::Session::open(owner.path,record.machineBinding)));
  ymcc::hidhideCliWriter::Record cli;cli.machineBinding=shape=="foreign-ledger"?"windows-machine-guid:other":record.machineBinding;
  if(!ymcc::hidhideCliWriter::store(hidHideCliWriterRecordPath(),cli).committed())throw std::runtime_error("CLI store");
  if(shape=="live-owner")v.parent=*target::process::capture(GetCurrentProcess());
  json base={{"pid",v.parent.pid},{"writerProcessCreation100ns",v.parent.creationTime},{"powerGeneration",11}};
  const auto row=[&](const char* event,json fields){
   auto value=base;value["event"]=event;value.update(fields);return value;
  };
  json clear={{"schema",1},{"snapshotRead",true},{"selectedPathsComplete",true},{"selectedHiddenCount",0},
   {"ownedStillHiddenCount",0},{"unownedSelectedHiddenCount",0},{"selectedConfiguration","no-filter-for-selected-paths"}};
  auto owned=clear;owned["selectedConfiguration"]="hidden-from-unlisted-readers";owned["selectedHiddenCount"]=1;owned["ownedStillHiddenCount"]=1;
  auto before=row("native-foreground-isolation",{{"family","rog"},{"edge",75},{"sourceRoot",rootId},{"desktopMouse",true},
   {"locationPaths",locations},{"desktopMouseBackend","ymcc"},{"phase","before-hide"},{"configurationReturned",false},
   {"beforeConfigurationEvidence",clear},{"ownedPaths",json::array()},{"xusbGameTargets",json::array({game})}});
  auto accepted=before;accepted["phase"]="config-cycle-accepted";accepted["cycleAccepted"]=true;accepted["cycleForRestore"]=false;
  accepted["helperExitCode"]=0;accepted["ownedPaths"]=json::array({game});accepted["helperGameTarget"]=game;
  accepted["hiddenConfigurationEvidence"]=owned;
  if(shape=="wrong-birth")accepted["writerProcessCreation100ns"]="2";
  if(shape=="unrelated-leaf")accepted["ownedPaths"]=json::array({"HID\\FOREIGN"});
  if(shape=="no-issued")accepted["hiddenConfigurationEvidence"]=clear;
  std::ofstream prev(fspath::path(logDirectory)/"native-lifecycle.log.1",std::ios::binary);
  prev<<row("machine-identity",{{"resolved",true},{"product",xbox?"RC73XA":"RC72LA"},
   {"deviceClass",xbox?"HandheldCompanion.Devices.XboxROGAllyX":"HandheldCompanion.Devices.ROGAllyX"}}).dump()<<"\n";
  prev<<row("input-host-target-return-record",{{"phase","loaded"},{"recordPath",W2U(owner.path)},{"historyBindingMatched",true},
   {"reason","historical-duties-loaded"},{"ready",true},{"revision",shape=="revision-changed"?412:414},{"origins",0}}).dump()<<"\n";
  prev<<before.dump()<<"\n";
  if(shape!="no-cli")prev<<row("hidhide-cli-writer",{{"phase","settled"},{"writerNormalCommandV1","dev-hide"},
   {"reason","exact-owned-CLI-root-and-subtree-exited"},{"attemptId","fixture"},{"childPid",25},{"childBirth","16"},
   {"recordPath",W2U(hidHideCliWriterRecordPath())}}).dump()<<"\n";
  prev.close();
  std::ofstream latest(fspath::path(logDirectory)/"native-lifecycle.log",std::ios::binary);
  latest<<accepted.dump()<<"\n";
  if(shape=="old-returned"){accepted["configurationReturned"]=true;latest<<accepted.dump()<<"\n";}
  if(shape!="no-end")latest<<row("input-host-exit-fence",{{"phase","raised"},{"trigger","end-session"}}).dump()<<"\n";
  if(shape!="abnormal")latest<<row("session-clean-exit",{{"deviceReturnProven",false}}).dump()<<"\n";
  if(shape=="dirty-tail")latest<<"{";
  latest.close();
  if(shape=="already-modern")emptySchema2();
  if(shape=="wrong-port")legacyExternalPort=true;
  if(shape=="inverse")legacyInverse=true;
  if(shape=="unknown-ancestry" || shape=="late-leaf")ancestry=false;
  if(shape=="foreign-root-hide")hidden.push_back(U2W(rootId));
  if(shape=="target-present")absence=false;
  if(shape=="held-writer" || shape=="retry-budget")writersQuiet=false;
  if(shape=="visible-again")std::erase(hidden,U2W(game));
  if(shape=="sleep-gap")onSnapshot=[](int){++powerGeneration;};
  const auto initial=hidden;
  const cold::Context boot{1,1,1,"disabled",0};g_inputReady=false;
  auto result=legacy::adoptLocked(boot,true);
  if(shape=="visible-again"){
   hidden.push_back(U2W(game));
   check(legacy::adoptLocked(boot,true)==legacy::Adoption::None && snapshotCalls==1,"232805 visible observation retires claim even after re-hide");
   std::erase(hidden,U2W(game));
  }
  if(shape=="retry-budget"){
   for(int i=0;i<100;++i)(void)legacy::adoptLocked(boot,true);
   writersQuiet=true;
   check(legacy::startup.tries==4 && legacy::adoptLocked(boot,true)==legacy::Adoption::None && !snapshotCalls,
      "232805 no unbounded cold retry or steady reader");
  }
  if(shape=="late-leaf"){
   check(result==legacy::Adoption::Retry && !cold::pending && !unhideCalls,"late-leaf-not-a-blocker");
   ancestry=true;g_inputReady=true;legacy::beforeCurrentReturnLocked();
   if(cold::pending)result=legacy::Adoption::Adopted;
  }
  if(shape=="end-session" || shape=="abnormal" || shape=="late-leaf" || shape=="retry-unhide" || shape=="lost-ack"){
   check(result==legacy::Adoption::Adopted && cold::pending && !unhideCalls && disk().record &&
     disk().record->nativeVisibility && nw::legacyAllyVisibility(*disk().record->nativeVisibility),"232805 durable before legacy unhide");
   const auto run=[&]{return cold::returnColdLocked("boot-config-before-warmup",false,false,0,&boot);};
   if(shape=="retry-unhide" || shape=="lost-ack"){
    if(shape=="retry-unhide")failUnhideAt=1;
    else onUnhide=[](int){failSnapshotAt=snapshotCalls+1;};
    check(!run() && cold::pending && disk().record->nativeVisibility && unhideCalls==1,"232805 uncertain readback preserves duty");
    legacy::startup={};clearPending();onUnhide={};
    if(shape=="retry-unhide"){
     legacyExternalPort=true;
     check(!run() && unhideCalls==1 && disk().record->nativeVisibility,"232805 migrated duty never bypasses current port");
     legacyExternalPort=false;
    }
   }
   check(run() && !cold::pending && !disk().record->nativeVisibility && !startupRefreshOffers &&
     unhideCalls==(shape=="retry-unhide"?2:1) && hidden==std::vector<std::wstring>{other},"232805 one exact game return without USB reset");
   legacy::startup={};hidden.push_back(U2W(game));
   check(legacy::adoptLocked(boot,true)==legacy::Adoption::None && hidden==initial && !cold::pending,"232805 cannot replay history after unrelated re-hide");
  }else check(result!=legacy::Adoption::Adopted && !cold::pending && !unhideCalls && hidden==initial &&
    (!disk().record || !disk().record->nativeVisibility),"232805 ambiguous history or live evidence never authorizes a write");
  owner.session.reset();
 }
 std::cout<<"RESULT allyXCases="<<initialCases<<" checks="<<initialChecks<<" failed=0\n";
 std::cout<<"RESULT legacyAllyCases="<<cases-initialCases<<" checks="<<checks-initialChecks<<" failed=0\n";return 0;
}

int main(int argc,char** argv){try{
 if(argc!=3)return 20;
 if(std::string(argv[1])=="candidate-ally-x" || std::string(argv[1])=="candidate-xbox-ally-x"){
  const fspath::path work=argv[2];if(!work.is_absolute()||work.wstring().size()>120||fspath::exists(work))return 21;
  return allyXScope(work,std::string(argv[1])=="candidate-xbox-ally-x");
 }
 if(std::string(argv[1])=="candidate-family-scope"||std::string(argv[1])=="baseline-family-scope"){
  const fspath::path work=argv[2];if(!work.is_absolute())return 21;
  return familyScope(work,std::string(argv[1])=="baseline-family-scope");
 }
#ifdef YMCC_NATIVE_VISIBILITY_EMPTY_TAIL_TEST
 if(std::string(argv[1])!="candidate-selected"&&std::string(argv[1])!="baseline-hostlive"){
  std::vector<std::string> selected;int version=0;
  if(!selectEmptyTail(argv[1],selected,version))return 20;
  const fspath::path selectedWork=argv[2];if(!selectedWork.is_absolute()||selectedWork.wstring().size()>120)return 21;
  return runEmptyTail(selectedWork,selected,version);
 }
#endif
 const bool baseline=std::string(argv[1])=="baseline-hostlive";
 if(!baseline&&std::string(argv[1])!="candidate-selected")return 20;
 const fspath::path work=argv[2];if(!work.is_absolute()||work.wstring().size()>120)return 21;
 reset(work,"empty-schema2-host-live");clearPending();emptySchema2();const auto before=bytes(recordPath);
 configuredPersona="steamdeck";g_inputHostProcess=reinterpret_cast<HANDLE>(uintptr_t(1));
 check(!callCold(baseline,"empty-schema2-host-live"),"host-live-current-rejected");
 // The same assertion must fail when the historical pending assignment is restored.
 check(!isPending(baseline),"empty-schema2-host-live-must-not-create-pending");
 check(unhideCalls==0&&snapshotCalls==0&&bytes(recordPath)==before,"host-live-no-device-snapshot-or-ledger-write");
 if(baseline)return 24; // Reaching this line means the historical counterexample failed to detect regression.

 reset(work,"durable-parent-alive");clearPending();seed(true,true);const auto aliveBefore=bytes(recordPath);
 check(!callCold(false,"durable-parent-alive")&&isPending(false),"actual-durable-parent-alive-establishes-pending");
 check(unhideCalls==0&&bytes(recordPath)==aliveBefore,"parent-alive-retains-real-disk-debt");

 reset(work,"durable-unhide-fail");clearPending();seed(true);failUnhideAt=1;
 check(!callCold(false,"durable-unhide-fail")&&isPending(false),"actual-durable-unhide-fail-establishes-pending");
 check(disk().record->nativeVisibility->paths.size()==2&&unhideCalls==1,"failed-return-retains-full-durable-path-set");

 reset(work,"durable-returned");clearPending();seed(true);ymcc::inputHost::nativeVisibilityReturn::pending=true;
 onUnhide=[](int){check(inputHostNativeVisibilityHistoryPending(),"pending-retained-during-unhide-until-readback-and-persist");};
 check(callCold(false,"durable-returned")&&!isPending(false),"actual-readback-and-persisted-return-clears-pending");
 check(hidden.empty()&&!disk().record->nativeVisibility,"real-disk-complete-and-configuration-returned");
 reset(work,"boot-owned-root");clearPending();seed(true);
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==1,
     "boot-root-actually-hidden-and-read-back-offers-once");
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==1,
     "duplicate-boot-work-does-not-reoffer-cleared-owner");
 reset(work,"boot-root-already-unhidden");clearPending();seed(true);
 hidden.erase(std::remove(hidden.begin(),hidden.end(),U2W(rootId)),hidden.end());
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==0,
     "leaf-only-config-return-does-not-offer-root-refresh");
 reset(work,"boot-unhide-not-proven");clearPending();seed(true);failUnhideAt=1;
 check(!inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==0,
     "failed-root-readback-does-not-offer-refresh");
 reset(work,"boot-virtual-on");clearPending();seed(true);configuredPersona="steamdeck";
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==0,
     "boot-virtual-on-returns-config-without-native-refresh");
 reset(work,"manual-off");clearPending();seed(true);
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",false,false)&&startupRefreshOffers==0,
     "same-log-label-without-boot-permission-does-not-refresh");
 reset(work,"boot-record-before-enumeration");clearPending();seed(true);
 g_inputReady=false;locations.clear();ancestry=absence=false;
 const auto thirdParty=U2W("HID\\VID_1234&PID_5678\\7&OTHER");hidden.push_back(thirdParty);
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==1,
     "exact-owned-config-return-does-not-wait-for-device-enumeration-or-input-ready");
 check(hidden==std::vector<std::wstring>{thirdParty}&&ancestryCalls==0&&absenceCalls==0,
     "only-journaled-config-keys-returned-and-third-party-key-preserved");
 reset(work,"boot-interrupted-after-root");clearPending();seed(true);failUnhideAt=2;
 onUnhide=[](int n){if(n==1)check(disk().record->nativeVisibility->startupRootObservedHidden,"evidence-on-disk-before-root-unhide");};
 check(!inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==0,
     "later-leaf-failure-does-not-claim-refresh-or-clear-history");
 const auto mid=disk().record->nativeVisibility;
 check(mid&&mid->startupRootObservedHidden&&mid->paths.size()==1&&hidden.size()==1&&hidden.front()!=U2W(rootId),
     "root-already-unhidden-but-refresh-evidence-survives-on-disk");
 ymcc::inputHost::nativeVisibilityReturn::startupContext.reset();clearPending();failUnhideAt=0;
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==1&&unhideCalls==3,
     "fresh-startup-reopens-durable-root-evidence-and-does-not-unhide-root-twice");
 reset(work,"boot-empty-marked-tail");clearPending();const auto emptyDuty=seed(true);
 {auto s=nw::Session::open(recordPath,inputHostTargetReturnMachineBinding());
  if(!s.markStartupRootObservedHidden(s.record()->revision,emptyDuty.transactionId))throw std::runtime_error("seed-startup-observation");
  for(const auto& p:emptyDuty.paths)if(!s.settleVisibilityPath(s.record()->revision,emptyDuty.transactionId,p.instanceId))throw std::runtime_error("seed-settle");}
 hidden.clear();
 g_externalPriorityVirtualSuspended=true;
 const auto verifyLoan=[](){return ymcc::inputHost::nativeVisibilityReturn::returnColdLocked(
     "native-mouse-loan-history",false,false,0,nullptr,true);};
 const auto markedBytes=bytes(recordPath);
 check(verifyLoan() && !isPending(false),"external-mouse-allows-refresh-only-after-startup-retires");
 g_shortcutRecordingActive=true;
 check(!verifyLoan(),"external-mouse-refresh-only-still-requires-current-scope");
 g_shortcutRecordingActive=false;
 check(!callCold(false,"ordinary") && !snapshotCalls && !unhideCalls && !startupRefreshOffers &&
     bytes(recordPath)==markedBytes,"external-mouse-verification-preserves-tail-and-exclusive-owner");
 g_externalPriorityVirtualSuspended=false;
 // Target return can finish after priority took over. Its one resume call
 // then cannot run configuration work, leaving only a scheduling hint.
 namespace history=ymcc::inputHost::nativeVisibilityReturn;
 targetSettled=false;
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false) &&
     history::startupRefreshDeferred && !isPending(false),"startup-refresh-waits-for-target");
 g_externalPriorityVirtualSuspended=true;
 check(!verifyLoan(),"deferred-refresh-cannot-bypass-outstanding-target");
 targetSettled=true;
 check(!inputHostNativeVisibilityColdReturnLocked("startup-target-return-settled",false,true,requestId) &&
     history::startupRefreshDeferred,"priority-interrupts-startup-resume");
 check(verifyLoan() && !snapshotCalls && !unhideCalls && !startupRefreshOffers &&
     bytes(recordPath)==markedBytes,"settled-target-deferred-refresh-does-not-strand-loan");
 g_externalPriorityVirtualSuspended=false;
 check(inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==1&&unhideCalls==0,
     "restart-between-config-return-and-refresh-recovers-empty-marked-tail");
 reset(work,"boot-continuation-same-intent");clearPending();seed(true);failUnhideAt=2;
 g_externalPriorityVirtualSuspended=true;
 const auto outstanding=bytes(recordPath);
 check(!verifyLoan() && isPending(false) && !snapshotCalls && !unhideCalls && !startupRefreshOffers &&
     bytes(recordPath)==outstanding,"external-mouse-still-rejects-outstanding-paths");
 g_externalPriorityVirtualSuspended=false;
 check(!inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false)&&startupRefreshOffers==0,
     "original-startup-retains-refresh-evidence-across-first-pass-failure");
 check(inputHostNativeVisibilityColdReturnLocked("original-cold-return-continuation",false,true)&&startupRefreshOffers==1,
     "existing-cold-continuation-can-hand-off-the-same-startup-evidence");
 reset(work,"boot-continuation-new-intent");clearPending();seed(true);failUnhideAt=2;
 check(!inputHostNativeVisibilityColdReturnLocked("startup-owned-return",true,false),"initial-startup-deferred-before-intent-change");
 ++g_inputHostVirtualIntentRevision;
 check(inputHostNativeVisibilityColdReturnLocked("original-cold-return-continuation",false,true)&&startupRefreshOffers==0,
     "new-intent-does-not-inherit-startup-refresh-permission");
 struct Family {const char* name;const char* vendor;const char* model;};
 for(const auto& family:std::vector<Family>{{"family-msi-excluded","MICRO-STAR","MS-1T91"},
     {"family-rog-excluded","ASUSTEK","RC73XA"},{"family-onex-excluded","ONE-NETBOOK","ONEXPLAYER 3"},
     {"family-aya-excluded","AYANEO","AYANEO 2"}}){
  reset(work,family.name);clearPending();emptySchema2();const auto original=bytes(recordPath);
  profile=ymcc::nativeForeground::machineProfile(family.vendor,family.model);
  check(callCold(false,family.name)&&!isPending(false),"other-family-has-no-gpd-cold-debt");
  check(snapshotCalls==0&&unhideCalls==0&&ancestryCalls==0&&absenceCalls==0&&bytes(recordPath)==original,
      "other-family-keeps-original-visibility-authority");
 }
 std::cout<<"RESULT selectedCases="<<cases<<" checks="<<checks<<" failed=0\n";return 0;
}catch(const std::exception& e){std::cerr<<"EXCEPTION "<<e.what()<<"\n";return 23;}}
