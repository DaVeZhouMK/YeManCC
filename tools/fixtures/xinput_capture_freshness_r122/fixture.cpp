// Offline only. @@ markers receive byte-exact production slices, never rewritten.
// XInput returns, time, lifecycle facts and external I/O are controlled stand-ins.
#include "json.hpp"
#include "sleep_power_observation.h"
#include "input_host_shared_power_pure.h"
#include "gamepad_backend_cost.h"
#include "xinput_identity_refresh_policy.h"
#include "input_frame_submission.h"
#include "touch_haptic_dispatch.h"
#include <array>
#include <atomic>
static std::atomic<unsigned long long> g_msiFeedbackModeGeneration{1};
#include <algorithm>
#include <cmath>
#include <cctype>
#include <cstdint>
#include <cstring>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>
#include <memory>
#include <mutex>
#include <future>
#include <chrono>
#include "sony_dual_surface.h"
#include "win5_menu_shortcut_policy.h"
using json=nlohmann::json;
using DWORD=std::uint32_t; using ULONGLONG=std::uint64_t; using SHORT=std::int16_t;
struct XINPUT_GAMEPAD {std::uint16_t wButtons=0;std::uint8_t bLeftTrigger=0,bRightTrigger=0;SHORT sThumbLX=0,sThumbLY=0,sThumbRX=0,sThumbRY=0;};
struct XINPUT_STATE {DWORD dwPacketNumber=0;XINPUT_GAMEPAD Gamepad{};};
struct YmccXInputStateSecret {DWORD eventCount=0;std::uint16_t wButtons=0;};
constexpr DWORD ERROR_SUCCESS=0,ERROR_DEVICE_NOT_CONNECTED=1167;
constexpr std::uint16_t YMCC_XINPUT_SPECIAL_XBOX=0x0400;
constexpr int XINPUT_GAMEPAD_TRIGGER_THRESHOLD=30;
#define ZeroMemory(p,n) std::memset(p,0,n)
namespace ymcc::msi::virtualReportDiag {struct SourceStamp {};}
// Only the Deck cases inject an alternate input source.
namespace ymcc::neptune_source { static bool fixtureDeck=false; inline bool chassis() noexcept {return fixtureDeck;} }
#include "neptune_gamepad.h"
#include "legion_motion_message_clock.h"
namespace ymcc::commonhid { struct CombinedTriggerFallback {}; }
@@TYPES@@
@@PHYSICAL_READER_SAMPLE@@
@@READ_OWNERS@@
@@CONSTANTS@@
static ULONGLONG fakeTick=10000;
static ULONGLONG GetTickCount64(){return fakeTick;}
static std::atomic<unsigned long long> g_powerGeneration{10},g_msiMainSourceRevision{90};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};

// Controlled public power observation; actual capture/current helpers execute.
struct PowerPort {uint64_t notification=1,revision=1,serial=0;bool readable=true,hardware=true;};
static PowerPort powerPort;
static int readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* value,std::uint32_t bytes) noexcept {
 if(!value||bytes<sizeof(*value)||!powerPort.readable)return 0;
 *value={};value->generation=g_powerGeneration.load();value->phase=static_cast<std::uint32_t>(g_powerLifecycle.load());
 value->observedNotificationSequence=powerPort.notification;value->publicationRevision=powerPort.revision;value->suspendSerial=powerPort.serial;value->flags=ymcc::sleeppower::kKnown|(value->phase==0&&powerPort.hardware?ymcc::sleeppower::kHardwareAllowed:0u);
 return 1;
}

