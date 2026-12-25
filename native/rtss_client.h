// Included by main.cpp after the existing process/path/file helpers.
#include "rtss/app_guard.h"
#include "rtss/osd_off.h"
#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE
#include "rtss_profile_text.h"
#include "rtss/overlay_power_wire.h"
#include "rtss/overlay_native_anchor.h"
#endif
#include "rtss/profile_power.h"
#include "sleep_power_revocation.h"
#include <bcrypt.h>
#pragma comment(lib, "bcrypt.lib")
#include <functional>
#include <tlhelp32.h>
#include <stdexcept>
#include <set>
static std::mutex g_rtssBridgeMx;
static void nativeRtssRequireCurrent(const std::function<bool()>& current) {
    if(current&&!current())throw std::runtime_error("BOOT_RTSS_REQUEST_EXPIRED");
}

static json nativeRtssReloadProfiles(const std::wstring& dllPath, const std::function<bool()>& current = {},
        bool refreshFrameLimitUi = false, bool requireFrameLimitUi = false,
        const ymcc::sleeppower::RevocationMirrors::Registration* original = nullptr,
        const std::function<bool()>& verifyHost = {}) {
    nativeRtssRequireCurrent(current);
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);
    nativeRtssRequireCurrent(current);
    if(verifyHost&&!verifyHost())return {{"ok",false},{"error","HOST_RETIRED"}};
    const auto path = fspath::path(dllPath);
    if (!path.is_absolute() || ascii_lower(W2U(path.filename().wstring())) != "rtsshooks64.dll" ||
        !file_exists(dllPath) || !file_exists((path.parent_path() / L"RTSS.exe").wstring()))
        return json{{"ok", false}, {"error", "RTSSHooks64.dll 路径或配套 RTSS.exe 无效"}};
    nativeRtssRequireCurrent(current);
    ymcc::monitorrtss::registerDirectory(path.parent_path().wstring());
    const auto helper = exe_dir() + L"\\YMCCRtssProfileHelper.exe";
    if (!file_exists(helper))
        return json{{"ok", false}, {"error", "RTSS 安全配置助手缺失，请使用完整的新版本程序"}};
    nativeRtssRequireCurrent(current);
    auto arguments = L"\"" + dllPath + L"\"";
    if (refreshFrameLimitUi) arguments += requireFrameLimitUi ? L" --require-frame-limit-ui" : L" --refresh-frame-limit-ui";
    DWORD code = ERROR_SUCCESS;
    if (!sgRunExeSync(helper, arguments, 4000, current, &code, original)) {
        if (refreshFrameLimitUi && code==ymcc::rtss::kProfileDispatchedUiNotAttempted)
            return json{{"ok",true},{"profileDispatchCompleted",true},{"frameLimitUiRefreshed",false}};
        if (refreshFrameLimitUi && code==ymcc::rtss::kProfileDispatchedUiSendIncomplete)
            return json{{"ok",true},{"profileDispatchCompleted",true},{"frameLimitUiNotificationCompleted",false}};
        if (code==ymcc::rtss::kProfileDispatchedUiRetired) {
            if (!requireFrameLimitUi) return json{{"ok",true},{"profileDispatchCompleted",true},{"frameLimitUiRefreshed",false}};
            return json{{"ok",false},{"profileDispatchCompleted",true},{"frameLimitUiRefreshed",false},
                {"error","RTSS 配置重载已下发；休眠撤权后未刷新 RTSS 主窗口"},{"win32Error",ERROR_CANCELLED}};
        }
        return json{{"ok", false}, {"error", "RTSS 配置助手失败或超时（已隔离，不会重启 YMCC/RTSS）"},{"win32Error",code}};
    }
    return json{{"ok", true},{"profileDispatchCompleted",true}};
}
#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE
struct RtssBridgeSearch { std::wstring dir; HWND window = nullptr; };
static BOOL CALLBACK nativeRtssFindBridge(HWND window, LPARAM value) {
    auto& search = *reinterpret_cast<RtssBridgeSearch*>(value);
    wchar_t cls[96]{};
    if (!GetClassNameW(window, cls, 96) || std::wcscmp(cls, ymcc::rtss::kWindowClass)) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (sameFinalPath(processImagePath(pid), search.dir + L"\\RTSS.exe")) {
        search.window = window;
        return FALSE;
    }
    return TRUE;
}
static bool nativeRtssBridgeMessage(HWND window, ymcc::rtss::Packet& packet, DWORD_PTR& reply, UINT timeoutMs = 200) {
    COPYDATASTRUCT data{};
    data.dwData = ymcc::rtss::kCopyDataTag;
    data.cbData = sizeof(packet);
    data.lpData = &packet;
    SetLastError(ERROR_SUCCESS);
    if (SendMessageTimeoutW(window, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data),
            SMTO_ABORTIFHUNG | SMTO_BLOCK, timeoutMs, &reply)) return true;
    // SendMessageTimeout may fail without setting last-error. Never report a
    // stale file error as the reason a live bridge failed to respond.
    if (!GetLastError()) SetLastError(ERROR_GEN_FAILURE);
    return false;
}
struct NativeRtssOverlayPower {
    ymcc::sleeppower::remote::NativeRemoteTransport* transport=nullptr;
    ymcc::sleeppower::SharedPowerV1 original;
    std::shared_ptr<const ymcc::sleeppower::RevocationMirrors::Registration> ingress;
    std::function<bool()> owner;
};
struct NativeRtssHeldBridge {
    HWND window=nullptr;
    ymcc::sleeppower::remote::KernelHandle process;
    ymcc::sleeppower::remote::ProcessIdentityV1 identity;
    bool current() const noexcept {
        DWORD pid=0;ymcc::sleeppower::remote::ProcessIdentityV1 p;
        return window&&GetWindowThreadProcessId(window,&pid)&&pid==identity.pid&&process&&
            ymcc::sleeppower::remote::processIdentity(process.get(),p)&&ymcc::sleeppower::remote::sameProcess(identity,p);
    }
    bool bind(HWND hwnd,const std::wstring& dir) {
        window=hwnd;DWORD pid=0;if(!GetWindowThreadProcessId(hwnd,&pid)||!pid)return false;
        process.reset(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid));
        if(!process||!ymcc::sleeppower::remote::processIdentity(process.get(),identity)||!current())return false;
        wchar_t image[ymcc::rtss::kNativeAnchorMaxChars]{};DWORD n=static_cast<DWORD>(std::size(image));
        return QueryFullProcessImageNameW(process.get(),0,image,&n)&&sameFinalPath(std::wstring(image,n),dir+L"\\RTSS.exe")&&current();
    }
};
static json nativeRtssScopedBridgeRequired(DWORD_PTR reply) {
    return {{"ok",false},{"error","运行中的 RTSS 模板桥不支持睡眠撤权；请在退出游戏后正常退出 RTSS，再由 YMCC 更新。未使用旧协议下发操作"},
        {"errorCode","RTSS_SCOPED_BRIDGE_UPDATE_REQUIRED"},{"bridgeCode",reply}};
}
static bool nativeRtssScopedHandshake(HWND hwnd,DWORD_PTR& reply) {
    ymcc::rtss::Packet diagnostic;diagnostic.command=ymcc::rtss::Command::ScopedCapabilities;
    return nativeRtssBridgeMessage(hwnd,diagnostic,reply);
}
static bool nativeRtssInstallAnchor(const std::wstring& dir,const std::function<bool()>& current) {
    using namespace ymcc::rtss;
    wchar_t path[kNativeAnchorMaxChars]{};
    const DWORD n=GetModuleFileNameW(nullptr,path,static_cast<DWORD>(std::size(path)));
    if(!n||n>=std::size(path)){SetLastError(ERROR_BAD_PATHNAME);return false;}
    const std::wstring me(path,n),file=(fspath::path(dir)/L"Plugins/Client"/kNativeAnchorLeaf).wstring();
    if(!validOverlayNativeAnchorPath(me)){SetLastError(ERROR_BAD_PATHNAME);return false;}
    std::wstring saved;
    if(readOverlayNativeAnchor(file.c_str(),saved)&&overlayNativeImageMatches(GetCurrentProcess(),saved))return true;
    nativeRtssRequireCurrent(current);
    return sgWriteFileAtomicFlags(file,std::string(reinterpret_cast<const char*>(me.data()),me.size()*sizeof(wchar_t)),true,nullptr,current);
}
static bool rtssCopyAssetAtomic(const std::wstring& from, const std::wstring& to, const std::function<bool()>& current = {}) {
    nativeRtssRequireCurrent(current);
    if (!file_exists(from)) { SetLastError(ERROR_FILE_NOT_FOUND); return false; }
    if (file_exists(to)) {
        const auto a = sha256File(from), b = sha256File(to);
        if (!a.empty() && a == b) return true;
    }
    const auto temp = to + L".ymcc-" + std::to_wstring(GetCurrentProcessId()) + L".tmp";
    nativeRtssRequireCurrent(current);
    if (!CopyFileW(from.c_str(), temp.c_str(), FALSE)) return false;
    try { nativeRtssRequireCurrent(current); } catch(...) { DeleteFileW(temp.c_str());throw; }
    if (MoveFileExW(temp.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return true;
    const DWORD error = GetLastError();
    DeleteFileW(temp.c_str());
    SetLastError(error);
    return false;
}
static json nativeRtssBridgeTransportFailure(DWORD error) {
    if (error == ERROR_ACCESS_DENIED)
        return json{{"ok",false},{"error","RTSS 实时通信被权限隔离阻止，调节未生效。请在退出游戏后正常退出 RTSS，再使用同一权限启动 YMCC 与 RTSS；更新后的模板桥支持普通 YMCC 连接管理员 RTSS"},
            {"errorCode","RTSS_BRIDGE_ACCESS_DENIED"},{"bridgeState","access_denied"},{"win32Error",error}};
    return json{{"ok",false},{"error","RTSS 模板桥暂未响应，调节结果未确认；未替换插件或重启任何进程"},
        {"errorCode","RTSS_BRIDGE_UNRESPONSIVE"},{"win32Error",error}};
}
#endif
static bool nativeRtssInspectPeer(const std::wstring& image,DWORD session,DWORD pid,
        ymcc::sleeppower::remote::ProcessIdentityV1& match){
    using namespace ymcc::sleeppower::remote;
    DWORD peerSession=MAXDWORD;
    if(!ProcessIdToSessionId(pid,&peerSession))return false;
    if(peerSession!=session)return true;
    KernelHandle held(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid));
    wchar_t path[1024]{};DWORD size=static_cast<DWORD>(std::size(path));
    ProcessIdentityV1 id;
    if(!held||!processIdentity(held.get(),id)||id.session!=session||
       !QueryFullProcessImageNameW(held.get(),0,path,&size)||!sameFinalPath(std::wstring(path,size),image)||
       WaitForSingleObject(held.get(),0)!=WAIT_TIMEOUT||match.pid)return false;
    match=id;
    return true;
}
struct NativeRtssStartupCensus {bool known=false;ymcc::sleeppower::remote::ProcessIdentityV1 matched;};
static NativeRtssStartupCensus nativeRtssStartupCensus(const std::wstring& image,DWORD exclude=0){
    using namespace ymcc::sleeppower::remote;
    DWORD session=MAXDWORD;
    if(!ProcessIdToSessionId(GetCurrentProcessId(),&session))return {};
    KernelHandle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0));
    if(!snapshot)return {};
    PROCESSENTRY32W entry{sizeof entry};if(!Process32FirstW(snapshot.get(),&entry))return {};
    ProcessIdentityV1 match;
    do{
        if(entry.th32ProcessID==exclude||_wcsicmp(entry.szExeFile,L"RTSS.exe"))continue;
        if(!nativeRtssInspectPeer(image,session,entry.th32ProcessID,match))return {};
    }while(Process32NextW(snapshot.get(),&entry));
    if(GetLastError()!=ERROR_NO_MORE_FILES)return {};
    return {true,match};
}
#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE
// Called under g_rtssBridgeMx, with no selected host running. The retained
// release DLL is authoritative, including after an interrupted/rolled-back
// upgrade. Publish it atomically before allowing the next RTSS to run.
static json nativeRtssProvisionBridgeLocked(const fspath::path& root,
        const std::function<bool()>& current, bool scoped) {
    const auto dir=root.wstring();
    const auto source=exe_dir()+L"\\YMCCOverlayBridge.dll";
    if (!file_exists(source))
        return json{{"ok",false},{"error","YMCC 程序目录缺少 YMCCOverlayBridge.dll，请使用完整的发布包"},
            {"errorCode","RTSS_BRIDGE_SOURCE_MISSING"},{"path",W2U(source)}};
    std::error_code ec;
    fspath::create_directories(root / L"Profiles", ec);
    if (ec) return json{{"ok", false}, {"error", "无法创建 RTSS 配置目录"}, {"win32Error", ec.value()}};
    const auto plugin = (root / L"Plugins/Client/YMCCOverlayBridge.dll").wstring();
    const auto expected=sha256File(source);
    nativeRtssRequireCurrent(current);
    if (expected.empty() || !rtssCopyAssetAtomic(source, plugin,current)) {
        const DWORD error = GetLastError();
        return json{{"ok", false}, {"error", "安装或更新 RTSS 模板桥失败，请检查目录权限、文件占用及安全软件；不会强制卸载插件"},
            {"errorCode", "RTSS_BRIDGE_INSTALL_FAILED"}, {"win32Error", error}, {"path", W2U(plugin)}};
    }
    nativeRtssRequireCurrent(current);
    if (sha256File(plugin)!=expected)
        return json{{"ok",false},{"errorCode","RTSS_BRIDGE_COPY_UNCONFIRMED"},{"path",W2U(plugin)}};
    if(scoped&&!nativeRtssInstallAnchor(dir,current))return {{"ok",false},{"error","无法在 RTSS 插件目录建立可信 YMCC 位置"},
        {"errorCode","RTSS_NATIVE_ANCHOR_WRITE_FAILED"},{"win32Error",GetLastError()}};
    // Set only plugin enable keys. Never touch Global, layouts or other plugins.
    const auto config = (root / L"Profiles/Config").wstring();
    nativeRtssRequireCurrent(current);
    const bool editorEnabled=WritePrivateProfileStringW(L"Plugins", L"OverlayEditor.dll", L"1", config.c_str())!=FALSE;
    nativeRtssRequireCurrent(current);
    if (!editorEnabled || !WritePrivateProfileStringW(L"Plugins", L"YMCCOverlayBridge.dll", L"1", config.c_str())) {
        const DWORD error = GetLastError();
        return json{{"ok", false}, {"error", "启用 RTSS 模板桥配置失败"},
            {"win32Error", error}, {"path", W2U(config)}};
    }
    nativeRtssRequireCurrent(current);
    if (GetPrivateProfileIntW(L"Plugins", L"OverlayEditor.dll", 0, config.c_str()) != 1 ||
        GetPrivateProfileIntW(L"Plugins", L"YMCCOverlayBridge.dll", 0, config.c_str()) != 1)
        return json{{"ok",false},{"errorCode","RTSS_BRIDGE_ENABLE_UNCONFIRMED"},{"path",W2U(config)}};
    return json{{"ok", true}, {"bridgeState", "installed"}};
}
// Validate the saved layout structure while preserving valid user edits.
static bool nativeRtssValidTemplate(const std::string& bytes, bool emptyLayout) {
    using namespace ymcc::rtssprofiletext;
    const auto kind = encoding(bytes);
    // The bridge uses the Windows profile API to check the sections.
    if (kind != Encoding::Unmarked && kind != Encoding::Utf16LE) return false;
    std::wstring text;
    if (!decode(bytes, text).ok) return false;
    int layers = -1;
    int sources = -1;
    bool generalSeen = false;
    // These synthetic readings have no sensor value without their formula.
    bool sourceSection = false, frameFormulaRequired = false, formulaComplete = false;
    std::set<std::wstring> populatedSections;
    const bool complete = scanIni(text, [&](std::wstring section, const std::wstring& key, const std::wstring& value) {
        for (auto& ch : section) if (ch >= L'A' && ch <= L'Z') ch += L'a' - L'A';
        if (key.empty()) {
            if (frameFormulaRequired && !formulaComplete) return false;
            sourceSection = section.starts_with(L"source") && section.size() > 6 &&
                section.find_first_not_of(L"0123456789", 6) == std::wstring::npos;
            frameFormulaRequired = formulaComplete = false;
            if (section != L"general") return true;
            if (generalSeen) return false;
            generalSeen = true;
            return true;
        }
        populatedSections.insert(section);
        if (sourceSection) {
            if (equalAscii(key, L"ReadingName"))
                frameFormulaRequired = value == L"YMCC FPS" || value == L"YMCC Low";
            if (equalAscii(key, L"Formula")) {
                int depth = 0;
                for (const auto ch : value) {
                    if (ch == L'(') ++depth;
                    if (ch == L')' && --depth < 0) break;
                }
                formulaComplete = !value.empty() && depth == 0;
            }
        }
        if (section != L"general") return true;
        int* count = equalAscii(key, L"Layers") ? &layers : equalAscii(key, L"Sources") ? &sources : nullptr;
        if (!count) return true;
        if (*count != -1 || value.empty()) return false;
        *count = 0;
        for (const auto ch : value) {
            if (ch < L'0' || ch > L'9') return false;
            *count = *count * 10 + (ch - L'0');
            if (*count > 4096) return false;
        }
        return true;
    });
    if (!complete || (frameFormulaRequired && !formulaComplete) || (emptyLayout ? layers != 0 : layers <= 0)) return false;
    for (int i = 0; i < layers; ++i)
        if (!populatedSections.contains(L"layer" + std::to_wstring(i))) return false;
    for (int i = 0; i < sources; ++i)
        if (!populatedSections.contains(L"source" + std::to_wstring(i))) return false;
    return true;
}
// Only migrate the two shipped generations. Hash the snapshot, not a second
// read of the path: replaceSnapshot rechecks these same bytes before commit.
static bool nativeRtssPreviousFrameTemplate(const fspath::path& target, const std::string& bytes) {
    struct Revision { const wchar_t* name; size_t size; const char* sha; };
    static constexpr Revision revisions[] = {
        {L"YeManOBS-W-1.ovl",23703,"b8558bc179c7f4383512c4ce86c266df0e9b117f9917311db85fe98999d88a6f"},
        {L"YeManOBS-W-1.ovl",23692,"9de2286285da758d4186228f6ded8f066e21122b905a146d9ec1fcdd99c83904"},
        {L"YeManOBS-L-1.ovl",23490,"85bba1d23b02bd5a5a1f7916dc07d0c4f392b7545964d5f29682f7fd2733e855"},
        {L"YeManOBS-L-1.ovl",23499,"c2b2a3f7a829a4f2e11c37b2979e5a6b0e4bde23c5a2a8d6f1d285021a625648"},
        {L"YeManOBS-JJ-1.ovl",6763,"33c32a66c4641b061cda22b8fe1794d2bd590afb13807ac4379d3517251cdc2f"},
    };
    for (const auto& revision : revisions) {
        if (bytes.size() != revision.size || target.filename() != revision.name) continue;
        UCHAR digest[32]{};
        if (BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, reinterpret_cast<PUCHAR>(const_cast<char*>(bytes.data())),
                       static_cast<ULONG>(bytes.size()), digest, sizeof digest) < 0) return false;
        constexpr char hex[] = "0123456789abcdef";
        for (size_t i=0; i<sizeof digest; ++i)
            if (revision.sha[2*i] != hex[digest[i]>>4] || revision.sha[2*i+1] != hex[digest[i]&15]) return false;
        return true;
    }
    return false;
}
static ymcc::rtssprofiletext::Status nativeRtssRepairTemplate(const fspath::path& target,
        const fspath::path& source, bool emptyLayout, const std::function<bool()>& current) {
    using namespace ymcc::rtssprofiletext;
    nativeRtssRequireCurrent(current);
    Snapshot original;
    auto result = read(target.wstring(), original);
    if (!result.ok) return result;
    const bool migrate = !original.missing && !emptyLayout && nativeRtssPreviousFrameTemplate(target, original.bytes);
    if (!migrate && !original.missing && nativeRtssValidTemplate(original.bytes, emptyLayout)) return {};
    Snapshot bundled;
    result = read(source.wstring(), bundled);
    if (!result.ok) return fail("RTSS_TEMPLATE_SOURCE_READ_FAILED", result.error);
    if (bundled.missing) return fail("RTSS_TEMPLATE_SOURCE_MISSING", ERROR_FILE_NOT_FOUND);
    if (!nativeRtssValidTemplate(bundled.bytes, emptyLayout)) return fail("RTSS_TEMPLATE_SOURCE_INVALID");
    if (migrate && nativeRtssPreviousFrameTemplate(target, bundled.bytes)) return {};
    return replaceSnapshot(target.wstring(), original, bundled.bytes,
        migrate ? L".ymcc-before-hw-fps.bak" : L".ymcc-corrupt-original.bak",
        [&](const auto& path, const auto& bytes) { return sgWriteFileAtomicFlags(path,bytes,true,nullptr,current); }, current);
}
// Installation/update is maintenance, not a prerequisite for a compatible
// RTSS-owned bridge that is already running. Do not hash/replace a loaded DLL
// or rewrite its enable flags on every layout click (locked/read-only installs
// can still have a fully usable bridge). Always verify the host path and wire ABI.
static json nativeRtssPrepareOverlay(const std::wstring& dir, const std::wstring& powerControlDir,
        const std::function<bool()>& current = {}, bool scoped = false, const std::string& offlineLayout = {}) {
    nativeRtssRequireCurrent(current);
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);
    nativeRtssRequireCurrent(current);
    if (!offlineLayout.empty() && (offlineLayout.find('\0') != std::string::npos ||
            !ymcc::rtss::allowedLayout(offlineLayout.c_str())))
        return {{"ok", false}, {"errorCode", "RTSS_TEMPLATE_UNSUPPORTED"}, {"error", "不支持的 RTSS 模板"}};
    const auto root = fspath::path(dir);
    const auto assets = fspath::path(powerControlDir) / L"RTSS-Overlays";
    if (!root.is_absolute() || !fspath::path(powerControlDir).is_absolute() ||
        !file_exists((root / L"RTSS.exe").wstring()) ||
        !file_exists((root / L"Plugins/Client/OverlayEditor.dll").wstring()))
        return json{{"ok", false}, {"error", "RTSS OverlayEditor 安装路径无效"}};
    nativeRtssRequireCurrent(current);
    ymcc::monitorrtss::registerDirectory(root.wstring());
    RtssBridgeSearch search{dir};
    EnumWindows(nativeRtssFindBridge, reinterpret_cast<LPARAM>(&search));
    const bool live = search.window != nullptr;
    const auto hostChanged = []() -> json {
        return {{"ok", false}, {"errorCode", "RTSS_OFFLINE_HOST_STARTED"},
                {"error", "RTSS 已启动，未执行离线布局恢复"}};
    };
    if (live && !offlineLayout.empty()) return hostChanged();
    if (live) {
        ymcc::rtss::Packet ping{};
        DWORD_PTR reply = 0;
        nativeRtssRequireCurrent(current);
        if (!nativeRtssBridgeMessage(search.window, ping, reply)) {
            const DWORD error = GetLastError();
            return nativeRtssBridgeTransportFailure(error);
        }
        if (reply != static_cast<DWORD_PTR>(ymcc::rtss::Reply::Complete))
            return json{{"ok", false}, {"error", "已加载的 RTSS 模板桥协议不兼容，请在退出游戏后正常退出 RTSS，再由 YMCC 启动 RTSS 完成更新"},
                {"errorCode", "RTSS_BRIDGE_INCOMPATIBLE"}, {"bridgeCode", reply}};
    }
    if(live&&scoped){
        DWORD_PTR reply=0;
        if(!nativeRtssScopedHandshake(search.window,reply))return nativeRtssBridgeTransportFailure(GetLastError());
        if(reply!=static_cast<DWORD_PTR>(ymcc::rtss::Reply::ScopedSupported))return nativeRtssScopedBridgeRequired(reply);
    }
    // A missing IPC window is not proof of a stopped RTSS (startup, failed
    // previous update, or an old DLL with no endpoint). Never hot-replace it.
    if(!live){
        const auto host=nativeRtssStartupCensus((root/L"RTSS.exe").wstring());
        if(!host.known)return json{{"ok",false},{"errorCode","RTSS_START_HOST_UNCONFIRMED"}};
        if (host.matched.pid) {
            if (!offlineLayout.empty()) return hostChanged();
            return {{"ok", true}, {"bridgeState", "awaiting_restart"}, {"bridgeMaintenanceDeferred", true}};
        }
    }
    std::error_code ec;
    nativeRtssRequireCurrent(current);
    fspath::create_directories(root / L"Plugins/Client/Overlays", ec);
    if (ec) return json{{"ok", false}, {"error", "无法创建 RTSS 模板目录"}, {"win32Error", ec.value()}};
    ymcc::rtssprofiletext::Status templateRecovery, configRecovery;
    if (!offlineLayout.empty()) {
        const std::function<bool()> stopped = [&] {
            if (current && !current()) return false;
            const auto host = nativeRtssStartupCensus((root / L"RTSS.exe").wstring());
            return host.known && !host.matched.pid && (!current || current());
        };
        if (!stopped()) return hostChanged();
        const std::wstring name(offlineLayout.begin(), offlineLayout.end());
        const auto client = root / L"Plugins/Client";
        const auto target = client / L"Overlays" / name;
        templateRecovery = nativeRtssRepairTemplate(target, assets / name, offlineLayout == "Empty.ovl", stopped);
        if (!templateRecovery.ok)
            return {{"ok", false}, {"errorCode", templateRecovery.code}, {"win32Error", templateRecovery.error},
                    {"error", "RTSS 模板校验或恢复失败"}, {"path", W2U(target.wstring())}};
        const auto config = (client / L"OverlayEditor.cfg").wstring();
        configRecovery = ymcc::rtssprofiletext::normalize(config,
            [&](const auto& path, const auto& bytes) {
                return sgWriteFileAtomicFlags(path, bytes, true, nullptr, stopped);
            }, stopped, true);
        if (!configRecovery.ok)
            return {{"ok", false}, {"errorCode", configRecovery.code}, {"win32Error", configRecovery.error},
                    {"error", "RTSS 模板配置准备失败"}, {"path", W2U(config)}};
    }
    for (const auto* name : {L"YeManOBS-W-1.ovl", L"YeManOBS-L-1.ovl", L"YeManOBS-JJ-1.ovl", L"Empty.ovl"}) {
        nativeRtssRequireCurrent(current);
        const auto target = (root / L"Plugins/Client/Overlays" / name).wstring();
        // Preserve existing user-edited layouts; only supply missing shipped templates.
        if (!file_exists(target) && !rtssCopyAssetAtomic((assets / name).wstring(), target,current)) {
            const DWORD error = GetLastError();
            return json{{"ok", false}, {"error", "补齐 RTSS 模板失败：" + W2U(name)},
                {"win32Error", error}, {"path", W2U(target)}};
        }
    }
    nativeRtssRequireCurrent(current);
    if(live){
        if(scoped&&!nativeRtssInstallAnchor(dir,current))return {{"ok",false},{"error","无法在 RTSS 插件目录建立可信 YMCC 位置"},
            {"errorCode","RTSS_NATIVE_ANCHOR_WRITE_FAILED"},{"win32Error",GetLastError()}};
        return json{{"ok", true}, {"bridgeState", "loaded_compatible"}, {"bridgeMaintenanceDeferred", true}};
    }
    const auto host=nativeRtssStartupCensus((root/L"RTSS.exe").wstring());
    if(!host.known)return json{{"ok",false},{"errorCode","RTSS_START_HOST_UNCONFIRMED"}};
    if (host.matched.pid) {
        if (!offlineLayout.empty()) return hostChanged();
        return {{"ok", true}, {"bridgeState", "awaiting_restart"}, {"bridgeMaintenanceDeferred", true}};
    }
    auto reply = nativeRtssProvisionBridgeLocked(root, current, scoped);
    if (!offlineLayout.empty()) {
        reply["configurationRestored"] = configRecovery.restored;
        reply["configurationEncodingNormalized"] = configRecovery.changed;
        reply["templateRestored"] = templateRecovery.changed;
    }
    return reply;
}
// Deployment/enabling on disk is not proof that a running RTSS has called
// the plugin's Start(). Diagnose those separately; never force a reload.
static json nativeRtssMissingBridge(const std::wstring& dir) {
    const auto root = fspath::path(dir);
    const auto plugin = (root / L"Plugins/Client/YMCCOverlayBridge.dll").wstring();
    const auto config = (root / L"Profiles/Config").wstring();
    const bool installed = file_exists(plugin);
    const bool enabled = GetPrivateProfileIntW(L"Plugins", L"YMCCOverlayBridge.dll", 0, config.c_str()) != 0;
    std::string state, detail;
    if (!installed) {
        state = "not_installed";
        detail = "RTSS 模板桥文件缺失，请重新部署完整的 YMCCOverlayBridge.dll；不会自动重启 YMCC 或 RTSS";
    } else if (!enabled) {
        state = "disabled";
        detail = "RTSS 模板桥已安装但未启用，请在 RTSS 设置的插件页启用 YMCCOverlayBridge.dll；YMCC 无需重启";
    } else {
        state = "enabled_not_loaded";
        detail = "RTSS 模板桥已安装并启用，但未连接，实时调节未生效。请先退出游戏，从托盘退出 RTSS，再在 YMCC 重新应用监控，由 YMCC 修复插件并启动 RTSS；YMCC 无需重启。若仍失败，请导出日志检查插件加载";
    }
    return json{{"ok", false}, {"error", detail}, {"errorCode", "RTSS_BRIDGE_UNAVAILABLE"},
        {"bridgeState", state}, {"bridgeInstalled", installed}, {"bridgeEnabled", enabled}};
}
#endif
// Apply only the selected RTSS executable profiles. The OS INI API preserves the
// existing profile encoding; its writes stay in an owned temporary file until
// the original sleep/Boot owner authorizes each independent publish.
static constexpr unsigned rtssBrowserBit=8u,rtssAppBit=4u;
static json nativeRtssPrepareExclusions(const std::wstring& dir,const std::function<bool()>& current,unsigned mask=15u){
    using ymcc::sleeppower::remote::KernelHandle;
    const auto allowed=[&]() noexcept {try{return current&&current();}catch(...){return false;}};
    unsigned committed=0,verified=0;
    bool createdProfiles=false;
    const auto reply=[&](const char* code,DWORD error=0){return json{{"ok",!*code},{"errorCode",code},
        {"win32Error",error},{"exclusionCommittedMask",committed},{"exclusionVerifiedMask",verified},{"exclusionDirectoryCreated",createdProfiles}};};
    const auto expired=[&]{return reply("RTSS_OVERLAY_POWER_EXPIRED");};
    const auto disabled=[](const std::wstring& path){
        wchar_t value[16]{};
        return GetPrivateProfileStringW(L"Hooking",L"EnableHooking",L"",value,static_cast<DWORD>(std::size(value)),path.c_str())==1&&value[0]==L'0';
    };
    if(!allowed())return expired();
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);
    if(!allowed())return expired();
    if(dir.empty()||dir.find(L'\0')!=dir.npos||!fspath::path(dir).is_absolute()||
       !file_exists((fspath::path(dir)/L"RTSS.exe").wstring()))return reply("RTSS_EXCLUSION_INVALID_PATH");
    const auto profiles=(fspath::path(dir)/L"Profiles").wstring();
    DWORD attrs=GetFileAttributesW(profiles.c_str());
    if(attrs==INVALID_FILE_ATTRIBUTES){
        const DWORD error=GetLastError();
        if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PATH_NOT_FOUND)return reply("RTSS_EXCLUSION_DIRECTORY_FAILED",error);
        if(!allowed())return expired();
        if(CreateDirectoryW(profiles.c_str(),nullptr))createdProfiles=true;
        else if(const DWORD failed=GetLastError();failed!=ERROR_ALREADY_EXISTS)return reply("RTSS_EXCLUSION_DIRECTORY_FAILED",failed);
        attrs=GetFileAttributesW(profiles.c_str());
    }
    if(attrs==INVALID_FILE_ATTRIBUTES||!(attrs&FILE_ATTRIBUTE_DIRECTORY)||(attrs&FILE_ATTRIBUTE_REPARSE_POINT))
        return reply("RTSS_EXCLUSION_INVALID_PATH");
    static constexpr const wchar_t* names[]={L"NieRAutomata.exe.cfg",L"NieRAutomataCompat.exe.cfg",L"YeManCC.exe.cfg",L"msedgewebview2.exe.cfg"};
    static std::uint64_t sequence=0; // serialized by g_rtssBridgeMx
    // Keep wire bit positions stable. A broken game profile must not block browser protection.
    for(unsigned i:{3u,2u,0u,1u}){
        if(!(mask&(1u<<i)))continue;
        if(!allowed())return expired();
        const auto path=(fspath::path(profiles)/names[i]).wstring();
        WIN32_FILE_ATTRIBUTE_DATA before{};
        const bool existed=GetFileAttributesExW(path.c_str(),GetFileExInfoStandard,&before)!=FALSE;
        if(!existed){const DWORD e=GetLastError();if(e!=ERROR_FILE_NOT_FOUND)return reply("RTSS_EXCLUSION_PROFILE_FAILED",e);}
        if(existed&&(before.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)))return reply("RTSS_EXCLUSION_INVALID_PATH");
        if(existed&&disabled(path)){verified|=1u<<i;continue;}
        if(existed&&(before.nFileSizeHigh||before.nFileSizeLow>(1u<<20)))return reply("RTSS_EXCLUSION_PROFILE_TOO_LARGE");
        const auto temporary=path+L".ymcc-"+std::to_wstring(GetCurrentProcessId())+L"-"+
            std::to_wstring(GetTickCount64())+L"-"+std::to_wstring(++sequence)+L".tmp";
        if(!allowed())return expired();
        KernelHandle reserve(CreateFileW(temporary.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
        if(!reserve)return reply("RTSS_EXCLUSION_TEMP_FAILED",GetLastError());
        struct TempCleanup {const std::wstring& path;bool owns=true;~TempCleanup(){if(owns)DeleteFileW(path.c_str());}} cleanup{temporary};
        reserve.reset();
        if(existed&&!CopyFileW(path.c_str(),temporary.c_str(),FALSE))return reply("RTSS_EXCLUSION_TEMP_FAILED",GetLastError());
        if(!WritePrivateProfileStringW(L"Hooking",L"EnableHooking",L"0",temporary.c_str())||!disabled(temporary))
            return reply("RTSS_EXCLUSION_PREPARE_FAILED",GetLastError());
        if(existed){
            WIN32_FILE_ATTRIBUTE_DATA latest{};
            if(!GetFileAttributesExW(path.c_str(),GetFileExInfoStandard,&latest)||latest.dwFileAttributes!=before.dwFileAttributes||
               latest.nFileSizeHigh!=before.nFileSizeHigh||latest.nFileSizeLow!=before.nFileSizeLow||
               CompareFileTime(&latest.ftCreationTime,&before.ftCreationTime)||CompareFileTime(&latest.ftLastWriteTime,&before.ftLastWriteTime))
                return reply("RTSS_EXCLUSION_PROFILE_CHANGED");
        }
        // Keep this as the final admission check, not just a check before
        // preparing the temp file. A successful rename is historical fact.
        if(!allowed())return expired();
        if(!MoveFileExW(temporary.c_str(),path.c_str(),MOVEFILE_WRITE_THROUGH|(existed?MOVEFILE_REPLACE_EXISTING:0)))
            return reply("RTSS_EXCLUSION_COMMIT_FAILED",GetLastError());
        cleanup.owns=false;
        committed|=1u<<i;
        if(!disabled(path))return reply("RTSS_EXCLUSION_VERIFY_FAILED");
        verified|=1u<<i;
    }
    return allowed()?reply(""):expired();
}
// One startup pass independent of the retired OSD coordinator. A separate
// helper owns the SDK lifetime. Neither a failed mute nor an offline host
// may cause a launch, restart or profile reload.
static json nativeRtssStartupOsdOff(const fspath::path& root,const std::function<bool()>& current,
        const ymcc::sleeppower::RevocationMirrors::Registration* original){
    const auto image=(root/L"RTSS.exe").wstring(),dll=(root/L"RTSSHooks64.dll").wstring();
    if(!root.is_absolute()||!file_exists(image)||!file_exists(dll)||!current())
        return {{"ok",false},{"errorCode","HOST_UNAVAILABLE"}};
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);
    const auto before=nativeRtssStartupCensus(image);
    if(!before.known||!current())return {{"ok",false},{"errorCode","HOST_UNCONFIRMED"}};
    const auto disk=ymcc::rtss::disableOsdSettings(root,current);
    json reply={{"ok",disk.visibility&&disk.support},{"visibilityOff",disk.visibility},
        {"supportOff",disk.support},{"hostPid",before.matched.pid}};
    if(!before.matched.pid)return reply;
    const auto sameHost=[&]{
        if(!current())return false;
        const auto after=nativeRtssStartupCensus(image);
        return after.known&&after.matched.pid==before.matched.pid&&
            after.matched.birth100ns==before.matched.birth100ns&&current();
    };
    DWORD code=ERROR_CANCELLED;
    const bool hidden=original&&sameHost()&&sgRunExeSync(exe_dir()+L"\\YMCCRtssProfileHelper.exe",
        L"\""+dll+L"\" --hide-osd",4000,current,&code,original)&&sameHost();
    reply["liveOff"]=hidden;
    if(!hidden){reply["ok"]=false;reply["helperExit"]=code;}
    return reply;
}
// Browser recovery has no ownership of game profiles. Try both targets independently.
static json nativeRtssProtectBrowser(const std::wstring& dir,const std::function<bool()>& current,bool startup,
        const ymcc::sleeppower::RevocationMirrors::Registration* original){
    const auto image=(fspath::path(dir)/L"RTSS.exe").wstring();
    const auto host=nativeRtssStartupCensus(image);
    if(!host.known||!host.matched.pid)return {{"ok",false},{"errorCode",host.known?"HOST_OFFLINE":"HOST_UNCONFIRMED"}};
    auto web=nativeRtssPrepareExclusions(dir,current,rtssBrowserBit);
    auto app=nativeRtssPrepareExclusions(dir,current,rtssAppBit);
    const unsigned verified=web.value("exclusionVerifiedMask",0u)|app.value("exclusionVerifiedMask",0u);
    const unsigned changed=web.value("exclusionCommittedMask",0u)|app.value("exclusionCommittedMask",0u);
    json result={{"ok",false},{"exclusionVerifiedMask",verified},{"exclusionCommittedMask",changed},
        {"browserError",web.value("errorCode","")},{"appError",app.value("errorCode","")}};
    if(!current()){result["errorCode"]="POWER_EXPIRED";return result;}
    const bool complete=web.value("ok",false)&&app.value("ok",false);
    if(!verified||(startup&&!changed&&!ymcc::rtssguard::loaded())){result["ok"]=complete;return result;}
    const auto sameHost=[&]{
        if(!current())return false;
        const auto live=nativeRtssStartupCensus(image);
        return live.known&&live.matched.pid==host.matched.pid&&live.matched.birth100ns==host.matched.birth100ns&&current();
    };
    const auto reload=nativeRtssReloadProfiles((fspath::path(dir)/L"RTSSHooks64.dll").wstring(),current,false,false,original,sameHost);
    const bool dispatched=reload.value("ok",false)&&sameHost();
    result["reloadOk"]=dispatched;
    result["ok"]=complete&&dispatched;
    if(!dispatched)result["reloadError"]=reload.value("error","HOST_RETIRED");
    return result;
}
// Older releases left our plugin enabled in the RTSS installation. Only
// change our own existing switch, while the selected host is offline.
static bool nativeRtssRetireLegacyPlugin(const fspath::path& root,const std::function<bool()>& current) {
    const auto profiles=root/L"Profiles", config=profiles/L"Config";
    for(const auto& path:{profiles,config}){
        const DWORD attrs=GetFileAttributesW(path.c_str());
        if(attrs==INVALID_FILE_ATTRIBUTES){
            const DWORD error=GetLastError();
            return error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND;
        }
        if(attrs&FILE_ATTRIBUTE_REPARSE_POINT)return false;
    }
    constexpr auto key=L"YMCCOverlayBridge.dll";
    if(!GetPrivateProfileIntW(L"Plugins",key,0,config.c_str()))return true;
    return current() && WritePrivateProfileStringW(L"Plugins",key,L"0",config.c_str()) &&
        GetPrivateProfileIntW(L"Plugins",key,1,config.c_str())==0;
}
// Startup never invokes the compatibility script: the held suspended child
// is the only object retired on a lost grant. Existing RTSS is not stopped.
static json nativeRtssStart(const std::wstring& dir,const std::function<bool()>& current,
    const std::function<bool()>& beforeLogonDispatch={},const std::function<bool()>& mutePermit={}){
    using ymcc::sleeppower::remote::KernelHandle;
    const auto allowed=[&]() noexcept {try{return current&&current();}catch(...){return false;}};
    const auto denied=[](const char* error){return json{{"ok",false},{"errorCode",error}};};
    // The logon path has no WebView to prepare exclusions before launching RTSS.
    if(beforeLogonDispatch && allowed()){
        if(!beforeLogonDispatch())return denied("RTSS_LOGON_TASK_RETIRED");
        auto exclusions=nativeRtssPrepareExclusions(dir,current);
        if(!exclusions.value("ok",false))return exclusions;
    }
    if(!allowed())return denied("RTSS_OVERLAY_POWER_EXPIRED");
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);
    if(!allowed())return denied("RTSS_OVERLAY_POWER_EXPIRED");
    static KernelHandle pendingStartupCleanup;
    const auto retire=[](HANDLE process) noexcept {
        if(WaitForSingleObject(process,0)==WAIT_OBJECT_0)return true;
        (void)TerminateProcess(process,ERROR_CANCELLED);
        return WaitForSingleObject(process,1000)==WAIT_OBJECT_0;
    };
    if(pendingStartupCleanup){
        if(!retire(pendingStartupCleanup.get()))return denied("RTSS_START_CLEANUP_PENDING");
        pendingStartupCleanup.reset();
    }
    if(dir.empty()||dir.find(L'\0')!=dir.npos||!fspath::path(dir).is_absolute())return denied("RTSS_START_INVALID_PATH");
    const auto image=(fspath::path(dir)/L"RTSS.exe").wstring();
    if(!file_exists(image)||!file_exists((fspath::path(dir)/L"RTSSHooks64.dll").wstring()))return denied("RTSS_START_INVALID_PATH");
    const auto before=nativeRtssStartupCensus(image);
    if(!before.known)return denied("RTSS_START_HOST_UNCONFIRMED");
    if(!allowed())return denied("RTSS_OVERLAY_POWER_EXPIRED");
    if(before.matched.pid)return {{"ok",true},{"alreadyRunning",true},{"pid",before.matched.pid},{"processCreated",std::to_string(before.matched.birth100ns)}};
    // Logon and manual launches only need the frame limiter.
    if(beforeLogonDispatch){
        bool enabled=false;
        try {enabled=beforeLogonDispatch();}catch(...){}
        if(!allowed())return denied("RTSS_OVERLAY_POWER_EXPIRED");
        if(!enabled)return denied("RTSS_LOGON_TASK_RETIRED");
    }
    // Also cover RTSS starting after the app (and first logon). Never block
    // the limiter just because a profile is missing or the write was refused.
    const auto muteAllowed=[&]{return allowed()&&(!mutePermit||mutePermit());};
    if(muteAllowed())(void)ymcc::rtss::disableOsdSettings(dir,muteAllowed);
    if(!nativeRtssRetireLegacyPlugin(dir,allowed))
        return denied(allowed()?"RTSS_LEGACY_PLUGIN_DISABLE_FAILED":"RTSS_OVERLAY_POWER_EXPIRED");
    (void)ymcc::rtssguard::protect(true);
    if(!allowed())return denied("RTSS_OVERLAY_POWER_EXPIRED");
    STARTUPINFOW startup{sizeof startup};startup.dwFlags=STARTF_USESHOWWINDOW;startup.wShowWindow=SW_HIDE;
    PROCESS_INFORMATION child{};
    if(!CreateProcessW(image.c_str(),nullptr,nullptr,nullptr,FALSE,CREATE_SUSPENDED,nullptr,dir.c_str(),&startup,&child))
        return {{"ok",false},{"errorCode","RTSS_START_CREATE_FAILED"},{"win32Error",GetLastError()}};
    KernelHandle thread(child.hThread);
    // Take ownership immediately, also across exceptions during the second
    // census. Only this still-suspended child can be cleaned up by this path.
    pendingStartupCleanup.reset(child.hProcess);
    const auto abort=[&](const char* reason,DWORD error=0){
        const bool stopped=retire(pendingStartupCleanup.get());if(stopped)pendingStartupCleanup.reset();
        return json{{"ok",false},{"errorCode",reason},{"win32Error",error},{"startupCleanupPending",!stopped}};
    };
    if(!allowed())return abort("RTSS_OVERLAY_POWER_EXPIRED");
    NativeRtssStartupCensus successor;
    try{successor=nativeRtssStartupCensus(image,child.dwProcessId);}catch(...){return abort("RTSS_START_HOST_UNCONFIRMED");}
    if(!successor.known)return abort("RTSS_START_HOST_UNCONFIRMED");
    if(successor.matched.pid){
        auto result=abort("RTSS_START_RACE");
        if(!result.value("startupCleanupPending",true)&&allowed())return {{"ok",true},{"alreadyRunning",true},{"pid",successor.matched.pid},{"processCreated",std::to_string(successor.matched.birth100ns)}};
        return result;
    }
    if(!allowed())return abort("RTSS_OVERLAY_POWER_EXPIRED");
    ymcc::sleeppower::remote::ProcessIdentityV1 created;
    if(!ymcc::sleeppower::remote::processIdentity(pendingStartupCleanup.get(),created)||created.pid!=child.dwProcessId)
        return abort("RTSS_START_CHILD_UNCONFIRMED");
    if(beforeLogonDispatch){
        bool enabled=false;
        try {enabled=beforeLogonDispatch();}catch(...){}
        if(!enabled)return abort("RTSS_LOGON_TASK_RETIRED");
    }
    if(!allowed())return abort("RTSS_OVERLAY_POWER_EXPIRED");
    const DWORD previous=ResumeThread(thread.get());
    if(previous==DWORD(-1)||previous>1)return abort("RTSS_START_RESUME_FAILED",previous==DWORD(-1)?GetLastError():ERROR_INVALID_STATE);
    // Once runnable, the original owner can no longer call this an aborted
    // start. Report the dispatch even if a concurrent sleep retires the reply.
    pendingStartupCleanup.reset();
    const bool stillCurrent=allowed();
    return {{"ok",stillCurrent&&previous==1},{"launchDispatched",true},{"pid",created.pid},{"processCreated",std::to_string(created.birth100ns)},
        {"errorCode",!stillCurrent?"RTSS_OVERLAY_POWER_EXPIRED":previous?"":"RTSS_START_RESUME_UNCONFIRMED"}};
}
#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE
static bool nativeRtssSendScoped(const NativeRtssHeldBridge& host,ULONG_PTR tag,ymcc::rtss::OverlayPowerPacket& packet,DWORD_PTR& reply){
    if(!host.current()){SetLastError(ERROR_INVALID_WINDOW_HANDLE);return false;}
    COPYDATASTRUCT data{tag,sizeof(packet),&packet};SetLastError(ERROR_SUCCESS);
    if(SendMessageTimeoutW(host.window,WM_COPYDATA,0,reinterpret_cast<LPARAM>(&data),SMTO_ABORTIFHUNG|SMTO_BLOCK,200,&reply)&&host.current())return true;
    if(!GetLastError())SetLastError(ERROR_GEN_FAILURE);
    return false;
}
struct NativeRtssScopedResult {
    ymcc::rtss::Reply reply=ymcc::rtss::Reply::Invalid;
    DWORD transportError=0;
    DWORD_PTR loadFacts=0;
    bool sent=false,retired=false;
};
static NativeRtssScopedResult nativeRtssRunScoped(const NativeRtssHeldBridge& host,ymcc::rtss::Packet command,
        const NativeRtssOverlayPower& power,const std::function<bool()>& current){
    using namespace ymcc::rtss;
    using namespace ymcc::sleeppower::remote;
    NativeRtssScopedResult result;
    if(!power.transport||!host.current()||(current&&!current())){result.retired=true;return result;}
    static std::atomic<std::uint32_t> next{static_cast<std::uint32_t>(GetTickCount())|1u};
    command.requestId=++next;if(!command.requestId)command.requestId=++next;
    Key128 key{};key.high=overlayCommandKey(command);
    if(!key.high||BCryptGenRandom(nullptr,reinterpret_cast<PUCHAR>(&key.low),sizeof key.low,BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0||!key.low){
        result.reply=Reply::QueueFailed;return result;
    }
    RemoteOfferV1 offer;
    auto scope=power.transport->captureRtssOverlayCommand(host.process.get(),key,power.original,power.ingress,power.owner,offer);
    if(!scope){result.retired=true;return result;}
    struct Retire {
        NativeRemoteTransport& transport;const std::shared_ptr<NativeScope>& scope;
        bool done=false;
        void now() noexcept {if(!done){done=true;transport.retireRtssOverlayCommand(scope);}}
        ~Retire(){now();}
    } retire{*power.transport,scope};
    OverlayPowerPacket wire;
    if(!encodeOverlayPowerPacket(command,offer,wire)){result.reply=Reply::Invalid;return result;}
    if(current&&!current()){result.retired=true;return result;}
    DWORD_PTR reply=0;result.sent=true;
    if(!nativeRtssSendScoped(host,kOverlayPowerCopyDataTag,wire,reply))result.transportError=GetLastError();
    else result.reply=static_cast<Reply>(reply);
    const ULONGLONG deadline=GetTickCount64()+4000;
    while(!result.transportError&&result.reply==Reply::Accepted&&GetTickCount64()<deadline&&host.current()){
        if(current&&!current())break;
        Sleep(20);
        if(current&&!current())break;
        if(nativeRtssSendScoped(host,kOverlayPowerStatusTag,wire,reply))result.reply=static_cast<Reply>(reply);
        else if(GetLastError()==ERROR_ACCESS_DENIED){result.transportError=ERROR_ACCESS_DENIED;break;}
        // Timeout may leave the sent request in flight. Query only; never resend.
    }
    result.retired=current&&!current();
    // Stop authorization before collecting historical facts, including timeout.
    retire.now();
    // A synchronous SDK may finish while our worker retires. Ask once for
    // the exact request's final status after retirement, without a new grant.
    if(result.reply==Reply::Accepted||result.transportError){
        DWORD_PTR historical=0;
        if(nativeRtssSendScoped(host,kOverlayPowerStatusTag,wire,historical)&&
           historical!=static_cast<DWORD_PTR>(Reply::UnknownRequest)&&historical!=static_cast<DWORD_PTR>(Reply::Accepted))
            result.reply=static_cast<Reply>(historical);
    }
    if(command.command==Command::Load&&result.reply!=Reply::Complete){
        DWORD_PTR facts=0;
        if(nativeRtssSendScoped(host,kOverlayPowerFactsTag,wire,facts)&&
           (facts&~DWORD_PTR{kLoadExportReturned|kLoadConfigWritten|kLoadTerminal})==kLoadFactsMarker)result.loadFacts=facts;
    }else if(command.command==Command::Load&&result.reply==Reply::Complete)
        result.loadFacts=kLoadFactsMarker|kLoadExportReturned|kLoadConfigWritten|kLoadTerminal;
    return result;
}
static json nativeRtssScopedFailure(const NativeRtssScopedResult& result,const std::string& detail){
    using namespace ymcc::rtss;
    auto out=result.transportError?nativeRtssBridgeTransportFailure(result.transportError):
        json{{"ok",false},{"error",detail},{"bridgeCode",static_cast<std::uint32_t>(result.reply)}};
    if(result.reply==Reply::NativeUntrusted){out["errorCode"]="RTSS_NATIVE_UNTRUSTED";out["error"]="RTSS 模板桥无法验证 YMCC 安装身份；未执行";}
    if(result.retired||result.reply==Reply::PowerRetired||result.reply==Reply::OsdAppliedRetired){
        out["errorCode"]="RTSS_OVERLAY_POWER_EXPIRED";out["error"]="RTSS 原操作许可已结束，未重发请求";
    }
    if(result.sent)out["bridgeRequestSent"]=true;
    if(result.loadFacts&kLoadExportReturned)out["overlaySdkReturned"]=true;
    if(result.loadFacts&kLoadConfigWritten)out["bridgeConfigurationWritten"]=true;
    if(result.reply==Reply::OsdAppliedRetired)out["osdFlagsApplied"]=true;
    return out;
}
static json nativeRtssSetOsdVisible(const std::wstring& dir,bool visible,const std::function<bool()>& current={},
        const NativeRtssOverlayPower* power=nullptr) {
    using namespace ymcc::rtss;
    nativeRtssRequireCurrent(current);
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);nativeRtssRequireCurrent(current);
    if(!fspath::path(dir).is_absolute()||!file_exists((fspath::path(dir)/L"RTSS.exe").wstring()))
        return {{"ok",false},{"error","RTSS 安装路径无效"}};
    RtssBridgeSearch search{dir};EnumWindows(nativeRtssFindBridge,reinterpret_cast<LPARAM>(&search));
    if(!search.window)return nativeRtssMissingBridge(dir);
    NativeRtssHeldBridge host;DWORD_PTR reply=0;
    if(!power)return nativeRtssScopedBridgeRequired(reply);
    if(!host.bind(search.window,dir)||!nativeRtssScopedHandshake(host.window,reply)||!host.current())return nativeRtssBridgeTransportFailure(GetLastError());
    if(reply!=static_cast<DWORD_PTR>(Reply::ScopedSupported))return nativeRtssScopedBridgeRequired(reply);
    Packet packet;NativeRtssScopedResult support;
    support.reply=Reply::Complete;
    if(visible){
        packet.command=Command::ApplyOsdSupport;
        support=nativeRtssRunScoped(host,packet,*power,current);
        if(support.retired||support.transportError||support.reply==Reply::PowerRetired||support.reply==Reply::NativeUntrusted){
            auto out=nativeRtssScopedFailure(support,"RTSS OSD 支持未确认");
            if(support.reply==Reply::Complete)out["osdSupportApplied"]=true;
            return out;
        }
        // An explicit SDK support refusal may leave visibility useful, but do
        // not start a second action after transport uncertainty or Busy.
        if(support.reply!=Reply::Complete&&support.reply!=Reply::OsdSupportUnconfirmed&&support.reply!=Reply::ProfileUnavailable)
            return nativeRtssScopedFailure(support,"RTSS OSD 支持未确认");
    }
    packet.command=visible?Command::ShowOsd:Command::HideOsd;
    const auto applied=nativeRtssRunScoped(host,packet,*power,current);
    if(applied.reply!=Reply::Complete||applied.retired){
        auto out=nativeRtssScopedFailure(applied,"RTSS 实时 OSD 显示开关未确认");
        if(applied.reply==Reply::Complete)out["osdFlagsApplied"]=true;
        return out;
    }
    if(support.reply!=Reply::Complete)return {{"ok",false},{"error","RTSS 显示 OSD 已开启，但 OSD 支持实时应用未确认"},
        {"errorCode","RTSS_OSD_SUPPORT_UNCONFIRMED"},{"bridgeCode",static_cast<std::uint32_t>(support.reply)},{"osdFlagsApplied",true}};
    return {{"ok",true},{"osdFlagsApplied",true}};
}
static json nativeRtssLoadOverlay(const std::wstring& dir,const std::string& layout,const std::function<bool()>& current={},
        const NativeRtssOverlayPower* power=nullptr,const std::wstring& powerControlDir={}) {
    nativeRtssRequireCurrent(current);
    using namespace ymcc::rtss;
    std::lock_guard<std::mutex> lock(g_rtssBridgeMx);
    nativeRtssRequireCurrent(current);
    if (layout.size() >= sizeof(Packet{}.layout) || layout.find('\0') != std::string::npos)
        return json{{"ok", false}, {"error", "无效的 RTSS 模板名称"}};
    Packet packet{};
    std::memcpy(packet.layout, layout.c_str(), layout.size() + 1);
    if (!allowedLayout(packet.layout)) return json{{"ok", false}, {"error", "不支持的 RTSS 模板"}};
    if (fspath::path(dir).is_absolute() && file_exists((fspath::path(dir) / L"RTSS.exe").wstring())) {
        nativeRtssRequireCurrent(current);
        ymcc::monitorrtss::registerDirectory(dir);
    }
    RtssBridgeSearch search{dir};
    EnumWindows(nativeRtssFindBridge, reinterpret_cast<LPARAM>(&search));
    // RTSS.exe can exist while OverlayEditor's synchronous sensor startup is
    // still running ahead of our Start callback. Wait before the first LOAD,
    // never resend an accepted LOAD or start a permanent recovery timer.
    if (!search.window) {
        auto missing = nativeRtssMissingBridge(dir);
        if (missing.value("bridgeInstalled", false) && missing.value("bridgeEnabled", false)) {
            const ULONGLONG started = GetTickCount64(), deadline = started + 4000;
            do {
                nativeRtssRequireCurrent(current);
                Sleep(100);
                nativeRtssRequireCurrent(current);
                EnumWindows(nativeRtssFindBridge, reinterpret_cast<LPARAM>(&search));
            } while (!search.window && GetTickCount64() < deadline);
            if (!search.window) {
                missing = nativeRtssMissingBridge(dir);
                missing["readinessWaitMs"] = GetTickCount64() - started;
                missing["path"] = W2U((fspath::path(dir) / L"Plugins/Client/YMCCOverlayBridge.dll").wstring());
                return missing;
            }
        } else return missing;
    }
    NativeRtssHeldBridge host;DWORD_PTR capability=0;
    if(!power)return nativeRtssScopedBridgeRequired(capability);
    if(!host.bind(search.window,dir)||!nativeRtssScopedHandshake(host.window,capability)||!host.current())return nativeRtssBridgeTransportFailure(GetLastError());
    if(capability!=static_cast<DWORD_PTR>(Reply::ScopedSupported))return nativeRtssScopedBridgeRequired(capability);
    const auto client = fspath::path(dir) / L"Plugins/Client";
    const auto config = (client / L"OverlayEditor.cfg").wstring();
    const auto stillCurrent = [&] { return (!current || current()) && host.current(); };
    nativeRtssRequireCurrent(stillCurrent);
    ymcc::rtssprofiletext::Status templateRecovery;
    if (!powerControlDir.empty()) {
        const auto assets = fspath::path(powerControlDir) / L"RTSS-Overlays";
        const auto name = std::wstring(layout.begin(), layout.end()); // allowlisted ASCII
        const auto target = client / L"Overlays" / name;
        templateRecovery = nativeRtssRepairTemplate(target, assets / name, layout == "Empty.ovl", stillCurrent);
        if (!templateRecovery.ok)
            return json{{"ok",false},{"error","RTSS 模板校验或恢复失败，未加载新模板"},
                {"errorCode",templateRecovery.code},{"win32Error",templateRecovery.error},{"path",W2U(target.wstring())}};
    }
    const auto prepared = ymcc::rtssprofiletext::normalize(config,
        [&](const std::wstring& path, const std::string& bytes) {
            return sgWriteFileAtomicFlags(path,bytes,true,nullptr,stillCurrent);
        },stillCurrent,true);
    if(!prepared.ok)return json{{"ok",false},{"error","RTSS 模板配置准备失败，未加载新模板"},{"errorCode",prepared.code},{"win32Error",prepared.error},{"path",W2U(config)}};
    packet.command=Command::Load;
    const auto result=nativeRtssRunScoped(host,packet,*power,current);
    if(result.reply!=Reply::Complete||result.retired){
        std::string message="RTSS 模板结果未确认；未重发请求";
        switch(result.reply){
        case Reply::Busy:message="RTSS 正在执行另一操作";break;
        case Reply::EditorUnavailable:message="RTSS OverlayEditor 插件未就绪";break;
        case Reply::TemplateMissing:message="RTSS 模板缺失或不完整";break;
        case Reply::PersistFailed:message="RTSS 模板配置写入失败";break;
        case Reply::ProfileUnavailable:message="RTSS 配置 SDK 未就绪";break;
        case Reply::SdkException:message="RTSS SDK 调用异常";break;
        default:break;
        }
        return nativeRtssScopedFailure(result,message);
    }
    if(current&&!current()){
        auto retired=result;retired.retired=true;return nativeRtssScopedFailure(retired,"RTSS 模板许可已结束");
    }
    const auto persisted=ymcc::rtssprofiletext::verifyLayout(config,layout);
    if(!persisted.ok)return json{{"ok",false},{"error","RTSS 模板请求已完成，但配置读回未确认；当前显示状态未知"},{"errorCode",persisted.code},{"win32Error",persisted.error},{"path",W2U(config)}};
    if(current&&!current()){
        auto retired=result;retired.retired=true;return nativeRtssScopedFailure(retired,"RTSS 模板许可已结束");
    }
    return json{{"ok", true}, {"layout", layout},{"overlaySdkReturned",true},{"bridgeConfigurationWritten",true},{"configurationConfirmed",true},{"configurationEncodingNormalized",prepared.changed},{"encodingBackupCreated",prepared.backupCreated},
        {"configurationRestored",prepared.restored},{"templateRestored",templateRecovery.changed},
        {"templateBackupCreated",templateRecovery.backupCreated}};
}
#endif
