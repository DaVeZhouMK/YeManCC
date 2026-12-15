// Included by the Windows Port fixture. The cached descriptor and the
// GetData leaf represent the selected Raw collection; no real devices are used.
using Sample=ymcc::commonhid::Sample;
enum class YmccFamily {Other,Gpd};
static struct {YmccFamily family=YmccFamily::Gpd;std::string_view deviceClass="HandheldCompanion.Devices.GPDWin5";} g_machineIdentity;
static std::atomic<bool> g_inputHostMatchedSteamDeck{false};
static std::atomic<bool> g_inputHostRequestedPersonaMatchesBound{false};
static bool domainLogEnabled(const char*){return true;}
namespace ymccCommonHid {
using ::pendingIsolationReader::Epoch;
using ::pendingIsolationReader::Sample;
using ::pendingIsolationReader::uiRetirementPending;
namespace isolationDirect=::pendingIsolationReader;
static std::uint64_t sequence=0,registrationGeneration=1,registrationFloor=0,epochStarted=0;
static Epoch cacheEpoch;
static ymcc::sleeppower::SharedPowerV1 rawCachePower, rawReportPower;
static HANDLE boundDevice=nullptr;
#include "common-device.inc"
static std::unordered_map<HANDLE,Device> devices;
static Device inspect(HANDLE,const std::wstring&,unsigned){throw std::runtime_error("unexpected uncached Raw device");}
#include "common-pipeline.inc"
// Business assertions use actual selection; the throttled read log is excluded.
static void observeRead(ReadObservation,const Epoch&,bool,bool,bool,bool,const EligibilityEvidence*) noexcept {}
}
#define GetTickCount64 fixtureTick
#include "common-raw-fence.inc"
namespace ymccCommonHid {
#include "common-read.inc"
}
#undef GetTickCount64
#include "handoff.inc"

static NTSTATUS WINAPI rawBatchData(HIDP_REPORT_TYPE,PHIDP_DATA data,PULONG count,
    PHIDP_PREPARSED_DATA,PCHAR report,ULONG bytes) {
    if(bytes!=15 || *count!=16)return HIDP_STATUS_INVALID_REPORT_LENGTH;
    for(USHORT i=0;i<6;++i){data[i]={};data[i].DataIndex=10+i;data[i].RawValue=i==5?0:32768;}
    if(report[1]){data[6]={};data[6].DataIndex=0;data[6].On=TRUE;}
    *count=report[1]?7:6;
    return HIDP_STATUS_SUCCESS;
}
static bool g_bClosePending=false,g_gamepadReleaseBarrierLogged=false;
static WORD g_prevW=0;
static XINPUT_GAMEPAD g_prevPad{};
static std::vector<WORD> rawBatchAdmitted;
static unsigned rawBatchEvaluations=0;
static bool revokeOnRawBatchEvaluation=false;
static bool advanceNotificationOnRawBatchEvaluation=false;
static void suspendDefaultSummon(){} // No shortcut state in this projection.
#define GetTickCount64 fixtureTick
#define GetMessageTime fixtureTick
#define HidP_GetData rawBatchData
namespace ymccCommonHid {
#include "common-capture.inc"
}
#undef HidP_GetData
#undef GetMessageTime
#undef GetTickCount64
#include "common-release-barrier.inc"

static void ymccCommonHid::gamepadEval(){
    ++rawBatchEvaluations;
    if (std::exchange(advanceNotificationOnRawBatchEvaluation,false)) {
        ++backgroundUiPower.observedNotificationSequence;
    }
    if(std::exchange(revokeOnRawBatchEvaluation,false))g_controllerIsolationHidPermit.store(nullptr);
    std::lock_guard lock(g_gamepadReadMx);
    CommonControllerHidRead receipt;
    g_curPad={}; // The original XInput read is neutral in this interleaving.
    commonControllerHidRead(g_curPad,receipt,true,true);
    g_curW=g_curPad.wButtons;
    commonControllerHidUiHandoff();
    BackgroundControllerUiScope backgroundUi(!receipt.isolationSharedRead);
    evaluateRawBatchReleaseGuard();
}

