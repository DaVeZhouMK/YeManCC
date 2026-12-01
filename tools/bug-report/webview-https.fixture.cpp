#define NOMINMAX
#include <windows.h>
#include <wrl.h>
#include <WebView2.h>
#include <WebView2EnvironmentOptions.h>
#include "json.hpp"
#include <algorithm>
#include <cwctype>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>

using namespace Microsoft::WRL;
using Json = nlohmann::json;
namespace fs = std::filesystem;

struct OwnedHandle {
    HANDLE value = nullptr;
    ~OwnedHandle() { if (value) CloseHandle(value); }
};
static void check(bool ok, const char* stage) {
    if (!ok) throw std::runtime_error(stage);
}
static void hr(HRESULT result, const char* stage) {
    if (FAILED(result)) {
        std::cerr << stage << " HRESULT=0x" << std::hex << static_cast<unsigned long>(result) << std::dec << '\n';
        throw std::runtime_error(stage);
    }
}
template<class Predicate> static bool pumpUntil(Predicate done, DWORD milliseconds) {
    const auto deadline = GetTickCount64() + milliseconds;
    while (!done() && GetTickCount64() < deadline) {
        MSG msg{};
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 10, QS_ALLINPUT);
    }
    return done();
}
static std::string read(const fs::path& path) {
    std::ifstream file(path, std::ios::binary);
    check(file.good(), "fixture file missing");
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}
static std::string utf8(const wchar_t* text) {
    const int length = WideCharToMultiByte(CP_UTF8, 0, text, -1, nullptr, 0, nullptr, nullptr);
    check(length > 0, "invalid wide text");
    std::string out(static_cast<size_t>(length), '\0');
    WideCharToMultiByte(CP_UTF8, 0, text, -1, out.data(), length, nullptr, nullptr);
    out.pop_back();
    return out;
}
static std::wstring wide(const std::string& text) {
    const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.c_str(), -1, nullptr, 0);
    check(length > 0, "invalid UTF-8");
    std::wstring out(static_cast<size_t>(length), L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.c_str(), -1, out.data(), length);
    out.pop_back();
    return out;
}
static std::wstring canonicalPem(std::wstring pem) {
    std::erase_if(pem, [](wchar_t c) { return std::iswspace(c) != 0; });
    return pem;
}

