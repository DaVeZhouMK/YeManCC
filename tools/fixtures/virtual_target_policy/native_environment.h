#pragma once
#include <memory>
#include <optional>
#include "virtual_output_status.h"
#include "desktop_mouse_deck_proof.h"
#include "../capabilities/HcOemInputCapabilityBinding.h"

using DesktopMouseDeckChange=ymcc::desktopMouse::DeckProof::Change;
static ymcc::desktopMouse::DeckProof g_desktopMouseDeckProof;

// No power changes, maintenance, takeover or borrowed MSI reader in this
// target-admission fixture. Every eligible start must reach the boundary.
namespace ymcc::inputHost::sharedPower {
enum class Use {Lifecycle};
struct Scope {
    static auto create(auto, int, bool, Use) { return std::make_shared<Scope>(); }
    bool current() const {return true;}
};
}
namespace ymcc::inputHost::diagnostics {struct Scope {};}
namespace ymcc::moduleMaintenance {static bool available(){return true;}}
namespace ymcc::hidHideInstalledVersion {static bool repairPending(){return false;}}
static std::shared_ptr<ymcc::inputHost::sharedPower::Scope> t_inputHostRequestPower;
struct InputHostRequestPowerScope {explicit InputHostRequestPowerScope(const auto&) {}};
static int g_sharedPowerRevocations=0;
static void readSharedSystemPower(){std::abort();}
static bool sgShouldKeepInputDuringStandby(){return false;}
static std::uint64_t msiNativeForegroundVirtualHandoffTicket(){return 0;}
static void msiNativeForegroundVirtualStartFinishedLocked(std::uint64_t,bool){std::abort();}
static bool inputHostSwitchExecutionAwaitingLocked(std::uint64_t){std::abort();}
static std::mutex g_inputHostMx;
static struct {std::uint64_t requestId=0;} g_inputHostSwitchRecovery;
static std::atomic<bool> g_inputHostSwitchRecoveryPending{false},g_oemInputCaptureOnly{false},g_inputModuleReplayPending{false};
static struct {bool pending()const{return false;} const auto& view()const{return *this;}} g_desktopMouseTakeover;
static struct {bool active()const{return false;}} g_gamepadDriverSetup;
static bool inputModulePayloadCurrent(auto cancelled){return !cancelled();}
