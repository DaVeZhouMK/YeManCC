#pragma once
#include <memory>
#include "sleep_power_revocation.h"
#include "system_logon_memory_action.h"

namespace ymcc::systemlogon {
enum class Action { DesktopMode, MemoryCleanup, NetworkV15, NetworkLegacy };
inline constexpr bool isNetworkAction(Action action) noexcept {
    return action==Action::NetworkV15||action==Action::NetworkLegacy;
}
enum class DesktopActionStatus { Denied, RegistryFailure, Committed };
struct DesktopActionResult {
    DesktopActionStatus status=DesktopActionStatus::Denied;
    LSTATUS win32=ERROR_CANCELLED;
};
namespace detail {
// The task does not accept any hive, key, value or data from another process.
struct DesktopRegistry {
    HKEY key=nullptr;
    DesktopRegistry()=default;
    DesktopRegistry(const DesktopRegistry&)=delete;
    DesktopRegistry& operator=(const DesktopRegistry&)=delete;
    ~DesktopRegistry(){if(key)RegCloseKey(key);}
    LSTATUS open() noexcept {
        return RegOpenKeyExW(HKEY_LOCAL_MACHINE,L"SYSTEM\\CurrentControlSet\\Control\\PriorityControl",
                            0,KEY_SET_VALUE|KEY_WOW64_64KEY,&key);
    }
    LSTATUS writeDesktop() noexcept {
        const DWORD value=1;
        return RegSetValueExW(key,L"ConvertibleSlateMode",0,REG_DWORD,
                              reinterpret_cast<const BYTE*>(&value),sizeof value);
    }
};
template<class Registry,class Current>
DesktopActionResult applyDesktopWhileCurrent(Registry& registry,Current&& current) noexcept {
    try {
        if(!current())return {};
        const auto opened=registry.open();
        if(opened!=ERROR_SUCCESS)return {DesktopActionStatus::RegistryFailure,opened};
        // Opening the key can block. Recheck the original permit before modifying it.
        if(!current())return {};
        const auto written=registry.writeDesktop();
        if(written!=ERROR_SUCCESS)return {DesktopActionStatus::RegistryFailure,written};
        // A successful write is committed; do not roll it back on later revocation.
        return {DesktopActionStatus::Committed,ERROR_SUCCESS};
    } catch(...) {return {DesktopActionStatus::RegistryFailure,ERROR_GEN_FAILURE};}
}
}
// Capture on the unique Native power owner, only after authenticating the
// fixed task request. Never create a separate reader from a remote snapshot.
// This local owner is not a SYSTEM identity check and must not be serialized.
class ActionOwner final {
    using Reader=ymcc::sleeppower::Reader;
    using Snapshot=ymcc::sleeppower::SharedPowerV1;
    using Registration=ymcc::sleeppower::RevocationMirrors::Registration;
    const Action action_;
    const Reader reader_;
    const Snapshot power_;
    const Registration cancelled_;
    std::atomic<bool> consumed_{false};
    ActionOwner(Action action,Reader reader,const Snapshot& power,Registration&& cancelled) noexcept
        :action_(action),reader_(reader),power_(power),cancelled_(std::move(cancelled)){}
    bool current() const noexcept {
        return cancelled_&&!cancelled_.cancelled()&&
            ymcc::sleeppower::powerPublicationCurrent(reader_,power_)&&!cancelled_.cancelled();
    }
    bool take(Action action) noexcept {
        return action==action_&&!consumed_.exchange(true,std::memory_order_acq_rel)&&current();
    }
public:
    ActionOwner(const ActionOwner&)=delete;
    ActionOwner& operator=(const ActionOwner&)=delete;
    static std::unique_ptr<ActionOwner> capture(Action action,Reader reader,
            ymcc::sleeppower::RevocationMirrors& mirrors) noexcept {
        if(action!=Action::DesktopMode&&action!=Action::MemoryCleanup)return {};
        Snapshot power;
        if(!ymcc::sleeppower::capturePower(reader,power))return {};
        auto cancelled=mirrors.observe(reader,power);
        if(!cancelled||cancelled.cancelled()||!ymcc::sleeppower::powerPublicationCurrent(reader,power)||cancelled.cancelled())return {};
        return std::unique_ptr<ActionOwner>(new(std::nothrow) ActionOwner(action,reader,power,std::move(cancelled)));
    }
    template<class Registry>
    DesktopActionResult applyDesktopWith(Registry& registry) noexcept {
        if(!take(Action::DesktopMode))return {};
        return detail::applyDesktopWhileCurrent(registry,[&]{return current();});
    }
    DesktopActionResult applyDesktop() noexcept {
        detail::DesktopRegistry registry;
        return applyDesktopWith(registry);
    }
    MemoryActionResult applyMemory(const std::filesystem::path& trustedInstallRoot) noexcept {
        if(!take(Action::MemoryCleanup))return {MemoryActionStatus::Denied};
        return runOwnedMemoryCleanup(trustedInstallRoot,cancelled_.event(),[&]{return current();});
    }
};
} // namespace ymcc::systemlogon