static void exercise(const fs::path& root, HWND window) {
    const auto config = Json::parse(read(root / L"fixture.json"));
    const auto endpoint = wide(config.at("endpoint").get<std::string>());
    check(endpoint.starts_with(L"https://127.0.0.1:") && endpoint.ends_with(L"/v1/bug-reports"), "loopback TLS only");
    const auto pem = canonicalPem(wide(read(root / L"leaf.pem")));
    const auto profile = root / L"profile";
    check(fs::create_directory(profile), "fresh WebView profile required");
    auto settings = config.at("settings").dump();
    ComPtr<ICoreWebView2Environment> env;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> view;
    HRESULT received = E_PENDING;
    auto options = Make<CoreWebView2EnvironmentOptions>();
    hr(options->put_AllowSingleSignOnUsingOSPrimaryAccount(FALSE), "disable Windows sign-in");
    hr(options->put_ExclusiveUserDataFolderAccess(TRUE), "exclusive fixture profile");
    hr(options->put_AdditionalBrowserArguments(L"--disable-background-networking --disable-component-update --disable-sync --no-first-run --no-proxy-server --host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1\""), "isolate browser arguments");
    hr(CreateCoreWebView2EnvironmentWithOptions(nullptr, profile.c_str(), options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([&](HRESULT code, ICoreWebView2Environment* value) -> HRESULT {
            env = value; received = code; return S_OK;
        }).Get()), "request environment");
    check(pumpUntil([&] { return received != E_PENDING; }, 15000), "environment timeout");
    hr(received, "create environment");
    ComPtr<ICoreWebView2Environment7> environmentProfile;
    hr(env.As(&environmentProfile), "get actual WebView profile interface");
    LPWSTR actualProfile = nullptr;
    hr(environmentProfile->get_UserDataFolder(&actualProfile), "get actual WebView profile");
    std::error_code profileError;
    const bool ownedProfile = actualProfile && fs::equivalent(actualProfile, profile, profileError);
    CoTaskMemFree(actualProfile);
    check(ownedProfile && !profileError, "WebView refused isolated fixture profile");
    LPWSTR runtime = nullptr;
    hr(env->get_BrowserVersionString(&runtime), "get WebView runtime version");
    if (runtime) { std::cout << "WebView runtime " << utf8(runtime) << '\n'; CoTaskMemFree(runtime); }
    received = E_PENDING;
    hr(env->CreateCoreWebView2Controller(window,
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([&](HRESULT code, ICoreWebView2Controller* value) -> HRESULT {
            controller = value; received = code; return S_OK;
        }).Get()), "request controller");
    check(pumpUntil([&] { return received != E_PENDING; }, 15000), "controller timeout");
    hr(received, "create controller");
    hr(controller->get_CoreWebView2(&view), "get WebView");
    RECT bounds{0, 0, 1280, 720};
    hr(controller->put_Bounds(bounds), "set bounds");
    ComPtr<ICoreWebView2_3> mapping;
    hr(view.As(&mapping), "get virtual host mapping");
    hr(mapping->SetVirtualHostNameToFolderMapping(L"app.localhost", (root / L"web").c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW), "map production origin");
    EventRegistrationToken resources{}, cert{}, message{};
    hr(view->AddWebResourceRequestedFilter(L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL), "filter fixture network");
    hr(view->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>([&](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
        ComPtr<ICoreWebView2WebResourceRequest> request;
        LPWSTR raw = nullptr;
        if (FAILED(args->get_Request(&request)) || FAILED(request->get_Uri(&raw)) || !raw) return E_FAIL;
        const std::wstring uri(raw);
        CoTaskMemFree(raw);
        if (uri.starts_with(L"https://app.localhost/") || uri == endpoint || uri.starts_with(L"data:") || uri.starts_with(L"blob:")) return S_OK;
        ComPtr<ICoreWebView2WebResourceResponse> denied;
        const auto result = env->CreateWebResourceResponse(nullptr, 403, L"fixture network denied", L"", &denied);
        return FAILED(result) ? result : args->put_Response(denied.Get());
    }).Get(), &resources), "install network filter");
    unsigned pinned = 0;
    ComPtr<ICoreWebView2_14> tls;
    hr(view.As(&tls), "get cert event interface");
    hr(tls->add_ServerCertificateErrorDetected(Callback<ICoreWebView2ServerCertificateErrorDetectedEventHandler>([&](ICoreWebView2*, ICoreWebView2ServerCertificateErrorDetectedEventArgs* args) -> HRESULT {
        LPWSTR uri = nullptr, raw = nullptr;
        ComPtr<ICoreWebView2Certificate> leaf;
        const bool matches = SUCCEEDED(args->get_RequestUri(&uri)) && uri && endpoint == uri &&
            SUCCEEDED(args->get_ServerCertificate(&leaf)) && leaf && SUCCEEDED(leaf->ToPemEncoding(&raw)) && raw && canonicalPem(raw) == pem;
        CoTaskMemFree(uri); CoTaskMemFree(raw);
        if (matches) ++pinned;
        return args->put_Action(matches ? COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_ALWAYS_ALLOW : COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL);
    }).Get(), &cert), "install exact fixture certificate pin");
    bool entered = false, injected = false, passed = false, done = false;
    std::string failure;
    const auto post = [&](const Json& value) { return view->PostWebMessageAsJson(wide(value.dump()).c_str()); };
    hr(view->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([&](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
        LPWSTR raw = nullptr;
        if (FAILED(args->get_WebMessageAsJson(&raw)) || !raw) return E_FAIL;
        try {
            const auto payload = Json::parse(utf8(raw));
            CoTaskMemFree(raw); raw = nullptr;
            if (!payload.is_object()) return S_OK;
            const auto stage = payload.value("fixture", "");
            if (stage == "ready" && !entered) {
                entered = true;
                hr(post(Json{{"event", "gamepad.state"}, {"data", {{"virtualOutput", config.at("virtualOutput")}}}}), "inject native virtual failure");
                injected = true;
            } else if (stage == "advance" && injected) {
                std::ofstream marker(root / L"due");
                marker << "fixture scheduler boundary\n";
                marker.close();
                check(marker.good(), "write fixture boundary marker");
                return post(Json{{"fixture", "advance"}});
            } else if (stage == "diagnostic") { std::cerr << "WebView fixture console: " << payload.value("step", "") << '\n'; }
            else if (stage == "pass") { passed = true; done = true; }
            else if (stage == "fail") { failure = payload.value("step", "WebView fixture failed"); done = true; }
            if (!payload.contains("id") || !payload.at("id").is_number_integer()) return S_OK;
            Json result = nullptr;
            const auto cmd = payload.value("cmd", "");
            if (cmd == "settings.location") {
                result = {{"directory", "C:\\YMCC-HTTPS-FIXTURE"}, {"file", "C:\\YMCC-HTTPS-FIXTURE\\yeman-settings.json"}};
            } else if (cmd == "settings.read") {
                result = {{"stamp", "fixture"}, {"unchanged", false}, {"content", settings}};
            } else if (cmd == "settings.write") {
                settings = payload.at("args").at("content").get<std::string>();
                result = {{"ok", true}, {"content", settings}};
            } else if (cmd == "app.aiCpuIsolatedSession") {
                result = {{"schemaVersion", 1}, {"enabled", false}};
            } else if (cmd == "window.renderContext") {
                result = {{"generation", "1"}, {"navigationId", "1"}};
            } else if (cmd == "window.renderReady") {
                result = true;
            }
            return post(Json{{"id", payload.at("id")}, {"result", std::move(result)}});
        } catch (const std::exception& ex) {
            CoTaskMemFree(raw);
            failure = ex.what(); done = true; return S_OK;
        }
    }).Get(), &message), "install fixture IPC");
    ComPtr<ICoreWebView2DevToolsProtocolEventReceiver> loadingFailed;
    EventRegistrationToken network{};
    hr(view->GetDevToolsProtocolEventReceiver(L"Network.loadingFailed", &loadingFailed), "get fixture network observer");
    hr(loadingFailed->add_DevToolsProtocolEventReceived(Callback<ICoreWebView2DevToolsProtocolEventReceivedEventHandler>([](ICoreWebView2*, ICoreWebView2DevToolsProtocolEventReceivedEventArgs* args) -> HRESULT {
        LPWSTR raw = nullptr;
        if (SUCCEEDED(args->get_ParameterObjectAsJson(&raw)) && raw) { std::cerr << "WebView network: " << utf8(raw) << '\n'; CoTaskMemFree(raw); }
        return S_OK;
    }).Get(), &network), "install fixture network observer");
    received = E_PENDING;
    hr(view->CallDevToolsProtocolMethod(L"Network.enable", L"{}", Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>([&](HRESULT code, LPCWSTR) -> HRESULT { received = code; return S_OK; }).Get()), "enable fixture network observation");
    check(pumpUntil([&] { return received != E_PENDING; }, 3000), "network observation timeout");
    hr(received, "start fixture network observation");
    received = E_PENDING;
    hr(view->AddScriptToExecuteOnDocumentCreated(wide(read(root / L"scenario.js")).c_str(),
        Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>([&](HRESULT code, LPCWSTR) -> HRESULT { received = code; return S_OK; }).Get()), "request fixture clock");
    check(pumpUntil([&] { return received != E_PENDING; }, 3000), "fixture script timeout");
    hr(received, "install fixture clock");
    hr(view->Navigate(L"https://app.localhost/index.html#/settings"), "navigate production Settings");
    const bool finished = pumpUntil([&] { return done; }, 24000);
    hr(loadingFailed->remove_DevToolsProtocolEventReceived(network), "retire fixture network observer");
    hr(view->remove_WebMessageReceived(message), "retire fixture IPC");
    hr(tls->remove_ServerCertificateErrorDetected(cert), "retire cert pin");
    hr(view->remove_WebResourceRequested(resources), "retire network filter");
    hr(controller->Close(), "close fixture controller");
    check(finished, "WebView scenario timed out");
    if (!failure.empty()) throw std::runtime_error(failure);
    const bool reserved = config.value("reserved", false);
    check(entered && injected && passed && (reserved ? pinned == 0 : pinned != 0), "missing WebView HTTPS evidence");
    std::cout << "WEBVIEW_HTTPS_CLIENT_PASS, exact loopback certificate accepted " << pinned << " time(s)\n";
}