static bool fakeKeepDuringStandby=false;
static bool sgShouldKeepInputDuringStandby(){return fakeKeepDuringStandby;}
static bool tickCostEnabled(){return false;}
struct GpReadScope {~GpReadScope() noexcept {}};
static int t_gpReadSource=0;
constexpr int kGpProbeRealtime=0,kGpProbeDiscovery=1,kGpProbeGuard=2;
static ymcc::input::backendCost::Counters g_gamepadBackendCost;
static std::atomic<unsigned long long> g_gpSlotProbeCanonical[4][3]{},g_gpSlotProbeSecret[4][3]{},g_gpSlotProbeBySlot[4]{},g_gpSlotProbeErrors[4]{};
static std::atomic<unsigned long long> g_gpBoundaryFullScans{0},g_gpDiscoveryPasses[4]{},g_gpDiscoveryDirtyPasses[4]{};
static std::atomic<unsigned long long> g_xinputDiscoveryDirtyTick{0},g_xinputMaxDiscoveryGapMs{0},g_xinputMaxDirtyToProbeMs{0},g_xinputSlotDiscoveryMaxGapMs[4]{};
static ULONGLONG g_xinputSlotDiscoveryLastTick[4]{},g_xinputDiscoveryLastTick=10000;
static std::atomic<unsigned> g_xinputTopologyEpoch{20},g_xinputSlotIdentityEpoch{30},g_xinputSlotFullScanEpochStart{20},g_xinputBoundaryScanEpoch{20};
static std::atomic<bool> g_xinputSlotFullScanOnce{false},g_xinputDiscoveryDirty{false},g_xinputPreTargetBoundaryScanned{false};
static DWORD g_xinputKnownSlotMask=1,g_xinputConnectedMask=0,g_xinputVirtualEndpointMask=0,g_xinputVirtualEndpointProbed=15,g_xinputSlotUnknownMask=0,g_xinputAdmittedMask=0;
static std::atomic<DWORD> g_xinputSlotReprobeMask{0};
static ULONGLONG g_xinputSlotReprobeAt[4]{};
static unsigned g_xinputSlotIdentityResolvedEpoch[4]{};
static unsigned long long g_feedbackSlotGeneration[4]{};
static std::array<XINPUT_GAMEPAD,4> g_xinputPads{};
static std::array<bool,4> g_xinputSpecialButtons{};
static bool g_xinputSpecialButton=false,g_xinputPhysicalSourceLocked=false;
static DWORD g_xinputPhysicalSourceMask=15,g_xinputPrimarySlot=0,g_xinputSemanticSlot=0;
static std::atomic<bool> g_externalPriorityVirtualSuspended{false};
static std::atomic<unsigned> g_externalPrioritySourceTopology{20};
static std::atomic<unsigned long long> g_externalPrioritySourcePower{10},g_externalPrioritySourceDeadline{999999};
static std::atomic<DWORD> g_externalPrioritySourceMask{15};
static std::array<ymcc::input::identityRefresh::Slot,4> g_xinputFeedbackIdentity;
static ymcc::input::identityRefresh::DeferredStop g_xinputDeferredFeedbackStop;
static std::array<std::wstring,4> g_msiOwnedReturnSlotPaths;
static std::atomic<unsigned long long> g_msiOwnedReturnSourceEvent{0};
static bool msiClawKnownBoardAuthority(){return false;}
static std::atomic<bool> g_msiDinputRouteDinputArmed{false};
static bool msiDinputMainSourceEligible(){throw std::logic_error("MSI branch out of scope");}
static bool gamepadSerialScheduleFeedbackStop(unsigned long long,int){throw std::logic_error("Feedback I/O out of scope");}
static void appendNativeLifecycleLog(const char*,const json&){}
static std::string W2U(const std::wstring& s){std::string out;for(wchar_t c:s)out.push_back(static_cast<char>(c));return out;}
static bool fakeOpenAvailable=true,fakePathReadable=true,fakeVirtualPath=false;
static bool ymccOpenXInputAvailable(){return fakeOpenAvailable;}
static std::wstring ymccOpenXInputGetDevicePath(DWORD){return !fakePathReadable?L"":fakeVirtualPath?L"HIDMAESTRO":L"physical";}
struct ApiResult {DWORD rc=ERROR_DEVICE_NOT_CONNECTED,packet=7,secretRc=ERROR_SUCCESS;XINPUT_GAMEPAD pad{};std::uint16_t secret=0;};
static std::array<ApiResult,4> fakeApi;
static std::array<int,4> canonicalCalls{},ordinalCalls{};
static std::function<void(DWORD)> duringCanonical;
static unsigned totalCanonical=0,totalOrdinal=0,totalReads=0;
static DWORD ymccXInputGetState14(DWORD i,XINPUT_STATE* s){++canonicalCalls[i];++totalCanonical;s->dwPacketNumber=fakeApi[i].packet;s->Gamepad=fakeApi[i].pad;if(duringCanonical)duringCanonical(i);return fakeApi[i].rc;}
static DWORD ymccXInputGetStateSecret14(DWORD i,YmccXInputStateSecret* s){++ordinalCalls[i];++totalOrdinal;s->wButtons=fakeApi[i].secret;return fakeApi[i].secretRc;}
static XINPUT_GAMEPAD xinputMergeConnectedPads(DWORD,DWORD&,bool&){throw std::logic_error("Unexpected permissive merge");}
static struct{bool enabled=true,virtualTargetEnabled=true;}g_realStickTest;
static std::atomic<bool> g_inputHostRequestedPersonaMatchesBound{true};
static std::atomic<bool> g_inputReady{true},g_inputHostPowerAdmissionRevoked{false},g_inputHostFaultHoldsStart{false};
static bool g_inputHostProcess=true,g_inputHostPrepared=true,g_inputHostNeutralized=true,g_inputHostTransportFault=false,fakeExitFence=false;
static unsigned long long g_inputHostEpoch=40;
static std::atomic<unsigned long long> g_inputHostVirtualIntentRevision{50};
static std::atomic<unsigned> g_inputHostVirtualIntentWriters{0};
static bool inputHostExitFenceRaised(){return fakeExitFence;}
static InputCaptureGamepadSnapshot g_inputCaptureGamepadSnapshot;
static struct { ymcc::VirtualOutputSourceWindow window; DWORD physicalMask; unsigned identity; DWORD disconnectedMask; bool discoveryPass; } g_inputHostFallbackXinputRead;
// Feedback transport is outside this XInput read fixture; do not bind a writer.
static void inputCaptureStampFeedbackSourceLocked(InputCaptureGamepadSnapshot& sample,ymcc::capabilities::controller::InputBinding){sample.feedbackSource={};}
static std::atomic<bool> g_desktopMouseFeeding{false},g_shortcutRecordingActive{false},g_win5MenuRuleDemand{false};
static std::atomic<std::uint64_t> g_desktopMouseFeedSession{0};
static bool win5MenuDiagnosticEnabled(){return false;}
static bool win5MenuBoard(){return false;}
static auto embeddedGuideRoute(){return ymcc::win5Menu::Route::None;}
static bool gamepadUiInputEligible(){return false;}
static bool g_ymccXInputGetStateSecret14=true;
enum class Win5GuideProbe{CanonicalFailed,OrdinalUnavailable,OrdinalFailed,Down,Up};
struct Win5GuideRead {DWORD canonicalRc=0,canonicalPacket=0,ordinalRc=0,ordinalEventCount=0;Win5GuideProbe status{};};
static std::atomic<bool> g_externalPriorityPolicyEnabled{false};
static bool fixturePersonaDisabled=false;
static std::string inputHostConfiguredPersona(){return fixturePersonaDisabled?"disabled":"elite";}
@@EXTERNAL_PRIORITY@@
static std::uint64_t desktopMouseXboxSampleBinding(DWORD,unsigned,std::uint64_t){return 0;}
static void desktopMouseRetireExcludedXbox(DWORD,ULONGLONG,std::uint64_t){}
static void nativeDesktopMouseObserveXinput(const decltype(g_inputHostFallbackXinputRead)&,DWORD){}
static auto desktopMouseObserveXboxIdentity(DWORD slot,const ymcc::input::identityRefresh::Probe& probe,ULONGLONG,std::uint64_t){
    return g_xinputFeedbackIdentity[slot].observe(probe);
}
@@METHODS@@
namespace ymcc::neptune_source {
@@DECK_COLLECTION@@
@@DECK_TYPES@@
static Sample injected{};
static const Sample& latest=injected;
static bool source=true,ambiguous=false;
static std::string sourcePath="fixture";
static std::mutex gate;
@@DECK_VALID@@
static void publish(){
 injected.power=currentPowerGeneration();injected.topology=g_xinputTopologyEpoch.load();
 injected.identity=g_xinputSlotIdentityEpoch.load();publishedRevision=injected.revision;
 readSharedSystemPower(&injected.publication,sizeof(injected.publication));
}
static MotionEvidence motionEvidence{};
static BatchMotionEvidence batchMotionEvidence{};
using BYTE=std::uint8_t;
static PadCounters padCounts[2];
static std::atomic<unsigned> padReports{0};
@@DECK_BATCH@@
// Project only the serialized publication decision. Handles are inert addresses;
// cache lookup, HID reads, notification and feedback dispatch are not run.
struct Handoff {
 int readerToken{},device{},other{};
 void* source=nullptr;
 std::string sourcePath;
 Sample latest{};
 bool ambiguous=false;
 uint64_t revision=0,detachedAt=0;
 std::atomic<uint64_t> g_hidResolveCacheGeneration{1};
 std::atomic<uint64_t> publishedRevision{0};
 std::atomic<unsigned> observedButtons{0};
 std::mutex gate;
 MotionEvidence motionEvidence{};
 std::atomic<uint64_t> g_lastPowerResumeCommitTick{0};
 std::mutex g_hidResolveCacheMx;
 struct neptuneShortcut {
  static inline unsigned retired=0;
  static void retire(){++retired;}
 };
 void ingress(void* rawDevice,const std::string& path,const BYTE* reports,unsigned count,
              uint64_t resolvedGeneration,DWORD deckMessageTime,
              const sleeppower::SharedPowerV1* readPower=nullptr,uint64_t readIntent=0,
              unsigned readTopology=0,unsigned readIdentity=0){
@@DECK_INGRESS@@
 }
 void deliver(void* rawDevice,const std::string& path,Sample sample,
              const sleeppower::SharedPowerV1* readPower=nullptr){
    std::array<BYTE,65> report{};
    report[1]=1;report[3]=9;
    if(sample.pad.guide)report[10]=0x20;
    if(sample.pad.quickAccess)report[15]=0x04;
    fakeTick=sample.tick;
    ingress(rawDevice,path,report.data(),1,g_hidResolveCacheGeneration,static_cast<DWORD>(sample.tick),
            readPower,g_inputHostVirtualIntentRevision.load(),sample.topology,sample.identity);
 }
};
namespace projected {
@@DECK_READ@@
}
static unsigned readCalls=0;
static Sample read(ULONGLONG now,std::uint64_t power,unsigned topology,unsigned identity){
 ++readCalls;return projected::read(now,power,topology,identity);
}
}
static std::atomic<uint64_t> g_inputHostEpochMirror{40};
static void readXInputSlices(){
    ++totalReads;
    // Exercise XInput and the Deck fallback with controlled HID samples.
    // Keep other runtime ports inactive; consume the exact
    // physical-reader Sample type and original production stamp block below.
    ymcc::physicalreader::Sample physicalReaderSample{};
    const bool usedPhysicalReader=false,rogRawInputSubstitution=false;
    const bool usedCommonHid=false,msiInputSource=false,publishUi=false;
    bool* discoveryObserved=nullptr;
    enum class YmccFamily { Other,ValveSteamDeck };
    const struct {YmccFamily family;} g_machineIdentity{
        ymcc::neptune_source::fixtureDeck?YmccFamily::ValveSteamDeck:YmccFamily::Other};
    const struct { std::uint64_t sequence=0, observedTick=0; bool independentTriggers=false, completeBasic=false; std::uint32_t combinedTriggerRaw=0; bool isolationSharedRead=false;
        unsigned nativeStickMask=0;
        ymcc::sleeppower::SharedPowerV1 rawReportPower{};
        ymcc::commonhid::CombinedTriggerFallback combinedTriggerFallback{};
    } commonHidRead;
@@READ_PREFIX@@
@@ADMISSION@@
@@SELECTION@@
@@DECK_SOURCE@@
    // The production snapshot mutex is unnecessary in this single-thread fixture.
    // Include the actual serialized attempt ID even when no Guide offer is made.
@@ATTEMPT@@
    constexpr bool dualLive=false,rogGuideOwned=false;
    struct { ULONGLONG tick{},revision{}; ymcc::sonydual::Surface surface{}; } dualRead;
@@STAMP@@
}
using namespace ymcc::input::frameSubmission;
static Ticket ticket(bool neutral=false){return {g_inputHostEpoch,currentPowerGeneration(),g_inputHostVirtualIntentRevision.load(),neutral};}
static Verdict verdict(const Ticket& t){return decide(t,inputHostFrameSubmissionSample(&g_inputCaptureGamepadSnapshot),inputHostFrameSubmissionCurrent(true),fakeTick);}
static unsigned checks=0;
static void check(bool ok,const char* message){++checks;if(!ok)throw std::runtime_error(message);}
static bool zero(const XINPUT_GAMEPAD& p){return p.wButtons==0&&p.bLeftTrigger==0&&p.bRightTrigger==0&&p.sThumbLX==0&&p.sThumbLY==0&&p.sThumbRX==0&&p.sThumbRY==0;}
static void reset(){
 ymcc::neptune_source::batchMotionEvidence={};ymcc::neptune_source::motionEvidence={};
 ymcc::neptune_source::source=true;ymcc::neptune_source::ambiguous=false;
 ymcc::neptune_source::sourcePath="fixture";ymcc::neptune_source::publishedRevision=0;
 ymcc::neptune_source::injected={};ymcc::neptune_source::readCalls=0;g_inputHostEpochMirror=40;
 g_externalPriorityPolicyEnabled=false;fixturePersonaDisabled=false;
 ymcc::neptune_source::fixtureDeck=false;g_realStickTest.virtualTargetEnabled=true;
 g_externalPriorityVirtualSuspended=false;g_externalPrioritySourceTopology=20;
 g_externalPrioritySourcePower=10;g_externalPrioritySourceDeadline=999999;g_externalPrioritySourceMask=15;
 g_axisCalibrationXinputKeys.fill({});
 fakeTick=10000;g_powerGeneration=10;g_xinputTopologyEpoch=20;g_xinputSlotIdentityEpoch=30;g_msiMainSourceRevision=90;
 g_powerLifecycle=PowerLifecycle::Ready;fakeKeepDuringStandby=false;g_inputReady=true;g_inputHostPowerAdmissionRevoked=false;g_inputHostFaultHoldsStart=false;
 g_inputHostProcess=true;g_inputHostPrepared=true;g_inputHostNeutralized=true;g_inputHostTransportFault=false;fakeExitFence=false;g_inputHostVirtualIntentWriters=0;
 g_xinputKnownSlotMask=1;g_xinputConnectedMask=0;g_xinputVirtualEndpointMask=0;g_xinputVirtualEndpointProbed=15;g_xinputSlotUnknownMask=0;g_xinputAdmittedMask=0;
 g_xinputSlotFullScanOnce=false;g_xinputDiscoveryDirty=false;g_xinputDiscoveryLastTick=10000;g_xinputSlotReprobeMask=0;
 g_xinputPhysicalSourceLocked=false;g_xinputPhysicalSourceMask=15;g_xinputPrimarySlot=0;g_xinputSemanticSlot=0;
 g_xinputPads.fill({});g_xinputSpecialButtons.fill(false);g_xinputSpecialButton=false;g_xinputFeedbackIdentity={};
 std::fill_n(g_xinputSlotReprobeAt,4,0);std::fill_n(g_xinputSlotIdentityResolvedEpoch,4,30);std::fill_n(g_feedbackSlotGeneration,4,0);
 fakeOpenAvailable=true;fakePathReadable=true;fakeVirtualPath=false;fakeApi={};fakeApi[0].rc=ERROR_SUCCESS;fakeApi[0].pad={0x1000,120,130,16000,-17000,18000,-19000};
 canonicalCalls.fill(0);ordinalCalls.fill(0);duringCanonical={};g_inputCaptureGamepadSnapshot={};
}
struct DeckTargetGate {
 struct Power {bool live=true;bool current()const{return live;}} lease;
 Power* requestPower=&lease;
 struct Protection {
  uint64_t requestId=8,remainingMs=75;bool locked=true;std::string persona="elite";
  const Protection& view(uint64_t)const{return *this;}
 } g_virtualStartProtection;
 struct Options {bool virtualTargetEnabled=true;} g_realStickTest;
 uint64_t start=100,clock=110,ticket=8,intent=3,epoch=5,power=9,g_inputHostEpoch=5,livePower=9;
 uint64_t g_inputHostSwitchRecoveryStartDeadline=0;
 std::atomic<unsigned> g_inputHostVirtualIntentWriters{0},g_inputHostVirtualIntentRevision{3};
 std::atomic<bool> g_externalPriorityVirtualSuspended{false};
 bool g_inputHostHello=true,g_inputHostPrepared=false,g_inputHostPrepareMayHaveReachedHost=false;
 bool g_inputHostActive=false,g_inputHostPowerAdmissionRevoked=false,g_inputReady=true;
 bool g_inputCaptureStop=false,g_exitRequested=false,fence=false,allowed=true;
 std::string persona="elite",configured="elite";
 int g_inputHostProcess=1,waitResult=258;
 static constexpr int WAIT_TIMEOUT=258;
 uint64_t inputHostStartProtectionNow()const{return clock;}
 uint64_t currentPowerGeneration()const{return livePower;}
 bool hardwareWriteAllowed()const{return allowed;}
 bool inputHostExitFenceRaised()const{return fence;}
 const std::string& inputHostConfiguredPersona()const{return configured;}
 int WaitForSingleObject(int h,unsigned delay)const{
  if(h!=1||delay)throw std::runtime_error("unexpected Host wait");
  return waitResult;
 }
 uint64_t remaining(){
@@DECK_TARGET_GATE@@
  return current();
 }
};
namespace witnessTest {
using HANDLE=int*;
static int fileId,deviceId,otherId,invalid;
static HANDLE const INVALID_HANDLE_VALUE=&invalid;
static std::atomic<HANDLE> watching{};
namespace ns {
static std::mutex gate;
static HANDLE source;
static bool ambiguous;
static std::string sourcePath;
}
constexpr unsigned GENERIC_READ=1,FILE_SHARE_READ=2,FILE_SHARE_WRITE=4,OPEN_EXISTING=3,FILE_ATTRIBUTE_NORMAL=128;
constexpr DWORD ERROR_NO_SUCH_DEVICE=433,ERROR_DEVICE_REMOVED=1617,ERROR_INVALID_HANDLE=6;
static DWORD error;
static unsigned closes,clears;
static bool failClose,valid;
static std::wstring expectedPath=L"DECK";
static std::wstring U2W(const std::string& path){return {path.begin(),path.end()};}
static HANDLE CreateFileW(const wchar_t* path,unsigned access,unsigned share,std::nullptr_t,unsigned mode,unsigned flags,std::nullptr_t){
 if(std::wstring(path)!=expectedPath||access!=GENERIC_READ||share!=(FILE_SHARE_READ|FILE_SHARE_WRITE)||
    mode!=OPEN_EXISTING||flags!=FILE_ATTRIBUTE_NORMAL)throw std::runtime_error("unexpected witness access");
 return &fileId;
}
static bool matches(HANDLE h){return h==&fileId&&valid;}
static bool HidD_FlushQueue(HANDLE h){return h==&fileId&&!error;}
static DWORD GetLastError(){return error;}
static bool CloseHandle(HANDLE h){if(h!=&fileId||watching.load())throw std::runtime_error("witness close order");++closes;return !std::exchange(failClose,false);}
static void hidHideCycleClearBusy(const char* reason,unsigned long long ticket){
 if(ticket!=42||std::string(reason)!="neptune-handoff-finished")throw std::runtime_error("wrong handoff");
 ++clears;
}
@@DECK_WITNESS@@
}
namespace visibilityTest {
namespace ns=ymcc::neptune_source;
struct HidHidePhysicalIdentity {
 bool resolved=true;
 unsigned vendorId=0x28de,productId=0x1205,usagePage=0xffff,usage=1;
 std::string deviceInstanceId=R"(HID\VID_28DE&PID_1205&MI_02\PAD)";
 std::string baseContainerDeviceInstanceId=R"(USB\VID_28DE&PID_1205\ROOT)";
 std::string sourcePath="deck-path";
};
struct HidHideVisibilitySnapshot {
 bool valid=true,cloaking=true;
 std::string inverseRaw="off";
 std::vector<std::wstring> applications{L"fixture.exe"},hidden;
};
struct Journal {
 bool neptuneRefreshAcknowledged=false;
 bool active=true;
 std::string transactionId="run";
 HidHidePhysicalIdentity physical;
 std::vector<HidHidePhysicalIdentity> physicalSources{physical};
 std::vector<std::wstring> hiddenByUs;
};
static Journal g_hidHideVisibilityJournal;
static std::string g_inputHostRunId="run";
static std::wstring hidHideCurrentModulePath(){return L"FIXTURE.EXE";}
static std::vector<HidHidePhysicalIdentity> devices;
static bool available=true;
static bool hidHideResolvePhysicalIdentities(std::vector<HidHidePhysicalIdentity>& out){out=devices;return available;}
@@DECK_VISIBILITY@@
}
namespace pumpTest {static ymcc::neptune_source::Handoff state;}
namespace discoveryTest {
using visibilityTest::HidHidePhysicalIdentity;
namespace ns {
using ymcc::neptune_source::collection;
static auto& ambiguous=pumpTest::state.ambiguous;
static auto& source=pumpTest::state.source;
static bool chassis(){return true;}
static auto& gate=pumpTest::state.gate;
}
static std::mutex g_inputHostMx;
static struct Journal {bool active=false;} g_hidHideVisibilityJournal;
static std::atomic<bool> work{false};
static bool g_inputCaptureStop=false,g_exitRequested=false;
static bool g_inputHostProcess=false,g_inputHostVirtualIntentWriters=false;
static std::atomic<uint64_t> nativeArrival{0},g_inputHostEpochMirror{0};
static auto& g_hidResolveCacheGeneration=pumpTest::state.g_hidResolveCacheGeneration;
static auto& powerId=::g_powerGeneration;
static unsigned submits=0,scans=0,binds=0,receipts=0;
static bool reject=false,duplicate=false,changeDuringScan=false;
static std::function<void()> queued;
static bool gamepadSerialSubmitCurrentPower(std::function<void()> fn){
 ++submits;if(reject)return false;
 if(queued)throw std::runtime_error("unexpected pending callback");
 queued=fn;return true;
}
static void service(){auto fn=std::move(queued);queued={};if(fn)fn();}
static std::function<bool(std::vector<HidHidePhysicalIdentity>&)> candidates;
static std::function<void()> duringScan;
static bool integrated=false,lastBind=false;
static bool bindReader(const std::string&,uint64_t);
static const auto hidHideResolvePhysicalIdentities=[](std::vector<HidHidePhysicalIdentity>& found){
 ++scans;if(duringScan)duringScan();found.resize(duplicate?2:1);if(integrated)found.front().sourcePath="deck";if(changeDuringScan)++g_hidResolveCacheGeneration;
 return !candidates||candidates(found);
};
static bool bind(const std::string& path,uint64_t power){
 if(integrated){++binds;return lastBind=bindReader(path,power);}
 if(path!="deck-path"||power!=powerId)throw std::runtime_error("unexpected bind");
 ++binds;return false;
}
static void appendNativeLifecycleLog(const char*,const json& detail){
 if(detail.at("visibilityChanged")!=false||detail.at("bound")!=(integrated&&lastBind))throw std::runtime_error("fabricated visibility or bind");
 ++receipts;
}
@@DECK_DISCOVERY@@
static void exercise(){
 const auto savedIntent=g_inputHostVirtualIntentRevision.load();
 auto tick=[](){checkNative();service();};
 g_inputHostEpochMirror=1;arrived();tick();check(!submits,"live Host does not spend a probe");
 g_inputHostEpochMirror=0;powerId=0;tick();check(!submits,"no power no queue");
 powerId=1;for(int i=0;i<10;++i)tick();
 check(submits==3&&scans==3&&binds==3,"three cold probes only");
 ++g_hidResolveCacheGeneration;tick();check(submits==3,"raw cache invalidation is not arrival");
 arrived();arrived();tick();tick();check(submits==4,"arrival burst coalesced");
 ++g_inputHostVirtualIntentRevision;tick();tick();check(submits==5,"intent change grants one probe");
 reject=true;arrived();tick();tick();tick();check(submits==7&&scans==5&&!queued,"one retry then stop");
 reject=false;arrived();checkNative();++g_hidResolveCacheGeneration;service();
 check(scans==5,"queued stale raw generation skipped");
 arrived();checkNative();++g_inputHostVirtualIntentRevision;service();
 check(scans==5,"queued stale intent skipped");
 checkNative();++powerId;service();check(scans==5,"queued stale power skipped");
 changeDuringScan=true;tick();check(scans==6&&binds==5,"revalidate after enumeration");
 changeDuringScan=false;duplicate=true;tick();check(scans==7&&binds==5,"duplicate collection rejected");
 duplicate=false;g_hidHideVisibilityJournal.active=true;tick();check(scans==8&&binds==5,"active hide transaction blocks bind");
 g_hidHideVisibilityJournal.active=false;arrived();checkNative();g_inputHostProcess=true;service();
 check(scans==9&&binds==5,"Host appeared before bind");
 g_inputHostProcess=false;ns::source=&pumpTest::state.device;tick();check(scans==9,"live source needs no scan");
 ns::source=nullptr;ns::ambiguous=true;tick();check(submits==14,"ambiguous source never scanned");
 ns::ambiguous=false;tick();check(scans==10&&binds==6,"new loss starts fresh budget");
 check(receipts==binds&&!queued,"only attempted binds issue receipts");
 g_inputHostVirtualIntentRevision=savedIntent;
}
}
struct DeckPreflight:DeckTargetGate {
 using HidHideVisibilitySnapshot=visibilityTest::HidHideVisibilitySnapshot;
 struct Witness {unsigned busy=0;};
 struct Steam {int seen=1;int steamPresence()const{return seen;}} g_steamSettingsObserver;
 struct ns {
  static inline bool ready=false,keep=true;
  static bool online(){return ready;}
  static bool keepRawSourceOnHide(const std::vector<visibilityTest::HidHidePhysicalIdentity>&){return keep&&ready;}
 };
 bool work=true,pipe=true,isolated=true,revoke=false;
 unsigned captures=0,pumps=0,sleeps=0,onlineAfter=1;
 std::string reason;
 DeckPreflight(){
  ns::ready=false;ns::keep=true;
  ymcc::neptune_source::fixtureDeck=true;
  auto& j=visibilityTest::g_hidHideVisibilityJournal;j=visibilityTest::Journal{};
  for(const auto& id:{j.physical.deviceInstanceId,j.physical.baseContainerDeviceInstanceId})
   j.hiddenByUs.emplace_back(id.begin(),id.end());
 }
 ~DeckPreflight(){visibilityTest::g_hidHideVisibilityJournal=visibilityTest::Journal{};}
 void appendNativeLifecycleLog(const char*,const json& detail){reason=detail.at("reason").get<std::string>();}
 bool directSource()const{return work;}
 bool isolatedSource()const{return isolated;}
 void pump(){++pumps;if(pumps>=onlineAfter)ns::ready=true;if(revoke)lease.live=false;}
 void Sleep(unsigned ms){if(ms!=4||++sleeps>16)throw std::runtime_error("unexpected preflight wait");clock+=ms;}
 bool hidHideCaptureVisibilitySnapshotViaPipe(HidHideVisibilitySnapshot& s){
  ++captures;s.hidden=visibilityTest::g_hidHideVisibilityJournal.hiddenByUs;return pipe;
 }
 bool runGate(){
  using visibilityTest::owned;
  using visibilityTest::g_hidHideVisibilityJournal;
@@DECK_PREFLIGHT@@
  reason="reached-witness-boundary";return false;
 }
};
struct DeckCycleGate:DeckTargetGate {
 struct Observer {
  bool available=true;unsigned busy=0;
  bool arm(const std::string& path){return available&&path=="deck-path";}
 } witness;
 struct Journal {bool neptuneRefreshAcknowledged=false;} g_hidHideVisibilityJournal;
 std::atomic<bool> watching{true};
 bool work=true,ack=true,retirePower=false;
 unsigned polls=0,releaseAt=0,cycles=0,budget=0;
 std::string phaseSeen,reason;
 bool directSource()const{return work;}
 bool stop(){work=releaseAt!=0;return !work;}
 void Sleep(unsigned ms){if(ms!=5||polls>=12)throw std::runtime_error("unbounded retirement");clock+=ms;}
 void pump(){++polls;if(polls==releaseAt)work=false;if(retirePower)lease.live=false;}
 void hidHideCycleClearBusyIfStale(const char* phase){phaseSeen=phase;}
 static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
 bool hidHideCycleInstance(const std::wstring& root,const char* phase,DWORD timeout,unsigned* token){
  if(root!=LR"(USB\VID_28DE&PID_1205\ROOT)"||phaseSeen!=phase||work||!timeout||++cycles!=1)
   throw std::runtime_error("incorrect simulated cycle");
  budget=timeout;if(ack)*token=42;return ack;
 }
 bool evaluate(){
  const visibilityTest::HidHidePhysicalIdentity pad;
  auto finish=[&](const char* why,bool result){reason=why;return result;};
@@DECK_CYCLE_GATE@@
  return g_hidHideVisibilityJournal.neptuneRefreshAcknowledged;
 }
};
struct DeckContinuity:DeckPreflight {
 struct Frame {uint64_t revision,tick;};
 struct ns {
  static inline Frame live{},selected{};
  static inline bool exact=true;
  static Frame read(uint64_t,uint64_t,unsigned,unsigned){return live;}
  static Frame selection(){return selected;}
  static bool selectExact(Frame,const std::vector<visibilityTest::HidHidePhysicalIdentity>& sources){
   return exact&&sources.size()==1;
  }
 };
 std::atomic<unsigned> g_xinputTopologyEpoch{1},g_xinputSlotIdentityEpoch{1};
 std::vector<Frame> frames{{7,101},{7,102}};
 unsigned confirmCount=0;
 uint64_t confirmed=0;
 bool invalidateReadback=false,retireAfterReadback=false,retireAtSelection=false;
 DeckContinuity(){ns::selected={7,102};ns::exact=true;}
 uint64_t GetTickCount64()const{return clock;}
 void pump(){++pumps;if(retireAtSelection&&captures)lease.live=false;}
 bool hidHideCaptureVisibilitySnapshotViaPipe(HidHideVisibilitySnapshot& snapshot){
  bool ok=DeckPreflight::hidHideCaptureVisibilitySnapshotViaPipe(snapshot);
  if(invalidateReadback)snapshot.hidden.clear();
  if(retireAfterReadback)lease.live=false;
  return ok;
 }
 void confirmIsolated(uint64_t revision){++confirmCount;confirmed=revision;}
 bool evaluate(){
  using visibilityTest::owned;
  using visibilityTest::g_hidHideVisibilityJournal;
  HidHideVisibilitySnapshot snapshot;
  uint64_t firstTick=0,firstRevision=0;
  auto finish=[&](const char* why,bool accepted){reason=why;return accepted;};
  auto verifiedFrame=[&](unsigned step){ns::live=frames[step];return true;};
@@DECK_CONTINUITY@@
  return false;
 }
};
namespace ymcc::neptune_source {
@@DECK_EXACT@@
}
namespace exactTest {
using namespace ymcc::neptune_source;
static void exercise(){
 using Pad=visibilityTest::HidHidePhysicalIdentity;
 for(unsigned i=0;i<28;++i){
  reset();powerPort={};sourcePath="DECK-PATH";injected.revision=7;injected.tick=fakeTick;publish();
  auto request=selection();
  check(request.revision==7&&request.path==sourcePath&&request.power==10&&request.topology==20&&request.identity==30,
        "live selection captures all published identities");
  std::vector<Pad> pads(1);
  switch(i){
   case 0:break;
   case 1:++injected.revision;publish();break;
   case 2:++g_powerGeneration;publish();break;
   case 3:++g_xinputTopologyEpoch;publish();break;
   case 4:++g_xinputSlotIdentityEpoch;publish();break;
   case 5:sourcePath="deck-path";break;
   case 6:request.revision=0;break;
   case 7:request.path.clear();break;
   case 8:pads.front().resolved=false;break;
   case 9:pads.front().deviceInstanceId.clear();break;
   case 10:pads.front().baseContainerDeviceInstanceId.clear();break;
   case 11:pads.front().sourcePath+="X";break;
   case 12:pads.emplace_back();break;
   case 13:pads.clear();break;
   case 14:pads.emplace_back();pads.front().usage=2;break;
   case 15:pads.emplace_back();pads.back().usage=2;break;
   case 16:ymcc::neptune_source::source=false;break;
   case 17:ambiguous=true;break;
   case 18:sourcePath.clear();break;
   case 19:fakeTick+=maxAgeMs+1;break;
   case 20:--fakeTick;break;
   case 21:++powerPort.revision;break; // publication advance alone preserves the wake boundary
   case 22:powerPort.readable=false;break;
   case 23:++g_xinputTopologyEpoch;break;
   case 24:++g_xinputSlotIdentityEpoch;break;
   case 25:++g_powerGeneration;break;
   case 26:fakeTick+=maxAgeMs;break;
   case 27:powerPort.hardware=false;break;
  }
  const auto* expected=i==0||i==15||i==21||i==26?&pads.front():i==14?&pads.back():nullptr;
  check(selectExact(request,pads)==expected,"final selection pins path, generation, identity and unique collection");
 }
}
}
struct DeckFullTarget:DeckContinuity {
 using HANDLE=int;
 static constexpr int INVALID_HANDLE_VALUE=-1,FILE_SHARE_READ=1,FILE_SHARE_WRITE=2,OPEN_EXISTING=3,FILE_ATTRIBUTE_NORMAL=4;
 using Witness=witnessTest::Witness;
 std::atomic<witnessTest::HANDLE>& watching=witnessTest::watching;
 bool detachedSignal=true,closeOk=true,removeEvent=false;
 DWORD disconnectError=ERROR_DEVICE_NOT_CONNECTED;
 struct ns:DeckContinuity::ns {
  static auto read(uint64_t now,uint64_t generation,unsigned topology,unsigned identity){
   return ymcc::neptune_source::read(now,generation,topology,identity);
  }
  static exactTest::Selection selection(){return exactTest::selection();}
  static auto selectExact(const exactTest::Selection& s,const std::vector<visibilityTest::HidHidePhysicalIdentity>& pads){
   return exactTest::selectExact(s,pads);
  }
  static bool online(){return DeckPreflight::ns::ready;}
  static bool keepRawSourceOnHide(const std::vector<visibilityTest::HidHidePhysicalIdentity>& ids){
   return DeckPreflight::ns::keepRawSourceOnHide(ids);
  }
  static void invalidate(){DeckPreflight::ns::ready=false;live={};}
 };
 struct neptuneIngress {static inline std::mutex writer;static inline uint64_t detachedAt=0;};
 struct neptuneShortcut {static inline unsigned retires=0;static void retire(){++retires;}};
 Power* t_inputHostRequestPower=&lease;
 uint64_t g_inputHostBoundPowerGeneration=9;
 unsigned probes=0,closes=0,cycles=0,binds=0,appearAt=1,invalidations=0;
 bool stale=false,failFinal=false,retireProbe=false,missBind=false;
 unsigned changeAt=0,reportFault=0;
 uint64_t revision=7;
 DeckFullTarget(){
  witnessTest::expectedPath=L"deck-path";
  witnessTest::ns::sourcePath="DECK-PATH";witnessTest::ns::source=&witnessTest::deviceId;
  witnessTest::valid=true;witnessTest::ns::ambiguous=witnessTest::failClose=false;
  witnessTest::error=witnessTest::closes=witnessTest::clears=0;
  isolated=false;DeckPreflight::ns::ready=true;
  neptuneShortcut::retires=0;neptuneIngress::detachedAt=0;
  visibilityTest::devices={visibilityTest::g_hidHideVisibilityJournal.physical};
 }
 bool stop(){work=false;return true;}
 void Sleep(unsigned ms){if(!ms||ms>16||++sleeps>160)throw std::runtime_error("handoff bound");clock+=ms;}
 static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
 void hidHideCycleClearBusyIfStale(const char*){}
 bool hidHideCycleInstance(const std::wstring&,const char*,DWORD budget,unsigned long long* busy){
  if(work||!budget||++cycles!=1||watching.load()!=&witnessTest::deviceId)throw std::runtime_error("invalid handoff cycle");
  witnessTest::failClose=!closeOk;
  if(removeEvent)witnessTest::removed(&witnessTest::deviceId);
  else if(detachedSignal)witnessTest::error=disconnectError;
  *busy=42;return true;
 }
 void hidHideInvalidateRawInputIdentityCache(const char*){++invalidations;}
 HANDLE CreateFileW(const wchar_t* path,unsigned access,unsigned share,std::nullptr_t,unsigned mode,unsigned flags,std::nullptr_t){
  if(std::wstring(path)!=L"deck-path"||access||share!=3||mode!=3||flags!=4||invalidations!=1)
   throw std::runtime_error("unverified discovery probe");
  return ++probes>=appearAt?1:INVALID_HANDLE_VALUE;
 }
 void CloseHandle(HANDLE h){if(h!=1||++closes!=1)throw std::runtime_error("probe handle");if(retireProbe)lease.live=false;}
 bool bind(const std::string& p,uint64_t generation){
  if(p!="deck-path"||generation!=power||!closes||++binds!=1)throw std::runtime_error("invalid rebind");
  work=!missBind;return work;
 }
 void pump(){
  ++pumps;
  if(pumps==changeAt)++revision;
  if(work)ns::live={revision,stale?110:clock};
  namespace deck=ymcc::neptune_source;
  fakeTick=clock;deck::sourcePath="deck-path";deck::injected.revision=ns::live.revision;
  deck::injected.tick=ns::live.tick;deck::publish();
  // Change the observation after publication, before the real read or final selection.
  switch(reportFault){
   case 1:++deck::injected.topology;break;
   case 2:++deck::injected.identity;break;
   case 3:++deck::injected.power;break;
   case 4:++powerPort.notification;break;
   case 5:++powerPort.serial;break;
   case 6:++deck::injected.tick;break;
   case 7:if(pumps==2)++powerPort.notification;break;
   case 8:if(pumps==3)++powerPort.serial;break;
  }
  if(retireAtSelection&&captures>1)lease.live=false;
 }
 bool hidHideCaptureVisibilitySnapshotViaPipe(HidHideVisibilitySnapshot& s){
  const bool ok=DeckPreflight::hidHideCaptureVisibilitySnapshotViaPipe(s);
  if(captures>1){
   if(invalidateReadback)s.hidden.clear();
   if(retireAfterReadback)lease.live=false;
  }
  return ok&&(!failFinal||captures==1);
 }
 bool evaluate(){
  using visibilityTest::g_hidHideVisibilityJournal;
  using visibilityTest::supportedTarget;
  using visibilityTest::rediscovered;
  using visibilityTest::owned;
@@DECK_FULL_TARGET@@
 }
};
namespace pumpTest {
using ymcc::neptune_source::Handoff;
namespace ns {
using ymcc::neptune_source::collection;
static auto& gate=state.gate;
static auto& ambiguous=state.ambiguous;
static auto& source=state.source;
static auto& latest=state.latest;
static auto& sourcePath=state.sourcePath;
static auto& revision=state.revision;
static auto& publishedRevision=state.publishedRevision;
static unsigned scheduled=0;
static struct Stops {unsigned pendingFor(unsigned slot)const{return slot==4?71:0;}} g_xinputDeferredFeedbackStop;
static bool gamepadSerialScheduleFeedbackStop(unsigned pulse,unsigned delay){
 if(pulse==71&&!delay)++scheduled;
 return true;
}
@@DECK_INVALIDATE@@
using ymcc::neptune_source::maxAgeMs;
}
namespace neptuneIngress {
static std::mutex writer;
static auto& readerToken=state.readerToken;
static void publish(void* raw,const std::string& path,const uint8_t* data,unsigned count,
                    uint64_t generation,DWORD tick,const ymcc::sleeppower::SharedPowerV1* power,
                    uint64_t intent,unsigned topology,unsigned identity){
 state.ingress(raw,path,data,count,generation,tick,power,intent,topology,identity);
}
}
// A failed bind can still own pending cleanup. Share the actual work flag.
static auto& work=discoveryTest::work;
static auto& g_hidResolveCacheGeneration=state.g_hidResolveCacheGeneration;
using discoveryTest::g_exitRequested;
using discoveryTest::g_inputCaptureStop;
static unsigned flushes=0,closures=0,issuedCount=0,taken=0;
static constexpr int FALSE=0,ERROR_IO_PENDING=997;
static unsigned bindFault=0,opens=0,freed=0;
static int HidD_FlushQueue(int){++flushes;if(bindFault==14)g_externalPriorityVirtualSuspended=true;return bindFault!=13;}
using HANDLE=int;
using PHIDP_PREPARSED_DATA=int*;
struct HIDD_ATTRIBUTES {unsigned Size{},VendorID{},ProductID{};};
struct HIDP_CAPS {unsigned UsagePage{},Usage{},InputReportByteLength{};};
static constexpr int TRUE=1,HIDP_STATUS_SUCCESS=1,INVALID_HANDLE_VALUE=-1;
static constexpr unsigned GENERIC_READ=1,FILE_SHARE_READ=2,FILE_SHARE_WRITE=4,OPEN_EXISTING=8,FILE_FLAG_OVERLAPPED=16;
static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
static HANDLE CreateFileW(const wchar_t* p,unsigned access,unsigned share,std::nullptr_t,unsigned disposition,unsigned flags,std::nullptr_t){
 ++opens;
 if(std::wstring(p)!=L"deck"||access!=1||share!=6||disposition!=8||flags!=16)throw std::runtime_error("unexpected reader open");
 return bindFault==3?-1:42;
}
static int CreateEventW(std::nullptr_t,int manual,int initial,std::nullptr_t){return manual&&!initial&&bindFault!=4;}
static bool HidD_GetAttributes(int h,HIDD_ATTRIBUTES* a){
 a->VendorID=bindFault==8?0:0x28DE;a->ProductID=bindFault==9?0:0x1205;
 return h==42&&a->Size==sizeof(*a)&&bindFault!=5;
}
static bool HidD_GetPreparsedData(int,int** value){static int data=1;*value=&data;return bindFault!=6;}
static int HidP_GetCaps(int*,HIDP_CAPS* c){
 c->UsagePage=bindFault==10?1:0xffff;c->Usage=bindFault==11?2:1;c->InputReportByteLength=bindFault==12?64:65;
 return bindFault!=7;
}
static void HidD_FreePreparsedData(int*){++freed;}
struct Overlap {int hEvent{};};
struct IO {bool bound{},closing{},readPending{};int device{},ovEvent=1;Overlap ov{};
 std::vector<uint8_t> buf=std::vector<uint8_t>(65);uint64_t readActionGeneration{};};
struct Reader {
 IO io{};std::string path="deck";uint64_t raw=1,floor{},intent{},power{};
 unsigned topology{},identity{};ymcc::sleeppower::SharedPowerV1 publication{};
@@DECK_READER_GATES@@
};
static Reader reader;
static bool immediate=false,terminal=false,asyncRead=false;
static bool isolated=false,deferClose=false;
static unsigned serviced=0;
static constexpr int readerName=1;
using neptuneShortcut=Handoff::neptuneShortcut;
static void oemHidReadRequestClose(IO& io,int){++closures;io.bound=false;io.closing=deferClose;}
static void oemHidReadServiceClosing(IO& io,int){++serviced;io.closing=deferClose;}
static bool oemHidReadCanBind(const IO& io,int){return !io.closing&&!io.bound;}
@@DECK_CLOSE@@
using OemHidReadSession=IO;
static constexpr DWORD WAIT_TIMEOUT=258,WAIT_FAILED=0xffffffffu,WAIT_OBJECT_0=0;
static constexpr DWORD ERROR_IO_INCOMPLETE=996,ERROR_INVALID_HANDLE=6;
static DWORD waitResult=WAIT_TIMEOUT,completionError=0,lastError=0,completionBytes=65;
static unsigned resultQueries=0;
static std::function<void()> onCompletion;
static DWORD WaitForSingleObject(int,DWORD timeout){
 if(timeout)throw std::runtime_error("blocking wait");
 ++taken;return waitResult;
}
static bool GetOverlappedResult(int,Overlap*,DWORD* bytes,int wait){
 if(wait)throw std::runtime_error("blocking completion");
 if(onCompletion){auto callback=std::move(onCompletion);onCompletion={};callback();}
 ++resultQueries;lastError=completionError;*bytes=completionBytes;return !completionError;
}
static bool ResetEvent(int){return true;}
static bool ReadFile(int,uint8_t* data,unsigned,DWORD* bytes,Overlap*){
 // A new request starts with its own completion state, not the prior slot's.
 terminal=immediate;
 ++issuedCount;lastError=ERROR_IO_PENDING;data[1]=1;data[3]=9;data[5]=static_cast<uint8_t>(issuedCount);*bytes=65;
 return !asyncRead;
}
static DWORD GetLastError(){return lastError;}
static bool HasOverlappedIoCompleted(Overlap*){return terminal;}
@@DECK_COMPLETION@@
@@DECK_PUMP@@
static void resetPump(){
 state.source=nullptr;state.sourcePath.clear();state.latest={};state.ambiguous=false;
 state.revision=0;state.publishedRevision=0;state.motionEvidence={};state.observedButtons=0;
 state.detachedAt=0;state.g_lastPowerResumeCommitTick=0;state.g_hidResolveCacheGeneration=1;
 reader=Reader{};work=true;isolated=deferClose=immediate=terminal=asyncRead=false;
 waitResult=WAIT_TIMEOUT;completionError=lastError=resultQueries=0;completionBytes=65;
 bindFault=opens=freed=0;closures=serviced=ns::scheduled=flushes=issuedCount=taken=neptuneShortcut::retired=0;
}
}
namespace discoveryTest {
static bool bindReader(const std::string& path,uint64_t power){return pumpTest::bind(path,power);}
static void candidateSelection(){
 integrated=true;
 for(unsigned i=0;i<16;++i){
  ++powerId;pumpTest::resetPump();work=false;
  const auto s=scans,b=binds,r=receipts;
  candidates=[i](std::vector<HidHidePhysicalIdentity>& found){
   auto& p=found.front();
   switch(i){
    case 0:return false; // partial result from a failed resolver
    case 1:found.clear();break;
    case 2:p.resolved=false;break;
    case 3:p.sourcePath.clear();break;
    case 4:p.deviceInstanceId.replace(p.deviceInstanceId.find("MI_02"),5,"MI_01");break;
    case 5:p.baseContainerDeviceInstanceId.replace(0,3,"HID");break;
    case 6:++p.vendorId;break;
    case 7:++p.productId;break;
    case 8:--p.usagePage;break;
    case 9:++p.usage;break;
    default:{
     HidHidePhysicalIdentity other;
     if(i<12)other.resolved=false;
     else if(i<14)other.sourcePath.clear();
     else other.usagePage=1;
     if(i%2)found.push_back(other);else found.insert(found.begin(),other);
    }
   }
   return true;
  };
  arrived();checkNative();service();candidates={};
  check(scans==s+1&&!queued,"candidate list consumed once");
  if(i<14){
   check(binds==b&&receipts==r&&!work&&!pumpTest::opens,"reject partial, invalid or ambiguous identity");
   arrived();checkNative();service();
  }
  check(scans==s+1+(i<14)&&binds==b+1&&receipts==r+1&&lastBind&&work&&pumpTest::opens==1,
        "unique valid collection binds once despite unrelated HID or prior failure");
  check(pumpTest::stop()&&!work&&!ns::source,"selection releases reader");
 }
 integrated=false;
}
static void scanRevocation(){
 const auto savedIntent=g_inputHostVirtualIntentRevision.load();
 integrated=true;
 for(unsigned i=0;i<10;++i){
  ++powerId;pumpTest::resetPump();work=false;
  const auto s=scans,b=binds,r=receipts;
  duringScan=[i]{
   switch(i){
    case 0:++g_inputHostVirtualIntentRevision;break;
    case 1:g_inputHostVirtualIntentWriters=true;break;
    case 2:g_exitRequested=true;break;
    case 3:g_inputCaptureStop=true;break;
    case 4:g_externalPriorityVirtualSuspended=true;break;
    case 5:g_inputHostProcess=true;break;
    case 6:g_hidHideVisibilityJournal.active=true;break;
    case 7:++powerId;break;
    case 8:g_powerLifecycle=PowerLifecycle::Resuming;break;
   }
  };
  arrived();checkNative();
  check(bool(queued),"fresh generation queues discovery");
  if(i==9){
   std::unique_lock held(g_inputHostMx);
   auto job=std::async(std::launch::async,service);
   const bool ready=job.wait_for(std::chrono::seconds(2))==std::future_status::ready;
   held.unlock();job.get();
   check(ready,"busy Host must not stall discovery");
  }else service();
  duringScan={};
  check(scans==s+1&&binds==b&&receipts==r,"enumeration lost ownership before bind or receipt");
  check(!work&&!ns::source&&!queued&&!pumpTest::opens,"revoked scan leaves no reader");
  g_inputHostVirtualIntentWriters=g_inputHostProcess=g_hidHideVisibilityJournal.active=false;
  g_inputCaptureStop=g_exitRequested=false;g_externalPriorityVirtualSuspended=false;
  g_powerLifecycle=PowerLifecycle::Ready;
  arrived();checkNative();service();
  check(scans==s+2&&binds==b+1&&receipts==r+1&&lastBind&&work&&pumpTest::opens==1,"retry binds once");
  check(pumpTest::stop()&&!work&&!ns::source,"retry reader released");
 }
 integrated=false;g_inputHostVirtualIntentRevision=savedIntent;
}
static void queueRevision(){
 const auto savedIntent=g_inputHostVirtualIntentRevision.load();
 integrated=true;powerId=::currentPowerGeneration();
 for(unsigned i=0;i<2;++i){
  pumpTest::resetPump();work=false;
  arrived();checkNative();service();
  check(work&&lastBind&&pumpTest::opens==1,"discovery owns one fresh reader");
  pumpTest::asyncRead=true;pumpTest::pump();
  check(pumpTest::reader.io.readPending&&!ns::source,"old generation read pending");
  if(i)++g_inputHostVirtualIntentRevision;else ++g_hidResolveCacheGeneration;
  pumpTest::terminal=true;++fakeTick;pumpTest::pump();
  check(!ns::source&&!pumpTest::state.publishedRevision&&pumpTest::flushes==2,"stale completion discarded and queue flushed");
  check(pumpTest::reader.raw==g_hidResolveCacheGeneration.load()&&
        pumpTest::reader.intent==g_inputHostVirtualIntentRevision.load(),"flush captures current discovery context");
  check(!pumpTest::reader.io.readPending&&pumpTest::issuedCount==1,"flush cannot immediately issue another read");
  pumpTest::terminal=false;++fakeTick;pumpTest::pump();
  pumpTest::terminal=true;++fakeTick;pumpTest::pump();
  check(ns::source==&pumpTest::state.readerToken&&pumpTest::state.publishedRevision&&
        pumpTest::opens==1,"new context publishes without reopening");
  check(pumpTest::stop()&&!work&&!ns::source,"reader released after revision");
 }
 g_inputHostVirtualIntentRevision=savedIntent;integrated=false;
}
static void publicationDuringCompletion(){
 integrated=true;
 for(unsigned i=0;i<6;++i){
  ++powerId;powerPort={};powerPort.revision=10;
  pumpTest::resetPump();work=false;
  arrived();checkNative();service();
  check(work&&lastBind&&pumpTest::reader.publication.publicationRevision==10,"bind captures initial publication");
  pumpTest::asyncRead=true;pumpTest::pump();
  check(pumpTest::reader.io.readPending&&!ns::source,"pre-change request remains outstanding");
  pumpTest::onCompletion=[i]{
   switch(i){
    case 0:++powerPort.revision;break;
    case 1:--powerPort.revision;break;
    case 2:++powerPort.notification;break;
    case 3:++powerPort.serial;break;
    case 4:powerPort.hardware=false;break;
    case 5:powerPort.readable=false;break;
   }
  };
  const auto originalPower=powerId.load();
  pumpTest::terminal=true;++fakeTick;pumpTest::pump();
  check(!pumpTest::onCompletion&&pumpTest::resultQueries==1&&powerId==originalPower,
        "publication changes inside completion without generation change");
  check(bool(ns::source)==(i==0)&&bool(pumpTest::state.publishedRevision)==(i==0),
        "only forward revision with identical power boundary publishes");
  check(work==(i==0)&&pumpTest::closures==unsigned(i!=0)&&pumpTest::issuedCount==(i?1u:2u),
        "invalid completion cannot start a successor read");
  powerPort={};
  check(pumpTest::stop()&&!work&&!ns::source,"recovery cannot resurrect stale sample");
 }
 integrated=false;
}
static void powerHandoff(){
 integrated=true;
 for(unsigned i=0;i<7;++i){
  ++powerId;pumpTest::resetPump();work=false;
  arrived();checkNative();service();
  check(work&&lastBind&&pumpTest::reader.power==powerId,"bind the current power generation");
  pumpTest::asyncRead=true;pumpTest::deferClose=true;pumpTest::pump();
  check(pumpTest::reader.io.readPending&&!ns::source,"one pending read before revocation");
  switch(i){
   case 0:++powerId;break;
   case 1:g_powerLifecycle=PowerLifecycle::Suspending;break;
   case 2:g_powerLifecycle=PowerLifecycle::Suspended;break;
   case 3:g_powerLifecycle=PowerLifecycle::Resuming;break;
   case 4:g_inputCaptureStop=true;break;
   case 5:g_exitRequested=true;break;
   case 6:g_externalPriorityVirtualSuspended=true;break;
  }
  pumpTest::terminal=true;pumpTest::pump();
  check(work&&pumpTest::reader.io.closing&&!pumpTest::reader.io.bound&&pumpTest::closures==1,
        "invalidated reader holds cleanup ownership");
  check(!pumpTest::taken&&!ns::source&&!pumpTest::state.publishedRevision,"late completion cannot publish");
  const unsigned before=scans;
  arrived();checkNative();check(!queued,"no submission during deferred close");
  pumpTest::deferClose=false;pumpTest::pump();
  check(!work&&pumpTest::serviced==1,"finish closing before retry");
  if(i==0){checkNative();++powerId;}else{arrived();checkNative();}
  service();
  check(scans==before&&pumpTest::opens==1&&!queued,"revocation reaches discovery before enumeration");
  g_inputCaptureStop=g_exitRequested=false;g_externalPriorityVirtualSuspended=false;
  g_powerLifecycle=PowerLifecycle::Ready;
  arrived();checkNative();service();
  check(lastBind&&work&&pumpTest::opens==2&&pumpTest::reader.power==powerId,"fresh admission after recovery");
  check(pumpTest::stop()&&!work,"release recovered reader");
 }
 integrated=false;
}
static void discoveryReader(){
 pumpTest::resetPump();pumpTest::work=false;
 integrated=true;powerId=::currentPowerGeneration();
 scans=binds=receipts=submits=0;
 arrived();checkNative();auto first=std::move(queued);queued={};
 arrived();checkNative();
 check(first&&queued&&submits==2&&!scans,"two delayed requests before reader ownership");
 first();
 check(work&&pumpTest::work&&pumpTest::reader.io.bound&&pumpTest::opens==1,"first callback owns the reader");
 check(pumpTest::flushes==1&&!pumpTest::issuedCount&&!pumpTest::state.source,"bind alone is not a frame");
 service();
 check(scans==1&&binds==1&&receipts==1&&pumpTest::opens==1,"second callback cannot duplicate a live reader");
 for(unsigned i=0;i<20;++i){arrived();checkNative();}
 check(!queued&&submits==2,"arrival burst cannot replace an active reader");
 pumpTest::pump();
 check(pumpTest::state.source&&pumpTest::issuedCount==8&&pumpTest::state.publishedRevision,"native reader publishes after discovery");
 check(!pumpTest::isolatedSource(),"native recovery never asserts a hide");
 check(pumpTest::stop()&&!pumpTest::work&&!pumpTest::reader.io.bound&&!pumpTest::state.source,"release before next discovery");
 arrived();checkNative();pumpTest::bindFault=12;service();
 check(!work&&!pumpTest::work&&pumpTest::opens==2&&receipts==2,"wrong report size refuses binding");
 pumpTest::bindFault=0;checkNative();service();
 check(work&&pumpTest::reader.io.bound&&pumpTest::opens==3&&receipts==3,"next budgeted attempt can recover");
 check(pumpTest::stop()&&!pumpTest::work&&!queued,"no outstanding reader or callback");
 // A mismatched report may leave the close pending even though bind returned false.
 arrived();checkNative();pumpTest::bindFault=12;pumpTest::deferClose=true;service();
 check(!lastBind&&work&&pumpTest::reader.io.closing&&!pumpTest::reader.io.bound,"failed bind retains closing work");
 check(pumpTest::opens==4&&receipts==4&&scans==4,"failed binding has one negative receipt");
 const auto busySubmits=submits;
 for(unsigned i=0;i<20;++i){arrived();checkNative();pumpTest::pump();}
 check(work&&pumpTest::serviced==20&&!queued&&submits==busySubmits,"cleanup blocks repeated discovery");
 check(scans==4&&pumpTest::opens==4&&receipts==4,"no activation while closing");
 pumpTest::deferClose=false;pumpTest::pump();
 check(!work&&!pumpTest::reader.io.closing&&pumpTest::serviced==21,"terminal close releases shared ownership");
 pumpTest::bindFault=0;checkNative();service();
 check(lastBind&&work&&pumpTest::reader.io.bound&&pumpTest::opens==5,"next boundary rebinds after drain");
 check(receipts==5&&scans==5&&!queued,"no hidden duplicate recovery");
 check(pumpTest::stop()&&!work&&!pumpTest::reader.io.bound,"final reader released without manual flag reset");
 // Raw Input can return after admission but before the serial callback.
 auto& shared=pumpTest::state;
 arrived();checkNative();
 check(bool(queued)&&!work,"queued discovery before raw arrival");
 auto sample=shared.latest;sample.tick=++fakeTick;sample.pad.quickAccess=true;
 shared.deliver(&shared.device,"deck",sample);
 check(ns::source==&shared.device&&shared.latest.pad.quickAccess,"raw source published before callback");
 service();
 check(!work&&scans==5&&pumpTest::opens==5,"raw arrival cancels stale queued discovery before scan");
 const auto prior=submits;
 for(unsigned i=0;i<20;++i){arrived();checkNative();}
 check(submits==prior&&!queued,"no redundant discovery while raw source is present");
 sample.tick=++fakeTick;shared.deliver(&shared.other,"another-deck",sample);
 check(ns::ambiguous&&!shared.publishedRevision,"two raw collections invalidate publication");
 checkNative();
 check(!queued&&submits==prior&&receipts==5,"ambiguous raw source never falls back to direct open");
 integrated=false;
}
}
namespace drainTest {
// Real OEM session and drain decisions; only the OS and log sinks are inert.
using BYTE=std::uint8_t;using HANDLE=int*;
static int device,event;
static int invalid;static HANDLE const INVALID_HANDLE_VALUE=&invalid;
struct OVERLAPPED {bool done;};
constexpr DWORD WAIT_TIMEOUT=258,WAIT_OBJECT_0=0,WAIT_FAILED=0xffffffffu;
constexpr DWORD ERROR_INVALID_HANDLE=6,ERROR_IO_INCOMPLETE=996,FALSE=0;
static DWORD lastError;
static unsigned cancels,closed,mode;
static std::vector<json> logs;
static void appendNativeLifecycleLog(const char*,const json& row){logs.push_back(row);}
static unsigned deviceAttempts,eventAttempts,deviceFailures,eventFailures;
static bool deviceReleased,eventReleased;
static void resetClose(){
 cancels=closed=deviceAttempts=eventAttempts=deviceFailures=eventFailures=0;
 deviceReleased=eventReleased=false;logs.clear();
}
static bool CloseHandle(HANDLE h){
 if(h!=&device&&h!=&event)throw std::runtime_error("unknown handle");
 const bool isDevice=h==&device;
 auto& released=isDevice?deviceReleased:eventReleased;
 auto& attempts=isDevice?deviceAttempts:eventAttempts;
 if(released)throw std::runtime_error("duplicate close after success");
 if(++attempts<=(isDevice?deviceFailures:eventFailures))return false;
 released=true;++closed;return true;
}
static bool CancelIoEx(HANDLE,OVERLAPPED*){++cancels;lastError=1168;return mode!=2;}
static DWORD WaitForSingleObject(HANDLE,DWORD delay){
 if(delay)throw std::runtime_error("blocking drain");
 return mode==3?WAIT_FAILED:WAIT_TIMEOUT;
}
static bool HasOverlappedIoCompleted(OVERLAPPED* ov){return ov->done;}
static bool GetOverlappedResult(HANDLE,OVERLAPPED*,DWORD* bytes,int){
 lastError=995;*bytes=mode==1?0:65;return mode!=1;
}
static DWORD GetLastError(){return lastError;}
using pumpTest::OemHidReadCompletion;
@@DECK_DRAIN@@
}
static json rows=json::array();
static void run(const char* name,const std::function<void()>& body){
 reset();const auto before=checks,reads=totalReads,calls=totalCanonical,ordinal=totalOrdinal;
 try{body();rows.push_back({{"name",name},{"passed",true},{"checks",checks-before},{"reads",totalReads-reads},{"canonicalCalls",totalCanonical-calls},{"ordinalCalls",totalOrdinal-ordinal}});}
 catch(const std::exception& e){rows.push_back({{"name",name},{"passed",false},{"error",e.what()},{"checks",checks-before}});}
}
int main(){
 run("deck-host-revalidation-and-consumption",[]{
  namespace deck=ymcc::neptune_source;
  deck::fixtureDeck=true;
  auto& hid=deck::injected;
  hid.revision=700;hid.tick=fakeTick;hid.pad.buttons=0x1000;deck::publish();
  readXInputSlices();
  const auto capture=[](){return inputHostFrameSubmissionSample(&g_inputCaptureGamepadSnapshot);};
  const auto first=capture();
  check(first.routeKnown&&first.neptuneRevision==700,"Host sees exact Neptune binding");
  ReadProgress progress;
  AssemblyCause cause{};
  const auto assemble=[&](const auto& sample){
   return sourceForNewRead(sample,inputHostFrameSubmissionCurrent(true),fakeTick,progress,cause);
  };
  check(assemble(first)==Verdict::Allowed&&cause==AssemblyCause::None,"new Deck read admitted once");
  check(assemble(first)==Verdict::SourceRetired&&cause==AssemblyCause::ReadAlreadyConsumed,"reject repeat assembly");
  const auto request=ticket();
  fakeTick+=deck::maxAgeMs;
  check(verdict(request)==Verdict::Allowed,"same in-flight frame can revalidate at deadline");
  ++fakeTick;
  check(verdict(request)==Verdict::SourceRetired,"in-flight frame expires before issue");
  hid.tick=fakeTick;deck::publish();readXInputSlices();
  const auto fresh=capture();
  check(fresh.window.readAttemptSequence>first.window.readAttemptSequence&&assemble(fresh)==Verdict::Allowed,
        "fresh unchanged Deck buttons allow new assembly");
  g_externalPriorityVirtualSuspended=true;
  g_externalPrioritySourceTopology=g_xinputTopologyEpoch.load();
  g_externalPrioritySourcePower=currentPowerGeneration();
  g_externalPrioritySourceMask=1;g_externalPrioritySourceDeadline=++fakeTick;
  readXInputSlices();
  const auto external=capture();
  check(!external.neptuneRevision&&external.live&&assemble(external)==Verdict::Allowed,
        "external XInput can advance independently of Deck");
  check(assemble(fresh)==Verdict::SourceRetired&&cause==AssemblyCause::ReadAlreadyConsumed,
        "switch to XInput cannot revive consumed Deck frame");
  g_externalPriorityVirtualSuspended=false;
  hid.tick=++fakeTick;deck::publish();readXInputSlices();
  check(assemble(capture())==Verdict::Allowed,"next Deck read after XInput admitted");
  check(assemble(external)==Verdict::SourceRetired&&cause==AssemblyCause::ReadAlreadyConsumed,
        "switch to Deck cannot revive consumed XInput frame");
  ++deck::publishedRevision;
  check(verdict(request)==Verdict::SourceRetired,"replacement owner invalidates in-flight frame");
  hid.revision=701;hid.tick=++fakeTick;deck::publish();readXInputSlices();
  const auto next=capture();
  check(assemble(next)==Verdict::Allowed,"new owner admitted with new read");
  deck::publishedRevision=0;
  check(verdict(request)==Verdict::SourceRetired,"withdrawal retires admitted report without another read");
 });
 run("deck-native-discovery-budget",discoveryTest::exercise);
 run("deck-discovery-reader",discoveryTest::discoveryReader);
 run("deck-candidate-selection",discoveryTest::candidateSelection);
 run("deck-scan-revocation",discoveryTest::scanRevocation);
 run("deck-discovery-queue-revision",discoveryTest::queueRevision);
 run("deck-discovery-power-handoff",discoveryTest::powerHandoff);
 run("deck-publication-during-completion",discoveryTest::publicationDuringCompletion);
 run("deck-selection-stability",exactTest::exercise);
 run("deck-full-target-handoff",[]{
  for(unsigned i=0;i<29;++i){
   reset();powerPort={};DeckFullTarget c;
   g_powerGeneration=c.power;g_xinputTopologyEpoch=c.g_xinputTopologyEpoch.load();
   g_xinputSlotIdentityEpoch=c.g_xinputSlotIdentityEpoch.load();
   unsigned binds=1,detaches=1,cycles=1;
   std::string expected="fresh-same-collection";
   switch(i){
    case 0:break;
    case 1:c.persona=c.configured=c.g_virtualStartProtection.persona="dualsense-edge";c.appearAt=3;break;
    case 2:c.detachedSignal=false;binds=detaches=0;expected="old-handle-still-live";break;
    case 3:c.closeOk=false;binds=detaches=0;expected="old-handle-close-failed";break;
    case 4:c.appearAt=999;binds=0;expected="physical-interface-not-returned";break;
    case 5:visibilityTest::devices.front().sourcePath="wrong";binds=0;expected="physical-identity-changed";break;
    case 6:c.stale=true;expected="fresh-neptune-report-missing";break;
    case 7:c.failFinal=true;expected="post-refresh-readback-unproven";break;
    case 8:c.g_inputHostSwitchRecoveryStartDeadline=c.clock+16;expected="start-retired";break;
    case 9:c.persona="steamdeck";binds=detaches=cycles=0;expected.clear();break;
    case 10:c.removeEvent=true;break;
    case 11:c.disconnectError=5;binds=detaches=0;expected="old-handle-still-live";break;
    case 12:witnessTest::valid=false;binds=detaches=cycles=0;expected="preflight-witness-unproven";break;
    case 13:witnessTest::ns::ambiguous=true;binds=detaches=cycles=0;expected="preflight-witness-unproven";break;
    case 14:c.retireProbe=true;binds=0;expected="physical-identity-changed";break;
    case 15:c.missBind=true;expected="fresh-neptune-report-missing";break;
    case 16:c.invalidateReadback=true;expected="post-refresh-readback-unproven";break;
    case 17:c.retireAfterReadback=true;expected="post-refresh-readback-unproven";break;
    case 18:c.retireAtSelection=true;expected="start-retired";break;
    case 19:c.changeAt=2;break;
    case 20:c.changeAt=3;break;
    default:c.reportFault=i-20;if(i<=26)expected="fresh-neptune-report-missing";break;
   }
   const bool ok=c.evaluate();
   check(ok==(i<2||i==10||i==19||i==20||i>=27)&&c.reason==expected,"full handoff result");
   check(!c.watching.load()&&witnessTest::clears==cycles&&witnessTest::closes==(i==9?0u:i==3?2u:1u),
         "real witness releases observation, file and acquired busy ticket");
   check(c.cycles==cycles&&c.binds==binds&&c.confirmCount==unsigned(ok),"no extra cycle, bind or confirmation");
   check(c.invalidations==detaches&&DeckFullTarget::neptuneShortcut::retires==detaches,"old input retired exactly on detach");
   check(c.closes==unsigned(c.probes>=c.appearAt)&&c.clock<=110+2515&&(!ok||c.confirmed==(c.changeAt?8u:7u)),"probe lifetime and wait bound");
   if(i>=21&&i<=26)check(c.captures==1&&ymcc::neptune_source::readCalls==c.pumps&&c.pumps>1,
                           "invalid publications never reach final visibility readback");
   if(i>=27)check(c.pumps==(i==27?4u:5u)&&c.captures==(i==27?2u:3u)&&ymcc::neptune_source::readCalls==3,
                  "transient invalid read or selection requires fresh publication");
   if(c.changeAt)check(c.pumps==(i==19?4u:6u)&&c.captures==(i==19?2u:3u),
                   "revision replacement needs two later samples and fresh selection");
   if(i>=14&&i<=18)check(c.captures==(i<16?1u:2u)&&!c.confirmed,"revoked stage cannot confirm isolation");
  }
 });
 run("deck-cycle-admission",[]{
  for(unsigned i=0;i<10;++i){
   DeckCycleGate c;
   unsigned polls=0,budget=0;std::string reason="refresh-not-confirmed";
   switch(i){
    case 0:c.witness.available=false;reason="preflight-witness-unproven";break;
    case 1:c.releaseAt=13;polls=12;reason="native-reader-retiring";break;
    case 2:c.releaseAt=12;polls=12;c.g_inputHostSwitchRecoveryStartDeadline=c.clock+61;budget=1;reason.clear();break;
    case 3:c.releaseAt=12;polls=12;c.g_inputHostSwitchRecoveryStartDeadline=c.clock+60;break;
    case 4:c.watching=false;break;
    case 5:c.ack=false;budget=75;break;
    case 6:c.g_virtualStartProtection.remainingMs=7000;budget=5000;reason.clear();break;
    case 7:c.configured=c.persona=c.g_virtualStartProtection.persona="dualsense-edge";budget=75;reason.clear();break;
    case 8:c.releaseAt=1;c.retirePower=true;polls=1;break;
    case 9:c.releaseAt=2;c.retirePower=true;polls=1;reason="native-reader-retiring";break;
   }
   const bool ok=c.evaluate();
   check(ok==reason.empty()&&c.reason==reason,"cycle admission reason");
   check(c.polls==polls&&c.clock==110+5*polls,"retirement polling budget");
   check(c.cycles==unsigned(budget!=0)&&c.budget==budget,"cycle uses remaining deadline once");
   check(c.g_hidHideVisibilityJournal.neptuneRefreshAcknowledged==ok&&c.witness.busy==(ok?42u:0u)&&
         (!budget||c.phaseSeen==(i==7?"neptune-ps5-hide":"neptune-elite-hide")),"ack only after matching cycle");
  }
 });
 run("deck-post-refresh-continuity",[]{
  for(unsigned i=0;i<12;++i){
   DeckContinuity c;
   unsigned captures=1;uint64_t expected=0;
   switch(i){
    case 0:expected=7;break;
    case 1:c.frames.resize(1);captures=0;break;
    case 2:c.frames[1].tick=101;captures=0;break;
    case 3:c.frames[1].tick=100;captures=0;break;
    case 4:c.frames[1].revision=8;captures=0;break;
    case 5:c.frames={{7,101},{8,102},{8,103}};DeckContinuity::ns::selected={8,103};expected=8;break;
    case 6:c.pipe=false;break;
    case 7:c.invalidateReadback=true;break;
    case 8:c.retireAfterReadback=true;break;
    case 9:DeckContinuity::ns::selected.revision=8;break;
    case 10:DeckContinuity::ns::exact=false;break;
    case 11:c.retireAtSelection=true;break;
   }
   check(c.evaluate()==(expected!=0),"continuity admission");
   check(c.confirmed==expected&&c.confirmCount==unsigned(expected!=0),"confirm only the selected revision once");
   check(c.captures==captures&&(!expected||c.reason=="fresh-same-collection"),"readback requires a later frame of one revision");
  }
 });
 run("deck-preflight-retained-reader",[]{
  for(unsigned i=0;i<14;++i){
   DeckPreflight g;
   const char* expected="physical-lease-held";unsigned pumps=1,sleeps=0,captures=1;bool accepted=false;
   switch(i){
    case 0:g.g_steamSettingsObserver.seen=0;expected="steam-not-observed";captures=pumps=0;accepted=true;break;
    case 1:g.ticket=0;expected="preflight-ticket-retired";captures=pumps=0;break;
    case 2:g.intent=4;expected="preflight-intent-retired";captures=pumps=0;break;
    case 3:g.lease.live=false;expected="preflight-power-retired";captures=pumps=0;break;
    case 4:g.g_inputHostPrepared=true;expected="preflight-host-or-deadline-retired";captures=pumps=0;break;
    case 5:g.pipe=false;expected="preflight-ownership-unproven";pumps=0;break;
    case 6:visibilityTest::g_hidHideVisibilityJournal.transactionId="old";expected="preflight-ownership-unproven";pumps=0;break;
    case 7:g.onlineAfter=17;expected="preflight-source-unproven";pumps=sleeps=16;break;
    case 8:g.onlineAfter=16;pumps=16;sleeps=15;accepted=true;break;
    case 9:g.revoke=true;expected="preflight-source-unproven";break;
    case 10:g.isolated=false;expected="reached-witness-boundary";break;
    case 11:g.g_inputHostSwitchRecoveryStartDeadline=g.clock+4;g.onlineAfter=17;pumps=16;expected="preflight-source-unproven";break;
    case 12:DeckPreflight::ns::keep=false;expected="preflight-source-unproven";break;
    case 13:DeckPreflight::ns::ready=true;pumps=0;accepted=true;break;
   }
   check(g.runGate()==accepted,"preflight admission");
   check(g.reason==expected,"preflight decision reason");
   check(g.pumps==pumps&&g.sleeps==sleeps&&g.captures==captures,"bounded offline pump and readback");
  }
 });
 run("deck-before-target-current",[]{
  DeckTargetGate open;
  check(open.remaining()==75,"unbounded switch still capped by protection");
  open.g_inputHostSwitchRecoveryStartDeadline=200;
  check(open.remaining()==75,"long deadline cannot extend protection");
  open.g_inputHostSwitchRecoveryStartDeadline=111;
  check(open.remaining()==1,"one millisecond left");
  open.clock=111;check(!open.remaining(),"deadline equality denies");
  open.clock=112;check(!open.remaining(),"expired deadline cannot wrap");
  for(unsigned i=0;i<27;++i){
   DeckTargetGate g;
   switch(i){
    case 0:g.requestPower=nullptr;break;
    case 1:g.lease.live=false;break;
    case 2:g.clock=99;break;
    case 3:g.ticket=g.g_virtualStartProtection.requestId=0;break;
    case 4:g.ticket++;break;
    case 5:g.g_virtualStartProtection.locked=false;break;
    case 6:g.g_virtualStartProtection.persona="dualsense-edge";break;
    case 7:g.g_inputHostVirtualIntentWriters=1;break;
    case 8:g.g_inputHostVirtualIntentRevision=4;break;
    case 9:g.configured="disabled";break;
    case 10:g.g_realStickTest.virtualTargetEnabled=false;break;
    case 11:g.g_inputHostHello=false;break;
    case 12:g.g_inputHostPrepared=true;break;
    case 13:g.g_inputHostPrepareMayHaveReachedHost=true;break;
    case 14:g.g_inputHostActive=true;break;
    case 15:g.g_inputHostEpoch++;break;
    case 16:g.livePower++;break;
    case 17:g.g_inputHostProcess=0;break;
    case 18:g.waitResult=0;break;
    case 19:g.waitResult=-1;break;
    case 20:g.g_inputHostPowerAdmissionRevoked=true;break;
    case 21:g.allowed=false;break;
    case 22:g.g_inputReady=false;break;
    case 23:g.g_inputCaptureStop=true;break;
    case 24:g.g_exitRequested=true;break;
    case 25:g.fence=true;break;
    case 26:g.g_externalPriorityVirtualSuspended=true;break;
   }
   check(g.remaining()==0,"pre-target handoff invalidation refuses refresh");
  }
 });
 run("deck-witness-handoff",[]{
  using namespace witnessTest;
  expectedPath=L"DECK";ns::ambiguous=false;ns::source=&deviceId;ns::sourcePath="deck";valid=true;error=0;clears=closes=0;
  {
   Witness w;w.busy=42;
   check(w.arm("DECK")&&watching.load()==&deviceId,"arm exact source with shared read only");
   removed(&otherId);check(!w.disconnected(),"unrelated removal preserves witness");
   error=5;check(!w.disconnected(),"access denied is not proof of removal");
   for(DWORD code:{ERROR_DEVICE_NOT_CONNECTED,ERROR_NO_SUCH_DEVICE,ERROR_DEVICE_REMOVED,ERROR_INVALID_HANDLE}){
    error=code;check(w.disconnected(),"terminal device error is disconnection evidence");
   }
   error=0;removed(&deviceId);check(w.disconnected(),"matching removal retires observation");
   failClose=true;check(!w.releaseFile()&&w.file==&fileId&&!clears,"failed close retains file for retry");
   failClose=false;
  }
  check(closes==2&&clears==1&&!watching.load(),"destructor retries close and returns busy ticket once");
  for(unsigned i=0;i<5;++i){
   ns::source=i==0?nullptr:&deviceId;ns::ambiguous=i==1;ns::sourcePath=i==2?"other":"deck";valid=i!=3;error=i==4?5:0;
   Witness w;
   check(!w.arm("DECK")&&!watching.load(),"missing or unverified source cannot arm");
  }
  check(closes==7&&clears==1,"all rejected opens released without spurious busy return");
 });
 run("deck-visibility-ownership",[]{
  using namespace visibilityTest;
  ns::fixtureDeck=true;
  auto& j=g_hidHideVisibilityJournal;
  const auto pad=j.physical;
  for(const auto& id:{pad.deviceInstanceId,pad.baseContainerDeviceInstanceId})
   j.hiddenByUs.emplace_back(id.begin(),id.end());
  HidHideVisibilitySnapshot ok;ok.hidden=j.hiddenByUs;
  check(owned(ok),"verified Deck child and root ownership");
  check(supportedTarget("elite")&&supportedTarget("dualsense-edge")&&!supportedTarget("steamdeck"),"target allowlist");
  for(unsigned i=0;i<27;++i){
   const auto saved=j;auto readback=ok;
   switch(i){
    case 0:j.active=false;break;
    case 1:j.physicalSources.clear();break;
    case 2:j.physicalSources.push_back(pad);break;
    case 3:j.transactionId="prior";break;
    case 4:j.physicalSources.front().sourcePath="other";break;
    case 5:j.hiddenByUs.pop_back();break;
    case 6:readback.valid=false;break;
    case 7:readback.cloaking=false;break;
    case 8:readback.inverseRaw="unknown";break;
    case 9:readback.applications.clear();break;
    case 10:readback.hidden.pop_back();break;
    case 11:readback.hidden.erase(readback.hidden.begin());break;
    case 12:ns::fixtureDeck=false;break;
    case 13:j.physical.resolved=false;break;
    case 14:++j.physical.vendorId;break;
    case 15:++j.physical.productId;break;
    case 16:--j.physical.usagePage;break;
    case 17:++j.physical.usage;break;
    case 18:j.physicalSources.front().deviceInstanceId+="X";break;
    case 19:j.physicalSources.front().baseContainerDeviceInstanceId+="X";break;
    case 20:j.physical.sourcePath.clear();j.physicalSources.front().sourcePath.clear();break;
    case 21:readback.inverseRaw="on";break;
    case 22:readback.applications={L"other-fixture.exe"};break;
    case 23:j.hiddenByUs.erase(j.hiddenByUs.begin());break;
    case 24:readback.hidden.front()+=L"X";break;
    case 25:case 26:{
     // Keep both identity copies and both lists consistent: only the prefix is wrong.
     auto& id=i==25?j.physical.deviceInstanceId:j.physical.baseContainerDeviceInstanceId;
     id[0]='X';j.physicalSources.front()=j.physical;
     j.hiddenByUs[i-25]=std::wstring(id.begin(),id.end());readback.hidden=j.hiddenByUs;
     break;
    }
   }
   check(!owned(readback),"incomplete visibility proof rejected");j=saved;ns::fixtureDeck=true;
  }
  devices.clear();check(!rediscovered(pad),"empty enumeration denied");
  devices={pad};devices.front().usage=2;check(!rediscovered(pad),"no matching collection denied");
  devices={pad};devices.front().sourcePath.clear();check(!rediscovered(pad),"missing path denied");
  devices.front().sourcePath="deck-path-other";check(!rediscovered(pad),"changed path denied");
  devices.push_back(pad);check(!rediscovered(pad),"later match cannot rescue conflicting path");
  std::reverse(devices.begin(),devices.end());check(!rediscovered(pad),"later conflict invalidates first match");
  devices={pad};devices[0].sourcePath="DECK-PATH";
  check(rediscovered(pad),"case-only path accepted");
  devices.push_back(pad);check(!rediscovered(pad),"duplicate collection denied");
  devices.back().usage=2;check(rediscovered(pad),"unrelated collection ignored");
  devices.front().resolved=false;check(!rediscovered(pad),"unresolved candidate denied");
  devices={pad};devices[0].deviceInstanceId+="X";check(!rediscovered(pad),"wrong child denied");
  devices={pad};devices[0].baseContainerDeviceInstanceId+="X";check(!rediscovered(pad),"wrong root denied");
  devices={pad};available=false;check(!rediscovered(pad),"failed enumeration cannot grant identity");available=true;
 });
 constexpr const char* bindCases[]={"deck-bind-ok","deck-bind-busy","deck-bind-power","deck-bind-open","deck-bind-event",
  "deck-bind-attributes","deck-bind-preparse","deck-bind-caps","deck-bind-vendor","deck-bind-product",
  "deck-bind-page","deck-bind-usage","deck-bind-size","deck-bind-flush","deck-bind-revoked"};
 for(unsigned mode=0;mode<15;++mode)run(bindCases[mode],[mode]{
  using namespace pumpTest;
  resetPump();work=mode==1;bindFault=mode;reader.io.buf.clear();
  const bool accepted=pumpTest::bind("deck",currentPowerGeneration()+(mode==2));
  check(accepted==(mode==0)&&reader.io.bound==accepted,"only exact collection binds");
  check(opens==unsigned(mode!=1&&mode!=2),"busy and stale power rejected before open");
  check(freed==unsigned(mode==0||mode>=7),"preparsed data released exactly once after successful acquisition");
  check(flushes==unsigned(mode==0||mode>=13),"only matching input queue flushed");
  check(closures==unsigned(mode>=4)&&work==(mode<2),"partial open closes and existing owner is untouched");
  check(!issuedCount&&(!accepted||(reader.io.buf.size()==65&&!pumpTest::bind("deck",reader.power)&&opens==1)),
        "bind allocates one report without polling or opening twice");
 });
 constexpr const char* retryCases[]={"deck-close-retry-device","deck-close-retry-event","deck-close-retry-both"};
 for(unsigned i=0;i<3;++i)run(retryCases[i],[i]{
  using namespace drainTest;
  resetClose();mode=0;
  deviceFailures=i==1?0:2;eventFailures=i==0?0:2;
  OemHidReadSession io;io.device=&device;io.ovEvent=&event;io.buf.resize(65);
  io.bound=true;io.readPending=true;io.readActionGeneration=88;io.ov.done=true;
  const auto buffer=io.buf.data();
  oemHidReadRequestClose(io,"deck");
  check(io.closing&&!io.readPending&&!io.bound&&cancels==1,"terminal read does not imply handles closed");
  check(logs.size()==2&&logs.back().at("status")=="drain-complete","no closed receipt before resource release");
  check(deviceAttempts==1&&eventAttempts==unsigned(i==1),"failed device close leaves event untouched");
  check(!oemHidReadCanBind(io,"deck")&&!oemHidReadCanBegin(io),"partial release prevents bind and read");
  check(io.buf.data()==buffer&&io.buf.size()==65&&io.readActionGeneration==88,"retain original session across close failures");
  if(i==2){
   for(unsigned retry=0;retry<2;++retry)
    check(!oemHidReadCanBind(io,"deck")&&deviceReleased&&!eventReleased&&io.buf.data()==buffer,
          "event retry cannot reopen or double close device");
  }
  check(oemHidReadCanBind(io,"deck")&&closed==2&&deviceReleased&&eventReleased,"retry completes both closes");
  check(deviceAttempts==deviceFailures+1&&eventAttempts==eventFailures+1&&cancels==1,"retry only outstanding handle");
  check(io.device==INVALID_HANDLE_VALUE&&!io.ovEvent&&io.buf.empty()&&!io.readActionGeneration&&
        !io.readCancelRequested&&!io.quarantined,"session cleared only on complete release");
  oemHidReadServiceClosing(io,"deck");
  check(logs.size()==3&&logs.back().at("status")=="closed"&&logs.back().at("resourceTerminal")==true&&
        logs.back().value("closedCancelGenerationV1",0ULL)==88,"exactly one resource close receipt");
 });
 // SD 20261225-225156, historical writer 38400 (not exporter 48396).
 // Replay the observed order; no inference of sub-millisecond timing.
 run("deck-cancel-missed-immediate-drain",[]{
  using namespace drainTest;
  resetClose();mode=2;
  OemHidReadSession io;io.device=&device;io.ovEvent=&event;io.buf.resize(65,0x7f);
  io.bound=true;io.readPending=true;io.readActionGeneration=111;io.ov.done=true;
  oemHidReadRequestClose(io,"neptune-cloaked");
  check(logs.size()==3&&cancels==1,"no retained notice between missed cancel and immediate terminal completion");
  check(logs[0].at("status")=="cancel-requested"&&logs[0].at("sent")==false&&
        logs[0].at("error")==1168&&logs[0].at("readGeneration")==111,"missed cancellation is not failed input");
  check(logs[1].at("status")=="drain-complete"&&logs[1].at("success")==true&&
        logs[1].at("error")==0&&logs[1].at("readGeneration")==111&&logs[1].at("lateBytesDiscarded")==65,
        "successful 65-byte late completion discarded before close");
  check(logs[2].at("status")=="closed"&&logs[2].at("readPending")==false&&
        logs[2].at("resourceTerminal")==true&&logs[2].value("closedCancelGenerationV1",0ULL)==111,
        "resource closed only after matching drain");
  check(logs[0].at("source")=="neptune-cloaked"&&logs[1].at("source")==logs[0].at("source")&&
        logs[2].at("source")==logs[0].at("source"),"same reader throughout");
  check(deviceReleased&&eventReleased&&io.buf.empty()&&!io.readPending&&!io.bound&&!io.closing,
        "neither late buffer nor old handles survive");
  check(oemHidReadCanBind(io,"neptune-cloaked")&&!oemHidReadCanBegin(io)&&logs.size()==3&&closed==2,
        "eligible to rebind but cannot read before new binding");
 });
 // SD 20261227: two distinct reads in writer 48396. Reuse the session
 // storage, not the handles or pending state of the preceding generation.
 run("deck-cancel-sent-immediate-abort",[]{
  using namespace drainTest;
  OemHidReadSession io;
  for(unsigned generation:{80u,89u}){
   resetClose();mode=1;
   check(oemHidReadCanBind(io,"neptune-cloaked")&&!oemHidReadCanBegin(io),"fresh session needs a binding");
   io.device=&device;io.ovEvent=&event;io.buf.resize(65,0x7f);
   io.bound=true;io.readPending=true;io.readActionGeneration=generation;io.ov.done=true;
   oemHidReadRequestClose(io,"neptune-cloaked");
   check(logs.size()==3&&cancels==1,"sent cancellation drains immediately");
   check(logs.at(0).at("status")=="cancel-requested"&&logs[0].at("sent")==true&&
         logs[0].at("error")==0&&logs[0].at("readGeneration")==generation,"accepted cancel belongs to this read");
   check(logs.at(1).at("status")=="drain-complete"&&logs[1].at("success")==false&&
         logs[1].at("error")==995&&logs[1].at("readGeneration")==generation&&logs[1].at("lateBytesDiscarded")==0,
         "aborted read cannot become a late 65-byte frame");
   check(logs.at(2).at("status")=="closed"&&logs[2].at("resourceTerminal")==true&&
         logs[2].at("readPending")==false&&logs[2].value("closedCancelGenerationV1",0ULL)==generation,
         "close follows matching terminal abort");
   check(deviceReleased&&eventReleased&&closed==2&&io.buf.empty()&&!io.readActionGeneration&&
         !io.readCancelRequested&&!io.readPending&&!io.bound&&!io.closing,"no state crosses generations");
   oemHidReadServiceClosing(io,"neptune-cloaked");
   check(cancels==1&&closed==2&&logs.size()==3,"repeated service is inert");
  }
 });
 constexpr const char* drainCases[]={"deck-drain-late-success","deck-drain-cancelled","deck-drain-cancel-missed","deck-drain-failed-observation"};
 for(unsigned i=0;i<4;++i)run(drainCases[i],[i]{
  using namespace drainTest;
  mode=i;resetClose();
  OemHidReadSession io;io.device=&device;io.ovEvent=&event;io.buf.resize(65);
  io.readPending=io.bound=true;io.readActionGeneration=77;
  const auto ptr=io.buf.data();
  oemHidReadRequestClose(io,"deck");
  check(!io.bound&&io.closing&&io.readPending&&cancels==1&&!closed,"cancel request is not completion");
  check(logs.front().at("sent")==bool(i!=2)&&io.quarantined==(i==3),"failed cancellation and observation differ");
  fakeTick+=kOemHidReadDrainNoticeMs-1;
  oemHidReadRequestClose(io,"deck");
  check(cancels==1&&io.quarantined==(i==3)&&!oemHidReadCanBegin(io),"no duplicate cancellation or reuse before notice");
  ++fakeTick;
  check(!oemHidReadCanBind(io,"deck")&&io.quarantined&&logs.size()==2,"notice does not release pending operation");
  check(logs.at(1).at("status")=="retained"&&logs[1].value("readGeneration",0ULL)==77&&
        logs[1].at("reason")== (i==3?"completion-observation-failed":"cancel-drain-notice")&&
        logs[1].at("readPending")==true&&logs[1].at("resourceTerminal")==false,
        "one nonterminal notice keeps original pending generation and cause");
  fakeTick+=5000;
  oemHidReadServiceClosing(io,"deck");
  check(io.buf.data()==ptr&&io.readPending&&!closed&&logs.size()==2,"retain buffer after long delay without duplicate notice");
  io.ov.done=true;
  check(oemHidReadCanBind(io,"deck")&&!io.readPending&&!io.closing&&closed==2&&io.buf.empty(),"terminal completion releases both handles");
  check(logs.size()==4&&logs[2].at("readGeneration")==77&&logs[2].at("lateBytesDiscarded")==unsigned(i==1?0:65),
        "late bytes discarded with original generation");
  oemHidReadServiceClosing(io,"deck");
  check(closed==2&&logs.size()==4&&!io.readActionGeneration,"terminal service is idempotent");
 });
 constexpr const char* completionCases[]={"deck-completion-timeout","deck-completion-bad-event",
  "deck-completion-signalled-incomplete","deck-completion-observation-error","deck-completion-cancelled",
  "deck-completion-slot-only","deck-completion-short"};
 for(unsigned mode=0;mode<7;++mode)run(completionCases[mode],[mode]{
  using namespace pumpTest;
  resetPump();work=false;asyncRead=true;deferClose=true;
  check(pumpTest::bind("deck",currentPowerGeneration()),"completion test bind");
  pump();
  check(issuedCount==1&&reader.io.readPending&&!state.source,"one outstanding request");
  waitResult=mode==1?WAIT_FAILED:(mode==2||mode==3)?WAIT_OBJECT_0:WAIT_TIMEOUT;
  terminal=mode>=4;
  completionError=mode==2?ERROR_IO_INCOMPLETE:mode==3?ERROR_INVALID_HANDLE:mode==4?995:0;
  if(mode==6)completionBytes=64;
  ++fakeTick;pump();
  check(taken==1&&resultQueries==unsigned(mode>=2),"nonblocking event and terminal probes");
  check(closures==unsigned(mode==1||mode==3||mode==4)&&reader.io.readPending==(mode!=4)&&
        issuedCount==(mode>=5?2u:1u),"only terminal success permits another issue");
  check(state.publishedRevision==unsigned(mode==5)&&state.latest.motion.sequence==unsigned(mode==5),
        "only full terminal sample published");
 });
 constexpr const char* yielding[]={"deck-yield-raw","deck-yield-ambiguous"};
 for(unsigned collision=0;collision<2;++collision)run(yielding[collision],[collision]{
  using namespace pumpTest;
  resetPump();work=false;
  check(pumpTest::bind("deck",currentPowerGeneration()),"reader binds before writer contention");
  std::unique_lock owner(neptuneIngress::writer);
  auto attempt=std::async(std::launch::async,[]{pump();});
  const bool returned=attempt.wait_for(std::chrono::seconds(2))==std::future_status::ready;
  owner.unlock();attempt.get();
  check(returned&&!issuedCount&&!closures&&!state.source,"busy writer skips pump without opening another read");
  pump();confirmIsolated(state.latest.revision);
  check(isolatedSource()&&issuedCount==8,"pump recovers after writer release");
  asyncRead=true;++fakeTick;pump();
  check(reader.io.readPending&&issuedCount==9,"old reader has an outstanding request");
  auto raw=state.latest;raw.tick=++fakeTick;raw.pad.quickAccess=true;
  state.deliver(&state.device,collision?"other":"deck",raw);
  // On collision the owner pointer remains until pump closes it. The
  // isolation flag describes the lease, not permission to use a sample.
  check(isolatedSource()==bool(collision)&&state.ambiguous==bool(collision),
        "only exact raw takeover transfers the reader lease before pump");
  const auto stamp=state.latest.tick;
  const auto published=state.publishedRevision.load();
  check(collision?(!stamp&&!published):(stamp==fakeTick&&published==2&&state.latest.pad.quickAccess),
        "handoff publishes only matching raw device");
  terminal=true;deferClose=true;pump();
  check(closures==1&&work&&reader.io.closing&&!taken&&issuedCount==9,
        "yield precedes consumption of a late reader completion");
  check(!isolatedSource()&&state.latest.tick==stamp&&state.publishedRevision==published&&
        ns::scheduled==collision&&neptuneShortcut::retired==collision,
        "invalidate only the conflicted reader, never the matching replacement");
  deferClose=false;pump();pump();
  check(!work&&serviced==1&&closures==1&&!taken&&issuedCount==9,"yield finishes once and stops polling");
  check(!state.ambiguous&&state.latest.tick==stamp&&state.publishedRevision==published&&
        state.source==(collision?nullptr:&state.device)&&ns::scheduled==collision&&neptuneShortcut::retired==collision,
        "service completion preserves exact handoff and leaves conflict unbound");
 });
 run("deck-reader-pump-backlog",[]{
  using namespace pumpTest;
  resetPump();work=false;
  check(pumpTest::bind("deck",currentPowerGeneration()),"bind seeds empty queue clock");flushes=0;
  fakeTick+=10;pump();
  check(issuedCount==8&&state.latest.motion.sequence==8,"one pump drains at most eight synchronous samples");
  check(state.latest.tick==fakeTick-10,"dequeue does not refresh sample age");
  asyncRead=true;immediate=true;terminal=true;
  fakeTick+=5;pump();
  check(issuedCount==12&&taken==4&&state.latest.motion.sequence==12,"immediate completions consume two iterations");
  check(state.latest.tick==fakeTick-15,"immediate completion cannot move freshness floor");
  immediate=false;terminal=false;fakeTick+=1;pump();
  check(reader.io.readPending&&reader.floor==fakeTick&&issuedCount==13,"genuinely pending read moves floor");
  fakeTick+=10;pump();
  check(taken==5&&issuedCount==13&&reader.floor==fakeTick-10,"pending probe never issues twice");
  terminal=true;fakeTick+=41;pump();
  check(flushes==1&&state.latest.motion.sequence==12&&!reader.io.readPending,"late terminal report flushed without publication");
  check(!closures&&reader.floor==fakeTick,"successful flush keeps reader open");
  terminal=false;pump();
  check(reader.io.readPending&&issuedCount==14,"post-flush read begins");
  fakeTick+=50;terminal=true;pump();
  check(state.latest.motion.sequence==14&&state.latest.tick==fakeTick-50&&flushes==1,
        "exact deadline accepted with original issue clock");
  ++g_xinputTopologyEpoch;++fakeTick;pump();
  check(reader.io.readPending&&issuedCount==15&&flushes==1,"new pending slot does not inherit previous completion");
  terminal=true;pump();
  check(flushes==2&&state.latest.motion.sequence==14&&reader.topology==g_xinputTopologyEpoch.load(),
        "topology change flushes pending report before rebinding");
  g_externalPriorityVirtualSuspended=true;pump();
  check(!work&&closures==1&&issuedCount==15,"external priority stops reading without another issue");
 });
 for(unsigned handed=0;handed<2;++handed)run(handed?"deck-close-handed-back":"deck-close-pending",[handed]{
  using namespace pumpTest;
  resetPump();deferClose=true;
  const auto retired=neptuneShortcut::retired;
  std::array<std::uint8_t,65> report{};
  report[1]=1;report[3]=9;report[5]=8;
  state.ingress(&state.readerToken,"deck",report.data(),1,1,static_cast<DWORD>(fakeTick));
  confirmIsolated(99);
  check(!isolatedSource(),"wrong revision cannot confirm isolation");
  confirmIsolated(1);
  check(isolatedSource(),"current reader confirms isolation");
  if(handed)state.ingress(&state.device,"deck",report.data(),1,1,static_cast<DWORD>(++fakeTick));
  check(!stop()&&work&&reader.io.closing&&closures==1&&!isolated,"pending close remains serviceable");
  check(handed?state.source==&state.device&&state.publishedRevision==2&&state.latest.tick==fakeTick:
        !state.source&&!state.publishedRevision&&!state.latest.tick,"invalidate only direct reader ownership");
  check(ns::scheduled==1-handed&&neptuneShortcut::retired-retired==1-handed,"retire shortcut and schedule slot four stop only for reader");
  check(!stop()&&serviced==1&&closures==1&&ns::scheduled==1-handed,"repeated stop services pending close without duplicate stop");
  deferClose=false;
  check(stop()&&!work&&stop()&&serviced==2&&closures==1&&ns::scheduled==1-handed,"terminal close is idempotent");
 });
 constexpr const char* staleCases[]={"deck-reader-cache","deck-reader-detach-before","deck-reader-detach-equal",
  "deck-reader-intent","deck-reader-topology","deck-reader-identity","deck-reader-power","deck-reader-suspend",
  "deck-reader-notify","deck-reader-pending","deck-reader-newer-publication"};
 for(unsigned mode=0;mode<11;++mode)run(staleCases[mode],[mode]{
  namespace deck=ymcc::neptune_source;
  deck::Handoff state;
  std::array<std::uint8_t,65> report{};
  report[1]=1;report[3]=9;report[5]=1;
  deck::publish();
  const auto original=deck::injected.publication;
  const auto send=[&](const auto& proof,uint64_t generation,uint64_t intent,unsigned topology,unsigned identity){
   state.ingress(&state.readerToken,"deck",report.data(),1,generation,static_cast<DWORD>(fakeTick),
                 &proof,intent,topology,identity);
  };
  const auto current=[&]{send(original,state.g_hidResolveCacheGeneration,g_inputHostVirtualIntentRevision.load(),
                              g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load());};
  current();
  const auto initial=state.latest.tick;
  check(initial==fakeTick&&state.publishedRevision==1,"reader publishes initial neutral report");
  ++fakeTick;report[5]=2;report[10]=0x20;
  auto stale=original;
  switch(mode){
   case 0:++state.g_hidResolveCacheGeneration;break;
   case 1:state.detachedAt=fakeTick+1;break;
   case 2:state.detachedAt=fakeTick;break;
   case 6:++stale.generation;break;
   case 7:++stale.suspendSerial;break;
   case 8:++stale.observedNotificationSequence;break;
   case 9:stale.flags|=ymcc::sleeppower::kNotificationPending;break;
   case 10:++stale.publicationRevision;break;
  }
  send(stale,1,g_inputHostVirtualIntentRevision.load()+(mode==3),
       g_xinputTopologyEpoch.load()+(mode==4),g_xinputSlotIdentityEpoch.load()+(mode==5));
  check(state.latest.tick==initial&&state.latest.motion.sequence==1,"late completion cannot replace previous report");
  check(!state.observedButtons&&!state.latest.pad.guide,"rejected Steam press produces no edge");
  check(state.motionEvidence.zero==1&&state.revision==1,"rejected report never advances motion accounting");
  fakeTick+=2;report[5]=3;report[10]=0;report[15]=4;current();
  check(state.latest.tick==fakeTick&&state.latest.motion.sequence==3&&state.motionEvidence.zero==2,
        "fresh read resumes publication");
  check(state.observedButtons==2&&state.latest.pad.quickAccess&&!state.latest.pad.guide,
        "fresh Quick Access never replays stale Steam");
 });
 constexpr const char* queueCases[]={"deck-queue-resume-before","deck-queue-resume-equal",
  "deck-queue-resume-after","deck-queue-deadline","deck-queue-expired","deck-queue-future",
  "deck-queue-wrap","deck-queue-bad-tail"};
 for(unsigned mode=0;mode<8;++mode)run(queueCases[mode],[mode]{
  using State=ymcc::neptune_source::Handoff;
  State state;
  if(mode==6)fakeTick=(1ull<<32)+10;
  const auto edge=fakeTick-20;
  state.g_lastPowerResumeCommitTick=mode<=2?edge:fakeTick-100;
  const ULONGLONG times[]={edge-1,edge,edge+1,fakeTick-50,fakeTick-51,fakeTick+1,fakeTick-15,fakeTick};
  const bool allowed=mode==2||mode==3||mode==6;
  std::array<std::uint8_t,130> reports{};
  for(unsigned offset:{0u,65u}){reports[offset+1]=1;reports[offset+3]=9;reports[offset+5]=offset?12:11;}
  if(mode==7)reports[65]=1;
  const auto retired=State::neptuneShortcut::retired;
  state.ingress(&state.device,"deck",reports.data(),2,1,static_cast<DWORD>(times[mode]));
  check((state.source==&state.device)==allowed,"queued Deck input respects resume and age gates");
  check(state.publishedRevision==(allowed?1u:0u),"invalid queue input cannot establish an owner");
  check(state.latest.tick==(allowed?times[mode]:0),"receipt reconstructs exact 64-bit tick across wrap");
  check(state.latest.motion.sequence==(allowed?12u:0u),"invalid tail never falls back to earlier packet");
  check(State::neptuneShortcut::retired-retired==unsigned(!allowed),"invalid queue input requests shortcut retirement once");
 });
 constexpr const char* handoffs[]={"deck-handoff-exact","deck-handoff-foreign","deck-handoff-competing"};
 for(unsigned mode=0;mode<3;++mode)run(handoffs[mode],[mode]{
  namespace deck=ymcc::neptune_source;
  deck::Handoff state;
  deck::injected.tick=fakeTick;deck::injected.pad.guide=true;deck::publish();
  auto sample=deck::injected;
  state.deliver(&state.readerToken,"hid-a",sample,&sample.publication);
  check(state.publishedRevision==1&&state.source==&state.readerToken,"reader initially owns publication");
  check(state.latest.pad.guide&&!state.latest.pad.quickAccess,"reader report decodes Steam only");
  ++sample.tick;sample.pad.guide=false;sample.pad.quickAccess=true;
  state.deliver(&state.device,mode==1?"hid-b":"HID-A",sample);
  if(mode==2)state.deliver(&state.other,"HID-A",sample);
  const bool accepted=mode==0;
  check(!state.latest.pad.guide&&state.latest.pad.quickAccess==accepted,"handoff drops old Steam and gates Quick Access");
  check(state.ambiguous!=accepted,"only exact reader-to-raw handoff is unambiguous");
  check(state.publishedRevision==(accepted?2u:0u),"handoff publishes fresh owner or withdraws");
  check(accepted?state.source==&state.device&&state.latest.tick==sample.tick:!state.latest.tick,
        "foreign collection cannot retain live report");
  ++sample.tick;state.deliver(&state.device,"HID-A",sample);
  check(accepted?state.latest.tick==sample.tick&&state.revision==2:
        state.ambiguous&&!state.latest.tick&&!state.publishedRevision,"stable owner advances, ambiguity remains fenced");
 });
 constexpr const char* batches[]={"deck-batch-single","deck-batch-zero","deck-batch-motion","deck-batch-invalid","deck-batch-mixed"};
 for(unsigned mode=0;mode<5;++mode)run(batches[mode],[mode]{
  namespace deck=ymcc::neptune_source;
  using namespace ymcc::neptune_input;
  using Batch=ZeroTailBatch;
  const Batch expected[]={Batch::Single,Batch::EarlierZero,Batch::EarlierMotion,Batch::EarlierInvalid,Batch::EarlierMotionInvalid};
  const bool moving=mode==2||mode==4,bad=mode>=3,tap=mode==1||moving;
  std::array<std::uint8_t,195> reports{};
  const unsigned count=1+unsigned(tap)+unsigned(bad);
  for(unsigned i=0;i<count;++i){
   auto p=reports.data()+65*i;p[1]=1;p[3]=9;p[5]=static_cast<std::uint8_t>(91+i);
  }
  if(tap){reports[11]=0x0a;if(moving)reports[31]=42;}
  if(bad)reports[65*(count-2)]=1;
  const auto tail=decodeWindowsInput(reports.data()+65*(count-1),65,65);
  check(bool(tail),"valid tail report");
  deck::fixtureDeck=true;auto& s=deck::injected;s.revision=901;s.tick=fakeTick;deck::publish();
  auto prev=s;--prev.tick;s.motion=motion(tail.input);s.pads=trackpads(tail.input);
  const auto previousReports=deck::padReports.load();
  const auto event=deck::observePadBatch(prev,s,reports.data(),count);
  deck::motionEvidence.note(prev,s);
  check(event.left==(tap?PadCue::Press:PadCue::None)&&event.right==PadCue::None,"short left click wins over release");
  check(deck::padReports.load()-previousReports==1u+unsigned(tap),"invalid earlier packets do not emit pad observations");
  check(s.motion.zeroTailBatch==expected[mode],"zero-tail classification");
  deck::MotionEvidence evidence;
  const auto copy=deck::projected::read(fakeTick,s.power,s.topology,s.identity,&evidence);
  check(evidence.batch.batches==unsigned(count>1)&&evidence.batch.earlierValid==unsigned(tap)&&
        evidence.batch.earlierInvalid==unsigned(bad),"batch counters classify only earlier reports");
  check(evidence.batch.earlierMotion==unsigned(moving)&&evidence.batch.motionBeforeZeroTail==unsigned(moving),"earlier motion accounted");
  check(evidence.zero==1&&evidence.zeroRun==1&&!evidence.nonzero,"only tail advances live motion counters");
  check(copy.tick==s.tick&&!copy.motion.observed&&copy.motion.sequence==90+count,"earlier gyro never replaces live tail");
  readXInputSlices();
  const auto& snap=g_inputCaptureGamepadSnapshot;
  check(snap.live&&!snap.neptunePads.left.touch&&!snap.neptunePads.left.press&&
        !snap.neptuneMotion.observed&&snap.neptuneMotion.zeroTailBatch==expected[mode],"neutral Deck tail reaches snapshot");
 });
 run("deck-feedback-contended",[]{
  namespace deck=ymcc::neptune_source;
  deck::fixtureDeck=true;deck::injected.revision=881;deck::injected.tick=fakeTick;deck::publish();
  const auto before=deck::feedbackToken();
  check(before.ready(),"feedback available before contention");
  std::unique_lock owner(deck::gate);
  auto request=std::async(std::launch::async,[]{return deck::feedbackToken();});
  const bool completed=request.wait_for(std::chrono::seconds(2))==std::future_status::ready;
  owner.unlock(); // release even if the implementation regresses to a blocking lock
  const auto busy=request.get();
  check(completed,"feedback request returns while another thread owns Deck state");
  check(busy==ymcc::touchhaptic::SourceToken{},"contention does not reuse a prior feedback token");
  check(deck::feedbackToken()==before,"unchanged source available after unlock");
  deck::publishedRevision=0;
  check(!deck::feedbackToken().ready(),"withdrawn source remains unavailable after unlock");
 });
 constexpr const char* freshness[]={"deck-cache-expired","deck-cache-future","deck-cache-zero-tick",
  "deck-cache-unpublished","deck-cache-revision","deck-cache-owner","deck-cache-topology",
  "deck-cache-identity","deck-cache-power","deck-cache-publication","deck-cache-ambiguous",
  "deck-cache-no-source","deck-cache-no-path"};
 for(unsigned mode=0;mode<13;++mode)run(freshness[mode],[mode]{
  using namespace ymcc::neptune_source;
  const auto expectedToken=[]{
   return ymcc::touchhaptic::SourceToken{ymcc::touchhaptic::Backend::Neptune,injected.revision,
     injected.identity,injected.power,4,injected.topology};
  };
  fixtureDeck=true;injected.revision=400+mode;injected.tick=fakeTick-maxAgeMs;
  injected.pad.buttons=0x2000;injected.pad.guide=true;injected.pads.right.touch=true;
  injected.motion.observed=true;injected.motion.sequence=71;injected.motion.gyro[1]=12.5f;
  publish();readXInputSlices();
  const auto& s=g_inputCaptureGamepadSnapshot;
  const auto preview=[](){return readMotionPreview(fakeTick,currentPowerGeneration());};
  const auto initial=preview();
  check(initial.tick==injected.tick&&initial.motion.observed&&initial.motion.sequence==71&&
        initial.motion.gyro[1]==12.5f,"preview preserves sensor clock and raw motion at deadline");
  const auto previousToken=feedbackToken();
  check(previousToken==expectedToken(),"Deck feedback binds the exact valid source at the deadline");
  check(s.live&&s.inputSource=="neptune-hid"&&s.pad.wButtons==0x2000&&s.specialXbox,"exact freshness boundary admitted");
  check(s.neptunePads.right.touch&&s.readStartedTick==injected.tick&&s.readCompletedTick==injected.tick,"snapshot preserves original Deck tick");
  ++fakeTick;
  if(mode)injected.tick=fakeTick;
  switch(mode){
   case 1:++injected.tick;break;
   case 2:injected.tick=0;break;
   case 3:publishedRevision=0;break;
   case 4:++publishedRevision;break;
   case 5:injected.revision=0;break;
   case 6:++injected.topology;break;
   case 7:++injected.identity;break;
   case 8:++injected.power;break;
   case 9:++injected.publication.publicationRevision;break;
   case 10:ambiguous=true;break;
   case 11:ymcc::neptune_source::source=false;break;
   case 12:sourcePath.clear();break;
  }
  readXInputSlices();
  check(!s.live&&!s.connectedMask&&zero(s.pad)&&!s.specialXbox,"invalid Deck sample cannot fall back to connected XInput");
  check(!s.neptuneRevision&&!s.neptuneTick&&!s.neptunePads.right.touch,"invalid report leaves no stale contact or clock");
  check(verdict(ticket())==Verdict::SourceUnavailable,"invalid Deck sample not offered to host");
  check(feedbackToken()==ymcc::touchhaptic::SourceToken{},"invalid Deck sample issues no feedback identity");
  const auto display=preview();
  // Topology and slot identity fence submission, not the onboard IMU preview.
  if(mode==6||mode==7){
   check(display.tick==injected.tick&&display.motion.sequence==71&&display.motion.gyro[1]==12.5f,
         "slot-only changes keep display motion without granting feedback");
  }else{
   check(!display.tick&&!display.motion.observed&&!display.motion.sequence&&!display.motion.gyro[1],
         "invalid raw report clears motion preview");
  }
  injected.motion={};injected.motion.sequence=72;
  ymcc::neptune_source::source=true;ambiguous=false;sourcePath="fixture";injected.tick=++fakeTick;
  injected.revision=500+mode;injected.pad.buttons=0x4000;injected.pad.guide=false;publish();readXInputSlices();
  const auto recovered=preview();
  check(recovered.tick==fakeTick&&recovered.motion.sequence==72&&!recovered.motion.observed&&
        !recovered.motion.gyro[1]&&s.neptuneMotion.sequence==72&&!s.neptuneMotion.observed,
        "fresh zero-motion report replaces previous sensor data in preview and input");
  const auto renewedToken=feedbackToken();
  check(renewedToken==expectedToken()&&renewedToken!=previousToken,"feedback token replaced after fresh publication");
  check(readCalls==3&&s.live&&s.neptuneRevision==injected.revision&&s.pad.wButtons==0x4000&&!s.specialXbox,"fresh publication restores new state only");
 });
 constexpr const char* attachCases[]={"deck-attach-host","deck-attach-power","deck-attach-source"};
 for(unsigned mode=0;mode<3;++mode)run(attachCases[mode],[mode]{
  using namespace ymcc::neptune_source;
  fixtureDeck=true;injected.revision=100+mode;injected.rawGeneration=7;
  injected.pad.buttons=0x4000;injected.pad.guide=true;injected.pad.quickAccess=true;
  injected.pads.left.touch=true;injected.pads.left.pressure=123;
  const auto& s=g_inputCaptureGamepadSnapshot;
  auto step=[&](unsigned lt,unsigned rt){
   fakeTick+=8;injected.tick=fakeTick;injected.pad.lt=lt;injected.pad.rt=rt;publish();
   readXInputSlices();
  };
  step(200,255);
  check(s.live&&s.inputSource=="neptune-hid"&&!s.connectedMask,"Deck HID instead of connected XInput");
  check(s.pad.wButtons==0x4000&&s.specialXbox&&s.neptuneQuickAccess,"attach preserves unrelated keys");
  check(s.neptunePads.left.touch&&s.neptunePads.left.pressure==123,"attach preserves pad surface");
  check(!s.pad.bLeftTrigger&&!s.pad.bRightTrigger&&injected.pad.rt==255,"attach masks held triggers without changing raw sample");
  step(0,255);step(180,255);
  check(s.pad.bLeftTrigger==180&&!s.pad.bRightTrigger,"left release does not arm held right trigger");
  step(180,0);step(180,230);
  check(s.pad.bLeftTrigger==180&&s.pad.bRightTrigger==230,"independent release restores both triggers");
  if(mode==0)++g_inputHostEpochMirror;
  if(mode==1)++g_powerGeneration;
  if(mode==2)++injected.revision;
  step(180,230);
  check(!s.pad.bLeftTrigger&&!s.pad.bRightTrigger,"ownership change quarantines both held triggers again");
  check(readCalls==6&&s.neptuneRevision==injected.revision,"one Deck sample per admitted read");
  g_externalPriorityVirtualSuspended=true;g_externalPrioritySourceMask=0;
  step(180,230);
  check(readCalls==6&&!s.live&&zero(s.pad)&&!s.neptunePads.left.touch,"external suspension blocks Deck fallback and stale touch");
 });
 constexpr const char* transitionCases[]={"deck-transition-expired","deck-transition-topology",
   "deck-transition-power","deck-transition-empty-mask","deck-transition-resumed-virtual"};
 for(unsigned mode=0;mode<5;++mode)run(transitionCases[mode],[mode]{
  ymcc::neptune_source::fixtureDeck=true;
  g_xinputKnownSlotMask=3;
  fakeApi[1]=fakeApi[0];fakeApi[1].pad.wButtons=0x2000;
  fakeApi[1].secret=YMCC_XINPUT_SPECIAL_XBOX;
  const auto& s=g_inputCaptureGamepadSnapshot;
  const auto grant=[]{
   g_externalPriorityVirtualSuspended=true;
   g_externalPrioritySourceTopology=g_xinputTopologyEpoch.load();
   g_externalPrioritySourcePower=currentPowerGeneration();
   g_externalPrioritySourceDeadline=fakeTick;
   g_externalPrioritySourceMask=2;
  };
  readXInputSlices();
  check(!s.live&&!s.connectedMask&&zero(s.pad),"Deck virtual starts without borrowed XInput");
  fakeTick+=8;grant();readXInputSlices();
  check(s.live&&s.primarySlot==1&&s.connectedMask==2,"external slot admitted at deadline");
  check(s.pad.wButtons==0x2000&&s.specialXbox,"external buttons and Guide stamped");
  fakeTick+=8;grant();
  if(mode==0)g_externalPrioritySourceDeadline=fakeTick-1;
  if(mode==1)++g_externalPrioritySourceTopology;
  if(mode==2)++g_externalPrioritySourcePower;
  if(mode==3)g_externalPrioritySourceMask=0;
  if(mode==4)g_externalPriorityVirtualSuspended=false;
  readXInputSlices();
  check(!s.live&&!s.connectedMask&&!g_xinputAdmittedMask,"expired or withdrawn external source excluded");
  check(canonicalCalls[1]==3&&ordinalCalls[1]==3&&g_xinputPads[1].wButtons==0x2000&&
        g_xinputSpecialButtons[1],"withdrawal is an admission decision, not a missing hardware sample");
  check(zero(s.pad)&&!s.specialXbox,"withdrawal clears both pad and Guide while still physically held");
  check(verdict(ticket())==Verdict::SourceUnavailable,"withdrawn external sample cannot feed virtual output");
  fakeTick+=8;grant();fakeApi[1].pad.wButtons=0x4000;fakeApi[1].secret=0;
  readXInputSlices();
  check(s.live&&s.connectedMask==2&&s.primarySlot==1,"fresh grant restores only external slot");
  check(s.pad.wButtons==0x4000&&!s.specialXbox,"renewal uses new input despite unchanged packet");
 });
 constexpr const char* priorityCases[]={"priority-suspended-empty","priority-suspended-external","priority-native-policy",
  "priority-policy-off","priority-configured-virtual","priority-native-expired"};
 for(unsigned mode=0;mode<6;++mode)run(priorityCases[mode],[mode]{
  readXInputSlices();
  check(g_inputCaptureGamepadSnapshot.live,"initial builtin source");
  fakeTick+=8;g_xinputKnownSlotMask=3;
  fakeApi[1]=fakeApi[0];fakeApi[1].pad.wButtons=0x2000;
  fixturePersonaDisabled=mode>=2&&mode!=4;
  g_realStickTest.virtualTargetEnabled=!fixturePersonaDisabled;
  g_externalPriorityPolicyEnabled=mode>=2&&mode!=3;
  g_externalPriorityVirtualSuspended=mode<2;
  g_externalPrioritySourceTopology=g_xinputTopologyEpoch.load();
  g_externalPrioritySourcePower=currentPowerGeneration();
  g_externalPrioritySourceDeadline=fakeTick-(mode==5);
  g_externalPrioritySourceMask=mode==0?0:2;
  check(externalPrioritySelectSource(mode==0||mode==5?0:2)==(mode<=2),"suspension and native-only selector");
  readXInputSlices();
  const DWORD expected=mode==0?0u:mode<=2?2u:3u;
  check(g_xinputAdmittedMask==expected,"priority admitted slots");
  const auto& sample=g_inputCaptureGamepadSnapshot;
  check(sample.connectedMask==expected&&sample.live==(expected!=0),"priority snapshot mask");
  check(expected==0?zero(sample.pad):expected==2?sample.pad.wButtons==0x2000&&sample.primarySlot==1:
      canonicalCalls[0]==2&&canonicalCalls[1]==1,"suspension never borrows builtin buttons");
 });
 constexpr const char* deckCases[]={"deck-virtual-excludes-xinput","deck-physical-only-xinput",
  "deck-external-deadline-inclusive","deck-external-expired","deck-external-old-topology",
  "deck-external-old-power","deck-external-wrong-slot"};
 for(unsigned mode=0;mode<7;++mode)run(deckCases[mode],[mode]{
  readXInputSlices();
  check(g_inputCaptureGamepadSnapshot.live&&g_inputCaptureGamepadSnapshot.pad.wButtons==0x1000,"seed previous XInput sample");
  fakeTick+=8;
  ymcc::neptune_source::fixtureDeck=true;
  g_realStickTest.virtualTargetEnabled=mode!=1;
  g_externalPriorityVirtualSuspended=mode>=2;
  g_externalPrioritySourceTopology=g_xinputTopologyEpoch.load()+(mode==4);
  g_externalPrioritySourcePower=currentPowerGeneration()+(mode==5);
  g_externalPrioritySourceDeadline=fakeTick-(mode==3);
  g_externalPrioritySourceMask=mode==6?2:1;
  fakeApi[0].pad.wButtons=0x2000;
  readXInputSlices();
  const bool admitted=mode==1||mode==2;
  const auto& sample=g_inputCaptureGamepadSnapshot;
  check(canonicalCalls[0]==2,"admission is independent of polling success");
  check(g_xinputAdmittedMask==(admitted?1u:0u),"Deck virtual ownership and external mask");
  check(sample.live==admitted&&sample.connectedMask==(admitted?1u:0u),"snapshot follows admitted mask");
  check(admitted?sample.pad.wButtons==0x2000:zero(sample.pad),"neither stale nor excluded XInput buttons escape");
 });
 run("same-packet-success-is-read-every-known-tick",[]{
  readXInputSlices();const auto first=g_inputCaptureGamepadSnapshot;check(first.live&&first.pad.wButtons==0x1000,"first live pad");
  fakeTick+=8;fakeApi[0].pad.wButtons=0x2000;readXInputSlices();
  check(canonicalCalls[0]==2&&ordinalCalls[0]==2,"each known tick must read both APIs");check(g_inputCaptureGamepadSnapshot.pad.wButtons==0x2000,"same packet must use actual second read");
  check(g_inputCaptureGamepadSnapshot.readAttemptSequence>first.readAttemptSequence,"new read attempt");check(verdict(ticket())==Verdict::Allowed,"current source allowed");
  check(inputHostFrameSubmissionSample(&g_inputCaptureGamepadSnapshot).routeKnown,"actual standard XInput binding is known");
  auto unbound=g_inputCaptureGamepadSnapshot;unbound.inputSource="fixture-unknown-source";
  check(!inputHostFrameSubmissionSample(&unbound).routeKnown,"unknown source cannot obtain standard binding");
  check(!inputHostFrameSubmissionSample(nullptr).routeKnown,"null source cannot obtain binding");
 });
 const auto seedSurfaces=[]{
  auto& s=g_inputCaptureGamepadSnapshot;
  s.neptunePads.left={true,true,11,-12,13};s.neptunePads.right=s.neptunePads.left;
  s.neptuneMotion.observed=true;s.neptuneMotion.sequence=7;s.neptuneRevision=3;
  s.neptuneQuickAccess=true;s.neptuneRear=1;s.neptuneRawGeneration=4;s.neptuneTick=8;
  s.sonyRevision=9;s.sonySurface.click=true;s.sonySurface.first.down=true;
  s.rogGuideOwned=true;s.summonPress=12;
 };
 const auto verifySurfaces=[]{
  const auto& s=g_inputCaptureGamepadSnapshot;
  const auto clean=[](const auto& p){return !p.touch&&!p.press&&!p.x&&!p.y&&!p.pressure;};
  check(clean(s.neptunePads.left)&&clean(s.neptunePads.right),"XInput clears prior Deck pad contacts and pressure");
  check(!s.neptuneMotion.observed&&!s.neptuneMotion.sequence&&!s.neptuneRevision&&!s.neptuneRawGeneration&&
        !s.neptuneQuickAccess&&!s.neptuneRear&&!s.neptuneTick,"XInput clears Deck motion and button provenance");
  check(!s.sonyRevision&&!s.sonySurface.click&&!s.sonySurface.first.down,"no stale Sony contact or click");
  check(!s.rogGuideOwned&&!s.summonPress,"no stale Guide or prior hold token before restamping");
 };
 run("same-packet-all-zero-success-is-valid",[&]{
  readXInputSlices();seedSurfaces();fakeTick+=8;fakeApi[0].pad={};readXInputSlices();verifySurfaces();
  check(canonicalCalls[0]==2,"zero sample must be read");check(g_inputCaptureGamepadSnapshot.live&&g_inputCaptureGamepadSnapshot.connectedMask==1,"zero does not disconnect");
  check(zero(g_inputCaptureGamepadSnapshot.pad)&&zero(g_xinputPads[0]),"zero state replaces buttons and axes");check(verdict(ticket())==Verdict::Allowed,"zero live source allowed");
 });
 run("connected-then-getstate-failure-does-not-reuse-buttons",[&]{
  fakeApi[0].secret=YMCC_XINPUT_SPECIAL_XBOX;readXInputSlices();check(g_inputCaptureGamepadSnapshot.pad.wButtons!=0,"seed live buttons");check(g_inputCaptureGamepadSnapshot.specialXbox,"Guide is captured with the successful GetState snapshot");
  seedSurfaces();fakeTick+=8;fakeApi[0].rc=ERROR_DEVICE_NOT_CONNECTED;readXInputSlices();verifySurfaces();
  check(canonicalCalls[0]==2&&ordinalCalls[0]==1,"failed canonical read cannot use ordinal");check(g_xinputKnownSlotMask==0&&g_xinputConnectedMask==0,"failure clears slot masks");
  check(zero(g_xinputPads[0])&&zero(g_inputCaptureGamepadSnapshot.pad),"failed API even writing old bytes must not publish them");
  check(!g_xinputSpecialButton&&!g_xinputSpecialButtons[0],"clear old special button");check(!g_inputCaptureGamepadSnapshot.specialXbox,"failed GetState also clears the captured Guide");check(!g_inputCaptureGamepadSnapshot.live&&g_inputCaptureGamepadSnapshot.inputSource=="none","no old source");
  check(!g_inputCaptureGamepadSnapshot.readContextStable,"disconnect dirties topology during read");check(verdict(ticket())==Verdict::SourceUnavailable,"failed source rejected");
 });
 run("undiscovered-slot-does-not-inherit-g-xinputPads",[]{
  g_xinputKnownSlotMask=0;g_xinputConnectedMask=15;g_xinputPads.fill(fakeApi[0].pad);g_xinputSpecialButtons.fill(true);g_xinputSpecialButton=true;
  g_inputCaptureGamepadSnapshot.physicalReaderPid=17;g_inputCaptureGamepadSnapshot.physicalReaderSequence=41;
  g_inputCaptureGamepadSnapshot.physicalReaderActualSlot=2;g_inputCaptureGamepadSnapshot.physicalReaderRawPad=fakeApi[0].pad;
  g_inputCaptureGamepadSnapshot.rogRawInputSubstitution=true;
  readXInputSlices();
  check(g_inputCaptureGamepadSnapshot.physicalReaderPid==0&&g_inputCaptureGamepadSnapshot.physicalReaderSequence==0&&g_inputCaptureGamepadSnapshot.physicalReaderActualSlot==4&&zero(g_inputCaptureGamepadSnapshot.physicalReaderRawPad)&&!g_inputCaptureGamepadSnapshot.rogRawInputSubstitution,"inactive reader/raw ports cannot preserve prior provenance");
  check(canonicalCalls==std::array<int,4>{},"unknown skipped outside discovery");check(g_xinputConnectedMask==0,"old connected mask cleared");
  check(std::all_of(g_xinputPads.begin(),g_xinputPads.end(),zero),"all cached pads cleared");check(zero(g_inputCaptureGamepadSnapshot.pad)&&!g_inputCaptureGamepadSnapshot.live,"no inherited buttons");
  check(g_inputCaptureGamepadSnapshot.readContextStable,"stable context alone does not imply live");check(verdict(ticket())==Verdict::SourceUnavailable,"unknown source rejected");
 });
 run("four-empty-slots-shared-deadline-and-disconnect-proof",[]{
  g_xinputKnownSlotMask=0;g_xinputVirtualEndpointProbed=0;fakeApi={};
  for(int round=1;round<=4;++round){
   fakeTick+=100;readXInputSlices();
   check(g_inputHostFallbackXinputRead.discoveryPass&&g_inputHostFallbackXinputRead.disconnectedMask==15,"require four explicit disconnects");
   check(!g_inputCaptureGamepadSnapshot.live&&zero(g_inputCaptureGamepadSnapshot.pad),"empty scan cannot publish input");
   readXInputSlices();
   check(!g_inputHostFallbackXinputRead.discoveryPass&&!g_inputHostFallbackXinputRead.disconnectedMask,"no re-use of negative sample");
   check(canonicalCalls==std::array<int,4>{round,round,round,round}&&ordinalCalls==std::array<int,4>{},"one probe per slot per round");
  }
 });
 for(unsigned slot=1;slot<4;++slot)run(slot==1?"late-slot-1":slot==2?"late-slot-2":"late-slot-3",[=]{
  g_xinputKnownSlotMask=0;g_xinputVirtualEndpointProbed=0;fakeApi={};
  fakeTick+=100;readXInputSlices();
  fakeApi[slot].rc=ERROR_SUCCESS;fakeApi[slot].pad.wButtons=0x1000;fakeApi[slot].secret=YMCC_XINPUT_SPECIAL_XBOX;
  fakeTick+=100;readXInputSlices();
  check(g_xinputConnectedMask==(1u<<slot)&&g_inputCaptureGamepadSnapshot.live,"nonzero first connection with no prior event");
  check(g_inputCaptureGamepadSnapshot.pad.wButtons==0x1000&&g_xinputSpecialButtons[slot],"canonical and Guide observations");
  check(g_inputHostFallbackXinputRead.disconnectedMask==(15u^(1u<<slot)),"do not reuse previous disconnect");
  fakeApi[slot].pad={};fakeApi[slot].secret=0;++fakeTick;readXInputSlices();
  check(canonicalCalls[slot]==3&&ordinalCalls[slot]==2,"connected slot sampled before next discovery");
  check(zero(g_inputCaptureGamepadSnapshot.pad)&&!g_xinputSpecialButtons[slot],"next release delivered");
 });
 run("unknown-slot-discovery-at-100ms-control",[]{
  g_xinputKnownSlotMask=0;fakeTick+=99;readXInputSlices();check(canonicalCalls[0]==0,"99ms does not probe unknown");
  ++fakeTick;readXInputSlices();check(canonicalCalls==std::array<int,4>{1,1,1,1},"100ms probes all unknown slots");
  check(g_xinputKnownSlotMask==1&&g_inputCaptureGamepadSnapshot.live,"discovered success becomes live");check(verdict(ticket())==Verdict::Allowed,"discovered current source allowed");
 });
 for(bool boundary:{false,true})run(boundary?"boundary-discovery-control":"dirty-discovery-control",[=]{
  g_xinputKnownSlotMask=0;g_xinputVirtualEndpointProbed=0;if(boundary)g_xinputSlotFullScanOnce=true;else xinputSlotsMarkDiscoveryDirty();
  const auto topology=g_xinputTopologyEpoch.load();readXInputSlices();check(canonicalCalls==std::array<int,4>{1,1,1,1},"discovery probes all slots");
  check(!g_xinputSlotFullScanOnce.load()&&!g_xinputDiscoveryDirty.load(),"one pending event consumed exactly once");
  check(g_inputCaptureGamepadSnapshot.readTopologyGeneration==topology&&g_inputCaptureGamepadSnapshot.readContextStable,"generation sampled after prior event");
  check(verdict(ticket())==Verdict::Allowed,"new discovery read allowed");
 });
 run("getstate-success-with-unresolved-identity-is-not-authorized",[]{
  g_xinputKnownSlotMask=0;g_xinputVirtualEndpointProbed=0;g_xinputDiscoveryDirty=true;fakePathReadable=false;readXInputSlices();
  check(g_xinputConnectedMask==1&&!zero(g_xinputPads[0]),"transport read can succeed");check(g_xinputSlotUnknownMask==1,"actual identity branch records Unknown");
  check(!g_inputCaptureGamepadSnapshot.live&&zero(g_inputCaptureGamepadSnapshot.pad),"unknown identity excluded from physical source");check(verdict(ticket())==Verdict::SourceUnavailable,"success alone grants no source");
 });
 run("ordinal-failure-clears-old-special-with-canonical-live",[]{
  fakeApi[0].secret=YMCC_XINPUT_SPECIAL_XBOX;readXInputSlices();check(g_xinputSpecialButton,"seed special");
  fakeTick+=8;fakeApi[0].secretRc=ERROR_DEVICE_NOT_CONNECTED;readXInputSlices();check(!g_xinputSpecialButton&&g_inputCaptureGamepadSnapshot.live,"ordinal failure cannot retain special or disconnect canonical");
  check(g_inputCaptureGamepadSnapshot.pad.wButtons==0x1000,"ordinal must not overwrite canonical buttons");
 });
 for(int generation=0;generation<3;++generation){
  const char* duringNames[]={"power-changes-during-getstate","topology-changes-during-getstate","identity-changes-during-getstate"};
  run(duringNames[generation],[=]{
   const auto t=ticket();duringCanonical=[=](DWORD i){if(i==0){if(generation==0)++g_powerGeneration;else if(generation==1)++g_xinputTopologyEpoch;else ++g_xinputSlotIdentityEpoch;}};
   readXInputSlices();check(g_inputCaptureGamepadSnapshot.live,"API result may be live despite context change");check(!g_inputCaptureGamepadSnapshot.readContextStable,"read-after check must close window");
   check(g_inputCaptureGamepadSnapshot.readPowerGeneration==10&&g_inputCaptureGamepadSnapshot.readTopologyGeneration==20&&g_inputCaptureGamepadSnapshot.readIdentityGeneration==30,"read-start generations retained");
   check(verdict(t)==(generation==0?Verdict::PowerChanged:Verdict::SourceRetired),"preexisting ticket rejected");check(verdict(ticket())==Verdict::SourceRetired,"fresh ticket cannot relabel old read");
  });
  const char* afterNames[]={"power-changes-after-read-before-submit","topology-changes-after-read-before-submit","identity-changes-after-read-before-submit"};
  run(afterNames[generation],[=]{
   readXInputSlices();const auto t=ticket();if(generation==0)++g_powerGeneration;else if(generation==1)++g_xinputTopologyEpoch;else ++g_xinputSlotIdentityEpoch;
   check(g_inputCaptureGamepadSnapshot.readContextStable,"completed flag is historical");check(verdict(t)==(generation==0?Verdict::PowerChanged:Verdict::SourceRetired),"submission rechecks generations");
   check(verdict(ticket())==Verdict::SourceRetired,"new ticket cannot reuse old read in new context");
  });
 }
 run("wake-new-generation-requires-and-allows-new-read",[]{
  readXInputSlices();++g_powerGeneration;++g_xinputSlotIdentityEpoch;xinputSlotsMarkDiscoveryDirty();g_powerLifecycle=PowerLifecycle::Resuming;fakeKeepDuringStandby=true;
  check(verdict(ticket())==Verdict::SourceRetired,"old ready read retired on wake");fakeTick+=8;fakeApi[0].pad.wButtons=0x2000;readXInputSlices();
  check(canonicalCalls[0]==2&&g_inputCaptureGamepadSnapshot.pad.wButtons==0x2000,"wake requires actual new read");check(g_inputCaptureGamepadSnapshot.readPowerGeneration==11&&g_inputCaptureGamepadSnapshot.readIdentityGeneration==31,"wake read records new generations");
  check(g_inputCaptureGamepadSnapshot.readContextStable&&verdict(ticket())==Verdict::Allowed,"fresh authorized wake read allowed");
 });
 for(const auto phase:{PowerLifecycle::Suspending,PowerLifecycle::Suspended,PowerLifecycle::Resuming}){
  const char* label=phase==PowerLifecycle::Suspending?"suspending-stable-generation-is-power-blocked":phase==PowerLifecycle::Suspended?"suspended-stable-generation-is-power-blocked":"resuming-without-standby-policy-is-power-blocked";
  run(label,[=]{g_powerLifecycle=phase;readXInputSlices();check(g_inputCaptureGamepadSnapshot.readContextStable&&g_inputCaptureGamepadSnapshot.live,"read state and authorization are separate");
   check(!sgVirtualWriterAllowedNow(),"phase policy closes writer");check(verdict(ticket())==Verdict::PowerUnavailable,"closed phase rejects live frame");check(verdict(ticket(true))==Verdict::PowerUnavailable,"closed phase also rejects neutral ticket");});
 }
 run("resuming-standby-policy-current-read-control",[]{g_powerLifecycle=PowerLifecycle::Resuming;fakeKeepDuringStandby=true;readXInputSlices();check(sgVirtualWriterAllowedNow(),"actual resume policy permits writer");check(verdict(ticket())==Verdict::Allowed,"authorized current resume read allowed");});
 run("resuming-standby-policy-with-revoked-admission",[]{g_powerLifecycle=PowerLifecycle::Resuming;fakeKeepDuringStandby=true;g_inputHostPowerAdmissionRevoked=true;readXInputSlices();check(g_inputCaptureGamepadSnapshot.readContextStable,"unchanged generations");check(verdict(ticket())==Verdict::PowerUnavailable,"revoked admission closes ticket despite allowed phase");});
 run("ready-input-not-ready-is-power-blocked",[]{g_inputReady=false;readXInputSlices();check(g_inputCaptureGamepadSnapshot.readContextStable,"stable read");check(verdict(ticket())==Verdict::PowerUnavailable,"input ready independently required");});
 run("source-window-age-boundary-is-1500ms-inclusive",[]{readXInputSlices();const auto t=ticket();fakeTick+=1500;check(verdict(t)==Verdict::Allowed,"1500ms boundary");++fakeTick;check(verdict(t)==Verdict::SourceRetired,"1501ms expires old read");});
 run("neutral-cleanup-does-not-authorize-retired-live-source",[]{readXInputSlices();++g_xinputSlotIdentityEpoch;check(verdict(ticket())==Verdict::SourceRetired,"live retired");check(verdict(ticket(true))==Verdict::Allowed,"same-target authorized neutral cleanup is intentional");g_inputHostPowerAdmissionRevoked=true;check(verdict(ticket(true))==Verdict::PowerUnavailable,"neutral never bypasses revoked power admission");});
 unsigned failed=0;for(const auto& row:rows)if(!row.at("passed").get<bool>())++failed;
 std::cout<<json({{"passed",failed==0},{"caseCount",rows.size()},{"checks",checks},{"failedCases",failed},{"readCount",totalReads},{"canonicalCalls",totalCanonical},{"ordinalCalls",totalOrdinal},{"cases",rows}}).dump(2)<<'\n';
 return failed?1:0;
}
