// Offline execution of the production runtime; every external operation is replaced.
#define NOMINMAX
#include <windows.h>
#include <cfgmgr32.h>
#include <setupapi.h>
#include <xinput.h>
// Define USB interface GUIDs locally so checked builds need no device library.
#include <initguid.h>
#include <usbioctl.h>
#include <usbiodef.h>
#include <algorithm>
#include <memory>
#include <optional>
#include <atomic>
#include <filesystem>
#include <functional>
#include <future>
#include <thread>
#include <chrono>
#include <iostream>
#include <map>
#include <mutex>
#include <stdexcept>
#include "../native/external_controller_priority_ledger.h"
#include "../native/external_controller_priority_policy.h"
#include "../native/monitor_game_rule_notify.h"
using json = nlohmann::json;
namespace fspath = std::filesystem;
namespace ep = ymcc::externalpad;
namespace offline {
int assertions = 0, passed = 0, total = 0;
void require(bool value, const char* expression, int line) {
    ++assertions;
    if (!value) throw std::runtime_error(std::string("line ") + std::to_string(line) + ": " + expression);
}
}
#define CHECK(...) offline::require(static_cast<bool>((__VA_ARGS__)), #__VA_ARGS__, __LINE__)
std::string W2U(const std::wstring& s) { std::string out; for (auto c : s) { CHECK(c >= 0 && c < 128); out.push_back(static_cast<char>(c)); } return out; }
std::wstring U2W(const std::string& s) { return {s.begin(), s.end()}; }
std::string hidHideUpper(std::string s) { for (auto& c : s) if (c >= 'a' && c <= 'z') c = static_cast<char>(c - 'a' + 'A'); return s; }
struct HidHidePhysicalIdentity {
    bool resolved = false;
    std::string sourcePath, deviceInstanceId, baseContainerDeviceInstanceId, baseContainerDevicePath;
    USHORT vendorId = 0, productId = 0;
    std::string physicalIdentity;
};
struct HidHideVisibilitySnapshot {
    bool valid = true, cloaking = false;
    std::vector<std::wstring> hidden, applications;
    std::string inverseRaw = "--inv-off";
};
enum class YmccFamily { Unknown, MSI, Other, OneXPlayer };
struct MachineIdentity { bool resolved = true; YmccFamily family = YmccFamily::MSI; std::string deviceClass = "handheld", inputHidKey = "physical"; };
enum class PowerLifecycle { Ready, Suspended };
static MachineIdentity g_machineIdentity;
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<bool> g_inputReady{true}, g_externalPriorityVirtualSuspended{false};
static std::atomic<DWORD> g_externalPrioritySourceMask{0};
static std::atomic<ULONGLONG> g_externalPrioritySourceDeadline{0};
static std::atomic<unsigned> g_externalPrioritySourceTopology{0}, g_xinputTopologyEpoch{1};
static std::atomic<unsigned long long> g_externalPrioritySourcePower{0};
static std::atomic<std::uint64_t> g_externalPriorityRevision{0};
static bool g_inputHostReleaseQuarantined = false;
static std::mutex g_inputCaptureBusTickMx;
// Same consumer mutex as production gamepadReadState; only fake operations run.
static std::mutex g_gamepadReadMx;
static std::array<std::shared_ptr<const std::string>,4> g_axisCalibrationXinputKeys;
static std::atomic<std::uint64_t> g_offlinePowerOverride{0};
namespace offline {
struct Device {
    HidHidePhysicalIdentity identity;
    std::string location, parentRoot = "USB\\ROOT_HUB30\\OFFLINE";
    int portKind = -1; unsigned slot = 4;
    bool fresh = true, reverse = true;
    ULONG address = 1, addressType = REG_DWORD, addressBytes = sizeof(ULONG);
    CONFIGRET addressResult = CR_SUCCESS;
    DWORD deniedAccessMask = 0, openError = ERROR_ACCESS_DENIED, queryError = ERROR_NOT_SUPPORTED;
    ULONG connectorLength = sizeof(USB_PORT_CONNECTOR_PROPERTIES);
};
struct HubOpen { std::string root; DWORD desiredAccess = 0, error = ERROR_SUCCESS; };
struct HubQuery { std::string root; ULONG port = 0; DWORD desiredAccess = 0, capacity = 0; };
struct Child { bool completed = false; DWORD code = 0; bool exitCodeReadable = true; };
struct World {
    bool detail=false,failDetail=false;
    std::vector<json> bleDetails;
    ULONGLONG now = 1000; std::uint64_t power = 1;
    json settings = json::object(); std::vector<Device> devices;
    HidHideVisibilitySnapshot visibility; ep::VisibilityDebt durable;
    bool board = true, writes = true, host = true, stopLeavesHost = false, borrowBusy = false, exitFence = false;
    bool nativeIsolationBusy = false;
    std::string persona = "xbox360";
    bool discoveryComplete = true, resolveOk = true, loadOk = true, saveOk = true, launchOk = true, snapshotOk = true;
    std::wstring failVerb, realLedgerPath;
    ep::DebtLoadFailure loadFailure = ep::DebtLoadFailure::InvalidRecord;
    int resolves = 0, snapshots = 0, saves = 0, launches = 0, stops = 0, refreshes = 0, resets = 0, reprobes = 0;
    int loads = 0, pnpQueries = 0, settingsReads = 0; bool settingsThrow = false;
    int metadataReads = 0; bool metadataKnown = true, freezeMetadata = false;
    ymcc::monitorGameRules::Notice settingsNotice = ymcc::monitorGameRules::Notice::Unavailable;
    std::string queryRoot; std::vector<std::string> events; std::vector<json> logs;
    std::vector<HubOpen> hubOpens; std::vector<HubQuery> hubQueries;
    bool hubOpen = false; DWORD hubDesiredAccess = 0; int hubCloses = 0;
    std::map<std::uintptr_t, Child> children; std::uintptr_t nextHandle = 100;
    std::function<void()> onStop, onReverse, onSnapshot, onSave, onLoad;
};
World w;
constexpr const char* builtinRoot = "USB\\VID_0DB0&PID_1902\\BUILTIN";
constexpr const char* mode1Root = "USB\\VID_0DB0&PID_1901\\BUILTIN";
constexpr const char* externalRoot = "USB\\VID_045E&PID_028E\\EXTERNAL";
// A CM-style physical leaf for the OneX topology parameter consumer, not family authority.
constexpr const char* onexTopologyLeaf = "USB\\VID_045E&PID_028E\\7&1A2B3C4D&0&4";
constexpr const char* builtinLocation = "PCIROOT(0)#USBROOT(0)#USB(1)";
constexpr const char* externalLocation = "PCIROOT(0)#USBROOT(0)#USB(3)";
constexpr const wchar_t* modulePath = L"C:\\offline-fixture\\YeManCC.Native.exe";
Device device(std::string root, std::string location, int kind, unsigned slot = 4) {
    Device d; d.identity.resolved = true; d.identity.baseContainerDeviceInstanceId = root;
    d.identity.deviceInstanceId = "HID\\" + root.substr(4); d.identity.baseContainerDevicePath = "\\\\?\\" + root;
    d.identity.vendorId = root.find("VID_0DB0") != std::string::npos ? 0x0DB0 : 0x045E;
    d.identity.productId = root.find("PID_1902") != std::string::npos ? 0x1902 : root.find("PID_1901") != std::string::npos ? 0x1901 : 0x028E;
    d.location = std::move(location); d.portKind = kind; d.slot = slot; return d;
}
Device* byRoot(const std::string& root) {
    for (auto& d : w.devices) if (hidHideUpper(d.identity.baseContainerDeviceInstanceId) == hidHideUpper(root)) return &d;
    return nullptr;
}
Device* byPath(const std::string& path) {
    for (auto& d : w.devices) if (hidHideUpper(d.identity.baseContainerDevicePath) == hidHideUpper(path)) return &d;
    return nullptr;
}
Device* bySlot(unsigned slot) { for (auto& d : w.devices) if (d.slot == slot) return &d; return nullptr; }
void once(std::function<void()>& callback) { auto f = std::move(callback); callback = {}; if (f) f(); }
HANDLE handle(std::uintptr_t value) { return reinterpret_cast<HANDLE>(value); }
ULONGLONG tick() { return w.now; }
DWORD pid() { return 4242; }
BOOL close(HANDLE h) {
    CHECK(h == handle(17) || h == handle(18) || w.children.count(reinterpret_cast<std::uintptr_t>(h)) != 0);
    if (h == handle(17)) { CHECK(w.hubOpen); w.hubOpen = false; ++w.hubCloses; }
    return TRUE;
}
DWORD wait(HANDLE h, DWORD) {
    const auto it = w.children.find(reinterpret_cast<std::uintptr_t>(h)); CHECK(it != w.children.end());
    return it->second.completed ? WAIT_OBJECT_0 : WAIT_TIMEOUT;
}
BOOL exitCode(HANDLE h, LPDWORD code) {
    const auto& child = w.children.at(reinterpret_cast<std::uintptr_t>(h));
    *code = child.code;
    return child.exitCodeReadable ? TRUE : FALSE;
}
BOOL process(LPCWSTR exe, LPWSTR command, LPSECURITY_ATTRIBUTES, LPSECURITY_ATTRIBUTES, BOOL, DWORD flags,
             LPVOID, LPCWSTR, LPSTARTUPINFOW si, LPPROCESS_INFORMATION pi) {
    ++w.launches; w.events.push_back("cycle:" + W2U(command));
    CHECK(std::wstring(exe) == L"C:\\offline-fixture\\YeManInputHost.exe");
    CHECK((flags & CREATE_NO_WINDOW) != 0); CHECK(si->wShowWindow == SW_HIDE);
    CHECK(std::wstring(command).find(L" --external-controller-priority-cycle ") != std::wstring::npos);
    CHECK(std::wstring(command).find(L" --parent-pid 4242 --once") != std::wstring::npos);
    if (!w.launchOk) return FALSE;
    const auto h = w.nextHandle++; w.children[h] = {}; pi->hProcess = handle(h); pi->hThread = handle(18); return TRUE;
}
// Only production USB classification calls these fakes; no SetupAPI/CM import is linked.
CONFIGRET locate(PDEVINST node, DEVINSTID_W id, ULONG) {
    ++w.pnpQueries; w.queryRoot = W2U(id); if (!byRoot(w.queryRoot)) return CR_NO_SUCH_DEVNODE; *node = 1; return CR_SUCCESS;
}
CONFIGRET parent(PDEVINST out, DEVINST, ULONG) { *out = 2; return CR_SUCCESS; }
CONFIGRET property(DEVINST node, ULONG name, PULONG type, PVOID buffer, PULONG bytes, ULONG) {
    CHECK(node == 1); CHECK(name == CM_DRP_ADDRESS); CHECK(type != nullptr); CHECK(*bytes >= sizeof(ULONG));
    const auto d = byRoot(w.queryRoot); CHECK(d != nullptr);
    *type = d->addressType; *static_cast<ULONG*>(buffer) = d->address; *bytes = d->addressBytes;
    return d->addressResult;
}
CONFIGRET deviceId(DEVINST, PWSTR out, ULONG size, ULONG) {
    const auto d = byRoot(w.queryRoot); CHECK(d != nullptr); const auto id = U2W(d->parentRoot);
    CHECK(size > id.size()); wcscpy_s(out, size, id.c_str()); return CR_SUCCESS;
}
HDEVINFO classDevs(const GUID*, PCWSTR, HWND, DWORD) { return handle(17); }
BOOL enumInterface(HDEVINFO, PSP_DEVINFO_DATA, const GUID*, DWORD index, PSP_DEVICE_INTERFACE_DATA) { return index == 0; }
BOOL interfaceDetail(HDEVINFO, PSP_DEVICE_INTERFACE_DATA, PSP_DEVICE_INTERFACE_DETAIL_DATA_W detail,
                     DWORD, PDWORD size, PSP_DEVINFO_DATA) {
    if (!detail) { if (size) *size = 256; return FALSE; }
    wcscpy_s(detail->DevicePath, 32, L"offline-hub"); return TRUE;
}
BOOL destroySet(HDEVINFO) { return TRUE; }
HANDLE file(LPCWSTR path, DWORD desiredAccess, DWORD sharing, LPSECURITY_ATTRIBUTES, DWORD creation, DWORD, HANDLE) {
    CHECK(std::wstring(path) == L"offline-hub");
    CHECK(sharing == (FILE_SHARE_READ | FILE_SHARE_WRITE)); CHECK(creation == OPEN_EXISTING); CHECK(!w.hubOpen);
    const auto d = byRoot(w.queryRoot); CHECK(d != nullptr);
    const DWORD error = (desiredAccess & d->deniedAccessMask) ? d->openError : ERROR_SUCCESS;
    w.hubOpens.push_back({w.queryRoot, desiredAccess, error}); SetLastError(error);
    if (error != ERROR_SUCCESS) return INVALID_HANDLE_VALUE;
    w.hubOpen = true; w.hubDesiredAccess = desiredAccess; return handle(17);
}
BOOL ioctl(HANDLE h, DWORD code, LPVOID input, DWORD inputBytes, LPVOID output, DWORD outputBytes, LPDWORD returned, LPOVERLAPPED) {
    CHECK(h == handle(17)); CHECK(code == IOCTL_USB_GET_PORT_CONNECTOR_PROPERTIES);
    CHECK(w.hubOpen); CHECK(input == output); CHECK(inputBytes >= sizeof(USB_PORT_CONNECTOR_PROPERTIES));
    CHECK(outputBytes >= sizeof(USB_PORT_CONNECTOR_PROPERTIES));
    const auto d = byRoot(w.queryRoot); CHECK(d != nullptr);
    auto* p = static_cast<USB_PORT_CONNECTOR_PROPERTIES*>(output);
    const ULONG port = p->ConnectionIndex; CHECK(port == d->address);
    w.hubQueries.push_back({w.queryRoot, port, w.hubDesiredAccess, outputBytes});
    *returned = 0;
    if (d->portKind < 0) { SetLastError(d->queryError); return FALSE; }
    // Support the production zero-access size negotiation without replacing its algorithm.
    p->ConnectionIndex = port; p->ActualLength = d->connectorLength;
    p->UsbPortProperties.PortIsUserConnectable = d->portKind == 1;
    *returned = (std::min)(outputBytes, static_cast<DWORD>(d->connectorLength));
    SetLastError(ERROR_SUCCESS); return TRUE;
}
DWORD userIndex(LPCWSTR path, BYTE* index) {
    const auto d = byPath(W2U(path)); if (!d || d->slot >= 4) return ERROR_DEVICE_NOT_CONNECTED;
    *index = static_cast<BYTE>(d->slot); return 0;
}
DWORD devicePath(DWORD slot, wchar_t* out, DWORD* size) {
    const auto d = bySlot(slot); if (!d || !d->reverse) return ERROR_DEVICE_NOT_CONNECTED;
    const auto value = U2W(d->identity.baseContainerDevicePath); CHECK(*size > value.size());
    wcscpy_s(out, *size, value.c_str()); *size = static_cast<DWORD>(value.size()); once(w.onReverse); return 0;
}
}
std::wstring app_data_dir() { return L"C:\\offline-fixture"; }
json ymSettingsSection(const char*) {
    // The real settings reader can throw on file/mutex failures. This is an IO failure,
    // not a malformed value returned by the reader, and must stay inside maintenance.
    ++offline::w.settingsReads;
    if (offline::w.settingsThrow) throw std::runtime_error("Unified settings read failed: 5");
    return offline::w.settings;
}
json ymSettingsField(const char* section, const char* field) {
    const auto settings = ymSettingsSection(section);
    if (!settings.is_object()) return nullptr;
    const auto value = settings.find(field); return value == settings.end() ? json(nullptr) : *value;
}
json ymSettingsInactiveField(const char* section, const char* field,
    const std::string& knownFalseStamp, std::string& stamp, bool& unchanged) {
    ++offline::w.metadataReads;
    unchanged = false;
    stamp.clear();
    if (offline::w.metadataKnown && !offline::w.settingsThrow) {
        stamp = offline::w.freezeMetadata ? "unchanged-fixture-metadata" : offline::w.settings.dump();
        if (!knownFalseStamp.empty() && knownFalseStamp == stamp) { unchanged = true; return nullptr; }
    }
    return ymSettingsField(section, field);
}
static ymcc::monitorGameRules::Notice ymSettingsInactiveNotice(ULONGLONG) noexcept {
    return offline::w.settingsNotice;
}
std::uint64_t currentPowerGeneration() {
    const auto overridePower = g_offlinePowerOverride.load();
    return overridePower ? overridePower : offline::w.power;
}
std::uint64_t inputHostEpochToken() { return 1; }
std::string inputHostConfiguredPersona() { return offline::w.persona; }
bool domainLogEnabled(const char* domain){return offline::w.detail && std::string(domain)=="virtual";}
void appendNativeLifecycleLog(const char* event, const json& value) {
    if(std::string(event)=="external-controller-priority-ble-probe"){
        if(offline::w.failDetail)throw std::runtime_error("offline detail sink unavailable");
        offline::w.bleDetails.push_back(value);
    }else offline::w.logs.push_back(value);
}
bool hardwareWriteAllowed() { return offline::w.writes; }
bool msiClawKnownBoardAuthority() { return offline::w.board; }
bool ymccOpenXInputAvailable() { return true; }
static auto g_ymccOpenXInputGetUserIndex = &offline::userIndex;
static auto g_ymccOpenXInputGetDevicePath = &offline::devicePath;
DWORD ymccXInputGetState14(DWORD slot, XINPUT_STATE* state) {
    const auto d = offline::bySlot(slot); if (!d || !d->fresh) return ERROR_DEVICE_NOT_CONNECTED;
    *state = {}; return ERROR_SUCCESS; // Deliberately neutral; no activity predicate.
}
std::string hidHideDeviceInstanceId(HDEVINFO, const SP_DEVINFO_DATA&) {
    const auto d = offline::byRoot(offline::w.queryRoot); CHECK(d != nullptr); return d->parentRoot;
}
bool hidHideIsVirtualIdentity(const std::string& leaf, const std::string& root) {
    return leaf.find("VIRTUAL") != std::string::npos || root.rfind("ROOT\\", 0) == 0;
}
std::vector<std::wstring> msiForegroundIsolationLocations(const std::string& root) {
    const auto d = offline::byRoot(root); if (!d || d->location.empty()) return {}; return {U2W(d->location)};
}
bool hidHideResolvePhysicalIdentities(std::vector<HidHidePhysicalIdentity>& out, bool* complete=nullptr) {
    if(complete)*complete=offline::w.resolveOk && offline::w.discoveryComplete;
    ++offline::w.resolves; if (!offline::w.resolveOk) return false;
    for (const auto& d : offline::w.devices) if(d.identity.resolved)out.push_back(d.identity); return true;
}
std::vector<std::string> hidHidePhysicalTargets(const HidHidePhysicalIdentity& c) {
    return {c.baseContainerDeviceInstanceId, c.deviceInstanceId};
}
bool hidHideContainsPath(const std::vector<std::wstring>& paths, const std::string& path) {
    for (const auto& p : paths) if (hidHideUpper(W2U(p)) == hidHideUpper(path)) return true; return false;
}
bool hidHideCaptureVisibilitySnapshotViaCli(HidHideVisibilitySnapshot& out) {
    ++offline::w.snapshots; offline::once(offline::w.onSnapshot);
    if (!offline::w.snapshotOk) return false; out = offline::w.visibility; return true;
}
std::wstring hidHideCurrentModulePath() { return offline::modulePath; }
bool hidHideRun(const std::wstring& command, std::string*, DWORD* code) {
    auto& w = offline::w; w.events.push_back("command:" + W2U(command));
    const auto separator = command.find(L' '); const auto verb = command.substr(0, separator);
    std::wstring path;
    if (separator != std::wstring::npos) path = command.substr(separator + 2, command.size() - separator - 3);
    *code = 0; if (w.failVerb == verb) { *code = 5; return true; }
    auto remove = [&path](std::vector<std::wstring>& values) { values.erase(std::remove(values.begin(), values.end(), path), values.end()); };
    if (verb == L"--dev-hide") {
        CHECK(hidHideContainsPath(w.durable.hiddenPaths, W2U(path))); CHECK(w.durable.refreshPending);
        w.visibility.hidden.push_back(path);
    } else if (verb == L"--app-reg") {
        CHECK(hidHideContainsPath(w.durable.applications, W2U(path))); w.visibility.applications.push_back(path);
    } else if (verb == L"--cloak-on") { CHECK(w.durable.cloakChanged); w.visibility.cloaking = true;
    } else if (verb == L"--dev-unhide") { CHECK(hidHideContainsPath(w.durable.hiddenPaths, W2U(path))); remove(w.visibility.hidden);
    } else if (verb == L"--app-unreg") { CHECK(hidHideContainsPath(w.durable.applications, W2U(path))); remove(w.visibility.applications);
    } else if (verb == L"--cloak-off") { CHECK(w.durable.cloakChanged); w.visibility.cloaking = false;
    } else CHECK(false);
    return true;
}
bool msiForegroundIsolationBorrowBusy() { return offline::w.borrowBusy; }
bool msiNativeForegroundDesktopMouseReturnPending() { return offline::w.nativeIsolationBusy; }
bool msiNativeForegroundExternalPriorityReturnPending() { return offline::w.nativeIsolationBusy; }
bool inputHostHasLocalLifecycleState() { return offline::w.host; }
bool inputHostExitFenceRaised() { return offline::w.exitFence; }
std::wstring inputHostExecutablePath() { return L"C:\\offline-fixture\\YeManInputHost.exe"; }
void inputHostStop(const char* reason) {
    auto& w = offline::w; ++w.stops; w.events.push_back("host-stop");
    CHECK(std::string(reason) == "coordinator-stop"); CHECK(g_externalPriorityVirtualSuspended.load());
    if (!w.stopLeavesHost) w.host = false; offline::once(w.onStop);
}
void inputCaptureRefreshRealStickSettings(bool force) { CHECK(force); ++offline::w.refreshes; offline::w.events.push_back("refresh-settings"); }
static void gamepadResetNativeState(bool requireRelease) { CHECK(requireRelease); ++offline::w.resets; offline::w.events.push_back("reset-input"); }
void xinputSlotsRequestIdentityReprobe(DWORD mask, const char*) { CHECK(mask == 0xFu); ++offline::w.reprobes; }
static void externalPriorityNativeMouseReoffer() { offline::w.events.push_back("mouse-reoffer"); }
void msiNativeForegroundUiEvent(bool force) { CHECK(force); offline::w.events.push_back("foreground-reoffer"); }
namespace ymcc::externalpad {
bool offlineLoadDebt(const std::wstring&, VisibilityDebt& out, std::string& error, DebtLoadFailure& failure) {
    auto& w = offline::w; ++w.loads; offline::once(w.onLoad);
    if (!w.realLedgerPath.empty()) return loadDebt(w.realLedgerPath, out, error, failure);
    if (!w.loadOk) { failure = w.loadFailure; error = "injected-load-failure"; return false; }
    failure = DebtLoadFailure::None; error.clear(); out = w.durable; return true;
}
bool offlineLoadDebt(const std::wstring& path, VisibilityDebt& out, std::string& error) {
    DebtLoadFailure failure;
    return offlineLoadDebt(path, out, error, failure);
}
bool offlineSaveDebt(const std::wstring&, const VisibilityDebt& debt, std::string& error) {
    auto& w = offline::w; ++w.saves; offline::once(w.onSave);
    if (!w.saveOk) { error = "injected-save-failure"; return false; }
    w.durable = debt; w.events.push_back(!debt.hiddenPaths.empty() ? "wal:owned" : debt.refreshPending ? "wal:refresh" : "wal:clean"); return true;
}
}
// Preserve the same inert process terminal after the production wrapper rename.
namespace ymcc::processEfficiency { inline constexpr auto createProcess = &offline::process; }
// Redirect only external operations. Policy and runtime remain the actual production headers.
#define GetTickCount64 offline::tick
#define GetCurrentProcessId offline::pid
#define CloseHandle offline::close
#define WaitForSingleObject offline::wait
#define GetExitCodeProcess offline::exitCode
#define CreateProcessW offline::process
#define CreateFileW offline::file
#define DeviceIoControl offline::ioctl
#define CM_Locate_DevNodeW offline::locate
#define CM_Get_Parent offline::parent
#define CM_Get_DevNode_Registry_PropertyW offline::property
#define CM_Get_Device_IDW offline::deviceId
#define SetupDiGetClassDevsW offline::classDevs
#define SetupDiEnumDeviceInterfaces offline::enumInterface
#define SetupDiGetDeviceInterfaceDetailW offline::interfaceDetail
#define SetupDiDestroyDeviceInfoList offline::destroySet
#define loadDebt offlineLoadDebt
#define saveDebt offlineSaveDebt
static std::atomic<bool> g_externalPriorityPolicyEnabled{false};
static std::atomic<std::uint64_t> g_sharedPowerSuspendSerial{0};
static std::atomic<std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>> g_externalPriorityDesktopMouseLoan;
static std::atomic<int> g_mousePolicyMode{1};
static std::atomic<bool> g_desktopMouseBackendSelected{true};
static bool nativeDesktopMouseSupported() { return g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5"; }
struct OfflineMouseRequest {std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> externalLoan;};
static std::atomic<std::shared_ptr<const OfflineMouseRequest>> g_nativeDesktopMouseRequest;
static void nativeDesktopMouseInputChanged(){offline::w.events.push_back("mouse-input-changed");}
static std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> mouseRefreshingLoan;
[[maybe_unused]] static bool msiNativeForegroundDesktopMouseRefreshing(
        const std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>& loan) {
    return loan && loan==mouseRefreshingLoan;
}
static std::vector<std::wstring> mouseOwnedPaths;
static std::optional<bool> msiNativeForegroundDesktopMouseAuditVisibility(
    const std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>& loan,
    const std::vector<std::string>& paths,const HidHideVisibilitySnapshot& snapshot) {
    return std::none_of(paths.begin(),paths.end(),[&](const auto& path){
        return hidHideContainsPath(snapshot.hidden,path) && (!loan || !hidHideContainsPath(mouseOwnedPaths,path));
    });
}
#include "../native/external_controller_priority_runtime.h"
#undef GetTickCount64
#undef GetCurrentProcessId
#undef CloseHandle
#undef WaitForSingleObject
#undef GetExitCodeProcess
#undef CreateProcessW
#undef CreateFileW
#undef DeviceIoControl
#undef CM_Locate_DevNodeW
#undef CM_Get_Parent
#undef CM_Get_DevNode_Registry_PropertyW
#undef CM_Get_Device_IDW
#undef SetupDiGetClassDevsW
#undef SetupDiEnumDeviceInterfaces
#undef SetupDiGetDeviceInterfaceDetailW
#undef SetupDiDestroyDeviceInfoList
#undef loadDebt
#undef saveDebt
namespace offline {
void reset(bool enabled = true) {
    w = {}; g_externalPriority = {}; g_machineIdentity = {}; g_offlinePowerOverride = 0;
    g_externalPriorityUiInput={}; g_axisCalibrationXinputKeys={};
    g_externalPriorityPolicyEnabled = false;
    mouseRefreshingLoan.reset();g_nativeDesktopMouseRequest.store({});
    g_externalPriorityDesktopMouseLoan.store({}); g_sharedPowerSuspendSerial=0; mouseOwnedPaths.clear();
    g_inputReady = true; g_powerLifecycle = PowerLifecycle::Ready; g_inputHostReleaseQuarantined = false;
    g_externalPriorityVirtualSuspended = false; g_externalPrioritySourceMask = 0; g_externalPrioritySourceDeadline = 0;
    g_externalPrioritySourceTopology = 0; g_externalPrioritySourcePower = 0; g_externalPriorityRevision = 0; g_xinputTopologyEpoch = 1;
    w.settings = {{"ownership", {{"externalControllerPriority", enabled}}}};
    w.devices = {device(builtinRoot, builtinLocation, 0), device(externalRoot, externalLocation, 1, 0)};
}
// A busy UI reader is a different thread from the lifecycle mutex owner.
json snapshotOnReaderThread() {
    std::promise<json> value; auto result = value.get_future();
    std::thread reader([&] {
        try { value.set_value(externalControllerPrioritySnapshot()); }
        catch (...) { value.set_exception(std::current_exception()); }
    });
    reader.join(); return result.get();
}
// These retained files are created only in a unique private-temp fixture directory.
// Actual ledger reads test sharing recovery; all product effects and saves stay faked.
std::wstring realLedgerFixture(const std::string& bytes) {
    wchar_t temp[MAX_PATH + 1]{};
    const DWORD count = GetTempPathW(MAX_PATH, temp); CHECK(count > 0 && count < MAX_PATH);
    static unsigned serial = 0;
    const std::wstring root = std::wstring(temp, count) + L"ymcc-externalpad-runtime-r53-" +
        std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64()) + L"-" + std::to_wstring(++serial);
    CHECK(CreateDirectoryW(root.c_str(), nullptr));
    const auto path = root + L"\\ledger.json";
    ep::detail::File file;
    file.handle = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    CHECK(file.handle != INVALID_HANDLE_VALUE);
    DWORD written = 0; CHECK(WriteFile(file.handle, bytes.data(), static_cast<DWORD>(bytes.size()), &written, nullptr));
    CHECK(written == bytes.size()); std::string error; CHECK(file.close(error));
    std::cout << "R53_PRIVATE_LEDGER " << W2U(path) << '\n';
    return path;
}
std::wstring realLedgerFixture(const ep::VisibilityDebt& debt) {
    std::string bytes, error; CHECK(ep::detail::encode(debt, bytes, error)); return realLedgerFixture(bytes);
}
void step(ULONGLONG time) { w.now = time; externalControllerPriorityMaintenance(); }
void complete(DWORD code = 0, bool exitCodeReadable = true) {
    CHECK(g_externalPriority.cycleProcess != nullptr);
    auto& child = w.children.at(reinterpret_cast<std::uintptr_t>(g_externalPriority.cycleProcess)); child.completed = true; child.code = code; child.exitCodeReadable = exitCodeReadable;
}
void takeover() {
    step(1000); step(1500); step(2000); CHECK(g_externalPriority.cycleProcess != nullptr);
    CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(w.durable.refreshPending); CHECK(!w.durable.hiddenPaths.empty());
    complete(); step(2500); CHECK(g_externalPriority.active); CHECK(g_externalPriority.state == "active");
}
void beginReturn() { w.settings["ownership"]["externalControllerPriority"] = false; step(w.now + 500); CHECK(g_externalPriority.returning); }
void ownDebt() {
    w.durable.builtinRoot = builtinRoot; w.durable.locationPath = builtinLocation; w.durable.refreshPending = true;
    for (const auto& target : hidHidePhysicalTargets(w.devices.front().identity)) w.durable.hiddenPaths.push_back(U2W(target));
    w.durable.applications = {modulePath}; w.durable.cloakChanged = true;
    w.visibility.hidden = w.durable.hiddenPaths; w.visibility.applications = w.durable.applications; w.visibility.cloaking = true;
}
std::size_t eventIndex(const std::string& prefix) {
    for (std::size_t i = 0; i < w.events.size(); ++i) if (w.events[i].rfind(prefix, 0) == 0) return i;
    return w.events.size();
}
bool noMutations() { return w.saves == 0 && w.launches == 0 && w.stops == 0; }
void run(const char* name, const std::function<void()>& test) {
    ++total;
    try { test(); ++passed; std::cout << "PASS " << name << '\n'; }
    catch (const std::exception& e) { std::cerr << "FAIL " << name << ": " << e.what() << '\n'; }
}
}
int main() {
    using namespace offline;
    run("maintenance deadline stays live across early reads, contention and immediate rearm", [] {
        reset(false);
        step(1000);
        CHECK(g_externalPriority.nextTick==1500);
        const auto reads=w.settingsReads;
        for(ULONGLONG t=1008;t<1500;t+=8)step(t);
        step(1499);
        CHECK(g_externalPriority.nextTick==1500 && w.settingsReads==reads);
        {
            std::lock_guard<std::mutex> held(g_externalPriorityMx);
            std::thread contender([] { step(1500); });
            contender.join();
        }
        CHECK(g_externalPriority.nextTick==1500 && w.settingsReads==reads);
        step(1500);
        CHECK(g_externalPriority.nextTick==2000);
        reset();
        step(1000);step(1500);step(2000);
        CHECK(g_externalPriority.cycleProcess && g_externalPriority.nextTick==0);
        complete();step(2008);
        CHECK(g_externalPriority.active && g_externalPriority.nextTick==2508);
    });
    const auto ble=[](unsigned slot){
        const std::string id="HID\\{00001812-0000-1000-8000-00805F9B34FB}&DEV&VID_045E&PID_0B20&REV_0523&TEST&IG_00\\A&ABCD&0&0000";
        auto d=device(id,"",-1,slot);
        d.identity.resolved=false; // No base found by the common HID resolver.
        d.parentRoot="BTHLEDEVICE\\{00001812-0000-1000-8000-00805F9B34FB}_DEV_TEST\\A&TEST";
        auto path=id;std::replace(path.begin(),path.end(),'\\','#');
        d.identity.baseContainerDevicePath="\\\\?\\"+path+"#{EC87F1E3-C13B-4100-B5F7-8B84D54260CB}";
        return d;
    };
    run("BLE failure detail is gated and bounded without changing reads or topology logs", [&] {
        int queries=-1;
        for(int mode=0;mode<3;++mode){
            reset();w.detail=mode!=0;w.failDetail=mode==2;
            auto bad=ble(1);bad.parentRoot="USB";w.devices.push_back(bad);
            for(unsigned i=0;i<120;++i){
                std::vector<HidHidePhysicalIdentity> builtins;
                std::vector<ep::Candidate> externals;
                externalPriorityObserveDevices(g_externalPriority,1000+500*i,builtins,externals);
                CHECK(builtins.size()==1 && externals.size()==1 && externals.front().slot==0);
            }
            CHECK(w.logs.size()==1 && w.logs.front()["devices"][1]["roleEvidence"]=="external-connector");
            CHECK(w.resolves==30 && w.snapshots==0 && noMutations());
            if(queries<0)queries=w.pnpQueries;
            CHECK(queries==w.pnpQueries);
            CHECK(w.bleDetails.size()==(mode==1?2u:0u));
            for(const auto& entry:w.bleDetails){
                CHECK(entry.at("rejected").size()==1 && entry.at("rejected").at(0).at("stage")=="unexpected-parent");
                CHECK(entry.dump().find("ABCD")==std::string::npos);
            }
        }
    });
    run("OneX X2 Mini Pro BLE replaces an ambiguous USB preference without hiding either pad", [&] {
        for(const auto persona:{"disabled","steamdeck","dualsense-edge","elite"}){
            reset();w.board=false;w.persona=persona;w.host=w.persona!="disabled";
            g_machineIdentity={true,YmccFamily::OneXPlayer,"HandheldCompanion.Devices.OneXPlayerX2MiniPro","onex"};
            w.devices={device(externalRoot,externalLocation,1,0)};
            step(1000);step(1500);step(2000);
            CHECK(g_externalPriority.externalRoot==externalRoot);
            w.devices.push_back(ble(1));++g_xinputTopologyEpoch;
            g_axisCalibrationXinputKeys[1]=std::make_shared<const std::string>(w.devices.back().identity.baseContainerDevicePath);
            for(ULONGLONG t=2500;t<=6000;t+=500)step(t);
            CHECK(externalPriorityUiSlot(3,w.now)==1);
            CHECK(g_externalPrioritySourceMask==2 && noMutations() && w.visibility.hidden.empty());
            CHECK(g_externalPriority.reason=="ble-verified-builtin-identity-unknown-or-ambiguous");
            CHECK(std::any_of(w.logs.begin(),w.logs.end(),[](const json& entry){
                return entry.contains("builtinCandidates") && entry.at("builtinCandidates")==0 &&
                    entry.at("externalCandidates")==1 && entry.at("slot")==1 && entry.at("builtinHiddenAtSelection")==false;
            }));
            CHECK(externalPrioritySelectSource(2)==(w.persona=="disabled"));
            w.devices.pop_back();++g_xinputTopologyEpoch;step(6500);
            CHECK(externalPriorityUiSlot(3,w.now)!=1 && noMutations());
        }
    });
    run("BLE exact XInput HID routes keep the existing verified builtin hide and return", [&] {
        reset();w.devices.back()=ble(1);takeover();
        CHECK(g_externalPrioritySourceMask==2 && g_externalPriority.builtinRoot==builtinRoot);
        CHECK(w.visibility.hidden.size()==2);
        beginReturn();step(w.now+500);complete();step(w.now+3000);
        CHECK(w.visibility.hidden.empty());
    });
    run("BLE verifies source independently of family and never borrows a USB mouse route", [&] {
        for(const auto model:{"GPDWin5","ROGAllyX","XboxROGAllyX","OneXPlayerX2MiniPro","LegionGo",
                "SteamDeck","Ayaneo","Aokzoe","ZotacGamingZone","Ayn","Minisforum","SuiPlay","ValveSteamMachine"}){
            for(const auto persona:{"disabled","steamdeck","dualsense-edge","elite"}){
                reset();w.board=false;w.persona=persona;w.host=w.persona!="disabled";
                g_machineIdentity={true,std::string(model)=="OneXPlayerX2MiniPro"?YmccFamily::OneXPlayer:YmccFamily::Other,
                    std::string("HandheldCompanion.Devices.")+model,"physical"};
                w.devices={ble(0)};
                g_axisCalibrationXinputKeys[0]=std::make_shared<const std::string>(w.devices.front().identity.baseContainerDevicePath);
                step(1000);step(1500);step(2000);
                CHECK(externalPriorityUiSlot(1,w.now)==0 && g_externalPrioritySourceMask==1);
                CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPriorityVirtualSuspended && noMutations());
            }
        }
    });
    run("BLE hidden externally or visibility unknown cannot initiate takeover", [&] {
        for(int i=0;i<3;++i){
            reset();w.devices.back()=ble(1);
            if(i==0)w.visibility.valid=false;
            else w.visibility.hidden={U2W(i==1?w.devices.back().parentRoot:w.devices.back().identity.baseContainerDeviceInstanceId)};
            step(1000);step(1500);step(2000);
            CHECK(noMutations() && !g_externalPrioritySourceMask && !g_externalPriorityVirtualSuspended);
        }
    });
    run("BLE path requires a Bluetooth ancestor, live reverse binding and enabled preference", [&] {
        for(int i=0;i<5;++i){
            reset(i!=0);w.devices.back()=ble(1);
            if(i==1)w.devices.back().parentRoot="ROOT\\VIRTUAL";
            if(i==2)w.devices.back().reverse=false;
            if(i==3)w.devices.back().fresh=false;
            if(i==4)w.devices.back().identity.baseContainerDevicePath+="BAD";
            g_axisCalibrationXinputKeys[1]=std::make_shared<const std::string>(w.devices.back().identity.baseContainerDevicePath);
            step(1000);step(2000);step(3000);
            CHECK(noMutations() && !g_externalPrioritySourceMask && externalPriorityUiSlot(3,w.now)==4);
        }
    });
    run("Only a verified external slot can steer UI across families and virtual choices", [] {
        for(const auto* model:{"HandheldCompanion.Devices.GPDWin5","HandheldCompanion.Devices.XboxROGAllyX",
                "HandheldCompanion.Devices.ClawA2VM","HandheldCompanion.Devices.OneXPlayer",""}){
            for(const auto* persona:{"disabled","steamdeck"}){
                reset(); w.persona=persona; w.writes=false; w.host=w.persona!="disabled"; w.board=false;
                const bool known=*model!='\0';
                g_machineIdentity={known,known?YmccFamily::Other:YmccFamily::Unknown,model,known?"physical":""};
                w.devices.back().slot=1;
                const auto path=w.devices.back().identity.baseContainerDevicePath;
                g_axisCalibrationXinputKeys[1]=std::make_shared<const std::string>(path);
                step(1000); step(1500); step(2000);
                CHECK(externalPriorityUiSlot(3,w.now)==1);
                CHECK(externalPriorityUiSlot(1,w.now)==4);
                CHECK(externalPriorityUiSlot(3,w.now+1201)==4);
                CHECK(externalPrioritySelectSource(2)==(w.persona=="disabled"));
                CHECK((g_externalPrioritySourceMask.load()==2)==(w.persona=="disabled"));
                CHECK(noMutations() && w.snapshots==0 && !g_externalPriorityVirtualSuspended.load());
                g_axisCalibrationXinputKeys[1]=std::make_shared<const std::string>("replacement-path");
                CHECK(externalPriorityUiSlot(3,w.now)==4);
                g_axisCalibrationXinputKeys[1].reset();
                ++g_xinputTopologyEpoch;
                w.devices.back().slot=2;
                g_axisCalibrationXinputKeys[2]=std::make_shared<const std::string>(path);
                CHECK(externalPriorityUiSlot(7,w.now)==4);
                step(2500); CHECK(externalPriorityUiSlot(5,w.now)==2);
                ++w.power; CHECK(externalPriorityUiSlot(5,w.now)==4);
                step(3000); CHECK(externalPriorityUiSlot(5,w.now)==2);
                w.devices.back().fresh=false;
                step(3500); CHECK(externalPriorityUiSlot(5,w.now)==4);
                w.devices.back().fresh=true;
                step(4000); CHECK(externalPriorityUiSlot(5,w.now)==2);
                w.settings["ownership"]["externalControllerPriority"]=false;
                step(4500); CHECK(externalPriorityUiSlot(5,w.now)==4);
                CHECK(!externalPrioritySelectSource(4) && noMutations());
            }
        }
    });
    run("Expired external read-only selection reoffers current native foreground isolation", [] {
        reset(); w.persona="disabled"; w.host=false; w.nativeIsolationBusy=true;
        step(1000); step(1500); step(2000);
        const auto reoffers=[&] { return std::count(w.events.begin(),w.events.end(),"foreground-reoffer"); };
        CHECK(g_externalPrioritySourceMask.load()!=0); CHECK(reoffers()==1);
        w.devices.back().fresh=false;
        step(2500); step(3000);
        CHECK(g_externalPrioritySourceMask.load()!=0); CHECK(reoffers()==1);
        step(3500);
        CHECK(g_externalPrioritySourceMask.load()==0); CHECK(reoffers()==2);
        CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(noMutations());
        const auto mouseReoffers=[&] { return std::count(w.events.begin(),w.events.end(),"mouse-reoffer"); };
        CHECK(mouseReoffers()==1);
        step(4000); CHECK(reoffers()==2); CHECK(mouseReoffers()==1);
        w.devices.back().fresh=true; step(4500);
        CHECK(g_externalPrioritySourceMask.load()!=0); CHECK(reoffers()==3); CHECK(noMutations());
    });
    run("Disabling external priority releases a read-only source with hardware writes closed", [] {
        for (const bool personaChanged : {false, true}) {
            reset(); w.persona="disabled"; w.host=false; w.nativeIsolationBusy=true;
            step(1000); step(1500); step(2000);
            CHECK(g_externalPrioritySourceMask.load()!=0);
            const auto reoffers=[&] { return std::count(w.events.begin(),w.events.end(),"mouse-reoffer"); };
            CHECK(reoffers()==0);
            if(personaChanged)w.persona="x360";
            w.writes=false;
            w.settings["ownership"]["externalControllerPriority"]=false;
            step(2500);
            CHECK(g_externalPrioritySourceMask.load()==0);
            CHECK(g_externalPrioritySourceDeadline.load()==0);
            CHECK(!g_externalPriorityVirtualSuspended.load());
            CHECK(!g_externalPriority.returning);
            CHECK(reoffers()==1);
            step(3000); step(6000);
            CHECK(reoffers()==1);
            CHECK(noMutations());
        }
    });
    run("External provider fault reoffers native foreground only without owned return duty", [] {
        for(const bool ownsReturn:{false,true}){
            reset(); w.persona="disabled"; w.host=false;
            w.nativeIsolationBusy=!ownsReturn;
            step(1000); step(1500); step(2000);
            if(ownsReturn){ complete(); step(2500); }
            const auto reoffers=[&] { return std::count(w.events.begin(),w.events.end(),"foreground-reoffer"); };
            CHECK(g_externalPrioritySourceMask.load()!=0); CHECK(reoffers()==1);
            const auto hidden=w.visibility.hidden;
            const auto launches=w.launches;
            w.settingsThrow=true; step(w.now+500); step(w.now+3000);
            CHECK(g_externalPrioritySourceDeadline.load()==0);
            CHECK(g_externalPriorityVirtualSuspended.load()==ownsReturn);
            CHECK(w.visibility.hidden==hidden); CHECK(w.launches==launches);
            CHECK(reoffers()==(ownsReturn?1:2));
            if(ownsReturn){ CHECK(w.durable.refreshPending); continue; }
            CHECK(g_externalPrioritySourceMask.load()==0); CHECK(noMutations());
            w.settingsThrow=false; step(w.now+3000);
            CHECK(g_externalPrioritySourceMask.load()!=0); CHECK(reoffers()==3); CHECK(noMutations());
        }
    });
    run("Win5 external slot is selected while foreground isolation returns its builtin hide", [] {
        reset(); w.persona="disabled"; w.host=false; w.nativeIsolationBusy=true;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        w.devices.front()=device("USB\\VID_045E&PID_028E\\WIN5-BUILTIN",builtinLocation,0,0);
        w.devices.back().slot=1;
        w.visibility.hidden={U2W(w.devices.front().identity.deviceInstanceId)};
        step(1000); step(1500); step(2000);
        CHECK(g_externalPriority.reason=="native-isolation-return-pending");
        CHECK(g_externalPrioritySourceMask.load()==2);
        CHECK(externalPrioritySelectSource(2)); CHECK(!externalPrioritySelectSource(0));
        CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(noMutations());
        step(2500); CHECK(noMutations());
        CHECK(std::count(w.events.begin(),w.events.end(),"foreground-reoffer")==1);
        w.nativeIsolationBusy=false; w.visibility.hidden.clear(); step(3000);
        CHECK(w.launches==1); CHECK(w.durable.builtinRoot==w.devices.front().identity.baseContainerDeviceInstanceId);
        CHECK(!hidHideContainsPath(w.visibility.hidden,w.devices.back().identity.deviceInstanceId));
        complete(); step(3500); CHECK(g_externalPriority.active);
    });
    run("Win5 drops stale read-only selection after a raced visibility check", [] {
        for (const auto [visibilityVerified, topologyChanged] : {
                std::pair{false, false}, std::pair{false, true}, std::pair{true, true}}) {
            reset(); w.persona="disabled"; w.host=false; w.nativeIsolationBusy=true;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            w.devices.back().slot=1;
            step(1000); step(1500); step(2000);
            CHECK(g_externalPrioritySourceMask.load()==2);
            w.nativeIsolationBusy=false;
            w.snapshotOk=visibilityVerified;
            if(topologyChanged)w.onSnapshot=[] { ++g_xinputTopologyEpoch; };
            step(2500);
            CHECK(g_externalPrioritySourceMask.load()==(topologyChanged?0u:2u));
            CHECK(!g_externalPriorityVirtualSuspended.load());
            CHECK(!g_externalPriority.active && !g_externalPriority.returning);
            CHECK(noMutations());
            CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==int(topologyChanged));
        }
    });
    run("Win5 revalidates the external source before issuing builtin suppression", [] {
        for (const unsigned changedOnSnapshot : {2u, 3u}) {
            reset(); w.persona="disabled"; w.host=false; w.nativeIsolationBusy=true;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            w.devices.back().slot=1;
            step(1000); step(1500); step(2000);
            CHECK(g_externalPrioritySourceMask.load()==2);
            w.nativeIsolationBusy=false;
            auto changeTopology=[&](auto&& self,unsigned remaining)->void {
                w.onSnapshot=[&,remaining]{
                    if(remaining==1)++g_xinputTopologyEpoch;
                    else self(self,remaining-1);
                };
            };
            changeTopology(changeTopology,changedOnSnapshot);
            step(2500);
            CHECK(noMutations() && w.visibility.hidden.empty());
            CHECK(g_externalPriority.returning && !g_externalPriority.builtinHidden);
            step(3000);
            CHECK(!g_externalPriorityVirtualSuspended.load());
            CHECK(g_externalPrioritySourceMask.load()==0);
            CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==1);
        }
    });
    run("Win5 verified external input recovers during failed-hide cooldown without another port action", [] {
        reset(); w.persona="disabled"; w.host=false; w.saveOk=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        w.devices.back().slot=1;
        step(1000); step(1500); step(2000); CHECK(g_externalPriority.returning);
        CHECK(g_externalPrioritySourceMask.load()==2);
        w.saveOk=true; step(2500); CHECK(!g_externalPriorityVirtualSuspended.load());
        CHECK(g_externalPrioritySourceMask.load()==2 && externalPrioritySelectSource(2));
        CHECK(std::count(w.events.begin(),w.events.end(),"foreground-reoffer")==1);
        step(3000); step(3500); step(4000);
        CHECK(w.now<g_externalPriority.retryAt);
        CHECK(g_externalPrioritySourceMask.load()==2 && externalPrioritySelectSource(2));
        CHECK(!externalPrioritySelectSource(0)); CHECK(w.launches==0 && w.stops==0);
        step(5500); CHECK(g_externalPriority.state=="degraded");
        CHECK(externalPrioritySelectSource(2)); CHECK(w.launches==0);
        w.settings["ownership"]["externalControllerPriority"]=false; step(6000);
        CHECK(!externalPrioritySelectSource(2)); CHECK(g_externalPrioritySourceMask.load()==0);
    });
    run("Win5 owned return releases the mouse when the retained external proof is stale", [] {
        for (int scenario=0;scenario<3;++scenario) {
            reset(); w.persona="disabled"; w.host=false; w.saveOk=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            w.devices.back().slot=1;
            step(1000); step(1500); step(2000);
            CHECK(g_externalPriority.returning);
            CHECK(g_externalPrioritySourceMask.load()==2);
            CHECK(g_externalPriorityVirtualSuspended.load());
            const auto mouseReoffers=[] { return std::count(w.events.begin(),w.events.end(),"mouse-reoffer"); };
            CHECK(mouseReoffers()==0);
            w.saveOk=true;
            if(scenario==1)++g_xinputTopologyEpoch;
            if(scenario==2)++w.power;
            step(scenario==0?4000:2500);
            CHECK(!g_externalPriority.returning);
            CHECK(!g_externalPriorityVirtualSuspended.load());
            CHECK(g_externalPrioritySourceMask.load()==0);
            CHECK(g_externalPrioritySourceDeadline.load()==0);
            CHECK(mouseReoffers()==1);
            const auto savesAfterReturn=w.saves;
            w.devices.back().fresh=false;
            step(w.now+500); step(w.now+500);
            CHECK(mouseReoffers()==1);
            CHECK(w.saves==savesAfterReturn);
            CHECK(w.launches==0 && w.stops==0);
        }
    });
    run("ROG Xbox builtin identity survives unsupported connector query", [] {
        for (const auto& model : {std::make_pair("HandheldCompanion.Devices.XboxROGAlly", "rog-xbox:0x1B4C"), std::make_pair("HandheldCompanion.Devices.XboxROGAllyX", "rog-xbox:0x1ABE")}) {
            reset(); w.board=false; g_machineIdentity.family=YmccFamily::Other; g_machineIdentity.deviceClass=model.first; g_machineIdentity.inputHidKey=model.second;
            const bool x=std::string(model.first).back()=='X';
            const std::string root=x?"USB\\VID_0B05&PID_1ABE\\BUILTIN":"USB\\VID_0B05&PID_1B4C\\BUILTIN";
            w.devices.front()=device(root,builtinLocation,-1,1); w.devices.front().identity.vendorId=0x0B05; w.devices.front().identity.productId=x?0x1ABE:0x1B4C;
            takeover(); CHECK(w.durable.builtinRoot==root); CHECK(g_externalPriority.externalRoot==externalRoot);
            CHECK(std::find(w.visibility.hidden.begin(),w.visibility.hidden.end(),U2W(externalRoot))==w.visibility.hidden.end());
            beginReturn();step(w.now+500);complete();step(w.now+3000);CHECK(!g_externalPriorityVirtualSuspended.load());CHECK(w.visibility.hidden.empty());
        }
    });
    run("ROG Xbox authority never comes from Xbox label slot or partial model", [] {
        for(unsigned scenario=0;scenario<7;++scenario){
            reset();w.board=false;g_machineIdentity.family=YmccFamily::Other;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAlly";g_machineIdentity.inputHidKey="rog-xbox:0x1B4C";
            auto builtin=device("USB\\VID_0B05&PID_1B4C\\BUILTIN",builtinLocation,-1,1);builtin.identity.vendorId=0x0B05;builtin.identity.productId=0x1B4C;w.devices.front()=builtin;
            if(scenario==0)g_machineIdentity.resolved=false;
            if(scenario==1)g_machineIdentity.deviceClass="HandheldCompanion.Devices.DefaultDevice";
            if(scenario==2)g_machineIdentity.inputHidKey="rog-xbox:0x1ABE";
            if(scenario==3)w.devices.front().identity.vendorId=0x045E;
            if(scenario==4)w.devices.front().identity.baseContainerDeviceInstanceId="USB\\VID_045E&PID_028E\\NOT_BUILTIN";
            if(scenario==5)w.devices.front().identity.productId=0x1ABE;
            if(scenario==6){auto second=builtin;second.identity.baseContainerDeviceInstanceId="USB\\VID_0B05&PID_1B4C\\SECOND";second.location="OTHER-PORT";w.devices.push_back(second);}
            for(ULONGLONG time=1000;time<5000;time+=500)step(time);
            CHECK(noMutations());CHECK(!g_externalPriorityVirtualSuspended.load());CHECK(w.visibility.hidden.empty());
        }
    });
    run("ROG Xbox external priority does not require virtual Host enabled", [] {
        reset();w.board=false;w.host=false;g_machineIdentity.family=YmccFamily::Other;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAlly";g_machineIdentity.inputHidKey="rog-xbox:0x1B4C";
        auto builtin=device("USB\\VID_0B05&PID_1B4C\\BUILTIN",builtinLocation,-1,1);builtin.identity.vendorId=0x0B05;builtin.identity.productId=0x1B4C;w.devices.front()=builtin;
        takeover();CHECK(w.stops==0);CHECK(g_externalPriority.builtinHidden);CHECK(g_externalPriority.externalRoot==externalRoot);
        w.devices.back().fresh=false;step(3000);step(5000);step(5500);CHECK(g_externalPriority.returning);step(6000);complete();step(9000);
        CHECK(!g_externalPriorityVirtualSuspended.load());CHECK(w.visibility.hidden.empty());CHECK(g_externalPriority.enabled);
    });
    run("connector read does not demand device write permission", [] {
        reset(); w.board=false;
        for(auto& d:w.devices)d.deniedAccessMask=GENERIC_WRITE;
        takeover();CHECK(!w.hubOpens.empty());
        for(const auto& opened:w.hubOpens)CHECK(opened.desiredAccess==0);
    });
    run("quiet OFF policy bounds repeated settings reads", [] {
        reset(false); step(1000); step(1500);
        CHECK(w.settingsReads == 2); CHECK(g_externalPriority.disabledPolicyKnown);
        for (ULONGLONG time = 2000; time < 31500; time += 500) step(time);
        CHECK(w.settingsReads == 2); CHECK(!g_externalPriority.enabled); CHECK(noMutations());
        step(31500); CHECK(w.settingsReads == 3); CHECK(w.loads == 1);
    });
    run("quiet OFF settings event defeats identical metadata", [] {
        reset(false); w.freezeMetadata = true; step(1000); step(1500);
        w.settings["ownership"]["externalControllerPriority"] = true;
        externalPrioritySettingsChanged(); step(2000);
        CHECK(w.settingsReads == 3); CHECK(g_externalPriority.enabled);
        CHECK(!g_externalPriority.disabledPolicyKnown); CHECK(w.launches == 0);
    });
    run("quiet OFF notification skips metadata and dirty notification reads even with identical stamps", [] {
        using ymcc::monitorGameRules::Notice;
        reset(false); w.freezeMetadata = true; w.settingsNotice = Notice::Dirty;
        step(1000); step(1500);
        const int metadata = w.metadataReads;
        w.settingsNotice = Notice::Quiet; step(2000); step(2500);
        CHECK(w.metadataReads == metadata); CHECK(w.settingsReads == 2); CHECK(noMutations());
        w.settings["ownership"]["externalControllerPriority"] = true;
        w.settingsNotice = Notice::Dirty; step(3000);
        CHECK(w.metadataReads == metadata+1); CHECK(w.settingsReads == 3);
        CHECK(g_externalPriority.enabled); CHECK(!g_externalPriority.disabledPolicyKnown); CHECK(w.launches == 0);
    });
    run("quiet OFF notification cannot extend the 30-second current-byte bound", [] {
        using ymcc::monitorGameRules::Notice;
        reset(false); w.freezeMetadata = true; w.settingsNotice = Notice::Dirty;
        step(1000); step(1500);
        w.settings["ownership"]["externalControllerPriority"] = true;
        w.settingsNotice = Notice::Quiet; step(31000); CHECK(w.settingsReads == 2);
        step(31500); CHECK(w.settingsReads == 3); CHECK(g_externalPriority.enabled); CHECK(w.launches == 0);
    });
    run("quiet OFF metadata change observes policy before fallback", [] {
        reset(false); step(1000); step(1500);
        w.settings["ownership"]["externalControllerPriority"] = true; step(2000);
        CHECK(w.settingsReads == 3); CHECK(g_externalPriority.enabled);
        CHECK(!g_externalPriority.disabledPolicyKnown); CHECK(w.launches == 0);
    });
    run("quiet OFF identical external metadata delays only enabling within 30sec", [] {
        reset(false); w.freezeMetadata = true; step(1000); step(1500);
        w.settings["ownership"]["externalControllerPriority"] = true;
        for (ULONGLONG time = 2000; time < 31500; time += 500) step(time);
        CHECK(w.settingsReads == 2); CHECK(!g_externalPriority.enabled); CHECK(noMutations());
        step(31500); CHECK(g_externalPriority.enabled); CHECK(w.settingsReads == 3);
    });
    run("quiet OFF metadata failure bypasses inactive memo", [] {
        reset(false); step(1000); step(1500); w.metadataKnown = false;
        step(2000); step(2500); CHECK(w.settingsReads == 4);
        CHECK(!g_externalPriority.disabledPolicyKnown); CHECK(noMutations());
    });
    run("strict policy read bypasses inactive memo before admission", [] {
        reset(false); w.freezeMetadata = true; step(1000); step(1500);
        w.settings["ownership"]["externalControllerPriority"] = true;
        CHECK(externalPriorityDesired()); CHECK(w.settingsReads == 3);
        CHECK(!g_externalPriority.disabledPolicyKnown); CHECK(noMutations());
    });
    run("quiet OFF power changes and retained return duty bypass memo", [] {
        reset(false); step(1000); step(1500); ++w.power; step(2000);
        CHECK(w.settingsReads == 3); CHECK(!g_externalPriority.disabledPolicyKnown);
        step(2500); CHECK(w.settingsReads == 4); CHECK(g_externalPriority.disabledPolicyKnown);
        g_externalPriority.returning = true; step(3000);
        CHECK(w.settingsReads == 5); CHECK(!g_externalPriority.disabledPolicyKnown);
    });
    run("default false malformed settings do not mutate", [] {
        for (const auto& settings : std::vector<json>{json::object(), {{"ownership", json::object()}},
            {{"ownership", {{"externalControllerPriority", "true"}}}}, {{"ownership", {{"externalControllerPriority", nullptr}}}}}) {
            reset(); w.settings = settings; step(1000); step(2000); CHECK(!g_externalPriority.enabled); CHECK(noMutations());
            CHECK(externalControllerPrioritySnapshot()["state"] == "off");
        }
    });
    run("no external unknown virtual unresolved nonfresh reverse mismatch wait", [] {
        for (unsigned scenario = 0; scenario < 7; ++scenario) {
            reset(); auto& ext = w.devices.back();
            if (scenario == 0) w.devices.pop_back(); else if (scenario == 1) ext.portKind = -1;
            else if (scenario == 2) ext.identity.deviceInstanceId = "VIRTUAL";
            else if (scenario == 3) ext.identity.resolved = false; else if (scenario == 4) ext.fresh = false;
            else if (scenario == 5) ext.reverse = false; else ext.location.clear();
            for (ULONGLONG time = 1000; time < 5000; time += 500) step(time);
            CHECK(!g_externalPriority.active); CHECK(noMutations()); CHECK(!g_externalPriorityVirtualSuspended.load());
        }
    });
    run("unknown board removable MSI and ambiguous builtins never hide", [] {
        for (unsigned scenario = 0; scenario < 3; ++scenario) {
            reset();
            if (scenario == 0) g_machineIdentity.family = YmccFamily::Unknown;
            if (scenario == 1) { w.board = false; w.devices.front().portKind = 1; w.devices.front().slot = 1; }
            if (scenario == 2) w.devices.push_back(device("USB\\VID_1111&PID_2222\\OTHER", "PCIROOT(0)#USBROOT(0)#USB(2)", 0));
            for (ULONGLONG time = 1000; time < 5000; time += 500) step(time);
            CHECK(noMutations()); CHECK(!g_externalPriorityVirtualSuspended.load());
        }
    });
    run("USB internal hub inside removable dock stays external", [] {
        reset(); auto dock = device("USB\\VID_1111&PID_2222\\DOCK", "DOCK-PORT", 1);
        w.devices[1].portKind = 0; w.devices[1].parentRoot = dock.identity.baseContainerDeviceInstanceId; w.devices.push_back(dock);
        CHECK(externalPriorityUsbPortKind(externalRoot) == 1);
        json evidence;
        CHECK(externalPriorityUsbPortKindWithEvidence(externalRoot, &evidence, 0) == 1);
        CHECK(evidence["portKind"] == 1); CHECK(evidence["reason"] == "user-connectable-hop");
        CHECK(evidence["desiredAccess"] == 0); CHECK(evidence["hops"].size() == 2);
        CHECK(evidence["hops"][0]["node"] == externalRoot); CHECK(evidence["hops"][0]["portKind"] == 0);
        CHECK(evidence["hops"][1]["node"] == dock.identity.baseContainerDeviceInstanceId);
        CHECK(evidence["hops"][1]["portKind"] == 1);
        w.devices.back().portKind = -1; CHECK(externalPriorityUsbPortKind(externalRoot) == -1);
        CHECK(externalPriorityUsbPortKindWithEvidence(externalRoot, &evidence, 0) == -1);
        CHECK(evidence["portKind"] == -1); CHECK(evidence["reason"] == "hop-unproven"); CHECK(evidence["hops"].size() == 2);
        CHECK(evidence["hops"][1]["reason"] == "connector-query-failed");
        CHECK(evidence["hops"][1]["queryError"] == ERROR_NOT_SUPPORTED); CHECK(!w.hubOpen);
    });
    run("neutral takeover canonical stop WAL before hides exact root cycle", [] {
        reset(); takeover(); CHECK(w.stops == 1); CHECK(w.resets >= 2); CHECK(g_externalPrioritySourceMask.load() == 1);
        CHECK(eventIndex("host-stop") < eventIndex("wal:owned")); CHECK(eventIndex("wal:owned") < eventIndex("command:"));
        CHECK(w.durable.builtinRoot == builtinRoot); CHECK(w.durable.locationPath == builtinLocation);
        CHECK(eventIndex("cycle:") < w.events.size()); CHECK(w.events[eventIndex("cycle:")].find(builtinRoot) != std::string::npos);
        CHECK(w.events[eventIndex("cycle:")].find(builtinLocation) != std::string::npos);
        CHECK(g_externalPriority.state == "active");
    });
    run("same location MSI mode2 re-resolves mode1 after stop", [] {
        reset(); w.onStop = [] { w.devices.front() = device(mode1Root, builtinLocation, 0); };
        takeover(); CHECK(w.durable.builtinRoot == mode1Root); CHECK(w.events[eventIndex("cycle:")].find(mode1Root) != std::string::npos);
    });
    run("asynchronous mode1 arrival waits without stopping Host twice", [] {
        reset(); w.onStop = [] { w.devices.erase(w.devices.begin()); };
        step(1000); step(1500); step(2000); CHECK(g_externalPriority.takingOver); CHECK(w.launches == 0); CHECK(w.stops == 1);
        step(2500); step(3000); CHECK(w.stops == 1); CHECK(w.saves == 0);
        w.devices.insert(w.devices.begin(), device(mode1Root, builtinLocation, 0)); ++g_xinputTopologyEpoch;
        step(3500); CHECK(g_externalPriority.cycleProcess != nullptr); CHECK(w.stops == 1); CHECK(w.durable.builtinRoot == mode1Root);
    });
    run("same port arrival timeout holds attempt until actual reconnect", [] {
        reset(); w.onStop = [] { w.devices.erase(w.devices.begin()); };
        step(1000); step(1500); step(2000); step(9500); CHECK(g_externalPriority.takingOver);
        step(10000); CHECK(g_externalPriority.returning); step(10500); CHECK(!g_externalPriorityVirtualSuspended.load());
        w.devices.insert(w.devices.begin(), device(mode1Root, builtinLocation, 0)); ++g_xinputTopologyEpoch;
        for (ULONGLONG time = 11000; time <= 17000; time += 500) step(time);
        CHECK(w.stops == 1); CHECK(w.launches == 0); CHECK(!g_externalPriority.takingOver);
        w.devices[1].fresh = false;
        for (ULONGLONG time = 17500; time <= 20500; time += 500) step(time);
        w.devices[1].fresh = true;
        for (ULONGLONG time = 21000; time <= 23000 && !g_externalPriority.cycleProcess; time += 500) step(time);
        CHECK(g_externalPriority.cycleProcess != nullptr); CHECK(w.launches == 1);
    });
    run("builtin moved port never hidden and times out without further stop", [] {
        reset(); w.onStop = [] { w.devices.front().location = "PCIROOT(0)#USBROOT(0)#USB(9)"; };
        step(1000); step(1500); step(2000); CHECK(w.saves == 0); CHECK(w.launches == 0);
        step(10000); CHECK(g_externalPriority.returning); step(10500); CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(w.stops == 1);
    });
    run("external moved location or disable during stop prevents hide", [] {
        for (unsigned scenario = 0; scenario < 2; ++scenario) {
            reset(); w.onStop = [scenario] {
                if (scenario == 0) w.devices.back().location = "PCIROOT(0)#USBROOT(0)#USB(8)";
                else w.settings["ownership"]["externalControllerPriority"] = false;
            };
            step(1000); step(1500); step(2000); CHECK(g_externalPriority.returning); CHECK(w.saves == 0); CHECK(w.launches == 0);
        }
    });
    run("release quarantine lifecycle state busy owner block hides", [] {
        for (unsigned scenario = 0; scenario < 3; ++scenario) {
            reset(); if (scenario == 0) w.stopLeavesHost = true; else if (scenario == 1) g_inputHostReleaseQuarantined = true; else w.borrowBusy = true;
            step(1000); step(1500); step(2000); CHECK(w.saves == 0); CHECK(w.launches == 0); CHECK(w.visibility.hidden.empty());
        }
    });
    run("WAL failure cannot hide register or cloak", [] {
        reset(); w.saveOk = false; step(1000); step(1500); step(2000);
        CHECK(g_externalPriority.returning); CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
        CHECK(eventIndex("command:") == w.events.size()); CHECK(w.launches == 0);
    });
    run("partial hide failure returns owned changes retains foreign cloak", [] {
        reset(); w.visibility.hidden = {L"USB\\VID_9999&PID_0001\\FOREIGN"}; w.visibility.cloaking = true;
        w.failVerb = L"--dev-hide"; step(1000); step(1500); step(2000);
        CHECK(g_externalPriority.returning); CHECK(w.durable.refreshPending); CHECK(!w.durable.hiddenPaths.empty());
        w.failVerb.clear(); step(2500); CHECK(g_externalPriority.cycleProcess != nullptr); CHECK(w.durable.refreshPending);
        CHECK(w.visibility.hidden == std::vector<std::wstring>{L"USB\\VID_9999&PID_0001\\FOREIGN"}); CHECK(w.visibility.cloaking);
    });
    run("preexisting builtin hide cannot be borrowed", [] {
        reset(); w.visibility.hidden = {U2W(builtinRoot)}; step(1000); step(1500); step(2000);
        CHECK(w.saves == 0); CHECK(w.launches == 0); CHECK(w.visibility.hidden == std::vector<std::wstring>{U2W(builtinRoot)});
    });
    run("active stable selection multiple pads slot reorder discovery caching", [] {
        reset(); takeover(); const auto beforeDeadline = w.resolves;
        // Discovery at 1000 has its next deadline at 3000. Refresh there is required.
        step(3000); CHECK(w.resolves == beforeDeadline + 1); const auto cached = w.resolves;
        w.devices.push_back(device("USB\\VID_0001&PID_0001\\EARLIER", "PCIROOT(0)#USBROOT(0)#USB(7)", 1, 1));
        step(3500); CHECK(w.resolves == cached); CHECK(g_externalPriority.externalRoot == externalRoot);
        const auto beforeChangedSlotSnapshots = w.snapshots;
        w.devices[1].slot = 3; ++g_xinputTopologyEpoch; step(4000);
        CHECK(g_externalPriority.externalRoot == externalRoot); CHECK(g_externalPrioritySourceMask.load() == 8);
        // 1 discovery + 1 FreshCandidate on changed slot; exactly one visibility recheck.
        CHECK(w.resolves == cached + 2); CHECK(w.snapshots == beforeChangedSlotSnapshots + 1);
        const auto afterDirty = w.resolves, afterChangedSlotSnapshots = w.snapshots;
        step(4500); CHECK(w.resolves == afterDirty); CHECK(w.snapshots == afterChangedSlotSnapshots);
        CHECK(g_externalPrioritySourceMask.load() == 8);
        step(6000); CHECK(w.resolves == afterDirty + 1);
        CHECK(g_externalPriority.externalRoot == externalRoot); CHECK(w.stops == 1); CHECK(w.launches == 1);
    });
    run("active hotplug flap respects 2sec absence", [] {
        reset(); takeover(); w.devices.back().fresh = false;
        step(3000); step(3500); step(4000); step(4500); CHECK(g_externalPriority.active); CHECK(!g_externalPriority.returning);
        w.devices.back().fresh = true; step(5000); CHECK(g_externalPriority.active); CHECK(g_externalPrioritySourceMask.load() == 1);
        w.devices.back().fresh = false; step(5500); step(6000); step(6500); step(7000); CHECK(!g_externalPriority.returning);
        step(7500); CHECK(g_externalPriority.returning); CHECK(g_externalPrioritySourceMask.load() == 0);
    });
    run("suspend resume keeps preference disable returns automatically", [] {
        reset(); takeover(); g_powerLifecycle = PowerLifecycle::Suspended; g_inputReady = false; ++w.power;
        step(3000); step(10000); CHECK(g_externalPriority.active); CHECK(!g_externalPriority.returning); CHECK(w.launches == 1);
        g_powerLifecycle = PowerLifecycle::Ready; g_inputReady = true; step(10500);
        CHECK(g_externalPriority.active); CHECK(g_externalPrioritySourcePower.load() == w.power);
        beginReturn(); CHECK(g_externalPrioritySourceMask.load() == 0); CHECK(g_externalPriorityVirtualSuspended.load());
    });
    run("durable return duty and suppression persist until success receipt", [] {
        reset(); takeover();
        const auto mouseReoffers=[] { return std::count(w.events.begin(),w.events.end(),"mouse-reoffer"); };
        w.writes=false;
        w.settings["ownership"]["externalControllerPriority"]=false;
        step(3000);
        CHECK(g_externalPriority.active);
        CHECK(g_externalPrioritySourceMask.load()!=0);
        CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(w.durable.refreshPending);
        CHECK(mouseReoffers()==0);
        w.writes=true;
        beginReturn(); step(4000);
        CHECK(g_externalPriority.cycleProcess != nullptr); CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty());
        CHECK(w.durable.hiddenPaths.empty()); CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(mouseReoffers()==0);
        step(4500); CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        complete(); step(5000); CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(mouseReoffers()==0);
        step(7000); CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriority.returning);
        CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(w.reprobes == 1); CHECK(g_externalPriority.state == "off");
        CHECK(mouseReoffers()==1);
        step(7500); step(10000); CHECK(mouseReoffers()==1);
    });
    run("return launch failures capped at two per power enable episode", [] {
        reset(); takeover(); beginReturn(); w.launchOk = false; step(3500); step(6500); step(9500); step(12500);
        CHECK(w.launches == 3); CHECK(w.durable.refreshPending); CHECK(g_externalPriority.returning); CHECK(g_externalPriorityVirtualSuspended.load());
        ++w.power; step(15500); CHECK(w.launches == 4); CHECK(w.durable.refreshPending);
    });
    run("nonzero return receipt retains durable duty after attempt cap", [] {
        reset(); takeover(); beginReturn(); step(3500); complete(23); step(4000); CHECK(w.durable.refreshPending);
        step(6500); CHECK(w.launches == 3); complete(23); step(7000); step(9500); CHECK(w.launches == 3);
        CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==0);
    });
    run("return location drift retains duty never cycles wrong port", [] {
        reset(); takeover(); beginReturn(); w.devices.front().location = "PCIROOT(0)#USBROOT(0)#USB(9)";
        step(3500); CHECK(w.launches == 1); CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(w.durable.locationPath == builtinLocation);
    });
    run("Win5 223548 waits for builtin return without repeated configuration queries", [] {
        reset();w.persona="disabled";w.host=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        takeover();
        const auto builtin=w.devices.front();
        w.devices.clear();++g_xinputTopologyEpoch;
        step(3000);step(5000);step(5500);
        CHECK(w.durable.refreshPending && w.durable.hiddenPaths.empty() && w.durable.applications.empty());
        CHECK(g_externalPriority.returning && g_externalPriorityVirtualSuspended.load());
        const int saves=w.saves,snapshots=w.snapshots;
        for(unsigned t:{8500,11500,14500,17500})step(t);
        CHECK(w.launches==1 && w.durable.refreshPending && !g_externalPriority.returnCycleAttempts);
        CHECK(w.snapshots==snapshots && w.saves==saves);
        w.devices.push_back(builtin);++g_xinputTopologyEpoch;
        w.snapshotOk=false;step(20500);
        CHECK(w.snapshots>snapshots && w.launches==1 && w.durable.refreshPending);
        w.snapshotOk=true;step(23500);
        CHECK(w.launches==2 && g_externalPriority.cycleRestoring && w.durable.refreshPending);
        complete();step(24000);step(26500);
        CHECK(!g_externalPriorityVirtualSuspended.load() && !externalPriorityHasDebt(w.durable));
    });
    run("Win5 other external pad cannot mask an absent builtin or authorize its return", [] {
        reset();w.persona="disabled";w.host=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        takeover();
        const auto builtin=w.devices.front();
        w.devices={device(onexTopologyLeaf,externalLocation,1,1)};
        ++g_xinputTopologyEpoch;
        step(3000);step(5000);step(5500);step(6000);step(6500);
        CHECK(w.durable.refreshPending && w.durable.hiddenPaths.empty() && w.durable.applications.empty());
        CHECK(g_externalPriority.returning && g_externalPriorityVirtualSuspended.load());
        const int saves=w.saves,snapshots=w.snapshots;
        for(unsigned t:{9500,12500,15500,18500})step(t);
        CHECK(w.launches==1 && w.durable.refreshPending && !g_externalPriority.returnCycleAttempts);
        CHECK(w.snapshots==snapshots && w.saves==saves);
        auto wrong=builtin;wrong.location=externalLocation;
        w.devices.push_back(wrong);++g_xinputTopologyEpoch;step(21500);
        CHECK(w.snapshots==snapshots && w.saves==saves && w.launches==1 && w.durable.refreshPending);
        step(24000);
        w.devices.back()=builtin;step(24500); // cached location is stale
        CHECK(w.launches==2 && g_externalPriority.cycleRestoring && w.durable.refreshPending);
        complete();step(25000);step(27500);
        CHECK(!g_externalPriorityVirtualSuspended.load() && !externalPriorityHasDebt(w.durable));
    });
    run("startup inherited refresh only duty paid before unfreeze", [] {
        reset(false); ownDebt(); w.durable.hiddenPaths.clear(); w.durable.applications.clear(); w.durable.cloakChanged = false;
        w.visibility.hidden.clear(); w.visibility.applications.clear(); w.visibility.cloaking = false;
        step(1000); CHECK(g_externalPriority.returning); CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(w.launches == 1);
        complete(); step(1500); CHECK(w.durable.refreshPending); step(4000);
        CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriorityVirtualSuspended.load());
    });
    run("startup refresh-only debt keeps suppression after two helper exit code 4 receipts", [] {
        reset(false); ownDebt();
        w.durable.hiddenPaths.clear(); w.durable.applications.clear(); w.durable.cloakChanged = false;
        w.visibility.hidden.clear(); w.visibility.applications.clear(); w.visibility.cloaking = false;
        step(1000); CHECK(w.launches == 1);
        complete(4); step(1500); CHECK(g_externalPriority.reason == "return-port-refresh-failed:4");
        step(4000); CHECK(w.launches == 2);
        complete(4); step(4500); CHECK(g_externalPriority.reason == "return-port-refresh-failed:4");
        step(7000); step(10000); CHECK(w.launches == 2);
        CHECK(g_externalPriority.returning); CHECK(!g_externalPriority.cycleReturnVerified);
        CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(w.reprobes == 0);
    });
    run("unreadable cycle exit code cannot verify takeover or return", [] {
        reset(); step(1000); step(1500); step(2000);
        complete(0, false); step(2500);
        CHECK(!g_externalPriority.active); CHECK(g_externalPriority.returning);
        CHECK(std::any_of(w.logs.begin(), w.logs.end(), [](const auto& entry) {
            return entry.value("reason", "") == std::string("builtin-port-refresh-exit-code-unavailable");
        }));
        CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());

        reset(); takeover(); beginReturn(); step(3500);
        complete(0, false); step(4000);
        CHECK(!g_externalPriority.cycleReturnVerified);
        CHECK(g_externalPriority.reason == "return-port-refresh-exit-code-unavailable");
        step(6500); CHECK(w.launches == 3);
        complete(); step(7000); step(9500);
        CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriorityVirtualSuspended.load());
    });
    run("clean WAL failure after verified cycle retains suppression", [] {
        reset(); takeover(); beginReturn(); step(3500); complete(); step(4000); w.saveOk = false; step(6500);
        CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.returning);
        w.saveOk = true; step(9500); CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriorityVirtualSuspended.load());
    });
    run("hardware gate prevents device mutation", [] {
        reset(); w.writes = false; step(1000); step(2000); CHECK(noMutations());
    });
    run("takeover cycle failure unwinds owned WAL", [] {
        reset(); step(1000); step(1500); step(2000); complete(41); step(2500);
        CHECK(g_externalPriority.returning); CHECK(!g_externalPriority.active); CHECK(w.durable.refreshPending);
        CHECK(g_externalPriorityVirtualSuspended.load());
    });
    run("external disappears during takeover cycle returns immediately", [] {
        reset(); step(1000); step(1500); step(2000); w.devices.back().fresh = false; complete(); step(2500);
        CHECK(g_externalPriority.returning); CHECK(!g_externalPriority.active); CHECK(w.durable.refreshPending);
    });
    run("Win5 confirms an external source in the current context after builtin refresh", [] {
        for (const bool advanceDuringVerification : {false, true}) {
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            w.devices.back().slot=1;
            step(1000); step(1500); step(2000);
            CHECK(w.launches==1 && g_externalPriority.builtinHidden && !g_externalPriority.active);
            complete();
            ++g_xinputTopologyEpoch;
            if(advanceDuringVerification)w.onSnapshot=[] { ++g_xinputTopologyEpoch; };
            step(2500);
            CHECK(g_externalPriority.active==!advanceDuringVerification);
            if(advanceDuringVerification){
                CHECK(!g_externalPriority.returning && g_externalPrioritySourceMask.load()==0);
                CHECK(g_externalPriorityVirtualSuspended.load() && w.durable.refreshPending);
                CHECK(!g_externalPriorityDesktopMouseLoan.load() && w.launches==1);
                const auto reads=w.snapshots;
                step(2999);CHECK(w.snapshots==reads);
                w.onSnapshot=[] { ++g_xinputTopologyEpoch; };step(3000);
                CHECK(!g_externalPriority.active && !g_externalPriorityDesktopMouseLoan.load());
                w.onSnapshot=[] { ++g_xinputTopologyEpoch; };step(3500);
                CHECK(g_externalPriority.returning && g_externalPrioritySourceMask.load()==0);
                CHECK(g_externalPriorityVirtualSuspended.load() && w.durable.refreshPending);
                complete(); step(6500);
                CHECK(!g_externalPriorityVirtualSuspended.load());
                CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==1);
            } else {
                CHECK(g_externalPrioritySourceMask.load()==2 &&
                    g_externalPrioritySourceTopology.load()==g_xinputTopologyEpoch.load());
            }
        }
    });
    run("Win5 203352 external mouse recovers from builtin topology race without another cycle", [] {
        for(int scenario=0;scenario<8;++scenario){
            reset();w.persona="disabled";w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            step(1000);step(1500);step(2000);complete();
            const auto hidden=w.durable.hiddenPaths;
            const auto saves=w.saves;
            ++g_xinputTopologyEpoch;
            w.onSnapshot=[] {++g_xinputTopologyEpoch;};
            step(2500);
            CHECK(g_externalPriority.reason=="win5-builtin-refresh-rechecking-external");
            CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPrioritySourceMask.load());
            CHECK(g_externalPriorityVirtualSuspended.load() && !hidden.empty());
            if(scenario==1)++g_sharedPowerSuspendSerial;
            if(scenario==2)++w.power;
            if(scenario==3)w.settings["ownership"]["externalControllerPriority"]=false;
            if(scenario==4){w.devices.back().location="OTHER";++g_xinputTopologyEpoch;}
            if(scenario==5)w.persona="elite";
            if(scenario==6)w.snapshotOk=false;
            step(scenario==7?4500:3000);
            if(!scenario){
                const auto loan=g_externalPriorityDesktopMouseLoan.load();
                CHECK(g_externalPriority.active && loan && loan->root==externalRoot && !loan->externalOnly);
                CHECK(g_externalPrioritySourceMask.load()==1 && g_externalPrioritySourceTopology.load()==g_xinputTopologyEpoch.load());
                CHECK(w.launches==1 && w.saves==saves && w.durable.hiddenPaths==hidden);
                CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==1);
                step(3500);CHECK(g_externalPriorityDesktopMouseLoan.load()==loan && w.launches==1);
            }else{
                if(scenario==6){step(3500);w.snapshotOk=true;}
                CHECK(!g_externalPriority.active && !g_externalPriorityDesktopMouseLoan.load());
                CHECK(g_externalPriority.returning && g_externalPrioritySourceMask.load()==0);
            }
        }
    });
    run("Win5 exhausted topology race allows only one post-return retry", [] {
        for(bool repeat:{false,true}){
            reset();w.persona="disabled";w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            step(1000);step(1500);step(2000);
            const auto race=[](ULONGLONG start){
                complete();
                for(unsigned j=1;j<=3;++j){
                    w.onSnapshot=[] {++g_xinputTopologyEpoch;};
                    step(start+j*500);
                    CHECK(!g_externalPriorityDesktopMouseLoan.load());
                }
                CHECK(g_externalPriority.returning && !g_externalPriority.active);
                complete();step(start+4500);
                CHECK(!g_externalPriorityVirtualSuspended.load() && !externalPriorityHasDebt(w.durable));
                for(unsigned j=1;j<=6;++j)step(start+4500+j*500);
            };
            race(2000);
            CHECK(w.launches==3 && g_externalPriority.builtinHidden && g_externalPriority.topologyRetrySpent);
            if(repeat){
                race(9500);step(24000);
                CHECK(w.launches==4 && !g_externalPriorityDesktopMouseLoan.load());
                CHECK(g_externalPriority.state=="degraded");
            }else{
                complete();step(10000);
                CHECK(g_externalPriority.active && g_externalPriorityDesktopMouseLoan.load() && w.launches==3);
            }
        }
    });
    // Requirement regressions below remain ordinary failures until production satisfies them.
    run("RACE old slot must not receive new topology generation", [] {
        reset(); takeover(); w.onReverse = [] { w.devices[1].slot = 3; ++g_xinputTopologyEpoch; }; step(3000);
        const bool acceptedOldSlot = g_externalPrioritySourceMask.load() == 1 &&
            g_externalPrioritySourceTopology.load() == g_xinputTopologyEpoch.load() &&
            g_externalPrioritySourcePower.load() == w.power && w.now <= g_externalPrioritySourceDeadline.load();
        CHECK(!acceptedOldSlot);
    });
    run("RACE old sample must not receive new power generation", [] {
        reset(); takeover(); w.onReverse = [] { ++w.power; g_powerLifecycle = PowerLifecycle::Suspended; }; step(3000);
        const bool acceptedOldSample = g_externalPrioritySourceMask.load() != 0 &&
            g_externalPrioritySourcePower.load() == w.power && w.now <= g_externalPrioritySourceDeadline.load();
        CHECK(!acceptedOldSample);
    });
    run("failed Host release with no priority debt must stay suppressed", [] {
        reset(); w.stopLeavesHost = true; step(1000); step(1500); step(2000);
        CHECK(g_externalPriority.returning); CHECK(!externalPriorityHasDebt(w.durable)); step(2500);
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.returning);
    });
    run("quarantined release with no priority debt must stay suppressed", [] {
        reset(); g_inputHostReleaseQuarantined = true; step(1000); step(1500); step(2000); step(2500);
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.returning);
    });
    run("startup unreadable owned ledger must fail closed for virtual admission", [] {
        reset(); ownDebt(); w.loadOk = false; step(1000); step(2000);
        CHECK(g_externalPriority.storeInvalid); CHECK(noMutations()); CHECK(g_externalPriorityVirtualSuspended.load());
    });
    run("R53 actual shared-file recovery unfreezes OFF through existing return chain", [] {
        reset(false); w.realLedgerPath = realLedgerFixture(ep::VisibilityDebt{});
        {
            ep::detail::File blocker;
            blocker.handle = CreateFileW(w.realLedgerPath.c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
            CHECK(blocker.handle != INVALID_HANDLE_VALUE);
            step(1000); CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(noMutations());
        }
        ep::VisibilityDebt readable; std::string error;
        CHECK(ep::loadDebt(w.realLedgerPath, readable, error)); // Same unchanged file is now actually readable.
        step(2000);
        CHECK(w.loads == 2); CHECK(g_externalPriority.loaded); CHECK(!g_externalPriority.storeInvalid);
        CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.state == "off");
        CHECK(!externalControllerPrioritySnapshot()["enabled"].get<bool>());
        CHECK(noMutations()); CHECK(w.resolves == 0); CHECK(w.pnpQueries == 0);
        CHECK(w.refreshes == 1); CHECK(w.resets == 1); CHECK(w.reprobes == 1);
        step(10000); CHECK(w.loads == 2); CHECK(w.refreshes == 1);
    });
    run("R53 retries use capped backoff without resetting on policy or power edges", [] {
        reset(false); ownDebt(); const auto debt = w.durable;
        w.loadOk = false; w.loadFailure = ep::DebtLoadFailure::RetryableIo;
        std::vector<ULONGLONG> attempts;
        for (ULONGLONG time = 1000; time <= 100000; time += 500) {
            if (time == 1500 || time == 3500) { w.settings["ownership"]["externalControllerPriority"] = time == 1500; ++w.power; }
            const auto loads = w.loads; step(time); if (loads != w.loads) attempts.push_back(time);
            CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(!g_externalPriority.loaded);
            CHECK(!g_externalPriority.storeInvalid); CHECK(noMutations());
            CHECK(w.durable.hiddenPaths == debt.hiddenPaths); CHECK(w.durable.applications == debt.applications);
            CHECK(w.durable.cloakChanged == debt.cloakChanged); CHECK(w.durable.refreshPending == debt.refreshPending);
            CHECK(g_externalPriority.debt.hiddenPaths.empty()); CHECK(w.snapshots == 0); CHECK(w.resolves == 0);
        }
        CHECK(attempts == std::vector<ULONGLONG>({1000, 2000, 4000, 8000, 16000, 32000, 62000, 92000}));
    });
    run("R53 actual inherited owned record stays suspended until existing refresh receipt", [] {
        reset(false); ownDebt(); w.host = false;
        w.realLedgerPath = realLedgerFixture(w.durable);
        const std::wstring foreign = L"USB\\VID_9999&PID_0001\\FOREIGN";
        w.visibility.hidden.push_back(foreign);
        {
            ep::detail::File blocker;
            blocker.handle = CreateFileW(w.realLedgerPath.c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
            CHECK(blocker.handle != INVALID_HANDLE_VALUE);
            step(1000); CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(noMutations());
            CHECK(g_externalPriority.debt.hiddenPaths.empty()); // No ownership is inferred from a failed read.
        }
        step(2000); CHECK(w.loads == 2); CHECK(g_externalPriority.loaded);
        CHECK(g_externalPriority.returning); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(w.visibility.hidden == std::vector<std::wstring>({foreign})); CHECK(w.visibility.cloaking);
        CHECK(w.durable.hiddenPaths.empty()); CHECK(w.durable.refreshPending);
        CHECK(w.launches == 1); CHECK(w.stops == 0); CHECK(w.refreshes == 0);
        step(2500); CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(w.durable.refreshPending);
        complete(); step(3000); CHECK(g_externalPriorityVirtualSuspended.load());
        step(5000); CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriorityVirtualSuspended.load());
        CHECK(w.visibility.hidden == std::vector<std::wstring>({foreign})); CHECK(w.visibility.cloaking);
        CHECK(w.refreshes == 1); CHECK(w.resets == 1); CHECK(w.reprobes == 1); CHECK(w.stops == 0);
    });
    run("R53 readable record with unverified return never clears suspension or debt", [] {
        reset(false); ownDebt(); const auto debt = w.durable; w.snapshotOk = false;
        w.loadOk = false; w.loadFailure = ep::DebtLoadFailure::RetryableIo; step(1000);
        w.loadOk = true; step(2000); step(5000); externalControllerPriorityShutdown();
        CHECK(w.loads == 2); CHECK(g_externalPriority.loaded); CHECK(g_externalPriority.returning);
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(noMutations());
        CHECK(g_externalPriority.debt.hiddenPaths == debt.hiddenPaths); CHECK(w.durable.hiddenPaths == debt.hiddenPaths);
        CHECK(w.durable.applications == debt.applications); CHECK(w.durable.cloakChanged); CHECK(w.durable.refreshPending);
        CHECK(w.refreshes == 0); CHECK(w.resets == 0); CHECK(w.reprobes == 0);
    });
    run("R53 actual malformed file is neither reread automatically nor repaired", [] {
        reset(false); w.realLedgerPath = realLedgerFixture(std::string("{broken-record"));
        step(1000); CHECK(g_externalPriority.storeInvalid); CHECK(g_externalPriorityVirtualSuspended.load());
        for (ULONGLONG time = 2000; time <= 100000; time += 500) step(time);
        externalControllerPriorityShutdown(); CHECK(w.loads == 1); CHECK(noMutations());
        CHECK(w.refreshes == 0); CHECK(w.resolves == 0); CHECK(g_externalPriorityVirtualSuspended.load());
        ep::detail::File file;
        file.handle = CreateFileW(w.realLedgerPath.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        CHECK(file.handle != INVALID_HANDLE_VALUE); char bytes[32]{}; DWORD read = 0;
        CHECK(ReadFile(file.handle, bytes, sizeof(bytes), &read, nullptr));
        CHECK(std::string(bytes, read) == "{broken-record");
    });
    run("R53 IO recovery never accepts a subsequently invalid ownership record", [] {
        reset(false); ownDebt(); const auto debt = w.durable;
        w.loadOk = false; w.loadFailure = ep::DebtLoadFailure::RetryableIo; step(1000);
        w.loadFailure = ep::DebtLoadFailure::InvalidRecord; step(2000);
        w.loadOk = true; step(50000); externalControllerPriorityShutdown();
        CHECK(w.loads == 2); CHECK(g_externalPriority.storeInvalid); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(g_externalPriority.debt.hiddenPaths.empty()); CHECK(w.durable.hiddenPaths == debt.hiddenPaths); CHECK(noMutations());
    });
    run("R53 readable empty ledger waits for existing power input and write gates", [] {
        for (unsigned gate = 0; gate < 3; ++gate) {
            reset(false); w.loadOk = false; w.loadFailure = ep::DebtLoadFailure::RetryableIo; step(1000);
            if (gate == 0) g_powerLifecycle = PowerLifecycle::Suspended;
            if (gate == 1) g_inputReady = false;
            if (gate == 2) w.writes = false;
            w.loadOk = true; step(2000);
            CHECK(w.loads == 2); CHECK(g_externalPriority.loaded); CHECK(g_externalPriority.returning);
            CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(noMutations()); CHECK(w.refreshes == 0);
            g_powerLifecycle = PowerLifecycle::Ready; g_inputReady = true; w.writes = true;
            step(2500); CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.state == "off");
        }
    });
    run("R53 exit before successful read does not clear or claim unknown durable debt", [] {
        reset(false); ownDebt(); const auto debt = w.durable;
        w.loadOk = false; w.loadFailure = ep::DebtLoadFailure::RetryableIo; step(1000);
        externalControllerPriorityShutdown(); CHECK(w.loads == 1); CHECK(noMutations());
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.debt.hiddenPaths.empty());
        CHECK(w.durable.hiddenPaths == debt.hiddenPaths); CHECK(w.durable.applications == debt.applications);
        CHECK(w.durable.refreshPending); CHECK(w.durable.cloakChanged);
    });
    run("Win5 active priority requires the existing YMCC reader exemption", [] {
        for(const bool inherited : {false,true}) {
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            w.devices.back().slot=1;
            if(inherited)w.visibility.applications.push_back(modulePath);
            w.visibility.applications.push_back(L"C:\\foreign-reader.exe");
            takeover();
            CHECK((w.durable.applications.empty())==inherited);
            const auto reoffersBeforeReturn=std::count(w.events.begin(),w.events.end(),"mouse-reoffer");
            w.visibility.applications.erase(std::remove(w.visibility.applications.begin(),
                w.visibility.applications.end(),modulePath),w.visibility.applications.end());
            step(7500);
            CHECK(!g_externalPriority.active && g_externalPriority.returning);
            CHECK(g_externalPriority.reason=="builtin-suppression-readback-changed");
            CHECK(g_externalPriorityVirtualSuspended.load() && w.durable.refreshPending);
            step(8000); complete(); step(11000);
            CHECK(!g_externalPriorityVirtualSuspended.load());
            CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==reoffersBeforeReturn+1);
            CHECK(hidHideContainsPath(w.visibility.applications,W2U(L"C:\\foreign-reader.exe")));
        }
    });
    run("Win5 stable topology keeps live samples and reports only visible inventory changes", [] {
        reset(); w.persona="disabled"; w.host=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        auto observe=[] {
            std::vector<HidHidePhysicalIdentity> builtins;
            std::vector<ep::Candidate> externals;
            externalPriorityObserveDevices(g_externalPriority,w.now,builtins,externals);
            w.now+=500;
            return externals;
        };
        for(unsigned i=0;i<120;++i){
            w.devices.back().slot=i%4;
            w.devices.back().fresh=i%7!=0;
            const auto samples=observe();
            CHECK(samples.size()==(w.devices.back().fresh?1u:0u));
            if(!samples.empty())CHECK(samples[0].slot==i%4 && samples[0].power==w.power);
        }
        CHECK(w.logs.size()==1 && w.resolves==30 && w.snapshots==0);
        CHECK(w.logs.back().at("devices").at(0).at("role")=="builtin");
        CHECK(w.logs.back().at("devices").at(1).at("role")=="external");
        const auto changed=[&](size_t count){
            ++g_xinputTopologyEpoch;
            const auto samples=observe();
            CHECK(w.logs.size()==count);
            return samples;
        };
        w.devices.back().fresh=true;
        w.devices.back().identity.baseContainerDevicePath+="NEW";
        CHECK(changed(1).size()==1); // Route is live but not part of the topology log.
        w.devices.erase(w.devices.begin());
        CHECK(changed(2).size()==1 && w.logs.back().at("devices").size()==1);
        w.devices.front().identity.deviceInstanceId+="2"; changed(3);
        w.devices.front().identity.vendorId++; changed(4);
        w.devices.front().identity.productId++; changed(5);
        w.devices.front().location+="2"; changed(6);
        w.devices.front().identity.baseContainerDeviceInstanceId+="2"; changed(7);
        w.devices.front().portKind=0;
        CHECK(changed(8).empty() && w.logs.back().at("devices").at(0).at("role")=="builtin");
        w.resolveOk=false;
        CHECK(changed(9).empty() && w.logs.back().at("devices").empty());
        changed(9);
        w.resolveOk=true; changed(10);
        CHECK(w.snapshots==0 && w.saves==0 && w.launches==0);
    });
    run("Win5 lone external mouse route uses existing discovery and yields before builtin takeover", [] {
        reset();w.persona="disabled";w.host=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        auto builtin=w.devices.front();w.devices.erase(w.devices.begin());
        step(1000);step(1500);CHECK(!g_externalPriorityDesktopMouseLoan.load());
        step(2000);
        const auto loan=g_externalPriorityDesktopMouseLoan.load();
        CHECK(loan && loan->externalOnly && loan->root==externalRoot && !g_externalPriority.active);
        CHECK(loan->route==U2W(w.devices.front().identity.baseContainerDevicePath));
        for(unsigned i=3;i<120;++i)step(1000+500*i);
        CHECK(w.resolves==30 && w.snapshots==0 && noMutations());
        CHECK(g_externalPriorityDesktopMouseLoan.load()==loan && !g_externalPriorityVirtualSuspended.load());
        g_nativeDesktopMouseRequest.store(std::make_shared<const OfflineMouseRequest>(loan));
        w.nativeIsolationBusy=true;
        w.devices.push_back(builtin);++g_xinputTopologyEpoch;step(61000);
        CHECK(!g_externalPriorityDesktopMouseLoan.load() && noMutations());
        CHECK(g_externalPriority.reason=="native-isolation-return-pending");
        CHECK(loan->revoked.load() && std::count(w.events.begin(),w.events.end(),"mouse-input-changed")==1);
        w.nativeIsolationBusy=false;step(61500);
        CHECK(g_externalPriorityVirtualSuspended.load() && w.launches==1);
        complete();step(62000);
        const auto active=g_externalPriorityDesktopMouseLoan.load();
        CHECK(active && !active->externalOnly && g_externalPriority.active && g_externalPriority.builtinHidden);
    });
    run("Win5 single route holds only through its own refresh and renews after wake", [] {
        reset();w.persona="disabled";w.host=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        w.devices.erase(w.devices.begin());
        step(1000);step(1500);step(2000);
        mouseRefreshingLoan=g_externalPriorityDesktopMouseLoan.load();
        CHECK(mouseRefreshingLoan && mouseRefreshingLoan->externalOnly);
        w.devices.front().fresh=false;step(2500);
        CHECK(g_externalPriorityDesktopMouseLoan.load()==mouseRefreshingLoan);
        auto pad=w.devices.front();w.devices.clear();++g_xinputTopologyEpoch;step(3000);
        CHECK(g_externalPriorityDesktopMouseLoan.load()==mouseRefreshingLoan);
        mouseRefreshingLoan.reset();step(3500);
        CHECK(!g_externalPriorityDesktopMouseLoan.load());
        pad.fresh=true;w.devices.push_back(pad);++g_xinputTopologyEpoch;step(4000);
        auto next=g_externalPriorityDesktopMouseLoan.load();
        CHECK(next && next->externalOnly);
        ++g_sharedPowerSuspendSerial;w.nativeIsolationBusy=true;step(4500);
        CHECK(!g_externalPriorityDesktopMouseLoan.load());
        w.nativeIsolationBusy=false;step(5000);
        auto renewed=g_externalPriorityDesktopMouseLoan.load();
        CHECK(renewed && renewed!=next && renewed->suspend==g_sharedPowerSuspendSerial.load());
        CHECK(w.snapshots==0 && noMutations() && !g_externalPriorityVirtualSuspended.load());
    });
    run("Win5 lone external route requires unambiguous complete discovery and live input", [] {
        for(int scenario=0;scenario<8;++scenario){
            reset();w.persona="disabled";w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            w.devices.erase(w.devices.begin());
            step(1000);step(1500);step(2000);
            const auto old=g_externalPriorityDesktopMouseLoan.load();
            CHECK(old);
            if(scenario==0)w.discoveryComplete=false;
            if(scenario==1)w.devices.push_back(device(onexTopologyLeaf,builtinLocation,-1));
            if(scenario==2)w.devices.front().fresh=false;
            if(scenario==3)w.settings["ownership"]["externalControllerPriority"]=false;
            if(scenario==4)w.writes=false;
            if(scenario==5)w.settingsThrow=true;
            if(scenario==6)w.devices.clear();
            if(scenario==7)w.devices.front().identity.productId=0x0001;
            ++g_xinputTopologyEpoch;step(2500);
            if(g_externalPriorityDesktopMouseLoan.load() || g_externalPriorityVirtualSuspended.load())
                throw std::runtime_error("unexpected grant or suspension scenario="+std::to_string(scenario)+" reason="+g_externalPriority.reason);
            CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPriorityVirtualSuspended.load());
            CHECK(noMutations() && w.snapshots==0);
        }
    });
    run("Win5 loans only its audited route and preserves its builtin hide during mouse isolation", [] {
        reset(); w.persona="disabled"; w.host=false;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        takeover();
        const auto loan=g_externalPriorityDesktopMouseLoan.load();
        CHECK(loan && loan->root==externalRoot && loan->power==w.power);
        CHECK(loan->route==U2W(w.devices.back().identity.baseContainerDevicePath));
        const auto builtinPaths=w.durable.hiddenPaths;
        mouseOwnedPaths={U2W(externalRoot)};
        w.visibility.hidden.push_back(mouseOwnedPaths.front());
        step(7500);
        CHECK(g_externalPriority.active && g_externalPriorityDesktopMouseLoan.load()==loan);
        CHECK(w.durable.hiddenPaths==builtinPaths);
        mouseOwnedPaths.clear();
        step(12500);
        CHECK(g_externalPriority.returning && !g_externalPriorityDesktopMouseLoan.load());
    });
    run("Win5 wake renews only the mouse loan after the preceding return", [] {
        for (const bool valid : {true,false}) {
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto oldLoan=g_externalPriorityDesktopMouseLoan.load();
            CHECK(oldLoan);
            const auto builtinPaths=w.durable.hiddenPaths;
            const auto writes=w.saves;
            w.nativeIsolationBusy=true;
            w.visibility.hidden.push_back(U2W(externalRoot));
            g_powerLifecycle=PowerLifecycle::Suspended;
            ++w.power; ++g_sharedPowerSuspendSerial;
            step(3000);
            g_powerLifecycle=PowerLifecycle::Ready;
            step(3500);
            CHECK(g_externalPriority.active && !g_externalPriority.returning);
            CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPrioritySourceMask.load());
            CHECK(w.visibility.cloaking && w.durable.hiddenPaths==builtinPaths);
            w.nativeIsolationBusy=false;
            w.visibility.hidden.pop_back();
            if(!valid)w.visibility.applications.clear();
            step(4000);
            const auto freshLoan=g_externalPriorityDesktopMouseLoan.load();
            if(valid){
                CHECK(g_externalPriority.active && freshLoan && freshLoan!=oldLoan);
                CHECK(freshLoan->power==w.power && freshLoan->suspend==g_sharedPowerSuspendSerial.load());
                CHECK(freshLoan->route==oldLoan->route && w.saves==writes && w.launches==1);
            }else{
                CHECK(g_externalPriority.returning && !freshLoan && !g_externalPrioritySourceMask.load());
            }
        }
    });
    run("Win5 wake audit cannot publish its pre-audit external sample", [] {
        for (const bool stillConnected : {true, false}) {
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto oldLoan=g_externalPriorityDesktopMouseLoan.load();
            CHECK(oldLoan);
            ++w.power; ++g_sharedPowerSuspendSerial;
            w.onSnapshot=[&] {
                w.now+=1300; // The pre-audit read expires while the CLI runs.
                w.devices.back().fresh=stillConnected;
            };
            step(3500);
            CHECK(g_externalPriority.active && !g_externalPriority.returning);
            if(stillConnected){
                CHECK(g_externalPrioritySourceDeadline.load()>w.now);
                CHECK(g_externalPriorityDesktopMouseLoan.load()!=oldLoan);
                CHECK(g_externalPriorityDesktopMouseLoan.load());
            }else{
                CHECK(!g_externalPrioritySourceMask.load());
                CHECK(!g_externalPriorityDesktopMouseLoan.load());
                CHECK(g_externalPriority.pausedLoan==oldLoan);
            }
        }
    });
    run("Win5 unavailable priority audit pauses the loan until one ordinary audit succeeds", [] {
        for(const bool duringWake : {false,true}){
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto prior=g_externalPriorityDesktopMouseLoan.load();
            const auto builtinPaths=w.durable.hiddenPaths;
            const auto saves=w.saves, snapshots=w.snapshots;
            CHECK(prior);
            if(duringWake){++w.power; ++g_sharedPowerSuspendSerial;}
            w.snapshotOk=false;
            w.onSnapshot=[] { w.now+=5100; }; // A failed dev-list can outlast the audit interval.
            step(7500);
            CHECK(g_externalPriority.active && !g_externalPriority.returning);
            CHECK(g_externalPriority.state=="holding" && g_externalPriorityVirtualSuspended.load());
            CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPrioritySourceMask.load());
            CHECK(!g_externalPrioritySourceDeadline.load());
            w.snapshotOk=true;
            w.devices.back().slot=2;
            ++g_xinputTopologyEpoch;
            for(ULONGLONG now=13100;now<17600;now+=500){
                step(now);
                CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPrioritySourceMask.load());
                CHECK(g_externalPriority.state=="holding" && w.snapshots==snapshots+1);
            }
            w.nativeIsolationBusy=true; step(17600);
            CHECK(w.snapshots==snapshots+1 && !g_externalPrioritySourceMask.load());
            w.nativeIsolationBusy=false; step(18100);
            const auto next=g_externalPriorityDesktopMouseLoan.load();
            CHECK(next && next!=prior && next->route==prior->route && next->power==w.power);
            CHECK(g_externalPrioritySourceMask.load()==4 && g_externalPrioritySourceDeadline.load()>w.now);
            CHECK(g_externalPriority.state=="active" && w.snapshots==snapshots+2);
            CHECK(w.saves==saves && w.launches==1 && w.durable.hiddenPaths==builtinPaths);
        }
    });
    run("Win5 deferred priority audit never renews on repeated failure or mismatched proof", [] {
        for(int failure=0;failure<5;++failure){
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto snapshots=w.snapshots;
            w.snapshotOk=false; step(7500);
            CHECK(g_externalPriority.active && !g_externalPriority.returning);
            w.snapshotOk=failure!=0;
            if(failure==1)w.visibility.applications.clear();
            if(failure==2)w.visibility.hidden.clear();
            if(failure==3)w.visibility.hidden.push_back(U2W(externalRoot));
            if(failure==4){w.devices.back().identity.baseContainerDevicePath+="OTHER"; ++g_xinputTopologyEpoch;}
            step(12500);
            CHECK(w.snapshots==snapshots+2 && g_externalPriority.returning && !g_externalPriority.active);
            CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPrioritySourceMask.load());
            CHECK(g_externalPriorityVirtualSuspended.load() && w.durable.refreshPending);
        }
    });
    run("Win5 consecutive wake cannot bypass a deferred audit or revive a disabled loan", [] {
        for(const bool disable : {true,false}){
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto prior=g_externalPriorityDesktopMouseLoan.load();
            const auto snapshots=w.snapshots;
            w.snapshotOk=false; step(7500); w.snapshotOk=true;
            for(const ULONGLONG start : {8000ULL,9500ULL}){
                g_powerLifecycle=PowerLifecycle::Suspended;
                ++w.power; ++g_sharedPowerSuspendSerial; step(start);
                g_powerLifecycle=PowerLifecycle::Ready; step(start+500);
                CHECK(g_externalPriority.active && w.snapshots==snapshots+1);
                CHECK(!g_externalPriorityDesktopMouseLoan.load() && !g_externalPrioritySourceMask.load());
            }
            if(disable){
                const int returnReads=2+(w.durable.cloakChanged?1:0); // before, after, optional cloak-off
                beginReturn();
                CHECK(!g_externalPriority.pausedLoan && !g_externalPriorityDesktopMouseLoan.load());
                CHECK(w.snapshots==snapshots+1+returnReads && !g_externalPrioritySourceMask.load());
                CHECK(g_externalPriority.cycleRestoring && w.launches==2 && w.durable.hiddenPaths.empty());
            }else{
                step(12500);
                const auto next=g_externalPriorityDesktopMouseLoan.load();
                CHECK(next && next!=prior && next->power==w.power && next->suspend==2);
                CHECK(w.snapshots==snapshots+2 && g_externalPrioritySourceMask.load());
            }
        }
    });
    run("Win5 post-refresh grace retains the grant until verified return or disconnect", [] {
        for(const unsigned gap : {496u,1500u,2000u}){
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto loan=g_externalPriorityDesktopMouseLoan.load();
            CHECK(loan && !loan->externalOnly);
            g_nativeDesktopMouseRequest.store(std::make_shared<const OfflineMouseRequest>(loan));
            const auto hidden=w.durable.hiddenPaths;
            const auto saved=w.saves, launches=w.launches;
            const auto snapshots=w.snapshots;
            const auto offers=std::count(w.events.begin(),w.events.end(),"mouse-reoffer");
            mouseRefreshingLoan=loan;
            w.devices.back().fresh=false;
            step(3000);
            CHECK(g_externalPriority.reason=="desktop-mouse-loan-refresh");
            mouseRefreshingLoan.reset();
            step(3500);
            CHECK(g_externalPriority.reason=="external-source-grace");
            CHECK(g_externalPriorityDesktopMouseLoan.load()==loan && !loan->revoked.load());
            w.devices.back().fresh=gap<2000;
            step(3500+gap);
            if(gap==496){
                CHECK(g_externalPriority.reason=="external-source-grace");
                CHECK(g_externalPriority.nextTick==4000);
                step(4000);
            }
            if(gap==2000){
                CHECK(loan->revoked.load() && !g_externalPriorityDesktopMouseLoan.load());
                CHECK(g_externalPriority.returning);
                CHECK(std::count(w.events.begin(),w.events.end(),"mouse-input-changed")==1);
            }else{
                CHECK(g_externalPriority.active && g_externalPriority.state=="active");
                CHECK(g_externalPriorityDesktopMouseLoan.load()==loan && !loan->revoked.load());
                CHECK(g_externalPriority.builtinHidden && w.durable.hiddenPaths==hidden);
                CHECK(w.saves==saved && w.launches==launches && w.snapshots==snapshots);
                CHECK(std::count(w.events.begin(),w.events.end(),"mouse-reoffer")==offers);
            }
        }
    });
    run("Win5 keeps builtin suppression while its loan refreshes the exact external route", [] {
        for (const bool returns : {true, false}) {
            reset(); w.persona="disabled"; w.host=false;
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            takeover();
            const auto loan=g_externalPriorityDesktopMouseLoan.load();
            CHECK(loan);
            mouseRefreshingLoan=loan;
            w.devices.back().fresh=false;
            const auto saved=w.saves;
            const auto launches=w.launches;
            const auto originalDeadline=g_externalPrioritySourceDeadline.load();
            for (ULONGLONG now=3000; now<=6000; now+=500)step(now);
            CHECK(g_externalPriority.active && g_externalPriorityDesktopMouseLoan.load()==loan);
            CHECK(g_externalPrioritySourceDeadline.load()==originalDeadline);
            CHECK(w.saves==saved && w.launches==launches);
            mouseRefreshingLoan.reset();
            w.devices.back().fresh=returns;
            step(6500);
            CHECK(g_externalPriority.active);
            if (returns) {
                CHECK(g_externalPrioritySourceDeadline.load()>originalDeadline);
                CHECK(g_externalPriorityDesktopMouseLoan.load()==loan);
            } else {
                step(8000); CHECK(!g_externalPriority.returning);
                step(8500); CHECK(g_externalPriority.returning);
                CHECK(!g_externalPriorityDesktopMouseLoan.load());
            }
        }
    });
    run("active audit detects selected external being hidden by foreign owner", [] {
        reset(); takeover(); w.visibility.hidden.push_back(U2W(externalRoot)); step(7500);
        CHECK(g_externalPriority.returning); CHECK(!g_externalPriority.active);
    });
    run("external priority keeps its visibility until the desktop mouse return settles", [] {
        for (const bool shutdown : {false, true}) {
            reset(); takeover();
            CHECK(hidHideContainsPath(w.durable.applications, W2U(modulePath)));
            const auto hidden = w.visibility.hidden;
            const auto readers = w.visibility.applications;
            const auto snapshots = w.snapshots;
            w.nativeIsolationBusy = true;
            if (shutdown) externalControllerPriorityShutdown();
            else { beginReturn(); step(3500); }
            CHECK(g_externalPriority.returning && g_externalPriorityVirtualSuspended.load());
            CHECK(w.visibility.hidden == hidden && w.visibility.applications == readers);
            CHECK(w.snapshots == snapshots && w.durable.refreshPending);
            w.nativeIsolationBusy = false;
            if (shutdown) externalControllerPriorityShutdown();
            else step(6500);
            CHECK(w.visibility.hidden.empty() && w.visibility.applications.empty());
            CHECK(g_externalPriority.cycleRestoring);
        }
    });
    run("shutdown consumes successful return receipt before cleaning WAL", [] {
        reset(); takeover(); beginReturn(); step(3500); complete(); const auto launches = w.launches;
        externalControllerPriorityShutdown(); CHECK(w.launches == launches); CHECK(!externalPriorityHasDebt(w.durable));
    });
    // R2 requirements exercise the included runtime through bounded fake IO.
    // Keep failures visible until the production owner fixes the actual header.
    run("R2 default OFF clean startup performs zero PnP hide Host or input mutation", [] {
        for (unsigned scenario = 0; scenario < 2; ++scenario) {
            reset(false); if (scenario == 0) w.settings = json::object();
            w.visibility.hidden = {L"USB\\VID_9999&PID_0001\\FOREIGN"};
            w.visibility.applications = {L"C:\\foreign\\owner.exe"}; w.visibility.cloaking = true;
            const auto hidden = w.visibility.hidden, apps = w.visibility.applications;
            for (ULONGLONG time = 1000; time <= 12000; time += 500) {
                if (time == 4000) { ++w.power; ++g_xinputTopologyEpoch; }
                step(time);
            }
            externalControllerPriorityShutdown();
            CHECK(w.loads == 1); CHECK(w.resolves == 0); CHECK(w.pnpQueries == 0); CHECK(w.snapshots == 0);
            CHECK(noMutations()); CHECK(w.refreshes == 0); CHECK(w.resets == 0); CHECK(w.reprobes == 0);
            CHECK(w.events.empty()); CHECK(w.host); CHECK(w.visibility.hidden == hidden);
            CHECK(w.visibility.applications == apps); CHECK(w.visibility.cloaking);
            CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPrioritySourceMask.load() == 0);
            CHECK(!externalControllerPrioritySnapshot()["enabled"].get<bool>());
        }
    });
    run("R2 default OFF snapshot stays truthful during ledger IO", [] {
        reset(false); bool observed = false, enabled = true;
        w.onLoad = [&] { observed = true; enabled = snapshotOnReaderThread()["enabled"].get<bool>(); };
        step(1000); CHECK(observed); CHECK(!enabled); CHECK(noMutations());
    });
    run("R2 unreadable ledger OFF snapshot never claims priority enabled", [] {
        reset(false); ownDebt(); w.loadOk = false; step(1000);
        const auto snapshot = externalControllerPrioritySnapshot();
        CHECK(!snapshot["enabled"].get<bool>()); CHECK(snapshot["state"] == "degraded");
        CHECK(snapshot["virtualSuspended"].get<bool>()); CHECK(noMutations());
    });
    run("R2 disabled policy returns builtin configuration while takeover child exceeds 8sec", [] {
        reset(); step(1000); step(1500); step(2000);
        const auto child = g_externalPriority.cycleProcess;
        CHECK(child != nullptr); CHECK(!w.visibility.hidden.empty());
        w.settings["ownership"]["externalControllerPriority"] = false;
        step(10500); step(11000);
        CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
        CHECK(w.durable.hiddenPaths.empty()); CHECK(w.durable.applications.empty()); CHECK(!w.durable.cloakChanged);
        CHECK(w.durable.refreshPending); CHECK(g_externalPriority.cycleProcess == child);
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(w.launches == 1); CHECK(w.stops == 1);
        CHECK(g_externalPrioritySourceMask.load() == 0);
        complete(); step(14000); step(14500);
        CHECK(g_externalPriority.cycleProcess != nullptr); CHECK(g_externalPriority.cycleProcess != child);
        CHECK(g_externalPriority.cycleRestoring); CHECK(w.launches == 2); CHECK(w.durable.refreshPending);
        complete(); step(15000); step(18000);
        CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriorityVirtualSuspended.load());
        CHECK(g_externalPriority.state == "off"); CHECK(w.stops == 1);
    });
    run("R2 shutdown returns owned configuration while takeover child remains pending", [] {
        reset(); step(1000); step(1500); step(2000); w.now = 10500;
        const auto child = g_externalPriority.cycleProcess; externalControllerPriorityShutdown();
        CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
        CHECK(w.durable.refreshPending); CHECK(g_externalPriority.cycleProcess == child); CHECK(w.launches == 1);
    });
    run("R2 settings read exception cannot escape idle maintenance", [] {
        reset(false); w.settingsThrow = true; bool escaped = false;
        try { step(1000); } catch (const std::exception&) { escaped = true; }
        CHECK(!escaped); CHECK(noMutations()); CHECK(w.pnpQueries == 0);
        CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(!externalPriorityHasDebt(w.durable));
        CHECK(g_externalPrioritySourceMask.load() == 0); CHECK(w.settingsReads == 1);
        step(1500); step(2000); step(3500); CHECK(w.settingsReads == 1); CHECK(w.loads == 0);
        w.settingsThrow = false; step(5000); CHECK(!g_externalPriority.enabled); CHECK(noMutations()); CHECK(w.loads == 1);
    });
    run("R2 settings read exception cannot strand active return duty", [] {
        reset(); takeover(); w.settingsThrow = true; bool escaped = false;
        try { step(3000); } catch (const std::exception&) { escaped = true; }
        CHECK(!escaped); CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(w.stops == 1); w.settingsThrow = false; w.now = 6000; beginReturn();
        step(w.now + 500); CHECK(w.visibility.hidden.empty()); CHECK(w.durable.refreshPending);
    });
    run("R2 unavailable CLI before WAL preserves selected plane and Host", [] {
        reset(); w.snapshotOk = false; const auto settings = w.settings;
        for (ULONGLONG time = 1000; time <= 11000; time += 500) step(time);
        CHECK(w.snapshots > 0); CHECK(noMutations()); CHECK(w.host); CHECK(w.visibility.hidden.empty());
        CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
        CHECK(w.refreshes == 0); CHECK(w.resets == 0); CHECK(!g_externalPriorityVirtualSuspended.load());
        CHECK(g_externalPrioritySourceMask.load() == 0); CHECK(!externalPriorityHasDebt(w.durable));
        CHECK(w.settings == settings); CHECK(g_externalPriority.admittedExternal.root.empty());
    });
    run("R2 persistent mode1902 to1901 debt survives two launches and exact port return", [] {
        reset(); w.onStop = [] { w.devices.front() = device(mode1Root, builtinLocation, 0); }; takeover();
        CHECK(w.durable.builtinRoot == mode1Root); CHECK(w.durable.locationPath == builtinLocation);
        const auto debt = w.durable; const auto visibility = w.visibility;
        reset(false); w.host = false; w.devices.front() = device(mode1Root, builtinLocation, 0);
        w.durable = debt; w.visibility = visibility; step(1000);
        CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
        CHECK(w.durable.refreshPending); CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(w.launches == 1);
        CHECK(w.events[eventIndex("cycle:")].find(mode1Root) != std::string::npos);
        CHECK(w.events[eventIndex("cycle:")].find(builtinLocation) != std::string::npos);
        complete(); externalControllerPriorityShutdown(); CHECK(!externalPriorityHasDebt(w.durable));
        const auto clean = w.durable;
        reset(false); w.durable = clean; step(1000); step(10000); externalControllerPriorityShutdown();
        CHECK(noMutations()); CHECK(w.pnpQueries == 0); CHECK(w.snapshots == 0); CHECK(w.host);
        CHECK(!g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPriority.state == "off");
    });
    run("R2 source publication blocks on consumer mutex and rechecks context inside lock", [] {
        for (unsigned scenario = 0; scenario < 6; ++scenario) {
            reset();
            const ep::Candidate candidate{externalRoot, externalLocation, 3, true, true, true,
                g_xinputTopologyEpoch.load(), w.power};
            g_externalPrioritySourceMask = 1; g_externalPrioritySourceDeadline = 2222;
            g_externalPrioritySourceTopology = candidate.topology; g_externalPrioritySourcePower = candidate.power;
            std::unique_lock<std::mutex> consumer(g_gamepadReadMx);
            std::promise<void> entered; auto start = entered.get_future();
            std::promise<bool> published; auto result = published.get_future();
            // Only the helper runs on the second thread. World is immutable until join.
            std::thread worker([&] {
                entered.set_value();
                try { published.set_value(externalPriorityPublishSource(candidate, 4000, 0)); }
                catch (...) { published.set_exception(std::current_exception()); }
            });
            start.wait();
            const bool blocked = result.wait_for(std::chrono::milliseconds(150)) == std::future_status::timeout;
            const bool unchanged = g_externalPrioritySourceMask.load() == 1 &&
                g_externalPrioritySourceDeadline.load() == 2222 &&
                g_externalPrioritySourceTopology.load() == candidate.topology &&
                g_externalPrioritySourcePower.load() == candidate.power;
            if (scenario == 1) ++g_xinputTopologyEpoch;
            if (scenario == 2) g_offlinePowerOverride = candidate.power + 1;
            if (scenario == 3) g_powerLifecycle = PowerLifecycle::Suspended;
            if (scenario == 4) ++g_sharedPowerSuspendSerial;
            if (scenario == 5) g_inputReady = false;
            consumer.unlock(); worker.join(); const bool accepted = result.get();
            CHECK(blocked); CHECK(unchanged); CHECK(accepted == (scenario == 0));
            if (scenario == 0) {
                CHECK(g_externalPrioritySourceMask.load() == 8); CHECK(g_externalPrioritySourceDeadline.load() == 5200);
                CHECK(g_externalPrioritySourceTopology.load() == candidate.topology);
                CHECK(g_externalPrioritySourcePower.load() == candidate.power);
            } else {
                CHECK(g_externalPrioritySourceMask.load() == 1); CHECK(g_externalPrioritySourceDeadline.load() == 2222);
                CHECK(g_externalPrioritySourceTopology.load() == candidate.topology);
                CHECK(g_externalPrioritySourcePower.load() == candidate.power);
            }
        }
    });
    run("R2 active maintenance uses consumer mutex for source publication", [] {
        reset(); takeover(); const auto beforeMask = g_externalPrioritySourceMask.load();
        const auto beforeDeadline = g_externalPrioritySourceDeadline.load();
        std::unique_lock<std::mutex> consumer(g_gamepadReadMx);
        std::promise<void> sampled; auto sample = sampled.get_future();
        std::promise<void> finished; auto result = finished.get_future();
        w.onReverse = [&] { sampled.set_value(); };
        // Main thread touches only atomics and synchronization until worker joins.
        std::thread worker([&] {
            try { step(3000); finished.set_value(); }
            catch (...) { finished.set_exception(std::current_exception()); }
        });
        const bool reached = sample.wait_for(std::chrono::seconds(2)) == std::future_status::ready;
        const bool blocked = result.wait_for(std::chrono::milliseconds(150)) == std::future_status::timeout;
        const bool unchanged = g_externalPrioritySourceMask.load() == beforeMask &&
            g_externalPrioritySourceDeadline.load() == beforeDeadline;
        ++g_xinputTopologyEpoch; consumer.unlock(); worker.join(); result.get();
        CHECK(reached); CHECK(blocked); CHECK(unchanged);
        CHECK(g_externalPrioritySourceDeadline.load() == beforeDeadline);
        CHECK(g_externalPrioritySourceTopology.load() != g_xinputTopologyEpoch.load());
        CHECK(w.stops == 1); CHECK(w.launches == 1);
    });
    run("R2 stable active replacement candidate vanishes before selection no phantom source", [] {
        reset(); takeover(); constexpr const char* replacement = "USB\\VID_046D&PID_C21D\\REPLACEMENT";
        w.devices.push_back(device(replacement, "PCIROOT(0)#USBROOT(0)#USB(5)", 1, 1));
        w.devices[1].fresh = false; ++g_xinputTopologyEpoch;
        for (ULONGLONG time = 3000; time <= 5500; time += 500) step(time);
        CHECK(g_externalPriority.externalRoot == externalRoot);
        bool vanished = false;
        w.onReverse = [&] { vanished = true; w.devices.pop_back(); };
        step(6000); CHECK(vanished); CHECK(byRoot(replacement) == nullptr);
        CHECK(g_externalPriority.externalRoot != replacement);
        CHECK(g_externalPrioritySourceMask.load() != 2 || g_externalPrioritySourceDeadline.load() < w.now);
        CHECK(w.stops == 1); CHECK(w.launches == 1);
    });
    run("R2 settings fault after WAL cannot strand owned configuration", [] {
        reset(); w.onSave = [] { w.settingsThrow = true; }; bool escaped = false;
        step(1000); step(1500);
        try { step(2000); } catch (const std::exception&) { escaped = true; }
        CHECK(!escaped); CHECK(w.durable.refreshPending); CHECK(!w.durable.hiddenPaths.empty());
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(w.stops == 1); CHECK(w.launches == 0);
        w.settingsThrow = false; w.settings["ownership"]["externalControllerPriority"] = false;
        step(6000); step(6500);
        CHECK(w.durable.hiddenPaths.empty()); CHECK(w.durable.applications.empty());
        CHECK(w.durable.refreshPending); CHECK(w.launches == 1); CHECK(g_externalPriority.cycleRestoring);
    });
    run("R2 incomplete current board authority cannot mutate hide or Host", [] {
        for (unsigned scenario = 0; scenario < 4; ++scenario) {
            reset();
            if (scenario == 0) g_machineIdentity.resolved = false;
            if (scenario == 1) g_machineIdentity.inputHidKey.clear();
            if (scenario == 2) g_machineIdentity.deviceClass.clear();
            if (scenario == 3) { w.board = false; w.devices.front().portKind = -1; }
            for (ULONGLONG time = 1000; time <= 11000; time += 500) step(time);
            CHECK(noMutations()); CHECK(w.host); CHECK(!g_externalPriorityVirtualSuspended.load());
            CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
            if (scenario < 3) CHECK(g_externalPrioritySourceMask.load() == 0);
        }
    });
    run("R2 settings fault during same port arrival starts bounded owned return", [] {
        reset(); w.onStop = [] { w.devices.erase(w.devices.begin()); };
        step(1000); step(1500); step(2000);
        CHECK(g_externalPriority.takingOver); CHECK(g_externalPriorityVirtualSuspended.load());
        CHECK(!externalPriorityHasDebt(w.durable)); CHECK(w.stops == 1); CHECK(w.launches == 0);
        w.settingsThrow = true; bool escaped = false;
        try { step(2500); } catch (const std::exception&) { escaped = true; }
        CHECK(!escaped); CHECK(g_externalPriority.returning); CHECK(!g_externalPriority.takingOver);
        CHECK(g_externalPriorityVirtualSuspended.load()); CHECK(g_externalPrioritySourceMask.load() == 0);
        w.settingsThrow = false; step(6000);
        CHECK(!g_externalPriority.returning); CHECK(!g_externalPriorityVirtualSuspended.load());
        CHECK(!externalPriorityHasDebt(w.durable)); CHECK(w.stops == 1); CHECK(w.launches == 0);
    });
    run("R2 enabled takeover timeout late child success cannot reactivate or overlap cycles", [] {
        reset(); step(1000); step(1500); step(2000);
        const auto child = g_externalPriority.cycleProcess; CHECK(child != nullptr);
        step(10000); CHECK(g_externalPriority.enabled); CHECK(g_externalPriorityPolicyEnabled.load());
        CHECK(g_externalPriority.returning); CHECK(!g_externalPriority.active);
        CHECK(w.visibility.hidden.empty()); CHECK(w.visibility.applications.empty()); CHECK(!w.visibility.cloaking);
        CHECK(w.durable.hiddenPaths.empty()); CHECK(w.durable.refreshPending);
        CHECK(g_externalPriority.cycleProcess == child); CHECK(w.launches == 1);
        CHECK(g_externalPrioritySourceMask.load() == 0); CHECK(g_externalPriorityVirtualSuspended.load());
        step(10500); step(11000); step(12500); step(13000);
        CHECK(g_externalPriority.cycleProcess == child); CHECK(w.launches == 1); CHECK(w.stops == 1);
        complete(); step(13500);
        CHECK(!g_externalPriority.active); CHECK(g_externalPriority.returning);
        CHECK(!g_externalPriority.cycleReturnVerified); CHECK(w.launches == 1);
        CHECK(g_externalPrioritySourceMask.load() == 0); CHECK(w.durable.refreshPending);
        step(16000); CHECK(g_externalPriority.cycleProcess != nullptr);
        CHECK(g_externalPriority.cycleProcess != child); CHECK(g_externalPriority.cycleRestoring);
        CHECK(w.launches == 2); CHECK(!g_externalPriority.active); CHECK(w.durable.refreshPending);
        complete(); step(16500); step(19000);
        CHECK(!externalPriorityHasDebt(w.durable)); CHECK(!g_externalPriorityVirtualSuspended.load());
        CHECK(g_externalPriority.enabled); CHECK(g_externalPriorityPolicyEnabled.load()); CHECK(!g_externalPriority.active);
        step(19500); step(20000); step(20500);
        CHECK(w.stops == 1); CHECK(w.launches == 2); CHECK(!g_externalPriority.active);
    });
    run("R2 policy atomic defaults OFF for absent malformed or unreadable settings", [] {
        for (unsigned scenario = 0; scenario < 4; ++scenario) {
            reset(false);
            if (scenario == 0) w.settings = json::object();
            if (scenario == 1) w.settings = {{"ownership", {{"externalControllerPriority", "true"}}}};
            if (scenario == 2) w.settingsThrow = true;
            if (scenario == 3) w.loadOk = false;
            step(1000); CHECK(!g_externalPriorityPolicyEnabled.load()); CHECK(!g_externalPriority.enabled);
            bool enabled = true;
            { std::lock_guard<std::mutex> owner(g_externalPriorityMx);
              enabled = snapshotOnReaderThread()["enabled"].get<bool>(); }
            CHECK(!enabled); CHECK(noMutations()); CHECK(w.pnpQueries == 0);
            if (scenario != 3) CHECK(!g_externalPriorityVirtualSuspended.load());
            step(1500); step(3500); CHECK(!g_externalPriorityPolicyEnabled.load()); CHECK(noMutations());
        }
    });
    run("R2 policy atomic retains last confirmed preference through settings exception", [] {
        for (const bool enabled : {false, true}) {
            reset(enabled); step(1000); CHECK(g_externalPriorityPolicyEnabled.load() == enabled);
            CHECK(g_externalPriority.enabled == enabled);
            w.settings["ownership"]["externalControllerPriority"] = !enabled; w.settingsThrow = true;
            step(1500); CHECK(g_externalPriorityPolicyEnabled.load() == enabled); CHECK(g_externalPriority.enabled == enabled);
            bool reported = !enabled;
            { std::lock_guard<std::mutex> owner(g_externalPriorityMx);
              reported = snapshotOnReaderThread()["enabled"].get<bool>(); }
            CHECK(reported == enabled); CHECK(noMutations()); CHECK(!g_externalPriorityVirtualSuspended.load());
            w.settingsThrow = false; step(5000);
            CHECK(g_externalPriorityPolicyEnabled.load() == !enabled); CHECK(g_externalPriority.enabled == !enabled);
            { std::lock_guard<std::mutex> owner(g_externalPriorityMx);
              reported = snapshotOnReaderThread()["enabled"].get<bool>(); }
            CHECK(reported == !enabled); CHECK(noMutations()); CHECK(!g_externalPriorityVirtualSuspended.load());
        }
    });
    run("OneX topology parameter consumes zero access on physical leaf while legacy writes stay denied", [] {
        reset(); w.devices = {device(onexTopologyLeaf, builtinLocation, 0, 0)};
        w.devices.front().deniedAccessMask = GENERIC_WRITE; w.devices.front().address = 7;
        CHECK(externalPriorityUsbPortKind(onexTopologyLeaf) == -1);
        CHECK(w.hubOpens.size() == 1); CHECK(w.hubOpens.back().desiredAccess == GENERIC_WRITE);
        CHECK(w.hubOpens.back().error == ERROR_ACCESS_DENIED); CHECK(w.hubQueries.empty());
        json denied;
        CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &denied, GENERIC_WRITE) == -1);
        CHECK(denied["reason"] == "hop-unproven"); CHECK(denied["portKind"] == -1);
        CHECK(denied["desiredAccess"] == GENERIC_WRITE); CHECK(denied["hops"].size() == 1);
        CHECK(denied["hops"][0]["reason"] == "hub-open-failed");
        CHECK(denied["hops"][0]["openError"] == ERROR_ACCESS_DENIED);
        json hop;
        CHECK(externalPriorityUsbHopKind(onexTopologyLeaf, &hop) == -1);
        CHECK(hop["desiredAccess"] == GENERIC_WRITE); CHECK(hop["openError"] == ERROR_ACCESS_DENIED);
        json evidence; SetLastError(ERROR_ACCESS_DENIED);
        CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &evidence, 0) == 0);
        CHECK(evidence["portKind"] == 0); CHECK(evidence["desiredAccess"] == 0);
        CHECK(evidence["reason"] == "internal-through-root-hub"); CHECK(evidence["hops"].size() == 1);
        const auto& leaf = evidence["hops"][0];
        CHECK(leaf["node"] == onexTopologyLeaf); CHECK(leaf["parent"] == w.devices.front().parentRoot);
        CHECK(leaf["port"] == 7); CHECK(leaf["desiredAccess"] == 0); CHECK(leaf["portKind"] == 0);
        CHECK(leaf["addressType"] == REG_DWORD); CHECK(leaf["addressBytes"] == sizeof(ULONG));
        CHECK(leaf["reason"] == "non-user-connectable"); CHECK(leaf["queryError"] == ERROR_SUCCESS);
        CHECK(w.hubOpens.size() == 4); CHECK(w.hubOpens.back().root == onexTopologyLeaf);
        CHECK(w.hubOpens.back().desiredAccess == 0); CHECK(w.hubOpens.back().error == ERROR_SUCCESS);
        CHECK(w.hubQueries.size() == 1); CHECK(w.hubQueries.front().port == 7);
        CHECK(w.hubQueries.front().desiredAccess == 0); CHECK(w.hubCloses == 1); CHECK(!w.hubOpen);
        CHECK(noMutations()); CHECK(w.visibility.hidden.empty()); CHECK(!g_externalPriorityVirtualSuspended.load());
    });
    run("OneX topology parameter retains unknown connector query and exact error on physical leaf", [] {
        reset(); w.devices = {device(onexTopologyLeaf, builtinLocation, -1, 0)};
        w.devices.front().deniedAccessMask = GENERIC_WRITE; w.devices.front().queryError = ERROR_NOT_SUPPORTED;
        CHECK(externalPriorityUsbPortKind(onexTopologyLeaf) == -1); CHECK(w.hubQueries.empty());
        json evidence; SetLastError(ERROR_ACCESS_DENIED);
        CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &evidence, 0) == -1);
        CHECK(evidence["portKind"] == -1); CHECK(evidence["reason"] == "hop-unproven");
        CHECK(evidence["desiredAccess"] == 0); CHECK(evidence["hops"].size() == 1);
        const auto& hop = evidence["hops"][0];
        CHECK(hop["node"] == onexTopologyLeaf); CHECK(hop["portKind"] == -1); CHECK(hop["desiredAccess"] == 0);
        CHECK(hop["reason"] == "connector-query-failed"); CHECK(hop["queryError"] == ERROR_NOT_SUPPORTED);
        CHECK(w.hubOpens.size() == 2); CHECK(w.hubOpens.back().desiredAccess == 0);
        CHECK(w.hubQueries.size() == 1); CHECK(w.hubCloses == 1); CHECK(!w.hubOpen); CHECK(noMutations());
    });
    run("OneX topology parameter consumes external leaf and same VID external upstream without internal grant", [] {
        for (const bool upstream : {false, true}) {
            reset(); w.devices = {device(onexTopologyLeaf, builtinLocation, upstream ? 0 : 1, 0)};
            if (upstream) {
                const std::string root = "USB\\VID_045E&PID_028E\\REMOVABLE-UPSTREAM";
                w.devices.front().parentRoot = root; w.devices.push_back(device(root, "DOCK-PORT", 1));
            }
            CHECK(externalPriorityUsbPortKind(onexTopologyLeaf) == 1);
            w.hubOpens.clear(); w.hubQueries.clear(); w.hubCloses = 0;
            for (auto& d : w.devices) d.deniedAccessMask = GENERIC_WRITE;
            json evidence;
            CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &evidence, 0) == 1);
            CHECK(evidence["portKind"] == 1); CHECK(evidence["reason"] == "user-connectable-hop");
            CHECK(evidence["hops"].size() == (upstream ? 2u : 1u));
            CHECK(evidence["hops"].back()["node"] == w.devices.back().identity.baseContainerDeviceInstanceId);
            CHECK(evidence["hops"].back()["portKind"] == 1);
            for (const auto& open : w.hubOpens) { CHECK(open.desiredAccess == 0); CHECK(open.error == ERROR_SUCCESS); }
            CHECK(w.hubQueries.size() == evidence["hops"].size()); CHECK(!w.hubOpen); CHECK(noMutations());
        }
    });
    run("OneX topology parameter rejects wrong property type size zero port and unknown address in both access paths", [] {
        for (unsigned scenario = 0; scenario < 5; ++scenario) {
            reset(); w.devices = {device(onexTopologyLeaf, builtinLocation, 0, 0)};
            auto& d = w.devices.front();
            if (scenario == 0) d.addressType = REG_SZ;
            if (scenario == 1) d.addressType = REG_BINARY;
            if (scenario == 2) d.addressBytes = sizeof(ULONG) - 1;
            if (scenario == 3) d.address = 0;
            if (scenario == 4) d.addressResult = CR_FAILURE;
            CHECK(externalPriorityUsbPortKind(onexTopologyLeaf) == -1);
            json evidence;
            CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &evidence, 0) == -1);
            CHECK(evidence["portKind"] == -1); CHECK(evidence["reason"] == "hop-unproven");
            CHECK(evidence["hops"].size() == 1); const auto& hop = evidence["hops"][0];
            CHECK(hop["reason"] == "port-address-unproven"); CHECK(hop["portKind"] == -1);
            CHECK(hop["addressType"] == d.addressType); CHECK(hop["addressBytes"] == d.addressBytes);
            CHECK(hop["addressConfigRet"] == d.addressResult); CHECK(hop["desiredAccess"] == 0);
            CHECK(w.hubOpens.empty()); CHECK(w.hubQueries.empty()); CHECK(!w.hubOpen); CHECK(noMutations());
        }
    });
    run("OneX topology parameter keeps ancestor evidence bounded at sixteen unproven hops", [] {
        reset(); w.devices.clear();
        for (unsigned index = 0; index < 17; ++index) {
            auto d = device("USB\\VID_045E&PID_028E\\HOP" + std::to_string(index), builtinLocation, 0);
            d.parentRoot = "USB\\VID_045E&PID_028E\\HOP" + std::to_string(index + 1);
            w.devices.push_back(d);
        }
        json evidence;
        CHECK(externalPriorityUsbPortKindWithEvidence(w.devices.front().identity.baseContainerDeviceInstanceId, &evidence, 0) == -1);
        CHECK(evidence["portKind"] == -1); CHECK(evidence["reason"] == "ancestor-depth-exhausted");
        CHECK(evidence["desiredAccess"] == 0); CHECK(evidence["hops"].size() == 16);
        CHECK(w.hubOpens.size() == 16); CHECK(w.hubQueries.size() == 16); CHECK(w.hubCloses == 16); CHECK(!w.hubOpen);
        for (std::size_t index = 0; index < evidence["hops"].size(); ++index) {
            CHECK(evidence["hops"][index]["node"] == w.devices[index].identity.baseContainerDeviceInstanceId);
            CHECK(evidence["hops"][index]["portKind"] == 0); CHECK(w.hubQueries[index].desiredAccess == 0);
        }
        CHECK(noMutations());
    });
    run("OneX topology parameter negotiates larger connector reply once and preserves legacy single query", [] {
        for (const ULONG length : {static_cast<ULONG>(sizeof(USB_PORT_CONNECTOR_PROPERTIES) + 64), 65536UL}) {
            reset(); w.devices = {device(onexTopologyLeaf, builtinLocation, 0, 0)};
            w.devices.front().connectorLength = length; w.devices.front().address = 7;
            CHECK(externalPriorityUsbPortKind(onexTopologyLeaf) == 0);
            CHECK(w.hubQueries.size() == 1); CHECK(w.hubQueries.front().desiredAccess == GENERIC_WRITE);
            w.hubQueries.clear(); w.hubCloses = 0; w.devices.front().deniedAccessMask = GENERIC_WRITE;
            json evidence;
            CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &evidence, 0) == 0);
            CHECK(evidence["portKind"] == 0); CHECK(evidence["hops"].size() == 1);
            CHECK(evidence["hops"][0]["queryAttempts"] == 2); CHECK(evidence["hops"][0]["queryError"] == ERROR_SUCCESS);
            CHECK(w.hubQueries.size() == 2); CHECK(w.hubQueries[0].capacity == sizeof(USB_PORT_CONNECTOR_PROPERTIES));
            CHECK(w.hubQueries[1].capacity == length); CHECK(w.hubQueries[1].capacity <= 65536);
            for (const auto& query : w.hubQueries) { CHECK(query.port == 7); CHECK(query.desiredAccess == 0); }
            CHECK(w.hubCloses == 1); CHECK(!w.hubOpen); CHECK(noMutations());
        }
        reset(); w.devices = {device(onexTopologyLeaf, builtinLocation, 0, 0)};
        w.devices.front().connectorLength = 65537;
        json evidence;
        CHECK(externalPriorityUsbPortKindWithEvidence(onexTopologyLeaf, &evidence, 0) == -1);
        CHECK(evidence["portKind"] == -1); CHECK(evidence["reason"] == "hop-unproven");
        CHECK(evidence["hops"][0]["reason"] == "connector-query-failed");
        CHECK(evidence["hops"][0]["queryError"] == ERROR_INVALID_DATA);
        CHECK(w.hubQueries.size() == 1); CHECK(w.hubCloses == 1); CHECK(!w.hubOpen); CHECK(noMutations());
    });
    std::cout << "EXTERNALPAD_RUNTIME_SUMMARY passed=" << passed << " total=" << total << " assertions=" << assertions
              << " hardwareAccess=false productRun=false productionHeader=true operations=faked-external-effects ledgerReads=private-temp-fixtures\n";
    return passed == total ? 0 : 1;
}