static int worker(const fs::path& root) {
    hr(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED), "initialize STA");
    const auto window = CreateWindowExW(0, L"STATIC", L"", WS_OVERLAPPEDWINDOW, 0, 0, 1280, 720, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    try {
        check(window != nullptr, "create hidden window");
        exercise(root, window);
    } catch (...) {
        if (window) DestroyWindow(window);
        CoUninitialize(); throw;
    }
    DestroyWindow(window);
    CoUninitialize();
    return 0;
}

static int supervise(const fs::path& root) {
    OwnedHandle job{CreateJobObjectW(nullptr, nullptr)};
    check(job.value, "create fixture Job");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    check(SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)), "configure fixture Job");
    wchar_t exe[32768]{};
    const auto length = GetModuleFileNameW(nullptr, exe, 32768);
    check(length && length < 32768, "get own executable");
    auto command = L"\"" + std::wstring(exe) + L"\" --worker \"" + root.wstring() + L"\"";
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION info{};
    check(CreateProcessW(exe, command.data(), nullptr, nullptr, TRUE, CREATE_SUSPENDED, nullptr, nullptr, &startup, &info), "create owned WebView worker");
    OwnedHandle child{info.hProcess}, thread{info.hThread};
    if (!AssignProcessToJobObject(job.value, child.value)) {
        TerminateProcess(child.value, 1); WaitForSingleObject(child.value, 3000);
        throw std::runtime_error("worker Job assignment failed");
    }
    check(ResumeThread(thread.value) == 1, "start owned WebView worker");
    check(WaitForSingleObject(child.value, 64000) == WAIT_OBJECT_0, "owned WebView worker deadline");
    DWORD code = 1;
    check(GetExitCodeProcess(child.value, &code), "worker exit code");
    DWORD processes = 0;
    check(pumpUntil([&] {
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
        check(QueryInformationJobObject(job.value, JobObjectBasicAccountingInformation, &info, sizeof(info), nullptr), "owned Job accounting");
        processes = info.TotalProcesses;
        return info.ActiveProcesses == 0;
    }, 6000), "fixture WebView Job did not drain naturally");
    check(code == 0 && processes > 1, "worker failed or WebView not in owned Job");
    std::cout << "WEBVIEW_OWNED_JOB_PASS, processes=" << processes << ", activeBeforeClose=0\n";
    return 0;
}

int wmain(int argc, wchar_t** argv) {
    try {
        if (argc == 3 && std::wstring_view(argv[1]) == L"--worker") return worker(argv[2]);
        if (argc == 2) return supervise(fs::absolute(argv[1]));
        throw std::runtime_error("expected an absolute test directory");
    } catch (const std::exception& ex) { std::cerr << ex.what() << '\n'; return 1; }
}