static void checkRawBatchRetirement(){
    namespace hw=::isolationPortTest;
    namespace raw=ymccCommonHid;
    hw::reset();
    const auto source=hw::key();
    hw::prepareTopology(source);
    const auto slot=seedActualIsolationSlot(source);
    const auto tick=[&]{hw::io.tick=++clockTick;};
    const auto capture=[&](std::initializer_list<bool> reports){
        constexpr auto offset=offsetof(RAWINPUT,data)+offsetof(RAWHID,bRawData);
        std::vector<BYTE> memory(offset+reports.size()*15,0);
        auto* packet=reinterpret_cast<RAWINPUT*>(memory.data());
        packet->header={RIM_TYPEHID,static_cast<DWORD>(memory.size()),raw::boundDevice,0};
        packet->data.hid.dwSizeHid=15;
        packet->data.hid.dwCount=static_cast<DWORD>(reports.size());
        unsigned i=0;for(bool down:reports)packet->data.hid.bRawData[15*i++ + 1]=down?1:0;
        return raw::commonControllerHidCapture(packet,static_cast<UINT>(memory.size()));
    };
    raw::Device device;
    device.ready=true;device.maxData=16;device.preparsed.resize(8);
    device.info.hid.dwVendorId=0x045e;device.info.hid.dwProductId=0x028e;
    device.caps.UsagePage=1;device.caps.Usage=5;device.caps.InputReportByteLength=15;
    device.caps.NumberInputDataIndices=16;device.caps.NumberLinkCollectionNodes=4;
    device.caps.NumberInputValueCaps=6;device.caps.NumberInputButtonCaps=1;
    ymcc::controllerhid::ButtonCaps button;
    button.page=9;button.usageFirst=1;button.usageLast=10;button.dataFirst=0;button.dataLast=9;
    button.isRange=button.isAbsolute=true;device.buttons.push_back(button);
    constexpr unsigned usages[]={0x30,0x31,0x33,0x34,0x32,0x39};
    for(unsigned i=0;i<6;++i){
        ymcc::controllerhid::ValueCaps v;
        v.page=1;v.usageFirst=v.usageLast=usages[i];v.dataFirst=v.dataLast=10+i;
        v.linkCollection=i<2?1:i<4?2:i==4?3:0;
        v.bitSize=i==5?4:16;v.reportCount=1;v.logicalMin=i==5?1:0;v.logicalMax=i==5?8:65535;
        v.isAbsolute=true;device.values.push_back(v);
    }
    device.reportLayout=ymcc::controllerhid::PreparedLayout::prepare(device.descriptor());
    check(device.reportLayout.profile()!=ymcc::controllerhid::Profile::Unknown,"Raw test descriptor satisfies the production decoder");
    raw::boundDevice=reinterpret_cast<HANDLE>(std::uintptr_t{7});
    raw::cacheEpoch=slot;
    raw::rawCachePower=g_inputCaptureGamepadSnapshot.sharedPower;
    raw::devices.emplace(raw::boundDevice,std::move(device));
    fse=true;g_gameOverlay.shown=true;

    tick();check(capture({true,false}) && rawBatchEvaluations==2 &&
        rawBatchAdmitted==std::vector<WORD>{XINPUT_GAMEPAD_A,0} && !hw::io.readOpens,
        "without a permit an ordinary complete Raw batch keeps DOWN and UP in order");
    const auto permit=std::make_shared<Permit>(Permit{power,g_msiNativeForegroundEdge.load(),
        source.root,source.preferredPath,g_sharedPowerSuspendSerial.load()});
    g_controllerIsolationHidPermit.store(permit);
    tick();raw::gamepadEval();
    check(hw::io.pending && hw::io.readOpens==1,"the admitted exact port waits for its own first input");
    hw::complete(true);tick();raw::gamepadEval();
    check(lane.hasSample() && rawBatchAdmitted.back()==XINPUT_GAMEPAD_A,"actual isolation decoder publishes DOWN before retirement");
    check(!g_inputReleaseRequired,"stable admitted DOWN has not armed the release guard");

    const auto before=rawBatchEvaluations;
    const auto seq=raw::sequence;
    rawBatchAdmitted.clear();
    revokeOnRawBatchEvaluation=true;
    tick();check(capture({false,true}),"retiring Raw batch remains claimed by Common, with no fallback replay");
    check(rawBatchAdmitted.empty(),"retired Raw batch suffix published an actionable DOWN after real native neutral");
    check(rawBatchEvaluations==before+1 && raw::sequence==seq+1 && !raw::lane.hasSample() && !ymccBackgroundUi::lane.hasSample(),
        "the retirement stops only the unprocessed reports and neither lane retains the old sample");
    check(!g_inputReleaseRequired && g_gamepadAxisNeutralAdmissionRequired && hw::io.cancels==1 && hw::io.pending,
        "the retiring evaluation consumes its original neutral handoff and keeps cancellation debt");

    // Same tick, separate packet: retiring a batch is not a time-based ban.
    check(capture({true,false}) && rawBatchEvaluations==before+3 &&
        rawBatchAdmitted==std::vector<WORD>{XINPUT_GAMEPAD_A,0} && hw::io.readOpens==1,
        "a separate fresh Raw packet can deliver both edges without extra I/O or a cooldown");
    hw::complete(false,false,0);tick();raw::gamepadEval();
    hw::assertReturned(reader.port());

    // A same-generation public notification can arrive inside an evaluator
    // without any port retirement or dispatch-generation change.
    const auto evaluationsBeforeNotification=rawBatchEvaluations;
    const auto sequenceBeforeNotification=raw::sequence;
    rawBatchAdmitted.clear();
    advanceNotificationOnRawBatchEvaluation=true;
    tick();
    check(capture({false,true}),"common lane claims a batch interrupted by a shared notification");
    check(rawBatchEvaluations==evaluationsBeforeNotification+1 && raw::sequence==sequenceBeforeNotification+1,
        "same-generation notification drops the unprocessed Raw suffix");
    check(!raw::lane.hasSample() && std::all_of(rawBatchAdmitted.begin(),rawBatchAdmitted.end(),
        [](WORD buttons){return buttons==0;}),
        "interrupted Raw input cannot publish a new DOWN");
}
