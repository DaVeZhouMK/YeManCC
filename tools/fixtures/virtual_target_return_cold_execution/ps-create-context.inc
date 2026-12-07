#include "ps_endpoint_ownership.h"

// Only environment observations are supplied here. Reservation and receipt
// consumers are projected from the actual runtime, including real Session IO.
namespace {
using json=nlohmann::json;
namespace fspath=std::filesystem;
static auto g_inputHostProcess=GetCurrentProcess();
static ymcc::psEndpointOwnership::State g_psEndpointOwnership;
static std::atomic<std::uint64_t> g_inputHostVirtualIntentRevision{1};
static std::uint64_t fixtureCreatePower=1,fixtureCreateClock=0;
static bool fixtureCreateCurrent=true,fixtureCreateHostLive=true;
static std::wstring fixtureCreateRecordPath;
static std::optional<tr::Origin> fixtureCreateOwner;
static unsigned fixtureCreateReads=0;
static const struct {bool ownedByCurrentThread()const{return true;}} g_inputHostMx;
enum class YmccFamily { Unknown, Gpd };
static struct {
    bool resolved=true;
    YmccFamily family=YmccFamily::Gpd;
    std::string deviceClass="HandheldCompanion.Devices.GPDWin5",product="G1618-05";
} g_machineIdentity;
static bool nativeForegroundIsExactWin5(){return g_machineIdentity.resolved &&
    g_machineIdentity.family==YmccFamily::Gpd && g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5";}
static std::wstring inputHostTargetReturnRecordPath(){return fixtureCreateRecordPath;}
static std::string inputHostTargetReturnMachineBinding(){return strong;}
static std::uint64_t currentPowerGeneration(){return fixtureCreatePower;}
static ScopedPairReader fixturePsCreateReader(){++fixtureCreateReads;return {};}
static DWORD fixtureCreateHostWait(HANDLE,DWORD){return fixtureCreateHostLive?WAIT_TIMEOUT:WAIT_OBJECT_0;}
}

namespace ymcc::inputHost::targetReturnRuntime {
namespace duty=ymcc::targetReturn;
#include "ps-create-state.inc"
static State state;
static bool contextCurrent(){return fixtureCreateCurrent;}
static void note(const char*,const char*,const duty::Origin* = nullptr){}
static std::optional<duty::Origin> currentOwner(){return fixtureCreateOwner;}
static std::uint64_t psWallTime100ns(){return fixtureCreateClock;}
#include "ps-cold-model.inc"
#include "ps-create-reservation.inc"
}

#define WaitForSingleObject fixtureCreateHostWait
#include "ps-create-entry.inc"
#undef WaitForSingleObject
